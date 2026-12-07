"""
Watchlist endpoints.
"""

from fastapi import APIRouter, Depends, HTTPException, status

from app.core.auth import get_current_active_user
from app.core.market import MARKET_DATA, get_market_price
from app.core.mongodb import get_database
from app.core.trading_engine import INSTRUMENTS
from app.core.websocket_server import get_market_data_manager
from app.models.trading import WatchlistItem, WatchlistAddRequest

router = APIRouter(prefix="/watchlist", tags=["Watchlist"])


@router.get("", include_in_schema=True)
@router.get("/", include_in_schema=False)
async def get_watchlist(current_user: dict = Depends(get_current_active_user)):
    """Get user's watchlist with updated prices."""
    db = get_database()
    items = await db.watchlist.find(
        {"user_id": current_user["id"]}, {"_id": 0}
    ).to_list(1000)

    # Update prices for each item - prefer live data from WebSocket, fallback to simulated
    mdm = get_market_data_manager()
    for item in items:
        live_tick = mdm.get_latest_tick(item["symbol"])
        if live_tick and live_tick.ltp:
            item["last_price"] = float(live_tick.ltp)
            if live_tick.open and live_tick.open != 0:
                item["change"] = round(float(live_tick.ltp) - float(live_tick.open), 2)
                item["change_percent"] = round((item["change"] / float(live_tick.open)) * 100, 2)
        else:
            item["last_price"] = get_market_price(item["symbol"])
            if item["symbol"] in MARKET_DATA:
                item["change"] = MARKET_DATA[item["symbol"]]["change"]
                base_price = MARKET_DATA[item["symbol"]]["price"]
                item["change_percent"] = round((item["change"] / base_price) * 100, 2)

    return items


@router.post("", include_in_schema=True)
@router.post("/", include_in_schema=False)
async def add_to_watchlist(
    request: WatchlistAddRequest,
    current_user: dict = Depends(get_current_active_user)
):
    """Add symbol to watchlist."""
    db = get_database()
    full_symbol = f"{request.exchange}:{request.symbol}"

    # Check if symbol exists in live instruments (from Zerodha/trading engine)
    if full_symbol not in INSTRUMENTS:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Symbol {full_symbol} not found in available instruments"
        )

    # Check if already exists
    existing = await db.watchlist.find_one({
        "user_id": current_user["id"],
        "symbol": full_symbol
    })

    if existing:
        return {"success": True, "message": "Already in watchlist"}

    # Get instrument name from INSTRUMENTS
    instrument = INSTRUMENTS[full_symbol]
    instrument_name = instrument.name if hasattr(instrument, 'name') else request.symbol

    # Create watchlist item
    item = WatchlistItem(
        user_id=current_user["id"],
        symbol=full_symbol,
        exchange=request.exchange,
        name=instrument_name
    )

    await db.watchlist.insert_one(item.model_dump())
    return {"success": True, "message": "Added to watchlist"}


@router.delete("/{symbol}")
async def remove_from_watchlist(
    symbol: str,
    current_user: dict = Depends(get_current_active_user)
):
    """Remove symbol from watchlist."""
    db = get_database()
    result = await db.watchlist.delete_one({
        "user_id": current_user["id"],
        "symbol": symbol
    })

    if result.deleted_count == 0:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Item not found in watchlist"
        )

    return {"success": True, "message": "Removed from watchlist"}
