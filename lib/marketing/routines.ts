import "server-only";

import { MarketingStop } from "@/lib/marketing/ai";
import { askAssistant } from "@/lib/marketing/assistant";
import type { MarketCode } from "@/lib/marketing/config";
import { generateAds, generateCampaign, generatePosts } from "@/lib/marketing/generate";
import { check, db, loadSettings, loadShows } from "@/lib/marketing/store";

type Kind = "morning" | "weekly";

/** Rotates by day, so every show and country gets a turn. */
export function pickForDay<T>(items: T[], day: number): T | undefined {
  return items.length ? items[day % items.length] : undefined;
}

/**
 * Prepares work and stops at Approve. It never publishes, sends or spends on ads.
 * The run row is claimed first, so a repeated call on the same day does nothing.
 */
export async function runRoutine(kind: Kind, now = new Date()): Promise<{ status: string; ads: string[]; summary?: string }> {
  const settings = await loadSettings();
  if (!settings.automations_enabled) return { status: "off", ads: [] };
  const day = now.toISOString().slice(0, 10);
  const claim = await db().from("marketing_runs").insert({ kind, day });
  if (claim.error?.code === "23505") return { status: "already ran", ads: [] };
  if (claim.error) throw new Error(claim.error.message);

  const notes: string[] = [];
  const ads: string[] = [];
  let failed = false;
  const step = async (label: string, work: () => Promise<string>) => {
    try {
      notes.push(await work());
    } catch (error) {
      failed = true;
      notes.push(`${label}: ${error instanceof MarketingStop ? error.message : "failed"}`);
      if (!(error instanceof MarketingStop)) console.error("[marketing] routine step failed:", label, error instanceof Error ? error.message : "unknown");
    }
  };
  const waiting = check(await db().from("marketing_creatives").select("id").eq("status", "needs_review")) as unknown[];
  const n = Math.floor(now.getTime() / 86_400_000);
  const country = pickForDay<MarketCode>(settings.countries, n);
  if (!country) notes.push("No country is switched on.");

  if (country && kind === "morning") {
    // Do not bury the owner: no new ads while a pile is waiting.
    if (waiting.length < 15) {
      await step("Ads", async () => {
        const shows = (await loadShows(settings)).filter((s) => !s.burnedIn || country === "US" || country === "KE").slice(0, 4);
        const show = pickForDay(shows, Math.floor(n / Math.max(1, settings.countries.length)));
        const made = await generateAds({ country, seriesId: show?.id, count: 5, by: "morning" });
        ads.push(...made.ids);
        return `${made.ids.length} new ads for ${made.show}.`;
      });
    } else notes.push(`${waiting.length} ads are waiting for you, so no new ones were made.`);
    await step("Posts", async () => `${(await generatePosts({ country, count: 2, by: "morning" })).count} new posts.`);
  }
  if (country && kind === "weekly") {
    for (const c of settings.countries) await step(`Posts ${c}`, async () => `${(await generatePosts({ country: c, count: 5, by: "weekly" })).count} posts for ${c}.`);
    await step("Campaign", async () => `Campaign plan: ${(await generateCampaign({ country, by: "weekly" })).name}.`);
  }
  await step("Brief", async () => {
    const question =
      kind === "morning"
        ? "Morning brief. Call get_overview only; do not make anything. Tell me the one thing most likely to bring a paying subscriber today and why, in at most 80 words."
        : "Weekly review. Call get_overview only; do not make anything. What worked, what did not, what to stop, and how to split the ad budget next week, in at most 120 words. Say so if there is not enough data.";
    return (await askAssistant(question, { by: kind, remember: false })).text;
  });
  const summary = notes.join("\n");
  await db().from("marketing_runs").update({ status: failed ? "failed" : "done", summary }).eq("kind", kind).eq("day", day);
  return { status: failed ? "partly done" : "done", ads, summary };
}
