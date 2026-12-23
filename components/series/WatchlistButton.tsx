"use client";

import { useState } from "react";
import { LoadingSpinner } from "@/components/ui/LoadingSpinner";
import { useT } from "#i18n";

interface WatchlistButtonProps {
  seriesId: string;
  initialInWatchlist?: boolean;
  addLabel?: string;
  inWatchlistLabel?: string;
}

export function WatchlistButton({
  seriesId,
  initialInWatchlist = false,
  addLabel = "Add to Watchlist",
  inWatchlistLabel = "In Watchlist",
}: WatchlistButtonProps) {
  const tr = useT();
  const [inWatchlist, setInWatchlist] = useState(initialInWatchlist);
  const [loading, setLoading] = useState(false);

  const toggle = async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/watchlist/toggle", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ seriesId }),
      });
      if (res.status === 401) {
        window.location.href = `/auth/sign-in?redirect=${encodeURIComponent(window.location.pathname)}`;
        return;
      }
      const data = (await res.json()) as { added?: boolean };
      if (res.ok) setInWatchlist(!!data.added);
    } finally {
      setLoading(false);
    }
  };

  return (
    <button
      type="button"
      disabled={loading}
      onClick={() => void toggle()}
      className="rw-btn-secondary inline-flex items-center gap-2"
    >
      {loading && <LoadingSpinner className="h-4 w-4" label={tr("Updating watchlist")} />}
      {inWatchlist ? tr.maybe(inWatchlistLabel) : tr.maybe(addLabel)}
    </button>
  );
}
