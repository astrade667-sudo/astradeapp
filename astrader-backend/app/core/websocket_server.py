"""
Internal WebSocket Server for Broadcasting Market Data to Frontend Clients.

This module provides:
1. WebSocket server for frontend connections
2. Broadcasting market data to subscribed clients
3. User authentication for WebSocket connections
4. Position and P&L updates in real-time

Architecture:
    AngelOne WS -> Market Data Manager -> Internal WS Server -> Frontend Clients
"""

import asyncio
import json
import logging
from datetime import datetime
from typing import Any, Callable, Dict, List, Optional, Set
from dataclasses import dataclass, field

from fastapi import HTTPException, WebSocket, WebSocketDisconnect

from app.core.auth import verify_token
from app.core.market_provider import MarketTick

logger = logging.getLogger(__name__)


# =============================================================================
# Connection Manager
# =============================================================================

@dataclass
class ClientConnection:
    """Represents a connected WebSocket client."""
    websocket: WebSocket
    user_id: Optional[str] = None
    subscribed_symbols: Set[str] = field(default_factory=set)
    connected_at: datetime = field(default_factory=datetime.now)
    last_activity: datetime = field(default_factory=datetime.now)


class ConnectionManager:
    """
    Manages WebSocket connections from frontend clients.
    
    Features:
    - Authentication via JWT token
    - Symbol subscription management
    - Broadcasting market data to relevant clients
    - Position/P&L updates per user
    """
    
    def __init__(self):
        # All active connections
        self._connections: Dict[str, ClientConnection] = {}  # connection_id -> ClientConnection
        
        # Symbol to connections mapping for efficient broadcasting
        self._symbol_subscribers: Dict[str, Set[str]] = {}  # symbol -> set of connection_ids
        
        # User to connections mapping for personalized updates
        self._user_connections: Dict[str, Set[str]] = {}  # user_id -> set of connection_ids
        
        self._lock = asyncio.Lock()
    
    async def connect(
        self,
        websocket: WebSocket,
        connection_id: str,
        token: Optional[str] = None
    ) -> bool:
        """
        Accept a new WebSocket connection.
        
        Args:
            websocket: The WebSocket connection
            connection_id: Unique identifier for this connection
            token: Optional JWT token for authentication
            
        Returns:
            True if connection accepted, False otherwise
        """
        try:
            await websocket.accept()
            
            user_id = None
            if token:
                user_id = await self._verify_token(token)
            
            async with self._lock:
                self._connections[connection_id] = ClientConnection(
                    websocket=websocket,
                    user_id=user_id
                )
                
                if user_id:
                    if user_id not in self._user_connections:
                        self._user_connections[user_id] = set()
                    self._user_connections[user_id].add(connection_id)
            
            logger.info(f"Client connected: {connection_id} (user: {user_id or 'anonymous'})")
            
            # Send connection acknowledgment
            await self._send_to_connection(connection_id, {
                "type": "connected",
                "connectionId": connection_id,
                "authenticated": user_id is not None,
                "timestamp": datetime.now().isoformat()
            })
            
            return True
            
        except Exception as e:
            logger.error(f"Connection failed: {e}")
            return False
    
    async def disconnect(self, connection_id: str):
        """Remove a WebSocket connection."""
        async with self._lock:
            if connection_id not in self._connections:
                return
            
            conn = self._connections[connection_id]
            
            # Remove from symbol subscriptions
            for symbol in conn.subscribed_symbols:
                if symbol in self._symbol_subscribers:
                    self._symbol_subscribers[symbol].discard(connection_id)
                    if not self._symbol_subscribers[symbol]:
                        del self._symbol_subscribers[symbol]
            
            # Remove from user connections
            if conn.user_id and conn.user_id in self._user_connections:
                self._user_connections[conn.user_id].discard(connection_id)
                if not self._user_connections[conn.user_id]:
                    del self._user_connections[conn.user_id]
            
            del self._connections[connection_id]
        
        logger.info(f"Client disconnected: {connection_id}")
    
    async def _verify_token(self, token: str) -> Optional[str]:
        """Verify JWT token and extract user ID."""
        try:
            payload = await asyncio.to_thread(verify_token, token)
            return payload.sub
        except HTTPException as e:
            logger.warning("Token verification failed: %s", e.detail)
            return None
    
    async def authenticate(self, connection_id: str, token: str) -> bool:
        """
        Authenticate an existing connection with a token.
        
        Used when client sends token after initial connection.
        """
        user_id = await self._verify_token(token)
        if not user_id:
            return False
        
        async with self._lock:
            if connection_id not in self._connections:
                return False
            
            conn = self._connections[connection_id]
            conn.user_id = user_id
            
            if user_id not in self._user_connections:
                self._user_connections[user_id] = set()
            self._user_connections[user_id].add(connection_id)
        
        await self._send_to_connection(connection_id, {
            "type": "authenticated",
            "userId": user_id,
            "timestamp": datetime.now().isoformat()
        })
        
        return True
    
    async def subscribe(self, connection_id: str, symbols: List[str]) -> bool:
        """
        Subscribe a connection to receive updates for specific symbols.

        Args:
            connection_id: The connection to subscribe
            symbols: List of symbols (e.g., ["GOLD", "SILVER"])

        Returns:
            True if subscription successful
        """
        async with self._lock:
            if connection_id not in self._connections:
                return False

            conn = self._connections[connection_id]

            logger.debug(f"Client {connection_id} subscribing to: {symbols}")

            for symbol in symbols:
                symbol = symbol.upper()  # Normalize to uppercase

                # Add to connection's subscription set
                conn.subscribed_symbols.add(symbol)

                # Add to global subscribers map
                if symbol not in self._symbol_subscribers:
                    self._symbol_subscribers[symbol] = set()
                self._symbol_subscribers[symbol].add(connection_id)

                logger.debug(f"  Subscribed to {symbol} (total subscribers: {len(self._symbol_subscribers[symbol])})")

        await self._send_to_connection(connection_id, {
            "type": "subscribed",
            "symbols": symbols,
            "timestamp": datetime.now().isoformat()
        })

        return True
    
    async def unsubscribe(self, connection_id: str, symbols: List[str]) -> bool:
        """Unsubscribe a connection from symbols."""
        async with self._lock:
            if connection_id not in self._connections:
                return False
            
            conn = self._connections[connection_id]
            
            for symbol in symbols:
                symbol = symbol.upper()
                conn.subscribed_symbols.discard(symbol)
                
                if symbol in self._symbol_subscribers:
                    self._symbol_subscribers[symbol].discard(connection_id)
                    if not self._symbol_subscribers[symbol]:
                        del self._symbol_subscribers[symbol]
        
        await self._send_to_connection(connection_id, {
            "type": "unsubscribed",
            "symbols": symbols,
            "timestamp": datetime.now().isoformat()
        })
        
        return True
    
    async def _safe_send_tick(self, conn_id: str, message: dict) -> Optional[str]:
        """Safely send a tick message to a connection. Returns conn_id if failed."""
        conn = self._connections.get(conn_id)
        if not conn or not conn.websocket:
            return conn_id
        try:
            await conn.websocket.send_json(message)
            return None
        except Exception as e:
            logger.debug(f"Failed to send tick to {conn_id}: {e}")
            return conn_id

    async def broadcast_tick(self, tick: MarketTick, symbol: str):
        """
        Broadcast a market tick to all subscribed clients.

        Uses asyncio.gather for parallel sends to improve performance.

        Args:
            tick: The market tick to broadcast
            symbol: The symbol name (e.g., "GOLD") - already resolved from token
        """
        # Get subscribers for this symbol
        connection_ids = self._symbol_subscribers.get(symbol.upper(), set())

        if not connection_ids:
            logger.debug(f"No subscribers for symbol: {symbol}")
            return

        logger.debug(f"Broadcasting {symbol} to {len(connection_ids)} clients")

        # Create message with tick data
        message = {
            "type": "market_data",  # Match frontend MessageType.MARKET_DATA enum
            "data": {
                "symbol": tick.symbol,
                "exchange": tick.exchange,
                "ltp": float(tick.ltp) if tick.ltp else None,
                "open": float(tick.open) if tick.open else None,
                "high": float(tick.high) if tick.high else None,
                "low": float(tick.low) if tick.low else None,
                "close": float(tick.close) if tick.close else None,
                "volume": tick.volume,
                "total_buy_qty": tick.total_buy_qty,
                "total_sell_qty": tick.total_sell_qty,
                "avg_price": float(tick.avg_price) if tick.avg_price else None,
                "oi": tick.oi,
                "timestamp": tick.timestamp.isoformat() if tick.timestamp else None,
            }
        }

        # Send to all subscribed connections in parallel
        tasks = [self._safe_send_tick(conn_id, message) for conn_id in list(connection_ids)]
        results = await asyncio.gather(*tasks, return_exceptions=True)

        # Clean up dead connections
        for result in results:
            if isinstance(result, str):  # conn_id returned means failure
                asyncio.create_task(self.disconnect(result))
    
    async def broadcast_to_symbol(self, symbol: str, message: Dict[str, Any]):
        """Broadcast a message to all clients subscribed to a symbol."""
        symbol = symbol.upper()
        connection_ids = self._symbol_subscribers.get(symbol, set()).copy()
        
        await asyncio.gather(
            *[self._send_to_connection(conn_id, message) for conn_id in connection_ids],
            return_exceptions=True
        )
    
    async def send_to_user(self, user_id: str, message: Dict[str, Any]):
        """Send a message to all connections for a specific user."""
        connection_ids = self._user_connections.get(user_id, set()).copy()

        await asyncio.gather(
            *[self._send_to_connection(conn_id, message) for conn_id in connection_ids],
            return_exceptions=True
        )
    
    async def broadcast_all(self, message: Dict[str, Any]):
        """Broadcast a message to all connected clients."""
        await asyncio.gather(
            *[self._send_to_connection(conn_id, message) for conn_id in self._connections.keys()],
            return_exceptions=True
        )
    
    async def _send_to_connection(self, connection_id: str, message: Dict[str, Any]) -> bool:
        """Send a message to a specific connection."""
        if connection_id not in self._connections:
            return False
        
        conn = self._connections[connection_id]
        
        try:
            await conn.websocket.send_json(message)
            conn.last_activity = datetime.now()
            return True
        except Exception as e:
            logger.warning(f"Failed to send to {connection_id}: {e}")
            # Schedule disconnection for broken connections
            asyncio.create_task(self.disconnect(connection_id))
            return False
    
    def get_subscribed_symbols(self) -> Set[str]:
        """Get all symbols that have at least one subscriber."""
        return set(self._symbol_subscribers.keys())
    
    def get_connection_count(self) -> int:
        """Get the number of active connections."""
        return len(self._connections)
    
    def get_user_count(self) -> int:
        """Get the number of unique authenticated users."""
        return len(self._user_connections)


# =============================================================================
# Market Data Manager
# =============================================================================

class MarketDataManager:
    """
    Manages market data flow between AngelOne WebSocket and frontend clients.
    
    Responsibilities:
    - Subscribe to AngelOne for symbols that clients need
    - Cache latest prices for quick access
    - Calculate and broadcast position P&L updates
    """
    
    def __init__(self, connection_manager: ConnectionManager):
        self.connection_manager = connection_manager

        # Latest prices cache
        self._latest_prices: Dict[str, MarketTick] = {}

        # Price update callbacks (for trading engine)
        self._price_callbacks: List[Callable[[MarketTick], None]] = []

        # Bidirectional token-symbol mapping
        self._token_to_symbol: Dict[str, str] = {}  # "118524679" -> "MCX:GOLD"
        self._symbol_to_token: Dict[str, str] = {}  # "MCX:GOLD" -> "118524679"

    def set_instrument_mapping(self, instruments: Dict[str, any]):
        """Store bidirectional token-symbol mapping from INSTRUMENTS dict"""
        self._token_to_symbol.clear()
        self._symbol_to_token.clear()

        for inst_key, spec in instruments.items():
            # inst_key format: "MCX:GOLD", spec.symbol: "GOLD", spec.token: "118524679"
            # CRITICAL: Use inst_key (full format) so subscriptions and broadcasts match
            self._token_to_symbol[spec.token] = inst_key  # "118524679" -> "MCX:GOLD"
            self._symbol_to_token[inst_key] = spec.token  # "MCX:GOLD" -> "118524679"

        logger.info(f"Configured instrument mapping: {len(self._token_to_symbol)} instruments")
        logger.debug(f"Sample mappings: {list(self._token_to_symbol.items())[:3]}")

    def on_tick_received(self, tick: MarketTick):
        """
        Handle incoming tick from market data provider WebSocket.

        This is called by the provider WebSocket when new data arrives.
        """
        # CRITICAL: Resolve token to symbol name
        symbol_name = self._token_to_symbol.get(tick.token)

        if not symbol_name:
            logger.warning(f"Cannot resolve token {tick.token} to symbol")
            logger.debug(f"Available tokens: {list(self._token_to_symbol.keys())[:5]}...")
            return

        # Update tick with human-readable symbol
        tick.symbol = symbol_name

        # Update cache (use symbol name as key)
        self._latest_prices[symbol_name] = tick
        logger.debug(f"Broadcasting tick: {symbol_name} @ ₹{tick.ltp} (token: {tick.token})")

        # Broadcast to subscribed clients (pass symbol name)
        asyncio.create_task(self.connection_manager.broadcast_tick(tick, symbol_name))

        # Invoke registered callbacks
        for callback in self._price_callbacks:
            try:
                callback(tick)
            except Exception as e:
                logger.error(f"Price callback error: {e}")
    
    def get_latest_price(self, symbol: str) -> Optional[float]:
        """Get the latest price for a symbol."""
        tick = self._latest_prices.get(symbol.upper())
        return tick.ltp if tick else None
    
    def get_latest_tick(self, symbol: str) -> Optional[MarketTick]:
        """Get the latest tick data for a symbol."""
        return self._latest_prices.get(symbol.upper())
    
    def register_price_callback(self, callback: Callable[[MarketTick], None]):
        """Register a callback to be called on every price update."""
        self._price_callbacks.append(callback)
    
    def unregister_price_callback(self, callback: Callable[[MarketTick], None]):
        """Unregister a price callback."""
        if callback in self._price_callbacks:
            self._price_callbacks.remove(callback)


# =============================================================================
# Message Handler
# =============================================================================

async def handle_client_message(
    connection_manager: ConnectionManager,
    connection_id: str,
    message: Dict[str, Any]
) -> Dict[str, Any]:
    """
    Handle incoming WebSocket message from a client.
    
    Message types:
    - authenticate: {type: "authenticate", token: "..."}
    - subscribe: {type: "subscribe", symbols: [...]}
    - unsubscribe: {type: "unsubscribe", symbols: [...]}
    - ping: {type: "ping"}
    
    Returns:
        Response message to send back to client
    """
    msg_type = message.get("type", "").lower()
    
    if msg_type == "authenticate":
        token = message.get("token", "")
        success = await connection_manager.authenticate(connection_id, token)
        return {
            "type": "auth_response",
            "success": success,
            "timestamp": datetime.now().isoformat()
        }
    
    elif msg_type == "subscribe":
        symbols = message.get("symbols", [])
        if not isinstance(symbols, list):
            symbols = [symbols]
        success = await connection_manager.subscribe(connection_id, symbols)
        return {
            "type": "subscribe_response",
            "success": success,
            "symbols": symbols,
            "timestamp": datetime.now().isoformat()
        }
    
    elif msg_type == "unsubscribe":
        symbols = message.get("symbols", [])
        if not isinstance(symbols, list):
            symbols = [symbols]
        success = await connection_manager.unsubscribe(connection_id, symbols)
        return {
            "type": "unsubscribe_response",
            "success": success,
            "symbols": symbols,
            "timestamp": datetime.now().isoformat()
        }
    
    elif msg_type == "ping" or msg_type == "heartbeat":
        return {
            "type": "pong" if msg_type == "ping" else "heartbeat",
            "timestamp": datetime.now().isoformat()
        }

    else:
        return {
            "type": "error",
            "message": f"Unknown message type: {msg_type}",
            "timestamp": datetime.now().isoformat()
        }


# =============================================================================
# Singleton Instances
# =============================================================================

_connection_manager: Optional[ConnectionManager] = None
_market_data_manager: Optional[MarketDataManager] = None


def get_connection_manager() -> ConnectionManager:
    """Get or create ConnectionManager instance."""
    global _connection_manager
    if _connection_manager is None:
        _connection_manager = ConnectionManager()
    return _connection_manager


def get_market_data_manager() -> MarketDataManager:
    """Get or create MarketDataManager instance."""
    global _market_data_manager
    if _market_data_manager is None:
        _market_data_manager = MarketDataManager(get_connection_manager())
    return _market_data_manager
