# Backend Deployments

A short log of production deploys that have ordering/operational steps, so the
sequence is reproducible.

## 2026-08-10 — Ledger integrity + admin trade history (Phase 1)

PR #10 (merge `1e0572f`). Deploy order matters:

1. **Apply migration** `database/migrations/011_ledger_integrity.sql` in the
   Supabase SQL editor **before** the new backend goes live. It adds the atomic
   `apply_ledger_entry` function, the append-only + tamper-tripwire triggers, and
   tightens admin RLS. Idempotent; safe to re-run.
2. **Deploy backend + frontend from `main` together.** The tripwire is only safe
   once the rewired Python balance-writers are live.
3. **Run once, after the new backend is live:**
   `python scripts/backfill_ledger_baseline.py` — stamps a per-user zero-delta
   reconciliation baseline so pre-migration accounts don't false-flag. Each user
   is baselined exactly once, so run it only after step 2.
