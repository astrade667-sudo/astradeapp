"""
Pydantic models for Zerodha admin endpoints.
"""

from typing import Optional
from pydantic import BaseModel


class ZerodhaStatusResponse(BaseModel):
    """Response for Zerodha connection status check."""
    configured: bool
    authenticated: bool
    provider: str
    user_name: Optional[str] = None
    user_id: Optional[str] = None


class ZerodhaLoginUrlResponse(BaseModel):
    """Response containing the Zerodha OAuth login URL."""
    login_url: str


class ExchangeTokenRequest(BaseModel):
    """Request to exchange request_token for access_token."""
    request_token: str


class ExchangeTokenResponse(BaseModel):
    """Response containing the new access token and user info."""
    access_token: str
    user_name: str
    user_id: str
    email: Optional[str] = None


class DeployTokenRequest(BaseModel):
    """Request to save a renewed access token on the VPS."""
    access_token: str


class DeployTokenResponse(BaseModel):
    """Response for saving a renewed access token."""
    success: bool
    message: str
