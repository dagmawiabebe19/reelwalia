import { getT } from "@/lib/i18n/server";

/** The ReelWalia Gives promise. Keep the 50% and the meaning of "profit" true to what is actually paid out. */
export function GivesNote({ className = "" }: { className?: string }) {
  const tr = getT();
  return (
    <section aria-labelledby="reelwalia-gives" className={className}>
      <h2 id="reelwalia-gives" className="text-xl font-bold leading-tight sm:text-2xl">ReelWalia Gives</h2>
      <p className="mt-2 max-w-[60ch] text-lg leading-relaxed text-zinc-200">
        {tr("50% of the profit from our shop will go to ReelWalia Gives, our program to give children in Kenya socks and blankets.")}
      </p>
      <p className="mt-2 max-w-[60ch] text-base text-zinc-400">
        {tr("Profit is what is left after the costs of making, shipping and payment, and after refunds.")}
      </p>
    </section>
  );
}
