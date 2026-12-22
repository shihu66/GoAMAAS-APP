-- ==============================================================================
-- PHASE 2 ROLLBACK SQL (STAGING-FIRST, PRODUCTION-SAFE)
-- File: proposed_migrations/20261217_multi_category_products_consolidated_rollback.sql
-- Target Forward Migration:
--   proposed_migrations/20261217_multi_category_products_consolidated.sql
--
-- ==============================================================================
-- CRITICAL ROLLBACK LIMITATIONS & DATA-LOSS WARNINGS — READ BEFORE EXECUTING
-- ==============================================================================
-- 1. IRREVERSIBLE DATA LOSS ON NEW OBJECTS:
--      Executing this rollback permanently drops:
--        - public.product_category_assignments (all multi-category links)
--        - public.product_categories (all created/edited categories, slugs,
--          descriptions, image_url values, sort_order, and is_active flags)
--        - public.product_category_migration_state (one-time backfill marker)
--      Any multi-category assignments or category metadata created/modified AFTER
--      applying the forward migration WILL BE PERMANENTLY LOST unless exported
--      to a backup table/snapshot beforehand.
--
-- 2. LEGACY COMPATIBILITY DATA PRESERVED:
--      Because the forward migration does NOT alter public.products, drop or
--      modify public.products.category (TEXT), or add products.category_id,
--      existing products and their legacy public.products.category strings remain
--      completely intact after rollback.
--
-- 3. EXISTING DATABASE OBJECTS UNTOUCHED:
--      This rollback NEVER modifies, drops, or alters:
--        - public.products (columns, rows, indexes, triggers, or RLS policies)
--        - public.stores, public.subscribed_websites
--        - public.can_access_store(uuid), public.can_manage_store(uuid),
--          public.is_admin(), public.protect_tenant_store_id(),
--          public.validate_product_website_scope(),
--          public.is_website_publicly_live(uuid),
--          public.is_website_subscription_active(uuid)
--
-- 4. NO CASCADE DROP & SYNCHRONIZED WITH PHASE 2.2 FIXES:
--      Uses non-cascading DROP TABLE statements in strict dependency order so
--      rollback fails closed if unexpected external objects depend on these tables.
--      Note: Phase 2.2 changed website_id FKs on the two new tables to
--      ON DELETE CASCADE; dropping the tables removes those FKs cleanly.
-- ==============================================================================

BEGIN;

-- ------------------------------------------------------------------------------
-- 1. PRE-ROLLBACK SNAPSHOT OF EXISTING public.products (MUST REMAIN UNCHANGED)
-- ------------------------------------------------------------------------------
DO $_rb_preflight_$
DECLARE
  v_products_oid oid;
BEGIN
  SELECT c.oid INTO v_products_oid
  FROM pg_catalog.pg_class c
  JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relname = 'products' AND c.relkind = 'r';

  IF v_products_oid IS NULL THEN
    RAISE EXCEPTION 'Rollback preflight failed: public.products is missing.';
  END IF;

  PERFORM pg_catalog.set_config(
    'goamaas.rb_pre_products_cols',
    COALESCE((
      SELECT string_agg(attname || ':' || format_type(atttypid, atttypmod), ',' ORDER BY attnum)
      FROM pg_catalog.pg_attribute
      WHERE attrelid = v_products_oid AND attnum > 0 AND NOT attisdropped
    ), ''),
    true
  );

  PERFORM pg_catalog.set_config(
    'goamaas.rb_pre_products_triggers',
    COALESCE((
      SELECT string_agg(tgname, ',' ORDER BY tgname)
      FROM pg_catalog.pg_trigger
      WHERE tgrelid = v_products_oid AND NOT tgisinternal
    ), ''),
    true
  );

  PERFORM pg_catalog.set_config(
    'goamaas.rb_pre_products_policies',
    COALESCE((
      SELECT string_agg(policyname, ',' ORDER BY policyname)
      FROM pg_catalog.pg_policies
      WHERE schemaname = 'public' AND tablename = 'products'
    ), ''),
    true
  );
END $_rb_preflight_$;

-- ------------------------------------------------------------------------------
-- 2. DROP TRIGGERS & POLICIES ON NEW TABLES (IF TABLES EXIST)
-- ------------------------------------------------------------------------------
DO $_rb_cleanup_$
DECLARE
  v_pol RECORD;
BEGIN
  IF pg_catalog.to_regclass('public.product_category_assignments') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS trg_validate_product_category_assignment_scope
      ON public.product_category_assignments;

    FOR v_pol IN
      SELECT policyname
      FROM pg_catalog.pg_policies
      WHERE schemaname = 'public'
        AND tablename = 'product_category_assignments'
    LOOP
      EXECUTE pg_catalog.format(
        'DROP POLICY IF EXISTS %I ON public.product_category_assignments',
        v_pol.policyname
      );
    END LOOP;
  END IF;

  IF pg_catalog.to_regclass('public.product_categories') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS trg_validate_product_category_scope
      ON public.product_categories;

    FOR v_pol IN
      SELECT policyname
      FROM pg_catalog.pg_policies
      WHERE schemaname = 'public'
        AND tablename = 'product_categories'
    LOOP
      EXECUTE pg_catalog.format(
        'DROP POLICY IF EXISTS %I ON public.product_categories',
        v_pol.policyname
      );
    END LOOP;
  END IF;
  IF pg_catalog.to_regclass('public.product_category_migration_state') IS NOT NULL THEN
    FOR v_pol IN
      SELECT policyname
      FROM pg_catalog.pg_policies
      WHERE schemaname = 'public'
        AND tablename = 'product_category_migration_state'
    LOOP
      EXECUTE pg_catalog.format(
        'DROP POLICY IF EXISTS %I ON public.product_category_migration_state',
        v_pol.policyname
      );
    END LOOP;
  END IF;
END $_rb_cleanup_$;

-- ------------------------------------------------------------------------------
-- 3. DROP NEW TABLES IN STRICT DEPENDENCY ORDER (NON-CASCADING)
-- ------------------------------------------------------------------------------
DROP TABLE IF EXISTS public.product_category_assignments;
DROP TABLE IF EXISTS public.product_categories;
DROP TABLE IF EXISTS public.product_category_migration_state;

-- ------------------------------------------------------------------------------
-- 4. DROP NEW TRIGGER & RLS HELPER FUNCTIONS ONLY
-- ------------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.can_public_view_product_category_assignment(UUID, UUID, UUID, UUID);
DROP FUNCTION IF EXISTS public.can_public_view_product_category(UUID, UUID, BOOLEAN);
DROP FUNCTION IF EXISTS public.validate_product_category_assignment_scope();
DROP FUNCTION IF EXISTS public.validate_product_category_scope();

NOTIFY pgrst, 'reload schema';

-- ------------------------------------------------------------------------------
-- 5. POST-ROLLBACK VERIFICATION ASSERTIONS
-- ------------------------------------------------------------------------------
DO $_rb_verify_$
DECLARE
  v_products_oid oid;
BEGIN
  IF pg_catalog.to_regclass('public.product_category_assignments') IS NOT NULL THEN
    RAISE EXCEPTION 'Rollback failed: public.product_category_assignments still exists.';
  END IF;

  IF pg_catalog.to_regclass('public.product_categories') IS NOT NULL THEN
    RAISE EXCEPTION 'Rollback failed: public.product_categories still exists.';
  END IF;

  IF pg_catalog.to_regclass('public.product_category_migration_state') IS NOT NULL THEN
    RAISE EXCEPTION 'Rollback failed: public.product_category_migration_state still exists.';
  END IF;

  IF pg_catalog.to_regprocedure('public.validate_product_category_scope()') IS NOT NULL
     OR pg_catalog.to_regprocedure('public.validate_product_category_assignment_scope()') IS NOT NULL
     OR pg_catalog.to_regprocedure('public.can_public_view_product_category(uuid,uuid,boolean)') IS NOT NULL
     OR pg_catalog.to_regprocedure('public.can_public_view_product_category_assignment(uuid,uuid,uuid,uuid)') IS NOT NULL THEN
    RAISE EXCEPTION 'Rollback failed: one or more multi-category helper/trigger functions still exist.';
  END IF;

  SELECT c.oid INTO v_products_oid
  FROM pg_catalog.pg_class c
  JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relname = 'products' AND c.relkind = 'r';

  IF v_products_oid IS NULL THEN
    RAISE EXCEPTION 'Rollback integrity failure: public.products is missing.';
  END IF;

  IF (
    SELECT string_agg(attname || ':' || format_type(atttypid, atttypmod), ',' ORDER BY attnum)
    FROM pg_catalog.pg_attribute
    WHERE attrelid = v_products_oid AND attnum > 0 AND NOT attisdropped
  ) IS DISTINCT FROM pg_catalog.current_setting('goamaas.rb_pre_products_cols', true)
     OR COALESCE((
       SELECT string_agg(tgname, ',' ORDER BY tgname)
       FROM pg_catalog.pg_trigger
       WHERE tgrelid = v_products_oid AND NOT tgisinternal
     ), '') IS DISTINCT FROM pg_catalog.current_setting('goamaas.rb_pre_products_triggers', true)
     OR COALESCE((
       SELECT string_agg(policyname, ',' ORDER BY policyname)
       FROM pg_catalog.pg_policies
       WHERE schemaname = 'public' AND tablename = 'products'
     ), '') IS DISTINCT FROM pg_catalog.current_setting('goamaas.rb_pre_products_policies', true) THEN
    RAISE EXCEPTION 'Rollback integrity failure: public.products schema, triggers, or policies changed.';
  END IF;
END $_rb_verify_$;

COMMIT;
