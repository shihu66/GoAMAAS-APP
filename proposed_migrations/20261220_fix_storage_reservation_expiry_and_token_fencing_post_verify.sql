-- ==============================================================================
-- GoAMAAS Finding 1 Read-Only Post-Verification Script (STAGING ONLY)
-- File: proposed_migrations/20261220_fix_storage_reservation_expiry_and_token_fencing_post_verify.sql
--
-- Strictly READ-ONLY: executes SELECT statements only; makes zero mutations.
-- Run manually on STAGING (umiheyukaddfaupsyooh) AFTER applying
-- 20261220_fix_storage_reservation_expiry_and_token_fencing.sql.
-- Production (rqmgnewipgqgmvzpbrfn) MUST REMAIN UNTOUCHED.
-- ==============================================================================

-- V1. Verify all 6 replaced functions match exact new normalized SHA-256 digests,
--     SECURITY DEFINER/INVOKER mode, volatility, search_path, owner, and service_role-only ACLs.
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
  'V1_function_digests_and_security' AS check_name,
  e.sig,
  e.expected_sha256,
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
  ) AS actual_sha256,
  (p.prosecdef = e.expect_secdef) AS secdef_ok,
  (p.provolatile::TEXT = e.expect_vol) AS volatility_ok,
  (p.proowner = pr_owner.owner_oid) AS owner_ok,
  EXISTS (
    SELECT 1
    FROM pg_catalog.unnest(COALESCE(p.proconfig, ARRAY[]::TEXT[])) AS cfg
    WHERE cfg ~ '^search_path=\s*"?pg_catalog"?\s*,\s*"?public"?\s*,\s*"?pg_temp"?\s*$'
  ) AS search_path_ok,
  (
    NOT pg_catalog.has_function_privilege('anon', p.oid, 'EXECUTE')
    AND NOT pg_catalog.has_function_privilege('authenticated', p.oid, 'EXECUTE')
    AND pg_catalog.has_function_privilege('service_role', p.oid, 'EXECUTE')
  ) AS acl_ok,
  (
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
    ) = e.expected_sha256
    AND p.prosecdef = e.expect_secdef
    AND p.provolatile::TEXT = e.expect_vol
    AND p.proowner = pr_owner.owner_oid
    AND NOT pg_catalog.has_function_privilege('anon', p.oid, 'EXECUTE')
    AND NOT pg_catalog.has_function_privilege('authenticated', p.oid, 'EXECUTE')
    AND pg_catalog.has_function_privilege('service_role', p.oid, 'EXECUTE')
  ) AS passed
FROM expected e
CROSS JOIN pr_owner
LEFT JOIN pg_catalog.pg_proc p ON p.oid = pg_catalog.to_regprocedure(e.sig)
ORDER BY e.sig;

-- V2. Verify partial index idx_storage_deletion_reservations_watched_lower exists and is valid
SELECT
  'V2_watched_partial_index' AS check_name,
  c.relname,
  i.indisvalid,
  i.indisready,
  pg_catalog.pg_get_indexdef(i.indexrelid) AS index_def,
  (i.indisvalid AND i.indisready AND pg_catalog.pg_get_indexdef(i.indexrelid) ILIKE '%reserved%' AND pg_catalog.pg_get_indexdef(i.indexrelid) ILIKE '%deleted%') AS passed
FROM pg_catalog.pg_index i
JOIN pg_catalog.pg_class c ON c.oid = i.indexrelid
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relname = 'idx_storage_deletion_reservations_watched_lower';

-- V3. Verify Finding 2 ownerless column invariant remains intact
SELECT
  'V3_owner_user_id_still_nullable' AS check_name,
  c.is_nullable,
  (c.is_nullable = 'YES') AS passed
FROM information_schema.columns c
WHERE c.table_schema = 'public'
  AND c.table_name = 'website_deletion_storage_cleanups'
  AND c.column_name = 'owner_user_id';

-- V4. Verify zero non-internal triggers on public.website_deletion_storage_cleanups
SELECT
  'V4_wdsc_zero_user_triggers' AS check_name,
  COUNT(*) AS trigger_count,
  (COUNT(*) = 0) AS passed
FROM pg_catalog.pg_trigger tg
JOIN pg_catalog.pg_class t ON t.oid = tg.tgrelid
JOIN pg_catalog.pg_namespace n ON n.oid = t.relnamespace
WHERE n.nspname = 'public'
  AND t.relname = 'website_deletion_storage_cleanups'
  AND NOT tg.tgisinternal;

-- V5. Verify table ACLs on cleanup/reservation tables (zero client privileges on reservations)
SELECT
  'V5_table_privileges' AS check_name,
  pg_catalog.has_table_privilege('anon', 'public.storage_deletion_reservations', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE') AS anon_sdr,
  pg_catalog.has_table_privilege('authenticated', 'public.storage_deletion_reservations', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE') AS auth_sdr,
  pg_catalog.has_table_privilege('anon', 'public.website_deletion_storage_cleanups', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE') AS anon_wdsc,
  pg_catalog.has_table_privilege('authenticated', 'public.website_deletion_storage_cleanups', 'INSERT, UPDATE, DELETE, TRUNCATE') AS auth_wdsc_write,
  (
    NOT pg_catalog.has_table_privilege('anon', 'public.storage_deletion_reservations', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE')
    AND NOT pg_catalog.has_table_privilege('authenticated', 'public.storage_deletion_reservations', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE')
    AND NOT pg_catalog.has_table_privilege('anon', 'public.website_deletion_storage_cleanups', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE')
    AND NOT pg_catalog.has_table_privilege('authenticated', 'public.website_deletion_storage_cleanups', 'INSERT, UPDATE, DELETE, TRUNCATE')
  ) AS passed;
