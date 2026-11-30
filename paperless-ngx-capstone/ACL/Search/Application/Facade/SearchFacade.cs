using System.Security.Cryptography;
using System.Text;
using SearchAcl.Api.Application.Ports;
using SearchAcl.Api.Application.Translators;
using SearchAcl.Api.Domain;

namespace SearchAcl.Api.Application.Facade;

public sealed class SearchFacade(
    IPaperlessDocumentPort paperless,
    ISearchSyncStatePort state,
    ISearchEventPublisherPort publisher,
    PaperlessTranslator translator,
    int outboxBatchSize,
    ILogger<SearchFacade> logger)
{
    public async Task SynchronizeAsync(CancellationToken cancellationToken)
    {
        await using var lease = await state.TryAcquireScanLeaseAsync(cancellationToken);
        if (lease is null) return;

        var scanId = Guid.NewGuid();
        var userNames = new Dictionary<long, string>();
        var groupMembers = new Dictionary<long, List<string>>();
        await foreach (var user in paperless.ReadAllUsersAsync(cancellationToken))
        {
            if (user.Id <= 0 || string.IsNullOrWhiteSpace(user.Username) || !userNames.TryAdd(user.Id, user.Username))
                throw new SearchSyncException("Paperless returned an invalid or duplicate user identity; aborting the scan.");
            foreach (var groupId in user.GroupIds ?? [])
            {
                if (!groupMembers.TryGetValue(groupId, out var members))
                    groupMembers[groupId] = members = [];
                members.Add(user.Username);
            }
        }
        var immutableGroupMembers = groupMembers.ToDictionary(
            entry => entry.Key,
            entry => (IReadOnlyList<string>)entry.Value.Distinct(StringComparer.Ordinal).Order(StringComparer.Ordinal).ToArray());

        await foreach (var document in paperless.ReadAllDocumentsAsync(cancellationToken))
        {
            cancellationToken.ThrowIfCancellationRequested();
            await RecordDocumentAsync(scanId, document, userNames, immutableGroupMembers, cancellationToken);
        }

        var missing = await state.GetDocumentsMissingFromScanAsync(scanId, cancellationToken);
        var confirmedDeleted = new List<StoredDocumentState>();
        foreach (var stateSnapshot in missing)
        {
            var currentDocument = await paperless.FindDocumentAsync(stateSnapshot.DocumentId, cancellationToken);
            if (currentDocument is null)
                confirmedDeleted.Add(stateSnapshot);
            else
                await RecordDocumentAsync(scanId, currentDocument, userNames, immutableGroupMembers, cancellationToken);
        }
        foreach (var deleted in confirmedDeleted)
        {
            var eventJson = translator.CreateDeleteEvent(deleted.DocumentId, checked(deleted.SourceVersion + 1));
            await state.RecordDeletionAsync(deleted, eventJson, cancellationToken);
        }

        await PublishOutboxAsync(cancellationToken);
    }

    private async Task RecordDocumentAsync(Guid scanId, PaperlessDocument document,
        IReadOnlyDictionary<long, string> userNames,
        IReadOnlyDictionary<long, IReadOnlyList<string>> groupMembers,
        CancellationToken cancellationToken)
    {
        var hash = translator.ComputePayloadHash(document, userNames, groupMembers);
        var current = await state.GetDocumentStateAsync(document.Id, cancellationToken);
        var changed = current is null || current.IsDeleted || !FixedHashEquals(current.PayloadHash, hash);
        var version = current is null ? 1 : changed ? checked(current.SourceVersion + 1) : current.SourceVersion;
        var eventJson = changed ? translator.CreateUpsertEvent(document, version, userNames, groupMembers) : null;
        await state.RecordDocumentAsync(scanId, document, hash, version, eventJson, cancellationToken);
    }

    public async Task PublishOutboxAsync(CancellationToken cancellationToken)
    {
        while (true)
        {
            var pending = await state.ReadPendingEventsAsync(outboxBatchSize, cancellationToken);
            if (pending.Count == 0) return;

            foreach (var message in pending)
            {
                try
                {
                    var streamMessageId = await publisher.PublishAsync(message, cancellationToken);
                    await state.MarkEventPublishedAsync(message.Id, streamMessageId, cancellationToken);
                }
                catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
                {
                    throw;
                }
                catch (Exception error)
                {
                    var safeErrorCode = error is StackExchange.Redis.RedisException ? "BROKER_UNAVAILABLE" : "PUBLISH_FAILED";
                    await state.RecordPublishFailureAsync(message.Id, safeErrorCode, cancellationToken);
                    logger.LogWarning("Could not publish Search outbox event {EventId} ({FailureType}); it remains pending for retry.",
                        message.Id, error.GetType().Name);
                    return;
                }
            }
        }
    }

    private static bool FixedHashEquals(string left, string right) =>
        CryptographicOperations.FixedTimeEquals(Encoding.ASCII.GetBytes(left), Encoding.ASCII.GetBytes(right));
}
