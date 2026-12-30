import { afterEach, describe, expect, it, vi } from "vitest";
import { parseAddress } from "@/lib/shop/address";
import { estimateStripeFeeCents, orderProfit, parseCents, unitPriceCents, unitProfit, USD_RATE } from "@/lib/shop/pricing";
import { estimateCosts, externalId, orderIdFromExternal, readCosts, toRecipient } from "@/lib/shop/printful";
import { parseCart } from "@/lib/shop/quote";
import { shopTotals } from "@/lib/shop/stats";
import { isShopEvent } from "@/lib/shop/stripe-events";
import type { ShopOrderWithItems } from "@/lib/shop/types";

const KE = { code: "KE", currency: "KES", usd_rate: 130 };
const tee = { base_price_cents: 3600, prices: [] as { country_code: string; price_cents: number }[] };

describe("prices", () => {
  it("uses the dollar price, then the admin's rate, then a special price", () => {
    expect(unitPriceCents(tee, { extra_price_cents: 200 }, USD_RATE)).toBe(3800);
    expect(unitPriceCents(tee, { extra_price_cents: 0 }, KE)).toBe(468000);
    expect(unitPriceCents({ ...tee, prices: [{ country_code: "KE", price_cents: 300000 }] }, { extra_price_cents: 200 }, KE)).toBe(326000);
  });

  it("adds the foreign card and conversion fees", () => {
    expect(estimateStripeFeeCents(4000, "US", "USD")).toBe(146);
    expect(estimateStripeFeeCents(4000, "KE", "USD")).toBe(206);
    expect(estimateStripeFeeCents(4000, "KE", "KES")).toBe(246);
  });

  it("works out profit on one tee sent to the US", () => {
    const r = unitProfit({ priceUsd: 3600, itemCost: 1560, shipping: 495, providerTax: 0, other: 0, countryCode: "US", currency: "USD" });
    expect(r).toMatchObject({ customerPays: 4095, fee: 149, profit: 1891 });
  });

  it("never treats sales tax or refunds as income", () => {
    const order = { total_cents: 5000, tax_cents: 400, refunded_cents: 1000, usd_rate: 1, country_code: "US", currency: "USD", cost_items_cents: 1500, cost_shipping_cents: 500, cost_tax_cents: 100, cost_other_cents: 0, stripe_fee_cents: 175 };
    expect(orderProfit(order)).toEqual({ revenue: 3600, costs: 2100, fee: 175, profit: 1325 });
    const row = { ...order, items: [], is_test: false, payment_status: "paid" } as unknown as ShopOrderWithItems;
    const totals = shopTotals([row, { ...row, is_test: true }, { ...row, payment_status: "pending" }]);
    expect(totals).toMatchObject({ orders: 1, revenue: 3600, profit: 1325, tax: 400 });
  });

  it("rejects amounts that are not money", () => {
    expect([parseCents("12.34"), parseCents(""), parseCents("-1"), parseCents("abc"), parseCents(Infinity)]).toEqual([1234, null, null, null, null]);
  });
});

describe("what the customer sends", () => {
  it("merges repeated lines, caps them and drops junk", () => {
    const id = "11111111-1111-4111-8111-111111111111";
    expect(parseCart([{ variantId: id, quantity: 8 }, { variantId: id, quantity: 8 }, { variantId: "x", quantity: 1 }, { variantId: id, quantity: -3 }, null])).toEqual([{ variantId: id, quantity: 10 }]);
    expect(parseCart("nope")).toEqual([]);
  });

  it("asks for what each country's courier needs", () => {
    const base = { email: "a@b.co", name: "Test Person", address1: "1 Road", city: "Town" };
    expect(parseAddress({ ...base, country: "US", state: "ca", zip: "90012" }).invalid).toEqual([]);
    expect(parseAddress({ ...base, country: "US", state: "zz", zip: "9" }).invalid).toEqual(["state", "zip"]);
    expect(parseAddress({ ...base, country: "ET" }).invalid).toEqual(["phone"]);
    expect(parseAddress({ ...base, country: "MX", phone: "5512345678" }).invalid).toEqual(["state", "zip"]);
    expect(parseAddress(null).invalid).toContain("email");
  });
});

describe("Printful", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("puts digitization and other extras in `other` and refuses another currency", () => {
    expect(readCosts({ currency: "USD", subtotal: "14.94", shipping: "4.69", tax: "1.00", digitization: "6.50", total: "27.13" })).toEqual({ items: 1494, shipping: 469, tax: 100, other: 650, total: 2713 });
    expect(() => readCosts({ currency: "EUR", total: "1" })).toThrow(/USD/);
  });

  it("round-trips our order id", () => {
    const id = "11111111-2222-4333-8444-555555555555";
    expect(externalId(id)).toHaveLength(32);
    expect(orderIdFromExternal(externalId(id))).toBe(id);
    expect(orderIdFromExternal("'; drop")).toBeNull();
  });

  it("only sends state codes where Printful has them", () => {
    const a = { name: "N", address1: "1", address2: "", city: "C", state: "Jalisco", zip: "1", country: "MX", phone: "" };
    expect(toRecipient(a)).toMatchObject({ state_name: "Jalisco" });
    expect(toRecipient({ ...a, country: "US", state: "CA" })).toMatchObject({ state_code: "CA" });
  });

  it("never calls Printful without a token", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    vi.stubEnv("PRINTFUL_API_TOKEN", "");
    await expect(estimateCosts({ name: "", address1: "", address2: "", city: "", state: "", zip: "", country: "US", phone: "" }, [])).rejects.toThrow();
    expect(fetchMock).not.toHaveBeenCalled();
    vi.unstubAllEnvs();
  });
});

describe("Stripe events", () => {
  const event = (metadata: Record<string, string> | null) => ({ data: { object: { metadata } } }) as never;
  it("only claims shop orders, so subscriptions keep their own path", () => {
    expect(isShopEvent(event({ app: "reelwalia", flow: "shop" }))).toBe(true);
    expect(isShopEvent(event({ app: "reelwalia" }))).toBe(false);
    expect(isShopEvent(event({ app: "teret", flow: "shop" }))).toBe(false);
    expect(isShopEvent(event(null))).toBe(false);
  });
});
