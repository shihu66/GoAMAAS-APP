-- ==============================================================================
-- GoAMAAS Website Deletion Safety — STRICTLY READ-ONLY PRODUCTION PREFLIGHT
-- File: proposed_migrations/20261221_prod_website_deletion_safety_preflight.sql
--
-- TARGET PROJECT: PRODUCTION (rqmgnewipgqgmvzpbrfn) — READ-ONLY INSPECTION ONLY.
-- Do NOT mix with STAGING (umiheyukaddfaupsyooh).
-- Note: On Supabase, current_database() is 'postgres' on every project and cannot
-- distinguish production from staging. Verify project ref 'rqmgnewipgqgmvzpbrfn'
-- in the Supabase Dashboard URL/header BEFORE running.
--
-- Strictly READ-ONLY: executes SELECT / WITH statements only. Zero DDL/DML/RPC.
-- Never forces an upgrade. If PR6_overall_production_preflight_verdict returns
-- 'BLOCKED', STOP immediately and inspect the failing rows.
-- ==============================================================================

-- PR0. Operator environment banner
SELECT
  'PR0_environment_banner' AS check_name,
  pg_catalog.current_database()::text AS db_name,
  CURRENT_USER::text AS current_role,
  pg_catalog.current_setting('server_version') AS pg_version,
  NOW() AS inspected_at_utc,
  'Confirm Supabase Dashboard project ref is rqmgnewipgqgmvzpbrfn (PRODUCTION). current_database() cannot distinguish projects.' AS instruction;

-- PR1. Full catalog inspection & revision classification of all 7 website-deletion functions
WITH expected(sig, expect_secdef, expect_vol, target_final_sha256) AS (
  VALUES
    ('public.guard_reserved_storage_paths()', true, 'v', 'aa883bea1cd70f840e4281cf466918847e09a65791516368c07ded65e895ef28'),
    ('public.admin_verify_storage_paths_for_deletion(uuid, jsonb, uuid, uuid)', false, 'v', '2b73a39971ca2f4d4bf92a2b7dd6865e4241ce2a947c80582d977fcd2e99cb8e'),
    ('public.admin_record_website_storage_cleanup_result(uuid, uuid, text, integer, jsonb, text, jsonb, jsonb, uuid)', false, 'v', '39065888822750bf144b1fc2c88734530e1e9f2523199ef03855be75574e511e'),
    ('public.admin_permanently_delete_website(uuid, uuid, text, text)', false, 'v', 'd76c4bc0978a69b3158a74c6367c7c8d6260d5f25e7a7cbfcb6b2073f11983b3'),
    ('public.admin_delete_subscribed_website(uuid)', false, 'v', 'b1a63ee6461d15fcb4ee277afd3129ae3cf83eb48b10495d5c2f9ea06f9cbe99'),
    ('public.admin_get_pending_website_storage_cleanups(uuid, integer)', false, 's', '4a44fb88883c167ae853f258186719e7607e52fa2cabc00135673fc3eb46b6e0'),
    ('public.admin_get_website_storage_cleanup_job(uuid, uuid)', false, 's', '514e3f1406a7e9c8217a84a1c3b0203d9eea23199a9beaa9943750a91d6ecbdc')
),
pr_owner AS (
  SELECT c.relowner AS owner_oid
  FROM pg_catalog.pg_class c
  WHERE c.oid = pg_catalog.to_regclass('public.payment_requests')
),
inspected AS (
  SELECT
    e.sig,
    e.expect_secdef,
    e.expect_vol,
    e.target_final_sha256,
    p.oid AS fn_oid,
    p.prosecdef,
    p.provolatile::text AS provolatile,
    pg_catalog.pg_get_userbyid(p.proowner)::text AS owner_role,
    (p.proowner = po.owner_oid) AS owner_matches_payment_requests,
    p.proconfig,
    CASE
      WHEN p.oid IS NOT NULL THEN
        EXISTS (
          SELECT 1
          FROM pg_catalog.unnest(COALESCE(p.proconfig, ARRAY[]::text[])) AS cfg
          WHERE cfg ~ E'^search_path=\\s*"?pg_catalog"?\\s*,\\s*"?public"?\\s*,\\s*"?pg_temp"?\\s*$'
        )
      ELSE false
    END AS search_path_ok,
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
        pg_catalog.encode(
          pg_catalog.sha256(
            pg_catalog.convert_to(pg_catalog.pg_get_functiondef(p.oid), 'UTF8')
          ),
          'hex'
        )
      ELSE NULL
    END AS functiondef_sha256,
    CASE
      WHEN p.oid IS NOT NULL THEN pg_catalog.has_function_privilege('anon', p.oid, 'EXECUTE')
      ELSE false
    END AS anon_exec,
    CASE
      WHEN p.oid IS NOT NULL THEN pg_catalog.has_function_privilege('authenticated', p.oid, 'EXECUTE')
      ELSE false
    END AS authenticated_exec,
    CASE
      WHEN p.oid IS NOT NULL THEN pg_catalog.has_function_privilege('service_role', p.oid, 'EXECUTE')
      ELSE false
    END AS service_role_exec,
    CASE
      WHEN p.oid IS NOT NULL THEN (
        p.proacl IS NULL
        OR EXISTS (
          SELECT 1 FROM pg_catalog.aclexplode(p.proacl) a
          WHERE a.grantee = 0::oid AND a.privilege_type = 'EXECUTE'
        )
      )
      ELSE false
    END AS public_exec,
    CASE
      WHEN p.oid IS NOT NULL AND p.proacl IS NOT NULL THEN (
        NOT EXISTS (
          SELECT 1
          FROM pg_catalog.aclexplode(p.proacl) a
          LEFT JOIN pg_catalog.pg_roles r ON r.oid = a.grantee
          WHERE (a.grantee <> p.proowner AND r.rolname IS DISTINCT FROM 'service_role')
             OR a.privilege_type <> 'EXECUTE'
             OR a.is_grantable IS TRUE
        )
      )
      ELSE false
    END AS strict_acl_allowlist_ok,
    CASE
      WHEN p.oid IS NOT NULL THEN
        pg_catalog.strpos(
          pg_catalog.pg_get_functiondef(p.oid),
          'ORDER BY lock_key, path_lower COLLATE "C", orig_path'
        ) > 0
      ELSE false
    END AS has_buggy_42703_order_by
  FROM expected e
  LEFT JOIN pr_owner po ON true
  LEFT JOIN pg_catalog.pg_proc p ON p.oid = pg_catalog.to_regprocedure(e.sig)
)
SELECT
  'PR1_function_baseline_state' AS check_name,
  sig,
  CASE
    WHEN fn_oid IS NULL THEN 'MISSING'
    WHEN sig = 'public.guard_reserved_storage_paths()' THEN
      CASE actual_prosrc_sha256
        WHEN 'aa883bea1cd70f840e4281cf466918847e09a65791516368c07ded65e895ef28' THEN '20261220_FINDING1_TARGET'
        WHEN '7ea0a1e58b4bf51b73f63039d7034f0ede08be95421a7138075849c03dc8bfc9' THEN '20261123_BASELINE'
        ELSE 'UNEXPECTED_DRIFT'
      END
    WHEN sig = 'public.admin_verify_storage_paths_for_deletion(uuid, jsonb, uuid, uuid)' THEN
      CASE actual_prosrc_sha256
        WHEN '2b73a39971ca2f4d4bf92a2b7dd6865e4241ce2a947c80582d977fcd2e99cb8e' THEN '20261221_PATCHED_TARGET'
        WHEN '3670d90ce8696c1f4bc74200120b537728253b4d6e693501a42d28f7c12569a7' THEN '20261220_BUGGY_42703'
        WHEN 'd02e283a5dd4c9cd7fe48d6b4a3f5d3272dc3aa12fd9bccfc073d5094a459eea' THEN '20261123_BASELINE'
        ELSE 'UNEXPECTED_DRIFT'
      END
    WHEN sig = 'public.admin_record_website_storage_cleanup_result(uuid, uuid, text, integer, jsonb, text, jsonb, jsonb, uuid)' THEN
      CASE actual_prosrc_sha256
        WHEN '39065888822750bf144b1fc2c88734530e1e9f2523199ef03855be75574e511e' THEN '20261221_PATCHED_TARGET'
        WHEN 'c11a738f86164462ffce4c5e8477c42a24357fe15883c88542a9a7cfc3d0e54a' THEN '20261220_BUGGY_42703'
        WHEN '2823d7c8574176bf4ca40ce17617965694d87b620652342130cd74c423fc98d9' THEN '20261219_FINDING2'
        WHEN '5f13165e5f54d497584c7eb14b0fe596cf7c0ecca8680380efc773cd6feacb04' THEN '20261123_BASELINE'
        ELSE 'UNEXPECTED_DRIFT'
      END
    WHEN sig = 'public.admin_permanently_delete_website(uuid, uuid, text, text)' THEN
      CASE actual_prosrc_sha256
        WHEN 'd76c4bc0978a69b3158a74c6367c7c8d6260d5f25e7a7cbfcb6b2073f11983b3' THEN '20261220_FINDING1_TARGET'
        WHEN '622dc12707f4adc0c4e78f0ba7e80730b92719dd5dcba31b406757fdbca1a0d6' THEN '20261219_FINDING2'
        WHEN '2ca3ddf18137e2948aafdd52d999f003c45c8ad31af6422894db6bc4858b0220' THEN '20261218_RECONCILED'
        WHEN 'd130afb33c3b5133d6b7b7b97f04b2dc75c30849604017eb77d616d8e3516654' THEN 'PRE_20261218_CSV_BASELINE'
        WHEN '1121ee7f74b865fa1ab66cf65daf12567c00ca72911b0f2789de2e9c3e309f16' THEN 'OUTDATED_20261123'
        WHEN '6548c3d0986e5d6aaa19d3e5842da7e8b42d11f44e582d1f5840cfd84e89cb4d' THEN 'OUTDATED_20261130'
        ELSE 'UNEXPECTED_DRIFT'
      END
    WHEN sig = 'public.admin_delete_subscribed_website(uuid)' THEN
      CASE actual_prosrc_sha256
        WHEN 'b1a63ee6461d15fcb4ee277afd3129ae3cf83eb48b10495d5c2f9ea06f9cbe99' THEN 'EXACT_20261123_STUB_TARGET'
        WHEN 'ef65f0a82493237872ba2cc3343e4501a5f7810935b28ad2f427b846dab7f218' THEN 'LEGACY_20261026_ACTIVE'
        WHEN 'cdc0ac2459c6418a8d613c96244bb028f157f5514f6666ca39a7ee48df8e1e1b' THEN 'LEGACY_20261017_ACTIVE'
        ELSE 'UNEXPECTED_DRIFT'
      END
    WHEN sig = 'public.admin_get_pending_website_storage_cleanups(uuid, integer)' THEN
      CASE actual_prosrc_sha256
        WHEN '4a44fb88883c167ae853f258186719e7607e52fa2cabc00135673fc3eb46b6e0' THEN '20261220_FINDING1_TARGET'
        WHEN '0a1a2f22743abd7ada312a7cb258a03aa4f586c8f7c8c048605cb7d8155861bb' THEN '20261123_BASELINE'
        ELSE 'UNEXPECTED_DRIFT'
      END
    WHEN sig = 'public.admin_get_website_storage_cleanup_job(uuid, uuid)' THEN
      CASE actual_prosrc_sha256
        WHEN '514e3f1406a7e9c8217a84a1c3b0203d9eea23199a9beaa9943750a91d6ecbdc' THEN '20261220_FINDING1_TARGET'
        WHEN '73f92588692d9424bd85b57befe7db1cb6fc349e80ca69b6cbe0761e2b674f70' THEN '20261123_BASELINE'
        ELSE 'UNEXPECTED_DRIFT'
      END
    ELSE 'UNKNOWN'
  END AS detected_revision,
  actual_prosrc_sha256,
  target_final_sha256,
  functiondef_sha256,
  (prosecdef = expect_secdef) AS secdef_ok,
  (provolatile = expect_vol) AS volatility_ok,
  owner_role,
  owner_matches_payment_requests,
  search_path_ok,
  public_exec,
  anon_exec,
  authenticated_exec,
  service_role_exec,
  strict_acl_allowlist_ok,
  has_buggy_42703_order_by
FROM inspected
ORDER BY sig;

-- PR2. Detect unexpected overloads in public or any non-system schema
SELECT
  'PR2_overload_check' AS check_name,
  n.nspname AS schema_name,
  p.proname AS function_name,
  pg_catalog.oidvectortypes(p.proargtypes) AS arg_types,
  CASE
    WHEN n.nspname = 'public' AND (
      (p.proname = 'guard_reserved_storage_paths' AND pg_catalog.oidvectortypes(p.proargtypes) = '')
      OR (p.proname = 'admin_verify_storage_paths_for_deletion' AND pg_catalog.oidvectortypes(p.proargtypes) = 'uuid, jsonb, uuid, uuid')
      OR (p.proname = 'admin_record_website_storage_cleanup_result' AND pg_catalog.oidvectortypes(p.proargtypes) = 'uuid, uuid, text, integer, jsonb, text, jsonb, jsonb, uuid')
      OR (p.proname = 'admin_permanently_delete_website' AND pg_catalog.oidvectortypes(p.proargtypes) = 'uuid, uuid, text, text')
      OR (p.proname = 'admin_delete_subscribed_website' AND pg_catalog.oidvectortypes(p.proargtypes) = 'uuid')
      OR (p.proname = 'admin_get_pending_website_storage_cleanups' AND pg_catalog.oidvectortypes(p.proargtypes) = 'uuid, integer')
      OR (p.proname = 'admin_get_website_storage_cleanup_job' AND pg_catalog.oidvectortypes(p.proargtypes) = 'uuid, uuid')
    ) THEN 'OK_EXPECTED'
    ELSE 'BLOCKED_UNEXPECTED_OVERLOAD'
  END AS status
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
ORDER BY n.nspname, p.proname, arg_types;

-- PR3. Required tables, RLS, owner_user_id nullability, CHECK constraint, triggers, index, and FKs
SELECT
  'PR3_schema_prerequisites' AS check_name,
  (pg_catalog.to_regclass('public.payment_requests') IS NOT NULL) AS has_payment_requests,
  (pg_catalog.to_regclass('public.subscribed_websites') IS NOT NULL) AS has_subscribed_websites,
  (pg_catalog.to_regclass('public.products') IS NOT NULL) AS has_products,
  (pg_catalog.to_regclass('public.website_lifecycle_audit_logs') IS NOT NULL) AS has_audit_logs,
  (pg_catalog.to_regclass('public.website_deletion_storage_cleanups') IS NOT NULL) AS has_wdsc,
  (pg_catalog.to_regclass('public.storage_deletion_reservations') IS NOT NULL) AS has_sdr,
  (
    SELECT pg_catalog.format_type(a.atttypid, a.atttypmod)
    FROM pg_catalog.pg_attribute a
    WHERE a.attrelid = pg_catalog.to_regclass('public.website_deletion_storage_cleanups')
      AND a.attname = 'owner_user_id'
      AND NOT a.attisdropped
  ) AS wdsc_owner_user_id_type,
  (
    SELECT NOT a.attnotnull
    FROM pg_catalog.pg_attribute a
    WHERE a.attrelid = pg_catalog.to_regclass('public.website_deletion_storage_cleanups')
      AND a.attname = 'owner_user_id'
      AND NOT a.attisdropped
  ) AS wdsc_owner_user_id_nullable,
  (
    SELECT c.relrowsecurity
    FROM pg_catalog.pg_class c
    WHERE c.oid = pg_catalog.to_regclass('public.website_deletion_storage_cleanups')
  ) AS wdsc_rls_enabled,
  (
    SELECT c.relrowsecurity
    FROM pg_catalog.pg_class c
    WHERE c.oid = pg_catalog.to_regclass('public.storage_deletion_reservations')
  ) AS sdr_rls_enabled,
  EXISTS (
    SELECT 1
    FROM pg_catalog.pg_constraint con
    WHERE con.conrelid = pg_catalog.to_regclass('public.storage_deletion_reservations')
      AND con.contype = 'c'
      AND pg_catalog.pg_get_constraintdef(con.oid) ILIKE '%reserved%'
      AND pg_catalog.pg_get_constraintdef(con.oid) ILIKE '%referenced_aborted%'
      AND pg_catalog.pg_get_constraintdef(con.oid) ILIKE '%deleted%'
  ) AS sdr_three_state_check_ok,
  (
    SELECT COUNT(*)
    FROM pg_catalog.pg_trigger tg
    WHERE tg.tgrelid = pg_catalog.to_regclass('public.website_deletion_storage_cleanups')
      AND NOT tg.tgisinternal
  ) AS wdsc_user_trigger_count,
  EXISTS (
    SELECT 1
    FROM pg_catalog.pg_index i
    JOIN pg_catalog.pg_class c ON c.oid = i.indexrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relname = 'idx_storage_deletion_reservations_watched_lower'
      AND i.indisvalid
      AND i.indisready
  ) AS has_valid_watched_index,
  EXISTS (
    SELECT 1
    FROM pg_catalog.pg_constraint con
    WHERE con.conrelid = pg_catalog.to_regclass('public.website_deletion_storage_cleanups')
      AND con.contype = 'f'
      AND con.confrelid = pg_catalog.to_regclass('public.website_lifecycle_audit_logs')
  ) AS has_wdsc_audit_log_fk,
  (
    SELECT COUNT(*)
    FROM pg_catalog.pg_constraint con
    JOIN pg_catalog.pg_attribute a
      ON a.attrelid = con.conrelid AND a.attnum = ANY(con.conkey) AND NOT a.attisdropped
    WHERE con.conrelid = pg_catalog.to_regclass('public.products')
      AND con.confrelid = pg_catalog.to_regclass('public.subscribed_websites')
      AND con.contype = 'f'
      AND a.attname = 'website_id'
      AND pg_catalog.array_length(con.conkey, 1) = 1
      AND con.convalidated
  ) AS valid_products_website_fk_count;

-- PR4. Client table privileges (must have zero access to reservations and zero write access to wdsc)
SELECT
  'PR4_table_privileges' AS check_name,
  CASE
    WHEN pg_catalog.to_regclass('public.storage_deletion_reservations') IS NOT NULL
      THEN pg_catalog.has_table_privilege('anon', 'public.storage_deletion_reservations', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE')
    ELSE NULL
  END AS anon_sdr_any,
  CASE
    WHEN pg_catalog.to_regclass('public.storage_deletion_reservations') IS NOT NULL
      THEN pg_catalog.has_table_privilege('authenticated', 'public.storage_deletion_reservations', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE')
    ELSE NULL
  END AS auth_sdr_any,
  CASE
    WHEN pg_catalog.to_regclass('public.website_deletion_storage_cleanups') IS NOT NULL
      THEN pg_catalog.has_table_privilege('anon', 'public.website_deletion_storage_cleanups', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE')
    ELSE NULL
  END AS anon_wdsc_any,
  CASE
    WHEN pg_catalog.to_regclass('public.website_deletion_storage_cleanups') IS NOT NULL
      THEN pg_catalog.has_table_privilege('authenticated', 'public.website_deletion_storage_cleanups', 'INSERT, UPDATE, DELETE, TRUNCATE')
    ELSE NULL
  END AS auth_wdsc_write;

-- PR5. Deterministic overall production preflight routing verdict
WITH hashes AS (
  SELECT
    (SELECT pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.btrim(pg_catalog.regexp_replace(pg_catalog.replace(p.prosrc, E'\r\n', E'\n'), E'\r', E'\n', 'g'), E' \t\n'), 'UTF8')), 'hex')
       FROM pg_catalog.pg_proc p WHERE p.oid = pg_catalog.to_regprocedure('public.guard_reserved_storage_paths()')) AS guard_sha,
    (SELECT pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.btrim(pg_catalog.regexp_replace(pg_catalog.replace(p.prosrc, E'\r\n', E'\n'), E'\r', E'\n', 'g'), E' \t\n'), 'UTF8')), 'hex')
       FROM pg_catalog.pg_proc p WHERE p.oid = pg_catalog.to_regprocedure('public.admin_verify_storage_paths_for_deletion(uuid, jsonb, uuid, uuid)')) AS verify_sha,
    (SELECT pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.btrim(pg_catalog.regexp_replace(pg_catalog.replace(p.prosrc, E'\r\n', E'\n'), E'\r', E'\n', 'g'), E' \t\n'), 'UTF8')), 'hex')
       FROM pg_catalog.pg_proc p WHERE p.oid = pg_catalog.to_regprocedure('public.admin_record_website_storage_cleanup_result(uuid, uuid, text, integer, jsonb, text, jsonb, jsonb, uuid)')) AS record_sha,
    (SELECT pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.btrim(pg_catalog.regexp_replace(pg_catalog.replace(p.prosrc, E'\r\n', E'\n'), E'\r', E'\n', 'g'), E' \t\n'), 'UTF8')), 'hex')
       FROM pg_catalog.pg_proc p WHERE p.oid = pg_catalog.to_regprocedure('public.admin_permanently_delete_website(uuid, uuid, text, text)')) AS delete_sha,
    (SELECT pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.btrim(pg_catalog.regexp_replace(pg_catalog.replace(p.prosrc, E'\r\n', E'\n'), E'\r', E'\n', 'g'), E' \t\n'), 'UTF8')), 'hex')
       FROM pg_catalog.pg_proc p WHERE p.oid = pg_catalog.to_regprocedure('public.admin_delete_subscribed_website(uuid)')) AS legacy_sha,
    (SELECT pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.btrim(pg_catalog.regexp_replace(pg_catalog.replace(p.prosrc, E'\r\n', E'\n'), E'\r', E'\n', 'g'), E' \t\n'), 'UTF8')), 'hex')
       FROM pg_catalog.pg_proc p WHERE p.oid = pg_catalog.to_regprocedure('public.admin_get_pending_website_storage_cleanups(uuid, integer)')) AS pending_sha,
    (SELECT pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.btrim(pg_catalog.regexp_replace(pg_catalog.replace(p.prosrc, E'\r\n', E'\n'), E'\r', E'\n', 'g'), E' \t\n'), 'UTF8')), 'hex')
       FROM pg_catalog.pg_proc p WHERE p.oid = pg_catalog.to_regprocedure('public.admin_get_website_storage_cleanup_job(uuid, uuid)')) AS job_sha
),
invariants AS (
  SELECT
    (pg_catalog.to_regclass('public.payment_requests') IS NOT NULL
      AND pg_catalog.to_regclass('public.website_deletion_storage_cleanups') IS NOT NULL
      AND pg_catalog.to_regclass('public.storage_deletion_reservations') IS NOT NULL
      AND pg_catalog.to_regclass('public.website_lifecycle_audit_logs') IS NOT NULL) AS core_tables_ok,
    COALESCE((
      SELECT NOT a.attnotnull
      FROM pg_catalog.pg_attribute a
      WHERE a.attrelid = pg_catalog.to_regclass('public.website_deletion_storage_cleanups')
        AND a.attname = 'owner_user_id'
        AND NOT a.attisdropped
    ), false) AS owner_nullable,
    EXISTS (
      SELECT 1
      FROM pg_catalog.pg_constraint con
      WHERE con.conrelid = pg_catalog.to_regclass('public.storage_deletion_reservations')
        AND con.contype = 'c'
        AND pg_catalog.pg_get_constraintdef(con.oid) ILIKE '%reserved%'
        AND pg_catalog.pg_get_constraintdef(con.oid) ILIKE '%referenced_aborted%'
        AND pg_catalog.pg_get_constraintdef(con.oid) ILIKE '%deleted%'
    ) AS sdr_check_ok,
    (
      SELECT COUNT(*) = 0
      FROM pg_catalog.pg_trigger tg
      WHERE tg.tgrelid = pg_catalog.to_regclass('public.website_deletion_storage_cleanups')
        AND NOT tg.tgisinternal
    ) AS zero_wdsc_triggers,
    (
      SELECT COUNT(*) = 0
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
        )
    ) AS no_extra_overloads,
    EXISTS (
      SELECT 1
      FROM pg_catalog.pg_index i
      JOIN pg_catalog.pg_class c ON c.oid = i.indexrelid
      JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public'
        AND c.relname = 'idx_storage_deletion_reservations_watched_lower'
        AND i.indisvalid
        AND i.indisready
    ) AS watched_index_ok
)
SELECT
  'PR5_overall_production_preflight_verdict' AS check_name,
  CASE
    WHEN NOT (i.core_tables_ok AND i.sdr_check_ok AND i.zero_wdsc_triggers AND i.no_extra_overloads)
      THEN 'BLOCKED'
    WHEN h.guard_sha = 'aa883bea1cd70f840e4281cf466918847e09a65791516368c07ded65e895ef28'
     AND h.verify_sha = '2b73a39971ca2f4d4bf92a2b7dd6865e4241ce2a947c80582d977fcd2e99cb8e'
     AND h.record_sha = '39065888822750bf144b1fc2c88734530e1e9f2523199ef03855be75574e511e'
     AND h.delete_sha = 'd76c4bc0978a69b3158a74c6367c7c8d6260d5f25e7a7cbfcb6b2073f11983b3'
     AND h.pending_sha = '4a44fb88883c167ae853f258186719e7607e52fa2cabc00135673fc3eb46b6e0'
     AND h.job_sha = '514e3f1406a7e9c8217a84a1c3b0203d9eea23199a9beaa9943750a91d6ecbdc'
     AND h.legacy_sha = 'b1a63ee6461d15fcb4ee277afd3129ae3cf83eb48b10495d5c2f9ea06f9cbe99'
     AND i.owner_nullable
     AND i.watched_index_ok
      THEN 'ALREADY_FULLY_PATCHED_20261221'
    WHEN h.guard_sha = 'aa883bea1cd70f840e4281cf466918847e09a65791516368c07ded65e895ef28'
     AND h.verify_sha = '3670d90ce8696c1f4bc74200120b537728253b4d6e693501a42d28f7c12569a7'
     AND h.record_sha = 'c11a738f86164462ffce4c5e8477c42a24357fe15883c88542a9a7cfc3d0e54a'
     AND h.delete_sha = 'd76c4bc0978a69b3158a74c6367c7c8d6260d5f25e7a7cbfcb6b2073f11983b3'
     AND h.pending_sha = '4a44fb88883c167ae853f258186719e7607e52fa2cabc00135673fc3eb46b6e0'
     AND h.job_sha = '514e3f1406a7e9c8217a84a1c3b0203d9eea23199a9beaa9943750a91d6ecbdc'
     AND i.owner_nullable
      THEN 'READY_FOR_20261221_ONLY'
    WHEN h.guard_sha = '7ea0a1e58b4bf51b73f63039d7034f0ede08be95421a7138075849c03dc8bfc9'
     AND h.verify_sha = 'd02e283a5dd4c9cd7fe48d6b4a3f5d3272dc3aa12fd9bccfc073d5094a459eea'
     AND h.record_sha = '2823d7c8574176bf4ca40ce17617965694d87b620652342130cd74c423fc98d9'
     AND h.delete_sha = '622dc12707f4adc0c4e78f0ba7e80730b92719dd5dcba31b406757fdbca1a0d6'
     AND h.pending_sha = '0a1a2f22743abd7ada312a7cb258a03aa4f586c8f7c8c048605cb7d8155861bb'
     AND h.job_sha = '73f92588692d9424bd85b57befe7db1cb6fc349e80ca69b6cbe0761e2b674f70'
     AND i.owner_nullable
      THEN 'READY_FOR_20261220_THEN_20261221'
    WHEN h.guard_sha = '7ea0a1e58b4bf51b73f63039d7034f0ede08be95421a7138075849c03dc8bfc9'
     AND h.verify_sha = 'd02e283a5dd4c9cd7fe48d6b4a3f5d3272dc3aa12fd9bccfc073d5094a459eea'
     AND h.record_sha = '5f13165e5f54d497584c7eb14b0fe596cf7c0ecca8680380efc773cd6feacb04'
     AND h.delete_sha = '2ca3ddf18137e2948aafdd52d999f003c45c8ad31af6422894db6bc4858b0220'
     AND h.pending_sha = '0a1a2f22743abd7ada312a7cb258a03aa4f586c8f7c8c048605cb7d8155861bb'
     AND h.job_sha = '73f92588692d9424bd85b57befe7db1cb6fc349e80ca69b6cbe0761e2b674f70'
      THEN 'READY_FOR_20261219_THEN_20261220_THEN_20261221'
    WHEN h.guard_sha = '7ea0a1e58b4bf51b73f63039d7034f0ede08be95421a7138075849c03dc8bfc9'
     AND h.verify_sha = 'd02e283a5dd4c9cd7fe48d6b4a3f5d3272dc3aa12fd9bccfc073d5094a459eea'
     AND h.record_sha = '5f13165e5f54d497584c7eb14b0fe596cf7c0ecca8680380efc773cd6feacb04'
     AND h.delete_sha = 'd130afb33c3b5133d6b7b7b97f04b2dc75c30849604017eb77d616d8e3516654'
     AND h.pending_sha = '0a1a2f22743abd7ada312a7cb258a03aa4f586c8f7c8c048605cb7d8155861bb'
     AND h.job_sha = '73f92588692d9424bd85b57befe7db1cb6fc349e80ca69b6cbe0761e2b674f70'
      THEN 'READY_FOR_20261218_THEN_20261219_THEN_20261220_THEN_20261221'
    ELSE 'BLOCKED'
  END AS verdict,
  CASE
    WHEN h.legacy_sha = 'b1a63ee6461d15fcb4ee277afd3129ae3cf83eb48b10495d5c2f9ea06f9cbe99'
      THEN 'LEGACY_STUB_OK'
    ELSE 'LEGACY_STUB_PENDING'
  END AS legacy_delete_rpc_status,
  i.core_tables_ok,
  i.owner_nullable,
  i.sdr_check_ok,
  i.zero_wdsc_triggers,
  i.no_extra_overloads,
  i.watched_index_ok
FROM hashes h
CROSS JOIN invariants i;

-- PR6. Production data inventory (read-only) — ownerless sites & reservation health
SELECT
  'PR6_data_inventory_reservations' AS check_name,
  COUNT(*) AS total_rows,
  COUNT(*) FILTER (WHERE status = 'reserved' AND expires_at > NOW()) AS active_reserved,
  COUNT(*) FILTER (WHERE status = 'reserved' AND expires_at <= NOW()) AS expired_reserved,
  COUNT(*) FILTER (WHERE status = 'referenced_aborted') AS pre_delete_aborted,
  COUNT(*) FILTER (WHERE status = 'deleted' AND (referenced_by_table IS NOT NULL OR aborted_reason LIKE 'Post-delete reference written to %')) AS post_delete_dangling,
  COUNT(*) FILTER (WHERE status = 'deleted' AND referenced_by_table IS NULL AND aborted_reason IS NULL) AS clean_deleted
FROM public.storage_deletion_reservations;
