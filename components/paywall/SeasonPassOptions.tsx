import { SEASON_PASS_PRICE_LABEL } from "@/lib/paywall/season-pass";
import { formatUsd, getPlanDisplay } from "@/lib/stripe/plans";

/** The two choices in the season-pass paywall: this season once, or every show monthly. */
export function SeasonPassOptions({
  passSelected,
  onSelect,
}: {
  passSelected: boolean;
  onSelect: (pass: boolean) => void;
}) {
  const month = getPlanDisplay("1month");
  const options = [
    { pass: true, title: "Season 1", detail: "One payment. No renewal.", price: SEASON_PASS_PRICE_LABEL, unit: "once" },
    { pass: false, title: "All shows", detail: "Renews monthly. Cancel anytime.", price: formatUsd(month.amount), unit: "a month" },
  ];
  return (
    <div className="mt-5 space-y-2.5" role="radiogroup" aria-label="Plan">
      {options.map((option) => {
        const checked = option.pass === passSelected;
        return (
          <button
            key={option.title}
            type="button"
            role="radio"
            aria-checked={checked}
            data-plan={option.pass ? "season_pass" : "1month"}
            onClick={() => onSelect(option.pass)}
            className={`flex w-full items-center gap-3 rounded-xl border px-4 py-4 text-left transition ${
              checked ? "border-obsidian-red bg-white/[0.05]" : "border-white/15 hover:border-white/30"
            }`}
          >
            <span
              className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border ${
                checked ? "border-obsidian-red bg-obsidian-red" : "border-zinc-500"
              }`}
            >
              {checked && <span className="h-2 w-2 rounded-full bg-white" />}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-base font-bold text-white">{option.title}</span>
              <span className="mt-0.5 block text-sm text-zinc-400">{option.detail}</span>
            </span>
            <span className="shrink-0 text-right">
              <span className="block text-xl font-bold text-white">{option.price}</span>
              <span className="block text-xs text-zinc-400">{option.unit}</span>
            </span>
          </button>
        );
      })}
    </div>
  );
}
