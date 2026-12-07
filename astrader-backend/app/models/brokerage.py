"""
Brokerage Configuration Models

Defines brokerage rates for different market segments and allows
per-user customization via admin panel.
"""

from typing import Optional
from pydantic import BaseModel, Field


class BrokerageRates(BaseModel):
    """Brokerage rates for different market segments"""

    # MCX (Commodities) - flat amount PER LOT (× number of lots)
    mcx_flat: float = Field(50.0, description="MCX brokerage per lot (₹), charged × number of lots")

    # NFO / equities - flat amount PER LOT (× number of lots)
    nfo_per_lot: float = Field(1.0, description="NFO/equity brokerage per lot (₹), charged × number of lots")

    # Legacy fields (kept for backwards compatibility; no longer used by the
    # per-lot calculation — see app/core/brokerage.py)
    fno_percentage: float = Field(0.02, description="Legacy: FNO brokerage percentage (unused)")
    min_brokerage: float = Field(1.0, description="Legacy: minimum brokerage (unused with per-lot)")
    nfo_options_flat: float = Field(25.0, description="Legacy: NFO Options flat brokerage (unused)")
    futures_percentage: float = Field(0.02, description="Legacy: Futures brokerage percentage (unused)")
    max_brokerage: Optional[float] = Field(None, description="Legacy: Maximum brokerage cap (unused)")


class PlatformBrokerageSettings(BaseModel):
    """Platform-wide default brokerage settings"""

    id: str = Field(default="platform_default", description="Settings ID")
    rates: BrokerageRates = Field(default_factory=BrokerageRates)
    active: bool = Field(True, description="Whether these settings are active")
    updated_at: Optional[str] = None
    updated_by: Optional[str] = None  # Admin user ID


class UserBrokerageSettings(BaseModel):
    """User-specific brokerage override"""

    user_id: str = Field(..., description="User ID")
    rates: BrokerageRates = Field(..., description="Custom rates for this user")
    active: bool = Field(True, description="Whether custom rates are active")
    notes: Optional[str] = Field(None, description="Admin notes about custom rates")
    created_at: Optional[str] = None
    updated_at: Optional[str] = None
    updated_by: Optional[str] = None  # Admin user ID


class BrokerageCalculationRequest(BaseModel):
    """Request to calculate brokerage for an order"""

    exchange: str = Field(..., description="Exchange (MCX, NFO, NSE)")
    instrument_type: str = Field(..., description="Instrument type (FUT, CE, PE)")
    quantity: float = Field(1.0, description="Number of lots (brokerage is charged per lot)")
    order_value: float = Field(0.0, description="Total order value (retained for compatibility; unused by per-lot calc)")
    user_id: Optional[str] = Field(None, description="User ID for custom rates")


class BrokerageCalculationResponse(BaseModel):
    """Response with calculated brokerage"""

    brokerage: float = Field(..., description="Calculated brokerage amount (₹)")
    calculation_method: str = Field(..., description="How it was calculated (flat/percentage)")
    rate_applied: float = Field(..., description="Rate that was applied")
    is_custom_rate: bool = Field(False, description="Whether user-specific rate was used")
