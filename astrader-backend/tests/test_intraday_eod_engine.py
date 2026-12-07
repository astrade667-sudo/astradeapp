"""
Engine-level tests for _resolve_intraday_position (Issue #8).

Verifies the actual branch taken (convert-to-CF vs square-off) with mocked
balance/instrument/DB, using the real SILVER numbers from the client's report.
Sync tests drive the coroutine via asyncio.run so they run under the repo's
`-p no:asyncio` config.
"""
import asyncio
from decimal import Decimal
from unittest.mock import AsyncMock, MagicMock, patch

from app.core.trading_engine import (
    Position,
    PositionSide,
    PositionType,
    get_trading_engine,
)

MULT = 30  # SILVER contract multiplier
ENTRY = Decimal("215364")
QTY = 7
POSITION_VALUE = ENTRY * QTY * MULT              # 45,226,440
INTRADAY_MARGIN = (POSITION_VALUE * Decimal("0.002")).quantize(Decimal("0.01"))  # 90,452.88
CF_MARGIN = (POSITION_VALUE * Decimal("0.013")).quantize(Decimal("0.01"))        # 587,943.72
PRE_GAP_PRICE = Decimal("215500")  # last recorded price ~ near entry (2A)


def _make_position():
    return Position(
        id="pos1", user_id="u1", symbol="SILVER", exchange="MCX",
        side=PositionSide.SHORT, quantity=QTY, entry_price=ENTRY,
        current_price=PRE_GAP_PRICE, position_type=PositionType.INTRADAY,
        margin_used=INTRADAY_MARGIN,
    )


def _run_resolve(balance):
    """Resolve a fresh intraday position with the given wallet balance; return
    (position, close_mock, save_mock)."""
    engine = get_trading_engine()
    pos = _make_position()

    close_mock = AsyncMock()
    save_mock = AsyncMock()
    engine._get_user_balance = AsyncMock(return_value=Decimal(str(balance)))
    engine._get_user_used_margin = AsyncMock(return_value=INTRADAY_MARGIN)
    engine._close_position = close_mock
    engine._save_position = save_mock

    fake_instrument = MagicMock(multiplier=MULT)
    conn = MagicMock()
    conn.send_to_user = AsyncMock()

    with patch("app.core.trading_engine.get_instrument", return_value=fake_instrument), \
         patch("app.core.trading_engine.get_connection_manager", return_value=conn):
        asyncio.run(engine._resolve_intraday_position(pos, "u1", pos.current_price, "test"))

    return pos, close_mock, save_mock


class TestResolveIntradayPosition:
    def test_affordable_carries_forward(self):
        # Plenty of balance → convert to CF, block CF margin, do NOT close.
        pos, close_mock, save_mock = _run_resolve(balance=1_000_000)
        assert pos.position_type == PositionType.CARRY_FORWARD
        assert pos.margin_used == CF_MARGIN
        save_mock.assert_awaited()
        close_mock.assert_not_awaited()

    def test_the_silver_disaster_is_squared_off(self):
        # The client's case: balance ₹9,847 → cannot afford CF → square off at
        # the pre-gap price, never convert.
        pos, close_mock, save_mock = _run_resolve(balance=9847)
        assert pos.position_type == PositionType.INTRADAY  # not converted
        close_mock.assert_awaited_once()
        # Closed at the pre-gap price (2A), not a fresh gapped price.
        args = close_mock.await_args.args
        assert args[0] == "pos1" and args[2] == PRE_GAP_PRICE
