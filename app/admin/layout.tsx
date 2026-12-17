import { AdminShell } from "@/components/admin/AdminShell";
import { requireAdmin } from "@/lib/admin";
import { countCaptionAttention } from "@/lib/captions/auto/admin-data";

export default async function AdminLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const { user } = await requireAdmin();
  let captionCount = 0;
  try {
    captionCount = await countCaptionAttention();
  } catch {
    captionCount = 0;
  }

  return (
    <AdminShell adminEmail={user.email ?? "Admin"} captionCount={captionCount}>
      {children}
    </AdminShell>
  );
}
