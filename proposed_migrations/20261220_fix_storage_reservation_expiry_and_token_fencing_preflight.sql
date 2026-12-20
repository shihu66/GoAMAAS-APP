-- ==============================================================================
-- GoAMAAS Finding 1 Read-Only Preflight Script (STAGING ONLY)
-- File: proposed_migrations/20261220_fix_storage_reservation_expiry_and_token_fencing_preflight.sql
--
-- Strictly READ-ONLY: executes SELECT statements only; makes zero mutations.
-- Target environment: STAGING (umiheyukaddfaupsyooh) BEFORE running
-- 20261220_fix_storage_reservation_expiry_and_token_fencing.sql.
-- Production (rqmgnewipgqgmvzpbrfn) MUST REMAIN UNTOUCHED.
-- ==============================================================================

-- P1. Verify baseline normalized SHA-256 digests of all 6 functions to be replaced
WITH expected(sig, expected_sha256) AS (
  VALUES
    ('public.guard_reserved_storage_paths()', '7ea0a1e58b4bf51b73f63039d7034f0ede08be95421a7138075849c03dc8bfc9'),
    ('public.admin_verify_storage_paths_for_deletion(uuid, jsonb, uuid, uuid)', 'd02e283a5dd4c9cd7fe48d6b4a3f5d3272dc3aa12fd9bccfc073d5094a459eea'),
    ('public.admin_record_website_storage_cleanup_result(uuid, uuid, text, integer, jsonb, text, jsonb, jsonb, uuid)', '2823d7c8574176bf4ca40ce17617965694d87b620652342130cd74c423fc98d9'),
    ('public.admin_permanently_delete_website(uuid, uuid, text, text)', '622dc12707f4adc0c4e78f0ba7e80730b92719dd5dcba31b406757fdbca1a0d6'),
    ('public.admin_get_pending_website_storage_cleanups(uuid, integer)', '0a1a2f22743abd7ada312a7cb258a03aa4f586c8f7c8c048605cb7d8155861bb'),
    ('public.admin_get_website_storage_cleanup_job(uuid, uuid)', '73f92588692d9424bd85b57befe7db1cb6fc349e80ca69b6cbe0761e2b674f70')
),
actual AS (
  SELECT
    e.sig,
    e.expected_sha256,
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
    END AS actual_sha256
  FROM expected e
  LEFT JOIN pg_catalog.pg_proc p ON p.oid = pg_catalog.to_regprocedure(e.sig)
)
SELECT
  'P1_baseline_function_digests' AS check_name,
  sig,
  expected_sha256,
  actual_sha256,
  (fn_oid IS NOT NULL AND actual_sha256 = expected_sha256) AS passed
FROM actual
ORDER BY sig;

-- P2. Verify public.website_deletion_storage_cleanups.owner_user_id is nullable (Finding 2 prerequisite)
SELECT
  'P2_owner_user_id_nullable' AS check_name,
  c.is_nullable,
  (c.is_nullable = 'YES') AS passed
FROM information_schema.columns c
WHERE c.table_schema = 'public'
  AND c.table_name = 'website_deletion_storage_cleanups'
  AND c.column_name = 'owner_user_id';

-- P3. Verify 3-state status CHECK constraint on public.storage_deletion_reservations
SELECT
  'P3_reservation_status_check' AS check_name,
  con.conname,
  pg_catalog.pg_get_constraintdef(con.oid) AS definition,
  (
    pg_catalog.pg_get_constraintdef(con.oid) ILIKE '%reserved%'
    AND pg_catalog.pg_get_constraintdef(con.oid) ILIKE '%referenced_aborted%'
    AND pg_catalog.pg_get_constraintdef(con.oid) ILIKE '%deleted%'
  ) AS passed
FROM pg_catalog.pg_constraint con
JOIN pg_catalog.pg_class t ON t.oid = con.conrelid
JOIN pg_catalog.pg_namespace n ON n.oid = t.relnamespace
WHERE n.nspname = 'public'
  AND t.relname = 'storage_deletion_reservations'
  AND con.contype = 'c';

-- P4. Verify zero unexpected non-internal triggers on public.website_deletion_storage_cleanups
SELECT
  'P4_wdsc_user_trigger_count' AS check_name,
  COUNT(*) AS trigger_count,
  (COUNT(*) = 0) AS passed
FROM pg_catalog.pg_trigger tg
JOIN pg_catalog.pg_class t ON t.oid = tg.tgrelid
JOIN pg_catalog.pg_namespace n ON n.oid = t.relnamespace
WHERE n.nspname = 'public'
  AND t.relname = 'website_deletion_storage_cleanups'
  AND NOT tg.tgisinternal;

-- P5. Inventory existing reservation states (including expired 'reserved' rows)
SELECT
  'P5_reservation_inventory' AS check_name,
  r.status,
  COUNT(*) AS row_count,
  COUNT(*) FILTER (WHERE r.expires_at <= NOW()) AS expired_count,
  COUNT(*) FILTER (WHERE r.verification_token IS NOT NULL AND r.expires_at > NOW()) AS active_token_count,
  COUNT(*) FILTER (WHERE r.referenced_by_table IS NOT NULL OR r.aborted_reason IS NOT NULL) AS annotated_count
FROM public.storage_deletion_reservations r
GROUP BY r.status
ORDER BY r.status;
