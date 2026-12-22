-- ==============================================================================
-- READ-ONLY POST-MIGRATION VERIFICATION: Finding 2 — owner_user_id IS NULL Fix
-- File: proposed_migrations/20261219_fix_ownerless_cleanup_job_persistence_post_verify.sql
--
-- Target: STAGING ONLY (umiheyukaddfaupsyooh). NEVER run on production.
-- Strictly READ-ONLY: SELECT / WITH statements only. Zero DDL/DML/RPC execution.
-- ==============================================================================

-- V1: Exact new SHA-256, SECURITY INVOKER, pinned search_path, owner alignment
WITH expected AS (
  SELECT * FROM (VALUES
    (
      'public.admin_permanently_delete_website(uuid, uuid, text, text)',
      '622dc12707f4adc0c4e78f0ba7e80730b92719dd5dcba31b406757fdbca1a0d6'
    ),
    (
      'public.admin_record_website_storage_cleanup_result(uuid, uuid, text, integer, jsonb, text, jsonb, jsonb, uuid)',
      '2823d7c8574176bf4ca40ce17617965694d87b620652342130cd74c423fc98d9'
    )
  ) AS t(sig, expected_sha256)
),
pr_owner AS (
  SELECT c.relowner AS owner_oid
  FROM pg_catalog.pg_class c
  WHERE c.oid = pg_catalog.to_regclass('public.payment_requests')
),
inspected AS (
  SELECT
    e.sig,
    e.expected_sha256,
    p.oid AS fn_oid,
    p.prosecdef,
    (p.proowner = po.owner_oid) AS owner_ok,
    EXISTS (
      SELECT 1
      FROM pg_catalog.unnest(COALESCE(p.proconfig, ARRAY[]::text[])) AS cfg
      WHERE cfg ~ E'^search_path=\\s*"?pg_catalog"?\\s*,\\s*"?public"?\\s*,\\s*"?pg_temp"?\\s*$'
    ) AS search_path_ok,
    pg_catalog.encode(
      pg_catalog.sha256(
        pg_catalog.convert_to(
          pg_catalog.btrim(
            pg_catalog.replace(pg_catalog.replace(COALESCE(p.prosrc, ''), E'\r\n', E'\n'), E'\r', E'\n'),
            E' \t\r\n'
          ),
          'UTF8'
        )
      ),
      'hex'
    ) AS actual_sha256,
    pg_catalog.lower(
      pg_catalog.regexp_replace(
        pg_catalog.btrim(
          pg_catalog.replace(pg_catalog.replace(COALESCE(p.prosrc, ''), E'\r\n', E'\n'), E'\r', E'\n'),
          E' \t\r\n'
        ),
        E'\\s+',
        ' ',
        'g'
      )
    ) AS body_lower
  FROM expected e
  CROSS JOIN pr_owner po
  LEFT JOIN pg_catalog.pg_proc p ON p.oid = pg_catalog.to_regprocedure(e.sig)
)
SELECT
  sig,
  (fn_oid IS NOT NULL) AS exists_ok,
  (prosecdef IS FALSE) AS security_invoker_ok,
  owner_ok,
  search_path_ok,
  (actual_sha256 = expected_sha256) AS sha256_ok,
  actual_sha256,
  expected_sha256,
  CASE
    WHEN fn_oid IS NOT NULL
     AND prosecdef IS FALSE
     AND owner_ok
     AND search_path_ok
     AND actual_sha256 = expected_sha256
    THEN 'PASS'
    ELSE 'FAIL'
  END AS check_outcome
FROM inspected
ORDER BY sig;

-- V2: Behavioral marker checks for ownerless persistence + preserved owner branch + manual_review_paths guard
WITH fn_bodies AS (
  SELECT
    p.proname,
    pg_catalog.lower(
      pg_catalog.regexp_replace(
        pg_catalog.btrim(
          pg_catalog.replace(pg_catalog.replace(COALESCE(p.prosrc, ''), E'\r\n', E'\n'), E'\r', E'\n'),
          E' \t\r\n'
        ),
        E'\\s+',
        ' ',
        'g'
      )
    ) AS body_lower
  FROM pg_catalog.pg_proc p
  WHERE p.oid IN (
    pg_catalog.to_regprocedure('public.admin_permanently_delete_website(uuid, uuid, text, text)'),
    pg_catalog.to_regprocedure('public.admin_record_website_storage_cleanup_result(uuid, uuid, text, integer, jsonb, text, jsonb, jsonb, uuid)')
  )
)
SELECT
  proname,
  CASE
    WHEN proname = 'admin_permanently_delete_website' THEN (
      pg_catalog.strpos(body_lower, 'if v_site.user_id is not null then v_scope_prefixes') > 0
      AND pg_catalog.strpos(body_lower, 'elsif v_manual_review_required or pg_catalog.jsonb_array_length(v_cleanup_object_paths) > 0 then') > 0
      AND pg_catalog.strpos(body_lower, '''storage_path:''') > 0
      AND pg_catalog.strpos(body_lower, '''/general/''') > 0
      AND pg_catalog.strpos(body_lower, '''referenced_aborted''') > 0
      AND pg_catalog.strpos(body_lower, 'ownership_mismatch') > 0
      AND pg_catalog.strpos(body_lower, 'ambiguous_null_store_products') > 0
    )
    WHEN proname = 'admin_record_website_storage_cleanup_result' THEN (
      pg_catalog.strpos(body_lower, 'v_existing.owner_user_id is null or coalesce(v_existing.attempt_count, 0) = 0') > 0
      AND pg_catalog.strpos(body_lower, 'v_added_deleted_count > 0 and v_existing.owner_user_id is not null') > 0
      AND pg_catalog.strpos(body_lower, 'when v_existing.owner_user_id is null and v_next_manual_required then ''manual_review_required''') > 0
    )
    ELSE false
  END AS markers_ok
FROM fn_bodies
ORDER BY proname;

-- V3: Strict ACL allowlist check (no PUBLIC/anon/authenticated/unexpected grantees/grant option/non-EXECUTE)
WITH target_fns AS (
  SELECT sig, pg_catalog.to_regprocedure(sig) AS fn_oid
  FROM (VALUES
    ('public.admin_permanently_delete_website(uuid, uuid, text, text)'),
    ('public.admin_record_website_storage_cleanup_result(uuid, uuid, text, integer, jsonb, text, jsonb, jsonb, uuid)')
  ) AS t(sig)
)
SELECT
  tf.sig,
  (p.proacl IS NOT NULL) AS proacl_not_null,
  NOT pg_catalog.has_function_privilege('anon'::name, tf.fn_oid, 'EXECUTE') AS anon_blocked,
  NOT pg_catalog.has_function_privilege('authenticated'::name, tf.fn_oid, 'EXECUTE') AS authenticated_blocked,
  pg_catalog.has_function_privilege('service_role'::name, tf.fn_oid, 'EXECUTE') AS service_role_exec,
  NOT EXISTS (
    SELECT 1 FROM pg_catalog.aclexplode(p.proacl) a
    WHERE a.grantee = 0::oid AND a.privilege_type = 'EXECUTE'
  ) AS public_blocked,
  NOT EXISTS (
    SELECT 1 FROM pg_catalog.aclexplode(p.proacl) a
    LEFT JOIN pg_catalog.pg_roles r ON r.oid = a.grantee
    WHERE (a.grantee <> p.proowner AND r.rolname IS DISTINCT FROM 'service_role')
       OR a.privilege_type <> 'EXECUTE'
       OR a.is_grantable IS TRUE
  ) AS strict_allowlist_ok
FROM target_fns tf
LEFT JOIN pg_catalog.pg_proc p ON p.oid = tf.fn_oid
ORDER BY tf.sig;

-- V4: Verify zero deletable reservations exist for ownerless cleanup jobs
SELECT
  wc.website_id,
  wc.subdomain,
  wc.owner_user_id,
  wc.cleanup_status,
  wc.manual_review_required,
  pg_catalog.jsonb_array_length(wc.cleanup_scope_prefixes) AS scope_prefix_count,
  pg_catalog.jsonb_array_length(wc.cleanup_object_paths) AS cleanup_path_count,
  pg_catalog.jsonb_array_length(wc.manual_review_paths) AS manual_review_path_count,
  COUNT(r.id) FILTER (WHERE r.status = 'reserved') AS active_reserved_rows
FROM public.website_deletion_storage_cleanups wc
LEFT JOIN public.storage_deletion_reservations r ON r.website_id = wc.website_id
WHERE wc.owner_user_id IS NULL
GROUP BY wc.website_id, wc.subdomain, wc.owner_user_id, wc.cleanup_status,
         wc.manual_review_required, wc.cleanup_scope_prefixes,
         wc.cleanup_object_paths, wc.manual_review_paths
ORDER BY wc.website_id;

-- V5: Verify public.website_deletion_storage_cleanups.owner_user_id is now UUID nullable
SELECT
  n.nspname AS schema_name,
  c.relname AS table_name,
  a.attname AS column_name,
  pg_catalog.format_type(a.atttypid, a.atttypmod) AS col_type,
  NOT a.attnotnull AS is_nullable,
  CASE
    WHEN pg_catalog.format_type(a.atttypid, a.atttypmod) = 'uuid'
     AND NOT a.attnotnull
    THEN 'PASS'
    ELSE 'FAIL'
  END AS check_outcome
FROM pg_catalog.pg_attribute a
JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relname = 'website_deletion_storage_cleanups'
  AND a.attname = 'owner_user_id'
  AND NOT a.attisdropped;
