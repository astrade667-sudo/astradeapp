'use client'

import { useState, useEffect } from "react";
import { Star, TrendingUp, TrendingDown, Search, Plus } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { getWatchlist, removeFromWatchlist as removeWatchlistAPI } from '@/lib/api/trading'
import { useWebSocket } from '@/hooks/useWebSocket'
import { toast } from 'sonner'

interface WatchlistItem {
    symbol: string;
    name: string;
    price: number;
    change: number;
    changePercent: number;
    high: number;
    low: number;
    volume: number;
}

const WatchlistPage = () => {
    const [searchQuery, setSearchQuery] = useState("");
    const [watchlist, setWatchlist] = useState<WatchlistItem[]>([])
    const [loading, setLoading] = useState(true)
    const { subscribe, unsubscribe, marketData, isConnected } = useWebSocket({ autoConnect: true })

    useEffect(() => {
        loadWatchlist()
    }, [])

    const loadWatchlist = async () => {
        setLoading(true)
        const result = await getWatchlist()
        if (result.success && result.data) {
            // Map API response to component structure
            const items: WatchlistItem[] = result.data.map((item: any) => ({
                symbol: item.symbol,
                name: item.name || item.symbol,
                price: item.last_price || 0,
                change: item.change || 0,
                changePercent: item.change_percent || 0,
                high: item.last_price || 0, // API may not have high/low
                low: item.last_price || 0,
                volume: 0 // API may not have volume
            }))
            setWatchlist(items)
        }
        setLoading(false)
    }

    // Subscribe to price updates
    useEffect(() => {
        if (isConnected && watchlist.length > 0) {
            watchlist.forEach(item => subscribe(item.symbol))
            return () => watchlist.forEach(item => unsubscribe(item.symbol))
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isConnected, watchlist])

    // Get latest market data from WebSocket or fallback to stored values
    const getLatestPrice = (symbol: string) => {
        return marketData[symbol]?.ltp || watchlist.find(w => w.symbol === symbol)?.price || 0
    }

    const getLatestHigh = (symbol: string) => {
        return marketData[symbol]?.high || watchlist.find(w => w.symbol === symbol)?.high || 0
    }

    const getLatestLow = (symbol: string) => {
        return marketData[symbol]?.low || watchlist.find(w => w.symbol === symbol)?.low || 0
    }

    const getLatestVolume = (symbol: string) => {
        return marketData[symbol]?.volume || watchlist.find(w => w.symbol === symbol)?.volume || 0
    }

    const getChange = (symbol: string) => {
        const tick = marketData[symbol]
        if (tick?.ltp && tick?.open) {
            return tick.ltp - tick.open
        }
        return watchlist.find(w => w.symbol === symbol)?.change || 0
    }

    const getChangePercent = (symbol: string) => {
        const tick = marketData[symbol]
        if (tick?.ltp && tick?.open && tick.open !== 0) {
            return ((tick.ltp - tick.open) / tick.open * 100).toFixed(2)
        }
        return watchlist.find(w => w.symbol === symbol)?.changePercent?.toFixed(2) || '0.00'
    }

    const filteredWatchlist = watchlist.filter(item =>
        item.symbol.toLowerCase().includes(searchQuery.toLowerCase()) ||
        item.name.toLowerCase().includes(searchQuery.toLowerCase())
    );

    const removeFromWatchlist = async (symbol: string) => {
        const result = await removeWatchlistAPI(symbol)
        if (result.success) {
            setWatchlist(prev => prev.filter(item => item.symbol !== symbol))
            toast.success('Removed from watchlist')
        } else {
            toast.error(result.error || 'Failed to remove from watchlist')
        }
    };

    if (loading) {
        return (
            <div className="space-y-6">
                <div className="h-12 bg-gray-800 border border-gray-600 rounded animate-pulse"></div>
                <div className="h-10 bg-gray-800 border border-gray-600 rounded animate-pulse"></div>
                <div className="space-y-3">
                    {[1, 2, 3].map(i => (
                        <div key={i} className="h-24 bg-gray-800 border border-gray-600 rounded animate-pulse"></div>
                    ))}
                </div>
            </div>
        )
    }

    return (
        <div className="space-y-6">
            {/* Header */}
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
                <div>
                    <h1 className="text-2xl md:text-3xl font-bold text-gray-100 flex items-center gap-2">
                        <Star className="w-7 h-7 text-yellow-400 fill-yellow-400" />
                        Watchlist
                    </h1>
                    <p className="text-gray-400 text-sm mt-1">
                        {watchlist.length} instrument{watchlist.length !== 1 ? 's' : ''} in your watchlist
                    </p>
                </div>
                <Link href="/trade">
                    <Button className="bg-yellow-400 text-gray-900 hover:bg-yellow-500 gap-2">
                        <Plus className="w-4 h-4" />
                        Add Instrument
                    </Button>
                </Link>
            </div>

            {/* Search Bar */}
            <div className="relative">
                <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400 w-5 h-5" />
                <Input
                    type="text"
                    placeholder="Search watchlist..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    className="pl-10 bg-gray-800 border-gray-600 text-gray-100 placeholder:text-gray-500 focus:border-yellow-400"
                />
            </div>

            {/* Watchlist Grid - Desktop */}
            {filteredWatchlist.length > 0 ? (
                <>
                    <div className="hidden md:block overflow-x-auto">
                        <table className="w-full">
                            <thead>
                                <tr className="border-b border-gray-600">
                                    <th className="text-left py-3 px-4 text-sm font-medium text-gray-400">Instrument</th>
                                    <th className="text-right py-3 px-4 text-sm font-medium text-gray-400">Price</th>
                                    <th className="text-right py-3 px-4 text-sm font-medium text-gray-400">Change</th>
                                    <th className="text-right py-3 px-4 text-sm font-medium text-gray-400">High</th>
                                    <th className="text-right py-3 px-4 text-sm font-medium text-gray-400">Low</th>
                                    <th className="text-right py-3 px-4 text-sm font-medium text-gray-400">Volume</th>
                                    <th className="text-right py-3 px-4 text-sm font-medium text-gray-400">Action</th>
                                </tr>
                            </thead>
                            <tbody>
                                {filteredWatchlist.map((item) => (
                                    <tr key={item.symbol} className="border-b border-gray-700 hover:bg-gray-800/50 transition-colors">
                                        <td className="py-4 px-4">
                                            <div className="flex items-center gap-3">
                                                <Star className="w-4 h-4 text-yellow-400 fill-yellow-400" />
                                                <div>
                                                    <p className="font-medium text-gray-100">{item.symbol}</p>
                                                    <p className="text-sm text-gray-400">{item.name}</p>
                                                </div>
                                            </div>
                                        </td>
                                        <td className="py-4 px-4 text-right font-medium text-gray-100">
                                            ₹{getLatestPrice(item.symbol).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                                        </td>
                                        <td className={`py-4 px-4 text-right font-medium ${getChange(item.symbol) >= 0 ? 'text-teal-400' : 'text-red-500'}`}>
                                            <div className="flex items-center justify-end gap-1">
                                                {getChange(item.symbol) >= 0 ? <TrendingUp className="w-4 h-4" /> : <TrendingDown className="w-4 h-4" />}
                                                <span>
                                                    {getChange(item.symbol) >= 0 ? '+' : ''}₹{Math.abs(getChange(item.symbol)).toFixed(2)} ({getChangePercent(item.symbol)}%)
                                                </span>
                                            </div>
                                        </td>
                                        <td className="py-4 px-4 text-right text-gray-300">
                                            ₹{getLatestHigh(item.symbol).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                                        </td>
                                        <td className="py-4 px-4 text-right text-gray-300">
                                            ₹{getLatestLow(item.symbol).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                                        </td>
                                        <td className="py-4 px-4 text-right text-gray-300">
                                            {getLatestVolume(item.symbol).toLocaleString('en-IN')}
                                        </td>
                                        <td className="py-4 px-4 text-right">
                                            <div className="flex items-center justify-end gap-2">
                                                <Link href={`/trade/${item.symbol.includes(':') ? item.symbol.split(':')[1] : item.symbol}`}>
                                                    <Button size="sm" className="bg-yellow-400 text-gray-900 hover:bg-yellow-500">
                                                        Trade
                                                    </Button>
                                                </Link>
                                                <Button
                                                    size="sm"
                                                    variant="outline"
                                                    onClick={() => removeFromWatchlist(item.symbol)}
                                                    className="border-gray-600 text-gray-400 hover:text-red-500 hover:border-red-500"
                                                >
                                                    Remove
                                                </Button>
                                            </div>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>

                    {/* Watchlist Cards - Mobile */}
                    <div className="md:hidden space-y-3">
                        {filteredWatchlist.map((item) => (
                            <div key={item.symbol} className="bg-gray-800 border border-gray-600 rounded-lg p-4 space-y-3">
                                <div className="flex items-start justify-between">
                                    <div className="flex items-center gap-2">
                                        <Star className="w-4 h-4 text-yellow-400 fill-yellow-400" />
                                        <div>
                                            <p className="font-semibold text-gray-100">{item.symbol}</p>
                                            <p className="text-sm text-gray-400">{item.name}</p>
                                        </div>
                                    </div>
                                    <div className="text-right">
                                        <p className="font-semibold text-gray-100">
                                            ₹{getLatestPrice(item.symbol).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                                        </p>
                                        <p className={`text-sm font-medium ${getChange(item.symbol) >= 0 ? 'text-teal-400' : 'text-red-500'}`}>
                                            {getChange(item.symbol) >= 0 ? '+' : ''}₹{Math.abs(getChange(item.symbol)).toFixed(2)} ({getChangePercent(item.symbol)}%)
                                        </p>
                                    </div>
                                </div>

                                <div className="grid grid-cols-3 gap-3 py-2 border-t border-gray-700">
                                    <div>
                                        <p className="text-xs text-gray-500">High</p>
                                        <p className="text-sm font-medium text-gray-300">₹{getLatestHigh(item.symbol).toFixed(2)}</p>
                                    </div>
                                    <div>
                                        <p className="text-xs text-gray-500">Low</p>
                                        <p className="text-sm font-medium text-gray-300">₹{getLatestLow(item.symbol).toFixed(2)}</p>
                                    </div>
                                    <div>
                                        <p className="text-xs text-gray-500">Volume</p>
                                        <p className="text-sm font-medium text-gray-300">{(getLatestVolume(item.symbol) / 1000).toFixed(1)}K</p>
                                    </div>
                                </div>

                                <div className="flex gap-2">
                                    <Link href={`/trade/${item.symbol.includes(':') ? item.symbol.split(':')[1] : item.symbol}`} className="flex-1">
                                        <Button size="sm" className="w-full bg-yellow-400 text-gray-900 hover:bg-yellow-500">
                                            Trade
                                        </Button>
                                    </Link>
                                    <Button
                                        size="sm"
                                        variant="outline"
                                        onClick={() => removeFromWatchlist(item.symbol)}
                                        className="border-gray-600 text-gray-400 hover:text-red-500 hover:border-red-500"
                                    >
                                        Remove
                                    </Button>
                                </div>
                            </div>
                        ))}
                    </div>
                </>
            ) : (
                <div className="bg-gray-800 border border-gray-600 rounded-lg p-12 text-center">
                    <Star className="w-16 h-16 mx-auto mb-4 text-gray-600" />
                    <h3 className="text-lg font-semibold text-gray-100 mb-2">
                        {searchQuery ? 'No instruments found' : 'Your watchlist is empty'}
                    </h3>
                    <p className="text-gray-400 mb-6">
                        {searchQuery
                            ? 'Try searching with different keywords'
                            : 'Add instruments to your watchlist to track them easily'
                        }
                    </p>
                    {!searchQuery && (
                        <Link href="/trade">
                            <Button className="bg-yellow-400 text-gray-900 hover:bg-yellow-500 gap-2">
                                <Plus className="w-4 h-4" />
                                Browse Instruments
                            </Button>
                        </Link>
                    )}
                </div>
            )}
        </div>
    );
};

export default WatchlistPage;
