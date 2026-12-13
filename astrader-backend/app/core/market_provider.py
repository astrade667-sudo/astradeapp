"""
Market Data Provider Abstraction Layer

This module defines provider-agnostic interfaces for market data and WebSocket streaming.
Allows easy switching between different market data providers (Zerodha, AngelOne, Simulated).
"""

from abc import ABC, abstractmethod
from datetime import datetime
from decimal import Decimal
from enum import Enum, IntEnum
from typing import Any, Callable, Dict, List, Optional, Union
from pydantic import BaseModel, Field
import logging

logger = logging.getLogger(__name__)


# ============================================================================
# Enums
# ============================================================================

class Exchange(str, Enum):
    """Supported exchanges"""
    MCX = "MCX"
    NSE = "NSE"
    BSE = "BSE"
    NFO = "NFO"
    CDS = "CDS"


class SubscriptionMode(IntEnum):
    """WebSocket subscription modes"""
    LTP = 1  # Last Traded Price only
    QUOTE = 2  # LTP + OHLC + Volume
    FULL = 3  # Full market depth


class ProviderType(str, Enum):
    """Available market data providers"""
    ZERODHA = "zerodha"
    SIMULATED = "simulated"


class CandleInterval(str, Enum):
    """Candle data intervals"""
    ONE_MINUTE = "1m"
    FIVE_MINUTE = "5m"
    FIFTEEN_MINUTE = "15m"
    THIRTY_MINUTE = "30m"
    ONE_HOUR = "1h"
    ONE_DAY = "1d"


# ============================================================================
# Exchange Configuration
# ============================================================================

class ExchangeConfig(BaseModel):
    """
    Configuration for each exchange.

    Defines what instruments to load, priority, limits, and margin requirements.
    """
    exchange: Exchange = Field(..., description="Exchange identifier")
    instrument_types: List[str] = Field(..., description="Allowed instrument types (EQ, FUT, CE, PE)")
    load_priority: int = Field(..., description="Loading priority (1=immediate, 2=deferred)")
    max_instruments: int = Field(..., description="Maximum instruments to load (prevents overload)")
    margin_multiplier: float = Field(default=1.0, description="Margin multiplier for this exchange")
    enabled: bool = Field(default=True, description="Whether this exchange is enabled")


# Exchange configurations with smart limits
EXCHANGE_CONFIGS: Dict[Exchange, ExchangeConfig] = {
    Exchange.MCX: ExchangeConfig(
        exchange=Exchange.MCX,
        instrument_types=["FUT"],
        load_priority=1,  # Load immediately on startup
        max_instruments=100,  # Increased to capture all commodities
        margin_multiplier=1.0,
        enabled=True
    ),
    Exchange.NSE: ExchangeConfig(
        exchange=Exchange.NSE,
        instrument_types=["EQ"],  # Equities only
        load_priority=2,  # Load after server ready
        max_instruments=50,  # Top 50 stocks by market cap
        margin_multiplier=1.0,
        enabled=True  # Enabled for top 50 Nifty stocks
    ),
    Exchange.NFO: ExchangeConfig(
        exchange=Exchange.NFO,
        instrument_types=["FUT", "CE", "PE"],  # Futures and Options
        load_priority=2,
        max_instruments=300,  # Increased for more stock futures
        margin_multiplier=1.0,  # Same margin as MCX for consistency
        enabled=True
    ),
    Exchange.CDS: ExchangeConfig(
        exchange=Exchange.CDS,
        instrument_types=["FUT"],  # Currency futures
        load_priority=2,
        max_instruments=20,
        margin_multiplier=1.0,  # Same margin as MCX/NFO for consistency
        enabled=True  # Enabled for major currency pairs
    ),
    Exchange.BSE: ExchangeConfig(
        exchange=Exchange.BSE,
        instrument_types=["EQ"],
        load_priority=2,
        max_instruments=100,
        margin_multiplier=1.0,
        enabled=False  # Disabled by default (NSE preferred)
    )
}


# ============================================================================
# Data Models
# ============================================================================

class MarketTick(BaseModel):
    """
    Universal market tick format.

    CRITICAL: This structure must remain unchanged to ensure zero frontend changes!
    Frontend components (PriceDisplay.tsx, Chart.tsx) depend on this exact format.
    """
    token: str = Field(..., description="Instrument token")
    exchange: str = Field(..., description="Exchange (MCX, NSE, etc.)")
    symbol: str = Field(..., description="Human-readable symbol (GOLD, SILVER, etc.)")

    # Price data
    ltp: float = Field(..., description="Last Traded Price")
    open: float = Field(default=0.0, description="Opening price")
    high: float = Field(default=0.0, description="Day high")
    low: float = Field(default=0.0, description="Day low")
    close: float = Field(default=0.0, description="Previous closing price")

    # Volume and depth
    volume: int = Field(default=0, description="Total volume traded")
    total_buy_qty: int = Field(default=0, description="Total buy quantity")
    total_sell_qty: int = Field(default=0, description="Total sell quantity")
    avg_price: float = Field(default=0.0, description="Average traded price")

    # Bid/Ask prices (Market Depth)
    bid: float = Field(default=0.0, description="Best bid price")
    ask: float = Field(default=0.0, description="Best ask price")
    bid_qty: int = Field(default=0, description="Best bid quantity")
    ask_qty: int = Field(default=0, description="Best ask quantity")

    # Open Interest
    oi: int = Field(default=0, description="Open Interest")

    # Timestamps
    last_traded_time: Optional[datetime] = Field(None, description="Last trade time")
    timestamp: datetime = Field(default_factory=datetime.now, description="Tick received time")

    def to_dict(self) -> Dict[str, Any]:
        """
        Convert to dictionary format for WebSocket broadcast.
        Frontend expects this exact format!
        """
        change = self.ltp - self.close if self.close > 0 else 0
        change_percent = (change / self.close * 100) if self.close > 0 else 0

        return {
            "symbol": self.symbol,
            "token": self.token,
            "exchange": self.exchange,
            "ltp": self.ltp,
            "open": self.open,
            "high": self.high,
            "low": self.low,
            "close": self.close,
            "volume": self.volume,
            "total_buy_qty": self.total_buy_qty,
            "total_sell_qty": self.total_sell_qty,
            "avg_price": self.avg_price,
            "bid": self.bid,
            "ask": self.ask,
            "bid_qty": self.bid_qty,
            "ask_qty": self.ask_qty,
            "oi": self.oi,
            "change": round(change, 2),
            "changePercent": round(change_percent, 2),
            "timestamp": self.timestamp.isoformat() if self.timestamp else None,
            "last_traded_time": self.last_traded_time.isoformat() if self.last_traded_time else None,
        }


class InstrumentSpec(BaseModel):
    """Instrument specification"""
    symbol: str = Field(..., description="Trading symbol (GOLD, SILVER, etc.)")
    exchange: str = Field(..., description="Exchange (MCX, NSE, etc.)")
    name: str = Field(..., description="Full instrument name")
    token: str = Field(..., description="String representation of token")
    instrument_token: Union[int, str] = Field(..., description="Provider-specific token")
    lot_size: int = Field(..., description="Lot size")
    tick_size: Decimal = Field(..., description="Minimum price movement")
    multiplier: int = Field(..., description="Contract multiplier")
    expiry: Optional[datetime] = Field(None, description="Expiry date (for futures/options)")
    instrument_type: str = Field(default="FUT", description="Instrument type (FUT, OPT, etc.)")

    class Config:
        json_encoders = {
            Decimal: str,
            datetime: lambda v: v.isoformat() if v else None
        }


class CandleData(BaseModel):
    """OHLCV candle data"""
    timestamp: Union[str, datetime] = Field(..., description="Candle timestamp")
    open: float = Field(..., description="Opening price")
    high: float = Field(..., description="High price")
    low: float = Field(..., description="Low price")
    close: float = Field(..., description="Closing price")
    volume: int = Field(default=0, description="Volume")

    def dict(self, *args, **kwargs):
        """Override dict to ensure timestamp is string"""
        d = super().dict(*args, **kwargs)
        if isinstance(d['timestamp'], datetime):
            d['timestamp'] = d['timestamp'].isoformat()
        return d


# ============================================================================
# Abstract Provider Interfaces
# ============================================================================

class MarketDataProvider(ABC):
    """
    Abstract base class for market data providers.

    All providers (Zerodha, AngelOne, Simulated) must implement these methods.
    """

    def __init__(self):
        self._authenticated = False
        self._instruments_cache: Dict[str, Dict[str, InstrumentSpec]] = {}

    @abstractmethod
    async def authenticate(self) -> bool:
        """
        Authenticate with the provider.

        Returns:
            True if authentication successful, False otherwise
        """
        pass

    @abstractmethod
    async def get_instruments(self, exchange: str = "MCX") -> Dict[str, InstrumentSpec]:
        """
        Fetch instrument master for an exchange.

        Args:
            exchange: Exchange code (MCX, NSE, etc.)

        Returns:
            Dictionary mapping exchange-qualified symbol -> InstrumentSpec
        """
        pass

    @abstractmethod
    async def get_quote(self, exchange: str, token: str) -> Optional[MarketTick]:
        """
        Get real-time quote for an instrument.

        Args:
            exchange: Exchange code
            token: Instrument token or symbol

        Returns:
            MarketTick or None if unavailable
        """
        pass

    @abstractmethod
    async def get_candles(
        self,
        exchange: str,
        token: str,
        interval: str,
        from_date: str,
        to_date: str
    ) -> List[CandleData]:
        """
        Get historical candle data.

        Args:
            exchange: Exchange code
            token: Instrument token or symbol
            interval: Candle interval (1m, 5m, 15m, 1h, 1d)
            from_date: Start date (YYYY-MM-DD HH:MM)
            to_date: End date (YYYY-MM-DD HH:MM)

        Returns:
            List of CandleData
        """
        pass

    @abstractmethod
    async def close(self):
        """Clean up resources"""
        pass

    @property
    def is_authenticated(self) -> bool:
        """Check if provider is authenticated"""
        return self._authenticated


class WebSocketProvider(ABC):
    """
    Abstract base class for WebSocket streaming providers.
    """

    def __init__(self):
        self.on_tick: Optional[Callable[[MarketTick], None]] = None
        self.on_connect: Optional[Callable[[], None]] = None
        self.on_disconnect: Optional[Callable[[], None]] = None
        self.on_error: Optional[Callable[[Exception], None]] = None
        self._connected = False

    @abstractmethod
    async def connect(self) -> bool:
        """
        Connect to WebSocket.

        Returns:
            True if connection successful
        """
        pass

    @abstractmethod
    async def subscribe(
        self,
        symbols: List[str],
        mode: SubscriptionMode = SubscriptionMode.QUOTE
    ) -> bool:
        """
        Subscribe to symbols for real-time updates.

        Args:
            symbols: List of symbols (GOLD, SILVER, etc.)
            mode: Subscription mode (LTP, QUOTE, FULL)

        Returns:
            True if subscription successful
        """
        pass

    @abstractmethod
    async def unsubscribe(self, symbols: List[str]) -> bool:
        """
        Unsubscribe from symbols.

        Args:
            symbols: List of symbols to unsubscribe

        Returns:
            True if unsubscription successful
        """
        pass

    @abstractmethod
    async def run(self):
        """Main event loop for WebSocket"""
        pass

    @abstractmethod
    async def disconnect(self):
        """Disconnect from WebSocket"""
        pass

    @property
    def is_connected(self) -> bool:
        """Check if WebSocket is connected"""
        return self._connected


# ============================================================================
# Provider Factory
# ============================================================================

def create_market_provider(provider_type: ProviderType) -> MarketDataProvider:
    """
    Factory function to create market data provider instances.

    Args:
        provider_type: Type of provider to create

    Returns:
        MarketDataProvider instance

    Raises:
        ValueError: If provider type is invalid
    """
    if provider_type == ProviderType.ZERODHA:
        from app.core.providers.zerodha import ZerodhaMarketProvider
        return ZerodhaMarketProvider()

    elif provider_type == ProviderType.SIMULATED:
        from app.core.providers.simulated import SimulatedMarketProvider
        return SimulatedMarketProvider()

    else:
        raise ValueError(f"Unknown provider type: {provider_type}")


def create_websocket_provider(provider_type: ProviderType) -> WebSocketProvider:
    """
    Factory function to create WebSocket provider instances.

    Args:
        provider_type: Type of provider to create

    Returns:
        WebSocketProvider instance

    Raises:
        ValueError: If provider type is invalid
    """
    if provider_type == ProviderType.ZERODHA:
        from app.core.providers.zerodha import ZerodhaWebSocketProvider
        return ZerodhaWebSocketProvider()

    elif provider_type == ProviderType.SIMULATED:
        from app.core.providers.simulated import SimulatedWebSocketProvider
        return SimulatedWebSocketProvider()

    else:
        raise ValueError(f"Unknown provider type: {provider_type}")


# ============================================================================
# Helper Functions
# ============================================================================

def get_instrument_info(
    instruments: Dict[str, InstrumentSpec],
    symbol: str
) -> Optional[InstrumentSpec]:
    """
    Get instrument information by symbol.

    Args:
        instruments: Instruments dictionary
        symbol: Symbol to lookup (supports multiple formats: GOLD, MCX:GOLD, etc.)

    Returns:
        InstrumentSpec or None if not found
    """
    # Strip exchange prefix if present
    if ":" in symbol:
        _, symbol = symbol.split(":", 1)

    return instruments.get(symbol.upper())
