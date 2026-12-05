using System.Globalization;
using System.Net;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using System.Threading.RateLimiting;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authorization;
using Microsoft.EntityFrameworkCore;
using Pos.Cloud;
using Pos.Sync;

// Pos.Cloud — multi-tenant cloud API (technical prototype).
//
//   Pos.Cloud migrate                                                   (POS_CLOUD_MIGRATION_DB: schema owner)
//   Pos.Cloud org-create      --name <name> [--id <guid>]
//   Pos.Cloud business-create --org <guid> --name <name> [--id <guid>] [--currency TND|EUR|…]
//   Pos.Cloud branch-create   --business <guid> --name <name> [--id <existing gateway branch id>]
//   Pos.Cloud gateway-code    --branch <guid> [--minutes 15] [--replace] one-time gateway provisioning code; --replace
//                                                                       revokes the branch's active gateway on use
//   Pos.Cloud gateways        [--branch <guid>]
//   Pos.Cloud gateway-revoke  --gateway <guid>
//   Pos.Cloud owner-invite    --org <guid> --email <address>     emails a one-time owner invitation (72 h; MFA required to accept)
//   Pos.Cloud data-key-new                                             prints a new data-protection key entry (POS_CLOUD_DATA_KEYS)
//   Pos.Cloud mfa-rekey                                                re-encrypts MFA secrets with the active data key (legacy + old keys)
//   Pos.Cloud cleanup                                                  deletes ended sessions (30 d), expired tokens (7 d), abandoned MFA setups
//   Pos.Cloud audit-prune     [--older-than-days 400]                  owner role (POS_CLOUD_MIGRATION_DB); minimum 365 days
//   Pos.Cloud report-key      --org <guid> [--business <guid> [--branch <guid>]] --name <name>
//   Pos.Cloud dev-cert        --out <file.pfx> [--host <name-or-ip>]...  (POS_CLOUD_CERT_PASSWORD)
//   Pos.Cloud run             --listen https://<ip>:<port> --certificate <file.pfx> [--openapi]  (--openapi serves /openapi/v1.json)
//   Pos.Cloud check-config    --listen https://<ip>:<port> --certificate <file.pfx>   validates settings + database, no listener
//   Pos.Cloud openapi         --out <file.json>                                       writes the OpenAPI document (no database)
//   Pos.Cloud platform-grants --role <name>                                           prints the platform role's exact GRANTs (no database)
//   Phase 2.5 platform billing (POS_CLOUD_ADMIN_DB, --operator <name>): plans | plan-set --code ... | addons | addon-set --code ... | customers |
//     subscription --org | subscription-set --org [--plan --interval --extra-* --tills-per-branch --phones-per-branch --grace-days --offline-hours --features a,b|plan --period-end]
//     subscription-suspend --org --reason | subscription-resume --org | subscription-cancel --org | request-apply --org --request
//     invoice-create --org [--kind period|addons --addons code=qty,...] | payment-confirm --org --invoice N --method transfer|cash|cheque|card_terminal
//     --reference <ref> --amount-minor <millimes> | invoice-void --org --invoice N | terminal-revoke --org --branch --terminal | billing-reminders
//   Pos.Cloud name-conflicts                                                          lists legacy duplicate business/branch names (ids; platform role)
//   Pos.Cloud enforce-unique-names                                                    creates the name unique indexes once conflicts are resolved (schema owner)
//
// The service, cleanup, mfa-rekey and check-config use POS_CLOUD_DB: a data-only role subject to row-level security
// (doc 15). Platform commands (org/business/branch-create, gateway-code, gateways, gateway-revoke, report-key,
// owner-invite) require POS_CLOUD_ADMIN_DB: a dedicated BYPASSRLS role with exactly the grants of doc 16 (never the
// schema owner of POS_CLOUD_MIGRATION_DB, never the runtime role). Every one of them is audited.
// No secret is hard-coded: connection strings and the certificate password come from the environment.

var command = args.Length > 0 && !args[0].StartsWith("--", StringComparison.Ordinal) ? args[0] : "run";
var options = Cli.Parse([.. args.Skip(args.Length > 0 && args[0] == command ? 1 : 0)]);

using var loggerFactory = LoggerFactory.Create(b => b
    .SetMinimumLevel(LogLevel.Information)
    .AddFilter("Microsoft", LogLevel.Warning)
    .AddSimpleConsole(o =>
    {
        o.SingleLine = true;
        o.TimestampFormat = "HH:mm:ss.fff ";
    }));
var log = loggerFactory.CreateLogger("Pos.Cloud");

try
{
    switch (command)
    {
        case "migrate":
        {
            await using var db = Cli.Db("POS_CLOUD_MIGRATION_DB");
            await db.Database.MigrateAsync();
            Console.WriteLine($"schema={string.Join(',', await db.Database.GetAppliedMigrationsAsync())}");
            return 0;
        }

        case "org-create":
        {
            await using var db = await Cli.PlatformDbAsync();
            var organization = new Organization { Id = options.Id("id") ?? Guid.NewGuid(), Name = options.Name(), CreatedAt = DateTimeOffset.UtcNow };
            db.Organizations.Add(organization);
            Cli.Audit(db, PlatformEvents.OrganizationCreated, organization.Id, $"organization={organization.Id:D}");
            await db.SaveChangesAsync();
            Console.WriteLine($"organization_id={organization.Id:D}");
            return 0;
        }

        case "business-create":
        {
            await using var db = await Cli.PlatformDbAsync();
            var organizationId = options.Id("org") ?? throw new CliException("Option requise : --org");
            if (!await db.Organizations.AnyAsync(o => o.Id == organizationId))
            {
                throw new CliException("Organisation introuvable.");
            }

            var businessName = options.Name();
            if (Cli.NameTaken(await db.Businesses.Where(b => b.OrganizationId == organizationId).Select(b => b.Name).ToListAsync(), businessName))
            {
                throw new CliException("Ce nom d'entreprise est déjà utilisé dans cette organisation (sans tenir compte de la casse).");
            }

            string? currency;
            try
            {
                currency = options.One("currency") is { } code ? Pos.Cloud.Catalog.Currencies.Valid(code) : null;
            }
            catch (CloudException ex)
            {
                throw new CliException(ex.Message);
            }

            var business = new Business { OrganizationId = organizationId, Id = options.Id("id") ?? Guid.NewGuid(), Name = businessName, Currency = currency, CreatedAt = DateTimeOffset.UtcNow };
            db.Businesses.Add(business);
            Cli.Audit(db, PlatformEvents.BusinessCreated, organizationId, $"business={business.Id:D}");
            await db.SaveChangesAsync();
            Console.WriteLine($"business_id={business.Id:D}");
            return 0;
        }

        case "branch-create":
        {
            await using var db = await Cli.PlatformDbAsync();
            var businessId = options.Id("business") ?? throw new CliException("Option requise : --business");
            var business = await db.Businesses.SingleOrDefaultAsync(b => b.Id == businessId) ?? throw new CliException("Entreprise introuvable.");
            if (business.ArchivedAt is not null)
            {
                throw new CliException("Entreprise archivée : restaurez-la avant d'y créer une succursale.");
            }

            if (Cli.NameTaken(await db.Branches.Where(b => b.BusinessId == business.Id).Select(b => b.Name).ToListAsync(), options.Name()))
            {
                throw new CliException("Ce nom de succursale est déjà utilisé dans cette entreprise (sans tenir compte de la casse).");
            }

            // --id: reuse the branch id an existing gateway was initialized with (stable association, no re-init).
            var branch = new Branch { OrganizationId = business.OrganizationId, BusinessId = business.Id, Id = options.Id("id") ?? Guid.NewGuid(), Name = options.Name(), CreatedAt = DateTimeOffset.UtcNow };
            db.Branches.Add(branch);
            db.BranchSyncStates.Add(new BranchSyncState { OrganizationId = branch.OrganizationId, BusinessId = branch.BusinessId, BranchId = branch.Id });
            Cli.Audit(db, PlatformEvents.BranchCreated, branch.OrganizationId, $"branch={branch.Id:D};business={branch.BusinessId:D}");
            await db.SaveChangesAsync();
            Console.WriteLine($"branch_id={branch.Id:D}");
            return 0;
        }

        case "gateway-code":
        {
            await using var db = await Cli.PlatformDbAsync();
            var branchId = options.Id("branch") ?? throw new CliException("Option requise : --branch");
            var branch = await db.Branches.SingleOrDefaultAsync(b => b.Id == branchId) ?? throw new CliException("Succursale introuvable.");
            if (await db.BranchArchivedAsync(branch.Id))
            {
                throw new CliException("Succursale archivée (ou son entreprise) : aucun code de passerelle tant qu'elle n'est pas restaurée.");
            }

            var minutes = Math.Clamp(int.Parse(options.One("minutes") ?? "15", CultureInfo.InvariantCulture), 1, 60);
            var code = GatewayRegistration.NewCode();
            var expiresAt = DateTimeOffset.UtcNow.AddMinutes(minutes);
            db.ProvisioningCodes.Add(new ProvisioningCode
            {
                CodeHash = GatewayRegistration.HashCode(code),
                OrganizationId = branch.OrganizationId,
                BusinessId = branch.BusinessId,
                BranchId = branch.Id,
                CreatedAt = DateTimeOffset.UtcNow,
                ExpiresAt = expiresAt,
                ReplacesActive = options.Has("replace"),
            });
            Cli.Audit(db, PlatformEvents.GatewayCodeIssued, branch.OrganizationId, $"branch={branch.Id:D};replace={(options.Has("replace") ? 1 : 0)};minutes={minutes}");
            await db.SaveChangesAsync();
            Console.WriteLine($"code={code}");
            Console.WriteLine($"expires_at={expiresAt:O}");
            Console.WriteLine($"replaces_active={(options.Has("replace") ? 1 : 0)}");
            return 0;
        }

        case "gateways":
        {
            await using var db = await Cli.PlatformDbAsync();
            var branchId = options.Id("branch");
            var gateways = await db.GatewayCredentials.AsNoTracking().Where(g => branchId == null || g.BranchId == branchId).OrderBy(g => g.RegisteredAt).ToListAsync();
            // Reading another organization's devices is tenant access too: one audit row per organization listed.
            var listed = gateways.GroupBy(g => g.OrganizationId).ToDictionary(g => g.Key, g => g.Count());
            if (branchId is { } listedBranch && await db.Branches.AsNoTracking().Where(b => b.Id == listedBranch).Select(b => (Guid?)b.OrganizationId).SingleOrDefaultAsync() is { } owner)
            {
                listed.TryAdd(owner, 0);
            }

            foreach (var (organizationId, count) in listed)
            {
                Cli.Audit(db, PlatformEvents.GatewaysListed, organizationId, $"branch={(branchId is { } b ? b.ToString("D") : "*")};count={count}");
            }

            await db.SaveChangesAsync();
            foreach (var g in gateways)
            {
                Console.WriteLine($"{g.Id:D} branch={g.BranchId:D} registered={g.RegisteredAt:O} revoked={g.RevokedAt?.ToString("O", CultureInfo.InvariantCulture) ?? "-"} seen={g.LastSeenAt?.ToString("O", CultureInfo.InvariantCulture) ?? "-"}");
            }

            return 0;
        }

        case "gateway-revoke":
        {
            await using var db = await Cli.PlatformDbAsync();
            var gatewayId = options.Id("gateway") ?? throw new CliException("Option requise : --gateway");
            var gateway = await db.GatewayCredentials.SingleOrDefaultAsync(g => g.Id == gatewayId && g.RevokedAt == null);
            if (gateway is not null)
            {
                gateway.RevokedAt = DateTimeOffset.UtcNow;
                Cli.Audit(db, PlatformEvents.GatewayRevoked, gateway.OrganizationId, $"gateway={gateway.Id:D};branch={gateway.BranchId:D}");
                await db.SaveChangesAsync();
            }

            Console.WriteLine(gateway is not null ? "revoked=1" : "revoked=0");
            return gateway is not null ? 0 : 1;
        }

        case "report-key":
        {
            await using var db = await Cli.PlatformDbAsync();
            var organizationId = options.Id("org") ?? throw new CliException("Option requise : --org");
            var businessId = options.Id("business");
            var branchId = options.Id("branch");
            var valid = branchId is { } br
                ? businessId is { } bu && await db.Branches.AnyAsync(b => b.Id == br && b.BusinessId == bu && b.OrganizationId == organizationId)
                : businessId is { } bz ? await db.Businesses.AnyAsync(b => b.Id == bz && b.OrganizationId == organizationId)
                : await db.Organizations.AnyAsync(o => o.Id == organizationId);
            if (!valid)
            {
                throw new CliException("Portée invalide : la succursale doit appartenir à l'entreprise, et l'entreprise à l'organisation.");
            }

            if ((branchId is { } archivedBranch && await db.BranchArchivedAsync(archivedBranch)) || (businessId is { } archivedBusiness && await db.BusinessArchivedAsync(archivedBusiness)))
            {
                throw new CliException("Portée archivée : aucune nouvelle clé de rapport tant qu'elle n'est pas restaurée.");
            }

            var (key, token) = ReportKeyHandler.Create(organizationId, businessId, branchId, options.Name(), DateTimeOffset.UtcNow);
            db.ReportKeys.Add(key);
            Cli.Audit(db, PlatformEvents.ReportKeyCreated, organizationId, $"key={key.Id:D};scope={new Pos.Cloud.Identity.AccessScope(businessId, branchId)}");
            await db.SaveChangesAsync();
            Console.WriteLine($"report_key={token}");
            return 0;
        }

        case "dev-cert":
        {
            var path = Path.GetFullPath(options.Required("out"));
            using var certificate = DevCertificate.Create(options.All("host"));
            Directory.CreateDirectory(Path.GetDirectoryName(path)!);
            File.WriteAllBytes(path, certificate.Export(X509ContentType.Pkcs12, Cli.CertificatePassword()));
            File.WriteAllText(Path.ChangeExtension(path, ".pem"), certificate.ExportCertificatePem());
            Console.WriteLine($"sha256={Convert.ToHexString(SHA256.HashData(certificate.RawData))}");
            return 0;
        }

        case "run":
            return await RunAsync(options, loggerFactory, log);

        case "owner-invite":
        {
            // Platform-operator onboarding of an organization's first owner: there is no public way to create an
            // organization or a privileged account. The one-time link is only emailed, never printed or logged.
            var organizationId = options.Id("org") ?? throw new CliException("Option requise : --org");
            var email = options.Required("email");
            var problems = new List<string>();
            var auth = CloudSettings.LoadAuth(Environment.GetEnvironmentVariable, problems) ?? throw new CliException(string.Join(" ", problems));
            await (await Cli.PlatformDbAsync()).DisposeAsync(); // checks the platform role before anything is sent
            await using var app = CloudHost.Build(Cli.ConnectionString(CloudSettings.AdminDb), auth, loggerFactory, kestrel: null, backgroundMail: false);
            await using var scope = app.Services.CreateAsyncScope();
            var expires = await scope.ServiceProvider.GetRequiredService<Pos.Cloud.Identity.AuthService>().InviteOwnerAsync(organizationId, email, CancellationToken.None);
            Console.WriteLine("invite=sent");
            Console.WriteLine($"expires_at={expires:O}");
            return 0;
        }

        case "data-key-new":
            // A new data-protection key entry for the secret store (printed once; put it FIRST in POS_CLOUD_DATA_KEYS
            // to make it active, keep the previous keys after it until « mfa-rekey » has moved everything).
            Console.WriteLine($"data_key={Pos.Cloud.Identity.SecretKeyRing.NewKeyEntry(DateTimeOffset.UtcNow)}");
            return 0;

        case "mfa-rekey":
        {
            var problems = new List<string>();
            var keys = Pos.Cloud.Identity.SecretKeyRing.Parse(Environment.GetEnvironmentVariable(CloudSettings.DataKeys), CloudSettings.DataKeys, problems)
                ?? throw new CliException(string.Join(" ", problems));
            await using var db = Cli.Db();
            var result = await Pos.Cloud.Identity.MfaSecrets.RekeyAllAsync(db, keys, 200, CancellationToken.None);
            Console.WriteLine($"resealed={result.Resealed}");
            Console.WriteLine($"unreadable={result.Unreadable}");
            Console.WriteLine($"remaining={result.Remaining}");
            return result.Remaining == 0 ? 0 : 1;
        }

        case "cleanup":
        {
            // The same pass the server runs hourly (runtime role): ended sessions, expired tokens, abandoned MFA setups.
            await using var db = Cli.Db();
            var result = await Pos.Cloud.Identity.AuthRetention.CleanupAsync(db, DateTimeOffset.UtcNow, CancellationToken.None);
            Console.WriteLine($"sessions={result.Sessions}");
            Console.WriteLine($"tokens={result.Tokens}");
            Console.WriteLine($"abandoned_mfa={result.AbandonedMfa}");
            Console.WriteLine($"invitations={result.Invitations}");
            Console.WriteLine($"complete={(result.Complete ? 1 : 0)}");
            return 0;
        }

        case "audit-prune":
        {
            // Owner role only: the runtime role cannot delete audit rows. Minimum retention enforced.
            var days = int.TryParse(options.One("older-than-days") ?? Pos.Cloud.Identity.AuthRetention.DefaultAuditDays.ToString(CultureInfo.InvariantCulture),
                NumberStyles.None, CultureInfo.InvariantCulture, out var d) ? d : throw new CliException("--older-than-days : nombre entier attendu.");
            await using var db = Cli.Db(CloudSettings.MigrationDb);
            var deleted = await Pos.Cloud.Identity.AuthRetention.PruneAuditAsync(db, DateTimeOffset.UtcNow, days, CancellationToken.None);
            Console.WriteLine($"audit_deleted={deleted}");
            return 0;
        }

        case "check-config":
            return await CheckConfigAsync(options, log);

        case "openapi":
            return await WriteOpenApiAsync(options, loggerFactory);

        case "name-conflicts":
        {
            // Legacy duplicates that block the database-level name uniqueness (doc 17 §4). Ids only; nothing is changed.
            await using var db = await Cli.PlatformDbAsync();
            var conflicts = await db.Database.SqlQueryRaw<NameUniqueness.Conflict>(NameUniqueness.ConflictsSql).ToListAsync();
            // Ids of a tenant's records are disclosed: one audit row per organization listed (ADR-034).
            foreach (var organization in conflicts.GroupBy(c => c.OrganizationId))
            {
                Cli.Audit(db, PlatformEvents.NameConflictsListed, organization.Key, $"sets={organization.Count()}");
            }

            await db.SaveChangesAsync();
            foreach (var c in conflicts)
            {
                Console.WriteLine($"conflict kind={c.Kind} organization={c.OrganizationId:D}{(c.BusinessId is { } b ? $" business={b:D}" : "")} ids={c.Ids}");
            }

            Console.WriteLine($"conflicts={conflicts.Count}");
            return conflicts.Count == 0 ? 0 : 1;
        }

        case "enforce-unique-names":
        {
            // Schema owner: creates the unique indexes if (and only if) no duplicate remains. Idempotent.
            await using var db = Cli.Db(CloudSettings.MigrationDb);
            await db.Database.ExecuteSqlRawAsync(NameUniqueness.EnforceSql);
            var enforced = await NameUniquenessEnforcedAsync(db);
            Console.WriteLine($"name_uniqueness={(enforced ? "enforced" : "not_enforced")}");
            return enforced ? 0 : 1;
        }

        case var billing when BillingCli.Commands.Contains(billing):
            return await BillingCli.RunAsync(command, options, loggerFactory); // Phase 2.5 (doc 30): platform billing administration

        case "platform-grants":
        {
            // The exact grants of the dedicated platform role (doc 16 §4), to apply as the schema owner after each migration.
            var role = options.Required("role");
            if (!System.Text.RegularExpressions.Regex.IsMatch(role, "^[a-z_][a-z0-9_]{0,62}$"))
            {
                throw new CliException("--role : identifiant SQL simple attendu (minuscules, chiffres, _).");
            }

            Console.WriteLine(PlatformRole.GrantSql(role));
            return 0;
        }

        default:
            Console.Error.WriteLine($"Commande inconnue : {command}");
            return 2;
    }
}
catch (CliException ex)
{
    Console.Error.WriteLine(ex.Message);
    return 2;
}
catch (Exception ex)
{
    log.LogCritical(ex, "Pos.Cloud {Command} failed", command);
    Console.Error.WriteLine(ex.Message);
    return 1;
}

static async Task<int> RunAsync(Cli options, ILoggerFactory loggerFactory, ILogger log)
{
    using var settings = ValidatedSettings(options, log);
    if (settings is null)
    {
        return 2;
    }

    var app = CloudHost.Build(settings.ConnectionString, settings.Auth, loggerFactory, kestrel => kestrel.Listen(settings.Listen, o => o.UseHttps(settings.Certificate)));

    // Refuse to serve on an outdated schema (migrations are applied separately, by the schema owner).
    await using (var scope = app.Services.CreateAsyncScope())
    {
        var pending = (await scope.ServiceProvider.GetRequiredService<CloudDb>().Database.GetPendingMigrationsAsync()).ToList();
        if (pending.Count > 0)
        {
            throw new InvalidOperationException($"Schéma non à jour ({string.Join(", ", pending)}) : exécutez « Pos.Cloud migrate ».");
        }
    }

#if DEBUG
    CloudFaults.Configure(Environment.GetEnvironmentVariable("POS_CLOUD_FAULT"), log);
#endif

    // Phase 2.2C: the Owner Dashboard build, if present (POS_CLOUD_DASHBOARD_DIR, default: "dashboard" next to the executable).
    var dashboardDir = Environment.GetEnvironmentVariable("POS_CLOUD_DASHBOARD_DIR") ?? Path.Combine(AppContext.BaseDirectory, "dashboard");
    // Phase 2.4F: the customer QR page (POS_CLOUD_QR_DIR, default: "qr" next to the executable), served under /q.
    var qrDir = Environment.GetEnvironmentVariable("POS_CLOUD_QR_DIR") ?? Path.Combine(AppContext.BaseDirectory, "qr");
    if (CloudHost.UsePipeline(app, exposeOpenApi: settings.OpenApi, dashboardDir, qrDir))
    {
        log.LogInformation("Owner Dashboard served under {DashboardPath} from {DashboardDir}", CloudHost.DashboardPath, Path.GetFullPath(dashboardDir));
    }

    app.Lifetime.ApplicationStarted.Register(() => log.LogInformation("Cloud API listening on https://{ListenEndpoint}", settings.Listen));
    await app.RunAsync();
    return 0;
}

/// <summary>All settings checked at once; problems are printed by setting name, never with their values.</summary>
static CloudRunSettings? ValidatedSettings(Cli options, ILogger log)
{
    var report = CloudSettings.LoadRun(options, Environment.GetEnvironmentVariable, DateTimeOffset.UtcNow);
    foreach (var warning in report.Warnings)
    {
        log.LogWarning("Configuration: {Warning}", warning);
    }

    if (report.Settings is null)
    {
        Console.Error.WriteLine("Configuration invalide :");
        foreach (var error in report.Errors)
        {
            Console.Error.WriteLine($"  - {error}");
        }
    }

    return report.Settings;
}

/// <summary>
/// Deploy-time check, without listening: the same validation as <c>run</c>, then the database as the runtime role
/// (reachable, schema up to date, no DDL privilege, not a superuser). Exit 0 = ready to run.
/// </summary>
/// <summary>Whether both name unique indexes exist (doc 17 §4).</summary>
static Task<bool> NameUniquenessEnforcedAsync(CloudDb db) =>
    db.Database.SqlQueryRaw<bool>(
        $"SELECT (to_regclass('public.{NameUniqueness.BusinessIndex}') IS NOT NULL AND to_regclass('public.{NameUniqueness.BranchIndex}') IS NOT NULL) AS \"Value\"")
        .SingleAsync();

/// <summary>The platform role (doc 16 §4), when POS_CLOUD_ADMIN_DB is configured on this host: exact grants, BYPASSRLS, not owner.</summary>
static async Task<List<string>> CheckPlatformRoleAsync()
{
    if (Environment.GetEnvironmentVariable(CloudSettings.AdminDb) is not { Length: > 0 } platform)
    {
        Console.WriteLine("platform_role=not_configured");
        return [];
    }

    try
    {
        await using var admin = new CloudDb(new DbContextOptionsBuilder<CloudDb>().UseNpgsql(platform).Options);
        var problems = await PlatformRole.CheckAsync(admin, CloudSettings.AdminDb);
        Console.WriteLine($"platform_role={(problems.Count == 0 ? "ok" : "invalid")}");
        return problems;
    }
    catch (Exception ex) when (ex is Npgsql.NpgsqlException or InvalidOperationException or TimeoutException or ArgumentException)
    {
        return [$"{CloudSettings.AdminDb} : connexion impossible ({ex.GetType().Name}{(ex is Npgsql.PostgresException pg ? " " + pg.SqlState : "")})."];
    }
}

static async Task<int> CheckConfigAsync(Cli options, ILogger log)
{
    using var settings = ValidatedSettings(options, log);
    if (settings is null)
    {
        return 2;
    }

    var errors = new List<string>();
    await using var db = new CloudDb(new DbContextOptionsBuilder<CloudDb>().UseNpgsql(settings.ConnectionString).Options);
    try
    {
        var pending = (await db.Database.GetPendingMigrationsAsync()).ToList();
        if (pending.Count > 0)
        {
            errors.Add($"Base de données : schéma non à jour ({pending.Count} migration(s) en attente) ; exécutez « Pos.Cloud migrate ».");
        }

        var privileges = await db.Database.SqlQueryRaw<RolePrivileges>(
            "SELECT r.rolsuper AS \"Superuser\", has_schema_privilege(current_user, 'public', 'CREATE') AS \"CanCreate\" FROM pg_roles r WHERE r.rolname = current_user")
            .SingleAsync();
        if (privileges.Superuser || privileges.CanCreate)
        {
            errors.Add($"{CloudSettings.RuntimeDb} : le rôle applicatif ne doit avoir que des droits sur les données (ni superutilisateur, ni CREATE sur le schéma).");
        }

        // The security log is append-only for the service: GRANT SELECT, INSERT only (doc 12).
        var auditWritable = await db.Database.SqlQueryRaw<bool>(
            "SELECT has_table_privilege(current_user, 'auth_audit_events', 'UPDATE') OR has_table_privilege(current_user, 'auth_audit_events', 'DELETE') AS \"Value\"")
            .SingleAsync();
        if (auditWritable)
        {
            errors.Add($"{CloudSettings.RuntimeDb} : le rôle applicatif ne doit pas pouvoir modifier ni supprimer le journal de sécurité (REVOKE UPDATE, DELETE ON auth_audit_events).");
        }

        // Every application table must be usable by the service (new tables need the deploy-time GRANT again).
        var unusable = await db.Database.SqlQueryRaw<string>(
            "SELECT c.relname AS \"Value\" FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace " +
            "WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relname <> '__EFMigrationsHistory' " +
            "AND NOT (has_table_privilege(current_user, c.oid, 'SELECT') AND has_table_privilege(current_user, c.oid, 'INSERT')) ORDER BY 1")
            .ToListAsync();
        if (unusable.Count > 0)
        {
            errors.Add($"{CloudSettings.RuntimeDb} : le rôle applicatif ne peut pas lire/écrire {string.Join(", ", unusable)} (GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public, puis REVOKE UPDATE, DELETE ON auth_audit_events).");
        }

        if (pending.Count == 0)
        {
            errors.AddRange(await RowLevelSecurity.CheckAsync(db));
            errors.AddRange(await CheckPlatformRoleAsync());

            // Legacy duplicate names (doc 17 §4): reported, not fatal; nothing is renamed or deleted automatically.
            var enforced = await NameUniquenessEnforcedAsync(db);
            Console.WriteLine($"name_uniqueness={(enforced ? "enforced" : "not_enforced")}");
            if (!enforced)
            {
                log.LogWarning("Configuration: business/branch name uniqueness is not enforced by the database (legacy duplicates): run « Pos.Cloud name-conflicts », rename, then « Pos.Cloud enforce-unique-names »");
            }
        }

        if (pending.Count == 0)
        {
            // MFA seeds: every one must be readable with the configured keys; legacy or old-key rows need mfa-rekey.
            var keys = settings.Auth.Keys;
            var configured = keys.KeyIds.ToList();
            var unreadable = await db.UserMfa.CountAsync(m => m.TotpKeyId != null && !configured.Contains(m.TotpKeyId));
            if (unreadable > 0)
            {
                errors.Add($"{CloudSettings.DataKeys} : {unreadable} secret(s) MFA chiffré(s) avec une clé absente de la configuration (remettez l'ancienne clé, puis « mfa-rekey »).");
            }

            var legacy = await db.UserMfa.CountAsync(m => m.TotpKeyId == null);
            var stale = await db.UserMfa.CountAsync(m => m.TotpKeyId != null && m.TotpKeyId != keys.ActiveKeyId && configured.Contains(m.TotpKeyId));
            if (legacy + stale > 0)
            {
                log.LogWarning("Configuration: {Count} MFA secret(s) not under the active key ({Legacy} unencrypted, {Stale} on an older key): run « Pos.Cloud mfa-rekey »", legacy + stale, legacy, stale);
                Console.WriteLine($"mfa_rekey_needed={legacy + stale}");
            }
        }
    }
    catch (Exception ex) when (ex is Npgsql.NpgsqlException or InvalidOperationException or TimeoutException)
    {
        // The provider's message can name the host and user; the cause class is enough to act on.
        // SQLSTATE is safe to show (a code, never a value) and tells a privilege error from a network one.
        errors.Add($"{CloudSettings.RuntimeDb} : connexion impossible ({ex.GetType().Name}{(ex is Npgsql.PostgresException pg ? " " + pg.SqlState : "")}).");
    }

    if (errors.Count > 0)
    {
        Console.Error.WriteLine("Configuration invalide :");
        errors.ForEach(e => Console.Error.WriteLine($"  - {e}"));
        return 2;
    }

    Console.WriteLine("config=ok");
    return 0;
}

/// <summary>Writes the OpenAPI document of the public contract (no database, no listener).</summary>
static async Task<int> WriteOpenApiAsync(Cli options, ILoggerFactory loggerFactory)
{
    var path = Path.GetFullPath(options.Required("out"));
    // A syntactically valid placeholder: the document is generated from endpoint metadata, the database is never opened.
    // Placeholder settings: the document needs a started host, not a database, mail transport or real keys.
    var placeholder = new Pos.Cloud.Identity.AuthSettings("https://openapi.invalid",
        new Pos.Cloud.Identity.MailSettings(Pos.Cloud.Identity.MailSettings.DefaultFrom, Path.GetTempPath(), null),
        Pos.Cloud.Identity.SecretKeyRing.Parse(Pos.Cloud.Identity.SecretKeyRing.NewKeyEntry(DateTimeOffset.UtcNow), "openapi", [])!);
    await using var app = CloudHost.Build("Host=openapi.invalid;Database=none;Username=none", placeholder, loggerFactory, kestrel: null, backgroundMail: false);
    CloudHost.UsePipeline(app, exposeOpenApi: false);
    await app.StartAsync(); // no-op server: nothing listens
    var json = await CloudHost.OpenApiJsonAsync(app);
    await app.StopAsync();
    await File.WriteAllTextAsync(path, json);
    Console.WriteLine($"openapi={path}");
    return 0;
}

internal sealed record RolePrivileges(bool Superuser, bool CanCreate);

internal static class DevCertificate
{
    /// <summary>Self-signed certificate for development and tests only (gateways must pin it explicitly).</summary>
    public static X509Certificate2 Create(IEnumerable<string> hostNames)
    {
        using var key = ECDsa.Create(ECCurve.NamedCurves.nistP256);
        var request = new CertificateRequest("CN=PosSaaS Cloud (development)", key, HashAlgorithmName.SHA256);
        var san = new SubjectAlternativeNameBuilder();
        san.AddDnsName("localhost");
        san.AddIpAddress(IPAddress.Loopback);
        foreach (var host in hostNames)
        {
            if (IPAddress.TryParse(host, out var ip))
            {
                san.AddIpAddress(ip);
            }
            else
            {
                san.AddDnsName(host);
            }
        }

        request.CertificateExtensions.Add(san.Build());
        request.CertificateExtensions.Add(new X509KeyUsageExtension(X509KeyUsageFlags.DigitalSignature, critical: true));
        request.CertificateExtensions.Add(new X509EnhancedKeyUsageExtension([new Oid("1.3.6.1.5.5.7.3.1")], critical: false));
        request.CertificateExtensions.Add(new X509BasicConstraintsExtension(false, false, 0, true));
        var now = DateTimeOffset.UtcNow;
        return request.CreateSelfSigned(now.AddMinutes(-5), now.AddYears(1));
    }
}

internal sealed class CliException(string message) : Exception(message)
{
    public CliException() : this("Argument invalide.") { }

    public CliException(string message, Exception innerException) : this(message) => _ = innerException;
}

internal sealed class Cli
{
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

    public Guid? Id(string name) => One(name) switch
    {
        null => null,
        var v when Guid.TryParseExact(v, "D", out var id) => id,
        _ => throw new CliException($"--{name} doit être un GUID."),
    };

    public string Name()
    {
        var name = Required("name").Trim();
        return name.Length is > 0 and <= 120 && !name.Any(char.IsControl) ? name : throw new CliException("Nom invalide (1 à 120 caractères).");
    }

    public static string ConnectionString(string variable) =>
        Environment.GetEnvironmentVariable(variable) is { Length: > 0 } value ? value : throw new CliException($"Variable d'environnement requise : {variable}");

    public static CloudDb Db(string variable = "POS_CLOUD_DB") =>
        new(new DbContextOptionsBuilder<CloudDb>().UseNpgsql(ConnectionString(variable)).Options);

    /// <summary>
    /// Opens the platform connection (POS_CLOUD_ADMIN_DB, required) and verifies it is the dedicated platform role:
    /// a user distinct from the runtime and migration users, BYPASSRLS (the runtime role sees no tenant data outside a
    /// tenant transaction), not superuser or owner, and holding exactly the grants of doc 16 (<see cref="PlatformRole"/>).
    /// </summary>
    public static async Task<CloudDb> PlatformDbAsync()
    {
        var variable = CloudSettings.AdminDb;
        var connection = ConnectionString(variable);
        var user = new Npgsql.NpgsqlConnectionStringBuilder(connection).Username;
        foreach (var other in new[] { CloudSettings.RuntimeDb, CloudSettings.MigrationDb })
        {
            if (Environment.GetEnvironmentVariable(other) is { Length: > 0 } value
                && string.Equals(new Npgsql.NpgsqlConnectionStringBuilder(value).Username, user, StringComparison.Ordinal))
            {
                throw new CliException($"{variable} : opération de plateforme refusée ; le rôle de plateforme doit être distinct de celui de {other}.");
            }
        }

        var db = Db(variable);
        try
        {
            var problems = await PlatformRole.CheckAsync(db, variable);
            if (problems.Count > 0)
            {
                throw new CliException(string.Join(" ", problems));
            }

            return db;
        }
        catch
        {
            await db.DisposeAsync();
            throw;
        }
    }

    /// <summary>Sibling names are unique ignoring case (ordinal, culture-independent), as in the management API.</summary>
    public static bool NameTaken(List<string> siblings, string name) =>
        siblings.Exists(n => string.Equals(n.Trim(), name.Trim(), StringComparison.OrdinalIgnoreCase));

    /// <summary>Records a platform (operator) action on a tenant in the security log: ids only, never codes, keys or addresses.</summary>
    public static void Audit(CloudDb db, string auditEvent, Guid organizationId, string details) =>
        Pos.Cloud.Identity.AuthAudit.Add(db, TimeProvider.System, auditEvent, null, null, organizationId: organizationId, details: details);

    public static string CertificatePassword() =>
        Environment.GetEnvironmentVariable("POS_CLOUD_CERT_PASSWORD") is { Length: >= 12 } value
            ? value
            : throw new CliException("Variable d'environnement requise : POS_CLOUD_CERT_PASSWORD (12 caractères minimum).");

    public static IPEndPoint ParseListen(string url)
    {
        if (!Uri.TryCreate(url, UriKind.Absolute, out var uri) || uri.Scheme != Uri.UriSchemeHttps || uri.AbsolutePath != "/")
        {
            throw new CliException("--listen doit être une adresse https://<ip>:<port> (HTTP non chiffré interdit).");
        }

        var host = uri.Host.Trim('[', ']');
        var ip = host == "localhost" ? IPAddress.Loopback : IPAddress.TryParse(host, out var parsed) ? parsed
            : throw new CliException("--listen doit utiliser une adresse IP.");
        return new IPEndPoint(ip, uri.Port);
    }
}
