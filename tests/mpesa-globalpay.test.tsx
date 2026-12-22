import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import {
  isProviderUsable,
  paywallProviderState,
  resolveInitialProvider,
} from "@/lib/paywall/provider-state";
import { PaywallProviderPicker } from "@/components/paywall/PaywallProviderPicker";
import { MpesaGlobalPayStep } from "@/components/paywall/MpesaGlobalPayStep";
import { MPESA_GLOBALPAY_HINT } from "@/lib/stripe/checkout-hints";
import { isMpesaConfigured, isMpesaEnabled } from "@/lib/payments/mpesa/config";
import { POST as mpesaCheckout } from "@/app/api/mpesa/checkout/route";

const noop = () => {};

describe("dLocal M-Pesa stays dormant when MPESA_ENABLED is off", () => {
  const env = { ...process.env };
  afterEach(() => {
    process.env = { ...env };
  });

  it("isMpesaEnabled / isMpesaConfigured are false when unset", () => {
    delete process.env.MPESA_ENABLED;
    delete process.env.DLOCALGO_API_KEY;
    delete process.env.DLOCALGO_SECRET_KEY;
    expect(isMpesaEnabled()).toBe(false);
    expect(isMpesaConfigured()).toBe(false);
  });

  it("isMpesaEnabled is false for false/0", () => {
    process.env.MPESA_ENABLED = "false";
    expect(isMpesaEnabled()).toBe(false);
    process.env.MPESA_ENABLED = "0";
    expect(isMpesaEnabled()).toBe(false);
  });

  it("POST /api/mpesa/checkout refuses when disabled", async () => {
    delete process.env.MPESA_ENABLED;
    const res = await mpesaCheckout(
      new Request("https://example.test/api/mpesa/checkout", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ plan: "7d" }),
      })
    );
    expect(res.status).toBe(503);
    const json = (await res.json()) as { code?: string };
    expect(json.code).toBe("provider_unavailable");
  });
});

describe("Kenya GlobalPay paywall (independent of MPESA_ENABLED)", () => {
  it("Kenya: M-Pesa first, card second; mpesa usable when Stripe is on even if dLocal mpesa=false", () => {
    const availability = { stripe: true, chapa: false, mpesa: false };
    expect(isProviderUsable("mpesa", availability)).toBe(true);
    expect(resolveInitialProvider("mpesa", availability, "KE")).toBe("mpesa");

    const state = paywallProviderState({
      availability,
      selected: "mpesa",
      country: "KE",
    });
    expect(state.tabs.map((t) => t.id)).toEqual(["mpesa", "stripe"]);
    expect(state.tabs[0]?.disabled).toBe(false);
    expect(state.selected).toBe("mpesa");

    const html = renderToStaticMarkup(
      <PaywallProviderPicker heading="Pay with" tabs={state.tabs} selected={state.selected} onSelect={noop} />
    );
    expect(html).toContain("M-Pesa");
    expect(html).toContain("Pay with card");
    expect(html.indexOf("M-Pesa")).toBeLessThan(html.indexOf("Pay with card"));
  });

  it("Ethiopia: telebirr stays first, and M-Pesa is a visible tab", () => {
    const state = paywallProviderState({
      availability: { stripe: true, chapa: true, mpesa: false },
      selected: "telebirr",
      country: "ET",
    });
    expect(state.tabs.map((t) => t.id)).toEqual(["telebirr", "stripe", "chapa", "mpesa"]);
    expect(state.selected).toBe("telebirr");
    expect(state.tabs.find((t) => t.id === "mpesa")?.disabled).toBe(false);
  });

  it("everyone else sees M-Pesa as a paywall tab next to card and Telebirr", () => {
    const state = paywallProviderState({
      availability: { stripe: true, chapa: true, mpesa: false },
      selected: "stripe",
      country: "US",
    });
    expect(state.tabs.map((t) => t.id)).toEqual(["stripe", "chapa", "telebirr", "mpesa"]);
    expect(state.selected).toBe("stripe");
    expect(state.tabs.find((t) => t.id === "mpesa")?.disabled).toBe(false);

    const html = renderToStaticMarkup(
      <PaywallProviderPicker heading="Pay with" tabs={state.tabs} selected={state.selected} onSelect={noop} />
    );
    expect(html).toContain("M-Pesa");
    expect(html).toContain("Telebirr");
    expect(html).toContain("Pay with card");
    expect(html).not.toContain("In Kenya? Pay with M-Pesa");
  });

  it("GlobalPay step copy matches product requirements", () => {
    const html = renderToStaticMarkup(
      <MpesaGlobalPayStep
        plan="1month"
        loading={false}
        error={null}
        onContinue={noop}
        onBack={noop}
      />
    );
    expect(html).toContain("Pay with your M-Pesa balance");
    expect(html).toContain("Open the M-Pesa app and find GlobalPay");
    expect(html).toContain("Continue to payment");
    expect(html).toContain("Back");
    expect(html).toContain("CVV expires after 30 minutes");
    expect(html).toContain("3.5% currency markup");
    expect(html).toContain("Renews automatically until you cancel");
    expect(html).not.toMatch(/visa\.com|safaricom\.co|mpesa\.com/i);
  });

  it("payment hint constant is stable for Stripe metadata", () => {
    expect(MPESA_GLOBALPAY_HINT).toBe("mpesa_globalpay");
  });
});
