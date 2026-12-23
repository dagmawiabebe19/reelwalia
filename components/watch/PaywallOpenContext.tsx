"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { PaywallCatalogPoster } from "@/lib/paywall-catalog";
import type { PaymentAvailability, PaymentProvider } from "@/lib/payments/pricing";
import type { PaywallExperiment } from "@/lib/paywall/season-pass";
import type { MpesaPlanDisplay } from "@/lib/payments/mpesa/plans";

interface PaywallOpenContextValue {
  isPaywallOpen: boolean;
  setPaywallOpen: (open: boolean) => void;
  catalogPosters: PaywallCatalogPoster[];
  defaultPaymentProvider: PaymentProvider;
  paymentAvailability: PaymentAvailability;
  viewerCountry: string | null;
  mpesaPlans: MpesaPlanDisplay[];
  experiment: PaywallExperiment | null;
}

/** Outside a provider nothing server-side vouched for prepaid — offer card only. */
const FALLBACK_AVAILABILITY: PaymentAvailability = { stripe: true, chapa: false, mpesa: false };

const PaywallOpenContext = createContext<PaywallOpenContextValue | null>(null);

export function PaywallOpenProvider({
  children,
  catalogPosters = [],
  defaultPaymentProvider = "stripe",
  paymentAvailability = FALLBACK_AVAILABILITY,
  viewerCountry = null,
  mpesaPlans = [],
  experiment = null,
}: {
  children: ReactNode;
  catalogPosters?: PaywallCatalogPoster[];
  defaultPaymentProvider?: PaymentProvider;
  paymentAvailability?: PaymentAvailability;
  viewerCountry?: string | null;
  mpesaPlans?: MpesaPlanDisplay[];
  experiment?: PaywallExperiment | null;
}) {
  const openCountRef = useRef(0);
  const [isPaywallOpen, setIsPaywallOpen] = useState(false);

  const setPaywallOpen = useCallback((open: boolean) => {
    if (open) {
      openCountRef.current += 1;
    } else {
      openCountRef.current = Math.max(0, openCountRef.current - 1);
    }
    setIsPaywallOpen(openCountRef.current > 0);
  }, []);

  return (
    <PaywallOpenContext.Provider
      value={{
        isPaywallOpen,
        setPaywallOpen,
        catalogPosters,
        defaultPaymentProvider,
        paymentAvailability,
        viewerCountry,
        mpesaPlans,
        experiment,
      }}
    >
      {children}
    </PaywallOpenContext.Provider>
  );
}

export function usePaywallOpen() {
  const ctx = useContext(PaywallOpenContext);
  if (!ctx) {
    return {
      isPaywallOpen: false,
      setPaywallOpen: () => {},
      catalogPosters: [] as PaywallCatalogPoster[],
      defaultPaymentProvider: "stripe" as PaymentProvider,
      paymentAvailability: FALLBACK_AVAILABILITY,
      viewerCountry: null as string | null,
      mpesaPlans: [] as MpesaPlanDisplay[],
      experiment: null as PaywallExperiment | null,
    };
  }
  return ctx;
}

/** Sync a local paywall open state with the shared context. */
export function useSyncPaywallOpen(open: boolean) {
  const { setPaywallOpen } = usePaywallOpen();

  useEffect(() => {
    if (!open) return;
    setPaywallOpen(true);
    return () => setPaywallOpen(false);
  }, [open, setPaywallOpen]);
}
