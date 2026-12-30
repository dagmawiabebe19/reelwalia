import { NextResponse } from "next/server";
import { scheduleCaptionWork } from "@/lib/captions/auto/background";
import { advanceCaptionJob, handleFalCaptionResult } from "@/lib/captions/auto/pipeline";
import { verifyFalWebhookSignature } from "@/lib/captions/auto/webhook-verify";
import { isMissingCaptionSchema } from "@/lib/captions/auto/schema";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function POST(request: Request) {
  const rawBody = Buffer.from(await request.arrayBuffer());
  const requestId = request.headers.get("x-fal-webhook-request-id");
  const userId = request.headers.get("x-fal-webhook-user-id");
  const timestamp = request.headers.get("x-fal-webhook-timestamp");
  const signature = request.headers.get("x-fal-webhook-signature");

  const valid = await verifyFalWebhookSignature({
    requestId,
    userId,
    timestamp,
    signatureHex: signature,
    rawBody,
  });
  if (!valid) {
    return new NextResponse("invalid signature", { status: 401 });
  }

  let payload: {
    request_id?: string;
    status?: string;
    error?: string;
    payload?: unknown;
  };
  try {
    payload = JSON.parse(rawBody.toString("utf8")) as typeof payload;
  } catch {
    return new NextResponse("invalid body", { status: 400 });
  }

  const falRequestId = payload.request_id || requestId;
  if (!falRequestId) {
    return new NextResponse("missing request id", { status: 400 });
  }

  const admin = createAdminClient();
  let existing = await admin
    .from("caption_jobs")
    .select("id, status")
    .eq("fal_request_id", falRequestId)
    .maybeSingle();
  if (!existing.data) {
    existing = await admin
      .from("caption_jobs")
      .select("id, status")
      .eq("transcript->>extract_request_id", falRequestId)
      .maybeSingle();
  }
  if (existing.error && isMissingCaptionSchema(existing.error)) {
    return new NextResponse("ok", { status: 200 });
  }

  const result = await handleFalCaptionResult({
    requestId: falRequestId,
    status: payload.status ?? "ERROR",
    payload: payload.payload,
    error: payload.error ?? null,
  });

  if (result !== "duplicate" && existing.data?.id) {
    scheduleCaptionWork(advanceCaptionJob(existing.data.id));
  }

  return new NextResponse("ok", { status: 200 });
}
