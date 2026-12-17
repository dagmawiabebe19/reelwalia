export const AUTO_CAPTION_LANGUAGES = ["en", "es", "am", "sw"] as const;
export type AutoCaptionLanguage = (typeof AUTO_CAPTION_LANGUAGES)[number];

export const AUTO_CAPTION_LABELS: Record<AutoCaptionLanguage, string> = {
  en: "English",
  es: "Español",
  am: "አማርኛ",
  sw: "Kiswahili",
};

export type CaptionJobStatus =
  | "queued"
  | "transcribing"
  | "translating"
  | "ready"
  | "needs_review"
  | "failed";

export type CaptionTrackStatus =
  | "pending"
  | "processing"
  | "published"
  | "needs_review"
  | "failed";

export interface CaptionCue {
  id: string;
  start: number;
  end: number;
  text: string;
  speaker?: string | null;
  speakerName?: string | null;
  listener?: string | null;
  addressConfidence?: number | null;
}

export interface CaptionWord {
  text: string;
  start: number;
  end: number;
  type: string;
  speaker_id?: string | null;
  confidence?: number | null;
}

export type CastGender = "woman" | "man" | "unknown";

export interface CaptionCharacter {
  name: string;
  gender: CastGender;
}

export type CastFactKind = "gender" | "relationship" | "identity";

export interface CastFact {
  kind: CastFactKind;
  text: string;
  revealedInEpisode: number;
}

export interface CastNote {
  name: string;
  gender: CastGender;
  relationships: string;
  source: "auto" | "confirmed";
  revealedInEpisode?: number;
  facts?: CastFact[];
}

export interface CaptionTranscript {
  text: string;
  language_code: string;
  language_probability: number;
  words: CaptionWord[];
  source_cues?: CaptionCue[];
  no_dialogue?: boolean;
  extract_request_id?: string | null;
  media_url?: string | null;
  used_audio_extract?: boolean;
  scribe_completed?: boolean;
  isolation_attempted?: boolean;
  cue_address?: Record<
    string,
    {
      speaker: string;
      listener: string;
      confidence: number;
      speakerGender: CastGender;
      listenerGender: CastGender;
    }
  >;
}

export interface GlossaryTerm {
  term: string;
  spellings?: Partial<Record<AutoCaptionLanguage, string>>;
  revealedInEpisode?: number;
  source?: "auto" | "confirmed";
}

export interface CaptionGlossary {
  terms: GlossaryTerm[];
  cast?: CastNote[];
}

export interface CaptionJobRow {
  id: string;
  episode_id: string;
  video_version: string;
  status: CaptionJobStatus;
  source_language: string | null;
  fal_request_id: string | null;
  transcript: CaptionTranscript | null;
  attempts: number;
  error: string | null;
  created_at: string;
  updated_at: string;
}

export interface CaptionTrackRow {
  id: string;
  episode_id: string;
  video_version: string;
  language: AutoCaptionLanguage;
  status: CaptionTrackStatus;
  cues: CaptionCue[];
  is_source: boolean;
  manually_edited: boolean;
  issues: string[];
  attempts: number;
  created_at: string;
  updated_at: string;
}

export function isAutoCaptionLanguage(value: string): value is AutoCaptionLanguage {
  return (AUTO_CAPTION_LANGUAGES as readonly string[]).includes(value);
}
