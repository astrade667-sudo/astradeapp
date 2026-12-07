"""
Tests for per-lot brokerage calculation (Issue #4).

Client-defined schedule (2026-08):
  - MCX commodities: ₹50 per lot
  - NFO / equity segment: ₹1 per lot
Brokerage is charged PER LOT and multiplied by the number of lots
(NOT per share/unit, NOT a flat per-order amount, NOT a % of notional).
"""
from decimal import Decimal

import pytest

from app.core.brokerage import (
    DEFAULT_MCX_PER_LOT,
    DEFAULT_NFO_PER_LOT,
    brokerage_for,
    per_lot_rate,
)


class TestPerLotRate:
    """The per-lot rate is chosen by exchange."""

    def test_mcx_rate_is_50(self):
        assert per_lot_rate("MCX") == Decimal("50")

    def test_mcx_rate_case_insensitive(self):
        assert per_lot_rate("mcx") == Decimal("50")

    def test_nfo_rate_is_1(self):
        assert per_lot_rate("NFO") == Decimal("1")

    def test_non_mcx_defaults_to_nfo_rate(self):
        # NSE / anything that isn't MCX uses the equity per-lot rate.
        assert per_lot_rate("NSE") == Decimal("1")

    def test_defaults_are_client_spec(self):
        assert DEFAULT_MCX_PER_LOT == Decimal("50")
        assert DEFAULT_NFO_PER_LOT == Decimal("1")

    def test_custom_rates_respected(self):
        assert per_lot_rate("MCX", mcx_per_lot=75, nfo_per_lot=2) == Decimal("75")
        assert per_lot_rate("NFO", mcx_per_lot=75, nfo_per_lot=2) == Decimal("2")


class TestMcxBrokerage:
    """MCX = ₹50 per lot × number of lots."""

    def test_one_lot(self):
        assert brokerage_for("MCX", 1) == Decimal("50.00")

    def test_two_lots_is_100(self):
        # The exact case the client flagged: Gold 2 lots must be ₹100, not ₹50.
        assert brokerage_for("MCX", 2) == Decimal("100.00")

    def test_five_lots(self):
        assert brokerage_for("MCX", 5) == Decimal("250.00")

    def test_fractional_lot(self):
        # MCX allows fractional lots (0.5 lot -> half the per-lot fee).
        assert brokerage_for("MCX", Decimal("0.5")) == Decimal("25.00")


class TestNfoBrokerage:
    """NFO / stocks = ₹1 per lot × number of lots."""

    def test_one_lot(self):
        assert brokerage_for("NFO", 1) == Decimal("1.00")

    def test_five_lots_is_5(self):
        # The client's example: 5 lots must be ₹5, not ₹3.17 (old 0.02%).
        assert brokerage_for("NFO", 5) == Decimal("5.00")

    def test_fifty_lots(self):
        assert brokerage_for("NFO", 50) == Decimal("50.00")


class TestEdgeCases:
    def test_negative_quantity_uses_absolute(self):
        # Quantity should be positive, but never charge negative brokerage.
        assert brokerage_for("MCX", -2) == Decimal("100.00")

    def test_zero_quantity(self):
        assert brokerage_for("MCX", 0) == Decimal("0.00")
