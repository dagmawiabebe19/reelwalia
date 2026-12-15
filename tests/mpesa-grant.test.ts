import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeDb } from "./helpers/fake-supabase";
import { fulfillMpesaPayment } from "@/lib/payments/mpesa/fulfill";
import { verifyDlocalGoNotificationSignature } from "@/lib/payments/mpesa/signature";
import { POST as mpesaWebhook } from "@/app/api/mpesa/webhook/route";
import { computeMpesaPassWindow } from "@/lib/payments/access-rules";

const NOW = Date.parse("2026-10-01T12:00:00Z");
const DAY = 24 * 60 * 60 * 1000;
const USER = "11111111-1111-4111-8111-111111111111";
const API_KEY = "test-api-key";
const SECRET = "test-secret-key";

let db: FakeDb;
const retrieveMock = vi.fn();

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => db }));
vi.mock("@/lib/payments/mpesa/client", () => ({
  retrieveDlocalGoPayment: (id: string) => retrieveMock(id),
}));
vi.mock("@/lib/analytics/mpesa-ledger", () => ({
  recordMpesaRevenue: vi.fn(async () => undefined),
}));

function seedPayment(overrides: Record<string, unknown> = {}) {
  const id = (overrides.id as string) ?? db.nextId();
  db.tables.mpesa_payments.push({
    id,
    user_id: USER,
    plan_key: "7d",
    amount_kes: 100,
    provider_payment_id: "DP-1",
    status: "pending",
    episode_id: null,
    series_id: null,
    traffic_source: null,
    period_days: 7,
    ...overrides,
  });
  return id;
}

function paidRemote(id = "DP-1", amount = 100) {
  return {
    id,
    amount,
    currency: "KES",
    status: "PAID",
    order_id: undefined as string | undefined,
  };
}

function sign(body: string) {
  return (
    "V2-HMAC-SHA256, Signature: " +
    createHmac("sha256", SECRET).update(API_KEY + body, "utf8").digest("hex")
  );
}

describe("dLocal Go notification signature", () => {
  it("accepts a valid HMAC and rejects forgeries", () => {
    const body = '{"payment_id":"DP-283"}';
    expect(
      verifyDlocalGoNotificationSignature({
        authorizationHeader: sign(body),
        rawBody: body,
        apiKey: API_KEY,
        secretKey: SECRET,
      })
    ).toBe(true);
    expect(
      verifyDlocalGoNotificationSignature({
        authorizationHeader: sign(body),
        rawBody: '{"payment_id":"DP-999"}',
        apiKey: API_KEY,
        secretKey: SECRET,
      })
    ).toBe(false);
  });
});

describe("M-Pesa grant-once idempotency", () => {
  const env = { ...process.env };
  beforeEach(() => {
    db = new FakeDb(() => NOW);
    retrieveMock.mockReset();
    process.env.MPESA_ENABLED = "true";
    process.env.DLOCALGO_API_KEY = API_KEY;
    process.env.DLOCALGO_SECRET_KEY = SECRET;
    process.env.MPESA_PRICE_7D_KES = "100";
    process.env.MPESA_PRICE_30D_KES = "250";
    vi.spyOn(console, "info").mockImplementation(() => undefined);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });
  afterEach(() => {
    process.env = { ...env };
    vi.restoreAllMocks();
  });

  it("duplicate fulfill grants exactly once", async () => {
    const paymentId = seedPayment({ id: "pay-1", provider_payment_id: "DP-1" });
    retrieveMock.mockResolvedValue({ ...paidRemote("DP-1"), order_id: paymentId });

    const first = await fulfillMpesaPayment({ paymentId });
    const second = await fulfillMpesaPayment({ paymentId });

    expect(first).toMatchObject({ status: "success", granted: true });
    expect(second).toMatchObject({ status: "success", granted: false });
    expect(db.tables.access_passes).toHaveLength(1);
    expect(Date.parse(String(db.tables.access_passes[0]?.ends_at))).toBe(NOW + 7 * DAY);
  });

  it("wrong amount never grants", async () => {
    const paymentId = seedPayment({ id: "pay-cheap", amount_kes: 100, provider_payment_id: "DP-2" });
    retrieveMock.mockResolvedValue({ ...paidRemote("DP-2", 1), order_id: paymentId });

    const result = await fulfillMpesaPayment({ paymentId });
    expect(result.status).toBe("failed");
    expect(result.granted).toBe(false);
    expect(db.tables.access_passes).toHaveLength(0);
  });

  it("failed/rejected payment does not grant", async () => {
    const paymentId = seedPayment({ id: "pay-fail", provider_payment_id: "DP-3" });
    retrieveMock.mockResolvedValue({
      id: "DP-3",
      amount: 100,
      currency: "KES",
      status: "REJECTED",
      order_id: paymentId,
    });
    const result = await fulfillMpesaPayment({ paymentId });
    expect(result.status).toBe("failed");
    expect(db.tables.access_passes).toHaveLength(0);
  });

  it("forged webhook is rejected", async () => {
    const body = JSON.stringify({ payment_id: "DP-1" });
    const res = await mpesaWebhook(
      new Request("https://example.test/api/mpesa/webhook", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: "V2-HMAC-SHA256, Signature: deadbeef",
        },
        body,
      })
    );
    expect(res.status).toBe(401);
  });

  it("valid webhook fulfills and duplicate webhook does not double-grant", async () => {
    const paymentId = seedPayment({ id: "pay-wh", provider_payment_id: "DP-9" });
    retrieveMock.mockResolvedValue({ ...paidRemote("DP-9"), order_id: paymentId });
    const body = JSON.stringify({ payment_id: "DP-9" });
    const req = () =>
      new Request("https://example.test/api/mpesa/webhook", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: sign(body) },
        body,
      });

    expect((await mpesaWebhook(req())).status).toBe(200);
    expect((await mpesaWebhook(req())).status).toBe(200);
    expect(db.tables.access_passes).toHaveLength(1);
  });

  it("missed webhook recovered by fulfill via status poll path", async () => {
    const paymentId = seedPayment({ id: "pay-miss", provider_payment_id: "DP-10" });
    retrieveMock.mockResolvedValue({ ...paidRemote("DP-10"), order_id: paymentId });
    const result = await fulfillMpesaPayment({ paymentId });
    expect(result.granted).toBe(true);
    expect(db.tables.access_passes).toHaveLength(1);
  });

  it("early renewal stacks after the active pass end", () => {
    const window = computeMpesaPassWindow({
      activePassEndsAt: new Date(NOW + 3 * DAY).toISOString(),
      periodDays: 30,
      nowMs: NOW,
    });
    expect(window.startsAt.getTime()).toBe(NOW + 3 * DAY);
    expect(window.endsAt.getTime()).toBe(NOW + 33 * DAY);
  });

  it("MPESA_ENABLED=false skips table work", async () => {
    process.env.MPESA_ENABLED = "false";
    seedPayment({ id: "pay-off", provider_payment_id: "DP-off" });
    const result = await fulfillMpesaPayment({ paymentId: "pay-off" });
    expect(result.status).toBe("not_found");
  });
});
