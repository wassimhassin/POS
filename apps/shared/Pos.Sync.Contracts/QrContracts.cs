namespace Pos.Sync;

// --- Phase 2.4F (doc 27): customer QR ordering. Customers order on the cloud (public HTTPS); the branch gateway pulls the
// submissions over its signed, outbound-only channel (GET /v1/sync/qr, long poll), decides them (staff approval or automatic)
// and reports each decision and the preparation progress back (POST /v1/sync/qr). The gateway stays the only writer of
// orders; the cloud never shows a submission as accepted before the gateway reported it. ---

public static class QrProtocol
{
    /// <summary>Staff approve every submission (the pilot default).</summary>
    public const string ModeApproval = "approval";

    /// <summary>The gateway applies a valid submission at once (same checks), attributed to "Commande QR client".</summary>
    public const string ModeAuto = "auto";

    public const int MaxLines = 30;
    public const int MaxQuantity = 20;
    public const int MaxNoteLength = 80;
    public const int MaxCustomerNameLength = 40;
    public const int MaxReasonLength = 120;
    public const int MaxInboxBatch = 50;
    public const int MaxUpdates = 200;
    public const int MaxTables = 500;

    /// <summary>The longest a gateway's inbox request is held open waiting for a submission (seconds).</summary>
    public const int MaxWaitSeconds = 25;

    /// <summary>
    /// A branch accepts submissions only while its gateway polled within this window: past it, the cloud cannot confirm the
    /// restaurant will receive the order, so new submissions are refused ("commande momentanément indisponible").
    /// </summary>
    public static readonly TimeSpan PresenceWindow = TimeSpan.FromSeconds(45);

    // Statuses reported by the gateway (the cloud adds "sent" before delivery and "expired" when never delivered).
    public const string Received = "received";
    public const string Accepted = "accepted";
    public const string Rejected = "rejected";
    public const string Preparing = "preparing";
    public const string Ready = "ready";
    public const string Served = "served";
    public const string Cancelled = "cancelled";

    public static readonly IReadOnlySet<string> GatewayStatuses = new HashSet<string>(StringComparer.Ordinal)
    {
        Received, Accepted, Rejected, Preparing, Ready, Served, Cancelled,
    };

    /// <summary>Statuses after which nothing changes for the customer.</summary>
    public static bool IsFinal(string status) => status is Rejected or Served or Cancelled;

    public static bool IsMode(string? mode) => mode is ModeApproval or ModeAuto;

    /// <summary>A note or customer name: trimmed, bounded, no control characters; empty becomes null.</summary>
    public static string? Clean(string? text, int max)
    {
        var value = text?.Trim();
        if (string.IsNullOrEmpty(value))
        {
            return null;
        }

        return value.Length <= max && !value.Any(char.IsControl) ? value : throw new ArgumentException("texte invalide", nameof(text));
    }
}

/// <summary>A line as priced by the cloud from the business catalog when the customer submitted (the gateway re-checks).</summary>
public sealed record QrLine(string ProductId, string Name, long UnitPriceMinor, int Quantity, string? Note);

/// <summary>One customer submission delivered to the gateway, in <see cref="Seq"/> order (the branch's inbox cursor).</summary>
public sealed record QrSubmission(
    string Id,
    long Seq,
    string TableId,
    int? TableNumber,
    string? CustomerName,
    IReadOnlyList<QrLine> Lines,
    long TotalMinor,
    string Currency,
    string SubmittedAt);

/// <summary>
/// Answer to GET /v1/sync/qr?after=N&amp;wait=S: the branch settings and the submissions after the gateway's cursor. Every
/// poll also records the gateway's presence; submissions up to <c>after</c> are confirmed as received by the gateway.
/// </summary>
public sealed record QrInbox(bool Enabled, string Mode, long Cursor, IReadOnlyList<QrSubmission> Submissions);

/// <summary>
/// A submission's state on the gateway. <see cref="Version"/> increases with every change; the cloud ignores an update
/// older than the one it holds (updates may be repeated or arrive out of order).
/// </summary>
public sealed record QrStatusUpdate(string SubmissionId, string Status, long Version, string? Reason, string? OrderId, int? OrderNumber);

/// <summary>The active order of a table (null: free). Customer sessions end when their table's order closes or changes.</summary>
public sealed record QrTableState(string TableId, string? OrderId);

/// <summary>POST /v1/sync/qr: decisions and progress since the last report, and the current table occupancy.</summary>
public sealed record QrReport(IReadOnlyList<QrStatusUpdate> Updates, IReadOnlyList<QrTableState> Tables);

/// <summary>How many updates were newer than what the cloud held; sessions ended by the table states.</summary>
public sealed record QrReportResult(int Applied, int SessionsEnded);
