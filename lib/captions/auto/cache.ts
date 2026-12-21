import crypto from "node:crypto";
import type {
  AutoCaptionLanguage,
  CaptionCue,
  CaptionGlossary,
  CastGender,
  CastNote,
} from "@/lib/captions/auto/types";

export function sha256Hex(payload: unknown): string {
  const serialized = typeof payload === "string" ? payload : JSON.stringify(payload);
  return crypto.createHash("sha256").update(serialized).digest("hex");
}

function normalizedCuesForHash(cues: CaptionCue[]) {
  return cues.map((cue) => ({
    id: cue.id,
    start: Math.round(cue.start * 100) / 100,
    end: Math.round(cue.end * 100) / 100,
    speaker: cue.speaker ?? null,
    text: cue.text.trim(),
  }));
}

export function computeTranscriptHash(sourceCues: CaptionCue[]): string {
  return sha256Hex({ v: 1, cues: normalizedCuesForHash(sourceCues) });
}

export function computeSourceReviewCacheKey(sourceCues: CaptionCue[]): string {
  return sha256Hex({ v: 1, step: "source_review", cues: normalizedCuesForHash(sourceCues) });
}

export function computeCueAddressCacheKey(params: {
  sourceCues: CaptionCue[];
  synopsis: string;
  cast: CastNote[];
}): string {
  return sha256Hex({
    v: 1,
    step: "cue_address",
    cues: normalizedCuesForHash(params.sourceCues),
    synopsis: params.synopsis.trim(),
    cast: params.cast.map((note) => ({
      name: note.name.trim(),
      gender: note.gender,
      relationships: note.relationships.trim(),
      revealedInEpisode: note.revealedInEpisode ?? null,
      facts: note.facts ?? [],
    })),
  });
}

export function computeTranslationCacheKey(params: {
  target: AutoCaptionLanguage;
  sourceCues: CaptionCue[];
  glossary: CaptionGlossary;
  cast: CastNote[];
  address: Record<
    string,
    {
      speaker: string;
      listener: string;
      confidence: number;
      speakerGender: CastGender;
      listenerGender: CastGender;
    }
  >;
}): string {
  return sha256Hex({
    v: 1,
    step: "translation_and_review",
    target: params.target,
    cues: normalizedCuesForHash(params.sourceCues),
    terms: (params.glossary.terms ?? []).map((term) => ({
      term: term.term.trim(),
      spellings: term.spellings ?? {},
      revealedInEpisode: term.revealedInEpisode ?? null,
    })),
    cast: params.cast.map((note) => ({
      name: note.name.trim(),
      gender: note.gender,
      relationships: note.relationships.trim(),
      revealedInEpisode: note.revealedInEpisode ?? null,
      facts: note.facts ?? [],
    })),
    address: params.address,
  });
}

export function computeSeriesCastTranscriptHash(
  transcripts: Array<{ episodeNumber: number; text: string }>
): string {
  return sha256Hex({
    v: 1,
    episodes: [...transcripts]
      .sort((a, b) => a.episodeNumber - b.episodeNumber)
      .map((item) => ({
        episodeNumber: item.episodeNumber,
        text: item.text.trim(),
      })),
  });
}
