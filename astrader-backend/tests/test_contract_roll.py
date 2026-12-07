"""
Tests for futures contract roll selection (Issue #6).

The platform must track the *active* futures contract, not blindly the nearest
expiry. Near expiry, liquidity migrates to the next series, so the near-month
becomes illiquid (few ticks → "price barely moves") and trades at a different
level than the contract data vendors show. We therefore roll to the next
contract a few days BEFORE expiry, and never select an expired contract.

Real scenario (client, 03 Aug 2026): MCX Gold Aug expires 05 Aug; the market's
active contract is already Oct. The platform was still pinned to Aug.
"""
from datetime import date, datetime

from app.core.contract_roll import (
    CONTRACT_ROLL_DAYS,
    is_preferred_expiry,
    pick_active_contract,
)

NOW = datetime(2026, 8, 3, 11, 0)          # ~ when the client reported it
AUG = datetime(2026, 8, 5)                 # near-month, expires in 2 days
OCT = datetime(2026, 10, 5)                # next series (what MoneyControl showed)
DEC = datetime(2026, 12, 5)                # far series
EXPIRED = datetime(2026, 7, 5)             # already expired


class TestIsPreferredExpiry:
    def test_first_contract_always_selected(self):
        assert is_preferred_expiry(AUG, None, NOW) is True

    def test_none_candidate_never_replaces(self):
        assert is_preferred_expiry(None, OCT, NOW) is False

    def test_rolls_off_near_month_to_next_series(self):
        # THE BUG: Aug is 2 days from expiry -> Oct should win.
        assert is_preferred_expiry(OCT, AUG, NOW) is True

    def test_does_not_fall_back_from_active_to_near_month(self):
        # Once Oct is active, the expiring Aug must NOT replace it.
        assert is_preferred_expiry(AUG, OCT, NOW) is False

    def test_prefers_nearest_among_eligible(self):
        assert is_preferred_expiry(OCT, DEC, NOW) is True
        assert is_preferred_expiry(DEC, OCT, NOW) is False

    def test_never_selects_expired_over_live(self):
        assert is_preferred_expiry(OCT, EXPIRED, NOW) is True
        assert is_preferred_expiry(EXPIRED, OCT, NOW) is False

    def test_between_two_dead_contracts_prefers_later(self):
        # Degenerate case (shouldn't happen): roll forward to the later one.
        assert is_preferred_expiry(AUG, EXPIRED, NOW) is True

    def test_roll_window_default(self):
        assert CONTRACT_ROLL_DAYS >= 1


class TestSelectionIsOrderIndependent:
    """Folding is_preferred_expiry over a set must always pick the same winner."""

    def _select(self, expiries):
        current = None
        for e in expiries:
            if is_preferred_expiry(e, current, NOW):
                current = e
        return current

    def test_gold_picks_october_regardless_of_order(self):
        assert self._select([AUG, OCT, DEC]) == OCT
        assert self._select([DEC, OCT, AUG]) == OCT
        assert self._select([OCT, AUG, DEC]) == OCT
        assert self._select([EXPIRED, AUG, DEC, OCT]) == OCT


class TestPickActiveContract:
    """pick_active_contract operates on the raw instrument dicts the Zerodha
    filters see — with expiry as a date, a datetime, or a 'YYYY-MM-DD' string."""

    def _c(self, expiry):
        return {"tradingsymbol": f"GOLD@{expiry}", "expiry": expiry}

    def test_picks_next_series_when_near_month_expires_soon(self):
        # THE PROD BUG: on 2026-08-04 the Aug-05 contract must NOT win.
        contracts = [self._c(date(2026, 8, 5)), self._c(date(2026, 10, 5)), self._c(date(2026, 12, 5))]
        active = pick_active_contract(contracts, NOW)
        assert active["expiry"] == date(2026, 10, 5)

    def test_order_independent(self):
        a, o, d = self._c(date(2026, 8, 5)), self._c(date(2026, 10, 5)), self._c(date(2026, 12, 5))
        for order in ([a, o, d], [d, o, a], [o, a, d]):
            assert pick_active_contract(order, NOW)["expiry"] == date(2026, 10, 5)

    def test_string_expiries(self):
        contracts = [self._c("2026-08-05"), self._c("2026-10-05")]
        assert pick_active_contract(contracts, NOW)["expiry"] == "2026-10-05"

    def test_datetime_expiries(self):
        contracts = [self._c(datetime(2026, 8, 5)), self._c(datetime(2026, 10, 5))]
        assert pick_active_contract(contracts, NOW)["expiry"] == datetime(2026, 10, 5)

    def test_only_near_month_available_still_returns_it(self):
        contracts = [self._c(date(2026, 8, 5))]
        assert pick_active_contract(contracts, NOW)["expiry"] == date(2026, 8, 5)

    def test_empty_returns_none(self):
        assert pick_active_contract([], NOW) is None
