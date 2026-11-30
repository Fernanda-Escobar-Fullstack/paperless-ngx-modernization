# Search Anti-Corruption Layer

The Search ACL periodically reads canonical Paperless document snapshots through
the Paperless REST API, translates them to the existing Search CloudEvent
contract, and publishes them to `paperless.search.events` using Redis Streams.
Search remains a separate consumer and owns its index; the monolith remains the
source of document content and visibility permissions.

## Structure

- `Application/Facade/SearchFacade.cs` coordinates scans, version assignment,
  tombstones, and outbox publication.
- `Application/Translators/PaperlessTranslator.cs` maps Paperless fields and
  `full_perms=true` visibility into the Search event payload. It maps Paperless
  numeric user IDs to usernames and expands Paperless group visibility into the
  usernames of the group's current members, matching the identity header Search
  currently receives from Kong.
- `Adapters/PaperlessApiAdapter.cs` reads the paginated Paperless API.
- `Adapters/RedisStreamPublisher.cs` publishes CloudEvents to the Search stream.
- `Adapters/PostgresSearchSyncStateAdapter.cs` persists the per-document ledger
  and transactional outbox in a separate ACL-owned database.

The outbox is committed with the version and document hash before Redis
publication. If publishing fails, the pending event remains durable and is
retried with backoff. A repeated delivery uses the same CloudEvent ID and
payload, so the Search consumer can process it idempotently. A document is
tombstoned only after every Paperless page has been read successfully.

## Identity and network

For the local integrated Compose, the ACL calls Paperless through Kong using the
existing `codeforce-paperless-user-provisioner` Keycloak service account. That
account maps to the bootstrapped Paperless service user and currently has
superuser privileges. Keep the ACL private, never expose the credential to the
UI, and never log the token or document payload. This is a known broad privilege
and should be replaced with a dedicated read-only service identity before a
production deployment.

Copy `.env.example` to `.env`. Set `KEYCLOAK_USER_PROVISIONER_CLIENT_SECRET` to
the same value configured in `IAM/.env`, and set `SEARCH_ACL_STATE_STORE_PASSWORD` in the
root `.env`. The Compose service reads only the ACL-specific env file; do not
mount the complete IAM env file into the ACL container.

Start the ACL and its dependencies from the repository root:

```powershell
docker compose up --build -d search-acl
docker compose logs -f search-acl
```

## Current limitations

- Synchronization is periodic polling, so indexing delay is bounded by the
  configured interval plus scan duration.
- Search must run as a Redis Streams consumer on the same network and consume
  `paperless.search.events`; the root Compose now starts `search-service` with
  Elasticsearch and the ACL on the same internal event network.
- The Search consumer now creates a new group from stream ID `0` so it can read
  ACL events published before it starts. Existing consumer groups are preserved;
  use `search-indexers-v2` (the updated default) or another new group name to
  replay the retained stream when integrating an existing Search deployment.
- The ACL has a durable publisher outbox, but the Search consumer currently has
  an in-memory fallback when Redis is unavailable. Keep Redis available and
  persistent; that fallback should be removed before production use.
- Published outbox rows and per-document tombstones are retained indefinitely
  in this first implementation; establish a reviewed retention and backup plan
  before long-running or production use.
