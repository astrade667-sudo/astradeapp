# Market Control Room Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Add admin market control room that lets admins override market open/closed status per-exchange (for holidays/festivals), with auto-close of intraday positions on closure.

**Architecture:** Store override state as key-value pairs in existing `platform_settings` Supabase table. Trading engine caches overrides in-memory (30s refresh) and checks them before time-based logic in `is_market_open()`. New admin router for 3 endpoints. New Next.js admin page with master + per-exchange toggles.

**Tech Stack:** FastAPI (backend router), Supabase/PostgreSQL (platform_settings table), Next.js 15 + React 19 (frontend page), Shadcn UI components, Sonner toasts, Lucide icons.

**Design Doc:** `docs/plans/2026-03-31-market-control-room-design.md`

---

## Task 1: Seed market override settings in Supabase

**Files:**
- Create: `astrader-backend/database/migrations/009_add_market_overrides.sql`

**Step 1: Write the migration SQL**

```sql
-- Migration: Add market override settings to platform_settings
-- These allow admins to close markets for holidays/festivals

INSERT INTO platform_settings (setting_key, setting_value, data_type, description)
VALUES
    ('market_master_override', 'open', 'string', 'Master market override: open or closed'),
    ('market_override_mcx', 'open', 'string', 'MCX market override: open or closed'),
    ('market_override_nse', 'open', 'string', 'NSE market override: open or closed'),
    ('market_override_nfo', 'open', 'string', 'NFO market override: open or closed'),
    ('market_override_cds', 'open', 'string', 'CDS market override: open or closed'),
    ('market_override_reason', '', 'string', 'Reason for market closure (e.g., Holi)')
ON CONFLICT (setting_key) DO NOTHING;
```

**Step 2: Run migration against Supabase**

Run the SQL via Supabase dashboard SQL editor or `psql`. Verify with:
```sql
SELECT * FROM platform_settings WHERE setting_key LIKE 'market_%';
```
Expected: 6 rows with default values.

**Step 3: Commit**

```bash
git add astrader-backend/database/migrations/009_add_market_overrides.sql
git commit -m "feat: add market override settings migration"
```

---

## Task 2: Add market override caching to trading engine

**Files:**
- Modify: `astrader-backend/app/core/trading_engine.py`

**Step 1: Add override cache and refresh method to TradingEngine class**

After the existing `__init__` method (around line 345), add these instance variables inside `__init__`:

```python
# Market override cache (refreshed every 30s from Supabase)
self._market_overrides: Dict[str, str] = {}
self._override_cache_task: Optional[asyncio.Task] = None
```

Add these two new methods to the `TradingEngine` class, right before the `is_market_open` method (before line 642):

```python
async def _refresh_market_overrides(self):
    """Background task to refresh market override cache from Supabase every 30 seconds."""
    while True:
        try:
            result = supabase.table("platform_settings").select(
                "setting_key, setting_value"
            ).like("setting_key", "market_%").execute()

            if result.data:
                self._market_overrides = {
                    row["setting_key"]: row["setting_value"]
                    for row in result.data
                }
        except Exception as e:
            logger.error(f"Failed to refresh market overrides: {e}")

        await asyncio.sleep(30)

def get_market_overrides(self) -> Dict[str, str]:
    """Return the current cached market overrides."""
    return self._market_overrides.copy()
```

**Step 2: Start the cache refresh task in `start()` method**

In the `start()` method (line 348), add after the liquidation monitor task (after line 373):

```python
# Start market override cache refresh
self._override_cache_task = asyncio.create_task(self._refresh_market_overrides())
```

**Step 3: Cancel the task in `stop()` method**

In the `stop()` method (around line 559), add cancellation for the new task alongside the existing task cancellations:

```python
if self._override_cache_task:
    self._override_cache_task.cancel()
```

**Step 4: Modify `is_market_open` to check overrides first**

Replace the `is_market_open` method (lines 642-683) with:

```python
def is_market_open(self, exchange: str) -> dict:
    """
    Check if the market is currently open for a given exchange.

    Check order:
    1. Master override (admin closed all markets)
    2. Per-exchange override (admin closed specific exchange)
    3. Weekend check
    4. Time-based check (normal trading hours)

    Returns:
        dict with keys: is_open (bool), reason (str), hours (dict), admin_closed (bool)
    """
    ist = timezone(timedelta(hours=5, minutes=30))
    now = datetime.now(ist)
    current_time = now.time()
    weekday = now.weekday()

    hours = EXCHANGE_TRADING_HOURS.get(exchange.upper())
    hours_info = None
    if hours:
        hours_info = {
            "open": hours["open"].strftime("%H:%M"),
            "close": hours["close"].strftime("%H:%M"),
        }

    # 1. Check master override
    master = self._market_overrides.get("market_master_override", "open")
    if master == "closed":
        reason = self._market_overrides.get("market_override_reason", "")
        reason_text = f" ({reason})" if reason else ""
        return {
            "is_open": False,
            "reason": f"All markets are currently closed by admin{reason_text}.",
            "hours": hours_info,
            "admin_closed": True,
        }

    # 2. Check per-exchange override
    exchange_key = f"market_override_{exchange.lower()}"
    if self._market_overrides.get(exchange_key) == "closed":
        return {
            "is_open": False,
            "reason": f"{exchange} market is currently closed by admin.",
            "hours": hours_info,
            "admin_closed": True,
        }

    if not hours:
        return {"is_open": True, "reason": "", "hours": None, "admin_closed": False}

    open_time = hours["open"]
    close_time = hours["close"]

    # 3. Weekend check
    if weekday >= 5:
        return {
            "is_open": False,
            "reason": f"{exchange} market is closed on weekends. Trading resumes Monday at {open_time.strftime('%I:%M %p')} IST.",
            "hours": hours_info,
            "admin_closed": False,
        }

    # 4. Time-based checks
    if current_time < open_time:
        return {
            "is_open": False,
            "reason": f"{exchange} market is not yet open. Trading starts at {open_time.strftime('%I:%M %p')} IST.",
            "hours": hours_info,
            "admin_closed": False,
        }

    if current_time > close_time:
        return {
            "is_open": False,
            "reason": f"{exchange} market has closed for the day. Trading hours: {open_time.strftime('%I:%M %p')} - {close_time.strftime('%I:%M %p')} IST.",
            "hours": hours_info,
            "admin_closed": False,
        }

    return {"is_open": True, "reason": "", "hours": hours_info, "admin_closed": False}
```

**Step 5: Add `auto_close_intraday_positions` method**

Add this method to `TradingEngine`, after `is_market_open`:

```python
async def auto_close_intraday_positions(self, exchange: str) -> int:
    """
    Auto-close all intraday positions for a given exchange.
    Called when admin marks an exchange as closed.

    Returns:
        Number of positions closed.
    """
    closed_count = 0
    market_data_manager = get_market_data_manager()
    connection_manager = get_connection_manager()

    for user_id, positions in list(self._positions.items()):
        for position in list(positions.values()):
            if position.position_type != PositionType.INTRADAY:
                continue
            if position.exchange.upper() != exchange.upper():
                continue

            # Get last known price
            symbol_key = f"{position.exchange}:{position.symbol}"
            current_price = market_data_manager.get_latest_price(symbol_key)
            if current_price is None:
                current_price = float(position.current_price or position.entry_price)

            try:
                await self._close_position(
                    position.id, user_id, Decimal(str(current_price))
                )
                closed_count += 1
                logger.info(
                    f"Admin market close: auto-closed intraday {position.id} "
                    f"({position.exchange}:{position.symbol}) for user {user_id}"
                )
            except Exception as e:
                logger.error(f"Failed to auto-close position {position.id}: {e}")

    if closed_count > 0:
        # Broadcast market closure event
        await connection_manager.broadcast_all({
            "type": "market_override",
            "exchange": exchange.upper(),
            "status": "closed",
            "message": f"{exchange} market closed by admin. {closed_count} intraday position(s) auto-closed.",
        })

    return closed_count
```

**Step 6: Verify backend starts correctly**

Run: `cd astrader-backend && uvicorn app.main:app --reload`
Expected: Server starts without import errors. Log shows "Trading engine started".

**Step 7: Commit**

```bash
git add astrader-backend/app/core/trading_engine.py
git commit -m "feat: add market override cache and admin close logic to trading engine"
```

---

## Task 3: Create market control admin router

**Files:**
- Create: `astrader-backend/app/routers/market_control.py`
- Modify: `astrader-backend/app/main.py` (register router)

**Step 1: Create the router file**

Create `astrader-backend/app/routers/market_control.py`:

```python
"""
Market Control endpoints for admin market override management.

Allows admins to close/open markets for holidays, festivals, or emergencies.
"""

import logging
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel

from app.core.auth import get_admin_user
from app.core.supabase import supabase
from app.core.trading_engine import get_trading_engine, EXCHANGE_TRADING_HOURS

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/market-control", tags=["Market Control"])


# =============================================================================
# Request Models
# =============================================================================

class MasterOverrideRequest(BaseModel):
    status: str  # "open" or "closed"
    reason: Optional[str] = ""


class ExchangeOverrideRequest(BaseModel):
    status: str  # "open" or "closed"


# =============================================================================
# Endpoints
# =============================================================================

@router.get("/status")
async def get_market_control_status(admin_user: dict = Depends(get_admin_user)):
    """
    Get current market override status for all exchanges.

    Returns master override, per-exchange overrides, reason,
    and combined live status (override + time-based).
    """
    trading_engine = get_trading_engine()
    overrides = trading_engine.get_market_overrides()

    exchanges = {}
    for exchange_name in EXCHANGE_TRADING_HOURS:
        live_status = trading_engine.is_market_open(exchange_name)
        override_key = f"market_override_{exchange_name.lower()}"
        exchanges[exchange_name] = {
            "override": overrides.get(override_key, "open"),
            "is_open": live_status["is_open"],
            "reason": live_status["reason"],
            "hours": live_status["hours"],
            "admin_closed": live_status.get("admin_closed", False),
        }

    return {
        "master": overrides.get("market_master_override", "open"),
        "reason": overrides.get("market_override_reason", ""),
        "exchanges": exchanges,
    }


@router.put("/master")
async def set_master_override(
    body: MasterOverrideRequest,
    admin_user: dict = Depends(get_admin_user),
):
    """
    Toggle the master market override (all markets on/off).

    When set to "closed", auto-closes all intraday positions across all exchanges.
    """
    if body.status not in ("open", "closed"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Status must be 'open' or 'closed'",
        )

    # Update master override
    supabase.table("platform_settings").upsert({
        "setting_key": "market_master_override",
        "setting_value": body.status,
        "data_type": "string",
        "description": "Master market override: open or closed",
    }).execute()

    # Update reason
    supabase.table("platform_settings").upsert({
        "setting_key": "market_override_reason",
        "setting_value": body.reason or "",
        "data_type": "string",
        "description": "Reason for market closure",
    }).execute()

    # Force-refresh the trading engine cache immediately
    trading_engine = get_trading_engine()
    trading_engine._market_overrides["market_master_override"] = body.status
    trading_engine._market_overrides["market_override_reason"] = body.reason or ""

    total_closed = 0
    if body.status == "closed":
        # Auto-close intraday positions for ALL exchanges
        for exchange_name in EXCHANGE_TRADING_HOURS:
            closed = await trading_engine.auto_close_intraday_positions(exchange_name)
            total_closed += closed

    logger.info(
        f"Admin {admin_user.get('email', 'unknown')} set master override to "
        f"'{body.status}' (reason: {body.reason}). "
        f"Auto-closed {total_closed} intraday positions."
    )

    return {
        "success": True,
        "status": body.status,
        "reason": body.reason,
        "positions_closed": total_closed,
    }


@router.put("/exchange/{exchange}")
async def set_exchange_override(
    exchange: str,
    body: ExchangeOverrideRequest,
    admin_user: dict = Depends(get_admin_user),
):
    """
    Toggle override for a specific exchange.

    When set to "closed", auto-closes all intraday positions for that exchange.
    """
    exchange = exchange.upper()

    if exchange not in EXCHANGE_TRADING_HOURS:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Unknown exchange: {exchange}. Valid: {list(EXCHANGE_TRADING_HOURS.keys())}",
        )

    if body.status not in ("open", "closed"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Status must be 'open' or 'closed'",
        )

    setting_key = f"market_override_{exchange.lower()}"

    supabase.table("platform_settings").upsert({
        "setting_key": setting_key,
        "setting_value": body.status,
        "data_type": "string",
        "description": f"{exchange} market override: open or closed",
    }).execute()

    # Force-refresh the trading engine cache immediately
    trading_engine = get_trading_engine()
    trading_engine._market_overrides[setting_key] = body.status

    closed_count = 0
    if body.status == "closed":
        closed_count = await trading_engine.auto_close_intraday_positions(exchange)

    logger.info(
        f"Admin {admin_user.get('email', 'unknown')} set {exchange} override to "
        f"'{body.status}'. Auto-closed {closed_count} intraday positions."
    )

    return {
        "success": True,
        "exchange": exchange,
        "status": body.status,
        "positions_closed": closed_count,
    }
```

**Step 2: Register the router in `app/main.py`**

In `astrader-backend/app/main.py`, add the import (after line 41, near the other router imports):

```python
from app.routers.market_control import router as market_control_router
```

Add the router registration (after line 358, near `settings_router`):

```python
app.include_router(market_control_router, prefix="/api/admin")
```

**Step 3: Verify the server starts and endpoints appear**

Run: `cd astrader-backend && uvicorn app.main:app --reload`
Then visit: `http://localhost:8000/docs`
Expected: Three new endpoints under "Market Control" tag:
- `GET /api/admin/market-control/status`
- `PUT /api/admin/market-control/master`
- `PUT /api/admin/market-control/exchange/{exchange}`

**Step 4: Commit**

```bash
git add astrader-backend/app/routers/market_control.py astrader-backend/app/main.py
git commit -m "feat: add market control admin API endpoints"
```

---

## Task 4: Update `/market/status` endpoint to include admin override info

**Files:**
- Modify: `astrader-backend/app/routers/market.py` (lines 608-647)

**Step 1: Update the market status response**

The existing `/market/status` endpoint already calls `trading_engine.is_market_open()` per exchange (line 630), and our modified `is_market_open` now checks overrides. The response already includes `isOpen` and `reason` — so it will automatically work.

Add one field to each exchange entry to surface the admin override to the frontend. In `market.py` around line 631, update the exchange dict to include `adminClosed`:

```python
exchanges[exchange_name] = {
    "isOpen": status["is_open"],
    "reason": status["reason"],
    "hours": status["hours"],
    "adminClosed": status.get("admin_closed", False),
}
```

**Step 2: Verify**

Run: `curl http://localhost:8000/api/market/status | python -m json.tool`
Expected: Each exchange now has `"adminClosed": false` field.

**Step 3: Commit**

```bash
git add astrader-backend/app/routers/market.py
git commit -m "feat: surface admin_closed flag in market status endpoint"
```

---

## Task 5: Add frontend API functions for market control

**Files:**
- Modify: `astrader-frontend/lib/api/trading.ts`

**Step 1: Add types and API functions**

At the end of `astrader-frontend/lib/api/trading.ts` (before the final closing, after the last export), add:

```typescript
// ==================== MARKET CONTROL APIs ====================

export interface MarketControlExchange {
  override: string
  is_open: boolean
  reason: string
  hours: { open: string; close: string } | null
  admin_closed: boolean
}

export interface MarketControlStatus {
  master: string
  reason: string
  exchanges: Record<string, MarketControlExchange>
}

export async function getMarketControlStatus(): Promise<ApiResponse<MarketControlStatus>> {
  return apiRequest('/admin/market-control/status')
}

export async function setMarketMasterOverride(
  status: string,
  reason: string
): Promise<ApiResponse<{ success: boolean; status: string; reason: string; positions_closed: number }>> {
  return apiRequest('/admin/market-control/master', {
    method: 'PUT',
    body: JSON.stringify({ status, reason }),
  })
}

export async function setExchangeOverride(
  exchange: string,
  status: string
): Promise<ApiResponse<{ success: boolean; exchange: string; status: string; positions_closed: number }>> {
  return apiRequest(`/admin/market-control/exchange/${exchange}`, {
    method: 'PUT',
    body: JSON.stringify({ status }),
  })
}
```

**Step 2: Commit**

```bash
git add astrader-frontend/lib/api/trading.ts
git commit -m "feat: add market control API functions to frontend"
```

---

## Task 6: Create admin Market Control page

**Files:**
- Create: `astrader-frontend/app/admin/market-control/page.tsx`

**Step 1: Create the page**

Create `astrader-frontend/app/admin/market-control/page.tsx`:

```tsx
'use client'

import { useState, useEffect, useCallback } from 'react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { toast } from 'sonner'
import { ShieldAlert, Power, Clock, AlertTriangle } from 'lucide-react'
import {
  getMarketControlStatus,
  setMarketMasterOverride,
  setExchangeOverride,
  type MarketControlStatus,
} from '@/lib/api/trading'

const EXCHANGE_LABELS: Record<string, { name: string; description: string }> = {
  MCX: { name: 'MCX', description: 'Multi Commodity Exchange' },
  NSE: { name: 'NSE', description: 'National Stock Exchange' },
  NFO: { name: 'NFO', description: 'NSE Futures & Options' },
  CDS: { name: 'CDS', description: 'Currency Derivatives' },
}

export default function MarketControlPage() {
  const [status, setStatus] = useState<MarketControlStatus | null>(null)
  const [reason, setReason] = useState('')
  const [loading, setLoading] = useState(true)
  const [toggling, setToggling] = useState<string | null>(null)

  const fetchStatus = useCallback(async () => {
    const result = await getMarketControlStatus()
    if (result.success && result.data) {
      setStatus(result.data)
      setReason(result.data.reason || '')
    }
    setLoading(false)
  }, [])

  useEffect(() => {
    fetchStatus()
    const interval = setInterval(fetchStatus, 30000)
    return () => clearInterval(interval)
  }, [fetchStatus])

  const handleMasterToggle = async () => {
    if (!status) return
    const newStatus = status.master === 'open' ? 'closed' : 'open'

    if (newStatus === 'closed' && !reason.trim()) {
      toast.error('Please enter a reason before closing all markets')
      return
    }

    setToggling('master')
    const result = await setMarketMasterOverride(newStatus, reason)
    if (result.success && result.data) {
      toast.success(
        newStatus === 'closed'
          ? `All markets closed. ${result.data.positions_closed} intraday position(s) auto-closed.`
          : 'All markets reopened.'
      )
      await fetchStatus()
    } else {
      toast.error(result.error || 'Failed to update master override')
    }
    setToggling(null)
  }

  const handleExchangeToggle = async (exchange: string) => {
    if (!status) return
    const current = status.exchanges[exchange]
    if (!current) return

    const newStatus = current.override === 'open' ? 'closed' : 'open'

    setToggling(exchange)
    const result = await setExchangeOverride(exchange, newStatus)
    if (result.success && result.data) {
      toast.success(
        newStatus === 'closed'
          ? `${exchange} closed. ${result.data.positions_closed} intraday position(s) auto-closed.`
          : `${exchange} reopened.`
      )
      await fetchStatus()
    } else {
      toast.error(result.error || `Failed to update ${exchange}`)
    }
    setToggling(null)
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-[400px]">
        <div className="w-8 h-8 border-2 border-indigo-500 border-t-transparent rounded-full animate-spin" />
      </div>
    )
  }

  const masterClosed = status?.master === 'closed'

  return (
    <div className="p-6 max-w-4xl mx-auto space-y-6">
      {/* Header */}
      <div>
        <h1 className="text-2xl font-bold text-white flex items-center gap-3">
          <ShieldAlert className="w-7 h-7 text-indigo-400" />
          Market Control Room
        </h1>
        <p className="text-zinc-400 mt-1">
          Override market status for holidays, festivals, or emergencies.
        </p>
      </div>

      {/* Master Switch Card */}
      <Card className="bg-[#18181b] border-[#27272a]">
        <CardHeader>
          <CardTitle className="text-white flex items-center gap-2">
            <Power className="w-5 h-5" />
            Master Switch
          </CardTitle>
          <CardDescription>
            Kill switch for all markets. When OFF, no trading is allowed on any exchange.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex items-center justify-between p-4 rounded-lg bg-[#111113] border border-[#27272a]">
            <div className="flex items-center gap-3">
              <div className={`w-3 h-3 rounded-full ${masterClosed ? 'bg-red-500 animate-pulse' : 'bg-emerald-500'}`} />
              <span className="text-white font-medium">
                All Markets: {masterClosed ? 'CLOSED' : 'OPEN'}
              </span>
            </div>
            <Switch
              checked={!masterClosed}
              onCheckedChange={handleMasterToggle}
              disabled={toggling !== null}
            />
          </div>

          <div className="space-y-2">
            <Label className="text-zinc-400">Reason for closure</Label>
            <Input
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g., Holi, Diwali, Emergency maintenance"
              className="bg-[#111113] border-[#27272a] text-white"
            />
          </div>

          {masterClosed && (
            <div className="flex items-center gap-2 p-3 rounded-lg bg-red-500/10 border border-red-500/20">
              <AlertTriangle className="w-4 h-4 text-red-400 shrink-0" />
              <p className="text-sm text-red-400">
                All markets are closed{reason ? ` — ${reason}` : ''}. No trading is possible.
              </p>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Exchange Cards */}
      <div>
        <h2 className="text-lg font-semibold text-white mb-3">Individual Exchange Controls</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {status && Object.entries(status.exchanges).map(([exchange, data]) => {
            const label = EXCHANGE_LABELS[exchange]
            const isOpen = data.is_open
            const isAdminClosed = data.admin_closed
            const isOverrideClosed = data.override === 'closed'

            return (
              <Card key={exchange} className="bg-[#18181b] border-[#27272a]">
                <CardContent className="p-5 space-y-3">
                  <div className="flex items-center justify-between">
                    <div>
                      <h3 className="text-white font-semibold text-lg">{label?.name || exchange}</h3>
                      <p className="text-zinc-500 text-sm">{label?.description || exchange}</p>
                    </div>
                    <div className={`w-3 h-3 rounded-full ${isOpen ? 'bg-emerald-500' : isAdminClosed ? 'bg-red-500 animate-pulse' : 'bg-zinc-500'}`} />
                  </div>

                  {data.hours && (
                    <div className="flex items-center gap-2 text-sm text-zinc-400">
                      <Clock className="w-3.5 h-3.5" />
                      <span>
                        {data.hours.open} — {data.hours.close} IST
                      </span>
                    </div>
                  )}

                  <div className="flex items-center justify-between pt-2 border-t border-[#27272a]">
                    <span className="text-sm text-zinc-400">
                      {isAdminClosed
                        ? 'Closed by admin'
                        : isOpen
                        ? 'Trading active'
                        : data.reason || 'Closed'}
                    </span>
                    <Switch
                      checked={!isOverrideClosed}
                      onCheckedChange={() => handleExchangeToggle(exchange)}
                      disabled={toggling !== null || masterClosed}
                    />
                  </div>

                  {masterClosed && (
                    <p className="text-xs text-zinc-500">Disabled — master switch is off</p>
                  )}
                </CardContent>
              </Card>
            )
          })}
        </div>
      </div>
    </div>
  )
}
```

**Step 2: Verify the page renders**

Run: `cd astrader-frontend && npm run dev`
Navigate to: `http://localhost:3000/admin/market-control`
Expected: Page renders with master switch and 4 exchange cards. May show connection error if backend isn't running — that's fine for now.

**Step 3: Commit**

```bash
git add astrader-frontend/app/admin/market-control/page.tsx
git commit -m "feat: add market control room admin page"
```

---

## Task 7: Add Market Control to admin navigation

**Files:**
- Modify: `astrader-frontend/components/admin/AdminNavigation.tsx`

**Step 1: Add the ToggleLeft icon import**

In `AdminNavigation.tsx` line 6, add `ToggleLeft` to the lucide-react imports:

```typescript
import {
    LayoutDashboard,
    FileText,
    Users,
    ArrowUpFromLine,
    Settings,
    Menu,
    X,
    Key,
    ToggleLeft
} from "lucide-react";
```

**Step 2: Add the nav item**

In the `navItems` array (line 31-38), add the Market Control item between "Zerodha Token" and "Settings":

```typescript
const navItems = [
    { href: '/admin', label: 'Dashboard', icon: LayoutDashboard },
    { href: '/admin/deposits', label: 'Deposits', icon: FileText, count: counts.pending_deposits },
    { href: '/admin/withdrawals', label: 'Withdrawals', icon: ArrowUpFromLine, count: counts.pending_withdrawals },
    { href: '/admin/users', label: 'Users', icon: Users },
    { href: '/admin/zerodha-token', label: 'Zerodha Token', icon: Key },
    { href: '/admin/market-control', label: 'Market Control', icon: ToggleLeft },
    { href: '/admin/settings', label: 'Settings', icon: Settings },
];
```

**Step 3: Verify navigation**

Navigate to admin panel. Expected: "Market Control" appears in sidebar between "Zerodha Token" and "Settings" with a toggle icon. Clicking it navigates to `/admin/market-control`.

**Step 4: Commit**

```bash
git add astrader-frontend/components/admin/AdminNavigation.tsx
git commit -m "feat: add Market Control to admin sidebar navigation"
```

---

## Task 8: Integration test — full end-to-end flow

**Step 1: Start both servers**

Terminal 1: `cd astrader-backend && uvicorn app.main:app --reload`
Terminal 2: `cd astrader-frontend && npm run dev`

**Step 2: Run the Supabase migration**

Execute `009_add_market_overrides.sql` in Supabase SQL editor.

**Step 3: Test the flow**

1. Login as admin, navigate to `/admin/market-control`
2. Verify all 4 exchanges show with "open" status
3. Toggle MCX off → verify toast shows "MCX closed. X intraday position(s) auto-closed."
4. Open a new browser tab, try to place an MCX order → should get error "MCX market is currently closed by admin."
5. Check `/api/market/status` → MCX should show `"isOpen": false, "adminClosed": true`
6. Toggle MCX back on → verify it returns to normal
7. Test master switch: enter reason "Holi", toggle master off → all exchanges should close
8. Toggle master back on → exchanges return to their individual states

**Step 4: Final commit**

If any fixes were needed during testing, commit them:

```bash
git add -A
git commit -m "fix: integration fixes for market control room"
```
