import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import { BuyPanel } from "@/components/shop/BuyPanel";
import { GivesNote } from "@/components/shop/GivesNote";
import { ShippingNotes } from "@/components/shop/ShippingNotes";
import { ShopFrame } from "@/components/shop/ShopFrame";
import { ShopImage } from "@/components/shop/ShopImage";
import { getT, languageAlternates } from "@/lib/i18n/server";
import { loadProducts } from "@/lib/shop/catalog";
import { getShopAccess } from "@/lib/shop/config";
import { storeView } from "@/lib/shop/view";

export function generateMetadata(): Metadata {
  const tr = getT();
  const title = `${tr("Shop")} | ReelWalia`;
  const description = tr("Official ReelWalia merchandise. Stories that move you.");
  const images = [{ url: "/shop/og.jpg", width: 1200, height: 630, alt: "ReelWalia" }];
  return {
    title,
    description,
    alternates: languageAlternates("/shop"),
    openGraph: { title, description, url: "/shop", siteName: "ReelWalia", type: "website", images },
    twitter: { card: "summary_large_image", title, description, images },
  };
}

export default async function ShopPage() {
  const access = await getShopAccess();
  if (access.mode === "closed") notFound();
  const tr = getT();
  const [products, view] = await Promise.all([loadProducts(), storeView(tr)]);

  return (
    <ShopFrame preview={access.mode === "preview"} selling={view.selling}>
      <section className="relative isolate overflow-hidden">
        <div className="relative mx-auto max-w-[1600px] sm:h-[min(74vh,700px)]">
          <div className="relative h-[min(50svh,400px)] sm:absolute sm:inset-0 sm:h-auto">
            <Image src="/shop/hero.webp" alt="" fill priority sizes="100vw" className="object-cover object-[76%_top] sm:object-[center_20%]" />
            <span aria-hidden className="absolute inset-0 bg-gradient-to-t from-black to-transparent to-25% sm:bg-gradient-to-r sm:via-black/40 sm:via-40% sm:to-70%" />
          </div>
          <div className="relative px-4 pb-4 pt-2 motion-safe:animate-subscribe-fade-in sm:absolute sm:inset-0 sm:flex sm:flex-col sm:justify-center sm:px-10 sm:py-0 lg:px-16">
            <h1 className="font-display sm:max-w-[9ch] text-6xl uppercase leading-[0.95] sm:text-7xl lg:text-8xl">{tr("Wear the Stories.")}</h1>
            <p className="mt-4 max-w-[34ch] text-lg text-zinc-200">{tr("Official ReelWalia merchandise. Stories that move you.")}</p>
            <a href="#products" className="mt-6 inline-flex min-h-12 w-fit items-center justify-center rounded-lg bg-white px-7 text-base font-bold text-black transition duration-150 hover:bg-zinc-200">
              {tr("Shop now")}
            </a>
          </div>
        </div>
      </section>

      <div className="border-y border-white/[0.08]">
        <GivesNote className="mx-auto max-w-7xl px-4 py-8 sm:px-6 sm:py-10" />
      </div>

      <div id="products" className="mx-auto max-w-7xl scroll-mt-28 space-y-16 px-4 py-14 sm:space-y-24 sm:px-6 sm:py-20">
        {!products?.length && <p className="text-lg text-zinc-300">{tr("Nothing in the shop right now. Please check back soon.")}</p>}
        {products?.map((p, i) => (
          <section key={p.id} aria-labelledby={`p-${p.slug}`} className="grid items-center gap-6 md:grid-cols-2 md:gap-12 lg:gap-20">
            <Link href={`/shop/${p.slug}`} className={`group relative block aspect-[4/5] overflow-hidden rounded-xl bg-zinc-900 md:aspect-square ${i % 2 ? "md:order-2" : ""}`}>
              {p.images[0] && (
                <ShopImage src={p.images[0]} alt={tr.maybe(p.name)} sizes="(min-width: 768px) 600px, 100vw" className={`object-cover transition duration-500 ${p.images[1] ? "group-hover:opacity-0" : ""}`} />
              )}
              {p.images[1] && (
                <ShopImage src={p.images[1]} alt="" sizes="(min-width: 768px) 600px, 100vw" className="object-cover opacity-0 transition duration-500 group-hover:opacity-100" />
              )}
            </Link>
            <div className="max-w-lg">
              <h2 id={`p-${p.slug}`} className="text-balance text-3xl font-bold leading-tight sm:text-4xl">
                <Link href={`/shop/${p.slug}`} className="hover:underline hover:underline-offset-8">{tr.maybe(p.name)}</Link>
              </h2>
              <p className="mt-3 text-lg leading-relaxed text-zinc-300">{tr.maybe(p.description)}</p>
              <div className="mt-6">
                <BuyPanel options={view.options(p)} selling={view.selling} />
              </div>
            </div>
          </section>
        ))}
      </div>

      <section className="border-t border-white/[0.08]">
        <div className="mx-auto max-w-7xl px-4 py-14 sm:px-6">
          <ShippingNotes shipsTo={view.shipsTo} />
        </div>
      </section>
    </ShopFrame>
  );
}
