const BASE = "https://same-origin.invalid";

/**
 * Returns a same-site path, or "/" for anything that could leave the site.
 * Browsers read "/\evil.com", "/<tab>/evil.com" and "/..//evil.com" as another
 * host, so parse the value the way they do instead of checking its first characters.
 */
export function safeRedirectPath(next: string | null | undefined): string {
  if (!next || !next.startsWith("/")) return "/";
  try {
    const url = new URL(next, BASE);
    const path = `${url.pathname}${url.search}${url.hash}`;
    // The normalised path must still be same-site when it is resolved again.
    return url.origin === BASE && new URL(path, BASE).origin === BASE ? path : "/";
  } catch {
    return "/";
  }
}
