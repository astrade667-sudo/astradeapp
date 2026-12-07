"""
User profile and wallet endpoints.
"""

import asyncio

from fastapi import APIRouter, Depends, HTTPException, Query, status

from app.core.auth import get_current_active_user, invalidate_user_profile
from app.core.mongodb import get_database
from app.core.supabase import supabase, sb
from app.core.trading_engine import get_trading_engine
from app.models.user import UserProfileResponse, UserProfileUpdate
from app.models.transaction import TransactionListResponse

router = APIRouter(prefix="/users", tags=["Users"])


@router.get("/profile", response_model=UserProfileResponse)
async def get_profile(current_user: dict = Depends(get_current_active_user)):
    """
    Get the current user's profile.
    """
    return current_user


@router.put("/profile", response_model=UserProfileResponse)
async def update_profile(
    updates: UserProfileUpdate,
    current_user: dict = Depends(get_current_active_user)
):
    """
    Update the current user's profile.

    Note: Users cannot update their own wallet_balance or role.
    """
    update_data = updates.model_dump(exclude_unset=True)

    if not update_data:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="No fields to update"
        )

    response = await sb(supabase.table("user_profiles").update(
        update_data,
        returning="representation"
    ).eq("id", current_user["id"]))

    if not response.data:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Profile not found"
        )

    # Profile changed — drop the cached copy so the next request sees it
    invalidate_user_profile(current_user["id"])

    return response.data[0]


@router.get("/wallet-balance")
async def get_wallet_balance(current_user: dict = Depends(get_current_active_user)):
    """
    Get the current user's wallet balance with detailed statistics.

    Returns:
    - wallet_balance: Current wallet balance
    - total_deposits: Sum of all completed deposits
    - total_withdrawals: Sum of all completed withdrawals
    - margin_used: Margin blocked by open positions
    - unrealized_pnl: Total unrealized P&L from open positions
    - equity: wallet_balance + unrealized_pnl
    - free_margin: equity - margin_used
    """
    # Get user's current wallet balance
    wallet_balance = current_user.get("wallet_balance", 0) or 0
    user_id_str = str(current_user["id"])

    # Sum deposits/withdrawals and refresh the balance. Offloaded to threads
    # and run in parallel so the (blocking) Supabase client never stalls the
    # event loop, and so the three queries cost ~one round-trip instead of three.
    uid = current_user["id"]

    def _sum_tx(tx_type: str):
        resp = supabase.table("wallet_transactions").select(
            "amount"
        ).eq("user_id", uid).eq("transaction_type", tx_type).execute()
        return sum(float(tx["amount"]) for tx in resp.data) if resp.data else 0

    def _fresh_balance():
        resp = supabase.table("user_profiles").select(
            "wallet_balance"
        ).eq("id", uid).single().execute()
        return float(resp.data["wallet_balance"]) if resp.data else None

    total_deposits, total_withdrawals, fresh_balance = await asyncio.gather(
        asyncio.to_thread(_sum_tx, "deposit"),
        asyncio.to_thread(_sum_tx, "withdrawal"),
        asyncio.to_thread(_fresh_balance),
    )
    if fresh_balance is not None:
        wallet_balance = fresh_balance

    # Get real-time margin_used and unrealized P&L from trading engine
    # This ensures we use current market prices for P&L calculation
    trading_engine = get_trading_engine()
    positions = await trading_engine.get_user_positions(user_id_str)

    margin_used = 0
    unrealized_pnl = 0

    for position in positions:
        # Use the margin_used from the position (correctly calculated by trading engine)
        margin_used += float(position.margin_used)
        # Use the real-time P&L calculated from current market prices
        unrealized_pnl += float(position.pnl)

    # Calculate equity and free margin
    equity = wallet_balance + unrealized_pnl
    free_margin = equity - margin_used

    return {
        "wallet_balance": round(wallet_balance, 2),
        "total_deposits": round(total_deposits, 2),
        "total_withdrawals": round(total_withdrawals, 2),
        "margin_used": round(margin_used, 2),
        "unrealized_pnl": round(unrealized_pnl, 2),
        "equity": round(equity, 2),
        "free_margin": round(free_margin, 2),
        "available_margin": round(wallet_balance - margin_used, 2),  # Legacy field for backward compatibility
        "user_id": current_user["id"]
    }


@router.get("/transactions", response_model=TransactionListResponse)
async def get_transactions(
    page: int = Query(1, ge=1, description="Page number"),
    page_size: int = Query(20, ge=1, le=100, description="Items per page"),
    transaction_type: str = Query(None, description="Filter by transaction type"),
    current_user: dict = Depends(get_current_active_user)
):
    """
    Get the current user's transaction history.
    """
    # Calculate offset
    offset = (page - 1) * page_size

    # Build query
    query = supabase.table("wallet_transactions").select(
        "*", count="exact"
    ).eq("user_id", current_user["id"])

    # Apply filter if provided
    if transaction_type:
        query = query.eq("transaction_type", transaction_type)

    # Order and paginate
    response = await sb(query.order(
        "created_at", desc=True
    ).range(offset, offset + page_size - 1))

    return TransactionListResponse(
        transactions=response.data,
        total=response.count or 0,
        page=page,
        page_size=page_size
    )


@router.post("/accept-tc")
async def accept_terms(current_user: dict = Depends(get_current_active_user)):
    """
    Mark user as having accepted Terms & Conditions and Privacy Policy.
    """
    from datetime import datetime

    # Update user_profiles with T&C acceptance
    response = await sb(supabase.table("user_profiles").update({
        "tc_accepted": True,
        "tc_accepted_at": datetime.now().isoformat(),
        "tc_version": "1.0",
        "privacy_accepted": True,
        "privacy_accepted_at": datetime.now().isoformat()
    }, returning="representation").eq("id", current_user["id"]))

    if not response.data:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Profile not found"
        )

    # T&C status changed — drop the cached profile so the gate clears immediately
    invalidate_user_profile(current_user["id"])

    return {
        "success": True,
        "message": "Terms & Conditions accepted successfully",
        "tc_accepted": True,
        "tc_version": "1.0"
    }


@router.get("/tc-status")
async def get_tc_status(current_user: dict = Depends(get_current_active_user)):
    """
    Get user's T&C acceptance status.
    """
    return {
        "tc_accepted": current_user.get("tc_accepted", False),
        "tc_version": current_user.get("tc_version", "1.0"),
        "tc_accepted_at": current_user.get("tc_accepted_at"),
        "privacy_accepted": current_user.get("privacy_accepted", False),
        "privacy_accepted_at": current_user.get("privacy_accepted_at")
    }
