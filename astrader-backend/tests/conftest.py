"""
Pytest configuration and fixtures for ASTrade backend tests.
"""
import pytest
from fastapi.testclient import TestClient
from unittest.mock import MagicMock, patch
import uuid

# Mock settings before importing app
@pytest.fixture(autouse=True)
def mock_settings():
    """Mock settings for all tests."""
    with patch('app.core.config.settings') as mock_settings:
        mock_settings.supabase_url = "https://test.supabase.co"
        mock_settings.supabase_anon_key = "test-anon-key"
        mock_settings.supabase_service_role_key = "test-service-key"
        mock_settings.supabase_jwt_secret = "test-jwt-secret"
        mock_settings.mongo_url = "mongodb://localhost:27017"
        mock_settings.db_name = "astrade_test"
        mock_settings.cors_origins = "http://localhost:3000"
        mock_settings.cors_origins_list = ["http://localhost:3000"]
        yield mock_settings


@pytest.fixture
def mock_supabase():
    """Mock Supabase client."""
    with patch('app.core.supabase.get_supabase_client') as mock:
        client = MagicMock()
        mock.return_value = client
        yield client


@pytest.fixture
def test_user():
    """Sample test user data."""
    return {
        "id": str(uuid.uuid4()),
        "email": "test@example.com",
        "phone": "+919876543210",
        "full_name": "Test User",
        "role": "user",
        "status": "active",
        "wallet_balance": 10000.00,
        "kyc_verified": False,
        "created_at": "2024-01-01T00:00:00Z",
        "updated_at": "2024-01-01T00:00:00Z"
    }


@pytest.fixture
def test_admin():
    """Sample admin user data."""
    return {
        "id": str(uuid.uuid4()),
        "email": "admin@example.com",
        "phone": "+919876543211",
        "full_name": "Admin User",
        "role": "admin",
        "status": "active",
        "wallet_balance": 0.00,
        "kyc_verified": True,
        "created_at": "2024-01-01T00:00:00Z",
        "updated_at": "2024-01-01T00:00:00Z"
    }


@pytest.fixture
def test_deposit():
    """Sample deposit request data."""
    return {
        "id": str(uuid.uuid4()),
        "user_id": str(uuid.uuid4()),
        "amount_claimed": 5000.00,
        "payment_method": "upi",
        "payment_reference": "UTR123456789",
        "status": "pending",
        "created_at": "2024-01-01T00:00:00Z"
    }


@pytest.fixture
def mock_jwt_token():
    """Mock JWT token for testing."""
    return "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJ0ZXN0LXVzZXItaWQifQ.test"
