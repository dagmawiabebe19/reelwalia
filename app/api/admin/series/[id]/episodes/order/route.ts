import { NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { PAYWALL_FREE_EPISODE_COUNT } from "@/lib/access";
import { requireAdminApi } from "@/lib/admin";
import { titleForNumber } from "@/lib/admin/episode-order";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Parking range used while numbers are swapped, because (series_id, episode_number)
 * is unique. It must be high: a low or negative number would count as a free episode.
 */
const PARKED_OFFSET = 1_000_000;

/** Renumber a series 1…N in the order given. Views, captions and links stay with each episode. */
export async function PUT(request: Request, props: { params: Promise<{ id: string }> }) {
  const { id: seriesId } = await props.params;
  const auth = await requireAdminApi();
  if (auth.error) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  try {
    const body = (await request.json().catch(() => null)) as { episodeIds?: unknown } | null;
    const ids = body?.episodeIds;
    if (!Array.isArray(ids) || !ids.length || !ids.every((id) => typeof id === "string")) {
      return NextResponse.json({ error: "episodeIds is required" }, { status: 400 });
    }

    const admin = createAdminClient();
    const { data: current, error: loadError } = await admin
      .from("episodes")
      .select("id, series_id, episode_number, title, is_free")
      .eq("series_id", seriesId);
    if (loadError) throw new Error(loadError.message);

    const byId = new Map((current ?? []).map((ep) => [ep.id as string, ep]));
    if (ids.length !== byId.size || new Set(ids).size !== ids.length || !ids.every((id) => byId.has(id))) {
      return NextResponse.json(
        { error: "The episode list has changed. Reload the page and try again." },
        { status: 409 }
      );
    }

    const next = (ids as string[]).map((id, index) => {
      const ep = byId.get(id)!;
      const episodeNumber = index + 1;
      return {
        id,
        series_id: seriesId,
        episode_number: episodeNumber,
        title: titleForNumber(ep.title, episodeNumber),
        is_free: episodeNumber <= PAYWALL_FREE_EPISODE_COUNT,
      };
    });

    // Each upsert is one all-or-nothing statement.
    const parked = await admin.from("episodes").upsert(
      next.map((row) => ({ ...row, episode_number: row.episode_number + PARKED_OFFSET })),
      { onConflict: "id" }
    );
    if (parked.error) throw new Error(parked.error.message);

    const saved = await admin.from("episodes").upsert(next, { onConflict: "id" });
    if (saved.error) {
      const restored = await admin.from("episodes").upsert(current!, { onConflict: "id" });
      if (restored.error) {
        console.error("episode order restore failed:", seriesId, restored.error.message);
        return NextResponse.json(
          { error: "The order was only partly saved. Press Save order again now." },
          { status: 500 }
        );
      }
      throw new Error(saved.error.message);
    }

    const { data: series } = await admin.from("series").select("slug").eq("id", seriesId).maybeSingle();
    revalidatePath("/");
    if (series?.slug) revalidatePath(`/series/${series.slug}`);
    revalidatePath(`/admin/series/${seriesId}`);

    return NextResponse.json({
      episodes: next.map(({ id, episode_number, title }) => ({ id, episode_number, title })),
    });
  } catch (err) {
    console.error("episode order error:", err);
    return NextResponse.json({ error: "The new order was not saved. Nothing changed." }, { status: 500 });
  }
}
