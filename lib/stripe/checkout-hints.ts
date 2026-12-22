/** Analytics / cancel-URL hint for Kenya M-Pesa GlobalPay → Stripe checkout. */
export const MPESA_GLOBALPAY_HINT = "mpesa_globalpay";

/** Analytics / cancel-URL hint for Ethiopia telebirr virtual Mastercard → Stripe checkout. */
export const TELEBIRR_MASTERCARD_HINT = "telebirr_mastercard";

export type StripePaymentHint = typeof MPESA_GLOBALPAY_HINT | typeof TELEBIRR_MASTERCARD_HINT;

/** Which wallet guide to reopen when the viewer cancels Stripe checkout. */
export type CheckoutRetryGuide = "mpesa" | "telebirr";

const RETRY_PARAM: Record<StripePaymentHint, { param: string; guide: CheckoutRetryGuide }> = {
  [MPESA_GLOBALPAY_HINT]: { param: "mpesa_retry", guide: "mpesa" },
  [TELEBIRR_MASTERCARD_HINT]: { param: "telebirr_retry", guide: "telebirr" },
};

export function parseStripePaymentHint(value: unknown): StripePaymentHint | null {
  return value === MPESA_GLOBALPAY_HINT || value === TELEBIRR_MASTERCARD_HINT ? value : null;
}

/** Query string appended to the cancel URL so the wallet guide reopens, or "". */
export function checkoutRetryQuery(hint: StripePaymentHint | null | undefined): string {
  return hint ? `?${RETRY_PARAM[hint].param}=1` : "";
}

export function readCheckoutRetryGuide(params: URLSearchParams): CheckoutRetryGuide | null {
  for (const { param, guide } of Object.values(RETRY_PARAM)) {
    if (params.get(param) === "1") return guide;
  }
  return null;
}
