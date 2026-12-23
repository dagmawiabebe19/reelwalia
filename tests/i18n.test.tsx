import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { NextRequest, NextResponse } from "next/server";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { PaywallProviderPicker } from "@/components/paywall/PaywallProviderPicker";
import { TelebirrMastercardStep } from "@/components/paywall/TelebirrMastercardStep";
import { I18nProvider } from "@/lib/i18n/client";
import { LOCALES, resolveLocale, stripeLocale, type Locale } from "@/lib/i18n/config";
import { MESSAGES } from "@/lib/i18n/messages";
import { applyLocaleCookie, readLocaleParam } from "@/lib/i18n/middleware";
import { createTranslator } from "@/lib/i18n/translate";
import { paywallCopyForVariant, PAYWALL_HEADLINE, PAYWALL_INCLUDED, PAYWALL_PROVIDER_HEADING } from "@/lib/paywall-copy";
import { paywallProviderState } from "@/lib/paywall/provider-state";

const TRANSLATED = LOCALES.filter((l) => l !== "en");
const tokens = (s: string) => (s.match(/\{\d+\}|[[\]]/g) ?? []).sort();

function tsxFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? tsxFiles(join(dir, e.name)) : e.name.endsWith(".tsx") ? [join(dir, e.name)] : []
  );
}

/** Every `tr("literal")` in the site. */
function usedKeys(): Set<string> {
  const keys = new Set<string>();
  for (const file of [...tsxFiles("app"), ...tsxFiles("components")]) {
    const visit = (node: ts.Node) => {
      if (ts.isCallExpression(node) && node.expression.getText() === "tr") {
        const arg = node.arguments[0];
        if (arg && ts.isStringLiteralLike(arg)) keys.add(arg.text);
      }
      ts.forEachChild(node, visit);
    };
    visit(ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX));
  }
  return keys;
}

describe("dictionaries", () => {
  const reference = Object.keys(MESSAGES.es!).sort();

  it.each(TRANSLATED)("%s has every key, no blanks and matching placeholders", (locale) => {
    const messages = MESSAGES[locale]!;
    expect(Object.keys(messages).sort()).toEqual(reference);
    for (const [key, value] of Object.entries(messages)) {
      expect(value.trim(), key).not.toBe("");
      expect(tokens(value), key).toEqual(tokens(key));
    }
  });

  it("covers every string the site asks for", () => {
    const untranslated = ["you@example.com", "Instagram", "IMDb", "M-Pesa"];
    const missing = Array.from(usedKeys()).filter((k) => /[A-Za-z]{2}/.test(k) && !(k in MESSAGES.es!) && !untranslated.includes(k));
    expect(missing).toEqual([]);
  });

  it("covers paywall copy passed through constants", () => {
    const end = paywallCopyForVariant("end_of_final_episode", { moreEpisodesComingSoon: true });
    for (const locale of TRANSLATED) {
      const tr = createTranslator(locale, MESSAGES[locale]!);
      for (const text of [PAYWALL_HEADLINE, paywallCopyForVariant().subhead, end.headline, end.subhead, end.note!, ...PAYWALL_INCLUDED.map((i) => i.label)]) {
        expect(tr.maybe(text), `${locale}: ${text}`).not.toBe(text);
      }
    }
  });
});

describe("choosing a language", () => {
  it("uses the saved choice, then the browser, then English", () => {
    expect(resolveLocale({ cookie: "am", acceptLanguage: "fr" })).toBe("am");
    expect(resolveLocale({ cookie: "xx", acceptLanguage: "tl-PH,en;q=0.8" })).toBe("fil");
    expect(resolveLocale({ cookie: null, acceptLanguage: "it,ko;q=0.5,en;q=0.9" })).toBe("en");
    expect(resolveLocale({ cookie: null, acceptLanguage: null })).toBe("en");
  });

  it("?lang= applies to the same request and is remembered; junk is ignored", () => {
    const request = new NextRequest("https://reelwalia.com/?lang=am");
    const locale = readLocaleParam(request);
    expect(request.cookies.get("rw_lang")?.value).toBe("am");
    expect(applyLocaleCookie(NextResponse.next(), locale).cookies.get("rw_lang")?.value).toBe("am");
    expect(readLocaleParam(new NextRequest("https://reelwalia.com/?lang=<script>"))).toBeNull();
  });

  it("only sends Stripe languages it supports", () => {
    expect(stripeLocale("am")).toBe("auto");
    expect(stripeLocale("sw")).toBe("auto");
    expect(stripeLocale("pt")).toBe("pt-BR");
    expect(stripeLocale("fil")).toBe("fil");
  });
});

describe("translating", () => {
  it("falls back to English for unknown text and fills values", () => {
    const tr = createTranslator("de", MESSAGES.de!);
    expect(tr("Not translated {0}", [3])).toBe("Not translated 3");
    expect(tr.maybe(null)).toBe("");
    expect(tr.maybe("constructor")).toBe("constructor");
    expect(tr.maybe("Subscribe to watch Episode 4 onward.")).toContain("4");
  });
});

const render = (locale: Locale, node: React.ReactNode) =>
  renderToStaticMarkup(<I18nProvider locale={locale} messages={MESSAGES[locale] ?? {}}>{node}</I18nProvider>);

describe("paywall in other languages", () => {
  const { tabs, selected } = paywallProviderState({
    availability: { stripe: true, chapa: false, mpesa: false },
    selected: null,
    country: "ET",
  });

  it.each(TRANSLATED)("%s keeps the same payment options in the same order", (locale) => {
    const html = render(locale, <PaywallProviderPicker heading={PAYWALL_PROVIDER_HEADING} tabs={tabs} selected={selected} onSelect={() => {}} country="ET" />);
    expect(Array.from(html.matchAll(/data-provider="(\w+)"/g), (m) => m[1])).toEqual(["telebirr", "stripe", "mpesa"]);
    expect(html).not.toContain("Pay with card");
    expect(html).not.toMatch(/text-zinc-400"><\/span>/);
  });

  it("telebirr step opens in Amharic for Amharic visitors and in German for German ones", () => {
    const step = <TelebirrMastercardStep plan="1month" loading={false} error={null} showRetry={false} onContinue={() => {}} onBack={() => {}} />;
    expect(render("am", step)).toMatch(/[\u1200-\u137f]/);
    expect(render("de", step)).toContain(MESSAGES.de!["Pay with your telebirr balance"]);
  });
});
