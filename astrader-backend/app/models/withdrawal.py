"""
Withdrawal request models.

Field names are carefully chosen to match database and frontend exactly:
- amount_requested (NOT requested_amount, NOT amount_claimed)
- approved_amount (consistent with deposits)
- bank_account_name, bank_account_number, bank_ifsc_code, bank_name
"""

from datetime import datetime
from decimal import Decimal
from typing import List, Literal, Optional

from pydantic import BaseModel, Field


class UserInfo(BaseModel):
    """User information embedded in responses."""
    email: str
    full_name: str
    phone_number: Optional[str] = None


class TradingInfo(BaseModel):
    """Trading position info for admin review."""
    wallet_balance: float = 0
    margin_used: float = 0
    available_balance: float = 0
    open_positions_count: int = 0
    has_warning: bool = False  # True if withdrawal could affect positions


class WithdrawalRequestCreate(BaseModel):
    """Request to create a new withdrawal request."""

    amount_requested: Decimal = Field(
        gt=0, description="Amount requested for withdrawal"
    )
    bank_account_name: str = Field(
        min_length=1, max_length=100, description="Account holder name"
    )
    bank_account_number: str = Field(
        min_length=8, max_length=20, description="Bank account number"
    )
    bank_ifsc_code: str = Field(
        min_length=11, max_length=11, description="IFSC code (11 characters)"
    )
    bank_name: str = Field(
        min_length=1, max_length=100, description="Bank name"
    )


class WithdrawalRequest(BaseModel):
    """Withdrawal request from database."""

    id: str = Field(description="Withdrawal request ID (UUID)")
    user_id: str = Field(description="User ID who made the request")
    amount_requested: Decimal = Field(description="Amount requested")
    approved_amount: Optional[Decimal] = Field(
        None, description="Amount approved by admin"
    )
    bank_account_name: str = Field(description="Account holder name")
    bank_account_number: str = Field(description="Bank account number")
    bank_ifsc_code: str = Field(description="IFSC code")
    bank_name: str = Field(description="Bank name")
    status: Literal["pending", "approved", "rejected"] = Field(
        description="Request status"
    )
    admin_notes: Optional[str] = Field(
        None, description="Admin notes on the request"
    )
    created_at: datetime = Field(description="Request creation time")
    reviewed_at: Optional[datetime] = Field(
        None, description="Time when reviewed"
    )
    reviewed_by: Optional[str] = Field(
        None, description="Admin who reviewed"
    )

    class Config:
        from_attributes = True


class WithdrawalRequestResponse(BaseModel):
    """Response with withdrawal request data."""

    id: str
    user_id: str
    amount_requested: Decimal
    approved_amount: Optional[Decimal]
    bank_account_name: str
    bank_account_number: str
    bank_ifsc_code: str
    bank_name: str
    status: str
    admin_notes: Optional[str]
    created_at: datetime
    reviewed_at: Optional[datetime]
    reviewed_by: Optional[str]
    # Optional: include user info for admin view
    user: Optional[UserInfo] = None
    # Optional: include trading info for admin review (margin usage, positions)
    trading_info: Optional[TradingInfo] = None


class WithdrawalApproval(BaseModel):
    """Request to approve a withdrawal."""

    approved_amount: Decimal = Field(
        gt=0, description="Amount to deduct from user wallet"
    )
    admin_notes: Optional[str] = Field(
        None, max_length=500, description="Notes about the approval"
    )


class WithdrawalRejection(BaseModel):
    """Request to reject a withdrawal."""

    admin_notes: str = Field(
        min_length=1, max_length=500, description="Reason for rejection"
    )


class WithdrawalListResponse(BaseModel):
    """Response with list of withdrawal requests."""

    withdrawals: List[WithdrawalRequestResponse]
    total: int = Field(description="Total number of withdrawals")
    page: int = Field(description="Current page number")
    page_size: int = Field(description="Number of items per page")
