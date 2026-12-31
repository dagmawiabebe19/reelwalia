"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { requireAdmin } from "@/lib/admin";
import { MarketingStop } from "@/lib/marketing/ai";
import { isAdKind, isMarket, MARKETS, newCode, nextSlot, revealsSecret } from "@/lib/marketing/config";
import { findPartners, generateAds, generateCampaign, generatePosts, takenSlots } from "@/lib/marketing/generate";
import { startRender } from "@/lib/marketing/render";
import { check, db, loadSettings, log, NotAppliedError } from "@/lib/marketing/store";

export type ActionState = { ok: boolean; message: string } | null;

const UUID = /^[0-9a-f-]{36}$/i;
const text = (form: FormData, key: string, max = 1000) => String(form.get(key) ?? "").trim().slice(0, max);

async function run(work: () => Promise<string>): Promise<ActionState> {
  await requireAdmin();
  try {
    const message = await work();
    revalidatePath("/admin/marketing");
    return { ok: true, message };
  } catch (error) {
    if (error instanceof MarketingStop || error instanceof NotAppliedError) return { ok: false, message: error.message };
    console.error("[marketing] action failed:", error instanceof Error ? error.message : "unknown");
    return { ok: false, message: "That did not work. Nothing was published, sent or spent on ads." };
  }
}

function market(form: FormData) {
  const value = form.get("country");
  if (!isMarket(value)) throw new MarketingStop("Pick a country");
  return value;
}
function id(form: FormData) {
  const value = text(form, "id", 36);
  if (!UUID.test(value)) throw new MarketingStop("That item no longer exists");
  return value;
}
const render = (ids: string[]) => after(() => Promise.all(ids.map(startRender)));

export async function makeAds(_: ActionState, form: FormData): Promise<ActionState> {
  return run(async () => {
    const kind = form.get("kind");
    const seriesId = text(form, "seriesId", 36);
    const made = await generateAds({
      country: market(form),
      language: text(form, "language", 5) || null,
      seriesId: UUID.test(seriesId) ? seriesId : null,
      kind: isAdKind(kind) ? kind : "ad",
      count: Number(form.get("count")) || 5,
      brief: text(form, "brief", 600),
    });
    render(made.ids);
    return `${made.ids.length} new ${made.ids.length === 1 ? "video" : "videos"} for ${made.show}. They are being cut now and appear in Approve in about a minute.${made.skipped.length ? ` ${made.skipped.length} could not be used and were dropped.` : ""}`;
  });
}

export async function makePosts(_: ActionState, form: FormData): Promise<ActionState> {
  return run(async () => {
    const { count } = await generatePosts({ country: market(form), count: Number(form.get("count")) || 5, brief: text(form, "brief", 600) });
    return `${count} posts are waiting in Approve.`;
  });
}

export async function makeCampaign(_: ActionState, form: FormData): Promise<ActionState> {
  return run(async () => {
    const seriesId = text(form, "seriesId", 36);
    const { name } = await generateCampaign({ country: market(form), seriesId: UUID.test(seriesId) ? seriesId : null, brief: text(form, "brief", 600) });
    return `"${name}" is ready to review below. Nothing has been spent.`;
  });
}

export async function searchPartners(_: ActionState, form: FormData): Promise<ActionState> {
  return run(async () => {
    const { saved, dropped } = await findPartners({ country: market(form), niche: text(form, "niche", 200), count: 10 });
    return `${saved} found.${dropped ? ` ${dropped} dropped because the source could not be confirmed or you already have them.` : ""} Check each page before you approve.`;
  });
}

export async function reviewAd(_: ActionState, form: FormData): Promise<ActionState> {
  return run(async () => {
    const adId = id(form);
    const decision = text(form, "decision", 20);
    const ad = check(await db().from("marketing_creatives").select("*, series(slug)").eq("id", adId).single()) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
    const now = new Date().toISOString();
    if (decision === "save" || decision === "retry") {
      const hook = text(form, "hook", 80).replace(/\s+/g, " ") || ad.hook;
      const caption = text(form, "caption", 900) || ad.caption;
      if (revealsSecret(ad.series.slug, hook, caption)) throw new MarketingStop("That text gives away a secret from a later episode.");
      const recut = decision === "retry" || hook !== ad.hook;
      if (recut && ad.render_status === "rendering") throw new MarketingStop("Wait until this video is finished, then change the words.");
      // New words on the picture need a new look before they can go out.
      check(await db().from("marketing_creatives").update({ hook, caption, updated_at: now, ...(recut ? { status: "needs_review" } : {}) }).eq("id", adId).select("id"));
      const posts = db().from("marketing_posts");
      // The calendar must never hold a video nobody has watched, or old text.
      check(await (recut ? posts.update({ status: "rejected", updated_at: now }) : posts.update({ body: caption, updated_at: now })).eq("creative_id", adId).eq("status", "approved").select("id"));
      if (recut) render([adId]);
      return recut ? "Saved. The video is being cut again." : "Saved.";
    }
    if (decision === "approve") {
      if (ad.render_status !== "ready") throw new MarketingStop("Wait until the video is ready, then watch it before approving.");
      const changed = check(await db().from("marketing_creatives").update({ status: "approved", updated_at: now }).eq("id", adId).eq("status", "needs_review").eq("render_status", "ready").select("id")) as unknown[];
      if (!changed.length) return "This ad was already reviewed.";
      const slot = nextSlot(ad.country, await takenSlots(ad.country));
      check(
        await db()
          .from("marketing_posts")
          .insert({ creative_id: adId, series_id: ad.series_id, code: newCode(), platform: "instagram", country: ad.country, language: ad.language, kind: "Video", title: ad.hook, body: ad.caption, hashtags: ad.hashtags, scheduled_for: slot, status: "approved" })
          .select("id")
      );
      await log("admin", "approved", "ad", adId);
      return "Approved and placed on the calendar.";
    }
    if (decision === "reject" || decision === "pause") {
      const status = decision === "reject" ? "rejected" : "paused";
      check(await db().from("marketing_creatives").update({ status, updated_at: now }).eq("id", adId).select("id"));
      check(await db().from("marketing_posts").update({ status: "rejected", updated_at: now }).eq("creative_id", adId).eq("status", "approved").select("id"));
      await log("admin", status, "ad", adId);
      return decision === "reject" ? "Rejected." : "Paused and taken off the calendar.";
    }
    throw new MarketingStop("Choose what to do");
  });
}

export async function moreLikeThis(_: ActionState, form: FormData): Promise<ActionState> {
  return run(async () => {
    const ad = check(await db().from("marketing_creatives").select("series_id,country,language,kind,hook,segments").eq("id", id(form)).single()) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
    const made = await generateAds({ seriesId: ad.series_id, country: ad.country, language: ad.language, kind: isAdKind(ad.kind) ? ad.kind : "ad", count: 3, brief: `The owner liked the version with the hook "${ad.hook}". Keep the same dramatic situation and try new openings.` });
    render(made.ids);
    return `${made.ids.length} new versions are being cut.`;
  });
}

export async function reviewPost(_: ActionState, form: FormData): Promise<ActionState> {
  return run(async () => {
    const postId = id(form);
    const decision = text(form, "decision", 20);
    const now = new Date().toISOString();
    const set: Record<string, unknown> = { updated_at: now };
    let from: string[] = ["needs_review", "approved"];
    if (decision === "approve") {
      set.status = "approved";
      from = ["needs_review"];
    } else if (decision === "reject") set.status = "rejected";
    else if (decision === "posted") {
      const link = text(form, "url", 500);
      if (link && !/^https:\/\//i.test(link)) throw new MarketingStop("The link has to start with https://");
      Object.assign(set, { status: "posted", posted_at: now, external_url: link || null });
      from = ["approved"];
    } else if (decision !== "save") throw new MarketingStop("Choose what to do");
    if (decision === "approve" || decision === "save") {
      const body = text(form, "body", 1500);
      if (body) set.body = body;
      const title = text(form, "title", 100);
      if (title) set.title = title;
      const when = text(form, "when", 20);
      const country = text(form, "country", 2);
      if (when && isMarket(country)) {
        // The box shows the market's local time.
        const local = Date.parse(`${when}:00Z`);
        if (!Number.isFinite(local)) throw new MarketingStop("Pick a date and time");
        set.scheduled_for = new Date(local - MARKETS[country].utcOffset * 3_600_000).toISOString();
      }
      const post = check(await db().from("marketing_posts").select("series(slug)").eq("id", postId).single()) as unknown as { series: { slug: string } | null };
      if (post.series && revealsSecret(post.series.slug, body, title)) throw new MarketingStop("That text gives away a secret from a later episode.");
    }
    const changed = check(await db().from("marketing_posts").update(set).eq("id", postId).in("status", from).select("id")) as unknown[];
    if (!changed.length) return "This post was already handled.";
    await log("admin", decision, "post", postId);
    return decision === "approve" ? "Approved." : decision === "reject" ? "Removed." : decision === "posted" ? "Marked as posted." : "Saved.";
  });
}

export async function reviewCampaign(_: ActionState, form: FormData): Promise<ActionState> {
  return run(async () => {
    const campaignId = id(form);
    const decision = text(form, "decision", 20);
    const status = ({ approve: "approved", reject: "rejected", pause: "paused", end: "ended" } as Record<string, string>)[decision];
    if (!status) throw new MarketingStop("Choose what to do");
    if (status === "approved") {
      const settings = await loadSettings();
      const rows = check(await db().from("marketing_campaigns").select("id,budget_usd,status").or(`status.eq.approved,id.eq.${campaignId}`)) as { id: string; budget_usd: number }[];
      const total = rows.reduce((n, r) => n + Number(r.budget_usd), 0);
      if (total > settings.monthly_ad_limit_usd) {
        throw new MarketingStop(`Approved campaigns would total $${total.toFixed(2)}, above your limit of $${settings.monthly_ad_limit_usd.toFixed(2)} a month. Raise the limit in Settings or end another campaign first.`);
      }
    }
    check(await db().from("marketing_campaigns").update({ status, updated_at: new Date().toISOString() }).eq("id", campaignId).select("id"));
    await log("admin", status, "campaign", campaignId);
    return status === "approved" ? "Approved. Set it up in Meta Ads Manager with the text below; ReelWalia is not connected to it yet." : "Saved.";
  });
}

export async function reviewPartner(_: ActionState, form: FormData): Promise<ActionState> {
  return run(async () => {
    const partnerId = id(form);
    const status = text(form, "decision", 20);
    if (!["approved", "rejected", "contacted", "partner"].includes(status)) throw new MarketingStop("Choose what to do");
    const proposal = text(form, "proposal", 1500);
    check(await db().from("marketing_partners").update({ status, ...(proposal ? { proposal } : {}), updated_at: new Date().toISOString() }).eq("id", partnerId).select("id"));
    await log("admin", status, "partner", partnerId);
    return status === "approved" ? "Approved. Copy the message and send it yourself." : "Saved.";
  });
}

export async function saveSettings(_: ActionState, form: FormData): Promise<ActionState> {
  return run(async () => {
    const number = (key: string, min: number, max: number, label: string) => {
      const raw = text(form, key, 12);
      const value = Number(raw);
      if (raw === "" || !Number.isFinite(value) || value < min || value > max) throw new MarketingStop(`${label} must be between ${min} and ${max}`);
      return value;
    };
    const countries = form.getAll("countries").filter(isMarket);
    if (!countries.length) throw new MarketingStop("Keep at least one country on");
    const all = form.getAll("allSeries").map(String).filter((s) => UUID.test(s));
    const chosen = form.getAll("series").map(String).filter((s) => UUID.test(s));
    if (all.length && !chosen.length) throw new MarketingStop("Keep at least one show on");
    const set = {
      ai_enabled: form.get("ai_enabled") === "on",
      automations_enabled: form.get("automations_enabled") === "on",
      daily_ai_usd: number("daily_ai_usd", 0, 100, "The daily AI limit"),
      monthly_ad_limit_usd: number("monthly_ad_limit_usd", 0, 100000, "The ad limit"),
      max_episode: Math.round(number("max_episode", 1, 50, "The last episode for ads")),
      countries,
      // Empty means every complete show, including ones published later.
      series_ids: chosen.length === all.length ? [] : chosen,
      updated_at: new Date().toISOString(),
    };
    check(await db().from("marketing_settings").update(set).eq("id", 1).select("id"));
    await log("admin", "changed", "settings", randomUUID(), set);
    return "Saved.";
  });
}
