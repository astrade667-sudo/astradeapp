'use client';

import { useEffect, useRef, useState, useCallback, useMemo } from 'react';
import {
  createChart,
  IChartApi,
  ISeriesApi,
  CandlestickData,
  HistogramData,
  LineData,
  Time,
  CandlestickSeries,
  LineSeries,
  HistogramSeries,
  IPriceLine,
  CrosshairMode,
  LineStyle,
} from 'lightweight-charts';
import { useMarketData, useWebSocket } from '@/hooks/useWebSocket';
import { getCandles, getPositions, type Position } from '@/lib/api/trading';

// ============================================================================
// Types
// ============================================================================

interface AdvancedChartProps {
  symbol: string;
  height?: number;
  initialInterval?: IntervalType;
  showVolume?: boolean;
  showMA?: boolean;
  showPositionLines?: boolean;
}

type IntervalType = '1m' | '5m' | '15m' | '1h' | '1d';

interface OHLCData {
  time: Time;
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number;
}

interface LegendData {
  symbol: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  time: string;
  change: number;
  changePercent: number;
}

interface PositionLineRefs {
  entry?: IPriceLine;
}

// ============================================================================
// Constants
// ============================================================================

// IST offset in seconds (UTC+5:30 = 5.5 hours = 19800 seconds)
// Lightweight Charts displays timestamps as UTC, so we add this offset to show IST
const IST_OFFSET_SECONDS = 5.5 * 60 * 60;

const INTERVALS: { label: string; value: IntervalType }[] = [
  { label: '1m', value: '1m' },
  { label: '5m', value: '5m' },
  { label: '15m', value: '15m' },
  { label: '1H', value: '1h' },
  { label: '1D', value: '1d' },
];

const INTERVAL_SECONDS: Record<IntervalType, number> = {
  '1m': 60,
  '5m': 300,
  '15m': 900,
  '1h': 3600,
  '1d': 86400,
};

// Date ranges for each interval (how far back to fetch initially)
const DATE_RANGES: Record<IntervalType, number> = {
  '1m': 8 * 60 * 60 * 1000,       // 8 hours (full trading session)
  '5m': 3 * 24 * 60 * 60 * 1000,  // 3 days
  '15m': 7 * 24 * 60 * 60 * 1000, // 7 days
  '1h': 30 * 24 * 60 * 60 * 1000, // 30 days
  '1d': 180 * 24 * 60 * 60 * 1000, // 180 days (but we'll filter bad data)
};

// How much more data to fetch when scrolling back (lazy loading)
const LAZY_LOAD_RANGES: Record<IntervalType, number> = {
  '1m': 8 * 60 * 60 * 1000,       // 8 more hours
  '5m': 3 * 24 * 60 * 60 * 1000,  // 3 more days
  '15m': 7 * 24 * 60 * 60 * 1000, // 7 more days
  '1h': 30 * 24 * 60 * 60 * 1000, // 30 more days
  '1d': 90 * 24 * 60 * 60 * 1000, // 90 more days
};

// Filter function to remove bad candles (where O=H=L=C, common in old 1D data)
function isValidCandle(c: { open: number; high: number; low: number; close: number }): boolean {
  // A candle is valid if it has some price variation (high !== low)
  // Allow small tolerance for floating point comparison
  return Math.abs(c.high - c.low) > 0.001;
}

// ============================================================================
// Helper Functions
// ============================================================================

function calculateSMA(data: CandlestickData[], period: number): LineData[] {
  const result: LineData[] = [];
  for (let i = period - 1; i < data.length; i++) {
    let sum = 0;
    for (let j = 0; j < period; j++) {
      sum += data[i - j].close;
    }
    result.push({ time: data[i].time, value: sum / period });
  }
  return result;
}

function roundToInterval(timestampMs: number, interval: IntervalType): number {
  const seconds = INTERVAL_SECONDS[interval];
  const timestampSec = Math.floor(timestampMs / 1000);
  return Math.floor(timestampSec / seconds) * seconds;
}

function formatPrice(price: number): string {
  return price.toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function formatVolume(vol: number): string {
  if (vol >= 1000000) return (vol / 1000000).toFixed(2) + 'M';
  if (vol >= 1000) return (vol / 1000).toFixed(2) + 'K';
  return vol.toString();
}

function formatTime(time: Time, interval: IntervalType): string {
  // The time already has IST offset baked in, so treat it as UTC for display
  const timestamp = (typeof time === 'number' ? time : new Date(time as string).getTime() / 1000) * 1000;
  const date = new Date(timestamp);

  if (interval === '1d') {
    // Use UTC methods since the timestamp is already IST-adjusted
    const day = date.getUTCDate().toString().padStart(2, '0');
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const month = months[date.getUTCMonth()];
    const year = date.getUTCFullYear();
    return `${day} ${month} ${year}`;
  }

  // Use UTC methods since the timestamp is already IST-adjusted
  const day = date.getUTCDate().toString().padStart(2, '0');
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const month = months[date.getUTCMonth()];
  const hours = date.getUTCHours().toString().padStart(2, '0');
  const minutes = date.getUTCMinutes().toString().padStart(2, '0');
  return `${day} ${month} ${hours}:${minutes}`;
}

// ============================================================================
// Component
// ============================================================================

/**
 * Advanced Chart Component using Lightweight Charts
 *
 * Features:
 * - Candlestick charts with dark theme
 * - Robust interval/range switching
 * - 3-line legend with OHLC data
 * - Tracking tooltip on crosshair
 * - Real-time WebSocket updates
 * - SMA 20/50 moving averages
 * - Volume histogram
 * - Position lines (Entry, SL, TP)
 */
export function AdvancedChart({
  symbol,
  height = 500,
  initialInterval = '1d',
  showVolume = true,
  showMA = true,
  showPositionLines = true,
}: AdvancedChartProps) {
  // Refs
  const chartContainerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candleSeriesRef = useRef<ISeriesApi<'Candlestick'> | null>(null);
  const volumeSeriesRef = useRef<ISeriesApi<'Histogram'> | null>(null);
  const sma20SeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const sma50SeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const positionLinesRef = useRef<PositionLineRefs>({});
  const currentCandleRef = useRef<OHLCData | null>(null);
  const candleDataRef = useRef<CandlestickData[]>([]);
  const volumeDataRef = useRef<HistogramData[]>([]);

  // Lazy loading refs
  const oldestTimestampRef = useRef<number | null>(null);
  const isLoadingMoreRef = useRef(false);
  const hasMoreDataRef = useRef(true);

  // State
  const [interval, setInterval] = useState<IntervalType>(initialInterval);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [positions, setPositions] = useState<Position[]>([]);
  const [legendData, setLegendData] = useState<LegendData | null>(null);
  const [showMAIndicators, setShowMAIndicators] = useState(showMA);
  const [showVolumeIndicator, setShowVolumeIndicator] = useState(showVolume);

  // WebSocket
  const { subscribe, unsubscribe } = useWebSocket({ autoConnect: false });
  const marketTick = useMarketData(symbol);

  // Extract symbol name for legend
  const symbolName = useMemo(() => {
    return symbol.includes(':') ? symbol.split(':')[1] : symbol;
  }, [symbol]);

  // ============================================================================
  // Data Loading
  // ============================================================================

  const loadHistoricalData = useCallback(async (targetInterval: IntervalType) => {
    setLoading(true);
    setError(null);

    try {
      const now = Date.now();
      const fromDate = new Date(now - DATE_RANGES[targetInterval]).toISOString();
      const toDate = new Date(now).toISOString();

      const result = await getCandles(symbol, targetInterval, fromDate, toDate);

      if (!result.success || !result.data) {
        throw new Error('Failed to load candle data');
      }

      const candles = (result.data as any).candles || result.data;

      if (!candles || candles.length === 0) {
        console.log('[AdvancedChart] No candle data received');
        setLoading(false);
        return [];
      }

      // Transform to Lightweight Charts format
      // Add IST offset so chart displays correct IST time (Lightweight Charts shows UTC by default)
      // For daily data, filter out candles where O=H=L=C (bad data from Zerodha for old futures)
      const candleData: CandlestickData[] = candles
        .map((c: any) => {
          if (!c.timestamp) return null;
          // Filter bad candles for daily interval (O=H=L=C is useless for charting)
          if (targetInterval === '1d' && !isValidCandle(c)) {
            return null;
          }
          const utcTimestamp = Math.floor(new Date(c.timestamp).getTime() / 1000);
          const istTimestamp = utcTimestamp + IST_OFFSET_SECONDS;
          return {
            time: istTimestamp as Time,
            open: c.open,
            high: c.high,
            low: c.low,
            close: c.close,
          };
        })
        .filter(Boolean)
        .sort((a: any, b: any) => (a.time as number) - (b.time as number)) as CandlestickData[];

      // Volume data - match the candle filtering
      const validCandleTimes = new Set(candleData.map(c => c.time as number));
      const volumeData: HistogramData[] = candles
        .map((c: any) => {
          if (!c.timestamp) return null;
          const utcTimestamp = Math.floor(new Date(c.timestamp).getTime() / 1000);
          const istTimestamp = utcTimestamp + IST_OFFSET_SECONDS;
          // Skip if candle was filtered out
          if (targetInterval === '1d' && !validCandleTimes.has(istTimestamp)) {
            return null;
          }
          const isUp = c.close >= c.open;
          return {
            time: istTimestamp as Time,
            value: c.volume || 0,
            color: isUp ? 'rgba(16, 185, 129, 0.5)' : 'rgba(239, 68, 68, 0.5)',
          };
        })
        .filter(Boolean)
        .sort((a: any, b: any) => (a.time as number) - (b.time as number)) as HistogramData[];

      // Set data on series
      if (candleSeriesRef.current) {
        candleSeriesRef.current.setData(candleData);
        candleDataRef.current = candleData;
      }

      if (volumeSeriesRef.current && showVolumeIndicator) {
        volumeSeriesRef.current.setData(volumeData);
      }
      volumeDataRef.current = volumeData;

      // Track oldest timestamp for lazy loading
      if (candleData.length > 0) {
        oldestTimestampRef.current = (candleData[0].time as number) - IST_OFFSET_SECONDS;
      }
      hasMoreDataRef.current = true;

      // Calculate and set SMAs
      if (showMAIndicators) {
        if (sma20SeriesRef.current && candleData.length >= 20) {
          const sma20Data = calculateSMA(candleData, 20);
          sma20SeriesRef.current.setData(sma20Data);
        }
        if (sma50SeriesRef.current && candleData.length >= 50) {
          const sma50Data = calculateSMA(candleData, 50);
          sma50SeriesRef.current.setData(sma50Data);
        }
      }

      // Initialize current candle
      if (candleData.length > 0) {
        const lastCandle = candleData[candleData.length - 1];
        currentCandleRef.current = {
          time: lastCandle.time,
          open: lastCandle.open,
          high: lastCandle.high,
          low: lastCandle.low,
          close: lastCandle.close,
          volume: volumeData.length > 0 ? volumeData[volumeData.length - 1].value : 0,
        };

        // Set initial legend
        setLegendData({
          symbol: symbolName,
          open: lastCandle.open,
          high: lastCandle.high,
          low: lastCandle.low,
          close: lastCandle.close,
          volume: currentCandleRef.current.volume || 0,
          time: formatTime(lastCandle.time, targetInterval),
          change: lastCandle.close - lastCandle.open,
          changePercent: ((lastCandle.close - lastCandle.open) / lastCandle.open) * 100,
        });
      }

      // Fit content
      chartRef.current?.timeScale().fitContent();

      console.log(`[AdvancedChart] Loaded ${candleData.length} candles for ${targetInterval}`);
      setLoading(false);
      return candleData;
    } catch (err) {
      console.error('[AdvancedChart] Load error:', err);
      setError('Failed to load chart data');
      setLoading(false);
      return [];
    }
  }, [symbol, symbolName, showMAIndicators, showVolumeIndicator]);

  const loadPositions = useCallback(async () => {
    if (!showPositionLines) return;

    try {
      const result = await getPositions();
      if (result.success && result.data) {
        const symbolWithoutExchange = symbol.includes(':') ? symbol.split(':')[1] : symbol;
        const filtered = result.data.filter((p: Position) => {
          const posSymbol = p.symbol.includes(':') ? p.symbol.split(':')[1] : p.symbol;
          return posSymbol === symbolWithoutExchange;
        });
        setPositions(filtered);
      }
    } catch (err) {
      console.error('[AdvancedChart] Position load error:', err);
    }
  }, [symbol, showPositionLines]);

  // ============================================================================
  // Lazy Loading (Load More Historical Data)
  // ============================================================================

  const loadMoreData = useCallback(async (targetInterval: IntervalType) => {
    // Prevent multiple simultaneous loads
    if (isLoadingMoreRef.current || !hasMoreDataRef.current || !oldestTimestampRef.current) {
      return;
    }

    // 1m data is only available for current day in Zerodha - skip lazy loading
    if (targetInterval === '1m') {
      console.log('[AdvancedChart] 1m historical data not available (Zerodha limitation)');
      hasMoreDataRef.current = false;
      return;
    }

    isLoadingMoreRef.current = true;
    setLoadingMore(true);

    try {
      // Fetch data from before the oldest timestamp
      const toDate = new Date(oldestTimestampRef.current * 1000).toISOString();
      const fromDate = new Date(oldestTimestampRef.current * 1000 - LAZY_LOAD_RANGES[targetInterval]).toISOString();

      console.log(`[AdvancedChart] Loading more data: ${fromDate} to ${toDate}`);

      const result = await getCandles(symbol, targetInterval, fromDate, toDate);

      if (!result.success || !result.data) {
        hasMoreDataRef.current = false;
        return;
      }

      const candles = (result.data as any).candles || result.data;

      if (!candles || candles.length === 0) {
        console.log('[AdvancedChart] No more historical data available');
        hasMoreDataRef.current = false;
        return;
      }

      // Transform new data (filter bad candles for daily interval)
      const newCandleData: CandlestickData[] = candles
        .map((c: any) => {
          if (!c.timestamp) return null;
          // Filter bad candles for daily interval (O=H=L=C is useless for charting)
          if (targetInterval === '1d' && !isValidCandle(c)) {
            return null;
          }
          const utcTimestamp = Math.floor(new Date(c.timestamp).getTime() / 1000);
          const istTimestamp = utcTimestamp + IST_OFFSET_SECONDS;
          return {
            time: istTimestamp as Time,
            open: c.open,
            high: c.high,
            low: c.low,
            close: c.close,
          };
        })
        .filter(Boolean)
        .sort((a: any, b: any) => (a.time as number) - (b.time as number)) as CandlestickData[];

      // Volume data - match the candle filtering
      const newValidTimes = new Set(newCandleData.map(c => c.time as number));
      const newVolumeData: HistogramData[] = candles
        .map((c: any) => {
          if (!c.timestamp) return null;
          const utcTimestamp = Math.floor(new Date(c.timestamp).getTime() / 1000);
          const istTimestamp = utcTimestamp + IST_OFFSET_SECONDS;
          // Skip if candle was filtered out
          if (targetInterval === '1d' && !newValidTimes.has(istTimestamp)) {
            return null;
          }
          const isUp = c.close >= c.open;
          return {
            time: istTimestamp as Time,
            value: c.volume || 0,
            color: isUp ? 'rgba(16, 185, 129, 0.5)' : 'rgba(239, 68, 68, 0.5)',
          };
        })
        .filter(Boolean)
        .sort((a: any, b: any) => (a.time as number) - (b.time as number)) as HistogramData[];

      // If all candles were filtered out (bad data), update oldest timestamp and retry for 1D
      if (newCandleData.length === 0) {
        if (targetInterval === '1d' && candles.length > 0) {
          // Update oldest timestamp to the oldest of the raw (unfiltered) data
          const oldestRawCandle = candles[0];
          const oldestRawTime = Math.floor(new Date(oldestRawCandle.timestamp).getTime() / 1000);
          oldestTimestampRef.current = oldestRawTime;
          console.log(`[AdvancedChart] All 1D candles filtered, will retry from ${new Date(oldestRawTime * 1000).toISOString()}`);

          // Note: We don't have more valid data before this point
          // The valid data starts from late Nov 2025 for ALUMINI futures
        }
        hasMoreDataRef.current = false;
        return;
      }

      // Merge with existing data (prepend new data)
      const existingCandleData = candleDataRef.current;
      const existingVolumeData = volumeDataRef.current;

      // Filter out duplicates based on timestamp
      const existingTimes = new Set(existingCandleData.map(c => c.time as number));
      const filteredNewCandles = newCandleData.filter(c => !existingTimes.has(c.time as number));
      const filteredNewVolume = newVolumeData.filter(v => !existingTimes.has(v.time as number));

      if (filteredNewCandles.length === 0) {
        // For 1D, update oldest timestamp and continue (might hit valid data later)
        if (targetInterval === '1d' && newCandleData.length > 0) {
          oldestTimestampRef.current = (newCandleData[0].time as number) - IST_OFFSET_SECONDS;
        } else {
          hasMoreDataRef.current = false;
        }
        return;
      }

      // Combine and sort
      const combinedCandleData = [...filteredNewCandles, ...existingCandleData]
        .sort((a, b) => (a.time as number) - (b.time as number));
      const combinedVolumeData = [...filteredNewVolume, ...existingVolumeData]
        .sort((a, b) => (a.time as number) - (b.time as number));

      // Update refs
      candleDataRef.current = combinedCandleData;
      volumeDataRef.current = combinedVolumeData;

      // Update oldest timestamp
      oldestTimestampRef.current = (combinedCandleData[0].time as number) - IST_OFFSET_SECONDS;

      // Update series
      if (candleSeriesRef.current) {
        candleSeriesRef.current.setData(combinedCandleData);
      }

      if (volumeSeriesRef.current && showVolumeIndicator) {
        volumeSeriesRef.current.setData(combinedVolumeData);
      }

      // Recalculate SMAs with new data
      if (showMAIndicators) {
        if (sma20SeriesRef.current && combinedCandleData.length >= 20) {
          const sma20Data = calculateSMA(combinedCandleData, 20);
          sma20SeriesRef.current.setData(sma20Data);
        }
        if (sma50SeriesRef.current && combinedCandleData.length >= 50) {
          const sma50Data = calculateSMA(combinedCandleData, 50);
          sma50SeriesRef.current.setData(sma50Data);
        }
      }

      console.log(`[AdvancedChart] Loaded ${filteredNewCandles.length} more candles. Total: ${combinedCandleData.length}`);
    } catch (err) {
      console.error('[AdvancedChart] Load more error:', err);
    } finally {
      isLoadingMoreRef.current = false;
      setLoadingMore(false);
    }
  }, [symbol, showMAIndicators, showVolumeIndicator]);

  // ============================================================================
  // Chart Initialization
  // ============================================================================

  useEffect(() => {
    if (!chartContainerRef.current) return;

    // Create chart
    const chart = createChart(chartContainerRef.current, {
      width: chartContainerRef.current.clientWidth,
      height: height,
      layout: {
        background: { color: '#0a0a0a' },
        textColor: '#9ca3af',
      },
      grid: {
        vertLines: { color: '#1f2937' },
        horzLines: { color: '#1f2937' },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: {
          width: 1,
          color: '#4b5563',
          style: LineStyle.Dashed,
          labelBackgroundColor: '#374151',
        },
        horzLine: {
          width: 1,
          color: '#4b5563',
          style: LineStyle.Dashed,
          labelBackgroundColor: '#374151',
        },
      },
      rightPriceScale: {
        borderColor: '#374151',
        scaleMargins: {
          top: 0.1,
          bottom: showVolumeIndicator ? 0.25 : 0.1,
        },
      },
      timeScale: {
        borderColor: '#374151',
        timeVisible: true,
        secondsVisible: false,
        rightOffset: 5,
        barSpacing: 10,
      },
      handleScroll: {
        mouseWheel: false,  // Disable mouse wheel scroll on chart so page scrolls normally
        pressedMouseMove: true,  // Allow drag to pan
        horzTouchDrag: true,
        vertTouchDrag: false,  // Disable vertical touch drag so page scrolls on mobile
      },
      handleScale: {
        mouseWheel: false,  // Disable mouse wheel zoom
        pinch: true,  // Allow pinch-to-zoom on touch devices
        axisPressedMouseMove: true,  // Allow drag on axis to scale
      },
    });

    chartRef.current = chart;

    // Candlestick series
    const candleSeries = chart.addSeries(CandlestickSeries, {
      upColor: '#10b981',
      downColor: '#ef4444',
      borderUpColor: '#10b981',
      borderDownColor: '#ef4444',
      wickUpColor: '#10b981',
      wickDownColor: '#ef4444',
    });
    candleSeriesRef.current = candleSeries;

    // Volume series (overlay at bottom)
    if (showVolumeIndicator) {
      const volumeSeries = chart.addSeries(HistogramSeries, {
        priceFormat: { type: 'volume' },
        priceScaleId: '',
      });
      volumeSeries.priceScale().applyOptions({
        scaleMargins: { top: 0.8, bottom: 0 },
      });
      volumeSeriesRef.current = volumeSeries;
    }

    // SMA 20 (blue)
    if (showMAIndicators) {
      const sma20Series = chart.addSeries(LineSeries, {
        color: '#3b82f6',
        lineWidth: 1,
        priceLineVisible: false,
        lastValueVisible: false,
        crosshairMarkerVisible: false,
      });
      sma20SeriesRef.current = sma20Series;

      // SMA 50 (yellow)
      const sma50Series = chart.addSeries(LineSeries, {
        color: '#f59e0b',
        lineWidth: 1,
        priceLineVisible: false,
        lastValueVisible: false,
        crosshairMarkerVisible: false,
      });
      sma50SeriesRef.current = sma50Series;
    }

    // Crosshair move handler for legend/tooltip
    chart.subscribeCrosshairMove((param) => {
      if (!param.point || !param.time || param.point.x < 0 || param.point.y < 0) {
        // Reset to current candle
        if (currentCandleRef.current) {
          const c = currentCandleRef.current;
          setLegendData({
            symbol: symbolName,
            open: c.open,
            high: c.high,
            low: c.low,
            close: c.close,
            volume: c.volume || 0,
            time: formatTime(c.time, interval),
            change: c.close - c.open,
            changePercent: ((c.close - c.open) / c.open) * 100,
          });
        }
        return;
      }

      const candleData = param.seriesData.get(candleSeries);
      if (candleData && 'open' in candleData) {
        const c = candleData as CandlestickData;
        const volumeData = volumeSeriesRef.current ? param.seriesData.get(volumeSeriesRef.current) : null;
        const vol = volumeData && 'value' in volumeData ? (volumeData as HistogramData).value : 0;

        setLegendData({
          symbol: symbolName,
          open: c.open,
          high: c.high,
          low: c.low,
          close: c.close,
          volume: vol,
          time: formatTime(param.time, interval),
          change: c.close - c.open,
          changePercent: ((c.close - c.open) / c.open) * 100,
        });
      }
    });

    // Visible range change handler for lazy loading
    const handleVisibleRangeChange = () => {
      if (!candleDataRef.current.length || isLoadingMoreRef.current || !hasMoreDataRef.current) {
        return;
      }

      const logicalRange = chart.timeScale().getVisibleLogicalRange();
      if (!logicalRange) return;

      // If we're viewing near the beginning of our data (left edge), load more
      // Load when user scrolls within first 10 bars of available data
      if (logicalRange.from < 10) {
        console.log('[AdvancedChart] Near left edge, loading more data...');
        loadMoreData(interval);
      }
    };

    chart.timeScale().subscribeVisibleLogicalRangeChange(handleVisibleRangeChange);

    // Resize handler
    const handleResize = () => {
      if (chartContainerRef.current && chartRef.current) {
        chartRef.current.applyOptions({
          width: chartContainerRef.current.clientWidth,
        });
      }
    };

    window.addEventListener('resize', handleResize);

    // Load data
    loadHistoricalData(interval);

    // Cleanup
    return () => {
      window.removeEventListener('resize', handleResize);
      chart.timeScale().unsubscribeVisibleLogicalRangeChange(handleVisibleRangeChange);
      if (chartRef.current) {
        chartRef.current.remove();
        chartRef.current = null;
      }
    };
  }, [height, showVolumeIndicator, showMAIndicators, symbolName, loadMoreData, interval]);

  // ============================================================================
  // WebSocket Subscription
  // ============================================================================

  useEffect(() => {
    if (symbol) {
      subscribe(symbol);
      return () => unsubscribe(symbol);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [symbol]);

  // ============================================================================
  // Real-time Updates
  // ============================================================================

  useEffect(() => {
    if (!marketTick || !candleSeriesRef.current || !marketTick.timestamp) return;

    const tickTime = new Date(marketTick.timestamp).getTime();
    // Round to interval and add IST offset for chart display
    const roundedTimeUtc = roundToInterval(tickTime, interval);
    const roundedTime = roundedTimeUtc + IST_OFFSET_SECONDS;
    const price = marketTick.ltp;

    const current = currentCandleRef.current;
    const isNewCandle = !current || roundedTime > (current.time as number);

    if (isNewCandle) {
      // New candle
      currentCandleRef.current = {
        time: roundedTime as Time,
        open: price,
        high: price,
        low: price,
        close: price,
        volume: 0,
      };
    } else {
      // Update existing candle
      currentCandleRef.current = {
        time: current.time,
        open: current.open,
        high: Math.max(current.high, price),
        low: Math.min(current.low, price),
        close: price,
        volume: (current.volume || 0) + (marketTick.volume || 0),
      };
    }

    const c = currentCandleRef.current;

    // Update candlestick
    candleSeriesRef.current.update({
      time: c.time,
      open: c.open,
      high: c.high,
      low: c.low,
      close: c.close,
    });

    // Update volume
    if (volumeSeriesRef.current && showVolumeIndicator) {
      volumeSeriesRef.current.update({
        time: c.time,
        value: c.volume || 0,
        color: c.close >= c.open ? 'rgba(16, 185, 129, 0.5)' : 'rgba(239, 68, 68, 0.5)',
      });
    }

    // Update legend with live data
    setLegendData({
      symbol: symbolName,
      open: c.open,
      high: c.high,
      low: c.low,
      close: c.close,
      volume: c.volume || 0,
      time: formatTime(c.time, interval),
      change: c.close - c.open,
      changePercent: ((c.close - c.open) / c.open) * 100,
    });
  }, [marketTick, interval, symbolName, showVolumeIndicator]);

  // ============================================================================
  // Interval Change Handler
  // ============================================================================

  const handleIntervalChange = useCallback(async (newInterval: IntervalType) => {
    if (newInterval === interval || loading) return;

    setInterval(newInterval);
    currentCandleRef.current = null;

    // Reset lazy loading state
    oldestTimestampRef.current = null;
    hasMoreDataRef.current = true;
    isLoadingMoreRef.current = false;
    volumeDataRef.current = [];

    // Clear series
    candleSeriesRef.current?.setData([]);
    volumeSeriesRef.current?.setData([]);
    sma20SeriesRef.current?.setData([]);
    sma50SeriesRef.current?.setData([]);

    await loadHistoricalData(newInterval);
  }, [interval, loading, loadHistoricalData]);

  // ============================================================================
  // Position Lines
  // ============================================================================

  useEffect(() => {
    loadPositions();
    const intervalId = window.setInterval(loadPositions, 10000);
    return () => window.clearInterval(intervalId);
  }, [loadPositions]);

  useEffect(() => {
    if (!candleSeriesRef.current) return;

    // Remove existing lines
    const refs = positionLinesRef.current;
    if (refs.entry) {
      candleSeriesRef.current.removePriceLine(refs.entry);
      refs.entry = undefined;
    }

    if (positions.length === 0 || !showPositionLines) return;

    const pos = positions[0];

    // Entry line
    if (pos.avg_price) {
      refs.entry = candleSeriesRef.current.createPriceLine({
        price: pos.avg_price,
        color: '#3b82f6',
        lineWidth: 2,
        lineStyle: LineStyle.Solid,
        axisLabelVisible: true,
        title: `Entry (${pos.position_type === 'INTRADAY' ? 'I' : 'CF'})`,
      });
    }

    // SL/TP lines are now managed via trigger orders
  }, [positions, showPositionLines]);

  // ============================================================================
  // Render
  // ============================================================================

  if (error) {
    return (
      <div
        className="flex items-center justify-center bg-gray-900 rounded-lg"
        style={{ height: `${height}px` }}
      >
        <div className="text-center">
          <p className="text-red-500 mb-3">{error}</p>
          <button
            onClick={() => loadHistoricalData(interval)}
            className="px-4 py-2 bg-blue-600 text-white rounded hover:bg-blue-700"
          >
            Retry
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="relative bg-[#0a0a0a] rounded-lg overflow-hidden">
      {/* Header: Legend + Interval Selector */}
      <div className="flex flex-col md:flex-row md:items-start justify-between p-3 border-b border-gray-800 gap-2">
        {/* 3-Line Legend - Compact on mobile, full on desktop */}
        <div className="flex flex-col gap-0.5 min-w-0">
          {legendData ? (
            <>
              {/* Line 1: Symbol + Live indicator (always visible) */}
              <div className="flex items-center gap-2">
                <span className="text-white font-semibold text-base md:text-lg">{legendData.symbol}</span>
                {marketTick && (
                  <span className="flex items-center gap-1 text-xs text-teal-400">
                    <span className="w-1.5 h-1.5 bg-teal-400 rounded-full animate-pulse" />
                    LIVE
                  </span>
                )}
              </div>
              {/* Line 2: OHLC - hidden on mobile */}
              <div className="hidden md:flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs md:text-sm">
                <span className="text-gray-500">Open:</span>
                <span className="text-gray-300">{formatPrice(legendData.open)}</span>
                <span className="text-gray-500">High:</span>
                <span className="text-teal-400">{formatPrice(legendData.high)}</span>
                <span className="text-gray-500">Low:</span>
                <span className="text-red-400">{formatPrice(legendData.low)}</span>
                <span className="text-gray-500">Close:</span>
                <span className={legendData.change >= 0 ? 'text-teal-400' : 'text-red-400'}>
                  {formatPrice(legendData.close)}
                </span>
              </div>
              {/* Line 3: Change + Volume + Time - hidden on mobile */}
              <div className="hidden md:flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-gray-500">
                <span className={legendData.change >= 0 ? 'text-teal-400' : 'text-red-400'}>
                  {legendData.change >= 0 ? '+' : ''}{formatPrice(legendData.change)} ({legendData.changePercent.toFixed(2)}%)
                </span>
                {showVolumeIndicator && (
                  <>
                    <span>|</span>
                    <span>Vol: {formatVolume(legendData.volume)}</span>
                  </>
                )}
                <span>|</span>
                <span>{legendData.time}</span>
              </div>
            </>
          ) : (
            <span className="text-gray-500">Loading...</span>
          )}
        </div>

        {/* Interval Selector */}
        <div className="flex items-center gap-1 shrink-0">
          {INTERVALS.map((int) => (
            <button
              key={int.value}
              onClick={() => handleIntervalChange(int.value)}
              disabled={loading}
              className={`px-2.5 py-1 md:px-3 md:py-1.5 text-xs font-medium rounded transition-colors ${
                interval === int.value
                  ? 'bg-yellow-500 text-black'
                  : 'bg-gray-800 text-gray-400 hover:bg-gray-700 hover:text-white'
              } ${loading ? 'opacity-50 cursor-not-allowed' : ''}`}
            >
              {int.label}
            </button>
          ))}
        </div>
      </div>

      {/* Indicators Toggle */}
      <div className="flex items-center gap-3 px-3 py-2 border-b border-gray-800">
        <button
          onClick={() => setShowMAIndicators(!showMAIndicators)}
          className={`px-2 py-1 text-xs rounded transition-colors ${
            showMAIndicators
              ? 'bg-blue-600/20 text-blue-400 border border-blue-600'
              : 'bg-gray-800 text-gray-500 border border-gray-700 hover:text-gray-300'
          }`}
        >
          MA 20/50
        </button>
        <button
          onClick={() => setShowVolumeIndicator(!showVolumeIndicator)}
          className={`px-2 py-1 text-xs rounded transition-colors ${
            showVolumeIndicator
              ? 'bg-purple-600/20 text-purple-400 border border-purple-600'
              : 'bg-gray-800 text-gray-500 border border-gray-700 hover:text-gray-300'
          }`}
        >
          Volume
        </button>

        {/* Legend for MA */}
        {showMAIndicators && (
          <div className="flex items-center gap-3 ml-auto text-xs">
            <div className="flex items-center gap-1">
              <div className="w-3 h-0.5 bg-blue-500" />
              <span className="text-gray-500">SMA 20</span>
            </div>
            <div className="flex items-center gap-1">
              <div className="w-3 h-0.5 bg-yellow-500" />
              <span className="text-gray-500">SMA 50</span>
            </div>
          </div>
        )}

        {/* Position legend */}
        {showPositionLines && positions.length > 0 && (
          <div className="flex items-center gap-3 ml-auto text-xs">
            <div className="flex items-center gap-1">
              <div className="w-3 h-0.5 bg-blue-500" />
              <span className="text-gray-500">Entry</span>
            </div>
          </div>
        )}
      </div>

      {/* Loading Overlay */}
      {loading && (
        <div
          className="absolute inset-0 flex items-center justify-center bg-gray-900/70 z-10"
          style={{ top: '80px' }}
        >
          <div className="flex flex-col items-center gap-2">
            <div className="w-8 h-8 border-2 border-yellow-500 border-t-transparent rounded-full animate-spin" />
            <span className="text-gray-400 text-sm">Loading chart...</span>
          </div>
        </div>
      )}

      {/* Loading More Indicator (subtle, top-left corner) */}
      {loadingMore && (
        <div className="absolute top-24 left-4 z-10 flex items-center gap-2 bg-gray-800/90 px-3 py-1.5 rounded-full">
          <div className="w-3 h-3 border-2 border-yellow-500 border-t-transparent rounded-full animate-spin" />
          <span className="text-gray-400 text-xs">Loading history...</span>
        </div>
      )}

      {/* Chart Container */}
      <div ref={chartContainerRef} />
    </div>
  );
}

export default AdvancedChart;
