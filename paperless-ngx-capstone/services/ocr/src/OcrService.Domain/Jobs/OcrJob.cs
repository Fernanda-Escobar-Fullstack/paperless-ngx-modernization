namespace OcrService.Domain.Jobs;

public sealed record OcrJob(
    Guid JobId,
    string Status,
    long? DocumentId,
    string? ClientReference,
    OcrJobSource Source,
    OcrOptions Options,
    int Attempts,
    DateTimeOffset CreatedAt,
    DateTimeOffset? StartedAt = null,
    DateTimeOffset? FinishedAt = null,
    DateTimeOffset? ExpiresAt = null,
    OcrFailure? Failure = null);

public sealed record OcrFailure(string Code, string Message, bool Retryable);

public sealed record OcrJobSource(string Kind, string? Filename, string? MimeType, long? SizeBytes);

public sealed record OcrOptions(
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
    bool ProduceArchive = true)
{
    public static OcrOptions Default => new(
        ["eng"], "skip", "pdfa", "clean", true, true, 12.0, null, null, null, "RGB", true);
}

public sealed record OcrArtifact(string Href, string MimeType, long SizeBytes, string Sha256);

public sealed record OcrResult(
    Guid JobId,
    long? DocumentId,
    string? ClientReference,
    string Text,
    int PageCount,
    double? AverageConfidence,
    OcrArtifact? Artifact,
    IReadOnlyList<string>? Warnings,
    DateTimeOffset? CompletedAt);
