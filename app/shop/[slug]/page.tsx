import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { BuyPanel } from "@/components/shop/BuyPanel";
import { Gallery } from "@/components/shop/Gallery";
import { GivesNote } from "@/components/shop/GivesNote";
import { ShippingNotes } from "@/components/shop/ShippingNotes";
import { ShopFrame } from "@/components/shop/ShopFrame";
import { getT, languageAlternates } from "@/lib/i18n/server";
import { loadProducts } from "@/lib/shop/catalog";
import { getShopAccess, shopIsOpen } from "@/lib/shop/config";
import { storeView } from "@/lib/shop/view";

type Props = { params: Promise<{ slug: string }> };

const find = async (slug: string) => (await loadProducts())?.find((p) => p.slug === slug) ?? null;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const product = shopIsOpen() ? await find(slug) : null;
  if (!product) return { title: "ReelWalia" };
  const tr = getT();
  const title = `${tr.maybe(product.name)} | ReelWalia`;
  const description = tr.maybe(product.description);
  return {
    title,
    description,
    alternates: languageAlternates(`/shop/${slug}`),
    openGraph: { title, description, url: `/shop/${slug}`, siteName: "ReelWalia", type: "website", images: product.images.slice(0, 1) },
  };
}

export default async function ShopProductPage({ params }: Props) {
  const access = await getShopAccess();
  if (access.mode === "closed") notFound();
  const product = await find((await params).slug);
  if (!product) notFound();
  const tr = getT();
  const view = await storeView(tr);
  const name = tr.maybe(product.name);

  return (
    <ShopFrame preview={access.mode === "preview"} selling={view.selling}>
      <div className="mx-auto grid max-w-7xl gap-8 px-4 py-6 sm:px-6 sm:py-10 lg:grid-cols-[1.15fr_1fr] lg:gap-16">
        {product.images.length > 0 && <Gallery images={product.images} name={name} />}
        <div className="lg:pt-4">
          <h1 className="text-balance text-3xl font-bold leading-tight sm:text-5xl">{name}</h1>
          <p className="mt-4 text-lg leading-relaxed text-zinc-300">{tr.maybe(product.description)}</p>
          <div className="mt-6">
            <BuyPanel options={view.options(product)} selling={view.selling} />
          </div>
          <ul className="mt-6 list-disc space-y-2 pl-5 text-base text-zinc-300 marker:text-zinc-600">
            {product.details.map((d) => (
              <li key={d}>{tr.maybe(d)}</li>
            ))}
          </ul>
          <GivesNote className="mt-8 border-t border-white/[0.08] pt-6" />
        </div>
      </div>
      <section className="border-t border-white/[0.08]">
        <div className="mx-auto max-w-7xl px-4 py-14 sm:px-6">
          <ShippingNotes shipsTo={view.shipsTo} />
        </div>
      </section>
    </ShopFrame>
  );
}
