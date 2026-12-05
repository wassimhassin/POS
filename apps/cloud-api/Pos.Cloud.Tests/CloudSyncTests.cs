using Pos.Core.Gateway;
using Pos.Gateway.Tests;
using Pos.Sync;

namespace Pos.Cloud.Tests;

/// <summary>
/// Real gateway processes (SQLite outbox) synchronizing to a real cloud process (PostgreSQL): normal flow,
/// outages, restarts on both sides, lost acknowledgments, blocked events, upgrade of an existing gateway.
/// </summary>
public sealed class CloudSyncTests : IAsyncLifetime
{
    private readonly CloudProcess _cloud = new();
    private Guid _organization;
    private Guid _business;

    public async Task InitializeAsync()
    {
        await _cloud.StartAsync();
        _organization = _cloud.CreateOrganization("Groupe Test");
        _business = _cloud.CreateBusiness(_organization, "Café Test");
    }

    public Task DisposeAsync() => _cloud.DisposeAsync().AsTask();

    [Fact]
    public async Task Normal_sync_branch_orders_reach_the_cloud_with_the_branch_state()
    {
        await using var branch = await BranchUnderTest.CreateAsync(_cloud, _organization, _business, "Centre");
        var a = await branch.TerminalAsync("Caisse A");
        var order = (await a.Client.CreateOrderAsync(Wait.NewId(), "Table 4")).Order;
        await a.Client.AddItemAsync(Wait.NewId(), order.Id, "p-espresso", 2);
        await a.Client.AddItemAsync(Wait.NewId(), order.Id, "p-pizza", 1);
        var submitted = (await a.Client.SubmitAsync(Wait.NewId(), order.Id, 3)).Order;

        await branch.WaitSyncedAsync(_cloud);

        // 1 catalog snapshot + 4 order operations, each exactly once (Phase 2.4H: + the branch's device list, published apart).
        Assert.Equal(5, branch.Gateway.Count("SELECT COUNT(*) FROM sync_outbox WHERE type <> 'terminals_published'"));
        await branch.AssertCloudMatchesAsync(_cloud, [submitted]);
        Assert.Equal(branch.Gateway.Count("SELECT COUNT(*) FROM products"), _cloud.Count("SELECT COUNT(*) FROM branch_products WHERE branch_id = @p0", branch.BranchId));
        Assert.Equal(2, _cloud.Count("SELECT COUNT(*) FROM order_lines WHERE branch_id = @p0 AND order_id = @p1", branch.BranchId, Guid.Parse(order.Id)));

        // The tenant chain recorded in the gateway comes from the cloud, and the local identity did not change.
        Assert.Equal(1, branch.Gateway.Count("SELECT COUNT(*) FROM cloud_link WHERE organization_id = @o AND business_id = @b",
            ("@o", _organization.ToString("D")), ("@b", _business.ToString("D"))));
        Assert.Equal(1, branch.Gateway.Count("SELECT COUNT(*) FROM gateway_identity WHERE branch_id = @b", ("@b", branch.BranchId.ToString("D"))));
    }

    [Fact]
    public async Task Orders_created_during_a_cloud_outage_and_across_a_gateway_restart_sync_exactly_once_after_recovery()
    {
        await using var branch = await BranchUnderTest.CreateAsync(_cloud, _organization, _business, "Centre");
        var a = await branch.TerminalAsync("Caisse A");
        var orders = new List<SharedOrder> { await BranchUnderTest.PlaceAsync(a) };
        await branch.WaitSyncedAsync(_cloud);
        var syncedBeforeOutage = branch.AckedSequence;

        // Internet/cloud outage: the branch keeps working on the LAN, events accumulate durably.
        await _cloud.KillAsync();
        orders.Add(await BranchUnderTest.PlaceAsync(a));
        orders.Add(await BranchUnderTest.PlaceAsync(a, submit: false, productId: "p-pizza"));
        await Wait.UntilAsync(() => branch.LastSyncError?.Contains("injoignable", StringComparison.Ordinal) == true, "outage detected by the gateway");
        Assert.Equal(syncedBeforeOutage, branch.AckedSequence);
        Assert.True(branch.OutboxCount > syncedBeforeOutage);

        // Gateway restart (crash) during the outage: nothing pending is lost, sequences stay contiguous.
        var pendingBeforeRestart = branch.OutboxCount;
        await branch.Gateway.KillAsync();
        await branch.Gateway.StartAsync();
        await a.WaitConnectedAsync();
        Assert.Equal(pendingBeforeRestart, branch.OutboxCount);
        orders.Add(await BranchUnderTest.PlaceAsync(a));
        var reopened = orders[2];
        reopened = (await a.Client.AddItemAsync(Wait.NewId(), reopened.Id, "p-croissant", 1)).Order;
        orders[2] = reopened;
        Assert.Equal(branch.OutboxCount, branch.Gateway.Count("SELECT MAX(sequence) FROM sync_outbox"));
        Assert.Equal(syncedBeforeOutage, branch.AckedSequence);

        // Recovery: everything reaches the cloud, once, with the branch's state.
        await _cloud.StartAsync();
        await branch.WaitSyncedAsync(_cloud);
        await branch.AssertCloudMatchesAsync(_cloud, orders);
        Assert.Equal(4, _cloud.Count("SELECT COUNT(*) FROM orders WHERE branch_id = @p0", branch.BranchId));
        await Wait.UntilAsync(() => branch.LastSyncError is null, "sync error cleared after recovery");
    }

    [Fact]
    public async Task Cloud_killed_while_draining_a_large_backlog_then_restarted_ends_with_each_event_once()
    {
        // Default 5 s request timeout on purpose: a registration reply that arrives late is retried with the same key
        // and the cloud repeats it (2.1C), so a slow first request under load no longer stalls the drain.
        await using var branch = await BranchUnderTest.CreateAsync(_cloud, _organization, _business, "Centre", link: false, batchSize: 1);
        var a = await branch.TerminalAsync("Caisse A");
        var orders = new List<SharedOrder>();
        for (var i = 0; i < 25; i++)
        {
            orders.Add(await BranchUnderTest.PlaceAsync(a, submit: i % 3 != 0));
        }

        // Linking starts draining ~70 events one by one; the cloud is killed in the middle of it. Each reply is held
        // 150 ms by a relay, so the drain takes ≥ 10 s and the kill deterministically lands mid-backlog (without the
        // relay, a loaded machine could poll late and find the backlog already drained).
        await using var relay = new TcpProxy(_cloud.Port) { ResponseDelay = TimeSpan.FromMilliseconds(150) };
        branch.Gateway.Run("cloud-link", "--url", relay.Url, "--code", _cloud.GatewayCode(branch.BranchId), "--pin", _cloud.Fingerprint);
        // Kill at the first committed event: the remaining ~66 single-event batches still need ≥ 10 s, a wide margin
        // over polling and kill latency. Reaching that point is slow under load (every relayed reply is held), hence 90 s.
        try
        {
            await Wait.UntilAsync(() => _cloud.Count("SELECT last_sequence FROM branch_sync_states WHERE branch_id = @p0", branch.BranchId) >= 1, "sync under way", 90);
        }
        catch (TimeoutException)
        {
            throw new TimeoutException("No event committed within 90 s.\n--- gateway ---\n" + string.Join('\n', branch.Gateway.Log.TakeLast(40))
                + "\n--- cloud ---\n" + string.Join('\n', _cloud.Log.TakeLast(40)));
        }

        await _cloud.KillAsync();

        // Whatever was in flight: the cloud's checkpoint equals its stored events (no partial batch), and the
        // gateway never acknowledged more than the cloud committed.
        var cloudLast = _cloud.Count("SELECT last_sequence FROM branch_sync_states WHERE branch_id = @p0", branch.BranchId);
        Assert.Equal(cloudLast, _cloud.Count("SELECT COUNT(*) FROM sync_events WHERE branch_id = @p0", branch.BranchId));
        var acked = branch.AckedSequence;
        var outbox = branch.OutboxCount;
        Assert.True(acked <= cloudLast, $"Gateway acknowledged {acked} but the cloud committed only {cloudLast}.");
        // Precondition of the scenario (timing): the kill landed before the whole backlog was drained.
        Assert.True(cloudLast < outbox, $"The backlog was fully drained ({cloudLast}/{outbox}) before the cloud was killed.");

        relay.ResponseDelay = TimeSpan.Zero;
        await _cloud.StartAsync();
        await branch.WaitSyncedAsync(_cloud, 60);
        await branch.AssertCloudMatchesAsync(_cloud, orders);
    }

#if DEBUG
    /// <summary>The cloud commits, then the acknowledgment is lost (connection dropped, or the cloud dies before replying).</summary>
    [Theory]
    [InlineData("drop-ack:2")]
    [InlineData("crash-after-commit:1")]
    public async Task Lost_acknowledgment_the_gateway_replays_and_the_cloud_recognizes_duplicates(string fault)
    {
        _cloud.WithEnvironment("POS_CLOUD_FAULT", fault);
        await _cloud.KillAsync();
        await _cloud.StartAsync();

        await using var branch = await BranchUnderTest.CreateAsync(_cloud, _organization, _business, "Centre", link: false);
        var a = await branch.TerminalAsync("Caisse A");
        var orders = new List<SharedOrder> { await BranchUnderTest.PlaceAsync(a), await BranchUnderTest.PlaceAsync(a) };
        await branch.LinkAsync(_cloud);

        if (fault.StartsWith("crash", StringComparison.Ordinal))
        {
            await Wait.UntilAsync(() => _cloud.HasExited, "cloud crashed right after committing");
            Assert.Equal(0, branch.AckedSequence); // committed in the cloud, never acknowledged to the gateway
            Assert.Equal(branch.OutboxCount, _cloud.Count("SELECT COUNT(*) FROM sync_events WHERE branch_id = @p0", branch.BranchId));
            _cloud.WithEnvironment("POS_CLOUD_FAULT", "");
            await _cloud.StartAsync();
        }

        await branch.WaitSyncedAsync(_cloud);
        await branch.AssertCloudMatchesAsync(_cloud, orders);
        Assert.True(branch.Gateway.Count("SELECT MAX(attempts) FROM sync_outbox") >= 2, "the same events were sent more than once");
        Assert.Contains(_cloud.Log, line => line.Contains("duplicates (already applied", StringComparison.Ordinal) && !line.Contains(" 0 duplicates", StringComparison.Ordinal));
    }

    [Fact]
    public async Task Cloud_crash_before_commit_leaves_no_partial_batch_and_sync_resumes()
    {
        _cloud.WithEnvironment("POS_CLOUD_FAULT", "crash-before-commit:2");
        await _cloud.KillAsync();
        await _cloud.StartAsync();

        await using var branch = await BranchUnderTest.CreateAsync(_cloud, _organization, _business, "Centre", link: false, batchSize: 3);
        var a = await branch.TerminalAsync("Caisse A");
        var orders = new List<SharedOrder> { await BranchUnderTest.PlaceAsync(a), await BranchUnderTest.PlaceAsync(a) };
        await branch.LinkAsync(_cloud);

        await Wait.UntilAsync(() => _cloud.HasExited, "cloud killed in the middle of the second batch");
        Assert.Equal(3, _cloud.Count("SELECT last_sequence FROM branch_sync_states WHERE branch_id = @p0", branch.BranchId));
        Assert.Equal(3, _cloud.Count("SELECT COUNT(*) FROM sync_events WHERE branch_id = @p0", branch.BranchId)); // batch 2 rolled back entirely
        Assert.Equal(3, branch.AckedSequence);

        _cloud.WithEnvironment("POS_CLOUD_FAULT", "");
        await _cloud.StartAsync();
        await branch.WaitSyncedAsync(_cloud);
        await branch.AssertCloudMatchesAsync(_cloud, orders);
    }
#endif

    [Fact]
    public async Task A_rejected_event_blocks_synchronization_and_is_never_skipped_or_discarded()
    {
        await using var branch = await BranchUnderTest.CreateAsync(_cloud, _organization, _business, "Centre");
        var a = await branch.TerminalAsync("Caisse A");
        var orders = new List<SharedOrder> { await BranchUnderTest.PlaceAsync(a) };
        await branch.WaitSyncedAsync(_cloud);
        var synced = branch.AckedSequence;

        // An event the cloud cannot accept (here: a schema version it does not support), followed by valid ones.
        // The payload is altered while the gateway is stopped, so no batch read earlier is still in flight.
        await _cloud.KillAsync();
        orders.Add(await BranchUnderTest.PlaceAsync(a));
        orders.Add(await BranchUnderTest.PlaceAsync(a));
        await branch.Gateway.KillAsync();
        var bad = synced + 1;
        branch.ExecuteGatewaySql($"UPDATE sync_outbox SET payload = json_set(payload, '$.schemaVersion', 99) WHERE sequence = {bad};");
        await branch.Gateway.StartAsync();
        await _cloud.StartAsync();

        await Wait.UntilAsync(() => branch.Gateway.Count("SELECT COALESCE(blocked_sequence, 0) FROM sync_state") == bad, "sync blocked on the rejected event");
        await Task.Delay(3000); // several retry cycles
        Assert.Equal(synced, branch.AckedSequence);
        Assert.Equal(synced, _cloud.Count("SELECT last_sequence FROM branch_sync_states WHERE branch_id = @p0", branch.BranchId));
        Assert.Contains("event_rejected", branch.LastSyncError, StringComparison.Ordinal);
        Assert.Equal(branch.OutboxCount, branch.Gateway.Count("SELECT MAX(sequence) FROM sync_outbox")); // nothing deleted
        Assert.True(branch.Gateway.Count($"SELECT attempts FROM sync_outbox WHERE sequence = {bad}") >= 2);

        // Operator resolution (here: the event is repaired), then synchronization resumes from exactly there.
        branch.ExecuteGatewaySql($"UPDATE sync_outbox SET payload = json_set(payload, '$.schemaVersion', 1) WHERE sequence = {bad};");
        await branch.WaitSyncedAsync(_cloud);
        await branch.AssertCloudMatchesAsync(_cloud, orders);
    }

    [Fact]
    public async Task A_real_gateway_offline_during_an_archive_reconciles_earlier_sales_and_holds_later_ones_until_restore()
    {
        await using var branch = await BranchUnderTest.CreateAsync(_cloud, _organization, _business, "Centre");
        var a = await branch.TerminalAsync("Caisse A");
        var orders = new List<SharedOrder> { await BranchUnderTest.PlaceAsync(a) };
        await branch.WaitSyncedAsync(_cloud);

        // Offline: one sale before the archive, then the branch is archived (doc 17), then one sale after it.
        await _cloud.KillAsync();
        orders.Add(await BranchUnderTest.PlaceAsync(a));
        var beforeArchive = branch.OutboxCount;
        PostgresCluster.Instance.Execute(_cloud.Database, $"UPDATE branches SET archived_at = now(), version = version + 1 WHERE id = '{branch.BranchId}';");
        await Task.Delay(50);
        orders.Add(await BranchUnderTest.PlaceAsync(a));
        await _cloud.StartAsync();

        // The earlier sale is reconciled; the later one is held (blocked, retried), never skipped or deleted.
        await Wait.UntilAsync(() => branch.Gateway.Count("SELECT COALESCE(blocked_sequence, 0) FROM sync_state") == beforeArchive + 1, "sync held after the archive");
        Assert.Equal(beforeArchive, branch.AckedSequence);
        Assert.Equal(beforeArchive, _cloud.Count("SELECT last_sequence FROM branch_sync_states WHERE branch_id = @p0", branch.BranchId));
        Assert.Equal(beforeArchive + 1, _cloud.Count("SELECT COALESCE(held_sequence, 0) FROM branch_sync_states WHERE branch_id = @p0", branch.BranchId));
        Assert.Contains("branch_archived", branch.LastSyncError, StringComparison.Ordinal);
        Assert.Equal(branch.OutboxCount, branch.Gateway.Count("SELECT MAX(sequence) FROM sync_outbox")); // nothing deleted

        // Restore: the held sales synchronize exactly once and the hold is cleared.
        PostgresCluster.Instance.Execute(_cloud.Database, $"UPDATE branches SET archived_at = NULL, version = version + 1 WHERE id = '{branch.BranchId}';");
        await branch.WaitSyncedAsync(_cloud);
        await branch.AssertCloudMatchesAsync(_cloud, orders);
        Assert.Equal(0, _cloud.Count("SELECT COALESCE(held_sequence, 0) FROM branch_sync_states WHERE branch_id = @p0", branch.BranchId));
    }

    [Fact]
    public async Task Upgrading_a_phase_1_3_gateway_exports_its_existing_orders_once()
    {
        await using var branch = await BranchUnderTest.CreateAsync(_cloud, _organization, _business, "Centre", link: false);
        var a = await branch.TerminalAsync("Caisse A");
        var orders = new List<SharedOrder> { await BranchUnderTest.PlaceAsync(a), await BranchUnderTest.PlaceAsync(a, submit: false) };

        // Back to the Phase 1.3 schema (no outbox), as an already-deployed gateway would be.
        await branch.Gateway.KillAsync();
        branch.ExecuteGatewaySql(
            // Migrations 16 → 11 first (newest first), then 10 → 2: the database is exactly a Phase 1.3 one again.
            "DROP TABLE license_state; DROP TABLE license_keys; " + // 16 (Phase 2.5)
            "DROP TABLE terminal_publication; " + // 15 (Phase 2.4H)
            "DROP TABLE stock_inventories; DROP TABLE stock_operations; DROP TABLE stock_movements; DROP TABLE stock_items; DROP TABLE stock_state; " + // 14
            "DROP TABLE qr_requests; DROP TABLE qr_state; ALTER TABLE products DROP COLUMN qr_enabled; " + // 13
            "DROP TABLE waiter_devices; ALTER TABLE terminals DROP COLUMN kind; " + // 12
            "DROP TABLE kds_devices; DROP TABLE print_job_acks; DROP TABLE printer_revisions; DROP TABLE printers; DROP TABLE side_operations; " + // 11
            "DROP TABLE prep_events; DROP TABLE prep_tickets; DROP TABLE order_line_voids; " +
            "DROP TRIGGER shared_order_lines_sent_update; ALTER TABLE shared_order_lines DROP COLUMN note; ALTER TABLE shared_order_lines DROP COLUMN voided_quantity; " +
            "DROP TABLE recovery_state; DROP TABLE recovery_quarantine; DROP TABLE backup_config; DROP TABLE backup_runs; " +
            "DROP TABLE sync_outbox; DROP TABLE cloud_link; DROP TABLE sync_state; " +
            "DROP TRIGGER products_cloud_managed_insert; DROP TRIGGER products_cloud_managed_update; DROP TRIGGER products_cloud_managed_delete; " +
            "DROP TABLE catalog_state; DROP TABLE catalog_categories; DROP TABLE catalog_history; DROP TABLE catalog_write_guard; " +
            // Phase 2.4C (migration 10): tables & orders.
            "DROP TRIGGER shared_orders_closed_final; DROP TRIGGER shared_order_lines_sent_delete; " +
            "DROP INDEX ux_shared_orders_table; DROP INDEX ix_shared_orders_created; DROP TABLE floor_revisions; DROP TABLE floor_tables; " +
            "DROP TABLE floor_spaces; DROP TABLE floor_state; DROP TABLE cash_report_prints; " +
            string.Concat(new[] { "mode", "table_id", "table_number", "space_name", "covers", "customer_name", "bill_requested_at", "merged_into_id",
                "merged_at", "discarded_at", "rounds" }.Select(c => $"ALTER TABLE shared_orders DROP COLUMN {c}; ")) +
            "ALTER TABLE shared_order_lines DROP COLUMN sent_quantity; ALTER TABLE shared_order_lines DROP COLUMN sent_at; " +
            "DROP TABLE order_payments; DROP TABLE order_refunds; DROP TABLE cash_movements; DROP TABLE cash_counts; DROP TABLE cash_sessions; DROP TRIGGER order_lines_frozen_insert; DROP TRIGGER order_lines_frozen_update; " +
            "DROP TRIGGER order_lines_frozen_delete; DROP TRIGGER order_discount_frozen; DROP TRIGGER order_paid_final; " +
            string.Concat(new[] { "discount_kind", "discount_value", "discount_reason", "discount_by_operator_id", "discount_by_operator_name",
                "discount_approved_by_id", "discount_approved_by_name", "discount_at", "split_parts", "split_base_minor", "paid_at" }
                .Select(c => $"ALTER TABLE shared_orders DROP COLUMN {c}; ")) +
            "DROP TABLE staff_state; DROP TABLE staff_members; DROP TABLE pin_guard; DROP TABLE staff_audit; ALTER TABLE operations DROP COLUMN operator_id; " +
            string.Concat(new[] { "created_by_operator_id", "created_by_operator_name", "updated_by_operator_name", "submitted_by_operator_id",
                "submitted_by_operator_name", "cancelled_at", "cancelled_by_operator_id", "cancelled_by_operator_name", "cancel_reason",
                "cancel_approved_by_id", "cancel_approved_by_name" }.Select(c => $"ALTER TABLE shared_orders DROP COLUMN {c}; ")) +
            "DELETE FROM gateway_schema WHERE version >= 2;");
        await branch.Gateway.StartAsync();
        await a.WaitConnectedAsync();

        // Migrations 2-3 re-applied: one snapshot per existing order (+ the catalog), recovery state normal; terminal identities unchanged.
        Assert.Equal(1, branch.Gateway.Count("SELECT COUNT(*) FROM recovery_state WHERE status = 'normal'"));
        Assert.Equal(2, branch.Gateway.Count("SELECT COUNT(*) FROM sync_outbox WHERE type = 'order_imported'"));
        Assert.Equal(1, branch.Gateway.Count("SELECT COUNT(*) FROM terminals WHERE id = @t AND status = 'active'", ("@t", a.TerminalId)));

        await branch.LinkAsync(_cloud);
        await branch.WaitSyncedAsync(_cloud);
        await branch.AssertCloudMatchesAsync(_cloud, orders);
    }
}
