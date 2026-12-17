import { describe, expect, it } from "vitest";
import {
  hasCompletedScribeTranscript,
  isIsolationPayload,
  isUnverifiedNoDialogue,
  parseScribeTranscript,
} from "@/lib/captions/auto/transcript";

const scribePayload = {
  text: "Oh, sorry.",
  language_code: "eng",
  language_probability: 0.99,
  words: [
    { text: "Oh,", start: 37.42, end: 37.6, type: "word", speaker_id: "speaker_0" },
    { text: "sorry.", start: 37.7, end: 38.1, type: "word", speaker_id: "speaker_0" },
  ],
};

describe("fal transcript parsing", () => {
  it("reads the real webhook payload shape", () => {
    const webhook = {
      request_id: "req-1",
      status: "OK",
      payload: scribePayload,
    };
    const parsed = parseScribeTranscript(webhook.payload);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.transcript.text).toBe("Oh, sorry.");
      expect(parsed.transcript.words).toHaveLength(2);
      expect(parsed.transcript.language_code).toBe("eng");
    }
  });

  it("rejects malformed or isolation payloads instead of treating them as silence", () => {
    expect(parseScribeTranscript(null).ok).toBe(false);
    expect(parseScribeTranscript({}).ok).toBe(false);
    expect(parseScribeTranscript({ audio: { url: "https://fal.media/a.mp3" } }).ok).toBe(false);
    expect(isIsolationPayload({ audio: { url: "https://fal.media/a.mp3" }, timestamps: [] })).toBe(true);
  });

  it("accepts a valid silent transcript", () => {
    const parsed = parseScribeTranscript({
      text: "",
      language_code: "eng",
      language_probability: 0.4,
      words: [],
    });
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.transcript.words).toEqual([]);
  });

  it("does not treat a placeholder empty word list as a finished transcript", () => {
    expect(
      hasCompletedScribeTranscript({
        text: "",
        language_code: "",
        language_probability: 0,
        words: [],
      })
    ).toBe(false);
    expect(
      isUnverifiedNoDialogue({
        status: "ready",
        error: "No dialogue",
        transcript: {
          text: "",
          language_code: "",
          language_probability: 0,
          words: [],
          no_dialogue: true,
        },
      })
    ).toBe(true);
    expect(
      isUnverifiedNoDialogue({
        status: "ready",
        error: "No dialogue",
        transcript: {
          text: "",
          language_code: "eng",
          language_probability: 0.4,
          words: [],
          no_dialogue: true,
          scribe_completed: true,
          isolation_attempted: true,
        },
      })
    ).toBe(false);
  });
});
