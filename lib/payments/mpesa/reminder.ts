import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";
import { mpesaRenewalDue } from "@/lib/payments/access-rules";
import { isMpesaEnabled } from "@/lib/payments/mpesa/config";

/**
 * Send one M-Pesa renewal reminder email (Resend) without duplicates.
 * No-op when Resend is unset or a reminder was already stored for this pass.
 */
export async function maybeSendMpesaRenewalReminder(input: {
  userId: string;
  email: string | null | undefined;
  passId: string | null;
  periodEnd: string | null;
  active: boolean;
}): Promise<void> {
  if (!isMpesaEnabled()) return;
  if (!input.active || !input.passId || !input.periodEnd || !input.email) return;
  if (!mpesaRenewalDue({ active: true, periodEnd: input.periodEnd })) return;

  const apiKey = process.env.RESEND_API_KEY?.trim();
  if (!apiKey) return;

  const admin = createAdminClient();
  const { error: insertError } = await admin.from("mpesa_renewal_reminders").insert({
    pass_id: input.passId,
    user_id: input.userId,
  });
  if (insertError) {
    // Unique violation = already sent.
    if (insertError.code === "23505") return;
    console.warn("[mpesa] reminder dedupe insert failed:", insertError.message);
    return;
  }

  const from =
    process.env.RESEND_FROM_EMAIL?.trim() ||
    "ReelWalia <onboarding@resend.dev>";
  const site = process.env.NEXT_PUBLIC_SITE_URL?.trim() || "https://reelwalia.com";
  const end = new Date(input.periodEnd).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });

  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from,
        to: [input.email],
        subject: "Your ReelWalia M-Pesa pass expires soon",
        html: `<p>Your ReelWalia M-Pesa access ends on <strong>${end}</strong>.</p>
<p>Renew anytime — one-time payment, does not auto-renew.</p>
<p><a href="${site}/account">Renew on your account page</a></p>`,
      }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      console.warn("[mpesa] reminder email failed:", res.status, text);
    }
  } catch (err) {
    console.warn("[mpesa] reminder email threw:", err);
  }
}
