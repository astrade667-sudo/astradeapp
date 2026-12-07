# Market Control Room — Design Document

**Date:** 2026-03-31
**Status:** Approved

## Problem

Indian commodity/equity markets (MCX, NFO, NSE, CDS) frequently close for festivals (Holi, Diwali, Eid, etc.) and partial trading days. The current system determines market open/closed purely from hardcoded time checks and weekday logic in `trading_engine.py`. There is no way for admins to override market status, causing the system to show markets as "open" and accept orders on holidays.

## Decisions

- **Toggle, not schedule:** Simple on/off switches, no advance scheduling or holiday calendar
- **Master + per-exchange:** A master kill switch for all markets, plus individual per-exchange toggles
- **Platform settings table:** Store overrides as key-value pairs in the existing `platform_settings` Supabase table (Approach 1 — no new tables)
- **Auto-close intraday on closure:** When admin closes a market, all intraday positions for that exchange are auto-closed at last known price. Carry-forward positions stay open.
- **Own admin page:** `/admin/market-control` with its own sidebar nav item

## Data Model

New keys in `platform_settings` table:

| Key | Type | Default | Purpose |
|-----|------|---------|---------|
| `market_master_override` | `string` | `"open"` | Master kill switch |
| `market_override_mcx` | `string` | `"open"` | MCX override |
| `market_override_nse` | `string` | `"open"` | NSE override |
| `market_override_nfo` | `string` | `"open"` | NFO override |
| `market_override_cds` | `string` | `"open"` | CDS override |
| `market_override_reason` | `string` | `""` | Reason text (e.g., "Holi") |

## Backend

### New Router: `market_control.py`

Three endpoints, all admin-protected via `get_admin_user`:

- `GET /api/admin/market-control/status` — returns master + per-exchange overrides + reason + combined live status
- `PUT /api/admin/market-control/master` — toggle master switch with reason
- `PUT /api/admin/market-control/exchange/{exchange}` — toggle individual exchange

### Trading Engine Changes

**`is_market_open(exchange)` modified check order:**
1. Fetch cached overrides (in-memory, refreshed every 30s)
2. If `market_master_override == "closed"` → return closed + reason
3. If `market_override_{exchange} == "closed"` → return closed + admin message
4. Existing time/weekday checks (unchanged)

**On closure trigger:**
- API endpoint calls `trading_engine.auto_close_intraday_positions(exchange)`
- Closes all intraday positions at last known price
- Carry-forward positions untouched
- WebSocket broadcasts `market_closed` event

**Caching:**
- Override settings cached in-memory on trading engine
- Background task refreshes cache from Supabase every 30 seconds
- Avoids Supabase round-trip on every order placement

## Frontend

### New Page: `/admin/market-control/page.tsx`

- Nav item: "Market Control" with `ToggleLeft` icon, between "Zerodha Token" and "Settings"
- Master switch card at top with reason input field
- Exchange cards grid below (MCX, NFO, NSE, CDS) each showing:
  - Exchange name and normal trading hours
  - Current effective status (green/red dot)
  - Toggle switch (disabled when master is OFF)
  - Override indicator when closed by admin
- Auto-refreshes every 30 seconds
- Toast notifications on toggle actions

### New API Functions in `trading.ts`

- `getMarketControlStatus()` — GET
- `setMarketMasterOverride(status, reason)` — PUT
- `setExchangeOverride(exchange, status)` — PUT

## User-Facing Impact

- **Order placement:** Returns error with reason when market is admin-closed
- **Market status API:** Existing `/market/status` endpoint respects overrides — no frontend changes needed for components already consuming it
- **WebSocket:** Broadcasts `market_override` event on toggle
- **Positions:** Intraday auto-closed with reason "Market closed by admin"

## What We Don't Build

- No holiday calendar or advance scheduling
- No user-facing banner/notification (existing market status handles it)
- No audit log UI
- No new database tables
