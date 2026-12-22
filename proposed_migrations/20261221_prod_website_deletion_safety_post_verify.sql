-- ==============================================================================
-- GoAMAAS Website Deletion Safety — STRICTLY READ-ONLY PRODUCTION POST-VERIFY
-- File: proposed_migrations/20261221_prod_website_deletion_safety_post_verify.sql
--
-- TARGET PROJECT: PRODUCTION (rqmgnewipgqgmvzpbrfn) — READ-ONLY VERIFICATION.
-- Do NOT mix with STAGING (umiheyukaddfaupsyooh).
-- Strictly READ-ONLY: executes SELECT / WITH statements only. Zero DDL/DML/RPC.
-- Run manually AFTER applying the approved migration chain through
-- 20261221_fix_finding1_storage_lock_order_alias.sql (and disabling legacy
-- admin_delete_subscribed_website(uuid) if previously active).
-- Note: Explicitly includes search_path_ok in every function status AND in the
-- final PV5_overall_production_post_verify_verdict (PASS / BLOCKED).
-- ==============================================================================

-- PV1. Verify ALL 7 functions match final target SHA-256 digests, SECURITY mode,
--      volatility, owner alignment, pinned search_path, strict ACL allowlist,
--      and corrected ORDER BY clauses (for verify and record).
WITH expected(sig, expect_secdef, expect_vol, expected_prosrc_sha256, check_order_by) AS (
  VALUES
    ('public.guard_reserved_storage_paths()', true, 'v', 'aa883bea1cd70f840e4281cf466918847e09a65791516368c07ded65e895ef28', false),
    ('public.admin_verify_storage_paths_for_deletion(uuid, jsonb, uuid, uuid)', false, 'v', '2b73a39971ca2f4d4bf92a2b7dd6865e4241ce2a947c80582d977fcd2e99cb8e', true),
    ('public.admin_record_website_storage_cleanup_result(uuid, uuid, text, integer, jsonb, text, jsonb, jsonb, uuid)', false, 'v', '39065888822750bf144b1fc2c88734530e1e9f2523199ef03855be75574e511e', true),
    ('public.admin_permanently_delete_website(uuid, uuid, text, text)', false, 'v', 'd76c4bc0978a69b3158a74c6367c7c8d6260d5f25e7a7cbfcb6b2073f11983b3', false),
    ('public.admin_delete_subscribed_website(uuid)', false, 'v', 'b1a63ee6461d15fcb4ee277afd3129ae3cf83eb48b10495d5c2f9ea06f9cbe99', false),
    ('public.admin_get_pending_website_storage_cleanups(uuid, integer)', false, 's', '4a44fb88883c167ae853f258186719e7607e52fa2cabc00135673fc3eb46b6e0', false),
    ('public.admin_get_website_storage_cleanup_job(uuid, uuid)', false, 's', '514e3f1406a7e9c8217a84a1c3b0203d9eea23199a9beaa9943750a91d6ecbdc', false)
),
pr_owner AS (
  SELECT c.relowner AS owner_oid
  FROM pg_catalog.pg_class c
  WHERE c.oid = pg_catalog.to_regclass('public.payment_requests')
),
checked AS (
  SELECT
    e.sig,
    e.expected_prosrc_sha256,
    e.check_order_by,
    p.oid AS fn_oid,
    CASE
      WHEN p.oid IS NOT NULL THEN
        pg_catalog.encode(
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
      ELSE NULL
    END AS actual_prosrc_sha256,
    (p.oid IS NOT NULL AND p.prosecdef = e.expect_secdef) AS secdef_ok,
    (p.oid IS NOT NULL AND p.provolatile::text = e.expect_vol) AS volatility_ok,
    (p.oid IS NOT NULL AND p.proowner = pr_owner.owner_oid) AS owner_ok,
    (
      p.oid IS NOT NULL
      AND EXISTS (
        SELECT 1
        FROM pg_catalog.unnest(COALESCE(p.proconfig, ARRAY[]::text[])) AS cfg
        WHERE cfg ~ E'^search_path=\\s*"?pg_catalog"?\\s*,\\s*"?public"?\\s*,\\s*"?pg_temp"?\\s*$'
      )
    ) AS search_path_ok,
    (
      p.oid IS NOT NULL
      AND p.proacl IS NOT NULL
      AND NOT pg_catalog.has_function_privilege('anon', p.oid, 'EXECUTE')
      AND NOT pg_catalog.has_function_privilege('authenticated', p.oid, 'EXECUTE')
      AND pg_catalog.has_function_privilege('service_role', p.oid, 'EXECUTE')
      AND NOT EXISTS (
        SELECT 1 FROM pg_catalog.aclexplode(p.proacl) a
        WHERE a.grantee = 0::oid AND a.privilege_type = 'EXECUTE'
      )
      AND NOT EXISTS (
        SELECT 1
        FROM pg_catalog.aclexplode(p.proacl) a
        LEFT JOIN pg_catalog.pg_roles r ON r.oid = a.grantee
        WHERE (a.grantee <> p.proowner AND r.rolname IS DISTINCT FROM 'service_role')
           OR a.privilege_type <> 'EXECUTE'
           OR a.is_grantable IS TRUE
      )
    ) AS acl_ok,
    CASE
      WHEN NOT e.check_order_by THEN true
      WHEN p.oid IS NULL THEN false
      ELSE (
        pg_catalog.strpos(
          pg_catalog.pg_get_functiondef(p.oid),
          'ORDER BY t.lock_key, t.path_lower COLLATE "C", t.orig_path'
        ) > 0
        AND pg_catalog.strpos(
          pg_catalog.pg_get_functiondef(p.oid),
          'ORDER BY lock_key, path_lower COLLATE "C", orig_path'
        ) = 0
      )
    END AS order_by_fix_ok
  FROM expected e
  CROSS JOIN pr_owner
  LEFT JOIN pg_catalog.pg_proc p ON p.oid = pg_catalog.to_regprocedure(e.sig)
)
SELECT
  'PV1_all_7_functions_and_security' AS check_name,
  sig,
  expected_prosrc_sha256,
  actual_prosrc_sha256,
  secdef_ok,
  volatility_ok,
  owner_ok,
  search_path_ok,
  acl_ok,
  order_by_fix_ok,
  CASE
    WHEN fn_oid IS NOT NULL
     AND actual_prosrc_sha256 = expected_prosrc_sha256
     AND secdef_ok
     AND volatility_ok
     AND owner_ok
     AND search_path_ok
     AND acl_ok
     AND order_by_fix_ok
    THEN 'PASS'
    ELSE 'BLOCKED'
  END AS status
FROM checked
ORDER BY sig;

-- PV2. Verify Finding 1 & Finding 2 behavioral markers
SELECT
  'PV2_finding1_and_finding2_markers' AS check_name,
  (guard.prosrc NOT ILIKE '%expires_at > NOW()%') AS guard_no_expiry_bypass,
  (guard.prosrc ILIKE '%status IN (''reserved'', ''deleted'')%') AS guard_watches_reserved_and_deleted,
  (guard.prosrc ILIKE '%Post-delete reference written to %') AS guard_preserves_deleted_metadata,
  (guard.prosrc NOT ILIKE '%UPDATE public.website_deletion_storage_cleanups%') AS guard_never_updates_wdsc,
  (rec.prosrc ILIKE '%v_existing.owner_user_id IS NULL OR COALESCE(v_existing.attempt_count, 0) = 0%') AS record_preserves_ownerless_union,
  (del.prosrc ILIKE '%ELSIF v_manual_review_required OR pg_catalog.jsonb_array_length(v_cleanup_object_paths) > 0 THEN%') AS delete_preserves_ownerless_branch,
  CASE
    WHEN guard.prosrc NOT ILIKE '%expires_at > NOW()%'
     AND guard.prosrc ILIKE '%status IN (''reserved'', ''deleted'')%'
     AND guard.prosrc ILIKE '%Post-delete reference written to %'
     AND guard.prosrc NOT ILIKE '%UPDATE public.website_deletion_storage_cleanups%'
     AND rec.prosrc ILIKE '%v_existing.owner_user_id IS NULL OR COALESCE(v_existing.attempt_count, 0) = 0%'
     AND del.prosrc ILIKE '%ELSIF v_manual_review_required OR pg_catalog.jsonb_array_length(v_cleanup_object_paths) > 0 THEN%'
    THEN 'PASS'
    ELSE 'BLOCKED'
  END AS status
FROM pg_catalog.pg_proc guard
CROSS JOIN pg_catalog.pg_proc rec
CROSS JOIN pg_catalog.pg_proc del
WHERE guard.oid = pg_catalog.to_regprocedure('public.guard_reserved_storage_paths()')
  AND rec.oid = pg_catalog.to_regprocedure('public.admin_record_website_storage_cleanup_result(uuid, uuid, text, integer, jsonb, text, jsonb, jsonb, uuid)')
  AND del.oid = pg_catalog.to_regprocedure('public.admin_permanently_delete_website(uuid, uuid, text, text)');

-- PV3. Schema, partial index, trigger, RLS, table ACL, and FK invariants
SELECT
  'PV3_schema_index_rls_acls' AS check_name,
  (c.is_nullable = 'YES' AND c.data_type = 'uuid') AS owner_user_id_nullable_uuid,
  EXISTS (
    SELECT 1
    FROM pg_catalog.pg_index i
    JOIN pg_catalog.pg_class ic ON ic.oid = i.indexrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = ic.relnamespace
    WHERE n.nspname = 'public'
      AND ic.relname = 'idx_storage_deletion_reservations_watched_lower'
      AND i.indisvalid AND i.indisready
      AND pg_catalog.pg_get_indexdef(i.indexrelid) ILIKE '%reserved%'
      AND pg_catalog.pg_get_indexdef(i.indexrelid) ILIKE '%deleted%'
  ) AS watched_partial_index_ok,
  (
    SELECT COUNT(*) = 0
    FROM pg_catalog.pg_trigger tg
    WHERE tg.tgrelid = wdsc.oid AND NOT tg.tgisinternal
  ) AS wdsc_zero_user_triggers,
  wdsc.relrowsecurity AS wdsc_rls,
  sdr.relrowsecurity AS sdr_rls,
  NOT pg_catalog.has_table_privilege('anon', 'public.storage_deletion_reservations', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE') AS anon_sdr_blocked,
  NOT pg_catalog.has_table_privilege('authenticated', 'public.storage_deletion_reservations', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE') AS auth_sdr_blocked,
  NOT pg_catalog.has_table_privilege('anon', 'public.website_deletion_storage_cleanups', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE') AS anon_wdsc_blocked,
  NOT pg_catalog.has_table_privilege('authenticated', 'public.website_deletion_storage_cleanups', 'INSERT, UPDATE, DELETE, TRUNCATE') AS auth_wdsc_write_blocked,
  EXISTS (
    SELECT 1
    FROM pg_catalog.pg_constraint con
    WHERE con.conrelid = wdsc.oid
      AND con.contype = 'f'
      AND con.confrelid = pg_catalog.to_regclass('public.website_lifecycle_audit_logs')
  ) AS audit_log_fk_present,
  CASE
    WHEN c.is_nullable = 'YES'
     AND c.data_type = 'uuid'
     AND wdsc.relrowsecurity
     AND sdr.relrowsecurity
     AND NOT pg_catalog.has_table_privilege('anon', 'public.storage_deletion_reservations', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE')
     AND NOT pg_catalog.has_table_privilege('authenticated', 'public.storage_deletion_reservations', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE')
     AND NOT pg_catalog.has_table_privilege('anon', 'public.website_deletion_storage_cleanups', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE')
     AND NOT pg_catalog.has_table_privilege('authenticated', 'public.website_deletion_storage_cleanups', 'INSERT, UPDATE, DELETE, TRUNCATE')
     AND (SELECT COUNT(*) = 0 FROM pg_catalog.pg_trigger tg WHERE tg.tgrelid = wdsc.oid AND NOT tg.tgisinternal)
     AND EXISTS (
       SELECT 1
       FROM pg_catalog.pg_index i
       JOIN pg_catalog.pg_class ic ON ic.oid = i.indexrelid
       JOIN pg_catalog.pg_namespace n ON n.oid = ic.relnamespace
       WHERE n.nspname = 'public'
         AND ic.relname = 'idx_storage_deletion_reservations_watched_lower'
         AND i.indisvalid AND i.indisready
         AND pg_catalog.pg_get_indexdef(i.indexrelid) ILIKE '%reserved%'
         AND pg_catalog.pg_get_indexdef(i.indexrelid) ILIKE '%deleted%'
     )
    THEN 'PASS'
    ELSE 'BLOCKED'
  END AS status
FROM information_schema.columns c
CROSS JOIN pg_catalog.pg_class wdsc
CROSS JOIN pg_catalog.pg_class sdr
WHERE c.table_schema = 'public'
  AND c.table_name = 'website_deletion_storage_cleanups'
  AND c.column_name = 'owner_user_id'
  AND wdsc.oid = pg_catalog.to_regclass('public.website_deletion_storage_cleanups')
  AND sdr.oid = pg_catalog.to_regclass('public.storage_deletion_reservations');

-- PV4. Zero unexpected overloads check
SELECT
  'PV4_overload_check' AS check_name,
  COUNT(*) AS unexpected_overload_count,
  CASE WHEN COUNT(*) = 0 THEN 'PASS' ELSE 'BLOCKED' END AS status
FROM pg_catalog.pg_proc p
JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname NOT IN ('pg_catalog', 'information_schema')
  AND p.proname IN (
    'guard_reserved_storage_paths',
    'admin_verify_storage_paths_for_deletion',
    'admin_record_website_storage_cleanup_result',
    'admin_permanently_delete_website',
    'admin_delete_subscribed_website',
    'admin_get_pending_website_storage_cleanups',
    'admin_get_website_storage_cleanup_job'
  )
  AND NOT (
    n.nspname = 'public' AND (
      (p.proname = 'guard_reserved_storage_paths' AND pg_catalog.oidvectortypes(p.proargtypes) = '')
      OR (p.proname = 'admin_verify_storage_paths_for_deletion' AND pg_catalog.oidvectortypes(p.proargtypes) = 'uuid, jsonb, uuid, uuid')
      OR (p.proname = 'admin_record_website_storage_cleanup_result' AND pg_catalog.oidvectortypes(p.proargtypes) = 'uuid, uuid, text, integer, jsonb, text, jsonb, jsonb, uuid')
      OR (p.proname = 'admin_permanently_delete_website' AND pg_catalog.oidvectortypes(p.proargtypes) = 'uuid, uuid, text, text')
      OR (p.proname = 'admin_delete_subscribed_website' AND pg_catalog.oidvectortypes(p.proargtypes) = 'uuid')
      OR (p.proname = 'admin_get_pending_website_storage_cleanups' AND pg_catalog.oidvectortypes(p.proargtypes) = 'uuid, integer')
      OR (p.proname = 'admin_get_website_storage_cleanup_job' AND pg_catalog.oidvectortypes(p.proargtypes) = 'uuid, uuid')
    )
  );

-- PV5. Overall production post-verification verdict (PASS only if ALL 7 functions + all invariants pass)
WITH expected(sig, expect_secdef, expect_vol, expected_prosrc_sha256, check_order_by) AS (
  VALUES
    ('public.guard_reserved_storage_paths()', true, 'v', 'aa883bea1cd70f840e4281cf466918847e09a65791516368c07ded65e895ef28', false),
    ('public.admin_verify_storage_paths_for_deletion(uuid, jsonb, uuid, uuid)', false, 'v', '2b73a39971ca2f4d4bf92a2b7dd6865e4241ce2a947c80582d977fcd2e99cb8e', true),
    ('public.admin_record_website_storage_cleanup_result(uuid, uuid, text, integer, jsonb, text, jsonb, jsonb, uuid)', false, 'v', '39065888822750bf144b1fc2c88734530e1e9f2523199ef03855be75574e511e', true),
    ('public.admin_permanently_delete_website(uuid, uuid, text, text)', false, 'v', 'd76c4bc0978a69b3158a74c6367c7c8d6260d5f25e7a7cbfcb6b2073f11983b3', false),
    ('public.admin_delete_subscribed_website(uuid)', false, 'v', 'b1a63ee6461d15fcb4ee277afd3129ae3cf83eb48b10495d5c2f9ea06f9cbe99', false),
    ('public.admin_get_pending_website_storage_cleanups(uuid, integer)', false, 's', '4a44fb88883c167ae853f258186719e7607e52fa2cabc00135673fc3eb46b6e0', false),
    ('public.admin_get_website_storage_cleanup_job(uuid, uuid)', false, 's', '514e3f1406a7e9c8217a84a1c3b0203d9eea23199a9beaa9943750a91d6ecbdc', false)
),
pr_owner AS (
  SELECT c.relowner AS owner_oid
  FROM pg_catalog.pg_class c
  WHERE c.oid = pg_catalog.to_regclass('public.payment_requests')
),
fn_checks AS (
  SELECT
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
      ) = e.expected_prosrc_sha256
      AND p.prosecdef = e.expect_secdef
      AND p.provolatile::text = e.expect_vol
      AND p.proowner = pr_owner.owner_oid
      AND EXISTS (
        SELECT 1
        FROM pg_catalog.unnest(COALESCE(p.proconfig, ARRAY[]::text[])) AS cfg
        WHERE cfg ~ E'^search_path=\\s*"?pg_catalog"?\\s*,\\s*"?public"?\\s*,\\s*"?pg_temp"?\\s*$'
      )
      AND p.proacl IS NOT NULL
      AND NOT pg_catalog.has_function_privilege('anon', p.oid, 'EXECUTE')
      AND NOT pg_catalog.has_function_privilege('authenticated', p.oid, 'EXECUTE')
      AND pg_catalog.has_function_privilege('service_role', p.oid, 'EXECUTE')
      AND NOT EXISTS (
        SELECT 1 FROM pg_catalog.aclexplode(p.proacl) a
        WHERE a.grantee = 0::oid AND a.privilege_type = 'EXECUTE'
      )
      AND NOT EXISTS (
        SELECT 1
        FROM pg_catalog.aclexplode(p.proacl) a
        LEFT JOIN pg_catalog.pg_roles r ON r.oid = a.grantee
        WHERE (a.grantee <> p.proowner AND r.rolname IS DISTINCT FROM 'service_role')
           OR a.privilege_type <> 'EXECUTE'
           OR a.is_grantable IS TRUE
      )
      AND (
        NOT e.check_order_by
        OR (
          pg_catalog.strpos(pg_catalog.pg_get_functiondef(p.oid), 'ORDER BY t.lock_key, t.path_lower COLLATE "C", t.orig_path') > 0
          AND pg_catalog.strpos(pg_catalog.pg_get_functiondef(p.oid), 'ORDER BY lock_key, path_lower COLLATE "C", orig_path') = 0
        )
      )
    ) AS ok
  FROM expected e
  CROSS JOIN pr_owner
  LEFT JOIN pg_catalog.pg_proc p ON p.oid = pg_catalog.to_regprocedure(e.sig)
)
SELECT
  'PV5_overall_production_post_verify_verdict' AS check_name,
  COUNT(*) FILTER (WHERE ok) AS passed_functions,
  COUNT(*) AS expected_functions,
  CASE
    WHEN COUNT(*) = 7
     AND COUNT(*) FILTER (WHERE ok) = 7
     AND COALESCE((SELECT c.is_nullable = 'YES' FROM information_schema.columns c WHERE c.table_schema = 'public' AND c.table_name = 'website_deletion_storage_cleanups' AND c.column_name = 'owner_user_id'), false)
     AND EXISTS (SELECT 1 FROM pg_catalog.pg_index i JOIN pg_catalog.pg_class ic ON ic.oid = i.indexrelid JOIN pg_catalog.pg_namespace n ON n.oid = ic.relnamespace WHERE n.nspname = 'public' AND ic.relname = 'idx_storage_deletion_reservations_watched_lower' AND i.indisvalid AND i.indisready)
     AND (SELECT COUNT(*) = 0 FROM pg_catalog.pg_trigger tg WHERE tg.tgrelid = pg_catalog.to_regclass('public.website_deletion_storage_cleanups') AND NOT tg.tgisinternal)
     AND NOT pg_catalog.has_table_privilege('anon', 'public.storage_deletion_reservations', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE')
     AND NOT pg_catalog.has_table_privilege('authenticated', 'public.storage_deletion_reservations', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE')
     AND NOT pg_catalog.has_table_privilege('anon', 'public.website_deletion_storage_cleanups', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE')
     AND NOT pg_catalog.has_table_privilege('authenticated', 'public.website_deletion_storage_cleanups', 'INSERT, UPDATE, DELETE, TRUNCATE')
    THEN 'PASS'
    ELSE 'BLOCKED'
  END AS verdict
FROM fn_checks;

-- PV6. Post-migration reservation & dangling-reference health summary (read-only)
SELECT
  'PV6_reservation_health_summary' AS check_name,
  COUNT(*) FILTER (WHERE status = 'reserved' AND expires_at > NOW()) AS active_reserved,
  COUNT(*) FILTER (WHERE status = 'reserved' AND expires_at <= NOW()) AS expired_reserved,
  COUNT(*) FILTER (WHERE status = 'referenced_aborted') AS pre_delete_aborted,
  COUNT(*) FILTER (WHERE status = 'deleted' AND (referenced_by_table IS NOT NULL OR aborted_reason LIKE 'Post-delete reference written to %')) AS post_delete_dangling,
  COUNT(*) FILTER (WHERE status = 'deleted' AND referenced_by_table IS NULL AND aborted_reason IS NULL) AS clean_deleted
FROM public.storage_deletion_reservations;
