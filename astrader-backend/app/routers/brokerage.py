"""
Brokerage Configuration API

Endpoints for managing platform-wide and user-specific brokerage rates.
Admin-only access for configuration, public endpoint for rate calculation.
"""

from datetime import datetime, timezone
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, status

from app.core.auth import get_current_active_user, get_admin_user
from app.core.brokerage import compute_brokerage, per_lot_rate
from app.core.mongodb import get_database
from app.models.brokerage import (
    BrokerageCalculationRequest,
    BrokerageCalculationResponse,
    BrokerageRates,
    PlatformBrokerageSettings,
    UserBrokerageSettings,
)

router = APIRouter(prefix="/brokerage", tags=["Brokerage"])


# =============================================================================
# Helper Functions
# =============================================================================


async def get_platform_rates() -> BrokerageRates:
    """Get platform-wide default brokerage rates"""
    db = get_database()
    settings = await db.brokerage_settings.find_one({"id": "platform_default"})

    if settings:
        return BrokerageRates(**settings.get("rates", {}))
    else:
        # Return defaults if not configured
        return BrokerageRates()


async def get_user_rates(user_id: str) -> Optional[BrokerageRates]:
    """Get user-specific brokerage rates if configured"""
    db = get_database()
    user_settings = await db.user_brokerage.find_one({
        "user_id": user_id,
        "active": True
    })

    if user_settings:
        return BrokerageRates(**user_settings.get("rates", {}))
    return None


def calculate_brokerage(
    exchange: str,
    instrument_type: str,
    quantity: float,
    rates: BrokerageRates
) -> tuple[float, str, float]:
    """
    Calculate brokerage as a flat amount PER LOT × number of lots.

    MCX: ₹50 per lot. NFO/equities: ₹1 per lot. (Client schedule, 2026-08.)

    Returns: (brokerage_amount, calculation_method, rate_applied)
    """
    rate = per_lot_rate(exchange, rates.mcx_flat, rates.nfo_per_lot)
    brokerage = compute_brokerage(quantity, rate)
    return (float(brokerage), "per_lot", float(rate))


# =============================================================================
# Public Endpoints
# =============================================================================


@router.post("/calculate", response_model=BrokerageCalculationResponse)
async def calculate_brokerage_for_order(
    request: BrokerageCalculationRequest,
    current_user: dict = Depends(get_current_active_user)
):
    """
    Calculate brokerage for an order.

    Uses user-specific rates if configured, otherwise platform defaults.
    """
    # Try to get user-specific rates first
    user_rates = await get_user_rates(current_user["id"])
    is_custom = user_rates is not None

    # Fall back to platform rates
    rates = user_rates or await get_platform_rates()

    # Calculate brokerage
    brokerage, method, rate = calculate_brokerage(
        request.exchange,
        request.instrument_type,
        request.quantity,
        rates
    )

    return BrokerageCalculationResponse(
        brokerage=round(brokerage, 2),
        calculation_method=method,
        rate_applied=rate,
        is_custom_rate=is_custom
    )


@router.get("/rates", response_model=BrokerageRates)
async def get_my_brokerage_rates(
    current_user: dict = Depends(get_current_active_user)
):
    """
    Get brokerage rates applicable to current user.

    Returns user-specific rates if configured, otherwise platform defaults.
    """
    user_rates = await get_user_rates(current_user["id"])
    return user_rates or await get_platform_rates()


# =============================================================================
# Admin Endpoints
# =============================================================================


@router.get("/admin/platform", response_model=PlatformBrokerageSettings)
async def get_platform_settings(
    _admin: dict = Depends(get_admin_user)
):
    """Get platform-wide brokerage settings (Admin only)"""
    db = get_database()
    settings = await db.brokerage_settings.find_one({"id": "platform_default"})

    if settings:
        # Remove MongoDB _id field
        settings.pop("_id", None)
        return PlatformBrokerageSettings(**settings)
    else:
        # Return defaults
        return PlatformBrokerageSettings()


@router.put("/admin/platform")
async def update_platform_settings(
    rates: BrokerageRates,
    admin: dict = Depends(get_admin_user)
):
    """Update platform-wide brokerage settings (Admin only)"""
    db = get_database()

    settings = PlatformBrokerageSettings(
        id="platform_default",
        rates=rates,
        active=True,
        updated_at=datetime.now(timezone.utc).isoformat(),
        updated_by=admin["id"]
    )

    await db.brokerage_settings.update_one(
        {"id": "platform_default"},
        {"$set": settings.dict()},
        upsert=True
    )

    return {
        "success": True,
        "message": "Platform brokerage settings updated",
        "rates": rates
    }


@router.get("/admin/user/{user_id}", response_model=Optional[UserBrokerageSettings])
async def get_user_brokerage_settings(
    user_id: str,
    _admin: dict = Depends(get_admin_user)
):
    """Get user-specific brokerage settings (Admin only)"""
    db = get_database()
    settings = await db.user_brokerage.find_one({"user_id": user_id})

    if settings:
        settings.pop("_id", None)
        return UserBrokerageSettings(**settings)
    return None


@router.put("/admin/user/{user_id}")
async def set_user_brokerage_settings(
    user_id: str,
    rates: BrokerageRates,
    notes: Optional[str] = None,
    active: bool = True,
    admin: dict = Depends(get_admin_user)
):
    """Set custom brokerage rates for a specific user (Admin only)"""
    db = get_database()

    # Check if user exists
    user = await db.user_profiles.find_one({"id": user_id})
    if not user:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="User not found"
        )

    now = datetime.now(timezone.utc).isoformat()

    settings = UserBrokerageSettings(
        user_id=user_id,
        rates=rates,
        active=active,
        notes=notes,
        updated_at=now,
        updated_by=admin["id"]
    )

    # Check if settings already exist
    existing = await db.user_brokerage.find_one({"user_id": user_id})

    if existing:
        # Update existing
        await db.user_brokerage.update_one(
            {"user_id": user_id},
            {"$set": settings.dict()}
        )
    else:
        # Create new
        settings_dict = settings.dict()
        settings_dict["created_at"] = now
        await db.user_brokerage.insert_one(settings_dict)

    return {
        "success": True,
        "message": f"Custom brokerage rates set for user {user_id}",
        "rates": rates
    }


@router.delete("/admin/user/{user_id}")
async def remove_user_brokerage_settings(
    user_id: str,
    _admin: dict = Depends(get_admin_user)
):
    """Remove custom brokerage rates for a user (Admin only)"""
    db = get_database()

    result = await db.user_brokerage.delete_one({"user_id": user_id})

    if result.deleted_count == 0:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="No custom brokerage settings found for this user"
        )

    return {
        "success": True,
        "message": f"Custom brokerage rates removed for user {user_id}"
    }
