"""
Admin endpoints for managing users, deposits, and transactions.
"""

import asyncio

from fastapi import APIRouter, Depends, HTTPException, Query, status

from app.core.auth import get_admin_user, invalidate_user_profile
from app.core.supabase import supabase, sb
from app.core.notifications import create_notification
from app.core.trading_engine import get_trading_engine
from app.core.ledger import apply_ledger_entry
from app.core.reconciliation import check_chain_continuity
from app.core.mongodb import get_database
from app.models.deposit import (
    DepositApproval,
    DepositListResponse,
    DepositRejection,
    DepositRequestResponse,
)
from app.models.withdrawal import (
    TradingInfo,
    WithdrawalApproval,
    WithdrawalListResponse,
    WithdrawalRejection,
    WithdrawalRequestResponse,
)
from app.models.transaction import BalanceAdjustment, TransactionListResponse
from app.models.user import CreateUserRequest, UserListResponse, UserProfileResponse
from app.models.statement import (
    StatementResponse,
    ReconciliationSummary,
    TradesResponse,
    TradeEntry,
)

router = APIRouter(prefix="/admin", tags=["Admin"])


# -----------------------------------------------------------------------------
# Deposit Management
# -----------------------------------------------------------------------------

@router.get("/deposits/pending", response_model=DepositListResponse)
async def get_pending_deposits(
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=100),
    admin_user: dict = Depends(get_admin_user)
):
    """
    Get all pending deposit requests.
    """
    offset = (page - 1) * page_size

    # Get deposits with user info
    # Use !user_id to explicitly specify which foreign key to use (deposit_requests has 2 FKs to user_profiles)
    response = await sb(supabase.table("deposit_requests").select(
        "*, user_profiles!user_id(email, full_name, phone_number)", count="exact"
    ).eq("status", "pending").order(
        "created_at", desc=True
    ).range(offset, offset + page_size - 1))

    # Restructure user info as nested object
    deposits = []
    for deposit in response.data:
        user_info = deposit.pop("user_profiles", {}) or {}
        deposit["user"] = {
            "email": user_info.get("email"),
            "full_name": user_info.get("full_name"),
            "phone_number": user_info.get("phone_number")
        }
        deposits.append(deposit)

    return DepositListResponse(
        deposits=deposits,
        total=response.count or 0,
        page=page,
        page_size=page_size
    )


@router.get("/deposits/history", response_model=DepositListResponse)
async def get_deposit_history(
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=100),
    status_filter: str = Query(None, alias="status"),
    admin_user: dict = Depends(get_admin_user)
):
    """
    Get deposit history with optional status filter.
    """
    offset = (page - 1) * page_size

    # Use !user_id to explicitly specify which foreign key to use
    query = supabase.table("deposit_requests").select(
        "*, user_profiles!user_id(email, full_name, phone_number)", count="exact"
    )

    if status_filter:
        query = query.eq("status", status_filter)

    response = await sb(query.order(
        "created_at", desc=True
    ).range(offset, offset + page_size - 1))

    # Restructure user info as nested object
    deposits = []
    for deposit in response.data:
        user_info = deposit.pop("user_profiles", {}) or {}
        deposit["user"] = {
            "email": user_info.get("email"),
            "full_name": user_info.get("full_name"),
            "phone_number": user_info.get("phone_number")
        }
        deposits.append(deposit)

    return DepositListResponse(
        deposits=deposits,
        total=response.count or 0,
        page=page,
        page_size=page_size
    )


@router.get("/deposits/{deposit_id}", response_model=DepositRequestResponse)
async def get_deposit_details(
    deposit_id: str,
    admin_user: dict = Depends(get_admin_user)
):
    """
    Get details of a specific deposit request.
    """
    response = await sb(supabase.table("deposit_requests").select(
        "*, user_profiles(email, full_name, phone_number)"
    ).eq("id", deposit_id).single())

    if not response.data:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Deposit request not found"
        )

    # Restructure user info as nested object
    user_info = response.data.pop("user_profiles", {}) or {}
    response.data["user"] = {
        "email": user_info.get("email"),
        "full_name": user_info.get("full_name"),
        "phone_number": user_info.get("phone_number")
    }

    return response.data


@router.post("/deposits/{deposit_id}/approve")
async def approve_deposit(
    deposit_id: str,
    approval: DepositApproval,
    admin_user: dict = Depends(get_admin_user)
):
    """
    Approve a deposit request and credit the user's wallet.

    This calls the database function that handles the atomic transaction.
    """
    # Get deposit details first for notification
    deposit_response = await sb(supabase.table("deposit_requests").select(
        "user_id, amount_claimed"
    ).eq("id", deposit_id).single())

    if not deposit_response.data:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Deposit request not found"
        )

    deposit = deposit_response.data

    # Call the approve_deposit database function
    response = await sb(supabase.rpc("approve_deposit", {
        "p_deposit_id": deposit_id,
        "p_approved_amount": float(approval.approved_amount),
        "p_admin_id": admin_user["id"],
        "p_admin_notes": approval.admin_notes
    }))

    result = response.data

    if not result.get("success"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=result.get("error", "Failed to approve deposit")
        )

    # Create notification for user
    await create_notification(
        user_id=deposit["user_id"],
        type="deposit",
        title="Deposit Approved",
        message=f"Your deposit of ₹{approval.approved_amount:.2f} has been approved and credited to your account.",
        reference_id=deposit_id
    )

    return result


@router.post("/deposits/{deposit_id}/reject")
async def reject_deposit(
    deposit_id: str,
    rejection: DepositRejection,
    admin_user: dict = Depends(get_admin_user)
):
    """
    Reject a deposit request.
    """
    # Get deposit details first for notification
    deposit_response = await sb(supabase.table("deposit_requests").select(
        "user_id, amount_claimed"
    ).eq("id", deposit_id).single())

    if not deposit_response.data:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Deposit request not found"
        )

    deposit = deposit_response.data

    # Call the reject_deposit database function
    response = await sb(supabase.rpc("reject_deposit", {
        "p_deposit_id": deposit_id,
        "p_admin_id": admin_user["id"],
        "p_admin_notes": rejection.admin_notes
    }))

    result = response.data

    if not result.get("success"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=result.get("error", "Failed to reject deposit")
        )

    # Create notification for user
    reason = f" Reason: {rejection.admin_notes}" if rejection.admin_notes else ""
    await create_notification(
        user_id=deposit["user_id"],
        type="deposit",
        title="Deposit Rejected",
        message=f"Your deposit request of ₹{deposit['amount_claimed']:.2f} has been rejected.{reason}",
        reference_id=deposit_id
    )

    return result


# -----------------------------------------------------------------------------
# Withdrawal Management
# -----------------------------------------------------------------------------

@router.get("/withdrawals/pending", response_model=WithdrawalListResponse)
async def get_pending_withdrawals(
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=100),
    admin_user: dict = Depends(get_admin_user)
):
    """
    Get all pending withdrawal requests.

    Includes trading info (margin usage, positions) to help admin make informed decisions.
    Shows warning if user has active positions that could be affected by the withdrawal.
    """
    offset = (page - 1) * page_size

    # Get withdrawals with user info and wallet balance
    # Use !user_id to explicitly specify which foreign key to use (withdrawal_requests has 2 FKs to user_profiles)
    response = await sb(supabase.table("withdrawal_requests").select(
        "*, user_profiles!user_id(email, full_name, phone_number, wallet_balance)", count="exact"
    ).eq("status", "pending").order(
        "created_at", desc=True
    ).range(offset, offset + page_size - 1))

    # Get trading engine for margin calculations
    trading_engine = get_trading_engine()

    # Restructure user info and add trading info
    withdrawals = []
    for withdrawal in response.data:
        user_info = withdrawal.pop("user_profiles", {}) or {}
        wallet_balance = float(user_info.get("wallet_balance", 0) or 0)
        user_id = withdrawal.get("user_id")
        amount_requested = float(withdrawal.get("amount_requested", 0))

        # Get user's trading positions and margin usage
        margin_used = 0
        open_positions_count = 0

        if user_id:
            try:
                positions = await trading_engine.get_user_positions(str(user_id))
                for position in positions:
                    margin_used += float(position.margin_used)
                open_positions_count = len(positions)
            except Exception:
                # If trading engine fails, proceed without margin info
                pass

        available_balance = wallet_balance - margin_used

        # Warning if withdrawal would leave less than margin_used in account
        # or if withdrawal exceeds available balance
        has_warning = (
            amount_requested > available_balance or
            (open_positions_count > 0 and amount_requested > wallet_balance * 0.5)  # Taking more than 50% with open positions
        )

        withdrawal["user"] = {
            "email": user_info.get("email"),
            "full_name": user_info.get("full_name"),
            "phone_number": user_info.get("phone_number")
        }

        withdrawal["trading_info"] = {
            "wallet_balance": round(wallet_balance, 2),
            "margin_used": round(margin_used, 2),
            "available_balance": round(available_balance, 2),
            "open_positions_count": open_positions_count,
            "has_warning": has_warning
        }

        withdrawals.append(withdrawal)

    return WithdrawalListResponse(
        withdrawals=withdrawals,
        total=response.count or 0,
        page=page,
        page_size=page_size
    )


@router.get("/withdrawals/history", response_model=WithdrawalListResponse)
async def get_withdrawal_history(
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=100),
    status_filter: str = Query(None, alias="status"),
    admin_user: dict = Depends(get_admin_user)
):
    """
    Get withdrawal history with optional status filter.
    """
    offset = (page - 1) * page_size

    # Use !user_id to explicitly specify which foreign key to use
    query = supabase.table("withdrawal_requests").select(
        "*, user_profiles!user_id(email, full_name, phone_number)", count="exact"
    )

    if status_filter:
        query = query.eq("status", status_filter)

    response = await sb(query.order(
        "created_at", desc=True
    ).range(offset, offset + page_size - 1))

    # Restructure user info as nested object
    withdrawals = []
    for withdrawal in response.data:
        user_info = withdrawal.pop("user_profiles", {}) or {}
        withdrawal["user"] = {
            "email": user_info.get("email"),
            "full_name": user_info.get("full_name"),
            "phone_number": user_info.get("phone_number")
        }
        withdrawals.append(withdrawal)

    return WithdrawalListResponse(
        withdrawals=withdrawals,
        total=response.count or 0,
        page=page,
        page_size=page_size
    )


@router.get("/withdrawals/{withdrawal_id}", response_model=WithdrawalRequestResponse)
async def get_withdrawal_details(
    withdrawal_id: str,
    admin_user: dict = Depends(get_admin_user)
):
    """
    Get details of a specific withdrawal request.

    Includes trading info to help admin make informed decisions.
    """
    response = await sb(supabase.table("withdrawal_requests").select(
        "*, user_profiles(email, full_name, phone_number, wallet_balance)"
    ).eq("id", withdrawal_id).single())

    if not response.data:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Withdrawal request not found"
        )

    # Restructure user info as nested object
    user_info = response.data.pop("user_profiles", {}) or {}
    wallet_balance = float(user_info.get("wallet_balance", 0) or 0)
    user_id = response.data.get("user_id")
    amount_requested = float(response.data.get("amount_requested", 0))

    response.data["user"] = {
        "email": user_info.get("email"),
        "full_name": user_info.get("full_name"),
        "phone_number": user_info.get("phone_number")
    }

    # Get user's trading positions and margin usage
    margin_used = 0
    open_positions_count = 0

    if user_id:
        try:
            trading_engine = get_trading_engine()
            positions = await trading_engine.get_user_positions(str(user_id))
            for position in positions:
                margin_used += float(position.margin_used)
            open_positions_count = len(positions)
        except Exception:
            pass

    available_balance = wallet_balance - margin_used
    has_warning = (
        amount_requested > available_balance or
        (open_positions_count > 0 and amount_requested > wallet_balance * 0.5)
    )

    response.data["trading_info"] = {
        "wallet_balance": round(wallet_balance, 2),
        "margin_used": round(margin_used, 2),
        "available_balance": round(available_balance, 2),
        "open_positions_count": open_positions_count,
        "has_warning": has_warning
    }

    return response.data


@router.post("/withdrawals/{withdrawal_id}/approve")
async def approve_withdrawal(
    withdrawal_id: str,
    approval: WithdrawalApproval,
    force: bool = Query(False, description="Force approval even if it exceeds available balance"),
    admin_user: dict = Depends(get_admin_user)
):
    """
    Approve a withdrawal request and deduct from the user's wallet.

    IMPORTANT: This endpoint now validates that the approval amount doesn't exceed
    the user's available balance (wallet_balance - margin_used). This prevents
    approving withdrawals that would leave users without enough funds to cover
    their active trading positions.

    Use force=true to bypass this check (not recommended).
    """
    # Get withdrawal details with user's wallet balance
    withdrawal_response = await sb(supabase.table("withdrawal_requests").select(
        "user_id, amount_requested, user_profiles!user_id(wallet_balance)"
    ).eq("id", withdrawal_id).single())

    if not withdrawal_response.data:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Withdrawal request not found"
        )

    withdrawal = withdrawal_response.data
    user_id = withdrawal["user_id"]
    user_info = withdrawal.pop("user_profiles", {}) or {}
    wallet_balance = float(user_info.get("wallet_balance", 0) or 0)

    # Get user's margin usage from trading engine
    margin_used = 0
    open_positions_count = 0

    try:
        trading_engine = get_trading_engine()
        positions = await trading_engine.get_user_positions(str(user_id))
        for position in positions:
            margin_used += float(position.margin_used)
        open_positions_count = len(positions)
    except Exception:
        pass

    available_balance = wallet_balance - margin_used
    approved_amount = float(approval.approved_amount)

    # Validate: Don't approve more than available balance
    if not force and approved_amount > available_balance:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Cannot approve ₹{approved_amount:,.2f}. User has ₹{wallet_balance:,.2f} wallet balance "
                   f"but ₹{margin_used:,.2f} is locked in {open_positions_count} active position(s). "
                   f"Available: ₹{available_balance:,.2f}. Use force=true to override (not recommended)."
        )

    # Call the approve_withdrawal database function
    response = await sb(supabase.rpc("approve_withdrawal", {
        "p_withdrawal_id": withdrawal_id,
        "p_approved_amount": approved_amount,
        "p_admin_id": admin_user["id"],
        "p_admin_notes": approval.admin_notes
    }))

    result = response.data

    if not result.get("success"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=result.get("error", "Failed to approve withdrawal")
        )

    # Create notification for user
    await create_notification(
        user_id=user_id,
        type="withdrawal",
        title="Withdrawal Approved",
        message=f"Your withdrawal of ₹{approved_amount:.2f} has been approved and processed.",
        reference_id=withdrawal_id
    )

    return result


@router.post("/withdrawals/{withdrawal_id}/reject")
async def reject_withdrawal(
    withdrawal_id: str,
    rejection: WithdrawalRejection,
    admin_user: dict = Depends(get_admin_user)
):
    """
    Reject a withdrawal request.
    """
    # Get withdrawal details first for notification
    withdrawal_response = await sb(supabase.table("withdrawal_requests").select(
        "user_id, amount_requested"
    ).eq("id", withdrawal_id).single())

    if not withdrawal_response.data:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Withdrawal request not found"
        )

    withdrawal = withdrawal_response.data

    # Call the reject_withdrawal database function
    response = await sb(supabase.rpc("reject_withdrawal", {
        "p_withdrawal_id": withdrawal_id,
        "p_admin_id": admin_user["id"],
        "p_admin_notes": rejection.admin_notes
    }))

    result = response.data

    if not result.get("success"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=result.get("error", "Failed to reject withdrawal")
        )

    # Create notification for user
    reason = f" Reason: {rejection.admin_notes}" if rejection.admin_notes else ""
    await create_notification(
        user_id=withdrawal["user_id"],
        type="withdrawal",
        title="Withdrawal Rejected",
        message=f"Your withdrawal request of ₹{withdrawal['amount_requested']:.2f} has been rejected.{reason}",
        reference_id=withdrawal_id
    )

    return result


# -----------------------------------------------------------------------------
# User Management
# -----------------------------------------------------------------------------

@router.get("/users", response_model=UserListResponse)
async def get_all_users(
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=100),
    search: str = Query(None, description="Search by email or name"),
    admin_user: dict = Depends(get_admin_user)
):
    """
    Get all users with pagination.
    """
    offset = (page - 1) * page_size

    query = supabase.table("user_profiles").select("*", count="exact")

    # Apply search filter
    if search:
        query = query.or_(
            f"email.ilike.%{search}%,full_name.ilike.%{search}%"
        )

    response = await sb(query.order(
        "created_at", desc=True
    ).range(offset, offset + page_size - 1))

    return UserListResponse(
        users=response.data,
        total=response.count or 0,
        page=page,
        page_size=page_size
    )


@router.get("/users/{user_id}", response_model=UserProfileResponse)
async def get_user_details(
    user_id: str,
    admin_user: dict = Depends(get_admin_user)
):
    """
    Get details of a specific user.
    """
    response = await sb(supabase.table("user_profiles").select("*").eq(
        "id", user_id
    ).single())

    if not response.data:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="User not found"
        )

    return response.data


@router.post("/users/{user_id}/adjust-balance")
async def adjust_user_balance(
    user_id: str,
    adjustment: BalanceAdjustment,
    admin_user: dict = Depends(get_admin_user)
):
    """
    Manually adjust a user's wallet balance.

    Positive amount for credit, negative for debit.
    """
    # Call the admin_adjust_balance database function
    response = await sb(supabase.rpc("admin_adjust_balance", {
        "p_user_id": user_id,
        "p_amount": float(adjustment.amount),
        "p_admin_id": admin_user["id"],
        "p_description": adjustment.description
    }))

    result = response.data

    if not result.get("success"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=result.get("error", "Failed to adjust balance")
        )

    # Balance changed — drop the cached profile so it reflects immediately
    invalidate_user_profile(user_id)

    return result


@router.put("/users/{user_id}/status")
async def update_user_status(
    user_id: str,
    status_value: str = Query(..., alias="status", regex="^(active|suspended|blocked)$"),
    admin_user: dict = Depends(get_admin_user)
):
    """
    Update a user's account status.
    """
    response = await sb(supabase.table("user_profiles").update({
        "status": status_value
    }).eq("id", user_id))

    if not response.data:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="User not found"
        )

    # Status changed — drop the cached profile so suspend/block takes effect now
    invalidate_user_profile(user_id)

    return {"message": f"User status updated to {status_value}"}


# -----------------------------------------------------------------------------
# User Statement & Trade History (design Piece 2)
# -----------------------------------------------------------------------------

async def _ensure_user_exists(user_id: str) -> None:
    """Raise 404 if user_id doesn't correspond to a real user profile.

    Guards /statement and /trades against a mistyped/unknown user_id, which
    would otherwise either 500 (balance lookup uses .single(), which raises
    when zero rows match) or silently return a misleading empty/"reconciled"
    response.
    """
    resp = await sb(supabase.table("user_profiles").select("id").eq("id", user_id))
    if not resp.data:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="User not found"
        )


async def _fetch_user_balance(user_id: str) -> float:
    """Fetch the user's current live wallet balance from Supabase."""
    resp = await sb(supabase.table("user_profiles").select("wallet_balance").eq("id", user_id).single())
    return float((resp.data or {}).get("wallet_balance", 0))


async def _fetch_user_trades(user_id: str, limit: int = 500, skip: int = 0):
    """Fetch a user's open orders and closed trade history from Mongo.

    Returns a (open_docs, hist_docs) tuple.
    """
    db = get_database()
    open_docs = await db.orders.find({"user_id": user_id}).sort("created_at", -1).to_list(length=limit)
    hist_docs = await db.order_history.find({"user_id": user_id}).sort("closed_at", -1).to_list(length=limit)
    return open_docs, hist_docs


@router.get("/users/{user_id}/statement", response_model=StatementResponse)
async def get_user_statement(user_id: str, admin_user: dict = Depends(get_admin_user)):
    """
    Merge the Supabase wallet_transactions ledger with Mongo trade history
    into a time-ordered timeline, and run chain-continuity reconciliation
    against the user's live wallet balance.
    """
    await _ensure_user_exists(user_id)

    ledger_resp = await sb(
        supabase.table("wallet_transactions").select("*").eq("user_id", user_id)
        .order("created_at", desc=False).order("id", desc=False)
    )
    ledger_rows = ledger_resp.data or []
    balance = await _fetch_user_balance(user_id)
    open_docs, hist_docs = await _fetch_user_trades(user_id)

    timeline = []
    for row in ledger_rows:
        timeline.append({"kind": "ledger", **row})
    for h in hist_docs:
        timeline.append({"kind": "trade", "symbol": h.get("symbol"), "side": h.get("side"),
                         "quantity": h.get("quantity"), "entry_price": h.get("entry_price"),
                         "exit_price": h.get("exit_price"), "pnl": h.get("pnl"),
                         "status": "closed", "created_at": h.get("closed_at")})
    timeline.sort(key=lambda e: str(e.get("created_at") or ""))

    rec = check_chain_continuity(ledger_rows, balance)
    return StatementResponse(
        user_id=user_id,
        timeline=timeline,
        reconciliation=ReconciliationSummary(
            is_reconciled=rec["is_reconciled"],
            first_break_at=rec["first_break_at"],
            expected_balance=float(rec["expected"]),
            actual_balance=float(rec["actual"]),
            delta=float(rec["delta"]),
            note=rec["note"],
        ),
    )


@router.get("/users/{user_id}/trades", response_model=TradesResponse)
async def get_user_trades(user_id: str, page: int = Query(1, ge=1),
                          page_size: int = Query(50, ge=1, le=200),
                          admin_user: dict = Depends(get_admin_user)):
    """
    Paginated trade log combining open orders and closed trade history.
    """
    await _ensure_user_exists(user_id)

    open_docs, hist_docs = await _fetch_user_trades(user_id, limit=page * page_size)
    trades = []
    for h in hist_docs:
        trades.append(TradeEntry(symbol=h.get("symbol"), exchange=h.get("exchange", ""),
                                 side=h.get("side"), quantity=h.get("quantity", 0),
                                 entry_price=h.get("entry_price", 0), exit_price=h.get("exit_price"),
                                 pnl=h.get("pnl"), status="closed",
                                 opened_at=h.get("opened_at"), closed_at=h.get("closed_at")))
    for o in open_docs:
        trades.append(TradeEntry(symbol=o.get("symbol"), exchange=o.get("exchange", ""),
                                 side=o.get("side"), quantity=o.get("quantity", 0),
                                 entry_price=float(o.get("executed_price") or o.get("price") or 0),
                                 status=o.get("status", "unknown"), opened_at=o.get("created_at")))
    total = len(trades)
    start = (page - 1) * page_size
    return TradesResponse(user_id=user_id, trades=trades[start:start + page_size],
                          total=total, page=page, page_size=page_size)


# -----------------------------------------------------------------------------
# Dashboard Statistics
# -----------------------------------------------------------------------------

@router.get("/stats")
async def get_dashboard_stats(admin_user: dict = Depends(get_admin_user)):
    """
    Get dashboard statistics for admin.
    """
    # Run all dashboard queries in parallel, each offloaded to a worker thread,
    # so the (blocking) Supabase client never stalls the event loop. Turns ~6
    # sequential blocking round-trips into one parallel, non-blocking batch.
    def _q_users():
        return supabase.table("user_profiles").select(
            "*", count="exact", head=True
        ).execute()

    def _q_pending_deposits():
        return supabase.table("deposit_requests").select(
            "amount_claimed", count="exact"
        ).eq("status", "pending").execute()

    def _q_approved_deposits():
        return supabase.table("deposit_requests").select(
            "approved_amount", count="exact"
        ).eq("status", "approved").execute()

    def _q_rejected_deposits():
        return supabase.table("deposit_requests").select(
            "id", count="exact"
        ).eq("status", "rejected").execute()

    def _q_pending_withdrawals():
        return supabase.table("withdrawal_requests").select(
            "id", count="exact"
        ).eq("status", "pending").execute()

    def _q_balances():
        return supabase.table("user_profiles").select("wallet_balance").execute()

    (
        users_response,
        pending_response,
        all_approved,
        rejected_response,
        pending_withdrawals_response,
        balance_response,
    ) = await asyncio.gather(
        asyncio.to_thread(_q_users),
        asyncio.to_thread(_q_pending_deposits),
        asyncio.to_thread(_q_approved_deposits),
        asyncio.to_thread(_q_rejected_deposits),
        asyncio.to_thread(_q_pending_withdrawals),
        asyncio.to_thread(_q_balances),
    )

    pending_count = pending_response.count or 0
    approved_count = all_approved.count or 0
    total_deposited = sum(
        d.get("approved_amount", 0) for d in all_approved.data if d.get("approved_amount")
    )
    rejected_count = rejected_response.count or 0
    pending_withdrawals_count = pending_withdrawals_response.count or 0
    total_balance = sum(
        u.get("wallet_balance", 0) for u in balance_response.data
    )

    return {
        "total_users": users_response.count or 0,
        "total_balance": total_balance,
        "pending_deposits": pending_count,
        "approved_deposits": approved_count,
        "rejected_deposits": rejected_count,
        "total_deposited": total_deposited,
        "pending_withdrawals": pending_withdrawals_count
    }


@router.post("/users/create", response_model=UserProfileResponse)
async def create_user(
    user_data: CreateUserRequest,
    admin_user: dict = Depends(get_admin_user)
):
    """
    Create a new user account (admin only).
    """
    # Create auth user in Supabase
    try:
        auth_response = await asyncio.to_thread(lambda: supabase.auth.admin.create_user({
            "email": user_data.email,
            "password": user_data.password,
            "email_confirm": True,  # Auto-confirm email
            "user_metadata": {
                "full_name": user_data.full_name
            }
        }))

        if not auth_response.user:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Failed to create auth user"
            )

        user_id = auth_response.user.id

        # Update user profile with additional details.
        # NOTE: wallet_balance is intentionally NOT set here — the profile row
        # is created at balance 0 by the handle_new_user trigger, and any direct
        # UPDATE of wallet_balance trips the ledger tamper tripwire (migration
        # 011). The opening balance is journaled through apply_ledger_entry below.
        profile_update = {
            "full_name": user_data.full_name,
            "phone_number": user_data.phone_number,
            "role": user_data.role,
        }

        response = await sb(supabase.table("user_profiles").update(
            profile_update
        ).eq("id", user_id))

        if not response.data:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="User profile not found after creation"
            )

        # Journal the opening balance through the single audited funnel, so
        # an admin-created account's balance history starts with a proper
        # admin_credit row instead of a silent, unaudited write.
        if user_data.initial_balance and user_data.initial_balance > 0:
            new_balance = await apply_ledger_entry(
                user_id=user_id,
                txn_type="admin_credit",
                amount=user_data.initial_balance,
                description="Initial balance on account creation",
                created_by=admin_user["id"],
            )
            response.data[0]["wallet_balance"] = float(new_balance)

        return response.data[0]

    except Exception as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Failed to create user: {str(e)}"
        )
