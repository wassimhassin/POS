# 21 — Windows installer and first-run setup (Phase 2.3)

A single **Setup.exe** installs a PosSaaS till on a standard Windows 10/11 PC or a touchscreen POS terminal:
- the Windows POS (self-contained .NET 10, packaged React UI);
- the branch gateway as a Windows service;
- the Microsoft Edge WebView2 Runtime, only if it is missing.

On first start, the POS opens a **setup wizard**. The wizard activates the till with a one-time code and pairs it
securely. It then runs the first catalog and staff synchronization, configures the printers, and ends on the staff PIN
screen.

Decisions: ADR-053…058. Builds on:
- doc 06 (gateway, enrollment);
- doc 07 and doc 19 (cloud link, catalog synchronization);
- doc 13 (WebView2 hardening);
- doc 20 (staff PIN).

**Not in this phase:**
- a production code-signing certificate (signing is prepared and tested only up to the command line);
- automatic updates (each version is a new Setup.exe; upgrades are in place);
- an offline WebView2 installer (the evergreen bootstrapper needs Internet when WebView2 is missing);
- Arabic and English UI (shown as "Bientôt disponible");
- per-terminal hardware profiles (cash drawer, customer display).

---

## 1. What Setup.exe installs

| Item | Where | Upgrade | Uninstall |
|---|---|---|---|
| POS | `C:\Program Files\PosSaaS\Caisse` (self-contained) | replaced | removed |
| Gateway | `C:\Program Files\PosSaaS\Passerelle` (self-contained) | replaced | removed |
| Service `PosSaaSGateway` ("PosSaaS Passerelle") | account `NT SERVICE\PosSaaSGateway` (virtual account), automatic start, restarts 10 s after any failure (3×, counter reset daily) | reconfigured | stopped, removed |
| Gateway data | `C:\ProgramData\PosSaaS\Gateway` (SQLite, TLS certificate, DPAPI-protected keys) | **kept** | **kept** |
| Installation mode | `HKLM\SOFTWARE\PosSaaS\Caisse`: `Mode=business`, `CloudUrl`, `GatewayPort=7443`, `Version`, `Edition` | rewritten | removed |
| Data folder pointer | `HKLM\SOFTWARE\PosSaaS\Passerelle\DataDir` | kept | **kept** (with the data) |
| Firewall | TCP 7443 (gateway HTTPS) and UDP 7444 (discovery), **local subnet only** | kept | removed |
| Shortcuts | "PosSaaS Caisse" on the public Desktop and in the Start Menu | replaced | removed |
| WebView2 Runtime | Microsoft evergreen, machine-wide, only when absent | — | kept (shared component) |
| POS user data | `%LOCALAPPDATA%\PosSaaS` (per Windows user: database, keys, logs) | untouched | **kept** |

**Package layout:**
- `installer/Package` is the per-machine MSI (WiX Toolset 5): major upgrade, downgrade refused, no repair or modify.
- `installer/Bundle` is the Burn bundle (`Setup.exe`): it chains the WebView2 bootstrapper and the MSI.
- Launching the POS from "Lancer" at the end of setup runs it **as the signed-in user** (not elevated), because the
  till's keys are protected for that Windows user.

**No credentials are embedded.** The installer contains no token, password, key or certificate:
- `scripts/package.ps1` refuses any `*.pfx`, `*.pem`, `*.key`, `*.db`, `appsettings*.json` or `*.env` file in the
  published folders.
- `CLOUDURL` (an address, not a secret) is the only configurable property: `Setup.exe CLOUDURL=https://cloud.example.tn`.
- Activation uses a one-time code typed into the wizard.

**Data folder ACL.**
- `ProgramData` is readable by local users by default.
- The installer gives the service full control of `ProgramData\PosSaaS\Gateway`.
- On its first start, the service restricts the folder, with inheritance removed, to SYSTEM, Administrators and
  `NT SERVICE\PosSaaSGateway`.
- The gateway's private keys and TLS certificate are protected with DPAPI under the virtual account, whose profile is
  in `C:\Windows\ServiceProfiles`.

**Service lifecycle** (`Pos.Gateway run`, `GatewayHosting`):
- Stopping the service cancels the gateway cleanly.
- A gateway that ends unexpectedly exits the process without reporting a stop. The service control manager treats that
  as a failure, so the recovery actions apply.

## 2. Business mode and staff enforcement

- An installed POS runs in **business mode** (`HKLM Mode=business`).
- Only an administrator can change it.
- Release builds ignore the `POS_MODE`, `POS_CLOUD_URL` and `POS_GATEWAY_PORT` variables, which only Debug builds
  accept for the E2E harness.
- A developer workstation without the key runs in development mode, unchanged from previous phases.

In business mode:
- **Until setup is completed**, the POS shows the setup wizard. The host bridge refuses every sales command (orders,
  drafts, receipts, tickets, routing, unpairing, terminal enrollment) with `terminal_locked`.
- **After setup**, the till requires a staff PIN through its gateway (doc 20).
  - The UI shows a blocking overlay (`BusinessLock`) whenever no operator is signed in and staff cannot be verified:
    the gateway is unreachable or the staff are unknown.
  - The host keeps refusing sales commands while the till is unpaired.
  - Unpairing returns the till to the setup wizard.
- An unpaired terminal therefore cannot be used to sell without staff authentication.

## 3. First-run wizard (approved design, `apps/pos-web/src/setup`)

Six steps, in the approved POS design (left rail with real diagnostics, refreshed every 3 s; large touch targets;
keyboard and mouse):

1. **Bienvenue.** Language (French), then choose the type of till:
   - **Caisse principale**: this PC hosts the gateway service.
   - **Caisse secondaire**: this till connects to the main till on the local network.
2. **Activation.**
   - *Main till:*
     1. The owner issues a one-time **activation code** in the Owner Dashboard (Établissements › Activer une caisse;
        valid 60 min, single use, audited, `branches.manage`).
     2. The wizard sends the code to the local gateway's **setup endpoint**. That endpoint exists only while the gateway
        is unconfigured and listens on loopback only.
     3. The gateway registers with the cloud. The cloud derives the branch from the code.
     4. The gateway switches to normal service **in the same process**. Its first cloud catalog is adopted
        automatically (no local catalog exists yet).
     - Errors are explicit:
       - wrong or expired code;
       - cloud unreachable;
       - branch already has a gateway (issue a replacement code);
       - gateway already activated.
   - *Secondary till:*
     1. The wizard finds the main till by **UDP discovery** (port 7444, local network only, rate-limited), or by typing
        its address.
     2. It asks for the **pairing code** displayed on the main till (Passerelle › Ajouter une caisse; 15 min,
        `terminals` permission).
     3. Before sending the code, the till asks the gateway for an HMAC **proof** over the gateway's certificate and a
        random nonce, keyed by the code.
     4. A fake gateway that does not know the code cannot produce the proof. The certificate is pinned from then on.
3. **Établissement.** Organization, business, branch and gateway certificate, for confirmation.
4. **Caisse.** Name of the till.
   - The main till enrolls itself with the local gateway (loopback-only route, accepted only while the branch has no
     till yet).
   - A secondary till receives its name from the pairing code.
5. **Périphériques.** Detect printers, assign one to each destination (ticket client, cuisine, bar, comptoir) and print a
   **test ticket**.
6. **Finalisation.**
   - Live first synchronization: gateway, cloud, catalog, staff.
   - "Terminer l'installation" is enabled once the catalog and staff have arrived.
   - The till then opens on the **PIN screen**.

The left rail shows the build:
- "Développement · non signée" for an unsigned development build;
- the version only for a production build.

## 4. Building Setup.exe

```powershell
.\scripts\package.ps1                     # development build: release\PosSaaS-Setup-<version>-dev-unsigned.exe
.\scripts\package.ps1 -Version 0.3.1      # another version (upgrade tests)
.\scripts\package.ps1 -Production -CertificateThumbprint <sha1> -TimestampUrl http://timestamp.digicert.com
```

1. Builds the POS UI and publishes the POS and the gateway (`Release`, `win-x64`, self-contained).
2. Downloads the WebView2 bootstrapper into `artifacts\cache` and **verifies its Microsoft signature**.
3. Builds the MSI and the bundle with the WiX 5 SDK, restored from NuGet (no global installation).
4. Writes the SHA-256 next to the `.exe`.

`artifacts\` and `release\` are git-ignored.

**Signing (Authenticode, optional):**
- Certificate source: `-CertificateThumbprint` (certificate store, or `POS_SIGN_THUMBPRINT`) or `-PfxPath`
  (`POS_SIGN_PFX`). A PFX password comes only from `POS_SIGN_PFX_PASSWORD`.
- What gets signed, in order:
  1. the `Pos.*` executables and DLLs;
  2. the MSI;
  3. the Burn engine (detached, signed and reattached);
  4. the bundle.
- `signtool` is used when available; `Set-AuthenticodeSignature` otherwise.

**Development and production builds:**

| | Development (default) | Production (`-Production`) |
|---|---|---|
| Certificate | not required | **required** (the script refuses otherwise) |
| File name | `-dev-unsigned` (or `-dev` if signed) | plain version |
| Product name | "PosSaaS Caisse (développement)" | "PosSaaS Caisse" |
| `Edition` | "Développement (non signée)" | "Production" |
| Wizard label | "Développement · non signée" | version only |

Windows SmartScreen warns on unsigned builds ("Informations complémentaires › Exécuter quand même").

## 5. Manual testing guide

On a test PC (Windows 10/11 x64, administrator account), with an Owner Dashboard account that has at least one active
branch, staff with PINs and a few products:

1. **Install.**
   - Run `PosSaaS-Setup-<version>-dev-unsigned.exe`. Accept SmartScreen ("Exécuter quand même") and UAC.
   - Check the results:
     - the "PosSaaS Caisse" shortcuts;
     - the "PosSaaS Passerelle" service, *Running*, *Automatic*;
     - "PosSaaS Caisse (développement)" listed in *Apps & features*.
2. **Activate the main till.**
   1. Owner Dashboard › Établissements › **Activer une caisse**, then note the code.
   2. Start the POS. Choose **Caisse principale**, then Continuer.
   3. Type the code. Advanced options: the cloud address and, for a development cloud with a self-signed certificate,
      its SHA-256.
   4. Click **Activer**. Expect "Passerelle activée".
3. Check the **establishment**, then **name** the till ("Enregistrer la caisse").
4. **Printers.**
   - Detect them, assign one to each destination and print a test ticket.
   - Without a printer, continue; tickets wait in the print queue.
5. **Finalisation.**
   - Wait until catalog and staff are ✓, then **Terminer l'installation**.
   - The PIN screen appears: a wrong PIN is refused and a staff PIN signs in.
6. **Secondary till** (second PC on the same network).
   1. Install the same Setup.exe there.
   2. On the main till: Passerelle › **Ajouter une caisse**, then note the code.
   3. On the second PC: Caisse secondaire › **Rechercher**, or type the main till's IP › code › **Appairer**.
   4. Continue to the PIN screen.
7. **Touch, mouse and keyboard.**
   - Walk through the wizard and the PIN keypad with touch only.
   - Then with mouse and keyboard: Tab or Enter on the fields, typing the code.
8. **Offline.**
   - Disconnect the Internet and restart the PC. The service starts by itself.
   - PIN sign-in and shared orders keep working; the diagnostics show the cloud as unreachable.
   - Reconnect: synchronization resumes.
9. **Recovery.** In Task Manager, end `Pos.Gateway.exe`. The service restarts within about 10 s.
10. **Upgrade.**
    - Install a newer Setup.exe over the current one, without uninstalling.
    - The till stays activated and paired: same branch, same orders, no wizard.
    - Installing an *older* version is refused.
11. **Uninstall and reinstall.**
    - *Apps & features* › Uninstall. The service, shortcuts and firewall rules disappear; `C:\ProgramData\PosSaaS`
      remains.
    - Reinstall: the gateway comes back with its identity and data.
12. **Complete removal** (test machines only; this **destroys business data**): after uninstalling, as administrator,
    delete `C:\ProgramData\PosSaaS`, `HKLM\SOFTWARE\PosSaaS` and each user's `%LOCALAPPDATA%\PosSaaS`.

Silent install with a log, for support: `Setup.exe /quiet /log C:\Temp\possaas-install.log`.
Uninstall: `Setup.exe /uninstall /quiet`.

## 6. Validation (this phase)

**Automated, targeted:**
- Gateway: 43 tests, including pairing proof, loopback-only routes, setup mode and auto-adoption.
- POS core: 135 tests (bridge allowlist and sales gate).
- Cloud: activation codes and installation flow (`InstallationTests`), plus the targeted cloud classes.
- POS web and Owner Dashboard unit tests and typechecks.

**E2E:**
- `node tests/e2e/installation-wizard.mjs`: a real POS in business mode and an unconfigured gateway, walked through
  the whole wizard with a code issued by the owner API, then PIN sign-in and an offline restart of the gateway and the
  POS.
- `tests/e2e/staff-dashboard.mjs`: no regression.

**Installer, on a Windows 11 PC, elevated:**
- Clean install: service (virtual account, automatic start, recovery actions), registry, shortcuts, firewall rules
  (local subnet), protected data ACL, self-contained binaries, one *Apps & features* entry.
- Crash recovery: the gateway process was killed and the service control manager restarted it.
- Upgrade 0.3.0 → 0.3.1 with the gateway identity and data preserved; downgrade refused.
- Uninstall: program, service, shortcuts, firewall rules and registry removed; data kept.
- Reinstall: the preserved identity is reused.
- Activation of the **installed service** against a local cloud through the loopback setup endpoint, then an
  **offline** service restart in normal mode.
- The installed Release POS ignores `POS_MODE` and the WebView2 debugging variables, and starts in business mode.

**Not validated here:**
- a physical touchscreen terminal;
- a second physical PC (secondary pairing over a real LAN, covered by gateway tests on loopback);
- WebView2 installation on a machine without it (Windows 11 includes it);
- printing on a physical printer;
- signing with a real certificate.

**Phase 2.6 (0.4.0):** clean install of 0.3.1, activation against the current cloud, upgrade 0.3.1 → 0.4.0 (identity,
cloud link, license, catalog kept), crash recovery (12 s), downgrade refused, uninstall (data kept) and reinstall (same
identity) re-validated on a second Windows 11 PC; details and the compatibility fix it uncovered in doc 31 §4 / ADR-123.

## 7. Limitations

- **Unsigned development builds:** SmartScreen warns; production releases need a purchased code-signing certificate
  (EV or OV).
- **WebView2 needs Internet** when absent (Windows 10 without Edge WebView2). An offline variant would embed the
  standalone installer (about 180 MB).
- **One Windows user per till.** POS keys and data are per Windows user (`%LOCALAPPDATA%`). Another Windows user on the
  same PC is a new, unpaired till.
- **Discovery** uses UDP broadcast on the local subnet. Networks that isolate clients (guest Wi-Fi, some VLANs) need
  the main till's address typed in.
- **Ports 7443/7444 are fixed by the installer.** `GatewayPort` can be changed in the registry, but the service
  arguments and firewall rules are not updated with it.
- **Replacing the main till** (new PC) needs a replacement activation code ("Remplacer la caisse principale"). The old
  gateway's local orders are not migrated automatically (backup and restore, doc 08).
- **No automatic update channel.**
- **The data folder survives uninstall by design.** Complete removal is manual (§5, step 12).
