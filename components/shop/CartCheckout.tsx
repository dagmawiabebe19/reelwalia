"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useCart } from "@/components/shop/cart-store";
import { QuantityPicker } from "@/components/shop/QuantityPicker";
import { ShopImage } from "@/components/shop/ShopImage";
import { useT } from "#i18n";
import { NEEDS_STATE, NEEDS_ZIP, US_STATES, type AddressField } from "@/lib/shop/address";
import { formatMoney, MAX_PER_LINE } from "@/lib/shop/pricing";

type Variant = { id: string; name: string; size: string; slug: string; image: string | null; prices: Record<string, number> };
type Country = { code: string; name: string; currency: string };
type Quote = { currency: string; subtotal: number; shipping: number; total: number; delivery: { min: number; max: number } | null };
type Fields = Record<AddressField | "address2", string>;

const EMPTY: Fields = { email: "", name: "", address1: "", address2: "", city: "", state: "", zip: "", phone: "", country: "" };

export function CartCheckout({
  variants,
  countries,
  initialCountry,
  localeTag,
}: {
  variants: Variant[];
  countries: Country[];
  initialCountry: string;
  localeTag: string;
}) {
  const tr = useT();
  const cart = useCart(MAX_PER_LINE);
  const [fields, setFields] = useState<Fields>({ ...EMPTY, country: initialCountry });
  const [invalid, setInvalid] = useState<AddressField[]>([]);
  const [quote, setQuote] = useState<Quote | null>(null);
  const [busy, setBusy] = useState<"quote" | "pay" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const summaryRef = useRef<HTMLDivElement>(null);

  const lines = cart.entries.flatMap((e) => {
    const variant = variants.find((v) => v.id === e.variantId);
    return variant ? [{ variant, quantity: e.quantity }] : [];
  });
  const cartKey = lines.map((l) => `${l.variant.id}:${l.quantity}`).join();
  const country = countries.find((c) => c.code === fields.country);
  const priceKey = country?.code ?? Object.keys(variants[0]?.prices ?? {})[0] ?? "US";
  const currency = country?.currency ?? "USD";
  const money = (cents: number, c = currency) => formatMoney(cents, c, localeTag);
  const subtotal = lines.reduce((n, l) => n + (l.variant.prices[priceKey] ?? 0) * l.quantity, 0);

  // Any change to the cart or address makes the old price wrong.
  useEffect(() => setQuote(null), [cartKey, fields]);
  // Coming back from Stripe with the browser's back button.
  useEffect(() => {
    const reset = (e: PageTransitionEvent) => e.persisted && setBusy(null);
    window.addEventListener("pageshow", reset);
    return () => window.removeEventListener("pageshow", reset);
  }, []);

  const messages: Record<string, string> = {
    fields: tr("Check the highlighted fields."),
    address: tr("We could not find a shipping price for this address. Check it and try again."),
    country: tr("We cannot ship this order to that country yet."),
    unavailable: tr("Something in your cart is no longer sold. Remove it and try again."),
    changed: tr("The price changed. Check the new total, then pay."),
    busy: tr("That did not work. Nothing was charged. Please try again in a minute."),
  };

  async function send(kind: "quote" | "pay") {
    setBusy(kind);
    setError(null);
    setInvalid([]);
    try {
      const res = await fetch(kind === "quote" ? "/api/shop/quote" : "/api/shop/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          cart: lines.map((l) => ({ variantId: l.variant.id, quantity: l.quantity })),
          address: fields,
          expectedTotal: quote?.total,
          expectedCurrency: quote?.currency,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && kind === "pay" && data.url) {
        window.location.assign(data.url);
        return;
      }
      if (res.ok && kind === "quote") {
        setQuote(data);
        requestAnimationFrame(() => summaryRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" }));
      } else {
        if (data.quote) setQuote(data.quote);
        if (data.fields) {
          setInvalid(data.fields);
          requestAnimationFrame(() => formRef.current?.querySelector<HTMLElement>("[aria-invalid=true]")?.focus());
        }
        setError(messages[data.error] ?? messages.busy);
      }
    } catch {
      setError(messages.busy);
    }
    setBusy(null);
  }

  if (!cart.ready) return <div className="min-h-[60vh]" />;
  if (!lines.length) {
    return (
      <div className="mx-auto flex min-h-[60vh] max-w-7xl flex-col items-start justify-center px-4 sm:px-6">
        <h1 className="text-3xl font-bold sm:text-4xl">{tr("Your cart is empty")}</h1>
        <Link href="/shop#products" className="mt-6 inline-flex min-h-12 items-center rounded-lg bg-white px-7 text-base font-bold text-black transition hover:bg-zinc-200">
          {tr("Go to the shop")}
        </Link>
      </div>
    );
  }

  const field = (name: AddressField | "address2", label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}, wide = true) => {
    const bad = invalid.includes(name as AddressField);
    return (
      <label className={`block ${wide ? "sm:col-span-2" : ""}`}>
        <span className="text-base font-medium">{label}</span>
        <input
          {...props}
          name={name}
          value={fields[name]}
          aria-invalid={bad}
          onChange={(e) => setFields((f) => ({ ...f, [name]: e.target.value }))}
          className={`mt-1.5 h-12 w-full rounded-lg border bg-zinc-900 px-3.5 text-base text-white outline-none transition focus:border-white ${bad ? "border-red-400" : "border-white/20"}`}
        />
      </label>
    );
  };
  const selectClass = (bad: boolean) =>
    `mt-1.5 h-12 w-full rounded-lg border bg-zinc-900 px-3 text-base text-white outline-none focus:border-white ${bad ? "border-red-400" : "border-white/20"}`;

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 sm:py-12">
      <h1 className="text-3xl font-bold sm:text-4xl">{tr("Cart")}</h1>
      <div className="mt-6 grid gap-12 lg:grid-cols-[1.2fr_1fr] lg:gap-16">
        <div>
          <ul className="divide-y divide-white/10 border-y border-white/10">
            {lines.map(({ variant, quantity }) => (
              <li key={variant.id} className="flex gap-4 py-5">
                <Link href={`/shop/${variant.slug}`} className="relative h-28 w-24 shrink-0 overflow-hidden rounded-lg bg-zinc-900">
                  {variant.image && <ShopImage src={variant.image} alt="" sizes="160px" className="object-cover" />}
                </Link>
                <div className="flex min-w-0 flex-1 flex-col justify-between gap-3">
                  <div className="flex justify-between gap-4">
                    <div>
                      <p className="text-lg font-semibold leading-snug">{variant.name}</p>
                      <p className="mt-0.5 text-base text-zinc-300">{variant.size}</p>
                    </div>
                    <p className="text-lg font-semibold tabular-nums">{money((variant.prices[priceKey] ?? 0) * quantity)}</p>
                  </div>
                  <div className="flex items-center justify-between gap-3">
                    <QuantityPicker value={quantity} onChange={(n) => cart.setQuantity(variant.id, n)} />
                    <button type="button" onClick={() => cart.setQuantity(variant.id, 0)} className="min-h-11 px-2 text-base text-zinc-300 underline underline-offset-4 hover:text-white">
                      {tr("Remove")}
                    </button>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </div>

        <div>
          {countries.length === 0 ? (
            <p className="text-lg text-zinc-300">{tr("Orders open soon. Your cart will be saved on this device.")}</p>
          ) : (
            <form
              ref={formRef}
              noValidate
              onSubmit={(e) => {
                e.preventDefault();
                if (!busy) void send(quote ? "pay" : "quote");
              }}
            >
              <h2 className="text-2xl font-bold">{tr("Where should we send it?")}</h2>
              <div className="mt-5 grid gap-4 sm:grid-cols-2">
                <label className="block sm:col-span-2">
                  <span className="text-base font-medium">{tr("Country")}</span>
                  <select value={fields.country} onChange={(e) => setFields((f) => ({ ...f, country: e.target.value, state: "" }))} className={selectClass(invalid.includes("country"))}>
                    {countries.map((c) => (
                      <option key={c.code} value={c.code}>{c.name}</option>
                    ))}
                  </select>
                </label>
                {field("email", tr("Email"), { type: "email", autoComplete: "email", inputMode: "email" })}
                {field("name", tr("Full name"), { autoComplete: "name" })}
                {field("address1", tr("Street address"), { autoComplete: "address-line1" })}
                {field("address2", tr("Apartment or unit (optional)"), { autoComplete: "address-line2" })}
                {field("city", tr("City"), { autoComplete: "address-level2" })}
                {fields.country === "US" ? (
                  <label className="block">
                    <span className="text-base font-medium">{tr("State")}</span>
                    <select value={fields.state} autoComplete="address-level1" aria-invalid={invalid.includes("state")} onChange={(e) => setFields((f) => ({ ...f, state: e.target.value }))} className={selectClass(invalid.includes("state"))}>
                      <option value="">{tr("Choose")}</option>
                      {US_STATES.map(([code, name]) => (
                        <option key={code} value={code}>{name}</option>
                      ))}
                    </select>
                  </label>
                ) : (
                  field("state", NEEDS_STATE.has(fields.country) ? tr("State or region") : tr("State or region (optional)"), { autoComplete: "address-level1" }, false)
                )}
                {field("zip", NEEDS_ZIP.has(fields.country) ? tr("ZIP or postal code") : tr("Postal code (optional)"), { autoComplete: "postal-code" }, false)}
                {field("phone", fields.country === "US" ? tr("Phone (optional)") : tr("Phone, so the courier can reach you"), { type: "tel", autoComplete: "tel", inputMode: "tel" })}
              </div>

              <div ref={summaryRef} className="mt-8 border-t border-white/10 pt-6">
                <dl className="space-y-3 text-base tabular-nums">
                  <div className="flex justify-between">
                    <dt>{tr("Items")}</dt>
                    <dd>{money(quote?.subtotal ?? subtotal, quote?.currency)}</dd>
                  </div>
                  <div className="flex justify-between gap-6">
                    <dt>{tr("Shipping")}</dt>
                    <dd className="text-right">{quote ? money(quote.shipping, quote.currency) : <span className="text-zinc-400">{tr("Needs your address")}</span>}</dd>
                  </div>
                  {quote && (
                    <div className="flex justify-between border-t border-white/10 pt-3 text-xl font-bold">
                      <dt>{tr("Total")}</dt>
                      <dd>{money(quote.total, quote.currency)}</dd>
                    </div>
                  )}
                </dl>
                {quote?.delivery && (
                  <p className="mt-3 text-base text-zinc-300">
                    {tr("Arrives about {0} to {1} days after you order.", [quote.delivery.min, quote.delivery.max])}
                  </p>
                )}
                {quote && fields.country !== "US" && (
                  <p className="mt-2 text-base text-zinc-300">{tr("Your country may charge import tax on delivery. It is not included here.")}</p>
                )}
                <p role="alert" className="mt-3 text-base text-red-400 empty:hidden">{error}</p>
                <button type="submit" disabled={busy !== null} className="mt-5 inline-flex min-h-14 w-full items-center justify-center rounded-lg bg-white px-6 text-lg font-bold text-black transition duration-150 hover:bg-zinc-200 disabled:opacity-60">
                  {busy === "quote"
                    ? tr("Getting the price…")
                    : busy === "pay"
                      ? tr("Opening payment…")
                      : quote
                        ? tr("Pay {0}", [money(quote.total, quote.currency)])
                        : tr("See total with shipping")}
                </button>
                <p className="mt-3 text-sm text-zinc-400">{tr("You pay on Stripe’s secure page. ReelWalia never sees your card.")}</p>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
