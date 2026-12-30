import { formatKes, type MpesaPlanDisplay, type MpesaPlanKey } from "@/lib/payments/mpesa/plans";
import { useT } from "#i18n";

function Radio({ checked }: { checked: boolean }) {
  return (
    <span
      className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border transition ${
        checked
          ? "border-brand-gold bg-brand-gold shadow-[0_0_10px_rgba(245,165,36,0.55)]"
          : "border-zinc-500"
      }`}
    >
      {checked && <span className="h-2 w-2 rounded-full bg-white" />}
    </span>
  );
}

export function MpesaPlanList({
  plans,
  selected,
  onSelect,
}: {
  plans: MpesaPlanDisplay[];
  selected: MpesaPlanKey;
  onSelect: (plan: MpesaPlanKey) => void;
}) {
  const tr = useT();
  if (plans.length === 0) {
    return (
      <p className="mt-4 text-sm text-zinc-400" role="status">
        {tr("M-Pesa plans are unavailable right now.")}
      </p>
    );
  }

  const featured = plans.find((p) => p.planKey === "30d") ?? plans[0]!;
  const others = plans.filter((p) => p.planKey !== featured.planKey);

  return (
    <div className="mt-4" role="radiogroup" aria-label={tr("M-Pesa plan")}>
      <div
        data-plan={featured.planKey}
        data-featured="true"
        className={`rounded-xl border transition duration-200 ${
          selected === featured.planKey
            ? "border-brand-gold/70 shadow-lg shadow-brand-gold/20 ring-2 ring-brand-gold/90"
            : "border-brand-gold/40"
        }`}
      >
        <div className="rounded-t-[0.65rem] border-b border-brand-gold-deep/40 bg-gradient-to-r from-brand-gold via-brand-gold-light to-brand-gold px-3 py-1.5 text-center text-[11px] font-extrabold uppercase tracking-[0.22em] text-brand-ink">
          {tr("Best value")}
        </div>
        <button
          type="button"
          role="radio"
          aria-checked={selected === featured.planKey}
          onClick={() => onSelect(featured.planKey)}
          className="flex w-full items-center gap-3 px-4 py-4 text-left transition hover:bg-white/[0.04]"
        >
          <Radio checked={selected === featured.planKey} />
          <div className="min-w-0 flex-1">
            <p className="font-display text-lg font-extrabold uppercase tracking-[0.12em] text-white">
              {tr.maybe(featured.label)}
            </p>
            <p className="mt-1 text-[11px] font-semibold uppercase tracking-wide text-zinc-400">
              {tr("One-time · no auto-renew")}
            </p>
          </div>
          <p className="font-display text-[1.5rem] font-extrabold text-white">
            {formatKes(featured.amountKes)}
          </p>
        </button>
      </div>

      <div className="mt-2 space-y-1.5">
        {others.map((p) => (
          <button
            key={p.planKey}
            type="button"
            role="radio"
            aria-checked={selected === p.planKey}
            data-plan={p.planKey}
            onClick={() => onSelect(p.planKey)}
            className={`flex w-full items-center gap-3 rounded-lg border px-3 py-2.5 text-left transition ${
              selected === p.planKey
                ? "border-brand-gold/70 bg-white/[0.04]"
                : "border-white/[0.06] hover:border-white/15"
            }`}
          >
            <Radio checked={selected === p.planKey} />
            <span className="min-w-0 flex-1 text-sm font-semibold uppercase tracking-[0.1em] text-zinc-300">
              {tr.maybe(p.label)}
            </span>
            <span className="text-sm font-bold text-white">{formatKes(p.amountKes)}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
