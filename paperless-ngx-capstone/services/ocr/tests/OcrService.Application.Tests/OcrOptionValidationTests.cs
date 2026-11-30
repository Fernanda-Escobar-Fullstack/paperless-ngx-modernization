using OcrService.Application.Jobs;
using OcrService.Domain.Jobs;
using Xunit;

namespace OcrService.Application.Tests;

public sealed class OcrOptionValidationTests
{
    [Fact]
    public void Defaults_AreValid() => Assert.Null(OcrOptionValidation.Check(OcrOptions.Default));

    [Fact]
    public void MultipleLanguages_AreAccepted()
    {
        var options = OcrOptions.Default with { Languages = ["spa", "eng", "chi_sim"] };
        Assert.Null(OcrOptionValidation.Check(options));
    }

    [Fact]
    public void DuplicateLanguages_AreRejected()
    {
        var options = OcrOptions.Default with { Languages = ["eng", "eng"] };
        Assert.NotNull(OcrOptionValidation.Check(options));
    }

    [Theory]
    [InlineData("unexpected", "pdfa", "clean")]
    [InlineData("skip", "zip", "clean")]
    [InlineData("skip", "pdfa", "invalid")]
    public void UnsupportedEnum_IsRejected(string mode, string outputType, string clean)
    {
        var options = OcrOptions.Default with { Mode = mode, OutputType = outputType, Clean = clean };
        Assert.NotNull(OcrOptionValidation.Check(options));
    }

    [Theory]
    [InlineData(71)]
    [InlineData(1201)]
    public void InvalidDpi_IsRejected(int dpi)
    {
        var options = OcrOptions.Default with { ImageDpi = dpi };
        Assert.NotNull(OcrOptionValidation.Check(options));
    }

    [Fact]
    public void InvalidPages_AreRejected()
    {
        var options = OcrOptions.Default with { Pages = "1-2,not-page" };
        Assert.NotNull(OcrOptionValidation.Check(options));
    }

    [Theory]
    [InlineData(-0.1)]
    [InlineData(100.1)]
    public void InvalidRotationThreshold_IsRejected(double threshold)
    {
        var options = OcrOptions.Default with { RotatePagesThreshold = threshold };
        Assert.NotNull(OcrOptionValidation.Check(options));
    }

    [Theory]
    [InlineData(-1)]
    [InlineData(1000000001)]
    public void InvalidPixelLimit_IsRejected(long pixels)
    {
        var options = OcrOptions.Default with { MaxImagePixels = pixels };
        Assert.NotNull(OcrOptionValidation.Check(options));
    }

    [Fact]
    public void UnsupportedColorStrategy_IsRejected()
    {
        var options = OcrOptions.Default with { ColorConversionStrategy = "unsafe" };
        Assert.NotNull(OcrOptionValidation.Check(options));
    }
}
