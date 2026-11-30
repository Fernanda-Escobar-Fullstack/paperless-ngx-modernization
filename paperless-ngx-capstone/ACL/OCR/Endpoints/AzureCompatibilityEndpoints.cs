using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using OcrAcl.Api.Adapters;
using OcrAcl.Api.Application;
using OcrAcl.Api.Application.Ports;
using OcrAcl.Api.Domain;

namespace OcrAcl.Api.Endpoints;

public static class AzureCompatibilityEndpoints
{
    private const string ApiVersion = "2024-11-30";
    private const int MaxDocumentBytes = 50 * 1024 * 1024;
    private static readonly Regex CorrelationPattern = new("^[A-Za-z0-9._:-]{8,128}$", RegexOptions.Compiled);

    public static IEndpointRouteBuilder MapAzureCompatibilityEndpoints(this IEndpointRouteBuilder endpoints)
    {
        endpoints.MapPost("/azure/documentintelligence/documentModels/{**operation}", AnalyzeAsync);
        endpoints.MapGet("/azure/documentintelligence/documentModels/{modelId}/analyzeResults/{resultId:guid}", GetResultAsync);
        endpoints.MapGet("/azure/documentintelligence/documentModels/{modelId}/analyzeResults/{resultId:guid}/pdf", GetPdfAsync);
        endpoints.MapPost("/documentintelligence/documentModels/{**operation}", AnalyzeAsync);
        endpoints.MapGet("/documentintelligence/documentModels/{modelId}/analyzeResults/{resultId:guid}", GetResultAsync);
        endpoints.MapGet("/documentintelligence/documentModels/{modelId}/analyzeResults/{resultId:guid}/pdf", GetPdfAsync);
        return endpoints;
    }

    private static async Task<IResult> AnalyzeAsync(
        HttpRequest request,
        string? operation,
        OcrFacade facade,
        OcrServiceOptions options,
        IConfiguration configuration,
        CancellationToken cancellationToken)
    {
        if (!Authorize(request, configuration)) return AzureError(401, "Unauthorized", "A valid OCR API key is required.");
        request.HttpContext.Response.Headers.CacheControl = "no-store";
        if (!string.Equals(request.Query["api-version"].ToString(), ApiVersion, StringComparison.Ordinal))
            return AzureError(400, "InvalidRequest", $"api-version must be {ApiVersion}.");
        if (operation is null || !operation.EndsWith(":analyze", StringComparison.Ordinal))
            return AzureError(404, "NotFound", "The requested OCR operation does not exist.");

        var modelId = operation[..^":analyze".Length];
        if (modelId != "prebuilt-read")
            return AzureError(404, "ModelNotFound", "Only the prebuilt-read model is supported.");
        if (request.ContentLength is > 70L * 1024 * 1024)
            return AzureError(413, "RequestTooLarge", "The encoded document exceeds the supported size.");

        string? encodedDocument;
        try
        {
            using var body = await JsonDocument.ParseAsync(request.Body, cancellationToken: cancellationToken);
            encodedDocument = body.RootElement.TryGetProperty("base64Source", out var source) &&
                              source.ValueKind == JsonValueKind.String
                ? source.GetString()
                : null;
        }
        catch (JsonException)
        {
            return AzureError(400, "InvalidRequest", "The request body must contain a base64Source document.");
        }

        if (string.IsNullOrWhiteSpace(encodedDocument))
            return AzureError(400, "InvalidRequest", "Only base64Source is supported; remote URLs are not accepted.");
        if (encodedDocument.Length > ((MaxDocumentBytes + 2) / 3) * 4)
            return AzureError(413, "RequestTooLarge", "The document exceeds the 50 MiB limit.");

        byte[] bytes;
        try { bytes = Convert.FromBase64String(encodedDocument); }
        catch (FormatException) { return AzureError(400, "InvalidRequest", "base64Source is not valid base64."); }
        if (bytes.Length == 0) return AzureError(400, "InvalidRequest", "The document is empty.");
        if (bytes.Length > MaxDocumentBytes) return AzureError(413, "RequestTooLarge", "The document exceeds the 50 MiB limit.");

        var (mimeType, extension) = DetectType(bytes);
        if (mimeType is null) return AzureError(415, "UnsupportedMediaType", "The document must be PDF, JPEG, PNG, TIFF, or WebP.");

        var correlationId = request.Headers["X-Correlation-ID"].FirstOrDefault();
        if (correlationId is null || !CorrelationPattern.IsMatch(correlationId))
            correlationId = Guid.NewGuid().ToString("D");
        request.HttpContext.Response.Headers["X-Correlation-ID"] = correlationId;

        try
        {
            await using var stream = new MemoryStream(bytes, writable: false);
            var command = new OcrParseCommand(stream, $"paperless-input{extension}", mimeType,
                new PaperlessParserContext(), ProduceArchive: true, RequestId: correlationId);
            var accepted = await facade.SubmitAsync(command, cancellationToken);
            var resultId = accepted.JobId;
            var endpoint = (configuration["OCR_ACL_OPERATION_ENDPOINT"] ?? $"{request.Scheme}://{request.Host}").TrimEnd('/');
            var location = $"{endpoint}/documentintelligence/documentModels/{modelId}/analyzeResults/{resultId:D}?api-version={ApiVersion}";
            request.HttpContext.Response.Headers["Operation-Location"] = location;
            request.HttpContext.Response.Headers["Retry-After"] = "1";
            return Results.Accepted(location, new { status = "running" });
        }
        catch (OcrContractException error) { return AzureError(422, "InvalidDocument", error.Message); }
        catch (OcrServiceException error)
        {
            var status = error.Code switch
            {
                "OCR_ENCRYPTED_DOCUMENT" or "OCR_UNREADABLE_DOCUMENT" => 422,
                "OCR_TIMEOUT" => 504,
                _ => 502
            };
            return AzureError(status, error.Code ?? "OcrFailed", error.Message);
        }
        catch (HttpRequestException)
        { return AzureError(502, "OcrUnavailable", "The OCR service is unavailable."); }
        catch (JsonException)
        { return AzureError(502, "InvalidOcrResponse", "The OCR service returned an invalid response."); }
        catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested)
        { return AzureError(504, "Timeout", "OCR processing exceeded its configured timeout."); }
    }

    private static async Task<IResult> GetResultAsync(
        HttpRequest request, string modelId, Guid resultId,
        OcrFacade facade, IConfiguration configuration, CancellationToken cancellationToken)
    {
        if (!Authorize(request, configuration)) return AzureError(401, "Unauthorized", "A valid OCR API key is required.");
        request.HttpContext.Response.Headers.CacheControl = "no-store";
        if (!string.Equals(request.Query["api-version"].ToString(), ApiVersion, StringComparison.Ordinal))
            return AzureError(400, "InvalidRequest", $"api-version must be {ApiVersion}.");
        if (modelId != "prebuilt-read") return AzureError(404, "ModelNotFound", "Only the prebuilt-read model is supported.");
        var correlationId = resultId.ToString("D");
        OcrJobStatus status;
        try { status = await facade.GetStatusAsync(resultId, correlationId, cancellationToken); }
        catch (OcrServiceException error) { return MapServiceError(error); }
        catch (OcrContractException) { return AzureError(502, "InvalidOcrResponse", "The OCR service returned an invalid response."); }
        catch (JsonException) { return AzureError(502, "InvalidOcrResponse", "The OCR service returned an invalid response."); }
        catch (HttpRequestException) { return AzureError(502, "OcrUnavailable", "The OCR service is unavailable."); }
        var jobStatus = status.Status.ToLowerInvariant();
        if (jobStatus is "queued" or "processing")
        {
            request.HttpContext.Response.Headers["Retry-After"] = "1";
            return Results.Json(new { status = "running" });
        }
        if (jobStatus is "failed" or "cancelled")
            return Results.Json(new { status = "failed", error = new { code = status.Failure?.Code ?? "OcrFailed", message = status.Failure?.Message ?? "OCR job failed." } });
        if (jobStatus != "succeeded") return AzureError(502, "InvalidOcrStatus", "OCR service returned an unsupported job status.");
        OcrServiceResult result;
        try { result = await facade.GetResultAsync(resultId, correlationId, cancellationToken); }
        catch (OcrServiceException error) { return MapServiceError(error); }
        catch (OcrContractException) { return AzureError(502, "InvalidOcrResponse", "The OCR service returned an invalid response."); }
        catch (JsonException) { return AzureError(502, "InvalidOcrResponse", "The OCR service returned an invalid response."); }
        catch (HttpRequestException) { return AzureError(502, "OcrUnavailable", "The OCR service is unavailable."); }
        if (result.JobId != resultId || result.PageCount < 1 || result.Text is null)
            return AzureError(502, "InvalidOcrResult", "OCR service returned an invalid result.");
        var completedAt = DateTimeOffset.UtcNow;
        return Results.Json(new
        {
            status = "succeeded",
            createdDateTime = completedAt,
            lastUpdatedDateTime = completedAt,
            analyzeResult = new
            {
                apiVersion = ApiVersion,
                modelId,
                stringIndexType = "unicodeCodePoint",
                content = result.Text,
                pages = Array.Empty<object>()
            }
        });
    }

    private static async Task<IResult> GetPdfAsync(
        HttpRequest request, string modelId, Guid resultId,
        OcrFacade facade, IConfiguration configuration, CancellationToken cancellationToken)
    {
        if (!Authorize(request, configuration)) return AzureError(401, "Unauthorized", "A valid OCR API key is required.");
        request.HttpContext.Response.Headers.CacheControl = "no-store";
        if (!string.Equals(request.Query["api-version"].ToString(), ApiVersion, StringComparison.Ordinal))
            return AzureError(400, "InvalidRequest", $"api-version must be {ApiVersion}.");
        if (modelId != "prebuilt-read") return AzureError(404, "ModelNotFound", "Only the prebuilt-read model is supported.");
        var correlationId = resultId.ToString("D");
        try
        {
            var status = await facade.GetStatusAsync(resultId, correlationId, cancellationToken);
            if (status.Status.ToLowerInvariant() is "queued" or "processing")
            {
                request.HttpContext.Response.Headers["Retry-After"] = "1";
                return Results.StatusCode(StatusCodes.Status202Accepted);
            }
            if (status.Status.ToLowerInvariant() != "succeeded") return AzureError(404, "ResultNotFound", "The searchable PDF result is unavailable.");
            var result = await facade.GetResultAsync(resultId, correlationId, cancellationToken);
            if (result.Artifact is null) return AzureError(404, "ResultNotFound", "The searchable PDF result is unavailable.");
            var bytes = await facade.DownloadArtifactAsync(resultId, result.Artifact, correlationId, cancellationToken);
            return Results.File(bytes, "application/pdf", "ocr-archive.pdf");
        }
        catch (OcrServiceException error) { return MapServiceError(error); }
        catch (OcrContractException) { return AzureError(502, "InvalidOcrResponse", "The OCR service returned an invalid response."); }
        catch (JsonException) { return AzureError(502, "InvalidOcrResponse", "The OCR service returned an invalid response."); }
        catch (HttpRequestException) { return AzureError(502, "OcrUnavailable", "The OCR service is unavailable."); }
    }

    private static bool Authorize(HttpRequest request, IConfiguration configuration)
    {
        var expected = configuration["OCR_ACL_MONOLITH_API_KEY"];
        var supplied = request.Headers["Ocp-Apim-Subscription-Key"].FirstOrDefault();
        if (string.IsNullOrWhiteSpace(expected) || expected.Length < 32 || string.IsNullOrEmpty(supplied)) return false;
        return CryptographicOperations.FixedTimeEquals(Encoding.UTF8.GetBytes(expected), Encoding.UTF8.GetBytes(supplied));
    }

    private static IResult AzureError(int status, string code, string message) =>
        Results.Json(new { error = new { code, message } }, statusCode: status);

    private static IResult MapServiceError(OcrServiceException error) => error.Code switch
    {
        "OCR_JOB_NOT_FOUND" => AzureError(404, "ResultNotFound", "The OCR result was not found or has expired."),
        "OCR_ENCRYPTED_DOCUMENT" or "OCR_UNREADABLE_DOCUMENT" => AzureError(422, error.Code, error.Message),
        "OCR_TIMEOUT" => AzureError(504, error.Code, error.Message),
        _ => AzureError(502, error.Code ?? "OcrFailed", error.Message)
    };

    private static (string? MimeType, string Extension) DetectType(ReadOnlySpan<byte> bytes)
    {
        if (bytes.Length >= 5 && bytes[..5].SequenceEqual("%PDF-"u8)) return ("application/pdf", ".pdf");
        if (bytes.Length >= 8 && bytes[..8].SequenceEqual(new byte[] { 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a })) return ("image/png", ".png");
        if (bytes.Length >= 3 && bytes[0] == 0xff && bytes[1] == 0xd8 && bytes[2] == 0xff) return ("image/jpeg", ".jpg");
        if (bytes.Length >= 2 && bytes[0] == (byte)'B' && bytes[1] == (byte)'M') return ("image/bmp", ".bmp");
        if (bytes.Length >= 6 && (bytes[..6].SequenceEqual("GIF87a"u8) || bytes[..6].SequenceEqual("GIF89a"u8))) return ("image/gif", ".gif");
        if (bytes.Length >= 4 && (bytes[..4].SequenceEqual("II*\0"u8) || bytes[..4].SequenceEqual("MM\0*"u8))) return ("image/tiff", ".tiff");
        if (bytes.Length >= 12 && bytes[..4].SequenceEqual("RIFF"u8) && bytes[8..12].SequenceEqual("WEBP"u8)) return ("image/webp", ".webp");
        return (null, string.Empty);
    }
}
