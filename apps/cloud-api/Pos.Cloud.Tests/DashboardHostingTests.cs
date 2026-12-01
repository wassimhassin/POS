using System.Net;
using System.Text;

namespace Pos.Cloud.Tests;

/// <summary>Phase 2.2C: the Owner Dashboard build is served under /app, and nothing else becomes anonymous.</summary>
public sealed class DashboardHostingTests : IAsyncLifetime
{
    private readonly string _dashboard = CreateDashboard();
    private readonly CloudProcess _cloud;

    public DashboardHostingTests() => _cloud = new CloudProcess().WithEnvironment("POS_CLOUD_DASHBOARD_DIR", _dashboard);

    public Task InitializeAsync() => _cloud.StartAsync();

    public async Task DisposeAsync()
    {
        await _cloud.DisposeAsync();
        Directory.Delete(_dashboard, recursive: true);
    }

    /// <summary>A minimal dashboard build (index.html + one hashed asset), shaped like the vite output.</summary>
    private static string CreateDashboard()
    {
        var dir = Path.Combine(Path.GetTempPath(), "pos-dashboard-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(Path.Combine(dir, "assets"));
        File.WriteAllText(Path.Combine(dir, "index.html"), "<!doctype html><title>Tableau de bord</title><div id=root></div>");
        File.WriteAllText(Path.Combine(dir, "assets", "index-abc.js"), "console.log(1)");
        return dir;
    }

    [Fact]
    public async Task The_owner_dashboard_is_served_under_app_without_opening_any_other_path()
    {
        using var anonymous = _cloud.Http();

        // The SPA shell is public, with strict headers; client-side routes get the shell.
        foreach (var path in new[] { "app", "app/", "app/produits" })
        {
            var page = await anonymous.GetAsync(path);
            Assert.Equal(HttpStatusCode.OK, page.StatusCode);
            Assert.Contains("Tableau de bord", await page.Content.ReadAsStringAsync(), StringComparison.Ordinal);
            Assert.StartsWith("default-src 'self'", Assert.Single(page.Headers.GetValues("Content-Security-Policy")), StringComparison.Ordinal);
            Assert.Equal("DENY", Assert.Single(page.Headers.GetValues("X-Frame-Options")));
            Assert.Equal("nosniff", Assert.Single(page.Headers.GetValues("X-Content-Type-Options")));
        }

        var asset = await anonymous.GetAsync("app/assets/index-abc.js");
        Assert.Equal(HttpStatusCode.OK, asset.StatusCode);
        Assert.Contains("immutable", asset.Headers.CacheControl?.ToString(), StringComparison.Ordinal);
        Assert.Equal(HttpStatusCode.NotFound, (await anonymous.GetAsync("app/assets/missing.js")).StatusCode);
        using var post = new StringContent("{}", Encoding.UTF8, "application/json");
        Assert.Equal(HttpStatusCode.MethodNotAllowed, (await anonymous.PostAsync("app/produits", post)).StatusCode);

        // Everything else keeps deny-by-default and the JSON error envelope.
        foreach (var path in new[] { "index.html", "application", "assets/index-abc.js", "v1/me" })
        {
            var denied = await anonymous.GetAsync(path);
            Assert.Equal(HttpStatusCode.Unauthorized, denied.StatusCode);
            Assert.Contains("\"code\":\"unauthorized\"", await denied.Content.ReadAsStringAsync(), StringComparison.Ordinal);
        }
    }
}
