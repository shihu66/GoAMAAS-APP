-- ==============================================================================
-- GoAMAAS Finding 1 Forward-Only Remediation Migration (PROPOSED — DO NOT AUTO-RUN)
-- File: proposed_migrations/20261220_fix_storage_reservation_expiry_and_token_fencing.sql
--
-- Scope:
--   1. Fail-closed preflight validating exact baseline normalized SHA-256 digests
--      of all 6 replaced functions (post-20261219 Finding 2 state), 3-state status
--      CHECK constraint, nullable owner_user_id, and zero unexpected triggers on
--      public.website_deletion_storage_cleanups.
--   2. Partial index idx_storage_deletion_reservations_watched_lower covering
--      status IN ('reserved', 'deleted') for fast trigger lookups.
--   3. Replace public.guard_reserved_storage_paths() (SECURITY DEFINER):
--      - Short-circuits unchanged avatar_url / logo_url UPDATEs on profiles/stores.
--      - Removes expires_at > NOW() fast-path bypass; watches 'reserved' & 'deleted'.
--      - Locks strictly Tier 4 (sorted lock_key, object_path_lower COLLATE "C") -> Tier 5.
--      - Declares v_res RECORD and selects id, status, referenced_by_table, aborted_reason.
--      - Preserves status = 'deleted' and records post-delete dangling reference metadata
--        idempotently without touching website_deletion_storage_cleanups.
--   4. Replace public.admin_verify_storage_paths_for_deletion(4-arg) (SECURITY INVOKER,
--      VOLATILE, 2-minute lease): strict website_id & ownerless fail-closed checks,
--      Tier 1 -> Tier 3 -> Tier 4 -> Tier 5 locking, active-token protection,
--      expired-token rejection, expired unclaimed reclaim, and full contract fields.
--   5. Replace public.admin_record_website_storage_cleanup_result(9-arg) (SECURITY INVOKER,
--      VOLATILE): preserves ALL Finding 2 ownerless/attempt_count=0 UNION guards,
--      blocks bare-count bypass, enforces token & expiry fencing under Tier 4/5 locks,
--      exposes rejectedReservationPaths & staleLeaseRejected.
--   6. Replace public.admin_permanently_delete_website(4-arg) (SECURITY INVOKER,
--      VOLATILE): preserves Finding 2 ownerless branch verbatim, sorts Tier 4 by
--      (lock_key, path_lower COLLATE "C"), executes guarded reservation upsert BEFORE
--      single cleanup-job INSERT, blocking active unexpired tokens even for same website_id.
--   7. Replace both admin read RPCs (pure MVCC SELECT, no locks) to expose
--      preservedReferencePaths (merged with referenced_aborted only),
--      abortedReferencePaths, postDeleteReferencedPaths, and
--      hasPostDeleteDanglingReferences (including completed jobs with reference alerts).
--   8. Align ownership to public.payment_requests owner, enforce strict service_role-only
--      EXECUTE privileges, and run in-transaction post-asserts on all 6 new digests.
--
-- Environment: STAGING ONLY (umiheyukaddfaupsyooh) after manual review.
-- Production (rqmgnewipgqgmvzpbrfn) MUST REMAIN COMPLETELY UNTOUCHED.
-- ==============================================================================

BEGIN;

-- Statement 1: Fail-closed preflight verification before ANY schema or function change
DO $preflight$
DECLARE
  v_check RECORD;
  v_oid OID;
  v_norm_body TEXT;
  v_sha256 TEXT;
  v_owner_nullable BOOLEAN;
  v_status_check_ok BOOLEAN;
  v_wdsc_trigger_count INTEGER;
BEGIN
  IF pg_catalog.to_regclass('public.storage_deletion_reservations') IS NULL THEN
    RAISE EXCEPTION 'Preflight failed: public.storage_deletion_reservations table does not exist.';
  END IF;

  IF pg_catalog.to_regclass('public.website_deletion_storage_cleanups') IS NULL THEN
    RAISE EXCEPTION 'Preflight failed: public.website_deletion_storage_cleanups table does not exist.';
  END IF;

  -- Require Finding 2 nullable owner_user_id invariant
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
    RAISE EXCEPTION 'Preflight failed: public.website_deletion_storage_cleanups.owner_user_id must be nullable (apply Finding 2 migration 20261219 first).';
  END IF;

  -- Require 3-state status CHECK constraint on storage_deletion_reservations
  SELECT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_constraint c
    JOIN pg_catalog.pg_class t ON t.oid = c.conrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = 'public'
      AND t.relname = 'storage_deletion_reservations'
      AND c.contype = 'c'
      AND pg_catalog.pg_get_constraintdef(c.oid) ILIKE '%reserved%'
      AND pg_catalog.pg_get_constraintdef(c.oid) ILIKE '%referenced_aborted%'
      AND pg_catalog.pg_get_constraintdef(c.oid) ILIKE '%deleted%'
  ) INTO v_status_check_ok;

  IF NOT v_status_check_ok THEN
    RAISE EXCEPTION 'Preflight failed: expected 3-state status CHECK constraint on public.storage_deletion_reservations.';
  END IF;

  -- Require zero unexpected user triggers on website_deletion_storage_cleanups (lock-order proof)
  SELECT COUNT(*)
  INTO v_wdsc_trigger_count
  FROM pg_catalog.pg_trigger tg
  JOIN pg_catalog.pg_class t ON t.oid = tg.tgrelid
  JOIN pg_catalog.pg_namespace n ON n.oid = t.relnamespace
  WHERE n.nspname = 'public'
    AND t.relname = 'website_deletion_storage_cleanups'
    AND NOT tg.tgisinternal;

  IF v_wdsc_trigger_count > 0 THEN
    RAISE EXCEPTION 'Preflight failed: expected 0 non-internal triggers on public.website_deletion_storage_cleanups, found %.', v_wdsc_trigger_count;
  END IF;

  -- Verify exact normalized SHA-256 baseline digests for all 6 replaced functions
  FOR v_check IN
    SELECT *
    FROM (VALUES
      ('public.guard_reserved_storage_paths()', '7ea0a1e58b4bf51b73f63039d7034f0ede08be95421a7138075849c03dc8bfc9'),
      ('public.admin_verify_storage_paths_for_deletion(uuid, jsonb, uuid, uuid)', 'd02e283a5dd4c9cd7fe48d6b4a3f5d3272dc3aa12fd9bccfc073d5094a459eea'),
      ('public.admin_record_website_storage_cleanup_result(uuid, uuid, text, integer, jsonb, text, jsonb, jsonb, uuid)', '2823d7c8574176bf4ca40ce17617965694d87b620652342130cd74c423fc98d9'),
      ('public.admin_permanently_delete_website(uuid, uuid, text, text)', '622dc12707f4adc0c4e78f0ba7e80730b92719dd5dcba31b406757fdbca1a0d6'),
      ('public.admin_get_pending_website_storage_cleanups(uuid, integer)', '0a1a2f22743abd7ada312a7cb258a03aa4f586c8f7c8c048605cb7d8155861bb'),
      ('public.admin_get_website_storage_cleanup_job(uuid, uuid)', '73f92588692d9424bd85b57befe7db1cb6fc349e80ca69b6cbe0761e2b674f70')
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

-- Statement 2: Partial index supporting trigger lookups over status IN ('reserved', 'deleted')
CREATE INDEX IF NOT EXISTS idx_storage_deletion_reservations_watched_lower
  ON public.storage_deletion_reservations (object_path_lower)
  WHERE status IN ('reserved', 'deleted');

-- Statement 3: Replace public.guard_reserved_storage_paths()
CREATE OR REPLACE FUNCTION public.guard_reserved_storage_paths()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_written_paths TEXT[] := ARRAY[]::TEXT[];
  v_written_lower TEXT[] := ARRAY[]::TEXT[];
  v_single_path TEXT;
  v_lock RECORD;
  v_res RECORD;
BEGIN
  -- Short-circuit UPDATEs on profiles/stores when the tracked URL column did not change.
  -- This avoids unnecessary trigger work and eliminates the hidden UPDATE profiles SET store_id = ...
  -- lock-inversion edge during admin_permanently_delete_website().
  IF TG_OP = 'UPDATE' AND TG_TABLE_NAME = 'profiles' THEN
    IF (pg_catalog.to_jsonb(NEW)->>'avatar_url') IS NOT DISTINCT FROM (pg_catalog.to_jsonb(OLD)->>'avatar_url') THEN
      RETURN NULL;
    END IF;
  ELSIF TG_OP = 'UPDATE' AND TG_TABLE_NAME = 'stores' THEN
    IF (pg_catalog.to_jsonb(NEW)->>'logo_url') IS NOT DISTINCT FROM (pg_catalog.to_jsonb(OLD)->>'logo_url') THEN
      RETURN NULL;
    END IF;
  END IF;

  -- Fast O(1) bypass when no watched reservation ('reserved' or 'deleted') exists.
  -- Intentionally omits any expiry filter so expired 'reserved' rows and
  -- 'deleted' rows (post-delete dangling references) are never bypassed.
  IF NOT EXISTS (
    SELECT 1
    FROM public.storage_deletion_reservations r
    WHERE r.status IN ('reserved', 'deleted')
  ) THEN
    RETURN NULL;
  END IF;

  IF TG_TABLE_NAME = 'products' THEN
    v_single_path := public.extract_website_asset_path(NEW.image_url);
    IF v_single_path IS NOT NULL THEN
      v_written_paths := ARRAY[v_single_path];
    END IF;
  ELSIF TG_TABLE_NAME = 'subscribed_websites' THEN
    v_written_paths := public.jsonb_collect_website_asset_paths(NEW.config);
  ELSIF TG_TABLE_NAME = 'orders' THEN
    v_written_paths := public.jsonb_collect_website_asset_paths(NEW.items);
  ELSIF TG_TABLE_NAME = 'profiles' THEN
    v_single_path := public.extract_website_asset_path(pg_catalog.to_jsonb(NEW)->>'avatar_url');
    IF v_single_path IS NOT NULL THEN
      v_written_paths := ARRAY[v_single_path];
    END IF;
  ELSIF TG_TABLE_NAME = 'stores' THEN
    v_single_path := public.extract_website_asset_path(pg_catalog.to_jsonb(NEW)->>'logo_url');
    IF v_single_path IS NOT NULL THEN
      v_written_paths := ARRAY[v_single_path];
    END IF;
  ELSIF TG_TABLE_NAME = 'support_tickets' THEN
    v_written_paths := public.jsonb_collect_website_asset_paths(NEW.messages);
  END IF;

  IF COALESCE(pg_catalog.array_length(v_written_paths, 1), 0) = 0 THEN
    RETURN NULL;
  END IF;

  SELECT COALESCE(pg_catalog.array_agg(DISTINCT pg_catalog.lower(p)), ARRAY[]::TEXT[])
  INTO v_written_lower
  FROM pg_catalog.unnest(v_written_paths) AS p
  WHERE NULLIF(pg_catalog.btrim(COALESCE(p, '')), '') IS NOT NULL;

  IF COALESCE(pg_catalog.array_length(v_written_lower, 1), 0) = 0 THEN
    RETURN NULL;
  END IF;

  -- Tier 4 -> Tier 5 strictly ordered acquisition:
  -- Acquire advisory locks in deterministic (lock_key, object_path_lower COLLATE "C")
  -- order, then lock and re-read each reservation row FOR UPDATE.
  -- Never updates website_deletion_storage_cleanups (prevents lock-order cycles A/B/D).
  FOR v_lock IN
    SELECT t.lock_key, t.object_path_lower
    FROM (
      SELECT DISTINCT
        pg_catalog.hashtextextended('storage_path:' || r.object_path_lower, 0) AS lock_key,
        r.object_path_lower
      FROM public.storage_deletion_reservations r
      WHERE r.object_path_lower = ANY(v_written_lower)
        AND r.status IN ('reserved', 'deleted')
    ) t
    ORDER BY t.lock_key, t.object_path_lower COLLATE "C"
  LOOP
    PERFORM pg_catalog.pg_advisory_xact_lock(v_lock.lock_key);

    SELECT r.id, r.status, r.referenced_by_table, r.aborted_reason
    INTO v_res
    FROM public.storage_deletion_reservations r
    WHERE r.object_path_lower = v_lock.object_path_lower
    FOR UPDATE;

    IF NOT FOUND THEN
      CONTINUE;
    END IF;

    IF v_res.status = 'reserved' THEN
      UPDATE public.storage_deletion_reservations
      SET
        status = 'referenced_aborted',
        referenced_by_table = TG_TABLE_NAME,
        aborted_reason = 'Concurrent write to ' || TG_TABLE_NAME || ' referenced reserved object path',
        updated_at = NOW()
      WHERE id = v_res.id;
    ELSIF v_res.status = 'deleted'
      AND v_res.referenced_by_table IS NULL
      AND v_res.aborted_reason IS NULL THEN
      -- Preserve status = 'deleted' and original confirmed deletion history;
      -- record post-delete dangling reference metadata idempotently once.
      UPDATE public.storage_deletion_reservations
      SET
        referenced_by_table = TG_TABLE_NAME,
        aborted_reason = 'Post-delete reference written to ' || TG_TABLE_NAME || ' after confirmed Storage deletion; object already deleted (dangling reference).',
        updated_at = NOW()
      WHERE id = v_res.id;
    END IF;
  END LOOP;

  RETURN NULL;
END;
$$;

-- Statement 4: Replace public.admin_verify_storage_paths_for_deletion(4-arg)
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
    SELECT
      pg_catalog.hashtextextended('storage_path:' || pg_catalog.lower(c), 0) AS lock_key,
      pg_catalog.lower(c) AS path_lower,
      c AS orig_path
    FROM pg_catalog.unnest(v_candidates) AS c
    ORDER BY lock_key, path_lower COLLATE "C", orig_path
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

-- Statement 5: Replace public.admin_record_website_storage_cleanup_result(9-arg)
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
        SELECT
          pg_catalog.hashtextextended('storage_path:' || pg_catalog.lower(u), 0) AS lock_key,
          pg_catalog.lower(u) AS path_lower,
          u AS orig_path
        FROM pg_catalog.unnest(v_new_deleted_paths) AS u
        ORDER BY lock_key, path_lower COLLATE "C", orig_path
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

-- Statement 6: Replace public.admin_permanently_delete_website(4-arg)
CREATE OR REPLACE FUNCTION public.admin_permanently_delete_website(
  p_website_id UUID,
  p_admin_id UUID,
  p_confirm_subdomain TEXT,
  p_reason TEXT DEFAULT NULL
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
  v_reserved_paths_lower TEXT[] := ARRAY[]::TEXT[];
  v_conflicted_paths TEXT[] := ARRAY[]::TEXT[];
  v_lock RECORD;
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
      FOR v_lock IN
        SELECT t.lock_key, t.path_lower
        FROM (
          SELECT DISTINCT
            pg_catalog.hashtextextended('storage_path:' || pg_catalog.lower(p), 0) AS lock_key,
            pg_catalog.lower(p) AS path_lower
          FROM pg_catalog.unnest(v_all_candidate_paths) AS p
        ) t
        ORDER BY t.lock_key, t.path_lower COLLATE "C"
      LOOP
        PERFORM pg_catalog.pg_advisory_xact_lock(v_lock.lock_key);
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

      -- Immediately reserve candidate Storage paths BEFORE inserting the cleanup job row
      -- so any conflicted path (referenced_aborted, deleted, active unexpired token on
      -- ANY website including same website_id, or another website's unexpired reservation)
      -- is moved to manual_review_paths atomically prior to the single cleanup-job INSERT.
      IF pg_catalog.jsonb_array_length(v_cleanup_object_paths) > 0 THEN
        v_reserved_paths_lower := ARRAY[]::TEXT[];
        WITH upserted AS (
          INSERT INTO public.storage_deletion_reservations (
            object_path,
            object_path_lower,
            website_id,
            owner_user_id,
            store_id,
            store_preserved,
            verification_token,
            status,
            referenced_by_table,
            aborted_reason,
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
            NULL,
            'reserved',
            NULL,
            NULL,
            NOW(),
            NOW() + INTERVAL '15 minutes',
            NOW()
          FROM pg_catalog.jsonb_array_elements_text(v_cleanup_object_paths) AS cand
          ORDER BY
            pg_catalog.hashtextextended('storage_path:' || pg_catalog.lower(cand), 0),
            pg_catalog.lower(cand) COLLATE "C"
          ON CONFLICT (object_path_lower) DO UPDATE
          SET
            object_path = EXCLUDED.object_path,
            website_id = EXCLUDED.website_id,
            owner_user_id = EXCLUDED.owner_user_id,
            store_id = EXCLUDED.store_id,
            store_preserved = EXCLUDED.store_preserved,
            verification_token = NULL,
            status = 'reserved',
            referenced_by_table = NULL,
            aborted_reason = NULL,
            reserved_at = NOW(),
            expires_at = NOW() + INTERVAL '15 minutes',
            updated_at = NOW()
          WHERE public.storage_deletion_reservations.status = 'reserved'
            AND NOT (
              public.storage_deletion_reservations.verification_token IS NOT NULL
              AND public.storage_deletion_reservations.expires_at > NOW()
            )
            AND (
              public.storage_deletion_reservations.website_id = EXCLUDED.website_id
              OR public.storage_deletion_reservations.expires_at <= NOW()
            )
          RETURNING object_path_lower
        )
        SELECT COALESCE(pg_catalog.array_agg(object_path_lower), ARRAY[]::TEXT[])
        INTO v_reserved_paths_lower
        FROM upserted;

        SELECT COALESCE(pg_catalog.array_agg(DISTINCT cand ORDER BY cand), ARRAY[]::TEXT[])
        INTO v_conflicted_paths
        FROM pg_catalog.jsonb_array_elements_text(v_cleanup_object_paths) AS cand
        WHERE NOT (pg_catalog.lower(cand) = ANY(COALESCE(v_reserved_paths_lower, ARRAY[]::TEXT[])));

        IF COALESCE(pg_catalog.array_length(v_conflicted_paths, 1), 0) > 0 THEN
          SELECT COALESCE(pg_catalog.jsonb_agg(DISTINCT pg_catalog.btrim(x) ORDER BY pg_catalog.btrim(x)), '[]'::jsonb)
          INTO v_manual_review_paths
          FROM (
            SELECT pg_catalog.jsonb_array_elements_text(COALESCE(v_manual_review_paths, '[]'::jsonb)) AS x
            UNION
            SELECT u AS x FROM pg_catalog.unnest(v_conflicted_paths) AS u
          ) merged_conflicts
          WHERE NULLIF(pg_catalog.btrim(x), '') IS NOT NULL;

          SELECT COALESCE(pg_catalog.jsonb_agg(cand ORDER BY cand), '[]'::jsonb)
          INTO v_cleanup_object_paths
          FROM pg_catalog.jsonb_array_elements_text(v_cleanup_object_paths) AS cand
          WHERE pg_catalog.lower(cand) = ANY(COALESCE(v_reserved_paths_lower, ARRAY[]::TEXT[]));

          v_manual_review_required := (pg_catalog.jsonb_array_length(v_manual_review_paths) > 0);
          v_initial_cleanup_status := CASE
            WHEN v_manual_review_required AND pg_catalog.jsonb_array_length(v_cleanup_object_paths) = 0
            THEN 'manual_review_required'
            ELSE 'pending'
          END;
        END IF;
      END IF;

      -- Single INSERT after Tier 4/5 (proven wait-for out-degree = 0: Tier 1 exclusive,
      -- FK audit_log_id references our own uncommitted row, zero triggers on table).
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

-- Statement 7: Replace public.admin_get_pending_website_storage_cleanups(2-arg)
CREATE OR REPLACE FUNCTION public.admin_get_pending_website_storage_cleanups(
  p_admin_id UUID,
  p_limit INTEGER DEFAULT 50
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_active_role TEXT;
  v_is_service_or_owner BOOLEAN := false;
  v_safe_limit INTEGER := LEAST(GREATEST(COALESCE(p_limit, 50), 1), 200);
  v_items JSONB := '[]'::jsonb;
BEGIN
  v_active_role := COALESCE(NULLIF(pg_catalog.current_setting('role', true), ''), 'none');
  IF v_active_role IN ('authenticated', 'anon') THEN
    RAISE EXCEPTION 'Access denied: Storage cleanup lookup requires service_role.';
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
    RAISE EXCEPTION 'Access denied: Storage cleanup lookup requires verified service_role execution.';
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
    RAISE EXCEPTION 'Only verified primary platform administrators can inspect pending storage cleanups.';
  END IF;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', j.id,
        'websiteId', j.website_id,
        'auditLogId', j.audit_log_id,
        'ownerUserId', j.owner_user_id,
        'deletedStoreId', j.deleted_store_id,
        'preservedStoreId', j.preserved_store_id,
        'isSharedStore', j.is_shared_store,
        'storePreserved', j.store_preserved,
        'storePreservationReasons', j.store_preservation_reasons,
        'subdomain', j.subdomain,
        'businessName', j.business_name,
        'cleanupScopePrefixes', j.cleanup_scope_prefixes,
        'cleanupObjectPaths', j.cleanup_object_paths,
        'preservedReferencePaths', COALESCE((
          SELECT pg_catalog.jsonb_agg(DISTINCT x ORDER BY x)
          FROM (
            SELECT pg_catalog.jsonb_array_elements_text(
              CASE
                WHEN j.preserved_reference_paths IS NOT NULL AND pg_catalog.jsonb_typeof(j.preserved_reference_paths) = 'array'
                  THEN j.preserved_reference_paths
                ELSE '[]'::jsonb
              END
            ) AS x
            UNION
            SELECT sdr.object_path AS x
            FROM public.storage_deletion_reservations sdr
            WHERE sdr.website_id = j.website_id
              AND sdr.status = 'referenced_aborted'
          ) merged_preserved
        ), '[]'::jsonb),
        'abortedReferencePaths', COALESCE((
          SELECT pg_catalog.jsonb_agg(DISTINCT sdr.object_path ORDER BY sdr.object_path)
          FROM public.storage_deletion_reservations sdr
          WHERE sdr.website_id = j.website_id
            AND sdr.status = 'referenced_aborted'
        ), '[]'::jsonb),
        'postDeleteReferencedPaths', COALESCE((
          SELECT pg_catalog.jsonb_agg(
            jsonb_build_object(
              'objectPath', sdr.object_path,
              'referencedByTable', sdr.referenced_by_table,
              'reason', sdr.aborted_reason,
              'detectedAt', sdr.updated_at
            )
            ORDER BY sdr.object_path
          )
          FROM public.storage_deletion_reservations sdr
          WHERE sdr.website_id = j.website_id
            AND sdr.status = 'deleted'
            AND (
              sdr.referenced_by_table IS NOT NULL
              OR sdr.aborted_reason LIKE 'Post-delete reference written to %'
            )
        ), '[]'::jsonb),
        'hasPostDeleteDanglingReferences', EXISTS (
          SELECT 1
          FROM public.storage_deletion_reservations sdr
          WHERE sdr.website_id = j.website_id
            AND sdr.status = 'deleted'
            AND (
              sdr.referenced_by_table IS NOT NULL
              OR sdr.aborted_reason LIKE 'Post-delete reference written to %'
            )
        ),
        'manualReviewPaths', j.manual_review_paths,
        'manualReviewRequired', j.manual_review_required,
        'deletedProductIds', j.deleted_product_ids,
        'deletedObjectPaths', j.deleted_object_paths,
        'failedObjectPaths', j.failed_object_paths,
        'cleanupStatus', j.cleanup_status,
        'deletedObjectsCount', j.deleted_objects_count,
        'attemptCount', j.attempt_count,
        'lastError', j.last_error,
        'lastAttemptAt', j.last_attempt_at,
        'createdAt', j.created_at
      )
      ORDER BY j.created_at DESC
    ),
    '[]'::jsonb
  )
  INTO v_items
  FROM (
    SELECT wc.*
    FROM public.website_deletion_storage_cleanups wc
    WHERE wc.cleanup_status IN ('pending', 'partial_failed', 'manual_review_required', 'skipped')
       OR (
         wc.cleanup_status = 'completed'
         AND EXISTS (
           SELECT 1
           FROM public.storage_deletion_reservations sdr
           WHERE sdr.website_id = wc.website_id
             AND (
               sdr.status = 'referenced_aborted'
               OR (
                 sdr.status = 'deleted'
                 AND (
                   sdr.referenced_by_table IS NOT NULL
                   OR sdr.aborted_reason LIKE 'Post-delete reference written to %'
                 )
               )
             )
         )
       )
    ORDER BY wc.created_at DESC
    LIMIT v_safe_limit
  ) j;

  RETURN jsonb_build_object('success', true, 'jobs', v_items);
END;
$$;

-- Statement 8: Replace public.admin_get_website_storage_cleanup_job(2-arg)
CREATE OR REPLACE FUNCTION public.admin_get_website_storage_cleanup_job(
  p_admin_id UUID,
  p_website_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_active_role TEXT;
  v_is_service_or_owner BOOLEAN := false;
  v_job RECORD;
  v_preserved_merged JSONB := '[]'::jsonb;
  v_aborted_refs JSONB := '[]'::jsonb;
  v_post_delete_refs JSONB := '[]'::jsonb;
BEGIN
  v_active_role := COALESCE(NULLIF(pg_catalog.current_setting('role', true), ''), 'none');
  IF v_active_role IN ('authenticated', 'anon') THEN
    RAISE EXCEPTION 'Access denied: Storage cleanup lookup requires service_role.';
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
    RAISE EXCEPTION 'Access denied: Storage cleanup lookup requires verified service_role execution.';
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
    RAISE EXCEPTION 'Only verified primary platform administrators can inspect storage cleanup jobs.';
  END IF;

  SELECT *
  INTO v_job
  FROM public.website_deletion_storage_cleanups
  WHERE website_id = p_website_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'CLEANUP_JOB_NOT_FOUND',
      'message', 'No storage cleanup record found for this website ID.'
    );
  END IF;

  SELECT COALESCE(pg_catalog.jsonb_agg(DISTINCT sdr.object_path ORDER BY sdr.object_path), '[]'::jsonb)
  INTO v_aborted_refs
  FROM public.storage_deletion_reservations sdr
  WHERE sdr.website_id = v_job.website_id
    AND sdr.status = 'referenced_aborted';

  SELECT COALESCE(pg_catalog.jsonb_agg(DISTINCT x ORDER BY x), '[]'::jsonb)
  INTO v_preserved_merged
  FROM (
    SELECT pg_catalog.jsonb_array_elements_text(
      CASE
        WHEN v_job.preserved_reference_paths IS NOT NULL AND pg_catalog.jsonb_typeof(v_job.preserved_reference_paths) = 'array'
          THEN v_job.preserved_reference_paths
        ELSE '[]'::jsonb
      END
    ) AS x
    UNION
    SELECT pg_catalog.jsonb_array_elements_text(v_aborted_refs) AS x
  ) merged_preserved;

  SELECT COALESCE(
    pg_catalog.jsonb_agg(
      jsonb_build_object(
        'objectPath', sdr.object_path,
        'referencedByTable', sdr.referenced_by_table,
        'reason', sdr.aborted_reason,
        'detectedAt', sdr.updated_at
      )
      ORDER BY sdr.object_path
    ),
    '[]'::jsonb
  )
  INTO v_post_delete_refs
  FROM public.storage_deletion_reservations sdr
  WHERE sdr.website_id = v_job.website_id
    AND sdr.status = 'deleted'
    AND (
      sdr.referenced_by_table IS NOT NULL
      OR sdr.aborted_reason LIKE 'Post-delete reference written to %'
    );

  RETURN jsonb_build_object(
    'success', true,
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
      'preservedReferencePaths', v_preserved_merged,
      'abortedReferencePaths', v_aborted_refs,
      'postDeleteReferencedPaths', v_post_delete_refs,
      'hasPostDeleteDanglingReferences', (pg_catalog.jsonb_array_length(v_post_delete_refs) > 0),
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
      'createdAt', v_job.created_at
    )
  );
END;
$$;

-- Statement 9: Align ownership strictly to public.payment_requests owner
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
    'public.guard_reserved_storage_paths()',
    'public.admin_verify_storage_paths_for_deletion(uuid, jsonb, uuid, uuid)',
    'public.admin_record_website_storage_cleanup_result(uuid, uuid, text, integer, jsonb, text, jsonb, jsonb, uuid)',
    'public.admin_permanently_delete_website(uuid, uuid, text, text)',
    'public.admin_get_pending_website_storage_cleanups(uuid, integer)',
    'public.admin_get_website_storage_cleanup_job(uuid, uuid)'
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

-- Statements 10-27: Strict service_role-only EXECUTE privilege hardening
REVOKE ALL ON FUNCTION public.guard_reserved_storage_paths() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.guard_reserved_storage_paths() FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.guard_reserved_storage_paths() TO service_role;

REVOKE ALL ON FUNCTION public.admin_verify_storage_paths_for_deletion(UUID, JSONB, UUID, UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_verify_storage_paths_for_deletion(UUID, JSONB, UUID, UUID) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_verify_storage_paths_for_deletion(UUID, JSONB, UUID, UUID) TO service_role;

REVOKE ALL ON FUNCTION public.admin_record_website_storage_cleanup_result(UUID, UUID, TEXT, INTEGER, JSONB, TEXT, JSONB, JSONB, UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_record_website_storage_cleanup_result(UUID, UUID, TEXT, INTEGER, JSONB, TEXT, JSONB, JSONB, UUID) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_record_website_storage_cleanup_result(UUID, UUID, TEXT, INTEGER, JSONB, TEXT, JSONB, JSONB, UUID) TO service_role;

REVOKE ALL ON FUNCTION public.admin_permanently_delete_website(UUID, UUID, TEXT, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_permanently_delete_website(UUID, UUID, TEXT, TEXT) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_permanently_delete_website(UUID, UUID, TEXT, TEXT) TO service_role;

REVOKE ALL ON FUNCTION public.admin_get_pending_website_storage_cleanups(UUID, INTEGER) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_get_pending_website_storage_cleanups(UUID, INTEGER) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_get_pending_website_storage_cleanups(UUID, INTEGER) TO service_role;

REVOKE ALL ON FUNCTION public.admin_get_website_storage_cleanup_job(UUID, UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_get_website_storage_cleanup_job(UUID, UUID) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_get_website_storage_cleanup_job(UUID, UUID) TO service_role;

-- Statement 28: In-transaction post-change invariant assertions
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
  v_idx_valid BOOLEAN;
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
    RAISE EXCEPTION 'Post-assert failed: owner_user_id must remain nullable.';
  END IF;

  SELECT i.indisvalid
  INTO v_idx_valid
  FROM pg_catalog.pg_index i
  JOIN pg_catalog.pg_class c ON c.oid = i.indexrelid
  JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND c.relname = 'idx_storage_deletion_reservations_watched_lower';

  IF v_idx_valid IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Post-assert failed: idx_storage_deletion_reservations_watched_lower missing or invalid.';
  END IF;

  SELECT c.relowner INTO v_pr_owner_oid
  FROM pg_catalog.pg_class c
  WHERE c.oid = pg_catalog.to_regclass('public.payment_requests');

  FOR v_check IN
    SELECT *
    FROM (VALUES
      ('public.guard_reserved_storage_paths()', true, 'v'::"char", 'aa883bea1cd70f840e4281cf466918847e09a65791516368c07ded65e895ef28'),
      ('public.admin_verify_storage_paths_for_deletion(uuid, jsonb, uuid, uuid)', false, 'v'::"char", '3670d90ce8696c1f4bc74200120b537728253b4d6e693501a42d28f7c12569a7'),
      ('public.admin_record_website_storage_cleanup_result(uuid, uuid, text, integer, jsonb, text, jsonb, jsonb, uuid)', false, 'v'::"char", 'c11a738f86164462ffce4c5e8477c42a24357fe15883c88542a9a7cfc3d0e54a'),
      ('public.admin_permanently_delete_website(uuid, uuid, text, text)', false, 'v'::"char", 'd76c4bc0978a69b3158a74c6367c7c8d6260d5f25e7a7cbfcb6b2073f11983b3'),
      ('public.admin_get_pending_website_storage_cleanups(uuid, integer)', false, 's'::"char", '4a44fb88883c167ae853f258186719e7607e52fa2cabc00135673fc3eb46b6e0'),
      ('public.admin_get_website_storage_cleanup_job(uuid, uuid)', false, 's'::"char", '514e3f1406a7e9c8217a84a1c3b0203d9eea23199a9beaa9943750a91d6ecbdc')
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
