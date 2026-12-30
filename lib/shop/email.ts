import "server-only";

import { escapeHtml } from "@/lib/escape-html";
import { LOCALE_TAGS, parseLocale } from "@/lib/i18n/config";
import { MESSAGES } from "@/lib/i18n/messages";
import { createTranslator } from "@/lib/i18n/translate";
import { SHOP_CONTACT } from "@/lib/shop/contact";
import { formatMoney } from "@/lib/shop/pricing";
import type { ShopOrderWithItems } from "@/lib/shop/types";
import { getSiteUrlFromEnv } from "@/lib/site-url";



export function emailConfigured(): boolean {
  return Boolean(process.env.RESEND_API_KEY && process.env.RESEND_FROM_EMAIL);
}

async function send(to: string, subject: string, html: string, key: string): Promise<boolean> {
  if (!emailConfigured()) return false;
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
        "Content-Type": "application/json",
        // Resend drops a repeat of the same key, so a retry never emails twice.
        "Idempotency-Key": key,
      },
      body: JSON.stringify({ from: process.env.RESEND_FROM_EMAIL, to: [to], reply_to: SHOP_CONTACT, subject, html }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) console.error("[shop] email rejected:", res.status);
    return res.ok;
  } catch {
    console.error("[shop] email could not be sent");
    return false;
  }
}

function context(order: ShopOrderWithItems) {
  const locale = parseLocale(order.locale) ?? "en";
  const tr = createTranslator(locale, MESSAGES[locale] ?? {});
  return { tr, money: (c: number) => formatMoney(c, order.currency, LOCALE_TAGS[locale]), url: `${getSiteUrlFromEnv()}/shop/orders/${order.token}` };
}

function layout(title: string, intro: string, body: string, button: string, url: string): string {
  return `<div style="background:#000;padding:32px 16px;font-family:Inter,Helvetica,Arial,sans-serif;color:#fff"><div style="max-width:520px;margin:0 auto">
<p style="margin:0 0 28px;font-weight:800;letter-spacing:.04em;font-size:20px">REEL <span style="color:#F5A524">WALIA</span></p>
<h1 style="margin:0 0 10px;font-size:26px;line-height:1.2">${escapeHtml(title)}</h1>
<p style="margin:0 0 24px;color:#d4d4d8;font-size:16px;line-height:1.5">${escapeHtml(intro)}</p>${body}
<a href="${escapeHtml(url)}" style="display:inline-block;margin-top:24px;background:#fff;color:#000;text-decoration:none;padding:14px 22px;border-radius:8px;font-weight:700;font-size:15px">${escapeHtml(button)}</a>
<p style="margin:32px 0 0;color:#a1a1aa;font-size:13px">${SHOP_CONTACT}</p></div></div>`;
}

export async function sendOrderConfirmation(order: ShopOrderWithItems): Promise<boolean> {
  const { tr, money, url } = context(order);
  const row = (l: string, r: string) =>
    `<tr><td style="padding:8px 0;border-top:1px solid #27272a">${escapeHtml(l)}</td><td align="right" style="padding:8px 0;border-top:1px solid #27272a">${escapeHtml(r)}</td></tr>`;
  const rows = [
    ...order.items.map((i) => row(`${i.quantity} × ${tr.maybe(i.name)} (${tr.maybe(i.size)})`, money(i.unit_price_cents * i.quantity))),
    row(tr("Shipping"), money(order.shipping_cents)),
    ...(order.tax_cents ? [row(tr("Tax"), money(order.tax_cents))] : []),
    row(tr("Total"), money(order.total_cents)),
  ].join("");
  return send(
    order.email,
    tr("Order {0} confirmed", [`RW${order.number}`]),
    layout(
      tr("Thank you for your order"),
      tr("We are getting it printed. You will get another email with tracking when it ships."),
      `<table width="100%" style="border-collapse:collapse;font-size:15px;color:#fff">${rows}</table>`,
      tr("View your order"),
      url
    ),
    `shop-confirm-${order.id}`
  );
}

export async function sendShippedEmail(order: ShopOrderWithItems): Promise<boolean> {
  const { tr, url } = context(order);
  const tracked = order.shipments.filter((s) => s.tracking_url || s.tracking_number);
  const list = tracked
    .map((s) => {
      const label = escapeHtml(`${s.carrier} ${s.tracking_number}`.trim());
      return `<p style="margin:0 0 8px;font-size:15px">${s.tracking_url ? `<a href="${escapeHtml(s.tracking_url)}" style="color:#fff">${label}</a>` : label}</p>`;
    })
    .join("");
  return send(
    order.email,
    tr("Order {0} is on its way", [`RW${order.number}`]),
    layout(tr("Your order is on its way"), tr("Tracking can take a day or two to start updating."), list, tr("View your order"), url),
    `shop-shipped-${order.id}-${tracked.length}`
  );
}
