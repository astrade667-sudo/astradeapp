# Ledger Integrity & Admin Statement — Phase 1 (Backbone) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make every user balance change land in an append-only, tamper-evident ledger, and give admins a per-user account statement that proves (or disproves) that trades explain the balance.

**Architecture:** Hybrid enforcement. A Postgres `apply_ledger_entry` function does the balance UPDATE and the `wallet_transactions` INSERT atomically (setting a transaction-local flag). A tripwire trigger on `user_profiles.wallet_balance` writes an `unreconciled` ledger row whenever the balance changes *without* that flag (i.e. a direct/rogue edit). An append-only trigger blocks UPDATE/DELETE on `wallet_transactions`. Reconciliation is checked by **ledger chain continuity** (each row's `balance_before` == previous row's `balance_after`; last == live balance), which is sign-agnostic. The admin statement endpoint merges the Postgres ledger with the Mongo trade log and returns the continuity verdict.

**Tech Stack:** FastAPI (async), Supabase/Postgres (PostgREST + SQL functions/triggers), MongoDB (Motor), Pydantic, pytest, Next.js 15/React 19 admin UI.

**Scope:** This plan is **Phase 1 only** — Piece 1 (complete & lock the ledger) + Piece 2 (admin statement/trade history) from the design doc `docs/superpowers/specs/2026-08-10-admin-trade-history-and-integrity-design.md`. Phase 2 (lock-down + reconciliation guard/cron) and Phase 3 (anomaly) get their own plans.

## Global Constraints

- **Money type:** always `Decimal`; never float arithmetic on balances. Compare with tolerance `Decimal("0.01")`.
- **Supabase from async code:** never call `.execute()` directly (blocks the event loop). Use `await sb(query)` from `app.core.supabase` (offloads via `asyncio.to_thread`). SQL business logic goes in Postgres functions called via `supabase.rpc(...)`.
- **Run tests:** `venv/bin/python -m pytest -p no:asyncio` (pytest-asyncio 0.23 crashes at collection on Py3.14; all tests are sync `TestClient`/pure). Run a single test with `venv/bin/python -m pytest tests/test_x.py::TestClass::test_name -v`.
- **No local full backend against prod DBs** (dual-engine hazard — prod Railway already runs the engine). DB triggers/functions are verified against a **local Postgres or a Supabase branch**, never prod.
- **Migration convention:** numbered SQL in `astrader-backend/database/migrations/`, header `-- Migration: … / -- Created: … / -- Description: …`. Next number is `009`.
- **`transaction_type` is a Postgres ENUM.** Existing values: `deposit, withdrawal, trade_buy, trade_sell, admin_credit, admin_debit`. `ALTER TYPE … ADD VALUE` must run **outside** a transaction block and cannot be used in the same statement batch that then references the new value — split into its own step.
- **Pure-module + unit-test pattern:** mirror `app/core/risk.py` + `tests/test_risk_guard.py` (small pure functions, Decimal, docstring explaining the "why").
- **All new admin endpoints** require `admin_user: dict = Depends(get_admin_user)`.

---

## File Structure

**Backend**
- `database/migrations/009_ledger_integrity.sql` *(new)* — enum values, `apply_ledger_entry` RPC, append-only trigger, tamper tripwire, admin-update RLS `WITH CHECK`.
- `app/core/ledger.py` *(new)* — thin async wrapper `apply_ledger_entry(...)` calling the RPC; pure `signed_delta(...)` helper.
- `app/core/reconciliation.py` *(new)* — pure `check_chain_continuity(rows, current_balance)`.
- `app/core/trading_engine.py` *(modify)* — brokerage debit + `_adjust_user_balance` routed through `ledger.apply_ledger_entry`.
- `app/models/statement.py` *(new)* — Pydantic response models.
- `app/routers/admin.py` *(modify)* — `GET /users/{id}/statement`, `GET /users/{id}/trades`.
- `scripts/backfill_ledger_baseline.py` *(new)* — one-time per-user baseline row so historical brokerage gaps don't false-flag.
- `tests/test_ledger.py`, `tests/test_reconciliation.py`, `tests/test_admin_statement.py` *(new)*.

**Frontend**
- `lib/api/admin.ts` *(new or extend existing admin client)* — `getUserStatement`, `getUserTrades`.
- `app/admin/users/[id]/statement/page.tsx` *(new)* — banner + timeline + trade log.

---

### Task 1: Reconciliation pure module (chain continuity)

Pure, no I/O — the cleanest TDD unit. Later tasks and Phase 2's cron reuse it.

**Files:**
- Create: `astrader-backend/app/core/reconciliation.py`
- Test: `astrader-backend/tests/test_reconciliation.py`

**Interfaces:**
- Produces: `check_chain_continuity(rows: list[dict], current_balance) -> dict` where each row has string/number keys `balance_before`, `balance_after`, `created_at`. Returns `{"is_reconciled": bool, "first_break_at": str | None, "expected": Decimal, "actual": Decimal, "delta": Decimal, "note": str | None}`.
- Consumes: nothing.

- [ ] **Step 1: Write the failing tests**

```python
# tests/test_reconciliation.py
"""Chain-continuity reconciliation (design Piece 4).

A user's ledger is honest iff each row's balance_before equals the previous
row's balance_after, and the last row's balance_after equals the live wallet
balance. Any break means money moved outside the ledger.
"""
from decimal import Decimal
from app.core.reconciliation import check_chain_continuity


def _row(before, after, at):
    return {"balance_before": before, "balance_after": after, "created_at": at}


class TestChainContinuity:
    def test_clean_chain_reconciles(self):
        rows = [
            _row(0, 10000, "t1"),      # deposit
            _row(10000, 12300, "t2"),  # trade win
            _row(12300, 12250, "t3"),  # brokerage
        ]
        r = check_chain_continuity(rows, current_balance=12250)
        assert r["is_reconciled"] is True
        assert r["first_break_at"] is None
        assert r["expected"] == Decimal("12250")

    def test_internal_break_flagged_at_that_row(self):
        rows = [
            _row(0, 10000, "t1"),
            _row(10000, 12300, "t2"),
            _row(99999, 100000, "t3"),  # before != prev after -> injected money
        ]
        r = check_chain_continuity(rows, current_balance=100000)
        assert r["is_reconciled"] is False
        assert r["first_break_at"] == "t3"

    def test_endpoint_mismatch_flagged(self):
        rows = [_row(0, 10000, "t1")]  # ledger says 10000...
        r = check_chain_continuity(rows, current_balance=500000)  # ...but live is 500000
        assert r["is_reconciled"] is False
        assert r["first_break_at"] == "endpoint"
        assert r["delta"] == Decimal("490000")

    def test_no_history_is_inconclusive_not_a_break(self):
        r = check_chain_continuity([], current_balance=0)
        assert r["is_reconciled"] is True
        assert r["note"] == "no_ledger_history"

    def test_first_row_opening_is_trusted(self):
        # Pre-ledger account whose first row starts mid-life; not a break.
        rows = [_row(25000, 26000, "t1"), _row(26000, 25950, "t2")]
        r = check_chain_continuity(rows, current_balance=25950)
        assert r["is_reconciled"] is True

    def test_tolerance_absorbs_sub_paisa_rounding(self):
        rows = [_row(0, 10000, "t1"), _row(Decimal("10000.004"), 10500, "t2")]
        r = check_chain_continuity(rows, current_balance=10500)
        assert r["is_reconciled"] is True
```

- [ ] **Step 2: Run to verify they fail**

Run: `venv/bin/python -m pytest tests/test_reconciliation.py -v`
Expected: FAIL — `ModuleNotFoundError: No module named 'app.core.reconciliation'`.

- [ ] **Step 3: Implement the module**

```python
# app/core/reconciliation.py
"""Ledger reconciliation via chain continuity (design Piece 4).

Sign-agnostic: instead of summing signed amounts (whose conventions vary per
transaction_type), we verify the balance_before/balance_after chain is
unbroken. The first row's balance_before is treated as the trusted opening
(accounts predate the ledger), so we only flag *internal* breaks and an
endpoint mismatch against the live wallet balance.
"""
from decimal import Decimal

TOLERANCE = Decimal("0.01")


def _d(v) -> Decimal:
    return v if isinstance(v, Decimal) else Decimal(str(v))


def check_chain_continuity(rows, current_balance) -> dict:
    actual = _d(current_balance)
    if not rows:
        return {
            "is_reconciled": True,
            "first_break_at": None,
            "expected": actual,
            "actual": actual,
            "delta": Decimal("0"),
            "note": "no_ledger_history",
        }

    first_break = None
    prev_after = _d(rows[0]["balance_after"])
    for row in rows[1:]:
        before = _d(row["balance_before"])
        if first_break is None and abs(before - prev_after) > TOLERANCE:
            first_break = row["created_at"]
        prev_after = _d(row["balance_after"])

    expected = prev_after
    delta = expected - actual
    if first_break is None and abs(delta) > TOLERANCE:
        first_break = "endpoint"

    return {
        "is_reconciled": first_break is None,
        "first_break_at": first_break,
        "expected": expected,
        "actual": actual,
        "delta": abs(delta),
        "note": None,
    }
```

- [ ] **Step 4: Run to verify pass**

Run: `venv/bin/python -m pytest tests/test_reconciliation.py -v`
Expected: PASS (6 tests).

- [ ] **Step 5: Commit**

```bash
git add astrader-backend/app/core/reconciliation.py astrader-backend/tests/test_reconciliation.py
git commit -m "feat(integrity): chain-continuity reconciliation checker"
```

---

### Task 2: `ledger.py` — signed-delta helper + async RPC wrapper

The pure `signed_delta` is unit-tested; the async `apply_ledger_entry` wraps the RPC created in Task 3 (endpoint tests in Task 6/7 exercise it with a mocked client).

**Files:**
- Create: `astrader-backend/app/core/ledger.py`
- Test: `astrader-backend/tests/test_ledger.py`

**Interfaces:**
- Produces:
  - `signed_delta(txn_type: str, amount) -> Decimal` — normalizes a magnitude+type into a signed delta (credits +, debits −).
  - `async apply_ledger_entry(user_id: str, txn_type: str, amount, description: str, created_by: str, reference_id: str | None = None) -> Decimal` — calls the `apply_ledger_entry` RPC atomically, returns the new balance.
- Consumes: `supabase`, `sb` from `app.core.supabase`.

- [ ] **Step 1: Write the failing test (pure part)**

```python
# tests/test_ledger.py
"""Ledger signed-delta normalization (design Piece 1/3).

Every balance mutation goes through one helper so the ledger is complete.
Credit types add, debit types subtract, regardless of the caller passing a
positive magnitude.
"""
from decimal import Decimal
from app.core.ledger import signed_delta


class TestSignedDelta:
    def test_deposit_is_positive(self):
        assert signed_delta("deposit", Decimal("5000")) == Decimal("5000")

    def test_withdrawal_is_negative(self):
        assert signed_delta("withdrawal", Decimal("5000")) == Decimal("-5000")

    def test_brokerage_is_negative(self):
        assert signed_delta("brokerage", Decimal("50")) == Decimal("-50")

    def test_trade_pnl_keeps_its_sign(self):
        # trade settlements pass an already-signed P&L; don't flip it
        assert signed_delta("trade_sell", Decimal("2300")) == Decimal("2300")
        assert signed_delta("trade_sell", Decimal("-800")) == Decimal("-800")

    def test_admin_credit_positive_debit_negative(self):
        assert signed_delta("admin_credit", Decimal("100")) == Decimal("100")
        assert signed_delta("admin_debit", Decimal("100")) == Decimal("-100")

    def test_unknown_type_raises(self):
        import pytest
        with pytest.raises(ValueError):
            signed_delta("bogus", Decimal("1"))
```

- [ ] **Step 2: Run to verify it fails**

Run: `venv/bin/python -m pytest tests/test_ledger.py -v`
Expected: FAIL — `ModuleNotFoundError: No module named 'app.core.ledger'`.

- [ ] **Step 3: Implement `ledger.py`**

```python
# app/core/ledger.py
"""Single audited funnel for wallet balance changes (design Piece 1/3).

Nothing should mutate user_profiles.wallet_balance except the apply_ledger_entry
Postgres function (migration 009), which updates the balance and inserts the
matching wallet_transactions row in one atomic transaction. That atomicity is
what lets the tamper tripwire distinguish honest changes from rogue ones.
"""
from decimal import Decimal

from app.core.supabase import supabase, sb

_CREDIT = {"deposit", "admin_credit"}
_DEBIT = {"withdrawal", "brokerage", "admin_debit"}
_SIGNED = {"trade_buy", "trade_sell"}  # caller passes already-signed P&L


def _d(v) -> Decimal:
    return v if isinstance(v, Decimal) else Decimal(str(v))


def signed_delta(txn_type: str, amount) -> Decimal:
    amt = _d(amount)
    if txn_type in _CREDIT:
        return abs(amt)
    if txn_type in _DEBIT:
        return -abs(amt)
    if txn_type in _SIGNED:
        return amt
    raise ValueError(f"Unknown transaction_type: {txn_type}")


async def apply_ledger_entry(
    user_id: str,
    txn_type: str,
    amount,
    description: str,
    created_by: str,
    reference_id: str | None = None,
) -> Decimal:
    """Atomically apply a balance change and journal it. Returns new balance."""
    delta = signed_delta(txn_type, amount)
    resp = await sb(supabase.rpc("apply_ledger_entry", {
        "p_user_id": user_id,
        "p_type": txn_type,
        "p_delta": float(delta),
        "p_description": description,
        "p_reference_id": reference_id,
        "p_created_by": created_by,
    }))
    data = resp.data or {}
    return _d(data.get("balance_after", "0"))
```

- [ ] **Step 4: Run to verify pass**

Run: `venv/bin/python -m pytest tests/test_ledger.py -v`
Expected: PASS (6 tests).

- [ ] **Step 5: Commit**

```bash
git add astrader-backend/app/core/ledger.py astrader-backend/tests/test_ledger.py
git commit -m "feat(integrity): single audited ledger funnel (signed_delta + apply_ledger_entry)"
```

---

### Task 3: Migration `009_ledger_integrity.sql`

The database backbone. Verified against a **local Postgres / Supabase branch**, not prod.

**Files:**
- Create: `astrader-backend/database/migrations/009_ledger_integrity.sql`

**Interfaces:**
- Produces: RPC `apply_ledger_entry(p_user_id uuid, p_type transaction_type, p_delta numeric, p_description text, p_reference_id uuid, p_created_by uuid) -> json`; enum values `brokerage`, `unreconciled`; triggers `wallet_txn_append_only`, `user_balance_tripwire`; tightened admin RLS.
- Consumes: existing `wallet_transactions`, `user_profiles`, `is_admin()`.

- [ ] **Step 1: Write the enum additions (must be their own statements, outside a txn block)**

```sql
-- Migration: Ledger integrity — append-only journal, atomic apply, tamper tripwire
-- Created: 2026-08-10
-- Description: Piece 1/3 of the trade-history + integrity design. Adds an atomic
--   apply_ledger_entry() function, makes wallet_transactions append-only, adds a
--   tripwire that journals any wallet_balance change made outside the function,
--   and stops admins editing balances directly via RLS.

-- New transaction types. ADD VALUE cannot run inside a transaction block; keep
-- these as the first standalone statements of the migration.
ALTER TYPE transaction_type ADD VALUE IF NOT EXISTS 'brokerage';
ALTER TYPE transaction_type ADD VALUE IF NOT EXISTS 'unreconciled';
```

- [ ] **Step 2: Write the atomic apply function**

```sql
-- Atomic: update the balance and journal it in one transaction. SECURITY DEFINER
-- so it runs as owner (bypasses RLS). The txn-local GUC app.ledger_writing tells
-- the tripwire "this change is accounted for".
CREATE OR REPLACE FUNCTION public.apply_ledger_entry(
    p_user_id      uuid,
    p_type         transaction_type,
    p_delta        numeric,
    p_description  text,
    p_reference_id uuid,
    p_created_by   uuid
) RETURNS json
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    v_before numeric;
    v_after  numeric;
BEGIN
    PERFORM set_config('app.ledger_writing', 'on', true);  -- true = txn-local

    SELECT wallet_balance INTO v_before
    FROM public.user_profiles WHERE id = p_user_id FOR UPDATE;
    IF v_before IS NULL THEN
        RAISE EXCEPTION 'user % not found', p_user_id;
    END IF;

    v_after := v_before + p_delta;

    UPDATE public.user_profiles SET wallet_balance = v_after WHERE id = p_user_id;

    INSERT INTO public.wallet_transactions
        (user_id, transaction_type, amount, balance_before, balance_after,
         reference_id, description, created_by)
    VALUES
        (p_user_id, p_type, p_delta, v_before, v_after,
         p_reference_id, p_description, p_created_by);

    RETURN json_build_object('balance_before', v_before, 'balance_after', v_after);
END;
$$;

GRANT EXECUTE ON FUNCTION public.apply_ledger_entry TO authenticated;
```

- [ ] **Step 3: Write the append-only trigger**

```sql
CREATE OR REPLACE FUNCTION public.wallet_txn_no_mutate()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'wallet_transactions is append-only (attempted %)', TG_OP;
END;
$$;

DROP TRIGGER IF EXISTS wallet_txn_append_only ON public.wallet_transactions;
CREATE TRIGGER wallet_txn_append_only
    BEFORE UPDATE OR DELETE ON public.wallet_transactions
    FOR EACH ROW EXECUTE FUNCTION public.wallet_txn_no_mutate();
```

- [ ] **Step 4: Write the tamper tripwire**

```sql
-- Any wallet_balance change NOT made through apply_ledger_entry (which sets the
-- GUC) gets a loud 'unreconciled' ledger row naming the DB role that did it.
CREATE OR REPLACE FUNCTION public.user_balance_tripwire()
RETURNS trigger LANGUAGE plpgsql
SECURITY DEFINER AS $$
BEGIN
    IF NEW.wallet_balance IS DISTINCT FROM OLD.wallet_balance
       AND current_setting('app.ledger_writing', true) IS DISTINCT FROM 'on' THEN
        INSERT INTO public.wallet_transactions
            (user_id, transaction_type, amount, balance_before, balance_after,
             reference_id, description, created_by)
        VALUES
            (NEW.id, 'unreconciled', NEW.wallet_balance - OLD.wallet_balance,
             OLD.wallet_balance, NEW.wallet_balance, NULL,
             '⚠️ balance changed outside apply_ledger_entry by role=' || current_user,
             NEW.id);
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS user_balance_tripwire ON public.user_profiles;
CREATE TRIGGER user_balance_tripwire
    AFTER UPDATE OF wallet_balance ON public.user_profiles
    FOR EACH ROW EXECUTE FUNCTION public.user_balance_tripwire();
```

- [ ] **Step 5: Tighten admin RLS so direct balance edits are blocked**

```sql
-- Admins may edit profiles but NOT wallet_balance/role directly; those must go
-- through apply_ledger_entry / admin_adjust_balance (SECURITY DEFINER).
DROP POLICY IF EXISTS "Admins can update all profiles" ON public.user_profiles;
CREATE POLICY "Admins can update all profiles"
    ON public.user_profiles FOR UPDATE
    TO authenticated
    USING (public.is_admin(auth.uid()))
    WITH CHECK (
        public.is_admin(auth.uid()) AND
        wallet_balance = (SELECT up.wallet_balance FROM public.user_profiles up WHERE up.id = user_profiles.id) AND
        role = (SELECT up.role FROM public.user_profiles up WHERE up.id = user_profiles.id)
    );
```

- [ ] **Step 6: Verify against a local Postgres / Supabase branch**

Apply the migration, then run these checks (each MUST behave as noted):

```sql
-- (a) apply_ledger_entry journals + updates atomically
SELECT public.apply_ledger_entry('<uid>', 'deposit', 5000, 'test', NULL, '<uid>');
--   → user_profiles.wallet_balance +5000, one new wallet_transactions row, NO tripwire row.

-- (b) append-only: these MUST raise
UPDATE public.wallet_transactions SET amount = 0 WHERE user_id = '<uid>';   -- EXPECT: exception
DELETE FROM public.wallet_transactions WHERE user_id = '<uid>';            -- EXPECT: exception

-- (c) tripwire: a direct balance edit MUST create an 'unreconciled' row
UPDATE public.user_profiles SET wallet_balance = wallet_balance + 1 WHERE id = '<uid>';
SELECT transaction_type, description FROM public.wallet_transactions
  WHERE user_id = '<uid>' ORDER BY created_at DESC LIMIT 1;   -- EXPECT: 'unreconciled'
```

Record the results in the PR description (screenshots or pasted output).

- [ ] **Step 7: Commit**

```bash
git add astrader-backend/database/migrations/009_ledger_integrity.sql
git commit -m "feat(integrity): 009 append-only ledger, atomic apply, tamper tripwire, admin RLS"
```

---

### Task 4: Route brokerage + P&L settlement through `apply_ledger_entry`

Fixes the verified brokerage-journaling bug and removes the only other direct `wallet_balance` writer.

**Files:**
- Modify: `astrader-backend/app/core/trading_engine.py` — brokerage block in `_execute_order` (~1210–1246) and `_adjust_user_balance` (~2366–2404).

**Interfaces:**
- Consumes: `ledger.apply_ledger_entry` (Task 2).

- [ ] **Step 1: Replace the brokerage deduction block**

In `_execute_order`, replace the manual `_update_balance`/`_insert_transaction` gather (which wrote invalid type `"debit"` and omitted `balance_before`) with:

```python
# Deduct brokerage through the single audited funnel (journals atomically).
try:
    if brokerage and brokerage > 0:
        await apply_ledger_entry(
            user_id=order.user_id,
            txn_type="brokerage",
            amount=brokerage,                # magnitude; helper makes it negative
            description=f"Brokerage for order {order.id} ({order.symbol})",
            created_by=order.user_id,
            reference_id=order.id,
        )
        logger.info(f"Brokerage {brokerage} journaled for user {order.user_id}")
except Exception as e:
    logger.error(f"Failed to deduct brokerage: {e}")
```

Add `from app.core.ledger import apply_ledger_entry` to the imports.

- [ ] **Step 2: Replace `_adjust_user_balance` body to use the funnel**

```python
async def _adjust_user_balance(self, user_id: str, amount: Decimal, description: str):
    """Settle realized P&L through the audited ledger funnel (Issue #10 note
    preserved: a realized loss MUST settle even below zero, else a losing
    position can never be closed/liquidated). apply_ledger_entry has no
    non-negativity guard, matching that requirement."""
    txn_type = "trade_sell" if amount > 0 else "trade_buy"
    await apply_ledger_entry(
        user_id=user_id,
        txn_type=txn_type,
        amount=amount,            # already signed P&L; helper preserves sign
        description=description,
        created_by=user_id,
    )
```

- [ ] **Step 3: Run the full backend suite to confirm no regression**

Run: `venv/bin/python -m pytest -p no:asyncio -q`
Expected: PASS (existing suite green; no test imported the removed inline balance writers).

- [ ] **Step 4: Commit**

```bash
git add astrader-backend/app/core/trading_engine.py
git commit -m "fix(integrity): journal brokerage + P&L via apply_ledger_entry (closes silent brokerage gap)"
```

---

### Task 5: Statement response models

**Files:**
- Create: `astrader-backend/app/models/statement.py`

**Interfaces:**
- Produces: `LedgerEntry`, `TradeEntry`, `ReconciliationSummary`, `StatementResponse`, `TradesResponse` (Pydantic). Consumed by Task 6/7.

- [ ] **Step 1: Write the models**

```python
# app/models/statement.py
from typing import Optional
from pydantic import BaseModel


class LedgerEntry(BaseModel):
    kind: str = "ledger"
    transaction_type: str
    amount: float
    balance_before: float
    balance_after: float
    description: str
    reference_id: Optional[str] = None
    created_at: str


class TradeEntry(BaseModel):
    kind: str = "trade"
    symbol: str
    exchange: str
    side: str
    quantity: int
    entry_price: float
    exit_price: Optional[float] = None
    pnl: Optional[float] = None
    status: str
    opened_at: Optional[str] = None
    closed_at: Optional[str] = None


class ReconciliationSummary(BaseModel):
    is_reconciled: bool
    first_break_at: Optional[str] = None
    expected_balance: float
    actual_balance: float
    delta: float
    note: Optional[str] = None


class StatementResponse(BaseModel):
    user_id: str
    timeline: list[dict]          # merged ledger+trade entries, time-ordered
    reconciliation: ReconciliationSummary


class TradesResponse(BaseModel):
    user_id: str
    trades: list[TradeEntry]
    total: int
    page: int
    page_size: int
```

- [ ] **Step 2: Import-sanity check**

Run: `venv/bin/python -c "import app.models.statement"`
Expected: no error.

- [ ] **Step 3: Commit**

```bash
git add astrader-backend/app/models/statement.py
git commit -m "feat(admin): statement/trades response models"
```

---

### Task 6: Admin statement + trades endpoints

**Files:**
- Modify: `astrader-backend/app/routers/admin.py`
- Test: `astrader-backend/tests/test_admin_statement.py`

**Interfaces:**
- Consumes: `sb`, `supabase` (ledger from `wallet_transactions`), `get_trading_engine`/`get_database` (Mongo `orders` + `order_history`), `check_chain_continuity` (Task 1), models (Task 5), `get_admin_user`.

- [ ] **Step 1: Write the failing endpoint tests**

```python
# tests/test_admin_statement.py
"""Admin per-user statement + trade log (design Piece 2)."""
from unittest.mock import patch, MagicMock, AsyncMock
from fastapi.testclient import TestClient


def _client(monkeypatch_admin):
    from app.main import app
    from app.core.auth import get_admin_user
    app.dependency_overrides[get_admin_user] = lambda: {"id": "admin-1", "role": "admin"}
    return TestClient(app)


class TestStatementEndpoint:
    def test_reconciled_account_reports_ok(self):
        client = _client(True)
        ledger_rows = [
            {"transaction_type": "deposit", "amount": 10000, "balance_before": 0,
             "balance_after": 10000, "description": "d", "reference_id": None,
             "created_at": "t1"},
            {"transaction_type": "trade_sell", "amount": 2300, "balance_before": 10000,
             "balance_after": 12300, "description": "GOLD", "reference_id": None,
             "created_at": "t2"},
        ]
        with patch("app.routers.admin.sb", new=AsyncMock(return_value=MagicMock(data=ledger_rows))), \
             patch("app.routers.admin._fetch_user_balance", new=AsyncMock(return_value=12300)), \
             patch("app.routers.admin._fetch_user_trades", new=AsyncMock(return_value=[])):
            r = client.get("/api/admin/users/u-1/statement")
        assert r.status_code == 200
        body = r.json()
        assert body["reconciliation"]["is_reconciled"] is True
        assert len(body["timeline"]) == 2

    def test_tampered_account_reports_break(self):
        client = _client(True)
        ledger_rows = [
            {"transaction_type": "deposit", "amount": 10000, "balance_before": 0,
             "balance_after": 10000, "description": "d", "reference_id": None,
             "created_at": "t1"},
        ]
        with patch("app.routers.admin.sb", new=AsyncMock(return_value=MagicMock(data=ledger_rows))), \
             patch("app.routers.admin._fetch_user_balance", new=AsyncMock(return_value=500000)), \
             patch("app.routers.admin._fetch_user_trades", new=AsyncMock(return_value=[])):
            r = client.get("/api/admin/users/u-1/statement")
        assert r.json()["reconciliation"]["is_reconciled"] is False
        assert r.json()["reconciliation"]["first_break_at"] == "endpoint"
```

- [ ] **Step 2: Run to verify failure**

Run: `venv/bin/python -m pytest tests/test_admin_statement.py -v`
Expected: FAIL (404/endpoint missing).

- [ ] **Step 3: Implement helpers + endpoints in `admin.py`**

```python
from app.core.reconciliation import check_chain_continuity
from app.core.mongodb import get_database
from app.models.statement import StatementResponse, ReconciliationSummary, TradesResponse, TradeEntry


async def _fetch_user_balance(user_id: str) -> float:
    resp = await sb(supabase.table("user_profiles").select("wallet_balance").eq("id", user_id).single())
    return float((resp.data or {}).get("wallet_balance", 0))


async def _fetch_user_trades(user_id: str, limit: int = 500, skip: int = 0):
    db = get_database()
    open_docs = await db.orders.find({"user_id": user_id}).sort("created_at", -1).to_list(length=limit)
    hist_docs = await db.order_history.find({"user_id": user_id}).sort("closed_at", -1).to_list(length=limit)
    return open_docs, hist_docs


@router.get("/users/{user_id}/statement", response_model=StatementResponse)
async def get_user_statement(user_id: str, admin_user: dict = Depends(get_admin_user)):
    ledger_resp = await sb(
        supabase.table("wallet_transactions").select("*").eq("user_id", user_id).order("created_at", desc=False)
    )
    ledger_rows = ledger_resp.data or []
    balance = await _fetch_user_balance(user_id)
    open_docs, hist_docs = await _fetch_user_trades(user_id)

    timeline = []
    for row in ledger_rows:
        timeline.append({"kind": "ledger", **row})
    for h in hist_docs:
        timeline.append({"kind": "trade", "symbol": h.get("symbol"), "side": h.get("side"),
                         "quantity": h.get("quantity"), "entry_price": h.get("entry_price"),
                         "exit_price": h.get("exit_price"), "pnl": h.get("pnl"),
                         "status": "closed", "created_at": h.get("closed_at")})
    timeline.sort(key=lambda e: str(e.get("created_at") or ""))

    rec = check_chain_continuity(ledger_rows, balance)
    return StatementResponse(
        user_id=user_id,
        timeline=timeline,
        reconciliation=ReconciliationSummary(
            is_reconciled=rec["is_reconciled"],
            first_break_at=rec["first_break_at"],
            expected_balance=float(rec["expected"]),
            actual_balance=float(rec["actual"]),
            delta=float(rec["delta"]),
            note=rec["note"],
        ),
    )


@router.get("/users/{user_id}/trades", response_model=TradesResponse)
async def get_user_trades(user_id: str, page: int = Query(1, ge=1),
                          page_size: int = Query(50, ge=1, le=200),
                          admin_user: dict = Depends(get_admin_user)):
    open_docs, hist_docs = await _fetch_user_trades(user_id, limit=page * page_size)
    trades = []
    for h in hist_docs:
        trades.append(TradeEntry(symbol=h.get("symbol"), exchange=h.get("exchange", ""),
                                 side=h.get("side"), quantity=h.get("quantity", 0),
                                 entry_price=h.get("entry_price", 0), exit_price=h.get("exit_price"),
                                 pnl=h.get("pnl"), status="closed",
                                 opened_at=h.get("opened_at"), closed_at=h.get("closed_at")))
    for o in open_docs:
        trades.append(TradeEntry(symbol=o.get("symbol"), exchange=o.get("exchange", ""),
                                 side=o.get("side"), quantity=o.get("quantity", 0),
                                 entry_price=float(o.get("executed_price") or o.get("price") or 0),
                                 status=o.get("status", "unknown"), opened_at=o.get("created_at")))
    total = len(trades)
    start = (page - 1) * page_size
    return TradesResponse(user_id=user_id, trades=trades[start:start + page_size],
                          total=total, page=page, page_size=page_size)
```

- [ ] **Step 4: Run tests to verify pass**

Run: `venv/bin/python -m pytest tests/test_admin_statement.py -v`
Expected: PASS.

- [ ] **Step 5: Run full suite**

Run: `venv/bin/python -m pytest -p no:asyncio -q`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add astrader-backend/app/routers/admin.py astrader-backend/tests/test_admin_statement.py
git commit -m "feat(admin): per-user statement + trades endpoints with reconciliation verdict"
```

---

### Task 7: Frontend admin statement page

**Files:**
- Create: `astrader-frontend/app/admin/users/[id]/statement/page.tsx`
- Modify/Create: `astrader-frontend/lib/api/admin.ts` — add `getUserStatement(userId)`, `getUserTrades(userId, page)`.

**Interfaces:**
- Consumes: `GET /api/admin/users/{id}/statement`, `/trades` (Task 6). Uses the shared authed fetch client (`apiRequest`) already in `lib/api/trading.ts`.

- [ ] **Step 1: Add API client methods**

```ts
// lib/api/admin.ts
import { apiRequest } from "./trading";

export async function getUserStatement(userId: string) {
  return apiRequest(`/admin/users/${userId}/statement`);
}
export async function getUserTrades(userId: string, page = 1, pageSize = 50) {
  return apiRequest(`/admin/users/${userId}/trades?page=${page}&page_size=${pageSize}`);
}
```

- [ ] **Step 2: Build the page — reconciliation banner + timeline + trade table**

Render (a) a banner: green "✓ Balance fully explained by ledger" when `reconciliation.is_reconciled`, else red "⚠️ Unexplained change of ₹{delta} at {first_break_at} — investigate"; (b) a timeline list mapping `kind==='ledger'` vs `kind==='trade'` with distinct styling; (c) a trades table (symbol, side, qty, entry, exit, P&L, status). Match existing admin page styling (see `app/admin/users/page.tsx` and `app/admin/withdrawals/page.tsx`). Use `₹{n.toLocaleString('en-IN')}` formatting as elsewhere. Guard loading/empty states.

```tsx
// app/admin/users/[id]/statement/page.tsx  (structure — match existing admin styling)
"use client";
import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { getUserStatement, getUserTrades } from "@/lib/api/admin";

export default function UserStatementPage() {
  const { id } = useParams<{ id: string }>();
  const [stmt, setStmt] = useState<any>(null);
  const [trades, setTrades] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    (async () => {
      const [s, t] = await Promise.all([getUserStatement(id), getUserTrades(id)]);
      setStmt(s?.data ?? s); setTrades((t?.data ?? t)?.trades ?? []); setLoading(false);
    })();
  }, [id]);

  if (loading) return <div className="p-6 text-gray-400">Loading…</div>;
  const rec = stmt?.reconciliation;
  return (
    <div className="p-6 space-y-6">
      <div className={`rounded-lg p-4 ${rec?.is_reconciled ? "bg-green-900/40 text-green-200" : "bg-red-900/50 text-red-200"}`}>
        {rec?.is_reconciled
          ? "✓ Balance fully explained by the ledger"
          : `⚠️ Unexplained change of ₹${Number(rec?.delta).toLocaleString("en-IN")} at ${rec?.first_break_at} — investigate`}
      </div>
      {/* timeline */}
      <section>
        <h2 className="text-lg font-semibold mb-2">Statement</h2>
        <ul className="divide-y divide-gray-800">
          {stmt?.timeline?.map((e: any, i: number) => (
            <li key={i} className="py-2 flex justify-between text-sm">
              <span>{e.kind === "trade" ? `Trade ${e.symbol} ${e.side}` : `${e.transaction_type} — ${e.description}`}</span>
              <span className="text-gray-400">{e.balance_after != null ? `₹${Number(e.balance_after).toLocaleString("en-IN")}` : (e.pnl != null ? `P&L ₹${Number(e.pnl).toLocaleString("en-IN")}` : "")}</span>
            </li>
          ))}
        </ul>
      </section>
      {/* trades */}
      <section>
        <h2 className="text-lg font-semibold mb-2">Trades</h2>
        <table className="w-full text-sm">
          <thead><tr className="text-left text-gray-400">
            <th>Symbol</th><th>Side</th><th>Qty</th><th>Entry</th><th>Exit</th><th>P&L</th><th>Status</th>
          </tr></thead>
          <tbody>
            {trades.map((t, i) => (
              <tr key={i} className="border-t border-gray-800">
                <td>{t.symbol}</td><td>{t.side}</td><td>{t.quantity}</td>
                <td>{t.entry_price}</td><td>{t.exit_price ?? "—"}</td>
                <td className={t.pnl >= 0 ? "text-green-400" : "text-red-400"}>{t.pnl ?? "—"}</td>
                <td>{t.status}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}
```

- [ ] **Step 3: Typecheck / build**

Run: `cd astrader-frontend && npm run build`
Expected: builds (note: `next.config.ts` ignores type/lint errors, so also eyeball no runtime import errors).

- [ ] **Step 4: Add a link from the admin user detail/list to the statement page** (a "View statement" link/button on `app/admin/users/page.tsx` rows → `/admin/users/${id}/statement`).

- [ ] **Step 5: Commit**

```bash
git add astrader-frontend/app/admin/users/ astrader-frontend/lib/api/admin.ts
git commit -m "feat(admin-ui): per-user statement page with reconciliation banner + trade log"
```

---

### Task 8: Historical baseline backfill (avoid day-one false flags)

Because brokerage was never journaled, existing accounts have real internal gaps. Insert one dated baseline row per user so reconciliation only flags **new** breaks after the epoch. Documented tradeoff: this masks pre-epoch discrepancies (which are known-bad due to the brokerage bug); forensics on the specific suspect still uses the Mongo trade history directly.

**Files:**
- Create: `astrader-backend/scripts/backfill_ledger_baseline.py`

- [ ] **Step 1: Write the script**

For each user, call `apply_ledger_entry(user_id, 'unreconciled', 0, 'historical baseline before ledger integrity (009)', created_by=user_id)` — a zero-delta marker whose `balance_before == balance_after == current balance`, giving reconciliation a trusted opening at the epoch. (Zero delta ⇒ no balance change ⇒ safe to run once.)

```python
# scripts/backfill_ledger_baseline.py
"""One-time: stamp a zero-delta baseline ledger row per user so chain-continuity
reconciliation starts clean at the 009 epoch (pre-009 brokerage was never
journaled). Idempotency: skip users who already have a 'baseline' marker."""
import asyncio
from app.core.supabase import supabase, sb
from app.core.ledger import apply_ledger_entry

BASELINE_DESC = "historical baseline before ledger integrity (009)"

async def main():
    users = (await sb(supabase.table("user_profiles").select("id"))).data or []
    for u in users:
        uid = u["id"]
        existing = (await sb(supabase.table("wallet_transactions").select("id")
                    .eq("user_id", uid).eq("description", BASELINE_DESC).limit(1))).data
        if existing:
            continue
        await apply_ledger_entry(uid, "unreconciled", 0, BASELINE_DESC, created_by=uid)
        print(f"baseline stamped for {uid}")

if __name__ == "__main__":
    asyncio.run(main())
```

- [ ] **Step 2: Dry-run note**

This writes to Supabase — run it **once, after 009 is applied**, against the target environment intentionally (not part of automated tests). Verify a couple of accounts show `is_reconciled: true` on the statement page afterward.

- [ ] **Step 3: Commit**

```bash
git add astrader-backend/scripts/backfill_ledger_baseline.py
git commit -m "chore(integrity): one-time ledger baseline backfill script"
```

---

## Self-Review

**Spec coverage (Phase 1 scope):**
- Piece 1 "complete the ledger" → Task 4 (brokerage/P&L via funnel). ✓
- Piece 1 "append-only" → Task 3 Step 3. ✓
- Piece 1 "tamper tripwire" → Task 3 Step 4 (GUC mechanism resolves the spec's open question). ✓
- Piece 1 "single audited funnel" (spec Piece 3 helper, needed here) → Task 2 + Task 4. ✓
- Piece 2 statement endpoint + reconciliation verdict → Task 6 + Task 1. ✓
- Piece 2 trades log → Task 6. ✓
- Piece 2 admin page + banner → Task 7. ✓
- Spec "historical unreconciled gap" risk → Task 8. ✓
- Admin RLS `WITH CHECK` (spec Piece 3) is partly pulled forward into Task 3 Step 5 because it's the same migration; the rest of Piece 3 (secret rotation checklist, remaining lock-down) stays in the Phase 2 plan.

**Deferred to Phase 2/3 (not in this plan):** reconciliation cron + `flagged_accounts` table + `user_balance_reconciliation` view (Piece 4), secret rotation checklist (Piece 3), anomaly module + dashboard (Piece 5).

**Placeholder scan:** No TBD/TODO; every code step has real code. Verification steps for the DB triggers are explicit SQL, not "test the trigger".

**Type consistency:** `check_chain_continuity` returns keys (`is_reconciled`, `first_break_at`, `expected`, `actual`, `delta`, `note`) consumed unchanged in Task 6. `apply_ledger_entry` signature identical in Tasks 2, 4, 8. `signed_delta` type set matches the enum values added in Task 3. RPC param names (`p_user_id`, `p_type`, `p_delta`, `p_description`, `p_reference_id`, `p_created_by`) identical in Task 2 wrapper and Task 3 function.

**Ordering note:** Task 3 (migration) must be applied to the DB before Task 4's code runs live, and before Task 8. Tasks 1, 2, 5 are pure/independent and can land in any order. Task 6 depends on 1+5; Task 7 depends on 6.
