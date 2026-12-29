import { NextResponse } from "next/server";
import { requireAdminApi } from "@/lib/admin";
import { getCaptionStatusForEpisodes } from "@/lib/captions/auto/admin-data";
import { scheduleCaptionWork } from "@/lib/captions/auto/background";
import { resumeCaptionJobAfterEncoding } from "@/lib/captions/auto/pipeline";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const RESUME_CHECK_MS = 15_000;
const lastResumeCheck = new Map<string, number>();

export async function GET(_request: Request, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const auth = await requireAdminApi();
  if (auth.error) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }
  const statuses = await getCaptionStatusForEpisodes([params.id]);
  // The open admin page also picks up jobs still waiting for Bunny to finish encoding.
  if (
    statuses[params.id]?.jobStatus === "queued" &&
    Date.now() - (lastResumeCheck.get(params.id) ?? 0) >= RESUME_CHECK_MS
  ) {
    lastResumeCheck.set(params.id, Date.now());
    scheduleCaptionWork(resumeCaptionJobAfterEncoding(params.id));
  }
  return NextResponse.json(statuses[params.id] ?? null);
}
