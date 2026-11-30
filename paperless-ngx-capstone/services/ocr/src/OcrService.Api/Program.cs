using Microsoft.AspNetCore.Http.Features;
using System.Diagnostics;
using OcrService.Api.Endpoints;
using OcrService.Api.Security;
using OcrService.Application.Abstractions;
using OcrService.Application.Jobs;
using OcrService.Infrastructure.Health;
using OcrService.Infrastructure.Jobs;
using Scalar.AspNetCore;
using OpenTelemetry.Exporter;
using OpenTelemetry.Resources;
using OpenTelemetry.Trace;
using Prometheus;

var builder = WebApplication.CreateBuilder(args);
var otelEndpoint = builder.Configuration["OTEL_EXPORTER_OTLP_ENDPOINT"];
if (Uri.TryCreate(otelEndpoint, UriKind.Absolute, out var traceEndpoint))
{
    builder.Services.AddOpenTelemetry()
        .ConfigureResource(resource => resource.AddService(
            builder.Configuration["OTEL_SERVICE_NAME"] ?? "ocr-service"))
        .WithTracing(tracing => tracing
            .AddAspNetCoreInstrumentation(options =>
                options.Filter = context => !context.Request.Path.StartsWithSegments("/metrics") &&
                                            !context.Request.Path.StartsWithSegments("/health"))
            .AddHttpClientInstrumentation()
            .AddOtlpExporter(options =>
            {
                options.Endpoint = traceEndpoint;
                options.Protocol = OtlpExportProtocol.Grpc;
            }));
}

// The same OCR_LOG_FORMAT and OCR_LOG_LEVEL configure all three OCR services.
// "human" is easier to read during local development; "json" supports collectors.
var logFormat = (builder.Configuration["OCR_LOG_FORMAT"] ?? "human").Trim().ToLowerInvariant();
var logLevelText = (builder.Configuration["OCR_LOG_LEVEL"] ?? "INFO").Trim().ToUpperInvariant();
var logLevel = logLevelText switch
{
    "DEBUG" => LogLevel.Debug,
    "INFO" => LogLevel.Information,
    "WARNING" or "WARN" => LogLevel.Warning,
    "ERROR" => LogLevel.Error,
    "CRITICAL" => LogLevel.Critical,
    _ => throw new InvalidOperationException("OCR_LOG_LEVEL must be DEBUG, INFO, WARNING, ERROR or CRITICAL.")
};

builder.Logging.ClearProviders();
builder.Logging.SetMinimumLevel(logLevel);
if (logFormat == "json")
    builder.Logging.AddJsonConsole(options => options.IncludeScopes = true);
else if (logFormat == "human")
    builder.Logging.AddSimpleConsole(options =>
    {
        options.SingleLine = true;
        options.TimestampFormat = "yyyy-MM-dd HH:mm:ss ";
        options.IncludeScopes = true;
    });
else
    throw new InvalidOperationException("OCR_LOG_FORMAT must be 'human' or 'json'.");

// Avoid noisy framework INFO messages; leave warnings and errors visible.
builder.Logging.AddFilter("Microsoft", LogLevel.Warning);

// Keep health checks available without authentication.
builder.Services.AddSingleton<IReadinessProbe, WorkerReadinessProbe>();

// The worker API is private. The public API does not run Python processes.
var workerUrl = builder.Configuration["OCR_WORKER_API_URL"] ?? "http://ocr-control:8001/";
var workerKey = builder.Configuration["OCR_INTERNAL_KEY"];
// The contract-test host replaces the worker client with an in-memory fake,
// so it must never depend on a real worker secret from the runner environment.
if (builder.Environment.IsEnvironment("Testing"))
    workerKey = "test-only-internal-key-not-used-by-worker";
if (string.IsNullOrWhiteSpace(workerKey) || workerKey.Length < 24)
    throw new InvalidOperationException("OCR_INTERNAL_KEY must contain at least 24 characters.");
builder.Services.AddHttpClient<OcrWorkerClient>(client =>
{
    client.BaseAddress = new Uri(workerUrl);
    client.Timeout = TimeSpan.FromSeconds(55);
    client.DefaultRequestHeaders.Add("X-Internal-Key", workerKey);
});
builder.Services.AddTransient<IOcrJobSubmissionPort>(sp => sp.GetRequiredService<OcrWorkerClient>());
builder.Services.AddTransient<IOcrJobReader>(sp => sp.GetRequiredService<OcrWorkerClient>());
builder.Services.AddScoped<SubmitOcrJobHandler>();
builder.Services.AddOcrJwtAuthorization(builder.Configuration);
builder.Services.Configure<FormOptions>(options =>
{
    options.MultipartBodyLengthLimit = 57_671_680; // 55 MiB request envelope, 50 MiB file.
});
builder.WebHost.ConfigureKestrel(options => options.Limits.MaxRequestBodySize = 57_671_680);

var configuredName = builder.Configuration["OCR_SERVICE_NAME"];
var serviceName = string.IsNullOrWhiteSpace(configuredName) ? "ocr-service" : configuredName;
var app = builder.Build();
app.UseHttpMetrics();

// Add a correlation header to every protected response.
app.Use(OcrJobEndpoints.CorrelationMiddleware);
app.Use(async (context, next) =>
{
    if (context.Items.TryGetValue("CorrelationId", out var correlationId))
    {
        if (correlationId is string id && id.Length is >= 8 and <= 128 &&
            id.All(character => char.IsAsciiLetterOrDigit(character) || "._:-".Contains(character)))
            Activity.Current?.SetTag("correlation.id", id);
        using (app.Logger.BeginScope(new Dictionary<string, object>
        {
            ["CorrelationId"] = correlationId ?? string.Empty
        }))
        {
            await next(context);
        }
        return;
    }

    await next(context);
});
app.Use(async (context, next) =>
{
    try { await next(context); }
    catch (Exception exception)
    {
        app.Logger.LogError("OCR_REQUEST_FAILED CorrelationId={CorrelationId} ErrorType={ErrorType}",
            context.Items["CorrelationId"], exception.GetType().Name);
        // Full exception details only when DEBUG is explicitly enabled locally.
        app.Logger.LogDebug(exception, "OCR_REQUEST_EXCEPTION_DETAILS CorrelationId={CorrelationId}",
            context.Items["CorrelationId"]);
        if (!context.Response.HasStarted)
            await ContractProblem.WriteAsync(context, 500, "INTERNAL_ERROR", "The OCR service could not handle this request.");
        else throw;
    }
});
app.UseAuthentication();
app.UseAuthorization();
app.MapHealthEndpoints(serviceName);
app.MapOcrJobEndpoints();
app.MapMetrics("/metrics");
if (app.Environment.IsDevelopment())
{
    var openApiPath = builder.Configuration["OCR_OPENAPI_DOCUMENT_PATH"] ?? "/app/docs/openapi.yaml";
    IResult ServeOpenApiDocument(CancellationToken cancellationToken)
    {
        cancellationToken.ThrowIfCancellationRequested();
        if (!File.Exists(openApiPath)) return Results.NotFound();
        return Results.File(openApiPath, contentType: "application/yaml");
    }
    app.MapGet("/openapi/v1.yaml", ServeOpenApiDocument).AllowAnonymous();
    app.MapScalarApiReference("/scalar", options => options
        .WithTitle("CodeForce Paperless OCR API")
        .WithOpenApiRoutePattern("/openapi/v1.yaml"));
}
app.Run();

// Allow WebApplicationFactory to start the real API in memory during tests.
public partial class Program { }
