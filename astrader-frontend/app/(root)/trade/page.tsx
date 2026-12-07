'use client';

import { useEffect, useState, useMemo } from 'react';
import { getInstruments, getMarketStatus, type Instrument, type MarketStatus } from '@/lib/api/trading';
import { useWebSocket } from '@/hooks/useWebSocket';
import { Search, Clock } from 'lucide-react';
import { ViewToggle, type ViewMode } from '@/components/trading/ViewToggle';
import { InstrumentSection } from '@/components/trading/InstrumentSection';
import { InstrumentCard } from '@/components/trading/InstrumentCard';
import { InstrumentListItem } from '@/components/trading/InstrumentListItem';

/**
 * Markets page - Browse all available trading instruments
 *
 * Features:
 * - Multi-exchange support (MCX, NSE, NFO, CDS)
 * - Grid and list view modes
 * - Real-time price tickers
 * - Quick access to trading pages
 * - Exchange-based organization
 * - Search across all instruments
 */
export default function MarketsPage() {
  const [instruments, setInstruments] = useState<Instrument[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [viewMode, setViewMode] = useState<ViewMode>('grid');
  const [marketStatus, setMarketStatus] = useState<MarketStatus | null>(null);

  // Connect to WebSocket
  const { subscribe, unsubscribe, isConnected } = useWebSocket({
    autoConnect: true,
  });

  // Load instruments and market status
  useEffect(() => {
    loadInstruments();
    loadMarketStatus();
    // Re-check market status every 60s
    const interval = setInterval(loadMarketStatus, 60_000);
    return () => clearInterval(interval);
  }, []);

  const loadMarketStatus = async () => {
    const result = await getMarketStatus();
    if (result.success && result.data) {
      setMarketStatus(result.data);
    }
  };

  // Subscribe to all instrument symbols
  useEffect(() => {
    if (isConnected && instruments.length > 0) {
      instruments.forEach((inst) => {
        const symbol = inst.full_symbol || `${inst.exchange}:${inst.symbol}`;
        subscribe(symbol);
      });

      return () => {
        instruments.forEach((inst) => {
          const symbol = inst.full_symbol || `${inst.exchange}:${inst.symbol}`;
          unsubscribe(symbol);
        });
      };
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isConnected, instruments.length]);

  const loadInstruments = async () => {
    setLoading(true);
    const result = await getInstruments({
      limit: 500, // Load up to 500 instruments
    });

    if (result.success && result.data) {
      // Extract instruments from the paginated response
      const instrumentsData = result.data.instruments || [];

      setInstruments(instrumentsData);
    } else {
      console.error('Failed to load instruments:', result.error);
      setInstruments([]);
    }

    setLoading(false);
  };

  // Filter instruments by search query
  const filteredInstruments = useMemo(() => {
    if (!searchQuery) return instruments;

    const query = searchQuery.toLowerCase();
    return instruments.filter(
      (inst) =>
        inst.symbol.toLowerCase().includes(query) ||
        inst.name.toLowerCase().includes(query)
    );
  }, [instruments, searchQuery]);

  // Group instruments by exchange
  const instrumentsByExchange = useMemo(() => {
    const grouped: Record<string, Instrument[]> = {};

    for (const inst of filteredInstruments) {
      if (!grouped[inst.exchange]) {
        grouped[inst.exchange] = [];
      }
      grouped[inst.exchange].push(inst);
    }

    return grouped;
  }, [filteredInstruments]);

  // Get exchange display names and sort order
  const exchangeInfo: Record<string, { name: string; subtitle: string; priority: number }> = {
    'MCX': { name: 'MCX Commodities', subtitle: 'Futures', priority: 1 },
    'NSE': { name: 'NSE Equities', subtitle: 'Stocks', priority: 2 },
    'NFO': { name: 'NFO Derivatives', subtitle: 'Futures & Options', priority: 3 },
    'CDS': { name: 'CDS Currencies', subtitle: 'Currency Derivatives', priority: 4 },
    'FOREX': { name: 'Forex', subtitle: 'Foreign Exchange', priority: 5 },
  };

  // Sort exchanges by priority
  const sortedExchanges = useMemo(() => {
    return Object.keys(instrumentsByExchange).sort((a, b) => {
      const priorityA = exchangeInfo[a]?.priority || 999;
      const priorityB = exchangeInfo[b]?.priority || 999;
      return priorityA - priorityB;
    });
  }, [instrumentsByExchange]);

  if (loading) {
    return (
      <div className="animate-pulse space-y-6">
        <div className="h-12 bg-gray-800 rounded" />
        <div className="h-10 bg-gray-800 rounded" />
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {[1, 2, 3, 4, 5, 6].map((i) => (
            <div key={i} className="h-48 bg-gray-800 rounded" />
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div>
          <h1 className="text-2xl md:text-3xl font-bold text-gray-100">Browse Markets</h1>
          <p className="text-gray-400 mt-1">
            {instruments.length} instrument{instruments.length !== 1 ? 's' : ''} available across{' '}
            {Object.keys(instrumentsByExchange).length} exchange{Object.keys(instrumentsByExchange).length !== 1 ? 's' : ''}
          </p>
        </div>

        <div className="flex items-center gap-4">
          {/* Connection / Market status */}
          {!isConnected ? (
            <div className="flex items-center gap-2">
              <div className="w-2 h-2 rounded-full bg-red-500" />
              <span className="text-sm text-gray-400">Disconnected</span>
            </div>
          ) : marketStatus && !marketStatus.isMarketOpen ? (
            <div className="flex items-center gap-2 text-amber-500">
              <Clock className="w-4 h-4" />
              <span className="text-sm">Market Closed</span>
            </div>
          ) : (
            <div className="flex items-center gap-2">
              <div className="w-2 h-2 rounded-full bg-teal-400" />
              <span className="text-sm text-gray-400">Live Prices</span>
            </div>
          )}

          {/* View Toggle */}
          <ViewToggle value={viewMode} onChange={setViewMode} />
        </div>
      </div>

      {/* Search */}
      <div className="relative">
        <Search className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 text-gray-400" />
        <input
          type="text"
          placeholder="Search instruments across all exchanges..."
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          className="w-full bg-gray-800 border border-gray-600 text-gray-100 placeholder:text-gray-500 rounded-lg pl-12 pr-4 py-3 focus:outline-none focus:ring-2 focus:ring-yellow-400 focus:border-yellow-400"
        />
      </div>

      {/* Instruments by Exchange */}
      {filteredInstruments.length === 0 ? (
        <div className="bg-gray-800 border border-gray-600 rounded-lg p-12 text-center">
          <Search className="w-16 h-16 text-gray-600 mx-auto mb-4" />
          <h3 className="text-xl font-semibold text-gray-100 mb-2">No Instruments Found</h3>
          <p className="text-gray-400">
            Try adjusting your search query or browse all instruments
          </p>
        </div>
      ) : (
        <div className="space-y-6">
          {sortedExchanges.map((exchange) => {
            const exchangeInstruments = instrumentsByExchange[exchange];
            const info = exchangeInfo[exchange] || {
              name: exchange,
              subtitle: '',
              priority: 999,
            };

            const exchangeStatus = marketStatus?.exchanges[exchange];

            return (
              <InstrumentSection
                key={exchange}
                title={info.name}
                subtitle={info.subtitle}
                count={exchangeInstruments.length}
                defaultExpanded={exchange === 'MCX' || exchange === 'NSE'}
                marketOpen={exchangeStatus?.isOpen ?? true}
                marketHours={exchangeStatus?.hours ?? undefined}
              >
                {viewMode === 'grid' ? (
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                    {exchangeInstruments.map((instrument) => (
                      <InstrumentCard
                        key={instrument.full_symbol || instrument.symbol}
                        instrument={instrument}
                      />
                    ))}
                  </div>
                ) : (
                  <div className="space-y-3">
                    {exchangeInstruments.map((instrument) => (
                      <InstrumentListItem
                        key={instrument.full_symbol || instrument.symbol}
                        instrument={instrument}
                      />
                    ))}
                  </div>
                )}
              </InstrumentSection>
            );
          })}
        </div>
      )}
    </div>
  );
}
