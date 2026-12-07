"""
Futures contract-roll selection.

For a given underlying (GOLD, CRUDEOIL, NIFTY, …) the broker's instrument
master lists several expiries at once. We must track the *active* contract,
not blindly the nearest expiry: as expiry approaches, liquidity migrates to the
next series, so the near-month becomes illiquid (very few ticks — the price
"barely moves") and trades at a different level than the contract data vendors
display. So we roll to the next series a few days BEFORE expiry, and never
select an already-expired contract.

`is_preferred_expiry` defines a total preference order over expiries so the
winner is the same regardless of the order instruments are iterated:
  best → worst:  [nearest expiry that is still >= cutoff … farther eligible]
                 then [least-expired ineligible … most-expired ineligible]
where cutoff = now + CONTRACT_ROLL_DAYS.
"""

from datetime import date, datetime, timedelta
from typing import Optional

# Roll to the next contract this many days before expiry.
CONTRACT_ROLL_DAYS = 3


def _parse_expiry(value) -> Optional[datetime]:
    """Normalise an instrument-master expiry (date / datetime / 'YYYY-MM-DD')."""
    if not value:
        return None
    if isinstance(value, datetime):
        return value
    if isinstance(value, date):  # datetime is a subclass, so this is a pure date
        return datetime(value.year, value.month, value.day)
    if isinstance(value, str):
        try:
            return datetime.strptime(value[:10], "%Y-%m-%d")
        except Exception:
            return None
    return None


def pick_active_contract(contracts, now: datetime, roll_days: int = CONTRACT_ROLL_DAYS,
                         expiry_getter=None):
    """Return the ACTIVE contract from a symbol's raw instrument dicts.

    Uses the same roll policy as ``is_preferred_expiry`` (nearest expiry still
    ≥ now + roll_days; never an expired one), so the near-month is rolled off a
    few days before expiry. This must be applied at the *filter* stage — the
    broker master lists several expiries per symbol and the filters otherwise
    collapse to the nearest one, which would defeat the roll. Returns None for
    an empty list.
    """
    if expiry_getter is None:
        expiry_getter = lambda c: c.get("expiry") if isinstance(c, dict) else None
    best = None
    best_expiry = None
    for contract in contracts:
        expiry = _parse_expiry(expiry_getter(contract))
        if is_preferred_expiry(expiry, best_expiry, now, roll_days):
            best = contract
            best_expiry = expiry
    return best


def is_preferred_expiry(
    candidate: Optional[datetime],
    current: Optional[datetime],
    now: datetime,
    roll_days: int = CONTRACT_ROLL_DAYS,
) -> bool:
    """Return True if ``candidate`` should replace ``current`` as the active contract."""
    if current is None:
        return True
    if candidate is None:
        return False

    cutoff = now + timedelta(days=roll_days)
    candidate_eligible = candidate >= cutoff
    current_eligible = current >= cutoff

    # A live (>= cutoff) contract always beats a near-expiry/expired one.
    if candidate_eligible != current_eligible:
        return candidate_eligible

    # Both eligible → the nearer expiry is the active contract.
    if candidate_eligible:
        return candidate < current

    # Both near-expiry/expired (degenerate) → roll forward to the later one.
    return candidate > current
