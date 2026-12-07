'use client';

import { useEffect, useCallback, useRef } from 'react';
import { create } from 'zustand';
import { shallow } from 'zustand/shallow';
import { toast } from 'sonner';

// WebSocket message types
export enum MessageType {
  SUBSCRIBE = 'subscribe',
  UNSUBSCRIBE = 'unsubscribe',
  MARKET_DATA = 'market_data',
  POSITION_UPDATE = 'position_update',
  ORDER_UPDATE = 'order_update',
  HEARTBEAT = 'heartbeat',
  ERROR = 'error',
  INFO = 'info',
  // Backend system messages
  CONNECTED = 'connected',
  SUBSCRIBED = 'subscribed',
  UNSUBSCRIBED = 'unsubscribed',
  SUBSCRIBE_RESPONSE = 'subscribe_response',
  UNSUBSCRIBE_RESPONSE = 'unsubscribe_response',
  AUTHENTICATED = 'authenticated',
  AUTH_RESPONSE = 'auth_response',
  PING = 'ping',
  PONG = 'pong',
  TRIGGER_FIRED = 'trigger_fired',
  TRIGGER_CANCELLED = 'trigger_cancelled',
}

// Market tick data interface
export interface MarketTick {
  symbol: string;
  ltp: number;
  open?: number;
  high?: number;
  low?: number;
  close?: number;
  volume?: number;
  timestamp: string;
  // Bid/Ask prices (Market Depth)
  bid?: number;
  ask?: number;
  bid_qty?: number;
  ask_qty?: number;
}

// Position update interface
export interface PositionUpdate {
  symbol: string;
  quantity: number;
  avg_price: number;
  current_price: number;
  pnl: number;
  pnl_percentage: number;
}

// Order update interface
export interface OrderUpdate {
  order_id: string;
  symbol: string;
  status: 'pending' | 'open' | 'filled' | 'cancelled' | 'rejected';
  filled_quantity: number;
  remaining_quantity: number;
}

// WebSocket store state
interface WebSocketStore {
  isConnected: boolean;
  isConnecting: boolean;
  error: string | null;
  lastHeartbeat: number | null;
  marketData: Record<string, MarketTick>;
  positions: Record<string, PositionUpdate>;
  subscriptions: Set<string>;
  balanceRefreshTrigger: number;
  setConnected: (connected: boolean) => void;
  setConnecting: (connecting: boolean) => void;
  setError: (error: string | null) => void;
  setLastHeartbeat: (timestamp: number) => void;
  updateMarketData: (symbol: string, data: MarketTick) => void;
  updatePosition: (symbol: string, data: PositionUpdate) => void;
  addSubscription: (symbol: string) => void;
  removeSubscription: (symbol: string) => void;
  clearSubscriptions: () => void;
  triggerBalanceRefresh: () => void;
}

// Global WebSocket store using zustand
export const useWebSocketStore = create<WebSocketStore>((set) => ({
  isConnected: false,
  isConnecting: false,
  error: null,
  lastHeartbeat: null,
  marketData: {},
  positions: {},
  subscriptions: new Set(),
  balanceRefreshTrigger: 0,
  setConnected: (connected) => set({ isConnected: connected, isConnecting: false }),
  setConnecting: (connecting) => set({ isConnecting: connecting }),
  setError: (error) => set({ error }),
  setLastHeartbeat: (timestamp) => set({ lastHeartbeat: timestamp }),
  updateMarketData: (symbol, data) =>
    set((state) => ({
      marketData: { ...state.marketData, [symbol]: data },
    })),
  updatePosition: (symbol, data) =>
    set((state) => ({
      positions: { ...state.positions, [symbol]: data },
    })),
  addSubscription: (symbol) =>
    set((state) => ({
      subscriptions: new Set([...state.subscriptions, symbol]),
    })),
  removeSubscription: (symbol) =>
    set((state) => {
      const newSubscriptions = new Set(state.subscriptions);
      newSubscriptions.delete(symbol);
      return { subscriptions: newSubscriptions };
    }),
  clearSubscriptions: () => set({ subscriptions: new Set() }),
  triggerBalanceRefresh: () =>
    set((state) => ({
      balanceRefreshTrigger: state.balanceRefreshTrigger + 1,
    })),
}));

// Singleton WebSocket instance shared across all hook instances
let globalWs: WebSocket | null = null;
let reconnectAttempts = 0;
let reconnectTimeout: NodeJS.Timeout | null = null;
let heartbeatTimeout: NodeJS.Timeout | null = null;

// Hook options
export interface UseWebSocketOptions {
  autoConnect?: boolean;
  reconnectInterval?: number;
  maxReconnectAttempts?: number;
  heartbeatInterval?: number;
  onConnect?: () => void;
  onDisconnect?: () => void;
  onError?: (error: string) => void;
  onMarketData?: (data: MarketTick) => void;
  onPositionUpdate?: (data: PositionUpdate) => void;
  onOrderUpdate?: (data: OrderUpdate) => void;
}

/**
 * WebSocket hook for real-time trading data
 *
 * Connects to the backend WebSocket server and handles:
 * - Market data subscriptions
 * - Position updates
 * - Order updates
 * - Auto-reconnection
 * - Heartbeat monitoring
 *
 * @example
 * ```tsx
 * const { subscribe, unsubscribe, isConnected } = useWebSocket({
 *   autoConnect: true,
 *   onMarketData: (tick) => console.log('Market update:', tick),
 * });
 *
 * useEffect(() => {
 *   subscribe('GOLD');
 *   return () => unsubscribe('GOLD');
 * }, []);
 * ```
 */
export function useWebSocket(options: UseWebSocketOptions = {}) {
  const {
    autoConnect = true,
    reconnectInterval = 5000,
    maxReconnectAttempts = 10,
    heartbeatInterval = 30000,
    onConnect,
    onDisconnect,
    onError,
    onMarketData,
    onPositionUpdate,
    onOrderUpdate,
  } = options;

  const store = useWebSocketStore();

  // Get authentication token from Supabase session
  const getAuthToken = useCallback(async (): Promise<string | null> => {
    try {
      // Import dynamically to avoid SSR issues
      const { createClient } = await import('@/lib/supabase/client');
      const supabase = createClient();
      const { data: { session } } = await supabase.auth.getSession();
      return session?.access_token || null;
    } catch (error) {
      console.error('Failed to get auth token:', error);
      return null;
    }
  }, []);

  // Send heartbeat
  const sendHeartbeat = useCallback(() => {
    if (globalWs?.readyState === WebSocket.OPEN) {
      globalWs.send(JSON.stringify({ type: MessageType.HEARTBEAT }));
      store.setLastHeartbeat(Date.now());
    }
  }, [store]);

  // Start heartbeat timer
  const startHeartbeat = useCallback(() => {
    if (heartbeatTimeout) {
      clearInterval(heartbeatTimeout);
    }
    heartbeatTimeout = setInterval(sendHeartbeat, heartbeatInterval);
  }, [sendHeartbeat, heartbeatInterval]);

  // Stop heartbeat timer
  const stopHeartbeat = useCallback(() => {
    if (heartbeatTimeout) {
      clearInterval(heartbeatTimeout);
      heartbeatTimeout = null;
    }
  }, []);

  // Handle incoming WebSocket messages
  const handleMessage = useCallback(
    (event: MessageEvent) => {
      try {
        const message = JSON.parse(event.data);

        switch (message.type) {
          case MessageType.MARKET_DATA:
            if (message.data) {
              store.updateMarketData(message.data.symbol, message.data);
              onMarketData?.(message.data);
            }
            break;

          case MessageType.POSITION_UPDATE:
            if (message.data) {
              // Transform backend camelCase to frontend snake_case
              const positionData: PositionUpdate = {
                symbol: message.data.symbol,
                quantity: message.data.quantity ?? 0,
                avg_price: message.data.entryPrice ?? message.data.avg_price ?? 0,
                current_price: message.data.currentPrice ?? message.data.current_price ?? 0,
                pnl: message.data.pnl ?? 0,
                pnl_percentage: message.data.pnlPercent ?? message.data.pnl_percentage ?? 0,
              };
              store.updatePosition(positionData.symbol, positionData);
              onPositionUpdate?.(positionData);
            }
            break;

          case MessageType.ORDER_UPDATE:
            if (message.data) {
              onOrderUpdate?.(message.data);
            }
            break;

          case MessageType.HEARTBEAT:
            store.setLastHeartbeat(Date.now());
            break;

          case MessageType.ERROR:
            const errorMsg = message.message || 'Unknown WebSocket error';
            console.error('WebSocket error:', errorMsg);
            store.setError(errorMsg);
            onError?.(errorMsg);
            break;

          case MessageType.INFO:
            console.debug('WebSocket info:', message.message);
            break;

          // Backend system messages (informational only)
          case MessageType.CONNECTED:
          case MessageType.SUBSCRIBED:
          case MessageType.UNSUBSCRIBED:
          case MessageType.SUBSCRIBE_RESPONSE:
          case MessageType.UNSUBSCRIBE_RESPONSE:
          case MessageType.AUTHENTICATED:
          case MessageType.AUTH_RESPONSE:
            console.debug(`WebSocket: ${message.type}`, message.data);
            break;

          case MessageType.PING:
            // Backend ping is just a heartbeat check, no response needed
            store.setLastHeartbeat(Date.now());
            break;

          case MessageType.PONG:
            // Pong received, update heartbeat
            store.setLastHeartbeat(Date.now());
            break;

          case MessageType.TRIGGER_FIRED: {
            const d = message.data;
            const typeLabel = d.triggerType === 'STOP_LOSS' ? 'SL' : 'TP';
            const pnlStr = d.pnl >= 0 ? `+₹${d.pnl.toFixed(2)}` : `-₹${Math.abs(d.pnl).toFixed(2)}`;
            toast.info(
              `${typeLabel} triggered: ${d.quantity} lot${d.quantity !== 1 ? 's' : ''} ${d.symbol} closed @ ₹${d.executionPrice} (P&L: ${pnlStr})`,
              { duration: 6000 }
            );
            break;
          }

          case MessageType.TRIGGER_CANCELLED: {
            const d = message.data;
            const reason = d.reason ? d.reason.replace(/_/g, ' ').toLowerCase() : 'unknown';
            toast.info(`Trigger cancelled: ${reason}`, { duration: 4000 });
            break;
          }

          default:
            console.warn('Unknown message type:', message.type);
        }
      } catch (error) {
        console.error('Failed to parse WebSocket message:', error);
      }
    },
    [store, onMarketData, onPositionUpdate, onOrderUpdate, onError]
  );

  // Connect to WebSocket
  const connect = useCallback(async () => {
    if (globalWs?.readyState === WebSocket.OPEN) {
      console.log('WebSocket already connected');
      return;
    }

    if (store.isConnecting) {
      console.log('WebSocket connection in progress');
      return;
    }

    store.setConnecting(true);
    store.setError(null);

    try {
      // Get authentication token
      const token = await getAuthToken();

      // Validate WebSocket URL - use production URL if not set
      const wsUrl =
        process.env.NEXT_PUBLIC_WS_URL ||
        (typeof window !== "undefined" &&
        window.location.hostname === "app.astrader.co.in"
          ? "wss://astrader-app-mono-repo-production.up.railway.app/api/ws"
          : "ws://localhost:8000/api/ws");

      if (!wsUrl) {
        console.error("[WS] NEXT_PUBLIC_WS_URL not configured");
        const errorMsg =
          "WebSocket URL not configured. Please check environment variables.";
        store.setError(errorMsg);
        store.setConnecting(false);
        onError?.(errorMsg);
        return;
      }

      console.log("[WS] Connecting to:", wsUrl);

      // Build WebSocket URL with auth token if available
      const url = token ? `${wsUrl}?token=${token}` : wsUrl;

      const ws = new WebSocket(url);
      globalWs = ws;

      ws.onopen = async () => {
        console.log("[WS] Connected to server");

        // Small delay to ensure server is ready (100ms)
        await new Promise((resolve) => setTimeout(resolve, 100));

        // Send all pending subscriptions BEFORE setting connected=true
        // This prevents race condition where components try to subscribe
        // before we've resubscribed to pending symbols
        const subscriptions = Array.from(store.subscriptions);

        if (subscriptions.length > 0) {
          console.log("[WS] Sending subscriptions:", subscriptions);
          ws.send(
            JSON.stringify({
              type: MessageType.SUBSCRIBE,
              symbols: subscriptions,
            }),
          );
        }

        // Now set connected and start heartbeat
        store.setConnected(true);
        reconnectAttempts = 0; // Reset counter on successful connection
        store.setError(null);
        startHeartbeat();
        onConnect?.();
      };

      ws.onmessage = handleMessage;

      ws.onerror = (error) => {
        console.error("[WS] Error:", error);
        console.error("[WS] Connection state:", {
          readyState: ws.readyState,
          url: ws.url,
          reconnectAttempts,
        });

        // Only set error state after first connection attempt
        if (reconnectAttempts > 0) {
          const errorMsg = "WebSocket connection error";
          store.setError(errorMsg);
          onError?.(errorMsg);
        }
      };

      ws.onclose = () => {
        console.log("[WS] Disconnected");
        store.setConnected(false);
        stopHeartbeat();
        onDisconnect?.();

        // Attempt reconnection if not max attempts
        if (reconnectAttempts < maxReconnectAttempts) {
          reconnectAttempts++;
          console.log(
            `[WS] Reconnecting... (attempt ${reconnectAttempts}/${maxReconnectAttempts})`,
          );

          reconnectTimeout = setTimeout(() => {
            connect();
          }, reconnectInterval);
        } else {
          const errorMsg =
            "Max reconnection attempts reached. Please refresh the page.";
          console.error(`[WS] ${errorMsg}`);
          store.setError(errorMsg);
          onError?.(errorMsg);
        }
      };
    } catch (error) {
      const errorMsg = error instanceof Error ? error.message : 'Failed to connect';
      console.error('WebSocket connection failed:', errorMsg);
      store.setConnecting(false);
      store.setError(errorMsg);
      onError?.(errorMsg);
    }
  }, [
    store,
    getAuthToken,
    handleMessage,
    startHeartbeat,
    stopHeartbeat,
    onConnect,
    onDisconnect,
    onError,
    reconnectInterval,
    maxReconnectAttempts,
  ]);

  // Disconnect from WebSocket
  const disconnect = useCallback(() => {
    if (reconnectTimeout) {
      clearTimeout(reconnectTimeout);
      reconnectTimeout = null;
    }

    stopHeartbeat();

    if (globalWs) {
      globalWs.close();
      globalWs = null;
    }

    store.setConnected(false);
    store.setConnecting(false);
  }, [store, stopHeartbeat]);

  // Subscribe to symbol
  const subscribe = useCallback(
    (symbol: string) => {
      console.debug(`[WS] Subscribing to ${symbol}`);

      // Always add to store - this queues it for when WS connects/reconnects
      store.addSubscription(symbol);

      // Try to send immediately if WS is open
      if (globalWs?.readyState === WebSocket.OPEN) {
        const message = {
          type: MessageType.SUBSCRIBE,
          symbols: [symbol],
        };
        console.debug('[WS] Sending subscribe message:', message);
        globalWs.send(JSON.stringify(message));
      } else {
        console.debug(`[WS] Queued subscription for ${symbol}`);
        // Subscription is already in store, will be sent in ws.onopen callback
      }
    },
    [store]
  );

  // Unsubscribe from symbol
  const unsubscribe = useCallback(
    (symbol: string) => {
      store.removeSubscription(symbol);

      if (globalWs?.readyState === WebSocket.OPEN) {
        globalWs.send(
          JSON.stringify({
            type: MessageType.UNSUBSCRIBE,
            symbols: [symbol],
          })
        );
      }
    },
    [store]
  );

  // Auto-connect on mount
  useEffect(() => {
    if (autoConnect) {
      connect();
    }

    // DON'T disconnect on unmount - we use a singleton WebSocket
    // that should stay connected across all components
    // Individual components should just unsubscribe from their symbols
  }, [autoConnect, connect]); // Only run on mount/unmount

  return {
    isConnected: store.isConnected,
    isConnecting: store.isConnecting,
    error: store.error,
    connect,
    disconnect,
    subscribe,
    unsubscribe,
    marketData: store.marketData,
    positions: store.positions,
  };
}

/**
 * Hook to get market data for a specific symbol
 *
 * @example
 * ```tsx
 * const tick = useMarketData('GOLD');
 * console.log('Gold price:', tick?.ltp);
 * ```
 */
export function useMarketData(symbol: string): MarketTick | null {
  return useWebSocketStore((state) => state.marketData[symbol] || null);
}

/**
 * Hook to get position data for a specific symbol
 *
 * @example
 * ```tsx
 * const position = usePosition('GOLD');
 * console.log('P&L:', position?.pnl);
 * ```
 */
export function usePosition(symbol: string): PositionUpdate | null {
  return useWebSocketStore((state) => state.positions[symbol] || null);
}
