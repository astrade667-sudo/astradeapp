# Trade Placement Optimization — Full-Stack (Approach B)

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Reduce trade placement latency from ~1.1s to ~400ms by eliminating redundant DB calls, parallelizing independent queries, and adding frontend caching.

**Architecture:** Backend changes focus on the `_execute_order` hot path in `trading_engine.py` — removing 5 redundant Supabase/MongoDB calls and parallelizing 2 independent ones. Frontend changes add a single-instrument API endpoint, instrument cache, and auth token cache to eliminate repeated network calls.

**Tech Stack:** FastAPI/Python (asyncio.gather), Supabase PostgreSQL, MongoDB (Motor), Next.js/React, Zustand

---

## Task 1: Parallelize balance + positions fetch in `place_order`

**Why:** `_get_user_balance()` and `_get_user_used_margin()` are independent Supabase/MongoDB calls executed sequentially (~120ms). Running them in parallel saves ~60ms.

**Files:**
- Modify: `astrader-backend/app/core/trading_engine.py:808-811`

**Step 1: Modify `place_order` to use asyncio.gather**

At lines 808-811, replace:

```python
        # Check user's available balance (points)
        user_balance = await self._get_user_balance(user_id)
        used_margin = await self._get_user_used_margin(user_id)
        available_margin = user_balance - used_margin
```

With:

```python
        # Check user's available balance (points) — fetch in parallel
        user_balance, used_margin = await asyncio.gather(
            self._get_user_balance(user_id),
            self._get_user_used_margin(user_id)
        )
        available_margin = user_balance - used_margin
```

**Step 2: Verify `asyncio` is imported**

Check top of file for `import asyncio`. If missing, add it.

**Step 3: Run backend and test manually**

Run: `cd astrader-backend && uvicorn app.main:app --reload`
Place a test order via the frontend or curl. Verify order succeeds.

**Step 4: Commit**

```bash
git add astrader-backend/app/core/trading_engine.py
git commit -m "perf: parallelize balance + positions fetch in place_order"
```

---

## Task 2: Remove duplicate margin check in `_execute_order`

**Why:** `_execute_order` re-fetches balance and positions (lines 873-880) even though `place_order` already verified margin 20 lines earlier. For market orders, these are called back-to-back with no state change in between. This wastes ~120ms. The margin check in `_execute_order` is only needed for **limit/stop orders** that execute later, but we handle that separately below.

**Files:**
- Modify: `astrader-backend/app/core/trading_engine.py:859-880`

**Step 1: Add `skip_margin_check` parameter to `_execute_order`**

Change the method signature at line 859:

```python
    async def _execute_order(self, order: Order, execution_price: Decimal, skip_margin_check: bool = False) -> Order:
```

**Step 2: Guard the margin check with the flag**

Wrap lines 867-880 so they only run when `skip_margin_check=False`:

```python
        # Calculate margin
        margin_rate = MARGIN_REQUIREMENTS[order.position_type]
        position_value = execution_price * order.quantity * instrument.multiplier
        margin_required = position_value * margin_rate

        if not skip_margin_check:
            # Check margin (needed for deferred limit/stop orders)
            user_balance = await self._get_user_balance(order.user_id)
            used_margin = await self._get_user_used_margin(order.user_id)
            available_margin = user_balance - used_margin

            if available_margin < margin_required:
                order.status = OrderStatus.REJECTED
                order.rejection_reason = "Insufficient margin at execution"
                return order
```

**Step 3: Pass `skip_margin_check=True` from `place_order` for market orders**

At line 838, change:

```python
            order = await self._execute_order(order, current_price)
```

To:

```python
            order = await self._execute_order(order, current_price, skip_margin_check=True)
```

Leave all other callers (limit/stop order execution in the monitoring loop) unchanged — they will still do the margin check since `skip_margin_check` defaults to `False`.

**Step 4: Test manually**

Place a market order. Verify it executes. Place a limit order and verify the margin check still runs when it triggers.

**Step 5: Commit**

```bash
git add astrader-backend/app/core/trading_engine.py
git commit -m "perf: skip redundant margin check for market orders in _execute_order"
```

---

## Task 3: Eliminate redundant brokerage rate fetch for logging

**Why:** Lines 932-946 fetch `custom_brokerage_rate` and `master_brokerage_rate` from Supabase just for logging/record-keeping — but `_calculate_brokerage()` already fetched this data via its cached methods. This wastes ~100-200ms.

**Files:**
- Modify: `astrader-backend/app/core/trading_engine.py:631-671` (return rate from `_calculate_brokerage`)
- Modify: `astrader-backend/app/core/trading_engine.py:924-950` (use returned rate)

**Step 1: Change `_calculate_brokerage` to return both amount and rate**

Replace the method at lines 631-671:

```python
    async def _calculate_brokerage(
        self,
        order_value: Decimal,
        user_id: str,
        exchange: str = "",
        instrument_type: str = ""
    ) -> tuple[Decimal, Decimal]:
        """
        Calculate brokerage for an order.

        Returns:
            Tuple of (brokerage_amount, brokerage_rate)
        """
        try:
            # Try to get custom user brokerage rate first (cached)
            user_rate = await self._get_cached_user_brokerage(user_id)

            if user_rate is not None:
                brokerage = user_rate
                logger.debug(f"Using cached custom brokerage for user {user_id}: {brokerage}")
            else:
                # Use flat brokerage from settings (cached)
                brokerage = await self._get_cached_platform_brokerage()
                logger.debug(f"Flat brokerage for {exchange}: {brokerage}")

            return brokerage.quantize(Decimal("0.01"), rounding=ROUND_DOWN), brokerage

        except Exception as e:
            logger.error(f"Error calculating brokerage: {e}")
            fallback = Decimal("50.0")
            return fallback, fallback
```

**Step 2: Update all callers of `_calculate_brokerage`**

In `_execute_order` at lines 924-950, replace:

```python
        brokerage = await self._calculate_brokerage(
            order_value,
            order.user_id,
            exchange=order.exchange,
            instrument_type=""
        )

        # Get the brokerage rate used (for record keeping)
        try:
            user_response = supabase.table("user_profiles").select(
                "custom_brokerage_rate"
            ).eq("id", order.user_id).single().execute()

            if user_response.data and user_response.data.get("custom_brokerage_rate"):
                brokerage_rate = Decimal(str(user_response.data["custom_brokerage_rate"]))
            else:
                setting_response = supabase.table("platform_settings").select(
                    "setting_value"
                ).eq("setting_key", "master_brokerage_rate").single().execute()
                brokerage_rate = Decimal(setting_response.data["setting_value"]) if setting_response.data else Decimal("0.0003")
        except Exception as e:
            logger.error(f"Error getting brokerage rate for logging: {e}")
            brokerage_rate = Decimal("0.0003")
```

With:

```python
        brokerage, brokerage_rate = await self._calculate_brokerage(
            order_value,
            order.user_id,
            exchange=order.exchange,
            instrument_type=""
        )
```

**Step 3: Search for other callers of `_calculate_brokerage` and update them**

Run: `grep -n "_calculate_brokerage" astrader-backend/app/core/trading_engine.py`

Update any other caller to unpack the tuple. If a caller only needs the amount, use:
```python
brokerage, _ = await self._calculate_brokerage(...)
```

**Step 4: Test manually**

Place an order. Check the server logs for brokerage amount and rate. Verify order record has correct `brokerage_amount` and `brokerage_rate`.

**Step 5: Commit**

```bash
git add astrader-backend/app/core/trading_engine.py
git commit -m "perf: return brokerage rate from _calculate_brokerage, remove redundant DB fetch"
```

---

## Task 4: Eliminate redundant balance fetch in brokerage deduction

**Why:** Lines 954-956 fetch `wallet_balance` again even though it was already fetched at line 809. This wastes ~100ms.

**Files:**
- Modify: `astrader-backend/app/core/trading_engine.py:838` (pass balance to `_execute_order`)
- Modify: `astrader-backend/app/core/trading_engine.py:859` (accept balance parameter)
- Modify: `astrader-backend/app/core/trading_engine.py:952-963` (use passed balance)

**Step 1: Add `user_balance` parameter to `_execute_order`**

Update the signature (building on Task 2):

```python
    async def _execute_order(self, order: Order, execution_price: Decimal, skip_margin_check: bool = False, user_balance: Optional[Decimal] = None) -> Order:
```

**Step 2: Pass balance from `place_order` for market orders**

At the call site (line 838), change to:

```python
            order = await self._execute_order(order, current_price, skip_margin_check=True, user_balance=user_balance)
```

Note: `user_balance` is already in scope from line 809.

**Step 3: Use passed balance in brokerage deduction**

Replace lines 952-963:

```python
        # Deduct brokerage from user's wallet balance
        try:
            current_balance_response = supabase.table("user_profiles").select(
                "wallet_balance"
            ).eq("id", order.user_id).single().execute()

            current_balance = Decimal(str(current_balance_response.data.get("wallet_balance", 0)))
            new_balance = current_balance - brokerage

            supabase.table("user_profiles").update({
                "wallet_balance": float(new_balance)
            }).eq("id", order.user_id).execute()
```

With:

```python
        # Deduct brokerage from user's wallet balance
        try:
            if user_balance is not None:
                current_balance = user_balance
            else:
                current_balance_response = supabase.table("user_profiles").select(
                    "wallet_balance"
                ).eq("id", order.user_id).single().execute()
                current_balance = Decimal(str(current_balance_response.data.get("wallet_balance", 0)))

            new_balance = current_balance - brokerage

            supabase.table("user_profiles").update({
                "wallet_balance": float(new_balance)
            }).eq("id", order.user_id).execute()
```

The fallback path (`else`) keeps limit/stop order execution working correctly.

**Step 4: Test manually**

Place a market order. Verify balance is deducted correctly and wallet transaction is recorded.

**Step 5: Commit**

```bash
git add astrader-backend/app/core/trading_engine.py
git commit -m "perf: pass user_balance to _execute_order, eliminate redundant balance fetch"
```

---

## Task 5: Reuse positions list to avoid duplicate `get_user_positions` call

**Why:** `_get_user_position_for_symbol()` (line 883) calls `get_user_positions()` again, even though we just called it via `_get_user_used_margin()` (line 810). On cache miss this costs ~100ms.

**Files:**
- Modify: `astrader-backend/app/core/trading_engine.py:1932-1946` (add optional positions parameter)
- Modify: `astrader-backend/app/core/trading_engine.py:859` (accept and pass positions)

**Step 1: Add `positions` parameter to `_get_user_position_for_symbol`**

```python
    async def _get_user_position_for_symbol(
        self,
        user_id: str,
        symbol: str,
        positions: Optional[List[Position]] = None
    ) -> Optional[Position]:
        """Get user's position for a specific symbol."""
        parts = symbol.split(":")
        exchange = parts[0]
        symbol_name = parts[1]

        if positions is None:
            positions = await self.get_user_positions(user_id)
        for position in positions:
            if position.exchange == exchange and position.symbol == symbol_name:
                return position
        return None
```

**Step 2: In `_execute_order`, use cached positions when margin check is skipped**

After `_execute_order`'s margin check block, the existing position lookup at line 883 becomes:

```python
        # Check for existing position in the same symbol
        # Reuse positions from margin check if available, otherwise fetch
        cached_positions = None
        if not skip_margin_check:
            # We already fetched positions above for margin check — no change needed
            pass
        existing_position = await self._get_user_position_for_symbol(
            order.user_id,
            f"{order.exchange}:{order.symbol}",
            positions=cached_positions
        )
```

Actually, simpler approach — since `get_user_positions` caches in `self._positions[user_id]` (line 1316), the second call is already a cache hit if the first call happened. The real cost is only on first-time cache miss. The positions dict is populated after the first `_get_user_used_margin` call. So this is already fast after Task 1.

**Verify:** The caching at line 1296 (`if user_id in self._positions`) ensures subsequent calls are O(1). No code change needed here — the in-memory cache handles it. Skip this task if positions are already cached from the parallel fetch in Task 1.

**Step 3: Commit (if changes made)**

```bash
git add astrader-backend/app/core/trading_engine.py
git commit -m "perf: add positions passthrough to _get_user_position_for_symbol"
```

---

## Task 6: Parallelize wallet update + transaction insert

**Why:** After calculating brokerage, lines 961-975 do 2 sequential Supabase calls: UPDATE wallet_balance, then INSERT wallet_transactions. These are independent and can run in parallel, saving ~50-100ms.

**Files:**
- Modify: `astrader-backend/app/core/trading_engine.py:961-975`

**Step 1: Wrap the two calls in asyncio.gather**

Replace lines 961-975 (after `new_balance` is calculated):

```python
            supabase.table("user_profiles").update({
                "wallet_balance": float(new_balance)
            }).eq("id", order.user_id).execute()

            logger.info(f"Brokerage deducted: {brokerage} from user {order.user_id}, new balance: {new_balance}")

            # Record brokerage as a wallet transaction
            supabase.table("wallet_transactions").insert({
                "user_id": order.user_id,
                "transaction_type": "debit",
                "amount": float(brokerage),
                "description": f"Brokerage for order {order.id} ({order.symbol})",
                "reference_id": order.id,
                "balance_after": float(new_balance)
            }).execute()
```

With:

```python
            # Run wallet update and transaction record in parallel
            def _update_balance():
                supabase.table("user_profiles").update({
                    "wallet_balance": float(new_balance)
                }).eq("id", order.user_id).execute()

            def _insert_transaction():
                supabase.table("wallet_transactions").insert({
                    "user_id": order.user_id,
                    "transaction_type": "debit",
                    "amount": float(brokerage),
                    "description": f"Brokerage for order {order.id} ({order.symbol})",
                    "reference_id": order.id,
                    "balance_after": float(new_balance)
                }).execute()

            loop = asyncio.get_event_loop()
            await asyncio.gather(
                loop.run_in_executor(None, _update_balance),
                loop.run_in_executor(None, _insert_transaction)
            )

            logger.info(f"Brokerage deducted: {brokerage} from user {order.user_id}, new balance: {new_balance}")
```

Note: Supabase Python client calls are synchronous, so we use `run_in_executor` to parallelize them without blocking the event loop.

**Step 2: Test manually**

Place an order. Verify wallet_balance is updated and wallet_transactions has the new record.

**Step 3: Commit**

```bash
git add astrader-backend/app/core/trading_engine.py
git commit -m "perf: parallelize wallet update and transaction insert"
```

---

## Task 7: Reduce auth over-fetching

**Why:** `get_current_user` fetches `SELECT *` from user_profiles (line 82-84) when downstream code only needs `id`, `status`, `role`. The full row may include large fields.

**Files:**
- Modify: `astrader-backend/app/core/auth.py:82-84`

**Step 1: Replace `SELECT *` with specific fields**

Change:

```python
    response = supabase.table("user_profiles").select("*").eq(
        "id", token_payload.sub
    ).single().execute()
```

To:

```python
    response = supabase.table("user_profiles").select(
        "id, email, full_name, phone_number, status, role, wallet_balance, kyc_verified, custom_brokerage_rate"
    ).eq(
        "id", token_payload.sub
    ).single().execute()
```

Note: We include `wallet_balance` and `custom_brokerage_rate` because some endpoints access these from `current_user`. We include identity fields (`email`, `full_name`, `phone_number`) because admin endpoints reference them. Check with `grep -rn "current_user\[" astrader-backend/app/routers/` to confirm which fields are used.

**Step 2: Verify no router accesses a field not in the select list**

Run: `grep -rn 'current_user\["' astrader-backend/app/routers/ | grep -v '"id"' | grep -v '"status"' | grep -v '"role"' | grep -v '"email"' | grep -v '"wallet_balance"'`

Add any missing fields to the select list.

**Step 3: Test manually**

Place an order. Verify auth works. Check admin endpoints still function.

**Step 4: Commit**

```bash
git add astrader-backend/app/core/auth.py
git commit -m "perf: select only needed fields in auth user profile fetch"
```

---

## Task 8: Add single-instrument backend endpoint

**Why:** Frontend fetches ALL 500 instruments just to find one on the `/trade/[symbol]` page. A direct lookup endpoint eliminates this waste.

**Files:**
- Modify: `astrader-backend/app/routers/market.py` (add new endpoint after existing `/instruments`)

**Step 1: Add the endpoint**

Add after the existing `/instruments` endpoint (after line 219):

```python
@router.get("/instruments/{symbol}")
async def get_instrument_by_symbol(symbol: str):
    """
    Get a single instrument by symbol name (e.g., GOLD, CRUDEOIL).
    Returns instrument spec with current price data.
    """
    market_data_manager = get_market_data_manager()

    # Try exact match first, then with exchange prefixes
    instrument_spec = None
    matched_symbol = None

    for full_symbol, spec in INSTRUMENTS.items():
        if spec.symbol.upper() == symbol.upper():
            instrument_spec = spec
            matched_symbol = full_symbol
            break

    if not instrument_spec:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Instrument not found: {symbol}"
        )

    # Get price data
    tick = market_data_manager.get_latest_tick(matched_symbol)

    if tick:
        price_data = {
            "ltp": tick.ltp,
            "open": tick.open,
            "high": tick.high,
            "low": tick.low,
            "close": tick.close,
            "change": round(tick.ltp - tick.close, 2) if tick.close else 0,
            "changePercent": round(((tick.ltp - tick.close) / tick.close) * 100, 2) if tick.close else 0,
            "volume": tick.volume,
            "source": "live"
        }
    else:
        sim = get_simulated_price(matched_symbol)
        if sim:
            price_data = {
                "ltp": sim["ltp"],
                "open": sim["open"],
                "high": sim["high"],
                "low": sim["low"],
                "close": sim["close"],
                "change": sim["change"],
                "changePercent": sim["changePercent"],
                "volume": sim["volume"],
                "source": "simulated"
            }
        else:
            price_data = {
                "ltp": 0, "open": 0, "high": 0, "low": 0, "close": 0,
                "change": 0, "changePercent": 0, "volume": 0, "source": "pending"
            }

    return {
        "success": True,
        "data": {
            "symbol": instrument_spec.symbol,
            "exchange": instrument_spec.exchange,
            "full_symbol": f"{instrument_spec.exchange}:{instrument_spec.symbol}",
            "name": instrument_spec.name,
            "token": instrument_spec.token,
            "lot_size": instrument_spec.lot_size,
            "tick_size": float(instrument_spec.tick_size),
            "multiplier": instrument_spec.multiplier,
            "instrument_type": instrument_spec.instrument_type,
            "expiry": instrument_spec.expiry.isoformat() if instrument_spec.expiry else None,
            "expiry_date": instrument_spec.expiry.strftime('%b %d, %Y') if instrument_spec.expiry else None,
            "intraday_margin_percentage": float(getattr(instrument_spec, 'margin_intraday', 0.002)) * 100,
            "carry_forward_margin_percentage": float(getattr(instrument_spec, 'margin_carryforward', 0.013)) * 100,
            **price_data
        }
    }
```

**Step 2: Verify the endpoint works**

Run: `curl http://localhost:8000/api/market/instruments/GOLD | python3 -m json.tool`

Expected: JSON with GOLD instrument data and current price.

**Step 3: Commit**

```bash
git add astrader-backend/app/routers/market.py
git commit -m "feat: add single-instrument lookup endpoint /market/instruments/{symbol}"
```

---

## Task 9: Add frontend API function for single instrument + instrument cache

**Why:** Frontend currently calls `getInstruments()` (500 items) from both the trade page and OrderForm independently. Add a single-instrument fetch and a module-level cache.

**Files:**
- Modify: `astrader-frontend/lib/api/trading.ts` (add `getInstrument` function and cache)

**Step 1: Add instrument cache and single-instrument function**

Add after the existing `getInstruments` function (after line 329):

```typescript
// Module-level instrument cache (shared across components)
const instrumentCache: Map<string, { data: Instrument; timestamp: number }> = new Map();
const INSTRUMENT_CACHE_TTL = 5 * 60 * 1000; // 5 minutes

/**
 * Get a single instrument by symbol with caching
 */
export async function getInstrument(symbol: string): Promise<ApiResponse<Instrument>> {
  // Check cache first
  const cached = instrumentCache.get(symbol);
  if (cached && Date.now() - cached.timestamp < INSTRUMENT_CACHE_TTL) {
    return { success: true, data: cached.data };
  }

  const response = await apiRequest<{ data: Instrument }>(`/market/instruments/${encodeURIComponent(symbol)}`);

  if (response.success && response.data) {
    const instrument = response.data.data;
    instrumentCache.set(symbol, { data: instrument, timestamp: Date.now() });
    return { success: true, data: instrument };
  }

  return response as ApiResponse<Instrument>;
}
```

**Step 2: Commit**

```bash
git add astrader-frontend/lib/api/trading.ts
git commit -m "feat: add getInstrument() with module-level cache"
```

---

## Task 10: Update trade page to use single-instrument fetch

**Why:** The trade/[symbol] page currently fetches 500 instruments to find one. Use the new `getInstrument()` instead.

**Files:**
- Modify: `astrader-frontend/app/(root)/trade/[symbol]/page.tsx:82-96`

**Step 1: Update the import**

Add `getInstrument` to the import from `@/lib/api/trading` (if not already imported by name — check the existing import line).

**Step 2: Replace `loadInstrument` function**

Replace lines 82-96:

```typescript
  const loadInstrument = async () => {
    setLoading(true);
    const result = await getInstruments({
      limit: 500 // Get enough instruments to find the one we need
    });

    if (result.success && result.data) {
      // API now returns paginated response with instruments array
      const instruments = result.data.instruments || [];
      const inst = instruments.find((i) => i.symbol === symbol);
      setInstrument(inst || null);
    }

    setLoading(false);
  };
```

With:

```typescript
  const loadInstrument = async () => {
    setLoading(true);
    const result = await getInstrument(symbol);

    if (result.success && result.data) {
      setInstrument(result.data);
    }

    setLoading(false);
  };
```

**Step 3: Test manually**

Navigate to `/trade/GOLD`. Verify instrument data loads. Check Network tab — should see a single `/market/instruments/GOLD` request instead of `/market/instruments?limit=500`.

**Step 4: Commit**

```bash
git add astrader-frontend/app/(root)/trade/[symbol]/page.tsx
git commit -m "perf: use single-instrument fetch on trade page"
```

---

## Task 11: Update OrderForm to use single-instrument fetch

**Why:** OrderForm also independently fetches all instruments to find one.

**Files:**
- Modify: `astrader-frontend/components/trading/OrderForm.tsx:149-156`

**Step 1: Update the import**

Add `getInstrument` to the import from `@/lib/api/trading`.

**Step 2: Replace `loadInstrument` in OrderForm**

Replace lines 149-156:

```typescript
  const loadInstrument = async () => {
    const result = await getInstruments();
    if (result.success && result.data) {
      const instruments = result.data.instruments || [];
      const inst = instruments.find((i) => i.symbol === symbol);
      setInstrument(inst || null);
    }
  };
```

With:

```typescript
  const loadInstrument = async () => {
    const result = await getInstrument(symbol);
    if (result.success && result.data) {
      setInstrument(result.data);
    }
  };
```

Since `getInstrument()` has its own cache, both the trade page and OrderForm will share the cached result — the second call returns instantly.

**Step 3: Test manually**

Open trade page with OrderForm visible. Verify instrument data loads in both components. Check Network tab — should see only 1 request for the symbol (cached for the second component).

**Step 4: Commit**

```bash
git add astrader-frontend/components/trading/OrderForm.tsx
git commit -m "perf: use cached single-instrument fetch in OrderForm"
```

---

## Task 12: Cache auth token in frontend

**Why:** `getAuthHeaders()` calls `supabase.auth.getSession()` on every API request. This adds ~50-100ms per call. Cache the token with a short TTL.

**Files:**
- Modify: `astrader-frontend/lib/api/trading.ts:159-174`

**Step 1: Add token cache and update `getAuthHeaders`**

Replace lines 159-174:

```typescript
async function getAuthHeaders(): Promise<HeadersInit> {
  const supabase = createClient();
  const {
    data: { session },
  } = await supabase.auth.getSession();

  const headers: HeadersInit = {
    'Content-Type': 'application/json',
  };

  if (session?.access_token) {
    headers['Authorization'] = `Bearer ${session.access_token}`;
  }

  return headers;
}
```

With:

```typescript
// Cache auth token to avoid repeated getSession() calls
let authTokenCache: { token: string; expiresAt: number } | null = null;

async function getAuthHeaders(): Promise<HeadersInit> {
  const headers: HeadersInit = {
    'Content-Type': 'application/json',
  };

  // Use cached token if still valid (with 60s buffer before expiry)
  const now = Math.floor(Date.now() / 1000);
  if (authTokenCache && authTokenCache.expiresAt > now + 60) {
    headers['Authorization'] = `Bearer ${authTokenCache.token}`;
    return headers;
  }

  // Cache miss or expired — fetch fresh session
  const supabase = createClient();
  const {
    data: { session },
  } = await supabase.auth.getSession();

  if (session?.access_token) {
    headers['Authorization'] = `Bearer ${session.access_token}`;
    authTokenCache = {
      token: session.access_token,
      expiresAt: session.expires_at ?? now + 3600,
    };
  } else {
    authTokenCache = null;
  }

  return headers;
}
```

This caches the JWT and reuses it until 60 seconds before expiry. Supabase JWTs typically last 1 hour, so this eliminates ~3599 out of 3600 `getSession()` calls.

**Step 2: Test manually**

Log in. Place multiple orders rapidly. Check Network tab — should not see repeated Supabase auth calls between API requests. Verify orders still succeed (token is valid).

**Step 3: Commit**

```bash
git add astrader-frontend/lib/api/trading.ts
git commit -m "perf: cache auth token to eliminate repeated getSession() calls"
```

---

## Summary of Expected Gains

| Task | What | Savings |
|------|------|---------|
| 1 | Parallelize balance + positions fetch | ~60ms |
| 2 | Skip duplicate margin check (market orders) | ~120ms |
| 3 | Return brokerage rate from calculator | ~100-200ms |
| 4 | Reuse balance in brokerage deduction | ~100ms |
| 5 | Positions already cached (verify only) | ~0ms (already fast) |
| 6 | Parallelize wallet update + transaction | ~50-100ms |
| 7 | Selective auth fields | ~20-50ms |
| 8-11 | Single-instrument endpoint + cache | Faster page load |
| 12 | Auth token cache | ~50-100ms per API call |

**Total backend savings: ~450-630ms per order (from ~1.1s to ~400-500ms)**
**Total frontend savings: Faster page loads + ~50-100ms per API call**
