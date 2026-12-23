import Link from "next/link";
import { ReelWaliaLogo } from "@/components/brand/ReelWaliaLogo";

export function Footer() {
  return (
    <footer className="border-t border-white/[0.06] bg-black pb-[max(2.5rem,env(safe-area-inset-bottom))] pt-14 sm:pt-16">
      <div className="mx-auto flex max-w-7xl flex-col items-center px-4 sm:px-6">
        <ReelWaliaLogo variant="stacked" scale="footer" />

        <nav className="mt-10 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-sm text-zinc-400">
          <Link
            href="/submit"
            className="transition duration-200 hover:text-white"
          >
            Submit Your Project
          </Link>
          <span className="text-zinc-600" aria-hidden>
            •
          </span>
          <Link
            href="/ads"
            className="transition duration-200 hover:text-white"
          >
            Advertisements
          </Link>
          <span className="text-zinc-600" aria-hidden>
            •
          </span>
          <Link
            href="/privacy"
            className="transition duration-200 hover:text-white"
          >
            Privacy Policy
          </Link>
          <span className="text-zinc-600" aria-hidden>
            •
          </span>
          <Link
            href="/terms"
            className="transition duration-200 hover:text-white"
          >
            Terms of Service
          </Link>
        </nav>

        <p className="mt-6 text-center text-xs text-zinc-400">
          Many ReelWalia series are made with AI. Look for the label on each series page.
        </p>
        <p className="mt-2 text-xs text-zinc-500">
          &copy; 2026 Walia Studios LLC. All rights reserved.
        </p>
      </div>
    </footer>
  );
}
