"""
Pydantic models for request/response schemas.
"""

from app.models.auth import (
    OTPRequest,
    OTPVerifyRequest,
    ResendOTPRequest,
    SignupRequest,
    AuthResponse,
)
from app.models.user import (
    UserProfile,
    UserProfileUpdate,
    UserProfileResponse,
    UserListResponse,
)
from app.models.deposit import (
    DepositRequest,
    DepositRequestCreate,
    DepositRequestResponse,
    DepositApproval,
    DepositRejection,
    DepositListResponse,
)
from app.models.transaction import (
    WalletTransaction,
    TransactionListResponse,
    BalanceAdjustment,
)
from app.models.payment import (
    PaymentMethod,
    PaymentMethodCreate,
    PaymentMethodUpdate,
    PaymentMethodResponse,
)

__all__ = [
    # Auth
    "OTPRequest",
    "OTPVerifyRequest",
    "ResendOTPRequest",
    "SignupRequest",
    "AuthResponse",
    # User
    "UserProfile",
    "UserProfileUpdate",
    "UserProfileResponse",
    "UserListResponse",
    # Deposit
    "DepositRequest",
    "DepositRequestCreate",
    "DepositRequestResponse",
    "DepositApproval",
    "DepositRejection",
    "DepositListResponse",
    # Transaction
    "WalletTransaction",
    "TransactionListResponse",
    "BalanceAdjustment",
    # Payment
    "PaymentMethod",
    "PaymentMethodCreate",
    "PaymentMethodUpdate",
    "PaymentMethodResponse",
]
