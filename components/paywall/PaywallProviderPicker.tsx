import type { PaywallOption, ProviderTabState } from "@/lib/paywall/provider-state";

const PROVIDER_COPY: Record<PaywallOption, { title: string; caption: string }> = {
  stripe: { title: "Pay with card", caption: "International · USD" },
  chapa: { title: "Telebirr one-time", caption: "ETB via Chapa · no auto-renew" },
  mpesa: { title: "M-Pesa", caption: "GlobalPay · auto-renew" },
  telebirr: { title: "Pay with telebirr", caption: "Virtual Mastercard · auto-renew" },
};

function copyFor(id: PaywallOption, country: string | null | undefined, oneTime: boolean) {
  if (id === "telebirr" && country !== "ET") {
    return { title: "Pay with telebirr", caption: "telebirr (Ethiopia)" };
  }
  const copy = PROVIDER_COPY[id];
  return oneTime ? { ...copy, caption: copy.caption.replace(/ · auto-renew$/, "") } : copy;
}

export function PaywallProviderPicker({
  heading,
  tabs,
  selected,
  onSelect,
  country,
  oneTime = false,
}: {
  heading: string;
  tabs: ProviderTabState[];
  selected: PaywallOption | null;
  onSelect: (provider: PaywallOption) => void;
  country?: string | null;
  /** The chosen plan is a single payment, so nothing renews. */
  oneTime?: boolean;
}) {
  const cols =
    tabs.length === 3 ? "grid-cols-1 sm:grid-cols-3" : tabs.length >= 2 ? "grid-cols-2" : "grid-cols-1";
  return (
    <div className="mt-5">
      <p className="text-xs font-semibold uppercase tracking-widest text-zinc-500">{heading}</p>
      <div className={`mt-2 grid gap-2 ${cols}`} role="radiogroup" aria-label="Payment method">
        {tabs.map((tab) => {
          const active = !tab.disabled && selected === tab.id;
          const copy = copyFor(tab.id, country, oneTime);
          return (
            <button
              key={tab.id}
              type="button"
              role="radio"
              aria-checked={active}
              aria-disabled={tab.disabled || undefined}
              disabled={tab.disabled}
              data-provider={tab.id}
              onClick={() => {
                if (!tab.disabled) onSelect(tab.id);
              }}
              className={`min-h-[60px] rounded-xl border px-3 py-2.5 text-left transition ${
                tab.disabled
                  ? "cursor-not-allowed border-white/[0.06] opacity-45"
                  : active
                    ? "border-obsidian-red bg-obsidian-red/10 ring-2 ring-obsidian-red/80"
                    : "border-white/[0.12] hover:border-white/25"
              }`}
            >
              <span className="block text-sm font-extrabold leading-tight text-white">{copy.title}</span>
              <span className="mt-0.5 block text-[11px] font-medium text-zinc-400">
                {tab.note ?? copy.caption}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
