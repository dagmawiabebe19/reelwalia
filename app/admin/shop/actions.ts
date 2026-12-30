"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/admin";
import { checkCountry, SUPPORTED_COUNTRIES } from "@/lib/shop/countries";
import { cancelOrder, processOrder, refundOrder, submitOrder, syncOrder } from "@/lib/shop/orders";
import { parseCents, SHOP_CURRENCIES } from "@/lib/shop/pricing";
import { catalogProduct, registerWebhook } from "@/lib/shop/printful";
import type { PrintFile, PrintOption } from "@/lib/shop/types";
import { getSiteUrlFromEnv } from "@/lib/site-url";
import { createAdminClient } from "@/lib/supabase/admin";

const UUID = /^[0-9a-f-]{36}$/;
const str = (f: FormData, key: string, max = 2000) => String(f.get(key) ?? "").trim().slice(0, max);

/** Every action ends here, so the owner always sees whether it worked. */
function finish(path: string, message: string, ok = true): never {
  revalidatePath("/admin/shop", "layout");
  revalidatePath("/shop", "layout");
  redirect(`${path}?${ok ? "done" : "error"}=${encodeURIComponent(message.slice(0, 300))}`);
}

function fileUrl(value: string): boolean {
  return /^\/shop\/[\w.-]+$/.test(value) || /^https:\/\/[^\s"<>]+$/.test(value);
}

function parseList(raw: string): string[] {
  return raw.split("\n").map((s) => s.trim()).filter(Boolean).slice(0, 12);
}

export async function saveProduct(form: FormData) {
  await requireAdmin();
  const id = str(form, "id");
  if (!UUID.test(id)) finish("/admin/shop/products", "Unknown product", false);
  const path = `/admin/shop/products/${id}`;
  const db = createAdminClient();

  const name = str(form, "name", 80);
  const base = parseCents(str(form, "price"));
  const images = parseList(str(form, "images", 6000));
  const printFile = str(form, "print_file", 600);
  const active = form.get("active") === "on";
  if (!name || !base) finish(path, "A product needs a name and a price", false);
  if (images.some((u) => !fileUrl(u)) || (printFile && !fileUrl(printFile))) finish(path, "One of the picture links is not valid", false);
  if (active && (!images.length || !printFile)) finish(path, "Add a picture and a print file before turning it on", false);

  let options: PrintOption[];
  try {
    const parsed: unknown = JSON.parse(str(form, "print_options") || "[]");
    if (!Array.isArray(parsed) || parsed.some((o) => typeof o?.id !== "string" || !("value" in o))) throw new Error();
    options = parsed as PrintOption[];
  } catch {
    finish(path, "The printing options are not valid. Leave them as they were.", false);
  }
  const { data: before } = await db.from("shop_products").select("print_files").eq("id", id).maybeSingle();
  if (!before) finish("/admin/shop/products", "Unknown product", false);
  const files = before.print_files as PrintFile[];
  const nextFiles = printFile ? [{ type: files[0]?.type ?? "default", url: printFile }, ...files.slice(1)] : [];

  const { data: variants } = await db.from("shop_variants").select("id").eq("product_id", id);
  const sizes = (variants ?? []).map((v) => ({
    id: v.id as string,
    active: form.get(`size_on_${v.id}`) === "on",
    extra_price_cents: parseCents(str(form, `size_extra_${v.id}`) || "0"),
  }));
  if (sizes.some((s) => s.extra_price_cents === null)) finish(path, "An extra price is not a number", false);

  const { data: countries } = await db.from("shop_countries").select("code");
  const regional: { product_id: string; country_code: string; price_cents: number }[] = [];
  for (const { code } of countries ?? []) {
    const raw = str(form, `price_${code}`);
    if (!raw) continue;
    const cents = parseCents(raw);
    if (!cents) finish(path, `The price for ${code} is not valid`, false);
    regional.push({ product_id: id, country_code: code as string, price_cents: cents });
  }

  const errors = [
    (await db.from("shop_products").update({
      name,
      description: str(form, "description", 600),
      details: parseList(str(form, "details")),
      images,
      print_files: nextFiles,
      print_options: options,
      base_price_cents: base,
      active,
      updated_at: new Date().toISOString(),
    }).eq("id", id)).error,
    ...(await Promise.all(sizes.map(({ id: vid, ...patch }) => db.from("shop_variants").update(patch).eq("id", vid)))).map((r) => r.error),
    regional.length ? (await db.from("shop_prices").upsert(regional)).error : null,
  ];
  const cleared = (countries ?? []).map((c) => c.code as string).filter((c) => !regional.some((r) => r.country_code === c));
  if (cleared.length) errors.push((await db.from("shop_prices").delete().eq("product_id", id).in("country_code", cleared)).error);
  const failed = errors.find(Boolean);
  if (failed) finish(path, `Not everything was saved: ${failed.message}`, false);
  finish(path, "Saved");
}

export async function deleteProduct(form: FormData) {
  await requireAdmin();
  const id = str(form, "id");
  const { error } = await createAdminClient().from("shop_products").delete().eq("id", id);
  finish("/admin/shop/products", error ? error.message : "Removed. Past orders are kept.", !error);
}

export async function addProduct(form: FormData) {
  await requireAdmin();
  const list = "/admin/shop/products";
  const printfulId = Number(str(form, "printful_id"));
  const name = str(form, "name", 80);
  const color = str(form, "color", 40).toLowerCase();
  const price = parseCents(str(form, "price"));
  const slug = name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  if (!Number.isInteger(printfulId) || printfulId < 1 || !slug || !price) finish(list, "Fill in the Printful number, a name in Latin letters and a price", false);

  let catalog: Awaited<ReturnType<typeof catalogProduct>>;
  try {
    catalog = await catalogProduct(printfulId);
  } catch (err) {
    finish(list, err instanceof Error ? err.message : "Printful did not answer", false);
  }
  const matching = catalog.variants.filter((v) => (v.color ?? "").toLowerCase() === color);
  if (!matching.length) {
    const colors = Array.from(new Set(catalog.variants.map((v) => v.color))).slice(0, 20).join(", ");
    finish(list, `That product has no such color. It has: ${colors}`, false);
  }
  const db = createAdminClient();
  const { data, error } = await db
    .from("shop_products")
    .insert({ slug, name, printful_product_id: printfulId, base_price_cents: price, active: false })
    .select("id")
    .single();
  if (error || !data) finish(list, error?.code === "23505" ? "There is already a product with that name" : error?.message ?? "Not saved", false);
  const { error: sizeError } = await db.from("shop_variants").insert(
    matching.map((v, i) => ({
      product_id: data.id,
      printful_variant_id: v.id,
      size: v.size === "2XL" ? "XXL" : v.size,
      cost_cents: parseCents(v.price) ?? 0,
      sort: i,
    }))
  );
  if (sizeError) {
    await db.from("shop_products").delete().eq("id", data.id);
    finish(list, sizeError.message, false);
  }
  finish(`${list}/${data.id}`, "Added and hidden. Add pictures and a print file, then turn it on.");
}

/** Copies Printful's current list prices into our cost column. Customer prices do not change. */
export async function refreshCosts(form: FormData) {
  await requireAdmin();
  const id = str(form, "id");
  const path = `/admin/shop/products/${id}`;
  const db = createAdminClient();
  const { data } = await db.from("shop_products").select("printful_product_id, variants:shop_variants(id, printful_variant_id)").eq("id", id).maybeSingle();
  if (!data) finish("/admin/shop/products", "Unknown product", false);
  let message = "Costs updated from Printful";
  let ok = true;
  try {
    const { variants } = await catalogProduct(data.printful_product_id as number);
    for (const v of data.variants as { id: string; printful_variant_id: number }[]) {
      const cost = parseCents(variants.find((x) => x.id === v.printful_variant_id)?.price);
      if (cost === null) throw new Error("Printful no longer sells one of these sizes");
      const { error } = await db.from("shop_variants").update({ cost_cents: cost }).eq("id", v.id);
      if (error) throw new Error(error.message);
    }
  } catch (err) {
    message = err instanceof Error ? err.message : "Could not update";
    ok = false;
  }
  finish(path, message, ok);
}

const COUNTRIES = "/admin/shop/countries";

export async function checkShipping(form: FormData) {
  await requireAdmin();
  const code = str(form, "code", 2);
  const check = await checkCountry(code);
  finish(COUNTRIES, check.ok ? `Printful ships to ${code}` : `${code}: ${check.error}`, check.ok);
}

export async function saveCountry(form: FormData) {
  await requireAdmin();
  const code = str(form, "code", 2);
  const currency = str(form, "currency", 3);
  const rate = currency === "USD" ? 1 : Number(str(form, "usd_rate"));
  if (!(SHOP_CURRENCIES as readonly string[]).includes(currency) || !(rate > 0) || (currency !== "USD" && rate === 1)) {
    finish(COUNTRIES, "Enter how much of that currency equals one US dollar", false);
  }
  const db = createAdminClient();
  const { data: before } = await db.from("shop_countries").select("currency").eq("code", code).maybeSingle();
  if (!before) finish(COUNTRIES, "Unknown country", false);
  // A price of 36 dollars must never turn into 36 shillings.
  const changed = before.currency !== currency;
  if (changed) {
    const { error } = await db.from("shop_prices").delete().eq("country_code", code);
    if (error) finish(COUNTRIES, error.message, false);
  }
  const { error } = await db.from("shop_countries").update({ currency, usd_rate: rate, enabled: form.get("enabled") === "on" }).eq("code", code);
  finish(COUNTRIES, error ? error.message : changed ? "Saved. Special prices for this country were cleared because the currency changed." : "Saved", !error);
}

export async function addCountry(form: FormData) {
  await requireAdmin();
  const country = SUPPORTED_COUNTRIES.find((c) => c.code === str(form, "code", 2));
  if (!country) finish(COUNTRIES, "Choose a country", false);
  const { error } = await createAdminClient().from("shop_countries").insert(country);
  finish(COUNTRIES, error ? error.message : `${country.name} added. Check shipping to open it.`, !error);
}

export async function connectUpdates() {
  await requireAdmin();
  const secret = process.env.PRINTFUL_WEBHOOK_SECRET?.trim() ?? "";
  if (secret.length < 24) finish(COUNTRIES, "Set PRINTFUL_WEBHOOK_SECRET in Vercel first (24 or more letters and numbers)", false);
  let failure: string | null = null;
  try {
    await registerWebhook(`${getSiteUrlFromEnv()}/api/shop/printful/${encodeURIComponent(secret)}`);
  } catch (err) {
    failure = err instanceof Error ? err.message : "Printful did not accept it";
  }
  finish(COUNTRIES, failure ?? "Printful will now send shipping updates", !failure);
}

export async function orderAction(form: FormData) {
  await requireAdmin();
  const id = str(form, "order_id");
  if (!UUID.test(id)) finish("/admin/shop/orders", "Unknown order", false);
  const path = `/admin/shop/orders/${id}`;
  let problem: string | null = null;
  let done = "Done";
  try {
    switch (str(form, "do")) {
      case "cancel":
        problem = await cancelOrder(id);
        done = "Canceled. The customer has not been refunded yet.";
        break;
      case "cancel_refund":
        problem = (await cancelOrder(id)) ?? (await refundOrder(id));
        done = "Canceled and refunded";
        break;
      case "refund":
        problem = await refundOrder(id);
        done = "Refunded";
        break;
      case "retry":
        await submitOrder(id, { force: true });
        await processOrder(id);
        done = "Sent to Printful again. Check the status below.";
        break;
      case "sync":
        await syncOrder(id);
        done = "Updated from Printful";
        break;
      default:
        problem = "Unknown action";
    }
  } catch (err) {
    problem = err instanceof Error ? err.message : "That did not work";
  }
  finish(path, problem ?? done, !problem);
}
