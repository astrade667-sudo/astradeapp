"""
Shared brokerage calculation — flat amount PER LOT × number of lots.

Client-defined schedule (2026-08):
  - MCX commodities:      ₹50 per lot
  - NFO / equity segment: ₹1  per lot

Brokerage is charged PER LOT and multiplied by the number of lots — NOT per
share/unit, NOT a flat per-order amount, and NOT a percentage of notional.
This single source of truth is used by both the display endpoint
(`routers/brokerage.py`) and the real charge on fill
(`trading_engine._calculate_brokerage`) so the two can never drift.
"""

from decimal import Decimal, ROUND_DOWN

# Client-defined per-lot rates (defaults; MCX is admin-configurable via
# platform_settings.flat_brokerage_amount, read in the trading engine).
DEFAULT_MCX_PER_LOT = Decimal("50")
DEFAULT_NFO_PER_LOT = Decimal("1")


def per_lot_rate(
    exchange: str,
    mcx_per_lot=DEFAULT_MCX_PER_LOT,
    nfo_per_lot=DEFAULT_NFO_PER_LOT,
) -> Decimal:
    """Return the per-lot brokerage rate for an exchange.

    MCX commodities use ``mcx_per_lot``; every other segment (NFO/NSE/CDS
    equities & derivatives) uses ``nfo_per_lot``.
    """
    if (exchange or "").upper() == "MCX":
        return Decimal(str(mcx_per_lot))
    return Decimal(str(nfo_per_lot))


def compute_brokerage(num_lots, rate_per_lot) -> Decimal:
    """Brokerage = rate_per_lot × |num_lots|, rounded down to paise."""
    lots = abs(Decimal(str(num_lots)))
    return (Decimal(str(rate_per_lot)) * lots).quantize(
        Decimal("0.01"), rounding=ROUND_DOWN
    )


def brokerage_for(
    exchange: str,
    num_lots,
    mcx_per_lot=DEFAULT_MCX_PER_LOT,
    nfo_per_lot=DEFAULT_NFO_PER_LOT,
) -> Decimal:
    """Convenience: resolve the per-lot rate for ``exchange`` and apply it."""
    return compute_brokerage(
        num_lots, per_lot_rate(exchange, mcx_per_lot, nfo_per_lot)
    )
