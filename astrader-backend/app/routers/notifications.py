"""
Notifications endpoints for managing user notifications.
"""

from fastapi import APIRouter, Depends, HTTPException, Query, status
from app.core.auth import get_current_active_user
from app.core.supabase import supabase, sb

router = APIRouter(prefix="/notifications", tags=["Notifications"])


@router.get("", include_in_schema=True)
@router.get("/", include_in_schema=False)
async def get_notifications(
    limit: int = Query(20, ge=1, le=100),
    unread_only: bool = Query(False),
    current_user: dict = Depends(get_current_active_user)
):
    """
    Get user notifications with optional filtering.

    Args:
        limit: Maximum number of notifications to return (default: 20)
        unread_only: If true, only return unread notifications
        current_user: Current authenticated user

    Returns:
        List of notifications and unread count
    """
    query = supabase.table("user_notifications").select("*").eq("user_id", current_user["id"])

    if unread_only:
        query = query.eq("is_read", False)

    result = await sb(query.order("created_at", desc=True).limit(limit))

    # Count unread notifications
    unread_count = len([n for n in result.data if not n.get("is_read", True)])

    return {
        "notifications": result.data,
        "unread_count": unread_count
    }


@router.put("/{notification_id}/read")
async def mark_notification_read(
    notification_id: str,
    current_user: dict = Depends(get_current_active_user)
):
    """
    Mark a specific notification as read.

    Args:
        notification_id: UUID of the notification
        current_user: Current authenticated user
    """
    result = await sb(supabase.table("user_notifications").update({
        "is_read": True,
        "read_at": "now()"
    }).eq("id", notification_id).eq("user_id", current_user["id"]))

    if not result.data:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Notification not found"
        )

    return {"success": True, "notification": result.data[0]}


@router.put("/mark-all-read")
async def mark_all_read(
    current_user: dict = Depends(get_current_active_user)
):
    """
    Mark all user notifications as read.

    Args:
        current_user: Current authenticated user
    """
    result = await sb(supabase.table("user_notifications").update({
        "is_read": True,
        "read_at": "now()"
    }).eq("user_id", current_user["id"]).eq("is_read", False))

    return {
        "success": True,
        "updated_count": len(result.data) if result.data else 0
    }


@router.get("/unread-count")
async def get_unread_count(
    current_user: dict = Depends(get_current_active_user)
):
    """
    Get count of unread notifications.

    Args:
        current_user: Current authenticated user

    Returns:
        Unread notification count
    """
    result = await sb(supabase.table("user_notifications").select(
        "id", count="exact"
    ).eq("user_id", current_user["id"]).eq("is_read", False))

    return {
        "unread_count": result.count or 0
    }
