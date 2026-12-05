using System.Net.Http.Json;
using System.Security.Authentication;
using System.Text;
using System.Text.Json;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Pos.Sync;

namespace Pos.Gateway;

public sealed record SyncOptions(int BatchSize, TimeSpan MaxBackoff, TimeSpan RequestTimeout, TimeSpan IdlePoll, TimeSpan CatalogPoll)
{
    public static SyncOptions Default { get; } = new(SyncProtocol.MaxBatchEvents, TimeSpan.FromSeconds(60), TimeSpan.FromSeconds(30), TimeSpan.FromSeconds(5), TimeSpan.FromSeconds(30));
}

/// <summary>A sync attempt that did not complete; <see cref="BlockedSequence"/> is set when one event blocks progress.</summary>
internal sealed class SyncFailureException : Exception
{
    public SyncFailureException(string message, long? blockedSequence = null) : base(message) => BlockedSequence = blockedSequence;

    public SyncFailureException() : this("Échec de synchronisation.") { }

    public SyncFailureException(string message, Exception innerException) : base(message, innerException) { }

    public long? BlockedSequence { get; }

    /// <summary>The cloud's error code when it refused a registration (invalid_code, gateway_already_active, …).</summary>
    public string? RefusalCode { get; init; }
}

/// <summary>
/// Pushes the outbox to the cloud: ordered, resumable, bounded batches; at-least-once delivery.
///
/// - The checkpoint (<c>sync_state.acked_sequence</c>) only advances to what the cloud reports as durably
///   committed. A lost acknowledgment means the same events are sent again; the cloud recognizes them as
///   duplicates. The gateway never deletes or skips an event: a rejected event blocks synchronization
///   (visible in « Pos.Gateway status » and the logs) until an operator resolves it.
/// - Failures back off exponentially (1 s, 2 s, 4 s … up to <see cref="SyncOptions.MaxBackoff"/>, ±20 % jitter).
/// - Registration with a one-time code is done here, by the gateway's own account (DPAPI-protected key).
/// - Local operations never wait for the cloud: an internet outage does not affect the branch.
/// - Recovery safety (Phase 1.5): nothing is appended or sent while the gateway is not in 'normal' state; once per
///   start it checks whether the cloud holds MORE events than this database (restored copy) and, if so, blocks
///   shared writes ('cloud_ahead'); a credential revoked by the cloud (gateway replaced) fences this gateway.
/// </summary>
public sealed partial class CloudSyncWorker(GatewayStore store, SyncOptions options, ILogger<CloudSyncWorker> logger) : BackgroundService
{
    private const int MaxBatchBytes = 1_500_000;
    private readonly SemaphoreSlim _signal = new(0, 1);
    private readonly CloudClient _cloud = new(store, options.RequestTimeout);
    private bool _cloudChecked;
    private DateTimeOffset _nextCatalogPull = DateTimeOffset.MinValue;
    private DateTimeOffset _nextStaffPull = DateTimeOffset.MinValue;
    private DateTimeOffset _nextStockPull = DateTimeOffset.MinValue;

    /// <summary>Phase 2.4G: applies the stock commands of the Owner Dashboard (pulled like the catalog).</summary>
    public StockService? Stock { get; set; }

    /// <summary>Phase 2.5 (doc 30): the signed license, pulled with the other snapshots (every 10 minutes, faster in tests).</summary>
    public LicenseService? Licensing { get; set; }

    private DateTimeOffset _nextLicensePull = DateTimeOffset.MinValue;

    /// <summary>Called after a cloud catalog revision was applied (terminals are notified).</summary>
    public Action<long>? CatalogApplied { get; set; }

    /// <summary>Phase 2.2C: a cloud staff snapshot was applied (operator sessions are re-checked).</summary>
    public Action? StaffApplied { get; set; }

#if DEBUG
    /// <summary>Test fault: "tamper" alters every received snapshot after download (its SHA-256 no longer matches).</summary>
    public string? CatalogFault { get; set; }
#endif

    /// <summary>Wakes the worker (an event was appended).</summary>
    public void Signal()
    {
        try
        {
            _signal.Release();
        }
        catch (SemaphoreFullException)
        {
        }
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        var failures = 0;
        while (!stoppingToken.IsCancellationRequested)
        {
            var more = false;
            var catalogChecked = false;
            try
            {
                Licensing?.PersistClock(); // Phase 2.5: outside any transaction, linked or not
                if (!store.GetRecoveryState().IsNormal)
                {
                    await IdleAsync(stoppingToken); // recovery: the operator reconciles explicitly (« reconcile »)
                    continue;
                }

                var link = store.GetCloudLink();
                if (link is null)
                {
                    store.PublishCatalogIfChanged();
                    await IdleAsync(stoppingToken);
                    continue;
                }

                if (!link.IsLinked)
                {
                    var registration = await _cloud.RegisterAsync(link, stoppingToken);
                    Licensing?.TrustKeys(registration.LicenseKeys);
                    store.RecordSyncSuccess();
                    failures = 0;
                    continue;
                }

                if (!_cloudChecked && await CloudIsAheadAsync(link, stoppingToken))
                {
                    continue;
                }

                _cloudChecked = true;
                catalogChecked = true;
                await CatalogStepAsync(link, stoppingToken);
                await StaffStepAsync(link, stoppingToken);
                await StockStepAsync(link, stoppingToken);
                await LicenseStepAsync(link, stoppingToken);
                if (store.PublishTerminalsIfChanged()) // Phase 2.4H: the cloud's view of the branch's tills and phones
                {
                    Signal();
                }
                store.PublishCatalogIfChanged();
                more = await PushAsync(link, stoppingToken);
                failures = 0;
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                return;
            }
            catch (CloudRevokedException ex)
            {
                // Another gateway now serves this branch: stop accepting shared writes here (no split brain).
                store.SetRecoveryState(RecoveryStatus.Fenced, ex.Message);
                store.RecordSyncFailure("Le cloud refuse les identifiants de cette passerelle : révoquée (remplacée ?). Modifications partagées suspendues.", null);
                LogFenced(logger);
            }
            catch (Exception ex) when (!stoppingToken.IsCancellationRequested)
            {
                // Never let a sync problem stop the gateway: the branch keeps working on the LAN.
                failures++;
                var message = ex switch
                {
                    SyncFailureException => ex.Message,
                    TaskCanceledException => "Cloud injoignable : délai dépassé.",
                    HttpRequestException or IOException or AuthenticationException => $"Cloud injoignable : {ex.GetBaseException().Message}",
                    JsonException => "Réponse du cloud illisible.",
                    _ => $"Erreur interne de synchronisation : {ex.GetType().Name}: {ex.Message}",
                };
                if (ex is not (SyncFailureException or TaskCanceledException or HttpRequestException or IOException or AuthenticationException or JsonException))
                {
                    LogUnexpected(logger, ex);
                }

                store.RecordSyncFailure(message, (ex as SyncFailureException)?.BlockedSequence);
                if (!catalogChecked && store.GetCloudLink() is { IsLinked: true })
                {
                    store.RecordCatalogCheck($"Catalogue non vérifié (le catalogue en service est conservé) : {message}");
                }

                LogFailure(logger, failures, message);
            }

            if (failures > 0)
            {
                await Task.Delay(Backoff(failures), stoppingToken);
            }
            else if (!more)
            {
                await IdleAsync(stoppingToken);
            }
        }
    }

    /// <summary>
    /// Phase 2.2B (doc 19): performs a requested adoption (even offline, from the staged snapshot), then pulls the business
    /// catalog when due. A catalog problem never stops event synchronization: it is recorded in catalog_state and retried at
    /// the next poll, and the catalog in force stays in service. Revocation and cancellation propagate.
    /// </summary>
    private async Task CatalogStepAsync(CloudLink link, CancellationToken ct)
    {
        try
        {
            if (store.AdoptIfRequested() is { } adopted)
            {
                CatalogApplied?.Invoke(adopted);
            }
        }
        catch (CatalogRejectedException ex)
        {
            LogCatalogRejected(logger, ex.Message); // recorded in catalog_state by the store; the local catalog stays in service
        }

        if (DateTimeOffset.UtcNow < _nextCatalogPull)
        {
            return;
        }

        _nextCatalogPull = DateTimeOffset.UtcNow + options.CatalogPoll;
        try
        {
            var known = store.KnownCatalogRevision();
            var pull = await _cloud.GetAsync<CatalogPull>(link, known is { } k ? $"/v1/sync/catalog?known={k}" : "/v1/sync/catalog", ct);
            if (pull.Snapshot is { } snapshot)
            {
#if DEBUG
                if (CatalogFault == "tamper" && snapshot.Products.Count > 0)
                {
                    snapshot = snapshot with { Products = [snapshot.Products[0] with { PriceMinor = snapshot.Products[0].PriceMinor + 1 }, .. snapshot.Products.Skip(1)] };
                }
#endif
                var outcome = store.ReceiveCatalog(snapshot);
                LogCatalogReceived(logger, snapshot.Revision, outcome);
                if (outcome == CatalogOutcome.Applied)
                {
                    CatalogApplied?.Invoke(snapshot.Revision);
                }
            }

            store.RecordCatalogCheck(null);
        }
        catch (CatalogRejectedException ex)
        {
            store.RecordCatalogCheck($"Catalogue du cloud refusé (le catalogue en service est conservé) : {ex.Message}");
            LogCatalogRejected(logger, ex.Message);
        }
        catch (Exception ex) when (ex is SyncFailureException or HttpRequestException or IOException or AuthenticationException or JsonException
            || ex is TaskCanceledException && !ct.IsCancellationRequested)
        {
            store.RecordCatalogCheck($"Catalogue non vérifié (le catalogue en service est conservé) : {ex.GetBaseException().Message}");
        }
    }

    /// <summary>
    /// Phase 2.2C (doc 20): pulls the branch staff with the catalog cadence. Like the catalog, a problem never stops event
    /// synchronization and the staff in force stays (PIN sign-in keeps working offline).
    /// </summary>
    /// <summary>Phase 2.5: pulls the branch's signed license and the trusted keys (every poll in tests, else every 10 min).</summary>
    private async Task LicenseStepAsync(CloudLink link, CancellationToken ct)
    {
        if (Licensing is null || DateTimeOffset.UtcNow < _nextLicensePull)
        {
            return;
        }

        _nextLicensePull = DateTimeOffset.UtcNow + (options.CatalogPoll <= TimeSpan.FromSeconds(5) ? options.CatalogPoll : TimeSpan.FromMinutes(10));
        try
        {
            var pull = await _cloud.GetAsync<LicensePull>(link, "/v1/sync/license", ct);
            Licensing.TrustKeys(pull.Keys);
            if (pull.License is { } license)
            {
                Licensing.Receive(license, link.GatewayId);
            }
        }
        catch (Exception ex) when (ex is SyncFailureException or HttpRequestException or IOException or AuthenticationException or JsonException or GatewayException
            || ex is TaskCanceledException && !ct.IsCancellationRequested)
        {
            _nextLicensePull = DateTimeOffset.UtcNow + TimeSpan.FromSeconds(Math.Min(60, options.CatalogPoll.TotalSeconds));
            LogLicenseFailed(logger, ex.GetType().Name);
        }
    }

    [LoggerMessage(Level = LogLevel.Warning, Message = "License pull failed: {Error}")]
    private static partial void LogLicenseFailed(ILogger logger, string error);

    /// <summary>
    /// Phase 2.4G: pulls the dashboard's stock commands after the applied cursor and applies them in order (each one
    /// idempotent, its outcome reported by a stock event). A failure only delays them: they stay queued in the cloud.
    /// </summary>
    private async Task StockStepAsync(CloudLink link, CancellationToken ct)
    {
        if (Stock is null || DateTimeOffset.UtcNow < _nextStockPull)
        {
            return;
        }

        _nextStockPull = DateTimeOffset.UtcNow + options.CatalogPoll;
        try
        {
            var page = await _cloud.GetAsync<StockCommandPage>(link, $"/v1/sync/stock-commands?after={Stock.CommandCursor()}", ct);
            foreach (var command in page.Commands.OrderBy(c => c.Seq))
            {
                Stock.ApplyCommand(command);
            }
        }
        catch (Exception ex) when (ex is SyncFailureException or HttpRequestException or IOException or AuthenticationException or JsonException or GatewayException
            || ex is TaskCanceledException && !ct.IsCancellationRequested)
        {
            LogStockCommandsFailed(logger, ex.GetType().Name);
        }
    }

    [LoggerMessage(Level = LogLevel.Warning, Message = "Stock commands pull failed: {Error}")]
    private static partial void LogStockCommandsFailed(ILogger logger, string error);

    private async Task StaffStepAsync(CloudLink link, CancellationToken ct)
    {
        if (DateTimeOffset.UtcNow < _nextStaffPull)
        {
            return;
        }

        _nextStaffPull = DateTimeOffset.UtcNow + options.CatalogPoll;
        try
        {
            var known = store.KnownStaffRevision();
            var pull = await _cloud.GetAsync<StaffPull>(link, known is { } k ? $"/v1/sync/staff?known={k}" : "/v1/sync/staff", ct);
            if (pull.Snapshot is { } snapshot)
            {
                var outcome = store.ReceiveStaff(snapshot);
                LogStaffReceived(logger, snapshot.Revision, snapshot.Members.Count, outcome);
                if (outcome == StaffOutcome.Applied)
                {
                    StaffApplied?.Invoke();
                }
            }

            store.RecordStaffCheck(null);
        }
        catch (StaffRejectedException ex)
        {
            store.RecordStaffCheck($"Personnel du cloud refusé (le personnel en service est conservé) : {ex.Message}");
            LogStaffRejected(logger, ex.Message);
        }
        catch (Exception ex) when (ex is SyncFailureException or HttpRequestException or IOException or AuthenticationException or JsonException
            || ex is TaskCanceledException && !ct.IsCancellationRequested)
        {
            store.RecordStaffCheck($"Personnel non vérifié (le personnel en service est conservé) : {ex.GetBaseException().Message}");
        }
    }

    internal TimeSpan Backoff(int failures)
    {
        var seconds = Math.Min(options.MaxBackoff.TotalSeconds, Math.Pow(2, Math.Min(failures - 1, 16)));
        return TimeSpan.FromSeconds(seconds * (0.8 + (0.4 * Random.Shared.NextDouble())));
    }

    private async Task IdleAsync(CancellationToken ct)
    {
        try
        {
            await _signal.WaitAsync(options.IdlePoll, ct);
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested)
        {
        }
    }

    /// <summary>A database restored (or copied) from an older state is behind the cloud: block writes before anything diverges.</summary>
    private async Task<bool> CloudIsAheadAsync(CloudLink link, CancellationToken ct)
    {
        var cloud = await _cloud.GetAsync<SyncCloudState>(link, "/v1/sync/state", ct);
        var local = store.GetSyncStatus().LastSequence;
        if (cloud.LastSequence <= local)
        {
            return false;
        }

        store.SetRecoveryState(RecoveryStatus.CloudAhead,
            $"Le cloud a {cloud.LastSequence} événements pour cette succursale, cette base seulement {local} (restaurée ou copiée ?). " +
            "Arrêtez la passerelle puis exécutez « Pos.Gateway reconcile ».");
        LogCloudAhead(logger, cloud.LastSequence, local);
        return true;
    }

    /// <summary>Sends the next bounded batch. Returns true when more events may be waiting.</summary>
    private async Task<bool> PushAsync(CloudLink link, CancellationToken ct)
    {
        var status = store.GetSyncStatus();
        var events = store.PendingEvents(status.AckedSequence, options.BatchSize, MaxBatchBytes);
        if (events.Count == 0)
        {
            return false;
        }

        var body = Encoding.UTF8.GetBytes($"{{\"events\":[{string.Join(',', events.Select(e => e.Payload))}]}}");
        store.MarkAttempt(events[0].Sequence, events[^1].Sequence);
        using var response = await _cloud.SendSignedAsync(link, HttpMethod.Post, "/v1/sync/events", body, ct);
        await CloudClient.ThrowIfRefusedAsync(response, ct);
        if (!response.IsSuccessStatusCode)
        {
            var error = await CloudClient.ReadErrorAsync(response, ct);
            throw new SyncFailureException($"Le cloud a répondu {(int)response.StatusCode} ({error}).");
        }

        var result = await response.Content.ReadFromJsonAsync<SyncBatchResult>(SyncProtocol.Json, ct)
            ?? throw new SyncFailureException("Réponse du cloud vide.");
        var localLast = store.GetSyncStatus().LastSequence;
        if (result.LastAcceptedSequence > localLast)
        {
            store.SetRecoveryState(RecoveryStatus.CloudAhead,
                $"Le cloud a déjà {result.LastAcceptedSequence} événements, la passerelle seulement {localLast}. Exécutez « Pos.Gateway reconcile ».");
            throw new SyncFailureException(
                $"Le cloud a déjà {result.LastAcceptedSequence} événements pour cette succursale, la passerelle seulement {localLast} (passerelle restaurée ou remplacée ?). Réconciliation manuelle requise.",
                localLast + 1);
        }

        if (result.LastAcceptedSequence > status.AckedSequence)
        {
            store.AckThrough(result.LastAcceptedSequence);
        }

        var accepted = result.Outcomes.Count(o => o.Status == SyncOutcomeStatus.Accepted);
        var duplicates = result.Outcomes.Count - accepted;
        LogPushed(logger, events[0].Sequence, events[^1].Sequence, accepted, duplicates, result.LastAcceptedSequence);

        if (result.Rejected is { } rejected)
        {
            if (rejected.Code == SyncRejectionCodes.SequenceGap && rejected.ExpectedSequence is { } expected && expected - 1 < status.AckedSequence)
            {
                store.Rewind(expected - 1); // the cloud lost acknowledged events: resend them
                return true;
            }

            throw new SyncFailureException($"Synchronisation bloquée à la séquence {rejected.Sequence} : {rejected.Code} — {rejected.Message}", rejected.Sequence);
        }

        store.RecordSyncSuccess();
        return events.Count == options.BatchSize || events[^1].Sequence < localLast;
    }

    public override void Dispose()
    {
        base.Dispose();
        _cloud.Dispose();
        _signal.Dispose();
    }

    [LoggerMessage(Level = LogLevel.Information, Message = "Cloud sync: sent {FirstSequence}..{LastSequence}, {Accepted} accepted, {Duplicates} already known (replay), cloud checkpoint {CloudSequence}")]
    private static partial void LogPushed(ILogger logger, long firstSequence, long lastSequence, int accepted, int duplicates, long cloudSequence);

    [LoggerMessage(Level = LogLevel.Information, Message = "Cloud catalog revision {Revision}: {Outcome}")]
    private static partial void LogCatalogReceived(ILogger logger, long revision, CatalogOutcome outcome);

    [LoggerMessage(Level = LogLevel.Error, Message = "Cloud catalog refused, the catalog in service is kept: {Reason}")]
    private static partial void LogCatalogRejected(ILogger logger, string reason);

    [LoggerMessage(Level = LogLevel.Information, Message = "Cloud staff revision {Revision} ({Members} members): {Outcome}")]
    private static partial void LogStaffReceived(ILogger logger, long revision, int members, StaffOutcome outcome);

    [LoggerMessage(Level = LogLevel.Error, Message = "Cloud staff refused, the staff in service is kept: {Reason}")]
    private static partial void LogStaffRejected(ILogger logger, string reason);

    [LoggerMessage(Level = LogLevel.Error, Message = "Unexpected cloud sync error")]
    private static partial void LogUnexpected(ILogger logger, Exception exception);

    [LoggerMessage(Level = LogLevel.Warning, Message = "Cloud sync attempt failed ({Failures} in a row): {Reason}. Events stay in the outbox; retrying with backoff.")]
    private static partial void LogFailure(ILogger logger, int failures, string reason);

    [LoggerMessage(Level = LogLevel.Critical, Message = "The cloud revoked this gateway's credential (replaced?): shared writes are suspended on this gateway")]
    private static partial void LogFenced(ILogger logger);

    [LoggerMessage(Level = LogLevel.Critical, Message = "The cloud holds {CloudSequence} events for this branch but this database only {LocalSequence}: shared writes blocked until « reconcile »")]
    private static partial void LogCloudAhead(ILogger logger, long cloudSequence, long localSequence);
}
