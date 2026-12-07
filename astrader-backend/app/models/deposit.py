"""
Deposit request models.
"""

from datetime import datetime
from decimal import Decimal
from typing import List, Literal, Optional

from pydantic import BaseModel, Field


class DepositRequestCreate(BaseModel):
    """Request to create a new deposit request."""

    amount_claimed: Optional[Decimal] = Field(
        None, gt=0, description="INR amount claimed for non-USDT deposits"
    )
    usdt_amount: Optional[Decimal] = Field(
        None,
        gt=0,
        max_digits=20,
        decimal_places=8,
        description="USDT amount for a USDT deposit",
    )
    payment_method: Literal["upi", "qr_scan", "usdt", "bank"] = Field(
        description="Payment method used"
    )
    payment_reference: str = Field(
        min_length=1, max_length=100, description="UTR/Transaction ID"
    )
    payment_proof_url: Optional[str] = Field(
        None, description="URL to payment proof screenshot"
    )


class DepositRequest(BaseModel):
    """Deposit request from database."""

    id: str = Field(description="Deposit request ID (UUID)")
    user_id: str = Field(description="User ID who made the request")
    amount_claimed: Decimal = Field(description="Amount claimed")
    payment_method: str = Field(description="Payment method used")
    payment_reference: str = Field(description="UTR/Transaction ID")
    payment_proof_url: Optional[str] = Field(None, description="Proof URL")
    status: Literal["pending", "approved", "rejected"] = Field(
        description="Request status"
    )
    approved_amount: Optional[Decimal] = Field(
        None, description="Amount approved by admin"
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


class UserInfo(BaseModel):
    """User information embedded in responses."""
    email: str
    full_name: str
    phone_number: Optional[str] = None


class DepositRequestResponse(BaseModel):
    """Response with deposit request data."""

    id: str
    user_id: str
    amount_claimed: Decimal
    payment_method: str
    usdt_amount: Optional[Decimal] = None
    exchange_rate_inr: Optional[Decimal] = None
    exchange_rate_updated_at: Optional[datetime] = None
    payment_reference: str
    payment_proof_url: Optional[str]
    status: str
    approved_amount: Optional[Decimal]
    admin_notes: Optional[str]
    created_at: datetime
    reviewed_at: Optional[datetime]
    reviewed_by: Optional[str]
    # Optional: include user info for admin view
    user: Optional[UserInfo] = None


class DepositApproval(BaseModel):
    """Request to approve a deposit."""

    approved_amount: Decimal = Field(
        gt=0, description="Amount to credit to user"
    )
    admin_notes: Optional[str] = Field(
        None, max_length=500, description="Notes about the approval"
    )


class DepositRejection(BaseModel):
    """Request to reject a deposit."""

    admin_notes: str = Field(
        min_length=1, max_length=500, description="Reason for rejection"
    )


class DepositListResponse(BaseModel):
    """Response with list of deposit requests."""

    deposits: List[DepositRequestResponse]
    total: int = Field(description="Total number of deposits")
    page: int = Field(description="Current page number")
    page_size: int = Field(description="Number of items per page")
