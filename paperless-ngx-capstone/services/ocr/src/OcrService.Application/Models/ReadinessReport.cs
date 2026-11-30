namespace OcrService.Application.Models;

// A framework-independent result: HTTP status codes belong to the API layer.
public sealed record ReadinessReport(
    bool IsReady,
    IReadOnlyDictionary<string, string> Dependencies);
