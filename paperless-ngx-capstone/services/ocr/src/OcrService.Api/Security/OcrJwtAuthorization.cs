using System.Globalization;
using System.Security.Claims;
using System.Text.Json;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.IdentityModel.Tokens;

namespace OcrService.Api.Security;

public static class OcrJwtAuthorization
{
    public const string ExtractPolicy = "OcrExtract";
    public const string ReadPolicy = "OcrJobRead";
    public const string CancelPolicy = "OcrJobCancel";

    public static IServiceCollection AddOcrJwtAuthorization(this IServiceCollection services, IConfiguration configuration)
    {
        var issuer = configuration["KEYCLOAK_ISSUER"];
        var audience = configuration["KEYCLOAK_AUDIENCE"] ?? "ocr-api";
        services.AddAuthentication(JwtBearerDefaults.AuthenticationScheme).AddJwtBearer(options =>
        {
            if (!string.IsNullOrWhiteSpace(issuer))
            {
                options.Authority = issuer;
                if (configuration["KEYCLOAK_METADATA_URL"] is { Length: > 0 } metadata)
                    options.MetadataAddress = metadata;
            }
            // Without issuer configuration the endpoint fails closed (health still works).
            options.RequireHttpsMetadata = !string.Equals(configuration["KEYCLOAK_ALLOW_HTTP_METADATA"], "true",
                StringComparison.OrdinalIgnoreCase);
            options.TokenValidationParameters = new TokenValidationParameters
            {
                ValidateIssuer = true,
                ValidIssuer = issuer ?? "unconfigured-issuer",
                ValidateAudience = true,
                ValidAudience = audience,
                ValidateLifetime = true,
                RequireExpirationTime = true,
                RequireSignedTokens = true,
                ValidateIssuerSigningKey = true,
                ClockSkew = TimeSpan.Zero,
                ValidAlgorithms = [SecurityAlgorithms.RsaSha256]
            };
            options.MapInboundClaims = false;
            options.Events = new JwtBearerEvents
            {
                OnTokenValidated = context =>
                {
                    var principal = context.Principal;
                    var iat = principal?.FindFirst("iat")?.Value;
                    var exp = principal?.FindFirst("exp")?.Value;
                    if (!long.TryParse(iat, NumberStyles.None, CultureInfo.InvariantCulture, out var issuedAt) ||
                        !long.TryParse(exp, NumberStyles.None, CultureInfo.InvariantCulture, out var expiresAt) ||
                        issuedAt > DateTimeOffset.UtcNow.ToUnixTimeSeconds() ||
                        expiresAt <= issuedAt)
                        context.Fail("Invalid token issue time or lifetime.");
                    return Task.CompletedTask;
                },
                OnChallenge = async context =>
                {
                    context.HandleResponse();
                    await ContractProblem.WriteAsync(context.HttpContext, 401, "UNAUTHENTICATED",
                        "A valid OCR access token is required.");
                },
                OnForbidden = context => ContractProblem.WriteAsync(context.HttpContext, 403, "FORBIDDEN",
                    "The required OCR role is missing.")
            };
        });
        services.AddAuthorizationBuilder()
            .AddPolicy(ExtractPolicy, policy => policy.RequireAuthenticatedUser()
                .RequireAssertion(context => HasOcrRole(context.User, "ocr:extract")))
            .AddPolicy(ReadPolicy, policy => policy.RequireAuthenticatedUser()
                .RequireAssertion(context => HasOcrRole(context.User, "ocr:job-read")))
            .AddPolicy(CancelPolicy, policy => policy.RequireAuthenticatedUser()
                .RequireAssertion(context => HasOcrRole(context.User, "ocr:job-cancel")));
        return services;
    }

    public static bool HasOcrRole(ClaimsPrincipal user, string requiredRole)
    {
        var roleClaim = user.FindFirst("resource_access")?.Value;
        if (roleClaim is null) return false;
        try
        {
            using var document = JsonDocument.Parse(roleClaim);
            if (!document.RootElement.TryGetProperty("ocr-api", out var client) ||
                !client.TryGetProperty("roles", out var roles) || roles.ValueKind != JsonValueKind.Array)
                return false;
            return roles.EnumerateArray().Any(role => role.ValueKind == JsonValueKind.String &&
                role.GetString() == requiredRole);
        }
        catch (JsonException) { return false; }
    }
}
