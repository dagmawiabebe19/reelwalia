import { isAdminUserId } from "@/lib/admin-id";

/**
 * Team accounts whose activity must not count in analytics. This list grants
 * nothing: admin rights come only from lib/admin-id, paid access only from
 * lib/payments/access. Ids only, never names or emails (this repo is public).
 */
export const TEAM_USER_IDS: readonly string[] = ["5b3bc5c8-84ce-4941-9b09-bd4a75311cce"];

/** True for the admin and team accounts. Use for analytics only, never for permissions. */
export function isInternalUserId(userId: string | null | undefined): boolean {
  return isAdminUserId(userId) || (userId != null && TEAM_USER_IDS.includes(userId));
}
