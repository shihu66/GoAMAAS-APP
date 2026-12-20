-- ==============================================================================
-- ADDITIVE MIGRATION DRAFT: Multi-Tenant Product Category Management System
-- Safe, forward-only, idempotent PostgreSQL migration for GoAMAAS Supabase.
--
-- IMPORTANT SAFETY NOTICE:
-- - This file is a proposed migration draft. Do NOT assume it is applied until
--   reviewed and executed explicitly inside a single transaction by an operator.
-- - Application code also maintains backward-compatible fallback until applied.
-- ==============================================================================

BEGIN;

-- ------------------------------------------------------------------------------
-- 0. DEPENDENCY PREFLIGHT
-- ------------------------------------------------------------------------------
DO $_preflight_$
BEGIN
  IF pg_catalog.to_regclass('public.stores') IS NULL THEN
    RAISE EXCEPTION 'Preflight error: public.stores table does not exist.';
  END IF;
  IF pg_catalog.to_regclass('public.subscribed_websites') IS NULL THEN
    RAISE EXCEPTION 'Preflight error: public.subscribed_websites table does not exist.';
  END IF;
  IF pg_catalog.to_regclass('public.products') IS NULL THEN
    RAISE EXCEPTION 'Preflight error: public.products table does not exist.';
  END IF;
  IF pg_catalog.to_regprocedure('public.can_access_store(uuid)') IS NULL
     OR pg_catalog.to_regprocedure('public.can_manage_store(uuid)') IS NULL THEN
    RAISE EXCEPTION 'Preflight error: public.can_access_store(uuid) and public.can_manage_store(uuid) must exist.';
  END IF;
  IF pg_catalog.to_regprocedure('auth.uid()') IS NULL THEN
    RAISE EXCEPTION 'Preflight error: auth.uid() function must exist.';
  END IF;
END $_preflight_$;

-- ------------------------------------------------------------------------------
-- 1. PRODUCT CATEGORIES TABLE (Scoped per Store / Optional Website)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.product_categories (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  store_id UUID REFERENCES public.stores(id) ON DELETE CASCADE NOT NULL,
  website_id UUID REFERENCES public.subscribed_websites(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (pg_catalog.char_length(pg_catalog.btrim(name)) BETWEEN 1 AND 120),
  slug TEXT NOT NULL CHECK (
    slug ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$'
    AND pg_catalog.char_length(slug) BETWEEN 1 AND 80
  ),
  description TEXT NOT NULL DEFAULT '',
  image_url TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_product_categories_store_slug UNIQUE (store_id, slug)
);

CREATE INDEX IF NOT EXISTS idx_product_categories_store_order
  ON public.product_categories (store_id, sort_order, name);

CREATE INDEX IF NOT EXISTS idx_product_categories_store_active
  ON public.product_categories (store_id, is_active);

CREATE INDEX IF NOT EXISTS idx_product_categories_website_active
  ON public.product_categories (website_id, is_active)
  WHERE website_id IS NOT NULL;

ALTER TABLE public.product_categories ENABLE ROW LEVEL SECURITY;

-- ------------------------------------------------------------------------------
-- 2. SAFE PRODUCT FOREIGN KEY LINKAGE (ON DELETE SET NULL keeps products intact)
-- ------------------------------------------------------------------------------
ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS category_id UUID REFERENCES public.product_categories(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_products_store_category_id
  ON public.products (store_id, category_id);

-- ------------------------------------------------------------------------------
-- 3. SECURITY VALIDATION TRIGGERS (Cross-Tenant & SVG/XSS Prevention)
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.validate_product_category_scope()
RETURNS trigger AS $$
DECLARE
  v_site_store_id UUID;
  v_site_user_id UUID;
  v_store_owner_id UUID;
  v_clean_img TEXT;
  v_norm_img TEXT;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.store_id IS DISTINCT FROM OLD.store_id THEN
    RAISE EXCEPTION 'Access denied: Cannot transfer product categories between stores.';
  END IF;

  NEW.name := pg_catalog.btrim(COALESCE(NEW.name, ''));
  IF pg_catalog.char_length(NEW.name) < 1 OR pg_catalog.char_length(NEW.name) > 120 THEN
    RAISE EXCEPTION 'Invalid category name: must be between 1 and 120 characters.';
  END IF;

  NEW.slug := pg_catalog.lower(pg_catalog.btrim(COALESCE(NEW.slug, '')));
  IF NEW.slug !~ '^[a-z0-9]+(?:-[a-z0-9]+)*$' OR pg_catalog.char_length(NEW.slug) > 80 THEN
    RAISE EXCEPTION 'Invalid category slug: must match lowercase alphanumeric hyphen format.';
  END IF;

  NEW.description := COALESCE(pg_catalog.btrim(NEW.description), '');
  NEW.sort_order := GREATEST(0, COALESCE(NEW.sort_order, 0));
  NEW.updated_at := NOW();

  IF NEW.image_url IS NOT NULL THEN
    v_clean_img := pg_catalog.btrim(NEW.image_url);
    IF v_clean_img = '' THEN
      NEW.image_url := NULL;
    ELSE
      v_norm_img := pg_catalog.lower(
        pg_catalog.regexp_replace(v_clean_img, '[[:cntrl:][:space:]]+', '', 'g')
      );
      IF pg_catalog.left(v_norm_img, 2) = '//'
         OR pg_catalog.left(v_norm_img, 2) = '/\'
         OR pg_catalog.left(v_norm_img, 1) = '\'
         OR v_norm_img LIKE 'javascript:%'
         OR v_norm_img LIKE 'vbscript:%'
         OR v_norm_img LIKE 'file:%'
         OR v_norm_img LIKE 'blob:%'
         OR v_norm_img LIKE 'data:image/svg%'
         OR v_norm_img LIKE 'data:text/%'
         OR v_norm_img ~ '\.svgz?([?#]|$)' THEN
        RAISE EXCEPTION 'Invalid category image_url: Unsafe URI scheme or SVG content is not permitted.';
      END IF;

      IF v_norm_img LIKE 'data:%'
         AND v_norm_img !~ '^data:image/(png|jpeg|jpg|webp|gif|avif);base64,[a-z0-9+/=]+$' THEN
        RAISE EXCEPTION 'Invalid category image_url: Only raster PNG, JPEG, WebP, GIF, or AVIF base64 data URIs are permitted.';
      END IF;

      IF v_norm_img ~ '^[a-z][a-z0-9+.-]*:'
         AND v_norm_img !~ '^(https?://|data:image/(png|jpeg|jpg|webp|gif|avif);base64,)' THEN
        RAISE EXCEPTION 'Invalid category image_url: Unsafe URI scheme is not permitted.';
      END IF;
    END IF;
  END IF;

  IF NEW.website_id IS NOT NULL THEN
    SELECT sw.store_id, sw.user_id
    INTO v_site_store_id, v_site_user_id
    FROM public.subscribed_websites sw
    WHERE sw.id = NEW.website_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Invalid website_id: Subscribed website record does not exist.';
    END IF;

    IF v_site_store_id IS NOT NULL AND v_site_store_id <> NEW.store_id THEN
      RAISE EXCEPTION 'Access denied: Category website_id belongs to a different store.';
    END IF;

    IF v_site_store_id IS NULL THEN
      SELECT s.owner_id INTO v_store_owner_id FROM public.stores s WHERE s.id = NEW.store_id;
      IF v_store_owner_id IS NULL OR v_site_user_id IS NULL OR v_store_owner_id <> v_site_user_id THEN
        RAISE EXCEPTION 'Access denied: Category website_id belongs to a different merchant.';
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp;

REVOKE ALL ON FUNCTION public.validate_product_category_scope() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.validate_product_category_scope() FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.validate_product_category_scope() TO service_role;

DROP TRIGGER IF EXISTS trg_validate_product_category_scope ON public.product_categories;
CREATE TRIGGER trg_validate_product_category_scope
  BEFORE INSERT OR UPDATE ON public.product_categories
  FOR EACH ROW
  EXECUTE FUNCTION public.validate_product_category_scope();

CREATE OR REPLACE FUNCTION public.validate_product_category_assignment()
RETURNS trigger AS $$
DECLARE
  v_cat_store_id UUID;
  v_cat_website_id UUID;
BEGIN
  IF NEW.category_id IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT pc.store_id, pc.website_id
  INTO v_cat_store_id, v_cat_website_id
  FROM public.product_categories pc
  WHERE pc.id = NEW.category_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invalid category_id: Product category does not exist.';
  END IF;

  IF v_cat_store_id IS DISTINCT FROM NEW.store_id THEN
    RAISE EXCEPTION 'Access denied: Cannot assign a product category belonging to another store.';
  END IF;

  IF v_cat_website_id IS NOT NULL
     AND NEW.website_id IS NOT NULL
     AND v_cat_website_id IS DISTINCT FROM NEW.website_id THEN
    RAISE EXCEPTION 'Access denied: Product category belongs to a different website storefront.';
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp;

REVOKE ALL ON FUNCTION public.validate_product_category_assignment() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.validate_product_category_assignment() FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.validate_product_category_assignment() TO service_role;

DROP TRIGGER IF EXISTS trg_validate_product_category_assignment ON public.products;
CREATE TRIGGER trg_validate_product_category_assignment
  BEFORE INSERT OR UPDATE OF store_id, website_id, category_id ON public.products
  FOR EACH ROW
  EXECUTE FUNCTION public.validate_product_category_assignment();

-- ------------------------------------------------------------------------------
-- 4. SELECTIVE RLS POLICIES FOR public.product_categories
-- ------------------------------------------------------------------------------
DROP POLICY IF EXISTS "Product categories owner select" ON public.product_categories;
CREATE POLICY "Product categories owner select"
  ON public.product_categories FOR SELECT
  TO authenticated
  USING (public.can_access_store(store_id));

DROP POLICY IF EXISTS "Product categories owner insert" ON public.product_categories;
CREATE POLICY "Product categories owner insert"
  ON public.product_categories FOR INSERT
  TO authenticated
  WITH CHECK (public.can_manage_store(store_id));

DROP POLICY IF EXISTS "Product categories owner update" ON public.product_categories;
CREATE POLICY "Product categories owner update"
  ON public.product_categories FOR UPDATE
  TO authenticated
  USING (public.can_manage_store(store_id))
  WITH CHECK (public.can_manage_store(store_id));

DROP POLICY IF EXISTS "Product categories owner delete" ON public.product_categories;
CREATE POLICY "Product categories owner delete"
  ON public.product_categories FOR DELETE
  TO authenticated
  USING (public.can_manage_store(store_id));

DROP POLICY IF EXISTS "Product categories public live read" ON public.product_categories;
CREATE POLICY "Product categories public live read"
  ON public.product_categories FOR SELECT
  TO anon, authenticated
  USING (
    is_active = TRUE
    AND EXISTS (
      SELECT 1
      FROM public.subscribed_websites sw
      WHERE (
        sw.id = product_categories.website_id
        OR (product_categories.website_id IS NULL AND sw.store_id = product_categories.store_id)
      )
      AND sw.deployment_status = 'live'
      AND sw.status = 'active'
      AND sw.payment_status = 'paid'
      AND (sw.current_period_end IS NULL OR sw.current_period_end > NOW())
    )
  );

-- ------------------------------------------------------------------------------
-- 5. GRANTS & POST-FLIGHT SECURITY INVARIANT ASSERTIONS
-- ------------------------------------------------------------------------------
GRANT SELECT, INSERT, UPDATE, DELETE ON public.product_categories TO authenticated;
GRANT SELECT ON public.product_categories TO anon;
GRANT ALL ON public.product_categories TO service_role;

NOTIFY pgrst, 'reload schema';

DO $_verify_$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname = 'product_categories' AND c.relrowsecurity = TRUE
  ) THEN
    RAISE EXCEPTION 'Security invariant check failed: RLS must be enabled on public.product_categories.';
  END IF;

  IF has_function_privilege('anon', 'public.validate_product_category_scope()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.validate_product_category_scope()', 'EXECUTE')
     OR has_function_privilege('anon', 'public.validate_product_category_assignment()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.validate_product_category_assignment()', 'EXECUTE') THEN
    RAISE EXCEPTION 'Security invariant check failed: anon/authenticated must not hold EXECUTE on trigger helper functions.';
  END IF;
END $_verify_$;

COMMIT;
