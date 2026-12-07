"""
ASTrade Backend API - Main Application Entry Point

This is the Supabase-based API with real-time market data from Zerodha Kite Connect.

Run with:
    uvicorn app.main:app --reload

For production:
    uvicorn app.main:app --host 0.0.0.0 --port 8000
"""

import asyncio
import logging
import os
import signal
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.core.config import settings
from app.core.mongodb import close_mongodb_connection

# Import routers
from app.routers import (
    admin_router,
    auth_router,
    deposits_router,
    withdrawals_router,
    market_router,
    orders_router,
    payments_router,
    positions_router,
    users_router,
    watchlist_router,
)
from app.routers.websocket import router as websocket_router
from app.routers.notifications import router as notifications_router
from app.routers.settings import router as settings_router
from app.routers.brokerage import router as brokerage_router
from app.routers.zerodha_admin import router as zerodha_admin_router
from app.routers.market_control import router as market_control_router
from app.routers.triggers import router as triggers_router

# Configure logging (level configurable via LOG_LEVEL env var)
_log_level = getattr(logging, os.environ.get("LOG_LEVEL", "INFO").upper(), logging.INFO)
logging.basicConfig(
    level=_log_level,
    format='%(asctime)s - %(name)s - %(levelname)s - %(message)s'
)
logger = logging.getLogger(__name__)

# Silence noisy third-party loggers
logging.getLogger("httpx").setLevel(logging.WARNING)
logging.getLogger("httpcore").setLevel(logging.WARNING)
logging.getLogger("uvicorn.access").setLevel(logging.WARNING)
logging.getLogger("websockets").setLevel(logging.WARNING)


# =============================================================================
# Helper Functions
# =============================================================================

async def load_deferred_instruments(market_provider, ws_provider, exchanges):
    """
    Load deferred-priority instruments in the background.

    This function runs after server startup to load NSE, NFO, CDS instruments
    without blocking the initial startup.
    """
    try:
        # Wait 5 seconds to let priority 1 exchanges stabilize
        await asyncio.sleep(5)

        logger.info(f"Loading deferred instruments for: {[ex.value for ex in exchanges]}")

        instruments_p2 = await market_provider.get_instruments(exchanges)
        logger.info(f"✓ Loaded {len(instruments_p2)} deferred instruments")

        # Update global INSTRUMENTS dict
        from app.core.trading_engine import INSTRUMENTS

        for symbol, spec in instruments_p2.items():
            INSTRUMENTS[f"{spec.exchange}:{symbol}"] = spec

        logger.info(f"✓ Total instruments after deferred load: {len(INSTRUMENTS)}")

        # Subscribe to new instruments in WebSocket (if connected)
        if ws_provider and ws_provider.is_connected:
            # CRITICAL FIX: Clear the WebSocket provider's instrument cache
            # so it re-populates from the updated INSTRUMENTS dict (now includes NFO)
            ws_provider._instruments_cache = {}
            logger.info("✓ Cleared WebSocket provider cache for re-population with NFO instruments")

            # CRITICAL FIX: Update MarketDataManager with new instrument mappings
            # so it can resolve incoming NFO ticks (token -> symbol)
            from app.core.websocket_server import get_market_data_manager
            market_data_manager = get_market_data_manager()
            market_data_manager.set_instrument_mapping(INSTRUMENTS)
            logger.info("✓ Updated MarketDataManager with NFO instrument mappings")

            symbols_to_subscribe = list(instruments_p2.keys())
            logger.info(f"Subscribing to {len(symbols_to_subscribe)} deferred symbols...")

            # Batch subscribe in chunks of 100 to avoid overload
            batch_size = 100
            for i in range(0, len(symbols_to_subscribe), batch_size):
                batch = symbols_to_subscribe[i:i + batch_size]
                await ws_provider.subscribe(batch)
                await asyncio.sleep(0.5)  # Small delay between batches

            logger.info(f"✓ Subscribed to deferred instruments")

    except Exception as e:
        logger.error(f"Error loading deferred instruments: {e}")
        import traceback
        logger.error(traceback.format_exc())


# =============================================================================
# Application Lifespan
# =============================================================================

@asynccontextmanager
async def lifespan(app: FastAPI):
    """
    Application lifespan handler.

    Startup:
    - Initialize market data provider (Zerodha or Simulated)
    - Start WebSocket connection
    - Start trading engine

    Shutdown:
    - Close WebSocket connections
    - Stop trading engine
    - Close database connections
    """
    logger.info("Starting ASTrade API...")

    # Provider instances
    market_provider = None
    ws_provider = None
    ws_task = None

    try:
        # Import provider factory and utilities
        from app.core.market_provider import (
            create_market_provider,
            create_websocket_provider,
            ProviderType,
            Exchange,
            EXCHANGE_CONFIGS
        )
        from app.core.websocket_server import get_market_data_manager
        from app.core.trading_engine import start_trading_engine, stop_trading_engine

        # Determine active provider
        provider_type = ProviderType(settings.active_provider)
        logger.info(f"Using market data provider: {provider_type.value}")

        # Create providers using factory
        market_provider = create_market_provider(provider_type)
        ws_provider = create_websocket_provider(provider_type)

        # Store providers in app state for access in routes
        app.state.market_provider = market_provider
        app.state.ws_provider = ws_provider

        # Authenticate with provider
        if await market_provider.authenticate():
            logger.info(f"{provider_type.value.capitalize()} authentication successful")

            # Priority 1: Load immediate-priority exchanges (MCX)
            priority_1_exchanges = [
                ex for ex, cfg in EXCHANGE_CONFIGS.items()
                if cfg.load_priority == 1 and cfg.enabled
            ]
            logger.info(f"Loading priority 1 exchanges: {[ex.value for ex in priority_1_exchanges]}")

            instruments_p1 = await market_provider.get_instruments(priority_1_exchanges)
            logger.info(f"✓ Loaded {len(instruments_p1)} priority 1 instruments")

            # Update global instruments dict for trading engine
            from app.core.trading_engine import INSTRUMENTS
            INSTRUMENTS.clear()
            for symbol, spec in instruments_p1.items():
                INSTRUMENTS[f"{spec.exchange}:{symbol}"] = spec

            # Validate instruments loaded correctly
            logger.info(f"✓ Loaded {len(INSTRUMENTS)} instruments into INSTRUMENTS dict")
            logger.debug(f"  Instruments: {', '.join(list(INSTRUMENTS.keys())[:10])}{'...' if len(INSTRUMENTS) > 10 else ''}")

            if INSTRUMENTS:
                sample_spec = list(INSTRUMENTS.values())[0]
                logger.debug(f"  Sample token: {sample_spec.token} (length: {len(sample_spec.token)})")

                # Verify tokens are real (not mock data like "234654")
                if len(sample_spec.token) < 6:
                    logger.warning("⚠ Token looks like mock data - may need to check provider")

            # Priority 2: Load deferred exchanges (NSE, NFO, CDS) in background
            priority_2_exchanges = [
                ex for ex, cfg in EXCHANGE_CONFIGS.items()
                if cfg.load_priority == 2 and cfg.enabled
            ]

            if priority_2_exchanges:
                logger.info(f"Scheduling deferred loading for: {[ex.value for ex in priority_2_exchanges]}")
                asyncio.create_task(load_deferred_instruments(
                    market_provider,
                    ws_provider,
                    priority_2_exchanges
                ))

            # Setup WebSocket and MarketDataManager
            market_data_manager = get_market_data_manager()

            # Pass instrument mapping to MarketDataManager
            market_data_manager.set_instrument_mapping(INSTRUMENTS)
            logger.info(f"✓ Configured instrument mapping in MarketDataManager")

            ws_provider.on_tick = market_data_manager.on_tick_received

            # Connect WebSocket
            if await ws_provider.connect():
                logger.info(f"{provider_type.value.capitalize()} WebSocket connected")

                # Subscribe to ALL available instruments (not hardcoded list)
                symbols_to_subscribe = list(instruments_p1.keys())
                logger.info(f"  Subscribing to {len(symbols_to_subscribe)} symbols: {', '.join(symbols_to_subscribe[:10])}{'...' if len(symbols_to_subscribe) > 10 else ''}")

                await ws_provider.subscribe(symbols_to_subscribe)

                # Start WebSocket event loop in background
                ws_task = asyncio.create_task(ws_provider.run())
                logger.info("✓ WebSocket subscribed and running")
            else:
                logger.warning("WebSocket connection failed, continuing without live data")

        else:
            logger.warning(f"{provider_type.value.capitalize()} authentication failed")
            logger.info("Running with limited functionality")

        # Ensure MongoDB indexes exist (idempotent) before the engine loads data
        try:
            from app.core.mongodb import ensure_indexes
            await ensure_indexes()
            logger.info("✓ MongoDB indexes ensured")
        except Exception as e:
            logger.error(f"Failed to ensure MongoDB indexes: {e}")

        # Start trading engine
        await start_trading_engine()
        logger.info("Trading engine started")

        logger.info("ASTrade API startup complete")

        yield

    finally:
        # Shutdown
        logger.info("Shutting down ASTrade API...")

        # Cancel WebSocket task
        if ws_task:
            ws_task.cancel()
            try:
                await ws_task
            except asyncio.CancelledError:
                pass

        # Stop trading engine
        try:
            from app.core.trading_engine import stop_trading_engine
            await stop_trading_engine()
        except Exception as e:
            logger.error(f"Error stopping trading engine: {e}")

        # Close WebSocket provider
        if ws_provider:
            try:
                await ws_provider.disconnect()
            except Exception as e:
                logger.error(f"Error closing WebSocket provider: {e}")

        # Close market provider
        if market_provider:
            try:
                await market_provider.close()
            except Exception as e:
                logger.error(f"Error closing market provider: {e}")

        # Close MongoDB connection
        await close_mongodb_connection()
        logger.info("Shutdown complete")


# =============================================================================
# Create FastAPI Application
# =============================================================================

app = FastAPI(
    title="ASTrade API",
    redirect_slashes=False,  # Prevent 307 redirects that break CORS
    description="""
Trading simulation platform API with real-time market data.

## Features

- **Real-time Market Data**: Live prices from Zerodha Kite Connect or simulated data
- **Simulated Trading**: Trade with points (deposited INR equivalent)
- **WebSocket Updates**: Real-time ticks and P&L updates
- **Position Management**: Long/short positions with SL/TP
- **Deposit System**: Manual deposit approval workflow

## Authentication

All protected endpoints require a Bearer token:
```
Authorization: Bearer <access_token>
```

## WebSocket Endpoints

- `/api/ws` - Market data and general updates
- `/api/ws/trading` - Trading-specific updates (authenticated)

## Note

This is a SIMULATION platform. No real trading occurs.
All trades are executed using points that represent deposited INR.
    """,
    version="2.1.0",
    docs_url="/docs",
    redoc_url="/redoc",
    lifespan=lifespan,
)


# =============================================================================
# CORS Middleware
# =============================================================================

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins_list,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


# =============================================================================
# Include Routers
# =============================================================================

# Auth & User Management (Supabase)
app.include_router(auth_router, prefix="/api")
app.include_router(users_router, prefix="/api")
app.include_router(deposits_router, prefix="/api")
app.include_router(withdrawals_router, prefix="/api")
app.include_router(admin_router, prefix="/api")
app.include_router(payments_router, prefix="/api")
app.include_router(notifications_router, prefix="/api")
app.include_router(settings_router, prefix="/api/admin")
app.include_router(brokerage_router, prefix="/api")
app.include_router(zerodha_admin_router, prefix="/api")
app.include_router(market_control_router, prefix="/api/admin")

# Trading (MongoDB)
app.include_router(watchlist_router, prefix="/api")
app.include_router(market_router, prefix="/api")
app.include_router(orders_router, prefix="/api")
app.include_router(positions_router, prefix="/api")
app.include_router(triggers_router, prefix="/api")

# WebSocket
app.include_router(websocket_router, prefix="/api")


# =============================================================================
# Health Endpoints
# =============================================================================

@app.get("/")
async def root():
    """Health check endpoint."""
    return {
        "status": "healthy",
        "service": "ASTrade API",
        "version": "2.1.0",
        "mode": "simulation"
    }


@app.get("/health")
@app.get("/api/health")
async def health_check():
    """Detailed health check endpoint."""
    from app.core.websocket_server import get_connection_manager

    connection_manager = get_connection_manager()

    return {
        "status": "healthy",
        "services": {
            "auth_database": "supabase",
            "trading_database": "mongodb",
            "market_data": settings.active_provider
        },
        "websocket": {
            "connections": connection_manager.get_connection_count(),
            "authenticated_users": connection_manager.get_user_count()
        }
    }


@app.get("/api/info")
async def api_info():
    """API information endpoint."""
    return {
        "name": "ASTrade Trading Simulation API",
        "version": "2.1.0",
        "description": "Paper trading platform with real market data",
        "endpoints": {
            "auth": "/api/auth/*",
            "users": "/api/users/*",
            "deposits": "/api/deposits/*",
            "trading": {
                "market": "/api/market/*",
                "orders": "/api/orders/*",
                "positions": "/api/positions/*",
                "watchlist": "/api/watchlist/*"
            },
            "websocket": {
                "market_data": "/api/ws",
                "trading": "/api/ws/trading"
            },
            "admin": "/api/admin/*"
        }
    }


# For backwards compatibility
api = app
