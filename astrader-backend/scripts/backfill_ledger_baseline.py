"""One-time: stamp a zero-delta baseline ledger row per user so chain-continuity
reconciliation starts clean at the ledger-integrity epoch (migration
011_ledger_integrity.sql — see that file's header for why it isn't numbered 009
as originally planned). Pre-epoch, brokerage was never journaled, so existing
accounts have real internal ledger gaps; this baseline row gives reconciliation
a trusted opening balance instead of flagging every account as broken on day one.

Mechanics: apply_ledger_entry(uid, "unreconciled", 0, BASELINE_DESC,
created_by=uid) writes a wallet_transactions row with balance_before ==
balance_after == the user's current balance. Because the delta is 0:
  - user_profiles.wallet_balance is unchanged (UPDATE sets it to itself).
  - The migration's tamper tripwire (user_balance_tripwire, STEP 4) does not
    fire: its guard is `NEW.wallet_balance IS DISTINCT FROM OLD.wallet_balance`,
    which is false for a no-op update. (It's additionally suppressed anyway,
    since apply_ledger_entry sets the app.ledger_writing GUC before writing.)
  - The only effect is the new wallet_transactions row itself.

Idempotency: skip users who already have a row with the exact BASELINE_DESC
description, so re-running this script (e.g. after adding late-created users)
is safe and only stamps users who don't already have a baseline.

Run once, after migration 011 has been applied, against the target environment:
    python -m scripts.backfill_ledger_baseline

This is an ops script, not part of the automated test suite — it talks to the
live database and mutates it (by inserting rows), so it is deliberately not
exercised by pytest. Verify afterward by spot-checking a couple of accounts'
statements show is_reconciled: true.
"""
import asyncio

from app.core.ledger import apply_ledger_entry
from app.core.supabase import sb, supabase

BASELINE_DESC = "historical baseline before ledger integrity (011)"
PAGE_SIZE = 1000  # PostgREST/Supabase default max rows per response


async def _fetch_all_user_ids() -> list[str]:
    """Page through user_profiles so accounts beyond the first 1000 aren't
    silently skipped (PostgREST caps unbounded selects at max_rows)."""
    ids: list[str] = []
    offset = 0
    while True:
        page = (await sb(
            supabase.table("user_profiles").select("id").range(offset, offset + PAGE_SIZE - 1)
        )).data or []
        ids.extend(u["id"] for u in page)
        if len(page) < PAGE_SIZE:
            break
        offset += PAGE_SIZE
    return ids


async def main():
    user_ids = await _fetch_all_user_ids()
    print(f"Found {len(user_ids)} user(s) to check")

    stamped = 0
    skipped = 0
    for uid in user_ids:
        existing = (await sb(
            supabase.table("wallet_transactions").select("id")
            .eq("user_id", uid).eq("description", BASELINE_DESC).limit(1)
        )).data
        if existing:
            skipped += 1
            continue
        await apply_ledger_entry(uid, "unreconciled", 0, BASELINE_DESC, created_by=uid)
        stamped += 1
        print(f"baseline stamped for {uid}")

    print(f"Done. Stamped {stamped}, already had a baseline {skipped}.")


if __name__ == "__main__":
    asyncio.run(main())
