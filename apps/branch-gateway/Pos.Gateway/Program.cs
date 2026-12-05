using System.Globalization;
using System.Net;
using System.Threading.RateLimiting;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Server.Kestrel.Core;
using Pos.Core;
using Pos.Core.Gateway;
using Pos.Core.Logging;
using Pos.Core.Printing;
using Pos.Gateway;

// Pos.Gateway — branch LAN gateway (technical prototype).
//
//   Pos.Gateway init     --branch-id <guid> --branch-name <name>
//   Pos.Gateway run      [--listen https://0.0.0.0:7443] [--host <dns-or-ip>]...      (default command)
//   Pos.Gateway enroll   --name <terminal name> [--minutes 15]
//   Pos.Gateway terminals
//   Pos.Gateway revoke   --terminal <terminal id>
//   Pos.Gateway printer  --destination <kitchen|bar|counter|receipt> (--printer <name> | --none) [--width 58|80]
//   Pos.Gateway backup   [--out <file.db>]          verified copy + <file>.db.json metadata (default: configured dir)
//   Pos.Gateway backup-config --dir <folder or \servershare> [--interval-seconds 3600] [--keep 48]
//   Pos.Gateway restore  --from <backup.db> [--dry-run] [--branch-id <guid>] [--replace-newer]   (gateway stopped)
//   Pos.Gateway reconcile [--dry-run]               compare with / import cloud-confirmed events (gateway stopped)
//   Pos.Gateway recovery-verify [--without-cloud]    end a recovery: shared writes resume
//   Pos.Gateway quarantine [--resolve <id> --note <decision>]
//   Pos.Gateway replace-terminal --terminal <old id> --name <new name>   revoke + one-time code for the replacement
//   Pos.Gateway cloud-relink --url https://<cloud> --code <one-time code> [--pin <sha256>]   new gateway credential
//   Pos.Gateway status
//   Pos.Gateway kds-pair --name <écran> [--stations kitchen,bar,counter]   single-use code (10 min) for a kitchen display
//   Pos.Gateway kds-list | kds-revoke --device <id>
//   Pos.Gateway waiter-pair --name <téléphone>      single-use code (10 min) for a waiter phone, with the addresses to open
//   Pos.Gateway waiter-list | waiter-revoke --device <id>
//   Pos.Gateway cloud-link --url https://<cloud> --code <one-time code> [--pin <cloud certificate SHA-256>]
//   Pos.Gateway catalog-adopt                        switch to the business catalog received from the cloud (doc 19)
//
//   run also accepts: --waiter-listen https://<ip>:7445|none (default: --listen's address)  --trust-port 7480|0   (waiter phones, doc 26)
//                     --sync-batch <1..100> --sync-max-backoff <seconds> --sync-timeout <seconds> --catalog-poll <seconds> --qr-wait <0..25>
//
// Every command accepts --data-dir <dir> (default: POS_GATEWAY_DATA_DIR, else %LOCALAPPDATA%\PosSaaS\Gateway).

var command = args.Length > 0 && !args[0].StartsWith("--", StringComparison.Ordinal) ? args[0] : "run";
var options = Cli.Parse(args.SkipWhile(a => a == command).ToArray());
var dataDir = Path.GetFullPath(options.One("data-dir")
    ?? Environment.GetEnvironmentVariable("POS_GATEWAY_DATA_DIR")
    ?? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "PosSaaS", "Gateway"));
Directory.CreateDirectory(dataDir);

using var loggerFactory = LoggerFactory.Create(b => b
    .SetMinimumLevel(LogLevel.Information)
    .AddFilter("Microsoft", LogLevel.Warning)
    .AddProvider(new JsonFileLoggerProvider(Path.Combine(dataDir, "logs")))
    .AddSimpleConsole(o => o.SingleLine = true));
var log = loggerFactory.CreateLogger("Pos.Gateway");

InstanceLock? instance = null;
try
{
    // Restore runs before the database is opened (it replaces it) and holds the data-directory lock itself.
    if (command == "restore")
    {
        var plan = GatewayBackup.Restore(dataDir, options.Required("from"),
            new RestoreOptions(options.Has("dry-run"), options.One("branch-id"), options.Has("replace-newer")), loggerFactory);
        var b = plan.Backup;
        Console.WriteLine($"Sauvegarde : succursale {b.BranchName} ({b.BranchId}), créée le {b.CreatedAt} sur {b.SourceMachine}, schéma {b.GatewaySchemaVersion}/{b.PosSchemaVersion}");
        Console.WriteLine($"Contenu : séquence {b.OutboxLastSequence} (acquittée par le cloud jusqu'à {b.SyncAckedSequence}), opération {b.LastOperationPosition}, SHA-256 {b.Sha256} vérifié, intégrité ok");
        Console.WriteLine($"Données actuelles : {plan.CurrentState ?? "aucune"}{(plan.CurrentOutboxSequence is { } cur ? $" (séquence {cur}, {plan.CurrentUnsynced} non synchronisés)" : "")}");
        foreach (var warning in plan.Warnings)
        {
            Console.WriteLine($"Avertissement : {warning}");
        }

        Console.WriteLine(options.Has("dry-run")
            ? "Simulation : aucune modification."
            : "Restauration terminée. Modifications partagées BLOQUÉES jusqu'à « reconcile » (si lié au cloud) puis « recovery-verify ». Anciennes données conservées dans forensic\\.");
        return 0;
    }

    if (File.Exists(Path.Combine(dataDir, GatewayBackup.RestoreMarker)))
    {
        throw new CliException("Une restauration a été interrompue : relancez « Pos.Gateway restore --from <la même sauvegarde> » avant toute autre commande.");
    }

    // One process serving (or reconciling) a database at a time; acquired before the database is opened.
    if (command is "run" or "reconcile")
    {
        instance = InstanceLock.Acquire(dataDir, command);
    }

    var store = new GatewayStore(dataDir, loggerFactory);
    store.Initialize(); // migrations + SQLite integrity check: a corrupt file stops the gateway here

    switch (command)
    {
        case "init":
            var identity = store.InitIdentity(options.Required("branch-id"), options.Required("branch-name"));
            Console.WriteLine($"Succursale : {identity.BranchName} ({identity.BranchId})");
            return 0;

        case "enroll":
            var fingerprint = Cli.ReadFingerprint(dataDir);
            var minutes = int.Parse(options.One("minutes") ?? "15", CultureInfo.InvariantCulture);
            var (code, expiresAt) = store.CreateEnrollmentCode(options.Required("name"), TimeSpan.FromMinutes(Math.Clamp(minutes, 1, 60)));
            Console.WriteLine($"Code d'appairage : {code}");
            Console.WriteLine($"Empreinte        : {GatewayCertificate.FormatFingerprint(fingerprint)}");
            Console.WriteLine($"Expire           : {expiresAt.ToLocalTime():HH:mm} (usage unique)");
            return 0;

        case "terminals":
            foreach (var t in store.ListTerminals())
            {
                Console.WriteLine($"{t.Id}  {t.Status,-8} {t.Name,-20} enrôlé {t.EnrolledAt}  vu {t.LastSeenAt ?? "-"}");
            }

            return 0;

        case "revoke":
            var revoked = store.RevokeTerminal(options.Required("terminal"));
            Console.WriteLine(revoked ? "Terminal révoqué." : "Terminal introuvable ou déjà révoqué.");
            return revoked ? 0 : 1;

        // Phase 2.4D (doc 25): kitchen displays.
        case "kds-pair":
        {
            var kds = new KdsService(store, TimeProvider.System);
            var (device, pairing, expires) = kds.Create(options.Required("name"), (options.One("stations") ?? "kitchen").Split(',', StringSplitOptions.TrimEntries));
            Console.WriteLine($"Écran          : {device.Name} ({string.Join(", ", device.Stations)})");
            Console.WriteLine($"Code d'appairage : {pairing}");
            Console.WriteLine($"Expire         : {expires.ToLocalTime():HH:mm} (usage unique)");
            Console.WriteLine("Ouvrez https://<adresse de la passerelle>/kds/ sur l'écran puis saisissez ce code.");
            return 0;
        }

        case "kds-list":
            foreach (var d in new KdsService(store, TimeProvider.System).List())
            {
                Console.WriteLine($"{d.Id}  {(d.RevokedAt is not null ? "révoqué" : d.PairedAt is null ? "en attente" : "actif"),-10} {d.Name,-20} {string.Join(",", d.Stations),-22} vu {d.LastSeenAt ?? "-"}");
            }

            return 0;

        case "kds-revoke":
        {
            var done = new KdsService(store, TimeProvider.System).Revoke(options.Required("device"));
            Console.WriteLine(done ? "Écran révoqué." : "Écran introuvable ou déjà révoqué.");
            return done ? 0 : 1;
        }

        // Phase 2.4E (doc 26): waiter phones.
        case "waiter-pair":
        {
            var (device, pairing, expires) = new WaiterService(store, TimeProvider.System).Create(options.Required("name"));
            var caPath = Path.Combine(dataDir, WaiterTls.CaPublicFileName);
            Console.WriteLine($"Téléphone        : {device.Name}");
            Console.WriteLine($"Code d'appairage : {pairing}");
            Console.WriteLine($"Expire           : {expires.ToLocalTime():HH:mm} (usage unique)");
            if (File.Exists(caPath))
            {
                var caFingerprint = Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(
                    System.Security.Cryptography.X509Certificates.X509CertificateLoader.LoadCertificate(File.ReadAllBytes(caPath)).RawData));
                Console.WriteLine($"Empreinte        : {WaiterTls.ShortFingerprint(caFingerprint)}");
            }

            var trustPort = int.Parse(options.One("trust-port") ?? "7480", CultureInfo.InvariantCulture);
            var waiterPort = int.Parse(options.One("waiter-port") ?? "7445", CultureInfo.InvariantCulture);
            foreach (var ip in WaiterTls.LanAddresses())
            {
                Console.WriteLine(trustPort > 0
                    ? $"Sur le téléphone : http://{ip}:{trustPort}/  (première fois : installer l'autorité), puis https://{ip}:{waiterPort}/waiter/"
                    : $"Sur le téléphone : https://{ip}:{waiterPort}/waiter/");
            }

            return 0;
        }

        case "waiter-list":
            foreach (var d in new WaiterService(store, TimeProvider.System).List())
            {
                Console.WriteLine($"{d.Id}  {(d.RevokedAt is not null ? "révoqué" : d.PairedAt is null ? "en attente" : "actif"),-10} {d.Name,-24} vu {d.LastSeenAt ?? "-"}");
            }

            return 0;

        case "waiter-revoke":
        {
            var done = new WaiterService(store, TimeProvider.System).Revoke(options.Required("device"));
            Console.WriteLine(done ? "Téléphone révoqué." : "Téléphone introuvable ou déjà révoqué.");
            return done ? 0 : 1;
        }

        case "printer":
            var printer = options.Has("none") ? null : options.Required("printer");
            var destination = new PrintSettingsRepository(store.Database).UpdateDestination(
                options.Required("destination"), printer, int.Parse(options.One("width") ?? "80", CultureInfo.InvariantCulture));
            Console.WriteLine($"{destination.Name} → {destination.PrinterName ?? "(aucune)"} {destination.PaperWidthMm} mm");
            return 0;

        case "backup":
        {
            BackupMetadata metadata;
            if (options.One("out") is { Length: > 0 } outFile)
            {
                metadata = GatewayBackup.Create(store, outFile);
            }
            else
            {
                var config = GatewayBackup.GetConfig(store) ?? throw new CliException("Aucune destination configurée : --out <fichier.db> ou « backup-config ».");
                var run = GatewayBackup.RunConfigured(store, config, log);
                if (run.Status != "ok")
                {
                    Console.Error.WriteLine($"Sauvegarde ÉCHOUÉE : {run.Error}");
                    return 1;
                }

                metadata = GatewayBackup.Validate(run.File!);
            }

            Console.WriteLine($"Sauvegarde vérifiée (intégrité, SHA-256 {metadata.Sha256}), séquence {metadata.OutboxLastSequence}.");
            if (!metadata.Offsite)
            {
                Console.WriteLine("Avertissement : même disque que la passerelle — ce n'est PAS une protection contre une panne du disque ou du PC.");
            }

            return 0;
        }

        case "backup-config":
        {
            var config = GatewayBackup.Configure(store, options.Required("dir"),
                int.Parse(options.One("interval-seconds") ?? "3600", CultureInfo.InvariantCulture), int.Parse(options.One("keep") ?? "48", CultureInfo.InvariantCulture));
            Console.WriteLine($"Sauvegardes : {config.Directory}, toutes les {config.IntervalSeconds} s, {config.Keep} conservées (appliqué par la passerelle en cours d'exécution).");
            if (!GatewayBackup.IsOffsite(dataDir, config.Directory))
            {
                Console.WriteLine("Avertissement : même disque que la passerelle — ce n'est PAS une protection contre une panne. Utilisez un partage réseau (\\\\serveur\\partage) ou un autre support.");
            }

            return 0;
        }

        case "reconcile":
        {
            using var cloud = new CloudClient(store, TimeSpan.FromSeconds(30));
            var printQueue = new PrintQueue(store.Database, loggerFactory.CreateLogger<PrintQueue>());
            var report = await GatewayReconciler.RunAsync(store, printQueue, cloud, options.Has("dry-run"), CancellationToken.None);
            Console.WriteLine($"Local : séquence {report.LocalSequenceBefore} (acquittée {report.AckedBefore}) — cloud : {report.CloudSequence}");
            Console.WriteLine($"Vérifiés (accusés perdus) : {report.VerifiedUnacknowledged} ; importés depuis le cloud : {report.Imported} (dont {report.ImportedSubmissions} envois, {report.UncertainPrintJobs} tickets marqués incertains)");
            Console.WriteLine($"Événements uniquement locaux (à synchroniser) : {report.LocalOnlyEvents}");
            foreach (var q in report.Quarantined)
            {
                Console.WriteLine($"QUARANTAINE (bloquant) : {q}");
            }

            foreach (var n in report.Notes)
            {
                Console.WriteLine($"Note : {n}");
            }

            Console.WriteLine("Les opérations faites sur l'ancienne passerelle après sa dernière synchronisation et absentes de la sauvegarde ne sont connues de personne : elles ne peuvent pas être récupérées.");
            Console.WriteLine(report.DryRun ? "Simulation : aucune modification." : $"État : {report.StateAfter}");
            return report.Quarantined.Count == 0 ? 0 : 3;
        }

        case "recovery-verify":
        {
            var state = store.VerifyRecovery(options.Has("without-cloud"));
            Console.WriteLine($"Récupération vérifiée : état {state.Status}. Les modifications partagées reprennent.");
            return 0;
        }

        case "quarantine":
            if (options.One("resolve") is { Length: > 0 } resolveId)
            {
                var resolved = store.ResolveQuarantine(long.Parse(resolveId, CultureInfo.InvariantCulture), options.Required("note"));
                Console.WriteLine(resolved ? "Décision enregistrée (élément conservé)." : "Élément introuvable ou déjà résolu.");
                return resolved ? 0 : 1;
            }

            foreach (var q in store.ListQuarantine())
            {
                Console.WriteLine($"#{q.Id} {(q.Blocking ? "BLOQUANT" : "info")} {q.Kind} seq={q.Sequence?.ToString(CultureInfo.InvariantCulture) ?? "-"} {q.Detail}" +
                    (q.ResolvedAt is null ? "" : $" — résolu le {q.ResolvedAt} : {q.Resolution}"));
            }

            return 0;

        case "replace-terminal":
        {
            // Lost/broken till: revoke its identity, issue a one-time code for the replacement (new identity, new key).
            var old = options.Required("terminal");
            var known = store.GetTerminal(old) ?? throw new CliException("Terminal introuvable.");
            var wasActive = store.RevokeTerminal(old);
            var (replacementCode, replacementExpires) = store.CreateEnrollmentCode(options.Required("name"), TimeSpan.FromMinutes(15));
            GatewayStore.Audit(dataDir, "terminal_replaced", new { old, oldName = known.Name, wasActive, replacement = options.Required("name") });
            Console.WriteLine($"Terminal {known.Name} ({old}) révoqué{(wasActive ? "" : " (l'était déjà)")} : il ne peut plus se connecter.");
            Console.WriteLine($"Code d'appairage : {replacementCode}");
            Console.WriteLine($"Empreinte        : {GatewayCertificate.FormatFingerprint(Cli.ReadFingerprint(dataDir))}");
            Console.WriteLine($"Expire           : {replacementExpires.ToLocalTime():HH:mm} (usage unique)");
            return 0;
        }

        case "cloud-relink":
            store.RelinkCloud(options.Required("url"), options.Required("code"), options.One("pin"));
            Console.WriteLine("Nouvelle liaison enregistrée (l'ancienne est conservée dans l'audit). Exécutez « reconcile » : il enregistre cette passerelle puis compare avec le cloud.");
            return 0;

        case "status":
            var id = store.GetIdentity();
            Console.WriteLine(id is null ? "Non initialisée." : $"Succursale {id.BranchName} ({id.BranchId}), schéma {GatewayStore.SchemaVersion}");
            Console.WriteLine($"Données : {dataDir}");
            var link = store.GetCloudLink();
            Console.WriteLine(link switch
            {
                null => "Cloud : non lié (les événements s'accumulent dans la file locale).",
                { IsLinked: false } => $"Cloud : liaison en attente vers {link.CloudUrl} (code à usage unique fourni le {link.RequestedAt}).",
                _ => $"Cloud : lié à {link.CloudUrl} — passerelle {link.GatewayId}, organisation {link.OrganizationName} ({link.OrganizationId}), entreprise {link.BusinessName} ({link.BusinessId})",
            });
            var lic = new LicenseService(store, TimeProvider.System, loggerFactory.CreateLogger<LicenseService>()).Status();
            Console.WriteLine($"Abonnement : {lic.Label} — {lic.Detail}{(lic.CanSell ? "" : " (ventes suspendues)")}");
            var sync = store.GetSyncStatus();
            Console.WriteLine($"Synchronisation : {sync.AckedSequence}/{sync.LastSequence} acquittés, {sync.Pending} en attente, dernier succès {sync.LastSuccessAt ?? "-"}");
            if (sync.LastError is not null)
            {
                Console.WriteLine($"Erreur ({sync.ConsecutiveFailures} échecs consécutifs{(sync.BlockedSequence is { } b ? $", bloquée à la séquence {b}" : "")}) : {sync.LastError}");
            }

            var catalog = store.GetCatalogStatus();
            Console.WriteLine(catalog.Mode == CatalogModes.Cloud
                ? $"Catalogue : géré par le cloud, révision {catalog.Revision} appliquée le {catalog.AppliedAt}, {catalog.ActiveProducts} produits actifs ({catalog.Currency})."
                : $"Catalogue : local ({catalog.ActiveProducts} produits actifs)." + (catalog.StagedRevision is { } staged
                    ? $" Catalogue du cloud révision {staged} reçu le {catalog.StagedAt} : « catalog-adopt » pour l'utiliser" + (catalog.AdoptRequestedAt is null ? "." : " (adoption demandée).")
                    : ""));
            if (catalog.LastError is not null)
            {
                Console.WriteLine($"Catalogue — dernière vérification {catalog.LastCheckAt} : {catalog.LastError}");
            }

            var staff = store.GetStaffStatus();
            Console.WriteLine(staff.Revision is { } staffRevision
                ? $"Personnel : révision {staffRevision} appliquée le {staff.AppliedAt}, {staff.Members} membres ({staff.WithPin} avec code PIN)" + (staff.Members == 0 ? " — code PIN non requis." : " — code PIN requis.")
                : "Personnel : non configuré (code PIN non requis).");
            if (staff.LastError is not null)
            {
                Console.WriteLine($"Personnel — dernière vérification {staff.LastCheckAt} : {staff.LastError}");
            }

            var recovery = store.GetRecoveryState();
            Console.WriteLine(recovery.IsNormal
                ? "Récupération : aucune (service normal)."
                : $"RÉCUPÉRATION EN COURS : {recovery.Status} depuis {recovery.Since} — modifications partagées bloquées. {recovery.Reason}");
            var pendingQuarantine = store.ListQuarantine(unresolvedOnly: true);
            if (pendingQuarantine.Count > 0)
            {
                Console.WriteLine($"Quarantaine : {pendingQuarantine.Count} élément(s) non résolu(s), dont {pendingQuarantine.Count(q => q.Blocking)} bloquant(s).");
            }

            var backupConfig = GatewayBackup.GetConfig(store);
            var (lastOk, lastFailed) = GatewayBackup.LastRuns(store);
            Console.WriteLine(backupConfig is null
                ? "Sauvegardes : non configurées (« backup-config --dir <dossier> »)."
                : $"Sauvegardes : {backupConfig.Directory}, toutes les {backupConfig.IntervalSeconds} s, {backupConfig.Keep} conservées" +
                  (GatewayBackup.IsOffsite(dataDir, backupConfig.Directory) ? "." : " — MÊME DISQUE : pas une protection contre une panne."));
            Console.WriteLine($"Dernière sauvegarde réussie : {(lastOk is null ? "aucune" : $"{lastOk.FinishedAt} (séquence {lastOk.Sequence}) {lastOk.File}")}");
            if (lastFailed is not null && string.CompareOrdinal(lastFailed.StartedAt, lastOk?.StartedAt ?? "") > 0)
            {
                Console.WriteLine($"DERNIÈRE SAUVEGARDE EN ÉCHEC : {lastFailed.StartedAt} — {lastFailed.Error}");
            }

            return 0;

        case "catalog-adopt":
            var adopt = store.RequestCatalogAdoption();
            Console.WriteLine($"Adoption demandée : catalogue du cloud révision {adopt.Revision} ({adopt.Products.Count(p => !p.Archived)} produits actifs). " +
                "La passerelle en cours d'exécution l'applique (les produits locaux sont archivés, jamais supprimés). Vérifiez avec « status ».");
            return 0;

        case "cloud-link":
            store.RequestCloudLink(options.Required("url"), options.Required("code"), options.One("pin"));
            Console.WriteLine("Liaison enregistrée : la passerelle en cours d'exécution s'enregistre auprès du cloud (voir « status »).");
            return 0;

        case "run":
            // Phase 2.3: console or Windows service; an unconfigured gateway starts in setup mode (doc 21).
            if (GatewayHosting.IsService && OperatingSystem.IsWindows())
            {
                GatewayHosting.HardenDataDirectory(dataDir, log);
            }

            return GatewayHosting.Run(ct => GatewayHosting.LoopAsync(store,
                serveCt => RunAsync(store, options, dataDir, loggerFactory, log, serveCt),
                setupCt => GatewaySetup.RunAsync(store, options, dataDir, loggerFactory, log, setupCt),
                ct));

        default:
            Console.Error.WriteLine($"Commande inconnue : {command}");
            return 2;
    }
}
catch (Exception ex) when (ex is PosValidationException or CliException)
{
    Console.Error.WriteLine(ex.Message);
    return 2;
}
catch (Exception ex)
{
    log.LogCritical(ex, "Gateway {Command} failed", command);
    Console.Error.WriteLine(ex.Message);
    return 1;
}
finally
{
    instance?.Dispose();
}

static async Task<int> RunAsync(GatewayStore store, Cli options, string dataDir, ILoggerFactory loggerFactory, ILogger log, CancellationToken ct)
{
    var identity = store.GetIdentity()
        ?? throw new CliException("Passerelle non initialisée : exécutez d'abord « Pos.Gateway init --branch-id <guid> --branch-name <nom> ».");
    var listen = Cli.ParseListen(options.One("listen") ?? "https://0.0.0.0:7443");
    using var certificate = GatewayCertificate.LoadOrCreate(dataDir, options.All("host"), log);
    File.WriteAllText(Path.Combine(dataDir, Cli.FingerprintFile), certificate.Fingerprint);
    // Phase 2.4E (doc 26): waiter phones get their own HTTPS port, with a certificate from the local authority they trust.
    // Default: the tills' address (the service listens on 0.0.0.0, a development gateway on 127.0.0.1), port 7445.
    var waiterListenOption = options.One("waiter-listen");
    var waiterListen = waiterListenOption == "none" ? null
        : waiterListenOption is null ? new IPEndPoint(listen.Address, 7445) : Cli.ParseListen(waiterListenOption);
    var trustPort = waiterListen is null ? 0 : int.Parse(options.One("trust-port") ?? "7480", CultureInfo.InvariantCulture);
    if (trustPort is < 0 or > 65535 || trustPort > 0 && (trustPort == listen.Port || trustPort == waiterListen?.Port))
    {
        throw new CliException("--trust-port : un port libre (0 pour désactiver).");
    }

    using var waiterTls = waiterListen is null ? null : WaiterTls.LoadOrCreate(dataDir, identity.BranchName, options.All("host"), log);

    var builder = WebApplication.CreateBuilder(new WebApplicationOptions { Args = [], ContentRootPath = AppContext.BaseDirectory });
    // No configuration from environment variables or files: nothing else can add a listener. The only plain-HTTP port is
    // the optional trust port, which serves the public local authority and nothing else (WaiterApi.UseTrustPort).
    builder.Configuration.Sources.Clear();
    builder.Logging.ClearProviders();
    builder.Services.AddSingleton(loggerFactory);

    builder.WebHost.ConfigureKestrel(k =>
    {
        k.AddServerHeader = false;
        k.Limits.MaxRequestBodySize = GatewayProtocol.MaxBodyBytes;
        k.Limits.MaxRequestHeadersTotalSize = 16 * 1024;
        k.Listen(listen, o =>
        {
            o.Protocols = HttpProtocols.Http1AndHttp2;
            o.UseHttps(certificate.Certificate);
        });
        if (waiterListen is not null && waiterTls is not null)
        {
            k.Listen(waiterListen, o =>
            {
                o.Protocols = HttpProtocols.Http1AndHttp2;
                o.UseHttps(h => h.ServerCertificateSelector = (_, _) => waiterTls.Current);
            });
            if (trustPort > 0)
            {
                k.Listen(new IPEndPoint(waiterListen.Address, trustPort), o => o.Protocols = HttpProtocols.Http1);
            }
        }
    });

    builder.Services.ConfigureHttpJsonOptions(o =>
    {
        var strict = GatewayProtocol.Json;
        o.SerializerOptions.UnmappedMemberHandling = strict.UnmappedMemberHandling;
        o.SerializerOptions.RespectNullableAnnotations = strict.RespectNullableAnnotations;
        o.SerializerOptions.RespectRequiredConstructorParameters = strict.RespectRequiredConstructorParameters;
        o.SerializerOptions.NumberHandling = strict.NumberHandling;
        o.SerializerOptions.MaxDepth = strict.MaxDepth;
    });
    builder.Services.Configure<RouteHandlerOptions>(o => o.ThrowOnBadRequest = true);

    builder.Services.AddSingleton(TimeProvider.System);
    builder.Services.AddSingleton(store);
    builder.Services.AddSingleton(certificate);
    builder.Services.AddSingleton<TerminalAuth>();
    builder.Services.AddSingleton<OperatorAuth>();
    builder.Services.AddSingleton<ConnectedTerminals>();
    builder.Services.AddSingleton<Broadcaster>();
    builder.Services.AddHostedService<HubSessionMonitor>();

    // Phase 1.2 printing subsystem, unchanged: the gateway's print_jobs are fed by submitted orders.
    var printQueue = new PrintQueue(store.Database, loggerFactory.CreateLogger<PrintQueue>());
    var interrupted = printQueue.RecoverInterrupted();
    if (interrupted > 0)
    {
        log.LogWarning("{JobCount} print jobs were interrupted by the previous shutdown and need operator review", interrupted);
    }

    // Phase 2.4D: network printers are driven directly (raw TCP); USB ones through the spooler of this PC.
    var compositePrinter = new CompositePrinter(new WindowsSpoolerPrinter());
    var printers = new PrinterService(store, printQueue, compositePrinter, loggerFactory.CreateLogger<PrinterService>());
    var printWorker = new PrintWorker(printQueue, new PrintSettingsRepository(store.Database), compositePrinter, loggerFactory.CreateLogger<PrintWorker>())
    {
        ResolvePrinter = printers.ResolveTarget,
        PrinterAttempted = (printerId, attempt) => printers.RecordHealth(printerId,
            attempt.Outcome == PrintOutcome.Sent ? null : attempt.Error ?? "Échec d'impression."),
    };
    printers.JobsQueued = printWorker.Signal;
    // Phase 1.4: cloud synchronization from the durable outbox (outbound HTTPS only; no listener added).
    var syncOptions = SyncOptions.Default with
    {
        BatchSize = Math.Clamp(int.Parse(options.One("sync-batch") ?? "100", CultureInfo.InvariantCulture), 1, Pos.Sync.SyncProtocol.MaxBatchEvents),
        MaxBackoff = TimeSpan.FromSeconds(Math.Clamp(double.Parse(options.One("sync-max-backoff") ?? "60", CultureInfo.InvariantCulture), 1, 3600)),
        RequestTimeout = TimeSpan.FromSeconds(Math.Clamp(double.Parse(options.One("sync-timeout") ?? "30", CultureInfo.InvariantCulture), 1, 300)),
        CatalogPoll = TimeSpan.FromSeconds(Math.Clamp(double.Parse(options.One("catalog-poll") ?? "30", CultureInfo.InvariantCulture), 1, 3600)),
    };
    var syncWorker = new CloudSyncWorker(store, syncOptions, loggerFactory.CreateLogger<CloudSyncWorker>());
#if DEBUG
    store.CatalogFault = Environment.GetEnvironmentVariable("POS_GATEWAY_FAULT_CATALOG_APPLY");
    syncWorker.CatalogFault = Environment.GetEnvironmentVariable("POS_GATEWAY_FAULT_CATALOG");
    if (store.CatalogFault is not null || syncWorker.CatalogFault is not null)
    {
        log.LogWarning("Fault injection armed: catalog {ApplyFault} {ReceiveFault}", store.CatalogFault, syncWorker.CatalogFault);
    }
#endif
    builder.Services.AddHostedService(_ => syncWorker);

    var orders = new OrderService(store, printQueue, loggerFactory.CreateLogger<OrderService>())
    {
        PrintJobsCreated = printWorker.Signal,
        OutboxAppended = syncWorker.Signal,
    };
#if DEBUG
    orders.CrashAfterCommitOf = Environment.GetEnvironmentVariable("POS_GATEWAY_FAULT_CRASH_AFTER_COMMIT");
    if (orders.CrashAfterCommitOf is not null)
    {
        log.LogWarning("Fault injection armed: crash after committing {OperationType}", orders.CrashAfterCommitOf);
    }
#endif
    builder.Services.AddSingleton(orders);
    // Phase 2.5 (doc 30): the signed offline license (entitlements, device limits, validity) enforced on the branch.
    var licensing = new LicenseService(store, TimeProvider.System, loggerFactory.CreateLogger<LicenseService>())
    {
#if DEBUG
        ClockOffset = TimeSpan.FromHours(double.Parse(Environment.GetEnvironmentVariable("POS_GATEWAY_FAULT_CLOCK_OFFSET_HOURS") ?? "0", CultureInfo.InvariantCulture)),
#endif
    };
    orders.Licensing = licensing;
    syncWorker.Licensing = licensing;
    store.DeviceGuard = licensing.EnsureDeviceSlot;
    KdsService.FeatureGuard = licensing.EnsureFeature;
    builder.Services.AddSingleton(licensing);
    // Phase 2.4G (doc 28): stock (gateway authority), checked and deducted inside the order transactions.
    var stock = new StockService(store, loggerFactory.CreateLogger<StockService>()) { OutboxAppended = syncWorker.Signal };
    orders.Stock = stock;
    syncWorker.Stock = stock;
    builder.Services.AddSingleton(stock);
    // Phase 2.4F (doc 27): customer QR requests, relayed from the cloud (long poll + reports, outbound only).
    var qr = new QrService(store, orders, loggerFactory.CreateLogger<QrService>());
    var qrRelay = new QrRelayWorker(store, qr, int.Parse(options.One("qr-wait") ?? "20", CultureInfo.InvariantCulture), syncOptions.RequestTimeout,
        loggerFactory.CreateLogger<QrRelayWorker>());
    qr.ReportNeeded = qrRelay.Signal;
    builder.Services.AddSingleton(qr);
    builder.Services.AddHostedService(_ => qrRelay);
    builder.Services.AddSingleton(new CashSessionService(store, loggerFactory.CreateLogger<CashSessionService>()) { OutboxAppended = syncWorker.Signal });
    builder.Services.AddSingleton(new FloorService(store) { OutboxAppended = syncWorker.Signal }); // Phase 2.4C
    // Phase 2.4D (doc 25): preparation workflow, printer registry and kitchen displays.
    var prep = new PrepService(store);
    var kdsEvents = new KdsEvents();
    builder.Services.AddSingleton(prep);
    builder.Services.AddSingleton(printers);
    builder.Services.AddSingleton(kdsEvents);
    builder.Services.AddSingleton<KdsService>();
    var waiterEvents = new WaiterEvents();
    builder.Services.AddSingleton(waiterEvents);
    builder.Services.AddSingleton<WaiterService>();
    if (waiterTls is not null)
    {
        builder.Services.AddHostedService(_ => new WaiterTlsRefresher(waiterTls, loggerFactory.CreateLogger<WaiterTlsRefresher>()));
    }
    builder.Services.AddHostedService(sp => new PrinterProbeWorker(printers, loggerFactory.CreateLogger<PrinterProbeWorker>()));
    builder.Services.AddHostedService(_ => new PrintWorkerService(printWorker));
    builder.Services.AddHostedService(_ => new BackupWorker(store, loggerFactory.CreateLogger<BackupWorker>(), TimeProvider.System));
    if (!options.Has("no-discovery"))
    {
        builder.Services.AddHostedService(_ => new DiscoveryResponder(store, listen.Port, loggerFactory.CreateLogger<DiscoveryResponder>()));
    }
    var recovery = store.GetRecoveryState();
    if (!recovery.IsNormal)
    {
        log.LogWarning("Gateway starting in recovery state {RecoveryStatus}: shared writes are blocked. {Reason}", recovery.Status, recovery.Reason);
    }

    builder.Services.AddAuthentication(TerminalTokenHandler.SchemeName)
        .AddScheme<Microsoft.AspNetCore.Authentication.AuthenticationSchemeOptions, TerminalTokenHandler>(TerminalTokenHandler.SchemeName, null);
    // Deny by default: an endpoint without an explicit AllowAnonymous requires an authenticated terminal.
    builder.Services.AddAuthorizationBuilder().SetFallbackPolicy(new AuthorizationPolicyBuilder().RequireAuthenticatedUser().Build());
    builder.Services.AddSignalR(o =>
    {
        o.MaximumReceiveMessageSize = 4 * 1024;
        o.EnableDetailedErrors = false;
        // Phase 2.4B fix: tills drop the link after 15 s without a message (GatewayClient ServerTimeout). With the default
        // 15 s keep-alive, an idle link raced that timeout and tills flickered offline; 5 s keeps three pings per window.
        o.KeepAliveInterval = TimeSpan.FromSeconds(5);
    });
    builder.Services.AddRateLimiter(o =>
    {
        o.RejectionStatusCode = 429;
        o.AddPolicy(GatewayApi.AnonymousRateLimit, http => RateLimitPartition.GetFixedWindowLimiter(
            http.Connection.RemoteIpAddress?.ToString() ?? "?", _ => new FixedWindowRateLimiterOptions { PermitLimit = 60, Window = TimeSpan.FromMinutes(1) }));
        o.AddPolicy(GatewayApi.EnrollRateLimit, http => RateLimitPartition.GetFixedWindowLimiter(
            http.Connection.RemoteIpAddress?.ToString() ?? "?", _ => new FixedWindowRateLimiterOptions { PermitLimit = 10, Window = TimeSpan.FromMinutes(1) }));
        // PIN entry (doc 20): on top of the persisted lockout, a per-address ceiling.
        o.AddPolicy(GatewayApi.PinRateLimit, http => RateLimitPartition.GetFixedWindowLimiter(
            http.Connection.RemoteIpAddress?.ToString() ?? "?", _ => new FixedWindowRateLimiterOptions { PermitLimit = 30, Window = TimeSpan.FromMinutes(1) }));
        // Phase 2.4D: kitchen display pairing (guessing a code) and its API.
        o.AddPolicy(KdsApi.PairRateLimit, http => RateLimitPartition.GetFixedWindowLimiter(
            http.Connection.RemoteIpAddress?.ToString() ?? "?", _ => new FixedWindowRateLimiterOptions { PermitLimit = 10, Window = TimeSpan.FromMinutes(1) }));
        o.AddPolicy(KdsApi.ApiRateLimit, http => RateLimitPartition.GetFixedWindowLimiter(
            http.Connection.RemoteIpAddress?.ToString() ?? "?", _ => new FixedWindowRateLimiterOptions { PermitLimit = 600, Window = TimeSpan.FromMinutes(1) }));
        // Phase 2.4E: waiter phone pairing (guessing a code) and its API.
        o.AddPolicy(WaiterApi.PairRateLimit, http => RateLimitPartition.GetFixedWindowLimiter(
            http.Connection.RemoteIpAddress?.ToString() ?? "?", _ => new FixedWindowRateLimiterOptions { PermitLimit = 10, Window = TimeSpan.FromMinutes(1) }));
        o.AddPolicy(WaiterApi.ApiRateLimit, http => RateLimitPartition.GetFixedWindowLimiter(
            http.Connection.RemoteIpAddress?.ToString() ?? "?", _ => new FixedWindowRateLimiterOptions { PermitLimit = 600, Window = TimeSpan.FromMinutes(1) }));
    });

    var app = builder.Build();
    var broadcaster = app.Services.GetRequiredService<Broadcaster>();
    syncWorker.CatalogApplied = broadcaster.CatalogChanged;
    broadcaster.Notify = name =>
    {
        waiterEvents.Publish(name); // Phase 2.4E
        if (name == "orders")
        {
            qrRelay.Signal(); // Phase 2.4F: a table freed or taken ends customers' sessions there
        }
    };
    var operators = app.Services.GetRequiredService<OperatorAuth>();
    operators.StaffChanged = broadcaster.StaffChanged;
    syncWorker.StaffApplied = operators.Reload;
    void PrepMoved(IReadOnlyList<string> orderIds)
    {
        broadcaster.PrepChanged(orderIds.Select(prep.OrderState).ToList());
        kdsEvents.Publish(prep.Revision());
        qrRelay.Signal(); // Phase 2.4F: customers follow their order's preparation
    }

    qr.Changed = broadcaster.QrChanged;
    stock.Changed = revision =>
    {
        broadcaster.StockChanged(revision);
        qrRelay.Signal();
    };
    qr.OrderSaved = result => broadcaster.Publish(result);

    prep.Changed = PrepMoved;
    orders.PrepChanged = PrepMoved;
    printers.Changed = () => broadcaster.PrintersChanged(printers.Snapshot().Revision);
    app.Use(async (http, next) =>
    {
        if (!GatewayApi.IsLocalNetwork(http.Connection.RemoteIpAddress))
        {
            log.LogWarning("Refused connection from non-local address {RemoteAddress}", http.Connection.RemoteIpAddress);
            http.Abort();
            return;
        }

        await next();
    });
    app.Use(GatewayApi.HandleErrors);
    if (waiterTls is not null && trustPort > 0)
    {
        WaiterApi.UseTrustPort(app, waiterTls, trustPort, waiterListen!.Port, identity.BranchName); // Phase 2.4E: before anything else
    }

    KdsApi.UseStatic(app); // Phase 2.4D: the kitchen display app (static, no data)
    WaiterApi.UseStatic(app); // Phase 2.4E: the waiter app (static, no data)
    app.UseRateLimiter();
    app.UseAuthentication();
    app.UseAuthorization();
    GatewayApi.Map(app);
    KdsApi.Map(app);
    WaiterApi.Map(app);

    app.Lifetime.ApplicationStarted.Register(() => log.LogInformation(
        "Gateway listening on https://{ListenEndpoint} for branch {BranchName} ({BranchId}); certificate SHA-256 {Fingerprint}",
        listen, identity.BranchName, identity.BranchId, certificate.Fingerprint));
    if (waiterTls is not null)
    {
        app.Lifetime.ApplicationStarted.Register(() => log.LogInformation(
            "Waiter phones on https://{WaiterEndpoint}/waiter/ (trust port {TrustPort}); local authority SHA-256 {CaFingerprint}",
            waiterListen, trustPort, waiterTls.CaFingerprint));
    }
    await app.StartAsync(ct);
    await app.WaitForShutdownAsync(ct);
    await app.DisposeAsync();
    log.LogInformation("Gateway stopped");
    return 0;
}

/// <summary>Phase 2.4E: re-issues the waiter certificate when the PC's LAN addresses change (checked every 2 minutes).</summary>
internal sealed class WaiterTlsRefresher(WaiterTls tls, ILogger<WaiterTlsRefresher> logger) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromMinutes(2));
        while (await timer.WaitForNextTickAsync(stoppingToken))
        {
            try
            {
                tls.Refresh();
            }
            catch (Exception ex) when (ex is System.Security.Cryptography.CryptographicException or InvalidOperationException)
            {
                logger.LogWarning(ex, "Waiter certificate refresh failed");
            }
        }
    }
}

/// <summary>Runs the Phase 1.2 print worker for the gateway's lifetime.</summary>
internal sealed class PrintWorkerService(PrintWorker worker) : BackgroundService
{
    protected override Task ExecuteAsync(CancellationToken stoppingToken) => worker.RunAsync(stoppingToken);

    public override void Dispose()
    {
        base.Dispose();
        worker.Dispose();
    }
}

internal sealed class CliException(string message) : Exception(message)
{
    public CliException() : this("Argument invalide.") { }

    public CliException(string message, Exception innerException) : this(message) => _ = innerException;
}

internal sealed class Cli
{
    public const string FingerprintFile = "gateway-tls.sha256";
    private readonly Dictionary<string, List<string>> _values = new(StringComparer.Ordinal);

    public static Cli Parse(string[] args)
    {
        var cli = new Cli();
        for (var i = 0; i < args.Length; i++)
        {
            if (!args[i].StartsWith("--", StringComparison.Ordinal))
            {
                throw new CliException($"Argument inattendu : {args[i]}");
            }

            var name = args[i][2..];
            var value = i + 1 < args.Length && !args[i + 1].StartsWith("--", StringComparison.Ordinal) ? args[++i] : "";
            if (!cli._values.TryGetValue(name, out var list))
            {
                cli._values[name] = list = [];
            }

            list.Add(value);
        }

        return cli;
    }

    public bool Has(string name) => _values.ContainsKey(name);

    public string? One(string name) => _values.TryGetValue(name, out var v) ? v[^1] : null;

    public IReadOnlyList<string> All(string name) => _values.TryGetValue(name, out var v) ? v : [];

    public string Required(string name) =>
        One(name) is { Length: > 0 } value ? value : throw new CliException($"Option requise : --{name}");

    public static IPEndPoint ParseListen(string url)
    {
        if (!Uri.TryCreate(url, UriKind.Absolute, out var uri) || uri.Scheme != Uri.UriSchemeHttps || uri.AbsolutePath != "/")
        {
            throw new CliException("--listen doit être une adresse https://<ip>:<port> (HTTP non chiffré interdit).");
        }

        var host = uri.Host.Trim('[', ']');
        var ip = host == "localhost" ? IPAddress.Loopback : IPAddress.TryParse(host, out var parsed) ? parsed
            : throw new CliException("--listen doit utiliser une adresse IP (ex. https://0.0.0.0:7443).");
        return new IPEndPoint(ip, uri.Port);
    }

    public static string ReadFingerprint(string dataDir)
    {
        var path = Path.Combine(dataDir, FingerprintFile);
        return File.Exists(path)
            ? File.ReadAllText(path).Trim()
            : throw new CliException("Démarrez la passerelle une première fois (« Pos.Gateway run ») pour générer son certificat.");
    }
}
