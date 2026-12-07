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
