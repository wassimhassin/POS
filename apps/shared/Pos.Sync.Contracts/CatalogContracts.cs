using System.Globalization;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace Pos.Sync;

// --- Phase 2.2B: cloud → gateway catalog (doc 19). The cloud is the authority for a business catalog; a gateway pulls a
// versioned snapshot of ITS business (derived from its credential), verifies it and applies it atomically. ---

/// <summary>A category of the business catalog. Archived categories are sent so the gateway can deactivate their products.</summary>
public sealed record CatalogSnapshotCategory(string Id, string Name, int SortOrder, bool Archived);

/// <summary>
/// A product. <see cref="Destination"/> is the preparation destination (cuisine, bar, comptoir); prices are minor units of
/// <see cref="CatalogSnapshot.Currency"/>. Archived products are sent (never omitted) so a gateway deactivates them.
/// Phase 2.4F (doc 27): <see cref="Unavailable"/> (the dashboard's "Indisponible": shown "Épuisé" on tills, refused by QR
/// ordering) and <see cref="Qr"/> (offered on the customer QR menu) are omitted when false, so the content hash of a
/// catalog that uses neither is unchanged.
/// </summary>
public sealed record CatalogSnapshotProduct(string Id, string CategoryId, string Name, string? Sku, long PriceMinor, string Destination, int SortOrder, bool Archived,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] bool? Unavailable = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] bool? Qr = null);

/// <summary>
/// A complete, consistent catalog of one business at <see cref="Revision"/> (monotonic per business, incremented by the
/// database on every catalog change). <see cref="ContentHash"/> is the SHA-256 of the canonical content (everything but
/// <see cref="GeneratedAt"/> and the hash itself): the gateway recomputes it and refuses a snapshot that does not match.
/// Categories and products are in display order.
/// </summary>
public sealed record CatalogSnapshot(
    int SchemaVersion,
    string BusinessId,
    long Revision,
    string? Currency,
    string GeneratedAt,
    IReadOnlyList<CatalogSnapshotCategory> Categories,
    IReadOnlyList<CatalogSnapshotProduct> Products,
    string ContentHash);

/// <summary>Answer to GET /v1/sync/catalog?known=N: <see cref="Snapshot"/> is null when the gateway already has <see cref="Revision"/>.</summary>
public sealed record CatalogPull(long Revision, CatalogSnapshot? Snapshot);

public static class CatalogSnapshots
{
    public const int SchemaVersion = 1;
    public const int MaxCategories = 200;
    public const int MaxProducts = SyncProtocol.MaxCatalogProducts;
    public const int MaxNameLength = 120;
    public const int MaxSkuLength = 64;
    public const long MaxPriceMinor = 1_000_000_000; // same bound as order lines in the sync protocol

    public const string Cuisine = "cuisine";
    public const string Bar = "bar";
    public const string Comptoir = "comptoir";

    public static readonly IReadOnlyList<string> Destinations = [Cuisine, Bar, Comptoir];

    private sealed record Content(
        int SchemaVersion,
        string BusinessId,
        long Revision,
        string? Currency,
        IReadOnlyList<CatalogSnapshotCategory> Categories,
        IReadOnlyList<CatalogSnapshotProduct> Products);

    /// <summary>Canonical content hash (same serializer and member order on both sides).</summary>
    public static string Hash(CatalogSnapshot snapshot)
    {
        ArgumentNullException.ThrowIfNull(snapshot);
        var content = new Content(snapshot.SchemaVersion, snapshot.BusinessId, snapshot.Revision, snapshot.Currency, snapshot.Categories, snapshot.Products);
        return SyncProtocol.Sha256Hex(JsonSerializer.SerializeToUtf8Bytes(content, SyncProtocol.Json));
    }

    public static CatalogSnapshot Create(string businessId, long revision, string? currency, DateTimeOffset generatedAt,
        IReadOnlyList<CatalogSnapshotCategory> categories, IReadOnlyList<CatalogSnapshotProduct> products)
    {
        var snapshot = new CatalogSnapshot(SchemaVersion, businessId, revision, currency, generatedAt.ToString("O", CultureInfo.InvariantCulture), categories, products, "");
        return snapshot with { ContentHash = Hash(snapshot) };
    }

    /// <summary>
    /// Structural and integrity checks a receiver applies before using a snapshot. Returns null when valid, otherwise a
    /// French reason (never applied partially).
    /// </summary>
    public static string? Validate(CatalogSnapshot? snapshot)
    {
        if (snapshot is null)
        {
            return "catalogue absent";
        }

        if (snapshot.SchemaVersion != SchemaVersion)
        {
            return $"version de format {snapshot.SchemaVersion} non prise en charge";
        }

        if (!SyncProtocol.IsId(snapshot.BusinessId) || snapshot.Revision < 0)
        {
            return "entreprise ou révision invalide";
        }

        if (!string.Equals(Hash(snapshot), snapshot.ContentHash, StringComparison.Ordinal))
        {
            return "empreinte (SHA-256) du catalogue incorrecte : contenu altéré ou incomplet";
        }

        if (snapshot.Currency is not null && (snapshot.Currency.Length != 3 || !snapshot.Currency.All(char.IsAsciiLetterUpper)))
        {
            return "devise invalide";
        }

        if (snapshot.Categories.Count > MaxCategories || snapshot.Products.Count > MaxProducts)
        {
            return "catalogue trop volumineux";
        }

        if (snapshot.Products.Count > 0 && snapshot.Currency is null)
        {
            return "produits sans devise d'entreprise";
        }

        var categories = new HashSet<string>(StringComparer.Ordinal);
        foreach (var c in snapshot.Categories)
        {
            if (!SyncProtocol.IsId(c.Id) || !categories.Add(c.Id) || !ValidName(c.Name) || c.SortOrder < 0)
            {
                return $"catégorie invalide ou en double ({c.Id})";
            }
        }

        var products = new HashSet<string>(StringComparer.Ordinal);
        foreach (var p in snapshot.Products)
        {
            if (!SyncProtocol.IsId(p.Id) || !products.Add(p.Id) || !categories.Contains(p.CategoryId) || !ValidName(p.Name)
                || p.PriceMinor is < 0 or > MaxPriceMinor || !Destinations.Contains(p.Destination) || p.SortOrder < 0
                || p.Sku is { Length: 0 or > MaxSkuLength } || p.Unavailable is false || p.Qr is false)
            {
                return $"produit invalide ou en double ({p.Id})";
            }
        }

        return null;
    }

    private static bool ValidName(string name) => name.Length is > 0 and <= MaxNameLength && !name.Any(char.IsControl);
}
