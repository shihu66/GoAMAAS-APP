-- ==============================================================================
-- GoAMAAS Website Erasure Management System — FORWARD-ONLY PRODUCTION MIGRATION
-- File: proposed_migrations/20261224_website_erasure_management_system.sql
--
-- TARGET: Production (rqmgnewipgqgmvzpbrfn) — post-20261223 12-function baseline
--
-- PRESERVES WITHOUT REGRESSION:
--   - Exact 6-state CHECK constraint ('reserved','failed','manual_review','referenced_aborted','deleted','released')
--   - Terminal 'deleted' immutability & permanent prohibition on 'released' / force-delete bypasses
--   - All existing customer data, audit logs, cleanup jobs, and reservation rows
--   - Existing service_role-only EXECUTE ACLs & SECURITY INVOKER isolation
--
-- UPGRADES:
--   1. Adds nullable-safe website_deletion_storage_cleanups.erasure_metadata JSONB
--      to persist deletion/retention counts & schema inventory audit snapshots.
--   2. Adds public.admin_detect_uninventoried_erasure_tables() so unknown tables
--      carrying website_id / store_id / storage URL columns are never silently skipped.
--   3. Adds public.diagnose_storage_path_references(text[], uuid, uuid[], uuid)
--      returning exact blocking records (table, recordId, column, websiteId,
--      subdomain, storeId, detail) across all inventoried tables.
--   4. Updates public.validate_storage_deletion_reservation_transition() to allow
--      controlled transition from ('failed','manual_review','referenced_aborted')
--      -> 'reserved' (token NULL) ONLY under transaction-local GUC
--      amaas.allow_verified_reverify = 'true' and expired/absent worker lease.
--   5. Upgrades public.admin_permanently_delete_website(4-arg) to also collect
--      exclusive deleted store logo_url / banner_url into candidate cleanup paths,
--      detect uninventoried module tables, and store structured erasure_metadata.
--   6. Adds public.admin_list_website_erasure_jobs(uuid, text, integer) covering ALL
--      cleanup jobs (completed, partial_failed, manual_review_required, pending,
--      skipped, plus audit-only deletions) with file totals & schema audit.
--   7. Adds public.admin_get_website_erasure_diagnostics(uuid, uuid) providing
--      per-object evidence, blocking DB records, lease state, and remediation hints.
--   8. Adds public.admin_reverify_website_erasure_paths(uuid, uuid, jsonb, text)
--      for safe operator-triggered fresh ownership/reference verification and
--      re-queueing of genuinely unreferenced exclusive paths (ZERO bypasses).
-- ==============================================================================

BEGIN;

-- ------------------------------------------------------------------------------
-- 0. STRICT POST-20261223 BASELINE PREFLIGHT (fails closed on ANY drift)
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
      ('public.extract_text_website_asset_paths(text)', 'cf718815f956d4177765ba5572b7b26a7673484d28e8193b7066123e6ffbe4d7'),
      ('public.extract_text_uncertain_storage_refs(text)', '49f7deffe3213abd503b44bc4386710b3c904b278b09953535e9336cf511e9a1'),
      ('public.find_surviving_website_asset_references(text[], uuid, uuid[], uuid)', '9b370f437f19a29f443354c63bc7ff6d7040a39f5c3cdf40380196ac2c9e6d0e'),
      ('public.guard_reserved_storage_paths()', 'f90794932c694acc90051d95d0899de30f5b471f96b7832b4014885e1a9fb2da'),
      ('public.admin_permanently_delete_website(uuid, uuid, text, text)', '36d0b4c759f81065f28647cd88fc8847ac6b4295df27b8c438a5799f0a0dd82b'),
      ('public.admin_delete_subscribed_website(uuid)', 'b1a63ee6461d15fcb4ee277afd3129ae3cf83eb48b10495d5c2f9ea06f9cbe99'),
      ('public.admin_verify_storage_paths_for_deletion(uuid, jsonb, uuid, uuid)', '90b54be3fcfd5ef044685cd483fd1be380983033340631b16e1aeb9e1cf41787'),
      ('public.admin_record_website_storage_cleanup_result(uuid, uuid, text, integer, jsonb, text, jsonb, jsonb, uuid)', 'b466f9b257600c675f184893af724d26e2323ab7c47a6ab6f419f49056850c89'),
      ('public.admin_recover_storage_deletion_reservation(uuid, uuid, jsonb, text, text)', '1576e2b933565da474ffa6a403e529a8b0c27d99e7152d4d45b97cd4fe49ba4b'),
      ('public.admin_get_pending_website_storage_cleanups(uuid, integer)', '49063fcef7297b57754607afec06951d80fd62123ba84a7158e05f8b281cbb0b'),
      ('public.admin_get_website_storage_cleanup_job(uuid, uuid)', 'cfee00eeb970fae04b4cf2fcb79b02730ad3c73bb1f754e9547d3fc8e2d0094e'),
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
      RAISE EXCEPTION 'PREFLIGHT_ABORT: Post-20261223 baseline drift on % (expected %, actual %).',
        v_rec.sig, v_rec.expected_sha, COALESCE(v_actual_sha, 'MISSING');
    END IF;
  END LOOP;
END;
$$;

-- ------------------------------------------------------------------------------
-- 1. ADDITIVE METADATA COLUMN (preserves all existing cleanup & reservation rows)
-- ------------------------------------------------------------------------------
ALTER TABLE public.website_deletion_storage_cleanups
  ADD COLUMN IF NOT EXISTS erasure_metadata JSONB NOT NULL DEFAULT '{}'::jsonb;

-- ------------------------------------------------------------------------------
-- 2. Schema drift guard: never silently skip unknown website/storage tables
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_detect_uninventoried_erasure_tables()
RETURNS JSONB
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog, public, pg_temp
AS $function$
  SELECT COALESCE(
    pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object(
        'tableName', tbl.table_name,
        'columns', tbl.cols
      )
      ORDER BY tbl.table_name
    ),
    '[]'::jsonb
  )
  FROM (
    SELECT
      c.relname::TEXT AS table_name,
      pg_catalog.array_agg(a.attname::TEXT ORDER BY a.attname::TEXT) AS cols
    FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    JOIN pg_catalog.pg_attribute a ON a.attrelid = c.oid
    WHERE n.nspname = 'public'
      AND c.relkind IN ('r', 'p')
      AND NOT a.attisdropped
      AND a.attnum > 0
      AND c.relname NOT IN (
        'product_category_assignments',
        'business_module_records',
        'website_blog_posts',
        'merchant_checkout_settings',
        'merchant_payment_gateway_secrets',
        'product_categories',
        'inventory_movements',
        'products',
        'subscribed_websites',
        'orders',
        'customers',
        'store_members',
        'stores',
        'profiles',
        'payment_requests',
        'service_trials',
        'website_lifecycle_audit_logs',
        'website_deletion_storage_cleanups',
        'storage_deletion_reservations',
        'support_tickets',
        'payment_gateway_configs',
        'service_pricing_catalog',
        'product_category_migration_state',
        '_staging_fixture_provenance',
        'website_requests',
        'landing_pages',
        'invoices'
      )
      AND a.attname IN (
        'website_id',
        'store_id',
        'image_url',
        'cover_image_url',
        'logo_url',
        'banner_url',
        'avatar_url',
        'attachment_url',
        'file_url'
      )
    GROUP BY c.relname
  ) tbl;
$function$;

-- ------------------------------------------------------------------------------
-- 3. Evidence-based reference diagnostics across ALL inventoried DB tables
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.diagnose_storage_path_references(
  p_candidate_paths TEXT[],
  p_exclude_website_id UUID DEFAULT NULL,
  p_exclude_product_ids UUID[] DEFAULT ARRAY[]::UUID[],
  p_exclude_store_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  v_norm_candidates TEXT[];
  v_excl_prod_ids UUID[] := COALESCE(p_exclude_product_ids, ARRAY[]::UUID[]);
  v_refs JSONB := '[]'::jsonb;
  v_extra JSONB := '[]'::jsonb;
BEGIN
  SELECT COALESCE(
    pg_catalog.array_agg(DISTINCT pg_catalog.lower(pg_catalog.btrim(c))),
    ARRAY[]::TEXT[]
  )
  INTO v_norm_candidates
  FROM pg_catalog.unnest(COALESCE(p_candidate_paths, ARRAY[]::TEXT[])) AS c
  WHERE NULLIF(pg_catalog.btrim(COALESCE(c, '')), '') IS NOT NULL;

  IF COALESCE(pg_catalog.array_length(v_norm_candidates, 1), 0) = 0 THEN
    RETURN '[]'::jsonb;
  END IF;

  -- 1. products.image_url
  SELECT COALESCE(pg_catalog.jsonb_agg(item), '[]'::jsonb)
  INTO v_extra
  FROM (
    SELECT pg_catalog.jsonb_build_object(
      'objectPath', public.extract_website_asset_path(p.image_url),
      'table', 'products',
      'recordId', p.id::TEXT,
      'column', 'image_url',
      'websiteId', p.website_id,
      'subdomain', sw.subdomain,
      'businessName', p.name,
      'storeId', p.store_id,
      'detail', 'Active product record references this Storage path.'
    ) AS item
    FROM public.products p
    LEFT JOIN public.subscribed_websites sw ON sw.id = p.website_id
    WHERE NOT (p.id = ANY(v_excl_prod_ids))
      AND (p_exclude_store_id IS NULL OR p.store_id IS DISTINCT FROM p_exclude_store_id)
      AND public.extract_website_asset_path(p.image_url) IS NOT NULL
      AND pg_catalog.lower(public.extract_website_asset_path(p.image_url)) = ANY(v_norm_candidates)
    ORDER BY p.id
    LIMIT 100
  ) s;
  v_refs := v_refs || v_extra;

  -- 2. subscribed_websites.config
  SELECT COALESCE(pg_catalog.jsonb_agg(item), '[]'::jsonb)
  INTO v_extra
  FROM (
    SELECT pg_catalog.jsonb_build_object(
      'objectPath', rp,
      'table', 'subscribed_websites',
      'recordId', sw.id::TEXT,
      'column', 'config',
      'websiteId', sw.id,
      'subdomain', sw.subdomain,
      'businessName', sw.business_name,
      'storeId', sw.store_id,
      'ownerId', sw.user_id,
      'detail', 'Surviving website config/draft references this Storage path.'
    ) AS item
    FROM public.subscribed_websites sw
    CROSS JOIN LATERAL pg_catalog.unnest(public.jsonb_collect_website_asset_paths(sw.config)) AS rp
    WHERE (p_exclude_website_id IS NULL OR sw.id IS DISTINCT FROM p_exclude_website_id)
      AND sw.config IS NOT NULL
      AND pg_catalog.lower(rp) = ANY(v_norm_candidates)
    ORDER BY sw.id, rp
    LIMIT 100
  ) s;
  v_refs := v_refs || v_extra;

  -- 3. orders.items
  SELECT COALESCE(pg_catalog.jsonb_agg(item), '[]'::jsonb)
  INTO v_extra
  FROM (
    SELECT pg_catalog.jsonb_build_object(
      'objectPath', op,
      'table', 'orders',
      'recordId', o.id::TEXT,
      'column', 'items',
      'websiteId', o.website_id,
      'storeId', o.store_id,
      'detail', 'Historical order snapshot references this Storage path.'
    ) AS item
    FROM public.orders o
    CROSS JOIN LATERAL pg_catalog.unnest(public.jsonb_collect_website_asset_paths(o.items)) AS op
    WHERE (p_exclude_store_id IS NULL OR o.store_id IS DISTINCT FROM p_exclude_store_id)
      AND o.items IS NOT NULL
      AND pg_catalog.lower(op) = ANY(v_norm_candidates)
    ORDER BY o.id, op
    LIMIT 100
  ) s;
  v_refs := v_refs || v_extra;

  -- 4. stores.logo_url & stores.banner_url
  SELECT COALESCE(pg_catalog.jsonb_agg(item), '[]'::jsonb)
  INTO v_extra
  FROM (
    SELECT
      CASE
        WHEN pg_catalog.lower(COALESCE(public.extract_website_asset_path(pg_catalog.to_jsonb(st)->>'logo_url'), '')) = ANY(v_norm_candidates)
        THEN pg_catalog.jsonb_build_object(
          'objectPath', public.extract_website_asset_path(pg_catalog.to_jsonb(st)->>'logo_url'),
          'table', 'stores',
          'recordId', st.id::TEXT,
          'column', 'logo_url',
          'businessName', st.name,
          'storeId', st.id,
          'ownerId', st.owner_id,
          'detail', 'Surviving store logo references this Storage path.'
        )
        ELSE NULL
      END AS item
    FROM public.stores st
    WHERE (p_exclude_store_id IS NULL OR st.id IS DISTINCT FROM p_exclude_store_id)
      AND pg_catalog.lower(COALESCE(public.extract_website_asset_path(pg_catalog.to_jsonb(st)->>'logo_url'), '')) = ANY(v_norm_candidates)
    UNION ALL
    SELECT
      pg_catalog.jsonb_build_object(
        'objectPath', public.extract_website_asset_path(pg_catalog.to_jsonb(st)->>'banner_url'),
        'table', 'stores',
        'recordId', st.id::TEXT,
        'column', 'banner_url',
        'businessName', st.name,
        'storeId', st.id,
        'ownerId', st.owner_id,
        'detail', 'Surviving store banner references this Storage path.'
      ) AS item
    FROM public.stores st
    WHERE (p_exclude_store_id IS NULL OR st.id IS DISTINCT FROM p_exclude_store_id)
      AND pg_catalog.lower(COALESCE(public.extract_website_asset_path(pg_catalog.to_jsonb(st)->>'banner_url'), '')) = ANY(v_norm_candidates)
  ) s
  WHERE item IS NOT NULL;
  v_refs := v_refs || v_extra;

  -- 5. profiles.avatar_url
  SELECT COALESCE(pg_catalog.jsonb_agg(item), '[]'::jsonb)
  INTO v_extra
  FROM (
    SELECT pg_catalog.jsonb_build_object(
      'objectPath', public.extract_website_asset_path(pg_catalog.to_jsonb(pr)->>'avatar_url'),
      'table', 'profiles',
      'recordId', pr.id::TEXT,
      'column', 'avatar_url',
      'businessName', pr.full_name,
      'storeId', pr.store_id,
      'ownerId', pr.id,
      'detail', 'User profile avatar references this Storage path.'
    ) AS item
    FROM public.profiles pr
    WHERE public.extract_website_asset_path(pg_catalog.to_jsonb(pr)->>'avatar_url') IS NOT NULL
      AND pg_catalog.lower(public.extract_website_asset_path(pg_catalog.to_jsonb(pr)->>'avatar_url')) = ANY(v_norm_candidates)
    ORDER BY pr.id
    LIMIT 50
  ) s;
  v_refs := v_refs || v_extra;

  -- 6. support_tickets.messages
  IF pg_catalog.to_regclass('public.support_tickets') IS NOT NULL THEN
    EXECUTE $sql$
      SELECT COALESCE(pg_catalog.jsonb_agg(item), '[]'::jsonb)
      FROM (
        SELECT pg_catalog.jsonb_build_object(
          'objectPath', tp,
          'table', 'support_tickets',
          'recordId', st.id::TEXT,
          'column', 'messages',
          'ownerId', st.user_id,
          'detail', 'Retained support ticket message references this Storage path.'
        ) AS item
        FROM public.support_tickets st
        CROSS JOIN LATERAL pg_catalog.unnest(public.jsonb_collect_website_asset_paths(st.messages)) AS tp
        WHERE st.messages IS NOT NULL
          AND pg_catalog.lower(tp) = ANY($1)
        ORDER BY st.id, tp
        LIMIT 50
      ) s
    $sql$ INTO v_extra USING v_norm_candidates;
    v_refs := v_refs || COALESCE(v_extra, '[]'::jsonb);
  END IF;

  -- 7. website_blog_posts
  IF pg_catalog.to_regclass('public.website_blog_posts') IS NOT NULL THEN
    EXECUTE $sql$
      SELECT COALESCE(pg_catalog.jsonb_agg(item), '[]'::jsonb)
      FROM (
        SELECT pg_catalog.jsonb_build_object(
          'objectPath', bp_path,
          'table', 'website_blog_posts',
          'recordId', bp.id::TEXT,
          'column', 'cover_image_url/content/excerpt',
          'websiteId', bp.website_id,
          'subdomain', sw.subdomain,
          'storeId', bp.store_id,
          'detail', 'Surviving blog post references this Storage path.'
        ) AS item
        FROM public.website_blog_posts bp
        LEFT JOIN public.subscribed_websites sw ON sw.id = bp.website_id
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
        ORDER BY bp.id, bp_path
        LIMIT 50
      ) s
    $sql$ INTO v_extra USING v_norm_candidates, p_exclude_website_id;
    v_refs := v_refs || COALESCE(v_extra, '[]'::jsonb);
  END IF;

  -- 8. product_categories
  IF pg_catalog.to_regclass('public.product_categories') IS NOT NULL THEN
    EXECUTE $sql$
      SELECT COALESCE(pg_catalog.jsonb_agg(item), '[]'::jsonb)
      FROM (
        SELECT pg_catalog.jsonb_build_object(
          'objectPath', public.extract_website_asset_path(pg_catalog.to_jsonb(pc)->>'image_url'),
          'table', 'product_categories',
          'recordId', pc.id::TEXT,
          'column', 'image_url',
          'websiteId', pc.website_id,
          'subdomain', sw.subdomain,
          'storeId', pc.store_id,
          'detail', 'Surviving product category references this Storage path.'
        ) AS item
        FROM public.product_categories pc
        LEFT JOIN public.subscribed_websites sw ON sw.id = pc.website_id
        WHERE ($2 IS NULL OR pc.website_id IS DISTINCT FROM $2)
          AND ($3 IS NULL OR pc.store_id IS DISTINCT FROM $3)
          AND public.extract_website_asset_path(pg_catalog.to_jsonb(pc)->>'image_url') IS NOT NULL
          AND pg_catalog.lower(public.extract_website_asset_path(pg_catalog.to_jsonb(pc)->>'image_url')) = ANY($1)
        ORDER BY pc.id
        LIMIT 50
      ) s
    $sql$ INTO v_extra USING v_norm_candidates, p_exclude_website_id, p_exclude_store_id;
    v_refs := v_refs || COALESCE(v_extra, '[]'::jsonb);
  END IF;

  -- 9. business_module_records
  IF pg_catalog.to_regclass('public.business_module_records') IS NOT NULL THEN
    EXECUTE $sql$
      SELECT COALESCE(pg_catalog.jsonb_agg(item), '[]'::jsonb)
      FROM (
        SELECT pg_catalog.jsonb_build_object(
          'objectPath', bm_path,
          'table', 'business_module_records',
          'recordId', bm.id::TEXT,
          'column', 'payload',
          'websiteId', bm.website_id,
          'subdomain', sw.subdomain,
          'storeId', bm.store_id,
          'detail', 'Surviving business module record references this Storage path.'
        ) AS item
        FROM public.business_module_records bm
        LEFT JOIN public.subscribed_websites sw ON sw.id = bm.website_id
        CROSS JOIN LATERAL pg_catalog.unnest(public.jsonb_collect_website_asset_paths(bm.payload)) AS bm_path
        WHERE ($2 IS NULL OR bm.website_id IS DISTINCT FROM $2)
          AND bm.payload IS NOT NULL
          AND pg_catalog.lower(bm_path) = ANY($1)
        ORDER BY bm.id, bm_path
        LIMIT 50
      ) s
    $sql$ INTO v_extra USING v_norm_candidates, p_exclude_website_id;
    v_refs := v_refs || COALESCE(v_extra, '[]'::jsonb);
  END IF;

  RETURN COALESCE(v_refs, '[]'::jsonb);
END;
$function$;

-- ------------------------------------------------------------------------------
-- 4. Update validate_storage_deletion_reservation_transition():
--    Preserves ALL 6-state checks, terminal 'deleted' lock, and permanent ban on
--    'released' / mark_deleted, while allowing verified re-verification via
--    admin_reverify_website_erasure_paths() (amaas.allow_verified_reverify='true')
--    ONLY when worker lease is NULL or expired and target state is 'reserved'
--    with verification_token IS NULL (zero force-delete bypass).
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.validate_storage_deletion_reservation_transition()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  v_allow_delete_confirm BOOLEAN := COALESCE(pg_catalog.current_setting('amaas.allow_deletion_confirmation', true) = 'true', false);
  v_allow_verified_reverify BOOLEAN := COALESCE(pg_catalog.current_setting('amaas.allow_verified_reverify', true) = 'true', false);
BEGIN
  IF OLD.status = 'deleted' AND NEW.status IS DISTINCT FROM 'deleted' THEN
    RAISE EXCEPTION 'Invalid reservation state transition: cannot transition from terminal status "deleted" to "%".', NEW.status
      USING ERRCODE = 'check_violation';
  END IF;

  IF OLD.status = 'manual_review' AND NEW.status IS DISTINCT FROM 'manual_review' THEN
    IF NOT (
      v_allow_verified_reverify
      AND NEW.status = 'reserved'
      AND NEW.verification_token IS NULL
      AND (OLD.verification_token IS NULL OR OLD.expires_at <= NOW())
    ) THEN
      RAISE EXCEPTION 'Invalid reservation state transition: "manual_review" reservations must remain blocked indefinitely and cannot transition to "%".', NEW.status
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF OLD.status = 'referenced_aborted' AND NEW.status IS DISTINCT FROM 'referenced_aborted' THEN
    IF NOT (
      v_allow_verified_reverify
      AND NEW.status = 'reserved'
      AND NEW.verification_token IS NULL
      AND (OLD.verification_token IS NULL OR OLD.expires_at <= NOW())
    ) THEN
      RAISE EXCEPTION 'Invalid reservation state transition: cannot transition from "referenced_aborted" to "%".', NEW.status
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF OLD.status = 'released' AND NEW.status NOT IN ('released', 'reserved') THEN
    RAISE EXCEPTION 'Invalid reservation state transition: cannot transition directly from "released" to "%".', NEW.status
      USING ERRCODE = 'check_violation';
  END IF;

  -- Disable releasing any reservation back to unblocked writes because an external
  -- Supabase Storage HTTP DELETE request (timed out, 5xx, unrecorded, or failed)
  -- cannot be proven terminated.
  IF NEW.status = 'released' AND OLD.status IS DISTINCT FROM 'released' THEN
    RAISE EXCEPTION 'Invalid reservation state transition: releasing storage deletion reservation from "%" (requires explicit recovery) is disabled because external Storage DELETE requests cannot be proven terminated.', OLD.status
      USING ERRCODE = 'check_violation';
  END IF;

  -- Prevent rotating or clearing verification_token on an expired dispatched 'reserved' lease
  -- when staying in 'reserved'; stale dispatched leases must quarantine to 'manual_review'.
  IF OLD.status = 'reserved'
     AND NEW.status = 'reserved'
     AND OLD.verification_token IS NOT NULL
     AND OLD.expires_at <= NOW()
     AND NEW.verification_token IS DISTINCT FROM OLD.verification_token THEN
    IF NOT (
      v_allow_verified_reverify
      AND NEW.verification_token IS NULL
    ) THEN
      RAISE EXCEPTION 'Invalid reservation state transition: expired worker lease cannot rotate verification token and must quarantine in manual_review.'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  -- Positive confirmation required for 'deleted': never allowed via manual recovery.
  IF NEW.status = 'deleted' AND OLD.status IS DISTINCT FROM 'deleted' THEN
    IF NOT v_allow_delete_confirm THEN
      RAISE EXCEPTION 'Invalid reservation state transition: marking reservation deleted requires explicit admin recovery or confirmed Storage HTTP deletion.'
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD.status IS DISTINCT FROM 'reserved' THEN
      RAISE EXCEPTION 'Invalid reservation state transition: reservation must be in active "reserved" state before transitioning from "%" to deleted.', OLD.status
        USING ERRCODE = 'check_violation';
    END IF;
    IF OLD.verification_token IS NOT NULL THEN
      IF NEW.verification_token IS DISTINCT FROM OLD.verification_token THEN
        RAISE EXCEPTION 'Invalid reservation state transition: verification token mismatch prevents marking reservation deleted.'
          USING ERRCODE = 'check_violation';
      END IF;
      IF OLD.expires_at <= NOW() THEN
        RAISE EXCEPTION 'Invalid reservation state transition: expired worker lease cannot mark reservation deleted.'
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;

-- ------------------------------------------------------------------------------
-- 5. Upgrade admin_permanently_delete_website(4-arg):
--    - Collects exclusive deleted store logo_url & banner_url as Storage candidates
--    - Detects any uninventoried tables via admin_detect_uninventoried_erasure_tables()
--    - Records structured erasure_metadata (deletedCounts, retainedCounts, schemaAudit)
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
    v_erasure_metadata := jsonb_build_object(
      'deletedCounts', v_deleted_counts_json,
      'retainedCounts', v_retained_counts_json,
      'uninventoriedTables', v_uninventoried_tables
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
-- 6. List ALL website erasure jobs (completed, failed, manual_review, pending,
--    skipped, plus audit-only deletions without cleanup rows) with file counts.
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_list_website_erasure_jobs(
  p_admin_id uuid,
  p_status_filter text DEFAULT 'all'::text,
  p_limit integer DEFAULT 100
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
  v_safe_limit INTEGER := LEAST(GREATEST(COALESCE(p_limit, 100), 1), 300);
  v_clean_filter TEXT := pg_catalog.lower(pg_catalog.btrim(COALESCE(p_status_filter, 'all')));
  v_items JSONB := '[]'::jsonb;
  v_uninventoried JSONB := '[]'::jsonb;
BEGIN
  v_active_role := COALESCE(NULLIF(pg_catalog.current_setting('role', true), ''), 'none');
  IF v_active_role IN ('authenticated', 'anon') THEN
    RAISE EXCEPTION 'Access denied: Erasure job listing requires service_role.';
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
    RAISE EXCEPTION 'Access denied: Erasure job listing requires verified service_role execution.';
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
    RAISE EXCEPTION 'Only verified primary platform administrators can inspect website erasure jobs.';
  END IF;

  IF v_clean_filter NOT IN ('all', 'completed', 'partial_failed', 'failed', 'manual_review', 'manual_review_required', 'pending', 'in_progress', 'skipped') THEN
    v_clean_filter := 'all';
  END IF;

  v_uninventoried := public.admin_detect_uninventoried_erasure_tables();

  SELECT COALESCE(
    pg_catalog.jsonb_agg(row_obj ORDER BY (row_obj->>'createdAt') DESC, (row_obj->>'websiteId') DESC),
    '[]'::jsonb
  )
  INTO v_items
  FROM (
    SELECT *
    FROM (
      -- 1. All durable cleanup jobs
      SELECT
        pg_catalog.jsonb_build_object(
          'id', w.id,
          'websiteId', w.website_id,
          'auditLogId', w.audit_log_id,
          'ownerUserId', w.owner_user_id,
          'deletedStoreId', w.deleted_store_id,
          'preservedStoreId', w.preserved_store_id,
          'isSharedStore', w.is_shared_store,
          'storePreserved', w.store_preserved,
          'storePreservationReasons', w.store_preservation_reasons,
          'subdomain', w.subdomain,
          'businessName', w.business_name,
          'cleanupScopePrefixes', w.cleanup_scope_prefixes,
          'cleanupObjectPaths', w.cleanup_object_paths,
          'preservedReferencePaths', w.preserved_reference_paths,
          'manualReviewPaths', w.manual_review_paths,
          'manualReviewRequired', w.manual_review_required,
          'abortedReferencePaths', res_agg.aborted_paths,
          'postDeleteReferencedPaths', res_agg.post_delete_refs,
          'hasPostDeleteDanglingReferences', (pg_catalog.jsonb_array_length(res_agg.post_delete_refs) > 0),
          'deletedProductIds', w.deleted_product_ids,
          'deletedObjectPaths', w.deleted_object_paths,
          'failedObjectPaths', w.failed_object_paths,
          'cleanupStatus', w.cleanup_status,
          'deletedObjectsCount', w.deleted_objects_count,
          'attemptCount', w.attempt_count,
          'lastError', w.last_error,
          'lastAttemptAt', w.last_attempt_at,
          'completedAt', w.completed_at,
          'createdAt', w.created_at,
          'erasureMetadata', COALESCE(w.erasure_metadata, '{}'::jsonb),
          'auditOnlyRecord', false,
          'source', 'cleanup_job',
          'reservationCounts', res_agg.res_counts,
          'fileStats', pg_catalog.jsonb_build_object(
            'deletedFiles', pg_catalog.jsonb_array_length(COALESCE(w.deleted_object_paths, '[]'::jsonb)),
            'retainedFiles', (
              SELECT COUNT(*)::INTEGER
              FROM (
                SELECT pg_catalog.jsonb_array_elements_text(COALESCE(w.preserved_reference_paths, '[]'::jsonb)) AS p
                UNION
                SELECT pg_catalog.jsonb_array_elements_text(res_agg.aborted_paths) AS p
              ) ret
            ),
            'failedFiles', pg_catalog.jsonb_array_length(COALESCE(w.failed_object_paths, '[]'::jsonb)),
            'manualReviewFiles', pg_catalog.jsonb_array_length(COALESCE(w.manual_review_paths, '[]'::jsonb)),
            'unresolvedFiles', (
              SELECT COUNT(*)::INTEGER
              FROM (
                SELECT pg_catalog.jsonb_array_elements_text(COALESCE(w.failed_object_paths, '[]'::jsonb)) AS p
                UNION
                SELECT pg_catalog.jsonb_array_elements_text(COALESCE(w.manual_review_paths, '[]'::jsonb)) AS p
              ) unres
            ),
            'totalFiles', (
              SELECT COUNT(*)::INTEGER
              FROM (
                SELECT pg_catalog.jsonb_array_elements_text(COALESCE(w.deleted_object_paths, '[]'::jsonb)) AS p
                UNION
                SELECT pg_catalog.jsonb_array_elements_text(COALESCE(w.preserved_reference_paths, '[]'::jsonb)) AS p
                UNION
                SELECT pg_catalog.jsonb_array_elements_text(res_agg.aborted_paths) AS p
                UNION
                SELECT pg_catalog.jsonb_array_elements_text(COALESCE(w.failed_object_paths, '[]'::jsonb)) AS p
                UNION
                SELECT pg_catalog.jsonb_array_elements_text(COALESCE(w.manual_review_paths, '[]'::jsonb)) AS p
                UNION
                SELECT pg_catalog.jsonb_array_elements_text(COALESCE(w.cleanup_object_paths, '[]'::jsonb)) AS p
              ) tot
            )
          )
        ) AS row_obj,
        w.cleanup_status AS eff_status,
        w.manual_review_required AS eff_manual,
        w.created_at AS eff_created_at
      FROM public.website_deletion_storage_cleanups w
      CROSS JOIN LATERAL (
        SELECT
          COALESCE((
            SELECT pg_catalog.jsonb_agg(DISTINCT r.object_path ORDER BY r.object_path)
            FROM public.storage_deletion_reservations r
            WHERE r.website_id = w.website_id
              AND r.status = 'referenced_aborted'
          ), '[]'::jsonb) AS aborted_paths,
          COALESCE((
            SELECT pg_catalog.jsonb_agg(
              pg_catalog.jsonb_build_object(
                'objectPath', r.object_path,
                'referencedByTable', r.referenced_by_table,
                'reason', r.aborted_reason,
                'detectedAt', r.referenced_after_delete_at
              )
              ORDER BY r.object_path
            )
            FROM public.storage_deletion_reservations r
            WHERE r.website_id = w.website_id
              AND r.status = 'deleted'
              AND r.referenced_after_delete_at IS NOT NULL
          ), '[]'::jsonb) AS post_delete_refs,
          pg_catalog.jsonb_build_object(
            'reserved', (SELECT COUNT(*)::INTEGER FROM public.storage_deletion_reservations r WHERE r.website_id = w.website_id AND r.status = 'reserved'),
            'failed', (SELECT COUNT(*)::INTEGER FROM public.storage_deletion_reservations r WHERE r.website_id = w.website_id AND r.status = 'failed'),
            'manual_review', (SELECT COUNT(*)::INTEGER FROM public.storage_deletion_reservations r WHERE r.website_id = w.website_id AND r.status = 'manual_review'),
            'referenced_aborted', (SELECT COUNT(*)::INTEGER FROM public.storage_deletion_reservations r WHERE r.website_id = w.website_id AND r.status = 'referenced_aborted'),
            'deleted', (SELECT COUNT(*)::INTEGER FROM public.storage_deletion_reservations r WHERE r.website_id = w.website_id AND r.status = 'deleted'),
            'released', (SELECT COUNT(*)::INTEGER FROM public.storage_deletion_reservations r WHERE r.website_id = w.website_id AND r.status = 'released')
          ) AS res_counts
      ) res_agg

      UNION ALL

      -- 2. Legacy/ownerless zero-path delete audit rows lacking a cleanup job row
      SELECT
        pg_catalog.jsonb_build_object(
          'id', al.id,
          'websiteId', al.website_id,
          'auditLogId', al.id,
          'ownerUserId', NULL,
          'deletedStoreId', NULL,
          'preservedStoreId', NULL,
          'isSharedStore', false,
          'storePreserved', true,
          'storePreservationReasons', '[]'::jsonb,
          'subdomain', '',
          'businessName', COALESCE(al.reason, 'Deleted Website'),
          'cleanupScopePrefixes', '[]'::jsonb,
          'cleanupObjectPaths', '[]'::jsonb,
          'preservedReferencePaths', '[]'::jsonb,
          'manualReviewPaths', '[]'::jsonb,
          'manualReviewRequired', false,
          'abortedReferencePaths', '[]'::jsonb,
          'postDeleteReferencedPaths', '[]'::jsonb,
          'hasPostDeleteDanglingReferences', false,
          'deletedProductIds', '[]'::jsonb,
          'deletedObjectPaths', '[]'::jsonb,
          'failedObjectPaths', '[]'::jsonb,
          'cleanupStatus', 'skipped',
          'deletedObjectsCount', 0,
          'attemptCount', 0,
          'lastError', NULL,
          'lastAttemptAt', NULL,
          'completedAt', al.created_at,
          'createdAt', al.created_at,
          'erasureMetadata', '{}'::jsonb,
          'auditOnlyRecord', true,
          'source', 'audit_log_only',
          'reservationCounts', pg_catalog.jsonb_build_object(
            'reserved', 0, 'failed', 0, 'manual_review', 0, 'referenced_aborted', 0, 'deleted', 0, 'released', 0
          ),
          'fileStats', pg_catalog.jsonb_build_object(
            'deletedFiles', 0, 'retainedFiles', 0, 'failedFiles', 0, 'manualReviewFiles', 0, 'unresolvedFiles', 0, 'totalFiles', 0
          )
        ) AS row_obj,
        'skipped'::TEXT AS eff_status,
        false AS eff_manual,
        al.created_at AS eff_created_at
      FROM public.website_lifecycle_audit_logs al
      WHERE al.action = 'delete'
        AND al.website_id IS NOT NULL
        AND NOT EXISTS (
          SELECT 1
          FROM public.website_deletion_storage_cleanups w
          WHERE w.website_id = al.website_id
        )
    ) combined
    WHERE (
      v_clean_filter = 'all'
      OR (v_clean_filter = 'completed' AND eff_status IN ('completed', 'skipped') AND NOT eff_manual)
      OR (v_clean_filter IN ('failed', 'partial_failed') AND eff_status = 'partial_failed')
      OR (v_clean_filter IN ('manual_review', 'manual_review_required') AND (eff_status = 'manual_review_required' OR eff_manual))
      OR (v_clean_filter IN ('pending', 'in_progress') AND eff_status = 'pending')
      OR (v_clean_filter = 'skipped' AND eff_status = 'skipped')
    )
    ORDER BY eff_created_at DESC
    LIMIT v_safe_limit
  ) filtered;

  RETURN pg_catalog.jsonb_build_object(
    'success', true,
    'jobs', v_items,
    'schemaAudit', pg_catalog.jsonb_build_object(
      'uninventoriedTables', v_uninventoried,
      'hasUninventoriedTables', (pg_catalog.jsonb_array_length(v_uninventoried) > 0)
    )
  );
END;
$function$;

-- ------------------------------------------------------------------------------
-- 7. Deep per-object evidence & diagnostics for Website Erasure Center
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

    v_scope_ok := (
      v_job.owner_user_id IS NOT NULL
      AND v_norm_path IS NOT NULL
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
      )
    );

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
          WHEN v_job.preserved_store_id IS NOT NULL
               AND v_path_lower LIKE pg_catalog.lower(COALESCE(v_job.owner_user_id::TEXT, '') || '/' || v_job.preserved_store_id::TEXT || '/%')
          THEN 'Object resides under preserved store directory (' || v_job.preserved_store_id::TEXT || '), which remains active for merchant/sibling use.'
          ELSE 'Object path prefix does not match deleted website ID (' || p_website_id::TEXT || ') or an exclusively deleted store.'
        END;
        v_remediation := 'Object preserved to prevent deleting shared, merchant-store, or cross-tenant data.';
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
-- 8. Controlled fresh verification & safe re-queue for manual-review / failed
--    items (ZERO force-delete / release / mark_deleted bypasses).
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

    v_scope_ok := (
      v_job.owner_user_id IS NOT NULL
      AND v_norm_path IS NOT NULL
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
          'code', 'OWNERSHIP_NOT_PROVEN',
          'reason', CASE
            WHEN v_job.owner_user_id IS NULL THEN 'Website owner user_id is missing; ownership cannot be verified automatically.'
            WHEN v_norm_path IS NULL THEN 'Object resides outside canonical website-assets bucket or has an invalid path.'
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
-- 9. Strict service_role-only ACLs & owner alignment across all functions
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
    'public.admin_detect_uninventoried_erasure_tables()',
    'public.diagnose_storage_path_references(text[], uuid, uuid[], uuid)',
    'public.validate_storage_deletion_reservation_transition()',
    'public.admin_permanently_delete_website(uuid, uuid, text, text)',
    'public.admin_list_website_erasure_jobs(uuid, text, integer)',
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
