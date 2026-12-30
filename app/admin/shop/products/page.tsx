import Link from "next/link";
import { addProduct } from "@/app/admin/shop/actions";
import { AdminPageHeader } from "@/components/admin/admin-ui";
import { ActionButton } from "@/components/admin/shop/ActionButton";
import { Notice, NotReady, type NoticeParams } from "@/components/admin/shop/Notice";
import { ProfitTable } from "@/components/admin/shop/ProfitTable";
import { requireAdmin } from "@/lib/admin";
import { loadCountries, loadProducts } from "@/lib/shop/catalog";

const input = "mt-1 h-11 w-full rounded-lg border border-white/20 bg-zinc-950 px-3 text-base text-white";

export default async function AdminShopProductsPage({ searchParams }: { searchParams: NoticeParams }) {
  await requireAdmin();
  const [products, countries] = await Promise.all([loadProducts({ includeHidden: true }), loadCountries()]);
  if (!products) return <NotReady />;
  return (
    <div>
      <AdminPageHeader title="Products and prices" subtitle="Profit is an estimate for one item. The customer pays shipping at Printful’s price." />
      <Notice params={searchParams} />
      <div className="space-y-10">
        {products.map((p) => (
          <section key={p.id}>
            <div className="mb-3 flex flex-wrap items-center gap-3">
              <h2 className="text-xl font-bold">{p.name}</h2>
              <span className={p.active ? "rw-admin-pill-green" : "rw-admin-pill-zinc"}>{p.active ? "On" : "Hidden"}</span>
              <Link href={`/admin/shop/products/${p.id}`} className="ml-auto inline-flex min-h-11 items-center rounded-lg border border-white/25 px-4 text-sm font-semibold hover:bg-white/10">Edit</Link>
            </div>
            <ProfitTable product={p} countries={countries.filter((c) => c.enabled)} />
          </section>
        ))}
      </div>
      <details className="rw-admin-panel mt-12">
        <summary className="cursor-pointer text-lg font-bold">Add a product</summary>
        <form action={addProduct} className="mt-4 grid gap-4 text-sm sm:grid-cols-2">
          <label>Name<input name="name" required className={input} /></label>
          <label>Price in US dollars<input name="price" required inputMode="decimal" className={input} /></label>
          <label>Printful product number<input name="printful_id" required inputMode="numeric" className={input} /></label>
          <label>Color, as Printful writes it<input name="color" required defaultValue="Black" className={input} /></label>
          <p className="text-zinc-400 sm:col-span-2">The number is in the product’s address in Printful’s catalog. Sizes and costs are copied from there. It stays hidden until you turn it on.</p>
          <div><ActionButton primary>Add product</ActionButton></div>
        </form>
      </details>
    </div>
  );
}
