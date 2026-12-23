/**
 * Social-proof copy for the top trust banner. No default: the banner stays
 * hidden unless a claim we can back up with data is configured.
 */
export const VIEWS_PROOF_LABEL = process.env.NEXT_PUBLIC_VIEWS_LABEL?.trim() || "";

export const VIEWS_PROOF_DISMISS_COOKIE = "rw_views_banner_dismissed";
