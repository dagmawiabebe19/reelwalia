import { notFound } from "next/navigation";
import { TopNav } from "@/components/layout/TopNav";
import { NewWatchExperience } from "@/components/player/NewWatchExperience";
import { PaywallOpenProvider } from "@/components/watch/PaywallOpenContext";
import { resolvePaywallExperiment } from "@/lib/payments/season-pass";
import { resolvePaywallPayments } from "@/lib/payments/availability";
import { listPaywallCatalogPosters } from "@/lib/paywall-catalog-server";
import { getNewWatchData } from "@/lib/player/watch-data";

function originOf(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

/** Server entry for the new player (default; NEW_PLAYER_ENABLED=false rolls back to the classic one). */
export async function NewWatchPage({
  episodeId,
  searchParams,
}: {
  episodeId: string;
  searchParams: { subscribed?: string; session_id?: string; autoplay?: string };
}) {
  const [data, catalogPosters] = await Promise.all([
    getNewWatchData(episodeId, searchParams),
    listPaywallCatalogPosters(),
  ]);
  if (!data) notFound();

  const { defaultPaymentProvider, paymentAvailability, viewerCountry, mpesaPlans } = resolvePaywallPayments();
  const experiment = await resolvePaywallExperiment({
    slug: data.series.slug,
    hasAccess: data.isSubscribed,
    episodes: data.episodes.map((ep) => ({
      episode_number: ep.number,
      duration_seconds: ep.durationSeconds,
    })),
  });
  const opening = data.episodes.find((ep) => ep.id === data.initialEpisodeId);
  const origins = Array.from(
    new Set(
      [originOf(data.episodes.find((ep) => ep.videoUrl)?.videoUrl), originOf(opening?.thumbnailUrl)].filter(
        (o): o is string => Boolean(o)
      )
    )
  );

  return (
    <PaywallOpenProvider
      catalogPosters={catalogPosters}
      defaultPaymentProvider={defaultPaymentProvider}
      paymentAvailability={paymentAvailability}
      viewerCountry={viewerCountry}
      mpesaPlans={mpesaPlans}
      experiment={experiment}
    >
      {origins.map((origin) => (
        <link key={origin} rel="preconnect" href={origin} crossOrigin="anonymous" />
      ))}
      {opening?.thumbnailUrl && <link rel="preload" as="image" href={opening.thumbnailUrl} fetchPriority="high" />}
      {opening?.videoUrl && <link rel="preload" as="fetch" href={opening.videoUrl} crossOrigin="anonymous" />}
      <NewWatchExperience {...data} header={<TopNav />} />
    </PaywallOpenProvider>
  );
}
