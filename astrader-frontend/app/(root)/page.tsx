'use client'

import { useEffect, useState } from 'react'
import AdvancedChart from "@/components/trading/AdvancedChart";
import DashboardWatchlist from "@/components/DashboardWatchlist";
import { TrendingUp, TrendingDown, Wallet, Activity, Star, Clock, Plus, ArrowUpRight, ChevronDown } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { getWalletBalance, getPositions, getWatchlist, getOrders, getInstruments, Order, Position, getClosedPositionsHistory } from '@/lib/api/trading'
import DepositDialog from "@/components/DepositDialog";
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from "@/components/ui/select"

interface ChartInstrument {
    symbol: string;
    name: string;
}

const Dashboard = () => {

    const [portfolioData, setPortfolioData] = useState<any>(null)
    const [loading, setLoading] = useState(true)
    const [showDepositDialog, setShowDepositDialog] = useState(false)
    const [chartSymbol, setChartSymbol] = useState('GOLD')
    const [chartInstruments, setChartInstruments] = useState<ChartInstrument[]>([])
    const [recentActivity, setRecentActivity] = useState<any[]>([])

    useEffect(() => {
        loadDashboardData()
        loadChartInstruments()
    }, [])

    const loadChartInstruments = async () => {
        try {
            const result = await getInstruments({ exchange: 'MCX', limit: 50 })
            if (result.success && result.data?.instruments) {
                const instruments = result.data.instruments.map((inst: any) => ({
                    symbol: inst.symbol,
                    name: inst.name || inst.symbol,
                }))
                setChartInstruments(instruments)
            }
        } catch (error) {
            console.error('Failed to load chart instruments:', error)
        }
    }

    const loadDashboardData = async () => {
        setLoading(true)

        // Fetch all data in parallel
        const [balanceResult, positionsResult, watchlistResult, pendingOrdersResult, closedPositionsResult] = await Promise.all([
            getWalletBalance(),
            getPositions(),
            getWatchlist(),
            getOrders('pending'),
            getClosedPositionsHistory(10) // Get recent closed positions for activity
        ])

        if (balanceResult.success && positionsResult.success && watchlistResult.success) {
            const positions = positionsResult.data || []
            const pendingOrders = pendingOrdersResult.success && pendingOrdersResult.data ? pendingOrdersResult.data.length : 0

            // Get recent activity - combine open and closed positions
            const openPositions = positions.map((p: any) => ({
                ...p,
                status: 'OPEN',
                timestamp: p.created_at
            }))

            const closedPositions = (closedPositionsResult.success && closedPositionsResult.data)
                ? closedPositionsResult.data.map((p: any) => ({
                    position_id: p.position_id || p.id,
                    symbol: p.symbol,
                    side: p.side,
                    quantity: p.quantity,
                    avg_price: p.entry_price || p.avg_price,
                    pnl: p.pnl || 0,
                    status: 'CLOSED',
                    created_at: p.created_at || p.opened_at,
                    closed_at: p.closed_at,
                    timestamp: p.closed_at || p.created_at
                }))
                : []

            // Combine and sort by most recent activity
            const allActivity = [...openPositions, ...closedPositions]
                .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
                .slice(0, 5)
            setRecentActivity(allActivity)

            // Calculate today's P&L (positions created today)
            const today = new Date().toDateString()
            const todayPositions = positions.filter((p: any) =>
                new Date(p.created_at).toDateString() === today
            )
            const todayPL = todayPositions.reduce((sum: number, p: any) => sum + (p.pnl || 0), 0)

            // Calculate total P&L
            const totalPL = positions.reduce((sum: number, p: any) => sum + (p.pnl || 0), 0)
            // Use wallet_balance from API
            const balance = balanceResult.data?.wallet_balance || 0
            const equity = balanceResult.data?.equity || 0
            const freeMargin = balanceResult.data?.free_margin || 0
            const usedMargin = balanceResult.data?.margin_used || 0

            setPortfolioData({
                balance,
                equity,
                freeMargin,
                usedMargin,
                todayPL,
                todayPLPercent: balance > 0 ? (todayPL / balance) * 100 : 0,
                totalPL,
                totalPLPercent: balance > 0 ? (totalPL / balance) * 100 : 0,
                openPositions: positions.length,
                pendingOrders,
                watchlistCount: watchlistResult.data?.length || 0
            })
        } else {
            // Set default values if API calls fail
            setPortfolioData({
                balance: 0,
                todayPL: 0,
                todayPLPercent: 0,
                totalPL: 0,
                totalPLPercent: 0,
                openPositions: 0,
                pendingOrders: 0,
                watchlistCount: 0
            })
        }

        setLoading(false)
    }

    if (loading || !portfolioData) {
        return (
            <div className="space-y-8">
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
                    <div className="bg-gray-800 border border-gray-600 rounded-lg p-6 col-span-1 md:col-span-2 animate-pulse">
                        <div className="h-8 bg-gray-700 rounded w-32 mb-4"></div>
                        <div className="h-10 bg-gray-700 rounded w-48"></div>
                    </div>
                    <div className="bg-gray-800 border border-gray-600 rounded-lg p-6 animate-pulse">
                        <div className="h-6 bg-gray-700 rounded w-24 mb-4"></div>
                        <div className="h-8 bg-gray-700 rounded w-32"></div>
                    </div>
                    <div className="bg-gray-800 border border-gray-600 rounded-lg p-6 animate-pulse">
                        <div className="h-6 bg-gray-700 rounded w-24 mb-4"></div>
                        <div className="h-20 bg-gray-700 rounded"></div>
                    </div>
                </div>
            </div>
        )
    }

    return (
        <div className="space-y-8">
            {/* Portfolio Overview */}
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-4">
                {/* Total Balance Card */}
                <div className="bg-gray-800 border border-gray-600 rounded-lg p-6 col-span-1 md:col-span-2 lg:col-span-2">
                    <div className="flex items-start justify-between">
                        <div className="space-y-2">
                            <p className="text-gray-400 text-sm font-medium flex items-center gap-2">
                                <Wallet className="w-4 h-4" />
                                Total Balance
                            </p>
                            <h2 className="text-3xl md:text-4xl font-bold text-gray-100">
                                ₹{portfolioData.balance.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                            </h2>
                            <div className="flex items-center gap-4 text-sm">
                                <div className={`flex items-center gap-1 ${portfolioData.todayPL >= 0 ? 'text-teal-400' : 'text-red-500'}`}>
                                    {portfolioData.todayPL >= 0 ? <TrendingUp className="w-4 h-4" /> : <TrendingDown className="w-4 h-4" />}
                                    <span className="font-medium">
                                        ₹{Math.abs(portfolioData.todayPL).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                                    </span>
                                    <span className="text-gray-400">({portfolioData.todayPLPercent}%)</span>
                                </div>
                                <span className="text-gray-500">Today</span>
                            </div>
                        </div>
                        <Button
                            onClick={() => setShowDepositDialog(true)}
                            className="bg-yellow-400 text-gray-900 hover:bg-yellow-500 gap-2"
                        >
                            <Plus className="w-4 h-4" />
                            Add Funds
                        </Button>
                    </div>
                </div>

                {/* Total P/L Card */}
                <div className="bg-gray-800 border border-gray-600 rounded-lg p-6">
                    <p className="text-gray-400 text-sm font-medium mb-2">Total P/L</p>
                    <h3 className={`text-2xl font-bold ${portfolioData.totalPL >= 0 ? 'text-teal-400' : 'text-red-500'}`}>
                        {portfolioData.totalPL >= 0 ? '+' : ''}₹{portfolioData.totalPL.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                    </h3>
                    <p className={`text-sm mt-1 ${portfolioData.totalPL >= 0 ? 'text-teal-400' : 'text-red-500'}`}>
                        {portfolioData.totalPL >= 0 ? '+' : ''}{portfolioData.totalPLPercent}%
                    </p>
                </div>

                {/* Equity Card */}
                <div className="bg-gray-800 border border-gray-600 rounded-lg p-6">
                    <p className="text-gray-400 text-sm font-medium mb-2">Equity</p>
                    <h3 className="text-2xl font-bold text-white">
                        ₹{(portfolioData.equity || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                    </h3>
                    <p className="text-xs text-gray-500 mt-1">Balance + Unrealized P&L</p>
                    <div className="mt-3 pt-3 border-t border-gray-700 space-y-2">
                        <div className="flex items-center justify-between text-sm">
                            <span className="text-gray-400 flex items-center gap-2">
                                <Activity className="w-3.5 h-3.5" />
                                Free Margin
                            </span>
                            <span className={`font-medium ${(portfolioData.freeMargin || 0) >= 0 ? 'text-teal-400' : 'text-red-400'}`}>
                                ₹{(portfolioData.freeMargin || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                            </span>
                        </div>
                        <div className="flex items-center justify-between text-sm">
                            <span className="text-gray-400 flex items-center gap-2">
                                <Wallet className="w-3.5 h-3.5" />
                                Margin Used
                            </span>
                            <span className="text-orange-400 font-medium">
                                ₹{(portfolioData.usedMargin || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                            </span>
                        </div>
                    </div>
                </div>

                {/* Quick Stats Card */}
                <div className="bg-gray-800 border border-gray-600 rounded-lg p-6">
                    <p className="text-gray-400 text-sm font-medium mb-4">Quick Stats</p>
                    <div className="space-y-3">
                        <div className="flex items-center justify-between text-sm">
                            <span className="text-gray-400 flex items-center gap-2">
                                <Activity className="w-4 h-4" />
                                Open Positions
                            </span>
                            <span className="text-gray-100 font-medium">{portfolioData.openPositions}</span>
                        </div>
                        <div className="flex items-center justify-between text-sm">
                            <span className="text-gray-400 flex items-center gap-2">
                                <Clock className="w-4 h-4" />
                                Pending Orders
                            </span>
                            <span className="text-gray-100 font-medium">{portfolioData.pendingOrders}</span>
                        </div>
                        <div className="flex items-center justify-between text-sm">
                            <span className="text-gray-400 flex items-center gap-2">
                                <Star className="w-4 h-4" />
                                Watchlist
                            </span>
                            <span className="text-gray-100 font-medium">{portfolioData.watchlistCount}</span>
                        </div>
                    </div>
                </div>
            </div>

            {/* Quick Actions */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                <Link href="/trade">
                    <Button variant="outline" className="w-full h-auto py-4 flex-col gap-2 border-gray-600 hover:border-yellow-400 hover:text-yellow-400">
                        <TrendingUp className="w-6 h-6" />
                        <span>New Trade</span>
                    </Button>
                </Link>
                <Link href="/watchlist">
                    <Button variant="outline" className="w-full h-auto py-4 flex-col gap-2 border-gray-600 hover:border-yellow-400 hover:text-yellow-400">
                        <Star className="w-6 h-6" />
                        <span>Watchlist</span>
                    </Button>
                </Link>
                <Link href="/history">
                    <Button variant="outline" className="w-full h-auto py-4 flex-col gap-2 border-gray-600 hover:border-yellow-400 hover:text-yellow-400">
                        <Activity className="w-6 h-6" />
                        <span>Positions</span>
                    </Button>
                </Link>
                <Link href="/profile">
                    <Button variant="outline" className="w-full h-auto py-4 flex-col gap-2 border-gray-600 hover:border-yellow-400 hover:text-yellow-400">
                        <Wallet className="w-6 h-6" />
                        <span>Wallet</span>
                    </Button>
                </Link>
            </div>

            {/* Market Overview Section */}
            <div>
                <div className="flex items-center justify-between mb-4">
                    <h2 className="text-xl font-semibold text-gray-100">Market Overview</h2>
                    <Link href="/trade">
                        <Button variant="ghost" className="text-yellow-400 hover:text-yellow-500 gap-1">
                            View All Markets
                            <ArrowUpRight className="w-4 h-4" />
                        </Button>
                    </Link>
                </div>
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                    <div className="bg-gray-800 border border-gray-600 rounded-lg p-4">
                        <div className="flex items-center justify-between mb-4">
                            <h3 className="text-lg font-semibold text-gray-100">
                                Live Chart
                            </h3>
                            <Select value={chartSymbol} onValueChange={setChartSymbol}>
                                <SelectTrigger className="w-[180px] bg-gray-900 border-gray-600 text-gray-100">
                                    <SelectValue placeholder="Select instrument" />
                                </SelectTrigger>
                                <SelectContent className="bg-gray-900 border-gray-600">
                                    {chartInstruments.map((inst) => (
                                        <SelectItem
                                            key={inst.symbol}
                                            value={inst.symbol}
                                            className="text-gray-100 hover:bg-gray-800 focus:bg-gray-800"
                                        >
                                            {inst.symbol}
                                        </SelectItem>
                                    ))}
                                </SelectContent>
                            </Select>
                        </div>
                        <AdvancedChart symbol={chartSymbol} height={400} initialInterval="5m" showPositionLines={false} />
                    </div>
                    <DashboardWatchlist />
                </div>
            </div>

            {/* Recent Activity */}
            <div className="bg-gray-800 border border-gray-600 rounded-lg p-6">
                <div className="flex items-center justify-between mb-4">
                    <h3 className="text-lg font-semibold text-gray-100">Recent Activity</h3>
                    <Link href="/history">
                        <Button variant="ghost" className="text-yellow-400 hover:text-yellow-500 gap-1 text-sm">
                            View All
                            <ArrowUpRight className="w-4 h-4" />
                        </Button>
                    </Link>
                </div>
                {recentActivity.length > 0 ? (
                    <div className="space-y-3">
                        {recentActivity.map((position, index) => {
                            const isLong = position.side === 'LONG' || position.side === 'BUY'
                            const isProfitable = (position.pnl || 0) >= 0
                            const isClosed = position.status === 'CLOSED'
                            return (
                                <Link
                                    key={position.position_id || `activity-${index}`}
                                    href={`/trade/${position.symbol}`}
                                    className="flex items-center justify-between p-3 bg-gray-900 border border-gray-700 rounded hover:border-gray-600 transition-colors"
                                >
                                    <div className="flex items-center gap-3">
                                        <div className={`p-2 rounded ${isLong ? 'bg-teal-500/20' : 'bg-red-500/20'}`}>
                                            {isLong ? (
                                                <TrendingUp className="w-4 h-4 text-teal-400" />
                                            ) : (
                                                <TrendingDown className="w-4 h-4 text-red-500" />
                                            )}
                                        </div>
                                        <div>
                                            <div className="flex items-center gap-2">
                                                <p className="font-medium text-gray-100">
                                                    {isLong ? 'BUY' : 'SELL'} {position.symbol}
                                                </p>
                                                <span className={`text-xs px-1.5 py-0.5 rounded ${isClosed ? 'bg-gray-600/30 text-gray-400' : 'bg-teal-500/20 text-teal-400'}`}>
                                                    {isClosed ? 'Closed' : 'Open'}
                                                </span>
                                            </div>
                                            <p className="text-xs text-gray-400">
                                                {position.quantity} lot{position.quantity !== 1 ? 's' : ''} @ ₹{(position.avg_price || 0).toLocaleString('en-IN')}
                                            </p>
                                        </div>
                                    </div>
                                    <div className="text-right">
                                        <p className={`font-medium ${isProfitable ? 'text-teal-400' : 'text-red-500'}`}>
                                            {isProfitable ? '+' : ''}₹{(position.pnl || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                                        </p>
                                        <p className="text-xs text-gray-500">
                                            {new Date(position.timestamp || position.created_at).toLocaleDateString('en-IN', {
                                                day: 'numeric',
                                                month: 'short',
                                                hour: '2-digit',
                                                minute: '2-digit',
                                            })}
                                        </p>
                                    </div>
                                </Link>
                            )
                        })}
                    </div>
                ) : (
                    <div className="text-center py-8 text-gray-500">
                        <Activity className="w-12 h-12 mx-auto mb-3 opacity-50" />
                        <p>No recent activity</p>
                        <p className="text-sm mt-1">Your trades and transactions will appear here</p>
                    </div>
                )}
            </div>

            {/* Deposit Dialog */}
            <DepositDialog
                open={showDepositDialog}
                onOpenChange={setShowDepositDialog}
                onSuccess={loadDashboardData}
            />
        </div>
    )
}

export default Dashboard;
