using System.Net.Http.Json;
using System.Text.Json.Serialization;

namespace SearchAcl.Api.Adapters;

public sealed class KeycloakTokenProvider(HttpClient http, IConfiguration configuration)
{
    private readonly string _tokenUrl = Required(configuration, "KEYCLOAK_TOKEN_URL");
    private readonly string _clientId = Required(configuration, "KEYCLOAK_CLIENT_ID");
    private readonly string _clientSecret = Required(configuration,
        configuration["KEYCLOAK_CLIENT_SECRET"] is null ? "KEYCLOAK_USER_PROVISIONER_CLIENT_SECRET" : "KEYCLOAK_CLIENT_SECRET");
    private readonly SemaphoreSlim _gate = new(1, 1);
    private string? _token;
    private DateTimeOffset _expiresAt;

    public async Task<string> GetTokenAsync(CancellationToken cancellationToken)
    {
        await _gate.WaitAsync(cancellationToken);
        try
        {
            if (_token is not null && DateTimeOffset.UtcNow < _expiresAt.AddSeconds(-30))
                return _token;

            using var response = await http.PostAsync(_tokenUrl, new FormUrlEncodedContent(
                new Dictionary<string, string>
                {
                    ["grant_type"] = "client_credentials",
                    ["client_id"] = _clientId,
                    ["client_secret"] = _clientSecret,
                }), cancellationToken);
            if (!response.IsSuccessStatusCode)
                throw new HttpRequestException($"Keycloak token request failed with HTTP {(int)response.StatusCode}.");

            var token = await response.Content.ReadFromJsonAsync<TokenResponse>(cancellationToken: cancellationToken);
            if (token is null || string.IsNullOrWhiteSpace(token.AccessToken) || token.ExpiresIn <= 0)
                throw new InvalidOperationException("Keycloak returned an invalid service token response.");

            _token = token.AccessToken;
            _expiresAt = DateTimeOffset.UtcNow.AddSeconds(token.ExpiresIn);
            return _token;
        }
        finally
        {
            _gate.Release();
        }
    }

    private static string Required(IConfiguration configuration, string name) =>
        !string.IsNullOrWhiteSpace(configuration[name])
            ? configuration[name]!
            : throw new InvalidOperationException($"{name} must be set through environment configuration.");

    private sealed record TokenResponse(
        [property: JsonPropertyName("access_token")] string AccessToken,
        [property: JsonPropertyName("expires_in")] int ExpiresIn);
}

public sealed class ServiceBearerTokenHandler(KeycloakTokenProvider provider) : DelegatingHandler
{
    protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
    {
        request.Headers.Authorization = new System.Net.Http.Headers.AuthenticationHeaderValue(
            "Bearer", await provider.GetTokenAsync(cancellationToken));
        return await base.SendAsync(request, cancellationToken);
    }
}
