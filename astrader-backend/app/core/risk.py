"""
Account risk guards (Issue #10).

`account_blocked_for_new_orders` prevents opening a new position when the
account is already at/below the liquidation margin level. Without this, an order
opens and is immediately closed by the liquidation monitor on its next cycle —
the "place trade → instantly squares off" the client saw on an account whose
equity was already deep negative.
"""

from decimal import Decimal


def account_blocked_for_new_orders(
    balance,
    used_margin,
    unrealized_pnl,
    liquidation_level,
) -> bool:
    """Return True if the account is already at/below liquidation and must not
    open new positions.

    margin_level = equity / used_margin × 100, where equity = balance +
    unrealized_pnl. With no open positions we can't form a ratio, so we only
    block when the wallet itself is already negative.
    """
    equity = Decimal(str(balance)) + Decimal(str(unrealized_pnl))
    um = Decimal(str(used_margin))
    if um <= 0:
        return equity < 0
    margin_level = (equity / um) * Decimal("100")
    return margin_level <= Decimal(str(liquidation_level))
