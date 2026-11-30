using System.Net;
using System.Net.Http.Json;
using System.Security.Claims;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using OcrService.Application.Jobs;
using OcrService.Domain.Jobs;
using Xunit;

namespace OcrService.Api.Contract.Tests;

// These integration tests use the real HTTP routes and contract, but fake
// authentication and the worker. They do not require Keycloak, Redis or Docker.
public sealed class OcrApiContractTests
{
    [Fact]
    public async Task ValidSubmission_Returns202WithLocationAndCorrelation()
    {
        using var api = new OcrApiFactory();
        using var client = api.CreateClient();
        const string correlationId = "test-correlation-123";
        using var request = NewSubmission();
        request.Headers.Add("X-Correlation-ID", correlationId);

        using var response = await client.SendAsync(request);
        Assert.Equal(HttpStatusCode.Accepted, response.StatusCode);
        Assert.Equal(correlationId, response.Headers.GetValues("X-Correlation-ID").Single());

        using var body = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        var jobId = body.RootElement.GetProperty("jobId").GetGuid();
        Assert.Equal("queued", body.RootElement.GetProperty("status").GetString());
        Assert.Equal($"/v1/ocr/jobs/{jobId:D}", response.Headers.Location?.ToString());
        Assert.Equal(correlationId, api.Port.LastSubmission?.CorrelationId);
    }

    [Fact]
    public async Task MissingCorrelationHeader_IsGeneratedAutomatically()
    {
        using var api = new OcrApiFactory();
        using var client = api.CreateClient();
        using var response = await client.SendAsync(NewSubmission());

        Assert.Equal(HttpStatusCode.Accepted, response.StatusCode);
        var correlationId = response.Headers.GetValues("X-Correlation-ID").Single();
        Assert.True(Guid.TryParse(correlationId, out _));
        Assert.Equal(correlationId, api.Port.LastSubmission?.CorrelationId);
    }

    [Fact]
    public async Task InvalidCorrelationHeader_Returns400Problem()
    {
        using var api = new OcrApiFactory();
        using var client = api.CreateClient();
        using var request = NewSubmission();
        request.Headers.Add("X-Correlation-ID", "bad");

        using var response = await client.SendAsync(request);
        await AssertProblemAsync(response, HttpStatusCode.BadRequest, "INVALID_CORRELATION_ID");
    }

    [Fact]
    public async Task InvalidDpi_Returns422Problem()
    {
        using var api = new OcrApiFactory();
        using var client = api.CreateClient();
        using var request = NewSubmission("""
            {"source":{"storageUri":"s3://school/example.pdf","mimeType":"application/pdf"},
             "options":{"imageDpi":20}}
            """);

        using var response = await client.SendAsync(request);
        await AssertProblemAsync(response, HttpStatusCode.UnprocessableEntity, "VALIDATION_ERROR");
    }

    [Fact]
    public async Task LegacyParityOptions_AreAcceptedAndPreserved()
    {
        using var api = new OcrApiFactory();
        using var client = api.CreateClient();
        using var request = NewSubmission("""
            {"source":{"storageUri":"s3://school/example.pdf","mimeType":"application/pdf"},
             "options":{"mode":"force","rotatePages":true,"rotatePagesThreshold":12,
                        "maxImagePixels":100000000,"colorConversionStrategy":"RGB"}}
            """);

        using var response = await client.SendAsync(request);
        Assert.Equal(HttpStatusCode.Accepted, response.StatusCode);
        Assert.Equal("force", api.Port.LastSubmission?.Options.Mode);
        Assert.Equal(12, api.Port.LastSubmission?.Options.RotatePagesThreshold);
        Assert.Equal(100000000, api.Port.LastSubmission?.Options.MaxImagePixels);
        Assert.Equal("RGB", api.Port.LastSubmission?.Options.ColorConversionStrategy);
    }

    [Fact]
    public async Task UnsupportedMediaType_Returns415Problem()
    {
        using var api = new OcrApiFactory();
        using var client = api.CreateClient();
        using var content = new StringContent("sample", Encoding.UTF8, "text/plain");

        using var response = await client.PostAsync("/v1/ocr/jobs", content);
        await AssertProblemAsync(response, HttpStatusCode.UnsupportedMediaType, "UNSUPPORTED_MEDIA_TYPE");
    }

    [Fact]
    public async Task CompletedResult_Returns200WithOcrText()
    {
        using var api = new OcrApiFactory();
        using var client = api.CreateClient();
        var jobId = Guid.NewGuid();

        using var response = await client.GetAsync($"/v1/ocr/jobs/{jobId:D}/result");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        using var body = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        Assert.Equal(jobId, body.RootElement.GetProperty("jobId").GetGuid());
        Assert.Equal("Hola, OCR", body.RootElement.GetProperty("text").GetString());
        Assert.Equal(1, body.RootElement.GetProperty("pageCount").GetInt32());
    }

    [Fact]
    public async Task UnfinishedResult_Returns409AndCurrentStatus()
    {
        using var api = new OcrApiFactory();
        using var client = api.CreateClient();
        api.Port.ResultStatus = "processing";

        using var response = await client.GetAsync($"/v1/ocr/jobs/{Guid.NewGuid():D}/result");
        await AssertProblemAsync(response, HttpStatusCode.Conflict, "OCR_JOB_NOT_SUCCEEDED");
        using var body = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        Assert.Contains("processing", body.RootElement.GetProperty("detail").GetString());
    }

    private static HttpRequestMessage NewSubmission(string? json = null) => new(
        HttpMethod.Post, "/v1/ocr/jobs")
    {
        Content = new StringContent(json ?? """
            {"source":{"storageUri":"s3://school/example.pdf","mimeType":"application/pdf"}}
            """, Encoding.UTF8, "application/json")
    };

    private static async Task AssertProblemAsync(HttpResponseMessage response, HttpStatusCode status, string code)
    {
        Assert.Equal(status, response.StatusCode);
        Assert.Equal("application/problem+json", response.Content.Headers.ContentType?.MediaType);
        using var body = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        Assert.Equal((int)status, body.RootElement.GetProperty("status").GetInt32());
        Assert.Equal(code, body.RootElement.GetProperty("code").GetString());
        Assert.False(string.IsNullOrWhiteSpace(body.RootElement.GetProperty("correlationId").GetString()));
        Assert.False(string.IsNullOrWhiteSpace(body.RootElement.GetProperty("detail").GetString()));
    }
}

// Only this class starts the real OCR application in memory.
public sealed class OcrApiFactory : WebApplicationFactory<Program>
{
    public FakeOcrPort Port => Services.GetRequiredService<FakeOcrPort>();

    protected override void ConfigureWebHost(Microsoft.AspNetCore.Hosting.IWebHostBuilder builder)
    {
        builder.UseEnvironment("Testing");
        builder.ConfigureAppConfiguration((_, configuration) =>
            configuration.AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["OCR_LOG_LEVEL"] = "WARNING",
                ["OCR_LOG_FORMAT"] = "human",
            }));
        builder.ConfigureTestServices(services =>
        {
            services.RemoveAll<IOcrJobSubmissionPort>();
            services.RemoveAll<IOcrJobReader>();
            services.AddSingleton<FakeOcrPort>();
            services.AddSingleton<IOcrJobSubmissionPort>(sp => sp.GetRequiredService<FakeOcrPort>());
            services.AddSingleton<IOcrJobReader>(sp => sp.GetRequiredService<FakeOcrPort>());
            services.AddAuthentication("Test")
                .AddScheme<AuthenticationSchemeOptions, TestAuthHandler>("Test", _ => { });
        });
    }
}

public sealed class TestAuthHandler : AuthenticationHandler<AuthenticationSchemeOptions>
{
    public TestAuthHandler(IOptionsMonitor<AuthenticationSchemeOptions> options,
        ILoggerFactory logger, UrlEncoder encoder) : base(options, logger, encoder) { }

    protected override Task<AuthenticateResult> HandleAuthenticateAsync()
    {
        var claims = new[]
        {
            new Claim("sub", "student-1"),
            new Claim("resource_access", """{"ocr-api":{"roles":["ocr:extract","ocr:job-read","ocr:job-cancel"]}}"""),
        };
        var identity = new ClaimsIdentity(claims, Scheme.Name);
        var principal = new ClaimsPrincipal(identity);
        return Task.FromResult(AuthenticateResult.Success(new AuthenticationTicket(principal, Scheme.Name)));
    }
}

// A simple in-memory fake: it deliberately never connects to the worker.
public sealed class FakeOcrPort : IOcrJobSubmissionPort, IOcrJobReader
{
    public SubmitOcrJobCommand? LastSubmission { get; private set; }
    public string ResultStatus { get; set; } = "succeeded";

    public Task<SubmitOcrJobReceipt> SubmitAsync(SubmitOcrJobCommand command, CancellationToken token)
    {
        LastSubmission = command;
        var job = MakeJob(Guid.NewGuid(), "queued");
        return Task.FromResult(new SubmitOcrJobReceipt(job, false));
    }

    public Task<OcrResult> GetResultAsync(Guid jobId, string callerId, bool isAdmin, CancellationToken token)
    {
        if (ResultStatus != "succeeded")
            return Task.FromException<OcrResult>(new OcrSubmissionException(409,
                "OCR_JOB_NOT_SUCCEEDED",
                $"The OCR job is currently '{ResultStatus}'. The result is available only after a successful job."));
        return Task.FromResult(new OcrResult(jobId, null, null, "Hola, OCR", 1,
            null, null, Array.Empty<string>(), DateTimeOffset.UtcNow));
    }

    public Task<OcrJob> GetJobAsync(Guid id, string caller, bool admin, CancellationToken token)
        => Task.FromResult(MakeJob(id, "queued"));

    public Task<OcrJob> CancelJobAsync(Guid id, string caller, bool admin, CancellationToken token)
        => Task.FromResult(MakeJob(id, "cancelled"));

    public Task<OcrJobPage> ListJobsAsync(ListOcrJobsQuery query, CancellationToken token)
        => Task.FromResult(new OcrJobPage(Array.Empty<OcrJob>(), new OcrJobPageMetadata(1, 20, 0, 0)));

    public Task<Stream> OpenArtifactAsync(Guid id, string caller, bool admin, CancellationToken token)
        => Task.FromResult<Stream>(new MemoryStream("%PDF-1.4\n"u8.ToArray()));

    private static OcrJob MakeJob(Guid id, string status)
        => new(id, status, null, null, new OcrJobSource("reference", null, "application/pdf", null),
            OcrOptions.Default, 0, DateTimeOffset.UtcNow);
}
