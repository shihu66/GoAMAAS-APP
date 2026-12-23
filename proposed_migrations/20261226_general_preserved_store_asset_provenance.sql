-- ==============================================================================
-- GoAMAAS General Preserved-Store Asset Provenance — MIGRATION
-- File: proposed_migrations/20261226_general_preserved_store_asset_provenance.sql
--
-- TARGET: Production (rqmgnewipgqgmvzpbrfn) — exact post-20261224 OR post-20261225 baseline
--
-- PROBLEM FIXED (generic, platform-wide, zero hardcoded IDs/paths):
--   Pre-creation uploads (CreateWebsitePage / GuidedWebsiteWizard) fall back to
--   <owner_id>/<active_store_id>/<folder>/<filename> for ALL 7 canonical folders:
--   logos, heroes, banners, products, categories, sections, blog.
--   Prior migrations only preserved provenance for /products/ (from deleted products rows)
--   and /blog/ (in 20261225), leaving provably exclusive same-owner preserved-store
--   heroes/, logos/, banners/, categories/, sections/, and config-referenced products/
--   stuck in manual_review_required.
--
-- PRESERVES WITHOUT REGRESSION:
--   - Exact 6-state CHECK constraint & unchanged transition trigger
--   - Strict service_role-only EXECUTE ACLs & SECURITY INVOKER isolation
--   - Cross-owner isolation (cross-owner paths are NEVER auto-deleted)
--   - Preserved-store protection (unproven paths without metadata stay blocked)
--   - All surviving & orphaned reference checks (incl. website_blog_posts.website_id IS NULL)
--   - Zero fabricated provenance for legacy deleted jobs lacking metadata
--   - Also hardens admin_get_website_erasure_diagnostics with '..'/'\' checks and
--     removes unused v_legacy_unreserved variable.
-- ==============================================================================

BEGIN;

-- ------------------------------------------------------------------------------
-- 0. STRICT BASELINE PREFLIGHT (accepts ONLY exact 20261224 OR exact 20261225)
-- ------------------------------------------------------------------------------
DO $$
DECLARE
  v_actual_sha TEXT;
  v_rec RECORD;
  v_sdr_literals TEXT[];
BEGIN
  IF pg_catalog.to_regclass('public.website_deletion_storage_cleanups') IS NULL
     OR pg_catalog.to_regclass('public.storage_deletion_reservations') IS NULL
     OR pg_catalog.to_regclass('public.payment_requests') IS NULL THEN
    RAISE EXCEPTION 'PREFLIGHT_ABORT: Required core table missing in public schema.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM information_schema.columns c
    WHERE c.table_schema = 'public'
      AND c.table_name = 'website_deletion_storage_cleanups'
      AND c.column_name = 'erasure_metadata'
  ) THEN
    RAISE EXCEPTION 'PREFLIGHT_ABORT: Missing website_deletion_storage_cleanups.erasure_metadata column (apply 20261224 first).';
  END IF;

  SELECT COALESCE((
    SELECT ARRAY_AGG(DISTINCT lower(m[1]) ORDER BY lower(m[1]))
    FROM pg_catalog.pg_constraint con
    CROSS JOIN LATERAL pg_catalog.regexp_matches(
      pg_catalog.pg_get_constraintdef(con.oid),
      '''([a-z_]+)''::text',
      'g'
    ) AS m
    WHERE con.conrelid = pg_catalog.to_regclass('public.storage_deletion_reservations')
      AND con.contype = 'c'
      AND (con.conname ILIKE '%status%' OR pg_catalog.pg_get_constraintdef(con.oid) ILIKE '%status%')
  ), ARRAY[]::TEXT[])
  INTO v_sdr_literals;

  IF v_sdr_literals IS DISTINCT FROM ARRAY['deleted', 'failed', 'manual_review', 'referenced_aborted', 'released', 'reserved']::TEXT[] THEN
    RAISE EXCEPTION 'PREFLIGHT_ABORT: Expected EXACT 6-state CHECK constraint, got: %', v_sdr_literals;
  END IF;

  FOR v_rec IN
    SELECT *
    FROM (VALUES
    ('public.extract_text_website_asset_paths(text)', 'cf718815f956d4177765ba5572b7b26a7673484d28e8193b7066123e6ffbe4d7', 'cf718815f956d4177765ba5572b7b26a7673484d28e8193b7066123e6ffbe4d7'),
    ('public.extract_text_uncertain_storage_refs(text)', '49f7deffe3213abd503b44bc4386710b3c904b278b09953535e9336cf511e9a1', '49f7deffe3213abd503b44bc4386710b3c904b278b09953535e9336cf511e9a1'),
    ('public.find_surviving_website_asset_references(text[], uuid, uuid[], uuid)', '9b370f437f19a29f443354c63bc7ff6d7040a39f5c3cdf40380196ac2c9e6d0e', '9b370f437f19a29f443354c63bc7ff6d7040a39f5c3cdf40380196ac2c9e6d0e'),
    ('public.guard_reserved_storage_paths()', 'f90794932c694acc90051d95d0899de30f5b471f96b7832b4014885e1a9fb2da', 'f90794932c694acc90051d95d0899de30f5b471f96b7832b4014885e1a9fb2da'),
    ('public.admin_delete_subscribed_website(uuid)', 'b1a63ee6461d15fcb4ee277afd3129ae3cf83eb48b10495d5c2f9ea06f9cbe99', 'b1a63ee6461d15fcb4ee277afd3129ae3cf83eb48b10495d5c2f9ea06f9cbe99'),
    ('public.admin_verify_storage_paths_for_deletion(uuid, jsonb, uuid, uuid)', '90b54be3fcfd5ef044685cd483fd1be380983033340631b16e1aeb9e1cf41787', '90b54be3fcfd5ef044685cd483fd1be380983033340631b16e1aeb9e1cf41787'),
    ('public.admin_record_website_storage_cleanup_result(uuid, uuid, text, integer, jsonb, text, jsonb, jsonb, uuid)', 'b466f9b257600c675f184893af724d26e2323ab7c47a6ab6f419f49056850c89', 'b466f9b257600c675f184893af724d26e2323ab7c47a6ab6f419f49056850c89'),
    ('public.admin_recover_storage_deletion_reservation(uuid, uuid, jsonb, text, text)', '1576e2b933565da474ffa6a403e529a8b0c27d99e7152d4d45b97cd4fe49ba4b', '1576e2b933565da474ffa6a403e529a8b0c27d99e7152d4d45b97cd4fe49ba4b'),
    ('public.admin_get_pending_website_storage_cleanups(uuid, integer)', '49063fcef7297b57754607afec06951d80fd62123ba84a7158e05f8b281cbb0b', '49063fcef7297b57754607afec06951d80fd62123ba84a7158e05f8b281cbb0b'),
    ('public.admin_get_website_storage_cleanup_job(uuid, uuid)', 'cfee00eeb970fae04b4cf2fcb79b02730ad3c73bb1f754e9547d3fc8e2d0094e', 'cfee00eeb970fae04b4cf2fcb79b02730ad3c73bb1f754e9547d3fc8e2d0094e'),
    ('public.validate_storage_deletion_reservation_transition()', '0e8b8509358b20d9ba261a33e00093b3c5636b764759c32ca3bc5840769c7ca4', '0e8b8509358b20d9ba261a33e00093b3c5636b764759c32ca3bc5840769c7ca4'),
    ('public.admin_detect_uninventoried_erasure_tables()', '5ca85a679960b8b8f819f24056b3a62a47642081af6bb5b0e71e80663dc103d8', '5ca85a679960b8b8f819f24056b3a62a47642081af6bb5b0e71e80663dc103d8'),
    ('public.diagnose_storage_path_references(text[], uuid, uuid[], uuid)', 'f258ad8df0ed98ed13ab2c64cfe69c1ea8c600a6923b5e87ed568f9f939f2cf1', 'f258ad8df0ed98ed13ab2c64cfe69c1ea8c600a6923b5e87ed568f9f939f2cf1'),
    ('public.admin_list_website_erasure_jobs(uuid, text, integer)', '9cc3cf0739291c680a861efe7cf63329406235fa99f003ed0854c695247b43b9', '9cc3cf0739291c680a861efe7cf63329406235fa99f003ed0854c695247b43b9'),
    ('public.admin_permanently_delete_website(uuid, uuid, text, text)', '9a09ac850ff22e9b024a72f5d018c528384ccd8d778a396b060d1ca9b111b64e', 'af20003578ef76c1a76759930a4f834eca720d05de2c8ab07fd2f9134b1b5566'),
    ('public.admin_get_website_erasure_diagnostics(uuid, uuid)', '065e3e595ae72b4576cf064c3e4873470174336d4ffd647a3e334ca3bd9b34cf', 'f321c4900406ecc4dcf2836d0fddb8df6bb346d41426b99310be3b9bc9dc0174'),
    ('public.admin_reverify_website_erasure_paths(uuid, uuid, jsonb, text)', '3f15c98edefc71d01abfdb9960560e1c4bdc6850df0fc75c96cb5c6068e23b54', 'acf77eb2cfa479731bdeb4808442adf67860c049ed5ace0eb3fc74f37e1be921')
    ) AS e(sig, sha_20261224, sha_20261225)
  LOOP
    SELECT pg_catalog.encode(
      pg_catalog.sha256(
        pg_catalog.convert_to(
          pg_catalog.btrim(
            pg_catalog.regexp_replace(
              pg_catalog.replace(p.prosrc, E'\r\n', E'\n'),
              E'\r',
              E'\n',
              'g'
            ),
            E' \t\n'
          ),
          'UTF8'
        )
      ),
      'hex'
    )
    INTO v_actual_sha
    FROM pg_catalog.pg_proc p
    WHERE p.oid = pg_catalog.to_regprocedure(v_rec.sig);

    IF v_actual_sha IS NULL OR v_actual_sha NOT IN (v_rec.sha_20261224, v_rec.sha_20261225) THEN
      RAISE EXCEPTION 'PREFLIGHT_ABORT: Baseline drift on % (expected % or %, actual %).',
        v_rec.sig, v_rec.sha_20261224, v_rec.sha_20261225, COALESCE(v_actual_sha, 'MISSING');
    END IF;
  END LOOP;
END;
$$;

-- ------------------------------------------------------------------------------
-- 1. Upgrade public.admin_permanently_delete_website(uuid, uuid, text, text)
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_permanently_delete_website(
  p_website_id uuid,
  p_admin_id uuid,
  p_confirm_subdomain text,
  p_reason text DEFAULT 'Permanent administrative deletion'::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  v_active_role TEXT;
  v_is_service_or_owner BOOLEAN := false;
  v_site RECORD;
  v_locked_store RECORD;
  v_locked_store_id UUID := NULL;
  v_locked_store_owner_id UUID := NULL;
  v_locked_store_created_at TIMESTAMPTZ := NULL;
  v_locked_store_logo_url TEXT := NULL;
  v_locked_store_banner_url TEXT := NULL;
  v_clean_confirm TEXT;
  v_clean_reason TEXT;
  v_site_subdomain TEXT;
  v_site_full_domain TEXT;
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
  v_candidate_module_paths TEXT[] := ARRAY[]::TEXT[];
  v_candidate_blog_paths TEXT[] := ARRAY[]::TEXT[];
  v_candidate_category_paths TEXT[] := ARRAY[]::TEXT[];
  v_candidate_bmr_paths TEXT[] := ARRAY[]::TEXT[];
  v_proven_site_store_blog_paths TEXT[] := ARRAY[]::TEXT[];
  v_proven_site_store_asset_paths TEXT[] := ARRAY[]::TEXT[];
  v_rel_folder TEXT;
  v_path_provenance JSONB := '{}'::jsonb;
  v_prov_item TEXT;
  v_prov_norm TEXT;
  v_prov_lower TEXT;
  v_prov_seg1 TEXT;
  v_prov_seg2 TEXT;
  v_prov_sources TEXT[];
  v_locked_store_blog_prefix_lower TEXT;
  v_locked_store_prefix_lower TEXT;
  v_all_candidate_paths TEXT[] := ARRAY[]::TEXT[];
  v_referenced_paths_lower TEXT[] := ARRAY[]::TEXT[];
  v_uncertain_raw TEXT;
  v_deleted_products INTEGER := 0;
  v_deleted_inventory INTEGER := 0;
  v_deleted_customers INTEGER := 0;
  v_deleted_orders INTEGER := 0;
  v_deleted_members INTEGER := 0;
  v_deleted_blog_posts INTEGER := 0;
  v_deleted_business_modules INTEGER := 0;
  v_deleted_categories INTEGER := 0;
  v_deleted_category_assignments INTEGER := 0;
  v_deleted_checkout_settings INTEGER := 0;
  v_deleted_gateway_secrets INTEGER := 0;
  v_retained_payment_requests INTEGER := 0;
  v_retained_service_trials INTEGER := 0;
  v_retained_store_orders INTEGER := 0;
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
  v_has_non_website_blogs BOOLEAN := false;
  v_has_non_website_categories BOOLEAN := false;
  v_has_non_website_modules BOOLEAN := false;
  v_rel_storage_path TEXT;
  v_rel_lower TEXT;
  v_site_prefix_lower TEXT;
  v_excl_store_prefix_lower TEXT;
  v_locked_store_prod_prefix_lower TEXT;
  v_owner_matches_store BOOLEAN := false;
  v_lock_rec RECORD;
  v_filtered_cleanup_paths JSONB := '[]'::jsonb;
  v_cleanup_item TEXT;
  v_has_res_conflict BOOLEAN := false;
  v_extra_paths TEXT[];
  v_extra_uncertain TEXT[];
  v_uninventoried_tables JSONB := '[]'::jsonb;
  v_deleted_counts_json JSONB := '{}'::jsonb;
  v_retained_counts_json JSONB := '{}'::jsonb;
  v_erasure_metadata JSONB := '{}'::jsonb;
BEGIN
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
      SELECT *
      INTO v_locked_store
      FROM public.stores
      WHERE id = v_site.store_id
      FOR UPDATE;

      IF FOUND THEN
        v_locked_store_id := v_locked_store.id;
        v_locked_store_owner_id := v_locked_store.owner_id;
        v_locked_store_created_at := v_locked_store.created_at;
        v_locked_store_logo_url := pg_catalog.to_jsonb(v_locked_store)->>'logo_url';
        v_locked_store_banner_url := pg_catalog.to_jsonb(v_locked_store)->>'banner_url';
      END IF;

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
                    CASE WHEN pg_catalog.jsonb_typeof(sw2.config->'servicesOrProducts') = 'array'
                         THEN sw2.config->'servicesOrProducts' ELSE '[]'::jsonb END
                  ) AS item
                  WHERE pg_catalog.lower(COALESCE(NULLIF(item->>'productId', ''), item->>'id', '')) = pg_catalog.lower(v_prod.id::TEXT)
                )
                OR EXISTS (
                  SELECT 1
                  FROM pg_catalog.jsonb_array_elements(
                    CASE WHEN pg_catalog.jsonb_typeof(sw2.config->'items') = 'array'
                         THEN sw2.config->'items' ELSE '[]'::jsonb END
                  ) AS item2
                  WHERE pg_catalog.lower(COALESCE(NULLIF(item2->>'productId', ''), item2->>'id', '')) = pg_catalog.lower(v_prod.id::TEXT)
                )
                OR EXISTS (
                  SELECT 1
                  FROM pg_catalog.jsonb_array_elements(
                    CASE WHEN pg_catalog.jsonb_typeof(sw2.config->'draft'->'servicesOrProducts') = 'array'
                         THEN sw2.config->'draft'->'servicesOrProducts' ELSE '[]'::jsonb END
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

        IF v_site.user_id IS NULL OR v_locked_store_owner_id IS DISTINCT FROM v_site.user_id THEN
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

        IF pg_catalog.to_regclass('public.website_blog_posts') IS NOT NULL THEN
          EXECUTE $sql$
            SELECT EXISTS (
              SELECT 1 FROM public.website_blog_posts bp
              WHERE bp.store_id = $1
                AND (bp.website_id IS NULL OR bp.website_id IS DISTINCT FROM $2)
            )
          $sql$ INTO v_has_non_website_blogs USING v_locked_store_id, p_website_id;
          IF COALESCE(v_has_non_website_blogs, false) THEN
            v_store_preserve_reasons := pg_catalog.array_append(v_store_preserve_reasons, 'non_website_blog_posts');
          END IF;
        END IF;

        IF pg_catalog.to_regclass('public.product_categories') IS NOT NULL THEN
          EXECUTE $sql$
            SELECT EXISTS (
              SELECT 1 FROM public.product_categories pc
              WHERE pc.store_id = $1
                AND (pc.website_id IS NULL OR pc.website_id IS DISTINCT FROM $2)
            )
          $sql$ INTO v_has_non_website_categories USING v_locked_store_id, p_website_id;
          IF COALESCE(v_has_non_website_categories, false) THEN
            v_store_preserve_reasons := pg_catalog.array_append(v_store_preserve_reasons, 'non_website_product_categories');
          END IF;
        END IF;

        IF pg_catalog.to_regclass('public.business_module_records') IS NOT NULL THEN
          EXECUTE $sql$
            SELECT EXISTS (
              SELECT 1 FROM public.business_module_records bm
              WHERE bm.store_id = $1
                AND bm.website_id IS DISTINCT FROM $2
            )
          $sql$ INTO v_has_non_website_modules USING v_locked_store_id, p_website_id;
          IF COALESCE(v_has_non_website_modules, false) THEN
            v_store_preserve_reasons := pg_catalog.array_append(v_store_preserve_reasons, 'non_website_business_module_records');
          END IF;
        END IF;

        v_has_website_footprint := (
          COALESCE(pg_catalog.array_length(v_exclusive_product_ids, 1), 0) > 0
          OR EXISTS (SELECT 1 FROM public.orders o WHERE o.store_id = v_locked_store_id)
          OR EXISTS (
            SELECT 1
            FROM public.payment_requests pr
            WHERE pr.store_id = v_locked_store_id
              AND pr.service_type IN ('website_subscription', 'website_package')
              AND pg_catalog.lower(pg_catalog.btrim(COALESCE(pr.service_id, ''))) = pg_catalog.lower(p_website_id::TEXT)
          )
        );

        IF NOT v_has_website_footprint
           AND v_locked_store_created_at IS NOT NULL
           AND v_site.created_at IS NOT NULL
           AND v_locked_store_created_at < (v_site.created_at - INTERVAL '5 minutes')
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
                    CASE WHEN pg_catalog.jsonb_typeof(sw2.config->'servicesOrProducts') = 'array'
                         THEN sw2.config->'servicesOrProducts' ELSE '[]'::jsonb END
                  ) AS item
                  WHERE pg_catalog.lower(COALESCE(NULLIF(item->>'productId', ''), item->>'id', '')) = pg_catalog.lower(v_prod.id::TEXT)
                )
                OR EXISTS (
                  SELECT 1
                  FROM pg_catalog.jsonb_array_elements(
                    CASE WHEN pg_catalog.jsonb_typeof(sw2.config->'items') = 'array'
                         THEN sw2.config->'items' ELSE '[]'::jsonb END
                  ) AS item2
                  WHERE pg_catalog.lower(COALESCE(NULLIF(item2->>'productId', ''), item2->>'id', '')) = pg_catalog.lower(v_prod.id::TEXT)
                )
                OR EXISTS (
                  SELECT 1
                  FROM pg_catalog.jsonb_array_elements(
                    CASE WHEN pg_catalog.jsonb_typeof(sw2.config->'draft'->'servicesOrProducts') = 'array'
                         THEN sw2.config->'draft'->'servicesOrProducts' ELSE '[]'::jsonb END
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

    -- Count legal/operational records retained BEFORE executing deletions
    SELECT COUNT(*)
    INTO v_retained_payment_requests
    FROM public.payment_requests pr
    WHERE (v_exclusive_store_id IS NOT NULL AND pr.store_id = v_exclusive_store_id)
       OR pg_catalog.lower(pg_catalog.btrim(COALESCE(pr.service_id, ''))) = pg_catalog.lower(p_website_id::TEXT);

    IF v_exclusive_store_id IS NOT NULL THEN
      SELECT COUNT(*)
      INTO v_retained_service_trials
      FROM public.service_trials st
      WHERE st.store_id = v_exclusive_store_id;
    ELSIF v_locked_store_id IS NOT NULL THEN
      SELECT COUNT(*) INTO v_retained_store_orders FROM public.orders o WHERE o.store_id = v_locked_store_id;
      SELECT COUNT(*) INTO v_retained_service_trials FROM public.service_trials st WHERE st.store_id = v_locked_store_id;
    END IF;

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
           AND v_locked_store_owner_id IS NOT DISTINCT FROM v_site.user_id
      THEN pg_catalog.lower(v_site.user_id::TEXT || '/' || v_exclusive_store_id::TEXT || '/')
      ELSE NULL
    END;
    v_owner_matches_store := (
      v_site.user_id IS NOT NULL
      AND v_locked_store_id IS NOT NULL
      AND v_locked_store_owner_id IS NOT DISTINCT FROM v_site.user_id
    );
    v_locked_store_prod_prefix_lower := CASE
      WHEN v_owner_matches_store THEN
        pg_catalog.lower(v_site.user_id::TEXT || '/' || v_locked_store_id::TEXT || '/products/')
      ELSE NULL
    END;
    v_locked_store_prefix_lower := CASE
      WHEN v_owner_matches_store THEN
        pg_catalog.lower(v_site.user_id::TEXT || '/' || v_locked_store_id::TEXT || '/')
      ELSE NULL
    END;
    v_locked_store_blog_prefix_lower := CASE
      WHEN v_owner_matches_store THEN
        pg_catalog.lower(v_site.user_id::TEXT || '/' || v_locked_store_id::TEXT || '/blog/')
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

    -- Collect candidate & uncertain refs from exclusive deleted store (logo_url, banner_url)
    IF v_exclusive_store_id IS NOT NULL THEN
      IF NULLIF(pg_catalog.btrim(COALESCE(v_locked_store_logo_url, '')), '') IS NOT NULL THEN
        v_rel_storage_path := public.extract_website_asset_path(v_locked_store_logo_url);
        IF v_rel_storage_path IS NOT NULL THEN
          v_candidate_module_paths := pg_catalog.array_append(v_candidate_module_paths, v_rel_storage_path);
        ELSIF public.is_supabase_storage_url_or_path(v_locked_store_logo_url) THEN
          IF NOT (v_manual_review_paths @> pg_catalog.jsonb_build_array(pg_catalog.btrim(v_locked_store_logo_url))) THEN
            v_manual_review_paths := v_manual_review_paths || pg_catalog.jsonb_build_array(pg_catalog.btrim(v_locked_store_logo_url));
          END IF;
        END IF;
      END IF;
      IF NULLIF(pg_catalog.btrim(COALESCE(v_locked_store_banner_url, '')), '') IS NOT NULL THEN
        v_rel_storage_path := public.extract_website_asset_path(v_locked_store_banner_url);
        IF v_rel_storage_path IS NOT NULL THEN
          v_candidate_module_paths := pg_catalog.array_append(v_candidate_module_paths, v_rel_storage_path);
        ELSIF public.is_supabase_storage_url_or_path(v_locked_store_banner_url) THEN
          IF NOT (v_manual_review_paths @> pg_catalog.jsonb_build_array(pg_catalog.btrim(v_locked_store_banner_url))) THEN
            v_manual_review_paths := v_manual_review_paths || pg_catalog.jsonb_build_array(pg_catalog.btrim(v_locked_store_banner_url));
          END IF;
        END IF;
      END IF;
    END IF;

    -- Collect candidate & uncertain refs from website_blog_posts
    IF pg_catalog.to_regclass('public.website_blog_posts') IS NOT NULL THEN
      EXECUTE $sql$
        SELECT COALESCE(pg_catalog.array_agg(DISTINCT p), ARRAY[]::TEXT[])
        FROM public.website_blog_posts bp
        CROSS JOIN LATERAL pg_catalog.unnest(
          pg_catalog.array_cat(
            CASE
              WHEN public.extract_website_asset_path(pg_catalog.to_jsonb(bp)->>'cover_image_url') IS NOT NULL
              THEN ARRAY[public.extract_website_asset_path(pg_catalog.to_jsonb(bp)->>'cover_image_url')]
              ELSE ARRAY[]::TEXT[]
            END,
            pg_catalog.array_cat(
              public.extract_text_website_asset_paths(pg_catalog.to_jsonb(bp)->>'content'),
              public.extract_text_website_asset_paths(pg_catalog.to_jsonb(bp)->>'excerpt')
            )
          )
        ) AS p
        WHERE bp.website_id = $1
      $sql$ INTO v_extra_paths USING p_website_id;
      v_candidate_blog_paths := COALESCE(v_extra_paths, ARRAY[]::TEXT[]);
      v_candidate_module_paths := pg_catalog.array_cat(v_candidate_module_paths, COALESCE(v_extra_paths, ARRAY[]::TEXT[]));

      EXECUTE $sql$
        SELECT COALESCE(pg_catalog.array_agg(DISTINCT u), ARRAY[]::TEXT[])
        FROM public.website_blog_posts bp
        CROSS JOIN LATERAL pg_catalog.unnest(
          pg_catalog.array_cat(
            CASE WHEN public.is_supabase_storage_url_or_path(pg_catalog.to_jsonb(bp)->>'cover_image_url')
                  AND public.extract_website_asset_path(pg_catalog.to_jsonb(bp)->>'cover_image_url') IS NULL
                 THEN ARRAY[pg_catalog.btrim(pg_catalog.to_jsonb(bp)->>'cover_image_url')]
                 ELSE ARRAY[]::TEXT[] END,
            pg_catalog.array_cat(
              public.extract_text_uncertain_storage_refs(pg_catalog.to_jsonb(bp)->>'content'),
              public.extract_text_uncertain_storage_refs(pg_catalog.to_jsonb(bp)->>'excerpt')
            )
          )
        ) AS u
        WHERE bp.website_id = $1
      $sql$ INTO v_extra_uncertain USING p_website_id;
      FOREACH v_uncertain_raw IN ARRAY COALESCE(v_extra_uncertain, ARRAY[]::TEXT[]) LOOP
        IF NOT (v_manual_review_paths @> pg_catalog.jsonb_build_array(v_uncertain_raw)) THEN
          v_manual_review_paths := v_manual_review_paths || pg_catalog.jsonb_build_array(v_uncertain_raw);
        END IF;
      END LOOP;
    END IF;

    -- Collect candidate & uncertain refs from product_categories
    IF pg_catalog.to_regclass('public.product_categories') IS NOT NULL THEN
      EXECUTE $sql$
        SELECT COALESCE(pg_catalog.array_agg(DISTINCT public.extract_website_asset_path(pg_catalog.to_jsonb(pc)->>'image_url')), ARRAY[]::TEXT[])
        FROM public.product_categories pc
        WHERE (pc.website_id = $1 OR ($2 IS NOT NULL AND pc.store_id = $2))
          AND public.extract_website_asset_path(pg_catalog.to_jsonb(pc)->>'image_url') IS NOT NULL
      $sql$ INTO v_extra_paths USING p_website_id, v_exclusive_store_id;
      v_candidate_category_paths := COALESCE(v_extra_paths, ARRAY[]::TEXT[]);
      v_candidate_module_paths := pg_catalog.array_cat(v_candidate_module_paths, COALESCE(v_extra_paths, ARRAY[]::TEXT[]));

      EXECUTE $sql$
        SELECT COALESCE(pg_catalog.array_agg(DISTINCT pg_catalog.btrim(pg_catalog.to_jsonb(pc)->>'image_url')), ARRAY[]::TEXT[])
        FROM public.product_categories pc
        WHERE (pc.website_id = $1 OR ($2 IS NOT NULL AND pc.store_id = $2))
          AND public.is_supabase_storage_url_or_path(pg_catalog.to_jsonb(pc)->>'image_url')
          AND public.extract_website_asset_path(pg_catalog.to_jsonb(pc)->>'image_url') IS NULL
      $sql$ INTO v_extra_uncertain USING p_website_id, v_exclusive_store_id;
      FOREACH v_uncertain_raw IN ARRAY COALESCE(v_extra_uncertain, ARRAY[]::TEXT[]) LOOP
        IF NOT (v_manual_review_paths @> pg_catalog.jsonb_build_array(v_uncertain_raw)) THEN
          v_manual_review_paths := v_manual_review_paths || pg_catalog.jsonb_build_array(v_uncertain_raw);
        END IF;
      END LOOP;
    END IF;

    -- Collect candidate & uncertain refs from business_module_records
    IF pg_catalog.to_regclass('public.business_module_records') IS NOT NULL THEN
      EXECUTE $sql$
        SELECT COALESCE(pg_catalog.array_agg(DISTINCT p), ARRAY[]::TEXT[])
        FROM public.business_module_records bm
        CROSS JOIN LATERAL pg_catalog.unnest(public.jsonb_collect_website_asset_paths(bm.payload)) AS p
        WHERE bm.website_id = $1
      $sql$ INTO v_extra_paths USING p_website_id;
      v_candidate_bmr_paths := COALESCE(v_extra_paths, ARRAY[]::TEXT[]);
      v_candidate_module_paths := pg_catalog.array_cat(v_candidate_module_paths, COALESCE(v_extra_paths, ARRAY[]::TEXT[]));

      EXECUTE $sql$
        SELECT COALESCE(pg_catalog.array_agg(DISTINCT u), ARRAY[]::TEXT[])
        FROM public.business_module_records bm
        CROSS JOIN LATERAL pg_catalog.unnest(public.jsonb_collect_uncertain_storage_refs(bm.payload)) AS u
        WHERE bm.website_id = $1
      $sql$ INTO v_extra_uncertain USING p_website_id;
      FOREACH v_uncertain_raw IN ARRAY COALESCE(v_extra_uncertain, ARRAY[]::TEXT[]) LOOP
        IF NOT (v_manual_review_paths @> pg_catalog.jsonb_build_array(v_uncertain_raw)) THEN
          v_manual_review_paths := v_manual_review_paths || pg_catalog.jsonb_build_array(v_uncertain_raw);
        END IF;
      END LOOP;
    END IF;

    SELECT COALESCE(pg_catalog.array_agg(p_cand ORDER BY pg_catalog.lower(p_cand), p_cand), ARRAY[]::TEXT[])
    INTO v_all_candidate_paths
    FROM (
      SELECT DISTINCT p_cand
      FROM pg_catalog.unnest(
        pg_catalog.array_cat(
          pg_catalog.array_cat(COALESCE(v_candidate_prod_paths, ARRAY[]::TEXT[]), COALESCE(v_candidate_site_paths, ARRAY[]::TEXT[])),
          COALESCE(v_candidate_module_paths, ARRAY[]::TEXT[])
        )
      ) AS p_cand
      WHERE NULLIF(pg_catalog.btrim(COALESCE(p_cand, '')), '') IS NOT NULL
    ) uniq_cands;

    IF COALESCE(pg_catalog.array_length(v_all_candidate_paths, 1), 0) > 0 THEN
      FOR v_lock_rec IN
        SELECT t.lock_key, t.path_lower
        FROM (
          SELECT DISTINCT
            pg_catalog.lower(p) AS path_lower,
            pg_catalog.hashtextextended('storage_path:' || pg_catalog.lower(p), 0) AS lock_key
          FROM pg_catalog.unnest(v_all_candidate_paths) AS p
          WHERE NULLIF(pg_catalog.btrim(COALESCE(p, '')), '') IS NOT NULL
        ) AS t
        ORDER BY t.lock_key, t.path_lower COLLATE "C"
      LOOP
        PERFORM pg_catalog.pg_advisory_xact_lock(v_lock_rec.lock_key);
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
          OR (
            v_locked_store_prefix_lower IS NOT NULL
            AND pg_catalog.strpos(v_rel_storage_path, '..') = 0
            AND pg_catalog.strpos(v_rel_storage_path, '\') = 0
            AND v_rel_lower LIKE (v_locked_store_prefix_lower || '%')
            AND (
              (
                pg_catalog.split_part(v_rel_lower, '/', 3) IN ('logos', 'heroes', 'banners', 'products', 'sections')
                AND (
                  v_rel_storage_path = ANY(v_candidate_site_paths)
                  OR v_rel_storage_path = ANY(v_candidate_prod_paths)
                  OR v_rel_storage_path = ANY(v_candidate_bmr_paths)
                )
              )
              OR (
                pg_catalog.split_part(v_rel_lower, '/', 3) = 'categories'
                AND (
                  v_rel_storage_path = ANY(v_candidate_site_paths)
                  OR v_rel_storage_path = ANY(v_candidate_category_paths)
                  OR v_rel_storage_path = ANY(v_candidate_bmr_paths)
                )
              )
              OR (
                pg_catalog.split_part(v_rel_lower, '/', 3) = 'blog'
                AND (
                  v_rel_storage_path = ANY(v_candidate_site_paths)
                  OR v_rel_storage_path = ANY(v_candidate_blog_paths)
                  OR v_rel_storage_path = ANY(v_candidate_bmr_paths)
                )
              )
            )
          )
        ) THEN
          IF v_locked_store_prefix_lower IS NOT NULL
             AND v_exclusive_store_id IS NULL
             AND pg_catalog.strpos(v_rel_storage_path, '..') = 0
             AND pg_catalog.strpos(v_rel_storage_path, '\') = 0
             AND v_rel_lower LIKE (v_locked_store_prefix_lower || '%') THEN
            v_rel_folder := pg_catalog.split_part(v_rel_lower, '/', 3);
            IF (
              (v_rel_folder IN ('logos', 'heroes', 'banners', 'products', 'sections')
                AND (v_rel_storage_path = ANY(v_candidate_site_paths) OR v_rel_storage_path = ANY(v_candidate_prod_paths) OR v_rel_storage_path = ANY(v_candidate_bmr_paths)))
              OR (v_rel_folder = 'categories'
                AND (v_rel_storage_path = ANY(v_candidate_site_paths) OR v_rel_storage_path = ANY(v_candidate_category_paths) OR v_rel_storage_path = ANY(v_candidate_bmr_paths)))
              OR (v_rel_folder = 'blog'
                AND (v_rel_storage_path = ANY(v_candidate_site_paths) OR v_rel_storage_path = ANY(v_candidate_blog_paths) OR v_rel_storage_path = ANY(v_candidate_bmr_paths)))
            ) THEN
              IF NOT (v_rel_storage_path = ANY(v_proven_site_store_asset_paths)) THEN
                v_proven_site_store_asset_paths := pg_catalog.array_append(v_proven_site_store_asset_paths, v_rel_storage_path);
              END IF;
              IF v_rel_folder = 'blog' AND NOT (v_rel_storage_path = ANY(v_proven_site_store_blog_paths)) THEN
                v_proven_site_store_blog_paths := pg_catalog.array_append(v_proven_site_store_blog_paths, v_rel_storage_path);
              END IF;
            END IF;
          END IF;
          v_cleanup_object_paths := v_cleanup_object_paths || pg_catalog.jsonb_build_array(v_rel_storage_path);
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
          IF NOT (v_manual_review_paths @> pg_catalog.jsonb_build_array(v_rel_storage_path)) THEN
            v_manual_review_paths := v_manual_review_paths || pg_catalog.jsonb_build_array(v_rel_storage_path);
          END IF;
        END IF;
      END LOOP;
    END IF;

    IF pg_catalog.jsonb_array_length(v_cleanup_object_paths) > 0 THEN
      v_filtered_cleanup_paths := '[]'::jsonb;
      FOR v_cleanup_item IN
        SELECT pg_catalog.jsonb_array_elements_text(v_cleanup_object_paths)
      LOOP
        SELECT EXISTS (
          SELECT 1
          FROM public.storage_deletion_reservations r
          WHERE r.object_path_lower = pg_catalog.lower(v_cleanup_item)
            AND r.status IN ('reserved', 'failed', 'manual_review', 'referenced_aborted', 'deleted')
        ) INTO v_has_res_conflict;

        IF v_has_res_conflict THEN
          v_proven_site_store_blog_paths := COALESCE(pg_catalog.array_remove(v_proven_site_store_blog_paths, v_cleanup_item), ARRAY[]::TEXT[]);
          v_proven_site_store_asset_paths := COALESCE(pg_catalog.array_remove(v_proven_site_store_asset_paths, v_cleanup_item), ARRAY[]::TEXT[]);
          IF NOT (v_manual_review_paths @> pg_catalog.jsonb_build_array(v_cleanup_item)) THEN
            v_manual_review_paths := v_manual_review_paths || pg_catalog.jsonb_build_array(v_cleanup_item);
          END IF;
        ELSE
          v_filtered_cleanup_paths := v_filtered_cleanup_paths || pg_catalog.jsonb_build_array(v_cleanup_item);
        END IF;
      END LOOP;
      v_cleanup_object_paths := v_filtered_cleanup_paths;
    END IF;

    -- Schema drift audit: detect unknown tables referencing website_id/store_id/media URLs
    v_uninventoried_tables := public.admin_detect_uninventoried_erasure_tables();

    v_manual_review_required := (
      pg_catalog.jsonb_array_length(v_manual_review_paths) > 0
      OR pg_catalog.jsonb_array_length(v_uninventoried_tables) > 0
    );
    v_initial_cleanup_status := CASE
      WHEN v_manual_review_required AND pg_catalog.jsonb_array_length(v_cleanup_object_paths) = 0
      THEN 'manual_review_required'
      ELSE 'pending'
    END;

    -- Dependency-ordered erasure across ALL website-owned tables
    IF pg_catalog.to_regclass('public.product_category_assignments') IS NOT NULL THEN
      EXECUTE $sql$
        DELETE FROM public.product_category_assignments pca
        WHERE pca.website_id = $1
           OR ($2 IS NOT NULL AND pca.store_id = $2)
           OR (COALESCE(pg_catalog.array_length($3, 1), 0) > 0 AND pca.product_id = ANY($3))
      $sql$ USING p_website_id, v_exclusive_store_id, v_all_deleted_product_ids;
      GET DIAGNOSTICS v_deleted_category_assignments = ROW_COUNT;
    END IF;

    IF pg_catalog.to_regclass('public.business_module_records') IS NOT NULL THEN
      EXECUTE 'DELETE FROM public.business_module_records WHERE website_id = $1'
      USING p_website_id;
      GET DIAGNOSTICS v_deleted_business_modules = ROW_COUNT;
    END IF;

    IF pg_catalog.to_regclass('public.website_blog_posts') IS NOT NULL THEN
      EXECUTE 'DELETE FROM public.website_blog_posts WHERE website_id = $1'
      USING p_website_id;
      GET DIAGNOSTICS v_deleted_blog_posts = ROW_COUNT;
    END IF;

    IF pg_catalog.to_regclass('public.merchant_checkout_settings') IS NOT NULL THEN
      EXECUTE $sql$
        DELETE FROM public.merchant_checkout_settings mcs
        WHERE mcs.website_id = $1
           OR ($2 IS NOT NULL AND mcs.store_id = $2)
      $sql$ USING p_website_id, v_exclusive_store_id;
      GET DIAGNOSTICS v_deleted_checkout_settings = ROW_COUNT;
    END IF;

    IF pg_catalog.to_regclass('public.merchant_payment_gateway_secrets') IS NOT NULL THEN
      EXECUTE $sql$
        DELETE FROM public.merchant_payment_gateway_secrets mpgs
        WHERE mpgs.website_id = $1
           OR ($2 IS NOT NULL AND mpgs.store_id = $2)
      $sql$ USING p_website_id, v_exclusive_store_id;
      GET DIAGNOSTICS v_deleted_gateway_secrets = ROW_COUNT;
    END IF;

    IF pg_catalog.to_regclass('public.product_categories') IS NOT NULL THEN
      EXECUTE $sql$
        DELETE FROM public.product_categories pc
        WHERE pc.website_id = $1
           OR ($2 IS NOT NULL AND pc.store_id = $2)
      $sql$ USING p_website_id, v_exclusive_store_id;
      GET DIAGNOSTICS v_deleted_categories = ROW_COUNT;
    END IF;

    IF v_exclusive_store_id IS NULL THEN
      IF COALESCE(pg_catalog.array_length(v_preserved_shared_product_ids, 1), 0) > 0 THEN
        UPDATE public.products
        SET website_id = NULL
        WHERE id = ANY(v_preserved_shared_product_ids);
      END IF;

      IF COALESCE(pg_catalog.array_length(v_exclusive_product_ids, 1), 0) > 0 THEN
        SELECT COUNT(*) INTO v_deleted_inventory
        FROM public.inventory_movements im
        WHERE im.product_id = ANY(v_exclusive_product_ids);

        DELETE FROM public.products
        WHERE id = ANY(v_exclusive_product_ids);

        GET DIAGNOSTICS v_deleted_products = ROW_COUNT;
      END IF;
    END IF;

    DELETE FROM public.subscribed_websites WHERE id = p_website_id;

    IF v_exclusive_store_id IS NOT NULL THEN
      UPDATE public.profiles pr
      SET
        store_id = (
          SELECT s2.id FROM public.stores s2
          WHERE s2.owner_id = pr.id
            AND s2.id <> v_exclusive_store_id
          ORDER BY s2.created_at DESC, s2.id DESC
          LIMIT 1
        ),
        updated_at = NOW()
      WHERE pr.store_id = v_exclusive_store_id;

      DELETE FROM public.stores WHERE id = v_exclusive_store_id;
    END IF;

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

    v_deleted_counts_json := jsonb_build_object(
      'products', v_deleted_products,
      'inventoryMovements', v_deleted_inventory,
      'customers', v_deleted_customers,
      'orders', v_deleted_orders,
      'storeMembers', v_deleted_members,
      'blogPosts', v_deleted_blog_posts,
      'businessModuleRecords', v_deleted_business_modules,
      'productCategories', v_deleted_categories,
      'productCategoryAssignments', v_deleted_category_assignments,
      'merchantCheckoutSettings', v_deleted_checkout_settings,
      'merchantPaymentGatewaySecrets', v_deleted_gateway_secrets
    );
    v_retained_counts_json := jsonb_build_object(
      'paymentRequests', v_retained_payment_requests,
      'lifecycleAuditLogs', 1,
      'serviceTrials', v_retained_service_trials,
      'preservedStoreOrders', v_retained_store_orders
    );
    -- Record non-sensitive provenance for manual-review paths so future diagnostics/reverify never lose origin
    IF pg_catalog.jsonb_array_length(v_manual_review_paths) > 0 THEN
      FOR v_prov_item IN
        SELECT pg_catalog.jsonb_array_elements_text(v_manual_review_paths)
      LOOP
        v_prov_norm := public.extract_website_asset_path(v_prov_item);
        v_prov_lower := pg_catalog.lower(COALESCE(v_prov_norm, pg_catalog.btrim(v_prov_item)));
        v_prov_seg1 := CASE WHEN v_prov_norm IS NOT NULL THEN pg_catalog.split_part(v_prov_norm, '/', 1) ELSE NULL END;
        v_prov_seg2 := CASE WHEN v_prov_norm IS NOT NULL THEN pg_catalog.split_part(v_prov_norm, '/', 2) ELSE NULL END;
        v_prov_sources := ARRAY[]::TEXT[];
        IF v_prov_norm IS NOT NULL AND v_prov_norm = ANY(v_candidate_site_paths) THEN
          v_prov_sources := pg_catalog.array_append(v_prov_sources, 'subscribed_websites.config');
        END IF;
        IF v_prov_norm IS NOT NULL AND v_prov_norm = ANY(v_candidate_blog_paths) THEN
          v_prov_sources := pg_catalog.array_append(v_prov_sources, 'website_blog_posts');
        END IF;
        IF v_prov_norm IS NOT NULL AND v_prov_norm = ANY(v_candidate_prod_paths) THEN
          v_prov_sources := pg_catalog.array_append(v_prov_sources, 'products');
        END IF;
        IF v_prov_norm IS NOT NULL AND v_prov_norm = ANY(v_candidate_category_paths) THEN
          v_prov_sources := pg_catalog.array_append(v_prov_sources, 'product_categories');
        END IF;
        IF v_prov_norm IS NOT NULL AND v_prov_norm = ANY(v_candidate_bmr_paths) THEN
          v_prov_sources := pg_catalog.array_append(v_prov_sources, 'business_module_records');
        END IF;
        v_path_provenance := v_path_provenance || pg_catalog.jsonb_build_object(
          v_prov_lower,
          pg_catalog.jsonb_build_object(
            'sourceTables', pg_catalog.to_jsonb(v_prov_sources),
            'pathOwnerId', CASE WHEN v_prov_seg1 ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN v_prov_seg1 ELSE NULL END,
            'pathScopeId', CASE WHEN v_prov_seg2 ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' OR pg_catalog.lower(COALESCE(v_prov_seg2, '')) = 'general' THEN v_prov_seg2 ELSE NULL END,
            'pathOwnerMatchesSiteOwner', (v_site.user_id IS NOT NULL AND v_prov_seg1 IS NOT NULL AND pg_catalog.lower(v_prov_seg1) = pg_catalog.lower(v_site.user_id::TEXT)),
            'scopeMatchesWebsite', (v_prov_seg2 IS NOT NULL AND pg_catalog.lower(v_prov_seg2) = pg_catalog.lower(p_website_id::TEXT)),
            'scopeMatchesExclusiveStore', (v_exclusive_store_id IS NOT NULL AND v_prov_seg2 IS NOT NULL AND pg_catalog.lower(v_prov_seg2) = pg_catalog.lower(v_exclusive_store_id::TEXT)),
            'scopeMatchesPreservedStore', (v_exclusive_store_id IS NULL AND v_locked_store_id IS NOT NULL AND v_prov_seg2 IS NOT NULL AND pg_catalog.lower(v_prov_seg2) = pg_catalog.lower(v_locked_store_id::TEXT)),
            'recordedAt', NOW()
          )
        );
      END LOOP;
    END IF;

    v_erasure_metadata := jsonb_build_object(
      'deletedCounts', v_deleted_counts_json,
      'retainedCounts', v_retained_counts_json,
      'uninventoriedTables', v_uninventoried_tables,
      'deletedWebsiteProvenBlogPaths', pg_catalog.to_jsonb(COALESCE(v_proven_site_store_blog_paths, ARRAY[]::TEXT[])),
      'deletedWebsiteProvenStoreAssetPaths', pg_catalog.to_jsonb(COALESCE(v_proven_site_store_asset_paths, ARRAY[]::TEXT[])),
      'pathProvenance', v_path_provenance
    );

    IF v_site.user_id IS NOT NULL OR v_manual_review_required THEN
      IF v_site.user_id IS NOT NULL THEN
        v_scope_prefixes := jsonb_build_array(v_site.user_id::TEXT || '/' || p_website_id::TEXT);
        IF v_exclusive_store_id IS NOT NULL AND NOT v_is_shared_store AND NOT v_store_preserved THEN
          v_scope_prefixes := v_scope_prefixes || jsonb_build_array(v_site.user_id::TEXT || '/' || v_exclusive_store_id::TEXT);
        END IF;
      ELSE
        v_scope_prefixes := '[]'::jsonb;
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
        cleanup_status,
        erasure_metadata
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
        v_initial_cleanup_status,
        v_erasure_metadata
      )
      RETURNING id INTO v_cleanup_job_id;

      IF v_site.user_id IS NOT NULL AND pg_catalog.jsonb_array_length(v_cleanup_object_paths) > 0 THEN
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
          object_path = CASE
            WHEN public.storage_deletion_reservations.status IN ('reserved', 'failed', 'manual_review', 'referenced_aborted', 'deleted')
              THEN public.storage_deletion_reservations.object_path
            ELSE EXCLUDED.object_path
          END,
          website_id = CASE
            WHEN public.storage_deletion_reservations.status IN ('reserved', 'failed', 'manual_review', 'referenced_aborted', 'deleted')
              THEN public.storage_deletion_reservations.website_id
            ELSE EXCLUDED.website_id
          END,
          owner_user_id = CASE
            WHEN public.storage_deletion_reservations.status IN ('reserved', 'failed', 'manual_review', 'referenced_aborted', 'deleted')
              THEN public.storage_deletion_reservations.owner_user_id
            ELSE EXCLUDED.owner_user_id
          END,
          store_id = CASE
            WHEN public.storage_deletion_reservations.status IN ('reserved', 'failed', 'manual_review', 'referenced_aborted', 'deleted')
              THEN public.storage_deletion_reservations.store_id
            ELSE EXCLUDED.store_id
          END,
          store_preserved = CASE
            WHEN public.storage_deletion_reservations.status IN ('reserved', 'failed', 'manual_review', 'referenced_aborted', 'deleted')
              THEN public.storage_deletion_reservations.store_preserved
            ELSE EXCLUDED.store_preserved
          END,
          status = CASE
            WHEN public.storage_deletion_reservations.status IN ('reserved', 'failed', 'manual_review', 'referenced_aborted', 'deleted')
              THEN public.storage_deletion_reservations.status
            ELSE 'reserved'
          END,
          reserved_at = CASE
            WHEN public.storage_deletion_reservations.status IN ('reserved', 'failed', 'manual_review', 'referenced_aborted', 'deleted')
              THEN public.storage_deletion_reservations.reserved_at
            ELSE NOW()
          END,
          expires_at = CASE
            WHEN public.storage_deletion_reservations.status IN ('reserved', 'failed', 'manual_review', 'referenced_aborted', 'deleted')
              THEN public.storage_deletion_reservations.expires_at
            ELSE NOW() + INTERVAL '15 minutes'
          END,
          updated_at = NOW();
      END IF;
    END IF;

    RETURN jsonb_build_object(
      'success', true,
      'code', 'DELETED',
      'message', CASE
        WHEN v_exclusive_store_id IS NOT NULL THEN
          'Website and all exclusively associated store, product, blog, category, checkout, and module records were permanently deleted.'
        ELSE
          'Website and exclusively associated website products, blog posts, categories, checkout settings, and module records were permanently deleted; shared or merchant dashboard store records were preserved.'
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
      'deletedWebsiteProvenStoreAssetPaths', pg_catalog.to_jsonb(COALESCE(v_proven_site_store_asset_paths, ARRAY[]::TEXT[])),
      'deletedWebsiteProvenBlogPaths', pg_catalog.to_jsonb(COALESCE(v_proven_site_store_blog_paths, ARRAY[]::TEXT[])),
      'preservedReferencedObjectPaths', v_preserved_reference_paths,
      'manualReviewObjectPaths', v_manual_review_paths,
      'manualReviewRequired', v_manual_review_required,
      'deletedSubdomain', v_site_subdomain,
      'ownerUserId', v_site.user_id,
      'storageCleanupJobId', v_cleanup_job_id,
      'cleanupScopePrefixes', v_scope_prefixes,
      'deletedCounts', v_deleted_counts_json,
      'retainedCounts', v_retained_counts_json,
      'uninventoriedTables', v_uninventoried_tables,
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
$function$;

-- ------------------------------------------------------------------------------
-- 2. Upgrade public.admin_get_website_erasure_diagnostics(uuid, uuid)
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_get_website_erasure_diagnostics(
  p_admin_id uuid,
  p_website_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  v_active_role TEXT;
  v_is_service_or_owner BOOLEAN := false;
  v_job RECORD;
  v_audit RECORD;
  v_all_paths TEXT[] := ARRAY[]::TEXT[];
  v_diag_refs JSONB := '[]'::jsonb;
  v_objects JSONB := '[]'::jsonb;
  v_uninventoried JSONB := '[]'::jsonb;
  v_rec RECORD;
  v_path_lower TEXT;
  v_norm_path TEXT;
  v_matching_refs JSONB;
  v_scope_ok BOOLEAN;
  v_res_row RECORD;
  v_has_res BOOLEAN := false;
  v_state TEXT;
  v_reason TEXT;
  v_remediation TEXT;
  v_eligible_reverify BOOLEAN;
  v_seg1 TEXT;
  v_seg2 TEXT;
  v_path_owner_id TEXT;
  v_path_scope_id TEXT;
  v_owner_mismatch BOOLEAN;
  v_proven_blog_match BOOLEAN;
  v_proven_store_asset_match BOOLEAN;
  v_provenance_status TEXT;
BEGIN
  v_active_role := COALESCE(NULLIF(pg_catalog.current_setting('role', true), ''), 'none');
  IF v_active_role IN ('authenticated', 'anon') THEN
    RAISE EXCEPTION 'Access denied: Erasure diagnostics require service_role.';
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
    RAISE EXCEPTION 'Access denied: Erasure diagnostics require verified service_role execution.';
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
    RAISE EXCEPTION 'Only verified primary platform administrators can inspect erasure diagnostics.';
  END IF;

  v_uninventoried := public.admin_detect_uninventoried_erasure_tables();

  SELECT *
  INTO v_job
  FROM public.website_deletion_storage_cleanups w
  WHERE w.website_id = p_website_id;

  IF NOT FOUND THEN
    SELECT *
    INTO v_audit
    FROM public.website_lifecycle_audit_logs al
    WHERE al.website_id = p_website_id
      AND al.action = 'delete'
    ORDER BY al.created_at DESC
    LIMIT 1;

    IF NOT FOUND THEN
      RETURN jsonb_build_object(
        'success', false,
        'code', 'CLEANUP_JOB_NOT_FOUND',
        'message', 'No erasure or deletion audit record found for this website ID.'
      );
    END IF;

    RETURN jsonb_build_object(
      'success', true,
      'auditOnlyRecord', true,
      'job', jsonb_build_object(
        'id', v_audit.id,
        'websiteId', v_audit.website_id,
        'auditLogId', v_audit.id,
        'adminId', v_audit.admin_id,
        'subdomain', '',
        'businessName', COALESCE(v_audit.reason, 'Deleted Website'),
        'cleanupStatus', 'skipped',
        'source', 'audit_log_only',
        'deletedObjectsCount', 0,
        'attemptCount', 0,
        'manualReviewRequired', false,
        'manualReviewPaths', '[]'::jsonb,
        'failedObjectPaths', '[]'::jsonb,
        'deletedObjectPaths', '[]'::jsonb,
        'preservedReferencePaths', '[]'::jsonb,
        'abortedReferencePaths', '[]'::jsonb,
        'postDeleteReferencedPaths', '[]'::jsonb,
        'createdAt', v_audit.created_at
      ),
      'objects', '[]'::jsonb,
      'blockingReferences', '[]'::jsonb,
      'schemaAudit', pg_catalog.jsonb_build_object(
        'uninventoriedTables', v_uninventoried,
        'hasUninventoriedTables', (pg_catalog.jsonb_array_length(v_uninventoried) > 0)
      )
    );
  END IF;

  SELECT COALESCE(pg_catalog.array_agg(DISTINCT p ORDER BY p), ARRAY[]::TEXT[])
  INTO v_all_paths
  FROM (
    SELECT pg_catalog.btrim(x) AS p FROM pg_catalog.jsonb_array_elements_text(COALESCE(v_job.cleanup_object_paths, '[]'::jsonb)) AS x
    UNION
    SELECT pg_catalog.btrim(x) AS p FROM pg_catalog.jsonb_array_elements_text(COALESCE(v_job.deleted_object_paths, '[]'::jsonb)) AS x
    UNION
    SELECT pg_catalog.btrim(x) AS p FROM pg_catalog.jsonb_array_elements_text(COALESCE(v_job.failed_object_paths, '[]'::jsonb)) AS x
    UNION
    SELECT pg_catalog.btrim(x) AS p FROM pg_catalog.jsonb_array_elements_text(COALESCE(v_job.manual_review_paths, '[]'::jsonb)) AS x
    UNION
    SELECT pg_catalog.btrim(x) AS p FROM pg_catalog.jsonb_array_elements_text(COALESCE(v_job.preserved_reference_paths, '[]'::jsonb)) AS x
    UNION
    SELECT pg_catalog.btrim(r.object_path) AS p FROM public.storage_deletion_reservations r WHERE r.website_id = p_website_id
  ) paths
  WHERE NULLIF(p, '') IS NOT NULL;

  -- Check live global references for all normalized paths
  IF COALESCE(pg_catalog.array_length(v_all_paths, 1), 0) > 0 THEN
    v_diag_refs := public.diagnose_storage_path_references(
      ARRAY(
        SELECT DISTINCT COALESCE(public.extract_website_asset_path(p), p)
        FROM pg_catalog.unnest(v_all_paths) AS p
      ),
      p_website_id,
      ARRAY(
        SELECT x::UUID
        FROM pg_catalog.jsonb_array_elements_text(COALESCE(v_job.deleted_product_ids, '[]'::jsonb)) AS x
        WHERE x ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      ),
      v_job.deleted_store_id
    );
  END IF;

  FOR v_rec IN
    SELECT DISTINCT p AS raw_path
    FROM pg_catalog.unnest(v_all_paths) AS p
    ORDER BY p
  LOOP
    v_norm_path := public.extract_website_asset_path(v_rec.raw_path);
    v_path_lower := pg_catalog.lower(COALESCE(v_norm_path, v_rec.raw_path));

    SELECT *
    INTO v_res_row
    FROM public.storage_deletion_reservations r
    WHERE r.object_path_lower = v_path_lower
    LIMIT 1;
    v_has_res := FOUND;

    SELECT COALESCE(pg_catalog.jsonb_agg(ref_obj), '[]'::jsonb)
    INTO v_matching_refs
    FROM pg_catalog.jsonb_array_elements(v_diag_refs) AS ref_obj
    WHERE pg_catalog.lower(COALESCE(ref_obj->>'objectPath', '')) = v_path_lower;

    v_seg1 := CASE WHEN v_norm_path IS NOT NULL THEN pg_catalog.split_part(v_norm_path, '/', 1) ELSE NULL END;
    v_seg2 := CASE WHEN v_norm_path IS NOT NULL THEN pg_catalog.split_part(v_norm_path, '/', 2) ELSE NULL END;
    v_path_owner_id := CASE WHEN v_seg1 ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN pg_catalog.lower(v_seg1) ELSE NULL END;
    v_path_scope_id := CASE WHEN v_seg2 ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' OR pg_catalog.lower(COALESCE(v_seg2, '')) = 'general' THEN pg_catalog.lower(v_seg2) ELSE NULL END;
    v_owner_mismatch := (
      v_path_owner_id IS NOT NULL
      AND v_job.owner_user_id IS NOT NULL
      AND v_path_owner_id <> pg_catalog.lower(v_job.owner_user_id::TEXT)
    );
    v_proven_blog_match := (
      v_job.owner_user_id IS NOT NULL
      AND v_job.preserved_store_id IS NOT NULL
      AND v_norm_path IS NOT NULL
      AND NOT v_owner_mismatch
      AND pg_catalog.strpos(v_norm_path, '..') = 0
      AND pg_catalog.strpos(v_norm_path, '\') = 0
      AND v_path_lower LIKE pg_catalog.lower(v_job.owner_user_id::TEXT || '/' || v_job.preserved_store_id::TEXT || '/blog/%')
      AND (
        EXISTS (
          SELECT 1 FROM pg_catalog.jsonb_array_elements_text(COALESCE(v_job.erasure_metadata->'deletedWebsiteProvenBlogPaths', '[]'::jsonb)) AS bp
          WHERE pg_catalog.lower(bp) = v_path_lower
        )
        OR EXISTS (
          SELECT 1 FROM pg_catalog.jsonb_array_elements_text(COALESCE(v_job.erasure_metadata->'deletedWebsiteProvenStoreAssetPaths', '[]'::jsonb)) AS ap
          WHERE pg_catalog.lower(ap) = v_path_lower
        )
      )
    );
    v_proven_store_asset_match := (
      v_job.owner_user_id IS NOT NULL
      AND v_job.preserved_store_id IS NOT NULL
      AND v_norm_path IS NOT NULL
      AND NOT v_owner_mismatch
      AND pg_catalog.strpos(v_norm_path, '..') = 0
      AND pg_catalog.strpos(v_norm_path, '\') = 0
      AND v_path_lower LIKE pg_catalog.lower(v_job.owner_user_id::TEXT || '/' || v_job.preserved_store_id::TEXT || '/%')
      AND pg_catalog.split_part(v_path_lower, '/', 3) IN ('logos', 'heroes', 'banners', 'products', 'categories', 'sections', 'blog')
      AND EXISTS (
        SELECT 1 FROM pg_catalog.jsonb_array_elements_text(COALESCE(v_job.erasure_metadata->'deletedWebsiteProvenStoreAssetPaths', '[]'::jsonb)) AS ap
        WHERE pg_catalog.lower(ap) = v_path_lower
      )
    );

    v_scope_ok := (
      v_job.owner_user_id IS NOT NULL
      AND v_norm_path IS NOT NULL
      AND NOT v_owner_mismatch
      AND pg_catalog.strpos(v_norm_path, '..') = 0
      AND pg_catalog.strpos(v_norm_path, '\') = 0
      AND (
        v_path_lower LIKE pg_catalog.lower(v_job.owner_user_id::TEXT || '/' || p_website_id::TEXT || '/%')
        OR (
          v_job.deleted_store_id IS NOT NULL
          AND NOT COALESCE(v_job.is_shared_store, false)
          AND NOT COALESCE(v_job.store_preserved, false)
          AND v_path_lower LIKE pg_catalog.lower(v_job.owner_user_id::TEXT || '/' || v_job.deleted_store_id::TEXT || '/%')
        )
        OR v_path_lower LIKE pg_catalog.lower(v_job.owner_user_id::TEXT || '/general/%')
        OR (
          v_job.preserved_store_id IS NOT NULL
          AND v_path_lower LIKE pg_catalog.lower(v_job.owner_user_id::TEXT || '/' || v_job.preserved_store_id::TEXT || '/products/%')
          AND EXISTS (
            SELECT 1 FROM pg_catalog.jsonb_array_elements_text(COALESCE(v_job.cleanup_object_paths, '[]'::jsonb)) AS cp
            WHERE pg_catalog.lower(cp) = v_path_lower
          )
        )
        OR v_proven_blog_match
        OR v_proven_store_asset_match
      )
    );

    v_provenance_status := CASE
      WHEN v_norm_path IS NULL THEN 'non_canonical_bucket'
      WHEN v_owner_mismatch THEN 'cross_owner_mismatch'
      WHEN v_job.owner_user_id IS NOT NULL AND v_path_lower LIKE pg_catalog.lower(v_job.owner_user_id::TEXT || '/' || p_website_id::TEXT || '/%') THEN 'proven_website_asset'
      WHEN v_job.owner_user_id IS NOT NULL AND v_job.deleted_store_id IS NOT NULL AND NOT COALESCE(v_job.is_shared_store, false) AND NOT COALESCE(v_job.store_preserved, false) AND v_path_lower LIKE pg_catalog.lower(v_job.owner_user_id::TEXT || '/' || v_job.deleted_store_id::TEXT || '/%') THEN 'proven_exclusive_store'
      WHEN v_job.owner_user_id IS NOT NULL AND v_job.preserved_store_id IS NOT NULL AND v_path_lower LIKE pg_catalog.lower(v_job.owner_user_id::TEXT || '/' || v_job.preserved_store_id::TEXT || '/products/%') AND EXISTS (SELECT 1 FROM pg_catalog.jsonb_array_elements_text(COALESCE(v_job.cleanup_object_paths, '[]'::jsonb)) AS cp WHERE pg_catalog.lower(cp) = v_path_lower) THEN 'proven_deleted_product'
      WHEN v_proven_blog_match THEN 'proven_preserved_store_blog'
      WHEN v_proven_store_asset_match THEN 'proven_preserved_store_asset'
      WHEN v_job.owner_user_id IS NOT NULL AND v_path_lower LIKE pg_catalog.lower(v_job.owner_user_id::TEXT || '/general/%') THEN 'proven_general_asset'
      WHEN v_job.owner_user_id IS NOT NULL AND v_job.preserved_store_id IS NOT NULL AND v_path_lower LIKE pg_catalog.lower(v_job.owner_user_id::TEXT || '/' || v_job.preserved_store_id::TEXT || '/%') THEN 'preserved_store_unproven'
      ELSE 'unproven_legacy_no_metadata'
    END;

    v_eligible_reverify := false;

    IF v_has_res AND v_res_row.status = 'deleted' THEN
      IF v_res_row.referenced_after_delete_at IS NOT NULL THEN
        v_state := 'post_delete_dangling';
        v_reason := 'Storage object was deleted, but a new DB reference was subsequently detected in table "' || COALESCE(v_res_row.referenced_by_table, 'unknown') || '".';
        v_remediation := 'Remove or replace the dangling image URL in the referencing merchant/order record.';
      ELSE
        v_state := 'deleted';
        v_reason := 'Confirmed deleted from Supabase Storage.';
        v_remediation := 'No action required.';
      END IF;
    ELSIF EXISTS (
      SELECT 1 FROM pg_catalog.jsonb_array_elements_text(COALESCE(v_job.deleted_object_paths, '[]'::jsonb)) AS dp
      WHERE pg_catalog.lower(dp) = v_path_lower
    ) THEN
      v_state := 'deleted';
      v_reason := 'Recorded as deleted during Storage cleanup.';
      v_remediation := 'No action required.';
    ELSIF EXISTS (
      SELECT 1 FROM pg_catalog.jsonb_array_elements_text(COALESCE(v_job.preserved_reference_paths, '[]'::jsonb)) AS pp
      WHERE pg_catalog.lower(pp) = v_path_lower
    ) OR pg_catalog.jsonb_array_length(v_matching_refs) > 0 THEN
      IF v_has_res AND v_res_row.status = 'referenced_aborted' THEN
        v_state := 'aborted_conflict';
        v_reason := COALESCE(v_res_row.aborted_reason, 'Deletion aborted because a live/concurrent DB reference exists.');
        v_eligible_reverify := (v_scope_ok AND pg_catalog.jsonb_array_length(v_matching_refs) = 0);
      ELSE
        v_state := 'retained_reference';
        v_reason := CASE
          WHEN pg_catalog.jsonb_array_length(v_matching_refs) > 0
          THEN 'Preserved safely because surviving database record(s) actively reference this asset.'
          ELSE 'Preserved in cleanup job as a referenced/shared asset.'
        END;
        v_eligible_reverify := (v_scope_ok AND pg_catalog.jsonb_array_length(v_matching_refs) = 0);
      END IF;
      v_remediation := CASE
        WHEN pg_catalog.jsonb_array_length(v_matching_refs) > 0
        THEN 'Keep preserved while referenced, or remove/update the listed surviving DB reference(s) first and request fresh verification.'
        ELSE 'Surviving DB references are now 0. Request fresh verification if this path should be removed.'
      END;
    ELSIF (
      (v_has_res AND v_res_row.status = 'manual_review')
      OR EXISTS (
        SELECT 1 FROM pg_catalog.jsonb_array_elements_text(COALESCE(v_job.manual_review_paths, '[]'::jsonb)) AS mp
        WHERE pg_catalog.lower(mp) = v_path_lower
      )
    ) THEN
      v_state := 'manual_review';
      IF v_job.owner_user_id IS NULL THEN
        v_reason := 'Owner user ID was missing on this deleted website record; exclusive ownership cannot be established automatically.';
        v_remediation := 'Object preserved intentionally. Verify Storage bucket ownership externally before manual removal.';
      ELSIF v_norm_path IS NULL THEN
        v_reason := 'Reference points outside the canonical website-assets bucket or uses an unrecognized URL format.';
        v_remediation := 'Object preserved intentionally. Inspect the non-canonical bucket/URL in Supabase Storage directly.';
      ELSIF NOT v_scope_ok THEN
        v_reason := CASE
          WHEN v_owner_mismatch
          THEN 'Storage path owner (' || COALESCE(v_path_owner_id, 'unknown') || ') does not match deleted website owner (' || v_job.owner_user_id::TEXT || '). Cross-owner objects cannot be auto-deleted.'
          WHEN v_provenance_status = 'preserved_store_unproven'
          THEN 'Object resides under preserved store directory (' || v_job.preserved_store_id::TEXT || ') without recorded deleted-website provenance.'
          WHEN NOT v_has_res
          THEN 'Legacy unreserved object has no storage_deletion_reservations row and no provable deleted-website provenance metadata.'
          ELSE 'Object path prefix does not match deleted website ID (' || p_website_id::TEXT || ') or an exclusively deleted store.'
        END;
        v_remediation := CASE
          WHEN v_owner_mismatch
          THEN 'Object preserved intentionally. Externally verify the uploader account and any surviving references before separate operator action.'
          ELSE 'Object preserved to prevent deleting shared, merchant-store, or cross-tenant data.'
        END;
      ELSIF v_has_res AND NULLIF(pg_catalog.btrim(COALESCE(v_res_row.aborted_reason, '')), '') IS NOT NULL THEN
        v_reason := v_res_row.aborted_reason;
        v_eligible_reverify := (v_res_row.website_id = p_website_id AND pg_catalog.jsonb_array_length(v_matching_refs) = 0);
        v_remediation := 'Zero live DB references remain and exclusive ownership matches this deleted website. Use Request Fresh Verification & Retry Cleanup.';
      ELSE
        v_reason := 'Held for operator review following ambiguous pre-delete state or verification hold.';
        v_eligible_reverify := ((NOT v_has_res OR v_res_row.website_id = p_website_id) AND pg_catalog.jsonb_array_length(v_matching_refs) = 0);
        v_remediation := CASE
          WHEN v_eligible_reverify
          THEN 'Zero live DB references remain and exclusive ownership is established. Request fresh verification to retry cleanup safely.'
          ELSE 'Inspect blocking records or scope conflict before retrying.'
        END;
      END IF;
    ELSIF (
      (v_has_res AND v_res_row.status = 'failed')
      OR EXISTS (
        SELECT 1 FROM pg_catalog.jsonb_array_elements_text(COALESCE(v_job.failed_object_paths, '[]'::jsonb)) AS fp
        WHERE pg_catalog.lower(fp) = v_path_lower
      )
    ) THEN
      v_state := 'failed';
      v_reason := COALESCE(NULLIF(pg_catalog.btrim(v_res_row.aborted_reason), ''), v_job.last_error, 'Storage deletion returned unconfirmed or error status.');
      v_eligible_reverify := (v_scope_ok AND pg_catalog.jsonb_array_length(v_matching_refs) = 0);
      v_remediation := 'Request fresh verification & retry cleanup (if the Storage object is already absent, verification will confirm 404 safely).';
    ELSE
      v_state := 'pending_retry';
      v_reason := CASE
        WHEN v_has_res AND v_res_row.status = 'reserved' AND v_res_row.verification_token IS NOT NULL AND v_res_row.expires_at > NOW()
        THEN 'Active worker deletion lease is currently in progress (expires ' || v_res_row.expires_at::TEXT || ').'
        ELSE 'Queued for verified Storage deletion.'
      END;
      v_remediation := 'Run Retry Cleanup to process this verified path.';
    END IF;

    v_objects := v_objects || pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object(
        'objectPath', v_rec.raw_path,
        'normalizedPath', v_norm_path,
        'bucket', CASE WHEN v_norm_path IS NOT NULL THEN 'website-assets' ELSE 'external_or_unknown' END,
        'state', v_state,
        'ownershipProven', v_scope_ok,
        'eligibleForFreshVerification', v_eligible_reverify,
        'reservationStatus', CASE WHEN v_has_res THEN v_res_row.status ELSE NULL END,
        'reservationWebsiteId', CASE WHEN v_has_res THEN v_res_row.website_id ELSE NULL END,
        'leaseExpiresAt', CASE WHEN v_has_res THEN v_res_row.expires_at ELSE NULL END,
        'hasReservation', v_has_res,
        'legacyUnreserved', (NOT v_has_res AND v_state IN ('manual_review', 'failed', 'pending_retry')),
        'pathOwnerId', v_path_owner_id,
        'pathScopeId', v_path_scope_id,
        'ownerMismatch', v_owner_mismatch,
        'provenanceStatus', v_provenance_status,
        'verificationTokenIssued', CASE WHEN v_has_res THEN (v_res_row.verification_token IS NOT NULL) ELSE false END,
        'reason', v_reason,
        'remediation', v_remediation,
        'blockingReferences', v_matching_refs
      )
    );
  END LOOP;

  RETURN jsonb_build_object(
    'success', true,
    'auditOnlyRecord', false,
    'job', jsonb_build_object(
      'id', v_job.id,
      'websiteId', v_job.website_id,
      'auditLogId', v_job.audit_log_id,
      'ownerUserId', v_job.owner_user_id,
      'deletedStoreId', v_job.deleted_store_id,
      'preservedStoreId', v_job.preserved_store_id,
      'isSharedStore', v_job.is_shared_store,
      'storePreserved', v_job.store_preserved,
      'storePreservationReasons', v_job.store_preservation_reasons,
      'subdomain', v_job.subdomain,
      'businessName', v_job.business_name,
      'cleanupScopePrefixes', v_job.cleanup_scope_prefixes,
      'cleanupObjectPaths', v_job.cleanup_object_paths,
      'preservedReferencePaths', v_job.preserved_reference_paths,
      'manualReviewPaths', v_job.manual_review_paths,
      'manualReviewRequired', v_job.manual_review_required,
      'deletedProductIds', v_job.deleted_product_ids,
      'deletedObjectPaths', v_job.deleted_object_paths,
      'failedObjectPaths', v_job.failed_object_paths,
      'cleanupStatus', v_job.cleanup_status,
      'deletedObjectsCount', v_job.deleted_objects_count,
      'attemptCount', v_job.attempt_count,
      'lastError', v_job.last_error,
      'lastAttemptAt', v_job.last_attempt_at,
      'completedAt', v_job.completed_at,
      'createdAt', v_job.created_at,
      'erasureMetadata', COALESCE(v_job.erasure_metadata, '{}'::jsonb)
    ),
    'objects', v_objects,
    'blockingReferences', v_diag_refs,
    'schemaAudit', pg_catalog.jsonb_build_object(
      'uninventoriedTables', v_uninventoried,
      'hasUninventoriedTables', (pg_catalog.jsonb_array_length(v_uninventoried) > 0)
    )
  );
END;
$function$;

-- ------------------------------------------------------------------------------
-- 3. Upgrade public.admin_reverify_website_erasure_paths(uuid, uuid, jsonb, text)
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_reverify_website_erasure_paths(
  p_admin_id uuid,
  p_website_id uuid,
  p_object_paths jsonb DEFAULT NULL::jsonb,
  p_reason text DEFAULT 'Fresh ownership and reference verification requested by administrator'::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  v_active_role TEXT;
  v_is_service_or_owner BOOLEAN := false;
  v_clean_reason TEXT := COALESCE(NULLIF(pg_catalog.btrim(COALESCE(p_reason, '')), ''), 'Fresh ownership and reference verification requested by administrator');
  v_job RECORD;
  v_target_paths TEXT[];
  v_lock_rec RECORD;
  v_diag_refs JSONB := '[]'::jsonb;
  v_norm_path TEXT;
  v_path_lower TEXT;
  v_scope_ok BOOLEAN;
  v_seg1 TEXT;
  v_seg2 TEXT;
  v_path_owner_id TEXT;
  v_owner_mismatch BOOLEAN;
  v_proven_blog_match BOOLEAN;
  v_proven_store_asset_match BOOLEAN;
  v_res_row RECORD;
  v_has_res BOOLEAN := false;
  v_ref_count INTEGER := 0;
  v_reverified_paths TEXT[] := ARRAY[]::TEXT[];
  v_already_deleted_cleaned TEXT[] := ARRAY[]::TEXT[];
  v_still_blocked JSONB := '[]'::jsonb;
  v_next_cleanup JSONB;
  v_next_failed JSONB;
  v_next_manual JSONB := '[]'::jsonb;
  v_next_deleted JSONB;
  v_next_status TEXT;
  v_manual_item TEXT;
  v_manual_item_lower TEXT;
  v_cand TEXT;
BEGIN
  v_active_role := COALESCE(NULLIF(pg_catalog.current_setting('role', true), ''), 'none');
  IF v_active_role IN ('authenticated', 'anon') THEN
    RAISE EXCEPTION 'Access denied: Erasure re-verification requires service_role.';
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
    RAISE EXCEPTION 'Access denied: Erasure re-verification requires verified service_role execution.';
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
    RAISE EXCEPTION 'Only verified primary platform administrators can request fresh erasure verification.';
  END IF;

  IF p_website_id IS NULL THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'INVALID_WEBSITE_ID',
      'message', 'Website ID is required.'
    );
  END IF;

  -- Tier 1 Lock
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('website_cleanup:' || p_website_id::TEXT, 0)
  );

  SELECT *
  INTO v_job
  FROM public.website_deletion_storage_cleanups
  WHERE website_id = p_website_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'CLEANUP_JOB_NOT_FOUND',
      'message', 'No storage cleanup job was found for this website ID.'
    );
  END IF;

  IF p_object_paths IS NOT NULL AND pg_catalog.jsonb_typeof(p_object_paths) = 'array' AND pg_catalog.jsonb_array_length(p_object_paths) > 0 THEN
    SELECT COALESCE(pg_catalog.array_agg(DISTINCT p ORDER BY p), ARRAY[]::TEXT[])
    INTO v_target_paths
    FROM (
      SELECT pg_catalog.btrim(elem) AS p
      FROM pg_catalog.jsonb_array_elements_text(p_object_paths) AS elem
      WHERE NULLIF(pg_catalog.btrim(elem), '') IS NOT NULL
    ) s;
  ELSE
    SELECT COALESCE(pg_catalog.array_agg(DISTINCT p ORDER BY p), ARRAY[]::TEXT[])
    INTO v_target_paths
    FROM (
      SELECT pg_catalog.btrim(x) AS p FROM pg_catalog.jsonb_array_elements_text(COALESCE(v_job.manual_review_paths, '[]'::jsonb)) AS x
      UNION
      SELECT pg_catalog.btrim(x) AS p FROM pg_catalog.jsonb_array_elements_text(COALESCE(v_job.failed_object_paths, '[]'::jsonb)) AS x
      UNION
      SELECT pg_catalog.btrim(r.object_path) AS p
      FROM public.storage_deletion_reservations r
      WHERE r.website_id = p_website_id
        AND r.status IN ('failed', 'manual_review', 'referenced_aborted')
    ) s
    WHERE NULLIF(p, '') IS NOT NULL;
  END IF;

  IF COALESCE(pg_catalog.array_length(v_target_paths, 1), 0) = 0 THEN
    RETURN jsonb_build_object(
      'success', true,
      'code', 'NO_UNRESOLVED_PATHS',
      'message', 'No failed, manual-review, or aborted storage paths require re-verification.',
      'reverifiedPaths', '[]'::jsonb,
      'stillBlocked', '[]'::jsonb,
      'cleanupStatus', v_job.cleanup_status
    );
  END IF;

  -- Tier 4 canonical lock ordering
  FOR v_lock_rec IN
    SELECT t.lock_key, t.path_lower
    FROM (
      SELECT DISTINCT
        pg_catalog.lower(COALESCE(public.extract_website_asset_path(p), p)) AS path_lower,
        pg_catalog.hashtextextended('storage_path:' || pg_catalog.lower(COALESCE(public.extract_website_asset_path(p), p)), 0) AS lock_key
      FROM pg_catalog.unnest(v_target_paths) AS p
    ) AS t
    ORDER BY t.lock_key, t.path_lower COLLATE "C"
  LOOP
    PERFORM pg_catalog.pg_advisory_xact_lock(v_lock_rec.lock_key);
  END LOOP;

  v_diag_refs := public.diagnose_storage_path_references(
    ARRAY(
      SELECT DISTINCT COALESCE(public.extract_website_asset_path(p), p)
      FROM pg_catalog.unnest(v_target_paths) AS p
    ),
    p_website_id,
    ARRAY(
      SELECT x::UUID
      FROM pg_catalog.jsonb_array_elements_text(COALESCE(v_job.deleted_product_ids, '[]'::jsonb)) AS x
      WHERE x ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    ),
    v_job.deleted_store_id
  );

  FOREACH v_cand IN ARRAY v_target_paths LOOP
    v_norm_path := public.extract_website_asset_path(v_cand);
    v_path_lower := pg_catalog.lower(COALESCE(v_norm_path, v_cand));

    SELECT *
    INTO v_res_row
    FROM public.storage_deletion_reservations r
    WHERE r.object_path_lower = v_path_lower
    FOR UPDATE;
    v_has_res := FOUND;

    SELECT COUNT(*)::INTEGER
    INTO v_ref_count
    FROM pg_catalog.jsonb_array_elements(v_diag_refs) AS ref_obj
    WHERE pg_catalog.lower(COALESCE(ref_obj->>'objectPath', '')) = v_path_lower;

    v_seg1 := CASE WHEN v_norm_path IS NOT NULL THEN pg_catalog.split_part(v_norm_path, '/', 1) ELSE NULL END;
    v_seg2 := CASE WHEN v_norm_path IS NOT NULL THEN pg_catalog.split_part(v_norm_path, '/', 2) ELSE NULL END;
    v_path_owner_id := CASE WHEN v_seg1 ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN pg_catalog.lower(v_seg1) ELSE NULL END;
    v_owner_mismatch := (
      v_path_owner_id IS NOT NULL
      AND v_job.owner_user_id IS NOT NULL
      AND v_path_owner_id <> pg_catalog.lower(v_job.owner_user_id::TEXT)
    );
    v_proven_blog_match := (
      v_job.owner_user_id IS NOT NULL
      AND v_job.preserved_store_id IS NOT NULL
      AND v_norm_path IS NOT NULL
      AND NOT v_owner_mismatch
      AND pg_catalog.strpos(v_norm_path, '..') = 0
      AND pg_catalog.strpos(v_norm_path, '\') = 0
      AND v_path_lower LIKE pg_catalog.lower(v_job.owner_user_id::TEXT || '/' || v_job.preserved_store_id::TEXT || '/blog/%')
      AND (
        EXISTS (
          SELECT 1 FROM pg_catalog.jsonb_array_elements_text(COALESCE(v_job.erasure_metadata->'deletedWebsiteProvenBlogPaths', '[]'::jsonb)) AS bp
          WHERE pg_catalog.lower(bp) = v_path_lower
        )
        OR EXISTS (
          SELECT 1 FROM pg_catalog.jsonb_array_elements_text(COALESCE(v_job.erasure_metadata->'deletedWebsiteProvenStoreAssetPaths', '[]'::jsonb)) AS ap
          WHERE pg_catalog.lower(ap) = v_path_lower
        )
      )
    );
    v_proven_store_asset_match := (
      v_job.owner_user_id IS NOT NULL
      AND v_job.preserved_store_id IS NOT NULL
      AND v_norm_path IS NOT NULL
      AND NOT v_owner_mismatch
      AND pg_catalog.strpos(v_norm_path, '..') = 0
      AND pg_catalog.strpos(v_norm_path, '\') = 0
      AND v_path_lower LIKE pg_catalog.lower(v_job.owner_user_id::TEXT || '/' || v_job.preserved_store_id::TEXT || '/%')
      AND pg_catalog.split_part(v_path_lower, '/', 3) IN ('logos', 'heroes', 'banners', 'products', 'categories', 'sections', 'blog')
      AND EXISTS (
        SELECT 1 FROM pg_catalog.jsonb_array_elements_text(COALESCE(v_job.erasure_metadata->'deletedWebsiteProvenStoreAssetPaths', '[]'::jsonb)) AS ap
        WHERE pg_catalog.lower(ap) = v_path_lower
      )
    );

    v_scope_ok := (
      v_job.owner_user_id IS NOT NULL
      AND v_norm_path IS NOT NULL
      AND NOT v_owner_mismatch
      AND pg_catalog.strpos(v_norm_path, '..') = 0
      AND pg_catalog.strpos(v_norm_path, '\') = 0
      AND (
        v_path_lower LIKE pg_catalog.lower(v_job.owner_user_id::TEXT || '/' || p_website_id::TEXT || '/%')
        OR (
          v_job.deleted_store_id IS NOT NULL
          AND NOT COALESCE(v_job.is_shared_store, false)
          AND NOT COALESCE(v_job.store_preserved, false)
          AND v_path_lower LIKE pg_catalog.lower(v_job.owner_user_id::TEXT || '/' || v_job.deleted_store_id::TEXT || '/%')
        )
        OR v_path_lower LIKE pg_catalog.lower(v_job.owner_user_id::TEXT || '/general/%')
        OR (
          v_job.preserved_store_id IS NOT NULL
          AND v_path_lower LIKE pg_catalog.lower(v_job.owner_user_id::TEXT || '/' || v_job.preserved_store_id::TEXT || '/products/%')
          AND EXISTS (
            SELECT 1 FROM pg_catalog.jsonb_array_elements_text(COALESCE(v_job.cleanup_object_paths, '[]'::jsonb)) AS cp
            WHERE pg_catalog.lower(cp) = v_path_lower
          )
        )
        OR v_proven_blog_match
        OR v_proven_store_asset_match
      )
    );

    -- If already positively confirmed 'deleted' in reservation ledger, reconcile cleanup job list safely
    IF v_has_res AND v_res_row.status = 'deleted' AND v_res_row.website_id = p_website_id THEN
      v_already_deleted_cleaned := pg_catalog.array_append(v_already_deleted_cleaned, v_res_row.object_path);
      CONTINUE;
    END IF;

    -- Fail closed checks (NEVER bypass ownership or live DB refs or active worker leases)
    IF v_has_res AND v_res_row.website_id IS DISTINCT FROM p_website_id AND v_res_row.status <> 'released' THEN
      v_still_blocked := v_still_blocked || pg_catalog.jsonb_build_array(
        jsonb_build_object(
          'objectPath', v_cand,
          'code', 'OWNED_BY_OTHER_WEBSITE_RESERVATION',
          'reason', 'Object is locked by another website deletion reservation (' || v_res_row.website_id::TEXT || ').'
        )
      );
      CONTINUE;
    END IF;

    IF v_has_res AND v_res_row.status = 'reserved' AND v_res_row.verification_token IS NOT NULL AND v_res_row.expires_at > NOW() THEN
      v_still_blocked := v_still_blocked || pg_catalog.jsonb_build_array(
        jsonb_build_object(
          'objectPath', v_cand,
          'code', 'ACTIVE_CLEANUP_LEASE_IN_PROGRESS',
          'reason', 'An active cleanup worker lease holds this object until ' || v_res_row.expires_at::TEXT || '.'
        )
      );
      CONTINUE;
    END IF;

    IF v_ref_count > 0 THEN
      v_still_blocked := v_still_blocked || pg_catalog.jsonb_build_array(
        jsonb_build_object(
          'objectPath', v_cand,
          'code', 'SURVIVING_DB_REFERENCE',
          'reason', 'Surviving database record(s) still reference this object; preserved safely.',
          'blockingReferences', (
            SELECT COALESCE(pg_catalog.jsonb_agg(ref_obj), '[]'::jsonb)
            FROM pg_catalog.jsonb_array_elements(v_diag_refs) AS ref_obj
            WHERE pg_catalog.lower(COALESCE(ref_obj->>'objectPath', '')) = v_path_lower
          )
        )
      );
      CONTINUE;
    END IF;

    IF NOT v_scope_ok THEN
      v_still_blocked := v_still_blocked || pg_catalog.jsonb_build_array(
        jsonb_build_object(
          'objectPath', v_cand,
          'code', CASE
            WHEN v_owner_mismatch THEN 'CROSS_OWNER_STORAGE_MISMATCH'
            WHEN v_job.owner_user_id IS NOT NULL
                 AND v_job.preserved_store_id IS NOT NULL
                 AND v_path_lower LIKE pg_catalog.lower(v_job.owner_user_id::TEXT || '/' || v_job.preserved_store_id::TEXT || '/%')
            THEN 'PRESERVED_STORE_UNPROVEN_PATH'
            WHEN NOT v_has_res AND v_norm_path IS NOT NULL AND v_job.owner_user_id IS NOT NULL
            THEN 'LEGACY_UNRESERVED_NO_PROVENANCE'
            ELSE 'OWNERSHIP_NOT_PROVEN'
          END,
          'hasReservation', v_has_res,
          'ownerMismatch', v_owner_mismatch,
          'pathOwnerId', v_path_owner_id,
          'reason', CASE
            WHEN v_job.owner_user_id IS NULL THEN 'Website owner user_id is missing; ownership cannot be verified automatically.'
            WHEN v_norm_path IS NULL THEN 'Object resides outside canonical website-assets bucket or has an invalid path.'
            WHEN v_owner_mismatch THEN 'Storage path owner (' || COALESCE(v_path_owner_id, 'unknown') || ') does not match deleted website owner (' || v_job.owner_user_id::TEXT || '). Cross-owner objects are never auto-deleted.'
            WHEN v_job.preserved_store_id IS NOT NULL
                 AND v_path_lower LIKE pg_catalog.lower(v_job.owner_user_id::TEXT || '/' || v_job.preserved_store_id::TEXT || '/%')
            THEN 'Object resides under a preserved store directory without recorded deleted-website provenance.'
            WHEN NOT v_has_res
            THEN 'Legacy unreserved object has no storage_deletion_reservations row and no provable deleted-website provenance metadata.'
            ELSE 'Object path is not exclusively scoped to this deleted website or an exclusively deleted store.'
          END
        )
      );
      CONTINUE;
    END IF;

    -- Safe transition into active 'reserved' (token cleared) for fresh Storage cleanup verification
    IF v_has_res THEN
      PERFORM pg_catalog.set_config('amaas.allow_verified_reverify', 'true', true);
      UPDATE public.storage_deletion_reservations
      SET
        status = 'reserved',
        verification_token = NULL,
        referenced_by_table = NULL,
        aborted_reason = NULL,
        reserved_at = NOW(),
        expires_at = NOW() + INTERVAL '15 minutes',
        updated_at = NOW()
      WHERE id = v_res_row.id;
      PERFORM pg_catalog.set_config('amaas.allow_verified_reverify', '', true);
    ELSE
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
      ) VALUES (
        v_norm_path,
        v_path_lower,
        p_website_id,
        v_job.owner_user_id,
        COALESCE(v_job.deleted_store_id, v_job.preserved_store_id),
        (v_job.deleted_store_id IS NULL),
        'reserved',
        NOW(),
        NOW() + INTERVAL '15 minutes',
        NOW()
      );
    END IF;

    v_reverified_paths := pg_catalog.array_append(v_reverified_paths, v_norm_path);
  END LOOP;

  -- Rebuild cleanup_object_paths, failed_object_paths, deleted_object_paths, manual_review_paths
  IF COALESCE(pg_catalog.array_length(v_already_deleted_cleaned, 1), 0) > 0 THEN
    SELECT COALESCE(pg_catalog.jsonb_agg(DISTINCT x ORDER BY x), '[]'::jsonb)
    INTO v_next_deleted
    FROM (
      SELECT pg_catalog.jsonb_array_elements_text(COALESCE(v_job.deleted_object_paths, '[]'::jsonb)) AS x
      UNION
      SELECT u AS x FROM pg_catalog.unnest(v_already_deleted_cleaned) AS u
    ) s;
  ELSE
    v_next_deleted := COALESCE(v_job.deleted_object_paths, '[]'::jsonb);
  END IF;

  SELECT COALESCE(pg_catalog.jsonb_agg(DISTINCT x ORDER BY x), '[]'::jsonb)
  INTO v_next_cleanup
  FROM (
    SELECT pg_catalog.jsonb_array_elements_text(COALESCE(v_job.cleanup_object_paths, '[]'::jsonb)) AS x
    UNION
    SELECT u AS x FROM pg_catalog.unnest(v_reverified_paths) AS u
  ) s;

  SELECT COALESCE(pg_catalog.jsonb_agg(DISTINCT x ORDER BY x), '[]'::jsonb)
  INTO v_next_failed
  FROM (
    SELECT pg_catalog.jsonb_array_elements_text(COALESCE(v_job.failed_object_paths, '[]'::jsonb)) AS x
    UNION
    SELECT u AS x FROM pg_catalog.unnest(v_reverified_paths) AS u
  ) s
  WHERE NOT (
    pg_catalog.lower(x) = ANY(
      ARRAY(SELECT pg_catalog.lower(d) FROM pg_catalog.jsonb_array_elements_text(v_next_deleted) AS d)
    )
  );

  FOR v_manual_item IN
    SELECT pg_catalog.jsonb_array_elements_text(COALESCE(v_job.manual_review_paths, '[]'::jsonb))
  LOOP
    v_manual_item_lower := pg_catalog.lower(COALESCE(public.extract_website_asset_path(v_manual_item), v_manual_item));
    IF NOT (
      v_manual_item_lower = ANY(ARRAY(SELECT pg_catalog.lower(u) FROM pg_catalog.unnest(v_reverified_paths) AS u))
      OR v_manual_item_lower = ANY(ARRAY(SELECT pg_catalog.lower(d) FROM pg_catalog.jsonb_array_elements_text(v_next_deleted) AS d))
    ) THEN
      v_next_manual := v_next_manual || pg_catalog.jsonb_build_array(v_manual_item);
    END IF;
  END LOOP;

  -- Preserve any manual_review reservation backing rows
  SELECT COALESCE(pg_catalog.jsonb_agg(DISTINCT x ORDER BY x), '[]'::jsonb)
  INTO v_next_manual
  FROM (
    SELECT pg_catalog.jsonb_array_elements_text(v_next_manual) AS x
    UNION
    SELECT r.object_path AS x
    FROM public.storage_deletion_reservations r
    WHERE r.website_id = p_website_id
      AND r.status = 'manual_review'
  ) s;

  v_next_status := CASE
    WHEN pg_catalog.jsonb_array_length(v_next_failed) > 0 THEN 'pending'
    WHEN pg_catalog.jsonb_array_length(v_next_manual) > 0 THEN 'manual_review_required'
    WHEN COALESCE(pg_catalog.array_length(v_already_deleted_cleaned, 1), 0) > 0 AND v_job.cleanup_status = 'manual_review_required' THEN 'completed'
    ELSE v_job.cleanup_status
  END;

  UPDATE public.website_deletion_storage_cleanups
  SET
    cleanup_object_paths = v_next_cleanup,
    failed_object_paths = v_next_failed,
    deleted_object_paths = v_next_deleted,
    deleted_objects_count = GREATEST(COALESCE(deleted_objects_count, 0), pg_catalog.jsonb_array_length(v_next_deleted)),
    manual_review_paths = v_next_manual,
    manual_review_required = (pg_catalog.jsonb_array_length(v_next_manual) > 0),
    cleanup_status = v_next_status,
    completed_at = CASE
      WHEN v_next_status = 'completed' THEN COALESCE(completed_at, NOW())
      WHEN v_next_status = 'pending' THEN NULL
      ELSE completed_at
    END,
    last_error = CASE WHEN COALESCE(pg_catalog.array_length(v_reverified_paths, 1), 0) > 0 OR v_next_status = 'completed' THEN NULL ELSE last_error END,
    erasure_metadata = COALESCE(erasure_metadata, '{}'::jsonb) || pg_catalog.jsonb_build_object(
      'lastReverifiedAt', NOW(),
      'lastReverifiedBy', p_admin_id,
      'lastReverifyReason', v_clean_reason
    ),
    updated_at = NOW()
  WHERE id = v_job.id;

  RETURN jsonb_build_object(
    'success', true,
    'code', CASE
      WHEN COALESCE(pg_catalog.array_length(v_reverified_paths, 1), 0) > 0 THEN 'REVERIFIED_FOR_CLEANUP'
      ELSE 'MANUAL_REVIEW_STILL_BLOCKED'
    END,
    'websiteId', p_website_id,
    'reverifiedPaths', pg_catalog.to_jsonb(COALESCE(v_reverified_paths, ARRAY[]::TEXT[])),
    'alreadyDeletedReconciledPaths', pg_catalog.to_jsonb(COALESCE(v_already_deleted_cleaned, ARRAY[]::TEXT[])),
    'stillBlocked', v_still_blocked,
    'remainingManualReviewPaths', v_next_manual,
    'cleanupStatus', v_next_status
  );
END;
$function$;

-- ------------------------------------------------------------------------------
-- 4. Strict service_role-only ACLs & owner alignment across updated functions
-- ------------------------------------------------------------------------------
DO $$
DECLARE
  v_owner_name TEXT;
  v_sig TEXT;
BEGIN
  SELECT pg_catalog.pg_get_userbyid(c.relowner)::TEXT
  INTO v_owner_name
  FROM pg_catalog.pg_class c
  WHERE c.oid = pg_catalog.to_regclass('public.payment_requests');

  FOREACH v_sig IN ARRAY ARRAY[
    'public.admin_permanently_delete_website(uuid, uuid, text, text)',
    'public.admin_get_website_erasure_diagnostics(uuid, uuid)',
    'public.admin_reverify_website_erasure_paths(uuid, uuid, jsonb, text)'
  ]
  LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO %I', v_sig, v_owner_name);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', v_sig);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM anon, authenticated', v_sig);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', v_sig);
  END LOOP;
END;
$$;

NOTIFY pgrst, 'reload schema';

COMMIT;
