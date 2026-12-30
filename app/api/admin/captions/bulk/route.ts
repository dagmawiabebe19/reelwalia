import { NextResponse } from "next/server";
import { requireAdminApi } from "@/lib/admin";
import { scheduleCaptionWork } from "@/lib/captions/auto/background";
import { rebuildSeriesTranslations } from "@/lib/captions/auto/pipeline";
import {
  cancelBulkCaptionRun,
  estimateBulkCaptionCost,
  getBulkCaptionRun,
  startBulkCaptionRun,
  startOneCaptionTest,
  sweepCaptionJobs,
} from "@/lib/captions/auto/sweeper";
import { isAutoCaptionLanguage } from "@/lib/captions/auto/types";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function GET() {
  const auth = await requireAdminApi();
  if (auth.error) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }
  const [estimate, bulk] = await Promise.all([
    estimateBulkCaptionCost(),
    getBulkCaptionRun(),
  ]);
  return NextResponse.json({ estimate, bulk });
}

export async function POST(request: Request) {
  const auth = await requireAdminApi();
  if (auth.error) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const body = (await request.json().catch(() => ({}))) as {
    action?: string;
    episodeId?: string;
    seriesId?: string;
    language?: string;
    overwriteManual?: boolean;
  };

  if (body.action === "cancel") {
    await cancelBulkCaptionRun();
    return NextResponse.json({ ok: true, bulk: await getBulkCaptionRun() });
  }

  if (body.action === "resume") {
    const { createAdminClient } = await import("@/lib/supabase/admin");
    const admin = createAdminClient();
    await admin
      .from("caption_bulk_runs")
      .update({ status: "running", pause_reason: null, updated_at: new Date().toISOString() })
      .eq("status", "paused");
    scheduleCaptionWork(sweepCaptionJobs());
    return NextResponse.json({ ok: true, bulk: await getBulkCaptionRun() });
  }

  if (body.action === "retry-failed") {
    const started = await startBulkCaptionRun({ onlyFailed: true });
    return NextResponse.json({ ok: true, ...started, bulk: await getBulkCaptionRun() });
  }

  if (body.action === "rebuild-translations") {
    if (!body.seriesId) {
      return NextResponse.json({ error: "Choose a series" }, { status: 400 });
    }
    if (body.language && !isAutoCaptionLanguage(body.language)) {
      return NextResponse.json({ error: "Choose a caption language" }, { status: 400 });
    }
    const language = body.language && isAutoCaptionLanguage(body.language) ? body.language : undefined;
    if (!body.overwriteManual) {
      const { createAdminClient } = await import("@/lib/supabase/admin");
      const admin = createAdminClient();
      const { data: episodes } = await admin.from("episodes").select("id").eq("series_id", body.seriesId);
      const ids = (episodes ?? []).map((episode) => episode.id);
      const { data: tracks } = ids.length
        ? await admin
            .from("caption_tracks")
            .select("manually_edited, language, is_source")
            .in("episode_id", ids)
        : { data: [] };
      const manual = (tracks ?? []).some(
        (track) =>
          track.manually_edited &&
          !track.is_source &&
          (!language || track.language === language)
      );
      if (manual) {
        return NextResponse.json(
          { error: "Manual translations exist", needsConfirmation: true },
          { status: 409 }
        );
      }
    }
    scheduleCaptionWork(
      rebuildSeriesTranslations({
        seriesId: body.seriesId,
        language,
        overwriteManual: Boolean(body.overwriteManual),
      })
    );
    return NextResponse.json({ ok: true });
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
