import "server-only";

import { randomUUID } from "node:crypto";
import type Anthropic from "@anthropic-ai/sdk";
import { askClaude, HOUSE_RULES, MarketingStop, toolInput } from "@/lib/marketing/ai";
import { AD_KINDS, CTA, LANGUAGE_NAMES, MARKETS, newCode, nextSlot, resolveLanguage, revealsSecret, type AdKind, type MarketCode } from "@/lib/marketing/config";
import { resolveCuts, type CutRequest } from "@/lib/marketing/cuts";
import { check, db, loadResults, loadScripts, loadSettings, loadShows, log, type ShowSummary } from "@/lib/marketing/store";

/* eslint-disable @typescript-eslint/no-explicit-any */

const clip = (value: unknown, max: number) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const tags = (value: unknown) =>
  (Array.isArray(value) ? value : []).map((t) => String(t).replace(/^#/, "").replace(/[^\p{L}\p{M}\p{N}_]/gu, "")).filter(Boolean).slice(0, 8);
const schema = (properties: object, required: string[]) => ({ type: "object" as const, properties, required, additionalProperties: false });
const str = (description: string) => ({ type: "string", description });

async function pickShow(seriesId?: string | null): Promise<{ show: ShowSummary; shows: ShowSummary[] }> {
  const shows = await loadShows(await loadSettings());
  const show = seriesId ? shows.find((s) => s.id === seriesId) : shows[0];
  if (!show) throw new MarketingStop("That show can't be promoted. Only published shows with a complete season that you switched on in Settings are used.");
  return { show, shows };
}

function script(show: ShowSummary, episodes: Awaited<ReturnType<typeof loadScripts>>): string {
  return episodes
    .map(
      (e) =>
        `Episode ${e.number} (${Math.round(e.duration)}s)\n` +
        e.cues.map((c) => `${c.id} [${c.start.toFixed(1)}-${c.end.toFixed(1)}] ${c.speaker ?? ""}: ${c.text.replace(/\n/g, " ")}`).join("\n")
    )
    .join("\n\n");
}

export type AdRequest = { seriesId?: string | null; country: MarketCode; language?: string | null; kind?: AdKind; count?: number; brief?: string; campaignId?: string | null; by?: string };

export async function generateAds(req: AdRequest): Promise<{ ids: string[]; skipped: string[]; show: string }> {
  const { show } = await pickShow(req.seriesId);
  const market = MARKETS[req.country];
  const language = resolveLanguage(req.country, req.language);
  const kind = req.kind ?? "ad";
  const count = Math.min(5, Math.max(1, Math.round(req.count ?? 5)));
  if (show.burnedIn && language !== "en") throw new MarketingStop(`${show.title} has English text burned into the picture, so only English ads are possible.`);
  const episodes = (await loadScripts(show)).filter((e) => show.burnedIn || e.tracks[language]?.length);
  if (!episodes.length) throw new MarketingStop(`${show.title} has no published ${LANGUAGE_NAMES[language]} subtitles for the episodes ads may use.`);
  const past = check(
    await db().from("marketing_creatives").select("hook,status,code").eq("series_id", show.id).order("created_at", { ascending: false }).limit(20)
  ) as any[];
  const results = new Map((await loadResults()).map((r) => [r.code, r]));
  const { min, max, brief } = AD_KINDS[kind];

  const message = await askClaude({
    step: "ads",
    system: `${HOUSE_RULES}

You cut ads from finished episodes. You never describe new footage; you choose spoken lines by their id and the footage under them is used.
How to cut:
- Pick one dramatic situation. Every version sells that same situation, but each opens differently: a different first line and a different hook type (question, confession, threat, secret, impossible choice).
- A version is one to five cuts. A cut is a run of lines inside one episode, from from_line to to_line, using ids exactly as written.
- The times in brackets are seconds. The footage under all cuts together must last between ${min} and ${max} seconds, silences included. Add it up.
- The first line must grab someone who has never heard of the show. The last line must leave a question open.
- The hook is on screen for the first three seconds. It adds something the viewer can't get from the first line; it doesn't repeat it.`,
    messages: [
      {
        role: "user",
        content: `Make ${count} version(s) of ${brief} for ${market.audience}.
Language for hook, headline, caption and hashtags: ${LANGUAGE_NAMES[language]}.
${req.brief ? `What the owner asked for: <request>${clip(req.brief, 600)}</request>` : ""}

<material>
Show: ${show.title}
About: ${clip(show.description, 900)}
${script(show, episodes)}
</material>

Hooks already used, so do something else: ${past.map((p) => `"${p.hook}" (${p.status}${results.get(p.code) ? `, ${results.get(p.code)!.visitors} visits, ${results.get(p.code)!.payers} subscribers` : ""})`).join("; ") || "none"}`,
      },
    ],
    tools: [
      {
        name: "save_ads",
        description: "Save the finished versions",
        input_schema: schema(
          {
            versions: {
              type: "array",
              items: schema(
                {
                  hook: str("On-screen hook, at most 9 words"),
                  hook_type: str("question, confession, threat, secret or choice"),
                  headline: str("Ad headline, at most 40 characters"),
                  caption: str("Post text, at most 300 characters, ends by telling people to watch free on ReelWalia"),
                  hashtags: { type: "array", items: { type: "string" } },
                  why: str("One plain English sentence for the owner: why this opening could bring paying viewers"),
                  cuts: { type: "array", items: schema({ episode: { type: "integer" }, from_line: str("cue id"), to_line: str("cue id") }, ["episode", "from_line", "to_line"]) },
                },
                ["hook", "hook_type", "headline", "caption", "hashtags", "why", "cuts"]
              ),
            },
          },
          ["versions"]
        ),
      },
    ],
    toolChoice: { type: "tool", name: "save_ads" },
    maxTokens: 4000,
  });

  const { versions } = toolInput<{ versions: any[] }>(message, "save_ads");
  const conceptId = randomUUID();
  const skipped: string[] = [];
  const rows: object[] = [];
  for (const v of (Array.isArray(versions) ? versions : []).slice(0, count)) {
    try {
      const hook = clip(v.hook, 80);
      if (!hook) throw new Error("No hook");
      if (revealsSecret(show.slug, hook, v.headline, v.caption, v.why)) throw new Error("It gave away a secret from a later episode");
      rows.push({
        code: newCode(),
        concept_id: conceptId,
        campaign_id: req.campaignId ?? null,
        series_id: show.id,
        country: req.country,
        language,
        kind,
        hook,
        hook_type: clip(v.hook_type, 30),
        headline: clip(v.headline, 60),
        caption: clip(v.caption, 500),
        hashtags: tags(v.hashtags),
        why: clip(v.why, 300),
        cta: CTA[language],
        segments: resolveCuts(v.cuts as CutRequest[], episodes, kind),
        created_by: req.by ?? "admin",
      });
    } catch (error) {
      skipped.push(error instanceof Error ? error.message : "Not usable");
    }
  }
  if (!rows.length) throw new MarketingStop(`None of the versions were usable (${skipped[0] ?? "empty answer"}). Try again.`);
  const saved = check(await db().from("marketing_creatives").insert(rows).select("id")) as { id: string }[];
  await log(req.by ?? "admin", "created", "ads", conceptId, { count: saved.length, show: show.slug, country: req.country, language });
  return { ids: saved.map((s) => s.id), skipped, show: show.title };
}

export type PostRequest = { country: MarketCode; language?: string | null; count?: number; seriesId?: string | null; brief?: string; by?: string };

export async function generatePosts(req: PostRequest): Promise<{ count: number }> {
  const { shows } = await pickShow(req.seriesId);
  const chosen = (req.seriesId ? shows.filter((s) => s.id === req.seriesId) : shows).slice(0, 7);
  const market = MARKETS[req.country];
  const language = resolveLanguage(req.country, req.language);
  const count = Math.min(7, Math.max(1, Math.round(req.count ?? 5)));
  const material = await Promise.all(
    chosen.map(async (s) => {
      const first = (await loadScripts(s)).slice(0, chosen.length > 2 ? 1 : 3);
      return `Show: ${s.title}\nAbout: ${clip(s.description, 400)}\n${first.map((e) => `Episode ${e.number}: ${clip(e.cues.map((c) => c.text).join(" "), 900)}`).join("\n")}`;
    })
  );
  const message = await askClaude({
    step: "posts",
    system: `${HOUSE_RULES}

You plan social posts. Mix formats: cliffhanger question, guess the character, quiz, prediction ("who would you choose?"), relatable meme, character quote, first-episode invitation. At least half must send people to watch, not only to comment.
Quotes must be real lines from the material, or their faithful translation. A post must be possible with a still image, a clip from the show or text on a plain background.`,
    messages: [
      {
        role: "user",
        content: `Write ${count} posts for ${market.audience} in ${LANGUAGE_NAMES[language]}. Spread them across the shows and never repeat a format twice in a row.
${req.brief ? `What the owner asked for: <request>${clip(req.brief, 600)}</request>` : ""}
<material>
${material.join("\n\n")}
</material>`,
      },
    ],
    tools: [
      {
        name: "save_posts",
        description: "Save the posts in posting order",
        input_schema: schema(
          {
            posts: {
              type: "array",
              items: schema(
                {
                  show: { type: "string", enum: chosen.map((s) => s.title) },
                  platform: { type: "string", enum: ["instagram", "facebook", "tiktok", "youtube"] },
                  format: str("Short English name of the format"),
                  title: str("Text on the picture or first line, at most 60 characters"),
                  body: str("Full post text, at most 500 characters"),
                  hashtags: { type: "array", items: { type: "string" } },
                  picture: str("In English, for the person posting: exactly which still, clip or plain background to use"),
                },
                ["show", "platform", "format", "title", "body", "hashtags", "picture"]
              ),
            },
          },
          ["posts"]
        ),
      },
    ],
    toolChoice: { type: "tool", name: "save_posts" },
    maxTokens: 5000,
  });
  const { posts } = toolInput<{ posts: any[] }>(message, "save_posts");
  const taken = await takenSlots(req.country);
  const rows = (Array.isArray(posts) ? posts : [])
    .slice(0, count)
    .map((p) => ({ p, show: chosen.find((s) => s.title === p.show) }))
    .filter(({ p, show }) => show && p.body && !revealsSecret(show.slug, p.title, p.body, p.picture))
    .map(({ p, show }) => {
      const slot = nextSlot(req.country, taken);
      taken.push(slot);
      return {
        code: newCode(),
        series_id: show!.id,
        platform: ["instagram", "facebook", "tiktok", "youtube"].includes(p.platform) ? p.platform : "instagram",
        country: req.country,
        language,
        kind: clip(p.format, 60) || "Post",
        title: clip(p.title, 100),
        body: String(p.body).trim().slice(0, 900),
        hashtags: tags(p.hashtags),
        production_notes: clip(p.picture, 400),
        scheduled_for: slot,
        created_by: req.by ?? "admin",
      };
    });
  if (!rows.length) throw new MarketingStop("The AI returned no usable posts. Try again.");
  check(await db().from("marketing_posts").insert(rows).select("id"));
  await log(req.by ?? "admin", "created", "posts", null, { count: rows.length, country: req.country, language });
  return { count: rows.length };
}

export async function takenSlots(country: string): Promise<string[]> {
  const rows = check(
    await db().from("marketing_posts").select("scheduled_for").eq("country", country).neq("status", "rejected").gte("scheduled_for", new Date().toISOString())
  ) as { scheduled_for: string }[];
  return rows.map((r) => r.scheduled_for);
}

export type CampaignRequest = { country: MarketCode; language?: string | null; seriesId?: string | null; audience?: string; brief?: string; by?: string };

export async function generateCampaign(req: CampaignRequest): Promise<{ id: string; name: string }> {
  const { show, shows } = await pickShow(req.seriesId);
  const market = MARKETS[req.country];
  const language = resolveLanguage(req.country, req.language);
  const settings = await loadSettings();
  const message = await askClaude({
    step: "campaign",
    system: `${HOUSE_RULES}

You plan one paid Instagram and Facebook campaign for one country. Optimise for paid subscriptions, not traffic: past campaigns bought thousands of visits and almost no subscribers, so plan a small test with a clear stop rule.
The owner's hard limit for ad spend is $${settings.monthly_ad_limit_usd} a month. ${settings.monthly_ad_limit_usd > 0 ? "Stay inside it." : "It is currently $0, so suggest the smallest test that could teach something and say that it needs a limit first."}
Target by interest, age, place and language only. Never target or infer religion, health, politics, ethnicity or other sensitive traits.`,
    messages: [
      {
        role: "user",
        content: `Plan a campaign for ${market.audience}. Subscription price there: ${market.price} a month. Ad text language: ${LANGUAGE_NAMES[language]}.
${req.audience ? `Audience: ${clip(req.audience, 200)}` : ""}
${req.brief ? `What the owner asked for: <request>${clip(req.brief, 600)}</request>` : ""}
<material>
Show to promote: ${show.title}. ${clip(show.description, 700)}
Last 30 days on the site: ${shows.map((s) => `${s.title}: ${s.viewers30d} viewers, ${s.paywall30d} reached the subscribe screen`).join("; ")}
</material>`,
      },
    ],
    tools: [
      {
        name: "save_campaign",
        description: "Save the campaign plan",
        input_schema: schema(
          {
            name: str("Short English name"),
            audience: str("Who it is for, in English"),
            hypothesis: str("In English: what is being tested and which paid-subscriber number would prove it"),
            daily_budget_usd: { type: "number" },
            days: { type: "integer" },
            stop_rule: str("In English: when to switch it off"),
            targeting: { type: "array", items: { type: "string" }, description: "English lines to enter in Meta Ads Manager" },
            headlines: { type: "array", items: { type: "string" }, description: "Three headlines, at most 40 characters each" },
            primary_texts: { type: "array", items: { type: "string" }, description: "Three ad texts, at most 180 characters each" },
            organic_ideas: { type: "array", items: { type: "string" }, description: "Three free posts that support it, in English" },
          },
          ["name", "audience", "hypothesis", "daily_budget_usd", "days", "stop_rule", "targeting", "headlines", "primary_texts", "organic_ideas"]
        ),
      },
    ],
    toolChoice: { type: "tool", name: "save_campaign" },
    maxTokens: 3000,
  });
  const c = toolInput<any>(message, "save_campaign");
  const lines = (v: unknown, n: number, max: number) => (Array.isArray(v) ? v : []).map((x) => clip(x, max)).filter(Boolean).slice(0, n);
  const daily = Math.min(500, Math.max(0, Number(c.daily_budget_usd) || 0));
  const days = Math.min(31, Math.max(1, Math.round(Number(c.days) || 7)));
  const plan = {
    daily_budget_usd: daily,
    days,
    stop_rule: clip(c.stop_rule, 400),
    targeting: lines(c.targeting, 8, 200),
    headlines: lines(c.headlines, 3, 60),
    primary_texts: lines(c.primary_texts, 3, 250),
    organic_ideas: lines(c.organic_ideas, 3, 250),
  };
  if (revealsSecret(show.slug, JSON.stringify(plan))) throw new MarketingStop("The plan gave away a secret from a later episode, so it was not saved. Try again.");
  const row = check(
    await db()
      .from("marketing_campaigns")
      .insert({ name: clip(c.name, 100) || `${show.title} in ${market.name}`, country: req.country, language, series_id: show.id, audience: clip(c.audience, 300), hypothesis: clip(c.hypothesis, 500), plan, budget_usd: Math.round(daily * days * 100) / 100 })
      .select("id,name")
      .single()
  ) as { id: string; name: string };
  await log(req.by ?? "admin", "created", "campaign", row.id, { country: req.country });
  return row;
}

export type PartnerRequest = { country: MarketCode; niche?: string; count?: number; by?: string };

const normal = (url: string) => url.trim().toLowerCase().replace(/^https?:\/\/(www\.|m\.)?/, "").replace(/[?#].*$/, "").replace(/\/+$/, "");

/** Every web address the search tool really returned in this conversation. */
export function searchedUrls(messages: Anthropic.Message[]): Set<string> {
  const urls = new Set<string>();
  for (const m of messages)
    for (const block of m.content)
      if (block.type === "web_search_tool_result" && Array.isArray(block.content)) for (const r of block.content) if (r.type === "web_search_result") urls.add(normal(r.url));
  return urls;
}

export async function findPartners(req: PartnerRequest): Promise<{ saved: number; dropped: number }> {
  const { shows } = await pickShow();
  const market = MARKETS[req.country];
  const count = Math.min(10, Math.max(1, Math.round(req.count ?? 10)));
  const known = check(await db().from("marketing_partners").select("name,profile_url").limit(500)) as any[];
  const messages: Anthropic.MessageParam[] = [
    {
      role: "user",
      content: `Find up to ${count} creators, pages, blogs or communities that reach ${market.audience} and fit short dramas${req.niche ? `, especially: ${clip(req.niche, 200)}` : ""}.
Search the web, then call save_partners once. Fewer real ones are better than more doubtful ones.
Our shows: ${shows.map((s) => `${s.title} (${clip(s.description, 140)})`).join("; ")}
Already known, skip: ${known.map((k) => k.name).slice(0, 100).join(", ") || "none"}`,
    },
  ];
  const replies: Anthropic.Message[] = [];
  let answer: { partners: any[] } | null = null;
  for (let turn = 0; turn < 3 && !answer; turn++) {
    const message = await askClaude({
      step: "partners",
      system: `${HOUSE_RULES}

You research marketing partners. Rules:
- Every partner must come from a page your search returned. source_url is that exact page address. Never guess an address, a follower count or a contact.
- public_contact only if the search result itself shows a business contact the person published. Otherwise leave it empty.
- No private people, no minors, no home addresses, no personal phone numbers.
- The proposal is a short personal message in the partner's language that says who we are, why them, and offers a tracked link so results are fair to both sides. Do not promise money; write [offer to be agreed].`,
      messages,
      tools: [
        { type: "web_search_20250305", name: "web_search", max_uses: 6 },
        {
          name: "save_partners",
          description: "Save the researched partners",
          input_schema: schema(
            {
              partners: {
                type: "array",
                items: schema(
                  {
                    name: str("Public name"),
                    platform: str("Instagram, TikTok, YouTube, Facebook, blog, podcast or community"),
                    profile_url: str("Their public page"),
                    source_url: str("The exact search result page that shows this"),
                    audience: str("What the source says about their audience. Say 'size not confirmed' if it does not"),
                    public_contact: str("Published business contact, or empty"),
                    why: str("Why they fit, one sentence"),
                    approach: str("Suggested first step, one sentence"),
                    proposal: str("The message to send, at most 120 words"),
                  },
                  ["name", "platform", "profile_url", "source_url", "audience", "public_contact", "why", "approach", "proposal"]
                ),
              },
            },
            ["partners"]
          ),
        },
      ],
      maxTokens: 6000,
      maxSearches: 6,
    });
    replies.push(message);
    if (message.content.some((b) => b.type === "tool_use" && b.name === "save_partners")) {
      answer = toolInput<{ partners: any[] }>(message, "save_partners");
    } else {
      messages.push({ role: "assistant", content: message.content as Anthropic.ContentBlockParam[] });
      if (message.stop_reason !== "pause_turn") messages.push({ role: "user", content: "Now call save_partners with what you found." });
    }
  }
  if (!answer) throw new MarketingStop("The search did not finish. Try again with a narrower request.");
  const real = searchedUrls(replies);
  const seen = new Set(known.map((k) => normal(k.profile_url)));
  const rows = (Array.isArray(answer.partners) ? answer.partners : [])
    .slice(0, count)
    .filter((p) => {
      const url = String(p.profile_url ?? "");
      // Drop anything the search did not actually return.
      if (!/^https?:\/\//i.test(url) || !/^https?:\/\//i.test(String(p.source_url)) || !real.has(normal(String(p.source_url))) || seen.has(normal(url))) return false;
      seen.add(normal(url));
      return Boolean(p.name);
    })
    .map((p) => ({
      code: newCode(),
      name: clip(p.name, 120),
      platform: clip(p.platform, 40),
      profile_url: clip(p.profile_url, 400),
      source_url: clip(p.source_url, 600),
      audience: clip(p.audience, 300),
      country: req.country,
      public_contact: clip(p.public_contact, 200) || null,
      why: clip(p.why, 400),
      approach: clip(p.approach, 400),
      proposal: String(p.proposal ?? "").trim().slice(0, 1500),
    }));
  if (rows.length) check(await db().from("marketing_partners").insert(rows).select("id"));
  await log(req.by ?? "admin", "researched", "partners", null, { saved: rows.length, country: req.country });
  return { saved: rows.length, dropped: Math.max(0, (answer.partners?.length ?? 0) - rows.length) };
}

