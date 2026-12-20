import type { NextRequest, NextResponse } from "next/server";
import { isAdminUserId } from "@/lib/admin-id";
import { PLAYER_PREVIEW_COOKIE, parsePlayerParam } from "@/lib/player/flag";

/** Sticky admin-only preview of the new player (`?player=new` / `?player=old`). */
export function applyPlayerPreviewCookie(
  request: NextRequest,
  response: NextResponse,
  userId: string | null | undefined
): NextResponse {
  if (!request.nextUrl.pathname.startsWith("/watch/")) return response;
  const param = parsePlayerParam(request.nextUrl.searchParams.get("player"));
  if (!param) return response;
  if (param === "old") {
    if (request.cookies.has(PLAYER_PREVIEW_COOKIE)) response.cookies.delete(PLAYER_PREVIEW_COOKIE);
    return response;
  }
  if (!isAdminUserId(userId)) return response;
  response.cookies.set(PLAYER_PREVIEW_COOKIE, "new", {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 60 * 24 * 30,
  });
  return response;
}
