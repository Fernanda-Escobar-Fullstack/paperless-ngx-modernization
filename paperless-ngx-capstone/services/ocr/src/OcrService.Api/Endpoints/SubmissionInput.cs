using System.Text.Json;
using OcrService.Application.Jobs;
using OcrService.Domain.Jobs;

namespace OcrService.Api.Endpoints;

// Parse incoming documents without depending on the OCR worker.
internal static class SubmissionInput
{
    private static readonly HashSet<string> SupportedTypes =
        ["application/pdf", "image/jpeg", "image/png", "image/tiff", "image/webp", "image/bmp", "image/gif"];

    public static async Task<SubmitOcrJobCommand> ReadAsync(
        HttpContext context, string callerId, string correlationId, string? idempotencyKey, CancellationToken token)
    {
        var request = context.Request;
        if (request.HasFormContentType && request.ContentType?.StartsWith("multipart/form-data", StringComparison.OrdinalIgnoreCase) == true)
        {
            var form = await request.ReadFormAsync(token);
            if (form.Files.Count != 1 || form.Files[0].Name != "file")
                throw Invalid("Exactly one file form field is required.");
            var file = form.Files[0];
            if (!SupportedTypes.Contains(file.ContentType))
                throw new OcrSubmissionException(415, "UNSUPPORTED_MEDIA_TYPE", "The document MIME type is not supported.");
            if (file.Length > 50L * 1024 * 1024)
                throw new OcrSubmissionException(413, "PAYLOAD_TOO_LARGE", "The maximum document size is 50 MiB.");
            if (file.Length == 0)
                throw Invalid("The file must not be empty.");
            var stream = file.OpenReadStream();
            try
            {
                await CheckSignatureAsync(stream, file.ContentType, token);
                var optionsText = form["options"].ToString();
                var options = string.IsNullOrWhiteSpace(optionsText) ? OcrOptions.Default : ReadOptions(optionsText);
                long? documentId = null;
                if (form.ContainsKey("documentId"))
                {
                    if (!long.TryParse(form["documentId"].ToString(), out var parsedId) || parsedId < 1)
                        throw Invalid("documentId must be a positive integer.");
                    documentId = parsedId;
                }
                var clientReference = form.ContainsKey("clientReference") ? form["clientReference"].ToString() : null;
                CheckReference(clientReference);
                return new SubmitOcrJobCommand(callerId, correlationId, idempotencyKey, documentId,
                    clientReference, options, new UploadedSource(Path.GetFileName(file.FileName),
                        file.ContentType, file.Length, stream));
            }
            catch { await stream.DisposeAsync(); throw; }
        }
        if (string.Equals(request.ContentType?.Split(';')[0].Trim(), "application/json", StringComparison.OrdinalIgnoreCase))
        {
            using var document = await JsonDocument.ParseAsync(request.Body, cancellationToken: token);
            var root = document.RootElement;
            if (root.ValueKind != JsonValueKind.Object || !root.TryGetProperty("source", out var source) ||
                source.ValueKind != JsonValueKind.Object ||
                !source.TryGetProperty("storageUri", out var uriValue) || uriValue.ValueKind != JsonValueKind.String ||
                !Uri.TryCreate(uriValue.GetString(), UriKind.Absolute, out var uri))
                throw Invalid("source.storageUri must be an absolute URI.");
            var mimeType = ReadOptionalString(source, "mimeType");
            if (mimeType is not null && !SupportedTypes.Contains(mimeType))
                throw Invalid("source.mimeType is not supported.");
            var documentId = ReadDocumentId(root);
            var clientReference = ReadOptionalString(root, "clientReference");
            CheckReference(clientReference);
            var options = root.TryGetProperty("options", out var rawOptions) ? ReadOptions(rawOptions) : OcrOptions.Default;
            return new SubmitOcrJobCommand(callerId, correlationId, idempotencyKey, documentId,
                clientReference, options, new ReferencedSource(uri, mimeType));
        }
        throw new OcrSubmissionException(415, "UNSUPPORTED_MEDIA_TYPE", "Use multipart/form-data or application/json.");
    }

    private static long? ReadDocumentId(JsonElement root)
    {
        if (!root.TryGetProperty("documentId", out var value)) return null;
        if (value.ValueKind != JsonValueKind.Number || !value.TryGetInt64(out var id) || id < 1)
            throw Invalid("documentId must be a positive integer.");
        return id;
    }

    private static void CheckReference(string? reference)
    {
        if (reference is { Length: > 128 }) throw Invalid("clientReference must be at most 128 characters.");
    }

    private static string? ReadOptionalString(JsonElement root, string name)
    {
        if (!root.TryGetProperty(name, out var value)) return null;
        if (value.ValueKind != JsonValueKind.String) throw Invalid($"{name} must be a string.");
        return value.GetString();
    }

    private static OcrOptions ReadOptions(string json)
    {
        using var document = JsonDocument.Parse(json);
        return ReadOptions(document.RootElement);
    }

    private static OcrOptions ReadOptions(JsonElement raw)
    {
        if (raw.ValueKind != JsonValueKind.Object) throw Invalid("options must be a JSON object.");
        var defaults = OcrOptions.Default;
        IReadOnlyList<string> languages = defaults.Languages;
        var mode = defaults.Mode;
        var outputType = defaults.OutputType;
        var clean = defaults.Clean;
        var deskew = defaults.Deskew;
        var rotatePages = defaults.RotatePages;
        var rotatePagesThreshold = defaults.RotatePagesThreshold;
        string? pages = null;
        int? imageDpi = null;
        long? maxImagePixels = null;
        var colorConversionStrategy = defaults.ColorConversionStrategy;
        var produceArchive = defaults.ProduceArchive;
        foreach (var property in raw.EnumerateObject())
        {
            // Options reject extra fields, as required by additionalProperties: false.
            switch (property.Name)
            {
                case "languages":
                    if (property.Value.ValueKind != JsonValueKind.Array)
                        throw Invalid("options.languages must be an array.");
                    languages = property.Value.EnumerateArray().Select(element =>
                        element.ValueKind == JsonValueKind.String ? element.GetString()! : "").ToArray();
                    break;
                case "mode": mode = RequiredString(property); break;
                case "outputType": outputType = RequiredString(property); break;
                case "clean": clean = RequiredString(property); break;
                case "deskew": deskew = RequiredBool(property); break;
                case "rotatePages": rotatePages = RequiredBool(property); break;
                case "rotatePagesThreshold":
                    if (property.Value.ValueKind != JsonValueKind.Number ||
                        !property.Value.TryGetDouble(out rotatePagesThreshold) ||
                        !double.IsFinite(rotatePagesThreshold))
                        throw Invalid("options.rotatePagesThreshold must be a finite number.");
                    break;
                case "pages": pages = RequiredString(property); break;
                case "imageDpi":
                    if (property.Value.ValueKind != JsonValueKind.Number || !property.Value.TryGetInt32(out var dpi))
                        throw Invalid("options.imageDpi must be an integer.");
                    imageDpi = dpi;
                    break;
                case "maxImagePixels":
                    if (property.Value.ValueKind != JsonValueKind.Number ||
                        !property.Value.TryGetInt64(out var pixels))
                        throw Invalid("options.maxImagePixels must be an integer.");
                    maxImagePixels = pixels;
                    break;
                case "colorConversionStrategy": colorConversionStrategy = RequiredString(property); break;
                case "produceArchive": produceArchive = RequiredBool(property); break;
                default: throw Invalid($"Unknown OCR option: {property.Name}.");
            }
        }
        var options = new OcrOptions(
            languages, mode, outputType, clean, deskew, rotatePages, rotatePagesThreshold,
            pages, imageDpi, maxImagePixels, colorConversionStrategy, produceArchive);
        var issue = OcrOptionValidation.Check(options);
        if (issue is not null) throw Invalid(issue);
        return options;
    }

    private static string RequiredString(JsonProperty p) => p.Value.ValueKind == JsonValueKind.String
        ? p.Value.GetString()! : throw Invalid($"options.{p.Name} must be a string.");
    private static bool RequiredBool(JsonProperty p) => p.Value.ValueKind switch
    {
        JsonValueKind.True => true,
        JsonValueKind.False => false,
        _ => throw Invalid($"options.{p.Name} must be a boolean.")
    };

    // Check file signatures, not only the untrusted MIME header.
    private static async Task CheckSignatureAsync(Stream stream, string mime, CancellationToken token)
    {
        var header = new byte[12];
        var count = 0;
        while (count < header.Length)
        {
            var read = await stream.ReadAsync(header.AsMemory(count, header.Length - count), token);
            if (read == 0) break;
            count += read;
        }
        if (stream.CanSeek) stream.Position = 0;
        var valid = mime switch
        {
            "application/pdf" => count >= 5 && header.AsSpan(0, 5).SequenceEqual("%PDF-"u8),
            "image/jpeg" => count >= 3 && header[0] == 0xFF && header[1] == 0xD8 && header[2] == 0xFF,
            "image/png" => count >= 8 && header.AsSpan(0, 8).SequenceEqual(new byte[] { 137, 80, 78, 71, 13, 10, 26, 10 }),
            "image/bmp" => count >= 2 && header[0] == (byte)'B' && header[1] == (byte)'M',
            "image/gif" => count >= 6 && (header.AsSpan(0, 6).SequenceEqual("GIF87a"u8) ||
                                              header.AsSpan(0, 6).SequenceEqual("GIF89a"u8)),
            "image/tiff" => count >= 4 && ((header[0] == 0x49 && header[1] == 0x49 && header[2] == 0x2A && header[3] == 0) ||
                                               (header[0] == 0x4D && header[1] == 0x4D && header[2] == 0 && header[3] == 0x2A)),
            "image/webp" => count >= 12 && header.AsSpan(0, 4).SequenceEqual("RIFF"u8) &&
                                              header.AsSpan(8, 4).SequenceEqual("WEBP"u8),
            _ => false
        };
        if (!valid) throw Invalid("The file content does not match its MIME type.");
        if (!stream.CanSeek) throw Invalid("Uploaded files must support resetting the input stream.");
    }

    private static OcrSubmissionException Invalid(string detail) => new(422, "VALIDATION_ERROR", detail);
}
