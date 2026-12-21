import fs from "node:fs";
import { describe, expect, it, vi } from "vitest";

const live =
  process.env.LIVE_AI === "1" &&
  (process.env.LIVE_CAPTION_PROOF === "1" ||
    (!process.env.LIVE_CAPTION_FILL && !process.env.LIVE_CAPTION_FORMALITY));

function loadEnv() {
  const env = Object.fromEntries(
    fs
      .readFileSync(".env.local", "utf8")
      .split("\n")
      .filter((line) => line && !line.startsWith("#") && line.includes("="))
      .map((line) => {
        const index = line.indexOf("=");
        return [line.slice(0, index), line.slice(index + 1).replace(/^"|"$/g, "")];
      })
  );
  for (const [key, value] of Object.entries(env)) {
    if (!process.env[key]) process.env[key] = value;
  }
}

const updates: Array<Record<string, unknown>> = [];
let jobRow: Record<string, unknown> | null = null;

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      const q: Record<string, unknown> = {};
      const chain = () => q;
      q.select = chain;
      q.eq = chain;
      q.in = chain;
      q.order = chain;
      q.limit = chain;
      q.maybeSingle = async () => {
        if (table === "caption_jobs") return { data: jobRow, error: null };
        if (table === "episodes") {
          return {
            data: {
              id: "cadc8758-5045-4cd3-ba2a-c233d0fd12e6",
              series_id: "1184f68b-92f6-44e5-b27f-a49cbf535f68",
              bunny_video_id: "e85091a3-52b5-4ba7-a646-1d0a99baa72b",
            },
            error: null,
          };
        }
        return { data: null, error: null };
      };
      q.update = (payload: Record<string, unknown>) => {
        updates.push({ table, ...payload });
        if (table === "caption_jobs" && jobRow) jobRow = { ...jobRow, ...payload };
        return q;
      };
      q.upsert = async (payload: Record<string, unknown>) => {
        updates.push({ table, ...payload });
        return { error: null };
      };
      return q;
    },
  }),
}));

async function poll(requestId: string) {
  for (let i = 0; i < 80; i++) {
    const res = await fetch(`https://rest.alpha.fal.ai/requests/${requestId}`, {
      headers: { Authorization: `Key ${process.env.FAL_KEY}` },
    });
    const body = (await res.json().catch(() => ({}))) as {
      ended_at?: string;
      status_code?: number;
      json_output?: Record<string, unknown>;
    };
    if (body.ended_at || body.status_code) return body;
    await new Promise((resolve) => setTimeout(resolve, 2500));
  }
  throw new Error("fal poll timed out");
}

async function submit(model: string, payload: Record<string, unknown>) {
  const res = await fetch(`https://queue.fal.run/${model}`, {
    method: "POST",
    headers: {
      Authorization: `Key ${process.env.FAL_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });
  const body = (await res.json()) as { request_id?: string };
  if (!body.request_id) throw new Error(`fal submit failed for ${model}`);
  return poll(body.request_id);
}

describe.skipIf(!live)("live caption pipeline proof", () => {
  it("runs Bunny, fal, webhook handler, cues, translation, and VTT", { timeout: 300000 }, async () => {
    console.info(
      "[LIVE_AI=1] Estimated live API cost for captions-live-proof: ~$0.06 USD (fal Scribe/isolation ~$0.025 + Anthropic Sonnet/Haiku ~$0.035)"
    );
    loadEnv();
    if (!process.env.ANTHROPIC_API_KEY) throw new Error("ANTHROPIC_API_KEY is missing from .env.local");

    const { stageCaptionMediaForFal } = await import("@/lib/captions/auto/media");
    const { looksLikeUnsupportedMedia } = await import("@/lib/captions/auto/fal");
    const { handleFalCaptionResult } = await import("@/lib/captions/auto/pipeline");
    const { parseScribeTranscript } = await import("@/lib/captions/auto/transcript");
    const { buildSourceCues, wrapCueText } = await import("@/lib/captions/auto/cues");
    const { translateCaptionCues } = await import("@/lib/captions/auto/translate");
    const { parseTranslationPayload, validateCaptionTrack } = await import("@/lib/captions/auto/quality");
    const { cuesToVtt } = await import("@/lib/captions/auto/vtt");
    const { mapFalLanguage } = await import("@/lib/captions/auto/language");

    const mediaUrl = await stageCaptionMediaForFal("e85091a3-52b5-4ba7-a646-1d0a99baa72b");
    let scribe = await submit("fal-ai/elevenlabs/speech-to-text/scribe-v2", {
      audio_url: mediaUrl,
      tag_audio_events: false,
      diarize: true,
      keyterms: ["ADRIAN COLE"],
    });
    let usedIsolation = false;
    if (scribe.status_code !== 200) {
      const message = JSON.stringify(scribe.json_output ?? {});
      if (!looksLikeUnsupportedMedia(message)) {
        throw new Error(`Direct transcription failed: ${message.slice(0, 200)}`);
      }
      const isolated = await submit("fal-ai/elevenlabs/audio-isolation", { video_url: mediaUrl });
      const audioUrl = (isolated.json_output as { audio?: { url?: string } } | undefined)?.audio?.url;
      if (!audioUrl) throw new Error("Audio isolation returned no file");
      usedIsolation = true;
      scribe = await submit("fal-ai/elevenlabs/speech-to-text/scribe-v2", {
        audio_url: audioUrl,
        tag_audio_events: false,
        diarize: true,
        keyterms: ["ADRIAN COLE"],
      });
    }
    if (scribe.status_code !== 200 || !scribe.json_output) {
      throw new Error("Scribe transcription failed");
    }

    const webhook = {
      request_id: "live-req",
      gateway_request_id: "live-req",
      status: "OK",
      payload: scribe.json_output,
    };
    jobRow = {
      id: "job-live",
      episode_id: "cadc8758-5045-4cd3-ba2a-c233d0fd12e6",
      video_version: "e85091a3-52b5-4ba7-a646-1d0a99baa72b",
      status: "transcribing",
      fal_request_id: "live-req",
      transcript: {
        text: "",
        language_code: "",
        language_probability: 0,
        words: [],
        media_url: "staged",
        used_audio_extract: usedIsolation,
        isolation_attempted: usedIsolation,
        scribe_completed: false,
      },
      attempts: 1,
      error: null,
    };

    const handled = await handleFalCaptionResult({
      requestId: webhook.request_id,
      status: webhook.status,
      payload: webhook.payload,
    });
    expect(handled).toBe("processed");

    const parsed = parseScribeTranscript(webhook.payload);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const sourceCues = buildSourceCues(parsed.transcript.words);
    expect(sourceCues.length).toBeGreaterThan(4);

    const sourceLanguage = mapFalLanguage(parsed.transcript.language_code);
    const printed: Record<string, Array<{ start: number; end: number; text: string }>> = {
      en: sourceCues.slice(0, 5).map((cue) => ({ start: cue.start, end: cue.end, text: cue.text })),
    };

    for (const language of ["es", "am", "sw"] as const) {
      const raw = await translateCaptionCues({
        target: language,
        sourceLanguage: sourceLanguage ?? "en",
        sourceCues,
        transcriptText: parsed.transcript.text,
        synopsis: "A drama",
        glossary: { terms: [] },
        characterNames: ["ADRIAN COLE"],
      });
      const translated = parseTranslationPayload(raw, sourceCues);
      const cues = translated.cues.map((cue) => ({ ...cue, text: wrapCueText(cue.text) }));
      const issues = [
        ...translated.issues,
        ...validateCaptionTrack({
          language,
          sourceLanguage,
          sourceCues,
          cues,
          glossary: { terms: [] },
        }),
      ];
      expect(cuesToVtt(cues).startsWith("WEBVTT")).toBe(true);
      printed[language] = cues.slice(0, 5).map((cue) => ({ start: cue.start, end: cue.end, text: cue.text }));
      expect(issues).toEqual([]);
    }

    expect(cuesToVtt(sourceCues).startsWith("WEBVTT")).toBe(true);
    console.log(
      JSON.stringify(
        {
          usedIsolation,
          language: parsed.transcript.language_code,
          first5: printed,
        },
        null,
        2
      )
    );
  });
});
