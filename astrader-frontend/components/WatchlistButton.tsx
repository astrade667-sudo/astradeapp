"use client";
import React, { useState, useEffect } from "react";
import { Star, Loader2 } from "lucide-react";
import { addToWatchlist, removeFromWatchlist } from "@/lib/api/trading";
import { toast } from "sonner";

interface WatchlistButtonProps {
  symbol: string;
  exchange?: string;
  isInWatchlist?: boolean;
  onWatchlistChange?: (symbol: string, added: boolean) => void;
  className?: string;
}

/**
 * Watchlist button with API integration
 *
 * Features:
 * - Star icon that fills when added to watchlist
 * - Loading state during API calls
 * - Success/error toast notifications
 * - Optimistic UI updates
 *
 * @example
 * ```tsx
 * <WatchlistButton symbol="GOLD" exchange="MCX" />
 * ```
 */
export default function WatchlistButton({
  symbol,
  exchange = "MCX",
  isInWatchlist = false,
  onWatchlistChange,
  className = "",
}: WatchlistButtonProps) {
  const [isAdded, setIsAdded] = useState(isInWatchlist);
  const [isLoading, setIsLoading] = useState(false);

  // Update when prop changes
  useEffect(() => {
    setIsAdded(isInWatchlist);
  }, [isInWatchlist]);

  const handleClick = async () => {
    if (isLoading) return;

    const previousState = isAdded;
    const newState = !isAdded;

    // Optimistic update
    setIsAdded(newState);
    setIsLoading(true);

    try {
      if (newState) {
        // Adding to watchlist
        const result = await addToWatchlist(symbol, exchange);

        if (result.success) {
          toast.success(`${symbol} added to watchlist`);
          onWatchlistChange?.(symbol, true);
        } else {
          throw new Error(result.error || "Failed to add to watchlist");
        }
      } else {
        // Removing from watchlist
        const result = await removeFromWatchlist(symbol);

        if (result.success) {
          toast.success(`${symbol} removed from watchlist`);
          onWatchlistChange?.(symbol, false);
        } else {
          throw new Error(result.error || "Failed to remove from watchlist");
        }
      }
    } catch (error) {
      // Revert on error
      setIsAdded(previousState);
      const message = error instanceof Error ? error.message : "Operation failed";
      toast.error(message);
      console.error("Watchlist operation failed:", error);
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <button
      onClick={handleClick}
      disabled={isLoading}
      className={`p-2 rounded-lg transition-colors hover:bg-gray-700 disabled:opacity-50 disabled:cursor-not-allowed ${className}`}
      title={isAdded ? `Remove ${symbol} from watchlist` : `Add ${symbol} to watchlist`}
      aria-label={isAdded ? `Remove ${symbol} from watchlist` : `Add ${symbol} to watchlist`}
    >
      {isLoading ? (
        <Loader2 className="w-5 h-5 text-yellow-500 animate-spin" />
      ) : (
        <Star
          className={`w-5 h-5 transition-colors ${
            isAdded ? "text-yellow-500 fill-yellow-500" : "text-gray-400"
          }`}
        />
      )}
    </button>
  );
}
