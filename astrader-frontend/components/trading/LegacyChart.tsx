'use client';

import { useEffect, useRef, useState, useCallback } from 'react';
import { createChart, IChartApi, ISeriesApi, CandlestickData, Time, CandlestickSeries, LineSeries, IPriceLine } from 'lightweight-charts';
import { useMarketData, useWebSocket } from '@/hooks/useWebSocket';
import { getCandles, getPositions, type Position } from '@/lib/api/trading';

interface ChartProps {
  symbol: string;
  height?: number;
  initialInterval?: '1m' | '5m' | '15m' | '1h' | '1d';
  showIndicators?: boolean;
}

interface PositionLine {
  entryLine?: IPriceLine;
  slLine?: IPriceLine;
  tpLine?: IPriceLine;
}

/**
 * TradingView Lightweight Charts component for displaying real-time candlestick data
 *
 * Features:
 * - Historical candle data from API
 * - Real-time price updates via WebSocket
 * - Multiple timeframe support with smooth switching
 * - Direct timestamp-based rendering (industry standard)
 * - Responsive design
 * - Auto-cleanup
 *
 * @example
 * ```tsx
 * <Chart symbol="GOLD" height={400} initialInterval="5m" />
 * ```
 */
export function LegacyChart({ symbol, height = 400, initialInterval = '1d', showIndicators = true }: ChartProps) {
  const chartContainerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candlestickSeriesRef = useRef<ISeriesApi<'Candlestick'> | null>(null);
  const sma20SeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const sma50SeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const positionLinesRef = useRef<PositionLine>({});

  // State for interval selection
  const [interval, setInterval] = useState<'1m' | '5m' | '15m' | '1h' | '1d'>(initialInterval);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [positions, setPositions] = useState<Position[]>([]);
  const [showMA, setShowMA] = useState(showIndicators);

  // Track current candle for proper OHLC updates
  const currentCandleRef = useRef<{
    time: Time;
    open: number;
    high: number;
    low: number;
    close: number;
    roundedTimestamp: number; // Rounded timestamp for period detection
  } | null>(null);

  // Use singleton WebSocket instance (don't create new connection)
  const { subscribe, unsubscribe } = useWebSocket({ autoConnect: false });

  // Get real-time market data from WebSocket
  const marketTick = useMarketData(symbol);

  // Calculate Simple Moving Average
  const calculateSMA = (data: CandlestickData[], period: number): { time: Time; value: number }[] => {
    const result: { time: Time; value: number }[] = [];
    for (let i = period - 1; i < data.length; i++) {
      let sum = 0;
      for (let j = 0; j < period; j++) {
        sum += data[i - j].close;
      }
      result.push({ time: data[i].time, value: sum / period });
    }
    return result;
  };

  // Round timestamp to interval boundary
  const roundToInterval = (
    timestampSeconds: number,
    interval: '1m' | '5m' | '15m' | '1h' | '1d'
  ): number => {
    if (interval === '1d') {
      const date = new Date(timestampSeconds * 1000);
      date.setHours(0, 0, 0, 0);
      return Math.floor(date.getTime() / 1000);
    }

    const secondsInInterval = {
      '1m': 60,
      '5m': 300,
      '15m': 900,
      '1h': 3600,
    }[interval] || 60;

    return Math.floor(timestampSeconds / secondsInInterval) * secondsInInterval;
  };

  // Check if we're in a new period
  const isNewPeriod = (current: number, previous: number | null): boolean => {
    return previous === null || current !== previous;
  };

  // Load positions for this symbol
  const loadPositions = useCallback(async () => {
    try {
      const result = await getPositions();
      if (result.success && result.data) {
        // Filter positions for this symbol (handle both formats)
        const symbolWithoutExchange = symbol.includes(':') ? symbol.split(':')[1] : symbol;
        const filteredPositions = result.data.filter((p: Position) => {
          const posSymbol = p.symbol.includes(':') ? p.symbol.split(':')[1] : p.symbol;
          return posSymbol === symbolWithoutExchange;
        });
        setPositions(filteredPositions);
      }
    } catch (err) {
      console.error('[Chart] Failed to load positions:', err);
    }
  }, [symbol]);

  // Load positions on mount and periodically
  useEffect(() => {
    loadPositions();
    const positionInterval = window.setInterval(loadPositions, 10000); // Refresh every 10 seconds
    return () => window.clearInterval(positionInterval);
  }, [loadPositions]);

  // Subscribe to symbol data - subscriptions are automatically queued if not connected
  useEffect(() => {
    if (symbol) {
      console.log(`[Chart] Subscribing to ${symbol}`);
      subscribe(symbol);

      return () => {
        console.log(`[Chart] Unsubscribing from ${symbol}`);
        unsubscribe(symbol);
      };
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [symbol]); // Only depend on symbol to avoid infinite loops

  // Initialize chart and load historical data
  useEffect(() => {
    if (!chartContainerRef.current) return;

    // Create chart instance
    const chart = createChart(chartContainerRef.current, {
      width: chartContainerRef.current.clientWidth,
      height,
      layout: {
        background: { color: '#050505' }, // gray-900 (matches site background)
        textColor: '#CCDADC', // gray-400 (matches site text)
      },
      grid: {
        vertLines: { color: '#141414' }, // gray-800 (subtle grid)
        horzLines: { color: '#141414' },
      },
      crosshair: {
        mode: 1, // Normal crosshair
        vertLine: {
          width: 1,
          color: '#30333A', // gray-600
          style: 2, // Dashed
        },
        horzLine: {
          width: 1,
          color: '#30333A', // gray-600
          style: 2,
        },
      },
      timeScale: {
        borderColor: '#212328', // gray-700
        timeVisible: true,
        secondsVisible: false,
        minBarSpacing: 0.5,
        rightOffset: 5,
        barSpacing: 8,
        tickMarkFormatter: (time: Time) => {
          const timestamp = time as number;
          const date = new Date(timestamp * 1000);

          if (interval === '1d') {
            return date.toLocaleDateString('en-IN', {
              day: '2-digit',
              month: 'short'
            });
          }

          return date.toLocaleTimeString('en-IN', {
            hour: '2-digit',
            minute: '2-digit',
            hour12: false
          });
        },
      },
      rightPriceScale: {
        borderColor: '#212328', // gray-700
      },
      localization: {
        timeFormatter: (time: number) => {
          const date = new Date(time * 1000);

          if (interval === '1d') {
            return date.toLocaleDateString('en-IN', {
              day: '2-digit',
              month: 'short',
              year: 'numeric'
            });
          }

          return date.toLocaleString('en-IN', {
            day: '2-digit',
            month: 'short',
            hour: '2-digit',
            minute: '2-digit',
            hour12: false
          });
        },
      },
    });

    chartRef.current = chart;

    // Create candlestick series
    const candlestickSeries = chart.addSeries(CandlestickSeries, {
      upColor: '#10b981', // green-500
      downColor: '#ef4444', // red-500
      borderUpColor: '#10b981',
      borderDownColor: '#ef4444',
      wickUpColor: '#10b981',
      wickDownColor: '#ef4444',
    });

    candlestickSeriesRef.current = candlestickSeries;

    // Create SMA 20 series (short-term trend)
    const sma20Series = chart.addSeries(LineSeries, {
      color: '#3b82f6', // blue-500
      lineWidth: 1,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
    });
    sma20SeriesRef.current = sma20Series;

    // Create SMA 50 series (medium-term trend)
    const sma50Series = chart.addSeries(LineSeries, {
      color: '#f59e0b', // amber-500
      lineWidth: 1,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
    });
    sma50SeriesRef.current = sma50Series;

    // Load historical data immediately (no waiting for WebSocket)
    loadHistoricalData();

    // Handle window resize
    const handleResize = () => {
      if (chartContainerRef.current && chartRef.current) {
        chartRef.current.applyOptions({
          width: chartContainerRef.current.clientWidth,
        });
      }
    };

    window.addEventListener('resize', handleResize);

    // Cleanup
    return () => {
      window.removeEventListener('resize', handleResize);
      if (chartRef.current) {
        chartRef.current.remove();
        chartRef.current = null;
      }
    };
  }, [symbol, height, interval]);

  // Load historical candle data
  const loadHistoricalData = async () => {
    setLoading(true);
    setError(null);

    try {
      // Calculate date range based on interval
      // IMPORTANT: Keep ranges SHORT to avoid gaps from market closures
      const toDate = new Date();
      const fromDate = new Date();

      switch (interval) {
        case '1m':
          fromDate.setHours(fromDate.getHours() - 4); // Last 4 hours (240 candles)
          break;
        case '5m':
          fromDate.setHours(fromDate.getHours() - 12); // Last 12 hours (144 candles)
          break;
        case '15m':
          fromDate.setHours(fromDate.getHours() - 24); // Last 24 hours (96 candles)
          break;
        case '1h':
          fromDate.setDate(fromDate.getDate() - 2); // Last 2 days (48 candles)
          break;
        case '1d':
          fromDate.setDate(fromDate.getDate() - 30); // Last 30 days (1 month)
          break;
      }

      const result = await getCandles(
        symbol,
        interval,
        fromDate.toISOString(),
        toDate.toISOString()
      );

      if (result.success && result.data) {
        // Backend returns { candles: [...], symbol, interval, ... }
        const candles = (result.data as any).candles || result.data;

        // Transform API data to Lightweight Charts format using direct timestamps
        const candleData: CandlestickData[] = candles
          .map((candle: any) => {
            if (!candle.timestamp) {
              console.debug('[Chart] Candle missing timestamp:', candle);
              return null;
            }

            try {
              const timestamp = new Date(candle.timestamp).getTime() / 1000;

              return {
                time: timestamp as Time,
                open: candle.open,
                high: candle.high,
                low: candle.low,
                close: candle.close,
              };
            } catch (err) {
              console.debug('[Chart] Invalid timestamp:', candle.timestamp, err);
              return null;
            }
          })
          .filter(Boolean) as CandlestickData[];

        if (candlestickSeriesRef.current && candleData.length > 0) {
          candlestickSeriesRef.current.setData(candleData);

          // Initialize currentCandleRef with the last historical candle
          const lastCandle = candleData[candleData.length - 1];
          const lastTime = lastCandle.time as number;
          const roundedTime = roundToInterval(lastTime, interval);

          currentCandleRef.current = {
            time: lastCandle.time,
            open: lastCandle.open,
            high: lastCandle.high,
            low: lastCandle.low,
            close: lastCandle.close,
            roundedTimestamp: roundedTime,
          };

          // Calculate and set moving averages if enabled
          if (showMA && candleData.length >= 20) {
            const sma20Data = calculateSMA(candleData, 20);
            if (sma20SeriesRef.current) {
              sma20SeriesRef.current.setData(sma20Data);
            }
          }
          if (showMA && candleData.length >= 50) {
            const sma50Data = calculateSMA(candleData, 50);
            if (sma50SeriesRef.current) {
              sma50SeriesRef.current.setData(sma50Data);
            }
          }

          console.log(`[Chart] Loaded ${candleData.length} candles for ${interval}. Last candle time: ${new Date((lastCandle.time as number) * 1000).toISOString()}`);
        }
      } else {
        // If no historical data available, create a single candle from current price
        if (marketTick) {
          const now = Math.floor(Date.now() / 1000) as Time;
          const initialCandle: CandlestickData = {
            time: now,
            open: marketTick.ltp,
            high: marketTick.ltp,
            low: marketTick.ltp,
            close: marketTick.ltp,
          };

          if (candlestickSeriesRef.current) {
            candlestickSeriesRef.current.setData([initialCandle]);
          }
        }
      }

      setLoading(false);
    } catch (err) {
      console.error('Failed to load historical data:', err);
      setError('Failed to load chart data');
      setLoading(false);
    }
  };

  // Handle interval change without page reload
  const handleIntervalChange = useCallback(async (newInterval: '1m' | '5m' | '15m' | '1h' | '1d') => {
    if (newInterval === interval) return;

    console.log(`[Chart] Changing interval from ${interval} to ${newInterval}`);

    // Update interval state
    setInterval(newInterval);
    setLoading(true);
    setError(null);

    // Reset current candle tracker
    currentCandleRef.current = null;

    try {
      // Clear existing data
      if (candlestickSeriesRef.current) {
        candlestickSeriesRef.current.setData([]);
      }
      if (sma20SeriesRef.current) {
        sma20SeriesRef.current.setData([]);
      }
      if (sma50SeriesRef.current) {
        sma50SeriesRef.current.setData([]);
      }

      // Calculate date range based on interval - keep SHORT to avoid gaps
      const toDate = new Date();
      const fromDate = new Date();
      switch (newInterval) {
        case '1m': fromDate.setHours(fromDate.getHours() - 4); break; // Last 4 hours
        case '5m': fromDate.setHours(fromDate.getHours() - 12); break; // Last 12 hours
        case '15m': fromDate.setHours(fromDate.getHours() - 24); break; // Last 24 hours
        case '1h': fromDate.setDate(fromDate.getDate() - 2); break; // Last 2 days
        case '1d': fromDate.setDate(fromDate.getDate() - 60); break; // Last 30 days (1 month)
      }

      // Fetch new candles
      const result = await getCandles(symbol, newInterval, fromDate.toISOString(), toDate.toISOString());

      if (result.success && result.data) {
        const candles = (result.data as any).candles || result.data;

        // Transform API data using direct timestamps
        const candleData: CandlestickData[] = candles
          .map((candle: any) => {
            if (!candle.timestamp) {
              console.debug('[Chart] Candle missing timestamp:', candle);
              return null;
            }

            try {
              const timestamp = new Date(candle.timestamp).getTime() / 1000;

              return {
                time: timestamp as Time,
                open: candle.open,
                high: candle.high,
                low: candle.low,
                close: candle.close,
              };
            } catch (err) {
              console.debug('[Chart] Invalid timestamp:', candle.timestamp, err);
              return null;
            }
          })
          .filter(Boolean) as CandlestickData[];

        if (candlestickSeriesRef.current && candleData.length > 0) {
          candlestickSeriesRef.current.setData(candleData);

          // Initialize currentCandleRef with the last historical candle
          const lastCandle = candleData[candleData.length - 1];
          const lastTime = lastCandle.time as number;
          const roundedTime = roundToInterval(lastTime, newInterval);

          currentCandleRef.current = {
            time: lastCandle.time,
            open: lastCandle.open,
            high: lastCandle.high,
            low: lastCandle.low,
            close: lastCandle.close,
            roundedTimestamp: roundedTime,
          };

          // Calculate and set moving averages if enabled
          if (showMA && candleData.length >= 20) {
            const sma20Data = calculateSMA(candleData, 20);
            if (sma20SeriesRef.current) {
              sma20SeriesRef.current.setData(sma20Data);
            }
          }
          if (showMA && candleData.length >= 50) {
            const sma50Data = calculateSMA(candleData, 50);
            if (sma50SeriesRef.current) {
              sma50SeriesRef.current.setData(sma50Data);
            }
          }

          // Auto-fit chart to new data
          if (chartRef.current) {
            chartRef.current.timeScale().fitContent();
          }

          console.log(`[Chart] Loaded ${candleData.length} candles for ${newInterval}. Last candle time: ${new Date((lastCandle.time as number) * 1000).toISOString()}`);
        }
      }

      setLoading(false);
    } catch (err) {
      console.error('[Chart] Error changing interval:', err);
      setError('Failed to load chart data for new interval');
      setLoading(false);
    }
  }, [symbol, interval, showMA]);

  // Update chart with real-time data
  useEffect(() => {
    if (!marketTick || !candlestickSeriesRef.current) return;

    if (!marketTick.timestamp) {
      console.debug('[Chart] Market tick missing timestamp');
      return;
    }

    try {
      const tickTime = new Date(marketTick.timestamp).getTime() / 1000;
      const roundedTime = roundToInterval(tickTime, interval);
      const price = marketTick.ltp;

      const inNewPeriod = isNewPeriod(
        roundedTime,
        currentCandleRef.current?.roundedTimestamp ?? null
      );

      if (inNewPeriod) {
        console.debug('[Chart] New candle at', new Date(roundedTime * 1000).toISOString());

        currentCandleRef.current = {
          time: roundedTime as Time,
          open: price,
          high: price,
          low: price,
          close: price,
          roundedTimestamp: roundedTime,
        };
      } else if (currentCandleRef.current) {
        currentCandleRef.current.high = Math.max(currentCandleRef.current.high, price);
        currentCandleRef.current.low = Math.min(currentCandleRef.current.low, price);
        currentCandleRef.current.close = price;
      } else {
        console.debug('[Chart] No current candle, initializing');
        currentCandleRef.current = {
          time: roundedTime as Time,
          open: price,
          high: price,
          low: price,
          close: price,
          roundedTimestamp: roundedTime,
        };
      }

      if (currentCandleRef.current) {
        candlestickSeriesRef.current.update({
          time: currentCandleRef.current.time,
          open: currentCandleRef.current.open,
          high: currentCandleRef.current.high,
          low: currentCandleRef.current.low,
          close: currentCandleRef.current.close,
        });
      }
    } catch (err) {
      console.error('[Chart] Update failed:', err);
    }
  }, [marketTick, interval]);

  // Draw position lines (entry price, SL, TP)
  useEffect(() => {
    if (!candlestickSeriesRef.current || positions.length === 0) {
      // Clear existing lines if no positions
      if (positionLinesRef.current.entryLine) {
        candlestickSeriesRef.current?.removePriceLine(positionLinesRef.current.entryLine);
        positionLinesRef.current.entryLine = undefined;
      }
      if (positionLinesRef.current.slLine) {
        candlestickSeriesRef.current?.removePriceLine(positionLinesRef.current.slLine);
        positionLinesRef.current.slLine = undefined;
      }
      if (positionLinesRef.current.tpLine) {
        candlestickSeriesRef.current?.removePriceLine(positionLinesRef.current.tpLine);
        positionLinesRef.current.tpLine = undefined;
      }
      return;
    }

    // Get the first (most recent) position for this symbol
    const position = positions[0];
    if (!position) return;

    try {
      // Remove existing lines before creating new ones
      if (positionLinesRef.current.entryLine) {
        candlestickSeriesRef.current.removePriceLine(positionLinesRef.current.entryLine);
      }
      if (positionLinesRef.current.slLine) {
        candlestickSeriesRef.current.removePriceLine(positionLinesRef.current.slLine);
      }
      if (positionLinesRef.current.tpLine) {
        candlestickSeriesRef.current.removePriceLine(positionLinesRef.current.tpLine);
      }

      // Entry price line
      if (position.avg_price) {
        positionLinesRef.current.entryLine = candlestickSeriesRef.current.createPriceLine({
          price: position.avg_price,
          color: '#3b82f6', // blue-500
          lineWidth: 2,
          lineStyle: 0, // Solid
          axisLabelVisible: true,
          title: `Entry (${position.position_type === 'INTRADAY' ? 'I' : 'CF'})`,
        });
      }

      // SL/TP lines are now managed via trigger orders (drawn separately if needed)

      console.log('[Chart] Position lines drawn:', {
        entry: position.avg_price,
      });
    } catch (err) {
      console.error('[Chart] Failed to draw position lines:', err);
    }
  }, [positions]);

  // Toggle MA visibility
  const toggleMA = useCallback(() => {
    setShowMA(prev => {
      const newValue = !prev;
      if (sma20SeriesRef.current) {
        sma20SeriesRef.current.applyOptions({ visible: newValue });
      }
      if (sma50SeriesRef.current) {
        sma50SeriesRef.current.applyOptions({ visible: newValue });
      }
      return newValue;
    });
  }, []);

  // Interval selector
  const intervals: Array<'1m' | '5m' | '15m' | '1h' | '1d'> = ['1m', '5m', '15m', '1h', '1d'];

  if (error) {
    return (
      <div
        className="flex items-center justify-center bg-slate-900 rounded-lg"
        style={{ height: `${height}px` }}
      >
        <div className="text-center">
          <p className="text-red-500 mb-2">{error}</p>
          <button
            onClick={loadHistoricalData}
            className="px-4 py-2 bg-blue-600 text-white rounded hover:bg-blue-700"
          >
            Retry
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="relative">
      {/* COMMENTED OUT - Interval selector temporarily disabled
      <div className="absolute top-2 left-2 z-10 flex gap-2">
        <div className="flex gap-1 bg-gray-800/90 rounded p-1">
          {intervals.map((int) => (
            <button
              key={int}
              onClick={() => handleIntervalChange(int)}
              className={`px-3 py-1 text-xs rounded transition-colors ${
                interval === int
                  ? "bg-yellow-400 text-black"
                  : "text-slate-400 hover:text-white hover:bg-yellow-400/20"
              }`}
            >
              {int}
            </button>
          ))}
        </div>
      </div>
      */}

      {/* Live data indicator and MA Toggle */}
      <div className="absolute top-2 left-2 z-10 flex gap-2">
        {marketTick && (
          <div className="flex items-center gap-1 bg-teal-500/20 border border-teal-500 rounded px-2 py-1">
            <div className="w-2 h-2 bg-teal-500 rounded-full animate-pulse" />
            <span className="text-xs text-teal-400 font-medium">LIVE</span>
          </div>
        )}

        {/* MA Toggle */}
        <button
          onClick={toggleMA}
          className={`px-2 py-1 text-xs rounded transition-colors ${
            showMA
              ? 'bg-blue-500/20 border border-blue-500 text-blue-400'
              : 'bg-gray-700/50 border border-gray-600 text-gray-400 hover:text-white'
          }`}
          title="Toggle Moving Averages"
        >
          MA
        </button>
      </div>

      {/* Legend for indicators and positions */}
      <div className="absolute top-2 right-2 z-10 flex flex-col gap-1 text-xs">
        {showMA && (
          <div className="flex items-center gap-2 bg-gray-800/90 rounded px-2 py-1">
            <div className="flex items-center gap-1">
              <div className="w-3 h-0.5 bg-blue-500" />
              <span className="text-gray-400">SMA 20</span>
            </div>
            <div className="flex items-center gap-1">
              <div className="w-3 h-0.5 bg-amber-500" />
              <span className="text-gray-400">SMA 50</span>
            </div>
          </div>
        )}
        {positions.length > 0 && (
          <div className="flex flex-col gap-1 bg-gray-800/90 rounded px-2 py-1">
            <div className="flex items-center gap-1">
              <div className="w-3 h-0.5 bg-blue-500" />
              <span className="text-gray-400">Entry</span>
            </div>
          </div>
        )}
      </div>

      {/* Loading overlay */}
      {loading && (
        <div
          className="absolute inset-0 flex items-center justify-center bg-slate-900/50 z-10 rounded-lg"
          style={{ height: `${height}px` }}
        >
          <div className="flex flex-col items-center gap-2">
            <div className="w-8 h-8 border-2 border-blue-500 border-t-transparent rounded-full animate-spin" />
            <p className="text-slate-400 text-sm">Loading chart...</p>
          </div>
        </div>
      )}

      {/* Chart container */}
      <div ref={chartContainerRef} className="rounded-lg overflow-hidden" />
    </div>
  );
}

export default LegacyChart;
