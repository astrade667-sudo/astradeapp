"""
Tests for end-of-day intraday resolution (Issue #8).

Client decision (2026-08-03):
  1B — at EOD, carry an intraday position forward ONLY if the user can afford
       the carry-forward margin; otherwise square it off.
  "jaha paise khatm vaha position cut" — never let it ride uncovered.

`can_carry_forward` is the pure decision: the extra margin needed to carry is
(cf_margin - intraday_margin); the user can afford it only if their free margin
covers that extra.
"""
from decimal import Decimal

from app.core.intraday_eod import can_carry_forward


class TestCanCarryForward:
    def test_affordable_when_free_margin_covers_extra(self):
        # intraday 0.2% margin = 100; CF 1.3% = 650; extra = 550; free = 600 → afford
        assert can_carry_forward(free_margin=600, intraday_margin=100, cf_margin=650) is True

    def test_not_affordable_when_free_margin_short(self):
        # extra = 550; free = 400 → cannot carry → must square off
        assert can_carry_forward(free_margin=400, intraday_margin=100, cf_margin=650) is False

    def test_exact_boundary_is_affordable(self):
        # extra = 550; free = 550 → exactly affordable
        assert can_carry_forward(free_margin=550, intraday_margin=100, cf_margin=650) is True

    def test_negative_free_margin_never_carries(self):
        assert can_carry_forward(free_margin=-1, intraday_margin=100, cf_margin=650) is False

    def test_degenerate_cf_not_more_than_intraday(self):
        # If CF margin isn't higher than intraday, no extra needed → carry ok.
        assert can_carry_forward(free_margin=0, intraday_margin=650, cf_margin=650) is True

    def test_the_silver_disaster_gets_closed(self):
        # Screenshot: balance ₹9,847, this position's intraday margin ₹90,452.88
        # → free margin is already deeply negative → must square off, never CF.
        balance = Decimal("9847")
        intraday_margin = Decimal("90452.88")
        used_margin = intraday_margin  # single position
        free_margin = balance - used_margin  # ≈ -80,605
        cf_margin = intraday_margin * Decimal("6.5")  # 1.3% / 0.2%
        assert can_carry_forward(free_margin, intraday_margin, cf_margin) is False

    def test_accepts_decimal_or_number_inputs(self):
        assert can_carry_forward(Decimal("600"), Decimal("100"), Decimal("650")) is True
        assert can_carry_forward(600.0, 100.0, 650.0) is True
