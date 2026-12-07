'use client';

import { memo } from 'react';
import Link from 'next/link';
import { TrendingUp } from 'lucide-react';
import { PriceTicker } from '@/components/trading/PriceDisplay';

interface Instrument {
  symbol: string;
  name: string;
  exchange: string;
  full_symbol?: string;
  lot_size: number;
  multiplier: number;
  intraday_margin_percentage: number;
  carry_forward_margin_percentage: number;
  ltp?: number;
  open?: number;
  high?: number;
  low?: number;
  close?: number;
}

interface InstrumentCardProps {
  instrument: Instrument;
}

export const InstrumentCard = memo(function InstrumentCard({ instrument }: InstrumentCardProps) {
  return (
    <Link
      href={`/trade/${instrument.symbol}`}
      className="bg-gray-800 border border-gray-600 rounded-lg p-6 hover:border-yellow-400 transition-colors group"
    >
      <div className="flex items-start justify-between mb-4">
        <div>
          <h3 className="text-xl font-bold text-gray-100 group-hover:text-yellow-400 transition-colors">
            {instrument.name}
          </h3>
          <p className="text-sm text-gray-400 mt-1">
            {instrument.symbol} • {instrument.exchange}
          </p>
        </div>
        <TrendingUp className="w-6 h-6 text-yellow-400 group-hover:scale-110 transition-transform" />
      </div>

      {/* Live Price */}
      <div className="mb-4">
        <PriceTicker
          symbol={instrument.full_symbol || `${instrument.exchange}:${instrument.symbol}`}
          showChange
          fallbackData={{
            ltp: instrument.ltp || 0,
            open: instrument.open,
            high: instrument.high,
            low: instrument.low,
            close: instrument.close,
          }}
        />
      </div>

      {/* Instrument Details */}
      <div className="grid grid-cols-2 gap-4 text-sm">
        <div>
          <p className="text-gray-500">Lot Size</p>
          <p className="text-gray-100 font-medium">{instrument.lot_size}</p>
        </div>
        {instrument.exchange === 'MCX' ? (
          <div>
            <p className="text-gray-500">Contract Size</p>
            <p className="text-gray-100 font-medium">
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
            </p>
          </div>
        ) : (
          <div>
            <p className="text-gray-500">Qty/Lot</p>
            <p className="text-gray-100 font-medium">{instrument.multiplier} shares</p>
          </div>
        )}
        <div>
          <p className="text-gray-500">Intraday Margin</p>
          <p className="text-gray-100 font-medium">
            {instrument.intraday_margin_percentage}%
          </p>
        </div>
        <div>
          <p className="text-gray-500">Carry Fwd Margin</p>
          <p className="text-gray-100 font-medium">
            {instrument.carry_forward_margin_percentage}%
          </p>
        </div>
      </div>

      {/* Trade Button */}
      <div className="mt-4 pt-4 border-t border-gray-700">
        <div className="text-center text-yellow-400 font-medium group-hover:text-yellow-500 transition-colors">
          Start Trading →
        </div>
      </div>
    </Link>
  );
});
