using System.Globalization;
using System.Text.Json;
using Microsoft.Data.Sqlite;
using Pos.Core.Gateway;
using Pos.Sync;

namespace Pos.Gateway;

/// <summary>
/// Phase 2.4C (doc 24): the branch floor plan — rooms ("espaces") and tables with their shape, position, size and
/// capacity, in the design's plan coordinates. The plan is saved as a whole, at an expected revision (two tills editing
/// at once: the second gets <c>floor_conflict</c> with the current plan). Removed rooms and tables are archived, never
/// deleted (orders keep their table); a table with an active order cannot be removed. Each save is an immutable revision
/// and a <c>floor_published</c> outbox event in the same transaction.
/// </summary>
public sealed class FloorService(GatewayStore store)
{
    /// <summary>Called after a commit appended a cloud outbox event (wakes the sync worker).</summary>
    public Action? OutboxAppended { get; set; }

    public FloorLayout Get()
    {
        using var connection = store.Database.OpenConnection();
        return Load(connection, null);
    }

    /// <summary>Saves the plan. Returns the saved layout and whether it was a replay of the same operation.</summary>
    public (FloorLayout Layout, bool Replayed) Save(TerminalSession session, OperatorRef? actor, SaveFloorRequest request)
    {
        ArgumentNullException.ThrowIfNull(session);
        ArgumentNullException.ThrowIfNull(request);
        if (!GatewayProtocol.IsId(request.OperationId))
        {
            throw new GatewayException(400, "invalid_operation_id", "Identifiant invalide.");
        }

        var (spaces, tables) = Validate(request.Spaces, request.Tables);
        lock (store.WriteLock)
        {
            using var connection = store.Database.OpenConnection();
            using var tx = connection.BeginTransaction();
            using (var replay = GatewayStore.Command(connection, tx, "SELECT revision, terminal_id, layout_json FROM floor_revisions WHERE operation_id = $op;"))
            {
                replay.Parameters.AddWithValue("$op", request.OperationId);
                using var reader = replay.ExecuteReader();
                if (reader.Read())
                {
                    if (reader.IsDBNull(1) || reader.GetString(1) != session.TerminalId)
                    {
                        throw new GatewayException(409, "idempotency_key_reused", "Cet identifiant d'opération a déjà été utilisé pour une autre requête.");
                    }

                    return (JsonSerializer.Deserialize<FloorLayout>(reader.GetString(2), GatewayProtocol.Json)!, true);
                }
            }

            GatewayStore.RequireNormal(connection, tx);
            var current = Load(connection, tx);
            if (current.Revision != request.ExpectedRevision)
            {
                throw new GatewayException(409, "floor_conflict",
                    $"Le plan de salle a été modifié{(current.UpdatedByName is { } by ? $" par {by}" : "")} entre-temps. Rechargez-le puis recommencez.");
            }

            // A table holding an active order stays on the plan (move it, but do not remove it).
            using (var busy = GatewayStore.Command(connection, tx, """
                SELECT t.id, t.number FROM floor_tables t JOIN shared_orders o ON o.table_id = t.id
                WHERE t.archived = 0 AND o.cancelled_at IS NULL AND o.paid_at IS NULL AND o.merged_at IS NULL AND o.discarded_at IS NULL;
                """))
            using (var reader = busy.ExecuteReader())
            {
                var kept = tables.Select(t => t.Id).ToHashSet(StringComparer.Ordinal);
                while (reader.Read())
                {
                    if (!kept.Contains(reader.GetString(0)))
                    {
                        throw new GatewayException(409, "table_in_use",
                            $"La table {reader.GetInt32(1)} a une commande en cours : encaissez-la ou transférez-la avant de la supprimer.");
                    }
                }
            }

            var now = store.Now();
            var layout = new FloorLayout(current.Revision + 1, spaces, tables, now, actor?.Name);
            Apply(connection, tx, layout);
            Record(connection, tx, layout, request.OperationId, session.TerminalId, actor?.Id, actor?.Name, now);
            GatewayStore.AppendOutbox(connection, tx, request.OperationId, SyncEventTypes.FloorPublished, null, session.TerminalId, null, null, null, now,
                actor?.ToSync(), floor: ToSync(layout));
            tx.Commit();
            OutboxAppended?.Invoke();
            return (layout, false);
        }
    }

    /// <summary>Recovery (doc 17): applies a plan revision the cloud confirmed.</summary>
    internal static string? Import(SqliteConnection connection, SqliteTransaction tx, SyncFloor floor, string eventId, string? terminalId, string at)
    {
        try
        {
            var (spaces, tables) = Validate([.. floor.Spaces.Select(s => new FloorSpace(s.Id, s.Name))],
                [.. floor.Tables.Select(t => new FloorTable(t.Id, t.Number, t.SpaceId, t.Shape, t.X, t.Y, t.W, t.H, t.Capacity))]);
            var current = Convert.ToInt64(GatewayStore.Scalar(connection, tx, "SELECT revision FROM floor_state WHERE id = 1;"), CultureInfo.InvariantCulture);
            if (floor.Revision <= current)
            {
                return $"plan de salle : révision locale {current} ≥ révision confirmée {floor.Revision}";
            }

            var layout = new FloorLayout(floor.Revision, spaces, tables, at, null);
            Apply(connection, tx, layout);
            Record(connection, tx, layout, eventId, terminalId, null, null, at);
            return null;
        }
        catch (GatewayException ex)
        {
            return $"plan de salle invalide : {ex.Message}";
        }
    }

    internal static SyncFloor ToSync(FloorLayout layout) => new(layout.Revision,
        [.. layout.Spaces.Select(s => new SyncFloorSpace(s.Id, s.Name))],
        [.. layout.Tables.Select(t => new SyncFloorTable(t.Id, t.Number, t.SpaceId, t.Shape, t.X, t.Y, t.W, t.H, t.Capacity))]);

    internal static (IReadOnlyList<FloorSpace>, IReadOnlyList<FloorTable>) Validate(IReadOnlyList<FloorSpace>? spaces, IReadOnlyList<FloorTable>? tables)
    {
        if (spaces is null || spaces.Count is < 1 or > FloorLimits.MaxSpaces || tables is null || tables.Count > FloorLimits.MaxTables)
        {
            throw new GatewayException(400, "invalid_floor", $"Plan invalide (1 à {FloorLimits.MaxSpaces} espaces, {FloorLimits.MaxTables} tables au plus).");
        }

        var cleanSpaces = new List<FloorSpace>();
        foreach (var space in spaces)
        {
            var name = space?.Name?.Trim() ?? "";
            if (space is null || !OrderService.IsFloorId(space.Id) || name.Length is < 1 or > 30 || name.Any(char.IsControl))
            {
                throw new GatewayException(400, "invalid_floor", "Espace invalide (nom de 1 à 30 caractères).");
            }

            cleanSpaces.Add(new FloorSpace(space.Id, name));
        }

        if (cleanSpaces.Select(s => s.Id).Distinct(StringComparer.Ordinal).Count() != cleanSpaces.Count
            || cleanSpaces.Select(s => s.Name.ToUpperInvariant()).Distinct(StringComparer.Ordinal).Count() != cleanSpaces.Count)
        {
            throw new GatewayException(400, "invalid_floor", "Deux espaces portent le même nom.");
        }

        var spaceIds = cleanSpaces.Select(s => s.Id).ToHashSet(StringComparer.Ordinal);
        foreach (var t in tables)
        {
            if (t is null || !OrderService.IsFloorId(t.Id) || !spaceIds.Contains(t.SpaceId) || !TableShapes.IsKnown(t.Shape)
                || t.Number is < 1 or > FloorLimits.MaxTableNumber || t.Capacity is < 1 or > FloorLimits.MaxCapacity
                || t.W is < 40 or > 400 || t.H is < 40 or > 400 || t.X < 0 || t.Y < 0
                || t.X + t.W > FloorLimits.PlanWidth || t.Y + t.H > FloorLimits.PlanHeight)
            {
                throw new GatewayException(400, "invalid_floor", $"Table {t?.Number} invalide (forme, taille, position dans le plan ou capacité).");
            }
        }

        if (tables.Select(t => t.Id).Distinct(StringComparer.Ordinal).Count() != tables.Count)
        {
            throw new GatewayException(400, "invalid_floor", "Identifiant de table en double.");
        }

        if (tables.GroupBy(t => t.Number).FirstOrDefault(g => g.Count() > 1) is { } duplicate)
        {
            throw new GatewayException(400, "duplicate_table_number", $"Le numéro de table {duplicate.Key} est utilisé deux fois.");
        }

        return (cleanSpaces, [.. tables]);
    }

    private static void Apply(SqliteConnection connection, SqliteTransaction tx, FloorLayout layout)
    {
        // Archive everything first (frees the unique table numbers), then bring back what the plan keeps.
        GatewayStore.Execute(connection, tx, "UPDATE floor_tables SET archived = 1; UPDATE floor_spaces SET archived = 1;");
        for (var i = 0; i < layout.Spaces.Count; i++)
        {
            var s = layout.Spaces[i];
            using var upsert = GatewayStore.Command(connection, tx, """
                INSERT INTO floor_spaces (id, name, sort_order, archived) VALUES ($id, $name, $sort, 0)
                ON CONFLICT (id) DO UPDATE SET name = excluded.name, sort_order = excluded.sort_order, archived = 0;
                """);
            upsert.Parameters.AddWithValue("$id", s.Id);
            upsert.Parameters.AddWithValue("$name", s.Name);
            upsert.Parameters.AddWithValue("$sort", i);
            upsert.ExecuteNonQuery();
        }

        for (var i = 0; i < layout.Tables.Count; i++)
        {
            var t = layout.Tables[i];
            using var upsert = GatewayStore.Command(connection, tx, """
                INSERT INTO floor_tables (id, number, space_id, shape, x, y, w, h, capacity, sort_order, archived)
                VALUES ($id, $number, $space, $shape, $x, $y, $w, $h, $cap, $sort, 0)
                ON CONFLICT (id) DO UPDATE SET number = excluded.number, space_id = excluded.space_id, shape = excluded.shape, x = excluded.x,
                    y = excluded.y, w = excluded.w, h = excluded.h, capacity = excluded.capacity, sort_order = excluded.sort_order, archived = 0;
                """);
            upsert.Parameters.AddWithValue("$id", t.Id);
            upsert.Parameters.AddWithValue("$number", t.Number);
            upsert.Parameters.AddWithValue("$space", t.SpaceId);
            upsert.Parameters.AddWithValue("$shape", t.Shape);
            upsert.Parameters.AddWithValue("$x", t.X);
            upsert.Parameters.AddWithValue("$y", t.Y);
            upsert.Parameters.AddWithValue("$w", t.W);
            upsert.Parameters.AddWithValue("$h", t.H);
            upsert.Parameters.AddWithValue("$cap", t.Capacity);
            upsert.Parameters.AddWithValue("$sort", i);
            upsert.ExecuteNonQuery();
        }

        using var state = GatewayStore.Command(connection, tx, "UPDATE floor_state SET revision = $rev, updated_at = $at, updated_by_name = $by WHERE id = 1;");
        state.Parameters.AddWithValue("$rev", layout.Revision);
        state.Parameters.AddWithValue("$at", (object?)layout.UpdatedAt ?? DBNull.Value);
        state.Parameters.AddWithValue("$by", (object?)layout.UpdatedByName ?? DBNull.Value);
        state.ExecuteNonQuery();
    }

    private static void Record(SqliteConnection connection, SqliteTransaction tx, FloorLayout layout, string operationId, string? terminalId,
        string? operatorId, string? operatorName, string at)
    {
        using var insert = GatewayStore.Command(connection, tx, """
            INSERT INTO floor_revisions (revision, operation_id, terminal_id, operator_id, operator_name, layout_json, at)
            VALUES ($rev, $op, $terminal, $opId, $opName, $json, $at);
            """);
        insert.Parameters.AddWithValue("$rev", layout.Revision);
        insert.Parameters.AddWithValue("$op", operationId);
        insert.Parameters.AddWithValue("$terminal", (object?)terminalId ?? DBNull.Value);
        insert.Parameters.AddWithValue("$opId", (object?)operatorId ?? DBNull.Value);
        insert.Parameters.AddWithValue("$opName", (object?)operatorName ?? DBNull.Value);
        insert.Parameters.AddWithValue("$json", JsonSerializer.Serialize(layout, GatewayProtocol.Json));
        insert.Parameters.AddWithValue("$at", at);
        insert.ExecuteNonQuery();
    }

    private static FloorLayout Load(SqliteConnection connection, SqliteTransaction? tx)
    {
        long revision;
        string? updatedAt, updatedBy;
        using (var state = GatewayStore.Command(connection, tx, "SELECT revision, updated_at, updated_by_name FROM floor_state WHERE id = 1;"))
        using (var reader = state.ExecuteReader())
        {
            reader.Read();
            (revision, updatedAt, updatedBy) = (reader.GetInt64(0), reader.GetString(1), reader.IsDBNull(2) ? null : reader.GetString(2));
        }

        var spaces = new List<FloorSpace>();
        using (var query = GatewayStore.Command(connection, tx, "SELECT id, name FROM floor_spaces WHERE archived = 0 ORDER BY sort_order;"))
        using (var reader = query.ExecuteReader())
        {
            while (reader.Read())
            {
                spaces.Add(new FloorSpace(reader.GetString(0), reader.GetString(1)));
            }
        }

        var tables = new List<FloorTable>();
        using (var query = GatewayStore.Command(connection, tx, """
            SELECT id, number, space_id, shape, x, y, w, h, capacity FROM floor_tables WHERE archived = 0 ORDER BY sort_order;
            """))
        using (var reader = query.ExecuteReader())
        {
            while (reader.Read())
            {
                tables.Add(new FloorTable(reader.GetString(0), reader.GetInt32(1), reader.GetString(2), reader.GetString(3), reader.GetInt32(4),
                    reader.GetInt32(5), reader.GetInt32(6), reader.GetInt32(7), reader.GetInt32(8)));
            }
        }

        return new FloorLayout(revision, spaces, tables, updatedAt, updatedBy);
    }
}
