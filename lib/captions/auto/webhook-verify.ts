import { createHash, createPublicKey, verify } from "node:crypto";

const JWKS_URL = "https://rest.fal.ai/.well-known/jwks.json";
const JWKS_CACHE_MS = 24 * 60 * 60 * 1000;
const MAX_SKEW_SECONDS = 300;

interface JwkKey {
  x?: string;
}

let jwksCache: JwkKey[] | null = null;
let jwksCacheTime = 0;

function base64UrlToBuffer(value: string): Buffer {
  const padded = value.replace(/-/g, "+").replace(/_/g, "/");
  const pad = padded.length % 4 === 0 ? "" : "=".repeat(4 - (padded.length % 4));
  return Buffer.from(padded + pad, "base64");
}

function ed25519KeyFromRaw(raw: Buffer) {
  const prefix = Buffer.from("302a300506032b6570032100", "hex");
  return createPublicKey({
    key: Buffer.concat([prefix, raw]),
    format: "der",
    type: "spki",
  });
}

export async function fetchFalJwks(fetcher: typeof fetch = fetch): Promise<JwkKey[]> {
  const now = Date.now();
  if (jwksCache && now - jwksCacheTime < JWKS_CACHE_MS) return jwksCache;
  const response = await fetcher(JWKS_URL, { cache: "no-store" });
  if (!response.ok) throw new Error(`JWKS fetch failed: ${response.status}`);
  const body = (await response.json()) as { keys?: JwkKey[] };
  jwksCache = body.keys ?? [];
  jwksCacheTime = now;
  return jwksCache;
}

export function resetFalJwksCache() {
  jwksCache = null;
  jwksCacheTime = 0;
}

export function falWebhookMessage(params: {
  requestId: string;
  userId: string;
  timestamp: string;
  rawBody: Buffer;
}): Buffer {
  const bodyHash = createHash("sha256").update(params.rawBody).digest("hex");
  return Buffer.from(
    [params.requestId, params.userId, params.timestamp, bodyHash].join("\n"),
    "utf8"
  );
}

export async function verifyFalWebhookSignature(params: {
  requestId: string | null;
  userId: string | null;
  timestamp: string | null;
  signatureHex: string | null;
  rawBody: Buffer;
  nowSeconds?: number;
  keys?: JwkKey[];
}): Promise<boolean> {
  const { requestId, userId, timestamp, signatureHex, rawBody } = params;
  if (!requestId || !userId || !timestamp || !signatureHex) return false;

  const timestampInt = Number.parseInt(timestamp, 10);
  if (!Number.isFinite(timestampInt)) return false;
  const now = params.nowSeconds ?? Math.floor(Date.now() / 1000);
  if (Math.abs(now - timestampInt) > MAX_SKEW_SECONDS) return false;

  let signature: Buffer;
  try {
    signature = Buffer.from(signatureHex, "hex");
  } catch {
    return false;
  }
  if (!signature.length) return false;

  const message = falWebhookMessage({ requestId, userId, timestamp, rawBody });
  const keys = params.keys ?? (await fetchFalJwks());
  for (const key of keys) {
    if (!key.x) continue;
    try {
      const publicKey = ed25519KeyFromRaw(base64UrlToBuffer(key.x));
      if (verify(null, message, publicKey, signature)) return true;
    } catch {
      continue;
    }
  }
  return false;
}
