using System.Globalization;
using System.Reflection;
using Microsoft.Win32;
using Pos.Core.Gateway;
using Pos.Core.Setup;

namespace Pos.Desktop;

/// <summary>
/// Phase 2.3: how this POS was installed. Setup.exe writes HKLM\SOFTWARE\PosSaaS\Caisse (Mode=business, CloudUrl,
/// GatewayPort); only an administrator can change it. Without that key (developer workstation) the POS runs in development
/// mode. Debug builds also accept POS_MODE / POS_CLOUD_URL for the test harness; release builds ignore them, so business
/// mode cannot be switched off by a user environment variable. No credential is ever read from here.
/// </summary>
internal static class PosInstallation
{
    public const string RegistryKey = @"SOFTWARE\PosSaaS\Caisse";

    public static SetupOptions Resolve()
    {
        string? mode = null;
        string? cloudUrl = null;
        var port = GatewayProtocol.DefaultPort;
        using (var key = Registry.LocalMachine.OpenSubKey(RegistryKey))
        {
            if (key is not null)
            {
                mode = key.GetValue("Mode") as string;
                cloudUrl = key.GetValue("CloudUrl") as string;
                if (key.GetValue("GatewayPort") is int p and > 0 and < 65536)
                {
                    port = p;
                }
            }
        }

#if DEBUG
        mode = Environment.GetEnvironmentVariable("POS_MODE") ?? mode;
        cloudUrl = Environment.GetEnvironmentVariable("POS_CLOUD_URL") ?? cloudUrl;
        if (int.TryParse(Environment.GetEnvironmentVariable("POS_GATEWAY_PORT"), NumberStyles.None, CultureInfo.InvariantCulture, out var envPort) && envPort is > 0 and < 65536)
        {
            port = envPort;
        }
#endif

        var version = Assembly.GetExecutingAssembly().GetCustomAttribute<AssemblyInformationalVersionAttribute>()?.InformationalVersion.Split('+')[0] ?? "?";
        return new SetupOptions(mode == PosModes.Business ? PosModes.Business : PosModes.Development, port,
            string.IsNullOrWhiteSpace(cloudUrl) ? null : cloudUrl.Trim(), version);
    }
}
