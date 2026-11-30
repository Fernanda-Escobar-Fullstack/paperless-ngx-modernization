using System.Text.Json;
using System.Text.Json.Serialization;

namespace OcrService.Api.Security;

public static class ContractProblem
{
    private static readonly JsonSerializerOptions Options = new(JsonSerializerDefaults.Web)
    {
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull
    };

    public static Task WriteAsync(HttpContext context, int status, string code, string detail)
    {
        var correlationId = context.Items["CorrelationId"] as string ?? Guid.NewGuid().ToString("D");
        var logger = context.RequestServices.GetService<ILoggerFactory>()?.CreateLogger("ocr.api");
        if (status >= 500)
            logger?.LogError("OCR_REQUEST_REJECTED HttpStatus={HttpStatus} ErrorCode={ErrorCode} CorrelationId={CorrelationId}",
                status, code, correlationId);
        else
            logger?.LogWarning("OCR_REQUEST_REJECTED HttpStatus={HttpStatus} ErrorCode={ErrorCode} CorrelationId={CorrelationId}",
                status, code, correlationId);
        context.Response.Headers["X-Correlation-ID"] = correlationId;
        if (status is 503 or 429) context.Response.Headers["Retry-After"] = "3";
        // Return safe errors; do not include file content, JWTs or stack traces.
        var body = new
        {
            type = "about:blank",
            title = status switch
            {
                400 => "Bad Request", 401 => "Unauthorized", 403 => "Forbidden",
                409 => "Conflict", 413 => "Payload Too Large", 415 => "Unsupported Media Type", 404 => "Not Found", 410 => "Gone",
                422 => "Unprocessable Entity", 429 => "Too Many Requests",
                503 => "Service Unavailable", _ => "Internal Server Error"
            },
            status,
            detail,
            instance = context.Request.Path.Value ?? "/v1/ocr/jobs",
            code,
            correlationId
        };
        return Results.Json(body, Options, "application/problem+json", status).ExecuteAsync(context);
    }
}
