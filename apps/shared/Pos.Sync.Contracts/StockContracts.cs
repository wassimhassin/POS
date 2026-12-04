namespace Pos.Sync;

// --- Phase 2.4G (doc 28): stock per product and branch. The branch gateway is the authority for quantities and the
// movement ledger (it keeps working on the LAN without internet); every change reaches the cloud as a `stock_changed`
// event (sync outbox: ordered, at-least-once, idempotent). Changes made in the Owner Dashboard are commands the gateway
// pulls over its signed channel and applies itself, in arrival order; their outcome comes back as events. ---

public static class StockKinds
{
    /// <summary>Manual entry (delivery, production, return to stock).</summary>
    public const string In = "in";

    /// <summary>Manual withdrawal (breakage, expiry, staff meal, offered).</summary>
    public const string Out = "out";

    /// <summary>Manual adjustment to a counted quantity.</summary>
    public const string Adjust = "adj";

    /// <summary>Automatic deduction when an order is fully paid (once per order and product).</summary>
    public const string Sale = "sale";

    /// <summary>A validated inventory count's correction.</summary>
    public const string Inventory = "inv";

    public static readonly IReadOnlySet<string> All = new HashSet<string>(StringComparer.Ordinal) { In, Out, Adjust, Sale, Inventory };

    public static readonly IReadOnlySet<string> Manual = new HashSet<string>(StringComparer.Ordinal) { In, Out, Adjust };
}

/// <summary>The design's units and reasons (POS "Gestion des stocks" and the dashboard's stock drawer).</summary>
public static class StockRules
{
    public static readonly IReadOnlyList<string> Units = ["pièce", "portion", "bouteille", "canette"];

    public static readonly IReadOnlyDictionary<string, IReadOnlyList<string>> Reasons = new Dictionary<string, IReadOnlyList<string>>(StringComparer.Ordinal)
    {
        // The POS design's lists, then the Owner Dashboard design's (both approved).
        [StockKinds.In] = ["Livraison", "Production maison", "Retour en stock", "Autre", "Transfert reçu", "Retour client"],
        [StockKinds.Out] = ["Casse / perte", "Péremption", "Repas du personnel", "Offert", "Autre", "Perte / casse", "Périmé", "Transfert envoyé"],
        [StockKinds.Adjust] = ["Erreur de comptage", "Correction de saisie", "Autre", "Recomptage", "Erreur de saisie", "Mise en place du suivi"],
    };

    public const int MaxQuantity = 99_999;
    public const int MaxThreshold = 9_999;
    public const int MaxNoteLength = 80;
    public const int MaxMovementsPerEvent = 500;

    /// <summary>A withdrawal of this many units or more, any adjustment and an inventory validation are sensitive (manager).</summary>
    public const int SensitiveWithdrawal = 10;

    public static bool IsSensitive(string kind, int quantity) => kind == StockKinds.Adjust || kind == StockKinds.Out && quantity >= SensitiveWithdrawal;

    /// <summary>ok, low (at or under the threshold) or out (none left); untracked products have no status.</summary>
    public static string Status(int quantity, int threshold) => quantity <= 0 ? "out" : quantity <= threshold ? "low" : "ok";
}

/// <summary>One immutable movement of the ledger. <see cref="Previous"/> + <see cref="Delta"/> = <see cref="Next"/>.</summary>
public sealed record SyncStockMovement(
    string Id,
    string ProductId,
    string Kind,
    int Delta,
    int Previous,
    int Next,
    string Reason,
    string? Note,
    string? ByName,
    string? ApprovedByName,
    string? Reference,
    string? OrderId,
    string? CommandId,
    string At);

/// <summary>A product's stock at the branch after the event (absolute: the cloud mirror converges on the last one).</summary>
public sealed record SyncStockItem(string ProductId, bool Tracked, int Quantity, int Threshold, string Unit, int Reserved);

/// <summary>
/// Payload of a <c>stock_changed</c> event: the movements it recorded, the resulting state of every product it touched,
/// the branch's oversell policy, and — for a dashboard command — its id and, when refused, why.
/// </summary>
public sealed record SyncStock(
    IReadOnlyList<SyncStockMovement> Movements,
    IReadOnlyList<SyncStockItem> Items,
    bool BlockOversell,
    string? CommandId = null,
    string? CommandError = null,
    string? InventoryId = null);

public static class StockCommandKinds
{
    public const string Move = "move";
    public const string Settings = "settings";
    public const string Policy = "policy";

    /// <summary>A quantity counted in the dashboard's inventory: recorded as an "Inventaire" movement when it differs.</summary>
    public const string Count = "count";
}

/// <summary>A change requested from the Owner Dashboard, applied by the gateway in <see cref="Seq"/> order.</summary>
public sealed record StockCommand(
    string Id,
    long Seq,
    string Kind,
    string? ProductId,
    string? MoveKind,
    int? Quantity,
    string? Reason,
    string? Note,
    bool? Tracked,
    int? Threshold,
    string? Unit,
    bool? BlockOversell,
    string ByName,
    string CreatedAt);

/// <summary>GET /v1/sync/stock-commands?after=N: commands after the gateway's cursor (the cursor confirms delivery).</summary>
public sealed record StockCommandPage(long Cursor, IReadOnlyList<StockCommand> Commands);
