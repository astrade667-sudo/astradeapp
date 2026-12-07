"""
Application configuration using Pydantic Settings.
Loads environment variables with validation.
"""

from functools import lru_cache
from typing import List, Optional

from pydantic_settings import BaseSettings


class Settings(BaseSettings):
    """Application settings loaded from environment variables."""

    # ==========================================================================
    # Supabase Configuration
    # ==========================================================================
    supabase_url: str
    supabase_anon_key: str
    supabase_service_role_key: str
    supabase_jwt_secret: str

    # ==========================================================================
    # Database
    # ==========================================================================
    # Optional direct PostgreSQL connection
    database_url: Optional[str] = None

    # MongoDB for trading data
    mongo_url: str = "mongodb://localhost:27017"
    db_name: str = "astrade"

    # ==========================================================================
    # Zerodha Kite Connect Configuration
    # ==========================================================================
    # Zerodha Kite Connect API credentials
    zerodha_api_key: Optional[str] = None
    zerodha_api_secret: Optional[str] = None
    zerodha_access_token: Optional[str] = None

    # ==========================================================================
    # Railway Deployment API
    # ==========================================================================
    # For automated token deployment via admin dashboard
    railway_api_token: Optional[str] = None
    railway_project_id: Optional[str] = None
    railway_environment_id: Optional[str] = None
    railway_service_id: Optional[str] = None

    # ==========================================================================
    # Market Data Provider Selection
    # ==========================================================================
    # Which provider to use: "zerodha" or "simulated"
    market_data_provider: str = "simulated"

    # ==========================================================================
    # Application Settings
    # ==========================================================================
    cors_origins: str = "http://localhost:3000"
    host: str = "0.0.0.0"
    port: int = 8000
    debug: bool = False
    
    # Environment
    environment: str = "development"  # development, staging, production

    # Logging
    log_level: str = "INFO"  # DEBUG, INFO, WARNING, ERROR

    # ==========================================================================
    # Trading Configuration
    # ==========================================================================
    # Default margin requirements (can be overridden per instrument)
    default_intraday_margin: float = 0.002  # 0.2% (500x leverage)
    default_carryforward_margin: float = 0.013  # 1.3% (~77x leverage)
    
    # Auto-square off intraday positions (minutes before market close)
    intraday_cutoff_minutes: int = 5
    
    # Maximum allowed positions per user (0 = unlimited)
    max_positions_per_user: int = 0
    
    # Maximum order value per trade
    max_order_value: float = 10000000.0  # 1 Crore

    # ==========================================================================
    # Legacy Admin Auth (for backwards compatibility)
    # ==========================================================================
    admin_username: str = ""
    admin_password: str = ""
    jwt_secret_key: str = ""

    # ==========================================================================
    # Computed Properties
    # ==========================================================================
    
    @property
    def cors_origins_list(self) -> List[str]:
        """Parse CORS origins into a list."""
        return [origin.strip() for origin in self.cors_origins.split(",")]

    @property
    def is_zerodha_configured(self) -> bool:
        """Check if Zerodha is properly configured."""
        return bool(self.zerodha_api_key and self.zerodha_access_token)

    @property
    def active_provider(self) -> str:
        """
        Determine which market data provider to use based on configuration.

        Returns:
            "zerodha" or "simulated"
        """
        # Use user's preferred provider if configured
        if self.market_data_provider == "zerodha" and self.is_zerodha_configured:
            return "zerodha"
        elif self.market_data_provider == "simulated":
            return "simulated"

        # Fallback logic: try Zerodha first, then simulated
        if self.is_zerodha_configured:
            return "zerodha"
        else:
            return "simulated"

    class Config:
        env_file = ".env"
        env_file_encoding = "utf-8"
        case_sensitive = False
        extra = "ignore"  # Ignore extra fields in .env


@lru_cache
def get_settings() -> Settings:
    """
    Get cached settings instance.

    Uses lru_cache to ensure settings are only loaded once.
    """
    return Settings()


# Convenience instance for direct import
settings = get_settings()
