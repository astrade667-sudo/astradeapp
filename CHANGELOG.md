# Changelog

All notable changes to the ASTrade platform will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/).

---

## [Unreleased]

### Added

- **Direct Close Button on Position Rows** - Added a prominent "Close" button directly visible in the Actions column of the positions table, allowing faster trade closure without opening dropdown menus
- **Styled Close Position Confirmation Modal** - Replaced the ugly browser `window.confirm()` dialog with a custom dark-themed modal that shows position details (symbol, side, quantity, entry price, current P&L) before confirming closure
- **Instant Balance Refresh on Trade Close** - Added `triggerBalanceRefresh()` mechanism to Zustand WebSocket store that immediately updates the header balance after closing a position

### Fixed

- **P&L Calculation Consistency** - Fixed major bug where P&L was being calculated client-side with `multiplier = 1`, causing incorrect values for commodities like ZINC that have lot multipliers. Now all P&L values come from the backend which calculates correctly with proper lot sizes
  - Top summary cards now show correct P&L
  - Table header totals now match row values
  - Position rows use backend P&L instead of recalculating

### Changed

- **PositionsTable Actions UI** - Close button moved outside dropdown for quick access; dropdown now only contains "Edit SL/TP" and "View Trade Page"
- **LiveBalance Component** - Now listens to `balanceRefreshTrigger` from Zustand store for immediate updates

### Technical Details

**Files Modified:**
- `hooks/useWebSocket.ts` - Added `balanceRefreshTrigger` and `triggerBalanceRefresh()` to WebSocket store
- `components/LiveBalance.tsx` - Added effect to watch balance refresh trigger
- `components/trading/PositionsTable.tsx` - Added confirmation modal, direct close button, removed client-side P&L calculation
- `app/(root)/positions/page.tsx` - Removed incorrect client-side P&L calculation with multiplier=1

---

## Previous Releases

### 2025-02-19

- Zerodha Token admin wizard
- MCX contract size fixes
- Token updating admin page
- Various bug fixes
