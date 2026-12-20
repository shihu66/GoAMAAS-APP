-- ==============================================================================
-- Forward-Only Migration: Finding 2 — owner_user_id IS NULL Cleanup Persistence
-- File: proposed_migrations/20261219_fix_ownerless_cleanup_job_persistence.sql
--
-- Target Environment: STAGING ONLY (umiheyukaddfaupsyooh).
-- NEVER run against production (rqmgnewipgqgmvzpbrfn) without separate approval.
--
-- Baseline:
--   - public.admin_permanently_delete_website(uuid, uuid, text, text)
--     from proposed_migrations/20261218_reconcile_admin_permanently_delete_website.sql
--     Baseline normalized prosrc SHA-256:
--       2ca3ddf18137e2948aafdd52d999f003c45c8ad31af6422894db6bc4858b0220
--     New normalized prosrc SHA-256:
--       622dc12707f4adc0c4e78f0ba7e80730b92719dd5dcba31b406757fdbca1a0d6
--   - public.admin_record_website_storage_cleanup_result(uuid, uuid, text, integer, jsonb, text, jsonb, jsonb, uuid)
--     from proposed_migrations/20261123_admin_permanent_website_deletion.sql
--     Baseline normalized prosrc SHA-256:
--       5f13165e5f54d497584c7eb14b0fe596cf7c0ecca8680380efc773cd6feacb04
--     New normalized prosrc SHA-256:
--       2823d7c8574176bf4ca40ce17617965694d87b620652342130cd74c423fc98d9
--
-- Scope (STRICT):
--   1. Preserves the existing IF v_site.user_id IS NOT NULL THEN branch in
--      admin_permanently_delete_website byte-for-byte.
--   2. Adds a separate ELSIF branch for ownerless websites with manual-review
--      or candidate storage paths that persists a durable job with:
--        owner_user_id = NULL, deleted_store_id = NULL,
--        preserved_store_id = v_locked_store_id, store_preserved = true,
--        cleanup_status = 'manual_review_required',
--        cleanup_scope_prefixes = [], cleanup_object_paths = [],
--        manual_review_paths preserved accurately (merged if any candidate exists).
--   3. Never creates deletable storage_deletion_reservations for ownerless sites.
--   4. Hardens admin_record_website_storage_cleanup_result so initial recording
--      (attempt_count = 0) and ownerless jobs (owner_user_id IS NULL) UNION
--      existing manual_review_paths with incoming p_manual_review_paths instead
--      of erasing them, never transition ownerless manual-review jobs to
--      completed/skipped, and never mark reservations deleted on ownerless jobs.
--   5. Does NOT change Finding 1 (reservation TTL/trigger) or Finding 3 behavior.
--   6. Relaxes public.website_deletion_storage_cleanups.owner_user_id to nullable
--      via DROP NOT NULL (safe/idempotent, metadata-only); does NOT modify any
--      other column, constraint, RLS policy, trigger, or legacy RPC.
-- ==============================================================================

-- Statement 1: Start transaction
BEGIN;

-- Statement 2: Strict preflight assertions (no RPC invocation, fails closed)
DO $preflight$
DECLARE
  c_expected_delete_sha CONSTANT TEXT := '2ca3ddf18137e2948aafdd52d999f003c45c8ad31af6422894db6bc4858b0220';
  c_expected_record_sha CONSTANT TEXT := '5f13165e5f54d497584c7eb14b0fe596cf7c0ecca8680380efc773cd6feacb04';
  v_delete_oid OID;
  v_record_oid OID;
  v_owner_col_type TEXT;
  v_norm_body TEXT;
  v_sha256 TEXT;
BEGIN
  v_delete_oid := pg_catalog.to_regprocedure('public.admin_permanently_delete_website(uuid, uuid, text, text)');
  IF v_delete_oid IS NULL THEN
    RAISE EXCEPTION 'Preflight failed: public.admin_permanently_delete_website(uuid, uuid, text, text) not found.';
  END IF;

  v_record_oid := pg_catalog.to_regprocedure('public.admin_record_website_storage_cleanup_result(uuid, uuid, text, integer, jsonb, text, jsonb, jsonb, uuid)');
  IF v_record_oid IS NULL THEN
    RAISE EXCEPTION 'Preflight failed: public.admin_record_website_storage_cleanup_result(9-arg) not found.';
  END IF;

  IF pg_catalog.to_regclass('public.website_deletion_storage_cleanups') IS NULL THEN
    RAISE EXCEPTION 'Preflight failed: public.website_deletion_storage_cleanups table not found.';
  END IF;

  SELECT pg_catalog.format_type(a.atttypid, a.atttypmod)
  INTO v_owner_col_type
  FROM pg_catalog.pg_attribute a
  JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
  JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND c.relname = 'website_deletion_storage_cleanups'
    AND a.attname = 'owner_user_id'
    AND NOT a.attisdropped;

  IF v_owner_col_type IS DISTINCT FROM 'uuid' THEN
    RAISE EXCEPTION 'Preflight failed: public.website_deletion_storage_cleanups.owner_user_id must exist with type uuid (got %).', COALESCE(v_owner_col_type, 'missing');
  END IF;

  SELECT pg_catalog.btrim(
    pg_catalog.replace(pg_catalog.replace(COALESCE(p.prosrc, ''), E'\r\n', E'\n'), E'\r', E'\n'),
    E' \t\r\n'
  )
  INTO v_norm_body
  FROM pg_catalog.pg_proc p
  WHERE p.oid = v_delete_oid;

  v_sha256 := pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(v_norm_body, 'UTF8')), 'hex');
  IF v_sha256 <> c_expected_delete_sha THEN
    RAISE EXCEPTION 'Preflight failed: baseline admin_permanently_delete_website SHA-256 mismatch (got %, expected %).', v_sha256, c_expected_delete_sha;
  END IF;

  SELECT pg_catalog.btrim(
    pg_catalog.replace(pg_catalog.replace(COALESCE(p.prosrc, ''), E'\r\n', E'\n'), E'\r', E'\n'),
    E' \t\r\n'
  )
  INTO v_norm_body
  FROM pg_catalog.pg_proc p
  WHERE p.oid = v_record_oid;

  v_sha256 := pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(v_norm_body, 'UTF8')), 'hex');
  IF v_sha256 IS DISTINCT FROM c_expected_record_sha THEN
    RAISE EXCEPTION 'Preflight failed: baseline admin_record_website_storage_cleanup_result(9-arg) SHA-256 mismatch (got %, expected %).', v_sha256, c_expected_record_sha;
  END IF;

  IF pg_catalog.to_regclass('public.payment_requests') IS NULL
     OR pg_catalog.to_regclass('public.storage_deletion_reservations') IS NULL THEN
    RAISE EXCEPTION 'Preflight failed: required tables payment_requests or storage_deletion_reservations missing.';
  END IF;
END $preflight$;

-- Safe schema change (before either replacement function relies on ownerless rows):
-- Idempotent metadata-only operation; staging currently has owner_user_id UUID NOT NULL.
ALTER TABLE public.website_deletion_storage_cleanups
  ALTER COLUMN owner_user_id DROP NOT NULL;

-- Statement 3: Replace public.admin_permanently_delete_website(uuid, uuid, text, text)
CREATE OR REPLACE FUNCTION public.admin_permanently_delete_website(
  p_website_id UUID,
  p_admin_id UUID,
  p_confirm_subdomain TEXT,
  p_reason TEXT DEFAULT 'Permanent administrative deletion'
)
RETURNS JSONB
LANGUAGE plpgsql
VOLATILE
SECURITY INVOKER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_active_role TEXT;
  v_is_service_or_owner BOOLEAN := false;
  v_site RECORD;
  v_locked_store RECORD;
  v_clean_confirm TEXT;
  v_clean_reason TEXT;
  v_site_subdomain TEXT;
  v_site_full_domain TEXT;
  v_locked_store_id UUID := NULL;
  v_is_shared_store BOOLEAN := false;
  v_store_preserved BOOLEAN := false;
  v_store_preserve_reasons TEXT[] := ARRAY[]::TEXT[];
  v_exclusive_store_id UUID := NULL;
  v_orphan_prod_count INTEGER := 0;
  v_orphan_store_count INTEGER := 0;
  v_has_ambiguous_orphans BOOLEAN := false;
  v_exclusive_product_ids UUID[] := ARRAY[]::UUID[];
  v_all_deleted_product_ids UUID[] := ARRAY[]::UUID[];
  v_preserved_shared_product_ids UUID[] := ARRAY[]::UUID[];
  v_deleted_product_image_urls JSONB := '[]'::jsonb;
  v_cleanup_object_paths JSONB := '[]'::jsonb;
  v_preserved_reference_paths JSONB := '[]'::jsonb;
  v_manual_review_paths JSONB := '[]'::jsonb;
  v_manual_review_required BOOLEAN := false;
  v_candidate_prod_paths TEXT[] := ARRAY[]::TEXT[];
  v_candidate_site_paths TEXT[] := ARRAY[]::TEXT[];
  v_all_candidate_paths TEXT[] := ARRAY[]::TEXT[];
  v_referenced_paths_lower TEXT[] := ARRAY[]::TEXT[];
  v_uncertain_raw TEXT;
  v_deleted_products INTEGER := 0;
  v_deleted_inventory INTEGER := 0;
  v_deleted_customers INTEGER := 0;
  v_deleted_orders INTEGER := 0;
  v_deleted_members INTEGER := 0;
  v_audit_id UUID;
  v_cleanup_job_id UUID;
  v_scope_prefixes JSONB := '[]'::jsonb;
  v_initial_cleanup_status TEXT := 'pending';
  v_prod RECORD;
  v_is_referenced_by_sibling BOOLEAN := false;
  v_has_website_footprint BOOLEAN := false;
  v_has_owner_onboarded_profile BOOLEAN := false;
  v_has_other_profile BOOLEAN := false;
  v_has_team_members BOOLEAN := false;
  v_has_non_website_products BOOLEAN := false;
  v_has_non_website_orders BOOLEAN := false;
  v_has_non_website_customers BOOLEAN := false;
  v_has_non_website_inventory BOOLEAN := false;
  v_has_non_website_trials BOOLEAN := false;
  v_has_non_website_payments BOOLEAN := false;
  v_rel_storage_path TEXT;
  v_rel_lower TEXT;
  v_site_prefix_lower TEXT;
  v_excl_store_prefix_lower TEXT;
  v_locked_store_prod_prefix_lower TEXT;
  v_owner_matches_store BOOLEAN := false;
BEGIN
  -- Defense-in-depth caller role verification (in addition to GRANT EXECUTE TO service_role only)
  v_active_role := COALESCE(NULLIF(pg_catalog.current_setting('role', true), ''), 'none');
  IF v_active_role IN ('authenticated', 'anon') THEN
    RAISE EXCEPTION 'Access denied: Permanent website deletion RPC cannot execute under client roles.';
  END IF;

  v_is_service_or_owner := (
    current_user = 'service_role'
    OR v_active_role = 'service_role'
    OR (
      auth.uid() IS NULL
      AND EXISTS (
        SELECT 1
        FROM pg_catalog.pg_roles r
        LEFT JOIN pg_catalog.pg_class c
          ON c.oid = 'public.subscribed_websites'::pg_catalog.regclass
         AND c.relowner = r.oid
        WHERE r.rolname = current_user
          AND (r.rolsuper = true OR c.oid IS NOT NULL)
      )
    )
  );

  IF NOT v_is_service_or_owner THEN
    RAISE EXCEPTION 'Access denied: Permanent website deletion RPC requires verified service_role execution.';
  END IF;

  IF p_website_id IS NULL THEN
    RAISE EXCEPTION 'Target website ID is required for permanent deletion';
  END IF;

  -- Strict DB-level verification of the primary platform administrator identity
  IF p_admin_id IS NULL
     OR NOT public.is_verified_platform_admin(p_admin_id)
     OR NOT EXISTS (
       SELECT 1
       FROM public.profiles pr
       WHERE pr.id = p_admin_id
         AND pr.role = 'admin'
         AND pg_catalog.lower(pg_catalog.btrim(COALESCE(pr.email, ''))) = 'official.amaas.dev@gmail.com'
     ) THEN
    RAISE EXCEPTION 'Only verified primary platform administrators can permanently delete websites';
  END IF;

  v_clean_confirm := pg_catalog.lower(pg_catalog.btrim(COALESCE(p_confirm_subdomain, '')));
  v_clean_reason := COALESCE(NULLIF(pg_catalog.btrim(COALESCE(p_reason, '')), ''), 'Permanent administrative deletion');

  -- Transactional lock & deadlock subtransaction guard
  BEGIN
    PERFORM pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended('website_cleanup:' || p_website_id::TEXT, 0)
    );

    SELECT *
    INTO v_site
    FROM public.subscribed_websites
    WHERE id = p_website_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RETURN jsonb_build_object(
        'success', false,
        'code', 'NOT_FOUND',
        'message', 'Subscribed website record not found.'
      );
    END IF;

    v_site_subdomain := pg_catalog.lower(pg_catalog.btrim(COALESCE(v_site.subdomain, '')));
    v_site_full_domain := pg_catalog.lower(
      pg_catalog.btrim(
        COALESCE(
          NULLIF(v_site.full_domain, ''),
          CASE WHEN v_site_subdomain <> '' THEN v_site_subdomain || '.amaas.xyz' ELSE '' END
        )
      )
    );

    IF v_site_subdomain = ''
       OR v_clean_confirm = ''
       OR (v_clean_confirm IS DISTINCT FROM v_site_subdomain AND v_clean_confirm IS DISTINCT FROM v_site_full_domain) THEN
      RETURN jsonb_build_object(
        'success', false,
        'code', 'SUBDOMAIN_CONFIRMATION_MISMATCH',
        'message', 'Subdomain confirmation does not match target website.'
      );
    END IF;

    IF v_site.store_id IS NOT NULL THEN
      -- Lock parent store BEFORE checking sibling websites or non-website usage
      -- so concurrent operations serialize cleanly.
      SELECT *
      INTO v_locked_store
      FROM public.stores
      WHERE id = v_site.store_id
      FOR UPDATE;

      IF FOUND THEN
        v_locked_store_id := v_locked_store.id;
      END IF;

      -- Inspect all products tied to this website inside the locked store FIRST
      -- (locking them consistently and distinguishing truly website-exclusive products
      -- from products showcased/referenced by surviving websites).
      IF v_locked_store_id IS NOT NULL THEN
        FOR v_prod IN
          SELECT p.id, p.image_url
          FROM public.products p
          WHERE p.store_id = v_locked_store_id
            AND p.website_id = p_website_id
          ORDER BY p.id
          FOR UPDATE
        LOOP
          SELECT EXISTS (
            SELECT 1
            FROM public.subscribed_websites sw2
            WHERE sw2.id <> p_website_id
              AND (
                sw2.store_id = v_locked_store_id
                OR (v_site.user_id IS NOT NULL AND sw2.user_id = v_site.user_id)
              )
              AND (
                EXISTS (
                  SELECT 1
                  FROM pg_catalog.jsonb_array_elements(
                    CASE
                      WHEN pg_catalog.jsonb_typeof(sw2.config->'servicesOrProducts') = 'array'
                      THEN sw2.config->'servicesOrProducts'
                      ELSE '[]'::jsonb
                    END
                  ) AS item
                  WHERE pg_catalog.lower(COALESCE(NULLIF(item->>'productId', ''), item->>'id', '')) = pg_catalog.lower(v_prod.id::TEXT)
                )
                OR EXISTS (
                  SELECT 1
                  FROM pg_catalog.jsonb_array_elements(
                    CASE
                      WHEN pg_catalog.jsonb_typeof(sw2.config->'items') = 'array'
                      THEN sw2.config->'items'
                      ELSE '[]'::jsonb
                    END
                  ) AS item2
                  WHERE pg_catalog.lower(COALESCE(NULLIF(item2->>'productId', ''), item2->>'id', '')) = pg_catalog.lower(v_prod.id::TEXT)
                )
                OR EXISTS (
                  SELECT 1
                  FROM pg_catalog.jsonb_array_elements(
                    CASE
                      WHEN pg_catalog.jsonb_typeof(sw2.config->'draft'->'servicesOrProducts') = 'array'
                      THEN sw2.config->'draft'->'servicesOrProducts'
                      ELSE '[]'::jsonb
                    END
                  ) AS ditem
                  WHERE pg_catalog.lower(COALESCE(NULLIF(ditem->>'productId', ''), ditem->>'id', '')) = pg_catalog.lower(v_prod.id::TEXT)
                )
                OR (
                  pg_catalog.jsonb_typeof(sw2.config->'productCatalogMeta') = 'object'
                  AND (sw2.config->'productCatalogMeta' ? v_prod.id::TEXT)
                  AND pg_catalog.lower(COALESCE(sw2.config->'productCatalogMeta'->(v_prod.id::TEXT)->>'isVisible', 'true')) <> 'false'
                )
                OR (
                  pg_catalog.jsonb_typeof(sw2.config->'draft'->'productCatalogMeta') = 'object'
                  AND (sw2.config->'draft'->'productCatalogMeta' ? v_prod.id::TEXT)
                  AND pg_catalog.lower(COALESCE(sw2.config->'draft'->'productCatalogMeta'->(v_prod.id::TEXT)->>'isVisible', 'true')) <> 'false'
                )
              )
          ) INTO v_is_referenced_by_sibling;

          IF COALESCE(v_is_referenced_by_sibling, false) THEN
            v_preserved_shared_product_ids := pg_catalog.array_append(v_preserved_shared_product_ids, v_prod.id);
          ELSE
            v_exclusive_product_ids := pg_catalog.array_append(v_exclusive_product_ids, v_prod.id);
          END IF;
        END LOOP;

        -- ------------------------------------------------------------------
        -- ISSUE 2: Comprehensive Store Exclusivity Verification across ALL
        -- schema references to stores(id):
        --   subscribed_websites, profiles, store_members, products, orders,
        --   customers, inventory_movements, service_trials, payment_requests.
        -- Only delete the store when ownership AND exclusive website
        -- association are conclusively established.
        -- ------------------------------------------------------------------
        IF v_site.user_id IS NULL OR v_locked_store.owner_id IS DISTINCT FROM v_site.user_id THEN
          v_store_preserve_reasons := pg_catalog.array_append(v_store_preserve_reasons, 'ownership_mismatch');
        END IF;

        SELECT EXISTS (
          SELECT 1
          FROM public.subscribed_websites sw
          WHERE sw.store_id = v_locked_store_id
            AND sw.id <> p_website_id
        ) INTO v_is_shared_store;

        IF v_is_shared_store THEN
          v_store_preserve_reasons := pg_catalog.array_append(v_store_preserve_reasons, 'sibling_websites');
        END IF;

        SELECT EXISTS (
          SELECT 1
          FROM public.profiles pr
          WHERE pr.store_id = v_locked_store_id
            AND (v_site.user_id IS NULL OR pr.id IS DISTINCT FROM v_site.user_id)
        ) INTO v_has_other_profile;

        IF v_has_other_profile THEN
          v_store_preserve_reasons := pg_catalog.array_append(v_store_preserve_reasons, 'other_user_profile_store_link');
        END IF;

        SELECT EXISTS (
          SELECT 1
          FROM public.profiles pr
          WHERE pr.id = v_site.user_id
            AND pr.store_id = v_locked_store_id
            AND COALESCE(pr.onboarding_completed, false) = true
        ) INTO v_has_owner_onboarded_profile;

        IF v_has_owner_onboarded_profile THEN
          v_store_preserve_reasons := pg_catalog.array_append(v_store_preserve_reasons, 'merchant_dashboard_onboarded_store');
        END IF;

        SELECT EXISTS (
          SELECT 1
          FROM public.store_members sm
          WHERE sm.store_id = v_locked_store_id
            AND (
              v_site.user_id IS NULL
              OR sm.user_id IS DISTINCT FROM v_site.user_id
              OR sm.role IS DISTINCT FROM 'owner'
              OR sm.status IS DISTINCT FROM 'active'
            )
        ) INTO v_has_team_members;

        IF v_has_team_members THEN
          v_store_preserve_reasons := pg_catalog.array_append(v_store_preserve_reasons, 'team_store_members');
        END IF;

        SELECT (
          COALESCE(pg_catalog.array_length(v_preserved_shared_product_ids, 1), 0) > 0
          OR EXISTS (
            SELECT 1
            FROM public.products p
            WHERE p.store_id = v_locked_store_id
              AND (p.website_id IS NULL OR p.website_id IS DISTINCT FROM p_website_id)
          )
        ) INTO v_has_non_website_products;

        IF v_has_non_website_products THEN
          v_store_preserve_reasons := pg_catalog.array_append(v_store_preserve_reasons, 'non_website_or_shared_products');
        END IF;

        SELECT EXISTS (
          SELECT 1
          FROM public.orders o
          WHERE o.store_id = v_locked_store_id
            AND NOT (
              pg_catalog.lower(pg_catalog.btrim(COALESCE(o.items->0->'orderMeta'->>'websiteId', ''))) = pg_catalog.lower(p_website_id::TEXT)
              OR (
                NULLIF(pg_catalog.btrim(COALESCE(o.items->0->'orderMeta'->>'websiteId', '')), '') IS NULL
                AND (
                  pg_catalog.lower(pg_catalog.btrim(COALESCE(o.items->0->'orderMeta'->>'websiteSubdomain', o.items->0->'orderMeta'->>'subdomain', ''))) = v_site_subdomain
                  OR (
                    v_site_subdomain <> ''
                    AND pg_catalog.lower(pg_catalog.btrim(COALESCE(o.source, ''))) IN (
                      'website (' || v_site_subdomain || '.amaas.xyz)',
                      'website (' || v_site_full_domain || ')'
                    )
                  )
                )
              )
            )
        ) INTO v_has_non_website_orders;

        IF v_has_non_website_orders THEN
          v_store_preserve_reasons := pg_catalog.array_append(v_store_preserve_reasons, 'non_website_orders');
        END IF;

        SELECT EXISTS (
          SELECT 1
          FROM public.customers c
          WHERE c.store_id = v_locked_store_id
            AND NOT EXISTS (
              SELECT 1
              FROM public.orders o
              WHERE o.store_id = v_locked_store_id
                AND (
                  pg_catalog.lower(pg_catalog.btrim(COALESCE(o.items->0->'orderMeta'->>'websiteId', ''))) = pg_catalog.lower(p_website_id::TEXT)
                  OR (
                    NULLIF(pg_catalog.btrim(COALESCE(o.items->0->'orderMeta'->>'websiteId', '')), '') IS NULL
                    AND (
                      pg_catalog.lower(pg_catalog.btrim(COALESCE(o.items->0->'orderMeta'->>'websiteSubdomain', o.items->0->'orderMeta'->>'subdomain', ''))) = v_site_subdomain
                      OR (
                        v_site_subdomain <> ''
                        AND pg_catalog.lower(pg_catalog.btrim(COALESCE(o.source, ''))) IN (
                          'website (' || v_site_subdomain || '.amaas.xyz)',
                          'website (' || v_site_full_domain || ')'
                        )
                      )
                    )
                  )
                )
                AND (
                  (NULLIF(pg_catalog.btrim(COALESCE(c.phone, '')), '') IS NOT NULL
                   AND pg_catalog.btrim(COALESCE(o.customer_phone, '')) = pg_catalog.btrim(COALESCE(c.phone, '')))
                  OR (NULLIF(pg_catalog.lower(pg_catalog.btrim(COALESCE(c.email, ''))), '') IS NOT NULL
                      AND pg_catalog.lower(pg_catalog.btrim(COALESCE(o.customer_email, ''))) = pg_catalog.lower(pg_catalog.btrim(COALESCE(c.email, ''))))
                )
            )
        ) INTO v_has_non_website_customers;

        IF v_has_non_website_customers THEN
          v_store_preserve_reasons := pg_catalog.array_append(v_store_preserve_reasons, 'non_website_customers');
        END IF;

        SELECT EXISTS (
          SELECT 1
          FROM public.inventory_movements im
          WHERE im.store_id = v_locked_store_id
            AND NOT (im.product_id = ANY(COALESCE(v_exclusive_product_ids, ARRAY[]::UUID[])))
        ) INTO v_has_non_website_inventory;

        IF v_has_non_website_inventory THEN
          v_store_preserve_reasons := pg_catalog.array_append(v_store_preserve_reasons, 'non_website_inventory_movements');
        END IF;

        SELECT EXISTS (
          SELECT 1
          FROM public.service_trials st
          WHERE st.store_id = v_locked_store_id
            AND st.service_category IN ('dashboard', 'ai_automation', 'landing_pages')
        ) INTO v_has_non_website_trials;

        IF v_has_non_website_trials THEN
          v_store_preserve_reasons := pg_catalog.array_append(v_store_preserve_reasons, 'non_website_service_workflows');
        END IF;

        SELECT EXISTS (
          SELECT 1
          FROM public.payment_requests pr
          WHERE pr.store_id = v_locked_store_id
            AND (
              pr.service_type NOT IN ('website_subscription', 'website_package')
              OR pg_catalog.lower(pg_catalog.btrim(COALESCE(pr.service_id, ''))) IS DISTINCT FROM pg_catalog.lower(p_website_id::TEXT)
            )
        ) INTO v_has_non_website_payments;

        IF v_has_non_website_payments THEN
          v_store_preserve_reasons := pg_catalog.array_append(v_store_preserve_reasons, 'non_website_or_other_payment_requests');
        END IF;

        -- If the store pre-existed long before this website, carries no exclusive website
        -- records yet, and is actively linked in the owner's profile, preserve it as their
        -- merchant dashboard store rather than deleting it on site removal.
        v_has_website_footprint := (
          COALESCE(pg_catalog.array_length(v_exclusive_product_ids, 1), 0) > 0
          OR EXISTS (
            SELECT 1
            FROM public.orders o
            WHERE o.store_id = v_locked_store_id
          )
          OR EXISTS (
            SELECT 1
            FROM public.payment_requests pr
            WHERE pr.store_id = v_locked_store_id
              AND pr.service_type IN ('website_subscription', 'website_package')
              AND pg_catalog.lower(pg_catalog.btrim(COALESCE(pr.service_id, ''))) = pg_catalog.lower(p_website_id::TEXT)
          )
        );

        IF NOT v_has_website_footprint
           AND v_locked_store.created_at IS NOT NULL
           AND v_site.created_at IS NOT NULL
           AND v_locked_store.created_at < (v_site.created_at - INTERVAL '5 minutes')
           AND EXISTS (
             SELECT 1
             FROM public.profiles pr
             WHERE pr.id = v_site.user_id
               AND pr.store_id = v_locked_store_id
           ) THEN
          v_store_preserve_reasons := pg_catalog.array_append(v_store_preserve_reasons, 'preexisting_profile_store_without_website_records');
        END IF;

        IF COALESCE(pg_catalog.array_length(v_store_preserve_reasons, 1), 0) = 0 THEN
          v_exclusive_store_id := v_locked_store_id;
          v_store_preserved := false;

          SELECT COUNT(*) INTO v_deleted_products FROM public.products WHERE store_id = v_exclusive_store_id;
          SELECT COUNT(*) INTO v_deleted_inventory FROM public.inventory_movements WHERE store_id = v_exclusive_store_id;
          SELECT COUNT(*) INTO v_deleted_customers FROM public.customers WHERE store_id = v_exclusive_store_id;
          SELECT COUNT(*) INTO v_deleted_orders FROM public.orders WHERE store_id = v_exclusive_store_id;
          SELECT COUNT(*) INTO v_deleted_members FROM public.store_members WHERE store_id = v_exclusive_store_id;
        ELSE
          v_exclusive_store_id := NULL;
          v_store_preserved := true;
        END IF;
      END IF;
    ELSE
      -- Handle subscribed_websites.store_id IS NULL safely:
      -- Never leave orphan products linked via website_id, and never guess a store by owner_id.
      SELECT COUNT(*), COUNT(DISTINCT p.store_id)
      INTO v_orphan_prod_count, v_orphan_store_count
      FROM public.products p
      WHERE p.website_id = p_website_id;

      IF v_orphan_prod_count > 0 THEN
        SELECT EXISTS (
          SELECT 1
          FROM public.products p
          LEFT JOIN public.stores s ON s.id = p.store_id
          WHERE p.website_id = p_website_id
            AND (
              v_site.user_id IS NULL
              OR s.id IS NULL
              OR s.owner_id IS DISTINCT FROM v_site.user_id
              OR EXISTS (
                SELECT 1
                FROM public.subscribed_websites sw2
                WHERE sw2.store_id = p.store_id
                  AND sw2.id <> p_website_id
              )
            )
        ) INTO v_has_ambiguous_orphans;

        IF v_has_ambiguous_orphans OR v_orphan_store_count > 1 THEN
          RETURN jsonb_build_object(
            'success', false,
            'code', 'AMBIGUOUS_NULL_STORE_PRODUCTS',
            'message', 'Permanent deletion aborted safely: website store_id is NULL and linked product store ownership is shared or ambiguous. No records were deleted.'
          );
        END IF;

        FOR v_prod IN
          SELECT p.id, p.image_url
          FROM public.products p
          WHERE p.website_id = p_website_id
          ORDER BY p.id
          FOR UPDATE
        LOOP
          SELECT EXISTS (
            SELECT 1
            FROM public.subscribed_websites sw2
            WHERE sw2.id <> p_website_id
              AND (
                sw2.store_id = (SELECT p2.store_id FROM public.products p2 WHERE p2.id = v_prod.id)
                OR (v_site.user_id IS NOT NULL AND sw2.user_id = v_site.user_id)
              )
              AND (
                EXISTS (
                  SELECT 1
                  FROM pg_catalog.jsonb_array_elements(
                    CASE
                      WHEN pg_catalog.jsonb_typeof(sw2.config->'servicesOrProducts') = 'array'
                      THEN sw2.config->'servicesOrProducts'
                      ELSE '[]'::jsonb
                    END
                  ) AS item
                  WHERE pg_catalog.lower(COALESCE(NULLIF(item->>'productId', ''), item->>'id', '')) = pg_catalog.lower(v_prod.id::TEXT)
                )
                OR EXISTS (
                  SELECT 1
                  FROM pg_catalog.jsonb_array_elements(
                    CASE
                      WHEN pg_catalog.jsonb_typeof(sw2.config->'items') = 'array'
                      THEN sw2.config->'items'
                      ELSE '[]'::jsonb
                    END
                  ) AS item2
                  WHERE pg_catalog.lower(COALESCE(NULLIF(item2->>'productId', ''), item2->>'id', '')) = pg_catalog.lower(v_prod.id::TEXT)
                )
                OR EXISTS (
                  SELECT 1
                  FROM pg_catalog.jsonb_array_elements(
                    CASE
                      WHEN pg_catalog.jsonb_typeof(sw2.config->'draft'->'servicesOrProducts') = 'array'
                      THEN sw2.config->'draft'->'servicesOrProducts'
                      ELSE '[]'::jsonb
                    END
                  ) AS ditem
                  WHERE pg_catalog.lower(COALESCE(NULLIF(ditem->>'productId', ''), ditem->>'id', '')) = pg_catalog.lower(v_prod.id::TEXT)
                )
                OR (
                  pg_catalog.jsonb_typeof(sw2.config->'productCatalogMeta') = 'object'
                  AND (sw2.config->'productCatalogMeta' ? v_prod.id::TEXT)
                  AND pg_catalog.lower(COALESCE(sw2.config->'productCatalogMeta'->(v_prod.id::TEXT)->>'isVisible', 'true')) <> 'false'
                )
                OR (
                  pg_catalog.jsonb_typeof(sw2.config->'draft'->'productCatalogMeta') = 'object'
                  AND (sw2.config->'draft'->'productCatalogMeta' ? v_prod.id::TEXT)
                  AND pg_catalog.lower(COALESCE(sw2.config->'draft'->'productCatalogMeta'->(v_prod.id::TEXT)->>'isVisible', 'true')) <> 'false'
                )
              )
          ) INTO v_is_referenced_by_sibling;

          IF COALESCE(v_is_referenced_by_sibling, false) THEN
            v_preserved_shared_product_ids := pg_catalog.array_append(v_preserved_shared_product_ids, v_prod.id);
          ELSE
            v_exclusive_product_ids := pg_catalog.array_append(v_exclusive_product_ids, v_prod.id);
          END IF;
        END LOOP;
      END IF;
    END IF;

    -- Collect ALL candidate Storage asset references from:
    --   (a) deleted products (either exclusive store cascade OR v_exclusive_product_ids)
    --   (b) target website's live config + draft (logos, heroes, banners, sections, section items, catalogMeta)
    -- Then cross-check EVERY candidate path globally across ALL surviving rows of:
    --   products, subscribed_websites (config/draft), orders (items/branding snapshots),
    --   stores (logo_url), profiles (avatar_url), and support_tickets (messages).
    -- Only paths with proven exclusive ownership AND zero surviving references may be scheduled
    -- for cleanup; referenced paths are preserved, and unverified/uncertain paths go to manual review.
    IF v_exclusive_store_id IS NOT NULL THEN
      SELECT COALESCE(pg_catalog.array_agg(p.id), ARRAY[]::UUID[])
      INTO v_all_deleted_product_ids
      FROM public.products p
      WHERE p.store_id = v_exclusive_store_id;
    ELSE
      v_all_deleted_product_ids := COALESCE(v_exclusive_product_ids, ARRAY[]::UUID[]);
    END IF;

    v_site_prefix_lower := CASE
      WHEN v_site.user_id IS NOT NULL THEN pg_catalog.lower(v_site.user_id::TEXT || '/' || p_website_id::TEXT || '/')
      ELSE NULL
    END;
    v_excl_store_prefix_lower := CASE
      WHEN v_site.user_id IS NOT NULL
           AND v_exclusive_store_id IS NOT NULL
           AND NOT v_is_shared_store
           AND NOT v_store_preserved
           AND v_locked_store.owner_id IS NOT DISTINCT FROM v_site.user_id
      THEN pg_catalog.lower(v_site.user_id::TEXT || '/' || v_exclusive_store_id::TEXT || '/')
      ELSE NULL
    END;
    v_owner_matches_store := (
      v_site.user_id IS NOT NULL
      AND v_locked_store_id IS NOT NULL
      AND v_locked_store.owner_id IS NOT DISTINCT FROM v_site.user_id
    );
    v_locked_store_prod_prefix_lower := CASE
      WHEN v_owner_matches_store THEN
        pg_catalog.lower(v_site.user_id::TEXT || '/' || v_locked_store_id::TEXT || '/products/')
      ELSE NULL
    END;

    IF COALESCE(pg_catalog.array_length(v_all_deleted_product_ids, 1), 0) > 0 THEN
      FOR v_prod IN
        SELECT DISTINCT p.store_id, p.image_url
        FROM public.products p
        WHERE p.id = ANY(v_all_deleted_product_ids)
          AND NULLIF(pg_catalog.btrim(COALESCE(p.image_url, '')), '') IS NOT NULL
      LOOP
        v_rel_storage_path := public.extract_website_asset_path(v_prod.image_url);
        IF v_rel_storage_path IS NOT NULL THEN
          IF NOT (v_rel_storage_path = ANY(v_candidate_prod_paths)) THEN
            v_candidate_prod_paths := pg_catalog.array_append(v_candidate_prod_paths, v_rel_storage_path);
          END IF;
        ELSIF public.is_supabase_storage_url_or_path(v_prod.image_url) THEN
          -- Non-website-assets or malformed Supabase Storage object URL -> preserve & mark for manual review
          IF NOT (v_manual_review_paths @> pg_catalog.jsonb_build_array(pg_catalog.btrim(v_prod.image_url))) THEN
            v_manual_review_paths := v_manual_review_paths || pg_catalog.jsonb_build_array(pg_catalog.btrim(v_prod.image_url));
          END IF;
        END IF;
      END LOOP;
    END IF;

    v_candidate_site_paths := public.jsonb_collect_website_asset_paths(v_site.config);
    FOR v_uncertain_raw IN
      SELECT u FROM pg_catalog.unnest(public.jsonb_collect_uncertain_storage_refs(v_site.config)) AS u
    LOOP
      IF NOT (v_manual_review_paths @> pg_catalog.jsonb_build_array(v_uncertain_raw)) THEN
        v_manual_review_paths := v_manual_review_paths || pg_catalog.jsonb_build_array(v_uncertain_raw);
      END IF;
    END LOOP;

    SELECT COALESCE(pg_catalog.array_agg(p_cand ORDER BY pg_catalog.lower(p_cand), p_cand), ARRAY[]::TEXT[])
    INTO v_all_candidate_paths
    FROM (
      SELECT DISTINCT p_cand
      FROM pg_catalog.unnest(
        pg_catalog.array_cat(COALESCE(v_candidate_prod_paths, ARRAY[]::TEXT[]), COALESCE(v_candidate_site_paths, ARRAY[]::TEXT[]))
      ) AS p_cand
      WHERE NULLIF(pg_catalog.btrim(COALESCE(p_cand, '')), '') IS NOT NULL
    ) uniq_cands;

    IF COALESCE(pg_catalog.array_length(v_all_candidate_paths, 1), 0) > 0 THEN
      -- Acquire deterministic, ordered transaction-scoped advisory locks per candidate
      -- storage path (matching guard_reserved_storage_paths and admin_verify_storage_paths_for_deletion)
      -- before global surviving-reference validation.
      FOR v_rel_lower IN
        SELECT DISTINCT pg_catalog.lower(p) AS pl
        FROM pg_catalog.unnest(v_all_candidate_paths) AS p
        ORDER BY pl
      LOOP
        PERFORM pg_catalog.pg_advisory_xact_lock(
          pg_catalog.hashtextextended('storage_path:' || v_rel_lower, 0)
        );
      END LOOP;

      SELECT COALESCE(pg_catalog.array_agg(DISTINCT pg_catalog.lower(rp)), ARRAY[]::TEXT[])
      INTO v_referenced_paths_lower
      FROM pg_catalog.unnest(
        public.find_surviving_website_asset_references(
          v_all_candidate_paths,
          p_website_id,
          v_all_deleted_product_ids,
          v_exclusive_store_id
        )
      ) AS rp;

      FOREACH v_rel_storage_path IN ARRAY v_all_candidate_paths LOOP
        v_rel_lower := pg_catalog.lower(v_rel_storage_path);
        IF v_rel_lower = ANY(COALESCE(v_referenced_paths_lower, ARRAY[]::TEXT[])) THEN
          v_preserved_reference_paths := v_preserved_reference_paths || pg_catalog.jsonb_build_array(v_rel_storage_path);
        ELSIF (
          (v_site_prefix_lower IS NOT NULL AND v_rel_lower LIKE (v_site_prefix_lower || '%'))
          OR (v_excl_store_prefix_lower IS NOT NULL AND v_rel_lower LIKE (v_excl_store_prefix_lower || '%'))
          OR (
            v_site.user_id IS NOT NULL
            AND v_rel_lower LIKE (pg_catalog.lower(v_site.user_id::TEXT || '/general/') || '%')
          )
          OR (
            v_locked_store_prod_prefix_lower IS NOT NULL
            AND v_rel_storage_path = ANY(v_candidate_prod_paths)
            AND v_rel_lower LIKE (v_locked_store_prod_prefix_lower || '%')
          )
        ) THEN
          v_cleanup_object_paths := v_cleanup_object_paths || pg_catalog.jsonb_build_array(v_rel_storage_path);
          -- Record safe unreferenced product image URLs (legacy API field)
          SELECT COALESCE(
            v_deleted_product_image_urls || COALESCE(
              (
                SELECT pg_catalog.jsonb_agg(DISTINCT p.image_url)
                FROM public.products p
                WHERE p.id = ANY(v_all_deleted_product_ids)
                  AND pg_catalog.lower(COALESCE(public.extract_website_asset_path(p.image_url), '')) = v_rel_lower
              ),
              '[]'::jsonb
            ),
            v_deleted_product_image_urls
          ) INTO v_deleted_product_image_urls;
        ELSE
          -- Exclusive ownership cannot be conclusively established (e.g., other merchant/site/store
          -- scope, non-general shared path, or ownership mismatch) -> preserve for manual review!
          IF NOT (v_manual_review_paths @> pg_catalog.jsonb_build_array(v_rel_storage_path)) THEN
            v_manual_review_paths := v_manual_review_paths || pg_catalog.jsonb_build_array(v_rel_storage_path);
          END IF;
        END IF;
      END LOOP;
    END IF;

    v_manual_review_required := (pg_catalog.jsonb_array_length(v_manual_review_paths) > 0);
    v_initial_cleanup_status := CASE
      WHEN v_manual_review_required AND pg_catalog.jsonb_array_length(v_cleanup_object_paths) = 0
      THEN 'manual_review_required'
      ELSE 'pending'
    END;

    -- ISSUE 1: When the store is preserved (shared store or preserved single-site store) OR store_id IS NULL:
    -- 1. Convert any p_website_id products actively referenced by surviving sibling websites into clean shared products (website_id = NULL).
    -- 2. Explicitly DELETE products exclusively associated with p_website_id (cascading their inventory_movements),
    --    preventing ON DELETE SET NULL from turning exclusive products into orphaned website_id = NULL rows.
    IF v_exclusive_store_id IS NULL THEN
      IF COALESCE(pg_catalog.array_length(v_preserved_shared_product_ids, 1), 0) > 0 THEN
        UPDATE public.products
        SET website_id = NULL
        WHERE id = ANY(v_preserved_shared_product_ids);
      END IF;

      IF COALESCE(pg_catalog.array_length(v_exclusive_product_ids, 1), 0) > 0 THEN
        SELECT COUNT(*)
        INTO v_deleted_inventory
        FROM public.inventory_movements im
        WHERE im.product_id = ANY(v_exclusive_product_ids);

        DELETE FROM public.products
        WHERE id = ANY(v_exclusive_product_ids);

        GET DIAGNOSTICS v_deleted_products = ROW_COUNT;
      END IF;
    END IF;

    -- Delete the website subscription row
    DELETE FROM public.subscribed_websites WHERE id = p_website_id;

    -- If store is conclusively exclusively owned and used only by this website,
    -- reassign affected profiles.store_id and delete the exclusive store
    -- (cascading products, inventory, customers, orders, store_members;
    -- setting payment_requests.store_id = NULL & service_trials.store_id = NULL to preserve history).
    IF v_exclusive_store_id IS NOT NULL THEN
      UPDATE public.profiles pr
      SET
        store_id = (
          SELECT s2.id
          FROM public.stores s2
          WHERE s2.owner_id = pr.id
            AND s2.id <> v_exclusive_store_id
          ORDER BY s2.created_at DESC, s2.id DESC
          LIMIT 1
        ),
        updated_at = NOW()
      WHERE pr.store_id = v_exclusive_store_id;

      DELETE FROM public.stores WHERE id = v_exclusive_store_id;
    END IF;

    -- Retain immutable permanent deletion audit log
    INSERT INTO public.website_lifecycle_audit_logs (
      website_id,
      admin_id,
      action,
      reason,
      verified_payment_request_id,
      previous_status,
      new_status,
      previous_deployment_status,
      new_deployment_status,
      payment_status_snapshot,
      previous_period_end,
      new_period_end
    ) VALUES (
      p_website_id,
      p_admin_id,
      'delete',
      v_clean_reason,
      NULL,
      v_site.status,
      'deleted',
      v_site.deployment_status,
      'deleted',
      v_site.payment_status,
      v_site.current_period_end,
      NULL
    )
    RETURNING id INTO v_audit_id;

    -- Persist durable storage cleanup scope so post-commit Storage cleanup can be
    -- retried safely even if the browser/API fails or times out after DB commit.
    IF v_site.user_id IS NOT NULL THEN
      v_scope_prefixes := jsonb_build_array(v_site.user_id::TEXT || '/' || p_website_id::TEXT);
      IF v_exclusive_store_id IS NOT NULL AND NOT v_is_shared_store AND NOT v_store_preserved THEN
        v_scope_prefixes := v_scope_prefixes || jsonb_build_array(v_site.user_id::TEXT || '/' || v_exclusive_store_id::TEXT);
      END IF;

      INSERT INTO public.website_deletion_storage_cleanups (
        website_id,
        audit_log_id,
        admin_id,
        owner_user_id,
        deleted_store_id,
        preserved_store_id,
        is_shared_store,
        store_preserved,
        store_preservation_reasons,
        subdomain,
        business_name,
        cleanup_scope_prefixes,
        cleanup_object_paths,
        preserved_reference_paths,
        manual_review_paths,
        manual_review_required,
        deleted_product_ids,
        cleanup_status
      ) VALUES (
        p_website_id,
        v_audit_id,
        p_admin_id,
        v_site.user_id,
        v_exclusive_store_id,
        CASE WHEN v_exclusive_store_id IS NULL THEN v_locked_store_id ELSE NULL END,
        v_is_shared_store,
        v_store_preserved,
        pg_catalog.to_jsonb(COALESCE(v_store_preserve_reasons, ARRAY[]::TEXT[])),
        v_site_subdomain,
        v_site.business_name,
        v_scope_prefixes,
        v_cleanup_object_paths,
        v_preserved_reference_paths,
        v_manual_review_paths,
        v_manual_review_required,
        pg_catalog.to_jsonb(COALESCE(v_exclusive_product_ids, ARRAY[]::UUID[])),
        v_initial_cleanup_status
      )
      RETURNING id INTO v_cleanup_job_id;

      -- Immediately reserve candidate Storage paths in the exact same atomic transaction
      -- as website deletion so any concurrent writer referencing a path afterwards triggers
      -- referenced_aborted BEFORE Storage DELETE executes.
      IF pg_catalog.jsonb_array_length(v_cleanup_object_paths) > 0 THEN
        INSERT INTO public.storage_deletion_reservations (
          object_path,
          object_path_lower,
          website_id,
          owner_user_id,
          store_id,
          store_preserved,
          status,
          reserved_at,
          expires_at,
          updated_at
        )
        SELECT
          cand,
          pg_catalog.lower(cand),
          p_website_id,
          v_site.user_id,
          v_locked_store_id,
          (v_exclusive_store_id IS NULL),
          'reserved',
          NOW(),
          NOW() + INTERVAL '15 minutes',
          NOW()
        FROM pg_catalog.jsonb_array_elements_text(v_cleanup_object_paths) AS cand
        ON CONFLICT (object_path_lower) DO UPDATE
        SET
          object_path = EXCLUDED.object_path,
          website_id = EXCLUDED.website_id,
          owner_user_id = EXCLUDED.owner_user_id,
          store_id = EXCLUDED.store_id,
          store_preserved = EXCLUDED.store_preserved,
          status = CASE
            WHEN public.storage_deletion_reservations.status = 'referenced_aborted'
              THEN 'referenced_aborted'
            ELSE 'reserved'
          END,
          reserved_at = NOW(),
          expires_at = NOW() + INTERVAL '15 minutes',
          updated_at = NOW();
      END IF;
    ELSIF v_manual_review_required OR pg_catalog.jsonb_array_length(v_cleanup_object_paths) > 0 THEN
      -- Fail-closed ownerless cleanup-job persistence (Finding 2):
      -- Preserve manual-review paths durably without guessing an owner prefix,
      -- deleting any store, or creating deletable storage reservations.
      IF pg_catalog.jsonb_array_length(v_cleanup_object_paths) > 0 THEN
        SELECT COALESCE(
          pg_catalog.jsonb_agg(mp ORDER BY mp),
          '[]'::jsonb
        )
        INTO v_manual_review_paths
        FROM (
          SELECT DISTINCT pg_catalog.btrim(x) AS mp
          FROM (
            SELECT pg_catalog.jsonb_array_elements_text(COALESCE(v_manual_review_paths, '[]'::jsonb)) AS x
            UNION ALL
            SELECT pg_catalog.jsonb_array_elements_text(COALESCE(v_cleanup_object_paths, '[]'::jsonb)) AS x
          ) raw_ownerless_paths
          WHERE NULLIF(pg_catalog.btrim(x), '') IS NOT NULL
        ) dedup_ownerless_paths;
        v_cleanup_object_paths := '[]'::jsonb;
      END IF;

      v_scope_prefixes := '[]'::jsonb;
      v_manual_review_required := true;
      v_initial_cleanup_status := 'manual_review_required';

      INSERT INTO public.website_deletion_storage_cleanups (
        website_id,
        audit_log_id,
        admin_id,
        owner_user_id,
        deleted_store_id,
        preserved_store_id,
        is_shared_store,
        store_preserved,
        store_preservation_reasons,
        subdomain,
        business_name,
        cleanup_scope_prefixes,
        cleanup_object_paths,
        preserved_reference_paths,
        manual_review_paths,
        manual_review_required,
        deleted_product_ids,
        cleanup_status
      ) VALUES (
        p_website_id,
        v_audit_id,
        p_admin_id,
        NULL,
        NULL,
        v_locked_store_id,
        v_is_shared_store,
        true,
        pg_catalog.to_jsonb(COALESCE(v_store_preserve_reasons, ARRAY[]::TEXT[])),
        v_site_subdomain,
        v_site.business_name,
        '[]'::jsonb,
        '[]'::jsonb,
        v_preserved_reference_paths,
        v_manual_review_paths,
        true,
        pg_catalog.to_jsonb(COALESCE(v_exclusive_product_ids, ARRAY[]::UUID[])),
        'manual_review_required'
      )
      RETURNING id INTO v_cleanup_job_id;
    END IF;

    RETURN jsonb_build_object(
      'success', true,
      'code', 'DELETED',
      'message', CASE
        WHEN v_exclusive_store_id IS NOT NULL THEN
          'Website and all exclusively associated store business data were permanently deleted.'
        ELSE
          'Website and exclusively associated website products/assets were permanently deleted; shared or merchant dashboard store records were preserved.'
      END,
      'deletedWebsiteId', p_website_id,
      'deletedStoreId', v_exclusive_store_id,
      'preservedStoreId', CASE WHEN v_exclusive_store_id IS NULL THEN v_locked_store_id ELSE NULL END,
      'isSharedStore', v_is_shared_store,
      'storePreserved', v_store_preserved,
      'storePreservationReasons', pg_catalog.to_jsonb(COALESCE(v_store_preserve_reasons, ARRAY[]::TEXT[])),
      'deletedProductIds', pg_catalog.to_jsonb(COALESCE(v_exclusive_product_ids, ARRAY[]::UUID[])),
      'preservedSharedProductIds', pg_catalog.to_jsonb(COALESCE(v_preserved_shared_product_ids, ARRAY[]::UUID[])),
      'deletedProductImageUrls', v_deleted_product_image_urls,
      'cleanupObjectPaths', v_cleanup_object_paths,
      'preservedReferencedObjectPaths', v_preserved_reference_paths,
      'manualReviewObjectPaths', v_manual_review_paths,
      'manualReviewRequired', v_manual_review_required,
      'deletedSubdomain', v_site_subdomain,
      'ownerUserId', v_site.user_id,
      'storageCleanupJobId', v_cleanup_job_id,
      'cleanupScopePrefixes', v_scope_prefixes,
      'deletedCounts', jsonb_build_object(
        'products', v_deleted_products,
        'inventoryMovements', v_deleted_inventory,
        'customers', v_deleted_customers,
        'orders', v_deleted_orders,
        'storeMembers', v_deleted_members
      ),
      'auditLogId', v_audit_id
    );
  EXCEPTION
    WHEN deadlock_detected OR lock_not_available THEN
      RETURN jsonb_build_object(
        'success', false,
        'code', 'CONCURRENT_MODIFICATION_RETRY',
        'message', 'Website deletion conflicted with a concurrent database operation and was safely rolled back. Please retry.'
      );
  END;
END;
$$;

-- Statement 4: Replace public.admin_record_website_storage_cleanup_result(9-arg)
CREATE OR REPLACE FUNCTION public.admin_record_website_storage_cleanup_result(
  p_website_id UUID,
  p_admin_id UUID,
  p_status TEXT,
  p_deleted_count INTEGER DEFAULT 0,
  p_failed_paths JSONB DEFAULT '[]'::jsonb,
  p_error TEXT DEFAULT NULL,
  p_manual_review_paths JSONB DEFAULT NULL,
  p_deleted_paths JSONB DEFAULT '[]'::jsonb,
  p_verification_token UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_active_role TEXT;
  v_is_service_or_owner BOOLEAN := false;
  v_clean_status TEXT;
  v_existing RECORD;
  v_existing_deleted_lower TEXT[] := ARRAY[]::TEXT[];
  v_new_deleted_paths TEXT[] := ARRAY[]::TEXT[];
  v_merged_deleted_json JSONB;
  v_late_aborted_paths TEXT[] := ARRAY[]::TEXT[];
  v_added_deleted_count INTEGER := 0;
  v_next_manual_paths JSONB;
  v_next_preserved_paths JSONB;
  v_next_manual_required BOOLEAN;
  v_next_status TEXT;
  v_next_error TEXT;
  v_row RECORD;
BEGIN
  v_active_role := COALESCE(NULLIF(pg_catalog.current_setting('role', true), ''), 'none');
  IF v_active_role IN ('authenticated', 'anon') THEN
    RAISE EXCEPTION 'Access denied: Storage cleanup recording requires service_role.';
  END IF;

  v_is_service_or_owner := (
    current_user = 'service_role'
    OR v_active_role = 'service_role'
    OR (
      auth.uid() IS NULL
      AND EXISTS (
        SELECT 1
        FROM pg_catalog.pg_roles r
        LEFT JOIN pg_catalog.pg_class c
          ON c.oid = 'public.website_deletion_storage_cleanups'::pg_catalog.regclass
         AND c.relowner = r.oid
        WHERE r.rolname = current_user
          AND (r.rolsuper = true OR c.oid IS NOT NULL)
      )
    )
  );
  IF NOT v_is_service_or_owner THEN
    RAISE EXCEPTION 'Access denied: Storage cleanup recording requires verified service_role execution.';
  END IF;

  IF p_admin_id IS NULL
     OR NOT public.is_verified_platform_admin(p_admin_id)
     OR NOT EXISTS (
       SELECT 1
       FROM public.profiles pr
       WHERE pr.id = p_admin_id
         AND pr.role = 'admin'
         AND pg_catalog.lower(pg_catalog.btrim(COALESCE(pr.email, ''))) = 'official.amaas.dev@gmail.com'
     ) THEN
    RAISE EXCEPTION 'Only verified primary platform administrators can record storage cleanup state.';
  END IF;

  v_clean_status := pg_catalog.lower(pg_catalog.btrim(COALESCE(p_status, '')));
  IF v_clean_status NOT IN ('pending', 'partial_failed', 'manual_review_required', 'completed', 'skipped') THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'INVALID_CLEANUP_STATUS',
      'message', 'Invalid storage cleanup status.'
    );
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('website_cleanup:' || COALESCE(p_website_id::TEXT, 'null'), 0)
  );

  SELECT *
  INTO v_existing
  FROM public.website_deletion_storage_cleanups
  WHERE website_id = p_website_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'CLEANUP_JOB_NOT_FOUND',
      'message', 'No deleted-website storage cleanup record exists for this website ID.'
    );
  END IF;

  -- Check if any reservation for this website collided with a late concurrent DB write
  SELECT COALESCE(
    pg_catalog.array_agg(DISTINCT r.object_path ORDER BY r.object_path),
    ARRAY[]::TEXT[]
  )
  INTO v_late_aborted_paths
  FROM public.storage_deletion_reservations r
  WHERE r.website_id = p_website_id
    AND r.status = 'referenced_aborted';

  -- Preserve existing manual_review_paths on initial recording (attempt_count = 0)
  -- and unconditionally for ownerless legacy jobs (owner_user_id IS NULL) so no
  -- caller passing [] or a partial array can erase persisted manual-review paths.
  IF v_existing.owner_user_id IS NULL OR COALESCE(v_existing.attempt_count, 0) = 0 THEN
    SELECT COALESCE(
      pg_catalog.jsonb_agg(mp ORDER BY mp),
      '[]'::jsonb
    )
    INTO v_next_manual_paths
    FROM (
      SELECT DISTINCT pg_catalog.btrim(x) AS mp
      FROM (
        SELECT pg_catalog.jsonb_array_elements_text(
          CASE
            WHEN v_existing.manual_review_paths IS NOT NULL AND pg_catalog.jsonb_typeof(v_existing.manual_review_paths) = 'array'
              THEN v_existing.manual_review_paths
            ELSE '[]'::jsonb
          END
        ) AS x
        UNION ALL
        SELECT pg_catalog.jsonb_array_elements_text(
          CASE
            WHEN p_manual_review_paths IS NOT NULL AND pg_catalog.jsonb_typeof(p_manual_review_paths) = 'array'
              THEN p_manual_review_paths
            ELSE '[]'::jsonb
          END
        ) AS x
      ) raw_manual_paths
      WHERE NULLIF(pg_catalog.btrim(x), '') IS NOT NULL
    ) dedup_manual_paths;
  ELSE
    v_next_manual_paths := CASE
      WHEN p_manual_review_paths IS NOT NULL AND pg_catalog.jsonb_typeof(p_manual_review_paths) = 'array'
        THEN p_manual_review_paths
      ELSE COALESCE(v_existing.manual_review_paths, '[]'::jsonb)
    END;
  END IF;

  v_next_preserved_paths := COALESCE(v_existing.preserved_reference_paths, '[]'::jsonb);
  IF COALESCE(pg_catalog.array_length(v_late_aborted_paths, 1), 0) > 0 THEN
    SELECT COALESCE(
      pg_catalog.jsonb_agg(DISTINCT x ORDER BY x),
      '[]'::jsonb
    )
    INTO v_next_preserved_paths
    FROM (
      SELECT pg_catalog.jsonb_array_elements_text(v_next_preserved_paths) AS x
      UNION
      SELECT u AS x FROM pg_catalog.unnest(v_late_aborted_paths) AS u
    ) merged_refs;
  END IF;

  v_next_manual_required := CASE
    WHEN v_existing.owner_user_id IS NULL OR COALESCE(v_existing.attempt_count, 0) = 0
      THEN (
        pg_catalog.jsonb_array_length(COALESCE(v_next_manual_paths, '[]'::jsonb)) > 0
        OR COALESCE(v_existing.manual_review_required, false)
        OR v_clean_status = 'manual_review_required'
      )
    WHEN p_manual_review_paths IS NOT NULL AND pg_catalog.jsonb_typeof(p_manual_review_paths) = 'array'
      THEN pg_catalog.jsonb_array_length(p_manual_review_paths) > 0
    WHEN v_clean_status = 'manual_review_required'
      THEN true
    ELSE COALESCE(v_existing.manual_review_required, false)
  END;

  IF v_existing.cleanup_status = 'completed'
     AND NOT COALESCE(v_existing.manual_review_required, false)
     AND v_clean_status = 'completed'
     AND NOT v_next_manual_required THEN
    RETURN jsonb_build_object(
      'success', true,
      'idempotent', true,
      'id', v_existing.id,
      'websiteId', v_existing.website_id,
      'ownerUserId', v_existing.owner_user_id,
      'deletedStoreId', v_existing.deleted_store_id,
      'preservedStoreId', v_existing.preserved_store_id,
      'isSharedStore', v_existing.is_shared_store,
      'storePreserved', v_existing.store_preserved,
      'cleanupStatus', v_existing.cleanup_status,
      'manualReviewRequired', v_existing.manual_review_required,
      'manualReviewPaths', v_existing.manual_review_paths,
      'preservedReferencePaths', v_existing.preserved_reference_paths,
      'cleanupScopePrefixes', v_existing.cleanup_scope_prefixes,
      'deletedProductIds', v_existing.deleted_product_ids,
      'deletedObjectPaths', v_existing.deleted_object_paths,
      'failedObjectPaths', v_existing.failed_object_paths,
      'deletedObjectsCount', v_existing.deleted_objects_count,
      'attemptCount', v_existing.attempt_count
    );
  END IF;

  -- Deduplicate newly deleted paths against already recorded deleted_object_paths so
  -- retries or already-deleted objects never cause repeated-count drift.
  SELECT COALESCE(pg_catalog.array_agg(DISTINCT pg_catalog.lower(e)), ARRAY[]::TEXT[])
  INTO v_existing_deleted_lower
  FROM pg_catalog.jsonb_array_elements_text(COALESCE(v_existing.deleted_object_paths, '[]'::jsonb)) AS e;

  IF p_deleted_paths IS NOT NULL AND pg_catalog.jsonb_typeof(p_deleted_paths) = 'array' AND pg_catalog.jsonb_array_length(p_deleted_paths) > 0 THEN
    SELECT COALESCE(pg_catalog.array_agg(DISTINCT pg_catalog.btrim(d)), ARRAY[]::TEXT[])
    INTO v_new_deleted_paths
    FROM pg_catalog.jsonb_array_elements_text(p_deleted_paths) AS d
    WHERE NULLIF(pg_catalog.btrim(d), '') IS NOT NULL
      AND NOT (pg_catalog.lower(pg_catalog.btrim(d)) = ANY(COALESCE(v_existing_deleted_lower, ARRAY[]::TEXT[])));

    v_added_deleted_count := COALESCE(pg_catalog.array_length(v_new_deleted_paths, 1), 0);

    SELECT COALESCE(pg_catalog.jsonb_agg(DISTINCT x ORDER BY x), '[]'::jsonb)
    INTO v_merged_deleted_json
    FROM (
      SELECT pg_catalog.jsonb_array_elements_text(COALESCE(v_existing.deleted_object_paths, '[]'::jsonb)) AS x
      UNION
      SELECT u AS x FROM pg_catalog.unnest(v_new_deleted_paths) AS u
    ) md;

    -- Transition confirmed deleted reservations (that weren't concurrently aborted) to 'deleted'
    IF v_added_deleted_count > 0 AND v_existing.owner_user_id IS NOT NULL THEN
      UPDATE public.storage_deletion_reservations
      SET
        status = 'deleted',
        verification_token = COALESCE(p_verification_token, verification_token),
        updated_at = NOW()
      WHERE website_id = p_website_id
        AND status = 'reserved'
        AND object_path_lower = ANY(
          SELECT pg_catalog.lower(u) FROM pg_catalog.unnest(v_new_deleted_paths) AS u
        );
    END IF;
  ELSE
    v_merged_deleted_json := COALESCE(v_existing.deleted_object_paths, '[]'::jsonb);
    v_added_deleted_count := GREATEST(0, COALESCE(p_deleted_count, 0));
  END IF;

  v_next_status := CASE
    WHEN v_existing.owner_user_id IS NULL AND v_next_manual_required THEN 'manual_review_required'
    WHEN v_clean_status = 'completed' AND v_next_manual_required THEN 'manual_review_required'
    ELSE v_clean_status
  END;

  v_next_error := CASE
    WHEN v_next_status = 'completed' AND NOT v_next_manual_required THEN NULL
    ELSE NULLIF(pg_catalog.btrim(COALESCE(p_error, '')), '')
  END;

  UPDATE public.website_deletion_storage_cleanups
  SET
    manual_review_paths = v_next_manual_paths,
    preserved_reference_paths = v_next_preserved_paths,
    manual_review_required = v_next_manual_required,
    cleanup_status = v_next_status,
    deleted_object_paths = v_merged_deleted_json,
    deleted_objects_count = COALESCE(deleted_objects_count, 0) + v_added_deleted_count,
    failed_object_paths = CASE
      WHEN v_next_status IN ('completed', 'manual_review_required') THEN '[]'::jsonb
      WHEN p_failed_paths IS NOT NULL AND jsonb_typeof(p_failed_paths) = 'array' THEN p_failed_paths
      ELSE failed_object_paths
    END,
    attempt_count = COALESCE(attempt_count, 0) + 1,
    last_error = v_next_error,
    last_attempt_at = NOW(),
    completed_at = CASE WHEN v_next_status = 'completed' AND NOT v_next_manual_required THEN COALESCE(completed_at, NOW()) ELSE NULL END,
    updated_at = NOW()
  WHERE id = v_existing.id
  RETURNING * INTO v_row;

  RETURN jsonb_build_object(
    'success', true,
    'idempotent', false,
    'id', v_row.id,
    'websiteId', v_row.website_id,
    'ownerUserId', v_row.owner_user_id,
    'deletedStoreId', v_row.deleted_store_id,
    'preservedStoreId', v_row.preserved_store_id,
    'isSharedStore', v_row.is_shared_store,
    'storePreserved', v_row.store_preserved,
    'cleanupStatus', v_row.cleanup_status,
    'manualReviewRequired', v_row.manual_review_required,
    'manualReviewPaths', v_row.manual_review_paths,
    'preservedReferencePaths', v_row.preserved_reference_paths,
    'cleanupScopePrefixes', v_row.cleanup_scope_prefixes,
    'deletedProductIds', v_row.deleted_product_ids,
    'deletedObjectPaths', v_row.deleted_object_paths,
    'failedObjectPaths', v_row.failed_object_paths,
    'lateConcurrentReferencePaths', pg_catalog.to_jsonb(COALESCE(v_late_aborted_paths, ARRAY[]::TEXT[])),
    'deletedObjectsCount', v_row.deleted_objects_count,
    'attemptCount', v_row.attempt_count
  );
END;
$$;

-- Statement 5: Align ownership of both functions strictly to public.payment_requests owner
DO $owner_align$
DECLARE
  v_pr_owner_oid OID;
  v_pr_owner NAME;
  v_fn_sig TEXT;
  v_fn_oid OID;
  v_fn_owner_oid OID;
BEGIN
  SELECT c.relowner, r.rolname
  INTO v_pr_owner_oid, v_pr_owner
  FROM pg_catalog.pg_class c
  JOIN pg_catalog.pg_roles r ON r.oid = c.relowner
  WHERE c.oid = pg_catalog.to_regclass('public.payment_requests');

  FOREACH v_fn_sig IN ARRAY ARRAY[
    'public.admin_permanently_delete_website(uuid, uuid, text, text)',
    'public.admin_record_website_storage_cleanup_result(uuid, uuid, text, integer, jsonb, text, jsonb, jsonb, uuid)'
  ] LOOP
    v_fn_oid := pg_catalog.to_regprocedure(v_fn_sig);
    IF v_fn_oid IS NULL THEN
      RAISE EXCEPTION 'Owner alignment failed: % not found.', v_fn_sig;
    END IF;

    SELECT p.proowner INTO v_fn_owner_oid
    FROM pg_catalog.pg_proc p
    WHERE p.oid = v_fn_oid;

    IF v_fn_owner_oid IS DISTINCT FROM v_pr_owner_oid THEN
      EXECUTE pg_catalog.format('ALTER FUNCTION %s OWNER TO %I', v_fn_sig, v_pr_owner);
    END IF;
  END LOOP;
END $owner_align$;

-- Statements 6-11: Strict service_role-only privilege hardening on both functions
REVOKE ALL ON FUNCTION public.admin_permanently_delete_website(UUID, UUID, TEXT, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_permanently_delete_website(UUID, UUID, TEXT, TEXT) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_permanently_delete_website(UUID, UUID, TEXT, TEXT) TO service_role;

REVOKE ALL ON FUNCTION public.admin_record_website_storage_cleanup_result(UUID, UUID, TEXT, INTEGER, JSONB, TEXT, JSONB, JSONB, UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_record_website_storage_cleanup_result(UUID, UUID, TEXT, INTEGER, JSONB, TEXT, JSONB, JSONB, UUID) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_record_website_storage_cleanup_result(UUID, UUID, TEXT, INTEGER, JSONB, TEXT, JSONB, JSONB, UUID) TO service_role;

-- Statement 12: In-transaction post-change invariant assertions (no RPC invocation)
DO $post_assert$
DECLARE
  c_delete_sha CONSTANT TEXT := '622dc12707f4adc0c4e78f0ba7e80730b92719dd5dcba31b406757fdbca1a0d6';
  c_record_sha CONSTANT TEXT := '2823d7c8574176bf4ca40ce17617965694d87b620652342130cd74c423fc98d9';
  v_pr_owner_oid OID;
  v_check RECORD;
  v_oid OID;
  v_owner_oid OID;
  v_secdef BOOLEAN;
  v_vol "char";
  v_lang NAME;
  v_ret TEXT;
  v_retset BOOLEAN;
  v_proconfig TEXT[];
  v_proacl ACLITEM[];
  v_norm_body TEXT;
  v_sha256 TEXT;
  v_unexpected TEXT;
  v_non_exec TEXT;
  v_owner_nullable BOOLEAN;
  v_delete_body_lower TEXT;
  v_record_body_lower TEXT;
BEGIN
  SELECT NOT a.attnotnull
  INTO v_owner_nullable
  FROM pg_catalog.pg_attribute a
  JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
  JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND c.relname = 'website_deletion_storage_cleanups'
    AND a.attname = 'owner_user_id'
    AND NOT a.attisdropped;

  IF v_owner_nullable IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Post-assert failed: public.website_deletion_storage_cleanups.owner_user_id must be nullable after DROP NOT NULL.';
  END IF;

  SELECT c.relowner INTO v_pr_owner_oid
  FROM pg_catalog.pg_class c
  WHERE c.oid = pg_catalog.to_regclass('public.payment_requests');

  FOR v_check IN
    SELECT *
    FROM (VALUES
      ('public.admin_permanently_delete_website(uuid, uuid, text, text)', c_delete_sha),
      ('public.admin_record_website_storage_cleanup_result(uuid, uuid, text, integer, jsonb, text, jsonb, jsonb, uuid)', c_record_sha)
    ) AS t(sig, expected_sha)
  LOOP
    v_oid := pg_catalog.to_regprocedure(v_check.sig);
    IF v_oid IS NULL THEN
      RAISE EXCEPTION 'Post-assert failed: % missing.', v_check.sig;
    END IF;

    SELECT
      p.proowner, p.prosecdef, p.provolatile, l.lanname,
      pg_catalog.format_type(p.prorettype, NULL), p.proretset,
      p.proconfig, p.proacl,
      pg_catalog.btrim(
        pg_catalog.replace(pg_catalog.replace(COALESCE(p.prosrc, ''), E'\r\n', E'\n'), E'\r', E'\n'),
        E' \t\r\n'
      )
    INTO
      v_owner_oid, v_secdef, v_vol, v_lang, v_ret, v_retset, v_proconfig, v_proacl, v_norm_body
    FROM pg_catalog.pg_proc p
    JOIN pg_catalog.pg_language l ON l.oid = p.prolang
    WHERE p.oid = v_oid;

    IF v_ret IS DISTINCT FROM 'jsonb' OR v_retset IS TRUE THEN
      RAISE EXCEPTION 'Post-assert failed: % unexpected return type % (retset=%).', v_check.sig, v_ret, v_retset;
    END IF;

    IF v_vol IS DISTINCT FROM 'v'::"char" OR v_lang IS DISTINCT FROM 'plpgsql'::name THEN
      RAISE EXCEPTION 'Post-assert failed: % expected VOLATILE plpgsql.', v_check.sig;
    END IF;

    IF v_secdef IS NOT FALSE THEN
      RAISE EXCEPTION 'Post-assert failed: % must be SECURITY INVOKER.', v_check.sig;
    END IF;

    IF v_owner_oid IS DISTINCT FROM v_pr_owner_oid THEN
      RAISE EXCEPTION 'Post-assert failed: % owner mismatch.', v_check.sig;
    END IF;

    IF NOT EXISTS (
      SELECT 1
      FROM pg_catalog.unnest(COALESCE(v_proconfig, ARRAY[]::text[])) AS cfg
      WHERE cfg ~ E'^search_path=\\s*"?pg_catalog"?\\s*,\\s*"?public"?\\s*,\\s*"?pg_temp"?\\s*$'
    ) THEN
      RAISE EXCEPTION 'Post-assert failed: % search_path not pinned to pg_catalog, public, pg_temp.', v_check.sig;
    END IF;

    IF v_proacl IS NULL THEN
      RAISE EXCEPTION 'Post-assert failed: % proacl is NULL.', v_check.sig;
    END IF;

    IF EXISTS (SELECT 1 FROM pg_catalog.aclexplode(v_proacl) AS a WHERE a.grantee = 0::oid AND a.privilege_type = 'EXECUTE') THEN
      RAISE EXCEPTION 'Post-assert failed: % PUBLIC has EXECUTE.', v_check.sig;
    END IF;

    IF pg_catalog.has_function_privilege('anon'::name, v_oid, 'EXECUTE')
       OR pg_catalog.has_function_privilege('authenticated'::name, v_oid, 'EXECUTE') THEN
      RAISE EXCEPTION 'Post-assert failed: % anon/authenticated has EXECUTE.', v_check.sig;
    END IF;

    IF NOT pg_catalog.has_function_privilege('service_role'::name, v_oid, 'EXECUTE') THEN
      RAISE EXCEPTION 'Post-assert failed: % service_role lacks EXECUTE.', v_check.sig;
    END IF;

    SELECT pg_catalog.string_agg(COALESCE(r.rolname::text, 'oid:' || a.grantee::bigint::text), ', ' ORDER BY COALESCE(r.rolname::text, 'oid:' || a.grantee::bigint::text) COLLATE "C")
    INTO v_unexpected
    FROM pg_catalog.aclexplode(v_proacl) AS a
    LEFT JOIN pg_catalog.pg_roles r ON r.oid = a.grantee
    WHERE a.grantee <> v_owner_oid AND r.rolname IS DISTINCT FROM 'service_role';

    IF v_unexpected IS NOT NULL THEN
      RAISE EXCEPTION 'Post-assert failed: % unexpected ACL grantee(s): [%].', v_check.sig, v_unexpected;
    END IF;

    SELECT pg_catalog.string_agg(a.privilege_type, ', ' ORDER BY a.privilege_type COLLATE "C")
    INTO v_non_exec
    FROM pg_catalog.aclexplode(v_proacl) AS a
    WHERE a.privilege_type <> 'EXECUTE';

    IF v_non_exec IS NOT NULL THEN
      RAISE EXCEPTION 'Post-assert failed: % unexpected non-EXECUTE privs: [%].', v_check.sig, v_non_exec;
    END IF;

    IF EXISTS (SELECT 1 FROM pg_catalog.aclexplode(v_proacl) AS a WHERE a.is_grantable IS TRUE) THEN
      RAISE EXCEPTION 'Post-assert failed: % has WITH GRANT OPTION.', v_check.sig;
    END IF;

    IF NOT EXISTS (
      SELECT 1
      FROM pg_catalog.aclexplode(v_proacl) AS a
      JOIN pg_catalog.pg_roles r ON r.oid = a.grantee
      WHERE r.rolname = 'service_role'
        AND a.privilege_type = 'EXECUTE'
    ) THEN
      RAISE EXCEPTION 'Post-assert failed: % service_role lacks explicit EXECUTE entry in proacl.', v_check.sig;
    END IF;

    IF NOT EXISTS (
      SELECT 1
      FROM pg_catalog.aclexplode(v_proacl) AS a
      WHERE a.grantee = v_owner_oid
        AND a.privilege_type = 'EXECUTE'
    ) THEN
      RAISE EXCEPTION 'Post-assert failed: % function owner lacks explicit EXECUTE entry in proacl.', v_check.sig;
    END IF;

    IF EXISTS (
      SELECT 1
      FROM pg_catalog.aclexplode(v_proacl) AS a
      WHERE a.grantor <> v_owner_oid
        AND pg_catalog.pg_get_userbyid(a.grantor)::text <> 'postgres'
    ) THEN
      RAISE EXCEPTION 'Post-assert failed: % has unexpected non-owner grantor in proacl.', v_check.sig;
    END IF;

    v_sha256 := pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(v_norm_body, 'UTF8')), 'hex');
    IF v_sha256 <> v_check.expected_sha THEN
      RAISE EXCEPTION 'Post-assert failed: % SHA-256 mismatch (got %, expected %).', v_check.sig, v_sha256, v_check.expected_sha;
    END IF;

    IF v_check.sig LIKE 'public.admin_permanently_delete_website%' THEN
      v_delete_body_lower := pg_catalog.lower(pg_catalog.regexp_replace(v_norm_body, E'\\s+', ' ', 'g'));
      IF pg_catalog.strpos(v_delete_body_lower, 'elsif v_manual_review_required or pg_catalog.jsonb_array_length(v_cleanup_object_paths) > 0 then') = 0
         OR pg_catalog.strpos(v_delete_body_lower, '''referenced_aborted''') = 0
         OR pg_catalog.strpos(v_delete_body_lower, '''storage_path:''') = 0
         OR pg_catalog.strpos(v_delete_body_lower, '''/general/''') = 0 THEN
        RAISE EXCEPTION 'Post-assert failed: admin_permanently_delete_website missing expected Finding 2 or baseline markers.';
      END IF;
    ELSE
      v_record_body_lower := pg_catalog.lower(pg_catalog.regexp_replace(v_norm_body, E'\\s+', ' ', 'g'));
      IF pg_catalog.strpos(v_record_body_lower, 'v_existing.owner_user_id is null or coalesce(v_existing.attempt_count, 0) = 0') = 0
         OR pg_catalog.strpos(v_record_body_lower, 'v_added_deleted_count > 0 and v_existing.owner_user_id is not null') = 0 THEN
        RAISE EXCEPTION 'Post-assert failed: admin_record_website_storage_cleanup_result missing expected preservation guards.';
      END IF;
    END IF;
  END LOOP;
END $post_assert$;

-- Statement 13: Refresh PostgREST schema cache
NOTIFY pgrst, 'reload schema';

-- Statement 14: Commit transaction
COMMIT;
