"""
API Routers for ASTrade backend.
"""

from app.routers.auth import router as auth_router
from app.routers.users import router as users_router
from app.routers.deposits import router as deposits_router
from app.routers.withdrawals import router as withdrawals_router
from app.routers.admin import router as admin_router
from app.routers.payments import router as payments_router
from app.routers.watchlist import router as watchlist_router
from app.routers.market import router as market_router
from app.routers.orders import router as orders_router
from app.routers.positions import router as positions_router
from app.routers.websocket import router as websocket_router
from app.routers.triggers import router as triggers_router

__all__ = [
    "auth_router",
    "users_router",
    "deposits_router",
    "withdrawals_router",
    "admin_router",
    "payments_router",
    "watchlist_router",
    "market_router",
    "orders_router",
    "positions_router",
    "websocket_router",
    "triggers_router",
]
