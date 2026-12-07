# Core module - configuration, auth, database clients, and trading engine

from app.core.config import settings
from app.core.auth import get_current_active_user, get_current_user
from app.core.mongodb import get_database
from app.core.supabase import supabase

# Market data provider abstraction
from app.core.market_provider import MarketTick

# Trading engine
from app.core.trading_engine import (
    get_trading_engine,
    start_trading_engine,
    stop_trading_engine,
    OrderType,
    OrderSide,
    OrderStatus,
    PositionType,
    PositionSide
)

# WebSocket server
from app.core.websocket_server import (
    get_connection_manager,
    get_market_data_manager,
    handle_client_message
)

__all__ = [
    "settings",
    "get_current_active_user",
    "get_current_user",
    "get_database",
    "supabase",
    "MarketTick",
    "get_trading_engine",
    "start_trading_engine",
    "stop_trading_engine",
    "OrderType",
    "OrderSide",
    "OrderStatus",
    "PositionType",
    "PositionSide",
    "get_connection_manager",
    "get_market_data_manager",
    "handle_client_message",
]
