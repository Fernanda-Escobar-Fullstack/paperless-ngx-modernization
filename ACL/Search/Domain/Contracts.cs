using System.Text.Json;
using System.Text.Json.Serialization;

namespace SearchAcl.Api.Domain;

public sealed record PaperlessPage(
    [property: JsonPropertyName("count")] int Count,
    [property: JsonPropertyName("next")] string? Next,
    [property: JsonPropertyName("results")] IReadOnlyList<PaperlessDocument> Results);

public sealed record PaperlessUserPage(
    [property: JsonPropertyName("next")] string? Next,
    [property: JsonPropertyName("results")] IReadOnlyList<PaperlessUser> Results);

public sealed record PaperlessUser(
    [property: JsonPropertyName("id")] long Id,
    [property: JsonPropertyName("username")] string? Username,
    [property: JsonPropertyName("groups")] IReadOnlyList<long>? GroupIds);

public sealed record PaperlessDocument(
    [property: JsonPropertyName("id")] long Id,
    [property: JsonPropertyName("title")] string? Title,
    [property: JsonPropertyName("content")] string? Content,
    [property: JsonPropertyName("created")] DateOnly? Created,
    [property: JsonPropertyName("modified")] DateTimeOffset? Modified,
    [property: JsonPropertyName("owner")] long? OwnerId,
    [property: JsonPropertyName("correspondent")] long? CorrespondentId,
    [property: JsonPropertyName("document_type")] long? DocumentTypeId,
    [property: JsonPropertyName("tags")] IReadOnlyList<long>? TagIds,
    [property: JsonPropertyName("permissions")] PaperlessPermissions? Permissions,
    [property: JsonPropertyName("custom_fields")] JsonElement? CustomFields);

public sealed record PaperlessPermissions(
    [property: JsonPropertyName("view")] PaperlessAccess? View);

public sealed record PaperlessAccess(
    [property: JsonPropertyName("users")] IReadOnlyList<long>? UserIds,
    [property: JsonPropertyName("groups")] IReadOnlyList<long>? GroupIds);

public sealed record SearchDocumentPayload(
    [property: JsonPropertyName("document_id")] long DocumentId,
    [property: JsonPropertyName("title")] string Title,
    [property: JsonPropertyName("content")] string Content,
    [property: JsonPropertyName("created_at")] string? CreatedAt,
    [property: JsonPropertyName("correspondent_id")] long? CorrespondentId,
    [property: JsonPropertyName("document_type_id")] long? DocumentTypeId,
    [property: JsonPropertyName("tags")] IReadOnlyList<long> Tags,
    [property: JsonPropertyName("owner_id")] string? OwnerId,
    [property: JsonPropertyName("permissions")] SearchDocumentPermissions Permissions,
    [property: JsonPropertyName("sourceVersion")] long SourceVersion,
    [property: JsonPropertyName("updated_at")] string UpdatedAt,
    [property: JsonPropertyName("metadata")] IReadOnlyDictionary<string, object?> Metadata);

public sealed record SearchDocumentPermissions(
    [property: JsonPropertyName("view_users")] IReadOnlyList<string> ViewUsers,
    [property: JsonPropertyName("view_groups")] IReadOnlyList<string> ViewGroups);

public sealed record SearchDeletePayload(
    [property: JsonPropertyName("document_id")] long DocumentId,
    [property: JsonPropertyName("sourceVersion")] long SourceVersion,
    [property: JsonPropertyName("deleted_at")] string DeletedAt);

public sealed record CloudEvent<T>(
    [property: JsonPropertyName("specversion")] string SpecVersion,
    [property: JsonPropertyName("type")] string Type,
    [property: JsonPropertyName("source")] string Source,
    [property: JsonPropertyName("id")] string Id,
    [property: JsonPropertyName("time")] string Time,
    [property: JsonPropertyName("datacontenttype")] string DataContentType,
    [property: JsonPropertyName("data")] T Data);

public sealed record StoredDocumentState(long DocumentId, string PayloadHash, long SourceVersion, bool IsDeleted);
public sealed record OutboxMessage(Guid Id, string Stream, string Payload, int AttemptCount);

public sealed class PaperlessSourceException(string message, Exception? inner = null) : Exception(message, inner);
public sealed class SearchSyncException(string message, Exception? inner = null) : Exception(message, inner);
