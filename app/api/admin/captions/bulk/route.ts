import { NextResponse } from "next/server";
import { requireAdminApi } from "@/lib/admin";
import {
  cancelBulkCaptionRun,
  estimateBulkCaptionCost,
  getBulkCaptionRun,
  startBulkCaptionRun,
  sweepCaptionJobs,
} from "@/lib/captions/auto/sweeper";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET() {
  const auth = await requireAdminApi();
  if (auth.error) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }
  return NextResponse.json({
    estimate: await estimateBulkCaptionCost(),
    bulk: await getBulkCaptionRun(),
  });
}

export async function POST(request: Request) {
  const auth = await requireAdminApi();
  if (auth.error) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const body = (await request.json().catch(() => ({}))) as { action?: string };
  if (body.action === "cancel") {
    await cancelBulkCaptionRun();
    return NextResponse.json({ ok: true, bulk: await getBulkCaptionRun() });
  }
  if (body.action === "resume") {
    await sweepCaptionJobs();
    return NextResponse.json({ ok: true, bulk: await getBulkCaptionRun() });
  }

  const started = await startBulkCaptionRun();
  return NextResponse.json({ ok: true, ...started, bulk: await getBulkCaptionRun() });
}
