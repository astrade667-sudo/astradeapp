/**
 * TradingView Advanced Charts Type Declarations
 *
 * These types provide TypeScript support for the TradingView Charting Library.
 * The library is loaded dynamically via script tag.
 */

declare global {
  interface Window {
    TradingView?: TradingViewNamespace;
  }
}

interface TradingViewNamespace {
  widget: new (config: TradingViewWidgetConfig) => TradingViewWidget;
}

interface TradingViewWidget {
  _ready: boolean;
  onChartReady(callback: () => void): void;
  chart(): IChartWidget;
  remove(): void;
  save(callback: (state: object) => void): void;
  load(state: object): void;
  subscribe(event: string, callback: (...args: any[]) => void): void;
  unsubscribe(event: string, callback: (...args: any[]) => void): void;
  activeChart(): IChartWidget;
  setSymbol(symbol: string, interval: string, callback?: () => void): void;
  symbolInterval(): { symbol: string; interval: string };
}

interface IChartWidget {
  createPositionLine(): IPositionLine;
  createOrderLine(): IOrderLine;
  createShape(point: ShapePoint, options: ShapeOptions): EntityId | null;
  removeEntity(entityId: EntityId): void;
  setVisibleRange(range: TimeRange, options?: { percentRightMargin?: number }): Promise<void>;
  getVisibleRange(): TimeRange;
  priceFormatter(): IPriceFormatter;
  resolution(): string;
  setResolution(resolution: string): void;
  symbol(): string;
  setSymbol(symbol: string): void;
  resetData(): void;
}

interface IPositionLine {
  setPrice(price: number): IPositionLine;
  setQuantity(quantity: string): IPositionLine;
  setText(text: string): IPositionLine;
  setTooltip(tooltip: string): IPositionLine;
  setLineColor(color: string): IPositionLine;
  setBodyBackgroundColor(color: string): IPositionLine;
  setBodyTextColor(color: string): IPositionLine;
  setQuantityBackgroundColor(color: string): IPositionLine;
  setQuantityTextColor(color: string): IPositionLine;
  setBodyBorderColor(color: string): IPositionLine;
  setQuantityBorderColor(color: string): IPositionLine;
  setLineLength(length: number): IPositionLine;
  setLineStyle(style: number): IPositionLine;
  remove(): void;
}

interface IOrderLine {
  setPrice(price: number): IOrderLine;
  setQuantity(quantity: string): IOrderLine;
  setText(text: string): IOrderLine;
  setTooltip(tooltip: string): IOrderLine;
  setLineColor(color: string): IOrderLine;
  setBodyBackgroundColor(color: string): IOrderLine;
  setBodyTextColor(color: string): IOrderLine;
  setQuantityBackgroundColor(color: string): IOrderLine;
  setQuantityTextColor(color: string): IOrderLine;
  setBodyBorderColor(color: string): IOrderLine;
  setQuantityBorderColor(color: string): IOrderLine;
  setCancelButtonBackgroundColor(color: string): IOrderLine;
  setCancelButtonBorderColor(color: string): IOrderLine;
  setCancelButtonIconColor(color: string): IOrderLine;
  onCancel(callback: () => void): IOrderLine;
  onMove(callback: (price: number) => void): IOrderLine;
  remove(): void;
}

interface ShapePoint {
  time: number;
  price: number;
}

interface ShapeOptions {
  shape?: string;
  text?: string;
  lock?: boolean;
  disableSave?: boolean;
  disableSelection?: boolean;
  overrides?: object;
}

interface TimeRange {
  from: number;
  to: number;
}

interface IPriceFormatter {
  format(price: number): string;
}

type EntityId = string | number;

interface TradingViewWidgetConfig {
  container: HTMLElement | string;
  datafeed: IDatafeed;
  symbol: string;
  interval: string;
  library_path?: string;
  locale?: string;
  timezone?: string;
  fullscreen?: boolean;
  autosize?: boolean;
  width?: number | string;
  height?: number | string;
  theme?: 'light' | 'dark';
  debug?: boolean;
  disabled_features?: string[];
  enabled_features?: string[];
  overrides?: Record<string, any>;
  studies_overrides?: Record<string, any>;
  custom_css_url?: string;
  loading_screen?: {
    backgroundColor?: string;
    foregroundColor?: string;
  };
  toolbar_bg?: string;
  auto_save_delay?: number;
  drawings_access?: {
    type: 'black' | 'white';
    tools: Array<{ name: string; grayed?: boolean }>;
  };
}

// Datafeed Interface Types
interface IDatafeed {
  onReady(callback: OnReadyCallback): void;
  searchSymbols(
    userInput: string,
    exchange: string,
    symbolType: string,
    onResult: SearchSymbolsCallback
  ): void;
  resolveSymbol(
    symbolName: string,
    onResolve: ResolveCallback,
    onError: ErrorCallback
  ): void;
  getBars(
    symbolInfo: LibrarySymbolInfo,
    resolution: string,
    periodParams: PeriodParams,
    onResult: HistoryCallback,
    onError: ErrorCallback
  ): void;
  subscribeBars(
    symbolInfo: LibrarySymbolInfo,
    resolution: string,
    onTick: SubscribeBarsCallback,
    listenerGuid: string,
    onResetCacheNeededCallback: () => void
  ): void;
  unsubscribeBars(listenerGuid: string): void;
  getServerTime?(callback: (time: number) => void): void;
}

interface DatafeedConfiguration {
  supported_resolutions: string[];
  exchanges?: Array<{
    value: string;
    name: string;
    desc: string;
  }>;
  symbols_types?: Array<{
    name: string;
    value: string;
  }>;
  supports_marks?: boolean;
  supports_timescale_marks?: boolean;
  supports_time?: boolean;
  currency_codes?: string[];
}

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

interface PeriodParams {
  from: number;
  to: number;
  countBack?: number;
  firstDataRequest: boolean;
}

interface SearchSymbolResult {
  symbol: string;
  full_name: string;
  description: string;
  exchange: string;
  ticker: string;
  type: string;
}

type OnReadyCallback = (config: DatafeedConfiguration) => void;
type ResolveCallback = (symbolInfo: LibrarySymbolInfo) => void;
type ErrorCallback = (reason: string) => void;
type HistoryCallback = (bars: Bar[], meta: { noData: boolean }) => void;
type SubscribeBarsCallback = (bar: Bar) => void;
type SearchSymbolsCallback = (symbols: SearchSymbolResult[]) => void;

export {};
