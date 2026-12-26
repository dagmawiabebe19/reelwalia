import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { EpisodeManager } from "@/components/admin/EpisodeManager";
import { EpisodeUploadQueue } from "@/components/admin/EpisodeUploadQueue";

export const dynamic = "force-dynamic";

/**
 * Admin episode upload and ordering screens with made-up data, for UI tests.
 * Only on localhost with ADMIN_TEST_FIXTURES=1 — 404 everywhere else.
 */
export default async function EpisodesFixturePage(props: { searchParams: Promise<{ view?: string }> }) {
  const { view } = await props.searchParams;
  const host = (await headers()).get("host") ?? "";
  if (process.env.ADMIN_TEST_FIXTURES !== "1" || !/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host)) {
    notFound();
  }
  return (
    <main className="p-4">
      {view === "upload" ? (
        <EpisodeUploadQueue seriesId="fixture" seriesTitle="Fixture Show" seriesIsLive={false} existingNumbers={[]} />
      ) : (
        <EpisodeManager
          seriesId="fixture"
          seriesTitle="Fixture Show"
          seriesSlug="fixture"
          nextEpisodeNumber={11}
          episodes={Array.from({ length: 10 }, (_, i) => ({
            id: `ep-${i + 1}`,
            episode_number: i + 1,
            title: i === 1 ? "The Key" : `Episode ${i + 1}`,
            bunny_video_id: "fixture",
            video_url: null,
            thumbnail_url: null,
            duration_seconds: 60,
            display_view_count: null,
          }))}
        />
      )}
    </main>
  );
}
