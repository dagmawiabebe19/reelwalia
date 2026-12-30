import "server-only";

import { parseCents } from "@/lib/shop/pricing";
import type { PrintFile, PrintOption, Shipment, ShopAddress } from "@/lib/shop/types";
import { getSiteUrlFromEnv } from "@/lib/site-url";

const API = "https://api.printful.com";
const TIMEOUT_MS = 15_000;

export class PrintfulError extends Error {
  constructor(message: string, readonly status: number, readonly reason: string | null = null) {
    super(message);
    this.name = "PrintfulError";
  }
  /** Worth trying again later: network trouble, rate limit or an outage. */
  get temporary(): boolean {
    return this.status === 0 || this.status === 429 || this.status >= 500;
  }
}

async function call<T>(method: "GET" | "POST" | "DELETE", path: string, body?: unknown, auth = true): Promise<T> {
  const headers: Record<string, string> = {};
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (auth) {
    const token = process.env.PRINTFUL_API_TOKEN?.trim();
    if (!token) throw new PrintfulError("Printful is not connected", 401);
    headers.Authorization = `Bearer ${token}`;
    const store = process.env.PRINTFUL_STORE_ID?.trim();
    if (store) headers["X-PF-Store-Id"] = store;
  }
  let res: Response;
  try {
    res = await fetch(`${API}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new PrintfulError("Could not reach Printful", 0);
  }
  const json = (await res.json().catch(() => null)) as
    | { result?: unknown; error?: { message?: string; reason?: string } }
    | null;
  if (!res.ok || !json) {
    const message = json?.error?.message ?? (typeof json?.result === "string" ? json.result : `Printful error ${res.status}`);
    throw new PrintfulError(message.slice(0, 300), res.status, json?.error?.reason ?? null);
  }
  return json.result as T;
}

export type PrintfulItem = {
  variantId: number;
  quantity: number;
  name: string;
  retailPrice?: string;
  files: PrintFile[];
  options: PrintOption[];
};

export type PrintfulCosts = { items: number; shipping: number; tax: number; other: number; total: number };

type RawCosts = Record<string, unknown>;

type RawOrder = {
  id: number;
  external_id: string | null;
  status: string;
  costs?: RawCosts;
  shipments?: Record<string, unknown>[];
};

export type PrintfulOrder = {
  id: number;
  externalId: string | null;
  status: string;
  costs: PrintfulCosts | null;
  shipments: Shipment[];
};

/** USD cents. Anything that is not items, shipping or tax (digitization, fees, discounts) lands in `other`. */
export function readCosts(raw: RawCosts | undefined): PrintfulCosts | null {
  if (!raw) return null;
  if (raw.currency && raw.currency !== "USD") {
    throw new PrintfulError("Set the Printful store currency to USD", 400);
  }
  const total = parseCents(raw.total);
  const items = parseCents(raw.subtotal);
  const shipping = parseCents(raw.shipping);
  if (total === null || items === null || shipping === null) return null;
  const tax = (parseCents(raw.tax) ?? 0) + (parseCents(raw.vat) ?? 0);
  return { items, shipping, tax, other: total - items - shipping - tax, total };
}

function readOrder(raw: RawOrder): PrintfulOrder {
  const s = (v: unknown) => (typeof v === "string" || typeof v === "number" ? String(v) : "");
  return {
    id: raw.id,
    externalId: raw.external_id ?? null,
    status: raw.status,
    costs: readCosts(raw.costs),
    shipments: (raw.shipments ?? []).map((x) => ({
      id: Number(x.id),
      carrier: s(x.carrier),
      service: s(x.service),
      tracking_number: s(x.tracking_number),
      tracking_url: /^https?:\/\//.test(s(x.tracking_url)) ? s(x.tracking_url) : "",
      ship_date: s(x.ship_date),
    })),
  };
}

export function toRecipient(a: ShopAddress, email?: string) {
  return {
    name: a.name,
    address1: a.address1,
    ...(a.address2 ? { address2: a.address2 } : {}),
    city: a.city,
    // Printful only knows state codes for the US, Canada, Australia and Japan.
    ...(["US", "CA", "AU", "JP"].includes(a.country) ? { state_code: a.state } : a.state ? { state_name: a.state } : {}),
    country_code: a.country,
    ...(a.zip ? { zip: a.zip } : {}),
    ...(a.phone ? { phone: a.phone } : {}),
    ...(email ? { email } : {}),
  };
}

function toItem(i: PrintfulItem) {
  return {
    variant_id: i.variantId,
    quantity: i.quantity,
    name: i.name,
    ...(i.retailPrice ? { retail_price: i.retailPrice } : {}),
    files: i.files.map((f) => ({ type: f.type, url: f.url.startsWith("/") ? `${getSiteUrlFromEnv()}${f.url}` : f.url })),
    ...(i.options.length ? { options: i.options } : {}),
  };
}

export async function estimateCosts(address: ShopAddress, items: PrintfulItem[]): Promise<PrintfulCosts> {
  const result = await call<{ costs?: RawCosts }>("POST", "/orders/estimate-costs", {
    shipping: "STANDARD",
    recipient: toRecipient(address),
    items: items.map(toItem),
  });
  const costs = readCosts(result.costs);
  if (!costs) throw new PrintfulError("Printful returned no price", 502);
  return costs;
}

/** Empty when the provider does not ship these items there. */
export async function shippingRates(address: ShopAddress, items: Pick<PrintfulItem, "variantId" | "quantity">[]) {
  const { address1, city, country_code, state_code, zip, phone } = toRecipient(address) as Record<string, string>;
  const rates = await call<{ id: string; rate: string; currency: string; minDeliveryDays?: number; maxDeliveryDays?: number }[]>(
    "POST",
    "/shipping/rates",
    {
      recipient: { address1, city, country_code, state_code, zip, phone },
      items: items.map((i) => ({ variant_id: String(i.variantId), quantity: i.quantity })),
      currency: "USD",
    }
  );
  return rates.map((r) => ({
    id: r.id,
    cents: parseCents(r.rate) ?? 0,
    minDays: r.minDeliveryDays ?? null,
    maxDays: r.maxDeliveryDays ?? null,
  }));
}

/** Our order UUID without dashes: Printful allows 32 characters. */
export const externalId = (orderId: string) => orderId.replace(/-/g, "");

export function orderIdFromExternal(id: string | null | undefined): string | null {
  if (!id || !/^[0-9a-f]{32}$/.test(id)) return null;
  return id.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");
}

export async function findOrder(orderId: string): Promise<PrintfulOrder | null> {
  try {
    return readOrder(await call<RawOrder>("GET", `/orders/@${externalId(orderId)}`));
  } catch (err) {
    if (err instanceof PrintfulError && err.status === 404) return null;
    throw err;
  }
}

/** Creates a draft. Nothing is charged or printed until confirmOrder. */
export async function createDraftOrder(input: {
  orderId: string;
  address: ShopAddress;
  email: string;
  items: PrintfulItem[];
}): Promise<PrintfulOrder> {
  return readOrder(
    await call<RawOrder>("POST", "/orders", {
      external_id: externalId(input.orderId),
      shipping: "STANDARD",
      recipient: toRecipient(input.address, input.email),
      items: input.items.map(toItem),
    })
  );
}

export async function confirmOrder(id: number): Promise<PrintfulOrder> {
  return readOrder(await call<RawOrder>("POST", `/orders/${id}/confirm`));
}

export async function cancelOrder(id: number): Promise<PrintfulOrder> {
  return readOrder(await call<RawOrder>("DELETE", `/orders/${id}`));
}

export type CatalogVariant = { id: number; size: string; color: string; price: string; in_stock: boolean };

/** Public catalogue: works without a token. */
export async function catalogProduct(id: number) {
  return call<{ product: { id: number; title: string }; variants: CatalogVariant[] }>("GET", `/products/${id}`, undefined, false);
}

export const WEBHOOK_TYPES = [
  "package_shipped",
  "package_returned",
  "order_failed",
  "order_canceled",
  "order_put_hold",
  "order_put_hold_approval_sheet",
  "order_remove_hold",
  "order_refunded",
];

export async function registerWebhook(url: string): Promise<void> {
  await call("POST", "/webhooks", { url, types: WEBHOOK_TYPES });
}

export async function webhookUrl(): Promise<string | null> {
  const r = await call<{ url?: string | null }>("GET", "/webhooks");
  return r?.url ?? null;
}
