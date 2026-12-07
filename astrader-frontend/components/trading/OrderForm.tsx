'use client';

import { useState, useEffect, useRef } from 'react';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import {
  placeOrder,
  getInstrument,
  getWalletBalance,
  getMarketStatus,
  calculateMargin,
  calculateBrokerage,
  getBrokerageRates,
  formatCurrency,
  type Instrument,
  type OrderType,
  type OrderSide,
  type PositionType,
  type PlaceOrderRequest,
  type BrokerageRates,
} from '@/lib/api/trading';
import { useMarketData } from '@/hooks/useWebSocket';

// Module-level cache for brokerage rates (5 minute TTL)
let brokerageRatesCache: { data: BrokerageRates | null; timestamp: number } | null = null;
const BROKERAGE_CACHE_TTL = 5 * 60 * 1000; // 5 minutes

async function getCachedBrokerageRates(): Promise<BrokerageRates | null> {
  const now = Date.now();
  if (brokerageRatesCache && now - brokerageRatesCache.timestamp < BROKERAGE_CACHE_TTL) {
    return brokerageRatesCache.data;
  }

  const result = await getBrokerageRates();
  if (result.success && result.data) {
    brokerageRatesCache = { data: result.data, timestamp: now };
    return result.data;
  }
  return null;
}
import {
  TrendingUp,
  TrendingDown,
  AlertCircle,
  Minus,
  Plus,
  Wallet,
  Shield,
  Target,
  ChevronDown,
  Loader2,
  Clock
} from 'lucide-react';

interface OrderFormProps {
  symbol: string;
  fullSymbol?: string;
  defaultSide?: OrderSide;
  onOrderPlaced?: () => void;
}

interface OrderFormData {
  order_type: OrderType;
  side: OrderSide;
  quantity: number;
  price: number;
  position_type: PositionType;
  stop_loss: number;
  take_profit: number;
}

export function OrderForm({ symbol, fullSymbol, defaultSide = 'BUY', onOrderPlaced }: OrderFormProps) {
  const [instrument, setInstrument] = useState<Instrument | null>(null);
  const [balance, setBalance] = useState<number>(0);
  const [isSubmitting, setIsSubmitting] = useState(false);
  // Idempotency (Issue #2): reuse the same key when retrying the SAME order
  // after a failure/timeout, so a timed-out-but-succeeded submit isn't
  // duplicated. Changing any order field starts a fresh key.
  const attemptRef = useRef<{ sig: string; id: string } | null>(null);
  const [calculatedMargin, setCalculatedMargin] = useState<number>(0);
  const [calculatedBrokerage, setCalculatedBrokerage] = useState<number>(0);
  const [brokerageRates, setBrokerageRates] = useState<BrokerageRates | null>(null);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [marketClosed, setMarketClosed] = useState<string | null>(null);
  const [marketHours, setMarketHours] = useState<{ open: string; close: string } | null>(null);

  const wsSymbol = fullSymbol || (instrument ? `${instrument.exchange}:${symbol}` : symbol);
  const tick = useMarketData(wsSymbol);

  const {
    register,
    handleSubmit,
    watch,
    setValue,
    formState: { errors },
  } = useForm<OrderFormData>({
    defaultValues: {
      order_type: 'MARKET',
      side: defaultSide,
      quantity: 1.0,
      price: 0,
      position_type: 'INTRADAY',
      stop_loss: 0,
      take_profit: 0,
    },
  });

  const orderType = watch('order_type');
  const side = watch('side');
  const quantity = watch('quantity');
  const price = watch('price');
  const positionType = watch('position_type');

  useEffect(() => {
    loadInstrument();
    loadBalance();
  }, [symbol]);

  // Check market status when instrument is loaded (we need the exchange)
  useEffect(() => {
    if (!instrument) return;

    const checkMarketStatus = async () => {
      const result = await getMarketStatus();
      if (result.success && result.data) {
        const exchangeStatus = result.data.exchanges[instrument.exchange];
        if (exchangeStatus && !exchangeStatus.isOpen) {
          setMarketClosed(exchangeStatus.reason);
          setMarketHours(exchangeStatus.hours);
        } else {
          setMarketClosed(null);
          setMarketHours(exchangeStatus?.hours || null);
        }
      }
    };

    checkMarketStatus();
    // Re-check every 60 seconds in case market opens/closes while user is on the page
    const interval = setInterval(checkMarketStatus, 60_000);
    return () => clearInterval(interval);
  }, [instrument]);

  useEffect(() => {
    const loadBrokerageRates = async () => {
      const rates = await getCachedBrokerageRates();
      if (rates) {
        setBrokerageRates(rates);
      }
    };
    loadBrokerageRates();
  }, []);

  const loadInstrument = async () => {
    const result = await getInstrument(symbol);
    if (result.success && result.data) {
      setInstrument(result.data);
    }
  };

  const loadBalance = async () => {
    const result = await getWalletBalance();
    if (result.success && result.data) {
      setBalance(result.data.available_margin);
    }
  };

  useEffect(() => {
    if (orderType === 'MARKET') {
      const marketPrice = tick?.ltp || instrument?.ltp || 0;
      if (marketPrice > 0) {
        setValue('price', marketPrice);
      }
    }
  }, [orderType, tick, instrument, setValue]);

  useEffect(() => {
    if (instrument && quantity > 0) {
      const orderPrice = orderType === 'MARKET'
        ? (tick?.ltp || instrument?.ltp || price)
        : price;

      if (orderPrice > 0) {
        const margin = calculateMargin(instrument, quantity, orderPrice, positionType);
        setCalculatedMargin(margin);
      }
    }
  }, [instrument, quantity, price, orderType, tick, positionType]);

  useEffect(() => {
    if (instrument && quantity > 0) {
      const orderPrice = orderType === 'MARKET'
        ? (tick?.ltp || instrument?.ltp || price)
        : price;

      if (orderPrice > 0) {
        const brokerage = calculateBrokerage(
          instrument,
          quantity,
          orderPrice,
          brokerageRates || undefined
        );
        setCalculatedBrokerage(brokerage);
      }
    }
  }, [instrument, quantity, price, orderType, tick, brokerageRates]);

  const onSubmit = async (data: OrderFormData) => {
    if (!instrument) {
      toast.error('Instrument data not loaded');
      return;
    }

    const totalRequired = calculatedMargin + calculatedBrokerage;
    if (totalRequired > balance) {
      toast.error('Insufficient balance', {
        description: `Required: ${formatCurrency(totalRequired)}, Available: ${formatCurrency(balance)}`,
      });
      return;
    }

    setIsSubmitting(true);

    // Resolve the idempotency key: reuse it if this is a retry of the exact
    // same order (so a timed-out-but-succeeded submit is deduped server-side);
    // start a fresh key if any field changed.
    const sig = JSON.stringify([
      symbol, data.order_type, data.side, data.quantity,
      data.position_type, data.price, data.stop_loss, data.take_profit,
    ]);
    if (attemptRef.current?.sig !== sig) {
      attemptRef.current = { sig, id: crypto.randomUUID() };
    }
    const clientOrderId = attemptRef.current.id;

    try {
      const orderData: PlaceOrderRequest = {
        symbol,
        order_type: data.order_type,
        side: data.side,
        quantity: data.quantity,
        position_type: data.position_type,
        client_order_id: clientOrderId,
        ...(data.order_type !== 'MARKET' && { price: data.price }),
        ...(data.stop_loss > 0 && { stop_loss: data.stop_loss }),
        ...(data.take_profit > 0 && { take_profit: data.take_profit }),
      };

      const result = await placeOrder(orderData);

      if (result.success) {
        attemptRef.current = null; // consumed — next order gets a fresh key
        toast.success('Order placed successfully!', {
          description: `${data.side} ${data.quantity} lot(s) of ${symbol}`,
        });

        setValue('quantity', 1.0);
        setValue('stop_loss', 0);
        setValue('take_profit', 0);
        loadBalance();
        onOrderPlaced?.();
      } else if (/tim(e|ed)\s*out/i.test(result.error || '')) {
        // The request may have succeeded on the server (Issue #3). Reconcile
        // real state instead of leaving the UI stale; the key is kept so a
        // retry can't create a duplicate (Issue #2).
        toast.warning('Request timed out', {
          description: 'Your order may have gone through — refreshing your positions.',
        });
        loadBalance();
        onOrderPlaced?.();
      } else {
        toast.error('Order failed', {
          description: result.error || 'Failed to place order',
        });
      }
    } catch (error) {
      console.error('Order submission failed:', error);
      toast.error('Order failed', {
        description: error instanceof Error ? error.message : 'Unknown error',
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  const incrementQuantity = () => setValue('quantity', Math.round((quantity + 1) * 10) / 10);
  const decrementQuantity = () => setValue('quantity', Math.max(1, Math.round((quantity - 1) * 10) / 10));

  if (!instrument) {
    return (
      <div className="bg-gray-900/50 rounded-xl p-4 border border-gray-800">
        <div className="animate-pulse space-y-3">
          <div className="h-10 bg-gray-800 rounded-lg" />
          <div className="h-24 bg-gray-800 rounded-lg" />
          <div className="h-12 bg-gray-800 rounded-lg" />
        </div>
      </div>
    );
  }

  const totalRequired = calculatedMargin + calculatedBrokerage;
  const sufficientMargin = totalRequired <= balance;
  const currentPrice = tick?.ltp || instrument?.ltp || 0;

  return (
    <div className="bg-gray-900/50 rounded-xl border border-gray-800 overflow-hidden">
      <form onSubmit={handleSubmit(onSubmit)}>
        {/* Buy/Sell Toggle - Compact */}
        <div className="grid grid-cols-2 gap-px bg-gray-800">
          <button
            type="button"
            onClick={() => setValue('side', 'BUY')}
            className={`py-3 font-semibold transition-all flex items-center justify-center gap-2 ${
              side === 'BUY'
                ? 'bg-emerald-600 text-white'
                : 'bg-gray-900 text-gray-500 hover:text-gray-300'
            }`}
          >
            <TrendingUp className="w-4 h-4" />
            BUY
          </button>
          <button
            type="button"
            onClick={() => setValue('side', 'SELL')}
            className={`py-3 font-semibold transition-all flex items-center justify-center gap-2 ${
              side === 'SELL'
                ? 'bg-red-600 text-white'
                : 'bg-gray-900 text-gray-500 hover:text-gray-300'
            }`}
          >
            <TrendingDown className="w-4 h-4" />
            SELL
          </button>
        </div>

        <div className="p-4 space-y-4">
          {/* Market Closed Banner */}
          {marketClosed && (
            <div className="flex items-start gap-3 p-3 bg-amber-500/10 border border-amber-500/30 rounded-lg">
              <Clock className="w-5 h-5 text-amber-400 flex-shrink-0 mt-0.5" />
              <div>
                <p className="text-amber-300 text-sm font-medium">Market Closed</p>
                <p className="text-amber-400/80 text-xs mt-1">{marketClosed}</p>
                {marketHours && (
                  <p className="text-gray-500 text-xs mt-1">
                    Trading hours: {marketHours.open} - {marketHours.close} IST
                  </p>
                )}
              </div>
            </div>
          )}

          {/* Order Type & Position Type - Compact Segmented */}
          <div className="grid grid-cols-2 gap-3">
            {/* Order Type Segments */}
            <div>
              <label className="text-[10px] font-medium text-gray-500 uppercase tracking-wider mb-1.5 block">
                Order
              </label>
              <div className="flex bg-gray-800 rounded-lg p-0.5">
                {(['MARKET', 'LIMIT', 'STOP'] as OrderType[]).map((type) => (
                  <button
                    key={type}
                    type="button"
                    onClick={() => setValue('order_type', type)}
                    className={`flex-1 py-1.5 text-xs font-medium rounded-md transition-all ${
                      orderType === type
                        ? 'bg-gray-700 text-white'
                        : 'text-gray-500 hover:text-gray-300'
                    }`}
                  >
                    {type === 'MARKET' ? 'Market' : type}
                  </button>
                ))}
              </div>
            </div>

            {/* Position Type Segments */}
            <div>
              <label className="text-[10px] font-medium text-gray-500 uppercase tracking-wider mb-1.5 block">
                Position
              </label>
              <div className="flex bg-gray-800 rounded-lg p-0.5">
                <button
                  type="button"
                  onClick={() => setValue('position_type', 'INTRADAY')}
                  className={`flex-1 py-1.5 text-xs font-medium rounded-md transition-all ${
                    positionType === 'INTRADAY'
                      ? 'bg-gray-700 text-white'
                      : 'text-gray-500 hover:text-gray-300'
                  }`}
                >
                  Intraday
                </button>
                <button
                  type="button"
                  onClick={() => setValue('position_type', 'CARRY_FORWARD')}
                  className={`flex-1 py-1.5 text-xs font-medium rounded-md transition-all ${
                    positionType === 'CARRY_FORWARD'
                      ? 'bg-gray-700 text-white'
                      : 'text-gray-500 hover:text-gray-300'
                  }`}
                >
                  Carry Forward
                </button>
              </div>
            </div>
          </div>

          {/* Quantity - Inline Compact */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-[10px] font-medium text-gray-500 uppercase tracking-wider">
                Quantity (Lots)
              </label>
              <span className="text-[10px] text-gray-600">
                1 lot = {instrument.multiplier.toLocaleString()} units
              </span>
            </div>
            <div className="flex items-center bg-gray-800 rounded-lg">
              <button
                type="button"
                onClick={decrementQuantity}
                className="w-10 h-10 text-gray-400 hover:text-white hover:bg-gray-700 rounded-l-lg transition-colors flex items-center justify-center"
              >
                <Minus className="w-4 h-4" />
              </button>
              <input
                type="number"
                step="1"
                min="1"
                {...register('quantity', {
                  required: 'Required',
                  min: { value: 1, message: 'Min 1' },
                })}
                className="flex-1 bg-transparent text-white text-center text-lg font-semibold py-2 focus:outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
              />
              <button
                type="button"
                onClick={incrementQuantity}
                className="w-10 h-10 text-gray-400 hover:text-white hover:bg-gray-700 rounded-r-lg transition-colors flex items-center justify-center"
              >
                <Plus className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Price (for Limit/Stop orders) */}
          {orderType !== 'MARKET' && (
            <div>
              <label className="text-[10px] font-medium text-gray-500 uppercase tracking-wider mb-1.5 block">
                Price
              </label>
              <div className="flex items-center bg-gray-800 rounded-lg px-3">
                <span className="text-gray-500 text-sm">₹</span>
                <input
                  type="number"
                  step="0.01"
                  {...register('price', {
                    required: orderType !== 'MARKET' ? 'Required' : false,
                    min: { value: 0.01, message: 'Min 0.01' },
                  })}
                  className="flex-1 bg-transparent text-white text-right py-2.5 px-2 focus:outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                />
              </div>
            </div>
          )}

          {/* SL/TP Toggle */}
          <button
            type="button"
            onClick={() => setShowAdvanced(!showAdvanced)}
            className="w-full flex items-center justify-between text-xs text-gray-500 hover:text-gray-300 py-1"
          >
            <span>Stop Loss / Take Profit</span>
            <ChevronDown className={`w-4 h-4 transition-transform ${showAdvanced ? 'rotate-180' : ''}`} />
          </button>

          {/* SL & TP - Compact inline */}
          {showAdvanced && (
            <>
            <p className="text-xs text-gray-500 mb-2">
              SL/TP will be created as trigger orders when the order executes
            </p>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="flex items-center gap-1 text-[10px] font-medium text-gray-500 uppercase tracking-wider mb-1.5">
                  <Shield className="w-3 h-3 text-red-400" />
                  Stop Loss
                </label>
                <div className="flex items-center bg-gray-800 rounded-lg px-3">
                  <span className="text-gray-500 text-sm">₹</span>
                  <input
                    type="number"
                    step="0.01"
                    {...register('stop_loss')}
                    placeholder="0"
                    className="flex-1 bg-transparent text-white text-right py-2 px-2 focus:outline-none placeholder:text-gray-600 [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                  />
                </div>
              </div>
              <div>
                <label className="flex items-center gap-1 text-[10px] font-medium text-gray-500 uppercase tracking-wider mb-1.5">
                  <Target className="w-3 h-3 text-emerald-400" />
                  Take Profit
                </label>
                <div className="flex items-center bg-gray-800 rounded-lg px-3">
                  <span className="text-gray-500 text-sm">₹</span>
                  <input
                    type="number"
                    step="0.01"
                    {...register('take_profit')}
                    placeholder="0"
                    className="flex-1 bg-transparent text-white text-right py-2 px-2 focus:outline-none placeholder:text-gray-600 [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                  />
                </div>
              </div>
            </div>
            </>
          )}

          {/* Order Summary - Compact */}
          <div className="bg-gray-800/50 rounded-lg p-3 space-y-2">
            <div className="flex justify-between text-xs">
              <span className="text-gray-500">Margin</span>
              <span className="text-gray-300">{formatCurrency(calculatedMargin)}</span>
            </div>
            <div className="flex justify-between text-xs">
              <span className="text-gray-500">Brokerage</span>
              <span className="text-gray-300">{formatCurrency(calculatedBrokerage)}</span>
            </div>
            <div className="h-px bg-gray-700/50" />
            <div className="flex justify-between text-sm font-medium">
              <span className="text-gray-400">Total</span>
              <span className={sufficientMargin ? 'text-white' : 'text-red-400'}>
                {formatCurrency(totalRequired)}
              </span>
            </div>
            <div className="flex justify-between text-xs">
              <span className="text-gray-500 flex items-center gap-1">
                <Wallet className="w-3 h-3" />
                Available
              </span>
              <span className="text-gray-400">{formatCurrency(balance)}</span>
            </div>

            {!sufficientMargin && (
              <div className="flex items-center gap-1.5 text-red-400 text-xs mt-2 p-2 bg-red-500/10 rounded border border-red-500/20">
                <AlertCircle className="w-3.5 h-3.5 flex-shrink-0" />
                <span>Insufficient balance</span>
              </div>
            )}
          </div>

          {/* Submit Button */}
          <button
            type="submit"
            disabled={isSubmitting || !sufficientMargin || !!marketClosed}
            className={`w-full py-3 rounded-lg font-semibold transition-all disabled:opacity-50 disabled:cursor-not-allowed ${
              marketClosed
                ? 'bg-gray-700 text-gray-400'
                : side === 'BUY'
                  ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                  : 'bg-red-600 hover:bg-red-700 text-white'
            }`}
          >
            {marketClosed ? (
              <span className="flex items-center justify-center gap-2">
                <Clock className="w-4 h-4" />
                Market Closed
              </span>
            ) : isSubmitting ? (
              <span className="flex items-center justify-center gap-2">
                <Loader2 className="w-4 h-4 animate-spin" />
                Processing...
              </span>
            ) : (
              <span className="flex items-center justify-center gap-2">
                {side === 'BUY' ? <TrendingUp className="w-4 h-4" /> : <TrendingDown className="w-4 h-4" />}
                {side} {quantity} Lot{quantity !== 1 ? 's' : ''} @ {orderType === 'MARKET' ? 'Market' : formatCurrency(price)}
              </span>
            )}
          </button>
        </div>
      </form>
    </div>
  );
}

export default OrderForm;
