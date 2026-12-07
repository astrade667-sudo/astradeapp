'use client'

import { useEffect, useRef, useState } from 'react'
import { useWebSocket } from '@/hooks/useWebSocket'
import { getCandles } from '@/lib/api/trading'

// Dynamic import for lightweight-charts to avoid SSR issues
let createChart: any
let ColorType: any

interface MCXChartProps {
  symbol: string
  height?: number
  className?: string
}

export default function MCXChart({ symbol, height = 400, className = '' }: MCXChartProps) {
  const chartContainerRef = useRef<HTMLDivElement>(null)
  const chartRef = useRef<any>(null)
  const candlestickSeriesRef = useRef<any>(null)
  const [loading, setLoading] = useState(true)
  const [chartReady, setChartReady] = useState(false)
  const { marketData, isConnected } = useWebSocket({ autoConnect: true })

  useEffect(() => {
    // Dynamically import lightweight-charts
    import('lightweight-charts').then((LightweightCharts) => {
      createChart = LightweightCharts.createChart
      ColorType = LightweightCharts.ColorType
      setChartReady(true)
    })
  }, [])

  useEffect(() => {
    if (!chartContainerRef.current || !chartReady || !createChart) return

    // Create chart
    const chart = createChart(chartContainerRef.current, {
      layout: {
        background: { type: ColorType.Solid, color: '#1F2937' },
        textColor: '#D1D5DB',
      },
      grid: {
        vertLines: { color: '#374151' },
        horzLines: { color: '#374151' },
      },
      width: chartContainerRef.current.clientWidth,
      height,
      timeScale: {
        timeVisible: true,
        secondsVisible: false,
      },
    })

    const candlestickSeries = chart.addCandlestickSeries({
      upColor: '#10B981',
      downColor: '#EF4444',
      borderVisible: false,
      wickUpColor: '#10B981',
      wickDownColor: '#EF4444',
    })

    chartRef.current = chart
    candlestickSeriesRef.current = candlestickSeries

    // Load historical data
    loadHistoricalData()

    // Handle resize
    const handleResize = () => {
      if (chartContainerRef.current && chartRef.current) {
        chartRef.current.applyOptions({
          width: chartContainerRef.current.clientWidth,
        })
      }
    }

    window.addEventListener('resize', handleResize)

    return () => {
      window.removeEventListener('resize', handleResize)
      chart.remove()
    }
  }, [symbol, height, chartReady])

  // Load historical candle data
  const loadHistoricalData = async () => {
    setLoading(true)
    try {
      // Get last 100 candles (1-minute interval)
      const toDate = new Date()
      const fromDate = new Date(toDate.getTime() - 100 * 60 * 1000) // 100 minutes ago

      const result = await getCandles(
        symbol,
        '1m',
        fromDate.toISOString(),
        toDate.toISOString()
      )

      if (result.success && result.data && candlestickSeriesRef.current) {
        const candles = result.data.map((candle: any) => ({
          time: Math.floor(new Date(candle.timestamp).getTime() / 1000),
          open: candle.open,
          high: candle.high,
          low: candle.low,
          close: candle.close,
        }))

        candlestickSeriesRef.current.setData(candles)
      }
    } catch (error) {
      console.error('Failed to load historical data:', error)
    } finally {
      setLoading(false)
    }
  }

  // Update with real-time WebSocket data
  useEffect(() => {
    if (!isConnected || !marketData[symbol] || !candlestickSeriesRef.current) return

    const tick = marketData[symbol]
    const time = Math.floor(new Date(tick.timestamp).getTime() / 1000)

    // Update the last candle with the latest price
    candlestickSeriesRef.current.update({
      time,
      open: tick.open || tick.ltp,
      high: tick.high || tick.ltp,
      low: tick.low || tick.ltp,
      close: tick.ltp,
    })
  }, [symbol, marketData, isConnected])

  return (
    <div className={`relative ${className}`}>
      {loading && (
        <div className="absolute inset-0 bg-gray-800 flex items-center justify-center z-10">
          <div className="text-gray-400">Loading chart...</div>
        </div>
      )}
      <div ref={chartContainerRef} className="w-full" />
    </div>
  )
}
