using System.Collections.Concurrent;
using System.Net;
using System.Net.Sockets;
using System.Text.Json;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.SignalR;
using Pos.Core.Gateway;
using Pos.Sync;

namespace Pos.Gateway;

/// <summary>HTTP API: every route requires a terminal token except the three authentication steps.</summary>
public static class GatewayApi
{
    public const string AnonymousRateLimit = "anonymous";
    public const string EnrollRateLimit = "enroll";
    public const string PinRateLimit = "pin";

    public static void Map(WebApplication app)
    {
        var v1 = app.MapGroup("/v1");

        v1.MapPost("/enroll", (EnrollRequest request, TerminalAuth auth) => auth.Enroll(request))
            .AllowAnonymous().RequireRateLimiting(EnrollRateLimit);
        v1.MapPost("/auth/challenge", (ChallengeRequest request, TerminalAuth auth) => auth.Challenge(request))
            .AllowAnonymous().RequireRateLimiting(AnonymousRateLimit);
        v1.MapPost("/auth/token", (TokenRequest request, TerminalAuth auth) => auth.IssueToken(request))
            .AllowAnonymous().RequireRateLimiting(AnonymousRateLimit);

        // Phase 2.3 (doc 21): pairing from the setup wizard.
        v1.MapPost("/enroll/proof", (EnrollProofRequest request, GatewayStore store, GatewayCertificate certificate) =>
        {
            if (request.Nonce is not { Length: >= 32 and <= 128 } || !request.Nonce.All(c => char.IsAsciiLetterOrDigit(c) || c is '-' or '_'))
            {
                throw new GatewayException(400, "bad_request", "Requête invalide.");
            }

            var proofs = store.ActiveEnrollmentCodeHashes().Select(h => GatewayProtocol.EnrollProof(h, certificate.Fingerprint, request.Nonce)).ToList();
            return new EnrollProofResponse(proofs, store.GetIdentity()!.BranchName);
        }).AllowAnonymous().RequireRateLimiting(EnrollRateLimit);

        // The first till of a branch is installed on the gateway's own PC: from the loopback interface only, and only while
        // no till is paired, the setup wizard obtains its pairing code without anyone typing it.
        v1.MapPost("/local/enrollments", (EnrollmentCodeRequest request, HttpContext http, GatewayStore store, GatewayCertificate certificate) =>
        {
            if (http.Connection.RemoteIpAddress is not { } remote || !IPAddress.IsLoopback(remote.IsIPv4MappedToIPv6 ? remote.MapToIPv4() : remote))
            {
                throw new GatewayException(403, "loopback_only", "Réservé au poste de la passerelle.");
            }

            if (store.ActiveTerminalCount() > 0)
            {
                throw new GatewayException(409, "terminals_exist",
                    "Une caisse est déjà appairée : ajoutez cette caisse depuis une caisse existante (Réglages › Ajouter une caisse).");
            }

            return IssueEnrollmentCode(store, certificate, request.Name);
        }).AllowAnonymous().RequireRateLimiting(EnrollRateLimit);

        var branch = v1.MapGroup("/branches/{branchId}").AddEndpointFilter(async (context, next) =>
        {
            // The branch in the URL must be the authenticated terminal's branch (= this gateway's branch).
            var session = Session(context.HttpContext);
            var branchId = context.HttpContext.GetRouteValue("branchId") as string;
            return branchId == session.BranchId
                ? await next(context)
                : throw new GatewayException(403, "branch_mismatch", "Ce terminal n'est pas autorisé pour cette succursale.");
        });

        branch.MapGet("/me", (HttpContext http, GatewayStore store) =>
        {
            var s = Session(http);
            return new TerminalInfo(s.TerminalId, s.TerminalName, s.BranchId, store.GetIdentity()!.BranchName);
        });
        branch.MapGet("/status", (GatewayStore store) => BranchStatus(store));
        branch.MapGet("/license", (LicenseService license) => license.Status()); // Phase 2.5 (doc 30): the subscription as the tills show it
        // Phase 2.3: "Ajouter une caisse" from a paired till (an operator with the terminals permission once staff exists).
        branch.MapPost("/enrollments", (EnrollmentCodeRequest request, HttpContext http, OperatorAuth ops, GatewayStore store, GatewayCertificate certificate) =>
        {
            ops.RequireOperator(http, Session(http), StaffPermissions.Terminals);
            return IssueEnrollmentCode(store, certificate, request.Name);
        }).RequireRateLimiting(EnrollRateLimit);
        branch.MapGet("/orders", (OrderService orders) => orders.Snapshot());
        branch.MapGet("/catalog", (GatewayStore store) => store.GetBranchCatalog()); // Phase 2.2B: what the branch sells
        branch.MapGet("/orders/{orderId}", (string orderId, OrderService orders) => orders.Get(orderId));
        branch.MapGet("/orders/{orderId}/print-intents", (string orderId, OrderService orders) => orders.PrintIntents(orderId));

        // Phase 2.2C (doc 20): staff PIN authentication. Once the branch has staff, every order mutation needs a signed-in
        // operator holding the permission (X-Pos-Operator), on top of the terminal token.
        branch.MapGet("/staff/status", (OperatorAuth ops) => ops.Status());
        branch.MapGet("/operators/current", (HttpContext http, OperatorAuth ops) =>
            ops.Current(http, Session(http)) is { } current ? Results.Ok(current) : Results.NoContent());
        branch.MapPost("/operators/login", (OperatorLoginRequest request, HttpContext http, OperatorAuth ops) => ops.Login(Session(http), request))
            .RequireRateLimiting(PinRateLimit);
        branch.MapPost("/operators/logout", (OperatorLogoutRequest request, HttpContext http, OperatorAuth ops) =>
        {
            ops.Logout(http, Session(http), request);
            return Results.NoContent();
        });
        branch.MapPost("/operators/authorize", (ApprovalRequest request, HttpContext http, OperatorAuth ops) => ops.Authorize(http, Session(http), request))
            .RequireRateLimiting(PinRateLimit);

        branch.MapPost("/orders", (CreateOrderRequest request, HttpContext http, OperatorAuth ops, OrderService orders, Broadcaster hub) =>
            hub.Publish(orders.CreateOrder(Session(http), Actor(http, ops), request)));
        branch.MapPost("/orders/{orderId}/items", (string orderId, AddItemRequest request, HttpContext http, OperatorAuth ops, OrderService orders, Broadcaster hub) =>
            hub.Publish(orders.AddItem(Session(http), Actor(http, ops), orderId, request)));
        branch.MapPost("/orders/{orderId}/quantity", (string orderId, SetQuantityRequest request, HttpContext http, OperatorAuth ops, OrderService orders, Broadcaster hub) =>
            hub.Publish(orders.SetQuantity(Session(http), Actor(http, ops), orderId, request)));
        branch.MapPost("/orders/{orderId}/submit", (string orderId, SubmitRequest request, HttpContext http, OperatorAuth ops, OrderService orders, Broadcaster hub) =>
            hub.Publish(orders.Submit(Session(http), Actor(http, ops), orderId, request)));
        branch.MapPost("/orders/{orderId}/cancel", (string orderId, CancelOrderRequest request, HttpContext http, OperatorAuth ops, OrderService orders, Broadcaster hub) =>
        {
            // A sensitive action: always attributed to a person, so it needs branch staff (a manager can authorize it).
            var session = Session(http);
            if (!ops.Required)
            {
                throw new GatewayException(409, "staff_required",
                    "L'annulation nécessite le personnel de la succursale (configuré dans le cloud) : un responsable doit pouvoir l'autoriser.");
            }

            var actor = ops.RequireOperator(http, session, StaffPermissions.Orders)!;
            var mayCancel = ops.Current(http, session)?.Permissions.Contains(StaffPermissions.OrdersCancel, StringComparer.Ordinal) ?? false;
            OperatorRef? approver = null;
            var result = orders.Cancel(session, actor, mayCancel, orderId, request,
                () => approver = ops.ConsumeApproval(request.ApprovalToken, session.TerminalId, StaffPermissions.OrdersCancel, orderId));
            if (approver is not null && !result.Replayed)
            {
                ops.RecordApprovalUsed(session.TerminalId, approver, StaffPermissions.OrdersCancel, orderId); // after commit
            }

            return hub.Publish(result);
        });
        // Phase 2.4A (doc 22): payments need the payments permission (attributed to the terminal when the branch has no staff);
        // discounts and refunds are sensitive like cancellations: branch staff, the permission or a manager's approval.
        branch.MapPost("/orders/{orderId}/payments", (string orderId, RecordPaymentRequest request, HttpContext http, OperatorAuth ops, OrderService orders, Broadcaster hub) =>
            hub.Publish(orders.RecordPayment(Session(http), ops.RequireOperator(http, Session(http), StaffPermissions.Payments), orderId, request)));
        branch.MapPost("/orders/{orderId}/discount", (string orderId, SetDiscountRequest request, HttpContext http, OperatorAuth ops, OrderService orders, Broadcaster hub) =>
            Sensitive(http, ops, hub, orderId, StaffPermissions.Discount, request.ApprovalToken, "La remise",
                (session, actor, may, approve) => orders.SetDiscount(session, actor, may, orderId, request, approve)));
        branch.MapPost("/orders/{orderId}/refunds", (string orderId, RefundRequest request, HttpContext http, OperatorAuth ops, OrderService orders, Broadcaster hub) =>
            Sensitive(http, ops, hub, orderId, StaffPermissions.Refunds, request.ApprovalToken, "Le remboursement",
                (session, actor, may, approve) => orders.Refund(session, actor, may, orderId, request, approve)));
        // Phase 2.4B (doc 23): cash sessions. Reading needs a signed-in operator (orders); every change needs payments. The
        // expected cash is only returned to operators holding reports (blind count); a withdrawal or a closing by anyone else
        // needs a manager's single-use approval, consumed inside the writer lock and recorded after commit.
        branch.MapGet("/cash-sessions/current", (HttpContext http, OperatorAuth ops, CashSessionService cash) =>
            cash.Current(CashCaller(http, ops, StaffPermissions.Orders)) is { } current ? Results.Ok(current) : Results.NoContent());
        branch.MapGet("/cash-sessions", (HttpContext http, OperatorAuth ops, CashSessionService cash) => cash.List(CashCaller(http, ops, StaffPermissions.Orders)));
        branch.MapGet("/cash-sessions/{sessionId}", (string sessionId, HttpContext http, OperatorAuth ops, CashSessionService cash) =>
            cash.Get(CashCaller(http, ops, StaffPermissions.Orders), sessionId));
        branch.MapPost("/cash-sessions", (OpenCashSessionRequest request, HttpContext http, OperatorAuth ops, CashSessionService cash) =>
            cash.Open(CashCaller(http, ops, StaffPermissions.Payments), request));
        branch.MapPost("/cash-sessions/{sessionId}/movements", (string sessionId, CashMovementRequest request, HttpContext http, OperatorAuth ops, CashSessionService cash) =>
            CashApproved(http, ops, sessionId, request.ApprovalToken, (caller, approve) => cash.Movement(caller, sessionId, request, approve)));
        branch.MapPost("/cash-sessions/{sessionId}/counts", (string sessionId, CashCountRequest request, HttpContext http, OperatorAuth ops, CashSessionService cash) =>
            cash.Count(CashCaller(http, ops, StaffPermissions.Payments), sessionId, request));
        branch.MapPost("/cash-sessions/{sessionId}/close", (string sessionId, CloseCashSessionRequest request, HttpContext http, OperatorAuth ops, CashSessionService cash) =>
            CashApproved(http, ops, sessionId, request.ApprovalToken, (caller, approve) => cash.Close(caller, sessionId, request, approve)));
        branch.MapPost("/cash-sessions/{sessionId}/report-prints", (string sessionId, CashReportPrintRequest request, HttpContext http, OperatorAuth ops, CashSessionService cash) =>
            cash.RecordReportPrint(CashCaller(http, ops, StaffPermissions.Orders), sessionId, request));
        // Phase 2.4C (doc 24): tables, service and history. Order operations need the orders permission; the floor plan is
        // readable by every signed-in operator and editable by a manager (reports) or with a manager's approval.
        branch.MapGet("/orders/history", (string? q, string? status, string? mode, string? from, string? to, int? limit, int? before,
            HttpContext http, OperatorAuth ops, OrderService orders) =>
        {
            Actor(http, ops);
            return orders.History(q, status, mode, from, to, limit, before);
        });
        branch.MapPost("/orders/save", (SaveOrderRequest request, HttpContext http, OperatorAuth ops, OrderService orders, Broadcaster hub) =>
            SaveOrder(http, ops, orders, hub, request));
        branch.MapPost("/orders/{orderId}/transfer", (string orderId, TransferOrderRequest request, HttpContext http, OperatorAuth ops, OrderService orders, Broadcaster hub) =>
            hub.Publish(orders.Transfer(Session(http), Actor(http, ops), orderId, request)));
        branch.MapPost("/orders/{orderId}/merge", (string orderId, MergeOrderRequest request, HttpContext http, OperatorAuth ops, OrderService orders, Broadcaster hub) =>
            hub.Publish(orders.Merge(Session(http), Actor(http, ops), orderId, request)));
        branch.MapPost("/orders/{orderId}/bill", (string orderId, BillRequest request, HttpContext http, OperatorAuth ops, OrderService orders, Broadcaster hub) =>
            hub.Publish(orders.RequestBill(Session(http), Actor(http, ops), orderId, request)));
        branch.MapPost("/orders/{orderId}/discard", (string orderId, DiscardOrderRequest request, HttpContext http, OperatorAuth ops, OrderService orders, Broadcaster hub) =>
            hub.Publish(orders.Discard(Session(http), Actor(http, ops), orderId, request)));
        branch.MapGet("/floor", (FloorService floor) => floor.Get()); // like the order snapshot: the terminal session suffices

        // Phase 2.4G (doc 28): stock. Read by any till; changes attributed to the operator; sensitive ones need stock.adjust
        // or a manager's single-use approval (action stock.adjust).
        branch.MapGet("/stock", (StockService stock) => stock.Snapshot());
        branch.MapGet("/stock/availability", (StockService stock) => stock.Availability());
        branch.MapPost("/stock/movements", (StockMoveRequest request, HttpContext http, OperatorAuth ops, StockService stock) =>
            StockCall(http, ops, request.ApprovalToken, (actor, may, approve) => stock.Move(Session(http), actor, may, approve, request)));
        branch.MapPost("/stock/settings", (StockSettingsRequest request, HttpContext http, OperatorAuth ops, StockService stock) =>
            StockCall(http, ops, request.ApprovalToken, (actor, may, approve) => stock.Settings(Session(http), actor, may, approve, request)));
        branch.MapPost("/stock/inventory", (StockInventoryStartRequest request, HttpContext http, OperatorAuth ops, StockService stock) =>
            stock.StartInventory(Session(http), Actor(http, ops), request));
        branch.MapPost("/stock/inventory/counts", (StockInventoryCountRequest request, HttpContext http, OperatorAuth ops, StockService stock) =>
        {
            Actor(http, ops);
            return stock.Count(request);
        });
        branch.MapPost("/stock/inventory/validate", (StockInventoryCloseRequest request, HttpContext http, OperatorAuth ops, StockService stock) =>
            StockCall(http, ops, request.ApprovalToken, (actor, may, approve) => stock.ValidateInventory(Session(http), actor, may, approve, request)));
        branch.MapPost("/stock/inventory/discard", (StockInventoryCloseRequest request, HttpContext http, OperatorAuth ops, StockService stock) =>
            stock.DiscardInventory(Session(http), Actor(http, ops), request));

        // Phase 2.4F (doc 27): customer QR requests. Seen by any till; decided only by staff holding the orders permission (D3).
        branch.MapGet("/qr/requests", (QrService qr) => qr.Snapshot());
        branch.MapPost("/qr/requests/{requestId}/accept", (string requestId, HttpContext http, OperatorAuth ops, QrService qr) =>
            qr.Accept(QrStaff(http, ops), requestId).Decision);
        branch.MapPost("/qr/requests/{requestId}/reject", (string requestId, QrRejectRequest request, HttpContext http, OperatorAuth ops, QrService qr) =>
            qr.Reject(QrStaff(http, ops), requestId, request.Reason));
        branch.MapPut("/floor", (SaveFloorRequest request, HttpContext http, OperatorAuth ops, FloorService floor, Broadcaster hub) =>
        {
            var session = Session(http);
            var actor = Actor(http, ops);
            var manager = actor is null || (ops.Current(http, session)?.Permissions.Contains(StaffPermissions.Reports, StringComparer.Ordinal) ?? false);
            OperatorRef? approver = null;
            if (!manager)
            {
                // Validated before the approval is consumed: a malformed plan never burns the manager's token.
                FloorService.Validate(request.Spaces, request.Tables);
                approver = ops.ConsumeApproval(request.ApprovalToken, session.TerminalId, StaffPermissions.Reports, null);
            }

            var (layout, replayed) = floor.Save(session, actor, request with { ApprovalToken = null });
            if (approver is not null && !replayed)
            {
                ops.RecordApprovalUsed(session.TerminalId, approver, StaffPermissions.Reports, null);
            }

            if (!replayed)
            {
                hub.FloorChanged(layout.Revision);
            }

            return layout;
        });
        branch.MapPost("/operations/{operationId}/resolve", (string operationId, HttpContext http, OrderService orders) =>
            orders.Resolve(Session(http), operationId));

        // --- Phase 2.4D (doc 25): preparation, printers, print alerts ---
        branch.MapPost("/orders/{orderId}/prep", (string orderId, OrderPrepRequest request, HttpContext http, OperatorAuth ops, PrepService prep) =>
        {
            var session = Session(http);
            var actor = Actor(http, ops);
            prep.SetOrderStatus(new PrepActor(PrepActor.Terminal, actor?.Id ?? session.TerminalId, actor?.Name ?? session.TerminalName), orderId, request);
            return prep.OrderState(orderId);
        });
        branch.MapGet("/prep/tickets", (string? station, PrepService prep) =>
            prep.List(station is null ? KdsService.Stations : KdsService.Stations.Where(s => s == station).ToList()));
        branch.MapPost("/prep/tickets/{ticketId}/status", (string ticketId, PrepStatusRequest request, HttpContext http, OperatorAuth ops, PrepService prep) =>
        {
            var session = Session(http);
            var actor = Actor(http, ops);
            return prep.SetStatus(new PrepActor(PrepActor.Terminal, actor?.Id ?? session.TerminalId, actor?.Name ?? session.TerminalName), ticketId, request);
        });
        branch.MapGet("/printers", (PrinterService printers) => printers.Snapshot());
        branch.MapPost("/printers", (SavePrinterRequest request, HttpContext http, OperatorAuth ops, PrinterService printers) =>
            ManagePrinters(http, ops, request.ApprovalToken, () => PrinterService.Validate(request),
                (session, actor) => printers.Save(session, actor, request with { ApprovalToken = null })));
        branch.MapPost("/printers/{printerId}/delete", (string printerId, DeletePrinterRequest request, HttpContext http, OperatorAuth ops, PrinterService printers) =>
            ManagePrinters(http, ops, request.ApprovalToken, () => { },
                (session, actor) => (printers.Delete(session, actor, printerId, request with { ApprovalToken = null }), false)));
        branch.MapPost("/printers/{printerId}/test", (string printerId, HttpContext http, OperatorAuth ops, PrinterService printers) =>
        {
            Actor(http, ops);
            return printers.Test(printerId);
        });
        branch.MapPost("/printers/{printerId}/health", (string printerId, PrinterHealthReport report, HttpContext http, OperatorAuth ops, PrinterService printers) =>
        {
            // A till reports the outcome of its own customer-ticket printer (USB on that till).
            Actor(http, ops);
            printers.RecordHealth(printerId, report.Error);
            return Results.NoContent();
        });
        branch.MapPost("/print-jobs/{jobId}/action", (string jobId, PrintJobActionRequest request, HttpContext http, OperatorAuth ops, PrinterService printers) =>
        {
            var session = Session(http);
            return printers.Act(session, Actor(http, ops), jobId, request);
        });

        app.MapHub<OrdersHub>(GatewayProtocol.HubPath, o => o.Transports = Microsoft.AspNetCore.Http.Connections.HttpTransportType.WebSockets);
    }

    /// <summary>Pairing codes from the setup wizard are short-lived: 15 minutes, single use.</summary>
    private static EnrollmentCodeResponse IssueEnrollmentCode(GatewayStore store, GatewayCertificate certificate, string? name)
    {
        try
        {
            var (code, expiresAt) = store.CreateEnrollmentCode(name ?? "", TimeSpan.FromMinutes(15));
            return new EnrollmentCodeResponse(code, expiresAt.ToString("O", System.Globalization.CultureInfo.InvariantCulture), name!.Trim(), certificate.Fingerprint);
        }
        catch (Pos.Core.PosValidationException ex)
        {
            throw new GatewayException(400, ex.Code, ex.Message);
        }
    }

    public static BranchStatusResponse BranchStatus(GatewayStore store)
    {
        ArgumentNullException.ThrowIfNull(store);
        var identity = store.GetIdentity()!;
        var link = store.GetCloudLink();
        var sync = store.GetSyncStatus();
        var catalog = store.GetCatalogStatus();
        var staff = store.GetStaffStatus();
        return new BranchStatusResponse(identity.BranchName, link?.BusinessName, link?.OrganizationName, link?.IsLinked ?? false,
            sync.LastSuccessAt, sync.LastError, sync.Pending, catalog.Mode, catalog.Revision, catalog.ActiveProducts,
            staff.Revision, staff.Members, store.ActiveTerminalCount());
    }

    internal static OperatorRef? Actor(HttpContext http, OperatorAuth ops) => ops.RequireOperator(http, Session(http), StaffPermissions.Orders);

    /// <summary>
    /// Phase 2.4G: a stock change by the signed-in operator; <c>may</c> = holds stock.adjust (or no branch staff is
    /// configured); <c>approve</c> consumes a manager's approval inside the stock transaction.
    /// </summary>
    private static T StockCall<T>(HttpContext http, OperatorAuth ops, string? token, Func<OperatorRef?, bool, Func<OperatorRef>?, T> run)
    {
        var session = Session(http);
        var actor = Actor(http, ops);
        var may = !ops.Required || (ops.Current(http, session)?.Permissions.Contains(StaffPermissions.StockAdjust, StringComparer.Ordinal) ?? false);
        OperatorRef? approver = null;
        var result = run(actor, may, ops.Required && token is not null ? () => approver = ops.ConsumeApproval(token, session.TerminalId, StaffPermissions.StockAdjust, null) : null);
        if (approver is not null)
        {
            ops.RecordApprovalUsed(session.TerminalId, approver, StaffPermissions.StockAdjust, null); // after commit
        }

        return result;
    }

    /// <summary>Phase 2.4F (D3): a QR request is decided by an identified staff member holding the orders permission.</summary>
    internal static OperatorRef QrStaff(HttpContext http, OperatorAuth ops)
    {
        if (!ops.Required)
        {
            throw new GatewayException(409, "staff_required",
                "Valider une commande QR nécessite le personnel de la succursale (configuré dans le cloud) : identifiez-vous avec votre code PIN.");
        }

        return Actor(http, ops) ?? throw new GatewayException(403, "operator_required", "Identifiez-vous avec votre code PIN.");
    }

    /// <summary>
    /// Saves a ticket (tills and, Phase 2.4E, waiter phones). Phase 2.4D: taking back sent units (a correction) is sensitive
    /// like a cancellation: the permission or a manager's approval.
    /// </summary>
    internal static OperationResult SaveOrder(HttpContext http, OperatorAuth ops, OrderService orders, Broadcaster hub, SaveOrderRequest request)
    {
        var session = Session(http);
        var actor = Actor(http, ops);
        var may = ops.Current(http, session)?.Permissions.Contains(StaffPermissions.OrdersCancel, StringComparer.Ordinal) ?? false;
        OperatorRef? approver = null;
        Func<OperatorRef>? approve = ops.Required && actor is not null
            ? () => approver = ops.ConsumeApproval(request.ApprovalToken, session.TerminalId, StaffPermissions.OrdersCancel, request.OrderId)
            : null;
        var result = orders.SaveOrder(session, actor, request, may, approve);
        if (approver is not null && !result.Replayed)
        {
            ops.RecordApprovalUsed(session.TerminalId, approver, StaffPermissions.OrdersCancel, request.OrderId); // after commit
        }

        return hub.Publish(result);
    }

    /// <summary>
    /// Phase 2.4A: an operation that must be attributed to a person and holds <paramref name="permission"/> or a manager's
    /// single-use approval (consumed inside the writer lock, recorded in the staff audit after commit).
    /// </summary>
    private static OperationResult Sensitive(HttpContext http, OperatorAuth ops, Broadcaster hub, string orderId, string permission, string? token, string what,
        Func<TerminalSession, OperatorRef, bool, Func<OperatorRef>, OperationResult> run)
    {
        var session = Session(http);
        if (!ops.Required)
        {
            throw new GatewayException(409, "staff_required",
                $"{what} nécessite le personnel de la succursale (configuré dans le cloud) : un responsable doit pouvoir l'autoriser.");
        }

        var actor = ops.RequireOperator(http, session, StaffPermissions.Orders)!;
        var may = ops.Current(http, session)?.Permissions.Contains(permission, StringComparer.Ordinal) ?? false;
        OperatorRef? approver = null;
        var result = run(session, actor, may, () => approver = ops.ConsumeApproval(token, session.TerminalId, permission, orderId));
        if (approver is not null && !result.Replayed)
        {
            ops.RecordApprovalUsed(session.TerminalId, approver, permission, orderId); // after commit
        }

        return hub.Publish(result);
    }

    /// <summary>Phase 2.4B: the caller of a cash-session request (no staff: the terminal acts and may manage).</summary>
    private static CashSessionService.Caller CashCaller(HttpContext http, OperatorAuth ops, string permission)
    {
        var session = Session(http);
        var actor = ops.RequireOperator(http, session, permission);
        var mayManage = actor is null || (ops.Current(http, session)?.Permissions.Contains(StaffPermissions.Reports, StringComparer.Ordinal) ?? false);
        return new CashSessionService.Caller(session, actor, mayManage);
    }

    private static CashOperationResult CashApproved(HttpContext http, OperatorAuth ops, string sessionId, string? token,
        Func<CashSessionService.Caller, Func<OperatorRef>, CashOperationResult> run)
    {
        var caller = CashCaller(http, ops, StaffPermissions.Payments);
        OperatorRef? approver = null;
        var result = run(caller, () => approver = ops.ConsumeApproval(token, caller.Terminal.TerminalId, StaffPermissions.Reports, sessionId));
        if (approver is not null && !result.Replayed)
        {
            ops.RecordApprovalUsed(caller.Terminal.TerminalId, approver, StaffPermissions.Reports, sessionId); // after commit
        }

        return result;
    }

    /// <summary>
    /// Phase 2.4D: printer configuration is a manager's setting (like the floor plan): the <c>reports</c> permission, a
    /// manager's approval, or a branch without staff (the terminal acts).
    /// </summary>
    private static T ManagePrinters<T>(HttpContext http, OperatorAuth ops, string? token, Action validate, Func<TerminalSession, OperatorRef?, (T Value, bool Replayed)> run)
    {
        var session = Session(http);
        var actor = Actor(http, ops);
        var manager = actor is null || (ops.Current(http, session)?.Permissions.Contains(StaffPermissions.Reports, StringComparer.Ordinal) ?? false);
        OperatorRef? approver = null;
        if (!manager)
        {
            validate(); // a malformed request never burns the manager's token
            approver = ops.ConsumeApproval(token, session.TerminalId, StaffPermissions.Reports, null);
        }

        var (value, replayed) = run(session, actor);
        if (approver is not null && !replayed)
        {
            ops.RecordApprovalUsed(session.TerminalId, approver, StaffPermissions.Reports, null);
        }

        return value;
    }

    public static TerminalSession Session(HttpContext http) =>
        http.Items[typeof(TerminalSession)] as TerminalSession ?? throw TerminalAuth.Unauthorized();

    /// <summary>Maps every failure to a JSON <see cref="GatewayError"/>; internals are logged, never returned.</summary>
    public static async Task HandleErrors(HttpContext http, Func<Task> next)
    {
        try
        {
            await next();
        }
        catch (Exception ex) when (!http.Response.HasStarted)
        {
            var (status, error) = ex switch
            {
                GatewayException g => (g.StatusCode, new GatewayError(g.Code, g.Message, g.Current)),
                BadHttpRequestException { StatusCode: 413 } => (413, new GatewayError("payload_too_large", "Requête trop volumineuse.")),
                BadHttpRequestException or JsonException => (400, new GatewayError("bad_request", "Requête invalide.")),
                _ => (500, new GatewayError("internal_error", "Erreur interne de la passerelle.")),
            };
            var logger = http.RequestServices.GetRequiredService<ILoggerFactory>().CreateLogger("Pos.Gateway.Api");
            if (status >= 500)
            {
                logger.LogError(ex, "Request failed {Method} {Path}", http.Request.Method, http.Request.Path);
            }
            else
            {
                logger.LogWarning("Request rejected {Method} {Path} {StatusCode} {ErrorCode}", http.Request.Method, http.Request.Path, status, error.Code);
            }

            http.Response.Clear();
            http.Response.StatusCode = status;
            await http.Response.WriteAsJsonAsync(error, GatewayProtocol.Json);
        }
    }

    /// <summary>LAN only: refuse connections from public internet addresses even if a port is forwarded by mistake.</summary>
    public static bool IsLocalNetwork(IPAddress? address)
    {
        if (address is null)
        {
            return false;
        }

        if (address.IsIPv4MappedToIPv6)
        {
            address = address.MapToIPv4();
        }

        if (IPAddress.IsLoopback(address))
        {
            return true;
        }

        if (address.AddressFamily == AddressFamily.InterNetwork)
        {
            var b = address.GetAddressBytes();
            return b[0] == 10 || (b[0] == 172 && b[1] is >= 16 and <= 31) || (b[0] == 192 && b[1] == 168) || (b[0] == 169 && b[1] == 254);
        }

        return address.IsIPv6LinkLocal || address.IsIPv6UniqueLocal;
    }
}

/// <summary>Pushes order changes to every connected terminal of the branch. A hint only: terminals re-read the snapshot after reconnecting.</summary>
public sealed class Broadcaster(IHubContext<OrdersHub> hub, GatewayStore store)
{
    /// <summary>Phase 2.4E: every change is also announced to the waiter phones (orders, prep, catalog, staff).</summary>
    public Action<string>? Notify { get; set; }

    public OperationResult Publish(OperationResult result)
    {
        if (!result.Replayed)
        {
            Notify?.Invoke("orders");
            var group = OrdersHub.Group(store.GetIdentity()!.BranchId);
            _ = hub.Clients.Group(group).SendAsync(GatewayProtocol.OrderChangedMethod, new OrderChangedEvent(result.Position, result.Order));
            foreach (var other in result.Related ?? [])
            {
                _ = hub.Clients.Group(group).SendAsync(GatewayProtocol.OrderChangedMethod, new OrderChangedEvent(result.Position, other)); // Phase 2.4C: merge
            }
        }

        return result;
    }

    /// <summary>Phase 2.2B: a cloud catalog revision is in service; connected terminals reload the catalog.</summary>
    public void CatalogChanged(long revision)
    {
        Notify?.Invoke("catalog");
        _ = hub.Clients.Group(OrdersHub.Group(store.GetIdentity()!.BranchId)).SendAsync(GatewayProtocol.CatalogChangedMethod, new CatalogChangedEvent(revision));
    }

    /// <summary>Phase 2.4C: the floor plan changed; terminals reload it.</summary>
    public void FloorChanged(long revision)
    {
        Notify?.Invoke("orders");
        _ = hub.Clients.Group(OrdersHub.Group(store.GetIdentity()!.BranchId)).SendAsync(GatewayProtocol.FloorChangedMethod, new FloorChangedEvent(revision));
    }

    /// <summary>Phase 2.4D: preparation progressed; tills merge the station states into their cached orders.</summary>
    public void PrepChanged(IReadOnlyList<OrderPrepState> orders)
    {
        Notify?.Invoke("prep");
        _ = hub.Clients.Group(OrdersHub.Group(store.GetIdentity()!.BranchId)).SendAsync(GatewayProtocol.PrepChangedMethod, new PrepChangedEvent(orders));
    }

    /// <summary>Phase 2.4D: printers or print alerts changed; tills reload them.</summary>
    public void PrintersChanged(long revision) =>
        _ = hub.Clients.Group(OrdersHub.Group(store.GetIdentity()!.BranchId)).SendAsync(GatewayProtocol.PrintersChangedMethod, new PrintersChangedEvent(revision));

    /// <summary>Phase 2.4G: stock changed (quantities, settings, inventory); tills and phones reload it.</summary>
    public void StockChanged(long revision)
    {
        Notify?.Invoke("stock");
        _ = hub.Clients.Group(OrdersHub.Group(store.GetIdentity()!.BranchId)).SendAsync(GatewayProtocol.StockChangedMethod, new StockChangedEvent(revision));
    }

    /// <summary>Phase 2.4F: customer QR requests arrived or were decided; tills and phones reload them.</summary>
    public void QrChanged(int pending)
    {
        Notify?.Invoke("qr");
        _ = hub.Clients.Group(OrdersHub.Group(store.GetIdentity()!.BranchId)).SendAsync(GatewayProtocol.QrChangedMethod, new QrChangedEvent(pending));
    }

    /// <summary>Phase 2.2C: the branch staff changed; terminals re-check their operator (a revoked one is signed out).</summary>
    public void StaffChanged(long revision)
    {
        Notify?.Invoke("staff");
        _ = hub.Clients.Group(OrdersHub.Group(store.GetIdentity()!.BranchId)).SendAsync(GatewayProtocol.StaffChangedMethod, new StaffChangedEvent(revision));
    }
}

/// <summary>Server → terminal notifications only; terminals cannot invoke anything on the hub.</summary>
[Authorize]
public sealed class OrdersHub(ConnectedTerminals connected) : Hub
{
    public static string Group(string branchId) => $"branch:{branchId}";

    public override async Task OnConnectedAsync()
    {
        var session = GatewayApi.Session(Context.GetHttpContext()!);
        connected.Add(Context, session);
        await Groups.AddToGroupAsync(Context.ConnectionId, Group(session.BranchId));
        await base.OnConnectedAsync();
    }

    public override Task OnDisconnectedAsync(Exception? exception)
    {
        connected.Remove(Context.ConnectionId);
        return base.OnDisconnectedAsync(exception);
    }
}

public sealed class ConnectedTerminals
{
    private readonly ConcurrentDictionary<string, (HubCallerContext Context, TerminalSession Session)> _connections = new(StringComparer.Ordinal);

    public void Add(HubCallerContext context, TerminalSession session) => _connections[context.ConnectionId] = (context, session);

    public void Remove(string connectionId) => _connections.TryRemove(connectionId, out _);

    public int Count => _connections.Count;

    public IEnumerable<(HubCallerContext Context, TerminalSession Session)> All => _connections.Values;
}

/// <summary>Closes hub connections of revoked terminals or expired tokens (HTTP calls are checked per request).</summary>
public sealed class HubSessionMonitor(ConnectedTerminals connected, TerminalAuth auth, TimeProvider time, ILogger<HubSessionMonitor> logger) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromSeconds(5), time);
        while (await timer.WaitForNextTickAsync(stoppingToken))
        {
            foreach (var (context, session) in connected.All)
            {
                if (session.ExpiresAt < time.GetUtcNow() || !auth.IsActive(session.TerminalId))
                {
                    logger.LogWarning("Closing live connection of {TerminalId}: token expired or terminal revoked", session.TerminalId);
                    context.Abort();
                    connected.Remove(context.ConnectionId);
                }
            }
        }
    }
}
