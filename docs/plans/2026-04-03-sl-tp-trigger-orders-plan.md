# SL/TP Trigger Orders — Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Replace the position-level SL/TP system with independent trigger orders (GTT/OCO model) that support partial quantities, multiple price levels, and One-Cancels-Other pairing.

**Architecture:** New `trigger_orders` MongoDB collection with its own router, in-memory cache in the trading engine, and a side-drawer UI in the frontend. The old position-level SL/TP fields are removed entirely. Trigger monitoring replaces the existing `_check_sl_tp_inline` and `_monitor_stop_loss_take_profit` methods.

**Tech Stack:** FastAPI (backend), MongoDB/Motor (storage), Next.js 15/React 19 (frontend), Shadcn UI (components), Zustand (state), WebSocket (real-time events)

**Design Doc:** `docs/plans/2026-04-03-sl-tp-trigger-orders-design.md`

---

## Task 1: Backend — TriggerOrder Data Model & MongoDB Setup

**Files:**
- Create: `astrader-backend/app/models/triggers.py`
- Modify: `astrader-backend/app/core/mongodb.py`

**Step 1: Create the TriggerOrder Pydantic models**

Create `astrader-backend/app/models/triggers.py`:

```python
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
```

**Step 2: Add MongoDB index creation helper**

In `astrader-backend/app/core/mongodb.py`, add an `ensure_trigger_indexes` function that will be called on startup. Add it after the existing `get_database()` function:

```python
async def ensure_trigger_indexes():
    """Create indexes for the trigger_orders collection."""
    db = get_database()
    coll = db.trigger_orders
    await coll.create_index([("user_id", 1), ("status", 1)])
    await coll.create_index([("position_id", 1), ("status", 1)])
    await coll.create_index([("oco_group_id", 1)])
    await coll.create_index([("status", 1), ("type", 1)])
```

**Step 3: Commit**

```
feat: add TriggerOrder data model and MongoDB indexes
```

---

## Task 2: Backend — Triggers Router (CRUD API)

**Files:**
- Create: `astrader-backend/app/routers/triggers.py`
- Modify: `astrader-backend/app/routers/__init__.py`
- Modify: `astrader-backend/app/main.py:26-37` (imports) and `main.py:363-368` (router registration)

**Step 1: Create the triggers router**

Create `astrader-backend/app/routers/triggers.py`:

```python
"""
Trigger order endpoints — independent SL/TP management.

Trigger orders monitor price and auto-close partial/full position quantities.
Supports OCO (One-Cancels-Other) pairing.
"""

import uuid
from datetime import datetime, timezone
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query, status

from app.core.auth import get_current_active_user
from app.core.mongodb import get_database
from app.core.trading_engine import get_trading_engine
from app.models.triggers import (
    CreateTriggerBody,
    ModifyTriggerRequest,
    TriggerOrder,
    TriggerOrderResponse,
)

router = APIRouter(prefix="/triggers", tags=["Triggers"])


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

async def _get_position_or_404(position_id: str, user_id: str):
    """Return the in-memory Position or raise 404."""
    engine = get_trading_engine()
    user_positions = engine._positions.get(user_id, {})
    position = user_positions.get(position_id)
    if not position:
        raise HTTPException(status_code=404, detail="Position not found")
    return position


async def _active_trigger_qty(position_id: str) -> int:
    """Sum of quantities across all ACTIVE triggers for a position."""
    db = get_database()
    pipeline = [
        {"$match": {"position_id": position_id, "status": "ACTIVE"}},
        {"$group": {"_id": None, "total": {"$sum": "$quantity"}}},
    ]
    result = await db.trigger_orders.aggregate(pipeline).to_list(1)
    return result[0]["total"] if result else 0


def _validate_trigger_price(trigger_type: str, trigger_price: float, current_price: float, side: str):
    """Validate trigger price is on the correct side of current price."""
    if side == "LONG":
        if trigger_type == "STOP_LOSS" and trigger_price >= current_price:
            raise HTTPException(
                status_code=400,
                detail=f"LONG SL must be below current price ({current_price})"
            )
        if trigger_type == "TAKE_PROFIT" and trigger_price <= current_price:
            raise HTTPException(
                status_code=400,
                detail=f"LONG TP must be above current price ({current_price})"
            )
    else:  # SHORT
        if trigger_type == "STOP_LOSS" and trigger_price <= current_price:
            raise HTTPException(
                status_code=400,
                detail=f"SHORT SL must be above current price ({current_price})"
            )
        if trigger_type == "TAKE_PROFIT" and trigger_price >= current_price:
            raise HTTPException(
                status_code=400,
                detail=f"SHORT TP must be below current price ({current_price})"
            )


# ---------------------------------------------------------------------------
# Create
# ---------------------------------------------------------------------------

@router.post("/", status_code=status.HTTP_201_CREATED)
async def create_trigger(
    body: CreateTriggerBody,
    current_user: dict = Depends(get_current_active_user),
):
    """Create a single trigger or an OCO pair."""
    user_id = current_user["id"]
    position = await _get_position_or_404(body.position_id, user_id)
    current_price = float(position.current_price)
    side = position.side.value  # "LONG" or "SHORT"

    db = get_database()
    now = datetime.now(timezone.utc).isoformat()

    # Determine if single or OCO
    if body.triggers:
        # --- OCO pair ---
        if len(body.triggers) != 2:
            raise HTTPException(status_code=400, detail="OCO requires exactly 2 triggers")

        types = {t.type for t in body.triggers}
        if types != {"STOP_LOSS", "TAKE_PROFIT"}:
            raise HTTPException(status_code=400, detail="OCO pair must have one STOP_LOSS and one TAKE_PROFIT")

        # Validate same quantity
        if body.triggers[0].quantity != body.triggers[1].quantity:
            raise HTTPException(status_code=400, detail="OCO pair must have same quantity")

        qty = body.triggers[0].quantity
        existing_qty = await _active_trigger_qty(body.position_id)
        if existing_qty + qty > position.quantity:
            raise HTTPException(
                status_code=400,
                detail=f"Total trigger qty ({existing_qty + qty}) exceeds position qty ({position.quantity})"
            )

        oco_group_id = str(uuid.uuid4())
        created = []

        for t in body.triggers:
            _validate_trigger_price(t.type, t.trigger_price, current_price, side)

            trigger = TriggerOrder(
                user_id=user_id,
                position_id=body.position_id,
                oco_group_id=oco_group_id,
                type=t.type,
                trigger_price=t.trigger_price,
                quantity=t.quantity,
                symbol=position.symbol,
                exchange=position.exchange,
                side=side,
                created_at=now,
                updated_at=now,
            )
            await db.trigger_orders.insert_one(trigger.model_dump())
            created.append(trigger)

        # Register in trading engine memory
        engine = get_trading_engine()
        for t in created:
            engine._register_trigger(t)

        return {"success": True, "triggers": [t.model_dump() for t in created]}

    elif body.type and body.trigger_price and body.quantity:
        # --- Single trigger ---
        _validate_trigger_price(body.type, body.trigger_price, current_price, side)

        existing_qty = await _active_trigger_qty(body.position_id)
        if existing_qty + body.quantity > position.quantity:
            raise HTTPException(
                status_code=400,
                detail=f"Total trigger qty ({existing_qty + body.quantity}) exceeds position qty ({position.quantity})"
            )

        trigger = TriggerOrder(
            user_id=user_id,
            position_id=body.position_id,
            type=body.type,
            trigger_price=body.trigger_price,
            quantity=body.quantity,
            symbol=position.symbol,
            exchange=position.exchange,
            side=side,
            created_at=now,
            updated_at=now,
        )
        await db.trigger_orders.insert_one(trigger.model_dump())

        engine = get_trading_engine()
        engine._register_trigger(trigger)

        return {"success": True, "triggers": [trigger.model_dump()]}

    else:
        raise HTTPException(
            status_code=400,
            detail="Provide either (type, trigger_price, quantity) for a single trigger or 'triggers' for an OCO pair"
        )


# ---------------------------------------------------------------------------
# List / Get
# ---------------------------------------------------------------------------

@router.get("/")
async def list_triggers(
    current_user: dict = Depends(get_current_active_user),
    status_filter: Optional[str] = Query(None, alias="status"),
    position_id: Optional[str] = None,
    trigger_type: Optional[str] = Query(None, alias="type"),
):
    """List trigger orders for the current user."""
    db = get_database()
    query: dict = {"user_id": current_user["id"]}

    if status_filter:
        query["status"] = status_filter
    else:
        query["status"] = "ACTIVE"  # Default to active triggers

    if position_id:
        query["position_id"] = position_id
    if trigger_type:
        query["type"] = trigger_type

    docs = await db.trigger_orders.find(query).sort("created_at", -1).to_list(500)

    # Strip MongoDB _id
    for doc in docs:
        doc.pop("_id", None)

    return {"success": True, "triggers": docs}


@router.get("/history")
async def trigger_history(
    current_user: dict = Depends(get_current_active_user),
    page: int = Query(1, ge=1),
    limit: int = Query(50, ge=1, le=200),
    trigger_type: Optional[str] = Query(None, alias="type"),
    symbol: Optional[str] = None,
):
    """Return triggered and cancelled trigger orders (history)."""
    db = get_database()
    query: dict = {
        "user_id": current_user["id"],
        "status": {"$in": ["TRIGGERED", "CANCELLED", "FAILED"]},
    }
    if trigger_type:
        query["type"] = trigger_type
    if symbol:
        query["symbol"] = symbol

    skip = (page - 1) * limit
    docs = await db.trigger_orders.find(query).sort("updated_at", -1).skip(skip).limit(limit).to_list(limit)
    total = await db.trigger_orders.count_documents(query)

    for doc in docs:
        doc.pop("_id", None)

    return {"success": True, "triggers": docs, "total": total, "page": page, "limit": limit}


@router.get("/{trigger_id}")
async def get_trigger(
    trigger_id: str,
    current_user: dict = Depends(get_current_active_user),
):
    """Get a single trigger order."""
    db = get_database()
    doc = await db.trigger_orders.find_one({"id": trigger_id, "user_id": current_user["id"]})
    if not doc:
        raise HTTPException(status_code=404, detail="Trigger not found")
    doc.pop("_id", None)
    return {"success": True, "trigger": doc}


# ---------------------------------------------------------------------------
# Modify
# ---------------------------------------------------------------------------

@router.put("/{trigger_id}")
async def modify_trigger(
    trigger_id: str,
    body: ModifyTriggerRequest,
    current_user: dict = Depends(get_current_active_user),
):
    """Modify an active trigger order (price and/or quantity)."""
    user_id = current_user["id"]
    db = get_database()

    doc = await db.trigger_orders.find_one({"id": trigger_id, "user_id": user_id, "status": "ACTIVE"})
    if not doc:
        raise HTTPException(status_code=404, detail="Active trigger not found")

    position = await _get_position_or_404(doc["position_id"], user_id)
    current_price = float(position.current_price)
    side = doc["side"]

    updates: dict = {"updated_at": datetime.now(timezone.utc).isoformat()}

    if body.trigger_price is not None:
        _validate_trigger_price(doc["type"], body.trigger_price, current_price, side)
        updates["trigger_price"] = body.trigger_price

    if body.quantity is not None:
        # Validate total qty: (existing active total - this trigger's qty + new qty) <= position qty
        existing_total = await _active_trigger_qty(doc["position_id"])
        new_total = existing_total - doc["quantity"] + body.quantity
        if new_total > position.quantity:
            raise HTTPException(
                status_code=400,
                detail=f"Total trigger qty ({new_total}) exceeds position qty ({position.quantity})"
            )
        updates["quantity"] = body.quantity

    await db.trigger_orders.update_one({"id": trigger_id}, {"$set": updates})

    # Update in-memory
    engine = get_trading_engine()
    engine._update_trigger_in_memory(trigger_id, updates)

    updated = await db.trigger_orders.find_one({"id": trigger_id})
    updated.pop("_id", None)
    return {"success": True, "trigger": updated}


# ---------------------------------------------------------------------------
# Cancel
# ---------------------------------------------------------------------------

@router.delete("/{trigger_id}")
async def cancel_trigger(
    trigger_id: str,
    current_user: dict = Depends(get_current_active_user),
):
    """Cancel a single trigger order."""
    user_id = current_user["id"]
    db = get_database()

    doc = await db.trigger_orders.find_one({"id": trigger_id, "user_id": user_id, "status": "ACTIVE"})
    if not doc:
        raise HTTPException(status_code=404, detail="Active trigger not found")

    now = datetime.now(timezone.utc).isoformat()

    # Cancel this trigger
    await db.trigger_orders.update_one(
        {"id": trigger_id},
        {"$set": {"status": "CANCELLED", "cancel_reason": "USER_CANCELLED", "cancelled_at": now, "updated_at": now}},
    )

    # If OCO, cancel the counterpart too
    if doc.get("oco_group_id"):
        await db.trigger_orders.update_many(
            {"oco_group_id": doc["oco_group_id"], "status": "ACTIVE", "id": {"$ne": trigger_id}},
            {"$set": {"status": "CANCELLED", "cancel_reason": "USER_CANCELLED", "cancelled_at": now, "updated_at": now}},
        )

    # Remove from engine memory
    engine = get_trading_engine()
    engine._remove_trigger_from_memory(trigger_id)
    if doc.get("oco_group_id"):
        engine._remove_oco_group_from_memory(doc["oco_group_id"])

    return {"success": True, "message": "Trigger cancelled"}


@router.delete("/position/{position_id}")
async def cancel_all_triggers_for_position(
    position_id: str,
    current_user: dict = Depends(get_current_active_user),
):
    """Cancel all active triggers for a position."""
    user_id = current_user["id"]
    db = get_database()
    now = datetime.now(timezone.utc).isoformat()

    result = await db.trigger_orders.update_many(
        {"position_id": position_id, "user_id": user_id, "status": "ACTIVE"},
        {"$set": {"status": "CANCELLED", "cancel_reason": "USER_CANCELLED", "cancelled_at": now, "updated_at": now}},
    )

    # Remove from engine memory
    engine = get_trading_engine()
    engine._remove_triggers_for_position(position_id)

    return {"success": True, "cancelled_count": result.modified_count}
```

**Step 2: Register the router**

In `astrader-backend/app/routers/__init__.py`, add:
```python
from app.routers.triggers import router as triggers_router
```
And add `"triggers_router"` to `__all__`.

In `astrader-backend/app/main.py`, add the import at the top (around line 37):
```python
from app.routers.triggers import router as triggers_router
```

Add router registration after the positions router (around line 367):
```python
app.include_router(triggers_router, prefix="/api")
```

**Step 3: Commit**

```
feat: add triggers router with full CRUD API
```

---

## Task 3: Backend — Trading Engine Trigger Memory & Monitoring

This is the core task — adding trigger caches to the engine and replacing the old SL/TP monitoring.

**Files:**
- Modify: `astrader-backend/app/core/trading_engine.py`

### Step 1: Add TriggerOrder dataclass and caches to engine

Near the existing `Position` dataclass (line ~192), add a new `TriggerOrderEntry` dataclass for in-memory representation. Then update `TradingEngine.__init__` (line ~331) to add trigger caches.

Add after the `Order` dataclass (around line 305):

```python
@dataclass
class TriggerOrderEntry:
    """In-memory representation of a trigger order."""
    id: str
    user_id: str
    position_id: str
    oco_group_id: Optional[str]
    type: str  # "STOP_LOSS" or "TAKE_PROFIT"
    trigger_price: Decimal
    quantity: int
    status: str  # "ACTIVE"
    symbol: str
    exchange: str
    side: str  # "LONG" or "SHORT"
```

In `__init__` (line ~331), add after `self._positions_by_symbol`:

```python
# Trigger order caches
self._triggers: Dict[str, Dict[str, TriggerOrderEntry]] = {}  # user_id -> {trigger_id -> entry}
self._symbol_triggers: Dict[str, List[TriggerOrderEntry]] = {}  # "MCX:GOLD" -> [entries]
self._trigger_monitor_task: Optional[asyncio.Task] = None
```

### Step 2: Add trigger registration/removal helper methods

Add these methods to `TradingEngine` (after the `_remove_from_symbol_index` method):

```python
# -------------------------------------------------------------------------
# Trigger Order Memory Management
# -------------------------------------------------------------------------

def _register_trigger(self, trigger) -> None:
    """Register a trigger order in memory caches (from Pydantic model or DB doc)."""
    entry = TriggerOrderEntry(
        id=trigger.id if hasattr(trigger, 'id') else trigger["id"],
        user_id=trigger.user_id if hasattr(trigger, 'user_id') else trigger["user_id"],
        position_id=trigger.position_id if hasattr(trigger, 'position_id') else trigger["position_id"],
        oco_group_id=trigger.oco_group_id if hasattr(trigger, 'oco_group_id') else trigger.get("oco_group_id"),
        type=trigger.type if hasattr(trigger, 'type') else trigger["type"],
        trigger_price=Decimal(str(trigger.trigger_price if hasattr(trigger, 'trigger_price') else trigger["trigger_price"])),
        quantity=trigger.quantity if hasattr(trigger, 'quantity') else trigger["quantity"],
        status="ACTIVE",
        symbol=trigger.symbol if hasattr(trigger, 'symbol') else trigger["symbol"],
        exchange=trigger.exchange if hasattr(trigger, 'exchange') else trigger["exchange"],
        side=trigger.side if hasattr(trigger, 'side') else trigger["side"],
    )

    # Add to user index
    if entry.user_id not in self._triggers:
        self._triggers[entry.user_id] = {}
    self._triggers[entry.user_id][entry.id] = entry

    # Add to symbol index
    symbol_key = f"{entry.exchange}:{entry.symbol}"
    if symbol_key not in self._symbol_triggers:
        self._symbol_triggers[symbol_key] = []
    self._symbol_triggers[symbol_key].append(entry)

def _remove_trigger_from_memory(self, trigger_id: str) -> None:
    """Remove a single trigger from all memory caches."""
    for user_id, triggers in self._triggers.items():
        if trigger_id in triggers:
            entry = triggers.pop(trigger_id)
            symbol_key = f"{entry.exchange}:{entry.symbol}"
            if symbol_key in self._symbol_triggers:
                self._symbol_triggers[symbol_key] = [
                    t for t in self._symbol_triggers[symbol_key] if t.id != trigger_id
                ]
            return

def _remove_oco_group_from_memory(self, oco_group_id: str) -> None:
    """Remove all triggers in an OCO group from memory."""
    for user_id, triggers in list(self._triggers.items()):
        to_remove = [tid for tid, t in triggers.items() if t.oco_group_id == oco_group_id]
        for tid in to_remove:
            self._remove_trigger_from_memory(tid)

def _remove_triggers_for_position(self, position_id: str) -> None:
    """Remove all triggers for a position from memory."""
    for user_id, triggers in list(self._triggers.items()):
        to_remove = [tid for tid, t in triggers.items() if t.position_id == position_id]
        for tid in to_remove:
            self._remove_trigger_from_memory(tid)

def _update_trigger_in_memory(self, trigger_id: str, updates: dict) -> None:
    """Apply updates to a trigger in memory."""
    for user_id, triggers in self._triggers.items():
        if trigger_id in triggers:
            entry = triggers[trigger_id]
            if "trigger_price" in updates:
                entry.trigger_price = Decimal(str(updates["trigger_price"]))
            if "quantity" in updates:
                entry.quantity = updates["quantity"]
            return
```

### Step 3: Add `_load_active_triggers` method

Add after `_load_all_positions` (around line 492):

```python
async def _load_active_triggers(self):
    """Load all ACTIVE trigger orders from database into memory at startup."""
    try:
        db = get_database()
        docs = await db.trigger_orders.find({"status": "ACTIVE"}).to_list(10000)

        for doc in docs:
            self._register_trigger(doc)

        total = sum(len(t) for t in self._triggers.values())
        logger.info(f"Loaded {total} active trigger orders from database")
    except Exception as e:
        logger.error(f"Error loading trigger orders: {e}")
```

### Step 4: Replace `_check_sl_tp_inline` with trigger checking

Replace the `_check_sl_tp_inline` method (lines 1479-1526) and the code that calls it (line 1470-1471) with new trigger-aware logic.

The call site in `_on_price_update` (around line 1470) currently reads:
```python
if position.stop_loss or position.take_profit:
    await self._check_sl_tp_inline(position, user_id)
```

Replace with:
```python
# Check trigger orders for this symbol
await self._check_triggers_for_symbol(f"{position.exchange}:{position.symbol}")
```

Replace the `_check_sl_tp_inline` method with:

```python
async def _check_triggers_for_symbol(self, symbol_key: str):
    """Check all active trigger orders for a symbol against current price."""
    triggers = self._symbol_triggers.get(symbol_key, [])
    if not triggers:
        return

    for entry in list(triggers):  # list() copy since we may modify during iteration
        if entry.status != "ACTIVE":
            continue

        # Get current price from the position
        position = None
        user_positions = self._positions.get(entry.user_id, {})
        position = user_positions.get(entry.position_id)
        if not position:
            continue

        current_price = position.current_price
        triggered = False

        if entry.type == "STOP_LOSS":
            if entry.side == "LONG" and current_price <= entry.trigger_price:
                triggered = True
            elif entry.side == "SHORT" and current_price >= entry.trigger_price:
                triggered = True
        elif entry.type == "TAKE_PROFIT":
            if entry.side == "LONG" and current_price >= entry.trigger_price:
                triggered = True
            elif entry.side == "SHORT" and current_price <= entry.trigger_price:
                triggered = True

        if triggered:
            # Mark as TRIGGERED in memory immediately to prevent double-fire
            entry.status = "TRIGGERED"
            await self._execute_trigger(entry, float(current_price))
```

### Step 5: Add `_execute_trigger` method

```python
async def _execute_trigger(self, entry: TriggerOrderEntry, execution_price: float):
    """Execute a fired trigger: close position qty, cancel OCO, update DB."""
    logger.info(
        f"Trigger {entry.type} fired for {entry.exchange}:{entry.symbol} "
        f"qty={entry.quantity} @ {execution_price}"
    )

    db = get_database()
    connection_manager = get_connection_manager()
    now = datetime.now(timezone.utc).isoformat()

    try:
        # 1. Close the position (partial or full)
        pnl = await self._close_position(
            entry.position_id,
            entry.user_id,
            Decimal(str(execution_price)),
            quantity=entry.quantity,
        )

        # 2. Update trigger in DB
        await db.trigger_orders.update_one(
            {"id": entry.id},
            {"$set": {
                "status": "TRIGGERED",
                "execution_price": execution_price,
                "triggered_at": now,
                "updated_at": now,
            }},
        )

        # 3. Remove from memory
        self._remove_trigger_from_memory(entry.id)

        # 4. Cancel OCO counterparts
        if entry.oco_group_id:
            await db.trigger_orders.update_many(
                {"oco_group_id": entry.oco_group_id, "status": "ACTIVE"},
                {"$set": {
                    "status": "CANCELLED",
                    "cancel_reason": "OCO_COUNTERPART_TRIGGERED",
                    "cancelled_at": now,
                    "updated_at": now,
                }},
            )
            self._remove_oco_group_from_memory(entry.oco_group_id)

        # 5. Check if remaining position qty still supports remaining triggers
        position = self._positions.get(entry.user_id, {}).get(entry.position_id)
        if position:
            await self._trim_excess_triggers(entry.position_id, entry.user_id, position.quantity)
        else:
            # Position fully closed — cancel all remaining triggers
            await self._cancel_all_triggers_for_position(entry.position_id, "POSITION_CLOSED")

        # 6. Send WebSocket notification
        await connection_manager.send_to_user(entry.user_id, {
            "type": "trigger_fired",
            "data": {
                "triggerId": entry.id,
                "positionId": entry.position_id,
                "symbol": f"{entry.exchange}:{entry.symbol}",
                "triggerType": entry.type,
                "triggerPrice": float(entry.trigger_price),
                "executionPrice": execution_price,
                "quantity": entry.quantity,
                "pnl": float(pnl),
                "ocoGroupId": entry.oco_group_id,
            },
        })

    except Exception as e:
        logger.error(f"Failed to execute trigger {entry.id}: {e}")
        # Mark as FAILED
        await db.trigger_orders.update_one(
            {"id": entry.id},
            {"$set": {"status": "FAILED", "updated_at": now}},
        )
        self._remove_trigger_from_memory(entry.id)
```

### Step 6: Add helper methods for trigger cleanup

```python
async def _trim_excess_triggers(self, position_id: str, user_id: str, remaining_qty: int):
    """Cancel newest triggers if total active qty exceeds remaining position qty."""
    db = get_database()
    now = datetime.now(timezone.utc).isoformat()

    active_docs = await db.trigger_orders.find(
        {"position_id": position_id, "status": "ACTIVE"}
    ).sort("created_at", -1).to_list(100)

    total_qty = sum(d["quantity"] for d in active_docs)

    for doc in active_docs:
        if total_qty <= remaining_qty:
            break
        # Cancel this trigger (newest first)
        await db.trigger_orders.update_one(
            {"id": doc["id"]},
            {"$set": {
                "status": "CANCELLED",
                "cancel_reason": "INSUFFICIENT_QUANTITY",
                "cancelled_at": now,
                "updated_at": now,
            }},
        )
        self._remove_trigger_from_memory(doc["id"])
        total_qty -= doc["quantity"]

        # Notify
        connection_manager = get_connection_manager()
        await connection_manager.send_to_user(user_id, {
            "type": "trigger_cancelled",
            "data": {
                "triggerId": doc["id"],
                "reason": "INSUFFICIENT_QUANTITY",
                "positionId": position_id,
            },
        })


async def _cancel_all_triggers_for_position(self, position_id: str, reason: str):
    """Cancel all ACTIVE triggers for a position in DB and memory."""
    db = get_database()
    now = datetime.now(timezone.utc).isoformat()

    await db.trigger_orders.update_many(
        {"position_id": position_id, "status": "ACTIVE"},
        {"$set": {
            "status": "CANCELLED",
            "cancel_reason": reason,
            "cancelled_at": now,
            "updated_at": now,
        }},
    )
    self._remove_triggers_for_position(position_id)
```

### Step 7: Replace `_monitor_stop_loss_take_profit` background task

Replace the entire `_monitor_stop_loss_take_profit` method (lines 1532-1632) with:

```python
async def _monitor_triggers(self):
    """Background task to check all active triggers (safety net for missed ticks)."""
    logger.info("Trigger monitor started")

    while True:
        try:
            await asyncio.sleep(10)

            for user_id, triggers in list(self._triggers.items()):
                for entry in list(triggers.values()):
                    if entry.status != "ACTIVE":
                        continue

                    position = self._positions.get(user_id, {}).get(entry.position_id)
                    if not position:
                        continue

                    current_price = position.current_price
                    triggered = False

                    if entry.type == "STOP_LOSS":
                        if entry.side == "LONG" and current_price <= entry.trigger_price:
                            triggered = True
                        elif entry.side == "SHORT" and current_price >= entry.trigger_price:
                            triggered = True
                    elif entry.type == "TAKE_PROFIT":
                        if entry.side == "LONG" and current_price >= entry.trigger_price:
                            triggered = True
                        elif entry.side == "SHORT" and current_price <= entry.trigger_price:
                            triggered = True

                    if triggered:
                        entry.status = "TRIGGERED"
                        await self._execute_trigger(entry, float(current_price))

        except asyncio.CancelledError:
            break
        except Exception as e:
            logger.error(f"Error in trigger monitor: {e}")
            await asyncio.sleep(5)
```

### Step 8: Update `start()` and `stop()` methods

In `start()` (line ~352):
- After `await self._load_all_positions()` (line 358), add: `await self._load_active_triggers()`
- Replace line 368 (`self._sl_tp_monitor_task = ...`) with: `self._trigger_monitor_task = asyncio.create_task(self._monitor_triggers())`

In `stop()` (line ~566):
- Replace `if self._sl_tp_monitor_task: self._sl_tp_monitor_task.cancel()` with: `if self._trigger_monitor_task: self._trigger_monitor_task.cancel()`

### Step 9: Update `_close_position` to cancel triggers on full close

In `_close_position`, after the full-close block that deletes from database (around line 1330), add:

```python
# Cancel all remaining triggers for this position
await self._cancel_all_triggers_for_position(position_id, "POSITION_CLOSED")
```

And after the partial-close block (around line 1302), add:

```python
# Trim triggers if remaining qty can no longer support them
await self._trim_excess_triggers(position_id, user_id, remaining_qty)
```

### Step 10: Remove old SL/TP fields from Position

In the `Position` dataclass (line ~192), remove:
```python
stop_loss: Optional[Decimal] = None
take_profit: Optional[Decimal] = None
```

In `Position.to_dict()` (line ~234), remove:
```python
"stopLoss": float(self.stop_loss) if self.stop_loss else None,
"takeProfit": float(self.take_profit) if self.take_profit else None,
```

In `_doc_to_position` (line ~2160), remove the stop_loss/take_profit parsing:
```python
stop_loss = doc.get("stop_loss") or doc.get("stopLoss")
take_profit = doc.get("take_profit") or doc.get("takeProfit")
```
And remove them from the Position constructor call.

In `_save_position_to_history` (line ~2111), remove:
```python
"stop_loss": float(position.stop_loss) if position.stop_loss else None,
"take_profit": float(position.take_profit) if position.take_profit else None,
```

In the `Order` dataclass (line ~258), keep `stop_loss` and `take_profit` — these represent the *intent* at order time and will be used to auto-create triggers after execution.

### Step 11: Update `_execute_order` to auto-create triggers

In `_execute_order` (line ~957), after a new position is created and saved (around line 1018-1020), add:

```python
# Auto-create trigger orders from order-level SL/TP
if order.stop_loss or order.take_profit:
    await self._auto_create_triggers_from_order(order, position)
```

Add the helper method:

```python
async def _auto_create_triggers_from_order(self, order: Order, position: Position):
    """Create trigger orders from SL/TP set at order time."""
    from app.models.triggers import TriggerOrder as TriggerOrderModel
    import uuid as _uuid

    db = get_database()
    now = datetime.now(timezone.utc).isoformat()
    side = position.side.value
    oco_group_id = str(_uuid.uuid4()) if (order.stop_loss and order.take_profit) else None

    triggers = []
    if order.stop_loss:
        t = TriggerOrderModel(
            user_id=order.user_id,
            position_id=position.id,
            oco_group_id=oco_group_id,
            type="STOP_LOSS",
            trigger_price=float(order.stop_loss),
            quantity=order.quantity,
            symbol=position.symbol,
            exchange=position.exchange,
            side=side,
            created_at=now,
            updated_at=now,
        )
        triggers.append(t)

    if order.take_profit:
        t = TriggerOrderModel(
            user_id=order.user_id,
            position_id=position.id,
            oco_group_id=oco_group_id,
            type="TAKE_PROFIT",
            trigger_price=float(order.take_profit),
            quantity=order.quantity,
            symbol=position.symbol,
            exchange=position.exchange,
            side=side,
            created_at=now,
            updated_at=now,
        )
        triggers.append(t)

    for t in triggers:
        await db.trigger_orders.insert_one(t.model_dump())
        self._register_trigger(t)

    logger.info(f"Auto-created {len(triggers)} trigger(s) for position {position.id}")
```

### Step 12: Call ensure_trigger_indexes on startup

In `main.py` lifespan, after `await start_trading_engine()` (around line 246), add:

```python
from app.core.mongodb import ensure_trigger_indexes
await ensure_trigger_indexes()
```

### Step 13: Commit

```
feat: replace position-level SL/TP with trigger order engine
```

---

## Task 4: Backend — Migration Script

**Files:**
- Create: `astrader-backend/scripts/migrate_sl_tp_to_triggers.py`

**Step 1: Create the migration script**

```python
"""
One-time migration: convert position-level SL/TP to trigger orders.

Run once during deployment:
    python -m scripts.migrate_sl_tp_to_triggers
"""

import asyncio
import uuid
from datetime import datetime, timezone

from motor.motor_asyncio import AsyncIOMotorClient

from app.core.config import settings


async def migrate():
    client = AsyncIOMotorClient(settings.mongo_url)
    db = client[settings.db_name]

    positions = await db.positions.find({
        "$or": [
            {"stop_loss": {"$ne": None}},
            {"take_profit": {"$ne": None}},
            {"stopLoss": {"$ne": None}},
            {"takeProfit": {"$ne": None}},
        ]
    }).to_list(10000)

    print(f"Found {len(positions)} positions with SL/TP to migrate")

    migrated = 0
    for pos in positions:
        user_id = pos.get("user_id") or pos.get("userId")
        position_id = pos["id"]
        symbol = pos["symbol"]
        exchange = pos["exchange"]
        side = pos["side"]
        quantity = pos["quantity"]
        sl = pos.get("stop_loss") or pos.get("stopLoss")
        tp = pos.get("take_profit") or pos.get("takeProfit")
        now = datetime.now(timezone.utc).isoformat()

        # Normalize side to LONG/SHORT
        if side in ("BUY", "LONG"):
            side = "LONG"
        else:
            side = "SHORT"

        oco_group_id = str(uuid.uuid4()) if (sl and tp) else None

        if sl:
            trigger = {
                "id": str(uuid.uuid4()),
                "user_id": user_id,
                "position_id": position_id,
                "oco_group_id": oco_group_id,
                "type": "STOP_LOSS",
                "trigger_price": float(sl),
                "quantity": quantity,
                "status": "ACTIVE",
                "execution_price": None,
                "triggered_at": None,
                "cancelled_at": None,
                "cancel_reason": None,
                "symbol": symbol,
                "exchange": exchange,
                "side": side,
                "created_at": now,
                "updated_at": now,
            }
            await db.trigger_orders.insert_one(trigger)
            print(f"  Created SL trigger for {symbol} @ {sl}")

        if tp:
            trigger = {
                "id": str(uuid.uuid4()),
                "user_id": user_id,
                "position_id": position_id,
                "oco_group_id": oco_group_id,
                "type": "TAKE_PROFIT",
                "trigger_price": float(tp),
                "quantity": quantity,
                "status": "ACTIVE",
                "execution_price": None,
                "triggered_at": None,
                "cancelled_at": None,
                "cancel_reason": None,
                "symbol": symbol,
                "exchange": exchange,
                "side": side,
                "created_at": now,
                "updated_at": now,
            }
            await db.trigger_orders.insert_one(trigger)
            print(f"  Created TP trigger for {symbol} @ {tp}")

        # Remove old fields from position
        await db.positions.update_one(
            {"id": position_id},
            {"$unset": {"stop_loss": "", "take_profit": "", "stopLoss": "", "takeProfit": ""}},
        )
        migrated += 1

    print(f"Migrated {migrated} positions. Done.")
    client.close()


if __name__ == "__main__":
    asyncio.run(migrate())
```

**Step 2: Commit**

```
feat: add SL/TP migration script
```

---

## Task 5: Frontend — Trigger API Client & Types

**Files:**
- Modify: `astrader-frontend/lib/api/trading.ts`

**Step 1: Add trigger types and API functions**

At the end of the types section (after the `Position` interface, around line 111), add:

```typescript
// ==================== Trigger Order Types ====================

export type TriggerType = 'STOP_LOSS' | 'TAKE_PROFIT';
export type TriggerStatus = 'ACTIVE' | 'TRIGGERED' | 'CANCELLED' | 'FAILED';

export interface TriggerOrder {
  id: string;
  user_id: string;
  position_id: string;
  oco_group_id?: string;
  type: TriggerType;
  trigger_price: number;
  quantity: number;
  status: TriggerStatus;
  execution_price?: number;
  triggered_at?: string;
  cancelled_at?: string;
  cancel_reason?: string;
  symbol: string;
  exchange: string;
  side: string;
  created_at: string;
  updated_at: string;
}

export interface CreateTriggerParams {
  position_id: string;
  type: TriggerType;
  trigger_price: number;
  quantity: number;
}

export interface CreateOCOParams {
  position_id: string;
  triggers: Array<{
    type: TriggerType;
    trigger_price: number;
    quantity: number;
  }>;
}
```

At the end of the file (after the existing API functions), add:

```typescript
// ==================== Trigger Orders API ====================

export async function getTriggersForPosition(positionId: string): Promise<ApiResponse<TriggerOrder[]>> {
  const res = await apiRequest<{ triggers: TriggerOrder[] }>(`/triggers/?position_id=${positionId}&status=ACTIVE`);
  return { ...res, data: res.data?.triggers || [] } as ApiResponse<TriggerOrder[]>;
}

export async function getAllTriggers(status: string = 'ACTIVE'): Promise<ApiResponse<TriggerOrder[]>> {
  const res = await apiRequest<{ triggers: TriggerOrder[] }>(`/triggers/?status=${status}`);
  return { ...res, data: res.data?.triggers || [] } as ApiResponse<TriggerOrder[]>;
}

export async function getTriggerHistory(
  page: number = 1,
  limit: number = 50,
  type?: TriggerType,
  symbol?: string
): Promise<ApiResponse<{ triggers: TriggerOrder[]; total: number }>> {
  const params = new URLSearchParams({ page: String(page), limit: String(limit) });
  if (type) params.set('type', type);
  if (symbol) params.set('symbol', symbol);
  return apiRequest(`/triggers/history?${params.toString()}`);
}

export async function createTrigger(params: CreateTriggerParams): Promise<ApiResponse<{ triggers: TriggerOrder[] }>> {
  return apiRequest('/triggers/', {
    method: 'POST',
    body: JSON.stringify(params),
  });
}

export async function createOCOTrigger(params: CreateOCOParams): Promise<ApiResponse<{ triggers: TriggerOrder[] }>> {
  return apiRequest('/triggers/', {
    method: 'POST',
    body: JSON.stringify(params),
  });
}

export async function modifyTrigger(
  triggerId: string,
  updates: { trigger_price?: number; quantity?: number }
): Promise<ApiResponse<TriggerOrder>> {
  return apiRequest(`/triggers/${triggerId}`, {
    method: 'PUT',
    body: JSON.stringify(updates),
  });
}

export async function cancelTrigger(triggerId: string): Promise<ApiResponse<void>> {
  return apiRequest(`/triggers/${triggerId}`, { method: 'DELETE' });
}

export async function cancelAllTriggersForPosition(positionId: string): Promise<ApiResponse<void>> {
  return apiRequest(`/triggers/position/${positionId}`, { method: 'DELETE' });
}
```

**Step 2: Remove the old `updatePosition` function** (lines 596-607) — it is replaced by `modifyTrigger` and `createTrigger`.

Actually, keep `updatePosition` for now but mark it deprecated with a comment — other parts of the code may still reference it during the transition.

**Step 3: Remove `stop_loss` and `take_profit` from the `Position` interface** (lines 107-108) and from `transformPosition` (lines 130-131).

**Step 4: Commit**

```
feat: add trigger order types and API client
```

---

## Task 6: Frontend — Trigger Management Drawer Component

**Files:**
- Create: `astrader-frontend/components/trading/TriggerDrawer.tsx`

**Step 1: Create the TriggerDrawer component**

This is the side drawer that opens from the PositionsTable. It shows:
- Position header (symbol, side, qty, LTP, P&L)
- Active triggers list (grouped by OCO pair)
- "Available" lots indicator
- Add new trigger form with OCO option
- Recent trigger history for this position

Create `astrader-frontend/components/trading/TriggerDrawer.tsx`:

```tsx
'use client';

import { useState, useEffect, useCallback } from 'react';
import { toast } from 'sonner';
import { X, Plus, Pencil, Trash2, Shield, Target, Link2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  type Position,
  type TriggerOrder,
  type TriggerType,
  getTriggersForPosition,
  getTriggerHistory,
  createTrigger,
  createOCOTrigger,
  modifyTrigger,
  cancelTrigger,
  formatCurrency,
} from '@/lib/api/trading';
import { useMarketData } from '@/hooks/useWebSocket';

interface TriggerDrawerProps {
  position: Position | null;
  open: boolean;
  onClose: () => void;
  onTriggerChange?: () => void;
}

export function TriggerDrawer({ position, open, onClose, onTriggerChange }: TriggerDrawerProps) {
  const [activeTriggers, setActiveTriggers] = useState<TriggerOrder[]>([]);
  const [historyTriggers, setHistoryTriggers] = useState<TriggerOrder[]>([]);
  const [loading, setLoading] = useState(false);

  // Form state
  const [triggerType, setTriggerType] = useState<TriggerType>('STOP_LOSS');
  const [triggerPrice, setTriggerPrice] = useState<string>('');
  const [triggerQty, setTriggerQty] = useState<number>(1);
  const [isOCO, setIsOCO] = useState(false);
  const [ocoPrice, setOcoPrice] = useState<string>('');
  const [submitting, setSubmitting] = useState(false);

  // Edit state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editPrice, setEditPrice] = useState<string>('');
  const [editQty, setEditQty] = useState<number>(0);

  const symbolKey = position?.exchange ? `${position.exchange}:${position.symbol}` : position?.symbol || '';
  const marketData = useMarketData(symbolKey);
  const currentPrice = marketData?.ltp || position?.current_price || 0;

  const activeQty = activeTriggers.reduce((sum, t) => sum + t.quantity, 0);
  const availableQty = (position?.quantity || 0) - activeQty;

  const loadTriggers = useCallback(async () => {
    if (!position) return;
    setLoading(true);
    try {
      const [activeRes, historyRes] = await Promise.all([
        getTriggersForPosition(position.position_id),
        getTriggerHistory(1, 10, undefined, position.symbol),
      ]);
      if (activeRes.success) setActiveTriggers(activeRes.data || []);
      if (historyRes.success) setHistoryTriggers(historyRes.data?.triggers || []);
    } catch {
      toast.error('Failed to load triggers');
    } finally {
      setLoading(false);
    }
  }, [position]);

  useEffect(() => {
    if (open && position) loadTriggers();
  }, [open, position, loadTriggers]);

  // Group triggers by OCO group
  const ocoGroups: Map<string, TriggerOrder[]> = new Map();
  const standalone: TriggerOrder[] = [];
  for (const t of activeTriggers) {
    if (t.oco_group_id) {
      const group = ocoGroups.get(t.oco_group_id) || [];
      group.push(t);
      ocoGroups.set(t.oco_group_id, group);
    } else {
      standalone.push(t);
    }
  }

  const handleCreate = async () => {
    if (!position) return;
    setSubmitting(true);
    try {
      if (isOCO) {
        const slPrice = triggerType === 'STOP_LOSS' ? parseFloat(triggerPrice) : parseFloat(ocoPrice);
        const tpPrice = triggerType === 'TAKE_PROFIT' ? parseFloat(triggerPrice) : parseFloat(ocoPrice);
        const res = await createOCOTrigger({
          position_id: position.position_id,
          triggers: [
            { type: 'STOP_LOSS', trigger_price: slPrice, quantity: triggerQty },
            { type: 'TAKE_PROFIT', trigger_price: tpPrice, quantity: triggerQty },
          ],
        });
        if (res.success) {
          toast.success('OCO trigger pair created');
          resetForm();
          loadTriggers();
          onTriggerChange?.();
        } else {
          toast.error(res.error || 'Failed to create triggers');
        }
      } else {
        const res = await createTrigger({
          position_id: position.position_id,
          type: triggerType,
          trigger_price: parseFloat(triggerPrice),
          quantity: triggerQty,
        });
        if (res.success) {
          toast.success('Trigger created');
          resetForm();
          loadTriggers();
          onTriggerChange?.();
        } else {
          toast.error(res.error || 'Failed to create trigger');
        }
      }
    } catch {
      toast.error('Failed to create trigger');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCancel = async (triggerId: string) => {
    try {
      const res = await cancelTrigger(triggerId);
      if (res.success) {
        toast.success('Trigger cancelled');
        loadTriggers();
        onTriggerChange?.();
      } else {
        toast.error(res.error || 'Failed to cancel');
      }
    } catch {
      toast.error('Failed to cancel trigger');
    }
  };

  const handleEdit = async (triggerId: string) => {
    try {
      const updates: { trigger_price?: number; quantity?: number } = {};
      if (editPrice) updates.trigger_price = parseFloat(editPrice);
      if (editQty > 0) updates.quantity = editQty;

      const res = await modifyTrigger(triggerId, updates);
      if (res.success) {
        toast.success('Trigger updated');
        setEditingId(null);
        loadTriggers();
        onTriggerChange?.();
      } else {
        toast.error(res.error || 'Failed to update');
      }
    } catch {
      toast.error('Failed to update trigger');
    }
  };

  const resetForm = () => {
    setTriggerPrice('');
    setTriggerQty(1);
    setIsOCO(false);
    setOcoPrice('');
  };

  if (!open || !position) return null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      {/* Backdrop */}
      <div className="absolute inset-0 bg-black/50" onClick={onClose} />

      {/* Drawer */}
      <div className="relative w-full max-w-md bg-gray-900 border-l border-gray-700 overflow-y-auto">
        {/* Header */}
        <div className="sticky top-0 bg-gray-900 border-b border-gray-700 p-4 z-10">
          <div className="flex items-center justify-between mb-2">
            <h2 className="text-lg font-semibold text-gray-100">
              {position.symbol}
              <span className="text-sm text-gray-400 ml-2">{position.exchange}</span>
            </h2>
            <button onClick={onClose} className="text-gray-400 hover:text-gray-200">
              <X className="w-5 h-5" />
            </button>
          </div>
          <div className="flex items-center gap-4 text-sm">
            <span className={position.side === 'LONG' ? 'text-teal-400' : 'text-red-400'}>
              {position.side}
            </span>
            <span className="text-gray-300">{position.quantity} lots @ {formatCurrency(position.avg_price, 2)}</span>
            <span className="text-gray-400">LTP: {formatCurrency(currentPrice, 2)}</span>
            <span className={position.pnl >= 0 ? 'text-teal-400' : 'text-red-400'}>
              {position.pnl >= 0 ? '+' : ''}{formatCurrency(position.pnl, 2)}
            </span>
          </div>
        </div>

        <div className="p-4 space-y-6">
          {/* Active Triggers */}
          <div>
            <h3 className="text-sm font-medium text-gray-300 mb-3">Active Triggers</h3>

            {loading ? (
              <div className="space-y-2">
                {[1, 2].map(i => <div key={i} className="h-16 bg-gray-800 rounded animate-pulse" />)}
              </div>
            ) : activeTriggers.length === 0 ? (
              <p className="text-sm text-gray-500">No active triggers</p>
            ) : (
              <div className="space-y-3">
                {/* OCO Groups */}
                {Array.from(ocoGroups.entries()).map(([groupId, triggers]) => (
                  <div key={groupId} className="border border-blue-500/30 rounded-lg p-3 bg-blue-500/5">
                    <div className="flex items-center gap-2 mb-2">
                      <Link2 className="w-3 h-3 text-blue-400" />
                      <span className="text-xs text-blue-400 font-medium">OCO Pair</span>
                    </div>
                    {triggers.map(t => (
                      <TriggerRow
                        key={t.id}
                        trigger={t}
                        editing={editingId === t.id}
                        editPrice={editPrice}
                        editQty={editQty}
                        onStartEdit={() => { setEditingId(t.id); setEditPrice(String(t.trigger_price)); setEditQty(t.quantity); }}
                        onCancelEdit={() => setEditingId(null)}
                        onSaveEdit={() => handleEdit(t.id)}
                        onCancel={() => handleCancel(t.id)}
                        onEditPriceChange={setEditPrice}
                        onEditQtyChange={setEditQty}
                      />
                    ))}
                  </div>
                ))}

                {/* Standalone */}
                {standalone.map(t => (
                  <div key={t.id} className="border border-gray-700 rounded-lg p-3">
                    <TriggerRow
                      trigger={t}
                      editing={editingId === t.id}
                      editPrice={editPrice}
                      editQty={editQty}
                      onStartEdit={() => { setEditingId(t.id); setEditPrice(String(t.trigger_price)); setEditQty(t.quantity); }}
                      onCancelEdit={() => setEditingId(null)}
                      onSaveEdit={() => handleEdit(t.id)}
                      onCancel={() => handleCancel(t.id)}
                      onEditPriceChange={setEditPrice}
                      onEditQtyChange={setEditQty}
                    />
                  </div>
                ))}
              </div>
            )}

            {/* Available indicator */}
            <div className="mt-3 text-xs text-gray-400">
              Available: <span className={availableQty > 0 ? 'text-yellow-400' : 'text-gray-500'}>{availableQty} lots</span> (no trigger set)
            </div>
          </div>

          {/* Add New Trigger */}
          {availableQty > 0 && (
            <div className="border border-gray-700 rounded-lg p-4">
              <h3 className="text-sm font-medium text-gray-300 mb-3 flex items-center gap-2">
                <Plus className="w-4 h-4" />
                Add New Trigger
              </h3>

              <div className="space-y-3">
                {/* Type selector */}
                <div className="flex gap-2">
                  <button
                    onClick={() => setTriggerType('STOP_LOSS')}
                    className={`flex-1 py-2 px-3 rounded text-sm font-medium transition-colors ${
                      triggerType === 'STOP_LOSS'
                        ? 'bg-red-500/20 text-red-400 border border-red-500/40'
                        : 'bg-gray-800 text-gray-400 border border-gray-700'
                    }`}
                  >
                    <Shield className="w-3 h-3 inline mr-1" />
                    Stop Loss
                  </button>
                  <button
                    onClick={() => setTriggerType('TAKE_PROFIT')}
                    className={`flex-1 py-2 px-3 rounded text-sm font-medium transition-colors ${
                      triggerType === 'TAKE_PROFIT'
                        ? 'bg-teal-500/20 text-teal-400 border border-teal-500/40'
                        : 'bg-gray-800 text-gray-400 border border-gray-700'
                    }`}
                  >
                    <Target className="w-3 h-3 inline mr-1" />
                    Take Profit
                  </button>
                </div>

                {/* Price */}
                <div>
                  <label className="text-xs text-gray-400 mb-1 block">
                    {triggerType === 'STOP_LOSS' ? 'SL' : 'TP'} Price
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    value={triggerPrice}
                    onChange={(e) => setTriggerPrice(e.target.value)}
                    placeholder={`${triggerType === 'STOP_LOSS' ? 'Below' : 'Above'} ${formatCurrency(currentPrice, 2)}`}
                    className="w-full bg-gray-800 border border-gray-600 text-white text-sm rounded px-3 py-2 focus:border-yellow-400 focus:outline-none"
                  />
                </div>

                {/* Quantity */}
                <div>
                  <label className="text-xs text-gray-400 mb-1 block">
                    Quantity ({triggerQty} / {availableQty} available)
                  </label>
                  <input
                    type="range"
                    min={1}
                    max={availableQty}
                    value={triggerQty}
                    onChange={(e) => setTriggerQty(parseInt(e.target.value))}
                    className="w-full accent-yellow-400"
                  />
                  <div className="flex justify-between text-xs text-gray-500 mt-1">
                    <span>1</span>
                    <span>{availableQty}</span>
                  </div>
                </div>

                {/* OCO checkbox */}
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={isOCO}
                    onChange={(e) => setIsOCO(e.target.checked)}
                    className="accent-yellow-400"
                  />
                  <span className="text-sm text-gray-300">Create as OCO pair</span>
                  <Link2 className="w-3 h-3 text-blue-400" />
                </label>

                {/* OCO counterpart price */}
                {isOCO && (
                  <div>
                    <label className="text-xs text-gray-400 mb-1 block">
                      {triggerType === 'STOP_LOSS' ? 'TP' : 'SL'} Price (OCO pair)
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      value={ocoPrice}
                      onChange={(e) => setOcoPrice(e.target.value)}
                      placeholder={`${triggerType === 'STOP_LOSS' ? 'Above' : 'Below'} ${formatCurrency(currentPrice, 2)}`}
                      className="w-full bg-gray-800 border border-gray-600 text-white text-sm rounded px-3 py-2 focus:border-yellow-400 focus:outline-none"
                    />
                  </div>
                )}

                <Button
                  onClick={handleCreate}
                  disabled={submitting || !triggerPrice || (isOCO && !ocoPrice)}
                  className="w-full bg-yellow-400 text-gray-900 hover:bg-yellow-500 disabled:opacity-50"
                >
                  {submitting ? 'Creating...' : isOCO ? 'Create OCO Pair' : 'Create Trigger'}
                </Button>
              </div>
            </div>
          )}

          {/* Recent History */}
          {historyTriggers.length > 0 && (
            <div>
              <h3 className="text-sm font-medium text-gray-300 mb-3">Recent History</h3>
              <div className="space-y-2">
                {historyTriggers.map(t => (
                  <div key={t.id} className="flex items-center justify-between text-xs py-2 border-b border-gray-800">
                    <div className="flex items-center gap-2">
                      <span className={t.type === 'STOP_LOSS' ? 'text-red-400' : 'text-teal-400'}>
                        {t.type === 'STOP_LOSS' ? 'SL' : 'TP'}
                      </span>
                      <span className="text-gray-300">{t.quantity} lot{t.quantity !== 1 ? 's' : ''} @ {formatCurrency(t.trigger_price, 2)}</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className={
                        t.status === 'TRIGGERED' ? 'text-teal-400' :
                        t.status === 'CANCELLED' ? 'text-gray-500' :
                        'text-red-400'
                      }>
                        {t.status}
                      </span>
                      {t.cancel_reason && (
                        <span className="text-gray-600">({t.cancel_reason.replace(/_/g, ' ').toLowerCase()})</span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// --- Sub-component for a single trigger row ---

function TriggerRow({
  trigger,
  editing,
  editPrice,
  editQty,
  onStartEdit,
  onCancelEdit,
  onSaveEdit,
  onCancel,
  onEditPriceChange,
  onEditQtyChange,
}: {
  trigger: TriggerOrder;
  editing: boolean;
  editPrice: string;
  editQty: number;
  onStartEdit: () => void;
  onCancelEdit: () => void;
  onSaveEdit: () => void;
  onCancel: () => void;
  onEditPriceChange: (v: string) => void;
  onEditQtyChange: (v: number) => void;
}) {
  const isSL = trigger.type === 'STOP_LOSS';

  if (editing) {
    return (
      <div className="flex items-center gap-2 py-1">
        <span className={`text-xs font-medium ${isSL ? 'text-red-400' : 'text-teal-400'}`}>
          {isSL ? 'SL' : 'TP'}
        </span>
        <input
          type="number"
          step="0.01"
          value={editPrice}
          onChange={(e) => onEditPriceChange(e.target.value)}
          className="w-24 bg-gray-800 border border-gray-600 text-white text-xs rounded px-2 py-1"
        />
        <input
          type="number"
          value={editQty}
          onChange={(e) => onEditQtyChange(parseInt(e.target.value) || 0)}
          className="w-14 bg-gray-800 border border-gray-600 text-white text-xs rounded px-2 py-1"
          min={1}
        />
        <span className="text-xs text-gray-500">lots</span>
        <button onClick={onSaveEdit} className="text-teal-400 hover:text-teal-300 text-xs">Save</button>
        <button onClick={onCancelEdit} className="text-gray-400 hover:text-gray-300 text-xs">Cancel</button>
      </div>
    );
  }

  return (
    <div className="flex items-center justify-between py-1">
      <div className="flex items-center gap-2">
        <span className={`text-xs font-medium ${isSL ? 'text-red-400' : 'text-teal-400'}`}>
          {isSL ? 'SL' : 'TP'}
        </span>
        <span className="text-sm text-gray-200">
          {trigger.quantity} lot{trigger.quantity !== 1 ? 's' : ''} @ {formatCurrency(trigger.trigger_price, 2)}
        </span>
      </div>
      <div className="flex items-center gap-1">
        <button onClick={onStartEdit} className="p-1 text-gray-400 hover:text-yellow-400">
          <Pencil className="w-3 h-3" />
        </button>
        <button onClick={onCancel} className="p-1 text-gray-400 hover:text-red-400">
          <Trash2 className="w-3 h-3" />
        </button>
      </div>
    </div>
  );
}
```

**Step 2: Commit**

```
feat: add TriggerDrawer component for managing SL/TP triggers
```

---

## Task 7: Frontend — Update PositionsTable

**Files:**
- Modify: `astrader-frontend/components/trading/PositionsTable.tsx`

**Step 1: Replace SL/TP column with Triggers badge**

Key changes:
1. Remove `slValue`, `tpValue`, `editingPosition` state (lines 58-60)
2. Remove `handleUpdate` and `startEdit` functions (lines 146-168)
3. Add state for the drawer: `const [drawerPosition, setDrawerPosition] = useState<Position | null>(null)`
4. Add trigger count state: `const [triggerCounts, setTriggerCounts] = useState<Record<string, { sl: number; tp: number }>>({})`
5. Fetch active trigger counts on load
6. Replace the SL/TP table column with a triggers badge column
7. Add `<TriggerDrawer>` at the bottom
8. Remove all SL/TP inline edit inputs from both desktop table (lines 658-686) and mobile cards (lines 509-523)

The SL/TP column header changes from "SL / TP" to "Triggers". The cell shows a badge like `2 SL · 1 TP` or `+ Add`. Clicking opens the drawer.

In the Actions dropdown, add "Manage Triggers" option.

**Step 2: Commit**

```
feat: replace inline SL/TP editing with trigger drawer in PositionsTable
```

---

## Task 8: Frontend — Update OrderForm (Backwards Compat)

**Files:**
- Modify: `astrader-frontend/components/trading/OrderForm.tsx`

**Step 1: Add label to SL/TP section**

In the SL/TP collapsible section (around lines 441-487), add a subtle info label below the toggle:

```tsx
{showAdvanced && (
  <>
    <p className="text-xs text-gray-500 mb-2">
      SL/TP will be created as trigger orders when the order executes
    </p>
    {/* existing SL/TP inputs unchanged */}
  </>
)}
```

No functional changes needed — the backend handles converting order-level SL/TP into trigger orders automatically (Task 3, Step 11).

**Step 2: Commit**

```
feat: add trigger order label to OrderForm SL/TP section
```

---

## Task 9: Frontend — Triggers History Tab

**Files:**
- Modify: `astrader-frontend/app/(root)/history/page.tsx`

**Step 1: Add Triggers tab**

In the history page:
1. Add `triggerFilter` state: `const [triggerFilter, setTriggerFilter] = useState<'all' | 'triggered' | 'cancelled'>('all')`
2. Add `triggerOrders` state: `const [triggerOrders, setTriggerOrders] = useState<any[]>([])`
3. In `fetchHistoryData`, add call to `getTriggerHistory(1, 100)` and store results
4. Add a new `TabsTrigger` for "Triggers" after "Transactions" (around line 299)
5. Add a new `TabsContent` for "triggers" with the trigger history table

The trigger history table columns: Time | Symbol | Type (SL/TP) | Trigger Price | Exec Price | Qty | Status | Reason

Status badges follow the existing `getStatusBadge` pattern:
- TRIGGERED → teal/green
- CANCELLED → gray
- FAILED → red
- ACTIVE → yellow

**Step 2: Commit**

```
feat: add Triggers history tab to History page
```

---

## Task 10: Frontend — WebSocket Trigger Events

**Files:**
- Modify: `astrader-frontend/hooks/useWebSocket.ts`

**Step 1: Add trigger event handling**

Add new message type handlers for:
- `trigger_fired` → show toast: "SL/TP triggered: {qty} lots {symbol} closed @ {price} (P&L: {pnl})"
- `trigger_cancelled` → show subtle toast: "Trigger cancelled: {reason}"

These should integrate with the existing WebSocket message handler pattern.

**Step 2: Commit**

```
feat: add WebSocket handlers for trigger events
```

---

## Task 11: Backend — Remove Old SL/TP from Position API Models

**Files:**
- Modify: `astrader-backend/app/models/trading.py`
- Modify: `astrader-backend/app/routers/positions.py`

**Step 1: Clean up models**

In `app/models/trading.py`:
- Remove `stop_loss` and `take_profit` from the `Position` model (lines 83-84)
- Remove them from `PositionResponse` (lines 104-105)
- Keep them in `Order` and `OrderCreate` — these represent order-time intent

In `app/routers/positions.py`:
- Remove the `ModifyPositionRequest` model (lines 30-33) — no longer needed
- Remove or deprecate the `modify_position` endpoint (lines 199-260). Replace the endpoint body with a redirect message:

```python
@router.put("/{position_id}/modify")
async def modify_position(position_id: str, current_user: dict = Depends(get_current_active_user)):
    """Deprecated — use /api/triggers/ endpoints instead."""
    raise HTTPException(
        status_code=410,
        detail="This endpoint is deprecated. Use /api/triggers/ to manage SL/TP trigger orders."
    )
```

**Step 2: Commit**

```
refactor: remove old SL/TP fields from Position model, deprecate modify endpoint
```

---

## Task 12: Integration Testing

**Step 1: Run the backend**

```bash
cd astrader-backend && uvicorn app.main:app --reload
```

Verify: server starts without errors, trigger indexes created, active triggers loaded.

**Step 2: Test trigger CRUD via API**

```bash
# Create a position first (via the existing order endpoint)
# Then test trigger endpoints:

# Create single trigger
curl -X POST http://localhost:8000/api/triggers/ \
  -H "Authorization: Bearer <token>" \
  -H "Content-Type: application/json" \
  -d '{"position_id": "<id>", "type": "STOP_LOSS", "trigger_price": 71000, "quantity": 2}'

# Create OCO pair
curl -X POST http://localhost:8000/api/triggers/ \
  -H "Authorization: Bearer <token>" \
  -H "Content-Type: application/json" \
  -d '{"position_id": "<id>", "triggers": [{"type": "STOP_LOSS", "trigger_price": 71000, "quantity": 2}, {"type": "TAKE_PROFIT", "trigger_price": 75000, "quantity": 2}]}'

# List active triggers
curl http://localhost:8000/api/triggers/ -H "Authorization: Bearer <token>"

# Modify a trigger
curl -X PUT http://localhost:8000/api/triggers/<id> \
  -H "Authorization: Bearer <token>" \
  -H "Content-Type: application/json" \
  -d '{"trigger_price": 71500}'

# Cancel a trigger
curl -X DELETE http://localhost:8000/api/triggers/<id> -H "Authorization: Bearer <token>"

# Get trigger history
curl http://localhost:8000/api/triggers/history -H "Authorization: Bearer <token>"
```

**Step 3: Test trigger execution**

1. Place an order with SL/TP at order time → verify trigger orders are auto-created
2. Wait for price to hit trigger → verify partial close, OCO cancellation, WebSocket events
3. Manually close position → verify all triggers cancelled

**Step 4: Run the frontend**

```bash
cd astrader-frontend && npm run dev
```

Verify: PositionsTable shows trigger badges, drawer opens, trigger CRUD works, history tab shows data.

**Step 5: Commit**

```
test: verify trigger order system integration
```

---

## Summary

| Task | Scope | Key Files |
|------|-------|-----------|
| 1 | Data model & indexes | `models/triggers.py`, `core/mongodb.py` |
| 2 | CRUD API router | `routers/triggers.py`, `main.py` |
| 3 | Engine trigger memory & monitoring | `core/trading_engine.py` (major) |
| 4 | Migration script | `scripts/migrate_sl_tp_to_triggers.py` |
| 5 | Frontend API client & types | `lib/api/trading.ts` |
| 6 | Trigger management drawer | `components/trading/TriggerDrawer.tsx` |
| 7 | PositionsTable update | `components/trading/PositionsTable.tsx` |
| 8 | OrderForm backwards compat | `components/trading/OrderForm.tsx` |
| 9 | Triggers history tab | `app/(root)/history/page.tsx` |
| 10 | WebSocket trigger events | `hooks/useWebSocket.ts` |
| 11 | Remove old SL/TP fields | `models/trading.py`, `routers/positions.py` |
| 12 | Integration testing | All files |

**Execution order:** Tasks 1-4 (backend, sequential) → Tasks 5-10 (frontend, mostly parallel) → Task 11 (cleanup) → Task 12 (testing)
