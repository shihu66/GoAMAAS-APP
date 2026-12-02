-- ==============================================================================
-- ADDITIVE MIGRATION: Blog Active Subscription Gate & Merchant Checkout Settings
-- Safe, forward-only, idempotent SQL migration for GoAMAAS Production Supabase
-- Do NOT execute automatically against production without review.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. Authoritative Blog Subscription & Strict Tenant Ownership Helpers
-- ------------------------------------------------------------------------------
-- Verifies strictly whether a website has an active, paid, non-expired,
-- non-suspended subscription. Never grants access for draft, unpaid, pending,
-- rejected, suspended, cancelled, grace_period, past_due, or expired sites.
CREATE OR REPLACE FUNCTION public.is_website_subscription_active(p_website_id UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_site RECORD;
BEGIN
  IF p_website_id IS NULL THEN
    RETURN FALSE;
  END IF;

  SELECT
    id,
    status,
    payment_status,
    deployment_status,
    current_period_end,
    next_billing_date
  INTO v_site
  FROM public.subscribed_websites
  WHERE id = p_website_id
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN FALSE;
  END IF;

  IF COALESCE(v_site.status, '') <> 'active' THEN
    RETURN FALSE;
  END IF;

  IF COALESCE(v_site.payment_status, '') <> 'paid' THEN
    RETURN FALSE;
  END IF;

  IF COALESCE(v_site.deployment_status, '') = 'suspended' THEN
    RETURN FALSE;
  END IF;

  IF v_site.current_period_end IS NOT NULL AND v_site.current_period_end <= NOW() THEN
    RETURN FALSE;
  END IF;

  RETURN TRUE;
END;
$$;

REVOKE ALL ON FUNCTION public.is_website_subscription_active(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_website_subscription_active(UUID) TO anon, authenticated, service_role;

-- Strict tenant-only ownership helper for Blog authoring.
-- Intentionally excludes public.is_admin() so platform admin oversight never
-- grants permission to create, edit, or publish blog posts on merchant websites.
CREATE OR REPLACE FUNCTION public.can_author_website_blog(p_website_id UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_uid UUID;
  v_site RECORD;
BEGIN
  v_uid := auth.uid();
  IF v_uid IS NULL OR p_website_id IS NULL THEN
    RETURN FALSE;
  END IF;

  SELECT id, user_id, store_id
  INTO v_site
  FROM public.subscribed_websites
  WHERE id = p_website_id
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN FALSE;
  END IF;

  IF v_site.user_id IS NOT NULL AND v_site.user_id = v_uid THEN
    RETURN TRUE;
  END IF;

  IF v_site.store_id IS NOT NULL THEN
    IF EXISTS (
      SELECT 1
      FROM public.stores s
      WHERE s.id = v_site.store_id
        AND s.owner_id = v_uid
    ) THEN
      RETURN TRUE;
    END IF;

    IF EXISTS (
      SELECT 1
      FROM public.store_members sm
      WHERE sm.store_id = v_site.store_id
        AND sm.user_id = v_uid
        AND sm.status = 'active'
    ) THEN
      RETURN TRUE;
    END IF;
  END IF;

  RETURN FALSE;
END;
$$;

REVOKE ALL ON FUNCTION public.can_author_website_blog(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.can_author_website_blog(UUID) TO authenticated, service_role;

-- Ensure RLS is active on website_blog_posts and enforce active subscription on writes.
-- Historical posts remain readable by their merchant owner/member even after expiry.
DO $$
BEGIN
  IF to_regclass('public.website_blog_posts') IS NOT NULL THEN
    ALTER TABLE public.website_blog_posts ENABLE ROW LEVEL SECURITY;

    REVOKE INSERT, UPDATE, DELETE ON public.website_blog_posts FROM anon;

    DROP POLICY IF EXISTS "Blog posts owner select policy" ON public.website_blog_posts;
    DROP POLICY IF EXISTS "Blog posts public published select policy" ON public.website_blog_posts;
    DROP POLICY IF EXISTS "Blog posts active sub insert policy" ON public.website_blog_posts;
    DROP POLICY IF EXISTS "Blog posts active sub update policy" ON public.website_blog_posts;
    DROP POLICY IF EXISTS "Blog posts active sub delete policy" ON public.website_blog_posts;
    DROP POLICY IF EXISTS "Users can view their website blog posts" ON public.website_blog_posts;
    DROP POLICY IF EXISTS "Users can manage their website blog posts" ON public.website_blog_posts;
    DROP POLICY IF EXISTS "Public can view published blog posts" ON public.website_blog_posts;

    CREATE POLICY "Blog posts owner select policy"
      ON public.website_blog_posts FOR SELECT
      TO authenticated
      USING (public.can_author_website_blog(website_id));

    CREATE POLICY "Blog posts public published select policy"
      ON public.website_blog_posts FOR SELECT
      TO anon, authenticated
      USING (
        status = 'published'
        AND public.is_website_subscription_active(website_id)
        AND EXISTS (
          SELECT 1
          FROM public.subscribed_websites sw
          WHERE sw.id = website_id
            AND sw.deployment_status = 'live'
        )
      );

    CREATE POLICY "Blog posts active sub insert policy"
      ON public.website_blog_posts FOR INSERT
      TO authenticated
      WITH CHECK (
        public.can_author_website_blog(website_id)
        AND public.is_website_subscription_active(website_id)
      );

    CREATE POLICY "Blog posts active sub update policy"
      ON public.website_blog_posts FOR UPDATE
      TO authenticated
      USING (
        public.can_author_website_blog(website_id)
        AND public.is_website_subscription_active(website_id)
      )
      WITH CHECK (
        public.can_author_website_blog(website_id)
        AND public.is_website_subscription_active(website_id)
      );

    CREATE POLICY "Blog posts active sub delete policy"
      ON public.website_blog_posts FOR DELETE
      TO authenticated
      USING (
        public.can_author_website_blog(website_id)
        AND public.is_website_subscription_active(website_id)
      );
  END IF;
END
$$;

-- ------------------------------------------------------------------------------
-- 2. Merchant Checkout Settings (Public-Safe Payment Methods & Delivery Rules)
--    Strictly excludes API secrets / gateway passwords.
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.merchant_checkout_settings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  website_id UUID NOT NULL REFERENCES public.subscribed_websites(id) ON DELETE CASCADE,
  store_id UUID REFERENCES public.stores(id) ON DELETE CASCADE,
  payment_methods JSONB NOT NULL DEFAULT '[]'::jsonb,
  delivery_settings JSONB NOT NULL DEFAULT '{
    "enabled": true,
    "insideCityLabel": "Inside Dhaka",
    "insideCityCharge": 60,
    "outsideCityLabel": "Outside Dhaka",
    "outsideCityCharge": 120,
    "storePickupEnabled": true,
    "storePickupLabel": "Store Pickup",
    "freeDeliveryThreshold": null,
    "extraZones": [],
    "deliveryInstructions": ""
  }'::jsonb,
  updated_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_merchant_checkout_settings_website UNIQUE (website_id),
  CONSTRAINT chk_merchant_checkout_payment_methods_array CHECK (jsonb_typeof(payment_methods) = 'array'),
  CONSTRAINT chk_merchant_checkout_delivery_object CHECK (jsonb_typeof(delivery_settings) = 'object')
);

CREATE INDEX IF NOT EXISTS idx_merchant_checkout_settings_store_id
  ON public.merchant_checkout_settings(store_id);

ALTER TABLE public.merchant_checkout_settings ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.merchant_checkout_settings FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.merchant_checkout_settings TO authenticated, service_role;
REVOKE ALL ON public.merchant_checkout_settings FROM anon;

DROP POLICY IF EXISTS "Merchant checkout settings owner select" ON public.merchant_checkout_settings;
CREATE POLICY "Merchant checkout settings owner select"
  ON public.merchant_checkout_settings FOR SELECT
  TO authenticated
  USING (public.can_author_website_blog(website_id));

DROP POLICY IF EXISTS "Merchant checkout settings owner insert" ON public.merchant_checkout_settings;
CREATE POLICY "Merchant checkout settings owner insert"
  ON public.merchant_checkout_settings FOR INSERT
  TO authenticated
  WITH CHECK (public.can_author_website_blog(website_id));

DROP POLICY IF EXISTS "Merchant checkout settings owner update" ON public.merchant_checkout_settings;
CREATE POLICY "Merchant checkout settings owner update"
  ON public.merchant_checkout_settings FOR UPDATE
  TO authenticated
  USING (public.can_author_website_blog(website_id))
  WITH CHECK (public.can_author_website_blog(website_id));

DROP POLICY IF EXISTS "Merchant checkout settings owner delete" ON public.merchant_checkout_settings;
CREATE POLICY "Merchant checkout settings owner delete"
  ON public.merchant_checkout_settings FOR DELETE
  TO authenticated
  USING (public.can_author_website_blog(website_id));

-- ------------------------------------------------------------------------------
-- 3. Private Merchant Payment Gateway Secrets (Server-Only Credential Isolation)
--    Never readable by anon or public tenant resolution endpoints.
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.merchant_payment_gateway_secrets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  website_id UUID NOT NULL REFERENCES public.subscribed_websites(id) ON DELETE CASCADE,
  store_id UUID REFERENCES public.stores(id) ON DELETE CASCADE,
  provider TEXT NOT NULL CHECK (provider IN ('bkash', 'nagad', 'rocket', 'sslcommerz')),
  merchant_account TEXT,
  merchant_id TEXT,
  app_key_encrypted TEXT,
  app_secret_encrypted TEXT,
  username_encrypted TEXT,
  password_encrypted TEXT,
  store_password_encrypted TEXT,
  provider_verified BOOLEAN NOT NULL DEFAULT FALSE,
  updated_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_merchant_gateway_secret_site_provider UNIQUE (website_id, provider)
);

CREATE INDEX IF NOT EXISTS idx_merchant_gateway_secrets_website
  ON public.merchant_payment_gateway_secrets(website_id);

ALTER TABLE public.merchant_payment_gateway_secrets ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.merchant_payment_gateway_secrets FROM PUBLIC;
REVOKE ALL ON public.merchant_payment_gateway_secrets FROM anon;
REVOKE ALL ON public.merchant_payment_gateway_secrets FROM authenticated;
GRANT ALL ON public.merchant_payment_gateway_secrets TO service_role;

-- ------------------------------------------------------------------------------
-- 4. Additive Order Payment Verification & Discount Snapshot Columns
-- ------------------------------------------------------------------------------
ALTER TABLE IF EXISTS public.orders
  ADD COLUMN IF NOT EXISTS website_id UUID REFERENCES public.subscribed_websites(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS payment_mode TEXT DEFAULT 'manual',
  ADD COLUMN IF NOT EXISTS payment_reference TEXT,
  ADD COLUMN IF NOT EXISTS payment_sender_number TEXT,
  ADD COLUMN IF NOT EXISTS payment_verification_status TEXT DEFAULT 'pending'
    CHECK (payment_verification_status IN ('not_required', 'pending', 'verified', 'rejected')),
  ADD COLUMN IF NOT EXISTS discount_amount NUMERIC NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_orders_website_id ON public.orders(website_id);

-- Notify PostgREST schema cache reload
NOTIFY pgrst, 'reload schema';
