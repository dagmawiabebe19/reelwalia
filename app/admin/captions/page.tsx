import { CaptionsAdminClient } from "@/components/admin/CaptionsAdminClient";
import { AdminPageHeader } from "@/components/admin/admin-ui";
import { requireAdmin } from "@/lib/admin";
import { scheduleSweepThrottled } from "@/lib/captions/auto/sweeper";

export default async function AdminCaptionsPage() {
  await requireAdmin();
  scheduleSweepThrottled();

  return (
    <div className="space-y-6">
      <AdminPageHeader title="Captions" subtitle="Automatic EN, ES, AM, and SW tracks" />
      <CaptionsAdminClient />
    </div>
  );
}
