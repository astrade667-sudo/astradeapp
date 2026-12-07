# SL/TP Trigger Orders System — Design Document

**Date:** 2026-04-03  
**Status:** Approved  
**Model:** GTT/OCO (Good Till Triggered with One-Cancels-Other)

## Problem

Current SL/TP implementation stores a single stop_loss and take_profit price on the Position model. When triggered, the entire position closes. Users cannot:
- Set SL/TP on partial quantities (e.g., SL on 2 of 5 lots)
- Have multiple SL/TP levels at different prices
- Link SL+TP as OCO pairs
- See an audit trail of what triggered and when

The client reports SL/TP "sometimes works, sometimes doesn't" — likely due to the dual-monitor architecture (inline tick check + 10s background poll) missing fast price spikes.

## Decisions

| Decision | Choice | Rationale |
|----------|--------|-----------|
| Architecture | GTT/OCO — independent trigger orders | Industry standard, matches client's partial-qty ask |
| Storage | Separate `trigger_orders` MongoDB collection | Clean separation from positions and orders |
| Trailing SL | Out of scope — future follow-up | Simplicity first |
| UI | Side drawer from PositionsTable | Keeps user on positions page, enough space for trigger management |
| History | Toast notifications + dedicated Triggers tab | Full audit trail for debugging and user confidence |
| OCO cancellation | SL fires → cancel ALL TPs for that position (& vice versa) | Clean, predictable, avoids orphaned triggers |
| Migration | One-time script, remove old fields in same release | Testing phase, no important data to preserve |

## Data Model

### `trigger_orders` Collection

```
TriggerOrder {
    id: str                         # UUID
    user_id: str                    # Supabase user ID
    position_id: str                # Linked position
    oco_group_id: str | None        # Groups SL+TP pairs

    type: "STOP_LOSS" | "TAKE_PROFIT"
    trigger_price: Decimal
    quantity: int
    
    status: "ACTIVE" | "TRIGGERED" | "CANCELLED" | "FAILED"
    execution_price: float | None
    triggered_at: datetime | None
    cancelled_at: datetime | None
    cancel_reason: str | None       # OCO_COUNTERPART_TRIGGERED | USER_CANCELLED | 
                                    # POSITION_CLOSED | INSUFFICIENT_QUANTITY
    
    symbol: str
    exchange: str
    side: "BUY" | "SELL"            # Position's side (for trigger direction logic)
    created_at: datetime
    updated_at: datetime
}
```

### Indexes

```
{ user_id: 1, status: 1 }          — "all my active triggers"
{ position_id: 1, status: 1 }      — "all triggers for this position"
{ oco_group_id: 1 }                — fast OCO cancellation lookup
{ status: 1, type: 1 }             — engine monitoring query
```

### Validation Rules

- `quantity` > 0
- Sum of ACTIVE trigger quantities for a position must not exceed position quantity
- LONG positions: SL trigger_price < current_price, TP trigger_price > current_price
- SHORT positions: SL trigger_price > current_price, TP trigger_price < current_price
- User must own the position

### OCO Group Logic

- SL + TP created together share an `oco_group_id`
- Standalone triggers have `oco_group_id = None`
- When any trigger in an OCO group fires → all other ACTIVE triggers in group cancelled with reason `OCO_COUNTERPART_TRIGGERED`

### Position Lifecycle Integration

- Position fully closed → all ACTIVE triggers cancelled with reason `POSITION_CLOSED`
- Position partially closed manually → if remaining qty < sum of active trigger qty, cancel newest triggers first with reason `INSUFFICIENT_QUANTITY`

## Backend API

### New Router: `/api/triggers/`

```
POST   /api/triggers/                    — Create trigger order(s)
GET    /api/triggers/                    — List user's triggers (filterable)
GET    /api/triggers/{trigger_id}        — Get single trigger
PUT    /api/triggers/{trigger_id}        — Modify trigger (price, quantity)
DELETE /api/triggers/{trigger_id}        — Cancel single trigger
DELETE /api/triggers/position/{pos_id}   — Cancel all triggers for a position
GET    /api/triggers/history             — Triggered/cancelled history
```

### Create — POST /api/triggers/

Single trigger:
```json
{
    "position_id": "abc-123",
    "type": "STOP_LOSS",
    "trigger_price": 71000.0,
    "quantity": 2
}
```

OCO pair:
```json
{
    "position_id": "abc-123",
    "triggers": [
        { "type": "STOP_LOSS", "trigger_price": 71000.0, "quantity": 2 },
        { "type": "TAKE_PROFIT", "trigger_price": 75000.0, "quantity": 2 }
    ]
}
```

Validation: position exists + user owns it + position is open + price on correct side + total qty check + OCO pair must have same quantity.

### Modify — PUT /api/triggers/{trigger_id}

```json
{
    "trigger_price": 71500.0,
    "quantity": 3
}
```

Same validation as create. Quantity change re-checks total active qty cap.

### History — GET /api/triggers/history

Returns TRIGGERED and CANCELLED triggers, sorted by triggered_at/cancelled_at desc. Supports pagination (page, limit) and filters (type, symbol).

### Changes to Existing Endpoints

- **POST /api/orders/ (place order):** Still accepts stop_loss/take_profit. When order executes and creates position, auto-creates trigger orders (OCO pair if both provided) instead of setting position fields.
- **Close position endpoints:** After close, cancel affected triggers per lifecycle rules above.
- **PUT /api/positions/{id}/modify:** Deprecated. Kept temporarily, but internally creates/updates trigger orders.

## Trading Engine

### Trigger Monitor (replaces old SL/TP logic)

```
Price Tick Arrives
  1. Update position current_price (existing)
  2. Look up active triggers via symbol index
  3. Check trigger conditions:
     - LONG SL: current_price <= trigger_price
     - LONG TP: current_price >= trigger_price
     - SHORT SL: current_price >= trigger_price
     - SHORT TP: current_price <= trigger_price
  4. On fire:
     a. Mark trigger TRIGGERED in memory (prevents double-fire)
     b. _close_position(pos_id, user_id, price, qty=trigger.quantity)
     c. Cancel OCO counterparts
     d. Cancel excess triggers if remaining qty < sum
     e. Persist to MongoDB
     f. Send WebSocket notifications
```

### In-Memory Cache

```python
self._triggers: Dict[str, Dict[str, TriggerOrder]]
#               user_id → { trigger_id → TriggerOrder }

self._symbol_triggers: Dict[str, List[TriggerOrder]]
#                      "MCX:GOLD" → [active triggers across all users]
```

`_symbol_triggers` is the performance index — on a GOLD tick, only check GOLD triggers.

### Startup

Load all ACTIVE trigger orders from MongoDB into memory caches during `_load_existing_positions`.

### Background Monitor (Safety Net)

Every 10 seconds, cross-check all active triggers. Catches anything missed by inline checks. Primary execution path is inline (on every tick).

### Race Condition Protection

- Trigger marked TRIGGERED in memory before `_close_position` call
- `asyncio.Lock` on trigger state mutations
- If `_close_position` fails, mark trigger as FAILED

### Removed

- `position.stop_loss` and `position.take_profit` fields — removed from model
- `_check_sl_tp_inline()` — replaced by trigger check
- `_monitor_stop_loss_take_profit()` — replaced by new trigger monitor

## Frontend UI/UX

### PositionsTable Changes

Old SL/TP column replaced with Triggers summary column:
- `2 SL · 1 TP` — clickable badge, opens drawer
- `No triggers` — greyed out with `+ Add` link
- Badge pulses amber when a trigger is within 1% of firing

Actions dropdown gets "Manage Triggers" item.

### Trigger Management Drawer (slides from right, ~400-450px)

```
┌──────────────────────────────────────────┐
│  ← GOLD (MCX)                    Close X │
│  LONG · 5 lots @ 72,000                 │
│  LTP: 72,450  ·  P&L: +5,625            │
│──────────────────────────────────────────│
│                                          │
│  ACTIVE TRIGGERS                         │
│                                          │
│  ┌─ OCO Pair ──────────────────────────┐ │
│  │ SL  2 lots @ 71,000                 │ │
│  │ TP  2 lots @ 75,000                 │ │
│  │                     [Edit] [Cancel] │ │
│  └─────────────────────────────────────┘ │
│                                          │
│  ┌─ Standalone ────────────────────────┐ │
│  │ TP  1 lot  @ 76,500                 │ │
│  │                     [Edit] [Cancel] │ │
│  └─────────────────────────────────────┘ │
│                                          │
│  Available: 2 lots (no trigger set)      │
│                                          │
│──────────────────────────────────────────│
│  + ADD NEW TRIGGER                       │
│                                          │
│  Type:     [SL] [TP]                     │
│  Price:    [________]                    │
│  Quantity: [__ ] / 5 lots                │
│                                          │
│  [ ] Create as OCO pair                  │
│    TP/SL Price: [________] (if checked)  │
│                                          │
│  Qty slider: ●━━━━━━━━○  2 / 5          │
│                                          │
│  [Create Trigger]                        │
│                                          │
│──────────────────────────────────────────│
│  RECENT HISTORY (this position)          │
│  TP 1 lot @ 74,800 — Triggered 2h ago   │
│  SL 2 lots @ 70,500 — Cancelled (OCO)   │
└──────────────────────────────────────────┘
```

Key UX:
- "Available" indicator = position qty - sum of active trigger qty
- OCO pairs grouped visually with shared border
- Quantity slider capped at available lots
- Real-time price validation (SL below LTP for LONG, etc.)
- Edit swaps to inline inputs, no separate modal

### OrderForm Changes

- Existing SL/TP inputs stay (same UX at order time)
- When order executes, SL/TP become trigger orders automatically
- Subtle label: "SL/TP will be created as trigger orders"
- No quantity field at order time — applies to full order qty

### Triggers History Tab

New tab on the Orders/History page: `[Open Orders] [Order History] [Triggers]`

Columns: Time | Symbol | Type | Trigger Price | Exec Price | Qty | Status | Reason

Status badges: TRIGGERED (green), CANCELLED (red), ACTIVE (yellow), FAILED (dark)

Filters: Status, Type, Symbol, Date range.

### WebSocket Events

| Event | Frontend Action |
|-------|-----------------|
| `trigger_fired` | Toast with details + P&L, refresh positions + drawer |
| `trigger_cancelled` | Subtle toast with reason, refresh drawer |
| `trigger_created` | Refresh drawer + update badge count |
| `trigger_updated` | Refresh drawer |

## Migration

One-time script on deploy:
1. Query positions where stop_loss or take_profit is set
2. Create trigger orders (OCO pair if both, standalone if one)
3. Remove stop_loss/take_profit fields from position documents
4. Remove fields from Position model entirely

No phased deprecation — testing phase, clean cut.
