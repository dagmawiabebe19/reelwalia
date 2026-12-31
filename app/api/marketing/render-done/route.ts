import { after, NextResponse } from "next/server";
import { finishRender, stopSandbox } from "@/lib/marketing/render";

export const dynamic = "force-dynamic";

/** Called by the render machine. The one-time token is its only key. */
export async function POST(request: Request) {
  const id = new URL(request.url).searchParams.get("id") ?? "";
  const token = request.headers.get("x-render-token") ?? "";
  if (!/^[0-9a-f-]{36}$/.test(id) || !/^[0-9a-f]{64}$/.test(token)) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const body = (await request.json().catch(() => ({}))) as { ok?: boolean; step?: string };
  const { ok, sandboxName } = await finishRender(id, token, body);
  if (!ok) return NextResponse.json({ error: "Not found" }, { status: 404 });
  after(() => stopSandbox(sandboxName));
  return NextResponse.json({ ok: true });
}
