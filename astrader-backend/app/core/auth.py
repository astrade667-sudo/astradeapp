"""
Authentication middleware and dependencies.
Verifies Supabase JWT tokens and extracts user information.
"""

import asyncio
import time
from typing import Optional

from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from gotrue.errors import AuthError
from jose import JWTError, jwt

from app.core.supabase import supabase

# Security scheme for Bearer token
security = HTTPBearer()

# Fields selected for the user profile (shared by the required/optional fetchers)
_PROFILE_FIELDS = (
    "id, email, full_name, phone_number, status, role, wallet_balance, "
    "kyc_verified, tc_accepted, tc_version, tc_accepted_at, "
    "privacy_accepted, privacy_accepted_at, created_at, updated_at"
)

# Short-lived in-memory cache of user profiles. The Supabase client is
# synchronous, so without this every authenticated request would make a
# blocking DB round-trip on the event loop. On a cache miss the fetch is
# offloaded to a worker thread so it never blocks the loop.
_PROFILE_CACHE_TTL_SECONDS = 30
_profile_cache: dict[str, tuple[dict, float]] = {}


def invalidate_user_profile(user_id: str) -> None:
    """Drop a user's cached profile so the next request re-fetches it.

    Call after any change to a user's profile (status, role, balance, T&C
    acceptance) so it takes effect immediately instead of after the TTL.
    """
    _profile_cache.pop(str(user_id), None)


async def _fetch_user_profile(user_id: str) -> Optional[dict]:
    """Return a user's profile via a short TTL cache, offloading the blocking
    Supabase call to a worker thread on a cache miss."""
    user_id = str(user_id)
    now = time.monotonic()

    cached = _profile_cache.get(user_id)
    if cached and (now - cached[1]) < _PROFILE_CACHE_TTL_SECONDS:
        return cached[0]

    response = await asyncio.to_thread(
        lambda: supabase.table("user_profiles")
        .select(_PROFILE_FIELDS)
        .eq("id", user_id)
        .single()
        .execute()
    )

    if response.data:
        _profile_cache[user_id] = (response.data, now)
        return response.data
    return None


class TokenPayload:
    """Parsed JWT token payload."""

    def __init__(self, payload: dict):
        self.sub = payload.get("sub")  # User ID
        self.email = payload.get("email")
        self.phone = payload.get("phone")
        self.role = payload.get("role", "authenticated")
        self.aud = payload.get("aud")
        self.exp = payload.get("exp")


def verify_token(token: str) -> TokenPayload:
    """
    Verify and decode a Supabase JWT token.

    Args:
        token: The JWT token string

    Returns:
        TokenPayload with decoded claims

    Raises:
        HTTPException: If token is invalid or expired
    """
    try:
        header = jwt.get_unverified_header(token)
        if header.get("alg") not in {"HS256", "ES256"}:
            raise ValueError("Unsupported token algorithm")

        verified_claims = supabase.auth.get_claims(jwt=token)
        if not verified_claims:
            raise ValueError("Token verification returned no claims")

        payload = verified_claims["claims"]
        audience = payload.get("aud")
        if audience != "authenticated" and not (
            isinstance(audience, list) and "authenticated" in audience
        ):
            raise ValueError("Invalid token audience")

        return TokenPayload(payload)
    except (AuthError, JWTError, KeyError, TypeError, ValueError) as e:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=f"Invalid token: {str(e)}",
            headers={"WWW-Authenticate": "Bearer"},
        )


async def get_current_user(
    credentials: HTTPAuthorizationCredentials = Depends(security)
) -> dict:
    """
    FastAPI dependency to get the current authenticated user.

    Returns:
        User profile dict from database

    Raises:
        HTTPException: If not authenticated or user not found
    """
    token_payload = await asyncio.to_thread(verify_token, credentials.credentials)

    if not token_payload.sub:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid token: missing user ID",
            headers={"WWW-Authenticate": "Bearer"},
        )

    # Fetch user profile (cached + offloaded so it never blocks the event loop)
    profile = await _fetch_user_profile(token_payload.sub)

    if not profile:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="User profile not found"
        )

    return profile


async def get_current_active_user(
    current_user: dict = Depends(get_current_user)
) -> dict:
    """
    FastAPI dependency to get current user and verify they're active.

    Returns:
        User profile dict if active

    Raises:
        HTTPException: If user is suspended or blocked
    """
    if current_user.get("status") == "suspended":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Account is suspended"
        )

    if current_user.get("status") == "blocked":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Account is blocked"
        )

    return current_user


async def get_admin_user(
    current_user: dict = Depends(get_current_active_user)
) -> dict:
    """
    FastAPI dependency to verify the current user is an admin.

    Returns:
        User profile dict if admin

    Raises:
        HTTPException: If user is not an admin
    """
    if current_user.get("role") != "admin":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Admin access required"
        )

    return current_user


async def get_optional_user(
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(
        HTTPBearer(auto_error=False)
    )
) -> Optional[dict]:
    """
    FastAPI dependency to optionally get the current user.

    Returns None if no valid token is provided instead of raising an error.
    Useful for endpoints that work for both authenticated and anonymous users.
    """
    if not credentials:
        return None

    try:
        token_payload = await asyncio.to_thread(verify_token, credentials.credentials)
        if not token_payload.sub:
            return None

        return await _fetch_user_profile(token_payload.sub)
    except HTTPException:
        return None
