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
_SIGNED = {
    "trade_buy", "trade_sell",  # caller passes already-signed P&L
    "unreconciled",  # tripwire/baseline marker; always a 0 delta, sign is moot
}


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
