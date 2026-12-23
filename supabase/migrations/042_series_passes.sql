-- ---------------------------------------------------------------------------
-- 042 — One-time season passes (one viewer, one series, no expiry)
--
-- APPLY MANUALLY in the Platform SQL Editor (joqibhmmegycfadipnki), after 041.
-- Do NOT auto-apply. Changes no existing table or row. Until this is applied the
-- pass is never offered, even with SEASON_PASS_ENABLED=true.
--
-- RLS: users read only their own rows. Only the service role writes.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.series_passes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles (id) ON DELETE CASCADE,
  series_id UUID NOT NULL REFERENCES public.series (id) ON DELETE CASCADE,
  -- One Stripe checkout grants one pass, however often the webhook repeats.
  stripe_session_id TEXT NOT NULL UNIQUE,
  stripe_payment_intent_id TEXT UNIQUE,
  amount_cents INT NOT NULL CHECK (amount_cents >= 0),
  currency TEXT NOT NULL,
  -- Set on a full refund; a refunded pass gives no access.
  refunded_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_series_passes_user_series
  ON public.series_passes (user_id, series_id)
  WHERE refunded_at IS NULL;

ALTER TABLE public.series_passes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS series_passes_select_own ON public.series_passes;
CREATE POLICY series_passes_select_own
  ON public.series_passes FOR SELECT TO authenticated
  USING (auth.uid() = user_id);

REVOKE ALL ON public.series_passes FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.series_passes TO authenticated;
GRANT ALL ON public.series_passes TO service_role;

COMMENT ON TABLE public.series_passes IS
  'One-time season passes bought through Stripe. Users read own rows; service role writes.';
