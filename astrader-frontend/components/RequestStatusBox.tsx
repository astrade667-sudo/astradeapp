'use client'

import { useEffect } from 'react'
import { useRequestStatus } from '@/contexts/RequestStatusContext'
import { Loader2, CheckCircle, XCircle } from 'lucide-react'

export default function RequestStatusBox() {
  const { currentRequest, setRequestStatus, clearRequestStatus } = useRequestStatus()

  // Poll for status updates when pending
  useEffect(() => {
    if (!currentRequest || currentRequest.status !== 'pending') return

    const pollStatus = async () => {
      try {
        const endpoint = currentRequest.type === 'deposit'
          ? `/api/deposits/my-requests?page=1&page_size=10`
          : `/api/withdrawals/my-requests?page=1&page_size=10`

        const response = await fetch(endpoint)

        if (!response.ok) {
          console.error('[RequestStatusBox] API error:', response.status, response.statusText)
          return
        }

        const data = await response.json()

        // API returns { deposits: [...], total, page, page_size } or { withdrawals: [...], total, page, page_size }
        const requests = currentRequest.type === 'deposit'
          ? data.deposits
          : data.withdrawals

        if (requests && requests.length > 0) {
          const matchingRequest = requests.find((r: any) => {
            return r.id === currentRequest.id || String(r.id) === String(currentRequest.id)
          })

          if (matchingRequest) {
            if (matchingRequest.status !== 'pending') {
              // Update to approved or rejected status
              setRequestStatus({
                ...currentRequest,
                status: matchingRequest.status === 'approved' ? 'approved' : 'rejected'
              })
            }
          }
        }
      } catch (error) {
        console.error('[RequestStatusBox] Error polling status:', error)
      }
    }

    // Poll immediately, then every 15 seconds (only runs while a request is pending)
    pollStatus()
    const interval = setInterval(pollStatus, 15000)

    return () => {
      clearInterval(interval)
    }
  }, [currentRequest, setRequestStatus])

  if (!currentRequest) return null

  const getStatusConfig = () => {
    switch (currentRequest.status) {
      case 'submitted':
        return {
          icon: <Loader2 className="w-4 h-4 animate-spin" />,
          text: 'Submitted',
          bg: 'bg-blue-500/20',
          border: 'border-blue-500/50',
          textColor: 'text-blue-400'
        }
      case 'pending':
        return {
          icon: <Loader2 className="w-4 h-4 animate-spin" />,
          text: 'Pending',
          bg: 'bg-yellow-500/20',
          border: 'border-yellow-500/50',
          textColor: 'text-yellow-400'
        }
      case 'approved':
        return {
          icon: <CheckCircle className="w-4 h-4" />,
          text: currentRequest.type === 'deposit' ? 'Deposited' : 'Withdrawn',
          bg: 'bg-green-500/20',
          border: 'border-green-500/50',
          textColor: 'text-green-400'
        }
      case 'rejected':
        return {
          icon: <XCircle className="w-4 h-4" />,
          text: 'Rejected',
          bg: 'bg-red-500/20',
          border: 'border-red-500/50',
          textColor: 'text-red-400'
        }
    }
  }

  const config = getStatusConfig()

  return (
    <div className={`flex items-center gap-2 px-3 py-1.5 rounded-lg border ${config.bg} ${config.border} relative group`}>
      {config.icon}
      <div className="flex flex-col">
        <span className={`text-xs font-medium ${config.textColor}`}>
          {config.text}
        </span>
        <span className="text-xs text-gray-400">
          ₹{currentRequest.amount.toLocaleString('en-IN')}
        </span>
      </div>
      <button
        onClick={clearRequestStatus}
        className="ml-2 opacity-0 group-hover:opacity-100 transition-opacity text-gray-400 hover:text-gray-100"
        aria-label="Dismiss"
      >
        <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <line x1="18" y1="6" x2="6" y2="18"></line>
          <line x1="6" y1="6" x2="18" y2="18"></line>
        </svg>
      </button>
    </div>
  )
}
