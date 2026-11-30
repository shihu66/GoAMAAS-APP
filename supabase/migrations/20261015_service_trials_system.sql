-- ==============================================================================
-- GoAMAAS Migration: Independent 7-Day Free Trial System (Hardened & Secure)
-- File: supabase/migrations/20261015_service_trials_system.sql
-- ==============================================================================

-- 1. Create service_trials Table
CREATE TABLE IF NOT EXISTS public.service_trials (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE NOT NULL,
  store_id UUID REFERENCES public.stores(id) ON DELETE SET NULL,
  service_id TEXT NOT NULL,
  service_name TEXT NOT NULL,
  service_category TEXT NOT NULL CHECK (service_category IN ('dashboard', 'ai_automation', 'website', 'landing_pages')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'expired', 'converted')),
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '7 days'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_user_service_trial UNIQUE (user_id, service_id)
);

CREATE INDEX IF NOT EXISTS idx_service_trials_user ON public.service_trials(user_id);
CREATE INDEX IF NOT EXISTS idx_service_trials_service ON public.service_trials(user_id, service_id);

ALTER TABLE public.service_trials ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.service_trials NO FORCE ROW LEVEL SECURITY;

-- 2. RLS Policies
DROP POLICY IF EXISTS "Service trials select policy" ON public.service_trials;
CREATE POLICY "Service trials select policy"
  ON public.service_trials FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id OR public.is_admin());

DROP POLICY IF EXISTS "Service trials insert policy" ON public.service_trials;
CREATE POLICY "Service trials insert policy"
  ON public.service_trials FOR INSERT
  TO authenticated
  WITH CHECK (false); -- Force all trial activations through activate_service_trial() SECURITY DEFINER RPC

DROP POLICY IF EXISTS "Service trials update policy" ON public.service_trials;
CREATE POLICY "Service trials update policy"
  ON public.service_trials FOR UPDATE
  TO authenticated
  USING (auth.uid() = user_id OR public.is_admin())
  WITH CHECK (auth.uid() = user_id OR public.is_admin());

DROP POLICY IF EXISTS "Service trials delete policy" ON public.service_trials;
CREATE POLICY "Service trials delete policy"
  ON public.service_trials FOR DELETE
  TO authenticated
  USING (public.is_admin());

REVOKE ALL ON TABLE public.service_trials FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.service_trials TO authenticated;
GRANT ALL ON TABLE public.service_trials TO service_role;

-- 3. Hardened Immutability & Invariant Trigger Function
CREATE OR REPLACE FUNCTION public.protect_service_trial_invariants()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_is_admin BOOLEAN;
  v_caller_id UUID;
BEGIN
  v_caller_id := auth.uid();
  v_is_admin := public.is_admin();

  IF TG_OP = 'UPDATE' THEN
    IF NOT v_is_admin AND v_caller_id IS NOT DISTINCT FROM OLD.user_id THEN
      IF NEW.user_id IS DISTINCT FROM OLD.user_id THEN
        RAISE EXCEPTION 'Cannot alter ownership of a service trial';
      END IF;
      IF NEW.service_id IS DISTINCT FROM OLD.service_id THEN
        RAISE EXCEPTION 'Cannot alter the service_id of an existing trial';
      END IF;
      IF NEW.service_category IS DISTINCT FROM OLD.service_category THEN
        RAISE EXCEPTION 'Cannot alter the service_category of an existing trial';
      END IF;
      IF NEW.started_at IS DISTINCT FROM OLD.started_at THEN
        RAISE EXCEPTION 'Cannot modify the start timestamp of an existing trial';
      END IF;
      IF NEW.expires_at IS DISTINCT FROM OLD.expires_at AND NEW.expires_at > OLD.expires_at THEN
        RAISE EXCEPTION 'Only an administrator can extend a trial period';
      END IF;
      IF NEW.status IS DISTINCT FROM OLD.status AND NOT (OLD.status = 'active' AND NEW.status IN ('converted', 'expired')) THEN
        RAISE EXCEPTION 'Invalid status transition for service trial';
      END IF;
      IF NEW.store_id IS DISTINCT FROM OLD.store_id AND NEW.store_id IS NOT NULL THEN
        IF NOT EXISTS (
          SELECT 1 FROM public.stores s
          WHERE s.id = NEW.store_id
            AND (s.owner_id = v_caller_id OR public.can_access_store(NEW.store_id))
        ) THEN
          RAISE EXCEPTION 'Access denied: Invalid or unauthorized store_id for service trial update.';
        END IF;
      END IF;
    ELSIF NOT v_is_admin AND v_caller_id IS DISTINCT FROM OLD.user_id THEN
      RAISE EXCEPTION 'Access denied: Unauthorized service trial update.';
    END IF;
  END IF;

  NEW.updated_at := NOW();
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.protect_service_trial_invariants() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.protect_service_trial_invariants() FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.protect_service_trial_invariants() TO service_role;

DROP TRIGGER IF EXISTS trg_protect_service_trial ON public.service_trials;
CREATE TRIGGER trg_protect_service_trial
  BEFORE UPDATE ON public.service_trials
  FOR EACH ROW
  EXECUTE FUNCTION public.protect_service_trial_invariants();

-- 4. Hardened Server-Side Trial Activation Stored Function
CREATE OR REPLACE FUNCTION public.activate_service_trial(
  p_service_id TEXT,
  p_service_name TEXT,
  p_service_category TEXT,
  p_store_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_user_id UUID;
  v_clean_service_id TEXT;
  v_clean_category TEXT;
  v_existing RECORD;
  v_new_trial RECORD;
BEGIN
  v_user_id := auth.uid();
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required to activate a service trial';
  END IF;

  v_clean_service_id := pg_catalog.lower(pg_catalog.btrim(COALESCE(p_service_id, '')));
  v_clean_category := pg_catalog.lower(pg_catalog.btrim(COALESCE(p_service_category, '')));

  IF v_clean_service_id = '' OR v_clean_category = '' THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'INVALID_ARGUMENTS',
      'message', 'Service ID and category are required to activate a trial.'
    );
  END IF;

  -- Block website free trials
  IF v_clean_category = 'website' OR v_clean_service_id IN ('website_lite', 'business_website_lite', 'bespoke_web_dev') THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'TRIAL_NOT_ELIGIBLE',
      'message', 'Free trials are not available for website services. Paid verification is required.'
    );
  END IF;

  -- Validate store ownership if store_id is provided
  IF p_store_id IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.stores s
      WHERE s.id = p_store_id
        AND (s.owner_id = v_user_id OR public.can_access_store(p_store_id))
    ) THEN
      RETURN jsonb_build_object(
        'success', false,
        'code', 'UNAUTHORIZED_STORE',
        'message', 'Access denied: Invalid or unauthorized store_id for service trial activation.'
      );
    END IF;
  END IF;

  -- Check if user has already activated this service trial
  SELECT * INTO v_existing
  FROM public.service_trials
  WHERE user_id = v_user_id AND service_id = v_clean_service_id;

  IF FOUND THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'TRIAL_ALREADY_USED',
      'message', 'You have already activated the 7-day free trial for this service.',
      'trial', row_to_json(v_existing)
    );
  END IF;

  -- Insert new trial record
  INSERT INTO public.service_trials (
    user_id,
    store_id,
    service_id,
    service_name,
    service_category,
    status,
    started_at,
    expires_at
  ) VALUES (
    v_user_id,
    p_store_id,
    v_clean_service_id,
    pg_catalog.btrim(COALESCE(p_service_name, v_clean_service_id)),
    v_clean_category,
    'active',
    NOW(),
    NOW() + INTERVAL '7 days'
  )
  RETURNING * INTO v_new_trial;

  RETURN jsonb_build_object(
    'success', true,
    'code', 'TRIAL_ACTIVATED',
    'message', 'Your 7-day free trial has been activated successfully!',
    'trial', row_to_json(v_new_trial)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.activate_service_trial(TEXT, TEXT, TEXT, UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.activate_service_trial(TEXT, TEXT, TEXT, UUID) FROM anon;
GRANT EXECUTE ON FUNCTION public.activate_service_trial(TEXT, TEXT, TEXT, UUID) TO authenticated, service_role;
