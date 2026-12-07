# ASTrade API Documentation

Base URL: `http://localhost:8000/api`

## Authentication

All protected endpoints require a Bearer token in the Authorization header:
```
Authorization: Bearer <access_token>
```

Tokens are obtained from Supabase Auth after OTP verification.

---

## Auth Endpoints

### POST /auth/signup
Create a new user account with email or phone OTP.

**Request Body:**
```json
{
  "email": "user@example.com",
  "phone": "+919876543210",
  "full_name": "John Doe",
  "auth_type": "email"
}
```
- Use either `email` or `phone`, not both
- `auth_type`: "email" or "phone"

**Response:** `200 OK`
```json
{
  "message": "OTP sent successfully"
}
```

---

### POST /auth/send-otp
Send OTP for login to existing user.

**Request Body:**
```json
{
  "email": "user@example.com",
  "auth_type": "email"
}
```

**Response:** `200 OK`
```json
{
  "message": "OTP sent successfully"
}
```

---

### POST /auth/verify-otp
Verify OTP and get access tokens.

**Request Body:**
```json
{
  "email": "user@example.com",
  "token": "123456",
  "auth_type": "email"
}
```

**Response:** `200 OK`
```json
{
  "access_token": "eyJ...",
  "refresh_token": "eyJ...",
  "token_type": "bearer",
  "expires_in": 3600,
  "user": {
    "id": "uuid",
    "email": "user@example.com",
    "phone": null
  }
}
```

---

### POST /auth/resend-otp
Resend OTP to user.

**Request Body:**
```json
{
  "email": "user@example.com",
  "auth_type": "email"
}
```

**Response:** `200 OK`
```json
{
  "message": "OTP resent successfully"
}
```

---

### GET /auth/me
Get current authenticated user info.

**Headers:** Authorization required

**Response:** `200 OK`
```json
{
  "id": "uuid",
  "email": "user@example.com",
  "phone": null,
  "full_name": "John Doe",
  "role": "user",
  "status": "active",
  "wallet_balance": 10000.00,
  "created_at": "2024-01-01T00:00:00Z"
}
```

---

## User Endpoints

### GET /users/profile
Get current user's full profile.

**Headers:** Authorization required

**Response:** `200 OK`
```json
{
  "id": "uuid",
  "email": "user@example.com",
  "phone": "+919876543210",
  "full_name": "John Doe",
  "role": "user",
  "status": "active",
  "wallet_balance": 10000.00,
  "kyc_verified": false,
  "created_at": "2024-01-01T00:00:00Z",
  "updated_at": "2024-01-01T00:00:00Z"
}
```

---

### PUT /users/profile
Update current user's profile.

**Headers:** Authorization required

**Request Body:**
```json
{
  "full_name": "John Smith",
  "phone": "+919876543210"
}
```

Note: Cannot update `wallet_balance` or `role`.

**Response:** `200 OK`
```json
{
  "id": "uuid",
  "full_name": "John Smith",
  ...
}
```

---

### GET /users/wallet-balance
Get current wallet balance.

**Headers:** Authorization required

**Response:** `200 OK`
```json
{
  "wallet_balance": 10000.00
}
```

---

### GET /users/transactions
Get user's transaction history.

**Headers:** Authorization required

**Query Parameters:**
- `page` (int, default: 1)
- `page_size` (int, default: 20)

**Response:** `200 OK`
```json
{
  "transactions": [
    {
      "id": "uuid",
      "user_id": "uuid",
      "type": "deposit",
      "amount": 5000.00,
      "balance_before": 5000.00,
      "balance_after": 10000.00,
      "description": "Deposit approved",
      "reference_id": "uuid",
      "created_at": "2024-01-01T00:00:00Z",
      "created_by": "uuid"
    }
  ],
  "total": 10,
  "page": 1,
  "page_size": 20
}
```

---

## Deposit Endpoints

### POST /deposits/request
Create a new deposit request.

**Headers:** Authorization required

**Request Body:**
```json
{
  "amount_claimed": 5000.00,
  "payment_method": "upi",
  "payment_reference": "UTR123456789",
  "payment_proof_url": "https://storage.example.com/proof.jpg"
}
```

- For INR methods (`upi`, `qr_scan`, or `bank`), provide `amount_claimed` in INR.
- For USDT, provide `usdt_amount` instead of `amount_claimed`:
  ```json
  {
    "usdt_amount": 100,
    "payment_method": "usdt",
    "payment_reference": "blockchain-transaction-hash"
  }
  ```
- USDT requests fetch a fresh server-side rate, round the INR conversion to the
  nearest rupee, and store the USDT quantity, rate, and fetch timestamp.
- `payment_proof_url`: Optional screenshot URL

**Response:** `201 Created`
```json
{
  "id": "uuid",
  "user_id": "uuid",
  "amount_claimed": 5000.00,
  "payment_method": "upi",
  "payment_reference": "UTR123456789",
  "status": "pending",
  "created_at": "2024-01-01T00:00:00Z"
}
```

---

### GET /deposits/usdt-rate
Get the current USDT/INR quote for the Add Funds form. The quote is refreshed
every 15 seconds while the form is open. The displayed quote is only an estimate;
deposit submission uses a fresh server-side rate.

**Headers:** Authorization required

**Response:** `200 OK`
```json
{
  "rate": "92.70000000",
  "fetched_at": "2025-01-01T00:00:00Z",
  "refresh_interval_seconds": 15
}
```

---

### GET /deposits/my-requests
Get user's deposit requests.

**Headers:** Authorization required

**Query Parameters:**
- `page` (int, default: 1)
- `page_size` (int, default: 20)

**Response:** `200 OK`
```json
{
  "deposits": [
    {
      "id": "uuid",
      "amount_claimed": 5000.00,
      "amount_approved": 5000.00,
      "payment_method": "upi",
      "payment_reference": "UTR123456789",
      "status": "approved",
      "admin_notes": "Verified",
      "created_at": "2024-01-01T00:00:00Z",
      "processed_at": "2024-01-01T01:00:00Z"
    }
  ],
  "total": 5,
  "page": 1,
  "page_size": 20
}
```

---

### GET /deposits/{request_id}
Get single deposit request details.

**Headers:** Authorization required

**Response:** `200 OK`
```json
{
  "id": "uuid",
  "amount_claimed": 5000.00,
  "status": "pending",
  ...
}
```

---

## Payment Methods Endpoints

### GET /payment-methods/active
Get active payment methods for deposit.

**Headers:** Authorization required

**Response:** `200 OK`
```json
{
  "payment_methods": [
    {
      "id": "uuid",
      "method_type": "upi",
      "name": "Primary UPI",
      "upi_id": "merchant@upi",
      "is_active": true
    },
    {
      "id": "uuid",
      "method_type": "bank",
      "name": "Bank Transfer",
      "bank_name": "HDFC Bank",
      "account_number": "1234567890",
      "ifsc_code": "HDFC0001234",
      "account_holder": "ASTrade Pvt Ltd",
      "is_active": true
    }
  ]
}
```

---

## Admin Endpoints

All admin endpoints require `role: admin`.

### GET /admin/stats
Get platform statistics.

**Headers:** Authorization required (Admin)

**Response:** `200 OK`
```json
{
  "total_users": 150,
  "total_balance": 500000.00,
  "pending_deposits": 5,
  "approved_deposits": 100,
  "rejected_deposits": 10,
  "total_deposited": 450000.00
}
```

---

### GET /admin/deposits/pending
Get pending deposit requests.

**Headers:** Authorization required (Admin)

**Query Parameters:**
- `page` (int, default: 1)
- `page_size` (int, default: 20)

**Response:** `200 OK`
```json
{
  "deposits": [
    {
      "id": "uuid",
      "user_id": "uuid",
      "user_email": "user@example.com",
      "user_name": "John Doe",
      "amount_claimed": 5000.00,
      "payment_method": "upi",
      "payment_reference": "UTR123456789",
      "status": "pending",
      "created_at": "2024-01-01T00:00:00Z"
    }
  ],
  "total": 5,
  "page": 1,
  "page_size": 20
}
```

---

### GET /admin/deposits/history
Get deposit history with filters.

**Headers:** Authorization required (Admin)

**Query Parameters:**
- `status` (string): "approved" or "rejected"
- `page` (int, default: 1)
- `page_size` (int, default: 20)

**Response:** `200 OK`
```json
{
  "deposits": [...],
  "total": 100,
  "page": 1,
  "page_size": 20
}
```

---

### POST /admin/deposits/{deposit_id}/approve
Approve a deposit request.

**Headers:** Authorization required (Admin)

**Request Body:**
```json
{
  "approved_amount": 5000.00,
  "admin_notes": "Verified via bank statement"
}
```

**Response:** `200 OK`
```json
{
  "success": true,
  "deposit_id": "uuid",
  "user_id": "uuid",
  "approved_amount": 5000.00,
  "new_balance": 15000.00
}
```

---

### POST /admin/deposits/{deposit_id}/reject
Reject a deposit request.

**Headers:** Authorization required (Admin)

**Request Body:**
```json
{
  "admin_notes": "Invalid UTR number"
}
```

**Response:** `200 OK`
```json
{
  "success": true,
  "deposit_id": "uuid",
  "status": "rejected"
}
```

---

### GET /admin/users
Get all users.

**Headers:** Authorization required (Admin)

**Query Parameters:**
- `page` (int, default: 1)
- `page_size` (int, default: 20)

**Response:** `200 OK`
```json
{
  "users": [
    {
      "id": "uuid",
      "email": "user@example.com",
      "phone": "+919876543210",
      "full_name": "John Doe",
      "role": "user",
      "status": "active",
      "wallet_balance": 10000.00,
      "created_at": "2024-01-01T00:00:00Z"
    }
  ],
  "total": 150,
  "page": 1,
  "page_size": 20
}
```

---

### POST /admin/users/{user_id}/adjust-balance
Manually adjust user balance.

**Headers:** Authorization required (Admin)

**Request Body:**
```json
{
  "amount": 1000.00,
  "type": "credit",
  "notes": "Bonus credit"
}
```

- `type`: "credit" or "debit"

**Response:** `200 OK`
```json
{
  "success": true,
  "user_id": "uuid",
  "adjustment": 1000.00,
  "new_balance": 11000.00
}
```

---

### GET /admin/transactions
Get all platform transactions.

**Headers:** Authorization required (Admin)

**Query Parameters:**
- `page` (int, default: 1)
- `page_size` (int, default: 50)

**Response:** `200 OK`
```json
{
  "transactions": [...],
  "total": 500,
  "page": 1,
  "page_size": 50
}
```

---

### Admin Payment Methods

#### GET /payment-methods/all
Get all payment methods (including inactive).

#### POST /payment-methods/
Create new payment method.

**Request Body:**
```json
{
  "method_type": "upi",
  "name": "Secondary UPI",
  "upi_id": "merchant2@upi",
  "is_active": true
}
```

#### PUT /payment-methods/{payment_id}
Update payment method.

#### DELETE /payment-methods/{payment_id}
Delete payment method.

---

## Trading Endpoints

### GET /instruments
Get all tradeable instruments.

**Response:** `200 OK`
```json
{
  "instruments": [
    {
      "symbol": "MCX:GOLD",
      "name": "Gold",
      "price": 62500.00,
      "change": 150.00,
      "exchange": "MCX"
    }
  ]
}
```

---

### Watchlist

#### GET /watchlist
Get user's watchlist.

#### POST /watchlist/{symbol}/{exchange}
Add to watchlist.

#### DELETE /watchlist/{symbol}
Remove from watchlist.

---

### Orders

#### POST /orders
Place a new order.

**Request Body:**
```json
{
  "symbol": "MCX:GOLD",
  "type": "MARKET",
  "side": "BUY",
  "quantity": 1,
  "price": null,
  "position_type": "INTRADAY"
}
```

#### GET /orders
Get user's orders.

---

### Positions

#### GET /positions
Get open positions.

#### POST /positions/{id}/close
Close a position.

#### POST /positions/close-all
Close all positions.

---

## Error Responses

### 400 Bad Request
```json
{
  "detail": "Invalid request body"
}
```

### 401 Unauthorized
```json
{
  "detail": "Invalid or expired token"
}
```

### 403 Forbidden
```json
{
  "detail": "Admin access required"
}
```

### 404 Not Found
```json
{
  "detail": "Resource not found"
}
```

### 422 Validation Error
```json
{
  "detail": [
    {
      "loc": ["body", "amount"],
      "msg": "field required",
      "type": "value_error.missing"
    }
  ]
}
```

---

## Rate Limits

Currently no rate limits implemented. Consider adding for production.

---

## Webhooks

No webhooks currently. Supabase Realtime is used for live updates.
