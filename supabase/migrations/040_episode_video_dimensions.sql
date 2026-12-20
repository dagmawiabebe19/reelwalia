-- ---------------------------------------------------------------------------
-- 040: Per-episode video dimensions for the new player.
--
-- APPLY MANUALLY in the Platform SQL Editor. The app works without it: until it
-- is applied the watch page reads width/height from Bunny (cached) and, failing
-- that, from the loaded video element.
--
-- After applying, fill existing rows once:
--   npx tsx scripts/backfill-episode-dimensions.ts
-- New uploads and replacements store their dimensions automatically.
-- ---------------------------------------------------------------------------

ALTER TABLE public.episodes
  ADD COLUMN IF NOT EXISTS video_width integer,
  ADD COLUMN IF NOT EXISTS video_height integer,
  ADD COLUMN IF NOT EXISTS aspect_ratio numeric(6, 4);

ALTER TABLE public.episodes
  DROP CONSTRAINT IF EXISTS episodes_video_dimensions_positive;
ALTER TABLE public.episodes
  ADD CONSTRAINT episodes_video_dimensions_positive
  CHECK (
    (video_width IS NULL OR video_width > 0)
    AND (video_height IS NULL OR video_height > 0)
    AND (aspect_ratio IS NULL OR aspect_ratio > 0)
  );

-- Migration 034 uses column-level grants; new columns need their own.
GRANT SELECT (video_width, video_height, aspect_ratio) ON public.episodes TO anon, authenticated;
GRANT ALL ON public.episodes TO service_role;
