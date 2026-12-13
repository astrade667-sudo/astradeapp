'use client';

import { createClient } from '@/lib/supabase/client';
import { getApiBaseUrl } from '@/lib/api/base-url';

const API_BASE_URL = getApiBaseUrl();

// Types
export interface Exchange {
  exchange: string;
  name: string;
  count: number;
  loaded: boolean;
  enabled: boolean;
  priority: number;
  instrument_types: string[];
}

export interface Instrument {
  symbol: string;
  name: string;
  exchange: string;
  token: string;
  lot_size: number;
  tick_size: number;
  multiplier: number;
  intraday_margin_percentage: number;
  carry_forward_margin_percentage: number;
  instrument_type?: string;
  full_symbol?: string;
  last_price?: number;
  ltp?: number;
  change?: number;
  changePercent?: number;
  source?: string;
  // Contract expiry fields
  expiry?: string;
  expiry_date?: string;
}

export interface WatchlistItem {
  symbol: string;
  name: string;
  exchange: string;
  last_price?: number;
  change?: number;
  change_percentage?: number;
}

export type OrderType = 'MARKET' | 'LIMIT' | 'STOP';
export type OrderSide = 'BUY' | 'SELL';
export type PositionType = 'INTRADAY' | 'CARRY_FORWARD';
export type OrderStatus = 'pending' | 'open' | 'filled' | 'executed' | 'cancelled' | 'rejected' | 'PENDING' | 'OPEN' | 'FILLED' | 'EXECUTED' | 'CANCELLED' | 'REJECTED';

export interface PlaceOrderRequest {
  symbol: string;
  order_type: OrderType;
  side: OrderSide;
  quantity: number;
  price?: number;
  position_type: PositionType;
  stop_loss?: number;
  take_profit?: number;
  // Idempotency key. Reused when retrying the SAME order after a timeout so a
  // submission that timed out on the client but succeeded on the server is not
  // duplicated (Issue #2).
  client_order_id?: string;
}

export interface Order {
  order_id: string;
  user_id: string;
  symbol: string;
  order_type: OrderType;
  side: OrderSide;
  quantity: number;
  filled_quantity: number;
  remaining_quantity: number;
  price: number;
  filled_price: number;
  position_type: PositionType;
  status: OrderStatus;
  stop_loss?: number;
  take_profit?: number;
  created_at: string;
  updated_at: string;
  filled_at?: string;
  cancelled_at?: string;
  brokerage_amount?: number;
}

export type PositionSide = 'LONG' | 'SHORT';

export interface Position {
  position_id: string;
  user_id: string;
  symbol: string;
  exchange?: string;
  full_symbol?: string;
  side: PositionSide;
  quantity: number;
  avg_price: number;
  current_price: number;
  pnl: number;
  pnl_percentage: number;
  position_type: PositionType;
  margin_used: number;
  created_at: string;
  updated_at: string;
}

// ==================== Trigger Order Types ====================

export type TriggerType = 'STOP_LOSS' | 'TAKE_PROFIT';
export type TriggerStatus = 'ACTIVE' | 'TRIGGERED' | 'CANCELLED' | 'FAILED';

export interface TriggerOrder {
  id: string;
  user_id: string;
  position_id: string;
  oco_group_id?: string;
  type: TriggerType;
  trigger_price: number;
  quantity: number;
  status: TriggerStatus;
  execution_price?: number;
  triggered_at?: string;
  cancelled_at?: string;
  cancel_reason?: string;
  symbol: string;
  exchange: string;
  side: string;
  created_at: string;
  updated_at: string;
}

export interface CreateTriggerParams {
  position_id: string;
  type: TriggerType;
  trigger_price: number;
  quantity: number;
}

export interface CreateOCOParams {
  position_id: string;
  triggers: Array<{
    type: TriggerType;
    trigger_price: number;
    quantity: number;
  }>;
}

// Backend returns camelCase, frontend uses snake_case - this transforms the response
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function transformPosition(raw: any): Position {
  return {
    position_id: raw.id || raw.position_id,
    user_id: raw.userId || raw.user_id,
    symbol: raw.symbol,
    exchange: raw.exchange,
    full_symbol: raw.fullSymbol || raw.full_symbol || (raw.exchange ? `${raw.exchange}:${raw.symbol}` : undefined),
    side: raw.side,
    quantity: raw.quantity ?? 0,
    avg_price: raw.entryPrice ?? raw.avg_price ?? 0,
    current_price: raw.currentPrice ?? raw.current_price ?? 0,
    pnl: raw.pnl ?? 0,
    pnl_percentage: raw.pnlPercent ?? raw.pnl_percentage ?? 0,
    position_type: raw.positionType || raw.position_type,
    margin_used: raw.marginUsed ?? raw.margin_used ?? 0,
    created_at: raw.createdAt || raw.created_at,
    updated_at: raw.updatedAt || raw.updated_at,
  };
}

export interface Transaction {
  transaction_id: string;
  user_id: string;
  transaction_type: 'DEPOSIT' | 'WITHDRAWAL' | 'CREDIT' | 'DEBIT' | 'BROKERAGE';
  amount: number;
  status: 'PENDING' | 'COMPLETED' | 'FAILED' | 'CANCELLED';
  description?: string;
  reference_id?: string;
  created_at: string;
  updated_at: string;
}

export interface ApiResponse<T> {
  success: boolean;
  data?: T;
  error?: string;
  message?: string;
}

// Cache auth token to avoid repeated getSession() calls
let authTokenCache: { token: string; expiresAt: number } | null = null;

/**
 * Get authentication headers with Supabase JWT token
 */
async function getAuthHeaders(): Promise<HeadersInit> {
  const headers: HeadersInit = {
    'Content-Type': 'application/json',
  };

  // Use cached token if still valid (with 60s buffer before expiry)
  const now = Math.floor(Date.now() / 1000);
  if (authTokenCache && authTokenCache.expiresAt > now + 60) {
    headers['Authorization'] = `Bearer ${authTokenCache.token}`;
    return headers;
  }

  // Cache miss or expired — fetch fresh session
  const supabase = createClient();
  const {
    data: { session },
  } = await supabase.auth.getSession();

  if (session?.access_token) {
    headers['Authorization'] = `Bearer ${session.access_token}`;
    authTokenCache = {
      token: session.access_token,
      expiresAt: session.expires_at ?? now + 3600,
    };
  } else {
    authTokenCache = null;
  }

  return headers;
}

/**
 * Generic API request wrapper
 */
async function apiRequest<T>(
  endpoint: string,
  options?: RequestInit
): Promise<ApiResponse<T>> {
  // Abort requests that hang so callers (and pollers) never stack up forever.
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 20000);
  try {
    const headers = await getAuthHeaders();

    const response = await fetch(`${API_BASE_URL}${endpoint}`, {
      ...options,
      signal: options?.signal ?? controller.signal,
      headers: {
        ...headers,
        ...options?.headers,
      },
    });

    // Check if response is JSON
    const contentType = response.headers.get('content-type');
    const isJson = contentType && contentType.includes('application/json');

    let data: any;
    try {
      if (isJson) {
        data = await response.json();
      } else {
        // Try to parse as text
        const text = await response.text();
        // Attempt to parse as JSON anyway (in case content-type is wrong)
        try {
          data = JSON.parse(text);
        } catch {
          // If parsing fails, use text as error message
          data = { detail: text || response.statusText };
        }
      }
    } catch (parseError) {
      console.error('Failed to parse response:', parseError);
      return {
        success: false,
        error: `Invalid response format: ${response.statusText}`,
      };
    }

    if (!response.ok) {
      // Extract error message, ensuring it's a string
      let errorMessage: string;
      if (typeof data === 'string') {
        errorMessage = data;
      } else if (data.detail) {
        // Handle FastAPI validation errors which might be objects
        errorMessage = typeof data.detail === 'string'
          ? data.detail
          : JSON.stringify(data.detail);
      } else if (data.message) {
        errorMessage = typeof data.message === 'string'
          ? data.message
          : JSON.stringify(data.message);
      } else {
        errorMessage = `HTTP ${response.status}: ${response.statusText}`;
      }

      return {
        success: false,
        error: errorMessage,
      };
    }

    return {
      success: true,
      data: data,
    };
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') {
      return { success: false, error: 'Request timed out. Please try again.' };
    }
    console.error('API request failed:', error);
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Network error',
    };
  } finally {
    clearTimeout(timeoutId);
  }
}

// ==================== Market API ====================

/**
 * Get available exchanges with instrument counts
 */
export interface MarketStatus {
  isMarketOpen: boolean;
  currentTime: string;
  exchanges: Record<string, {
    isOpen: boolean;
    reason: string;
    hours: { open: string; close: string } | null;
  }>;
  dataSource: string;
  tradingDay: boolean;
}

export async function getMarketStatus(): Promise<ApiResponse<MarketStatus>> {
  return apiRequest<MarketStatus>('/market/status');
}

export async function getExchanges(): Promise<ApiResponse<Exchange[]>> {
  const response = await apiRequest<{ data: Exchange[] }>('/market/exchanges');

  if (response.success && response.data) {
    return {
      success: true,
      data: response.data.data,
    };
  }

  return response as ApiResponse<Exchange[]>;
}

/**
 * Get all available trading instruments with filtering and pagination
 */
export async function getInstruments(params?: {
  exchange?: string;
  search?: string;
  limit?: number;
  offset?: number;
}): Promise<ApiResponse<{ instruments: Instrument[]; total: number; limit: number; offset: number }>> {
  const query = new URLSearchParams();

  if (params?.exchange) {
    query.set('exchange', params.exchange);
  }
  if (params?.search) {
    query.set('search', params.search);
  }
  if (params?.limit !== undefined) {
    query.set('limit', params.limit.toString());
  }
  if (params?.offset !== undefined) {
    query.set('offset', params.offset.toString());
  }

  const queryString = query.toString();
  const endpoint = queryString ? `/market/instruments?${queryString}` : '/market/instruments';

  const response = await apiRequest<{ data: { instruments: Instrument[]; total: number; limit: number; offset: number } }>(endpoint);

  if (response.success && response.data) {
    return {
      success: true,
      data: response.data.data,
    };
  }

  return response as ApiResponse<{ instruments: Instrument[]; total: number; limit: number; offset: number }>;
}

// Module-level instrument cache (shared across components)
const instrumentCache: Map<string, { data: Instrument; timestamp: number }> = new Map();
const INSTRUMENT_CACHE_TTL = 5 * 60 * 1000; // 5 minutes

/**
 * Get a single instrument by symbol with caching
 */
export async function getInstrument(symbol: string): Promise<ApiResponse<Instrument>> {
  // Check cache first
  const cached = instrumentCache.get(symbol);
  if (cached && Date.now() - cached.timestamp < INSTRUMENT_CACHE_TTL) {
    return { success: true, data: cached.data };
  }

  const response = await apiRequest<{ data: Instrument }>(`/market/instruments/${encodeURIComponent(symbol)}`);

  if (response.success && response.data) {
    const instrument = response.data.data;
    instrumentCache.set(symbol, { data: instrument, timestamp: Date.now() });
    return { success: true, data: instrument };
  }

  return response as ApiResponse<Instrument>;
}

/**
 * Get current price for a symbol
 */
export async function getPrice(symbol: string): Promise<ApiResponse<{ symbol: string; ltp: number }>> {
  return apiRequest<{ symbol: string; ltp: number }>(`/market/price/${symbol}`);
}

/**
 * Get candle data for charting
 */
export async function getCandles(
  symbol: string,
  interval: string = '1m',
  fromDate?: string,
  toDate?: string
): Promise<ApiResponse<any[]>> {
  const params = new URLSearchParams({
    interval,
    ...(fromDate && { from_date: fromDate }),
    ...(toDate && { to_date: toDate }),
  });

  return apiRequest<any[]>(`/market/candles/${symbol}?${params}`);
}

// ==================== Watchlist API ====================

/**
 * Get user's watchlist
 */
export async function getWatchlist(): Promise<ApiResponse<WatchlistItem[]>> {
  return apiRequest<WatchlistItem[]>('/watchlist');
}

/**
 * Add symbol to watchlist
 */
export async function addToWatchlist(
  symbol: string,
  exchange: string = 'MCX'
): Promise<ApiResponse<{ message: string }>> {
  return apiRequest<{ message: string }>('/watchlist', {
    method: 'POST',
    body: JSON.stringify({ symbol, exchange }),
  });
}

/**
 * Remove symbol from watchlist
 */
export async function removeFromWatchlist(symbol: string): Promise<ApiResponse<{ message: string }>> {
  return apiRequest<{ message: string }>(`/watchlist/${encodeURIComponent(symbol)}`, {
    method: 'DELETE',
  });
}

// ==================== Orders API ====================

/**
 * Place a new order
 */
export async function placeOrder(orderData: PlaceOrderRequest): Promise<ApiResponse<Order>> {
  return apiRequest<Order>('/orders', {
    method: 'POST',
    body: JSON.stringify(orderData),
  });
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function transformOrder(raw: any): Order {
  return {
    order_id: raw.order_id ?? raw.id ?? '',
    user_id: raw.user_id ?? raw.userId ?? '',
    symbol: raw.symbol ?? '',
    order_type: raw.order_type ?? raw.orderType ?? 'MARKET',
    side: raw.side ?? 'BUY',
    quantity: raw.quantity ?? 0,
    filled_quantity: raw.filled_quantity ?? raw.executedQuantity ?? 0,
    remaining_quantity: raw.remaining_quantity ?? 0,
    price: raw.price ?? 0,
    filled_price: raw.filled_price ?? raw.executedPrice ?? 0,
    position_type: raw.position_type ?? raw.positionType ?? 'INTRADAY',
    status: (raw.status ?? '').toLowerCase() as OrderStatus,
    stop_loss: raw.stop_loss ?? raw.stopLoss,
    take_profit: raw.take_profit ?? raw.takeProfit,
    created_at: raw.created_at ?? raw.createdAt ?? '',
    updated_at: raw.updated_at ?? raw.updatedAt ?? '',
    filled_at: raw.filled_at ?? raw.executedAt,
    cancelled_at: raw.cancelled_at ?? raw.cancelledAt,
    brokerage_amount: raw.brokerage_amount ?? raw.brokerageAmount,
  };
}

/**
 * Get all orders (optionally filter by status)
 */
export async function getOrders(status?: OrderStatus): Promise<ApiResponse<Order[]>> {
  const params = status ? `?status=${status}` : '';
  const result = await apiRequest<Order[]>(`/orders${params}`);
  if (result.success && result.data) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    result.data = (result.data as any[]).map(transformOrder);
  }
  return result;
}

/**
 * Get a specific order by ID
 */
export async function getOrder(orderId: string): Promise<ApiResponse<Order>> {
  return apiRequest<Order>(`/orders/${orderId}`);
}

/**
 * Cancel an order
 */
export async function cancelOrder(orderId: string): Promise<ApiResponse<{ message: string; order: Order }>> {
  return apiRequest<{ message: string; order: Order }>(`/orders/${orderId}`, {
    method: 'DELETE',
  });
}

/**
 * Modify an existing order
 */
export async function modifyOrder(
  orderId: string,
  updates: {
    quantity?: number;
    price?: number;
    stop_loss?: number;
    take_profit?: number;
  }
): Promise<ApiResponse<Order>> {
  return apiRequest<Order>(`/orders/${orderId}/modify`, {
    method: 'PUT',
    body: JSON.stringify(updates),
  });
}

// ==================== Positions API ====================

/**
 * Get all positions (optionally filter by position type)
 */
export async function getPositions(positionType?: PositionType): Promise<ApiResponse<Position[]>> {
  const params = positionType ? `?position_type=${positionType}` : '';
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const result = await apiRequest<any[]>(`/positions${params}`);

  // Transform backend camelCase to frontend snake_case
  if (result.success && result.data) {
    return {
      ...result,
      data: result.data.map(transformPosition),
    };
  }
  return result as ApiResponse<Position[]>;
}

/**
 * Get a specific position by ID
 */
export async function getPosition(positionId: string): Promise<ApiResponse<Position>> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const result = await apiRequest<any>(`/positions/${positionId}`);

  // Transform backend camelCase to frontend snake_case
  if (result.success && result.data) {
    return {
      ...result,
      data: transformPosition(result.data),
    };
  }
  return result as ApiResponse<Position>;
}

/**
 * Get position by symbol
 */
export async function getPositionBySymbol(symbol: string): Promise<ApiResponse<Position>> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const result = await apiRequest<any>(`/positions/symbol/${symbol}`);

  // Transform backend camelCase to frontend snake_case
  if (result.success && result.data) {
    return {
      ...result,
      data: transformPosition(result.data),
    };
  }
  return result as ApiResponse<Position>;
}

/**
 * Close a position (square off) — fully or partially.
 * If quantity is provided, only that many units are closed; otherwise the entire position is closed.
 */
export async function closePosition(
  positionId: string,
  quantity?: number
): Promise<ApiResponse<{ message: string; order: Order }>> {
  return apiRequest<{ message: string; order: Order }>(`/positions/${positionId}/close`, {
    method: 'POST',
    ...(quantity !== undefined && {
      body: JSON.stringify({ quantity }),
    }),
  });
}

/**
 * Close all positions with optional filter
 */
export async function closeAllPositions(
  filter?: 'all' | 'profit' | 'loss'
): Promise<ApiResponse<{ message: string; closed_count: number; failed_count: number }>> {
  const params = filter && filter !== 'all' ? `?type=${filter}` : '';
  return apiRequest(`/positions/close-all${params}`, { method: 'POST' });
}

/**
 * Update SL/TP for a position
 * @deprecated Use trigger order API (createTrigger, modifyTrigger) instead.
 * Kept for backwards compatibility during transition.
 */
export async function updatePosition(
  positionId: string,
  updates: {
    stop_loss?: number;
    take_profit?: number;
  }
): Promise<ApiResponse<Position>> {
  return apiRequest<Position>(`/positions/${positionId}/modify`, {
    method: 'PUT',
    body: JSON.stringify(updates),
  });
}

/**
 * Convert intraday position to carry forward
 */
export async function convertPosition(positionId: string): Promise<ApiResponse<Position>> {
  return apiRequest<Position>(`/positions/${positionId}/convert`, {
    method: 'POST',
  });
}

/**
 * Get closed positions history
 */
export async function getClosedPositionsHistory(limit: number = 50): Promise<ApiResponse<any[]>> {
  return apiRequest<any[]>(`/positions/history/closed?limit=${limit}`);
}

// ==================== User/Wallet API ====================

/**
 * Get user wallet balance
 */
export async function getWalletBalance(): Promise<
  ApiResponse<{
    wallet_balance: number;
    total_deposits: number;
    total_withdrawals: number;
    margin_used: number;
    unrealized_pnl: number;
    equity: number;
    free_margin: number;
    available_margin: number;
    user_id: string;
  }>
> {
  return apiRequest('/users/wallet-balance');
}

/**
 * Get user profile
 */
export async function getUserProfile(): Promise<
  ApiResponse<{
    user_id: string;
    email: string;
    full_name: string;
    phone?: string;
    created_at: string;
  }>
> {
  return apiRequest('/users/profile');
}

/**
 * Get user's wallet transaction history
 */
export async function getTransactions(
  page = 1,
  pageSize = 50,
  transactionType?: string
): Promise<ApiResponse<{ transactions: WalletTransaction[]; total: number; page: number; page_size: number }>> {
  const typeParam = transactionType ? `&transaction_type=${transactionType}` : ''
  return apiRequest(`/users/transactions?page=${page}&page_size=${pageSize}${typeParam}`)
}

export interface WalletTransaction {
  id: string
  user_id: string
  transaction_type: 'deposit' | 'withdrawal' | 'trade_buy' | 'trade_sell' | 'admin_credit' | 'admin_debit'
  amount: number
  balance_before: number
  balance_after: number
  reference_id?: string
  description: string
  created_at: string
  created_by: string
}

// ==================== Utility Functions ====================

/**
 * Calculate required margin for an order
 */
export function calculateMargin(
  instrument: Instrument,
  quantity: number,
  price: number,
  positionType: PositionType
): number {
  const marginPercentage =
    positionType === 'INTRADAY'
      ? instrument.intraday_margin_percentage
      : instrument.carry_forward_margin_percentage;

  const lotValue = price * quantity * instrument.multiplier;
  return (lotValue * marginPercentage) / 100;
}

/**
 * Calculate P&L for a position
 */
export function calculatePnL(
  side: OrderSide,
  quantity: number,
  avgPrice: number,
  currentPrice: number,
  multiplier: number
): { pnl: number; pnlPercentage: number } {
  const priceDiff = side === 'BUY' ? currentPrice - avgPrice : avgPrice - currentPrice;
  const pnl = priceDiff * quantity * multiplier;
  const pnlPercentage = (priceDiff / avgPrice) * 100;

  return {
    pnl: Number(pnl.toFixed(2)),
    pnlPercentage: Number(pnlPercentage.toFixed(2)),
  };
}

/**
 * Format currency (INR)
 */
export function formatCurrency(amount: number, decimals: number = 2): string {
  // Handle undefined, null, or NaN values
  if (amount === null || amount === undefined || isNaN(amount)) {
    return new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency: 'INR',
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    }).format(0);
  }
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(amount);
}

/**
 * Format percentage
 */
export function formatPercentage(value: number, decimals: number = 2): string {
  if (value === null || value === undefined || isNaN(value)) {
    return '0.00%';
  }
  const formatted = value.toFixed(decimals);
  return value >= 0 ? `+${formatted}%` : `${formatted}%`;
}

// ==================== Brokerage Functions ====================

export interface BrokerageRates {
  mcx_flat: number;      // MCX brokerage per lot (₹)
  nfo_per_lot: number;   // NFO/equity brokerage per lot (₹)
  nfo_options_flat: number;
  futures_percentage: number;
  min_brokerage: number;
  max_brokerage?: number;
}

/**
 * Get brokerage rates for current user
 */
export async function getBrokerageRates(): Promise<ApiResponse<BrokerageRates>> {
  return apiRequest('/brokerage/rates');
}

/**
 * Calculate brokerage for an order
 *
 * Brokerage is a flat amount PER LOT × number of lots (client schedule):
 *   MCX ₹50/lot, NFO/equities ₹1/lot. This mirrors the backend
 *   (app/core/brokerage.py) so the displayed estimate matches the charge.
 *
 * @param instrument - The trading instrument
 * @param quantity - Number of lots (can be fractional)
 * @param price - Order price per unit (unused; kept for signature stability)
 * @param rates - Brokerage rates (if not provided, uses client defaults)
 */
export function calculateBrokerage(
  instrument: Instrument,
  quantity: number,
  price: number,
  rates?: BrokerageRates
): number {
  const exchange = instrument.exchange?.toUpperCase();
  const perLot = exchange === 'MCX' ? (rates?.mcx_flat ?? 50) : (rates?.nfo_per_lot ?? 1);
  return perLot * Math.abs(quantity);
}

// ==================== DEPOSIT & WITHDRAWAL APIs ====================

export interface DepositRequest {
  id: string
  user_id: string
  amount_claimed: number | string
  payment_method: string
  usdt_amount?: number | string
  exchange_rate_inr?: number | string
  exchange_rate_updated_at?: string
  payment_reference: string
  payment_proof_url?: string
  status: 'pending' | 'approved' | 'rejected'
  approved_amount?: number | string
  admin_notes?: string
  created_at: string
  reviewed_at?: string
  reviewed_by?: string
}

/**
 * Create a new deposit request (User)
 */
export async function createDepositRequest(data: {
  amount_claimed: number
  payment_method: Exclude<PaymentMethod['id'], 'usdt'>
  payment_reference: string
  payment_proof_url?: string
} | {
  usdt_amount: string
  payment_method: 'usdt'
  payment_reference: string
  payment_proof_url?: string
}): Promise<ApiResponse<DepositRequest>> {
  return apiRequest('/deposits/request', {
    method: 'POST',
    body: JSON.stringify(data),
  })
}

/**
 * Get user's deposit requests (User)
 */
export async function getMyDepositRequests(): Promise<ApiResponse<DepositRequest[]>> {
  return apiRequest('/deposits/my-requests')
}

/**
 * Get pending deposits (Admin)
 */
export async function getPendingDeposits(
  page = 1,
  pageSize = 20
): Promise<ApiResponse<{ deposits: DepositRequest[]; total: number }>> {
  return apiRequest(`/admin/deposits/pending?page=${page}&page_size=${pageSize}`)
}

/**
 * Get deposit history (Admin)
 */
export async function getDepositHistory(
  status?: string,
  page = 1,
  pageSize = 20
): Promise<ApiResponse<{ deposits: DepositRequest[]; total: number }>> {
  const statusParam = status ? `&status=${status}` : ''
  return apiRequest(`/admin/deposits/history?page=${page}&page_size=${pageSize}${statusParam}`)
}

/**
 * Approve a deposit (Admin)
 */
export async function approveDeposit(
  depositId: string,
  data: { approved_amount: number; admin_notes?: string }
): Promise<ApiResponse<any>> {
  return apiRequest(`/admin/deposits/${depositId}/approve`, {
    method: 'POST',
    body: JSON.stringify(data),
  })
}

/**
 * Reject a deposit (Admin)
 */
export async function rejectDeposit(
  depositId: string,
  data: { admin_notes: string }
): Promise<ApiResponse<any>> {
  return apiRequest(`/admin/deposits/${depositId}/reject`, {
    method: 'POST',
    body: JSON.stringify(data),
  })
}

// ==================== WITHDRAWAL APIs ====================

export interface WithdrawalRequest {
  id: string
  user_id: string
  amount_requested: number
  approved_amount?: number
  bank_account_name: string
  bank_account_number: string
  bank_ifsc_code: string
  bank_name: string
  status: 'pending' | 'approved' | 'rejected'
  admin_notes?: string
  created_at: string
  reviewed_at?: string
  reviewed_by?: string
  user?: {
    email: string
    full_name: string
    phone_number?: string
  }
}

/**
 * Create a new withdrawal request (User)
 */
export async function createWithdrawalRequest(data: {
  amount_requested: number
  bank_account_name: string
  bank_account_number: string
  bank_ifsc_code: string
  bank_name: string
}): Promise<ApiResponse<WithdrawalRequest>> {
  return apiRequest('/withdrawals/request', {
    method: 'POST',
    body: JSON.stringify(data),
  })
}

/**
 * Get user's withdrawal requests (User)
 */
export async function getMyWithdrawalRequests(
  page = 1,
  pageSize = 20,
  status?: string
): Promise<ApiResponse<{ withdrawals: WithdrawalRequest[]; total: number; page: number; page_size: number }>> {
  const statusParam = status ? `&status=${status}` : ''
  return apiRequest(`/withdrawals/my-requests?page=${page}&page_size=${pageSize}${statusParam}`)
}

/**
 * Get pending withdrawals (Admin)
 */
export async function getPendingWithdrawals(
  page = 1,
  pageSize = 20
): Promise<ApiResponse<{ withdrawals: WithdrawalRequest[]; total: number }>> {
  return apiRequest(`/admin/withdrawals/pending?page=${page}&page_size=${pageSize}`)
}

/**
 * Get withdrawal history (Admin)
 */
export async function getWithdrawalHistory(
  status?: string,
  page = 1,
  pageSize = 20
): Promise<ApiResponse<{ withdrawals: WithdrawalRequest[]; total: number }>> {
  const statusParam = status ? `&status=${status}` : ''
  return apiRequest(`/admin/withdrawals/history?page=${page}&page_size=${pageSize}${statusParam}`)
}

/**
 * Approve a withdrawal (Admin)
 */
export async function approveWithdrawal(
  withdrawalId: string,
  data: { approved_amount: number; admin_notes?: string }
): Promise<ApiResponse<any>> {
  return apiRequest(`/admin/withdrawals/${withdrawalId}/approve`, {
    method: 'POST',
    body: JSON.stringify(data),
  })
}

/**
 * Reject a withdrawal (Admin)
 */
export async function rejectWithdrawal(
  withdrawalId: string,
  data: { admin_notes: string }
): Promise<ApiResponse<any>> {
  return apiRequest(`/admin/withdrawals/${withdrawalId}/reject`, {
    method: 'POST',
    body: JSON.stringify(data),
  })
}

// ==================== ADMIN DASHBOARD APIs ====================

export interface AdminStats {
  total_users: number
  total_balance: number
  pending_deposits: number
  approved_deposits: number
  rejected_deposits: number
  total_deposited: number
  pending_withdrawals: number
}

/**
 * Get admin dashboard statistics
 */
export async function getAdminStats(): Promise<ApiResponse<AdminStats>> {
  return apiRequest('/admin/stats')
}

// ==================== ADMIN USER MANAGEMENT APIs ====================

export interface AdminUser {
  id: string
  full_name: string | null
  email: string
  phone_number: string | null
  wallet_balance: number
  role: string
  status: string
  kyc_verified: boolean
  created_at: string
  updated_at: string
}

export interface AdminUsersListResponse {
  users: AdminUser[]
  total: number
  page: number
  page_size: number
}

/**
 * Get all users (Admin only)
 */
export async function getAdminUsers(
  page = 1,
  pageSize = 20
): Promise<ApiResponse<AdminUsersListResponse>> {
  return apiRequest(`/admin/users?page=${page}&page_size=${pageSize}`)
}

/**
 * Adjust user balance (Admin only)
 */
export async function adjustUserBalance(
  userId: string,
  data: {
    adjustment_type: 'credit' | 'debit'
    amount: number
    admin_notes: string
  }
): Promise<ApiResponse<{ message: string; new_balance: number }>> {
  // Backend expects { amount, description } where negative amount = debit
  const backendData = {
    amount: data.adjustment_type === 'debit' ? -data.amount : data.amount,
    description: data.admin_notes,
  }
  return apiRequest(`/admin/users/${userId}/adjust-balance`, {
    method: 'POST',
    body: JSON.stringify(backendData),
  })
}

/**
 * Create user (Admin only)
 */
export async function createAdminUser(data: {
  email: string
  password: string
  full_name: string
  phone_number?: string
  role: 'user' | 'admin'
  initial_balance?: string
}): Promise<ApiResponse<AdminUser>> {
  return apiRequest('/admin/users/create', {
    method: 'POST',
    body: JSON.stringify(data),
  })
}

// ==================== ADMIN USER STATEMENT APIs ====================

export interface ReconciliationSummary {
  is_reconciled: boolean
  first_break_at: string | null
  expected_balance: number
  actual_balance: number
  delta: number
  note: string | null
}

/**
 * Statement timeline entries are heterogeneous:
 * - kind === 'ledger' rows carry transaction_type/amount/balance_before/balance_after/description/created_at
 * - kind === 'trade' rows carry symbol/side/quantity/entry_price/exit_price/pnl/status/created_at
 */
export interface UserStatementResponse {
  user_id: string
  timeline: Array<Record<string, any>>
  reconciliation: ReconciliationSummary
}

export interface TradeEntry {
  kind?: string
  symbol: string
  exchange: string
  side: string
  quantity: number
  entry_price: number
  exit_price?: number | null
  pnl?: number | null
  status: string
  opened_at?: string | null
  closed_at?: string | null
}

export interface UserTradesResponse {
  user_id: string
  trades: TradeEntry[]
  total: number
  page: number
  page_size: number
}

/**
 * Get a user's full ledger + trade statement with reconciliation summary (Admin only)
 */
export async function getUserStatement(userId: string): Promise<ApiResponse<UserStatementResponse>> {
  return apiRequest(`/admin/users/${userId}/statement`)
}

/**
 * Get a user's trade history, paginated (Admin only)
 */
export async function getUserTrades(
  userId: string,
  page = 1,
  pageSize = 50
): Promise<ApiResponse<UserTradesResponse>> {
  return apiRequest(`/admin/users/${userId}/trades?page=${page}&page_size=${pageSize}`)
}

// ==================== ADMIN SETTINGS APIs ====================

export interface PlatformSetting {
  id: string
  setting_key: string
  setting_value: string
  setting_type: string
  description: string
}

export interface UserSettings {
  custom_brokerage_rate: number | null
  custom_margin_multiplier: number | null
  daily_trade_limit: number | null
  weekly_trade_limit: number | null
  max_position_size: number | null
  status: string
}

/**
 * Get platform settings (Admin only)
 */
export async function getPlatformSettings(): Promise<ApiResponse<{ settings: PlatformSetting[] }>> {
  return apiRequest('/admin/settings/platform')
}

/**
 * Update a platform setting (Admin only)
 */
export async function updatePlatformSetting(
  key: string,
  value: string
): Promise<ApiResponse<{ message: string }>> {
  return apiRequest(`/admin/settings/platform/${key}`, {
    method: 'PUT',
    body: JSON.stringify({ setting_value: value }),
  })
}

/**
 * Get user-specific settings (Admin only)
 */
export async function getUserSettings(userId: string): Promise<ApiResponse<UserSettings>> {
  return apiRequest(`/admin/settings/user/${userId}`)
}

/**
 * Update user-specific settings (Admin only)
 */
export async function updateUserSettings(
  userId: string,
  settings: Partial<UserSettings>
): Promise<ApiResponse<{ message: string }>> {
  return apiRequest(`/admin/settings/user/${userId}`, {
    method: 'PUT',
    body: JSON.stringify(settings),
  })
}

// ==================== NOTIFICATIONS APIs ====================

export interface Notification {
  id: string
  user_id: string
  type: 'deposit' | 'withdrawal' | 'order' | 'position'
  title: string
  message: string
  reference_id?: string
  is_read: boolean
  created_at: string
  read_at?: string
}

export interface NotificationsResponse {
  notifications: Notification[]
  unread_count: number
}

/**
 * Get user notifications
 */
export async function getNotifications(params?: {
  limit?: number
  unread_only?: boolean
}): Promise<ApiResponse<NotificationsResponse>> {
  const queryParams = new URLSearchParams()
  if (params?.limit) queryParams.append('limit', params.limit.toString())
  if (params?.unread_only) queryParams.append('unread_only', 'true')

  const query = queryParams.toString()
  return apiRequest(`/notifications${query ? `?${query}` : ''}`)
}

/**
 * Mark a notification as read
 */
export async function markNotificationRead(
  notificationId: string
): Promise<ApiResponse<{ success: boolean; notification: Notification }>> {
  return apiRequest(`/notifications/${notificationId}/read`, {
    method: 'PUT',
  })
}

/**
 * Mark all notifications as read
 */
export async function markAllNotificationsRead(): Promise<ApiResponse<{ success: boolean; updated_count: number }>> {
  return apiRequest('/notifications/mark-all-read', {
    method: 'PUT',
  })
}

/**
 * Get unread notification count
 */
export async function getUnreadCount(): Promise<ApiResponse<{ unread_count: number }>> {
  return apiRequest('/notifications/unread-count')
}

// ==================== ZERODHA ADMIN APIs ====================

export interface ZerodhaStatus {
  configured: boolean
  authenticated: boolean
  provider: string
  user_name?: string
  user_id?: string
}

export interface ZerodhaLoginUrl {
  login_url: string
}

export interface ZerodhaExchangeTokenResponse {
  access_token: string
  user_name: string
  user_id: string
  email?: string
}

export interface ZerodhaDeployResponse {
  success: boolean
  message: string
}

/**
 * Get Zerodha connection status (Admin only)
 */
export async function getZerodhaStatus(): Promise<ApiResponse<ZerodhaStatus>> {
  return apiRequest('/admin/zerodha/status')
}

/**
 * Generate Zerodha OAuth login URL (Admin only)
 */
export async function generateZerodhaLoginUrl(): Promise<ApiResponse<ZerodhaLoginUrl>> {
  return apiRequest('/admin/zerodha/login-url', { method: 'POST' })
}

/**
 * Exchange request_token for access_token (Admin only)
 */
export async function exchangeZerodhaToken(
  requestToken: string
): Promise<ApiResponse<ZerodhaExchangeTokenResponse>> {
  return apiRequest('/admin/zerodha/exchange-token', {
    method: 'POST',
    body: JSON.stringify({ request_token: requestToken }),
  })
}

/**
 * Save a renewed access token on the VPS and restart the backend (Admin only)
 */
export async function deployZerodhaToken(
  accessToken: string
): Promise<ApiResponse<ZerodhaDeployResponse>> {
  return apiRequest('/admin/zerodha/deploy', {
    method: 'POST',
    body: JSON.stringify({ access_token: accessToken }),
  })
}

// ==================== MARKET CONTROL APIs ====================

export interface MarketControlExchange {
  override: string
  is_open: boolean
  reason: string
  hours: { open: string; close: string } | null
  admin_closed: boolean
}

export interface MarketControlStatus {
  master: string
  reason: string
  exchanges: Record<string, MarketControlExchange>
}

export async function getMarketControlStatus(): Promise<ApiResponse<MarketControlStatus>> {
  return apiRequest('/admin/market-control/status')
}

export async function setMarketMasterOverride(
  status: string,
  reason: string
): Promise<ApiResponse<{ success: boolean; status: string; reason: string; positions_closed: number }>> {
  return apiRequest('/admin/market-control/master', {
    method: 'PUT',
    body: JSON.stringify({ status, reason }),
  })
}

export async function setExchangeOverride(
  exchange: string,
  status: string
): Promise<ApiResponse<{ success: boolean; exchange: string; status: string; positions_closed: number }>> {
  return apiRequest(`/admin/market-control/exchange/${exchange}`, {
    method: 'PUT',
    body: JSON.stringify({ status }),
  })
}

// ==================== Trigger Orders API ====================

export async function getTriggersForPosition(positionId: string): Promise<ApiResponse<TriggerOrder[]>> {
  const res = await apiRequest<{ triggers: TriggerOrder[] }>(`/triggers/?position_id=${positionId}&status=ACTIVE`);
  return { ...res, data: res.data?.triggers || [] } as ApiResponse<TriggerOrder[]>;
}

export async function getAllTriggers(status: string = 'ACTIVE'): Promise<ApiResponse<TriggerOrder[]>> {
  const res = await apiRequest<{ triggers: TriggerOrder[] }>(`/triggers/?status=${status}`);
  return { ...res, data: res.data?.triggers || [] } as ApiResponse<TriggerOrder[]>;
}

export async function getTriggerHistory(
  page: number = 1,
  limit: number = 50,
  type?: TriggerType,
  symbol?: string
): Promise<ApiResponse<{ triggers: TriggerOrder[]; total: number }>> {
  const params = new URLSearchParams({ page: String(page), limit: String(limit) });
  if (type) params.set('type', type);
  if (symbol) params.set('symbol', symbol);
  return apiRequest(`/triggers/history?${params.toString()}`);
}

export async function createTrigger(params: CreateTriggerParams): Promise<ApiResponse<{ triggers: TriggerOrder[] }>> {
  return apiRequest('/triggers/', {
    method: 'POST',
    body: JSON.stringify(params),
  });
}

export async function createOCOTrigger(params: CreateOCOParams): Promise<ApiResponse<{ triggers: TriggerOrder[] }>> {
  return apiRequest('/triggers/', {
    method: 'POST',
    body: JSON.stringify(params),
  });
}

export async function modifyTrigger(
  triggerId: string,
  updates: { trigger_price?: number; quantity?: number }
): Promise<ApiResponse<TriggerOrder>> {
  return apiRequest(`/triggers/${triggerId}`, {
    method: 'PUT',
    body: JSON.stringify(updates),
  });
}

export async function cancelTrigger(triggerId: string): Promise<ApiResponse<void>> {
  return apiRequest(`/triggers/${triggerId}`, { method: 'DELETE' });
}

export async function cancelAllTriggersForPosition(positionId: string): Promise<ApiResponse<void>> {
  return apiRequest(`/triggers/position/${positionId}`, { method: 'DELETE' });
}

// ============================================================================
// Deposit Payment Methods
// ============================================================================

/** Max QR upload size, mirrors MAX_IMAGE_BYTES in app/core/image_upload.py */
export const PAYMENT_QR_MAX_BYTES = 512_000

export interface PaymentMethod {
  id: 'qr_scan' | 'usdt' | 'upi' | 'bank'
  label: string
  // qr_scan + usdt
  image?: string
  // qr_scan + usdt + upi
  payee_name?: string
  // usdt
  network?: string
  wallet_address?: string
  // upi
  upi_id?: string
  // bank
  account_name?: string
  account_number?: string
  ifsc?: string
  bank_name?: string
}

export interface UsdtInrQuote {
  rate: string
  fetched_at: string
  refresh_interval_seconds: number
}

/**
 * Get the payment methods currently enabled for deposits.
 */
export async function getPaymentMethods(): Promise<ApiResponse<{ methods: PaymentMethod[] }>> {
  return apiRequest('/deposits/payment-methods')
}

/** Get the current server-side USDT/INR spot quote. */
export async function getUsdtInrQuote(): Promise<ApiResponse<UsdtInrQuote>> {
  return apiRequest('/deposits/usdt-rate')
}

/**
 * Upload and activate a new deposit QR image (Admin only).
 *
 * Does not go through apiRequest: getAuthHeaders() sets a JSON Content-Type,
 * and a multipart body needs the browser to set Content-Type itself so it can
 * include the boundary. So we take the auth header and drop the rest.
 */
export async function uploadPaymentQr(
  file: File,
  method: 'qr_scan' | 'usdt' = 'qr_scan'
): Promise<ApiResponse<{ success: boolean; image: string; size_bytes: number }>> {
  try {
    const headers = await getAuthHeaders() as Record<string, string>
    const authHeaders: Record<string, string> = {}
    if (headers['Authorization']) {
      authHeaders['Authorization'] = headers['Authorization']
    }

    const body = new FormData()
    body.append('file', file)
    body.append('method', method)

    const response = await fetch(`${API_BASE_URL}/admin/settings/payment-qr`, {
      method: 'POST',
      headers: authHeaders,
      body,
    })

    const data = await response.json().catch(() => ({}))

    if (!response.ok) {
      const detail = (data as any)?.detail
      return {
        success: false,
        error: typeof detail === 'string'
          ? detail
          : `HTTP ${response.status}: ${response.statusText}`,
      }
    }

    return { success: true, data }
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Failed to upload QR image',
    }
  }
}
