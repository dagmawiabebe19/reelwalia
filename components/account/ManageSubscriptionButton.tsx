"use client";

import { useState } from "react";
import { LoadingSpinner } from "@/components/ui/LoadingSpinner";
import { useT } from "#i18n";

export function ManageSubscriptionButton() {
  const tr = useT();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const openPortal = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/stripe/portal", { method: "POST" });
      const data = (await res.json()) as { url?: string; error?: string };
      if (!res.ok || !data.url) {
        throw new Error(data.error ?? "Could not open billing portal");
      }
      window.location.href = data.url;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Portal failed");
      setLoading(false);
    }
  };

  return (
    <div className="mt-4">
      <button
        type="button"
        disabled={loading}
        onClick={() => void openPortal()}
        className="rw-btn-secondary inline-flex w-full items-center justify-center gap-2 text-sm sm:w-auto"
      >
        {loading && <LoadingSpinner className="h-4 w-4" label={tr("Opening billing portal")} />}
        {loading ? tr("Opening…") : tr("Manage subscription")}
      </button>
      {error && <p className="mt-2 text-xs text-red-400">{tr.maybe(error)}</p>}
    </div>
  );
}
