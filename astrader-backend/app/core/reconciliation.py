"""Ledger reconciliation via chain continuity (design Piece 4).

Sign-agnostic: instead of summing signed amounts (whose conventions vary per
transaction_type), we verify the balance_before/balance_after chain is
unbroken. The first (effective) row's balance_before is treated as the trusted
opening (accounts predate the ledger), so we only flag *internal* breaks and an
endpoint mismatch against the live wallet balance.

Two special 'unreconciled' rows exist (migration 011 + backfill script):
  * amount != 0  -> tamper tripwire: a wallet_balance change made OUTSIDE
    apply_ledger_entry. It is chain-continuous by construction (before == prev
    after, after == live), so the before/after walk alone can't see it — we
    detect it explicitly and treat it as a break.
  * amount == 0  -> baseline marker: a zero-delta row stamped by the backfill so
    pre-011 accounts (whose historical brokerage was never journaled) get a
    trusted clean opening. The LAST such marker becomes the cutoff: only it and
    everything after it are reconciled; pre-baseline internal gaps are ignored.

Rows may lack `transaction_type`/`amount` (older callers/tests); those are
treated as ordinary, non-tamper, non-marker rows.
"""
from decimal import Decimal

TOLERANCE = Decimal("0.01")


def _d(v) -> Decimal:
    return v if isinstance(v, Decimal) else Decimal(str(v))


def _amount(row):
    """Row amount as Decimal, or None when absent/None (backward-compatible)."""
    amt = row.get("amount")
    return None if amt is None else _d(amt)


def _is_baseline_marker(row) -> bool:
    """Zero-delta 'unreconciled' backfill row: the trusted opening cutoff."""
    amt = _amount(row)
    return row.get("transaction_type") == "unreconciled" and amt is not None and amt == 0


def _is_tamper(row) -> bool:
    """Non-zero 'unreconciled' tripwire row: an out-of-band balance change."""
    amt = _amount(row)
    return row.get("transaction_type") == "unreconciled" and amt is not None and amt != 0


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

    # Fix 2: restrict the effective chain to the LAST baseline marker onward, if
    # one exists. That marker's balance_after is the trusted opening, so any
    # pre-baseline internal gap (unjournaled historical brokerage) is ignored.
    baseline_idx = None
    for i, row in enumerate(rows):
        if _is_baseline_marker(row):
            baseline_idx = i
    effective = rows[baseline_idx:] if baseline_idx is not None else rows

    first_break = None
    prev_after = _d(effective[0]["balance_after"])
    # The first effective row's balance_before is the trusted opening (no
    # continuity check), but an explicit tamper marker is a break even there.
    if _is_tamper(effective[0]):
        first_break = effective[0]["created_at"]

    for row in effective[1:]:
        before = _d(row["balance_before"])
        # Fix 1: a non-zero 'unreconciled' row is a tamper even though it is
        # chain-continuous by construction. Either a tamper or a continuity gap
        # marks a break; the earliest by position wins (first_break set once).
        if first_break is None and (_is_tamper(row) or abs(before - prev_after) > TOLERANCE):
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
