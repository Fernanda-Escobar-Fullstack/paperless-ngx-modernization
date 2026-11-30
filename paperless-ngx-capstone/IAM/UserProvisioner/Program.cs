var builder = WebApplication.CreateBuilder(args);
var paperlessApiBaseUrl = Required("PAPERLESS_API_BASE_URL");
if (!Uri.TryCreate(paperlessApiBaseUrl, UriKind.Absolute, out var paperlessApiBase))
    throw new InvalidOperationException("PAPERLESS_API_BASE_URL must be an absolute URL.");
var paperlessApiAddress = new Uri(
    paperlessApiBase.AbsoluteUri.TrimEnd('/') + "/",
    UriKind.Absolute);

builder.Services.AddHttpClient("keycloak-service-token");
builder.Services.AddSingleton<KeycloakServiceTokenProvider>(services => new(
    services.GetRequiredService<IHttpClientFactory>().CreateClient("keycloak-service-token"),
    services.GetRequiredService<IConfiguration>()));
builder.Services.AddHttpClient<PaperlessUserProvisioningService>(client =>
{
    client.BaseAddress = paperlessApiAddress;
    client.Timeout = TimeSpan.FromSeconds(20);
});

var app = builder.Build();

app.MapGet("/healthz", () => Results.Ok(new { status = "ok" }));
app.MapPost("/provision", async Task<IResult> (
    HttpRequest request,
    PaperlessUserProvisioningService provisioner,
    CancellationToken cancellationToken) =>
{
    var username = request.Headers["X-Authenticated-Username"].FirstOrDefault();
    if (!IsSafeUsername(username))
    {
        return Results.Problem(
            statusCode: StatusCodes.Status401Unauthorized,
            title: "Unauthorized",
            detail: "The access token does not contain a valid Paperless username."
        );
    }

    await provisioner.EnsureUserAsync(username!, cancellationToken);
    return Results.Ok(new { status = "ready" });
});

app.Run();

static string Required(string name) =>
    Environment.GetEnvironmentVariable(name) is { Length: > 0 } value
        ? value
        : throw new InvalidOperationException($"{name} must be configured.");

static bool IsSafeUsername(string? username) =>
    !string.IsNullOrWhiteSpace(username)
    && username.Length <= 150
    && !username.Any(char.IsControl);
