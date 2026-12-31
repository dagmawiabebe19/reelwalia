import { NextResponse } from "next/server";
import { CODE_PATTERN } from "@/lib/marketing/config";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

type Hit = { source: string; seriesId: string | null; language: string | null };

async function find(code: string): Promise<Hit | null> {
  const admin = createAdminClient();
  const [ad, post, partner] = await Promise.all([
    admin.from("marketing_creatives").select("series_id,language").eq("code", code).maybeSingle(),
    admin.from("marketing_posts").select("series_id,language,platform").eq("code", code).maybeSingle(),
    admin.from("marketing_partners").select("id").eq("code", code).maybeSingle(),
  ]);
  if (ad.data) return { source: "reelwalia_ad", seriesId: ad.data.series_id, language: ad.data.language };
  if (post.data) return { source: post.data.platform, seriesId: post.data.series_id, language: post.data.language };
  if (partner.data) return { source: "partner", seriesId: null, language: null };
  return null;
}

/** Tracked link for one ad, post or partner. Sends people straight into episode 1. */
export async function GET(request: Request, props: { params: Promise<{ code: string }> }) {
  const { code } = await props.params;
  const url = new URL(request.url);
  const target = new URL("/", url.origin);
  const hit = CODE_PATTERN.test(code) ? await find(code).catch(() => null) : null;
  if (hit) {
    if (hit.seriesId) {
      const { data } = await createAdminClient().from("episodes").select("id").eq("series_id", hit.seriesId).order("episode_number").limit(1).maybeSingle();
      if (data) target.pathname = `/watch/${data.id}`;
    }
    target.searchParams.set("utm_source", hit.source);
    target.searchParams.set("utm_medium", url.searchParams.get("ad") === "1" ? "paid_social" : hit.source === "partner" ? "referral" : "social");
    target.searchParams.set("utm_campaign", code);
    if (hit.language) target.searchParams.set("lang", hit.language);
  }
  return NextResponse.redirect(target, { status: 307, headers: { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" } });
}
