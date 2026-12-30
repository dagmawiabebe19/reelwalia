import { NextResponse } from "next/server";
import { publicQuote, readQuoteRequest } from "@/lib/shop/request";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

export async function POST(request: Request) {
  const ready = await readQuoteRequest(request, "quote", 15);
  return ready instanceof NextResponse ? ready : NextResponse.json(publicQuote(ready.quote));
}
