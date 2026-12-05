using System.Globalization;
using System.Threading.RateLimiting;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.OpenApi;
using Microsoft.AspNetCore.Hosting.Server;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.AspNetCore.Server.Kestrel.Core;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;
using Microsoft.OpenApi;
using Pos.Cloud.Identity;
using Pos.Sync;

namespace Pos.Cloud;

/// <summary>The cloud web host: services and pipeline, shared by <c>run</c> and <c>openapi</c>.</summary>
internal static class CloudHost
{
    /// <param name="kestrel">Listener configuration; <c>null</c> = no network at all (a no-op server, for <c>openapi</c>).</param>
    /// <param name="backgroundMail">true for the server (mails queued, sent by a background dispatcher); false for CLI commands (sent inline).</param>
    public static WebApplication Build(string connectionString, AuthSettings auth, ILoggerFactory loggerFactory, Action<KestrelServerOptions>? kestrel, bool backgroundMail = true)
    {
        var builder = WebApplication.CreateBuilder(new WebApplicationOptions { Args = [], ContentRootPath = AppContext.BaseDirectory });
        builder.Configuration.Sources.Clear(); // explicit configuration only: nothing can add a plain-HTTP listener
        builder.Logging.ClearProviders();
        builder.Services.AddSingleton(loggerFactory);
        builder.WebHost.ConfigureKestrel(k =>
        {
            k.AddServerHeader = false;
            k.Limits.MaxRequestBodySize = SyncProtocol.MaxBodyBytes;
            k.Limits.MaxRequestHeadersTotalSize = 16 * 1024;
            kestrel?.Invoke(k);
        });

        builder.Services.ConfigureHttpJsonOptions(o =>
        {
            var strict = SyncProtocol.Json;
            o.SerializerOptions.UnmappedMemberHandling = strict.UnmappedMemberHandling;
            o.SerializerOptions.RespectNullableAnnotations = strict.RespectNullableAnnotations;
            o.SerializerOptions.RespectRequiredConstructorParameters = strict.RespectRequiredConstructorParameters;
            o.SerializerOptions.NumberHandling = strict.NumberHandling;
            o.SerializerOptions.MaxDepth = strict.MaxDepth;
        });
        builder.Services.Configure<RouteHandlerOptions>(o => o.ThrowOnBadRequest = true);

        builder.Services.AddSingleton(TimeProvider.System);
        builder.Services.AddDbContext<CloudDb>(o => o.UseNpgsql(connectionString));
        builder.Services.AddScoped<SyncService>();
        builder.Services.AddScoped<GatewayRegistration>();

        // Cloud users: Identity (users, password hashing, lockout, security stamp) + server-side sessions.
        builder.Services.AddSingleton(auth);
        builder.Services.AddSingleton(auth.Keys);
        builder.Services.AddSingleton<IMailTransport>(auth.Mail.Smtp is { } smtp
            ? new SmtpTransport(smtp, auth.Mail.From)
            : new PickupDirectoryTransport(auth.Mail.PickupDirectory!, auth.Mail.From));
        builder.Services.AddSingleton<MailDelivery>();
        if (backgroundMail)
        {
            builder.Services.AddSingleton<QueuedMailer>();
            builder.Services.AddSingleton<IAuthMailer>(sp => sp.GetRequiredService<QueuedMailer>());
            builder.Services.AddHostedService<MailDispatcher>();
            builder.Services.AddHostedService<AuthMaintenance>();
            builder.Services.AddHostedService<Billing.BillingReminderWorker>(); // Phase 2.5
        }
        else
        {
            builder.Services.AddSingleton<IAuthMailer, DirectMailer>();
        }
        builder.Services.AddScoped<SessionService>();
        builder.Services.AddScoped<AuthService>();
        builder.Services.AddScoped<OrganizationAccess>();
        builder.Services.AddScoped<MembershipService>();
        builder.Services.AddScoped<StructureService>();
        builder.Services.AddScoped<Catalog.CatalogService>();
        builder.Services.AddScoped<Staff.StaffService>();
        builder.Services.AddScoped<Qr.QrService>();
        builder.Services.AddScoped<Stock.StockCloud>();
        builder.Services.AddScoped<Sales.SalesAnalytics>();
        builder.Services.AddScoped<Sales.DashboardService>();
        // Phase 2.5 (doc 30): subscriptions, entitlements, licenses, manual billing.
        builder.Services.AddSingleton(Billing.BillingSettings.FromEnvironment(Environment.GetEnvironmentVariable));
        builder.Services.AddSingleton<Billing.IBillingProvider, Billing.ManualBillingProvider>();
        builder.Services.AddScoped<Billing.EntitlementService>();
        builder.Services.AddScoped<Billing.BillingReminders>();
        builder.Services.AddScoped<Billing.LicenseIssuer>();
        builder.Services.AddScoped<Billing.SubscriptionService>();
        builder.Services.AddScoped<Billing.TerminalRevocations>();
        builder.Services.AddScoped<Billing.BillingAdmin>();
        builder.Services.AddSingleton<Qr.QrSignals>();
        builder.Services.AddIdentityCore<CloudUser>(o =>
            {
                // Length over composition rules (NIST SP 800-63B); upper bound in AuthService (hashing cost).
                o.Password.RequiredLength = 12;
                o.Password.RequiredUniqueChars = 5;
                o.Password.RequireDigit = false;
                o.Password.RequireLowercase = false;
                o.Password.RequireUppercase = false;
                o.Password.RequireNonAlphanumeric = false;
                o.User.RequireUniqueEmail = true;
                o.SignIn.RequireConfirmedEmail = true;
                o.Lockout.AllowedForNewUsers = true;
                o.Lockout.MaxFailedAccessAttempts = 5;
                o.Lockout.DefaultLockoutTimeSpan = TimeSpan.FromMinutes(15);
            })
            .AddEntityFrameworkStores<CloudDb>();

        builder.Services.AddAuthentication()
            .AddScheme<AuthenticationSchemeOptions, GatewaySignatureHandler>(SyncProtocol.GatewayScheme, null)
            .AddScheme<AuthenticationSchemeOptions, ReportKeyHandler>(SyncProtocol.ReportScheme, null)
            .AddScheme<AuthenticationSchemeOptions, SessionHandler>(SessionService.Scheme, null);
        var authorization = builder.Services.AddAuthorizationBuilder();
        AuthApi.AddPolicies(authorization);
        authorization
            .AddPolicy(CloudApi.GatewayPolicy, p => p.AddAuthenticationSchemes(SyncProtocol.GatewayScheme).RequireAuthenticatedUser())
            .AddPolicy(CloudApi.ReportPolicy, p => p.AddAuthenticationSchemes(SyncProtocol.ReportScheme).RequireAuthenticatedUser())
            // Deny by default: an endpoint without an explicit policy or AllowAnonymous requires authentication.
            .SetFallbackPolicy(new AuthorizationPolicyBuilder(SyncProtocol.GatewayScheme, SyncProtocol.ReportScheme).RequireAuthenticatedUser().Build());
        builder.Services.AddRateLimiter(o =>
        {
            o.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
            o.OnRejected = (context, _) =>
            {
                if (context.Lease.TryGetMetadata(MetadataName.RetryAfter, out var retryAfter))
                {
                    context.HttpContext.Response.Headers.RetryAfter = ((int)Math.Ceiling(retryAfter.TotalSeconds)).ToString(CultureInfo.InvariantCulture);
                }

                return ValueTask.CompletedTask; // the body is the status-code page (CloudError envelope)
            };
            // Per IP, on top of the per-account lockout and per-account mail budget.
            o.AddPolicy(AuthApi.AuthRateLimit, http => RateLimitPartition.GetFixedWindowLimiter(
                http.Connection.RemoteIpAddress?.ToString() ?? "?", _ => new FixedWindowRateLimiterOptions { PermitLimit = 20, Window = TimeSpan.FromMinutes(1) }));
            o.AddPolicy(AuthApi.MailRateLimit, http => RateLimitPartition.GetFixedWindowLimiter(
                http.Connection.RemoteIpAddress?.ToString() ?? "?", _ => new FixedWindowRateLimiterOptions { PermitLimit = 10, Window = TimeSpan.FromMinutes(1) }));
            o.AddPolicy(AuthApi.ManageRateLimit, http => RateLimitPartition.GetFixedWindowLimiter(
                http.Connection.RemoteIpAddress?.ToString() ?? "?", _ => new FixedWindowRateLimiterOptions { PermitLimit = 60, Window = TimeSpan.FromMinutes(1) }));
            o.AddPolicy(CloudApi.RegisterRateLimit, http => RateLimitPartition.GetFixedWindowLimiter(
                http.Connection.RemoteIpAddress?.ToString() ?? "?", _ => new FixedWindowRateLimiterOptions { PermitLimit = 10, Window = TimeSpan.FromMinutes(1) }));
            // Phase 2.4F customer QR: a café's customers share its public IP, so the per-IP budget is generous; submissions
            // are limited per guest session (cookie) on top, and by the pending cap in QrService.
            o.AddPolicy(Qr.QrApi.PublicRateLimit, http => RateLimitPartition.GetFixedWindowLimiter(
                http.Connection.RemoteIpAddress?.ToString() ?? "?", _ => new FixedWindowRateLimiterOptions { PermitLimit = 600, Window = TimeSpan.FromMinutes(1) }));
            o.AddPolicy(Qr.QrApi.OrderRateLimit, http => RateLimitPartition.GetFixedWindowLimiter(
                http.Request.Cookies[Qr.QrService.CookieName] is { Length: > 0 } guest ? "s:" + Qr.QrService.HashToken(guest) : "ip:" + (http.Connection.RemoteIpAddress?.ToString() ?? "?"),
                _ => new FixedWindowRateLimiterOptions { PermitLimit = 10, Window = TimeSpan.FromMinutes(1) }));
        });

        builder.Services.AddOpenApi(CloudOpenApi.DocumentName, CloudOpenApi.Configure);
        if (kestrel is null)
        {
            builder.Services.AddSingleton<IServer, NoListenerServer>();
        }

        return builder.Build();
    }

    public static bool UsePipeline(WebApplication app, bool exposeOpenApi, string? dashboardDirectory = null, string? qrDirectory = null)
    {
        ArgumentNullException.ThrowIfNull(app);
        var dashboard = UseDashboard(app, dashboardDirectory, DashboardPath, DashboardCsp);
        UseDashboard(app, qrDirectory, QrPath, QrCsp);
        app.UseStatusCodePages(CloudApi.WriteStatusCodeError);
        app.Use(CloudApi.HandleErrors);
        app.Use((http, next) => AuthApi.GuardAsync(http, next, http.RequestServices.GetRequiredService<AuthSettings>()));
        app.UseRateLimiter();
        app.UseAuthentication();
        app.UseAuthorization();
        CloudApi.Map(app);
        if (exposeOpenApi)
        {
            // Public contract only (see CloudOpenApi); opt-in so a production host does not advertise its surface by default.
            app.MapOpenApi(CloudOpenApi.Route).AllowAnonymous();
        }

        return dashboard;
    }

    /// <summary>The URL prefix of the Owner Dashboard (Phase 2.2C).</summary>
    public const string DashboardPath = "/app";

    /// <summary>Phase 2.4F: the customer QR ordering page; a table's code is the next segment (<c>/q/{code}</c>).</summary>
    public const string QrPath = "/q";

    /// <summary>
    /// Phase 2.2C: serves the Owner Dashboard (static build) under /app on the API's own origin, which its session cookie
    /// requires (__Host-, SameSite=Strict, Origin check). Registered before authentication: only these public static files
    /// and the client-side routes under /app are anonymous; every other path keeps deny-by-default and its JSON errors.
    /// Returns false (nothing served) when the directory has no index.html.
    /// </summary>
    private const string DashboardCsp = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; "
        + "font-src https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'";

    /// <summary>The customer page bundles its typefaces (no third party at all) and posts no form.</summary>
    private const string QrCsp = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data:; "
        + "connect-src 'self'; manifest-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";

    private static bool UseDashboard(WebApplication app, string? directory, string prefix, string csp)
    {
        if (string.IsNullOrWhiteSpace(directory) || !File.Exists(Path.Combine(directory, "index.html")))
        {
            return false;
        }

        var files = new Microsoft.Extensions.FileProviders.PhysicalFileProvider(Path.GetFullPath(directory));
        app.UseWhen(http => http.Request.Path.StartsWithSegments(prefix, StringComparison.Ordinal), branch =>
        {
            branch.Use((http, next) =>
            {
                var h = http.Response.Headers;
                h.ContentSecurityPolicy = csp;
                h.XContentTypeOptions = "nosniff";
                h.XFrameOptions = "DENY";
                h["Referrer-Policy"] = "no-referrer";
                if (!HttpMethods.IsGet(http.Request.Method) && !HttpMethods.IsHead(http.Request.Method))
                {
                    http.Response.StatusCode = StatusCodes.Status405MethodNotAllowed;
                    return Task.CompletedTask;
                }

                return next();
            });
            branch.UseStaticFiles(new StaticFileOptions
            {
                FileProvider = files,
                RequestPath = prefix,
                OnPrepareResponse = ctx => ctx.Context.Response.Headers.CacheControl =
                    ctx.File.Name.Equals("index.html", StringComparison.OrdinalIgnoreCase) ? "no-cache" : "public, max-age=31536000, immutable",
            });
            // Client-side routes (and /app itself): the SPA shell. Missing assets (a dot in the last segment) stay 404.
            branch.Run(async http =>
            {
                var last = http.Request.Path.Value?.Split('/')[^1] ?? "";
                if (last.Contains('.', StringComparison.Ordinal))
                {
                    http.Response.StatusCode = StatusCodes.Status404NotFound;
                    return;
                }

                http.Response.ContentType = "text/html; charset=utf-8";
                http.Response.Headers.CacheControl = "no-cache";
                await http.Response.SendFileAsync(files.GetFileInfo("index.html"));
            });
        });
        return true;
    }

    /// <summary>The OpenAPI 3.1 document as JSON, generated from endpoint metadata (the host must be started).</summary>
    public static async Task<string> OpenApiJsonAsync(WebApplication app)
    {
        ArgumentNullException.ThrowIfNull(app);
        var provider = app.Services.GetRequiredKeyedService<IOpenApiDocumentProvider>(CloudOpenApi.DocumentName);
        var document = await provider.GetOpenApiDocumentAsync();
        using var stream = new MemoryStream();
        await document.SerializeAsJsonAsync(stream, OpenApiSpecVersion.OpenApi3_1);
        return System.Text.Encoding.UTF8.GetString(stream.ToArray()).ReplaceLineEndings("\n").TrimEnd() + "\n";
    }
}

/// <summary>
/// Lets the host start (which wires endpoints into routing and the API explorer) without opening any socket.
/// Used only to generate the OpenAPI document, as the framework's build-time generator does.
/// </summary>
internal sealed class NoListenerServer : IServer
{
    public IFeatureCollection Features { get; } = new FeatureCollection();

    public Task StartAsync<TContext>(IHttpApplication<TContext> application, CancellationToken cancellationToken)
        where TContext : notnull => Task.CompletedTask;

    public Task StopAsync(CancellationToken cancellationToken) => Task.CompletedTask;

    public void Dispose()
    {
    }
}
