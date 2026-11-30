# Anti-Corruption Layer

This directory contains adapters between Paperless domain concepts and the
extracted microservice contracts.

- `OCR/` contains the implemented .NET ACL that calls `services/ocr`.
- `Search/` contains a polling-based Search ACL with a Paperless translator,
  Redis Streams publisher, and PostgreSQL ledger/outbox. It emits versioned
  CloudEvents to Search without changing the monolith source code.

Each adapter stays isolated from the other microservice's models and API.

## OCR compatibility for Paperless-ngx

`ACL/OCR` exposes a compatibility façade for the legacy Paperless remote OCR
client. The monolith uses its existing Azure AI Document Intelligence client;
the ACL accepts that wire protocol, translates the document/options into the
OCR Jobs API, then translates the result and searchable PDF back to the shape
expected by the Azure SDK. The monolith source code remains unchanged.

The supported operation is `prebuilt-read` with API version `2024-11-30`:

- `POST /azure/documentintelligence/documentModels/prebuilt-read:analyze`
- `GET /azure/documentintelligence/documentModels/prebuilt-read/analyzeResults/{id}`
- `GET /azure/documentintelligence/documentModels/prebuilt-read/analyzeResults/{id}/pdf`

The analyze response's `Operation-Location` uses the Azure SDK-compatible
`/documentintelligence/...` path (without the `/azure` prefix). Kong routes this
path to the same ACL; the initial analyze request continues to use `/azure`.
Both routes require the same OCR API key.

The ACL accepts `base64Source`, not `urlSource`, to prevent server-side URL
fetching. It accepts PDF, JPEG, PNG, TIFF, WebP, BMP, and GIF documents; each
format is signature-checked before forwarding. It validates the
`Ocp-Apim-Subscription-Key` against
`OCR_ACL_MONOLITH_API_KEY`; use the same locally generated value for
`PAPERLESS_REMOTE_OCR_API_KEY` in the legacy runtime. The ACL then obtains its
own Keycloak service token to call the OCR microservice. Do not expose the ACL
port or API key publicly.

For local development, set these variables in the Paperless legacy runtime:

```text
PAPERLESS_REMOTE_OCR_ENGINE=azureai
PAPERLESS_REMOTE_OCR_API_KEY=<same value as OCR_ACL_MONOLITH_API_KEY>
PAPERLESS_REMOTE_OCR_ENDPOINT=http://kong:8000/azure
PAPERLESS_REMOTE_OCR_MODE=always
PAPERLESS_REMOTE_OCR_ALLOW_INTERNAL_ENDPOINTS=YES
PAPERLESS_ENABLE_HTTP_REMOTE_USER_API=YES
PAPERLESS_CSRF_TRUSTED_ORIGINS=http://localhost:4200
PAPERLESS_CORS_ALLOWED_HOSTS=http://localhost:4200
```

The root Compose stack publishes Kong at `127.0.0.1:8085`; the integrated
Paperless container calls `http://kong:8000/azure` over the private Compose
network. Kong routes the Azure-compatible path to the ACL, and the ACL calls
`services/ocr`. `always` selects the remote parser for supported files. If
Paperless is run outside the Compose network, use `http://localhost:8085/azure`
as the endpoint. The endpoint must be reachable from the Paperless process,
and internal endpoint access should be enabled only for this controlled
development setup.

`PAPERLESS_ENABLE_HTTP_REMOTE_USER_API` makes Paperless trust the `Remote-User`
header for authentication. Kong validates the Keycloak JWT and replaces that
header, so the legacy Paperless API must not be reachable directly from
untrusted networks. For deployment, keep Paperless on a private network with
no public host port and allow only Kong to reach it. For local development,
bind the legacy Paperless port to loopback (`127.0.0.1`) rather than all host
interfaces. Keep the ACL port private as well. The monolith code remains
unchanged; these are runtime configuration requirements.

The Azure-compatible route returns as soon as the OCR service accepts the job.
Its `Operation-Location` contains the OCR job ID, and polling reads job state,
text, and the searchable PDF from the OCR service. Azure analysis results are
not cached in ACL process memory, so ACL restarts or multiple ACL instances do
not lose these operations. The internal `/internal/ocr/parse` compatibility
route still keeps its returned PDF artifact in process memory for the lifetime
of that ACL instance; it is separate from Paperless' Azure polling flow.

The extracted UI sends its Keycloak access token through Kong. Kong validates
the signature, issuer, and `paperless-api` audience, then overwrites
`Remote-User` with the token's `preferred_username` claim. Paperless' built-in
remote-user API authentication uses that value; the monolith source remains
unchanged. The Keycloak setup step adds the `paperless-api` audience mapper to
the UI client.

Paperless permissions remain authoritative. Provision a Paperless user with
the same username as the Keycloak `preferred_username` and assign the needed
Paperless permissions. Keycloak self-registration alone does not create or
grant permissions to a Paperless account. The browser's WebSocket status
channel is not yet authenticated through this bearer-token bridge; document
uploads and REST API responses still work, but live processing notifications
may not arrive until that channel is addressed.
