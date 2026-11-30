import hashlib
import importlib.resources
import logging
import os
import re
import signal
import shutil
import subprocess
import time
from contextvars import ContextVar
from pathlib import Path

import boto3

from worker.storage import job_directory
from worker.logging_config import set_log_context

MAX_BYTES = 50 * 1024 * 1024
TIMEOUT = int(os.environ.get("OCR_PROCESS_TIMEOUT_SECONDS", "300"))
CANCELLATION_CHECK = ContextVar("ocr_cancellation_check", default=None)
logger = logging.getLogger("ocr.worker.engine")


class ProcessingError(Exception):
    def __init__(self, code, message, retryable=False):
        super().__init__(message)
        self.code = code
        self.retryable = retryable


class ProcessingCancelled(Exception):
    """Raised when a caller cancels an OCR job while its tool is running."""


class ProcessingLeaseLost(Exception):
    """Raised when the worker can no longer prove ownership of a job lock."""


def raise_if_cancelled():
    check = CANCELLATION_CHECK.get()
    if check is not None and check():
        raise ProcessingCancelled()


def run(command, timeout=TIMEOUT):
    cancellation_check = CANCELLATION_CHECK.get()
    try:
        if cancellation_check is None:
            return subprocess.run(command, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                  timeout=timeout, check=False)

        process = subprocess.Popen(command, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                   start_new_session=True)
        started = time.monotonic()
        while True:
            try:
                cancelled = cancellation_check()
            except Exception:
                _stop_process(process)
                raise
            if cancelled:
                _stop_process(process)
                raise ProcessingCancelled()
            remaining = timeout - (time.monotonic() - started)
            if remaining <= 0:
                _stop_process(process)
                raise ProcessingError("OCR_TIMEOUT", "OCR processing took too long.", True)
            try:
                stdout, stderr = process.communicate(timeout=min(1, remaining))
                return subprocess.CompletedProcess(command, process.returncode, stdout, stderr)
            except subprocess.TimeoutExpired:
                continue
    except subprocess.TimeoutExpired as error:
        raise ProcessingError("OCR_TIMEOUT", "OCR processing took too long.", True) from error
    except OSError as error:
        raise ProcessingError("OCR_ENGINE_ERROR", "The OCR tools are not available.", True) from error


def _stop_process(process):
    if process.poll() is not None:
        return
    try:
        if os.name == "posix":
            os.killpg(process.pid, signal.SIGTERM)
        else:
            process.terminate()
        process.wait(timeout=3)
    except (ProcessLookupError, subprocess.TimeoutExpired):
        if process.poll() is None:
            try:
                if os.name == "posix":
                    os.killpg(process.pid, signal.SIGKILL)
                else:
                    process.kill()
            except ProcessLookupError:
                pass
            process.wait()


def fetch_source(job, input_path):
    raise_if_cancelled()
    uri = job.get("storageUri")
    if not uri:
        if not input_path.is_file():
            raise ProcessingError("OCR_SOURCE_NOT_FOUND", "The uploaded document is missing.")
        return
    if input_path.is_file():
        # A previous transient OCR failure may already have downloaded the source.
        return
    from urllib.parse import urlsplit, unquote
    parsed = urlsplit(uri)
    allowed = {name.strip() for name in os.environ.get("OCR_ALLOWED_S3_BUCKETS", "").split(",") if name.strip()}
    if parsed.scheme != "s3" or parsed.netloc not in allowed:
        raise ProcessingError("OCR_SOURCE_NOT_FOUND", "The storage source is not allowed.")
    client = boto3.client("s3", endpoint_url=os.environ.get("OCR_S3_ENDPOINT_URL") or None)
    download_complete = False
    try:
        response = client.get_object(Bucket=parsed.netloc, Key=unquote(parsed.path.lstrip("/")))
        size = 0
        try:
            with input_path.open("xb") as target:
                while chunk := response["Body"].read(65536):
                    raise_if_cancelled()
                    size += len(chunk)
                    if size > MAX_BYTES:
                        raise ProcessingError("OCR_UNREADABLE_DOCUMENT", "The source is too large.")
                    target.write(chunk)
        finally:
            response["Body"].close()
        if not size:
            raise ProcessingError("OCR_UNREADABLE_DOCUMENT", "The document is empty.")
        download_complete = True
    except (ProcessingCancelled, ProcessingLeaseLost):
        raise
    except ProcessingError:
        raise
    except Exception as error:
        raise ProcessingError("OCR_SOURCE_NOT_FOUND", "The referenced document could not be read.", True) from error
    finally:
        if not download_complete:
            input_path.unlink(missing_ok=True)


def extract_pdf_text(path):
    response = run(["pdftotext", "-layout", str(path), "-"], timeout=30)
    if response.returncode:
        raise ProcessingError("OCR_UNREADABLE_DOCUMENT", "Could not extract text from the PDF.")
    return response.stdout.decode("utf-8", errors="replace")


def count_pages(path):
    response = run(["pdfinfo", str(path)], timeout=30)
    if response.returncode:
        raise ProcessingError(
            "OCR_UNREADABLE_DOCUMENT",
            "Could not read the PDF pages.",
        )

    for line in response.stdout.decode("utf-8", errors="replace").splitlines():
        if not line.startswith("Pages:"):
            continue

        _, value = line.split(":", 1)
        value = value.strip()

        try:
            page_count = int(value)
        except ValueError as error:
            raise ProcessingError(
                "OCR_UNREADABLE_DOCUMENT",
                "The PDF page count is invalid.",
            ) from error

        if page_count < 1:
            raise ProcessingError(
                "OCR_UNREADABLE_DOCUMENT",
                "The PDF page count is invalid.",
            )

        return page_count

    raise ProcessingError(
        "OCR_UNREADABLE_DOCUMENT",
        "The PDF page count is missing.",
    )


def normalize_text(text):
    """Match Paperless' whitespace and NUL normalization for parser text."""
    collapsed_spaces = re.sub(r"([^\S\r\n]+)", " ", text)
    no_leading_whitespace = re.sub(r"([\n\r]+)([^\S\n\r]+)", r"\1", collapsed_spaces)
    no_trailing_whitespace = re.sub(r"([^\S\n\r]+)$", "", no_leading_whitespace)
    return no_trailing_whitespace.strip().replace("\0", " ")


def is_born_digital_pdf(path, text):
    if not text:
        return False
    try:
        import pikepdf

        with pikepdf.open(path) as pdf:
            mark_info = pdf.Root.get("/MarkInfo")
            tagged = mark_info is not None and bool(mark_info.get("/Marked", False))
    except Exception:
        tagged = False
    return tagged or len(text) > 50


def count_image_pages(path):
    try:
        from PIL import Image

        with Image.open(path) as image:
            return max(1, int(getattr(image, "n_frames", 1)))
    except Exception as error:
        raise ProcessingError("OCR_UNREADABLE_DOCUMENT", "Could not read the image pages.") from error


def resolve_image_dpi(path, configured_dpi):
    from PIL import Image

    try:
        with Image.open(path) as image:
            dpi = image.info.get("dpi")
            width = image.width
    except Exception:
        return configured_dpi or 300

    try:
        embedded_dpi = round(float(dpi[0])) if dpi else None
    except (TypeError, ValueError, IndexError):
        embedded_dpi = None
    if embedded_dpi is not None and 0 < embedded_dpi <= 1200:
        # Paperless prefers image metadata to the configured fallback. Pass
        # low embedded values explicitly because OCRmyPDF otherwise rejects them.
        return None if embedded_dpi > 96 else embedded_dpi
    if configured_dpi is not None:
        return configured_dpi

    # Match Paperless' A4-width estimate when neither metadata nor a setting
    # supplies a usable DPI. Keep a practical fallback for tiny/huge images.
    estimated_dpi = round(width / (21 / 2.54))
    return estimated_dpi if 72 <= estimated_dpi <= 1200 else 300


def flatten_image_alpha(path):
    from PIL import Image, ImageSequence

    normalized_path = path.with_name(f"{path.name}.normalized")
    try:
        with Image.open(path) as image:
            has_alpha = "A" in image.getbands() or "transparency" in image.info
            if not has_alpha:
                return path

            image_format = image.format
            dpi = image.info.get("dpi")
            if image_format == "TIFF" and getattr(image, "n_frames", 1) > 1:
                frames = []
                for frame in ImageSequence.Iterator(image):
                    rgba = frame.convert("RGBA")
                    background = Image.new("RGBA", rgba.size, "white")
                    frames.append(Image.alpha_composite(background, rgba).convert("RGB"))
                frames[0].save(normalized_path, format="TIFF", save_all=True,
                               append_images=frames[1:], dpi=dpi)
            else:
                rgba = image.convert("RGBA")
                background = Image.new("RGBA", rgba.size, "white")
                flattened = Image.alpha_composite(background, rgba).convert("RGB")
                flattened.save(normalized_path, format="PNG", dpi=dpi)
        os.replace(normalized_path, path)
        return path
    except Exception as error:
        normalized_path.unlink(missing_ok=True)
        raise ProcessingError(
            "OCR_UNREADABLE_DOCUMENT", "The image could not be normalized for OCR."
        ) from error


def convert_pdf_without_ocr(input_path, output_path, output_type, color_conversion_strategy):
    if output_type == "pdf":
        shutil.copy2(input_path, output_path)
        return

    from ocrmypdf._exec.ghostscript import generate_pdfa
    from ocrmypdf.pdfa import generate_pdfa_ps

    pdfa_part = "2" if output_type == "pdfa" else output_type.split("-")[-1]
    pdfmark = output_path.with_name("pdfa.ps")
    try:
        generate_pdfa_ps(pdfmark)
        generate_pdfa(
            pdf_pages=[pdfmark, input_path],
            output_file=output_path,
            compression="auto",
            color_conversion_strategy=color_conversion_strategy,
            pdfa_part=pdfa_part,
        )
    finally:
        pdfmark.unlink(missing_ok=True)


def convert_image_without_ocr(input_path, output_path, image_dpi):
    import img2pdf
    import pikepdf

    plain_pdf = output_path.with_name("image_plain.pdf")
    convert_kwargs = {"rotation": img2pdf.Rotation.ifvalid}
    if image_dpi is not None:
        convert_kwargs["layout_fun"] = img2pdf.get_fixed_dpi_layout_fun((image_dpi, image_dpi))
    try:
        plain_pdf.write_bytes(img2pdf.convert(str(input_path), **convert_kwargs))
        icc_data = importlib.resources.files("ocrmypdf.data").joinpath("sRGB.icc").read_bytes()
        with pikepdf.open(plain_pdf) as pdf:
            profile = pdf.make_stream(icc_data)
            profile["/N"] = 3
            intent = pikepdf.Dictionary(
                Type=pikepdf.Name("/OutputIntent"),
                S=pikepdf.Name("/GTS_PDFA1"),
                OutputConditionIdentifier=pikepdf.String("sRGB"),
                DestOutputProfile=profile,
            )
            pdf.Root["/OutputIntents"] = pdf.make_indirect(pikepdf.Array([intent]))
            metadata = pdf.open_metadata(set_pikepdf_as_editor=False)
            metadata["pdfaid:part"] = "2"
            metadata["pdfaid:conformance"] = "B"
            try:
                pdf.save(output_path)
            except Exception:
                # The legacy parser also falls back to the plain PDF if stamping fails.
                output_path.write_bytes(plain_pdf.read_bytes())
    except Exception as error:
        raise ProcessingError("OCR_ENGINE_ERROR", "The image could not be converted to PDF/A.") from error
    finally:
        plain_pdf.unlink(missing_ok=True)


def run_ocr(job):
    raise_if_cancelled()
    job_id = job["jobId"]
    folder = job_directory(job_id)
    input_file = folder / "input"
    output_file = folder / "output.pdf"
    set_log_context(stage="read_source")
    logger.info("OCR_STAGE_STARTED")
    fetch_source(job, input_file)
    output_file.unlink(missing_ok=True)
    set_log_context(stage="prepare_document")
    logger.info("OCR_STAGE_STARTED")
    options = job["options"]
    mode = options.get("mode", "skip")
    produce_archive = options.get("produceArchive", True) and mode != "skip_noarchive"
    source_is_pdf = job["source"].get("mimeType") == "application/pdf"
    if not source_is_pdf:
        flatten_image_alpha(input_file)
    image_dpi = None if source_is_pdf else resolve_image_dpi(input_file, options.get("imageDpi"))
    original_text = ""
    original_has_text = False
    if source_is_pdf:
        try:
            original_text = normalize_text(extract_pdf_text(input_file))
            original_has_text = is_born_digital_pdf(input_file, original_text)
        except ProcessingError:
            original_text = ""

    if mode == "auto" and original_has_text and not produce_archive:
        pages = count_pages(input_file)
        input_file.unlink(missing_ok=True)
        return {"text": original_text, "pageCount": pages, "artifact": None,
                "averageConfidence": None, "warnings": []}

    if mode == "off":
        set_log_context(stage="convert_document")
        logger.info("OCR_STAGE_STARTED")
        if not produce_archive:
            text = original_text if source_is_pdf else ""
            pages = count_pages(input_file) if source_is_pdf else count_image_pages(input_file)
            input_file.unlink(missing_ok=True)
            return {"text": text, "pageCount": pages, "artifact": None,
                    "averageConfidence": None, "warnings": []}
        try:
            if source_is_pdf:
                convert_pdf_without_ocr(
                    input_file,
                    output_file,
                    options["outputType"],
                    options.get("colorConversionStrategy", "RGB"),
                )
                text = original_text
            else:
                # Paperless converts image inputs to a PDF/A-2b rendition in off mode.
                convert_image_without_ocr(input_file, output_file, image_dpi)
                text = ""
        except ProcessingError:
            raise
        except Exception as error:
            raise ProcessingError("OCR_ENGINE_ERROR", "The document could not be converted without OCR.") from error
        pages = count_pages(output_file)
        input_file.unlink(missing_ok=True)
        artifact = {
            "href": f"/v1/ocr/jobs/{job_id}/result/artifact",
            "mimeType": "application/pdf", "sizeBytes": output_file.stat().st_size,
            "sha256": hashlib.sha256(output_file.read_bytes()).hexdigest()
        }
        return {"text": text, "pageCount": pages, "artifact": artifact,
                "averageConfidence": None, "warnings": []}

    command = build_ocr_command(
        options, mode, original_has_text, produce_archive,
        image_dpi, input_file, output_file,
    )
    set_log_context(stage="run_ocr")
    logger.info("OCR_STAGE_STARTED")
    response = run(command)
    forced_fallback = False
    if response.returncode != 0:
        errors = response.stderr.decode("utf-8", errors="replace").lower()
        # Do not log raw stderr: it can contain document names or content.
        logger.warning("OCR_ENGINE_NONZERO_EXIT", extra={"exit_code": response.returncode})
        if "encrypted" in errors or "password" in errors:
            raise ProcessingError("OCR_ENCRYPTED_DOCUMENT", "The document is password protected.")
        unreadable_markers = (
            "invalid image", "corrupt image", "unsupported image format",
            "cannot identify image file", "image file is truncated",
        )
        if any(marker in errors for marker in unreadable_markers):
            raise ProcessingError("OCR_UNREADABLE_DOCUMENT", "The document could not be read.")
        if mode == "force":
            raise ProcessingError("OCR_ENGINE_ERROR", "The OCR engine could not process the document.")
        forced_fallback = True
        output_file.unlink(missing_ok=True)
        logger.warning("OCR_FORCE_FALLBACK_STARTED")
        response = run(build_ocr_command(
            options, "force", False, produce_archive,
            image_dpi, input_file, output_file,
        ))
        if response.returncode != 0:
            raise ProcessingError("OCR_ENGINE_ERROR", "The OCR engine could not process the document.")
    set_log_context(stage="extract_text")
    logger.info("OCR_STAGE_STARTED")
    text = normalize_text(extract_pdf_text(output_file))
    if not text and mode != "force" and not forced_fallback:
        forced_fallback = True
        output_file.unlink(missing_ok=True)
        logger.warning("OCR_FORCE_FALLBACK_STARTED")
        response = run(build_ocr_command(
            options, "force", False, produce_archive,
            image_dpi, input_file, output_file,
        ))
        if response.returncode != 0:
            raise ProcessingError("OCR_ENGINE_ERROR", "The forced OCR fallback failed.")
        text = normalize_text(extract_pdf_text(output_file))
    pages = count_pages(output_file)
    artifact = None
    if not produce_archive:
        output_file.unlink(missing_ok=True)
    else:
        artifact = {
            "href": f"/v1/ocr/jobs/{job_id}/result/artifact",
            "mimeType": "application/pdf", "sizeBytes": output_file.stat().st_size,
            "sha256": hashlib.sha256(output_file.read_bytes()).hexdigest()
        }
    input_file.unlink(missing_ok=True)
    warnings = ["FORCED_OCR_FALLBACK"] if forced_fallback else []
    return {"text": text, "pageCount": pages, "artifact": artifact,
            "averageConfidence": None, "warnings": warnings}


def build_ocr_command(options, mode, original_has_text, produce_archive,
                      image_dpi, input_file, output_file):
    """Build the allow-listed OCRmyPDF command without accepting arbitrary arguments."""
    command = ["ocrmypdf", "--jobs", "1", "--output-type", options["outputType"],
               "--language", "+".join(options["languages"])]
    if mode in ("skip", "skip_noarchive") or mode == "auto" and original_has_text and produce_archive:
        command.append("--skip-text")
    elif mode == "redo":
        command.append("--redo-ocr")
    elif mode == "force":
        command.append("--force-ocr")
    if options["clean"] != "none":
        use_clean_final = options["clean"] == "clean-final" and mode != "redo"
        command.append("--clean-final" if use_clean_final else "--clean")
    if options["deskew"] and mode != "redo":
        command.append("--deskew")
    if options["rotatePages"]:
        command.extend([
            "--rotate-pages",
            "--rotate-pages-threshold",
            str(options.get("rotatePagesThreshold", 12.0)),
        ])
    if options.get("pages"):
        command.extend(["--pages", options["pages"]])
    if image_dpi is not None:
        command.extend(["--image-dpi", str(image_dpi)])
    max_pixels = options.get("maxImagePixels")
    if max_pixels is not None and max_pixels >= 0:
        command.extend(["--max-image-mpixels", str(max_pixels / 1_000_000.0)])
    if "pdfa" in options["outputType"]:
        command.extend([
            "--color-conversion-strategy",
            options.get("colorConversionStrategy", "RGB"),
        ])
    command.extend([str(input_file), str(output_file)])
    return command
