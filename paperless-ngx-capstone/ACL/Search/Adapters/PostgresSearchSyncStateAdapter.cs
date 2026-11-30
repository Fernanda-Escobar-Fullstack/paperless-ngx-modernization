using Npgsql;
using SearchAcl.Api.Application.Ports;
using SearchAcl.Api.Domain;

namespace SearchAcl.Api.Adapters;

public sealed class PostgresSearchSyncStateAdapter(NpgsqlDataSource dataSource, string streamName) : ISearchSyncStatePort
{
    private const long ScanLockKey = 741_992_104_751;

    public async Task InitializeAsync(CancellationToken cancellationToken)
    {
        await using var connection = await dataSource.OpenConnectionAsync(cancellationToken);
        await using var command = new NpgsqlCommand("""
            CREATE TABLE IF NOT EXISTS search_acl_document_state (
              document_id bigint PRIMARY KEY,
              payload_hash char(64) NOT NULL,
              source_version bigint NOT NULL CHECK (source_version > 0),
              is_deleted boolean NOT NULL DEFAULT false,
              last_seen_scan_id uuid NOT NULL,
              updated_at timestamptz NOT NULL DEFAULT now()
            );
            CREATE TABLE IF NOT EXISTS search_acl_outbox (
              event_id uuid PRIMARY KEY,
              stream_name text NOT NULL,
              payload jsonb NOT NULL,
              created_at timestamptz NOT NULL DEFAULT now(),
              published_at timestamptz NULL,
              stream_message_id text NULL,
              attempt_count integer NOT NULL DEFAULT 0,
              next_attempt_at timestamptz NOT NULL DEFAULT now(),
              last_error_code text NULL
            );
            CREATE INDEX IF NOT EXISTS ix_search_acl_outbox_pending
              ON search_acl_outbox (next_attempt_at, created_at) WHERE published_at IS NULL;
            """, connection);
        await command.ExecuteNonQueryAsync(cancellationToken);
    }

    public async Task<IAsyncDisposable?> TryAcquireScanLeaseAsync(CancellationToken cancellationToken)
    {
        var connection = await dataSource.OpenConnectionAsync(cancellationToken);
        try
        {
            await using var command = new NpgsqlCommand("SELECT pg_try_advisory_lock(@key)", connection);
            command.Parameters.AddWithValue("key", ScanLockKey);
            if (await command.ExecuteScalarAsync(cancellationToken) is true) return new AdvisoryLease(connection);
            await connection.DisposeAsync();
            return null;
        }
        catch
        {
            await connection.DisposeAsync();
            throw;
        }
    }

    public async Task<StoredDocumentState?> GetDocumentStateAsync(long documentId, CancellationToken cancellationToken)
    {
        await using var connection = await dataSource.OpenConnectionAsync(cancellationToken);
        await using var command = new NpgsqlCommand("""
            SELECT document_id, payload_hash, source_version, is_deleted
            FROM search_acl_document_state WHERE document_id = @id
            """, connection);
        command.Parameters.AddWithValue("id", documentId);
        await using var reader = await command.ExecuteReaderAsync(cancellationToken);
        if (!await reader.ReadAsync(cancellationToken)) return null;
        return new StoredDocumentState(reader.GetInt64(0), reader.GetString(1).Trim(), reader.GetInt64(2), reader.GetBoolean(3));
    }

    public async Task RecordDocumentAsync(Guid scanId, PaperlessDocument document, string payloadHash,
        long sourceVersion, string? eventJson, CancellationToken cancellationToken)
    {
        await using var connection = await dataSource.OpenConnectionAsync(cancellationToken);
        await using var transaction = await connection.BeginTransactionAsync(cancellationToken);
        await using (var command = new NpgsqlCommand("""
            INSERT INTO search_acl_document_state(document_id,payload_hash,source_version,is_deleted,last_seen_scan_id,updated_at)
            VALUES(@id,@hash,@version,false,@scan,now())
            ON CONFLICT(document_id) DO UPDATE SET payload_hash=EXCLUDED.payload_hash,
              source_version=EXCLUDED.source_version,is_deleted=false,last_seen_scan_id=EXCLUDED.last_seen_scan_id,updated_at=now()
            """, connection, transaction))
        {
            command.Parameters.AddWithValue("id", document.Id);
            command.Parameters.AddWithValue("hash", payloadHash);
            command.Parameters.AddWithValue("version", sourceVersion);
            command.Parameters.AddWithValue("scan", scanId);
            await command.ExecuteNonQueryAsync(cancellationToken);
        }
        if (eventJson is not null) await InsertOutboxAsync(connection, transaction, eventJson, cancellationToken);
        await transaction.CommitAsync(cancellationToken);
    }

    public async Task<IReadOnlyList<StoredDocumentState>> GetDocumentsMissingFromScanAsync(Guid scanId,
        CancellationToken cancellationToken)
    {
        var rows = new List<StoredDocumentState>();
        await using var connection = await dataSource.OpenConnectionAsync(cancellationToken);
        await using var command = new NpgsqlCommand("""
            SELECT document_id,payload_hash,source_version,is_deleted FROM search_acl_document_state
            WHERE is_deleted=false AND last_seen_scan_id <> @scan ORDER BY document_id
            """, connection);
        command.Parameters.AddWithValue("scan", scanId);
        await using var reader = await command.ExecuteReaderAsync(cancellationToken);
        while (await reader.ReadAsync(cancellationToken))
            rows.Add(new StoredDocumentState(reader.GetInt64(0), reader.GetString(1).Trim(), reader.GetInt64(2), reader.GetBoolean(3)));
        return rows;
    }

    public async Task RecordDeletionAsync(StoredDocumentState state, string eventJson, CancellationToken cancellationToken)
    {
        await using var connection = await dataSource.OpenConnectionAsync(cancellationToken);
        await using var transaction = await connection.BeginTransactionAsync(cancellationToken);
        await using (var command = new NpgsqlCommand("""
            UPDATE search_acl_document_state SET is_deleted=true,source_version=@version,updated_at=now()
            WHERE document_id=@id AND is_deleted=false AND source_version=@previous
            """, connection, transaction))
        {
            command.Parameters.AddWithValue("id", state.DocumentId);
            command.Parameters.AddWithValue("version", checked(state.SourceVersion + 1));
            command.Parameters.AddWithValue("previous", state.SourceVersion);
            if (await command.ExecuteNonQueryAsync(cancellationToken) == 1)
                await InsertOutboxAsync(connection, transaction, eventJson, cancellationToken);
        }
        await transaction.CommitAsync(cancellationToken);
    }

    public async Task<IReadOnlyList<OutboxMessage>> ReadPendingEventsAsync(int limit, CancellationToken cancellationToken)
    {
        var rows = new List<OutboxMessage>();
        await using var connection = await dataSource.OpenConnectionAsync(cancellationToken);
        await using var command = new NpgsqlCommand("""
            SELECT event_id,stream_name,payload::text,attempt_count FROM search_acl_outbox
            WHERE published_at IS NULL AND next_attempt_at <= now()
            ORDER BY created_at,event_id LIMIT @limit
            """, connection);
        command.Parameters.AddWithValue("limit", limit);
        await using var reader = await command.ExecuteReaderAsync(cancellationToken);
        while (await reader.ReadAsync(cancellationToken))
            rows.Add(new OutboxMessage(reader.GetGuid(0), reader.GetString(1), reader.GetString(2), reader.GetInt32(3)));
        return rows;
    }

    public async Task MarkEventPublishedAsync(Guid eventId, string streamMessageId, CancellationToken cancellationToken)
    {
        await using var connection = await dataSource.OpenConnectionAsync(cancellationToken);
        await using var command = new NpgsqlCommand("""
            UPDATE search_acl_outbox SET published_at=now(),stream_message_id=@message,last_error_code=NULL
            WHERE event_id=@id AND published_at IS NULL
            """, connection);
        command.Parameters.AddWithValue("id", eventId);
        command.Parameters.AddWithValue("message", streamMessageId);
        await command.ExecuteNonQueryAsync(cancellationToken);
    }

    public async Task RecordPublishFailureAsync(Guid eventId, string errorCode, CancellationToken cancellationToken)
    {
        await using var connection = await dataSource.OpenConnectionAsync(cancellationToken);
        await using var command = new NpgsqlCommand("""
            UPDATE search_acl_outbox SET attempt_count=attempt_count+1,
              next_attempt_at=now()+make_interval(secs => LEAST(300, power(2, LEAST(attempt_count,8))::integer)),
              last_error_code=@code WHERE event_id=@id AND published_at IS NULL
            """, connection);
        command.Parameters.AddWithValue("id", eventId);
        command.Parameters.AddWithValue("code", errorCode);
        await command.ExecuteNonQueryAsync(cancellationToken);
    }

    public async Task<bool> IsReadyAsync(CancellationToken cancellationToken)
    {
        await using var connection = await dataSource.OpenConnectionAsync(cancellationToken);
        await using var command = new NpgsqlCommand("SELECT 1 FROM search_acl_document_state LIMIT 1", connection);
        try { await command.ExecuteScalarAsync(cancellationToken); return true; }
        catch (PostgresException) { return false; }
    }

    private async Task InsertOutboxAsync(NpgsqlConnection connection, NpgsqlTransaction transaction,
        string eventJson, CancellationToken cancellationToken)
    {
        using var document = System.Text.Json.JsonDocument.Parse(eventJson);
        var eventId = Guid.Parse(document.RootElement.GetProperty("id").GetString()!);
        if (string.IsNullOrWhiteSpace(document.RootElement.GetProperty("type").GetString()))
            throw new InvalidOperationException("Search outbox event type is required.");
        await using var command = new NpgsqlCommand("""
            INSERT INTO search_acl_outbox(event_id,stream_name,payload) VALUES(@id,@stream,@payload::jsonb)
            ON CONFLICT(event_id) DO NOTHING
            """, connection, transaction);
        command.Parameters.AddWithValue("id", eventId);
        command.Parameters.AddWithValue("stream", streamName);
        command.Parameters.AddWithValue("payload", eventJson);
        await command.ExecuteNonQueryAsync(cancellationToken);
    }

    private sealed class AdvisoryLease(NpgsqlConnection connection) : IAsyncDisposable
    {
        public ValueTask DisposeAsync() => connection.DisposeAsync();
    }
}
