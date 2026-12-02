using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace Pos.Core.Gateway;

/// <summary>
/// Wire contract between POS terminals and the branch LAN gateway (shared by both sides).
/// All IDs are GUIDs ("D" format). Every mutation carries a client-generated operation ID that is the
/// idempotency key: replaying it returns the original result and never re-applies the change.
/// </summary>
public static class GatewayProtocol
{
    public const string ApiVersion = "v1";
    public const string HubPath = "/v1/hub";
    public const string OrderChangedMethod = "orderChanged";

    /// <summary>Phase 2.2B: the branch catalog changed (cloud snapshot applied); terminals reload it.</summary>
    public const string CatalogChangedMethod = "catalogChanged";

    /// <summary>Phase 2.2C: the branch staff changed (cloud snapshot applied); terminals re-check their operator.</summary>
    public const string StaffChangedMethod = "staffChanged";

    /// <summary>Phase 2.2C: the operator session token (from a PIN sign-in), sent with every request made for that operator.</summary>
    public const string OperatorHeader = "X-Pos-Operator";
    public const int MaxCancelReasonLength = 200;
    public const int MaxBodyBytes = 64 * 1024;
    public const int MaxLabelLength = 60;
    public const int MaxQuantity = 999;

    /// <summary>Strict options: unknown members, missing required members and loose number formats are rejected.</summary>
    public static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web)
    {
        UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow,
        RespectNullableAnnotations = true,
        RespectRequiredConstructorParameters = true,
        NumberHandling = JsonNumberHandling.Strict,
        MaxDepth = 16,
    };

    /// <summary>What a terminal signs to obtain a session token (domain-separated, bound to branch and gateway certificate).</summary>
    public static byte[] AuthPayload(string branchId, string terminalId, string nonce, string certificateSha256) =>
        Encoding.UTF8.GetBytes($"pos-gateway-auth-v1\n{branchId}\n{terminalId}\n{nonce}\n{certificateSha256}");

    /// <summary>Proof of possession of the private key at enrollment.</summary>
    public static byte[] EnrollPayload(string terminalId, string code, string certificateSha256) =>
        Encoding.UTF8.GetBytes($"pos-gateway-enroll-v1\n{terminalId}\n{NormalizeCode(code)}\n{certificateSha256}");

    public static string Fingerprint(X509Certificate2 certificate)
    {
        ArgumentNullException.ThrowIfNull(certificate);
        return Convert.ToHexString(SHA256.HashData(certificate.RawData));
    }

    /// <summary>Accepts "AB:CD…", "ab cd…" or "ABCD…"; returns 64 uppercase hex chars or null.</summary>
    public static string? NormalizeFingerprint(string? value)
    {
        if (value is null)
        {
            return null;
        }

        var hex = new string(value.Where(c => c is not (':' or ' ' or '-')).ToArray()).ToUpperInvariant();
        return hex.Length == 64 && hex.All(Uri.IsHexDigit) ? hex : null;
    }

    public static string NormalizeCode(string code) =>
        new string((code ?? string.Empty).Where(char.IsLetterOrDigit).ToArray()).ToUpperInvariant();

    public static bool IsId(string? value) =>
        value is { Length: 36 } && Guid.TryParseExact(value, "D", out _);

    // ------------------------------------------------------------------ Phase 2.3: installation and pairing

    /// <summary>The gateway's HTTPS port (installer default) and its LAN discovery port (UDP).</summary>
    public const int DefaultPort = 7443;
    public const int DiscoveryPort = 7444;
    public const string DiscoveryRequest = "POSSAAS-DISCOVER-1";

    /// <summary>SHA-256 of a normalized one-time code (what the gateway stores; never the code itself).</summary>
    public static string CodeHash(string code) =>
        Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(NormalizeCode(code))));

    /// <summary>
    /// Pairing without typing the certificate fingerprint: before a till reveals its pairing code, the gateway proves it
    /// knows it, bound to the certificate the till actually sees and to the till's fresh nonce. A machine in the middle
    /// presents another certificate and does not know the code, so it cannot produce the proof; the code is only sent
    /// afterwards, to the certificate thus verified (and pinned).
    /// </summary>
    public static string EnrollProof(string codeHash, string certificateSha256, string nonce) =>
        Convert.ToHexString(HMACSHA256.HashData(Encoding.UTF8.GetBytes(codeHash), Encoding.UTF8.GetBytes($"pos-gateway-enroll-proof-v1\n{certificateSha256}\n{nonce}")));
}

/// <summary>A till's fresh nonce (32 random bytes, base64url).</summary>
public sealed record EnrollProofRequest(string Nonce);

/// <summary>One proof per active pairing code; the branch name is informative until the proof is verified.</summary>
public sealed record EnrollProofResponse(IReadOnlyList<string> Proofs, string BranchName);

/// <summary>Setup mode (unconfigured gateway, loopback only).</summary>
public sealed record SetupStateResponse(string State, string Fingerprint, string Version);

/// <summary><see cref="CloudPin"/>: SHA-256 of the cloud certificate (development clouds with a self-signed certificate).</summary>
public sealed record SetupActivateRequest(string CloudUrl, string Code, string? CloudPin = null);

public sealed record SetupActivateResponse(string OrganizationName, string BusinessName, string BranchId, string BranchName, string Fingerprint);

/// <summary>A one-time pairing code for a new till of the branch, with the certificate the till will pin.</summary>
public sealed record EnrollmentCodeRequest(string Name);

public sealed record EnrollmentCodeResponse(string Code, string ExpiresAt, string TerminalName, string Fingerprint);

/// <summary>Branch diagnostics for the tills (setup wizard, status screen).</summary>
public sealed record BranchStatusResponse(
    string BranchName,
    string? BusinessName,
    string? OrganizationName,
    bool CloudLinked,
    string? CloudLastSuccessAt,
    string? CloudLastError,
    long CloudPending,
    string CatalogMode,
    long? CatalogRevision,
    int ActiveProducts,
    long? StaffRevision,
    int StaffMembers,
    int ActiveTerminals);

/// <summary>Reply to a LAN discovery probe (UDP).</summary>
public sealed record DiscoveryReply(int V, string BranchName, int Port);

public static class SharedOrderStatus
{
    public const string Open = "open";
    public const string Submitted = "submitted";

    /// <summary>Phase 2.2C: cancelled with a reason (final).</summary>
    public const string Cancelled = "cancelled";
}

public sealed record EnrollRequest(string Code, string TerminalId, string PublicKey, string Signature);

public sealed record EnrollResponse(string BranchId, string BranchName, string TerminalId, string TerminalName);

public sealed record ChallengeRequest(string TerminalId);

public sealed record ChallengeResponse(string Nonce);

public sealed record TokenRequest(string TerminalId, string Nonce, string Signature);

public sealed record TokenResponse(string Token, DateTimeOffset ExpiresAt, string BranchId, string BranchName, string TerminalName);

public sealed record SharedOrderLine(string ProductId, string Name, long UnitPriceMinor, int Quantity, long LineTotalMinor, string? StationId);

public sealed record SharedOrder(
    string Id,
    int Number,
    string? Label,
    string Status,
    long Version,
    IReadOnlyList<SharedOrderLine> Lines,
    int ItemCount,
    long TotalMinor,
    string Currency,
    string CreatedByName,
    string UpdatedByName,
    string CreatedAt,
    string UpdatedAt,
    string? SubmittedAt,
    string? SubmittedByName,
    string? CreatedByOperatorName = null,
    string? UpdatedByOperatorName = null,
    string? SubmittedByOperatorName = null,
    string? CancelledAt = null,
    string? CancelledByOperatorName = null,
    string? CancelReason = null,
    string? CancelApprovedByName = null);

/// <summary>Full state at log position <see cref="Position"/> (recovery after connect/reconnect).</summary>
public sealed record OrdersSnapshot(long Position, IReadOnlyList<SharedOrder> Orders);

public sealed record CreateOrderRequest(string OperationId, string? Label);

/// <summary>Additive and commutative: never needs a version (two terminals adding items both win).</summary>
public sealed record AddItemRequest(string OperationId, string ProductId, int Quantity);

/// <summary>Overwrites a quantity: rejected with <c>version_conflict</c> if the order changed since <see cref="ExpectedVersion"/>.</summary>
public sealed record SetQuantityRequest(string OperationId, string ProductId, int Quantity, long ExpectedVersion);

/// <summary>Submits exactly the version the operator saw.</summary>
public sealed record SubmitRequest(string OperationId, long ExpectedVersion);

public sealed record PrintIntent(string StationId, string PrintJobId);

public sealed record OperationResult(
    string OperationId,
    long Position,
    bool Replayed,
    SharedOrder Order,
    IReadOnlyList<PrintIntent> PrintIntents,
    IReadOnlyList<string> UnroutedItems);

public static class OperationStatus
{
    public const string Applied = "applied";
    /// <summary>Never applied; the ID is burned so a late duplicate can never apply it.</summary>
    public const string Abandoned = "abandoned";
}

public sealed record OperationResolution(string OperationId, string Status, OperationResult? Result);

/// <summary>Error body for every non-2xx response. <see cref="Current"/> is set on version conflicts.</summary>
public sealed record GatewayError(string Code, string Message, SharedOrder? Current = null);

public sealed record OrderChangedEvent(long Position, SharedOrder Order);

public static class CatalogSources
{
    /// <summary>The gateway's own (pre-existing) catalog: terminals keep their local product list.</summary>
    public const string Local = "local";

    /// <summary>The business catalog managed in the cloud (doc 19): terminals sell exactly this list.</summary>
    public const string Cloud = "cloud";
}

/// <summary>
/// What the branch sells (GET /v1/branches/{branchId}/catalog): active products in display order. Prices are indicative
/// for display; the gateway always prices an order line from its own catalog at the time the line is added.
/// </summary>
public sealed record BranchCatalog(string Source, long? Revision, string? ContentHash, IReadOnlyList<Pos.Core.Catalog.Product> Products);

public sealed record CatalogChangedEvent(long Revision);

/// <summary>The catalog a till last applied from its gateway (kept across restarts and unpairing).</summary>
public sealed record TerminalCatalogInfo(string Source, long? Revision, string? ContentHash, string ReceivedAt);

// --- Phase 2.2C: staff PIN authentication at the gateway (doc 20) ---

/// <summary>An operator (branch staff member) as the gateway knows them. Permissions: Pos.Sync.StaffPermissions values.</summary>
public sealed record OperatorInfo(string Id, string Name, string Role, IReadOnlyList<string> Permissions);

/// <summary><see cref="Required"/>: the branch has staff, so every shared-order operation needs a signed-in operator.</summary>
public sealed record StaffStatusInfo(bool Required, int PinLength, long Revision);

public sealed record OperatorLoginRequest(string Pin);

public sealed record OperatorLoginResponse(string Token, DateTimeOffset ExpiresAt, OperatorInfo Operator);

/// <summary><see cref="Reason"/>: "lock" (screen locked) or "logout".</summary>
public sealed record OperatorLogoutRequest(string Reason);

/// <summary>A manager (any member holding <see cref="Action"/>) authorizes one sensitive action on one order with their PIN.</summary>
public sealed record ApprovalRequest(string Pin, string Action, string? OrderId);

/// <summary>Single-use, short-lived, bound to the terminal, the action and the order.</summary>
public sealed record ApprovalResponse(string Token, string ApproverName, DateTimeOffset ExpiresAt);

public sealed record CancelOrderRequest(string OperationId, long ExpectedVersion, string Reason, string? ApprovalToken = null);

public sealed record StaffChangedEvent(long Revision);

public sealed record TerminalInfo(string TerminalId, string TerminalName, string BranchId, string BranchName);
