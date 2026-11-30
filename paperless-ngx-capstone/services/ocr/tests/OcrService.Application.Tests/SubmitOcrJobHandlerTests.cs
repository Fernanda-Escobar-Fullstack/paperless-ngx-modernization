using OcrService.Application.Jobs;
using OcrService.Domain.Jobs;
using Xunit;

namespace OcrService.Application.Tests;

public sealed class SubmitOcrJobHandlerTests
{
    [Fact]
    public async Task Handler_PassesSourceAndCorrelationIdToPort()
    {
        var port = new SpySubmissionPort();
        var command = new SubmitOcrJobCommand("caller-1", "corr-test-123456", null,
            1, "task-1", OcrOptions.Default,
            new ReferencedSource(new Uri("s3://bucket/example.pdf"), "application/pdf"));
        var receipt = await new SubmitOcrJobHandler(port).HandleAsync(command, CancellationToken.None);

        Assert.Same(command, port.Received);
        Assert.Equal("corr-test-123456", port.Received?.CorrelationId);
        Assert.Equal("queued", receipt.Job.Status);
    }

    private sealed class SpySubmissionPort : IOcrJobSubmissionPort
    {
        public SubmitOcrJobCommand? Received { get; private set; }

        public Task<SubmitOcrJobReceipt> SubmitAsync(SubmitOcrJobCommand command, CancellationToken cancellationToken)
        {
            Received = command;
            var job = new OcrJob(Guid.NewGuid(), "queued", command.DocumentId,
                command.ClientReference, new OcrJobSource("reference", null, "application/pdf", null),
                command.Options, 0, DateTimeOffset.UtcNow);
            return Task.FromResult(new SubmitOcrJobReceipt(job, false));
        }
    }
}
