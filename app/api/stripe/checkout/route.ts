import { stripeLocale } from "@/lib/i18n/config";
import { getLocale } from "@/lib/i18n/server";
import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import {
  createCheckoutSession,
  createGuestCheckoutSession,
} from "@/lib/stripe/server";
import { parseStripePaymentHint } from "@/lib/stripe/checkout-hints";
import type { StripePlanKey } from "@/lib/stripe/plans";
import { getStripePriceEnvKeys } from "@/lib/stripe/prices";
import { isStripeConfigured, viewerCountryCode } from "@/lib/payments/availability";
import { resolveBaseUrl } from "@/lib/site-url";
import { logFunnelEvent, type FunnelEventType } from "@/lib/analytics/funnel-event";
import { isTestRequest, visitorIdFromCookies } from "@/lib/analytics/request-context";
import { resolveSeriesIdFromEpisode } from "@/lib/analytics/log-event";
import { resolveTrafficSource } from "@/lib/traffic-source-server";

const VALID_PLANS: StripePlanKey[] = ["1week", "2week", "1month"];

export async function POST(request: Request) {
  if (!isStripeConfigured()) {
    console.error("[stripe] checkout attempted without STRIPE_SECRET_KEY / price IDs");
    return NextResponse.json(
      { error: "Card payments are not available right now.", code: "provider_unavailable" },
      { status: 503 }
    );
  }

  let record: ((eventType: FunnelEventType) => Promise<void>) | null = null;

  try {
    const body = (await request.json()) as {
      plan?: StripePlanKey;
      episodeId?: string;
      paymentHint?: string;
    };

    if (!body.plan || !VALID_PLANS.includes(body.plan)) {
      return NextResponse.json({ error: "Invalid plan" }, { status: 400 });
    }

    const paymentHint = parseStripePaymentHint(body.paymentHint);

    if (process.env.NODE_ENV === "development") {
      console.log(
        "Available Stripe price keys:",
        getStripePriceEnvKeys()
      );
    }

    const baseUrl = resolveBaseUrl(request);

    const supabase = createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    const traffic = await resolveTrafficSource({ userId: user?.id ?? null });

    const visitorId = visitorIdFromCookies();
    const country = viewerCountryCode();
    const trackingMeta: Record<string, string> = {
      ...(visitorId ? { visitor_id: visitorId } : {}),
      ...(country ? { country } : {}),
    };
    if (isTestRequest(user?.id)) {
      trackingMeta.internal = "1";
    } else {
      const title = await resolveSeriesIdFromEpisode(body.episodeId);
      const plan = body.plan;
      record = (eventType) =>
        logFunnelEvent({
          eventType,
          userId: user?.id ?? null,
          visitorId,
          seriesId: title?.seriesId ?? null,
          episodeId: title?.episodeId ?? null,
          plan,
          paymentHint,
          country,
          trafficSource: traffic.source,
        });
    }

    if (user?.id && user.email) {
      const session = await createCheckoutSession({
        userId: user.id,
        email: user.email,
        plan: body.plan,
        baseUrl,
        episodeId: body.episodeId,
        trafficSource: traffic.source,
        paymentHint,
        trackingMeta,
        locale: stripeLocale(getLocale()),
      });

      if (!session.url) {
        return NextResponse.json({ error: "Failed to create checkout URL" }, { status: 500 });
      }

      await record?.("checkout_started");
      return NextResponse.json({ url: session.url });
    }

    // Guest checkout — account created asynchronously via webhook; never redirect to /watch?subscribed=
    const session = await createGuestCheckoutSession({
      plan: body.plan,
      baseUrl,
      episodeId: body.episodeId,
      trafficSource: traffic.source,
      paymentHint,
      trackingMeta,
      locale: stripeLocale(getLocale()),
    });

    if (!session.url) {
      return NextResponse.json({ error: "Failed to create checkout URL" }, { status: 500 });
    }

    await record?.("checkout_started");
    return NextResponse.json({ url: session.url });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Checkout failed";
    if (message.includes("Missing Stripe price env vars")) {
      console.error(
        "Available Stripe price keys:",
        getStripePriceEnvKeys()
      );
    }
    console.error("checkout error:", err);
    await record?.("checkout_failed");
    return NextResponse.json({ error: "Could not start checkout. Please try again." }, { status: 500 });
  }
}
