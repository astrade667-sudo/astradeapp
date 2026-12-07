"""
Tests for the new-order risk guard (Issue #10).

An account that is already at/below the liquidation margin level must not be
able to open a new position — otherwise the order opens and is liquidated on the
next monitor cycle ("place trade → instantly squares off"). The account this
came from had a stuck −₹7.84L position dragging equity deep negative.
"""
from decimal import Decimal

from app.core.risk import account_blocked_for_new_orders

LIQ = Decimal("2")  # LIQUIDATION_LEVEL (%)


class TestAccountBlockedForNewOrders:
    def test_healthy_account_not_blocked(self):
        assert account_blocked_for_new_orders(100000, 0, 0, LIQ) is False

    def test_healthy_with_positions_not_blocked(self):
        # equity 100000, margin 10000 → 1000% margin level
        assert account_blocked_for_new_orders(100000, 10000, 0, LIQ) is False

    def test_losing_but_above_liquidation_not_blocked(self):
        # equity = 100000 - 40000 = 60000; margin 10000 → 600% → fine
        assert account_blocked_for_new_orders(100000, 10000, -40000, LIQ) is False

    def test_the_blown_silver_account_is_blocked(self):
        # balance ₹10,000, margin ₹90,452.88, unrealized −₹7,84,560 → deep negative
        assert account_blocked_for_new_orders(
            Decimal("10000"), Decimal("90452.88"), Decimal("-784560"), LIQ
        ) is True

    def test_exactly_at_liquidation_level_is_blocked(self):
        # equity = 2% of margin (200 on 10000) → margin level == 2% → blocked
        assert account_blocked_for_new_orders(Decimal("200"), Decimal("10000"), Decimal("0"), LIQ) is True

    def test_just_above_liquidation_not_blocked(self):
        # equity 210 on margin 10000 → 2.1% → allowed
        assert account_blocked_for_new_orders(Decimal("210"), Decimal("10000"), Decimal("0"), LIQ) is False

    def test_no_positions_but_negative_equity_is_blocked(self):
        # No margin used, but the wallet itself is already negative → block.
        assert account_blocked_for_new_orders(Decimal("-50"), Decimal("0"), Decimal("0"), LIQ) is True

    def test_no_positions_zero_balance_not_blocked(self):
        assert account_blocked_for_new_orders(0, 0, 0, LIQ) is False
