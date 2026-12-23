import Link from "next/link";
import type { Metadata } from "next";
import { getT } from "@/lib/i18n/server";
import { ReelWaliaLogo } from "@/components/brand/ReelWaliaLogo";
import { Footer } from "@/components/layout/Footer";
import { TopNav } from "@/components/layout/TopNav";
import { useT } from "#i18n";

export function generateMetadata(): Metadata {
  const tr = getT();
  return {
    title: `${tr("Not authorized")} — ReelWalia`,
    description: tr("You do not have permission to access this area."),
  };
}

export default function NotAuthorizedPage() {
  const tr = useT();
  return (
    <div className="flex min-h-screen flex-col">
      <TopNav />
      <main className="mx-auto flex max-w-lg flex-1 flex-col items-center justify-center px-4 py-16 text-center">
        <ReelWaliaLogo variant="stacked" scale="auth" className="mx-auto" />
        <h1 className="mt-10 font-display text-3xl uppercase sm:text-4xl">{tr("Not authorized")}</h1>
        <p className="mt-3 text-sm text-gray-400">
          {tr("This area is for Walia Studios admins only. If you believe this is a mistake, contact support.")}
        </p>
        <Link href="/" className="rw-btn-primary mt-8 px-6 py-2.5">
          {tr("Back to home")}
        </Link>
      </main>
      <Footer />
    </div>
  );
}
