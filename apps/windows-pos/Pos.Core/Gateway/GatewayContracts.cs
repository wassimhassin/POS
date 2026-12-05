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

    /// <summary>Phase 2.4C: the floor plan changed (tills reload it).</summary>
    public const string FloorChangedMethod = "floorChanged";

    /// <summary>Phase 2.4D: preparation progressed (per-order station states).</summary>
    public const string PrepChangedMethod = "prepChanged";

    /// <summary>Phase 2.4D: the printer registry or the print alerts changed (tills reload them).</summary>
    public const string PrintersChangedMethod = "printersChanged";

    /// <summary>Phase 2.4F: customer QR requests arrived or were decided (tills reload them).</summary>
    public const string QrChangedMethod = "qrChanged";

    /// <summary>Phase 2.4G: stock quantities, settings or inventories changed (tills reload the stock).</summary>
    public const string StockChangedMethod = "stockChanged";

    /// <summary>Phase 2.4D: a line note (the design's "Personnaliser" remark), printed on preparation tickets.</summary>
    public const int MaxNoteLength = 80;

    /// <summary>Phase 2.2C: the operator session token (from a PIN sign-in), sent with every request made for that operator.</summary>
    public const string OperatorHeader = "X-Pos-Operator";
    public const int MaxCancelReasonLength = 200;

    /// <summary>Phase 2.4A: payments and refunds per order, equal parts, and the largest amount accepted (1 000 000 DT).</summary>
    public const int MaxPaymentsPerOrder = 50;
    public const int MaxRefundsPerOrder = 50;
    public const int MaxSplitParts = 12;
    public const long MaxAmountMinor = 1_000_000_000;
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

    /// <summary>Phase 2.4A: settled (payments cover the net total); the sale is closed, only refunds remain possible.</summary>
    public const string Paid = "paid";

    /// <summary>Phase 2.4C: merged into another order (its lines and covers moved there; final).</summary>
    public const string Merged = "merged";

    /// <summary>Phase 2.4C: released before anything was sent or paid (an empty table order; final).</summary>
    public const string Discarded = "discarded";
}

/// <summary>Phase 2.4C (doc 24): how an order is served — the design's "Sur place", "À emporter" and "Comptoir".</summary>
public static class OrderModes
{
    public const string DineIn = "dine_in";
    public const string Takeaway = "takeaway";
    public const string Counter = "counter";

    public static bool IsKnown(string? mode) => mode is DineIn or Takeaway or Counter;
}

public sealed record EnrollRequest(string Code, string TerminalId, string PublicKey, string Signature);

public sealed record EnrollResponse(string BranchId, string BranchName, string TerminalId, string TerminalName);

public sealed record ChallengeRequest(string TerminalId);

public sealed record ChallengeResponse(string Nonce);

public sealed record TokenRequest(string TerminalId, string Nonce, string Signature);

public sealed record TokenResponse(string Token, DateTimeOffset ExpiresAt, string BranchId, string BranchName, string TerminalName);

/// <summary><see cref="SentQuantity"/> (Phase 2.4C): units already sent to preparation; the rest is "Nouveau" (not sent yet).</summary>
public sealed record SharedOrderLine(string ProductId, string Name, long UnitPriceMinor, int Quantity, long LineTotalMinor, string? StationId,
    int SentQuantity = 0, string? SentAt = null, string? Note = null, int VoidedQuantity = 0);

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
    string? CancelApprovedByName = null,
    long DiscountMinor = 0,
    long NetMinor = 0,
    long PaidMinor = 0,
    long RefundedMinor = 0,
    long DueMinor = 0,
    OrderDiscount? Discount = null,
    IReadOnlyList<OrderPayment>? Payments = null,
    IReadOnlyList<OrderRefund>? Refunds = null,
    string? PaidAt = null,
    int? SplitParts = null,
    long? SplitBaseMinor = null,
    string Mode = OrderModes.Counter,
    string? TableId = null,
    int? TableNumber = null,
    string? SpaceName = null,
    int? Covers = null,
    string? CustomerName = null,
    string? BillRequestedAt = null,
    string? MergedIntoId = null,
    int? MergedIntoNumber = null,
    string? MergedAt = null,
    string? DiscardedAt = null,
    int Rounds = 0,
    string? LastSentAt = null,
    IReadOnlyList<PrepStationState>? Prep = null,
    long PrepRevision = 0);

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
    IReadOnlyList<string> UnroutedItems,
    IReadOnlyList<SharedOrder>? Related = null);

// --- Phase 2.4C: tables, service and order history (doc 24) ---

/// <summary>A desired line state: the absolute quantity of a product (never below what was already sent).</summary>
public sealed record OrderLineQuantity(string ProductId, int Quantity, string? Note = null);

/// <summary>
/// Creates (<see cref="OrderId"/> null) or updates an order as a whole: service (mode, table, covers, customer) and the
/// absolute line quantities, versioned. <see cref="Send"/> also sends the unsent quantities to preparation as a new round.
/// </summary>
public sealed record SaveOrderRequest(
    string OperationId,
    string? OrderId,
    long? ExpectedVersion,
    string Mode,
    string? TableId,
    int? Covers,
    string? CustomerName,
    IReadOnlyList<OrderLineQuantity> Lines,
    bool Send,
    string? ApprovalToken = null);

/// <summary>Moves an order to a free table.</summary>
public sealed record TransferOrderRequest(string OperationId, long ExpectedVersion, string TableId);

/// <summary>Merges this order into <see cref="TargetOrderId"/> (lines and covers move; this order becomes "merged").</summary>
public sealed record MergeOrderRequest(string OperationId, long ExpectedVersion, string TargetOrderId, long TargetExpectedVersion);

/// <summary>The design's "Addition demandée": the table waits for its payment.</summary>
public sealed record BillRequest(string OperationId, long ExpectedVersion, bool Requested);

/// <summary>Releases an order nothing was sent or paid for (frees its table).</summary>
public sealed record DiscardOrderRequest(string OperationId, long ExpectedVersion);

/// <summary>Orders matching a history query, newest first; <see cref="More"/> when the limit cut the list.</summary>
public sealed record OrderHistory(IReadOnlyList<SharedOrder> Orders, bool More);

public static class TableShapes
{
    public const string Round = "round";
    public const string Square = "square";
    public const string Rect = "rect";

    public static bool IsKnown(string? shape) => shape is Round or Square or Rect;
}

/// <summary>A room of the floor plan (the design's "espace": Salle, Terrasse…).</summary>
public sealed record FloorSpace(string Id, string Name);

/// <summary>A table on the plan (design coordinates: a 920 × 550 plan, 20-unit grid).</summary>
public sealed record FloorTable(string Id, int Number, string SpaceId, string Shape, int X, int Y, int W, int H, int Capacity);

/// <summary>The branch floor plan at <see cref="Revision"/> (each save is one revision).</summary>
public sealed record FloorLayout(long Revision, IReadOnlyList<FloorSpace> Spaces, IReadOnlyList<FloorTable> Tables, string? UpdatedAt = null,
    string? UpdatedByName = null);

/// <summary>Replaces the whole plan if it is still at <see cref="ExpectedRevision"/>.</summary>
public sealed record SaveFloorRequest(string OperationId, long ExpectedRevision, IReadOnlyList<FloorSpace> Spaces, IReadOnlyList<FloorTable> Tables,
    string? ApprovalToken = null);

public sealed record FloorChangedEvent(long Revision);

public static class FloorLimits
{
    public const int PlanWidth = 920;
    public const int PlanHeight = 550;
    public const int MaxSpaces = 12;
    public const int MaxTables = 200;
    public const int MaxTableNumber = 999;
    public const int MaxCapacity = 20;
    public const int MaxCovers = 99;
    public const int MaxCustomerName = 60;
}

/// <summary>Phase 2.4C: records one print of a closing report; <see cref="Copy"/> 1 is the original, 2+ duplicates (all tills).</summary>
public sealed record CashReportPrintRequest(string OperationId, bool ConfirmDuplicate);

public sealed record CashReportPrintResponse(int Copy);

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

// --- Phase 2.4A: payments, discount and refunds (doc 22). Amounts are integer minor units (millimes for TND). ---

public static class PaymentMethods
{
    public const string Cash = "cash";
    public const string Card = "card";

    public static bool IsKnown(string? method) => method is Cash or Card;
}

/// <summary>What a payment settles, when it is not simply "part of what remains".</summary>
public static class PaymentAllocations
{
    /// <summary>One of N equal parts (the plan is fixed by the first part paid).</summary>
    public const string Part = "part";

    /// <summary>Selected units of the order lines (discount shared out pro rata).</summary>
    public const string Items = "items";

    /// <summary>A free amount chosen in the split panel.</summary>
    public const string Custom = "custom";

    public static bool IsKnown(string? allocation) => allocation is null or Part or Items or Custom;
}

public static class DiscountKinds
{
    /// <summary>Value in thousandths of a percent (10 % = 10000).</summary>
    public const string Percent = "pct";

    /// <summary>Value in minor units.</summary>
    public const string Amount = "amount";
}

public sealed record PaymentItem(string ProductId, int Units);

/// <summary>An immutable payment: <see cref="TenderedMinor"/> = <see cref="AmountMinor"/> + <see cref="ChangeMinor"/> (change: cash only).</summary>
public sealed record OrderPayment(
    string Id,
    int Seq,
    string Method,
    long AmountMinor,
    long TenderedMinor,
    long ChangeMinor,
    string? Allocation,
    int? PartIndex,
    int? PartCount,
    IReadOnlyList<PaymentItem>? Items,
    string? Label,
    string? OperatorName,
    string TerminalName,
    string At);

/// <summary>An immutable refund (always with a reason; approved by a manager PIN when the operator lacks <c>refunds</c>).</summary>
public sealed record OrderRefund(
    string Id,
    int Seq,
    string Method,
    long AmountMinor,
    string Reason,
    string? OperatorName,
    string? ApprovedByName,
    string TerminalName,
    string At);

/// <summary>The order discount (at most one; replaceable or removable only before the first payment).</summary>
public sealed record OrderDiscount(string Kind, long Value, long AmountMinor, string Reason, string? OperatorName, string? ApprovedByName, string At);

/// <summary>
/// Records a payment of exactly the version the cashier saw. Cash: <see cref="TenderedMinor"/> is what the customer handed
/// over (≥ amount, change = difference); card (manual recording): null or equal to the amount.
/// </summary>
public sealed record RecordPaymentRequest(
    string OperationId,
    long ExpectedVersion,
    string Method,
    long AmountMinor,
    long? TenderedMinor = null,
    string? Allocation = null,
    int? PartIndex = null,
    int? PartCount = null,
    IReadOnlyList<PaymentItem>? Items = null);

/// <summary>Sets (or, with a null <see cref="Kind"/>, removes) the order discount before any payment.</summary>
public sealed record SetDiscountRequest(string OperationId, long ExpectedVersion, string? Kind, long Value, string? Reason, string? ApprovalToken = null);

public sealed record RefundRequest(string OperationId, long ExpectedVersion, string Method, long AmountMinor, string Reason, string? ApprovalToken = null);

public sealed record TerminalInfo(string TerminalId, string TerminalName, string BranchId, string BranchName);

// --- Phase 2.4B: cash sessions (doc 23). One open session per terminal; every payment and refund needs it. ---

public static class CashSessionStatus
{
    public const string Open = "open";
    public const string Closed = "closed";
}

public static class CashMovementKinds
{
    public const string In = "in";
    public const string Out = "out";

    public static bool IsKnown(string? kind) => kind is In or Out;
}

public static class CashCountModes
{
    /// <summary>Quantities per note and coin (the design's « Par coupures »).</summary>
    public const string Denominations = "denom";

    /// <summary>The total typed directly (« Montant total »).</summary>
    public const string Manual = "manual";
}

/// <summary>The design's notes and coins (Tunisian dinar), in millimes, keyed as in the design.</summary>
public static class CashDenominations
{
    public static readonly IReadOnlyDictionary<string, long> Values = new Dictionary<string, long>(StringComparer.Ordinal)
    {
        ["b50"] = 50_000, ["b20"] = 20_000, ["b10"] = 10_000, ["b5"] = 5_000,
        ["p5"] = 5_000, ["p2"] = 2_000, ["p1"] = 1_000, ["p500"] = 500, ["p200"] = 200, ["p100"] = 100, ["p50"] = 50, ["p20"] = 20, ["p10"] = 10,
    };

    public const int MaxPerDenomination = 9_999;
}

/// <summary>An immutable deposit or withdrawal of an open session.</summary>
public sealed record CashMovement(string Id, int Seq, string Kind, long AmountMinor, string Reason, string? Note, string? OperatorName,
    string? ApprovedByName, string At);

/// <summary>A blind count. <see cref="ExpectedMinor"/> and <see cref="DiffMinor"/> are revealed by recording the count.</summary>
public sealed record CashCount(int Seq, string Mode, IReadOnlyDictionary<string, int>? Counts, long CountedMinor, long ExpectedMinor, long DiffMinor,
    string? OperatorName, string At);

/// <summary>Figures of a session (live while open, frozen at closing), in minor units.</summary>
public sealed record CashReport(
    int OrdersCount,
    long SalesMinor,
    long CashSalesMinor,
    int CashPayments,
    long CardSalesMinor,
    int CardPayments,
    long RefundsMinor,
    long CashRefundsMinor,
    long DiscountMinor,
    int CancelledCount,
    long CancelledMinor,
    long InsMinor,
    long OutsMinor,
    int PartialOrders,
    long PartialMinor,
    long PartialCashMinor,
    int PendingOrders);

/// <summary>
/// A cash session as one operator may see it. <see cref="Masked"/>: the operator may not see the expected cash (blind
/// count), so <see cref="ExpectedMinor"/> and <see cref="DiffMinor"/> are null — <see cref="Balanced"/> still tells
/// whether a closed session balanced. A count recorded in the open session reveals its own comparison (<see cref="LastCount"/>).
/// </summary>
public sealed record CashSession(
    string Id,
    string Code,
    int Number,
    string TerminalId,
    string TerminalName,
    string Status,
    long Version,
    long FloatMinor,
    string? OpenNote,
    string OpenedAt,
    string? OpenedByName,
    string? ClosedAt,
    string? ClosedByName,
    IReadOnlyList<CashMovement> Movements,
    CashReport Report,
    bool Masked,
    long? ExpectedMinor,
    long? CountedMinor,
    long? DiffMinor,
    bool? Balanced,
    string? CountMode,
    IReadOnlyDictionary<string, int>? Counts,
    string? DiffReason,
    string? ApprovedByName,
    int Recounts,
    CashCount? LastCount);

public sealed record OpenCashSessionRequest(string OperationId, long FloatMinor, string? Note);

public sealed record CashMovementRequest(string OperationId, long ExpectedVersion, string Kind, long AmountMinor, string Reason, string? Note,
    string? ApprovalToken = null);

/// <summary>Records a blind count (denominations or a manual total); the gateway computes the total and reveals the comparison.</summary>
public sealed record CashCountRequest(string OperationId, long ExpectedVersion, string Mode, IReadOnlyDictionary<string, int>? Counts, long? CountedMinor);

/// <summary>Closes with the last count; <see cref="Reason"/> is mandatory when that count shows a discrepancy.</summary>
public sealed record CloseCashSessionRequest(string OperationId, long ExpectedVersion, string? Reason, string? ApprovalToken = null);

public sealed record CashOperationResult(string OperationId, bool Replayed, CashSession Session);

public sealed record CashSessionList(IReadOnlyList<CashSession> Sessions);

// --- Phase 2.4D: preparation, printers and kitchen displays (doc 25) ---

public static class PrepStatuses
{
    public const string Todo = "todo";
    public const string Preparing = "preparing";
    public const string Ready = "ready";
    public const string Served = "served";
    public const string Cancelled = "cancelled";

    /// <summary>Progress order (cancelled is outside it).</summary>
    public static int Rank(string status) => status switch { Todo => 0, Preparing => 1, Ready => 2, Served => 3, _ => -1 };

    public static bool IsProgress(string? status) => status is Todo or Preparing or Ready or Served;
}

public static class PrepKinds
{
    public const string Order = "order";

    /// <summary>A correction: sent units taken back (printed "CORRECTION").</summary>
    public const string Void = "void";

    /// <summary>The order was cancelled after being sent (printed "ANNULATION").</summary>
    public const string Cancel = "cancel";
}

/// <summary>Where an order stands at one station (the least advanced of its tickets there).</summary>
public sealed record PrepStationState(string StationId, string Status, int Items, string SentAt, string? ReadyAt, string? ServedAt);

public sealed record PrepTicketLine(string Name, int Quantity, string? Note);

/// <summary>One preparation ticket: a round (or a correction / cancellation) of one order at one station.</summary>
public sealed record PrepTicket(
    string Id,
    string OrderId,
    int OrderNumber,
    int Round,
    string StationId,
    string Kind,
    string Status,
    long Version,
    IReadOnlyList<PrepTicketLine> Lines,
    int ItemCount,
    string Mode,
    int? TableNumber,
    string? SpaceName,
    string? CustomerName,
    int? Covers,
    string? OperatorName,
    string CreatedAt,
    string? StartedAt,
    string? ReadyAt,
    string? ServedAt,
    string OrderStatus);

/// <summary>Moves one ticket (KDS or till). Forward, or one step back ("rappeler").</summary>
public sealed record PrepStatusRequest(string OperationId, long ExpectedVersion, string Status);

/// <summary>The design's "Marquer prête / servie" for a whole order (every station).</summary>
public sealed record OrderPrepRequest(string OperationId, string Status);

public sealed record OrderPrepState(string OrderId, long Revision, IReadOnlyList<PrepStationState> Stations);

/// <summary>Pushed to tills when preparation progresses (the order itself does not change version).</summary>
public sealed record PrepChangedEvent(IReadOnlyList<OrderPrepState> Orders);

public static class PrinterConnections
{
    public const string Usb = "usb";
    public const string Lan = "lan";
    public const string Bluetooth = "bt";

    public static bool IsKnown(string? value) => value is Usb or Lan or Bluetooth;
}

/// <summary>The design's four destinations: the customer ticket and the three preparation stations.</summary>
public static class PrinterDestinations
{
    public const string Ticket = "ticket";
    public const string Kitchen = "kitchen";
    public const string Bar = "bar";
    public const string Counter = "counter";

    public static readonly IReadOnlyList<string> All = [Ticket, Kitchen, Bar, Counter];
}

/// <summary>A printer of the branch (gateway registry). USB / Bluetooth printers belong to the till they are plugged into.</summary>
public sealed record BranchPrinter(
    string Id,
    string Name,
    string? Model,
    string Connection,
    string Address,
    int? Port,
    IReadOnlyList<string> Destinations,
    bool Enabled,
    int PaperWidthMm,
    int Copies,
    bool Cut,
    string? HostTerminalId,
    string? HostTerminalName,
    long Version,
    string Health,
    string? LastError,
    string? CheckedAt);

public sealed record SavePrinterRequest(
    string OperationId,
    string? PrinterId,
    long? ExpectedVersion,
    string Name,
    string? Model,
    string Connection,
    string Address,
    int? Port,
    IReadOnlyList<string> Destinations,
    bool Enabled,
    int PaperWidthMm,
    int Copies,
    bool Cut,
    string? ApprovalToken = null);

public sealed record DeletePrinterRequest(string OperationId, long ExpectedVersion, string? ApprovalToken = null);

/// <summary>A preparation print that needs attention (failed, retrying, or uncertain).</summary>
public sealed record PrintAlert(
    string JobId,
    string? PrinterId,
    string PrinterName,
    string StationId,
    string OrderNumber,
    string Status,
    string? Error,
    int Attempts,
    string At);

public sealed record PrintersSnapshot(long Revision, IReadOnlyList<BranchPrinter> Printers, IReadOnlyList<PrintAlert> Alerts);

public sealed record PrintersChangedEvent(long Revision);

public sealed record PrinterTestResult(bool Ok, string? Error);

/// <summary>Retry a failed preparation print, reprint an uncertain one (DUPLICATA), or acknowledge it as printed.</summary>
public sealed record PrintJobActionRequest(string OperationId, string Action, bool ConfirmDuplicate = false);

/// <summary>A till's own printer (USB on that till) reports how its last attempt went (null error: it printed).</summary>
public sealed record PrinterHealthReport(string? Error);

/// <summary>Kitchen display pairing: the single-use code issued by <c>Pos.Gateway kds-pair</c>.</summary>
public sealed record KdsPairRequest(string Code);

public sealed record KdsSessionResponse(string DeviceId, string DeviceName, IReadOnlyList<string> Stations, string BranchName,
    IReadOnlyDictionary<string, int> DelayMinutes);

public sealed record KdsTicketsResponse(long Revision, string ServerTime, IReadOnlyList<PrepTicket> Tickets);

// --- Phase 2.4F: customer QR ordering (doc 27) ---

public static class QrRequestStatuses
{
    public const string Pending = "pending";
    public const string Accepted = "accepted";
    public const string Rejected = "rejected";
    public const string Preparing = "preparing";
    public const string Ready = "ready";
    public const string Served = "served";
    public const string Cancelled = "cancelled";
}

/// <summary>The design's refusal reasons (the alert dialog); "Autre" asks for a short text.</summary>
public static class QrRejectReasons
{
    public static readonly IReadOnlyList<string> Standard = ["Produit indisponible", "Prix modifié", "Commande en double", "Client parti", "Erreur de saisie"];
    public const int MaxLength = 120;
}

/// <summary>A line as the customer asked (cloud price at submission; acceptance uses the branch catalog).</summary>
public sealed record QrRequestLine(string ProductId, string Name, long UnitPriceMinor, int Quantity, string? Note);

/// <summary>A customer QR order request received by the gateway, and its decision.</summary>
public sealed record QrRequestInfo(
    string Id,
    string Status,
    string TableId,
    int? TableNumber,
    string? SpaceName,
    string? CustomerName,
    IReadOnlyList<QrRequestLine> Lines,
    int ItemCount,
    long TotalMinor,
    string Currency,
    string SubmittedAt,
    string ReceivedAt,
    string? Reason,
    string? OrderId,
    int? OrderNumber,
    string? DecidedAt,
    string? DecidedByName,
    string? DecidedVia,
    long Version);

/// <summary>
/// Pending requests and today's decided ones. <see cref="CloudOnline"/>: the gateway reached the cloud's QR inbox within the
/// presence window (customers can order); <see cref="Enabled"/> and <see cref="Mode"/> are the branch's cloud settings.
/// </summary>
public sealed record QrRequestsSnapshot(bool Enabled, string Mode, bool CloudOnline, string? LastPollAt, IReadOnlyList<QrRequestInfo> Requests);

public sealed record QrChangedEvent(int Pending);

public sealed record QrRejectRequest(string Reason);

/// <summary>Accepting: the request and the table's order after the round was sent (tickets, KDS, printing).</summary>
public sealed record QrDecisionResult(QrRequestInfo Request, SharedOrder? Order);

// --- Phase 2.4G: stock (doc 28). The gateway is the authority; quantities are whole units of the product's unit. ---

/// <summary>
/// A product's stock at the branch. <see cref="Reserved"/>: units on active orders not yet paid (deducted at payment);
/// <see cref="Available"/> = quantity − reserved (never below 0). Status: ok, low, out, or none (not tracked).
/// </summary>
public sealed record StockItemInfo(string ProductId, string Name, string Category, bool Tracked, int Quantity, int Threshold, string Unit, int Reserved,
    int Available, string Status, long Version);

public sealed record StockMovementInfo(string Id, string ProductId, string ProductName, string Kind, int Delta, int Previous, int Next, string Reason,
    string? Note, string? ByName, string? ApprovedByName, string? Reference, string At);

public sealed record StockInventoryLine(string ProductId, string Name, int Expected, int Counted, int Diff);

/// <summary>An inventory: the draft being counted (shared by every till of the branch) or a validated one.</summary>
public sealed record StockInventoryInfo(string Id, string Status, string Scope, string ScopeName, IReadOnlyDictionary<string, int> Counts, string StartedAt,
    string? StartedBy, string? ClosedAt, string? ValidatedBy, IReadOnlyList<StockInventoryLine> Lines, int Total, int Counted);

public sealed record StockSnapshot(long Revision, bool BlockOversell, IReadOnlyList<StockItemInfo> Items, IReadOnlyList<StockMovementInfo> Movements,
    StockInventoryInfo? Draft, IReadOnlyList<StockInventoryInfo> Inventories);

/// <summary>What phones, tills' order view and the QR relay need: tracked products only.</summary>
public sealed record StockAvailability(long Revision, bool BlockOversell, IReadOnlyList<StockItemInfo> Items);

public sealed record StockChangedEvent(long Revision);

/// <summary>A manual movement: in / out by a quantity, adj to a counted quantity. Reason mandatory (the design's list).</summary>
public sealed record StockMoveRequest(string OperationId, string ProductId, string Kind, int Quantity, string Reason, string? Note, string? ApprovalToken = null);

/// <summary>Tracking, alert threshold and unit of a product (absent fields unchanged).</summary>
public sealed record StockSettingsRequest(string OperationId, string ProductId, bool? Tracked, int? Threshold, string? Unit, string? ApprovalToken = null);

/// <summary>Starts the branch inventory: <c>all</c> tracked products or one category (name).</summary>
public sealed record StockInventoryStartRequest(string OperationId, string Scope);

/// <summary>A counted quantity (null clears it) in the draft.</summary>
public sealed record StockInventoryCountRequest(string InventoryId, string ProductId, int? Counted);

public sealed record StockInventoryCloseRequest(string OperationId, string InventoryId, string? ApprovalToken = null);

/// <summary>Phase 2.5 (doc 30): the branch's subscription as the gateway's signed license says (GET …/license).</summary>
public sealed record TillLicenseStatus(
    string State,
    string Label,
    string Detail,
    bool CanSell,
    string? Plan,
    string? PlanName,
    string? ValidUntil,
    string? VerifyBy,
    string? LastVerifiedAt,
    int TerminalLimit,
    int WaiterLimit,
    IReadOnlyList<string> Features,
    bool ClockRollback);
