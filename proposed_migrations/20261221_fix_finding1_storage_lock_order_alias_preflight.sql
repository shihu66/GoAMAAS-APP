-- ==============================================================================
-- GoAMAAS Finding 1 Patch Read-Only Preflight Script (STAGING ONLY)
-- File: proposed_migrations/20261221_fix_finding1_storage_lock_order_alias_preflight.sql
--
-- Strictly READ-ONLY: executes SELECT/WITH statements only; makes zero mutations.
-- Target environment: STAGING (umiheyukaddfaupsyooh) BEFORE running
-- 20261221_fix_finding1_storage_lock_order_alias.sql.
-- Production (rqmgnewipgqgmvzpbrfn) MUST REMAIN UNTOUCHED.
--
-- Note on digest calculation:
--   The baseline SHA-256 hashes (3670d90c... and c11a738f...) are normalized
--   p.prosrc digests computed via built-in pg_catalog.sha256 (matching the
--   20261220 preflight/post-verify scripts; no pgcrypto extension required).
--   pg_catalog.pg_get_functiondef(p.oid) is also read and hashed for visibility.
-- ==============================================================================

-- P1. Per-function baseline digest & invalid ORDER BY clause inspection
WITH expected(sig, expected_prosrc_sha256) AS (
  VALUES
    (
      'public.admin_verify_storage_paths_for_deletion(uuid, jsonb, uuid, uuid)',
      '3670d90ce8696c1f4bc74200120b537728253b4d6e693501a42d28f7c12569a7'
    ),
    (
      'public.admin_record_website_storage_cleanup_result(uuid, uuid, text, integer, jsonb, text, jsonb, jsonb, uuid)',
      'c11a738f86164462ffce4c5e8477c42a24357fe15883c88542a9a7cfc3d0e54a'
    )
),
actual AS (
  SELECT
    e.sig,
    e.expected_prosrc_sha256,
    pg_catalog.to_regprocedure(e.sig) AS fn_oid,
    CASE
      WHEN pg_catalog.to_regprocedure(e.sig) IS NOT NULL THEN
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
      WHEN pg_catalog.to_regprocedure(e.sig) IS NOT NULL THEN
        pg_catalog.encode(
          pg_catalog.sha256(
            pg_catalog.convert_to(pg_catalog.pg_get_functiondef(p.oid), 'UTF8')
          ),
          'hex'
        )
      ELSE NULL
    END AS functiondef_sha256,
    CASE
      WHEN pg_catalog.to_regprocedure(e.sig) IS NOT NULL THEN
        pg_catalog.strpos(
          pg_catalog.pg_get_functiondef(p.oid),
          'ORDER BY lock_key, path_lower COLLATE "C", orig_path'
        ) > 0
      ELSE false
    END AS contains_invalid_order_by,
    CASE
      WHEN pg_catalog.to_regprocedure(e.sig) IS NOT NULL THEN
        pg_catalog.length(pg_catalog.pg_get_functiondef(p.oid))
      ELSE NULL
    END AS functiondef_length
  FROM expected e
  LEFT JOIN pg_catalog.pg_proc p ON p.oid = pg_catalog.to_regprocedure(e.sig)
)
SELECT
  'P1_baseline_function_digests' AS check_name,
  sig,
  expected_prosrc_sha256,
  actual_prosrc_sha256,
  functiondef_sha256,
  functiondef_length,
  contains_invalid_order_by,
  CASE
    WHEN fn_oid IS NOT NULL
     AND actual_prosrc_sha256 = expected_prosrc_sha256
     AND contains_invalid_order_by
    THEN 'PASS'
    ELSE 'BLOCKED'
  END AS status
FROM actual
ORDER BY sig;

-- P2. Overall preflight verdict (returns PASS only when BOTH functions match baseline)
WITH expected(sig, expected_prosrc_sha256) AS (
  VALUES
    (
      'public.admin_verify_storage_paths_for_deletion(uuid, jsonb, uuid, uuid)',
      '3670d90ce8696c1f4bc74200120b537728253b4d6e693501a42d28f7c12569a7'
    ),
    (
      'public.admin_record_website_storage_cleanup_result(uuid, uuid, text, integer, jsonb, text, jsonb, jsonb, uuid)',
      'c11a738f86164462ffce4c5e8477c42a24357fe15883c88542a9a7cfc3d0e54a'
    )
),
actual AS (
  SELECT
    e.sig,
    e.expected_prosrc_sha256,
    pg_catalog.to_regprocedure(e.sig) AS fn_oid,
    CASE
      WHEN pg_catalog.to_regprocedure(e.sig) IS NOT NULL THEN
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
    END AS actual_prosrc_sha256
  FROM expected e
  LEFT JOIN pg_catalog.pg_proc p ON p.oid = pg_catalog.to_regprocedure(e.sig)
)
SELECT
  'P2_overall_preflight_verdict' AS check_name,
  COUNT(*) FILTER (WHERE fn_oid IS NOT NULL AND actual_prosrc_sha256 = expected_prosrc_sha256) AS matched_count,
  COUNT(*) AS expected_count,
  CASE
    WHEN COUNT(*) = 2
     AND COUNT(*) FILTER (WHERE fn_oid IS NOT NULL AND actual_prosrc_sha256 = expected_prosrc_sha256) = 2
    THEN 'PASS'
    ELSE 'BLOCKED'
  END AS verdict
FROM actual;

-- P3. Verify Finding 2 prerequisite remains intact (owner_user_id nullable)
SELECT
  'P3_owner_user_id_nullable' AS check_name,
  c.is_nullable,
  CASE WHEN c.is_nullable = 'YES' THEN 'PASS' ELSE 'BLOCKED' END AS status
FROM information_schema.columns c
WHERE c.table_schema = 'public'
  AND c.table_name = 'website_deletion_storage_cleanups'
  AND c.column_name = 'owner_user_id';
