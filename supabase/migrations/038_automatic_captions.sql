-- ---------------------------------------------------------------------------
-- 038 — Automatic EN/ES/AM/SW captions
--
-- APPLY MANUALLY in the Platform SQL Editor
-- Do NOT auto-apply. This file does not depend on 037.
--
-- Until this migration is applied, episode upload and playback keep working
-- and captions stay silently unavailable.
--
-- RLS is on. anon and authenticated have no table access. Server code uses
-- the service-role client.
-- ---------------------------------------------------------------------------

ALTER TABLE public.series
  ADD COLUMN IF NOT EXISTS caption_glossary JSONB NOT NULL DEFAULT '{"terms":[]}'::jsonb;

ALTER TABLE public.series
  ADD COLUMN IF NOT EXISTS has_burned_in_captions BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS public.caption_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  episode_id UUID NOT NULL REFERENCES public.episodes (id) ON DELETE CASCADE,
  video_version TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'transcribing', 'translating', 'ready', 'needs_review', 'failed')),
  source_language TEXT,
  fal_request_id TEXT,
  transcript JSONB,
  attempts INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (episode_id, video_version),
  UNIQUE (fal_request_id)
);

CREATE INDEX IF NOT EXISTS idx_caption_jobs_status
  ON public.caption_jobs (status, updated_at);

CREATE INDEX IF NOT EXISTS idx_caption_jobs_episode
  ON public.caption_jobs (episode_id);

CREATE TABLE IF NOT EXISTS public.caption_tracks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  episode_id UUID NOT NULL REFERENCES public.episodes (id) ON DELETE CASCADE,
  video_version TEXT NOT NULL,
  language TEXT NOT NULL CHECK (language IN ('en', 'es', 'am', 'sw')),
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'processing', 'published', 'needs_review', 'failed')),
  cues JSONB NOT NULL DEFAULT '[]'::jsonb,
  is_source BOOLEAN NOT NULL DEFAULT false,
  manually_edited BOOLEAN NOT NULL DEFAULT false,
  issues JSONB NOT NULL DEFAULT '[]'::jsonb,
  attempts INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (episode_id, video_version, language)
);

CREATE INDEX IF NOT EXISTS idx_caption_tracks_episode_version
  ON public.caption_tracks (episode_id, video_version);

CREATE INDEX IF NOT EXISTS idx_caption_tracks_status
  ON public.caption_tracks (status);

-- Durable bulk "caption existing episodes" run. Never started automatically.
CREATE TABLE IF NOT EXISTS public.caption_bulk_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  status TEXT NOT NULL DEFAULT 'running'
    CHECK (status IN ('running', 'cancelled', 'completed')),
  episode_ids UUID[] NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.caption_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.caption_tracks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.caption_bulk_runs ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.caption_jobs FROM anon, authenticated;
REVOKE ALL ON TABLE public.caption_tracks FROM anon, authenticated;
REVOKE ALL ON TABLE public.caption_bulk_runs FROM anon, authenticated;

GRANT ALL ON TABLE public.caption_jobs TO service_role;
GRANT ALL ON TABLE public.caption_tracks TO service_role;
GRANT ALL ON TABLE public.caption_bulk_runs TO service_role;
