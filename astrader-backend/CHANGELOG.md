# Changelog

## [2026-03-09] - Critical Trading Bug Fixes

### Fixed

#### 1. Free Margin Calculation Bug (CRITICAL)
**Issue:** Free Margin was showing the same value as Equity, meaning margin wasn't being subtracted.

**Root Cause:** The `/api/users/wallet-balance` endpoint queried MongoDB for positions with `{"status": "open"}`, but positions don't have a `status` field - they exist while open and are deleted when closed.

**Fix:**
- Removed the incorrect `status` filter from the query
- Changed to query positions by `user_id` only (supporting both `user_id` and `userId` field names for legacy compatibility)

**File:** `app/routers/users.py`

---

#### 2. Stale P&L in Equity Calculation (CRITICAL)
**Issue:** Equity was calculated using stale P&L values from MongoDB instead of real-time P&L.

**Root Cause:** The wallet-balance endpoint read `pnl` from MongoDB documents which were saved at position creation time, not continuously updated with current market prices.

**Fix:**
- Changed wallet-balance endpoint to use the trading engine (`get_trading_engine().get_user_positions()`) instead of direct MongoDB queries
- Now uses real-time P&L calculated from current market prices (same source as the positions endpoint)

**File:** `app/routers/users.py`

**Before:**
```python
# Stale data from MongoDB
positions = await db.positions.find({...}).to_list()
for position in positions:
    pnl = position.get("pnl", 0)  # Stale!
```

**After:**
```python
# Real-time data from trading engine
trading_engine = get_trading_engine()
positions = await trading_engine.get_user_positions(user_id)
for position in positions:
    unrealized_pnl += float(position.pnl)  # Real-time!
```

---

#### 3. Brokerage Mismatch Bug (CRITICAL)
**Issue:** Frontend showed ₹50 flat brokerage for MCX trades, but backend was charging ~₹4,800 (0.03% of order value).

**Root Cause:** Backend used percentage-based brokerage calculation for all trades:
- Order value for GOLD: ₹1,59,992 × 1 × 100 = ₹1,59,99,200
- Brokerage at 0.03%: ₹1,59,99,200 × 0.0003 = ₹4,799.76

**Fix:**
- Simplified brokerage to flat ₹50 for ALL trades (MCX, NFO, NSE, Futures, etc.)
- Added `flat_brokerage_amount` platform setting for admin configurability
- Custom user brokerage rates still override if set

**File:** `app/core/trading_engine.py`

**Before:**
```python
brokerage = order_value * rate  # 0.03% = ₹4,800 for GOLD
```

**After:**
```python
brokerage = Decimal("50")  # Flat ₹50 for ALL trades
```

---

### Added

#### Platform Settings
- `flat_brokerage_amount`: Flat brokerage for ALL trades (default: ₹50)
- `mcx_brokerage_flat`: MCX-specific flat brokerage (legacy, ₹50)
- `nfo_options_brokerage_flat`: NFO options flat brokerage (legacy, ₹25)

---

### Verified Working

#### Margin Blocking Logic
Confirmed that margin blocking is working correctly:
- `available_margin = wallet_balance - sum(positions.margin_used)`
- If `available_margin < required_margin`, order is **REJECTED**
- Rejection reason is recorded: "Insufficient margin. Required: X, Available: Y"

**Example:**
- User has ₹1,00,000 wallet balance
- Has GOLD position with ₹31,998.40 margin blocked
- Available margin: ₹68,001.60
- Tries to place trade needing ₹80,000 margin
- Result: **ORDER REJECTED** ✓

---

#### 4. SILVER Margin Calculation Bug (CRITICAL)

**Issue:** SILVER margin was showing ₹1.59 crore instead of ~₹16,000 for 1 lot.

**Root Cause:** MCX contract sizes were incorrectly specified in grams (30000) when SILVER prices are quoted per kilogram.

- SILVER price: ₹2,65,444 per kg
- Wrong multiplier: 30000 (treating kg as grams)
- Position value: ₹2,65,444 × 30000 = ₹796 crore (wrong!)
- Margin at 0.2%: ₹1.59 crore (absurd!)

**Fix:**

Changed MCX_CONTRACT_SIZES to use correct units matching price quotes:

- SILVER: 30000 → 30 (30 kg contract, price per kg = 30 units)
- SILVERM: 5000 → 5 (5 kg contract, price per kg = 5 units)
- SILVERMIC: 1000 → 1 (1 kg contract, price per kg = 1 unit)

**File:** `app/core/providers/zerodha.py`

**Before:**

```python
"SILVER": 30000,  # Wrong - treating kg as grams
```

**After:**

```python
"SILVER": 30,     # 30 kg contract, price per kg → 30 units
```

**Result:**

| Instrument | Position Value | Margin @ 0.2% |
|------------|----------------|---------------|
| SILVER | ₹79,51,980 | ₹15,904 |
| SILVERM | ₹13,53,260 | ₹2,707 |
| SILVERMIC | ₹2,70,707 | ₹541 |

---

#### 5. P&L Percentage Calculation Bug (CRITICAL)

**Issue:** P&L percentage showed -22366% instead of -8.95% for a COPPER position.

**Root Cause:** The `pnl_percent` property calculated investment without multiplier:

```python
# Wrong - missing multiplier
investment = self.entry_price * self.quantity
```

While `pnl` correctly used the multiplier, the percentage divided by the wrong base.

**Fix:**

```python
# Correct - includes multiplier
instrument = get_instrument(f"{self.exchange}:{self.symbol}")
investment = self.entry_price * self.quantity * instrument.multiplier
```

**Files:**

- `app/core/trading_engine.py` - `pnl_percent` property and `_save_position_to_history()`

**Example (COPPER position):**

| Metric | Before | After |
| ------ | ------ | ----- |
| P&L | -₹29,08,750 | -₹29,08,750 (unchanged) |
| P&L % | -22366.40% ❌ | -8.95% ✓ |

---

#### 6. Contract Size Display Bug (Frontend)

**Issue:** SILVER showed "30 g" instead of "30 kg" in the UI.

**Root Cause:** Frontend assumed multiplier < 1000 means grams:

```javascript
// Wrong logic
{multiplier >= 1000 ? `${multiplier / 1000} kg` : `${multiplier} g`}
```

This failed for SILVER (multiplier=30 means 30 kg, not 30 g).

**Fix:** Added commodity-specific display logic:

- GOLD family: Price per 10g, convert to grams/kg
- SILVER family: Price per kg, show as kg directly
- Energy: Show barrels (bbl) or mmBtu
- Base metals: Show kg or MT

**Files:**

- `components/trading/PriceDisplay.tsx`
- `components/trading/InstrumentCard.tsx`
- `app/(root)/trade/[symbol]/page.tsx`

**Result:**

| Commodity | Before | After |
| --------- | ------ | ----- |
| SILVER | 30 g ❌ | 30 kg ✓ |
| GOLD | 100 g ❌ | 1 kg ✓ |
| CRUDEOIL | 100 g ❌ | 100 bbl ✓ |
| COPPER | 2500 g ❌ | 2.5 MT ✓ |

---

### Added

#### 7. Auto-Liquidation System (NEW FEATURE)

**Purpose:** Prevent users from losing more than their margin by automatically closing positions when margin level drops too low.

**How it works:**

```
Margin Level = (Equity / Margin Used) × 100%

Where:
  Equity = Wallet Balance + Unrealized P&L
  Margin Used = Sum of all position margins
```

**Thresholds:**

| Level | Margin Level | Action |
| ----- | ------------ | ------ |
| Normal | > 50% | No action |
| Margin Call | ≤ 50% | Warning sent to user (once per 5 min) |
| Liquidation | ≤ 20% | ALL positions force-closed |

**Example (COPPER BUY position):**

- Wallet Balance: ₹10,000
- Margin Used: ₹5,931 (0.2% of position value)
- Position Value: ₹29,65,750

If price drops causing P&L = -₹8,500:
```
Equity = 10,000 + (-8,500) = ₹1,500
Margin Level = (1,500 / 5,931) × 100% = 25.3%
→ Still above 20%, no liquidation yet
```

If price drops more, P&L = -₹9,500:
```
Equity = 10,000 + (-9,500) = ₹500
Margin Level = (500 / 5,931) × 100% = 8.4%
→ Below 20%! AUTO-LIQUIDATION TRIGGERED
```

**WebSocket Notifications:**

- `margin_call`: Warning when margin level ≤ 50%
- `liquidation`: All positions closed when margin level ≤ 20%

**File:** `app/core/trading_engine.py`

---

### Summary of Impact

| Issue | Before | After |
| ----- | ------ | ----- |
| Free Margin display | = Equity (wrong) | = Equity - Margin Used (correct) |
| P&L in Equity | Stale (from DB) | Real-time (from market) |
| Brokerage for MCX GOLD | ₹4,800 | ₹50 |
| Margin blocking | Working | Working (verified) |
| SILVER margin (1 lot) | ₹1.59 crore | ₹15,904 |
| P&L percentage | -22366% | -8.95% |
| Contract size display | 30 g | 30 kg |
| Auto-liquidation | None | At 20% margin level |
| Margin call warning | None | At 50% margin level |

---

### Files Modified

**Backend:**

- `app/routers/users.py` - Wallet balance endpoint fixes
- `app/core/trading_engine.py` - Brokerage calculation, P&L percent fix
- `app/core/providers/zerodha.py` - MCX contract sizes fix

**Frontend:**

- `components/trading/PriceDisplay.tsx` - Contract size display
- `components/trading/InstrumentCard.tsx` - Contract size display
- `app/(root)/trade/[symbol]/page.tsx` - Contract size display
