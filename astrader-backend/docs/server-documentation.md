# Backend Server Documentation

## Overview

The backend is a **monolithic FastAPI application** in a single file (`server.py`, 878 lines) that provides a trading simulation platform API. It uses MongoDB for persistence and JWT for authentication.

---

## Dependencies & Configuration

### Key Libraries
- **FastAPI** - Web framework with automatic OpenAPI docs
- **Motor** - Async MongoDB driver
- **PyJWT** - JWT token handling
- **Passlib** - Password hashing (bcrypt)
- **Pydantic** - Data validation

### Environment Variables (lines 18-24, 33)
```python
MONGO_URL      # MongoDB connection string
DB_NAME        # Database name
JWT_SECRET_KEY # Set a unique secret for JWT signing
ADMIN_USERNAME # Set a unique admin username
ADMIN_PASSWORD # Set a unique, strong admin password
CORS_ORIGINS   # Comma-separated allowed origins
```

---

## Data Models (lines 36-118)

### User
```python
id, phone, name, balance, equity, used_margin, free_margin,
created_at, otp_code, otp_expiry
```

### Order
```python
id, user_id, symbol, order_type (MARKET/LIMIT/STOP), side (BUY/SELL),
quantity, price, stop_loss, take_profit, status (PENDING/EXECUTED/REJECTED),
position_type (INTRADAY/CARRY_FORWARD), created_at, executed_at, executed_price
```

### Position
```python
id, user_id, symbol, side, quantity, entry_price, current_price,
pnl, pnl_percent, position_type, created_at
```

### Transaction
```python
id, user_id, type (DEPOSIT/WITHDRAWAL), amount,
status (PENDING/APPROVED/REJECTED), created_at, admin_note
```

### WatchlistItem
```python
id, user_id, symbol, exchange (MCX/FOREX), name,
last_price, change, change_percent
```

---

## Authentication System

### OTP-Based Login (lines 187-260)
1. **`POST /api/auth/send-otp`** - Generates 6-digit OTP, stores in DB with 5-minute expiry
   - Creates new user if phone doesn't exist
   - Returns OTP in response (development mode)

2. **`POST /api/auth/verify-otp`** - Validates OTP, returns JWT token
   - Token contains: `user_id`, `phone`, expires in 7 days

### Admin Login (lines 268-311)
- **`POST /api/admin/login`** - Username/password authentication
- Token contains: `username`, `is_admin: true`
- Supports both plain text and hashed password comparison

### Auth Middleware (lines 130-154)
- **`get_current_user()`** - Extracts `user_id` from JWT for user endpoints
- **`get_admin_user()`** - Validates `is_admin` claim for admin endpoints

---

## Market Data Simulation

### Instruments (lines 157-167)
```python
MARKET_DATA = {
    "MCX:GOLD": {"name": "Gold", "price": 62500.0, "change": 150.0},
    "MCX:SILVER": {"name": "Silver", "price": 74200.0, "change": -120.0},
    "MCX:CRUDEOIL": {"name": "Crude Oil", "price": 6450.0, "change": 85.0},
    "MCX:NATURALGAS": {"name": "Natural Gas", "price": 245.0, "change": -5.0},
    "MCX:COPPER": {"name": "Copper", "price": 785.0, "change": 12.0},
    "FOREX:USDINR": {"name": "USD/INR", "price": 83.25, "change": 0.15},
    "FOREX:EURINR": {"name": "EUR/INR", "price": 90.45, "change": -0.25},
    "FOREX:GBPINR": {"name": "GBP/INR", "price": 105.75, "change": 0.50},
    "FOREX:JPYINR": {"name": "JPY/INR", "price": 0.56, "change": 0.01},
}
```

### Price Simulation (lines 169-176)
`get_market_price()` adds ±0.5% random fluctuation to base price.

---

## Margin Calculation (lines 178-184)

```python
def calculate_margin(symbol, quantity, price, position_type):
    if position_type == "INTRADAY":
        margin_percent = 0.20  # 20%
    else:
        margin_percent = 0.50  # 50% for CARRY_FORWARD
    return quantity * price * margin_percent
```

---

## API Endpoints

### User Profile
| Endpoint | Method | Description |
|----------|--------|-------------|
| `/api/user/profile` | GET | Returns user profile with real-time margin calculations |

### Watchlist (lines 350-405)
| Endpoint | Method | Description |
|----------|--------|-------------|
| `/api/watchlist` | GET | Get watchlist with live prices |
| `/api/watchlist` | POST | Add symbol (params: `symbol`, `exchange`) |
| `/api/watchlist/{symbol}` | DELETE | Remove from watchlist |

### Market Data (lines 407-421)
| Endpoint | Method | Description |
|----------|--------|-------------|
| `/api/market/instruments` | GET | List all instruments (optional `exchange` filter) |

### Trading - Orders (lines 423-502)
| Endpoint | Method | Description |
|----------|--------|-------------|
| `/api/orders` | POST | Place order (validates margin, executes MARKET orders immediately) |
| `/api/orders` | GET | List orders (optional `status` filter) |

**Order Flow (lines 424-488):**
1. Validate symbol exists
2. Check user has sufficient `free_margin`
3. If insufficient margin → status = REJECTED
4. If MARKET order → immediate execution:
   - Create Position
   - Update user's `used_margin` and `free_margin`

### Trading - Positions (lines 504-615)
| Endpoint | Method | Description |
|----------|--------|-------------|
| `/api/positions` | GET | List positions with real-time P&L |
| `/api/positions/close` | POST | Close single position (params: `position_id`) |
| `/api/positions/close-all` | POST | Close all/profit/loss positions (params: `type`) |

**P&L Calculation:**
```python
if side == "BUY":
    pnl = (current_price - entry_price) * quantity
else:  # SELL
    pnl = (entry_price - current_price) * quantity
```

### Transactions (lines 794-857)
| Endpoint | Method | Description |
|----------|--------|-------------|
| `/api/transactions/deposit` | POST | Request deposit (auto-approved in dev) |
| `/api/transactions/withdrawal` | POST | Request withdrawal (requires free_margin) |
| `/api/transactions` | GET | List user transactions |

### Admin Endpoints (lines 617-792)
| Endpoint | Method | Description |
|----------|--------|-------------|
| `/api/admin/users` | GET | List all users |
| `/api/admin/positions` | GET | List all positions with P&L |
| `/api/admin/orders` | GET | List all orders |
| `/api/admin/transactions` | GET | List all transactions |
| `/api/admin/transactions/{id}/approve` | POST | Approve transaction (updates user balance) |
| `/api/admin/transactions/{id}/reject` | POST | Reject transaction |
| `/api/admin/users/{id}/adjust-balance` | POST | Manually adjust balance |
| `/api/admin/stats` | GET | Platform statistics |

---

## Database Collections

All operations use Motor async driver:

- **users** - User accounts and balances
- **watchlist** - User watchlist items
- **orders** - Trade orders
- **positions** - Open positions
- **transactions** - Deposit/withdrawal records

---

## CORS & Middleware (lines 862-868)

```python
app.add_middleware(
    CORSMiddleware,
    allow_credentials=True,
    allow_origins=os.environ.get('CORS_ORIGINS', '*').split(','),
    allow_methods=["*"],
    allow_headers=["*"],
)
```

---

## Key Business Logic Summary

1. **Margin System**: Users need 20% (intraday) or 50% (carry-forward) of position value as margin
2. **Market Orders**: Execute immediately at current price with random fluctuation
3. **Position Closing**: P&L added to balance, margin released
4. **Transactions**: Deposits auto-approved in dev; withdrawals require admin approval
5. **Balance Updates**: Atomic MongoDB `$inc` operations for thread safety
