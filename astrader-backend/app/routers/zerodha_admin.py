"""
Zerodha Admin endpoints for managing access token renewal.

This router provides a wizard-style workflow to:
1. Check current Zerodha connection status
2. Generate OAuth login URL
3. Exchange request_token for access_token
4. Save the new token on the VPS and restart the backend
"""

import asyncio
import logging
import os
import re
import subprocess
import tempfile
import uuid
from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException, status

from app.core.auth import get_admin_user
from app.core.config import settings
from app.models.zerodha import (
    ZerodhaStatusResponse,
    ZerodhaLoginUrlResponse,
    ExchangeTokenRequest,
    ExchangeTokenResponse,
    DeployTokenRequest,
    DeployTokenResponse,
)

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/admin/zerodha", tags=["Zerodha Admin"])
BACKEND_ENV_PATH = Path(__file__).resolve().parents[2] / ".env"


def persist_access_token(env_path: Path, access_token: str) -> None:
    """Atomically persist the renewed token without exposing it in logs."""
    if not access_token:
        raise ValueError("Access token cannot be empty")

    lines = env_path.read_text(encoding="utf-8").splitlines() if env_path.exists() else []
    updated_lines = []
    token_written = False

    for line in lines:
        match = re.match(r"\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=", line)
        if match and match.group(1) == "ZERODHA_ACCESS_TOKEN":
            updated_lines.append(f"ZERODHA_ACCESS_TOKEN={access_token}")
            token_written = True
        else:
            updated_lines.append(line)

    if not token_written:
        updated_lines.append(f"ZERODHA_ACCESS_TOKEN={access_token}")

    file_descriptor, temporary_path = tempfile.mkstemp(
        prefix=".env.", dir=str(env_path.parent), text=True
    )
    try:
        with os.fdopen(file_descriptor, "w", encoding="utf-8") as temporary_file:
            temporary_file.write("\n".join(updated_lines) + "\n")
            temporary_file.flush()
            os.fsync(temporary_file.fileno())
        os.chmod(temporary_path, 0o600)
        os.replace(temporary_path, env_path)
    except Exception:
        try:
            os.unlink(temporary_path)
        except FileNotFoundError:
            pass
        raise


def schedule_backend_restart() -> None:
    """Schedule a delayed restart so the API can return its response first."""
    unit_name = f"astrade-backend-restart-{uuid.uuid4().hex[:12]}"
    subprocess.run(
        [
            "/usr/bin/systemd-run",
            "--quiet",
            f"--unit={unit_name}",
            "--on-active=3s",
            "--collect",
            "/usr/bin/systemctl",
            "restart",
            "astrade-backend.service",
        ],
        check=True,
        capture_output=True,
        text=True,
        timeout=10,
    )


@router.get("/status", response_model=ZerodhaStatusResponse)
async def get_zerodha_status(admin_user: dict = Depends(get_admin_user)):
    """
    Check current Zerodha connection status.

    Returns whether Zerodha is configured and if the current token is valid.
    """
    from kiteconnect import KiteConnect

    configured = settings.is_zerodha_configured
    authenticated = False
    user_name = None
    user_id = None

    if configured:
        try:
            kite = KiteConnect(api_key=settings.zerodha_api_key)
            kite.set_access_token(settings.zerodha_access_token)
            profile = kite.profile()
            authenticated = True
            user_name = profile.get("user_name")
            user_id = profile.get("user_id")
            logger.info(f"Zerodha status check: authenticated as {user_name}")
        except Exception as e:
            logger.warning(f"Zerodha token validation failed: {e}")
            authenticated = False

    return ZerodhaStatusResponse(
        configured=configured,
        authenticated=authenticated,
        provider=settings.active_provider,
        user_name=user_name,
        user_id=user_id
    )


@router.post("/login-url", response_model=ZerodhaLoginUrlResponse)
async def generate_login_url(admin_user: dict = Depends(get_admin_user)):
    """
    Generate Zerodha OAuth login URL.

    The admin should open this URL, login to Zerodha, and authorize the app.
    After authorization, they'll be redirected to a URL containing the request_token.
    """
    from kiteconnect import KiteConnect

    if not settings.zerodha_api_key:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Zerodha API key not configured. Set ZERODHA_API_KEY in environment."
        )

    kite = KiteConnect(api_key=settings.zerodha_api_key)
    login_url = kite.login_url()

    logger.info(f"Generated Zerodha login URL for admin: {admin_user.get('email', 'unknown')}")

    return ZerodhaLoginUrlResponse(login_url=login_url)


@router.post("/exchange-token", response_model=ExchangeTokenResponse)
async def exchange_token(
    request: ExchangeTokenRequest,
    admin_user: dict = Depends(get_admin_user)
):
    """
    Exchange request_token for access_token.

    After the admin logs in and authorizes the app, they'll receive a request_token
    in the redirect URL. This endpoint exchanges it for a long-lived access_token.
    """
    from kiteconnect import KiteConnect

    if not settings.zerodha_api_key or not settings.zerodha_api_secret:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Zerodha API credentials not fully configured. Set ZERODHA_API_KEY and ZERODHA_API_SECRET."
        )

    try:
        kite = KiteConnect(api_key=settings.zerodha_api_key)

        # Exchange request_token for access_token
        data = kite.generate_session(
            request_token=request.request_token,
            api_secret=settings.zerodha_api_secret
        )

        access_token = data.get("access_token")
        if not access_token:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Failed to obtain access token from Zerodha"
            )

        # Validate the new token by fetching profile
        kite.set_access_token(access_token)
        profile = kite.profile()

        logger.info(f"Successfully exchanged token for user: {profile.get('user_name')}")

        return ExchangeTokenResponse(
            access_token=access_token,
            user_name=profile.get("user_name", ""),
            user_id=profile.get("user_id", ""),
            email=profile.get("email")
        )

    except HTTPException:
        raise
    except Exception as e:
        error_msg = str(e)
        logger.error(f"Token exchange failed: {error_msg}")

        # Provide helpful error messages for common issues
        if "Invalid" in error_msg or "expired" in error_msg.lower():
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Request token is invalid or expired. Please generate a new login URL and try again."
            )
        elif "used" in error_msg.lower():
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Request token has already been used. Please generate a new login URL."
            )
        else:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Token exchange failed: {error_msg}"
            )


@router.post("/deploy", response_model=DeployTokenResponse)
async def deploy_token(
    request: DeployTokenRequest,
    admin_user: dict = Depends(get_admin_user)
):
    """
    Save the new access token to the VPS and restart the backend service.
    """
    if not settings.zerodha_api_key:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Zerodha API key is not configured."
        )
    if not request.access_token.strip():
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Access token cannot be empty."
        )

    from kiteconnect import KiteConnect

    try:
        def validate_token():
            kite = KiteConnect(api_key=settings.zerodha_api_key)
            kite.set_access_token(request.access_token)
            return kite.profile()

        profile = await asyncio.to_thread(validate_token)
        logger.info(f"Validated new token for user: {profile.get('user_name')}")
    except Exception as e:
        logger.warning("New Zerodha access token validation failed: %s", type(e).__name__)
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid access token. Generate a fresh Zerodha token and try again."
        )

    try:
        persist_access_token(BACKEND_ENV_PATH, request.access_token)
    except OSError as e:
        logger.exception("Could not save renewed Zerodha token on the VPS")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Could not save the renewed token on this server."
        ) from e

    try:
        schedule_backend_restart()
    except Exception as e:
        logger.exception("Token was saved but the VPS backend restart could not be scheduled")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="The token was saved, but the backend restart could not be scheduled. Restart astrade-backend.service on the VPS."
        ) from e

    logger.info(
        "Saved renewed Zerodha token on VPS; backend restart scheduled. Admin: %s",
        admin_user.get("email", "unknown"),
    )
    return DeployTokenResponse(
        success=True,
        message="Token saved on the VPS. The backend service will restart automatically."
    )
