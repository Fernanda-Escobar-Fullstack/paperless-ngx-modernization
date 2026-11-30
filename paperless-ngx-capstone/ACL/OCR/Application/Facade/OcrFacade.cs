using OcrAcl.Api.Application.Ports;
using OcrAcl.Api.Domain;

namespace OcrAcl.Api.Application;

public class OcrFacade(
    IOcrServicePort service,
    PaperlessRequestTranslator requestTranslator,
    PaperlessResultTranslator resultTranslator,
    IArtifactStore artifactStore,
    OcrServiceOptions serviceOptions)
{
    public Task<OcrJobAccepted> SubmitAsync(OcrParseCommand command, CancellationToken cancellationToken)
    {
        var requestId = requestTranslator.ValidateAndGetRequestId(command);
        return service.SubmitAsync(command, requestId, serviceOptions with { ProduceArchive = command.ProduceArchive }, cancellationToken);
    }

    public Task<OcrJobStatus> GetStatusAsync(Guid jobId, string requestId, CancellationToken cancellationToken) =>
        service.GetStatusAsync(jobId, requestId, cancellationToken);

    public Task<OcrServiceResult> GetResultAsync(Guid jobId, string requestId, CancellationToken cancellationToken) =>
        service.GetResultAsync(jobId, requestId, cancellationToken);

    public Task<byte[]> DownloadArtifactAsync(Guid jobId, OcrArtifact artifact, string requestId, CancellationToken cancellationToken) =>
        service.DownloadArtifactAsync(jobId, artifact, requestId, cancellationToken);

    public async Task<PaperlessParseResult> ParseAsync(
        OcrParseCommand command,
        CancellationToken cancellationToken)
    {
        var requestId = requestTranslator.ValidateAndGetRequestId(command);
        var result = await service.ProcessAsync(command, requestId, serviceOptions, cancellationToken);

        string? artifactReference = null;
        if (result.Archive is not null)
        {
            artifactReference = artifactStore.Save(
                new ParseArtifact(result.Archive, "application/pdf", result.ArchiveSha256!));
        }
        else if (command.ProduceArchive)
        {
            throw new OcrContractException("The parser requested an archive, but OCR returned none.");
        }

        return resultTranslator.ToPaperlessResult(result, requestId, command.MimeType, artifactReference);
    }
}
