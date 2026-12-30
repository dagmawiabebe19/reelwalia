"use client";

import { useState } from "react";
import { PaywallModal } from "@/components/PaywallModal";
import { useT } from "#i18n";

export function PricingSubscribeButton({ isAuthenticated }: { isAuthenticated: boolean }) {
  const tr = useT();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="rw-btn-primary mt-6 w-full justify-center">
        {tr("Get Full Access")}
      </button>
      <PaywallModal open={open} onClose={() => setOpen(false)} isAuthenticated={isAuthenticated} />
    </>
  );
}
