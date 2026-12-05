using System.Globalization;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Pos.Cloud;
using Pos.Cloud.Billing;
using Pos.Sync;

/// <summary>
/// Platform billing administration (doc 30 §7): customers, plans, add-ons, subscriptions, invoices, manual payments,
/// suspensions, device revocations and reminders. Requires POS_CLOUD_ADMIN_DB (the dedicated platform role, doc 16) and
/// names the operator (--operator, default: the OS user) in every audit row. Never exposed over HTTP.
/// </summary>
internal static class BillingCli
{
    public static readonly IReadOnlySet<string> Commands = new HashSet<string>(StringComparer.Ordinal)
    {
        "plans", "plan-set", "addons", "addon-set", "customers", "subscription", "subscription-set", "subscription-suspend", "subscription-resume",
        "subscription-cancel", "request-apply", "invoice-create", "payment-confirm", "invoice-void", "terminal-revoke", "billing-reminders",
    };

    public static async Task<int> RunAsync(string command, Cli options, ILoggerFactory loggerFactory)
    {
        var problems = new List<string>();
        var auth = CloudSettings.LoadAuth(Environment.GetEnvironmentVariable, problems) ?? throw new CliException(string.Join(" ", problems));
        await (await Cli.PlatformDbAsync()).DisposeAsync(); // checks the platform role first
        await using var app = CloudHost.Build(Cli.ConnectionString(CloudSettings.AdminDb), auth, loggerFactory, kestrel: null, backgroundMail: false);
        await using var scope = app.Services.CreateAsyncScope();
        var admin = scope.ServiceProvider.GetRequiredService<BillingAdmin>();
        var op = options.One("operator") is { Length: > 0 } o ? o.Trim() : Environment.UserName;
        var ct = CancellationToken.None;
        try
        {
            switch (command)
            {
                case "plans":
                    foreach (var p in await admin.PlansAsync(ct))
                    {
                        Console.WriteLine($"{p.Code} name=\"{p.Name}\" status={p.Status} public={p.Public} monthly_minor={p.MonthlyMinor} annual_minor={p.AnnualMinor} "
                            + $"businesses={p.IncludedBusinesses}/{p.MaxBusinesses} branches={p.IncludedBranches}/{p.MaxBranches} tills={p.TerminalsPerBranch} phones={p.WaiterPhonesPerBranch} "
                            + $"features={string.Join(",", EntitlementRules.ParseFeatures(p.Features))} trial_days={p.TrialDays} grace_days={p.PaymentGraceDays} offline_hours={p.OfflineGraceHours}");
                    }

                    return 0;

                case "plan-set":
                {
                    var p = await admin.SetPlanAsync(new BillingAdmin.PlanInput(options.Required("code"), options.One("name"), options.One("description"), Long(options, "monthly-minor"),
                        Long(options, "annual-minor"), Int(options, "businesses"), Int(options, "branches"), Int(options, "tills"), Int(options, "phones"), Int(options, "max-businesses"),
                        Int(options, "max-branches"), Long(options, "extra-business-minor"), Long(options, "extra-branch-minor"), Long(options, "extra-till-minor"), List(options, "features"),
                        Int(options, "trial-days"), Int(options, "grace-days"), Int(options, "offline-hours"), Int(options, "warn-days"), Bool(options, "public"), options.One("retire") == "true"), op, ct);
                    Console.WriteLine($"plan={p.Code}\nversion={p.Version}\nstatus={p.Status}");
                    return 0;
                }

                case "addons":
                    foreach (var a in await admin.AddonsAsync(ct))
                    {
                        Console.WriteLine($"{a.Code} name=\"{a.Name}\" kind={a.Kind} price_minor={a.PriceMinor} status={a.Status}");
                    }

                    return 0;

                case "addon-set":
                {
                    var a = await admin.SetAddonAsync(options.Required("code"), options.One("name"), options.One("description"), options.One("kind"), Long(options, "price-minor"),
                        options.One("retire") == "true", op, ct);
                    Console.WriteLine($"addon={a.Code}\nversion={a.Version}");
                    return 0;
                }

                case "customers":
                    foreach (var c in await admin.CustomersAsync(op, ct))
                    {
                        Console.WriteLine($"{c.OrganizationId:D} name=\"{c.Name}\" plan={c.Plan} state={c.State} period_end={c.PeriodEnd:O} valid_until={c.ValidUntil:O} "
                            + $"branches={c.Branches} open_requests={c.OpenRequests} unpaid_invoices={c.IssuedInvoices}");
                    }

                    return 0;

                case "subscription":
                    Console.WriteLine(await admin.DescribeAsync(Org(options), ct));
                    return 0;

                case "subscription-set":
                {
                    var e = await admin.SetSubscriptionAsync(Org(options), new BillingAdmin.SubscriptionInput(options.One("plan"), options.One("interval"), Int(options, "extra-businesses"),
                        Int(options, "extra-branches"), Int(options, "extra-tills"), Int(options, "tills-per-branch"), Int(options, "phones-per-branch"), Int(options, "grace-days"),
                        Int(options, "offline-hours"), options.One("features") is "plan" ? null : List(options, "features"), options.One("features") == "plan",
                        options.One("period-end") is { } end ? DateTimeOffset.Parse(end, CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal) : null), op, ct);
                    Print(e);
                    return 0;
                }

                case "subscription-suspend":
                    Print(await admin.SuspendAsync(Org(options), options.Required("reason"), op, ct));
                    return 0;

                case "subscription-resume":
                    Print(await admin.ResumeAsync(Org(options), op, ct));
                    return 0;

                case "subscription-cancel":
                    Print(await admin.CancelAsync(Org(options), op, ct));
                    return 0;

                case "request-apply":
                    foreach (var i in await admin.ApplyRequestAsync(Org(options), options.Id("request") ?? throw new CliException("Option requise : --request"), op, ct))
                    {
                        Console.WriteLine($"invoice={i.Number} kind={i.Kind} total_minor={i.TotalMinor}");
                    }

                    return 0;

                case "invoice-create":
                {
                    var addons = List(options, "addons")?.Select(x => x.Split('=')).Select(x => new AddonQuantity(x[0], x.Length > 1 && int.TryParse(x[1], out var q) ? q : 1)).ToList() ?? [];
                    var i = await admin.InvoiceAsync(Org(options), options.One("kind") ?? "period", addons, op, ct);
                    Console.WriteLine($"invoice={i.Number}\ntotal_minor={i.TotalMinor}\ndue_at={i.DueAt:O}");
                    return 0;
                }

                case "payment-confirm":
                {
                    var e = await admin.ConfirmPaymentAsync(Org(options), Int(options, "invoice") ?? throw new CliException("Option requise : --invoice"), options.Required("method"),
                        options.Required("reference"), Long(options, "amount-minor") ?? throw new CliException("Option requise : --amount-minor (millimes)"),
                        options.One("received-at") is { } at ? DateTimeOffset.Parse(at, CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal) : null, op, ct);
                    Print(e);
                    return 0;
                }

                case "invoice-void":
                    await admin.VoidInvoiceAsync(Org(options), Int(options, "invoice") ?? throw new CliException("Option requise : --invoice"), op, ct);
                    Console.WriteLine("voided=1");
                    return 0;

                case "terminal-revoke":
                {
                    var done = await admin.RevokeTerminalAsync(Org(options), options.Id("branch") ?? throw new CliException("Option requise : --branch"),
                        (options.Id("terminal") ?? throw new CliException("Option requise : --terminal")).ToString("D"), op, ct);
                    Console.WriteLine(done ? "revoked=1" : "revoked=0");
                    return 0;
                }

                case "billing-reminders":
                    Console.WriteLine($"reminders_sent={await admin.RemindersAsync(ct)}");
                    return 0;

                default:
                    throw new CliException($"Commande inconnue : {command}");
            }
        }
        catch (CloudException ex)
        {
            Console.Error.WriteLine($"{ex.Code}: {ex.Message}");
            return 2;
        }
    }

    private static Guid Org(Cli options) => options.Id("org") ?? throw new CliException("Option requise : --org");

    private static int? Int(Cli options, string name) => options.One(name) is { } v
        ? int.TryParse(v, NumberStyles.Integer, CultureInfo.InvariantCulture, out var i) ? i : throw new CliException($"--{name} : entier attendu.") : null;

    private static long? Long(Cli options, string name) => options.One(name) is { } v
        ? long.TryParse(v, NumberStyles.Integer, CultureInfo.InvariantCulture, out var i) ? i : throw new CliException($"--{name} : entier attendu (millimes).") : null;

    private static bool? Bool(Cli options, string name) => options.One(name) is { } v ? v == "true" : null;

    private static List<string>? List(Cli options, string name) => options.One(name) is { } v
        ? [.. v.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)] : null;

    private static void Print(Entitlement e) =>
        Console.WriteLine($"plan={e.PlanCode}\ninterval={e.Interval}\nstate={e.State}\nperiod_end={e.PeriodEnd:O}\nvalid_until={e.ValidUntil:O}\n"
            + $"max_businesses={e.MaxBusinesses}\nmax_branches={e.MaxBranches}\ntills_per_branch={e.TerminalsPerBranch}\nphones_per_branch={e.WaiterPhonesPerBranch}\nfeatures={string.Join(",", e.Features)}");
}
