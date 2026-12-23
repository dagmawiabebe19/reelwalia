import { NextResponse } from "next/server";
import { isInternalUserId } from "@/lib/analytics/internal-users";
import { logFunnelEvent } from "@/lib/analytics/funnel-event";
import { isTestRequest, visitorIdFromCookies } from "@/lib/analytics/request-context";
import { INTERNAL_BROWSER_COOKIE } from "@/lib/analytics/test-traffic";
import { checkRateLimit } from "@/lib/rate-limit";
import { createClient } from "@/lib/supabase/server";
import {
  logEpisodeEvent,
  resolveSeriesIdFromEpisode,
  type EpisodeEventType,
} from "@/lib/analytics/log-event";
import { resolvePaywallAb } from "@/lib/paywall-ab-server";
import { resolveTrafficSource } from "@/lib/traffic-source-server";
import { resolveCountryGeo } from "@/lib/country-geo-server";

type ClientEventType = Extract<EpisodeEventType, "start" | "complete" | "paywall_hit"> | "view_10s";

const CLIENT_EVENT_TYPES = new Set<ClientEventType>(["start", "complete", "paywall_hit", "view_10s"]);

export async function POST(request: Request) {
  // Generous: many viewers in Ethiopia and Kenya share one mobile-network address.
  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  if (!checkRateLimit(`analytics:ip:${ip}`, 300, 60_000).ok) {
    return NextResponse.json({ error: "Too many requests" }, { status: 429 });
  }

  try {
    const body = (await request.json()) as {
      eventType?: string;
      episodeId?: string;
      seriesId?: string;
      playerVersion?: string;
    };

    const eventType = body.eventType as ClientEventType | undefined;
    if (!eventType || !CLIENT_EVENT_TYPES.has(eventType)) {
      return NextResponse.json({ error: "Invalid event type" }, { status: 400 });
    }

    let seriesId = body.seriesId ?? null;
    let episodeId = body.episodeId ?? null;

    if (!seriesId && episodeId) {
      const resolved = await resolveSeriesIdFromEpisode(episodeId);
      seriesId = resolved?.seriesId ?? null;
      episodeId = resolved?.episodeId ?? episodeId;
    }

    if (!seriesId) {
      return NextResponse.json({ error: "Missing seriesId" }, { status: 400 });
    }

    const supabase = createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (isTestRequest(user?.id)) {
      const response = NextResponse.json({ ok: true, recorded: false });
      if (isInternalUserId(user?.id)) {
        response.cookies.set(INTERNAL_BROWSER_COOKIE, "1", {
          httpOnly: true,
          secure: process.env.NODE_ENV === "production",
          sameSite: "lax",
          path: "/",
          maxAge: 60 * 60 * 24 * 400,
        });
      }
      return response;
    }

    const ab = await resolvePaywallAb({ userId: user?.id ?? null });
    const traffic = await resolveTrafficSource({ userId: user?.id ?? null });
    const geo = await resolveCountryGeo({ userId: user?.id ?? null });

    if (eventType === "view_10s" || eventType === "paywall_hit") {
      await logFunnelEvent({
        eventType: eventType === "paywall_hit" ? "paywall_viewed" : "view_10s",
        userId: user?.id ?? null,
        visitorId: visitorIdFromCookies(),
        seriesId,
        episodeId,
        country: geo.country,
        trafficSource: traffic.source,
        playerVersion:
          body.playerVersion === "new" || body.playerVersion === "old" ? body.playerVersion : null,
      });
      if (eventType === "view_10s") return NextResponse.json({ ok: true });
    }

    await logEpisodeEvent({
      userId: user?.id ?? null,
      seriesId,
      episodeId,
      eventType,
      paywallVariant: ab.variant,
      visitorId: ab.visitorId,
      trafficSource: traffic.source,
      country: geo.country,
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error("[analytics] event ingest failed:", err);
    return NextResponse.json({ ok: true });
  }
}
