"""
Zerodha Kite Connect Provider Implementation

Implements market data and WebSocket streaming using Zerodha's Kite Connect API.
Official SDK: pykiteconnect
Documentation: https://kite.trade/docs/connect/v3/
"""

import asyncio
import logging
from datetime import datetime, timedelta
from decimal import Decimal
from typing import Dict, List, Optional

from kiteconnect import KiteConnect, KiteTicker

from app.core.market_provider import (
    CandleData,
    Exchange,
    ExchangeConfig,
    EXCHANGE_CONFIGS,
    InstrumentSpec,
    MarketDataProvider,
    MarketTick,
    SubscriptionMode,
    WebSocketProvider,
)
from app.core.config import settings
from app.core.contract_roll import is_preferred_expiry, pick_active_contract

logger = logging.getLogger(__name__)


# ============================================================================
# MCX Contract Specifications (Real Market Sizes)
# ============================================================================
# MCX contract multipliers - represents units of the quoted price per contract
#
# IMPORTANT: The multiplier should be (contract size) / (price quote unit)
# - GOLD: 1 kg contract, price per 10g → 100g/10g = 10 units × 10 = 100
# - SILVER: 30 kg contract, price per kg → 30 kg/1kg = 30 units
# - CRUDEOIL: 100 barrels contract, price per barrel → 100 units
#
# Source: https://www.mcxindia.com/market-data/live-market-data
# Users can trade fractional lots (e.g., 0.1, 0.25) to reduce capital requirements
MCX_CONTRACT_SIZES = {
    # Precious Metals (GOLD prices are per 10g, SILVER prices are per kg)
    "GOLD": 100,      # 1 kg contract, price per 10g → 100 units of 10g
    "GOLDM": 10,      # 100g contract, price per 10g → 10 units of 10g
    "GOLDPETAL": 1,   # 1g contract, price per 1g → 1 unit
    "SILVER": 30,     # 30 kg contract, price per kg → 30 units
    "SILVERM": 5,     # 5 kg contract, price per kg → 5 units
    "SILVERMIC": 1,   # 1 kg contract, price per kg → 1 unit

    # Energy (prices are per barrel/mmBtu)
    "CRUDEOIL": 100,  # 100 barrels per contract
    "CRUDEOILM": 10,  # 10 barrels per contract (mini)
    "NATURALGAS": 1250,   # 1250 mmBtu per contract
    "NATURALGASM": 250,   # 250 mmBtu per contract (mini)

    # Base Metals (prices are per kg for most)
    "COPPER": 2500,       # 2.5 MT contract, price per kg → 2500 kg
    "ZINC": 5000,         # 5 MT contract, price per kg → 5000 kg
    "LEAD": 5000,         # 5 MT contract, price per kg → 5000 kg
    "NICKEL": 1500,       # 1.5 MT contract, price per kg → 1500 kg
    "ALUMINI": 1000,      # 1 MT contract, price per kg → 1000 kg
    "ALUMINIUM": 5000,    # 5 MT contract, price per kg → 5000 kg

    # Agri Commodities
    "COTTON": 25,         # 25 bales per contract
    "COTTONOIL": 10,      # 10 MT contract, price per 10 kg → 1000 units
    "KAPAS": 200,         # 20 quintals = 200 units of 10 kg
    "CARDAMOM": 100,      # 100 kg per contract
    "MENTHAOIL": 360,     # 360 kg per contract
    "CRUDPALMOIL": 10,    # 10 MT contract, price per 10 kg
    "RBDPMOLEIN": 10,     # 10 MT contract
    "CASTORSEED": 10,     # 10 MT contract
    "GUARSEED": 10,       # 10 MT contract
    "GUARGUM": 10,        # 10 MT contract
    "SOYBEAN": 100,       # 100 quintals per contract
    "SOYBEANM": 10,       # 10 MT contract (mini)
    "SYBEANOIL": 10,      # 10 MT contract
    "RMSEED": 10,         # 10 MT contract
    "REFINING": 10,       # 10 MT contract
    "PEPPER": 1,          # 1 MT contract
    "JEERA": 3,           # 3 MT contract
    "TURMERIC": 10000,  # 100 quintals = 10000 kg
    "CORIANDER": 1000,  # 1 MT = 1000 kg
    "DHANIYA": 10000,  # 100 quintals = 10000 kg
    "ELECDMBL": 1,  # 1 MW (electricity double)
}


# ============================================================================
# NFO Contract Specifications
# ============================================================================
# Index underlyings for NFO futures and options
NFO_INDEX_UNDERLYINGS = ["NIFTY", "BANKNIFTY", "FINNIFTY", "MIDCPNIFTY"]

# Top 30 stocks for F&O trading (by liquidity and market cap)
NFO_STOCK_FUTURES = [
    "RELIANCE", "TCS", "HDFCBANK", "INFY", "ICICIBANK",
    "HINDUNILVR", "SBIN", "BHARTIARTL", "KOTAKBANK", "ITC",
    "LT", "AXISBANK", "ASIANPAINT", "MARUTI", "BAJFINANCE",
    "TITAN", "SUNPHARMA", "TATAMOTORS", "WIPRO", "HCLTECH",
    "ULTRACEMCO", "NTPC", "POWERGRID", "ONGC", "TATASTEEL",
    "ADANIPORTS", "HINDALCO", "JSWSTEEL", "COALINDIA", "INDUSINDBK"
]


# ============================================================================
# CDS Contract Specifications
# ============================================================================
# Major currency pairs traded on NSE CDS
CDS_CURRENCY_PAIRS = ["USDINR", "EURINR", "GBPINR", "JPYINR"]

# CDS contract sizes (lot sizes)
CDS_CONTRACT_SIZES = {
    "USDINR": 1000,    # 1000 USD per lot
    "EURINR": 1000,    # 1000 EUR per lot
    "GBPINR": 1000,    # 1000 GBP per lot
    "JPYINR": 100000,  # 100,000 JPY per lot
}


# ============================================================================
# NSE Top Stocks
# ============================================================================
# Top 50 Nifty stocks by market cap and liquidity
NSE_TOP_STOCKS = [
    "RELIANCE", "TCS", "HDFCBANK", "INFY", "ICICIBANK",
    "HINDUNILVR", "SBIN", "BHARTIARTL", "KOTAKBANK", "ITC",
    "LT", "AXISBANK", "ASIANPAINT", "MARUTI", "BAJFINANCE",
    "TITAN", "SUNPHARMA", "TATAMOTORS", "WIPRO", "HCLTECH",
    "ULTRACEMCO", "NTPC", "POWERGRID", "ONGC", "TATASTEEL",
    "ADANIPORTS", "HINDALCO", "JSWSTEEL", "COALINDIA", "INDUSINDBK",
    "M&M", "BAJAJFINSV", "GRASIM", "NESTLEIND", "DIVISLAB",
    "TECHM", "ADANIENT", "DRREDDY", "APOLLOHOSP", "CIPLA",
    "EICHERMOT", "HEROMOTOCO", "BPCL", "BRITANNIA", "TATACONSUM",
    "HDFCLIFE", "SBILIFE", "BAJAJ-AUTO", "SHREECEM", "VEDL"
]


# ============================================================================
# Zerodha Market Data Provider (REST API)
# ============================================================================

class ZerodhaMarketProvider(MarketDataProvider):
    """
    Zerodha Kite Connect REST API implementation.

    Features:
    - Simple authentication (no TOTP!)
    - Comprehensive historical data (10 years intraday)
    - Clean, pythonic API
    - Reliable and well-documented
    """

    def __init__(self):
        super().__init__()
        self.kite: Optional[KiteConnect] = None
        self._api_key = settings.zerodha_api_key
        self._access_token = settings.zerodha_access_token

    async def authenticate(self) -> bool:
        """
        Authenticate with Zerodha Kite Connect.

        Much simpler than AngelOne:
        - No TOTP required
        - No token refresh needed
        - Access token is long-lived
        """
        try:
            if not self._api_key or not self._access_token:
                logger.error("Zerodha credentials not configured")
                return False

            # Initialize Kite Connect SDK
            self.kite = KiteConnect(api_key=self._api_key)
            self.kite.set_access_token(self._access_token)

            # Verify authentication by fetching profile
            profile = await asyncio.to_thread(self.kite.profile)

            self._authenticated = True
            logger.info(f"Zerodha authentication successful: {profile.get('user_name', 'Unknown')}")
            logger.info(f"User ID: {profile.get('user_id')}, Email: {profile.get('email')}")

            return True

        except Exception as e:
            logger.error(f"Zerodha authentication failed: {e}")
            self._authenticated = False
            return False

    async def get_instruments(self, exchanges: List[Exchange] = None) -> Dict[str, InstrumentSpec]:
        """
        Fetch instruments from multiple exchanges.

        Args:
            exchanges: List of exchanges to fetch (defaults to [MCX] for backward compatibility)

        Returns:
            Dictionary mapping exchange-qualified symbol -> InstrumentSpec
            for all requested exchanges
        """
        try:
            if not self.kite:
                logger.error("Kite client not initialized")
                return {}

            # Default to MCX for backward compatibility
            if exchanges is None:
                exchanges = [Exchange.MCX]

            all_instruments = {}

            for exchange in exchanges:
                # Check if exchange is enabled
                config = EXCHANGE_CONFIGS.get(exchange)
                if not config or not config.enabled:
                    logger.info(f"Skipping disabled exchange: {exchange.value}")
                    continue

                # Check cache first
                cache_key = exchange.value
                if cache_key in self._instruments_cache:
                    logger.info(f"Using cached instruments for {exchange.value}")
                    for spec in self._instruments_cache[cache_key].values():
                        all_instruments[f"{spec.exchange}:{spec.symbol}"] = spec
                    continue

                # Fetch instruments from Zerodha
                logger.info(f"Fetching {exchange.value} instrument master from Zerodha...")
                raw_instruments = await asyncio.to_thread(self.kite.instruments, exchange.value)

                logger.info(f"Received {len(raw_instruments)} total instruments from {exchange.value}")

                # Filter by allowed instrument types
                filtered = [
                    inst for inst in raw_instruments
                    if inst.get('instrument_type') in config.instrument_types
                ]

                logger.info(f"Filtered to {len(filtered)} instruments matching types {config.instrument_types}")

                # Apply exchange-specific filtering
                if exchange == Exchange.NSE:
                    filtered = self._filter_top_stocks(filtered, config.max_instruments)
                elif exchange == Exchange.NFO:
                    filtered = self._filter_nfo_instruments(filtered, config.max_instruments)
                elif exchange == Exchange.MCX:
                    filtered = self._filter_mcx_instruments(filtered, config.max_instruments)
                elif exchange == Exchange.CDS:
                    filtered = self._filter_cds_instruments(filtered, config.max_instruments)
                else:
                    # Fallback: just limit by count
                    filtered = filtered[:config.max_instruments]

                # Convert to InstrumentSpec
                instruments = {}
                for inst in filtered:
                    symbol_key = self._extract_symbol(inst, exchange)
                    if not symbol_key:
                        continue

                    # Skip if we already have this symbol (prefer nearest expiry)
                    if symbol_key in instruments:
                        if not self._should_replace_instrument(instruments[symbol_key], inst):
                            continue

                    # Create InstrumentSpec
                    spec = self._to_instrument_spec(inst, exchange, config)
                    instruments[symbol_key] = spec
                    logger.debug(f"Added {symbol_key}: {inst['tradingsymbol']} (token: {inst['instrument_token']})")

                # Cache the results
                self._instruments_cache[cache_key] = instruments

                logger.info(f"Fetched {len(instruments)} {exchange.value} instruments")
                logger.info(f"Symbols: {', '.join(list(instruments.keys())[:10])}{'...' if len(instruments) > 10 else ''}")

                # Add to all_instruments
                for spec in instruments.values():
                    all_instruments[f"{spec.exchange}:{spec.symbol}"] = spec

            return all_instruments

        except Exception as e:
            logger.error(f"Error fetching Zerodha instruments: {e}")
            import traceback
            logger.error(traceback.format_exc())
            return {}

    def _extract_symbol(self, inst: Dict, exchange: Exchange) -> str:
        """Extract base symbol from Zerodha trading symbol"""
        import re

        tradingsymbol = inst['tradingsymbol']
        instrument_type = inst.get('instrument_type', '')

        if exchange == Exchange.MCX or exchange == Exchange.CDS:
            # For futures: Remove date and FUT suffix (e.g., "GOLD26FEBFUT" -> "GOLD")
            symbol = re.sub(r'\d{2}[A-Z]{3}(FUT)?\d{0,4}$', '', tradingsymbol)
            return symbol.strip()

        elif exchange == Exchange.NSE:
            # For equities: Use tradingsymbol as-is (e.g., "RELIANCE", "TCS")
            return tradingsymbol

        elif exchange == Exchange.NFO:
            # For derivatives: Extract underlying symbol
            # Examples: "NIFTY26FEB25000CE" -> "NIFTY", "BANKNIFTY26FEB50000PE" -> "BANKNIFTY"
            # For futures: "NIFTY26FEBFUT" -> "NIFTY"
            if instrument_type == "FUT":
                symbol = re.sub(r'\d{2}[A-Z]{3}FUT$', '', tradingsymbol)
            else:  # CE or PE
                symbol = re.sub(r'\d{2}[A-Z]{3}\d+[CP]E$', '', tradingsymbol)
            return symbol.strip()

        return tradingsymbol

    def _should_replace_instrument(self, existing: InstrumentSpec, new_inst: Dict) -> bool:
        """Whether the new contract should replace the existing one as the ACTIVE
        contract for this symbol.

        Not simply "nearest expiry": near expiry, liquidity rolls to the next
        series, so we roll off the near-month a few days before it expires and
        never select an expired contract (see app/core/contract_roll.py).
        """
        new_expiry = None
        if new_inst.get('expiry'):
            try:
                if isinstance(new_inst['expiry'], str):
                    new_expiry = datetime.strptime(new_inst['expiry'], '%Y-%m-%d')
                else:
                    new_expiry = datetime.combine(new_inst['expiry'], datetime.min.time())
            except Exception:
                pass

        return is_preferred_expiry(new_expiry, existing.expiry, datetime.now())

    def _to_instrument_spec(self, inst: Dict, exchange: Exchange, config: ExchangeConfig) -> InstrumentSpec:
        """Convert Zerodha instrument dict to InstrumentSpec"""
        # Parse expiry date
        expiry = None
        if inst.get('expiry'):
            try:
                if isinstance(inst['expiry'], str):
                    expiry = datetime.strptime(inst['expiry'], '%Y-%m-%d')
                else:
                    expiry = datetime.combine(inst['expiry'], datetime.min.time())
            except:
                pass

        symbol_key = self._extract_symbol(inst, exchange)

        # Calculate multiplier based on exchange
        # For MCX: Use real contract sizes (e.g., ALUMINI = 5000 kg)
        #         Users can trade fractional lots (0.1, 0.25) to reduce capital requirements
        # For NFO/NSE/CDS: Use lot_size (e.g., NIFTY lot = 65 units)
        if exchange == Exchange.MCX:
            multiplier = MCX_CONTRACT_SIZES.get(symbol_key, inst['lot_size'])
        else:
            # For equity derivatives, lot_size IS the multiplier
            multiplier = inst['lot_size']

        return InstrumentSpec(
            symbol=symbol_key,
            exchange=inst['exchange'],
            name=inst['name'],
            token=str(inst['instrument_token']),
            instrument_token=inst['instrument_token'],
            lot_size=inst['lot_size'],
            tick_size=Decimal(str(inst['tick_size'])),
            multiplier=multiplier,
            expiry=expiry,
            instrument_type=inst.get('instrument_type', 'FUT')
        )

    def _filter_top_stocks(self, instruments: List[Dict], max_count: int) -> List[Dict]:
        """
        Filter NSE to top stocks using predefined NSE_TOP_STOCKS list.

        Prioritizes stocks in our curated list for better liquidity and relevance.
        """
        # First, collect instruments matching our top stocks list
        top_stocks = []
        other_stocks = []

        for inst in instruments:
            symbol = inst.get('tradingsymbol', '')
            if symbol in NSE_TOP_STOCKS:
                top_stocks.append(inst)
            else:
                other_stocks.append(inst)

        logger.info(f"NSE filtering: {len(top_stocks)} top stocks, {len(other_stocks)} others")

        # Prioritize top stocks, then fill with others up to max_count
        result = top_stocks[:max_count]
        remaining_slots = max_count - len(result)

        if remaining_slots > 0:
            result.extend(other_stocks[:remaining_slots])

        return result

    def _filter_monthly_contracts(self, instruments: List[Dict], max_count: int) -> List[Dict]:
        """Filter NFO to monthly contracts only (avoid weekly options overload)"""
        # Filter out weekly contracts (they typically have specific naming patterns)
        # For now, just limit by count
        # In production, you'd filter by expiry day (monthly = last Thursday)
        return instruments[:max_count]

    def _filter_mcx_instruments(self, instruments: List[Dict], max_count: int) -> List[Dict]:
        """
        Filter MCX instruments to prioritize known commodities from MCX_CONTRACT_SIZES.

        This ensures all actively traded MCX commodities are captured,
        not just the first N instruments from the master file.
        """
        # Priority commodities (most traded)
        PRIORITY_COMMODITIES = [
            "GOLD", "GOLDM", "GOLDPETAL",
            "SILVER", "SILVERM", "SILVERMIC",
            "CRUDEOIL", "CRUDEOILM",
            "NATURALGAS", "NATURALGASM",
            "COPPER", "ZINC", "LEAD", "NICKEL", "ALUMINIUM", "ALUMINI",
            "COTTON", "MENTHAOIL",
        ]

        # Organize instruments by extracted symbol
        symbol_instruments = {}
        for inst in instruments:
            symbol = self._extract_symbol(inst, Exchange.MCX)
            if not symbol:
                continue
            if symbol not in symbol_instruments:
                symbol_instruments[symbol] = []
            symbol_instruments[symbol].append(inst)

        logger.info(f"MCX filtering: Found {len(symbol_instruments)} unique symbols")

        # Build result: priority commodities first, then others
        result = []

        # Add priority commodities — the ACTIVE contract for each (rolls off the
        # near-month a few days before expiry, not blindly the nearest expiry).
        for symbol in PRIORITY_COMMODITIES:
            if symbol in symbol_instruments:
                active = pick_active_contract(symbol_instruments[symbol], datetime.now())
                if active:
                    result.append(active)
                    logger.debug(f"  Added priority: {symbol}")

        # Add remaining known commodities from MCX_CONTRACT_SIZES
        for symbol in MCX_CONTRACT_SIZES.keys():
            if symbol not in PRIORITY_COMMODITIES and symbol in symbol_instruments:
                active = pick_active_contract(symbol_instruments[symbol], datetime.now())
                if active:
                    result.append(active)

        # Add any other commodities up to max_count
        added_symbols = {self._extract_symbol(inst, Exchange.MCX) for inst in result}
        for symbol, insts in symbol_instruments.items():
            if len(result) >= max_count:
                break
            if symbol not in added_symbols:
                active = pick_active_contract(insts, datetime.now())
                if active:
                    result.append(active)

        logger.info(f"MCX filtering: Selected {len(result)} instruments")
        return result[:max_count]

    def _filter_cds_instruments(self, instruments: List[Dict], max_count: int) -> List[Dict]:
        """
        Filter CDS instruments to include only major currency pairs.
        """
        # Filter to only include known currency pairs
        filtered = [
            inst for inst in instruments
            if self._extract_symbol(inst, Exchange.CDS) in CDS_CURRENCY_PAIRS
        ]

        logger.info(f"CDS filtering: {len(filtered)} currency pairs from {len(instruments)} total")

        return filtered[:max_count]

    def _filter_nfo_instruments(self, instruments: List[Dict], max_count: int) -> List[Dict]:
        """
        Filter NFO instruments intelligently:
        - Index Futures: NIFTY, BANKNIFTY, FINNIFTY, MIDCPNIFTY
        - Index Options: Near-month CE/PE for indices (limited strikes)
        - Stock Futures: Top 30 stocks
        - Stock Options: Near-month CE/PE for top stocks (limited strikes)
        """
        from datetime import datetime, timedelta

        # Get current date for expiry filtering
        now = datetime.now()

        # Find near-month expiry (within next 45 days)
        max_expiry = now + timedelta(days=45)

        index_futures = []
        index_options = []
        stock_futures = []
        stock_options = []

        for inst in instruments:
            symbol = self._extract_symbol(inst, Exchange.NFO)
            inst_type = inst.get('instrument_type', '')

            # Parse expiry date
            expiry = None
            if inst.get('expiry'):
                try:
                    if isinstance(inst['expiry'], str):
                        expiry = datetime.strptime(inst['expiry'], '%Y-%m-%d')
                    else:
                        expiry = datetime.combine(inst['expiry'], datetime.min.time())
                except:
                    pass

            # Skip expired or far-dated contracts
            if expiry and (expiry < now or expiry > max_expiry):
                continue

            # Categorize instruments
            if symbol in NFO_INDEX_UNDERLYINGS:
                if inst_type == 'FUT':
                    index_futures.append(inst)
                elif inst_type in ('CE', 'PE'):
                    index_options.append(inst)
            elif symbol in NFO_STOCK_FUTURES:
                if inst_type == 'FUT':
                    stock_futures.append(inst)
                elif inst_type in ('CE', 'PE'):
                    stock_options.append(inst)

        # Log filtering results
        logger.info(f"NFO filtering: {len(index_futures)} index futures, {len(index_options)} index options, "
                   f"{len(stock_futures)} stock futures, {len(stock_options)} stock options")

        # Combine with priority: Index Futures > Index Options > Stock Futures > Stock Options
        result = []
        result.extend(index_futures)
        result.extend(index_options[:50])  # Limit index options to 50
        result.extend(stock_futures)
        result.extend(stock_options[:50])  # Limit stock options to 50

        return result[:max_count]

    async def get_quote(self, exchange: str, token: str) -> Optional[MarketTick]:
        """
        Get real-time quote for an instrument.

        Zerodha's quote API is cleaner than AngelOne - returns JSON directly.
        """
        try:
            if not self.kite:
                logger.error("Kite client not initialized")
                return None

            # Construct instrument key (format: EXCHANGE:TOKEN or EXCHANGE:SYMBOL)
            instrument_key = f"{exchange}:{token}"

            # Fetch quote
            quote_data = await asyncio.to_thread(self.kite.quote, [instrument_key])

            if not quote_data or instrument_key not in quote_data:
                logger.warning(f"No quote data for {instrument_key}")
                return None

            data = quote_data[instrument_key]
            ohlc = data.get('ohlc', {})

            # Create MarketTick
            market_tick = MarketTick(
                token=str(data.get('instrument_token', token)),
                exchange=exchange,
                symbol=token,  # Will be updated to human-readable symbol by caller
                ltp=data.get('last_price', 0),
                volume=data.get('volume', 0),
                open=ohlc.get('open', 0),
                high=ohlc.get('high', 0),
                low=ohlc.get('low', 0),
                close=ohlc.get('close', 0),
                total_buy_qty=data.get('buy_quantity', 0),
                total_sell_qty=data.get('sell_quantity', 0),
                avg_price=data.get('average_price', 0),
                oi=data.get('oi', 0),
                timestamp=datetime.now()
            )

            return market_tick

        except Exception as e:
            logger.error(f"Error fetching quote for {exchange}:{token}: {e}")
            return None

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

        Zerodha provides UP TO 10 YEARS of intraday data (bundled in subscription).
        This is a huge improvement over AngelOne's 30-day limit.
        """
        try:
            if not self.kite:
                logger.error("Kite client not initialized")
                return []

            # Map interval to Zerodha format
            INTERVAL_MAP = {
                'ONE_MINUTE': 'minute',
                'FIVE_MINUTE': '5minute',
                'FIFTEEN_MINUTE': '15minute',
                'THIRTY_MINUTE': '30minute',
                'ONE_HOUR': '60minute',
                'ONE_DAY': 'day',
                '1m': 'minute',
                '5m': '5minute',
                '15m': '15minute',
                '30m': '30minute',
                '1h': '60minute',
                '1d': 'day'
            }

            kite_interval = INTERVAL_MAP.get(interval, interval)

            # Parse instrument token (Zerodha uses integer tokens)
            if token.isdigit():
                instrument_token = int(token)
            else:
                # Try to resolve symbol to token
                instruments = await self.get_instruments(exchange)
                inst = instruments.get(token.upper())
                if inst:
                    instrument_token = int(inst.token)
                else:
                    logger.error(f"Cannot resolve symbol {token} to instrument token")
                    return []

            # Parse dates and convert UTC to IST (Zerodha expects IST naive datetimes)
            # IST = UTC + 5:30
            IST_OFFSET = timedelta(hours=5, minutes=30)

            try:
                # Try ISO 8601 format first (from frontend): "2026-01-08T05:56:47.159Z"
                # The Z suffix indicates UTC, so we need to convert to IST
                iso_dt = datetime.fromisoformat(from_date.replace('Z', '+00:00'))
                # Convert UTC to IST and strip timezone for Zerodha
                from_dt = (iso_dt.replace(tzinfo=None) + IST_OFFSET)
            except Exception as e:
                logger.debug(f"ISO format parsing failed for {from_date}: {e}, trying strptime")
                try:
                    from_dt = datetime.strptime(from_date, '%Y-%m-%d %H:%M')
                except Exception as e2:
                    logger.debug(f"strptime %Y-%m-%d %H:%M failed: {e2}, trying %Y-%m-%d")
                    from_dt = datetime.strptime(from_date, '%Y-%m-%d')

            try:
                # Try ISO 8601 format first (from frontend): "2026-01-09T05:56:47.163Z"
                # The Z suffix indicates UTC, so we need to convert to IST
                iso_dt = datetime.fromisoformat(to_date.replace('Z', '+00:00'))
                # Convert UTC to IST and strip timezone for Zerodha
                to_dt = (iso_dt.replace(tzinfo=None) + IST_OFFSET)
            except Exception as e:
                logger.debug(f"ISO format parsing failed for {to_date}: {e}, trying strptime")
                try:
                    to_dt = datetime.strptime(to_date, '%Y-%m-%d %H:%M')
                except Exception as e2:
                    logger.debug(f"strptime %Y-%m-%d %H:%M failed: {e2}, trying %Y-%m-%d")
                    to_dt = datetime.strptime(to_date, '%Y-%m-%d')

            # Fetch historical data
            logger.info(f"Fetching candles: token={instrument_token}, interval={kite_interval}")
            logger.info(f"  from_dt: {from_dt} (type={type(from_dt).__name__}, tzinfo={getattr(from_dt, 'tzinfo', None)})")
            logger.info(f"  to_dt: {to_dt} (type={type(to_dt).__name__}, tzinfo={getattr(to_dt, 'tzinfo', None)})")

            candles_raw = await asyncio.to_thread(
                self.kite.historical_data,
                instrument_token,
                from_dt,
                to_dt,
                kite_interval
            )

            # Convert to CandleData objects
            candles = [
                CandleData(
                    timestamp=candle['date'].isoformat(),
                    open=candle['open'],
                    high=candle['high'],
                    low=candle['low'],
                    close=candle['close'],
                    volume=candle.get('volume', 0)
                )
                for candle in candles_raw
            ]

            logger.info(f"Fetched {len(candles)} candles from Zerodha")
            return candles

        except Exception as e:
            import traceback
            logger.error(f"Error fetching candles from Zerodha: {e}")
            logger.error(f"Full traceback:\n{traceback.format_exc()}")
            return []

    async def close(self):
        """Clean up resources"""
        self.kite = None
        self._authenticated = False
        logger.info("Zerodha market provider closed")


# ============================================================================
# Zerodha WebSocket Provider
# ============================================================================

class ZerodhaWebSocketProvider(WebSocketProvider):
    """
    Zerodha KiteTicker WebSocket implementation.

    Features:
    - Clean JSON-based ticks (no binary parsing!)
    - Auto-reconnect built-in
    - Up to 3000 instruments per connection
    - Industry-leading stability
    """

    def __init__(self):
        super().__init__()
        self.ticker: Optional[KiteTicker] = None
        self._api_key = settings.zerodha_api_key
        self._access_token = settings.zerodha_access_token
        self._subscribed_tokens: Dict[int, str] = {}  # token -> exchange-qualified symbol
        self._pending_subscriptions: List[str] = []
        self._loop: Optional[asyncio.AbstractEventLoop] = None
        self._instruments_cache: Optional[Dict[str, any]] = None  # Cache instruments

    async def connect(self) -> bool:
        """
        Connect to Zerodha WebSocket.

        The KiteTicker SDK runs in a separate thread, so we need to bridge
        it with our asyncio event loop.
        """
        try:
            if not self._api_key or not self._access_token:
                logger.error("Zerodha credentials not configured")
                return False

            # Store event loop reference for callbacks
            self._loop = asyncio.get_event_loop()

            # Initialize KiteTicker
            self.ticker = KiteTicker(
                api_key=self._api_key,
                access_token=self._access_token
            )

            # Set callbacks
            self.ticker.on_connect = self._on_connect_callback
            self.ticker.on_ticks = self._on_ticks_callback
            self.ticker.on_close = self._on_close_callback
            self.ticker.on_error = self._on_error_callback

            # Connect in background thread
            logger.info("Connecting to Zerodha WebSocket...")
            await asyncio.to_thread(self.ticker.connect, threaded=True)

            # Wait for connection (max 5 seconds)
            for i in range(50):
                if self._connected:
                    logger.info("Zerodha WebSocket connected successfully")
                    return True
                await asyncio.sleep(0.1)

            logger.error("Zerodha WebSocket connection timeout")
            return False

        except Exception as e:
            logger.error(f"Error connecting to Zerodha WebSocket: {e}")
            return False

    def _on_connect_callback(self, ws, response):
        """
        Callback when WebSocket connects.

        This runs in the ticker's thread, so we need to schedule async callbacks.
        """
        logger.info(f"Zerodha WebSocket connection established: {response}")
        self._connected = True

        # Invoke on_connect callback if set
        if self.on_connect:
            if self._loop:
                asyncio.run_coroutine_threadsafe(self._invoke_callback(self.on_connect), self._loop)

        # Subscribe to pending symbols
        if self._pending_subscriptions:
            logger.info(f"Subscribing to {len(self._pending_subscriptions)} pending symbols")
            asyncio.run_coroutine_threadsafe(
                self.subscribe(self._pending_subscriptions),
                self._loop
            )
            self._pending_subscriptions.clear()

    def _on_ticks_callback(self, ws, ticks):
        """
        Callback when ticks received.

        This is where Zerodha shines - clean JSON ticks, no binary parsing needed!
        """
        for tick in ticks:
            try:
                # Extract tick data (Zerodha provides clean JSON structure)
                token = tick.get('instrument_token')
                if not token:
                    continue

                # Resolve token to symbol - CRITICAL for proper broadcast matching
                symbol = self._subscribed_tokens.get(token)

                if not symbol:
                    logger.warning(f"Received tick for unsubscribed token: {token}")
                    logger.debug(f"Subscribed tokens: {list(self._subscribed_tokens.keys())[:5]}...")
                    continue

                # Extract bid/ask from depth data (Zerodha provides market depth)
                depth = tick.get('depth', {})
                buy_orders = depth.get('buy', [])
                sell_orders = depth.get('sell', [])

                # Get best bid/ask (first level of depth)
                bid_price = buy_orders[0].get('price', 0) if buy_orders else 0
                ask_price = sell_orders[0].get('price', 0) if sell_orders else 0
                bid_qty = buy_orders[0].get('quantity', 0) if buy_orders else 0
                ask_qty = sell_orders[0].get('quantity', 0) if sell_orders else 0

                # Fallback: Calculate bid/ask from LTP if depth not available
                ltp = tick.get('last_price', 0)
                if not bid_price and ltp > 0:
                    bid_price = ltp * 0.9995  # 0.05% below LTP
                if not ask_price and ltp > 0:
                    ask_price = ltp * 1.0005  # 0.05% above LTP

                # Create MarketTick with proper symbol name
                market_tick = MarketTick(
                    token=str(token),
                    exchange="MCX",  # Default to MCX for now
                    symbol=symbol,  # Human-readable symbol like "GOLD", not token
                    ltp=ltp,
                    volume=tick.get('volume', 0),
                    open=tick.get('ohlc', {}).get('open', 0),
                    high=tick.get('ohlc', {}).get('high', 0),
                    low=tick.get('ohlc', {}).get('low', 0),
                    close=tick.get('ohlc', {}).get('close', 0),
                    total_buy_qty=tick.get('buy_quantity', 0),
                    total_sell_qty=tick.get('sell_quantity', 0),
                    avg_price=tick.get('average_price', 0),
                    bid=bid_price,
                    ask=ask_price,
                    bid_qty=bid_qty,
                    ask_qty=ask_qty,
                    oi=tick.get('oi', 0),
                    timestamp=datetime.now()
                )

                logger.debug(f"Tick: {symbol} @ ₹{market_tick.ltp}")

                # Invoke on_tick callback
                if self.on_tick:
                    if self._loop:
                        asyncio.run_coroutine_threadsafe(
                            self._invoke_tick_callback(market_tick),
                            self._loop
                        )

            except Exception as e:
                logger.error(f"Error parsing Zerodha tick: {e}")

    def _on_close_callback(self, ws, code, reason):
        """Callback when WebSocket closes"""
        logger.warning(f"Zerodha WebSocket closed: code={code}, reason={reason}")
        self._connected = False

        if self.on_disconnect:
            if self._loop:
                asyncio.run_coroutine_threadsafe(
                    self._invoke_callback(self.on_disconnect),
                    self._loop
                )

    def _on_error_callback(self, ws, code, reason):
        """Callback on WebSocket error"""
        logger.error(f"Zerodha WebSocket error: code={code}, reason={reason}")

        if self.on_error:
            error = Exception(f"WebSocket error: {code} - {reason}")
            if self._loop:
                asyncio.run_coroutine_threadsafe(
                    self._invoke_error_callback(error),
                    self._loop
                )

    async def _invoke_callback(self, callback):
        """Helper to invoke callback safely"""
        try:
            if asyncio.iscoroutinefunction(callback):
                await callback()
            else:
                callback()
        except Exception as e:
            logger.error(f"Error in callback: {e}")

    async def _invoke_tick_callback(self, tick: MarketTick):
        """Helper to invoke tick callback safely"""
        try:
            if asyncio.iscoroutinefunction(self.on_tick):
                await self.on_tick(tick)
            else:
                self.on_tick(tick)
        except Exception as e:
            logger.error(f"Error in tick callback: {e}")

    async def _invoke_error_callback(self, error: Exception):
        """Helper to invoke error callback safely"""
        try:
            if asyncio.iscoroutinefunction(self.on_error):
                await self.on_error(error)
            else:
                self.on_error(error)
        except Exception as e:
            logger.error(f"Error in error callback: {e}")

    async def subscribe(
        self,
        symbols: List[str],
        mode: SubscriptionMode = SubscriptionMode.QUOTE
    ) -> bool:
        """
        Subscribe to symbols.

        Resolves symbols to instrument tokens and subscribes to WebSocket.
        """
        try:
            if not self.ticker:
                logger.error("Ticker not initialized")
                return False

            # If not connected yet, queue for later
            if not self._connected:
                self._pending_subscriptions.extend(symbols)
                logger.info(f"Queued {len(symbols)} symbols for subscription after connection")
                return True

            # Fetch instruments once and cache for ALL enabled exchanges
            if not self._instruments_cache:
                from app.core.providers.zerodha import ZerodhaMarketProvider
                from app.core.trading_engine import INSTRUMENTS
                from app.core.market_provider import EXCHANGE_CONFIGS

                # Use instruments from trading engine (already loaded for all exchanges)
                if INSTRUMENTS:
                    self._instruments_cache = {}
                    for full_symbol, spec in INSTRUMENTS.items():
                        # Keep exchange in the key: a stock and its derivative
                        # can share the same underlying symbol but have different tokens.
                        self._instruments_cache[full_symbol.upper()] = spec

                    logger.info(f"✓ Cached {len(self._instruments_cache)} instruments for WebSocket subscription")

                    # Log sample per exchange
                    exchanges_count = {}
                    for spec in self._instruments_cache.values():
                        exchanges_count[spec.exchange] = exchanges_count.get(spec.exchange, 0) + 1
                    logger.info(f"  Exchange breakdown: {exchanges_count}")
                else:
                    # Fallback: fetch manually for ALL enabled exchanges
                    provider = ZerodhaMarketProvider()
                    await provider.authenticate()

                    enabled_exchanges = [
                        ex for ex, cfg in EXCHANGE_CONFIGS.items()
                        if cfg.enabled
                    ]

                    self._instruments_cache = await provider.get_instruments(enabled_exchanges)
                    logger.info(f"✓ Fetched and cached {len(self._instruments_cache)} instruments for subscription")

            instruments = self._instruments_cache

            tokens = []
            for requested_symbol in symbols:
                requested_symbol = requested_symbol.upper()
                instrument = instruments.get(requested_symbol)

                if not instrument and ":" not in requested_symbol:
                    for exchange in ("MCX", "NFO", "NSE", "CDS", "BSE"):
                        instrument = instruments.get(f"{exchange}:{requested_symbol}")
                        if instrument:
                            break

                if instrument:
                    token = int(instrument.instrument_token)
                    tokens.append(token)
                    full_symbol = f"{instrument.exchange}:{instrument.symbol}"
                    self._subscribed_tokens[token] = full_symbol
                    logger.debug(f"  Mapped {requested_symbol} -> token {token}")
                else:
                    logger.warning(f"Cannot resolve symbol: {requested_symbol} (not in Zerodha master)")
                    logger.debug(f"Available symbols: {list(instruments.keys())[:10]}...")
                    continue  # Skip this symbol, don't fail entire subscription

            if not tokens:
                logger.warning("No valid tokens to subscribe")
                return False

            # Map subscription mode to KiteTicker mode
            MODE_MAP = {
                SubscriptionMode.LTP: self.ticker.MODE_LTP,
                SubscriptionMode.QUOTE: self.ticker.MODE_QUOTE,
                SubscriptionMode.FULL: self.ticker.MODE_FULL
            }

            ticker_mode = MODE_MAP.get(mode, self.ticker.MODE_QUOTE)

            # Subscribe to tokens
            await asyncio.to_thread(self.ticker.subscribe, tokens)
            await asyncio.to_thread(self.ticker.set_mode, ticker_mode, tokens)

            logger.info(f"Subscribed to {len(tokens)} Zerodha instruments in {mode.name} mode")
            logger.debug(f"Symbols: {', '.join(self._subscribed_tokens.values())}")

            return True

        except Exception as e:
            logger.error(f"Error subscribing to Zerodha WebSocket: {e}")
            return False

    async def unsubscribe(self, symbols: List[str]) -> bool:
        """Unsubscribe from symbols"""
        try:
            if not self.ticker or not self._connected:
                return False

            # Resolve symbols to tokens
            tokens = []
            for requested_symbol in symbols:
                requested_symbol = requested_symbol.upper()
                for token, sym in self._subscribed_tokens.items():
                    if sym.upper() == requested_symbol or (
                        ":" not in requested_symbol
                        and sym.rsplit(":", 1)[-1].upper() == requested_symbol
                    ):
                        tokens.append(token)

            if tokens:
                await asyncio.to_thread(self.ticker.unsubscribe, tokens)
                for token in tokens:
                    del self._subscribed_tokens[token]

                logger.info(f"Unsubscribed from {len(tokens)} Zerodha instruments")

            return True

        except Exception as e:
            logger.error(f"Error unsubscribing from Zerodha WebSocket: {e}")
            return False

    async def run(self):
        """
        Main event loop.

        KiteTicker runs in its own thread, so this is just a keep-alive.
        """
        try:
            logger.info("Zerodha WebSocket event loop started")

            while self._connected:
                await asyncio.sleep(1)

            logger.info("Zerodha WebSocket event loop ended")

        except asyncio.CancelledError:
            logger.info("Zerodha WebSocket event loop cancelled")
        except Exception as e:
            logger.error(f"Error in Zerodha WebSocket event loop: {e}")

    async def disconnect(self):
        """Disconnect from WebSocket"""
        try:
            if self.ticker:
                await asyncio.to_thread(self.ticker.close)
                self.ticker = None

            self._connected = False
            self._subscribed_tokens.clear()
            logger.info("Zerodha WebSocket disconnected")

        except Exception as e:
            logger.error(f"Error disconnecting Zerodha WebSocket: {e}")
