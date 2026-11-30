"""Basic unit tests for the OCR command builder."""

import subprocess
from unittest.mock import patch

import pytest
from PIL import Image

from worker.engine import (
    ProcessingError,
    build_ocr_command,
    flatten_image_alpha,
    resolve_image_dpi,
    run,
    run_ocr,
)


def test_process_timeout_is_reported():
    with patch("worker.engine.subprocess.run", side_effect=subprocess.TimeoutExpired("ocrmypdf", 3)):
        with pytest.raises(ProcessingError) as raised:
            run(["ocrmypdf", "input.pdf", "output.pdf"], timeout=3)
    assert raised.value.code == "OCR_TIMEOUT"
    assert raised.value.retryable


def test_missing_ocr_binary_is_reported():
    with patch("worker.engine.subprocess.run", side_effect=FileNotFoundError()):
        with pytest.raises(ProcessingError) as raised:
            run(["ocrmypdf", "input.pdf", "output.pdf"])
    assert raised.value.code == "OCR_ENGINE_ERROR"


def test_image_without_credible_dpi_uses_300_dpi_fallback(tmp_path):
    image_path = tmp_path / "sample.png"
    Image.new("RGB", (20, 20), "white").save(image_path)

    assert resolve_image_dpi(image_path, None) == 300


def test_image_with_credible_dpi_keeps_its_metadata(tmp_path):
    image_path = tmp_path / "sample.png"
    Image.new("RGB", (20, 20), "white").save(image_path, dpi=(300, 300))

    assert resolve_image_dpi(image_path, None) is None


def test_explicit_image_dpi_takes_precedence(tmp_path):
    image_path = tmp_path / "sample.png"
    Image.new("RGB", (20, 20), "white").save(image_path)

    assert resolve_image_dpi(image_path, 200) == 200


def test_embedded_dpi_takes_precedence_over_configured_fallback(tmp_path):
    image_path = tmp_path / "sample.png"
    Image.new("RGB", (20, 20), "white").save(image_path, dpi=(300, 300))

    assert resolve_image_dpi(image_path, 200) is None


def test_image_without_metadata_uses_paperless_a4_width_estimate(tmp_path):
    image_path = tmp_path / "sample.png"
    Image.new("RGB", (2480, 2), "white").save(image_path)

    assert resolve_image_dpi(image_path, None) == 300


def test_transparent_png_is_flattened_onto_white(tmp_path):
    image_path = tmp_path / "transparent.png"
    source = Image.new("RGBA", (2, 1))
    source.putpixel((0, 0), (10, 20, 30, 0))
    source.putpixel((1, 0), (255, 0, 0, 128))
    source.save(image_path, dpi=(144, 144))

    flatten_image_alpha(image_path)

    with Image.open(image_path) as normalized:
        assert normalized.mode == "RGB"
        assert normalized.getpixel((0, 0)) == (255, 255, 255)
        red, green, blue = normalized.getpixel((1, 0))
        assert red == 255 and 120 <= green <= 135 and 120 <= blue <= 135
        assert normalized.info["dpi"] == pytest.approx((144, 144), abs=1)


def test_transparent_multipage_tiff_preserves_all_pages(tmp_path):
    image_path = tmp_path / "transparent.tiff"
    first = Image.new("RGBA", (2, 2), (0, 0, 0, 0))
    second = Image.new("RGBA", (2, 2), (0, 0, 0, 128))
    first.save(image_path, format="TIFF", save_all=True, append_images=[second], dpi=(300, 300))

    flatten_image_alpha(image_path)

    with Image.open(image_path) as normalized:
        assert normalized.n_frames == 2
        assert normalized.mode == "RGB"
        assert normalized.getpixel((0, 0)) == (255, 255, 255)
        normalized.seek(1)
        assert normalized.getpixel((0, 0)) == (127, 127, 127)


def test_parity_options_are_translated_to_allow_listed_arguments(tmp_path):
    options = {
        "outputType": "pdfa", "languages": ["eng"], "clean": "none",
        "deskew": False, "rotatePages": True, "rotatePagesThreshold": 12.0,
        "pages": None, "maxImagePixels": 100_000_000,
        "colorConversionStrategy": "Gray",
    }

    command = build_ocr_command(
        options, "force", False, True, 300,
        tmp_path / "input.png", tmp_path / "output.pdf",
    )

    assert "--force-ocr" in command
    assert command[command.index("--rotate-pages-threshold") + 1] == "12.0"
    assert command[command.index("--max-image-mpixels") + 1] == "100.0"
    assert command[command.index("--color-conversion-strategy") + 1] == "Gray"
    assert command[command.index("--image-dpi") + 1] == "300"


def test_engine_retries_with_forced_ocr_when_first_pass_has_no_text(monkeypatch, tmp_path):
    job = {
        "jobId": "11111111-1111-4111-8111-111111111111",
        "source": {"mimeType": "application/pdf"},
        "options": {
            "mode": "skip", "outputType": "pdfa", "languages": ["eng"],
            "clean": "none", "deskew": False, "rotatePages": False,
            "produceArchive": True,
        },
    }
    (tmp_path / "input").write_bytes(b"%PDF-1.4\nexample")
    commands = []
    text_reads = iter(["", "", "forced text"])
    monkeypatch.setattr("worker.engine.job_directory", lambda job_id: tmp_path)
    monkeypatch.setattr("worker.engine.count_pages", lambda path: 1)
    monkeypatch.setattr("worker.engine.extract_pdf_text", lambda path: next(text_reads))

    def fake_ocr(command, timeout=None):
        commands.append(command)
        (tmp_path / "output.pdf").write_bytes(b"%PDF-1.4\nocr result")
        return subprocess.CompletedProcess(command, 0, b"", b"")

    monkeypatch.setattr("worker.engine.run", fake_ocr)
    result = run_ocr(job)

    assert len(commands) == 2
    assert "--force-ocr" not in commands[0]
    assert "--force-ocr" in commands[1]
    assert result["text"] == "forced text"
    assert result["warnings"] == ["FORCED_OCR_FALLBACK"]
