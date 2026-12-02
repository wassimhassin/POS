using System.Globalization;
using System.Net;
using System.Net.Http.Json;
using System.Net.Security;
using System.Net.Sockets;
using System.Runtime.Versioning;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.Extensions.Logging;
using Pos.Core.Data;
using Pos.Core.Gateway;

namespace Pos.Core.Setup;

/// <summary>How this till was installed. <see cref="Business"/>: installed by Setup.exe for a real establishment.</summary>
public static class PosModes
{
    public const string Business = "business";
    public const string Development = "development";
}

/// <param name="Mode">business (Setup.exe) or development (developer workstation, test harness).</param>
/// <param name="LocalGatewayPort">The gateway installed on the same PC (main till).</param>
/// <param name="DefaultCloudUrl">From the installer (registry); never a credential.</param>
public sealed record SetupOptions(string Mode, int LocalGatewayPort, string? DefaultCloudUrl, string Version)
{
    public bool IsBusiness => Mode == PosModes.Business;
}

public sealed record SetupState(string Mode, bool Completed, string? Role, bool Paired, string? BranchName, string? TerminalName, string? DefaultCloudUrl, string Version);

/// <summary>The gateway on this PC: absent, waiting for activation (setup), or running for a branch (ready).</summary>
public sealed record LocalGatewayState(string State, string? Fingerprint, string? Version);

public sealed record DiscoveredGateway(string Url, string Address, string BranchName);

public sealed record PairResult(string BranchName, string TerminalName, string Role);

/// <summary>
/// Phase 2.3 (doc 21): the setup wizard's host side. Activates the gateway of this PC with a cloud activation code,
/// pairs the till (main: through the loopback, secondary: proof-verified pairing over the LAN), and records completion.
/// In business mode, sales stay blocked until the till is paired, set up and an operator is signed in (when the
/// branch has staff).
/// </summary>
[SupportedOSPlatform("windows")]
public sealed partial class SetupService(PosDatabase database, GatewayClient gateway, SetupOptions options, ILogger<SetupService> logger)
{
    public const string RoleMain = "main";
    public const string RoleSecondary = "secondary";
    private static readonly TimeSpan ProbeTimeout = TimeSpan.FromSeconds(4);

    public SetupOptions Options => options;

    public SetupState State()
    {
        var link = gateway.Snapshot().Status;
        var paired = link.State != GatewayState.NotConfigured;
        return new SetupState(options.Mode, Get("setup.completed") == "1" && paired, Get("setup.role"), paired, link.BranchName, link.TerminalName,
            options.DefaultCloudUrl, options.Version);
    }

    /// <summary>
    /// Business mode: null when selling is allowed, otherwise why not. Unpaired or unfinished tills never sell; a paired
    /// till needs a signed-in operator unless its gateway confirmed the branch has no staff (offline at start: blocked).
    /// </summary>
    /// <param name="setupStep">The command is also a step of the wizard (printer settings): allowed until setup completes.</param>
    public string? SalesBlockReason(bool setupStep = false)
    {
        if (!options.IsBusiness)
        {
            return null;
        }

        if (!State().Completed)
        {
            return setupStep ? null : "Caisse non configurée : terminez l'assistant d'installation.";
        }

        var snapshot = gateway.Snapshot();
        if (snapshot.Operator.Current is not null)
        {
            return null;
        }

        return gateway.StaffRequired switch
        {
            false => null,
            true => "Caisse verrouillée : identifiez-vous avec votre code PIN.",
            null => "Passerelle injoignable : identification du personnel impossible, la vente est bloquée.",
        };
    }

    public void Complete()
    {
        if (!gateway.Snapshot().Status.State.Equals(GatewayState.NotConfigured, StringComparison.Ordinal))
        {
            Set("setup.completed", "1");
            LogCompleted(logger, Get("setup.role") ?? "?");
            return;
        }

        throw new PosValidationException("not_paired", "Appairez la caisse avant de terminer l'installation.");
    }

    // ------------------------------------------------------------------ main till (gateway on this PC)

    public async Task<LocalGatewayState> LocalGatewayAsync(CancellationToken ct = default)
    {
        string? seen = null;
        using var http = ObservingClient(new Uri($"https://127.0.0.1:{options.LocalGatewayPort}/"), fp => seen = fp, ProbeTimeout);
        try
        {
            using var response = await http.GetAsync("v1/setup", ct).ConfigureAwait(false);
            if (response.IsSuccessStatusCode)
            {
                var state = await response.Content.ReadFromJsonAsync<SetupStateResponse>(GatewayProtocol.Json, ct).ConfigureAwait(false);
                return new LocalGatewayState("setup", seen, state?.Version);
            }

            return new LocalGatewayState("ready", seen, null); // a configured gateway does not serve the setup routes
        }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException && !ct.IsCancellationRequested)
        {
            return new LocalGatewayState("absent", null, null);
        }
    }

    /// <summary>Activates the gateway of this PC (cloud activation code), then waits for it to serve the branch.</summary>
    public async Task<SetupActivateResponse> ActivateLocalGatewayAsync(string cloudUrl, string code, string? cloudPin, CancellationToken ct = default)
    {
        var local = await LocalGatewayAsync(ct).ConfigureAwait(false);
        if (local.State != "setup" || local.Fingerprint is null)
        {
            throw local.State == "ready"
                ? new PosValidationException("already_activated", "La passerelle de ce poste est déjà activée : passez à l'enregistrement de la caisse.")
                : new PosValidationException("gateway_absent", "Service passerelle introuvable sur ce poste (PosSaaSGateway). Vérifiez qu'il est démarré.");
        }

        using var http = PinnedClient(new Uri($"https://127.0.0.1:{options.LocalGatewayPort}/"), local.Fingerprint, TimeSpan.FromSeconds(45));
        using var response = await http.PostAsJsonAsync("v1/setup/activate", new SetupActivateRequest(cloudUrl?.Trim() ?? "", code ?? "", NullIfBlank(cloudPin)),
            GatewayProtocol.Json, ct).ConfigureAwait(false);
        await EnsureSuccess(response, ct).ConfigureAwait(false);
        var activated = (await response.Content.ReadFromJsonAsync<SetupActivateResponse>(GatewayProtocol.Json, ct).ConfigureAwait(false))!;
        LogActivated(logger, activated.BranchId);

        // The gateway switches to normal service in the same process: wait until it answers as such.
        for (var i = 0; i < 40; i++)
        {
            await Task.Delay(500, ct).ConfigureAwait(false);
            if ((await LocalGatewayAsync(ct).ConfigureAwait(false)).State == "ready")
            {
                return activated;
            }
        }

        throw new PosValidationException("gateway_restart_slow", "Passerelle activée, mais elle ne répond pas encore. Patientez quelques secondes puis réessayez.");
    }

    /// <summary>Pairs this till with the gateway of this PC (first till of the branch, no code to type).</summary>
    public async Task<PairResult> RegisterMainAsync(string name, CancellationToken ct = default)
    {
        var local = await LocalGatewayAsync(ct).ConfigureAwait(false);
        if (local.State != "ready" || local.Fingerprint is null)
        {
            throw new PosValidationException("gateway_not_ready", local.State == "setup"
                ? "Activez d'abord la passerelle de ce poste avec le code d'activation."
                : "Service passerelle introuvable sur ce poste (PosSaaSGateway).");
        }

        var url = new Uri($"https://127.0.0.1:{options.LocalGatewayPort}/");
        using var http = PinnedClient(url, local.Fingerprint, TimeSpan.FromSeconds(15));
        using var response = await http.PostAsJsonAsync("v1/local/enrollments", new EnrollmentCodeRequest(name?.Trim() ?? ""), GatewayProtocol.Json, ct)
            .ConfigureAwait(false);
        await EnsureSuccess(response, ct).ConfigureAwait(false);
        var issued = (await response.Content.ReadFromJsonAsync<EnrollmentCodeResponse>(GatewayProtocol.Json, ct).ConfigureAwait(false))!;
        if (!string.Equals(issued.Fingerprint, local.Fingerprint, StringComparison.OrdinalIgnoreCase))
        {
            throw new PosValidationException("certificate_mismatch", "Certificat de la passerelle incohérent : appairage interrompu.");
        }

        var enrolled = await gateway.EnrollAsync(url.ToString(), local.Fingerprint, issued.Code, ct).ConfigureAwait(false);
        Set("setup.role", RoleMain);
        return new PairResult(enrolled.BranchName, enrolled.TerminalName, RoleMain);
    }

    // ------------------------------------------------------------------ secondary till (LAN)

    /// <summary>Asks the LAN for gateways (UDP broadcast); a reply is only a hint, verified at pairing.</summary>
    public async Task<IReadOnlyList<DiscoveredGateway>> DiscoverAsync(CancellationToken ct = default)
    {
        using var udp = new UdpClient(AddressFamily.InterNetwork) { EnableBroadcast = true };
        var probe = Encoding.ASCII.GetBytes(GatewayProtocol.DiscoveryRequest);
        await udp.SendAsync(probe, new IPEndPoint(IPAddress.Broadcast, GatewayProtocol.DiscoveryPort), ct).ConfigureAwait(false);
        await udp.SendAsync(probe, new IPEndPoint(IPAddress.Loopback, GatewayProtocol.DiscoveryPort), ct).ConfigureAwait(false);
        var found = new Dictionary<string, DiscoveredGateway>(StringComparer.Ordinal);
        using var window = CancellationTokenSource.CreateLinkedTokenSource(ct);
        window.CancelAfter(TimeSpan.FromMilliseconds(1500));
        while (found.Count < 16)
        {
            UdpReceiveResult received;
            try
            {
                received = await udp.ReceiveAsync(window.Token).ConfigureAwait(false);
            }
            catch (OperationCanceledException) when (!ct.IsCancellationRequested)
            {
                break;
            }

            try
            {
                var reply = JsonSerializer.Deserialize<DiscoveryReply>(received.Buffer, GatewayProtocol.Json);
                if (reply is { V: 1, Port: > 0 and < 65536 } && reply.BranchName.Length is > 0 and <= 80)
                {
                    var address = received.RemoteEndPoint.Address.ToString();
                    var url = $"https://{address}:{reply.Port.ToString(CultureInfo.InvariantCulture)}/";
                    found[url] = new DiscoveredGateway(url, address, reply.BranchName);
                }
            }
            catch (JsonException)
            {
                // not one of ours
            }
        }

        LogDiscovered(logger, found.Count);
        return [.. found.Values];
    }

    /// <summary>
    /// Pairs this till with a gateway on the LAN using the one-time pairing code issued by the main till. Before the code
    /// leaves this PC, the gateway must prove it knows it for the certificate seen here (doc 21 §3): no fingerprint to
    /// type, and an impostor on the network learns nothing.
    /// </summary>
    public async Task<PairResult> PairSecondaryAsync(string gatewayUrl, string code, CancellationToken ct = default)
    {
        var url = GatewayClient.ParseGatewayUrl(gatewayUrl);
        var normalized = GatewayProtocol.NormalizeCode(code ?? "");
        if (normalized.Length != 20)
        {
            throw new PosValidationException("invalid_code", "Code d'appairage invalide : 20 caractères attendus.");
        }

        string? seen = null;
        var nonce = Base64Url(RandomNumberGenerator.GetBytes(32));
        EnrollProofResponse proof;
        using (var http = ObservingClient(url, fp => seen = fp, TimeSpan.FromSeconds(10)))
        {
            try
            {
                using var response = await http.PostAsJsonAsync("v1/enroll/proof", new EnrollProofRequest(nonce), GatewayProtocol.Json, ct).ConfigureAwait(false);
                await EnsureSuccess(response, ct).ConfigureAwait(false);
                proof = (await response.Content.ReadFromJsonAsync<EnrollProofResponse>(GatewayProtocol.Json, ct).ConfigureAwait(false))!;
            }
            catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException && !ct.IsCancellationRequested)
            {
                throw new PosValidationException("gateway_unavailable", $"Passerelle injoignable à {url} : vérifiez l'adresse et le réseau.");
            }
        }

        var expected = Convert.FromHexString(GatewayProtocol.EnrollProof(GatewayProtocol.CodeHash(normalized), seen!, nonce));
        var verified = proof.Proofs.Any(p => p.Length == 64 && p.All(Uri.IsHexDigit)
            && CryptographicOperations.FixedTimeEquals(Convert.FromHexString(p), expected));
        if (!verified)
        {
            LogProofFailed(logger, url.Host);
            throw new PosValidationException("gateway_unverified",
                "Cette passerelle ne connaît pas ce code : code expiré ou erroné, ou appareil qui n'est pas votre passerelle. Générez un nouveau code sur la caisse principale.");
        }

        var enrolled = await gateway.EnrollAsync(url.ToString(), seen!, normalized, ct).ConfigureAwait(false);
        Set("setup.role", RoleSecondary);
        return new PairResult(enrolled.BranchName, enrolled.TerminalName, RoleSecondary);
    }

    // ------------------------------------------------------------------ helpers

    private static string? NullIfBlank(string? value) => string.IsNullOrWhiteSpace(value) ? null : value.Trim();

    private static string Base64Url(byte[] bytes) => Convert.ToBase64String(bytes).TrimEnd('=').Replace('+', '-').Replace('/', '_');

    /// <summary>Accepts the certificate presented and reports its SHA-256 (verified afterwards: proof or loopback).</summary>
    private static HttpClient ObservingClient(Uri baseUri, Action<string> seen, TimeSpan timeout) => new(new SocketsHttpHandler
    {
        ConnectTimeout = TimeSpan.FromSeconds(3),
        SslOptions = new SslClientAuthenticationOptions
        {
            RemoteCertificateValidationCallback = (_, certificate, _, _) =>
            {
                if (certificate is null)
                {
                    return false;
                }

                seen(Convert.ToHexString(SHA256.HashData(certificate.GetRawCertData())));
                return true;
            },
        },
    })
    {
        BaseAddress = baseUri,
        Timeout = timeout,
    };

    private static HttpClient PinnedClient(Uri baseUri, string fingerprint, TimeSpan timeout) => new(new SocketsHttpHandler
    {
        ConnectTimeout = TimeSpan.FromSeconds(3),
        SslOptions = new SslClientAuthenticationOptions
        {
            RemoteCertificateValidationCallback = (_, certificate, _, _) => certificate is not null
                && CryptographicOperations.FixedTimeEquals(SHA256.HashData(certificate.GetRawCertData()), Convert.FromHexString(fingerprint)),
        },
    })
    {
        BaseAddress = baseUri,
        Timeout = timeout,
    };

    private static async Task EnsureSuccess(HttpResponseMessage response, CancellationToken ct)
    {
        if (response.IsSuccessStatusCode)
        {
            return;
        }

        GatewayError? error = null;
        try
        {
            error = await response.Content.ReadFromJsonAsync<GatewayError>(GatewayProtocol.Json, ct).ConfigureAwait(false);
        }
        catch (JsonException)
        {
            // unreadable
        }

        throw new PosValidationException(error?.Code ?? "gateway_error", error?.Message ?? $"Erreur passerelle ({(int)response.StatusCode}).");
    }

    private string? Get(string key)
    {
        using var connection = database.OpenConnection();
        using var query = connection.CreateCommand();
        query.CommandText = "SELECT value FROM app_settings WHERE key = $key;";
        query.Parameters.AddWithValue("$key", key);
        return query.ExecuteScalar() as string;
    }

    private void Set(string key, string value)
    {
        using var connection = database.OpenConnection();
        using var upsert = connection.CreateCommand();
        upsert.CommandText = """
            INSERT INTO app_settings (key, value, updated_at) VALUES ($key, $value, $now)
            ON CONFLICT (key) DO UPDATE SET value = $value, updated_at = $now;
            """;
        upsert.Parameters.AddWithValue("$key", key);
        upsert.Parameters.AddWithValue("$value", value);
        upsert.Parameters.AddWithValue("$now", DateTimeOffset.UtcNow.ToString("O", CultureInfo.InvariantCulture));
        upsert.ExecuteNonQuery();
    }

    [LoggerMessage(Level = LogLevel.Information, Message = "Setup: gateway of this PC activated for branch {BranchId}")]
    private static partial void LogActivated(ILogger logger, string branchId);

    [LoggerMessage(Level = LogLevel.Warning, Message = "Setup: gateway {Host} did not prove knowledge of the pairing code")]
    private static partial void LogProofFailed(ILogger logger, string host);

    [LoggerMessage(Level = LogLevel.Information, Message = "Setup: LAN discovery found {Count} gateway(s)")]
    private static partial void LogDiscovered(ILogger logger, int count);

    [LoggerMessage(Level = LogLevel.Information, Message = "Setup completed (role {Role})")]
    private static partial void LogCompleted(ILogger logger, string role);
}
