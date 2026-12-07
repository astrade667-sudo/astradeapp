"""
Notification helper functions for creating user notifications.
"""

import logging
from typing import Literal, Optional
from app.core.supabase import supabase, sb

logger = logging.getLogger(__name__)

NotificationType = Literal["deposit", "withdrawal", "order", "position"]


async def create_notification(
    user_id: str,
    type: NotificationType,
    title: str,
    message: str,
    reference_id: Optional[str] = None
) -> dict:
    """
    Create a notification for a user.

    Args:
        user_id: UUID of the user to notify
        type: Type of notification (deposit, withdrawal, order, position)
        title: Short notification title
        message: Detailed notification message
        reference_id: Optional UUID reference to related entity

    Returns:
        dict: Created notification data
    """
    try:
        result = await sb(supabase.table("user_notifications").insert({
            "user_id": user_id,
            "type": type,
            "title": title,
            "message": message,
            "reference_id": reference_id
        }))

        return {"success": True, "notification": result.data[0] if result.data else None}
    except Exception as e:
        logger.error(f"Error creating notification: {str(e)}")
        return {"success": False, "error": str(e)}
