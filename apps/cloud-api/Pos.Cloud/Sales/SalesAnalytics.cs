using System.Globalization;
using System.Text;
using Microsoft.EntityFrameworkCore;
using Pos.Cloud.Identity;

namespace Pos.Cloud.Sales;

// ------------------------------------------------------------------------------------------------ contracts

/// <summary>
/// Phase 2.4H (doc 29) — financial definitions, all amounts in minor units of the business currency (TND: millimes).
/// A sale is an order fully paid (<c>paid_at</c>); it is dated at its payment, in its branch's local time zone.
/// Gross = lines total; Discount = order discount; Sales = gross − discount; Refunds are dated when they are made;
/// Net = sales − refunds of the period. Orders = paid orders; average ticket = sales / orders. Cancelled orders that were
/// never paid are "Annulations" (not revenue). Discarded and merged orders are never counted.
/// </summary>
public sealed record SalesTotals(long GrossMinor, long DiscountMinor, long SalesMinor, long RefundMinor, long NetMinor, int Orders, int DiscountedOrders, int RefundedOrders,
    int Cancelled, long CancelledMinor);

public sealed record SalesBucket(string Key, long NetMinor, int Orders, long PrevNetMinor, int PrevOrders);

public sealed record SalesService(string Name, string Hours, int From, int To, long NetMinor, int Orders, long PrevNetMinor);

public sealed record SalesProduct(string ProductId, string Name, string? Category, int Quantity, long RevenueMinor);

public sealed record SalesPayment(string Method, long AmountMinor, long RefundMinor, int Count);

public sealed record SalesBranch(string BranchId, string Name, long NetMinor, int Orders, long PrevNetMinor, int PrevOrders);

public sealed record SalesOverview(string From, string To, string PrevFrom, string PrevTo, string Bucket, SalesTotals Current, SalesTotals Previous, IReadOnlyList<SalesBucket> Buckets,
    IReadOnlyList<SalesService> Services, IReadOnlyList<SalesProduct> Products, IReadOnlyList<SalesPayment> Payments, IReadOnlyList<SalesBranch> Branches,
    IReadOnlyList<OrderRow> Recent, string Currency, DateTimeOffset At);

/// <summary>
/// One order of the Ventes list. Status: done (paid), partial (paid, partly refunded), refunded (fully refunded), open
/// (not yet paid), void (cancelled before payment). Amounts: gross, discount, refund, net = gross − discount − refund.
/// </summary>
public sealed record OrderRow(string Id, string BranchId, string BranchName, int Number, string No, string Status, string At, string Date, string Mode, string Place,
    string Operator, string? TerminalId, string? TerminalName, int Items, long GrossMinor, long DiscountMinor, long RefundMinor, long NetMinor, IReadOnlyList<string> Methods,
    string? DiscountReason, string? CancelReason);

public sealed record OrderFacet(string Value, string Label, string? Sub, int Count);

public sealed record OrderPage(IReadOnlyList<OrderRow> Rows, int Total, int All, SalesTotals Summary, SalesTotals? PreviousSummary, IReadOnlyDictionary<string, IReadOnlyList<OrderFacet>> Facets);

public sealed record OrderLineView(string ProductId, string Name, long UnitPriceMinor, int Quantity, long LineTotalMinor, int SentQuantity);

public sealed record OrderPaymentView(string Method, long AmountMinor, long TenderedMinor, long ChangeMinor, string? Operator, string? Terminal, string At, string? Label);

public sealed record OrderRefundView(string Method, long AmountMinor, string Reason, string? Operator, string? ApprovedBy, string? Terminal, string At);

public sealed record OrderEventView(string At, string Kind, string Title, string Sub);

public sealed record OrderDetail(OrderRow Row, string BusinessName, string Currency, string CreatedAt, string? PaidAt, string? CancelledAt, int? Covers, string? Customer,
    IReadOnlyList<OrderLineView> Lines, IReadOnlyList<OrderPaymentView> Payments, IReadOnlyList<OrderRefundView> Refunds, string? DiscountKind, long? DiscountValue,
    string? DiscountBy, string? DiscountApprovedBy, string? CancelBy, string? CancelApprovedBy, IReadOnlyList<OrderEventView> History);

public sealed record CashSessionView(string Id, string BranchId, string BranchName, int Number, string Status, string? Terminal, string OpenedAt, string? OpenedBy, string? ClosedAt,
    string? ClosedBy, long FloatMinor, long? ExpectedMinor, long? CountedMinor, long? DifferenceMinor, string? DiffReason, string? ApprovedBy, long CashInMinor, long CashOutMinor);

/// <summary>Phase 2.4H: sales analytics, transactions, cash sessions and CSV reports of a business (sales.read / sales.export).</summary>
public sealed class SalesAnalytics(CloudDb db, TimeProvider time, Billing.EntitlementService entitlements)
{
    public const int MaxDays = 366;
    private static readonly StringComparer French = StringComparer.Create(CultureInfo.GetCultureInfo("fr-FR"), false);
    private const int MaxRows = 20_000;
    private static readonly (string Name, string Hours, int From, int To)[] Services =
        [("Petit-déjeuner", "7h – 11h", 7, 10), ("Déjeuner", "11h – 15h", 11, 14), ("Après-midi", "15h – 19h", 15, 18), ("Soirée", "19h – minuit", 19, 23)];

    private sealed record Fact(Guid Id, Guid BranchId, DateTime Local, long Gross, long Discount, long Net);

    private sealed record MoneyRow(Guid BranchId, Guid OrderId, DateTime Local, long Amount, string Method);

    private sealed record ProductRow(string ProductId, string Name, long Quantity, long Revenue);

    private sealed record CancelRow(Guid BranchId, long Total);

    private sealed record ListRow(Guid Id, Guid BranchId, int Number, string Status, DateTime Local, DateTime? PaidLocal, long Total, long Discount, long Net, long Paid, long Refunded,
        string Mode, int? TableNumber, string? SpaceName, string? CustomerName, string Operator, int Items, string? CancelReason, string? DiscountReason, string? Methods, Guid? TerminalId);

    // -------------------------------------------------------------------------------------------- overview

    public Task<SalesOverview> OverviewAsync(MemberAccess member, Guid businessId, Guid? branchId, DateOnly from, DateOnly to, DateOnly prevFrom, DateOnly prevTo, CancellationToken ct) =>
        ScopedAsync(member, businessId, branchId, async (business, branches, effective) =>
        {
            var days = Days(from, to);
            if (Days(prevFrom, prevTo) != days)
            {
                throw Bad("La période de comparaison doit avoir la même durée.");
            }

            var all = effective is null;
            var br = effective ?? Guid.Empty;
            var facts = await PaidFactsAsync(businessId, all, br, Min(from, prevFrom), Max(to, prevTo), ct);
            var refunds = await MoneyAsync("order_refunds", businessId, all, br, Min(from, prevFrom), Max(to, prevTo), ct);
            var payments = await MoneyAsync("order_payments", businessId, all, br, from, to, ct);
            var cur = facts.Where(f => In(f.Local, from, to)).ToList();
            var prev = facts.Where(f => In(f.Local, prevFrom, prevTo)).ToList();
            var curRefunds = refunds.Where(r => In(r.Local, from, to)).ToList();
            var prevRefunds = refunds.Where(r => In(r.Local, prevFrom, prevTo)).ToList();
            var cancelled = await CancelledAsync(businessId, all, br, from, to, ct);
            var prevCancelled = await CancelledAsync(businessId, all, br, prevFrom, prevTo, ct);
            var current = Totals(cur, curRefunds, cancelled);
            var previous = Totals(prev, prevRefunds, prevCancelled);

            // Buckets: hours for one day, days up to 35, weeks beyond; the previous period aligned by position.
            var kind = days == 1 ? "hour" : days <= 35 ? "day" : "week";
            var buckets = new List<SalesBucket>();
            if (kind == "hour")
            {
                var hours = cur.Select(f => f.Local.Hour).Concat(prev.Select(f => f.Local.Hour)).ToList();
                var lo = Math.Min(7, hours.Count > 0 ? hours.Min() : 7);
                var hi = Math.Max(23, hours.Count > 0 ? hours.Max() : 23);
                for (var h = lo; h <= hi; h++)
                {
                    var c = cur.Where(f => f.Local.Hour == h).ToList();
                    var p = prev.Where(f => f.Local.Hour == h).ToList();
                    buckets.Add(new SalesBucket(h.ToString(CultureInfo.InvariantCulture),
                        c.Sum(f => f.Net) - curRefunds.Where(r => r.Local.Hour == h).Sum(r => r.Amount), c.Count,
                        p.Sum(f => f.Net) - prevRefunds.Where(r => r.Local.Hour == h).Sum(r => r.Amount), p.Count));
                }
            }
            else
            {
                var step = kind == "week" ? 7 : 1;
                for (var i = 0; i < days; i += step)
                {
                    var a = from.AddDays(i);
                    var z = from.AddDays(Math.Min(days, i + step) - 1);
                    var pa = prevFrom.AddDays(i);
                    var pz = prevFrom.AddDays(Math.Min(days, i + step) - 1);
                    var c = cur.Where(f => In(f.Local, a, z)).ToList();
                    var p = prev.Where(f => In(f.Local, pa, pz)).ToList();
                    buckets.Add(new SalesBucket(a.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture),
                        c.Sum(f => f.Net) - curRefunds.Where(r => In(r.Local, a, z)).Sum(r => r.Amount), c.Count,
                        p.Sum(f => f.Net) - prevRefunds.Where(r => In(r.Local, pa, pz)).Sum(r => r.Amount), p.Count));
                }
            }

            var services = Services.Select(s => new SalesService(s.Name, s.Hours, s.From, s.To,
                cur.Where(f => f.Local.Hour >= s.From && f.Local.Hour <= s.To).Sum(f => f.Net), cur.Count(f => f.Local.Hour >= s.From && f.Local.Hour <= s.To),
                prev.Where(f => f.Local.Hour >= s.From && f.Local.Hour <= s.To).Sum(f => f.Net))).ToList();
            var categories = await CategoriesAsync(businessId, ct);
            var products = (await ProductsAsync(businessId, all, br, from, to, ct))
                .Select(p => new SalesProduct(p.ProductId, p.Name, categories.GetValueOrDefault(p.ProductId), (int)p.Quantity, p.Revenue))
                .OrderByDescending(p => p.RevenueMinor).ToList();
            var methods = payments.Select(p => p.Method).Concat(curRefunds.Select(r => r.Method)).Distinct(StringComparer.Ordinal).Order(StringComparer.Ordinal);
            var pays = methods.Select(m => new SalesPayment(m, payments.Where(p => p.Method == m).Sum(p => p.Amount), curRefunds.Where(r => r.Method == m).Sum(r => r.Amount),
                payments.Count(p => p.Method == m))).ToList();
            var perBranch = branches.Select(b => new SalesBranch(b.Id.ToString("D"), b.Name,
                cur.Where(f => f.BranchId == b.Id).Sum(f => f.Net) - curRefunds.Where(r => r.BranchId == b.Id).Sum(r => r.Amount), cur.Count(f => f.BranchId == b.Id),
                prev.Where(f => f.BranchId == b.Id).Sum(f => f.Net) - prevRefunds.Where(r => r.BranchId == b.Id).Sum(r => r.Amount), prev.Count(f => f.BranchId == b.Id))).ToList();
            var recent = (await ListAsync(businessId, all, br, from, to, branches, ct)).Where(r => r.Status is "done" or "partial" or "refunded")
                .OrderByDescending(r => r.At, StringComparer.Ordinal).Take(7).ToList();
            return new SalesOverview(Iso(from), Iso(to), Iso(prevFrom), Iso(prevTo), kind, current, previous, buckets, services, products, pays, perBranch, recent,
                business.Currency ?? "TND", time.GetUtcNow());
        }, ct);

    // -------------------------------------------------------------------------------------------- transactions

    public Task<OrderPage> OrdersAsync(MemberAccess member, Guid businessId, Guid? branchId, DateOnly from, DateOnly to, DateOnly? prevFrom, DateOnly? prevTo, string[] status,
        string[] method, string[] operators, string[] terminals, string? q, string? sort, int dir, int page, int size, CancellationToken ct) =>
        ScopedAsync(member, businessId, branchId, async (_, branches, effective) =>
        {
            var all = effective is null;
            var br = effective ?? Guid.Empty;
            var rows = await ListAsync(businessId, all, br, from, to, branches, ct);
            var query = Normalize(q);
            var searched = rows.Where(r => query.Length == 0 || Normalize(r.No).Contains(query, StringComparison.Ordinal) || r.Number.ToString(CultureInfo.InvariantCulture) == query).ToList();
            bool Match(OrderRow r, string? except) =>
                (except == "status" || status.Length == 0 || status.Contains(r.Status, StringComparer.Ordinal))
                && (except == "method" || method.Length == 0 || r.Methods.Any(m => method.Contains(m, StringComparer.Ordinal)) || r.Methods.Count > 1 && method.Contains("split", StringComparer.Ordinal))
                && (except == "operator" || operators.Length == 0 || operators.Contains(r.Operator, StringComparer.Ordinal))
                && (except == "terminal" || terminals.Length == 0 || r.TerminalId is not null && terminals.Contains(r.TerminalId, StringComparer.Ordinal));
            var filtered = searched.Where(r => Match(r, null)).ToList();
            IReadOnlyList<OrderFacet> Facet(string key, Func<OrderRow, IEnumerable<(string V, string L, string? S)>> values) =>
                [.. searched.Where(r => Match(r, key)).SelectMany(values).GroupBy(v => v.V, StringComparer.Ordinal)
                    .Select(g => new OrderFacet(g.Key, g.First().L, g.First().S, g.Count())).OrderBy(f => f.Label, StringComparer.Create(CultureInfo.GetCultureInfo("fr-FR"), false))];
            var facets = new Dictionary<string, IReadOnlyList<OrderFacet>>(StringComparer.Ordinal)
            {
                ["status"] = Facet("status", r => [(r.Status, r.Status, null)]),
                ["method"] = Facet("method", r => r.Methods.Select(m => (m, m, (string?)null)).Concat(r.Methods.Count > 1 ? [("split", "split", null)] : [])),
                ["operator"] = Facet("operator", r => [(r.Operator, r.Operator, all ? r.BranchName : null)]),
                ["terminal"] = Facet("terminal", r => r.TerminalId is null ? [] : [(r.TerminalId, r.TerminalName ?? "Caisse", all ? r.BranchName : null)]),
            };
            Comparison<OrderRow> cmp = sort switch
            {
                "amount" => (a, b) => a.NetMinor.CompareTo(b.NetMinor),
                "no" => (a, b) => string.CompareOrdinal(a.No, b.No),
                "emp" => (a, b) => French.Compare(a.Operator, b.Operator),
                _ => (a, b) => string.CompareOrdinal(a.At, b.At),
            };
            filtered.Sort((a, b) => dir * cmp(a, b) is var c && c != 0 ? c : string.CompareOrdinal(b.At, a.At));
            SalesTotals? previous = null;
            if (prevFrom is { } pf && prevTo is { } pt && query.Length == 0)
            {
                previous = Summary([.. (await ListAsync(businessId, all, br, pf, pt, branches, ct)).Where(r => Match(r, null))]);
            }

            size = Math.Clamp(size, 10, 100);
            page = Math.Max(1, page);
            return new OrderPage([.. filtered.Skip((page - 1) * size).Take(size)], filtered.Count, rows.Count, Summary(filtered), previous, facets);
        }, ct);

    public async Task<OrderDetail> OrderAsync(MemberAccess member, Guid businessId, Guid orderId, CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(member);
        return await db.InTenantAsync(member.OrganizationId, async () =>
        {
            var o = await db.Orders.AsNoTracking().Include(x => x.Lines).Include(x => x.Payments).Include(x => x.Refunds)
                .SingleOrDefaultAsync(x => x.Id == orderId && x.BusinessId == businessId, ct) ?? throw OrganizationAccessFilter.NotFound();
            if (!member.Scope.CoversBranch(businessId, o.BranchId))
            {
                throw OrganizationAccessFilter.NotFound();
            }

            var business = await db.Businesses.AsNoTracking().SingleAsync(b => b.Id == businessId, ct);
            var branch = await db.Branches.AsNoTracking().SingleAsync(b => b.Id == o.BranchId, ct);
            var tz = Zone(branch.TimeZone);
            var terminals = await db.BranchTerminals.AsNoTracking().Where(t => t.BranchId == o.BranchId).ToDictionaryAsync(t => t.Id, t => t.Name, ct);
            var row = (await ListAsync(businessId, false, o.BranchId, DateOnly.MinValue, DateOnly.MaxValue, [branch], ct, o.Id)).SingleOrDefault()
                ?? throw OrganizationAccessFilter.NotFound();
            string L(DateTimeOffset t) => LocalIso(t, tz);
            var history = new List<OrderEventView> { new(L(o.CreatedAt), "open", "Commande ouverte", Who(o.CreatedByOperatorName, o.CreatedByName) + " · " + Place(o)) };
            if (o.SubmittedAt is { } sub)
            {
                history.Add(new(L(sub), "sent", "Envoyée en préparation", $"{o.Rounds} envoi{(o.Rounds > 1 ? "s" : "")} · {o.ItemCount} article{(o.ItemCount > 1 ? "s" : "")}"));
            }

            if (o.DiscountAt is { } da && o.DiscountMinor > 0)
            {
                history.Add(new(L(da), "discount", "Remise appliquée", $"{Fmt(o.DiscountMinor)} · {o.DiscountReason}{(o.DiscountApprovedByName is { } ab ? " · autorisée par " + ab : "")}"));
            }

            history.AddRange(o.Payments.OrderBy(p => p.Seq).Select(p => new OrderEventView(L(p.At), "payment", "Encaissement",
                $"{MethodLabel(p.Method)} · {Fmt(p.AmountMinor)}{(p.OperatorName is { } n ? " · " + n : "")}")));
            history.AddRange(o.Refunds.OrderBy(r => r.Seq).Select(r => new OrderEventView(L(r.At), "refund", "Remboursement",
                $"{MethodLabel(r.Method)} · {Fmt(r.AmountMinor)} · {r.Reason}{(r.ApprovedByName is { } ab ? " · validé par " + ab : "")}")));
            if (o.CancelledAt is { } ca)
            {
                history.Add(new(L(ca), "cancel", "Commande annulée", $"{o.CancelReason}{(o.CancelApprovedByName is { } ab ? " · validée par " + ab : "")}"));
            }

            history.Sort((a, b) => string.CompareOrdinal(a.At, b.At));
            return new OrderDetail(row, business.Name, o.Currency, L(o.CreatedAt), o.PaidAt is { } pa ? L(pa) : null, o.CancelledAt is { } c2 ? L(c2) : null, o.Covers, o.CustomerName,
                [.. o.Lines.OrderBy(l => l.LineNo).Select(l => new OrderLineView(l.ProductId, l.Name, l.UnitPriceMinor, l.Quantity, l.LineTotalMinor, l.SentQuantity))],
                [.. o.Payments.OrderBy(p => p.Seq).Select(p => new OrderPaymentView(p.Method, p.AmountMinor, p.TenderedMinor, p.ChangeMinor, p.OperatorName,
                    terminals.GetValueOrDefault(p.TerminalId), L(p.At), p.Label))],
                [.. o.Refunds.OrderBy(r => r.Seq).Select(r => new OrderRefundView(r.Method, r.AmountMinor, r.Reason, r.OperatorName, r.ApprovedByName,
                    terminals.GetValueOrDefault(r.TerminalId), L(r.At)))],
                o.DiscountKind, o.DiscountValue, o.DiscountByOperatorName, o.DiscountApprovedByName, o.CancelledByOperatorName, o.CancelApprovedByName, history);
        }, ct);
    }

    // -------------------------------------------------------------------------------------------- cash sessions

    public Task<List<CashSessionView>> CashSessionsAsync(MemberAccess member, Guid businessId, Guid? branchId, DateOnly from, DateOnly to, CancellationToken ct) =>
        ScopedAsync(member, businessId, branchId, async (_, branches, effective) =>
            (await CashSessionsCoreAsync(branches, from, to, ct)).OrderByDescending(s => s.OpenedAt, StringComparer.Ordinal).ToList(), ct);

    // -------------------------------------------------------------------------------------------- CSV reports

    public static readonly IReadOnlyList<string> ReportKinds = ["orders", "products", "payments", "discounts", "cancellations", "refunds", "cash-sessions"];

    /// <summary>A report as CSV (UTF-8 with BOM, ";" separated, amounts with 3 decimals and a comma — opens as-is in a French spreadsheet).</summary>
    public Task<(string FileName, byte[] Content)> CsvAsync(MemberAccess member, Guid businessId, Guid? branchId, string kind, DateOnly from, DateOnly to, CancellationToken ct) =>
        ScopedAsync(member, businessId, branchId, async (business, branches, effective) =>
        {
            // Phase 2.5: exports are a plan feature; reading the figures on screen never is (historical data stays accessible).
            var plan = await entitlements.CurrentAsync(member.OrganizationId, ct);
            if (!plan.Has(Pos.Sync.Features.Exports))
            {
                throw new CloudException(403, "feature_unavailable", $"Les exports CSV ne sont pas inclus dans la formule {plan.PlanName}. Changez de formule depuis Abonnement.");
            }

            var all = effective is null;
            var br = effective ?? Guid.Empty;
            var csv = new StringBuilder("﻿");
            void Row(params object?[] cells) => csv.Append(string.Join(';', cells.Select(Cell))).Append("\r\n");
            switch (kind)
            {
                case "orders":
                    Row("Commande", "Date", "Heure", "Établissement", "Caisse", "Employé", "Service", "Statut", "Mode de paiement", "Brut", "Remise", "Remboursement", "Net");
                    foreach (var r in (await ListAsync(businessId, all, br, from, to, branches, ct)).OrderBy(r => r.At, StringComparer.Ordinal))
                    {
                        Row(r.No, r.Date, r.At[11..16], r.BranchName, r.TerminalName, r.Operator, r.Place, StatusLabel(r.Status), string.Join(" + ", r.Methods.Select(MethodLabel)),
                            Money(r.GrossMinor), Money(r.DiscountMinor), Money(r.RefundMinor), Money(r.Status is "open" or "void" ? 0 : r.NetMinor));
                    }

                    break;
                case "products":
                    var categories = await CategoriesAsync(businessId, ct);
                    Row("Produit", "Catégorie", "Quantité vendue", "Chiffre d’affaires (brut)");
                    foreach (var p in (await ProductsAsync(businessId, all, br, from, to, ct)).OrderByDescending(p => p.Revenue))
                    {
                        Row(p.Name, categories.GetValueOrDefault(p.ProductId), p.Quantity, Money(p.Revenue));
                    }

                    break;
                case "payments":
                case "refunds":
                    var refunds = kind == "refunds";
                    Row(refunds
                        ? ["Date", "Heure", "Établissement", "Commande", "Mode", "Montant", "Motif", "Employé", "Validé par", "Caisse"]
                        : ["Date", "Heure", "Établissement", "Commande", "Mode", "Montant", "Reçu", "Rendu", "Employé", "Caisse"]);
                    foreach (var line in await MoneyLinesAsync(refunds, businessId, all, br, from, to, branches, ct))
                    {
                        Row(line);
                    }

                    break;
                case "discounts":
                case "cancellations":
                    var discounts = kind == "discounts";
                    Row(discounts
                        ? ["Commande", "Date", "Heure", "Établissement", "Type", "Valeur", "Montant de la remise", "Motif", "Appliquée par", "Autorisée par"]
                        : ["Commande", "Date", "Heure", "Établissement", "Montant", "Motif", "Annulée par", "Validée par"]);
                    foreach (var line in await OrderEventsAsync(discounts, businessId, all, br, from, to, branches, ct))
                    {
                        Row(line);
                    }

                    break;
                case "cash-sessions":
                    Row("Session", "Établissement", "Caisse", "Ouverte le", "Par", "Clôturée le", "Par", "Fond de caisse", "Entrées", "Sorties", "Attendu", "Compté", "Écart", "Motif",
                        "Validé par");
                    foreach (var s in (await CashSessionsCoreAsync(branches, from, to, ct)).OrderBy(s => s.OpenedAt, StringComparer.Ordinal))
                    {
                        Row(s.Number, s.BranchName, s.Terminal, s.OpenedAt.Replace('T', ' ')[..16], s.OpenedBy, s.ClosedAt?.Replace('T', ' ')[..16], s.ClosedBy, Money(s.FloatMinor),
                            Money(s.CashInMinor), Money(s.CashOutMinor), s.ExpectedMinor is { } e ? Money(e) : "", s.CountedMinor is { } c ? Money(c) : "",
                            s.DifferenceMinor is { } d ? Money(d) : "", s.DiffReason, s.ApprovedBy);
                    }

                    break;
                default:
                    throw Bad("Rapport inconnu.");
            }

            var slug = Slug(business.Name);
            return ($"{kind}_{slug}_{Iso(from)}_{Iso(to)}.csv", Encoding.UTF8.GetBytes(csv.ToString()));
        }, ct);

    // -------------------------------------------------------------------------------------------- queries

    private async Task<List<CashSessionView>> CashSessionsCoreAsync(List<Branch> branches, DateOnly from, DateOnly to, CancellationToken ct)
    {
        var ids = branches.Select(b => b.Id).ToList();
        var lo = new DateTimeOffset(from.ToDateTime(TimeOnly.MinValue), TimeSpan.Zero).AddDays(-1);
        var hi = new DateTimeOffset(to.ToDateTime(TimeOnly.MinValue), TimeSpan.Zero).AddDays(2);
        var sessions = await db.CashSessions.AsNoTracking().Include(s => s.Movements).Where(s => ids.Contains(s.BranchId) && s.OpenedAt >= lo && s.OpenedAt < hi).ToListAsync(ct);
        var terminals = await db.BranchTerminals.AsNoTracking().Where(t => ids.Contains(t.BranchId)).ToListAsync(ct);
        return [.. sessions.Select(s => (s, b: branches.Single(x => x.Id == s.BranchId))).Select(x => (x.s, x.b, tz: Zone(x.b.TimeZone)))
            .Where(x => DateOnly.FromDateTime(TimeZoneInfo.ConvertTime(x.s.OpenedAt, x.tz).DateTime) is var d && d >= from && d <= to)
            .Select(x => new CashSessionView(x.s.Id.ToString("D"), x.b.Id.ToString("D"), x.b.Name, x.s.Number, x.s.Status, terminals.FirstOrDefault(t => t.Id == x.s.TerminalId)?.Name,
                LocalIso(x.s.OpenedAt, x.tz), x.s.OpenedByName, x.s.ClosedAt is { } c ? LocalIso(c, x.tz) : null, x.s.ClosedByName, x.s.FloatMinor, x.s.ExpectedMinor, x.s.CountedMinor,
                x.s.CountedMinor is { } cm && x.s.ExpectedMinor is { } em ? cm - em : null, x.s.DiffReason, x.s.ApprovedByName,
                x.s.Movements.Where(m => m.Kind == "in").Sum(m => m.AmountMinor), x.s.Movements.Where(m => m.Kind == "out").Sum(m => m.AmountMinor)))];
    }

    private Task<List<Fact>> PaidFactsAsync(Guid business, bool all, Guid branch, DateOnly from, DateOnly to, CancellationToken ct)
    {
        var (lo, hi) = Bounds(from, to);
        return db.Database.SqlQuery<Fact>($"""
            SELECT o.id AS "Id", o.branch_id AS "BranchId", (o.paid_at AT TIME ZONE b.time_zone) AS "Local", o.total_minor AS "Gross", o.discount_minor AS "Discount", o.net_minor AS "Net"
            FROM orders o JOIN branches b ON b.id = o.branch_id
            WHERE o.business_id = {business} AND ({all} OR o.branch_id = {branch}) AND o.paid_at IS NOT NULL AND o.merged_into_id IS NULL
              AND (o.paid_at AT TIME ZONE b.time_zone) >= CAST({lo} AS timestamp) AND (o.paid_at AT TIME ZONE b.time_zone) < CAST({hi} AS timestamp)
            LIMIT {MaxRows * 4}
            """).ToListAsync(ct);
    }

    private Task<List<MoneyRow>> MoneyAsync(string table, Guid business, bool all, Guid branch, DateOnly from, DateOnly to, CancellationToken ct)
    {
        var (lo, hi) = Bounds(from, to);
        FormattableString sql;
        if (table == "order_refunds")
        {
            sql = $"""
                SELECT r.branch_id AS "BranchId", r.order_id AS "OrderId", (r.at AT TIME ZONE b.time_zone) AS "Local", r.amount_minor AS "Amount", r.method AS "Method"
                FROM order_refunds r JOIN branches b ON b.id = r.branch_id
                WHERE b.business_id = {business} AND ({all} OR r.branch_id = {branch}) AND (r.at AT TIME ZONE b.time_zone) >= CAST({lo} AS timestamp) AND (r.at AT TIME ZONE b.time_zone) < CAST({hi} AS timestamp)
                """;
        }
        else
        {
            sql = $"""
                SELECT p.branch_id AS "BranchId", p.order_id AS "OrderId", (p.at AT TIME ZONE b.time_zone) AS "Local", p.amount_minor AS "Amount", p.method AS "Method"
                FROM order_payments p JOIN branches b ON b.id = p.branch_id
                WHERE b.business_id = {business} AND ({all} OR p.branch_id = {branch}) AND (p.at AT TIME ZONE b.time_zone) >= CAST({lo} AS timestamp) AND (p.at AT TIME ZONE b.time_zone) < CAST({hi} AS timestamp)
                """;
        }

        return db.Database.SqlQuery<MoneyRow>(sql).ToListAsync(ct);
    }

    private Task<List<ProductRow>> ProductsAsync(Guid business, bool all, Guid branch, DateOnly from, DateOnly to, CancellationToken ct)
    {
        var (lo, hi) = Bounds(from, to);
        return db.Database.SqlQuery<ProductRow>($"""
            SELECT l.product_id AS "ProductId", MIN(l.name) AS "Name", SUM(l.quantity)::bigint AS "Quantity", SUM(l.line_total_minor)::bigint AS "Revenue"
            FROM order_lines l JOIN orders o ON o.id = l.order_id AND o.branch_id = l.branch_id JOIN branches b ON b.id = o.branch_id
            WHERE o.business_id = {business} AND ({all} OR o.branch_id = {branch}) AND o.paid_at IS NOT NULL AND o.merged_into_id IS NULL AND l.quantity > 0
              AND (o.paid_at AT TIME ZONE b.time_zone) >= CAST({lo} AS timestamp) AND (o.paid_at AT TIME ZONE b.time_zone) < CAST({hi} AS timestamp)
            GROUP BY l.product_id
            """).ToListAsync(ct);
    }

    private Task<List<CancelRow>> CancelledAsync(Guid business, bool all, Guid branch, DateOnly from, DateOnly to, CancellationToken ct)
    {
        var (lo, hi) = Bounds(from, to);
        return db.Database.SqlQuery<CancelRow>($"""
            SELECT o.branch_id AS "BranchId", o.total_minor AS "Total"
            FROM orders o JOIN branches b ON b.id = o.branch_id
            WHERE o.business_id = {business} AND ({all} OR o.branch_id = {branch}) AND o.cancelled_at IS NOT NULL AND o.paid_at IS NULL
              AND (o.cancelled_at AT TIME ZONE b.time_zone) >= CAST({lo} AS timestamp) AND (o.cancelled_at AT TIME ZONE b.time_zone) < CAST({hi} AS timestamp)
            """).ToListAsync(ct);
    }

    /// <summary>Orders of the period (dated at payment, cancellation or creation; discarded and merged orders excluded).</summary>
    private async Task<List<OrderRow>> ListAsync(Guid business, bool all, Guid branch, DateOnly from, DateOnly to, IReadOnlyList<Branch> branches, CancellationToken ct, Guid? only = null)
    {
        var (lo, hi) = from == DateOnly.MinValue ? ("0002-01-01 00:00:00", "9998-12-31 00:00:00") : Bounds(from, to);
        var one = only is not null;
        var id = only ?? Guid.Empty;
        var rows = await db.Database.SqlQuery<ListRow>($"""
            SELECT o.id AS "Id", o.branch_id AS "BranchId", o.number AS "Number", o.status AS "Status",
                   (COALESCE(o.paid_at, o.cancelled_at, o.created_at) AT TIME ZONE b.time_zone) AS "Local", (o.paid_at AT TIME ZONE b.time_zone) AS "PaidLocal",
                   o.total_minor AS "Total", o.discount_minor AS "Discount", o.net_minor AS "Net", o.paid_minor AS "Paid", o.refunded_minor AS "Refunded",
                   o.mode AS "Mode", o.table_number AS "TableNumber", o.space_name AS "SpaceName", o.customer_name AS "CustomerName",
                   COALESCE(o.created_by_operator_name, o.submitted_by_operator_name, o.created_by_name) AS "Operator", o.item_count AS "Items",
                   o.cancel_reason AS "CancelReason", o.discount_reason AS "DiscountReason",
                   (SELECT string_agg(DISTINCT p.method, ',') FROM order_payments p WHERE p.order_id = o.id AND p.branch_id = o.branch_id) AS "Methods",
                   (SELECT p.terminal_id FROM order_payments p WHERE p.order_id = o.id AND p.branch_id = o.branch_id ORDER BY p.seq LIMIT 1) AS "TerminalId"
            FROM orders o JOIN branches b ON b.id = o.branch_id
            WHERE o.business_id = {business} AND ({all} OR o.branch_id = {branch}) AND ({!one} OR o.id = {id})
              AND o.merged_into_id IS NULL AND o.discarded_at IS NULL
              AND (COALESCE(o.paid_at, o.cancelled_at, o.created_at) AT TIME ZONE b.time_zone) >= CAST({lo} AS timestamp)
              AND (COALESCE(o.paid_at, o.cancelled_at, o.created_at) AT TIME ZONE b.time_zone) < CAST({hi} AS timestamp)
            ORDER BY 5 DESC
            LIMIT {MaxRows}
            """).ToListAsync(ct);
        var ids = branches.Select(b => b.Id).ToList();
        var terminals = await db.BranchTerminals.AsNoTracking().Where(t => ids.Contains(t.BranchId)).ToDictionaryAsync(t => (t.BranchId, t.Id), t => t.Name, ct);
        return [.. rows.Where(r => ids.Contains(r.BranchId)).Select(r =>
        {
            var b = branches.First(x => x.Id == r.BranchId);
            var status = r.PaidLocal is not null
                ? r.Refunded > 0 && r.Refunded >= r.Paid ? "refunded" : r.Refunded > 0 ? "partial" : "done"
                : r.Status == "cancelled" ? "void" : "open";
            var place = r.Mode == "dine_in" ? $"Table {r.TableNumber}{(r.SpaceName is { Length: > 0 } s ? " · " + s : "")}" : r.Mode == "takeaway" ? "À emporter" : "Comptoir";
            var methods = (r.Methods ?? "").Split(',', StringSplitOptions.RemoveEmptyEntries);
            return new OrderRow(r.Id.ToString("D"), r.BranchId.ToString("D"), b.Name, r.Number, $"{Code(b.Name)}-{r.Number.ToString("D4", CultureInfo.InvariantCulture)}", status,
                r.Local.ToString("yyyy-MM-ddTHH:mm:ss", CultureInfo.InvariantCulture), r.Local.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture), r.Mode, place,
                r.Operator, r.TerminalId?.ToString("D"), r.TerminalId is { } t ? terminals.GetValueOrDefault((r.BranchId, t)) : null, r.Items, r.Total, r.Discount,
                r.Refunded, r.Net - r.Refunded, methods, r.DiscountReason, r.CancelReason);
        })];
    }

    private async Task<List<object?[]>> MoneyLinesAsync(bool refunds, Guid business, bool all, Guid branch, DateOnly from, DateOnly to, IReadOnlyList<Branch> branches, CancellationToken ct)
    {
        var ids = branches.Select(b => b.Id).ToList();
        var lo = new DateTimeOffset(from.ToDateTime(TimeOnly.MinValue), TimeSpan.Zero).AddDays(-1);
        var hi = new DateTimeOffset(to.ToDateTime(TimeOnly.MinValue), TimeSpan.Zero).AddDays(2);
        var terminals = await db.BranchTerminals.AsNoTracking().Where(t => ids.Contains(t.BranchId)).ToListAsync(ct);
        var numbers = await db.Orders.AsNoTracking().Where(o => o.BusinessId == business && (all || o.BranchId == branch)).Select(o => new { o.Id, o.Number }).ToDictionaryAsync(o => o.Id, o => o.Number, ct);
        var lines = new List<(DateTime Local, object?[] Cells)>();
        if (refunds)
        {
            foreach (var r in await db.OrderRefunds.AsNoTracking().Where(r => ids.Contains(r.BranchId) && r.At >= lo && r.At < hi).ToListAsync(ct))
            {
                var b = branches.First(x => x.Id == r.BranchId);
                var local = TimeZoneInfo.ConvertTime(r.At, Zone(b.TimeZone)).DateTime;
                if (In(local, from, to))
                {
                    lines.Add((local, [local.ToString("dd/MM/yyyy", CultureInfo.InvariantCulture), local.ToString("HH:mm", CultureInfo.InvariantCulture), b.Name,
                        $"{Code(b.Name)}-{numbers.GetValueOrDefault(r.OrderId).ToString("D4", CultureInfo.InvariantCulture)}", MethodLabel(r.Method), Money(r.AmountMinor), r.Reason,
                        r.OperatorName, r.ApprovedByName, terminals.FirstOrDefault(t => t.Id == r.TerminalId)?.Name]));
                }
            }
        }
        else
        {
            foreach (var p in await db.OrderPayments.AsNoTracking().Where(p => ids.Contains(p.BranchId) && p.At >= lo && p.At < hi).ToListAsync(ct))
            {
                var b = branches.First(x => x.Id == p.BranchId);
                var local = TimeZoneInfo.ConvertTime(p.At, Zone(b.TimeZone)).DateTime;
                if (In(local, from, to))
                {
                    lines.Add((local, [local.ToString("dd/MM/yyyy", CultureInfo.InvariantCulture), local.ToString("HH:mm", CultureInfo.InvariantCulture), b.Name,
                        $"{Code(b.Name)}-{numbers.GetValueOrDefault(p.OrderId).ToString("D4", CultureInfo.InvariantCulture)}", MethodLabel(p.Method), Money(p.AmountMinor),
                        p.Method == "cash" ? Money(p.TenderedMinor) : "", p.Method == "cash" ? Money(p.ChangeMinor) : "", p.OperatorName,
                        terminals.FirstOrDefault(t => t.Id == p.TerminalId)?.Name]));
                }
            }
        }

        return [.. lines.OrderBy(l => l.Local).Select(l => l.Cells)];
    }

    private async Task<List<object?[]>> OrderEventsAsync(bool discounts, Guid business, bool all, Guid branch, DateOnly from, DateOnly to, IReadOnlyList<Branch> branches, CancellationToken ct)
    {
        var ids = branches.Select(b => b.Id).ToList();
        var lo = new DateTimeOffset(from.ToDateTime(TimeOnly.MinValue), TimeSpan.Zero).AddDays(-1);
        var hi = new DateTimeOffset(to.ToDateTime(TimeOnly.MinValue), TimeSpan.Zero).AddDays(2);
        var query = db.Orders.AsNoTracking().Where(o => o.BusinessId == business && ids.Contains(o.BranchId) && (all || o.BranchId == branch));
        var rows = discounts
            ? await query.Where(o => o.DiscountMinor > 0 && o.PaidAt != null && o.PaidAt >= lo && o.PaidAt < hi).ToListAsync(ct)
            : await query.Where(o => o.CancelledAt != null && o.PaidAt == null && o.CancelledAt >= lo && o.CancelledAt < hi).ToListAsync(ct);
        var lines = new List<(DateTime Local, object?[] Cells)>();
        foreach (var o in rows)
        {
            var b = branches.First(x => x.Id == o.BranchId);
            var local = TimeZoneInfo.ConvertTime(discounts ? o.PaidAt!.Value : o.CancelledAt!.Value, Zone(b.TimeZone)).DateTime;
            if (!In(local, from, to))
            {
                continue;
            }

            var no = $"{Code(b.Name)}-{o.Number.ToString("D4", CultureInfo.InvariantCulture)}";
            lines.Add((local, discounts
                ? [no, local.ToString("dd/MM/yyyy", CultureInfo.InvariantCulture), local.ToString("HH:mm", CultureInfo.InvariantCulture), b.Name,
                    o.DiscountKind == "pct" ? "Pourcentage" : "Montant", o.DiscountKind == "pct" ? $"{(o.DiscountValue ?? 0) / 1000m:0.###} %" : Money(o.DiscountValue ?? 0),
                    Money(o.DiscountMinor), o.DiscountReason, o.DiscountByOperatorName, o.DiscountApprovedByName]
                : [no, local.ToString("dd/MM/yyyy", CultureInfo.InvariantCulture), local.ToString("HH:mm", CultureInfo.InvariantCulture), b.Name, Money(o.TotalMinor),
                    o.CancelReason, o.CancelledByOperatorName, o.CancelApprovedByName]));
        }

        return [.. lines.OrderBy(l => l.Local).Select(l => l.Cells)];
    }

    private async Task<Dictionary<string, string>> CategoriesAsync(Guid business, CancellationToken ct)
    {
        var cats = await db.CatalogCategories.AsNoTracking().Where(c => c.BusinessId == business).ToDictionaryAsync(c => c.Id, c => c.Name, ct);
        return (await db.CatalogProducts.AsNoTracking().Where(p => p.BusinessId == business).Select(p => new { p.Id, p.CategoryId }).ToListAsync(ct))
            .ToDictionary(p => p.Id.ToString("D"), p => cats.GetValueOrDefault(p.CategoryId) ?? "", StringComparer.Ordinal);
    }

    /// <summary>Runs inside the member's organization; the branches visible to the member (all of the business, or the one asked).</summary>
    private Task<T> ScopedAsync<T>(MemberAccess member, Guid businessId, Guid? branchId, Func<Business, List<Branch>, Guid?, Task<T>> work, CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(member);
        if (member.Scope.BusinessId is { } scoped && scoped != businessId || member.Scope.BranchId is { } own && branchId is { } asked && own != asked)
        {
            throw OrganizationAccessFilter.NotFound();
        }

        // A branch-scoped member only ever sees their branch, even when asking for "all".
        branchId ??= member.Scope.BranchId;
        return db.InTenantAsync(member.OrganizationId, async () =>
        {
            var business = await db.Businesses.AsNoTracking().SingleOrDefaultAsync(b => b.Id == businessId, ct) ?? throw OrganizationAccessFilter.NotFound();
            var branches = await db.Branches.AsNoTracking().Where(b => b.BusinessId == businessId && (branchId == null || b.Id == branchId)).OrderBy(b => b.Name).ToListAsync(ct);
            if (branchId is not null && branches.Count == 0)
            {
                throw OrganizationAccessFilter.NotFound();
            }

            return await work(business, branches, branchId); // the effective branch: the member's own when branch-scoped
        }, ct);
    }

    // -------------------------------------------------------------------------------------------- helpers

    private static SalesTotals Totals(List<Fact> facts, List<MoneyRow> refunds, List<CancelRow> cancelled)
    {
        var sales = facts.Sum(f => f.Net);
        var refund = refunds.Sum(r => r.Amount);
        return new SalesTotals(facts.Sum(f => f.Gross), facts.Sum(f => f.Discount), sales, refund, sales - refund, facts.Count, facts.Count(f => f.Discount > 0),
            refunds.Select(r => r.OrderId).Distinct().Count(), cancelled.Count, cancelled.Sum(c => c.Total));
    }

    /// <summary>The design's summary of a list: paid orders only; their refunds belong to them (list semantics).</summary>
    private static SalesTotals Summary(List<OrderRow> rows)
    {
        var paid = rows.Where(r => r.Status is "done" or "partial" or "refunded").ToList();
        var voids = rows.Where(r => r.Status == "void").ToList();
        var sales = paid.Sum(r => r.GrossMinor - r.DiscountMinor);
        var refund = paid.Sum(r => r.RefundMinor);
        return new SalesTotals(paid.Sum(r => r.GrossMinor), paid.Sum(r => r.DiscountMinor), sales, refund, sales - refund, paid.Count, paid.Count(r => r.DiscountMinor > 0),
            paid.Count(r => r.RefundMinor > 0), voids.Count, voids.Sum(r => r.GrossMinor));
    }

    internal static TimeZoneInfo Zone(string id)
    {
        try
        {
            return TimeZoneInfo.FindSystemTimeZoneById(id);
        }
        catch (Exception ex) when (ex is TimeZoneNotFoundException or InvalidTimeZoneException)
        {
            return TimeZoneInfo.Utc;
        }
    }

    internal static bool ValidZone(string? id)
    {
        if (id is not { Length: > 0 and <= 64 })
        {
            return false;
        }

        try
        {
            TimeZoneInfo.FindSystemTimeZoneById(id);
            return true;
        }
        catch (Exception ex) when (ex is TimeZoneNotFoundException or InvalidTimeZoneException)
        {
            return false;
        }
    }

    private static string LocalIso(DateTimeOffset t, TimeZoneInfo tz) => TimeZoneInfo.ConvertTime(t, tz).DateTime.ToString("yyyy-MM-ddTHH:mm:ss", CultureInfo.InvariantCulture);

    /// <summary>
    /// Local-day bounds as text, cast to <c>timestamp</c> (without time zone) in SQL and compared with
    /// <c>instant AT TIME ZONE branch.time_zone</c>: Npgsql writes DateTime parameters as timestamptz only.
    /// </summary>
    private static (string Lo, string Hi) Bounds(DateOnly from, DateOnly to) =>
        (from.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture) + " 00:00:00", to.AddDays(1).ToString("yyyy-MM-dd", CultureInfo.InvariantCulture) + " 00:00:00");

    private static bool In(DateTime local, DateOnly from, DateOnly to) => DateOnly.FromDateTime(local) is var d && d >= from && d <= to;

    private static int Days(DateOnly from, DateOnly to) => to.DayNumber - from.DayNumber + 1;

    private static DateOnly Min(DateOnly a, DateOnly b) => a < b ? a : b;

    private static DateOnly Max(DateOnly a, DateOnly b) => a > b ? a : b;

    private static string Iso(DateOnly d) => d.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);

    /// <summary>Two letters naming a branch in order numbers ("Centre Ville" → CV, "Médina" → ME).</summary>
    internal static string Code(string name)
    {
        var words = Normalize2(name).Split(' ', StringSplitOptions.RemoveEmptyEntries).Where(w => w.Length > 2).ToList();
        var letters = words.Count >= 2 ? $"{words[0][0]}{words[^1][0]}" : words.Count == 1 ? words[0][..2] : "BR";
        return letters.ToUpperInvariant();
    }

    private static string Normalize2(string text) =>
        new string(text.Normalize(NormalizationForm.FormD).Where(c => CharUnicodeInfo.GetUnicodeCategory(c) != UnicodeCategory.NonSpacingMark).ToArray());

    private static string Normalize(string? text) =>
        new string((text ?? "").Normalize(NormalizationForm.FormD).Where(c => CharUnicodeInfo.GetUnicodeCategory(c) != UnicodeCategory.NonSpacingMark).ToArray())
            .ToLowerInvariant().Replace("n°", "", StringComparison.Ordinal).Replace("-", "", StringComparison.Ordinal).Replace(" ", "", StringComparison.Ordinal);

    private static string Slug(string name) => string.Concat(Normalize(name).Select(c => char.IsLetterOrDigit(c) ? c : '-')).Trim('-');

    internal static string MethodLabel(string method) => method switch { "cash" => "Espèces", "card" => "Carte bancaire", _ => method };

    private static string StatusLabel(string status) => status switch
    {
        "done" => "Payée", "partial" => "Remboursée en partie", "refunded" => "Remboursée", "open" => "En cours", "void" => "Annulée", _ => status,
    };

    private static string Money(long minor) => (minor / 1000m).ToString("0.000", CultureInfo.GetCultureInfo("fr-FR"));

    private static string Fmt(long minor) => Money(minor) + " DT";

    private static string Who(string? op, string name) => op ?? name;

    private static string Place(BranchOrder o) => o.Mode == "dine_in" ? $"Table {o.TableNumber}" : o.Mode == "takeaway" ? "À emporter" : "Comptoir";

    private static string Cell(object? value)
    {
        var text = value switch { null => "", IFormattable f => f.ToString(null, CultureInfo.GetCultureInfo("fr-FR")), _ => value.ToString() ?? "" };
        if (text.Length > 0 && "=+-@\t\r".Contains(text[0], StringComparison.Ordinal) && !decimal.TryParse(text, NumberStyles.Number, CultureInfo.GetCultureInfo("fr-FR"), out _))
        {
            text = "'" + text; // spreadsheet formula injection
        }

        return text.IndexOfAny([';', '"', '\n', '\r']) >= 0 ? "\"" + text.Replace("\"", "\"\"", StringComparison.Ordinal) + "\"" : text;
    }

    private static CloudException Bad(string message) => new(400, "invalid_request", message);
}
