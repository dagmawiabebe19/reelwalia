/**
 * New player rollout.
 *  - NEW_PLAYER_ENABLED=true turns it on for everyone (default off).
 *  - While off, the admin can preview it on the live site with `?player=new`;
 *    the choice sticks via a cookie until `?player=old`.
 *  - `?player=old` always shows the classic player on that request.
 */
export const PLAYER_PREVIEW_COOKIE = "rw_player_preview";
export type PlayerParam = "new" | "old" | null;

export function parsePlayerParam(value: string | string[] | null | undefined): PlayerParam {
  const raw = Array.isArray(value) ? value[0] : value;
  return raw === "new" || raw === "old" ? raw : null;
}

export function newPlayerEnvEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return (env.NEW_PLAYER_ENABLED ?? "").trim().toLowerCase() === "true";
}

export function decideNewPlayer(params: {
  envEnabled: boolean;
  param: PlayerParam;
  previewCookie: boolean;
  isAdmin: boolean;
}): boolean {
  if (params.param === "old") return false;
  if (params.envEnabled) return true;
  if (!params.isAdmin) return false;
  return params.param === "new" || params.previewCookie;
}

/** Only an admin request with a preview hint needs the (extra) auth lookup. */
export function needsAdminCheck(params: {
  envEnabled: boolean;
  param: PlayerParam;
  previewCookie: boolean;
}): boolean {
  if (params.param === "old" || params.envEnabled) return false;
  return params.param === "new" || params.previewCookie;
}
