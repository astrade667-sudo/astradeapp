"""
Authentication endpoints using Supabase Auth.
"""

from fastapi import APIRouter, Depends, HTTPException, status
from gotrue.errors import AuthApiError

from app.core.auth import get_current_user
from app.core.supabase import supabase
from app.models.auth import (
    AuthResponse,
    OTPRequest,
    OTPVerifyRequest,
    ResendOTPRequest,
    SignupRequest,
)

router = APIRouter(prefix="/auth", tags=["Authentication"])


@router.post("/signup", status_code=status.HTTP_201_CREATED)
async def signup(request: SignupRequest):
    """
    Sign up a new user with email or phone OTP.

    Sends an OTP to the provided email or phone number.
    """
    try:
        if request.auth_type == "email":
            if not request.email:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Email is required for email auth"
                )

            # Sign up with email OTP
            response = supabase.auth.sign_up({
                "email": request.email,
                "options": {
                    "data": {
                        "full_name": request.full_name or ""
                    }
                }
            })

        else:  # phone
            if not request.phone:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Phone number is required for phone auth"
                )

            # Sign up with phone OTP
            response = supabase.auth.sign_up({
                "phone": request.phone,
                "options": {
                    "data": {
                        "full_name": request.full_name or ""
                    }
                }
            })

        return {
            "message": f"OTP sent to {request.email or request.phone}",
            "user_id": response.user.id if response.user else None
        }

    except AuthApiError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(e)
        )


@router.post("/send-otp")
async def send_otp(request: OTPRequest):
    """
    Send OTP for login to existing user.
    """
    try:
        if request.auth_type == "email":
            if not request.email:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Email is required for email auth"
                )

            # Sign in with email OTP
            supabase.auth.sign_in_with_otp({
                "email": request.email
            })

            return {"message": f"OTP sent to {request.email}"}

        else:  # phone
            if not request.phone:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Phone number is required for phone auth"
                )

            # Sign in with phone OTP
            supabase.auth.sign_in_with_otp({
                "phone": request.phone
            })

            return {"message": f"OTP sent to {request.phone}"}

    except AuthApiError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(e)
        )


@router.post("/verify-otp", response_model=AuthResponse)
async def verify_otp(request: OTPVerifyRequest):
    """
    Verify OTP and return access tokens.
    """
    try:
        if request.auth_type == "email":
            if not request.email:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Email is required for email auth"
                )

            response = supabase.auth.verify_otp({
                "email": request.email,
                "token": request.token,
                "type": "email"
            })

        else:  # phone
            if not request.phone:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Phone number is required for phone auth"
                )

            response = supabase.auth.verify_otp({
                "phone": request.phone,
                "token": request.token,
                "type": "sms"
            })

        if not response.session:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Invalid OTP"
            )

        return AuthResponse(
            access_token=response.session.access_token,
            refresh_token=response.session.refresh_token,
            token_type="bearer",
            expires_in=response.session.expires_in,
            user=response.user.model_dump() if response.user else {}
        )

    except AuthApiError as e:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=str(e)
        )


@router.post("/resend-otp")
async def resend_otp(request: ResendOTPRequest):
    """
    Resend OTP to user.
    """
    try:
        if request.auth_type == "email":
            if not request.email:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Email is required for email auth"
                )

            supabase.auth.resend({
                "type": "signup",
                "email": request.email
            })

            return {"message": f"OTP resent to {request.email}"}

        else:  # phone
            if not request.phone:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Phone number is required for phone auth"
                )

            supabase.auth.resend({
                "type": "sms",
                "phone": request.phone
            })

            return {"message": f"OTP resent to {request.phone}"}

    except AuthApiError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(e)
        )


@router.get("/me")
async def get_current_user_profile(current_user: dict = Depends(get_current_user)):
    """
    Get the current authenticated user's profile.
    """
    return current_user


@router.post("/refresh")
async def refresh_token(refresh_token: str):
    """
    Refresh the access token using a refresh token.
    """
    try:
        response = supabase.auth.refresh_session(refresh_token)

        if not response.session:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Invalid refresh token"
            )

        return {
            "access_token": response.session.access_token,
            "refresh_token": response.session.refresh_token,
            "token_type": "bearer",
            "expires_in": response.session.expires_in
        }

    except AuthApiError as e:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=str(e)
        )


@router.post("/logout")
async def logout(current_user: dict = Depends(get_current_user)):
    """
    Sign out the current user.
    """
    try:
        supabase.auth.sign_out()
        return {"message": "Successfully logged out"}
    except AuthApiError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(e)
        )
