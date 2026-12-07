# ASTrade Platform - Development TODO List

> **Last Updated**: February 5, 2026
> **Overall Project Completion**: ~75%

## 📊 Project Status Overview

| Category                     | Completion | Status             |
| ---------------------------- | ---------- | ------------------ |
| **Trading Engine & Core**    | 85%        | 🟢 Nearly Complete |
| **Margin & Fund Management** | 90%        | 🟢 Nearly Complete |
| **User Account Features**    | 70%        | 🟡 In Progress     |
| **Admin Panel**              | 80%        | 🟢 Nearly Complete |
| **UI/UX Polish**             | 95%        | 🟢 Nearly Complete |

---

## 1. Trading Engine & Core Functionality

### 1.1 Real-Time Watchlist & Instrument Support

#### ✅ **MCX Commodities** (COMPLETED)

- ✅ Gold (MCX:GOLD)
- ✅ Gold Mini (MCX:GOLDM)
- ✅ Silver (MCX:SILVER)
- ✅ Silver Mini (MCX:SILVERM)
- ✅ Crude Oil (MCX:CRUDEOIL)
- ✅ Natural Gas (MCX:NATURALGAS)
- ✅ Copper (MCX:COPPER)
- **Files**: `astrader-backend/app/core/providers/simulated.py:26-70`

#### ✅ **NFO Exchange Support** (COMPLETED)

- ✅ Futures (FUT) instrument support enabled
- ✅ Call Options (CE) support enabled
- ✅ Put Options (PE) support enabled
- ✅ Max 200 instruments, margin multiplier: 1.5x
- **Files**: `astrader-backend/app/core/market_provider.py:91-98`

#### ❌ **COMEX Instruments**

- **Priority**: Medium
- **Complexity**: Medium
- **Backend Changes**:
  - File: `astrader-backend/app/core/market.py`
  - Add COMEX instrument specifications to `INSTRUMENTS` dict
  - Instruments needed: COMEX Gold (GC), COMEX Silver (SI), COMEX Copper (HG)
  - Configure lot sizes, multipliers, tick sizes
- **Zerodha API Integration**:
  - Research COMEX symbol format in Zerodha API API
  - Add to WebSocket subscription in `astrader-backend/app/main.py:98-105`
- **Implementation Notes**:
  - Follow existing MCX pattern
  - Verify COMEX trading hours and market calendar

#### ❌ **Futures (Beyond MCX)**

- **Priority**: Medium
- **Complexity**: Hard
- **Backend Changes**:
  - File: `astrader-backend/app/core/market.py`
  - Add NSE/BSE Futures instruments
  - Support multiple expiry dates per instrument
  - Add expiry date validation logic
- **Database Changes**:
  - Add `expiry_date` field to instrument spec
  - Create `futures_calendar` collection for expiry tracking
- **Implementation Notes**:
  - Requires futures-specific order logic (expiry auto-closure)
  - Different margin requirements per expiry

#### ❌ **Options (Calls & Puts)**

- **Priority**: Low
- **Complexity**: Hard
- **Backend Changes**:
  - File: `astrader-backend/app/core/market.py`
  - Add Options instrument type with strike prices
  - Implement Options Greeks calculation (Delta, Gamma, Theta, Vega)
- **Database Changes**:
  - Table: `options_chain`
  - Columns: `symbol`, `expiry_date`, `strike_price`, `option_type` (CALL/PUT), `greeks` (JSON)
- **Trading Engine Changes**:
  - File: `astrader-backend/app/core/trading_engine.py`
  - Add Options-specific P&L calculation
  - Handle Options expiry (ITM/OTM settlement)
- **Implementation Notes**:
  - Complex pricing models needed (Black-Scholes or similar)
  - High computational overhead for real-time Greeks



#### ✅ **Wire Frontend Watchlist to Real Backend API** (COMPLETED)

- ✅ Frontend connected to real backend API
- ✅ Uses `getWatchlist()` from `@/lib/api/trading`
- ✅ Real-time WebSocket price updates implemented
- ✅ Loading and error states added
- **Files**: `astrader-frontend/app/(root)/watchlist/page.tsx:33-51`

---

### 1.2 Advanced Order Types

#### ✅ **Market Orders** (COMPLETED)

- ✅ Immediate execution at current market price
- ✅ Automatic P&L calculation
- **Files**: `astrader-backend/app/core/trading_engine.py:436-472`

#### ✅ **Limit Orders** (COMPLETED)

- ✅ Execution at specified price or better
- ✅ Pending order monitoring
- **Files**: `astrader-backend/app/core/trading_engine.py:474-510`

#### ✅ **Stop Orders** (COMPLETED)

- ✅ Trigger when price crosses stop level
- ✅ Background monitoring task
- **Files**: `astrader-backend/app/core/trading_engine.py:512-548`

#### ❌ **Stop-Limit Orders**

- **Priority**: Medium
- **Complexity**: Medium
- **Backend Changes**:
  - File: `astrader-backend/app/core/trading_engine.py`
  - Implement `STOP_LIMIT` order type (defined but not used)
  - Requires both stop price and limit price
  - Execution: Trigger at stop, execute as limit order
- **Frontend Changes**:
  - File: `astrader-frontend/components/trading/OrderForm.tsx`
  - Add second price input for limit price when STOP_LIMIT selected
- **Implementation Notes**:
  - More control than pure STOP orders
  - Risk of non-execution if price gaps through limit

#### ❌ **Position Reopening After Weekend Close**

- **Priority**: High
- **Complexity**: Medium
- **Scope Requirement**: "Position that has closed and response after say Saturday Sunday will reopen on market price"
- **Backend Changes**:
  - File: `astrader-backend/app/core/trading_engine.py`
  - Add weekend position closure tracking
  - Store closed positions with `reopen_on_monday` flag
  - Create scheduled task to reopen positions at Monday market open
- **Database Changes**:
  - Table: `weekend_closed_positions`
  - Columns: `position_id`, `user_id`, `symbol`, `quantity`, `side`, `close_price`, `reopen_scheduled` (BOOLEAN)
- **Implementation Notes**:
  - Only for CARRY_FORWARD positions
  - Execute reopen as MARKET order at Monday 9:15 AM IST
  - Send notification to user about reopen execution

---

### 1.3 Stop Loss & Take Profit

#### ✅ **SL/TP at Order Placement** (COMPLETED)

- ✅ Optional SL/TP fields in order form
- ✅ Stored in database with position
- **Files**: `astrader-frontend/components/trading/OrderForm.tsx:140-195`

#### ✅ **Automated SL/TP Execution** (COMPLETED)

- ✅ Background monitoring task
- ✅ Automatic position closure when triggered
- ✅ P&L calculation and wallet credit/debit
- **Files**: `astrader-backend/app/core/trading_engine.py:931-1035`

#### ✅ **Modify SL/TP for Open Positions** (COMPLETED)

- ✅ Edit SL/TP in positions table
- ✅ Real-time validation
- **Files**: `astrader-frontend/components/trading/PositionsTable.tsx:94-109`

---

### 1.4 Position Management & P&L

#### ✅ **Real-Time Position Tracking** (COMPLETED)

- ✅ Live P&L calculation
- ✅ WebSocket price updates
- ✅ Position summary cards
- **Files**: `astrader-frontend/app/positions/page.tsx`

#### ✅ **Individual Position Square-Off** (COMPLETED)

- ✅ Close button per position
- ✅ Confirmation dialog
- ✅ P&L settlement
- **Files**: `astrader-backend/app/core/trading_engine.py:631-725`

#### ❌ **Bulk Square-Off Options (Profit/Loss Filters)**

- **Priority**: Medium
- **Complexity**: Easy
- **Backend**: Already implemented at `astrader-backend/app/core/trading_engine.py:727-764`
- **Frontend Changes**:
  - File: `astrader-frontend/app/positions/page.tsx`
  - Add dropdown/menu with options:
    - "Close All Positions"
    - "Close Only Profitable"
    - "Close Only Losing"
  - Call backend endpoint `POST /positions/close-all` with filter parameter
- **Implementation Notes**:
  - Backend supports filters: "all", "profit", "loss"
  - Add confirmation dialog showing total positions to close and expected P&L

#### ❌ **Position Actions Menu ('+' Button)**

- **Priority**: Low
- **Complexity**: Easy
- **Scope Requirement**: "Current position options visible after clicking on '+' icon (square off profit / loss etc.)"
- **Frontend Changes**:
  - File: `astrader-frontend/components/trading/PositionsTable.tsx`
  - Add '+' icon button in position row
  - Create dropdown menu with options:
    - Close Position
    - Edit SL/TP
    - Convert to Carry Forward (if INTRADAY)
    - View Position Details
    - View Related Orders
- **Implementation Notes**:
  - Use Radix UI DropdownMenu component
  - Reference: `components/Header.tsx` UserDropdown pattern

---

### 1.5 Order History & Tracking

#### ✅ **Detailed Order History** (COMPLETED)

- ✅ All orders with status (Executed, Pending, Cancelled, Rejected)
- ✅ Status filtering
- ✅ Order details display
- **Files**: `astrader-frontend/app/orders/page.tsx`

#### ✅ **Order Cancellation** (COMPLETED)

- ✅ Cancel pending/open orders
- ✅ Backend validation
- **Files**: `astrader-backend/app/routers/orders.py:89-123`

---

### 1.6 Min/Max Quantity & Brokerage

#### ✅ **Min/Max Quantity Enforcement** (COMPLETED)

- ✅ Lot size validation at order placement
- ✅ Frontend display of lot size
- **Files**: `astrader-backend/app/core/trading_engine.py:407-416`

#### ⚠️ **Brokerage Calculation & Display** (BACKEND COMPLETE, FRONTEND PENDING)

- **Backend Status**: ✅ FULLY IMPLEMENTED
  - ✅ `calculate_brokerage()` method in `trading_engine.py:290-348`
  - ✅ Custom per-user brokerage rates supported
  - ✅ Master brokerage rate: 0.0003 (0.03%), min: ₹1.0
  - ✅ Database columns: `custom_brokerage_rate` in user_profiles
  - ✅ Platform settings table with master rate
  - ✅ Brokerage deducted on order execution
  - **Files**: `astrader-backend/app/core/trading_engine.py:290-348`, `database/migrations/005_add_brokerage_system.sql`

- **Frontend Status**: ❌ NOT DISPLAYED
  - **Priority**: High
  - **Complexity**: Easy
  - **Remaining Work**:
    - File: `astrader-frontend/app/(root)/history/page.tsx`
      - Add "Daily Brokerage" section showing total per day/week/month
    - File: `astrader-frontend/app/orders/page.tsx`
      - Display brokerage amount per order
    - File: `astrader-frontend/app/positions/page.tsx`
      - Show entry/exit brokerage in position details

---

## 2. Margin Risk & Fund Management

### 2.1 Margin Calculation

#### ✅ **Intraday vs Carry Forward Margin** (COMPLETED)

- ✅ 20% margin for INTRADAY positions
- ✅ 50% margin for CARRY_FORWARD positions
- ✅ Validation at order placement
- **Files**: `astrader-backend/app/core/trading_engine.py:72-75, 407-416`

#### ✅ **Margin Requirement Display** (COMPLETED)

- ✅ Required margin shown in order form
- ✅ Real-time calculation
- **Files**: `astrader-frontend/components/trading/OrderForm.tsx:335-345`

---

### 2.2 Margin Display & Balance Tracking

#### ✅ **Used Margin Display** (COMPLETED)

- ✅ Total margin used across all positions
- ✅ Per-position margin breakdown
- **Files**: `astrader-frontend/app/positions/page.tsx:157-176`

#### ✅ **Available Margin Display** (COMPLETED)

- ✅ Calculated as: wallet_balance - margin_used
- ✅ Real-time updates
- **Files**: `astrader-frontend/app/positions/page.tsx:172-176`

#### ⚠️ **Equity Calculation & Display** (BACKEND COMPLETE, FRONTEND PENDING)

- **Backend Status**: ✅ FULLY IMPLEMENTED
  - ✅ `/wallet-balance` endpoint returns all fields: wallet_balance, equity, used_margin, free_margin, unrealized_pnl, realized_pnl
  - ✅ Formula: `equity = wallet_balance + unrealized_pnl`
  - ✅ Formula: `free_margin = equity - used_margin`
  - **Files**: `astrader-backend/app/routers/users.py:55-128`

- **Frontend Status**: ❌ NOT DISPLAYED
  - **Priority**: High
  - **Complexity**: Easy
  - **Remaining Work**:
    - File: `astrader-frontend/app/(root)/page.tsx` (Dashboard)
      - Replace "Available Balance" with "Equity" card
      - Add "Free Margin" card
    - File: `astrader-frontend/app/positions/page.tsx`
      - Add "Equity" card in summary section
      - Rename "Available Margin" to "Free Margin"
      - Update calculations to use equity instead of balance

#### ✅ **Wire Dashboard to Real Backend Data** (COMPLETED)

- ✅ Dashboard now shows real wallet balance
- ✅ Connected to `getWalletBalance()` API
- ✅ Fixed API interface to match backend response (wallet_balance field)
- ✅ Real-time P&L calculation from positions
- ✅ Loading states implemented
- ✅ Add Funds button functional with DepositDialog
- **Files**: `astrader-frontend/app/(root)/page.tsx`, `lib/api/trading.ts`

---

### 2.3 Deposits & Withdrawals

#### ✅ **Deposit Request System** (COMPLETED - Backend)

- ✅ User can create deposit requests
- ✅ View deposit request status
- **Files**: `astrader-backend/app/routers/deposits.py:18-79`

#### ✅ **Wire Deposit UI to Backend** (COMPLETED)

- ✅ DepositDialog component with UPI, Bank Transfer, QR Scan options
- ✅ Connected to backend deposit endpoints
- ✅ Real-time status tracking with RequestStatusBox
- ✅ Notification system for deposit approvals
- ✅ Admin deposits page fully functional
- ✅ Approve/reject workflow with backend integration
- ✅ Fixed user data display in admin panel
- ✅ Fixed label spacing in deposit forms
- **Files**: `components/DepositDialog.tsx`, `components/RequestStatusBox.tsx`, `contexts/RequestStatusContext.tsx`, `components/NotificationBell.tsx`, `app/admin/deposits/page.tsx`

#### ✅ **Withdrawal System** (COMPLETED)

- ✅ Database migration with withdrawal_requests table
- ✅ Backend endpoints: POST /withdrawals, GET /withdrawals/my-requests
- ✅ Admin endpoints: GET /admin/withdrawals/pending, approve, reject
- ✅ WithdrawDialog component with bank details validation
- ✅ IFSC code format validation
- ✅ Balance verification before withdrawal
- ✅ Admin withdrawals management page
- ✅ Real-time status tracking integrated
- ✅ Notification system for withdrawal updates
- ✅ Request status box shows withdrawal progress
- **Files**: `astrader-backend/app/routers/withdrawals.py`, `astrader-backend/app/models/withdrawal.py`, `components/WithdrawDialog.tsx`, `app/admin/withdrawals/page.tsx`, `database/migrations/004_add_withdrawal_feature.sql`

#### ⚠️ **Real Transaction History Display** (BACKEND READY, FRONTEND PENDING)

- **Priority**: High
- **Complexity**: Easy
- **Current Issue**: Profile shows mock "Total Deposited" (line 133) and "Total Withdrawn" (line 137)
- **Backend Status**: ✅ Transactions endpoint exists at `/api/users/transactions`
- **Frontend Changes Needed**:
  - File: `astrader-frontend/app/(root)/profile/page.tsx`
  - Replace mock values with API call to `GET /api/users/transactions`
  - Calculate totals from transaction history
  - Filter by transaction_type: "deposit", "withdrawal"
  - Sum approved deposits and completed withdrawals

---

## 3. User Account & Features

### 3.1 User Profile

#### ✅ **Profile Information Display** (COMPLETED)

- ✅ Name, Email, Phone, User ID
- ✅ KYC status badge
- ✅ Member since date
- **Files**: `astrader-frontend/app/(root)/profile/page.tsx:113-166`

#### ❌ **Telegram ID Integration**

- **Priority**: Medium

- **Complexity**: Medium

- **Scope Requirement**: "Display Customer Care (Telegram ID) for quick support access"

- **Database Changes**:
  
  - Table: `user_profiles`
  
  - Add columns:
    
    ```sql
    telegram_id VARCHAR(100) NULL,
    telegram_verified BOOLEAN DEFAULT FALSE,
    telegram_linked_at TIMESTAMPTZ NULL
    ```

- **Backend Changes**:
  
  - File: `astrader-backend/app/models/user.py`
  - Add fields to `UserProfile` model
  - File: `astrader-backend/app/routers/users.py`
  - Add endpoint: `POST /users/link-telegram`
  - Add endpoint: `POST /users/verify-telegram` (OTP verification)

- **Frontend Changes**:
  
  - File: `astrader-frontend/app/(root)/profile/page.tsx`
  - Add "Telegram" section with:
    - Display linked Telegram ID (if exists)
    - "Link Telegram" button (if not linked)
    - Verification status badge
  - Create Telegram linking dialog:
    - User enters Telegram username
    - Bot sends verification code
    - User enters code to verify

- **Telegram Bot**:
  
  - Create Telegram bot using BotFather
  - Implement verification flow
  - Store bot token in backend environment

- **Implementation Notes**:
  
  - Use Telegram Bot API for verification
  - Store encrypted Telegram chat ID for direct messaging
  - Enable customer support via Telegram bot

#### ❌ **Customer Care Contact Display**

- **Priority**: High

- **Complexity**: Easy

- **Scope Requirement**: "Display Customer Care (Telegram ID) for quick support access"

- **Backend Changes**:
  
  - File: `astrader-backend/app/core/config.py`
  
  - Add settings:
    
    ```python
    support_telegram: str = "@astrade_support"
    support_email: str = "support@astrade.com"
    support_phone: str = "+91-XXXXXXXXXX"
    ```

- **Frontend Changes**:
  
  - File: `astrader-frontend/app/(root)/profile/page.tsx`
  - Add "Customer Support" section below profile info:
    - Telegram support link (opens Telegram)
    - Email support (mailto link)
    - Phone support (tel link)
  - Add floating support button in `components/Header.tsx`

- **Implementation Notes**:
  
  - Make support info easily accessible from all pages
  - Consider adding in-app chat widget

---

### 3.2 Authentication & Security

#### ✅ **OTP-Based Login** (COMPLETED)

- ✅ Email/Phone OTP authentication
- ✅ Supabase Auth integration
- **Files**: `astrader-frontend/lib/actions/auth.actions.ts`

#### ❌ **OTP-Based Password Change**

- **Priority**: Medium
- **Complexity**: Medium
- **Scope Requirement**: "Add OTP-Based Password Change for secure access"
- **Current Issue**: Password change form exists but not implemented
- **Backend Changes**:
  - File: Create `astrader-backend/app/routers/password.py`
  - Endpoints:
    - `POST /auth/send-password-reset-otp` - Send OTP to email/phone
    - `POST /auth/verify-otp-and-change-password` - Verify OTP and set new password
  - Use Supabase Auth API for password reset
- **Frontend Changes**:
  - File: `astrader-frontend/app/(root)/profile/page.tsx`
  - Implement password change handler (lines 372-403)
  - Add OTP verification step:
    1. User clicks "Update Password"
    2. Send OTP to registered email/phone
    3. User enters OTP
    4. User enters new password
    5. Verify OTP and update password
- **Implementation Notes**:
  - OTP expires after 10 minutes
  - Rate limit OTP requests (max 3 per hour)
  - Log password change events for security audit

#### ✅ **Terms & Conditions Popup** (COMPLETED)

- ✅ Database schema with tc_accepted, tc_accepted_at, tc_version columns
- ✅ Backend endpoints: POST /users/accept-tc, GET /users/tc-status
- ✅ Frontend TermsDialog.tsx with markdown rendering
- ✅ Scroll-to-bottom detection and non-dismissible modal
- ✅ Tab switching (Terms & Privacy)
- ✅ TCGuard component integration
- ✅ Content files: terms-and-conditions.md, privacy-policy.md
- **Files**: `astrader-frontend/components/TermsDialog.tsx`, `astrader-backend/app/routers/users.py`, `astrader-backend/database/migrations/002_add_tc_fields.sql`

#### ✅ **Logout Location (Profile Only)** (COMPLETED)

- ✅ Logout button in profile page
- ✅ Also in user dropdown menu (acceptable)
- **Files**: `astrader-frontend/app/(root)/profile/page.tsx:81-88`

---

## 4. Admin Panel & Management

### 4.1 Admin Dashboard

#### ✅ **Wire Dashboard to Real Backend API** (COMPLETED)

- ✅ Frontend connected to `getAdminStats()` API
- ✅ Shows: total_users, total_balance, pending_deposits, approved_deposits, rejected_deposits, total_deposited
- ✅ Real-time data from backend
- ✅ Loading states implemented
- **Files**: `astrader-frontend/app/admin/page.tsx:34-58`, `astrader-backend/app/routers/admin.py:18-51`

#### ❌ **Recent Activity Feed**

- **Priority**: Medium
- **Complexity**: Medium
- **Frontend Changes**:
  - File: `astrader-frontend/app/admin/page.tsx`
  - Replace "Recent Activity" placeholder section
  - Display:
    - Recent user signups
    - Recent deposit approvals
    - Large trades (P&L > ₹10,000)
    - User suspensions/blocks
  - Show timestamp, user ID, action type, amount
- **Backend Changes**:
  - File: `astrader-backend/app/routers/admin.py`
  - Add endpoint: `GET /admin/activity-feed`
  - Query recent events from multiple tables
  - Sort by timestamp (DESC)
  - Limit to 20 most recent
- **Database Changes**:
  - Consider creating `admin_activity_log` table for centralized tracking
- **Implementation Notes**:
  - Real-time updates via polling or WebSocket
  - Color-code by activity type (green=positive, red=negative)

---

### 4.2 User Management

#### ✅ **User List & Search** (COMPLETED)

- ✅ View all users with pagination
- ✅ Search by name, email, phone
- ✅ Filter by status, KYC
- **Files**: `astrader-frontend/app/admin/users/page.tsx`

#### ✅ **Balance Adjustment** (COMPLETED)

- ✅ Admin can add/subtract user balance
- ✅ Add notes for audit trail
- **Files**: `astrader-backend/app/routers/admin.py:85-122`

#### ✅ **User Status Management** (COMPLETED)

- ✅ Change status: active, suspended, blocked
- **Files**: `astrader-backend/app/routers/admin.py:54-82`

#### ✅ **Create Users from Admin Panel** (COMPLETED)

- ✅ Backend endpoint: POST /admin/users/create
- ✅ Frontend Create User dialog with form validation
- ✅ Fields: email, password, name, phone, role, initial balance
- ✅ Supabase Auth integration for user creation
- ✅ Success/error handling with toast notifications
- ✅ CreateUserRequest Pydantic model
- **Files**: `astrader-frontend/app/admin/users/page.tsx`, `astrader-backend/app/routers/admin.py`, `astrader-backend/app/models/user.py`

#### ❌ **User Trading Metrics Display**

- **Priority**: Medium
- **Complexity**: Medium
- **Scope Requirement**: "Monitor user activity and trading metrics"
- **Frontend Changes**:
  - File: `astrader-frontend/app/admin/users/[userId]/page.tsx` (create new file)
  - User detail page showing:
    - Profile info (name, email, phone, balance)
    - Trading metrics:
      - Total trades (buy + sell)
      - Win rate (% profitable trades)
      - Total P&L (all time)
      - Daily P&L (today)
      - Weekly P&L (last 7 days)
      - Average trade size
      - Largest win/loss
    - Open positions summary
    - Recent orders table
    - Transaction history
    - Login activity
- **Backend Changes**:
  - File: `astrader-backend/app/routers/admin.py`
  - Add endpoint: `GET /admin/users/{user_id}/metrics`
  - Calculate from `orders` and `order_history` collections
- **Implementation Notes**:
  - Cache metrics (update every 5 minutes)
  - Link from user list to detail page
  - Add export to CSV button

---

### 4.3 Leverage & Margin Settings

#### ✅ **Master Platform Leverage Settings** (COMPLETED)

- ✅ Database migration with platform_settings table
- ✅ Backend endpoints: GET /admin/settings/platform, PUT /admin/settings/platform/{key}
- ✅ Settings for master brokerage rate, min brokerage, margin rates
- ✅ Admin settings page with Platform-Wide tab
- ✅ Real-time settings update without restart
- ✅ Settings validation and error handling
- ✅ Added to admin navigation menu
- **Files**: `astrader-backend/app/routers/settings.py`, `app/admin/settings/page.tsx`, `database/migrations/008_add_trading_limits.sql`

#### ✅ **Per-User Leverage/Margin Override** (COMPLETED)

- ✅ Database columns added: custom_brokerage_rate, custom_margin_multiplier, daily_trade_limit, etc.
- ✅ Backend endpoints: GET/PUT /admin/settings/user/{user_id}
- ✅ Admin settings page with User-Specific tab
- ✅ User selection dropdown with all users
- ✅ Custom brokerage and margin multiplier settings
- ✅ Trading limits: daily, weekly, max position size
- ✅ Account status control (active, suspended, blocked)
- ✅ Settings tracked with admin who updated and timestamp
- **Files**: `astrader-backend/app/routers/settings.py`, `app/admin/settings/page.tsx`, `database/migrations/008_add_trading_limits.sql`

---

### 4.4 Deposit Management

#### ✅ **View Pending Deposits** (COMPLETED - Backend)

- ✅ List pending deposit requests
- ✅ Filter by status
- **Files**: `astrader-backend/app/routers/admin.py:124-149`

#### ✅ **Wire Admin Deposit UI** (COMPLETED)

- See "Wire Deposit UI to Backend" in Section 2.3 - COMPLETED

---

## 4.5 Admin UI/UX Improvements

#### ✅ **Notification System** (COMPLETED)

- ✅ Database migration with user_notifications table
- ✅ Backend endpoints for notifications CRUD
- ✅ NotificationBell component with unread count badge
- ✅ Real-time polling every 30 seconds
- ✅ Mark as read functionality
- ✅ Notification types: deposit, withdrawal, order, position
- ✅ Integrated with deposit/withdrawal approval workflow
- **Files**: `components/NotificationBell.tsx`, `astrader-backend/app/routers/notifications.py`, `database/migrations/007_add_notifications_system.sql`

#### ✅ **Request Status Tracker** (COMPLETED)

- ✅ RequestStatusContext with localStorage persistence
- ✅ RequestStatusBox component with animated states
- ✅ Status flow: Submitted → Pending → Approved/Rejected
- ✅ Auto-transitions with timers
- ✅ Real-time polling for status updates
- ✅ Manual dismiss button
- ✅ Integrated in header for visibility
- ✅ Works for both deposits and withdrawals
- **Files**: `components/RequestStatusBox.tsx`, `contexts/RequestStatusContext.tsx`

#### ✅ **Search Icon-Only Mode** (COMPLETED)

- ✅ Updated SearchCommand to support icon-only rendering
- ✅ Header shows search as icon only
- ✅ Type definition updated in global.d.ts
- **Files**: `components/SearchCommand.tsx`, `components/Header.tsx`

#### ✅ **Form Label Spacing Fix** (COMPLETED)

- ✅ Fixed label spacing in DepositDialog
- ✅ Fixed label spacing in WithdrawDialog
- ✅ Added mb-2 block classes for consistent spacing
- ✅ Improved form readability
- **Files**: `components/DepositDialog.tsx`, `components/WithdrawDialog.tsx`

#### ✅ **Admin Dashboard Bug Fixes** (COMPLETED)

- ✅ Fixed missing user names in deposits table (backend data structure)
- ✅ Fixed hydration error in rejection dialog
- ✅ Fixed total users count display
- ✅ Updated all deposit/withdrawal endpoints for consistent user data
- **Files**: `astrader-backend/app/routers/admin.py`, `app/admin/deposits/page.tsx`

---

## 5. Database Schema Changes Required

### 5.1 User Profiles Enhancements

```sql
-- Add to user_profiles table
ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS telegram_id VARCHAR(100);
ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS telegram_verified BOOLEAN DEFAULT FALSE;
ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS telegram_linked_at TIMESTAMPTZ;
ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS custom_brokerage_rate DECIMAL(5,4);
ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS brokerage_type VARCHAR(20) DEFAULT 'percentage';
ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS custom_intraday_margin DECIMAL(5,4);
ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS custom_carryforward_margin DECIMAL(5,4);
ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS max_leverage_override DECIMAL(5,2);
ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS margin_override_reason TEXT;
ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS margin_override_set_by UUID REFERENCES user_profiles(id);
ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS margin_override_set_at TIMESTAMPTZ;
ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS tc_accepted BOOLEAN DEFAULT FALSE;
ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS tc_accepted_at TIMESTAMPTZ;
ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS tc_version VARCHAR(20) DEFAULT '1.0';
ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS privacy_accepted BOOLEAN DEFAULT FALSE;
ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS privacy_accepted_at TIMESTAMPTZ;
```

### 5.2 New Tables

```sql
-- Platform settings
CREATE TABLE platform_settings (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    setting_key VARCHAR(100) UNIQUE NOT NULL,
    setting_value TEXT NOT NULL,
    data_type VARCHAR(20) DEFAULT 'string',
    description TEXT,
    updated_by UUID REFERENCES user_profiles(id),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Withdrawal requests
CREATE TABLE withdrawal_requests (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID REFERENCES user_profiles(id) NOT NULL,
    amount_requested DECIMAL(15,2) NOT NULL,
    payment_method VARCHAR(50),
    account_details JSONB,
    status VARCHAR(20) DEFAULT 'pending',
    admin_notes TEXT,
    requested_at TIMESTAMPTZ DEFAULT NOW(),
    processed_at TIMESTAMPTZ,
    completed_at TIMESTAMPTZ
);

-- Options chain (for future options support)
CREATE TABLE options_chain (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    symbol VARCHAR(50) NOT NULL,
    underlying_symbol VARCHAR(50) NOT NULL,
    expiry_date DATE NOT NULL,
    strike_price DECIMAL(15,2) NOT NULL,
    option_type VARCHAR(4) NOT NULL,  -- 'CALL' or 'PUT'
    ltp DECIMAL(15,2),
    greeks JSONB,  -- {delta, gamma, theta, vega, rho}
    open_interest INTEGER,
    volume INTEGER,
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Weekend closed positions (for reopen feature)
CREATE TABLE weekend_closed_positions (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    position_id VARCHAR(100),
    user_id UUID REFERENCES user_profiles(id),
    symbol VARCHAR(50) NOT NULL,
    quantity INTEGER NOT NULL,
    side VARCHAR(10),  -- 'LONG' or 'SHORT'
    close_price DECIMAL(15,2),
    reopen_scheduled BOOLEAN DEFAULT TRUE,
    closed_at TIMESTAMPTZ DEFAULT NOW(),
    reopened_at TIMESTAMPTZ
);

-- Admin activity log
CREATE TABLE admin_activity_log (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    admin_id UUID REFERENCES user_profiles(id),
    activity_type VARCHAR(50),  -- 'user_created', 'deposit_approved', 'settings_changed', etc.
    target_user_id UUID REFERENCES user_profiles(id),
    details JSONB,
    ip_address INET,
    created_at TIMESTAMPTZ DEFAULT NOW()
);
```

### 5.3 MongoDB Collections (Trading Data)

```javascript
// Add brokerage fields to existing collections
db.orders.updateMany({}, {
  $set: {
    brokerage_amount: 0,
    brokerage_rate: 0
  }
});

db.positions.updateMany({}, {
  $set: {
    entry_brokerage: 0,
    exit_brokerage: 0
  }
});
```

---

## 6. Testing Requirements

### 6.1 Backend Testing

- ❌ **Unit Tests for Trading Engine**
  
  - Test margin calculations
  - Test order execution logic
  - Test SL/TP triggers
  - Test brokerage calculations
  - **File**: Create `astrader-backend/tests/test_trading_engine.py`

- ❌ **Integration Tests for APIs**
  
  - Test order placement flow
  - Test deposit approval workflow
  - Test admin user creation
  - **File**: Expand `astrader-backend/tests/test_*.py`

- ❌ **Load Testing**
  
  - Test WebSocket with 100+ concurrent connections
  - Test order execution under high load
  - **Tool**: Use Locust or k6

### 6.2 Frontend Testing

- ❌ **Component Tests**
  
  - Test OrderForm validation
  - Test PositionsTable interactions
  - **Tool**: Jest + React Testing Library

- ❌ **E2E Tests**
  
  - Test complete order placement flow
  - Test deposit request and admin approval
  - **Tool**: Playwright or Cypress

---

## 7. Deployment Checklist

### 7.1 Environment Configuration

- ❌ Set all production environment variables
- ❌ Configure Zerodha API API credentials
- ❌ Set up production database (Supabase + MongoDB)
- ❌ Configure CORS for production domain
- ❌ Set up SSL certificates

### 7.2 Database Migrations

- ❌ Run all Supabase migrations
- ❌ Verify MongoDB collections exist
- ❌ Seed initial data (platform settings, instruments)

### 7.3 Monitoring & Logging

- ❌ Set up error tracking (Sentry)
- ❌ Set up APM (Application Performance Monitoring)
- ❌ Configure logging (CloudWatch, Datadog, etc.)
- ❌ Set up uptime monitoring
- ❌ Create admin alerts for critical errors

### 7.4 Security

- ❌ Enable rate limiting on all API endpoints
- ❌ Set up CSRF protection
- ❌ Configure secure headers (HSTS, CSP, etc.)
- ❌ Implement API key rotation
- ❌ Set up backup and disaster recovery

---

## 8. Priority Implementation Roadmap

### ✅ **Phase 1: Critical Fixes** (COMPLETED)

1. ✅ Wire frontend to real backend APIs (dashboard, watchlist, deposits)
2. ❌ Implement brokerage calculation (PENDING)
3. ✅ Add withdrawal system
4. ✅ Wire admin deposits UI
5. ❌ Implement equity calculation (PENDING)

### 🟡 **Phase 2: Core Features** (IN PROGRESS)

1. ❌ Add FOREX instruments (PENDING)
2. ❌ Position reopening after weekend (PENDING)
3. ✅ Per-user and master leverage settings (COMPLETED)
4. ✅ User creation from admin panel (COMPLETED)
5. ❌ Telegram integration (PENDING)

### 🟢 **Phase 3: Enhancements (Week 5-6)**

1. Add COMEX instruments
2. T&C popup
3. OTP password change
4. User trading metrics dashboard
5. Recent activity feed
6. Bulk square-off UI

### 🔵 **Phase 4: Advanced Features (Week 7-8)**

1. Futures support with expiry
2. Options support (if required)
3. Cryptocurrency (if required)
4. US Stocks/Index (if required)
5. Advanced analytics

---

## Notes

- **File Paths**: All paths are relative to project root (`/home/dev/Projects/astrade-src-cl/`)
- **Priority Levels**: High = Must have, Medium = Should have, Low = Nice to have
- **Complexity Estimates**: Easy = <1 day, Medium = 1-3 days, Hard = 3-7 days
- **Dependencies**: Some tasks depend on others (marked in implementation notes)
- **Testing**: Add tests for all new features before deployment

---

## Recent Session Summary

### 📅 February 5, 2026 Session

#### ✅ Completed:

1. **Comprehensive Codebase Documentation** - Full A-Z codebase review
   - Updated CLAUDE.md with complete architecture documentation
   - Documented all components, hooks, and API endpoints
   - Added WebSocket implementation details with Zustand
   - Updated margin requirements (0.2% intraday = 500x leverage, 1.3% carry forward = ~77x)

2. **TODO.md Update** - Refreshed project status and completion percentages
   - Updated completion percentages based on current implementation state
   - Added session summary

#### 🔍 Current State:

- **Backend Implementation**: ~90% complete
  - Trading engine fully functional with high-leverage support
  - Brokerage calculation system complete
  - Equity/Free Margin calculations complete
  - All database migrations applied
  - WebSocket server broadcasting market data and position updates

- **Frontend Implementation**: ~80% complete
  - Real-time trading UI with WebSocket (Zustand store)
  - Order placement, position management working
  - Admin panel functional

- **Frontend-Backend Gap** (Remaining Work):
  - Brokerage amounts (calculated but not shown to users)
  - Equity & Free Margin cards (data available but not rendered)
  - Real transaction totals (using mock data instead of API)
  - Bulk square-off UI (backend ready, frontend pending)
  - Position actions menu ('+' button with dropdown)

---

### 📅 January 16, 2026 Session

#### ✅ Completed:

1. **MCX & NFO Live Price Streaming** - Implemented Zerodha WebSocket integration for real-time market data
   - Removed Zerodha API provider completely
   - Zerodha KiteTicker WebSocket with JSON format ticks
   - NFO exchange support (Futures, Call Options, Put Options)
   - Comprehensive error handling and reconnection logic

2. **Codebase Audit** - Thorough verification of implemented vs planned features
   - Updated TODO.md to reflect actual implementation status
   - Identified backend-complete but frontend-pending features

3. **Watchlist Verification** - Confirmed watchlist fully wired to backend API

---

### 📅 December 29, 2025 Session

#### ✅ Completed:

1. **Notification System** - Full implementation with bell icon, popover, and real-time polling
2. **Request Status Tracker** - Animated status box showing deposit/withdrawal progress
3. **Dashboard Balance Fix** - Connected to real backend API, showing actual wallet balance
4. **Add Funds Button** - Functional deposit dialog integrated
5. **Withdrawal System** - Complete withdrawal flow from user to admin approval
6. **Platform Settings Page** - Master and per-user settings with two-tab interface
7. **Admin Bug Fixes** - Fixed user names, hydration errors, total users display
8. **Form UX Improvements** - Fixed label spacing in deposit/withdrawal dialogs
9. **Search Icon Mode** - Converted search to icon-only display

---

**Last Updated**: February 5, 2026
**Document Version**: 1.3
