using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace Pos.Sync;

/// <summary>
/// Gateway → cloud synchronization protocol (v1).
///
/// The branch gateway is the authoritative writer of operational orders. Every committed change is
/// appended, in the same SQLite transaction, to a durable outbox as an immutable <see cref="SyncEvent"/>
/// with a contiguous per-branch <see cref="SyncEvent.Sequence"/> (1, 2, 3…). The gateway pushes bounded
/// batches; the cloud accepts them strictly in order, deduplicates by (branch, sequence) and
/// (branch, event id), and answers with the highest contiguous sequence it has durably committed.
/// Delivery is at-least-once; processing is idempotent. Tenant, business and branch are never taken
/// from the request: the cloud derives them from the authenticated gateway credential.
/// </summary>
public static class SyncProtocol
{
    /// <summary>
    /// Phase 2.4C: a stable GUID for a second event produced by one operation (a merge also records the merged order):
    /// same operation id and type → same event id, so a retry or a recovery never creates it twice.
    /// </summary>
    public static string DerivedEventId(string operationId, string eventType)
    {
        var hash = SHA256.HashData(Encoding.UTF8.GetBytes($"{operationId}\n{eventType}"));
        hash[6] = (byte)((hash[6] & 0x0F) | 0x50); // RFC 9562 name-based layout (version 5 bits, variant 10)
        hash[8] = (byte)((hash[8] & 0x3F) | 0x80);
        return new Guid(hash.AsSpan(0, 16), bigEndian: true).ToString("D");
    }

    public const int SchemaVersion = 1;
    public const int MaxBatchEvents = 100;
    public const int MaxBodyBytes = 2 * 1024 * 1024;
    public const int MaxOrderLines = 500;
    public const int MaxCatalogProducts = 5000;
    public const string GatewayScheme = "PosGateway";
    public const string ReportScheme = "Bearer";
    public static readonly TimeSpan SignatureValidity = TimeSpan.FromMinutes(5);

    public static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web)
    {
        UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow,
        RespectNullableAnnotations = true,
        RespectRequiredConstructorParameters = true,
        NumberHandling = JsonNumberHandling.Strict,
        MaxDepth = 16,
    };

    /// <summary>What a gateway signs to register its public key with a one-time provisioning code.</summary>
    public static byte[] RegisterPayload(string code, string branchId, byte[] publicKey) =>
        Encoding.UTF8.GetBytes($"pos-cloud-register-v1\n{NormalizeCode(code)}\n{branchId}\n{Sha256Hex(publicKey)}");

    /// <summary>What a gateway signs for every request (domain-separated, bound to method, path, time and body).</summary>
    public static byte[] RequestPayload(string gatewayId, string method, string pathAndQuery, long unixSeconds, string bodySha256) =>
        Encoding.UTF8.GetBytes($"pos-cloud-request-v1\n{gatewayId}\n{method.ToUpperInvariant()}\n{pathAndQuery}\n{unixSeconds}\n{bodySha256}");

    /// <summary>Authorization header value: <c>PosGateway {gatewayId}:{unixSeconds}:{base64 signature}</c>.</summary>
    public static string AuthorizationParameter(string gatewayId, long unixSeconds, byte[] signature) =>
        $"{gatewayId}:{unixSeconds}:{Convert.ToBase64String(signature)}";

    public static string Sha256Hex(ReadOnlySpan<byte> data) => Convert.ToHexString(SHA256.HashData(data));

    public static string NormalizeCode(string code) =>
        new([.. code.Where(char.IsLetterOrDigit).Select(char.ToUpperInvariant)]);

    public static bool IsId(string? value) => Guid.TryParseExact(value, "D", out _);

    /// <summary>Canonical hash of an event: identical events always hash identically (used to detect conflicting replays).</summary>
    public static string EventHash(SyncEvent e) => Sha256Hex(JsonSerializer.SerializeToUtf8Bytes(e, Json));
}

public static class SyncEventTypes
{
    public const string CreateOrder = "create_order";
    public const string AddItem = "add_item";
    public const string SetQuantity = "set_quantity";
    public const string Submit = "submit";

    /// <summary>Phase 2.2C: an order cancelled with a reason (status <c>cancelled</c>), possibly approved by a manager PIN.</summary>
    public const string CancelOrder = "cancel_order";

    /// <summary>Phase 2.4A (doc 22): a payment recorded on the order (the snapshot carries every payment, immutable).</summary>
    public const string RecordPayment = "record_payment";

    /// <summary>Phase 2.4A: the order discount set, replaced or removed (only before the first payment).</summary>
    public const string SetDiscount = "set_discount";

    /// <summary>Phase 2.4A: a refund recorded on the order, with its mandatory reason.</summary>
    public const string Refund = "refund";

    /// <summary>Snapshot of an order that existed before the outbox was introduced (migration backfill).</summary>
    public const string OrderImported = "order_imported";

    /// <summary>One-way (gateway → cloud) snapshot of the branch's local catalog, for reporting only.</summary>
    public const string CatalogPublished = "catalog_published";

    /// <summary>Phase 2.4B (doc 23): a cash session opened on a terminal (opening float).</summary>
    public const string CashSessionOpened = "cash_session_opened";

    /// <summary>Phase 2.4B: a cash deposit or withdrawal (reason mandatory) recorded in an open session.</summary>
    public const string CashMovement = "cash_movement";

    /// <summary>Phase 2.4B: a blind count of the drawer (recounts included).</summary>
    public const string CashCount = "cash_count";

    /// <summary>Phase 2.4B: the session closed with its counted amount, discrepancy and report (final).</summary>
    public const string CashSessionClosed = "cash_session_closed";

    /// <summary>Phase 2.4C (doc 24): an order saved as a whole (service and lines), possibly sending a new round.</summary>
    public const string SaveOrder = "save_order";

    /// <summary>Phase 2.4C: an order moved to another (free) table.</summary>
    public const string TransferOrder = "transfer_order";

    /// <summary>Phase 2.4C: an order that received another order's lines and covers (the merge operation).</summary>
    public const string MergeOrder = "merge_order";

    /// <summary>Phase 2.4C: the order that was merged into another one (same operation; no operation of its own).</summary>
    public const string OrderMerged = "order_merged";

    /// <summary>Phase 2.4C: the bill was requested (or the request withdrawn).</summary>
    public const string RequestBill = "request_bill";

    /// <summary>Phase 2.4C: an order released before anything was sent or paid.</summary>
    public const string DiscardOrder = "discard_order";

    /// <summary>Phase 2.4C: the branch floor plan was saved (carries <see cref="SyncEvent.Floor"/>).</summary>
    public const string FloorPublished = "floor_published";

    /// <summary>Phase 2.4G (doc 28): stock movements and the resulting product states (carries <see cref="SyncEvent.Stock"/>).</summary>
    public const string StockChanged = "stock_changed";

    /// <summary>Phase 2.4H (doc 29): the branch's tills and waiter devices (carries <see cref="SyncEvent.Terminals"/>), when the list changes.</summary>
    public const string TerminalsPublished = "terminals_published";

    public static readonly IReadOnlySet<string> OrderEvents = new HashSet<string>(StringComparer.Ordinal)
    {
        CreateOrder, AddItem, SetQuantity, Submit, OrderImported, CancelOrder, RecordPayment, SetDiscount, Refund,
        SaveOrder, TransferOrder, MergeOrder, OrderMerged, RequestBill, DiscardOrder,
    };

    /// <summary>Events carrying a <see cref="SyncEvent.CashSession"/> snapshot.</summary>
    public static readonly IReadOnlySet<string> CashEvents = new HashSet<string>(StringComparer.Ordinal)
    {
        CashSessionOpened, CashMovement, CashCount, CashSessionClosed,
    };

    public static bool IsKnown(string type) => OrderEvents.Contains(type) || CashEvents.Contains(type) || type == CatalogPublished || type == FloorPublished || type == StockChanged || type == TerminalsPublished;
}

public static class SyncOrderStatus
{
    public const string Open = "open";
    public const string Submitted = "submitted";

    /// <summary>Phase 2.2C: cancelled (from open or submitted); final.</summary>
    public const string Cancelled = "cancelled";

    /// <summary>Phase 2.4A: settled by payments (closed; refunds may follow, then possibly a cancellation).</summary>
    public const string Paid = "paid";

    /// <summary>Phase 2.4C: merged into another order (final).</summary>
    public const string Merged = "merged";

    /// <summary>Phase 2.4C: released before anything was sent or paid (final).</summary>
    public const string Discarded = "discarded";
}

/// <summary>A branch staff member acting at a till (Phase 2.2C): id and display name at the time of the operation.</summary>
public sealed record SyncOperator(string Id, string Name);

/// <summary><see cref="SentQuantity"/> (Phase 2.4C): units sent to preparation; null (omitted) when 0, so older events hash as before and older gateways stay accepted.</summary>
public sealed record SyncOrderLine(string ProductId, string Name, long UnitPriceMinor, int Quantity, long LineTotalMinor, string? StationId,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] int? SentQuantity = null);

/// <summary>
/// Full state of an order after the operation (state transfer: the cloud never recomputes branch state). The Phase 2.2C
/// attribution and cancellation members are omitted from the JSON when null, so events written before 2.2C serialize (and
/// hash) exactly as before.
/// </summary>
public sealed record SyncOrder(
    string Id,
    int Number,
    string? Label,
    string Status,
    long Version,
    string Currency,
    IReadOnlyList<SyncOrderLine> Lines,
    int ItemCount,
    long TotalMinor,
    string CreatedByName,
    string UpdatedByName,
    string? SubmittedByName,
    string CreatedAt,
    string UpdatedAt,
    string? SubmittedAt,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] SyncOperator? CreatedByOperator = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] SyncOperator? SubmittedByOperator = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? CancelledAt = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] SyncOperator? CancelledByOperator = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? CancelReason = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] SyncOperator? CancelApprovedBy = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] SyncDiscount? Discount = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] IReadOnlyList<SyncPayment>? Payments = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] IReadOnlyList<SyncRefund>? Refunds = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? PaidAt = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] long? SplitBaseMinor = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] SyncOrderService? Service = null); // Phase 2.4C

/// <summary>
/// Phase 2.4C (doc 24): how and where the order is served, and its table lifecycle. The table is recorded by id and by its
/// number and room at the time (history keeps them even if the plan changes later).
/// </summary>
public sealed record SyncOrderService(
    string Mode,
    string? TableId,
    int? TableNumber,
    string? SpaceName,
    int? Covers,
    string? CustomerName,
    string? BillRequestedAt,
    string? MergedIntoId,
    string? MergedAt,
    string? DiscardedAt,
    int Rounds);

/// <summary>Phase 2.4C: the branch floor plan (rooms and tables) at a revision.</summary>
public sealed record SyncFloor(long Revision, IReadOnlyList<SyncFloorSpace> Spaces, IReadOnlyList<SyncFloorTable> Tables);

public sealed record SyncFloorSpace(string Id, string Name);

public sealed record SyncFloorTable(string Id, int Number, string SpaceId, string Shape, int X, int Y, int W, int H, int Capacity);

/// <summary>Phase 2.4A: the order discount. Pct: <see cref="Value"/> in thousandths of a percent; amount: minor units.</summary>
public sealed record SyncDiscount(string Kind, long Value, long AmountMinor, string Reason, SyncOperator? Operator, SyncOperator? ApprovedBy, string At);

/// <summary>Phase 2.4A: an immutable payment as recorded by the branch (state transfer: the cloud stores it as is).</summary>
public sealed record SyncPayment(
    string Id,
    int Seq,
    string Method,
    long AmountMinor,
    long TenderedMinor,
    long ChangeMinor,
    string? Allocation,
    int? PartIndex,
    int? PartCount,
    string? Label,
    SyncOperator? Operator,
    string TerminalId,
    string At,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] IReadOnlyList<SyncPaymentItem>? Items = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? CashSessionId = null); // Phase 2.4B

/// <summary>Units of an order line settled by an "items" payment.</summary>
public sealed record SyncPaymentItem(string ProductId, int Units);

/// <summary>Phase 2.4A: an immutable refund.</summary>
public sealed record SyncRefund(string Id, int Seq, string Method, long AmountMinor, string Reason, SyncOperator? Operator, SyncOperator? ApprovedBy, string TerminalId, string At,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? CashSessionId = null); // Phase 2.4B

/// <summary>Phase 2.4B: Tunisian notes and coins counted in a drawer, in millimes (key = the till's denomination id).</summary>
public static class SyncCashDenominations
{
    public const int MaxPieces = 9_999;

    public static readonly IReadOnlyDictionary<string, long> Values = new Dictionary<string, long>(StringComparer.Ordinal)
    {
        ["b50"] = 50_000, ["b20"] = 20_000, ["b10"] = 10_000, ["b5"] = 5_000,
        ["p5"] = 5_000, ["p2"] = 2_000, ["p1"] = 1_000, ["p500"] = 500, ["p200"] = 200, ["p100"] = 100, ["p50"] = 50, ["p20"] = 20, ["p10"] = 10,
    };
}

public static class SyncCashStatus
{
    public const string Open = "open";
    public const string Closed = "closed";
}

/// <summary>
/// Phase 2.4B (doc 23): full state of a terminal's cash session after the operation (state transfer). Movements and counts
/// are append-only; once closed the session is final. <see cref="Report"/> holds the figures computed by the gateway when
/// the session closed (the cloud stores them as is).
/// </summary>
public sealed record SyncCashSession(
    string Id,
    int Number,
    string Status,
    long Version,
    string TerminalId,
    long FloatMinor,
    string? OpenNote,
    string OpenedAt,
    SyncOperator? OpenedBy,
    IReadOnlyList<SyncCashMovement> Movements,
    IReadOnlyList<SyncCashCount> Counts,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? ClosedAt = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] SyncOperator? ClosedBy = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] long? ExpectedMinor = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] long? CountedMinor = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? DiffReason = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] SyncOperator? ApprovedBy = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] SyncCashReport? Report = null);

/// <summary>An immutable cash deposit (in) or withdrawal (out).</summary>
public sealed record SyncCashMovement(string Id, int Seq, string Kind, long AmountMinor, string Reason, string? Note, SyncOperator? Operator,
    SyncOperator? ApprovedBy, string TerminalId, string At);

/// <summary>An immutable blind count: counted amount and the expected amount it was compared with.</summary>
public sealed record SyncCashCount(string Id, int Seq, string Mode, IReadOnlyDictionary<string, int>? Counts, long CountedMinor, long ExpectedMinor,
    SyncOperator? Operator, string TerminalId, string At);

/// <summary>Figures of a closed session (Z report), in minor units.</summary>
public sealed record SyncCashReport(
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

public sealed record SyncProduct(string Id, string Name, string Category, long PriceMinor, string Currency, string? StationId, bool IsActive);

public sealed record SyncEvent(
    long Sequence,
    string EventId,
    string Type,
    int SchemaVersion,
    string OccurredAt,
    string? TerminalId,
    SyncOrder? Order,
    IReadOnlyList<string>? PrintStations,
    IReadOnlyList<SyncProduct>? Catalog,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] SyncOperator? Operator = null, // Phase 2.2C: who performed it
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] SyncCashSession? CashSession = null, // Phase 2.4B
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] SyncFloor? Floor = null, // Phase 2.4C
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] SyncStock? Stock = null, // Phase 2.4G
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] IReadOnlyList<SyncTerminal>? Terminals = null); // Phase 2.4H

public sealed record SyncBatch(IReadOnlyList<SyncEvent> Events);

public static class SyncOutcomeStatus
{
    public const string Accepted = "accepted";
    public const string Duplicate = "duplicate";
}

public sealed record SyncEventOutcome(long Sequence, string EventId, string Status);

/// <summary>Why the cloud stopped processing a batch at <see cref="Sequence"/>. Nothing after it was accepted.</summary>
public sealed record SyncRejection(long Sequence, string Code, string Message, long? ExpectedSequence);

/// <summary>
/// <see cref="LastAcceptedSequence"/> is the highest contiguous sequence durably committed in the cloud for
/// this branch (it can only be acknowledged after the PostgreSQL commit).
/// </summary>
public sealed record SyncBatchResult(long LastAcceptedSequence, IReadOnlyList<SyncEventOutcome> Outcomes, SyncRejection? Rejected);

public static class SyncRejectionCodes
{
    /// <summary>The batch does not start right after the cloud's last accepted sequence; resend from <c>ExpectedSequence</c>.</summary>
    public const string SequenceGap = "sequence_gap";

    /// <summary>The cloud already holds a DIFFERENT event at this sequence or with this id: needs operator reconciliation.</summary>
    public const string SequenceConflict = "sequence_conflict";

    /// <summary>The event is invalid (schema, values). Not skipped: synchronization stops here until resolved.</summary>
    public const string EventRejected = "event_rejected";

    /// <summary>
    /// The branch (or its business) is archived and this event occurred after the archive: it stays in the gateway's
    /// outbox (never discarded) and is accepted once the branch is restored. Events that occurred before the archive
    /// are still accepted (reconciliation of offline sales).
    /// </summary>
    public const string BranchArchived = "branch_archived";
}

public sealed record RegisterGatewayRequest(string Code, string BranchId, string PublicKey, string Signature);

public sealed record RegisterGatewayResponse(
    string GatewayId,
    string OrganizationId,
    string OrganizationName,
    string BusinessId,
    string BusinessName,
    string BranchId,
    string BranchName,
    // Phase 2.5, reserved: never sent (null is omitted) — pre-2.5 gateways reject unknown members. Keys come from /v1/sync/license.
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] IReadOnlyList<LicenseKey>? LicenseKeys = null);

public sealed record CloudError(string Code, string Message);

/// <summary>Authenticated gateway errors that the gateway acts on (not only displays).</summary>
public static class CloudErrorCodes
{
    /// <summary>The credential was revoked (e.g. replaced by another gateway): the gateway must stop serving writes.</summary>
    public const string GatewayRevoked = "gateway_revoked";

    /// <summary>The branch already has an active gateway; issue a code with --replace to replace it explicitly.</summary>
    public const string GatewayAlreadyActive = "gateway_already_active";
}

// --- Recovery (Phase 1.5): a gateway reads back ITS OWN branch's confirmed events ---

/// <summary>The cloud checkpoint for the authenticated gateway's branch.</summary>
public sealed record SyncCloudState(long LastSequence);

/// <summary>Confirmed events after a sequence, in order (GET /v1/sync/events?after=N&amp;limit=M).</summary>
public sealed record SyncEventPage(long LastSequence, IReadOnlyList<SyncEvent> Events);

// --- Reporting (read-only) ---

public sealed record BranchReport(
    string Id,
    string Name,
    string BusinessId,
    int OrderCount,
    int SubmittedCount,
    long SubmittedTotalMinor,
    long LastSequence,
    string? LastSyncAt);

public sealed record BusinessReport(string Id, string Name, string OrganizationId, IReadOnlyList<BranchReport> Branches);

public sealed record OrganizationReport(string Id, string Name, IReadOnlyList<BusinessReport> Businesses);

public sealed record ReportOrder(string BranchId, long LastSequence, SyncOrder Order);

/// <summary>Phase 2.4B: a branch cash session as last synchronized.</summary>
public sealed record ReportCashSession(string BranchId, long LastSequence, SyncCashSession Session);

public sealed record ReportCatalog(string BranchId, long LastSequence, IReadOnlyList<SyncProduct> Products);

/// <summary>
/// Phase 2.4H: a till or waiter device registered on the branch gateway. <see cref="LastSeenAt"/> is rounded down to 10
/// minutes so the list is republished at most every 10 minutes per active device.
/// </summary>
public sealed record SyncTerminal(string Id, string Name, string Kind, string Status, string EnrolledAt, string? RevokedAt, string? LastSeenAt);
