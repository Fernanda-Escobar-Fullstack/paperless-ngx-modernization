using OcrAcl.Api.Domain;

namespace OcrAcl.Api.Application.Ports;

public interface IOcrServicePort
{
    Task<OcrJobAccepted> SubmitAsync(OcrParseCommand command, string requestId, OcrServiceOptions options, CancellationToken cancellationToken);
    Task<OcrJobStatus> GetStatusAsync(Guid jobId, string requestId, CancellationToken cancellationToken);
    Task<OcrServiceResult> GetResultAsync(Guid jobId, string requestId, CancellationToken cancellationToken);
    Task<byte[]> DownloadArtifactAsync(Guid jobId, OcrArtifact artifact, string requestId, CancellationToken cancellationToken);
    Task<OcrServiceExecutionResult> ProcessAsync(
        OcrParseCommand command,
        string requestId,
        OcrServiceOptions options,
        CancellationToken cancellationToken);
}

public interface IArtifactStore
{
    string Save(ParseArtifact artifact);
    bool TryGet(string id, out ParseArtifact? artifact);
}
