import { notFound } from "next/navigation";
import { CaptionEpisodeEditor } from "@/components/admin/CaptionEpisodeEditor";
import { AdminPageHeader } from "@/components/admin/admin-ui";
import { requireAdmin } from "@/lib/admin";
import { createAdminClient } from "@/lib/supabase/admin";

export default async function AdminEpisodeCaptionsPage(
  props: {
    params: Promise<{ id: string }>;
  }
) {
  const params = await props.params;
  await requireAdmin();
  const admin = createAdminClient();
  const { data: episode } = await admin
    .from("episodes")
    .select("id, title, episode_number, series_id")
    .eq("id", params.id)
    .maybeSingle();
  if (!episode) notFound();

  return (
    <div className="space-y-6">
      <AdminPageHeader
        title={`Captions — Ep ${episode.episode_number}`}
        subtitle={episode.title}
        backHref={`/admin/series/${episode.series_id}`}
        backLabel="Back to series"
      />
      <CaptionEpisodeEditor episodeId={episode.id} />
    </div>
  );
}
