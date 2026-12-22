-- ==============================================================================
-- GoAMAAS Finding 1 Forward-Only Patch Migration (PROPOSED — DO NOT AUTO-RUN)
-- File: proposed_migrations/20261221_fix_finding1_storage_lock_order_alias.sql
--
-- Fixes confirmed PostgreSQL runtime error 42703 (column "path_lower" does not exist)
-- caused by applying COLLATE "C" to the output alias path_lower directly in ORDER BY
-- inside two loops introduced by 20261220_fix_storage_reservation_expiry_and_token_fencing.sql:
--   1. public.admin_verify_storage_paths_for_deletion(uuid, jsonb, uuid, uuid)
--      OLD normalized prosrc SHA-256: 3670d90ce8696c1f4bc74200120b537728253b4d6e693501a42d28f7c12569a7
--      NEW normalized prosrc SHA-256: 2b73a39971ca2f4d4bf92a2b7dd6865e4241ce2a947c80582d977fcd2e99cb8e
--   2. public.admin_record_website_storage_cleanup_result(uuid, uuid, text, integer, jsonb, text, jsonb, jsonb, uuid)
--      OLD normalized prosrc SHA-256: c11a738f86164462ffce4c5e8477c42a24357fe15883c88542a9a7cfc3d0e54a
--      NEW normalized prosrc SHA-256: 39065888822750bf144b1fc2c88734530e1e9f2523199ef03855be75574e511e
--
-- Scope:
--   - ONLY wraps the two invalid ORDER BY loops in a subquery (AS t) ordering by
--     t.lock_key, t.path_lower COLLATE "C", t.orig_path.
--   - Preserves ALL original logic, signatures, SECURITY INVOKER, VOLATILE,
--     pinned search_path, token fencing, expiry checks, advisory lock ordering,
--     ownerless guards, JSON responses, owner alignment, and service_role-only ACLs.
--   - Does NOT alter any table, index, trigger, or other function.
--
-- Environment: STAGING ONLY (umiheyukaddfaupsyooh) after manual preflight check.
-- Production (rqmgnewipgqgmvzpbrfn) MUST REMAIN COMPLETELY UNTOUCHED.
-- ==============================================================================

BEGIN;

-- Statement 1: Fail-closed preflight validating exact applied baseline SHA-256 digests
DO $preflight$
DECLARE
  v_check RECORD;
  v_oid OID;
  v_norm_body TEXT;
  v_sha256 TEXT;
  v_owner_nullable BOOLEAN;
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
    RAISE EXCEPTION 'Preflight failed: public.website_deletion_storage_cleanups.owner_user_id must remain nullable.';
  END IF;

  FOR v_check IN
    SELECT *
    FROM (VALUES
      ('public.admin_verify_storage_paths_for_deletion(uuid, jsonb, uuid, uuid)', '3670d90ce8696c1f4bc74200120b537728253b4d6e693501a42d28f7c12569a7'),
      ('public.admin_record_website_storage_cleanup_result(uuid, uuid, text, integer, jsonb, text, jsonb, jsonb, uuid)', 'c11a738f86164462ffce4c5e8477c42a24357fe15883c88542a9a7cfc3d0e54a')
    ) AS t(sig, expected_sha256)
  LOOP
    v_oid := pg_catalog.to_regprocedure(v_check.sig);
    IF v_oid IS NULL THEN
      RAISE EXCEPTION 'Preflight failed: required baseline function % not found.', v_check.sig;
    END IF;

    SELECT pg_catalog.btrim(
      pg_catalog.regexp_replace(
        pg_catalog.replace(p.prosrc, E'\r\n', E'\n'),
        E'\r',
        E'\n',
        'g'
      ),
      E' \t\n'
    )
    INTO v_norm_body
    FROM pg_catalog.pg_proc p
    WHERE p.oid = v_oid;

    v_sha256 := pg_catalog.encode(
      pg_catalog.sha256(pg_catalog.convert_to(v_norm_body, 'UTF8')),
      'hex'
    );

    IF v_sha256 IS DISTINCT FROM v_check.expected_sha256 THEN
      RAISE EXCEPTION 'Preflight failed: baseline SHA-256 mismatch for %. Expected %, got %.',
        v_check.sig, v_check.expected_sha256, v_sha256;
    END IF;
  END LOOP;
END $preflight$;

-- Statement 2: Replace public.admin_verify_storage_paths_for_deletion(4-arg)
CREATE OR REPLACE FUNCTION public.admin_verify_storage_paths_for_deletion(
  p_admin_id UUID,
  p_candidate_paths JSONB,
  p_exclude_website_id UUID DEFAULT NULL,
  p_verification_token UUID DEFAULT NULL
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
  v_server_now TIMESTAMPTZ := NOW();
  v_lease_expires_at TIMESTAMPTZ := NULL;
  v_min_lease_expires_at TIMESTAMPTZ := NULL;
  v_candidates TEXT[] := ARRAY[]::TEXT[];
  v_cand_lower TEXT;
  v_referenced TEXT[] := ARRAY[]::TEXT[];
  v_referenced_lower TEXT[] := ARRAY[]::TEXT[];
  v_aborted TEXT[] := ARRAY[]::TEXT[];
  v_manual_review TEXT[] := ARRAY[]::TEXT[];
  v_stale_rejected TEXT[] := ARRAY[]::TEXT[];
  v_already_deleted TEXT[] := ARRAY[]::TEXT[];
  v_safe TEXT[] := ARRAY[]::TEXT[];
  v_token UUID;
  v_job RECORD;
  v_lock RECORD;
  v_res RECORD;
BEGIN
  v_active_role := COALESCE(NULLIF(pg_catalog.current_setting('role', true), ''), 'none');
  IF v_active_role IN ('authenticated', 'anon') THEN
    RAISE EXCEPTION 'Access denied: Storage path verification requires service_role.';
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
    RAISE EXCEPTION 'Access denied: Storage path verification requires verified service_role execution.';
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
    RAISE EXCEPTION 'Only verified primary platform administrators can verify storage cleanup paths.';
  END IF;

  -- Fail closed: website ID is required so reservations and leases are strictly fenced
  IF p_exclude_website_id IS NULL THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'MISSING_WEBSITE_ID',
      'message', 'Website ID is required to verify storage paths with reservation fencing.'
    );
  END IF;

  -- Tier 1: Website advisory lock
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('website_cleanup:' || p_exclude_website_id::TEXT, 0)
  );

  -- Tier 3: Cleanup job row lock
  SELECT id, owner_user_id, COALESCE(deleted_store_id, preserved_store_id) AS eff_store_id, store_preserved
  INTO v_job
  FROM public.website_deletion_storage_cleanups
  WHERE website_id = p_exclude_website_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'CLEANUP_JOB_NOT_FOUND',
      'message', 'No deleted-website storage cleanup record exists for this website ID.'
    );
  END IF;

  -- Fail closed for ownerless jobs (preserve Finding 2 manual-review isolation)
  IF v_job.owner_user_id IS NULL THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'OWNERLESS_JOB_MANUAL_REVIEW',
      'message', 'Ownerless cleanup jobs require manual review and cannot claim deletable storage leases.'
    );
  END IF;

  SELECT COALESCE(
    pg_catalog.array_agg(DISTINCT pg_catalog.ltrim(pg_catalog.btrim(elem), '/') ORDER BY pg_catalog.ltrim(pg_catalog.btrim(elem), '/')),
    ARRAY[]::TEXT[]
  )
  INTO v_candidates
  FROM pg_catalog.jsonb_array_elements_text(
    CASE WHEN p_candidate_paths IS NOT NULL AND pg_catalog.jsonb_typeof(p_candidate_paths) = 'array' THEN p_candidate_paths ELSE '[]'::jsonb END
  ) AS elem
  WHERE NULLIF(pg_catalog.btrim(elem), '') IS NOT NULL
    AND pg_catalog.strpos(elem, '..') = 0
    AND pg_catalog.strpos(elem, '\') = 0;

  v_token := COALESCE(p_verification_token, gen_random_uuid());
  v_lease_expires_at := v_server_now + INTERVAL '2 minutes';

  IF COALESCE(pg_catalog.array_length(v_candidates, 1), 0) = 0 THEN
    RETURN jsonb_build_object(
      'success', true,
      'verificationToken', v_token,
      'serverNow', v_server_now,
      'leaseExpiresAt', NULL,
      'safeToDeletePaths', '[]'::jsonb,
      'referencedPaths', '[]'::jsonb,
      'abortedPaths', '[]'::jsonb,
      'manualReviewPaths', '[]'::jsonb,
      'staleRejectedPaths', '[]'::jsonb,
      'alreadyDeletedPaths', '[]'::jsonb
    );
  END IF;

  -- Tier 4: Acquire sorted per-path advisory locks BEFORE checking references or mutating reservations
  FOR v_lock IN
    SELECT t.lock_key, t.path_lower
    FROM (
      SELECT DISTINCT
        pg_catalog.hashtextextended('storage_path:' || pg_catalog.lower(c), 0) AS lock_key,
        pg_catalog.lower(c) AS path_lower
      FROM pg_catalog.unnest(v_candidates) AS c
    ) t
    ORDER BY t.lock_key, t.path_lower COLLATE "C"
  LOOP
    PERFORM pg_catalog.pg_advisory_xact_lock(v_lock.lock_key);
  END LOOP;

  -- Live surviving-reference check while holding Tier 1, Tier 3, and Tier 4 locks
  v_referenced := COALESCE(
    public.find_surviving_website_asset_references(
      v_candidates,
      p_exclude_website_id,
      ARRAY[]::UUID[],
      NULL
    ),
    ARRAY[]::TEXT[]
  );

  SELECT COALESCE(pg_catalog.array_agg(DISTINCT pg_catalog.lower(r)), ARRAY[]::TEXT[])
  INTO v_referenced_lower
  FROM pg_catalog.unnest(v_referenced) AS r;

  -- Tier 5: Inspect and claim/validate each reservation in deterministic lock order
  FOR v_lock IN
    SELECT t.lock_key, t.path_lower, t.orig_path
    FROM (
      SELECT
        pg_catalog.hashtextextended('storage_path:' || pg_catalog.lower(c), 0) AS lock_key,
        pg_catalog.lower(c) AS path_lower,
        c AS orig_path
      FROM pg_catalog.unnest(v_candidates) AS c
    ) AS t
    ORDER BY t.lock_key, t.path_lower COLLATE "C", t.orig_path
  LOOP
    v_cand_lower := v_lock.path_lower;

    SELECT *
    INTO v_res
    FROM public.storage_deletion_reservations r
    WHERE r.object_path_lower = v_cand_lower
    FOR UPDATE;

    IF FOUND THEN
      IF v_res.status = 'referenced_aborted' THEN
        -- Never mutate referenced_aborted
        v_aborted := pg_catalog.array_append(v_aborted, v_res.object_path);
        CONTINUE;
      END IF;

      IF v_res.status = 'deleted' THEN
        IF v_cand_lower = ANY(v_referenced_lower) THEN
          -- Post-delete dangling reference: keep reported as referenced, never safe
          CONTINUE;
        END IF;
        v_already_deleted := pg_catalog.array_append(v_already_deleted, v_lock.orig_path);
        CONTINUE;
      END IF;

      -- Cross-website reservation ownership check
      IF v_res.website_id IS DISTINCT FROM p_exclude_website_id THEN
        v_manual_review := pg_catalog.array_append(v_manual_review, v_lock.orig_path);
        CONTINUE;
      END IF;

      -- Path is currently referenced by a surviving DB record
      IF v_cand_lower = ANY(v_referenced_lower) THEN
        CONTINUE;
      END IF;

      -- Status is 'reserved' and belongs to this website
      IF p_verification_token IS NOT NULL THEN
        -- Existing-token verification: must match non-NULL stored token AND be unexpired
        IF v_res.verification_token IS NULL
           OR v_res.verification_token IS DISTINCT FROM p_verification_token
           OR v_res.expires_at <= v_server_now THEN
          v_stale_rejected := pg_catalog.array_append(v_stale_rejected, v_lock.orig_path);
          CONTINUE;
        END IF;

        UPDATE public.storage_deletion_reservations
        SET
          expires_at = v_lease_expires_at,
          updated_at = v_server_now
        WHERE id = v_res.id;

        v_safe := pg_catalog.array_append(v_safe, v_lock.orig_path);
        v_min_lease_expires_at := COALESCE(LEAST(v_min_lease_expires_at, v_lease_expires_at), v_lease_expires_at);
      ELSE
        -- New claim (p_verification_token IS NULL):
        -- Never overwrite an active unexpired token (even for the same website)
        IF v_res.verification_token IS NOT NULL AND v_res.expires_at > v_server_now THEN
          v_stale_rejected := pg_catalog.array_append(v_stale_rejected, v_lock.orig_path);
          CONTINUE;
        END IF;

        -- Claim unclaimed (verification_token IS NULL) or expired (expires_at <= v_server_now) reservation
        UPDATE public.storage_deletion_reservations
        SET
          verification_token = v_token,
          reserved_at = v_server_now,
          expires_at = v_lease_expires_at,
          updated_at = v_server_now
        WHERE id = v_res.id;

        v_safe := pg_catalog.array_append(v_safe, v_lock.orig_path);
        v_min_lease_expires_at := COALESCE(LEAST(v_min_lease_expires_at, v_lease_expires_at), v_lease_expires_at);
      END IF;
    ELSE
      -- No reservation row exists yet
      IF v_cand_lower = ANY(v_referenced_lower) THEN
        CONTINUE;
      END IF;

      IF p_verification_token IS NOT NULL THEN
        -- Caller asserted an existing token for an unreserved path -> fail closed
        v_stale_rejected := pg_catalog.array_append(v_stale_rejected, v_lock.orig_path);
        CONTINUE;
      END IF;

      INSERT INTO public.storage_deletion_reservations (
        object_path,
        object_path_lower,
        website_id,
        owner_user_id,
        store_id,
        store_preserved,
        verification_token,
        status,
        reserved_at,
        expires_at,
        updated_at
      ) VALUES (
        v_lock.orig_path,
        v_cand_lower,
        p_exclude_website_id,
        v_job.owner_user_id,
        v_job.eff_store_id,
        COALESCE(v_job.store_preserved, true),
        v_token,
        'reserved',
        v_server_now,
        v_lease_expires_at,
        v_server_now
      );

      v_safe := pg_catalog.array_append(v_safe, v_lock.orig_path);
      v_min_lease_expires_at := COALESCE(LEAST(v_min_lease_expires_at, v_lease_expires_at), v_lease_expires_at);
    END IF;
  END LOOP;

  RETURN jsonb_build_object(
    'success', true,
    'verificationToken', v_token,
    'serverNow', v_server_now,
    'leaseExpiresAt', v_min_lease_expires_at,
    'safeToDeletePaths', pg_catalog.to_jsonb(
      COALESCE((SELECT pg_catalog.array_agg(DISTINCT x ORDER BY x) FROM pg_catalog.unnest(v_safe) AS x), ARRAY[]::TEXT[])
    ),
    'referencedPaths', pg_catalog.to_jsonb(
      COALESCE((
        SELECT pg_catalog.array_agg(DISTINCT x ORDER BY x)
        FROM pg_catalog.unnest(pg_catalog.array_cat(COALESCE(v_referenced, ARRAY[]::TEXT[]), COALESCE(v_aborted, ARRAY[]::TEXT[]))) AS x
      ), ARRAY[]::TEXT[])
    ),
    'abortedPaths', pg_catalog.to_jsonb(
      COALESCE((SELECT pg_catalog.array_agg(DISTINCT x ORDER BY x) FROM pg_catalog.unnest(v_aborted) AS x), ARRAY[]::TEXT[])
    ),
    'manualReviewPaths', pg_catalog.to_jsonb(
      COALESCE((SELECT pg_catalog.array_agg(DISTINCT x ORDER BY x) FROM pg_catalog.unnest(v_manual_review) AS x), ARRAY[]::TEXT[])
    ),
    'staleRejectedPaths', pg_catalog.to_jsonb(
      COALESCE((SELECT pg_catalog.array_agg(DISTINCT x ORDER BY x) FROM pg_catalog.unnest(v_stale_rejected) AS x), ARRAY[]::TEXT[])
    ),
    'alreadyDeletedPaths', pg_catalog.to_jsonb(
      COALESCE((SELECT pg_catalog.array_agg(DISTINCT x ORDER BY x) FROM pg_catalog.unnest(v_already_deleted) AS x), ARRAY[]::TEXT[])
    )
  );
END;
$$;

-- Statement 3: Replace public.admin_record_website_storage_cleanup_result(9-arg)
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
VOLATILE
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
  v_accepted_deleted_paths TEXT[] := ARRAY[]::TEXT[];
  v_rejected_reservation_paths TEXT[] := ARRAY[]::TEXT[];
  v_stale_lease_rejected BOOLEAN := false;
  v_merged_deleted_json JSONB;
  v_late_aborted_paths TEXT[] := ARRAY[]::TEXT[];
  v_added_deleted_count INTEGER := 0;
  v_lock RECORD;
  v_res RECORD;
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

  -- Prevent bare-count bypass: callers claiming deletions must pass explicit paths for token fencing
  IF (p_deleted_paths IS NULL OR pg_catalog.jsonb_typeof(p_deleted_paths) <> 'array' OR pg_catalog.jsonb_array_length(p_deleted_paths) = 0)
     AND COALESCE(p_deleted_count, 0) > 0 THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'MISSING_DELETED_PATHS_FOR_TOKEN_CHECK',
      'message', 'Non-zero deleted count requires explicit deleted paths for reservation token verification.'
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
     AND NOT v_next_manual_required
     AND COALESCE(pg_catalog.array_length(v_late_aborted_paths, 1), 0) = 0
     AND (p_deleted_paths IS NULL OR pg_catalog.jsonb_typeof(p_deleted_paths) <> 'array' OR pg_catalog.jsonb_array_length(p_deleted_paths) = 0) THEN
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

    IF COALESCE(pg_catalog.array_length(v_new_deleted_paths, 1), 0) > 0 AND v_existing.owner_user_id IS NOT NULL THEN
      -- Tier 4 -> Tier 5 deterministic locking & strict token/expiry fencing
      FOR v_lock IN
        SELECT t.lock_key, t.path_lower, t.orig_path
        FROM (
          SELECT
            pg_catalog.hashtextextended('storage_path:' || pg_catalog.lower(u), 0) AS lock_key,
            pg_catalog.lower(u) AS path_lower,
            u AS orig_path
          FROM pg_catalog.unnest(v_new_deleted_paths) AS u
        ) AS t
        ORDER BY t.lock_key, t.path_lower COLLATE "C", t.orig_path
      LOOP
        PERFORM pg_catalog.pg_advisory_xact_lock(v_lock.lock_key);

        SELECT r.id, r.website_id, r.status, r.verification_token, r.expires_at
        INTO v_res
        FROM public.storage_deletion_reservations r
        WHERE r.object_path_lower = v_lock.path_lower
        FOR UPDATE;

        IF FOUND
           AND v_res.website_id = p_website_id
           AND v_res.status = 'reserved'
           AND p_verification_token IS NOT NULL
           AND v_res.verification_token IS NOT NULL
           AND v_res.verification_token = p_verification_token
           AND v_res.expires_at > NOW() THEN
          UPDATE public.storage_deletion_reservations
          SET
            status = 'deleted',
            updated_at = NOW()
          WHERE id = v_res.id;

          v_accepted_deleted_paths := pg_catalog.array_append(v_accepted_deleted_paths, v_lock.orig_path);
        ELSE
          v_rejected_reservation_paths := pg_catalog.array_append(v_rejected_reservation_paths, v_lock.orig_path);
          v_stale_lease_rejected := true;
        END IF;
      END LOOP;
    ELSIF COALESCE(pg_catalog.array_length(v_new_deleted_paths, 1), 0) > 0 AND v_existing.owner_user_id IS NULL THEN
      -- Ownerless jobs cannot claim or mark deletable storage reservations
      v_rejected_reservation_paths := v_new_deleted_paths;
      v_stale_lease_rejected := true;
    END IF;

    v_added_deleted_count := COALESCE(pg_catalog.array_length(v_accepted_deleted_paths, 1), 0);

    SELECT COALESCE(pg_catalog.jsonb_agg(DISTINCT x ORDER BY x), '[]'::jsonb)
    INTO v_merged_deleted_json
    FROM (
      SELECT pg_catalog.jsonb_array_elements_text(COALESCE(v_existing.deleted_object_paths, '[]'::jsonb)) AS x
      UNION
      SELECT u AS x FROM pg_catalog.unnest(v_accepted_deleted_paths) AS u
    ) md;
  ELSE
    v_merged_deleted_json := COALESCE(v_existing.deleted_object_paths, '[]'::jsonb);
    v_added_deleted_count := 0;
  END IF;

  IF COALESCE(pg_catalog.array_length(v_rejected_reservation_paths, 1), 0) > 0 THEN
    SELECT COALESCE(pg_catalog.jsonb_agg(DISTINCT pg_catalog.btrim(x) ORDER BY pg_catalog.btrim(x)), '[]'::jsonb)
    INTO v_next_manual_paths
    FROM (
      SELECT pg_catalog.jsonb_array_elements_text(COALESCE(v_next_manual_paths, '[]'::jsonb)) AS x
      UNION
      SELECT u AS x FROM pg_catalog.unnest(v_rejected_reservation_paths) AS u
    ) merged_rej
    WHERE NULLIF(pg_catalog.btrim(x), '') IS NOT NULL;
    v_next_manual_required := true;
  END IF;

  v_next_status := CASE
    WHEN v_existing.owner_user_id IS NULL AND v_next_manual_required THEN 'manual_review_required'
    WHEN v_stale_lease_rejected THEN 'manual_review_required'
    WHEN v_clean_status = 'completed' AND (v_next_manual_required OR COALESCE(pg_catalog.array_length(v_late_aborted_paths, 1), 0) > 0)
      THEN 'manual_review_required'
    ELSE v_clean_status
  END;

  v_next_manual_required := (
    v_next_manual_required
    OR (v_clean_status = 'completed' AND COALESCE(pg_catalog.array_length(v_late_aborted_paths, 1), 0) > 0)
  );

  v_next_error := CASE
    WHEN v_next_status = 'completed' AND NOT v_next_manual_required THEN NULL
    WHEN v_stale_lease_rejected AND NULLIF(pg_catalog.btrim(COALESCE(p_error, '')), '') IS NULL
      THEN 'One or more deleted paths failed reservation token or lease-expiry fencing and were routed to manual review.'
    WHEN v_clean_status = 'completed' AND COALESCE(pg_catalog.array_length(v_late_aborted_paths, 1), 0) > 0 AND NULLIF(pg_catalog.btrim(COALESCE(p_error, '')), '') IS NULL
      THEN 'Late concurrent reference detected for reserved storage path(s); manual review required.'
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
    'rejectedReservationPaths', pg_catalog.to_jsonb(COALESCE(v_rejected_reservation_paths, ARRAY[]::TEXT[])),
    'staleLeaseRejected', v_stale_lease_rejected,
    'deletedObjectsCount', v_row.deleted_objects_count,
    'attemptCount', v_row.attempt_count
  );
END;
$$;

-- Statement 4: Align ownership to public.payment_requests owner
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

  IF v_pr_owner IS NULL OR v_pr_owner IN ('anon', 'authenticated', 'service_role') THEN
    RAISE EXCEPTION 'Owner alignment failed: invalid public.payment_requests owner "%".', COALESCE(v_pr_owner::TEXT, 'NULL');
  END IF;

  FOREACH v_fn_sig IN ARRAY ARRAY[
    'public.admin_verify_storage_paths_for_deletion(uuid, jsonb, uuid, uuid)',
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

-- Statements 5-10: Strict service_role-only EXECUTE privilege hardening
REVOKE ALL ON FUNCTION public.admin_verify_storage_paths_for_deletion(UUID, JSONB, UUID, UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_verify_storage_paths_for_deletion(UUID, JSONB, UUID, UUID) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_verify_storage_paths_for_deletion(UUID, JSONB, UUID, UUID) TO service_role;

REVOKE ALL ON FUNCTION public.admin_record_website_storage_cleanup_result(UUID, UUID, TEXT, INTEGER, JSONB, TEXT, JSONB, JSONB, UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_record_website_storage_cleanup_result(UUID, UUID, TEXT, INTEGER, JSONB, TEXT, JSONB, JSONB, UUID) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_record_website_storage_cleanup_result(UUID, UUID, TEXT, INTEGER, JSONB, TEXT, JSONB, JSONB, UUID) TO service_role;

-- Statement 11: In-transaction post-change invariant assertions
DO $post_assert$
DECLARE
  v_pr_owner_oid OID;
  v_check RECORD;
  v_oid OID;
  v_owner_oid OID;
  v_secdef BOOLEAN;
  v_vol "char";
  v_proconfig TEXT[];
  v_norm_body TEXT;
  v_sha256 TEXT;
BEGIN
  SELECT c.relowner INTO v_pr_owner_oid
  FROM pg_catalog.pg_class c
  WHERE c.oid = pg_catalog.to_regclass('public.payment_requests');

  FOR v_check IN
    SELECT *
    FROM (VALUES
      ('public.admin_verify_storage_paths_for_deletion(uuid, jsonb, uuid, uuid)', false, 'v'::"char", '2b73a39971ca2f4d4bf92a2b7dd6865e4241ce2a947c80582d977fcd2e99cb8e'),
      ('public.admin_record_website_storage_cleanup_result(uuid, uuid, text, integer, jsonb, text, jsonb, jsonb, uuid)', false, 'v'::"char", '39065888822750bf144b1fc2c88734530e1e9f2523199ef03855be75574e511e')
    ) AS t(sig, expect_secdef, expect_vol, expect_sha256)
  LOOP
    v_oid := pg_catalog.to_regprocedure(v_check.sig);
    IF v_oid IS NULL THEN
      RAISE EXCEPTION 'Post-assert failed: % not found.', v_check.sig;
    END IF;

    SELECT p.proowner, p.prosecdef, p.provolatile, p.proconfig,
           pg_catalog.btrim(
             pg_catalog.regexp_replace(
               pg_catalog.replace(p.prosrc, E'\r\n', E'\n'),
               E'\r',
               E'\n',
               'g'
             ),
             E' \t\n'
           )
    INTO v_owner_oid, v_secdef, v_vol, v_proconfig, v_norm_body
    FROM pg_catalog.pg_proc p
    WHERE p.oid = v_oid;

    IF v_owner_oid IS DISTINCT FROM v_pr_owner_oid THEN
      RAISE EXCEPTION 'Post-assert failed: % owner does not match public.payment_requests owner.', v_check.sig;
    END IF;
    IF v_secdef IS DISTINCT FROM v_check.expect_secdef THEN
      RAISE EXCEPTION 'Post-assert failed: % SECURITY DEFINER=% expected %.', v_check.sig, v_secdef, v_check.expect_secdef;
    END IF;
    IF v_vol IS DISTINCT FROM v_check.expect_vol THEN
      RAISE EXCEPTION 'Post-assert failed: % volatility=% expected %.', v_check.sig, v_vol, v_check.expect_vol;
    END IF;
    IF NOT EXISTS (
      SELECT 1
      FROM pg_catalog.unnest(COALESCE(v_proconfig, ARRAY[]::TEXT[])) AS cfg
      WHERE cfg ~ '^search_path=\s*"?pg_catalog"?\s*,\s*"?public"?\s*,\s*"?pg_temp"?\s*$'
    ) THEN
      RAISE EXCEPTION 'Post-assert failed: % search_path not pinned to pg_catalog, public, pg_temp.', v_check.sig;
    END IF;
    IF pg_catalog.has_function_privilege('anon', v_oid, 'EXECUTE')
       OR pg_catalog.has_function_privilege('authenticated', v_oid, 'EXECUTE')
       OR NOT pg_catalog.has_function_privilege('service_role', v_oid, 'EXECUTE') THEN
      RAISE EXCEPTION 'Post-assert failed: invalid EXECUTE ACL on %.', v_check.sig;
    END IF;
    IF pg_catalog.strpos(v_norm_body, 'ORDER BY lock_key, path_lower COLLATE "C", orig_path') > 0 THEN
      RAISE EXCEPTION 'Post-assert failed: % still contains invalid ORDER BY alias+COLLATE clause.', v_check.sig;
    END IF;
    IF pg_catalog.strpos(v_norm_body, 'ORDER BY t.lock_key, t.path_lower COLLATE "C", t.orig_path') = 0 THEN
      RAISE EXCEPTION 'Post-assert failed: % missing corrected subquery ORDER BY clause.', v_check.sig;
    END IF;

    v_sha256 := pg_catalog.encode(
      pg_catalog.sha256(pg_catalog.convert_to(v_norm_body, 'UTF8')),
      'hex'
    );
    IF v_sha256 IS DISTINCT FROM v_check.expect_sha256 THEN
      RAISE EXCEPTION 'Post-assert failed: SHA-256 mismatch for %. Expected %, got %.',
        v_check.sig, v_check.expect_sha256, v_sha256;
    END IF;
  END LOOP;
END $post_assert$;

NOTIFY pgrst, 'reload schema';

COMMIT;
