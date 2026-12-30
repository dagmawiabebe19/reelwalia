import { NextResponse } from "next/server";
import { requireAdminApi } from "@/lib/admin";
import { getCaptionsDashboardData } from "@/lib/captions/auto/admin-data";
import { scheduleSweepThrottled } from "@/lib/captions/auto/sweeper";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function GET(request: Request) {
  const auth = await requireAdminApi();
  if (auth.error) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  scheduleSweepThrottled();

  const url = new URL(request.url);
  const filter = url.searchParams.get("filter") ?? "all";
  const dashboard = await getCaptionsDashboardData(filter);
  return NextResponse.json(dashboard);
}
