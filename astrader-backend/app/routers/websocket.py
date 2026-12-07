"""
WebSocket Router for Real-Time Market Data and Trading Updates.

This router handles WebSocket connections from frontend clients for:
1. Real-time market data (ticks)
2. Position updates
3. Order notifications
4. P&L updates
"""

import asyncio
import json
import logging
import uuid
from typing import Optional

from fastapi import APIRouter, WebSocket, WebSocketDisconnect, Query

from app.core.websocket_server import (
    get_connection_manager,
    get_market_data_manager,
    handle_client_message
)
from app.core.trading_engine import get_trading_engine

logger = logging.getLogger(__name__)

router = APIRouter(tags=["WebSocket"])


@router.websocket("/ws")
async def websocket_endpoint(
    websocket: WebSocket,
    token: Optional[str] = Query(None, description="JWT token for authentication")
):
    """
    WebSocket endpoint for real-time updates.
    
    Connection:
        ws://localhost:8000/api/ws?token=<jwt_token>
    
    Message Types (Client -> Server):
        - authenticate: {"type": "authenticate", "token": "<jwt>"}
        - subscribe: {"type": "subscribe", "symbols": ["MCX:GOLD", "MCX:SILVER"]}
        - unsubscribe: {"type": "unsubscribe", "symbols": ["MCX:GOLD"]}
        - ping: {"type": "ping"}
    
    Message Types (Server -> Client):
        - connected: Connection acknowledgment
        - authenticated: Authentication successful
        - subscribed: Subscription confirmation
        - unsubscribed: Unsubscription confirmation
        - tick: Market data tick
        - position_update: Position P&L update
        - position_closed: Position closed notification
        - order_update: Order status update
        - pong: Heartbeat response
        - error: Error message
    """
    connection_id = str(uuid.uuid4())
    connection_manager = get_connection_manager()
    
    try:
        # Accept and register connection
        if not await connection_manager.connect(websocket, connection_id, token):
            await websocket.close(code=1008, reason="Connection failed")
            return
        
        logger.debug(f"WebSocket client connected: {connection_id}")

        # Message handling loop
        while True:
            try:
                # Wait for message with timeout
                message = await asyncio.wait_for(
                    websocket.receive_text(),
                    timeout=120  # 2 minutes timeout
                )

                # Parse and handle message
                try:
                    data = json.loads(message)
                    logger.debug(f"WebSocket message from {connection_id}: {data.get('type')}")
                    response = await handle_client_message(
                        connection_manager,
                        connection_id,
                        data
                    )

                    if response:
                        logger.debug(f"WebSocket response to {connection_id}: {response.get('type')}")
                        await websocket.send_json(response)
                        
                except json.JSONDecodeError:
                    await websocket.send_json({
                        "type": "error",
                        "message": "Invalid JSON"
                    })
                    
            except asyncio.TimeoutError:
                # Send ping to check connection
                try:
                    await websocket.send_json({"type": "ping"})
                except:
                    break
                    
    except WebSocketDisconnect:
        logger.debug(f"WebSocket client disconnected: {connection_id}")
    except Exception as e:
        logger.error(f"WebSocket error for {connection_id}: {e}")
    finally:
        await connection_manager.disconnect(connection_id)


@router.websocket("/ws/trading")
async def trading_websocket_endpoint(
    websocket: WebSocket,
    token: Optional[str] = Query(None, description="JWT token for authentication")
):
    """
    Dedicated WebSocket for trading operations.
    
    Provides focused updates for:
    - Order status changes
    - Position P&L in real-time
    - Account balance updates
    
    Requires authentication.
    """
    connection_id = f"trading_{uuid.uuid4()}"
    connection_manager = get_connection_manager()
    
    try:
        if not await connection_manager.connect(websocket, connection_id, token):
            await websocket.close(code=1008, reason="Connection failed")
            return
        
        # Require authentication for trading WebSocket
        if not token:
            await websocket.send_json({
                "type": "error",
                "message": "Authentication required for trading WebSocket"
            })
            await websocket.close(code=1008, reason="Authentication required")
            return
        
        logger.debug(f"Trading WebSocket connected: {connection_id}")
        
        # Get trading engine for position updates
        trading_engine = get_trading_engine()
        
        while True:
            try:
                message = await asyncio.wait_for(
                    websocket.receive_text(),
                    timeout=120
                )
                
                data = json.loads(message)
                msg_type = data.get("type", "").lower()
                
                if msg_type == "get_positions":
                    # Get current positions
                    conn = connection_manager._connections.get(connection_id)
                    if conn and conn.user_id:
                        summary = await trading_engine.get_positions_summary(conn.user_id)
                        await websocket.send_json({
                            "type": "positions",
                            "data": summary
                        })
                
                elif msg_type == "ping":
                    await websocket.send_json({"type": "pong"})
                
                else:
                    response = await handle_client_message(
                        connection_manager,
                        connection_id,
                        data
                    )
                    if response:
                        await websocket.send_json(response)
                        
            except asyncio.TimeoutError:
                try:
                    await websocket.send_json({"type": "ping"})
                except:
                    break
                    
    except WebSocketDisconnect:
        logger.debug(f"Trading WebSocket disconnected: {connection_id}")
    except Exception as e:
        logger.error(f"Trading WebSocket error for {connection_id}: {e}")
    finally:
        await connection_manager.disconnect(connection_id)


# =============================================================================
# WebSocket Status Endpoint
# =============================================================================

@router.get("/ws/status")
async def websocket_status():
    """
    Get WebSocket server status.
    
    Returns:
        Connection count, subscribed symbols, etc.
    """
    connection_manager = get_connection_manager()
    market_data_manager = get_market_data_manager()
    
    return {
        "status": "running",
        "connections": connection_manager.get_connection_count(),
        "authenticated_users": connection_manager.get_user_count(),
        "subscribed_symbols": list(connection_manager.get_subscribed_symbols()),
        "cached_prices": {
            symbol: tick.ltp 
            for symbol, tick in market_data_manager._latest_prices.items()
        }
    }
