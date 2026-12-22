-- ==============================================================================
-- GoAMAAS Finding 1 Patch Read-Only Post-Verification Script (STAGING ONLY)
-- File: proposed_migrations/20261221_fix_finding1_storage_lock_order_alias_post_verify.sql
--
-- Strictly READ-ONLY: executes SELECT/WITH statements only; makes zero mutations.
-- Run manually on STAGING (umiheyukaddfaupsyooh) AFTER applying
-- 20261221_fix_finding1_storage_lock_order_alias.sql.
-- Production (rqmgnewipgqgmvzpbrfn) MUST REMAIN UNTOUCHED.
-- ==============================================================================

-- V1. Verify exact signatures, new SHA-256 digests, corrected ORDER BY subquery,
--     removal of invalid ORDER BY alias+COLLATE, SECURITY INVOKER, VOLATILE,
--     pinned search_path, owner alignment, and service_role-only EXECUTE ACLs.
WITH expected(sig, expect_secdef, expect_vol, expected_prosrc_sha256) AS (
  VALUES
    (
      'public.admin_verify_storage_paths_for_deletion(uuid, jsonb, uuid, uuid)',
      false,
      'v',
      '2b73a39971ca2f4d4bf92a2b7dd6865e4241ce2a947c80582d977fcd2e99cb8e'
    ),
    (
      'public.admin_record_website_storage_cleanup_result(uuid, uuid, text, integer, jsonb, text, jsonb, jsonb, uuid)',
      false,
      'v',
      '39065888822750bf144b1fc2c88734530e1e9f2523199ef03855be75574e511e'
    )
),
pr_owner AS (
  SELECT relowner AS owner_oid
  FROM pg_catalog.pg_class
  WHERE oid = pg_catalog.to_regclass('public.payment_requests')
),
checked AS (
  SELECT
    e.sig,
    e.expected_prosrc_sha256,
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
    CASE
      WHEN p.oid IS NOT NULL THEN
        pg_catalog.strpos(
          pg_catalog.pg_get_functiondef(p.oid),
          'ORDER BY t.lock_key, t.path_lower COLLATE "C", t.orig_path'
        ) > 0
      ELSE false
    END AS has_corrected_order_by,
    CASE
      WHEN p.oid IS NOT NULL THEN
        pg_catalog.strpos(
          pg_catalog.pg_get_functiondef(p.oid),
          'ORDER BY lock_key, path_lower COLLATE "C", orig_path'
        ) = 0
      ELSE false
    END AS invalid_order_by_removed,
    (p.oid IS NOT NULL AND p.prosecdef = e.expect_secdef) AS secdef_ok,
    (p.oid IS NOT NULL AND p.provolatile::TEXT = e.expect_vol) AS volatility_ok,
    (p.oid IS NOT NULL AND p.proowner = pr_owner.owner_oid) AS owner_ok,
    (
      p.oid IS NOT NULL
      AND EXISTS (
        SELECT 1
        FROM pg_catalog.unnest(COALESCE(p.proconfig, ARRAY[]::TEXT[])) AS cfg
        WHERE cfg ~ '^search_path=\s*"?pg_catalog"?\s*,\s*"?public"?\s*,\s*"?pg_temp"?\s*$'
      )
    ) AS search_path_ok,
    (
      p.oid IS NOT NULL
      AND NOT pg_catalog.has_function_privilege('anon', p.oid, 'EXECUTE')
      AND NOT pg_catalog.has_function_privilege('authenticated', p.oid, 'EXECUTE')
      AND pg_catalog.has_function_privilege('service_role', p.oid, 'EXECUTE')
    ) AS acl_ok
  FROM expected e
  CROSS JOIN pr_owner
  LEFT JOIN pg_catalog.pg_proc p ON p.oid = pg_catalog.to_regprocedure(e.sig)
)
SELECT
  'V1_patched_functions_and_security' AS check_name,
  sig,
  expected_prosrc_sha256,
  actual_prosrc_sha256,
  has_corrected_order_by,
  invalid_order_by_removed,
  secdef_ok,
  volatility_ok,
  owner_ok,
  search_path_ok,
  acl_ok,
  CASE
    WHEN fn_oid IS NOT NULL
     AND actual_prosrc_sha256 = expected_prosrc_sha256
     AND has_corrected_order_by
     AND invalid_order_by_removed
     AND secdef_ok
     AND volatility_ok
     AND owner_ok
     AND search_path_ok
     AND acl_ok
    THEN 'PASS'
    ELSE 'BLOCKED'
  END AS status
FROM checked
ORDER BY sig;

-- V2. Overall post-verification verdict
WITH expected(sig, expect_secdef, expect_vol, expected_prosrc_sha256) AS (
  VALUES
    (
      'public.admin_verify_storage_paths_for_deletion(uuid, jsonb, uuid, uuid)',
      false,
      'v',
      '2b73a39971ca2f4d4bf92a2b7dd6865e4241ce2a947c80582d977fcd2e99cb8e'
    ),
    (
      'public.admin_record_website_storage_cleanup_result(uuid, uuid, text, integer, jsonb, text, jsonb, jsonb, uuid)',
      false,
      'v',
      '39065888822750bf144b1fc2c88734530e1e9f2523199ef03855be75574e511e'
    )
),
pr_owner AS (
  SELECT relowner AS owner_oid
  FROM pg_catalog.pg_class
  WHERE oid = pg_catalog.to_regclass('public.payment_requests')
),
checked AS (
  SELECT
    p.oid AS fn_oid,
    (
      p.oid IS NOT NULL
      AND pg_catalog.encode(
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
      ) = e.expected_prosrc_sha256
      AND pg_catalog.strpos(
        pg_catalog.pg_get_functiondef(p.oid),
        'ORDER BY t.lock_key, t.path_lower COLLATE "C", t.orig_path'
      ) > 0
      AND pg_catalog.strpos(
        pg_catalog.pg_get_functiondef(p.oid),
        'ORDER BY lock_key, path_lower COLLATE "C", orig_path'
      ) = 0
      AND p.prosecdef = e.expect_secdef
      AND p.provolatile::TEXT = e.expect_vol
      AND p.proowner = pr_owner.owner_oid
      AND EXISTS (
        SELECT 1
        FROM pg_catalog.unnest(COALESCE(p.proconfig, ARRAY[]::TEXT[])) AS cfg
        WHERE cfg ~ '^search_path=\s*"?pg_catalog"?\s*,\s*"?public"?\s*,\s*"?pg_temp"?\s*$'
      )
      AND NOT pg_catalog.has_function_privilege('anon', p.oid, 'EXECUTE')
      AND NOT pg_catalog.has_function_privilege('authenticated', p.oid, 'EXECUTE')
      AND pg_catalog.has_function_privilege('service_role', p.oid, 'EXECUTE')
    ) AS all_ok
  FROM expected e
  CROSS JOIN pr_owner
  LEFT JOIN pg_catalog.pg_proc p ON p.oid = pg_catalog.to_regprocedure(e.sig)
)
SELECT
  'V2_overall_post_verify_verdict' AS check_name,
  COUNT(*) FILTER (WHERE all_ok) AS passed_count,
  COUNT(*) AS expected_count,
  CASE
    WHEN COUNT(*) = 2 AND COUNT(*) FILTER (WHERE all_ok) = 2 THEN 'PASS'
    ELSE 'BLOCKED'
  END AS verdict
FROM checked;

-- V3. Confirm Finding 2 ownerless column invariant remains intact
SELECT
  'V3_owner_user_id_still_nullable' AS check_name,
  c.is_nullable,
  CASE WHEN c.is_nullable = 'YES' THEN 'PASS' ELSE 'BLOCKED' END AS status
FROM information_schema.columns c
WHERE c.table_schema = 'public'
  AND c.table_name = 'website_deletion_storage_cleanups'
  AND c.column_name = 'owner_user_id';

-- V4. Confirm zero non-internal triggers on public.website_deletion_storage_cleanups
SELECT
  'V4_wdsc_zero_user_triggers' AS check_name,
  COUNT(*) AS trigger_count,
  CASE WHEN COUNT(*) = 0 THEN 'PASS' ELSE 'BLOCKED' END AS status
FROM pg_catalog.pg_trigger tg
JOIN pg_catalog.pg_class t ON t.oid = tg.tgrelid
JOIN pg_catalog.pg_namespace n ON n.oid = t.relnamespace
WHERE n.nspname = 'public'
  AND t.relname = 'website_deletion_storage_cleanups'
  AND NOT tg.tgisinternal;
