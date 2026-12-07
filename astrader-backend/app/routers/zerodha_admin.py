"""
Zerodha Admin endpoints for managing access token renewal.

This router provides a wizard-style workflow to:
1. Check current Zerodha connection status
2. Generate OAuth login URL
3. Exchange request_token for access_token
4. Deploy new token to Railway environment
"""

import logging
from typing import Optional

import httpx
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
    Deploy new access token to Railway environment.

    This endpoint uses Railway's GraphQL API to update the ZERODHA_ACCESS_TOKEN
    environment variable, triggering a redeployment.
    """
    # Check Railway configuration
    if not all([
        settings.railway_api_token,
        settings.railway_project_id,
        settings.railway_environment_id,
        settings.railway_service_id
    ]):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Railway API not configured. Set RAILWAY_API_TOKEN, RAILWAY_PROJECT_ID, RAILWAY_ENVIRONMENT_ID, and RAILWAY_SERVICE_ID."
        )

    # First, validate the token works
    from kiteconnect import KiteConnect
    try:
        kite = KiteConnect(api_key=settings.zerodha_api_key)
        kite.set_access_token(request.access_token)
        profile = kite.profile()
        logger.info(f"Validated new token for user: {profile.get('user_name')}")
    except Exception as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Invalid access token: {e}"
        )

    # Deploy to Railway using GraphQL API
    try:
        async with httpx.AsyncClient() as client:
            response = await client.post(
                "https://backboard.railway.app/graphql/v2",
                headers={
                    "Authorization": f"Bearer {settings.railway_api_token}",
                    "Content-Type": "application/json"
                },
                json={
                    "query": """
                        mutation variableUpsert($input: VariableUpsertInput!) {
                            variableUpsert(input: $input)
                        }
                    """,
                    "variables": {
                        "input": {
                            "projectId": settings.railway_project_id,
                            "environmentId": settings.railway_environment_id,
                            "serviceId": settings.railway_service_id,
                            "name": "ZERODHA_ACCESS_TOKEN",
                            "value": request.access_token
                        }
                    }
                },
                timeout=30.0
            )

            if response.status_code != 200:
                logger.error(f"Railway API error: {response.status_code} - {response.text}")
                raise HTTPException(
                    status_code=status.HTTP_502_BAD_GATEWAY,
                    detail=f"Railway API returned status {response.status_code}"
                )

            result = response.json()

            if "errors" in result:
                error_msg = result["errors"][0].get("message", "Unknown error")
                logger.error(f"Railway GraphQL error: {error_msg}")
                raise HTTPException(
                    status_code=status.HTTP_502_BAD_GATEWAY,
                    detail=f"Railway deployment failed: {error_msg}"
                )

            logger.info(f"Successfully deployed new Zerodha token to Railway. Admin: {admin_user.get('email', 'unknown')}")

            return DeployTokenResponse(
                success=True,
                message="Token deployed successfully. Railway will restart the service automatically."
            )

    except HTTPException:
        raise
    except httpx.TimeoutException:
        raise HTTPException(
            status_code=status.HTTP_504_GATEWAY_TIMEOUT,
            detail="Railway API request timed out. Please try again."
        )
    except Exception as e:
        logger.error(f"Railway deployment error: {e}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Deployment failed: {str(e)}"
        )
