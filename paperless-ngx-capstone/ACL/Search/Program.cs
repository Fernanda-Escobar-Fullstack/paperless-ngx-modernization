using Npgsql;
using SearchAcl.Api.Adapters;
using SearchAcl.Api.Application.Facade;
using SearchAcl.Api.Application.Ports;
using SearchAcl.Api.Application.Translators;
using StackExchange.Redis;
using OpenTelemetry.Exporter;
using OpenTelemetry.Resources;
using OpenTelemetry.Trace;
using Prometheus;
using System.Diagnostics;

var builder = WebApplication.CreateBuilder(args);
builder.Logging.ClearProviders();
builder.Logging.AddJsonConsole(options => options.IncludeScopes = true);
var otelEndpoint = builder.Configuration["OTEL_EXPORTER_OTLP_ENDPOINT"];
if (Uri.TryCreate(otelEndpoint, UriKind.Absolute, out var traceEndpoint))
{
    builder.Services.AddOpenTelemetry()
        .ConfigureResource(resource => resource.AddService(
            builder.Configuration["OTEL_SERVICE_NAME"] ?? "search-acl"))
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

var paperlessUrl = GetAbsoluteUri(builder.Configuration, "PAPERLESS_API_BASE_URL");
_ = GetAbsoluteUri(builder.Configuration, "KEYCLOAK_TOKEN_URL");
var postgresConnectionString = Required(builder.Configuration, "DATABASE_URL");
var redisConnectionString = Required(builder.Configuration, "REDIS_CONNECTION_STRING");
var interval = TimeSpan.FromSeconds(ReadBoundedInt(builder.Configuration, "SEARCH_ACL_POLL_INTERVAL_SECONDS", 30, 5, 3600));
var pageSize = ReadBoundedInt(builder.Configuration, "SEARCH_ACL_PAGE_SIZE", 100, 1, 1000);
var outboxBatchSize = ReadBoundedInt(builder.Configuration, "SEARCH_ACL_OUTBOX_BATCH_SIZE", 100, 1, 1000);
var streamName = builder.Configuration["SEARCH_ACL_REDIS_STREAM"] ?? "paperless.search.events";

builder.Services.AddSingleton(NpgsqlDataSource.Create(postgresConnectionString));
builder.Services.AddSingleton<IConnectionMultiplexer>(_ =>
{
    var options = ConfigurationOptions.Parse(redisConnectionString);
    options.AbortOnConnectFail = false;
    options.ConnectRetry = 2;
    options.ConnectTimeout = 2_000;
    return ConnectionMultiplexer.Connect(options);
});
builder.Services.AddHttpClient("keycloak", client => client.Timeout = TimeSpan.FromSeconds(15));
builder.Services.AddSingleton(services => new KeycloakTokenProvider(
    services.GetRequiredService<IHttpClientFactory>().CreateClient("keycloak"), builder.Configuration));
builder.Services.AddTransient<ServiceBearerTokenHandler>();
builder.Services.AddHttpClient("paperless", client =>
{
    client.BaseAddress = paperlessUrl;
    client.Timeout = TimeSpan.FromSeconds(60);
}).AddHttpMessageHandler<ServiceBearerTokenHandler>();
builder.Services.AddTransient<IPaperlessDocumentPort>(services => new PaperlessApiAdapter(
    services.GetRequiredService<IHttpClientFactory>().CreateClient("paperless"), pageSize));

builder.Services.AddSingleton<ISearchSyncStatePort>(services => new PostgresSearchSyncStateAdapter(
    services.GetRequiredService<NpgsqlDataSource>(), streamName));
builder.Services.AddSingleton<ISearchEventPublisherPort>(services =>
    new RedisStreamPublisher(services.GetRequiredService<IConnectionMultiplexer>()));
builder.Services.AddSingleton<PaperlessTranslator>();
builder.Services.AddSingleton(services => new SearchFacade(
    services.GetRequiredService<IPaperlessDocumentPort>(),
    services.GetRequiredService<ISearchSyncStatePort>(),
    services.GetRequiredService<ISearchEventPublisherPort>(),
    services.GetRequiredService<PaperlessTranslator>(),
    outboxBatchSize,
    services.GetRequiredService<ILogger<SearchFacade>>()));
builder.Services.AddHostedService(services => new SearchSynchronizationWorker(
    services.GetRequiredService<SearchFacade>(),
    services.GetRequiredService<ISearchSyncStatePort>(),
    interval,
    services.GetRequiredService<ILogger<SearchSynchronizationWorker>>()));

var app = builder.Build();
app.UseHttpMetrics();
app.Use(async (context, next) =>
{
    var correlationId = context.Request.Headers["X-Correlation-ID"].FirstOrDefault();
    if (correlationId is not null && correlationId.Length is >= 8 and <= 128 &&
        correlationId.All(character => char.IsAsciiLetterOrDigit(character) || "._:-".Contains(character)))
        Activity.Current?.SetTag("correlation.id", correlationId);
    await next(context);
});
app.MapGet("/health/live", () => Results.Ok(new { status = "ok" }));
app.MapGet("/health/ready", async (ISearchSyncStatePort state, CancellationToken cancellationToken) =>
    await state.IsReadyAsync(cancellationToken)
        ? Results.Ok(new { status = "ready" })
        : Results.Json(new { status = "not_ready" }, statusCode: StatusCodes.Status503ServiceUnavailable));
app.MapMetrics("/metrics");
app.Run();

static string Required(IConfiguration configuration, string name) =>
    !string.IsNullOrWhiteSpace(configuration[name])
        ? configuration[name]!
        : throw new InvalidOperationException($"{name} must be configured through environment variables.");

static Uri GetAbsoluteUri(IConfiguration configuration, string name)
{
    var value = Required(configuration, name);
    return Uri.TryCreate(value, UriKind.Absolute, out var uri) && (uri.Scheme == Uri.UriSchemeHttp || uri.Scheme == Uri.UriSchemeHttps)
        ? uri
        : throw new InvalidOperationException($"{name} must be an absolute HTTP(S) URL.");
}

static int ReadBoundedInt(IConfiguration configuration, string name, int fallback, int minimum, int maximum)
{
    var value = configuration[name];
    if (string.IsNullOrWhiteSpace(value)) return fallback;
    if (!int.TryParse(value, out var parsed) || parsed < minimum || parsed > maximum)
        throw new InvalidOperationException($"{name} must be between {minimum} and {maximum}.");
    return parsed;
}
