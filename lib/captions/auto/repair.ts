import { computeAnthropicUsageCostUsd } from "@/lib/captions/auto/ai-budget";
import { rekeyTranslatedCuesByTiming } from "@/lib/captions/auto/batches";
import { baseCueId, enforceTwoLineCues } from "@/lib/captions/auto/cues";
import {
  blockingCaptionIssues,
  classifyCaptionIssue,
  isCaptionCheckMessage,
  negationIssues,
  validateCaptionTrack,
  warningCaptionIssues,
} from "@/lib/captions/auto/quality";
import type {
  AutoCaptionLanguage,
  CaptionCue,
  CaptionGlossary,
  CaptionTrackRow,
} from "@/lib/captions/auto/types";

/**
 * Decides what a retry must send to the model. Saved lines are matched to the current source
 * by timing; lines named by a blocking issue (or all lines, when a blocking issue names none)
 * are retranslated, and every other saved line is reused as-is.
 */
export function planTrackRetranslation(
  sourceCues: CaptionCue[],
  track: Pick<CaptionTrackRow, "cues" | "issues">
): { existing: Record<string, string>; retranslate: string[]; previousErrors: string[] } {
  const saved = rekeyTranslatedCuesByTiming(sourceCues, Array.isArray(track.cues) ? track.cues : []);
  const blocking = blockingCaptionIssues(Array.isArray(track.issues) ? track.issues.map(String) : []);
  const redo = new Set<string>();
  // No recorded failure (fresh track, rebuild, or changed source): translate everything.
  let redoAll = blocking.length === 0;
  for (const issue of blocking) {
    const classified = classifyCaptionIssue(issue);
    if (classified.kind === "missing_cues" || classified.kind === "empty_cues") continue;
    if (classified.kind === "service" || classified.kind === "model_output") continue;
    const ids = classified.cueIds.map(baseCueId);
    if (!ids.length) {
      redoAll = true;
      break;
    }
    ids.forEach((id) => redo.add(id));
  }
  const existing: Record<string, string> = {};
  if (!redoAll) {
    for (const [id, text] of Object.entries(saved)) {
      if (!redo.has(id)) existing[id] = text;
    }
  }
  const retranslate = sourceCues.map((cue) => cue.id).filter((id) => !existing[id]);
  const previousErrors = blocking.filter((issue) => {
    const kind = classifyCaptionIssue(issue).kind;
    return kind !== "missing_cues" && kind !== "empty_cues";
  });
  return { existing, retranslate, previousErrors };
}

export interface FailedTrackAssessment {
  /** Source cue count. */
  totalCues: number;
  /** Source cue IDs with no saved translated text (after matching by timing). */
  missingIds: string[];
  /** Translated cues that are present but empty. */
  emptyIds: string[];
  /** True when every saved cue ID (ignoring .N split suffixes) exists in the source with the same timing. */
  idsMatchSource: boolean;
  /** Source cue IDs that must be retranslated because a still-blocking issue names them. */
  redoIds: string[];
  /** Blocking issues that remain after re-checking the saved text with the current rules. */
  remainingBlocking: string[];
  /** Suggestions that would publish with the track. */
  suggestions: string[];
  /** Cue IDs that would be sent to the model on repair (missing ∪ redo). */
  sendIds: string[];
  /** Saved text re-keyed and re-split, ready to publish when nothing needs the model. */
  repairedCues: CaptionCue[];
}

/**
 * Re-checks a failed track against its current source with today's rules, without any AI call.
 * Stored AI-review notes are kept only when they are still blocking under the current rules.
 */
export function assessFailedTrack(params: {
  language: AutoCaptionLanguage;
  sourceLanguage: AutoCaptionLanguage | null;
  sourceCues: CaptionCue[];
  track: Pick<CaptionTrackRow, "cues" | "issues">;
  glossary: CaptionGlossary;
}): FailedTrackAssessment {
  const { sourceCues, track } = params;
  const savedCues = Array.isArray(track.cues) ? track.cues : [];
  const sourceById = new Map(sourceCues.map((cue) => [cue.id, cue]));
  const idsMatchSource = savedCues.every((cue) => {
    const source = sourceById.get(baseCueId(cue.id));
    if (!source) return false;
    return cue.id !== baseCueId(cue.id) || Math.abs(source.start - cue.start) <= 0.05;
  });
  const emptyIds = savedCues.filter((cue) => !String(cue.text ?? "").trim()).map((cue) => cue.id);
  const saved = rekeyTranslatedCuesByTiming(sourceCues, savedCues);
  const missingIds = sourceCues.filter((cue) => !saved[cue.id]?.trim()).map((cue) => cue.id);

  const unsplit = sourceCues
    .filter((cue) => saved[cue.id]?.trim())
    .map((cue) => ({ ...cue, text: saved[cue.id] }));
  const repairedCues = enforceTwoLineCues(unsplit);

  // Deterministic checks are re-run below on the re-keyed text; only AI review notes are carried over.
  const storedReviewNotes = (Array.isArray(track.issues) ? track.issues.map(String) : []).filter(
    (issue) => !isCaptionCheckMessage(issue)
  );
  const checks = missingIds.length
    ? []
    : [
        ...validateCaptionTrack({
          language: params.language,
          sourceLanguage: params.sourceLanguage,
          sourceCues,
          cues: repairedCues,
          glossary: params.glossary,
        }),
        ...negationIssues(params.language, sourceCues, repairedCues),
      ];
  const all = Array.from(new Set([...storedReviewNotes, ...checks]));
  const remainingBlocking = blockingCaptionIssues(all);
  const suggestions = warningCaptionIssues(all);

  const redo = new Set<string>();
  let redoAll = false;
  for (const issue of remainingBlocking) {
    const ids = classifyCaptionIssue(issue).cueIds.map(baseCueId).filter((id) => sourceById.has(id));
    if (!ids.length) redoAll = true;
    ids.forEach((id) => redo.add(id));
  }
  const redoIds = redoAll ? sourceCues.map((cue) => cue.id) : Array.from(redo);
  const sendIds = Array.from(new Set([...missingIds, ...redoIds]));
  return {
    totalCues: sourceCues.length,
    missingIds,
    emptyIds,
    idsMatchSource,
    redoIds,
    remainingBlocking,
    suggestions,
    sendIds,
    repairedCues,
  };
}

/**
 * Token model fitted to this project's logged translate calls (claude-sonnet-5): a 24-cue batch
 * used ~3,700 input / ~500 output tokens, and a 3-cue gap fill ~790 input / ~80 output.
 * The review pass (claude-haiku-4-5) used ~3,800–4,500 input / 80–550 output for 15–35 cues.
 */
export function estimateTrackRepairCostUsd(params: {
  sendCues: number;
  totalCues: number;
  translationModel: string;
  reviewModel: string;
}): { expectedUsd: number; worstUsd: number } {
  if (params.sendCues <= 0) return { expectedUsd: 0, worstUsd: 0 };
  const batches = Math.ceil(params.sendCues / 24);
  const translate = (cues: number, calls: number) =>
    computeAnthropicUsageCostUsd({
      model: params.translationModel,
      inputTokens: calls * 600 + cues * 130,
      outputTokens: calls * 20 + cues * 25,
    });
  const review = computeAnthropicUsageCostUsd({
    model: params.reviewModel,
    inputTokens: 2400 + params.totalCues * 60,
    outputTokens: 400,
  });
  const expectedUsd = translate(params.sendCues, batches) + review;
  // Worst case: every cue also needs the one targeted missing-cue retry (8-cue batches).
  const worstUsd = expectedUsd + translate(params.sendCues, Math.ceil(params.sendCues / 8));
  return {
    expectedUsd: Math.round(expectedUsd * 10000) / 10000,
    worstUsd: Math.round(worstUsd * 10000) / 10000,
  };
}

/**
 * Replaces the text of whole source cues inside a saved track, leaving every other cue untouched.
 * Each replaced cue keeps its source timing, is re-split to two lines under its own base ID,
 * and keeps the extra fields (speaker, address) of the part it replaces.
 */
export function replaceTrackCueText(params: {
  trackCues: CaptionCue[];
  sourceCues: CaptionCue[];
  replacements: Record<string, string>;
}): CaptionCue[] {
  const sourceById = new Map(params.sourceCues.map((cue) => [cue.id, cue]));
  const out: CaptionCue[] = [];
  const done = new Set<string>();
  for (const cue of params.trackCues) {
    const base = baseCueId(cue.id);
    const text = params.replacements[base];
    if (text === undefined) {
      out.push(cue);
      continue;
    }
    if (done.has(base)) continue;
    done.add(base);
    const source = sourceById.get(base);
    const whole: CaptionCue = {
      ...cue,
      id: base,
      start: source?.start ?? cue.start,
      end: source?.end ?? cue.end,
      text,
    };
    out.push(...enforceTwoLineCues([whole]));
  }
  return out;
}
