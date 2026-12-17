import { generateKeyPairSync, sign } from "node:crypto";
import { describe, expect, it } from "vitest";
import { buildSourceCues, wrapCueText } from "@/lib/captions/auto/cues";
import { mapFalLanguage, translationTargets } from "@/lib/captions/auto/language";
import { resolveCaptionChoice } from "@/lib/captions/player-choice";
import { parseTranslationPayload, validateCaptionTrack } from "@/lib/captions/auto/quality";
import { isMissingCaptionSchema } from "@/lib/captions/auto/schema";
import { cuesToVtt, escapeCueText } from "@/lib/captions/auto/vtt";
import {
  falWebhookMessage,
  verifyFalWebhookSignature,
} from "@/lib/captions/auto/webhook-verify";
import type { CaptionCue, CaptionWord } from "@/lib/captions/auto/types";

function word(
  text: string,
  start: number,
  end: number,
  speaker = "speaker_0"
): CaptionWord {
  return { text, start, end, type: "word", speaker_id: speaker };
}

describe("caption cue builder", () => {
  it("breaks on speaker changes and keeps cues within limits", () => {
    const cues = buildSourceCues([
      word("Hello", 0, 0.4),
      word("there.", 0.45, 0.9),
      word("Who", 1.2, 1.5, "speaker_1"),
      word("are", 1.55, 1.8, "speaker_1"),
      word("you", 1.85, 2.1, "speaker_1"),
      word("doing", 2.15, 2.4, "speaker_1"),
      word("here", 2.45, 2.7, "speaker_1"),
      word("tonight?", 2.75, 3.2, "speaker_1"),
    ]);
    expect(cues.length).toBeGreaterThanOrEqual(2);
    expect(cues[0].speaker).toBe("speaker_0");
    expect(cues[1].speaker).toBe("speaker_1");
    for (let i = 0; i < cues.length; i++) {
      expect(cues[i].end).toBeGreaterThan(cues[i].start);
      expect(cues[i].end - cues[i].start).toBeLessThanOrEqual(6.05);
      if (i > 0) expect(cues[i].start).toBeGreaterThanOrEqual(cues[i - 1].end - 0.001);
      expect(cues[i].text.split("\n").length).toBeLessThanOrEqual(2);
    }
  });

  it("merges a cue that would otherwise be shorter than one second", () => {
    const cues = buildSourceCues([
      word("I'm", 39.98, 40.2),
      word("running", 40.22, 40.5),
      word("late.", 40.52, 40.73),
      word("Me", 40.74, 40.95),
      word("too.", 41.0, 41.74),
    ]);
    expect(cues.length).toBe(1);
    expect(cues[0].end - cues[0].start).toBeGreaterThanOrEqual(1);
    expect(cues[0].text).toContain("late.");
    expect(cues[0].text).toContain("too.");
  });

  it("wraps vertical lines near 32 characters", () => {
    const wrapped = wrapCueText("This is a long line of spoken drama dialogue");
    expect(wrapped.split("\n").every((line) => line.length <= 32)).toBe(true);
  });
});

describe("caption quality and model output", () => {
  const source: CaptionCue[] = [
    { id: "c1", start: 0, end: 1.5, text: "Abebe, wait." },
    { id: "c2", start: 1.6, end: 3.2, text: "I love you." },
  ];

  it("rejects malformed model output and timestamp changes", () => {
    const parsed = parseTranslationPayload({ cues: { c1: "Abebe, espera." } }, source);
    expect(parsed.issues.some((issue) => issue.includes("c2"))).toBe(true);

    const issues = validateCaptionTrack({
      language: "es",
      sourceLanguage: "en",
      sourceCues: source,
      cues: [
        { id: "c1", start: 0, end: 1.5, text: "Abebe, espera." },
        { id: "c2", start: 9, end: 10, text: "Te quiero." },
      ],
      glossary: { terms: [{ term: "Abebe" }] },
    });
    expect(issues.some((issue) => issue.includes("timestamps"))).toBe(true);
  });

  it("requires Ethiopic script for Amharic and glossary names", () => {
    const issues = validateCaptionTrack({
      language: "am",
      sourceLanguage: "en",
      sourceCues: source,
      cues: [
        { id: "c1", start: 0, end: 1.5, text: "Wait please." },
        { id: "c2", start: 1.6, end: 3.2, text: "I love you." },
      ],
      glossary: { terms: [{ term: "Abebe", spellings: { am: "አበበ" } }] },
    });
    expect(issues.some((issue) => issue.includes("Ethiopic"))).toBe(true);
    expect(issues.some((issue) => issue.includes("አበበ"))).toBe(true);
  });

  it("accepts a passing Spanish track", () => {
    const issues = validateCaptionTrack({
      language: "es",
      sourceLanguage: "en",
      sourceCues: source,
      cues: [
        { id: "c1", start: 0, end: 1.5, text: "Abebe, espera." },
        { id: "c2", start: 1.6, end: 3.2, text: "Te quiero." },
      ],
      glossary: { terms: [{ term: "Abebe" }] },
    });
    expect(issues).toEqual([]);
  });
});

describe("fal webhook verification", () => {
  it("accepts a valid signature and rejects forged or stale requests", async () => {
    const { publicKey, privateKey } = generateKeyPairSync("ed25519");
    const rawPub = publicKey.export({ type: "spki", format: "der" }).subarray(-32);
    const x = Buffer.from(rawPub).toString("base64url");
    const rawBody = Buffer.from(JSON.stringify({ request_id: "req-1", status: "OK" }));
    const timestamp = String(Math.floor(Date.now() / 1000));
    const message = falWebhookMessage({
      requestId: "req-1",
      userId: "user-1",
      timestamp,
      rawBody,
    });
    const signatureHex = sign(null, message, privateKey).toString("hex");

    await expect(
      verifyFalWebhookSignature({
        requestId: "req-1",
        userId: "user-1",
        timestamp,
        signatureHex,
        rawBody,
        keys: [{ x }],
      })
    ).resolves.toBe(true);

    await expect(
      verifyFalWebhookSignature({
        requestId: "req-1",
        userId: "user-1",
        timestamp,
        signatureHex: "00".repeat(64),
        rawBody,
        keys: [{ x }],
      })
    ).resolves.toBe(false);

    await expect(
      verifyFalWebhookSignature({
        requestId: "req-1",
        userId: "user-1",
        timestamp: String(Math.floor(Date.now() / 1000) - 1000),
        signatureHex,
        rawBody,
        keys: [{ x }],
      })
    ).resolves.toBe(false);
  });
});

describe("player caption defaults", () => {
  it("prefers the saved choice, then browser language, then English", () => {
    expect(
      resolveCaptionChoice({
        available: ["en", "es", "am", "sw"],
        saved: "sw",
        browserLanguages: ["es-MX"],
        burnedIn: false,
      })
    ).toBe("sw");
    expect(
      resolveCaptionChoice({
        available: ["en", "es"],
        saved: null,
        browserLanguages: ["es-MX"],
        burnedIn: false,
      })
    ).toBe("es");
    expect(
      resolveCaptionChoice({
        available: ["en", "am"],
        saved: null,
        browserLanguages: ["fr"],
        burnedIn: false,
      })
    ).toBe("en");
    expect(
      resolveCaptionChoice({
        available: ["en"],
        saved: "off",
        browserLanguages: ["en"],
        burnedIn: false,
      })
    ).toBeNull();
    expect(
      resolveCaptionChoice({
        available: ["en"],
        saved: null,
        browserLanguages: ["en"],
        burnedIn: true,
      })
    ).toBeNull();
  });
});

describe("caption delivery helpers", () => {
  it("escapes cue text in WebVTT", () => {
    expect(escapeCueText("A <b> & --> B")).toContain("&lt;b&gt;");
    expect(cuesToVtt([{ id: "c1", start: 0, end: 1.2, text: "Hi <you>" }])).toContain(
      "Hi &lt;you&gt;"
    );
  });

  it("maps fal languages and translates every target when the source is outside the four", () => {
    expect(mapFalLanguage("amh")).toBe("am");
    expect(translationTargets(null)).toEqual(["en", "es", "am", "sw"]);
    expect(translationTargets("en")).toEqual(["es", "am", "sw"]);
  });

  it("treats a missing caption schema as unavailable", () => {
    expect(isMissingCaptionSchema({ message: 'relation "caption_jobs" does not exist', code: "42P01" })).toBe(
      true
    );
  });
});
