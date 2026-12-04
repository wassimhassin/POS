using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.Data.Sqlite;
using Microsoft.Extensions.Logging;
using Pos.Core.Gateway;
using Pos.Sync;

namespace Pos.Gateway;

/// <summary>
/// Phase 2.4G (doc 28): stock per product, the gateway being the authority (it keeps working on the LAN without internet).
/// <list type="bullet">
/// <item>Every change is one SQLite transaction under the branch writer lock: the quantities, an append-only movement
/// (prev + delta = next, never below 0), the idempotency record of the operation and a <c>stock_changed</c> outbox event
/// for the cloud commit together.</item>
/// <item>A sale is deducted when its order is fully paid, inside the payment's transaction, once per order and product
/// (unique index): replays, retries and recoveries cannot deduct twice. Orders cancelled or discarded before payment are
/// never deducted; refunds never restock by themselves (an explicit "Entrée · Retour en stock" does).</item>
/// <item>Units on active unpaid orders are reserved; with the branch's oversell policy on (default), an order line can
/// not grow beyond what is available (tills, phones and accepted QR orders alike).</item>
/// <item>Sensitive changes (adjustments, withdrawals of 10 or more, tracking settings, inventory validation) need
/// <c>stock.adjust</c> or a manager's single-use approval.</item>
/// </list>
/// </summary>
public sealed partial class StockService(GatewayStore store, ILogger<StockService> logger)
{
    private const int RecentMovements = 300;
    private const string ActiveOrder = "o.cancelled_at IS NULL AND o.paid_at IS NULL AND o.merged_at IS NULL AND o.discarded_at IS NULL";

    /// <summary>Called after a committed change (terminals and phones reload; the cloud sync is woken).</summary>
    public Action<long>? Changed { get; set; }

    public Action? OutboxAppended { get; set; }

    // ------------------------------------------------------------------------------------------------ reads

    public StockSnapshot Snapshot()
    {
        using var connection = store.Database.OpenConnection();
        using var tx = connection.BeginTransaction(deferred: true);
        var (revision, block) = State(connection, tx);
        var items = Items(connection, tx, null);
        var movements = Movements(connection, tx, $"ORDER BY m.seq DESC LIMIT {RecentMovements}");
        var inventories = Inventories(connection, tx);
        tx.Commit();
        return new StockSnapshot(revision, block, items, movements, inventories.FirstOrDefault(i => i.Status == "draft"),
            [.. inventories.Where(i => i.Status == "validated").Take(30)]);
    }

    /// <summary>Tracked products only, with their reservations (phones, the order view's tiles).</summary>
    public StockAvailability Availability()
    {
        using var connection = store.Database.OpenConnection();
        using var tx = connection.BeginTransaction(deferred: true);
        var (revision, block) = State(connection, tx);
        var items = Items(connection, tx, null).Where(i => i.Tracked).ToList();
        tx.Commit();
        return new StockAvailability(revision, block, items);
    }

    public long Revision()
    {
        using var connection = store.Database.OpenConnection();
        return State(connection, null).Revision;
    }

    // ------------------------------------------------------------------------------------------------ manual changes

    /// <summary>A manual entry, withdrawal or adjustment (reason mandatory, operator recorded).</summary>
    public StockItemInfo Move(TerminalSession session, OperatorRef? actor, bool actorMayAdjust, Func<OperatorRef>? approve, StockMoveRequest request)
    {
        ArgumentNullException.ThrowIfNull(session);
        ArgumentNullException.ThrowIfNull(request);
        RequireOperation(request.OperationId);
        var (kind, quantity, reason, note) = ValidMove(request.Kind, request.Quantity, request.Reason, request.Note);
        return Run<StockItemInfo>(request.OperationId, request with { ApprovalToken = null }, session.TerminalId, actor, (connection, tx, now) =>
        {
            var item = RequireTracked(connection, tx, request.ProductId);
            var approver = StockRules.IsSensitive(kind, quantity) && !actorMayAdjust ? RequireApproval(approve) : null;
            var movement = Record(connection, tx, item, kind, Delta(kind, quantity, item.Quantity), reason, note, actor, approver, null, null, null,
                request.OperationId, null, now);
            return (Load(connection, tx, request.ProductId), [movement], [request.ProductId], (string?)null);
        });
    }

    /// <summary>Tracking, threshold and unit (sensitive: <c>stock.adjust</c> or approval).</summary>
    public StockItemInfo Settings(TerminalSession session, OperatorRef? actor, bool actorMayAdjust, Func<OperatorRef>? approve, StockSettingsRequest request)
    {
        ArgumentNullException.ThrowIfNull(session);
        ArgumentNullException.ThrowIfNull(request);
        RequireOperation(request.OperationId);
        ValidSettings(request.Threshold, request.Unit);
        return Run<StockItemInfo>(request.OperationId, request with { ApprovalToken = null }, session.TerminalId, actor, (connection, tx, now) =>
        {
            RequireProduct(connection, tx, request.ProductId);
            if (!actorMayAdjust)
            {
                RequireApproval(approve);
            }

            ApplySettings(connection, tx, request.ProductId, request.Tracked, request.Threshold, request.Unit, now);
            return (Load(connection, tx, request.ProductId), [], [request.ProductId], (string?)null);
        });
    }

    // ------------------------------------------------------------------------------------------------ inventory

    public StockInventoryInfo StartInventory(TerminalSession session, OperatorRef? actor, StockInventoryStartRequest request)
    {
        ArgumentNullException.ThrowIfNull(session);
        ArgumentNullException.ThrowIfNull(request);
        RequireOperation(request.OperationId);
        var scope = string.IsNullOrWhiteSpace(request.Scope) ? "all" : request.Scope.Trim();
        return RunInventory(request.OperationId, request, (connection, tx, now) =>
        {
            if (Scalar(connection, tx, "SELECT COUNT(*) FROM stock_inventories WHERE status = 'draft';") > 0)
            {
                throw new GatewayException(409, "inventory_open", "Un inventaire est déjà en cours sur cette succursale : reprenez-le ou abandonnez-le.");
            }

            var inScope = Items(connection, tx, null).Count(i => i.Tracked && (scope == "all" || i.Category == scope));
            if (inScope == 0)
            {
                throw new GatewayException(409, "inventory_empty", "Aucun produit suivi dans ce périmètre.");
            }

            var number = Scalar(connection, tx, "SELECT COALESCE(MAX(number), 0) + 1 FROM stock_inventories;");
            var id = $"INV-{number.ToString("D4", CultureInfo.InvariantCulture)}";
            using var insert = GatewayStore.Command(connection, tx, """
                INSERT INTO stock_inventories (id, number, status, scope, scope_name, started_at, started_by) VALUES ($id, $n, 'draft', $scope, $name, $now, $by);
                """);
            insert.Parameters.AddWithValue("$id", id);
            insert.Parameters.AddWithValue("$n", number);
            insert.Parameters.AddWithValue("$scope", scope);
            insert.Parameters.AddWithValue("$name", scope == "all" ? "Tous les produits suivis" : scope);
            insert.Parameters.AddWithValue("$now", now);
            insert.Parameters.AddWithValue("$by", (object?)actor?.Name ?? DBNull.Value);
            insert.ExecuteNonQuery();
            return id;
        });
    }

    /// <summary>Records a counted quantity in the draft (any till of the branch; the last count of a product wins).</summary>
    public StockInventoryInfo Count(StockInventoryCountRequest request)
    {
        ArgumentNullException.ThrowIfNull(request);
        if (request.Counted is < 0 or > StockRules.MaxQuantity)
        {
            throw new GatewayException(400, "invalid_quantity", $"Quantité comptée invalide (0 à {StockRules.MaxQuantity}).");
        }

        lock (store.WriteLock)
        {
            using var connection = store.Database.OpenConnection();
            using var tx = connection.BeginTransaction();
            var draft = Draft(connection, tx, request.InventoryId);
            var item = Items(connection, tx, request.ProductId).SingleOrDefault();
            if (item is not { Tracked: true } || draft.Scope != "all" && item.Category != draft.Scope)
            {
                throw new GatewayException(409, "inventory_scope", "Ce produit ne fait pas partie de l'inventaire en cours.");
            }

            var counts = new Dictionary<string, int>(draft.Counts, StringComparer.Ordinal);
            if (request.Counted is { } n)
            {
                counts[request.ProductId] = n;
            }
            else
            {
                counts.Remove(request.ProductId);
            }

            using var update = GatewayStore.Command(connection, tx, "UPDATE stock_inventories SET counts_json = $c WHERE id = $id AND status = 'draft';");
            update.Parameters.AddWithValue("$c", JsonSerializer.Serialize(counts, GatewayProtocol.Json));
            update.Parameters.AddWithValue("$id", draft.Id);
            update.ExecuteNonQuery();
            Bump(connection, tx);
            tx.Commit();
        }

        Notify();
        return Inventory(request.InventoryId);
    }

    /// <summary>Applies every counted difference as an "Inventaire" movement (sensitive) and closes the draft.</summary>
    public StockInventoryInfo ValidateInventory(TerminalSession session, OperatorRef? actor, bool actorMayAdjust, Func<OperatorRef>? approve, StockInventoryCloseRequest request)
    {
        ArgumentNullException.ThrowIfNull(session);
        ArgumentNullException.ThrowIfNull(request);
        RequireOperation(request.OperationId);
        var result = Run<StockInventoryInfo>(request.OperationId, request with { ApprovalToken = null }, session.TerminalId, actor, (connection, tx, now) =>
        {
            var draft = Draft(connection, tx, request.InventoryId);
            var approver = actorMayAdjust ? null : RequireApproval(approve);
            var validator = approver?.Name ?? actor?.Name;
            var inScope = Items(connection, tx, null).Where(i => i.Tracked && (draft.Scope == "all" || i.Category == draft.Scope)).ToList();
            if (!inScope.Any(i => draft.Counts.ContainsKey(i.ProductId)))
            {
                throw new GatewayException(409, "inventory_uncounted", "Comptez au moins un produit avant de valider.");
            }

            var movements = new List<SyncStockMovement>();
            var lines = new List<StockInventoryLine>();
            foreach (var item in inScope.Where(i => draft.Counts.TryGetValue(i.ProductId, out var c) && c != i.Quantity))
            {
                var counted = draft.Counts[item.ProductId];
                lines.Add(new StockInventoryLine(item.ProductId, item.Name, item.Quantity, counted, counted - item.Quantity));
                movements.Add(Record(connection, tx, item, StockKinds.Inventory, counted - item.Quantity, $"Inventaire {draft.Id}", null, actor, approver,
                    draft.Id, null, null, request.OperationId, draft.Id, now));
            }

            using var close = GatewayStore.Command(connection, tx, """
                UPDATE stock_inventories SET status = 'validated', closed_at = $now, validated_by = $by, lines_json = $lines, total = $total, counted = $counted
                WHERE id = $id AND status = 'draft';
                """);
            close.Parameters.AddWithValue("$now", now);
            close.Parameters.AddWithValue("$by", (object?)validator ?? DBNull.Value);
            close.Parameters.AddWithValue("$lines", JsonSerializer.Serialize(lines, GatewayProtocol.Json));
            close.Parameters.AddWithValue("$total", inScope.Count);
            close.Parameters.AddWithValue("$counted", inScope.Count(i => draft.Counts.ContainsKey(i.ProductId)));
            close.Parameters.AddWithValue("$id", draft.Id);
            close.ExecuteNonQuery();
            return (Inventory(connection, tx, draft.Id), movements, [.. lines.Select(l => l.ProductId)], draft.Id);
        });
        LogInventory(logger, result.Id, result.Lines.Count);
        return result;
    }

    /// <summary>Abandons the draft: no stock changes; the record is kept as discarded.</summary>
    public StockInventoryInfo DiscardInventory(TerminalSession session, OperatorRef? actor, StockInventoryCloseRequest request)
    {
        ArgumentNullException.ThrowIfNull(session);
        ArgumentNullException.ThrowIfNull(request);
        RequireOperation(request.OperationId);
        return Run<StockInventoryInfo>(request.OperationId, request with { ApprovalToken = null }, session.TerminalId, actor, (connection, tx, now) =>
        {
            var draft = Draft(connection, tx, request.InventoryId);
            using var close = GatewayStore.Command(connection, tx, "UPDATE stock_inventories SET status = 'discarded', closed_at = $now, validated_by = $by WHERE id = $id AND status = 'draft';");
            close.Parameters.AddWithValue("$now", now);
            close.Parameters.AddWithValue("$by", (object?)actor?.Name ?? DBNull.Value);
            close.Parameters.AddWithValue("$id", draft.Id);
            close.ExecuteNonQuery();
            return (Inventory(connection, tx, draft.Id), [], [], (string?)null);
        });
    }

    // ------------------------------------------------------------------------------------------------ orders (inside their transaction)

    /// <summary>
    /// Refuses an order line growing beyond the available stock (oversell policy on): another order's reservations count,
    /// this order's own current units do not. Lines that do not grow are never refused (an existing order stays editable).
    /// </summary>
    internal static void CheckOversell(SqliteConnection connection, SqliteTransaction tx, string? orderId, IReadOnlyList<SharedOrderLine> current,
        IReadOnlyList<OrderLineQuantity> wanted)
    {
        if (State(connection, tx).Block is false)
        {
            return;
        }

        var growing = wanted.Where(w => w.Quantity > (current.FirstOrDefault(l => l.ProductId == w.ProductId)?.Quantity ?? 0)).ToList();
        if (growing.Count == 0)
        {
            return;
        }

        var reserved = Reserved(connection, tx);
        foreach (var line in growing)
        {
            var item = Items(connection, tx, line.ProductId).SingleOrDefault();
            if (item is not { Tracked: true })
            {
                continue;
            }

            var own = current.FirstOrDefault(l => l.ProductId == line.ProductId)?.Quantity ?? 0;
            var others = reserved.GetValueOrDefault(line.ProductId) - (orderId is null ? 0 : own);
            var free = Math.Max(0, item.Quantity - others);
            if (line.Quantity > free)
            {
                throw new GatewayException(409, "stock_insufficient", free == 0
                    ? $"« {item.Name} » : rupture de stock."
                    : $"« {item.Name} » : plus que {free} {Unit(item.Unit, free)} disponible{(free > 1 ? "s" : "")}.");
            }
        }
    }

    /// <summary>
    /// Deducts a fully paid order's tracked products (once per order and product, enforced by a unique index). A shortfall
    /// is recorded on the movement (the quantity never goes below 0) for the staff to check.
    /// </summary>
    internal static bool DeductSale(SqliteConnection connection, SqliteTransaction tx, string orderId, string operationId, OperatorRef? actor, string terminalId, string now)
    {
        var lines = new List<(string ProductId, int Quantity)>();
        int number;
        using (var q = GatewayStore.Command(connection, tx, "SELECT number FROM shared_orders WHERE id = $id;"))
        {
            q.Parameters.AddWithValue("$id", orderId);
            number = Convert.ToInt32(q.ExecuteScalar(), CultureInfo.InvariantCulture);
        }

        using (var q = GatewayStore.Command(connection, tx, "SELECT product_id, quantity FROM shared_order_lines WHERE order_id = $id AND quantity > 0;"))
        {
            q.Parameters.AddWithValue("$id", orderId);
            using var r = q.ExecuteReader();
            while (r.Read())
            {
                lines.Add((r.GetString(0), r.GetInt32(1)));
            }
        }

        var movements = new List<SyncStockMovement>();
        foreach (var (productId, quantity) in lines)
        {
            var item = Items(connection, tx, productId).SingleOrDefault();
            if (item is not { Tracked: true } || Scalar(connection, tx, "SELECT COUNT(*) FROM stock_movements WHERE kind = 'sale' AND order_id = $o AND product_id = $p;",
                ("$o", orderId), ("$p", productId)) > 0)
            {
                continue;
            }

            var next = Math.Max(0, item.Quantity - quantity);
            var short_ = quantity - (item.Quantity - next);
            movements.Add(Record(connection, tx, item, StockKinds.Sale, next - item.Quantity, $"Commande n° {number.ToString("D3", CultureInfo.InvariantCulture)}",
                short_ > 0 ? $"Stock insuffisant · {short_} non déduit{(short_ > 1 ? "s" : "")}, à vérifier" : null, actor, null,
                $"order:{orderId}", orderId, null, operationId, null, now));
        }

        if (movements.Count == 0)
        {
            return false;
        }

        Publish(connection, tx, SyncProtocol.DerivedEventId(operationId, SyncEventTypes.StockChanged), terminalId, actor, movements,
            [.. movements.Select(m => m.ProductId)], null, null, null, now);
        return true;
    }

    // ------------------------------------------------------------------------------------------------ cloud commands

    public long CommandCursor()
    {
        using var connection = store.Database.OpenConnection();
        return Scalar(connection, null, "SELECT command_cursor FROM stock_state WHERE id = 1;");
    }

    /// <summary>
    /// Applies a command from the Owner Dashboard (idempotent by its id) and advances the cursor in the same transaction. A
    /// refused command is reported back (event with the reason) and never retried.
    /// </summary>
    public void ApplyCommand(StockCommand command)
    {
        ArgumentNullException.ThrowIfNull(command);
        var by = new OperatorRef("owner", $"{Truncate(command.ByName, 60)} (tableau de bord)");
        lock (store.WriteLock)
        {
            using var connection = store.Database.OpenConnection();
            using var tx = connection.BeginTransaction();
            GatewayStore.RequireNormal(connection, tx);
            var now = store.Now();
            var done = Scalar(connection, tx, "SELECT COUNT(*) FROM stock_operations WHERE operation_id = $id;", ("$id", command.Id)) > 0;
            if (!done)
            {
                string? error = null;
                var movements = new List<SyncStockMovement>();
                var touched = new List<string>();
                using (var save = GatewayStore.Command(connection, tx, "SAVEPOINT stock_command;"))
                {
                    save.ExecuteNonQuery();
                }

                try
                {
                    switch (command.Kind)
                    {
                        case StockCommandKinds.Move:
                            var (kind, quantity, reason, note) = ValidMove(command.MoveKind, command.Quantity ?? 0, command.Reason, command.Note);
                            var item = RequireTracked(connection, tx, command.ProductId);
                            movements.Add(Record(connection, tx, item, kind, Delta(kind, quantity, item.Quantity), reason, note, by, null, null, null, command.Id,
                                command.Id, null, now));
                            touched.Add(item.ProductId);
                            break;
                        case StockCommandKinds.Settings:
                            ValidSettings(command.Threshold, command.Unit);
                            RequireProduct(connection, tx, command.ProductId);
                            ApplySettings(connection, tx, command.ProductId!, command.Tracked, command.Threshold, command.Unit, now);
                            touched.Add(command.ProductId!);
                            break;
                        case StockCommandKinds.Count:
                            var counted = RequireTracked(connection, tx, command.ProductId);
                            if (command.Quantity is not { } target || target is < 0 or > StockRules.MaxQuantity)
                            {
                                throw new GatewayException(400, "invalid_quantity", "Quantité comptée invalide.");
                            }

                            if (target != counted.Quantity)
                            {
                                movements.Add(Record(connection, tx, counted, StockKinds.Inventory, target - counted.Quantity, "Inventaire · tableau de bord", null, by, null,
                                    null, null, command.Id, command.Id, null, now));
                            }

                            touched.Add(counted.ProductId);
                            break;
                        case StockCommandKinds.Policy when command.BlockOversell is { } block:
                            using (var p = GatewayStore.Command(connection, tx, "UPDATE stock_state SET block_oversell = $b WHERE id = 1;"))
                            {
                                p.Parameters.AddWithValue("$b", block ? 1 : 0);
                                p.ExecuteNonQuery();
                            }

                            break;
                        default:
                            throw new GatewayException(400, "invalid_command", "Commande de stock inconnue.");
                    }
                }
                catch (GatewayException ex)
                {
                    using var rollback = GatewayStore.Command(connection, tx, "ROLLBACK TO stock_command;");
                    rollback.ExecuteNonQuery();
                    (error, movements, touched) = (ex.Message, [], []);
                }

                using (var release = GatewayStore.Command(connection, tx, "RELEASE stock_command;"))
                {
                    release.ExecuteNonQuery();
                }

                Publish(connection, tx, command.Id, null, null, movements, touched, command.Id, error, null, now); // the movement names the owner
                using var op = GatewayStore.Command(connection, tx, "INSERT INTO stock_operations (operation_id, request_hash, response_json, at) VALUES ($id, 'command', $r, $now);");
                op.Parameters.AddWithValue("$id", command.Id);
                op.Parameters.AddWithValue("$r", error is null ? "{}" : JsonSerializer.Serialize(new { error }, GatewayProtocol.Json));
                op.Parameters.AddWithValue("$now", now);
                op.ExecuteNonQuery();
                LogCommand(logger, command.Kind, error is null ? "applied" : "refused");
            }

            using (var cursor = GatewayStore.Command(connection, tx, "UPDATE stock_state SET command_cursor = MAX(command_cursor, $s) WHERE id = 1;"))
            {
                cursor.Parameters.AddWithValue("$s", command.Seq);
                cursor.ExecuteNonQuery();
            }

            tx.Commit();
        }

        OutboxAppended?.Invoke();
        Notify();
    }

    public void Notify() => Changed?.Invoke(Revision());

    // ------------------------------------------------------------------------------------------------ helpers

    private delegate (TResult Result, List<SyncStockMovement> Movements, List<string> Touched, string? InventoryId) Apply<TResult>(
        SqliteConnection connection, SqliteTransaction tx, string now);

    /// <summary>One idempotent stock operation: same id + same request = the recorded result; another request = 409.</summary>
    private TResult Run<TResult>(string operationId, object request, string? terminalId, OperatorRef? actor, Apply<TResult> apply)
    {
        var hash = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(JsonSerializer.Serialize(request, request.GetType(), GatewayProtocol.Json))));
        TResult result;
        lock (store.WriteLock)
        {
            using var connection = store.Database.OpenConnection();
            using var tx = connection.BeginTransaction();
            using (var q = GatewayStore.Command(connection, tx, "SELECT request_hash, response_json FROM stock_operations WHERE operation_id = $id;"))
            {
                q.Parameters.AddWithValue("$id", operationId);
                using var r = q.ExecuteReader();
                if (r.Read())
                {
                    return r.GetString(0) == hash
                        ? JsonSerializer.Deserialize<TResult>(r.GetString(1), GatewayProtocol.Json)!
                        : throw new GatewayException(409, "idempotency_key_reused", "Cet identifiant d'opération a déjà été utilisé pour une autre requête.");
                }
            }

            GatewayStore.RequireNormal(connection, tx);
            var now = store.Now();
            var (value, movements, touched, inventoryId) = apply(connection, tx, now);
            result = value;
            if (movements.Count > 0 || touched.Count > 0)
            {
                Publish(connection, tx, operationId, terminalId, actor, movements, touched, null, null, inventoryId, now);
            }
            else
            {
                Bump(connection, tx);
            }

            using var insert = GatewayStore.Command(connection, tx, "INSERT INTO stock_operations (operation_id, request_hash, response_json, at) VALUES ($id, $h, $r, $now);");
            insert.Parameters.AddWithValue("$id", operationId);
            insert.Parameters.AddWithValue("$h", hash);
            insert.Parameters.AddWithValue("$r", JsonSerializer.Serialize(result, GatewayProtocol.Json));
            insert.Parameters.AddWithValue("$now", now);
            insert.ExecuteNonQuery();
            tx.Commit();
        }

        OutboxAppended?.Invoke();
        Notify();
        return result;
    }

    private StockInventoryInfo RunInventory(string operationId, object request, Func<SqliteConnection, SqliteTransaction, string, string> start) =>
        Run<StockInventoryInfo>(operationId, request, null, null, (connection, tx, now) =>
        {
            var id = start(connection, tx, now);
            return (Inventory(connection, tx, id), [], [], (string?)null);
        });

    /// <summary>Appends the movement, updates the quantity and returns the movement for the cloud.</summary>
    private static SyncStockMovement Record(SqliteConnection connection, SqliteTransaction tx, StockItemInfo item, string kind, int delta, string reason, string? note,
        OperatorRef? by, OperatorRef? approver, string? reference, string? orderId, string? commandId, string? operationId, string? inventoryId, string now)
    {
        var prev = item.Quantity;
        var next = prev + delta;
        if (next < 0)
        {
            throw new GatewayException(409, "stock_negative", $"Sortie impossible · seulement {prev} {Unit(item.Unit, prev)} en stock.");
        }

        if (next > StockRules.MaxQuantity)
        {
            throw new GatewayException(400, "invalid_quantity", $"Quantité trop élevée (maximum {StockRules.MaxQuantity}).");
        }

        var id = Guid.NewGuid().ToString("D");
        var seq = Scalar(connection, tx, "SELECT COALESCE(MAX(seq), 0) + 1 FROM stock_movements;");
        using (var insert = GatewayStore.Command(connection, tx, """
            INSERT INTO stock_movements (id, seq, product_id, kind, delta, prev, next, reason, note, by_id, by_name, approved_by_name, reference, order_id, command_id,
                                         operation_id, inventory_id, at)
            VALUES ($id, $seq, $p, $kind, $delta, $prev, $next, $reason, $note, $byId, $by, $appr, $ref, $order, $cmd, $op, $inv, $now);
            """))
        {
            insert.Parameters.AddWithValue("$id", id);
            insert.Parameters.AddWithValue("$seq", seq);
            insert.Parameters.AddWithValue("$p", item.ProductId);
            insert.Parameters.AddWithValue("$kind", kind);
            insert.Parameters.AddWithValue("$delta", delta);
            insert.Parameters.AddWithValue("$prev", prev);
            insert.Parameters.AddWithValue("$next", next);
            insert.Parameters.AddWithValue("$reason", reason);
            insert.Parameters.AddWithValue("$note", (object?)note ?? DBNull.Value);
            insert.Parameters.AddWithValue("$byId", (object?)by?.Id ?? DBNull.Value);
            insert.Parameters.AddWithValue("$by", (object?)by?.Name ?? DBNull.Value);
            insert.Parameters.AddWithValue("$appr", (object?)approver?.Name ?? DBNull.Value);
            insert.Parameters.AddWithValue("$ref", (object?)reference ?? DBNull.Value);
            insert.Parameters.AddWithValue("$order", (object?)orderId ?? DBNull.Value);
            insert.Parameters.AddWithValue("$cmd", (object?)commandId ?? DBNull.Value);
            insert.Parameters.AddWithValue("$op", (object?)operationId ?? DBNull.Value);
            insert.Parameters.AddWithValue("$inv", (object?)inventoryId ?? DBNull.Value);
            insert.Parameters.AddWithValue("$now", now);
            insert.ExecuteNonQuery();
        }

        using (var update = GatewayStore.Command(connection, tx, "UPDATE stock_items SET quantity = $q, version = version + 1, updated_at = $now WHERE product_id = $p;"))
        {
            update.Parameters.AddWithValue("$q", next);
            update.Parameters.AddWithValue("$now", now);
            update.Parameters.AddWithValue("$p", item.ProductId);
            update.ExecuteNonQuery();
        }

        return new SyncStockMovement(id, item.ProductId, kind, delta, prev, next, reason, note, by?.Name, approver?.Name, reference, orderId, commandId, now);
    }

    /// <summary>The cloud event of a change: its movements and the resulting state of the products it touched.</summary>
    private static void Publish(SqliteConnection connection, SqliteTransaction tx, string eventId, string? terminalId, OperatorRef? actor, List<SyncStockMovement> movements,
        IEnumerable<string> touched, string? commandId, string? commandError, string? inventoryId, string now)
    {
        Bump(connection, tx);
        var block = State(connection, tx).Block;
        var reserved = Reserved(connection, tx);
        var items = touched.Distinct(StringComparer.Ordinal)
            .Select(p => Items(connection, tx, p).SingleOrDefault())
            .Where(i => i is not null)
            .Select(i => new SyncStockItem(i!.ProductId, i.Tracked, i.Quantity, i.Threshold, i.Unit, reserved.GetValueOrDefault(i.ProductId)))
            .ToList();
        // One event per operation; a very large inventory is split (derived ids keep each part idempotent).
        var chunks = movements.Count <= StockRules.MaxMovementsPerEvent ? [movements] : movements.Chunk(StockRules.MaxMovementsPerEvent).Select(c => c.ToList()).ToList();
        for (var i = 0; i < chunks.Count; i++)
        {
            GatewayStore.AppendOutbox(connection, tx, i == 0 ? eventId : SyncProtocol.DerivedEventId(eventId, $"part{i}"), SyncEventTypes.StockChanged, null, terminalId,
                null, null, null, now, actor?.ToSync(), stock: new SyncStock(chunks[i], items, block, commandId, commandError, inventoryId));
        }
    }

    private static void Bump(SqliteConnection connection, SqliteTransaction tx) =>
        GatewayStore.Execute(connection, tx, "UPDATE stock_state SET revision = revision + 1 WHERE id = 1;");

    private static void ApplySettings(SqliteConnection connection, SqliteTransaction tx, string productId, bool? tracked, int? threshold, string? unit, string now)
    {
        using var upsert = GatewayStore.Command(connection, tx, """
            INSERT INTO stock_items (product_id, tracked, quantity, threshold, unit, version, updated_at)
            VALUES ($p, COALESCE($t, 0), 0, COALESCE($th, 5), COALESCE($u, 'pièce'), 1, $now)
            ON CONFLICT (product_id) DO UPDATE SET tracked = COALESCE($t, tracked), threshold = COALESCE($th, threshold), unit = COALESCE($u, unit),
                version = version + 1, updated_at = $now;
            """);
        upsert.Parameters.AddWithValue("$p", productId);
        upsert.Parameters.AddWithValue("$t", tracked is null ? DBNull.Value : tracked.Value ? 1 : 0);
        upsert.Parameters.AddWithValue("$th", (object?)threshold ?? DBNull.Value);
        upsert.Parameters.AddWithValue("$u", (object?)unit ?? DBNull.Value);
        upsert.Parameters.AddWithValue("$now", now);
        upsert.ExecuteNonQuery();
    }

    private static (long Revision, bool Block) State(SqliteConnection connection, SqliteTransaction? tx)
    {
        using var q = GatewayStore.Command(connection, tx, "SELECT revision, block_oversell FROM stock_state WHERE id = 1;");
        using var r = q.ExecuteReader();
        r.Read();
        return (r.GetInt64(0), r.GetInt64(1) == 1);
    }

    /// <summary>Units on active, unpaid orders per product.</summary>
    private static Dictionary<string, int> Reserved(SqliteConnection connection, SqliteTransaction tx)
    {
        var result = new Dictionary<string, int>(StringComparer.Ordinal);
        using var q = GatewayStore.Command(connection, tx, $"""
            SELECT l.product_id, SUM(l.quantity) FROM shared_order_lines l JOIN shared_orders o ON o.id = l.order_id WHERE {ActiveOrder} GROUP BY l.product_id;
            """);
        using var r = q.ExecuteReader();
        while (r.Read())
        {
            result[r.GetString(0)] = r.GetInt32(1);
        }

        return result;
    }

    /// <summary>Active products of the branch catalog with their stock settings (one product when <paramref name="productId"/> is set).</summary>
    private static List<StockItemInfo> Items(SqliteConnection connection, SqliteTransaction? tx, string? productId)
    {
        var reserved = tx is null ? [] : Reserved(connection, tx);
        using var q = GatewayStore.Command(connection, tx, $"""
            SELECT p.id, p.name, p.category, COALESCE(s.tracked, 0), COALESCE(s.quantity, 0), COALESCE(s.threshold, 5), COALESCE(s.unit, 'pièce'), COALESCE(s.version, 0)
            FROM products p LEFT JOIN stock_items s ON s.product_id = p.id
            WHERE p.is_active = 1 {(productId is null ? "" : "AND p.id = $p")}
            ORDER BY p.sort_order, p.name, p.id;
            """);
        if (productId is not null)
        {
            q.Parameters.AddWithValue("$p", productId);
        }

        var list = new List<StockItemInfo>();
        using var r = q.ExecuteReader();
        while (r.Read())
        {
            var tracked = r.GetInt64(3) == 1;
            var quantity = r.GetInt32(4);
            var threshold = r.GetInt32(5);
            var res = reserved.GetValueOrDefault(r.GetString(0));
            list.Add(new StockItemInfo(r.GetString(0), r.GetString(1), r.GetString(2), tracked, quantity, threshold, r.GetString(6), res, Math.Max(0, quantity - res),
                tracked ? StockRules.Status(quantity, threshold) : "none", r.GetInt64(7)));
        }

        return list;
    }

    private static StockItemInfo Load(SqliteConnection connection, SqliteTransaction tx, string productId) =>
        Items(connection, tx, productId).SingleOrDefault() ?? throw NotFound();

    private static List<StockMovementInfo> Movements(SqliteConnection connection, SqliteTransaction tx, string tail)
    {
        using var q = GatewayStore.Command(connection, tx, $"""
            SELECT m.id, m.product_id, COALESCE(p.name, m.product_id), m.kind, m.delta, m.prev, m.next, m.reason, m.note, m.by_name, m.approved_by_name, m.reference, m.at
            FROM stock_movements m LEFT JOIN products p ON p.id = m.product_id {tail};
            """);
        var list = new List<StockMovementInfo>();
        using var r = q.ExecuteReader();
        while (r.Read())
        {
            list.Add(new StockMovementInfo(r.GetString(0), r.GetString(1), r.GetString(2), r.GetString(3), r.GetInt32(4), r.GetInt32(5), r.GetInt32(6), r.GetString(7),
                r.IsDBNull(8) ? null : r.GetString(8), r.IsDBNull(9) ? null : r.GetString(9), r.IsDBNull(10) ? null : r.GetString(10),
                r.IsDBNull(11) ? null : r.GetString(11), r.GetString(12)));
        }

        return list;
    }

    private StockInventoryInfo Inventory(string id)
    {
        using var connection = store.Database.OpenConnection();
        using var tx = connection.BeginTransaction(deferred: true);
        var info = Inventory(connection, tx, id);
        tx.Commit();
        return info;
    }

    private static StockInventoryInfo Inventory(SqliteConnection connection, SqliteTransaction tx, string id) =>
        Inventories(connection, tx, id).SingleOrDefault() ?? throw new GatewayException(404, "inventory_not_found", "Inventaire introuvable.");

    private static List<StockInventoryInfo> Inventories(SqliteConnection connection, SqliteTransaction tx, string? id = null)
    {
        using var q = GatewayStore.Command(connection, tx, $"""
            SELECT id, status, scope, scope_name, counts_json, started_at, started_by, closed_at, validated_by, lines_json, total, counted
            FROM stock_inventories {(id is null ? "WHERE status <> 'discarded'" : "WHERE id = $id")} ORDER BY number DESC LIMIT 40;
            """);
        if (id is not null)
        {
            q.Parameters.AddWithValue("$id", id);
        }

        var list = new List<StockInventoryInfo>();
        using var r = q.ExecuteReader();
        while (r.Read())
        {
            var counts = JsonSerializer.Deserialize<Dictionary<string, int>>(r.GetString(4), GatewayProtocol.Json) ?? [];
            var lines = r.IsDBNull(9) ? [] : JsonSerializer.Deserialize<List<StockInventoryLine>>(r.GetString(9), GatewayProtocol.Json) ?? [];
            list.Add(new StockInventoryInfo(r.GetString(0), r.GetString(1), r.GetString(2), r.GetString(3), counts, r.GetString(5), r.IsDBNull(6) ? null : r.GetString(6),
                r.IsDBNull(7) ? null : r.GetString(7), r.IsDBNull(8) ? null : r.GetString(8), lines, r.IsDBNull(10) ? 0 : r.GetInt32(10), r.IsDBNull(11) ? counts.Count : r.GetInt32(11)));
        }

        return list;
    }

    private static StockInventoryInfo Draft(SqliteConnection connection, SqliteTransaction tx, string id)
    {
        var info = Inventory(connection, tx, id);
        return info.Status == "draft" ? info : throw new GatewayException(409, "inventory_closed", "Cet inventaire est déjà clôturé.");
    }

    private static StockItemInfo RequireTracked(SqliteConnection connection, SqliteTransaction tx, string? productId)
    {
        var item = RequireProduct(connection, tx, productId);
        return item.Tracked ? item : throw new GatewayException(409, "stock_untracked", $"Activez le suivi du stock de « {item.Name} » d'abord.");
    }

    private static StockItemInfo RequireProduct(SqliteConnection connection, SqliteTransaction tx, string? productId) =>
        productId is { Length: > 0 and <= 64 } ? Items(connection, tx, productId).SingleOrDefault() ?? throw NotFound() : throw NotFound();

    private static OperatorRef RequireApproval(Func<OperatorRef>? approve) =>
        approve?.Invoke() ?? throw new GatewayException(403, "approval_required", "Mouvement sensible : le code PIN d'un responsable est nécessaire.");

    private static (string Kind, int Quantity, string Reason, string? Note) ValidMove(string? kind, int quantity, string? reason, string? note)
    {
        if (kind is null || !StockKinds.Manual.Contains(kind))
        {
            throw new GatewayException(400, "invalid_kind", "Type de mouvement invalide (entrée, sortie ou ajustement).");
        }

        if (quantity is < 0 or > StockRules.MaxQuantity || kind != StockKinds.Adjust && quantity == 0)
        {
            throw new GatewayException(400, "invalid_quantity", "Saisissez une quantité supérieure à zéro.");
        }

        var cleanNote = string.IsNullOrWhiteSpace(note) ? null : note.Trim();
        if (cleanNote is { Length: > StockRules.MaxNoteLength } || cleanNote is not null && cleanNote.Any(char.IsControl))
        {
            throw new GatewayException(400, "invalid_note", $"Note trop longue ({StockRules.MaxNoteLength} caractères maximum).");
        }

        if (reason is null || !StockRules.Reasons[kind].Contains(reason, StringComparer.Ordinal))
        {
            throw new GatewayException(400, "reason_required", "Choisissez un motif.");
        }

        if (reason == "Autre" && cleanNote is null)
        {
            throw new GatewayException(400, "reason_required", "Précisez le motif dans la note.");
        }

        return (kind, quantity, reason, cleanNote);
    }

    private static int Delta(string kind, int quantity, int current) => kind switch
    {
        StockKinds.In => quantity,
        StockKinds.Out => -quantity,
        _ => quantity == current ? throw new GatewayException(409, "stock_unchanged", "La quantité saisie est identique au stock actuel.") : quantity - current,
    };

    private static void ValidSettings(int? threshold, string? unit)
    {
        if (threshold is < 0 or > StockRules.MaxThreshold)
        {
            throw new GatewayException(400, "invalid_threshold", $"Seuil d'alerte invalide (0 à {StockRules.MaxThreshold}).");
        }

        if (unit is not null && !StockRules.Units.Contains(unit, StringComparer.Ordinal))
        {
            throw new GatewayException(400, "invalid_unit", "Unité inconnue.");
        }
    }

    private static string Unit(string unit, int n) => Math.Abs(n) > 1 && !unit.EndsWith('s') ? unit + "s" : unit;

    private static long Scalar(SqliteConnection connection, SqliteTransaction? tx, string sql, params (string Name, object Value)[] parameters)
    {
        using var q = GatewayStore.Command(connection, tx, sql);
        foreach (var (name, value) in parameters)
        {
            q.Parameters.AddWithValue(name, value);
        }

        return Convert.ToInt64(q.ExecuteScalar(), CultureInfo.InvariantCulture);
    }

    private static string Truncate(string value, int max) => value.Length <= max ? value : value[..max];

    private static void RequireOperation(string? id)
    {
        if (!GatewayProtocol.IsId(id))
        {
            throw new GatewayException(400, "invalid_operation_id", "Identifiant d'opération invalide.");
        }
    }

    private static GatewayException NotFound() => new(404, "product_not_found", "Produit introuvable.");

    [LoggerMessage(Level = LogLevel.Information, Message = "Stock inventory {InventoryId} validated with {Lines} correction(s)")]
    private static partial void LogInventory(ILogger logger, string inventoryId, int lines);

    [LoggerMessage(Level = LogLevel.Information, Message = "Stock command {Kind} {Outcome}")]
    private static partial void LogCommand(ILogger logger, string kind, string outcome);
}
