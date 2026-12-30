"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { clearCart } from "@/components/shop/cart-store";

/** After payment: empty the cart, and check again shortly if the bank has not answered yet. */
export function AfterPayment({ paid }: { paid: boolean }) {
  const router = useRouter();
  useEffect(() => {
    if (paid) {
      clearCart();
      window.history.replaceState(null, "", window.location.pathname);
      return;
    }
    const timer = window.setTimeout(() => router.refresh(), 4000);
    return () => window.clearTimeout(timer);
  }, [paid, router]);
  return null;
}
