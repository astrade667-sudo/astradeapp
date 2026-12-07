"""
Authentication request/response models.
"""

from typing import Literal, Optional

from pydantic import BaseModel, EmailStr, Field


class SignupRequest(BaseModel):
    """Request to sign up a new user."""

    auth_type: Literal["email", "phone"] = Field(
        description="Authentication method"
    )
    email: Optional[EmailStr] = Field(
        None, description="Email address (required if auth_type is email)"
    )
    phone: Optional[str] = Field(
        None, description="Phone number with country code (required if auth_type is phone)"
    )
    full_name: Optional[str] = Field(
        None, max_length=100, description="User's full name"
    )


class OTPRequest(BaseModel):
    """Request to send OTP for login."""

    auth_type: Literal["email", "phone"] = Field(
        description="Authentication method"
    )
    email: Optional[EmailStr] = Field(
        None, description="Email address (required if auth_type is email)"
    )
    phone: Optional[str] = Field(
        None, description="Phone number with country code (required if auth_type is phone)"
    )


class OTPVerifyRequest(BaseModel):
    """Request to verify OTP and complete login."""

    auth_type: Literal["email", "phone"] = Field(
        description="Authentication method"
    )
    email: Optional[EmailStr] = Field(
        None, description="Email address (required if auth_type is email)"
    )
    phone: Optional[str] = Field(
        None, description="Phone number with country code (required if auth_type is phone)"
    )
    token: str = Field(
        min_length=6, max_length=6, description="6-digit OTP code"
    )


class ResendOTPRequest(BaseModel):
    """Request to resend OTP."""

    auth_type: Literal["email", "phone"] = Field(
        description="Authentication method"
    )
    email: Optional[EmailStr] = Field(
        None, description="Email address (required if auth_type is email)"
    )
    phone: Optional[str] = Field(
        None, description="Phone number with country code (required if auth_type is phone)"
    )


class AuthResponse(BaseModel):
    """Response after successful authentication."""

    access_token: str = Field(description="JWT access token")
    refresh_token: str = Field(description="JWT refresh token")
    token_type: str = Field(default="bearer", description="Token type")
    expires_in: int = Field(description="Token expiration time in seconds")
    user: dict = Field(description="User data from Supabase Auth")
