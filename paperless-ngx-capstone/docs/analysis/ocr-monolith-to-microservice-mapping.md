# OCR monolith-to-microservice parity decisions

**Scope:** US-23 — Close OCR Legacy Parity Gaps
**Status:** Implemented decisions, verified against the sibling Paperless-ngx legacy checkout and the current OCR service

This comparison separates behavior preserved by the extracted service from behavior intentionally left in the monolith or excluded from the remote OCR boundary. Tests use synthetic documents only.

## Behavior matrix

| Behavior | Verified legacy behavior | Extracted OCR decision | Status and evidence |
| --- | --- | --- | --- |
| PDF, JPEG, PNG, TIFF, WebP, BMP, GIF | Accepted by the Tesseract parser; images are converted to an archive rendition when requested. | Accept these MIME types after signature/size validation. Preserve multi-page TIFF frames and flatten image alpha onto white. | Implemented in `SubmissionInput`, `worker/control.py` and `worker/engine.py`; contract and worker tests cover the supported inputs and normalization. |
| HEIC | The local Tesseract parser accepts `image/heic`. | Out of scope for this migration increment. Paperless' Azure-compatible remote parser does not send HEIC to the ACL, and the OCR image has no approved HEIC decoder. Adding one changes the dependency and attack surface and requires a separate approved decision. | Explicitly rejected at the public OCR boundary. The limitation is documented in the service README and contract support list. |
| Forced OCR fallback | Legacy retries with forced OCR after no text, `InputFileError`, or `PriorOcrFoundError`; encrypted/signed inputs are not forced. | Retry once with `--force-ocr` when a non-forced pass produces no text or an otherwise unmapped OCR engine error. Do not retry encrypted or clearly unreadable inputs. Return `FORCED_OCR_FALLBACK` in result warnings. | Implemented in `worker/engine.py` and tested with a synthetic PDF/tool simulation. Explicit `mode=force` remains available. |
| Rotation | Legacy enables page rotation and passes a configurable Tesseract confidence threshold (default 12). | Contract exposes `rotatePages` and bounded `rotatePagesThreshold` (0–100). ACL maps `OCR_ROTATE_PAGES` and `OCR_ROTATE_PAGES_THRESHOLD`. | Implemented in contract, API validation, ACL translation and allow-listed OCRmyPDF arguments. |
| Pixel limits | Legacy converts `OCR_MAX_IMAGE_PIXELS` to OCRmyPDF megapixels; zero disables the limit and omission uses the library default. | Contract exposes `maxImagePixels` from 0 to 1,000,000,000. ACL maps `OCR_MAX_IMAGE_PIXELS`; the worker converts it to `--max-image-mpixels`. | Implemented and covered by option and command translation tests. The upper contract bound prevents unreasonable configuration values. |
| Custom OCR arguments | Legacy permits a trusted configuration dictionary to override OCRmyPDF arguments, including incompatible or unsafe combinations. | Out of scope. The service accepts only typed, validated options and builds an argument array without a shell. Arbitrary user arguments would bypass contract validation and make resource/security behavior unpredictable. A future allow-list requires a contract revision and security review. | Explicit security decision; unknown option fields remain rejected. |
| Color conversion | Legacy supports five Ghostscript strategies and defaults to RGB for PDF/A. | Contract exposes the same five enum values and defaults to RGB. It is used for OCRmyPDF and PDF-without-OCR PDF/A conversion. Image-only PDF/A conversion remains sRGB to preserve a valid embedded output intent. | Implemented in contract, validation, ACL mapping and worker command construction. |
| DPI fallback | Legacy prefers embedded DPI, then configured DPI, then an A4-width estimate. | Preserve the same precedence with a bounded 72–1200 configured fallback and a practical 300 DPI fallback when an estimate is not credible. | Implemented and covered with synthetic images. |
| Cleaning and deskew | Legacy maps clean/clean-final and disables incompatible options for redo mode. | Preserve typed clean modes; translate clean-final to clean for redo; disable deskew for redo. | Implemented in ACL and worker arguments. |
| Page selection and archive generation | Legacy can limit OCR to the first configured pages and conditionally keep the archive. | Preserve page ranges in the OCR contract and `produceArchive`; `skip_noarchive` remains a compatibility mode. | Implemented in contract, ACL and worker. |

## Contract and flow

The authoritative contract is `docs/api/contracts/ocr/v1/openapi.yaml`. The ACL serializes only contract-defined options. The integrated path remains:

`Paperless → Kong → OCR ACL → OCR API/control → OCR worker`

Kong and the ACL do not reinterpret OCR options. The ACL obtains its service token, submits the document and typed options, polls the job, validates the result/artifact, and translates it back to the Paperless parser result.

## Security and compatibility boundaries

- Filenames are never executed through a shell.
- MIME headers are not trusted without file-signature validation for uploads.
- Metrics and logs must not include document content, credentials, tokens, filenames, or document/job identifiers as metric labels.
- HEIC and arbitrary OCR argument support remain proposed future work, not implemented behavior.
- The forced fallback is bounded to one additional OCR attempt and does not bypass encryption or unreadable-document errors.

## Automated evidence

- .NET application tests validate bounds and enum decisions.
- API contract tests validate that parity options are accepted and preserved.
- Python worker tests use synthetic images/PDF bytes and simulated OCR tools to validate DPI, alpha/color handling, allow-listed arguments and forced fallback.
- The existing integration smoke path validates Paperless/Kong/ACL/OCR behavior when the local Compose dependencies and synthetic test document are available.
