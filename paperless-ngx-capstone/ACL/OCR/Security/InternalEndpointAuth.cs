using System.Security.Cryptography;
using System.Text;

namespace OcrAcl.Api.Security;

/// <summary>Authenticate internal ACL operations using an existing shared service key.</summary>
public static class InternalEndpointAuth
{
    public static bool IsAuthorized(HttpRequest request, IConfiguration configuration)
    {
        var expected = configuration["OCR_ACL_MONOLITH_API_KEY"];
        var supplied = request.Headers["X-Internal-Key"].FirstOrDefault();
        if (string.IsNullOrWhiteSpace(expected) || expected.Length < 32 ||
            string.IsNullOrWhiteSpace(supplied) || supplied.Length != expected.Length)
            return false;

        return CryptographicOperations.FixedTimeEquals(
            Encoding.UTF8.GetBytes(expected), Encoding.UTF8.GetBytes(supplied));
    }
}
