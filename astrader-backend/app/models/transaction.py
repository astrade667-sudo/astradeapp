"""
Wallet transaction models.
"""

from datetime import datetime
from decimal import Decimal
from typing import List, Literal, Optional

from pydantic import BaseModel, Field


class WalletTransaction(BaseModel):
    """Wallet transaction from database."""

    id: str = Field(description="Transaction ID (UUID)")
    user_id: str = Field(description="User ID")
    transaction_type: Literal[
        "deposit",
        "withdrawal",
        "trade_buy",
        "trade_sell",
        "admin_credit",
        "admin_debit"
    ] = Field(description="Type of transaction")
    amount: Decimal = Field(
        description="Transaction amount (positive for credit, negative for debit)"
    )
    balance_before: Decimal = Field(description="Balance before transaction")
    balance_after: Decimal = Field(description="Balance after transaction")
    reference_id: Optional[str] = Field(
        None, description="Reference to related entity"
    )
    description: str = Field(description="Transaction description")
    created_at: datetime = Field(description="Transaction timestamp")
    created_by: str = Field(description="User who initiated the transaction")

    class Config:
        from_attributes = True


class TransactionListResponse(BaseModel):
    """Response with list of transactions."""

    transactions: List[WalletTransaction]
    total: int = Field(description="Total number of transactions")
    page: int = Field(description="Current page number")
    page_size: int = Field(description="Number of items per page")


class BalanceAdjustment(BaseModel):
    """Request to adjust user balance (admin only)."""

    amount: Decimal = Field(
        description="Amount to adjust (positive for credit, negative for debit)"
    )
    description: str = Field(
        min_length=1,
        max_length=500,
        description="Reason for adjustment"
    )
