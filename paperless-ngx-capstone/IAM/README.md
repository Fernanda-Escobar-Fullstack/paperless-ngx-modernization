# CodeForce IAM for Paperless-ngx

This directory provisions the Keycloak foundation for the CodeForce Paperless-ngx modernization capstone and US-10.1. The target is to migrate Paperless authentication from its legacy Django IAM to Keycloak incrementally, using the Strangler Fig pattern.

## Current scope

This increment configures the dedicated `paperless` realm, OCR and Search API audiences, contract roles, least-privilege service accounts, and the extracted browser UI's OIDC client. The UI uses Keycloak Authorization Code with PKCE and never handles user passwords. For local integration, its access token carries the Paperless API audience; Kong validates it before forwarding the signed username through Paperless' built-in Remote User API authentication. The monolith's source authentication code remains unchanged.

Direct Access Grants (the Resource Owner Password Credentials grant) are disabled. They require an application to handle a user's password and are prohibited by the current OAuth security best practice. Use Authorization Code with PKCE for interactive users and Client Credentials for service accounts.

## Realm and clients

| Keycloak object | Purpose |
| --- | --- |
| Realm `paperless` | Project identity boundary. Its display name is `CodeForce - Paperless-ngx`; the realm ID stays stable to preserve the issuer. |
| Client `codeforce-paperless-ui` | Public browser client for the extracted UI. Standard Authorization Code flow with PKCE; implicit flow and Direct Access Grants are disabled. The setup script allows the configured callback URIs, sets the web origin to `${KEYCLOAK_UI_ORIGIN}`, and adds the `paperless-api`, `ocr-api`, `search-api`, and `monitoring-api` audience mappers to access tokens. |
| Client `paperless-api` | Enabled, bearer-only resource client used as the `paperless-api` audience in UI access tokens. It does not issue tokens or have service accounts. |
| Client `ocr-api` | OCR API audience and namespace for OCR client roles. It does not initiate user login or issue client-credential tokens. |
| Client `search-api` | Search API audience and namespace for Search client roles. It does not initiate user login or issue client-credential tokens. |
| Client `monitoring-api` | Audience and role namespace for read-only system metrics queried through Kong. |
| Client `codeforce-paperless-ocr-worker` | Confidential service account with the minimum OCR role needed for its current integration. |
| Client `codeforce-paperless-search-indexer` | Confidential service account limited to writing and deleting Search index entries. |

Realm self-registration is enabled for this local development integration. Set `KEYCLOAK_UI_ORIGIN` to the exact browser origin before running setup in another environment. The default is `http://localhost:4200`. The UI uses `/auth/callback` for interactive login and `/assets/silent-check-sso.html` for the silent `check-sso` iframe; both exact URIs are registered. Do not use wildcard redirect URIs. Set the `keycloak-url` meta tag in `UI/src/index.html` to the browser-reachable Keycloak base URL for the deployment. This client is for the extracted Angular UI and does not configure OIDC for the legacy Django monolith.

The service accounts carry Audience protocol mappers so their `client_credentials` tokens include their API audience. The UI access token includes `paperless-api`, `ocr-api`, and `search-api`; Kong checks the route-specific audience before forwarding identity headers. After changing the UI mappers, rerun `keycloak-setup` and sign in again so the browser receives a token with the updated audiences.

## Contract roles

The API client roles match `docs/api/contracts/contracts.md` and the `x-required-roles` annotations in the OpenAPI files.

| API client | Role | Intended permission |
| --- | --- | --- |
| `ocr-api` | `ocr:extract` | Submit OCR jobs |
| `ocr-api` | `ocr:job-read` | Read OCR jobs and results |
| `ocr-api` | `ocr:job-cancel` | Cancel OCR jobs |
| `ocr-api` | `ocr:admin` | Administrative OCR operations |
| `search-api` | `search:read` | Search documents, suggestions, and similar documents |
| `monitoring-api` | `monitoring:read` | Query approved operational metrics through Kong |
| `search-api` | `search:index-write` | Create or update indexed documents |
| `search-api` | `search:index-delete` | Delete indexed documents |
| `search-api` | `search:index-read` | Read index-operation status |
| `search-api` | `search:admin` | Start administrative index rebuilds |

Service-account grants are deliberately narrower than the full role catalog. The OCR worker receives `ocr:extract`; the Search indexer receives `search:index-write` and `search:index-delete`. Expand them only when an approved service workflow needs additional operations.

The Keycloak setup script assigns `search:read` to the default group
`paperless-search-users`. New realm users inherit that group at registration;
the setup also reconciles existing human users into it. Service-account users
are excluded. This makes the Search UI available by default without granting
indexing or administrative roles. `monitoring:read` is intentionally not a
default user permission: assign it only to an operator account or group through
the Keycloak Admin Console. The UI client has a scope mapping for this
role so it is present in its access token. After changing group or role
configuration, run `keycloak-setup` and sign in again to obtain a refreshed
token. Paperless document visibility remains a separate per-document check.

Roles authorize operations; they do not replace Paperless document permissions. Keep Paperless document/group authorization authoritative and map identities through the validated `preferred_username` claim. Do not equate Keycloak `sub` with a Paperless numeric user ID, and do not use a `client_credentials` token as a substitute for the end user's identity on user-scoped document operations.

After a valid UI login, the extracted UI calls the Paperless User Provisioner through Kong. For the personal, local-development installation, it takes the username from the validated token and idempotently ensures the matching Paperless account is staff and superuser. This gives the owner full Paperless administration, including users/groups, documents, tags, workflows, mail accounts/rules, and all other application permissions. The provisioner's Paperless service account must also be superuser so Paperless will accept those assignments through its API. The first successful authenticated UI callback applies this to new and existing matching accounts. **Because Keycloak self-registration is enabled locally, any person able to reach the UI and register can obtain superuser access. Do not expose this configuration on a shared or publicly reachable instance.** Sending email still requires Paperless outgoing email to be configured.

## JWT validation policy

| Claim or property | Requirement |
| --- | --- |
| `iss` | Exact match with the configured issuer: `http://localhost:8080/realms/paperless` for the default local setup. Do not accept a different realm or host. |
| `aud` | Must include the resource-server audience (`ocr-api`, `search-api`, or `paperless-api`) for the requested route. Reject tokens intended for another service. |
| `exp` | Required and strictly later than the current time. Realm access-token lifetime is set to 300 seconds. |
| `iat` | Must not be in the future; the issued lifetime must not exceed 300 seconds. |
| Signature | Verify with a maintained OIDC/JWT library and the realm's `jwks_uri`; allow only the configured `RS256` algorithm and resolve keys by `kid`. Reject unsigned tokens and refresh JWKS on key rotation. |
| Roles | Enforce the operation's exact `x-required-roles` client role. A valid JWT alone does not grant access to every document. |

For containers on the local Compose network, Keycloak is reachable at `http://keycloak:8080`; the token issuer remains the external `KEYCLOAK_ISSUER`. Resource servers can fetch JWKS through the internal URL while still requiring the exact external `iss` claim. In a deployed environment, configure an issuer URL reachable by clients and verifiers, normally HTTPS.

The Paperless user provisioner runs on the internal `paperless-provisioning`
network. Keycloak joins that network as well as the default Compose network so
the provisioner can reach the service-token endpoint at `keycloak:8080`. This
network is internal and does not publish Keycloak or the provisioner to the
host; browser access continues through the published localhost Keycloak port
and Kong.

The smoke test requests real access tokens with Client Credentials and verifies each JWT's RS256 signature locally against the realm's OIDC-discovery `jwks_uri`, using PyJWT. It checks issuer, audience, expiration, role claims, and that the verifier rejects a token with a modified signature. The test image pins its PyJWT dependency in `keycloak/requirements-test.txt`. Kong performs JWT signature and claim validation for browser-facing Search requests. Search accepts those forwarded claims only through its private gateway network and applies a guard to the identity and role headers; it does not independently parse the bearer token.

## Local setup

1. If `IAM/.env` does not exist, copy the example environment file. If it already exists, keep it and add the required settings below; do not overwrite it. Set unique local passwords and client secrets. Generate strong values locally; do not place real credentials in `.env.example`, Compose, realm exports, or documentation.

   ```powershell
   Copy-Item .env.example .env
   ```

   Required secrets include `KEYCLOAK_DB_PASSWORD`, the bootstrap administrator password, `KEYCLOAK_OCR_SERVICE_CLIENT_SECRET`, `KEYCLOAK_SEARCH_SERVICE_CLIENT_SECRET`, `KEYCLOAK_ACL_CLIENT_SECRET`, and `KEYCLOAK_USER_PROVISIONER_CLIENT_SECRET`. Use different values for each client.

2. Confirm `KEYCLOAK_ISSUER_BASE` matches the browser-facing Keycloak URL and `KEYCLOAK_ISSUER` is that URL plus `/realms/paperless`. Set `KEYCLOAK_UI_ORIGIN` to the UI's exact origin; the local default is `http://localhost:4200`. The defaults use port `8080`.

3. Start the local Keycloak and PostgreSQL services:

   ```powershell
   docker compose up -d
   ```

4. Apply the idempotent CodeForce realm and client configuration and create the permanent administrator:

   ```powershell
   docker compose run --rm keycloak-setup
   ```

   This updates the existing realm through Keycloak's admin API, enables self-registration, and provisions the public UI client idempotently; it does not delete or recreate the PostgreSQL volume.

5. From the repository root, start the integrated stack. Compose automatically runs the one-shot Paperless bootstrap before starting the user-provisioner API:

   ```powershell
   docker compose up -d --build
   ```

   Set a unique `KEYCLOAK_USER_PROVISIONER_CLIENT_SECRET` in `IAM/.env` before applying Keycloak setup. Confirm the `paperless-user-provisioner-bootstrap` logs report `permissions_ready: True`, `is_staff: True`, and `is_superuser: True`. To rerun it manually, run the PowerShell script at `IAM/UserProvisioner/bootstrap-paperless-service-user.ps1` from the repository root.

6. Build the test image, then obtain and validate service tokens, including a tampered-signature negative check:

   ```powershell
   docker compose run --build --rm keycloak-test
   ```

7. Open `http://localhost:8080/admin/`, choose the `paperless` realm, and confirm the CodeForce display name, API clients, service-account roles, and contract roles.

The admin account is separate from Paperless application users. Keep bootstrap credentials local and remove the temporary bootstrap account only after the permanent administrator has been verified.

## Strangler migration to Paperless

1. The extracted UI uses the public `codeforce-paperless-ui` client with Authorization Code and PKCE.
2. Kong validates that end-user token for the `paperless-api` audience and overwrites `Remote-User` from its `preferred_username` claim before proxying Paperless REST requests.
3. Paperless permissions remain authoritative. In this personal local-development profile, the User Provisioner promotes each authenticated UI account to Paperless superuser. Never expose this self-registration profile on a shared or public instance. Never expose the Paperless API with `Remote-User` enabled behind a proxy that does not validate JWTs and replace the header.

## References

- [Paperless-ngx OIDC / SSO configuration](https://docs.paperless-ngx.com/advanced_usage/)
- [django-allauth OpenID Connect provider](https://docs.allauth.org/en/dev/socialaccount/providers/openid_connect.html)
- [Keycloak Server Administration Guide](https://www.keycloak.org/docs/26.7.5/server_admin/)
- [OAuth 2.0 Security Best Current Practice (RFC 9700)](https://www.rfc-editor.org/rfc/rfc9700.html)
