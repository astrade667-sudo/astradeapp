'use client'

import { useEffect, useState } from 'react'
import { useWebSocket } from '@/hooks/useWebSocket'
import { getInstruments } from '@/lib/api/trading'
import { TrendingUp, TrendingDown } from 'lucide-react'

interface Instrument {
  symbol: string
  full_symbol: string  // MCX:GOLD format for WebSocket subscriptions
  name: string
  last_price?: number
  change?: number
  change_percent?: number
}

export default function MCXMarketOverview() {
  const [instruments, setInstruments] = useState<Instrument[]>([])
  const [loading, setLoading] = useState(true)
  const { marketData, subscribe, unsubscribe, isConnected } = useWebSocket({ autoConnect: true })

  useEffect(() => {
    loadInstruments()
  }, [])

  const loadInstruments = async () => {
    setLoading(true)
    try {
      const result = await getInstruments()
      if (result.success && result.data) {
        // Filter for MCX instruments only
        const instruments = result.data.instruments || []
        const mcxInstruments = instruments
          .filter((inst: any) => inst.exchange === 'MCX')
          .slice(0, 6) // Top 6 MCX instruments
          .map((inst: any) => ({
            symbol: inst.symbol,
            full_symbol: inst.full_symbol || `${inst.exchange}:${inst.symbol}`,  // MCX:GOLD format
            name: inst.name,
            last_price: inst.ltp || 0,  // API returns 'ltp' field
            change: 0,
            change_percent: 0,
          }))

        setInstruments(mcxInstruments)
      }
    } catch (error) {
      console.error('Failed to load instruments:', error)
    } finally {
      setLoading(false)
    }
  }

  // Subscribe to price updates
  useEffect(() => {
    if (isConnected && instruments.length > 0) {
      instruments.forEach((inst) => subscribe(inst.full_symbol))
      return () => instruments.forEach((inst) => unsubscribe(inst.full_symbol))
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isConnected, instruments])

  // Get latest price from WebSocket or fall back to stored price
  const getLatestPrice = (full_symbol: string) => {
    return marketData[full_symbol]?.ltp || instruments.find((i) => i.full_symbol === full_symbol)?.last_price || 0
  }

  const getChange = (full_symbol: string) => {
    const current = getLatestPrice(full_symbol)
    const instrument = instruments.find((i) => i.full_symbol === full_symbol)
    const initial = instrument?.last_price || current
    return current - initial
  }

  const getChangePercent = (full_symbol: string) => {
    const change = getChange(full_symbol)
    const instrument = instruments.find((i) => i.full_symbol === full_symbol)
    const initial = instrument?.last_price || 1
    return (change / initial) * 100
  }

  if (loading) {
    return (
      <div className="bg-gray-800 border border-gray-600 rounded-lg p-6">
        <h3 className="text-lg font-semibold text-gray-100 mb-4">MCX Market Overview</h3>
        <div className="space-y-3">
          {[1, 2, 3, 4, 5, 6].map((i) => (
            <div key={i} className="h-16 bg-gray-700 rounded animate-pulse"></div>
          ))}
        </div>
      </div>
    )
  }

  return (
    <div className="bg-gray-800 border border-gray-600 rounded-lg p-6">
      <div className="flex items-center justify-between mb-4">
        <h3 className="text-lg font-semibold text-gray-100">MCX Market Overview</h3>
        <div className={`text-xs px-2 py-1 rounded ${isConnected ? 'bg-teal-500/20 text-teal-400' : 'bg-gray-700 text-gray-400'}`}>
          {isConnected ? 'Live' : 'Offline'}
        </div>
      </div>

      <div className="space-y-2">
        {instruments.map((instrument) => {
          const price = getLatestPrice(instrument.full_symbol)
          const change = getChange(instrument.full_symbol)
          const changePercent = getChangePercent(instrument.full_symbol)
          const isPositive = change >= 0

          return (
            <div
              key={instrument.symbol}
              className="flex items-center justify-between p-3 bg-gray-900 border border-gray-700 rounded hover:border-gray-600 transition-colors"
            >
              <div className="flex-1">
                <p className="font-semibold text-gray-100">{instrument.symbol}</p>
                <p className="text-xs text-gray-400">{instrument.name}</p>
              </div>

              <div className="flex-1 text-right">
                <p className="font-bold text-gray-100">₹{price.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</p>
                <div className={`flex items-center justify-end gap-1 text-sm ${isPositive ? 'text-teal-400' : 'text-red-500'}`}>
                  {isPositive ? <TrendingUp className="w-3 h-3" /> : <TrendingDown className="w-3 h-3" />}
                  <span>
                    {isPositive ? '+' : ''}₹{Math.abs(change).toFixed(2)} ({changePercent.toFixed(2)}%)
                  </span>
                </div>
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
