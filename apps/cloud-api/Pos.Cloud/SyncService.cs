using System.Globalization;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Pos.Sync;

namespace Pos.Cloud;

/// <summary>An API error with its HTTP status and stable code.</summary>
public sealed class CloudException : Exception
{
    public CloudException(int statusCode, string code, string message) : base(message)
    {
        StatusCode = statusCode;
        Code = code;
    }

    public CloudException() : this(400, "bad_request", "Requête invalide.") { }

    public CloudException(string message) : this(400, "bad_request", message) { }

    public CloudException(string message, Exception innerException) : base(message, innerException)
    {
        StatusCode = 400;
        Code = "bad_request";
    }

    public int StatusCode { get; }

    public string Code { get; }
}

/// <summary>Archive times of a branch and its business, read under a share lock by the sync (doc 17).</summary>
internal sealed record ArchiveState(DateTimeOffset? Branch, DateTimeOffset? Business);

/// <summary>The authenticated gateway. Tenant, business and branch come from its credential, never from the request.</summary>
public sealed record GatewayPrincipal(Guid GatewayId, Guid OrganizationId, Guid BusinessId, Guid BranchId);

/// <summary>
/// Accepts a gateway's event batch for ITS branch, strictly in sequence order, in ONE PostgreSQL transaction:
/// lock the branch checkpoint row (serializes concurrent/retried batches of the same branch), then per event:
/// duplicate (same sequence, same id, same content) → acknowledged again, nothing re-applied; different
/// content at a known sequence → stop (conflict); gap → stop (resend from the expected sequence); valid →
/// append the event, update projections, advance the checkpoint. Commit, then answer. Nothing is acknowledged
/// before the commit, and an event is never skipped.
/// </summary>
public sealed partial class SyncService(CloudDb db, TimeProvider time, ILogger<SyncService> logger, Stock.StockCloud stock)
{
#if DEBUG
    /// <summary>Test-only fault injection (Debug builds): kill the process after the changes, before COMMIT.</summary>
    public static int CrashBeforeCommitOfBatch { get; set; }

    private static int s_batches;
#endif

    public async Task<SyncBatchResult> ProcessAsync(GatewayPrincipal gateway, SyncBatch batch, CancellationToken ct)
    {
        ValidateBatchShape(batch);
        var now = time.GetUtcNow();
        // Tenant transaction of the credential's organization: row-level security limits every statement below to it.
        await using var tx = await db.BeginTenantAsync(gateway.OrganizationId, ct);

        var state = await db.BranchSyncStates
            .FromSql($"SELECT * FROM branch_sync_states WHERE branch_id = {gateway.BranchId} FOR UPDATE")
            .SingleAsync(ct);

        // Archived branch or business (doc 17): events that occurred before the archive are still accepted (offline
        // sales being reconciled); the first later event stops the batch and stays in the gateway's outbox.
        // FOR SHARE: an archive (UPDATE of these rows) waits for in-flight batches, and later batches see it.
        var archive = await db.Database.SqlQuery<ArchiveState>($"""
            SELECT b.archived_at AS "Branch", biz.archived_at AS "Business"
            FROM branches b JOIN businesses biz ON biz.organization_id = b.organization_id AND biz.id = b.business_id
            WHERE b.id = {gateway.BranchId}
            FOR SHARE OF b, biz
            """).SingleAsync(ct);
        var archivedSince = archive.Branch is { } br && archive.Business is { } bz ? (br < bz ? br : bz) : archive.Branch ?? archive.Business;

        var outcomes = new List<SyncEventOutcome>(batch.Events.Count);
        SyncRejection? rejected = null;
        var accepted = 0;
        foreach (var e in batch.Events)
        {
            var eventId = Guid.TryParseExact(e.EventId, "D", out var parsed) ? parsed : Guid.Empty;
            if (eventId == Guid.Empty)
            {
                rejected = new(e.Sequence, SyncRejectionCodes.EventRejected, "Identifiant d'événement invalide.", null);
                break;
            }

            var hash = SyncProtocol.EventHash(e);
            if (e.Sequence <= state.LastSequence)
            {
                var existing = await db.SyncEvents.AsNoTracking()
                    .Where(x => x.BranchId == gateway.BranchId && x.Sequence == e.Sequence)
                    .Select(x => new { x.EventId, x.EventHash })
                    .SingleAsync(ct);
                if (existing.EventId == eventId && existing.EventHash == hash)
                {
                    outcomes.Add(new(e.Sequence, e.EventId, SyncOutcomeStatus.Duplicate));
                    continue;
                }

                rejected = new(e.Sequence, SyncRejectionCodes.SequenceConflict,
                    $"Le cloud détient déjà un AUTRE événement à la séquence {e.Sequence} pour cette succursale (passerelle restaurée ou remplacée ?). Réconciliation manuelle requise.", null);
                break;
            }

            if (e.Sequence != state.LastSequence + 1)
            {
                rejected = new(e.Sequence, SyncRejectionCodes.SequenceGap,
                    $"Séquence {e.Sequence} reçue, {state.LastSequence + 1} attendue.", state.LastSequence + 1);
                break;
            }

            if (await db.SyncEvents.AnyAsync(x => x.BranchId == gateway.BranchId && x.EventId == eventId, ct))
            {
                rejected = new(e.Sequence, SyncRejectionCodes.SequenceConflict,
                    $"L'événement {e.EventId} a déjà été accepté à une autre séquence. Réconciliation manuelle requise.", null);
                break;
            }

            var problem = Validate(e);
            if (problem is null && archivedSince is { } since && Timestamp(e.OccurredAt) > since)
            {
                rejected = new(e.Sequence, SyncRejectionCodes.BranchArchived,
                    "Succursale archivée : cet événement (postérieur à l'archivage) reste en attente sur la passerelle jusqu'à la restauration de la succursale.", null);
                break;
            }

            problem ??= await ApplyAsync(gateway, e, ct);
            if (problem is not null)
            {
                rejected = new(e.Sequence, SyncRejectionCodes.EventRejected, problem, null);
                break;
            }

            db.SyncEvents.Add(new SyncEventRecord
            {
                OrganizationId = gateway.OrganizationId,
                BusinessId = gateway.BusinessId,
                BranchId = gateway.BranchId,
                Sequence = e.Sequence,
                EventId = eventId,
                Type = e.Type,
                SchemaVersion = e.SchemaVersion,
                EventHash = hash,
                Payload = JsonSerializer.Serialize(e, SyncProtocol.Json),
                GatewayId = gateway.GatewayId,
                OccurredAt = Timestamp(e.OccurredAt)!.Value,
                ReceivedAt = now,
            });
            state.LastSequence = e.Sequence;
            state.LastEventAt = Timestamp(e.OccurredAt);
            await db.SaveChangesAsync(ct); // inside the transaction: later events see this one
            outcomes.Add(new(e.Sequence, e.EventId, SyncOutcomeStatus.Accepted));
            accepted++;
        }

        state.LastSyncAt = now;
        if (rejected?.Code == SyncRejectionCodes.BranchArchived)
        {
            if (state.HeldSequence != rejected.Sequence)
            {
                state.HeldSequence = rejected.Sequence;
                state.HeldSince = now;
                LogHeld(logger, gateway.BranchId, rejected.Sequence);
            }
        }
        else if (state.HeldSequence is { } held && state.LastSequence >= held)
        {
            state.HeldSequence = null; // restored and caught up: nothing is held any more
            state.HeldSince = null;
        }

        await db.GatewayCredentials.Where(g => g.Id == gateway.GatewayId).ExecuteUpdateAsync(s => s.SetProperty(g => g.LastSeenAt, now), ct);
        await db.SaveChangesAsync(ct);
#if DEBUG
        if (accepted > 0 && CrashBeforeCommitOfBatch > 0 && Interlocked.Increment(ref s_batches) == CrashBeforeCommitOfBatch)
        {
            LogFault(logger, "crash before commit");
            System.Diagnostics.Process.GetCurrentProcess().Kill();
        }
#endif
        await tx.CommitAsync(ct);

        var duplicates = outcomes.Count - accepted;
        LogBatch(logger, gateway.BranchId, gateway.GatewayId, accepted, duplicates, state.LastSequence);
        if (rejected is not null)
        {
            LogRejected(logger, gateway.BranchId, rejected.Sequence, rejected.Code, rejected.Message);
        }

        return new SyncBatchResult(state.LastSequence, outcomes, rejected);
    }

    private static void ValidateBatchShape(SyncBatch batch)
    {
        if (batch.Events is not { Count: > 0 and <= SyncProtocol.MaxBatchEvents })
        {
            throw new CloudException(400, "invalid_batch", $"Un lot contient de 1 à {SyncProtocol.MaxBatchEvents} événements.");
        }

        for (var i = 0; i < batch.Events.Count; i++)
        {
            if (batch.Events[i].Sequence < 1 || i > 0 && batch.Events[i].Sequence != batch.Events[i - 1].Sequence + 1)
            {
                throw new CloudException(400, "invalid_batch", "Les séquences d'un lot doivent être contiguës et croissantes.");
            }
        }
    }

    /// <summary>Validates an event before it is accepted. Returns the reason for rejection, or null.</summary>
    internal static string? Validate(SyncEvent e)
    {
        if (e.SchemaVersion != SyncProtocol.SchemaVersion)
        {
            return $"Version de schéma {e.SchemaVersion} non prise en charge.";
        }

        if (!SyncEventTypes.IsKnown(e.Type))
        {
            return $"Type d'événement inconnu : {Truncate(e.Type)}.";
        }

        if (Timestamp(e.OccurredAt) is null || e.TerminalId is not null && !SyncProtocol.IsId(e.TerminalId))
        {
            return "Horodatage ou terminal invalide.";
        }

        if (e.Type == SyncEventTypes.CatalogPublished)
        {
            return e.Order is null && e.PrintStations is null && e.Catalog is not null && e.CashSession is null ? ValidateCatalog(e.Catalog) : "Catalogue manquant.";
        }

        if (e.Type == SyncEventTypes.FloorPublished)
        {
            return e.Order is null && e.Catalog is null && e.CashSession is null && e.PrintStations is null && e.Floor is not null && ValidOperator(e.Operator)
                ? ValidateFloor(e.Floor) : "Plan de salle manquant.";
        }

        if (e.Type == SyncEventTypes.TerminalsPublished)
        {
            return e.Order is null && e.Catalog is null && e.CashSession is null && e.Floor is null && e.Stock is null && e.Terminals is { Count: <= 500 } list
                && list.All(t => t is not null && SyncProtocol.IsId(t.Id) && ValidText(t.Name, 80) && t.Kind is "till" or "waiter" && t.Status is "active" or "revoked"
                    && Timestamp(t.EnrolledAt) is not null && (t.RevokedAt is null || Timestamp(t.RevokedAt) is not null) && (t.LastSeenAt is null || Timestamp(t.LastSeenAt) is not null))
                ? null : "Liste des terminaux invalide.";
        }

        if (e.Terminals is not null)
        {
            return "Terminaux inattendus.";
        }

        if (e.Type == SyncEventTypes.StockChanged)
        {
            return ValidOperator(e.Operator) ? Stock.StockCloud.ValidateEvent(e) : "Opérateur invalide.";
        }

        if (e.Floor is not null || e.Stock is not null)
        {
            return "Plan de salle ou stock inattendu.";
        }

        if (SyncEventTypes.CashEvents.Contains(e.Type))
        {
            return e.Order is null && e.Catalog is null && e.PrintStations is null && e.CashSession is not null && ValidOperator(e.Operator)
                ? ValidateCash(e, e.CashSession) : "Session de caisse manquante.";
        }

        if (e.Order is null || e.Catalog is not null || e.CashSession is not null)
        {
            return "Commande manquante.";
        }

        if (e.PrintStations is { } stations && (stations.Count > 20 || stations.Any(s => !ValidText(s, 40))))
        {
            return "Postes d'impression invalides.";
        }

        var o = e.Order;
        if (!SyncProtocol.IsId(o.Id) || o.Number < 1 || o.Version < 1 || o.Status is not (SyncOrderStatus.Open or SyncOrderStatus.Submitted or SyncOrderStatus.Cancelled or SyncOrderStatus.Paid
                or SyncOrderStatus.Merged or SyncOrderStatus.Discarded)
            || o.Currency.Length != 3 || !o.Currency.All(char.IsAsciiLetterUpper)
            || o.Label is { Length: > 60 } || !ValidText(o.CreatedByName, 80) || !ValidText(o.UpdatedByName, 80)
            || o.SubmittedByName is not null && !ValidText(o.SubmittedByName, 80)
            || Timestamp(o.CreatedAt) is null || Timestamp(o.UpdatedAt) is null
            || o.Status == SyncOrderStatus.Submitted && o.SubmittedAt is null || o.Status == SyncOrderStatus.Open && o.SubmittedAt is not null
            || o.SubmittedAt is not null && Timestamp(o.SubmittedAt) is null)
        {
            return "Commande invalide.";
        }

        // Phase 2.2C (doc 20): attribution and cancellation.
        if (!ValidOperator(e.Operator) || !ValidOperator(o.CreatedByOperator) || !ValidOperator(o.SubmittedByOperator)
            || !ValidOperator(o.CancelledByOperator) || !ValidOperator(o.CancelApprovedBy)
            || (o.Status == SyncOrderStatus.Cancelled) != (o.CancelledAt is not null)
            || o.CancelledAt is not null && (Timestamp(o.CancelledAt) is null || o.CancelReason is null || !ValidText(o.CancelReason, 200))
            || o.CancelledAt is null && (o.CancelReason is not null || o.CancelledByOperator is not null || o.CancelApprovedBy is not null))
        {
            return "Attribution ou annulation invalide.";
        }

        if (e.Type == SyncEventTypes.Submit && o.Status != SyncOrderStatus.Submitted)
        {
            return "Un envoi en préparation doit produire une commande envoyée.";
        }

        if (e.Type == SyncEventTypes.CancelOrder && o.Status != SyncOrderStatus.Cancelled)
        {
            return "Une annulation doit produire une commande annulée.";
        }

        if (ValidateService(e, o) is { } serviceError)
        {
            return serviceError;
        }

        if (o.Lines.Count > SyncProtocol.MaxOrderLines || o.Lines.Select(l => l.ProductId).Distinct(StringComparer.Ordinal).Count() != o.Lines.Count)
        {
            return "Lignes de commande invalides.";
        }

        foreach (var l in o.Lines)
        {
            if (!ValidText(l.ProductId, 64) || !ValidText(l.Name, 200) || l.Quantity is < 1 or > 999 || l.UnitPriceMinor is < 0 or > 1_000_000_000
                || l.LineTotalMinor != l.UnitPriceMinor * l.Quantity || l.StationId is not null && !ValidText(l.StationId, 40)
                || l.SentQuantity is < 0 || l.SentQuantity > l.Quantity)
            {
                return $"Ligne invalide ({Truncate(l.ProductId)}).";
            }
        }

        return o.ItemCount == o.Lines.Sum(l => l.Quantity) && o.TotalMinor == o.Lines.Sum(l => l.LineTotalMinor)
            ? ValidateFinancials(e, o)
            : "Totaux de commande incohérents.";
    }

    /// <summary>
    /// Phase 2.4C (doc 24): service fields consistent with the status (merged / discarded exactly when their timestamp is set,
    /// a table only for dine-in), and each new event type producing the state it names.
    /// </summary>
    internal static string? ValidateService(SyncEvent e, SyncOrder o)
    {
        var s = o.Service;
        if (s is null)
        {
            return o.Status is SyncOrderStatus.Merged or SyncOrderStatus.Discarded || e.Type is SyncEventTypes.TransferOrder or SyncEventTypes.MergeOrder
                or SyncEventTypes.OrderMerged or SyncEventTypes.RequestBill or SyncEventTypes.DiscardOrder
                ? "Service de la commande manquant." : null;
        }

        if (s.Mode is not ("dine_in" or "takeaway" or "counter") || s.Rounds is < 0 or > 1000
            || s.TableId is not null && (s.Mode != "dine_in" || !ValidFloorId(s.TableId) || s.TableNumber is not (>= 1 and <= 999))
            || s.TableId is null && s.TableNumber is not null || s.SpaceName is not null && !ValidText(s.SpaceName, 30)
            || s.Covers is not null && (s.Covers is < 1 or > 99 || s.Mode != "dine_in")
            || s.CustomerName is not null && !ValidText(s.CustomerName, 60)
            || s.BillRequestedAt is not null && Timestamp(s.BillRequestedAt) is null
            || (o.Status == SyncOrderStatus.Merged) != (s.MergedAt is not null && s.MergedIntoId is not null && o.CancelledAt is null && o.PaidAt is null)
            || s.MergedIntoId is not null && (!SyncProtocol.IsId(s.MergedIntoId) || s.MergedIntoId == o.Id || Timestamp(s.MergedAt) is null)
            || (o.Status == SyncOrderStatus.Discarded) != (s.DiscardedAt is not null && o.CancelledAt is null && o.PaidAt is null)
            || s.DiscardedAt is not null && (Timestamp(s.DiscardedAt) is null || o.Lines.Any(l => l.SentQuantity > 0) || o.Payments is not null)
            || s.MergedAt is not null && (o.Payments is not null || o.Refunds is not null || o.Discount is not null)
            || o.Lines.Any(l => l.SentQuantity > 0) && s.Rounds == 0)
        {
            return "Service de la commande invalide.";
        }

        return e.Type switch
        {
            SyncEventTypes.OrderMerged when o.Status != SyncOrderStatus.Merged => "Une fusion doit produire une commande regroupée.",
            SyncEventTypes.DiscardOrder when o.Status != SyncOrderStatus.Discarded => "Une libération doit produire une commande libérée.",
            SyncEventTypes.TransferOrder when s.TableId is null => "Un transfert doit produire une commande à une table.",
            _ => null,
        };
    }

    /// <summary>Phase 2.4C: a floor plan — rooms and tables inside the design's 920 × 550 plan, unique ids and numbers.</summary>
    internal static string? ValidateFloor(SyncFloor f)
    {
        if (f.Revision < 1 || f.Spaces is null || f.Spaces.Count is < 1 or > 12 || f.Tables is null || f.Tables.Count > 200
            || f.Spaces.Any(s => !ValidFloorId(s.Id) || !ValidText(s.Name, 30))
            || f.Spaces.Select(s => s.Id).Distinct(StringComparer.Ordinal).Count() != f.Spaces.Count)
        {
            return "Plan de salle invalide.";
        }

        var spaces = f.Spaces.Select(s => s.Id).ToHashSet(StringComparer.Ordinal);
        return f.Tables.Any(t => !ValidFloorId(t.Id) || !spaces.Contains(t.SpaceId) || t.Shape is not ("round" or "square" or "rect")
                || t.Number is < 1 or > 999 || t.Capacity is < 1 or > 20 || t.W is < 40 or > 400 || t.H is < 40 or > 400
                || t.X < 0 || t.Y < 0 || t.X + t.W > 920 || t.Y + t.H > 550)
            || f.Tables.Select(t => t.Id).Distinct(StringComparer.Ordinal).Count() != f.Tables.Count
            || f.Tables.Select(t => t.Number).Distinct().Count() != f.Tables.Count
            ? "Tables du plan invalides."
            : null;
    }

    private static bool ValidFloorId(string? id) => id is { Length: >= 1 and <= 40 } && id.All(c => char.IsAsciiLetterOrDigit(c) || c is '-' or '_');

    /// <summary>Phase 2.4A (doc 22): discount, payments, refunds and settlement must be internally consistent, to the minor unit.</summary>
    internal static string? ValidateFinancials(SyncEvent e, SyncOrder o)
    {
        const long maxAmount = 1_000_000_000;
        var payments = o.Payments ?? [];
        var refunds = o.Refunds ?? [];
        if (o.Payments is { Count: 0 } || o.Refunds is { Count: 0 } || payments.Count > 50 || refunds.Count > 50)
        {
            return "Paiements ou remboursements invalides.";
        }

        long discount = 0;
        if (o.Discount is { } d)
        {
            if (d.Kind is not ("pct" or "amount") || d.Value < 1 || d.Value > maxAmount || d.Kind == "pct" && d.Value >= 100_000
                || !ValidText(d.Reason, 200) || !ValidOperator(d.Operator) || !ValidOperator(d.ApprovedBy) || Timestamp(d.At) is null)
            {
                return "Remise invalide.";
            }

            var expected = d.Kind == "pct" ? (long)(((Int128)o.TotalMinor * d.Value + 50_000) / 100_000) : d.Value;
            if (d.AmountMinor != Math.Min(o.TotalMinor, expected) || d.AmountMinor < 1 || d.AmountMinor >= o.TotalMinor)
            {
                return "Montant de remise incohérent.";
            }

            discount = d.AmountMinor;
        }

        for (var i = 0; i < payments.Count; i++)
        {
            var p = payments[i];
            if (!SyncProtocol.IsId(p.Id) || p.Seq != i + 1 || p.Method is not ("cash" or "card") || p.AmountMinor is < 1 or > maxAmount
                || p.ChangeMinor < 0 || p.TenderedMinor != p.AmountMinor + p.ChangeMinor || p.Method == "card" && p.ChangeMinor != 0
                || p.Allocation is not (null or "part" or "items" or "custom")
                || (p.Allocation == "part") != (p.PartIndex is not null && p.PartCount is not null)
                || p.PartCount is not null && (p.PartCount is < 2 or > 12 || p.PartIndex < 0 || p.PartIndex >= p.PartCount)
                || (p.Allocation == "items") != (p.Items is not null)
                || p.Items is not null && (p.Items.Count is < 1 or > SyncProtocol.MaxOrderLines || p.Items.Any(x => !ValidText(x.ProductId, 64) || x.Units is < 1 or > 999))
                || p.Label is not null && !ValidText(p.Label, 80) || !ValidOperator(p.Operator) || !SyncProtocol.IsId(p.TerminalId) || Timestamp(p.At) is null
                || p.CashSessionId is not null && !SyncProtocol.IsId(p.CashSessionId))
            {
                return $"Paiement invalide (n°{i + 1}).";
            }
        }

        for (var i = 0; i < refunds.Count; i++)
        {
            var r = refunds[i];
            if (!SyncProtocol.IsId(r.Id) || r.Seq != i + 1 || r.Method is not ("cash" or "card") || r.AmountMinor is < 1 or > maxAmount
                || !ValidText(r.Reason, 200) || !ValidOperator(r.Operator) || !ValidOperator(r.ApprovedBy) || !SyncProtocol.IsId(r.TerminalId) || Timestamp(r.At) is null
                || r.CashSessionId is not null && !SyncProtocol.IsId(r.CashSessionId))
            {
                return $"Remboursement invalide (n°{i + 1}).";
            }
        }

        if (payments.Select(p => p.Id).Concat(refunds.Select(r => r.Id)).Distinct(StringComparer.OrdinalIgnoreCase).Count() != payments.Count + refunds.Count)
        {
            return "Identifiants de paiement en double.";
        }

        foreach (var method in new[] { "cash", "card" })
        {
            if (refunds.Where(r => r.Method == method).Sum(r => r.AmountMinor) > payments.Where(p => p.Method == method).Sum(p => p.AmountMinor))
            {
                return "Remboursements supérieurs aux paiements.";
            }
        }

        var paid = payments.Sum(p => p.AmountMinor);
        var refunded = refunds.Sum(r => r.AmountMinor);
        if (paid - refunded > o.TotalMinor - discount)
        {
            return "Paiements supérieurs au total de la commande.";
        }

        if (o.PaidAt is not null && (Timestamp(o.PaidAt) is null || payments.Count == 0)
            || (o.Status == SyncOrderStatus.Paid) != (o.PaidAt is not null && o.CancelledAt is null)
            || o.SplitBaseMinor is < 1 or > maxAmount)
        {
            return "Règlement de la commande incohérent.";
        }

        return e.Type switch
        {
            SyncEventTypes.RecordPayment when payments.Count == 0 => "Un paiement doit figurer dans la commande.",
            SyncEventTypes.Refund when refunds.Count == 0 => "Un remboursement doit figurer dans la commande.",
            _ => null,
        };
    }

    /// <summary>
    /// Phase 2.4B (doc 23): a cash session snapshot must be internally consistent, to the millime: ordered append-only
    /// movements and counts, denomination counts that add up, and closing figures present exactly when closed.
    /// </summary>
    internal static string? ValidateCash(SyncEvent e, SyncCashSession c)
    {
        const long maxAmount = 1_000_000_000;
        if (!SyncProtocol.IsId(c.Id) || c.Number < 1 || c.Version < 1 || c.Status is not (SyncCashStatus.Open or SyncCashStatus.Closed)
            || !SyncProtocol.IsId(c.TerminalId) || !string.Equals(c.TerminalId, e.TerminalId, StringComparison.OrdinalIgnoreCase)
            || c.FloatMinor is < 0 or > maxAmount || c.OpenNote is not null && !ValidText(c.OpenNote, 80)
            || Timestamp(c.OpenedAt) is null || !ValidOperator(c.OpenedBy) || c.Movements.Count > 500 || c.Counts.Count > 100)
        {
            return "Session de caisse invalide.";
        }

        for (var i = 0; i < c.Movements.Count; i++)
        {
            var m = c.Movements[i];
            if (!SyncProtocol.IsId(m.Id) || m.Seq != i + 1 || m.Kind is not ("in" or "out") || m.AmountMinor is < 1 or > maxAmount || !ValidText(m.Reason, 200)
                || m.Note is not null && !ValidText(m.Note, 80) || !ValidOperator(m.Operator) || !ValidOperator(m.ApprovedBy)
                || !SyncProtocol.IsId(m.TerminalId) || Timestamp(m.At) is null)
            {
                return $"Mouvement de caisse invalide (n°{i + 1}).";
            }
        }

        for (var i = 0; i < c.Counts.Count; i++)
        {
            var k = c.Counts[i];
            var denominations = k.Mode == "denom" && k.Counts is { Count: > 0 and <= 20 } counts
                && counts.All(x => SyncCashDenominations.Values.ContainsKey(x.Key) && x.Value is >= 0 and <= SyncCashDenominations.MaxPieces)
                && counts.Sum(x => SyncCashDenominations.Values[x.Key] * x.Value) == k.CountedMinor;
            if (!SyncProtocol.IsId(k.Id) || k.Seq != i + 1 || !(denominations || k.Mode == "manual" && k.Counts is null)
                || k.CountedMinor is < 0 or > maxAmount || k.ExpectedMinor is < -maxAmount or > maxAmount || !ValidOperator(k.Operator)
                || !SyncProtocol.IsId(k.TerminalId) || Timestamp(k.At) is null)
            {
                return $"Comptage de caisse invalide (n°{i + 1}).";
            }
        }

        if (c.Movements.Select(m => m.Id).Concat(c.Counts.Select(k => k.Id)).Distinct(StringComparer.OrdinalIgnoreCase).Count() != c.Movements.Count + c.Counts.Count)
        {
            return "Identifiants de caisse en double.";
        }

        var closed = c.Status == SyncCashStatus.Closed;
        if (closed != (c.ClosedAt is not null) || closed != (c.ExpectedMinor is not null) || closed != (c.CountedMinor is not null) || closed != (c.Report is not null)
            || c.ClosedAt is not null && Timestamp(c.ClosedAt) is null || !ValidOperator(c.ClosedBy) || !ValidOperator(c.ApprovedBy)
            || !closed && (c.ClosedBy is not null || c.ApprovedBy is not null || c.DiffReason is not null)
            || c.DiffReason is not null && !ValidText(c.DiffReason, 200)
            || closed && (c.Counts.Count == 0 || c.CountedMinor != c.Counts[^1].CountedMinor || c.ExpectedMinor != c.Counts[^1].ExpectedMinor
                || c.CountedMinor != c.ExpectedMinor && c.DiffReason is null))
        {
            return "Clôture de caisse incohérente.";
        }

        if (c.Report is { } r && (r.OrdersCount < 0 || r.CashPayments < 0 || r.CardPayments < 0 || r.CancelledCount < 0 || r.PartialOrders < 0 || r.PendingOrders < 0
            || new[] { r.SalesMinor, r.CashSalesMinor, r.CardSalesMinor, r.RefundsMinor, r.CashRefundsMinor, r.DiscountMinor, r.CancelledMinor, r.InsMinor, r.OutsMinor, r.PartialMinor, r.PartialCashMinor }
                .Any(v => v is < 0 or > 100 * maxAmount)
            || r.InsMinor != c.Movements.Where(m => m.Kind == "in").Sum(m => m.AmountMinor) || r.OutsMinor != c.Movements.Where(m => m.Kind == "out").Sum(m => m.AmountMinor)))
        {
            return "Rapport de clôture incohérent.";
        }

        return e.Type switch
        {
            SyncEventTypes.CashSessionOpened when closed || c.Movements.Count > 0 || c.Counts.Count > 0 => "Une ouverture doit produire une session ouverte et vide.",
            SyncEventTypes.CashMovement when closed || c.Movements.Count == 0 => "Un mouvement doit figurer dans une session ouverte.",
            SyncEventTypes.CashCount when closed || c.Counts.Count == 0 => "Un comptage doit figurer dans une session ouverte.",
            SyncEventTypes.CashSessionClosed when !closed => "Une clôture doit produire une session clôturée.",
            _ => null,
        };
    }

    private static string? ValidateCatalog(IReadOnlyList<SyncProduct> products)
    {
        if (products.Count > SyncProtocol.MaxCatalogProducts || products.Select(p => p.Id).Distinct(StringComparer.Ordinal).Count() != products.Count)
        {
            return "Catalogue invalide.";
        }

        return products.All(p => ValidText(p.Id, 64) && ValidText(p.Name, 200) && ValidText(p.Category, CatalogSnapshots.MaxNameLength) && p.PriceMinor is >= 0 and <= 1_000_000_000
            && p.Currency.Length == 3 && p.Currency.All(char.IsAsciiLetterUpper) && (p.StationId is null || ValidText(p.StationId, 40)))
            ? null
            : "Produit de catalogue invalide.";
    }

    /// <summary>Updates the projections from an accepted event. Returns a rejection reason if the event contradicts them.</summary>
    private async Task<string?> ApplyAsync(GatewayPrincipal gateway, SyncEvent e, CancellationToken ct)
    {
        if (e.Type == SyncEventTypes.CatalogPublished)
        {
            var current = await db.BranchProducts.Where(p => p.BranchId == gateway.BranchId).ToDictionaryAsync(p => p.ProductId, StringComparer.Ordinal, ct);
            foreach (var p in e.Catalog!)
            {
                if (!current.Remove(p.Id, out var row))
                {
                    row = new BranchProduct { OrganizationId = gateway.OrganizationId, BusinessId = gateway.BusinessId, BranchId = gateway.BranchId, ProductId = p.Id };
                    db.BranchProducts.Add(row);
                }

                (row.Name, row.Category, row.PriceMinor, row.Currency, row.StationId, row.IsActive, row.LastSequence) =
                    (p.Name, p.Category, p.PriceMinor, p.Currency, p.StationId, p.IsActive, e.Sequence);
            }

            db.BranchProducts.RemoveRange(current.Values);
            return null;
        }

        if (e.CashSession is { } cash)
        {
            return await ApplyCashAsync(gateway, e, cash, ct);
        }

        if (e.Stock is not null)
        {
            return await stock.ApplyEventAsync(gateway, e, ct); // Phase 2.4G
        }

        if (e.Terminals is { } terminals) // Phase 2.4H: the branch's tills and waiter devices (the list replaces the previous one)
        {
            var known = await db.BranchTerminals.Where(t => t.BranchId == gateway.BranchId).ToDictionaryAsync(t => t.Id, ct);
            foreach (var t in terminals)
            {
                var id = Guid.Parse(t.Id);
                if (!known.Remove(id, out var row))
                {
                    row = new BranchTerminal { OrganizationId = gateway.OrganizationId, BusinessId = gateway.BusinessId, BranchId = gateway.BranchId, Id = id };
                    db.BranchTerminals.Add(row);
                }

                (row.Name, row.Kind, row.Status, row.EnrolledAt, row.RevokedAt, row.LastSeenAt, row.LastSequence) =
                    (t.Name, t.Kind, t.Status, Timestamp(t.EnrolledAt)!.Value, Timestamp(t.RevokedAt), Timestamp(t.LastSeenAt), e.Sequence);
            }

            db.BranchTerminals.RemoveRange(known.Values);
            return null;
        }

        if (e.Floor is { } floor)
        {
            var row = await db.BranchFloors.SingleOrDefaultAsync(x => x.BranchId == gateway.BranchId, ct);
            if (row is null)
            {
                row = new BranchFloor { OrganizationId = gateway.OrganizationId, BusinessId = gateway.BusinessId, BranchId = gateway.BranchId };
                db.BranchFloors.Add(row);
            }
            else if (floor.Revision <= row.Revision)
            {
                return $"Le plan de salle reviendrait à une révision antérieure ({floor.Revision} ≤ {row.Revision}).";
            }

            (row.Revision, row.Layout, row.TableCount, row.UpdatedAt, row.LastSequence) =
                (floor.Revision, JsonSerializer.Serialize(floor, SyncProtocol.Json), floor.Tables.Count, Timestamp(e.OccurredAt)!.Value, e.Sequence);
            return null;
        }

        var o = e.Order!;
        var orderId = Guid.Parse(o.Id);
        if (await db.Orders.AnyAsync(x => x.BranchId == gateway.BranchId && x.Number == o.Number && x.Id != orderId, ct))
        {
            return $"Le numéro de commande {o.Number} appartient déjà à une autre commande de cette succursale.";
        }

        var order = await db.Orders.Include(x => x.Lines).Include(x => x.Payments).Include(x => x.Refunds)
            .SingleOrDefaultAsync(x => x.BranchId == gateway.BranchId && x.Id == orderId, ct);
        var isNew = order is null;
        if (order is null)
        {
            order = new BranchOrder { OrganizationId = gateway.OrganizationId, BusinessId = gateway.BusinessId, BranchId = gateway.BranchId, Id = orderId };
        }
        else if (o.Version < order.Version || order.Status == SyncOrderStatus.Submitted && o.Status == SyncOrderStatus.Open
            || order.Status == SyncOrderStatus.Cancelled && o.Status != SyncOrderStatus.Cancelled
            || order.Status == SyncOrderStatus.Paid && o.Status is SyncOrderStatus.Open or SyncOrderStatus.Submitted
            || order.Status is SyncOrderStatus.Merged or SyncOrderStatus.Discarded
            || o.Lines.Any(l => (l.SentQuantity ?? 0) < (order.Lines.FirstOrDefault(x => x.ProductId == l.ProductId)?.SentQuantity ?? 0))
            || order.Lines.Any(x => x.SentQuantity > 0 && o.Lines.All(l => l.ProductId != x.ProductId)))
        {
            // Events arrive in branch order, so this means the branch history is inconsistent: never regress.
            return $"La commande n°{o.Number} reviendrait à un état antérieur (version {o.Version} < {order.Version}).";
        }

        // Financial records are checked before anything is changed: a refused event leaves the order exactly as it was.
        if (await ApplyFinancialsAsync(gateway, e, o, order, ct) is { } financialError)
        {
            return financialError;
        }

        if (isNew)
        {
            db.Orders.Add(order);
        }

        order.Number = o.Number;
        order.Label = o.Label;
        order.Status = o.Status;
        order.Version = o.Version;
        order.Currency = o.Currency;
        order.ItemCount = o.ItemCount;
        order.TotalMinor = o.TotalMinor;
        order.CreatedByName = o.CreatedByName;
        order.UpdatedByName = o.UpdatedByName;
        order.SubmittedByName = o.SubmittedByName;
        order.CreatedAt = Timestamp(o.CreatedAt)!.Value;
        order.UpdatedAt = Timestamp(o.UpdatedAt)!.Value;
        order.SubmittedAt = Timestamp(o.SubmittedAt);
        (order.CreatedByOperatorId, order.CreatedByOperatorName) = (o.CreatedByOperator?.Id, o.CreatedByOperator?.Name);
        (order.SubmittedByOperatorId, order.SubmittedByOperatorName) = (o.SubmittedByOperator?.Id, o.SubmittedByOperator?.Name);
        (order.CancelledAt, order.CancelReason) = (Timestamp(o.CancelledAt), o.CancelReason);
        (order.CancelledByOperatorId, order.CancelledByOperatorName) = (o.CancelledByOperator?.Id, o.CancelledByOperator?.Name);
        (order.CancelApprovedById, order.CancelApprovedByName) = (o.CancelApprovedBy?.Id, o.CancelApprovedBy?.Name);
        order.LastSequence = e.Sequence;
        var service = o.Service;
        order.Mode = service?.Mode ?? "counter";
        (order.TableId, order.TableNumber, order.SpaceName, order.Covers, order.CustomerName) =
            (service?.TableId, service?.TableNumber, service?.SpaceName, service?.Covers, service?.CustomerName);
        (order.BillRequestedAt, order.MergedAt, order.DiscardedAt) = (Timestamp(service?.BillRequestedAt), Timestamp(service?.MergedAt), Timestamp(service?.DiscardedAt));
        order.MergedIntoId = service?.MergedIntoId is { } into ? Guid.Parse(into) : null;
        order.Rounds = service?.Rounds ?? (o.SubmittedAt is null ? 0 : 1);

        var lines = order.Lines.ToDictionary(l => l.ProductId, StringComparer.Ordinal);
        for (var i = 0; i < o.Lines.Count; i++)
        {
            var l = o.Lines[i];
            if (!lines.Remove(l.ProductId, out var line))
            {
                line = new BranchOrderLine { BranchId = gateway.BranchId, OrderId = orderId, ProductId = l.ProductId };
                order.Lines.Add(line);
            }

            (line.LineNo, line.Name, line.UnitPriceMinor, line.Quantity, line.LineTotalMinor, line.StationId) =
                (i + 1, l.Name, l.UnitPriceMinor, l.Quantity, l.LineTotalMinor, l.StationId);
            // Pre-2.4C events omit it: a submitted order had sent everything.
            line.SentQuantity = l.SentQuantity > 0 || service is not null ? l.SentQuantity ?? 0 : o.SubmittedAt is not null ? l.Quantity : 0;
        }

        foreach (var removed in lines.Values)
        {
            order.Lines.Remove(removed);
        }

        return null;
    }

    /// <summary>
    /// Phase 2.4A: payments and refunds are append-only. Every record the cloud holds must still be in the snapshot, unchanged;
    /// new ones are added with the sequence of the event that brought them. Every check happens before the first change.
    /// Timestamps are compared and stored at PostgreSQL precision (microseconds).
    /// </summary>
    private async Task<string?> ApplyFinancialsAsync(GatewayPrincipal gateway, SyncEvent e, SyncOrder o, BranchOrder order, CancellationToken ct)
    {
        var payments = o.Payments ?? [];
        var refunds = o.Refunds ?? [];
        var incomingPayments = payments.ToDictionary(p => Guid.Parse(p.Id));
        var incomingRefunds = refunds.ToDictionary(r => Guid.Parse(r.Id));
        foreach (var held in order.Payments)
        {
            if (!incomingPayments.TryGetValue(held.Id, out var p) || !SamePayment(held, p))
            {
                return $"Le paiement n°{held.Seq} de la commande n°{o.Number} a été modifié ou supprimé (enregistrements financiers immuables).";
            }
        }

        foreach (var held in order.Refunds)
        {
            if (!incomingRefunds.TryGetValue(held.Id, out var r) || !SameRefund(held, r))
            {
                return $"Le remboursement n°{held.Seq} de la commande n°{o.Number} a été modifié ou supprimé (enregistrements financiers immuables).";
            }
        }

        var newPayments = payments.Where(p => order.Payments.All(h => h.Id != Guid.Parse(p.Id))).ToList();
        var newRefunds = refunds.Where(r => order.Refunds.All(h => h.Id != Guid.Parse(r.Id))).ToList();
        var newIds = newPayments.Select(p => Guid.Parse(p.Id)).Concat(newRefunds.Select(r => Guid.Parse(r.Id))).ToList();
        if (newIds.Count > 0 && (await db.OrderPayments.AnyAsync(x => x.BranchId == gateway.BranchId && newIds.Contains(x.Id), ct)
            || await db.OrderRefunds.AnyAsync(x => x.BranchId == gateway.BranchId && newIds.Contains(x.Id), ct)))
        {
            return $"Un identifiant de paiement de la commande n°{o.Number} appartient déjà à une autre commande.";
        }

        foreach (var p in newPayments)
        {
            order.Payments.Add(new BranchOrderPayment
            {
                BranchId = gateway.BranchId, OrderId = order.Id, Id = Guid.Parse(p.Id), Seq = p.Seq, Method = p.Method, AmountMinor = p.AmountMinor,
                TenderedMinor = p.TenderedMinor, ChangeMinor = p.ChangeMinor, Allocation = p.Allocation, PartIndex = p.PartIndex, PartCount = p.PartCount,
                Items = p.Items is null ? null : JsonSerializer.Serialize(p.Items, SyncProtocol.Json), Label = p.Label, OperatorId = p.Operator?.Id,
                OperatorName = p.Operator?.Name, TerminalId = Guid.Parse(p.TerminalId), At = Micro(Timestamp(p.At)!.Value), Sequence = e.Sequence,
                CashSessionId = p.CashSessionId is null ? null : Guid.Parse(p.CashSessionId),
            });
        }

        foreach (var r in newRefunds)
        {
            order.Refunds.Add(new BranchOrderRefund
            {
                BranchId = gateway.BranchId, OrderId = order.Id, Id = Guid.Parse(r.Id), Seq = r.Seq, Method = r.Method, AmountMinor = r.AmountMinor,
                Reason = r.Reason, OperatorId = r.Operator?.Id, OperatorName = r.Operator?.Name, ApprovedById = r.ApprovedBy?.Id,
                ApprovedByName = r.ApprovedBy?.Name, TerminalId = Guid.Parse(r.TerminalId), At = Micro(Timestamp(r.At)!.Value), Sequence = e.Sequence,
                CashSessionId = r.CashSessionId is null ? null : Guid.Parse(r.CashSessionId),
            });
        }

        var d = o.Discount;
        (order.DiscountKind, order.DiscountValue, order.DiscountMinor, order.DiscountReason) = (d?.Kind, d?.Value, d?.AmountMinor ?? 0, d?.Reason);
        (order.DiscountByOperatorId, order.DiscountByOperatorName) = (d?.Operator?.Id, d?.Operator?.Name);
        (order.DiscountApprovedById, order.DiscountApprovedByName, order.DiscountAt) = (d?.ApprovedBy?.Id, d?.ApprovedBy?.Name, Timestamp(d?.At));
        order.NetMinor = o.TotalMinor - order.DiscountMinor;
        order.PaidMinor = payments.Sum(p => p.AmountMinor);
        order.RefundedMinor = refunds.Sum(r => r.AmountMinor);
        order.PaidAt = Timestamp(o.PaidAt);
        order.SplitBaseMinor = o.SplitBaseMinor;
        return null;
    }

    /// <summary>
    /// Phase 2.4B (doc 23): state transfer of a cash session. The identity (number, till, float, opening) never changes, a
    /// closed session is final, and movements and counts are append-only: every check happens before the first change.
    /// </summary>
    private async Task<string?> ApplyCashAsync(GatewayPrincipal gateway, SyncEvent e, SyncCashSession c, CancellationToken ct)
    {
        var id = Guid.Parse(c.Id);
        if (await db.CashSessions.AnyAsync(x => x.BranchId == gateway.BranchId && x.Number == c.Number && x.Id != id, ct))
        {
            return $"Le numéro de session {c.Number} appartient déjà à une autre session de caisse de cette succursale.";
        }

        var session = await db.CashSessions.Include(x => x.Movements).Include(x => x.Counts).AsSplitQuery()
            .SingleOrDefaultAsync(x => x.BranchId == gateway.BranchId && x.Id == id, ct);
        var openedAt = Micro(Timestamp(c.OpenedAt)!.Value);
        if (session is not null)
        {
            if (session.Status == SyncCashStatus.Closed)
            {
                return $"La session de caisse n°{c.Number} est déjà clôturée (définitive).";
            }

            if (c.Version < session.Version || session.Number != c.Number || session.TerminalId != Guid.Parse(c.TerminalId)
                || session.FloatMinor != c.FloatMinor || Micro(session.OpenedAt) != openedAt)
            {
                return $"La session de caisse n°{c.Number} reviendrait à un état antérieur ou changerait d'identité.";
            }

            foreach (var held in session.Movements)
            {
                var m = c.Movements.FirstOrDefault(x => Guid.Parse(x.Id) == held.Id);
                if (m is null || m.Seq != held.Seq || m.Kind != held.Kind || m.AmountMinor != held.AmountMinor || m.Reason != held.Reason
                    || m.Note != held.Note || m.Operator?.Id != held.OperatorId || m.ApprovedBy?.Id != held.ApprovedById
                    || Guid.Parse(m.TerminalId) != held.TerminalId || Micro(Timestamp(m.At)!.Value) != Micro(held.At))
                {
                    return $"Le mouvement n°{held.Seq} de la session n°{c.Number} a été modifié ou supprimé (enregistrements de caisse immuables).";
                }
            }

            foreach (var held in session.Counts)
            {
                var k = c.Counts.FirstOrDefault(x => Guid.Parse(x.Id) == held.Id);
                if (k is null || k.Seq != held.Seq || k.Mode != held.Mode || k.CountedMinor != held.CountedMinor || k.ExpectedMinor != held.ExpectedMinor
                    || k.Operator?.Id != held.OperatorId || Guid.Parse(k.TerminalId) != held.TerminalId || Micro(Timestamp(k.At)!.Value) != Micro(held.At))
                {
                    return $"Le comptage n°{held.Seq} de la session n°{c.Number} a été modifié ou supprimé (enregistrements de caisse immuables).";
                }
            }
        }

        var newMovements = c.Movements.Where(m => session?.Movements.All(h => h.Id != Guid.Parse(m.Id)) ?? true).ToList();
        var newCounts = c.Counts.Where(k => session?.Counts.All(h => h.Id != Guid.Parse(k.Id)) ?? true).ToList();
        var newIds = newMovements.Select(m => Guid.Parse(m.Id)).Concat(newCounts.Select(k => Guid.Parse(k.Id))).ToList();
        if (newIds.Count > 0 && (await db.CashMovements.AnyAsync(x => x.BranchId == gateway.BranchId && newIds.Contains(x.Id), ct)
            || await db.CashCounts.AnyAsync(x => x.BranchId == gateway.BranchId && newIds.Contains(x.Id), ct)))
        {
            return $"Un identifiant de la session de caisse n°{c.Number} appartient déjà à une autre session.";
        }

        if (session is null)
        {
            session = new BranchCashSession
            {
                OrganizationId = gateway.OrganizationId, BusinessId = gateway.BusinessId, BranchId = gateway.BranchId, Id = id, Number = c.Number,
                TerminalId = Guid.Parse(c.TerminalId), FloatMinor = c.FloatMinor, OpenNote = c.OpenNote, OpenedAt = openedAt,
                OpenedById = c.OpenedBy?.Id, OpenedByName = c.OpenedBy?.Name,
            };
            db.CashSessions.Add(session);
        }

        foreach (var m in newMovements)
        {
            session.Movements.Add(new BranchCashMovement
            {
                BranchId = gateway.BranchId, SessionId = id, Id = Guid.Parse(m.Id), Seq = m.Seq, Kind = m.Kind, AmountMinor = m.AmountMinor, Reason = m.Reason,
                Note = m.Note, OperatorId = m.Operator?.Id, OperatorName = m.Operator?.Name, ApprovedById = m.ApprovedBy?.Id, ApprovedByName = m.ApprovedBy?.Name,
                TerminalId = Guid.Parse(m.TerminalId), At = Micro(Timestamp(m.At)!.Value), Sequence = e.Sequence,
            });
        }

        foreach (var k in newCounts)
        {
            session.Counts.Add(new BranchCashCount
            {
                BranchId = gateway.BranchId, SessionId = id, Id = Guid.Parse(k.Id), Seq = k.Seq, Mode = k.Mode,
                Counts = k.Counts is null ? null : JsonSerializer.Serialize(k.Counts, SyncProtocol.Json), CountedMinor = k.CountedMinor,
                ExpectedMinor = k.ExpectedMinor, OperatorId = k.Operator?.Id, OperatorName = k.Operator?.Name, TerminalId = Guid.Parse(k.TerminalId),
                At = Micro(Timestamp(k.At)!.Value), Sequence = e.Sequence,
            });
        }

        (session.Status, session.Version, session.LastSequence) = (c.Status, c.Version, e.Sequence);
        (session.ClosedAt, session.ClosedById, session.ClosedByName) = (c.ClosedAt is null ? null : Micro(Timestamp(c.ClosedAt)!.Value), c.ClosedBy?.Id, c.ClosedBy?.Name);
        (session.ExpectedMinor, session.CountedMinor, session.DiffReason) = (c.ExpectedMinor, c.CountedMinor, c.DiffReason);
        (session.ApprovedById, session.ApprovedByName) = (c.ApprovedBy?.Id, c.ApprovedBy?.Name);
        session.Report = c.Report is null ? null : JsonSerializer.Serialize(c.Report, SyncProtocol.Json);
        return null;
    }

    private static bool SamePayment(BranchOrderPayment h, SyncPayment p) =>
        h.Seq == p.Seq && h.Method == p.Method && h.AmountMinor == p.AmountMinor && h.TenderedMinor == p.TenderedMinor && h.ChangeMinor == p.ChangeMinor
        && h.Allocation == p.Allocation && h.PartIndex == p.PartIndex && h.PartCount == p.PartCount && h.Label == p.Label && h.OperatorId == p.Operator?.Id
        && h.TerminalId == Guid.Parse(p.TerminalId) && Micro(h.At) == Micro(Timestamp(p.At)!.Value) && h.CashSessionId == CashId(p.CashSessionId);

    private static bool SameRefund(BranchOrderRefund h, SyncRefund r) =>
        h.Seq == r.Seq && h.Method == r.Method && h.AmountMinor == r.AmountMinor && h.Reason == r.Reason && h.OperatorId == r.Operator?.Id
        && h.ApprovedById == r.ApprovedBy?.Id && h.TerminalId == Guid.Parse(r.TerminalId) && Micro(h.At) == Micro(Timestamp(r.At)!.Value)
        && h.CashSessionId == CashId(r.CashSessionId);

    private static Guid? CashId(string? id) => id is null ? null : Guid.Parse(id);

    private static DateTimeOffset Micro(DateTimeOffset t) => new(t.UtcTicks - (t.UtcTicks % 10), TimeSpan.Zero);

    internal static DateTimeOffset? Timestamp(string? value) =>
        DateTimeOffset.TryParse(value, CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal, out var t) ? t.ToUniversalTime() : null;

    private static bool ValidOperator(SyncOperator? op) => op is null || SyncProtocol.IsId(op.Id) && ValidText(op.Name, 80);


    private static bool ValidText(string? value, int max) => value is { Length: > 0 } && value.Length <= max && !value.Any(char.IsControl);

    private static string Truncate(string value) => value.Length <= 40 ? value : value[..40];

    [LoggerMessage(Level = LogLevel.Information, Message = "Sync batch for branch {BranchId} from gateway {GatewayId}: {Accepted} accepted, {Duplicates} duplicates (already applied, not re-applied), last sequence {LastSequence}")]
    private static partial void LogBatch(ILogger logger, Guid branchId, Guid gatewayId, int accepted, int duplicates, long lastSequence);

    [LoggerMessage(Level = LogLevel.Warning, Message = "Sync for branch {BranchId} stopped at sequence {Sequence}: {Code} {Reason}")]
    private static partial void LogRejected(ILogger logger, Guid branchId, long sequence, string code, string reason);

    [LoggerMessage(Level = LogLevel.Warning, Message = "Branch {BranchId} is archived: its gateway holds events from sequence {Sequence} (kept in its outbox until restore)")]
    private static partial void LogHeld(ILogger logger, Guid branchId, long sequence);

#if DEBUG
    [LoggerMessage(Level = LogLevel.Critical, Message = "FAULT INJECTION: {Fault}")]
    internal static partial void LogFault(ILogger logger, string fault);
#endif
}
