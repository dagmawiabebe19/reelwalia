-- APPLY MANUALLY in the Platform SQL Editor
-- Growth engine: ads cut from episodes, posts, campaigns, partners, approvals and AI spend.
-- Additive and safe to run twice. Every table is service-role only.

CREATE TABLE IF NOT EXISTS public.marketing_settings (
  id INT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  ai_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  automations_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  daily_ai_usd NUMERIC(8,2) NOT NULL DEFAULT 2 CHECK (daily_ai_usd BETWEEN 0 AND 100),
  monthly_ad_limit_usd NUMERIC(10,2) NOT NULL DEFAULT 0 CHECK (monthly_ad_limit_usd >= 0),
  max_episode INT NOT NULL DEFAULT 4 CHECK (max_episode BETWEEN 1 AND 50),
  countries TEXT[] NOT NULL DEFAULT ARRAY['ET','KE','US','MX'],
  series_ids UUID[] NOT NULL DEFAULT '{}',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
INSERT INTO public.marketing_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.marketing_campaigns (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  country TEXT NOT NULL,
  language TEXT NOT NULL,
  series_id UUID REFERENCES public.series(id) ON DELETE SET NULL,
  audience TEXT NOT NULL,
  hypothesis TEXT NOT NULL,
  plan JSONB NOT NULL DEFAULT '{}',
  budget_usd NUMERIC(10,2) NOT NULL DEFAULT 0 CHECK (budget_usd >= 0),
  status TEXT NOT NULL DEFAULT 'needs_review'
    CHECK (status IN ('needs_review','approved','rejected','paused','ended')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.marketing_creatives (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT NOT NULL UNIQUE CHECK (code ~ '^rw_[a-z0-9]{8}$'),
  concept_id UUID NOT NULL,
  campaign_id UUID REFERENCES public.marketing_campaigns(id) ON DELETE SET NULL,
  series_id UUID NOT NULL REFERENCES public.series(id) ON DELETE CASCADE,
  country TEXT NOT NULL,
  language TEXT NOT NULL,
  kind TEXT NOT NULL,
  hook TEXT NOT NULL,
  hook_type TEXT,
  headline TEXT NOT NULL DEFAULT '',
  caption TEXT NOT NULL DEFAULT '',
  hashtags TEXT[] NOT NULL DEFAULT '{}',
  cta TEXT NOT NULL,
  segments JSONB NOT NULL,
  why TEXT,
  status TEXT NOT NULL DEFAULT 'needs_review'
    CHECK (status IN ('needs_review','approved','rejected','paused')),
  render_status TEXT NOT NULL DEFAULT 'none'
    CHECK (render_status IN ('none','rendering','ready','failed')),
  render_error TEXT,
  render_started_at TIMESTAMPTZ,
  render_token_hash TEXT,
  render_attempts INT NOT NULL DEFAULT 0,
  sandbox_name TEXT,
  video_path TEXT,
  duration_seconds NUMERIC(6,2),
  created_by TEXT NOT NULL DEFAULT 'admin',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS marketing_creatives_status_idx
  ON public.marketing_creatives (status, created_at DESC);

CREATE TABLE IF NOT EXISTS public.marketing_posts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  creative_id UUID REFERENCES public.marketing_creatives(id) ON DELETE CASCADE,
  series_id UUID REFERENCES public.series(id) ON DELETE SET NULL,
  code TEXT NOT NULL UNIQUE CHECK (code ~ '^rw_[a-z0-9]{8}$'),
  platform TEXT NOT NULL CHECK (platform IN ('instagram','facebook','tiktok','youtube')),
  country TEXT NOT NULL,
  language TEXT NOT NULL,
  kind TEXT NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL DEFAULT '',
  hashtags TEXT[] NOT NULL DEFAULT '{}',
  production_notes TEXT,
  scheduled_for TIMESTAMPTZ,
  status TEXT NOT NULL DEFAULT 'needs_review'
    CHECK (status IN ('needs_review','approved','rejected','posted')),
  external_url TEXT,
  posted_at TIMESTAMPTZ,
  created_by TEXT NOT NULL DEFAULT 'admin',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS marketing_posts_schedule_idx
  ON public.marketing_posts (status, scheduled_for);

CREATE TABLE IF NOT EXISTS public.marketing_partners (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT NOT NULL UNIQUE CHECK (code ~ '^rw_[a-z0-9]{8}$'),
  name TEXT NOT NULL,
  platform TEXT NOT NULL,
  profile_url TEXT NOT NULL UNIQUE,
  source_url TEXT NOT NULL,
  audience TEXT NOT NULL DEFAULT '',
  country TEXT NOT NULL,
  public_contact TEXT,
  why TEXT NOT NULL DEFAULT '',
  approach TEXT NOT NULL DEFAULT '',
  proposal TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'needs_review'
    CHECK (status IN ('needs_review','approved','rejected','contacted','partner')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.marketing_ai_usage (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  step TEXT NOT NULL,
  model TEXT NOT NULL,
  input_tokens INT NOT NULL DEFAULT 0,
  output_tokens INT NOT NULL DEFAULT 0,
  web_searches INT NOT NULL DEFAULT 0,
  cost_usd NUMERIC(10,6) NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS marketing_ai_usage_created_idx
  ON public.marketing_ai_usage (created_at DESC);

CREATE TABLE IF NOT EXISTS public.marketing_messages (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  role TEXT NOT NULL CHECK (role IN ('user','assistant')),
  content TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.marketing_log (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  entity TEXT NOT NULL,
  entity_id TEXT,
  detail JSONB NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- One row per routine per day, so a repeated cron call cannot spend twice.
CREATE TABLE IF NOT EXISTS public.marketing_runs (
  kind TEXT NOT NULL CHECK (kind IN ('morning','weekly')),
  day DATE NOT NULL,
  status TEXT NOT NULL DEFAULT 'running' CHECK (status IN ('running','done','failed')),
  summary TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (kind, day)
);

DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['marketing_settings','marketing_campaigns','marketing_creatives',
    'marketing_posts','marketing_partners','marketing_ai_usage','marketing_messages',
    'marketing_log','marketing_runs']
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated', t);
    EXECUTE format('GRANT ALL ON public.%I TO service_role', t);
  END LOOP;
END $$;

-- Private: unapproved ads must not be public. Admin previews use short-lived links.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('marketing', 'marketing', FALSE, 104857600, ARRAY['video/mp4'])
ON CONFLICT (id) DO NOTHING;

CREATE INDEX IF NOT EXISTS traffic_assignments_utm_campaign_idx
  ON public.traffic_assignments (utm_campaign) WHERE utm_campaign LIKE 'rw\_%';

-- What each tracked link produced. Totals only. First touch only: a visitor counts
-- for the first link they ever arrived on, so this shows association, not proof of cause.
CREATE OR REPLACE FUNCTION public.marketing_results(p_exclude UUID[] DEFAULT '{}')
RETURNS TABLE (code TEXT, visitors BIGINT, viewers BIGINT, paywall BIGINT, signups BIGINT,
  payers BIGINT, revenue_cents BIGINT)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  WITH v AS (
    SELECT t.utm_campaign AS code, t.visitor_id, t.user_id
    FROM public.traffic_assignments t
    WHERE t.utm_campaign LIKE 'rw\_%'
      AND (t.user_id IS NULL OR NOT t.user_id = ANY (p_exclude))
  ), who AS (
    SELECT v.code, v.visitor_id,
      COALESCE(v.user_id, (
        SELECT f.user_id FROM public.funnel_events f
        WHERE f.visitor_id = v.visitor_id AND f.user_id IS NOT NULL
        ORDER BY f.created_at DESC LIMIT 1)) AS user_id
    FROM v
  ), money AS (
    SELECT b.user_id,
      SUM(CASE WHEN b.event_type = 'payment' THEN b.amount_gross_cents
               WHEN b.event_type = 'refund' THEN -b.amount_gross_cents ELSE 0 END) AS cents
    FROM public.billing_events b WHERE b.user_id IS NOT NULL GROUP BY b.user_id
  )
  SELECT w.code,
    COUNT(DISTINCT w.visitor_id),
    COUNT(DISTINCT w.visitor_id) FILTER (WHERE EXISTS (
      SELECT 1 FROM public.episode_events e WHERE e.visitor_id = w.visitor_id AND e.event_type = 'start')),
    COUNT(DISTINCT w.visitor_id) FILTER (WHERE EXISTS (
      SELECT 1 FROM public.episode_events e WHERE e.visitor_id = w.visitor_id AND e.event_type = 'paywall_hit')),
    COUNT(DISTINCT w.user_id),
    COUNT(DISTINCT m.user_id) FILTER (WHERE m.cents > 0),
    COALESCE((SELECT SUM(m2.cents) FROM money m2 WHERE m2.user_id IN
      (SELECT w2.user_id FROM who w2 WHERE w2.code = w.code)), 0)::BIGINT
  FROM who w LEFT JOIN money m ON m.user_id = w.user_id
  GROUP BY w.code;
$$;

CREATE OR REPLACE FUNCTION public.marketing_series_stats(p_from TIMESTAMPTZ, p_exclude UUID[] DEFAULT '{}')
RETURNS TABLE (series_id UUID, viewers BIGINT, finished BIGINT, paywall BIGINT)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT e.series_id,
    COUNT(DISTINCT COALESCE(e.user_id::text, e.visitor_id)) FILTER (WHERE e.event_type = 'start'),
    COUNT(DISTINCT COALESCE(e.user_id::text, e.visitor_id)) FILTER (WHERE e.event_type = 'complete'),
    COUNT(DISTINCT COALESCE(e.user_id::text, e.visitor_id)) FILTER (WHERE e.event_type = 'paywall_hit')
  FROM public.episode_events e
  WHERE e.created_at >= p_from AND (e.user_id IS NULL OR NOT e.user_id = ANY (p_exclude))
  GROUP BY e.series_id;
$$;

REVOKE ALL ON FUNCTION public.marketing_results(UUID[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.marketing_results(UUID[]) TO service_role;
REVOKE ALL ON FUNCTION public.marketing_series_stats(TIMESTAMPTZ, UUID[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.marketing_series_stats(TIMESTAMPTZ, UUID[]) TO service_role;
