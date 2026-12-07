# Design — Admin Trade History & Balance Integrity

**Date:** 2026-08-10
**Status:** Approved (design), pending implementation plan
**Trigger:** Client reported a user making implausibly large profits implausibly fast. Two asks: (1) admin trade-history so every user's path from deposit → current balance is auditable; (2) security so "nobody can change any numbers."

---

## 1. Problem & threat model

Today an admin can see a user's *current* balance, their deposits, and their withdrawals — but **nothing in between**. There is no way to look at an account whose balance went ₹10,000 → ₹5,00,000 and confirm real trades explain it. That is the visibility gap.

The deeper problem is integrity. Investigation of the code surfaced three **verified** ways money can move without an honest, matching ledger entry:

1. **Brokerage journaling is broken (verified).** In `trading_engine._execute_order`, the brokerage debit inserts `transaction_type: "debit"` — which is **not** a valid `transaction_type` enum value (`deposit, withdrawal, trade_buy, trade_sell, admin_credit, admin_debit`) — and omits the `NOT NULL` column `balance_before`. The insert throws, is caught-and-logged, and the order still succeeds. Result: the wallet balance is reduced but **no `wallet_transactions` row is written**. This is a live example of the "invisible money movement" class of bug.
2. **Admins can bypass the audited path.** RLS policy *"Admins can update all profiles"* (`001_initial_schema.sql`) has `USING (is_admin(...))` and **no `WITH CHECK`**. An admin session can therefore `UPDATE user_profiles SET wallet_balance = <anything>` directly, skipping the audited `admin_adjust_balance` function, leaving **no transaction record**.
3. **The service-role key bypasses all RLS.** It was exposed in plaintext during a prior working session. Anyone holding it can edit any number in the database with no trace.

**Threat model conclusion:** the realistic threat is not client-side API abuse (MARKET fills use the server price; user RLS already pins `wallet_balance`/`role`). It is **balance changes that lack a matching ledger entry** — from a bug (#1), a privileged bypass (#2), or a stolen key (#3). The design must make such changes *impossible to hide*, *detectable automatically*, and *hard to perform in the first place*.

### What is already safe (no change needed)
- MARKET orders fill at the **server-side** live price (`market_data_manager.get_latest_price`), never a client-supplied value.
- User self-service RLS on `user_profiles` pins `wallet_balance` and `role` via `WITH CHECK` — a normal user cannot edit their own balance.
- `wallet_transactions` already blocks direct client INSERT (`WITH CHECK (FALSE)`) and has no UPDATE/DELETE policy for `authenticated`.
- Deposits, withdrawals, and `admin_adjust_balance` are Postgres functions that already journal with `balance_before`/`balance_after`.

---

## 2. Goals & non-goals

**Goals**
- G1. Admin can view any user's full account statement: deposits, every trade with P&L and brokerage, withdrawals, adjustments, ending at current balance — with a pass/fail reconciliation verdict.
- G2. Every balance change is journaled to an **append-only** ledger; nothing can be edited or deleted after the fact.
- G3. Any balance change that lacks a matching ledger entry is captured automatically (tamper tripwire) and flagged.
- G4. Only the backend service, through audited paths, can change balances — no privileged UI bypass.
- G5. An automated reconciliation check flags accounts whose ledger does not explain their balance.
- G6. Automated anomaly signals flag suspicious trading behaviour for admin review.

**Non-goals**
- Building an independent "true market price" oracle to prove feed-lag arbitrage (out of scope; anomaly layer approximates it with available data).
- Real-time blocking of anomalous trades (this round is detect-and-review, not auto-reject).
- Changing trade execution, margin, or P&L logic.
- Rewriting historical `wallet_transactions` rows (append-only; history is preserved as-is).

---

## 3. Architecture — Option C (hybrid enforcement)

Integrity is enforced at **two layers** so the weakest link is covered:

- **Application layer** writes *rich* ledger rows with full trade context (symbol, order id, reason) through a single audited helper.
- **Database layer** is the **unforgeable backstop**: triggers fire on every write regardless of connection role (service-role bypasses RLS, *not* triggers). They (a) make the ledger append-only, and (b) write an `unreconciled` tripwire row whenever `wallet_balance` changes without a matching app-written ledger row.

Reconciliation does **not** rely on per-type sign arithmetic. It relies on **ledger chain continuity** (Section 5, Piece 4), which is sign-agnostic and directly detects any out-of-band change.

**Data locations (unchanged):** money ledger + profiles + deposits/withdrawals in **Supabase/Postgres**; orders, positions, and closed-trade history (`order_history`) in **MongoDB**. The statement endpoint joins the two.

---

## 4. The five pieces

### Piece 1 — Complete & lock the ledger *(backbone; "immutable journal")*
Postgres migration + backend fix.

- **Fix brokerage journaling (bug #1).** Add enum value `brokerage` to `transaction_type`. Route the brokerage debit through the same audited helper used for all balance mutations (Piece 3) so it writes a complete row (`balance_before`, `balance_after`, `reference_id = order.id`). No more silent failure.
- **Append-only enforcement.** `BEFORE UPDATE OR DELETE ON wallet_transactions` trigger that `RAISE EXCEPTION`s. Rows may be inserted, never modified or removed — including by the service role.
- **Tamper tripwire.** Add enum value `unreconciled`. `AFTER UPDATE OF wallet_balance ON user_profiles` trigger: if the new balance does not correspond to a `wallet_transactions` row written within the same database transaction, insert an `unreconciled` row capturing `balance_before`→`balance_after`, the DB role/`current_user`, and timestamp. This converts holes #2 and #3 from silent into loud.
  - *Implementation note for the plan:* detecting "matching row written this txn" can use a transaction-local marker (e.g. a `pg_temp`/`set_config` flag set by the audited helper, or comparing `balance_after` of the most recent row to `NEW.wallet_balance`). Exact mechanism chosen during writing-plans; intent is what's fixed here.

### Piece 2 — Admin trade history / account statement *(Thing 1)*
Backend endpoints + frontend admin page.

- **`GET /api/admin/users/{user_id}/statement`** (`get_admin_user` dependency). Returns:
  - `timeline`: merged, time-ordered events from `wallet_transactions` (Supabase) and trades (Mongo `orders` + `order_history`): each entry has `type`, `amount`, `balance_before`, `balance_after`, `symbol`/`reference` where applicable, `timestamp`, `source`.
  - `reconciliation`: `{ opening, deposits, withdrawals, realized_pnl, brokerage, adjustments, expected_balance, actual_balance, is_reconciled, first_break_at }` (see Piece 4).
  - `summary`: counts, total volume, realized P&L, win/loss counts.
- **`GET /api/admin/users/{user_id}/trades`** — paginated raw trade log (every order + closed position: entry, exit, qty, P&L, brokerage, timestamps, status).
- **Frontend:** new page under admin user-detail (`app/admin/users/[id]/` area). Top: **reconciliation banner** (green ✓ "Balance fully explained by ledger" / red ⚠️ "Unexplained change of ₹X at <time>"). Below: statement timeline + trade-log table with filters. Read-only.

### Piece 3 — Lock down write paths *("lock down")*
Migration + backend refactor + ops checklist.

- **RLS fix.** Add `WITH CHECK` to the admin update policy so an admin session cannot change `wallet_balance`/`role` directly; balance changes must go through `admin_adjust_balance`. (Alternatively/additionally, `REVOKE UPDATE (wallet_balance) ON user_profiles` from `authenticated`.)
- **Single audited funnel.** Introduce one backend helper (`app/core/ledger.py`) that is the *only* code path allowed to change `wallet_balance`; it always writes the matching `wallet_transactions` row atomically. Refactor `_adjust_user_balance` and the brokerage debit to use it. Pure, unit-testable core (amount/sign/row-shape) separated from I/O, following the existing `brokerage.py`/`risk.py` pattern.
- **Secret rotation checklist (ops, user-run).** Rotate: Supabase service-role key, `JWT_SECRET_KEY`, `ADMIN_PASSWORD`, Mongo Atlas passwords, Zerodha API key/secret, Railway API token. Delivered as `docs/security/secret-rotation-checklist.md` with exact steps and where each is consumed. **Prerequisite reminder:** these were exposed in-session and must be rotated regardless of code.

### Piece 4 — Reconciliation guard *("robot accountant")*
SQL view/function + scheduled backend check + admin surface.

- **Method — ledger chain continuity (sign-agnostic).** Order a user's `wallet_transactions` by `created_at`. Assert: (a) each row's `balance_before` == previous row's `balance_after`; (b) first row's `balance_before` == opening (0 / account start); (c) last row's `balance_after` == live `user_profiles.wallet_balance`. Any violation ⇒ money moved outside the ledger; report the first break time.
- **Delivery:** SQL view `user_balance_reconciliation` (one row per user: `is_reconciled`, `first_break_at`, `expected`, `actual`, `delta`). A daily backend task scans it and records mismatches into a new **`flagged_accounts`** table (`user_id`, `reason`, `severity`, `detail`, `created_at`, `resolved_at`), and notifies admins. The same view powers Piece 2's banner.

### Piece 5 — Anomaly alerts *("smoke detector")*
Detection module + admin dashboard. Phased last.

- **Signals (from data we already have):** profit-per-hour outliers; win rate near 100% over N trades; sub-N-second round trips; concentration in illiquid/rolled contracts; realized P&L per trade vs typical range. Fill-vs-true-market is approximated (we lack an independent oracle) using stored fill price vs contemporaneous candle range where available.
- **Delivery:** pure scoring module (`app/core/anomaly.py`, unit-tested with fixture trade sets), a scheduled scan writing into `flagged_accounts` with `severity`, and an admin **"Flagged users"** dashboard listing flags with drill-through to the Piece 2 statement.
- **Tuning:** thresholds configurable; start conservative to avoid false alarms; this layer is advisory, never auto-blocking.

---

## 5. Data model changes

- `transaction_type` enum: **add** `brokerage`, `unreconciled`. (Existing: `deposit, withdrawal, trade_buy, trade_sell, admin_credit, admin_debit`.)
- New table `flagged_accounts` (reconciliation + anomaly flags for admin review).
- New triggers: append-only guard on `wallet_transactions`; tamper tripwire on `user_profiles.wallet_balance`.
- New view `user_balance_reconciliation`.
- RLS: `WITH CHECK` on admin `user_profiles` update policy (and/or column REVOKE).
- No changes to Mongo schemas; statement endpoint reads existing `orders`, `positions`, `order_history`.

---

## 6. File-by-file plan (indicative; finalized in writing-plans)

**Backend**
- `database/migrations/009_ledger_integrity.sql` — enum additions, append-only trigger, tamper tripwire, RLS `WITH CHECK`, `flagged_accounts`, `user_balance_reconciliation` view.
- `app/core/ledger.py` *(new)* — single audited balance-mutation helper + pure core (tested).
- `app/core/reconciliation.py` *(new)* — chain-continuity checker (pure, tested).
- `app/core/anomaly.py` *(new)* — anomaly scoring (pure, tested).
- `app/core/trading_engine.py` — brokerage debit + `_adjust_user_balance` routed through `ledger.py`.
- `app/routers/admin.py` — `GET /users/{id}/statement`, `GET /users/{id}/trades`, `GET /flagged-accounts`.
- `app/main.py` — register daily reconciliation + anomaly scan tasks (lifespan).
- `tests/` — `test_ledger.py`, `test_reconciliation.py`, `test_anomaly.py`, statement endpoint tests.

**Frontend**
- `app/admin/users/[id]/statement/page.tsx` *(new)* — statement + reconciliation banner + trade log.
- `app/admin/flagged/page.tsx` *(new, Phase 3)* — flagged-users dashboard.
- `lib/api/*` — typed admin client methods for the new endpoints.

**Docs**
- `docs/security/secret-rotation-checklist.md` *(new)*.

---

## 7. Testing strategy
- **TDD (RED→GREEN)** for every pure module: `ledger` (row shape/sign), `reconciliation` (continuity: clean chain passes, injected break fails, endpoint mismatch fails), `anomaly` (fixture trade sets → expected flags).
- **DB triggers:** SQL-level tests — append-only trigger rejects UPDATE/DELETE; tripwire writes an `unreconciled` row on a direct `wallet_balance` UPDATE.
- **Endpoints:** `TestClient` tests for statement/trades/flagged (admin-only enforced; reconciliation verdict correct on seeded data).
- **Safety:** no local full backend against prod DBs (dual-engine hazard per project rules); DB tests run against an isolated/local Postgres or Supabase branch.

---

## 8. Phasing & rollout
- **Phase 1 — Backbone (PR):** Piece 1 + Piece 2. Delivers trade history + immutable journal. Enables investigating the reported suspect.
- **Phase 2 — Hardening (PR):** Piece 3 + Piece 4. Tampering becomes hard *and* auto-detected. Run the secret-rotation checklist as part of this phase.
- **Phase 3 — Detection (PR):** Piece 5. Auto-catch the next one.
- **Migration ordering:** append-only trigger and enum additions must land before/with the brokerage-journaling fix so the first correct brokerage insert succeeds. Backfill note: pre-existing brokerage debits were never journaled — reconciliation will flag historical accounts; a one-time backfill/annotation step is included in Phase 1 so honest historical gaps aren't mistaken for tampering.

---

## 9. Risks & open questions
- **Historical unreconciled gap.** Because brokerage was never journaled, existing accounts will not reconcile cleanly on day one. Mitigation: Phase-1 backfill that reconstructs brokerage rows from `orders` (each order stores `brokerage_amount`) or records a single dated `unreconciled (historical)` annotation per account, so the guard flags only *new* breaks.
- **Tripwire same-transaction detection** mechanism is the main implementation subtlety (Section 4, Piece 1 note) — resolved in writing-plans.
- **Opening balance definition** for chain continuity (accounts created before the ledger existed) — treat first observed `balance_before` as opening, annotated.
- **Anomaly thresholds** need real-data tuning; ships advisory-only to avoid false positives.
