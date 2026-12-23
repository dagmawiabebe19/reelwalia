import Link from "next/link";
import { ReelWaliaLogo } from "@/components/brand/ReelWaliaLogo";
import { useT } from "#i18n";

export default function NotFound() {
  const tr = useT();
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-black px-4 text-center">
      <ReelWaliaLogo variant="stacked" scale="auth" />
      <h1 className="mt-10 font-display text-3xl uppercase sm:text-4xl">{tr("Page not found")}</h1>
      <p className="mt-3 max-w-md text-sm text-gray-400">
        {tr("This episode or page doesn't exist. Head back home to keep watching.")}
      </p>
      <Link href="/" className="rw-btn-primary mt-8 px-6 py-2.5">
        {tr("Back to home")}
      </Link>
    </div>
  );
}
