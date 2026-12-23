import { NextResponse } from "next/server";
import { requireAdminApi } from "@/lib/admin";
import { ensureSeriesCastNotes } from "@/lib/captions/auto/cast";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(_request: Request, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const auth = await requireAdminApi();
  if (auth.error) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }
  try {
    const cast = await ensureSeriesCastNotes(params.id, { refreshAuto: true });
    return NextResponse.json({ cast });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Could not fill cast notes" },
      { status: 400 }
    );
  }
}
