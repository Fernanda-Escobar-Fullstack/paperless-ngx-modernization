using SearchAcl.Api.Domain;

namespace SearchAcl.Api.Application.Ports;

public interface IPaperlessDocumentPort
{
    IAsyncEnumerable<PaperlessUser> ReadAllUsersAsync(CancellationToken cancellationToken);
    IAsyncEnumerable<PaperlessDocument> ReadAllDocumentsAsync(CancellationToken cancellationToken);
    Task<PaperlessDocument?> FindDocumentAsync(long documentId, CancellationToken cancellationToken);
}

public interface ISearchSyncStatePort
{
    Task InitializeAsync(CancellationToken cancellationToken);
    Task<IAsyncDisposable?> TryAcquireScanLeaseAsync(CancellationToken cancellationToken);
    Task<StoredDocumentState?> GetDocumentStateAsync(long documentId, CancellationToken cancellationToken);
    Task RecordDocumentAsync(Guid scanId, PaperlessDocument document, string payloadHash,
        long sourceVersion, string? eventJson, CancellationToken cancellationToken);
    Task<IReadOnlyList<StoredDocumentState>> GetDocumentsMissingFromScanAsync(Guid scanId,
        CancellationToken cancellationToken);
    Task RecordDeletionAsync(StoredDocumentState state, string eventJson, CancellationToken cancellationToken);
    Task<IReadOnlyList<OutboxMessage>> ReadPendingEventsAsync(int limit, CancellationToken cancellationToken);
    Task MarkEventPublishedAsync(Guid eventId, string streamMessageId, CancellationToken cancellationToken);
    Task RecordPublishFailureAsync(Guid eventId, string errorCode, CancellationToken cancellationToken);
    Task<bool> IsReadyAsync(CancellationToken cancellationToken);
}

public interface ISearchEventPublisherPort
{
    Task<string> PublishAsync(OutboxMessage message, CancellationToken cancellationToken);
}
