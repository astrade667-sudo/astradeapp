'use client';

import { useState, useEffect, useCallback, memo, useRef } from 'react';
import { toast } from 'sonner';
import {
  getPositions,
  closePosition,
  getAllTriggers,
  formatCurrency,
  formatPercentage,
  type Position,
  type PositionType,
} from '@/lib/api/trading';
import { usePosition, useMarketData, useWebSocketStore } from '@/hooks/useWebSocket';
import { X, TrendingUp, TrendingDown, MoreVertical, ExternalLink, AlertTriangle, Shield } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import Link from 'next/link';
import { TriggerDrawer } from './TriggerDrawer';

interface PositionsTableProps {
  positionType?: PositionType;
  onPositionClosed?: () => void;
  refreshTrigger?: number; // Increment to trigger a silent refresh
}

/**
 * Positions table component with real-time P&L updates
 *
 * Features:
 * - Live P&L updates via WebSocket
 * - Close position (square off)
 * - Manage trigger orders (SL/TP) via drawer
 * - Filter by position type
 * - Color-coded profit/loss
 * - Auto-refresh
 *
 * @example
 * ```tsx
 * <PositionsTable positionType="INTRADAY" onPositionClosed={() => refetch()} />
 * ```
 */
export function PositionsTable({ positionType, onPositionClosed, refreshTrigger }: PositionsTableProps) {
  const [positions, setPositions] = useState<Position[]>([]);
  const [loading, setLoading] = useState(true);
  const [closingPositionId, setClosingPositionId] = useState<string | null>(null);
  const [confirmClosePosition, setConfirmClosePosition] = useState<Position | null>(null);
  const [closeQuantity, setCloseQuantity] = useState<number>(0);
  const [drawerPosition, setDrawerPosition] = useState<Position | null>(null);
  const [triggerCounts, setTriggerCounts] = useState<Record<string, { sl: number; tp: number }>>({});

  // Get balance refresh trigger and live position data from store
  const triggerBalanceRefresh = useWebSocketStore((state) => state.triggerBalanceRefresh);
  const wsPositions = useWebSocketStore((state) => state.positions);

  // Load trigger counts for all positions
  const loadTriggerCounts = useCallback(async (positionsList: Position[]) => {
    if (positionsList.length === 0) {
      setTriggerCounts({});
      return;
    }
    // One request for all active triggers, grouped client-side by position —
    // avoids the previous N+1 (one request per open position).
    try {
      const res = await getAllTriggers('ACTIVE');
      const counts: Record<string, { sl: number; tp: number }> = {};
      if (res.success && res.data) {
        for (const t of res.data) {
          const c = counts[t.position_id] || { sl: 0, tp: 0 };
          if (t.type === 'STOP_LOSS') c.sl += 1;
          else if (t.type === 'TAKE_PROFIT') c.tp += 1;
          counts[t.position_id] = c;
        }
      }
      setTriggerCounts(counts);
    } catch { /* ignore */ }
  }, []);

  // Load positions (showLoading=false for background refreshes to avoid flicker)
  const loadPositions = async (showLoading = false) => {
    // Only show loading skeleton on initial load, not refreshes
    if (showLoading) {
      setLoading(true);
    }
    const result = await getPositions(positionType);

    if (result.success && result.data) {
      setPositions(result.data);
      loadTriggerCounts(result.data);
    } else {
      toast.error('Failed to load positions', {
        description: result.error,
      });
    }

    setLoading(false);
  };

  useEffect(() => {
    loadPositions(true); // Show loading on initial mount

    // Auto-refresh every 5 minutes (fallback only - WebSocket provides real-time updates)
    const interval = setInterval(() => loadPositions(false), 300000);
    return () => clearInterval(interval);
  }, [positionType]);

  // Silent refresh when refreshTrigger changes (after placing orders, etc.)
  useEffect(() => {
    if (refreshTrigger !== undefined && refreshTrigger > 0) {
      loadPositions(false);
    }
  }, [refreshTrigger]);

  // Show close confirmation modal
  const handleClose = (positionId: string, symbol: string) => {
    const position = positions.find(p => p.position_id === positionId);
    if (position) {
      setConfirmClosePosition(position);
      setCloseQuantity(position.quantity);
    }
  };

  // Execute close position after confirmation (full or partial)
  const executeClose = async () => {
    if (!confirmClosePosition) return;

    const { position_id, symbol, quantity: totalQty } = confirmClosePosition;
    const isPartial = closeQuantity < totalQty;
    setClosingPositionId(position_id);
    setConfirmClosePosition(null);

    // Pass quantity only for partial closes; omit for full close (backward compat)
    const result = await closePosition(position_id, isPartial ? closeQuantity : undefined);

    setClosingPositionId(null);

    if (result.success) {
      toast.success(
        isPartial ? 'Position partially closed' : 'Position closed successfully',
        {
          description: isPartial
            ? `Closed ${closeQuantity} of ${totalQty} ${symbol}`
            : `Squared off ${symbol}`,
        }
      );
      loadPositions();
      onPositionClosed?.();
      triggerBalanceRefresh();
    } else if (/tim(e|ed)\s*out/i.test(result.error || '')) {
      // The close may have succeeded server-side (Issue #3). Reconcile actual
      // state instead of leaving the position showing as still open.
      toast.warning('Request timed out', {
        description: 'The close may have gone through — refreshing your positions.',
      });
      loadPositions();
      onPositionClosed?.();
      triggerBalanceRefresh();
    } else {
      toast.error('Failed to close position', {
        description: result.error,
      });
    }
  };

  if (loading) {
    return (
      <div className="bg-gray-800 rounded-lg p-6 border border-gray-600">
        <div className="animate-pulse space-y-4">
          <div className="h-10 bg-gray-700 rounded" />
          <div className="h-10 bg-gray-700 rounded" />
          <div className="h-10 bg-gray-700 rounded" />
        </div>
      </div>
    );
  }

  if (positions.length === 0) {
    return (
      <div className="bg-gray-800 rounded-lg p-8 text-center border border-gray-600">
        <p className="text-gray-400">No open positions</p>
      </div>
    );
  }

  // Calculate totals using live WebSocket data when available
  const totalPnL = positions.reduce((sum, pos) => {
    const livePos = wsPositions[pos.symbol];
    return sum + (livePos?.pnl ?? pos.pnl ?? 0);
  }, 0);
  const totalMargin = positions.reduce((sum, pos) => sum + (pos.margin_used ?? 0), 0);

  const getRowProps = (position: Position) => ({
    position,
    isClosing: closingPositionId === position.position_id,
    onClose: handleClose,
    onOpenTriggers: setDrawerPosition,
    triggerCounts,
  });

  return (
    <>
      <div className="bg-gray-800 rounded-lg overflow-hidden border border-gray-600">
        {/* Summary */}
        <div className="bg-gray-900 px-4 md:px-6 py-3 md:py-4 flex justify-between items-center border-b border-gray-700 gap-2">
          <h3 className="text-base md:text-lg font-semibold text-white shrink-0">
            Open Positions ({positions.length})
          </h3>
          <div className="flex gap-4 md:gap-6">
            <div>
              <p className="text-xs text-gray-400">Total P&L</p>
              <p className={`text-sm md:text-lg font-semibold ${totalPnL >= 0 ? 'text-teal-400' : 'text-red-500'}`}>
                {formatCurrency(totalPnL)}
              </p>
            </div>
            <div>
              <p className="text-xs text-gray-400">Margin Used</p>
              <p className="text-sm md:text-lg font-semibold text-white">{formatCurrency(totalMargin)}</p>
            </div>
          </div>
        </div>

        {/* Mobile: card layout */}
        <div className="md:hidden divide-y divide-gray-700">
          {positions.map((position) => (
            <MobilePositionCard key={position.position_id} {...getRowProps(position)} />
          ))}
        </div>

        {/* Desktop: table layout */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full">
            <thead>
              <tr className="bg-gray-900/50 border-b border-gray-700">
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-400 uppercase">Symbol</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-400 uppercase">Side</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-400 uppercase">Qty</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-400 uppercase">Entry</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-400 uppercase">Current</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-400 uppercase">P&L</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-400 uppercase">Triggers</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-400 uppercase">Type</th>
                <th className="px-6 py-3 text-right text-xs font-medium text-gray-400 uppercase">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-700">
              {positions.map((position) => (
                <PositionRow key={position.position_id} {...getRowProps(position)} />
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Close Position Confirmation Modal */}
      <Dialog open={!!confirmClosePosition} onOpenChange={(open) => !open && setConfirmClosePosition(null)}>
        <DialogContent className="bg-gray-900 border-gray-700 text-white sm:max-w-md" showCloseButton={false}>
          <DialogHeader>
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-full bg-red-500/20">
                <AlertTriangle className="h-5 w-5 text-red-400" />
              </div>
              <div>
                <DialogTitle className="text-white">Close Position</DialogTitle>
                <DialogDescription className="text-gray-400">
                  This action cannot be undone.
                </DialogDescription>
              </div>
            </div>
          </DialogHeader>

          {confirmClosePosition && (
            <div className="mt-4 space-y-4">
              {/* Position Details */}
              <div className="bg-gray-800/50 rounded-lg p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-gray-400 text-sm">Symbol</span>
                  <span className="font-semibold text-white">{confirmClosePosition.symbol}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-gray-400 text-sm">Side</span>
                  <div className="flex items-center gap-1">
                    {confirmClosePosition.side === 'LONG' ? (
                      <>
                        <TrendingUp className="w-4 h-4 text-teal-400" />
                        <span className="text-teal-400 font-semibold">LONG</span>
                      </>
                    ) : (
                      <>
                        <TrendingDown className="w-4 h-4 text-red-500" />
                        <span className="text-red-500 font-semibold">SHORT</span>
                      </>
                    )}
                  </div>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-gray-400 text-sm">Total Quantity</span>
                  <span className="text-white">{confirmClosePosition.quantity}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-gray-400 text-sm">Entry Price</span>
                  <span className="text-white">{formatCurrency(confirmClosePosition.avg_price, 2)}</span>
                </div>

                {/* Close Quantity Selector */}
                <div className="border-t border-gray-700 pt-3 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-gray-400 text-sm">Close Quantity</span>
                    <div className="flex items-center gap-2">
                      <input
                        type="number"
                        min={1}
                        max={confirmClosePosition.quantity}
                        value={closeQuantity}
                        onChange={(e) => {
                          const val = Math.max(1, Math.min(confirmClosePosition.quantity, parseInt(e.target.value) || 1));
                          setCloseQuantity(val);
                        }}
                        className="w-20 bg-gray-700 border border-gray-600 text-white text-sm rounded px-2 py-1 text-right focus:outline-none focus:ring-1 focus:ring-red-500"
                      />
                      <span className="text-gray-500 text-xs">/ {confirmClosePosition.quantity}</span>
                    </div>
                  </div>
                  {confirmClosePosition.quantity > 1 && (
                    <div className="flex gap-1.5 justify-end">
                      {[
                        { label: '25%', value: Math.max(1, Math.round(confirmClosePosition.quantity * 0.25)) },
                        { label: '50%', value: Math.max(1, Math.round(confirmClosePosition.quantity * 0.5)) },
                        { label: '75%', value: Math.max(1, Math.round(confirmClosePosition.quantity * 0.75)) },
                        { label: '100%', value: confirmClosePosition.quantity },
                      ].map((preset) => (
                        <button
                          key={preset.label}
                          onClick={() => setCloseQuantity(preset.value)}
                          className={`px-2 py-0.5 text-xs rounded border transition-colors ${
                            closeQuantity === preset.value
                              ? 'border-red-500 bg-red-500/20 text-red-400'
                              : 'border-gray-600 text-gray-400 hover:border-gray-500 hover:text-gray-300'
                          }`}
                        >
                          {preset.label}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <div className="flex items-center justify-between border-t border-gray-700 pt-3">
                  <span className="text-gray-400 text-sm">Current P&L</span>
                  <span className={`font-semibold ${(confirmClosePosition.pnl ?? 0) >= 0 ? 'text-teal-400' : 'text-red-500'}`}>
                    {formatCurrency(confirmClosePosition.pnl)}
                    <span className="text-xs ml-1 opacity-75">
                      ({formatPercentage(confirmClosePosition.pnl_percentage)})
                    </span>
                  </span>
                </div>
              </div>

              <p className="text-sm text-gray-400 text-center">
                {closeQuantity < confirmClosePosition.quantity
                  ? `Close ${closeQuantity} of ${confirmClosePosition.quantity} units at market price?`
                  : 'Are you sure you want to close this position at market price?'}
              </p>
            </div>
          )}

          <DialogFooter className="mt-4 gap-2 sm:gap-2">
            <Button
              variant="outline"
              onClick={() => setConfirmClosePosition(null)}
              className="flex-1 border-gray-600 hover:bg-gray-800 text-gray-300"
            >
              Cancel
            </Button>
            <Button
              onClick={executeClose}
              className="flex-1 bg-red-600 hover:bg-red-700 text-white"
            >
              <X className="w-4 h-4 mr-2" />
              {confirmClosePosition && closeQuantity < confirmClosePosition.quantity
                ? `Close ${closeQuantity} Units`
                : 'Close Position'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <TriggerDrawer
        position={drawerPosition}
        open={!!drawerPosition}
        onClose={() => setDrawerPosition(null)}
        onTriggerChange={() => {
          if (drawerPosition) {
            loadTriggerCounts(positions);
          }
        }}
      />
    </>
  );
}

/**
 * Mobile card layout for a single position
 */
const MobilePositionCard = memo(function MobilePositionCard({
  position,
  isClosing,
  onClose,
  onOpenTriggers,
  triggerCounts,
}: {
  position: Position;
  isClosing: boolean;
  onClose: (positionId: string, symbol: string) => void;
  onOpenTriggers: (position: Position) => void;
  triggerCounts: Record<string, { sl: number; tp: number }>;
}) {
  const livePosition = usePosition(position.symbol);
  const displayData = livePosition
    ? { ...position, quantity: livePosition.quantity ?? position.quantity, avg_price: livePosition.avg_price ?? position.avg_price, current_price: livePosition.current_price ?? position.current_price, pnl: livePosition.pnl ?? position.pnl, pnl_percentage: livePosition.pnl_percentage ?? position.pnl_percentage }
    : position;
  const isProfitable = (displayData.pnl ?? 0) >= 0;
  const counts = triggerCounts[position.position_id];

  return (
    <div className="px-4 py-3">
      {/* Row 1: Symbol + Side + Actions */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <span className="font-bold text-white">{position.symbol}</span>
          <div className="flex items-center gap-1">
            {position.side === 'LONG' ? (
              <><TrendingUp className="w-3 h-3 text-teal-400" /><span className="text-teal-400 text-xs font-semibold">LONG</span></>
            ) : (
              <><TrendingDown className="w-3 h-3 text-red-500" /><span className="text-red-500 text-xs font-semibold">SHORT</span></>
            )}
          </div>
          <span className={`px-1.5 py-0.5 text-xs rounded ${position.position_type === 'INTRADAY' ? 'bg-yellow-500/20 text-yellow-500' : 'bg-purple-500/20 text-purple-400'}`}>
            {position.position_type === 'INTRADAY' ? 'I' : 'CF'}
          </span>
        </div>
        <div className="flex items-center gap-2">
          {/* Manage Triggers button */}
          <Button
            size="sm"
            variant="outline"
            onClick={() => onOpenTriggers(position)}
            className="border-yellow-500/50 text-yellow-400 hover:bg-yellow-500/20 hover:text-yellow-300 h-7 px-2 text-xs"
          >
            <Shield className="w-3 h-3 mr-1" />
            Triggers
          </Button>
          {/* Close button */}
          <Button
            size="sm"
            variant="outline"
            onClick={() => onClose(position.position_id, position.symbol)}
            disabled={isClosing}
            className="border-red-500/50 text-red-400 hover:bg-red-500/20 hover:text-red-300 h-7 px-2 text-xs"
          >
            {isClosing ? (
              <span className="animate-pulse">Closing...</span>
            ) : (
              <>
                <X className="w-3 h-3 mr-1" />
                Close
              </>
            )}
          </Button>
        </div>
      </div>

      {/* Row 2: Prices + P&L */}
      <div className="flex items-center justify-between mt-1.5">
        <div className="text-xs text-gray-400 space-y-0.5">
          <div>
            Avg <span className="text-gray-300">{formatCurrency(displayData.avg_price, 2)}</span>
            <span className="mx-1 text-gray-600">→</span>
            <span className="text-white font-medium">{formatCurrency(displayData.current_price, 2)}</span>
          </div>
          <div className="text-gray-500">Qty: {displayData.quantity}</div>
        </div>
        <div className={`text-right ${isProfitable ? 'text-teal-400' : 'text-red-500'}`}>
          <div className="font-semibold text-sm">{formatCurrency(displayData.pnl)}</div>
          <div className="text-xs opacity-75">{formatPercentage(displayData.pnl_percentage)}</div>
        </div>
      </div>

      {/* Triggers button */}
      <div className="mt-2">
        <button
          onClick={() => onOpenTriggers(position)}
          className="text-xs hover:text-yellow-400 transition-colors"
        >
          {counts ? (
            <span className="flex items-center gap-1">
              {counts.sl > 0 && (
                <span className="text-red-400">{counts.sl} SL</span>
              )}
              {counts.sl > 0 && counts.tp > 0 && (
                <span className="text-gray-500">&middot;</span>
              )}
              {counts.tp > 0 && (
                <span className="text-teal-400">{counts.tp} TP</span>
              )}
              {counts.sl === 0 && counts.tp === 0 && (
                <span className="text-gray-500">+ Add Trigger</span>
              )}
            </span>
          ) : (
            <span className="text-gray-500">+ Add Trigger</span>
          )}
        </button>
      </div>
    </div>
  );
});

/**
 * Individual position row with live P&L updates
 */
const PositionRow = memo(function PositionRow({
  position,
  isClosing,
  onClose,
  onOpenTriggers,
  triggerCounts,
}: {
  position: Position;
  isClosing: boolean;
  onClose: (positionId: string, symbol: string) => void;
  onOpenTriggers: (position: Position) => void;
  triggerCounts: Record<string, { sl: number; tp: number }>;
}) {
  // Get live position updates from WebSocket
  const livePosition = usePosition(position.symbol);

  // Get live market data for current price (more reliable than position updates)
  const fullSymbol = position.full_symbol || `${position.exchange || 'MCX'}:${position.symbol}`;
  const marketTick = useMarketData(fullSymbol);

  // Track previous price for visual feedback using ref to avoid state race conditions
  const prevPriceRef = useRef<number | null>(null);
  const [priceDirection, setPriceDirection] = useState<'up' | 'down' | null>(null);

  // Get current price from market data or position (for visual display only)
  const currentPrice = marketTick?.ltp ?? livePosition?.current_price ?? position.current_price;

  // Use position data for P&L (backend calculates with correct multiplier)
  // WebSocket position_update events provide accurate P&L updates
  const entryPrice = livePosition?.avg_price ?? position.avg_price;
  const quantity = livePosition?.quantity ?? position.quantity;
  const displayPnl = livePosition?.pnl ?? position.pnl;
  const displayPnlPercent = livePosition?.pnl_percentage ?? position.pnl_percentage;

  // Merge live data with API data
  const displayData = {
    ...position,
    quantity,
    avg_price: entryPrice,
    current_price: currentPrice,
    pnl: displayPnl,
    pnl_percentage: displayPnlPercent,
  };

  // Update price direction when price changes
  useEffect(() => {
    const prevPrice = prevPriceRef.current;
    if (prevPrice !== null && currentPrice !== prevPrice) {
      const direction = currentPrice > prevPrice ? 'up' : 'down';
      setPriceDirection(direction);
      // Reset direction after animation
      const timer = setTimeout(() => setPriceDirection(null), 600);
      prevPriceRef.current = currentPrice;
      return () => clearTimeout(timer);
    }
    prevPriceRef.current = currentPrice;
  }, [currentPrice]);

  const isProfitable = (displayData.pnl ?? 0) >= 0;
  const counts = triggerCounts[position.position_id];

  return (
    <tr className="hover:bg-gray-700/50 transition-colors">
      {/* Symbol */}
      <td className="px-6 py-4 whitespace-nowrap">
        <span className="font-semibold text-white">{position.symbol}</span>
      </td>

      {/* Side */}
      <td className="px-6 py-4 whitespace-nowrap">
        <div className="flex items-center gap-1">
          {position.side === 'LONG' ? (
            <>
              <TrendingUp className="w-4 h-4 text-teal-400" />
              <span className="text-teal-400 font-semibold text-sm">LONG</span>
            </>
          ) : (
            <>
              <TrendingDown className="w-4 h-4 text-red-500" />
              <span className="text-red-500 font-semibold text-sm">SHORT</span>
            </>
          )}
        </div>
      </td>

      {/* Quantity */}
      <td className="px-6 py-4 whitespace-nowrap">
        <span className={position.side === 'LONG' ? 'text-teal-400' : 'text-red-500'}>
          {displayData.quantity}
        </span>
      </td>

      {/* Avg Price */}
      <td className="px-6 py-4 whitespace-nowrap text-gray-400">
        {formatCurrency(displayData.avg_price, 2)}
      </td>

      {/* Current Price */}
      <td className="px-6 py-4 whitespace-nowrap">
        <span className={`font-semibold transition-colors duration-300 ${
          priceDirection === 'up' ? 'text-teal-400' :
          priceDirection === 'down' ? 'text-red-400' :
          'text-white'
        }`}>
          {formatCurrency(displayData.current_price, 2)}
        </span>
      </td>

      {/* P&L */}
      <td className="px-6 py-4 whitespace-nowrap">
        <div className={isProfitable ? 'text-teal-400' : 'text-red-500'}>
          <div className="font-semibold">{formatCurrency(displayData.pnl)}</div>
          <div className="text-xs">{formatPercentage(displayData.pnl_percentage)}</div>
        </div>
      </td>

      {/* Triggers */}
      <td className="px-6 py-4 whitespace-nowrap">
        <button
          onClick={() => onOpenTriggers(position)}
          className="text-xs hover:text-yellow-400 transition-colors"
        >
          {counts ? (
            <span className="flex items-center gap-1">
              {counts.sl > 0 && (
                <span className="text-red-400">{counts.sl} SL</span>
              )}
              {counts.sl > 0 && counts.tp > 0 && (
                <span className="text-gray-500">&middot;</span>
              )}
              {counts.tp > 0 && (
                <span className="text-teal-400">{counts.tp} TP</span>
              )}
              {counts.sl === 0 && counts.tp === 0 && (
                <span className="text-gray-500">+ Add</span>
              )}
            </span>
          ) : (
            <span className="text-gray-500">+ Add</span>
          )}
        </button>
      </td>

      {/* Type */}
      <td className="px-6 py-4 whitespace-nowrap">
        <span
          className={`px-2 py-1 text-xs rounded ${
            position.position_type === 'INTRADAY'
              ? 'bg-yellow-500/20 text-yellow-500'
              : 'bg-purple-500/20 text-purple-400'
          }`}
        >
          {position.position_type === 'INTRADAY' ? 'Intraday' : 'Carry Fwd'}
        </span>
      </td>

      {/* Actions */}
      <td className="px-6 py-4 whitespace-nowrap text-right">
        <div className="flex items-center justify-end gap-2">
          {/* Manage Triggers button */}
          <Button
            size="sm"
            variant="outline"
            onClick={() => onOpenTriggers(position)}
            className="border-yellow-500/50 text-yellow-400 hover:bg-yellow-500/20 hover:text-yellow-300 h-8 px-3"
          >
            <Shield className="w-3.5 h-3.5 mr-1" />
            Triggers
          </Button>
          {/* Close button */}
          <Button
            size="sm"
            variant="outline"
            onClick={() => onClose(position.position_id, position.symbol)}
            disabled={isClosing}
            className="border-red-500/50 text-red-400 hover:bg-red-500/20 hover:text-red-300 h-8 px-3"
          >
            {isClosing ? (
              <span className="animate-pulse">Closing...</span>
            ) : (
              <>
                <X className="w-3.5 h-3.5 mr-1" />
                Close
              </>
            )}
          </Button>
          {/* More options dropdown */}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                className="p-1.5 text-gray-400 hover:text-white hover:bg-gray-700 rounded transition-colors"
                title="More actions"
              >
                <MoreVertical className="w-4 h-4" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="bg-gray-800 border-gray-700 text-white min-w-[180px]">
              <DropdownMenuItem asChild>
                <Link
                  href={`/trade/${position.symbol}`}
                  className="flex items-center gap-2 hover:bg-gray-700 cursor-pointer px-2 py-1.5 text-sm"
                >
                  <ExternalLink className="w-4 h-4 text-blue-400" />
                  View Trade Page
                </Link>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </td>
    </tr>
  );
});

export default PositionsTable;
