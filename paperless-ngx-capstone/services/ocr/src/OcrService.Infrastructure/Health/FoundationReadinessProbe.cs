using OcrService.Application.Abstractions;
using OcrService.Application.Models;

namespace OcrService.Infrastructure.Health;

public sealed class FoundationReadinessProbe : IReadinessProbe
{
    public ReadinessReport CheckReadiness()
    {
        // Future stories must replace these placeholders with real dependency checks.
        return new ReadinessReport(
            IsReady: false,
            Dependencies: new Dictionary<string, string>
            {
                ["broker"] = "unknown",
                ["objectStorage"] = "unknown"
            });
    }
}
