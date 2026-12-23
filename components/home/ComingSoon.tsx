import { ReelWaliaLogo } from "@/components/brand/ReelWaliaLogo";
import { useT } from "#i18n";

interface ComingSoonProps {
  message?: string;
}

export function ComingSoon({
  message = "New vertical dramas are on the way. Check back soon.",
}: ComingSoonProps) {
  const tr = useT();
  return (
    <div className="flex min-h-[40vh] flex-col items-center justify-center rounded-xl border border-white/[0.08] px-6 py-16 text-center">
      <ReelWaliaLogo variant="stacked" scale="auth" />
      <p className="mt-8 font-display text-2xl uppercase tracking-wide text-white sm:mt-10 sm:text-3xl">
        {tr("Coming Soon")}
      </p>
      <p className="rw-body mt-4 max-w-md">{tr.maybe(message)}</p>
    </div>
  );
}
