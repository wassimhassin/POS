using System.Text.Json;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Pos.Sync;

namespace Pos.Gateway;

/// <summary>
/// Phase 2.4F (doc 27): relays customer QR orders between the cloud and the branch over the gateway's signed, outbound-only
/// channel. Two loops:
/// <list type="bullet">
/// <item>pull: a long poll of the cloud inbox (GET /v1/sync/qr?after=cursor); every poll also proves to the cloud that the
/// branch is reachable (customers can order only then). New submissions are stored before the cursor moves, so an
/// interruption at any point re-delivers instead of losing; in automatic mode they are accepted at once.</item>
/// <item>report: decisions and preparation progress (versioned, repeated until acknowledged) and the tables' occupancy
/// (POST /v1/sync/qr), on every change and at least every 30 s.</item>
/// </list>
/// Local operations never wait for this: without internet the tills and phones keep working, only QR ordering pauses.
/// </summary>
public sealed partial class QrRelayWorker : BackgroundService
{
    private static readonly TimeSpan ReportEvery = TimeSpan.FromSeconds(30);
    private readonly GatewayStore _store;
    private readonly QrService _qr;
    private readonly int _wait;
    private readonly ILogger<QrRelayWorker> _logger;
    private readonly CloudClient _poll;
    private readonly CloudClient _report;
    private readonly SemaphoreSlim _signal = new(0, 1);

    public QrRelayWorker(GatewayStore store, QrService qr, int waitSeconds, TimeSpan requestTimeout, ILogger<QrRelayWorker> logger)
    {
        _store = store;
        _qr = qr;
        _wait = Math.Clamp(waitSeconds, 0, QrProtocol.MaxWaitSeconds);
        _logger = logger;
        _poll = new CloudClient(store, TimeSpan.FromSeconds(_wait) + requestTimeout);
        _report = new CloudClient(store, requestTimeout);
    }

    /// <summary>Wakes the report loop (a request was stored or decided, preparation progressed, an order changed).</summary>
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

    protected override Task ExecuteAsync(CancellationToken stoppingToken) => Task.WhenAll(PullLoopAsync(stoppingToken), ReportLoopAsync(stoppingToken));

    public override void Dispose()
    {
        _poll.Dispose();
        _report.Dispose();
        _signal.Dispose();
        base.Dispose();
    }

    private async Task PullLoopAsync(CancellationToken ct)
    {
        var failures = 0;
        while (!ct.IsCancellationRequested)
        {
            try
            {
                if (!_store.GetRecoveryState().IsNormal || _store.GetCloudLink() is not { IsLinked: true } link)
                {
                    await Task.Delay(TimeSpan.FromSeconds(5), ct);
                    continue;
                }

                var inbox = await _poll.GetAsync<QrInbox>(link, $"/v1/sync/qr?after={Cursor()}&wait={_wait}", ct);
                var (fresh, _) = _qr.Store(inbox);
                if (fresh.Count > 0 && _qr.AutoMode())
                {
                    foreach (var id in fresh)
                    {
                        try
                        {
                            _qr.Accept(null, id);
                        }
                        catch (GatewayException ex) when (ex.Code == "price_changed")
                        {
                            _qr.Reject(QrService.AutoActor, id, QrService.PriceChangedReason); // never a silent price change
                        }
                        catch (GatewayException ex)
                        {
                            LogAutoRefused(_logger, id, ex.Code); // left pending: the staff decide
                        }
                    }
                }

                failures = 0;
            }
            catch (OperationCanceledException) when (ct.IsCancellationRequested)
            {
                return;
            }
            catch (Exception ex) when (!ct.IsCancellationRequested)
            {
                failures++;
                _qr.RecordPollFailure(ex is SyncFailureException ? ex.Message : $"Cloud injoignable : {ex.GetBaseException().Message}");
                LogPollFailed(_logger, failures, ex.GetType().Name);
                await Task.Delay(TimeSpan.FromSeconds(Math.Min(30, Math.Pow(2, Math.Min(failures, 5)))), ct);
            }
        }
    }

    private async Task ReportLoopAsync(CancellationToken ct)
    {
        string? lastTables = null;
        var lastSent = DateTimeOffset.MinValue;
        var failures = 0;
        while (!ct.IsCancellationRequested)
        {
            try
            {
                await _signal.WaitAsync(failures > 0 ? TimeSpan.FromSeconds(Math.Min(30, 2 * failures)) : TimeSpan.FromSeconds(5), ct);
                if (!_store.GetRecoveryState().IsNormal || _store.GetCloudLink() is not { IsLinked: true } link)
                {
                    continue;
                }

                _qr.RefreshProgress();
                var report = _qr.Report();
                var tables = JsonSerializer.Serialize(report.Tables, SyncProtocol.Json);
                if (report.Updates.Count == 0 && tables == lastTables && DateTimeOffset.UtcNow - lastSent < ReportEvery)
                {
                    continue;
                }

                using var response = await _report.SendSignedAsync(link, HttpMethod.Post, "/v1/sync/qr", JsonSerializer.SerializeToUtf8Bytes(report, SyncProtocol.Json), ct);
                await CloudClient.ThrowIfRefusedAsync(response, ct);
                if (!response.IsSuccessStatusCode)
                {
                    throw new SyncFailureException($"Le cloud a répondu {(int)response.StatusCode} ({await CloudClient.ReadErrorAsync(response, ct)}).");
                }

                _qr.MarkReported(report.Updates);
                (lastTables, lastSent, failures) = (tables, DateTimeOffset.UtcNow, 0);
                if (report.Updates.Count == QrProtocol.MaxUpdates)
                {
                    Signal(); // more to send
                }
            }
            catch (OperationCanceledException) when (ct.IsCancellationRequested)
            {
                return;
            }
            catch (Exception ex) when (!ct.IsCancellationRequested)
            {
                failures++;
                LogReportFailed(_logger, failures, ex.GetType().Name);
            }
        }
    }

    private long Cursor()
    {
        using var connection = _store.Database.OpenConnection();
        return Convert.ToInt64(GatewayStore.Scalar(connection, null, "SELECT cursor FROM qr_state WHERE id = 1;"), System.Globalization.CultureInfo.InvariantCulture);
    }

    [LoggerMessage(Level = LogLevel.Warning, Message = "QR inbox poll failed ({Failures}): {Error}")]
    private static partial void LogPollFailed(ILogger logger, int failures, string error);

    [LoggerMessage(Level = LogLevel.Warning, Message = "QR report failed ({Failures}): {Error}")]
    private static partial void LogReportFailed(ILogger logger, int failures, string error);

    [LoggerMessage(Level = LogLevel.Information, Message = "QR request {RequestId} not accepted automatically ({Code}): left to the staff")]
    private static partial void LogAutoRefused(ILogger logger, string requestId, string code);
}
