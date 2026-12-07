'use client';

import { TrendingUp, TrendingDown } from "lucide-react";
import { useMarketData } from "@/hooks/useWebSocket";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";

interface Instrument {
  symbol: string;
  name: string;
  exchange: string;
  full_symbol: string;
  ltp?: number;
  open?: number;
  high?: number;
  low?: number;
  close?: number;
}

interface InstrumentListItemProps {
  instrument: Instrument;
}

export function InstrumentListItem({ instrument }: InstrumentListItemProps) {
  const marketTick = useMarketData(instrument.full_symbol);
  const router = useRouter();

  // Use live tick if available, otherwise use instrument data from API
  const tick = marketTick || {
    ltp: instrument.ltp || 0,
    open: instrument.open || 0,
    high: instrument.high || 0,
    low: instrument.low || 0,
    close: instrument.close || 0,
  };

  // Calculate price change (from open, consistent with other components)
  const ltp = tick.ltp;
  const open = tick.open || ltp;
  const change = ltp - open;
  const changePercent = open > 0 ? (change / open) * 100 : 0;
  const isPositive = change >= 0;

  return (
    <div className="flex items-center justify-between rounded-lg bg-gray-800/50 border border-gray-700/50 p-4 transition-all hover:bg-gray-800 hover:border-gray-600">
      {/* Symbol & Name */}
      <div className="flex-1 min-w-0 mr-4">
        <div className="flex items-center gap-2 mb-1">
          <h3 className="font-bold text-white truncate">
            {instrument.symbol}
          </h3>
          <span className="px-1.5 py-0.5 bg-gray-700/50 text-gray-400 text-xs rounded uppercase font-medium">
            {instrument.exchange}
          </span>
        </div>
        <p className="text-sm text-gray-500 truncate">{instrument.name}</p>
      </div>

      {/* Price & Change */}
      <div className="mx-4 text-right min-w-[140px]">
        <div className="text-lg font-bold text-white mb-1">
          ₹{ltp ? ltp.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "..."}
        </div>
        <div
          className={`flex items-center justify-end gap-1 text-xs font-medium ${
            isPositive ? "text-green-400" : "text-red-400"
          }`}
        >
          {isPositive ? (
            <TrendingUp className="h-3.5 w-3.5" />
          ) : (
            <TrendingDown className="h-3.5 w-3.5" />
          )}
          <span>
            {change >= 0 ? "+" : ""}
            {change.toFixed(2)} ({changePercent.toFixed(2)}%)
          </span>
        </div>
      </div>

      {/* Action Button */}
      <div className="shrink-0">
        <Button
          size="sm"
          onClick={() => router.push(`/trade/${instrument.symbol}`)}
          className="bg-yellow-500 hover:bg-yellow-400 text-gray-900 font-semibold px-6"
        >
          Trade
        </Button>
      </div>
    </div>
  );
}
