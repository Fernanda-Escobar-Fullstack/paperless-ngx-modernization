using System.Net.Http.Json;
using System.Text.Json.Serialization;

namespace OcrAcl.Api.Adapters;

public sealed class KeycloakTokenProvider
{
    private readonly HttpClient _http;
    private readonly string _tokenUrl;
    private readonly string _clientId;
    private readonly string _clientSecret;
    private readonly SemaphoreSlim _lock = new(1, 1);
    private string? _accessToken;
    private DateTimeOffset _expiresAt;

    public KeycloakTokenProvider(HttpClient http, IConfiguration configuration)
    {
        _http = http;
        _tokenUrl = Require(configuration, "KEYCLOAK_TOKEN_URL");
        _clientId = Require(configuration, "KEYCLOAK_ACL_CLIENT_ID");
        _clientSecret = Require(configuration, "KEYCLOAK_ACL_CLIENT_SECRET");
    }

    public async Task<string> GetAccessTokenAsync(CancellationToken cancellationToken)
    {
        await _lock.WaitAsync(cancellationToken);
        try
        {
            if (_accessToken is not null &&
                DateTimeOffset.UtcNow < _expiresAt.Subtract(TimeSpan.FromSeconds(30)))
            {
                return _accessToken;
            }

            using var request = new HttpRequestMessage(HttpMethod.Post, _tokenUrl)
            {
                Content = new FormUrlEncodedContent(new Dictionary<string, string>
                {
                    ["grant_type"] = "client_credentials",
                    ["client_id"] = _clientId,
                    ["client_secret"] = _clientSecret,
                }),
            };
            using var response = await _http.SendAsync(request, cancellationToken);
            response.EnsureSuccessStatusCode();

            var payload = await response.Content
                .ReadFromJsonAsync<TokenResponse>(cancellationToken: cancellationToken);
            if (payload is null || string.IsNullOrWhiteSpace(payload.AccessToken) || payload.ExpiresIn <= 0)
                throw new InvalidOperationException("Keycloak returned an invalid token response.");

            _accessToken = payload.AccessToken;
            _expiresAt = DateTimeOffset.UtcNow.AddSeconds(payload.ExpiresIn);
            return _accessToken;
        }
        finally
        {
            _lock.Release();
        }
    }

    private static string Require(IConfiguration configuration, string key)
    {
        var value = configuration[key];
        if (string.IsNullOrWhiteSpace(value))
            throw new InvalidOperationException($"{key} must be supplied through configuration.");
        return value;
    }

    private sealed record TokenResponse(
        [property: JsonPropertyName("access_token")] string AccessToken,
        [property: JsonPropertyName("expires_in")] int ExpiresIn);
}
