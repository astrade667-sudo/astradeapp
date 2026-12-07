'use client';

import { useEffect, useState, useMemo } from 'react';
import Link from 'next/link';
import { useWebSocket, useWebSocketStore } from '@/hooks/useWebSocket';
import { getPositions, getWalletBalance, closeAllPositions, formatCurrency, type Position } from '@/lib/api/trading';
import PositionsTable from '@/components/trading/PositionsTable';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { TrendingUp, TrendingDown, Wallet, DollarSign, ChevronDown, Activity, RefreshCw, AlertTriangle, X } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { toast } from 'sonner';

export default function PositionsPage() {
  const [positions, setPositions] = useState<Position[]>([]);
  const [balance, setBalance] = useState<{
    equity: number;
    free_margin: number;
    margin_used: number;
    wallet_balance: number;
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshKey, setRefreshKey] = useState(0);
  const [isBulkClosing, setIsBulkClosing] = useState(false);
  const [showCloseMenu, setShowCloseMenu] = useState(false);
  const [confirmBulkClose, setConfirmBulkClose] = useState<'all' | 'profit' | 'loss' | null>(null);

  const { subscribe, unsubscribe, isConnected } = useWebSocket({ autoConnect: true });
  const marketData = useWebSocketStore((state) => state.marketData);
  const wsPositions = useWebSocketStore((state) => state.positions);
  const [isRefreshing, setIsRefreshing] = useState(false);

  useEffect(() => {
    loadData();
  }, [refreshKey]);

  // Subscribe to market data for all position symbols (with full symbol format)
  useEffect(() => {
    if (isConnected && positions.length > 0) {
      positions.forEach((pos) => {
        const fullSymbol = pos.full_symbol || `${pos.exchange || 'MCX'}:${pos.symbol}`;
        subscribe(fullSymbol);
      });
      return () => {
        positions.forEach((pos) => {
          const fullSymbol = pos.full_symbol || `${pos.exchange || 'MCX'}:${pos.symbol}`;
          unsubscribe(fullSymbol);
        });
      };
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isConnected, positions]);

  // Calculate total P&L from live WebSocket position data
  const livePnLData = useMemo(() => {
    let totalPnL = 0;
    let profitableCount = 0;
    let losingCount = 0;

    positions.forEach((pos) => {
      // Use live WebSocket P&L if available, otherwise fall back to API data
      const livePos = wsPositions[pos.symbol];
      const pnl = livePos?.pnl ?? pos.pnl ?? 0;

      totalPnL += pnl;
      if (pnl > 0) profitableCount++;
      else if (pnl < 0) losingCount++;
    });

    return { totalPnL, profitableCount, losingCount };
  }, [positions, wsPositions]);

  const loadData = async () => {
    setLoading(true);
    const [positionsResult, balanceResult] = await Promise.all([
      getPositions(),
      getWalletBalance(),
    ]);
    if (positionsResult.success && positionsResult.data) {
      setPositions(positionsResult.data);
    }
    if (balanceResult.success && balanceResult.data) {
      setBalance(balanceResult.data);
    }
    setLoading(false);
  };

  const handlePositionClosed = () => setRefreshKey((prev) => prev + 1);

  const handleRefresh = async () => {
    setIsRefreshing(true);
    await loadData();
    setIsRefreshing(false);
  };

  const handleCloseAll = (filter: 'all' | 'profit' | 'loss') => {
    setShowCloseMenu(false);
    setConfirmBulkClose(filter);
  };

  const executeBulkClose = async () => {
    if (!confirmBulkClose) return;

    setIsBulkClosing(true);
    setConfirmBulkClose(null);
    const result = await closeAllPositions(confirmBulkClose);
    setIsBulkClosing(false);

    if (result.success && result.data) {
      toast.success(`Closed ${result.data.closed_count} position${result.data.closed_count !== 1 ? 's' : ''}`, {
        description: result.data.failed_count > 0 ? `${result.data.failed_count} failed` : undefined,
      });
      setRefreshKey((prev) => prev + 1);
    } else {
      toast.error('Failed to close positions', { description: result.error });
    }
  };

  // Get positions to close based on filter
  const getPositionsToClose = (filter: 'all' | 'profit' | 'loss') => {
    if (filter === 'all') return positions;
    if (filter === 'profit') return positions.filter(p => (wsPositions[p.symbol]?.pnl ?? p.pnl ?? 0) > 0);
    return positions.filter(p => (wsPositions[p.symbol]?.pnl ?? p.pnl ?? 0) < 0);
  };

  const intradayPositions = positions.filter((p) => p.position_type === 'INTRADAY');
  const carryForwardPositions = positions.filter((p) => p.position_type === 'CARRY_FORWARD');
  // Use live P&L data calculated from market ticks
  const totalPnL = livePnLData.totalPnL;
  const totalMargin = positions.reduce((sum, pos) => sum + pos.margin_used, 0);
  const profitableCount = livePnLData.profitableCount;
  const losingCount = livePnLData.losingCount;

  if (loading) {
    return (
      <div className="space-y-6">
        <div className="animate-pulse space-y-6">
          <div className="h-10 bg-gray-800 rounded w-48" />
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="h-28 bg-gray-800 rounded-lg border border-gray-700" />
            ))}
          </div>
          <div className="h-80 bg-gray-800 rounded-lg border border-gray-700" />
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl md:text-3xl font-bold text-gray-100 flex items-center gap-2">
            <Activity className="w-7 h-7 text-yellow-400" />
            Positions
          </h1>
          <p className="text-gray-400 text-sm mt-1">
            {positions.length} open position{positions.length !== 1 ? 's' : ''} • Real-time P&L
          </p>
        </div>

        <div className="flex items-center gap-3">
          {/* Live / Disconnected indicator */}
          <div className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium border ${
            isConnected
              ? 'bg-teal-500/10 text-teal-400 border-teal-500/30'
              : 'bg-red-500/10 text-red-400 border-red-500/30'
          }`}>
            <span className={`w-1.5 h-1.5 rounded-full ${isConnected ? 'bg-teal-400 animate-pulse' : 'bg-red-400'}`} />
            {isConnected ? 'Live' : 'Disconnected'}
          </div>

          {/* Refresh button */}
          <button
            onClick={handleRefresh}
            disabled={isRefreshing}
            className="flex items-center gap-2 px-4 py-2 bg-gray-700 hover:bg-gray-600 border border-gray-600 text-gray-300 text-sm font-medium rounded-lg transition-colors disabled:opacity-50"
            title="Refresh positions"
          >
            <RefreshCw className={`w-4 h-4 ${isRefreshing ? 'animate-spin' : ''}`} />
            {isRefreshing ? 'Refreshing...' : 'Refresh'}
          </button>

          {/* Bulk close dropdown */}
          {positions.length > 0 && (
            <div className="relative">
              <button
                onClick={() => setShowCloseMenu((v) => !v)}
                disabled={isBulkClosing}
                className="flex items-center gap-2 px-4 py-2 bg-red-500/10 hover:bg-red-500/20 border border-red-500/30 text-red-400 text-sm font-medium rounded-lg transition-colors disabled:opacity-50"
              >
                {isBulkClosing ? 'Closing...' : 'Close Positions'}
                <ChevronDown className="w-4 h-4" />
              </button>
              {showCloseMenu && (
                <>
                  <div className="fixed inset-0 z-10" onClick={() => setShowCloseMenu(false)} />
                  <div className="absolute right-0 top-full mt-1 z-20 bg-gray-800 border border-gray-600 rounded-lg shadow-xl overflow-hidden min-w-[200px]">
                    <button
                      onClick={() => handleCloseAll('all')}
                      className="w-full text-left px-4 py-2.5 text-sm text-gray-100 hover:bg-gray-700 transition-colors"
                    >
                      Close All Positions
                    </button>
                    <button
                      onClick={() => handleCloseAll('profit')}
                      className="w-full text-left px-4 py-2.5 text-sm text-teal-400 hover:bg-gray-700 transition-colors"
                    >
                      Close Profitable Only
                    </button>
                    <button
                      onClick={() => handleCloseAll('loss')}
                      className="w-full text-left px-4 py-2.5 text-sm text-red-400 hover:bg-gray-700 transition-colors"
                    >
                      Close Losing Only
                    </button>
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Summary Cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        {/* Total P&L */}
        <div className="bg-gray-800 border border-gray-600 rounded-lg p-4">
          <div className="flex items-center justify-between mb-3">
            <p className="text-xs text-gray-400 font-medium">Total P&L</p>
            {totalPnL >= 0
              ? <TrendingUp className="w-4 h-4 text-teal-400" />
              : <TrendingDown className="w-4 h-4 text-red-400" />
            }
          </div>
          <p className={`text-xl font-bold ${totalPnL >= 0 ? 'text-teal-400' : 'text-red-400'}`}>
            {formatCurrency(totalPnL)}
          </p>
          <p className="text-xs text-gray-500 mt-1">
            {profitableCount} profitable • {losingCount} losing
          </p>
        </div>

        {/* Margin Used */}
        <div className="bg-gray-800 border border-gray-600 rounded-lg p-4">
          <div className="flex items-center justify-between mb-3">
            <p className="text-xs text-gray-400 font-medium">Margin Used</p>
            <Wallet className="w-4 h-4 text-yellow-400" />
          </div>
          <p className="text-xl font-bold text-gray-100">{formatCurrency(totalMargin)}</p>
          {balance && balance.equity > 0 && (
            <p className="text-xs text-gray-500 mt-1">
              {((totalMargin / balance.equity) * 100).toFixed(1)}% of equity
            </p>
          )}
        </div>

        {/* Free Margin */}
        <div className="bg-gray-800 border border-gray-600 rounded-lg p-4">
          <div className="flex items-center justify-between mb-3">
            <p className="text-xs text-gray-400 font-medium">Free Margin</p>
            <DollarSign className="w-4 h-4 text-teal-400" />
          </div>
          <p className={`text-xl font-bold ${balance && balance.free_margin < 0 ? 'text-red-400' : 'text-gray-100'}`}>
            {balance ? formatCurrency(balance.free_margin) : '—'}
          </p>
          <p className="text-xs text-gray-500 mt-1">Equity − margin used</p>
        </div>

        {/* Equity */}
        <div className="bg-gray-800 border border-gray-600 rounded-lg p-4">
          <div className="flex items-center justify-between mb-3">
            <p className="text-xs text-gray-400 font-medium">Equity</p>
            <Activity className="w-4 h-4 text-yellow-400" />
          </div>
          <p className="text-xl font-bold text-gray-100">
            {balance ? formatCurrency(balance.equity) : '—'}
          </p>
          <p className="text-xs text-gray-500 mt-1">Balance + unrealized P&L</p>
        </div>
      </div>

      {/* Positions Table / Empty State */}
      {positions.length === 0 ? (
        <div className="bg-gray-800 border border-gray-600 rounded-lg p-12 text-center">
          <TrendingUp className="w-16 h-16 mx-auto mb-4 text-gray-600" />
          <h3 className="text-lg font-semibold text-gray-100 mb-2">No Open Positions</h3>
          <p className="text-gray-400 mb-6">
            Start trading to see your positions here with real-time P&L updates.
          </p>
          <Link
            href="/trade"
            className="inline-flex items-center gap-2 px-6 py-3 bg-yellow-400 hover:bg-yellow-500 text-gray-900 font-semibold rounded-lg transition-colors"
          >
            <TrendingUp className="w-4 h-4" />
            Browse Markets
          </Link>
        </div>
      ) : (
        <Tabs defaultValue="all" className="space-y-4">
          <TabsList className="bg-gray-800 border border-gray-600 p-1">
            <TabsTrigger
              value="all"
              className="data-[state=active]:bg-yellow-400 data-[state=active]:text-gray-900"
            >
              All Positions ({positions.length})
            </TabsTrigger>
            <TabsTrigger
              value="intraday"
              className="data-[state=active]:bg-yellow-400 data-[state=active]:text-gray-900"
            >
              Intraday ({intradayPositions.length})
            </TabsTrigger>
            <TabsTrigger
              value="carry_forward"
              className="data-[state=active]:bg-yellow-400 data-[state=active]:text-gray-900"
            >
              Carry Forward ({carryForwardPositions.length})
            </TabsTrigger>
          </TabsList>

          <TabsContent value="all">
            <PositionsTable key={`all-${refreshKey}`} onPositionClosed={handlePositionClosed} />
          </TabsContent>
          <TabsContent value="intraday">
            <PositionsTable
              key={`intraday-${refreshKey}`}
              positionType="INTRADAY"
              onPositionClosed={handlePositionClosed}
            />
          </TabsContent>
          <TabsContent value="carry_forward">
            <PositionsTable
              key={`carry-${refreshKey}`}
              positionType="CARRY_FORWARD"
              onPositionClosed={handlePositionClosed}
            />
          </TabsContent>
        </Tabs>
      )}

      {/* Bulk Close Confirmation Modal */}
      <Dialog open={!!confirmBulkClose} onOpenChange={(open) => !open && setConfirmBulkClose(null)}>
        <DialogContent className="bg-gray-900 border-gray-700 text-white sm:max-w-md" showCloseButton={false}>
          <DialogHeader>
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-full bg-red-500/20">
                <AlertTriangle className="h-5 w-5 text-red-400" />
              </div>
              <div>
                <DialogTitle className="text-white">
                  {confirmBulkClose === 'all' && 'Close All Positions'}
                  {confirmBulkClose === 'profit' && 'Close Profitable Positions'}
                  {confirmBulkClose === 'loss' && 'Close Losing Positions'}
                </DialogTitle>
                <DialogDescription className="text-gray-400">
                  This action cannot be undone.
                </DialogDescription>
              </div>
            </div>
          </DialogHeader>

          {confirmBulkClose && (
            <div className="mt-4 space-y-4">
              {/* Positions Summary */}
              <div className="bg-gray-800/50 rounded-lg p-4 space-y-3">
                {(() => {
                  const positionsToClose = getPositionsToClose(confirmBulkClose);
                  const totalPnlToClose = positionsToClose.reduce((sum, p) => sum + (wsPositions[p.symbol]?.pnl ?? p.pnl ?? 0), 0);
                  const totalMarginToRelease = positionsToClose.reduce((sum, p) => sum + (p.margin_used ?? 0), 0);

                  return (
                    <>
                      <div className="flex items-center justify-between">
                        <span className="text-gray-400 text-sm">Positions to close</span>
                        <span className="font-semibold text-white">{positionsToClose.length}</span>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-gray-400 text-sm">Total P&L</span>
                        <span className={`font-semibold ${totalPnlToClose >= 0 ? 'text-teal-400' : 'text-red-500'}`}>
                          {formatCurrency(totalPnlToClose)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-gray-400 text-sm">Margin to release</span>
                        <span className="text-white">{formatCurrency(totalMarginToRelease)}</span>
                      </div>
                      {positionsToClose.length > 0 && (
                        <div className="border-t border-gray-700 pt-3">
                          <p className="text-gray-400 text-xs mb-2">Symbols:</p>
                          <div className="flex flex-wrap gap-1">
                            {positionsToClose.map((p) => (
                              <span key={p.position_id} className="px-2 py-0.5 bg-gray-700 rounded text-xs text-gray-300">
                                {p.symbol}
                              </span>
                            ))}
                          </div>
                        </div>
                      )}
                    </>
                  );
                })()}
              </div>

              <p className="text-sm text-gray-400">
                Are you sure you want to close {confirmBulkClose === 'all' ? 'all' : confirmBulkClose === 'profit' ? 'all profitable' : 'all losing'} positions at market price?
              </p>
            </div>
          )}

          <DialogFooter className="mt-4 gap-2 sm:gap-2">
            <Button
              variant="outline"
              onClick={() => setConfirmBulkClose(null)}
              className="border-gray-600 hover:bg-gray-800 text-gray-300"
            >
              Cancel
            </Button>
            <Button
              onClick={executeBulkClose}
              disabled={isBulkClosing}
              className="bg-red-500 hover:bg-red-600 text-white"
            >
              <X className="w-4 h-4 mr-2" />
              {isBulkClosing ? 'Closing...' : 'Close Positions'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
