using System.Text.Json;
using System.Text.RegularExpressions;
using System.Diagnostics;
using Microsoft.AspNetCore.Http.Features;
using OcrAcl.Api.Adapters;
using OcrAcl.Api.Application;
using OcrAcl.Api.Application.Ports;
using OcrAcl.Api.Domain;
using OcrAcl.Api.Security;
using OcrAcl.Api.Endpoints;
using OpenTelemetry.Exporter;
using OpenTelemetry.Resources;
using OpenTelemetry.Trace;
using Prometheus;

var builder = WebApplication.CreateBuilder(args);
var logFormat = (builder.Configuration["OCR_LOG_FORMAT"] ?? "human").Trim().ToLowerInvariant();
builder.Logging.ClearProviders();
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
builder.Logging.AddFilter("Microsoft", LogLevel.Warning);
var otelEndpoint = builder.Configuration["OTEL_EXPORTER_OTLP_ENDPOINT"];
if (Uri.TryCreate(otelEndpoint, UriKind.Absolute, out var traceEndpoint))
{
    builder.Services.AddOpenTelemetry()
        .ConfigureResource(resource => resource.AddService(
            builder.Configuration["OTEL_SERVICE_NAME"] ?? "ocr-acl"))
        .WithTracing(tracing => tracing
            .AddAspNetCoreInstrumentation(options =>
                options.Filter = context => !context.Request.Path.StartsWithSegments("/metrics") &&
                                            !context.Request.Path.StartsWithSegments("/healthz"))
            .AddHttpClientInstrumentation()
            .AddOtlpExporter(options =>
            {
                options.Endpoint = traceEndpoint;
                options.Protocol = OtlpExportProtocol.Grpc;
            }));
}
// Azure's base64Source envelope is larger than the 50 MiB decoded document.
builder.WebHost.ConfigureKestrel(options => options.Limits.MaxRequestBodySize = 70 * 1024 * 1024);
builder.Services.Configure<FormOptions>(options => options.MultipartBodyLengthLimit = 56 * 1024 * 1024);

var serviceUrl = builder.Configuration["OCR_SERVICE_URL"] ?? "http://ocr-service:8000";
if (!Uri.TryCreate(serviceUrl, UriKind.Absolute, out var serviceBaseAddress))
    throw new InvalidOperationException("OCR_SERVICE_URL must be an absolute URL.");

var jobTimeoutSeconds = int.TryParse(builder.Configuration["OCR_JOB_TIMEOUT_SECONDS"], out var configuredTimeout)
    ? Math.Clamp(configuredTimeout, 1, 600)
    : 120;
var pollIntervalMs = int.TryParse(builder.Configuration["OCR_POLL_INTERVAL_MS"], out var configuredPoll)
    ? Math.Clamp(configuredPoll, 50, 10000)
    : 250;
var configuredLanguages = (builder.Configuration["OCR_LANGUAGES"] ?? "eng")
    .Split('+', StringSplitOptions.TrimEntries | StringSplitOptions.RemoveEmptyEntries);
var legacyMode = (builder.Configuration["OCR_MODE"] ?? "auto").Trim().ToLowerInvariant();
var configuredMode = legacyMode switch
{
    "auto" or "skip_noarchive" => "auto",
    "skip" => "skip",
    "redo" => "redo",
    "force" => "force",
    "off" => "off",
    _ => legacyMode
};
var configuredOutputType = builder.Configuration["OCR_OUTPUT_TYPE"] ?? "pdfa";
var cleanSetting = builder.Configuration["OCR_CLEAN"] ?? "clean";
var configuredClean = configuredMode == "redo" && cleanSetting == "clean-final"
    ? "clean"
    : cleanSetting;
var configuredDeskew = bool.TryParse(builder.Configuration["OCR_DESKEW"], out var deskew) ? deskew : true;
var configuredRotate = bool.TryParse(builder.Configuration["OCR_ROTATE_PAGES"], out var rotate) ? rotate : true;
var configuredRotateThreshold = double.TryParse(
    builder.Configuration["OCR_ROTATE_PAGES_THRESHOLD"],
    System.Globalization.NumberStyles.Float,
    System.Globalization.CultureInfo.InvariantCulture,
    out var rotateThreshold)
    ? rotateThreshold
    : 12.0;
if (!double.IsFinite(configuredRotateThreshold) || configuredRotateThreshold is < 0 or > 100)
    throw new InvalidOperationException("OCR_ROTATE_PAGES_THRESHOLD must be between 0 and 100.");
var pagesSetting = builder.Configuration["OCR_PAGES"];
string? configuredPages = null;
if (!string.IsNullOrWhiteSpace(pagesSetting))
{
    if (!int.TryParse(pagesSetting, out var pageLimit) || pageLimit < 1)
        throw new InvalidOperationException("OCR_PAGES must be a positive integer when supplied.");
    configuredPages = $"1-{pageLimit}";
}

var imageDpiSetting = builder.Configuration["OCR_IMAGE_DPI"];
int? configuredImageDpi = null;
if (!string.IsNullOrWhiteSpace(imageDpiSetting))
{
    if (!int.TryParse(imageDpiSetting, out var imageDpi) || imageDpi is < 72 or > 1200)
        throw new InvalidOperationException("OCR_IMAGE_DPI must be between 72 and 1200 when supplied.");
    configuredImageDpi = imageDpi;
}
var maxImagePixelsSetting = builder.Configuration["OCR_MAX_IMAGE_PIXELS"];
long? configuredMaxImagePixels = null;
if (!string.IsNullOrWhiteSpace(maxImagePixelsSetting))
{
    if (!long.TryParse(maxImagePixelsSetting, out var maxImagePixels) || maxImagePixels is < 0 or > 1_000_000_000)
        throw new InvalidOperationException("OCR_MAX_IMAGE_PIXELS must be between 0 and 1000000000 when supplied.");
    configuredMaxImagePixels = maxImagePixels;
}
var configuredColorStrategy = builder.Configuration["OCR_COLOR_CONVERSION_STRATEGY"] ?? "RGB";
var serviceOptions = new OcrServiceOptions(
    configuredLanguages,
    configuredMode,
    configuredOutputType,
    configuredClean,
    configuredDeskew && configuredMode != "redo",
    configuredRotate,
    configuredRotateThreshold,
    configuredPages,
    configuredImageDpi,
    configuredMaxImagePixels,
    configuredColorStrategy,
    ProduceArchive: true);

builder.Services.AddSingleton<IArtifactStore, InMemoryArtifactStore>();
builder.Services.AddSingleton(serviceOptions);

// Keycloak client-credentials token acquisition for the ACL service account.
builder.Services.AddHttpClient("keycloak", client => client.Timeout = TimeSpan.FromSeconds(30));
builder.Services.AddSingleton<KeycloakTokenProvider>(services => new KeycloakTokenProvider(
    services.GetRequiredService<IHttpClientFactory>().CreateClient("keycloak"),
    builder.Configuration));
builder.Services.AddTransient<BearerTokenHandler>();

builder.Services.AddHttpClient("ocr-service", client =>
{
    client.BaseAddress = serviceBaseAddress;
    client.Timeout = Timeout.InfiniteTimeSpan;
}).AddHttpMessageHandler<BearerTokenHandler>();

builder.Services.AddTransient<IOcrServicePort>(services => new OcrServiceAdapter(
    services.GetRequiredService<IHttpClientFactory>().CreateClient("ocr-service"),
    TimeSpan.FromSeconds(jobTimeoutSeconds),
    TimeSpan.FromMilliseconds(pollIntervalMs)));
builder.Services.AddTransient<PaperlessRequestTranslator>();
builder.Services.AddTransient<PaperlessResultTranslator>();
builder.Services.AddTransient<OcrFacade>();

var app = builder.Build();
app.UseHttpMetrics();
app.Use(async (context, next) =>
{
    var correlationId = context.Request.Headers["X-Correlation-ID"].FirstOrDefault();
    if (correlationId is not null && correlationId.Length is >= 8 and <= 128 &&
        Regex.IsMatch(correlationId, "^[A-Za-z0-9._:-]+$", RegexOptions.CultureInvariant))
        Activity.Current?.SetTag("correlation.id", correlationId);
    await next(context);
});
app.MapAzureCompatibilityEndpoints();
app.MapGet("/healthz", () => Results.Ok(new { status = "ok" }));
app.MapMetrics("/metrics");
app.MapPost("/internal/ocr/parse", async (HttpRequest request, OcrFacade facade, IConfiguration configuration, CancellationToken cancellationToken) =>
{
    if (!InternalEndpointAuth.IsAuthorized(request, configuration))
        return Results.Unauthorized();
    request.HttpContext.Response.Headers.CacheControl = "no-store";
    var correlationId = request.Headers["X-Correlation-ID"].FirstOrDefault();
    if (correlationId is null || correlationId.Length is < 8 or > 128 ||
        !Regex.IsMatch(correlationId, "^[A-Za-z0-9._:-]+$", RegexOptions.CultureInvariant))
    {
        request.HttpContext.Response.Headers["X-Correlation-ID"] = Guid.NewGuid().ToString("D");
        return Results.Problem(statusCode: StatusCodes.Status400BadRequest,
            title: "The X-Correlation-ID header is missing or invalid.");
    }
    request.HttpContext.Response.Headers["X-Correlation-ID"] = correlationId;

    if (!request.HasFormContentType)
        return Results.Problem(statusCode: StatusCodes.Status415UnsupportedMediaType, title: "Expected multipart/form-data.");

    IFormCollection form;
    try { form = await request.ReadFormAsync(cancellationToken); }
    catch (InvalidDataException)
    { return Results.Problem(statusCode: StatusCodes.Status400BadRequest, title: "Invalid multipart request."); }

    if (form.Files.Count != 1 || form.Files[0].Name != "file")
        return Results.Problem(statusCode: StatusCodes.Status400BadRequest,
            title: "Exactly one file form field named 'file' is required.");

    var file = form.Files[0];
    if (file.Length == 0)
        return Results.Problem(statusCode: StatusCodes.Status400BadRequest, title: "A non-empty file is required.");
    if (file.Length > 50L * 1024 * 1024)
        return Results.Problem(statusCode: StatusCodes.Status413PayloadTooLarge, title: "The file exceeds 50 MiB.");

    PaperlessParserContext? context;
    try { context = JsonSerializer.Deserialize<PaperlessParserContext>(form["context"].ToString(), OcrWireTranslator.JsonOptions); }
    catch (JsonException) { context = null; }
    if (context is null)
        return Results.Problem(statusCode: StatusCodes.Status400BadRequest, title: "The context form field must be valid JSON.");

    var produceArchiveValue = form["produceArchive"].ToString();
    if (!string.IsNullOrWhiteSpace(produceArchiveValue) &&
        !bool.TryParse(produceArchiveValue, out _))
        return Results.Problem(statusCode: StatusCodes.Status400BadRequest,
            title: "The produceArchive form field must be true or false.");
    var produceArchive = string.IsNullOrWhiteSpace(produceArchiveValue) ||
                         bool.Parse(produceArchiveValue);
    try
    {
        await using var stream = file.OpenReadStream();
        var command = new OcrParseCommand(
            stream,
            Path.GetFileName(file.FileName),
            file.ContentType,
            context,
            produceArchive,
            correlationId);
        return Results.Ok(await facade.ParseAsync(command, cancellationToken));
    }
    catch (OcrContractException error)
    { return Results.Problem(statusCode: StatusCodes.Status422UnprocessableEntity, title: error.Message); }
    catch (OcrServiceException error)
    {
        var statusCode = error.Code switch
        {
            "OCR_ENCRYPTED_DOCUMENT" or "OCR_UNREADABLE_DOCUMENT" => StatusCodes.Status422UnprocessableEntity,
            "OCR_TIMEOUT" => StatusCodes.Status504GatewayTimeout,
            _ => StatusCodes.Status502BadGateway
        };
        return Results.Problem(statusCode: statusCode, title: error.Message);
    }
    catch (HttpRequestException)
    { return Results.Problem(statusCode: StatusCodes.Status502BadGateway, title: "OCR service request failed."); }
    catch (JsonException)
    { return Results.Problem(statusCode: StatusCodes.Status502BadGateway, title: "OCR service returned invalid JSON."); }
    catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested)
    { return Results.Problem(statusCode: StatusCodes.Status504GatewayTimeout, title: "OCR job exceeded its configured timeout."); }
});

app.MapGet("/internal/ocr/artifacts/{id:guid}", (HttpRequest request, Guid id, IArtifactStore store, IConfiguration configuration) =>
{
    if (!InternalEndpointAuth.IsAuthorized(request, configuration))
        return Results.Unauthorized();
    request.HttpContext.Response.Headers.CacheControl = "no-store";
    if (!store.TryGet(id.ToString("D"), out var artifact) || artifact is null) return Results.NotFound();
    return Results.File(artifact.Content, artifact.ContentType);
});
app.Run();
