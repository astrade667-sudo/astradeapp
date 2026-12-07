# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

ASTrade is a commodities and forex trading simulation platform with two main components:

- **Frontend (astrader-frontend)**: Next.js 15 app with React 19, Supabase authentication, Inngest workflows, real-time WebSocket trading, and Finnhub stock data integration
- **Backend (astrader-backend)**: FastAPI Python API with Supabase authentication, MongoDB for trading data, Zerodha Kite Connect for live MCX/NFO market data, and automated trading engine

## Development Commands

### Frontend (astrader-frontend)

```bash
# Development server with Turbopack
npm run dev

# Run Inngest dev server (required for event-driven workflows)
npx inngest-cli@latest dev

# Build for production
npm run build

# Start production server
npm start

# Lint
npm run lint

# Test database connection
npm run test:db
```

### Backend (astrader-backend)

```bash
# Development server with auto-reload
uvicorn app.main:app --reload

# Production server
uvicorn app.main:app --host 0.0.0.0 --port 8000

# Install dependencies
pip install -r requirements.txt

# Run tests
pytest

# Run specific test file
pytest tests/test_<name>.py
```

## Architecture

### Frontend Architecture

**Next.js App Router Structure:**
- `app/(root)/*` - Main authenticated pages (dashboard, stocks, watchlist, trade, profile, history)
- `app/(auth)/*` - Authentication pages (sign-in, sign-up)
- `app/admin/*` - Admin dashboard (deposits, withdrawals, users, settings)
- `app/orders/` - Orders management page
- `app/positions/` - Positions management page
- `app/api/inngest/route.ts` - Inngest webhook endpoint

**Key Directories:**
- `lib/actions/` - Server actions for data fetching (auth, finnhub, user, watchlist)
- `lib/api/` - Client-side API utilities (trading.ts, user.ts)
- `lib/supabase/` - Supabase client configuration (client.ts, server.ts, middleware.ts)
- `lib/inngest/` - Event-driven workflows (client.ts, functions.ts, prompts.ts)
- `lib/nodemailer/` - Email notification system (index.ts, templates.ts)
- `components/` - React components organized by feature
- `components/ui/` - Shadcn UI components
- `components/trading/` - Trading-specific components (Chart, OrderForm, PositionsTable, etc.)
- `components/forms/` - Form components (InputField, SelectField, CountrySelectField)
- `components/admin/` - Admin panel components
- `types/` - TypeScript type definitions (global.d.ts)
- `hooks/` - Custom React hooks
- `contexts/` - React Context providers

**Key Technologies:**
- **Supabase Auth** (@supabase/ssr, @supabase/supabase-js) for authentication
- **Inngest** for event-driven workflows (welcome emails, daily news summaries)
- **Finnhub API** for stock market data (quotes, company info, news, search)
- **Gemini AI** (via Inngest's step.ai.infer) for AI-powered email content generation
- **Nodemailer** for transactional emails
- **Zustand** for global state management (WebSocket store)
- **Lightweight Charts** for real-time candlestick trading charts
- **Shadcn UI** components with Radix UI primitives
- **TailwindCSS v4** with PostCSS
- **cmdk** for command palette search
- **React Hook Form** for form handling

**Path Aliases:**
- Use `@/*` for imports from project root (e.g., `@/lib/utils`, `@/components/ui`)

**Frontend → Backend Communication:**
- `lib/api/trading.ts` handles all trading API calls to FastAPI backend
- `hooks/useWebSocket.ts` manages real-time WebSocket connection with Zustand
- Uses Supabase session tokens for authentication
- API base URL configured via `NEXT_PUBLIC_API_URL`
- WebSocket URL configured via `NEXT_PUBLIC_WS_URL`

### Backend Architecture

**FastAPI Application:**
- `app/main.py` - Application entry point with lifespan management, CORS, router registration
- `app/routers/` - API route handlers:
  - `auth.py` - Supabase OTP-based authentication
  - `users.py` - User profile and wallet management
  - `deposits.py` - Deposit request management
  - `withdrawals.py` - Withdrawal request management
  - `payments.py` - Payment processing
  - `admin.py` - Admin dashboard, user management, deposit/withdrawal approvals
  - `market.py` - Market data, instruments, candles
  - `orders.py` - Order placement, modification, cancellation
  - `positions.py` - Position tracking, P&L, close/modify
  - `watchlist.py` - User watchlist management
  - `websocket.py` - WebSocket endpoints for real-time updates
  - `notifications.py` - User notification system
  - `settings.py` - Admin platform and user settings
  - `brokerage.py` - Brokerage calculation endpoints
- `app/core/` - Core functionality:
  - `config.py` - Pydantic settings and environment configuration
  - `auth.py` - JWT authentication and authorization
  - `supabase.py` - Supabase client initialization
  - `mongodb.py` - MongoDB async connection (Motor driver)
  - `market_provider.py` - Market data provider abstraction layer
  - `providers/zerodha.py` - Zerodha Kite Connect implementation
  - `providers/simulated.py` - Simulated data provider (fallback)
  - `trading_engine.py` - Core trading engine (orders, positions, P&L)
  - `websocket_server.py` - WebSocket server for broadcasting updates
  - `notifications.py` - Notification helper functions
- `app/models/` - Pydantic models for request/response validation
- `database/migrations/` - SQL migration scripts for Supabase/PostgreSQL

**Authentication Flow:**
- Supabase handles user authentication (email/phone OTP)
- JWT tokens validated on protected endpoints via `get_current_user` dependency
- Admin role-based access control via `get_admin_user` dependency
- Legacy admin auth (username/password) for backwards compatibility

**Market Data Integration:**
- **Zerodha Kite Connect** for real-time MCX/NFO market data
- WebSocket connection (KiteTicker) for live price ticks in JSON format
- REST API for historical candle data (up to 10 years of intraday data)
- Falls back to simulated prices if Zerodha is not configured
- Configuration requires: API key, access token

**Trading System:**
- Simulated trading with **MCX** (GOLD, GOLDM, SILVER, SILVERM, CRUDEOIL, NATURALGAS, COPPER) and **NFO** instruments
- Real-time position tracking with P&L calculation via trading engine
- **High Leverage Trading**: Intraday (0.2% margin = 500x), Carry Forward (1.3% margin = ~77x)
- Order types: MARKET, LIMIT, STOP
- Position types: INTRADAY (auto-squared off before market close), CARRY_FORWARD
- Stop Loss and Take Profit automation
- Order modification and cancellation
- Position conversion (Intraday to Carry Forward)
- Brokerage calculation (flat and percentage-based per exchange)

**Database Strategy:**
- **Supabase/PostgreSQL** for user authentication, profiles, deposits, withdrawals, notifications, platform settings
- **MongoDB** for trading data (positions, orders, watchlist)

**WebSocket Endpoints:**
- `/api/ws` - Public WebSocket for market data streaming
- `/api/ws/trading` - Authenticated WebSocket for position/order updates

### Key Integration Points

**Frontend → Backend:**
- `lib/api/trading.ts` provides typed API client for all trading operations
- Authentication via Supabase session tokens passed in Authorization header
- WebSocket connections for real-time market and trading updates
- Singleton WebSocket pattern shared across all components

**Real-Time Data Flow:**
1. WebSocket connects on component mount (useWebSocket hook)
2. Components subscribe to symbols (Chart, PriceDisplay, Watchlist)
3. Backend streams market data via WebSocket
4. Zustand store (useWebSocketStore) updates with latest ticks
5. Components consume data via useMarketData/usePosition hooks

**Inngest Workflows (Frontend):**
- `sendSignUpEmail` - Welcome email on user registration with AI-generated intro
- `sendDailyNewsSummary` - Daily news digest at noon (cron: 0 12 * * *)
  - Fetches watchlist symbols per user
  - Gets news from Finnhub
  - Summarizes with Gemini AI via step.ai.infer
  - Sends personalized emails

**External APIs:**
- **Finnhub** (frontend) - Stock market data, news, company info, search
- **Zerodha Kite Connect** (backend) - Real-time MCX/NFO market data
- **Gemini AI** (via Inngest) - AI-powered content generation for emails

## Environment Configuration

### Frontend (.env)

Required variables:
```
# Application
NODE_ENV=development
NEXT_PUBLIC_BASE_URL=http://localhost:3000

# Backend API
# Set to the API origin; the frontend adds /api if it is not already present.
NEXT_PUBLIC_API_URL=http://localhost:8000
NEXT_PUBLIC_WS_URL=ws://localhost:8000/api/ws

# Supabase Authentication
NEXT_PUBLIC_SUPABASE_URL=<supabase_project_url>
NEXT_PUBLIC_SUPABASE_ANON_KEY=<supabase_anon_key>

# Finnhub Stock Data API
NEXT_PUBLIC_FINNHUB_API_KEY=<your_finnhub_api_key>
FINNHUB_API_KEY=<your_finnhub_api_key>

# Email (Nodemailer)
NODEMAILER_EMAIL=<your_email>
NODEMAILER_PASSWORD=<your_app_password>

# Inngest (optional, uses development mode by default)
INNGEST_EVENT_KEY=<your_inngest_event_key>
INNGEST_SIGNING_KEY=<your_inngest_signing_key>
```

### Backend (.env)

Required variables:
```
# Supabase Authentication
SUPABASE_URL=<supabase_project_url>
SUPABASE_ANON_KEY=<anon_key>
SUPABASE_SERVICE_ROLE_KEY=<service_role_key>
SUPABASE_JWT_SECRET=<jwt_secret>

# MongoDB Trading Database
MONGO_URL=mongodb://localhost:27017
DB_NAME=astrade

# Zerodha Kite Connect (optional - uses simulated data if not configured)
ZERODHA_API_KEY=<your_zerodha_api_key>
ZERODHA_ACCESS_TOKEN=<your_zerodha_access_token>

# Market Data Provider Selection
MARKET_DATA_PROVIDER=zerodha  # or "simulated" for testing

# Application Settings
CORS_ORIGINS=http://localhost:3000
ENVIRONMENT=development

# Trading Configuration
DEFAULT_INTRADAY_MARGIN=0.002      # 0.2% (500x leverage)
DEFAULT_CARRYFORWARD_MARGIN=0.013  # 1.3% (~77x leverage)
INTRADAY_CUTOFF_MINUTES=5
MAX_ORDER_VALUE=10000000.0

# Legacy Admin Auth (backwards compatibility)
ADMIN_USERNAME=<set-a-unique-admin-username>
ADMIN_PASSWORD=<set-a-unique-strong-password>
JWT_SECRET_KEY=<generate-a-unique-random-secret>
```

## Important Implementation Notes

### TypeScript Configuration
- Build errors and ESLint warnings are ignored in next.config.ts (`ignoreBuildErrors: true`, `ignoreDuringBuilds: true`)
- This is temporary - avoid introducing new type errors

### Supabase Authentication
- Frontend uses `@supabase/ssr` for server-side rendering support
- Client instances: `lib/supabase/client.ts` (browser), `lib/supabase/server.ts` (server components)
- Middleware in `lib/supabase/middleware.ts` handles session refresh and route protection
- Auth actions in `lib/actions/auth.actions.ts`

### WebSocket Implementation
- Singleton pattern prevents multiple connections across components
- Automatic reconnection with max 10 attempts and exponential backoff
- Heartbeat monitoring every 30 seconds
- Zustand store for global state (useWebSocketStore)
- Subscriptions queued during reconnect to prevent race conditions
- Hooks: useWebSocket (main), useMarketData (symbol-specific), usePosition (position updates)

### Inngest Event-Driven Workflows
- Functions defined in `lib/inngest/functions.ts`
- Events trigger automated processes (welcome emails, news summaries)
- Uses Gemini AI via `step.ai.infer` for content generation
- Always run `npx inngest-cli@latest dev` alongside Next.js dev server
- Webhook endpoint at `/api/inngest/route.ts`

### Zerodha Market Data (Backend)
- Real-time WebSocket connection via KiteTicker for live price ticks
- Clean JSON tick format (no binary parsing required)
- Automatically subscribes to MCX/NFO instruments on startup
- Falls back to simulated data if not configured
- Historical data up to 10 years (major advantage for backtesting)
- Trading engine consumes market data for P&L calculation

### Trading Engine
- Runs as background task in FastAPI lifespan
- Continuously monitors positions and calculates P&L
- Executes stop loss and take profit orders automatically
- Auto-squares off intraday positions before market close (5 minutes before 11:30 PM IST)
- Broadcasts updates via WebSocket to connected clients
- Supports per-user custom brokerage and margin settings

### MCX Trading Hours
- Market Open: 9:00 AM IST
- Market Close: 11:30 PM IST
- Intraday Cutoff: 11:25 PM IST (auto-square-off)

### API Endpoints Reference
- Comprehensive API documentation in `astrader-backend/API_DOCS.md`
- **Auth**: `/api/auth/*` - signup, send-otp, verify-otp, resend-otp
- **Users**: `/api/users/*` - profile, wallet-balance, transactions, tc-status, accept-tc
- **Deposits**: `/api/deposits/*` - request, my-requests, status tracking
- **Withdrawals**: `/api/withdrawals/*` - request, my-requests
- **Payments**: `/api/payments/*` - payment processing
- **Admin**: `/api/admin/*` - stats, deposits, withdrawals, users, balance adjustments
- **Market**: `/api/market/*` - exchanges, instruments, prices, candles, top-movers
- **Orders**: `/api/orders/*` - place, modify, cancel, list
- **Positions**: `/api/positions/*` - list, summary, get, close, close-all, update SL/TP
- **Watchlist**: `/api/watchlist/*` - add, remove, list
- **Settings**: `/api/admin/settings/*` - platform settings, user-specific settings
- **Notifications**: `/api/notifications/*` - list, mark-read, delete
- **WebSocket**: `/api/ws` (public market data), `/api/ws/trading` (authenticated)

### Testing
- Backend: pytest configuration in `pytest.ini`
- Test files follow pattern `test_*.py` in `tests/` directory
- Frontend: test database connection with `npm run test:db`

### Code Style
- Frontend follows Next.js 15 App Router conventions
- Backend follows FastAPI best practices with Pydantic validation
- Use async/await patterns consistently
- Server actions must have 'use server' directive
- All API responses follow consistent format with success/error fields

### Components Reference

**Main Components:**
- `Header.tsx` - Main navigation header with search, notifications, balance, user menu
- `NavItems.tsx` - Navigation links
- `MobileBottomNav.tsx` - Mobile bottom navigation
- `SearchCommand.tsx` - Command palette for stock search (cmdk)
- `UserDropdown.tsx` - User account menu
- `LiveBalance.tsx` - Real-time wallet balance display
- `NotificationBell.tsx` - Notifications with unread badge
- `RequestStatusBox.tsx` - Deposit/withdrawal status tracker
- `DepositDialog.tsx` - Deposit request modal
- `WithdrawDialog.tsx` - Withdrawal request modal
- `TCGuard.tsx` - Terms & Conditions acceptance guard
- `TermsDialog.tsx` - T&C and Privacy Policy display
- `WatchlistButton.tsx` - Add/remove from watchlist toggle

**Trading Components:**
- `Chart.tsx` - Real-time candlestick chart with SMA indicators
- `PriceDisplay.tsx` - Live price ticker with bid/ask
- `OrderForm.tsx` - Order placement with margin/brokerage calculation
- `PositionsTable.tsx` - Open positions with P&L and SL/TP editing
- `OrderHistory.tsx` - Order list with status filtering
- `InstrumentCard.tsx` - Grid view instrument card
- `InstrumentListItem.tsx` - List view instrument item
- `InstrumentSection.tsx` - Collapsible exchange section
- `ViewToggle.tsx` - Grid/list view toggle

**Custom Hooks:**
- `useWebSocket` - WebSocket connection management
- `useWebSocketStore` - Zustand store for WebSocket state
- `useMarketData(symbol)` - Get market tick for specific symbol
- `usePosition(symbol)` - Get position update for specific symbol
- `useDebounce` - Debounce utility for inputs
- `useTradingViewWidget` - TradingView widget loader
