using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using OcrService.Application.Jobs;
using OcrService.Domain.Jobs;

namespace OcrService.Infrastructure.Jobs;

// The internal service publishes Celery tasks and stores job state.
public sealed class OcrWorkerClient(HttpClient client) : IOcrJobSubmissionPort, IOcrJobReader
{
    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web);

    public async Task<SubmitOcrJobReceipt> SubmitAsync(SubmitOcrJobCommand command, CancellationToken token)
    {
        using var content = new MultipartFormDataContent();
        var metadata = new
        {
            callerId = command.CallerId,
            correlationId = command.CorrelationId,
            idempotencyKey = command.IdempotencyKey,
            documentId = command.DocumentId,
            clientReference = command.ClientReference,
            options = command.Options,
            source = command.Source is UploadedSource upload
                ? new { kind = "upload", filename = (string?)upload.Filename, mimeType = (string?)upload.MimeType,
                        storageUri = (string?)null, sizeBytes = (long?)upload.Length }
                : command.Source is ReferencedSource reference
                    ? new { kind = "reference", filename = (string?)null, mimeType = reference.DeclaredMimeType,
                            storageUri = (string?)reference.StorageUri.AbsoluteUri, sizeBytes = (long?)null }
                    : throw new OcrSubmissionException(400, "INVALID_REQUEST", "The document source is invalid.")
        };
        content.Add(new StringContent(JsonSerializer.Serialize(metadata, JsonOptions), Encoding.UTF8), "metadata");
        if (command.Source is UploadedSource source)
        {
            var file = new StreamContent(source.Content);
            file.Headers.ContentType = new MediaTypeHeaderValue(source.MimeType);
            content.Add(file, "file", source.Filename);
        }
        using var response = await SendAsync(() => new HttpRequestMessage(HttpMethod.Post, "internal/jobs") { Content = content }, token);
        var json = await response.Content.ReadAsStringAsync(token);
        CheckResponse(response, json);
        var receipt = JsonSerializer.Deserialize<SubmitResponse>(json, JsonOptions)
            ?? throw new OcrSubmissionException(503, "SERVICE_UNAVAILABLE", "The job response was empty.");
        return new SubmitOcrJobReceipt(receipt.Job, receipt.Replayed);
    }

    public async Task<OcrJob> GetJobAsync(Guid jobId, string callerId, bool isAdmin, CancellationToken token)
        => await ReadAsync<OcrJob>($"internal/jobs/{jobId:D}", callerId, isAdmin, token);

    public async Task<OcrJobPage> ListJobsAsync(ListOcrJobsQuery query, CancellationToken token)
    {
        var parameters = new List<string>
        {
            $"page={query.Page}",
            $"pageSize={query.PageSize}"
        };
        if (query.Status is not null) parameters.Add($"status={Uri.EscapeDataString(query.Status)}");
        if (query.DocumentId is not null) parameters.Add($"documentId={query.DocumentId.Value}");
        if (query.ClientReference is not null)
            parameters.Add($"clientReference={Uri.EscapeDataString(query.ClientReference)}");
        return await ReadAsync<OcrJobPage>($"internal/jobs?{string.Join("&", parameters)}",
            query.CallerId, query.IsAdmin, token);
    }

    public async Task<OcrJob> CancelJobAsync(Guid jobId, string callerId, bool isAdmin, CancellationToken token)
    {
        using var response = await SendAsync(() => PreparePost($"internal/jobs/{jobId:D}/cancel", callerId, isAdmin), token);
        var json = await response.Content.ReadAsStringAsync(token);
        CheckResponse(response, json);
        return JsonSerializer.Deserialize<OcrJob>(json, JsonOptions)
            ?? throw new OcrSubmissionException(503, "SERVICE_UNAVAILABLE", "The job response was empty.");
    }

    public async Task<OcrResult> GetResultAsync(Guid jobId, string callerId, bool isAdmin, CancellationToken token)
        => await ReadAsync<OcrResult>($"internal/jobs/{jobId:D}/result", callerId, isAdmin, token);

    public async Task<Stream> OpenArtifactAsync(Guid jobId, string callerId, bool isAdmin, CancellationToken token)
    {
        var response = await SendAsync(() => PrepareGet($"internal/jobs/{jobId:D}/artifact", callerId, isAdmin), token);
        if (!response.IsSuccessStatusCode)
        {
            var errorText = await response.Content.ReadAsStringAsync(token);
            try { CheckResponse(response, errorText); }
            finally { response.Dispose(); }
        }
        // The caller owns this stream. Disposing it also disposes the response.
        return new ResponseStream(await response.Content.ReadAsStreamAsync(token), response);
    }

    private async Task<T> ReadAsync<T>(string path, string callerId, bool isAdmin, CancellationToken token)
    {
        using var response = await SendAsync(() => PrepareGet(path, callerId, isAdmin), token);
        var json = await response.Content.ReadAsStringAsync(token);
        CheckResponse(response, json);
        return JsonSerializer.Deserialize<T>(json, JsonOptions)
            ?? throw new OcrSubmissionException(503, "SERVICE_UNAVAILABLE", "The job response was empty.");
    }

    private static HttpRequestMessage PrepareGet(string path, string callerId, bool isAdmin)
    {
        var request = new HttpRequestMessage(HttpMethod.Get, path);
        request.Headers.Add("X-Caller-ID", Convert.ToBase64String(Encoding.UTF8.GetBytes(callerId)));
        request.Headers.Add("X-Caller-Admin", isAdmin ? "true" : "false");
        return request;
    }

    private static HttpRequestMessage PreparePost(string path, string callerId, bool isAdmin)
    {
        var request = new HttpRequestMessage(HttpMethod.Post, path);
        request.Headers.Add("X-Caller-ID", Convert.ToBase64String(Encoding.UTF8.GetBytes(callerId)));
        request.Headers.Add("X-Caller-Admin", isAdmin ? "true" : "false");
        return request;
    }

    private async Task<HttpResponseMessage> SendAsync(Func<HttpRequestMessage> createRequest, CancellationToken token)
    {
        try
        {
            using var request = createRequest();
            return await client.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, token);
        }
        catch (HttpRequestException)
        {
            throw new OcrSubmissionException(503, "SERVICE_UNAVAILABLE", "The OCR processing service is unavailable.");
        }
        catch (TaskCanceledException) when (!token.IsCancellationRequested)
        {
            throw new OcrSubmissionException(503, "SERVICE_UNAVAILABLE", "The OCR processing service timed out.");
        }
    }

    private static void CheckResponse(HttpResponseMessage response, string text)
    {
        if (response.IsSuccessStatusCode) return;
        try
        {
            var problem = JsonSerializer.Deserialize<WorkerProblem>(text, JsonOptions);
            if (problem?.Code is { Length: > 0 })
                throw new OcrSubmissionException((int)response.StatusCode, problem.Code, problem.Detail ?? "Request rejected.");
        }
        catch (JsonException) { }
        throw new OcrSubmissionException(503, "SERVICE_UNAVAILABLE", "The OCR processing service rejected the request.");
    }

    private sealed record SubmitResponse(OcrJob Job, bool Replayed);
    private sealed record WorkerProblem(string? Code, string? Detail);

    private sealed class ResponseStream(Stream inner, HttpResponseMessage response) : Stream
    {
        public override bool CanRead => inner.CanRead;
        public override bool CanSeek => false;
        public override bool CanWrite => false;
        public override long Length => throw new NotSupportedException();
        public override long Position { get => throw new NotSupportedException(); set => throw new NotSupportedException(); }
        public override int Read(byte[] buffer, int offset, int count) => inner.Read(buffer, offset, count);
        public override ValueTask<int> ReadAsync(Memory<byte> buffer, CancellationToken token = default)
            => inner.ReadAsync(buffer, token);
        public override void Flush() => inner.Flush();
        protected override void Dispose(bool disposing) { if (disposing) { inner.Dispose(); response.Dispose(); } base.Dispose(disposing); }
        public override ValueTask DisposeAsync() { response.Dispose(); return inner.DisposeAsync(); }
        public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();
        public override void SetLength(long value) => throw new NotSupportedException();
        public override void Write(byte[] buffer, int offset, int count) => throw new NotSupportedException();
    }
}
