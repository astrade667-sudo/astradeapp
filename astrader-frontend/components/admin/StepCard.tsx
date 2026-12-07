'use client'

import { ReactNode } from 'react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Check, Loader2, AlertCircle } from 'lucide-react'
import { cn } from '@/lib/utils'

export type StepStatus = 'pending' | 'in_progress' | 'completed' | 'error'

interface StepCardProps {
  stepNumber: number
  title: string
  description: string
  status: StepStatus
  children: ReactNode
  isLast?: boolean
}

export function StepCard({
  stepNumber,
  title,
  description,
  status,
  children,
  isLast = false
}: StepCardProps) {
  const statusColors = {
    pending: 'border-zinc-700 bg-zinc-800/50',
    in_progress: 'border-amber-500/50 bg-amber-500/5',
    completed: 'border-green-500/50 bg-green-500/5',
    error: 'border-red-500/50 bg-red-500/5'
  }

  const iconColors = {
    pending: 'bg-zinc-700 text-zinc-400',
    in_progress: 'bg-amber-500/20 text-amber-400',
    completed: 'bg-green-500/20 text-green-400',
    error: 'bg-red-500/20 text-red-400'
  }

  const renderIcon = () => {
    switch (status) {
      case 'completed':
        return <Check className="w-4 h-4" />
      case 'in_progress':
        return <Loader2 className="w-4 h-4 animate-spin" />
      case 'error':
        return <AlertCircle className="w-4 h-4" />
      default:
        return <span className="text-sm font-semibold">{stepNumber}</span>
    }
  }

  return (
    <div className="relative flex gap-4">
      {/* Timeline connector */}
      <div className="flex flex-col items-center">
        <div className={cn(
          'w-8 h-8 rounded-full flex items-center justify-center shrink-0 transition-colors',
          iconColors[status]
        )}>
          {renderIcon()}
        </div>
        {!isLast && (
          <div className={cn(
            'w-0.5 flex-1 mt-2 min-h-[20px]',
            status === 'completed' ? 'bg-green-500/30' : 'bg-zinc-700'
          )} />
        )}
      </div>

      {/* Card content */}
      <Card className={cn(
        'flex-1 mb-4 transition-colors',
        statusColors[status]
      )}>
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between">
            <CardTitle className="text-lg text-zinc-100">{title}</CardTitle>
            <StatusBadge status={status} />
          </div>
          <CardDescription className="text-zinc-400">
            {description}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {children}
        </CardContent>
      </Card>
    </div>
  )
}

function StatusBadge({ status }: { status: StepStatus }) {
  const badgeStyles = {
    pending: 'bg-zinc-700/50 text-zinc-400 border-zinc-600',
    in_progress: 'bg-amber-500/10 text-amber-400 border-amber-500/30',
    completed: 'bg-green-500/10 text-green-400 border-green-500/30',
    error: 'bg-red-500/10 text-red-400 border-red-500/30'
  }

  const labels = {
    pending: 'Pending',
    in_progress: 'In Progress',
    completed: 'Completed',
    error: 'Error'
  }

  return (
    <span className={cn(
      'px-2 py-0.5 text-xs font-medium rounded-full border',
      badgeStyles[status]
    )}>
      {labels[status]}
    </span>
  )
}
