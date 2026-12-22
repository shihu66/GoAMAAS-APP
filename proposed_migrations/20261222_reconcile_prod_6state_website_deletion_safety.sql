-- ==============================================================================
-- GoAMAAS Website Deletion Safety — FORWARD-ONLY PRODUCTION 6-STATE RECONCILIATION
-- File: proposed_migrations/20261222_reconcile_prod_6state_website_deletion_safety.sql
--
-- TARGET PROJECT: PRODUCTION (rqmgnewipgqgmvzpbrfn) ONLY
-- AUTHORITATIVE BASELINE:
--   public/assets/aistudio/Supabase_Snippet_Untitled_query__8__7c63b3ba.csv
--
-- PRESERVES:
--   - Exact 6-state CHECK constraint:
--     ('reserved', 'failed', 'manual_review', 'referenced_aborted', 'deleted', 'released')
--   - public.validate_storage_deletion_reservation_transition() (64d07379...) & trigger
--   - public.admin_delete_subscribed_website(uuid) legacy stub (b1a63ee6...)
--   - Existing production <owner>/general/ cleanup policy from 5233ca2d...
--   - Nullable website_deletion_storage_cleanups.owner_user_id (Finding 2)
--   - All existing customer data and all 28 terminal 'deleted' reservation rows
--
-- FIXES:
--   1. Adds nullable storage_deletion_reservations.referenced_after_delete_at.
--   2. Adds missing 6-state partial index idx_storage_deletion_reservations_watched_lower
--      covering status IN ('reserved', 'failed', 'manual_review', 'deleted').
--   3. guard_reserved_storage_paths(): short-circuits unchanged UPDATEs, uses
--      canonical (lock_key, path_lower COLLATE "C") Tier 4 lock order via subquery AS t,
--      records post-delete dangling-reference metadata on 'deleted' rows without
--      changing status or writing to website_deletion_storage_cleanups.
--   4. admin_verify_storage_paths_for_deletion(): enforces strict Tier 1 -> 3 -> 4 -> 5
--      lock ordering, fails closed on NULL website_id / missing job / ownerless job,
--      separates alreadyDeletedPaths, quarantines expired leases & ambiguous 'failed'
--      rows safely, never reclaims non-regex 'failed' rows in ON CONFLICT, and emits
--      serverNow + leaseExpiresAt + alreadyDeletedPaths.
--   5. admin_record_website_storage_cleanup_result(): adds canonical Tier 4 locks,
--      eliminates bare p_deleted_count bypass, requires non-NULL matching unexpired
--      verification_token for 'deleted', preserves amaas.allow_deletion_confirmation
--      GUC for transition trigger, preserves Finding 2 ownerless/attempt_count=0
--      manual_review_paths union guard, prevents unowned token overwrites on
--      failed/manual_review updates, and emits rejectedReservationPaths +
--      staleLeaseRejected.
--   6. admin_permanently_delete_website(): surgical update from live 5233ca2d...
--      adding canonical Tier 4 lock order (AS t) and routing pre-existing conflicted
--      reservations into manual_review_paths before single cleanup job INSERT.
--   7. admin_recover_storage_deletion_reservation(): aligns Tier 4 lock order (AS t)
--      while keeping release/mark_deleted/ambiguous retry_delete disabled.
--   8. admin_get_pending_website_storage_cleanups() &
--      admin_get_website_storage_cleanup_job(): pure MVCC STABLE reads exposing
--      abortedReferencePaths, postDeleteReferencedPaths, and
--      hasPostDeleteDanglingReferences (pending list includes completed jobs with
--      post-delete dangling references).
--   9. Aligns ownership to payment_requests owner, pins search_path, enforces
--      service_role-only EXECUTE ACLs, and triggers PostgREST schema reload.
--
-- DO NOT MODIFY HISTORICAL MIGRATIONS (20261123 - 20261221).
-- ==============================================================================

BEGIN;

-- ------------------------------------------------------------------------------
-- 0. STRICT PRODUCTION BASELINE PREFLIGHT (fails closed on ANY unexpected drift)
-- ------------------------------------------------------------------------------
DO $$
DECLARE
  v_actual_sha TEXT;
  v_rec RECORD;
  v_sdr_literals TEXT[];
  v_unexpected_overloads INTEGER;
  v_wdsc_triggers INTEGER;
BEGIN
  -- Core tables must exist
  IF pg_catalog.to_regclass('public.payment_requests') IS NULL
     OR pg_catalog.to_regclass('public.subscribed_websites') IS NULL
     OR pg_catalog.to_regclass('public.products') IS NULL
     OR pg_catalog.to_regclass('public.website_lifecycle_audit_logs') IS NULL
     OR pg_catalog.to_regclass('public.website_deletion_storage_cleanups') IS NULL
     OR pg_catalog.to_regclass('public.storage_deletion_reservations') IS NULL THEN
    RAISE EXCEPTION 'PREFLIGHT_ABORT: Required core table missing in public schema.';
  END IF;

  -- owner_user_id must already be nullable (Finding 2)
  IF NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_attribute a
    WHERE a.attrelid = pg_catalog.to_regclass('public.website_deletion_storage_cleanups')
      AND a.attname = 'owner_user_id'
      AND NOT a.attisdropped
      AND NOT a.attnotnull
  ) THEN
    RAISE EXCEPTION 'PREFLIGHT_ABORT: website_deletion_storage_cleanups.owner_user_id must be nullable.';
  END IF;

  -- Reservation CHECK constraint must be EXACT 6-STATE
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
    RAISE EXCEPTION 'PREFLIGHT_ABORT: Expected EXACT 6-state CHECK constraint on storage_deletion_reservations, got: %', v_sdr_literals;
  END IF;

  -- Transition trigger must exist and be enabled
  IF NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_trigger tg
    JOIN pg_catalog.pg_proc p ON p.oid = tg.tgfoid
    WHERE tg.tgrelid = pg_catalog.to_regclass('public.storage_deletion_reservations')
      AND NOT tg.tgisinternal
      AND tg.tgname = 'trg_validate_storage_deletion_reservation_transition'
      AND p.proname = 'validate_storage_deletion_reservation_transition'
      AND tg.tgenabled IN ('O', 'A')
  ) THEN
    RAISE EXCEPTION 'PREFLIGHT_ABORT: trg_validate_storage_deletion_reservation_transition is missing or disabled.';
  END IF;

  -- Zero user triggers allowed on website_deletion_storage_cleanups
  SELECT COUNT(*)::INTEGER
  INTO v_wdsc_triggers
  FROM pg_catalog.pg_trigger tg
  WHERE tg.tgrelid = pg_catalog.to_regclass('public.website_deletion_storage_cleanups')
    AND NOT tg.tgisinternal;

  IF v_wdsc_triggers > 0 THEN
    RAISE EXCEPTION 'PREFLIGHT_ABORT: Expected 0 user triggers on website_deletion_storage_cleanups, found %.', v_wdsc_triggers;
  END IF;

  -- Zero unexpected function overloads across non-system schemas
  SELECT COUNT(*)::INTEGER
  INTO v_unexpected_overloads
  FROM pg_catalog.pg_proc p
  JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname NOT IN ('pg_catalog', 'information_schema')
    AND p.proname IN (
      'guard_reserved_storage_paths',
      'validate_storage_deletion_reservation_transition',
      'admin_verify_storage_paths_for_deletion',
      'admin_record_website_storage_cleanup_result',
      'admin_permanently_delete_website',
      'admin_delete_subscribed_website',
      'admin_recover_storage_deletion_reservation',
      'admin_get_pending_website_storage_cleanups',
      'admin_get_website_storage_cleanup_job'
    )
    AND NOT (
      n.nspname = 'public' AND (
        (p.proname = 'guard_reserved_storage_paths' AND pg_catalog.oidvectortypes(p.proargtypes) = '')
        OR (p.proname = 'validate_storage_deletion_reservation_transition' AND pg_catalog.oidvectortypes(p.proargtypes) = '')
        OR (p.proname = 'admin_verify_storage_paths_for_deletion' AND pg_catalog.oidvectortypes(p.proargtypes) = 'uuid, jsonb, uuid, uuid')
        OR (p.proname = 'admin_record_website_storage_cleanup_result' AND pg_catalog.oidvectortypes(p.proargtypes) = 'uuid, uuid, text, integer, jsonb, text, jsonb, jsonb, uuid')
        OR (p.proname = 'admin_permanently_delete_website' AND pg_catalog.oidvectortypes(p.proargtypes) = 'uuid, uuid, text, text')
        OR (p.proname = 'admin_delete_subscribed_website' AND pg_catalog.oidvectortypes(p.proargtypes) = 'uuid')
        OR (p.proname = 'admin_recover_storage_deletion_reservation' AND pg_catalog.oidvectortypes(p.proargtypes) = 'uuid, uuid, jsonb, text, text')
        OR (p.proname = 'admin_get_pending_website_storage_cleanups' AND pg_catalog.oidvectortypes(p.proargtypes) = 'uuid, integer')
        OR (p.proname = 'admin_get_website_storage_cleanup_job' AND pg_catalog.oidvectortypes(p.proargtypes) = 'uuid, uuid')
      )
    );

  IF v_unexpected_overloads > 0 THEN
    RAISE EXCEPTION 'PREFLIGHT_ABORT: Found % unexpected website-deletion function overload(s).', v_unexpected_overloads;
  END IF;

  -- Exact authoritative baseline SHA-256 assertions for ALL 9 production functions
  FOR v_rec IN
    SELECT *
    FROM (VALUES
      ('public.admin_delete_subscribed_website(uuid)', 'b1a63ee6461d15fcb4ee277afd3129ae3cf83eb48b10495d5c2f9ea06f9cbe99'),
      ('public.admin_get_pending_website_storage_cleanups(uuid, integer)', '0a1a2f22743abd7ada312a7cb258a03aa4f586c8f7c8c048605cb7d8155861bb'),
      ('public.admin_get_website_storage_cleanup_job(uuid, uuid)', '73f92588692d9424bd85b57befe7db1cb6fc349e80ca69b6cbe0761e2b674f70'),
      ('public.admin_permanently_delete_website(uuid, uuid, text, text)', '5233ca2dfc66c0f540e8ea67ccd0c50aad240937bfa868965078dff608788035'),
      ('public.admin_record_website_storage_cleanup_result(uuid, uuid, text, integer, jsonb, text, jsonb, jsonb, uuid)', 'a6c70238f52d39113a2b4a683f0ab2722dff9ffaa2369a4979d76bbaec9e0f14'),
      ('public.admin_recover_storage_deletion_reservation(uuid, uuid, jsonb, text, text)', '341d23b98850e5afd20ddcd5c916729e61acebb08b218637679476baf2bee82e'),
      ('public.admin_verify_storage_paths_for_deletion(uuid, jsonb, uuid, uuid)', '98f0af73cf715821233158542492f00c24ba288a32c7ca3b75aa0884c2c8cfeb'),
      ('public.guard_reserved_storage_paths()', 'd76809f87663ce42d41d46419fd122c70dfb147c2ca15f3880c322b2d2a2b3fb'),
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
      RAISE EXCEPTION 'PREFLIGHT_ABORT: Production baseline drift detected on % (expected %, actual %).',
        v_rec.sig, v_rec.expected_sha, COALESCE(v_actual_sha, 'MISSING');
    END IF;
  END LOOP;
END;
$$;

-- ------------------------------------------------------------------------------
-- 1. ADDITIVE SCHEMA UPDATES (preserves all 28 'deleted' rows & 6-state CHECK)
-- ------------------------------------------------------------------------------
ALTER TABLE public.storage_deletion_reservations
  ADD COLUMN IF NOT EXISTS referenced_after_delete_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_storage_deletion_reservations_watched_lower
  ON public.storage_deletion_reservations (object_path_lower)
  WHERE status IN ('reserved', 'failed', 'manual_review', 'deleted');

-- ------------------------------------------------------------------------------
-- 2. guard_reserved_storage_paths() — short-circuit unchanged UPDATEs, canonical
--    Tier 4 lock order (AS t), post-delete dangling-ref metadata on 'deleted',
--    unconditional check_violation on ('reserved', 'failed', 'manual_review').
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
    IF TG_OP = 'UPDATE' AND (pg_catalog.to_jsonb(NEW)->>'avatar_url') IS NOT DISTINCT FROM (pg_catalog.to_jsonb(OLD)->>'avatar_url') THEN
      RETURN NEW;
    END IF;
    v_single_path := public.extract_website_asset_path(pg_catalog.to_jsonb(NEW)->>'avatar_url');
    IF v_single_path IS NOT NULL THEN
      v_written_paths := ARRAY[v_single_path];
    END IF;
  ELSIF TG_TABLE_NAME = 'stores' THEN
    IF TG_OP <> 'UPDATE' OR (pg_catalog.to_jsonb(NEW)->>'logo_url') IS DISTINCT FROM (pg_catalog.to_jsonb(OLD)->>'logo_url') THEN
      v_single_path := public.extract_website_asset_path(pg_catalog.to_jsonb(NEW)->>'logo_url');
      IF v_single_path IS NOT NULL THEN
        v_written_paths := v_written_paths || ARRAY[v_single_path];
      END IF;
    END IF;
    IF TG_OP <> 'UPDATE' OR (pg_catalog.to_jsonb(NEW)->>'banner_url') IS DISTINCT FROM (pg_catalog.to_jsonb(OLD)->>'banner_url') THEN
      v_single_path := public.extract_website_asset_path(pg_catalog.to_jsonb(NEW)->>'banner_url');
      IF v_single_path IS NOT NULL THEN
        v_written_paths := v_written_paths || ARRAY[v_single_path];
      END IF;
    END IF;
  ELSIF TG_TABLE_NAME = 'support_tickets' THEN
    IF TG_OP = 'UPDATE' AND NEW.messages IS NOT DISTINCT FROM OLD.messages THEN
      RETURN NEW;
    END IF;
    v_written_paths := public.jsonb_collect_website_asset_paths(NEW.messages);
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

  -- Active/ambiguous 6-state statuses ('reserved', 'failed', 'manual_review') block
  -- unconditionally (never expire on wall-clock TTL alone). Terminal 'deleted' rows
  -- record dangling-reference metadata while preserving status = 'deleted'.
  -- Never writes to website_deletion_storage_cleanups.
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

-- ------------------------------------------------------------------------------
-- 3. admin_verify_storage_paths_for_deletion() — strict Tier 1->3->4->5 lock
--    order, fail-closed on NULL website_id/missing/ownerless job, emits
--    serverNow, leaseExpiresAt, alreadyDeletedPaths; never silently reclaims
--    non-regex 'failed' rows in ON CONFLICT.
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_verify_storage_paths_for_deletion(
  p_admin_id uuid,
  p_candidate_paths jsonb,
  p_exclude_website_id uuid DEFAULT NULL::uuid,
  p_verification_token uuid DEFAULT NULL::uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  v_active_role TEXT;
  v_is_service_or_owner BOOLEAN := false;
  v_server_now TIMESTAMPTZ := NOW();
  v_lease_expires_at TIMESTAMPTZ := v_server_now + INTERVAL '5 minutes';
  v_candidates TEXT[];
  v_referenced TEXT[];
  v_aborted TEXT[];
  v_already_deleted TEXT[];
  v_manual_blocked TEXT[];
  v_stale_blocked TEXT[];
  v_escalated_expired TEXT[];
  v_all_blocked_lower TEXT[];
  v_safe TEXT[];
  v_token UUID;
  v_job RECORD;
  v_lock_rec RECORD;
  v_cand TEXT;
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

  -- Fail closed: require target website ID
  IF p_exclude_website_id IS NULL THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'WEBSITE_ID_REQUIRED',
      'message', 'Target website ID is required for storage path verification.'
    );
  END IF;

  -- Tier 1: website cleanup advisory lock
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('website_cleanup:' || p_exclude_website_id::TEXT, 0)
  );

  -- Tier 3: lock cleanup job row BEFORE Tier 4 storage_path locks
  SELECT *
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

  IF v_job.owner_user_id IS NULL THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'OWNERLESS_JOB_MANUAL_REVIEW',
      'message', 'Ownerless cleanup jobs cannot be automatically verified for deletion and require manual review.'
    );
  END IF;

  SELECT COALESCE(
    pg_catalog.array_agg(clean_elem ORDER BY pg_catalog.lower(clean_elem), clean_elem),
    ARRAY[]::TEXT[]
  )
  INTO v_candidates
  FROM (
    SELECT DISTINCT pg_catalog.ltrim(pg_catalog.btrim(elem), '/') AS clean_elem
    FROM pg_catalog.jsonb_array_elements_text(
      CASE WHEN p_candidate_paths IS NOT NULL AND pg_catalog.jsonb_typeof(p_candidate_paths) = 'array' THEN p_candidate_paths ELSE '[]'::jsonb END
    ) AS elem
    WHERE NULLIF(pg_catalog.btrim(elem), '') IS NOT NULL
      AND pg_catalog.strpos(elem, '..') = 0
      AND pg_catalog.strpos(elem, '\') = 0
  ) uniq_elems;

  -- Tier 4: deterministic sorted storage_path advisory locks (subquery AS t prevents 42703)
  IF COALESCE(pg_catalog.array_length(v_candidates, 1), 0) > 0 THEN
    FOR v_lock_rec IN
      SELECT t.lock_key, t.path_lower
      FROM (
        SELECT DISTINCT
          pg_catalog.lower(c) AS path_lower,
          pg_catalog.hashtextextended('storage_path:' || pg_catalog.lower(c), 0) AS lock_key
        FROM pg_catalog.unnest(v_candidates) AS c
        WHERE NULLIF(pg_catalog.btrim(COALESCE(c, '')), '') IS NOT NULL
      ) AS t
      ORDER BY t.lock_key, t.path_lower COLLATE "C"
    LOOP
      PERFORM pg_catalog.pg_advisory_xact_lock(v_lock_rec.lock_key);
    END LOOP;
  END IF;

  v_referenced := public.find_surviving_website_asset_references(
    v_candidates,
    p_exclude_website_id,
    ARRAY[]::UUID[],
    NULL
  );

  SELECT COALESCE(
    pg_catalog.array_agg(DISTINCT r.object_path ORDER BY r.object_path),
    ARRAY[]::TEXT[]
  )
  INTO v_aborted
  FROM public.storage_deletion_reservations r
  WHERE r.object_path_lower = ANY(
    SELECT pg_catalog.lower(c) FROM pg_catalog.unnest(COALESCE(v_candidates, ARRAY[]::TEXT[])) AS c
  )
    AND r.status = 'referenced_aborted';

  SELECT COALESCE(
    pg_catalog.array_agg(DISTINCT r.object_path ORDER BY r.object_path),
    ARRAY[]::TEXT[]
  )
  INTO v_already_deleted
  FROM public.storage_deletion_reservations r
  WHERE r.object_path_lower = ANY(
    SELECT pg_catalog.lower(c) FROM pg_catalog.unnest(COALESCE(v_candidates, ARRAY[]::TEXT[])) AS c
  )
    AND r.status = 'deleted';

  SELECT COALESCE(
    pg_catalog.array_agg(DISTINCT r.object_path ORDER BY r.object_path),
    ARRAY[]::TEXT[]
  )
  INTO v_stale_blocked
  FROM public.storage_deletion_reservations r
  WHERE r.object_path_lower = ANY(
    SELECT pg_catalog.lower(c) FROM pg_catalog.unnest(COALESCE(v_candidates, ARRAY[]::TEXT[])) AS c
  )
    AND r.website_id = p_exclude_website_id
    AND (
      (
        p_verification_token IS NOT NULL
        AND (
          r.status <> 'reserved'
          OR (r.verification_token IS NOT NULL AND r.verification_token IS DISTINCT FROM p_verification_token)
          OR r.expires_at <= v_server_now
        )
      )
      OR (
        p_verification_token IS NULL
        AND r.status = 'reserved'
        AND r.verification_token IS NOT NULL
      )
      OR (
        r.status = 'failed'
        AND r.verification_token IS NOT NULL
      )
    );

  -- Tier 5: quarantine expired dispatched 'reserved' leases AND any token-issued 'failed' rows
  -- into 'manual_review' indefinitely (never silently reclaim them).
  v_escalated_expired := ARRAY[]::TEXT[];
  WITH escalated AS (
    UPDATE public.storage_deletion_reservations r
    SET
      status = 'manual_review',
      aborted_reason = COALESCE(
        NULLIF(pg_catalog.btrim(COALESCE(r.aborted_reason, '')), ''),
        'Worker deletion lease expired or failed after token dispatch; quarantined in manual_review indefinitely.'
      ),
      updated_at = v_server_now
    WHERE r.object_path_lower = ANY(
      SELECT pg_catalog.lower(c) FROM pg_catalog.unnest(COALESCE(v_candidates, ARRAY[]::TEXT[])) AS c
    )
      AND r.website_id = p_exclude_website_id
      AND (
        (
          r.status = 'reserved'
          AND r.verification_token IS NOT NULL
          AND r.expires_at <= v_server_now
        )
        OR (
          r.status = 'failed'
          AND r.verification_token IS NOT NULL
        )
      )
    RETURNING r.object_path
  )
  SELECT COALESCE(
    pg_catalog.array_agg(DISTINCT e.object_path ORDER BY e.object_path),
    ARRAY[]::TEXT[]
  )
  INTO v_escalated_expired
  FROM escalated e;

  IF COALESCE(pg_catalog.array_length(v_escalated_expired, 1), 0) > 0 THEN
    UPDATE public.website_deletion_storage_cleanups w
    SET
      manual_review_paths = COALESCE(
        (
          SELECT pg_catalog.jsonb_agg(DISTINCT x ORDER BY x)
          FROM (
            SELECT pg_catalog.jsonb_array_elements_text(COALESCE(w.manual_review_paths, '[]'::jsonb)) AS x
            UNION
            SELECT u AS x FROM pg_catalog.unnest(v_escalated_expired) AS u
          ) merged_mr
        ),
        '[]'::jsonb
      ),
      manual_review_required = true,
      cleanup_status = CASE WHEN w.cleanup_status = 'partial_failed' THEN w.cleanup_status ELSE 'manual_review_required' END,
      updated_at = v_server_now
    WHERE w.id = v_job.id;
  END IF;

  -- Block manual_review, other-website active/failed reservations, and token-free failed rows
  -- (failed rows require explicit review under the 6-state model and cannot be silently reclaimed)
  SELECT COALESCE(
    pg_catalog.array_agg(DISTINCT r.object_path ORDER BY r.object_path),
    ARRAY[]::TEXT[]
  )
  INTO v_manual_blocked
  FROM public.storage_deletion_reservations r
  WHERE r.object_path_lower = ANY(
    SELECT pg_catalog.lower(c) FROM pg_catalog.unnest(COALESCE(v_candidates, ARRAY[]::TEXT[])) AS c
  )
    AND (
      r.status IN ('manual_review', 'failed')
      OR (
        r.website_id IS DISTINCT FROM p_exclude_website_id
        AND r.status IN ('reserved', 'failed', 'manual_review')
      )
    );

  SELECT COALESCE(pg_catalog.array_agg(DISTINCT pg_catalog.lower(x)), ARRAY[]::TEXT[])
  INTO v_all_blocked_lower
  FROM pg_catalog.unnest(
    pg_catalog.array_cat(
      pg_catalog.array_cat(COALESCE(v_referenced, ARRAY[]::TEXT[]), COALESCE(v_aborted, ARRAY[]::TEXT[])),
      pg_catalog.array_cat(
        pg_catalog.array_cat(COALESCE(v_manual_blocked, ARRAY[]::TEXT[]), COALESCE(v_stale_blocked, ARRAY[]::TEXT[])),
        COALESCE(v_already_deleted, ARRAY[]::TEXT[])
      )
    )
  ) AS x;

  SELECT COALESCE(pg_catalog.array_agg(c ORDER BY pg_catalog.lower(c), c), ARRAY[]::TEXT[])
  INTO v_safe
  FROM pg_catalog.unnest(COALESCE(v_candidates, ARRAY[]::TEXT[])) AS c
  WHERE NOT (pg_catalog.lower(c) = ANY(COALESCE(v_all_blocked_lower, ARRAY[]::TEXT[])));

  v_token := COALESCE(p_verification_token, gen_random_uuid());

  IF COALESCE(pg_catalog.array_length(v_safe, 1), 0) > 0 THEN
    FOREACH v_cand IN ARRAY v_safe LOOP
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
        v_cand,
        pg_catalog.lower(v_cand),
        p_exclude_website_id,
        v_job.owner_user_id,
        COALESCE(v_job.deleted_store_id, v_job.preserved_store_id),
        COALESCE(v_job.store_preserved, true),
        v_token,
        'reserved',
        v_server_now,
        v_lease_expires_at,
        v_server_now
      )
      ON CONFLICT (object_path_lower) DO UPDATE
      SET
        website_id = CASE
          WHEN public.storage_deletion_reservations.status = 'released' THEN p_exclude_website_id
          ELSE public.storage_deletion_reservations.website_id
        END,
        verification_token = CASE
          WHEN public.storage_deletion_reservations.status IN ('referenced_aborted', 'deleted', 'manual_review', 'failed')
            THEN public.storage_deletion_reservations.verification_token
          WHEN public.storage_deletion_reservations.website_id IS DISTINCT FROM p_exclude_website_id
               AND public.storage_deletion_reservations.status <> 'released'
            THEN public.storage_deletion_reservations.verification_token
          WHEN public.storage_deletion_reservations.status = 'reserved'
               AND public.storage_deletion_reservations.verification_token IS NOT NULL
               AND (
                 public.storage_deletion_reservations.expires_at <= v_server_now
                 OR public.storage_deletion_reservations.verification_token IS DISTINCT FROM v_token
               )
            THEN public.storage_deletion_reservations.verification_token
          ELSE v_token
        END,
        status = CASE
          WHEN public.storage_deletion_reservations.status IN ('referenced_aborted', 'deleted', 'manual_review', 'failed')
            THEN public.storage_deletion_reservations.status
          WHEN public.storage_deletion_reservations.website_id IS DISTINCT FROM p_exclude_website_id
               AND public.storage_deletion_reservations.status <> 'released'
            THEN public.storage_deletion_reservations.status
          WHEN public.storage_deletion_reservations.status = 'reserved'
               AND public.storage_deletion_reservations.verification_token IS NOT NULL
               AND (
                 public.storage_deletion_reservations.expires_at <= v_server_now
                 OR public.storage_deletion_reservations.verification_token IS DISTINCT FROM v_token
               )
            THEN public.storage_deletion_reservations.status
          ELSE 'reserved'
        END,
        reserved_at = CASE
          WHEN public.storage_deletion_reservations.status IN ('referenced_aborted', 'deleted', 'manual_review', 'failed')
            THEN public.storage_deletion_reservations.reserved_at
          WHEN public.storage_deletion_reservations.website_id IS DISTINCT FROM p_exclude_website_id
               AND public.storage_deletion_reservations.status <> 'released'
            THEN public.storage_deletion_reservations.reserved_at
          ELSE v_server_now
        END,
        expires_at = CASE
          WHEN public.storage_deletion_reservations.status IN ('referenced_aborted', 'deleted', 'manual_review', 'failed')
            THEN public.storage_deletion_reservations.expires_at
          WHEN public.storage_deletion_reservations.website_id IS DISTINCT FROM p_exclude_website_id
               AND public.storage_deletion_reservations.status <> 'released'
            THEN public.storage_deletion_reservations.expires_at
          WHEN public.storage_deletion_reservations.status = 'reserved'
               AND public.storage_deletion_reservations.verification_token IS NOT NULL
            THEN public.storage_deletion_reservations.expires_at
          ELSE v_lease_expires_at
        END,
        updated_at = v_server_now;
    END LOOP;

    SELECT COALESCE(pg_catalog.array_agg(c ORDER BY pg_catalog.lower(c), c), ARRAY[]::TEXT[])
    INTO v_safe
    FROM pg_catalog.unnest(v_safe) AS c
    WHERE EXISTS (
      SELECT 1
      FROM public.storage_deletion_reservations r
      WHERE r.object_path_lower = pg_catalog.lower(c)
        AND r.website_id = p_exclude_website_id
        AND r.status = 'reserved'
        AND r.verification_token = v_token
        AND r.expires_at > v_server_now
    );
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'verificationToken', v_token,
    'serverNow', pg_catalog.to_char(v_server_now AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'leaseExpiresAt', CASE
      WHEN COALESCE(pg_catalog.array_length(v_safe, 1), 0) > 0
        THEN pg_catalog.to_char(v_lease_expires_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
      ELSE NULL
    END,
    'safeToDeletePaths', pg_catalog.to_jsonb(COALESCE(v_safe, ARRAY[]::TEXT[])),
    'referencedPaths', pg_catalog.to_jsonb(
      COALESCE(
        (
          SELECT pg_catalog.array_agg(DISTINCT r ORDER BY r)
          FROM pg_catalog.unnest(
            pg_catalog.array_cat(COALESCE(v_referenced, ARRAY[]::TEXT[]), COALESCE(v_aborted, ARRAY[]::TEXT[]))
          ) AS r
        ),
        ARRAY[]::TEXT[]
      )
    ),
    'abortedPaths', pg_catalog.to_jsonb(COALESCE(v_aborted, ARRAY[]::TEXT[])),
    'manualReviewPaths', pg_catalog.to_jsonb(COALESCE(v_manual_blocked, ARRAY[]::TEXT[])),
    'staleRejectedPaths', pg_catalog.to_jsonb(COALESCE(v_stale_blocked, ARRAY[]::TEXT[])),
    'alreadyDeletedPaths', pg_catalog.to_jsonb(COALESCE(v_already_deleted, ARRAY[]::TEXT[]))
  );
END;
$function$;

-- ------------------------------------------------------------------------------
-- 4. admin_record_website_storage_cleanup_result() — canonical Tier 4 lock order
--    (AS t), no bare-count bypass, strict non-NULL unexpired token fencing,
--    amaas.allow_deletion_confirmation GUC, Finding 2 ownerless/attempt_count=0
--    union guard, emits rejectedReservationPaths & staleLeaseRejected.
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_record_website_storage_cleanup_result(
  p_website_id uuid,
  p_admin_id uuid,
  p_status text,
  p_deleted_count integer DEFAULT 0,
  p_failed_paths jsonb DEFAULT '[]'::jsonb,
  p_error text DEFAULT NULL::text,
  p_manual_review_paths jsonb DEFAULT NULL::jsonb,
  p_deleted_paths jsonb DEFAULT '[]'::jsonb,
  p_verification_token uuid DEFAULT NULL::uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  v_active_role TEXT;
  v_is_service_or_owner BOOLEAN := false;
  v_now TIMESTAMPTZ := NOW();
  v_clean_status TEXT;
  v_existing RECORD;
  v_existing_deleted_lower TEXT[] := ARRAY[]::TEXT[];
  v_all_lock_paths TEXT[] := ARRAY[]::TEXT[];
  v_lock_rec RECORD;
  v_new_deleted_paths TEXT[] := ARRAY[]::TEXT[];
  v_accepted_deleted_paths TEXT[] := ARRAY[]::TEXT[];
  v_rejected_reservation_paths TEXT[] := ARRAY[]::TEXT[];
  v_stale_lease_rejected BOOLEAN := false;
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

  -- Tier 1: website cleanup advisory lock
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('website_cleanup:' || COALESCE(p_website_id::TEXT, 'null'), 0)
  );

  -- Tier 3: lock cleanup job row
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

  -- Tier 4: deterministic sorted storage_path advisory locks across all supplied paths (AS t prevents 42703)
  SELECT COALESCE(pg_catalog.array_agg(DISTINCT pg_catalog.btrim(x)), ARRAY[]::TEXT[])
  INTO v_all_lock_paths
  FROM (
    SELECT pg_catalog.jsonb_array_elements_text(
      CASE WHEN p_deleted_paths IS NOT NULL AND pg_catalog.jsonb_typeof(p_deleted_paths) = 'array' THEN p_deleted_paths ELSE '[]'::jsonb END
    ) AS x
    UNION
    SELECT pg_catalog.jsonb_array_elements_text(
      CASE WHEN p_failed_paths IS NOT NULL AND pg_catalog.jsonb_typeof(p_failed_paths) = 'array' THEN p_failed_paths ELSE '[]'::jsonb END
    ) AS x
    UNION
    SELECT pg_catalog.jsonb_array_elements_text(
      CASE WHEN p_manual_review_paths IS NOT NULL AND pg_catalog.jsonb_typeof(p_manual_review_paths) = 'array' THEN p_manual_review_paths ELSE '[]'::jsonb END
    ) AS x
  ) all_p
  WHERE NULLIF(pg_catalog.btrim(COALESCE(x, '')), '') IS NOT NULL;

  IF COALESCE(pg_catalog.array_length(v_all_lock_paths, 1), 0) > 0 THEN
    FOR v_lock_rec IN
      SELECT t.lock_key, t.path_lower
      FROM (
        SELECT DISTINCT
          pg_catalog.lower(p) AS path_lower,
          pg_catalog.hashtextextended('storage_path:' || pg_catalog.lower(p), 0) AS lock_key
        FROM pg_catalog.unnest(v_all_lock_paths) AS p
      ) AS t
      ORDER BY t.lock_key, t.path_lower COLLATE "C"
    LOOP
      PERFORM pg_catalog.pg_advisory_xact_lock(v_lock_rec.lock_key);
    END LOOP;
  END IF;

  -- Deduplicate newly deleted paths against already recorded deleted_object_paths
  SELECT COALESCE(pg_catalog.array_agg(DISTINCT pg_catalog.lower(e)), ARRAY[]::TEXT[])
  INTO v_existing_deleted_lower
  FROM pg_catalog.jsonb_array_elements_text(COALESCE(v_existing.deleted_object_paths, '[]'::jsonb)) AS e;

  -- NEVER accept bare p_deleted_count without explicit token-fenced p_deleted_paths
  v_merged_deleted_json := COALESCE(v_existing.deleted_object_paths, '[]'::jsonb);
  v_added_deleted_count := 0;

  IF p_deleted_paths IS NOT NULL AND pg_catalog.jsonb_typeof(p_deleted_paths) = 'array' AND pg_catalog.jsonb_array_length(p_deleted_paths) > 0 THEN
    SELECT COALESCE(pg_catalog.array_agg(DISTINCT pg_catalog.btrim(d)), ARRAY[]::TEXT[])
    INTO v_new_deleted_paths
    FROM pg_catalog.jsonb_array_elements_text(p_deleted_paths) AS d
    WHERE NULLIF(pg_catalog.btrim(d), '') IS NOT NULL
      AND NOT (pg_catalog.lower(pg_catalog.btrim(d)) = ANY(COALESCE(v_existing_deleted_lower, ARRAY[]::TEXT[])));

    IF COALESCE(pg_catalog.array_length(v_new_deleted_paths, 1), 0) > 0 THEN
      -- Ownerless cleanup jobs can NEVER confirm deletions (Finding 2)
      IF v_existing.owner_user_id IS NULL THEN
        v_accepted_deleted_paths := ARRAY[]::TEXT[];
        v_rejected_reservation_paths := v_new_deleted_paths;
        v_stale_lease_rejected := true;
      ELSE
        -- Require active 'reserved' row owned by p_website_id with non-NULL, matching, unexpired verification_token
        PERFORM pg_catalog.set_config('amaas.allow_deletion_confirmation', 'true', true);
        WITH accepted AS (
          UPDATE public.storage_deletion_reservations r
          SET
            status = 'deleted',
            updated_at = v_now
          WHERE r.website_id = p_website_id
            AND r.status = 'reserved'
            AND r.verification_token IS NOT NULL
            AND p_verification_token IS NOT NULL
            AND r.verification_token = p_verification_token
            AND r.expires_at > v_now
            AND r.object_path_lower = ANY(
              SELECT pg_catalog.lower(u) FROM pg_catalog.unnest(v_new_deleted_paths) AS u
            )
          RETURNING r.object_path_lower
        )
        SELECT COALESCE(pg_catalog.array_agg(DISTINCT a.object_path_lower), ARRAY[]::TEXT[])
        INTO v_accepted_deleted_paths
        FROM accepted a;
        PERFORM pg_catalog.set_config('amaas.allow_deletion_confirmation', '', true);

        SELECT COALESCE(pg_catalog.array_agg(DISTINCT u ORDER BY u), ARRAY[]::TEXT[])
        INTO v_rejected_reservation_paths
        FROM pg_catalog.unnest(v_new_deleted_paths) AS u
        WHERE NOT (pg_catalog.lower(u) = ANY(COALESCE(v_accepted_deleted_paths, ARRAY[]::TEXT[])));

        IF COALESCE(pg_catalog.array_length(v_rejected_reservation_paths, 1), 0) > 0 THEN
          v_stale_lease_rejected := true;
          -- Quarantine any expired/mismatched 'reserved' rows into 'manual_review'
          UPDATE public.storage_deletion_reservations r
          SET
            status = 'manual_review',
            aborted_reason = COALESCE(
              NULLIF(pg_catalog.btrim(COALESCE(r.aborted_reason, '')), ''),
              'Deletion result rejected due to missing, expired, or mismatched verification token.'
            ),
            updated_at = v_now
          WHERE r.website_id = p_website_id
            AND r.status = 'reserved'
            AND r.object_path_lower = ANY(
              SELECT pg_catalog.lower(rp) FROM pg_catalog.unnest(v_rejected_reservation_paths) AS rp
            )
            AND (
              r.verification_token IS NULL
              OR p_verification_token IS NULL
              OR r.verification_token IS DISTINCT FROM p_verification_token
              OR r.expires_at <= v_now
            );
        END IF;

        -- Only merge & count positively accepted token-fenced deletions
        v_added_deleted_count := COALESCE(pg_catalog.array_length(v_accepted_deleted_paths, 1), 0);
        IF v_added_deleted_count > 0 THEN
          SELECT COALESCE(pg_catalog.jsonb_agg(DISTINCT x ORDER BY x), '[]'::jsonb)
          INTO v_merged_deleted_json
          FROM (
            SELECT pg_catalog.jsonb_array_elements_text(COALESCE(v_existing.deleted_object_paths, '[]'::jsonb)) AS x
            UNION
            SELECT u AS x
            FROM pg_catalog.unnest(v_new_deleted_paths) AS u
            WHERE pg_catalog.lower(u) = ANY(v_accepted_deleted_paths)
          ) md;
        END IF;
      END IF;
    END IF;
  END IF;

  -- Transition failed or unconfirmed paths owned by this worker token (or undispatched) to 'failed'
  IF p_failed_paths IS NOT NULL AND pg_catalog.jsonb_typeof(p_failed_paths) = 'array' AND pg_catalog.jsonb_array_length(p_failed_paths) > 0 THEN
    UPDATE public.storage_deletion_reservations
    SET
      status = 'failed',
      aborted_reason = COALESCE(NULLIF(pg_catalog.btrim(COALESCE(p_error, '')), ''), aborted_reason, 'Storage deletion failed or returned unconfirmed response'),
      updated_at = v_now
    WHERE website_id = p_website_id
      AND status = 'reserved'
      AND (
        verification_token IS NULL
        OR (
          p_verification_token IS NOT NULL
          AND verification_token = p_verification_token
          AND expires_at > v_now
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
      updated_at = v_now
    WHERE website_id = p_website_id
      AND status IN ('reserved', 'failed')
      AND (
        verification_token IS NULL
        OR (p_verification_token IS NOT NULL AND verification_token = p_verification_token)
        OR expires_at <= v_now
      )
      AND object_path_lower = ANY(
        SELECT pg_catalog.lower(m) FROM pg_catalog.jsonb_array_elements_text(p_manual_review_paths) AS m
      );
  END IF;

  SELECT COALESCE(
    pg_catalog.array_agg(DISTINCT r.object_path ORDER BY r.object_path),
    ARRAY[]::TEXT[]
  )
  INTO v_late_aborted_paths
  FROM public.storage_deletion_reservations r
  WHERE r.website_id = p_website_id
    AND r.status = 'referenced_aborted';

  -- Finding 2 union guard: preserve existing manual_review_paths for ownerless jobs
  -- and initial manual-review jobs (attempt_count = 0), plus all 'manual_review'
  -- reservations and rejected stale-lease paths.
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
    SELECT ex AS x
    FROM pg_catalog.jsonb_array_elements_text(COALESCE(v_existing.manual_review_paths, '[]'::jsonb)) AS ex
    WHERE v_existing.owner_user_id IS NULL
       OR (COALESCE(v_existing.attempt_count, 0) = 0 AND COALESCE(v_existing.manual_review_required, false))
       OR EXISTS (
         SELECT 1
         FROM public.storage_deletion_reservations r
         WHERE r.website_id = p_website_id
           AND r.object_path_lower = pg_catalog.lower(ex)
           AND r.status IN ('reserved', 'failed', 'manual_review')
       )
    UNION
    SELECT r.object_path AS x
    FROM public.storage_deletion_reservations r
    WHERE r.website_id = p_website_id
      AND r.status = 'manual_review'
    UNION
    SELECT rp AS x
    FROM pg_catalog.unnest(COALESCE(v_rejected_reservation_paths, ARRAY[]::TEXT[])) AS rp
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
    OR v_stale_lease_rejected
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
     AND NOT v_next_manual_required
     AND NOT v_stale_lease_rejected THEN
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
      'attemptCount', v_existing.attempt_count,
      'lateConcurrentReferencePaths', pg_catalog.to_jsonb(COALESCE(v_late_aborted_paths, ARRAY[]::TEXT[])),
      'rejectedReservationPaths', '[]'::jsonb,
      'staleLeaseRejected', false
    );
  END IF;

  v_next_status := CASE
    WHEN v_stale_lease_rejected THEN 'manual_review_required'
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
    last_attempt_at = v_now,
    completed_at = CASE WHEN v_next_status = 'completed' AND NOT v_next_manual_required THEN COALESCE(completed_at, v_now) ELSE NULL END,
    updated_at = v_now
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
    'lateConcurrentReferencePaths', pg_catalog.to_jsonb(COALESCE(v_late_aborted_paths, ARRAY[]::TEXT[])),
    'rejectedReservationPaths', pg_catalog.to_jsonb(COALESCE(v_rejected_reservation_paths, ARRAY[]::TEXT[])),
    'staleLeaseRejected', v_stale_lease_rejected
  );
END;
$function$;

-- ------------------------------------------------------------------------------
-- 5. admin_permanently_delete_website() — derived directly from live 5233ca2d...
--    preserving <owner>/general/ and Finding 2, fixing Tier 4 lock order (AS t)
--    and routing conflicted reservations into manual_review_paths before INSERT.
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
  v_lock_rec RECORD;
  v_filtered_cleanup_paths JSONB := '[]'::jsonb;
  v_cleanup_item TEXT;
  v_has_res_conflict BOOLEAN := false;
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
        v_locked_store_owner_id := v_locked_store.owner_id;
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
          -- Exclusive ownership cannot be conclusively established (e.g., general/ folder,
          -- other merchant/site/store scope, or ownership mismatch) -> preserve for manual review!
          IF NOT (v_manual_review_paths @> pg_catalog.jsonb_build_array(v_rel_storage_path)) THEN
            v_manual_review_paths := v_manual_review_paths || pg_catalog.jsonb_build_array(v_rel_storage_path);
          END IF;
        END IF;
      END LOOP;
    END IF;

    -- Route any candidate path already holding a live or terminal reservation
    -- ('reserved', 'failed', 'manual_review', 'referenced_aborted', 'deleted')
    -- into manual_review_paths before the single cleanup job INSERT so existing
    -- reservations are never silently overwritten or re-queued.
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
    -- retried safely even if the browser/API fails or times out after DB commit,
    -- and ensure unowned legacy websites still persist uncertain paths for manual review.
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

      -- Immediately reserve candidate Storage paths in the exact same atomic transaction
      -- as website deletion so any concurrent writer referencing a path afterwards triggers
      -- referenced_aborted BEFORE Storage DELETE executes.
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
$function$;

-- ------------------------------------------------------------------------------
-- 6. admin_recover_storage_deletion_reservation() — aligns Tier 4 lock order
--    (AS t) while preserving disabled release/mark_deleted/ambiguous retry_delete.
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_recover_storage_deletion_reservation(
  p_admin_id uuid,
  p_website_id uuid,
  p_object_paths jsonb,
  p_recovery_action text,
  p_reason text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  v_active_role TEXT;
  v_is_service_or_owner BOOLEAN := false;
  v_clean_action TEXT;
  v_clean_reason TEXT;
  v_paths TEXT[];
  v_lock_rec RECORD;
  v_active_lease_count INTEGER := 0;
  v_ambiguous_count INTEGER := 0;
  v_updated_count INTEGER := 0;
BEGIN
  v_active_role := COALESCE(NULLIF(pg_catalog.current_setting('role', true), ''), 'none');
  IF v_active_role IN ('authenticated', 'anon') THEN
    RAISE EXCEPTION 'Access denied: Storage reservation recovery requires service_role.';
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
          ON c.oid = 'public.storage_deletion_reservations'::pg_catalog.regclass
         AND c.relowner = r.oid
        WHERE r.rolname = current_user
          AND (r.rolsuper = true OR c.oid IS NOT NULL)
      )
    )
  );
  IF NOT v_is_service_or_owner THEN
    RAISE EXCEPTION 'Access denied: Storage reservation recovery requires verified service_role execution.';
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
    RAISE EXCEPTION 'Only verified primary platform administrators can recover storage deletion reservations.';
  END IF;

  v_clean_action := pg_catalog.lower(pg_catalog.btrim(COALESCE(p_recovery_action, '')));
  IF v_clean_action NOT IN ('retry_delete', 'mark_deleted', 'release') THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'INVALID_RECOVERY_ACTION',
      'message', 'Recovery action must be retry_delete, mark_deleted, or release.'
    );
  END IF;

  v_clean_reason := NULLIF(pg_catalog.btrim(COALESCE(p_reason, '')), '');
  IF v_clean_reason IS NULL THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'RECOVERY_REASON_REQUIRED',
      'message', 'An explicit recovery reason is required.'
    );
  END IF;

  SELECT COALESCE(
    pg_catalog.array_agg(DISTINCT pg_catalog.lower(pg_catalog.btrim(elem)) ORDER BY pg_catalog.lower(pg_catalog.btrim(elem))),
    ARRAY[]::TEXT[]
  )
  INTO v_paths
  FROM pg_catalog.jsonb_array_elements_text(
    CASE WHEN p_object_paths IS NOT NULL AND pg_catalog.jsonb_typeof(p_object_paths) = 'array' THEN p_object_paths ELSE '[]'::jsonb END
  ) AS elem
  WHERE NULLIF(pg_catalog.btrim(elem), '') IS NOT NULL;

  IF COALESCE(pg_catalog.array_length(v_paths, 1), 0) = 0 THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'NO_PATHS_SPECIFIED',
      'message', 'At least one object path is required for reservation recovery.'
    );
  END IF;

  IF p_website_id IS NOT NULL THEN
    PERFORM pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended('website_cleanup:' || p_website_id::TEXT, 0)
    );
  END IF;

  FOR v_lock_rec IN
    SELECT t.lock_key, t.path_lower
    FROM (
      SELECT DISTINCT
        p AS path_lower,
        pg_catalog.hashtextextended('storage_path:' || p, 0) AS lock_key
      FROM pg_catalog.unnest(v_paths) AS p
    ) AS t
    ORDER BY t.lock_key, t.path_lower COLLATE "C"
  LOOP
    PERFORM pg_catalog.pg_advisory_xact_lock(v_lock_rec.lock_key);
  END LOOP;

  SELECT pg_catalog.count(*)::INTEGER
  INTO v_active_lease_count
  FROM public.storage_deletion_reservations r
  WHERE r.object_path_lower = ANY(v_paths)
    AND (p_website_id IS NULL OR r.website_id = p_website_id)
    AND r.status = 'reserved'
    AND r.verification_token IS NOT NULL
    AND r.expires_at > NOW();

  IF v_active_lease_count > 0 THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'ACTIVE_CLEANUP_LEASE_IN_PROGRESS',
      'message', 'Cannot recover reservations while an active cleanup worker lease has not expired.'
    );
  END IF;

  IF v_clean_action = 'release' THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'RECOVERY_RELEASE_DISABLED',
      'message', 'Releasing storage deletion reservations is disabled because external Storage DELETE requests cannot be proven terminated after timeout, HTTP error, or lease expiry. Blocked paths remain in manual review indefinitely.'
    );
  END IF;

  IF v_clean_action = 'mark_deleted' THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'RECOVERY_MARK_DELETED_DISABLED',
      'message', 'Marking reservations deleted without positive Storage confirmation is disabled.'
    );
  END IF;

  SELECT pg_catalog.count(*)::INTEGER
  INTO v_ambiguous_count
  FROM public.storage_deletion_reservations r
  WHERE r.object_path_lower = ANY(v_paths)
    AND (p_website_id IS NULL OR r.website_id = p_website_id)
    AND (
      r.status IN ('manual_review', 'failed')
      OR r.verification_token IS NOT NULL
    );

  IF v_ambiguous_count > 0 THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'RECOVERY_RETRY_DISABLED_FOR_AMBIGUOUS_RESERVATION',
      'message', 'Cannot reset or retry reservations in manual_review, failed, or with an issued worker verification token because a prior Storage DELETE request may still complete or ownership was not established.'
    );
  END IF;

  UPDATE public.storage_deletion_reservations
  SET
    aborted_reason = NULL,
    reserved_at = NOW(),
    expires_at = NOW() + INTERVAL '15 minutes',
    updated_at = NOW()
  WHERE object_path_lower = ANY(v_paths)
    AND (p_website_id IS NULL OR website_id = p_website_id)
    AND status = 'reserved'
    AND verification_token IS NULL;
  GET DIAGNOSTICS v_updated_count = ROW_COUNT;

  RETURN jsonb_build_object(
    'success', true,
    'recoveryAction', v_clean_action,
    'updatedCount', v_updated_count
  );
END;
$function$;

-- ------------------------------------------------------------------------------
-- 7. Read RPCs — pure MVCC STABLE queries exposing abortedReferencePaths,
--    postDeleteReferencedPaths, and hasPostDeleteDanglingReferences.
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_get_pending_website_storage_cleanups(
  p_admin_id uuid,
  p_limit integer DEFAULT 50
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
        'preservedReferencePaths', j.preserved_reference_paths,
        'manualReviewPaths', j.manual_review_paths,
        'manualReviewRequired', j.manual_review_required,
        'abortedReferencePaths', j.aborted_reference_paths,
        'postDeleteReferencedPaths', j.post_delete_referenced_paths,
        'hasPostDeleteDanglingReferences', (pg_catalog.jsonb_array_length(j.post_delete_referenced_paths) > 0),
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
    SELECT
      w.*,
      COALESCE((
        SELECT pg_catalog.jsonb_agg(DISTINCT r.object_path ORDER BY r.object_path)
        FROM public.storage_deletion_reservations r
        WHERE r.website_id = w.website_id
          AND r.status = 'referenced_aborted'
      ), '[]'::jsonb) AS aborted_reference_paths,
      COALESCE((
        SELECT pg_catalog.jsonb_agg(
          jsonb_build_object(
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
      ), '[]'::jsonb) AS post_delete_referenced_paths
    FROM public.website_deletion_storage_cleanups w
    WHERE w.cleanup_status IN ('pending', 'partial_failed', 'manual_review_required', 'skipped')
       OR EXISTS (
         SELECT 1
         FROM public.storage_deletion_reservations r
         WHERE r.website_id = w.website_id
           AND r.status = 'deleted'
           AND r.referenced_after_delete_at IS NOT NULL
       )
    ORDER BY w.created_at DESC
    LIMIT v_safe_limit
  ) j;

  RETURN jsonb_build_object('success', true, 'jobs', v_items);
END;
$function$;

CREATE OR REPLACE FUNCTION public.admin_get_website_storage_cleanup_job(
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
  v_aborted_paths JSONB := '[]'::jsonb;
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

  SELECT COALESCE(pg_catalog.jsonb_agg(DISTINCT r.object_path ORDER BY r.object_path), '[]'::jsonb)
  INTO v_aborted_paths
  FROM public.storage_deletion_reservations r
  WHERE r.website_id = p_website_id
    AND r.status = 'referenced_aborted';

  SELECT COALESCE(
    pg_catalog.jsonb_agg(
      jsonb_build_object(
        'objectPath', r.object_path,
        'referencedByTable', r.referenced_by_table,
        'reason', r.aborted_reason,
        'detectedAt', r.referenced_after_delete_at
      )
      ORDER BY r.object_path
    ),
    '[]'::jsonb
  )
  INTO v_post_delete_refs
  FROM public.storage_deletion_reservations r
  WHERE r.website_id = p_website_id
    AND r.status = 'deleted'
    AND r.referenced_after_delete_at IS NOT NULL;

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
      'preservedReferencePaths', v_job.preserved_reference_paths,
      'manualReviewPaths', v_job.manual_review_paths,
      'manualReviewRequired', v_job.manual_review_required,
      'abortedReferencePaths', v_aborted_paths,
      'postDeleteReferencedPaths', v_post_delete_refs,
      'hasPostDeleteDanglingReferences', (pg_catalog.jsonb_array_length(v_post_delete_refs) > 0),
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
$function$;

-- ------------------------------------------------------------------------------
-- 8. STRICT ACLs & OWNERSHIP ALIGNMENT (all 9 functions)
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
    'public.guard_reserved_storage_paths()',
    'public.validate_storage_deletion_reservation_transition()',
    'public.admin_verify_storage_paths_for_deletion(uuid, jsonb, uuid, uuid)',
    'public.admin_record_website_storage_cleanup_result(uuid, uuid, text, integer, jsonb, text, jsonb, jsonb, uuid)',
    'public.admin_permanently_delete_website(uuid, uuid, text, text)',
    'public.admin_delete_subscribed_website(uuid)',
    'public.admin_recover_storage_deletion_reservation(uuid, uuid, jsonb, text, text)',
    'public.admin_get_pending_website_storage_cleanups(uuid, integer)',
    'public.admin_get_website_storage_cleanup_job(uuid, uuid)'
  ]
  LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO %I', v_sig, v_owner_name);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', v_sig);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM anon, authenticated', v_sig);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', v_sig);
  END LOOP;
END;
$$;

-- Reinforce table isolation (no client access to sdr, no client write to wdsc)
REVOKE ALL ON TABLE public.storage_deletion_reservations FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.storage_deletion_reservations TO service_role;
REVOKE ALL ON TABLE public.website_deletion_storage_cleanups FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.website_deletion_storage_cleanups TO authenticated;
GRANT ALL ON TABLE public.website_deletion_storage_cleanups TO service_role;

-- Reload PostgREST schema cache
NOTIFY pgrst, 'reload schema';

COMMIT;
