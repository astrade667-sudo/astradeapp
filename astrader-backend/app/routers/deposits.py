"""
Deposit request endpoints for users.
"""

from fastapi import APIRouter, Depends, HTTPException, Query, status

from app.core.auth import get_current_active_user
from app.core.exchange_rates import (
    QuoteUnavailableError,
    convert_usdt_to_inr,
    get_usdt_inr_quote,
)
from app.core.payment_methods import PAYMENT_SETTING_KEYS, build_payment_methods
from app.core.supabase import supabase, sb
from app.models.deposit import (
    DepositListResponse,
    DepositRequestCreate,
    DepositRequestResponse,
)

router = APIRouter(prefix="/deposits", tags=["Deposits"])


async def _get_payment_settings_map() -> dict:
    settings_response = await sb(
        supabase.table("platform_settings")
        .select("setting_key, setting_value")
        .in_("setting_key", PAYMENT_SETTING_KEYS)
    )
    return {
        row["setting_key"]: row["setting_value"]
        for row in (settings_response.data or [])
    }


@router.post("/request", response_model=DepositRequestResponse, status_code=status.HTTP_201_CREATED)
async def create_deposit_request(
    deposit: DepositRequestCreate,
    current_user: dict = Depends(get_current_active_user)
):
    """
    Create a new deposit request.

    The user claims to have made a payment and provides the UTR/reference.
    Admin will verify and approve/reject the request.
    """
    settings_map = await _get_payment_settings_map()
    active_methods = build_payment_methods(settings_map)
    if not any(method["id"] == deposit.payment_method for method in active_methods):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="This payment method is not currently available"
        )

    deposit_values = {
        "user_id": current_user["id"],
        "payment_method": deposit.payment_method,
        "payment_reference": deposit.payment_reference,
        "payment_proof_url": deposit.payment_proof_url,
        "status": "pending",
    }

    if deposit.payment_method == "usdt":
        if deposit.usdt_amount is None or deposit.amount_claimed is not None:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="USDT deposits require a USDT amount and do not accept a client INR amount",
            )
        try:
            quote = await get_usdt_inr_quote(force_refresh=True)
        except QuoteUnavailableError as exc:
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="The USDT/INR rate is temporarily unavailable. Please try again.",
            ) from exc

        amount_claimed = convert_usdt_to_inr(deposit.usdt_amount, quote.rate)
        if amount_claimed < 100:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="The converted INR deposit amount must be at least ₹100",
            )
        deposit_values.update({
            "amount_claimed": str(amount_claimed),
            "usdt_amount": str(deposit.usdt_amount),
            "exchange_rate_inr": str(quote.rate),
            "exchange_rate_updated_at": quote.fetched_at.isoformat(),
        })
    else:
        if deposit.amount_claimed is None or deposit.usdt_amount is not None:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="Non-USDT deposits require an INR amount",
            )
        deposit_values["amount_claimed"] = str(deposit.amount_claimed)

    # Insert deposit request
    response = await sb(supabase.table("deposit_requests").insert(deposit_values))

    if not response.data:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to create deposit request"
        )

    return response.data[0]


@router.get("/my-requests", response_model=DepositListResponse)
async def get_my_deposit_requests(
    page: int = Query(1, ge=1, description="Page number"),
    page_size: int = Query(20, ge=1, le=100, description="Items per page"),
    status_filter: str = Query(None, alias="status", description="Filter by status"),
    current_user: dict = Depends(get_current_active_user)
):
    """
    Get the current user's deposit requests.
    """
    offset = (page - 1) * page_size

    # Build query
    query = supabase.table("deposit_requests").select(
        "*", count="exact"
    ).eq("user_id", current_user["id"])

    # Apply status filter
    if status_filter:
        query = query.eq("status", status_filter)

    # Order and paginate
    response = await sb(query.order(
        "created_at", desc=True
    ).range(offset, offset + page_size - 1))

    return DepositListResponse(
        deposits=response.data,
        total=response.count or 0,
        page=page,
        page_size=page_size
    )


@router.get("/payment-methods")
async def get_payment_methods(current_user: dict = Depends(get_current_active_user)):
    """
    Get the payment methods currently enabled for deposits.

    Lives here rather than in the settings router because that router is mounted
    under /api/admin and is admin-only; this is the user-facing read the deposit
    modal calls. Only enabled methods are returned, and only their own fields —
    a disabled method's details never leave the server.

    MUST stay declared above GET /{deposit_id}: FastAPI matches routes in
    declaration order, so the path-parameter route would otherwise swallow this
    one and treat "payment-methods" as a deposit id.
    """
    settings_map = await _get_payment_settings_map()
    return {"methods": build_payment_methods(settings_map)}


@router.get("/usdt-rate")
async def get_usdt_rate(current_user: dict = Depends(get_current_active_user)):
    """Return the current USDT/INR spot quote for the deposit form."""
    settings_map = await _get_payment_settings_map()
    if not any(method["id"] == "usdt" for method in build_payment_methods(settings_map)):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="USDT deposits are not currently available",
        )

    try:
        quote = await get_usdt_inr_quote()
    except QuoteUnavailableError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="The USDT/INR rate is temporarily unavailable. Please try again.",
        ) from exc

    return {
        "rate": str(quote.rate),
        "fetched_at": quote.fetched_at,
        "refresh_interval_seconds": 15,
    }


@router.get("/{deposit_id}", response_model=DepositRequestResponse)
async def get_deposit_request(
    deposit_id: str,
    current_user: dict = Depends(get_current_active_user)
):
    """
    Get details of a specific deposit request.

    Users can only view their own deposit requests.
    """
    response = await sb(supabase.table("deposit_requests").select("*").eq(
        "id", deposit_id
    ).eq("user_id", current_user["id"]).single())

    if not response.data:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Deposit request not found"
        )

    return response.data
