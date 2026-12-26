import { notFound } from "next/navigation";
import { EpisodeUploadQueue } from "@/components/admin/EpisodeUploadQueue";
import { requireAdmin } from "@/lib/admin";
import { createAdminClient } from "@/lib/supabase/admin";

interface NewEpisodePageProps {
  params: Promise<{ id: string }>;
}

export default async function NewEpisodePage(props: NewEpisodePageProps) {
  const params = await props.params;
  await requireAdmin();
  const admin = createAdminClient();

  const { data: series } = await admin
    .from("series")
    .select("id, title, status")
    .eq("id", params.id)
    .maybeSingle();

  if (!series) notFound();

  const { data: episodes } = await admin
    .from("episodes")
    .select("episode_number")
    .eq("series_id", params.id);

  return (
    <EpisodeUploadQueue
      seriesId={series.id}
      seriesTitle={series.title}
      seriesIsLive={series.status === "published"}
      existingNumbers={(episodes ?? []).map((ep) => ep.episode_number)}
    />
  );
}
