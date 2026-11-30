using OcrService.Application.Models;

namespace OcrService.Application.Abstractions;

// Application defines the contract without knowing how infrastructure implements it.
public interface IReadinessProbe
{
    ReadinessReport CheckReadiness();
}
