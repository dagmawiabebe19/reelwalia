import { NextResponse } from "next/server";
import { requireAdminApi } from "@/lib/admin";
import {
  cancelBulkCaptionRun,
  estimateBulkCaptionCost,
  getBulkCaptionRun,
  startBulkCaptionRun,
  startOneCaptionTest,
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

  const body = (await request.json().catch(() => ({}))) as { action?: string; episodeId?: string };
  if (body.action === "cancel") {
    await cancelBulkCaptionRun();
    return NextResponse.json({ ok: true, bulk: await getBulkCaptionRun() });
  }
  if (body.action === "resume") {
    const { createAdminClient } = await import("@/lib/supabase/admin");
    const admin = createAdminClient();
    await admin
      .from("caption_bulk_runs")
      .update({ status: "running", updated_at: new Date().toISOString() })
      .eq("status", "paused");
    await sweepCaptionJobs();
    return NextResponse.json({ ok: true, bulk: await getBulkCaptionRun() });
  }
  if (body.action === "test-one") {
    if (!body.episodeId) {
      return NextResponse.json({ error: "Choose an episode to test" }, { status: 400 });
    }
    const tested = await startOneCaptionTest(body.episodeId);
    return NextResponse.json({ ok: true, ...tested, bulk: await getBulkCaptionRun() });
  }

  const started = await startBulkCaptionRun();
  return NextResponse.json({ ok: true, ...started, bulk: await getBulkCaptionRun() });
}
