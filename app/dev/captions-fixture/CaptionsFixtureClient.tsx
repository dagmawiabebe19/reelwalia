"use client";

import { useState } from "react";
import { CaptionsAdminClient } from "@/components/admin/CaptionsAdminClient";
import { FIXTURE_RUN_SECONDS, buildFixtureDashboard } from "./fixture-data";

/**
 * Serves the admin Captions page from simulated data: every /api/admin request
 * is answered in the browser, so nothing reaches Supabase, fal, or Anthropic.
 */
function installMockApi(initialStartMs: number) {
  const w = window as typeof window & { __captionsFixtureInstalled?: boolean };
  if (w.__captionsFixtureInstalled) return;
  w.__captionsFixtureInstalled = true;

  let startMs = initialStartMs;
  const realFetch = window.fetch.bind(window);
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

  window.fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const path = url.replace(/^https?:\/\/[^/]+/, "");
    if (path.startsWith("/api/admin/captions/bulk")) {
      const body = JSON.parse(String(init?.body ?? "{}")) as { action?: string };
      if (body.action !== "cancel") startMs = Date.now();
      return json({ ok: true });
    }
    if (path.startsWith("/api/admin/captions")) {
      const filter = new URL(path, "http://fixture").searchParams.get("filter") ?? "all";
      return json(buildFixtureDashboard({ startMs, nowMs: Date.now(), filter }));
    }
    if (path.startsWith("/api/admin/")) {
      return json({ ok: true });
    }
    return realFetch(input, init);
  };
}

export function CaptionsFixtureClient({ scenario }: { scenario: "live" | "finished" }) {
  useState(() => {
    if (typeof window !== "undefined") {
      installMockApi(
        scenario === "finished" ? Date.now() - (FIXTURE_RUN_SECONDS + 30) * 1000 : Date.now()
      );
    }
    return true;
  });

  return (
    <div className="min-h-screen bg-black px-6 py-8 text-white">
      <div className="mx-auto max-w-5xl space-y-6">
        <div>
          <h1 className="text-2xl font-semibold">Captions</h1>
          <p className="text-sm text-zinc-400">
            Automatic EN, ES, AM, and SW tracks · <span className="text-amber-300">mocked fixture data</span>
          </p>
        </div>
        <CaptionsAdminClient disableRealtime />
      </div>
    </div>
  );
}
