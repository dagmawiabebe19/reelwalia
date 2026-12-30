import type { ShopOrder } from "@/lib/shop/types";

const LABELS: Record<ShopOrder["status"], [string, string]> = {
  pending: ["Not paid yet", "zinc"],
  expired: ["Not paid", "zinc"],
  paid: ["Paid, sending to print", "amber"],
  in_production: ["Being made", "sky"],
  on_hold: ["On hold", "amber"],
  partially_shipped: ["Partly shipped", "sky"],
  shipped: ["Shipped", "green"],
  canceled: ["Canceled", "red"],
  failed: ["Failed", "red"],
};

const TONES: Record<string, string> = {
  zinc: "rw-admin-pill-zinc",
  amber: "rw-admin-pill-amber",
  sky: "rw-admin-pill-sky",
  green: "rw-admin-pill-green",
  red: "rw-admin-pill-red",
};

export function OrderPill({ order }: { order: Pick<ShopOrder, "status" | "payment_status"> }) {
  const [label, tone] = LABELS[order.status];
  const refund = order.payment_status === "refunded" ? "Refunded" : order.payment_status === "partially_refunded" ? "Partly refunded" : null;
  return (
    <span className="inline-flex flex-wrap gap-1.5">
      <span className={TONES[tone]}>{label}</span>
      {refund && <span className={TONES.zinc}>{refund}</span>}
    </span>
  );
}
