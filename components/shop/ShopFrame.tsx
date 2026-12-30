import Link from "next/link";
import { Footer } from "@/components/layout/Footer";
import { TopNav } from "@/components/layout/TopNav";
import { CartLink } from "@/components/shop/CartLink";
import { useT } from "#i18n";

export function ShopFrame({ preview, selling = true, children }: { preview?: boolean; selling?: boolean; children: React.ReactNode }) {
  const tr = useT();
  return (
    <div className="flex min-h-screen flex-col bg-black text-white">
      <TopNav />
      {preview && (
        <p className="bg-amber-300 px-4 py-2 text-center text-sm font-semibold text-black">
          Preview. Only you can see the shop until it is switched on. Orders placed here are real.
        </p>
      )}
      <div className="border-b border-white/[0.08]">
        <div className="mx-auto flex min-h-14 max-w-7xl items-center justify-between px-4 sm:px-6">
          <Link href="/shop" className="inline-flex min-h-11 items-center text-base font-semibold transition hover:text-zinc-300">{tr("Shop")}</Link>
          {selling && <CartLink />}
        </div>
      </div>
      <main className="flex-1">{children}</main>
      <Footer />
    </div>
  );
}
