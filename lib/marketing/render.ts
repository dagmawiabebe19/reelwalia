import "server-only";

import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { Sandbox } from "@vercel/sandbox";
import { bunnyMp4FallbackUrls, bunnyOriginalUrl, captionBunnyReferer, signCaptionMediaUrl, urlLooksReachable } from "@/lib/captions/auto/media";
import { check, db, loadSettings } from "@/lib/marketing/store";
import { maxEpisodeFor } from "@/lib/marketing/config";
import { buildRenderPlan, type AdCue, type AdSegment } from "@/lib/marketing/render-plan";
import { buildRenderScript } from "@/lib/marketing/render-script";

/* eslint-disable @typescript-eslint/no-explicit-any */

export const RENDER_TIMEOUT_MS = 6 * 60_000;
export const MARKETING_BUCKET = "marketing";
const ASSETS = "https://reelwalia.com/marketing";
const hash = (token: string) => createHash("sha256").update(token).digest("hex");

async function bestSource(videoId: string): Promise<string> {
  // Sharpest ready-made file first; the original can be very large.
  const urls = [...bunnyMp4FallbackUrls(videoId).reverse(), bunnyOriginalUrl(videoId)];
  for (const url of urls) {
    if (!url) continue;
    const signed = signCaptionMediaUrl(url);
    if (await urlLooksReachable(signed)) return signed;
  }
  throw new Error("The episode video could not be opened");
}

/**
 * Cuts one ad in a Vercel Sandbox (its own small machine, not a serverless function).
 * Starts the job and returns; the machine reports back to /api/marketing/render-done.
 */
export async function startRender(id: string): Promise<void> {
  const token = randomBytes(32).toString("hex");
  const now = new Date();
  const stale = new Date(now.getTime() - RENDER_TIMEOUT_MS).toISOString();
  // Claim it first: two clicks must not start two machines.
  const claimed = check(
    await db()
      .from("marketing_creatives")
      .update({ render_status: "rendering", render_started_at: now.toISOString(), render_token_hash: hash(token), render_error: null, updated_at: now.toISOString() })
      .eq("id", id)
      .or(`render_status.neq.rendering,render_started_at.lt.${stale}`)
      .select("*, series(title,slug,orientation,has_burned_in_captions)")
  ) as any[];
  const ad = claimed[0];
  if (!ad) return;

  let sandbox: Sandbox | null = null;
  try {
    const segments = ad.segments as AdSegment[];
    const settings = await loadSettings();
    const ids = [...new Set(segments.map((s) => s.episodeId))];
    const episodes = check(
      await db().from("episodes").select("id,series_id,episode_number,bunny_video_id,caption_tracks(language,status,cues,video_version)").in("id", ids)
    ) as any[];
    const limit = maxEpisodeFor(ad.series.slug, settings.max_episode);
    for (const e of episodes) {
      if (e.series_id !== ad.series_id || e.episode_number > limit) throw new Error("This ad uses an episode that is not allowed in ads");
    }
    if (episodes.length !== ids.length) throw new Error("An episode in this ad no longer exists");
    const burnedIn = Boolean(ad.series.has_burned_in_captions);
    if (burnedIn && ad.language !== "en") throw new Error("This show has English text burned into the picture, so only English ads are possible");
    const cuesFor = (episodeId: string): AdCue[] => {
      if (burnedIn) return [];
      const episode = episodes.find((e) => e.id === episodeId);
      // Subtitles made for an earlier upload would be out of step with the picture.
      const track = episode.caption_tracks.find((t: any) => t.language === ad.language && t.status === "published" && t.video_version === episode.bunny_video_id);
      if (!track?.cues?.length) throw new Error("There are no published subtitles in this language");
      return track.cues;
    };
    const plan = buildRenderPlan({
      segments: segments.map((s) => ({ sourceIndex: ids.indexOf(s.episodeId), start: s.start, end: s.end, landscape: ad.series.orientation === "landscape" })),
      cuesPerSegment: segments.map((s) => cuesFor(s.episodeId)),
      hook: ad.hook,
      title: ad.series.title,
      cta: ad.cta,
      language: ad.language,
    });
    const sources = await Promise.all(ids.map((e) => bestSource(episodes.find((x) => x.id === e).bunny_video_id)));
    const path = `ads/${ad.id}-${now.getTime()}.mp4`;
    const upload = await db().storage.from(MARKETING_BUCKET).createSignedUploadUrl(path);
    if (upload.error || !upload.data) throw new Error("The storage folder for ads is not ready");
    const script = buildRenderScript({
      sources,
      referer: captionBunnyReferer(),
      assetBase: ASSETS,
      ffmpegArgs: plan.args,
      uploadUrl: upload.data.signedUrl,
      callbackUrl: `https://reelwalia.com/api/marketing/render-done?id=${ad.id}`,
      callbackToken: token,
    });
    sandbox = await Sandbox.create({ runtime: "node24", timeout: RENDER_TIMEOUT_MS - 30_000, resources: { vcpus: 4 }, persistent: false });
    await sandbox.writeFiles([
      { path: "render.sh", content: script },
      { path: "ad.ass", content: plan.ass },
    ]);
    check(
      await db()
        .from("marketing_creatives")
        .update({ sandbox_name: sandbox.name, video_path: path, duration_seconds: plan.durationSeconds, render_attempts: ad.render_attempts + 1 })
        .eq("id", id)
        .select("id")
    );
    await sandbox.runCommand({ cmd: "bash", args: ["render.sh"], detached: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown problem";
    console.error("[marketing] render could not start:", error instanceof Error ? error.name : "unknown");
    // Messages from outside services can hold signed addresses. Keep only our own wording.
    const safe = /https?:|token|status code/i.test(message) ? "The video machine could not start" : message.slice(0, 200);
    await db().from("marketing_creatives").update({ render_status: "failed", render_error: safe, render_token_hash: null }).eq("id", id).eq("render_token_hash", hash(token));
    if (sandbox) await sandbox.stop().catch(() => {});
  }
}

export async function finishRender(id: string, token: string, result: { ok?: boolean; step?: string }): Promise<{ ok: boolean; sandboxName: string | null }> {
  const { data: ad } = await db().from("marketing_creatives").select("id,render_token_hash,video_path,sandbox_name").eq("id", id).maybeSingle();
  const expected = Buffer.from(ad?.render_token_hash ?? "", "hex");
  const given = Buffer.from(hash(token), "hex");
  if (!ad || expected.length !== given.length || !timingSafeEqual(expected, given)) return { ok: false, sandboxName: null };
  let ready = result.ok === true;
  let problem = ready ? null : `Stopped while ${String(result.step ?? "working").replace(/[^a-z ]/gi, "").slice(0, 60)}`;
  if (ready) {
    // Trust storage, not the message: the file has to be there.
    const [folder, name] = String(ad.video_path).split("/");
    const files = await db().storage.from(MARKETING_BUCKET).list(folder, { search: name, limit: 1 });
    if (!files.data?.some((f) => f.name === name)) {
      ready = false;
      problem = "The finished video was not saved";
    }
  }
  await db()
    .from("marketing_creatives")
    .update({ render_status: ready ? "ready" : "failed", render_error: problem, render_token_hash: null, updated_at: new Date().toISOString() })
    .eq("id", id)
    .eq("render_token_hash", ad.render_token_hash);
  return { ok: true, sandboxName: ad.sandbox_name };
}

export async function stopSandbox(name: string | null): Promise<void> {
  if (!name) return;
  try {
    await (await Sandbox.get({ name, resume: false })).stop();
  } catch {
    // It also stops by itself after a few minutes.
  }
}

/** A machine that never reported back must not look busy forever. */
export async function failStaleRenders(): Promise<void> {
  await db()
    .from("marketing_creatives")
    .update({ render_status: "failed", render_error: "The video machine did not answer in time", render_token_hash: null })
    .eq("render_status", "rendering")
    .lt("render_started_at", new Date(Date.now() - RENDER_TIMEOUT_MS).toISOString());
}

export async function videoLink(path: string, download?: string): Promise<string | null> {
  const { data } = await db().storage.from(MARKETING_BUCKET).createSignedUrl(path, 3600, download ? { download } : undefined);
  return data?.signedUrl ?? null;
}
