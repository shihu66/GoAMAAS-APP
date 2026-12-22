-- ==============================================================================
-- PHASE 2 CONSOLIDATED MIGRATION (STAGING-FIRST, PRODUCTION-SAFE)
-- File: proposed_migrations/20261217_multi_category_products_consolidated.sql
-- Project: GoAMAAS (Supabase / PostgreSQL)
--
-- IMPORTANT SAFETY & NON-EXECUTION NOTICE:
--   - This is a proposed migration file only. Do NOT apply directly to Production
--     without running Staging preflight, execution, backfill verification, and
--     tenant-isolation negative tests first.
--   - Strictly ADDITIVE design:
--       * Does NOT modify public.products (columns, rows, triggers, or RLS).
--       * Does NOT add products.category_id.
--       * Keeps public.products.category (TEXT) intact as legacy compatibility data.
--       * Does NOT modify public.stores, public.subscribed_websites, or any
--         existing security helper functions (can_access_store, can_manage_store,
--         is_admin, protect_tenant_store_id, validate_product_website_scope,
--         is_website_publicly_live, is_website_subscription_active).
--   - Supersedes earlier drafts:
--       * proposed_migrations/20261215_product_categories_system.sql
--       * proposed_migrations/20261216_multi_category_products_junction.sql
-- ==============================================================================

BEGIN;

-- ------------------------------------------------------------------------------
-- 0. STRICT FAIL-CLOSED PREFLIGHT CHECKS
-- ------------------------------------------------------------------------------
DO $_preflight_$
DECLARE
  v_products_oid          oid;
  v_stores_oid            oid;
  v_websites_oid          oid;
  v_missing_cols          text[];
  v_missing_funcs         text[];
BEGIN
  -- 0.1 Required existing base tables must exist as ordinary tables
  SELECT c.oid INTO v_stores_oid
  FROM pg_catalog.pg_class c
  JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relname = 'stores' AND c.relkind = 'r';

  IF v_stores_oid IS NULL THEN
    RAISE EXCEPTION 'Preflight failed: public.stores table does not exist.';
  END IF;

  SELECT c.oid INTO v_websites_oid
  FROM pg_catalog.pg_class c
  JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relname = 'subscribed_websites' AND c.relkind = 'r';

  IF v_websites_oid IS NULL THEN
    RAISE EXCEPTION 'Preflight failed: public.subscribed_websites table does not exist.';
  END IF;

  SELECT c.oid INTO v_products_oid
  FROM pg_catalog.pg_class c
  JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relname = 'products' AND c.relkind = 'r';

  IF v_products_oid IS NULL THEN
    RAISE EXCEPTION 'Preflight failed: public.products table does not exist.';
  END IF;

  -- 0.2 Verify required columns on existing tables without assuming products.category_id
  SELECT array_agg(req.col ORDER BY req.col)
  INTO v_missing_cols
  FROM unnest(ARRAY['id', 'owner_id']) AS req(col)
  WHERE NOT EXISTS (
    SELECT 1 FROM information_schema.columns c
    WHERE c.table_schema = 'public' AND c.table_name = 'stores' AND c.column_name = req.col
  );
  IF v_missing_cols IS NOT NULL THEN
    RAISE EXCEPTION 'Preflight failed: public.stores missing columns: %.', array_to_string(v_missing_cols, ', ');
  END IF;

  SELECT array_agg(req.col ORDER BY req.col)
  INTO v_missing_cols
  FROM unnest(ARRAY['id', 'user_id', 'store_id', 'payment_status', 'status', 'deployment_status', 'current_period_end']) AS req(col)
  WHERE NOT EXISTS (
    SELECT 1 FROM information_schema.columns c
    WHERE c.table_schema = 'public' AND c.table_name = 'subscribed_websites' AND c.column_name = req.col
  );
  IF v_missing_cols IS NOT NULL THEN
    RAISE EXCEPTION 'Preflight failed: public.subscribed_websites missing columns: %.', array_to_string(v_missing_cols, ', ');
  END IF;

  SELECT array_agg(req.col ORDER BY req.col)
  INTO v_missing_cols
  FROM unnest(ARRAY['id', 'store_id', 'website_id', 'category', 'name', 'status']) AS req(col)
  WHERE NOT EXISTS (
    SELECT 1 FROM information_schema.columns c
    WHERE c.table_schema = 'public' AND c.table_name = 'products' AND c.column_name = req.col
  );
  IF v_missing_cols IS NOT NULL THEN
    RAISE EXCEPTION 'Preflight failed: public.products missing columns: %.', array_to_string(v_missing_cols, ', ');
  END IF;

  -- 0.3 Verify required existing security helper functions exist
  SELECT array_agg(sig ORDER BY sig)
  INTO v_missing_funcs
  FROM unnest(ARRAY[
    'public.can_access_store(uuid)',
    'public.can_manage_store(uuid)',
    'public.is_admin()',
    'auth.uid()'
  ]) AS sig
  WHERE pg_catalog.to_regprocedure(sig) IS NULL;

  IF v_missing_funcs IS NOT NULL THEN
    RAISE EXCEPTION 'Preflight failed: Missing required helper function(s): %.', array_to_string(v_missing_funcs, ', ');
  END IF;

  -- 0.4 Snapshot existing public.products invariants to prove zero mutation in postflight
  PERFORM pg_catalog.set_config(
    'goamaas.pre_products_cols',
    COALESCE((
      SELECT string_agg(attname || ':' || format_type(atttypid, atttypmod), ',' ORDER BY attnum)
      FROM pg_catalog.pg_attribute
      WHERE attrelid = v_products_oid AND attnum > 0 AND NOT attisdropped
    ), ''),
    true
  );

  PERFORM pg_catalog.set_config(
    'goamaas.pre_products_triggers',
    COALESCE((
      SELECT string_agg(tgname, ',' ORDER BY tgname)
      FROM pg_catalog.pg_trigger
      WHERE tgrelid = v_products_oid AND NOT tgisinternal
    ), ''),
    true
  );

  PERFORM pg_catalog.set_config(
    'goamaas.pre_products_policies',
    COALESCE((
      SELECT string_agg(policyname, ',' ORDER BY policyname)
      FROM pg_catalog.pg_policies
      WHERE schemaname = 'public' AND tablename = 'products'
    ), ''),
    true
  );

  PERFORM pg_catalog.set_config(
    'goamaas.pre_products_count',
    (SELECT count(*)::text FROM public.products),
    true
  );
END $_preflight_$;


-- ------------------------------------------------------------------------------
-- 1. PRODUCT CATEGORIES TABLE (Store-Scoped, Optional Website Scope)
--    Multi-website-per-store rule:
--      * website_id IS NULL  => store-level category shared by products in store.
--      * website_id IS NOT NULL => isolated strictly to that subscribed website.
--      * ON DELETE CASCADE prevents deleting a website from silently promoting
--        website-specific categories to store-wide (website_id = NULL) visibility.
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.product_categories (
  id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id    UUID        NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
  website_id  UUID        NULL REFERENCES public.subscribed_websites(id) ON DELETE CASCADE,
  name        TEXT        NOT NULL CHECK (pg_catalog.char_length(pg_catalog.btrim(name)) BETWEEN 1 AND 120),
  slug        TEXT        NOT NULL CHECK (
    slug ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$'
    AND pg_catalog.char_length(slug) BETWEEN 1 AND 80
  ),
  description TEXT        NOT NULL DEFAULT '' CHECK (pg_catalog.char_length(description) <= 500),
  image_url   TEXT        NULL,
  sort_order  INTEGER     NOT NULL DEFAULT 0 CHECK (sort_order >= 0),
  is_active   BOOLEAN     NOT NULL DEFAULT TRUE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_product_categories_store_slug UNIQUE (store_id, slug)
);

CREATE INDEX IF NOT EXISTS idx_product_categories_store_order
  ON public.product_categories (store_id, sort_order, name);

CREATE INDEX IF NOT EXISTS idx_product_categories_store_active
  ON public.product_categories (store_id, is_active, sort_order, name);

CREATE INDEX IF NOT EXISTS idx_product_categories_website_active
  ON public.product_categories (website_id, is_active, sort_order)
  WHERE website_id IS NOT NULL;

ALTER TABLE public.product_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.product_categories NO FORCE ROW LEVEL SECURITY;


-- ------------------------------------------------------------------------------
-- 2. PRODUCT CATEGORY ASSIGNMENTS JUNCTION TABLE (Many-to-Many)
--    ON DELETE CASCADE on website_id ensures website-scoped assignments are
--    removed when a subscribed website is deleted rather than degrading to NULL.
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.product_category_assignments (
  id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id    UUID        NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
  website_id  UUID        NULL REFERENCES public.subscribed_websites(id) ON DELETE CASCADE,
  product_id  UUID        NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  category_id UUID        NOT NULL REFERENCES public.product_categories(id) ON DELETE CASCADE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_product_category_assignments_product_category UNIQUE (product_id, category_id)
);

CREATE INDEX IF NOT EXISTS idx_pca_store_product
  ON public.product_category_assignments (store_id, product_id);

CREATE INDEX IF NOT EXISTS idx_pca_store_category
  ON public.product_category_assignments (store_id, category_id);

CREATE INDEX IF NOT EXISTS idx_pca_product_id
  ON public.product_category_assignments (product_id);

CREATE INDEX IF NOT EXISTS idx_pca_category_id
  ON public.product_category_assignments (category_id);

CREATE INDEX IF NOT EXISTS idx_pca_website_id
  ON public.product_category_assignments (website_id)
  WHERE website_id IS NOT NULL;

ALTER TABLE public.product_category_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.product_category_assignments NO FORCE ROW LEVEL SECURITY;


-- ------------------------------------------------------------------------------
-- 2b. INTERNAL BACKFILL STATE MARKER (PREVENTS RE-RUNNING ONE-TIME BACKFILL)
--     Tracks completion of the initial legacy public.products.category backfill
--     so repeated migration runs NEVER recreate assignments that merchants
--     intentionally removed afterward. Service-role only; zero PUBLIC/anon/auth grants.
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.product_category_migration_state (
  backfill_key        TEXT        PRIMARY KEY,
  applied_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  categories_created  INTEGER     NOT NULL DEFAULT 0 CHECK (categories_created >= 0),
  assignments_created INTEGER     NOT NULL DEFAULT 0 CHECK (assignments_created >= 0)
);

ALTER TABLE public.product_category_migration_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.product_category_migration_state NO FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Product category migration state service role policy" ON public.product_category_migration_state;
CREATE POLICY "Product category migration state service role policy"
  ON public.product_category_migration_state
  AS PERMISSIVE
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);

REVOKE ALL ON TABLE public.product_category_migration_state FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.product_category_migration_state TO service_role;


-- ------------------------------------------------------------------------------
-- 3. SECURITY & TENANT-SCOPE VALIDATION TRIGGERS (NEW TABLES ONLY)
-- ------------------------------------------------------------------------------

-- 3.1 Validate product_categories tenant ownership, slug, and safe image_url
CREATE OR REPLACE FUNCTION public.validate_product_category_scope()
RETURNS trigger AS $$
DECLARE
  v_site_store_id  UUID;
  v_site_user_id   UUID;
  v_store_owner_id UUID;
  v_clean_img      TEXT;
  v_norm_img       TEXT;
  v_conflict_count INTEGER;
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
    RAISE EXCEPTION 'Invalid category slug: must match lowercase alphanumeric hyphen format (max 80 chars).';
  END IF;

  NEW.description := pg_catalog.left(COALESCE(pg_catalog.btrim(NEW.description), ''), 500);
  NEW.sort_order := GREATEST(0, COALESCE(NEW.sort_order, 0));
  NEW.is_active := COALESCE(NEW.is_active, TRUE);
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

    IF v_site_user_id IS NULL AND NOT public.is_admin() THEN
      RAISE EXCEPTION 'Access denied: Cannot link category to an unowned website record.';
    END IF;

    IF v_site_store_id IS NOT NULL THEN
      IF v_site_store_id <> NEW.store_id THEN
        RAISE EXCEPTION 'Access denied: Category website_id belongs to a different store.';
      END IF;
    ELSE
      SELECT s.owner_id INTO v_store_owner_id FROM public.stores s WHERE s.id = NEW.store_id;
      IF v_store_owner_id IS NULL OR v_site_user_id IS NULL OR v_store_owner_id <> v_site_user_id THEN
        RAISE EXCEPTION 'Access denied: Category website_id belongs to a different merchant.';
      END IF;
    END IF;
  END IF;

  -- Prevent narrowing or switching a category's website scope while incompatible
  -- product assignments still reference it (widening to NULL is always safe).
  IF TG_OP = 'UPDATE'
     AND NEW.website_id IS DISTINCT FROM OLD.website_id
     AND NEW.website_id IS NOT NULL THEN
    SELECT count(*)::integer
    INTO v_conflict_count
    FROM public.product_category_assignments a
    JOIN public.products p ON p.id = a.product_id
    WHERE a.category_id = NEW.id
      AND (
        p.website_id IS DISTINCT FROM NEW.website_id
        OR a.website_id IS DISTINCT FROM NEW.website_id
      );

    IF v_conflict_count > 0 THEN
      RAISE EXCEPTION 'Cannot narrow category website scope: % assigned product(s) belong to another website or have no website assigned. Reassign or remove them first.', v_conflict_count;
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


-- 3.2 Validate product_category_assignments cross-store & website-scope integrity
CREATE OR REPLACE FUNCTION public.validate_product_category_assignment_scope()
RETURNS trigger AS $$
DECLARE
  v_prod_store_id    UUID;
  v_prod_website_id  UUID;
  v_cat_store_id     UUID;
  v_cat_website_id   UUID;
  v_site_store_id    UUID;
  v_site_user_id     UUID;
  v_store_owner_id   UUID;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.store_id IS DISTINCT FROM OLD.store_id THEN
      RAISE EXCEPTION 'Access denied: Cannot transfer product category assignments between stores.';
    END IF;
    IF NEW.product_id IS DISTINCT FROM OLD.product_id OR NEW.category_id IS DISTINCT FROM OLD.category_id THEN
      RAISE EXCEPTION 'Invalid assignment update: Delete and recreate assignment instead of mutating product_id or category_id.';
    END IF;
  END IF;

  SELECT p.store_id, p.website_id
  INTO v_prod_store_id, v_prod_website_id
  FROM public.products p
  WHERE p.id = NEW.product_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invalid product_id: Target product does not exist.';
  END IF;

  SELECT pc.store_id, pc.website_id
  INTO v_cat_store_id, v_cat_website_id
  FROM public.product_categories pc
  WHERE pc.id = NEW.category_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invalid category_id: Target product category does not exist.';
  END IF;

  IF v_prod_store_id IS DISTINCT FROM NEW.store_id THEN
    RAISE EXCEPTION 'Access denied: Product does not belong to assignment store_id.';
  END IF;

  IF v_cat_store_id IS DISTINCT FROM NEW.store_id THEN
    RAISE EXCEPTION 'Access denied: Category does not belong to assignment store_id.';
  END IF;

  -- Multi-website-per-store assignment matrix (all belonging to NEW.store_id):
  --   1. Store-level category (v_cat_website_id IS NULL):
  --        usable by store products with NULL website_id (assignment.website_id IS NULL)
  --        or website-bound products (assignment.website_id = p.website_id).
  --   2. Website-specific category (v_cat_website_id IS NOT NULL):
  --        usable ONLY by products bound to the exact same website (v_prod_website_id = v_cat_website_id)
  --        with assignment.website_id = v_cat_website_id.
  --        Disallowed for products with website_id IS NULL or a sibling website.
  IF v_cat_website_id IS NOT NULL THEN
    IF v_prod_website_id IS NULL THEN
      RAISE EXCEPTION 'Access denied: Website-specific category cannot be assigned to a product with NULL website_id.';
    END IF;
    IF v_cat_website_id IS DISTINCT FROM v_prod_website_id THEN
      RAISE EXCEPTION 'Access denied: Category belongs to a different website storefront than the product.';
    END IF;
  END IF;

  -- Require assignment.website_id to be consistent with product and category website scope
  IF NEW.website_id IS DISTINCT FROM v_prod_website_id THEN
    RAISE EXCEPTION 'Access denied: Assignment website_id must match the target product website_id.';
  END IF;

  IF v_cat_website_id IS NOT NULL AND NEW.website_id IS DISTINCT FROM v_cat_website_id THEN
    RAISE EXCEPTION 'Access denied: Assignment website_id must match the target website-specific category.';
  END IF;

  IF NEW.website_id IS NOT NULL THEN
    SELECT sw.store_id, sw.user_id
    INTO v_site_store_id, v_site_user_id
    FROM public.subscribed_websites sw
    WHERE sw.id = NEW.website_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Invalid website_id: Subscribed website record does not exist.';
    END IF;

    IF v_site_user_id IS NULL AND NOT public.is_admin() THEN
      RAISE EXCEPTION 'Access denied: Cannot link category assignment to an unowned website record.';
    END IF;

    IF v_site_store_id IS NOT NULL THEN
      IF v_site_store_id <> NEW.store_id THEN
        RAISE EXCEPTION 'Access denied: Assignment website_id belongs to a different store.';
      END IF;
    ELSE
      SELECT s.owner_id INTO v_store_owner_id FROM public.stores s WHERE s.id = NEW.store_id;
      IF v_store_owner_id IS NULL OR v_site_user_id IS NULL OR v_store_owner_id <> v_site_user_id THEN
        RAISE EXCEPTION 'Access denied: Assignment website_id belongs to a different merchant.';
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp;

REVOKE ALL ON FUNCTION public.validate_product_category_assignment_scope() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.validate_product_category_assignment_scope() FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.validate_product_category_assignment_scope() TO service_role;

DROP TRIGGER IF EXISTS trg_validate_product_category_assignment_scope ON public.product_category_assignments;
CREATE TRIGGER trg_validate_product_category_assignment_scope
  BEFORE INSERT OR UPDATE ON public.product_category_assignments
  FOR EACH ROW
  EXECUTE FUNCTION public.validate_product_category_assignment_scope();


-- ------------------------------------------------------------------------------
-- 4. SCOPED SECURITY DEFINER PUBLIC-READ PREDICATES (AVOIDING ANON TABLE GRANTS)
--    Because public.subscribed_websites and public.products have no anon SELECT
--    access, public storefront RLS predicates evaluate live/paid/active/visible
--    visibility through minimal, non-recursive STABLE SECURITY DEFINER booleans.
-- ------------------------------------------------------------------------------

-- 4.1 Public storefront category visibility check
--     Matches GoAMAAS strict 30-day active subscription cutoff enforced by
--     api/resolve-tenant.ts, sibling public APIs, and isWebsiteTrulyLive():
--     blocks grace_period, past_due, suspended, cancelled, draft, unpaid,
--     non-live, and expired current_period_end websites.
CREATE OR REPLACE FUNCTION public.can_public_view_product_category(
  p_store_id   UUID,
  p_website_id UUID,
  p_is_active  BOOLEAN
)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT
    p_is_active IS TRUE
    AND p_store_id IS NOT NULL
    AND EXISTS (
      SELECT 1
      FROM public.subscribed_websites sw
      LEFT JOIN public.stores s ON s.id = p_store_id
      WHERE sw.deployment_status = 'live'
        AND sw.payment_status = 'paid'
        AND sw.status = 'active'
        AND sw.current_period_end IS NOT NULL
        AND sw.current_period_end > NOW()
        AND (
          sw.store_id = p_store_id
          OR (sw.store_id IS NULL AND s.id = p_store_id AND s.owner_id = sw.user_id)
        )
        AND (
          p_website_id IS NULL
          OR sw.id = p_website_id
        )
    );
$$;

REVOKE ALL ON FUNCTION public.can_public_view_product_category(UUID, UUID, BOOLEAN) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.can_public_view_product_category(UUID, UUID, BOOLEAN) TO anon, authenticated, service_role;


-- 4.2 Public storefront assignment visibility check
--     Hides assignments when category is inactive, product is non-active or
--     hidden (is_visible = false if column exists), or storefront is not live/paid/unexpired.
CREATE OR REPLACE FUNCTION public.can_public_view_product_category_assignment(
  p_store_id    UUID,
  p_website_id  UUID,
  p_product_id  UUID,
  p_category_id UUID
)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT
    p_store_id IS NOT NULL
    AND p_product_id IS NOT NULL
    AND p_category_id IS NOT NULL
    AND EXISTS (
      SELECT 1
      FROM public.products p
      JOIN public.product_categories pc ON pc.id = p_category_id
      JOIN public.stores s ON s.id = p_store_id
      JOIN public.subscribed_websites sw ON (
        sw.store_id = p_store_id
        OR (sw.store_id IS NULL AND sw.user_id = s.owner_id)
      )
      WHERE p.id = p_product_id
        AND p.store_id = p_store_id
        AND pc.store_id = p_store_id
        AND pc.is_active IS TRUE
        AND p.status = 'active'
        AND COALESCE((pg_catalog.to_jsonb(p) ->> 'is_visible')::boolean, TRUE) IS TRUE
        AND (pc.website_id IS NULL OR (p.website_id IS NOT NULL AND pc.website_id = p.website_id))
        AND p_website_id IS NOT DISTINCT FROM p.website_id
        AND sw.deployment_status = 'live'
        AND sw.payment_status = 'paid'
        AND sw.status = 'active'
        AND sw.current_period_end IS NOT NULL
        AND sw.current_period_end > NOW()
        AND (p_website_id IS NULL OR sw.id = p_website_id)
        AND (p.website_id IS NULL OR sw.id = p.website_id)
        AND (pc.website_id IS NULL OR sw.id = pc.website_id)
    );
$$;

REVOKE ALL ON FUNCTION public.can_public_view_product_category_assignment(UUID, UUID, UUID, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.can_public_view_product_category_assignment(UUID, UUID, UUID, UUID) TO anon, authenticated, service_role;


-- ------------------------------------------------------------------------------
-- 5. STRICT RLS POLICIES & LEAST-PRIVILEGE GRANTS
-- ------------------------------------------------------------------------------

-- 5.1 public.product_categories policies
--     Note on overlapping authenticated SELECT policies:
--       "Product categories public live read" intentionally includes authenticated
--       alongside anon so logged-in users previewing/visiting live storefronts can
--       read active live categories, while all dashboard queries filter by store_id
--       and all mutations strictly require can_manage_store(store_id).
DROP POLICY IF EXISTS "Product categories owner select" ON public.product_categories;
DROP POLICY IF EXISTS "Product categories owner insert" ON public.product_categories;
DROP POLICY IF EXISTS "Product categories owner update" ON public.product_categories;
DROP POLICY IF EXISTS "Product categories owner delete" ON public.product_categories;
DROP POLICY IF EXISTS "Product categories public live read" ON public.product_categories;
DROP POLICY IF EXISTS "Product categories service role policy" ON public.product_categories;

CREATE POLICY "Product categories owner select"
  ON public.product_categories
  AS PERMISSIVE
  FOR SELECT
  TO authenticated
  USING (public.can_access_store(store_id));

CREATE POLICY "Product categories owner insert"
  ON public.product_categories
  AS PERMISSIVE
  FOR INSERT
  TO authenticated
  WITH CHECK (public.can_manage_store(store_id));

CREATE POLICY "Product categories owner update"
  ON public.product_categories
  AS PERMISSIVE
  FOR UPDATE
  TO authenticated
  USING (public.can_manage_store(store_id))
  WITH CHECK (public.can_manage_store(store_id));

CREATE POLICY "Product categories owner delete"
  ON public.product_categories
  AS PERMISSIVE
  FOR DELETE
  TO authenticated
  USING (public.can_manage_store(store_id));

CREATE POLICY "Product categories public live read"
  ON public.product_categories
  AS PERMISSIVE
  FOR SELECT
  TO anon, authenticated
  USING (public.can_public_view_product_category(store_id, website_id, is_active));

CREATE POLICY "Product categories service role policy"
  ON public.product_categories
  AS PERMISSIVE
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);

REVOKE ALL ON TABLE public.product_categories FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.product_categories TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.product_categories TO authenticated;
GRANT ALL ON TABLE public.product_categories TO service_role;


-- 5.2 public.product_category_assignments policies
DROP POLICY IF EXISTS "Public read access for product category assignments" ON public.product_category_assignments;
DROP POLICY IF EXISTS "Authenticated merchants manage own product category assignments" ON public.product_category_assignments;
DROP POLICY IF EXISTS "Product category assignments owner select" ON public.product_category_assignments;
DROP POLICY IF EXISTS "Product category assignments owner insert" ON public.product_category_assignments;
DROP POLICY IF EXISTS "Product category assignments owner update" ON public.product_category_assignments;
DROP POLICY IF EXISTS "Product category assignments owner delete" ON public.product_category_assignments;
DROP POLICY IF EXISTS "Product category assignments public live read" ON public.product_category_assignments;
DROP POLICY IF EXISTS "Product category assignments service role policy" ON public.product_category_assignments;

CREATE POLICY "Product category assignments owner select"
  ON public.product_category_assignments
  AS PERMISSIVE
  FOR SELECT
  TO authenticated
  USING (public.can_access_store(store_id));

CREATE POLICY "Product category assignments owner insert"
  ON public.product_category_assignments
  AS PERMISSIVE
  FOR INSERT
  TO authenticated
  WITH CHECK (
    public.can_manage_store(store_id)
    AND EXISTS (
      SELECT 1
      FROM public.products p
      WHERE p.id = product_id
        AND p.store_id = product_category_assignments.store_id
    )
    AND EXISTS (
      SELECT 1
      FROM public.product_categories pc
      WHERE pc.id = category_id
        AND pc.store_id = product_category_assignments.store_id
    )
  );

CREATE POLICY "Product category assignments owner update"
  ON public.product_category_assignments
  AS PERMISSIVE
  FOR UPDATE
  TO authenticated
  USING (public.can_manage_store(store_id))
  WITH CHECK (
    public.can_manage_store(store_id)
    AND EXISTS (
      SELECT 1
      FROM public.products p
      WHERE p.id = product_id
        AND p.store_id = product_category_assignments.store_id
    )
    AND EXISTS (
      SELECT 1
      FROM public.product_categories pc
      WHERE pc.id = category_id
        AND pc.store_id = product_category_assignments.store_id
    )
  );

CREATE POLICY "Product category assignments owner delete"
  ON public.product_category_assignments
  AS PERMISSIVE
  FOR DELETE
  TO authenticated
  USING (public.can_manage_store(store_id));

CREATE POLICY "Product category assignments public live read"
  ON public.product_category_assignments
  AS PERMISSIVE
  FOR SELECT
  TO anon, authenticated
  USING (public.can_public_view_product_category_assignment(store_id, website_id, product_id, category_id));

CREATE POLICY "Product category assignments service role policy"
  ON public.product_category_assignments
  AS PERMISSIVE
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);

REVOKE ALL ON TABLE public.product_category_assignments FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.product_category_assignments TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.product_category_assignments TO authenticated;
GRANT ALL ON TABLE public.product_category_assignments TO service_role;


-- ------------------------------------------------------------------------------
-- 6. SAFE, IDEMPOTENT LEGACY BACKFILL FROM public.products.category (TEXT)
--    - Reads public.products.category WITHOUT altering any row in public.products.
--    - Never references products.category_id.
--    - Ignores NULL, empty/whitespace, 'Uncategorized', and 'General'
--      (case-insensitive), matching src/lib/productCategories.ts.
--    - Splits comma-separated category strings if present, trims, truncates to
--      120 chars, verifies website compatibility before reusing any existing
--      category (re-run safe), generates deterministic collision-free slugs,
--      and inserts idempotent junction rows.
--    - Gated by public.product_category_migration_state so repeated runs of this
--      migration NEVER restore assignments that merchants intentionally removed.
-- ------------------------------------------------------------------------------
DO $_backfill_$
DECLARE
  v_backfill_key        CONSTANT TEXT := 'initial_products_category_text_backfill_v1';
  v_backfill_applied_at TIMESTAMPTZ;
  v_cats_created        INTEGER := 0;
  v_assigns_created     INTEGER := 0;
  v_row_count           INTEGER := 0;
  v_rec                 RECORD;
  v_cat_id              UUID;
  v_base_slug           TEXT;
  v_candidate_slug      TEXT;
  v_suffix              INTEGER;
  v_suffix_str          TEXT;
  v_next_sort           INTEGER;
  v_safe_website        UUID;
  v_target_cat_site     UUID;
BEGIN
  SELECT ms.applied_at
  INTO v_backfill_applied_at
  FROM public.product_category_migration_state ms
  WHERE ms.backfill_key = v_backfill_key;

  IF FOUND THEN
    RAISE NOTICE 'Initial legacy category backfill (%) already completed at %; skipping to preserve manual assignment edits and removals.',
      v_backfill_key, v_backfill_applied_at;
    RETURN;
  END IF;

  FOR v_rec IN
    SELECT DISTINCT ON (p.store_id, p.id, LOWER(tok.clean_name))
      p.id                                                     AS product_id,
      p.store_id                                               AS store_id,
      p.website_id                                             AS product_website_id,
      pg_catalog.left(tok.clean_name, 120)                     AS category_name
    FROM public.products p
    CROSS JOIN LATERAL pg_catalog.regexp_split_to_table(COALESCE(p.category, ''), '\s*,\s*') AS raw_tok(val)
    CROSS JOIN LATERAL (
      SELECT pg_catalog.btrim(raw_tok.val) AS clean_name
    ) AS tok
    WHERE p.store_id IS NOT NULL
      AND tok.clean_name <> ''
      AND LOWER(tok.clean_name) NOT IN ('uncategorized', 'general')
    ORDER BY p.store_id, p.id, LOWER(tok.clean_name), tok.clean_name
  LOOP
    -- 6.1 Resolve & validate legacy product_website_id within store scope first
    v_safe_website := NULL;
    IF v_rec.product_website_id IS NOT NULL THEN
      SELECT sw.id
      INTO v_safe_website
      FROM public.subscribed_websites sw
      JOIN public.stores s ON s.id = v_rec.store_id
      WHERE sw.id = v_rec.product_website_id
        AND (
          sw.store_id = v_rec.store_id
          OR (sw.store_id IS NULL AND sw.user_id = s.owner_id)
        )
      LIMIT 1;

      IF v_safe_website IS NULL THEN
        RAISE WARNING 'Backfill skipped product %: website_id % does not belong to store %.',
          v_rec.product_id, v_rec.product_website_id, v_rec.store_id;
        CONTINUE;
      END IF;
    END IF;

    -- 6.2 Look up a WEBSITE-COMPATIBLE existing category in the same store:
    --     * Products with NULL website_id may ONLY use store-level categories (pc.website_id IS NULL).
    --     * Products with website_id W may use store-level categories OR pc.website_id = W.
    --     Never reuse a category scoped to another website.
    SELECT pc.id
    INTO v_cat_id
    FROM public.product_categories pc
    WHERE pc.store_id = v_rec.store_id
      AND LOWER(pg_catalog.btrim(pc.name)) = LOWER(v_rec.category_name)
      AND (
        pc.website_id IS NULL
        OR (v_safe_website IS NOT NULL AND pc.website_id = v_safe_website)
      )
    ORDER BY
      CASE WHEN v_safe_website IS NOT NULL AND pc.website_id = v_safe_website THEN 0 ELSE 1 END,
      (pc.website_id IS NULL) DESC,
      pc.sort_order ASC,
      pc.created_at ASC
    LIMIT 1;

    -- 6.3 Create category if no compatible category exists yet
    IF v_cat_id IS NULL THEN
      -- If a website-specific category with this name already exists for another
      -- website in this store, scope the newly created category to v_safe_website
      -- (if non-NULL) so it does not cross-expose on sibling websites; otherwise
      -- create a store-level category (website_id = NULL).
      IF v_safe_website IS NOT NULL AND EXISTS (
        SELECT 1
        FROM public.product_categories pc
        WHERE pc.store_id = v_rec.store_id
          AND LOWER(pg_catalog.btrim(pc.name)) = LOWER(v_rec.category_name)
          AND pc.website_id IS NOT NULL
          AND pc.website_id <> v_safe_website
      ) THEN
        v_target_cat_site := v_safe_website;
      ELSE
        v_target_cat_site := NULL;
      END IF;

      v_base_slug := pg_catalog.regexp_replace(LOWER(v_rec.category_name), '[^a-z0-9]+', '-', 'g');
      v_base_slug := pg_catalog.regexp_replace(v_base_slug, '-+', '-', 'g');
      v_base_slug := pg_catalog.regexp_replace(v_base_slug, '^-+|-+$', '', 'g');
      v_base_slug := pg_catalog.left(v_base_slug, 80);
      v_base_slug := pg_catalog.regexp_replace(v_base_slug, '-+$', '', 'g');
      IF v_base_slug IS NULL OR v_base_slug = '' THEN
        v_base_slug := 'category';
      END IF;

      v_candidate_slug := v_base_slug;
      v_suffix := 2;
      WHILE EXISTS (
        SELECT 1
        FROM public.product_categories pc
        WHERE pc.store_id = v_rec.store_id
          AND pc.slug = v_candidate_slug
      ) LOOP
        v_suffix_str := '-' || v_suffix::text;
        v_candidate_slug := pg_catalog.regexp_replace(
          pg_catalog.left(v_base_slug, GREATEST(1, 80 - pg_catalog.char_length(v_suffix_str))),
          '-+$',
          '',
          'g'
        ) || v_suffix_str;
        v_suffix := v_suffix + 1;
      END LOOP;

      SELECT COALESCE(MAX(pc.sort_order) + 1, 0)
      INTO v_next_sort
      FROM public.product_categories pc
      WHERE pc.store_id = v_rec.store_id;

      INSERT INTO public.product_categories (
        store_id,
        website_id,
        name,
        slug,
        description,
        sort_order,
        is_active
      )
      VALUES (
        v_rec.store_id,
        v_target_cat_site,
        v_rec.category_name,
        v_candidate_slug,
        '',
        GREATEST(0, COALESCE(v_next_sort, 0)),
        TRUE
      )
      ON CONFLICT (store_id, slug) DO NOTHING
      RETURNING id INTO v_cat_id;

      IF v_cat_id IS NOT NULL THEN
        v_cats_created := v_cats_created + 1;
      END IF;

      IF v_cat_id IS NULL THEN
        SELECT pc.id
        INTO v_cat_id
        FROM public.product_categories pc
        WHERE pc.store_id = v_rec.store_id
          AND pc.slug = v_candidate_slug
          AND (
            pc.website_id IS NULL
            OR (v_safe_website IS NOT NULL AND pc.website_id = v_safe_website)
          )
        LIMIT 1;
      END IF;
    END IF;

    -- 6.4 Insert idempotent many-to-many junction link
    IF v_cat_id IS NOT NULL THEN
      INSERT INTO public.product_category_assignments (
        store_id,
        website_id,
        product_id,
        category_id
      )
      VALUES (
        v_rec.store_id,
        v_safe_website,
        v_rec.product_id,
        v_cat_id
      )
      ON CONFLICT (product_id, category_id) DO NOTHING;

      GET DIAGNOSTICS v_row_count = ROW_COUNT;
      v_assigns_created := v_assigns_created + v_row_count;
    END IF;
  END LOOP;

  INSERT INTO public.product_category_migration_state (
    backfill_key,
    applied_at,
    categories_created,
    assignments_created
  )
  VALUES (
    v_backfill_key,
    NOW(),
    v_cats_created,
    v_assigns_created
  )
  ON CONFLICT (backfill_key) DO NOTHING;
END $_backfill_$;


-- ------------------------------------------------------------------------------
-- 7. SCHEMA RELOAD & STRICT POSTFLIGHT SECURITY INVARIANT ASSERTIONS
-- ------------------------------------------------------------------------------
NOTIFY pgrst, 'reload schema';

DO $_postflight_$
DECLARE
  v_products_oid oid;
  v_cat_oid      oid;
  v_assign_oid   oid;
  v_state_oid    oid;
  v_pol_count    integer;
  v_fk           record;
  v_fk_ok        boolean;
  v_role         text;
  v_fn_sig       text;
BEGIN
  -- 7.1 Verify new tables exist with RLS enabled & FORCE RLS disabled
  SELECT c.oid INTO v_cat_oid
  FROM pg_catalog.pg_class c
  JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relname = 'product_categories' AND c.relkind = 'r'
    AND c.relrowsecurity IS TRUE AND c.relforcerowsecurity IS FALSE;

  IF v_cat_oid IS NULL THEN
    RAISE EXCEPTION 'Postflight failed: public.product_categories missing or RLS state invalid.';
  END IF;

  SELECT c.oid INTO v_assign_oid
  FROM pg_catalog.pg_class c
  JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relname = 'product_category_assignments' AND c.relkind = 'r'
    AND c.relrowsecurity IS TRUE AND c.relforcerowsecurity IS FALSE;

  IF v_assign_oid IS NULL THEN
    RAISE EXCEPTION 'Postflight failed: public.product_category_assignments missing or RLS state invalid.';
  END IF;

  SELECT c.oid INTO v_state_oid
  FROM pg_catalog.pg_class c
  JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relname = 'product_category_migration_state' AND c.relkind = 'r'
    AND c.relrowsecurity IS TRUE AND c.relforcerowsecurity IS FALSE;

  IF v_state_oid IS NULL THEN
    RAISE EXCEPTION 'Postflight failed: public.product_category_migration_state missing or RLS state invalid.';
  END IF;

  -- 7.2 Verify exact policy counts on new tables
  SELECT count(*) INTO v_pol_count
  FROM pg_catalog.pg_policies
  WHERE schemaname = 'public' AND tablename = 'product_categories';
  IF v_pol_count <> 6 THEN
    RAISE EXCEPTION 'Postflight failed: Expected 6 RLS policies on public.product_categories, found %.', v_pol_count;
  END IF;

  SELECT count(*) INTO v_pol_count
  FROM pg_catalog.pg_policies
  WHERE schemaname = 'public' AND tablename = 'product_category_assignments';
  IF v_pol_count <> 6 THEN
    RAISE EXCEPTION 'Postflight failed: Expected 6 RLS policies on public.product_category_assignments, found %.', v_pol_count;
  END IF;

  SELECT count(*) INTO v_pol_count
  FROM pg_catalog.pg_policies
  WHERE schemaname = 'public' AND tablename = 'product_category_migration_state';
  IF v_pol_count <> 1 THEN
    RAISE EXCEPTION 'Postflight failed: Expected 1 RLS policy on public.product_category_migration_state, found %.', v_pol_count;
  END IF;

  -- 7.2b Verify all required foreign keys exist with ON DELETE CASCADE (confdeltype = 'c')
  FOR v_fk IN
    SELECT * FROM (VALUES
      ('product_categories',           'store_id',    'stores',              'id'),
      ('product_categories',           'website_id',  'subscribed_websites', 'id'),
      ('product_category_assignments', 'store_id',    'stores',              'id'),
      ('product_category_assignments', 'website_id',  'subscribed_websites', 'id'),
      ('product_category_assignments', 'product_id',  'products',            'id'),
      ('product_category_assignments', 'category_id', 'product_categories',  'id')
    ) AS req(tbl_name, col_name, ref_tbl, ref_col)
  LOOP
    SELECT EXISTS (
      SELECT 1
      FROM pg_catalog.pg_constraint con
      JOIN pg_catalog.pg_class src ON src.oid = con.conrelid
      JOIN pg_catalog.pg_namespace srcn ON srcn.oid = src.relnamespace
      JOIN pg_catalog.pg_attribute srca ON srca.attrelid = src.oid AND srca.attnum = con.conkey[1]
      JOIN pg_catalog.pg_class ref ON ref.oid = con.confrelid
      JOIN pg_catalog.pg_namespace refn ON refn.oid = ref.relnamespace
      JOIN pg_catalog.pg_attribute refa ON refa.attrelid = ref.oid AND refa.attnum = con.confkey[1]
      WHERE con.contype = 'f'
        AND srcn.nspname = 'public'
        AND src.relname = v_fk.tbl_name
        AND pg_catalog.array_length(con.conkey, 1) = 1
        AND srca.attname = v_fk.col_name
        AND refn.nspname = 'public'
        AND ref.relname = v_fk.ref_tbl
        AND pg_catalog.array_length(con.confkey, 1) = 1
        AND refa.attname = v_fk.ref_col
        AND con.confdeltype = 'c'
    ) INTO v_fk_ok;

    IF NOT v_fk_ok THEN
      RAISE EXCEPTION 'Postflight failed: Missing required ON DELETE CASCADE foreign key %.% -> public.%(%).',
        v_fk.tbl_name, v_fk.col_name, v_fk.ref_tbl, v_fk.ref_col;
    END IF;
  END LOOP;

  -- 7.3 Verify least-privilege table grants (PUBLIC none, anon SELECT only, migration state service_role only)
  IF EXISTS (
    SELECT 1
    FROM pg_catalog.pg_class c
    CROSS JOIN LATERAL pg_catalog.aclexplode(COALESCE(c.relacl, pg_catalog.acldefault('r', c.relowner))) x
    WHERE c.oid IN (v_cat_oid, v_assign_oid, v_state_oid)
      AND x.grantee = 0
  ) THEN
    RAISE EXCEPTION 'Postflight failed: PUBLIC holds unexpected privileges on category tables.';
  END IF;

  IF pg_catalog.has_table_privilege('anon', 'public.product_categories', 'INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
     OR pg_catalog.has_table_privilege('anon', 'public.product_category_assignments', 'INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
     OR NOT pg_catalog.has_table_privilege('anon', 'public.product_categories', 'SELECT')
     OR NOT pg_catalog.has_table_privilege('anon', 'public.product_category_assignments', 'SELECT') THEN
    RAISE EXCEPTION 'Postflight failed: anon table grants invalid on category tables.';
  END IF;

  IF NOT pg_catalog.has_table_privilege('authenticated', 'public.product_categories', 'SELECT, INSERT, UPDATE, DELETE')
     OR NOT pg_catalog.has_table_privilege('authenticated', 'public.product_category_assignments', 'SELECT, INSERT, UPDATE, DELETE') THEN
    RAISE EXCEPTION 'Postflight failed: authenticated table grants incomplete on category tables.';
  END IF;

  IF pg_catalog.has_table_privilege('anon', 'public.product_category_migration_state', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
     OR pg_catalog.has_table_privilege('authenticated', 'public.product_category_migration_state', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER') THEN
    RAISE EXCEPTION 'Postflight failed: anon/authenticated must hold zero privileges on public.product_category_migration_state.';
  END IF;

  -- 7.4 Verify function EXECUTE ACLs (trigger functions locked down; public-read predicates granted explicitly)
  IF pg_catalog.has_function_privilege('anon', 'public.validate_product_category_scope()', 'EXECUTE')
     OR pg_catalog.has_function_privilege('authenticated', 'public.validate_product_category_scope()', 'EXECUTE')
     OR pg_catalog.has_function_privilege('anon', 'public.validate_product_category_assignment_scope()', 'EXECUTE')
     OR pg_catalog.has_function_privilege('authenticated', 'public.validate_product_category_assignment_scope()', 'EXECUTE') THEN
    RAISE EXCEPTION 'Postflight failed: anon/authenticated must not hold EXECUTE on trigger functions.';
  END IF;

  FOREACH v_fn_sig IN ARRAY ARRAY[
    'public.can_public_view_product_category(uuid,uuid,boolean)',
    'public.can_public_view_product_category_assignment(uuid,uuid,uuid,uuid)'
  ] LOOP
    FOREACH v_role IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
      IF NOT pg_catalog.has_function_privilege(v_role, v_fn_sig, 'EXECUTE') THEN
        RAISE EXCEPTION 'Postflight failed: Role % is missing EXECUTE privilege on %.', v_role, v_fn_sig;
      END IF;
    END LOOP;
  END LOOP;

  IF EXISTS (
    SELECT 1
    FROM pg_catalog.pg_proc p
    JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
    CROSS JOIN LATERAL pg_catalog.aclexplode(COALESCE(p.proacl, pg_catalog.acldefault('f', p.proowner))) x
    WHERE n.nspname = 'public'
      AND p.proname IN (
        'validate_product_category_scope',
        'validate_product_category_assignment_scope',
        'can_public_view_product_category',
        'can_public_view_product_category_assignment'
      )
      AND x.grantee = 0
  ) THEN
    RAISE EXCEPTION 'Postflight failed: PUBLIC holds EXECUTE on one or more new helper/trigger functions.';
  END IF;

  -- 7.5 Verify zero cross-store or cross-website assignment violations and backfill marker recorded
  IF EXISTS (
    SELECT 1
    FROM public.product_category_assignments a
    JOIN public.products p ON p.id = a.product_id
    JOIN public.product_categories pc ON pc.id = a.category_id
    WHERE a.store_id <> p.store_id
       OR a.store_id <> pc.store_id
       OR (pc.website_id IS NOT NULL AND p.website_id IS DISTINCT FROM pc.website_id)
       OR a.website_id IS DISTINCT FROM p.website_id
  ) THEN
    RAISE EXCEPTION 'Postflight failed: Cross-store or cross-website assignment integrity violation detected.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.product_category_migration_state
    WHERE backfill_key = 'initial_products_category_text_backfill_v1'
  ) THEN
    RAISE EXCEPTION 'Postflight failed: Initial backfill state marker row is missing.';
  END IF;

  -- 7.6 Prove existing public.products schema, triggers, RLS policies, and rows were NOT modified
  SELECT c.oid INTO v_products_oid
  FROM pg_catalog.pg_class c
  JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relname = 'products' AND c.relkind = 'r';

  IF (
    SELECT string_agg(attname || ':' || format_type(atttypid, atttypmod), ',' ORDER BY attnum)
    FROM pg_catalog.pg_attribute
    WHERE attrelid = v_products_oid AND attnum > 0 AND NOT attisdropped
  ) IS DISTINCT FROM pg_catalog.current_setting('goamaas.pre_products_cols', true) THEN
    RAISE EXCEPTION 'Postflight failed: public.products columns were unexpectedly modified.';
  END IF;

  IF COALESCE((
    SELECT string_agg(tgname, ',' ORDER BY tgname)
    FROM pg_catalog.pg_trigger
    WHERE tgrelid = v_products_oid AND NOT tgisinternal
  ), '') IS DISTINCT FROM pg_catalog.current_setting('goamaas.pre_products_triggers', true) THEN
    RAISE EXCEPTION 'Postflight failed: public.products triggers were unexpectedly modified.';
  END IF;

  IF COALESCE((
    SELECT string_agg(policyname, ',' ORDER BY policyname)
    FROM pg_catalog.pg_policies
    WHERE schemaname = 'public' AND tablename = 'products'
  ), '') IS DISTINCT FROM pg_catalog.current_setting('goamaas.pre_products_policies', true) THEN
    RAISE EXCEPTION 'Postflight failed: public.products RLS policies were unexpectedly modified.';
  END IF;

  IF (SELECT count(*)::text FROM public.products) IS DISTINCT FROM pg_catalog.current_setting('goamaas.pre_products_count', true) THEN
    RAISE EXCEPTION 'Postflight failed: public.products row count changed unexpectedly.';
  END IF;
END $_postflight_$;

COMMIT;
