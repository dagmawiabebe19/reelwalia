-- ---------------------------------------------------------------------------
-- 037 — M-Pesa prepaid passes via dLocal Go (Kenya)
--
-- APPLY MANUALLY in the Platform SQL Editor
-- AFTER 036_fix_admin_user_id.sql. Do NOT auto-apply.
--
-- Model:
--   mpesa_payments = pending → paid/failed/expired ledger (KES, whole shillings).
--   access_passes  = one row per successful payment; stacks after an active pass.
--   grant_mpesa_access_pass = service-role-only atomic verify-then-grant.
--
-- RLS: users read only their own rows. Only the service role writes.
-- ---------------------------------------------------------------------------

-- ---------------------------------------------------------------------------
-- mpesa_payments
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.mpesa_payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles (id) ON DELETE CASCADE,
  plan_key TEXT NOT NULL CHECK (plan_key IN ('7d', '30d')),
  amount_kes INT NOT NULL CHECK (amount_kes > 0),
  provider_payment_id TEXT UNIQUE,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'paid', 'failed', 'expired')),
  -- Attribution fields aligned with episode_events / billing_events / traffic.
  episode_id UUID REFERENCES public.episodes (id) ON DELETE SET NULL,
  series_id UUID REFERENCES public.series (id) ON DELETE SET NULL,
  traffic_source TEXT
    CHECK (traffic_source IS NULL OR traffic_source IN ('ad', 'organic', 'unknown')),
  country TEXT,
  period_days INT NOT NULL CHECK (period_days > 0),
  failure_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  paid_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_mpesa_payments_user_created
  ON public.mpesa_payments (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_mpesa_payments_status_created
  ON public.mpesa_payments (status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_mpesa_payments_provider_id
  ON public.mpesa_payments (provider_payment_id)
  WHERE provider_payment_id IS NOT NULL;

ALTER TABLE public.mpesa_payments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS mpesa_payments_select_own ON public.mpesa_payments;
CREATE POLICY mpesa_payments_select_own
  ON public.mpesa_payments
  FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

REVOKE INSERT, UPDATE, DELETE ON public.mpesa_payments FROM anon, authenticated;
GRANT SELECT ON public.mpesa_payments TO authenticated;
GRANT ALL ON public.mpesa_payments TO service_role;

COMMENT ON TABLE public.mpesa_payments IS
  'M-Pesa (dLocal Go) prepaid checkout ledger. Users read own rows; service-role writes.';

-- ---------------------------------------------------------------------------
-- access_passes
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.access_passes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles (id) ON DELETE CASCADE,
  payment_id UUID NOT NULL UNIQUE REFERENCES public.mpesa_payments (id) ON DELETE CASCADE,
  starts_at TIMESTAMPTZ NOT NULL,
  ends_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT access_passes_period_check CHECK (ends_at > starts_at)
);

CREATE INDEX IF NOT EXISTS idx_access_passes_user_ends
  ON public.access_passes (user_id, ends_at DESC);
CREATE INDEX IF NOT EXISTS idx_access_passes_active
  ON public.access_passes (user_id, ends_at)
  WHERE ends_at > NOW();

ALTER TABLE public.access_passes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS access_passes_select_own ON public.access_passes;
CREATE POLICY access_passes_select_own
  ON public.access_passes
  FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

REVOKE INSERT, UPDATE, DELETE ON public.access_passes FROM anon, authenticated;
GRANT SELECT ON public.access_passes TO authenticated;
GRANT ALL ON public.access_passes TO service_role;

COMMENT ON TABLE public.access_passes IS
  'M-Pesa prepaid access windows. One pass per paid payment; stacks after active end.';

-- ---------------------------------------------------------------------------
-- Renewal email dedupe (one reminder per pass)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.mpesa_renewal_reminders (
  pass_id UUID PRIMARY KEY REFERENCES public.access_passes (id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.profiles (id) ON DELETE CASCADE,
  sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.mpesa_renewal_reminders ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mpesa_renewal_reminders FROM anon, authenticated;
GRANT ALL ON public.mpesa_renewal_reminders TO service_role;

-- ---------------------------------------------------------------------------
-- Atomic grant: lock user + payment, mark paid once, create stacked pass
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.grant_mpesa_access_pass(
  p_payment_id UUID,
  p_provider_payment_id TEXT
)
RETURNS TABLE (granted BOOLEAN, starts_at TIMESTAMPTZ, ends_at TIMESTAMPTZ)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_payment public.mpesa_payments%ROWTYPE;
  v_latest_end TIMESTAMPTZ;
  v_start TIMESTAMPTZ;
  v_end TIMESTAMPTZ;
BEGIN
  IF p_provider_payment_id IS NULL OR length(trim(p_provider_payment_id)) = 0 THEN
    RAISE EXCEPTION 'grant_mpesa_access_pass: provider_payment_id required';
  END IF;

  SELECT * INTO v_payment
    FROM public.mpesa_payments
   WHERE id = p_payment_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RETURN QUERY SELECT FALSE, NULL::TIMESTAMPTZ, NULL::TIMESTAMPTZ;
    RETURN;
  END IF;

  -- Serialize grants for this user (and hold until end of transaction).
  PERFORM 1 FROM public.profiles WHERE id = v_payment.user_id FOR UPDATE;

  IF v_payment.status = 'paid' THEN
    SELECT ap.starts_at, ap.ends_at
      INTO v_start, v_end
      FROM public.access_passes ap
     WHERE ap.payment_id = p_payment_id;
    RETURN QUERY SELECT FALSE, v_start, v_end;
    RETURN;
  END IF;

  IF v_payment.status <> 'pending' THEN
    RETURN QUERY SELECT FALSE, NULL::TIMESTAMPTZ, NULL::TIMESTAMPTZ;
    RETURN;
  END IF;

  UPDATE public.mpesa_payments
     SET status = 'paid',
         provider_payment_id = p_provider_payment_id,
         paid_at = NOW(),
         failure_reason = NULL
   WHERE id = p_payment_id
     AND status = 'pending'
  RETURNING * INTO v_payment;

  IF NOT FOUND THEN
    RETURN QUERY SELECT FALSE, NULL::TIMESTAMPTZ, NULL::TIMESTAMPTZ;
    RETURN;
  END IF;

  SELECT MAX(ap.ends_at) INTO v_latest_end
    FROM public.access_passes ap
   WHERE ap.user_id = v_payment.user_id
     AND ap.ends_at > NOW();

  v_start := COALESCE(v_latest_end, NOW());
  IF v_start < NOW() THEN
    v_start := NOW();
  END IF;
  v_end := v_start + make_interval(days => v_payment.period_days);

  INSERT INTO public.access_passes (user_id, payment_id, starts_at, ends_at)
  VALUES (v_payment.user_id, v_payment.id, v_start, v_end);

  RETURN QUERY SELECT TRUE, v_start, v_end;
END;
$$;

REVOKE ALL ON FUNCTION public.grant_mpesa_access_pass(UUID, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.grant_mpesa_access_pass(UUID, TEXT) TO service_role;

COMMENT ON FUNCTION public.grant_mpesa_access_pass(UUID, TEXT) IS
  'Idempotent M-Pesa grant: locks user+payment, marks paid once, stacks access_passes.';
