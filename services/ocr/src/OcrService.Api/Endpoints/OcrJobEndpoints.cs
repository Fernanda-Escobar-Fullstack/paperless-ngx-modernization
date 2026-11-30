using System.Globalization;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;
using OcrService.Api.Security;
using OcrService.Application.Jobs;

namespace OcrService.Api.Endpoints;

public static partial class OcrJobEndpoints
{
    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web)
    {
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull
    };

    [GeneratedRegex("^[A-Za-z0-9._:-]{8,128}$", RegexOptions.CultureInvariant)]
    private static partial Regex HeaderPattern();

    public static IEndpointRouteBuilder MapOcrJobEndpoints(this IEndpointRouteBuilder routes)
    {
        routes.MapPost("/v1/ocr/jobs", CreateJobAsync)
            .RequireAuthorization(OcrJwtAuthorization.ExtractPolicy);
        routes.MapGet("/v1/ocr/jobs", ListJobsAsync)
            .RequireAuthorization(OcrJwtAuthorization.ReadPolicy);
        routes.MapGet("/v1/ocr/jobs/{jobId:guid}", ReadJobAsync)
            .RequireAuthorization(OcrJwtAuthorization.ReadPolicy);
        routes.MapPost("/v1/ocr/jobs/{jobId:guid}/cancel", CancelJobAsync)
            .RequireAuthorization(OcrJwtAuthorization.CancelPolicy);
        routes.MapGet("/v1/ocr/jobs/{jobId:guid}/result", ReadResultAsync)
            .RequireAuthorization(OcrJwtAuthorization.ReadPolicy);
        routes.MapGet("/v1/ocr/jobs/{jobId:guid}/result/artifact", ReadArtifactAsync)
            .RequireAuthorization(OcrJwtAuthorization.ReadPolicy);
        return routes;
    }

    public static async Task CorrelationMiddleware(HttpContext context, RequestDelegate next)
    {
        if (!context.Request.Path.StartsWithSegments("/v1/ocr/jobs", StringComparison.OrdinalIgnoreCase))
        {
            await next(context);
            return;
        }
        var values = context.Request.Headers["X-Correlation-ID"];
        var correlationId = values.Count == 0 ? Guid.NewGuid().ToString("D") : values.ToString();
        context.Items["CorrelationId"] = correlationId;
        if (values.Count > 1 || !HeaderPattern().IsMatch(correlationId))
        {
            // The API gateway normally creates this header; direct clients can omit it.
            context.Items["CorrelationId"] = Guid.NewGuid().ToString("D");
            await ContractProblem.WriteAsync(context, 400, "INVALID_CORRELATION_ID",
                "X-Correlation-ID must contain 8-128 allowed characters.");
            return;
        }
        context.Response.OnStarting(() =>
        {
            context.Response.Headers["X-Correlation-ID"] = correlationId;
            return Task.CompletedTask;
        });
        await next(context);
    }

    private static async Task ReadJobAsync(HttpContext context, Guid jobId, IOcrJobReader reader, CancellationToken token)
    {
        await ExecuteReadAsync(context, async (callerId, isAdmin) =>
        {
            var job = await reader.GetJobAsync(jobId, callerId, isAdmin, token);
            if (job.Status is "queued" or "processing") context.Response.Headers["Retry-After"] = "3";
            return Results.Json(job, JsonOptions);
        });
    }

    private static async Task ListJobsAsync(HttpContext context, IOcrJobReader reader, CancellationToken token)
    {
        var callerId = context.User.FindFirst("sub")?.Value;
        if (string.IsNullOrWhiteSpace(callerId))
        {
            await ContractProblem.WriteAsync(context, 401, "UNAUTHENTICATED", "The token must identify the caller.");
            return;
        }

        var query = context.Request.Query;
        var page = ParseInteger(query["page"], query.ContainsKey("page"), 1, 1, int.MaxValue, "page");
        var pageSize = ParseInteger(query["pageSize"], query.ContainsKey("pageSize"), 20, 1, 100, "pageSize");
        var documentId = ParseLong(query["documentId"], query.ContainsKey("documentId"), "documentId");
        var status = query["status"].FirstOrDefault();
        var clientReference = query["clientReference"].FirstOrDefault();
        if (query["status"].Count > 1 || query["documentId"].Count > 1 || query["clientReference"].Count > 1 ||
            query["page"].Count > 1 || query["pageSize"].Count > 1)
        {
            await ContractProblem.WriteAsync(context, 400, "INVALID_PARAMETER", "A query parameter was supplied more than once.");
            return;
        }
        if (page.Error is not null || pageSize.Error is not null || documentId.Error is not null)
        {
            var invalid = page.Error ?? pageSize.Error ?? documentId.Error!;
            await ContractProblem.WriteAsync(context, 400, "INVALID_PARAMETER", invalid);
            return;
        }
        if (status is not null && status is not ("queued" or "processing" or "succeeded" or "failed" or "cancelled"))
        {
            await ContractProblem.WriteAsync(context, 422, "VALIDATION_ERROR", "The status filter is invalid.");
            return;
        }
        if (clientReference is { Length: > 128 })
        {
            await ContractProblem.WriteAsync(context, 422, "VALIDATION_ERROR", "clientReference cannot exceed 128 characters.");
            return;
        }

        try
        {
            var result = await reader.ListJobsAsync(new ListOcrJobsQuery(
                callerId,
                OcrJwtAuthorization.HasOcrRole(context.User, "ocr:admin"),
                status,
                documentId.Value,
                clientReference,
                page.Value,
                pageSize.Value), token);
            await Results.Json(result, JsonOptions).ExecuteAsync(context);
        }
        catch (OcrSubmissionException exception)
        {
            await ContractProblem.WriteAsync(context, exception.Status, exception.Code, exception.Message);
        }
    }

    private static async Task CancelJobAsync(HttpContext context, Guid jobId, IOcrJobReader reader, CancellationToken token)
    {
        var callerId = context.User.FindFirst("sub")?.Value;
        if (string.IsNullOrWhiteSpace(callerId))
        {
            await ContractProblem.WriteAsync(context, 401, "UNAUTHENTICATED", "The token must identify the caller.");
            return;
        }
        try
        {
            var job = await reader.CancelJobAsync(jobId, callerId,
                OcrJwtAuthorization.HasOcrRole(context.User, "ocr:admin"), token);
            await Results.Json(job, JsonOptions).ExecuteAsync(context);
        }
        catch (OcrSubmissionException exception)
        {
            await ContractProblem.WriteAsync(context, exception.Status, exception.Code, exception.Message);
        }
    }

    private static (int Value, string? Error) ParseInteger(
        string? raw, bool supplied, int defaultValue, int minimum, int maximum, string name)
    {
        if (!supplied) return (defaultValue, null);
        if (!int.TryParse(raw, NumberStyles.None, CultureInfo.InvariantCulture, out var value) ||
            value < minimum || value > maximum)
            return (defaultValue, $"{name} must be an integer between {minimum} and {maximum}.");
        return (value, null);
    }

    private static (long? Value, string? Error) ParseLong(string? raw, bool supplied, string name)
    {
        if (!supplied) return (null, null);
        if (!long.TryParse(raw, NumberStyles.None, CultureInfo.InvariantCulture, out var value) || value < 1)
            return (null, $"{name} must be a positive integer.");
        return (value, null);
    }

    private static async Task ReadResultAsync(HttpContext context, Guid jobId, IOcrJobReader reader, CancellationToken token)
    {
        await ExecuteReadAsync(context, async (callerId, isAdmin) =>
            Results.Json(await reader.GetResultAsync(jobId, callerId, isAdmin, token), JsonOptions));
    }

    private static async Task ReadArtifactAsync(HttpContext context, Guid jobId, IOcrJobReader reader, CancellationToken token)
    {
        await ExecuteReadAsync(context, async (callerId, isAdmin) =>
        {
            var stream = await reader.OpenArtifactAsync(jobId, callerId, isAdmin, token);
            return Results.Stream(stream, "application/pdf");
        });
    }

    private static async Task ExecuteReadAsync(HttpContext context, Func<string, bool, Task<IResult>> action)
    {
        var callerId = context.User.FindFirst("sub")?.Value;
        if (string.IsNullOrEmpty(callerId))
        {
            await ContractProblem.WriteAsync(context, 401, "UNAUTHENTICATED", "The token must identify the caller.");
            return;
        }
        try
        {
            var result = await action(callerId, OcrJwtAuthorization.HasOcrRole(context.User, "ocr:admin"));
            await result.ExecuteAsync(context);
        }
        catch (OcrSubmissionException exception)
        {
            await ContractProblem.WriteAsync(context, exception.Status, exception.Code, exception.Message);
        }
    }

    private static async Task CreateJobAsync(HttpContext context, SubmitOcrJobHandler handler, CancellationToken token)
    {
        var correlationId = (string)context.Items["CorrelationId"]!;
        var keys = context.Request.Headers["Idempotency-Key"];
        var key = keys.Count == 0 ? null : keys.ToString();
        if (keys.Count > 1 || key is not null && !HeaderPattern().IsMatch(key))
        {
            await ContractProblem.WriteAsync(context, 400, "INVALID_PARAMETER", "Idempotency-Key is invalid.");
            return;
        }
        var traceParent = context.Request.Headers["traceparent"];
        if (traceParent.Count > 1 || traceParent.ToString().Length > 512)
        {
            await ContractProblem.WriteAsync(context, 400, "INVALID_PARAMETER", "traceparent is invalid.");
            return;
        }
        var userId = context.User.FindFirst("sub")?.Value;
        if (string.IsNullOrWhiteSpace(userId))
        {
            await ContractProblem.WriteAsync(context, 401, "UNAUTHENTICATED", "The token must identify the caller.");
            return;
        }

        SubmitOcrJobCommand? command = null;
        try
        {
            command = await SubmissionInput.ReadAsync(context, userId, correlationId, key, token);
            var receipt = await handler.HandleAsync(command, token);
            context.Response.Headers["Location"] = $"/v1/ocr/jobs/{receipt.Job.JobId:D}";
            if (receipt.Replayed) context.Response.Headers["Idempotent-Replayed"] = "true";
            context.Response.StatusCode = StatusCodes.Status202Accepted;
            await Results.Json(receipt.Job, JsonOptions, statusCode: 202).ExecuteAsync(context);
        }
        catch (OcrSubmissionException exception)
        {
            await ContractProblem.WriteAsync(context, exception.Status, exception.Code, exception.Message);
        }
        catch (BadHttpRequestException exception)
        {
            await ContractProblem.WriteAsync(context, exception.StatusCode == 413 ? 413 : 400,
                exception.StatusCode == 413 ? "PAYLOAD_TOO_LARGE" : "INVALID_REQUEST",
                "The request body could not be read.");
        }
        catch (JsonException)
        {
            await ContractProblem.WriteAsync(context, 400, "INVALID_REQUEST", "The request contains invalid JSON.");
        }
        catch (InvalidDataException)
        {
            await ContractProblem.WriteAsync(context, 413, "PAYLOAD_TOO_LARGE", "The submitted form could not be accepted.");
        }
        catch (IOException)
        {
            await ContractProblem.WriteAsync(context, 503, "SERVICE_UNAVAILABLE", "Document staging is temporarily unavailable.");
        }
        finally
        {
            if (command?.Source is UploadedSource upload)
                await upload.Content.DisposeAsync();
        }
    }
}
