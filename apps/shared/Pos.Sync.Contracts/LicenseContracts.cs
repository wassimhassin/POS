using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace Pos.Sync;

// --- Phase 2.5 (doc 30): subscriptions, entitlements and the gateway's signed offline license. ---

/// <summary>Feature entitlements (plan features; enforced by the cloud and, offline, by the gateway).</summary>
public static class Features
{
    public const string QrOrdering = "qr_ordering";
    public const string Stock = "stock";
    public const string WaiterApp = "waiter_app";
    public const string Kds = "kds";
    public const string Exports = "exports";

    public static readonly IReadOnlyList<string> All = [QrOrdering, Stock, WaiterApp, Kds, Exports];

    public static bool IsKnown(string? feature) => feature is not null && All.Contains(feature, StringComparer.Ordinal);

    public static string Label(string feature) => feature switch
    {
        QrOrdering => "Commande QR client",
        Stock => "Gestion des stocks",
        WaiterApp => "Application serveur",
        Kds => "Écrans cuisine et bar",
        Exports => "Exports et rapports CSV",
        _ => feature,
    };
}

/// <summary>Subscription states as decided by the cloud (the gateway adds its own offline view on top).</summary>
public static class SubscriptionStates
{
    public const string Trial = "trial";
    public const string Active = "active";
    /// <summary>Period ended, payment awaited: everything keeps working until the end of the payment grace.</summary>
    public const string Grace = "grace";
    public const string Expired = "expired";
    public const string Suspended = "suspended";
    public const string Cancelled = "cancelled";

    public static bool AllowsSales(string state) => state is Trial or Active or Grace;
}

/// <summary>
/// The entitlements of ONE gateway (its branch), signed by the cloud. Times are UTC ISO-8601. The gateway accepts a
/// license only for its own gateway and branch ids, with a serial not lower than the last accepted one, signed by a key
/// it trusts (delivered over the pinned, authenticated cloud channel).
/// </summary>
public sealed record LicensePayload(
    int V,
    string LicenseId,
    long Serial,
    string OrganizationId,
    string BusinessId,
    string BranchId,
    string GatewayId,
    string Plan,
    string PlanName,
    string Status,
    string IssuedAt,
    /// <summary>End of the paid (or trial) period; sales stop after it unless the server extends it (grace, renewal).</summary>
    string PeriodEnd,
    /// <summary>Last moment sales are allowed by the server's decision (period end + payment grace).</summary>
    string ValidUntil,
    /// <summary>Offline limit: the license must be refreshed before this (issued + offline grace).</summary>
    string VerifyBy,
    int OfflineGraceHours,
    int WarnDays,
    int TerminalLimit,
    int WaiterLimit,
    IReadOnlyList<string> Features,
    IReadOnlyList<string> RevokedTerminals);

/// <summary>A signed license: the exact payload bytes (base64) and an ECDSA P-256 / SHA-256 signature (IEEE P1363).</summary>
public sealed record SignedLicense(string Kid, string Payload, string Signature);

public sealed record LicenseKey(string Kid, string PublicKey, string CreatedAt);

public sealed record LicensePull(SignedLicense? License, IReadOnlyList<LicenseKey> Keys);

public static class LicenseProtocol
{
    public const int Version = 1;

    public static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    /// <summary>Serializes and signs: the signature covers the exact UTF-8 bytes carried in <see cref="SignedLicense.Payload"/>.</summary>
    public static SignedLicense Sign(LicensePayload payload, string kid, ECDsa key)
    {
        ArgumentNullException.ThrowIfNull(key);
        var bytes = JsonSerializer.SerializeToUtf8Bytes(payload, Json);
        var signature = key.SignData(bytes, HashAlgorithmName.SHA256, DSASignatureFormat.IeeeP1363FixedFieldConcatenation);
        return new SignedLicense(kid, Convert.ToBase64String(bytes), Convert.ToBase64String(signature));
    }

    /// <summary>Verifies the signature with <paramref name="publicKey"/> (SubjectPublicKeyInfo) and parses; null when invalid.</summary>
    public static LicensePayload? Verify(SignedLicense license, byte[] publicKey)
    {
        ArgumentNullException.ThrowIfNull(license);
        try
        {
            var bytes = Convert.FromBase64String(license.Payload);
            var signature = Convert.FromBase64String(license.Signature);
            using var key = ECDsa.Create();
            key.ImportSubjectPublicKeyInfo(publicKey, out _);
            if (!key.VerifyData(bytes, signature, HashAlgorithmName.SHA256, DSASignatureFormat.IeeeP1363FixedFieldConcatenation))
            {
                return null;
            }

            var payload = JsonSerializer.Deserialize<LicensePayload>(bytes, Json);
            return payload is { V: Version } ? payload : null;
        }
        catch (Exception ex) when (ex is FormatException or CryptographicException or JsonException)
        {
            return null;
        }
    }

    public static string KeyId(byte[] publicKey) => Convert.ToHexString(SHA256.HashData(publicKey))[..16].ToLowerInvariant();

    public static string Iso(DateTimeOffset t) => t.UtcDateTime.ToString("yyyy-MM-ddTHH:mm:ss.fffZ", System.Globalization.CultureInfo.InvariantCulture);

    public static DateTimeOffset Parse(string iso) => DateTimeOffset.Parse(iso, System.Globalization.CultureInfo.InvariantCulture, System.Globalization.DateTimeStyles.AssumeUniversal);

    public static byte[] Utf8(string s) => Encoding.UTF8.GetBytes(s);
}
