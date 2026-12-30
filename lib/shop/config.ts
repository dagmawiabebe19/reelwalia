import "server-only";

import { isAdminUserId } from "@/lib/admin-id";
import { createClient } from "@/lib/supabase/server";

export function printfulConfigured(): boolean {
  return Boolean(process.env.PRINTFUL_API_TOKEN?.trim());
}

/** Everyone can see the shop. Whether they can buy is a separate question: see canSell. */
export function shopIsOpen(): boolean {
  return process.env.SHOP_ENABLED === "1";
}

/** Payment and printing are both connected. A country must also be confirmed before anyone can buy. */
export function canSell(): boolean {
  return printfulConfigured() && Boolean(process.env.STRIPE_SECRET_KEY);
}

export type ShopAccess = { mode: "open" | "preview" | "closed"; userId: string | null; isAdmin: boolean };

/** Before launch only the admin can see the shop (and place a real sample order). */
export async function getShopAccess(): Promise<ShopAccess> {
  const { data } = await createClient().auth.getUser();
  const userId = data.user?.id ?? null;
  const isAdmin = isAdminUserId(userId);
  return { mode: shopIsOpen() ? "open" : isAdmin ? "preview" : "closed", userId, isAdmin };
}
