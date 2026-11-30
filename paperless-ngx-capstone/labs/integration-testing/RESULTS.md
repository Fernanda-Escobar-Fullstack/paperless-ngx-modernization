# Integration Test Results

## Local validation status

Last updated: 2026-11-14.

| Suite | Status | Evidence / notes |
|---|---|---|
| Playwright test discovery | Passed | `npm run test:list` discovered 7 UI tests and 6 ACL/OCR tests. Discovery does not verify runtime behavior. |
| Angular UI ↔ Kong ↔ integrated Paperless | Passed: 7/7 | `npm run test:ui` completed all UI → Kong → Paperless cases. Evidence: [UI screenshot](evidence/ui-test.png). |
| Kong ↔ OCR ACL ↔ real OCR service | Passed: 6/6 | `npm run test:ocr` completed all cases, including malformed JSON returning `400` and the end-to-end OCR flow. Evidence: [OCR screenshot](evidence/ocr-test.png). |

Both suites ran against the local Compose stack and finished with no failures or skips. A previous run returned `500` for malformed JSON; the final run sent raw bytes and confirmed the ACL's expected `400`. The UI run displayed a non-blocking npm warning (`shamefully-hoist`), but all seven tests passed.

## Test matrix

| ID | Flow | Scenario | Expected | Observed result |
|---|---|---|---:|---|
| UI-01 | UI → Paperless | List documents and validate payload | 200 | Passed |
| UI-01b | UI → Paperless | List saved views used by the dashboard | 200 | Passed |
| UI-02 | UI → Paperless | Create synthetic tag | 201 | Passed |
| UI-03 | UI → Paperless | Delete the test-created tag | 204 | Passed |
| UI-04 | UI → Paperless | Create tag with invalid payload | 400 | Passed |
| UI-05 | UI → Paperless | Request without identity | 401 | Passed |
| UI-06 | UI → Paperless | Request nonexistent document | 404 | Passed |
| UI-07 | UI → Paperless | Inject HTTP error in browser | 500 | Passed |
| OCR-01 | Kong → ACL | Missing/invalid API key | 401 | Passed |
| OCR-02 | Kong → ACL | Missing/unsupported API version; unknown operation/model | 400 / 404 | Passed |
| OCR-03 | Kong → ACL | Invalid JSON | 400 | Passed |
| OCR-04 | Kong → ACL | Missing/remote source or invalid/empty Base64 | 400 | Passed |
| OCR-05 | Kong → ACL | Unsupported document format | 415 | Passed |
| OCR-06 | Kong → ACL | Poll/PDF request without API key | 401 | Passed |
| OCR-07 | Kong → ACL | Invalid version/model/result reference during polling or PDF request | 400 / 404 | Passed |
| OCR-08 | ACL → OCR | Submit synthetic PDF | 202 | Passed |
| OCR-09 | ACL → OCR | Poll and validate mapped result | 200 | Passed |
| OCR-10 | ACL → OCR | Download searchable PDF | 200 | Passed |

## Commands and evidence

- `npm run test:list`: passed; discovered 7 UI tests and 6 ACL/OCR tests.
- `npm run test:ocr`: 6 passed (12.2 s), 0 failed, and 0 skipped; includes invalid-request validation and the real OCR flow.
- `npm run test:ui`: 7 passed (2.9 min), 0 failed, and 0 skipped. Playwright prompted for Keycloak sign-in.
- The final OCR run sent malformed JSON as raw bytes and confirmed the expected `400`, resolving the discrepancy from the prior run.
- Console evidence: [OCR-TEST.png](evidence/ocr-test.png) and [UI-Test.png](evidence/ui-test.png).
- `npx playwright test --config playwright.ocr.config.ts --list`: passed; confirms discovery, not a substitute for functional execution.
- `git diff --check`: passed.
- Functional execution from the Codex environment could not connect to `localhost:8085` (`EACCES`); functional validation was completed from the developer's local environment.

### OCR suite console output

![OCR TEST](evidence/ocr-test.png)

```text
Running 6 tests using 1 worker

✓ ACL ↔ OCR › returns Azure-compatible 401 when the ACL API key is missing (742 ms)
✓ ACL ↔ OCR › validates API version, operation and model with 400 and 404 (108 ms)
✓ ACL ↔ OCR › validates malformed body, source and unsupported document type (246 ms)
✓ ACL ↔ OCR › requires the API key for analyze results and PDF artifacts (79 ms)
✓ ACL ↔ OCR › returns contract errors for invalid or expired result references (2.4 s)
✓ ACL ↔ OCR › accepts, polls, maps and returns a searchable PDF for a synthetic document (5.9 s)

6 passed (12.2 s)
```

### UI suite console output

![UI TEST](evidence/ui-test.png)

```text
Running 7 tests using 2 workers

✓ UI ↔ Paperless › renders documents returned through Kong by the integrated Paperless backend (200) (17.8 s)
✓ UI ↔ Paperless › validates the saved-view collection consumed by the dashboard (200) (20.6 s)
✓ UI ↔ Paperless › validates 201 create and 204 delete payload lifecycle for a synthetic tag (18.1 s)
✓ UI ↔ Paperless › returns 400 with field validation errors for an invalid tag payload (13.2 s)
✓ UI ↔ Paperless › returns 401 when the API request has no access token (69 ms)
✓ UI ↔ Paperless › returns 404 for a document that does not exist (14.3 s)
✓ UI ↔ Paperless › keeps the UI alive when the document API responds with an injected 500 (8.2 s)

7 passed (2.9 min)
```

The UI terminal also displayed this non-blocking npm warning: `Unknown project config "shamefully-hoist". This will stop working in the next major version of npm.`

## Execution log guidance

For future runs, record the date, command, commit reviewed, counts of passed/failed/skipped tests, and any limitations. Do not include tokens, API keys, real documents, or traces containing personal data.
