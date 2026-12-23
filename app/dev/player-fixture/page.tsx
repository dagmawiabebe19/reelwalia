import { cookies, headers } from "next/headers";
import { notFound } from "next/navigation";
import { NewWatchExperience } from "@/components/player/NewWatchExperience";
import { PaywallOpenProvider } from "@/components/watch/PaywallOpenContext";
import type { NewWatchData, PlayerEpisode } from "@/lib/player/types";
import { getNewWatchData } from "@/lib/player/watch-data";
import { loadSignedStreamUrls } from "@/lib/video/stream-urls";

export const dynamic = "force-dynamic";

/**
 * Playwright fixture for the new player: a mixed-orientation "series" built
 * from free episodes of a vertical and a horizontal series, with a lock point
 * and a simulated unlock (cookie). Only on localhost with
 * PLAYER_TEST_FIXTURES=1 — 404 everywhere else.
 */
export default async function PlayerFixturePage(
  props: {
    searchParams: Promise<{ v?: string; h?: string; lockFrom?: string; start?: string; subscribed?: string; missing?: string }>;
  }
) {
  const searchParams = await props.searchParams;
  const host = (await headers()).get("host") ?? "";
  if (process.env.PLAYER_TEST_FIXTURES !== "1" || !/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host)) notFound();
  if (!searchParams.v || !searchParams.h) notFound();

  const [vertical, horizontal] = await Promise.all([
    getNewWatchData(searchParams.v, {}),
    getNewWatchData(searchParams.h, {}),
  ]);
  if (!vertical || !horizontal) notFound();

  const pick = (list: PlayerEpisode[]) => list.filter((ep) => ep.number <= 4 && ep.videoUrl).slice(0, 3);
  const mixed = [...pick(vertical.episodes), ...pick(horizontal.episodes)];
  const unlocked = (await cookies()).get("rw_fixture_unlocked")?.value === "1";
  const lockFrom = Number(searchParams.lockFrom ?? 0);
  const urls = await loadSignedStreamUrls(mixed.map((ep) => ep.id));

  const episodes: PlayerEpisode[] = mixed.map((ep, i) => {
    const locked = lockFrom > 0 && i + 1 >= lockFrom && !unlocked;
    const missing = Number(searchParams.missing ?? 0) === i + 1;
    return {
      ...ep,
      number: i + 1,
      progressSeconds: 0,
      completed: false,
      locked,
      videoUrl: locked || missing ? null : urls.get(ep.id) ?? ep.videoUrl,
      unavailable: !locked && missing,
    };
  });
  const start = Math.min(episodes.length - 1, Math.max(0, Number(searchParams.start ?? 1) - 1));

  const data: NewWatchData = {
    ...vertical,
    series: { ...vertical.series, title: "Fixture: Mixed Shapes", slug: vertical.series.slug },
    episodes,
    initialEpisodeId: episodes[start].id,
    initialCaptionTracks: [],
    initialProgress: 0,
    isBinge: true,
    isSubscribed: unlocked,
    justSubscribed: searchParams.subscribed === "true",
  };

  return (
    <PaywallOpenProvider>
      <NewWatchExperience {...data} syncUrl={false} />
    </PaywallOpenProvider>
  );
}
