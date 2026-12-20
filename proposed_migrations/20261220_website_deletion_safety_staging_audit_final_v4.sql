-- ==============================================================================
-- GoAMAAS Website Deletion Safety — Staging Audit Final v4 (READ-ONLY)
-- File: proposed_migrations/20261220_website_deletion_safety_staging_audit_final_v4.sql
--
-- Strictly READ-ONLY: SELECT queries only; zero DDL/DML/RPC execution.
-- Preserves v2 and v3 audit files unchanged.
-- Validates Finding 1 (reservation expiry, token fencing, global lock ordering,
-- post-delete dangling references) + Finding 2 (ownerless persistence) + ACL/RLS/FK.
--
-- Target: STAGING (umiheyukaddfaupsyooh) ONLY.
-- Production (rqmgnewipgqgmvzpbrfn) MUST REMAIN UNTOUCHED.
-- ==============================================================================

-- A1. All 6 Finding 1 hardened function digests, security mode, volatility, search_path, owner, ACL
WITH expected(sig, expect_secdef, expect_vol, expected_sha256) AS (
  VALUES
    ('public.guard_reserved_storage_paths()', true, 'v', 'aa883bea1cd70f840e4281cf466918847e09a65791516368c07ded65e895ef28'),
    ('public.admin_verify_storage_paths_for_deletion(uuid, jsonb, uuid, uuid)', false, 'v', '3670d90ce8696c1f4bc74200120b537728253b4d6e693501a42d28f7c12569a7'),
    ('public.admin_record_website_storage_cleanup_result(uuid, uuid, text, integer, jsonb, text, jsonb, jsonb, uuid)', false, 'v', 'c11a738f86164462ffce4c5e8477c42a24357fe15883c88542a9a7cfc3d0e54a'),
    ('public.admin_permanently_delete_website(uuid, uuid, text, text)', false, 'v', 'd76c4bc0978a69b3158a74c6367c7c8d6260d5f25e7a7cbfcb6b2073f11983b3'),
    ('public.admin_get_pending_website_storage_cleanups(uuid, integer)', false, 's', '4a44fb88883c167ae853f258186719e7607e52fa2cabc00135673fc3eb46b6e0'),
    ('public.admin_get_website_storage_cleanup_job(uuid, uuid)', false, 's', '514e3f1406a7e9c8217a84a1c3b0203d9eea23199a9beaa9943750a91d6ecbdc')
),
pr_owner AS (
  SELECT relowner AS owner_oid
  FROM pg_catalog.pg_class
  WHERE oid = pg_catalog.to_regclass('public.payment_requests')
)
SELECT
  'A1_finding1_function_digests' AS audit_check,
  e.sig,
  (
    p.oid IS NOT NULL
    AND pg_catalog.encode(
      pg_catalog.sha256(
        pg_catalog.convert_to(
          pg_catalog.btrim(
            pg_catalog.regexp_replace(pg_catalog.replace(p.prosrc, E'\r\n', E'\n'), E'\r', E'\n', 'g'),
            E' \t\n'
          ),
          'UTF8'
        )
      ),
      'hex'
    ) = e.expected_sha256
    AND p.prosecdef = e.expect_secdef
    AND p.provolatile::TEXT = e.expect_vol
    AND p.proowner = pr_owner.owner_oid
    AND NOT pg_catalog.has_function_privilege('anon', p.oid, 'EXECUTE')
    AND NOT pg_catalog.has_function_privilege('authenticated', p.oid, 'EXECUTE')
    AND pg_catalog.has_function_privilege('service_role', p.oid, 'EXECUTE')
  ) AS passed,
  e.expected_sha256,
  pg_catalog.encode(
    pg_catalog.sha256(
      pg_catalog.convert_to(
        pg_catalog.btrim(
          pg_catalog.regexp_replace(pg_catalog.replace(p.prosrc, E'\r\n', E'\n'), E'\r', E'\n', 'g'),
          E' \t\n'
        ),
        'UTF8'
      )
    ),
    'hex'
  ) AS actual_sha256
FROM expected e
CROSS JOIN pr_owner
LEFT JOIN pg_catalog.pg_proc p ON p.oid = pg_catalog.to_regprocedure(e.sig)
ORDER BY e.sig;

-- A2. Verify guard_reserved_storage_paths() hardening markers (no expires_at bypass, v_res RECORD, short-circuit, no wdsc write)
SELECT
  'A2_guard_trigger_hardening' AS audit_check,
  (p.prosrc NOT ILIKE '%expires_at > NOW()%') AS no_expiry_fast_path_bypass,
  (p.prosrc ILIKE '%status IN (''reserved'', ''deleted'')%') AS watches_reserved_and_deleted,
  (p.prosrc ILIKE '%SELECT r.id, r.status, r.referenced_by_table, r.aborted_reason%') AS selects_explicit_v_res_cols,
  (p.prosrc ILIKE '%avatar_url%' AND p.prosrc ILIKE '%logo_url%' AND p.prosrc ILIKE '%IS NOT DISTINCT FROM%') AS has_profile_store_short_circuit,
  (p.prosrc NOT ILIKE '%UPDATE public.website_deletion_storage_cleanups%') AS never_updates_wdsc,
  (p.prosrc ILIKE '%Post-delete reference written to %') AS preserves_deleted_with_dangling_note,
  (
    p.prosrc NOT ILIKE '%expires_at > NOW()%'
    AND p.prosrc ILIKE '%status IN (''reserved'', ''deleted'')%'
    AND p.prosrc ILIKE '%SELECT r.id, r.status, r.referenced_by_table, r.aborted_reason%'
    AND p.prosrc ILIKE '%avatar_url%'
    AND p.prosrc ILIKE '%logo_url%'
    AND p.prosrc ILIKE '%IS NOT DISTINCT FROM%'
    AND p.prosrc NOT ILIKE '%UPDATE public.website_deletion_storage_cleanups%'
    AND p.prosrc ILIKE '%Post-delete reference written to %'
  ) AS passed
FROM pg_catalog.pg_proc p
WHERE p.oid = pg_catalog.to_regprocedure('public.guard_reserved_storage_paths()');

-- A3. Verify partial index validity & definition
SELECT
  'A3_partial_index' AS audit_check,
  c.relname,
  i.indisvalid,
  i.indisready,
  pg_catalog.pg_get_indexdef(i.indexrelid) AS index_def,
  (i.indisvalid AND i.indisready) AS passed
FROM pg_catalog.pg_index i
JOIN pg_catalog.pg_class c ON c.oid = i.indexrelid
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relname = 'idx_storage_deletion_reservations_watched_lower';

-- A4. Verify zero non-internal triggers on public.website_deletion_storage_cleanups
SELECT
  'A4_wdsc_zero_triggers' AS audit_check,
  COUNT(*) AS trigger_count,
  (COUNT(*) = 0) AS passed
FROM pg_catalog.pg_trigger tg
JOIN pg_catalog.pg_class t ON t.oid = tg.tgrelid
JOIN pg_catalog.pg_namespace n ON n.oid = t.relnamespace
WHERE n.nspname = 'public'
  AND t.relname = 'website_deletion_storage_cleanups'
  AND NOT tg.tgisinternal;

-- A5. Verify Finding 2 ownerless column invariant + ownerless guard markers
SELECT
  'A5_finding2_ownerless_invariants' AS audit_check,
  (col.is_nullable = 'YES') AS owner_user_id_nullable,
  (rec.prosrc ILIKE '%v_existing.owner_user_id IS NULL OR COALESCE(v_existing.attempt_count, 0) = 0%') AS record_preserves_ownerless_union,
  (del.prosrc ILIKE '%ELSIF v_manual_review_required OR pg_catalog.jsonb_array_length(v_cleanup_object_paths) > 0 THEN%') AS delete_preserves_ownerless_branch,
  (
    col.is_nullable = 'YES'
    AND rec.prosrc ILIKE '%v_existing.owner_user_id IS NULL OR COALESCE(v_existing.attempt_count, 0) = 0%'
    AND del.prosrc ILIKE '%ELSIF v_manual_review_required OR pg_catalog.jsonb_array_length(v_cleanup_object_paths) > 0 THEN%'
  ) AS passed
FROM information_schema.columns col
CROSS JOIN pg_catalog.pg_proc rec
CROSS JOIN pg_catalog.pg_proc del
WHERE col.table_schema = 'public'
  AND col.table_name = 'website_deletion_storage_cleanups'
  AND col.column_name = 'owner_user_id'
  AND rec.oid = pg_catalog.to_regprocedure('public.admin_record_website_storage_cleanup_result(uuid, uuid, text, integer, jsonb, text, jsonb, jsonb, uuid)')
  AND del.oid = pg_catalog.to_regprocedure('public.admin_permanently_delete_website(uuid, uuid, text, text)');

-- A6. Verify RLS enabled, zero client privileges on reservations, and audit_log_id FK
SELECT
  'A6_rls_acl_fk_invariants' AS audit_check,
  wdsc.relrowsecurity AS wdsc_rls,
  sdr.relrowsecurity AS sdr_rls,
  NOT pg_catalog.has_table_privilege('anon', 'public.storage_deletion_reservations', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE') AS anon_sdr_revoked,
  NOT pg_catalog.has_table_privilege('authenticated', 'public.storage_deletion_reservations', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE') AS auth_sdr_revoked,
  EXISTS (
    SELECT 1
    FROM pg_catalog.pg_constraint con
    WHERE con.conrelid = wdsc.oid
      AND con.contype = 'f'
      AND con.confrelid = pg_catalog.to_regclass('public.website_lifecycle_audit_logs')
  ) AS audit_log_fk_present
FROM pg_catalog.pg_class wdsc
CROSS JOIN pg_catalog.pg_class sdr
WHERE wdsc.oid = pg_catalog.to_regclass('public.website_deletion_storage_cleanups')
  AND sdr.oid = pg_catalog.to_regclass('public.storage_deletion_reservations');

-- A7. Verify current reservation & dangling-reference health summary (read-only)
SELECT
  'A7_reservation_health_summary' AS audit_check,
  COUNT(*) FILTER (WHERE status = 'reserved' AND expires_at > NOW()) AS active_reserved,
  COUNT(*) FILTER (WHERE status = 'reserved' AND expires_at <= NOW()) AS expired_reserved,
  COUNT(*) FILTER (WHERE status = 'referenced_aborted') AS pre_delete_aborted,
  COUNT(*) FILTER (WHERE status = 'deleted' AND (referenced_by_table IS NOT NULL OR aborted_reason LIKE 'Post-delete reference written to %')) AS post_delete_dangling,
  COUNT(*) FILTER (WHERE status = 'deleted' AND referenced_by_table IS NULL AND aborted_reason IS NULL) AS clean_deleted
FROM public.storage_deletion_reservations;
