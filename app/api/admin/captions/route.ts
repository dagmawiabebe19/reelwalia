import { NextResponse } from "next/server";
import { requireAdminApi } from "@/lib/admin";
import { getCaptionsDashboardData } from "@/lib/captions/auto/admin-data";
import { scheduleCaptionWork } from "@/lib/captions/auto/background";
import { sweepCaptionJobs } from "@/lib/captions/auto/sweeper";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const MIN_SWEEP_INTERVAL_MS = 60_000;
let lastSweepScheduledAt = 0;

export async function GET(request: Request) {
  const auth = await requireAdminApi();
  if (auth.error) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const now = Date.now();
  if (now - lastSweepScheduledAt >= MIN_SWEEP_INTERVAL_MS) {
    lastSweepScheduledAt = now;
    scheduleCaptionWork(sweepCaptionJobs());
  }

  const url = new URL(request.url);
  const filter = url.searchParams.get("filter") ?? "all";
  const dashboard = await getCaptionsDashboardData(filter);
  return NextResponse.json(dashboard);
}
