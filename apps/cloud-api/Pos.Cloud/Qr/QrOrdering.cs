using System.Collections.Concurrent;
using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Npgsql;
using Pos.Cloud.Identity;
using Pos.Sync;

namespace Pos.Cloud.Qr;

// ------------------------------------------------------------------------------------------------ customer contracts

/// <summary>A scanned table: what the customer page shows, and whether ordering is possible right now.</summary>
/// <param name="Available">Ordering is open: QR enabled, the table exists and the restaurant's gateway was seen recently.</param>
/// <param name="Unavailable">Why not (<c>disabled</c>, <c>offline</c>, <c>table_unknown</c>), null when available.</param>
public sealed record QrSessionInfo(string BusinessName, string BranchName, int? TableNumber, string? SpaceName, string Currency, bool Available,
    string? Unavailable, string ExpiresAt);

public sealed record QrScanRequest(string Code);

public sealed record QrMenuCategory(string Id, string Name);

public sealed record QrMenuProduct(string Id, string CategoryId, string Name, string? Description, long PriceMinor);

public sealed record QrMenu(string Currency, IReadOnlyList<QrMenuCategory> Categories, IReadOnlyList<QrMenuProduct> Products);

public sealed record QrOrderLineRequest(string ProductId, int Quantity, string? Note);

public sealed record QrOrderRequest(string OperationId, string? CustomerName, IReadOnlyList<QrOrderLineRequest> Lines);

/// <summary>
/// One of the customer's own submissions. <c>status</c>: <c>sent</c> (stored, not yet received by the restaurant),
/// <c>received</c> (waiting for the staff), <c>accepted</c>, <c>preparing</c>, <c>ready</c>, <c>served</c>, <c>rejected</c>
/// (with <c>reason</c>), <c>cancelled</c>, or <c>expired</c> (never received: the restaurant did not get it).
/// </summary>
public sealed record QrOrderInfo(string Id, string OperationId, string Status, string? Reason, int? OrderNumber, IReadOnlyList<QrLine> Lines, long TotalMinor,
    string Currency, string? CustomerName, string SubmittedAt, string UpdatedAt);

public sealed record QrSessionState(QrSessionInfo Session, IReadOnlyList<QrOrderInfo> Orders);

// ------------------------------------------------------------------------------------------------ owner contracts

public sealed record QrSettingsInfo(bool Enabled, string Mode, int Version);

public sealed record QrTableInfo(string TableId, int Number, string SpaceName, string? CodeId, string? Url, DateTimeOffset? CreatedAt);

/// <summary>A branch's QR ordering: settings, gateway presence and the table codes (with their URL, for printing).</summary>
public sealed record QrBranchInfo(string BranchId, string BranchName, QrSettingsInfo Settings, DateTimeOffset? GatewaySeenAt, bool GatewayOnline,
    IReadOnlyList<QrTableInfo> Tables);

public sealed record UpdateQrSettingsRequest(int ExpectedVersion, bool Enabled, string Mode);

public static class QrErrors
{
    public const string CodeInvalid = "qr_code_invalid";
    public const string SessionRequired = "qr_session_required";
    public const string Unavailable = "qr_unavailable";
    public const string ProductUnavailable = "product_unavailable";
    public const string OperationConflict = "operation_conflict";
    public const string TooManyPending = "qr_too_many_pending";
    public const string TableUnknown = "table_unknown";
}

public static class QrEvents
{
    public const string SettingsChanged = "qr_settings_changed";
    public const string CodeIssued = "qr_code_issued";
    public const string CodeRevoked = "qr_code_revoked";
}

/// <summary>Wakes a gateway's long poll when a submission arrives for its branch (one process; polling covers the rest).</summary>
public sealed class QrSignals
{
    private readonly ConcurrentDictionary<Guid, TaskCompletionSource> _waiting = new();

    public Task WaitAsync(Guid branchId, TimeSpan timeout, CancellationToken ct)
    {
        var signal = _waiting.GetOrAdd(branchId, _ => new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously));
        return signal.Task.WaitAsync(timeout, ct).ContinueWith(_ => { }, CancellationToken.None, TaskContinuationOptions.ExecuteSynchronously, TaskScheduler.Default);
    }

    public void Pulse(Guid branchId)
    {
        if (_waiting.TryRemove(branchId, out var signal))
        {
            signal.TrySetResult();
        }
    }
}

/// <summary>
/// Phase 2.4F (doc 27): customer QR ordering on the cloud. Customers reach a table by a random code (hashed, revocable),
/// get a two-hour session (HttpOnly cookie, hashed), see the QR-enabled, available products of the business with server
/// prices, and submit orders that are stored and delivered to the branch gateway in sequence. Only the gateway's reports
/// change a submission's status; new submissions are refused when the gateway has not polled within the presence window.
/// </summary>
public sealed partial class QrService(CloudDb db, SecretKeyRing keys, AuthSettings auth, QrSignals signals, TimeProvider time, Billing.EntitlementService entitlements, ILogger<QrService> logger)
{
    public const string CookieName = "__Host-pos_qr";
    public static readonly TimeSpan SessionLifetime = TimeSpan.FromHours(2);
    public static readonly TimeSpan DeliveryDeadline = TimeSpan.FromMinutes(10);
    public const int MaxPendingPerSession = 10;
    private const string CodePurpose = "qr-table-code";
    private const string CodeDomain = "pos-qr-table-v1\n";
    private const string TokenDomain = "pos-qr-session-v1\n";

    public static string HashCode(string code) => SyncProtocol.Sha256Hex(Encoding.UTF8.GetBytes(CodeDomain + code));

    public static string HashToken(string token) => SyncProtocol.Sha256Hex(Encoding.UTF8.GetBytes(TokenDomain + token));

    /// <summary>A table code is 22 base64url characters (128 bits); anything else is refused before any lookup.</summary>
    public static bool IsCode(string? code) => code is { Length: 22 } && code.All(c => char.IsAsciiLetterOrDigit(c) || c is '-' or '_');

    private static bool IsToken(string? token) => token is { Length: 43 } && token.All(c => char.IsAsciiLetterOrDigit(c) || c is '-' or '_');

    // -------------------------------------------------------------------------------------------- customer

    /// <summary>Opens (or resumes) the customer's session at the scanned table and sets the cookie.</summary>
    public async Task<QrSessionState> ScanAsync(QrScanRequest request, HttpContext http, CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(request);
        if (!IsCode(request.Code))
        {
            throw InvalidCode();
        }

        var code = await db.QrCodeAsync(HashCode(request.Code), ct) ?? throw InvalidCode();
        var now = time.GetUtcNow();

        // The same browser at the same table keeps its session (and its orders) until it ends.
        if (await CurrentAsync(http, ct) is { } existing && existing.BranchId == code.BranchId)
        {
            var kept = await db.InTenantAsync(existing.OrganizationId, async () =>
            {
                var s = await db.QrSessions.AsNoTracking().SingleOrDefaultAsync(x => x.Id == existing.Id, ct);
                return s is not null && s.TableCodeId == code.Id && s.EndedAt is null && s.ExpiresAt > now ? s : null;
            }, ct);
            if (kept is not null)
            {
                return await StateAsync(kept.OrganizationId, kept.Id, ct);
            }
        }

        var token = Base64Url(RandomNumberGenerator.GetBytes(32));
        var sessionId = await db.InTenantAsync(code.OrganizationId, async () =>
        {
            if (!await TableExistsAsync(code.BranchId, code.TableId, ct)
                || await db.Branches.AsNoTracking().AnyAsync(b => b.Id == code.BranchId && b.ArchivedAt != null, ct))
            {
                throw new CloudException(404, QrErrors.TableUnknown, "Cette table n'existe plus : demandez à un serveur.");
            }

            // The session belongs to the table's current order when it has one (as last reported by the gateway): it ends when
            // that order closes or the table is given to another one (D6).
            var tableOrders = await db.BranchQrSettings.AsNoTracking().Where(s => s.BranchId == code.BranchId).Select(s => s.TableOrders).SingleOrDefaultAsync(ct);
            var session = new QrSession
            {
                OrganizationId = code.OrganizationId, BusinessId = code.BusinessId, BranchId = code.BranchId, Id = Guid.CreateVersion7(),
                TableCodeId = code.Id, TableId = code.TableId, TokenHash = HashToken(token), CreatedAt = now, ExpiresAt = now + SessionLifetime,
                OrderId = TableOrdersOf(tableOrders).GetValueOrDefault(code.TableId),
            };
            db.QrSessions.Add(session);
            await db.SaveChangesAsync(ct);
            return session.Id;
        }, ct);

        http.Response.Cookies.Append(CookieName, token, new CookieOptions
        {
            HttpOnly = true,
            Secure = true,
            SameSite = SameSiteMode.Strict,
            Path = "/",
            MaxAge = SessionLifetime,
            IsEssential = true,
        });
        return await StateAsync(code.OrganizationId, sessionId, ct);
    }

    /// <summary>The session's table and its own submissions (statuses as last reported by the gateway).</summary>
    public async Task<QrSessionState> SessionAsync(HttpContext http, CancellationToken ct)
    {
        var current = await RequireSessionAsync(http, ct);
        return await StateAsync(current.OrganizationId, current.Id, ct);
    }

    public async Task<QrMenu> MenuAsync(HttpContext http, CancellationToken ct)
    {
        var current = await RequireSessionAsync(http, ct);
        return await db.InTenantAsync(current.OrganizationId, async () =>
        {
            var currency = await db.Businesses.AsNoTracking().Where(b => b.Id == current.BusinessId).Select(b => b.Currency).SingleAsync(ct) ?? "";
            // Phase 2.4G: a tracked product with nothing left at this branch is off the menu (as last reported by its gateway).
            var tracked = await Stock.StockCloud.TrackedAsync(db, current.BranchId, ct);
            var products = (await MenuProducts(current.BusinessId).ToListAsync(ct))
                .Where(p => !tracked.TryGetValue(p.Id.ToString("D"), out var left) || left > 0).ToList();
            var used = products.Select(p => p.CategoryId).ToHashSet();
            var categories = await db.CatalogCategories.AsNoTracking()
                .Where(c => c.BusinessId == current.BusinessId && c.ArchivedAt == null)
                .OrderBy(c => c.SortOrder).ThenBy(c => c.Name).ThenBy(c => c.Id)
                .Select(c => new { c.Id, c.Name }).ToListAsync(ct);
            return new QrMenu(currency.Trim(),
                [.. categories.Where(c => used.Contains(c.Id)).Select(c => new QrMenuCategory(c.Id.ToString("D"), c.Name))],
                [.. products.Select(p => new QrMenuProduct(p.Id.ToString("D"), p.CategoryId.ToString("D"), p.Name, p.Description, p.PriceMinor))]);
        }, ct);
    }

    /// <summary>
    /// Stores a submission priced from the catalog, idempotent by (session, operation id). Refused while ordering is not
    /// available (QR disabled, table gone, gateway not seen recently): the customer is never told it was sent.
    /// </summary>
    public async Task<QrOrderInfo> SubmitAsync(QrOrderRequest request, HttpContext http, CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(request);
        if (!Guid.TryParseExact(request.OperationId, "D", out var operationId))
        {
            throw Invalid("Identifiant d'opération invalide.");
        }

        if (request.Lines is not { Count: > 0 and <= QrProtocol.MaxLines }
            || request.Lines.Any(l => l is null || !SyncProtocol.IsId(l.ProductId) || l.Quantity is < 1 or > QrProtocol.MaxQuantity)
            || request.Lines.Select(l => l.ProductId).Distinct(StringComparer.Ordinal).Count() != request.Lines.Count)
        {
            throw Invalid($"Panier invalide (1 à {QrProtocol.MaxLines} articles différents, {QrProtocol.MaxQuantity} au plus chacun).");
        }

        string? customer;
        List<(Guid Id, int Quantity, string? Note)> wanted;
        try
        {
            customer = QrProtocol.Clean(request.CustomerName, QrProtocol.MaxCustomerNameLength);
            wanted = [.. request.Lines.Select(l => (Guid.Parse(l.ProductId), l.Quantity, QrProtocol.Clean(l.Note, QrProtocol.MaxNoteLength)))];
        }
        catch (ArgumentException)
        {
            throw Invalid($"Prénom ({QrProtocol.MaxCustomerNameLength} caractères) ou instructions ({QrProtocol.MaxNoteLength} caractères) invalides.");
        }

        var requestHash = SyncProtocol.Sha256Hex(JsonSerializer.SerializeToUtf8Bytes(new { customer, lines = wanted.Select(w => new { w.Id, w.Quantity, w.Note }) }, SyncProtocol.Json));
        var current = await RequireSessionAsync(http, ct);
        var now = time.GetUtcNow();
        var (info, created) = await db.InTenantAsync(current.OrganizationId, async () =>
        {
            var replay = await db.QrSubmissions.AsNoTracking().SingleOrDefaultAsync(s => s.SessionId == current.Id && s.OperationId == operationId, ct);
            if (replay is not null)
            {
                return replay.RequestHash == requestHash
                    ? (ToInfo(replay), false)
                    : throw new CloudException(409, QrErrors.OperationConflict, "Cette commande a déjà été envoyée avec un autre contenu.");
            }

            var session = await db.QrSessions.AsNoTracking().SingleAsync(s => s.Id == current.Id, ct);
            var (available, why) = await AvailabilityAsync(session.BranchId, session.TableId, ct);
            if (!available)
            {
                throw new CloudException(409, QrErrors.Unavailable, UnavailableMessage(why));
            }

            var pending = await db.QrSubmissions.CountAsync(s => s.SessionId == session.Id
                && (s.Status == QrSubmissionStatus.Sent || s.Status == QrProtocol.Received), ct);
            if (pending >= MaxPendingPerSession)
            {
                throw new CloudException(409, QrErrors.TooManyPending, "Plusieurs commandes attendent déjà le restaurant : patientez un instant.");
            }

            var ids = wanted.Select(w => w.Id).ToList();
            var products = await MenuProducts(session.BusinessId).Where(p => ids.Contains(p.Id)).ToListAsync(ct);
            var missing = ids.Where(id => products.All(p => p.Id != id)).ToList();
            if (missing.Count > 0)
            {
                throw new CloudException(409, QrErrors.ProductUnavailable, "Un article de votre panier n'est plus disponible : retirez-le pour commander.");
            }

            // Phase 2.4G: never more than the branch has (the gateway re-checks with the units already on orders).
            var tracked = await Stock.StockCloud.TrackedAsync(db, session.BranchId, ct);
            foreach (var w in wanted)
            {
                if (tracked.TryGetValue(w.Id.ToString("D"), out var left) && w.Quantity > left)
                {
                    var name = products.Single(p => p.Id == w.Id).Name;
                    throw new CloudException(409, QrErrors.ProductUnavailable, left == 0
                        ? $"« {name} » est en rupture : retirez-le pour commander."
                        : $"« {name} » : plus que {left} disponible{(left > 1 ? "s" : "")}. Réduisez la quantité pour commander.");
                }
            }

            var currency = (await db.Businesses.AsNoTracking().Where(b => b.Id == session.BusinessId).Select(b => b.Currency).SingleAsync(ct) ?? "").Trim();
            var lines = wanted.Select(w =>
            {
                var p = products.Single(x => x.Id == w.Id);
                return new QrLine(p.Id.ToString("D"), p.Name, p.PriceMinor, w.Quantity, w.Note);
            }).ToList();
            // Not composable (UPDATE … RETURNING): materialized as is. The row lock also orders concurrent submissions.
            var seq = (await db.Database.SqlQuery<long>($"""
                UPDATE branch_qr_settings SET inbox_seq = inbox_seq + 1 WHERE branch_id = {session.BranchId} RETURNING inbox_seq AS "Value"
                """).ToListAsync(ct)).Single();
            var record = new QrSubmissionRecord
            {
                OrganizationId = session.OrganizationId, BusinessId = session.BusinessId, BranchId = session.BranchId, Id = Guid.CreateVersion7(),
                SessionId = session.Id, OperationId = operationId, RequestHash = requestHash, Seq = seq, TableId = session.TableId,
                TableNumber = (await TableAsync(session.BranchId, session.TableId, ct))?.Number, CustomerName = customer,
                Lines = JsonSerializer.Serialize(lines, SyncProtocol.Json), TotalMinor = lines.Sum(l => l.UnitPriceMinor * l.Quantity), Currency = currency,
                Status = QrSubmissionStatus.Sent, CreatedAt = now, UpdatedAt = now,
            };
            db.QrSubmissions.Add(record);
            try
            {
                await db.SaveChangesAsync(ct);
            }
            catch (DbUpdateException ex) when (ex.InnerException is PostgresException { SqlState: PostgresErrorCodes.UniqueViolation })
            {
                throw new CloudException(409, QrErrors.OperationConflict, "Commande déjà en cours d'envoi : réessayez.");
            }

            return (ToInfo(record), true);
        }, ct);

        if (created)
        {
            signals.Pulse(current.BranchId);
            LogSubmitted(logger, current.BranchId, info.Lines.Count);
        }

        return info;
    }

    // -------------------------------------------------------------------------------------------- gateway

    /// <summary>
    /// The gateway's long poll: records its presence, confirms delivery up to <paramref name="after"/>, expires undelivered
    /// submissions past the deadline, and returns the next submissions (waiting up to <paramref name="wait"/> seconds).
    /// Short tenant transactions only: nothing is held open while waiting.
    /// </summary>
    public async Task<QrInbox> InboxAsync(GatewayPrincipal gateway, long after, int wait, CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(gateway);
        var deadline = time.GetUtcNow().AddSeconds(Math.Clamp(wait, 0, QrProtocol.MaxWaitSeconds));
        while (true)
        {
            var inbox = await db.InTenantAsync(gateway.OrganizationId, async () =>
            {
                var now = time.GetUtcNow();
                var settings = await EnsureSettingsAsync(gateway.OrganizationId, gateway.BusinessId, gateway.BranchId, now, ct);
                await db.Database.ExecuteSqlAsync($"""
                    UPDATE branch_qr_settings SET gateway_seen_at = {now}, delivered_seq = GREATEST(delivered_seq, LEAST({after}, inbox_seq))
                    WHERE branch_id = {gateway.BranchId}
                    """, ct);
                await db.QrSubmissions.Where(s => s.BranchId == gateway.BranchId && s.Seq <= after && s.DeliveredAt == null)
                    .ExecuteUpdateAsync(u => u.SetProperty(s => s.DeliveredAt, now), ct);
                var stale = now - DeliveryDeadline;
                await db.QrSubmissions.Where(s => s.BranchId == gateway.BranchId && s.Status == QrSubmissionStatus.Sent && s.Seq > after && s.CreatedAt < stale)
                    .ExecuteUpdateAsync(u => u.SetProperty(s => s.Status, QrSubmissionStatus.Expired).SetProperty(s => s.UpdatedAt, now), ct);
                var rows = await db.QrSubmissions.AsNoTracking()
                    .Where(s => s.BranchId == gateway.BranchId && s.Seq > after && s.Status == QrSubmissionStatus.Sent)
                    .OrderBy(s => s.Seq).Take(QrProtocol.MaxInboxBatch).ToListAsync(ct);
                return new QrInbox(settings.Enabled, settings.Mode, rows.Count == 0 ? after : rows[^1].Seq,
                    [.. rows.Select(r => new QrSubmission(r.Id.ToString("D"), r.Seq, r.TableId, r.TableNumber, r.CustomerName,
                        JsonSerializer.Deserialize<List<QrLine>>(r.Lines, SyncProtocol.Json)!, r.TotalMinor, r.Currency, Iso(r.CreatedAt)))]);
            }, ct);

            var remaining = deadline - time.GetUtcNow();
            if (inbox.Submissions.Count > 0 || remaining <= TimeSpan.Zero)
            {
                return inbox;
            }

            // Woken by a submission, else every 5 s (presence refreshed, other instances' submissions seen).
            await signals.WaitAsync(gateway.BranchId, remaining < TimeSpan.FromSeconds(5) ? remaining : TimeSpan.FromSeconds(5), ct);
        }
    }

    /// <summary>
    /// The gateway's decisions and progress (applied only when newer than what the cloud holds), then the table occupancy:
    /// a session whose order closed or whose table now holds another order ends, as do sessions past their two hours.
    /// </summary>
    public async Task<QrReportResult> ReportAsync(GatewayPrincipal gateway, QrReport report, CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(gateway);
        ArgumentNullException.ThrowIfNull(report);
        if (report.Updates is null || report.Tables is null || report.Updates.Count > QrProtocol.MaxUpdates || report.Tables.Count > QrProtocol.MaxTables
            || report.Updates.Any(u => u is null || !SyncProtocol.IsId(u.SubmissionId) || !QrProtocol.GatewayStatuses.Contains(u.Status) || u.Version < 1
                || u.Reason is { Length: > QrProtocol.MaxReasonLength } || u.OrderId is { } o && !SyncProtocol.IsId(o) || u.OrderNumber is < 1)
            || report.Tables.Any(t => t is null || string.IsNullOrEmpty(t.TableId) || t.TableId.Length > 64 || t.OrderId is { } o && !SyncProtocol.IsId(o)))
        {
            throw Invalid("Rapport QR invalide.");
        }

        var now = time.GetUtcNow();
        var applied = 0;
        foreach (var update in report.Updates)
        {
            var id = Guid.Parse(update.SubmissionId);
            var row = await db.QrSubmissions.SingleOrDefaultAsync(s => s.Id == id && s.BranchId == gateway.BranchId, ct);
            if (row is null || update.Version <= row.GatewayVersion)
            {
                continue; // another branch's id, or older than what is known (repeated report)
            }

            (row.Status, row.GatewayVersion, row.Reason, row.OrderId, row.OrderNumber, row.UpdatedAt) =
                (update.Status, update.Version, update.Reason, update.OrderId ?? row.OrderId, update.OrderNumber ?? row.OrderNumber, now);
            row.DeliveredAt ??= now;
            applied++;
            if (update.OrderId is { } orderId && update.Status is not (QrProtocol.Rejected or QrProtocol.Received))
            {
                // The session now belongs to that order: it ends when the order closes or the table changes hands.
                await db.QrSessions.Where(s => s.Id == row.SessionId && s.OrderId == null).ExecuteUpdateAsync(u => u.SetProperty(s => s.OrderId, orderId), ct);
            }
        }

        await db.SaveChangesAsync(ct);
        var tables = report.Tables.GroupBy(t => t.TableId, StringComparer.Ordinal).ToDictionary(g => g.Key, g => g.Last().OrderId, StringComparer.Ordinal);
        var occupied = tables.Where(t => t.Value is not null).ToDictionary(t => t.Key, t => t.Value!, StringComparer.Ordinal);
        var occupiedJson = JsonSerializer.Serialize(occupied, SyncProtocol.Json);
        await db.Database.ExecuteSqlAsync($"UPDATE branch_qr_settings SET table_orders = {occupiedJson}::jsonb WHERE branch_id = {gateway.BranchId}", ct);
        var open = await db.QrSessions.Where(s => s.BranchId == gateway.BranchId && s.EndedAt == null).ToListAsync(ct);
        var ended = 0;
        foreach (var session in open)
        {
            // A session bound to an order ends when the table no longer holds that order (paid, cancelled, moved, or the
            // table removed from the plan); an unbound one when its two hours are over.
            var reason = session.ExpiresAt <= now ? "expired"
                : session.OrderId is not null && (!tables.TryGetValue(session.TableId, out var current) || current != session.OrderId) ? "table_closed"
                : null;
            if (reason is not null)
            {
                (session.EndedAt, session.EndedReason) = (now, reason);
                ended++;
            }
        }

        await db.SaveChangesAsync(ct);
        return new QrReportResult(applied, ended);
    }

    // -------------------------------------------------------------------------------------------- owner

    public async Task<QrBranchInfo> BranchAsync(MemberAccess member, Guid businessId, Guid branchId, CancellationToken ct)
    {
        var branch = await VisibleBranchAsync(member, businessId, branchId, ct);
        return await db.InTenantAsync(member.OrganizationId, () => BranchInfoAsync(branch, ct), ct);
    }

    public async Task<QrBranchInfo> UpdateSettingsAsync(MemberAccess member, Guid businessId, Guid branchId, UpdateQrSettingsRequest request, HttpContext http, CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(request);
        if (!QrProtocol.IsMode(request.Mode))
        {
            throw Invalid("Mode invalide (approval ou auto).");
        }

        var branch = await VisibleBranchAsync(member, businessId, branchId, ct);
        return await db.InTenantAsync(member.OrganizationId, async () =>
        {
            var now = time.GetUtcNow();
            if (request.Enabled)
            {
                await entitlements.RequireFeatureAsync(member.OrganizationId, Pos.Sync.Features.QrOrdering, ct); // Phase 2.5
            }

            var settings = await EnsureSettingsAsync(member.OrganizationId, businessId, branchId, now, ct);
            var updated = await db.BranchQrSettings.Where(s => s.BranchId == branchId && s.Version == request.ExpectedVersion)
                .ExecuteUpdateAsync(u => u.SetProperty(s => s.Enabled, request.Enabled).SetProperty(s => s.Mode, request.Mode)
                    .SetProperty(s => s.Version, s => s.Version + 1).SetProperty(s => s.UpdatedAt, now), ct);
            if (updated != 1)
            {
                throw new CloudException(409, "version_conflict", "Les réglages ont changé entre-temps : rechargez la page.");
            }

            AuthAudit.Add(db, time, QrEvents.SettingsChanged, http, member.UserId, member.SessionId, member.OrganizationId,
                details: $"branch={branchId:D};enabled={request.Enabled};mode={request.Mode};version={settings.Version + 1}");
            await db.SaveChangesAsync(ct);
            return await BranchInfoAsync(branch, ct);
        }, ct);
    }

    /// <summary>Issues a new code for a table (the previous one stops working at once, with its customers' sessions).</summary>
    public async Task<QrBranchInfo> RotateAsync(MemberAccess member, Guid businessId, Guid branchId, string tableId, HttpContext http, CancellationToken ct)
    {
        var branch = await VisibleBranchAsync(member, businessId, branchId, ct);
        return await db.InTenantAsync(member.OrganizationId, async () =>
        {
            if (!await TableExistsAsync(branchId, tableId, ct))
            {
                throw new CloudException(404, QrErrors.TableUnknown, "Table inconnue dans le plan de salle de cet établissement.");
            }

            var now = time.GetUtcNow();
            await RevokeCodesAsync(branchId, tableId, now, ct);
            await IssueAsync(member.OrganizationId, businessId, branchId, tableId, now, ct);
            AuthAudit.Add(db, time, QrEvents.CodeIssued, http, member.UserId, member.SessionId, member.OrganizationId, details: $"branch={branchId:D};table={tableId}");
            await db.SaveChangesAsync(ct);
            return await BranchInfoAsync(branch, ct);
        }, ct);
    }

    /// <summary>Issues a code for every table of the floor plan that has none.</summary>
    public async Task<QrBranchInfo> GenerateAsync(MemberAccess member, Guid businessId, Guid branchId, HttpContext http, CancellationToken ct)
    {
        var branch = await VisibleBranchAsync(member, businessId, branchId, ct);
        return await db.InTenantAsync(member.OrganizationId, async () =>
        {
            var now = time.GetUtcNow();
            var have = await db.QrTableCodes.Where(c => c.BranchId == branchId && c.RevokedAt == null).Select(c => c.TableId).ToListAsync(ct);
            var issued = 0;
            foreach (var table in (await FloorAsync(branchId, ct))?.Tables ?? [])
            {
                if (!have.Contains(table.Id, StringComparer.Ordinal))
                {
                    await IssueAsync(member.OrganizationId, businessId, branchId, table.Id, now, ct);
                    issued++;
                }
            }

            AuthAudit.Add(db, time, QrEvents.CodeIssued, http, member.UserId, member.SessionId, member.OrganizationId, details: $"branch={branchId:D};issued={issued}");
            await db.SaveChangesAsync(ct);
            return await BranchInfoAsync(branch, ct);
        }, ct);
    }

    public async Task<QrBranchInfo> RevokeAsync(MemberAccess member, Guid businessId, Guid branchId, string tableId, HttpContext http, CancellationToken ct)
    {
        var branch = await VisibleBranchAsync(member, businessId, branchId, ct);
        return await db.InTenantAsync(member.OrganizationId, async () =>
        {
            var revoked = await RevokeCodesAsync(branchId, tableId, time.GetUtcNow(), ct);
            AuthAudit.Add(db, time, QrEvents.CodeRevoked, http, member.UserId, member.SessionId, member.OrganizationId,
                details: $"branch={branchId:D};table={tableId};codes={revoked}");
            await db.SaveChangesAsync(ct);
            return await BranchInfoAsync(branch, ct);
        }, ct);
    }

    // -------------------------------------------------------------------------------------------- helpers

    /// <summary>Active, available, QR-enabled products of active categories (the menu and the submission check).</summary>
    private IQueryable<CatalogProduct> MenuProducts(Guid businessId) =>
        from p in db.CatalogProducts.AsNoTracking()
        join c in db.CatalogCategories.AsNoTracking() on new { p.OrganizationId, p.BusinessId, p.CategoryId } equals new { c.OrganizationId, c.BusinessId, CategoryId = c.Id }
        where p.BusinessId == businessId && p.ArchivedAt == null && c.ArchivedAt == null && p.IsAvailable && p.QrEnabled
        orderby c.SortOrder, c.Name, c.Id, p.SortOrder, p.Name, p.Id
        select p;

    private async Task<QrSessionLookup?> CurrentAsync(HttpContext http, CancellationToken ct)
    {
        var token = http.Request.Cookies[CookieName];
        if (!IsToken(token))
        {
            return null;
        }

        var found = await db.QrSessionAsync(HashToken(token!), ct);
        if (found is null)
        {
            return null;
        }

        var now = time.GetUtcNow();
        var live = await db.InTenantAsync(found.OrganizationId, () => db.QrSessions.AsNoTracking().AnyAsync(s => s.Id == found.Id && s.ExpiresAt > now, ct), ct);
        return live ? found : null;
    }

    private async Task<QrSessionLookup> RequireSessionAsync(HttpContext http, CancellationToken ct) =>
        await CurrentAsync(http, ct) ?? throw new CloudException(401, QrErrors.SessionRequired,
            "Session terminée : scannez à nouveau le QR code de votre table.");

    private async Task<QrSessionState> StateAsync(Guid organizationId, Guid sessionId, CancellationToken ct) =>
        await db.InTenantAsync(organizationId, async () =>
        {
            var session = await db.QrSessions.AsNoTracking().SingleAsync(s => s.Id == sessionId, ct);
            var now = time.GetUtcNow();

            // A submission the restaurant never received in time is shown as such (not left "sent" forever).
            await db.QrSubmissions.Where(s => s.SessionId == sessionId && s.Status == QrSubmissionStatus.Sent && s.DeliveredAt == null
                    && s.CreatedAt < now - DeliveryDeadline)
                .ExecuteUpdateAsync(u => u.SetProperty(s => s.Status, QrSubmissionStatus.Expired).SetProperty(s => s.UpdatedAt, now), ct);
            var orders = await db.QrSubmissions.AsNoTracking().Where(s => s.SessionId == sessionId).OrderByDescending(s => s.Seq).ToListAsync(ct);
            var branch = await db.Branches.AsNoTracking().SingleAsync(b => b.Id == session.BranchId, ct);
            var business = await db.Businesses.AsNoTracking().SingleAsync(b => b.Id == session.BusinessId, ct);
            var table = await TableAsync(session.BranchId, session.TableId, ct);
            var (available, why) = await AvailabilityAsync(session.BranchId, session.TableId, ct);
            return new QrSessionState(
                new QrSessionInfo(business.Name, branch.Name, table?.Number, table?.Space, (business.Currency ?? "").Trim(), available, why, Iso(session.ExpiresAt)),
                [.. orders.Select(ToInfo)]);
        }, ct);

    private async Task<(bool Available, string? Why)> AvailabilityAsync(Guid branchId, string tableId, CancellationToken ct)
    {
        var settings = await db.BranchQrSettings.AsNoTracking().SingleOrDefaultAsync(s => s.BranchId == branchId, ct);
        if (settings is not { Enabled: true })
        {
            return (false, "disabled");
        }

        if (!await TableExistsAsync(branchId, tableId, ct))
        {
            return (false, "table_unknown");
        }

        return settings.GatewaySeenAt is { } seen && seen >= time.GetUtcNow() - QrProtocol.PresenceWindow ? (true, null) : (false, "offline");
    }

    private static string UnavailableMessage(string? why) => why switch
    {
        "disabled" => "La commande en ligne n'est pas ouverte dans cet établissement : demandez à un serveur.",
        "table_unknown" => "Cette table n'existe plus : demandez à un serveur.",
        _ => "Le restaurant ne peut pas recevoir de commande en ligne pour le moment : rien n'a été envoyé. Réessayez dans un instant ou demandez à un serveur.",
    };

    private async Task<BranchQrSettings> EnsureSettingsAsync(Guid organizationId, Guid businessId, Guid branchId, DateTimeOffset now, CancellationToken ct)
    {
        await db.Database.ExecuteSqlAsync($"""
            INSERT INTO branch_qr_settings (organization_id, business_id, branch_id, enabled, mode, version, updated_at, inbox_seq, delivered_seq)
            VALUES ({organizationId}, {businessId}, {branchId}, false, 'approval', 1, {now}, 0, 0)
            ON CONFLICT (branch_id) DO NOTHING
            """, ct);
        return await db.BranchQrSettings.AsNoTracking().SingleAsync(s => s.BranchId == branchId, ct);
    }

    private sealed record FloorTable(string Id, int Number, string Space);

    private async Task<SyncFloor?> FloorAsync(Guid branchId, CancellationToken ct)
    {
        var layout = await db.BranchFloors.AsNoTracking().Where(f => f.BranchId == branchId).Select(f => f.Layout).SingleOrDefaultAsync(ct);
        return layout is null ? null : JsonSerializer.Deserialize<SyncFloor>(layout, SyncProtocol.Json);
    }

    private async Task<FloorTable?> TableAsync(Guid branchId, string tableId, CancellationToken ct)
    {
        var floor = await FloorAsync(branchId, ct);
        var table = floor?.Tables.FirstOrDefault(t => t.Id == tableId);
        return table is null ? null : new FloorTable(table.Id, table.Number, floor!.Spaces.FirstOrDefault(s => s.Id == table.SpaceId)?.Name ?? "");
    }

    private async Task<bool> TableExistsAsync(Guid branchId, string tableId, CancellationToken ct) => await TableAsync(branchId, tableId, ct) is not null;

    private async Task IssueAsync(Guid organizationId, Guid businessId, Guid branchId, string tableId, DateTimeOffset now, CancellationToken ct)
    {
        var code = Base64Url(RandomNumberGenerator.GetBytes(16));
        var id = Guid.CreateVersion7();
        db.QrTableCodes.Add(new QrTableCode
        {
            OrganizationId = organizationId, BusinessId = businessId, BranchId = branchId, Id = id, TableId = tableId, CodeHash = HashCode(code),
            SealedCode = keys.Protect(Encoding.UTF8.GetBytes(code), CodePurpose, id), CreatedAt = now,
        });
        await db.SaveChangesAsync(ct);
    }

    private async Task<int> RevokeCodesAsync(Guid branchId, string tableId, DateTimeOffset now, CancellationToken ct)
    {
        var codes = await db.QrTableCodes.Where(c => c.BranchId == branchId && c.TableId == tableId && c.RevokedAt == null).Select(c => c.Id).ToListAsync(ct);
        if (codes.Count == 0)
        {
            return 0;
        }

        await db.QrTableCodes.Where(c => codes.Contains(c.Id)).ExecuteUpdateAsync(u => u.SetProperty(c => c.RevokedAt, now), ct);
        await db.QrSessions.Where(s => codes.Contains(s.TableCodeId) && s.EndedAt == null)
            .ExecuteUpdateAsync(u => u.SetProperty(s => s.EndedAt, now).SetProperty(s => s.EndedReason, "code_revoked"), ct);
        return codes.Count;
    }

    private async Task<Branch> VisibleBranchAsync(MemberAccess member, Guid businessId, Guid branchId, CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(member);
        var branch = member.Scope.CoversBranch(businessId, branchId)
            ? await db.InTenantAsync(member.OrganizationId, () => db.Branches.AsNoTracking().SingleOrDefaultAsync(b => b.Id == branchId && b.BusinessId == businessId, ct), ct)
            : null;
        return branch ?? throw OrganizationAccessFilter.NotFound();
    }

    private async Task<QrBranchInfo> BranchInfoAsync(Branch branch, CancellationToken ct)
    {
        var now = time.GetUtcNow();
        var settings = await EnsureSettingsAsync(branch.OrganizationId, branch.BusinessId, branch.Id, now, ct);
        var floor = await FloorAsync(branch.Id, ct);
        var codes = await db.QrTableCodes.AsNoTracking().Where(c => c.BranchId == branch.Id && c.RevokedAt == null).ToListAsync(ct);
        var tables = (floor?.Tables ?? []).OrderBy(t => t.Number).Select(t =>
        {
            var code = codes.FirstOrDefault(c => c.TableId == t.Id);
            var space = floor!.Spaces.FirstOrDefault(s => s.Id == t.SpaceId)?.Name ?? "";
            return code is null
                ? new QrTableInfo(t.Id, t.Number, space, null, null, null)
                : new QrTableInfo(t.Id, t.Number, space, code.Id.ToString("D"), Url(code), code.CreatedAt);
        }).ToList();
        return new QrBranchInfo(branch.Id.ToString("D"), branch.Name, new QrSettingsInfo(settings.Enabled, settings.Mode, settings.Version), settings.GatewaySeenAt,
            settings.GatewaySeenAt is { } seen && seen >= now - QrProtocol.PresenceWindow, tables);
    }

    private static Dictionary<string, string> TableOrdersOf(string? json) =>
        string.IsNullOrEmpty(json) ? [] : JsonSerializer.Deserialize<Dictionary<string, string>>(json, SyncProtocol.Json) ?? [];

    private string Url(QrTableCode code) =>
        $"{auth.PublicOrigin}{CloudHost.QrPath}/{Encoding.UTF8.GetString(keys.Unprotect(code.SealedCode, CodePurpose, code.Id))}";

    private static QrOrderInfo ToInfo(QrSubmissionRecord r) => new(r.Id.ToString("D"), r.OperationId.ToString("D"), r.Status, r.Reason, r.OrderNumber,
        JsonSerializer.Deserialize<List<QrLine>>(r.Lines, SyncProtocol.Json)!, r.TotalMinor, r.Currency, r.CustomerName, Iso(r.CreatedAt), Iso(r.UpdatedAt));

    private static string Iso(DateTimeOffset value) => value.ToString("O", CultureInfo.InvariantCulture);

    private static string Base64Url(byte[] bytes) => Convert.ToBase64String(bytes).TrimEnd('=').Replace('+', '-').Replace('/', '_');

    private static CloudException InvalidCode() => new(404, QrErrors.CodeInvalid, "Ce QR code n'est plus valide : demandez à un serveur.");

    private static CloudException Invalid(string message) => new(400, "invalid_request", message);

    [LoggerMessage(Level = LogLevel.Information, Message = "QR submission stored for branch {BranchId} ({Lines} line(s))")]
    private static partial void LogSubmitted(ILogger logger, Guid branchId, int lines);
}

/// <summary>Routes: public customer API under /v1/qr, the gateway's signed /v1/sync/qr, owner management under organizations.</summary>
public static class QrApi
{
    public const string PublicRateLimit = "qr-public";
    public const string OrderRateLimit = "qr-order";

    /// <summary>Customer requests that change something carry this header (with a same-origin Origin, checked by the guard).</summary>
    public const string RequestHeader = "X-QR-Request";

    public static void MapPublic(RouteGroupBuilder v1)
    {
        ArgumentNullException.ThrowIfNull(v1);
        // Changes need the RequestHeader and a same-origin Origin: checked by AuthApi.GuardAsync before the body is read.
        var qr = v1.MapGroup("/qr").WithTags("Customer QR ordering").AllowAnonymous().RequireRateLimiting(PublicRateLimit);

        qr.MapPost("/scan", (QrScanRequest r, HttpContext h, QrService s, CancellationToken ct) => s.ScanAsync(r, h, ct))
            .WithName("ScanQrTable").WithSummary("Opens or resumes the customer's session at the scanned table (HttpOnly cookie).")
            .Produces<QrSessionState>().ProducesErrors(403, 404);
        qr.MapGet("/session", (HttpContext h, QrService s, CancellationToken ct) => s.SessionAsync(h, ct))
            .WithName("GetQrSession").WithSummary("The customer's table, ordering availability and own submissions.")
            .Produces<QrSessionState>();
        qr.MapGet("/menu", (HttpContext h, QrService s, CancellationToken ct) => s.MenuAsync(h, ct))
            .WithName("GetQrMenu").WithSummary("QR-enabled, available products of the business, with server prices.")
            .Produces<QrMenu>();
        qr.MapPost("/orders", async (QrOrderRequest r, HttpContext h, QrService s, CancellationToken ct) => await s.SubmitAsync(r, h, ct))
            .RequireRateLimiting(OrderRateLimit)
            .WithName("SubmitQrOrder").WithSummary("Submits an order (idempotent by operationId); refused while the restaurant cannot receive it.")
            .Produces<QrOrderInfo>().ProducesErrors(403, 409);
    }

    public static void MapGateway(RouteGroupBuilder v1)
    {
        ArgumentNullException.ThrowIfNull(v1);
        v1.MapGet("/sync/qr", (long? after, int? wait, HttpContext http, QrService s, CancellationToken ct) =>
            after is null or < 0 || wait is < 0 or > QrProtocol.MaxWaitSeconds
                ? Task.FromResult<IResult>(Results.BadRequest(new CloudError("invalid_query", $"after >= 0, wait = 0..{QrProtocol.MaxWaitSeconds}.")))
                : Inbox(s, http, after.Value, wait ?? 0, ct))
            .RequireAuthorization(CloudApi.GatewayPolicy)
            .WithName("PullQrInbox").WithTags("Sync")
            .WithSummary("The authenticated gateway's QR settings and next customer submissions (long poll); records its presence.")
            .Produces<QrInbox>().Produces<CloudError>(StatusCodes.Status403Forbidden);

        v1.MapPost("/sync/qr", (QrReport report, HttpContext http, QrService s, CancellationToken ct) => s.ReportAsync(Gateway(http), report, ct))
            .RequireAuthorization(CloudApi.GatewayPolicy).InTenantOf(http => Gateway(http).OrganizationId)
            .WithName("ReportQrStatus").WithTags("Sync")
            .WithSummary("The gateway's QR decisions and preparation progress, and its tables' occupancy (idempotent).")
            .Produces<QrReportResult>().Produces<CloudError>(StatusCodes.Status403Forbidden);
    }

    public static void MapOwner(RouteGroupBuilder organization)
    {
        ArgumentNullException.ThrowIfNull(organization);
        const string qr = "/businesses/{businessId:guid}/branches/{branchId:guid}/qr";
        organization.MapGet(qr, (Guid businessId, Guid branchId, HttpContext h, QrService s, CancellationToken ct) => s.BranchAsync(Member(h), businessId, branchId, ct))
            .RequirePermission(Permissions.BranchesManage)
            .WithName("GetBranchQr").WithTags("Customer QR ordering").WithSummary("A branch's QR ordering settings, gateway presence and table codes.")
            .Produces<QrBranchInfo>();
        organization.MapPut(qr + "/settings", (Guid businessId, Guid branchId, UpdateQrSettingsRequest r, HttpContext h, QrService s, CancellationToken ct) =>
                s.UpdateSettingsAsync(Member(h), businessId, branchId, r, h, ct))
            .RequirePermission(Permissions.BranchesManage).RequireRateLimiting(AuthApi.ManageRateLimit)
            .WithName("UpdateBranchQrSettings").WithTags("Customer QR ordering").WithSummary("Enables QR ordering and chooses staff approval or automatic acceptance.")
            .Produces<QrBranchInfo>().ProducesErrors(400, 409);
        organization.MapPost(qr + "/codes", (Guid businessId, Guid branchId, HttpContext h, QrService s, CancellationToken ct) => s.GenerateAsync(Member(h), businessId, branchId, h, ct))
            .RequirePermission(Permissions.BranchesManage).RequireRateLimiting(AuthApi.ManageRateLimit)
            .WithName("GenerateBranchQrCodes").WithTags("Customer QR ordering").WithSummary("Issues a code for every table that has none.")
            .Produces<QrBranchInfo>();
        organization.MapPost(qr + "/tables/{tableId}/rotate", (Guid businessId, Guid branchId, string tableId, HttpContext h, QrService s, CancellationToken ct) =>
                s.RotateAsync(Member(h), businessId, branchId, tableId, h, ct))
            .RequirePermission(Permissions.BranchesManage).RequireRateLimiting(AuthApi.ManageRateLimit)
            .WithName("RotateTableQrCode").WithTags("Customer QR ordering").WithSummary("Replaces a table's code (the old one and its sessions stop at once).")
            .Produces<QrBranchInfo>().ProducesErrors(404);
        organization.MapPost(qr + "/tables/{tableId}/revoke", (Guid businessId, Guid branchId, string tableId, HttpContext h, QrService s, CancellationToken ct) =>
                s.RevokeAsync(Member(h), businessId, branchId, tableId, h, ct))
            .RequirePermission(Permissions.BranchesManage).RequireRateLimiting(AuthApi.ManageRateLimit)
            .WithName("RevokeTableQrCode").WithTags("Customer QR ordering").WithSummary("Disables a table's code and ends its sessions.")
            .Produces<QrBranchInfo>();
    }

    private static async Task<IResult> Inbox(QrService service, HttpContext http, long after, int wait, CancellationToken ct) =>
        Results.Ok(await service.InboxAsync(Gateway(http), after, wait, ct));

    private static GatewayPrincipal Gateway(HttpContext http) =>
        http.Items[typeof(GatewayPrincipal)] as GatewayPrincipal ?? throw new CloudException(401, "unauthorized", "Passerelle non authentifiée.");

    private static MemberAccess Member(HttpContext http) =>
        http.Items[typeof(MemberAccess)] as MemberAccess ?? throw OrganizationAccessFilter.Forbidden();
}
