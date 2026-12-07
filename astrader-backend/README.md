# ASTrade Backend API

A FastAPI-based trading simulation platform backend with MongoDB storage.

## Requirements

- Python 3.8+
- MongoDB

## Installation

```bash
pip install -r requirements.txt
```

## Environment Variables

Create a `.env` file in the backend directory:

```env
MONGO_URL=mongodb://localhost:27017
DB_NAME=astrade
JWT_SECRET_KEY=<generate-a-unique-random-secret>
ADMIN_USERNAME=<set-a-unique-admin-username>
ADMIN_PASSWORD=<set-a-unique-strong-password>
CORS_ORIGINS=http://localhost:3000
```

## Starting the Server

**Development (with auto-reload):**
```bash
uvicorn server:app --reload
```

**Production:**
```bash
uvicorn server:app --host 0.0.0.0 --port 8000
```

## API Endpoints

### Authentication

| Method | Endpoint | Description |
|--------|----------|-------------|
| POST | `/api/auth/send-otp` | Send OTP to phone number |
| POST | `/api/auth/verify-otp` | Verify OTP and get JWT token |
| POST | `/api/auth/change-password` | Change password with OTP |
| POST | `/api/admin/login` | Admin login with username/password |

### User

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/user/profile` | Get user profile with balance/margin info |

### Watchlist

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/watchlist` | Get user's watchlist |
| POST | `/api/watchlist?symbol={symbol}&exchange={exchange}` | Add symbol to watchlist |
| DELETE | `/api/watchlist/{symbol}` | Remove symbol from watchlist |

### Market Data

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/market/instruments` | Get all available instruments |
| GET | `/api/market/instruments?exchange={MCX\|FOREX}` | Get instruments by exchange |

### Orders

| Method | Endpoint | Description |
|--------|----------|-------------|
| POST | `/api/orders` | Place a new order |
| GET | `/api/orders` | Get user's orders |
| GET | `/api/orders?status={status}` | Get orders filtered by status |

### Positions

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/positions` | Get user's open positions |
| POST | `/api/positions/close?position_id={id}` | Close a specific position |
| POST | `/api/positions/close-all` | Close all positions |
| POST | `/api/positions/close-all?type={profit\|loss}` | Close profit/loss positions only |

### Transactions

| Method | Endpoint | Description |
|--------|----------|-------------|
| POST | `/api/transactions/deposit?amount={amount}` | Request deposit |
| POST | `/api/transactions/withdrawal?amount={amount}` | Request withdrawal |
| GET | `/api/transactions` | Get user's transaction history |

### Admin Endpoints (Requires Admin Token)

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/admin/users` | Get all users |
| GET | `/api/admin/positions` | Get all positions |
| GET | `/api/admin/orders` | Get all orders |
| GET | `/api/admin/transactions` | Get all transactions |
| POST | `/api/admin/transactions/{id}/approve` | Approve transaction |
| POST | `/api/admin/transactions/{id}/reject` | Reject transaction |
| POST | `/api/admin/users/{user_id}/adjust-balance?amount={amount}&reason={reason}` | Adjust user balance |
| GET | `/api/admin/stats` | Get platform statistics |

## Data Models

### User
- `id`, `phone`, `name`, `balance`, `equity`, `used_margin`, `free_margin`

### Order
- `id`, `user_id`, `symbol`, `order_type` (MARKET/LIMIT/STOP), `side` (BUY/SELL)
- `quantity`, `price`, `stop_loss`, `take_profit`, `status`, `position_type`

### Position
- `id`, `user_id`, `symbol`, `side`, `quantity`, `entry_price`, `current_price`
- `pnl`, `pnl_percent`, `position_type`

### Transaction
- `id`, `user_id`, `type` (DEPOSIT/WITHDRAWAL), `amount`, `status`, `admin_note`

## Available Instruments

**MCX:**
- GOLD, SILVER, CRUDEOIL, NATURALGAS, COPPER

**FOREX:**
- USDINR, EURINR, GBPINR, JPYINR

## Trading Logic

- **Margin Requirements:**
  - Intraday: 20%
  - Carry Forward: 50%

- **Order Types:** MARKET (immediate execution), LIMIT, STOP
- **Position Types:** INTRADAY, CARRY_FORWARD

## Authentication

All protected endpoints require a JWT token in the Authorization header:
```
Authorization: Bearer <token>
```

- User tokens obtained via `/api/auth/verify-otp`
- Admin tokens obtained via `/api/admin/login`
- Tokens expire after 7 days

## Admin Credentials

There are no default admin credentials. Set `ADMIN_USERNAME`, `ADMIN_PASSWORD`, and
`JWT_SECRET_KEY` to unique values in the backend environment before using any legacy
admin authentication flow.
