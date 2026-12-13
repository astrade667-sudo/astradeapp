/**
 * TradingView Charting Library Custom Datafeed
 *
 * This adapter connects the TradingView Advanced Charts to our backend API
 * and WebSocket for real-time data updates.
 */

import { getCandles, getInstruments, type Instrument } from '@/lib/api/trading';
import { getWebSocketUrl } from '@/lib/api/base-url';

// TradingView datafeed types (from charting_library.d.ts)
interface LibrarySymbolInfo {
  name: string;
  full_name: string;
  description: string;
  type: string;
  session: string;
  timezone: string;
  ticker: string;
  exchange: string;
  minmov: number;
  pricescale: number;
  has_intraday: boolean;
  has_daily: boolean;
  has_weekly_and_monthly: boolean;
  supported_resolutions: string[];
  volume_precision: number;
  data_status: string;
}

interface Bar {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number;
}

interface DatafeedConfiguration {
  supported_resolutions: string[];
  exchanges: Array<{ value: string; name: string; desc: string }>;
  symbols_types: Array<{ name: string; value: string }>;
  supports_marks: boolean;
  supports_timescale_marks: boolean;
  supports_time: boolean;
}

interface PeriodParams {
  from: number;
  to: number;
  countBack?: number;
  firstDataRequest: boolean;
}

type OnReadyCallback = (config: DatafeedConfiguration) => void;
type ResolveCallback = (symbolInfo: LibrarySymbolInfo) => void;
type ErrorCallback = (reason: string) => void;
type HistoryCallback = (bars: Bar[], meta: { noData: boolean }) => void;
type SubscribeBarsCallback = (bar: Bar) => void;
type SearchSymbolsCallback = (symbols: any[]) => void;

// Resolution mapping: TradingView -> Backend API
const resolutionMap: Record<string, string> = {
  '1': '1m',
  '3': '3m',
  '5': '5m',
  '15': '15m',
  '30': '30m',
  '60': '1h',
  '120': '2h',
  '240': '4h',
  'D': '1d',
  '1D': '1d',
  'W': '1w',
  '1W': '1w',
  'M': '1M',
  '1M': '1M',
};

// Supported resolutions
const supportedResolutions = ['1', '5', '15', '30', '60', '240', 'D', 'W'];

// Cache for instruments data
let instrumentsCache: Instrument[] = [];
let instrumentsCacheTime = 0;
const CACHE_DURATION = 5 * 60 * 1000; // 5 minutes

// Active subscriptions for real-time updates
const subscriptions: Map<string, {
  symbolInfo: LibrarySymbolInfo;
  resolution: string;
  callback: SubscribeBarsCallback;
  lastBar: Bar | null;
}> = new Map();

// WebSocket connection for real-time updates
let wsConnection: WebSocket | null = null;
let wsConnecting = false;

/**
 * Load instruments from API with caching
 */
async function loadInstruments(): Promise<Instrument[]> {
  const now = Date.now();
  if (instrumentsCache.length > 0 && now - instrumentsCacheTime < CACHE_DURATION) {
    return instrumentsCache;
  }

  try {
    const result = await getInstruments({ limit: 500 });
    if (result.success && result.data?.instruments) {
      instrumentsCache = result.data.instruments;
      instrumentsCacheTime = now;
    }
  } catch (error) {
    console.error('[Datafeed] Failed to load instruments:', error);
  }

  return instrumentsCache;
}

/**
 * Find instrument by symbol
 */
async function findInstrument(symbol: string): Promise<Instrument | null> {
  const instruments = await loadInstruments();

  // Handle both formats: "GOLD" and "MCX:GOLD"
  const searchSymbol = symbol.includes(':') ? symbol.split(':')[1] : symbol;

  return instruments.find(inst =>
    inst.symbol === searchSymbol ||
    inst.full_symbol === symbol ||
    `${inst.exchange}:${inst.symbol}` === symbol
  ) || null;
}

/**
 * Connect to WebSocket for real-time updates
 */
function connectWebSocket(): void {
  if (wsConnection?.readyState === WebSocket.OPEN || wsConnecting) return;

  wsConnecting = true;
  const wsUrl = getWebSocketUrl();

  try {
    wsConnection = new WebSocket(wsUrl);

    wsConnection.onopen = () => {
      console.log('[Datafeed] WebSocket connected');
      wsConnecting = false;

      // Resubscribe to all active symbols using the backend's expected format
      const symbols: string[] = [];
      subscriptions.forEach((sub) => {
        const symbol = sub.symbolInfo.ticker || sub.symbolInfo.name;
        symbols.push(symbol);
      });
      if (symbols.length > 0) {
        wsConnection?.send(JSON.stringify({ type: 'subscribe', symbols }));
      }
    };

    wsConnection.onmessage = (event) => {
      try {
        const message = JSON.parse(event.data);

        // Handle market_data messages from the backend
        if (message.type === 'market_data' && message.data) {
          handleRealtimeTick(message.data);
        }
      } catch (error) {
        console.error('[Datafeed] WebSocket message parse error:', error);
      }
    };

    wsConnection.onerror = (error) => {
      console.error('[Datafeed] WebSocket error:', error);
      wsConnecting = false;
    };

    wsConnection.onclose = () => {
      console.log('[Datafeed] WebSocket disconnected');
      wsConnecting = false;
      wsConnection = null;

      // Attempt to reconnect after 5 seconds
      setTimeout(() => {
        if (subscriptions.size > 0) {
          connectWebSocket();
        }
      }, 5000);
    };
  } catch (error) {
    console.error('[Datafeed] WebSocket connection error:', error);
    wsConnecting = false;
  }
}

/**
 * Handle real-time tick data
 */
function handleRealtimeTick(tick: any): void {
  const symbol = tick.symbol;
  const price = tick.ltp || tick.last_price || tick.price;
  const timestamp = tick.timestamp ? new Date(tick.timestamp).getTime() : Date.now();

  subscriptions.forEach((sub, subscriberUID) => {
    const subSymbol = sub.symbolInfo.ticker || sub.symbolInfo.name;

    // Match symbol (handle both formats)
    if (subSymbol === symbol ||
        subSymbol === symbol.split(':')[1] ||
        `MCX:${subSymbol}` === symbol) {

      const resolution = sub.resolution;
      const periodMs = getResolutionMs(resolution);
      const barTime = Math.floor(timestamp / periodMs) * periodMs;

      if (sub.lastBar && sub.lastBar.time === barTime) {
        // Update existing bar
        const updatedBar: Bar = {
          time: barTime,
          open: sub.lastBar.open,
          high: Math.max(sub.lastBar.high, price),
          low: Math.min(sub.lastBar.low, price),
          close: price,
          volume: (sub.lastBar.volume || 0) + (tick.volume || 0),
        };
        sub.lastBar = updatedBar;
        sub.callback(updatedBar);
      } else {
        // New bar
        const newBar: Bar = {
          time: barTime,
          open: price,
          high: price,
          low: price,
          close: price,
          volume: tick.volume || 0,
        };
        sub.lastBar = newBar;
        sub.callback(newBar);
      }
    }
  });
}

/**
 * Get milliseconds for a resolution
 */
function getResolutionMs(resolution: string): number {
  const map: Record<string, number> = {
    '1': 60 * 1000,
    '3': 3 * 60 * 1000,
    '5': 5 * 60 * 1000,
    '15': 15 * 60 * 1000,
    '30': 30 * 60 * 1000,
    '60': 60 * 60 * 1000,
    '120': 2 * 60 * 60 * 1000,
    '240': 4 * 60 * 60 * 1000,
    'D': 24 * 60 * 60 * 1000,
    '1D': 24 * 60 * 60 * 1000,
    'W': 7 * 24 * 60 * 60 * 1000,
    '1W': 7 * 24 * 60 * 60 * 1000,
  };
  return map[resolution] || 60 * 1000;
}

/**
 * TradingView Custom Datafeed Implementation
 */
export const datafeed = {
  /**
   * Called when the library is ready
   */
  onReady(callback: OnReadyCallback): void {
    console.log('[Datafeed] onReady called');

    setTimeout(() => {
      callback({
        supported_resolutions: supportedResolutions,
        exchanges: [
          { value: 'MCX', name: 'MCX', desc: 'Multi Commodity Exchange' },
          { value: 'NFO', name: 'NFO', desc: 'NSE F&O' },
        ],
        symbols_types: [
          { name: 'Commodity', value: 'commodity' },
          { name: 'Futures', value: 'futures' },
        ],
        supports_marks: false,
        supports_timescale_marks: false,
        supports_time: true,
      });
    }, 0);
  },

  /**
   * Search for symbols
   */
  async searchSymbols(
    userInput: string,
    exchange: string,
    _symbolType: string,
    onResult: SearchSymbolsCallback
  ): Promise<void> {
    console.log('[Datafeed] searchSymbols:', userInput, exchange);

    const instruments = await loadInstruments();
    const searchTerm = userInput.toUpperCase();

    const results = instruments
      .filter(inst => {
        const matchesSearch = inst.symbol.includes(searchTerm) ||
                             inst.name.toUpperCase().includes(searchTerm);
        const matchesExchange = !exchange || inst.exchange === exchange;
        return matchesSearch && matchesExchange;
      })
      .slice(0, 30)
      .map(inst => ({
        symbol: inst.symbol,
        full_name: `${inst.exchange}:${inst.symbol}`,
        description: inst.name,
        exchange: inst.exchange,
        ticker: `${inst.exchange}:${inst.symbol}`,
        type: 'commodity',
      }));

    onResult(results);
  },

  /**
   * Resolve a symbol to its full info
   */
  async resolveSymbol(
    symbolName: string,
    onResolve: ResolveCallback,
    onError: ErrorCallback
  ): Promise<void> {
    console.log('[Datafeed] resolveSymbol:', symbolName);

    const instrument = await findInstrument(symbolName);

    if (!instrument) {
      console.error('[Datafeed] Symbol not found:', symbolName);
      onError(`Symbol ${symbolName} not found`);
      return;
    }

    // Calculate price scale based on tick size
    const tickSize = instrument.tick_size || 0.05;
    const pricescale = Math.round(1 / tickSize);

    const symbolInfo: LibrarySymbolInfo = {
      name: instrument.symbol,
      full_name: `${instrument.exchange}:${instrument.symbol}`,
      description: instrument.name,
      type: 'commodity',
      session: '0900-2330', // MCX trading hours
      timezone: 'Asia/Kolkata',
      ticker: `${instrument.exchange}:${instrument.symbol}`,
      exchange: instrument.exchange,
      minmov: 1,
      pricescale: pricescale,
      has_intraday: true,
      has_daily: true,
      has_weekly_and_monthly: true,
      supported_resolutions: supportedResolutions,
      volume_precision: 0,
      data_status: 'streaming',
    };

    console.log('[Datafeed] Symbol resolved:', symbolInfo);
    onResolve(symbolInfo);
  },

  /**
   * Get historical bars
   */
  async getBars(
    symbolInfo: LibrarySymbolInfo,
    resolution: string,
    periodParams: PeriodParams,
    onResult: HistoryCallback,
    onError: ErrorCallback
  ): Promise<void> {
    const { from, to, firstDataRequest } = periodParams;
    console.log('[Datafeed] getBars:', symbolInfo.ticker, resolution, new Date(from * 1000), new Date(to * 1000));

    try {
      const symbol = symbolInfo.ticker || symbolInfo.name;
      const interval = resolutionMap[resolution] || '1d';

      // Convert timestamps to ISO strings
      const fromDate = new Date(from * 1000).toISOString();
      const toDate = new Date(to * 1000).toISOString();

      const result = await getCandles(symbol, interval, fromDate, toDate);

      if (!result.success || !result.data) {
        console.log('[Datafeed] No data returned for', symbol);
        onResult([], { noData: true });
        return;
      }

      // Extract candles from response
      const candles = (result.data as any).candles || result.data;

      if (!candles || candles.length === 0) {
        console.log('[Datafeed] Empty candles array for', symbol);
        onResult([], { noData: true });
        return;
      }

      // Transform to TradingView format
      const bars: Bar[] = candles.map((candle: any) => ({
        time: new Date(candle.timestamp).getTime(),
        open: candle.open,
        high: candle.high,
        low: candle.low,
        close: candle.close,
        volume: candle.volume || 0,
      }));

      // Sort by time (ascending)
      bars.sort((a, b) => a.time - b.time);

      console.log('[Datafeed] Returning', bars.length, 'bars for', symbol);
      onResult(bars, { noData: bars.length === 0 });
    } catch (error) {
      console.error('[Datafeed] getBars error:', error);
      onError(`Failed to load data: ${error}`);
    }
  },

  /**
   * Subscribe to real-time updates
   */
  subscribeBars(
    symbolInfo: LibrarySymbolInfo,
    resolution: string,
    onTick: SubscribeBarsCallback,
    subscriberUID: string,
    _onResetCacheNeeded: () => void
  ): void {
    console.log('[Datafeed] subscribeBars:', symbolInfo.ticker, resolution, subscriberUID);

    // Store subscription
    subscriptions.set(subscriberUID, {
      symbolInfo,
      resolution,
      callback: onTick,
      lastBar: null,
    });

    // Connect WebSocket if not already connected
    connectWebSocket();

    // Subscribe to symbol using the backend's expected format
    const symbol = symbolInfo.ticker || symbolInfo.name;
    if (wsConnection?.readyState === WebSocket.OPEN) {
      wsConnection.send(JSON.stringify({ type: 'subscribe', symbols: [symbol] }));
    }
  },

  /**
   * Unsubscribe from real-time updates
   */
  unsubscribeBars(subscriberUID: string): void {
    console.log('[Datafeed] unsubscribeBars:', subscriberUID);

    const sub = subscriptions.get(subscriberUID);
    if (sub) {
      const symbol = sub.symbolInfo.ticker || sub.symbolInfo.name;

      // Unsubscribe from WebSocket using the backend's expected format
      if (wsConnection?.readyState === WebSocket.OPEN) {
        wsConnection.send(JSON.stringify({ type: 'unsubscribe', symbols: [symbol] }));
      }

      subscriptions.delete(subscriberUID);
    }

    // Close WebSocket if no more subscriptions
    if (subscriptions.size === 0 && wsConnection) {
      wsConnection.close();
      wsConnection = null;
    }
  },

  /**
   * Get server time
   */
  getServerTime(callback: (time: number) => void): void {
    callback(Math.floor(Date.now() / 1000));
  },
};

export default datafeed;
