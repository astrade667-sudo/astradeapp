"""
Market Control endpoints for admin market override management.

Allows admins to close/open markets for holidays, festivals, or emergencies.
"""

import logging
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel

from app.core.auth import get_admin_user
from app.core.supabase import supabase, sb
from app.core.trading_engine import get_trading_engine, EXCHANGE_TRADING_HOURS

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/market-control", tags=["Market Control"])


class MasterOverrideRequest(BaseModel):
    status: str  # "open" or "closed"
    reason: Optional[str] = ""


class ExchangeOverrideRequest(BaseModel):
    status: str  # "open" or "closed"


@router.get("/status")
async def get_market_control_status(admin_user: dict = Depends(get_admin_user)):
    """Get current market override status for all exchanges."""
    trading_engine = get_trading_engine()
    overrides = trading_engine.get_market_overrides()

    exchanges = {}
    for exchange_name in EXCHANGE_TRADING_HOURS:
        live_status = trading_engine.is_market_open(exchange_name)
        override_key = f"market_override_{exchange_name.lower()}"
        exchanges[exchange_name] = {
            "override": overrides.get(override_key, "open"),
            "is_open": live_status["is_open"],
            "reason": live_status["reason"],
            "hours": live_status["hours"],
            "admin_closed": live_status.get("admin_closed", False),
        }

    return {
        "master": overrides.get("market_master_override", "open"),
        "reason": overrides.get("market_override_reason", ""),
        "exchanges": exchanges,
    }


@router.put("/master")
async def set_master_override(
    body: MasterOverrideRequest,
    admin_user: dict = Depends(get_admin_user),
):
    """Toggle the master market override. When closed, auto-closes all intraday positions."""
    if body.status not in ("open", "closed"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Status must be 'open' or 'closed'",
        )

    await sb(supabase.table("platform_settings").upsert({
        "setting_key": "market_master_override",
        "setting_value": body.status,
        "data_type": "string",
        "description": "Master market override: open or closed",
    }))

    await sb(supabase.table("platform_settings").upsert({
        "setting_key": "market_override_reason",
        "setting_value": body.reason or "",
        "data_type": "string",
        "description": "Reason for market closure",
    }))

    trading_engine = get_trading_engine()
    trading_engine._market_overrides["market_master_override"] = body.status
    trading_engine._market_overrides["market_override_reason"] = body.reason or ""

    total_closed = 0
    if body.status == "closed":
        for exchange_name in EXCHANGE_TRADING_HOURS:
            closed = await trading_engine.auto_close_intraday_positions(exchange_name)
            total_closed += closed

    logger.info(
        f"Admin {admin_user.get('email', 'unknown')} set master override to "
        f"'{body.status}' (reason: {body.reason}). "
        f"Auto-closed {total_closed} intraday positions."
    )

    return {
        "success": True,
        "status": body.status,
        "reason": body.reason,
        "positions_closed": total_closed,
    }


@router.put("/exchange/{exchange}")
async def set_exchange_override(
    exchange: str,
    body: ExchangeOverrideRequest,
    admin_user: dict = Depends(get_admin_user),
):
    """Toggle override for a specific exchange. When closed, auto-closes intraday positions."""
    exchange = exchange.upper()

    if exchange not in EXCHANGE_TRADING_HOURS:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Unknown exchange: {exchange}. Valid: {list(EXCHANGE_TRADING_HOURS.keys())}",
        )

    if body.status not in ("open", "closed"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Status must be 'open' or 'closed'",
        )

    setting_key = f"market_override_{exchange.lower()}"

    await sb(supabase.table("platform_settings").upsert({
        "setting_key": setting_key,
        "setting_value": body.status,
        "data_type": "string",
        "description": f"{exchange} market override: open or closed",
    }))

    trading_engine = get_trading_engine()
    trading_engine._market_overrides[setting_key] = body.status

    closed_count = 0
    if body.status == "closed":
        closed_count = await trading_engine.auto_close_intraday_positions(exchange)

    logger.info(
        f"Admin {admin_user.get('email', 'unknown')} set {exchange} override to "
        f"'{body.status}'. Auto-closed {closed_count} intraday positions."
    )

    return {
        "success": True,
        "exchange": exchange,
        "status": body.status,
        "positions_closed": closed_count,
    }
