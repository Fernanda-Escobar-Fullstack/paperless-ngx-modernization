using System.Net.Http.Json;

public sealed class KeycloakServiceTokenProvider
{
    private readonly HttpClient _http;
    private readonly IConfiguration _configuration;
    private readonly SemaphoreSlim _lock = new(1, 1);
    private string? _token;
    private DateTimeOffset _expiresAt;

    public KeycloakServiceTokenProvider(HttpClient http, IConfiguration configuration)
    {
        _http = http;
        _configuration = configuration;
    }

    public async Task<string> GetTokenAsync(CancellationToken cancellationToken)
    {
        if (_token is not null && DateTimeOffset.UtcNow < _expiresAt)
            return _token;

        await _lock.WaitAsync(cancellationToken);
        try
        {
            if (_token is not null && DateTimeOffset.UtcNow < _expiresAt)
                return _token;

            var tokenUrl = Required("KEYCLOAK_TOKEN_URL");
            var clientId = Required("KEYCLOAK_CLIENT_ID");
            var clientSecret = Required("KEYCLOAK_USER_PROVISIONER_CLIENT_SECRET");
            using var response = await _http.PostAsync(
                tokenUrl,
                new FormUrlEncodedContent(new Dictionary<string, string>
                {
                    ["grant_type"] = "client_credentials",
                    ["client_id"] = clientId,
                    ["client_secret"] = clientSecret,
                }),
                cancellationToken);
            response.EnsureSuccessStatusCode();
            var token = await response.Content.ReadFromJsonAsync<TokenResponse>(
                cancellationToken: cancellationToken);
            if (token is null || string.IsNullOrWhiteSpace(token.AccessToken) || token.ExpiresIn < 10)
                throw new InvalidOperationException("Keycloak returned an invalid service token.");

            _token = token.AccessToken;
            _expiresAt = DateTimeOffset.UtcNow.AddSeconds(token.ExpiresIn - 10);
            return _token;
        }
        finally
        {
            _lock.Release();
        }
    }

    private string Required(string name) =>
        _configuration[name] is { Length: > 0 } value
            ? value
            : throw new InvalidOperationException($"{name} must be configured.");

    private sealed record TokenResponse(
        [property: System.Text.Json.Serialization.JsonPropertyName("access_token")] string AccessToken,
        [property: System.Text.Json.Serialization.JsonPropertyName("expires_in")] int ExpiresIn);
}
