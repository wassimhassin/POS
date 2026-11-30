# 17 — Lifecycle, data integrity and CI readiness (Phase 2.1G)

Scope: closes the cloud foundation of milestone 2.1.
- Businesses and branches can be **archived and restored**, through versioned APIs with their own permissions.
  Nothing is ever hard-deleted or moved to another tenant.
- An offline gateway's pending sales are **reconciled safely**: no unsynchronized sale is ever discarded.
- **Sibling-name uniqueness** is enforced by the database where existing data allows it. Legacy conflicts are
  detected and reported, never renamed or deleted automatically.
- **CI readiness:** xUnit parallelism capped in CI, a deployment rehearsal (roles, grants, `check-config`) on every
  run, and the managed PostgreSQL requirements are documented.

Reused without change: tenancy and RLS (doc 15), RBAC and the organization filter (doc 14), the organization lock and
versions (doc 16), the security log, the gateway outbox (doc 07). No catalog, inventory, frontend or subscription work.
Shared rate limiting and report-key management stay deferred. Decisions: ADR-035…038.

---

## 1. States and permissions

A business or branch is **active** (`archived_at IS NULL`) or **archived** (`archived_at` = when). A branch is
*effectively archived* when it **or its business** is archived; the API reports the effective state.

| Code | Grants | Roles |
|---|---|---|
| `businesses.archive` | Archive and restore businesses inside one's scope | Owner, Admin |
| `branches.archive` | Archive and restore branches inside one's scope | Owner, Admin |

Both roles are organization-wide (doc 14), so in practice they cover every business and branch. Managers keep `branches.manage` (create, rename) but cannot archive: archiving stops a branch's operations, which is an
organization-level decision. Archiving is not a structure edit, so `businesses.manage`/`branches.manage` do not imply it.

## 2. API (additive: new routes and response fields; nothing removed or renamed)

| Method and path | Permission | Result |
|---|---|---|
| `POST /v1/organizations/{org}/businesses/{id}/archive` | `businesses.archive` | 200 `BusinessInfo` |
| `POST /v1/organizations/{org}/businesses/{id}/restore` | `businesses.archive` | 200 `BusinessInfo` |
| `POST /v1/organizations/{org}/branches/{id}/archive` | `branches.archive` | 200 `BranchDetail` |
| `POST /v1/organizations/{org}/branches/{id}/restore` | `branches.archive` | 200 `BranchDetail` |

Body: `{ "expectedVersion": n }`. Each change increments `version` and sets `updatedAt`.

| Error | When |
|---|---|
| 404 `not_found` | Unknown, other tenant's, or outside the caller's scope (identical to nonexistent, as in doc 16) |
| 403 `forbidden` | Missing permission, or a resource visible but outside the scope the permission needs (audited `permission_denied`) |
| 409 `version_conflict` | `expectedVersion` is stale (checked first) |
| 409 `invalid_state` | Archive of an archived resource, restore of an active one |
| 409 `business_archived` | Restore of a branch whose business is archived (restore the business first) |

Response fields added to `BusinessInfo`: `status` (`active`/`archived`), `archivedAt`. Added to `BranchDetail`:
`status`, `archivedAt` (effective: the earlier of the branch's and its business's archive time) and
`syncHeldFromSequence` (§3). These are **additive** fields on user-facing responses. Gateways never read these
responses, so ADR-013 (frozen gateway wire shapes) is unaffected. The OpenAPI document is regenerated (50 operations).

Concurrency: archive and restore take the organization-row lock (`FOR NO KEY UPDATE`, doc 16 §3) and update
conditionally on the version, so concurrent archives, renames, restores and branch creations are serialized: exactly
one of several same-version requests wins; the others get 409.

Audit (ids and versions only, never names): `business_archived`, `business_restored` (`business=…;version=n`),
`branch_archived`, `branch_restored` (`branch=…;business=…;version=n`); refused attempts record `permission_denied`.
The platform command `name-conflicts` records `platform_name_conflicts_listed` (§4).

### What "archived" prevents

| Operation | Archived branch (or its business) | Archived business |
|---|---|---|
| Rename (API) | 409 `branch_archived` | 409 `business_archived` |
| Create a branch in it (API, CLI `branch-create`) | — | 409 `business_archived` / CLI exit 2 |
| Issue a gateway code (CLI `gateway-code`) | refused, exit 2 | refused for its branches |
| Register a gateway with an earlier code | 409 `branch_archived`; the code is **not** consumed (usable after restore) | same |
| Create a report key scoped to it (CLI `report-key`) | refused, exit 2 | refused |
| Invite a member scoped to it | 409 `branch_archived` | 409 `business_archived` |
| Accept new sales from its gateway | held (§3) | held (§3) |

### What "archived" keeps

Everything: sales, orders, payments, sync events, branch sync state, gateway credentials, memberships, report keys and
the security log. Reads are unchanged: lists and reads still return archived resources (with their `status`), report
keys still read their orders, and the gateway can still read its sync state (recovery). An archived name stays
reserved: a new sibling cannot take it. Restore returns the resource to exactly its previous active state.

There is **no hard delete and no tenant reassignment**, by design (ADR-035).

## 3. Offline gateways and reconciliation (no data loss)

A gateway can be offline when its branch is archived, and may have taken sales in the meantime. The cloud decides per
event, using the event's `occurredAt` (gateway clock):

1. Events that occurred **at or before** the archive time are accepted as usual. They are legitimate sales of an
   active branch that simply had not synchronized yet.
2. The first event that occurred **after** the archive stops the batch with the rejection code `branch_archived`
   (new value of the existing `rejected.code`; the batch shape is unchanged). Accepted events before it are committed,
   exactly as for any other rejection.
3. The gateway treats it like every other rejection (doc 07 §4.4): sync is **blocked at that sequence** and retried with
   backoff. The event stays in the outbox, and so do all later ones. Nothing is skipped or deleted; `status` shows
   `blocked_sequence` and the error.
4. The cloud records the hold in `branch_sync_states.held_sequence`/`held_since` (and logs it once per new hold). The
   API exposes it as `syncHeldFromSequence` on the branch, so an operator sees that sales are waiting.
5. **Restore** → the next retry is accepted, the held sales synchronize exactly once (sequence and event-id uniqueness
   still apply), and the hold is cleared. No gateway change, re-registration or manual step is needed.

The archive-time check reads the branch and business rows `FOR SHARE`, so an archive waits for in-flight batches and
every later batch sees it.

**Operating rule.** Archiving a branch that still has a gateway in use holds its new sales in that gateway until the
branch is restored. Before archiving: stop sales at the branch, wait for `syncHeldFromSequence` to stay null and for the
gateway's `status` to show no backlog, then (optionally) revoke its gateway credential. If sales were taken after the
archive by mistake, restore the branch: they synchronize. The cloud never drops them, and the gateway never discards
them.

Why not refuse the whole batch or accept everything? Refusing everything would lose the legitimate pre-archive tail of
an offline gateway; accepting everything would let an archived branch keep operating indefinitely. The time-based split
keeps history complete and gives archiving a real effect, without new gateway code (ADR-036).

**Clock caveat.** `occurredAt` comes from the gateway's clock. A gateway with a clock far behind could have
post-archive sales accepted as pre-archive. They are still real sales of that branch, and correctly recorded, so this
affects only how strictly archiving stops operations, not integrity.

## 4. Data integrity: sibling-name uniqueness

**Before (2.1F).** Names were unique per sibling set (businesses in an organization, branches in a business) only in
the API (`StructureService`, ordinal, case-insensitive in C#). The CLI did not check names. There was no database
constraint.

**Now.**
- The CLI `business-create`/`branch-create` apply the same rule as the API (exit 2 on a duplicate).
- Migration `CloudLifecycle` creates two unique indexes, **only if no duplicate exists**:
  - `ux_businesses_name` on `(organization_id, lower(name))`;
  - `ux_branches_name` on `(organization_id, business_id, lower(name))`.
  If duplicates exist, the migration still succeeds: it skips that index and raises a PostgreSQL `WARNING`. It never
  renames or deletes data.
- `check-config` prints `name_uniqueness=enforced` or `not_enforced` (a warning, not a failure: the service still
  refuses new duplicates).
- `Pos.Cloud name-conflicts` (platform role; changes no data) lists each conflicting set with its organization,
  business and record ids only (exit 1 if any), and writes one `platform_name_conflicts_listed` audit row
  (`sets=n`) per organization listed (ADR-034). The owner then renames records through the API.
- `Pos.Cloud enforce-unique-names` (schema owner; idempotent) creates the missing indexes once the conflicts are gone
  (exit 0 when both exist).

`lower()` in PostgreSQL follows the database collation. With `--locale=C` it folds ASCII only, so `Café`/`CAFÉ` are not
caught by the index. The service and CLI checks (Unicode case-insensitive) remain the primary rule; the index is the
backstop against races, scripts and direct SQL.

## 5. Deployment

### Order (unchanged, plus one check)

1. `Pos.Cloud migrate` as the schema owner (`POS_CLOUD_MIGRATION_DB`). Migration `CloudLifecycle` adds nullable
   columns and the indexes when possible; it is additive and safe on a live database. The index creation takes a short
   `SHARE` lock on `businesses`/`branches` (small tables).
2. Runtime grants (doc 15 §5), then `platform-grants` (doc 16 §4). **No new grant is needed**: the new columns are on
   tables both roles already use, and `name-conflicts` only reads `businesses`/`branches`, which the platform role
   already selects.
3. `Pos.Cloud check-config …` → exit 0. Read `name_uniqueness=`; if `not_enforced`, follow §4.

Rollback: the migration's `Down` drops the indexes and columns. Archive states are lost on rollback (resources become
active again); no sales data is affected.

### Rehearsal script

`scripts/ci-deploy-check.ps1 [-Configuration Debug|Release]` performs the whole deployment on a throwaway cluster:
- initdb from `PGBIN`/`POS_PG_BIN`, on loopback, in a temporary folder;
- the provider admin creates `pos_owner` (schema owner, **not** superuser), `pos_app` (NOBYPASSRLS) and `pos_platform`
  (BYPASSRLS), and the database owned by `pos_owner`;
- the schema owner runs `migrate`, the runtime grants and the printed platform grants;
- `check-config` must exit 0 and print `platform_role=ok` and `name_uniqueness=enforced`;
- the cluster is stopped and deleted in all cases. Passwords are random and never printed.

It runs in CI after the tests and in `scripts/test.ps1`.

### Managed PostgreSQL (BYPASSRLS) requirements

The design needs three roles. What a managed service must allow:

| Need | Why | Typical managed-service situation |
|---|---|---|
| A non-superuser schema owner that can `CREATE` in `public`, create functions (`SECURITY DEFINER`) and indexes | Migrations, RLS policies, narrow lookups | Generally available (the database owner) |
| A runtime role **without** BYPASSRLS that owns nothing | RLS applies to the service | Always available |
| A platform role **with BYPASSRLS**, not superuser, not owner | Cross-tenant provisioning (doc 16 §4) | **Varies**: some services let the admin role grant BYPASSRLS (it must hold it itself); others reserve it |
| `CREATE ROLE` by the provider's admin role | The two application roles | Generally available |
| `set_config` of custom `app.*` settings at transaction level | Tenant context (doc 15) | Available (no superuser needed) |

Before choosing a provider, verify in a trial instance:

```sql
CREATE ROLE pos_platform LOGIN PASSWORD '…' BYPASSRLS NOSUPERUSER NOCREATEDB NOCREATEROLE;
SELECT rolbypassrls FROM pg_roles WHERE rolname = 'pos_platform';   -- must be true
```

then run the rehearsal steps (or `check-config`) against it. If BYPASSRLS cannot be granted, **do not** fall back to the
schema owner (refused by design, ADR-032): the platform commands would need a per-command tenant context instead, which
is a design change to schedule before using that provider. The current status is recorded as a deployment prerequisite
(ADR-038).

## 6. CI readiness

| Item | Status |
|---|---|
| Sequential assemblies | `dotnet test … -m:1` (unchanged) |
| xUnit parallelism ≤ 2 | Added: `-- xUnit.MaxParallelThreads=2` in CI and `scripts/test.ps1` (was uncapped in CI) |
| PostgreSQL roles and grants | Tests create `pos_app` + `pos_platform` per cluster with the documented grants (unchanged); the rehearsal now adds a non-superuser schema owner and checks the full deployment |
| `check-config` in CI | Added (rehearsal step in the `dotnet` job, Debug and Release) |
| PostgreSQL on the runner | `PGBIN` checked explicitly (unchanged); the rehearsal also needs `psql.exe` from the same folder |
| Windows/WebView2 for E2E | `e2e` job checks the WebView2 runtime registry key and builds Debug + Release before the 5 scripts run sequentially (unchanged; reviewed) |
| Reliability suite | Still excluded (`POS_RELIABILITY` empty) and manual (`reliability.yml`) |

Still not verified: the workflows have never run on GitHub (nothing is pushed). Runner-specific assumptions fail at
an explicit step with a clear message (doc 11 §1).

## 7. Tests

| Requirement | Test |
|---|---|
| Archive/restore permissions, versions, states, audit, 404 across tenants | `LifecycleTests.Archive_and_restore_need_their_permission_a_current_version_and_stay_inside_the_tenant` |
| Provisioning denied while archived (code, registration, branch create API/CLI, rename, invitation, report key); history retained; code reusable after restore | `LifecycleTests.Archived_resources_accept_no_new_provisioning_and_keep_their_history` |
| Offline reconciliation (protocol level): earlier events accepted, later held, retries idempotent, restore releases, business archive too | `LifecycleTests.An_offline_gateway_reconciles_earlier_sales_and_holds_later_ones_until_restore_without_losing_any` |
| Offline reconciliation with the **real gateway** (outbox kept, blocked, resumes after restore) | `CloudSyncTests.A_real_gateway_offline_during_an_archive_reconciles_earlier_sales_and_holds_later_ones_until_restore` |
| Concurrent archives, rename vs archive, creations vs business archive | `LifecycleTests.Concurrent_lifecycle_operations_are_serialized` |
| Database name uniqueness, legacy conflicts reported and untouched, enforcement after fix, `check-config` report | `LifecycleTests.Database_enforces_sibling_name_uniqueness_and_reports_legacy_conflicts_without_changing_them` |
| Role and RLS regressions | Existing `RowLevelSecurityTests` and `StructureManagementTests` (unchanged, passing), permission catalog in `AccessControlTests`, OpenAPI drift in `ApiFoundationTests`, plus the deployment rehearsal |

## 8. Limitations and residual risks (honest)

1. **Archiving relies on the gateway clock** for the pre/post split (§3). Sales are never lost either way.
2. **Archived gateways keep retrying** with backoff until restored or revoked. This is harmless load, but an operator
   must notice it (`syncHeldFromSequence`, gateway `status`). There is no notification yet.
3. **The DB index folds ASCII case only** under the C collation (§4); non-ASCII case variants rely on the service
   check.
4. **Legacy duplicates block the index** until an owner renames them; `check-config` keeps warning meanwhile.
5. **Managed PostgreSQL BYPASSRLS** support is not verified with a specific provider (§5).
6. **CI has never run on GitHub**; first runs must be watched (doc 11).
7. Deferred, as requested: shared (multi-instance) rate limiting, report-key management API, hard deletion and moves.

## 9. Validation status: provisionally validated (not fully validated)

Phase 2.1G is committed **provisionally validated**: targeted and security-critical tests and both builds pass on
the final code, but the full regression was not completed. A full sequential run was stopped by the host for low
memory, and per the testing policy, full regression now runs at major milestones and in GitHub CI once pushing is
authorized.

**Passed on the final code (2026-11-30):**

| Check | Result |
|---|---|
| `dotnet build PosSaaS.slnx` Debug / Release | 0 warnings, 0 errors / 0 warnings, 0 errors |
| Cloud, targeted + security-critical classes (Debug): `LifecycleTests`, `AccessControlTests`, `ApiFoundationTests`, `StructureManagementTests`, `RowLevelSecurityTests`, `CloudSyncTests`, `GatewayProvisioningTests`, `MultiTenantTests`, `CloudSecurityTests` | 53/53 passed |
| `scripts/ci-deploy-check.ps1` Debug / Release (roles, grants, RLS checks, `check-config`) | PASS / PASS |
| Core (Debug, during the interrupted run; Core unchanged) | 135/135 |
| Gateway (Debug, during the interrupted run; gateway unchanged) | 39/39 |

**Outstanding regression (to run at the next milestone or in CI):**
- Cloud, remaining classes (Debug): `CloudProtocolTests`, `CloudRecoveryTests`, `HardeningTests`, `ReliabilityTests`
  (opt-in, skipped by default), `UserAuthTests`, `UserMfaTests`.
- The whole Release suite: Core, Gateway, Cloud.
- The E2E build (`scripts/build.ps1`) and all 5 E2E scripts: `cloud-sync`, `lan-gateway`, `print-queue`,
  `release-no-remote-debugging`, `restart-persistence`.

Why the risk is low but not zero: the outstanding cloud classes exercise authentication, MFA, the sync protocol,
recovery and hardening. This phase did not change those code paths. It did change the shared sync batch processing
(`SyncService`) and registration, both covered by the passing `CloudSyncTests` and `GatewayProvisioningTests`.
`CloudProtocolTests` and `CloudRecoveryTests` also go through `SyncService`, and E2E `cloud-sync` goes through
registration and sync end to end. These are the first to run. Release-only differences (fault injection compiled
out) were checked by the Release build only.

**Known risks:** see §8.
