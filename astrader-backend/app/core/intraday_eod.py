"""
End-of-day resolution policy for intraday positions (Issue #8).

Client decision (2026-08-03):
  1B — at market close, an intraday position is CARRIED FORWARD only if the user
       can afford the carry-forward margin; otherwise it is squared off.
  2A — if a square-off is missed (e.g. the server was down at close), the
       position is force-closed at that session's last/closing price (pre-gap),
       so an overnight gap is not charged to the user.
  "jaha paise khatm vaha position cut" — a position must never ride uncovered.

This replaces the old behaviour that silently relabelled a missed intraday
position as CARRY_FORWARD with no margin check, letting it run overnight and
blow the account deep into the negative.
"""

from decimal import Decimal


def can_carry_forward(free_margin, intraday_margin, cf_margin) -> bool:
    """Whether the user can afford to carry an intraday position forward.

    Args:
        free_margin: wallet balance − total margin already blocked (this
            position's intraday margin is included in that total).
        intraday_margin: margin currently blocked for this position.
        cf_margin: margin required to carry the position forward.

    The extra margin that must be blocked to carry forward is
    ``cf_margin - intraday_margin``; the user can afford it only if their free
    margin covers that extra.
    """
    additional = Decimal(str(cf_margin)) - Decimal(str(intraday_margin))
    if additional <= 0:
        return True
    return Decimal(str(free_margin)) >= additional
