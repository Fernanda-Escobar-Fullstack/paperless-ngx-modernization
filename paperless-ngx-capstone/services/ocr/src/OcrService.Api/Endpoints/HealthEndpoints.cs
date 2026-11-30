using OcrService.Application.Abstractions;

namespace OcrService.Api.Endpoints;

public static class HealthEndpoints
{
    public static IEndpointRouteBuilder MapHealthEndpoints(
        this IEndpointRouteBuilder endpoints,
        string serviceName)
    {
        // Liveness only checks that this HTTP process can respond.
        endpoints.MapGet("/health/live", () => Results.Ok(new
        {
            status = "ok",
            service = serviceName,
            timestamp = DateTimeOffset.UtcNow,
            dependencies = new Dictionary<string, string>()
        }));

        endpoints.MapGet("/health/ready", (IReadinessProbe readinessProbe) =>
        {
            // The API converts a readiness report into HTTP, without implementing the probe.
            var report = readinessProbe.CheckReadiness();
            return Results.Json(new
            {
                status = report.IsReady ? "ok" : "unavailable",
                service = serviceName,
                timestamp = DateTimeOffset.UtcNow,
                dependencies = report.Dependencies
            }, statusCode: report.IsReady
                ? StatusCodes.Status200OK
                : StatusCodes.Status503ServiceUnavailable);
        });

        return endpoints;
    }
}
