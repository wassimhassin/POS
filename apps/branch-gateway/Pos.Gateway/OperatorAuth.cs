using System.Security.Cryptography;
using Pos.Core.Gateway;
using Pos.Sync;

namespace Pos.Gateway;

/// <summary>Who performed an operation: a branch staff member (id + name at the time).</summary>
public sealed record OperatorRef(string Id, string Name)
{
    public SyncOperator ToSync() => new(Id, Name);
}

/// <summary>
/// Phase 2.2C (doc 20): staff PIN authentication at the gateway — offline, separate from cloud accounts and from terminal
/// authentication (a terminal proves the DEVICE; the PIN identifies the PERSON using it).
/// <list type="bullet">
/// <item>PINs are checked against the keyed verifiers of the cloud snapshot; never stored, logged or returned.</item>
/// <item>Guessing guard (persisted): 5 failures on a till lock it 30 s, doubling to 15 min; 15 failures in 15 min across the
/// branch lock PIN entry on every till for 5 min.</item>
/// <item>Operator sessions: one per till (signing in replaces the previous one), 12 h, in memory. The member's current
/// permissions are read at every request, so a deactivation or permission change applies at once.</item>
/// <item>Approvals: a member holding a permission authorizes ONE action on ONE order from ONE till, within 2 minutes.</item>
/// </list>
/// Staff is required only once the branch has at least one member (a branch without staff keeps working as before).
/// </summary>
public sealed partial class OperatorAuth(GatewayStore store, TimeProvider time, ILogger<OperatorAuth> logger)
{
    public static readonly TimeSpan SessionLifetime = TimeSpan.FromHours(12);
    public static readonly TimeSpan ApprovalLifetime = TimeSpan.FromMinutes(2);
    public const int TillFailures = 5;
    public static readonly TimeSpan TillFirstLock = TimeSpan.FromSeconds(30);
    public static readonly TimeSpan TillMaxLock = TimeSpan.FromMinutes(15);
    public const int BranchFailures = 15;
    public static readonly TimeSpan BranchWindow = TimeSpan.FromMinutes(15);
    public static readonly TimeSpan BranchLock = TimeSpan.FromMinutes(5);
    private const string BranchScope = "branch";

    /// <summary>
    /// Sensitive actions a manager can authorize for someone else. Phase 2.4B: <c>reports</c> (the design's cash manager)
    /// authorizes a cash withdrawal or a session closing; the approval's "order id" is then the cash session id.
    /// </summary>
    public static readonly IReadOnlyList<string> ApprovableActions =
        [StaffPermissions.OrdersCancel, StaffPermissions.Discount, StaffPermissions.Refunds, StaffPermissions.Reports, StaffPermissions.StockAdjust];

    private sealed record Session(string TerminalId, string StaffId, DateTimeOffset ExpiresAt);

    private sealed record Approval(string TerminalId, string Action, string? OrderId, string StaffId, DateTimeOffset ExpiresAt);

    // _gate guards sessions, the directory and the PIN guard, and may be held during SQLite I/O. _approvalLock guards
    // approvals only and is never held during I/O: ConsumeApproval runs inside an order write transaction, so it must
    // never wait for a holder of _gate that is itself waiting for that transaction's SQLite lock.
    private readonly Lock _gate = new();
    private readonly Lock _approvalLock = new();
    private readonly Dictionary<string, Session> _sessions = new(StringComparer.Ordinal);
    private readonly Dictionary<string, Approval> _approvals = new(StringComparer.Ordinal);
    private StaffDirectory? _directory;
    private volatile Dictionary<string, StaffMemberEntry> _byId = new(StringComparer.Ordinal);
    private Dictionary<string, StaffMemberEntry> _byVerifier = new(StringComparer.Ordinal);

    /// <summary>Raised after a reload (cloud snapshot applied): terminals re-check their operator.</summary>
    public Action<long>? StaffChanged { get; set; }

    public bool Required
    {
        get
        {
            lock (_gate)
            {
                return Directory().Members.Count > 0;
            }
        }
    }

    public StaffStatusInfo Status()
    {
        lock (_gate)
        {
            var d = Directory();
            return new StaffStatusInfo(d.Members.Count > 0, StaffPins.Length, d.Revision ?? 0);
        }
    }

    /// <summary>Re-reads the staff in force; sessions and approvals of members no longer listed are revoked.</summary>
    public void Reload()
    {
        long revision;
        lock (_gate)
        {
            _directory = null;
            var d = Directory();
            revision = d.Revision ?? 0;
            foreach (var (token, session) in _sessions.Where(s => !_byId.ContainsKey(s.Value.StaffId)).ToList())
            {
                _sessions.Remove(token);
                store.AddStaffAudit("session_revoked", session.TerminalId, session.StaffId, "membre retiré ou désactivé");
                LogRevoked(logger, session.StaffId, session.TerminalId);
            }

            lock (_approvalLock)
            {
                foreach (var token in _approvals.Where(a => !_byId.ContainsKey(a.Value.StaffId)).Select(a => a.Key).ToList())
                {
                    _approvals.Remove(token);
                }
            }
        }

        StaffChanged?.Invoke(revision);
    }

    public OperatorLoginResponse Login(TerminalSession terminal, OperatorLoginRequest request)
    {
        ArgumentNullException.ThrowIfNull(terminal);
        ArgumentNullException.ThrowIfNull(request);
        lock (_gate)
        {
            var member = VerifyPin(terminal, request.Pin, "connexion");
            foreach (var old in _sessions.Where(s => s.Value.TerminalId == terminal.TerminalId).Select(s => s.Key).ToList())
            {
                _sessions.Remove(old); // one operator per till: signing in switches the operator
            }

            var token = NewToken();
            var expires = time.GetUtcNow() + SessionLifetime;
            _sessions[token] = new Session(terminal.TerminalId, member.Id, expires);
            store.AddStaffAudit("login", terminal.TerminalId, member.Id, null);
            LogSignedIn(logger, member.Id, terminal.TerminalId);
            return new OperatorLoginResponse(token, expires, Info(member));
        }
    }

    public void Logout(HttpContext http, TerminalSession terminal, OperatorLogoutRequest request)
    {
        ArgumentNullException.ThrowIfNull(http);
        ArgumentNullException.ThrowIfNull(terminal);
        ArgumentNullException.ThrowIfNull(request);
        var reason = request.Reason is "lock" or "logout" ? request.Reason : "logout";
        lock (_gate)
        {
            var token = http.Request.Headers[GatewayProtocol.OperatorHeader].ToString();
            if (token.Length > 0 && _sessions.TryGetValue(token, out var session) && session.TerminalId == terminal.TerminalId)
            {
                _sessions.Remove(token);
                store.AddStaffAudit(reason, terminal.TerminalId, session.StaffId, null);
            }
        }
    }

    /// <summary>The operator signed in on this till (null when none, expired or no longer staff).</summary>
    public OperatorInfo? Current(HttpContext http, TerminalSession terminal)
    {
        lock (_gate)
        {
            return CurrentMember(http, terminal) is { } m ? Info(m) : null;
        }
    }

    /// <summary>
    /// The operator performing a request that needs <paramref name="permission"/>. Null when the branch has no staff
    /// (attribution falls back to the terminal); otherwise a signed-in operator holding the permission is required.
    /// </summary>
    public OperatorRef? RequireOperator(HttpContext http, TerminalSession terminal, string permission)
    {
        lock (_gate)
        {
            if (Directory().Members.Count == 0)
            {
                return null;
            }

            var member = CurrentMember(http, terminal)
                ?? throw new GatewayException(403, "operator_required", "Caisse verrouillée : identifiez-vous avec votre code PIN.");
            return member.Permissions.Contains(permission, StringComparer.Ordinal)
                ? new OperatorRef(member.Id, member.Name)
                : throw new GatewayException(403, "operator_forbidden", $"{member.Name} n'a pas l'autorisation nécessaire pour cette action.");
        }
    }

    public ApprovalResponse Authorize(HttpContext http, TerminalSession terminal, ApprovalRequest request)
    {
        ArgumentNullException.ThrowIfNull(terminal);
        ArgumentNullException.ThrowIfNull(request);
        if (!ApprovableActions.Contains(request.Action, StringComparer.Ordinal) || request.OrderId is not null && !GatewayProtocol.IsId(request.OrderId))
        {
            throw new GatewayException(400, "invalid_approval", "Demande d'autorisation invalide.");
        }

        lock (_gate)
        {
            if (Directory().Members.Count > 0 && CurrentMember(http, terminal) is null)
            {
                throw new GatewayException(403, "operator_required", "Caisse verrouillée : identifiez-vous avec votre code PIN.");
            }

            var approver = VerifyPin(terminal, request.Pin, "autorisation");
            if (!approver.Permissions.Contains(request.Action, StringComparer.Ordinal))
            {
                store.AddStaffAudit("approval_refused", terminal.TerminalId, approver.Id, request.Action);
                throw new GatewayException(403, "approval_forbidden", $"{approver.Name} n'a pas le droit d'autoriser cette action. Un responsable doit saisir son code.");
            }

            var token = NewToken();
            var expires = time.GetUtcNow() + ApprovalLifetime;
            lock (_approvalLock)
            {
                foreach (var expired in _approvals.Where(a => a.Value.ExpiresAt <= time.GetUtcNow()).Select(a => a.Key).ToList())
                {
                    _approvals.Remove(expired);
                }

                _approvals[token] = new Approval(terminal.TerminalId, request.Action, request.OrderId, approver.Id, expires);
            }

            store.AddStaffAudit("approval_granted", terminal.TerminalId, approver.Id, $"{request.Action} {request.OrderId}".TrimEnd());
            return new ApprovalResponse(token, approver.Name, expires);
        }
    }

    /// <summary>Consumes an approval (single use): it must match the till, the action and the order, be unexpired, and its
    /// approver must still be staff holding the permission. Called inside the order transaction, so it writes nothing to the
    /// database (the caller records the use after commit with <see cref="RecordApprovalUsed"/>).</summary>
    public OperatorRef ConsumeApproval(string? token, string terminalId, string action, string? orderId)
    {
        lock (_approvalLock)
        {
            if (string.IsNullOrEmpty(token) || !_approvals.Remove(token, out var approval)
                || approval.TerminalId != terminalId || approval.Action != action || approval.OrderId is not null && approval.OrderId != orderId
                || approval.ExpiresAt <= time.GetUtcNow()
                || !_byId.TryGetValue(approval.StaffId, out var approver) || !approver.Permissions.Contains(action, StringComparer.Ordinal))
            {
                throw new GatewayException(403, "approval_invalid", "Autorisation absente, expirée ou déjà utilisée : un responsable doit saisir son code.");
            }

            return new OperatorRef(approver.Id, approver.Name);
        }
    }

    public void RecordApprovalUsed(string terminalId, OperatorRef approver, string action, string? orderId)
    {
        ArgumentNullException.ThrowIfNull(approver);
        store.AddStaffAudit("approval_used", terminalId, approver.Id, $"{action} {orderId}".TrimEnd());
    }

    // --- internals (called under _gate) ---

    private StaffDirectory Directory()
    {
        if (_directory is null)
        {
            _directory = store.LoadStaff();
            _byId = _directory.Members.ToDictionary(m => m.Id, StringComparer.Ordinal);
            _byVerifier = _directory.Members.Where(m => m.PinVerifier is not null).ToDictionary(m => m.PinVerifier!, StringComparer.Ordinal);
        }

        return _directory;
    }

    private StaffMemberEntry? CurrentMember(HttpContext http, TerminalSession terminal)
    {
        var token = http.Request.Headers[GatewayProtocol.OperatorHeader].ToString();
        if (token.Length == 0 || !_sessions.TryGetValue(token, out var session))
        {
            return null;
        }

        Directory();
        if (session.TerminalId != terminal.TerminalId)
        {
            return null; // a token is bound to the till it was issued on
        }

        if (session.ExpiresAt <= time.GetUtcNow() || !_byId.TryGetValue(session.StaffId, out var member))
        {
            _sessions.Remove(token);
            return null;
        }

        return member;
    }

    private StaffMemberEntry VerifyPin(TerminalSession terminal, string? pin, string purpose)
    {
        var directory = Directory();
        if (directory.Members.Count == 0 || directory.PinKey is null)
        {
            throw new GatewayException(409, "staff_not_configured", "Aucun membre du personnel n'est configuré pour cette succursale.");
        }

        var now = time.GetUtcNow();
        var tillScope = $"terminal:{terminal.TerminalId}";
        var till = store.GetPinGuard(tillScope);
        var branch = store.GetPinGuard(BranchScope);
        var lockedUntil = new[] { till?.LockedUntil, branch?.LockedUntil }.Where(l => l > now).Max();
        if (lockedUntil is { } until)
        {
            throw Locked(until - now);
        }

        if (StaffPins.IsWellFormed(pin) && _byVerifier.TryGetValue(StaffPins.Verifier(directory.PinKey, directory.BusinessId!, pin!), out var member))
        {
            if (till is { Failures: > 0 } || till is { Lockouts: > 0 })
            {
                store.SavePinGuard(tillScope, new PinGuardState(0, now, null, 0));
            }

            return member;
        }

        // Failure: count it on the till and across the branch.
        var t = till ?? new PinGuardState(0, now, null, 0);
        t = t with { Failures = t.Failures + 1, LockedUntil = null };
        TimeSpan? tillLock = null;
        if (t.Failures >= TillFailures)
        {
            var lockouts = t.Lockouts + 1;
            tillLock = TimeSpan.FromTicks(Math.Min(TillMaxLock.Ticks, TillFirstLock.Ticks << Math.Min(lockouts - 1, 10)));
            t = new PinGuardState(0, now, now + tillLock, lockouts);
            store.AddStaffAudit("pin_lockout", terminal.TerminalId, null, $"caisse verrouillée {tillLock.Value.TotalSeconds:0} s");
            LogTillLocked(logger, terminal.TerminalId, (int)tillLock.Value.TotalSeconds);
        }

        store.SavePinGuard(tillScope, t);

        var b = branch is null || now - branch.WindowStart > BranchWindow ? new PinGuardState(0, now, null, 0) : branch with { LockedUntil = null };
        b = b with { Failures = b.Failures + 1 };
        TimeSpan? branchLock = null;
        if (b.Failures >= BranchFailures)
        {
            branchLock = BranchLock;
            b = new PinGuardState(0, now, now + BranchLock, b.Lockouts + 1);
            store.AddStaffAudit("pin_lockout", null, null, "toutes les caisses de la succursale verrouillées 300 s");
            LogBranchLocked(logger);
        }

        store.SavePinGuard(BranchScope, b);
        store.AddStaffAudit("pin_failed", terminal.TerminalId, null, purpose);

        if (tillLock is not null || branchLock is not null)
        {
            throw Locked(new[] { tillLock ?? TimeSpan.Zero, branchLock ?? TimeSpan.Zero }.Max());
        }

        var remaining = TillFailures - t.Failures;
        throw new GatewayException(403, "pin_invalid",
            remaining == 1 ? "Code incorrect. Dernier essai avant verrouillage temporaire." : "Code incorrect.");
    }

    private static GatewayException Locked(TimeSpan wait)
    {
        var seconds = Math.Max(1, (int)Math.Ceiling(wait.TotalSeconds));
        return new GatewayException(423, "pin_locked", seconds >= 60
            ? $"Trop d'essais : saisie du code bloquée pendant {(seconds + 59) / 60} min."
            : $"Trop d'essais : saisie du code bloquée pendant {seconds} s.");
    }

    private static OperatorInfo Info(StaffMemberEntry m) => new(m.Id, m.Name, m.Role, m.Permissions);

    private static string NewToken() => Convert.ToBase64String(RandomNumberGenerator.GetBytes(32)).TrimEnd('=').Replace('+', '-').Replace('/', '_');

    [LoggerMessage(Level = LogLevel.Information, Message = "Operator {StaffId} signed in on {TerminalId}")]
    private static partial void LogSignedIn(ILogger logger, string staffId, string terminalId);

    [LoggerMessage(Level = LogLevel.Warning, Message = "PIN entry locked on {TerminalId} for {Seconds} s after repeated failures")]
    private static partial void LogTillLocked(ILogger logger, string terminalId, int seconds);

    [LoggerMessage(Level = LogLevel.Warning, Message = "PIN entry locked on every till of the branch after repeated failures")]
    private static partial void LogBranchLocked(ILogger logger);

    [LoggerMessage(Level = LogLevel.Warning, Message = "Operator session of {StaffId} on {TerminalId} revoked: no longer branch staff")]
    private static partial void LogRevoked(ILogger logger, string staffId, string terminalId);
}
