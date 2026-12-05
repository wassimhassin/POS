using System.Net;
using System.Net.Sockets;
using System.Reflection;
using System.Runtime.Versioning;
using System.ServiceProcess;
using System.Text;
using System.Text.Json;
using System.Threading.RateLimiting;
using Microsoft.AspNetCore.Server.Kestrel.Core;
using Microsoft.Extensions.Hosting.WindowsServices;
using Pos.Core.Gateway;
using Pos.Sync;

namespace Pos.Gateway;

/// <summary>
/// Phase 2.3: how <c>run</c> hosts the gateway, as a console process or as the Windows service installed by Setup.exe.
/// An unconfigured gateway (no branch identity: a fresh installation) runs in SETUP MODE: HTTPS on the loopback
/// interface only, where the setup wizard of the till on the same PC activates it with a one-time activation code
/// from the cloud. Once activated it switches to normal service in the same process (no service restart).
/// </summary>
internal static class GatewayHosting
{
    public const string ServiceName = "PosSaaSGateway";

    public static bool IsService => OperatingSystem.IsWindows() && WindowsServiceHelpers.IsWindowsService();

    /// <summary>
    /// Installed service: the data folder (ProgramData, readable by local users by default) is restricted to SYSTEM,
    /// Administrators and the service's own account, without inheritance. The installer grants the service full control
    /// of that folder, which lets it set this ACL on first start.
    /// </summary>
    [SupportedOSPlatform("windows")]
    public static void HardenDataDirectory(string dataDir, ILogger log)
    {
        var directory = new DirectoryInfo(dataDir);
        var security = directory.GetAccessControl();
        if (security.AreAccessRulesProtected)
        {
            return;
        }

        var self = System.Security.Principal.WindowsIdentity.GetCurrent().User!;
        var restricted = new System.Security.AccessControl.DirectorySecurity();
        restricted.SetAccessRuleProtection(isProtected: true, preserveInheritance: false);
        foreach (var sid in new[]
        {
            new System.Security.Principal.SecurityIdentifier(System.Security.Principal.WellKnownSidType.LocalSystemSid, null),
            new System.Security.Principal.SecurityIdentifier(System.Security.Principal.WellKnownSidType.BuiltinAdministratorsSid, null),
            self,
        })
        {
            restricted.AddAccessRule(new System.Security.AccessControl.FileSystemAccessRule(sid, System.Security.AccessControl.FileSystemRights.FullControl,
                System.Security.AccessControl.InheritanceFlags.ContainerInherit | System.Security.AccessControl.InheritanceFlags.ObjectInherit,
                System.Security.AccessControl.PropagationFlags.None, System.Security.AccessControl.AccessControlType.Allow));
        }

        directory.SetAccessControl(restricted);
        log.LogInformation("Data folder restricted to SYSTEM, Administrators and the service account");
    }

    public static int Run(Func<CancellationToken, Task<int>> body)
    {
        if (IsService)
        {
            using var service = new GatewayWindowsService(body);
            ServiceBase.Run(service);
            return service.ExitCode;
        }

        using var stop = new CancellationTokenSource();
        ConsoleCancelEventHandler cancel = (_, e) =>
        {
            e.Cancel = true;
            stop.Cancel();
        };
        Console.CancelKeyPress += cancel;
        try
        {
            return body(stop.Token).GetAwaiter().GetResult();
        }
        finally
        {
            Console.CancelKeyPress -= cancel;
        }
    }

    /// <summary>Setup mode until activated, then normal service; returns when stopped.</summary>
    public static async Task<int> LoopAsync(GatewayStore store, Func<CancellationToken, Task<int>> serve, Func<CancellationToken, Task<bool>> setup, CancellationToken ct)
    {
        while (store.GetIdentity() is null)
        {
            if (!await setup(ct) || ct.IsCancellationRequested)
            {
                return 0;
            }
        }

        return await serve(ct);
    }
}

/// <summary>
/// The service wrapper. Stopping the service cancels the gateway. A gateway that ends by itself (fatal error) terminates
/// the process without reporting a stop, which the service control manager treats as a failure: the recovery actions
/// configured by the installer (restart after 5 s, 10 s, 60 s) apply.
/// </summary>
[SupportedOSPlatform("windows")]
internal sealed class GatewayWindowsService : ServiceBase
{
    private readonly Func<CancellationToken, Task<int>> _body;
    private readonly CancellationTokenSource _stop = new();
    private Task<int>? _run;

    public GatewayWindowsService(Func<CancellationToken, Task<int>> body)
    {
        _body = body;
        ServiceName = GatewayHosting.ServiceName;
        CanStop = true;
        CanShutdown = true;
    }

    protected override void OnStart(string[] args)
    {
        _run = Task.Run(() => _body(_stop.Token));
        _run.ContinueWith(t =>
        {
            if (_stop.IsCancellationRequested)
            {
                return;
            }

            ExitCode = t.IsCompletedSuccessfully && t.Result != 0 ? t.Result : 1;
            Environment.Exit(ExitCode);
        }, TaskScheduler.Default);
    }

    protected override void OnStop() => StopGateway();

    protected override void OnShutdown() => StopGateway();

    private void StopGateway()
    {
        _stop.Cancel();
        try
        {
            _run?.Wait(TimeSpan.FromSeconds(25));
        }
        catch (AggregateException)
        {
            // the gateway logged its own failure
        }
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing)
        {
            _stop.Dispose();
        }

        base.Dispose(disposing);
    }
}

/// <summary>Setup mode: loopback-only HTTPS with two endpoints (state, activate).</summary>
internal static partial class GatewaySetup
{
    public const string SetupRateLimit = "setup";

    public static string Version =>
        Assembly.GetExecutingAssembly().GetCustomAttribute<AssemblyInformationalVersionAttribute>()?.InformationalVersion.Split('+')[0] ?? "?";

    /// <summary>Returns true once the gateway is activated (it then has its identity), false when stopped before.</summary>
    public static async Task<bool> RunAsync(GatewayStore store, Cli options, string dataDir, ILoggerFactory loggerFactory, ILogger log, CancellationToken ct)
    {
        var listen = Cli.ParseListen(options.One("listen") ?? $"https://0.0.0.0:{GatewayProtocol.DefaultPort}");
        using var certificate = GatewayCertificate.LoadOrCreate(dataDir, options.All("host"), log);
        File.WriteAllText(Path.Combine(dataDir, Cli.FingerprintFile), certificate.Fingerprint);

        var builder = WebApplication.CreateBuilder(new WebApplicationOptions { Args = [], ContentRootPath = AppContext.BaseDirectory });
        builder.Configuration.Sources.Clear();
        builder.Logging.ClearProviders();
        builder.Services.AddSingleton(loggerFactory);
        builder.WebHost.ConfigureKestrel(k =>
        {
            k.AddServerHeader = false;
            k.Limits.MaxRequestBodySize = 4 * 1024;
            // Loopback ONLY: nothing on the network can reach an unconfigured gateway.
            k.Listen(IPAddress.Loopback, listen.Port, o =>
            {
                o.Protocols = HttpProtocols.Http1;
                o.UseHttps(certificate.Certificate);
            });
        });
        builder.Services.ConfigureHttpJsonOptions(o =>
        {
            o.SerializerOptions.UnmappedMemberHandling = GatewayProtocol.Json.UnmappedMemberHandling;
            o.SerializerOptions.RespectNullableAnnotations = true;
        });
        builder.Services.AddRateLimiter(o =>
        {
            o.RejectionStatusCode = 429;
            o.AddPolicy(SetupRateLimit, _ => RateLimitPartition.GetFixedWindowLimiter("setup", _ => new FixedWindowRateLimiterOptions { PermitLimit = 10, Window = TimeSpan.FromMinutes(1) }));
        });

        var app = builder.Build();
        var activated = false;
        using var single = new SemaphoreSlim(1, 1);
        app.Use(async (http, next) =>
        {
            if (http.Connection.RemoteIpAddress is not { } remote || !IPAddress.IsLoopback(remote))
            {
                http.Abort();
                return;
            }

            await next();
        });
        app.Use(GatewayApi.HandleErrors);
        app.UseRateLimiter();

        app.MapGet("/v1/setup", () => new SetupStateResponse("unconfigured", certificate.Fingerprint, Version));
        app.MapPost("/v1/setup/activate", async (SetupActivateRequest request, HttpContext http) =>
        {
            if (!await single.WaitAsync(0, http.RequestAborted))
            {
                throw new GatewayException(409, "activation_in_progress", "Une activation est déjà en cours.");
            }

            try
            {
                if (store.GetIdentity() is not null)
                {
                    throw new GatewayException(409, "already_activated", "Cette passerelle est déjà activée.");
                }

                try
                {
                    store.RequestCloudLink(request.CloudUrl, request.Code, request.CloudPin);
                }
                catch (Pos.Core.PosValidationException ex)
                {
                    throw new GatewayException(400, ex.Code, ex.Message);
                }

                using var cloud = new CloudClient(store, TimeSpan.FromSeconds(30));
                RegisterGatewayResponse registration;
                try
                {
                    registration = await cloud.RegisterAsync(store.GetCloudLink()!, http.RequestAborted);
                }
                catch (SyncFailureException ex) when (ex.RefusalCode is not null)
                {
                    throw new GatewayException(422, ex.RefusalCode, RefusalMessage(ex.RefusalCode));
                }
                catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException && !http.RequestAborted.IsCancellationRequested)
                {
                    LogCloudUnreachable(log, ex.GetType().Name);
                    throw new GatewayException(502, "cloud_unreachable",
                        "Le cloud est injoignable depuis ce poste. Vérifiez la connexion Internet (et l'adresse du cloud), puis réessayez.");
                }

                store.EnableCatalogAutoAdopt();
                activated = true;
                LogActivated(log, registration.BranchId, registration.BranchName);
                // Switch to normal service once this reply is sent.
                http.Response.OnCompleted(() =>
                {
                    app.Lifetime.StopApplication();
                    return Task.CompletedTask;
                });
                return new SetupActivateResponse(registration.OrganizationName, registration.BusinessName, registration.BranchId, registration.BranchName, certificate.Fingerprint);
            }
            finally
            {
                single.Release();
            }
        }).RequireRateLimiting(SetupRateLimit);

        app.Lifetime.ApplicationStarted.Register(() => LogSetupMode(log, listen.Port, certificate.Fingerprint));
        await app.StartAsync(ct);
        await app.WaitForShutdownAsync(ct);
        await app.DisposeAsync();
        return activated && !ct.IsCancellationRequested;
    }

    internal static string RefusalMessage(string code) => code switch
    {
        "invalid_code" or "invalid_request" => "Code d'activation invalide, expiré ou déjà utilisé. Générez-en un nouveau dans le tableau de bord (Établissements).",
        CloudErrorCodes.GatewayAlreadyActive => "Cet établissement a déjà une caisse principale active. Pour la remplacer, générez un code de remplacement dans le tableau de bord.",
        "branch_archived" => "Cet établissement est archivé : restaurez-le dans le tableau de bord avant d'installer une caisse.",
        "key_already_registered" => "Cette passerelle est déjà enregistrée. Contactez le support.",
        "subscription_expired" => "Abonnement expiré : l’abonnement associé a pris fin. Renouvelez-le depuis votre espace client (Abonnement), puis réessayez avec le même code.",
        "subscription_suspended" => "Abonnement suspendu : contactez votre conseiller pour le réactiver, puis réessayez avec le même code.",
        _ => $"Activation refusée par le cloud ({code}).",
    };

    [LoggerMessage(Level = LogLevel.Warning, Message = "Gateway not configured: SETUP MODE on https://127.0.0.1:{Port} (loopback only); certificate SHA-256 {Fingerprint}")]
    private static partial void LogSetupMode(ILogger logger, int port, string fingerprint);

    [LoggerMessage(Level = LogLevel.Information, Message = "Gateway activated for branch {BranchId} {BranchName}: switching to normal service")]
    private static partial void LogActivated(ILogger logger, string branchId, string branchName);

    [LoggerMessage(Level = LogLevel.Warning, Message = "Activation: cloud unreachable ({ErrorType})")]
    private static partial void LogCloudUnreachable(ILogger logger, string errorType);
}

/// <summary>
/// Answers LAN discovery probes from tills being installed (UDP, port <see cref="GatewayProtocol.DiscoveryPort"/>): the
/// branch name and HTTPS port. Nothing secret: a till still verifies the gateway with its pairing code (proof) before
/// trusting it. Local-network senders only; replies are rate-limited.
/// </summary>
internal sealed partial class DiscoveryResponder(GatewayStore store, int httpsPort, ILogger<DiscoveryResponder> logger) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        UdpClient udp;
        try
        {
            udp = new UdpClient(new IPEndPoint(IPAddress.Any, GatewayProtocol.DiscoveryPort));
        }
        catch (SocketException ex)
        {
            LogUnavailable(logger, GatewayProtocol.DiscoveryPort, ex.SocketErrorCode.ToString());
            return;
        }

        using (udp)
        {
            var window = DateTime.UtcNow;
            var replies = 0;
            while (!stoppingToken.IsCancellationRequested)
            {
                UdpReceiveResult received;
                try
                {
                    received = await udp.ReceiveAsync(stoppingToken);
                }
                catch (OperationCanceledException)
                {
                    return;
                }
                catch (SocketException)
                {
                    continue;
                }

                if (!GatewayApi.IsLocalNetwork(received.RemoteEndPoint.Address)
                    || Encoding.ASCII.GetString(received.Buffer) != GatewayProtocol.DiscoveryRequest)
                {
                    continue;
                }

                if (DateTime.UtcNow - window > TimeSpan.FromSeconds(10))
                {
                    window = DateTime.UtcNow;
                    replies = 0;
                }

                if (++replies > 20 || store.GetIdentity() is not { } identity)
                {
                    continue;
                }

                var reply = JsonSerializer.SerializeToUtf8Bytes(new DiscoveryReply(1, identity.BranchName, httpsPort), GatewayProtocol.Json);
                try
                {
                    await udp.SendAsync(reply, received.RemoteEndPoint, stoppingToken);
                }
                catch (SocketException)
                {
                    // the sender is gone
                }
            }
        }
    }

    [LoggerMessage(Level = LogLevel.Warning, Message = "LAN discovery unavailable (UDP {Port}: {Error}); tills can still enter the gateway address")]
    private static partial void LogUnavailable(ILogger logger, int port, string error);
}
