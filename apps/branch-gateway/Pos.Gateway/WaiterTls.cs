using System.Formats.Asn1;
using System.Net;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using System.Text;

namespace Pos.Gateway;

/// <summary>
/// Phase 2.4E (doc 26, ADR-085): HTTPS that phones and tablets can trust. Tills pin the gateway's self-signed certificate
/// (port 7443, unchanged); a browser cannot. The gateway therefore keeps a local certification authority, created once
/// and protected like the TLS key (DPAPI), which:
///  - is name-constrained to private addresses (10/8, 172.16/12, 192.168/16, 169.254/16, 127/8), "localhost", the
///    machine's name and ".local": even if its key leaked, it could not impersonate a public site;
///  - signs a short-lived server certificate (397 days, the limit iOS and browsers accept) for the PC's current LAN
///    addresses, re-issued automatically when they change or near expiry, served on the waiter port (7445).
/// A phone installs the authority once (Android: CA certificate; iOS: configuration profile, then "full trust"),
/// checking its SHA-256 fingerprint against the one printed with the pairing code.
/// </summary>
public sealed class WaiterTls : IDisposable
{
    public const string CaFileName = "waiter-ca.pfx.dpapi";
    public const string CaPublicFileName = "waiter-ca.crt";
    public const string LeafFileName = "waiter-tls.pfx.dpapi";
    public static readonly TimeSpan LeafLifetime = TimeSpan.FromDays(397);
    private static readonly byte[] Entropy = "PosSaaS.Gateway.WaiterCa.v1"u8.ToArray();

    private readonly X509Certificate2 _ca;
    private readonly IReadOnlyList<string> _extraHosts;
    private readonly ILogger _logger;
    private readonly string _leafPath;
    private readonly object _gate = new();
    private X509Certificate2 _leaf;
    private X509Certificate2? _previous;
    private string _leafKey = "";

    private WaiterTls(X509Certificate2 ca, string dataDir, IReadOnlyList<string> extraHosts, ILogger logger)
    {
        _ca = ca;
        _extraHosts = extraHosts;
        _logger = logger;
        _leafPath = Path.Combine(dataDir, LeafFileName);
        CaPublic = X509CertificateLoader.LoadCertificate(ca.Export(X509ContentType.Cert));
        CaFingerprint = Convert.ToHexString(SHA256.HashData(CaPublic.RawData));
        // The same server certificate across restarts while it still fits (fewer surprises for browsers), else a new one.
        _leaf = LoadLeaf(out _leafKey) ?? Issue(out _leafKey);
    }

    /// <summary>The authority, without its private key (what phones download).</summary>
    public X509Certificate2 CaPublic { get; }

    /// <summary>SHA-256 of the authority's DER encoding (upper-case hex), shown with every pairing code.</summary>
    public string CaFingerprint { get; }

    /// <summary>The server certificate in use (Kestrel asks for it at every handshake).</summary>
    public X509Certificate2 Current
    {
        get
        {
            lock (_gate)
            {
                return _leaf;
            }
        }
    }

    /// <summary>The addresses the current server certificate covers.</summary>
    public IReadOnlyList<string> Addresses { get; private set; } = [];

    /// <summary>Groups of four for reading aloud: "AB12 CD34 …" (the first 16 bytes; the full value on the trust page).</summary>
    public static string ShortFingerprint(string hex) => string.Join(' ', hex[..32].Chunk(4).Select(c => new string(c)));

    public static WaiterTls LoadOrCreate(string dataDir, string branchName, IReadOnlyList<string> extraHosts, ILogger logger)
    {
        var path = Path.Combine(dataDir, CaFileName);
        if (!File.Exists(path))
        {
            using var created = CreateAuthority(branchName, extraHosts);
            var pfx = created.Export(X509ContentType.Pkcs12);
            File.WriteAllBytes(path, ProtectedData.Protect(pfx, Entropy, DataProtectionScope.CurrentUser));
            CryptographicOperations.ZeroMemory(pfx);
            logger.LogInformation("Created the local certification authority for waiter phones {CaFile}", path);
        }

        byte[] decrypted;
        try
        {
            decrypted = ProtectedData.Unprotect(File.ReadAllBytes(path), Entropy, DataProtectionScope.CurrentUser);
        }
        catch (CryptographicException ex)
        {
            throw new InvalidOperationException(
                $"Impossible de déchiffrer {path} : il a été créé par un autre compte Windows ou une autre machine. " +
                "Supprimez-le pour en créer un nouveau (les téléphones devront installer la nouvelle autorité).", ex);
        }

        try
        {
            var tls = new WaiterTls(X509CertificateLoader.LoadPkcs12(decrypted, password: null, X509KeyStorageFlags.Exportable), dataDir, extraHosts, logger);
            File.WriteAllBytes(Path.Combine(dataDir, CaPublicFileName), tls.CaPublic.Export(X509ContentType.Cert));
            return tls;
        }
        finally
        {
            CryptographicOperations.ZeroMemory(decrypted);
        }
    }

    /// <summary>Re-issues the server certificate when the LAN addresses changed or it expires within 30 days.</summary>
    public bool Refresh()
    {
        var key = AddressKey(out _);
        lock (_gate)
        {
            if (key == _leafKey && _leaf.NotAfter.ToUniversalTime() > DateTime.UtcNow.AddDays(30))
            {
                return false;
            }
        }

        var leaf = Issue(out var issuedKey);
        lock (_gate)
        {
            _previous?.Dispose(); // two rotations old: no handshake can still be using it
            _previous = _leaf;
            _leaf = leaf;
            _leafKey = issuedKey;
        }

        _logger.LogInformation("Waiter certificate re-issued for {Addresses}", string.Join(", ", Addresses));
        return true;
    }

    /// <summary>The PC's private IPv4 addresses on interfaces that are up (what phones on the LAN can reach).</summary>
    public static IReadOnlyList<IPAddress> LanAddresses()
    {
        var list = new List<IPAddress>();
        try
        {
            foreach (var nic in NetworkInterface.GetAllNetworkInterfaces())
            {
                if (nic.OperationalStatus != OperationalStatus.Up || nic.NetworkInterfaceType == NetworkInterfaceType.Loopback)
                {
                    continue;
                }

                list.AddRange(nic.GetIPProperties().UnicastAddresses.Select(u => u.Address)
                    .Where(a => a.AddressFamily == AddressFamily.InterNetwork && IsPrivate(a)));
            }
        }
        catch (NetworkInformationException)
        {
            // no interface information: loopback only
        }

        return list.Distinct().OrderBy(a => a.ToString(), StringComparer.Ordinal).ToList();
    }

    public static bool IsPrivate(IPAddress ip)
    {
        var b = ip.GetAddressBytes();
        return b.Length == 4 && (b[0] == 10 || b[0] == 172 && b[1] is >= 16 and <= 31 || b[0] == 192 && b[1] == 168 || b[0] == 169 && b[1] == 254 || b[0] == 127);
    }

    /// <summary>An Apple configuration profile installing the authority (iOS / iPadOS: Settings › Profile downloaded).</summary>
    public string MobileConfig(string branchName)
    {
        var id = CaFingerprint[..16].ToLowerInvariant();
        string Uuid(string salt) => new Guid(SHA256.HashData(Encoding.UTF8.GetBytes(salt + CaFingerprint))[..16]).ToString("D").ToUpperInvariant();
        var name = WebUtility.HtmlEncode($"Caisse {branchName}");
        return $"""
            <?xml version="1.0" encoding="UTF-8"?>
            <!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
            <plist version="1.0">
            <dict>
              <key>PayloadContent</key>
              <array>
                <dict>
                  <key>PayloadCertificateFileName</key><string>caisse-{id}.cer</string>
                  <key>PayloadContent</key><data>{Convert.ToBase64String(CaPublic.RawData)}</data>
                  <key>PayloadDescription</key><string>Autorité locale de la caisse (réseau de l'établissement uniquement).</string>
                  <key>PayloadDisplayName</key><string>{name} · autorité locale</string>
                  <key>PayloadIdentifier</key><string>com.possaas.waiter.ca.{id}</string>
                  <key>PayloadType</key><string>com.apple.security.root</string>
                  <key>PayloadUUID</key><string>{Uuid("cert")}</string>
                  <key>PayloadVersion</key><integer>1</integer>
                </dict>
              </array>
              <key>PayloadDisplayName</key><string>{name}</string>
              <key>PayloadDescription</key><string>Permet à ce téléphone d'ouvrir l'application serveur de la caisse en HTTPS.</string>
              <key>PayloadIdentifier</key><string>com.possaas.waiter.{id}</string>
              <key>PayloadRemovalDisallowed</key><false/>
              <key>PayloadType</key><string>Configuration</string>
              <key>PayloadUUID</key><string>{Uuid("profile")}</string>
              <key>PayloadVersion</key><integer>1</integer>
            </dict>
            </plist>
            """;
    }

    /// <summary>The saved server certificate, when it was issued by this authority for the current addresses and is not near expiry.</summary>
    private X509Certificate2? LoadLeaf(out string key)
    {
        key = AddressKey(out var addresses);
        if (!File.Exists(_leafPath))
        {
            return null;
        }

        byte[]? pfx = null;
        try
        {
            pfx = ProtectedData.Unprotect(File.ReadAllBytes(_leafPath), Entropy, DataProtectionScope.CurrentUser);
            var leaf = X509CertificateLoader.LoadPkcs12(pfx, password: null);
            var san = leaf.Extensions.OfType<X509SubjectAlternativeNameExtension>().SingleOrDefault();
            var covered = san?.EnumerateIPAddresses().Select(a => a.ToString()).ToHashSet(StringComparer.Ordinal) ?? [];
            var fits = leaf.Issuer == _ca.Subject && leaf.HasPrivateKey && leaf.NotAfter.ToUniversalTime() > DateTime.UtcNow.AddDays(30)
                && covered.SetEquals(addresses.Select(a => a.ToString()));
            if (!fits)
            {
                leaf.Dispose();
                return null;
            }

            Addresses = ["localhost", .. addresses.Select(a => a.ToString())];
            return leaf;
        }
        catch (CryptographicException)
        {
            return null; // unreadable (other account): a new one is issued
        }
        finally
        {
            if (pfx is not null)
            {
                CryptographicOperations.ZeroMemory(pfx);
            }
        }
    }

    private X509Certificate2 Issue(out string key)
    {
        key = AddressKey(out var addresses);
        using var leafKey = ECDsa.Create(ECCurve.NamedCurves.nistP256);
        var request = new CertificateRequest($"CN=Caisse {Environment.MachineName}", leafKey, HashAlgorithmName.SHA256);
        var san = new SubjectAlternativeNameBuilder();
        // Addresses only (phones reach the PC by IP): a renamed PC can never fall outside the authority's fixed constraints.
        san.AddDnsName("localhost");
        foreach (var ip in addresses)
        {
            san.AddIpAddress(ip);
        }

        request.CertificateExtensions.Add(san.Build());
        request.CertificateExtensions.Add(new X509BasicConstraintsExtension(false, false, 0, true));
        request.CertificateExtensions.Add(new X509KeyUsageExtension(X509KeyUsageFlags.DigitalSignature, critical: true));
        request.CertificateExtensions.Add(new X509EnhancedKeyUsageExtension([new Oid("1.3.6.1.5.5.7.3.1")], critical: false));
        request.CertificateExtensions.Add(new X509SubjectKeyIdentifierExtension(request.PublicKey, false));
        request.CertificateExtensions.Add(X509AuthorityKeyIdentifierExtension.CreateFromCertificate(_ca, includeKeyIdentifier: true, includeIssuerAndSerial: false));
        var now = DateTimeOffset.UtcNow;
        var notAfter = now + LeafLifetime < _ca.NotAfter ? now + LeafLifetime : new DateTimeOffset(_ca.NotAfter.ToUniversalTime().AddDays(-1));
        using var signed = request.Create(_ca, now.AddMinutes(-5), notAfter, RandomNumberGenerator.GetBytes(16).Select((b, i) => i == 0 ? (byte)(b & 0x7F | 0x01) : b).ToArray());
        using var withKey = signed.CopyWithPrivateKey(leafKey);
        // Through PKCS#12 so that Windows' TLS stack can use the key (an ephemeral key cannot serve a handshake).
        var pfx = withKey.Export(X509ContentType.Pkcs12);
        try
        {
            Addresses = ["localhost", .. addresses.Select(a => a.ToString())];
            try
            {
                File.WriteAllBytes(_leafPath, ProtectedData.Protect(pfx, Entropy, DataProtectionScope.CurrentUser));
            }
            catch (IOException ex)
            {
                _logger.LogWarning(ex, "Could not save the waiter certificate (a new one will be issued at the next start)");
            }

            return X509CertificateLoader.LoadPkcs12(pfx, password: null);
        }
        finally
        {
            CryptographicOperations.ZeroMemory(pfx);
        }
    }

    private string AddressKey(out List<IPAddress> addresses)
    {
        addresses = [IPAddress.Loopback, .. LanAddresses().Where(a => !IPAddress.IsLoopback(a))];
        foreach (var host in _extraHosts)
        {
            if (IPAddress.TryParse(host, out var ip) && IsPrivate(ip) && !addresses.Contains(ip))
            {
                addresses.Add(ip);
            }
        }

        return string.Join(',', addresses.Select(a => a.ToString()));
    }

    /// <summary>Machine name, "&lt;machine&gt;.local" and the configured host names that the authority's constraints allow.</summary>
    private static IEnumerable<string> DnsNames(IReadOnlyList<string> extraHosts)
    {
        var machine = Environment.MachineName.ToLowerInvariant();
        yield return machine;
        yield return machine + ".local";
        foreach (var host in extraHosts.Where(h => !IPAddress.TryParse(h, out _)).Select(h => h.Trim().ToLowerInvariant()).Distinct())
        {
            if (host.Length > 0 && host != machine && host != machine + ".local" && host != "localhost")
            {
                yield return host;
            }
        }
    }

    private static X509Certificate2 CreateAuthority(string branchName, IReadOnlyList<string> extraHosts)
    {
        using var key = ECDsa.Create(ECCurve.NamedCurves.nistP256);
        var label = new string((branchName ?? "").Where(c => !char.IsControl(c) && c is not (',' or '=' or '+' or '"' or '\\' or '<' or '>' or ';')).ToArray()).Trim();
        var request = new CertificateRequest($"CN=Caisse {(label.Length > 0 ? label : Environment.MachineName)} - autorite locale, O=PosSaaS", key, HashAlgorithmName.SHA256);
        request.CertificateExtensions.Add(new X509BasicConstraintsExtension(true, true, 0, true));
        request.CertificateExtensions.Add(new X509KeyUsageExtension(X509KeyUsageFlags.KeyCertSign | X509KeyUsageFlags.CrlSign, critical: true));
        request.CertificateExtensions.Add(new X509SubjectKeyIdentifierExtension(request.PublicKey, false));
        request.CertificateExtensions.Add(NameConstraints(["localhost", "local", .. DnsNames(extraHosts)]));
        var now = DateTimeOffset.UtcNow;
        return request.CreateSelfSigned(now.AddMinutes(-5), now.AddYears(10));
    }

    /// <summary>RFC 5280 name constraints: only private IPv4 ranges and the listed DNS names (and their sub-domains).</summary>
    internal static X509Extension NameConstraints(IEnumerable<string> dnsNames)
    {
        (byte[] Net, byte[] Mask)[] ranges =
        [
            ([10, 0, 0, 0], [255, 0, 0, 0]),
            ([172, 16, 0, 0], [255, 240, 0, 0]),
            ([192, 168, 0, 0], [255, 255, 0, 0]),
            ([169, 254, 0, 0], [255, 255, 0, 0]),
            ([127, 0, 0, 0], [255, 0, 0, 0]),
        ];
        var writer = new AsnWriter(AsnEncodingRules.DER);
        using (writer.PushSequence())
        {
            using (writer.PushSequence(new Asn1Tag(TagClass.ContextSpecific, 0, isConstructed: true)))
            {
                foreach (var dns in dnsNames.Distinct(StringComparer.OrdinalIgnoreCase))
                {
                    using (writer.PushSequence())
                    {
                        writer.WriteCharacterString(UniversalTagNumber.IA5String, dns, new Asn1Tag(TagClass.ContextSpecific, 2));
                    }
                }

                foreach (var (net, mask) in ranges)
                {
                    using (writer.PushSequence())
                    {
                        writer.WriteOctetString([.. net, .. mask], new Asn1Tag(TagClass.ContextSpecific, 7));
                    }
                }
            }
        }

        return new X509Extension("2.5.29.30", writer.Encode(), critical: true);
    }

    public void Dispose()
    {
        _ca.Dispose();
        CaPublic.Dispose();
        lock (_gate)
        {
            _leaf.Dispose();
            _previous?.Dispose();
        }
    }
}
