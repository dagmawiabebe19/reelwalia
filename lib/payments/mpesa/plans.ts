export type MpesaPlanKey = "7d" | "30d";

export const MPESA_PLAN_KEYS: readonly MpesaPlanKey[] = ["7d", "30d"] as const;

export const MPESA_PLAN_DAYS: Record<MpesaPlanKey, number> = {
  "7d": 7,
  "30d": 30,
};

export function isMpesaPlanKey(value: unknown): value is MpesaPlanKey {
  return value === "7d" || value === "30d";
}

export function mpesaPlanLabel(planKey: MpesaPlanKey): string {
  return planKey === "7d" ? "7-day pass" : "30-day pass";
}

export function formatKes(amount: number): string {
  return `KES ${amount.toLocaleString("en-KE", { maximumFractionDigits: 0 })}`;
}

export interface MpesaPlanDisplay {
  planKey: MpesaPlanKey;
  amountKes: number;
  periodDays: number;
  label: string;
}
