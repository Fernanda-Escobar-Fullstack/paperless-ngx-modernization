using OcrService.Domain.Jobs;

namespace OcrService.Application.Jobs;

public sealed record SubmitOcrJobCommand(
    string CallerId,
    string CorrelationId,
    string? IdempotencyKey,
    long? DocumentId,
    string? ClientReference,
    OcrOptions Options,
    SubmittedSource Source);

public abstract record SubmittedSource(string MimeType);

public sealed record UploadedSource(string Filename, string ContentType, long Length, Stream Content)
    : SubmittedSource(ContentType);

public sealed record ReferencedSource(Uri StorageUri, string? DeclaredMimeType)
    : SubmittedSource(DeclaredMimeType ?? "");

public sealed record SubmitOcrJobReceipt(OcrJob Job, bool Replayed);

public sealed record ListOcrJobsQuery(
    string CallerId,
    bool IsAdmin,
    string? Status,
    long? DocumentId,
    string? ClientReference,
    int Page,
    int PageSize);

public sealed record OcrJobPage(IReadOnlyList<OcrJob> Items, OcrJobPageMetadata Pagination);
public sealed record OcrJobPageMetadata(int Page, int PageSize, int TotalItems, int TotalPages);

// The API depends on this port, not on the queue or the OCR engine.
public interface IOcrJobSubmissionPort
{
    Task<SubmitOcrJobReceipt> SubmitAsync(SubmitOcrJobCommand command, CancellationToken cancellationToken);
}

public interface IOcrJobReader
{
    Task<OcrJobPage> ListJobsAsync(ListOcrJobsQuery query, CancellationToken token);
    Task<OcrJob> GetJobAsync(Guid jobId, string callerId, bool isAdmin, CancellationToken token);
    Task<OcrJob> CancelJobAsync(Guid jobId, string callerId, bool isAdmin, CancellationToken token);
    Task<OcrResult> GetResultAsync(Guid jobId, string callerId, bool isAdmin, CancellationToken token);
    Task<Stream> OpenArtifactAsync(Guid jobId, string callerId, bool isAdmin, CancellationToken token);
}

public sealed class SubmitOcrJobHandler(IOcrJobSubmissionPort submissionPort)
{
    public Task<SubmitOcrJobReceipt> HandleAsync(SubmitOcrJobCommand command, CancellationToken cancellationToken)
        => submissionPort.SubmitAsync(command, cancellationToken);
}

public sealed class OcrSubmissionException(int status, string code, string message) : Exception(message)
{
    public int Status { get; } = status;
    public string Code { get; } = code;
}
