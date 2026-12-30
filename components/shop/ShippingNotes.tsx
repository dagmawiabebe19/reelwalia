import { useT } from "#i18n";
import { SHOP_CONTACT } from "@/lib/shop/contact";

export function ShippingNotes({ shipsTo }: { shipsTo: string[] }) {
  const tr = useT();
  const rows: [string, string][] = [
    [
      tr("Shipping"),
      shipsTo.length
        ? tr("We ship to {0}. You see the exact shipping price before you pay.", [shipsTo.join(", ")])
        : tr("Shipping countries will be listed here soon."),
    ],
    [tr("Made to order"), tr("Each piece is made after you order it. Making it takes 2 to 5 business days, then it ships.")],
    [
      tr("Returns"),
      tr("Arrived damaged, wrong or not at all? Email {0} within 30 days and we will replace or refund it. Because each piece is made for you, we cannot take back a wrong size.", [SHOP_CONTACT]),
    ],
    [tr("Customs"), tr("Outside the United States, your country may charge import tax on delivery. That is not included in our price.")],
  ];
  return (
    <dl className="grid gap-x-10 gap-y-8 sm:grid-cols-2">
      {rows.map(([title, text]) => (
        <div key={title}>
          <dt className="text-lg font-semibold">{title}</dt>
          <dd className="mt-2 max-w-prose text-base leading-relaxed text-zinc-300">{text}</dd>
        </div>
      ))}
    </dl>
  );
}
