'use client';

import { use, useEffect, useState } from 'react';
import { useWebSocket } from '@/hooks/useWebSocket';
import { getInstrument, getWatchlist, getCandles, type Instrument } from '@/lib/api/trading';
import AdvancedChart from '@/components/trading/AdvancedChart';
import PriceDisplay from '@/components/trading/PriceDisplay';
import OrderForm from '@/components/trading/OrderForm';
import PositionsTable from '@/components/trading/PositionsTable';
import OrderHistory from '@/components/trading/OrderHistory';
import WatchlistButton from '@/components/WatchlistButton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ArrowLeft, TrendingUp, TrendingDown, Minus } from 'lucide-react';
import { useMarketData } from '@/hooks/useWebSocket';
import { formatCurrency } from '@/lib/api/trading';
import Link from 'next/link';

/**
 * Trading page for a specific symbol
 *
 * Features:
 * - Real-time price chart
 * - Live price ticker
 * - Order placement form
 * - Positions table with live P&L
 * - Order history
 * - WebSocket connection for real-time updates
 *
 * @example
 * Navigate to: /trade/GOLD
 */
export default function TradePage({ params }: { params: Promise<{ symbol: string }> }) {
  const { symbol } = use(params);
  const [instrument, setInstrument] = useState<Instrument | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshKey, setRefreshKey] = useState(0);
  const [isInWatchlist, setIsInWatchlist] = useState(false);

  // Derive full symbol from instrument data for WebSocket subscriptions
  const fullSymbol = instrument?.full_symbol ||
                     (instrument ? `${instrument.exchange}:${instrument.symbol}` : symbol);

  // Connect to WebSocket and subscribe to symbol
  const { subscribe, unsubscribe, isConnected } = useWebSocket({
    autoConnect: true,
    onConnect: () => console.log('WebSocket connected'),
    onError: (error) => console.error('WebSocket error:', error),
  });

  // Load instrument data
  useEffect(() => {
    loadInstrument();
  }, [symbol]);

  // Check if symbol is in watchlist
  useEffect(() => {
    checkWatchlistStatus();
  }, [symbol]);

  const checkWatchlistStatus = async () => {
    const result = await getWatchlist();
    if (result.success && result.data) {
      const inWatchlist = result.data.some((item) => item.symbol === symbol);
      setIsInWatchlist(inWatchlist);
    }
  };

  // Subscribe to symbol on mount
  useEffect(() => {
    if (isConnected && fullSymbol) {
      subscribe(fullSymbol);
    }

    return () => {
      if (fullSymbol) {
        unsubscribe(fullSymbol);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fullSymbol, isConnected]);

  const loadInstrument = async () => {
    setLoading(true);
    const result = await getInstrument(symbol);

    if (result.success && result.data) {
      setInstrument(result.data);
    }

    setLoading(false);
  };

  const handleOrderPlaced = () => {
    // Trigger refresh of positions and orders
    setRefreshKey((prev) => prev + 1);
  };

  const handleWatchlistChange = (symbol: string, added: boolean) => {
    setIsInWatchlist(added);
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-gray-900 p-6">
        <div className="max-w-7xl mx-auto">
          <div className="animate-pulse space-y-6">
            <div className="h-12 bg-gray-800 rounded" />
            <div className="h-96 bg-gray-800 rounded" />
            <div className="grid grid-cols-3 gap-6">
              <div className="h-64 bg-gray-800 rounded" />
              <div className="h-64 bg-gray-800 rounded" />
              <div className="h-64 bg-gray-800 rounded" />
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (!instrument) {
    return (
      <div className="min-h-screen bg-gray-900 p-6">
        <div className="max-w-7xl mx-auto">
          <div className="bg-gray-800 rounded-lg p-8 text-center">
            <h2 className="text-2xl font-bold text-white mb-4">Instrument Not Found</h2>
            <p className="text-gray-400 mb-6">
              The symbol &ldquo;{symbol}&rdquo; is not available for trading.
            </p>
            <Link
              href="/trade"
              className="inline-flex items-center gap-2 px-6 py-3 bg-yellow-500 hover:bg-yellow-400 text-gray-900 font-medium rounded-lg transition-colors"
            >
              <ArrowLeft className="w-5 h-5" />
              Back to Markets
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gray-900">
      {/* Header */}
      <div className="bg-gray-900 border-b border-gray-700/50">
        <div className="px-3 py-3 md:px-6 md:py-5">
          <div className="flex items-center justify-between">
            {/* Left: Back + Instrument Info */}
            <div className="flex items-center gap-2 md:gap-5 min-w-0">
              <Link
                href="/trade"
                className="p-2 text-gray-400 hover:text-white hover:bg-gray-800/80 rounded-xl transition-all duration-200 shrink-0"
              >
                <ArrowLeft className="w-4 h-4 md:w-5 md:h-5" />
              </Link>

              <div className="flex items-center gap-2 md:gap-4 min-w-0">
                {/* Exchange Badge */}
                <div className={`w-9 h-9 md:w-12 md:h-12 rounded-xl flex items-center justify-center font-bold text-xs md:text-sm shrink-0 ${
                  instrument.exchange === 'MCX'
                    ? 'bg-gradient-to-br from-amber-500/20 to-orange-600/20 text-amber-400 border border-amber-500/30'
                    : 'bg-gradient-to-br from-blue-500/20 to-indigo-600/20 text-blue-400 border border-blue-500/30'
                }`}>
                  {instrument.exchange}
                </div>

                {/* Instrument Details */}
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <h1 className="text-base md:text-xl font-bold text-white tracking-tight truncate">
                      {instrument.name}
                    </h1>
                    <WatchlistButton
                      symbol={instrument.symbol}
                      exchange={instrument.exchange}
                      isInWatchlist={isInWatchlist}
                      onWatchlistChange={handleWatchlistChange}
                    />
                  </div>
                  <div className="flex items-center gap-2 mt-0.5">
                    <span className="text-xs text-gray-500 font-medium uppercase tracking-wider">
                      {instrument.symbol}
                    </span>
                    <span className="w-1 h-1 rounded-full bg-gray-600" />
                    <span className="text-xs text-gray-500">
                      Lot: <span className="text-gray-400 font-medium">{instrument.lot_size}</span>
                    </span>
                    <span className="w-1 h-1 rounded-full bg-gray-600" />
                    <span className="text-xs text-gray-500">
                      Tick: <span className="text-gray-400 font-medium">{instrument.tick_size}</span>
                    </span>
                  </div>
                </div>
              </div>
            </div>

            {/* Right: Connection Status */}
            <div className="flex items-center shrink-0 ml-2">
              <div className={`flex items-center gap-1.5 px-2.5 py-1 md:px-3 md:py-1.5 rounded-full text-xs font-medium ${
                isConnected
                  ? 'bg-teal-500/10 text-teal-400 border border-teal-500/20'
                  : 'bg-red-500/10 text-red-400 border border-red-500/20'
              }`}>
                <div className={`w-1.5 h-1.5 rounded-full ${
                  isConnected ? 'bg-teal-400 animate-pulse' : 'bg-red-500'
                }`} />
                {isConnected ? 'Live' : 'Offline'}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Main Content */}
      <div className="px-3 py-3 md:px-6 md:py-4 space-y-4">
        {/* Mobile Compact Price Bar */}
        <MobilePriceBar symbol={fullSymbol} isConnected={isConnected} />

        {/* Chart (70%) and PriceDisplay (30%) */}
        <div className="grid grid-cols-1 lg:grid-cols-10 gap-4">
          {/* Chart - 70% width */}
          <div className="lg:col-span-7">
            <div className="-mx-3 md:mx-0 bg-gray-800 md:rounded-lg md:border md:border-gray-700">
              <AdvancedChart symbol={fullSymbol} height={600} initialInterval="1d" />
            </div>
          </div>

          {/* PriceDisplay - 30% width (vertical), hidden on mobile */}
          <div className="hidden lg:block lg:col-span-3">
            <div className="bg-gray-700/50 rounded-lg p-4 border border-gray-600 h-full">
              <PriceDisplay
                symbol={fullSymbol}
                showDetails
                size="md"
                instrument={instrument || undefined}
              />
            </div>
          </div>
        </div>

        {/* OrderForm - Full Width (horizontal) */}
        <div className="w-full">
          <OrderForm
            symbol={symbol}
            fullSymbol={fullSymbol}
            onOrderPlaced={handleOrderPlaced}
          />
        </div>

        {/* Positions and Orders Tabs */}
        <Tabs defaultValue="positions" className="w-full">
          <TabsList className="bg-gray-800 border-b border-gray-600">
            <TabsTrigger
              value="positions"
              className="data-[state=active]:bg-gray-700 data-[state=active]:text-yellow-500"
            >
              Positions
            </TabsTrigger>
            <TabsTrigger
              value="orders"
              className="data-[state=active]:bg-gray-700 data-[state=active]:text-yellow-500"
            >
              Orders
            </TabsTrigger>
            <TabsTrigger
              value="info"
              className="data-[state=active]:bg-gray-700 data-[state=active]:text-yellow-500"
            >
              Info
            </TabsTrigger>
          </TabsList>

          <TabsContent value="positions" className="mt-6">
            <PositionsTable onPositionClosed={handleOrderPlaced} refreshTrigger={refreshKey} />
          </TabsContent>

          <TabsContent value="orders" className="mt-6">
            <OrderHistory onOrderCancelled={handleOrderPlaced} refreshTrigger={refreshKey} />
          </TabsContent>

          <TabsContent value="info" className="mt-6">
            <div className="bg-gray-800 rounded-lg p-6 border border-gray-600">
              <h3 className="text-lg font-semibold text-white mb-4">Instrument Details</h3>
              <dl className="grid grid-cols-2 gap-4">
                <div>
                  <dt className="text-sm text-gray-400">Symbol</dt>
                  <dd className="text-white font-medium">{instrument.symbol}</dd>
                </div>
                <div>
                  <dt className="text-sm text-gray-400">Name</dt>
                  <dd className="text-white font-medium">{instrument.name}</dd>
                </div>
                <div>
                  <dt className="text-sm text-gray-400">Exchange</dt>
                  <dd className="text-white font-medium">{instrument.exchange}</dd>
                </div>
                <div>
                  <dt className="text-sm text-gray-400">Token</dt>
                  <dd className="text-white font-medium">{instrument.token}</dd>
                </div>
                <div>
                  <dt className="text-sm text-gray-400">Lot Size</dt>
                  <dd className="text-white font-medium">{instrument.lot_size}</dd>
                </div>
                <div>
                  <dt className="text-sm text-gray-400">Tick Size</dt>
                  <dd className="text-white font-medium">{instrument.tick_size}</dd>
                </div>
                {instrument.exchange === 'MCX' ? (
                  <div>
                    <dt className="text-sm text-gray-400">Contract Size</dt>
                    <dd className="text-white font-medium">
                      {(() => {
                        const m = instrument.multiplier || 1;
                        const sym = instrument.symbol?.toUpperCase() || '';
                        if (sym.startsWith('GOLD')) {
                          const grams = sym === 'GOLDPETAL' ? m : m * 10;
                          return grams >= 1000 ? `${grams / 1000} kg` : `${grams} g`;
                        }
                        if (sym.startsWith('SILVER')) return `${m} kg`;
                        if (sym.includes('CRUDE')) return `${m} bbl`;
                        if (sym.includes('NATURAL')) return `${m} mmBtu`;
                        if (m >= 1000) return `${m / 1000} MT`;
                        return `${m} kg`;
                      })()}
                    </dd>
                  </div>
                ) : (
                  <div>
                    <dt className="text-sm text-gray-400">Qty/Lot</dt>
                    <dd className="text-white font-medium">{instrument.multiplier} shares</dd>
                  </div>
                )}
                <div>
                  <dt className="text-sm text-gray-400">Intraday Margin</dt>
                  <dd className="text-white font-medium">
                    {instrument.intraday_margin_percentage}%
                  </dd>
                </div>
                <div>
                  <dt className="text-sm text-gray-400">Carry Forward Margin</dt>
                  <dd className="text-white font-medium">
                    {instrument.carry_forward_margin_percentage}%
                  </dd>
                </div>
              </dl>
            </div>
          </TabsContent>
        </Tabs>
      </div>
    </div>
  );
}

/**
 * Compact price display for mobile - shows only essential info
 */
function MobilePriceBar({ symbol, isConnected }: { symbol: string; isConnected: boolean }) {
  const liveTick = useMarketData(symbol);
  const [historicalData, setHistoricalData] = useState<{
    ltp: number; open?: number; high?: number; low?: number; close?: number;
  } | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  // Fallback to historical candle data when no live tick (e.g. market closed)
  useEffect(() => {
    if (liveTick) {
      setHistoricalData(null);
      setIsLoading(false);
      return;
    }
    if (historicalData) return; // Already fetched

    const fetchLastClose = async () => {
      try {
        const toDate = new Date();
        const fromDate = new Date();
        fromDate.setDate(fromDate.getDate() - 10);

        const result = await getCandles(symbol, '1d', fromDate.toISOString(), toDate.toISOString());
        if (result.success && result.data) {
          const candles = (result.data as any).candles || result.data;
          if (candles && candles.length > 0) {
            const lastCandle = candles[candles.length - 1];
            setHistoricalData({
              ltp: lastCandle.close,
              open: lastCandle.open,
              high: lastCandle.high,
              low: lastCandle.low,
              close: lastCandle.close,
            });
          }
        }
      } catch (error) {
        console.error('Failed to fetch historical data for mobile price bar:', error);
      } finally {
        setIsLoading(false);
      }
    };

    setIsLoading(true);
    fetchLastClose();
  }, [symbol, liveTick]);

  const tick = liveTick || historicalData;

  if (!tick) {
    return (
      <div className="lg:hidden bg-gray-800/50 rounded-lg p-3 border border-gray-700/50">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            {isLoading ? (
              <>
                <div className="w-4 h-4 border-2 border-gray-500 border-t-transparent rounded-full animate-spin" />
                <span className="text-gray-400 text-sm">Loading price...</span>
              </>
            ) : (
              <span className="text-gray-500 text-sm">Price data unavailable</span>
            )}
          </div>
        </div>
      </div>
    );
  }

  const change = tick.open ? tick.ltp - tick.open : 0;
  const changePercentage = tick.open && tick.open !== 0 ? (change / tick.open) * 100 : 0;
  const trend = change > 0 ? 'up' : change < 0 ? 'down' : 'neutral';

  return (
    <div className="lg:hidden bg-gray-800/50 rounded-lg p-3 border border-gray-700/50 space-y-2">
      {/* Row 1: Price, Change, Live indicator */}
      <div className="flex items-center justify-between">
        {/* Price and Change */}
        <div className="flex items-center gap-3">
          <span className="text-xl font-bold text-white">
            {formatCurrency(tick.ltp, 2)}
          </span>
          <div
            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium ${
              trend === 'up' ? 'bg-teal-500/20 text-teal-400' :
              trend === 'down' ? 'bg-red-500/20 text-red-400' :
              'bg-gray-500/20 text-gray-400'
            }`}
          >
            {trend === 'up' ? <TrendingUp className="w-3 h-3" /> :
             trend === 'down' ? <TrendingDown className="w-3 h-3" /> :
             <Minus className="w-3 h-3" />}
            <span>{trend === 'up' ? '+' : ''}{changePercentage.toFixed(2)}%</span>
          </div>
        </div>

        {/* Live / Market Closed indicator */}
        <div className={`flex items-center gap-1.5 text-xs ${
          liveTick ? 'text-teal-400' : !isConnected ? 'text-gray-500' : 'text-amber-500'
        }`}>
          <div className={`w-1.5 h-1.5 rounded-full ${
            liveTick ? 'bg-teal-400 animate-pulse' : !isConnected ? 'bg-gray-500' : 'bg-amber-500'
          }`} />
          {liveTick ? 'Live' : !isConnected ? 'Offline' : 'Last Close'}
        </div>
      </div>

      {/* Row 2: OHLC values */}
      <div className="flex items-center justify-between text-xs">
        <div className="flex items-center gap-3">
          <span>
            <span className="text-gray-500">O:</span>{' '}
            <span className="text-gray-300">{tick.open ? formatCurrency(tick.open, 2) : '—'}</span>
          </span>
          <span>
            <span className="text-gray-500">H:</span>{' '}
            <span className="text-teal-400">{tick.high ? formatCurrency(tick.high, 2) : '—'}</span>
          </span>
          <span>
            <span className="text-gray-500">L:</span>{' '}
            <span className="text-red-400">{tick.low ? formatCurrency(tick.low, 2) : '—'}</span>
          </span>
          <span>
            <span className="text-gray-500">C:</span>{' '}
            <span className={trend === 'down' ? 'text-red-400' : 'text-teal-400'}>
              {tick.close ? formatCurrency(tick.close, 2) : '—'}
            </span>
          </span>
        </div>
      </div>
    </div>
  );
}
