import type { ShopAddress } from "@/lib/shop/types";

export const NEEDS_STATE = new Set(["US", "CA", "AU", "MX"]);
export const NEEDS_ZIP = new Set(["US", "CA", "AU", "MX", "GB", "DE", "FR", "ES", "IT", "NL"]);

export const US_STATES: [string, string][] = "AL Alabama|AK Alaska|AZ Arizona|AR Arkansas|CA California|CO Colorado|CT Connecticut|DE Delaware|DC District of Columbia|FL Florida|GA Georgia|HI Hawaii|ID Idaho|IL Illinois|IN Indiana|IA Iowa|KS Kansas|KY Kentucky|LA Louisiana|ME Maine|MD Maryland|MA Massachusetts|MI Michigan|MN Minnesota|MS Mississippi|MO Missouri|MT Montana|NE Nebraska|NV Nevada|NH New Hampshire|NJ New Jersey|NM New Mexico|NY New York|NC North Carolina|ND North Dakota|OH Ohio|OK Oklahoma|OR Oregon|PA Pennsylvania|PR Puerto Rico|RI Rhode Island|SC South Carolina|SD South Dakota|TN Tennessee|TX Texas|UT Utah|VT Vermont|VA Virginia|WA Washington|WV West Virginia|WI Wisconsin|WY Wyoming"
  .split("|")
  .map((s) => [s.slice(0, 2), s.slice(3)]);

const text = (v: unknown, max: number) =>
  typeof v === "string" ? v.replace(/[\u0000-\u001f<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, max) : "";

export type AddressField = "email" | "name" | "address1" | "city" | "state" | "zip" | "phone" | "country";

/** Cleans what the customer typed and lists the fields that still need fixing. */
export function parseAddress(raw: unknown): { address: ShopAddress; email: string; invalid: AddressField[] } {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const country = text(r.country, 2).toUpperCase();
  const address: ShopAddress = {
    name: text(r.name, 80),
    address1: text(r.address1, 120),
    address2: text(r.address2, 120),
    city: text(r.city, 80),
    state: text(r.state, 60),
    zip: text(r.zip, 16),
    country,
    phone: text(r.phone, 24),
  };
  const email = text(r.email, 200).toLowerCase();
  const invalid: AddressField[] = [];
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) invalid.push("email");
  if (address.name.length < 2) invalid.push("name");
  if (address.address1.length < 3) invalid.push("address1");
  if (address.city.length < 2) invalid.push("city");
  if (!/^[A-Z]{2}$/.test(country)) invalid.push("country");
  if (country === "US") {
    address.state = address.state.toUpperCase();
    if (!US_STATES.some(([code]) => code === address.state)) invalid.push("state");
    if (!/^\d{5}(-\d{4})?$/.test(address.zip)) invalid.push("zip");
  } else {
    if (NEEDS_STATE.has(country) && address.state.length < 2) invalid.push("state");
    if (NEEDS_ZIP.has(country) && address.zip.length < 3) invalid.push("zip");
    // Couriers abroad call before they deliver.
    if (address.phone.replace(/\D/g, "").length < 7) invalid.push("phone");
  }
  return { address, email, invalid };
}
