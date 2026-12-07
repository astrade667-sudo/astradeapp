"""
User profile models.
"""

from datetime import datetime
from decimal import Decimal
from typing import List, Literal, Optional

from pydantic import BaseModel, EmailStr, Field


class UserProfile(BaseModel):
    """User profile from database."""

    id: str = Field(description="User ID (UUID)")
    full_name: Optional[str] = Field(None, description="User's full name")
    phone_number: Optional[str] = Field(None, description="Phone number")
    email: Optional[str] = Field(None, description="Email address")
    wallet_balance: Decimal = Field(
        default=Decimal("0.00"), description="Current wallet balance"
    )
    role: Literal["user", "admin"] = Field(
        default="user", description="User role"
    )
    status: Literal["active", "suspended", "blocked"] = Field(
        default="active", description="Account status"
    )
    kyc_verified: bool = Field(
        default=False, description="KYC verification status"
    )
    created_at: datetime = Field(description="Account creation timestamp")
    updated_at: datetime = Field(description="Last update timestamp")

    class Config:
        from_attributes = True


class UserProfileUpdate(BaseModel):
    """Request to update user profile."""

    full_name: Optional[str] = Field(
        None, max_length=100, description="User's full name"
    )
    phone_number: Optional[str] = Field(
        None, description="Phone number"
    )
    email: Optional[EmailStr] = Field(
        None, description="Email address"
    )


class UserProfileResponse(BaseModel):
    """Response with user profile data."""

    id: str
    full_name: Optional[str]
    phone_number: Optional[str]
    email: Optional[str]
    wallet_balance: Decimal
    role: str
    status: str
    kyc_verified: bool
    created_at: datetime
    updated_at: datetime


class UserListResponse(BaseModel):
    """Response with list of users (admin view)."""

    users: List[UserProfileResponse]
    total: int = Field(description="Total number of users")
    page: int = Field(description="Current page number")
    page_size: int = Field(description="Number of items per page")


class CreateUserRequest(BaseModel):
    """Request to create a new user (admin only)."""

    email: EmailStr = Field(description="User's email address")
    password: str = Field(
        min_length=8,
        description="User's password (min 8 characters)"
    )
    full_name: str = Field(description="User's full name")
    phone_number: Optional[str] = Field(None, description="Phone number")
    role: Literal["user", "admin"] = Field(
        default="user",
        description="User role (user or admin)"
    )
    initial_balance: Optional[Decimal] = Field(
        default=Decimal("0.00"),
        description="Initial wallet balance"
    )
