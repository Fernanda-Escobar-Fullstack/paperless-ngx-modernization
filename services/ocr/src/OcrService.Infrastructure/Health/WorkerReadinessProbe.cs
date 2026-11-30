using Microsoft.Extensions.Configuration;
using System.Net.Http.Json;
using OcrService.Application.Abstractions;
using OcrService.Application.Models;

namespace OcrService.Infrastructure.Health;

public sealed class WorkerReadinessProbe(IConfiguration configuration) : IReadinessProbe
{
    public ReadinessReport CheckReadiness()
    {
        var status = new Dictionary<string, string>
        {
            ["broker"] = "unavailable",
            ["objectStorage"] = "unavailable",
            ["worker"] = "unavailable"
        };
        try
        {
            using var client = new HttpClient { Timeout = TimeSpan.FromSeconds(2) };
            client.DefaultRequestHeaders.Add("X-Internal-Key", configuration["OCR_INTERNAL_KEY"]);
            var url = (configuration["OCR_WORKER_API_URL"] ?? "http://ocr-control:8001/").TrimEnd('/');
            using var response = client.GetAsync(url + "/internal/health").GetAwaiter().GetResult();
            if (response.IsSuccessStatusCode)
            {
                var values = response.Content.ReadFromJsonAsync<Dictionary<string, string>>()
                    .GetAwaiter().GetResult();
                if (values is not null)
                {
                    foreach (var key in status.Keys.ToList())
                        status[key] = values.GetValueOrDefault(key, "unavailable");
                }
            }
        }
        catch (Exception) { /* An unavailable dependency means this instance is not ready. */ }
        return new ReadinessReport(status.Values.All(value => value == "ok"), status);
    }
}
