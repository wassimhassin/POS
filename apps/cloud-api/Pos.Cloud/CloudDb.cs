using System.Text;
using Microsoft.AspNetCore.Identity.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Design;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using Pos.Cloud.Identity;

namespace Pos.Cloud;

// Ownership: Organization → Business → Branch. Every branch-owned row carries all three ids and has a
// composite foreign key to branches (organization_id, business_id, id), so a row can never claim a branch
// of another business or organization, even through an application bug.

public sealed class Organization
{
    public Guid Id { get; set; }
    public string Name { get; set; } = "";
    public DateTimeOffset CreatedAt { get; set; }

    /// <summary>Optimistic concurrency for management updates (expectedVersion); starts at 1.</summary>
    public int Version { get; set; } = 1;

    public DateTimeOffset? UpdatedAt { get; set; }
}

public sealed class Business
{
    public Guid OrganizationId { get; set; }
    public Guid Id { get; set; }

    /// <summary>
    /// The business's currency (ISO 4217, doc 18): catalog prices are in its minor units. Null until configured.
    /// The database refuses to change it while a catalog product references it (composite foreign key).
    /// </summary>
    public string? Currency { get; set; }

    /// <summary>
    /// Catalog revision (doc 19): incremented by database triggers on every change of the business catalog or currency,
    /// in the same transaction. Gateways pull a snapshot only when it is newer than theirs.
    /// </summary>
    public long CatalogRevision { get; set; }

    /// <summary>Staff revision (doc 20): incremented by database triggers on every change of the business's staff or assignments.</summary>
    public long StaffRevision { get; set; }

    /// <summary>
    /// Per-business key of the staff PIN verifiers (HMAC-SHA256), sealed with the application data keys (AES-256-GCM, bound to
    /// the business id; <see cref="StaffPinKeyId"/> names the data key). Created with the first staff member; sent to the
    /// business's gateways so they verify PINs offline.
    /// </summary>
    public byte[]? StaffPinKey { get; set; }

    public string? StaffPinKeyId { get; set; }

    public string Name { get; set; } = "";
    public DateTimeOffset CreatedAt { get; set; }

    /// <summary>Optimistic concurrency for management updates (expectedVersion); starts at 1.</summary>
    public int Version { get; set; } = 1;

    public DateTimeOffset? UpdatedAt { get; set; }
    /// <summary>Archived (doc 17): history kept, no new provisioning or operations; null = active.</summary>
    public DateTimeOffset? ArchivedAt { get; set; }
}

public sealed class Branch
{
    public Guid OrganizationId { get; set; }
    public Guid BusinessId { get; set; }
    public Guid Id { get; set; }
    public string Name { get; set; } = "";
    public DateTimeOffset CreatedAt { get; set; }

    /// <summary>Optimistic concurrency for management updates (expectedVersion); starts at 1.</summary>
    public int Version { get; set; } = 1;

    public DateTimeOffset? UpdatedAt { get; set; }
    /// <summary>Archived (doc 17): history kept, no new provisioning or operations; null = active.</summary>
    /// <summary>Phase 2.4H: IANA time zone of the branch: its reporting days and hours are local (default Tunisia).</summary>
    public string TimeZone { get; set; } = "Africa/Tunis";

    public DateTimeOffset? ArchivedAt { get; set; }
}

/// <summary>A registered branch gateway: its ECDSA P-256 public key. No shared secret is stored.</summary>
public sealed class GatewayCredential
{
    public Guid Id { get; set; }
    public Guid OrganizationId { get; set; }
    public Guid BusinessId { get; set; }
    public Guid BranchId { get; set; }
    public byte[] PublicKey { get; set; } = [];
    public string PublicKeySha256 { get; set; } = "";
    public DateTimeOffset RegisteredAt { get; set; }
    public DateTimeOffset? RevokedAt { get; set; }
    public DateTimeOffset? LastSeenAt { get; set; }
}

/// <summary>One-time gateway provisioning code (only its SHA-256 is stored), bound to one branch.</summary>
public sealed class ProvisioningCode
{
    public string CodeHash { get; set; } = "";
    public Guid OrganizationId { get; set; }
    public Guid BusinessId { get; set; }
    public Guid BranchId { get; set; }
    public DateTimeOffset CreatedAt { get; set; }
    public DateTimeOffset ExpiresAt { get; set; }
    public DateTimeOffset? UsedAt { get; set; }
    public Guid? UsedByGatewayId { get; set; }

    /// <summary>Issued with --replace: registering revokes the branch's currently active gateway (explicit replacement).</summary>
    public bool ReplacesActive { get; set; }
}

/// <summary>Per-branch sync checkpoint: highest contiguous accepted sequence. Row-locked while a batch is processed.</summary>
public sealed class BranchSyncState
{
    public Guid OrganizationId { get; set; }
    public Guid BusinessId { get; set; }
    public Guid BranchId { get; set; }
    public long LastSequence { get; set; }
    public DateTimeOffset? LastEventAt { get; set; }
    public DateTimeOffset? LastSyncAt { get; set; }

    /// <summary>
    /// First sequence the cloud refused because the branch is archived (events that occurred after the archive),
    /// held in the gateway's outbox until the branch is restored; null when nothing is held (doc 17).
    /// </summary>
    public long? HeldSequence { get; set; }

    public DateTimeOffset? HeldSince { get; set; }
}

/// <summary>Accepted branch event (append-only). Unique per (branch, sequence) and per (branch, event id).</summary>
public sealed class SyncEventRecord
{
    public Guid OrganizationId { get; set; }
    public Guid BusinessId { get; set; }
    public Guid BranchId { get; set; }
    public long Sequence { get; set; }
    public Guid EventId { get; set; }
    public string Type { get; set; } = "";
    public int SchemaVersion { get; set; }
    public string EventHash { get; set; } = "";
    public string Payload { get; set; } = "";
    public Guid GatewayId { get; set; }
    public DateTimeOffset OccurredAt { get; set; }
    public DateTimeOffset ReceivedAt { get; set; }
}

/// <summary>Projection of the branch's authoritative order state (written only from accepted events).</summary>
public sealed class BranchOrder
{
    public Guid OrganizationId { get; set; }
    public Guid BusinessId { get; set; }
    public Guid BranchId { get; set; }
    public Guid Id { get; set; }
    public int Number { get; set; }
    public string? Label { get; set; }
    public string Status { get; set; } = "";
    public long Version { get; set; }
    public string Currency { get; set; } = "";
    public int ItemCount { get; set; }
    public long TotalMinor { get; set; }
    public string CreatedByName { get; set; } = "";
    public string UpdatedByName { get; set; } = "";
    public string? SubmittedByName { get; set; }
    public DateTimeOffset CreatedAt { get; set; }
    public DateTimeOffset UpdatedAt { get; set; }
    public DateTimeOffset? SubmittedAt { get; set; }

    // Phase 2.2C (doc 20): staff attribution (ids and names as recorded by the branch) and cancellation.
    public string? CreatedByOperatorId { get; set; }
    public string? CreatedByOperatorName { get; set; }
    public string? SubmittedByOperatorId { get; set; }
    public string? SubmittedByOperatorName { get; set; }
    public DateTimeOffset? CancelledAt { get; set; }
    public string? CancelledByOperatorId { get; set; }
    public string? CancelledByOperatorName { get; set; }
    public string? CancelReason { get; set; }
    public string? CancelApprovedById { get; set; }
    public string? CancelApprovedByName { get; set; }

    // Phase 2.4A (doc 22): settlement as recorded by the branch (state transfer). Payments and refunds are append-only.
    public string? DiscountKind { get; set; }
    public long? DiscountValue { get; set; }
    public long DiscountMinor { get; set; }
    public string? DiscountReason { get; set; }
    public string? DiscountByOperatorId { get; set; }
    public string? DiscountByOperatorName { get; set; }
    public string? DiscountApprovedById { get; set; }
    public string? DiscountApprovedByName { get; set; }
    public DateTimeOffset? DiscountAt { get; set; }
    public long NetMinor { get; set; }
    public long PaidMinor { get; set; }
    public long RefundedMinor { get; set; }
    public DateTimeOffset? PaidAt { get; set; }
    public long? SplitBaseMinor { get; set; }

    // Phase 2.4C (doc 24): service and table lifecycle (the table number and room as they were at the time).
    public string Mode { get; set; } = "counter";
    public string? TableId { get; set; }
    public int? TableNumber { get; set; }
    public string? SpaceName { get; set; }
    public int? Covers { get; set; }
    public string? CustomerName { get; set; }
    public DateTimeOffset? BillRequestedAt { get; set; }
    public Guid? MergedIntoId { get; set; }
    public DateTimeOffset? MergedAt { get; set; }
    public DateTimeOffset? DiscardedAt { get; set; }
    public int Rounds { get; set; }

    public long LastSequence { get; set; }
    public List<BranchOrderLine> Lines { get; set; } = [];
    public List<BranchOrderPayment> Payments { get; set; } = [];
    public List<BranchOrderRefund> Refunds { get; set; } = [];
}

/// <summary>Phase 2.4A: an immutable payment of a branch order (never updated or deleted, enforced by a trigger).</summary>
public sealed class BranchOrderPayment
{
    public Guid BranchId { get; set; }
    public Guid OrderId { get; set; }
    public Guid Id { get; set; }
    public int Seq { get; set; }
    public string Method { get; set; } = "";
    public long AmountMinor { get; set; }
    public long TenderedMinor { get; set; }
    public long ChangeMinor { get; set; }
    public string? Allocation { get; set; }
    public int? PartIndex { get; set; }
    public int? PartCount { get; set; }
    public string? Items { get; set; }
    public string? Label { get; set; }
    public string? OperatorId { get; set; }
    public string? OperatorName { get; set; }
    public Guid TerminalId { get; set; }
    public DateTimeOffset At { get; set; }
    public long Sequence { get; set; }

    /// <summary>Phase 2.4B: the cash session of the till that took the payment (null before 2.4B).</summary>
    public Guid? CashSessionId { get; set; }
}

/// <summary>Phase 2.4A: an immutable refund of a branch order, with its reason.</summary>
public sealed class BranchOrderRefund
{
    public Guid BranchId { get; set; }
    public Guid OrderId { get; set; }
    public Guid Id { get; set; }
    public int Seq { get; set; }
    public string Method { get; set; } = "";
    public long AmountMinor { get; set; }
    public string Reason { get; set; } = "";
    public string? OperatorId { get; set; }
    public string? OperatorName { get; set; }
    public string? ApprovedById { get; set; }
    public string? ApprovedByName { get; set; }
    public Guid TerminalId { get; set; }
    public DateTimeOffset At { get; set; }
    public long Sequence { get; set; }

    /// <summary>Phase 2.4B: the cash session of the till that paid the refund out (null before 2.4B).</summary>
    public Guid? CashSessionId { get; set; }
}

public sealed class BranchOrderLine
{
    public Guid BranchId { get; set; }
    public Guid OrderId { get; set; }
    public string ProductId { get; set; } = "";
    public int LineNo { get; set; }
    public string Name { get; set; } = "";
    public long UnitPriceMinor { get; set; }
    public int Quantity { get; set; }
    public long LineTotalMinor { get; set; }
    public string? StationId { get; set; }
    public int SentQuantity { get; set; } // Phase 2.4C: units sent to preparation
}

/// <summary>Phase 2.4C (doc 24): the branch floor plan, latest revision (rooms and tables as JSON, as the branch saved it).</summary>
public sealed class BranchFloor
{
    public Guid OrganizationId { get; set; }
    public Guid BusinessId { get; set; }
    public Guid BranchId { get; set; }
    public long Revision { get; set; }
    public string Layout { get; set; } = "";
    public int TableCount { get; set; }
    public DateTimeOffset UpdatedAt { get; set; }
    public long LastSequence { get; set; }
}

/// <summary>
/// A branch staff member of a business (doc 20): NOT a cloud account. Authenticates only at a branch gateway with a PIN,
/// of which only the keyed verifier is stored. Deactivated members keep their row (attribution of past sales).
/// </summary>
public sealed class StaffMember
{
    public Guid OrganizationId { get; set; }
    public Guid BusinessId { get; set; }
    public Guid Id { get; set; }
    public string DisplayName { get; set; } = "";
    public string Role { get; set; } = "";
    public string[] Permissions { get; set; } = [];
    public string? PinVerifier { get; set; }
    public DateTimeOffset? PinSetAt { get; set; }
    public int Version { get; set; } = 1;
    public DateTimeOffset CreatedAt { get; set; }
    public DateTimeOffset? UpdatedAt { get; set; }
    public DateTimeOffset? DeactivatedAt { get; set; }
}

/// <summary>A staff member may work in a branch of their business (the gateway of that branch receives them).</summary>
public sealed class StaffBranchAssignment
{
    public Guid OrganizationId { get; set; }
    public Guid BusinessId { get; set; }
    public Guid StaffId { get; set; }
    public Guid BranchId { get; set; }
}

/// <summary>A category of a business's catalog (doc 18). Archived categories keep their name reserved.</summary>
public sealed class CatalogCategory
{
    public Guid OrganizationId { get; set; }
    public Guid BusinessId { get; set; }
    public Guid Id { get; set; }
    public string Name { get; set; } = "";
    public int SortOrder { get; set; }
    public int Version { get; set; } = 1;
    public DateTimeOffset CreatedAt { get; set; }
    public DateTimeOffset? UpdatedAt { get; set; }
    public DateTimeOffset? ArchivedAt { get; set; }
}

/// <summary>
/// A product of a business's catalog (doc 18): price in minor units of the business currency, preparation destination.
/// Sales keep their own prices: editing a product never changes recorded orders.
/// </summary>
public sealed class CatalogProduct
{
    public Guid OrganizationId { get; set; }
    public Guid BusinessId { get; set; }
    public Guid Id { get; set; }
    public Guid CategoryId { get; set; }
    public string Name { get; set; } = "";
    public string? Description { get; set; }
    public string? Sku { get; set; }
    public long PriceMinor { get; set; }
    public string Currency { get; set; } = "";
    public string Destination { get; set; } = "";
    public int SortOrder { get; set; }
    public int Version { get; set; } = 1;
    public DateTimeOffset CreatedAt { get; set; }
    public DateTimeOffset? UpdatedAt { get; set; }
    public DateTimeOffset? ArchivedAt { get; set; }

    /// <summary>Phase 2.4F: the dashboard's "En vente" switch (false: shown "Épuisé" on tills, refused by QR ordering).</summary>
    public bool IsAvailable { get; set; } = true;

    /// <summary>Phase 2.4F: offered on the customer QR menu (opt-in per product).</summary>
    public bool QrEnabled { get; set; }
}

/// <summary>
/// Phase 2.4F (doc 27): a branch's customer QR ordering. <see cref="Mode"/> is approval (staff accept each submission) or
/// auto; <see cref="InboxSeq"/> numbers its submissions (the gateway's cursor); <see cref="GatewaySeenAt"/> is the last poll of
/// its gateway: submissions are refused when it is older than <see cref="Pos.Sync.QrProtocol.PresenceWindow"/>.
/// </summary>
public sealed class BranchQrSettings
{
    public Guid OrganizationId { get; set; }
    public Guid BusinessId { get; set; }
    public Guid BranchId { get; set; }
    public bool Enabled { get; set; }
    public string Mode { get; set; } = Pos.Sync.QrProtocol.ModeApproval;
    public int Version { get; set; } = 1;
    public DateTimeOffset UpdatedAt { get; set; }
    public long InboxSeq { get; set; }
    public long DeliveredSeq { get; set; }
    public DateTimeOffset? GatewaySeenAt { get; set; }

    /// <summary>The active order of each table as last reported by the gateway (JSON object: table id → order id).</summary>
    public string TableOrders { get; set; } = "{}";
}

/// <summary>
/// The QR code of a table: a random code (only its SHA-256 is searched; the code itself is sealed with the data keys so
/// the owner can print it again). One active code per table; rotating revokes the previous one at once.
/// </summary>
public sealed class QrTableCode
{
    public Guid OrganizationId { get; set; }
    public Guid BusinessId { get; set; }
    public Guid BranchId { get; set; }
    public Guid Id { get; set; }
    public string TableId { get; set; } = "";
    public string CodeHash { get; set; } = "";
    public byte[] SealedCode { get; set; } = [];
    public DateTimeOffset CreatedAt { get; set; }
    public DateTimeOffset? RevokedAt { get; set; }
}

/// <summary>
/// A customer's ordering session at a table (no account): a random token in an HttpOnly cookie, only its hash stored. At
/// most two hours; ended when its table's order closes or the table is given to another order, or its code is revoked.
/// </summary>
public sealed class QrSession
{
    public Guid OrganizationId { get; set; }
    public Guid BusinessId { get; set; }
    public Guid BranchId { get; set; }
    public Guid Id { get; set; }
    public Guid TableCodeId { get; set; }
    public string TableId { get; set; } = "";
    public string TokenHash { get; set; } = "";
    public string? OrderId { get; set; }
    public DateTimeOffset CreatedAt { get; set; }
    public DateTimeOffset ExpiresAt { get; set; }
    public DateTimeOffset? EndedAt { get; set; }
    public string? EndedReason { get; set; }
}

/// <summary>
/// One customer submission, priced by the cloud from the business catalog. Delivered to the gateway in <see cref="Seq"/>
/// order; its status changes only by the gateway's reports (never shown accepted before), or expires undelivered.
/// </summary>
public sealed class QrSubmissionRecord
{
    public Guid OrganizationId { get; set; }
    public Guid BusinessId { get; set; }
    public Guid BranchId { get; set; }
    public Guid Id { get; set; }
    public Guid SessionId { get; set; }
    public Guid OperationId { get; set; }
    public string RequestHash { get; set; } = "";
    public long Seq { get; set; }
    public string TableId { get; set; } = "";
    public int? TableNumber { get; set; }
    public string? CustomerName { get; set; }
    public string Lines { get; set; } = "[]";
    public long TotalMinor { get; set; }
    public string Currency { get; set; } = "";
    public string Status { get; set; } = QrSubmissionStatus.Sent;
    public long GatewayVersion { get; set; }
    public string? Reason { get; set; }
    public string? OrderId { get; set; }
    public int? OrderNumber { get; set; }
    public DateTimeOffset CreatedAt { get; set; }
    public DateTimeOffset UpdatedAt { get; set; }
    public DateTimeOffset? DeliveredAt { get; set; }
}

/// <summary>Phase 2.4H (doc 29): a till or waiter device of a branch, as last published by its gateway.</summary>
public sealed class BranchTerminal
{
    public Guid OrganizationId { get; set; }
    public Guid BusinessId { get; set; }
    public Guid BranchId { get; set; }
    public Guid Id { get; set; }
    public string Name { get; set; } = "";
    public string Kind { get; set; } = "till";
    public string Status { get; set; } = "active";
    public DateTimeOffset EnrolledAt { get; set; }
    public DateTimeOffset? RevokedAt { get; set; }
    public DateTimeOffset? LastSeenAt { get; set; }
    public long LastSequence { get; set; }
}

/// <summary>Phase 2.4G (doc 28): a product's stock at a branch, mirrored from the gateway's last stock event.</summary>
public sealed class BranchStockItem
{
    public Guid OrganizationId { get; set; }
    public Guid BusinessId { get; set; }
    public Guid BranchId { get; set; }
    public string ProductId { get; set; } = "";
    public bool Tracked { get; set; }
    public int Quantity { get; set; }
    public int Threshold { get; set; }
    public string Unit { get; set; } = "";
    public int Reserved { get; set; }
    public DateTimeOffset UpdatedAt { get; set; }
    public long LastSequence { get; set; }
}

/// <summary>Phase 2.4G: a branch's stock policy and the sequence of the commands sent to its gateway.</summary>
public sealed class BranchStockState
{
    public Guid OrganizationId { get; set; }
    public Guid BusinessId { get; set; }
    public Guid BranchId { get; set; }
    public bool BlockOversell { get; set; } = true;
    public long CommandSeq { get; set; }
    public DateTimeOffset? ReportedAt { get; set; }

    /// <summary>The gateway's last pull of the commands: older than a few minutes, the dashboard shows the branch disconnected.</summary>
    public DateTimeOffset? PulledAt { get; set; }
}

/// <summary>Phase 2.4G: one movement of a branch's stock ledger (immutable, as recorded by the gateway).</summary>
public sealed class StockMovementRecord
{
    public Guid OrganizationId { get; set; }
    public Guid BusinessId { get; set; }
    public Guid BranchId { get; set; }
    public Guid Id { get; set; }
    public string ProductId { get; set; } = "";
    public string Kind { get; set; } = "";
    public int Delta { get; set; }
    public int Previous { get; set; }
    public int Next { get; set; }
    public string Reason { get; set; } = "";
    public string? Note { get; set; }
    public string? ByName { get; set; }
    public string? ApprovedByName { get; set; }
    public string? Reference { get; set; }
    public string? OrderId { get; set; }
    public Guid? CommandId { get; set; }
    public DateTimeOffset At { get; set; }
    public long Sequence { get; set; }
}

/// <summary>Phase 2.4G: a change requested from the dashboard, pulled and applied by the branch gateway in <see cref="Seq"/> order.</summary>
public sealed class StockCommandRecord
{
    public Guid OrganizationId { get; set; }
    public Guid BusinessId { get; set; }
    public Guid BranchId { get; set; }
    public Guid Id { get; set; }
    public long Seq { get; set; }
    public string Kind { get; set; } = "";
    public string Payload { get; set; } = "{}";
    public string Status { get; set; } = "pending";
    public string? Error { get; set; }
    public Guid CreatedBy { get; set; }
    public string CreatedByName { get; set; } = "";
    public DateTimeOffset CreatedAt { get; set; }
    public DateTimeOffset? ResolvedAt { get; set; }
}

/// <summary>Phase 2.4G: an in-app notification of an organization (stock alerts), read per user.</summary>
public sealed class NotificationRecord
{
    public Guid OrganizationId { get; set; }
    public Guid Id { get; set; }
    public Guid? BusinessId { get; set; }
    public Guid? BranchId { get; set; }
    public string Kind { get; set; } = "";
    public string? ProductId { get; set; }
    public string Title { get; set; } = "";
    public string Body { get; set; } = "";
    public DateTimeOffset CreatedAt { get; set; }
    public DateTimeOffset? EmailedAt { get; set; }
}

public sealed class NotificationRead
{
    public Guid OrganizationId { get; set; }
    public Guid NotificationId { get; set; }
    public Guid UserId { get; set; }
    public DateTimeOffset ReadAt { get; set; }
}

/// <summary>Phase 2.4G: a member's notification choices for an organization (critical stock alerts by email: opt-in).</summary>
public sealed class NotificationPreference
{
    public Guid OrganizationId { get; set; }
    public Guid UserId { get; set; }
    public bool StockEmail { get; set; }
    public DateTimeOffset UpdatedAt { get; set; }
}

/// <summary>Cloud-side statuses of a submission, before the gateway's (<see cref="Pos.Sync.QrProtocol"/>).</summary>
public static class QrSubmissionStatus
{
    /// <summary>Stored in the cloud, not yet confirmed received by the gateway.</summary>
    public const string Sent = "sent";

    /// <summary>Never delivered in time: the restaurant did not receive it (the customer is told to ask a waiter).</summary>
    public const string Expired = "expired";
}

/// <summary>Branch catalog as published by its gateway (one-way, reporting only; no cloud → branch catalog sync).</summary>
public sealed class BranchProduct
{
    public Guid OrganizationId { get; set; }
    public Guid BusinessId { get; set; }
    public Guid BranchId { get; set; }
    public string ProductId { get; set; } = "";
    public string Name { get; set; } = "";
    public string Category { get; set; } = "";
    public long PriceMinor { get; set; }
    public string Currency { get; set; } = "";
    public string? StationId { get; set; }
    public bool IsActive { get; set; }
    public long LastSequence { get; set; }
}

/// <summary>Read-only reporting credential scoped to an organization, a business or a branch.</summary>
public sealed class ReportKey
{
    public Guid Id { get; set; }
    public Guid OrganizationId { get; set; }
    public Guid? BusinessId { get; set; }
    public Guid? BranchId { get; set; }
    public string Name { get; set; } = "";
    public string SecretSha256 { get; set; } = "";
    public DateTimeOffset CreatedAt { get; set; }
    public DateTimeOffset? RevokedAt { get; set; }
}

/// <summary>One context for the modular monolith (doc 10 §3). Identity's user tables come from <see cref="IdentityUserContext{TUser, TKey}"/>.</summary>
public sealed class CloudDb(DbContextOptions<CloudDb> options) : IdentityUserContext<CloudUser, Guid>(options)
{
    public DbSet<Organization> Organizations => Set<Organization>();
    public DbSet<Business> Businesses => Set<Business>();
    public DbSet<Branch> Branches => Set<Branch>();
    public DbSet<GatewayCredential> GatewayCredentials => Set<GatewayCredential>();
    public DbSet<ProvisioningCode> ProvisioningCodes => Set<ProvisioningCode>();
    public DbSet<BranchSyncState> BranchSyncStates => Set<BranchSyncState>();
    public DbSet<SyncEventRecord> SyncEvents => Set<SyncEventRecord>();
    public DbSet<BranchOrder> Orders => Set<BranchOrder>();
    public DbSet<BranchOrderLine> OrderLines => Set<BranchOrderLine>();
    public DbSet<BranchOrderPayment> OrderPayments => Set<BranchOrderPayment>();
    public DbSet<BranchCashSession> CashSessions => Set<BranchCashSession>();
    public DbSet<BranchCashMovement> CashMovements => Set<BranchCashMovement>();
    public DbSet<BranchCashCount> CashCounts => Set<BranchCashCount>();
    public DbSet<BranchOrderRefund> OrderRefunds => Set<BranchOrderRefund>();
    public DbSet<BranchProduct> BranchProducts => Set<BranchProduct>();
    public DbSet<BranchFloor> BranchFloors => Set<BranchFloor>();
    public DbSet<BranchQrSettings> BranchQrSettings => Set<BranchQrSettings>();
    public DbSet<QrTableCode> QrTableCodes => Set<QrTableCode>();
    public DbSet<QrSession> QrSessions => Set<QrSession>();
    public DbSet<QrSubmissionRecord> QrSubmissions => Set<QrSubmissionRecord>();
    public DbSet<BranchStockItem> BranchStockItems => Set<BranchStockItem>();
    public DbSet<BranchTerminal> BranchTerminals => Set<BranchTerminal>();

    // Phase 2.5 (doc 30): plans, subscriptions, manual billing, license signing.
    public DbSet<Billing.Plan> Plans => Set<Billing.Plan>();
    public DbSet<Billing.PlanAddon> PlanAddons => Set<Billing.PlanAddon>();
    public DbSet<Billing.LicenseSigningKey> LicenseSigningKeys => Set<Billing.LicenseSigningKey>();
    public DbSet<Billing.Subscription> Subscriptions => Set<Billing.Subscription>();
    public DbSet<Billing.SubscriptionAddon> SubscriptionAddons => Set<Billing.SubscriptionAddon>();
    public DbSet<Billing.BillingInvoice> BillingInvoices => Set<Billing.BillingInvoice>();
    public DbSet<Billing.BillingInvoiceLine> BillingInvoiceLines => Set<Billing.BillingInvoiceLine>();
    public DbSet<Billing.BillingPayment> BillingPayments => Set<Billing.BillingPayment>();
    public DbSet<Billing.SubscriptionEvent> SubscriptionEvents => Set<Billing.SubscriptionEvent>();
    public DbSet<Billing.SubscriptionRequest> SubscriptionRequests => Set<Billing.SubscriptionRequest>();
    public DbSet<Billing.TerminalRevocation> TerminalRevocations => Set<Billing.TerminalRevocation>();
    public DbSet<Billing.LicenseIssue> LicenseIssues => Set<Billing.LicenseIssue>();
    public DbSet<BranchStockState> BranchStockStates => Set<BranchStockState>();
    public DbSet<StockMovementRecord> StockMovements => Set<StockMovementRecord>();
    public DbSet<StockCommandRecord> StockCommands => Set<StockCommandRecord>();
    public DbSet<NotificationRecord> Notifications => Set<NotificationRecord>();
    public DbSet<NotificationRead> NotificationReads => Set<NotificationRead>();
    public DbSet<NotificationPreference> NotificationPreferences => Set<NotificationPreference>();
    public DbSet<CatalogCategory> CatalogCategories => Set<CatalogCategory>();
    public DbSet<CatalogProduct> CatalogProducts => Set<CatalogProduct>();
    public DbSet<ReportKey> ReportKeys => Set<ReportKey>();
    public DbSet<StaffMember> StaffMembers => Set<StaffMember>();
    public DbSet<StaffBranchAssignment> StaffBranchAssignments => Set<StaffBranchAssignment>();
    public DbSet<UserSession> UserSessions => Set<UserSession>();
    public DbSet<AuthToken> AuthTokens => Set<AuthToken>();
    public DbSet<UserMfa> UserMfa => Set<UserMfa>();
    public DbSet<RecoveryCode> RecoveryCodes => Set<RecoveryCode>();
    public DbSet<OrganizationMembership> OrganizationMemberships => Set<OrganizationMembership>();
    public DbSet<MembershipInvitation> MembershipInvitations => Set<MembershipInvitation>();
    public DbSet<AuthAuditEvent> AuthAuditEvents => Set<AuthAuditEvent>();

    protected override void OnModelCreating(ModelBuilder builder)
    {
        ArgumentNullException.ThrowIfNull(builder);
        base.OnModelCreating(builder);
        builder.Entity<Organization>(e =>
        {
            e.HasKey(x => x.Id);
            e.Property(x => x.Name).HasMaxLength(120);
        });

        builder.Entity<Business>(e =>
        {
            e.HasKey(x => x.Id);
            e.HasAlternateKey(x => new { x.OrganizationId, x.Id });
            e.Property(x => x.Name).HasMaxLength(120);
            e.HasIndex(x => new { x.OrganizationId, x.Name }).IsUnique();
            e.Property(x => x.Currency).HasMaxLength(3).IsFixedLength();
            e.Property(x => x.StaffPinKeyId).HasMaxLength(32);
            e.ToTable(t => t.HasCheckConstraint("ck_businesses_currency", "currency IS NULL OR currency ~ '^[A-Z]{3}$'"));
            e.HasOne<Organization>().WithMany().HasForeignKey(x => x.OrganizationId).OnDelete(DeleteBehavior.Restrict);
        });

        // Catalog (doc 18): every key carries the organization and the business, so a row can only reference rows of
        // the same tenant and business. Case-insensitive name/SKU uniqueness and the currency link are added in SQL by
        // the migration (expression and partial indexes, a foreign key on a nullable column).
        builder.Entity<CatalogCategory>(e =>
        {
            e.ToTable("catalog_categories", t => t.HasCheckConstraint("ck_catalog_categories_sort", "sort_order >= 0"));
            e.HasKey(x => x.Id);
            e.HasAlternateKey(x => new { x.OrganizationId, x.BusinessId, x.Id });
            e.Property(x => x.Name).HasMaxLength(120);
            e.HasOne<Business>().WithMany()
                .HasForeignKey(x => new { x.OrganizationId, x.BusinessId })
                .HasPrincipalKey(x => new { x.OrganizationId, x.Id })
                .OnDelete(DeleteBehavior.Restrict);
        });

        builder.Entity<CatalogProduct>(e =>
        {
            e.ToTable("catalog_products", t =>
            {
                t.HasCheckConstraint("ck_catalog_products_price", "price_minor >= 0 AND price_minor <= 1000000000");
                t.HasCheckConstraint("ck_catalog_products_destination", "destination IN ('cuisine', 'bar', 'comptoir')");
                t.HasCheckConstraint("ck_catalog_products_currency", "currency ~ '^[A-Z]{3}$'");
                t.HasCheckConstraint("ck_catalog_products_sort", "sort_order >= 0");
            });
            e.HasKey(x => x.Id);
            e.Property(x => x.Name).HasMaxLength(120);
            e.Property(x => x.Description).HasMaxLength(500);
            e.Property(x => x.Sku).HasMaxLength(64);
            e.Property(x => x.Currency).HasMaxLength(3).IsFixedLength();
            e.Property(x => x.Destination).HasMaxLength(16);
            e.HasIndex(x => new { x.OrganizationId, x.BusinessId, x.CategoryId });
            e.HasOne<CatalogCategory>().WithMany()
                .HasForeignKey(x => new { x.OrganizationId, x.BusinessId, x.CategoryId })
                .HasPrincipalKey(x => new { x.OrganizationId, x.BusinessId, x.Id })
                .OnDelete(DeleteBehavior.Restrict);
        });

        builder.Entity<StaffMember>(e =>
        {
            e.ToTable("staff_members", t =>
            {
                t.HasCheckConstraint("ck_staff_members_role", "role IN ('caissier', 'serveur', 'manager')");
                t.HasCheckConstraint("ck_staff_members_pin_verifier", "pin_verifier IS NULL OR pin_verifier ~ '^[0-9A-F]{64}$'");
                t.HasCheckConstraint("ck_staff_members_permissions",
                    "permissions <@ ARRAY['orders', 'orders.cancel', 'payments', 'refunds', 'discount', 'reports', 'terminals', 'stock.adjust']::text[]"); // Phase 2.4G: stock.adjust
            });
            e.HasKey(x => x.Id);
            e.HasAlternateKey(x => new { x.OrganizationId, x.BusinessId, x.Id });
            e.Property(x => x.DisplayName).HasMaxLength(80);
            e.Property(x => x.Role).HasMaxLength(16);
            e.Property(x => x.PinVerifier).HasMaxLength(64);
            // A PIN identifies its owner: unique among the business's active staff (doc 20 §3).
            e.HasIndex(x => new { x.OrganizationId, x.BusinessId, x.PinVerifier }, "ux_staff_members_pin").IsUnique()
                .HasFilter("pin_verifier IS NOT NULL AND deactivated_at IS NULL");
            e.HasOne<Business>().WithMany()
                .HasForeignKey(x => new { x.OrganizationId, x.BusinessId })
                .HasPrincipalKey(x => new { x.OrganizationId, x.Id })
                .OnDelete(DeleteBehavior.Restrict);
        });

        builder.Entity<StaffBranchAssignment>(e =>
        {
            e.ToTable("staff_branch_assignments");
            e.HasKey(x => new { x.StaffId, x.BranchId });
            e.HasIndex(x => new { x.OrganizationId, x.BusinessId, x.BranchId });
            e.HasOne<StaffMember>().WithMany()
                .HasForeignKey(x => new { x.OrganizationId, x.BusinessId, x.StaffId })
                .HasPrincipalKey(x => new { x.OrganizationId, x.BusinessId, x.Id })
                .OnDelete(DeleteBehavior.Cascade);
            e.HasOne<Branch>().WithMany()
                .HasForeignKey(x => new { x.OrganizationId, x.BusinessId, x.BranchId })
                .HasPrincipalKey(x => new { x.OrganizationId, x.BusinessId, x.Id })
                .OnDelete(DeleteBehavior.Restrict);
        });

        builder.Entity<Branch>(e =>
        {
            e.HasKey(x => x.Id);
            e.HasAlternateKey(x => new { x.OrganizationId, x.BusinessId, x.Id });
            e.Property(x => x.Name).HasMaxLength(120);
            e.HasIndex(x => new { x.BusinessId, x.Name }).IsUnique();
            e.HasOne<Business>().WithMany()
                .HasForeignKey(x => new { x.OrganizationId, x.BusinessId })
                .HasPrincipalKey(x => new { x.OrganizationId, x.Id })
                .OnDelete(DeleteBehavior.Restrict);
        });

        builder.Entity<GatewayCredential>(e =>
        {
            e.HasKey(x => x.Id);
            e.HasIndex(x => x.PublicKeySha256).IsUnique();
            e.HasIndex(x => x.BranchId);
            // At most ONE active gateway per branch, enforced by PostgreSQL (two gateways must never serve one branch).
            e.HasIndex(x => x.BranchId, "ix_gateway_credentials_one_active_per_branch").IsUnique().HasFilter("revoked_at IS NULL");
            e.Property(x => x.PublicKeySha256).HasMaxLength(64);
            BranchOwned(e);
        });

        builder.Entity<ProvisioningCode>(e =>
        {
            e.HasKey(x => x.CodeHash);
            e.Property(x => x.CodeHash).HasMaxLength(64);
            BranchOwned(e);
        });

        builder.Entity<BranchSyncState>(e =>
        {
            e.HasKey(x => x.BranchId);
            e.ToTable(t => t.HasCheckConstraint("ck_branch_sync_states_last_sequence", "last_sequence >= 0"));
            BranchOwned(e);
        });

        builder.Entity<SyncEventRecord>(e =>
        {
            e.HasKey(x => new { x.BranchId, x.Sequence });
            e.HasIndex(x => new { x.BranchId, x.EventId }).IsUnique();
            e.HasIndex(x => new { x.OrganizationId, x.BusinessId, x.BranchId, x.ReceivedAt });
            e.Property(x => x.Type).HasMaxLength(40);
            e.Property(x => x.EventHash).HasMaxLength(64);
            e.Property(x => x.Payload).HasColumnType("jsonb");
            e.ToTable(t => t.HasCheckConstraint("ck_sync_events_sequence", "sequence >= 1"));
            BranchOwned(e);
            e.HasOne<GatewayCredential>().WithMany().HasForeignKey(x => x.GatewayId).OnDelete(DeleteBehavior.Restrict);
        });

        builder.Entity<BranchOrder>(e =>
        {
            e.ToTable("orders", t =>
            {
                t.HasCheckConstraint("ck_orders_status", "status IN ('open', 'submitted', 'cancelled', 'paid', 'merged', 'discarded')");
                t.HasCheckConstraint("ck_orders_service", "mode IN ('dine_in', 'takeaway', 'counter') AND rounds >= 0"
                    + " AND (covers IS NULL OR covers BETWEEN 1 AND 99) AND (table_id IS NULL OR mode = 'dine_in')");
                t.HasCheckConstraint("ck_orders_merged", "(status = 'merged') = (merged_at IS NOT NULL AND merged_into_id IS NOT NULL)");
                t.HasCheckConstraint("ck_orders_discarded", "(status = 'discarded') = (discarded_at IS NOT NULL)");
                t.HasCheckConstraint("ck_orders_paid", "(status = 'paid') = (paid_at IS NOT NULL AND cancelled_at IS NULL)");
                t.HasCheckConstraint("ck_orders_discount", "(discount_kind IS NULL) = (discount_value IS NULL) AND discount_minor >= 0"
                    + " AND discount_minor <= total_minor AND (discount_kind IS NULL OR discount_kind IN ('pct', 'amount'))");
                t.HasCheckConstraint("ck_orders_settlement",
                    "net_minor = total_minor - discount_minor AND paid_minor >= 0 AND refunded_minor >= 0 AND refunded_minor <= paid_minor");
                t.HasCheckConstraint("ck_orders_cancelled", "(status = 'cancelled') = (cancelled_at IS NOT NULL)");
                t.HasCheckConstraint("ck_orders_version", "version >= 1");
                t.HasCheckConstraint("ck_orders_total", "total_minor >= 0");
            });
            e.HasKey(x => new { x.BranchId, x.Id });
            e.HasIndex(x => new { x.BranchId, x.Number }).IsUnique();
            e.HasIndex(x => new { x.OrganizationId, x.BusinessId, x.BranchId, x.Status });
            e.Property(x => x.Status).HasMaxLength(20);
            e.Property(x => x.Currency).HasMaxLength(3).IsFixedLength();
            e.Property(x => x.Label).HasMaxLength(60);
            e.Property(x => x.CreatedByOperatorId).HasMaxLength(36);
            e.Property(x => x.CreatedByOperatorName).HasMaxLength(80);
            e.Property(x => x.SubmittedByOperatorId).HasMaxLength(36);
            e.Property(x => x.SubmittedByOperatorName).HasMaxLength(80);
            e.Property(x => x.CancelledByOperatorId).HasMaxLength(36);
            e.Property(x => x.CancelledByOperatorName).HasMaxLength(80);
            e.Property(x => x.CancelReason).HasMaxLength(200);
            e.Property(x => x.CancelApprovedById).HasMaxLength(36);
            e.Property(x => x.CancelApprovedByName).HasMaxLength(80);
            e.Property(x => x.DiscountKind).HasMaxLength(10);
            e.Property(x => x.DiscountReason).HasMaxLength(200);
            e.Property(x => x.DiscountByOperatorId).HasMaxLength(36);
            e.Property(x => x.DiscountByOperatorName).HasMaxLength(80);
            e.Property(x => x.DiscountApprovedById).HasMaxLength(36);
            e.Property(x => x.DiscountApprovedByName).HasMaxLength(80);
            e.Property(x => x.Mode).HasMaxLength(10).HasDefaultValue("counter");
            e.Property(x => x.TableId).HasMaxLength(40);
            e.Property(x => x.SpaceName).HasMaxLength(30);
            e.Property(x => x.CustomerName).HasMaxLength(60);
            e.HasMany(x => x.Lines).WithOne()
                .HasForeignKey(x => new { x.BranchId, x.OrderId })
                .HasPrincipalKey(x => new { x.BranchId, x.Id })
                .OnDelete(DeleteBehavior.Cascade);
            e.HasMany(x => x.Payments).WithOne()
                .HasForeignKey(x => new { x.BranchId, x.OrderId })
                .HasPrincipalKey(x => new { x.BranchId, x.Id })
                .OnDelete(DeleteBehavior.Restrict);
            e.HasMany(x => x.Refunds).WithOne()
                .HasForeignKey(x => new { x.BranchId, x.OrderId })
                .HasPrincipalKey(x => new { x.BranchId, x.Id })
                .OnDelete(DeleteBehavior.Restrict);
            BranchOwned(e);
        });

        builder.Entity<BranchOrderLine>(e =>
        {
            e.ToTable("order_lines", t =>
            {
                t.HasCheckConstraint("ck_order_lines_quantity", "quantity BETWEEN 1 AND 999");
                t.HasCheckConstraint("ck_order_lines_sent", "sent_quantity BETWEEN 0 AND quantity");
            });
            e.HasKey(x => new { x.BranchId, x.OrderId, x.ProductId });
            e.Property(x => x.ProductId).HasMaxLength(64);
        });

        builder.Entity<BranchOrderPayment>(e =>
        {
            e.ToTable("order_payments", t =>
            {
                t.HasCheckConstraint("ck_order_payments_amounts", "amount_minor > 0 AND change_minor >= 0 AND tendered_minor = amount_minor + change_minor");
                t.HasCheckConstraint("ck_order_payments_method", "method IN ('cash', 'card') AND (method = 'cash' OR change_minor = 0)");
                t.HasCheckConstraint("ck_order_payments_seq", "seq >= 1");
            });
            e.HasKey(x => new { x.BranchId, x.Id });
            e.HasIndex(x => new { x.BranchId, x.OrderId, x.Seq }).IsUnique();
            e.Property(x => x.Method).HasMaxLength(10);
            e.Property(x => x.Allocation).HasMaxLength(10);
            e.Property(x => x.Items).HasColumnType("jsonb");
            e.Property(x => x.Label).HasMaxLength(80);
            e.Property(x => x.OperatorId).HasMaxLength(36);
            e.Property(x => x.OperatorName).HasMaxLength(80);
        });

        builder.Entity<BranchOrderRefund>(e =>
        {
            e.ToTable("order_refunds", t =>
            {
                t.HasCheckConstraint("ck_order_refunds_amount", "amount_minor > 0 AND method IN ('cash', 'card') AND seq >= 1");
                t.HasCheckConstraint("ck_order_refunds_reason", "length(reason) BETWEEN 1 AND 200");
            });
            e.HasKey(x => new { x.BranchId, x.Id });
            e.HasIndex(x => new { x.BranchId, x.OrderId, x.Seq }).IsUnique();
            e.Property(x => x.Method).HasMaxLength(10);
            e.Property(x => x.Reason).HasMaxLength(200);
            e.Property(x => x.OperatorId).HasMaxLength(36);
            e.Property(x => x.OperatorName).HasMaxLength(80);
            e.Property(x => x.ApprovedById).HasMaxLength(36);
            e.Property(x => x.ApprovedByName).HasMaxLength(80);
        });

        // Phase 2.4B (doc 23): cash sessions; movements and counts are visible exactly when their session is (RLS, migration).
        builder.Entity<BranchCashSession>(e =>
        {
            e.ToTable("cash_sessions", t =>
            {
                t.HasCheckConstraint("ck_cash_sessions_status", "status IN ('open', 'closed') AND version >= 1 AND number >= 1 AND float_minor >= 0");
                t.HasCheckConstraint("ck_cash_sessions_closed",
                    "(status = 'closed') = (closed_at IS NOT NULL AND expected_minor IS NOT NULL AND counted_minor IS NOT NULL AND report IS NOT NULL)");
                t.HasCheckConstraint("ck_cash_sessions_reason", "(counted_minor IS NULL OR counted_minor = expected_minor) OR diff_reason IS NOT NULL");
            });
            e.HasKey(x => new { x.BranchId, x.Id });
            e.HasIndex(x => new { x.BranchId, x.Number }).IsUnique();
            e.HasIndex(x => new { x.OrganizationId, x.BusinessId, x.BranchId, x.OpenedAt });
            e.Property(x => x.Status).HasMaxLength(10);
            e.Property(x => x.OpenNote).HasMaxLength(80);
            e.Property(x => x.OpenedById).HasMaxLength(36);
            e.Property(x => x.OpenedByName).HasMaxLength(80);
            e.Property(x => x.ClosedById).HasMaxLength(36);
            e.Property(x => x.ClosedByName).HasMaxLength(80);
            e.Property(x => x.DiffReason).HasMaxLength(200);
            e.Property(x => x.ApprovedById).HasMaxLength(36);
            e.Property(x => x.ApprovedByName).HasMaxLength(80);
            e.Property(x => x.Report).HasColumnType("jsonb");
            e.HasMany(x => x.Movements).WithOne()
                .HasForeignKey(x => new { x.BranchId, x.SessionId })
                .HasPrincipalKey(x => new { x.BranchId, x.Id })
                .OnDelete(DeleteBehavior.Restrict);
            e.HasMany(x => x.Counts).WithOne()
                .HasForeignKey(x => new { x.BranchId, x.SessionId })
                .HasPrincipalKey(x => new { x.BranchId, x.Id })
                .OnDelete(DeleteBehavior.Restrict);
            BranchOwned(e);
        });

        builder.Entity<BranchCashMovement>(e =>
        {
            e.ToTable("cash_movements", t =>
            {
                t.HasCheckConstraint("ck_cash_movements_amount", "amount_minor > 0 AND kind IN ('in', 'out') AND seq >= 1");
                t.HasCheckConstraint("ck_cash_movements_reason", "length(reason) BETWEEN 1 AND 200");
            });
            e.HasKey(x => new { x.BranchId, x.Id });
            e.HasIndex(x => new { x.BranchId, x.SessionId, x.Seq }).IsUnique();
            e.Property(x => x.Kind).HasMaxLength(10);
            e.Property(x => x.Reason).HasMaxLength(200);
            e.Property(x => x.Note).HasMaxLength(80);
            e.Property(x => x.OperatorId).HasMaxLength(36);
            e.Property(x => x.OperatorName).HasMaxLength(80);
            e.Property(x => x.ApprovedById).HasMaxLength(36);
            e.Property(x => x.ApprovedByName).HasMaxLength(80);
        });

        builder.Entity<BranchCashCount>(e =>
        {
            e.ToTable("cash_counts", t =>
            {
                t.HasCheckConstraint("ck_cash_counts_values", "counted_minor >= 0 AND seq >= 1 AND mode IN ('denom', 'manual')");
                t.HasCheckConstraint("ck_cash_counts_mode", "(mode = 'denom') = (counts IS NOT NULL)");
            });
            e.HasKey(x => new { x.BranchId, x.Id });
            e.HasIndex(x => new { x.BranchId, x.SessionId, x.Seq }).IsUnique();
            e.Property(x => x.Mode).HasMaxLength(10);
            e.Property(x => x.Counts).HasColumnType("jsonb");
            e.Property(x => x.OperatorId).HasMaxLength(36);
            e.Property(x => x.OperatorName).HasMaxLength(80);
        });

        builder.Entity<BranchFloor>(e =>
        {
            e.ToTable("branch_floors", t => t.HasCheckConstraint("ck_branch_floors_revision", "revision >= 1 AND table_count >= 0"));
            e.HasKey(x => x.BranchId);
            e.Property(x => x.Layout).HasColumnType("jsonb");
            BranchOwned(e);
        });

        // Phase 2.4F (doc 27): customer QR ordering, owned by the branch (RLS by organization, added by the migration).
        builder.Entity<BranchQrSettings>(e =>
        {
            e.ToTable("branch_qr_settings", t => t.HasCheckConstraint("ck_branch_qr_settings_mode", "mode IN ('approval', 'auto') AND inbox_seq >= 0 AND delivered_seq >= 0"));
            e.HasKey(x => x.BranchId);
            e.Property(x => x.Mode).HasMaxLength(10);
            e.Property(x => x.TableOrders).HasColumnType("jsonb").HasDefaultValueSql("'{}'::jsonb");
            BranchOwned(e);
        });

        builder.Entity<QrTableCode>(e =>
        {
            e.ToTable("qr_table_codes");
            e.HasKey(x => x.Id);
            e.HasAlternateKey(x => new { x.OrganizationId, x.BusinessId, x.BranchId, x.Id });
            e.Property(x => x.TableId).HasMaxLength(64);
            e.Property(x => x.CodeHash).HasMaxLength(64);
            e.HasIndex(x => x.CodeHash).IsUnique();
            e.HasIndex(x => new { x.BranchId, x.TableId }).HasFilter("revoked_at IS NULL").IsUnique();
            BranchOwned(e);
        });

        builder.Entity<QrSession>(e =>
        {
            e.ToTable("qr_sessions");
            e.HasKey(x => x.Id);
            e.HasAlternateKey(x => new { x.OrganizationId, x.BusinessId, x.BranchId, x.Id });
            e.Property(x => x.TableId).HasMaxLength(64);
            e.Property(x => x.TokenHash).HasMaxLength(64);
            e.Property(x => x.OrderId).HasMaxLength(36);
            e.Property(x => x.EndedReason).HasMaxLength(32);
            e.HasIndex(x => x.TokenHash).IsUnique();
            e.HasIndex(x => new { x.BranchId, x.TableId }).HasFilter("ended_at IS NULL");
            e.HasOne<QrTableCode>().WithMany()
                .HasForeignKey(x => new { x.OrganizationId, x.BusinessId, x.BranchId, x.TableCodeId })
                .HasPrincipalKey(x => new { x.OrganizationId, x.BusinessId, x.BranchId, x.Id })
                .OnDelete(DeleteBehavior.Restrict);
            BranchOwned(e);
        });

        builder.Entity<QrSubmissionRecord>(e =>
        {
            e.ToTable("qr_submissions", t =>
            {
                t.HasCheckConstraint("ck_qr_submissions_status", "status IN ('sent', 'expired', 'received', 'accepted', 'rejected', 'preparing', 'ready', 'served', 'cancelled')");
                t.HasCheckConstraint("ck_qr_submissions_amounts", "total_minor >= 0 AND seq >= 1 AND gateway_version >= 0");
            });
            e.HasKey(x => x.Id);
            e.Property(x => x.TableId).HasMaxLength(64);
            e.Property(x => x.RequestHash).HasMaxLength(64);
            e.Property(x => x.CustomerName).HasMaxLength(40);
            e.Property(x => x.Lines).HasColumnType("jsonb");
            e.Property(x => x.Currency).HasMaxLength(3).IsFixedLength();
            e.Property(x => x.Status).HasMaxLength(10);
            e.Property(x => x.Reason).HasMaxLength(120);
            e.Property(x => x.OrderId).HasMaxLength(36);
            e.HasIndex(x => new { x.SessionId, x.OperationId }).IsUnique();
            e.HasIndex(x => new { x.BranchId, x.Seq }).IsUnique();
            e.HasOne<QrSession>().WithMany()
                .HasForeignKey(x => new { x.OrganizationId, x.BusinessId, x.BranchId, x.SessionId })
                .HasPrincipalKey(x => new { x.OrganizationId, x.BusinessId, x.BranchId, x.Id })
                .OnDelete(DeleteBehavior.Restrict);
            BranchOwned(e);
        });

        builder.Entity<BranchTerminal>(e =>
        {
            e.ToTable("branch_terminals", t =>
            {
                t.HasCheckConstraint("ck_branch_terminals_kind", "kind IN ('till', 'waiter')");
                t.HasCheckConstraint("ck_branch_terminals_status", "status IN ('active', 'revoked')");
            });
            e.HasKey(x => new { x.BranchId, x.Id });
            e.Property(x => x.Name).HasMaxLength(80);
            e.Property(x => x.Kind).HasMaxLength(10);
            e.Property(x => x.Status).HasMaxLength(10);
            BranchOwned(e);
        });

        // Phase 2.4G (doc 28): stock mirror, ledger, commands, notifications (RLS by organization, added by the migration).
        builder.Entity<BranchStockItem>(e =>
        {
            e.ToTable("branch_stock_items", t => t.HasCheckConstraint("ck_branch_stock_items_values", "quantity >= 0 AND threshold >= 0 AND reserved >= 0"));
            e.HasKey(x => new { x.BranchId, x.ProductId });
            e.Property(x => x.ProductId).HasMaxLength(64);
            e.Property(x => x.Unit).HasMaxLength(16);
            BranchOwned(e);
        });

        builder.Entity<BranchStockState>(e =>
        {
            e.ToTable("branch_stock_states", t => t.HasCheckConstraint("ck_branch_stock_states_seq", "command_seq >= 0"));
            e.HasKey(x => x.BranchId);
            BranchOwned(e);
        });

        builder.Entity<StockMovementRecord>(e =>
        {
            e.ToTable("stock_movements", t =>
            {
                t.HasCheckConstraint("ck_stock_movements_kind", "kind IN ('in', 'out', 'adj', 'sale', 'inv')");
                t.HasCheckConstraint("ck_stock_movements_math", "previous >= 0 AND next >= 0 AND next = previous + delta");
            });
            e.HasKey(x => new { x.BranchId, x.Id });
            e.Property(x => x.ProductId).HasMaxLength(64);
            e.Property(x => x.Kind).HasMaxLength(8);
            e.Property(x => x.Reason).HasMaxLength(120);
            e.Property(x => x.Note).HasMaxLength(120);
            e.Property(x => x.ByName).HasMaxLength(100);
            e.Property(x => x.ApprovedByName).HasMaxLength(100);
            e.Property(x => x.Reference).HasMaxLength(80);
            e.Property(x => x.OrderId).HasMaxLength(36);
            e.HasIndex(x => new { x.BranchId, x.At });
            e.HasIndex(x => new { x.BusinessId, x.ProductId, x.At });
            BranchOwned(e);
        });

        builder.Entity<StockCommandRecord>(e =>
        {
            e.ToTable("stock_commands", t =>
            {
                t.HasCheckConstraint("ck_stock_commands_status", "status IN ('pending', 'applied', 'refused')");
                t.HasCheckConstraint("ck_stock_commands_kind", "kind IN ('move', 'settings', 'policy', 'count')");
            });
            e.HasKey(x => x.Id);
            e.HasIndex(x => new { x.BranchId, x.Seq }).IsUnique();
            e.Property(x => x.Kind).HasMaxLength(10);
            e.Property(x => x.Payload).HasColumnType("jsonb");
            e.Property(x => x.Status).HasMaxLength(10);
            e.Property(x => x.Error).HasMaxLength(300);
            e.Property(x => x.CreatedByName).HasMaxLength(100);
            BranchOwned(e);
        });

        builder.Entity<NotificationRecord>(e =>
        {
            e.ToTable("notifications", t => t.HasCheckConstraint("ck_notifications_kind", "kind IN ('stock_low', 'stock_out', 'billing')"));
            e.HasKey(x => x.Id);
            e.Property(x => x.Kind).HasMaxLength(16);
            e.Property(x => x.ProductId).HasMaxLength(64);
            e.Property(x => x.Title).HasMaxLength(160);
            e.Property(x => x.Body).HasMaxLength(400);
            e.HasIndex(x => new { x.OrganizationId, x.CreatedAt });
            e.HasOne<Organization>().WithMany().HasForeignKey(x => x.OrganizationId).OnDelete(DeleteBehavior.Restrict);
        });

        builder.Entity<NotificationRead>(e =>
        {
            e.ToTable("notification_reads");
            e.HasKey(x => new { x.NotificationId, x.UserId });
            e.HasOne<NotificationRecord>().WithMany().HasForeignKey(x => x.NotificationId).OnDelete(DeleteBehavior.Restrict);
        });

        builder.Entity<NotificationPreference>(e =>
        {
            e.ToTable("notification_preferences");
            e.HasKey(x => new { x.OrganizationId, x.UserId });
            e.HasOne<Organization>().WithMany().HasForeignKey(x => x.OrganizationId).OnDelete(DeleteBehavior.Restrict);
        });

        builder.Entity<BranchProduct>(e =>
        {
            e.HasKey(x => new { x.BranchId, x.ProductId });
            e.Property(x => x.ProductId).HasMaxLength(64);
            e.Property(x => x.Currency).HasMaxLength(3).IsFixedLength();
            BranchOwned(e);
        });

        builder.Entity<ReportKey>(e =>
        {
            e.HasKey(x => x.Id);
            e.Property(x => x.SecretSha256).HasMaxLength(64);
            e.ToTable(t => t.HasCheckConstraint("ck_report_keys_scope", "branch_id IS NULL OR business_id IS NOT NULL"));
            e.HasOne<Organization>().WithMany().HasForeignKey(x => x.OrganizationId).OnDelete(DeleteBehavior.Restrict);
            // Composite FKs with a NULL component are not checked (MATCH SIMPLE): enforced only when scoped.
            e.HasOne<Business>().WithMany().HasForeignKey(x => new { x.OrganizationId, x.BusinessId })
                .HasPrincipalKey(x => new { x.OrganizationId, x.Id }).OnDelete(DeleteBehavior.Restrict);
            e.HasOne<Branch>().WithMany().HasForeignKey(x => new { x.OrganizationId, x.BusinessId, x.BranchId })
                .HasPrincipalKey(x => new { x.OrganizationId, x.BusinessId, x.Id }).OnDelete(DeleteBehavior.Restrict);
        });

        IdentityModel.Configure(builder);
        Billing.BillingModel.Configure(builder);
        ApplySnakeCase(builder);
    }

    private static void BranchOwned<T>(EntityTypeBuilder<T> e) where T : class =>
        e.HasOne<Branch>().WithMany()
            .HasForeignKey("OrganizationId", "BusinessId", "BranchId")
            .HasPrincipalKey("OrganizationId", "BusinessId", "Id")
            .OnDelete(DeleteBehavior.Restrict);

    private static void ApplySnakeCase(ModelBuilder modelBuilder)
    {
        foreach (var entity in modelBuilder.Model.GetEntityTypes())
        {
            entity.SetTableName(Snake(entity.GetTableName()!));
            foreach (var property in entity.GetProperties())
            {
                property.SetColumnName(Snake(property.Name));
            }

            foreach (var key in entity.GetKeys())
            {
                key.SetName(Snake(key.GetName()!));
            }

            foreach (var foreignKey in entity.GetForeignKeys())
            {
                foreignKey.SetConstraintName(Snake(foreignKey.GetConstraintName()!));
            }

            foreach (var index in entity.GetIndexes())
            {
                index.SetDatabaseName(Snake(index.GetDatabaseName()!));
            }
        }
    }

    internal static string Snake(string name)
    {
        var builder = new StringBuilder(name.Length + 8);
        for (var i = 0; i < name.Length; i++)
        {
            var c = name[i];
            if (char.IsUpper(c) && i > 0 && (char.IsLower(name[i - 1]) || char.IsDigit(name[i - 1])))
            {
                builder.Append('_');
            }

            builder.Append(char.ToLowerInvariant(c));
        }

        return builder.ToString();
    }
}

/// <summary>Used only by « dotnet ef migrations add » (no database connection is opened).</summary>
public sealed class CloudDbDesignTimeFactory : IDesignTimeDbContextFactory<CloudDb>
{
    public CloudDb CreateDbContext(string[] args) =>
        new(new DbContextOptionsBuilder<CloudDb>().UseNpgsql("Host=localhost;Database=design_time_only").Options);
}

/// <summary>
/// Phase 2.4B (doc 23): a terminal's cash session as recorded by the branch (state transfer). Final once closed (trigger);
/// movements and counts are append-only (triggers). <see cref="Report"/> holds the figures frozen at closing (JSON).
/// </summary>
public sealed class BranchCashSession
{
    public Guid OrganizationId { get; set; }
    public Guid BusinessId { get; set; }
    public Guid BranchId { get; set; }
    public Guid Id { get; set; }
    public int Number { get; set; }
    public string Status { get; set; } = "";
    public long Version { get; set; }
    public Guid TerminalId { get; set; }
    public long FloatMinor { get; set; }
    public string? OpenNote { get; set; }
    public DateTimeOffset OpenedAt { get; set; }
    public string? OpenedById { get; set; }
    public string? OpenedByName { get; set; }
    public DateTimeOffset? ClosedAt { get; set; }
    public string? ClosedById { get; set; }
    public string? ClosedByName { get; set; }
    public long? ExpectedMinor { get; set; }
    public long? CountedMinor { get; set; }
    public string? DiffReason { get; set; }
    public string? ApprovedById { get; set; }
    public string? ApprovedByName { get; set; }
    public string? Report { get; set; }
    public long LastSequence { get; set; }
    public List<BranchCashMovement> Movements { get; set; } = [];
    public List<BranchCashCount> Counts { get; set; } = [];
}

/// <summary>Phase 2.4B: an immutable cash deposit (in) or withdrawal (out).</summary>
public sealed class BranchCashMovement
{
    public Guid BranchId { get; set; }
    public Guid SessionId { get; set; }
    public Guid Id { get; set; }
    public int Seq { get; set; }
    public string Kind { get; set; } = "";
    public long AmountMinor { get; set; }
    public string Reason { get; set; } = "";
    public string? Note { get; set; }
    public string? OperatorId { get; set; }
    public string? OperatorName { get; set; }
    public string? ApprovedById { get; set; }
    public string? ApprovedByName { get; set; }
    public Guid TerminalId { get; set; }
    public DateTimeOffset At { get; set; }
    public long Sequence { get; set; }
}

/// <summary>Phase 2.4B: an immutable blind count (recounts included).</summary>
public sealed class BranchCashCount
{
    public Guid BranchId { get; set; }
    public Guid SessionId { get; set; }
    public Guid Id { get; set; }
    public int Seq { get; set; }
    public string Mode { get; set; } = "";
    public string? Counts { get; set; }
    public long CountedMinor { get; set; }
    public long ExpectedMinor { get; set; }
    public string? OperatorId { get; set; }
    public string? OperatorName { get; set; }
    public Guid TerminalId { get; set; }
    public DateTimeOffset At { get; set; }
    public long Sequence { get; set; }
}
