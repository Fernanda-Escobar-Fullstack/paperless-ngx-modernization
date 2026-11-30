using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json.Serialization;

public sealed class PaperlessUserProvisioningService
{
    private readonly HttpClient _http;
    private readonly KeycloakServiceTokenProvider _tokenProvider;

    public PaperlessUserProvisioningService(
        HttpClient http,
        KeycloakServiceTokenProvider tokenProvider)
    {
        _http = http;
        _tokenProvider = tokenProvider;
    }

    public async Task EnsureUserAsync(string username, CancellationToken cancellationToken)
    {
        var token = await _tokenProvider.GetTokenAsync(cancellationToken);
        _http.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", token);
        _http.DefaultRequestHeaders.Accept.ParseAdd("application/json; version=10");

        var existing = await FindUserAsync(_http, username, cancellationToken);
        if (existing is null)
        {
            using var createResponse = await _http.PostAsJsonAsync("users/", new
            {
                username,
                is_staff = true,
                is_superuser = true,
            }, cancellationToken);
            if (createResponse.IsSuccessStatusCode)
                return;

            if ((int)createResponse.StatusCode is >= 400 and < 500)
            {
                existing = await FindUserAsync(_http, username, cancellationToken);
                if (existing is null)
                    createResponse.EnsureSuccessStatusCode();
            }
            else
            {
                createResponse.EnsureSuccessStatusCode();
            }
        }

        if (existing!.IsStaff && existing.IsSuperuser)
            return;

        using var updateResponse = await _http.PatchAsJsonAsync(
            $"users/{existing.Id}/",
            new { is_staff = true, is_superuser = true },
            cancellationToken);
        updateResponse.EnsureSuccessStatusCode();
    }

    private static async Task<PaperlessUser?> FindUserAsync(
        HttpClient client,
        string username,
        CancellationToken cancellationToken)
    {
        var query = Uri.EscapeDataString(username);
        using var response = await client.GetAsync(
            $"users/?username__iexact={query}&page_size=100000",
            cancellationToken);
        response.EnsureSuccessStatusCode();
        var page = await response.Content.ReadFromJsonAsync<UserPage>(
            cancellationToken: cancellationToken);
        var matches = page?.Results ?? [];
        var exact = matches.FirstOrDefault(user =>
            string.Equals(user.Username, username, StringComparison.Ordinal));
        if (exact is not null)
            return exact;
        if (matches.Count > 0)
            throw new InvalidOperationException("The Paperless username conflicts by case.");
        return null;
    }

    private sealed record UserPage(
        [property: JsonPropertyName("results")] List<PaperlessUser> Results);

    private sealed record PaperlessUser(
        [property: JsonPropertyName("id")] long Id,
        [property: JsonPropertyName("username")] string Username,
        [property: JsonPropertyName("is_staff")] bool IsStaff,
        [property: JsonPropertyName("is_superuser")] bool IsSuperuser);
}
