"""
Withdrawal request endpoints for users.

Allows users to:
- Create withdrawal requests
- View their withdrawal history
"""

from fastapi import APIRouter, Depends, HTTPException, Query, status

from app.core.auth import get_current_active_user
from app.core.supabase import supabase, sb
from app.core.trading_engine import get_trading_engine
from app.models.withdrawal import (
    WithdrawalListResponse,
    WithdrawalRequestCreate,
    WithdrawalRequestResponse,
)

router = APIRouter(prefix="/withdrawals", tags=["Withdrawals"])


@router.post("/request", response_model=WithdrawalRequestResponse, status_code=status.HTTP_201_CREATED)
async def create_withdrawal_request(
    withdrawal: WithdrawalRequestCreate,
    current_user: dict = Depends(get_current_active_user)
):
    """
    Create a new withdrawal request.

    The user requests to withdraw funds to their bank account.
    Admin will verify and approve/reject the request.

    Validations:
    - Minimum withdrawal: ₹100
    - Sufficient AVAILABLE balance check (wallet_balance - margin_used)
    - IFSC code format validation

    IMPORTANT: Available balance accounts for margin locked in active positions.
    Users cannot withdraw funds that are being used as margin.
    """
    # Get user's current wallet balance
    user_response = await sb(supabase.table("user_profiles").select(
        "wallet_balance"
    ).eq("id", current_user["id"]).single())

    if not user_response.data:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="User profile not found"
        )

    wallet_balance = user_response.data.get("wallet_balance", 0) or 0
    user_id_str = str(current_user["id"])

    # Get margin locked in active positions from trading engine
    trading_engine = get_trading_engine()
    positions = await trading_engine.get_user_positions(user_id_str)

    margin_used = 0
    for position in positions:
        margin_used += float(position.margin_used)

    # Get total pending withdrawal requests (not yet approved/rejected)
    pending_response = await sb(supabase.table("withdrawal_requests").select(
        "amount_requested"
    ).eq("user_id", current_user["id"]).eq("status", "pending"))

    pending_withdrawals = 0
    if pending_response.data:
        for req in pending_response.data:
            pending_withdrawals += float(req.get("amount_requested", 0))

    # Available balance = wallet balance - margin locked - pending withdrawals
    available_balance = wallet_balance - margin_used - pending_withdrawals

    # Validate sufficient AVAILABLE balance (accounting for margin AND pending withdrawals)
    if float(withdrawal.amount_requested) > available_balance:
        # Build detailed error message
        details = [f"Wallet: ₹{wallet_balance:,.2f}"]
        if margin_used > 0:
            details.append(f"Margin in use: ₹{margin_used:,.2f}")
        if pending_withdrawals > 0:
            details.append(f"Pending withdrawals: ₹{pending_withdrawals:,.2f}")
        details.append(f"Available: ₹{available_balance:,.2f}")

        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Insufficient available balance. {', '.join(details)}"
        )

    # Validate minimum withdrawal amount
    if float(withdrawal.amount_requested) < 100:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Minimum withdrawal amount is ₹100"
        )

    # Sanity check: withdrawal cannot exceed wallet balance itself
    if float(withdrawal.amount_requested) > wallet_balance:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Withdrawal amount cannot exceed wallet balance (₹{wallet_balance:,.2f})"
        )

    # Validate IFSC code format (11 characters: 4 letters + 0 + 6 alphanumeric)
    ifsc = withdrawal.bank_ifsc_code.upper()
    if len(ifsc) != 11:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="IFSC code must be 11 characters"
        )
    if not ifsc[:4].isalpha() or ifsc[4] != '0':
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid IFSC code format. Should be: 4 letters + 0 + 6 alphanumeric"
        )

    # Insert withdrawal request
    response = await sb(supabase.table("withdrawal_requests").insert({
        "user_id": current_user["id"],
        "amount_requested": float(withdrawal.amount_requested),
        "bank_account_name": withdrawal.bank_account_name,
        "bank_account_number": withdrawal.bank_account_number,
        "bank_ifsc_code": ifsc,
        "bank_name": withdrawal.bank_name,
        "status": "pending"
    }))

    if not response.data:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to create withdrawal request"
        )

    return response.data[0]


@router.get("/my-requests", response_model=WithdrawalListResponse)
async def get_my_withdrawal_requests(
    page: int = Query(1, ge=1, description="Page number"),
    page_size: int = Query(20, ge=1, le=100, description="Items per page"),
    status_filter: str = Query(None, alias="status", description="Filter by status"),
    current_user: dict = Depends(get_current_active_user)
):
    """
    Get the current user's withdrawal requests.

    Returns paginated list of withdrawal requests with optional status filter.
    """
    offset = (page - 1) * page_size

    # Build query
    query = supabase.table("withdrawal_requests").select(
        "*", count="exact"
    ).eq("user_id", current_user["id"])

    # Apply status filter
    if status_filter:
        query = query.eq("status", status_filter)

    # Order and paginate
    response = await sb(query.order(
        "created_at", desc=True
    ).range(offset, offset + page_size - 1))

    return WithdrawalListResponse(
        withdrawals=response.data,
        total=response.count or 0,
        page=page,
        page_size=page_size
    )


@router.get("/{withdrawal_id}", response_model=WithdrawalRequestResponse)
async def get_withdrawal_request(
    withdrawal_id: str,
    current_user: dict = Depends(get_current_active_user)
):
    """
    Get details of a specific withdrawal request.

    Users can only view their own withdrawal requests.
    """
    response = await sb(supabase.table("withdrawal_requests").select("*").eq(
        "id", withdrawal_id
    ).eq("user_id", current_user["id"]).single())

    if not response.data:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Withdrawal request not found"
        )

    return response.data
