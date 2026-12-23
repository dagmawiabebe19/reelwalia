import { NextResponse } from "next/server";
import { requireAdminApi } from "@/lib/admin";
import { getCaptionStatusForEpisodes } from "@/lib/captions/auto/admin-data";

export const dynamic = "force-dynamic";

export async function GET(_request: Request, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const auth = await requireAdminApi();
  if (auth.error) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }
  const statuses = await getCaptionStatusForEpisodes([params.id]);
  return NextResponse.json(statuses[params.id] ?? null);
}
