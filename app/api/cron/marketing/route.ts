import { after, NextResponse } from "next/server";
import { failStaleRenders, startRender } from "@/lib/marketing/render";
import { runRoutine } from "@/lib/marketing/routines";
import { NotAppliedError } from "@/lib/marketing/store";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const kind = new URL(request.url).searchParams.get("kind") === "weekly" ? "weekly" : "morning";
  try {
    await failStaleRenders();
    const { ads, status } = await runRoutine(kind);
    after(() => Promise.all(ads.map(startRender)));
    return NextResponse.json({ status, ads: ads.length });
  } catch (error) {
    if (error instanceof NotAppliedError) return NextResponse.json({ status: "not set up" });
    console.error("[marketing] cron failed:", error instanceof Error ? error.message : "unknown");
    return NextResponse.json({ error: "Failed" }, { status: 500 });
  }
}
