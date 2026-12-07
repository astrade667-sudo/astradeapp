'use client';

import { useEffect, useState, memo } from 'react';
import { useMarketData } from '@/hooks/useWebSocket';
import { formatCurrency, formatPercentage, getCandles, type Instrument } from '@/lib/api/trading';
import {
  ArrowUp,
  ArrowDown,
  Minus,
  Clock,
  TrendingUp,
  TrendingDown,
  Activity,
  Calendar,
  Zap,
  BarChart3
} from 'lucide-react';

interface PriceDisplayProps {
  symbol: string;
  showDetails?: boolean;
  size?: 'sm' | 'md' | 'lg';
  instrument?: Instrument;
}

export const PriceDisplay = memo(function PriceDisplay({ symbol, showDetails = false, size = 'md', instrument }: PriceDisplayProps) {
  const liveTick = useMarketData(symbol);
  const [historicalData, setHistoricalData] = useState<any>(null);
  const [isMarketOpen, setIsMarketOpen] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [prevPrice, setPrevPrice] = useState<number | null>(null);
  const [priceFlash, setPriceFlash] = useState<'up' | 'down' | null>(null);

  const tick = liveTick || historicalData;

  useEffect(() => {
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
              timestamp: lastCandle.timestamp,
            });
          }
        }
        setIsLoading(false);
      } catch (error) {
        console.error('Failed to fetch historical data:', error);
        setIsLoading(false);
      }
    };

    if (liveTick) {
      setIsMarketOpen(true);
      setHistoricalData(null);
      setIsLoading(false);
    } else if (!historicalData) {
      setIsLoading(true);
      fetchLastClose();
    }
  }, [symbol, liveTick]);

  const change = tick && tick.open ? tick.ltp - tick.open : 0;
  const changePercentage = tick && tick.open && tick.open !== 0 ? (change / tick.open) * 100 : 0;
  const trend = change > 0 ? 'up' : change < 0 ? 'down' : 'neutral';

  useEffect(() => {
    if (tick && prevPrice !== null && tick.ltp !== prevPrice) {
      setPriceFlash(tick.ltp > prevPrice ? 'up' : 'down');
      const timer = setTimeout(() => setPriceFlash(null), 300);
      return () => clearTimeout(timer);
    }
    if (tick) setPrevPrice(tick.ltp);
  }, [tick?.ltp]);

  if (!tick) {
    return (
      <div className="space-y-4 p-4">
        <div className="flex items-center gap-2 text-teal-400 text-sm">
          <div className="w-4 h-4 border-2 border-teal-400 border-t-transparent rounded-full animate-spin" />
          <span>{isLoading ? 'Connecting to market...' : 'Loading...'}</span>
        </div>
        <div className="animate-pulse space-y-3">
          <div className="h-10 bg-gray-700/50 rounded-lg" />
          <div className="h-6 bg-gray-700/50 rounded-lg w-2/3" />
          <div className="grid grid-cols-2 gap-2">
            <div className="h-16 bg-gray-700/50 rounded-lg" />
            <div className="h-16 bg-gray-700/50 rounded-lg" />
            <div className="h-16 bg-gray-700/50 rounded-lg" />
            <div className="h-16 bg-gray-700/50 rounded-lg" />
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="h-full flex flex-col">
      {/* Status indicator */}
      <div className="flex items-center justify-between mb-3">
        {liveTick ? (
          <div className="flex items-center gap-2">
            <div className="relative">
              <div className="w-2.5 h-2.5 bg-teal-500 rounded-full" />
              <div className="absolute inset-0 w-2.5 h-2.5 bg-teal-500 rounded-full animate-ping" />
            </div>
            <span className="text-teal-400 text-sm font-medium">Live</span>
          </div>
        ) : (
          <div className="flex items-center gap-2 text-amber-500">
            <Clock className="w-4 h-4" />
            <span className="text-sm">Market Closed</span>
          </div>
        )}
        <Activity className="w-4 h-4 text-gray-500" />
      </div>

      {/* Main price */}
      <div className="mb-4">
        <div
          className={`text-3xl font-bold tracking-tight transition-colors duration-200 ${
            priceFlash === 'up' ? 'text-teal-400' :
            priceFlash === 'down' ? 'text-red-400' :
            'text-white'
          }`}
        >
          {formatCurrency(tick.ltp, 2)}
        </div>

        {/* Change badge */}
        <div className="flex items-center gap-2 mt-2">
          <div
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-sm font-medium ${
              trend === 'up' ? 'bg-teal-500/20 text-teal-400' :
              trend === 'down' ? 'bg-red-500/20 text-red-400' :
              'bg-gray-500/20 text-gray-400'
            }`}
          >
            {trend === 'up' ? <TrendingUp className="w-3.5 h-3.5" /> :
             trend === 'down' ? <TrendingDown className="w-3.5 h-3.5" /> :
             <Minus className="w-3.5 h-3.5" />}
            <span>{trend === 'up' ? '+' : ''}{formatCurrency(change, 2)}</span>
            <span className="opacity-75">({formatPercentage(changePercentage)})</span>
          </div>
        </div>
      </div>

      {/* OHLC Grid */}
      {showDetails && (
        <div className="flex-1 space-y-3">
          {/* Day's Range */}
          <div className="bg-gray-800/50 rounded-xl p-3 border border-gray-700/50">
            <div className="flex items-center justify-between text-xs text-gray-400 mb-2">
              <span>Day's Range</span>
              <BarChart3 className="w-3.5 h-3.5" />
            </div>
            <div className="flex items-center justify-between">
              <div className="text-center">
                <div className="text-xs text-gray-500 mb-0.5">Low</div>
                <div className="text-red-400 font-semibold">
                  {tick.low ? formatCurrency(tick.low, 2) : '—'}
                </div>
              </div>

              {/* Range bar */}
              <div className="flex-1 mx-3 relative">
                <div className="h-1.5 bg-gradient-to-r from-red-500/30 via-gray-600 to-teal-500/30 rounded-full" />
                {tick.low && tick.high && tick.ltp && (
                  <div
                    className="absolute top-1/2 -translate-y-1/2 w-2 h-2 bg-white rounded-full shadow-lg"
                    style={{
                      left: `${((tick.ltp - tick.low) / (tick.high - tick.low)) * 100}%`,
                      transform: 'translate(-50%, -50%)'
                    }}
                  />
                )}
              </div>

              <div className="text-center">
                <div className="text-xs text-gray-500 mb-0.5">High</div>
                <div className="text-teal-400 font-semibold">
                  {tick.high ? formatCurrency(tick.high, 2) : '—'}
                </div>
              </div>
            </div>
          </div>

          {/* Stats Grid */}
          <div className="grid grid-cols-2 gap-2">
            {/* Open */}
            <div className="bg-gray-800/50 rounded-xl p-3 border border-gray-700/50 hover:border-gray-600/50 transition-colors">
              <div className="flex items-center gap-2 text-gray-400 text-xs mb-1">
                <div className="w-1.5 h-1.5 rounded-full bg-blue-400" />
                Open
              </div>
              <div className="text-white font-semibold">
                {tick.open ? formatCurrency(tick.open, 2) : '—'}
              </div>
            </div>

            {/* Prev Close */}
            <div className="bg-gray-800/50 rounded-xl p-3 border border-gray-700/50 hover:border-gray-600/50 transition-colors">
              <div className="flex items-center gap-2 text-gray-400 text-xs mb-1">
                <div className="w-1.5 h-1.5 rounded-full bg-purple-400" />
                Prev Close
              </div>
              <div className="text-white font-semibold">
                {tick.close ? formatCurrency(tick.close, 2) : '—'}
              </div>
            </div>

            {/* Volume */}
            {tick.volume !== undefined && tick.volume > 0 && (
              <div className="bg-gray-800/50 rounded-xl p-3 border border-gray-700/50 hover:border-gray-600/50 transition-colors">
                <div className="flex items-center gap-2 text-gray-400 text-xs mb-1">
                  <BarChart3 className="w-3 h-3" />
                  Volume
                </div>
                <div className="text-white font-semibold">
                  {new Intl.NumberFormat('en-IN', { notation: 'compact' }).format(tick.volume)}
                </div>
              </div>
            )}

            {/* Expiry */}
            {instrument?.expiry_date && (
              <div className="bg-gray-800/50 rounded-xl p-3 border border-gray-700/50 hover:border-gray-600/50 transition-colors">
                <div className="flex items-center gap-2 text-gray-400 text-xs mb-1">
                  <Calendar className="w-3 h-3" />
                  Expiry
                </div>
                <div className="text-white font-semibold text-sm">
                  {instrument.expiry_date}
                </div>
              </div>
            )}

            {/* Leverage */}
            <div className="bg-gray-800/50 rounded-xl p-3 border border-gray-700/50 hover:border-gray-600/50 transition-colors">
              <div className="flex items-center gap-2 text-gray-400 text-xs mb-1">
                <Zap className="w-3 h-3" />
                Leverage
              </div>
              <div className="text-yellow-400 font-bold">
                100x
              </div>
            </div>

            {/* Bid/Ask if available */}
            {tick.bid && (
              <div className="bg-gray-800/50 rounded-xl p-3 border border-gray-700/50">
                <div className="flex items-center gap-2 text-gray-400 text-xs mb-1">
                  <ArrowUp className="w-3 h-3 text-teal-400" />
                  Bid
                </div>
                <div className="text-teal-400 font-semibold">
                  {formatCurrency(tick.bid, 2)}
                </div>
              </div>
            )}

            {tick.ask && (
              <div className="bg-gray-800/50 rounded-xl p-3 border border-gray-700/50">
                <div className="flex items-center gap-2 text-gray-400 text-xs mb-1">
                  <ArrowDown className="w-3 h-3 text-red-400" />
                  Ask
                </div>
                <div className="text-red-400 font-semibold">
                  {formatCurrency(tick.ask, 2)}
                </div>
              </div>
            )}
          </div>

          {/* Contract Specifications */}
          {instrument && (
            <div className="mt-4 bg-gray-800/50 rounded-xl p-4 border border-gray-700/50">
              <div className="text-xs text-gray-400 mb-3 font-medium">Contract Specs</div>
              <div className="grid grid-cols-3 gap-4 text-center">
                <div>
                  <div className="text-xs text-gray-500 mb-1">Lot Size</div>
                  <div className="text-white font-semibold">{instrument.lot_size || 1}</div>
                </div>
                <div>
                  <div className="text-xs text-gray-500 mb-1">Tick Size</div>
                  <div className="text-white font-semibold">{instrument.tick_size || 0.05}</div>
                </div>
                {instrument.exchange === 'MCX' ? (
                  <div>
                    <div className="text-xs text-gray-500 mb-1">Contract Size</div>
                    <div className="text-white font-semibold">
                      {(() => {
                        const m = instrument.multiplier || 1;
                        const sym = instrument.symbol?.toUpperCase() || '';
                        // GOLD family: price per 10g, multiplier is in 10g units
                        if (sym.startsWith('GOLD')) {
                          const grams = sym === 'GOLDPETAL' ? m : m * 10;
                          return grams >= 1000 ? `${grams / 1000} kg` : `${grams} g`;
                        }
                        // SILVER family: price per kg, multiplier is in kg
                        if (sym.startsWith('SILVER')) {
                          return `${m} kg`;
                        }
                        // Energy: barrels/mmBtu
                        if (sym.includes('CRUDE')) return `${m} bbl`;
                        if (sym.includes('NATURAL')) return `${m} mmBtu`;
                        // Other metals: price per kg, multiplier is kg
                        if (m >= 1000) return `${m / 1000} MT`;
                        return `${m} kg`;
                      })()}
                    </div>
                  </div>
                ) : (
                  <div>
                    <div className="text-xs text-gray-500 mb-1">Qty/Lot</div>
                    <div className="text-white font-semibold">{instrument.multiplier || 1} shares</div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Margin Requirements */}
          {instrument && (
            <div className="mt-4 bg-gray-800/50 rounded-xl p-4 border border-gray-700/50">
              <div className="text-xs text-gray-400 mb-3 font-medium">Margin Required (1 Lot)</div>
              <div className="grid grid-cols-2 gap-4">
                <div className="bg-gray-700/30 rounded-lg p-3 border border-gray-600/30">
                  <div className="text-xs text-gray-400 mb-1">Intraday</div>
                  <div className="text-white font-bold text-lg">
                    {formatCurrency(
                      tick.ltp * (instrument.multiplier || 1) *
                      ((instrument.intraday_margin_percentage || 0.2) / 100),
                      0
                    )}
                  </div>
                </div>
                <div className="bg-gray-700/30 rounded-lg p-3 border border-gray-600/30">
                  <div className="text-xs text-gray-400 mb-1">Carry Forward</div>
                  <div className="text-white font-bold text-lg">
                    {formatCurrency(
                      tick.ltp * (instrument.multiplier || 1) *
                      ((instrument.carry_forward_margin_percentage || 1.3) / 100),
                      0
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Timestamp */}
      <div className="flex items-center justify-between text-xs text-gray-500 mt-4 pt-3 border-t border-gray-700/50">
        <span>Last update</span>
        <span className="font-mono">
          {new Date(tick.timestamp).toLocaleTimeString('en-IN', {
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
            hour12: true
          })}
        </span>
      </div>
    </div>
  );
});

/**
 * Compact price ticker for watchlists and tables
 */
export const PriceTicker = memo(function PriceTicker({
  symbol,
  showChange = true,
  fallbackData
}: {
  symbol: string;
  showChange?: boolean;
  fallbackData?: {
    ltp: number;
    open?: number;
    high?: number;
    low?: number;
    close?: number;
  };
}) {
  const liveTick = useMarketData(symbol);
  const tick = liveTick || fallbackData;

  // No usable price yet — e.g. right after a page refresh before WS ticks
  // arrive, or the REST seed came back as 0 (market data not cached yet).
  // Show a placeholder instead of a misleading "₹0.00 / 0.00%" (Issue #7).
  if (!tick || !tick.ltp || tick.ltp <= 0) {
    return <span className="text-slate-400">—</span>;
  }

  const change = tick.open ? tick.ltp - tick.open : 0;
  const changePercentage = tick.open && tick.open !== 0 ? (change / tick.open) * 100 : 0;
  const trend = change > 0 ? 'up' : change < 0 ? 'down' : 'neutral';

  return (
    <div className="flex items-center gap-2">
      <span className="font-semibold">{formatCurrency(tick.ltp, 2)}</span>
      {showChange && (
        <span
          className={`text-xs ${
            trend === 'up' ? 'text-green-400' :
            trend === 'down' ? 'text-red-400' :
            'text-slate-400'
          }`}
        >
          {formatPercentage(changePercentage)}
        </span>
      )}
    </div>
  );
});

export default PriceDisplay;
