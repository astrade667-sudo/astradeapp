'use client'

import { useEffect, useState } from 'react'
import { useWebSocket } from '@/hooks/useWebSocket'
import { getWatchlist } from '@/lib/api/trading'
import { TrendingUp, TrendingDown, Star, Plus } from 'lucide-react'
import Link from 'next/link'
import { Button } from '@/components/ui/button'

interface WatchlistItem {
  symbol: string
  full_symbol: string
  name: string
  last_price: number
  change: number
  change_percent: number
}

export default function DashboardWatchlist() {
  const [watchlist, setWatchlist] = useState<WatchlistItem[]>([])
  const [loading, setLoading] = useState(true)
  const { marketData, subscribe, unsubscribe, isConnected } = useWebSocket({ autoConnect: true })

  useEffect(() => {
    loadWatchlist()
  }, [])

  const loadWatchlist = async () => {
    setLoading(true)
    try {
      const result = await getWatchlist()
      if (result.success && result.data) {
        const items: WatchlistItem[] = result.data.map((item: any) => ({
          symbol: item.symbol,
          full_symbol: item.symbol, // API already returns full symbol like "MCX:GOLD"
          name: item.name || item.symbol,
          last_price: item.last_price || 0,
          change: item.change || 0,
          change_percent: item.change_percent || 0,
        }))
        setWatchlist(items)
      }
    } catch (error) {
      console.error('Failed to load watchlist:', error)
    } finally {
      setLoading(false)
    }
  }

  // Subscribe to price updates
  useEffect(() => {
    if (isConnected && watchlist.length > 0) {
      watchlist.forEach((item) => subscribe(item.full_symbol))
      return () => watchlist.forEach((item) => unsubscribe(item.full_symbol))
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isConnected, watchlist])

  // Get latest price from WebSocket or fall back to stored price
  const getLatestPrice = (full_symbol: string) => {
    return marketData[full_symbol]?.ltp || watchlist.find((i) => i.full_symbol === full_symbol)?.last_price || 0
  }

  const getChange = (full_symbol: string) => {
    const tick = marketData[full_symbol]
    if (tick?.ltp && tick?.open) {
      return tick.ltp - tick.open
    }
    const item = watchlist.find((i) => i.full_symbol === full_symbol)
    return item?.change || 0
  }

  const getChangePercent = (full_symbol: string) => {
    const tick = marketData[full_symbol]
    if (tick?.ltp && tick?.open && tick.open !== 0) {
      return ((tick.ltp - tick.open) / tick.open) * 100
    }
    const item = watchlist.find((i) => i.full_symbol === full_symbol)
    return item?.change_percent || 0
  }

  if (loading) {
    return (
      <div className="bg-gray-800 border border-gray-600 rounded-lg p-6">
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-lg font-semibold text-gray-100 flex items-center gap-2">
            <Star className="w-5 h-5 text-yellow-400" />
            My Watchlist
          </h3>
        </div>
        <div className="space-y-3">
          {[1, 2, 3, 4, 5].map((i) => (
            <div key={i} className="h-16 bg-gray-700 rounded animate-pulse"></div>
          ))}
        </div>
      </div>
    )
  }

  if (watchlist.length === 0) {
    return (
      <div className="bg-gray-800 border border-gray-600 rounded-lg p-6">
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-lg font-semibold text-gray-100 flex items-center gap-2">
            <Star className="w-5 h-5 text-yellow-400" />
            My Watchlist
          </h3>
        </div>
        <div className="text-center py-8">
          <Star className="w-12 h-12 mx-auto mb-3 text-gray-600" />
          <p className="text-gray-400 mb-4">Your watchlist is empty</p>
          <Link href="/trade">
            <Button size="sm" className="bg-yellow-400 text-gray-900 hover:bg-yellow-500 gap-2">
              <Plus className="w-4 h-4" />
              Add Instruments
            </Button>
          </Link>
        </div>
      </div>
    )
  }

  return (
    <div className="bg-gray-800 border border-gray-600 rounded-lg p-6">
      <div className="flex items-center justify-between mb-4">
        <h3 className="text-lg font-semibold text-gray-100 flex items-center gap-2">
          <Star className="w-5 h-5 text-yellow-400 fill-yellow-400" />
          My Watchlist
        </h3>
        <div className={`text-xs px-2 py-1 rounded ${isConnected ? 'bg-teal-500/20 text-teal-400' : 'bg-gray-700 text-gray-400'}`}>
          {isConnected ? 'Live' : 'Offline'}
        </div>
      </div>

      <div className="space-y-2">
        {watchlist.map((item) => {
          const price = getLatestPrice(item.full_symbol)
          const change = getChange(item.full_symbol)
          const changePercent = getChangePercent(item.full_symbol)
          const isPositive = change >= 0

          return (
            <Link
              key={item.symbol}
              href={`/trade/${item.symbol}`}
              className="flex items-center justify-between p-3 bg-gray-900 border border-gray-700 rounded hover:border-yellow-400/50 transition-colors cursor-pointer"
            >
              <div className="flex-1">
                <p className="font-semibold text-gray-100">{item.symbol}</p>
                <p className="text-xs text-gray-400">{item.name}</p>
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
            </Link>
          )
        })}
      </div>

      <div className="mt-4 pt-4 border-t border-gray-700">
        <Link href="/watchlist">
          <Button variant="ghost" className="w-full text-yellow-400 hover:text-yellow-500 hover:bg-yellow-400/10">
            View Full Watchlist
          </Button>
        </Link>
      </div>
    </div>
  )
}
