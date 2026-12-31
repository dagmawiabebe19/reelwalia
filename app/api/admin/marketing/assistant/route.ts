import { after, NextResponse } from "next/server";
import { requireAdminApi } from "@/lib/admin";
import { MarketingStop } from "@/lib/marketing/ai";
import { askAssistant } from "@/lib/marketing/assistant";
import { startRender } from "@/lib/marketing/render";
import { NotAppliedError } from "@/lib/marketing/store";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function POST(request: Request) {
  const auth = await requireAdminApi();
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const body = (await request.json().catch(() => null)) as { question?: unknown } | null;
  const question = typeof body?.question === "string" ? body.question.trim().slice(0, 2000) : "";
  if (!question) return NextResponse.json({ error: "Write a question first" }, { status: 400 });
  try {
    const result = await askAssistant(question);
    after(() => Promise.all(result.newAds.map(startRender)));
    return NextResponse.json(result);
  } catch (error) {
    if (error instanceof MarketingStop || error instanceof NotAppliedError) return NextResponse.json({ error: error.message }, { status: 409 });
    console.error("[marketing] assistant failed:", error instanceof Error ? error.message : "unknown");
    return NextResponse.json({ error: "Something went wrong. Nothing was published or sent." }, { status: 500 });
  }
}
