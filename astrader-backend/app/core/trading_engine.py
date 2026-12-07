"""
Trading Engine for Simulated Order Execution and Position Management.

This is the CORE of the trading simulation platform.
All trading happens with POINTS (equivalent to deposited INR) but uses REAL market prices.

Key Features:
1. Simulated order execution at real market prices
2. Position tracking with real-time P&L
3. Margin calculation and management
4. Stop-loss and take-profit automation
5. Intraday position auto-square-off

NO REAL MONEY IS TRADED - Only points are used.
"""

import asyncio
import logging
from datetime import datetime, time, timezone, timedelta
from decimal import Decimal, ROUND_DOWN
from enum import Enum
from typing import Any, Callable, Dict, List, Optional, Set, Tuple
from dataclasses import dataclass, field
import uuid

from app.core.brokerage import DEFAULT_NFO_PER_LOT, compute_brokerage
from app.core.config import settings
from app.core.intraday_eod import can_carry_forward
from app.core.ledger import apply_ledger_entry
from app.core.risk import account_blocked_for_new_orders
from app.core.mongodb import get_database
from app.core.supabase import supabase
from app.core.websocket_server import get_market_data_manager, get_connection_manager
from app.core.market_provider import MarketTick

logger = logging.getLogger(__name__)


# =============================================================================
# Enums and Constants
# =============================================================================

class OrderType(str, Enum):
    MARKET = "MARKET"
    LIMIT = "LIMIT"
    STOP = "STOP"
    STOP_LIMIT = "STOP_LIMIT"


class OrderSide(str, Enum):
    BUY = "BUY"
    SELL = "SELL"


class OrderStatus(str, Enum):
    PENDING = "PENDING"
    OPEN = "OPEN"           # For limit orders waiting to be triggered
    EXECUTED = "EXECUTED"
    PARTIALLY_FILLED = "PARTIALLY_FILLED"
    CANCELLED = "CANCELLED"
    REJECTED = "REJECTED"
    EXPIRED = "EXPIRED"


class PositionType(str, Enum):
    INTRADAY = "INTRADAY"
    CARRY_FORWARD = "CARRY_FORWARD"


class PositionSide(str, Enum):
    LONG = "LONG"
    SHORT = "SHORT"


# Margin requirements
MARGIN_REQUIREMENTS = {
    PositionType.INTRADAY: Decimal("0.002"),      # 0.2% margin for intraday (500x leverage)
    PositionType.CARRY_FORWARD: Decimal("0.013"), # 1.3% margin for carry forward (~77x leverage)
}

# Liquidation thresholds
# Margin Level = (Equity / Margin Used) × 100%
# Example: If margin used is ₹10,000 and equity is ₹4,000, margin level = 40%
# Loss % = 100% - Margin Level (so 40% margin level = 60% loss)
MARGIN_CALL_LEVEL = Decimal("40")       # Warning at 40% margin level (60% loss)
LIQUIDATION_LEVEL = Decimal("2")        # Auto-liquidate at 2% margin level (98% loss)

# ============================================================================
# Exchange-Specific Trading Hours (IST)
# ============================================================================

# MCX trading hours (IST)
MCX_MARKET_OPEN = time(9, 0)   # 9:00 AM IST
MCX_MARKET_CLOSE = time(23, 30) # 11:30 PM IST
MCX_INTRADAY_CUTOFF = time(23, 25)  # 5 minutes before market close

# NSE trading hours (IST)
NSE_MARKET_OPEN = time(9, 15)   # 9:15 AM IST
NSE_MARKET_CLOSE = time(15, 30)  # 3:30 PM IST
NSE_INTRADAY_CUTOFF = time(15, 25)  # 5 minutes before market close

# NFO trading hours (same as NSE)
NFO_MARKET_OPEN = time(9, 15)   # 9:15 AM IST
NFO_MARKET_CLOSE = time(15, 30)  # 3:30 PM IST
NFO_INTRADAY_CUTOFF = time(15, 25)  # 5 minutes before market close

# CDS trading hours (IST)
CDS_MARKET_OPEN = time(9, 0)   # 9:00 AM IST
CDS_MARKET_CLOSE = time(17, 0)  # 5:00 PM IST
CDS_INTRADAY_CUTOFF = time(16, 55)  # 5 minutes before market close

# Exchange trading hours mapping
EXCHANGE_TRADING_HOURS = {
    "MCX": {
        "open": MCX_MARKET_OPEN,
        "close": MCX_MARKET_CLOSE,
        "intraday_cutoff": MCX_INTRADAY_CUTOFF,
    },
    "NSE": {
        "open": NSE_MARKET_OPEN,
        "close": NSE_MARKET_CLOSE,
        "intraday_cutoff": NSE_INTRADAY_CUTOFF,
    },
    "NFO": {
        "open": NFO_MARKET_OPEN,
        "close": NFO_MARKET_CLOSE,
        "intraday_cutoff": NFO_INTRADAY_CUTOFF,
    },
    "CDS": {
        "open": CDS_MARKET_OPEN,
        "close": CDS_MARKET_CLOSE,
        "intraday_cutoff": CDS_INTRADAY_CUTOFF,
    },
}


# =============================================================================
# Instrument Configuration
# =============================================================================

@dataclass
class InstrumentSpec:
    """Specification for a trading instrument."""
    symbol: str
    exchange: str
    name: str
    token: str
    lot_size: int
    tick_size: Decimal
    multiplier: int  # Contract multiplier for value calculation
    margin_intraday: Decimal = Decimal("0.20")
    margin_carryforward: Decimal = Decimal("0.50")


# Instrument specifications
# Dynamic instrument registry - populated at startup from market provider
INSTRUMENTS: Dict[str, InstrumentSpec] = {}


def get_instrument(symbol: str) -> Optional[InstrumentSpec]:
    """
    Get instrument specification.

    Handles multiple symbol formats:
    - "GOLD" -> searches MCX:GOLD, then other exchanges
    - "MCX:GOLD" -> direct lookup
    - "NSE:RELIANCE" -> direct lookup
    - "CDS:USDINR" -> direct lookup
    """
    # If already has exchange prefix, do direct lookup
    if ":" in symbol:
        instrument = INSTRUMENTS.get(symbol.upper())
        if instrument:
            return instrument

    # No prefix - search across all exchanges in priority order
    symbol_upper = symbol.upper()
    search_prefixes = ["MCX", "NFO", "NSE", "CDS"]

    for prefix in search_prefixes:
        full_symbol = f"{prefix}:{symbol_upper}"
        instrument = INSTRUMENTS.get(full_symbol)
        if instrument:
            return instrument

    logger.warning(f"Instrument not found: {symbol}")
    logger.debug(f"Available instruments: {list(INSTRUMENTS.keys())[:20]}...")
    return None


# =============================================================================
# Position and Order Data Classes
# =============================================================================

@dataclass
class Position:
    """Represents an open trading position."""
    id: str
    user_id: str
    symbol: str
    exchange: str
    side: PositionSide
    quantity: int
    entry_price: Decimal
    current_price: Decimal
    position_type: PositionType
    margin_used: Decimal = Decimal("0")
    created_at: datetime = field(default_factory=lambda: datetime.now(timezone.utc))
    updated_at: datetime = field(default_factory=lambda: datetime.now(timezone.utc))
    
    @property
    def pnl(self) -> Decimal:
        """Calculate unrealized P&L."""
        instrument = get_instrument(f"{self.exchange}:{self.symbol}")
        if not instrument:
            return Decimal("0")
        
        price_diff = self.current_price - self.entry_price
        if self.side == PositionSide.SHORT:
            price_diff = -price_diff
        
        return price_diff * self.quantity * instrument.multiplier
    
    @property
    def pnl_percent(self) -> Decimal:
        """Calculate P&L as percentage of position value (investment)."""
        instrument = get_instrument(f"{self.exchange}:{self.symbol}")
        if not instrument:
            return Decimal("0")
        # Investment = entry_price × quantity × multiplier (full position value)
        investment = self.entry_price * self.quantity * instrument.multiplier
        if investment == 0:
            return Decimal("0")
        return (self.pnl / investment) * 100
    
    def to_dict(self) -> Dict[str, Any]:
        """Convert to dictionary for API response."""
        return {
            "id": self.id,
            "userId": self.user_id,
            "symbol": self.symbol,
            "exchange": self.exchange,
            "fullSymbol": f"{self.exchange}:{self.symbol}",
            "side": self.side.value,
            "quantity": self.quantity,
            "entryPrice": float(self.entry_price),
            "currentPrice": float(self.current_price),
            "positionType": self.position_type.value,
            "marginUsed": float(self.margin_used),
            "pnl": float(self.pnl),
            "pnlPercent": float(self.pnl_percent),
            "createdAt": self.created_at.isoformat(),
            "updatedAt": self.updated_at.isoformat(),
        }


@dataclass 
class Order:
    """Represents a trading order."""
    id: str
    user_id: str
    symbol: str
    exchange: str
    order_type: OrderType
    side: OrderSide
    quantity: int
    price: Decimal  # Limit/stop price (0 for market orders)
    status: OrderStatus
    position_type: PositionType
    stop_loss: Optional[Decimal] = None
    take_profit: Optional[Decimal] = None
    executed_price: Optional[Decimal] = None
    executed_quantity: int = 0
    position_id: Optional[str] = None
    rejection_reason: Optional[str] = None
    client_order_id: Optional[str] = None  # Client idempotency key (Issue #2)
    brokerage_amount: Decimal = Decimal("0")  # Brokerage charged for this order
    brokerage_rate: Decimal = Decimal("0")    # Brokerage rate used
    created_at: datetime = field(default_factory=lambda: datetime.now(timezone.utc))
    executed_at: Optional[datetime] = None
    
    def to_dict(self) -> Dict[str, Any]:
        """Convert to dictionary for API response."""
        return {
            "id": self.id,
            "userId": self.user_id,
            "symbol": self.symbol,
            "exchange": self.exchange,
            "fullSymbol": f"{self.exchange}:{self.symbol}",
            "orderType": self.order_type.value,
            "side": self.side.value,
            "quantity": self.quantity,
            "price": float(self.price),
            "status": self.status.value,
            "positionType": self.position_type.value,
            "stopLoss": float(self.stop_loss) if self.stop_loss else None,
            "takeProfit": float(self.take_profit) if self.take_profit else None,
            "executedPrice": float(self.executed_price) if self.executed_price else None,
            "executedQuantity": self.executed_quantity,
            "positionId": self.position_id,
            "rejectionReason": self.rejection_reason,
            "clientOrderId": self.client_order_id,
            "brokerageAmount": float(self.brokerage_amount),
            "brokerageRate": float(self.brokerage_rate),
            "createdAt": self.created_at.isoformat(),
            "executedAt": self.executed_at.isoformat() if self.executed_at else None,
        }


@dataclass
class TriggerOrderEntry:
    """In-memory representation of a trigger order."""
    id: str
    user_id: str
    position_id: str
    oco_group_id: Optional[str]
    type: str  # "STOP_LOSS" or "TAKE_PROFIT"
    trigger_price: Decimal
    quantity: int
    status: str  # "ACTIVE"
    symbol: str
    exchange: str
    side: str  # "LONG" or "SHORT"


# =============================================================================
# Trading Engine
# =============================================================================

class TradingEngine:
    """
    Core trading engine for simulated trading.

    All trades are executed using POINTS (equivalent to deposited INR).
    Market prices are real from Zerodha or simulated data, but no actual trading occurs.

    Features:
    - Order placement and execution
    - Position management
    - Real-time P&L calculation
    - Margin management
    - Stop-loss/Take-profit automation
    - Intraday auto-square-off
    """

    # Cache TTL for brokerage and settings (5 minutes)
    _CACHE_TTL = timedelta(minutes=5)

    def __init__(self):
        self._positions: Dict[str, Dict[str, Position]] = {}  # user_id -> position_id -> Position
        self._pending_orders: Dict[str, Dict[str, Order]] = {}  # user_id -> order_id -> Order
        self._intraday_monitor_task: Optional[asyncio.Task] = None
        self._pending_orders_monitor_task: Optional[asyncio.Task] = None
        self._liquidation_monitor_task: Optional[asyncio.Task] = None
        self._margin_call_sent: Dict[str, datetime] = {}  # user_id -> last margin call time
        self._liquidation_log_sent: Dict[str, datetime] = {}  # user_id -> last liquidation log time
        self._lock = asyncio.Lock()

        # Cache for platform brokerage setting (reduces Supabase calls)
        self._platform_brokerage_cache: Tuple[Optional[Decimal], datetime] = (None, datetime.min.replace(tzinfo=timezone.utc))

        # Index positions by symbol for O(1) lookup
        self._positions_by_symbol: Dict[str, set] = {}  # symbol -> set of (user_id, position_id)

        # Trigger order caches
        self._triggers: Dict[str, Dict[str, TriggerOrderEntry]] = {}  # user_id -> {trigger_id -> entry}
        self._symbol_triggers: Dict[str, List[TriggerOrderEntry]] = {}  # "MCX:GOLD" -> [entries]
        self._trigger_monitor_task: Optional[asyncio.Task] = None

        # Market override cache (refreshed every 30s from Supabase)
        self._market_overrides: Dict[str, str] = {}
        self._override_cache_task: Optional[asyncio.Task] = None
    
    async def start(self):
        """Start the trading engine background tasks."""
        # Load all open positions from database into memory
        await self._load_all_positions()

        # Resolve intraday positions left open from previous days (missed
        # square-off): carry forward if affordable, else square off at the
        # pre-gap price. Must run AFTER load (needs in-memory positions to close)
        # and BEFORE the price callback is registered (so current_price is still
        # the last pre-gap price). See Issue #8.
        await self._resolve_stale_intraday_positions()

        # Load all active trigger orders from database into memory
        await self._load_active_triggers()

        # Load all pending LIMIT/STOP orders from database into memory
        await self._load_pending_orders()

        # Register for price updates
        market_data_manager = get_market_data_manager()
        market_data_manager.register_price_callback(self._on_price_update)

        # Start trigger monitoring (safety net for missed ticks)
        self._trigger_monitor_task = asyncio.create_task(self._monitor_triggers())

        # Start intraday monitoring
        self._intraday_monitor_task = asyncio.create_task(self._monitor_intraday_positions())

        # Start pending orders monitoring (for LIMIT/STOP orders)
        self._pending_orders_monitor_task = asyncio.create_task(self._monitor_pending_orders())

        # Start liquidation monitoring (margin call & auto-liquidation)
        self._liquidation_monitor_task = asyncio.create_task(self._monitor_liquidation())

        # Start market override cache refresh
        self._override_cache_task = asyncio.create_task(self._refresh_market_overrides())

        logger.info("Trading engine started")

    async def _resolve_intraday_position(
        self,
        position: "Position",
        user_id: str,
        close_price: Decimal,
        reason: str = "",
    ) -> None:
        """End-of-day resolution for a single intraday position (Issue #8).

        Client policy (2026-08-03):
          1B — carry forward ONLY if the user can afford the carry-forward
               margin; otherwise square off. Never silently convert without the
               margin (the old bug that let a position ride overnight and blow
               the account deep negative).
          2A — ``close_price`` should be the session's last/closing price so an
               overnight gap is not charged to the user.
        """
        instrument = get_instrument(f"{position.exchange}:{position.symbol}")
        if instrument is None:
            # Can't value it for a CF-margin check — safest is to square off.
            await self._close_position(position.id, user_id, close_price)
            return

        position_value = position.entry_price * position.quantity * instrument.multiplier
        cf_margin = (
            position_value * MARGIN_REQUIREMENTS[PositionType.CARRY_FORWARD]
        ).quantize(Decimal("0.01"))

        balance, used_margin = await asyncio.gather(
            self._get_user_balance(user_id),
            self._get_user_used_margin(user_id),
        )
        free_margin = balance - used_margin

        if can_carry_forward(free_margin, position.margin_used, cf_margin):
            # Afford CF margin → carry forward, blocking the higher CF margin.
            position.position_type = PositionType.CARRY_FORWARD
            position.margin_used = cf_margin
            position.updated_at = datetime.now(timezone.utc)
            await self._save_position(position)
            logger.info(
                f"Intraday→CF: {position.exchange}:{position.symbol} for {user_id} "
                f"({reason}); CF margin ₹{cf_margin} blocked"
            )
            try:
                await get_connection_manager().send_to_user(user_id, {
                    "type": "position_update",
                    "data": position.to_dict(),
                })
            except Exception as e:
                logger.error(f"Failed to notify CF conversion: {e}")
        else:
            # Cannot afford CF margin → square off at the (pre-gap) close price.
            logger.info(
                f"Intraday auto-close: {position.exchange}:{position.symbol} for {user_id} "
                f"({reason}) at ₹{close_price} — insufficient CF margin"
            )
            await self._close_position(position.id, user_id, close_price)

    async def _resolve_stale_intraday_positions(self):
        """On startup, resolve intraday positions left open from previous days.

        These missed their auto-square-off (e.g. the server was down at market
        close). Instead of silently converting them all to carry-forward (the
        old, dangerous behaviour), apply the EOD policy: carry forward only if
        the user can afford CF margin, otherwise square off at the last recorded
        (pre-gap) price so the overnight gap is not charged to the user.

        Runs AFTER positions are loaded into memory and BEFORE the price feed is
        registered, so ``position.current_price`` is the last pre-gap price.
        """
        try:
            ist = timezone(timedelta(hours=5, minutes=30))
            today = datetime.now(ist).date()
            resolved = 0
            for user_id in list(self._positions.keys()):
                for position in list(self._positions.get(user_id, {}).values()):
                    if position.position_type != PositionType.INTRADAY:
                        continue
                    created = position.created_at
                    try:
                        created_date = (
                            created.astimezone(ist).date()
                            if created.tzinfo else created.date()
                        )
                    except Exception:
                        continue
                    if created_date < today:
                        await self._resolve_intraday_position(
                            position, user_id, position.current_price,
                            reason="stale intraday (missed square-off)",
                        )
                        resolved += 1
            if resolved:
                logger.info(f"Resolved {resolved} stale intraday position(s) on startup")
        except Exception as e:
            logger.error(f"Error resolving stale intraday positions: {e}")

    def _add_to_symbol_index(self, position: Position):
        """Add a position to the symbol index for O(1) lookup."""
        symbol = f"{position.exchange}:{position.symbol}"
        if symbol not in self._positions_by_symbol:
            self._positions_by_symbol[symbol] = set()
        self._positions_by_symbol[symbol].add((position.user_id, position.id))

    def _remove_from_symbol_index(self, position: Position):
        """Remove a position from the symbol index."""
        symbol = f"{position.exchange}:{position.symbol}"
        if symbol in self._positions_by_symbol:
            self._positions_by_symbol[symbol].discard((position.user_id, position.id))
            if not self._positions_by_symbol[symbol]:
                del self._positions_by_symbol[symbol]

    # -------------------------------------------------------------------------
    # Trigger Order Memory Management
    # -------------------------------------------------------------------------

    def _register_trigger(self, trigger) -> None:
        """Register a trigger order in memory caches (from Pydantic model or DB doc)."""
        entry = TriggerOrderEntry(
            id=trigger.id if hasattr(trigger, 'id') else trigger["id"],
            user_id=trigger.user_id if hasattr(trigger, 'user_id') else trigger["user_id"],
            position_id=trigger.position_id if hasattr(trigger, 'position_id') else trigger["position_id"],
            oco_group_id=trigger.oco_group_id if hasattr(trigger, 'oco_group_id') else trigger.get("oco_group_id"),
            type=trigger.type if hasattr(trigger, 'type') else trigger["type"],
            trigger_price=Decimal(str(trigger.trigger_price if hasattr(trigger, 'trigger_price') else trigger["trigger_price"])),
            quantity=trigger.quantity if hasattr(trigger, 'quantity') else trigger["quantity"],
            status="ACTIVE",
            symbol=trigger.symbol if hasattr(trigger, 'symbol') else trigger["symbol"],
            exchange=trigger.exchange if hasattr(trigger, 'exchange') else trigger["exchange"],
            side=trigger.side if hasattr(trigger, 'side') else trigger["side"],
        )

        # Add to user index
        if entry.user_id not in self._triggers:
            self._triggers[entry.user_id] = {}
        self._triggers[entry.user_id][entry.id] = entry

        # Add to symbol index
        symbol_key = f"{entry.exchange}:{entry.symbol}"
        if symbol_key not in self._symbol_triggers:
            self._symbol_triggers[symbol_key] = []
        self._symbol_triggers[symbol_key].append(entry)

    def _remove_trigger_from_memory(self, trigger_id: str) -> None:
        """Remove a single trigger from all memory caches."""
        for user_id, triggers in self._triggers.items():
            if trigger_id in triggers:
                entry = triggers.pop(trigger_id)
                symbol_key = f"{entry.exchange}:{entry.symbol}"
                if symbol_key in self._symbol_triggers:
                    self._symbol_triggers[symbol_key] = [
                        t for t in self._symbol_triggers[symbol_key] if t.id != trigger_id
                    ]
                return

    def _remove_oco_group_from_memory(self, oco_group_id: str) -> None:
        """Remove all triggers in an OCO group from memory."""
        for user_id, triggers in list(self._triggers.items()):
            to_remove = [tid for tid, t in triggers.items() if t.oco_group_id == oco_group_id]
            for tid in to_remove:
                self._remove_trigger_from_memory(tid)

    def _remove_triggers_for_position(self, position_id: str) -> None:
        """Remove all triggers for a position from memory."""
        for user_id, triggers in list(self._triggers.items()):
            to_remove = [tid for tid, t in triggers.items() if t.position_id == position_id]
            for tid in to_remove:
                self._remove_trigger_from_memory(tid)

    def _update_trigger_in_memory(self, trigger_id: str, updates: dict) -> None:
        """Apply updates to a trigger in memory."""
        for user_id, triggers in self._triggers.items():
            if trigger_id in triggers:
                entry = triggers[trigger_id]
                if "trigger_price" in updates:
                    entry.trigger_price = Decimal(str(updates["trigger_price"]))
                if "quantity" in updates:
                    entry.quantity = updates["quantity"]
                return

    async def _load_all_positions(self):
        """
        Load all open positions from database into memory at startup.

        This is critical for SL/TP monitoring to work after server restart.
        Also builds the symbol index for O(1) position lookup.
        """
        try:
            db = get_database()
            position_docs = await db.positions.find({}).to_list(10000)

            market_data_manager = get_market_data_manager()
            loaded_count = 0

            for doc in position_docs:
                position = self._doc_to_position(doc)
                if position:
                    user_id = position.user_id

                    # Update current price from market data
                    symbol = f"{position.exchange}:{position.symbol}"
                    current_price = market_data_manager.get_latest_price(symbol)
                    if current_price:
                        position.current_price = Decimal(str(current_price))

                    async with self._lock:
                        if user_id not in self._positions:
                            self._positions[user_id] = {}
                        self._positions[user_id][position.id] = position
                        # Build symbol index for O(1) lookup
                        self._add_to_symbol_index(position)
                    loaded_count += 1

            logger.info(f"Loaded {loaded_count} open positions from database")
        except Exception as e:
            logger.error(f"Error loading positions from database: {e}")

    async def _load_active_triggers(self):
        """Load all ACTIVE trigger orders from database into memory at startup."""
        try:
            db = get_database()
            docs = await db.trigger_orders.find({"status": "ACTIVE"}).to_list(10000)

            for doc in docs:
                self._register_trigger(doc)

            total = sum(len(t) for t in self._triggers.values())
            logger.info(f"Loaded {total} active trigger orders from database")
        except Exception as e:
            logger.error(f"Error loading trigger orders: {e}")

    async def _load_pending_orders(self):
        """
        Load all pending LIMIT/STOP orders from database into memory at startup.

        This ensures pending orders continue to be monitored after server restart.
        """
        try:
            db = get_database()
            # Find all orders with status OPEN (pending LIMIT/STOP orders)
            pending_docs = await db.orders.find({
                "status": "OPEN"
            }).to_list(10000)

            loaded_count = 0
            for doc in pending_docs:
                order = self._doc_to_order(doc)
                if order:
                    user_id = order.user_id
                    async with self._lock:
                        if user_id not in self._pending_orders:
                            self._pending_orders[user_id] = {}
                        self._pending_orders[user_id][order.id] = order
                    loaded_count += 1

            logger.info(f"Loaded {loaded_count} pending orders from database")
        except Exception as e:
            logger.error(f"Error loading pending orders from database: {e}")

    def _doc_to_order(self, doc: Dict) -> Optional[Order]:
        """Convert database document to Order object."""
        try:
            user_id = doc.get("user_id") or doc.get("userId")
            order_type = doc.get("order_type") or doc.get("orderType")
            position_type = doc.get("position_type") or doc.get("positionType")
            stop_loss = doc.get("stop_loss") or doc.get("stopLoss")
            take_profit = doc.get("take_profit") or doc.get("takeProfit")
            executed_price = doc.get("executed_price") or doc.get("executedPrice")
            executed_quantity = doc.get("executed_quantity") or doc.get("executedQuantity") or 0
            position_id = doc.get("position_id") or doc.get("positionId")
            rejection_reason = doc.get("rejection_reason") or doc.get("rejectionReason")
            brokerage_amount = doc.get("brokerage_amount") or doc.get("brokerageAmount") or "0"
            brokerage_rate = doc.get("brokerage_rate") or doc.get("brokerageRate") or "0"
            created_at = doc.get("created_at") or doc.get("createdAt")
            executed_at = doc.get("executed_at") or doc.get("executedAt")

            return Order(
                id=doc["id"],
                user_id=user_id,
                symbol=doc["symbol"],
                exchange=doc["exchange"],
                order_type=OrderType(order_type),
                side=OrderSide(doc["side"]),
                quantity=doc["quantity"],
                price=Decimal(str(doc.get("price", 0))),
                status=OrderStatus(doc["status"]),
                position_type=PositionType(position_type),
                stop_loss=Decimal(str(stop_loss)) if stop_loss else None,
                take_profit=Decimal(str(take_profit)) if take_profit else None,
                executed_price=Decimal(str(executed_price)) if executed_price else None,
                executed_quantity=executed_quantity,
                position_id=position_id,
                rejection_reason=rejection_reason,
                client_order_id=doc.get("client_order_id") or doc.get("clientOrderId"),
                brokerage_amount=Decimal(str(brokerage_amount)),
                brokerage_rate=Decimal(str(brokerage_rate)),
                created_at=datetime.fromisoformat(created_at) if isinstance(created_at, str) else created_at,
                executed_at=datetime.fromisoformat(executed_at) if isinstance(executed_at, str) and executed_at else None,
            )
        except Exception as e:
            logger.error(f"Error converting document to Order: {e}")
            logger.error(f"Document: {doc}")
            return None

    async def stop(self):
        """Stop the trading engine."""
        if self._trigger_monitor_task:
            self._trigger_monitor_task.cancel()
        if self._intraday_monitor_task:
            self._intraday_monitor_task.cancel()
        if self._pending_orders_monitor_task:
            self._pending_orders_monitor_task.cancel()
        if self._liquidation_monitor_task:
            self._liquidation_monitor_task.cancel()
        if self._override_cache_task:
            self._override_cache_task.cancel()

        logger.info("Trading engine stopped")

    # -------------------------------------------------------------------------
    # Brokerage Calculation
    # -------------------------------------------------------------------------

    def _is_cache_valid(self, timestamp: datetime) -> bool:
        """Check if a cached value is still valid based on TTL."""
        now = datetime.now(timezone.utc)
        return (now - timestamp) < self._CACHE_TTL

    async def _get_cached_platform_brokerage(self) -> Decimal:
        """Get platform flat brokerage from cache or fetch from DB."""
        # Check cache first
        rate, timestamp = self._platform_brokerage_cache
        if rate is not None and self._is_cache_valid(timestamp):
            return rate

        # Cache miss - fetch from Supabase
        try:
            flat_setting = await asyncio.to_thread(
                lambda: supabase.table("platform_settings").select(
                    "setting_value"
                ).eq("setting_key", "flat_brokerage_amount").single().execute()
            )

            if flat_setting.data:
                rate = Decimal(flat_setting.data["setting_value"])
            else:
                rate = Decimal("50")  # Default ₹50

            # Cache the result
            self._platform_brokerage_cache = (rate, datetime.now(timezone.utc))
            return rate
        except Exception as e:
            logger.error(f"Error fetching platform brokerage: {e}")
            return Decimal("50")

    async def _calculate_brokerage(
        self,
        num_lots: Decimal,
        user_id: str,
        exchange: str = "",
        instrument_type: str = ""
    ) -> tuple[Decimal, Decimal]:
        """
        Calculate brokerage as a flat amount PER LOT × number of lots.

        MCX: ₹50 per lot (admin-configurable via platform_settings).
        NFO/equities: ₹1 per lot. (Client schedule, 2026-08 — the shared,
        single-source formula lives in app/core/brokerage.py so the charge
        here can never drift from the OrderForm's displayed estimate.)

        Args:
            num_lots: Number of lots for the order (order.quantity)
            user_id: User ID (reserved for future per-user overrides)
            exchange: Exchange code (MCX, NFO, NSE, etc.)
            instrument_type: Instrument type (FUT, CE, PE, etc.)

        Returns:
            Tuple of (brokerage_amount, per_lot_rate)
        """
        try:
            exchange_upper = exchange.upper() if exchange else ""

            if exchange_upper == "MCX":
                # MCX per-lot rate from platform settings (default ₹50)
                rate_per_lot = await self._get_cached_platform_brokerage()
            else:
                # NFO / equities: ₹1 per lot
                rate_per_lot = DEFAULT_NFO_PER_LOT

            brokerage = compute_brokerage(num_lots, rate_per_lot)
            logger.debug(
                f"{exchange_upper or 'NFO'} brokerage: ₹{brokerage} "
                f"({rate_per_lot}/lot × {num_lots} lots)"
            )
            return brokerage, rate_per_lot

        except Exception as e:
            logger.error(f"Error calculating brokerage: {e}")
            return Decimal("0"), Decimal("0")

    # -------------------------------------------------------------------------
    # Market Override Cache
    # -------------------------------------------------------------------------

    async def _refresh_market_overrides(self):
        """Background task to refresh market override cache from Supabase every 30 seconds."""
        while True:
            try:
                result = await asyncio.to_thread(
                    lambda: supabase.table("platform_settings").select(
                        "setting_key, setting_value"
                    ).like("setting_key", "market_%").execute()
                )

                if result.data:
                    self._market_overrides = {
                        row["setting_key"]: row["setting_value"]
                        for row in result.data
                    }
            except Exception as e:
                logger.error(f"Failed to refresh market overrides: {e}")

            await asyncio.sleep(30)

    def get_market_overrides(self) -> Dict[str, str]:
        """Return the current cached market overrides."""
        return self._market_overrides.copy()

    # -------------------------------------------------------------------------
    # Market Hours Validation
    # -------------------------------------------------------------------------

    def is_market_open(self, exchange: str) -> dict:
        """
        Check if the market is currently open for a given exchange.

        Check order:
        1. Master override (admin closed all markets)
        2. Per-exchange override (admin closed specific exchange)
        3. Weekend check
        4. Time-based check (normal trading hours)

        Returns:
            dict with keys: is_open (bool), reason (str), hours (dict), admin_closed (bool)
        """
        ist = timezone(timedelta(hours=5, minutes=30))
        now = datetime.now(ist)
        current_time = now.time()
        weekday = now.weekday()

        hours = EXCHANGE_TRADING_HOURS.get(exchange.upper())
        hours_info = None
        if hours:
            hours_info = {
                "open": hours["open"].strftime("%H:%M"),
                "close": hours["close"].strftime("%H:%M"),
            }

        # 1. Check master override
        master = self._market_overrides.get("market_master_override", "open")
        if master == "closed":
            reason = self._market_overrides.get("market_override_reason", "")
            reason_text = f" ({reason})" if reason else ""
            return {
                "is_open": False,
                "reason": f"All markets are currently closed by admin{reason_text}.",
                "hours": hours_info,
                "admin_closed": True,
            }

        # 2. Check per-exchange override
        exchange_key = f"market_override_{exchange.lower()}"
        if self._market_overrides.get(exchange_key) == "closed":
            return {
                "is_open": False,
                "reason": f"{exchange} market is currently closed by admin.",
                "hours": hours_info,
                "admin_closed": True,
            }

        if not hours:
            return {"is_open": True, "reason": "", "hours": None, "admin_closed": False}

        open_time = hours["open"]
        close_time = hours["close"]

        # 3. Weekend check
        if weekday >= 5:
            return {
                "is_open": False,
                "reason": f"{exchange} market is closed on weekends. Trading resumes Monday at {open_time.strftime('%I:%M %p')} IST.",
                "hours": hours_info,
                "admin_closed": False,
            }

        # 4. Time-based checks
        if current_time < open_time:
            return {
                "is_open": False,
                "reason": f"{exchange} market is not yet open. Trading starts at {open_time.strftime('%I:%M %p')} IST.",
                "hours": hours_info,
                "admin_closed": False,
            }

        if current_time > close_time:
            return {
                "is_open": False,
                "reason": f"{exchange} market has closed for the day. Trading hours: {open_time.strftime('%I:%M %p')} - {close_time.strftime('%I:%M %p')} IST.",
                "hours": hours_info,
                "admin_closed": False,
            }

        return {"is_open": True, "reason": "", "hours": hours_info, "admin_closed": False}

    async def auto_close_intraday_positions(self, exchange: str) -> int:
        """
        Auto-close all intraday positions for a given exchange.
        Called when admin marks an exchange as closed.

        Returns:
            Number of positions closed.
        """
        closed_count = 0
        market_data_manager = get_market_data_manager()
        connection_manager = get_connection_manager()

        for user_id, positions in list(self._positions.items()):
            for position in list(positions.values()):
                if position.position_type != PositionType.INTRADAY:
                    continue
                if position.exchange.upper() != exchange.upper():
                    continue

                # Get last known price
                symbol_key = f"{position.exchange}:{position.symbol}"
                current_price = market_data_manager.get_latest_price(symbol_key)
                if current_price is None:
                    current_price = float(position.current_price or position.entry_price)

                try:
                    await self._close_position(
                        position.id, user_id, Decimal(str(current_price))
                    )
                    closed_count += 1
                    logger.info(
                        f"Admin market close: auto-closed intraday {position.id} "
                        f"({position.exchange}:{position.symbol}) for user {user_id}"
                    )
                except Exception as e:
                    logger.error(f"Failed to auto-close position {position.id}: {e}")

        if closed_count > 0:
            await connection_manager.broadcast_all({
                "type": "market_override",
                "exchange": exchange.upper(),
                "status": "closed",
                "message": f"{exchange} market closed by admin. {closed_count} intraday position(s) auto-closed.",
            })

        return closed_count

    # -------------------------------------------------------------------------
    # Order Placement
    # -------------------------------------------------------------------------

    async def place_order(
        self,
        user_id: str,
        symbol: str,
        order_type: OrderType,
        side: OrderSide,
        quantity: int,
        price: Decimal = Decimal("0"),
        position_type: PositionType = PositionType.INTRADAY,
        stop_loss: Optional[Decimal] = None,
        take_profit: Optional[Decimal] = None,
        client_order_id: Optional[str] = None
    ) -> Order:
        """
        Place a new trading order.
        
        For MARKET orders: Executes immediately at current market price.
        For LIMIT orders: Waits for price to reach the specified level.
        For STOP orders: Triggers when price reaches stop level.
        
        Args:
            user_id: The user placing the order
            symbol: Trading symbol (e.g., "GOLD" or "MCX:GOLD")
            order_type: Type of order
            side: BUY or SELL
            quantity: Number of lots
            price: Limit/stop price (not used for MARKET orders)
            position_type: INTRADAY or CARRY_FORWARD
            stop_loss: Optional stop-loss price
            take_profit: Optional take-profit price
            
        Returns:
            The created order
            
        Raises:
            ValueError: If validation fails
        """
        # Normalize symbol - detect exchange from instrument lookup
        if ":" not in symbol:
            # Try to find the instrument and get its exchange
            instrument = get_instrument(symbol)
            if instrument:
                exchange = instrument.exchange
                symbol_name = symbol.upper()
                symbol = f"{exchange}:{symbol_name}"
            else:
                # Fallback to MCX for backward compatibility
                symbol = f"MCX:{symbol}"
                exchange = "MCX"
                symbol_name = symbol.split(":")[1]
        else:
            parts = symbol.split(":")
            exchange = parts[0]
            symbol_name = parts[1]
        
        # Validate market hours
        market_status = self.is_market_open(exchange)
        if not market_status["is_open"]:
            raise ValueError(market_status["reason"])

        # Validate instrument
        instrument = get_instrument(symbol)
        if not instrument:
            raise ValueError(f"Unknown instrument: {symbol}")

        # Validate quantity
        if quantity < instrument.lot_size:
            raise ValueError(f"Minimum quantity is {instrument.lot_size} lot(s)")
        
        # Get current market price
        market_data_manager = get_market_data_manager()
        current_price = market_data_manager.get_latest_price(symbol)
        
        if current_price is None:
            # Fallback to stored price or raise error
            raise ValueError("Market data not available. Please try again.")
        
        current_price = Decimal(str(current_price))
        
        # Calculate required margin
        execution_price = price if order_type != OrderType.MARKET else current_price
        margin_rate = MARGIN_REQUIREMENTS[position_type]
        position_value = execution_price * quantity * instrument.multiplier
        required_margin = position_value * margin_rate
        
        # Check user's available balance (points) — fetch in parallel
        user_balance, used_margin = await asyncio.gather(
            self._get_user_balance(user_id),
            self._get_user_used_margin(user_id)
        )
        available_margin = user_balance - used_margin

        # Block new orders when the account is already at/below the liquidation
        # margin level — otherwise the order opens and is instantly liquidated
        # on the next monitor cycle ("place trade → instantly squares off",
        # Issue #10). Equity-based, so it catches deep unrealized losses that the
        # balance-only margin check below would miss.
        existing_positions = await self.get_user_positions(user_id)
        unrealized_pnl = sum((p.pnl for p in existing_positions), Decimal("0"))
        if account_blocked_for_new_orders(user_balance, used_margin, unrealized_pnl, LIQUIDATION_LEVEL):
            raise ValueError(
                "Your account is under margin liquidation. Close or settle your "
                "existing positions before placing new orders."
            )

        # Create the order
        order = Order(
            id=str(uuid.uuid4()),
            user_id=user_id,
            symbol=symbol_name,
            exchange=exchange,
            order_type=order_type,
            side=side,
            quantity=quantity,
            price=price if order_type != OrderType.MARKET else Decimal("0"),
            status=OrderStatus.PENDING,
            position_type=position_type,
            stop_loss=stop_loss,
            take_profit=take_profit,
            client_order_id=client_order_id,
        )

        # Check margin
        if available_margin < required_margin:
            order.status = OrderStatus.REJECTED
            order.rejection_reason = f"Insufficient margin. Required: {required_margin:.2f}, Available: {available_margin:.2f}"
            await self._save_order(order)
            return order
        
        # Execute market orders immediately
        if order_type == OrderType.MARKET:
            order = await self._execute_order(order, current_price, skip_margin_check=True, user_balance=user_balance)
        else:
            # Store as pending order for limit/stop orders
            order.status = OrderStatus.OPEN
            async with self._lock:
                if user_id not in self._pending_orders:
                    self._pending_orders[user_id] = {}
                self._pending_orders[user_id][order.id] = order
        
        # Save order to database
        await self._save_order(order)
        
        # Send WebSocket notification
        connection_manager = get_connection_manager()
        await connection_manager.send_to_user(user_id, {
            "type": "order_update",
            "data": order.to_dict()
        })
        
        return order
    
    async def _execute_order(self, order: Order, execution_price: Decimal, skip_margin_check: bool = False, user_balance: Optional[Decimal] = None) -> Order:
        """Execute an order at the given price."""
        instrument = get_instrument(f"{order.exchange}:{order.symbol}")
        if not instrument:
            order.status = OrderStatus.REJECTED
            order.rejection_reason = "Instrument not found"
            return order
        
        # Calculate margin
        margin_rate = MARGIN_REQUIREMENTS[order.position_type]
        position_value = execution_price * order.quantity * instrument.multiplier
        margin_required = position_value * margin_rate
        
        if not skip_margin_check:
            # Check margin (needed for deferred limit/stop orders)
            user_balance, used_margin = await asyncio.gather(
                self._get_user_balance(order.user_id),
                self._get_user_used_margin(order.user_id)
            )
            available_margin = user_balance - used_margin

            if available_margin < margin_required:
                order.status = OrderStatus.REJECTED
                order.rejection_reason = "Insufficient margin at execution"
                return order
        
        # Check for existing position in the same symbol
        existing_position = await self._get_user_position_for_symbol(
            order.user_id, 
            f"{order.exchange}:{order.symbol}"
        )
        
        if existing_position:
            # Handle position modification (add to position or close)
            order = await self._handle_existing_position(order, existing_position, execution_price)
        else:
            # Create new position
            position = Position(
                id=str(uuid.uuid4()),
                user_id=order.user_id,
                symbol=order.symbol,
                exchange=order.exchange,
                side=PositionSide.LONG if order.side == OrderSide.BUY else PositionSide.SHORT,
                quantity=order.quantity,
                entry_price=execution_price,
                current_price=execution_price,
                position_type=order.position_type,
                margin_used=margin_required,
            )

            # Store position
            async with self._lock:
                if order.user_id not in self._positions:
                    self._positions[order.user_id] = {}
                self._positions[order.user_id][position.id] = position
                # Add to symbol index for O(1) lookup
                self._add_to_symbol_index(position)

            # Save to database
            await self._save_position(position)

            # Auto-create trigger orders from order-level SL/TP
            if order.stop_loss or order.take_profit:
                await self._auto_create_triggers_from_order(order, position)

            order.position_id = position.id

        # Calculate and deduct brokerage (flat per-lot × number of lots)
        brokerage, brokerage_rate = await self._calculate_brokerage(
            order.quantity,
            order.user_id,
            exchange=order.exchange,
            instrument_type=""  # TODO: Add instrument_type to InstrumentSpec for options detection
        )

        # Store brokerage in order
        order.brokerage_amount = brokerage
        order.brokerage_rate = brokerage_rate

        # Deduct brokerage through the single audited funnel (journals atomically).
        try:
            if brokerage and brokerage > 0:
                await apply_ledger_entry(
                    user_id=order.user_id,
                    txn_type="brokerage",
                    amount=brokerage,                # magnitude; helper makes it negative
                    description=f"Brokerage for order {order.id} ({order.symbol})",
                    created_by=order.user_id,
                    reference_id=order.id,
                )
                logger.info(f"Brokerage {brokerage} journaled for user {order.user_id}")
        except Exception as e:
            logger.error(f"Failed to deduct brokerage: {e}")
            # Don't fail the order if brokerage deduction fails, just log it

        # Update order status
        order.status = OrderStatus.EXECUTED
        order.executed_price = execution_price
        order.executed_quantity = order.quantity
        order.executed_at = datetime.now(timezone.utc)

        # Remove from pending orders if it was there
        async with self._lock:
            if order.user_id in self._pending_orders:
                self._pending_orders[order.user_id].pop(order.id, None)

        return order
    
    async def _handle_existing_position(
        self, 
        order: Order, 
        position: Position, 
        execution_price: Decimal
    ) -> Order:
        """Handle order when there's an existing position."""
        instrument = get_instrument(f"{order.exchange}:{order.symbol}")
        
        # Check if it's same direction (add to position) or opposite (reduce/close)
        order_is_long = order.side == OrderSide.BUY
        position_is_long = position.side == PositionSide.LONG
        
        if order_is_long == position_is_long:
            # Same direction - add to position (averaging)
            total_quantity = position.quantity + order.quantity
            total_value = (position.entry_price * position.quantity) + (execution_price * order.quantity)
            new_avg_price = total_value / total_quantity
            
            # Calculate additional margin needed
            margin_rate = MARGIN_REQUIREMENTS[order.position_type]
            additional_margin = execution_price * order.quantity * instrument.multiplier * margin_rate
            
            position.quantity = total_quantity
            position.entry_price = new_avg_price
            position.margin_used += additional_margin
            position.updated_at = datetime.now(timezone.utc)
            
            await self._save_position(position)
            order.position_id = position.id
            
        else:
            # Opposite direction - reduce or close position
            if order.quantity >= position.quantity:
                # Close position completely
                pnl = await self._close_position(
                    position.id, 
                    order.user_id, 
                    execution_price
                )
                order.position_id = position.id
                
                # If order quantity is more, open a new position for remaining
                remaining = order.quantity - position.quantity
                if remaining > 0:
                    new_position = Position(
                        id=str(uuid.uuid4()),
                        user_id=order.user_id,
                        symbol=order.symbol,
                        exchange=order.exchange,
                        side=PositionSide.LONG if order.side == OrderSide.BUY else PositionSide.SHORT,
                        quantity=remaining,
                        entry_price=execution_price,
                        current_price=execution_price,
                        position_type=order.position_type,
                        margin_used=execution_price * remaining * instrument.multiplier * MARGIN_REQUIREMENTS[order.position_type],
                    )

                    async with self._lock:
                        if order.user_id not in self._positions:
                            self._positions[order.user_id] = {}
                        self._positions[order.user_id][new_position.id] = new_position
                        # Add to symbol index for O(1) lookup
                        self._add_to_symbol_index(new_position)

                    await self._save_position(new_position)

                    # Auto-create trigger orders from order-level SL/TP for the new position
                    if order.stop_loss or order.take_profit:
                        await self._auto_create_triggers_from_order(order, new_position)
            else:
                # Partial close - reduce position quantity
                pnl = self._calculate_pnl(
                    position.side,
                    position.entry_price,
                    execution_price,
                    order.quantity,
                    instrument.multiplier
                )
                
                # Credit/debit P&L to user's balance
                await self._adjust_user_balance(order.user_id, pnl, f"Partial close: {order.symbol}")
                
                # Reduce position
                released_margin = (order.quantity / position.quantity) * position.margin_used
                position.quantity -= order.quantity
                position.margin_used -= released_margin
                position.updated_at = datetime.now(timezone.utc)
                
                await self._save_position(position)
                order.position_id = position.id
        
        return order
    
    # -------------------------------------------------------------------------
    # Position Management
    # -------------------------------------------------------------------------
    
    async def close_position(
        self,
        position_id: str,
        user_id: str,
        closing_price: Optional[Decimal] = None,
        quantity: Optional[int] = None
    ) -> Dict[str, Any]:
        """
        Close a position fully or partially.

        Args:
            position_id: ID of the position to close
            user_id: ID of the user (for verification)
            closing_price: Optional specific price to close at
            quantity: Optional number of units to close. If None, closes entire position.

        Returns:
            Dict with pnl, closed_at, etc.
        """
        position = await self._get_position(position_id, user_id)
        if not position:
            raise ValueError("Position not found")

        # Validate quantity
        if quantity is not None:
            if quantity <= 0:
                raise ValueError("Quantity must be greater than 0")
            if quantity > position.quantity:
                raise ValueError(f"Cannot close {quantity} units. Position only has {position.quantity}")

        # Get closing price
        if closing_price is None:
            market_data_manager = get_market_data_manager()
            price = market_data_manager.get_latest_price(f"{position.exchange}:{position.symbol}")
            if price is None:
                raise ValueError("Market price not available")
            closing_price = Decimal(str(price))

        pnl = await self._close_position(position_id, user_id, closing_price, quantity)

        return {
            "positionId": position_id,
            "pnl": float(pnl),
            "closingPrice": float(closing_price),
            "closedAt": datetime.now(timezone.utc).isoformat()
        }
    
    async def _close_position(
        self,
        position_id: str,
        user_id: str,
        closing_price: Decimal,
        quantity: Optional[int] = None
    ) -> Decimal:
        """Internal method to close a position fully or partially.

        Args:
            position_id: ID of the position to close
            user_id: ID of the user
            closing_price: Price to close at
            quantity: Units to close. None means close entire position.
        """
        position = await self._get_position(position_id, user_id)
        if not position:
            return Decimal("0")

        instrument = get_instrument(f"{position.exchange}:{position.symbol}")
        if not instrument:
            return Decimal("0")

        # Determine closing quantity
        closing_qty = quantity if quantity is not None else position.quantity
        is_partial = closing_qty < position.quantity

        # Calculate P&L on the closing quantity only
        pnl = self._calculate_pnl(
            position.side,
            position.entry_price,
            closing_price,
            closing_qty,
            instrument.multiplier
        )

        # Credit/debit P&L to user's balance
        await self._adjust_user_balance(user_id, pnl, f"Close position: {position.symbol} (qty: {closing_qty})")

        # Save to order history (with the closed quantity)
        await self._save_position_to_history(position, closing_price, pnl, closing_qty)

        db = get_database()
        connection_manager = get_connection_manager()

        if is_partial:
            # --- Partial close: reduce position in place ---
            remaining_qty = position.quantity - closing_qty

            # Release proportional margin
            released_margin = position.margin_used * Decimal(str(closing_qty)) / Decimal(str(position.quantity))
            new_margin = position.margin_used - released_margin

            # Update in-memory position
            async with self._lock:
                if user_id in self._positions and position_id in self._positions[user_id]:
                    pos = self._positions[user_id][position_id]
                    pos.quantity = remaining_qty
                    pos.margin_used = new_margin
                    pos.updated_at = datetime.now(timezone.utc)

            # Update in database
            await db.positions.update_one(
                {"id": position_id},
                {"$set": {
                    "quantity": remaining_qty,
                    "marginUsed": float(new_margin),
                    "margin_used": float(new_margin),
                    "updated_at": datetime.now(timezone.utc).isoformat(),
                    "updatedAt": datetime.now(timezone.utc).isoformat(),
                }}
            )

            # Trim triggers if remaining qty can no longer support them
            await self._trim_excess_triggers(position_id, user_id, remaining_qty)

            # Notify frontend that position was partially closed (position still exists)
            await connection_manager.send_to_user(user_id, {
                "type": "position_updated",
                "data": {
                    "positionId": position_id,
                    "symbol": f"{position.exchange}:{position.symbol}",
                    "closedQuantity": closing_qty,
                    "remainingQuantity": remaining_qty,
                    "pnl": float(pnl),
                    "closingPrice": float(closing_price),
                    "partial": True,
                }
            })

            logger.info(f"Position {position_id} partially closed. Closed: {closing_qty}, Remaining: {remaining_qty}, P&L: {pnl}")

        else:
            # --- Full close: remove position entirely (original behavior) ---

            # Remove from in-memory cache
            async with self._lock:
                if user_id in self._positions:
                    self._positions[user_id].pop(position_id, None)
                self._remove_from_symbol_index(position)

            # Delete from database
            await db.positions.delete_one({"id": position_id})

            # Cancel all remaining triggers for this position
            await self._cancel_all_triggers_for_position(position_id, "POSITION_CLOSED")

            # Notify frontend
            await connection_manager.send_to_user(user_id, {
                "type": "position_closed",
                "data": {
                    "positionId": position_id,
                    "symbol": f"{position.exchange}:{position.symbol}",
                    "pnl": float(pnl),
                    "closingPrice": float(closing_price),
                }
            })

            logger.info(f"Position {position_id} closed. P&L: {pnl}")

        return pnl
    
    async def close_all_positions(
        self, 
        user_id: str, 
        filter_type: Optional[str] = None
    ) -> Dict[str, Any]:
        """
        Close all positions for a user.
        
        Args:
            user_id: User ID
            filter_type: Optional filter - "profit", "loss", or None for all
            
        Returns:
            Summary of closed positions
        """
        positions = await self.get_user_positions(user_id)
        
        closed_count = 0
        total_pnl = Decimal("0")
        
        for position in positions:
            # Apply filter
            if filter_type == "profit" and position.pnl <= 0:
                continue
            if filter_type == "loss" and position.pnl >= 0:
                continue
            
            try:
                pnl = await self._close_position(position.id, user_id, position.current_price)
                total_pnl += pnl
                closed_count += 1
            except Exception as e:
                logger.error(f"Failed to close position {position.id}: {e}")
        
        return {
            "closedCount": closed_count,
            "totalPnl": float(total_pnl)
        }
    
    async def get_user_positions(self, user_id: str) -> List[Position]:
        """Get all open positions for a user."""
        # First check in-memory cache
        if user_id in self._positions:
            positions = list(self._positions[user_id].values())
        else:
            # Load from database
            db = get_database()
            # Query with both field names to support legacy data (userId vs user_id)
            position_docs = await db.positions.find({
                "$or": [
                    {"user_id": user_id},
                    {"userId": user_id}
                ]
            }).to_list(1000)
            positions = []
            for doc in position_docs:
                position = self._doc_to_position(doc)
                if position:
                    positions.append(position)

            # Cache them
            async with self._lock:
                self._positions[user_id] = {p.id: p for p in positions}
        
        # Update current prices
        market_data_manager = get_market_data_manager()
        for position in positions:
            symbol = f"{position.exchange}:{position.symbol}"
            current_price = market_data_manager.get_latest_price(symbol)
            if current_price:
                position.current_price = Decimal(str(current_price))
        
        return positions
    
    async def get_positions_summary(self, user_id: str) -> Dict[str, Any]:
        """Get summary of all positions for a user."""
        positions = await self.get_user_positions(user_id)
        
        total_pnl = sum(p.pnl for p in positions)
        total_margin = sum(p.margin_used for p in positions)
        
        return {
            "totalPositions": len(positions),
            "totalPnl": float(total_pnl),
            "totalMarginUsed": float(total_margin),
            "positions": [p.to_dict() for p in positions]
        }
    
    # -------------------------------------------------------------------------
    # Price Update Handler
    # -------------------------------------------------------------------------
    
    def _on_price_update(self, tick: MarketTick):
        """Handle price updates from market data."""
        # tick.symbol is already set to the full format (e.g., "MCX:GOLD") by on_tick_received
        # The positions index uses this format, not the token ID
        symbol = tick.symbol
        current_price = Decimal(str(tick.ltp))

        # Update all positions with this symbol
        asyncio.create_task(self._update_positions_for_symbol(symbol, current_price))
    
    async def _update_positions_for_symbol(self, symbol: str, current_price: Decimal):
        """Update all positions for a symbol with new price using O(1) index lookup."""
        connection_manager = get_connection_manager()

        # O(1) lookup using symbol index instead of iterating all users/positions
        position_refs = self._positions_by_symbol.get(symbol, set())

        for user_id, position_id in list(position_refs):
            # Get the actual position object
            positions = self._positions.get(user_id)
            if not positions:
                continue
            position = positions.get(position_id)
            if not position:
                continue

            position.current_price = current_price
            position.updated_at = datetime.now(timezone.utc)

            # Send P&L update to user on every price change for real-time display
            await connection_manager.send_to_user(user_id, {
                "type": "position_update",
                "data": position.to_dict()
            })

        # Check trigger orders for this symbol ONCE after all positions are updated
        await self._check_triggers_for_symbol(symbol)

    async def _check_triggers_for_symbol(self, symbol_key: str):
        """Check all active trigger orders for a symbol against current price."""
        triggers = self._symbol_triggers.get(symbol_key, [])
        if not triggers:
            return

        for entry in list(triggers):  # list() copy since we may modify during iteration
            if entry.status != "ACTIVE":
                continue

            # Get current price from the position
            position = self._positions.get(entry.user_id, {}).get(entry.position_id)
            if not position:
                continue

            current_price = position.current_price
            triggered = False

            if entry.type == "STOP_LOSS":
                if entry.side == "LONG" and current_price <= entry.trigger_price:
                    triggered = True
                elif entry.side == "SHORT" and current_price >= entry.trigger_price:
                    triggered = True
            elif entry.type == "TAKE_PROFIT":
                if entry.side == "LONG" and current_price >= entry.trigger_price:
                    triggered = True
                elif entry.side == "SHORT" and current_price <= entry.trigger_price:
                    triggered = True

            if triggered:
                # Mark as TRIGGERED in memory immediately to prevent double-fire
                entry.status = "TRIGGERED"
                await self._execute_trigger(entry, float(current_price))
    
    # -------------------------------------------------------------------------
    # Trigger Execution & Cleanup
    # -------------------------------------------------------------------------

    async def _execute_trigger(self, entry: TriggerOrderEntry, execution_price: float):
        """Execute a fired trigger: close position qty, cancel OCO, update DB."""
        logger.info(
            f"Trigger {entry.type} fired for {entry.exchange}:{entry.symbol} "
            f"qty={entry.quantity} @ {execution_price}"
        )

        db = get_database()
        connection_manager = get_connection_manager()
        now = datetime.now(timezone.utc).isoformat()

        try:
            # 1. Close the position (partial or full)
            pnl = await self._close_position(
                entry.position_id,
                entry.user_id,
                Decimal(str(execution_price)),
                quantity=entry.quantity,
            )

            # 2. Update trigger in DB
            await db.trigger_orders.update_one(
                {"id": entry.id},
                {"$set": {
                    "status": "TRIGGERED",
                    "execution_price": execution_price,
                    "triggered_at": now,
                    "updated_at": now,
                }},
            )

            # 3. Remove from memory
            self._remove_trigger_from_memory(entry.id)

            # 4. Cancel OCO counterparts
            if entry.oco_group_id:
                await db.trigger_orders.update_many(
                    {"oco_group_id": entry.oco_group_id, "status": "ACTIVE"},
                    {"$set": {
                        "status": "CANCELLED",
                        "cancel_reason": "OCO_COUNTERPART_TRIGGERED",
                        "cancelled_at": now,
                        "updated_at": now,
                    }},
                )
                self._remove_oco_group_from_memory(entry.oco_group_id)

            # 5. Check if remaining position qty still supports remaining triggers
            position = self._positions.get(entry.user_id, {}).get(entry.position_id)
            if position:
                await self._trim_excess_triggers(entry.position_id, entry.user_id, position.quantity)
            else:
                # Position fully closed — cancel all remaining triggers
                await self._cancel_all_triggers_for_position(entry.position_id, "POSITION_CLOSED")

            # 6. Send WebSocket notification
            await connection_manager.send_to_user(entry.user_id, {
                "type": "trigger_fired",
                "data": {
                    "triggerId": entry.id,
                    "positionId": entry.position_id,
                    "symbol": f"{entry.exchange}:{entry.symbol}",
                    "triggerType": entry.type,
                    "triggerPrice": float(entry.trigger_price),
                    "executionPrice": execution_price,
                    "quantity": entry.quantity,
                    "pnl": float(pnl),
                    "ocoGroupId": entry.oco_group_id,
                },
            })

        except Exception as e:
            logger.error(f"Failed to execute trigger {entry.id}: {e}")
            # Mark as FAILED
            await db.trigger_orders.update_one(
                {"id": entry.id},
                {"$set": {"status": "FAILED", "updated_at": now}},
            )
            self._remove_trigger_from_memory(entry.id)

    async def _trim_excess_triggers(self, position_id: str, user_id: str, remaining_qty: int):
        """Cancel newest triggers if total active qty exceeds remaining position qty."""
        db = get_database()
        now = datetime.now(timezone.utc).isoformat()

        active_docs = await db.trigger_orders.find(
            {"position_id": position_id, "status": "ACTIVE"}
        ).sort("created_at", -1).to_list(100)

        total_qty = sum(d["quantity"] for d in active_docs)

        for doc in active_docs:
            if total_qty <= remaining_qty:
                break
            # Cancel this trigger (newest first)
            await db.trigger_orders.update_one(
                {"id": doc["id"]},
                {"$set": {
                    "status": "CANCELLED",
                    "cancel_reason": "INSUFFICIENT_QUANTITY",
                    "cancelled_at": now,
                    "updated_at": now,
                }},
            )
            self._remove_trigger_from_memory(doc["id"])
            total_qty -= doc["quantity"]

            # Notify
            connection_manager = get_connection_manager()
            await connection_manager.send_to_user(user_id, {
                "type": "trigger_cancelled",
                "data": {
                    "triggerId": doc["id"],
                    "reason": "INSUFFICIENT_QUANTITY",
                    "positionId": position_id,
                },
            })

    async def _cancel_all_triggers_for_position(self, position_id: str, reason: str):
        """Cancel all ACTIVE triggers for a position in DB and memory."""
        db = get_database()
        now = datetime.now(timezone.utc).isoformat()

        await db.trigger_orders.update_many(
            {"position_id": position_id, "status": "ACTIVE"},
            {"$set": {
                "status": "CANCELLED",
                "cancel_reason": reason,
                "cancelled_at": now,
                "updated_at": now,
            }},
        )
        self._remove_triggers_for_position(position_id)

    async def _auto_create_triggers_from_order(self, order: Order, position: Position):
        """Create trigger orders from SL/TP set at order time."""
        from app.models.triggers import TriggerOrder as TriggerOrderModel

        db = get_database()
        now = datetime.now(timezone.utc).isoformat()
        side = position.side.value
        oco_group_id = str(uuid.uuid4()) if (order.stop_loss and order.take_profit) else None

        triggers = []
        if order.stop_loss:
            t = TriggerOrderModel(
                user_id=order.user_id,
                position_id=position.id,
                oco_group_id=oco_group_id,
                type="STOP_LOSS",
                trigger_price=float(order.stop_loss),
                quantity=order.quantity,
                symbol=position.symbol,
                exchange=position.exchange,
                side=side,
                created_at=now,
                updated_at=now,
            )
            triggers.append(t)

        if order.take_profit:
            t = TriggerOrderModel(
                user_id=order.user_id,
                position_id=position.id,
                oco_group_id=oco_group_id,
                type="TAKE_PROFIT",
                trigger_price=float(order.take_profit),
                quantity=order.quantity,
                symbol=position.symbol,
                exchange=position.exchange,
                side=side,
                created_at=now,
                updated_at=now,
            )
            triggers.append(t)

        for t in triggers:
            await db.trigger_orders.insert_one(t.model_dump())
            self._register_trigger(t)

        logger.info(f"Auto-created {len(triggers)} trigger(s) for position {position.id}")

    # -------------------------------------------------------------------------
    # Trigger Monitoring (background safety net)
    # -------------------------------------------------------------------------

    async def _monitor_triggers(self):
        """Background task to check all active triggers (safety net for missed ticks)."""
        logger.info("Trigger monitor started")

        while True:
            try:
                await asyncio.sleep(10)

                for user_id, triggers in list(self._triggers.items()):
                    for entry in list(triggers.values()):
                        if entry.status != "ACTIVE":
                            continue

                        position = self._positions.get(user_id, {}).get(entry.position_id)
                        if not position:
                            continue

                        current_price = position.current_price
                        triggered = False

                        if entry.type == "STOP_LOSS":
                            if entry.side == "LONG" and current_price <= entry.trigger_price:
                                triggered = True
                            elif entry.side == "SHORT" and current_price >= entry.trigger_price:
                                triggered = True
                        elif entry.type == "TAKE_PROFIT":
                            if entry.side == "LONG" and current_price >= entry.trigger_price:
                                triggered = True
                            elif entry.side == "SHORT" and current_price <= entry.trigger_price:
                                triggered = True

                        if triggered:
                            entry.status = "TRIGGERED"
                            await self._execute_trigger(entry, float(current_price))

            except asyncio.CancelledError:
                break
            except Exception as e:
                logger.error(f"Error in trigger monitor: {e}")
                await asyncio.sleep(5)

    async def _monitor_intraday_positions(self):
        """
        Background task to auto-close intraday positions before market close.

        Respects exchange-specific trading hours:
        - MCX: Auto-close at 11:25 PM IST
        - NSE/NFO: Auto-close at 3:25 PM IST
        - CDS: Auto-close at 4:55 PM IST
        """
        while True:
            try:
                await asyncio.sleep(60)  # Check every minute

                # Get current IST time
                ist = timezone(timedelta(hours=5, minutes=30))
                now = datetime.now(ist).time()

                for user_id, positions in list(self._positions.items()):
                    for position in list(positions.values()):
                        if position.position_type != PositionType.INTRADAY:
                            continue

                        # Get exchange-specific trading hours
                        exchange = position.exchange
                        trading_hours = EXCHANGE_TRADING_HOURS.get(exchange)

                        if not trading_hours:
                            # Fallback to MCX hours for unknown exchanges
                            trading_hours = EXCHANGE_TRADING_HOURS["MCX"]

                        cutoff = trading_hours["intraday_cutoff"]
                        close = trading_hours["close"]

                        # Check if it's near intraday cutoff for this exchange
                        if now >= cutoff and now < close:
                            logger.info(
                                f"Intraday cutoff reached for {position.id} "
                                f"({position.exchange}:{position.symbol}) - resolving"
                            )
                            try:
                                # Client policy 1B: carry forward if the user can
                                # afford CF margin, else square off. Close at the
                                # current (near-close) price.
                                await self._resolve_intraday_position(
                                    position,
                                    user_id,
                                    position.current_price,
                                    reason="EOD cutoff",
                                )
                            except Exception as e:
                                logger.error(f"Failed to resolve intraday position at cutoff: {e}")

            except asyncio.CancelledError:
                break
            except Exception as e:
                logger.error(f"Error in intraday monitor: {e}")
                await asyncio.sleep(60)

    # -------------------------------------------------------------------------
    # Pending Orders Monitoring (LIMIT/STOP)
    # -------------------------------------------------------------------------

    async def _monitor_pending_orders(self):
        """
        Background task to monitor and execute pending LIMIT/STOP orders.

        Trigger conditions:
        - LIMIT BUY: Execute when current_price <= order.price
        - LIMIT SELL: Execute when current_price >= order.price
        - STOP BUY: Execute when current_price >= order.price (breakout entry)
        - STOP SELL: Execute when current_price <= order.price (breakdown entry)
        """
        while True:
            try:
                await asyncio.sleep(1)  # Check every second

                market_data_manager = get_market_data_manager()

                for user_id, orders in list(self._pending_orders.items()):
                    for order in list(orders.values()):
                        if order.status != OrderStatus.OPEN:
                            continue

                        # Get current market price
                        symbol = f"{order.exchange}:{order.symbol}"
                        current_price = market_data_manager.get_latest_price(symbol)

                        if current_price is None:
                            continue

                        current_price = Decimal(str(current_price))
                        should_execute = False

                        # Check trigger conditions based on order type
                        if order.order_type == OrderType.LIMIT:
                            if order.side == OrderSide.BUY:
                                # LIMIT BUY: Execute when price falls to or below limit price
                                if current_price <= order.price:
                                    should_execute = True
                                    logger.info(
                                        f"LIMIT BUY triggered for {symbol}: "
                                        f"current={current_price} <= limit={order.price}"
                                    )
                            else:  # SELL
                                # LIMIT SELL: Execute when price rises to or above limit price
                                if current_price >= order.price:
                                    should_execute = True
                                    logger.info(
                                        f"LIMIT SELL triggered for {symbol}: "
                                        f"current={current_price} >= limit={order.price}"
                                    )

                        elif order.order_type == OrderType.STOP:
                            if order.side == OrderSide.BUY:
                                # STOP BUY: Execute when price rises to or above stop price
                                if current_price >= order.price:
                                    should_execute = True
                                    logger.info(
                                        f"STOP BUY triggered for {symbol}: "
                                        f"current={current_price} >= stop={order.price}"
                                    )
                            else:  # SELL
                                # STOP SELL: Execute when price falls to or below stop price
                                if current_price <= order.price:
                                    should_execute = True
                                    logger.info(
                                        f"STOP SELL triggered for {symbol}: "
                                        f"current={current_price} <= stop={order.price}"
                                    )

                        if should_execute:
                            try:
                                # Execute the order at current market price
                                executed_order = await self._execute_order(order, current_price)

                                # Update order in database
                                await self._save_order(executed_order)

                                # Send WebSocket notification
                                connection_manager = get_connection_manager()
                                await connection_manager.send_to_user(user_id, {
                                    "type": "order_executed",
                                    "data": executed_order.to_dict()
                                })

                                logger.info(
                                    f"Pending order {order.id} executed: "
                                    f"{order.order_type.value} {order.side.value} {order.quantity} "
                                    f"{order.symbol} @ {current_price}"
                                )

                            except Exception as e:
                                logger.error(f"Failed to execute pending order {order.id}: {e}")
                                # Mark order as rejected if execution fails
                                order.status = OrderStatus.REJECTED
                                order.rejection_reason = str(e)
                                await self._save_order(order)
                                # Remove from pending orders
                                async with self._lock:
                                    if user_id in self._pending_orders:
                                        self._pending_orders[user_id].pop(order.id, None)

            except asyncio.CancelledError:
                break
            except Exception as e:
                logger.error(f"Error in pending orders monitor: {e}")
                await asyncio.sleep(5)

    # -------------------------------------------------------------------------
    # Liquidation Monitoring (Margin Call & Auto-Liquidation)
    # -------------------------------------------------------------------------

    async def _monitor_liquidation(self):
        """
        Background task to monitor user margin levels and auto-liquidate if needed.

        Margin Level = (Equity / Margin Used) × 100%
        - Equity = Wallet Balance + Unrealized P&L
        - Margin Used = Sum of all position margins

        Thresholds:
        - MARGIN_CALL_LEVEL (40%): Send warning to user (60% loss)
        - LIQUIDATION_LEVEL (2%): Auto-close ALL positions (98% loss)
        """
        logger.info("Liquidation monitor started")

        while True:
            try:
                await asyncio.sleep(10)  # Check every 10 seconds

                # First pass (in-memory only): compute each user's margin/PnL and
                # collect those that actually need a balance check.
                candidates: Dict[str, Tuple[Decimal, Decimal]] = {}
                for user_id in set(self._positions.keys()):
                    positions = list(self._positions.get(user_id, {}).values())
                    if not positions:
                        continue
                    total_margin_used = sum(p.margin_used for p in positions)
                    if total_margin_used <= 0:
                        continue
                    total_unrealized_pnl = sum(p.pnl for p in positions)
                    candidates[user_id] = (total_margin_used, total_unrealized_pnl)

                # Single batched, offloaded balance fetch for all candidates
                balances = await self._get_balances_bulk(candidates.keys())

                for user_id, (total_margin_used, total_unrealized_pnl) in candidates.items():
                    wallet_balance = balances.get(user_id, Decimal("0"))

                    # Calculate equity and margin level
                    equity = wallet_balance + total_unrealized_pnl
                    margin_level = (equity / total_margin_used) * 100

                    # Check for liquidation (most critical first)
                    if margin_level <= LIQUIDATION_LEVEL:
                        # Rate-limit liquidation logs: once per 60s per user
                        now = datetime.now(timezone.utc)
                        last_log = self._liquidation_log_sent.get(user_id)
                        if not last_log or (now - last_log).total_seconds() >= 60:
                            logger.warning(
                                f"LIQUIDATION TRIGGERED for user {user_id}: "
                                f"margin_level={margin_level:.2f}%, equity={equity:.2f}, "
                                f"margin_used={total_margin_used:.2f}, pnl={total_unrealized_pnl:.2f}"
                            )
                            self._liquidation_log_sent[user_id] = now
                        await self._liquidate_user_positions(user_id, margin_level, equity)

                    # Check for margin call warning
                    elif margin_level <= MARGIN_CALL_LEVEL:
                        await self._send_margin_call_warning(
                            user_id, margin_level, equity, total_margin_used, total_unrealized_pnl
                        )

            except asyncio.CancelledError:
                break
            except Exception as e:
                logger.error(f"Error in liquidation monitor: {e}")
                import traceback
                logger.error(traceback.format_exc())
                await asyncio.sleep(5)

    async def _liquidate_user_positions(
        self,
        user_id: str,
        margin_level: Decimal,
        equity: Decimal
    ):
        """
        Force-close all positions for a user due to insufficient margin.
        """
        try:
            positions = list(self._positions.get(user_id, {}).values())
            if not positions:
                return

            closed_positions = []
            total_pnl = Decimal("0")

            for position in positions:
                try:
                    # Close position at current market price
                    pnl = await self._close_position(
                        position.id,
                        user_id,
                        position.current_price
                    )
                    total_pnl += pnl
                    closed_positions.append({
                        "symbol": f"{position.exchange}:{position.symbol}",
                        "side": position.side.value,
                        "quantity": position.quantity,
                        "entryPrice": float(position.entry_price),
                        "exitPrice": float(position.current_price),
                        "pnl": float(pnl)
                    })
                    logger.info(
                        f"Liquidated position {position.id} ({position.symbol}) "
                        f"for user {user_id}, P&L: {pnl:.2f}"
                    )
                except Exception as e:
                    # Only log liquidation failures when the main warning was logged (rate-limited)
                    last_log = self._liquidation_log_sent.get(user_id)
                    now = datetime.now(timezone.utc)
                    if last_log and (now - last_log).total_seconds() < 2:
                        logger.error(f"Failed to liquidate position {position.id}: {e}")

            # Send WebSocket notification about liquidation
            if closed_positions:
                connection_manager = get_connection_manager()
                await connection_manager.send_to_user(user_id, {
                    "type": "liquidation",
                    "data": {
                        "reason": "Margin level below liquidation threshold",
                        "marginLevel": float(margin_level),
                        "equity": float(equity),
                        "liquidationThreshold": float(LIQUIDATION_LEVEL),
                        "closedPositions": closed_positions,
                        "totalPnl": float(total_pnl),
                        "message": f"Your positions have been liquidated due to margin level dropping to {margin_level:.1f}%"
                    }
                })

            # Only log summary when the main warning was logged
            last_log = self._liquidation_log_sent.get(user_id)
            now = datetime.now(timezone.utc)
            if last_log and (now - last_log).total_seconds() < 2:
                logger.warning(
                    f"Liquidated {len(closed_positions)} positions for user {user_id}, "
                    f"total P&L: {total_pnl:.2f}"
                )

        except Exception as e:
            logger.error(f"Error during liquidation for user {user_id}: {e}")
            import traceback
            logger.error(traceback.format_exc())

    async def _send_margin_call_warning(
        self,
        user_id: str,
        margin_level: Decimal,
        equity: Decimal,
        margin_used: Decimal,
        unrealized_pnl: Decimal
    ):
        """
        Send margin call warning to user (rate-limited to once per 5 minutes).
        """
        now = datetime.now(timezone.utc)

        # Check if we recently sent a margin call to this user
        last_sent = self._margin_call_sent.get(user_id)
        if last_sent and (now - last_sent).total_seconds() < 300:  # 5 minutes
            return

        self._margin_call_sent[user_id] = now

        logger.warning(
            f"MARGIN CALL for user {user_id}: "
            f"margin_level={margin_level:.2f}%, equity={equity:.2f}"
        )

        # Send WebSocket notification
        connection_manager = get_connection_manager()
        await connection_manager.send_to_user(user_id, {
            "type": "margin_call",
            "data": {
                "marginLevel": float(margin_level),
                "equity": float(equity),
                "marginUsed": float(margin_used),
                "unrealizedPnl": float(unrealized_pnl),
                "marginCallThreshold": float(MARGIN_CALL_LEVEL),
                "liquidationThreshold": float(LIQUIDATION_LEVEL),
                "message": f"Warning: Your margin level is {margin_level:.1f}%. "
                           f"Deposit funds or close positions to avoid liquidation at {LIQUIDATION_LEVEL}%."
            }
        })

    # -------------------------------------------------------------------------
    # Helper Methods
    # -------------------------------------------------------------------------
    
    @staticmethod
    def _calculate_pnl(
        side: PositionSide,
        entry_price: Decimal,
        exit_price: Decimal,
        quantity: int,
        multiplier: int
    ) -> Decimal:
        """Calculate P&L for a position."""
        price_diff = exit_price - entry_price
        if side == PositionSide.SHORT:
            price_diff = -price_diff
        return price_diff * quantity * multiplier
    
    async def _get_balances_bulk(self, user_ids) -> Dict[str, Decimal]:
        """Fetch wallet balances for many users in one offloaded query."""
        ids = [str(u) for u in user_ids]
        if not ids:
            return {}
        response = await asyncio.to_thread(
            lambda: supabase.table("user_profiles")
            .select("id, wallet_balance")
            .in_("id", ids)
            .execute()
        )
        return {
            str(row["id"]): Decimal(str(row["wallet_balance"]))
            for row in (response.data or [])
        }

    async def _get_user_balance(self, user_id: str) -> Decimal:
        """Get user's wallet balance (points)."""
        response = await asyncio.to_thread(
            lambda: supabase.table("user_profiles").select(
                "wallet_balance"
            ).eq("id", user_id).single().execute()
        )
        
        if response.data:
            return Decimal(str(response.data["wallet_balance"]))
        return Decimal("0")
    
    async def _get_user_used_margin(self, user_id: str) -> Decimal:
        """Calculate total margin used by user's positions."""
        positions = await self.get_user_positions(user_id)
        return sum(p.margin_used for p in positions)
    
    async def _get_position(self, position_id: str, user_id: str) -> Optional[Position]:
        """Get a specific position."""
        if user_id in self._positions and position_id in self._positions[user_id]:
            return self._positions[user_id][position_id]
        
        # Load from database
        db = get_database()
        # Query with both field names to support legacy data
        doc = await db.positions.find_one({
            "id": position_id,
            "$or": [
                {"user_id": user_id},
                {"userId": user_id}
            ]
        })
        if doc:
            return self._doc_to_position(doc)
        return None
    
    async def _get_user_position_for_symbol(
        self, 
        user_id: str, 
        symbol: str
    ) -> Optional[Position]:
        """Get user's position for a specific symbol."""
        parts = symbol.split(":")
        exchange = parts[0]
        symbol_name = parts[1]
        
        positions = await self.get_user_positions(user_id)
        for position in positions:
            if position.exchange == exchange and position.symbol == symbol_name:
                return position
        return None
    
    async def _adjust_user_balance(self, user_id: str, amount: Decimal, description: str):
        """Settle realized P&L through the audited ledger funnel (add profit / debit loss).

        NOTE (Issue #10): this is only ever called to settle a CLOSED position's
        realized P&L. A realized loss MUST be allowed to settle even when it
        exceeds the wallet — otherwise a losing position can never be closed or
        liquidated (its close raises and the position stays stuck open forever,
        keeping the account underwater and liquidating every new trade). Spending
        checks ("can't open/withdraw what you don't have") live in `place_order`
        (margin check) and the withdrawal flow, NOT here. `apply_ledger_entry` has
        no non-negativity guard, matching that requirement.
        """
        txn_type = "trade_sell" if amount > 0 else "trade_buy"
        await apply_ledger_entry(
            user_id=user_id,
            txn_type=txn_type,
            amount=amount,            # already signed P&L; helper preserves sign
            description=description,
            created_by=user_id,
        )
    
    async def _save_order(self, order: Order):
        """Save order to database."""
        db = get_database()
        order_dict = order.to_dict()
        order_dict["created_at"] = order.created_at.isoformat()
        if order.executed_at:
            order_dict["executed_at"] = order.executed_at.isoformat()
        
        await db.orders.update_one(
            {"id": order.id},
            {"$set": order_dict},
            upsert=True
        )
    
    async def _save_position(self, position: Position):
        """Save position to database."""
        db = get_database()
        position_dict = position.to_dict()
        position_dict["created_at"] = position.created_at.isoformat()
        position_dict["updated_at"] = position.updated_at.isoformat()
        position_dict["side"] = position.side.value
        position_dict["position_type"] = position.position_type.value
        
        await db.positions.update_one(
            {"id": position.id},
            {"$set": position_dict},
            upsert=True
        )
    
    async def _save_position_to_history(
        self,
        position: Position,
        closing_price: Decimal,
        pnl: Decimal,
        closing_quantity: Optional[int] = None
    ):
        """Save closed position to history.

        Args:
            position: The position being closed
            closing_price: Price at which the position was closed
            pnl: Realized P&L for the closed quantity
            closing_quantity: Number of units closed. If None, uses position.quantity (full close).
        """
        db = get_database()

        qty = closing_quantity if closing_quantity is not None else position.quantity

        # Get instrument for multiplier
        instrument = get_instrument(f"{position.exchange}:{position.symbol}")
        multiplier = instrument.multiplier if instrument else 1

        # Calculate P&L percent using closed quantity value (with multiplier)
        position_value = position.entry_price * qty * multiplier
        pnl_percent = float((pnl / position_value) * 100) if position_value else 0

        history_entry = {
            "id": str(uuid.uuid4()),
            "position_id": position.id,
            "user_id": position.user_id,
            "symbol": position.symbol,
            "exchange": position.exchange,
            "side": position.side.value,
            "quantity": qty,
            "entry_price": float(position.entry_price),
            "exit_price": float(closing_price),
            "pnl": float(pnl),
            "pnl_percent": pnl_percent,
            "position_type": position.position_type.value,
            "opened_at": position.created_at.isoformat(),
            "closed_at": datetime.now(timezone.utc).isoformat(),
            "partial_close": closing_quantity is not None and closing_quantity < position.quantity,
        }

        await db.order_history.insert_one(history_entry)
    
    def _doc_to_position(self, doc: Dict) -> Optional[Position]:
        """Convert database document to Position object."""
        try:
            # Handle both camelCase (userId) and snake_case (user_id) field names
            user_id = doc.get("user_id") or doc.get("userId")
            entry_price = doc.get("entry_price") or doc.get("entryPrice")
            current_price = doc.get("current_price") or doc.get("currentPrice") or entry_price
            position_type = doc.get("position_type") or doc.get("positionType")
            margin_used = doc.get("margin_used") or doc.get("marginUsed") or "0"
            created_at = doc.get("created_at") or doc.get("createdAt")
            updated_at = doc.get("updated_at") or doc.get("updatedAt") or created_at

            return Position(
                id=doc["id"],
                user_id=user_id,
                symbol=doc["symbol"],
                exchange=doc["exchange"],
                side=PositionSide(doc["side"]),
                quantity=doc["quantity"],
                entry_price=Decimal(str(entry_price)),
                current_price=Decimal(str(current_price)),
                position_type=PositionType(position_type),
                margin_used=Decimal(str(margin_used)),
                created_at=datetime.fromisoformat(created_at) if isinstance(created_at, str) else created_at,
                updated_at=datetime.fromisoformat(updated_at) if isinstance(updated_at, str) else updated_at,
            )
        except Exception as e:
            logger.error(f"Error converting document to Position: {e}")
            logger.error(f"Document: {doc}")
            return None


# =============================================================================
# Singleton Instance
# =============================================================================

_trading_engine: Optional[TradingEngine] = None


def get_trading_engine() -> TradingEngine:
    """Get or create TradingEngine instance."""
    global _trading_engine
    if _trading_engine is None:
        _trading_engine = TradingEngine()
    return _trading_engine


async def start_trading_engine():
    """Start the trading engine."""
    engine = get_trading_engine()
    await engine.start()


async def stop_trading_engine():
    """Stop the trading engine."""
    global _trading_engine
    if _trading_engine:
        await _trading_engine.stop()
        _trading_engine = None
