namespace OcrAcl.Api.Domain;

public record PaperlessParserContext(int? MailRuleId = null);

public record OcrParseCommand(
    Stream Document,
    string FileName,
    string MimeType,
    PaperlessParserContext Context,
    bool ProduceArchive,
    string RequestId);

public record OcrServiceOptions(
    IReadOnlyList<string> Languages,
    string Mode,
    string OutputType,
    string Clean,
    bool Deskew,
    bool RotatePages,
    double RotatePagesThreshold,
    string? Pages,
    int? ImageDpi,
    long? MaxImagePixels,
    string ColorConversionStrategy,
    bool ProduceArchive);

public record OcrJobAccepted(Guid JobId, string Status);

public record OcrJobStatus(Guid JobId, string Status, OcrFailure? Failure = null);

public record OcrFailure(string Code, string Message, bool Retryable);

public record OcrArtifact(string Href, string MimeType, long SizeBytes, string Sha256);

public record OcrServiceResult(Guid JobId, string Text, int PageCount, OcrArtifact? Artifact);

public record OcrServiceExecutionResult(
    Guid JobId,
    string Text,
    int PageCount,
    byte[]? Archive,
    string? ArchiveSha256);

public record PaperlessParseResult(
    string RequestId,
    string Text,
    DateTimeOffset? Date,
    string? ArchivePath,
    string? ArchiveSha256,
    int? PageCount);

public record ParseArtifact(byte[] Content, string ContentType, string Sha256);

public class OcrServiceException(string message, string? code = null, Exception? inner = null)
    : Exception(message, inner)
{
    public string? Code { get; } = code;
}

public class OcrContractException(string message)
    : Exception(message);
