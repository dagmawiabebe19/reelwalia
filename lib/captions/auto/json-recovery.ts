export class CaptionCutoffError extends Error {
  constructor(message = "Translation stopped at the output token limit") {
    super(message);
    this.name = "CaptionCutoffError";
  }
}

export class CaptionJsonParseError extends Error {
  constructor(message = "Model output was not JSON") {
    super(message);
    this.name = "CaptionJsonParseError";
  }
}

/**
 * Repairs unescaped control characters inside JSON string literals and
 * strips trailing commas before `}` or `]` outside strings.
 */
export function repairJsonCandidate(input: string): string {
  let out = "";
  let inString = false;
  let escaped = false;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (inString) {
      if (escaped) {
        out += ch;
        escaped = false;
        continue;
      }
      if (ch === "\\") {
        out += ch;
        escaped = true;
        continue;
      }
      if (ch === '"') {
        out += ch;
        inString = false;
        continue;
      }
      if (ch === "\n") {
        out += "\\n";
        continue;
      }
      if (ch === "\r") {
        out += "\\r";
        continue;
      }
      if (ch === "\t") {
        out += "\\t";
        continue;
      }
      const code = ch.charCodeAt(0);
      if (code < 0x20) {
        out += `\\u${code.toString(16).padStart(4, "0")}`;
        continue;
      }
      out += ch;
    } else {
      if (ch === '"') {
        inString = true;
        out += ch;
        continue;
      }
      if (ch === ",") {
        let j = i + 1;
        while (j < input.length && /\s/.test(input[j])) j++;
        if (input[j] === "}" || input[j] === "]") {
          continue;
        }
      }
      out += ch;
    }
  }
  return out;
}

function extractBalancedJsonBlocks(text: string): string[] {
  const blocks: string[] = [];
  for (let start = 0; start < text.length; start++) {
    const open = text[start];
    if (open !== "{" && open !== "[") continue;
    const stack: string[] = [open === "{" ? "}" : "]"];
    let inString = false;
    let escaped = false;
    for (let i = start + 1; i < text.length; i++) {
      const ch = text[i];
      if (inString) {
        if (escaped) {
          escaped = false;
        } else if (ch === "\\") {
          escaped = true;
        } else if (ch === '"') {
          inString = false;
        }
        continue;
      }
      if (ch === '"') {
        inString = true;
        continue;
      }
      if (ch === "{") {
        stack.push("}");
      } else if (ch === "[") {
        stack.push("]");
      } else if (ch === "}" || ch === "]") {
        if (stack[stack.length - 1] !== ch) break;
        stack.pop();
        if (stack.length === 0) {
          blocks.push(text.slice(start, i + 1));
          start = i;
          break;
        }
      }
    }
  }
  return blocks.sort((a, b) => b.length - a.length);
}

function tryParseCandidate(candidate: string): { ok: true; value: unknown } | { ok: false; error: string } {
  try {
    return { ok: true, value: JSON.parse(candidate) };
  } catch (firstErr) {
    try {
      const repaired = repairJsonCandidate(candidate);
      return { ok: true, value: JSON.parse(repaired) };
    } catch {
      return {
        ok: false,
        error: firstErr instanceof Error ? firstErr.message : "Invalid JSON",
      };
    }
  }
}

/**
 * Safely extracts a JSON object or array from model text output, handling
 * markdown code fences, surrounding prose, unescaped newlines in strings,
 * and trailing commas.
 */
export function extractJsonSafely(text: string): unknown {
  const trimmed = text.trim();
  if (!trimmed) {
    throw new CaptionJsonParseError("Model output was empty (not JSON)");
  }

  const candidates: string[] = [];
  const fenceMatches = Array.from(trimmed.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi));
  for (const match of fenceMatches) {
    if (match[1]?.trim()) candidates.push(match[1].trim());
  }
  candidates.push(trimmed);

  let lastError = "No JSON object found";
  for (const raw of candidates) {
    const direct = tryParseCandidate(raw);
    if (direct.ok && direct.value && typeof direct.value === "object") {
      return direct.value;
    }
    if (!direct.ok) lastError = direct.error;

    for (const block of extractBalancedJsonBlocks(raw)) {
      const parsed = tryParseCandidate(block);
      if (parsed.ok && parsed.value && typeof parsed.value === "object") {
        return parsed.value;
      }
      if (!parsed.ok) lastError = parsed.error;
    }
  }

  throw new CaptionJsonParseError(`Model output was not JSON (${lastError})`);
}

export interface ModelJsonAttemptResult {
  toolInput?: unknown;
  text: string;
  stopReason: string | null;
}

/**
 * Runs a model call that prefers structured tool-use input, falls back to
 * `extractJsonSafely`, treats `max_tokens` cutoffs as `CaptionCutoffError`,
 * and retries once with the exact JSON parse error when extraction fails.
 */
export async function completeWithJsonRecovery(params: {
  prompt: string;
  callModel: (attempt: { prompt: string; parseError?: string }) => Promise<ModelJsonAttemptResult>;
}): Promise<unknown> {
  const resolveAttempt = (result: ModelJsonAttemptResult): unknown => {
    if (result.stopReason === "max_tokens") {
      throw new CaptionCutoffError("Translation stopped at the output token limit");
    }
    if (
      result.toolInput !== undefined &&
      result.toolInput !== null &&
      typeof result.toolInput === "object"
    ) {
      return result.toolInput;
    }
    return extractJsonSafely(result.text);
  };

  const first = await params.callModel({ prompt: params.prompt });
  try {
    return resolveAttempt(first);
  } catch (error) {
    if (error instanceof CaptionCutoffError) throw error;
    if (!(error instanceof CaptionJsonParseError)) throw error;

    const retryPrompt = [
      params.prompt,
      `IMPORTANT: Your previous response could not be parsed as valid JSON (${error.message}). Call the required tool or return ONLY valid, complete JSON with properly escaped quotes and newlines.`,
    ].join("\n\n");
    const second = await params.callModel({ prompt: retryPrompt, parseError: error.message });
    return resolveAttempt(second);
  }
}
