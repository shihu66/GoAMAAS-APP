-- ==============================================================================
-- GoAMAAS Website Data Erasure Engine — FORWARD-ONLY PROPOSED MIGRATION
-- File: proposed_migrations/20261223_website_data_erasure_engine.sql
--
-- TARGET: Production (rqmgnewipgqgmvzpbrfn) — NOT YET EXECUTED
-- AUTHORITATIVE BASELINE: Verified post-20261222 6-state deployment (PV6 = PASS)
--   - public.guard_reserved_storage_paths(): 67bfebf7d09026ff3f2e9e53725b708b0a99abc5ed3ae7ac37131e2771c77d46
--   - public.admin_permanently_delete_website(uuid,uuid,text,text): af140ff3c6cba19d3133592cee7b883138074b5f0cca6bc30d5eaaa751e48288
--
-- PRESERVES WITHOUT CHANGE:
--   - Exact 6-state CHECK constraint ('reserved','failed','manual_review','referenced_aborted','deleted','released')
--   - public.validate_storage_deletion_reservation_transition() & trigger
--   - public.admin_delete_subscribed_website(uuid) legacy disabled stub
--   - public.admin_verify_storage_paths_for_deletion(4-arg)
--   - public.admin_record_website_storage_cleanup_result(9-arg)
--   - public.admin_recover_storage_deletion_reservation(5-arg)
--   - public.admin_get_pending_website_storage_cleanups(2-arg)
--   - public.admin_get_website_storage_cleanup_job(2-arg)
--   - All existing customer data, audit logs, and reservation rows
--   - Existing <owner>/general/ cleanup policy from production 5233ca2d -> af140ff3
--
-- UPGRADES:
--   1. Adds IMMUTABLE helpers extract_text_website_asset_paths(TEXT) and
--      extract_text_uncertain_storage_refs(TEXT) to discover inline Storage URLs
--      inside blog post content & excerpt text.
--   2. Extends find_surviving_website_asset_references(4-arg) to also check
--      website_blog_posts (cover_image_url, content, excerpt),
--      product_categories (image_url), stores (banner_url), and
--      business_module_records (payload JSONB) using dynamic to_regclass guards.
--   3. Extends guard_reserved_storage_paths() and attaches triggers (when tables
--      exist) on website_blog_posts, product_categories, and
--      business_module_records while preserving canonical Tier 4 (AS t) lock order
--      and post-delete dangling-reference metadata on 'deleted' rows.
--   4. Upgrades admin_permanently_delete_website(4-arg) to:
--      - Check non-website blog posts, product categories, and business module
--        records during store-exclusivity verification.
--      - Collect candidate & uncertain Storage paths from website_blog_posts,
--        product_categories, and business_module_records in addition to products
--        and subscribed_websites.config.
--      - Explicitly erase in dependency order: product_category_assignments,
--        business_module_records, website_blog_posts (even if FK is SET NULL or
--        absent), merchant_checkout_settings, merchant_payment_gateway_secrets
--        (counts only — never reads secret values), product_categories,
--        products/inventory_movements, subscribed_websites, and exclusive stores.
--      - Return expanded deletedCounts + retainedCounts (paymentRequests,
--        lifecycleAuditLogs, serviceTrials, preservedStoreOrders).
--   5. Enforces service_role-only EXECUTE ACLs and reloads PostgREST schema.
--
-- DO NOT MODIFY ALREADY-EXECUTED 20261222_* OR HISTORICAL MIGRATIONS.
-- ==============================================================================

BEGIN;

-- ------------------------------------------------------------------------------
-- 0. STRICT POST-20261222 BASELINE PREFLIGHT (fails closed on ANY drift)
-- ------------------------------------------------------------------------------
DO $$
DECLARE
  v_actual_sha TEXT;
  v_rec RECORD;
  v_sdr_literals TEXT[];
BEGIN
  IF pg_catalog.to_regclass('public.payment_requests') IS NULL
     OR pg_catalog.to_regclass('public.subscribed_websites') IS NULL
     OR pg_catalog.to_regclass('public.products') IS NULL
     OR pg_catalog.to_regclass('public.website_lifecycle_audit_logs') IS NULL
     OR pg_catalog.to_regclass('public.website_deletion_storage_cleanups') IS NULL
     OR pg_catalog.to_regclass('public.storage_deletion_reservations') IS NULL THEN
    RAISE EXCEPTION 'PREFLIGHT_ABORT: Required core table missing in public schema.';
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
      ('public.admin_delete_subscribed_website(uuid)', 'b1a63ee6461d15fcb4ee277afd3129ae3cf83eb48b10495d5c2f9ea06f9cbe99'),
      ('public.admin_get_pending_website_storage_cleanups(uuid, integer)', '49063fcef7297b57754607afec06951d80fd62123ba84a7158e05f8b281cbb0b'),
      ('public.admin_get_website_storage_cleanup_job(uuid, uuid)', 'cfee00eeb970fae04b4cf2fcb79b02730ad3c73bb1f754e9547d3fc8e2d0094e'),
      ('public.admin_permanently_delete_website(uuid, uuid, text, text)', 'af140ff3c6cba19d3133592cee7b883138074b5f0cca6bc30d5eaaa751e48288'),
      ('public.admin_record_website_storage_cleanup_result(uuid, uuid, text, integer, jsonb, text, jsonb, jsonb, uuid)', 'b466f9b257600c675f184893af724d26e2323ab7c47a6ab6f419f49056850c89'),
      ('public.admin_recover_storage_deletion_reservation(uuid, uuid, jsonb, text, text)', '1576e2b933565da474ffa6a403e529a8b0c27d99e7152d4d45b97cd4fe49ba4b'),
      ('public.admin_verify_storage_paths_for_deletion(uuid, jsonb, uuid, uuid)', '90b54be3fcfd5ef044685cd483fd1be380983033340631b16e1aeb9e1cf41787'),
      ('public.guard_reserved_storage_paths()', '67bfebf7d09026ff3f2e9e53725b708b0a99abc5ed3ae7ac37131e2771c77d46'),
      ('public.validate_storage_deletion_reservation_transition()', '64d073796bef0b55e9674758215f7e9de4890b4438fbc45aceb02661fca8e262')
    ) AS e(sig, expected_sha)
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

    IF v_actual_sha IS DISTINCT FROM v_rec.expected_sha THEN
      RAISE EXCEPTION 'PREFLIGHT_ABORT: Post-20261222 baseline drift on % (expected %, actual %).',
        v_rec.sig, v_rec.expected_sha, COALESCE(v_actual_sha, 'MISSING');
    END IF;
  END LOOP;
END;
$$;

-- ------------------------------------------------------------------------------
-- 1. Text-embedded Storage asset extraction helpers (for blog content/excerpt)
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.extract_text_website_asset_paths(p_raw_text TEXT)
RETURNS TEXT[]
LANGUAGE sql
IMMUTABLE
SET search_path = pg_catalog, public, pg_temp
AS $function$
  SELECT COALESCE(
    pg_catalog.array_agg(DISTINCT extracted ORDER BY extracted) FILTER (WHERE extracted IS NOT NULL),
    ARRAY[]::TEXT[]
  )
  FROM (
    SELECT public.extract_website_asset_path(
      pg_catalog.regexp_replace(m[1], '[.,;:''")\]>]+$', '')
    ) AS extracted
    FROM pg_catalog.regexp_matches(
      COALESCE(p_raw_text, ''),
      '((?:https?://[^\s"''<>)\]]+)?/storage/v1/object/[^\s"''<>)\]]+|website-assets/[^\s"''<>)\]]+)',
      'gi'
    ) AS m
  ) s;
$function$;

CREATE OR REPLACE FUNCTION public.extract_text_uncertain_storage_refs(p_raw_text TEXT)
RETURNS TEXT[]
LANGUAGE sql
IMMUTABLE
SET search_path = pg_catalog, public, pg_temp
AS $function$
  SELECT COALESCE(
    pg_catalog.array_agg(DISTINCT cleaned ORDER BY cleaned) FILTER (WHERE cleaned IS NOT NULL),
    ARRAY[]::TEXT[]
  )
  FROM (
    SELECT NULLIF(pg_catalog.btrim(pg_catalog.regexp_replace(m[1], '[.,;:''")\]>]+$', '')), '') AS cleaned
    FROM pg_catalog.regexp_matches(
      COALESCE(p_raw_text, ''),
      '((?:https?://[^\s"''<>)\]]+)?/storage/v1/object/[^\s"''<>)\]]+)',
      'gi'
    ) AS m
  ) s
  WHERE cleaned IS NOT NULL
    AND public.is_supabase_storage_url_or_path(cleaned)
    AND public.extract_website_asset_path(cleaned) IS NULL;
$function$;

-- ------------------------------------------------------------------------------
-- 2. Extend find_surviving_website_asset_references(4-arg) across ALL tables
--    (keeps exact 4-arg signature for zero caller breakage).
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.find_surviving_website_asset_references(
  p_candidate_paths TEXT[],
  p_exclude_website_id UUID DEFAULT NULL,
  p_exclude_product_ids UUID[] DEFAULT ARRAY[]::UUID[],
  p_exclude_store_id UUID DEFAULT NULL
)
RETURNS TEXT[]
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  v_norm_candidates TEXT[];
  v_excl_prod_ids UUID[] := COALESCE(p_exclude_product_ids, ARRAY[]::UUID[]);
  v_ref_paths_lower TEXT[] := ARRAY[]::TEXT[];
  v_matched TEXT[] := ARRAY[]::TEXT[];
  v_extra_matches TEXT[];
BEGIN
  SELECT COALESCE(
    pg_catalog.array_agg(DISTINCT pg_catalog.lower(pg_catalog.btrim(c))),
    ARRAY[]::TEXT[]
  )
  INTO v_norm_candidates
  FROM pg_catalog.unnest(COALESCE(p_candidate_paths, ARRAY[]::TEXT[])) AS c
  WHERE NULLIF(pg_catalog.btrim(COALESCE(c, '')), '') IS NOT NULL;

  IF COALESCE(pg_catalog.array_length(v_norm_candidates, 1), 0) = 0 THEN
    RETURN ARRAY[]::TEXT[];
  END IF;

  -- 1. Surviving public.products
  SELECT COALESCE(pg_catalog.array_cat(v_ref_paths_lower, COALESCE((
    SELECT pg_catalog.array_agg(DISTINCT pg_catalog.lower(public.extract_website_asset_path(p.image_url)))
    FROM public.products p
    WHERE NOT (p.id = ANY(v_excl_prod_ids))
      AND (p_exclude_store_id IS NULL OR p.store_id IS DISTINCT FROM p_exclude_store_id)
      AND public.extract_website_asset_path(p.image_url) IS NOT NULL
      AND pg_catalog.lower(public.extract_website_asset_path(p.image_url)) = ANY(v_norm_candidates)
  ), ARRAY[]::TEXT[])), ARRAY[]::TEXT[])
  INTO v_ref_paths_lower;

  -- 2. Surviving public.subscribed_websites (live config + draft + sections + productCatalogMeta)
  SELECT COALESCE(pg_catalog.array_cat(v_ref_paths_lower, COALESCE((
    SELECT pg_catalog.array_agg(DISTINCT pg_catalog.lower(rp))
    FROM public.subscribed_websites sw
    CROSS JOIN LATERAL pg_catalog.unnest(public.jsonb_collect_website_asset_paths(sw.config)) AS rp
    WHERE (p_exclude_website_id IS NULL OR sw.id IS DISTINCT FROM p_exclude_website_id)
      AND sw.config IS NOT NULL
      AND pg_catalog.lower(rp) = ANY(v_norm_candidates)
  ), ARRAY[]::TEXT[])), ARRAY[]::TEXT[])
  INTO v_ref_paths_lower;

  -- 3. Surviving public.orders (order items & branding snapshots)
  SELECT COALESCE(pg_catalog.array_cat(v_ref_paths_lower, COALESCE((
    SELECT pg_catalog.array_agg(DISTINCT pg_catalog.lower(op))
    FROM public.orders o
    CROSS JOIN LATERAL pg_catalog.unnest(public.jsonb_collect_website_asset_paths(o.items)) AS op
    WHERE (p_exclude_store_id IS NULL OR o.store_id IS DISTINCT FROM p_exclude_store_id)
      AND o.items IS NOT NULL
      AND pg_catalog.lower(op) = ANY(v_norm_candidates)
  ), ARRAY[]::TEXT[])), ARRAY[]::TEXT[])
  INTO v_ref_paths_lower;

  -- 4. Surviving public.stores (logo_url AND banner_url)
  SELECT COALESCE(pg_catalog.array_cat(v_ref_paths_lower, COALESCE((
    SELECT pg_catalog.array_agg(DISTINCT pg_catalog.lower(public.extract_website_asset_path(pg_catalog.to_jsonb(s)->>'logo_url')))
    FROM public.stores s
    WHERE (p_exclude_store_id IS NULL OR s.id IS DISTINCT FROM p_exclude_store_id)
      AND public.extract_website_asset_path(pg_catalog.to_jsonb(s)->>'logo_url') IS NOT NULL
      AND pg_catalog.lower(public.extract_website_asset_path(pg_catalog.to_jsonb(s)->>'logo_url')) = ANY(v_norm_candidates)
  ), ARRAY[]::TEXT[])), ARRAY[]::TEXT[])
  INTO v_ref_paths_lower;

  SELECT COALESCE(pg_catalog.array_cat(v_ref_paths_lower, COALESCE((
    SELECT pg_catalog.array_agg(DISTINCT pg_catalog.lower(public.extract_website_asset_path(pg_catalog.to_jsonb(s)->>'banner_url')))
    FROM public.stores s
    WHERE (p_exclude_store_id IS NULL OR s.id IS DISTINCT FROM p_exclude_store_id)
      AND public.extract_website_asset_path(pg_catalog.to_jsonb(s)->>'banner_url') IS NOT NULL
      AND pg_catalog.lower(public.extract_website_asset_path(pg_catalog.to_jsonb(s)->>'banner_url')) = ANY(v_norm_candidates)
  ), ARRAY[]::TEXT[])), ARRAY[]::TEXT[])
  INTO v_ref_paths_lower;

  -- 5. Surviving public.profiles (avatar_url)
  SELECT COALESCE(pg_catalog.array_cat(v_ref_paths_lower, COALESCE((
    SELECT pg_catalog.array_agg(DISTINCT pg_catalog.lower(public.extract_website_asset_path(pg_catalog.to_jsonb(pr)->>'avatar_url')))
    FROM public.profiles pr
    WHERE public.extract_website_asset_path(pg_catalog.to_jsonb(pr)->>'avatar_url') IS NOT NULL
      AND pg_catalog.lower(public.extract_website_asset_path(pg_catalog.to_jsonb(pr)->>'avatar_url')) = ANY(v_norm_candidates)
  ), ARRAY[]::TEXT[])), ARRAY[]::TEXT[])
  INTO v_ref_paths_lower;

  -- 6. Surviving public.support_tickets (messages JSONB)
  IF pg_catalog.to_regclass('public.support_tickets') IS NOT NULL THEN
    EXECUTE $sql$
      SELECT COALESCE(pg_catalog.array_agg(DISTINCT pg_catalog.lower(tp)), ARRAY[]::TEXT[])
      FROM public.support_tickets st
      CROSS JOIN LATERAL pg_catalog.unnest(public.jsonb_collect_website_asset_paths(st.messages)) AS tp
      WHERE st.messages IS NOT NULL
        AND pg_catalog.lower(tp) = ANY($1)
    $sql$
    INTO v_extra_matches
    USING v_norm_candidates;
    v_ref_paths_lower := pg_catalog.array_cat(v_ref_paths_lower, COALESCE(v_extra_matches, ARRAY[]::TEXT[]));
  END IF;

  -- 7. Surviving public.website_blog_posts (cover_image_url + inline content/excerpt URLs)
  IF pg_catalog.to_regclass('public.website_blog_posts') IS NOT NULL THEN
    EXECUTE $sql$
      SELECT COALESCE(pg_catalog.array_agg(DISTINCT pg_catalog.lower(bp_path)), ARRAY[]::TEXT[])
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
      ) AS bp_path
      WHERE ($2 IS NULL OR bp.website_id IS DISTINCT FROM $2)
        AND pg_catalog.lower(bp_path) = ANY($1)
    $sql$
    INTO v_extra_matches
    USING v_norm_candidates, p_exclude_website_id;
    v_ref_paths_lower := pg_catalog.array_cat(v_ref_paths_lower, COALESCE(v_extra_matches, ARRAY[]::TEXT[]));
  END IF;

  -- 8. Surviving public.product_categories (image_url)
  IF pg_catalog.to_regclass('public.product_categories') IS NOT NULL THEN
    EXECUTE $sql$
      SELECT COALESCE(pg_catalog.array_agg(DISTINCT pg_catalog.lower(public.extract_website_asset_path(pg_catalog.to_jsonb(pc)->>'image_url'))), ARRAY[]::TEXT[])
      FROM public.product_categories pc
      WHERE ($2 IS NULL OR pc.website_id IS DISTINCT FROM $2)
        AND ($3 IS NULL OR pc.store_id IS DISTINCT FROM $3)
        AND public.extract_website_asset_path(pg_catalog.to_jsonb(pc)->>'image_url') IS NOT NULL
        AND pg_catalog.lower(public.extract_website_asset_path(pg_catalog.to_jsonb(pc)->>'image_url')) = ANY($1)
    $sql$
    INTO v_extra_matches
    USING v_norm_candidates, p_exclude_website_id, p_exclude_store_id;
    v_ref_paths_lower := pg_catalog.array_cat(v_ref_paths_lower, COALESCE(v_extra_matches, ARRAY[]::TEXT[]));
  END IF;

  -- 9. Surviving public.business_module_records (payload JSONB)
  IF pg_catalog.to_regclass('public.business_module_records') IS NOT NULL THEN
    EXECUTE $sql$
      SELECT COALESCE(pg_catalog.array_agg(DISTINCT pg_catalog.lower(bm_path)), ARRAY[]::TEXT[])
      FROM public.business_module_records bm
      CROSS JOIN LATERAL pg_catalog.unnest(public.jsonb_collect_website_asset_paths(bm.payload)) AS bm_path
      WHERE ($2 IS NULL OR bm.website_id IS DISTINCT FROM $2)
        AND bm.payload IS NOT NULL
        AND pg_catalog.lower(bm_path) = ANY($1)
    $sql$
    INTO v_extra_matches
    USING v_norm_candidates, p_exclude_website_id;
    v_ref_paths_lower := pg_catalog.array_cat(v_ref_paths_lower, COALESCE(v_extra_matches, ARRAY[]::TEXT[]));
  END IF;

  SELECT COALESCE(pg_catalog.array_agg(DISTINCT c ORDER BY c), ARRAY[]::TEXT[])
  INTO v_matched
  FROM pg_catalog.unnest(COALESCE(p_candidate_paths, ARRAY[]::TEXT[])) AS c
  WHERE pg_catalog.lower(pg_catalog.btrim(COALESCE(c, ''))) = ANY(COALESCE(v_ref_paths_lower, ARRAY[]::TEXT[]));

  RETURN v_matched;
END;
$function$;

-- ------------------------------------------------------------------------------
-- 3. Extend guard_reserved_storage_paths() to guard blog posts, product
--    categories, and business module records (preserves Tier 4 AS t lock order
--    and post-delete dangling-reference metadata on 'deleted' rows).
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.guard_reserved_storage_paths()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  v_written_paths TEXT[] := ARRAY[]::TEXT[];
  v_single_path TEXT;
  v_lock_rec RECORD;
  v_written_lower TEXT[] := ARRAY[]::TEXT[];
  v_res RECORD;
  v_new_json JSONB;
  v_old_json JSONB;
BEGIN
  IF TG_TABLE_NAME = 'products' THEN
    IF TG_OP = 'UPDATE' AND NEW.image_url IS NOT DISTINCT FROM OLD.image_url THEN
      RETURN NEW;
    END IF;
    v_single_path := public.extract_website_asset_path(NEW.image_url);
    IF v_single_path IS NOT NULL THEN
      v_written_paths := ARRAY[v_single_path];
    END IF;
  ELSIF TG_TABLE_NAME = 'subscribed_websites' THEN
    IF TG_OP = 'UPDATE' AND NEW.config IS NOT DISTINCT FROM OLD.config THEN
      RETURN NEW;
    END IF;
    v_written_paths := public.jsonb_collect_website_asset_paths(NEW.config);
  ELSIF TG_TABLE_NAME = 'orders' THEN
    IF TG_OP = 'UPDATE' AND NEW.items IS NOT DISTINCT FROM OLD.items THEN
      RETURN NEW;
    END IF;
    v_written_paths := public.jsonb_collect_website_asset_paths(NEW.items);
  ELSIF TG_TABLE_NAME = 'profiles' THEN
    v_new_json := pg_catalog.to_jsonb(NEW);
    IF TG_OP = 'UPDATE' THEN
      v_old_json := pg_catalog.to_jsonb(OLD);
      IF (v_new_json->>'avatar_url') IS NOT DISTINCT FROM (v_old_json->>'avatar_url') THEN
        RETURN NEW;
      END IF;
    END IF;
    v_single_path := public.extract_website_asset_path(v_new_json->>'avatar_url');
    IF v_single_path IS NOT NULL THEN
      v_written_paths := ARRAY[v_single_path];
    END IF;
  ELSIF TG_TABLE_NAME = 'stores' THEN
    v_new_json := pg_catalog.to_jsonb(NEW);
    IF TG_OP = 'UPDATE' THEN
      v_old_json := pg_catalog.to_jsonb(OLD);
    END IF;
    IF TG_OP <> 'UPDATE' OR (v_new_json->>'logo_url') IS DISTINCT FROM (v_old_json->>'logo_url') THEN
      v_single_path := public.extract_website_asset_path(v_new_json->>'logo_url');
      IF v_single_path IS NOT NULL THEN
        v_written_paths := v_written_paths || ARRAY[v_single_path];
      END IF;
    END IF;
    IF TG_OP <> 'UPDATE' OR (v_new_json->>'banner_url') IS DISTINCT FROM (v_old_json->>'banner_url') THEN
      v_single_path := public.extract_website_asset_path(v_new_json->>'banner_url');
      IF v_single_path IS NOT NULL THEN
        v_written_paths := v_written_paths || ARRAY[v_single_path];
      END IF;
    END IF;
  ELSIF TG_TABLE_NAME = 'support_tickets' THEN
    IF TG_OP = 'UPDATE' AND NEW.messages IS NOT DISTINCT FROM OLD.messages THEN
      RETURN NEW;
    END IF;
    v_written_paths := public.jsonb_collect_website_asset_paths(NEW.messages);
  ELSIF TG_TABLE_NAME = 'website_blog_posts' THEN
    v_new_json := pg_catalog.to_jsonb(NEW);
    IF TG_OP = 'UPDATE' THEN
      v_old_json := pg_catalog.to_jsonb(OLD);
      IF (v_new_json->>'cover_image_url') IS NOT DISTINCT FROM (v_old_json->>'cover_image_url')
         AND (v_new_json->>'content') IS NOT DISTINCT FROM (v_old_json->>'content')
         AND (v_new_json->>'excerpt') IS NOT DISTINCT FROM (v_old_json->>'excerpt') THEN
        RETURN NEW;
      END IF;
    END IF;
    v_single_path := public.extract_website_asset_path(v_new_json->>'cover_image_url');
    IF v_single_path IS NOT NULL THEN
      v_written_paths := v_written_paths || ARRAY[v_single_path];
    END IF;
    v_written_paths := pg_catalog.array_cat(
      v_written_paths,
      public.extract_text_website_asset_paths(v_new_json->>'content')
    );
    v_written_paths := pg_catalog.array_cat(
      v_written_paths,
      public.extract_text_website_asset_paths(v_new_json->>'excerpt')
    );
  ELSIF TG_TABLE_NAME = 'product_categories' THEN
    v_new_json := pg_catalog.to_jsonb(NEW);
    IF TG_OP = 'UPDATE' THEN
      v_old_json := pg_catalog.to_jsonb(OLD);
      IF (v_new_json->>'image_url') IS NOT DISTINCT FROM (v_old_json->>'image_url') THEN
        RETURN NEW;
      END IF;
    END IF;
    v_single_path := public.extract_website_asset_path(v_new_json->>'image_url');
    IF v_single_path IS NOT NULL THEN
      v_written_paths := ARRAY[v_single_path];
    END IF;
  ELSIF TG_TABLE_NAME = 'business_module_records' THEN
    v_new_json := pg_catalog.to_jsonb(NEW);
    IF TG_OP = 'UPDATE' THEN
      v_old_json := pg_catalog.to_jsonb(OLD);
      IF (v_new_json->'payload') IS NOT DISTINCT FROM (v_old_json->'payload') THEN
        RETURN NEW;
      END IF;
    END IF;
    v_written_paths := public.jsonb_collect_website_asset_paths(v_new_json->'payload');
  END IF;

  IF COALESCE(pg_catalog.array_length(v_written_paths, 1), 0) = 0 THEN
    RETURN NEW;
  END IF;

  FOR v_lock_rec IN
    SELECT t.lock_key, t.path_lower
    FROM (
      SELECT DISTINCT
        pg_catalog.lower(p) AS path_lower,
        pg_catalog.hashtextextended('storage_path:' || pg_catalog.lower(p), 0) AS lock_key
      FROM pg_catalog.unnest(v_written_paths) AS p
      WHERE NULLIF(pg_catalog.btrim(COALESCE(p, '')), '') IS NOT NULL
    ) AS t
    ORDER BY t.lock_key, t.path_lower COLLATE "C"
  LOOP
    PERFORM pg_catalog.pg_advisory_xact_lock(v_lock_rec.lock_key);
    v_written_lower := pg_catalog.array_append(v_written_lower, v_lock_rec.path_lower);
  END LOOP;

  IF COALESCE(pg_catalog.array_length(v_written_lower, 1), 0) = 0 THEN
    RETURN NEW;
  END IF;

  -- Active/ambiguous 6-state statuses block unconditionally. Terminal 'deleted'
  -- rows record dangling-reference metadata while preserving status = 'deleted'.
  FOR v_res IN
    SELECT r.id, r.object_path, r.status
    FROM public.storage_deletion_reservations r
    WHERE r.object_path_lower = ANY(v_written_lower)
      AND r.status IN ('reserved', 'failed', 'manual_review', 'deleted')
    ORDER BY r.object_path_lower COLLATE "C"
  LOOP
    IF v_res.status = 'deleted' THEN
      UPDATE public.storage_deletion_reservations
      SET
        referenced_by_table = COALESCE(referenced_by_table, TG_TABLE_NAME),
        aborted_reason = COALESCE(aborted_reason, 'post_delete_reference_detected'),
        referenced_after_delete_at = COALESCE(referenced_after_delete_at, NOW()),
        updated_at = NOW()
      WHERE id = v_res.id
        AND status = 'deleted'
        AND referenced_after_delete_at IS NULL;
    ELSE
      RAISE EXCEPTION 'Access denied: Storage object path "%" is currently reserved for permanent deletion (status: %)',
        v_res.object_path, v_res.status
        USING ERRCODE = 'check_violation';
    END IF;
  END LOOP;

  RETURN NEW;
END;
$function$;

DO $$
BEGIN
  IF pg_catalog.to_regclass('public.website_blog_posts') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS trg_guard_reserved_storage_paths_website_blog_posts ON public.website_blog_posts;
    CREATE TRIGGER trg_guard_reserved_storage_paths_website_blog_posts
      AFTER INSERT OR UPDATE ON public.website_blog_posts
      FOR EACH ROW
      EXECUTE FUNCTION public.guard_reserved_storage_paths();
  END IF;

  IF pg_catalog.to_regclass('public.product_categories') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS trg_guard_reserved_storage_paths_product_categories ON public.product_categories;
    CREATE TRIGGER trg_guard_reserved_storage_paths_product_categories
      AFTER INSERT OR UPDATE ON public.product_categories
      FOR EACH ROW
      EXECUTE FUNCTION public.guard_reserved_storage_paths();
  END IF;

  IF pg_catalog.to_regclass('public.business_module_records') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS trg_guard_reserved_storage_paths_business_module_records ON public.business_module_records;
    CREATE TRIGGER trg_guard_reserved_storage_paths_business_module_records
      AFTER INSERT OR UPDATE ON public.business_module_records
      FOR EACH ROW
      EXECUTE FUNCTION public.guard_reserved_storage_paths();
  END IF;
END;
$$;

-- ------------------------------------------------------------------------------
-- 4. Upgrade admin_permanently_delete_website(4-arg) for complete multi-module
--    data & Storage asset erasure while preserving all 6-state safeguards.
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_permanently_delete_website(
  p_website_id uuid,
  p_admin_id uuid,
  p_confirm_subdomain text,
  p_reason text DEFAULT NULL::text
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
  v_clean_confirm TEXT;
  v_clean_reason TEXT;
  v_site_subdomain TEXT;
  v_site_full_domain TEXT;
  v_locked_store_id UUID := NULL;
  v_locked_store_owner_id UUID := NULL;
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
  v_extra_paths TEXT[] := ARRAY[]::TEXT[];
  v_extra_uncertain TEXT[] := ARRAY[]::TEXT[];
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
  v_has_non_website_module_rows BOOLEAN := false;
  v_has_non_website_blog_posts BOOLEAN := false;
  v_has_non_website_categories BOOLEAN := false;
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
  v_lock_rec RECORD;
  v_filtered_cleanup_paths JSONB := '[]'::jsonb;
  v_cleanup_item TEXT;
  v_has_res_conflict BOOLEAN := false;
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
          SELECT 1 FROM public.subscribed_websites sw
          WHERE sw.store_id = v_locked_store_id AND sw.id <> p_website_id
        ) INTO v_is_shared_store;
        IF v_is_shared_store THEN
          v_store_preserve_reasons := pg_catalog.array_append(v_store_preserve_reasons, 'sibling_websites');
        END IF;

        SELECT EXISTS (
          SELECT 1 FROM public.profiles pr
          WHERE pr.store_id = v_locked_store_id
            AND (v_site.user_id IS NULL OR pr.id IS DISTINCT FROM v_site.user_id)
        ) INTO v_has_other_profile;
        IF v_has_other_profile THEN
          v_store_preserve_reasons := pg_catalog.array_append(v_store_preserve_reasons, 'other_user_profile_store_link');
        END IF;

        SELECT EXISTS (
          SELECT 1 FROM public.profiles pr
          WHERE pr.id = v_site.user_id
            AND pr.store_id = v_locked_store_id
            AND COALESCE(pr.onboarding_completed, false) = true
        ) INTO v_has_owner_onboarded_profile;
        IF v_has_owner_onboarded_profile THEN
          v_store_preserve_reasons := pg_catalog.array_append(v_store_preserve_reasons, 'merchant_dashboard_onboarded_store');
        END IF;

        SELECT EXISTS (
          SELECT 1 FROM public.store_members sm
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
            SELECT 1 FROM public.products p
            WHERE p.store_id = v_locked_store_id
              AND (p.website_id IS NULL OR p.website_id IS DISTINCT FROM p_website_id)
          )
        ) INTO v_has_non_website_products;
        IF v_has_non_website_products THEN
          v_store_preserve_reasons := pg_catalog.array_append(v_store_preserve_reasons, 'non_website_or_shared_products');
        END IF;

        SELECT EXISTS (
          SELECT 1 FROM public.orders o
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
          SELECT 1 FROM public.customers c
          WHERE c.store_id = v_locked_store_id
            AND NOT EXISTS (
              SELECT 1 FROM public.orders o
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
          SELECT 1 FROM public.inventory_movements im
          WHERE im.store_id = v_locked_store_id
            AND NOT (im.product_id = ANY(COALESCE(v_exclusive_product_ids, ARRAY[]::UUID[])))
        ) INTO v_has_non_website_inventory;
        IF v_has_non_website_inventory THEN
          v_store_preserve_reasons := pg_catalog.array_append(v_store_preserve_reasons, 'non_website_inventory_movements');
        END IF;

        -- Additional store-exclusivity checks across newer GoAMAAS modules
        IF pg_catalog.to_regclass('public.business_module_records') IS NOT NULL THEN
          EXECUTE $sql$
            SELECT EXISTS (
              SELECT 1 FROM public.business_module_records bm
              WHERE bm.store_id = $1 AND bm.website_id IS DISTINCT FROM $2
            )
          $sql$ INTO v_has_non_website_module_rows USING v_locked_store_id, p_website_id;
          IF COALESCE(v_has_non_website_module_rows, false) THEN
            v_store_preserve_reasons := pg_catalog.array_append(v_store_preserve_reasons, 'non_website_business_module_records');
          END IF;
        END IF;

        IF pg_catalog.to_regclass('public.website_blog_posts') IS NOT NULL THEN
          EXECUTE $sql$
            SELECT EXISTS (
              SELECT 1 FROM public.website_blog_posts bp
              WHERE (pg_catalog.to_jsonb(bp)->>'store_id') = $1::TEXT
                AND bp.website_id IS DISTINCT FROM $2
            )
          $sql$ INTO v_has_non_website_blog_posts USING v_locked_store_id, p_website_id;
          IF COALESCE(v_has_non_website_blog_posts, false) THEN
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

        SELECT EXISTS (
          SELECT 1 FROM public.service_trials st
          WHERE st.store_id = v_locked_store_id
            AND st.service_category IN ('dashboard', 'ai_automation', 'landing_pages')
        ) INTO v_has_non_website_trials;
        IF v_has_non_website_trials THEN
          v_store_preserve_reasons := pg_catalog.array_append(v_store_preserve_reasons, 'non_website_service_workflows');
        END IF;

        SELECT EXISTS (
          SELECT 1 FROM public.payment_requests pr
          WHERE pr.store_id = v_locked_store_id
            AND (
              pr.service_type NOT IN ('website_subscription', 'website_package')
              OR pg_catalog.lower(pg_catalog.btrim(COALESCE(pr.service_id, ''))) IS DISTINCT FROM pg_catalog.lower(p_website_id::TEXT)
            )
        ) INTO v_has_non_website_payments;
        IF v_has_non_website_payments THEN
          v_store_preserve_reasons := pg_catalog.array_append(v_store_preserve_reasons, 'non_website_or_other_payment_requests');
        END IF;

        v_has_website_footprint := (
          COALESCE(pg_catalog.array_length(v_exclusive_product_ids, 1), 0) > 0
          OR EXISTS (SELECT 1 FROM public.orders o WHERE o.store_id = v_locked_store_id)
          OR EXISTS (
            SELECT 1 FROM public.payment_requests pr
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
             SELECT 1 FROM public.profiles pr
             WHERE pr.id = v_site.user_id AND pr.store_id = v_locked_store_id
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
          SELECT COUNT(*) INTO v_retained_store_orders FROM public.orders WHERE store_id = v_locked_store_id;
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
                SELECT 1 FROM public.subscribed_websites sw2
                WHERE sw2.store_id = p.store_id AND sw2.id <> p_website_id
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
          SELECT p.id, p.image_url FROM public.products p
          WHERE p.website_id = p_website_id ORDER BY p.id FOR UPDATE
        LOOP
          SELECT EXISTS (
            SELECT 1 FROM public.subscribed_websites sw2
            WHERE sw2.id <> p_website_id
              AND (
                sw2.store_id = (SELECT p2.store_id FROM public.products p2 WHERE p2.id = v_prod.id)
                OR (v_site.user_id IS NOT NULL AND sw2.user_id = v_site.user_id)
              )
              AND (
                EXISTS (
                  SELECT 1 FROM pg_catalog.jsonb_array_elements(
                    CASE WHEN pg_catalog.jsonb_typeof(sw2.config->'servicesOrProducts') = 'array'
                         THEN sw2.config->'servicesOrProducts' ELSE '[]'::jsonb END
                  ) AS item
                  WHERE pg_catalog.lower(COALESCE(NULLIF(item->>'productId', ''), item->>'id', '')) = pg_catalog.lower(v_prod.id::TEXT)
                )
                OR EXISTS (
                  SELECT 1 FROM pg_catalog.jsonb_array_elements(
                    CASE WHEN pg_catalog.jsonb_typeof(sw2.config->'items') = 'array'
                         THEN sw2.config->'items' ELSE '[]'::jsonb END
                  ) AS item2
                  WHERE pg_catalog.lower(COALESCE(NULLIF(item2->>'productId', ''), item2->>'id', '')) = pg_catalog.lower(v_prod.id::TEXT)
                )
                OR EXISTS (
                  SELECT 1 FROM pg_catalog.jsonb_array_elements(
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

    -- Count retained legal/financial/subscription records for the erasure report
    SELECT COUNT(*) INTO v_retained_payment_requests
    FROM public.payment_requests pr
    WHERE pg_catalog.lower(pg_catalog.btrim(COALESCE(pr.service_id, ''))) = pg_catalog.lower(p_website_id::TEXT)
       OR (v_locked_store_id IS NOT NULL AND pr.store_id = v_locked_store_id);

    SELECT COUNT(*) INTO v_retained_service_trials
    FROM public.service_trials st
    WHERE v_locked_store_id IS NOT NULL AND st.store_id = v_locked_store_id;

    -- Determine all deleted products for asset collection
    IF v_exclusive_store_id IS NOT NULL THEN
      SELECT COALESCE(pg_catalog.array_agg(p.id), ARRAY[]::UUID[])
      INTO v_all_deleted_product_ids
      FROM public.products p WHERE p.store_id = v_exclusive_store_id;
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

    -- Collect candidate product image paths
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

    -- Collect candidate & uncertain refs from subscribed_websites.config
    v_candidate_site_paths := public.jsonb_collect_website_asset_paths(v_site.config);
    FOR v_uncertain_raw IN
      SELECT u FROM pg_catalog.unnest(public.jsonb_collect_uncertain_storage_refs(v_site.config)) AS u
    LOOP
      IF NOT (v_manual_review_paths @> pg_catalog.jsonb_build_array(v_uncertain_raw)) THEN
        v_manual_review_paths := v_manual_review_paths || pg_catalog.jsonb_build_array(v_uncertain_raw);
      END IF;
    END LOOP;

    -- Collect candidate & uncertain refs from website_blog_posts
    IF pg_catalog.to_regclass('public.website_blog_posts') IS NOT NULL THEN
      EXECUTE $sql$
        SELECT COALESCE(pg_catalog.array_agg(DISTINCT p), ARRAY[]::TEXT[])
        FROM public.website_blog_posts bp
        CROSS JOIN LATERAL pg_catalog.unnest(
          pg_catalog.array_cat(
            CASE WHEN public.extract_website_asset_path(pg_catalog.to_jsonb(bp)->>'cover_image_url') IS NOT NULL
                 THEN ARRAY[public.extract_website_asset_path(pg_catalog.to_jsonb(bp)->>'cover_image_url')]
                 ELSE ARRAY[]::TEXT[] END,
            pg_catalog.array_cat(
              public.extract_text_website_asset_paths(pg_catalog.to_jsonb(bp)->>'content'),
              public.extract_text_website_asset_paths(pg_catalog.to_jsonb(bp)->>'excerpt')
            )
          )
        ) AS p
        WHERE bp.website_id = $1
      $sql$ INTO v_extra_paths USING p_website_id;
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
        ) THEN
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

    -- Route any candidate path already holding a live or terminal reservation
    -- into manual_review_paths before cleanup job INSERT.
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
          IF NOT (v_manual_review_paths @> pg_catalog.jsonb_build_array(v_cleanup_item)) THEN
            v_manual_review_paths := v_manual_review_paths || pg_catalog.jsonb_build_array(v_cleanup_item);
          END IF;
        ELSE
          v_filtered_cleanup_paths := v_filtered_cleanup_paths || pg_catalog.jsonb_build_array(v_cleanup_item);
        END IF;
      END LOOP;
      v_cleanup_object_paths := v_filtered_cleanup_paths;
    END IF;

    v_manual_review_required := (pg_catalog.jsonb_array_length(v_manual_review_paths) > 0);
    v_initial_cleanup_status := CASE
      WHEN v_manual_review_required AND pg_catalog.jsonb_array_length(v_cleanup_object_paths) = 0
      THEN 'manual_review_required'
      ELSE 'pending'
    END;

    -- ------------------------------------------------------------------------
    -- Dependency-ordered erasure across ALL website-owned tables
    -- ------------------------------------------------------------------------
    -- 1. Product category assignments (website-scoped or belonging to deleted products/store)
    IF pg_catalog.to_regclass('public.product_category_assignments') IS NOT NULL THEN
      EXECUTE $sql$
        DELETE FROM public.product_category_assignments pca
        WHERE pca.website_id = $1
           OR ($2 IS NOT NULL AND pca.store_id = $2)
           OR (COALESCE(pg_catalog.array_length($3, 1), 0) > 0 AND pca.product_id = ANY($3))
      $sql$ USING p_website_id, v_exclusive_store_id, v_all_deleted_product_ids;
      GET DIAGNOSTICS v_deleted_category_assignments = ROW_COUNT;
    END IF;

    -- 2. Business module records (bookings, appointments, enrollments, etc.)
    IF pg_catalog.to_regclass('public.business_module_records') IS NOT NULL THEN
      EXECUTE 'DELETE FROM public.business_module_records WHERE website_id = $1'
      USING p_website_id;
      GET DIAGNOSTICS v_deleted_business_modules = ROW_COUNT;
    END IF;

    -- 3. Website blog posts (explicit delete even if FK lacks ON DELETE CASCADE)
    IF pg_catalog.to_regclass('public.website_blog_posts') IS NOT NULL THEN
      EXECUTE 'DELETE FROM public.website_blog_posts WHERE website_id = $1'
      USING p_website_id;
      GET DIAGNOSTICS v_deleted_blog_posts = ROW_COUNT;
    END IF;

    -- 4. Merchant checkout settings
    IF pg_catalog.to_regclass('public.merchant_checkout_settings') IS NOT NULL THEN
      EXECUTE $sql$
        DELETE FROM public.merchant_checkout_settings mcs
        WHERE mcs.website_id = $1
           OR ($2 IS NOT NULL AND mcs.store_id = $2)
      $sql$ USING p_website_id, v_exclusive_store_id;
      GET DIAGNOSTICS v_deleted_checkout_settings = ROW_COUNT;
    END IF;

    -- 5. Merchant encrypted payment gateway secrets (counts only — never reads secrets)
    IF pg_catalog.to_regclass('public.merchant_payment_gateway_secrets') IS NOT NULL THEN
      EXECUTE $sql$
        DELETE FROM public.merchant_payment_gateway_secrets mpgs
        WHERE mpgs.website_id = $1
           OR ($2 IS NOT NULL AND mpgs.store_id = $2)
      $sql$ USING p_website_id, v_exclusive_store_id;
      GET DIAGNOSTICS v_deleted_gateway_secrets = ROW_COUNT;
    END IF;

    -- 6. Website-scoped or exclusive-store product categories
    IF pg_catalog.to_regclass('public.product_categories') IS NOT NULL THEN
      EXECUTE $sql$
        DELETE FROM public.product_categories pc
        WHERE pc.website_id = $1
           OR ($2 IS NOT NULL AND pc.store_id = $2)
      $sql$ USING p_website_id, v_exclusive_store_id;
      GET DIAGNOSTICS v_deleted_categories = ROW_COUNT;
    END IF;

    -- 7. Products & inventory_movements when store is preserved or NULL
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

    -- 8. Website subscription root row
    DELETE FROM public.subscribed_websites WHERE id = p_website_id;

    -- 9. Reassign profiles.store_id & delete exclusive store (cascades orders, customers, store_members)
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

    -- Immutable permanent deletion audit log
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
        'storeMembers', v_deleted_members,
        'blogPosts', v_deleted_blog_posts,
        'businessModuleRecords', v_deleted_business_modules,
        'productCategories', v_deleted_categories,
        'productCategoryAssignments', v_deleted_category_assignments,
        'merchantCheckoutSettings', v_deleted_checkout_settings,
        'merchantPaymentGatewaySecrets', v_deleted_gateway_secrets
      ),
      'retainedCounts', jsonb_build_object(
        'paymentRequests', v_retained_payment_requests,
        'lifecycleAuditLogs', 1,
        'serviceTrials', v_retained_service_trials,
        'preservedStoreOrders', v_retained_store_orders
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
$function$;

-- ------------------------------------------------------------------------------
-- 5. Least-privilege ACLs & PostgREST schema reload
-- ------------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.extract_text_website_asset_paths(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.extract_text_website_asset_paths(TEXT) TO service_role;

REVOKE ALL ON FUNCTION public.extract_text_uncertain_storage_refs(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.extract_text_uncertain_storage_refs(TEXT) TO service_role;

REVOKE ALL ON FUNCTION public.find_surviving_website_asset_references(TEXT[], UUID, UUID[], UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.find_surviving_website_asset_references(TEXT[], UUID, UUID[], UUID) TO service_role;

REVOKE ALL ON FUNCTION public.guard_reserved_storage_paths() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.guard_reserved_storage_paths() TO service_role;

REVOKE ALL ON FUNCTION public.admin_permanently_delete_website(UUID, UUID, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_permanently_delete_website(UUID, UUID, TEXT, TEXT) TO service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;
