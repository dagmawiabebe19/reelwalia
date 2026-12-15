import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Verify dLocal Go notification signature.
 * Docs: https://docs.dlocalgo.com/integration-api/get-started/notifications
 *
 * Authorization: `V2-HMAC-SHA256, Signature: <hex>`
 * Message: API key + raw body
 * Key: secret key
 * Digest: lowercase hex HMAC-SHA256
 */
export function verifyDlocalGoNotificationSignature(input: {
  authorizationHeader: string | null | undefined;
  rawBody: string;
  apiKey: string;
  secretKey: string;
}): boolean {
  const header = input.authorizationHeader ?? "";
  const match = /Signature:\s*([0-9a-fA-F]+)/.exec(header);
  if (!match?.[1]) return false;
  const got = match[1].toLowerCase();
  const expected = createHmac("sha256", input.secretKey)
    .update(input.apiKey + input.rawBody, "utf8")
    .digest("hex");
  try {
    const a = Buffer.from(got, "utf8");
    const b = Buffer.from(expected, "utf8");
    return a.length === b.length && timingSafeEqual(a, b);
  } catch {
    return false;
  }
}
