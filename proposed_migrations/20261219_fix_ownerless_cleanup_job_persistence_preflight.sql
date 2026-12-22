-- ==============================================================================
-- READ-ONLY STAGING PREFLIGHT: Finding 2 — owner_user_id IS NULL Cleanup Fix
-- File: proposed_migrations/20261219_fix_ownerless_cleanup_job_persistence_preflight.sql
--
-- Target: STAGING ONLY (umiheyukaddfaupsyooh). NEVER run on production.
-- Strictly READ-ONLY: SELECT / WITH statements only. Zero DDL/DML/RPC execution.
-- ==============================================================================

-- Q1: Baseline function existence, SECURITY INVOKER, pinned search_path, owner match, SHA-256
WITH target_sigs AS (
  SELECT * FROM (VALUES
    (
      'public.admin_permanently_delete_website(uuid, uuid, text, text)',
      '2ca3ddf18137e2948aafdd52d999f003c45c8ad31af6422894db6bc4858b0220'
    ),
    (
      'public.admin_record_website_storage_cleanup_result(uuid, uuid, text, integer, jsonb, text, jsonb, jsonb, uuid)',
      '5f13165e5f54d497584c7eb14b0fe596cf7c0ecca8680380efc773cd6feacb04'
    )
  ) AS t(sig, expected_baseline_sha256)
),
pr_owner AS (
  SELECT c.relowner AS owner_oid
  FROM pg_catalog.pg_class c
  WHERE c.oid = pg_catalog.to_regclass('public.payment_requests')
)
SELECT
  ts.sig,
  (pg_catalog.to_regprocedure(ts.sig) IS NOT NULL) AS fn_exists,
  p.prosecdef AS is_security_definer,
  (p.proowner = po.owner_oid) AS owner_matches_payment_requests,
  p.proconfig,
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
  ts.expected_baseline_sha256,
  (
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
    ) = ts.expected_baseline_sha256
  ) AS matches_expected_baseline,
  p.proacl::text AS proacl_raw
FROM target_sigs ts
CROSS JOIN pr_owner po
LEFT JOIN pg_catalog.pg_proc p ON p.oid = pg_catalog.to_regprocedure(ts.sig)
ORDER BY ts.sig;

-- Q2: Strict ACL allowlist check on both baseline functions (PUBLIC/anon/authenticated/unexpected/grant option)
WITH target_fns AS (
  SELECT sig, pg_catalog.to_regprocedure(sig) AS fn_oid
  FROM (VALUES
    ('public.admin_permanently_delete_website(uuid, uuid, text, text)'),
    ('public.admin_record_website_storage_cleanup_result(uuid, uuid, text, integer, jsonb, text, jsonb, jsonb, uuid)')
  ) AS t(sig)
)
SELECT
  tf.sig,
  CASE WHEN a.grantee = 0::oid THEN 'PUBLIC' ELSE COALESCE(r.rolname::text, 'oid:' || a.grantee::bigint::text) END AS grantee,
  a.privilege_type,
  pg_catalog.pg_get_userbyid(a.grantor)::text AS grantor,
  a.is_grantable,
  CASE
    WHEN a.grantee = 0::oid THEN 'FAIL_PUBLIC'
    WHEN r.rolname IN ('anon', 'authenticated') THEN 'FAIL_CLIENT_ROLE'
    WHEN a.is_grantable THEN 'FAIL_GRANT_OPTION'
    WHEN a.privilege_type <> 'EXECUTE' THEN 'FAIL_NON_EXECUTE'
    WHEN a.grantee = p.proowner OR r.rolname = 'service_role' THEN 'PASS_ALLOWED'
    ELSE 'FAIL_UNEXPECTED_GRANTEE'
  END AS acl_status
FROM target_fns tf
LEFT JOIN pg_catalog.pg_proc p ON p.oid = tf.fn_oid
LEFT JOIN LATERAL pg_catalog.aclexplode(p.proacl) AS a ON true
LEFT JOIN pg_catalog.pg_roles r ON r.oid = a.grantee
ORDER BY tf.sig, grantee, a.privilege_type;

-- Q3: Schema readiness — wdsc.owner_user_id nullability, CHECK constraints, and RLS policies
SELECT
  a.attname,
  NOT a.attnotnull AS is_nullable,
  pg_catalog.format_type(a.atttypid, a.atttypmod) AS col_type
FROM pg_catalog.pg_attribute a
JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relname IN ('website_deletion_storage_cleanups', 'storage_deletion_reservations')
  AND a.attname = 'owner_user_id'
  AND NOT a.attisdropped
ORDER BY c.relname;

SELECT
  c.conname,
  pg_catalog.pg_get_constraintdef(c.oid) AS constraint_def
FROM pg_catalog.pg_constraint c
JOIN pg_catalog.pg_class t ON t.oid = c.conrelid
JOIN pg_catalog.pg_namespace n ON n.oid = t.relnamespace
WHERE n.nspname = 'public'
  AND t.relname = 'website_deletion_storage_cleanups'
  AND c.contype IN ('c', 'f', 'u', 'p')
ORDER BY c.contype, c.conname;

SELECT
  schemaname,
  tablename,
  policyname,
  roles,
  cmd,
  qual,
  with_check
FROM pg_catalog.pg_policies
WHERE schemaname = 'public'
  AND tablename IN ('website_deletion_storage_cleanups', 'storage_deletion_reservations')
ORDER BY tablename, policyname;

-- Q4: Existing staging data inventory for ownerless websites and historical unrecorded deletes
SELECT
  COUNT(*) AS ownerless_website_count,
  COUNT(*) FILTER (WHERE store_id IS NULL) AS ownerless_null_store_count,
  COUNT(*) FILTER (WHERE store_id IS NOT NULL) AS ownerless_with_store_count
FROM public.subscribed_websites
WHERE user_id IS NULL;

SELECT
  l.website_id,
  l.admin_id,
  l.created_at,
  wc.id AS cleanup_job_id,
  wc.owner_user_id,
  wc.cleanup_status
FROM public.website_lifecycle_audit_logs l
LEFT JOIN public.website_deletion_storage_cleanups wc ON wc.website_id = l.website_id
WHERE l.action = 'delete'
  AND wc.id IS NULL
ORDER BY l.created_at DESC
LIMIT 50;

SELECT
  status,
  (expires_at > NOW()) AS is_unexpired,
  COUNT(*) AS reservation_count
FROM public.storage_deletion_reservations
GROUP BY 1, 2
ORDER BY 1, 2;
