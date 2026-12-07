"""
Payment method models.
"""

from datetime import datetime
from typing import List, Literal, Optional

from pydantic import BaseModel, Field


class PaymentMethodCreate(BaseModel):
    """Request to create a payment method."""

    method_type: Literal["upi", "qr_scan", "bank"] = Field(
        description="Type of payment method"
    )
    upi_id: Optional[str] = Field(
        None, max_length=100, description="UPI ID (for upi type)"
    )
    qr_code_image: Optional[str] = Field(
        None, description="URL to QR code image (for qr_scan type)"
    )
    account_holder_name: Optional[str] = Field(
        None, max_length=100, description="Account holder name (for bank type)"
    )
    bank_name: Optional[str] = Field(
        None, max_length=100, description="Bank name (for bank type)"
    )
    account_number: Optional[str] = Field(
        None, max_length=20, description="Account number (for bank type)"
    )
    ifsc_code: Optional[str] = Field(
        None, max_length=11, description="IFSC code (for bank type)"
    )
    is_active: bool = Field(
        default=True, description="Whether this method is active"
    )
    display_order: int = Field(
        default=0, description="Display order priority"
    )


class PaymentMethodUpdate(BaseModel):
    """Request to update a payment method."""

    upi_id: Optional[str] = Field(None, max_length=100)
    qr_code_image: Optional[str] = None
    account_holder_name: Optional[str] = Field(None, max_length=100)
    bank_name: Optional[str] = Field(None, max_length=100)
    account_number: Optional[str] = Field(None, max_length=20)
    ifsc_code: Optional[str] = Field(None, max_length=11)
    is_active: Optional[bool] = None
    display_order: Optional[int] = None


class PaymentMethod(BaseModel):
    """Payment method from database."""

    id: str = Field(description="Payment method ID (UUID)")
    method_type: str = Field(description="Type of payment method")
    upi_id: Optional[str] = None
    qr_code_image: Optional[str] = None
    account_holder_name: Optional[str] = None
    bank_name: Optional[str] = None
    account_number: Optional[str] = None
    ifsc_code: Optional[str] = None
    is_active: bool = Field(description="Whether method is active")
    display_order: int = Field(description="Display order")
    created_at: datetime = Field(description="Creation timestamp")

    class Config:
        from_attributes = True


class PaymentMethodResponse(BaseModel):
    """Response with payment method data."""

    id: str
    method_type: str
    upi_id: Optional[str] = None
    qr_code_image: Optional[str] = None
    account_holder_name: Optional[str] = None
    bank_name: Optional[str] = None
    account_number: Optional[str] = None
    ifsc_code: Optional[str] = None
    is_active: bool
    display_order: int
    created_at: datetime


class PaymentMethodListResponse(BaseModel):
    """Response with list of payment methods."""

    payment_methods: List[PaymentMethodResponse]
