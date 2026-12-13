"""
Simulated Market Data Provider

Provides simulated market data for testing and fallback when live providers are unavailable.
"""

import asyncio
import logging
import random
from datetime import datetime, timedelta
from decimal import Decimal
from typing import Dict, List, Optional

from app.core.market_provider import (
    CandleData,
    InstrumentSpec,
    MarketDataProvider,
    MarketTick,
    SubscriptionMode,
    WebSocketProvider,
)

logger = logging.getLogger(__name__)


# ============================================================================
# Simulated Instrument Data by Exchange
# ============================================================================

# MCX Commodities - Base prices and specifications
SIMULATED_MCX_INSTRUMENTS = {
    "GOLD": {
        "base_price": 62500.0,
        "lot_size": 100,
        "tick_size": 1.0,
        "name": "GOLD FEB 2024",
        "exchange": "MCX"
    },
    "GOLDM": {
        "base_price": 6250.0,
        "lot_size": 10,
        "tick_size": 1.0,
        "name": "GOLD MINI FEB 2024",
        "exchange": "MCX"
    },
    "GOLDPETAL": {
        "base_price": 625.0,
        "lot_size": 1,
        "tick_size": 1.0,
        "name": "GOLD PETAL FEB 2024",
        "exchange": "MCX"
    },
    "SILVER": {
        "base_price": 74200.0,
        "lot_size": 30,
        "tick_size": 1.0,
        "name": "SILVER MAR 2024",
        "exchange": "MCX"
    },
    "SILVERM": {
        "base_price": 7420.0,
        "lot_size": 5,
        "tick_size": 1.0,
        "name": "SILVER MINI MAR 2024",
        "exchange": "MCX"
    },
    "SILVERMIC": {
        "base_price": 74200.0,
        "lot_size": 1,
        "tick_size": 1.0,
        "name": "SILVER MICRO MAR 2024",
        "exchange": "MCX"
    },
    "CRUDEOIL": {
        "base_price": 6450.0,
        "lot_size": 100,
        "tick_size": 1.0,
        "name": "CRUDE OIL JAN 2024",
        "exchange": "MCX"
    },
    "CRUDEOILM": {
        "base_price": 6450.0,
        "lot_size": 10,
        "tick_size": 1.0,
        "name": "CRUDE OIL MINI JAN 2024",
        "exchange": "MCX"
    },
    "NATURALGAS": {
        "base_price": 245.0,
        "lot_size": 1250,
        "tick_size": 0.1,
        "name": "NATURAL GAS DEC 2023",
        "exchange": "MCX"
    },
    "NATURALGASM": {
        "base_price": 245.0,
        "lot_size": 250,
        "tick_size": 0.1,
        "name": "NATURAL GAS MINI DEC 2023",
        "exchange": "MCX"
    },
    "COPPER": {
        "base_price": 785.0,
        "lot_size": 1000,
        "tick_size": 0.05,
        "name": "COPPER DEC 2023",
        "exchange": "MCX"
    },
    "ZINC": {
        "base_price": 250.0,
        "lot_size": 5000,
        "tick_size": 0.05,
        "name": "ZINC DEC 2023",
        "exchange": "MCX"
    },
    "LEAD": {
        "base_price": 185.0,
        "lot_size": 5000,
        "tick_size": 0.05,
        "name": "LEAD DEC 2023",
        "exchange": "MCX"
    },
    "NICKEL": {
        "base_price": 1650.0,
        "lot_size": 250,
        "tick_size": 0.1,
        "name": "NICKEL DEC 2023",
        "exchange": "MCX"
    },
    "ALUMINIUM": {
        "base_price": 205.0,
        "lot_size": 5000,
        "tick_size": 0.05,
        "name": "ALUMINIUM DEC 2023",
        "exchange": "MCX"
    },
    "MENTHAOIL": {
        "base_price": 980.0,
        "lot_size": 360,
        "tick_size": 0.1,
        "name": "MENTHA OIL DEC 2023",
        "exchange": "MCX"
    },
    "COTTON": {
        "base_price": 55000.0,
        "lot_size": 25,
        "tick_size": 10.0,
        "name": "COTTON DEC 2023",
        "exchange": "MCX"
    },
}

# NFO Index Futures and Options
SIMULATED_NFO_INSTRUMENTS = {
    "NIFTY": {
        "base_price": 22500.0,
        "lot_size": 25,
        "tick_size": 0.05,
        "name": "NIFTY 50 FEB 2024",
        "exchange": "NFO"
    },
    "BANKNIFTY": {
        "base_price": 47500.0,
        "lot_size": 15,
        "tick_size": 0.05,
        "name": "BANK NIFTY FEB 2024",
        "exchange": "NFO"
    },
    "FINNIFTY": {
        "base_price": 21000.0,
        "lot_size": 25,
        "tick_size": 0.05,
        "name": "FIN NIFTY FEB 2024",
        "exchange": "NFO"
    },
    "MIDCPNIFTY": {
        "base_price": 12500.0,
        "lot_size": 50,
        "tick_size": 0.05,
        "name": "MIDCAP NIFTY FEB 2024",
        "exchange": "NFO"
    },
}

# NSE Top Stocks
SIMULATED_NSE_INSTRUMENTS = {
    "RELIANCE": {
        "base_price": 2950.0,
        "lot_size": 1,
        "tick_size": 0.05,
        "name": "RELIANCE INDUSTRIES LTD",
        "exchange": "NSE"
    },
    "TCS": {
        "base_price": 3850.0,
        "lot_size": 1,
        "tick_size": 0.05,
        "name": "TATA CONSULTANCY SERVICES",
        "exchange": "NSE"
    },
    "HDFCBANK": {
        "base_price": 1650.0,
        "lot_size": 1,
        "tick_size": 0.05,
        "name": "HDFC BANK LTD",
        "exchange": "NSE"
    },
    "INFY": {
        "base_price": 1580.0,
        "lot_size": 1,
        "tick_size": 0.05,
        "name": "INFOSYS LTD",
        "exchange": "NSE"
    },
    "ICICIBANK": {
        "base_price": 1150.0,
        "lot_size": 1,
        "tick_size": 0.05,
        "name": "ICICI BANK LTD",
        "exchange": "NSE"
    },
    "HINDUNILVR": {
        "base_price": 2550.0,
        "lot_size": 1,
        "tick_size": 0.05,
        "name": "HINDUSTAN UNILEVER LTD",
        "exchange": "NSE"
    },
    "SBIN": {
        "base_price": 820.0,
        "lot_size": 1,
        "tick_size": 0.05,
        "name": "STATE BANK OF INDIA",
        "exchange": "NSE"
    },
    "BHARTIARTL": {
        "base_price": 1550.0,
        "lot_size": 1,
        "tick_size": 0.05,
        "name": "BHARTI AIRTEL LTD",
        "exchange": "NSE"
    },
    "KOTAKBANK": {
        "base_price": 1780.0,
        "lot_size": 1,
        "tick_size": 0.05,
        "name": "KOTAK MAHINDRA BANK",
        "exchange": "NSE"
    },
    "ITC": {
        "base_price": 450.0,
        "lot_size": 1,
        "tick_size": 0.05,
        "name": "ITC LTD",
        "exchange": "NSE"
    },
    "LT": {
        "base_price": 3650.0,
        "lot_size": 1,
        "tick_size": 0.05,
        "name": "LARSEN & TOUBRO LTD",
        "exchange": "NSE"
    },
    "AXISBANK": {
        "base_price": 1180.0,
        "lot_size": 1,
        "tick_size": 0.05,
        "name": "AXIS BANK LTD",
        "exchange": "NSE"
    },
    "ASIANPAINT": {
        "base_price": 2850.0,
        "lot_size": 1,
        "tick_size": 0.05,
        "name": "ASIAN PAINTS LTD",
        "exchange": "NSE"
    },
    "MARUTI": {
        "base_price": 10500.0,
        "lot_size": 1,
        "tick_size": 0.05,
        "name": "MARUTI SUZUKI INDIA LTD",
        "exchange": "NSE"
    },
    "BAJFINANCE": {
        "base_price": 7200.0,
        "lot_size": 1,
        "tick_size": 0.05,
        "name": "BAJAJ FINANCE LTD",
        "exchange": "NSE"
    },
    "TITAN": {
        "base_price": 3550.0,
        "lot_size": 1,
        "tick_size": 0.05,
        "name": "TITAN COMPANY LTD",
        "exchange": "NSE"
    },
    "SUNPHARMA": {
        "base_price": 1650.0,
        "lot_size": 1,
        "tick_size": 0.05,
        "name": "SUN PHARMA INDUSTRIES",
        "exchange": "NSE"
    },
    "TATAMOTORS": {
        "base_price": 950.0,
        "lot_size": 1,
        "tick_size": 0.05,
        "name": "TATA MOTORS LTD",
        "exchange": "NSE"
    },
    "WIPRO": {
        "base_price": 480.0,
        "lot_size": 1,
        "tick_size": 0.05,
        "name": "WIPRO LTD",
        "exchange": "NSE"
    },
    "HCLTECH": {
        "base_price": 1750.0,
        "lot_size": 1,
        "tick_size": 0.05,
        "name": "HCL TECHNOLOGIES LTD",
        "exchange": "NSE"
    },
}

# CDS Currency Futures
SIMULATED_CDS_INSTRUMENTS = {
    "USDINR": {
        "base_price": 83.25,
        "lot_size": 1000,
        "tick_size": 0.0025,
        "name": "US DOLLAR-INDIAN RUPEE FEB 2024",
        "exchange": "CDS"
    },
    "EURINR": {
        "base_price": 90.50,
        "lot_size": 1000,
        "tick_size": 0.0025,
        "name": "EURO-INDIAN RUPEE FEB 2024",
        "exchange": "CDS"
    },
    "GBPINR": {
        "base_price": 105.75,
        "lot_size": 1000,
        "tick_size": 0.0025,
        "name": "BRITISH POUND-INDIAN RUPEE FEB 2024",
        "exchange": "CDS"
    },
    "JPYINR": {
        "base_price": 0.5650,
        "lot_size": 100000,
        "tick_size": 0.0025,
        "name": "JAPANESE YEN-INDIAN RUPEE FEB 2024",
        "exchange": "CDS"
    },
}

# Combined dictionary for backward compatibility
SIMULATED_INSTRUMENTS = {
    **SIMULATED_MCX_INSTRUMENTS,
    **SIMULATED_NFO_INSTRUMENTS,
    **SIMULATED_NSE_INSTRUMENTS,
    **SIMULATED_CDS_INSTRUMENTS,
}


class SimulatedMarketProvider(MarketDataProvider):
    """Simulated market data provider for testing and fallback"""

    def __init__(self):
        super().__init__()

    async def authenticate(self) -> bool:
        """Simulated authentication always succeeds"""
        logger.info("Using simulated market data provider")
        self._authenticated = True
        return True

    async def get_instruments(self, exchanges=None) -> Dict[str, InstrumentSpec]:
        """
        Return simulated instrument specifications keyed by exchange-qualified symbol.

        Args:
            exchanges: List of exchanges to fetch, or single exchange string.
                       Defaults to all exchanges if None.
        """
        # Handle different input formats
        if exchanges is None:
            # Return all instruments
            exchange_list = ["MCX", "NFO", "NSE", "CDS"]
        elif isinstance(exchanges, str):
            exchange_list = [exchanges]
        elif hasattr(exchanges, '__iter__'):
            # Convert Exchange enum to string values
            exchange_list = [
                ex.value if hasattr(ex, 'value') else str(ex)
                for ex in exchanges
            ]
        else:
            exchange_list = ["MCX"]

        # Map exchange to instrument set
        EXCHANGE_INSTRUMENTS = {
            "MCX": SIMULATED_MCX_INSTRUMENTS,
            "NFO": SIMULATED_NFO_INSTRUMENTS,
            "NSE": SIMULATED_NSE_INSTRUMENTS,
            "CDS": SIMULATED_CDS_INSTRUMENTS,
        }

        instruments = {}

        for exchange in exchange_list:
            exchange_data = EXCHANGE_INSTRUMENTS.get(exchange, {})

            for symbol, data in exchange_data.items():
                inst_exchange = data.get("exchange", exchange)

                # Determine instrument type based on exchange
                if exchange == "NSE":
                    inst_type = "EQ"
                else:
                    inst_type = "FUT"

                instruments[f"{inst_exchange}:{symbol}"] = InstrumentSpec(
                    symbol=symbol,
                    exchange=inst_exchange,
                    name=data["name"],
                    token=f"SIM_{symbol}",
                    instrument_token=f"SIM_{symbol}",
                    lot_size=data["lot_size"],
                    tick_size=Decimal(str(data["tick_size"])),
                    multiplier=data["lot_size"],
                    expiry=None,
                    instrument_type=inst_type
                )

        logger.info(f"Loaded {len(instruments)} simulated instruments for exchanges: {exchange_list}")
        return instruments

    async def get_quote(self, exchange: str, token: str) -> Optional[MarketTick]:
        """Generate simulated quote with random fluctuation"""
        try:
            # Resolve symbol
            symbol = token.replace("SIM_", "").upper()
            if symbol not in SIMULATED_INSTRUMENTS:
                return None

            data = SIMULATED_INSTRUMENTS[symbol]
            base_price = data["base_price"]
            tick_size = data.get("tick_size", 0.05)
            actual_exchange = data.get("exchange", exchange)

            # Add small random fluctuation (±0.3%)
            fluctuation = random.uniform(-0.003, 0.003)
            ltp = base_price * (1 + fluctuation)

            # Round to tick size
            ltp = round(ltp / tick_size) * tick_size

            # Generate OHLC
            high = ltp * random.uniform(1.0, 1.005)
            low = ltp * random.uniform(0.995, 1.0)
            open_price = ltp * random.uniform(0.998, 1.002)
            close = base_price

            # Round all prices to tick size
            high = round(high / tick_size) * tick_size
            low = round(low / tick_size) * tick_size
            open_price = round(open_price / tick_size) * tick_size
            close = round(close / tick_size) * tick_size

            # Generate volume (lower for currencies, higher for commodities)
            if actual_exchange == "CDS":
                volume = random.randint(1000, 10000)
            elif actual_exchange == "NSE":
                volume = random.randint(50000, 500000)
            else:
                volume = random.randint(10000, 100000)

            # Calculate bid/ask with small spread
            spread_pct = 0.0005 if actual_exchange == "CDS" else 0.0002
            bid_price = round((ltp * (1 - spread_pct)) / tick_size) * tick_size
            ask_price = round((ltp * (1 + spread_pct)) / tick_size) * tick_size
            bid_qty = random.randint(100, 1000)
            ask_qty = random.randint(100, 1000)

            return MarketTick(
                token=f"SIM_{symbol}",
                exchange=actual_exchange,
                symbol=symbol,
                ltp=round(ltp, 4),
                open=round(open_price, 4),
                high=round(high, 4),
                low=round(low, 4),
                close=round(close, 4),
                volume=volume,
                total_buy_qty=volume // 2,
                total_sell_qty=volume // 2,
                avg_price=round(ltp, 4),
                bid=round(bid_price, 4),
                ask=round(ask_price, 4),
                bid_qty=bid_qty,
                ask_qty=ask_qty,
                oi=random.randint(5000, 50000),
                timestamp=datetime.now()
            )

        except Exception as e:
            logger.error(f"Error generating simulated quote: {e}")
            return None

    async def get_candles(
        self,
        exchange: str,
        token: str,
        interval: str,
        from_date: str,
        to_date: str
    ) -> List[CandleData]:
        """Generate simulated historical candles"""
        try:
            # Resolve symbol
            symbol = token.replace("SIM_", "").upper()
            if symbol not in SIMULATED_INSTRUMENTS:
                return []

            data = SIMULATED_INSTRUMENTS[symbol]
            base_price = data["base_price"]

            # Parse dates to NAIVE datetime objects
            try:
                # Try ISO 8601 format first (from frontend): "2026-01-08T05:56:47.159Z"
                # Remove timezone info to create NAIVE datetime
                iso_dt = datetime.fromisoformat(from_date.replace('Z', '+00:00'))
                from_dt = iso_dt.replace(tzinfo=None)  # Convert to naive datetime
            except:
                try:
                    from_dt = datetime.strptime(from_date, '%Y-%m-%d %H:%M')
                except:
                    from_dt = datetime.strptime(from_date, '%Y-%m-%d')

            try:
                # Try ISO 8601 format first (from frontend): "2026-01-09T05:56:47.163Z"
                # Remove timezone info to create NAIVE datetime
                iso_dt = datetime.fromisoformat(to_date.replace('Z', '+00:00'))
                to_dt = iso_dt.replace(tzinfo=None)  # Convert to naive datetime
            except:
                try:
                    to_dt = datetime.strptime(to_date, '%Y-%m-%d %H:%M')
                except:
                    to_dt = datetime.strptime(to_date, '%Y-%m-%d')

            # Determine candle period
            if '1m' in interval or 'ONE_MINUTE' in interval:
                delta = timedelta(minutes=1)
            elif '5m' in interval or 'FIVE_MINUTE' in interval:
                delta = timedelta(minutes=5)
            elif '15m' in interval or 'FIFTEEN_MINUTE' in interval:
                delta = timedelta(minutes=15)
            elif '30m' in interval or 'THIRTY_MINUTE' in interval:
                delta = timedelta(minutes=30)
            elif '1h' in interval or 'ONE_HOUR' in interval:
                delta = timedelta(hours=1)
            else:  # daily
                delta = timedelta(days=1)

            # Generate candles
            candles = []
            current = from_dt
            current_price = base_price

            while current <= to_dt:
                # Skip weekends for daily candles
                if delta.days >= 1 and current.weekday() >= 5:
                    current += delta
                    continue

                # Random price movement (±2%)
                price_change = random.uniform(-0.02, 0.02)
                current_price = current_price * (1 + price_change)

                # Generate OHLC
                open_price = current_price
                close_price = current_price * (1 + random.uniform(-0.01, 0.01))
                high_price = max(open_price, close_price) * random.uniform(1.0, 1.01)
                low_price = min(open_price, close_price) * random.uniform(0.99, 1.0)

                candles.append(CandleData(
                    timestamp=current.isoformat(),
                    open=round(open_price, 2),
                    high=round(high_price, 2),
                    low=round(low_price, 2),
                    close=round(close_price, 2),
                    volume=random.randint(1000, 10000)
                ))

                current += delta

            logger.info(f"Generated {len(candles)} simulated candles for {symbol}")
            return candles

        except Exception as e:
            logger.error(f"Error generating simulated candles: {e}")
            return []

    async def close(self):
        """Clean up"""
        self._authenticated = False
        logger.info("Simulated market provider closed")


class SimulatedWebSocketProvider(WebSocketProvider):
    """Simulated WebSocket provider that generates periodic price updates"""

    def __init__(self):
        super().__init__()
        self._running = False
        self._task: Optional[asyncio.Task] = None

    async def connect(self) -> bool:
        """Simulated connection always succeeds"""
        self._connected = True
        logger.info("Simulated WebSocket connected")

        if self.on_connect:
            await self.on_connect()

        return True

    async def subscribe(
        self,
        symbols: List[str],
        mode: SubscriptionMode = SubscriptionMode.QUOTE
    ) -> bool:
        """Subscribe to simulated price updates"""
        logger.info(f"Simulated WebSocket subscribed to {len(symbols)} symbols")
        return True

    async def unsubscribe(self, symbols: List[str]) -> bool:
        """Unsubscribe from symbols"""
        logger.info(f"Simulated WebSocket unsubscribed from {len(symbols)} symbols")
        return True

    async def run(self):
        """Generate periodic simulated price updates for all exchanges"""
        try:
            self._running = True
            logger.info("Simulated WebSocket event loop started")

            provider = SimulatedMarketProvider()
            await provider.authenticate()

            # All exchange instrument mappings
            exchange_instruments = {
                "MCX": SIMULATED_MCX_INSTRUMENTS,
                "NFO": SIMULATED_NFO_INSTRUMENTS,
                "NSE": SIMULATED_NSE_INSTRUMENTS,
                "CDS": SIMULATED_CDS_INSTRUMENTS,
            }

            while self._running and self._connected:
                # Generate ticks for all instruments across all exchanges
                for exchange, instruments in exchange_instruments.items():
                    for symbol in instruments.keys():
                        if not self._running:
                            break

                        # Generate simulated tick
                        tick = await provider.get_quote(exchange, symbol)

                        if tick and self.on_tick:
                            if asyncio.iscoroutinefunction(self.on_tick):
                                await self.on_tick(tick)
                            else:
                                self.on_tick(tick)

                # Wait before next update
                await asyncio.sleep(2)

            logger.info("Simulated WebSocket event loop ended")

        except asyncio.CancelledError:
            logger.info("Simulated WebSocket event loop cancelled")
        except Exception as e:
            logger.error(f"Error in simulated WebSocket event loop: {e}")
        finally:
            self._running = False

    async def disconnect(self):
        """Disconnect from simulated WebSocket"""
        self._running = False
        self._connected = False

        if self.on_disconnect:
            await self.on_disconnect()

        logger.info("Simulated WebSocket disconnected")
