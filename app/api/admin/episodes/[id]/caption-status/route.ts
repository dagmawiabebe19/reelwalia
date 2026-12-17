import { NextResponse } from "next/server";
import { requireAdminApi } from "@/lib/admin";
import { getCaptionStatusForEpisodes } from "@/lib/captions/auto/admin-data";
import { sweepCaptionJobs } from "@/lib/captions/auto/sweeper";

export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  { params }: { params: { id: string } }
) {
  const auth = await requireAdminApi();
  if (auth.error) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }
  await sweepCaptionJobs();
  const statuses = await getCaptionStatusForEpisodes([params.id]);
  return NextResponse.json(statuses[params.id] ?? null);
}
