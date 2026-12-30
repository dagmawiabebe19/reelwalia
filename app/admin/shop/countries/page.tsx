import { addCountry, checkShipping, connectUpdates, saveCountry } from "@/app/admin/shop/actions";
import { AdminPageHeader } from "@/components/admin/admin-ui";
import { ActionButton } from "@/components/admin/shop/ActionButton";
import { Notice, NotReady, type NoticeParams } from "@/components/admin/shop/Notice";
import { requireAdmin } from "@/lib/admin";
import { loadCountries } from "@/lib/shop/catalog";
import { printfulConfigured, shopIsOpen } from "@/lib/shop/config";
import { SUPPORTED_COUNTRIES } from "@/lib/shop/countries";
import { emailConfigured } from "@/lib/shop/email";
import { SHOP_CURRENCIES } from "@/lib/shop/pricing";
import { webhookUrl } from "@/lib/shop/printful";

export const maxDuration = 60;

const box = "h-11 rounded-lg border border-white/20 bg-zinc-950 px-3 text-base text-white";

export default async function AdminShopCountriesPage({ searchParams }: { searchParams: NoticeParams }) {
  await requireAdmin();
  const countries = await loadCountries();
  if (!countries.length) return <NotReady />;
  const connected = printfulConfigured();
  const updates = connected ? await webhookUrl().then((u) => Boolean(u?.includes("/api/shop/printful/")), () => false) : false;
  const steps: [boolean, string, string][] = [
    [connected, "Printful connected", "Add PRINTFUL_API_TOKEN in Vercel, then redeploy"],
    [countries.some((c) => c.enabled && c.confirmed_at), "At least one country confirmed", "Press Check shipping below. If the shop is visible, customers can buy as soon as one country is confirmed"],
    [updates, "Printful sends shipping updates", "Set PRINTFUL_WEBHOOK_SECRET in Vercel, then press Connect updates. Without it, tracking still updates once an hour"],
    [emailConfigured(), "Order emails", "Add RESEND_API_KEY and RESEND_FROM_EMAIL in Vercel. Without them customers only get Stripe’s receipt and their order page"],
    [process.env.SHOP_STRIPE_TAX === "1", "Sales tax collected by Stripe", "Ask your accountant first, then set SHOP_STRIPE_TAX=1 in Vercel"],
    [shopIsOpen(), "Shop visible to everyone", "Set SHOP_ENABLED=1 in Vercel. Until then only you can see it"],
  ];
  return (
    <div>
      <AdminPageHeader title="Countries and setup" />
      <Notice params={searchParams} />
      <ul className="rw-admin-panel space-y-3 text-base">
        {steps.map(([ok, label, todo]) => (
          <li key={label} className="flex flex-wrap gap-x-3">
            <span className={ok ? "rw-admin-pill-green" : "rw-admin-pill-amber"}>{ok ? "Done" : "To do"}</span>
            <span className="font-semibold">{label}</span>
            {!ok && <span className="text-zinc-300">{todo}</span>}
          </li>
        ))}
      </ul>
      {connected && !updates && <form action={connectUpdates} className="mt-3"><ActionButton>Connect updates</ActionButton></form>}

      <h2 className="mb-3 mt-10 text-xl font-bold">Countries</h2>
      <p className="mb-4 text-base text-zinc-300">Customers can only order to a country that is on and that Printful has confirmed with a live price.</p>
      <ul className="space-y-4">
        {countries.map((c) => (
          <li key={c.code} className="rw-admin-panel">
            <div className="flex flex-wrap items-center gap-3">
              <h3 className="text-lg font-bold">{c.name}</h3>
              <span className={c.enabled && c.confirmed_at ? "rw-admin-pill-green" : "rw-admin-pill-zinc"}>{!c.enabled ? "Off" : c.confirmed_at ? "Confirmed" : "Not confirmed"}</span>
              {c.shipping_check && (
                <span className="text-sm text-zinc-300">
                  {c.shipping_check.ok ? `Checked ${new Date(c.shipping_check.at).toLocaleDateString("en-US")}${c.shipping_check.maxDays ? `, ${c.shipping_check.minDays} to ${c.shipping_check.maxDays} days` : ""}` : c.shipping_check.error}
                </span>
              )}
            </div>
            <div className="mt-4 flex flex-wrap items-end gap-3">
              <form key={`${c.currency}${c.usd_rate}${c.enabled}`} action={saveCountry} className="flex flex-wrap items-end gap-3 text-sm">
                <input type="hidden" name="code" value={c.code} />
                <label className="flex min-h-11 items-center gap-2 text-base"><input type="checkbox" name="enabled" defaultChecked={c.enabled} className="h-5 w-5" /> On</label>
                <label className="grid gap-1">Currency<select name="currency" defaultValue={c.currency} className={box}>{SHOP_CURRENCIES.map((x) => <option key={x}>{x}</option>)}</select></label>
                <label className="grid gap-1">Equals 1 US dollar<input name="usd_rate" inputMode="decimal" defaultValue={String(Number(c.usd_rate))} className={`${box} w-32`} /></label>
                <ActionButton>Save</ActionButton>
              </form>
              <form action={checkShipping}><input type="hidden" name="code" value={c.code} /><ActionButton primary>Check shipping</ActionButton></form>
            </div>
          </li>
        ))}
      </ul>
      <form action={addCountry} className="mt-6 flex flex-wrap items-end gap-3">
        <select name="code" aria-label="Country to add" className={box}>
          {SUPPORTED_COUNTRIES.filter((s) => !countries.some((c) => c.code === s.code)).map((s) => <option key={s.code} value={s.code}>{s.name}</option>)}
        </select>
        <ActionButton>Add country</ActionButton>
      </form>
    </div>
  );
}
