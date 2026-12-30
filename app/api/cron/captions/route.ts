import { NextResponse } from "next/server";
import { requireAdminApi } from "@/lib/admin";
import { sweepCaptionJobs } from "@/lib/captions/auto/sweeper";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

function cronAuthorized(request: Request): boolean {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) return false;
  const header = request.headers.get("authorization");
  return header === `Bearer ${secret}`;
}

export async function GET(request: Request) {
  if (!cronAuthorized(request)) {
    const admin = await requireAdminApi();
    if (admin.error) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
  }

  const result = await sweepCaptionJobs();
  return NextResponse.json(result);
}

export async function POST(request: Request) {
  return GET(request);
}
