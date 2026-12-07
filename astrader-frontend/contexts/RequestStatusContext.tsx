'use client'

import { createContext, useContext, useState, useEffect, ReactNode } from 'react'

interface RequestStatus {
  id: string
  type: 'deposit' | 'withdrawal'
  status: 'submitted' | 'pending' | 'approved' | 'rejected'
  amount: number
  timestamp: number
}

interface RequestStatusContextType {
  currentRequest: RequestStatus | null
  setRequestStatus: (request: RequestStatus) => void
  clearRequestStatus: () => void
}

const RequestStatusContext = createContext<RequestStatusContextType | undefined>(undefined)

export function RequestStatusProvider({ children }: { children: ReactNode }) {
  const [currentRequest, setCurrentRequest] = useState<RequestStatus | null>(null)

  useEffect(() => {
    // Load from localStorage on mount
    const saved = localStorage.getItem('currentRequestStatus')
    if (saved) {
      try {
        const request = JSON.parse(saved)
        const timeSinceCreation = Date.now() - request.timestamp

        // Clear if older than 1 hour
        if (timeSinceCreation >= 3600000) {
          localStorage.removeItem('currentRequestStatus')
          return
        }

        // If request is 'submitted' and more than 6 seconds have passed, auto-transition to 'pending'
        if (request.status === 'submitted' && timeSinceCreation > 6000) {
          const updated = { ...request, status: 'pending' as const }
          setCurrentRequest(updated)
          localStorage.setItem('currentRequestStatus', JSON.stringify(updated))
          return
        }

        // If request is 'approved' or 'rejected' and more than 8 seconds have passed, clear it
        if ((request.status === 'approved' || request.status === 'rejected') && timeSinceCreation > 8000) {
          localStorage.removeItem('currentRequestStatus')
          return
        }

        setCurrentRequest(request)
      } catch (error) {
        console.error('Error loading request status:', error)
        localStorage.removeItem('currentRequestStatus')
      }
    }
  }, [])

  const setRequestStatus = (request: RequestStatus) => {
    setCurrentRequest(request)
    localStorage.setItem('currentRequestStatus', JSON.stringify(request))

    // Auto-transition from submitted to pending after 4-6 seconds
    if (request.status === 'submitted') {
      const delay = 4000 + Math.random() * 2000 // 4-6 seconds
      setTimeout(() => {
        const updated = { ...request, status: 'pending' as const }
        setCurrentRequest(updated)
        localStorage.setItem('currentRequestStatus', JSON.stringify(updated))
      }, delay)
    }

    // Auto-clear after approval/rejection (7-8 seconds)
    if (request.status === 'approved' || request.status === 'rejected') {
      const delay = 7000 + Math.random() * 1000 // 7-8 seconds
      setTimeout(() => {
        setCurrentRequest(null)
        localStorage.removeItem('currentRequestStatus')
      }, delay)
    }
  }

  const clearRequestStatus = () => {
    setCurrentRequest(null)
    localStorage.removeItem('currentRequestStatus')
  }

  return (
    <RequestStatusContext.Provider value={{ currentRequest, setRequestStatus, clearRequestStatus }}>
      {children}
    </RequestStatusContext.Provider>
  )
}

export const useRequestStatus = () => {
  const context = useContext(RequestStatusContext)
  if (!context) throw new Error('useRequestStatus must be used within RequestStatusProvider')
  return context
}
