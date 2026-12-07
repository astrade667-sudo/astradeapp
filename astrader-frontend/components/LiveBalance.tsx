'use client'

import { useEffect, useState, useRef } from 'react'
import { getWalletBalance } from '@/lib/api/trading'
import { useWebSocket, useWebSocketStore } from '@/hooks/useWebSocket'
import { ChevronDown } from 'lucide-react'

interface BalanceData {
  available: number
  total: number
  marginUsed: number
  equity: number
  unrealizedPnl: number
}

export default function LiveBalance() {
  const [balanceData, setBalanceData] = useState<BalanceData | null>(null)
  const [loading, setLoading] = useState(true)
  const [isOpen, setIsOpen] = useState(false)
  const dropdownRef = useRef<HTMLDivElement>(null)

  // Use WebSocket for position updates which can trigger balance refresh
  const { isConnected } = useWebSocket({
    autoConnect: true,
    onPositionUpdate: () => {
      loadBalance()
    }
  })

  // Listen to balance refresh trigger (e.g., after closing positions)
  const balanceRefreshTrigger = useWebSocketStore((state) => state.balanceRefreshTrigger)

  // Initial balance fetch
  useEffect(() => {
    loadBalance()
  }, [])

  // Refresh balance when trigger changes (after closing trades, etc.)
  useEffect(() => {
    if (balanceRefreshTrigger > 0) {
      loadBalance()
    }
  }, [balanceRefreshTrigger])

  // Refresh balance periodically when connected (every 30 seconds)
  useEffect(() => {
    if (isConnected) {
      const interval = setInterval(() => {
        loadBalance()
      }, 30000)
      return () => clearInterval(interval)
    }
  }, [isConnected])

  // Close dropdown when clicking outside
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setIsOpen(false)
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [])

  const loadBalance = async () => {
    const result = await getWalletBalance()
    if (result.success && result.data) {
      setBalanceData({
        available: result.data.available_margin ?? result.data.free_margin ?? result.data.wallet_balance,
        total: result.data.wallet_balance,
        marginUsed: result.data.margin_used ?? 0,
        equity: result.data.equity ?? result.data.wallet_balance,
        unrealizedPnl: result.data.unrealized_pnl ?? 0
      })
    }
    setLoading(false)
  }

  const formatAmount = (amount: number, showSign = false) => {
    const formatted = Math.abs(amount).toLocaleString('en-IN', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    })
    if (showSign && amount !== 0) {
      return amount > 0 ? `+₹${formatted}` : `-₹${formatted}`
    }
    return `₹${formatted}`
  }

  if (loading) {
    return (
      <div className="h-10 w-36 bg-gray-800/50 animate-pulse rounded-lg" />
    )
  }

  const hasMarginUsed = balanceData && balanceData.marginUsed > 0
  const marginPercentage = balanceData
    ? Math.round((balanceData.marginUsed / balanceData.total) * 100)
    : 0

  return (
    <div className="relative" ref={dropdownRef}>
      {/* Main Balance Button */}
      <button
        onClick={() => setIsOpen(!isOpen)}
        className={`
          group flex items-center gap-2 px-3 py-2
          bg-gray-800/80 backdrop-blur-sm rounded-lg
          border transition-all duration-200
          ${isOpen
            ? 'border-emerald-500/50 shadow-lg shadow-emerald-500/10'
            : 'border-gray-700/50 hover:border-gray-600'
          }
        `}
      >
        {/* Margin indicator bar */}
        {hasMarginUsed && (
          <div className="w-1 h-6 rounded-full bg-gray-700 overflow-hidden">
            <div
              className="w-full bg-gradient-to-t from-amber-500 to-amber-400 transition-all duration-500"
              style={{ height: `${Math.min(marginPercentage, 100)}%` }}
            />
          </div>
        )}

        {/* Balance display */}
        <div className="flex flex-col items-start">
          <span className="text-[10px] uppercase tracking-wider text-gray-500 font-medium">
            Available
          </span>
          <span className="text-white font-semibold text-sm tabular-nums tracking-tight">
            ₹{balanceData?.available.toLocaleString('en-IN', { maximumFractionDigits: 0 }) ?? '0'}
          </span>
        </div>

        {/* Dropdown chevron */}
        <ChevronDown
          className={`w-4 h-4 text-gray-500 transition-transform duration-200 ${isOpen ? 'rotate-180' : ''}`}
        />
      </button>

      {/* Dropdown Panel */}
      {isOpen && (
        <div
          className="
            absolute right-0 top-full mt-2 w-64
            bg-gray-900/95 backdrop-blur-xl rounded-xl
            border border-gray-700/50
            shadow-2xl shadow-black/50
            overflow-hidden z-50
            animate-in fade-in slide-in-from-top-2 duration-200
          "
        >
          {/* Header */}
          <div className="px-4 py-3 bg-gradient-to-r from-gray-800/50 to-transparent border-b border-gray-700/50">
            <div className="text-xs text-gray-400 uppercase tracking-wider font-medium">
              Account Overview
            </div>
          </div>

          {/* Balance breakdown */}
          <div className="p-4 space-y-3">
            {/* Total Balance */}
            <div className="flex items-center justify-between">
              <span className="text-gray-400 text-sm">Total Balance</span>
              <span className="text-white font-medium tabular-nums">
                {formatAmount(balanceData?.total ?? 0)}
              </span>
            </div>

            {/* Margin Used */}
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="text-gray-400 text-sm">Margin Used</span>
                {hasMarginUsed && (
                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-400 font-medium">
                    {marginPercentage}%
                  </span>
                )}
              </div>
              <span className={`font-medium tabular-nums ${hasMarginUsed ? 'text-amber-400' : 'text-gray-500'}`}>
                {formatAmount(balanceData?.marginUsed ?? 0)}
              </span>
            </div>

            {/* Unrealized P&L */}
            {balanceData?.unrealizedPnl !== 0 && (
              <div className="flex items-center justify-between">
                <span className="text-gray-400 text-sm">Unrealized P&L</span>
                <span className={`font-medium tabular-nums ${
                  (balanceData?.unrealizedPnl ?? 0) >= 0 ? 'text-emerald-400' : 'text-red-400'
                }`}>
                  {formatAmount(balanceData?.unrealizedPnl ?? 0, true)}
                </span>
              </div>
            )}

            {/* Divider */}
            <div className="border-t border-gray-700/50 pt-3 mt-3">
              {/* Available (highlighted) */}
              <div className="flex items-center justify-between">
                <span className="text-white text-sm font-medium">Available to Trade</span>
                <span className="text-emerald-400 font-semibold tabular-nums text-lg">
                  {formatAmount(balanceData?.available ?? 0)}
                </span>
              </div>
            </div>
          </div>

          {/* Footer hint */}
          <div className="px-4 py-2 bg-gray-800/30 border-t border-gray-700/30">
            <p className="text-[10px] text-gray-500 text-center">
              Click anywhere to close
            </p>
          </div>
        </div>
      )}
    </div>
  )
}
