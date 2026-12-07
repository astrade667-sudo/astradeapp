"""
Trading models for orders, positions, and watchlist.
"""

from datetime import datetime
from typing import List, Literal, Optional

from pydantic import BaseModel, Field
import uuid


class WatchlistItem(BaseModel):
    """Watchlist item model."""

    id: str = Field(default_factory=lambda: str(uuid.uuid4()))
    user_id: str
    symbol: str
    exchange: str  # MCX or FOREX
    name: str
    last_price: float = 0.0
    change: float = 0.0
    change_percent: float = 0.0

    class Config:
        extra = "ignore"


class WatchlistAddRequest(BaseModel):
    """Request to add item to watchlist."""

    symbol: str
    exchange: str


class Order(BaseModel):
    """Trading order model."""

    id: str = Field(default_factory=lambda: str(uuid.uuid4()))
    user_id: str = ""
    symbol: str
    order_type: Literal["MARKET", "LIMIT", "STOP"]
    side: Literal["BUY", "SELL"]
    quantity: int
    price: float
    stop_loss: Optional[float] = None
    take_profit: Optional[float] = None
    status: Literal["PENDING", "EXECUTED", "REJECTED"] = "PENDING"
    position_type: Literal["INTRADAY", "CARRY_FORWARD"] = "INTRADAY"
    created_at: datetime = Field(default_factory=lambda: datetime.now())
    executed_at: Optional[datetime] = None
    executed_price: Optional[float] = None

    class Config:
        extra = "ignore"


class OrderCreate(BaseModel):
    """Request to create an order."""

    symbol: str
    order_type: Literal["MARKET", "LIMIT", "STOP"]
    side: Literal["BUY", "SELL"]
    quantity: int = Field(gt=0)
    price: float = Field(gt=0)
    stop_loss: Optional[float] = None
    take_profit: Optional[float] = None
    position_type: Literal["INTRADAY", "CARRY_FORWARD"] = "INTRADAY"


class Position(BaseModel):
    """Open position model."""

    id: str = Field(default_factory=lambda: str(uuid.uuid4()))
    user_id: str
    symbol: str
    side: Literal["BUY", "SELL"]
    quantity: int
    entry_price: float
    current_price: float = 0.0
    pnl: float = 0.0
    pnl_percent: float = 0.0
    position_type: Literal["INTRADAY", "CARRY_FORWARD"] = "INTRADAY"
    created_at: datetime = Field(default_factory=lambda: datetime.now())

    class Config:
        extra = "ignore"


class PositionResponse(BaseModel):
    """Position response with calculated P&L."""

    id: str
    user_id: str
    symbol: str
    side: str
    quantity: int
    entry_price: float
    current_price: float
    pnl: float
    pnl_percent: float
    position_type: str
    created_at: datetime


class ClosePositionResponse(BaseModel):
    """Response after closing a position."""

    success: bool
    pnl: float
    new_balance: float


class CloseAllResponse(BaseModel):
    """Response after closing multiple positions."""

    success: bool
    closed_count: int
    total_pnl: float
