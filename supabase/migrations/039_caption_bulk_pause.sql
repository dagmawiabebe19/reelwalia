-- ---------------------------------------------------------------------------
-- 039 — Pause a caption bulk run after repeated identical failures
--
-- APPLY MANUALLY in the Platform SQL Editor
-- Do NOT auto-apply.
--
-- Until this migration is applied, a repeated bulk failure cancels the run
-- instead of marking it paused.
-- ---------------------------------------------------------------------------

ALTER TABLE public.caption_bulk_runs
  DROP CONSTRAINT IF EXISTS caption_bulk_runs_status_check;

ALTER TABLE public.caption_bulk_runs
  ADD CONSTRAINT caption_bulk_runs_status_check
  CHECK (status IN ('running', 'cancelled', 'completed', 'paused'));

ALTER TABLE public.caption_bulk_runs
  ADD COLUMN IF NOT EXISTS pause_reason TEXT;
