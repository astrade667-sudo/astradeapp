"""
MongoDB client for trading data.
Keeps trading data (orders, positions, watchlist) in MongoDB.
"""

from motor.motor_asyncio import AsyncIOMotorClient, AsyncIOMotorDatabase

from app.core.config import settings

# MongoDB client
_client: AsyncIOMotorClient = None
_db: AsyncIOMotorDatabase = None


def get_mongodb_client() -> AsyncIOMotorClient:
    """Get MongoDB client instance."""
    global _client
    if _client is None:
        _client = AsyncIOMotorClient(settings.mongo_url)
    return _client


def get_database() -> AsyncIOMotorDatabase:
    """Get MongoDB database instance."""
    global _db
    if _db is None:
        client = get_mongodb_client()
        _db = client[settings.db_name]
    return _db


async def ensure_trigger_indexes():
    """Create indexes for the trigger_orders collection."""
    db = get_database()
    coll = db.trigger_orders
    await coll.create_index([("user_id", 1), ("status", 1)])
    await coll.create_index([("position_id", 1), ("status", 1)])
    await coll.create_index([("oco_group_id", 1)])
    await coll.create_index([("status", 1), ("type", 1)])


async def ensure_indexes():
    """Create indexes for all trading collections at startup (idempotent).

    Without these, every query on these collections is a full collection scan.
    create_index is a no-op when the index already exists, so this is safe to
    run on every startup.
    """
    db = get_database()

    # trigger_orders
    await ensure_trigger_indexes()
    await db.trigger_orders.create_index([("id", 1)])

    # positions — looked up by id and by owner (snake_case + legacy camelCase)
    await db.positions.create_index([("id", 1)])
    await db.positions.create_index([("user_id", 1)])
    await db.positions.create_index([("userId", 1)])

    # orders — pending scan (status) and per-user history (user_id, status)
    await db.orders.create_index([("id", 1)])
    await db.orders.create_index([("status", 1)])
    await db.orders.create_index([("user_id", 1), ("status", 1)])

    # order_history — per-user closed trades sorted by close time (daily PnL)
    await db.order_history.create_index([("user_id", 1), ("closed_at", -1)])


async def close_mongodb_connection():
    """Close MongoDB connection on shutdown."""
    global _client
    if _client is not None:
        _client.close()
        _client = None


# Convenience function for direct import
db = get_database()
