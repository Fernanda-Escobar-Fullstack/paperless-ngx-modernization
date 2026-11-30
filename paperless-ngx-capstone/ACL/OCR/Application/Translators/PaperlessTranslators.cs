using OcrAcl.Api.Domain;

namespace OcrAcl.Api.Application;

public class PaperlessRequestTranslator
{
    private static readonly HashSet<string> SupportedMimeTypes =
    [
        "application/pdf", "image/jpeg", "image/png", "image/tiff", "image/webp", "image/bmp", "image/gif"
    ];

    public string ValidateAndGetRequestId(OcrParseCommand command)
    {
        if (!SupportedMimeTypes.Contains(command.MimeType))
            throw new OcrContractException($"Unsupported document media type: {command.MimeType}.");
        if (string.IsNullOrWhiteSpace(command.FileName) ||
            command.FileName.Contains('/') || command.FileName.Contains('\\'))
            throw new OcrContractException("The document filename must be a plain filename.");
        if (command.Context.MailRuleId is < 0)
            throw new OcrContractException("The parser mail rule id cannot be negative.");

        return command.RequestId;
    }
}

public class PaperlessResultTranslator
{
    public PaperlessParseResult ToPaperlessResult(
        OcrServiceExecutionResult serviceResult,
        string requestId,
        string mimeType,
        string? archivePath) =>
        new(
            requestId,
            serviceResult.Text,
            Date: null,
            ArchivePath: archivePath,
            ArchiveSha256: serviceResult.ArchiveSha256,
            PageCount: string.Equals(mimeType, "application/pdf", StringComparison.OrdinalIgnoreCase)
                ? serviceResult.PageCount
                : null);
}

public static class OcrWireTranslator
{
    public static string SerializeOptions(OcrServiceOptions options) =>
        System.Text.Json.JsonSerializer.Serialize(new
        {
            languages = options.Languages,
            mode = options.Mode,
            outputType = options.OutputType,
            clean = options.Clean,
            deskew = options.Deskew,
            rotatePages = options.RotatePages,
            rotatePagesThreshold = options.RotatePagesThreshold,
            pages = options.Pages,
            imageDpi = options.ImageDpi,
            maxImagePixels = options.MaxImagePixels,
            colorConversionStrategy = options.ColorConversionStrategy,
            produceArchive = options.ProduceArchive
        }, new System.Text.Json.JsonSerializerOptions
        {
            DefaultIgnoreCondition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull
        });

    public static OcrJobAccepted? ReadAccepted(string json) =>
        System.Text.Json.JsonSerializer.Deserialize<OcrJobAccepted>(json, JsonOptions);

    public static OcrJobStatus? ReadStatus(string json) =>
        System.Text.Json.JsonSerializer.Deserialize<OcrJobStatus>(json, JsonOptions);

    public static OcrServiceResult? ReadResult(string json) =>
        System.Text.Json.JsonSerializer.Deserialize<OcrServiceResult>(json, JsonOptions);

    public static System.Text.Json.JsonSerializerOptions JsonOptions { get; } =
        new(System.Text.Json.JsonSerializerDefaults.Web);
}
