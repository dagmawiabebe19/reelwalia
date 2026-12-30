import { NextResponse } from "next/server";
import { sweepShop } from "@/lib/shop/orders";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!process.env.PRINTFUL_API_TOKEN) return NextResponse.json({ skipped: "Shop is not connected" });
  try {
    return NextResponse.json(await sweepShop());
  } catch (err) {
    console.error("[shop] sweep failed:", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "Sweep failed" }, { status: 500 });
  }
}
