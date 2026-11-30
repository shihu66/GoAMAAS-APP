-- ==============================================================================
-- GoAMAAS Forward-Only Follow-Up Migration
-- Target File: proposed_migrations/20261201_fix_storage_cleanup_retry_recording.sql
--
-- Purpose:
--   Updates public.admin_record_website_storage_cleanup_result() so that
--   positively confirmed deleted reservations (transitioned to 'deleted' with
--   a valid non-expired p_verification_token) are updated in
--   public.storage_deletion_reservations BEFORE computing v_next_manual_paths.
--
--   Previously, v_next_manual_paths checked r.status IN ('reserved', 'failed',
--   'manual_review') before the UPDATE to 'deleted' ran, causing any path that
--   was promoted from manual_review_paths and just deleted to be immediately
--   re-inserted into manual_review_paths and keeping cleanup_status stuck at
--   'manual_review_required'.
--
-- Prerequisites:
--   - 20261123_admin_permanent_website_deletion.sql must already be applied.
--   - 20261130_fix_general_storage_cleanup.sql must already be applied.
-- ==============================================================================

BEGIN;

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

    -- Transition positively confirmed deleted reservations (holding active, matching, non-expired lease) to 'deleted'
    -- BEFORE recomputing v_next_manual_paths so newly deleted paths promoted from manual_review_paths clear cleanly.
    IF v_added_deleted_count > 0 THEN
      PERFORM pg_catalog.set_config('amaas.allow_deletion_confirmation', 'true', true);
      UPDATE public.storage_deletion_reservations
      SET
        status = 'deleted',
        verification_token = COALESCE(p_verification_token, verification_token),
        updated_at = NOW()
      WHERE website_id = p_website_id
        AND status = 'reserved'
        AND (
          verification_token IS NULL
          OR (
            p_verification_token IS NOT NULL
            AND verification_token = p_verification_token
            AND expires_at > NOW()
          )
        )
        AND object_path_lower = ANY(
          SELECT pg_catalog.lower(u) FROM pg_catalog.unnest(v_new_deleted_paths) AS u
        );
      PERFORM pg_catalog.set_config('amaas.allow_deletion_confirmation', '', true);
    END IF;
  ELSE
    v_merged_deleted_json := COALESCE(v_existing.deleted_object_paths, '[]'::jsonb);
    v_added_deleted_count := GREATEST(0, COALESCE(p_deleted_count, 0));
  END IF;

  -- Transition failed or unconfirmed paths to 'failed' so they continue blocking new references
  IF p_failed_paths IS NOT NULL AND pg_catalog.jsonb_typeof(p_failed_paths) = 'array' AND pg_catalog.jsonb_array_length(p_failed_paths) > 0 THEN
    UPDATE public.storage_deletion_reservations
    SET
      status = 'failed',
      aborted_reason = COALESCE(NULLIF(pg_catalog.btrim(COALESCE(p_error, '')), ''), aborted_reason, 'Storage deletion failed or returned unconfirmed response'),
      updated_at = NOW()
    WHERE website_id = p_website_id
      AND status = 'reserved'
      AND (
        verification_token IS NULL
        OR (
          p_verification_token IS NOT NULL
          AND verification_token = p_verification_token
          AND expires_at > NOW()
        )
      )
      AND object_path_lower = ANY(
        SELECT pg_catalog.lower(f) FROM pg_catalog.jsonb_array_elements_text(p_failed_paths) AS f
      );
  END IF;

  -- Transition ambiguous / manual review paths to 'manual_review' indefinitely
  IF p_manual_review_paths IS NOT NULL AND pg_catalog.jsonb_typeof(p_manual_review_paths) = 'array' AND pg_catalog.jsonb_array_length(p_manual_review_paths) > 0 THEN
    UPDATE public.storage_deletion_reservations
    SET
      status = 'manual_review',
      aborted_reason = COALESCE(NULLIF(pg_catalog.btrim(COALESCE(p_error, '')), ''), aborted_reason, 'Flagged for manual review due to ambiguous cleanup or verification failure'),
      updated_at = NOW()
    WHERE website_id = p_website_id
      AND status IN ('reserved', 'failed')
      AND (
        verification_token IS NULL
        OR (p_verification_token IS NOT NULL AND verification_token = p_verification_token)
        OR expires_at <= NOW()
      )
      AND object_path_lower = ANY(
        SELECT pg_catalog.lower(m) FROM pg_catalog.jsonb_array_elements_text(p_manual_review_paths) AS m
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

  -- Never allow quarantined reservations in manual_review (or existing review paths backed by
  -- active/failed/manual_review reservations) to be dropped, while letting explicit operator-supplied
  -- p_manual_review_paths apply when no backing reservation remains in manual_review.
  SELECT COALESCE(
    pg_catalog.jsonb_agg(DISTINCT x ORDER BY x),
    '[]'::jsonb
  )
  INTO v_next_manual_paths
  FROM (
    SELECT pg_catalog.jsonb_array_elements_text(
      CASE
        WHEN p_manual_review_paths IS NOT NULL AND pg_catalog.jsonb_typeof(p_manual_review_paths) = 'array'
          THEN p_manual_review_paths
        ELSE COALESCE(v_existing.manual_review_paths, '[]'::jsonb)
      END
    ) AS x
    UNION
    SELECT r.object_path AS x
    FROM public.storage_deletion_reservations r
    WHERE r.website_id = p_website_id
      AND r.status = 'manual_review'
    UNION
    SELECT ex AS x
    FROM pg_catalog.jsonb_array_elements_text(COALESCE(v_existing.manual_review_paths, '[]'::jsonb)) AS ex
    WHERE EXISTS (
      SELECT 1
      FROM public.storage_deletion_reservations r
      WHERE r.website_id = p_website_id
        AND r.object_path_lower = pg_catalog.lower(ex)
        AND r.status IN ('reserved', 'failed', 'manual_review')
    )
  ) merged_manual;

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

  v_next_manual_required := (
    pg_catalog.jsonb_array_length(v_next_manual_paths) > 0
    OR v_clean_status = 'manual_review_required'
    OR (p_manual_review_paths IS NULL AND COALESCE(v_existing.manual_review_required, false))
    OR EXISTS (
      SELECT 1
      FROM public.storage_deletion_reservations r
      WHERE r.website_id = p_website_id
        AND r.status = 'manual_review'
    )
  );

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

  v_next_status := CASE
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
    'deletedObjectsCount', v_row.deleted_objects_count,
    'attemptCount', v_row.attempt_count,
    'lateConcurrentReferencePaths', pg_catalog.to_jsonb(COALESCE(v_late_aborted_paths, ARRAY[]::TEXT[]))
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_record_website_storage_cleanup_result(UUID, UUID, TEXT, INTEGER, JSONB, TEXT, JSONB, JSONB, UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_record_website_storage_cleanup_result(UUID, UUID, TEXT, INTEGER, JSONB, TEXT, JSONB, JSONB, UUID) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_record_website_storage_cleanup_result(UUID, UUID, TEXT, INTEGER, JSONB, TEXT, JSONB, JSONB, UUID) TO service_role;

COMMIT;
