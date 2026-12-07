'use client';

import { useState } from "react";
import { ChevronDown, ChevronUp, Clock } from "lucide-react";

interface InstrumentSectionProps {
  title: string;
  subtitle?: string;
  count: number;
  defaultExpanded?: boolean;
  marketOpen?: boolean;
  marketHours?: { open: string; close: string };
  children: React.ReactNode;
}

export function InstrumentSection({
  title,
  subtitle,
  count,
  defaultExpanded = true,
  marketOpen = true,
  marketHours,
  children
}: InstrumentSectionProps) {
  const [expanded, setExpanded] = useState(defaultExpanded);

  return (
    <div className="space-y-4">
      <button
        onClick={() => setExpanded(!expanded)}
        className="flex w-full items-center justify-between rounded-lg bg-gray-800 p-4 transition-colors hover:bg-gray-750"
      >
        <div className="flex items-center gap-3 flex-wrap">
          <h2 className="text-xl font-semibold text-white">{title}</h2>
          {subtitle && (
            <span className="text-sm text-gray-400">{subtitle}</span>
          )}
          <span className="rounded bg-gray-700 px-2 py-1 text-sm text-gray-300">
            {count}
          </span>
          {!marketOpen && (
            <span className="flex items-center gap-1.5 rounded-full bg-amber-500/10 border border-amber-500/20 px-2.5 py-1 text-xs font-medium text-amber-400">
              <Clock className="w-3 h-3" />
              Closed
              {marketHours && (
                <span className="text-amber-500/70 ml-1 hidden sm:inline">
                  {marketHours.open} - {marketHours.close}
                </span>
              )}
            </span>
          )}
        </div>
        {expanded ? (
          <ChevronUp className="h-5 w-5 text-gray-400 shrink-0" />
        ) : (
          <ChevronDown className="h-5 w-5 text-gray-400 shrink-0" />
        )}
      </button>

      {expanded && <div className="space-y-3">{children}</div>}
    </div>
  );
}
