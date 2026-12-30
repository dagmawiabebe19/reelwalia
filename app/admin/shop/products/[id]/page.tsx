import { notFound } from "next/navigation";
import { deleteProduct, refreshCosts, saveProduct } from "@/app/admin/shop/actions";
import { AdminPageHeader } from "@/components/admin/admin-ui";
import { ActionButton } from "@/components/admin/shop/ActionButton";
import { FileField } from "@/components/admin/shop/FileField";
import { Notice, type NoticeParams } from "@/components/admin/shop/Notice";
import { ProfitTable } from "@/components/admin/shop/ProfitTable";
import { requireAdmin } from "@/lib/admin";
import { loadCountries, loadProducts } from "@/lib/shop/catalog";
import { formatMoney } from "@/lib/shop/pricing";

const input = "mt-1 h-11 w-full rounded-lg border border-white/20 bg-zinc-950 px-3 text-base text-white";
const area = "mt-1 w-full rounded-lg border border-white/20 bg-zinc-950 p-3 text-base text-white";
const dollars = (c: number) => (c / 100).toFixed(2);

export default async function AdminShopProductPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: NoticeParams }) {
  await requireAdmin();
  const { id } = await params;
  const [products, countries] = await Promise.all([loadProducts({ includeHidden: true }), loadCountries()]);
  const p = products?.find((x) => x.id === id);
  if (!p) notFound();
  return (
    <div>
      <AdminPageHeader title={p.name} backHref="/admin/shop/products" backLabel="Products" />
      <Notice params={searchParams} />
      <ProfitTable product={p} countries={countries.filter((c) => c.enabled)} />
      {/* A new key after each save, so the boxes always show what is stored. */}
      <form key={JSON.stringify(p)} action={saveProduct} className="rw-admin-panel mt-6 grid gap-6 text-sm">
        <input type="hidden" name="id" value={p.id} />
        <label className="flex min-h-11 items-center gap-3 text-base font-semibold">
          <input type="checkbox" name="active" defaultChecked={p.active} className="h-5 w-5" /> Show in the shop
        </label>
        <div className="grid gap-4 sm:grid-cols-2">
          <label>Name<input name="name" required maxLength={80} defaultValue={p.name} className={input} /></label>
          <label>Price in US dollars<input name="price" required inputMode="decimal" defaultValue={dollars(p.base_price_cents)} className={input} /></label>
        </div>
        <label>Description<textarea name="description" rows={3} maxLength={600} defaultValue={p.description} className={area} /></label>
        <label>Details, one per line<textarea name="details" rows={4} defaultValue={p.details.join("\n")} className={area} /></label>
        <p className="text-zinc-400">New wording shows in English in every language until it is translated.</p>

        <fieldset>
          <legend className="text-base font-semibold">Sizes</legend>
          <div className="mt-2 space-y-2">
            {p.variants.map((v) => (
              <div key={v.id} className="flex flex-wrap items-center gap-x-6 gap-y-2 text-base">
                <label className="flex min-h-11 w-32 items-center gap-3"><input type="checkbox" name={`size_on_${v.id}`} defaultChecked={v.active} className="h-5 w-5" />{v.size}</label>
                <span className="w-32 text-zinc-300">Costs {formatMoney(v.cost_cents, "USD")}</span>
                <label className="flex items-center gap-2">Extra $<input name={`size_extra_${v.id}`} aria-label={`Extra price for ${v.size}`} inputMode="decimal" defaultValue={dollars(v.extra_price_cents)} className="h-11 w-24 rounded-lg border border-white/20 bg-zinc-950 px-3 text-white" /></label>
              </div>
            ))}
          </div>
        </fieldset>

        <fieldset>
          <legend className="text-base font-semibold">Special price by country</legend>
          <p className="mt-1 text-zinc-400">Leave empty to use the US dollar price.</p>
          <div className="mt-2 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {countries.map((c) => {
              const own = p.prices.find((x) => x.country_code === c.code)?.price_cents;
              return <label key={c.code}>{`${c.name} (${c.currency})`}<input name={`price_${c.code}`} inputMode="decimal" defaultValue={own ? dollars(own) : ""} className={input} /></label>;
            })}
          </div>
        </fieldset>

        <FileField name="images" label="Shop pictures" hint="The first is the main picture. The second shows on hover." initial={p.images} multiple />
        <FileField name="print_file" label="Print file" hint="Transparent PNG. This is what Printful prints. Past orders keep the old one." initial={p.print_files[0] ? [p.print_files[0].url] : []} />
        <details>
          <summary className="cursor-pointer text-base font-semibold">Printing options for Printful</summary>
          <textarea name="print_options" aria-label="Printing options" rows={4} defaultValue={JSON.stringify(p.print_options)} className={`${area} font-mono text-sm`} />
        </details>
        <div><ActionButton primary>Save</ActionButton></div>
      </form>
      <div className="mt-6 flex flex-wrap gap-3">
        <form action={refreshCosts}><input type="hidden" name="id" value={p.id} /><ActionButton>Update costs from Printful</ActionButton></form>
        <form action={deleteProduct}><input type="hidden" name="id" value={p.id} /><ActionButton danger confirm={`Remove ${p.name} for good? To take it off sale for now, hide it instead.`}>Remove product</ActionButton></form>
      </div>
    </div>
  );
}
