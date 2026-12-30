import "server-only";

import type { BulkRunSummary } from "@/lib/captions/auto/progress";
import { formatDurationCompact } from "@/lib/captions/auto/progress";
import { SUBMISSION_NOTIFY_EMAIL } from "@/lib/submissions/constants";
import { createAdminClient } from "@/lib/supabase/admin";

async function resolveAdminRecipient(): Promise<string> {
  const explicit = process.env.CAPTION_NOTIFY_EMAIL?.trim();
  if (explicit) return explicit;
  const adminUserId = process.env.ADMIN_USER_ID?.trim();
  if (adminUserId) {
    try {
      const admin = createAdminClient();
      const { data } = await admin.auth.admin.getUserById(adminUserId);
      if (data?.user?.email) return data.user.email;
    } catch {
      // Fall back to SUBMISSION_NOTIFY_EMAIL.
    }
  }
  return SUBMISSION_NOTIFY_EMAIL;
}

export async function sendCaptionBulkSummaryEmail(
  summary: BulkRunSummary
): Promise<{ sent: boolean; error?: string }> {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  if (!apiKey) {
    return { sent: false, error: "RESEND_API_KEY not set" };
  }

  const to = await resolveAdminRecipient();
  const from =
    process.env.RESEND_FROM_EMAIL ?? "ReelWalia Captions <onboarding@resend.dev>";
  const adminUrl = `${process.env.NEXT_PUBLIC_SITE_URL ?? "https://reelwalia.com"}/admin/captions`;
  const subject = `ReelWalia captions finished: ${summary.published} published, ${summary.failed} failed`;

  const failureListHtml = summary.failedReasons.length
    ? `<h2 style="font-size:15px;margin:20px 0 8px;">Failed reasons</h2>
       <ul style="margin:0 0 20px;padding-left:18px;color:#fca5a5;font-size:14px;line-height:1.6;">
         ${summary.failedReasons
           .map((item) => `<li>${item.count}× ${item.reason.replace(/</g, "&lt;")}</li>`)
           .join("")}
       </ul>`
    : "";

  const html = `
    <div style="font-family:Inter,Helvetica,Arial,sans-serif;background:#09090b;color:#fff;padding:24px;">
      <h1 style="font-size:20px;margin:0 0 8px;">Caption Run Summary</h1>
      <p style="color:#a1a1aa;margin:0 0 20px;font-size:14px;">Bulk run status: <strong>${summary.status}</strong></p>
      <table style="border-collapse:collapse;font-size:14px;line-height:1.6;">
        <tr><td style="padding:4px 16px 4px 0;color:#a1a1aa;">Published cleanly</td><td>${summary.published - summary.publishedWithSuggestions}</td></tr>
        <tr><td style="padding:4px 16px 4px 0;color:#a1a1aa;">Published with suggestions</td><td>${summary.publishedWithSuggestions}</td></tr>
        <tr><td style="padding:4px 16px 4px 0;color:#a1a1aa;">Failed</td><td>${summary.failed}</td></tr>
        <tr><td style="padding:4px 16px 4px 0;color:#a1a1aa;">Total time</td><td>${formatDurationCompact(summary.totalDurationSeconds)}</td></tr>
        <tr><td style="padding:4px 16px 4px 0;color:#a1a1aa;">Total fal cost</td><td>$${summary.totalFalCostUsd.toFixed(2)}</td></tr>
      </table>
      ${failureListHtml}
      <a href="${adminUrl}" style="display:inline-block;margin-top:16px;background:#F5A524;color:#0B0A09;text-decoration:none;padding:10px 18px;border-radius:6px;font-size:14px;font-weight:600;">Open Admin Captions</a>
    </div>
  `;

  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from,
        to: [to],
        subject,
        html,
      }),
    });
    if (!res.ok) {
      return { sent: false, error: `Resend HTTP ${res.status}` };
    }
    return { sent: true };
  } catch (error) {
    return { sent: false, error: error instanceof Error ? error.message : "Email failed" };
  }
}
