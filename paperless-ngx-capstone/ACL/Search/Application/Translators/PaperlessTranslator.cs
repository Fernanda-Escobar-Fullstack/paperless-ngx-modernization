using System.Security.Cryptography;
using System.Text.Json;
using SearchAcl.Api.Domain;

namespace SearchAcl.Api.Application.Translators;

public sealed class PaperlessTranslator
{
    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web);

    public SearchDocumentPayload ToSearchPayload(
        PaperlessDocument source,
        long sourceVersion,
        IReadOnlyDictionary<long, string> userNames,
        IReadOnlyDictionary<long, IReadOnlyList<string>> groupMembers)
    {
        if (source.Id <= 0) throw new SearchSyncException("Paperless returned a document without a valid id.");
        if (source.Permissions?.View is null)
            throw new SearchSyncException($"Paperless document {source.Id} did not include full view permissions; refusing to index it.");

        if (source.Modified is null)
            throw new SearchSyncException($"Paperless document {source.Id} did not include its modification timestamp.");
        var title = string.IsNullOrWhiteSpace(source.Title) ? $"Document {source.Id}" : source.Title.Trim();
        var permissions = source.Permissions.View;
        var metadata = new Dictionary<string, object?>();
        if (source.CustomFields is { ValueKind: JsonValueKind.Array } customFields)
            metadata["customFields"] = customFields;

        var viewUserNames = (permissions.UserIds ?? []).Distinct()
            .Select(id => ResolveUserName(id, userNames, source.Id))
            .Concat((permissions.GroupIds ?? []).Distinct().Where(groupMembers.ContainsKey)
                .SelectMany(groupId => groupMembers[groupId]))
            .Distinct(StringComparer.Ordinal)
            .Order(StringComparer.Ordinal)
            .ToArray();
        var ownerName = source.OwnerId is null ? null : ResolveUserName(source.OwnerId.Value, userNames, source.Id);

        return new SearchDocumentPayload(
            source.Id,
            title,
            source.Content ?? string.Empty,
            source.Created?.ToString("yyyy-MM-dd"),
            source.CorrespondentId,
            source.DocumentTypeId,
            (source.TagIds ?? []).Distinct().Order().ToArray(),
            ownerName,
            new SearchDocumentPermissions(
                viewUserNames,
                (permissions.GroupIds ?? []).Distinct().Order().Select(id => id.ToString(System.Globalization.CultureInfo.InvariantCulture)).ToArray()),
            sourceVersion,
            source.Modified.Value.ToUniversalTime().ToString("O"),
            metadata);
    }

    public string ComputePayloadHash(PaperlessDocument source, IReadOnlyDictionary<long, string> userNames,
        IReadOnlyDictionary<long, IReadOnlyList<string>> groupMembers)
    {
        var canonical = ToSearchPayload(source, 1, userNames, groupMembers) with { SourceVersion = 0 };
        var bytes = JsonSerializer.SerializeToUtf8Bytes(canonical, JsonOptions);
        return Convert.ToHexString(SHA256.HashData(bytes)).ToLowerInvariant();
    }

    public string CreateUpsertEvent(PaperlessDocument source, long sourceVersion,
        IReadOnlyDictionary<long, string> userNames,
        IReadOnlyDictionary<long, IReadOnlyList<string>> groupMembers)
    {
        var eventId = Guid.NewGuid();
        var cloudEvent = new CloudEvent<SearchDocumentPayload>(
            "1.0",
            "org.paperless-ngx.search.document.upserted.v1",
            "/services/acl/search",
            eventId.ToString("D"),
            DateTimeOffset.UtcNow.ToString("O"),
            "application/json",
            ToSearchPayload(source, sourceVersion, userNames, groupMembers));
        return JsonSerializer.Serialize(cloudEvent, JsonOptions);
    }

    public string CreateDeleteEvent(long documentId, long sourceVersion)
    {
        var cloudEvent = new CloudEvent<SearchDeletePayload>(
            "1.0",
            "org.paperless-ngx.search.document.deleted.v1",
            "/services/acl/search",
            Guid.NewGuid().ToString("D"),
            DateTimeOffset.UtcNow.ToString("O"),
            "application/json",
            new SearchDeletePayload(documentId, sourceVersion, DateTimeOffset.UtcNow.ToString("O")));
        return JsonSerializer.Serialize(cloudEvent, JsonOptions);
    }

    private static string ResolveUserName(long userId, IReadOnlyDictionary<long, string> userNames, long documentId) =>
        userNames.TryGetValue(userId, out var username)
            ? username
            : throw new SearchSyncException($"Paperless user {userId} referenced by document {documentId} could not be mapped to a username.");
}
