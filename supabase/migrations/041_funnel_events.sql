-- ---------------------------------------------------------------------------
-- 041 — Purchase funnel events + totals for /admin/funnel
--
-- APPLY MANUALLY in the Platform SQL Editor (joqibhmmegycfadipnki), after 040.
-- Do NOT auto-apply. The site works before this is applied; checkout steps are
-- simply not recorded. Changes no existing table or row.
--
-- Holds no email, name, IP address or card data. Service role only.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.funnel_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_type TEXT NOT NULL CHECK (event_type IN (
    'paywall_viewed', 'view_10s', 'checkout_started', 'checkout_failed',
    'checkout_completed', 'checkout_expired', 'payment_failed'
  )),
  -- One row per Stripe object and event, so webhook retries never double count.
  dedupe_key TEXT UNIQUE,
  user_id UUID REFERENCES public.profiles (id) ON DELETE SET NULL,
  visitor_id TEXT,
  series_id UUID REFERENCES public.series (id) ON DELETE SET NULL,
  episode_id UUID REFERENCES public.episodes (id) ON DELETE SET NULL,
  plan TEXT,
  payment_hint TEXT,
  country TEXT,
  traffic_source TEXT
    CHECK (traffic_source IS NULL OR traffic_source IN ('ad', 'organic', 'unknown')),
  paywall_version TEXT,
  player_version TEXT CHECK (player_version IS NULL OR player_version IN ('old', 'new')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_funnel_events_type_created
  ON public.funnel_events (event_type, created_at DESC);

ALTER TABLE public.funnel_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.funnel_events FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.funnel_events TO service_role;

COMMENT ON TABLE public.funnel_events IS
  'Paywall, 10-second view and checkout steps. Service-role only. No contact or card data.';

-- Totals only. Counting in the database avoids the API row limit.
-- country = 'ALL' is the overall row; 'unknown' is kept separate, never guessed.
CREATE OR REPLACE FUNCTION public.funnel_totals(
  p_from TIMESTAMPTZ,
  p_to TIMESTAMPTZ,
  p_source TEXT DEFAULT NULL,
  p_series UUID DEFAULT NULL,
  p_exclude_user UUID DEFAULT NULL
)
RETURNS TABLE (country TEXT, stage TEXT, viewers BIGINT, events BIGINT)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  WITH steps AS (
    SELECT
      CASE
        WHEN e.event_type = 'start' THEN 'started'
        ELSE 'finished_ep1'
      END AS stage,
      COALESCE(e.user_id::text, e.visitor_id) AS viewer,
      COALESCE(NULLIF(upper(e.country), 'UNKNOWN'), 'unknown') AS country
    FROM public.episode_events e
    LEFT JOIN public.episodes ep ON ep.id = e.episode_id
    WHERE e.created_at >= p_from AND e.created_at < p_to
      AND (e.event_type = 'start' OR (e.event_type = 'complete' AND ep.episode_number = 1))
      AND (p_source IS NULL OR e.traffic_source = p_source)
      AND (p_series IS NULL OR e.series_id = p_series)
      AND (p_exclude_user IS NULL OR e.user_id IS DISTINCT FROM p_exclude_user)
    UNION ALL
    SELECT
      f.event_type,
      COALESCE(f.user_id::text, f.visitor_id),
      COALESCE(NULLIF(upper(f.country), 'UNKNOWN'), 'unknown')
    FROM public.funnel_events f
    WHERE f.created_at >= p_from AND f.created_at < p_to
      AND (p_source IS NULL OR f.traffic_source = p_source)
      AND (p_series IS NULL OR f.series_id = p_series)
      AND (p_exclude_user IS NULL OR f.user_id IS DISTINCT FROM p_exclude_user)
  )
  SELECT
    CASE WHEN GROUPING(s.country) = 1 THEN 'ALL' ELSE s.country END,
    s.stage,
    COUNT(DISTINCT s.viewer),
    COUNT(*)
  FROM steps s
  GROUP BY GROUPING SETS ((s.stage), (s.country, s.stage));
$$;

REVOKE ALL ON FUNCTION public.funnel_totals(TIMESTAMPTZ, TIMESTAMPTZ, TEXT, UUID, UUID)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.funnel_totals(TIMESTAMPTZ, TIMESTAMPTZ, TEXT, UUID, UUID)
  TO service_role;
