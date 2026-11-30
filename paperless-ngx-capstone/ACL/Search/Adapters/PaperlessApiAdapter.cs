using System.Net;
using System.Net.Http.Json;
using System.Runtime.CompilerServices;
using System.Text.Json;
using SearchAcl.Api.Application.Ports;
using SearchAcl.Api.Domain;

namespace SearchAcl.Api.Adapters;

public sealed class PaperlessApiAdapter(HttpClient http, int pageSize) : IPaperlessDocumentPort
{
    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web);

    public async Task<PaperlessDocument?> FindDocumentAsync(long documentId, CancellationToken cancellationToken)
    {
        using var response = await http.GetAsync($"documents/{documentId}/?full_perms=true",
            HttpCompletionOption.ResponseHeadersRead, cancellationToken);
        if (response.StatusCode == HttpStatusCode.NotFound) return null;
        EnsureReadableResponse(response, "document");
        try
        {
            var document = await response.Content.ReadFromJsonAsync<PaperlessDocument>(JsonOptions, cancellationToken);
            if (document is null || document.Id != documentId)
                throw new PaperlessSourceException("Paperless returned an invalid document lookup result.");
            return document;
        }
        catch (JsonException error)
        {
            throw new PaperlessSourceException("Paperless returned an invalid document lookup result.", error);
        }
    }

    public async IAsyncEnumerable<PaperlessUser> ReadAllUsersAsync(
        [EnumeratorCancellation] CancellationToken cancellationToken)
    {
        var page = 1;
        var seenPages = new HashSet<int>();
        while (true)
        {
            if (!seenPages.Add(page)) throw new PaperlessSourceException("Paperless user pagination returned a repeated page.");
            using var response = await http.GetAsync($"users/?page_size={pageSize}&page={page}",
                HttpCompletionOption.ResponseHeadersRead, cancellationToken);
            EnsureReadableResponse(response, "user");

            PaperlessUserPage? result;
            try
            {
                result = await response.Content.ReadFromJsonAsync<PaperlessUserPage>(JsonOptions, cancellationToken);
            }
            catch (JsonException error)
            {
                throw new PaperlessSourceException("Paperless returned an invalid user page.", error);
            }
            if (result?.Results is null) throw new PaperlessSourceException("Paperless returned a user page without results.");
            foreach (var user in result.Results)
            {
                cancellationToken.ThrowIfCancellationRequested();
                yield return user;
            }

            if (string.IsNullOrWhiteSpace(result.Next)) yield break;
            var nextPage = ParsePageNumber(result.Next);
            if (nextPage <= page) throw new PaperlessSourceException("Paperless user pagination did not advance.");
            page = nextPage;
        }
    }

    public async IAsyncEnumerable<PaperlessDocument> ReadAllDocumentsAsync(
        [EnumeratorCancellation] CancellationToken cancellationToken)
    {
        var page = 1;
        var seenPages = new HashSet<int>();
        while (true)
        {
            if (!seenPages.Add(page)) throw new PaperlessSourceException("Paperless pagination returned a repeated page.");
            var path = $"documents/?full_perms=true&page_size={pageSize}&page={page}";
            using var response = await http.GetAsync(path, HttpCompletionOption.ResponseHeadersRead, cancellationToken);
            EnsureReadableResponse(response, "document");

            PaperlessPage? result;
            try
            {
                result = await response.Content.ReadFromJsonAsync<PaperlessPage>(JsonOptions, cancellationToken);
            }
            catch (JsonException error)
            {
                throw new PaperlessSourceException("Paperless returned an invalid document page.", error);
            }
            if (result?.Results is null) throw new PaperlessSourceException("Paperless returned a page without results.");

            foreach (var document in result.Results)
            {
                cancellationToken.ThrowIfCancellationRequested();
                yield return document;
            }

            if (string.IsNullOrWhiteSpace(result.Next)) yield break;
            var nextPage = ParsePageNumber(result.Next);
            if (nextPage <= page) throw new PaperlessSourceException("Paperless pagination did not advance.");
            page = nextPage;
        }
    }

    private static int ParsePageNumber(string next)
    {
        if (!Uri.TryCreate(next, UriKind.RelativeOrAbsolute, out var parsed))
            throw new PaperlessSourceException("Paperless returned an invalid pagination link.");
        var original = parsed.OriginalString;
        var queryStart = original.IndexOf('?');
        var query = parsed.IsAbsoluteUri ? parsed.Query : queryStart >= 0 ? original[queryStart..] : string.Empty;
        var pair = query.TrimStart('?').Split('&', StringSplitOptions.RemoveEmptyEntries)
            .Select(value => value.Split('=', 2))
            .FirstOrDefault(parts => parts.Length == 2 && Uri.UnescapeDataString(parts[0]) == "page");
        if (pair is null || !int.TryParse(Uri.UnescapeDataString(pair[1]), out var page) || page < 1)
            throw new PaperlessSourceException("Paperless pagination link did not contain a valid page number.");
        return page;
    }

    private static void EnsureReadableResponse(HttpResponseMessage response, string resource)
    {
        if (response.StatusCode is HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden)
            throw new PaperlessSourceException($"The configured Paperless service identity cannot read {resource}s (HTTP {(int)response.StatusCode}).");
        if (!response.IsSuccessStatusCode)
            throw new PaperlessSourceException($"Paperless {resource} listing failed with HTTP {(int)response.StatusCode}.");
    }
}
