import { CaptionsAdminClient } from "@/components/admin/CaptionsAdminClient";
import { AdminPageHeader } from "@/components/admin/admin-ui";
import { requireAdmin } from "@/lib/admin";
import { scheduleCaptionWork } from "@/lib/captions/auto/background";
import { sweepCaptionJobs } from "@/lib/captions/auto/sweeper";

export default async function AdminCaptionsPage() {
  await requireAdmin();
  scheduleCaptionWork(sweepCaptionJobs());

  return (
    <div className="space-y-6">
      <AdminPageHeader title="Captions" subtitle="Automatic EN, ES, AM, and SW tracks" />
      <CaptionsAdminClient />
    </div>
  );
}
