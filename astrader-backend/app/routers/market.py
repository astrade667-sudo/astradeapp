"""
Market data endpoints.

Provides real-time and historical market data from Zerodha Kite Connect.
Falls back to simulated data if Zerodha is not configured.
"""

from datetime import datetime, timedelta, timezone
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status

from app.core.auth import get_optional_user
from app.core.config import settings
from app.core.websocket_server import get_market_data_manager
from app.core.trading_engine import INSTRUMENTS, get_instrument

import logging
logger = logging.getLogger(__name__)

router = APIRouter(prefix="/market", tags=["Market Data"])


# =============================================================================
# Simulated Market Data (Fallback)
# =============================================================================

# Base prices for simulation when live market data is not available
SIMULATED_PRICES = {
    "MCX:GOLD": {"name": "Gold", "price": 62500.0, "change": 150.0},
    "MCX:GOLDM": {"name": "Gold Mini", "price": 62500.0, "change": 150.0},
    "MCX:SILVER": {"name": "Silver", "price": 74200.0, "change": -120.0},
    "MCX:SILVERM": {"name": "Silver Mini", "price": 74200.0, "change": -120.0},
    "MCX:CRUDEOIL": {"name": "Crude Oil", "price": 6450.0, "change": 85.0},
    "MCX:NATURALGAS": {"name": "Natural Gas", "price": 245.0, "change": -5.0},
    "MCX:COPPER": {"name": "Copper", "price": 785.0, "change": 12.0},
}


def get_simulated_price(symbol: str) -> dict:
    """Get simulated price for a symbol."""
    import random
    
    base_data = SIMULATED_PRICES.get(symbol.upper())
    if not base_data:
        return None
    
    # Add small random fluctuation (±0.3%)
    fluctuation = random.uniform(-0.3, 0.3) / 100
    current_price = base_data["price"] * (1 + fluctuation)
    
    return {
        "symbol": symbol,
        "name": base_data["name"],
        "ltp": round(current_price, 2),
        "open": base_data["price"],
        "high": round(base_data["price"] * 1.005, 2),
        "low": round(base_data["price"] * 0.995, 2),
        "close": base_data["price"],
        "change": base_data["change"],
        "changePercent": round((base_data["change"] / base_data["price"]) * 100, 2),
        "volume": random.randint(10000, 100000),
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "source": "simulated"
    }


# =============================================================================
# Endpoints
# =============================================================================

@router.get("/exchanges")
async def get_exchanges():
    """
    Get available exchanges with instrument counts.

    Returns metadata for each exchange including:
    - Exchange code (MCX, NSE, NFO, CDS)
    - Number of instruments loaded
    - Whether the exchange is currently loaded
    """
    from app.core.market_provider import Exchange, EXCHANGE_CONFIGS

    exchange_counts = {}
    for symbol, spec in INSTRUMENTS.items():
        exchange_counts[spec.exchange] = exchange_counts.get(spec.exchange, 0) + 1

    exchanges_data = []
    for exchange in Exchange:
        config = EXCHANGE_CONFIGS.get(exchange)
        if not config:
            continue

        exchanges_data.append({
            "exchange": exchange.value,
            "name": exchange.value,
            "count": exchange_counts.get(exchange.value, 0),
            "loaded": exchange_counts.get(exchange.value, 0) > 0,
            "enabled": config.enabled,
            "priority": config.load_priority,
            "instrument_types": config.instrument_types
        })

    return {
        "success": True,
        "data": exchanges_data
    }


@router.get("/instruments")
async def get_instruments(
    exchange: Optional[str] = Query(None, description="Filter by exchange (MCX, NSE, NFO, CDS)"),
    search: Optional[str] = Query(None, description="Search instruments by symbol or name"),
    limit: int = Query(100, description="Maximum number of instruments to return", ge=1, le=500),
    offset: int = Query(0, description="Number of instruments to skip", ge=0)
):
    """
    Get all available trading instruments with filtering and pagination.

    Returns instrument specifications including:
    - Symbol and name
    - Current price (live or simulated)
    - Lot size and multiplier
    - Margin requirements

    Supports filtering by exchange and search query, with pagination.
    """
    market_data_manager = get_market_data_manager()
    instruments = []

    for symbol, spec in INSTRUMENTS.items():
        # Filter by exchange if provided
        if exchange and spec.exchange.upper() != exchange.upper():
            continue

        # Filter by search query if provided
        if search:
            search_lower = search.lower()
            if search_lower not in spec.symbol.lower() and search_lower not in spec.name.lower():
                continue

        # Try to get live price
        tick = market_data_manager.get_latest_tick(symbol)

        if tick:
            # Live data available
            price_data = {
                "ltp": tick.ltp,
                "open": tick.open,
                "high": tick.high,
                "low": tick.low,
                "close": tick.close,
                "change": round(tick.ltp - tick.close, 2) if tick.close else 0,
                "changePercent": round(((tick.ltp - tick.close) / tick.close) * 100, 2) if tick.close else 0,
                "volume": tick.volume,
                "source": "live"
            }
        else:
            # Use simulated data
            sim = get_simulated_price(symbol)
            if sim:
                price_data = {
                    "ltp": sim["ltp"],
                    "open": sim["open"],
                    "high": sim["high"],
                    "low": sim["low"],
                    "close": sim["close"],
                    "change": sim["change"],
                    "changePercent": sim["changePercent"],
                    "volume": sim["volume"],
                    "source": "simulated"
                }
            else:
                # No price data available yet - return instrument with null prices
                # Frontend will show "..." until WebSocket data arrives
                price_data = {
                    "ltp": 0,
                    "open": 0,
                    "high": 0,
                    "low": 0,
                    "close": 0,
                    "change": 0,
                    "changePercent": 0,
                    "volume": 0,
                    "source": "pending"
                }

        instruments.append({
            "symbol": spec.symbol,
            "exchange": spec.exchange,
            "full_symbol": f"{spec.exchange}:{spec.symbol}",
            "name": spec.name,
            "token": spec.token,
            "lot_size": spec.lot_size,
            "tick_size": float(spec.tick_size),
            "multiplier": spec.multiplier,
            "instrument_type": spec.instrument_type,
            "expiry": spec.expiry.isoformat() if spec.expiry else None,
            "expiry_date": spec.expiry.strftime('%b %d, %Y') if spec.expiry else None,
            "intraday_margin_percentage": float(getattr(spec, 'margin_intraday', 0.002)) * 100,
            "carry_forward_margin_percentage": float(getattr(spec, 'margin_carryforward', 0.013)) * 100,
            **price_data
        })

    # Calculate total before pagination
    total = len(instruments)

    # Apply pagination
    instruments = instruments[offset:offset + limit]

    return {
        "success": True,
        "data": {
            "instruments": instruments,
            "total": total,
            "limit": limit,
            "offset": offset
        }
    }


@router.get("/instruments/{symbol}")
async def get_instrument_by_symbol(symbol: str):
    """
    Get a single instrument by symbol name (e.g., GOLD, CRUDEOIL).
    Returns instrument spec with current price data.
    """
    market_data_manager = get_market_data_manager()

    # Try exact match
    instrument_spec = None
    matched_symbol = None

    for full_symbol, spec in INSTRUMENTS.items():
        if spec.symbol.upper() == symbol.upper():
            instrument_spec = spec
            matched_symbol = full_symbol
            break

    if not instrument_spec:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Instrument not found: {symbol}"
        )

    # Get price data
    tick = market_data_manager.get_latest_tick(matched_symbol)

    if tick:
        price_data = {
            "ltp": tick.ltp,
            "open": tick.open,
            "high": tick.high,
            "low": tick.low,
            "close": tick.close,
            "change": round(tick.ltp - tick.close, 2) if tick.close else 0,
            "changePercent": round(((tick.ltp - tick.close) / tick.close) * 100, 2) if tick.close else 0,
            "volume": tick.volume,
            "source": "live"
        }
    else:
        sim = get_simulated_price(matched_symbol)
        if sim:
            price_data = {
                "ltp": sim["ltp"],
                "open": sim["open"],
                "high": sim["high"],
                "low": sim["low"],
                "close": sim["close"],
                "change": sim["change"],
                "changePercent": sim["changePercent"],
                "volume": sim["volume"],
                "source": "simulated"
            }
        else:
            price_data = {
                "ltp": 0, "open": 0, "high": 0, "low": 0, "close": 0,
                "change": 0, "changePercent": 0, "volume": 0, "source": "pending"
            }

    return {
        "success": True,
        "data": {
            "symbol": instrument_spec.symbol,
            "exchange": instrument_spec.exchange,
            "full_symbol": f"{instrument_spec.exchange}:{instrument_spec.symbol}",
            "name": instrument_spec.name,
            "token": instrument_spec.token,
            "lot_size": instrument_spec.lot_size,
            "tick_size": float(instrument_spec.tick_size),
            "multiplier": instrument_spec.multiplier,
            "instrument_type": instrument_spec.instrument_type,
            "expiry": instrument_spec.expiry.isoformat() if instrument_spec.expiry else None,
            "expiry_date": instrument_spec.expiry.strftime('%b %d, %Y') if instrument_spec.expiry else None,
            "intraday_margin_percentage": float(getattr(instrument_spec, 'margin_intraday', 0.002)) * 100,
            "carry_forward_margin_percentage": float(getattr(instrument_spec, 'margin_carryforward', 0.013)) * 100,
            **price_data
        }
    }


@router.get("/quote/{symbol}")
async def get_quote(symbol: str):
    """
    Get real-time quote for a specific symbol.
    
    Returns current price, OHLC, volume, and bid/ask prices.
    """
    # Normalize symbol
    if ":" not in symbol:
        symbol = f"MCX:{symbol}"
    symbol = symbol.upper()
    
    # Validate instrument
    instrument = get_instrument(symbol)
    if not instrument:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Unknown instrument: {symbol}"
        )
    
    # Try live data first
    market_data_manager = get_market_data_manager()
    tick = market_data_manager.get_latest_tick(symbol)
    
    if tick:
        return {
            "symbol": instrument.symbol,
            "exchange": instrument.exchange,
            "fullSymbol": symbol,
            "name": instrument.name,
            "ltp": tick.ltp,
            "open": tick.open,
            "high": tick.high,
            "low": tick.low,
            "close": tick.close,
            "change": round(tick.ltp - tick.close, 2) if tick.close else 0,
            "changePercent": round(((tick.ltp - tick.close) / tick.close) * 100, 2) if tick.close else 0,
            "volume": tick.volume,
            "totalBuyQty": tick.total_buy_qty,
            "totalSellQty": tick.total_sell_qty,
            "avgPrice": tick.avg_price,
            "oi": tick.oi,
            "bid": round(tick.ltp * 0.9999, 2),
            "ask": round(tick.ltp * 1.0001, 2),
            "lastTradedTime": tick.last_traded_time.isoformat() if tick.last_traded_time else None,
            "timestamp": tick.timestamp.isoformat(),
            "source": "live"
        }
    
    # Fallback to simulated
    sim = get_simulated_price(symbol)
    if not sim:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Market data not available"
        )
    
    return {
        "symbol": instrument.symbol,
        "exchange": instrument.exchange,
        "fullSymbol": symbol,
        "name": instrument.name,
        "ltp": sim["ltp"],
        "open": sim["open"],
        "high": sim["high"],
        "low": sim["low"],
        "close": sim["close"],
        "change": sim["change"],
        "changePercent": sim["changePercent"],
        "volume": sim["volume"],
        "totalBuyQty": 0,
        "totalSellQty": 0,
        "avgPrice": sim["ltp"],
        "oi": 0,
        "bid": round(sim["ltp"] * 0.9999, 2),
        "ask": round(sim["ltp"] * 1.0001, 2),
        "lastTradedTime": None,
        "timestamp": sim["timestamp"],
        "source": "simulated"
    }


@router.get("/quotes")
async def get_multiple_quotes(
    symbols: str = Query(..., description="Comma-separated list of symbols")
):
    """
    Get quotes for multiple symbols at once.
    
    Example: `/market/quotes?symbols=GOLD,SILVER,CRUDEOIL`
    """
    symbol_list = [s.strip() for s in symbols.split(",")]
    quotes = []
    
    for symbol in symbol_list:
        try:
            quote = await get_quote(symbol)
            quotes.append(quote)
        except HTTPException:
            # Skip unavailable symbols
            continue
    
    return {"quotes": quotes}


@router.get("/candles/{symbol}")
async def get_candle_data(
    request: Request,  # Added to access app.state.market_provider
    symbol: str,
    interval: str = Query("ONE_DAY", description="Candle interval: ONE_MINUTE, FIVE_MINUTE, FIFTEEN_MINUTE, THIRTY_MINUTE, ONE_HOUR, ONE_DAY"),
    from_date: Optional[str] = Query(None, description="Start date (YYYY-MM-DD)"),
    to_date: Optional[str] = Query(None, description="End date (YYYY-MM-DD)")
):
    """
    Get historical candle data for charting.

    **Intervals:**
    - ONE_MINUTE, FIVE_MINUTE, FIFTEEN_MINUTE
    - THIRTY_MINUTE, ONE_HOUR, ONE_DAY

    **Note:** Historical data from active market data provider.
    Returns simulated data if not available.
    """
    # Normalize symbol
    if ":" not in symbol:
        symbol = f"MCX:{symbol}"
    symbol = symbol.upper()

    # Validate instrument
    instrument = get_instrument(symbol)
    if not instrument:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Unknown instrument: {symbol}"
        )

    # Map frontend intervals to provider format
    INTERVAL_MAP = {
        '1m': 'ONE_MINUTE',
        '5m': 'FIVE_MINUTE',
        '15m': 'FIFTEEN_MINUTE',
        '30m': 'THIRTY_MINUTE',
        '1h': 'ONE_HOUR',
        '1d': 'ONE_DAY',
    }

    # Convert interval if it's in frontend format
    provider_interval = INTERVAL_MAP.get(interval, interval)

    # Set default date range (last 30 days)
    if not to_date:
        to_date = datetime.now().strftime("%Y-%m-%d")
    if not from_date:
        from_date = (datetime.now() - timedelta(days=30)).strftime("%Y-%m-%d")

    # Try to get from active market provider
    market_provider = getattr(request.app.state, 'market_provider', None)

    if market_provider and market_provider.is_authenticated:
        try:
            candles = await market_provider.get_candles(
                exchange=instrument.exchange,
                token=instrument.token,
                interval=provider_interval,
                from_date=from_date,  # Pass as-is, provider handles ISO 8601 parsing
                to_date=to_date  # Pass as-is, provider handles ISO 8601 parsing
            )

            # Format for frontend (CandleData objects have dict() method)
            formatted_candles = [candle.dict() for candle in candles]

            return {
                "symbol": symbol,
                "interval": interval,
                "fromDate": from_date,
                "toDate": to_date,
                "candles": formatted_candles,
                "source": "live"
            }

        except Exception as e:
            # Fall through to simulated data
            import traceback
            logger.error(f"Error fetching candles from provider: {e}", exc_info=True)

    # Generate simulated candle data
    sim_price = get_simulated_price(symbol)
    if not sim_price:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Historical data not available"
        )

    # Generate fake candles
    import random
    from zoneinfo import ZoneInfo

    base_price = sim_price["close"]
    candles = []

    # Indian Standard Time timezone
    IST = ZoneInfo("Asia/Kolkata")

    # Parse dates - handle ISO 8601 format
    try:
        # Try full ISO 8601 format first
        if 'T' in from_date:
            from_datetime = datetime.fromisoformat(from_date.replace('Z', '+00:00'))
            # Convert to IST for market hours calculation
            from_datetime = from_datetime.astimezone(IST)
        else:
            from_datetime = datetime.strptime(from_date, "%Y-%m-%d")
            from_datetime = from_datetime.replace(tzinfo=IST)

        if 'T' in to_date:
            to_datetime = datetime.fromisoformat(to_date.replace('Z', '+00:00'))
            # Convert to IST for market hours calculation
            to_datetime = to_datetime.astimezone(IST)
        else:
            to_datetime = datetime.strptime(to_date, "%Y-%m-%d")
            to_datetime = to_datetime.replace(tzinfo=IST)
    except Exception as e:
        logger.error(f"Error parsing dates: {e}")
        # Fallback to simple date parsing
        from_date_str = from_date.split('T')[0] if 'T' in from_date else from_date
        to_date_str = to_date.split('T')[0] if 'T' in to_date else to_date
        from_datetime = datetime.strptime(from_date_str, "%Y-%m-%d").replace(tzinfo=IST)
        to_datetime = datetime.strptime(to_date_str, "%Y-%m-%d").replace(tzinfo=IST)

    # Determine time delta based on interval
    if interval in ['1m', 'ONE_MINUTE']:
        delta = timedelta(minutes=1)
        is_intraday = True
    elif interval in ['5m', 'FIVE_MINUTE']:
        delta = timedelta(minutes=5)
        is_intraday = True
    elif interval in ['15m', 'FIFTEEN_MINUTE']:
        delta = timedelta(minutes=15)
        is_intraday = True
    elif interval in ['30m', 'THIRTY_MINUTE']:
        delta = timedelta(minutes=30)
        is_intraday = True
    elif interval in ['1h', 'ONE_HOUR']:
        delta = timedelta(hours=1)
        is_intraday = True
    else:  # 1d, ONE_DAY, or any other
        delta = timedelta(days=1)
        is_intraday = False

    # For daily intervals, start at midnight
    if not is_intraday:
        current = from_datetime.replace(hour=0, minute=0, second=0, microsecond=0)
        end = to_datetime.replace(hour=23, minute=59, second=59)
    else:
        # For intraday, start at market open (9:00 AM IST)
        current = from_datetime.replace(hour=9, minute=0, second=0, microsecond=0)
        end = to_datetime

    # Generate candles
    while current <= end:
        # Skip weekends for all intervals
        if current.weekday() >= 5:
            if is_intraday:
                current += delta
            else:
                current += timedelta(days=1)
            continue

        # For intraday intervals, filter trading hours (9 AM to 11:30 PM IST)
        if is_intraday:
            hour = current.hour
            minute = current.minute
            # Skip non-trading hours (before 9 AM or after 11:30 PM)
            if hour < 9 or hour > 23 or (hour == 23 and minute > 30):
                current += delta
                continue

        # Generate candle data
        variation = random.uniform(-0.02, 0.02)
        open_price = base_price * (1 + variation)
        high_price = open_price * (1 + random.uniform(0, 0.015))
        low_price = open_price * (1 - random.uniform(0, 0.015))
        close_price = open_price * (1 + random.uniform(-0.01, 0.01))

        candles.append({
            "timestamp": current.isoformat(),  # Full ISO timestamp
            "open": round(open_price, 2),
            "high": round(high_price, 2),
            "low": round(low_price, 2),
            "close": round(close_price, 2),
            "volume": random.randint(1000, 10000) if is_intraday else random.randint(50000, 200000)
        })

        base_price = close_price
        current += delta

    return {
        "symbol": symbol,
        "interval": interval,
        "fromDate": from_date,
        "toDate": to_date,
        "candles": candles,
        "source": "simulated"
    }


@router.get("/status")
async def get_market_status():
    """
    Get current market status with per-exchange trading hours.

    Returns whether each exchange market is open, data source, and connection status.
    """
    from app.core.trading_engine import get_trading_engine, EXCHANGE_TRADING_HOURS

    market_data_manager = get_market_data_manager()
    trading_engine = get_trading_engine()

    ist = timezone(timedelta(hours=5, minutes=30))
    now = datetime.now(ist)

    # Check data source
    has_live_data = len(market_data_manager._latest_prices) > 0

    # Per-exchange status
    exchanges = {}
    any_open = False
    for exchange_name in EXCHANGE_TRADING_HOURS:
        status = trading_engine.is_market_open(exchange_name)
        exchanges[exchange_name] = {
            "isOpen": status["is_open"],
            "reason": status["reason"],
            "hours": status["hours"],
            "adminClosed": status.get("admin_closed", False),
        }
        if status["is_open"]:
            any_open = True

    return {
        "isMarketOpen": any_open,
        "currentTime": now.isoformat(),
        "exchanges": exchanges,
        "dataSource": "live" if has_live_data else "simulated",
        "zerodhaConfigured": settings.is_zerodha_configured,
        "cachedInstruments": len(market_data_manager._latest_prices),
        "tradingDay": now.weekday() < 5
    }
