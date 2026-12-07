"""
Settings endpoints for managing platform and user-specific configurations.
"""

from typing import Literal, Optional
from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile, status
from pydantic import BaseModel

from app.core.auth import get_admin_user
from app.core.image_upload import MAX_IMAGE_BYTES, ImageValidationError, to_data_uri
from app.core.supabase import supabase, sb

router = APIRouter(prefix="/settings", tags=["Settings"])


# =============================================================================
# Request Models
# =============================================================================

class PlatformSettingUpdate(BaseModel):
    setting_value: str


class UserSettingsUpdate(BaseModel):
    custom_brokerage_rate: Optional[float] = None
    custom_margin_multiplier: Optional[float] = None
    daily_trade_limit: Optional[float] = None
    weekly_trade_limit: Optional[float] = None
    max_position_size: Optional[float] = None
    status: Optional[str] = None


# =============================================================================
# Platform Settings Endpoints
# =============================================================================

@router.get("/platform")
async def get_platform_settings(admin_user: dict = Depends(get_admin_user)):
    """
    Get all platform-wide settings.

    Returns:
        List of all platform settings
    """
    result = await sb(supabase.table("platform_settings").select("*"))
    return {"settings": result.data}


@router.put("/platform/{setting_key}")
async def update_platform_setting(
    setting_key: str,
    update: PlatformSettingUpdate,
    admin_user: dict = Depends(get_admin_user)
):
    """
    Update a platform-wide setting.

    Args:
        setting_key: Key of the setting to update
        update: New value for the setting
        admin_user: Admin user making the change
    """
    result = await sb(supabase.table("platform_settings").update({
        "setting_value": update.setting_value,
        "updated_by": admin_user["id"],
        "updated_at": "now()"
    }).eq("setting_key", setting_key))

    if not result.data:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Setting not found"
        )

    return {"success": True, "setting": result.data[0]}


@router.post("/payment-qr")
async def upload_payment_qr(
    file: UploadFile = File(...),
    method: Literal["qr_scan", "usdt"] = Form("qr_scan"),
    admin_user: dict = Depends(get_admin_user)
):
    """
    Upload and activate the deposit QR image.

    The image is stored base64-encoded in platform_settings rather than in a
    file store, so the swap is atomic — the next user to open the deposit modal
    sees the new QR, with no CDN cache that could still be serving the old one.

    Args:
        file: PNG, JPEG, or WebP image, at most 500KB
        admin_user: Admin performing the upload
    """
    # Read one byte past the limit so an oversized upload trips the size check
    # without buffering the whole thing.
    raw = await file.read(MAX_IMAGE_BYTES + 1)

    try:
        data_uri = to_data_uri(raw)
    except ImageValidationError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc)
        )

    setting_key = "payment_usdt_qr_image" if method == "usdt" else "payment_qr_image"
    result = await sb(supabase.table("platform_settings").update({
        "setting_value": data_uri,
        "updated_by": admin_user["id"],
        "updated_at": "now()"
    }).eq("setting_key", setting_key))

    if not result.data:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"{setting_key} setting is missing. Apply the latest database migrations."
        )

    return {"success": True, "image": data_uri, "size_bytes": len(raw)}


# =============================================================================
# User-Specific Settings Endpoints
# =============================================================================

@router.get("/user/{user_id}")
async def get_user_settings(
    user_id: str,
    admin_user: dict = Depends(get_admin_user)
):
    """
    Get user-specific settings and overrides.

    Args:
        user_id: UUID of the user
        admin_user: Admin user requesting the settings

    Returns:
        User's custom settings and trading limits
    """
    result = await sb(supabase.table("user_profiles").select(
        "custom_brokerage_rate, custom_margin_multiplier, daily_trade_limit, "
        "weekly_trade_limit, max_position_size, status"
    ).eq("id", user_id).single())

    if not result.data:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="User not found"
        )

    return result.data


@router.put("/user/{user_id}")
async def update_user_settings(
    user_id: str,
    settings: UserSettingsUpdate,
    admin_user: dict = Depends(get_admin_user)
):
    """
    Update user-specific settings.

    Args:
        user_id: UUID of the user
        settings: Settings to update
        admin_user: Admin user making the change

    Returns:
        Updated user settings
    """
    # Build update dict with only provided values
    update_data = {}

    if settings.custom_brokerage_rate is not None:
        update_data["custom_brokerage_rate"] = settings.custom_brokerage_rate

    if settings.custom_margin_multiplier is not None:
        update_data["custom_margin_multiplier"] = settings.custom_margin_multiplier

    if settings.daily_trade_limit is not None:
        update_data["daily_trade_limit"] = settings.daily_trade_limit

    if settings.weekly_trade_limit is not None:
        update_data["weekly_trade_limit"] = settings.weekly_trade_limit

    if settings.max_position_size is not None:
        update_data["max_position_size"] = settings.max_position_size

    if settings.status is not None:
        # Validate status value
        if settings.status not in ["active", "suspended", "blocked"]:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Invalid status value. Must be: active, suspended, or blocked"
            )
        update_data["status"] = settings.status

    # Add audit fields
    update_data["custom_settings_updated_at"] = "now()"
    update_data["custom_settings_updated_by"] = admin_user["id"]

    result = await sb(supabase.table("user_profiles").update(update_data).eq("id", user_id))

    if not result.data:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="User not found"
        )

    return {"success": True, "user": result.data[0]}
