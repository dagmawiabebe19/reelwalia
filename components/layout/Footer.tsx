import Link from "next/link";
import { LanguagePicker } from "@/components/layout/LanguagePicker";
import { ReelWaliaLogo } from "@/components/brand/ReelWaliaLogo";
import { shopIsOpen } from "@/lib/shop/config";
import { useT } from "#i18n";

export function Footer() {
  const tr = useT();
  return (
    <footer className="border-t border-white/[0.06] bg-black pb-[max(2.5rem,env(safe-area-inset-bottom))] pt-14 sm:pt-16">
      <div className="mx-auto flex max-w-7xl flex-col items-center px-4 sm:px-6">
        <ReelWaliaLogo variant="stacked" scale="footer" />

        <nav className="mt-10 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-sm text-zinc-400">
          <Link
            href="/submit"
            className="transition duration-200 hover:text-white"
          >
            {tr("Submit Your Project")}
          </Link>
          <span className="text-zinc-600" aria-hidden>
            •
          </span>
          <Link
            href="/pricing"
            className="transition duration-200 hover:text-white"
          >
            {tr("Pricing")}
          </Link>
          <span className="text-zinc-600" aria-hidden>
            •
          </span>
          <Link
            href="/games"
            className="transition duration-200 hover:text-white"
          >
            {tr("Games")}
          </Link>
          <span className="text-zinc-600" aria-hidden>
            •
          </span>
          {shopIsOpen() && (
            <>
              <Link href="/shop" className="transition duration-200 hover:text-white">
                {tr("Shop")}
              </Link>
              <span className="text-zinc-600" aria-hidden>
                •
              </span>
            </>
          )}
          <Link
            href="/ads"
            className="transition duration-200 hover:text-white"
          >
            {tr("Advertisements")}
          </Link>
          <span className="text-zinc-600" aria-hidden>
            •
          </span>
          <Link
            href="/privacy"
            className="transition duration-200 hover:text-white"
          >
            {tr("Privacy Policy")}
          </Link>
          <span className="text-zinc-600" aria-hidden>
            •
          </span>
          <Link
            href="/terms"
            className="transition duration-200 hover:text-white"
          >
            {tr("Terms of Service")}
          </Link>
        </nav>

        <LanguagePicker className="mt-6 w-52" />

        <p className="mt-6 text-center text-xs text-zinc-400">
          {tr("Many ReelWalia series are made with AI. Look for the label on each series page.")}
        </p>
        <p className="mt-2 text-xs text-zinc-500">
          {tr("© 2026 Walia Studios LLC. All rights reserved.")}
        </p>
      </div>
    </footer>
  );
}
