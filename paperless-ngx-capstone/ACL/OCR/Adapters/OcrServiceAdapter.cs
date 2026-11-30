using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Text;

using OcrAcl.Api.Application.Ports;
using OcrAcl.Api.Application;
using OcrAcl.Api.Domain;

namespace OcrAcl.Api.Adapters;

public class OcrServiceAdapter : IOcrServicePort
{
    private readonly HttpClient _http;
    private readonly TimeSpan _jobTimeout;
    private readonly TimeSpan _defaultPollDelay;

    public OcrServiceAdapter(HttpClient http, TimeSpan jobTimeout, TimeSpan defaultPollDelay)
    {
        _http = http;
        _jobTimeout = jobTimeout;
        _defaultPollDelay = defaultPollDelay;
    }

    public async Task<OcrServiceExecutionResult> ProcessAsync(
        OcrParseCommand command,
        string requestId,
        OcrServiceOptions options,
        CancellationToken cancellationToken)
    {
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        timeout.CancelAfter(_jobTimeout);
        options = options with { ProduceArchive = command.ProduceArchive };

        var accepted = await SubmitAsync(command, requestId, options, timeout.Token);
        var status = await WaitForCompletionAsync(accepted.JobId, requestId, timeout.Token);
        if (!string.Equals(status.Status, "succeeded", StringComparison.OrdinalIgnoreCase))
        {
            var failure = status.Failure;
            throw new OcrServiceException(failure is null
                ? $"OCR job ended with status '{status.Status}'."
                : $"OCR job failed ({failure.Code}): {failure.Message}", failure?.Code);
        }

        var result = await GetResultAsync(accepted.JobId, requestId, timeout.Token);
        if (result.JobId != accepted.JobId || result.PageCount < 1 || result.Text is null)
            throw new OcrContractException("The OCR result does not satisfy the OCR Jobs contract.");

        byte[]? archive = null;
        string? sha256 = null;
        if (command.ProduceArchive && result.Artifact is null)
            throw new OcrContractException("The parser requested an archive, but the OCR result contains none.");
        if (command.ProduceArchive && result.Artifact is not null)
        {
            archive = await DownloadArtifactAsync(accepted.JobId, result.Artifact, requestId, timeout.Token);
            sha256 = Convert.ToHexString(SHA256.HashData(archive)).ToLowerInvariant();
        }
        return new OcrServiceExecutionResult(accepted.JobId, result.Text, result.PageCount, archive, sha256);
    }

    public async Task<OcrJobAccepted> SubmitAsync(
        OcrParseCommand command,
        string requestId,
        OcrServiceOptions options,
        CancellationToken cancellationToken)
    {
        using var form = new MultipartFormDataContent();
        var fileContent = new StreamContent(command.Document);
        fileContent.Headers.ContentType = MediaTypeHeaderValue.Parse(command.MimeType);
        form.Add(fileContent, "file", command.FileName);
        form.Add(new StringContent(OcrWireTranslator.SerializeOptions(options), Encoding.UTF8, "application/json"), "options");
        form.Add(new StringContent(requestId), "clientReference");

        using var request = new HttpRequestMessage(HttpMethod.Post, "/v1/ocr/jobs") { Content = form };
        request.Headers.Add("Idempotency-Key", requestId);
        request.Headers.Add("X-Correlation-ID", requestId);
        using var response = await _http.SendAsync(request, cancellationToken);
        var body = await response.Content.ReadAsStringAsync(cancellationToken);
        if (response.StatusCode != System.Net.HttpStatusCode.Accepted)
            throw new OcrServiceException($"OCR job submission failed with HTTP {(int)response.StatusCode}.");

        var accepted = OcrWireTranslator.ReadAccepted(body);
        if (accepted is null || accepted.JobId == Guid.Empty ||
            !string.Equals(accepted.Status, "queued", StringComparison.OrdinalIgnoreCase))
            throw new OcrContractException("OCR service returned an invalid job-accepted response.");
        return accepted;
    }

    private async Task<OcrJobStatus> WaitForCompletionAsync(
        Guid jobId,
        string requestId,
        CancellationToken cancellationToken)
    {
        while (true)
        {
            using var request = new HttpRequestMessage(HttpMethod.Get, $"/v1/ocr/jobs/{jobId:D}");
            request.Headers.Add("X-Correlation-ID", requestId);
            using var response = await _http.SendAsync(request, cancellationToken);
            response.EnsureSuccessStatusCode();
            var status = OcrWireTranslator.ReadStatus(await response.Content.ReadAsStringAsync(cancellationToken));
            if (status is null || status.JobId != jobId || string.IsNullOrWhiteSpace(status.Status))
                throw new OcrContractException("OCR service returned an invalid job status.");
            if (status.Status is "succeeded" or "failed" or "cancelled")
                return status;

            var delay = response.Headers.RetryAfter?.Delta ?? _defaultPollDelay;
            await Task.Delay(delay, cancellationToken);
        }
    }

    public async Task<OcrJobStatus> GetStatusAsync(Guid jobId, string requestId, CancellationToken cancellationToken)
    {
        using var request = new HttpRequestMessage(HttpMethod.Get, $"/v1/ocr/jobs/{jobId:D}");
        request.Headers.Add("X-Correlation-ID", requestId);
        using var response = await _http.SendAsync(request, cancellationToken);
        if (response.StatusCode == System.Net.HttpStatusCode.NotFound)
            throw new OcrServiceException("OCR job was not found or has expired.", "OCR_JOB_NOT_FOUND");
        if (!response.IsSuccessStatusCode)
            throw new OcrServiceException($"OCR job status request failed with HTTP {(int)response.StatusCode}.");
        var status = OcrWireTranslator.ReadStatus(await response.Content.ReadAsStringAsync(cancellationToken));
        if (status is null || status.JobId != jobId || string.IsNullOrWhiteSpace(status.Status))
            throw new OcrContractException("OCR service returned an invalid job status.");
        return status;
    }

    public async Task<OcrServiceResult> GetResultAsync(
        Guid jobId,
        string requestId,
        CancellationToken cancellationToken)
    {
        using var request = new HttpRequestMessage(HttpMethod.Get, $"/v1/ocr/jobs/{jobId:D}/result");
        request.Headers.Add("X-Correlation-ID", requestId);
        using var response = await _http.SendAsync(request, cancellationToken);
        if (response.StatusCode == System.Net.HttpStatusCode.NotFound)
            throw new OcrServiceException("OCR result was not found or has expired.", "OCR_JOB_NOT_FOUND");
        if (!response.IsSuccessStatusCode)
            throw new OcrServiceException($"OCR result request failed with HTTP {(int)response.StatusCode}.");
        return OcrWireTranslator.ReadResult(await response.Content.ReadAsStringAsync(cancellationToken))
            ?? throw new OcrContractException("OCR service returned an invalid result.");
    }

    public async Task<byte[]> DownloadArtifactAsync(
        Guid jobId,
        OcrArtifact artifact,
        string requestId,
        CancellationToken cancellationToken)
    {
        var expectedPath = $"/v1/ocr/jobs/{jobId:D}/result/artifact";
        if (artifact.Href != expectedPath || artifact.SizeBytes < 0 || string.IsNullOrWhiteSpace(artifact.Sha256))
            throw new OcrContractException("The OCR artifact reference is invalid.");

        using var request = new HttpRequestMessage(HttpMethod.Get, artifact.Href);
        request.Headers.Add("X-Correlation-ID", requestId);
        using var response = await _http.SendAsync(request, cancellationToken);
        if (response.StatusCode == System.Net.HttpStatusCode.NotFound)
            throw new OcrServiceException("OCR artifact was not found or has expired.", "OCR_JOB_NOT_FOUND");
        if (!response.IsSuccessStatusCode)
            throw new OcrServiceException($"OCR artifact request failed with HTTP {(int)response.StatusCode}.");
        var bytes = await response.Content.ReadAsByteArrayAsync(cancellationToken);
        var actualHash = Convert.ToHexString(SHA256.HashData(bytes)).ToLowerInvariant();
        if (bytes.LongLength != artifact.SizeBytes ||
            !CryptographicOperations.FixedTimeEquals(
                Encoding.ASCII.GetBytes(actualHash),
                Encoding.ASCII.GetBytes(artifact.Sha256.ToLowerInvariant())))
            throw new OcrContractException("The downloaded OCR artifact failed size or SHA-256 validation.");
        return bytes;
    }
}
