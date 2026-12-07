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

        # Register in trading engine memory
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
