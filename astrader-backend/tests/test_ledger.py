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

    def test_unreconciled_baseline_marker_is_zero_and_does_not_raise(self):
        # Task 8: historical baseline backfill stamps a zero-delta 'unreconciled'
        # marker row per user. Pass-through is correct here (sign is irrelevant
        # for a 0 delta); this must not hit the "unknown type" branch.
        assert signed_delta("unreconciled", 0) == Decimal("0")
