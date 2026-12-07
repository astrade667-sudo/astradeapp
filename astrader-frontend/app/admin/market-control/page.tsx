'use client'

import { useState, useEffect, useCallback } from 'react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { toast } from 'sonner'
import { ShieldAlert, Power, Clock, AlertTriangle } from 'lucide-react'
import {
  getMarketControlStatus,
  setMarketMasterOverride,
  setExchangeOverride,
  type MarketControlStatus,
} from '@/lib/api/trading'

const EXCHANGE_LABELS: Record<string, { name: string; description: string }> = {
  MCX: { name: 'MCX', description: 'Multi Commodity Exchange' },
  NSE: { name: 'NSE', description: 'National Stock Exchange' },
  NFO: { name: 'NFO', description: 'NSE Futures & Options' },
  CDS: { name: 'CDS', description: 'Currency Derivatives' },
}

export default function MarketControlPage() {
  const [status, setStatus] = useState<MarketControlStatus | null>(null)
  const [reason, setReason] = useState('')
  const [loading, setLoading] = useState(true)
  const [toggling, setToggling] = useState<string | null>(null)

  const fetchStatus = useCallback(async () => {
    const result = await getMarketControlStatus()
    if (result.success && result.data) {
      setStatus(result.data)
      setReason(result.data.reason || '')
    }
    setLoading(false)
  }, [])

  useEffect(() => {
    fetchStatus()
    const interval = setInterval(fetchStatus, 30000)
    return () => clearInterval(interval)
  }, [fetchStatus])

  const handleMasterToggle = async () => {
    if (!status) return
    const newStatus = status.master === 'open' ? 'closed' : 'open'

    if (newStatus === 'closed' && !reason.trim()) {
      toast.error('Please enter a reason before closing all markets')
      return
    }

    setToggling('master')
    const result = await setMarketMasterOverride(newStatus, reason)
    if (result.success && result.data) {
      toast.success(
        newStatus === 'closed'
          ? `All markets closed. ${result.data.positions_closed} intraday position(s) auto-closed.`
          : 'All markets reopened.'
      )
      await fetchStatus()
    } else {
      toast.error(result.error || 'Failed to update master override')
    }
    setToggling(null)
  }

  const handleExchangeToggle = async (exchange: string) => {
    if (!status) return
    const current = status.exchanges[exchange]
    if (!current) return

    const newStatus = current.override === 'open' ? 'closed' : 'open'

    setToggling(exchange)
    const result = await setExchangeOverride(exchange, newStatus)
    if (result.success && result.data) {
      toast.success(
        newStatus === 'closed'
          ? `${exchange} closed. ${result.data.positions_closed} intraday position(s) auto-closed.`
          : `${exchange} reopened.`
      )
      await fetchStatus()
    } else {
      toast.error(result.error || `Failed to update ${exchange}`)
    }
    setToggling(null)
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-[400px]">
        <div className="w-8 h-8 border-2 border-indigo-500 border-t-transparent rounded-full animate-spin" />
      </div>
    )
  }

  const masterClosed = status?.master === 'closed'

  return (
    <div className="p-6 max-w-4xl mx-auto space-y-6">
      {/* Header */}
      <div>
        <h1 className="text-2xl font-bold text-white flex items-center gap-3">
          <ShieldAlert className="w-7 h-7 text-indigo-400" />
          Market Control Room
        </h1>
        <p className="text-zinc-400 mt-1">
          Override market status for holidays, festivals, or emergencies.
        </p>
      </div>

      {/* Master Switch Card */}
      <Card className="bg-[#18181b] border-[#27272a]">
        <CardHeader>
          <CardTitle className="text-white flex items-center gap-2">
            <Power className="w-5 h-5" />
            Master Switch
          </CardTitle>
          <CardDescription>
            Kill switch for all markets. When OFF, no trading is allowed on any exchange.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex items-center justify-between p-4 rounded-lg bg-[#111113] border border-[#27272a]">
            <div className="flex items-center gap-3">
              <div className={`w-3 h-3 rounded-full ${masterClosed ? 'bg-red-500 animate-pulse' : 'bg-emerald-500'}`} />
              <span className="text-white font-medium">
                All Markets: {masterClosed ? 'CLOSED' : 'OPEN'}
              </span>
            </div>
            <Switch
              checked={!masterClosed}
              onCheckedChange={handleMasterToggle}
              disabled={toggling !== null}
            />
          </div>

          <div className="space-y-2">
            <Label className="text-zinc-400">Reason for closure</Label>
            <Input
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g., Holi, Diwali, Emergency maintenance"
              className="bg-[#111113] border-[#27272a] text-white"
            />
          </div>

          {masterClosed && (
            <div className="flex items-center gap-2 p-3 rounded-lg bg-red-500/10 border border-red-500/20">
              <AlertTriangle className="w-4 h-4 text-red-400 shrink-0" />
              <p className="text-sm text-red-400">
                All markets are closed{reason ? ` — ${reason}` : ''}. No trading is possible.
              </p>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Exchange Cards */}
      <div>
        <h2 className="text-lg font-semibold text-white mb-3">Individual Exchange Controls</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {status && Object.entries(status.exchanges).map(([exchange, data]) => {
            const label = EXCHANGE_LABELS[exchange]
            const isOpen = data.is_open
            const isAdminClosed = data.admin_closed
            const isOverrideClosed = data.override === 'closed'

            return (
              <Card key={exchange} className="bg-[#18181b] border-[#27272a]">
                <CardContent className="p-5 space-y-3">
                  <div className="flex items-center justify-between">
                    <div>
                      <h3 className="text-white font-semibold text-lg">{label?.name || exchange}</h3>
                      <p className="text-zinc-500 text-sm">{label?.description || exchange}</p>
                    </div>
                    <div className={`w-3 h-3 rounded-full ${isOpen ? 'bg-emerald-500' : isAdminClosed ? 'bg-red-500 animate-pulse' : 'bg-zinc-500'}`} />
                  </div>

                  {data.hours && (
                    <div className="flex items-center gap-2 text-sm text-zinc-400">
                      <Clock className="w-3.5 h-3.5" />
                      <span>
                        {data.hours.open} — {data.hours.close} IST
                      </span>
                    </div>
                  )}

                  <div className="flex items-center justify-between pt-2 border-t border-[#27272a]">
                    <span className="text-sm text-zinc-400">
                      {isAdminClosed
                        ? 'Closed by admin'
                        : isOpen
                        ? 'Trading active'
                        : data.reason || 'Closed'}
                    </span>
                    <Switch
                      checked={!isOverrideClosed}
                      onCheckedChange={() => handleExchangeToggle(exchange)}
                      disabled={toggling !== null || masterClosed}
                    />
                  </div>

                  {masterClosed && (
                    <p className="text-xs text-zinc-500">Disabled — master switch is off</p>
                  )}
                </CardContent>
              </Card>
            )
          })}
        </div>
      </div>
    </div>
  )
}
