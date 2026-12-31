import { NextRequest, NextResponse } from "next/server";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { applyPaywallAbCookie } from "@/lib/paywall-ab-middleware";
import { PAYWALL_AB_COOKIE, parsePaywallAbCookie } from "@/lib/paywall-ab";
import { parseTrafficSourceCookie, TRAFFIC_SOURCE_COOKIE } from "@/lib/traffic-source";
import { applyTrafficSourceCookie } from "@/lib/traffic-source-middleware";
import { CODE_PATTERN, judgeResults, maxEpisodeFor, newCode, nextSlot, resolveLanguage, revealsSecret } from "@/lib/marketing/config";
import { resolveCuts } from "@/lib/marketing/cuts";
import { assSafe, buildRenderPlan, wrapText } from "@/lib/marketing/render-plan";
import { buildRenderScript, shellQuote } from "@/lib/marketing/render-script";

const state = vi.hoisted(() => ({
  settings: {} as Record<string, unknown>,
  spent: [] as { cost_usd: number }[],
  inserts: [] as { table: string; row: unknown }[],
  runError: null as { code: string; message: string } | null,
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      const answer = () =>
        table === "marketing_settings"
          ? { data: state.settings, error: null }
          : { data: table === "marketing_ai_usage" ? state.spent : [], error: null };
      const chain: Record<string, unknown> = {
        insert: (row: unknown) => {
          state.inserts.push({ table, row });
          return Promise.resolve({ data: null, error: table === "marketing_runs" ? state.runError : null });
        },
        then: (ok: (v: unknown) => unknown) => Promise.resolve(answer()).then(ok),
      };
      for (const m of ["select", "eq", "gte", "single", "order", "limit"]) chain[m] = () => chain;
      return chain;
    },
  }),
}));

const { askClaude, setMarketingClientForTests } = await import("@/lib/marketing/ai");
const { searchedUrls } = await import("@/lib/marketing/generate");
const { runRoutine } = await import("@/lib/marketing/routines");

const cues = [
  { id: "c1", start: 1, end: 3 },
  { id: "c2", start: 3.5, end: 6 },
  { id: "c3", start: 6.2, end: 9 },
  { id: "c4", start: 9.5, end: 13 },
  { id: "c5", start: 30, end: 33 },
];
const episodes = [{ episodeId: "e1", number: 1, duration: 40, cues }];

describe("cuts", () => {
  it("turns line ids into times that do not touch the neighbouring lines", () => {
    expect(resolveCuts([{ episode: 1, from_line: "c2", to_line: "c4" }], episodes, "ad")).toEqual([{ episodeId: "e1", start: 3.3, end: 13.45 }]);
  });
  it("drops whole lines that do not fit instead of cutting one in half", () => {
    const [cut] = resolveCuts([{ episode: 1, from_line: "c1", to_line: "c5" }], episodes, "ad");
    expect(cut.end).toBe(13.45);
  });
  const spoken = (last: number) => [
    { episodeId: "e1", number: 1, duration: last, cues: [
      { id: "c1", start: 48.68, end: 50.08, text: "I came here to hate him." },
      { id: "c2", start: 50.74, end: 53.14, text: "One night, and he almost made me forget why." },
      { id: "c3", start: 53.86, end: 56.68, text: "But now I know the truth, and I'll share his bed," },
      { id: "c4", start: 57.08, end: 59.44, text: "wear his crown, and smile in his hall," },
      { id: "c5", start: 60, end: last, text: "right up until the day I watch this whole house burn." },
    ] },
  ];
  it("runs slightly over rather than stopping in the middle of a sentence", () => {
    const [cut] = resolveCuts([{ episode: 1, from_line: "c1", to_line: "c5" }], spoken(63.22), "ad");
    expect(cut).toMatchObject({ start: 48.48, end: 63.22 });
  });
  it("goes back to the last finished sentence when the ending is too long", () => {
    const [cut] = resolveCuts([{ episode: 1, from_line: "c1", to_line: "c5" }], spoken(75), "dialogue");
    expect(cut.end).toBeLessThan(53.86);
  });
  it("refuses episodes and lines it was not given", () => {
    expect(() => resolveCuts([{ episode: 5, from_line: "c1", to_line: "c2" }], episodes, "ad")).toThrow(/not available/);
    expect(() => resolveCuts([{ episode: 1, from_line: "c3", to_line: "c1" }], episodes, "ad")).toThrow(/do not exist/);
  });
  it("refuses a scene that is far too short", () => {
    expect(() => resolveCuts([{ episode: 1, from_line: "c1", to_line: "c1" }], episodes, "trailer60")).toThrow(/only add up/);
  });
});

describe("spoilers", () => {
  it("never lets Wedded To The Enemy ads go past episode 4 or name the secret", () => {
    expect(maxEpisodeFor("wedded-to-the-enemy", 10)).toBe(4);
    expect(maxEpisodeFor("room-nine", 6)).toBe(6);
    expect(revealsSecret("wedded-to-the-enemy", null, "What does MORWENNA know?")).toBe(true);
    expect(revealsSecret("room-nine", "Morwenna")).toBe(false);
  });
});

describe("video text", () => {
  const plan = (hook: string, cueText = "Hello there") =>
    buildRenderPlan({
      segments: [{ sourceIndex: 0, start: 10, end: 20, landscape: false }],
      cuesPerSegment: [[{ start: 11, end: 13, text: cueText }, { start: 25, end: 27, text: "outside" }]],
      hook, title: "Show", cta: "Watch", language: "en",
    });
  it("moves subtitles to ad time and leaves out lines from outside the cut", () => {
    const { ass, durationSeconds } = plan("Hook");
    expect(ass).toContain("Dialogue: 0,0:00:01.00,0:00:03.15,Sub,,0,0,0,,Hello there");
    expect(ass).not.toContain("outside");
    expect(durationSeconds).toBe(12.6);
  });
  it("never shows two captions at once when lines touch", () => {
    const { ass } = buildRenderPlan({
      segments: [{ sourceIndex: 0, start: 0, end: 10, landscape: false }],
      cuesPerSegment: [[{ start: 1, end: 3, text: "One" }, { start: 3.04, end: 5, text: "Two" }]],
      hook: "", title: "Show", cta: "Watch", language: "en",
    });
    expect(ass).toContain("0:00:01.00,0:00:03.04,Sub,,0,0,0,,One");
  });
  it("strips styling commands from text", () => {
    expect(assSafe("a{\\b1}b\\Nc")).toBe("ab1bNc");
    expect(plan("{\\p1}Hi").ass).not.toContain("{\\p1}");
  });
  it("keeps every word and stays inside the width", () => {
    const text = "She was forced to marry her worst enemy";
    const lines = wrapText(text, 19);
    expect(lines.join(" ")).toBe(text);
    expect(Math.max(...lines.map((l) => l.length))).toBeLessThanOrEqual(19);
  });
  it("quotes everything that reaches the shell", () => {
    expect(shellQuote("it's $(x)")).toBe(`'it'\\''s $(x)'`);
    const script = buildRenderScript({ sources: ["https://a/b?c='$(id)"], referer: "r", assetBase: "https://x", ffmpegArgs: ["-i", "a b"], uploadUrl: "https://u", callbackUrl: "https://c", callbackToken: "t" });
    expect(script).toContain(`'https://a/b?c='\\''$(id)'`);
    expect(script).toContain("'-i' 'a b'");
  });
});

describe("links, calendar and results", () => {
  it("makes codes the database accepts", () => {
    for (let i = 0; i < 50; i++) expect(newCode()).toMatch(CODE_PATTERN);
  });
  it("uses the next free evening in the market's own time", () => {
    const now = new Date("2026-12-31T12:00:00Z");
    expect(nextSlot("ET", [], now)).toBe("2026-12-31T15:00:00.000Z");
    expect(nextSlot("ET", ["2026-12-31T15:00:00+00:00"], now)).toBe("2027-01-01T15:00:00.000Z");
  });
  it("only uses languages that market reads", () => {
    expect(resolveLanguage("MX", "am")).toBe("es");
    expect(resolveLanguage("KE", "sw")).toBe("sw");
  });
  it("does not name a winner on thin data", () => {
    expect(judgeResults([{ code: "a", visitors: 300, payers: 3 }, { code: "b", visitors: 300, payers: 0 }]).winner).toBeNull();
    expect(judgeResults([{ code: "a", visitors: 1000, payers: 6 }, { code: "b", visitors: 1000, payers: 5 }]).winner).toBeNull();
    expect(judgeResults([{ code: "a", visitors: 1000, payers: 30 }, { code: "b", visitors: 1000, payers: 5 }]).winner).toBe("a");
  });
});

describe("one visitor, one ID", () => {
  const ids = (response: NextResponse) => ({
    traffic: parseTrafficSourceCookie(response.cookies.get(TRAFFIC_SOURCE_COOKIE)?.value),
    paywall: parsePaywallAbCookie(response.cookies.get(PAYWALL_AB_COOKIE)?.value),
  });
  const url = "https://reelwalia.com/watch/x?utm_source=reelwalia_ad&utm_campaign=rw_abcd2345";
  it("gives both cookies the same ID, whichever is written first", () => {
    const a = new NextRequest(url);
    const first = ids(applyTrafficSourceCookie(a, applyPaywallAbCookie(a, NextResponse.next(), null), null));
    const b = new NextRequest(url);
    const second = ids(applyPaywallAbCookie(b, applyTrafficSourceCookie(b, NextResponse.next(), null), null));
    for (const r of [first, second]) {
      expect(r.traffic?.visitorId).toBeTruthy();
      expect(r.traffic?.visitorId).toBe(r.paywall?.visitorId);
      expect(r.traffic?.utmCampaign).toBe("rw_abcd2345");
    }
  });
  it("does not record the short link itself as the first page", () => {
    const request = new NextRequest("https://reelwalia.com/go/rw_abcd2345");
    expect(ids(applyTrafficSourceCookie(request, NextResponse.next(), null)).traffic).toBeNull();
  });
});

describe("AI spending", () => {
  const create = vi.fn();
  const ask = () => askClaude({ step: "ads", system: "s", messages: [{ role: "user", content: "hi" }], maxTokens: 1000 });
  beforeEach(() => {
    state.settings = { ai_enabled: true, automations_enabled: false, daily_ai_usd: 2, monthly_ad_limit_usd: 0, countries: ["ET"], series_ids: [], max_episode: 4 };
    state.spent = [];
    state.inserts = [];
    state.runError = null;
    create.mockReset().mockResolvedValue({ content: [], stop_reason: "end_turn", usage: { input_tokens: 1000, output_tokens: 100 } });
    setMarketingClientForTests({ messages: { create } });
  });
  afterEach(() => setMarketingClientForTests(null));

  it("records what each call cost", async () => {
    await ask();
    const row = state.inserts.find((i) => i.table === "marketing_ai_usage")!.row as { cost_usd: number };
    expect(row.cost_usd).toBeGreaterThan(0);
  });
  it("stops before a call that could pass the daily limit", async () => {
    state.spent = [{ cost_usd: 1.999 }];
    await expect(ask()).rejects.toThrow(/today's AI limit/);
    expect(create).not.toHaveBeenCalled();
  });
  it("does nothing while paused", async () => {
    state.settings.ai_enabled = false;
    await expect(ask()).rejects.toThrow(/paused/);
    expect(create).not.toHaveBeenCalled();
  });
  it("keeps routines off until they are switched on, and runs once a day", async () => {
    expect((await runRoutine("morning")).status).toBe("off");
    state.settings.automations_enabled = true;
    state.runError = { code: "23505", message: "duplicate" };
    expect((await runRoutine("morning")).status).toBe("already ran");
    expect(create).not.toHaveBeenCalled();
  });
});

describe("partner sources", () => {
  it("only trusts pages the search really returned", () => {
    const urls = searchedUrls([
      { content: [{ type: "web_search_tool_result", tool_use_id: "x", content: [{ type: "web_search_result", url: "https://www.example.com/a/?q=1", title: "", encrypted_content: "" }] }] },
    ] as never);
    expect([...urls]).toEqual(["example.com/a"]);
  });
});
