# ASTrade Backend Tests

## Setup

Install test dependencies (already in requirements.txt):
```bash
pip install pytest pytest-asyncio httpx
```

## Running Tests

### Run all tests:
```bash
cd backend
pytest
```

### Run with verbose output:
```bash
pytest -v
```

### Run specific test file:
```bash
pytest tests/test_deposits.py
```

### Run specific test:
```bash
pytest tests/test_deposits.py::TestDepositApproval::test_approve_deposit_updates_balance
```

### Run with coverage:
```bash
pip install pytest-cov
pytest --cov=app tests/
```

## Test Structure

```
tests/
├── __init__.py
├── conftest.py         # Fixtures and configuration
├── test_auth.py        # Authentication tests
├── test_deposits.py    # Deposit flow tests
└── README.md
```

## Key Test Areas

### Authentication (`test_auth.py`)
- OTP sending (email/phone)
- OTP verification
- JWT token validation
- Signup flow
- Admin role checking

### Deposits (`test_deposits.py`)
- Deposit request creation
- Deposit approval (balance update, transaction creation)
- Deposit rejection
- Partial approval
- Balance adjustments

## Fixtures

Available fixtures in `conftest.py`:
- `mock_supabase` - Mocked Supabase client
- `test_user` - Sample user data
- `test_admin` - Sample admin data
- `test_deposit` - Sample deposit request

## Writing New Tests

1. Create test file in `tests/` directory
2. Import fixtures from conftest
3. Use `mock_supabase` to mock database calls
4. Follow naming convention: `test_<feature>.py`

Example:
```python
def test_my_feature(mock_supabase, test_user):
    # Setup mock
    mock_supabase.table.return_value.select.return_value.execute.return_value.data = [test_user]

    # Test logic
    assert test_user["status"] == "active"
```

## Notes

- Tests use mocked Supabase client (no real database)
- MongoDB tests require separate setup
- Integration tests should use test database
