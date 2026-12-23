import type { Locale } from "@/lib/i18n/config";

/** English source text → translation. Anything missing shows in English. */
export type Messages = Record<string, string>;
export type TranslateArgs = readonly (string | number | null | undefined)[];

export interface Translator {
  (text: string, args?: TranslateArgs): string;
  /** Text that may be missing, such as a database description or an error. */
  maybe(text: string | null | undefined): string;
  locale: Locale;
}

/** Sentences the server or database builds around a value. */
const PATTERNS: [RegExp, string][] = [
  [/^(.+) must be a valid URL\.$/, "{0} must be a valid URL."],
  [/^(.+) is required\.$/, "{0} is required."],
  [/^That message is too long — keep it under (\d+) characters\.$/, "That message is too long — keep it under {0} characters."],
  [/^Subscribe to watch Episode (\d+) onward\.$/, "Subscribe to watch Episode {0} onward."],
  [/^Logline must be (\d+) characters or fewer\.$/, "Logline must be {0} characters or fewer."],
  [/^Custom genre must be (\d+) characters or fewer\.$/, "Custom genre must be {0} characters or fewer."],
  [/^Description must be at least (\d+) words\.$/, "Description must be at least {0} words."],
  [/^Description must be (\d+) words or fewer\.$/, "Description must be {0} words or fewer."],
  [/^Episode (\d+)$/, "Episode {0}"],
];

export function createTranslator(locale: Locale, messages: Messages): Translator {
  const has = (text: string) => Object.prototype.hasOwnProperty.call(messages, text);
  const translate = (text: string, args?: TranslateArgs): string => {
    const template = has(text) ? messages[text] : text;
    return args ? template.replace(/\{(\d+)\}/g, (_match, i: string) => String(args[Number(i)] ?? "")) : template;
  };
  const maybe = (text: string | null | undefined): string => {
    if (!text) return "";
    if (has(text)) return messages[text];
    for (const [pattern, template] of PATTERNS) {
      const match = pattern.exec(text);
      if (match) return translate(template, [translate(match[1])]);
    }
    return text;
  };
  return Object.assign(translate, { maybe, locale });
}
