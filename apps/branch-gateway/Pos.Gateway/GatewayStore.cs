using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using Microsoft.Data.Sqlite;
using Microsoft.Extensions.Logging;
using Pos.Core;
using Pos.Core.Data;
using Pos.Core.Gateway;

namespace Pos.Gateway;

public sealed record GatewayIdentity(string BranchId, string BranchName, string CreatedAt);

public sealed record TerminalRecord(string Id, string BranchId, string Name, byte[] PublicKey, string Status, string EnrolledAt, string? RevokedAt, string? LastSeenAt,
    string Kind = "till")
{
    public bool IsWaiter => Kind == "waiter";
}

/// <summary>
/// The gateway's SQLite file. It reuses the POS schema (catalog, print destinations, print queue) so
/// the existing printing subsystem runs unchanged, and adds the gateway tables on top. Single writer:
/// all shared-state mutations go through <see cref="OrderService"/> under one lock.
/// </summary>
public sealed partial class GatewayStore
{
    public const string DatabaseFileName = "gateway.db";

    // Append-only, tracked in gateway_schema (PRAGMA user_version belongs to the POS schema).
    private static readonly string[] Migrations =
    [
        """
        CREATE TABLE gateway_identity (
            id          INTEGER NOT NULL PRIMARY KEY CHECK (id = 1),
            branch_id   TEXT    NOT NULL,
            branch_name TEXT    NOT NULL,
            created_at  TEXT    NOT NULL
        );

        CREATE TABLE terminals (
            id          TEXT NOT NULL PRIMARY KEY,
            branch_id   TEXT NOT NULL,
            name        TEXT NOT NULL,
            public_key  BLOB NOT NULL,
            status      TEXT NOT NULL CHECK (status IN ('active', 'revoked')),
            enrolled_at TEXT NOT NULL,
            revoked_at  TEXT NULL,
            last_seen_at TEXT NULL
        );

        -- One-time pairing codes; only a SHA-256 hash is stored.
        CREATE TABLE enrollment_codes (
            code_hash     TEXT NOT NULL PRIMARY KEY,
            terminal_name TEXT NOT NULL,
            created_at    TEXT NOT NULL,
            expires_at    TEXT NOT NULL,
            used_at       TEXT NULL,
            used_by       TEXT NULL REFERENCES terminals (id)
        );

        CREATE TABLE shared_orders (
            id           TEXT    NOT NULL PRIMARY KEY,
            branch_id    TEXT    NOT NULL,
            number       INTEGER NOT NULL UNIQUE,
            label        TEXT    NULL,
            status       TEXT    NOT NULL CHECK (status IN ('open', 'submitted')),
            version      INTEGER NOT NULL CHECK (version >= 1),
            currency     TEXT    NOT NULL,
            created_by   TEXT    NOT NULL REFERENCES terminals (id),
            created_at   TEXT    NOT NULL,
            updated_by   TEXT    NOT NULL REFERENCES terminals (id),
            updated_at   TEXT    NOT NULL,
            submitted_by TEXT    NULL REFERENCES terminals (id),
            submitted_at TEXT    NULL
        );

        CREATE TABLE shared_order_lines (
            order_id         TEXT    NOT NULL REFERENCES shared_orders (id),
            product_id       TEXT    NOT NULL REFERENCES products (id),
            line_no          INTEGER NOT NULL,
            product_name     TEXT    NOT NULL,
            unit_price_minor INTEGER NOT NULL CHECK (unit_price_minor >= 0),
            quantity         INTEGER NOT NULL CHECK (quantity BETWEEN 1 AND 999),
            PRIMARY KEY (order_id, product_id)
        );

        -- Ordered operation journal + idempotency store. position is the branch log cursor.
        CREATE TABLE operations (
            position         INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
            operation_id     TEXT    NOT NULL UNIQUE,
            terminal_id      TEXT    NOT NULL REFERENCES terminals (id),
            type             TEXT    NOT NULL,
            status           TEXT    NOT NULL CHECK (status IN ('applied', 'abandoned')),
            order_id         TEXT    NULL REFERENCES shared_orders (id),
            expected_version INTEGER NULL,
            result_version   INTEGER NULL,
            request_hash     TEXT    NULL,
            response_json    TEXT    NULL,
            at               TEXT    NOT NULL
        );

        CREATE INDEX ix_operations_order ON operations (order_id, position);

        -- At most ONE print intent per (order, station), enforced by the primary key even if the
        -- idempotency layer were bypassed. Each intent is a durable print_jobs row (Phase 1.2 queue).
        CREATE TABLE print_intents (
            order_id     TEXT NOT NULL REFERENCES shared_orders (id),
            station_id   TEXT NOT NULL REFERENCES print_destinations (id),
            print_job_id TEXT NOT NULL UNIQUE REFERENCES print_jobs (id),
            operation_id TEXT NOT NULL REFERENCES operations (operation_id),
            created_at   TEXT NOT NULL,
            PRIMARY KEY (order_id, station_id)
        );
        """,
        // Phase 1.4: cloud synchronization. Existing identities (branch, terminals) are unchanged.
        """
        -- Durable outbox: one immutable event per committed change, written in the SAME transaction as the
        -- change. sequence is contiguous (1, 2, 3…) and is the branch's position in the cloud event log.
        -- Rows are never deleted: acknowledged ones keep acked_at (audit, resend after a cloud restore).
        CREATE TABLE sync_outbox (
            sequence           INTEGER NOT NULL PRIMARY KEY CHECK (sequence >= 1),
            event_id           TEXT    NOT NULL UNIQUE,
            type               TEXT    NOT NULL,
            operation_position INTEGER NULL REFERENCES operations (position),
            payload            TEXT    NOT NULL,
            created_at         TEXT    NOT NULL,
            attempts           INTEGER NOT NULL DEFAULT 0,
            last_attempt_at    TEXT    NULL,
            acked_at           TEXT    NULL
        );

        -- Link to the cloud tenant hierarchy. The gateway's private key is DPAPI-protected (account running
        -- the gateway); the cloud only knows the public key. pending_code is a one-time provisioning code,
        -- consumed by the running gateway and then cleared.
        CREATE TABLE cloud_link (
            id                INTEGER NOT NULL PRIMARY KEY CHECK (id = 1),
            cloud_url         TEXT    NOT NULL,
            cloud_pin         TEXT    NULL,
            pending_code      TEXT    NULL,
            gateway_id        TEXT    NULL,
            organization_id   TEXT    NULL,
            organization_name TEXT    NULL,
            business_id       TEXT    NULL,
            business_name     TEXT    NULL,
            private_key       BLOB    NULL,
            requested_at      TEXT    NOT NULL,
            linked_at         TEXT    NULL,
            CHECK ((gateway_id IS NULL) = (private_key IS NULL))
        );

        CREATE TABLE sync_state (
            id                   INTEGER NOT NULL PRIMARY KEY CHECK (id = 1),
            acked_sequence       INTEGER NOT NULL DEFAULT 0,
            catalog_hash         TEXT    NULL,
            last_success_at      TEXT    NULL,
            last_attempt_at      TEXT    NULL,
            consecutive_failures INTEGER NOT NULL DEFAULT 0,
            last_error           TEXT    NULL,
            blocked_sequence     INTEGER NULL
        );

        INSERT INTO sync_state (id) VALUES (1);
        """,
        // Phase 1.5: backup, restore, recovery.
        """
        -- Anything other than 'normal' blocks shared writes (and their idempotency resolution) until an operator
        -- verifies the recovery: restored (from a backup), cloud_ahead (the cloud holds events this database does not),
        -- reconciled (cloud-confirmed events imported, awaiting verification), fenced (credential revoked: replaced).
        CREATE TABLE recovery_state (
            id        INTEGER NOT NULL PRIMARY KEY CHECK (id = 1),
            status    TEXT    NOT NULL CHECK (status IN ('normal', 'restored', 'cloud_ahead', 'reconciled', 'fenced')),
            reason    TEXT    NULL,
            since     TEXT    NULL,
            backup_id TEXT    NULL
        );

        INSERT INTO recovery_state (id, status) VALUES (1, 'normal');

        -- Differences found during recovery, kept for an operator decision (never discarded). blocking = 1 keeps
        -- the gateway out of 'normal' until resolved.
        CREATE TABLE recovery_quarantine (
            id          INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
            kind        TEXT    NOT NULL,
            blocking    INTEGER NOT NULL CHECK (blocking IN (0, 1)),
            sequence    INTEGER NULL,
            event_id    TEXT    NULL,
            detail      TEXT    NOT NULL,
            payload     TEXT    NULL,
            created_at  TEXT    NOT NULL,
            resolved_at TEXT    NULL,
            resolution  TEXT    NULL
        );

        CREATE TABLE backup_config (
            id               INTEGER NOT NULL PRIMARY KEY CHECK (id = 1),
            directory        TEXT    NOT NULL,
            interval_seconds INTEGER NOT NULL CHECK (interval_seconds BETWEEN 10 AND 604800),
            keep             INTEGER NOT NULL CHECK (keep BETWEEN 1 AND 1000)
        );

        CREATE TABLE backup_runs (
            id          INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
            started_at  TEXT    NOT NULL,
            finished_at TEXT    NULL,
            status      TEXT    NOT NULL CHECK (status IN ('ok', 'failed')),
            file        TEXT    NULL,
            sha256      TEXT    NULL,
            sequence    INTEGER NULL,
            offsite     INTEGER NULL,
            error       TEXT    NULL
        );
        """,
        // 4: the registration key is created once per provisioning code and kept (DPAPI-protected) until the cloud
        // confirms, so a registration whose reply was lost is retried with the same identity (idempotent in the cloud).
        """
        ALTER TABLE cloud_link ADD COLUMN pending_private_key BLOB NULL;
        """,
        // 5 — Phase 2.2B: cloud-managed catalog (doc 19). Existing products are kept as they are ('local', column added by POS
        // schema v4); the cloud catalog is staged first and only replaces the local one after an explicit « catalog-adopt »
        // (the old one is archived, never deleted). In 'cloud' mode, triggers refuse any product change that is not a
        // snapshot being applied. Idempotent (an upgraded pre-1.4 database replays migrations 2…).
        """
        CREATE TABLE IF NOT EXISTS catalog_state (
            id                 INTEGER NOT NULL PRIMARY KEY CHECK (id = 1),
            mode               TEXT    NOT NULL CHECK (mode IN ('local', 'cloud')),
            business_id        TEXT    NULL,
            revision           INTEGER NULL CHECK (revision >= 0),
            content_hash       TEXT    NULL,
            currency           TEXT    NULL,
            applied_at         TEXT    NULL,
            adopted_at         TEXT    NULL,
            staged_revision    INTEGER NULL,
            staged_snapshot    TEXT    NULL,
            staged_at          TEXT    NULL,
            adopt_requested_at TEXT    NULL,
            last_check_at      TEXT    NULL,
            last_error         TEXT    NULL,
            CHECK (mode = 'local' OR (business_id IS NOT NULL AND revision IS NOT NULL AND content_hash IS NOT NULL)),
            CHECK ((staged_revision IS NULL) = (staged_snapshot IS NULL))
        );

        INSERT OR IGNORE INTO catalog_state (id, mode) VALUES (1, 'local');

        -- Mirror of the cloud categories (display order, archive state).
        CREATE TABLE IF NOT EXISTS catalog_categories (
            id         TEXT    NOT NULL PRIMARY KEY,
            name       TEXT    NOT NULL,
            sort_order INTEGER NOT NULL,
            archived   INTEGER NOT NULL CHECK (archived IN (0, 1))
        );

        -- Append-only trail: every applied revision, and at adoption the complete previous local catalog (JSON).
        CREATE TABLE IF NOT EXISTS catalog_history (
            id           INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
            kind         TEXT    NOT NULL CHECK (kind IN ('adopted', 'applied')),
            revision     INTEGER NOT NULL,
            content_hash TEXT    NOT NULL,
            products     INTEGER NOT NULL,
            previous     TEXT    NULL,
            created_at   TEXT    NOT NULL
        );

        -- Holds a row only inside the transaction that applies a cloud snapshot (never committed).
        CREATE TABLE IF NOT EXISTS catalog_write_guard (token INTEGER NOT NULL);

        CREATE TRIGGER IF NOT EXISTS products_cloud_managed_insert BEFORE INSERT ON products
        WHEN (SELECT mode FROM catalog_state WHERE id = 1) = 'cloud' AND NOT EXISTS (SELECT 1 FROM catalog_write_guard)
        BEGIN SELECT RAISE(ABORT, 'catalog_cloud_managed'); END;

        CREATE TRIGGER IF NOT EXISTS products_cloud_managed_update BEFORE UPDATE ON products
        WHEN (SELECT mode FROM catalog_state WHERE id = 1) = 'cloud' AND NOT EXISTS (SELECT 1 FROM catalog_write_guard)
        BEGIN SELECT RAISE(ABORT, 'catalog_cloud_managed'); END;

        CREATE TRIGGER IF NOT EXISTS products_cloud_managed_delete BEFORE DELETE ON products
        WHEN (SELECT mode FROM catalog_state WHERE id = 1) = 'cloud'
        BEGIN SELECT RAISE(ABORT, 'catalog_cloud_managed'); END;

        CREATE TRIGGER IF NOT EXISTS catalog_categories_cloud_managed_insert BEFORE INSERT ON catalog_categories
        WHEN NOT EXISTS (SELECT 1 FROM catalog_write_guard)
        BEGIN SELECT RAISE(ABORT, 'catalog_cloud_managed'); END;

        CREATE TRIGGER IF NOT EXISTS catalog_categories_cloud_managed_update BEFORE UPDATE ON catalog_categories
        WHEN NOT EXISTS (SELECT 1 FROM catalog_write_guard)
        BEGIN SELECT RAISE(ABORT, 'catalog_cloud_managed'); END;

        CREATE TRIGGER IF NOT EXISTS catalog_categories_cloud_managed_delete BEFORE DELETE ON catalog_categories
        WHEN NOT EXISTS (SELECT 1 FROM catalog_write_guard)
        BEGIN SELECT RAISE(ABORT, 'catalog_cloud_managed'); END;
        """,

        // 6 — Phase 2.2C: branch staff from the cloud, PIN guard, staff audit, operator attribution and cancellation (doc 20).
        // shared_orders.status keeps its CHECK (open/submitted): a cancelled order is one with cancelled_at set (computed status).
        """
        CREATE TABLE staff_state (
            id            INTEGER NOT NULL PRIMARY KEY CHECK (id = 1),
            business_id   TEXT    NULL,
            revision      INTEGER NULL,
            content_hash  TEXT    NULL,
            pin_key       BLOB    NULL, -- DPAPI-protected
            applied_at    TEXT    NULL,
            last_check_at TEXT    NULL,
            last_error    TEXT    NULL,
            CHECK ((revision IS NULL) = (pin_key IS NULL))
        );

        INSERT INTO staff_state (id) VALUES (1);

        CREATE TABLE staff_members (
            id           TEXT NOT NULL PRIMARY KEY,
            display_name TEXT NOT NULL,
            role         TEXT NOT NULL CHECK (role IN ('caissier', 'serveur', 'manager')),
            permissions  TEXT NOT NULL, -- JSON array
            pin_verifier TEXT NULL UNIQUE
        );

        -- PIN guessing guard, persisted so a restart does not reset it. scope: 'terminal:<id>' or 'branch'.
        CREATE TABLE pin_guard (
            scope        TEXT    NOT NULL PRIMARY KEY,
            failures     INTEGER NOT NULL,
            window_start TEXT    NOT NULL,
            locked_until TEXT    NULL,
            lockouts     INTEGER NOT NULL
        );

        -- Append-only: sign-ins, failures, lockouts, approvals, revocations. Never contains a PIN.
        CREATE TABLE staff_audit (
            id          INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
            at          TEXT    NOT NULL,
            kind        TEXT    NOT NULL,
            terminal_id TEXT    NULL,
            staff_id    TEXT    NULL,
            detail      TEXT    NULL
        );

        ALTER TABLE shared_orders ADD COLUMN created_by_operator_id TEXT NULL;
        ALTER TABLE shared_orders ADD COLUMN created_by_operator_name TEXT NULL;
        ALTER TABLE shared_orders ADD COLUMN updated_by_operator_name TEXT NULL;
        ALTER TABLE shared_orders ADD COLUMN submitted_by_operator_id TEXT NULL;
        ALTER TABLE shared_orders ADD COLUMN submitted_by_operator_name TEXT NULL;
        ALTER TABLE shared_orders ADD COLUMN cancelled_at TEXT NULL;
        ALTER TABLE shared_orders ADD COLUMN cancelled_by_operator_id TEXT NULL;
        ALTER TABLE shared_orders ADD COLUMN cancelled_by_operator_name TEXT NULL;
        ALTER TABLE shared_orders ADD COLUMN cancel_reason TEXT NULL;
        ALTER TABLE shared_orders ADD COLUMN cancel_approved_by_id TEXT NULL;
        ALTER TABLE shared_orders ADD COLUMN cancel_approved_by_name TEXT NULL;
        ALTER TABLE operations ADD COLUMN operator_id TEXT NULL;
        """,

        // 7 — Phase 2.3: a gateway activated from the setup wizard (new installation, no local history to keep) adopts the
        // first cloud catalog it receives without an operator command.
        """
        ALTER TABLE catalog_state ADD COLUMN auto_adopt INTEGER NOT NULL DEFAULT 0 CHECK (auto_adopt IN (0, 1));
        """,

        // 8 — Phase 2.4A: payments, discount and refunds (doc 22). Payments and refunds are immutable (triggers refuse any
        // UPDATE or DELETE); once an order has a payment its lines and its discount are frozen (triggers again, in addition
        // to the checks of OrderService). A settled order has paid_at set (computed status 'paid').
        """
        ALTER TABLE shared_orders ADD COLUMN discount_kind TEXT NULL CHECK (discount_kind IN ('pct', 'amount'));
        ALTER TABLE shared_orders ADD COLUMN discount_value INTEGER NULL CHECK (discount_value > 0);
        ALTER TABLE shared_orders ADD COLUMN discount_reason TEXT NULL;
        ALTER TABLE shared_orders ADD COLUMN discount_by_operator_id TEXT NULL;
        ALTER TABLE shared_orders ADD COLUMN discount_by_operator_name TEXT NULL;
        ALTER TABLE shared_orders ADD COLUMN discount_approved_by_id TEXT NULL;
        ALTER TABLE shared_orders ADD COLUMN discount_approved_by_name TEXT NULL;
        ALTER TABLE shared_orders ADD COLUMN discount_at TEXT NULL;
        ALTER TABLE shared_orders ADD COLUMN split_parts INTEGER NULL CHECK (split_parts BETWEEN 2 AND 12);
        ALTER TABLE shared_orders ADD COLUMN split_base_minor INTEGER NULL CHECK (split_base_minor > 0);
        ALTER TABLE shared_orders ADD COLUMN paid_at TEXT NULL;

        CREATE TABLE order_payments (
            id             TEXT    NOT NULL PRIMARY KEY,
            order_id       TEXT    NOT NULL REFERENCES shared_orders (id),
            seq            INTEGER NOT NULL CHECK (seq >= 1),
            method         TEXT    NOT NULL CHECK (method IN ('cash', 'card')),
            amount_minor   INTEGER NOT NULL CHECK (amount_minor > 0),
            tendered_minor INTEGER NOT NULL,
            change_minor   INTEGER NOT NULL CHECK (change_minor >= 0),
            allocation     TEXT    NULL CHECK (allocation IN ('part', 'items', 'custom')),
            part_index     INTEGER NULL,
            part_count     INTEGER NULL,
            items_json     TEXT    NULL,
            label          TEXT    NULL,
            operator_id    TEXT    NULL,
            operator_name  TEXT    NULL,
            terminal_id    TEXT    NOT NULL,
            operation_id   TEXT    NOT NULL UNIQUE,
            created_at     TEXT    NOT NULL,
            UNIQUE (order_id, seq),
            CHECK (tendered_minor = amount_minor + change_minor),
            CHECK (method = 'cash' OR change_minor = 0),
            CHECK ((allocation = 'part') = (part_index IS NOT NULL AND part_count IS NOT NULL)),
            CHECK ((allocation = 'items') = (items_json IS NOT NULL))
        );

        CREATE UNIQUE INDEX ux_order_payments_part ON order_payments (order_id, part_index) WHERE part_index IS NOT NULL;

        CREATE TABLE order_refunds (
            id               TEXT    NOT NULL PRIMARY KEY,
            order_id         TEXT    NOT NULL REFERENCES shared_orders (id),
            seq              INTEGER NOT NULL CHECK (seq >= 1),
            method           TEXT    NOT NULL CHECK (method IN ('cash', 'card')),
            amount_minor     INTEGER NOT NULL CHECK (amount_minor > 0),
            reason           TEXT    NOT NULL CHECK (length(reason) BETWEEN 1 AND 200),
            operator_id      TEXT    NULL,
            operator_name    TEXT    NULL,
            approved_by_id   TEXT    NULL,
            approved_by_name TEXT    NULL,
            terminal_id      TEXT    NOT NULL,
            operation_id     TEXT    NOT NULL UNIQUE,
            created_at       TEXT    NOT NULL,
            UNIQUE (order_id, seq)
        );

        CREATE TRIGGER order_payments_immutable_update BEFORE UPDATE ON order_payments BEGIN SELECT RAISE(ABORT, 'financial_record_immutable'); END;
        CREATE TRIGGER order_payments_immutable_delete BEFORE DELETE ON order_payments BEGIN SELECT RAISE(ABORT, 'financial_record_immutable'); END;
        CREATE TRIGGER order_refunds_immutable_update BEFORE UPDATE ON order_refunds BEGIN SELECT RAISE(ABORT, 'financial_record_immutable'); END;
        CREATE TRIGGER order_refunds_immutable_delete BEFORE DELETE ON order_refunds BEGIN SELECT RAISE(ABORT, 'financial_record_immutable'); END;

        CREATE TRIGGER order_lines_frozen_insert BEFORE INSERT ON shared_order_lines
        WHEN EXISTS (SELECT 1 FROM order_payments WHERE order_id = NEW.order_id)
        BEGIN SELECT RAISE(ABORT, 'order_lines_frozen'); END;
        CREATE TRIGGER order_lines_frozen_update BEFORE UPDATE ON shared_order_lines
        WHEN EXISTS (SELECT 1 FROM order_payments WHERE order_id = OLD.order_id)
        BEGIN SELECT RAISE(ABORT, 'order_lines_frozen'); END;
        CREATE TRIGGER order_lines_frozen_delete BEFORE DELETE ON shared_order_lines
        WHEN EXISTS (SELECT 1 FROM order_payments WHERE order_id = OLD.order_id)
        BEGIN SELECT RAISE(ABORT, 'order_lines_frozen'); END;

        CREATE TRIGGER order_discount_frozen BEFORE UPDATE OF discount_kind, discount_value, discount_reason ON shared_orders
        WHEN EXISTS (SELECT 1 FROM order_payments WHERE order_id = OLD.id)
            AND (OLD.discount_kind IS NOT NEW.discount_kind OR OLD.discount_value IS NOT NEW.discount_value OR OLD.discount_reason IS NOT NEW.discount_reason)
        BEGIN SELECT RAISE(ABORT, 'order_discount_frozen'); END;

        CREATE TRIGGER order_paid_final BEFORE UPDATE OF paid_at ON shared_orders
        WHEN OLD.paid_at IS NOT NULL AND NEW.paid_at IS NOT OLD.paid_at
        BEGIN SELECT RAISE(ABORT, 'order_paid_final'); END;
        """,

        // 9 — Phase 2.4B: cash sessions (doc 23). At most one open session per terminal (partial unique index). Movements
        // and blind counts are immutable; a closed session is final (no update, never deleted). Payments and refunds keep
        // the session of the till that recorded them (cash_session_id, set at insert: those rows are immutable already).
        """
        CREATE TABLE cash_sessions (
            id               TEXT    NOT NULL PRIMARY KEY,
            number           INTEGER NOT NULL UNIQUE CHECK (number >= 1),
            terminal_id      TEXT    NOT NULL,
            status           TEXT    NOT NULL CHECK (status IN ('open', 'closed')),
            version          INTEGER NOT NULL CHECK (version >= 1),
            float_minor      INTEGER NOT NULL CHECK (float_minor >= 0),
            open_note        TEXT    NULL,
            opened_at        TEXT    NOT NULL,
            opened_by_id     TEXT    NULL,
            opened_by_name   TEXT    NULL,
            closed_at        TEXT    NULL,
            closed_by_id     TEXT    NULL,
            closed_by_name   TEXT    NULL,
            expected_minor   INTEGER NULL,
            counted_minor    INTEGER NULL CHECK (counted_minor >= 0),
            diff_reason      TEXT    NULL,
            approved_by_id   TEXT    NULL,
            approved_by_name TEXT    NULL,
            report_json      TEXT    NULL,
            CHECK ((status = 'closed') = (closed_at IS NOT NULL AND expected_minor IS NOT NULL AND counted_minor IS NOT NULL AND report_json IS NOT NULL))
        );

        CREATE UNIQUE INDEX ux_cash_sessions_open ON cash_sessions (terminal_id) WHERE status = 'open';

        CREATE TABLE cash_movements (
            id               TEXT    NOT NULL PRIMARY KEY,
            session_id       TEXT    NOT NULL REFERENCES cash_sessions (id),
            seq              INTEGER NOT NULL CHECK (seq >= 1),
            kind             TEXT    NOT NULL CHECK (kind IN ('in', 'out')),
            amount_minor     INTEGER NOT NULL CHECK (amount_minor > 0),
            reason           TEXT    NOT NULL CHECK (length(reason) BETWEEN 1 AND 200),
            note             TEXT    NULL,
            operator_id      TEXT    NULL,
            operator_name    TEXT    NULL,
            approved_by_id   TEXT    NULL,
            approved_by_name TEXT    NULL,
            terminal_id      TEXT    NOT NULL,
            operation_id     TEXT    NOT NULL UNIQUE,
            created_at       TEXT    NOT NULL,
            UNIQUE (session_id, seq)
        );

        -- Every blind count (recounts included) is kept: the expected amount is only revealed once a count is recorded.
        CREATE TABLE cash_counts (
            id             TEXT    NOT NULL PRIMARY KEY,
            session_id     TEXT    NOT NULL REFERENCES cash_sessions (id),
            seq            INTEGER NOT NULL CHECK (seq >= 1),
            mode           TEXT    NOT NULL CHECK (mode IN ('denom', 'manual')),
            counts_json    TEXT    NULL,
            counted_minor  INTEGER NOT NULL CHECK (counted_minor >= 0),
            expected_minor INTEGER NOT NULL,
            operator_id    TEXT    NULL,
            operator_name  TEXT    NULL,
            terminal_id    TEXT    NOT NULL,
            operation_id   TEXT    NOT NULL UNIQUE,
            created_at     TEXT    NOT NULL,
            UNIQUE (session_id, seq),
            CHECK ((mode = 'denom') = (counts_json IS NOT NULL))
        );

        ALTER TABLE order_payments ADD COLUMN cash_session_id TEXT NULL REFERENCES cash_sessions (id);
        ALTER TABLE order_refunds ADD COLUMN cash_session_id TEXT NULL REFERENCES cash_sessions (id);
        CREATE INDEX ix_order_payments_session ON order_payments (cash_session_id) WHERE cash_session_id IS NOT NULL;
        CREATE INDEX ix_order_refunds_session ON order_refunds (cash_session_id) WHERE cash_session_id IS NOT NULL;

        CREATE TRIGGER cash_sessions_closed_final BEFORE UPDATE ON cash_sessions WHEN OLD.status = 'closed'
        BEGIN SELECT RAISE(ABORT, 'cash_session_closed'); END;
        CREATE TRIGGER cash_sessions_identity BEFORE UPDATE OF id, number, terminal_id, float_minor, opened_at, opened_by_id ON cash_sessions
        WHEN NEW.id IS NOT OLD.id OR NEW.number IS NOT OLD.number OR NEW.terminal_id IS NOT OLD.terminal_id OR NEW.float_minor IS NOT OLD.float_minor
            OR NEW.opened_at IS NOT OLD.opened_at OR NEW.opened_by_id IS NOT OLD.opened_by_id
        BEGIN SELECT RAISE(ABORT, 'cash_session_immutable'); END;
        CREATE TRIGGER cash_sessions_no_delete BEFORE DELETE ON cash_sessions BEGIN SELECT RAISE(ABORT, 'cash_session_immutable'); END;
        CREATE TRIGGER cash_movements_immutable_update BEFORE UPDATE ON cash_movements BEGIN SELECT RAISE(ABORT, 'financial_record_immutable'); END;
        CREATE TRIGGER cash_movements_immutable_delete BEFORE DELETE ON cash_movements BEGIN SELECT RAISE(ABORT, 'financial_record_immutable'); END;
        CREATE TRIGGER cash_counts_immutable_update BEFORE UPDATE ON cash_counts BEGIN SELECT RAISE(ABORT, 'financial_record_immutable'); END;
        CREATE TRIGGER cash_counts_immutable_delete BEFORE DELETE ON cash_counts BEGIN SELECT RAISE(ABORT, 'financial_record_immutable'); END;
        CREATE TRIGGER cash_movements_session_open BEFORE INSERT ON cash_movements
        WHEN (SELECT status FROM cash_sessions WHERE id = NEW.session_id) IS NOT 'open'
        BEGIN SELECT RAISE(ABORT, 'cash_session_closed'); END;
        CREATE TRIGGER cash_counts_session_open BEFORE INSERT ON cash_counts
        WHEN (SELECT status FROM cash_sessions WHERE id = NEW.session_id) IS NOT 'open'
        BEGIN SELECT RAISE(ABORT, 'cash_session_closed'); END;
        """,

        // 10 — Phase 2.4C: tables & orders (doc 24). The floor plan (rooms and tables, archived never deleted, each save a
        // revision), the order's service (mode, table, covers, customer, bill request), merge/discard as final states, at most
        // one active order per table, preparation in rounds (sent quantity per line, one ticket per order, round and station),
        // and closing-report prints counted by the gateway for every till.
        """
        CREATE TABLE floor_state (
            id              INTEGER NOT NULL PRIMARY KEY CHECK (id = 1),
            revision        INTEGER NOT NULL CHECK (revision >= 1),
            updated_at      TEXT    NOT NULL,
            updated_by_name TEXT    NULL
        );
        INSERT INTO floor_state (id, revision, updated_at) VALUES (1, 1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));

        CREATE TABLE floor_spaces (
            id         TEXT    NOT NULL PRIMARY KEY,
            name       TEXT    NOT NULL,
            sort_order INTEGER NOT NULL,
            archived   INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1))
        );
        INSERT INTO floor_spaces (id, name, sort_order) VALUES ('salle', 'Salle', 0);

        CREATE TABLE floor_tables (
            id         TEXT    NOT NULL PRIMARY KEY,
            number     INTEGER NOT NULL CHECK (number BETWEEN 1 AND 999),
            space_id   TEXT    NOT NULL REFERENCES floor_spaces (id),
            shape      TEXT    NOT NULL CHECK (shape IN ('round', 'square', 'rect')),
            x          INTEGER NOT NULL CHECK (x >= 0),
            y          INTEGER NOT NULL CHECK (y >= 0),
            w          INTEGER NOT NULL CHECK (w BETWEEN 40 AND 400),
            h          INTEGER NOT NULL CHECK (h BETWEEN 40 AND 400),
            capacity   INTEGER NOT NULL CHECK (capacity BETWEEN 1 AND 20),
            sort_order INTEGER NOT NULL,
            archived   INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1))
        );
        CREATE UNIQUE INDEX ux_floor_tables_number ON floor_tables (number) WHERE archived = 0;

        -- Every saved plan, for idempotent replays and the audit trail.
        CREATE TABLE floor_revisions (
            revision      INTEGER NOT NULL PRIMARY KEY CHECK (revision >= 1),
            operation_id  TEXT    NOT NULL UNIQUE,
            terminal_id   TEXT    NULL,
            operator_id   TEXT    NULL,
            operator_name TEXT    NULL,
            layout_json   TEXT    NOT NULL,
            at            TEXT    NOT NULL
        );
        CREATE TRIGGER floor_revisions_immutable_update BEFORE UPDATE ON floor_revisions BEGIN SELECT RAISE(ABORT, 'floor_revision_immutable'); END;
        CREATE TRIGGER floor_revisions_immutable_delete BEFORE DELETE ON floor_revisions BEGIN SELECT RAISE(ABORT, 'floor_revision_immutable'); END;

        ALTER TABLE shared_orders ADD COLUMN mode TEXT NOT NULL DEFAULT 'counter' CHECK (mode IN ('dine_in', 'takeaway', 'counter'));
        ALTER TABLE shared_orders ADD COLUMN table_id TEXT NULL; -- a floor_tables id (checked by the order service)
        ALTER TABLE shared_orders ADD COLUMN table_number INTEGER NULL;
        ALTER TABLE shared_orders ADD COLUMN space_name TEXT NULL;
        ALTER TABLE shared_orders ADD COLUMN covers INTEGER NULL CHECK (covers IS NULL OR covers BETWEEN 1 AND 99);
        ALTER TABLE shared_orders ADD COLUMN customer_name TEXT NULL;
        ALTER TABLE shared_orders ADD COLUMN bill_requested_at TEXT NULL;
        ALTER TABLE shared_orders ADD COLUMN merged_into_id TEXT NULL; -- a shared_orders id (set by the merge)
        ALTER TABLE shared_orders ADD COLUMN merged_at TEXT NULL;
        ALTER TABLE shared_orders ADD COLUMN discarded_at TEXT NULL;
        ALTER TABLE shared_orders ADD COLUMN rounds INTEGER NOT NULL DEFAULT 0 CHECK (rounds >= 0);
        UPDATE shared_orders SET rounds = 1 WHERE submitted_at IS NOT NULL;

        -- At most one active order per table (a paid, cancelled, merged or released order frees it).
        CREATE UNIQUE INDEX ux_shared_orders_table ON shared_orders (table_id)
        WHERE table_id IS NOT NULL AND cancelled_at IS NULL AND paid_at IS NULL AND merged_at IS NULL AND discarded_at IS NULL;
        CREATE INDEX ix_shared_orders_created ON shared_orders (created_at);

        -- Merged and released orders are final.
        CREATE TRIGGER shared_orders_closed_final BEFORE UPDATE ON shared_orders
        WHEN OLD.merged_at IS NOT NULL OR OLD.discarded_at IS NOT NULL
        BEGIN SELECT RAISE(ABORT, 'order_final'); END;

        ALTER TABLE shared_order_lines ADD COLUMN sent_quantity INTEGER NOT NULL DEFAULT 0 CHECK (sent_quantity >= 0);
        ALTER TABLE shared_order_lines ADD COLUMN sent_at TEXT NULL;
        UPDATE shared_order_lines SET sent_quantity = quantity,
            sent_at = (SELECT submitted_at FROM shared_orders o WHERE o.id = shared_order_lines.order_id)
        WHERE order_id IN (SELECT id FROM shared_orders WHERE submitted_at IS NOT NULL);

        -- What was sent to preparation is never taken back silently.
        CREATE TRIGGER shared_order_lines_sent_update BEFORE UPDATE ON shared_order_lines
        WHEN NEW.quantity < NEW.sent_quantity OR NEW.sent_quantity < OLD.sent_quantity
        BEGIN SELECT RAISE(ABORT, 'line_sent'); END;
        CREATE TRIGGER shared_order_lines_sent_delete BEFORE DELETE ON shared_order_lines
        WHEN OLD.sent_quantity > 0
        BEGIN SELECT RAISE(ABORT, 'line_sent'); END;

        -- After the first payment only the preparation progress of a line may change (never its product, price or quantity).
        DROP TRIGGER order_lines_frozen_update;
        CREATE TRIGGER order_lines_frozen_update BEFORE UPDATE ON shared_order_lines
        WHEN EXISTS (SELECT 1 FROM order_payments WHERE order_id = OLD.order_id)
            AND (NEW.quantity IS NOT OLD.quantity OR NEW.unit_price_minor IS NOT OLD.unit_price_minor OR NEW.product_id IS NOT OLD.product_id
                OR NEW.product_name IS NOT OLD.product_name OR NEW.order_id IS NOT OLD.order_id)
        BEGIN SELECT RAISE(ABORT, 'order_lines_frozen'); END;

        -- One preparation ticket per order, round and station.
        CREATE TABLE print_intents_v10 (
            order_id     TEXT    NOT NULL REFERENCES shared_orders (id),
            round        INTEGER NOT NULL CHECK (round >= 1),
            station_id   TEXT    NOT NULL REFERENCES print_destinations (id),
            print_job_id TEXT    NOT NULL UNIQUE REFERENCES print_jobs (id),
            operation_id TEXT    NOT NULL REFERENCES operations (operation_id),
            created_at   TEXT    NOT NULL,
            PRIMARY KEY (order_id, round, station_id)
        );
        INSERT INTO print_intents_v10 (order_id, round, station_id, print_job_id, operation_id, created_at)
            SELECT order_id, 1, station_id, print_job_id, operation_id, created_at FROM print_intents;
        DROP TABLE print_intents;
        ALTER TABLE print_intents_v10 RENAME TO print_intents;

        -- Closing-report prints, counted for the whole branch (copy 1 = original, 2+ = DUPLICATA).
        CREATE TABLE cash_report_prints (
            session_id    TEXT    NOT NULL REFERENCES cash_sessions (id),
            copy          INTEGER NOT NULL CHECK (copy >= 1),
            operation_id  TEXT    NOT NULL UNIQUE,
            terminal_id   TEXT    NOT NULL REFERENCES terminals (id),
            operator_name TEXT    NULL,
            at            TEXT    NOT NULL,
            PRIMARY KEY (session_id, copy)
        );
        CREATE TRIGGER cash_report_prints_immutable_update BEFORE UPDATE ON cash_report_prints BEGIN SELECT RAISE(ABORT, 'financial_record_immutable'); END;
        CREATE TRIGGER cash_report_prints_immutable_delete BEFORE DELETE ON cash_report_prints BEGIN SELECT RAISE(ABORT, 'financial_record_immutable'); END;
        """,
        // Phase 2.4D (doc 25): kitchen, bar and counter preparation; printers; kitchen displays.
        """
        -- A remark per line (printed on preparation tickets) and the sent units taken back by corrections.
        ALTER TABLE shared_order_lines ADD COLUMN note TEXT NULL CHECK (note IS NULL OR length(note) BETWEEN 1 AND 80);
        ALTER TABLE shared_order_lines ADD COLUMN voided_quantity INTEGER NOT NULL DEFAULT 0 CHECK (voided_quantity >= 0);

        -- Sent units still never vanish silently: they only go down when the same update accounts for them as voided.
        DROP TRIGGER shared_order_lines_sent_update;
        CREATE TRIGGER shared_order_lines_sent_update BEFORE UPDATE ON shared_order_lines
        WHEN NEW.quantity < NEW.sent_quantity OR NEW.voided_quantity < OLD.voided_quantity
            OR (NEW.sent_quantity < OLD.sent_quantity AND NEW.voided_quantity - OLD.voided_quantity <> OLD.sent_quantity - NEW.sent_quantity)
        BEGIN SELECT RAISE(ABORT, 'line_sent'); END;

        -- Every correction of sent units (append-only): what, how many, who, approved by whom.
        CREATE TABLE order_line_voids (
            id               INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
            order_id         TEXT    NOT NULL REFERENCES shared_orders (id),
            product_id       TEXT    NOT NULL,
            product_name     TEXT    NOT NULL,
            unit_price_minor INTEGER NOT NULL,
            quantity         INTEGER NOT NULL CHECK (quantity >= 1),
            station_id       TEXT    NULL,
            operation_id     TEXT    NOT NULL REFERENCES operations (operation_id),
            operator_id      TEXT    NULL,
            operator_name    TEXT    NULL,
            approved_by_id   TEXT    NULL,
            approved_by_name TEXT    NULL,
            at               TEXT    NOT NULL
        );
        CREATE TRIGGER line_voids_no_update BEFORE UPDATE ON order_line_voids BEGIN SELECT RAISE(ABORT, 'prep_history_immutable'); END;
        CREATE TRIGGER line_voids_no_delete BEFORE DELETE ON order_line_voids BEGIN SELECT RAISE(ABORT, 'prep_history_immutable'); END;

        -- One ticket per order, station, kind and round: a duplicate ticket is impossible by construction.
        CREATE TABLE prep_tickets (
            id            TEXT    NOT NULL PRIMARY KEY,
            order_id      TEXT    NOT NULL REFERENCES shared_orders (id),
            round         INTEGER NOT NULL CHECK (round >= 1),
            station_id    TEXT    NOT NULL REFERENCES print_destinations (id),
            kind          TEXT    NOT NULL CHECK (kind IN ('order', 'void', 'cancel')),
            status        TEXT    NOT NULL CHECK (status IN ('todo', 'preparing', 'ready', 'served', 'cancelled')),
            order_number  INTEGER NOT NULL,
            lines_json    TEXT    NOT NULL,
            item_count    INTEGER NOT NULL CHECK (item_count >= 0),
            operator_id   TEXT    NULL,
            operator_name TEXT    NULL,
            terminal_name TEXT    NULL,
            operation_id  TEXT    NOT NULL,
            version       INTEGER NOT NULL DEFAULT 1,
            created_at    TEXT    NOT NULL,
            started_at    TEXT    NULL,
            ready_at      TEXT    NULL,
            served_at     TEXT    NULL,
            closed_at     TEXT    NULL,
            UNIQUE (order_id, station_id, kind, round)
        );
        CREATE INDEX ix_prep_tickets_station ON prep_tickets (station_id, status, created_at);
        CREATE INDEX ix_prep_tickets_order ON prep_tickets (order_id);
        -- What a ticket asks to prepare never changes once created (only its progress does).
        CREATE TRIGGER prep_tickets_content_immutable BEFORE UPDATE ON prep_tickets
        WHEN NEW.lines_json IS NOT OLD.lines_json OR NEW.order_id IS NOT OLD.order_id OR NEW.station_id IS NOT OLD.station_id
            OR NEW.kind IS NOT OLD.kind OR NEW.round IS NOT OLD.round OR NEW.operator_id IS NOT OLD.operator_id
        BEGIN SELECT RAISE(ABORT, 'prep_history_immutable'); END;
        CREATE TRIGGER prep_tickets_no_delete BEFORE DELETE ON prep_tickets BEGIN SELECT RAISE(ABORT, 'prep_history_immutable'); END;

        -- Preparation history: every status change, by whom (till operator or kitchen display), append-only.
        CREATE TABLE prep_events (
            id           INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
            ticket_id    TEXT    NOT NULL REFERENCES prep_tickets (id),
            order_id     TEXT    NOT NULL,
            at           TEXT    NOT NULL,
            event        TEXT    NOT NULL,
            from_status  TEXT    NULL,
            to_status    TEXT    NULL,
            actor_kind   TEXT    NOT NULL CHECK (actor_kind IN ('terminal', 'kds', 'system')),
            actor_id     TEXT    NULL,
            actor_name   TEXT    NULL,
            operation_id TEXT    NULL
        );
        CREATE INDEX ix_prep_events_ticket ON prep_events (ticket_id, id);
        CREATE INDEX ix_prep_events_order ON prep_events (order_id, id);
        CREATE TRIGGER prep_events_immutable_update BEFORE UPDATE ON prep_events BEGIN SELECT RAISE(ABORT, 'prep_history_immutable'); END;
        CREATE TRIGGER prep_events_immutable_delete BEFORE DELETE ON prep_events BEGIN SELECT RAISE(ABORT, 'prep_history_immutable'); END;

        -- Idempotency of preparation, printer and print-alert operations (tills and kitchen displays).
        CREATE TABLE side_operations (
            operation_id TEXT NOT NULL PRIMARY KEY,
            actor_key    TEXT NOT NULL,
            kind         TEXT NOT NULL,
            request_hash TEXT NOT NULL,
            at           TEXT NOT NULL
        );

        -- The branch's printers (the design's Paramètres › Imprimantes). Removed printers are archived.
        CREATE TABLE printers (
            id               TEXT    NOT NULL PRIMARY KEY,
            name             TEXT    NOT NULL,
            model            TEXT    NULL,
            conn             TEXT    NOT NULL CHECK (conn IN ('usb', 'lan', 'bt')),
            address          TEXT    NOT NULL,
            port             INTEGER NULL CHECK (port IS NULL OR port BETWEEN 1 AND 65535),
            dests            TEXT    NOT NULL,
            enabled          INTEGER NOT NULL CHECK (enabled IN (0, 1)),
            paper_width_mm   INTEGER NOT NULL CHECK (paper_width_mm IN (58, 80)),
            copies           INTEGER NOT NULL CHECK (copies BETWEEN 1 AND 3),
            cut              INTEGER NOT NULL CHECK (cut IN (0, 1)),
            host_terminal_id TEXT    NULL,
            sort_order       INTEGER NOT NULL,
            version          INTEGER NOT NULL DEFAULT 1,
            health           TEXT    NOT NULL DEFAULT 'unknown' CHECK (health IN ('unknown', 'ok', 'error')),
            last_error       TEXT    NULL,
            checked_at       TEXT    NULL,
            created_at       TEXT    NOT NULL,
            updated_at       TEXT    NOT NULL,
            archived_at      TEXT    NULL
        );
        CREATE TABLE printer_revisions (
            revision      INTEGER NOT NULL PRIMARY KEY CHECK (revision >= 1),
            printer_id    TEXT    NOT NULL,
            change        TEXT    NOT NULL,
            snapshot_json TEXT    NOT NULL,
            terminal_id   TEXT    NULL,
            operator_id   TEXT    NULL,
            operator_name TEXT    NULL,
            at            TEXT    NOT NULL
        );
        CREATE TRIGGER printer_revisions_immutable_update BEFORE UPDATE ON printer_revisions BEGIN SELECT RAISE(ABORT, 'printer_history_immutable'); END;
        CREATE TRIGGER printer_revisions_immutable_delete BEFORE DELETE ON printer_revisions BEGIN SELECT RAISE(ABORT, 'printer_history_immutable'); END;

        -- A preparation print an operator acknowledged as printed (uncertain outcome checked on paper).
        CREATE TABLE print_job_acks (
            job_id        TEXT NOT NULL PRIMARY KEY REFERENCES print_jobs (id),
            terminal_id   TEXT NOT NULL,
            operator_name TEXT NULL,
            at            TEXT NOT NULL
        );

        -- Kitchen displays: a browser paired once with a single-use code; only a hash of its secret is kept.
        CREATE TABLE kds_devices (
            id                 TEXT NOT NULL PRIMARY KEY,
            name               TEXT NOT NULL,
            stations           TEXT NOT NULL,
            pairing_hash       TEXT NULL UNIQUE,
            pairing_expires_at TEXT NULL,
            token_hash         TEXT NULL UNIQUE,
            created_at         TEXT NOT NULL,
            paired_at          TEXT NULL,
            last_seen_at       TEXT NULL,
            revoked_at         TEXT NULL
        );

        -- Rounds sent before this version become preparation tickets (still to prepare if their order is active).
        INSERT INTO prep_tickets (id, order_id, round, station_id, kind, status, order_number, lines_json, item_count, operation_id, created_at,
                                  served_at, closed_at)
        SELECT lower(hex(randomblob(16))), i.order_id, i.round, i.station_id, 'order',
               CASE WHEN o.cancelled_at IS NOT NULL THEN 'cancelled'
                    WHEN o.paid_at IS NOT NULL OR o.merged_at IS NOT NULL OR o.discarded_at IS NOT NULL THEN 'served' ELSE 'todo' END,
               o.number,
               COALESCE((SELECT json_group_array(json_object('name', json_extract(it.value, '$.name'), 'quantity', json_extract(it.value, '$.quantity'), 'note', NULL))
                         FROM json_each(j.source_json, '$.items') it), '[]'),
               COALESCE(json_extract(j.source_json, '$.itemCount'), 0), i.operation_id, i.created_at,
               CASE WHEN o.cancelled_at IS NULL AND (o.paid_at IS NOT NULL OR o.merged_at IS NOT NULL OR o.discarded_at IS NOT NULL) THEN i.created_at END,
               CASE WHEN o.cancelled_at IS NOT NULL OR o.paid_at IS NOT NULL OR o.merged_at IS NOT NULL OR o.discarded_at IS NOT NULL THEN i.created_at END
        FROM print_intents i JOIN shared_orders o ON o.id = i.order_id JOIN print_jobs j ON j.id = i.print_job_id;
        INSERT INTO prep_events (ticket_id, order_id, at, event, to_status, actor_kind)
        SELECT id, order_id, created_at, 'migrated', status, 'system' FROM prep_tickets;
        """,
        // 12 — Phase 2.4E (doc 26): waiter phones. A paired phone is a terminal of kind 'waiter' (orders keep referencing
        // terminals); it holds a random secret in an HttpOnly cookie instead of a key pair. Only hashes are stored.
        """
        ALTER TABLE terminals ADD COLUMN kind TEXT NOT NULL DEFAULT 'till' CHECK (kind IN ('till', 'waiter'));
        CREATE TABLE waiter_devices (
            id                 TEXT NOT NULL PRIMARY KEY,
            name               TEXT NOT NULL,
            pairing_hash       TEXT NULL UNIQUE,
            pairing_expires_at TEXT NULL,
            token_hash         TEXT NULL UNIQUE,
            created_at         TEXT NOT NULL,
            paired_at          TEXT NULL,
            last_seen_at       TEXT NULL,
            revoked_at         TEXT NULL
        );
        """,
        // 13 — Phase 2.4F (doc 27): customer QR ordering. The catalog's availability and QR flags; the submissions pulled
        // from the cloud (the inbox cursor confirms delivery) and the staff's decisions, reported back with a version.
        """
        -- products.unavailable comes with the till schema (PosDatabase, same file); the QR flag is the gateway's.
        ALTER TABLE products ADD COLUMN qr_enabled INTEGER NOT NULL DEFAULT 0 CHECK (qr_enabled IN (0, 1));
        CREATE TABLE qr_state (
            id           INTEGER NOT NULL PRIMARY KEY CHECK (id = 1),
            cursor       INTEGER NOT NULL DEFAULT 0 CHECK (cursor >= 0),
            enabled      INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0, 1)),
            mode         TEXT    NOT NULL DEFAULT 'approval' CHECK (mode IN ('approval', 'auto')),
            last_poll_at TEXT    NULL,
            last_error   TEXT    NULL
        );
        INSERT INTO qr_state (id) VALUES (1);
        CREATE TABLE qr_requests (
            id               TEXT    NOT NULL PRIMARY KEY,
            seq              INTEGER NOT NULL,
            table_id         TEXT    NOT NULL,
            table_number     INTEGER NULL,
            customer_name    TEXT    NULL CHECK (customer_name IS NULL OR length(customer_name) BETWEEN 1 AND 40),
            lines_json       TEXT    NOT NULL,
            total_minor      INTEGER NOT NULL CHECK (total_minor >= 0),
            currency         TEXT    NOT NULL,
            submitted_at     TEXT    NOT NULL,
            received_at      TEXT    NOT NULL,
            status           TEXT    NOT NULL CHECK (status IN ('pending', 'accepted', 'rejected', 'preparing', 'ready', 'served', 'cancelled')),
            version          INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
            reported_version INTEGER NOT NULL DEFAULT 0 CHECK (reported_version >= 0),
            reason           TEXT    NULL CHECK (reason IS NULL OR length(reason) BETWEEN 1 AND 120),
            order_id         TEXT    NULL REFERENCES shared_orders (id),
            order_number     INTEGER NULL,
            decided_at       TEXT    NULL,
            decided_by_id    TEXT    NULL,
            decided_by_name  TEXT    NULL,
            decided_via      TEXT    NULL CHECK (decided_via IS NULL OR decided_via IN ('staff', 'auto'))
        );
        CREATE INDEX ix_qr_requests_status ON qr_requests (status, received_at);
        -- What the customer asked never changes once received (only the decision and the progress do).
        CREATE TRIGGER qr_requests_content_immutable BEFORE UPDATE ON qr_requests
        WHEN NEW.lines_json IS NOT OLD.lines_json OR NEW.table_id IS NOT OLD.table_id OR NEW.total_minor IS NOT OLD.total_minor
            OR NEW.customer_name IS NOT OLD.customer_name OR NEW.seq IS NOT OLD.seq
        BEGIN SELECT RAISE(ABORT, 'qr_request_immutable'); END;
        CREATE TRIGGER qr_requests_no_delete BEFORE DELETE ON qr_requests BEGIN SELECT RAISE(ABORT, 'qr_request_immutable'); END;
        """,
        // 14 — Phase 2.4G (doc 28): stock per product. The gateway is the authority: quantities, an append-only movement
        // ledger (a sale is deducted once per order and product, by construction), inventories, the oversell policy and the
        // cursor of the commands pulled from the cloud.
        """
        CREATE TABLE stock_state (
            id             INTEGER NOT NULL PRIMARY KEY CHECK (id = 1),
            block_oversell INTEGER NOT NULL DEFAULT 1 CHECK (block_oversell IN (0, 1)),
            revision       INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0),
            command_cursor INTEGER NOT NULL DEFAULT 0 CHECK (command_cursor >= 0)
        );
        INSERT INTO stock_state (id) VALUES (1);
        CREATE TABLE stock_items (
            product_id TEXT    NOT NULL PRIMARY KEY,
            tracked    INTEGER NOT NULL DEFAULT 0 CHECK (tracked IN (0, 1)),
            quantity   INTEGER NOT NULL DEFAULT 0 CHECK (quantity BETWEEN 0 AND 99999),
            threshold  INTEGER NOT NULL DEFAULT 5 CHECK (threshold BETWEEN 0 AND 9999),
            unit       TEXT    NOT NULL DEFAULT 'pièce',
            version    INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
            updated_at TEXT    NOT NULL
        );
        CREATE TABLE stock_movements (
            id               TEXT    NOT NULL PRIMARY KEY,
            seq              INTEGER NOT NULL UNIQUE,
            product_id       TEXT    NOT NULL,
            kind             TEXT    NOT NULL CHECK (kind IN ('in', 'out', 'adj', 'sale', 'inv')),
            delta            INTEGER NOT NULL,
            prev             INTEGER NOT NULL CHECK (prev >= 0),
            next             INTEGER NOT NULL CHECK (next >= 0 AND next = prev + delta),
            reason           TEXT    NOT NULL,
            note             TEXT    NULL,
            by_id            TEXT    NULL,
            by_name          TEXT    NULL,
            approved_by_name TEXT    NULL,
            reference        TEXT    NULL,
            order_id         TEXT    NULL,
            command_id       TEXT    NULL,
            operation_id     TEXT    NULL,
            inventory_id     TEXT    NULL,
            at               TEXT    NOT NULL
        );
        CREATE UNIQUE INDEX ux_stock_sale ON stock_movements (order_id, product_id) WHERE kind = 'sale';
        CREATE INDEX ix_stock_movements_product ON stock_movements (product_id, seq);
        CREATE TRIGGER stock_movements_no_update BEFORE UPDATE ON stock_movements BEGIN SELECT RAISE(ABORT, 'stock_history_immutable'); END;
        CREATE TRIGGER stock_movements_no_delete BEFORE DELETE ON stock_movements BEGIN SELECT RAISE(ABORT, 'stock_history_immutable'); END;
        -- Idempotency of the tills' and phones' stock operations (and of the cloud's commands): the recorded result replays.
        CREATE TABLE stock_operations (
            operation_id  TEXT NOT NULL PRIMARY KEY,
            request_hash  TEXT NOT NULL,
            response_json TEXT NOT NULL,
            at            TEXT NOT NULL
        );
        CREATE TABLE stock_inventories (
            id           TEXT    NOT NULL PRIMARY KEY,
            number       INTEGER NOT NULL UNIQUE,
            status       TEXT    NOT NULL CHECK (status IN ('draft', 'validated', 'discarded')),
            scope        TEXT    NOT NULL,
            scope_name   TEXT    NOT NULL,
            counts_json  TEXT    NOT NULL DEFAULT '{}',
            started_at   TEXT    NOT NULL,
            started_by   TEXT    NULL,
            closed_at    TEXT    NULL,
            validated_by TEXT    NULL,
            lines_json   TEXT    NULL,
            total        INTEGER NULL,
            counted      INTEGER NULL
        );
        CREATE UNIQUE INDEX ux_stock_inventory_draft ON stock_inventories (status) WHERE status = 'draft';
        """,
        // 15 — Phase 2.4H (doc 29): the hash of the terminal list last published to the cloud (republished when it changes).
        """
        CREATE TABLE terminal_publication (
            id   INTEGER NOT NULL PRIMARY KEY CHECK (id = 1),
            hash TEXT    NOT NULL
        );
        """,
        // 16 — Phase 2.5 (doc 30): the signed license (entitlements, limits, validity) last accepted from the cloud, the
        // signing keys trusted (received over the pinned cloud channel) and the licensing clock: the highest time seen
        // (a clock moved back cannot extend a validity) and the server-to-local skew at the last verification. An
        // upgraded gateway starts its bootstrap period now (sales continue until its first license, at most 30 days).
        """
        CREATE TABLE license_keys (
            kid        TEXT NOT NULL PRIMARY KEY,
            public_key BLOB NOT NULL,
            added_at   TEXT NOT NULL
        );
        CREATE TABLE license_state (
            id              INTEGER NOT NULL PRIMARY KEY CHECK (id = 1),
            kid             TEXT    NULL,
            payload         TEXT    NULL,
            signature       TEXT    NULL,
            serial          INTEGER NOT NULL DEFAULT 0 CHECK (serial >= 0),
            issued_at       TEXT    NULL,
            received_at     TEXT    NULL,
            skew_ms         INTEGER NOT NULL DEFAULT 0,
            high_water      TEXT    NOT NULL,
            bootstrap_since TEXT    NOT NULL,
            last_error      TEXT    NULL
        );
        INSERT INTO license_state (id, high_water, bootstrap_since)
        VALUES (1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
        """,
    ];

    /// <summary>Phase 2.5 (doc 30): checks the license before a device is added (kind "till" or "waiter"), in its transaction.</summary>
    public Action<SqliteConnection, SqliteTransaction, string>? DeviceGuard { get; set; }

    private const string CodeAlphabet = "ABCDEFGHJKMNPQRSTVWXYZ23456789"; // no I/L/O/U/0/1 look-alikes
    private const int CodeLength = 20;

    private readonly ILogger _logger;
    private readonly TimeProvider _time;

    public GatewayStore(string dataDir, ILoggerFactory loggerFactory, TimeProvider? timeProvider = null)
    {
        ArgumentNullException.ThrowIfNull(loggerFactory);
        DataDir = Path.GetFullPath(dataDir);
        _logger = loggerFactory.CreateLogger<GatewayStore>();
        _time = timeProvider ?? TimeProvider.System;
        Database = new PosDatabase(Path.Combine(DataDir, DatabaseFileName), loggerFactory.CreateLogger<PosDatabase>());
    }

    public string DataDir { get; }

    public PosDatabase Database { get; }

    public static int SchemaVersion => Migrations.Length;

    /// <summary>Creates/upgrades both schemas and runs the SQLite integrity check (refuses a corrupt file).</summary>
    public void Initialize()
    {
        Database.Initialize();
        using var connection = Database.OpenConnection();
        Execute(connection, null, "CREATE TABLE IF NOT EXISTS gateway_schema (version INTEGER NOT NULL);");
        var version = Convert.ToInt32(Scalar(connection, null, "SELECT COALESCE(MAX(version), 0) FROM gateway_schema;"), CultureInfo.InvariantCulture);
        if (version > Migrations.Length)
        {
            throw new InvalidOperationException($"Gateway schema version {version} is newer than this gateway supports ({Migrations.Length}).");
        }

        if (version == Migrations.Length)
        {
            return;
        }

        // All pending migrations in ONE transaction (all or nothing). The migration-2 outbox backfill reads orders with the
        // final schema, so it runs after the last migration, still inside that transaction.
        using var tx = connection.BeginTransaction();
        for (var next = version; next < Migrations.Length; next++)
        {
            Execute(connection, tx, Migrations[next]);
            Execute(connection, tx, $"INSERT INTO gateway_schema (version) VALUES ({next + 1});");
            _logger.LogInformation("Applied gateway migration {GatewaySchemaVersion}", next + 1);
        }

        if (version < 2)
        {
            BackfillOutbox(connection, tx);
        }

        tx.Commit();
    }

    public string Now() => _time.GetUtcNow().ToString("O", CultureInfo.InvariantCulture);

    /// <summary>Now shifted by <paramref name="offset"/> (e.g. the start of a recent window), same text format.</summary>
    public string Now(TimeSpan offset) => _time.GetUtcNow().Add(offset).ToString("O", CultureInfo.InvariantCulture);

    public DateTimeOffset UtcNow => _time.GetUtcNow();

    public GatewayIdentity? GetIdentity()
    {
        using var connection = Database.OpenConnection();
        using var query = Command(connection, null, "SELECT branch_id, branch_name, created_at FROM gateway_identity WHERE id = 1;");
        using var reader = query.ExecuteReader();
        return reader.Read() ? new GatewayIdentity(reader.GetString(0), reader.GetString(1), reader.GetString(2)) : null;
    }

    /// <summary>Provisions the branch this gateway serves. A gateway serves exactly one branch, forever.</summary>
    public GatewayIdentity InitIdentity(string branchId, string branchName)
    {
        if (!GatewayProtocol.IsId(branchId))
        {
            throw new PosValidationException("invalid_branch", "L'identifiant de succursale doit être un GUID.");
        }

        branchName = branchName.Trim();
        if (branchName.Length is 0 or > 80)
        {
            throw new PosValidationException("invalid_branch", "Nom de succursale invalide (1 à 80 caractères).");
        }

        var existing = GetIdentity();
        if (existing is not null)
        {
            return existing.BranchId == branchId
                ? existing
                : throw new PosValidationException("already_initialized", $"Cette passerelle est déjà rattachée à la succursale {existing.BranchId}.");
        }

        using var connection = Database.OpenConnection();
        using var insert = Command(connection, null, "INSERT INTO gateway_identity (id, branch_id, branch_name, created_at) VALUES (1, $id, $name, $now);");
        insert.Parameters.AddWithValue("$id", branchId);
        insert.Parameters.AddWithValue("$name", branchName);
        insert.Parameters.AddWithValue("$now", Now());
        insert.ExecuteNonQuery();
        _logger.LogInformation("Gateway initialized for branch {BranchId} {BranchName}", branchId, branchName);
        return GetIdentity()!;
    }

    /// <summary>Creates a one-time pairing code (shown once to the administrator; only its hash is stored).</summary>
    public (string Code, DateTimeOffset ExpiresAt) CreateEnrollmentCode(string terminalName, TimeSpan validity)
    {
        terminalName = terminalName.Trim();
        if (terminalName.Length is 0 or > 40)
        {
            throw new PosValidationException("invalid_name", "Nom de terminal invalide (1 à 40 caractères).");
        }

        var chars = new char[CodeLength];
        for (var i = 0; i < chars.Length; i++)
        {
            chars[i] = CodeAlphabet[RandomNumberGenerator.GetInt32(CodeAlphabet.Length)];
        }

        var code = new string(chars);
        var expiresAt = _time.GetUtcNow().Add(validity);
        using var connection = Database.OpenConnection();
        using var insert = Command(connection, null, """
            INSERT INTO enrollment_codes (code_hash, terminal_name, created_at, expires_at) VALUES ($hash, $name, $now, $expires);
            """);
        insert.Parameters.AddWithValue("$hash", HashCode(code));
        insert.Parameters.AddWithValue("$name", terminalName);
        insert.Parameters.AddWithValue("$now", Now());
        insert.Parameters.AddWithValue("$expires", expiresAt.ToString("O", CultureInfo.InvariantCulture));
        insert.ExecuteNonQuery();
        _logger.LogInformation("Enrollment code created for terminal {TerminalName}, expires {ExpiresAt}", terminalName, expiresAt);
        return (string.Join('-', code.Chunk(5).Select(c => new string(c))), expiresAt);
    }

    /// <summary>Phase 2.3: hashes of the pairing codes still usable (for the pairing proof).</summary>
    public IReadOnlyList<string> ActiveEnrollmentCodeHashes()
    {
        using var connection = Database.OpenConnection();
        using var query = Command(connection, null, "SELECT code_hash FROM enrollment_codes WHERE used_at IS NULL AND expires_at > $now ORDER BY created_at;");
        query.Parameters.AddWithValue("$now", Now());
        using var reader = query.ExecuteReader();
        var hashes = new List<string>();
        while (reader.Read())
        {
            hashes.Add(reader.GetString(0));
        }

        return hashes;
    }

    public int ActiveTerminalCount()
    {
        using var connection = Database.OpenConnection();
        return Convert.ToInt32(Scalar(connection, null, "SELECT COUNT(*) FROM terminals WHERE status = 'active' AND kind = 'till';"), CultureInfo.InvariantCulture);
    }

    /// <summary>How long the terminal that consumed a pairing code may repeat its enrollment (reply lost).</summary>
    public static readonly TimeSpan EnrollReplayWindow = TimeSpan.FromHours(24);

    /// <summary>
    /// Consumes a pairing code and registers the terminal's public key, atomically. The same terminal presenting the
    /// same key again (its reply was lost) gets the same enrollment back; any other identity is refused.
    /// </summary>
    internal TerminalRecord? EnrollTerminal(string code, string terminalId, byte[] publicKey, string branchId)
    {
        using var connection = Database.OpenConnection();
        using var tx = connection.BeginTransaction();
        using var used = Command(connection, tx, """
            SELECT c.used_at FROM enrollment_codes c JOIN terminals t ON t.id = c.used_by
            WHERE c.code_hash = $hash AND c.used_by = $id AND t.public_key = $key AND t.status = 'active';
            """);
        used.Parameters.AddWithValue("$hash", HashCode(GatewayProtocol.NormalizeCode(code)));
        used.Parameters.AddWithValue("$id", terminalId);
        used.Parameters.AddWithValue("$key", publicKey);
        if (used.ExecuteScalar() is string usedAt)
        {
            tx.Rollback();
            if (_time.GetUtcNow() - DateTimeOffset.Parse(usedAt, CultureInfo.InvariantCulture) > EnrollReplayWindow)
            {
                return null;
            }

            _logger.LogInformation("Terminal {TerminalId} repeated its enrollment (same key): previous reply returned", terminalId);
            return GetTerminal(terminalId);
        }

        using var find = Command(connection, tx, """
            SELECT terminal_name FROM enrollment_codes WHERE code_hash = $hash AND used_at IS NULL AND expires_at > $now;
            """);
        find.Parameters.AddWithValue("$hash", HashCode(GatewayProtocol.NormalizeCode(code)));
        find.Parameters.AddWithValue("$now", Now());
        if (find.ExecuteScalar() is not string name)
        {
            return null;
        }

        using var exists = Command(connection, tx, "SELECT COUNT(*) FROM terminals WHERE id = $id;");
        exists.Parameters.AddWithValue("$id", terminalId);
        if (Convert.ToInt32(exists.ExecuteScalar(), CultureInfo.InvariantCulture) > 0)
        {
            throw new PosValidationException("terminal_exists", "Ce terminal est déjà enregistré. Révoquez-le puis réinstallez-le avec une nouvelle identité.");
        }

        DeviceGuard?.Invoke(connection, tx, "till"); // Phase 2.5: the plan's tills per branch (signed license)
        var now = Now();
        using var insert = Command(connection, tx, """
            INSERT INTO terminals (id, branch_id, name, public_key, status, enrolled_at) VALUES ($id, $branch, $name, $key, 'active', $now);
            UPDATE enrollment_codes SET used_at = $now, used_by = $id WHERE code_hash = $hash;
            """);
        insert.Parameters.AddWithValue("$id", terminalId);
        insert.Parameters.AddWithValue("$branch", branchId);
        insert.Parameters.AddWithValue("$name", name);
        insert.Parameters.AddWithValue("$key", publicKey);
        insert.Parameters.AddWithValue("$now", now);
        insert.Parameters.AddWithValue("$hash", HashCode(GatewayProtocol.NormalizeCode(code)));
        insert.ExecuteNonQuery();
        tx.Commit();
        _logger.LogInformation("Terminal enrolled {TerminalId} {TerminalName}", terminalId, name);
        return GetTerminal(terminalId);
    }

    public TerminalRecord? GetTerminal(string terminalId)
    {
        using var connection = Database.OpenConnection();
        using var query = Command(connection, null, $"{TerminalSelect} WHERE id = $id;");
        query.Parameters.AddWithValue("$id", terminalId);
        return ReadTerminals(query).FirstOrDefault();
    }

    public IReadOnlyList<TerminalRecord> ListTerminals()
    {
        using var connection = Database.OpenConnection();
        using var query = Command(connection, null, $"{TerminalSelect} ORDER BY enrolled_at;");
        return ReadTerminals(query);
    }

    public bool RevokeTerminal(string terminalId)
    {
        using var connection = Database.OpenConnection();
        using var update = Command(connection, null, "UPDATE terminals SET status = 'revoked', revoked_at = $now WHERE id = $id AND status = 'active';");
        update.Parameters.AddWithValue("$id", terminalId);
        update.Parameters.AddWithValue("$now", Now());
        var revoked = update.ExecuteNonQuery() == 1;
        if (revoked)
        {
            _logger.LogWarning("Terminal revoked {TerminalId}", terminalId);
        }

        return revoked;
    }

    public void TouchTerminal(string terminalId)
    {
        using var connection = Database.OpenConnection();
        using var update = Command(connection, null, "UPDATE terminals SET last_seen_at = $now WHERE id = $id;");
        update.Parameters.AddWithValue("$id", terminalId);
        update.Parameters.AddWithValue("$now", Now());
        update.ExecuteNonQuery();
    }

    internal static string HashCode(string normalizedCode) =>
        Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(normalizedCode)));

    private const string TerminalSelect = "SELECT id, branch_id, name, public_key, status, enrolled_at, revoked_at, last_seen_at, kind FROM terminals";

    private static List<TerminalRecord> ReadTerminals(SqliteCommand query)
    {
        using var reader = query.ExecuteReader();
        var list = new List<TerminalRecord>();
        while (reader.Read())
        {
            list.Add(new TerminalRecord(
                reader.GetString(0), reader.GetString(1), reader.GetString(2), (byte[])reader.GetValue(3), reader.GetString(4),
                reader.GetString(5), reader.IsDBNull(6) ? null : reader.GetString(6), reader.IsDBNull(7) ? null : reader.GetString(7), reader.GetString(8)));
        }

        return list;
    }

    internal static SqliteCommand Command(SqliteConnection connection, SqliteTransaction? tx, string sql)
    {
        var command = connection.CreateCommand();
        command.Transaction = tx;
        command.CommandText = sql;
        return command;
    }

    internal static void Execute(SqliteConnection connection, SqliteTransaction? tx, string sql)
    {
        using var command = Command(connection, tx, sql);
        command.ExecuteNonQuery();
    }

    internal static object? Scalar(SqliteConnection connection, SqliteTransaction? tx, string sql)
    {
        using var command = Command(connection, tx, sql);
        return command.ExecuteScalar();
    }
}
