# SaaS POS — Phase 1 / 1.2 / 1.3 / 1.4 technical prototype

A minimal Windows proof of concept for the future multi-tenant café-restaurant POS. It shows that a
**.NET 10 WPF + WebView2** shell can host a **React/TypeScript/Vite/Tailwind** touchscreen UI, talk to it
through a narrow, validated bridge, and persist data in **SQLite** across restarts.

> This is a feasibility spike, not the production POS. No subscriptions, payments, dashboard or customer
> QR. Phase 1.2 adds a thermal-printing proof of concept (see [Printing](#printing-phase-12)); Phase 1.3
> adds a LAN branch gateway for shared orders between tills (see [LAN gateway](#lan-gateway-phase-13));
> Phase 1.4 adds a multi-tenant cloud API with gateway → cloud order synchronization (see
> [Cloud sync](#cloud-sync-phase-14)). See `docs/` for the full specifications.

## Layout

```text
PosSaaS.slnx                 .NET solution
global.json                  pins the .NET SDK (10.0.404, roll forward to latest feature band)
apps/
  pos-web/                   React + TypeScript + Vite + Tailwind UI
    src/bridge/              typed bridge client + contracts (mirror of Pos.Core/Bridge)
    src/cart/                pure cart logic + draft persistence hook
    src/components/          ProductCard, CartPanel, SaveStatusBadge, ErrorBoundary
  windows-pos/
    Pos.Desktop/             thin WPF host: window, WebView2, bridge transport, composition root
    Pos.Core/                UI-independent core: SQLite, repositories, bridge dispatcher, JSON logger
    Pos.Core.Tests/          xUnit tests (database, persistence across restart, bridge security)
  branch-gateway/
    Pos.Gateway/             LAN gateway: ASP.NET Core minimal API + SignalR, SQLite, CLI / Windows Service
    Pos.Gateway.Tests/       integration tests: real gateway process + 2 simulated terminals
  cloud-api/
    Pos.Cloud/               cloud API: ASP.NET Core + EF Core + PostgreSQL, admin CLI, migrations
    Pos.Cloud.Tests/         integration tests: real PostgreSQL clusters, cloud and gateway processes
  shared/
    Pos.Sync.Contracts/      gateway ↔ cloud wire contract
tests/e2e/                   end-to-end tests driving the real app (restart, printing, release, lan-gateway, cloud-sync)
scripts/                     build, run, test, run-gateway, install-gateway-service
docs/                        PRD, architecture, database, UI/UX, roadmap
```

## Prerequisites

- Windows 10/11 x64
- .NET SDK 10 (`winget install Microsoft.DotNet.SDK.10`)
- Node.js 22+ (tested with 24) and npm
- Microsoft Edge WebView2 Runtime (preinstalled on Windows 11)
- PostgreSQL binaries for the cloud tests (`initdb`, `pg_ctl`, `psql`; found under
  `C:\Program Files\PostgreSQL\<n>\bin` or `POS_PG_BIN`; tested with 18). The tests start their own
  throwaway clusters; an installed PostgreSQL service is neither used nor modified.

## Commands

From the repository root, in PowerShell:

| Task | Command |
|---|---|
| Build UI + .NET | `.\scripts\build.ps1` (add `-Configuration Release` for release) |
| Build and run | `.\scripts\run.ps1` (or `-NoBuild` to skip the build) |
| Run with Vite hot reload (Debug only) | `npm run dev --prefix apps/pos-web`, then `.\scripts\run.ps1 -UiUrl http://localhost:5173` |
| All tests | `.\scripts\test.ps1` (add `-SkipE2E` for unit tests only) |
| Cloud settings check | `Pos.Cloud check-config --listen https://<ip>:<port> --certificate <pfx>` (no listener) |
| OpenAPI snapshot | `Pos.Cloud openapi --out docs/api/cloud-v1.openapi.json` |

CI (GitHub Actions) and the full list of local test commands: [docs/11-CI-AND-API-FOUNDATIONS.md](docs/11-CI-AND-API-FOUNDATIONS.md).

If script execution is blocked, prefix with `powershell -ExecutionPolicy Bypass -File`.

Individual steps:

```powershell
npm ci --prefix apps/pos-web; npm run build --prefix apps/pos-web   # UI → apps/pos-web/dist
dotnet build PosSaaS.slnx                                          # copies dist → Pos.Desktop/bin/.../wwwroot
npm test --prefix apps/pos-web                                     # Vitest (cart, money, bridge parsing)
dotnet test PosSaaS.slnx                                           # xUnit
node tests/e2e/restart-persistence.mjs                             # real app, 4 launches
node tests/e2e/print-queue.mjs                                     # real app + real spooler, missing printer, restart
node tests/e2e/release-no-remote-debugging.mjs                     # Release build ignores WebView2 debug overrides
```

Optional hardware test (prints one real sample receipt; a person must check the paper):

```powershell
$env:POS_TEST_PRINTER = "Nom exact de l'imprimante"; $env:POS_TEST_PAPER_MM = "80"
dotnet test PosSaaS.slnx --filter Hardware_sample_receipt
```

## How it works

### Hosting
The React build is copied next to the executable (`wwwroot`) and served by WebView2 from the virtual
host `https://pos-app.example` (`SetVirtualHostNameToFolderMapping`). No dev server or local HTTP
listener is needed at runtime. The packaged `index.html` carries a strict Content-Security-Policy
(`script-src 'self'`, no remote connections).

### Bridge (React ↔ C#)
Request/response over `chrome.webview.postMessage` / `PostWebMessageAsJson`:

```text
UI   → host  { v: 1, id: "<uuid>", type: "draft.save", payload: { orderId, lines: [{ productId, quantity }] } }
host → UI    { id, ok: true, result }   |   { id, ok: false, error: { code, message } }
```

Allowlisted commands: `products.list`, `draft.load`, `draft.save`, `draft.clear`, `log.client`, and for
printing `printers.list`, `print.destinations.list`, `print.destinations.update`, `routing.update`,
`print.receipt`, `print.tickets`, `print.jobs.list`, `print.jobs.preview`, `print.jobs.retry`,
`print.jobs.reprint`.

Security measures:
- Messages are accepted only from the trusted UI origin. Navigation to any other origin, popups and new windows are blocked.
- No host objects are exposed. DevTools, context menus and browser shortcuts are enabled only in Debug builds.
- **Remote debugging hardening (Release).** WebView2 also honours the `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS`
  environment variable (e.g. `--remote-debugging-port=9222`, which would let any local process drive the UI and
  call the bridge) and the other `WEBVIEW2_*` overrides. Release builds remove every `WEBVIEW2_*` variable from
  the process before WebView2 starts, and log each removal. The machine/user policy
  `Software\Policies\Microsoft\Edge\WebView2\AdditionalBrowserArguments` cannot be overridden by the app, so
  Release refuses to start if it contains a debugging switch. Regression test:
  `tests/e2e/release-no-remote-debugging.mjs`. Debug builds deliberately keep these overrides (the E2E tests
  use them): **never ship a Debug build.**
- Strict validation: 64 KB size limit, depth limit, unknown envelope or payload fields rejected, strict numeric types, request IDs matched against a pattern.
- **The UI never sends prices.** C# reads names and prices from SQLite inside the write transaction, and stores them as snapshots on the draft lines.
- Unexpected exceptions are logged in full but return a generic `internal_error` to the UI.

The contract lives in `apps/pos-web/src/bridge/contracts.ts` and `Pos.Core/Bridge/BridgeDispatcher.cs`.
Keep both in sync.

### Persistence
- SQLite file: `%LOCALAPPDATA%\PosSaaS\pos.db`. Set the `POS_DATA_DIR` environment variable to override it.
- WAL journal mode, `synchronous=FULL`, foreign keys on, and `quick_check` at startup. Migrations are versioned with `PRAGMA user_version`; the app refuses a database written by a newer schema version.
- Tables: `products` (12 sample café items, seeded on first run), `draft_orders`, `draft_order_lines`.
- Money is stored as integer minor units (TND millimes, 3 decimals). There is no floating-point arithmetic anywhere.
- The UI saves every cart change through a serialized, coalescing queue. The header shows *Enregistrement…* while saving, *Enregistré localement* only after SQLite commits, and *Échec* with a retry button if a save fails.

### Logging and errors
- Structured JSON Lines at `%LOCALAPPDATA%\PosSaaS\logs\pos-YYYYMMDD.jsonl`, one object per event with `ts`, `level`, `category`, `message`, `props` and `exception`.
- Bridge requests are logged with command, request ID and timing. React errors (from the error boundary, `window.onerror` and unhandled rejections) are forwarded through `log.client`.
- Native fallbacks: a missing WebView2 runtime or a missing UI build shows a clear French message. A crashed render process is reloaded, and the draft comes back from SQLite.

## Printing (Phase 1.2)

A proof of concept, **not** the production printing system. Code: `Pos.Core/Printing/`, UI: `apps/pos-web/src/printing/`.

### Flow

```text
UI "Ticket client" / "Bons de préparation"
  → PrintService: reads the SAVED draft from SQLite (UI sends only the orderId), routes lines,
    snapshots the ticket source + paper width, inserts print_jobs rows in ONE transaction
  → PrintWorker (background, FIFO per destination): renders ESC/POS (CP858) → WindowsSpoolerPrinter
    (winspool: OpenPrinter / StartDocPrinter "RAW" / WritePrinter / EndDocPrinter)
  → result recorded in print_jobs + print_job_events + JSON log
```

- **Destinations** (`print_destinations`): `receipt` (Ticket client) and preparation stations
  (`kitchen` Cuisine, `bar` Bar, `counter` Comptoir). Each has a Windows printer name and a 58 or 80 mm
  width (32 / 48 columns), editable in the *Impression → Imprimantes* panel (printers discovered with
  `EnumPrinters`).
- **Routing**: `products.station_id`, editable in *Impression → Routage*. Items with no station produce no
  preparation ticket and are reported to the cashier as "non routés".
- **Money**: integer millimes end to end; formatting `1 234,500` only at render time.
- Kitchen/bar tickets print item names and quantities in double size, without prices.

### Job states — what each one actually means

| State | Meaning | Automatic action | Operator action |
|---|---|---|---|
| `queued` | Not handed to Windows yet (new, or last attempt **definitely** failed before sending) | Retried with backoff 5/15/30/60 s | *Réessayer* (now) |
| `printing` | An attempt is in progress | — | — |
| `sent` | **The Windows spooler accepted the job.** This is NOT proof that paper came out | — | *Réimprimer…* (duplicate warning) |
| `failed` | 5 automatic attempts failed, nothing sent | — | *Réessayer* (safe) |
| `uncertain` | Failure *after* data started flowing, an exception in the driver, or the app died mid-attempt (`printing` at startup) — the ticket **may or may not** have printed | **Never retried automatically** | Check the printer, then *Réimprimer…* |

Rules:
- **No exactly-once guarantee.** The system only distinguishes "certainly not sent" (safe to retry) from
  "sent or maybe sent" (re-printing may duplicate). Every job that may duplicate paper requires an
  explicit confirmation, and copies are printed with a `DUPLICATA n°X` banner (receipt) or
  `REIMPRESSION n°X — Ne pas preparer en double` (stations).
- Sending the receipt/tickets of the same order twice requires confirmation (`duplicate_confirmation_required`).
- Jobs are rows in SQLite: an unavailable printer, closing the app or a crash never loses them. The
  printer is resolved at each attempt, so fixing the configuration un-blocks waiting jobs.
- The UI header shows *Impression — N à vérifier* for `failed` + `uncertain` jobs.

### Verification: simulated vs. real

| What | How | Status |
|---|---|---|
| Layout 58/80 mm, wrapping, millimes, duplicate banners, CP858 bytes, ESC/POS init/cut | Unit tests (exact text snapshot) | ✅ automated |
| Routing, duplicate confirmation, persistence, restart, FIFO, retry limits, uncertain outcomes, crash recovery, migration v1 → v2 | Unit tests with a **simulated** printer (`FakePrinterGateway`) | ✅ automated, **simulated** |
| Printer discovery, missing printer → `NotSent` | Real Windows spooler, no hardware | ✅ automated, real spooler |
| RAW job accepted by the spooler | Real spooler → *Microsoft Print to PDF* with an output file | ✅ accepted (`Sent`), but that driver discards RAW data: **proves nothing about paper** |
| Missing printer through the real app, duplicate dialog, restart | `tests/e2e/print-queue.mjs` | ✅ automated, real spooler |
| **Paper output on a real thermal printer** | `POS_TEST_PRINTER` hardware test + human check | ❌ **not done — no thermal printer available** |

### Known limitations
- `sent` only means the spooler accepted the job. Most USB thermal drivers report "ready" even when
  unplugged, out of paper or with the cover open; jobs then sit in the Windows queue.
- The code page command (`ESC t 19`, CP858) and the cut command (`GS V 66 0`) are common ESC/POS but vary by
  model; unsupported characters print as `?`.
- Drivers that reject the `RAW` datatype (many v4/"class" drivers) fail with `NotSent`; ESC/POS printers need
  the vendor driver or *Generic / Text Only*.
- Avoid targeting *Microsoft Print to PDF* from the app: without an output file it opens a save dialog.
- No print-job cleanup/retention, no status read-back (ASB), no cash drawer, no logo/QR, no LAN printers
  without a Windows queue. No cloud sync, no LAN gateway (out of scope).

### Hardware tests still to run
1. Real 58 mm and 80 mm ESC/POS printers (USB and network-port queues): layout, accents (é è à ç €), cut.
2. Printer off / unplugged / out of paper / cover open before sending: observe what the spooler and our state report.
3. Unplug or power off **during** a job, and kill the app during a job: confirm `uncertain` handling and duplicate banners.
4. Jobs stuck in the Windows queue while the printer is offline, then printed later (possible late duplicates after a reprint).
5. Several stations on different printers at once; throughput during a rush.
6. Driver variants: vendor driver vs. *Generic / Text Only*, v3 vs. v4.

## LAN gateway (Phase 1.3)

Two or more tills share restaurant orders through one **branch gateway** on the LAN, with no internet.
The full design, security model, failure handling, single-point-of-failure recovery procedure, remaining
risks and multi-machine tests to run are in [docs/06-LAN-GATEWAY-PROTOTYPE.md](docs/06-LAN-GATEWAY-PROTOTYPE.md).

Try it on one PC:

```powershell
.\scripts\build.ps1
.\scripts\run-gateway.ps1          # console gateway on https://0.0.0.0:7443 (initializes a dev branch)
# In a second terminal: one pairing code per till (prints the code + certificate fingerprint)
apps\branch-gateway\Pos.Gateway\bin\Debug\net10.0-windows\Pos.Gateway.exe enroll --name "Caisse A"
$env:POS_DATA_DIR = "$env:TEMP\pos-a"; .\scripts\run.ps1 -NoBuild   # repeat with pos-b for a second till
```

In the POS, click the gateway badge (top right) and enter `https://127.0.0.1:7443`, the fingerprint and
the code, then use **Commandes partagées**. Gateway CLI: `init`, `run`, `enroll`, `terminals`, `revoke`,
`printer`, `backup`, `backup-config`, `restore`, `reconcile`, `recovery-verify`, `quarantine`, `replace-terminal`, `cloud-relink`, `status` (all take `--data-dir`). Deployment as a Windows Service:
`scripts/install-gateway-service.ps1` (elevated; not executed during this validation).

Key properties: HTTPS only with certificate pinning, per-terminal key pairs (no shared secret), one-time
pairing codes, the gateway as the only SQLite writer, idempotent operations, optimistic versioning for
overwrites, one durable print intent per station on submission, fail-closed while the gateway is down,
and **no automatic failover** (the gateway is a documented single point of failure).

## Cloud sync (Phase 1.4)

Each branch gateway pushes its committed order operations to a multi-tenant cloud API (ASP.NET Core +
PostgreSQL, Organization → Business → Branch). The gateway stays authoritative; the cloud keeps a
synchronized copy for reporting. Design, protocol, failure handling, security and limitations:
[docs/07-CLOUD-SYNC-PROTOTYPE.md](docs/07-CLOUD-SYNC-PROTOTYPE.md).

- Every operation writes an outbox row in the same SQLite transaction; the gateway sends ordered, bounded
  batches and retries with exponential backoff. Delivery is **at-least-once**; the cloud's per-branch
  sequence checkpoint and unique event ids make replays harmless (exactly once at the record level, not
  on the network).
- Each gateway has its own key pair, registered once with a one-time code issued for its own branch;
  every request is signed. Tenant and branch ids come from the credential, never from the request.
- Rejected or conflicting events block sync at that point and are reported; they are never skipped or deleted.
- Read-only reports per organization, business or branch with scoped keys (`Pos.Cloud report-key`).

```powershell
dotnet test apps/cloud-api/Pos.Cloud.Tests    # real PostgreSQL + cloud + gateway processes
node tests/e2e/cloud-sync.mjs                 # POS app + gateway + cloud: offline orders, crash, lost ack
```

## Backup, restore and device replacement (Phase 1.5)

Manual, auditable recovery from a failed gateway or terminal: no automatic failover, no guessed outcome.
Procedures and limitations: [docs/08-BACKUP-RESTORE-RECOVERY.md](docs/08-BACKUP-RESTORE-RECOVERY.md).

- Scheduled, verified SQLite backups with metadata (branch, gateway, schema, sync checkpoint, SHA-256) and
  retention (`Pos.Gateway backup-config`). A backup on the gateway's own disk is flagged: it is **not**
  disaster protection.
- `restore` (gateway stopped, dry-run first) validates checksum, integrity, schema and branch. It refuses
  to overwrite newer data unless told to, keeps a forensic copy, survives a crash mid-way and blocks
  shared writes until `reconcile` + `recovery-verify`.
- `reconcile` imports only events the cloud confirmed (original ids, no duplicates, print jobs
  `uncertain`, never reprinted automatically), verifies lost acknowledgments by hash and quarantines
  contradictions.
- One active gateway per branch in the cloud (`gateway-code --replace`). A replaced gateway is fenced.
  Tills are replaced with `replace-terminal` or unpaired from the POS (new identity at re-pairing).

## Reliability validation (Phase 1.6A)

Load and fault scenarios against the real gateway, cloud and a private PostgreSQL cluster: concurrent
terminals, large backlogs, duplicate and interrupted requests, gateway, cloud and PostgreSQL restarts,
network cuts and late acknowledgments, backups under load. Results, criteria, risks and the hardware checklist
are in [docs/09-RELIABILITY-VALIDATION.md](docs/09-RELIABILITY-VALIDATION.md). These are single-PC measurements; no physical
hardware was validated.

```powershell
$env:POS_RELIABILITY = "1"   # opt-in; run one scenario at a time
dotnet test apps/cloud-api/Pos.Cloud.Tests -c Release --filter "FullyQualifiedName~ReliabilityTests.L1"
```

## Production foundation (Phase 2.0)

The plan for incremental production work: current-state audit, Organization → Business → Branch tenancy,
module and frontend boundaries, API and migration conventions, environments, pre-production security and
reliability requirements, and a prioritized roadmap. See [docs/10-PRODUCTION-FOUNDATION.md](docs/10-PRODUCTION-FOUNDATION.md);
decisions are logged in [docs/DECISIONS.md](docs/DECISIONS.md). Planning only; nothing has been implemented yet.

## CI and API foundations (Phase 2.1A)

- **CI:** GitHub Actions runs the UI checks, the .NET tests (Debug and Release) and the E2E tests. The reliability
  scenarios run only on manual request.
- **Errors:** every cloud failure returns the same `{code, message}` envelope.
- **Versioning:** all routes are mapped through one `/v1` group.
- **OpenAPI:** a 3.1 document of the public contract, [docs/api/cloud-v1.openapi.json](docs/api/cloud-v1.openapi.json).
  A test fails if it drifts from the code, and it is served only with `run --openapi`.
- **Configuration:** settings are validated at startup; `check-config` validates without starting.

See [docs/11-CI-AND-API-FOUNDATIONS.md](docs/11-CI-AND-API-FOUNDATIONS.md).

## Cloud user authentication (Phase 2.1B)

- **Accounts:** ASP.NET Core Identity on PostgreSQL. Registration requires email verification; login, logout and
  password reset are covered, with lockout after 5 failures.
- **Sessions:** server-side, revocable and rotated, in a `__Host-` cookie (Secure, HttpOnly, SameSite=Strict).
  Users can list their sessions and revoke them.
- **MFA:** TOTP plus recovery codes. Mandatory for organization owners.
- **Onboarding:** invitation only (`Pos.Cloud owner-invite --org <id> --email <address>`). There is no public
  organization creation.
- **Separation:** gateway signatures and report keys are unchanged, and none of the three credentials opens
  another's endpoints.
- **Abuse resistance:** anti-enumeration answers, per-IP rate limits, an origin check, and an append-only audit log
  without secrets.
- **New required settings:** `POS_CLOUD_PUBLIC_ORIGIN` and `POS_CLOUD_MAIL_DIR`.

See [docs/12-CLOUD-AUTHENTICATION.md](docs/12-CLOUD-AUTHENTICATION.md) for the architecture, decisions and limitations.

## Security and reliability hardening (Phase 2.1C)

- **Provisioning and enrollment survive lost replies.** A gateway or terminal that retries with the same key gets
  its original registration back; any other identity is still refused. Terminal enrollment retries transport failures.
- **MFA secrets are encrypted at rest** with AES-256-GCM application keys (`POS_CLOUD_DATA_KEYS`). Keys rotate with
  `Pos.Cloud data-key-new` and `Pos.Cloud mfa-rekey`; legacy plaintext rows are migrated.
- **Email delivery:** a background queue with retries, through a pickup directory (dev) or SMTP with STARTTLS
  (`POS_CLOUD_SMTP_HOST`, `_PORT`, `_TLS`, `_USER`, `_PASSWORD`, `POS_CLOUD_MAIL_FROM`).
- **Retention:** hourly bounded cleanup of ended sessions, expired tokens and abandoned MFA setups
  (`Pos.Cloud cleanup`). The audit is kept at least 365 days and pruned only by the owner role
  (`Pos.Cloud audit-prune`).
- **New required setting:** `POS_CLOUD_DATA_KEYS`.

See [docs/13-SECURITY-RELIABILITY-HARDENING.md](docs/13-SECURITY-RELIABILITY-HARDENING.md).

## Cloud access control (Phase 2.1D)

- **Roles:** Owner, Admin, Manager and Viewer, mapped to a permission catalog (`organization.read`, `members.read`,
  `members.invite`, `members.manage`).
- **Scopes:** organization-wide, business or branch, kept inside the organization by the database.
- **Membership API** under `/v1/organizations/{id}`: access, branches, members (list, change, revoke) and invitations
  (list, invite, cancel); `POST /v1/invitations/accept`.
- **Enforcement:**
  - Deny by default, evaluated from the database on every request. A non-member gets 404 and a missing permission
    gets 403.
  - Nobody can grant or act on a role at or above their own (owners excepted).
  - The last owner is protected.
  - Every change ends the affected user's sessions.
- **Audit:** every access change is recorded with actor, target and ids, never addresses or tokens.

See [docs/14-CLOUD-ACCESS-CONTROL.md](docs/14-CLOUD-ACCESS-CONTROL.md).

## Cloud tenant isolation in PostgreSQL (Phase 2.1E)

- **Row-level security** on every organization-owned table.
  - The service sees and writes a tenant's rows only inside a transaction bound to that tenant.
  - The tenant comes from the authenticated gateway, report key, membership or invitation, never from the request.
  - Without a tenant, the service sees nothing.
- **Narrow lookups:** a few privileged functions authenticate before a tenant is known. Each returns one row.
- **Platform role:** provisioning commands run with a separate role (`POS_CLOUD_ADMIN_DB`; since 2.1F a required,
  dedicated least-privilege role), and every command is audited.
- **Deployment:**
  - The deploy grant gains `GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO pos_app`.
  - `check-config` verifies the policies, role attributes, grants and an end-to-end probe.

See [docs/15-CLOUD-ROW-LEVEL-SECURITY.md](docs/15-CLOUD-ROW-LEVEL-SECURITY.md).

## Cloud structure management (Phase 2.1F)

- **Management API** under `/v1/organizations/{org}`: read and rename the organization; create, list, read and
  rename businesses and branches. Ids are generated by the server, only names change, and renames need the expected
  version. Every change is audited with ids only.
- **Permissions:** `organization.manage` (owner), `businesses.manage` (owner, admin), `branches.manage` (also
  managers, inside their business or branch).
- **Platform role required:** provisioning commands need `POS_CLOUD_ADMIN_DB`, a dedicated role with exactly the grants
  printed by `Pos.Cloud platform-grants --role pos_platform`. `check-config` verifies it.

See [docs/16-CLOUD-STRUCTURE-MANAGEMENT.md](docs/16-CLOUD-STRUCTURE-MANAGEMENT.md).

## Lifecycle, data integrity and CI readiness (Phase 2.1G)

- **Archive and restore** businesses and branches (`POST …/archive`, `…/restore` with `expectedVersion`; permissions
  `businesses.archive`, `branches.archive` for owners and admins). History is kept and nothing is ever deleted or
  moved. Archived resources accept no new gateways, codes, branches, report keys, scoped invitations or renames.
- **Offline gateways lose nothing:** sales that occurred before the archive synchronize; later ones stay in the
  gateway's outbox (`branch_archived`, shown as `syncHeldFromSequence`) and synchronize after a restore.
- **Name uniqueness in the database** where existing data allows; `Pos.Cloud name-conflicts` lists legacy duplicates
  and `Pos.Cloud enforce-unique-names` adds the indexes once they are renamed. `check-config` prints
  `name_uniqueness=`.
- **Deployment:** run `migrate` as usual; no new grant. `scripts/ci-deploy-check.ps1` rehearses the whole deployment
  (roles, grants, `check-config`) on a throwaway cluster, and CI runs it. Managed PostgreSQL must allow a
  non-superuser BYPASSRLS platform role (doc 17 §5).

See [docs/17-LIFECYCLE-INTEGRITY-CI.md](docs/17-LIFECYCLE-INTEGRITY-CI.md).

## Cloud catalog (Phase 2.2A, backend only)

- **Per-business catalog:** categories and products under `/v1/organizations/{org}/businesses/{id}/catalog`. Each
  product has a price in minor units, a preparation destination (`cuisine`, `bar`, `comptoir`), and an optional SKU
  and description. Changes are versioned, archived and restored, and audited.
- **Business currency** is configured explicitly (`PUT …/businesses/{id}/currency`, or at creation; TND has 3
  decimals). It cannot change once products use it, which the database enforces.
- **Permissions:** `catalog.read` (every role) and `catalog.manage` (owners, admins, business-level managers).
- **Integrity:** case-insensitive uniqueness and constraints in PostgreSQL, RLS on the new tables. Past sales keep
  their prices.
- **Cloud-only for now:** tills keep their local catalog until Phase 2.2B synchronizes it.
- **Deployment:** `migrate`, then re-run the runtime grants (doc 15 §5).

See [docs/18-CLOUD-CATALOG.md](docs/18-CLOUD-CATALOG.md).

## Cloud → gateway catalog synchronization (Phase 2.2B, backend only)

- **Cloud authority:** each gateway pulls a versioned, SHA-256-verified snapshot of its own business catalog
  (`GET /v1/sync/catalog`), applies it atomically and pushes it to its POS terminals (`catalogChanged`).
- **Safe migration:** an existing gateway stages the cloud catalog and keeps its own until
  `Pos.Gateway catalog-adopt`. Local products are archived and recorded, never deleted.
- **Integrity:** stale, duplicate, altered or foreign snapshots are refused; the last valid catalog stays in service
  offline; local catalog edits are refused in cloud mode; orders keep their recorded prices.
- **Operations:** `Pos.Gateway status` shows the catalog revision and errors; `run --catalog-poll <s>`.

See [docs/19-CLOUD-CATALOG-SYNC.md](docs/19-CLOUD-CATALOG-SYNC.md).

## Staff, PIN authentication and permissions (Phase 2.2C)

- **Staff in the cloud:** roles (`caissier`, `serveur`, `manager`), permissions and branch assignments under
  `v1/organizations/{org}/businesses/{biz}/staff`. The 4-digit PIN is returned once; the cloud keeps only a keyed verifier.
- **Offline PIN sign-in:** gateways pull their branch's staff (`GET /v1/sync/staff`). Tills unlock with a PIN through
  the gateway, without internet. Lock, auto-lock, operator switching, and lockouts per till and per branch.
- **Attribution and manager authorization:** orders record who created, submitted and cancelled them. A cancellation
  without `orders.cancel` needs a manager's PIN (single-use approval). Deactivation revokes access on the tills.
- **Owner Dashboard:** `apps/owner-dashboard` (Products module on the real catalog API), served by the cloud under
  `/app` (built by `scripts/build.ps1`).
- **POS:** lock screen, PIN keypad and operator chip from the approved design; the product grid refreshes live after a
  catalog synchronization.
- **E2E:** `node tests/e2e/staff-dashboard.mjs` (needs PostgreSQL binaries and Microsoft Edge).

See [docs/20-STAFF-PIN-PERMISSIONS.md](docs/20-STAFF-PIN-PERMISSIONS.md).

## Windows installer and first-run setup (Phase 2.3)

- **Setup.exe:** `.\scripts\package.ps1` builds `release\PosSaaS-Setup-<version>-dev-unsigned.exe`. It contains the
  self-contained POS and gateway and installs the WebView2 Runtime if it is missing. The gateway becomes the
  `PosSaaSGateway` Windows service (virtual account, automatic start, restart on failure). Shortcuts and LAN-only
  firewall rules are added.
- **Data is preserved:** upgrades and uninstall keep `C:\ProgramData\PosSaaS` and `%LOCALAPPDATA%\PosSaaS`.
- **First-run wizard** (approved design), in this order:
  1. main or secondary till;
  2. activation with a one-time owner code (Owner Dashboard › Établissements), or proof-verified pairing with the main
     till;
  3. establishment and till name;
  4. printers and test ticket;
  5. first catalog and staff synchronization;
  6. staff PIN.
- **Business mode:** an installed till refuses sales until it is set up, then requires a staff PIN.
- **Signing:** development builds are unsigned and labelled as such. `-Production` requires an Authenticode
  certificate (`-CertificateThumbprint` or `-PfxPath`).
- **E2E:** `node tests/e2e/installation-wizard.mjs`.

See [docs/21-WINDOWS-INSTALLER.md](docs/21-WINDOWS-INSTALLER.md), which includes the manual testing guide.

## Payments and checkout (Phase 2.4A)

- **Checkout:** the approved design's checkout dialog, opened with "Encaisser" on a shared order. It supports cash with
  change, manual card recording, mixed and partial payments, and splits by equal parts, items or free amount.
- **Discounts and refunds:** a mandatory reason and a staff PIN (the operator's own, or a manager's single-use approval).
- **Receipts:** printed and reprinted (DUPLICATA) from the gateway's order. A printer failure never affects the payment.
- **Reliability:** the gateway is authoritative. Amounts are exact integer millimes, operations are idempotent and
  overpayment is impossible across tills. Financial records are immutable and synchronized to the cloud.
- **E2E:** `node tests/e2e/checkout.mjs`.

See [docs/22-PAYMENTS-CHECKOUT.md](docs/22-PAYMENTS-CHECKOUT.md).

## Cash sessions (Phase 2.4B)

- **Register:** the approved design's "Ouverture & Clôture de caisse" screen, opened from the main menu (Phase 2.4C). It
  covers the opening float, deposits and withdrawals (reason required), the blind count by denomination or total, the
  closing with its discrepancy reason, and the report and history.
- **Rules:** one open session per till, and no payment outside a session. The expected cash is computed by the gateway
  and hidden from operators without the `reports` permission. Withdrawals and closings by a cashier need a manager's PIN.
- **Reliability:** operations are idempotent and versioned. Cash records are immutable, closed sessions are final, and
  everything is synchronized to the cloud (`GET /v1/reports/branches/{id}/cash-sessions`).
- **Design:** the Light/Dark switch is restored. The design's fonts (Newsreader, Geist; OFL) are bundled locally, and
  the layout is responsive from 1024×768 to 1920×1080.
- **Design preview:** `node scripts/design-preview.mjs serve pos`, or `shoot <outDir> pos [steps.json]`.
- **E2E:** `node tests/e2e/cash-session.mjs`.

See [docs/23-CASH-SESSIONS.md](docs/23-CASH-SESSIONS.md).

## Tables & Orders (Phase 2.4C)

- **Approved POS screens:** the main menu, order view (product grid + ticket), "Tables & Salle" and "Commandes &
  Historique" replace the prototype sales screen; the register (Clôture de caisse), checkout, PIN and print settings
  open from them.
- **Service:** dine-in on a table (covers), takeaway (customer name) and counter; rounds sent to preparation; bill
  requested; transfer to a free table; merge of two tables; cancellation with a reason and manager PIN; history with
  search and filters.
- **Floor plan:** rooms and tables (round, square, rectangular) with capacity, drag and drop, resize and grid snapping;
  versioned on the gateway and pushed live to every till.
- **Reliability:** the gateway enforces one order per table, sent units, paid-order safety and permissions; the till
  keeps its ticket through restarts and outages and rebases its edits on conflicts. Closing-report copies are counted
  branch-wide (DUPLICATA on any till).
- **E2E:** `node tests/e2e/tables-orders.mjs`.

See [docs/24-TABLES-ORDERS.md](docs/24-TABLES-ORDERS.md).

## Kitchen, Bar, Counter & KDS (Phase 2.4D)

- **Routing:** each round is split into preparation tickets for Cuisine, Bar and Comptoir from the products'
  destinations; only new items are sent; notes per line from the design's "Instructions spéciales"; CORRECTION and
  ANNULATION tickets for sent items.
- **Statuses:** À préparer → En préparation → Prêt → Servi, versioned on the gateway, live on every till and display,
  with attributed history.
- **Printers:** Paramètres → Imprimantes (approved design): network, USB or Bluetooth printers assigned to stations,
  test page and health; durable gateway print queue with retries, alerts, confirmed reprints and provisional bills.
  Printer-only, KDS-only and combined stations.
- **KDS:** `https://<gateway>:<port>/kds/` on the LAN. Pair a screen with
  `Pos.Gateway kds-pair --name <écran> [--stations kitchen,bar,counter]` (single-use code); `kds-list`, `kds-revoke`.
  Live updates, elapsed time and delay indicators, light and dark themes, touch-sized controls.
- **E2E:** `node tests/e2e/kds.mjs`, `node tests/e2e/prep-corrections.mjs`.

See [docs/25-KITCHEN-BAR-KDS.md](docs/25-KITCHEN-BAR-KDS.md).

## Waiter mobile app (Phase 2.4E)

- **What:** a mobile-first web app for phones and tablets, served by the gateway on the LAN (no native app, no
  internet needed): tables with live states, takeaway, categories and search, quantities and notes, rounds sent to
  Cuisine / Bar / Comptoir, live preparation status with "ready" notices, provisional bills, operator switching.
- **Set up a phone:** `Pos.Gateway waiter-pair --name <téléphone>` (single-use code, fingerprint, addresses) → on the
  phone, `http://<PC>:7480/` once to install the gateway's local authority (Android: CA certificate; iOS: profile +
  full trust) → `https://<PC>:7445/waiter/`, code, then staff PIN. `waiter-list`, `waiter-revoke --device <id>`.
- **Reliability:** drafts stored on the phone per waiter; submissions frozen with an operation id and resent until
  the gateway confirms (never shown as sent before, never applied twice); conflicts merged for review; reopens offline.
- **E2E:** `node tests/e2e/waiter.mjs` (`E2E_WAITER_SCOPE=focus` for pairing/PIN/locking and the phone and tablet layouts only).

See [docs/26-WAITER-APP.md](docs/26-WAITER-APP.md).

## Customer QR ordering (Phase 2.4F)

- **What:** customers scan the QR code on their table and order from their phone (no account, no app): the cloud's
  menu of QR-enabled, available products at server prices, categories and search, notes, optional first name, then the
  live status of their own orders (Reçue → Acceptée → En préparation → Prête). No online payment.
- **Owner Dashboard → Commande QR:** open QR ordering per establishment, staff approval (default) or automatic
  acceptance, a code per table (new code / disable), printable A4 sheet. **Produits:** "En vente" switch per product and
  the "Commande QR client" option.
- **Staff:** requests appear on the tills (notification card: Accepter et envoyer / Refuser with a reason) and on the
  waiter phones (Suivi → Commandes clients). Accepted orders go to the table's order and to Cuisine / Bar / Comptoir
  (tickets labelled "Commande QR client", printing, KDS).
- **Reliability and security:** server-side prices and availability, idempotent submissions, one decision per request,
  ordering refused while the gateway is unreachable (needs internet), sessions limited to two hours and ended with the
  table, revocable codes, customers see only their own orders, tenant isolation (RLS).
- **E2E:** `E2E_QR_SCENARIO=approval|auto|outage|session|layout node tests/e2e/qr.mjs` (one scenario per run; `E2E_SHOTS=<dir>` for screenshots).

See [docs/27-CUSTOMER-QR.md](docs/27-CUSTOMER-QR.md).

## Stock & notifications (Phase 2.4G)

- **What:** optional stock per product and branch (quantity, alert threshold, unit), deducted once when an order is
  paid, entries / withdrawals / adjustments with mandatory reasons and operator, shared inventories, immutable history.
- **Till:** Produits & Catégories → the approved "Gestion des stocks" screen; tiles show "Reste N" and "Épuisé";
  sensitive changes ask a manager's PIN (`stock.adjust`). Waiter phones and the customer QR menu follow availability.
- **Owner Dashboard:** "Stocks" (approved "Vos stocks" screen: list, inventory, history, product drawer); changes are
  applied by the branch, "en attente" while it is offline; per-branch oversell policy in Établissements; notification
  bell with stock alerts and opt-in email for out-of-stock alerts; mobile navigation drawer.
- **E2E:** `E2E_STOCK_SCENARIO=pos|dashboard|offline node tests/e2e/stock.mjs`.

See [docs/28-STOCK-NOTIFICATIONS.md](docs/28-STOCK-NOTIFICATIONS.md).

## Owner Dashboard (Phase 2.4H)

- **What:** the nine modules of the approved design on real data — Vue d'ensemble, Ventes, Produits, Stocks, Équipe,
  Établissements, Rapports, Abonnement, Paramètres — in the design's shell (organisation / business / branch selectors,
  sync status, notifications, profile, mobile drawer and tab bar, light and dark themes).
- **Figures:** paid orders on each branch's local day (reporting time zone per branch), net = sales − discounts − refunds,
  cancellations apart, millimes end to end; comparisons as in the design.
- **Security:** `sales.read` / `sales.export` / `audit.read`, scope enforced in the queries, tenant isolation (RLS), CSV
  formula neutralization.
- **Connectivity:** the branch publishes its tills and phones; online = contact under 2 minutes; stale figures and pending
  changes are shown.
- **E2E:** `E2E_DASHBOARD_SCENARIO=overview|sales|catalog-team|places-settings|layout node tests/e2e/dashboard.mjs`.

See [docs/29-OWNER-DASHBOARD.md](docs/29-OWNER-DASHBOARD.md).

## Subscriptions, licensing & activation (Phase 2.5)

- **Plans:** Essai (30-day trial, automatic), Essentiel, Pro, Multi-sites — monthly or annual (10 months), extra
  businesses / branches / tills, add-ons (installation, assistance, hardware); features `qr_ordering`, `stock`,
  `waiter_app`, `kds`, `exports`.
- **Lifecycle:** trial → active → payment grace → expired (or suspended / cancelled); expiry stops new sales only,
  history stays readable and open orders can still be paid.
- **Branch license:** signed (ECDSA P-256) offline license enforced by the gateway: devices per branch, features,
  revocations, offline grace, a licensing clock that never goes back; the tills show the design's subscription states.
- **Billing:** manual for now (platform CLI: `request-apply`, `invoice-create`, `payment-confirm`, …), provider contract
  ready for an online provider; dashboard module Abonnement, banner and renewal reminders (dashboard + email).
- **E2E:** `E2E_SUBSCRIPTION_SCENARIO=dashboard|pos node tests/e2e/subscription.mjs`.

See [docs/30-SUBSCRIPTIONS-LICENSING.md](docs/30-SUBSCRIPTIONS-LICENSING.md).

## Final MVP validation, installer and demo (Phase 2.6)

Locally validated release candidate **0.4.0** (unsigned): `release\PosSaaS-Setup-0.4.0-dev-unsigned.exe` built by
`.\scripts\package.ps1`. Results, installer tests, MVP gaps, pilot checklist and production blockers:
[docs/31-MVP-VALIDATION-RELEASE.md](docs/31-MVP-VALIDATION-RELEASE.md). **Not production-ready** (doc 31 §8).

Local demo (after `.\scriptsuild.ps1`): `node scripts/demo.mjs` starts PostgreSQL, the cloud (Owner Dashboard
`https://127.0.0.1:8643/app/`), the gateway and the POS with a seeded café; `node scripts/demo.mjs info` prints the
credentials, `code` the owner MFA code. Visual Studio: `node scripts/demo.mjs cloud`, then the « Démo » multi-project
profile (doc 31 §5).
