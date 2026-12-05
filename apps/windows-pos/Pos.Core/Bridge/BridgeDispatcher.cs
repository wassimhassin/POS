using System.Diagnostics;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;
using Microsoft.Extensions.Logging;
using Pos.Core.Catalog;
using Pos.Core.Gateway;
using Pos.Core.Orders;
using Pos.Core.Printing;
using Pos.Core.Setup;

namespace Pos.Core.Bridge;

/// <summary>
/// Handles UI â†’ host messages. Only allowlisted commands are routed; the envelope and every
/// payload are strictly validated (unknown fields, wrong types and oversize messages are rejected).
/// Transport-agnostic: takes and returns JSON strings, so it is testable without WebView2.
/// </summary>
public sealed partial class BridgeDispatcher
{
    public const int ProtocolVersion = 1;
    public const int MaxMessageLength = 64 * 1024;
    private const int MaxLogMessageLength = 2_000;
    private const int MaxLogDetailLength = 8_000;

    private static readonly HashSet<string> EnvelopeFields = new(StringComparer.Ordinal) { "v", "id", "type", "payload" };

    internal static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web)
    {
        UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow,
        RespectNullableAnnotations = true,
        RespectRequiredConstructorParameters = true,
        NumberHandling = JsonNumberHandling.Strict,
        MaxDepth = 16,
    };

    private readonly Dictionary<string, Func<JsonElement, object?>> _handlers;
    private readonly Dictionary<string, Func<JsonElement, Task<object?>>> _asyncHandlers;
    private readonly ILogger _logger;
    private readonly ILogger _uiLogger;

    /// <summary>
    /// Phase 2.3: commands that sell or change what is sold. In business mode they need a set-up, paired till with a
    /// signed-in operator (see <see cref="SetupService.SalesBlockReason"/>), checked here on the host: the UI cannot skip it.
    /// </summary>
    public static readonly IReadOnlySet<string> SalesCommands = new HashSet<string>(StringComparer.Ordinal)
    {
        "draft.save", "draft.clear", "print.receipt", "print.tickets", "print.jobs.reprint", "print.jobs.retry", "routing.update",
        "print.destinations.update", "gateway.unpair", "shared.create", "shared.addItem", "shared.setQuantity", "shared.submit",
        "shared.cancel", "terminal.enrollCode", "checkout.pay", "checkout.discount", "checkout.refund", "checkout.receipt",
        "cash.open", "cash.movement", "cash.count", "cash.close", "cash.print",
        "order.save", "order.transfer", "order.merge", "order.bill", "order.discard", "floor.save", "till.state.save",
        "prep.order", "prep.status", "printers.save", "printers.delete", "printers.test", "print.alert", "print.bill",
        "qr.accept", "qr.reject",
        "stock.move", "stock.settings", "stock.inventory.start", "stock.inventory.count", "stock.inventory.validate", "stock.inventory.discard",
    };

    private readonly SetupService? _setup;

    /// <param name="gateway">Phase 1.3 LAN gateway client; null when the shared-order feature is not wired (unit tests).</param>
    /// <param name="setup">Phase 2.3 setup wizard and business-mode gate; null in unit tests and development wiring.</param>
    public BridgeDispatcher(ProductRepository products, DraftOrderRepository drafts, PrintService printing, ILoggerFactory loggerFactory, GatewayClient? gateway = null,
        SetupService? setup = null)
    {
        _setup = setup;
        ArgumentNullException.ThrowIfNull(products);
        ArgumentNullException.ThrowIfNull(drafts);
        ArgumentNullException.ThrowIfNull(printing);
        ArgumentNullException.ThrowIfNull(loggerFactory);
        _logger = loggerFactory.CreateLogger<BridgeDispatcher>();
        _uiLogger = loggerFactory.CreateLogger("Pos.Ui");

        _handlers = new(StringComparer.Ordinal)
        {
            ["products.list"] = p =>
            {
                Read<EmptyPayload>(p);
                return products.ListActive(); // Phase 2.2B: holds the cloud-managed catalog once the gateway sent it
            },
            ["draft.load"] = p =>
            {
                Read<EmptyPayload>(p);
                return drafts.GetCurrent();
            },
            ["draft.save"] = p =>
            {
                var req = Read<DraftSavePayload>(p);
                return drafts.Save(req.OrderId, req.Lines.Select(l => new DraftLineInput(l.ProductId, l.Quantity)).ToList());
            },
            ["till.state.load"] = p =>
            {
                Read<EmptyPayload>(p);
                return new { json = drafts.GetTillState() };
            },
            ["till.state.save"] = p =>
            {
                drafts.SaveTillState(Read<TillStatePayload>(p).Json);
                return new { };
            },
            ["draft.clear"] = p =>
            {
                var req = Read<DraftClearPayload>(p);
                return new { cleared = drafts.Delete(req.OrderId) };
            },
            ["log.client"] = p =>
            {
                LogClient(Read<ClientLogPayload>(p));
                return new { };
            },

            // --- Phase 1.2 printing ---
            ["printers.list"] = p =>
            {
                Read<EmptyPayload>(p);
                return printing.ListPrinters();
            },
            ["print.destinations.list"] = p =>
            {
                Read<EmptyPayload>(p);
                return printing.ListDestinations();
            },
            ["print.destinations.update"] = p =>
            {
                var req = Read<DestinationUpdatePayload>(p);
                return printing.UpdateDestination(req.Id, req.PrinterName, req.PaperWidthMm);
            },
            ["routing.update"] = p =>
            {
                var req = Read<RoutingUpdatePayload>(p);
                if (gateway?.Catalog is { Source: CatalogSources.Cloud })
                {
                    throw new BridgeException("catalog_cloud_managed",
                        "Le catalogue de cette succursale est géré depuis le tableau de bord (destination Cuisine, Bar ou Comptoir du produit).");
                }

                printing.SetProductStation(req.ProductId, req.StationId);
                return new { };
            },
            ["print.receipt"] = p =>
            {
                var req = Read<OrderPrintPayload>(p);
                return printing.EnqueueReceipt(req.OrderId, req.ConfirmDuplicate);
            },
            ["print.tickets"] = p =>
            {
                var req = Read<OrderPrintPayload>(p);
                return printing.EnqueueStationTickets(req.OrderId, req.ConfirmDuplicate);
            },
            ["print.jobs.list"] = p =>
            {
                Read<EmptyPayload>(p);
                return printing.ListJobs();
            },
            ["print.jobs.preview"] = p => printing.Preview(Read<JobPayload>(p).JobId),
            ["print.jobs.retry"] = p => printing.Retry(Read<JobPayload>(p).JobId),
            ["print.jobs.reprint"] = p =>
            {
                var req = Read<ReprintPayload>(p);
                return printing.Reprint(req.JobId, req.ConfirmDuplicate);
            },

            // --- Phase 1.3 shared orders through the branch gateway ---
            ["gateway.state"] = p =>
            {
                Read<EmptyPayload>(p);
                return gateway?.Snapshot();
            },
            ["gateway.unpair"] = p =>
            {
                var req = Read<GatewayUnpairPayload>(p);
                if (!req.Confirm)
                {
                    throw new PosValidationException("confirmation_required", "Confirmez la dissociation de ce terminal.");
                }

                Gateway().Unpair(req.DiscardPending);
                return Gateway().Snapshot();
            },

            // --- Phase 2.3: setup wizard (doc 21) ---
            ["setup.state"] = p =>
            {
                Read<EmptyPayload>(p);
                return Setup().State();
            },
            ["setup.complete"] = p =>
            {
                Read<EmptyPayload>(p);
                Setup().Complete();
                return Setup().State();
            },
            ["print.test"] = p =>
            {
                var req = Read<PrintTestPayload>(p);
                var result = printing.PrintTest(req.PrinterName, req.PaperWidthMm, req.DestinationName);
                return new { outcome = result.Outcome.ToString().ToLowerInvariant(), error = result.Error };
            },
        };

        // Network-bound commands. Operation IDs come from the UI (one per operator action), so a retried
        // action keeps its idempotency key.
        _asyncHandlers = new(StringComparer.Ordinal)
        {
            ["gateway.enroll"] = async p =>
            {
                var req = Read<GatewayEnrollPayload>(p);
                return await Gateway().EnrollAsync(req.Url, req.Fingerprint, req.Code).ConfigureAwait(false);
            },
            ["shared.create"] = async p =>
            {
                var req = Read<SharedCreatePayload>(p);
                return await Gateway().CreateOrderAsync(req.OperationId, req.Label).ConfigureAwait(false);
            },
            ["shared.addItem"] = async p =>
            {
                var req = Read<SharedAddItemPayload>(p);
                return await Gateway().AddItemAsync(req.OperationId, req.OrderId, req.ProductId, req.Quantity).ConfigureAwait(false);
            },
            ["shared.setQuantity"] = async p =>
            {
                var req = Read<SharedSetQuantityPayload>(p);
                return await Gateway().SetQuantityAsync(req.OperationId, req.OrderId, req.ProductId, req.Quantity, req.ExpectedVersion).ConfigureAwait(false);
            },
            ["shared.submit"] = async p =>
            {
                var req = Read<SharedSubmitPayload>(p);
                return await Gateway().SubmitAsync(req.OperationId, req.OrderId, req.ExpectedVersion).ConfigureAwait(false);
            },
            ["shared.cancel"] = async p =>
            {
                var req = Read<SharedCancelPayload>(p);
                return await Gateway().CancelOrderAsync(req.OperationId, req.OrderId, req.ExpectedVersion, req.Reason, req.ApprovalToken).ConfigureAwait(false);
            },

            // --- Phase 2.4A: checkout on the gateway (doc 22). Amounts are integer minor units; the gateway re-checks everything. ---
            ["checkout.pay"] = async p =>
            {
                var req = Read<CheckoutPayPayload>(p);
                return await Gateway().RecordPaymentAsync(req.OperationId, req.OrderId, new RecordPaymentRequest(req.OperationId, req.ExpectedVersion, req.Method,
                    req.AmountMinor, req.TenderedMinor, req.Allocation, req.PartIndex, req.PartCount,
                    req.Items?.Select(i => new PaymentItem(i.ProductId, i.Units)).ToList())).ConfigureAwait(false);
            },
            ["checkout.discount"] = async p =>
            {
                var req = Read<CheckoutDiscountPayload>(p);
                return await Gateway().SetDiscountAsync(req.OperationId, req.OrderId,
                    new SetDiscountRequest(req.OperationId, req.ExpectedVersion, req.Kind, req.Value, req.Reason, req.ApprovalToken)).ConfigureAwait(false);
            },
            ["checkout.refund"] = async p =>
            {
                var req = Read<CheckoutRefundPayload>(p);
                return await Gateway().RefundAsync(req.OperationId, req.OrderId,
                    new RefundRequest(req.OperationId, req.ExpectedVersion, req.Method, req.AmountMinor, req.Reason, req.ApprovalToken)).ConfigureAwait(false);
            },
            ["checkout.receipt"] = async p =>
            {
                // Printed from the gateway's order (never from UI data); a printer failure leaves the payment untouched.
                var req = Read<OrderPrintPayload>(p);
                var order = await Gateway().GetOrderAsync(req.OrderId).ConfigureAwait(false);
                return printing.EnqueueSharedReceipt(order, req.ConfirmDuplicate);
            },

            // --- Phase 2.4B: cash sessions on the gateway (doc 23). The expected cash only comes back to managers (blind count). ---
            ["cash.current"] = async p =>
            {
                Read<EmptyPayload>(p);
                return new CashCurrentResult(await Gateway().CurrentCashSessionAsync().ConfigureAwait(false));
            },
            ["cash.list"] = async p =>
            {
                Read<EmptyPayload>(p);
                return await Gateway().CashSessionsAsync().ConfigureAwait(false);
            },
            ["cash.get"] = async p => await Gateway().CashSessionAsync(Read<CashSessionPayload>(p).SessionId).ConfigureAwait(false),
            ["cash.open"] = async p =>
            {
                var req = Read<CashOpenPayload>(p);
                return await Gateway().OpenCashSessionAsync(req.OperationId, new OpenCashSessionRequest(req.OperationId, req.FloatMinor, req.Note)).ConfigureAwait(false);
            },
            ["cash.movement"] = async p =>
            {
                var req = Read<CashMovementPayload>(p);
                return await Gateway().CashMovementAsync(req.OperationId, req.SessionId,
                    new CashMovementRequest(req.OperationId, req.ExpectedVersion, req.Kind, req.AmountMinor, req.Reason, req.Note, req.ApprovalToken)).ConfigureAwait(false);
            },
            ["cash.count"] = async p =>
            {
                var req = Read<CashCountPayload>(p);
                return await Gateway().CountCashAsync(req.OperationId, req.SessionId,
                    new CashCountRequest(req.OperationId, req.ExpectedVersion, req.Mode, req.Counts, req.CountedMinor)).ConfigureAwait(false);
            },
            ["cash.close"] = async p =>
            {
                var req = Read<CashClosePayload>(p);
                return await Gateway().CloseCashSessionAsync(req.OperationId, req.SessionId,
                    new CloseCashSessionRequest(req.OperationId, req.ExpectedVersion, req.Reason, req.ApprovalToken)).ConfigureAwait(false);
            },
            ["cash.print"] = async p =>
            {
                // Printed from the gateway's closed session (never from UI data); a printer failure leaves the session untouched.
                // Phase 2.4C: the copy number is counted by the gateway for every till (a reprint elsewhere is a DUPLICATA too).
                var req = Read<CashPrintPayload>(p);
                var session = await Gateway().CashSessionAsync(req.SessionId).ConfigureAwait(false);
                var copy = await Gateway().RecordCashReportPrintAsync(req.OperationId ?? Guid.NewGuid().ToString("D"), req.SessionId, req.ConfirmDuplicate)
                    .ConfigureAwait(false);
                return printing.EnqueueCashReport(session, req.ConfirmDuplicate, copy);
            },

            // --- Phase 2.4C: tables, service and history (doc 24). The gateway enforces every rule and permission. ---
            ["order.save"] = async p =>
            {
                var req = Read<OrderSavePayload>(p);
                return await Gateway().SaveOrderAsync(req.OperationId, new SaveOrderRequest(req.OperationId, req.OrderId, req.ExpectedVersion, req.Mode,
                    req.TableId, req.Covers, req.CustomerName, [.. (req.Lines ?? []).Select(l => new OrderLineQuantity(l.ProductId, l.Quantity, l.Note))], req.Send,
                    req.ApprovalToken)).ConfigureAwait(false);
            },
            ["order.transfer"] = async p =>
            {
                var req = Read<OrderTransferPayload>(p);
                return await Gateway().TransferOrderAsync(req.OperationId, req.OrderId, req.ExpectedVersion, req.TableId).ConfigureAwait(false);
            },
            ["order.merge"] = async p =>
            {
                var req = Read<OrderMergePayload>(p);
                return await Gateway().MergeOrderAsync(req.OperationId, req.OrderId, req.ExpectedVersion, req.TargetOrderId, req.TargetExpectedVersion)
                    .ConfigureAwait(false);
            },
            ["order.bill"] = async p =>
            {
                var req = Read<OrderBillPayload>(p);
                return await Gateway().RequestBillAsync(req.OperationId, req.OrderId, req.ExpectedVersion, req.Requested).ConfigureAwait(false);
            },
            ["order.discard"] = async p =>
            {
                var req = Read<OrderVersionPayload>(p);
                return await Gateway().DiscardOrderAsync(req.OperationId, req.OrderId, req.ExpectedVersion).ConfigureAwait(false);
            },
            ["order.history"] = async p =>
            {
                var req = Read<OrderHistoryPayload>(p);
                return await Gateway().OrderHistoryAsync(req.Q, req.Status, req.Mode, req.From, req.To, req.Limit, req.Before).ConfigureAwait(false);
            },
            ["floor.get"] = async p =>
            {
                Read<EmptyPayload>(p);
                return await Gateway().FloorAsync().ConfigureAwait(false);
            },
            ["floor.save"] = async p =>
            {
                var req = Read<FloorSavePayload>(p);
                return await Gateway().SaveFloorAsync(req.OperationId,
                    new SaveFloorRequest(req.OperationId, req.ExpectedRevision, req.Spaces, req.Tables, req.ApprovalToken)).ConfigureAwait(false);
            },

            // --- Phase 2.4D: preparation, printers and print alerts (doc 25). The gateway enforces every rule and permission. ---
            ["prep.order"] = async p =>
            {
                var req = Read<PrepOrderPayload>(p);
                return await Gateway().SetOrderPrepAsync(req.OrderId, new OrderPrepRequest(req.OperationId, req.Status)).ConfigureAwait(false);
            },
            ["prep.tickets"] = async p =>
            {
                var req = Read<PrepTicketsPayload>(p);
                return await Gateway().PrepTicketsAsync(req.Station).ConfigureAwait(false);
            },
            ["prep.status"] = async p =>
            {
                var req = Read<PrepStatusPayload>(p);
                return await Gateway().SetTicketStatusAsync(req.TicketId, new PrepStatusRequest(req.OperationId, req.ExpectedVersion, req.Status)).ConfigureAwait(false);
            },
            // --- Phase 2.4F: customer QR requests (decided by the signed-in operator; the gateway checks the permission). ---
            ["qr.accept"] = async p =>
            {
                var r = Read<QrRequestIdPayload>(p);
                return await Gateway().AcceptQrAsync(r.RequestId).ConfigureAwait(false);
            },
            ["qr.reject"] = async p =>
            {
                var r = Read<QrRejectPayload>(p);
                return await Gateway().RejectQrAsync(r.RequestId, r.Reason).ConfigureAwait(false);
            },
            // --- Phase 2.4G: stock (the gateway checks permissions; sensitive changes carry a manager's approval token). ---
            ["license.get"] = async p =>
            {
                Read<EmptyPayload>(p);
                return await Gateway().LicenseAsync().ConfigureAwait(false); // Phase 2.5: read-only, never blocked (the expired screen needs it)
            },
            ["stock.get"] = async p =>
            {
                Read<EmptyPayload>(p);
                return await Gateway().StockAsync().ConfigureAwait(false);
            },
            ["stock.move"] = async p =>
            {
                var r = Read<StockMovePayload>(p);
                return await Gateway().StockMoveAsync(new StockMoveRequest(r.OperationId, r.ProductId, r.Kind, r.Quantity, r.Reason, r.Note, r.ApprovalToken)).ConfigureAwait(false);
            },
            ["stock.settings"] = async p =>
            {
                var r = Read<StockSettingsPayload>(p);
                return await Gateway().StockSettingsAsync(new StockSettingsRequest(r.OperationId, r.ProductId, r.Tracked, r.Threshold, r.Unit, r.ApprovalToken))
                    .ConfigureAwait(false);
            },
            ["stock.inventory.start"] = async p =>
            {
                var r = Read<StockInventoryStartPayload>(p);
                return await Gateway().StockInventoryStartAsync(new StockInventoryStartRequest(r.OperationId, r.Scope)).ConfigureAwait(false);
            },
            ["stock.inventory.count"] = async p =>
            {
                var r = Read<StockInventoryCountPayload>(p);
                return await Gateway().StockInventoryCountAsync(new StockInventoryCountRequest(r.InventoryId, r.ProductId, r.Counted)).ConfigureAwait(false);
            },
            ["stock.inventory.validate"] = async p =>
            {
                var r = Read<StockInventoryClosePayload>(p);
                return await Gateway().StockInventoryValidateAsync(new StockInventoryCloseRequest(r.OperationId, r.InventoryId, r.ApprovalToken)).ConfigureAwait(false);
            },
            ["stock.inventory.discard"] = async p =>
            {
                var r = Read<StockInventoryClosePayload>(p);
                return await Gateway().StockInventoryDiscardAsync(new StockInventoryCloseRequest(r.OperationId, r.InventoryId, null)).ConfigureAwait(false);
            },
            ["printers.registry"] = async p =>
            {
                Read<EmptyPayload>(p);
                return await Gateway().PrintersAsync().ConfigureAwait(false);
            },
            ["printers.save"] = async p =>
            {
                var r = Read<PrinterSavePayload>(p);
                return await Gateway().SavePrinterAsync(new SavePrinterRequest(r.OperationId, r.PrinterId, r.ExpectedVersion, r.Name, r.Model, r.Connection,
                    r.Address, r.Port, r.Destinations, r.Enabled, r.PaperWidthMm, r.Copies, r.Cut, r.ApprovalToken)).ConfigureAwait(false);
            },
            ["printers.delete"] = async p =>
            {
                var r = Read<PrinterDeletePayload>(p);
                await Gateway().DeletePrinterAsync(r.PrinterId, new DeletePrinterRequest(r.OperationId, r.ExpectedVersion, r.ApprovalToken)).ConfigureAwait(false);
                return await Gateway().PrintersAsync().ConfigureAwait(false);
            },
            ["printers.test"] = async p =>
            {
                // This till's own printer (USB / Bluetooth here) prints from this PC; any other from the gateway.
                var r = Read<PrinterIdPayload>(p);
                var printer = (await Gateway().PrintersAsync().ConfigureAwait(false)).Printers.FirstOrDefault(x => x.Id == r.PrinterId)
                    ?? throw new BridgeException("printer_not_found", "Imprimante introuvable.");
                if (printer.Connection == PrinterConnections.Lan || printer.HostTerminalId != Gateway().TerminalId)
                {
                    return await Gateway().TestPrinterAsync(printer.Id).ConfigureAwait(false);
                }

                var attempt = printing.PrintTestTarget(PrinterTarget.Format(ReceiptPrinterSync.Address(printer), printer.Copies, printer.Cut), printer.Name, printer.PaperWidthMm,
                    string.Join(", ", printer.Destinations));
                var error = attempt.Outcome == PrintOutcome.Sent ? null : attempt.Error ?? "Échec d'impression.";
                await Gateway().ReportPrinterHealthAsync(printer.Id, error).ConfigureAwait(false);
                return new PrinterTestResult(error is null, error);
            },
            ["print.alert"] = async p =>
            {
                var r = Read<PrintAlertPayload>(p);
                return await Gateway().PrintJobActionAsync(r.JobId, new PrintJobActionRequest(r.OperationId, r.Action, r.ConfirmDuplicate)).ConfigureAwait(false);
            },
            ["print.bill"] = async p =>
            {
                // The provisional bill is printed from the gateway's order (never from UI data), on this till's ticket printer.
                var r = Read<OrderIdPayload>(p);
                return printing.EnqueueProvisionalBill(await Gateway().GetOrderAsync(r.OrderId).ConfigureAwait(false));
            },

            // --- Phase 2.2C: staff PIN on the gateway. PINs pass through and are never logged (payloads are not logged). ---
            ["operator.login"] = async p =>
            {
                var req = Read<PinPayload>(p);
                await Gateway().LoginOperatorAsync(req.Pin).ConfigureAwait(false);
                return Gateway().Snapshot();
            },
            ["operator.lock"] = async p =>
            {
                var req = Read<OperatorLockPayload>(p);
                await Gateway().LockOperatorAsync(req.Reason).ConfigureAwait(false);
                return Gateway().Snapshot();
            },
            ["operator.authorize"] = async p =>
            {
                var req = Read<AuthorizePayload>(p);
                return await Gateway().AuthorizeAsync(req.Pin, req.Action, req.OrderId).ConfigureAwait(false);
            },
        };

        _asyncHandlers["setup.localGateway"] = async p =>
        {
            Read<EmptyPayload>(p);
            return await Setup().LocalGatewayAsync().ConfigureAwait(false);
        };
        _asyncHandlers["setup.discover"] = async p =>
        {
            Read<EmptyPayload>(p);
            return await Setup().DiscoverAsync().ConfigureAwait(false);
        };
        _asyncHandlers["setup.main.activate"] = async p =>
        {
            var req = Read<ActivatePayload>(p);
            return await Setup().ActivateLocalGatewayAsync(req.CloudUrl, req.Code, req.CloudPin).ConfigureAwait(false);
        };
        _asyncHandlers["setup.main.register"] = async p =>
        {
            var req = Read<NamePayload>(p);
            return await Setup().RegisterMainAsync(req.Name).ConfigureAwait(false);
        };
        _asyncHandlers["setup.secondary.pair"] = async p =>
        {
            var req = Read<SecondaryPairPayload>(p);
            return await Setup().PairSecondaryAsync(req.Url, req.Code).ConfigureAwait(false);
        };
        _asyncHandlers["gateway.branchStatus"] = async p =>
        {
            Read<EmptyPayload>(p);
            return await Gateway().BranchStatusAsync().ConfigureAwait(false);
        };
        _asyncHandlers["terminal.enrollCode"] = async p =>
        {
            var req = Read<NamePayload>(p);
            return await Gateway().IssueEnrollmentCodeAsync(req.Name).ConfigureAwait(false);
        };

        GatewayClient Gateway() =>
            gateway ?? throw new BridgeException("gateway_not_configured", "Les commandes partagées ne sont pas disponibles sur ce poste.");

        SetupService Setup() =>
            _setup ?? throw new BridgeException("setup_unavailable", "L'assistant d'installation n'est pas disponible sur ce poste.");
    }

    public IReadOnlyCollection<string> Commands => [.. _handlers.Keys, .. _asyncHandlers.Keys];

    /// <summary>Host → UI notification (no request id, so it can never be mistaken for a response).</summary>
    public static string SerializeEvent(string eventName, object? payload) =>
        JsonSerializer.Serialize(new HostEvent(ProtocolVersion, eventName, payload), JsonOptions);

    /// <summary>Synchronous convenience for callers without async context (tests).</summary>
    public string Handle(string requestJson) => HandleAsync(requestJson).GetAwaiter().GetResult();

    /// <summary>Processes one request message and always returns a response message (never throws).</summary>
    public async Task<string> HandleAsync(string requestJson)
    {
        var started = Stopwatch.GetTimestamp();
        string? id = null;
        var type = "(unknown)";
        try
        {
            if (requestJson is null || requestJson.Length > MaxMessageLength)
            {
                throw new BridgeException("payload_too_large", "Message trop volumineux.");
            }

            using var document = JsonDocument.Parse(requestJson, new JsonDocumentOptions { MaxDepth = 16 });
            var root = document.RootElement;
            if (root.ValueKind != JsonValueKind.Object)
            {
                throw new BridgeException("bad_request", "Message invalide.");
            }

            id = ReadId(root);
            foreach (var property in root.EnumerateObject())
            {
                if (!EnvelopeFields.Contains(property.Name))
                {
                    throw new BridgeException("bad_request", "Message invalide.");
                }
            }

            if (!root.TryGetProperty("v", out var version) || version.ValueKind != JsonValueKind.Number
                || !version.TryGetInt32(out var v) || v != ProtocolVersion)
            {
                throw new BridgeException("unsupported_version", "Version de protocole non prise en charge.");
            }

            if (!root.TryGetProperty("type", out var typeElement) || typeElement.ValueKind != JsonValueKind.String)
            {
                throw new BridgeException("bad_request", "Message invalide.");
            }

            var requestedType = typeElement.GetString()!;
            _handlers.TryGetValue(requestedType, out var handler);
            _asyncHandlers.TryGetValue(requestedType, out var asyncHandler);
            if (handler is null && asyncHandler is null)
            {
                throw new BridgeException("unknown_command", "Commande non autorisée.");
            }

            type = requestedType;
            if (!root.TryGetProperty("payload", out var payload) || payload.ValueKind != JsonValueKind.Object)
            {
                throw new BridgeException("bad_request", "Message invalide.");
            }

            if (SalesCommands.Contains(type) && _setup?.SalesBlockReason(setupStep: type == "print.destinations.update") is { } blocked)
            {
                throw new BridgeException("terminal_locked", blocked);
            }

            var result = handler is not null ? handler(payload) : await asyncHandler!(payload).ConfigureAwait(false);
            var elapsedMs = Stopwatch.GetElapsedTime(started).TotalMilliseconds;
            LogRequestCompleted(_logger, type, id, elapsedMs);
            return JsonSerializer.Serialize(new SuccessResponse(id, true, result), JsonOptions);
        }
        catch (Exception ex) when (ex is BridgeException or PosValidationException or JsonException)
        {
            var (code, message) = ex switch
            {
                BridgeException b => (b.Code, b.Message),
                PosValidationException p => (p.Code, p.Message),
                _ => ("bad_request", "Message invalide."),
            };
            LogRequestRejected(_logger, type, id, code, ex.Message);
            return Error(id, code, message);
        }
#pragma warning disable CA1031 // The bridge must always answer; unexpected failures are logged with details and reported generically.
        catch (Exception ex)
#pragma warning restore CA1031
        {
            LogRequestFailed(_logger, ex, type, id);
            return Error(id, "internal_error", "Une erreur interne est survenue. Consultez les journaux du poste.");
        }
    }

    private static string? ReadId(JsonElement root)
    {
        if (!root.TryGetProperty("id", out var idElement) || idElement.ValueKind != JsonValueKind.String)
        {
            throw new BridgeException("bad_request", "Message invalide.");
        }

        var id = idElement.GetString()!;
        return RequestIdPattern().IsMatch(id) ? id : throw new BridgeException("bad_request", "Message invalide.");
    }

    private static T Read<T>(JsonElement payload)
    {
        try
        {
            return payload.Deserialize<T>(JsonOptions) ?? throw new BridgeException("bad_request", "Paramètres invalides.");
        }
        catch (JsonException ex)
        {
            throw new BridgeException("bad_request", "Paramètres invalides.", ex);
        }
    }

    private void LogClient(ClientLogPayload log)
    {
        if (log.Message.Length > MaxLogMessageLength || (log.Detail?.Length ?? 0) > MaxLogDetailLength)
        {
            throw new BridgeException("payload_too_large", "Message de journal trop long.");
        }

        var level = log.Level switch
        {
            "info" => LogLevel.Information,
            "warn" => LogLevel.Warning,
            "error" => LogLevel.Error,
            _ => throw new BridgeException("bad_request", "Niveau de journal invalide."),
        };
        _uiLogger.Log(level, "UI: {UiMessage} {UiDetail}", log.Message, log.Detail);
    }

    private static string Error(string? id, string code, string message) =>
        JsonSerializer.Serialize(new ErrorResponse(id, false, new ErrorBody(code, message)), JsonOptions);

    [GeneratedRegex("^[A-Za-z0-9-]{1,64}$", RegexOptions.CultureInvariant)]
    private static partial Regex RequestIdPattern();

    [LoggerMessage(Level = LogLevel.Debug, Message = "Bridge {Command} {RequestId} completed in {ElapsedMs} ms")]
    private static partial void LogRequestCompleted(ILogger logger, string command, string? requestId, double elapsedMs);

    [LoggerMessage(Level = LogLevel.Warning, Message = "Bridge {Command} {RequestId} rejected {ErrorCode}: {Reason}")]
    private static partial void LogRequestRejected(ILogger logger, string command, string? requestId, string errorCode, string reason);

    [LoggerMessage(Level = LogLevel.Error, Message = "Bridge {Command} {RequestId} failed")]
    private static partial void LogRequestFailed(ILogger logger, Exception exception, string command, string? requestId);

    private sealed record SuccessResponse(string? Id, bool Ok, object? Result);

    private sealed record ErrorResponse(string? Id, bool Ok, ErrorBody Error);

    private sealed record ErrorBody(string Code, string Message);

    private sealed record EmptyPayload;

    private sealed record DraftSavePayload(string? OrderId, IReadOnlyList<DraftLinePayload> Lines);

    private sealed record DraftLinePayload(string ProductId, int Quantity);

    private sealed record DraftClearPayload(string OrderId);

    private sealed record ClientLogPayload(string Level, string Message, string? Detail = null);

    private sealed record DestinationUpdatePayload(string Id, string? PrinterName, int PaperWidthMm);

    private sealed record RoutingUpdatePayload(string ProductId, string? StationId);

    private sealed record OrderPrintPayload(string OrderId, bool ConfirmDuplicate);

    // Phase 2.4B (doc 23)
    private sealed record CashCurrentResult(CashSession? Session);

    private sealed record CashSessionPayload(string SessionId);

    private sealed record CashOpenPayload(string OperationId, long FloatMinor, string? Note);

    private sealed record CashMovementPayload(string OperationId, string SessionId, long ExpectedVersion, string Kind, long AmountMinor, string Reason, string? Note,
        string? ApprovalToken);

    private sealed record CashCountPayload(string OperationId, string SessionId, long ExpectedVersion, string Mode, Dictionary<string, int>? Counts, long? CountedMinor);

    private sealed record CashClosePayload(string OperationId, string SessionId, long ExpectedVersion, string? Reason, string? ApprovalToken);

    private sealed record CashPrintPayload(string SessionId, bool ConfirmDuplicate, string? OperationId = null);

    private sealed record TillStatePayload(string? Json);

    private sealed record OrderLinePayload(string ProductId, int Quantity, string? Note = null);

    private sealed record OrderSavePayload(string OperationId, string? OrderId, long? ExpectedVersion, string Mode, string? TableId, int? Covers,
        string? CustomerName, IReadOnlyList<OrderLinePayload>? Lines, bool Send, string? ApprovalToken = null);

    private sealed record PrepOrderPayload(string OperationId, string OrderId, string Status);

    private sealed record PrepTicketsPayload(string? Station);

    private sealed record PrepStatusPayload(string OperationId, string TicketId, long ExpectedVersion, string Status);

    private sealed record PrinterSavePayload(string OperationId, string? PrinterId, long? ExpectedVersion, string Name, string? Model, string Connection,
        string Address, int? Port, IReadOnlyList<string> Destinations, bool Enabled, int PaperWidthMm, int Copies, bool Cut, string? ApprovalToken);

    private sealed record PrinterDeletePayload(string OperationId, string PrinterId, long ExpectedVersion, string? ApprovalToken);

    private sealed record PrinterIdPayload(string PrinterId);

    private sealed record QrRequestIdPayload(string RequestId);

    private sealed record StockMovePayload(string OperationId, string ProductId, string Kind, int Quantity, string Reason, string? Note, string? ApprovalToken);

    private sealed record StockSettingsPayload(string OperationId, string ProductId, bool? Tracked, int? Threshold, string? Unit, string? ApprovalToken);

    private sealed record StockInventoryStartPayload(string OperationId, string Scope);

    private sealed record StockInventoryCountPayload(string InventoryId, string ProductId, int? Counted);

    private sealed record StockInventoryClosePayload(string OperationId, string InventoryId, string? ApprovalToken);

    private sealed record QrRejectPayload(string RequestId, string Reason);

    private sealed record PrintAlertPayload(string OperationId, string JobId, string Action, bool ConfirmDuplicate);

    private sealed record OrderIdPayload(string OrderId);



    private sealed record OrderTransferPayload(string OperationId, string OrderId, long ExpectedVersion, string TableId);

    private sealed record OrderMergePayload(string OperationId, string OrderId, long ExpectedVersion, string TargetOrderId, long TargetExpectedVersion);

    private sealed record OrderBillPayload(string OperationId, string OrderId, long ExpectedVersion, bool Requested);

    private sealed record OrderVersionPayload(string OperationId, string OrderId, long ExpectedVersion);

    private sealed record OrderHistoryPayload(string? Q, string? Status, string? Mode, string? From, string? To, int? Limit, int? Before);

    private sealed record FloorSavePayload(string OperationId, long ExpectedRevision, IReadOnlyList<FloorSpace> Spaces, IReadOnlyList<FloorTable> Tables,
        string? ApprovalToken);

    private sealed record JobPayload(string JobId);

    private sealed record ReprintPayload(string JobId, bool ConfirmDuplicate);

    private sealed record HostEvent(int V, string Event, object? Payload);

    private sealed record GatewayEnrollPayload(string Url, string Fingerprint, string Code);

    private sealed record GatewayUnpairPayload(bool Confirm, bool DiscardPending);

    private sealed record SharedCreatePayload(string OperationId, string? Label);

    private sealed record SharedAddItemPayload(string OperationId, string OrderId, string ProductId, int Quantity);

    private sealed record SharedSetQuantityPayload(string OperationId, string OrderId, string ProductId, int Quantity, long ExpectedVersion);

    private sealed record SharedSubmitPayload(string OperationId, string OrderId, long ExpectedVersion);

    private sealed record SharedCancelPayload(string OperationId, string OrderId, long ExpectedVersion, string Reason, string? ApprovalToken);

    private sealed record PinPayload(string Pin);

    private sealed record CheckoutPayPayload(
        string OperationId,
        string OrderId,
        long ExpectedVersion,
        string Method,
        long AmountMinor,
        long? TenderedMinor,
        string? Allocation,
        int? PartIndex,
        int? PartCount,
        IReadOnlyList<CheckoutItemPayload>? Items);

    private sealed record CheckoutItemPayload(string ProductId, int Units);

    private sealed record CheckoutDiscountPayload(string OperationId, string OrderId, long ExpectedVersion, string? Kind, long Value, string? Reason, string? ApprovalToken);

    private sealed record CheckoutRefundPayload(string OperationId, string OrderId, long ExpectedVersion, string Method, long AmountMinor, string Reason, string? ApprovalToken);

    private sealed record OperatorLockPayload(string Reason);

    private sealed record AuthorizePayload(string Pin, string Action, string? OrderId);

    private sealed record PrintTestPayload(string PrinterName, int PaperWidthMm, string? DestinationName);

    private sealed record ActivatePayload(string CloudUrl, string Code, string? CloudPin);

    private sealed record NamePayload(string Name);

    private sealed record SecondaryPairPayload(string Url, string Code);
}

public sealed class BridgeException : Exception
{
    public BridgeException(string code, string message, Exception? innerException = null)
        : base(message, innerException) => Code = code;

    public BridgeException() : this("bad_request", "Message invalide.") { }

    public BridgeException(string message) : this("bad_request", message) { }

    public BridgeException(string message, Exception innerException) : this("bad_request", message, innerException) { }

    public string Code { get; }
}
