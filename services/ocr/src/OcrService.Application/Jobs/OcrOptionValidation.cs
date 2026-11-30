using System.Text.RegularExpressions;
using OcrService.Domain.Jobs;

namespace OcrService.Application.Jobs;

// Keep request rules independent from HTTP and the OCR engine.
public static partial class OcrOptionValidation
{
    private static readonly HashSet<string> Modes = ["auto", "off", "skip", "redo", "force", "skip_noarchive"];
    private static readonly HashSet<string> OutputTypes = ["pdf", "pdfa", "pdfa-1", "pdfa-2", "pdfa-3"];
    private static readonly HashSet<string> CleanModes = ["none", "clean", "clean-final"];
    private static readonly HashSet<string> ColorStrategies =
        ["CMYK", "Gray", "LeaveColorUnchanged", "RGB", "UseDeviceIndependentColor"];

    [GeneratedRegex("^[a-z]{3}(_[A-Za-z]+)?$", RegexOptions.CultureInvariant)]
    private static partial Regex LanguagePattern();

    [GeneratedRegex("^[0-9]+(-[0-9]+)?(,[0-9]+(-[0-9]+)?)*$", RegexOptions.CultureInvariant)]
    private static partial Regex PagesPattern();

    public static string? Check(OcrOptions options)
    {
        if (options.Languages.Count is < 1 or > 5 ||
            options.Languages.Any(language => !LanguagePattern().IsMatch(language)) ||
            options.Languages.Distinct(StringComparer.Ordinal).Count() != options.Languages.Count)
            return "options.languages must contain one to five different Tesseract language codes.";
        if (!Modes.Contains(options.Mode)) return "options.mode is not supported.";
        if (!OutputTypes.Contains(options.OutputType)) return "options.outputType is not supported.";
        if (!CleanModes.Contains(options.Clean)) return "options.clean is not supported.";
        if (options.RotatePagesThreshold is < 0 or > 100)
            return "options.rotatePagesThreshold must be between 0 and 100.";
        if (options.Pages is not null && !PagesPattern().IsMatch(options.Pages))
            return "options.pages has an invalid page range.";
        if (options.ImageDpi is < 72 or > 1200) return "options.imageDpi must be between 72 and 1200.";
        if (options.MaxImagePixels is < 0 or > 1_000_000_000)
            return "options.maxImagePixels must be between 0 and 1000000000.";
        if (!ColorStrategies.Contains(options.ColorConversionStrategy))
            return "options.colorConversionStrategy is not supported.";
        return null;
    }
}
