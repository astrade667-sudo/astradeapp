"""
Trigger order models for independent SL/TP management.

Trigger orders are standalone orders that monitor price and auto-close
partial or full position quantities when triggered.
"""

import uuid
from datetime import datetime, timezone
from typing import List, Literal, Optional

from pydantic import BaseModel, Field


TriggerType = Literal["STOP_LOSS", "TAKE_PROFIT"]
TriggerStatus = Literal["ACTIVE", "TRIGGERED", "CANCELLED", "FAILED"]
CancelReason = Literal[
    "OCO_COUNTERPART_TRIGGERED",
    "USER_CANCELLED",
    "POSITION_CLOSED",
    "INSUFFICIENT_QUANTITY",
]


class TriggerOrder(BaseModel):
    """A trigger order linked to an open position."""

    id: str = Field(default_factory=lambda: str(uuid.uuid4()))
    user_id: str
    position_id: str
    oco_group_id: Optional[str] = None

    type: TriggerType
    trigger_price: float
    quantity: int = Field(gt=0)

    status: TriggerStatus = "ACTIVE"
    execution_price: Optional[float] = None
    triggered_at: Optional[str] = None
    cancelled_at: Optional[str] = None
    cancel_reason: Optional[CancelReason] = None

    symbol: str
    exchange: str
    side: Literal["LONG", "SHORT"]

    created_at: str = Field(
        default_factory=lambda: datetime.now(timezone.utc).isoformat()
    )
    updated_at: str = Field(
        default_factory=lambda: datetime.now(timezone.utc).isoformat()
    )

    class Config:
        extra = "ignore"


# --- Request models ---


class CreateTriggerRequest(BaseModel):
    """Create a single trigger order."""

    position_id: str
    type: TriggerType
    trigger_price: float = Field(gt=0)
    quantity: int = Field(gt=0)


class CreateOCORequest(BaseModel):
    """Create an OCO pair (SL + TP) in one call."""

    position_id: str
    triggers: List[CreateTriggerRequest] = Field(min_length=2, max_length=2)


class CreateTriggerBody(BaseModel):
    """Accepts either a single trigger or an OCO pair.

    Send *one* of ``position_id``+``type``+``trigger_price``+``quantity``
    (single) **or** ``position_id``+``triggers`` (OCO pair).
    """

    # Single trigger fields
    position_id: str
    type: Optional[TriggerType] = None
    trigger_price: Optional[float] = Field(None, gt=0)
    quantity: Optional[int] = Field(None, gt=0)

    # OCO pair field
    triggers: Optional[List[CreateTriggerRequest]] = None


class ModifyTriggerRequest(BaseModel):
    """Modify an existing trigger order."""

    trigger_price: Optional[float] = Field(None, gt=0)
    quantity: Optional[int] = Field(None, gt=0)


# --- Response models ---


class TriggerOrderResponse(BaseModel):
    """API response for a single trigger order."""

    id: str
    user_id: str
    position_id: str
    oco_group_id: Optional[str]
    type: TriggerType
    trigger_price: float
    quantity: int
    status: TriggerStatus
    execution_price: Optional[float]
    triggered_at: Optional[str]
    cancelled_at: Optional[str]
    cancel_reason: Optional[CancelReason]
    symbol: str
    exchange: str
    side: str
    created_at: str
    updated_at: str
