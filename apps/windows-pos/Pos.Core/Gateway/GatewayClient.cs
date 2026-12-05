using System.Globalization;
using System.Net;
using System.Net.Http.Json;
using System.Net.Security;
using System.Runtime.Versioning;
using System.Security.Authentication;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using System.Text.Json;
using Microsoft.AspNetCore.Http.Connections;
using Microsoft.AspNetCore.SignalR.Client;
using Microsoft.Extensions.Logging;

namespace Pos.Core.Gateway;

public static class GatewayState
{
    public const string NotConfigured = "not_configured";
    public const string Connecting = "connecting";
    public const string Connected = "connected";
    public const string Offline = "offline";
}

public sealed record GatewayStatus(
    string State,
    string TerminalId,
    string? TerminalName,
    string? BranchName,
    string? GatewayUrl,
    string? LastError,
    string Since,
    int PendingOperations);

/// <summary>Operator-facing message, e.g. the outcome of an operation interrupted by a disconnection.</summary>
public sealed record GatewayNotice(long Id, string Tone, string Message, string At);

/// <summary>
/// Phase 2.2C: staff sign-in on this till. <see cref="Required"/>: the branch has staff, so shared orders need a signed-in
/// operator (the UI shows the PIN screen). The operator token stays in memory only: a POS restart asks for the PIN again.
/// </summary>
/// <see cref="Known"/> (Phase 2.3): the gateway reported its staff since this POS started (false: offline since start).
public sealed record OperatorState(bool Required, int PinLength, OperatorInfo? Current, bool Known = false);

/// <summary><see cref="CatalogRevision"/>: the cloud catalog revision applied on this till (the UI reloads products when it changes).</summary>
public sealed record GatewaySnapshot(
    GatewayStatus Status,
    IReadOnlyList<SharedOrder> Orders,
    IReadOnlyList<GatewayNotice> Notices,
    long? CatalogRevision,
    OperatorState Operator,
    FloorLayout? Floor = null,
    PrintersSnapshot? Printers = null,
    QrRequestsSnapshot? Qr = null,
    StockSnapshot? Stock = null);

/// <summary>
/// A terminal's connection to the branch gateway.
///  - TLS with certificate pinning (SHA-256 received at enrollment); no CA, no plain HTTP.
///  - Challenge/response login with the terminal's private key; automatic re-login after a gateway restart.
///  - SignalR only notifies: after every (re)connection the full snapshot is reloaded, and an update is
///    applied only if its version is newer than the cached one.
///  - Fail closed: shared-order mutations are refused while the gateway is not connected (no offline queue).
///  - A mutation whose outcome is unknown (timeout, crash) stays in a durable pending list and is resolved
///    on the next connection: the gateway either returns its result or burns its ID — never applied twice.
/// </summary>
[SupportedOSPlatform("windows")]
public sealed partial class GatewayClient : IAsyncDisposable
{
    private const int MaxNotices = 20;
    private static readonly TimeSpan RequestTimeout = TimeSpan.FromSeconds(5);

    // Enrollment is a one-off interactive step whose first request (TLS, cold gateway) can be slow on a loaded
    // machine: a longer per-attempt timeout, and transport failures are retried. Retrying is safe because the
    // gateway repeats an enrollment for the same terminal identity and key (a lost reply never burns the code).
    private static readonly TimeSpan EnrollAttemptTimeout = TimeSpan.FromSeconds(15);
    private const int EnrollAttempts = 3;
    private static readonly TimeSpan[] ReconnectDelays = [TimeSpan.FromMilliseconds(500), TimeSpan.FromSeconds(1), TimeSpan.FromSeconds(2), TimeSpan.FromSeconds(5)];

    private readonly TerminalStore _store;
    private readonly ILogger _logger;
    private readonly Lock _gate = new();
    private readonly Lock _catalogApply = new();
    private readonly SemaphoreSlim _linkChanged = new(0, 1);
    private readonly CancellationTokenSource _disposed = new();

    private Dictionary<string, SharedOrder> _orders = new(StringComparer.Ordinal);
    private TerminalCatalogInfo? _catalog;
    private FloorLayout? _floor; // Phase 2.4C
    private PrintersSnapshot? _printers; // Phase 2.4D
    private QrRequestsSnapshot? _qr; // Phase 2.4F
    private StockSnapshot? _stock; // Phase 2.4G
    private readonly List<GatewayNotice> _notices = [];
    private long _nextNoticeId = 1;
    private GatewayStatus _status;
    private HttpClient? _http;
    private GatewayLink? _link;
    private string? _token;
    private CancellationTokenSource? _session; // the current connection; cancelled by an unpair
    private StaffStatusInfo? _staff;
    private OperatorLoginResponse? _operator; // memory only

    public GatewayClient(TerminalStore store, ILogger<GatewayClient> logger)
    {
        ArgumentNullException.ThrowIfNull(store);
        _store = store;
        _logger = logger;
        _link = store.GetLink();
        _catalog = store.GetCatalogInfo();
        _status = NewStatus(_link is null ? GatewayState.NotConfigured : GatewayState.Connecting, null);
    }

    /// <summary>Raised (on a background thread) whenever status, orders or notices change.</summary>
    public event Action? Changed;

    public GatewaySnapshot Snapshot()
    {
        lock (_gate)
        {
            return new GatewaySnapshot(
                _status with { PendingOperations = _store.ListPending().Count },
                [.. _orders.Values.OrderByDescending(o => o.Status == SharedOrderStatus.Open).ThenByDescending(o => o.Number)],
                [.. _notices],
                _catalog?.Revision,
                new OperatorState(_staff?.Required ?? false, _staff?.PinLength ?? 4, _operator?.Operator, _staff is not null),
                _floor,
                _printers,
                _qr,
                _stock);
        }
    }

    /// <summary>Phase 2.3: whether the branch has staff (PIN required); null until the gateway reported it.</summary>
    public bool? StaffRequired
    {
        get
        {
            lock (_gate)
            {
                return _staff?.Required;
            }
        }
    }

    public GatewayStatus Status
    {
        get
        {
            lock (_gate)
            {
                return _status;
            }
        }
    }

    /// <summary>
    /// Phase 2.2B: the cloud-managed catalog this till last applied from its gateway (its products are in the local products
    /// table), or null while the till sells its own catalog. The gateway still prices shared-order lines from its catalog.
    /// </summary>
    public TerminalCatalogInfo? Catalog
    {
        get
        {
            lock (_gate)
            {
                return _catalog;
            }
        }
    }

    public SharedOrder? Order(string orderId)
    {
        lock (_gate)
        {
            return _orders.GetValueOrDefault(orderId);
        }
    }

    /// <summary>Phase 2.4C: the branch floor plan as last loaded from the gateway (null until the first load).</summary>
    public FloorLayout? Floor
    {
        get
        {
            lock (_gate)
            {
                return _floor;
            }
        }
    }

    // ------------------------------------------------------------------ enrollment

    public async Task<EnrollResponse> EnrollAsync(string gatewayUrl, string fingerprint, string code, CancellationToken cancellationToken = default)
    {
        if (_store.GetLink() is not null)
        {
            throw new PosValidationException("already_enrolled", "Ce terminal est déjà appairé à une passerelle.");
        }

        var baseUri = ParseGatewayUrl(gatewayUrl);
        var pin = GatewayProtocol.NormalizeFingerprint(fingerprint)
            ?? throw new PosValidationException("invalid_fingerprint", "Empreinte invalide : 64 caractères hexadécimaux attendus.");
        code = GatewayProtocol.NormalizeCode(code);
        if (code.Length is < 10 or > 40)
        {
            throw new PosValidationException("invalid_code", "Code d'appairage invalide.");
        }

        var (terminalId, publicKey) = _store.GetOrCreateIdentity();
        var request = new EnrollRequest(code, terminalId, Convert.ToBase64String(publicKey),
            Convert.ToBase64String(_store.Sign(GatewayProtocol.EnrollPayload(terminalId, code, pin))));

        using var http = CreateHttpClient(baseUri, pin, Timeout.InfiniteTimeSpan);
        HttpResponseMessage? response = null;
        for (var attempt = 1; response is null; attempt++)
        {
            using var attemptTimeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
            attemptTimeout.CancelAfter(EnrollAttemptTimeout);
            try
            {
                response = await http.PostAsJsonAsync("v1/enroll", request, GatewayProtocol.Json, attemptTimeout.Token).ConfigureAwait(false);
            }
            catch (HttpRequestException ex) when (ex.InnerException is AuthenticationException)
            {
                throw new PosValidationException("certificate_mismatch",
                    "Le certificat présenté ne correspond pas à l'empreinte saisie. Vérifiez l'empreinte : ce n'est peut-être pas votre passerelle.");
            }
            catch (Exception ex) when ((ex is HttpRequestException or TaskCanceledException) && !cancellationToken.IsCancellationRequested)
            {
                LogEnrollRetry(_logger, attempt, ex.GetType().Name);
                if (attempt >= EnrollAttempts)
                {
                    throw new PosValidationException("gateway_unavailable", $"Passerelle injoignable à {baseUri}: {ex.Message}");
                }

                await Task.Delay(TimeSpan.FromSeconds(1), cancellationToken).ConfigureAwait(false);
            }
        }

        using (response)
        {
            if (!response.IsSuccessStatusCode)
            {
                var error = await ReadError(response).ConfigureAwait(false);
                throw new PosValidationException(error.Code, error.Code == "unauthorized"
                    ? "Code d'appairage invalide, expiré ou déjà utilisé."
                    : error.Message);
            }

            var enrolled = (await response.Content.ReadFromJsonAsync<EnrollResponse>(GatewayProtocol.Json, cancellationToken).ConfigureAwait(false))!;
            var link = new GatewayLink(baseUri.ToString(), pin, enrolled.BranchId, enrolled.BranchName, enrolled.TerminalName,
                DateTimeOffset.UtcNow.ToString("O", CultureInfo.InvariantCulture));
            _store.SaveLink(link);
            lock (_gate)
            {
                _link = link;
                _status = NewStatus(GatewayState.Connecting, null);
            }

            LogEnrolled(_logger, terminalId, enrolled.TerminalName, enrolled.BranchName, baseUri);
            _linkChanged.Release();
            RaiseChanged();
            return enrolled;
        }
    }

    /// <summary>
    /// Unpairs this till (replacement, reassignment): forgets the gateway link AND the terminal identity, so a later
    /// pairing registers a NEW identity and key (the old one should be revoked on the gateway). Shared orders live on
    /// the gateway and are untouched; local settings stay. Operations still awaiting the gateway's answer are not
    /// dropped silently: unpairing is refused unless the operator explicitly confirms abandoning them (logged).
    /// </summary>
    public void Unpair(bool discardPending)
    {
        var pending = _store.ListPending();
        if (pending.Count > 0 && !discardPending)
        {
            throw new PosValidationException("pending_operations",
                $"{pending.Count} opération(s) partagée(s) attendent encore la réponse de la passerelle. Reconnectez ce terminal pour les résoudre, " +
                "ou confirmez explicitement leur abandon (elles ont peut-être été appliquées par la passerelle).");
        }

        foreach (var p in pending)
        {
            LogPendingAbandoned(_logger, p.OperationId, p.Type, p.Description);
        }

        var previous = _store.Unpair();
        CancellationTokenSource? session;
        lock (_gate)
        {
            _link = null;
            _token = null;
            _staff = null;
            _operator = null;
            _orders = new(StringComparer.Ordinal);
            _status = NewStatus(GatewayState.NotConfigured, null);
            session = _session;
        }

        try
        {
            session?.Cancel();
        }
        catch (ObjectDisposedException)
        {
        }

        LogUnpaired(_logger, previous ?? "?", pending.Count);
        RaiseChanged();
    }

    // ------------------------------------------------------------------ connection loop

    /// <summary>Keeps the terminal connected for its whole lifetime (never gives up, never switches gateway).</summary>
    public async Task RunAsync(CancellationToken cancellationToken)
    {
        using var linked = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken, _disposed.Token);
        var ct = linked.Token;
        var failures = 0;
        while (!ct.IsCancellationRequested)
        {
            GatewayLink? link;
            lock (_gate)
            {
                link = _link;
            }

            if (link is null)
            {
                await _linkChanged.WaitAsync(ct).ConfigureAwait(false);
                continue;
            }

            SetStatus(failures == 0 ? GatewayState.Connecting : GatewayState.Offline, failures == 0 ? null : _status.LastError);
            HubConnection? hub = null;
            using var session = CancellationTokenSource.CreateLinkedTokenSource(ct);
            lock (_gate)
            {
                _session = session;
            }

            try
            {
                _http ??= CreateHttpClient(new Uri(link.GatewayUrl), link.CertificateSha256);
                await AuthenticateAsync(link, session.Token).ConfigureAwait(false);

                var closed = new TaskCompletionSource<Exception?>(TaskCreationOptions.RunContinuationsAsynchronously);
                hub = BuildHub(link);
                hub.On<OrderChangedEvent>(GatewayProtocol.OrderChangedMethod, e => Apply(e.Order));
                hub.On<CatalogChangedEvent>(GatewayProtocol.CatalogChangedMethod, e => _ = ReloadCatalogAsync(link, e.Revision, session.Token));
                hub.On<StaffChangedEvent>(GatewayProtocol.StaffChangedMethod, e => _ = ReloadStaffAsync(link, e.Revision, session.Token));
                hub.On<FloorChangedEvent>(GatewayProtocol.FloorChangedMethod, e => _ = ReloadFloorAsync(link, e.Revision, session.Token));
                hub.On<PrepChangedEvent>(GatewayProtocol.PrepChangedMethod, e => ApplyPrep(e.Orders));
                hub.On<PrintersChangedEvent>(GatewayProtocol.PrintersChangedMethod, e => _ = ReloadPrintersAsync(link, e.Revision, session.Token));
                hub.On<QrChangedEvent>(GatewayProtocol.QrChangedMethod, e => _ = ReloadQrAsync(link, session.Token));
                hub.On<StockChangedEvent>(GatewayProtocol.StockChangedMethod, e => _ = ReloadStockAsync(link, e.Revision, session.Token));
                hub.Closed += ex =>
                {
                    closed.TrySetResult(ex);
                    return Task.CompletedTask;
                };
                await hub.StartAsync(session.Token).ConfigureAwait(false);

                // Subscribed first, then snapshot: no update can fall in between.
                await ResolvePendingAsync(link, session.Token).ConfigureAwait(false);
                await RefreshAsync(link, session.Token).ConfigureAwait(false);
                await RefreshCatalogAsync(link, session.Token).ConfigureAwait(false);
                await RefreshStaffAsync(link, session.Token).ConfigureAwait(false);
                await ReloadFloorAsync(link, 0, session.Token).ConfigureAwait(false);
                await ReloadPrintersAsync(link, 0, session.Token).ConfigureAwait(false);
                await ReloadQrAsync(link, session.Token).ConfigureAwait(false);
                await ReloadStockAsync(link, 0, session.Token).ConfigureAwait(false);
                failures = 0;
                SetStatus(GatewayState.Connected, null);
                LogConnected(_logger, link.GatewayUrl);

                var reason = await closed.Task.WaitAsync(session.Token).ConfigureAwait(false);
                LogDisconnected(_logger, reason?.Message ?? "closed by gateway");
                failures = 1; // stay "offline" (not "connecting") until a reconnection actually succeeds
                SetStatus(GatewayState.Offline, "Connexion à la passerelle perdue.");
            }
            catch (OperationCanceledException) when (ct.IsCancellationRequested)
            {
                break;
            }
            catch (OperationCanceledException) when (session.IsCancellationRequested)
            {
                // Unpaired: drop this connection; the loop waits for a new pairing.
                _http?.Dispose();
                _http = null;
                failures = 0;
                continue;
            }
#pragma warning disable CA1031 // The loop must survive any network/protocol failure and keep retrying.
            catch (Exception ex)
#pragma warning restore CA1031
            {
                failures++;
                LogConnectFailed(_logger, failures, Describe(ex));
                SetStatus(GatewayState.Offline, Describe(ex));
            }
            finally
            {
                if (hub is not null)
                {
                    await hub.DisposeAsync().ConfigureAwait(false);
                }
            }

            try
            {
                await Task.Delay(ReconnectDelays[Math.Min(failures, ReconnectDelays.Length - 1)], ct).ConfigureAwait(false);
            }
            catch (OperationCanceledException)
            {
                break;
            }
        }
    }

    // ------------------------------------------------------------------ shared-order commands

    public Task<OperationResult> CreateOrderAsync(string operationId, string? label, CancellationToken ct = default) =>
        MutateAsync(operationId, "create_order", "Nouvelle commande", "orders", new CreateOrderRequest(operationId, label), ct);

    public Task<OperationResult> AddItemAsync(string operationId, string orderId, string productId, int quantity, CancellationToken ct = default) =>
        MutateAsync(operationId, "add_item", $"Ajout de {quantity} × {productId}", $"orders/{RequireId(orderId)}/items",
            new AddItemRequest(operationId, productId, quantity), ct);

    public Task<OperationResult> SetQuantityAsync(string operationId, string orderId, string productId, int quantity, long expectedVersion, CancellationToken ct = default) =>
        MutateAsync(operationId, "set_quantity", $"Quantité {productId} → {quantity}", $"orders/{RequireId(orderId)}/quantity",
            new SetQuantityRequest(operationId, productId, quantity, expectedVersion), ct);

    public Task<OperationResult> SubmitAsync(string operationId, string orderId, long expectedVersion, CancellationToken ct = default) =>
        MutateAsync(operationId, "submit", "Envoi en préparation", $"orders/{RequireId(orderId)}/submit",
            new SubmitRequest(operationId, expectedVersion), ct);

    /// <summary>Phase 2.2C: cancels an order with a reason; <paramref name="approvalToken"/> comes from <see cref="AuthorizeAsync"/>.</summary>
    public Task<OperationResult> CancelOrderAsync(string operationId, string orderId, long expectedVersion, string reason, string? approvalToken, CancellationToken ct = default) =>
        MutateAsync(operationId, "cancel_order", "Annulation de commande", $"orders/{RequireId(orderId)}/cancel",
            new CancelOrderRequest(operationId, expectedVersion, reason, approvalToken), ct);

    // ------------------------------------------------------------------ Phase 2.4A: payments, discount, refunds (doc 22)

    /// <summary>Records a payment on the gateway (idempotent by operation id; refused if the order changed since the version seen).</summary>
    public Task<OperationResult> RecordPaymentAsync(string operationId, string orderId, RecordPaymentRequest request, CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(request);
        return MutateAsync(operationId, "record_payment", $"Paiement {request.Method} {Money.FormatTnd(request.AmountMinor)}",
            $"orders/{RequireId(orderId)}/payments", request with { OperationId = operationId }, ct);
    }

    public Task<OperationResult> SetDiscountAsync(string operationId, string orderId, SetDiscountRequest request, CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(request);
        return MutateAsync(operationId, "set_discount", request.Kind is null ? "Retrait de la remise" : "Remise",
            $"orders/{RequireId(orderId)}/discount", request with { OperationId = operationId }, ct);
    }

    public Task<OperationResult> RefundAsync(string operationId, string orderId, RefundRequest request, CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(request);
        return MutateAsync(operationId, "refund", $"Remboursement {request.Method} {Money.FormatTnd(request.AmountMinor)}",
            $"orders/{RequireId(orderId)}/refunds", request with { OperationId = operationId }, ct);
    }

    /// <summary>
    /// The order as the gateway holds it now (receipts are printed from this, never from UI data). When the gateway cannot be
    /// reached, the last state it pushed to this till is used (a receipt can still be reprinted offline).
    /// </summary>
    public async Task<SharedOrder> GetOrderAsync(string orderId, CancellationToken ct = default)
    {
        RequireId(orderId);
        try
        {
            var link = RequireConnected();
            using var response = await SendAsync(link, HttpMethod.Get, $"orders/{orderId}", null, ct).ConfigureAwait(false);
            await EnsureSuccess(response).ConfigureAwait(false);
            var order = (await response.Content.ReadFromJsonAsync<SharedOrder>(GatewayProtocol.Json, ct).ConfigureAwait(false))!;
            Apply(order);
            return order;
        }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException or PosValidationException { Code: "gateway_unavailable" } && !ct.IsCancellationRequested)
        {
            return Order(orderId) ?? throw new PosValidationException("order_not_found", "Commande introuvable sur ce poste (passerelle injoignable).");
        }
    }

    // ------------------------------------------------------------------ Phase 2.4C: tables, service and history (doc 24)

    /// <summary>Creates (no order id) or updates an order as a whole; <see cref="SaveOrderRequest.Send"/> sends a new round.</summary>
    public Task<OperationResult> SaveOrderAsync(string operationId, SaveOrderRequest request, CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(request);
        return MutateAsync(operationId, "save_order", request.Send ? "Envoi en préparation" : "Enregistrement de la commande", "orders/save",
            request with { OperationId = operationId }, ct);
    }

    public Task<OperationResult> TransferOrderAsync(string operationId, string orderId, long expectedVersion, string tableId, CancellationToken ct = default) =>
        MutateAsync(operationId, "transfer_order", "Transfert de table", $"orders/{RequireId(orderId)}/transfer",
            new TransferOrderRequest(operationId, expectedVersion, tableId), ct);

    public Task<OperationResult> MergeOrderAsync(string operationId, string orderId, long expectedVersion, string targetOrderId, long targetExpectedVersion,
        CancellationToken ct = default) =>
        MutateAsync(operationId, "merge_order", "Fusion de tables", $"orders/{RequireId(orderId)}/merge",
            new MergeOrderRequest(operationId, expectedVersion, RequireId(targetOrderId), targetExpectedVersion), ct);

    public Task<OperationResult> RequestBillAsync(string operationId, string orderId, long expectedVersion, bool requested, CancellationToken ct = default) =>
        MutateAsync(operationId, "request_bill", requested ? "Addition demandée" : "Addition annulée", $"orders/{RequireId(orderId)}/bill",
            new BillRequest(operationId, expectedVersion, requested), ct);

    public Task<OperationResult> DiscardOrderAsync(string operationId, string orderId, long expectedVersion, CancellationToken ct = default) =>
        MutateAsync(operationId, "discard_order", "Libération de la table", $"orders/{RequireId(orderId)}/discard",
            new DiscardOrderRequest(operationId, expectedVersion), ct);

    /// <summary>The branch order history (newest first), with the design's search and filters.</summary>
    public async Task<OrderHistory> OrderHistoryAsync(string? q, string? status, string? mode, string? from, string? to, int? limit, int? before,
        CancellationToken ct = default)
    {
        var link = RequireConnected();
        var query = new List<string>();
        void Add(string name, string? value)
        {
            if (!string.IsNullOrEmpty(value))
            {
                query.Add($"{name}={Uri.EscapeDataString(value)}");
            }
        }

        Add("q", q);
        Add("status", status);
        Add("mode", mode);
        Add("from", from);
        Add("to", to);
        Add("limit", limit?.ToString(System.Globalization.CultureInfo.InvariantCulture));
        Add("before", before?.ToString(System.Globalization.CultureInfo.InvariantCulture));
        using var response = await SendAsync(link, HttpMethod.Get, "orders/history" + (query.Count > 0 ? "?" + string.Join('&', query) : ""), null, ct)
            .ConfigureAwait(false);
        await EnsureSuccess(response).ConfigureAwait(false);
        return (await response.Content.ReadFromJsonAsync<OrderHistory>(GatewayProtocol.Json, ct).ConfigureAwait(false))!;
    }

    /// <summary>The current floor plan (reloaded from the gateway; the cached plan when it cannot be reached).</summary>
    public async Task<FloorLayout> FloorAsync(CancellationToken ct = default)
    {
        try
        {
            var link = RequireConnected();
            await RefreshFloorAsync(link, ct).ConfigureAwait(false);
        }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException or PosValidationException { Code: "gateway_unavailable" } && !ct.IsCancellationRequested)
        {
            // offline: the last plan this till loaded
        }

        return Floor ?? throw new PosValidationException("gateway_unavailable", "Plan de salle indisponible : passerelle injoignable.");
    }

    /// <summary>Saves the floor plan at the revision it was loaded from (idempotent by operation id; retried with the same id).</summary>
    public async Task<FloorLayout> SaveFloorAsync(string operationId, SaveFloorRequest request, CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(request);
        if (!GatewayProtocol.IsId(operationId))
        {
            throw new PosValidationException("invalid_operation_id", "Identifiant d'opération invalide.");
        }

        var link = RequireConnected();
        for (var attempt = 1; ; attempt++)
        {
            try
            {
                using var response = await SendAsync(link, HttpMethod.Put, "floor", request with { OperationId = operationId }, ct).ConfigureAwait(false);
                if ((int)response.StatusCode >= 500)
                {
                    throw new HttpRequestException($"Gateway error {(int)response.StatusCode}");
                }

                await EnsureSuccess(response).ConfigureAwait(false);
                var layout = (await response.Content.ReadFromJsonAsync<FloorLayout>(GatewayProtocol.Json, ct).ConfigureAwait(false))!;
                SetFloor(layout);
                return layout;
            }
            catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException && !ct.IsCancellationRequested)
            {
                LogUncertain(_logger, "floor_published", operationId, attempt, ex.Message);
                if (attempt >= 3)
                {
                    throw new PosValidationException("gateway_unavailable", "La passerelle ne répond pas : le plan n'a peut-être pas été enregistré. Rechargez-le.");
                }

                await Task.Delay(TimeSpan.FromMilliseconds(400 * attempt), ct).ConfigureAwait(false);
            }
        }
    }

    /// <summary>Records a closing-report print on the gateway (branch-wide copy number: 1 = original, 2+ = DUPLICATA).</summary>
    public async Task<int> RecordCashReportPrintAsync(string operationId, string sessionId, bool confirmDuplicate, CancellationToken ct = default)
    {
        var link = RequireConnected();
        for (var attempt = 1; ; attempt++)
        {
            try
            {
                using var response = await SendAsync(link, HttpMethod.Post, $"cash-sessions/{RequireId(sessionId)}/report-prints",
                    new CashReportPrintRequest(operationId, confirmDuplicate), ct).ConfigureAwait(false);
                if ((int)response.StatusCode >= 500)
                {
                    throw new HttpRequestException($"Gateway error {(int)response.StatusCode}");
                }

                await EnsureSuccess(response).ConfigureAwait(false);
                return (await response.Content.ReadFromJsonAsync<CashReportPrintResponse>(GatewayProtocol.Json, ct).ConfigureAwait(false))!.Copy;
            }
            catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException && !ct.IsCancellationRequested)
            {
                if (attempt >= 3)
                {
                    throw new PosValidationException("gateway_unavailable", "La passerelle ne répond pas : réessayez l'impression.");
                }

                await Task.Delay(TimeSpan.FromMilliseconds(400 * attempt), ct).ConfigureAwait(false);
            }
        }
    }

    private async Task RefreshFloorAsync(GatewayLink link, CancellationToken ct)
    {
        using var response = await SendAsync(link, HttpMethod.Get, "floor", null, ct).ConfigureAwait(false);
        await EnsureSuccess(response).ConfigureAwait(false);
        SetFloor((await response.Content.ReadFromJsonAsync<FloorLayout>(GatewayProtocol.Json, ct).ConfigureAwait(false))!);
    }

    private async Task ReloadFloorAsync(GatewayLink link, long revision, CancellationToken ct)
    {
        try
        {
            await RefreshFloorAsync(link, ct).ConfigureAwait(false);
        }
#pragma warning disable CA1031 // a notification must never break the connection; the next (re)connection reloads anyway
        catch (Exception ex)
#pragma warning restore CA1031
        {
            LogFloorReloadFailed(_logger, revision, Describe(ex));
        }
    }

    private void SetFloor(FloorLayout layout)
    {
        lock (_gate)
        {
            if (_floor is not null && _floor.Revision > layout.Revision)
            {
                return;
            }

            _floor = layout;
        }

        RaiseChanged();
    }

    // ------------------------------------------------------------------ Phase 2.4D: preparation and printers (doc 25)

    /// <summary>This till's identity on the gateway (whose USB / Bluetooth printers are its own).</summary>
    public string TerminalId => _store.TerminalId;

    /// <summary>Raised after the printer registry was (re)loaded: the host maps this till's customer-ticket printer.</summary>
    public event Action<PrintersSnapshot>? PrintersLoaded;

    public PrintersSnapshot? Printers
    {
        get
        {
            lock (_gate)
            {
                return _printers;
            }
        }
    }

    /// <summary>The design's "Marquer prête / servie" for a whole order (every station). Idempotent by operation id.</summary>
    public async Task<OrderPrepState> SetOrderPrepAsync(string orderId, OrderPrepRequest request, CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(request);
        var state = await CallAsync<OrderPrepState>(HttpMethod.Post, $"orders/{RequireId(orderId)}/prep", RequireOperation(request.OperationId, request), ct)
            .ConfigureAwait(false);
        ApplyPrep([state]);
        return state;
    }

    public Task<List<PrepTicket>> PrepTicketsAsync(string? station, CancellationToken ct = default) =>
        CallAsync<List<PrepTicket>>(HttpMethod.Get, "prep/tickets" + (station is null ? "" : "?station=" + Uri.EscapeDataString(station)), null, ct);

    public Task<PrepTicket> SetTicketStatusAsync(string ticketId, PrepStatusRequest request, CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(request);
        return CallAsync<PrepTicket>(HttpMethod.Post, $"prep/tickets/{Uri.EscapeDataString(ticketId)}/status", RequireOperation(request.OperationId, request), ct);
    }

    /// <summary>The registry and the alerts (reloaded; the cached copy when the gateway cannot be reached).</summary>
    public async Task<PrintersSnapshot> PrintersAsync(CancellationToken ct = default)
    {
        try
        {
            var snapshot = await CallAsync<PrintersSnapshot>(HttpMethod.Get, "printers", null, ct).ConfigureAwait(false);
            SetPrinters(snapshot);
        }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException or PosValidationException { Code: "gateway_unavailable" } && !ct.IsCancellationRequested)
        {
            // offline: the last registry this till loaded
        }

        return Printers ?? throw new PosValidationException("gateway_unavailable", "Imprimantes indisponibles : passerelle injoignable.");
    }

    public async Task<BranchPrinter> SavePrinterAsync(SavePrinterRequest request, CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(request);
        var printer = await CallAsync<BranchPrinter>(HttpMethod.Post, "printers", RequireOperation(request.OperationId, request), ct).ConfigureAwait(false);
        await PrintersAsync(ct).ConfigureAwait(false);
        return printer;
    }

    public async Task DeletePrinterAsync(string printerId, DeletePrinterRequest request, CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(request);
        await CallAsync<bool>(HttpMethod.Post, $"printers/{RequireId(printerId)}/delete", RequireOperation(request.OperationId, request), ct).ConfigureAwait(false);
        await PrintersAsync(ct).ConfigureAwait(false);
    }

    /// <summary>Test page printed by the gateway (network printers, or USB on the gateway's PC).</summary>
    public Task<PrinterTestResult> TestPrinterAsync(string printerId, CancellationToken ct = default) =>
        CallAsync<PrinterTestResult>(HttpMethod.Post, $"printers/{RequireId(printerId)}/test", null, ct);

    /// <summary>This till's own printer (USB here) reports its last outcome, so every till sees its state.</summary>
    public async Task ReportPrinterHealthAsync(string printerId, string? error, CancellationToken ct = default)
    {
        var link = RequireConnected();
        using var response = await SendAsync(link, HttpMethod.Post, $"printers/{RequireId(printerId)}/health", new PrinterHealthReport(error), ct).ConfigureAwait(false);
        await EnsureSuccess(response).ConfigureAwait(false);
    }

    public async Task<PrintersSnapshot> PrintJobActionAsync(string jobId, PrintJobActionRequest request, CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(request);
        var snapshot = await CallAsync<PrintersSnapshot>(HttpMethod.Post, $"print-jobs/{RequireId(jobId)}/action", RequireOperation(request.OperationId, request), ct)
            .ConfigureAwait(false);
        SetPrinters(snapshot);
        return snapshot;
    }

    private void ApplyPrep(IReadOnlyList<OrderPrepState> states)
    {
        var changed = false;
        lock (_gate)
        {
            foreach (var state in states)
            {
                if (_orders.TryGetValue(state.OrderId, out var cached) && cached.PrepRevision < state.Revision)
                {
                    _orders[state.OrderId] = cached with { Prep = state.Stations.Count > 0 ? state.Stations : null, PrepRevision = state.Revision };
                    changed = true;
                }
            }
        }

        if (changed)
        {
            RaiseChanged();
        }
    }

    private void SetPrinters(PrintersSnapshot snapshot)
    {
        lock (_gate)
        {
            _printers = snapshot;
        }

        PrintersLoaded?.Invoke(snapshot);
        RaiseChanged();
    }

    private async Task ReloadPrintersAsync(GatewayLink link, long revision, CancellationToken ct)
    {
        try
        {
            using var response = await SendAsync(link, HttpMethod.Get, "printers", null, ct).ConfigureAwait(false);
            await EnsureSuccess(response).ConfigureAwait(false);
            SetPrinters((await response.Content.ReadFromJsonAsync<PrintersSnapshot>(GatewayProtocol.Json, ct).ConfigureAwait(false))!);
        }
#pragma warning disable CA1031 // a notification must never break the connection; the next (re)connection reloads anyway
        catch (Exception ex)
#pragma warning restore CA1031
        {
            LogPrintersReloadFailed(_logger, revision, Describe(ex));
        }
    }

    /// <summary>Phase 2.4F: accepts a customer QR request for the signed-in operator (the round is sent at once).</summary>
    public async Task<QrDecisionResult> AcceptQrAsync(string requestId, CancellationToken ct = default)
    {
        var result = await CallAsync<QrDecisionResult>(HttpMethod.Post, $"qr/requests/{RequireId(requestId)}/accept", null, ct).ConfigureAwait(false);
        if (result.Order is { } order)
        {
            Apply(order);
        }

        await ReloadQrAsync(RequireConnected(), ct).ConfigureAwait(false);
        return result;
    }

    /// <summary>Phase 2.4F: refuses a customer QR request with a reason (shown to the customer).</summary>
    public async Task<QrRequestInfo> RejectQrAsync(string requestId, string reason, CancellationToken ct = default)
    {
        var result = await CallAsync<QrRequestInfo>(HttpMethod.Post, $"qr/requests/{RequireId(requestId)}/reject", new QrRejectRequest(reason), ct).ConfigureAwait(false);
        await ReloadQrAsync(RequireConnected(), ct).ConfigureAwait(false);
        return result;
    }

    // --- Phase 2.4G: stock (the gateway is the authority; the till shows its last snapshot while disconnected) ---

    public async Task<StockItemInfo> StockMoveAsync(StockMoveRequest request, CancellationToken ct = default) =>
        await StockCallAsync<StockItemInfo>("stock/movements", RequireOperation(request.OperationId, request), ct).ConfigureAwait(false);

    public async Task<StockItemInfo> StockSettingsAsync(StockSettingsRequest request, CancellationToken ct = default) =>
        await StockCallAsync<StockItemInfo>("stock/settings", RequireOperation(request.OperationId, request), ct).ConfigureAwait(false);

    public async Task<StockInventoryInfo> StockInventoryStartAsync(StockInventoryStartRequest request, CancellationToken ct = default) =>
        await StockCallAsync<StockInventoryInfo>("stock/inventory", RequireOperation(request.OperationId, request), ct).ConfigureAwait(false);

    public async Task<StockInventoryInfo> StockInventoryCountAsync(StockInventoryCountRequest request, CancellationToken ct = default) =>
        await StockCallAsync<StockInventoryInfo>("stock/inventory/counts", request, ct).ConfigureAwait(false);

    public async Task<StockInventoryInfo> StockInventoryValidateAsync(StockInventoryCloseRequest request, CancellationToken ct = default) =>
        await StockCallAsync<StockInventoryInfo>("stock/inventory/validate", RequireOperation(request.OperationId, request), ct).ConfigureAwait(false);

    public async Task<StockInventoryInfo> StockInventoryDiscardAsync(StockInventoryCloseRequest request, CancellationToken ct = default) =>
        await StockCallAsync<StockInventoryInfo>("stock/inventory/discard", RequireOperation(request.OperationId, request), ct).ConfigureAwait(false);

    /// <summary>The branch stock (reloaded; the cached copy when the gateway cannot be reached).</summary>
    public async Task<StockSnapshot> StockAsync(CancellationToken ct = default)
    {
        try
        {
            var snapshot = await CallAsync<StockSnapshot>(HttpMethod.Get, "stock", null, ct).ConfigureAwait(false);
            SetStock(snapshot);
        }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException or PosValidationException { Code: "gateway_unavailable" } && !ct.IsCancellationRequested)
        {
            // offline: the last stock this till loaded
        }

        lock (_gate)
        {
            return _stock ?? throw new PosValidationException("gateway_unavailable", "Stock indisponible : passerelle injoignable.");
        }
    }

    private async Task<T> StockCallAsync<T>(string path, object body, CancellationToken ct)
    {
        var result = await CallAsync<T>(HttpMethod.Post, path, body, ct).ConfigureAwait(false);
        await ReloadStockAsync(RequireConnected(), 0, ct).ConfigureAwait(false);
        return result;
    }

    private void SetStock(StockSnapshot snapshot)
    {
        lock (_gate)
        {
            if (_stock is { } current && current.Revision > snapshot.Revision)
            {
                return; // an older answer arriving late
            }

            _stock = snapshot;
        }

        RaiseChanged();
    }

    private async Task ReloadStockAsync(GatewayLink link, long revision, CancellationToken ct)
    {
        try
        {
            using var response = await SendAsync(link, HttpMethod.Get, "stock", null, ct).ConfigureAwait(false);
            await EnsureSuccess(response).ConfigureAwait(false);
            SetStock((await response.Content.ReadFromJsonAsync<StockSnapshot>(GatewayProtocol.Json, ct).ConfigureAwait(false))!);
        }
#pragma warning disable CA1031 // a notification must never break the connection; the next (re)connection reloads anyway
        catch (Exception ex)
#pragma warning restore CA1031
        {
            LogStockReloadFailed(_logger, revision, Describe(ex));
        }
    }

    private async Task ReloadQrAsync(GatewayLink link, CancellationToken ct)
    {
        try
        {
            using var response = await SendAsync(link, HttpMethod.Get, "qr/requests", null, ct).ConfigureAwait(false);
            await EnsureSuccess(response).ConfigureAwait(false);
            var snapshot = (await response.Content.ReadFromJsonAsync<QrRequestsSnapshot>(GatewayProtocol.Json, ct).ConfigureAwait(false))!;
            lock (_gate)
            {
                _qr = snapshot;
            }

            RaiseChanged();
        }
#pragma warning disable CA1031 // a notification must never break the connection; the next (re)connection reloads anyway
        catch (Exception ex)
#pragma warning restore CA1031
        {
            LogQrReloadFailed(_logger, Describe(ex));
        }
    }

    private static T RequireOperation<T>(string operationId, T body) => GatewayProtocol.IsId(operationId)
        ? body
        : throw new PosValidationException("invalid_operation_id", "Identifiant d'opération invalide.");

    /// <summary>One request, decoded. Side operations are idempotent by operation id: the caller may repeat them as they are.</summary>
    private async Task<T> CallAsync<T>(HttpMethod method, string path, object? body, CancellationToken ct)
    {
        var link = RequireConnected();
        using var response = await SendAsync(link, method, path, body, ct).ConfigureAwait(false);
        await EnsureSuccess(response).ConfigureAwait(false);
        return (await response.Content.ReadFromJsonAsync<T>(GatewayProtocol.Json, ct).ConfigureAwait(false))!;
    }

    // ------------------------------------------------------------------ Phase 2.4B: cash sessions (doc 23)

    /// <summary>The open cash session of this till, or null (masked for operators without <c>reports</c>).</summary>
    public async Task<CashSession?> CurrentCashSessionAsync(CancellationToken ct = default)
    {
        var link = RequireConnected();
        using var response = await SendAsync(link, HttpMethod.Get, "cash-sessions/current", null, ct).ConfigureAwait(false);
        await EnsureSuccess(response).ConfigureAwait(false);
        return response.StatusCode == HttpStatusCode.NoContent ? null
            : await response.Content.ReadFromJsonAsync<CashSession>(GatewayProtocol.Json, ct).ConfigureAwait(false);
    }

    /// <summary>The branch's cash sessions, most recent first.</summary>
    public async Task<CashSessionList> CashSessionsAsync(CancellationToken ct = default)
    {
        var link = RequireConnected();
        using var response = await SendAsync(link, HttpMethod.Get, "cash-sessions", null, ct).ConfigureAwait(false);
        await EnsureSuccess(response).ConfigureAwait(false);
        return (await response.Content.ReadFromJsonAsync<CashSessionList>(GatewayProtocol.Json, ct).ConfigureAwait(false))!;
    }

    /// <summary>One session as the gateway holds it now (the closing report is printed from this, never from UI data).</summary>
    public async Task<CashSession> CashSessionAsync(string sessionId, CancellationToken ct = default)
    {
        var link = RequireConnected();
        using var response = await SendAsync(link, HttpMethod.Get, $"cash-sessions/{RequireId(sessionId)}", null, ct).ConfigureAwait(false);
        await EnsureSuccess(response).ConfigureAwait(false);
        return (await response.Content.ReadFromJsonAsync<CashSession>(GatewayProtocol.Json, ct).ConfigureAwait(false))!;
    }

    public Task<CashOperationResult> OpenCashSessionAsync(string operationId, OpenCashSessionRequest request, CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(request);
        return CashMutateAsync(operationId, "cash_session_opened", $"Ouverture de caisse · fond {Money.FormatTnd(request.FloatMinor)}", "cash-sessions",
            request with { OperationId = operationId }, ct);
    }

    public Task<CashOperationResult> CashMovementAsync(string operationId, string sessionId, CashMovementRequest request, CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(request);
        return CashMutateAsync(operationId, "cash_movement",
            $"{(request.Kind == CashMovementKinds.In ? "Entrée" : "Sortie")} d'espèces {Money.FormatTnd(request.AmountMinor)}",
            $"cash-sessions/{RequireId(sessionId)}/movements", request with { OperationId = operationId }, ct);
    }

    public Task<CashOperationResult> CountCashAsync(string operationId, string sessionId, CashCountRequest request, CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(request);
        return CashMutateAsync(operationId, "cash_count", "Comptage du tiroir", $"cash-sessions/{RequireId(sessionId)}/counts",
            request with { OperationId = operationId }, ct);
    }

    public Task<CashOperationResult> CloseCashSessionAsync(string operationId, string sessionId, CloseCashSessionRequest request, CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(request);
        return CashMutateAsync(operationId, "cash_session_closed", "Clôture de caisse", $"cash-sessions/{RequireId(sessionId)}/close",
            request with { OperationId = operationId }, ct);
    }

    /// <summary>Same delivery rules as order operations: pending durably before sending, retried with the same id.</summary>
    private async Task<CashOperationResult> CashMutateAsync(string operationId, string type, string description, string path, object body, CancellationToken ct)
    {
        if (!GatewayProtocol.IsId(operationId))
        {
            throw new PosValidationException("invalid_operation_id", "Identifiant d'opération invalide.");
        }

        var link = RequireConnected();
        _store.AddPending(operationId, type, description);
        for (var attempt = 1; ; attempt++)
        {
            try
            {
                using var response = await SendAsync(link, HttpMethod.Post, path, body, ct).ConfigureAwait(false);
                if ((int)response.StatusCode >= 500)
                {
                    throw new HttpRequestException($"Gateway error {(int)response.StatusCode}");
                }

                if (!response.IsSuccessStatusCode)
                {
                    _store.RemovePending(operationId);
                    var error = await ReadError(response).ConfigureAwait(false);
                    if (error.Code == "operator_required")
                    {
                        DropOperator();
                    }

                    throw new PosValidationException(error.Code, error.Message);
                }

                var result = (await response.Content.ReadFromJsonAsync<CashOperationResult>(GatewayProtocol.Json, ct).ConfigureAwait(false))!;
                _store.RemovePending(operationId);
                return result;
            }
            catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException && !ct.IsCancellationRequested)
            {
                LogUncertain(_logger, type, operationId, attempt, ex.Message);
                if (attempt >= 3)
                {
                    RaiseChanged();
                    throw new PosValidationException("gateway_unavailable",
                        "La passerelle ne répond pas : résultat inconnu. Il sera vérifié automatiquement à la reconnexion (jamais appliqué deux fois).");
                }

                await Task.Delay(TimeSpan.FromMilliseconds(400 * attempt), ct).ConfigureAwait(false);
            }
        }
    }

    // ------------------------------------------------------------------ Phase 2.2C: operators (staff PIN)

    /// <summary>Signs a staff member in on this till with their PIN (replaces the current operator). The PIN is never logged.</summary>
    public async Task<OperatorInfo> LoginOperatorAsync(string pin, CancellationToken ct = default)
    {
        RequirePinShape(pin);
        var link = RequireConnected();
        using var response = await SendAsync(link, HttpMethod.Post, "operators/login", new OperatorLoginRequest(pin), ct).ConfigureAwait(false);
        await EnsureSuccess(response).ConfigureAwait(false);
        var login = (await response.Content.ReadFromJsonAsync<OperatorLoginResponse>(GatewayProtocol.Json, ct).ConfigureAwait(false))!;
        lock (_gate)
        {
            _operator = login;
        }

        LogOperator(_logger, login.Operator.Id, "signed in");
        RaiseChanged();
        return login.Operator;
    }

    /// <summary>Locks the till (or signs the operator out): the operator token is discarded locally even if the gateway is unreachable.</summary>
    public async Task LockOperatorAsync(string reason, CancellationToken ct = default)
    {
        OperatorLoginResponse? current;
        GatewayLink? link;
        lock (_gate)
        {
            current = _operator;
            link = _link;
        }

        if (current is not null && link is not null && Status.State == GatewayState.Connected)
        {
            try
            {
                using var response = await SendAsync(link, HttpMethod.Post, "operators/logout", new OperatorLogoutRequest(reason == "logout" ? "logout" : "lock"), ct)
                    .ConfigureAwait(false);
            }
            catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException && !ct.IsCancellationRequested)
            {
                LogOperator(_logger, current.Operator.Id, "lock not confirmed by the gateway (session expires there)");
            }
        }

        lock (_gate)
        {
            if (ReferenceEquals(_operator, current))
            {
                _operator = null;
            }
        }

        RaiseChanged();
    }

    /// <summary>A manager authorizes one sensitive action (e.g. orders.cancel) on one order with their PIN; returns a single-use token.</summary>
    public async Task<ApprovalResponse> AuthorizeAsync(string pin, string action, string? orderId, CancellationToken ct = default)
    {
        RequirePinShape(pin);
        var link = RequireConnected();
        using var response = await SendAsync(link, HttpMethod.Post, "operators/authorize",
            new ApprovalRequest(pin, action, orderId is null ? null : RequireId(orderId)), ct).ConfigureAwait(false);
        await EnsureSuccess(response).ConfigureAwait(false);
        return (await response.Content.ReadFromJsonAsync<ApprovalResponse>(GatewayProtocol.Json, ct).ConfigureAwait(false))!;
    }

    private static void RequirePinShape(string pin)
    {
        if (pin is null || pin.Length is < 4 or > 8 || !pin.All(char.IsAsciiDigit))
        {
            throw new PosValidationException("pin_invalid", "Code incorrect.");
        }
    }

    // ------------------------------------------------------------------ Phase 2.3: diagnostics and adding tills

    /// <summary>The branch's state as the gateway sees it (cloud link, catalog, staff, tills).</summary>
    public async Task<BranchStatusResponse> BranchStatusAsync(CancellationToken ct = default)
    {
        var link = RequireConnected();
        using var response = await SendAsync(link, HttpMethod.Get, "status", null, ct).ConfigureAwait(false);
        await EnsureSuccess(response).ConfigureAwait(false);
        return (await response.Content.ReadFromJsonAsync<BranchStatusResponse>(GatewayProtocol.Json, ct).ConfigureAwait(false))!;
    }

    /// <summary>Phase 2.5 (doc 30): the branch's subscription as the gateway's signed license says (states of the POS design).</summary>
    public async Task<TillLicenseStatus> LicenseAsync(CancellationToken ct = default)
    {
        var link = RequireConnected();
        using var response = await SendAsync(link, HttpMethod.Get, "license", null, ct).ConfigureAwait(false);
        await EnsureSuccess(response).ConfigureAwait(false);
        return (await response.Content.ReadFromJsonAsync<TillLicenseStatus>(GatewayProtocol.Json, ct).ConfigureAwait(false))!;
    }

    /// <summary>A one-time pairing code for a new till (needs an operator with the terminals permission once staff exists).</summary>
    public async Task<EnrollmentCodeResponse> IssueEnrollmentCodeAsync(string name, CancellationToken ct = default)
    {
        var link = RequireConnected();
        using var response = await SendAsync(link, HttpMethod.Post, "enrollments", new EnrollmentCodeRequest(name), ct).ConfigureAwait(false);
        await EnsureSuccess(response).ConfigureAwait(false);
        return (await response.Content.ReadFromJsonAsync<EnrollmentCodeResponse>(GatewayProtocol.Json, ct).ConfigureAwait(false))!;
    }

    public async Task<IReadOnlyList<PrintIntent>> PrintIntentsAsync(string orderId, CancellationToken ct = default)
    {
        var link = RequireConnected();
        using var response = await SendAsync(link, HttpMethod.Get, $"orders/{RequireId(orderId)}/print-intents", null, ct).ConfigureAwait(false);
        await EnsureSuccess(response).ConfigureAwait(false);
        return (await response.Content.ReadFromJsonAsync<List<PrintIntent>>(GatewayProtocol.Json, ct).ConfigureAwait(false))!;
    }

    private async Task<OperationResult> MutateAsync(string operationId, string type, string description, string path, object body, CancellationToken ct)
    {
        if (!GatewayProtocol.IsId(operationId))
        {
            throw new PosValidationException("invalid_operation_id", "Identifiant d'opération invalide.");
        }

        var link = RequireConnected();
        _store.AddPending(operationId, type, description); // durable BEFORE sending: survives a POS crash

        for (var attempt = 1; ; attempt++)
        {
            try
            {
                using var response = await SendAsync(link, HttpMethod.Post, path, body, ct).ConfigureAwait(false);
                if ((int)response.StatusCode >= 500)
                {
                    throw new HttpRequestException($"Gateway error {(int)response.StatusCode}");
                }

                if (!response.IsSuccessStatusCode)
                {
                    // Definitive rejection: nothing was applied.
                    _store.RemovePending(operationId);
                    var error = await ReadError(response).ConfigureAwait(false);
                    if (error.Current is not null)
                    {
                        Apply(error.Current);
                    }

                    if (error.Code == "operator_required")
                    {
                        DropOperator(); // expired, revoked or gateway restarted: the UI shows the PIN screen
                    }

                    throw new PosValidationException(error.Code, error.Message);
                }

                var result = (await response.Content.ReadFromJsonAsync<OperationResult>(GatewayProtocol.Json, ct).ConfigureAwait(false))!;
                _store.RemovePending(operationId);
                Apply(result.Order);
                foreach (var other in result.Related ?? [])
                {
                    Apply(other); // Phase 2.4C: the merged order
                }

                return result;
            }
            catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException && !ct.IsCancellationRequested)
            {
                // Outcome unknown. Retrying with the SAME operation ID is safe (idempotent on the gateway).
                LogUncertain(_logger, type, operationId, attempt, ex.Message);
                if (attempt >= 3)
                {
                    RaiseChanged();
                    throw new PosValidationException("gateway_unavailable",
                        "La passerelle ne répond pas : résultat inconnu. Il sera vérifié automatiquement à la reconnexion (jamais appliqué deux fois).");
                }

                await Task.Delay(TimeSpan.FromMilliseconds(400 * attempt), ct).ConfigureAwait(false);
            }
        }
    }

    // ------------------------------------------------------------------ internals

    private async Task ResolvePendingAsync(GatewayLink link, CancellationToken ct)
    {
        foreach (var pending in _store.ListPending())
        {
            using var response = await SendAsync(link, HttpMethod.Post, $"operations/{pending.OperationId}/resolve", null, ct).ConfigureAwait(false);
            if (response.StatusCode == HttpStatusCode.NotFound)
            {
                _store.RemovePending(pending.OperationId);
                continue;
            }

            if (response.StatusCode == HttpStatusCode.Locked)
            {
                // The gateway is recovering: the outcome cannot be decided yet. Kept pending (never guessed).
                AddNotice("warning", $"Opération interrompue « {pending.Description} » : en attente de la fin de la récupération de la passerelle.");
                continue;
            }

            await EnsureSuccess(response).ConfigureAwait(false);
            var resolution = (await response.Content.ReadFromJsonAsync<OperationResolution>(GatewayProtocol.Json, ct).ConfigureAwait(false))!;
            _store.RemovePending(pending.OperationId);
            if (resolution.Status == OperationStatus.Applied)
            {
                if (resolution.Result is { } result)
                {
                    Apply(result.Order); // a cash-session operation has no order result (the till reads the session again)
                }

                AddNotice("ok", $"Opération interrompue « {pending.Description} » : appliquée une seule fois par la passerelle.");
            }
            else
            {
                AddNotice("warning", $"Opération interrompue « {pending.Description} » : NON appliquée. Recommencez-la si nécessaire.");
            }

            LogResolved(_logger, pending.OperationId, pending.Type, resolution.Status);
        }
    }

    private async Task RefreshAsync(GatewayLink link, CancellationToken ct)
    {
        using var response = await SendAsync(link, HttpMethod.Get, "orders", null, ct).ConfigureAwait(false);
        await EnsureSuccess(response).ConfigureAwait(false);
        var snapshot = (await response.Content.ReadFromJsonAsync<OrdersSnapshot>(GatewayProtocol.Json, ct).ConfigureAwait(false))!;
        lock (_gate)
        {
            var merged = snapshot.Orders.ToDictionary(o => o.Id, StringComparer.Ordinal);
            foreach (var (id, cached) in _orders)
            {
                if (merged.TryGetValue(id, out var fresh) && cached.Version > fresh.Version)
                {
                    merged[id] = cached; // a newer notification arrived while the snapshot was in flight
                }
            }

            _orders = merged;
        }

        RaiseChanged();
    }

    private async Task RefreshCatalogAsync(GatewayLink link, CancellationToken ct)
    {
        using var response = await SendAsync(link, HttpMethod.Get, "catalog", null, ct).ConfigureAwait(false);
        await EnsureSuccess(response).ConfigureAwait(false);
        var catalog = (await response.Content.ReadFromJsonAsync<BranchCatalog>(GatewayProtocol.Json, ct).ConfigureAwait(false))!;
        bool applied;
        lock (_catalogApply) // a notification and a (re)connection may reload concurrently: apply one at a time
        {
            applied = _store.ApplyCatalog(catalog); // ignores an older revision and a local (non-cloud) catalog
        }

        if (!applied)
        {
            return;
        }

        lock (_gate)
        {
            _catalog = _store.GetCatalogInfo();
        }

        LogCatalog(_logger, catalog.Source, catalog.Revision ?? 0, catalog.Products.Count);
        RaiseChanged();
    }

    private async Task RefreshStaffAsync(GatewayLink link, CancellationToken ct)
    {
        using var response = await SendAsync(link, HttpMethod.Get, "staff/status", null, ct).ConfigureAwait(false);
        await EnsureSuccess(response).ConfigureAwait(false);
        var staff = (await response.Content.ReadFromJsonAsync<StaffStatusInfo>(GatewayProtocol.Json, ct).ConfigureAwait(false))!;
        bool hasOperator;
        lock (_gate)
        {
            _staff = staff;
            hasOperator = _operator is not null;
        }

        if (hasOperator)
        {
            // Still valid? (gateway restarted: sessions live in its memory; member deactivated or moved).
            using var current = await SendAsync(link, HttpMethod.Get, "operators/current", null, ct).ConfigureAwait(false);
            await EnsureSuccess(current).ConfigureAwait(false);
            if (current.StatusCode == HttpStatusCode.NoContent)
            {
                DropOperator();
            }
            else
            {
                var info = (await current.Content.ReadFromJsonAsync<OperatorInfo>(GatewayProtocol.Json, ct).ConfigureAwait(false))!;
                lock (_gate)
                {
                    if (_operator is not null)
                    {
                        _operator = _operator with { Operator = info }; // permissions may have changed
                    }
                }
            }
        }

        RaiseChanged();
    }

    private async Task ReloadStaffAsync(GatewayLink link, long revision, CancellationToken ct)
    {
        try
        {
            await RefreshStaffAsync(link, ct).ConfigureAwait(false);
        }
#pragma warning disable CA1031 // a notification must never break the connection; the next (re)connection re-checks anyway
        catch (Exception ex)
#pragma warning restore CA1031
        {
            LogStaffReloadFailed(_logger, revision, Describe(ex));
        }
    }

    private void DropOperator()
    {
        lock (_gate)
        {
            _operator = null;
        }

        RaiseChanged();
    }

    private async Task ReloadCatalogAsync(GatewayLink link, long revision, CancellationToken ct)
    {
        try
        {
            await RefreshCatalogAsync(link, ct).ConfigureAwait(false);
        }
#pragma warning disable CA1031 // a notification must never break the connection; the next (re)connection reloads anyway
        catch (Exception ex)
#pragma warning restore CA1031
        {
            LogCatalogReloadFailed(_logger, revision, Describe(ex));
        }
    }

    private void Apply(SharedOrder order)
    {
        lock (_gate)
        {
            if (_orders.TryGetValue(order.Id, out var cached) && cached.Version >= order.Version)
            {
                return; // stale or duplicate notification
            }

            // Phase 2.4D: preparation moves without changing the order's version; keep the newer of the two.
            if (cached is not null && cached.PrepRevision > order.PrepRevision)
            {
                order = order with { Prep = cached.Prep, PrepRevision = cached.PrepRevision };
            }

            _orders[order.Id] = order;
        }

        RaiseChanged();
    }

    private async Task AuthenticateAsync(GatewayLink link, CancellationToken ct)
    {
        var terminalId = _store.TerminalId;
        using var challengeResponse = await _http!.PostAsJsonAsync("v1/auth/challenge", new ChallengeRequest(terminalId), GatewayProtocol.Json, ct).ConfigureAwait(false);
        await EnsureSuccess(challengeResponse).ConfigureAwait(false);
        var challenge = (await challengeResponse.Content.ReadFromJsonAsync<ChallengeResponse>(GatewayProtocol.Json, ct).ConfigureAwait(false))!;

        var signature = _store.Sign(GatewayProtocol.AuthPayload(link.BranchId, terminalId, challenge.Nonce, link.CertificateSha256));
        using var tokenResponse = await _http!.PostAsJsonAsync("v1/auth/token",
            new TokenRequest(terminalId, challenge.Nonce, Convert.ToBase64String(signature)), GatewayProtocol.Json, ct).ConfigureAwait(false);
        await EnsureSuccess(tokenResponse).ConfigureAwait(false);
        var token = (await tokenResponse.Content.ReadFromJsonAsync<TokenResponse>(GatewayProtocol.Json, ct).ConfigureAwait(false))!;
        if (token.BranchId != link.BranchId)
        {
            throw new PosValidationException("branch_mismatch", "La passerelle appartient à une autre succursale.");
        }

        lock (_gate)
        {
            _token = token.Token;
        }
    }

    private async Task<HttpResponseMessage> SendAsync(GatewayLink link, HttpMethod method, string path, object? body, CancellationToken ct)
    {
        for (var attempt = 0; ; attempt++)
        {
            using var request = new HttpRequestMessage(method, $"v1/branches/{link.BranchId}/{path}");
            string? token;
            lock (_gate)
            {
                token = _token;
            }

            request.Headers.Authorization = new System.Net.Http.Headers.AuthenticationHeaderValue("Bearer", token);
            string? operatorToken;
            lock (_gate)
            {
                operatorToken = _operator?.Token;
            }

            if (operatorToken is not null)
            {
                request.Headers.Add(GatewayProtocol.OperatorHeader, operatorToken);
            }
            if (body is not null)
            {
                request.Content = JsonContent.Create(body, body.GetType(), options: GatewayProtocol.Json);
            }

            var response = await _http!.SendAsync(request, ct).ConfigureAwait(false);
            if (response.StatusCode != HttpStatusCode.Unauthorized || attempt > 0)
            {
                return response;
            }

            // Token expired or gateway restarted (tokens live in memory): log in again, retry once.
            response.Dispose();
            await AuthenticateAsync(link, ct).ConfigureAwait(false);
        }
    }

    private HubConnection BuildHub(GatewayLink link) => new HubConnectionBuilder()
        .WithUrl(new Uri(new Uri(link.GatewayUrl), GatewayProtocol.HubPath.TrimStart('/')), o =>
        {
            o.Transports = HttpTransportType.WebSockets;
            o.SkipNegotiation = true;
            o.AccessTokenProvider = () =>
            {
                lock (_gate)
                {
                    return Task.FromResult(_token);
                }
            };
            o.WebSocketConfiguration = ws => ws.RemoteCertificateValidationCallback = PinnedValidator(link.CertificateSha256);
        })
        .WithServerTimeout(TimeSpan.FromSeconds(15))
        .WithKeepAliveInterval(TimeSpan.FromSeconds(5))
        .Build();

    private static HttpClient CreateHttpClient(Uri baseUri, string pinnedSha256, TimeSpan? timeout = null) => new(new SocketsHttpHandler
    {
        ConnectTimeout = TimeSpan.FromSeconds(3),
        PooledConnectionLifetime = TimeSpan.FromMinutes(2),
        SslOptions = new SslClientAuthenticationOptions { RemoteCertificateValidationCallback = PinnedValidator(pinnedSha256) },
    })
    {
        BaseAddress = baseUri,
        Timeout = timeout ?? RequestTimeout,
    };

    /// <summary>Accepts exactly the enrolled gateway certificate (self-signed, so chain and name are not used).</summary>
    private static RemoteCertificateValidationCallback PinnedValidator(string pinnedSha256) =>
        (_, certificate, _, _) => certificate is not null
            && CryptographicOperations.FixedTimeEquals(SHA256.HashData(certificate.GetRawCertData()), Convert.FromHexString(pinnedSha256));

    private GatewayLink RequireConnected()
    {
        lock (_gate)
        {
            if (_link is null)
            {
                throw new PosValidationException("gateway_not_configured", "Ce terminal n'est pas appairé à une passerelle.");
            }

            return _status.State == GatewayState.Connected
                ? _link
                : throw new PosValidationException("gateway_unavailable",
                    "Passerelle déconnectée : les commandes partagées sont bloquées pour éviter toute divergence entre caisses.");
        }
    }

    internal static Uri ParseGatewayUrl(string url)
    {
        if (!Uri.TryCreate(url?.Trim(), UriKind.Absolute, out var uri) || uri.Scheme != Uri.UriSchemeHttps
            || !string.IsNullOrEmpty(uri.UserInfo) || uri.PathAndQuery != "/" || !string.IsNullOrEmpty(uri.Fragment))
        {
            throw new PosValidationException("invalid_url", "Adresse invalide : https://<adresse>:<port> attendu.");
        }

        return uri;
    }

    private static string RequireId(string id) =>
        GatewayProtocol.IsId(id) ? id : throw new PosValidationException("order_not_found", "Commande introuvable.");

    private static async Task EnsureSuccess(HttpResponseMessage response)
    {
        if (!response.IsSuccessStatusCode)
        {
            var error = await ReadError(response).ConfigureAwait(false);
            throw new PosValidationException(error.Code, error.Message);
        }
    }

    private static async Task<GatewayError> ReadError(HttpResponseMessage response)
    {
        try
        {
            return await response.Content.ReadFromJsonAsync<GatewayError>(GatewayProtocol.Json).ConfigureAwait(false)
                ?? new GatewayError("gateway_error", $"Erreur passerelle ({(int)response.StatusCode}).");
        }
        catch (JsonException)
        {
            return new GatewayError("gateway_error", $"Erreur passerelle ({(int)response.StatusCode}).");
        }
    }

    private static string Describe(Exception ex) => ex switch
    {
        HttpRequestException { InnerException: AuthenticationException } =>
            "Certificat de la passerelle différent de celui appairé : connexion refusée (passerelle remplacée ou usurpation ?).",
        PosValidationException { Code: "unauthorized" } => "Terminal refusé par la passerelle (révoqué ou inconnu).",
        PosValidationException p => p.Message,
        HttpRequestException or TaskCanceledException or TimeoutException or IOException => "Passerelle injoignable.",
        _ => $"Erreur de connexion : {ex.Message}",
    };

    private void SetStatus(string state, string? error)
    {
        lock (_gate)
        {
            if (_status.State == state && _status.LastError == error)
            {
                return;
            }

            _status = NewStatus(state, error);
        }

        RaiseChanged();
    }

    private GatewayStatus NewStatus(string state, string? error) => new(
        state, _store.TerminalId, _link?.TerminalName, _link?.BranchName, _link?.GatewayUrl, error,
        DateTimeOffset.UtcNow.ToString("O", CultureInfo.InvariantCulture), 0);

    private void AddNotice(string tone, string message)
    {
        lock (_gate)
        {
            _notices.Add(new GatewayNotice(_nextNoticeId++, tone, message, DateTimeOffset.UtcNow.ToString("O", CultureInfo.InvariantCulture)));
            if (_notices.Count > MaxNotices)
            {
                _notices.RemoveAt(0);
            }
        }

        RaiseChanged();
    }

    private void RaiseChanged()
    {
        try
        {
            Changed?.Invoke();
        }
#pragma warning disable CA1031 // A UI listener failure must not break the connection loop.
        catch (Exception ex)
#pragma warning restore CA1031
        {
            LogListenerFailed(_logger, ex);
        }
    }

    public async ValueTask DisposeAsync()
    {
        await _disposed.CancelAsync().ConfigureAwait(false);
        _http?.Dispose();
        _linkChanged.Dispose();
        _disposed.Dispose();
    }

    [LoggerMessage(Level = LogLevel.Information, Message = "Branch catalog received from the gateway: {Source} revision {Revision}, {ProductCount} products")]
    private static partial void LogCatalog(ILogger logger, string source, long revision, int productCount);

    [LoggerMessage(Level = LogLevel.Warning, Message = "Catalog revision {Revision} announced but not reloaded ({Failure}); reloaded at the next connection")]
    private static partial void LogCatalogReloadFailed(ILogger logger, long revision, string failure);

    [LoggerMessage(Level = LogLevel.Warning, Message = "Terminal {TerminalId} unpaired; {Abandoned} pending operations abandoned by the operator")]
    private static partial void LogUnpaired(ILogger logger, string terminalId, int abandoned);

    [LoggerMessage(Level = LogLevel.Warning, Message = "Pending operation abandoned at unpair: {OperationId} ({OperationType}) {Description}")]
    private static partial void LogPendingAbandoned(ILogger logger, string operationId, string operationType, string description);

    [LoggerMessage(Level = LogLevel.Warning, Message = "Enrollment attempt {Attempt} got no reply ({Failure}); retrying with the same signed request")]
    private static partial void LogEnrollRetry(ILogger logger, int attempt, string failure);

    [LoggerMessage(Level = LogLevel.Information, Message = "Terminal {TerminalId} enrolled as {TerminalName} in branch {BranchName} via {GatewayUrl}")]
    private static partial void LogEnrolled(ILogger logger, string terminalId, string terminalName, string branchName, Uri gatewayUrl);

    [LoggerMessage(Level = LogLevel.Information, Message = "Connected to gateway {GatewayUrl}")]
    private static partial void LogConnected(ILogger logger, string gatewayUrl);

    [LoggerMessage(Level = LogLevel.Warning, Message = "Gateway connection lost: {Reason}")]
    private static partial void LogDisconnected(ILogger logger, string reason);

    [LoggerMessage(Level = LogLevel.Warning, Message = "Gateway connection attempt {Attempt} failed: {Reason}")]
    private static partial void LogConnectFailed(ILogger logger, int attempt, string reason);

    [LoggerMessage(Level = LogLevel.Warning, Message = "Outcome of {OperationType} {OperationId} unknown after attempt {Attempt}: {Reason}")]
    private static partial void LogUncertain(ILogger logger, string operationType, string operationId, int attempt, string reason);

    [LoggerMessage(Level = LogLevel.Warning, Message = "Interrupted operation {OperationId} ({OperationType}) resolved as {Resolution}")]
    private static partial void LogResolved(ILogger logger, string operationId, string operationType, string resolution);

    [LoggerMessage(Level = LogLevel.Information, Message = "Operator {StaffId}: {What}")]
    private static partial void LogOperator(ILogger logger, string staffId, string what);

    [LoggerMessage(Level = LogLevel.Warning, Message = "Printer registry reload after revision {Revision} failed: {Reason}")]
    private static partial void LogPrintersReloadFailed(ILogger logger, long revision, string reason);

    [LoggerMessage(Level = LogLevel.Warning, Message = "Stock reload after revision {Revision} failed: {Reason}")]
    private static partial void LogStockReloadFailed(ILogger logger, long revision, string reason);

    [LoggerMessage(Level = LogLevel.Warning, Message = "QR requests reload failed: {Reason}")]
    private static partial void LogQrReloadFailed(ILogger logger, string reason);

    [LoggerMessage(Level = LogLevel.Warning, Message = "Floor plan reload after revision {Revision} failed: {Reason}")]
    private static partial void LogFloorReloadFailed(ILogger logger, long revision, string reason);

    [LoggerMessage(Level = LogLevel.Warning, Message = "Staff reload after revision {Revision} failed: {Reason}")]
    private static partial void LogStaffReloadFailed(ILogger logger, long revision, string reason);

    [LoggerMessage(Level = LogLevel.Error, Message = "Gateway change listener failed")]
    private static partial void LogListenerFailed(ILogger logger, Exception exception);
}
