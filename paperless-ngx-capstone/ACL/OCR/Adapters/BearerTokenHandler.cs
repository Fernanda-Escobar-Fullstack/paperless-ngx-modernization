using System.Net.Http.Headers;

namespace OcrAcl.Api.Adapters;

public sealed class BearerTokenHandler(KeycloakTokenProvider tokenProvider) : DelegatingHandler
{
    private readonly KeycloakTokenProvider _tokenProvider = tokenProvider;

    protected override async Task<HttpResponseMessage> SendAsync(
        HttpRequestMessage request,
        CancellationToken cancellationToken)
    {
        var token = await _tokenProvider.GetAccessTokenAsync(cancellationToken);
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        return await base.SendAsync(request, cancellationToken);
    }
}
