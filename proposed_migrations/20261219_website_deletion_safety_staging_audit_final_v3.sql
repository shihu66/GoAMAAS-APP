-- START: GoAMAAS Website Deletion Safety Staging Audit Header (Final 20261219 v3 - Finding 2)
-- STRICTLY READ-ONLY STAGING AUDIT (E03 FOLLOW-UP - HARDENED FOR FINDING 2 OWNERLESS PERSISTENCE)
-- File: proposed_migrations/20261219_website_deletion_safety_staging_audit_final_v3.sql
-- Revision: v3 targets Finding 2 (owner_user_id IS NULL cleanup-job persistence):
--   - public.admin_permanently_delete_website expected SHA-256:
--       622dc12707f4adc0c4e78f0ba7e80730b92719dd5dcba31b406757fdbca1a0d6
--   - public.admin_record_website_storage_cleanup_result(9-arg) expected SHA-256:
--       2823d7c8574176bf4ca40ce17617965694d87b620652342130cd74c423fc98d9
--   - Adds explicit checks A16/M22 (ownerless ELSIF persists manual_review_required with zero
--     storage_deletion_reservations) and A17/M23 (record RPC preservation guards + strict ACL).
--   - Keeps all v2 checks, 42P10-safe DISTINCT subqueries, strict ACL/RLS/search_path/owner,
--     advisory-lock, /general/, 3-state reservation CHECK, bypass-scan, FK, and data checks.
-- Supersedes (without modifying):
--   - proposed_migrations/20261219_website_deletion_safety_staging_audit_final_v2.sql
--   - proposed_migrations/20261219_website_deletion_safety_staging_audit_final.sql
--   - proposed_migrations/20261218_website_deletion_safety_staging_audit_reconciled.sql
--   - proposed_migrations/20261217_website_deletion_safety_staging_audit.sql
-- Target Supabase Project: umiheyukaddfaupsyooh (STAGING ONLY)
--   Note: On Supabase, current_database() is 'postgres' on every project and cannot
--   distinguish staging from production. Confirm 'umiheyukaddfaupsyooh' in the Dashboard URL/header.
--
-- Purpose:
--   Hardened follow-up diagnostic for finding E03 (MANUAL_REVIEW_REQUIRED) from
--   proposed_migrations/20261217_multi_category_products_staging_preflight_audit.sql:
--     public.products.website_id REFERENCES public.subscribed_websites(id) ON DELETE SET NULL
--   Audits the reconciled public.admin_permanently_delete_website(uuid, uuid, text, text)
--   from proposed_migrations/20261218_reconcile_admin_permanently_delete_website.sql, verifying
--   explicit behavioral invariants (NOT SHA-256 hash alone), strict owner and ACL allowlists,
--   live validated 3-state reservation CHECK constraints, legacy-RPC hardening, bypass scans,
--   FK/trigger configuration, and data-integrity checks.
--
-- Reference Migrations & Normalized prosrc SHA-256 Fingerprints:
--   - proposed_migrations/20261219_fix_ownerless_cleanup_job_persistence.sql (EXPECTED):
--       admin_permanently_delete_website:
--         622dc12707f4adc0c4e78f0ba7e80730b92719dd5dcba31b406757fdbca1a0d6
--       admin_record_website_storage_cleanup_result (9-arg):
--         2823d7c8574176bf4ca40ce17617965694d87b620652342130cd74c423fc98d9
--   - proposed_migrations/20261218_reconcile_admin_permanently_delete_website.sql (superseded by Finding 2):
--       2ca3ddf18137e2948aafdd52d999f003c45c8ad31af6422894db6bc4858b0220
--   - proposed_migrations/20261123_admin_permanent_website_deletion.sql record RPC (superseded by Finding 2):
--       5f13165e5f54d497584c7eb14b0fe596cf7c0ecca8680380efc773cd6feacb04
--   - Pre-reconciliation staging CSV baseline (outdated once reconciled):
--       d130afb33c3b5133d6b7b7b97f04b2dc75c30849604017eb77d616d8e3516654
--   - proposed_migrations/20261123_admin_permanent_website_deletion.sql (outdated safe RPC;
--     canonical legacy stub b1a63ee6461d15fcb4ee277afd3129ae3cf83eb48b10495d5c2f9ea06f9cbe99):
--       1121ee7f74b865fa1ab66cf65daf12567c00ca72911b0f2789de2e9c3e309f16
--   - Supplied 20261130_fix_general_storage_cleanup.sql (outdated 6-state variant):
--       6548c3d0986e5d6aaa19d3e5842da7e8b42d11f44e582d1f5840cfd84e89cb4d
--   - proposed_migrations/20261218_staging_disable_legacy_admin_delete_website_rpc.sql
--       (hardens legacy public.admin_delete_subscribed_website(uuid) to fail-closed stub)
--   - supabase/migrations/20261026_stores_gateway_pricing_and_admin_hardening.sql
--       (original legacy admin_delete_subscribed_website definition)
--   - supabase/migrations/20261029_website_builder_storage_and_autopublish.sql
--       (products.website_id ON DELETE SET NULL FK and validate_product_website_scope)
--
-- Note on SECURITY DEFINER vs SECURITY INVOKER:
--   proposed_migrations/20261123_admin_permanent_website_deletion.sql defines
--   public.admin_permanently_delete_website(uuid, uuid, text, text) as
--   SECURITY INVOKER (prosecdef = false) restricted to service_role with
--   SET search_path = pg_catalog, public, pg_temp (NOT SECURITY DEFINER).
--   Query 2 and check A03 report prosecdef explicitly and flag any deviation.
--
-- Note on NULL website_id Classification:
--   Products with website_id IS NULL are NOT automatically classified as orphans.
--   They may be legitimate store-level/shared products, newly created unassigned
--   products, or historical orphans from earlier website deletions.
--
-- Privacy, Read-Only Guarantees & Scope Limitations:
--   - Pure SELECT / WITH ... SELECT statements only (9 statements total).
--   - Zero mutating statements: no INSERT, UPDATE, DELETE, TRUNCATE, MERGE, DDL,
--     DCL, TCL, DO blocks, SET/set_config, NOTIFY, COPY, CALL, VACUUM, ANALYZE,
--     LOCK, EXECUTE, or RPC invocations.
--   - Returns aggregate counts, boolean flags, catalog metadata, and safe UUID
--     identifiers only. Does NOT output product names, SKUs, descriptions,
--     category strings, subdomains, business names, customer data, emails,
--     raw website config JSON, or raw function source bodies.
--   - Catalog scan in Query 4 covers interpreted function/procedure source bodies
--     stored in pg_catalog.pg_proc (compiled C/internal functions, pg_rewrite
--     rules, direct table DELETE grants, RLS policies, column-level ACLs, and
--     external application code are outside SQL catalog body scan visibility).
--   - Comment stripping uses a single-pass all-greedy regex for flat /* ... */
--     and -- comments (PostgreSQL ARE safe); it is not string-literal-aware and
--     does not parse nested /* /* */ */ block comments.
--   - Do NOT run against Production (rqmgnewipgqgmvzpbrfn).
--
-- Usage:
--   - Queries 1-8 return raw catalog, FK, marker, and safe aggregate inventories.
--   - Query 9 (FINAL statement) returns all 32 checks (A01-A17, B01-F02), summary row Z01,
--     and final verdict row Z99 (PASS, FAIL, or MANUAL_REVIEW_REQUIRED).
--     Hash match alone NEVER approves: A09 and Z99 require all core and reconciled behavioral
--     checks plus strict owner/ACL, legacy-RPC, live CHECK constraint, bypass-scan, FK, and
--     data-integrity checks to pass. Any FAIL or MANUAL_REVIEW_REQUIRED blocks approval.
-- END: GoAMAAS Website Deletion Safety Staging Audit Header

-- QUERY 1: Session context, PostgreSQL version, and core Supabase roles
SELECT
  pg_catalog.current_database()::text AS database_name,
  current_user::text AS current_user_role,
  session_user::text AS session_user_role,
  pg_catalog.current_setting('server_version') AS server_version,
  pg_catalog.now() AS audited_at_utc,
  COALESCE(
    (SELECT r.rolsuper FROM pg_catalog.pg_roles r WHERE r.rolname = current_user),
    false
  ) AS is_superuser,
  COALESCE(
    (
      SELECT pg_catalog.string_agg(
        r.rolname || '(super=' || r.rolsuper || ',bypassrls=' || r.rolbypassrls || ',login=' || r.rolcanlogin || ')',
        ', ' ORDER BY r.rolname
      )
      FROM pg_catalog.pg_roles r
      WHERE r.rolname IN ('postgres', 'anon', 'authenticated', 'service_role')
    ),
    'none'
  ) AS supabase_roles;

-- QUERY 2: Target website-deletion RPC catalog inventory (all overloads across non-system schemas)
WITH target_fns AS (
  SELECT
    p.oid,
    n.nspname::text AS schema_name,
    p.proname::text AS function_name,
    CASE p.prokind
      WHEN 'f' THEN 'function'
      WHEN 'p' THEN 'procedure'
      ELSE p.prokind::text
    END AS routine_kind,
    l.lanname::text AS language_name,
    COALESCE(
      (
        SELECT pg_catalog.string_agg(pg_catalog.format_type(u.arg_type, NULL), ', ' ORDER BY u.ord)
        FROM pg_catalog.unnest(p.proargtypes) WITH ORDINALITY AS u(arg_type, ord)
      ),
      ''
    ) AS arg_types,
    pg_catalog.pg_get_function_identity_arguments(p.oid)::text AS identity_arguments,
    pg_catalog.format_type(p.prorettype, NULL)::text AS return_type,
    p.proretset AS returns_set,
    p.prosecdef AS is_security_definer,
    CASE WHEN p.prosecdef THEN 'SECURITY DEFINER' ELSE 'SECURITY INVOKER' END AS security_mode,
    pg_catalog.pg_get_userbyid(p.proowner)::text AS owner_role,
    (COALESCE(pg_catalog.pg_get_userbyid(p.proowner)::text, '') IN ('postgres', 'supabase_admin')) AS owner_is_trusted,
    COALESCE(
      (
        SELECT pg_catalog.string_agg(cfg, '; ' ORDER BY cfg COLLATE "C")
        FROM pg_catalog.unnest(COALESCE(p.proconfig, ARRAY[]::text[])) AS cfg
      ),
      'none'
    ) AS proconfig_settings,
    EXISTS (
      SELECT 1
      FROM pg_catalog.unnest(COALESCE(p.proconfig, ARRAY[]::text[])) AS cfg
      WHERE cfg ~ '^search_path=\s*"?pg_catalog"?\s*,\s*"?public"?\s*,\s*"?pg_temp"?\s*$'
    ) AS search_path_matches_20261123,
    (
      p.proacl IS NULL
      OR EXISTS (
        SELECT 1
        FROM pg_catalog.aclexplode(p.proacl) AS a
        WHERE a.grantee = 0::oid
          AND a.privilege_type = 'EXECUTE'
      )
    ) AS exec_public,
    CASE
      WHEN EXISTS (SELECT 1 FROM pg_catalog.pg_roles r WHERE r.rolname = 'anon')
      THEN pg_catalog.has_function_privilege('anon'::name, p.oid, 'EXECUTE')
      ELSE false
    END AS exec_anon,
    CASE
      WHEN EXISTS (SELECT 1 FROM pg_catalog.pg_roles r WHERE r.rolname = 'authenticated')
      THEN pg_catalog.has_function_privilege('authenticated'::name, p.oid, 'EXECUTE')
      ELSE false
    END AS exec_authenticated,
    CASE
      WHEN EXISTS (SELECT 1 FROM pg_catalog.pg_roles r WHERE r.rolname = 'service_role')
      THEN pg_catalog.has_function_privilege('service_role'::name, p.oid, 'EXECUTE')
      ELSE false
    END AS exec_service_role,
    CASE
      WHEN p.proacl IS NULL THEN false
      ELSE EXISTS (
        SELECT 1
        FROM pg_catalog.aclexplode(p.proacl) a
        JOIN pg_catalog.pg_roles r ON r.oid = a.grantee
        WHERE r.rolname = 'service_role'
          AND a.privilege_type = 'EXECUTE'
      )
    END AS svc_acl_exec,
    (p.proacl IS NULL) AS uses_default_acl,
    CASE
      WHEN p.proacl IS NULL THEN -1
      ELSE (
        SELECT COUNT(*)::integer
        FROM pg_catalog.aclexplode(p.proacl) a
        LEFT JOIN pg_catalog.pg_roles r ON r.oid = a.grantee
        WHERE a.grantee <> p.proowner
          AND r.rolname IS DISTINCT FROM 'service_role'
      )
    END AS unexpected_acl_grantee_cnt,
    CASE
      WHEN p.proacl IS NULL THEN 'NULL_PROACL'
      ELSE COALESCE(
        (
          SELECT pg_catalog.string_agg(
            CASE WHEN a.grantee = 0::oid THEN 'PUBLIC' ELSE COALESCE(r.rolname::text, 'oid:' || a.grantee::text) END
              || ':' || a.privilege_type
              || CASE WHEN a.is_grantable THEN '[GRANTABLE]' ELSE '' END,
            ', ' ORDER BY
              CASE WHEN a.grantee = 0::oid THEN 'PUBLIC' ELSE COALESCE(r.rolname::text, 'oid:' || a.grantee::text) END COLLATE "C",
              a.privilege_type COLLATE "C"
          )
          FROM pg_catalog.aclexplode(p.proacl) a
          LEFT JOIN pg_catalog.pg_roles r ON r.oid = a.grantee
          WHERE a.grantee <> p.proowner
            AND r.rolname IS DISTINCT FROM 'service_role'
        ),
        'none'
      )
    END AS unexpected_acl_list,
    CASE
      WHEN p.proacl IS NULL THEN -1
      ELSE (
        SELECT COUNT(*)::integer
        FROM pg_catalog.aclexplode(p.proacl) a
        WHERE a.privilege_type <> 'EXECUTE'
      )
    END AS non_exec_acl_cnt,
    CASE
      WHEN p.proacl IS NULL THEN false
      ELSE EXISTS (SELECT 1 FROM pg_catalog.aclexplode(p.proacl) a WHERE a.is_grantable IS TRUE)
    END AS has_grant_option,
    CASE
      WHEN p.proacl IS NULL THEN true
      ELSE EXISTS (
        SELECT 1
        FROM pg_catalog.aclexplode(p.proacl) a
        WHERE a.grantor <> p.proowner
          AND COALESCE(pg_catalog.pg_get_userbyid(a.grantor)::text, '') NOT IN ('postgres', 'supabase_admin')
      )
    END AS has_unexpected_grantor,
    pg_catalog.char_length(
      pg_catalog.btrim(
        pg_catalog.replace(pg_catalog.replace(COALESCE(p.prosrc, ''), E'\r\n', E'\n'), E'\r', E'\n'),
        E' \t\r\n'
      )
    ) AS normalized_body_chars,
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
    ) AS normalized_body_sha256
  FROM pg_catalog.pg_proc p
  JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
  JOIN pg_catalog.pg_language l ON l.oid = p.prolang
  WHERE n.nspname NOT IN ('pg_catalog', 'information_schema', 'pg_toast')
    AND n.nspname NOT LIKE 'pg_temp_%'
    AND n.nspname NOT LIKE 'pg_toast_temp_%'
    AND p.proname IN ('admin_permanently_delete_website', 'admin_record_website_storage_cleanup_result', 'admin_delete_subscribed_website')
)
SELECT
  schema_name,
  function_name,
  routine_kind,
  arg_types,
  identity_arguments,
  return_type,
  returns_set,
  language_name,
  is_security_definer,
  security_mode,
  owner_role,
  owner_is_trusted,
  proconfig_settings,
  search_path_matches_20261123,
  uses_default_acl,
  exec_public,
  exec_anon,
  exec_authenticated,
  exec_service_role,
  svc_acl_exec,
  unexpected_acl_grantee_cnt,
  unexpected_acl_list,
  non_exec_acl_cnt,
  has_grant_option,
  has_unexpected_grantor,
  normalized_body_chars,
  normalized_body_sha256,
  CASE
    WHEN schema_name <> 'public' THEN 'OTHER_SCHEMA_OVERLOAD'
    WHEN function_name = 'admin_permanently_delete_website' AND arg_types = 'uuid, uuid, text, text' THEN
      CASE normalized_body_sha256
        WHEN '622dc12707f4adc0c4e78f0ba7e80730b92719dd5dcba31b406757fdbca1a0d6' THEN 'EXACT_FINDING2_20261219'
        WHEN '2ca3ddf18137e2948aafdd52d999f003c45c8ad31af6422894db6bc4858b0220' THEN 'SUPERSEDED_RECONCILED_20261218'
        WHEN 'd130afb33c3b5133d6b7b7b97f04b2dc75c30849604017eb77d616d8e3516654' THEN 'OLD_STAGING_CSV_BASELINE'
        WHEN '1121ee7f74b865fa1ab66cf65daf12567c00ca72911b0f2789de2e9c3e309f16' THEN 'OUTDATED_20261123'
        WHEN '6548c3d0986e5d6aaa19d3e5842da7e8b42d11f44e582d1f5840cfd84e89cb4d' THEN 'OUTDATED_20261130'
        ELSE 'OTHER_UNEXPECTED'
      END
    WHEN function_name = 'admin_record_website_storage_cleanup_result' AND arg_types = 'uuid, uuid, text, integer, jsonb, text, jsonb, jsonb, uuid' THEN
      CASE normalized_body_sha256
        WHEN '2823d7c8574176bf4ca40ce17617965694d87b620652342130cd74c423fc98d9' THEN 'EXACT_FINDING2_20261219'
        WHEN '5f13165e5f54d497584c7eb14b0fe596cf7c0ecca8680380efc773cd6feacb04' THEN 'SUPERSEDED_20261123'
        ELSE 'OTHER_UNEXPECTED'
      END
    WHEN function_name = 'admin_delete_subscribed_website' AND arg_types = 'uuid' THEN
      CASE normalized_body_sha256
        WHEN 'b1a63ee6461d15fcb4ee277afd3129ae3cf83eb48b10495d5c2f9ea06f9cbe99' THEN 'EXACT_20261123_LEGACY_STUB'
        ELSE 'OTHER_UNEXPECTED'
      END
    ELSE 'UNEXPECTED_OVERLOAD'
  END AS digest_classification,
  CASE
    WHEN schema_name = 'public' AND function_name = 'admin_permanently_delete_website' AND arg_types = 'uuid, uuid, text, text'
      THEN (normalized_body_sha256 = '622dc12707f4adc0c4e78f0ba7e80730b92719dd5dcba31b406757fdbca1a0d6')
    WHEN schema_name = 'public' AND function_name = 'admin_record_website_storage_cleanup_result' AND arg_types = 'uuid, uuid, text, integer, jsonb, text, jsonb, jsonb, uuid'
      THEN (normalized_body_sha256 = '2823d7c8574176bf4ca40ce17617965694d87b620652342130cd74c423fc98d9')
    WHEN schema_name = 'public' AND function_name = 'admin_delete_subscribed_website' AND arg_types = 'uuid'
      THEN (normalized_body_sha256 = 'b1a63ee6461d15fcb4ee277afd3129ae3cf83eb48b10495d5c2f9ea06f9cbe99')
    ELSE false
  END AS matches_finding2_exact_sha256,
  CASE
    WHEN schema_name = 'public' AND function_name = 'admin_permanently_delete_website' AND arg_types = 'uuid, uuid, text, text'
      THEN (normalized_body_sha256 = '1121ee7f74b865fa1ab66cf65daf12567c00ca72911b0f2789de2e9c3e309f16')
    WHEN schema_name = 'public' AND function_name = 'admin_delete_subscribed_website' AND arg_types = 'uuid'
      THEN (normalized_body_sha256 = 'b1a63ee6461d15fcb4ee277afd3129ae3cf83eb48b10495d5c2f9ea06f9cbe99')
    ELSE false
  END AS matches_20261123_exact_sha256
FROM target_fns
ORDER BY schema_name, function_name, arg_types;

-- QUERY 3: Behavioral markers (20261123 + reconciled 20261218 + Finding 2) and companion object status (no raw source output)
WITH role_flags AS (
  SELECT
    EXISTS (SELECT 1 FROM pg_catalog.pg_roles r WHERE r.rolname = 'anon') AS has_anon,
    EXISTS (SELECT 1 FROM pg_catalog.pg_roles r WHERE r.rolname = 'authenticated') AS has_auth,
    EXISTS (SELECT 1 FROM pg_catalog.pg_roles r WHERE r.rolname = 'service_role') AS has_svc
),
perm_src AS (
  SELECT
    true AS perm_exists,
    pg_catalog.regexp_replace(COALESCE(p.prosrc, ''), E'(?:/\\*[^*]*\\*+(?:[^/*][^*]*\\*+)*/|--[^\\r\\n]*)', ' ', 'g') AS body_clean,
    pg_catalog.lower(pg_catalog.regexp_replace(pg_catalog.regexp_replace(COALESCE(p.prosrc, ''), E'(?:/\\*[^*]*\\*+(?:[^/*][^*]*\\*+)*/|--[^\\r\\n]*)', ' ', 'g'), E'\\s+', ' ', 'g')) AS body_lower
  FROM pg_catalog.pg_proc p
  WHERE p.oid = pg_catalog.to_regprocedure('public.admin_permanently_delete_website(uuid, uuid, text, text)')
),
perm_row AS (
  SELECT
    COALESCE((SELECT perm_exists FROM perm_src LIMIT 1), false) AS perm_exists,
    COALESCE((SELECT body_clean FROM perm_src LIMIT 1), '') AS body_clean,
    COALESCE((SELECT body_lower FROM perm_src LIMIT 1), '') AS body_lower
),
rec_src AS (
  SELECT
    true AS rec_exists,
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
    ) AS rec_sha256,
    pg_catalog.lower(pg_catalog.regexp_replace(pg_catalog.regexp_replace(COALESCE(p.prosrc, ''), E'(?:/\\*[^*]*\\*+(?:[^/*][^*]*\\*+)*/|--[^\\r\\n]*)', ' ', 'g'), E'\\s+', ' ', 'g')) AS rec_lower
  FROM pg_catalog.pg_proc p
  WHERE p.oid = pg_catalog.to_regprocedure('public.admin_record_website_storage_cleanup_result(uuid, uuid, text, integer, jsonb, text, jsonb, jsonb, uuid)')
),
rec_row AS (
  SELECT
    COALESCE((SELECT rec_exists FROM rec_src LIMIT 1), false) AS rec_exists,
    COALESCE((SELECT rec_sha256 FROM rec_src LIMIT 1), 'missing') AS rec_sha256,
    COALESCE((SELECT rec_lower FROM rec_src LIMIT 1), '') AS rec_lower
),
sdr_status_chk_base AS (
  SELECT
    con.oid AS conoid,
    con.conname::text AS conname,
    con.convalidated AS is_validated,
    pg_catalog.pg_get_constraintdef(con.oid)::text AS condef
  FROM pg_catalog.pg_constraint con
  JOIN pg_catalog.pg_class c ON c.oid = con.conrelid
  JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
  WHERE con.contype = 'c'::"char"
    AND n.nspname = 'public'
    AND c.relname = 'storage_deletion_reservations'
    AND con.conkey = (
      SELECT ARRAY[a.attnum]
      FROM pg_catalog.pg_attribute a
      WHERE a.attrelid = c.oid
        AND a.attname = 'status'
        AND NOT a.attisdropped
        AND a.attnum > 0
    )
),
sdr_status_chk_raw AS (
  SELECT
    b.conname,
    b.is_validated,
    b.condef,
    lits.status_literals
  FROM sdr_status_chk_base b
  LEFT JOIN (
    SELECT
      d.conoid,
      pg_catalog.array_agg(d.val ORDER BY d.val COLLATE "C") AS status_literals
    FROM (
      SELECT DISTINCT
        b2.conoid,
        rm[1] AS val
      FROM sdr_status_chk_base b2
      CROSS JOIN LATERAL pg_catalog.regexp_matches(b2.condef, '''([^'']+)''', 'g') AS rm
    ) AS d
    GROUP BY d.conoid
  ) AS lits ON lits.conoid = b.conoid
),
sdr_status_chk AS (
  SELECT
    COUNT(*)::integer AS sdr_chk_total_cnt,
    COUNT(*) FILTER (WHERE is_validated IS NOT TRUE)::integer AS sdr_chk_unvalidated_cnt,
    COUNT(*) FILTER (
      WHERE is_validated IS TRUE
        AND NOT (condef ~* '\mnot\M|<>|!=|\m(?:and|like|ilike|similar)\M')
        AND (
          condef ~* '^check\s*\(\s*\(?\s*"?status"?\s*=\s*any\s*\(\s*array\s*\[[^\]]+\]\s*\)\s*\)?\s*\)$'
          OR condef ~* '^check\s*\(\s*\(?\s*"?status"?\s+in\s*\([^)]+\)\s*\)?\s*\)$'
          OR condef ~* '^check\s*\(\s*\(?\s*\(?\s*"?status"?\s*=\s*''[^'']+''(?:::text)?\s*\)?(?:\s+or\s+\(?\s*"?status"?\s*=\s*''[^'']+''(?:::text)?\s*\)?)+\s*\)?\s*\)$'
        )
        AND status_literals = ARRAY['deleted', 'referenced_aborted', 'reserved']::text[]
    )::integer AS sdr_chk_exact_3state_cnt,
    COUNT(*) FILTER (
      WHERE is_validated IS TRUE
        AND NOT (
          NOT (condef ~* '\mnot\M|<>|!=|\m(?:and|like|ilike|similar)\M')
        AND (
          condef ~* '^check\s*\(\s*\(?\s*"?status"?\s*=\s*any\s*\(\s*array\s*\[[^\]]+\]\s*\)\s*\)?\s*\)$'
          OR condef ~* '^check\s*\(\s*\(?\s*"?status"?\s+in\s*\([^)]+\)\s*\)?\s*\)$'
          OR condef ~* '^check\s*\(\s*\(?\s*\(?\s*"?status"?\s*=\s*''[^'']+''(?:::text)?\s*\)?(?:\s+or\s+\(?\s*"?status"?\s*=\s*''[^'']+''(?:::text)?\s*\)?)+\s*\)?\s*\)$'
        )
        AND status_literals = ARRAY['deleted', 'referenced_aborted', 'reserved']::text[]
        )
    )::integer AS sdr_chk_other_valid_cnt,
    COALESCE(
      pg_catalog.string_agg(
        conname || '(valid=' || is_validated::text || ',vals=' || COALESCE(pg_catalog.array_to_string(status_literals, '/'), 'none') || ')',
        ', ' ORDER BY conname COLLATE "C"
      ),
      'none'
    ) AS sdr_chk_summary
  FROM sdr_status_chk_raw
),
guard_src AS (
  SELECT
    CASE
      WHEN pg_catalog.to_regprocedure('public.guard_reserved_storage_paths()') IS NULL THEN 'missing'
      WHEN EXISTS (
        SELECT 1
        FROM pg_catalog.pg_proc p
        WHERE p.oid = pg_catalog.to_regprocedure('public.guard_reserved_storage_paths()')
          AND pg_catalog.lower(pg_catalog.regexp_replace(pg_catalog.regexp_replace(COALESCE(p.prosrc, ''), E'(?:/\\*[^*]*\\*+(?:[^/*][^*]*\\*+)*/|--[^\\r\\n]*)', ' ', 'g'), E'\\s+', ' ', 'g')) ~ 'pg_advisory_xact_lock\s*\(\s*(?:pg_catalog\.)?hashtextextended\s*\(\s*''storage_path:'''
      ) THEN 'present:uses_storage_path_prefix(informational_only)'
      ELSE 'present:no_storage_path_prefix_detected(informational_only)'
    END AS guard_fn_key_info
),
perm_leaves AS (
  SELECT
    pr.perm_exists,
    pr.body_clean,
    pr.body_lower,
    sc.sdr_chk_total_cnt,
    sc.sdr_chk_unvalidated_cnt,
    sc.sdr_chk_exact_3state_cnt,
    sc.sdr_chk_other_valid_cnt,
    sc.sdr_chk_summary,
    gs.guard_fn_key_info,
    -- A07 / M10-M11: exact count and first-occurrence ordering before deleting subscribed_websites
    (SELECT COUNT(*)::integer FROM pg_catalog.regexp_matches(pr.body_lower, '\mdelete\s+from\s+(?:only\s+)?(?:(?:"public"|public)\.)?(?:"subscribed_websites"|subscribed_websites\M)', 'g') AS rm) AS del_sw_cnt,
    (SELECT COUNT(*)::integer FROM pg_catalog.regexp_matches(pr.body_lower, '\mtruncate\s+(?:table\s+)?(?:only\s+)?(?:(?:"public"|public)\.)?(?:"subscribed_websites"|subscribed_websites\M)', 'g') AS rm) AS trunc_sw_cnt,
    pg_catalog.strpos(pr.body_lower, 'update public.products set website_id = null where id = any(v_preserved_shared_product_ids)') AS pos_upd_shared,
    pg_catalog.strpos(pr.body_lower, 'delete from public.products where id = any(v_exclusive_product_ids)') AS pos_del_excl,
    pg_catalog.strpos(pr.body_lower, 'delete from public.subscribed_websites where id = p_website_id') AS pos_del_sw,

    -- A11 / M17: deterministic candidate path ordering, non-empty filter, and single assignment
    (pr.body_lower ~ '\mselect\s+coalesce\s*\(\s*(?:pg_catalog\.)?array_agg\s*\(\s*p_cand\s+order\s+by\s+(?:pg_catalog\.)?lower\s*\(\s*p_cand\s*\)(?:\s+asc)?\s*,\s*p_cand(?:\s+asc)?\s*\)\s*,\s*array\s*\[\s*\]\s*::\s*text\s*\[\s*\]\s*\)\s+into\s+(?:strict\s+)?v_all_candidate_paths\s+from\s*\(\s*select\s+distinct\s+p_cand\s+from\s+(?:pg_catalog\.)?unnest\s*\(\s*(?:pg_catalog\.)?array_cat\s*\(\s*coalesce\s*\(\s*v_candidate_prod_paths\s*,\s*array\s*\[\s*\]\s*::\s*text\s*\[\s*\]\s*\)\s*,\s*coalesce\s*\(\s*v_candidate_site_paths\s*,\s*array\s*\[\s*\]\s*::\s*text\s*\[\s*\]\s*\)\s*\)\s*\)\s+as\s+p_cand\s+where\s+nullif\s*\(\s*(?:pg_catalog\.)?btrim\s*\(\s*coalesce\s*\(\s*p_cand\s*,\s*''''\s*\)\s*\)\s*,\s*''''\s*\)\s+is\s+not\s+null\s*\)\s*(?:as\s+)?uniq_cands\s*;') AS has_cand_sort_exact,
    (pr.body_lower ~ '\mv_all_candidate_paths\s+(?:pg_catalog\.)?text\s*\[\s*\]\s*(?::=|=(?!=|>)|\mdefault\M)\s*array\s*\[\s*\]\s*::\s*text\s*\[\s*\]\s*;') AS has_cand_decl_empty,
    (SELECT COUNT(*)::integer FROM pg_catalog.regexp_matches(pr.body_lower, '\mv_all_candidate_paths\s+(?:pg_catalog\.)?(?:constant\s+)?text\s*\[\s*\]', 'g') AS rm) AS cand_decl_cnt,
    (SELECT COUNT(*)::integer FROM pg_catalog.regexp_matches(pr.body_lower, '(?:(?:;|(?:\m(?:begin|then|else|loop)\M))\s*v_all_candidate_paths\s*(?::=|=(?!=|>))|\mv_all_candidate_paths\s*:=|\minto\s+(?:strict\s+)?(?:[a-z_][a-z0-9_$.]*\s*,\s*)*v_all_candidate_paths\M|\m(?:for|foreach)\s+v_all_candidate_paths\s+in\M)', 'g') AS rm) AS cand_assign_cnt,
    (pr.body_lower ~ '\morder\s+by\s+(?:pg_catalog\.)?lower\s*\(\s*p_cand\s*\)') AS has_any_cand_lower_sort,

    -- A12 / M18: single ordered regex + strpos + exact occurrence counts (= 1)
    (SELECT COUNT(*)::integer FROM pg_catalog.regexp_matches(pr.body_lower, '''website_cleanup:''', 'g') AS rm) AS site_lock_occ_cnt,
    (SELECT COUNT(*)::integer FROM pg_catalog.regexp_matches(pr.body_lower, '''storage_path:''', 'g') AS rm) AS storage_lock_occ_cnt,
    (SELECT COUNT(*)::integer FROM pg_catalog.regexp_matches(pr.body_lower, '\mfind_surviving_website_asset_references\M', 'g') AS rm) AS find_refs_occ_cnt,
    pg_catalog.strpos(pr.body_lower, '''website_cleanup:''') AS pos_site_lock,
    pg_catalog.strpos(pr.body_lower, '''storage_path:''') AS pos_storage_lock,
    pg_catalog.strpos(pr.body_lower, 'public.find_surviving_website_asset_references') AS pos_find_refs,
    (pr.body_lower ~ '\mperform\s+(?:pg_catalog\.)?pg_advisory_xact_lock\s*\(\s*(?:pg_catalog\.)?hashtextextended\s*\(\s*''website_cleanup:''\s*\|\|\s*p_website_id\s*::\s*text\s*,\s*0\s*\)\s*\)\s*;.*\mfor\s+v_rel_lower\s+in\s+select\s+distinct\s+(?:pg_catalog\.)?lower\s*\(\s*p\s*\)\s+as\s+pl\s+from\s+(?:pg_catalog\.)?unnest\s*\(\s*v_all_candidate_paths\s*\)\s+as\s+p\s+order\s+by\s+pl(?:\s+asc)?\s+loop\s+perform\s+(?:pg_catalog\.)?pg_advisory_xact_lock\s*\(\s*(?:pg_catalog\.)?hashtextextended\s*\(\s*''storage_path:''\s*\|\|\s*v_rel_lower\s*,\s*0\s*\)\s*\)\s*;\s*end\s+loop\s*;.*\mpublic\.find_surviving_website_asset_references\s*\(\s*v_all_candidate_paths\s*,\s*p_website_id\s*,\s*v_all_deleted_product_ids\s*,\s*v_exclusive_store_id\s*\)') AS has_lock_order_single,
    (pr.body_lower ~ '\morder\s+by\M[^;]*\mloop\s+perform\M[^;]*pg_advisory_xact_lock[^;]*''storage_path:''') AS has_ordered_lock_loop_raw,

    -- A13 / M19: owner-scoped /general/ eligibility after surviving-reference exclusion (path/segment counts only)
    pg_catalog.strpos(pr.body_lower, 'if v_rel_lower = any(coalesce(v_referenced_paths_lower') AS pos_ref_branch,
    pg_catalog.strpos(pr.body_lower, '''/general/''') AS pos_general,
    (SELECT COUNT(*)::integer FROM pg_catalog.regexp_matches(pr.body_lower, '/general/', 'g') AS rm) AS general_path_cnt,
    (SELECT COUNT(*)::integer FROM pg_catalog.regexp_matches(pr.body_lower, '(?:/general(?:/|''|%|\s*\|\|)|''general/''|''general''\s*\|\|\s*''/'')', 'g') AS rm) AS general_seg_cnt,
    (pr.body_lower ~ '\mif\s+v_rel_lower\s*=\s*any\s*\(\s*coalesce\s*\(\s*v_referenced_paths_lower\s*,\s*array\s*\[\s*\]\s*::\s*text\s*\[\s*\]\s*\)\s*\)\s+then\s+v_preserved_reference_paths\s*:=\s*v_preserved_reference_paths\s*\|\|\s*(?:pg_catalog\.)?jsonb_build_array\s*\(\s*v_rel_storage_path\s*\)\s*;\s*elsif\s*\([^;]*\mv_site\.user_id\s+is\s+not\s+null\s+and\s+v_rel_lower\s+like\s*\(\s*(?:pg_catalog\.)?lower\s*\(\s*v_site\.user_id\s*::\s*text\s*\|\|\s*''/general/''\s*\)\s*\|\|\s*''%''\s*\)[^;]*\)\s+then\s+v_cleanup_object_paths\s*:=') AS has_general_elig_exact,
    (pr.body_lower ~ '\mv_site\.user_id\s+is\s+not\s+null\s+and\M[^;]*''/general/''') AS has_general_owner_guard_raw,

    -- A14 / M20: /general/ exclusion from recursive scope prefixes, exact guard, assignment forms, INSERT binding
    (pr.body_lower ~ '\mv_scope_prefixes\s+(?:pg_catalog\.)?jsonb\s*(?::=|=(?!=|>)|\mdefault\M)\s*''\[\]''::jsonb\s*;') AS has_scope_decl_empty,
    (SELECT COUNT(*)::integer FROM pg_catalog.regexp_matches(pr.body_lower, '\mv_scope_prefixes\s+(?:pg_catalog\.)?(?:constant\s+)?jsonb\M', 'g') AS rm) AS scope_decl_cnt,
    (SELECT COUNT(*)::integer FROM pg_catalog.regexp_matches(pr.body_lower, '(?:(?:;|(?:\m(?:begin|then|else|loop)\M))\s*v_scope_prefixes\s*(?::=|=(?!=|>))|\mv_scope_prefixes\s*:=|\minto\s+(?:strict\s+)?(?:[a-z_][a-z0-9_$.]*\s*,\s*)*v_scope_prefixes\M|\m(?:for|foreach)\s+v_scope_prefixes\s+in\M)', 'g') AS rm) AS scope_prefix_assign_cnt,
    (SELECT COUNT(*)::integer FROM pg_catalog.regexp_matches(pr.body_lower, '''cleanupscopeprefixes''', 'g') AS rm) AS scope_ret_obj_cnt,
    (SELECT COUNT(*)::integer FROM pg_catalog.regexp_matches(pr.body_lower, '\minsert\s+into\s+(?:(?:"public"|public)\.)?(?:"website_deletion_storage_cleanups"|website_deletion_storage_cleanups\M)', 'g') AS rm) AS insert_cleanups_cnt,
    (SELECT COUNT(*)::integer FROM pg_catalog.regexp_matches(pr.body_lower, '\mupdate\s+(?:only\s+)?(?:(?:"public"|public)\.)?(?:"website_deletion_storage_cleanups"|website_deletion_storage_cleanups\M)', 'g') AS rm) AS update_cleanups_cnt,
    (pr.body_lower ~ '\mif\s+v_exclusive_store_id\s+is\s+not\s+null\s+and\s+not\s+v_is_shared_store\s+and\s+not\s+v_store_preserved\s+then\s+v_scope_prefixes\s*:=\s*v_scope_prefixes\s*\|\|\s*(?:pg_catalog\.)?jsonb_build_array\s*\(\s*v_site\.user_id\s*::\s*text\s*\|\|\s*''/''\s*\|\|\s*v_exclusive_store_id\s*::\s*text\s*\)\s*;\s*end\s+if\s*;') AS has_exclusive_store_guard,
    (pr.body_lower ~ '\mv_scope_prefixes\s*:=\s*(?:pg_catalog\.)?jsonb_build_array\s*\(\s*v_site\.user_id\s*::\s*text\s*\|\|\s*''/''\s*\|\|\s*p_website_id\s*::\s*text\s*\)\s*;\s*\mif\s+v_exclusive_store_id\s+is\s+not\s+null\s+and\s+not\s+v_is_shared_store\s+and\s+not\s+v_store_preserved\s+then\s+v_scope_prefixes\s*:=\s*v_scope_prefixes\s*\|\|\s*(?:pg_catalog\.)?jsonb_build_array\s*\(\s*v_site\.user_id\s*::\s*text\s*\|\|\s*''/''\s*\|\|\s*v_exclusive_store_id\s*::\s*text\s*\)\s*;\s*end\s+if\s*;') AS has_expected_scope_block,
    (pr.body_lower ~ '''cleanupscopeprefixes''\s*,\s*v_scope_prefixes\s*(?:,|\))') AS has_expected_scope_ret_obj,
    (pr.body_lower ~ '\minsert\s+into\s+public\.website_deletion_storage_cleanups\s*\(\s*website_id\s*,\s*audit_log_id\s*,\s*admin_id\s*,\s*owner_user_id\s*,\s*deleted_store_id\s*,\s*preserved_store_id\s*,\s*is_shared_store\s*,\s*store_preserved\s*,\s*store_preservation_reasons\s*,\s*subdomain\s*,\s*business_name\s*,\s*cleanup_scope_prefixes\s*,\s*cleanup_object_paths\s*,\s*preserved_reference_paths\s*,\s*manual_review_paths\s*,\s*manual_review_required\s*,\s*deleted_product_ids\s*,\s*cleanup_status\s*\)\s*values\s*\(\s*(?:(?:[^,()'']|''(?:''''|[^''])*''|\((?:[^()'']|''(?:''''|[^''])*''|\((?:[^()'']|''(?:''''|[^''])*'')*\))*\))+\s*,\s*){11}v_scope_prefixes\s*,\s*(?:(?:[^,()'']|''(?:''''|[^''])*''|\((?:[^()'']|''(?:''''|[^''])*''|\((?:[^()'']|''(?:''''|[^''])*'')*\))*\))+\s*,\s*){5}(?:[^,()'']|''(?:''''|[^''])*''|\((?:[^()'']|''(?:''''|[^''])*''|\((?:[^()'']|''(?:''''|[^''])*'')*\))*\))+\s*\)\s*returning\s+id\s+into\s+v_cleanup_job_id\s*;') AS has_insert_scope_binding,
    (
      pr.body_lower ~ '\mv_scope_prefixes\s+(?:pg_catalog\.)?(?:constant\s+)?jsonb\M[^;]*general'
      OR pr.body_lower ~ '(?:(?:;|(?:\m(?:begin|then|else|loop)\M))\s*v_scope_prefixes\s*(?::=|=(?!=|>))|\mv_scope_prefixes\s*:=)[^;]*general'
      OR pr.body_lower ~ '\mselect\M[^;]*general[^;]*\minto\s+(?:strict\s+)?(?:[a-z_][a-z0-9_$.]*\s*,\s*)*v_scope_prefixes\M'
      OR EXISTS (SELECT 1 FROM pg_catalog.regexp_matches(pr.body_lower, '''cleanupscopeprefixes''\s*,\s*((?:[^,()'']|''(?:''''|[^''])*''|\((?:[^()'']|''(?:''''|[^''])*''|\((?:[^()'']|''(?:''''|[^''])*'')*\))*\))+)', 'g') AS rm WHERE rm[1] ~ 'general')
      OR EXISTS (SELECT 1 FROM pg_catalog.regexp_matches(pr.body_lower, '\m(?:pg_catalog\.)?(?:jsonb_build_array|to_jsonb)\s*\(((?:[^()'']|''(?:''''|[^''])*''|\((?:[^()'']|''(?:''''|[^''])*''|\((?:[^()'']|''(?:''''|[^''])*''|\((?:[^()'']|''(?:''''|[^''])*'')*\))*\))*\))*)\)', 'g') AS rm WHERE rm[1] ~ 'general')
      OR EXISTS (SELECT 1 FROM pg_catalog.regexp_matches(pr.body_lower, '\mcleanup_scope_prefixes\s*=\s*((?:[^,();'']|''(?:''''|[^''])*''|\((?:[^()'']|''(?:''''|[^''])*''|\((?:[^()'']|''(?:''''|[^''])*'')*\))*\))+)', 'g') AS rm WHERE rm[1] ~ 'general')
      OR EXISTS (SELECT 1 FROM pg_catalog.regexp_matches(pr.body_lower, '\minsert\s+into\s+(?:(?:"public"|public)\.)?(?:"website_deletion_storage_cleanups"|website_deletion_storage_cleanups\M)\s*\(\s*website_id\s*,\s*audit_log_id\s*,\s*admin_id\s*,\s*owner_user_id\s*,\s*deleted_store_id\s*,\s*preserved_store_id\s*,\s*is_shared_store\s*,\s*store_preserved\s*,\s*store_preservation_reasons\s*,\s*subdomain\s*,\s*business_name\s*,\s*cleanup_scope_prefixes\s*,\s*cleanup_object_paths\s*,\s*preserved_reference_paths\s*,\s*manual_review_paths\s*,\s*manual_review_required\s*,\s*deleted_product_ids\s*,\s*cleanup_status\s*\)\s*values\s*\(\s*(?:(?:[^,()'']|''(?:''''|[^''])*''|\((?:[^()'']|''(?:''''|[^''])*''|\((?:[^()'']|''(?:''''|[^''])*'')*\))*\))+\s*,\s*){11}((?:[^,()'']|''(?:''''|[^''])*''|\((?:[^()'']|''(?:''''|[^''])*''|\((?:[^()'']|''(?:''''|[^''])*'')*\))*\))+)\s*,\s*(?:(?:[^,()'']|''(?:''''|[^''])*''|\((?:[^()'']|''(?:''''|[^''])*''|\((?:[^()'']|''(?:''''|[^''])*'')*\))*\))+\s*,\s*){5}(?:[^,()'']|''(?:''''|[^''])*''|\((?:[^()'']|''(?:''''|[^''])*''|\((?:[^()'']|''(?:''''|[^''])*'')*\))*\))+\s*\)', 'g') AS rm WHERE rm[1] ~ 'general')
    ) AS general_in_scope_prefixes,

    -- A15 / M21: anchored cleanup gate, reservation upsert (all 9 DO UPDATE columns), reversed/paren OR guard
    (SELECT COUNT(*)::integer FROM pg_catalog.regexp_matches(pr.body_lower, '\minsert\s+into\s+(?:(?:"public"|public)\.)?(?:"storage_deletion_reservations"|storage_deletion_reservations\M)', 'g') AS rm) AS insert_res_cnt,
    (pr.body_lower ~ '\mv_initial_cleanup_status\s*:=\s*case\s+when\s+v_manual_review_required\s+and\s+(?:pg_catalog\.)?jsonb_array_length\s*\(\s*v_cleanup_object_paths\s*\)\s*=\s*0\s+then\s+''manual_review_required''\s+else\s+''pending''\s+end\s*;') AS has_init_cleanup_status,
    (SELECT COUNT(*)::integer FROM pg_catalog.regexp_matches(pr.body_lower, '(?:(?:;|(?:\m(?:begin|then|else|loop)\M))\s*v_initial_cleanup_status\s*(?::=|=(?!=|>))|\mv_initial_cleanup_status\s*:=|\minto\s+(?:strict\s+)?(?:[a-z_][a-z0-9_$.]*\s*,\s*)*v_initial_cleanup_status\M|\m(?:for|foreach)\s+v_initial_cleanup_status\s+in\M)', 'g') AS rm) AS init_status_assign_cnt,
    (pr.body_lower ~ '\mif\s+\(*\s*(?:v_site\.user_id\s+is\s+not\s+null\s*\)*\s+or\s+\(*\s*(?:v_manual_review_required|coalesce\s*\(\s*v_manual_review_required\s*,\s*false\s*\))|(?:v_manual_review_required|coalesce\s*\(\s*v_manual_review_required\s*,\s*false\s*\))\s*\)*\s+or\s+\(*\s*v_site\.user_id\s+is\s+not\s+null)\s*\)*\s+then\M') AS has_or_manual_gate,
    (pr.body_lower ~ '\minsert\s+into\s+public\.storage_deletion_reservations\s*\(\s*object_path\s*,\s*object_path_lower\s*,\s*website_id\s*,\s*owner_user_id\s*,\s*store_id\s*,\s*store_preserved\s*,\s*status\s*,\s*reserved_at\s*,\s*expires_at\s*,\s*updated_at\s*\)\s*select\s+cand\s*,\s*(?:pg_catalog\.)?lower\s*\(\s*cand\s*\)\s*,\s*p_website_id\s*,\s*v_site\.user_id\s*,\s*v_locked_store_id\s*,\s*\(?\s*v_exclusive_store_id\s+is\s+null\s*\)?\s*,\s*''reserved''\s*,\s*(?:pg_catalog\.)?now\s*\(\s*\)\s*,\s*(?:pg_catalog\.)?now\s*\(\s*\)\s*\+\s*interval\s*''15 minutes''\s*,\s*(?:pg_catalog\.)?now\s*\(\s*\)\s+from\s+(?:pg_catalog\.)?jsonb_array_elements_text\s*\(\s*v_cleanup_object_paths\s*\)\s+(?:as\s+)?cand\s+on\s+conflict\s*\(\s*object_path_lower\s*\)\s+do\s+update\s+set\s+object_path\s*=\s*excluded\.object_path\s*,\s*website_id\s*=\s*excluded\.website_id\s*,\s*owner_user_id\s*=\s*excluded\.owner_user_id\s*,\s*store_id\s*=\s*excluded\.store_id\s*,\s*store_preserved\s*=\s*excluded\.store_preserved\s*,\s*status\s*=\s*case\s+when\s+public\.storage_deletion_reservations\.status\s*=\s*''referenced_aborted''\s+then\s+''referenced_aborted''\s+else\s+''reserved''\s+end\s*,\s*reserved_at\s*=\s*(?:pg_catalog\.)?now\s*\(\s*\)\s*,\s*expires_at\s*=\s*(?:pg_catalog\.)?now\s*\(\s*\)\s*\+\s*interval\s*''15 minutes''\s*,\s*updated_at\s*=\s*(?:pg_catalog\.)?now\s*\(\s*\)\s*;') AS has_anchored_res_upsert,
    (pr.body_lower ~ '\mif\s+v_site\.user_id\s+is\s+not\s+null\s+then\s+\mv_scope_prefixes\s*:=\s*(?:pg_catalog\.)?jsonb_build_array\s*\(\s*v_site\.user_id\s*::\s*text\s*\|\|\s*''/''\s*\|\|\s*p_website_id\s*::\s*text\s*\)\s*;\s*\mif\s+v_exclusive_store_id\s+is\s+not\s+null\s+and\s+not\s+v_is_shared_store\s+and\s+not\s+v_store_preserved\s+then\s+v_scope_prefixes\s*:=\s*v_scope_prefixes\s*\|\|\s*(?:pg_catalog\.)?jsonb_build_array\s*\(\s*v_site\.user_id\s*::\s*text\s*\|\|\s*''/''\s*\|\|\s*v_exclusive_store_id\s*::\s*text\s*\)\s*;\s*end\s+if\s*;\s*\minsert\s+into\s+public\.website_deletion_storage_cleanups\s*\(\s*website_id\s*,\s*audit_log_id\s*,\s*admin_id\s*,\s*owner_user_id\s*,\s*deleted_store_id\s*,\s*preserved_store_id\s*,\s*is_shared_store\s*,\s*store_preserved\s*,\s*store_preservation_reasons\s*,\s*subdomain\s*,\s*business_name\s*,\s*cleanup_scope_prefixes\s*,\s*cleanup_object_paths\s*,\s*preserved_reference_paths\s*,\s*manual_review_paths\s*,\s*manual_review_required\s*,\s*deleted_product_ids\s*,\s*cleanup_status\s*\)\s*values\s*\(\s*(?:(?:[^,()'']|''(?:''''|[^''])*''|\((?:[^()'']|''(?:''''|[^''])*''|\((?:[^()'']|''(?:''''|[^''])*'')*\))*\))+\s*,\s*){11}v_scope_prefixes\s*,\s*(?:(?:[^,()'']|''(?:''''|[^''])*''|\((?:[^()'']|''(?:''''|[^''])*''|\((?:[^()'']|''(?:''''|[^''])*'')*\))*\))+\s*,\s*){5}v_initial_cleanup_status\s*\)\s*returning\s+id\s+into\s+v_cleanup_job_id\s*;\s*if\s+(?:pg_catalog\.)?jsonb_array_length\s*\(\s*v_cleanup_object_paths\s*\)\s*>\s*0\s+then\s+\minsert\s+into\s+public\.storage_deletion_reservations\s*\(\s*object_path\s*,\s*object_path_lower\s*,\s*website_id\s*,\s*owner_user_id\s*,\s*store_id\s*,\s*store_preserved\s*,\s*status\s*,\s*reserved_at\s*,\s*expires_at\s*,\s*updated_at\s*\)\s*select\s+cand\s*,\s*(?:pg_catalog\.)?lower\s*\(\s*cand\s*\)\s*,\s*p_website_id\s*,\s*v_site\.user_id\s*,\s*v_locked_store_id\s*,\s*\(?\s*v_exclusive_store_id\s+is\s+null\s*\)?\s*,\s*''reserved''\s*,\s*(?:pg_catalog\.)?now\s*\(\s*\)\s*,\s*(?:pg_catalog\.)?now\s*\(\s*\)\s*\+\s*interval\s*''15 minutes''\s*,\s*(?:pg_catalog\.)?now\s*\(\s*\)\s+from\s+(?:pg_catalog\.)?jsonb_array_elements_text\s*\(\s*v_cleanup_object_paths\s*\)\s+(?:as\s+)?cand\s+on\s+conflict\s*\(\s*object_path_lower\s*\)\s+do\s+update\s+set\s+object_path\s*=\s*excluded\.object_path\s*,\s*website_id\s*=\s*excluded\.website_id\s*,\s*owner_user_id\s*=\s*excluded\.owner_user_id\s*,\s*store_id\s*=\s*excluded\.store_id\s*,\s*store_preserved\s*=\s*excluded\.store_preserved\s*,\s*status\s*=\s*case\s+when\s+public\.storage_deletion_reservations\.status\s*=\s*''referenced_aborted''\s+then\s+''referenced_aborted''\s+else\s+''reserved''\s+end\s*,\s*reserved_at\s*=\s*(?:pg_catalog\.)?now\s*\(\s*\)\s*,\s*expires_at\s*=\s*(?:pg_catalog\.)?now\s*\(\s*\)\s*\+\s*interval\s*''15 minutes''\s*,\s*updated_at\s*=\s*(?:pg_catalog\.)?now\s*\(\s*\)\s*;\s*end\s+if\s*;\s*elsif\s+v_manual_review_required\s+or\s+pg_catalog\.jsonb_array_length\s*\(\s*v_cleanup_object_paths\s*\)\s*>\s*0\s+then') AS has_anchored_cleanup_gate,
    (pr.body_lower ~ '\mstatus\s+(?:in\s*\([^)]*(?:''manual_review''|''failed'')|=\s*any\s*\([^)]*(?:''manual_review''|''failed''))') AS has_6state_res_status,
    -- A16 / M22: Finding 2 ownerless fail-closed persistence + zero reservations
    (
      (pr.body_lower ~ '\melsif\s+v_manual_review_required\s+or\s+pg_catalog\.jsonb_array_length\s*\(\s*v_cleanup_object_paths\s*\)\s*>\s*0\s+then\s+if\s+pg_catalog\.jsonb_array_length\s*\(\s*v_cleanup_object_paths\s*\)\s*>\s*0\s+then\s+select\s+coalesce\s*\(\s*pg_catalog\.jsonb_agg\s*\(\s*mp\s+order\s+by\s+mp\s*\)\s*,\s*''\[\]''::jsonb\s*\)\s+into\s+v_manual_review_paths\s+from\s*\(\s*select\s+distinct\s+pg_catalog\.btrim\s*\(\s*x\s*\)\s+as\s+mp\M.*v_cleanup_object_paths\s*:=\s*''\[\]''::jsonb\s*;\s*end\s+if\s*;\s*v_scope_prefixes\s*:=\s*''\[\]''::jsonb\s*;\s*v_manual_review_required\s*:=\s*true\s*;\s*v_initial_cleanup_status\s*:=\s*''manual_review_required''\s*;\s*insert\s+into\s+public\.website_deletion_storage_cleanups\s*\(\s*website_id\s*,\s*audit_log_id\s*,\s*admin_id\s*,\s*owner_user_id\s*,\s*deleted_store_id\s*,\s*preserved_store_id\s*,\s*is_shared_store\s*,\s*store_preserved\s*,\s*store_preservation_reasons\s*,\s*subdomain\s*,\s*business_name\s*,\s*cleanup_scope_prefixes\s*,\s*cleanup_object_paths\s*,\s*preserved_reference_paths\s*,\s*manual_review_paths\s*,\s*manual_review_required\s*,\s*deleted_product_ids\s*,\s*cleanup_status\s*\)\s*values\s*\(\s*p_website_id\s*,\s*v_audit_id\s*,\s*p_admin_id\s*,\s*null\s*,\s*null\s*,\s*v_locked_store_id\s*,\s*v_is_shared_store\s*,\s*true\s*,\s*pg_catalog\.to_jsonb\s*\(\s*coalesce\s*\(\s*v_store_preserve_reasons\s*,\s*array\[\]::text\[\]\s*\)\s*\)\s*,\s*v_site_subdomain\s*,\s*v_site\.business_name\s*,\s*''\[\]''::jsonb\s*,\s*''\[\]''::jsonb\s*,\s*v_preserved_reference_paths\s*,\s*v_manual_review_paths\s*,\s*true\s*,\s*pg_catalog\.to_jsonb\s*\(\s*coalesce\s*\(\s*v_exclusive_product_ids\s*,\s*array\[\]::uuid\[\]\s*\)\s*\)\s*,\s*''manual_review_required''\s*\)\s*returning\s+id\s+into\s+v_cleanup_job_id\s*;\s*end\s+if\s*;')
      AND NOT EXISTS (
        SELECT 1
        FROM pg_catalog.regexp_matches(
          pr.body_lower,
          '\melsif\s+v_manual_review_required\s+or\s+pg_catalog\.jsonb_array_length\s*\(\s*v_cleanup_object_paths\s*\)\s*>\s*0\s+then(.*?)returning\s+id\s+into\s+v_cleanup_job_id\s*;\s*end\s+if\s*;',
          'g'
        ) AS obr
        WHERE obr[1] ~ 'storage_deletion_reservations'
      )
    ) AS has_ownerless_branch_exact,
    (
      SELECT COUNT(*)::bigint
      FROM public.storage_deletion_reservations r
      JOIN public.website_deletion_storage_cleanups wc ON wc.website_id = r.website_id
      WHERE wc.owner_user_id IS NULL
        AND r.status = 'reserved'
    ) AS ownerless_active_res_cnt,
    -- A17 / M23: Finding 2 record RPC preservation guards
    rr.rec_exists,
    rr.rec_sha256,
    (
      rr.rec_exists IS TRUE
      AND pg_catalog.strpos(rr.rec_lower, 'v_existing.owner_user_id is null or coalesce(v_existing.attempt_count, 0) = 0') > 0
      AND pg_catalog.strpos(rr.rec_lower, 'select distinct pg_catalog.btrim(x) as mp') > 0
      AND pg_catalog.strpos(rr.rec_lower, 'when v_existing.owner_user_id is null and v_next_manual_required then ''manual_review_required''') > 0
      AND pg_catalog.strpos(rr.rec_lower, 'if v_added_deleted_count > 0 and v_existing.owner_user_id is not null then') > 0
    ) AS ok_rec_guards,

    -- M01-M09 / M12-M16 raw compatibility helper
    (pr.body_clean ~* 'delete\s+from\s+(public\.)?products\s+where\s+website_id\s*=') AS has_blind_prod_delete
  FROM perm_row pr
  CROSS JOIN rec_row rr
  CROSS JOIN sdr_status_chk sc
  CROSS JOIN guard_src gs
),
perm_eval AS (
  SELECT
    pl.*,
    (
      pl.perm_exists IS TRUE
      AND pl.del_sw_cnt = 1
      AND pl.trunc_sw_cnt = 0
      AND pl.pos_upd_shared > 0
      AND pl.pos_del_sw > pl.pos_upd_shared
    ) AS ok_order_shared,
    (
      pl.perm_exists IS TRUE
      AND pl.del_sw_cnt = 1
      AND pl.trunc_sw_cnt = 0
      AND pl.pos_del_excl > 0
      AND pl.pos_del_sw > pl.pos_del_excl
    ) AS ok_order_excl,
    (
      pl.perm_exists IS TRUE
      AND pl.has_cand_sort_exact IS TRUE
      AND pl.has_cand_decl_empty IS TRUE
      AND pl.cand_decl_cnt = 1
      AND pl.cand_assign_cnt = 1
    ) AS ok_cand_sort,
    (
      pl.perm_exists IS TRUE
      AND pl.site_lock_occ_cnt = 1
      AND pl.storage_lock_occ_cnt = 1
      AND pl.find_refs_occ_cnt = 1
      AND pl.pos_site_lock > 0
      AND pl.pos_storage_lock > pl.pos_site_lock
      AND pl.pos_find_refs > pl.pos_storage_lock
      AND pl.has_lock_order_single IS TRUE
    ) AS ok_storage_locks,
    (
      pl.site_lock_occ_cnt = 1
      AND pl.storage_lock_occ_cnt = 1
      AND pl.find_refs_occ_cnt = 1
      AND pl.pos_site_lock > 0
      AND pl.pos_storage_lock > pl.pos_site_lock
      AND pl.pos_find_refs > pl.pos_storage_lock
      AND pl.has_ordered_lock_loop_raw IS TRUE
    ) AS has_ordered_lock_variant,
    (
      pl.perm_exists IS TRUE
      AND pl.has_general_elig_exact IS TRUE
      AND pl.pos_ref_branch > 0
      AND pl.pos_general > pl.pos_ref_branch
      AND pl.general_path_cnt = 1
      AND pl.general_seg_cnt = 1
    ) AS ok_general_elig,
    (
      pl.pos_ref_branch > 0
      AND pl.pos_general > pl.pos_ref_branch
      AND pl.general_path_cnt = 1
      AND pl.general_seg_cnt = 1
      AND pl.has_general_owner_guard_raw IS TRUE
    ) AS has_general_variant_after_ref,
    (
      pl.perm_exists IS TRUE
      AND pl.general_in_scope_prefixes IS FALSE
      AND pl.has_scope_decl_empty IS TRUE
      AND pl.scope_decl_cnt = 1
      AND pl.scope_prefix_assign_cnt = 3
      AND pl.has_exclusive_store_guard IS TRUE
      AND pl.has_expected_scope_block IS TRUE
      AND pl.scope_ret_obj_cnt = 1
      AND pl.has_expected_scope_ret_obj IS TRUE
      AND pl.insert_cleanups_cnt = 2
      AND pl.update_cleanups_cnt = 0
      AND pl.has_insert_scope_binding IS TRUE
    ) AS ok_general_not_scoped,
    (
      pl.perm_exists IS TRUE
      AND pl.has_anchored_cleanup_gate IS TRUE
      AND pl.has_anchored_res_upsert IS TRUE
      AND pl.has_init_cleanup_status IS TRUE
      AND pl.init_status_assign_cnt = 2
      AND pl.insert_cleanups_cnt = 2
      AND pl.insert_res_cnt = 1
      AND pl.has_or_manual_gate IS FALSE
      AND pl.has_6state_res_status IS FALSE
    ) AS ok_csv_reservation_logic,
    (
      pl.perm_exists IS TRUE
      AND pl.has_ownerless_branch_exact IS TRUE
      AND pl.ownerless_active_res_cnt = 0
    ) AS ok_ownerless_persistence,
    (
      pl.sdr_chk_total_cnt = 1
      AND pl.sdr_chk_exact_3state_cnt = 1
      AND pl.sdr_chk_unvalidated_cnt = 0
      AND pl.sdr_chk_other_valid_cnt = 0
    ) AS ok_sdr_check
  FROM perm_leaves pl
),
legacy_src AS (
  SELECT
    true AS exists_flag,
    pg_catalog.regexp_replace(COALESCE(p.prosrc, ''), E'(?:/\\*[^*]*\\*+(?:[^/*][^*]*\\*+)*/|--[^\\r\\n]*)', ' ', 'g') AS body_clean
  FROM pg_catalog.pg_proc p
  WHERE p.oid = pg_catalog.to_regprocedure('public.admin_delete_subscribed_website(uuid)')
),
legacy_row AS (
  SELECT
    COALESCE((SELECT exists_flag FROM legacy_src LIMIT 1), false) AS exists_flag,
    COALESCE((SELECT body_clean FROM legacy_src LIMIT 1), '') AS body_clean
),
markers AS (
  SELECT 'M01'::text AS item_id, 'admin_permanently_delete_website'::text AS target_object, 'marker'::text AS item_type,
         'Rejects authenticated and anon active roles'::text AS description,
         (pe.perm_exists IS TRUE AND pe.body_clean ~* 'v_active_role\s+in\s*\(\s*''authenticated''\s*,\s*''anon''\s*\)') AS passed,
         'Defense-in-depth role guard matching 20261123.'::text AS notes
  FROM perm_eval pe
  UNION ALL
  SELECT 'M02', 'admin_permanently_delete_website', 'marker',
         'Calls public.is_verified_platform_admin(p_admin_id)',
         (pe.perm_exists IS TRUE AND pe.body_clean ~* 'public\.is_verified_platform_admin\s*\(\s*p_admin_id\s*\)'),
         'DB-level admin verification guard.'
  FROM perm_eval pe
  UNION ALL
  SELECT 'M03', 'admin_permanently_delete_website', 'marker',
         'Acquires transactional advisory lock (pg_advisory_xact_lock)',
         (pe.perm_exists IS TRUE AND pe.body_clean ~* 'pg_advisory_xact_lock'),
         'Serializes concurrent deletion and cleanup operations.'
  FROM perm_eval pe
  UNION ALL
  SELECT 'M04', 'admin_permanently_delete_website', 'marker',
         'Locks target rows with FOR UPDATE',
         (pe.perm_exists IS TRUE AND pe.body_clean ~* '\mfor\s+update\M'),
         'Prevents concurrent mutation during exclusivity checks.'
  FROM perm_eval pe
  UNION ALL
  SELECT 'M05', 'admin_permanently_delete_website', 'marker',
         'Requires subdomain confirmation check',
         (pe.perm_exists IS TRUE AND pe.body_clean ~* 'v_clean_confirm\s+is\s+distinct\s+from\s+v_site_subdomain'),
         'Verifies caller-supplied subdomain against target website.'
  FROM perm_eval pe
  UNION ALL
  SELECT 'M06', 'admin_permanently_delete_website', 'marker',
         'Scans surviving sibling config (servicesOrProducts, draft, productCatalogMeta)',
         (pe.perm_exists IS TRUE
           AND pe.body_clean ~* 'servicesorproducts'
           AND pe.body_clean ~* 'draft'
           AND pe.body_clean ~* 'productcatalogmeta'),
         'Detects products referenced by sibling websites.'
  FROM perm_eval pe
  UNION ALL
  SELECT 'M07', 'admin_permanently_delete_website', 'marker',
         'Preserves sibling-referenced products via UPDATE website_id = NULL',
         (pe.perm_exists IS TRUE
           AND pe.body_clean ~* '\mv_preserved_shared_product_ids\M'
           AND pe.body_clean ~* 'update\s+public\.products\s+set\s+website_id\s*=\s*null\s+where\s+id\s*=\s*any\s*\(\s*v_preserved_shared_product_ids\s*\)'),
         'Absent in older 20261122 draft; required by 20261123.'
  FROM perm_eval pe
  UNION ALL
  SELECT 'M08', 'admin_permanently_delete_website', 'marker',
         'Explicitly deletes exclusive products via v_exclusive_product_ids',
         (pe.perm_exists IS TRUE
           AND pe.body_clean ~* '\mv_exclusive_product_ids\M'
           AND pe.body_clean ~* 'delete\s+from\s+public\.products\s+where\s+id\s*=\s*any\s*\(\s*v_exclusive_product_ids\s*\)'),
         'Prevents ON DELETE SET NULL from orphaning exclusive products.'
  FROM perm_eval pe
  UNION ALL
  SELECT 'M09', 'admin_permanently_delete_website', 'marker',
         'No blind DELETE FROM products WHERE website_id = ...',
         (pe.perm_exists IS TRUE AND pe.has_blind_prod_delete IS FALSE),
         'Old 20261122 draft blindly deleted all website_id products.'
  FROM perm_eval pe
  UNION ALL
  SELECT 'M10', 'admin_permanently_delete_website', 'marker',
         'Updates shared products to NULL before single subscribed_websites DELETE (no TRUNCATE)',
         (pe.ok_order_shared IS TRUE),
         'del_sw_cnt=' || pe.del_sw_cnt || ', trunc_sw_cnt=' || pe.trunc_sw_cnt || ', pos_upd_shared=' || pe.pos_upd_shared || ', pos_del_sw=' || pe.pos_del_sw
  FROM perm_eval pe
  UNION ALL
  SELECT 'M11', 'admin_permanently_delete_website', 'marker',
         'Deletes exclusive products before single subscribed_websites DELETE (no TRUNCATE)',
         (pe.ok_order_excl IS TRUE),
         'del_sw_cnt=' || pe.del_sw_cnt || ', trunc_sw_cnt=' || pe.trunc_sw_cnt || ', pos_del_excl=' || pe.pos_del_excl || ', pos_del_sw=' || pe.pos_del_sw
  FROM perm_eval pe
  UNION ALL
  SELECT 'M12', 'admin_permanently_delete_website', 'marker',
         'Aborts on AMBIGUOUS_NULL_STORE_PRODUCTS',
         (pe.perm_exists IS TRUE AND pe.body_clean ~* 'ambiguous_null_store_products'),
         'Protects against ambiguous NULL store_id ownership.'
  FROM perm_eval pe
  UNION ALL
  SELECT 'M13', 'admin_permanently_delete_website', 'marker',
         'Deletes store only when v_exclusive_store_id IS NOT NULL',
         (pe.perm_exists IS TRUE AND pe.body_clean ~* 'delete\s+from\s+public\.stores\s+where\s+id\s*=\s*v_exclusive_store_id'),
         'Preserves shared stores.'
  FROM perm_eval pe
  UNION ALL
  SELECT 'M14', 'admin_permanently_delete_website', 'marker',
         'Writes immutable audit record to website_lifecycle_audit_logs',
         (pe.perm_exists IS TRUE AND pe.body_clean ~* 'insert\s+into\s+public\.website_lifecycle_audit_logs'),
         'Retains deletion audit trail.'
  FROM perm_eval pe
  UNION ALL
  SELECT 'M15', 'admin_permanently_delete_website', 'marker',
         'Queues cleanup job in website_deletion_storage_cleanups',
         (pe.perm_exists IS TRUE AND pe.insert_cleanups_cnt >= 1 AND pe.body_clean ~* 'insert\s+into\s+public\.website_deletion_storage_cleanups'),
         'insert_cleanups_cnt=' || pe.insert_cleanups_cnt || '. Tracks durable post-commit storage cleanup.'
  FROM perm_eval pe
  UNION ALL
  SELECT 'M16', 'admin_permanently_delete_website', 'marker',
         'Reserves candidate paths in storage_deletion_reservations',
         (pe.perm_exists IS TRUE AND pe.insert_res_cnt >= 1 AND pe.body_clean ~* 'insert\s+into\s+public\.storage_deletion_reservations'),
         'insert_res_cnt=' || pe.insert_res_cnt || '. Guards storage paths against concurrent re-reference.'
  FROM perm_eval pe
  UNION ALL
  SELECT 'M17', 'admin_permanently_delete_website', 'marker',
         'Deterministic candidate path ordering (DISTINCT + non-empty filter + ORDER BY lower, p_cand + single assign)',
         (pe.ok_cand_sort IS TRUE),
         'exact=' || pe.has_cand_sort_exact || ', decl_empty=' || pe.has_cand_decl_empty || ', decl_cnt=' || pe.cand_decl_cnt || ', assign_cnt=' || pe.cand_assign_cnt
  FROM perm_eval pe
  UNION ALL
  SELECT 'M18', 'admin_permanently_delete_website', 'marker',
         'Ordered storage_path: transaction advisory locks precede global surviving-reference scan (exact single occurrences)',
         (pe.ok_storage_locks IS TRUE),
         'counts=(site:' || pe.site_lock_occ_cnt || ',storage:' || pe.storage_lock_occ_cnt || ',find:' || pe.find_refs_occ_cnt || '), guard_fn=' || pe.guard_fn_key_info
  FROM perm_eval pe
  UNION ALL
  SELECT 'M19', 'admin_permanently_delete_website', 'marker',
         'Owner-scoped /general/ cleanup eligibility only after surviving-reference exclusion',
         (pe.ok_general_elig IS TRUE),
         'path_cnt=' || pe.general_path_cnt || ', seg_cnt=' || pe.general_seg_cnt || ', ref_pos=' || pe.pos_ref_branch || ', general_pos=' || pe.pos_general
  FROM perm_eval pe
  UNION ALL
  SELECT 'M20', 'admin_permanently_delete_website', 'marker',
         '/general/ excluded from recursive scope prefixes; exact exclusive-store guard and INSERT binding',
         (pe.ok_general_not_scoped IS TRUE),
         'general_in_scope=' || pe.general_in_scope_prefixes || ', assign_cnt=' || pe.scope_prefix_assign_cnt || ', decl_empty=' || pe.has_scope_decl_empty || ', insert_bind=' || pe.has_insert_scope_binding || ', excl_guard=' || pe.has_exclusive_store_guard || ', upd_cleanups=' || pe.update_cleanups_cnt
  FROM perm_eval pe
  UNION ALL
  SELECT 'M21', 'admin_permanently_delete_website', 'marker',
         'Anchored cleanup-job gate, 3-state referenced_aborted reservation upsert (9 columns), and live CHECK constraint',
         (pe.ok_csv_reservation_logic IS TRUE AND pe.ok_sdr_check IS TRUE),
         'gate=' || pe.has_anchored_cleanup_gate || ', upsert=' || pe.has_anchored_res_upsert || ', or_manual=' || pe.has_or_manual_gate || ', init_cnt=' || pe.init_status_assign_cnt || ', ins_cln=' || pe.insert_cleanups_cnt || ', ins_res=' || pe.insert_res_cnt || ', sdr_chk=[' || pg_catalog.left(pe.sdr_chk_summary, 120) || ']'
  FROM perm_eval pe
  UNION ALL
  SELECT 'M22', 'admin_permanently_delete_website', 'marker',
         'Ownerless ELSIF persists manual_review_required cleanup job with zero storage deletion reservations',
         (pe.ok_ownerless_persistence IS TRUE),
         'ownerless_branch=' || pe.has_ownerless_branch_exact || ', ownerless_active_res=' || pe.ownerless_active_res_cnt
  FROM perm_eval pe
  UNION ALL
  SELECT 'M23', 'admin_record_website_storage_cleanup_result', 'marker',
         'Record RPC matches Finding 2 digest and preserves manual_review_paths on initial/ownerless recording',
         (pe.rec_exists IS TRUE AND pe.ok_rec_guards IS TRUE AND pe.rec_sha256 = '2823d7c8574176bf4ca40ce17617965694d87b620652342130cd74c423fc98d9'),
         'guards=' || pe.ok_rec_guards || ', sha256=' || pg_catalog.left(pe.rec_sha256, 16) || '...'
  FROM perm_eval pe
  UNION ALL
  SELECT 'L01', 'admin_delete_subscribed_website', 'marker',
         'Absent OR raises disabled exception referencing safe workflow',
         (lr.exists_flag IS FALSE
           OR (lr.body_clean ~* '\mraise\s+exception\M'
             AND lr.body_clean ~* '\mis\s+disabled\M'
             AND lr.body_clean ~* '\madmin_permanently_delete_website\M')),
         CASE WHEN lr.exists_flag THEN 'Function is installed; body inspected.' ELSE 'Function is absent/dropped.' END
  FROM legacy_row lr
  UNION ALL
  SELECT 'L02', 'admin_delete_subscribed_website', 'marker',
         'Absent OR contains no active DELETE/TRUNCATE on subscribed_websites',
         (lr.exists_flag IS FALSE
           OR NOT (lr.body_clean ~* '\m(?:delete\s+from|truncate(?:\s+table)?)\s+(?:only\s+)?(?:(?:"public"|public)\.)?(?:"subscribed_websites"|subscribed_websites\M)')),
         CASE WHEN lr.exists_flag THEN 'Function is installed; comment-stripped body inspected.' ELSE 'Function is absent/dropped.' END
  FROM legacy_row lr
),
companion_objects AS (
  SELECT
    'T01'::text AS item_id,
    'public.website_deletion_storage_cleanups'::text AS target_object,
    'table'::text AS item_type,
    'Exists with trusted owner, RLS, strict relacl allowlist (service_role DML; optional authenticated SELECT only; no anon/PUBLIC/grant options)'::text AS description,
    EXISTS (
      SELECT 1
      FROM pg_catalog.pg_class c
      WHERE c.oid = pg_catalog.to_regclass('public.website_deletion_storage_cleanups')
        AND c.relrowsecurity IS TRUE
        AND COALESCE(pg_catalog.pg_get_userbyid(c.relowner)::text, '') IN ('postgres', 'supabase_admin')
        AND rf.has_anon IS TRUE
        AND rf.has_auth IS TRUE
        AND rf.has_svc IS TRUE
        AND c.relacl IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM pg_catalog.aclexplode(c.relacl) a WHERE a.grantee = 0::oid)
        AND NOT EXISTS (SELECT 1 FROM pg_catalog.aclexplode(c.relacl) a WHERE a.is_grantable IS TRUE)
        AND NOT EXISTS (
          SELECT 1
          FROM pg_catalog.aclexplode(c.relacl) a
          WHERE a.grantor <> c.relowner
            AND COALESCE(pg_catalog.pg_get_userbyid(a.grantor)::text, '') NOT IN ('postgres', 'supabase_admin')
        )
        AND NOT (CASE WHEN rf.has_anon THEN pg_catalog.has_table_privilege('anon'::name, c.oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER') ELSE true END)
        AND NOT (CASE WHEN rf.has_auth THEN pg_catalog.has_table_privilege('authenticated'::name, c.oid, 'INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER') ELSE true END)
        AND (CASE WHEN rf.has_svc THEN (
          pg_catalog.has_table_privilege('service_role'::name, c.oid, 'SELECT')
          AND pg_catalog.has_table_privilege('service_role'::name, c.oid, 'INSERT')
          AND pg_catalog.has_table_privilege('service_role'::name, c.oid, 'UPDATE')
          AND pg_catalog.has_table_privilege('service_role'::name, c.oid, 'DELETE')
        ) ELSE false END)
        AND (
          SELECT COUNT(DISTINCT a.privilege_type)
          FROM pg_catalog.aclexplode(c.relacl) a
          JOIN pg_catalog.pg_roles r ON r.oid = a.grantee
          WHERE r.rolname = 'service_role'
            AND a.privilege_type IN ('SELECT', 'INSERT', 'UPDATE', 'DELETE')
        ) = 4
        AND NOT EXISTS (
          SELECT 1
          FROM pg_catalog.aclexplode(c.relacl) a
          LEFT JOIN pg_catalog.pg_roles r ON r.oid = a.grantee
          WHERE a.grantee <> c.relowner AND (COALESCE(r.rolname::text, '') NOT IN ('service_role', 'authenticated') OR (r.rolname = 'authenticated' AND a.privilege_type <> 'SELECT'))
        )
    ) AS passed,
    'exists=' || (pg_catalog.to_regclass('public.website_deletion_storage_cleanups') IS NOT NULL)::text
      || ', rls=' || COALESCE((SELECT c.relrowsecurity::text FROM pg_catalog.pg_class c WHERE c.oid = pg_catalog.to_regclass('public.website_deletion_storage_cleanups')), 'missing')
      || ', owner=' || COALESCE((SELECT pg_catalog.pg_get_userbyid(c.relowner)::text FROM pg_catalog.pg_class c WHERE c.oid = pg_catalog.to_regclass('public.website_deletion_storage_cleanups')), 'missing')
      || ', relacl_null=' || COALESCE((SELECT (c.relacl IS NULL)::text FROM pg_catalog.pg_class c WHERE c.oid = pg_catalog.to_regclass('public.website_deletion_storage_cleanups')), 'missing') AS notes
  FROM role_flags rf
  UNION ALL
  SELECT
    'T02',
    'public.storage_deletion_reservations',
    'table',
    'Exists with trusted owner, RLS, strict relacl allowlist (owner + service_role DML only; no anon/authenticated/PUBLIC/grant options)',
    EXISTS (
      SELECT 1
      FROM pg_catalog.pg_class c
      WHERE c.oid = pg_catalog.to_regclass('public.storage_deletion_reservations')
        AND c.relrowsecurity IS TRUE
        AND COALESCE(pg_catalog.pg_get_userbyid(c.relowner)::text, '') IN ('postgres', 'supabase_admin')
        AND rf.has_anon IS TRUE
        AND rf.has_auth IS TRUE
        AND rf.has_svc IS TRUE
        AND c.relacl IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM pg_catalog.aclexplode(c.relacl) a WHERE a.grantee = 0::oid)
        AND NOT EXISTS (SELECT 1 FROM pg_catalog.aclexplode(c.relacl) a WHERE a.is_grantable IS TRUE)
        AND NOT EXISTS (
          SELECT 1
          FROM pg_catalog.aclexplode(c.relacl) a
          WHERE a.grantor <> c.relowner
            AND COALESCE(pg_catalog.pg_get_userbyid(a.grantor)::text, '') NOT IN ('postgres', 'supabase_admin')
        )
        AND NOT (CASE WHEN rf.has_anon THEN pg_catalog.has_table_privilege('anon'::name, c.oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER') ELSE true END)
        AND NOT (CASE WHEN rf.has_auth THEN pg_catalog.has_table_privilege('authenticated'::name, c.oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER') ELSE true END)
        AND (CASE WHEN rf.has_svc THEN (
          pg_catalog.has_table_privilege('service_role'::name, c.oid, 'SELECT')
          AND pg_catalog.has_table_privilege('service_role'::name, c.oid, 'INSERT')
          AND pg_catalog.has_table_privilege('service_role'::name, c.oid, 'UPDATE')
          AND pg_catalog.has_table_privilege('service_role'::name, c.oid, 'DELETE')
        ) ELSE false END)
        AND (
          SELECT COUNT(DISTINCT a.privilege_type)
          FROM pg_catalog.aclexplode(c.relacl) a
          JOIN pg_catalog.pg_roles r ON r.oid = a.grantee
          WHERE r.rolname = 'service_role'
            AND a.privilege_type IN ('SELECT', 'INSERT', 'UPDATE', 'DELETE')
        ) = 4
        AND NOT EXISTS (
          SELECT 1
          FROM pg_catalog.aclexplode(c.relacl) a
          LEFT JOIN pg_catalog.pg_roles r ON r.oid = a.grantee
          WHERE a.grantee <> c.relowner AND r.rolname IS DISTINCT FROM 'service_role'
        )
    ),
    'exists=' || (pg_catalog.to_regclass('public.storage_deletion_reservations') IS NOT NULL)::text
      || ', rls=' || COALESCE((SELECT c.relrowsecurity::text FROM pg_catalog.pg_class c WHERE c.oid = pg_catalog.to_regclass('public.storage_deletion_reservations')), 'missing')
      || ', owner=' || COALESCE((SELECT pg_catalog.pg_get_userbyid(c.relowner)::text FROM pg_catalog.pg_class c WHERE c.oid = pg_catalog.to_regclass('public.storage_deletion_reservations')), 'missing')
      || ', relacl_null=' || COALESCE((SELECT (c.relacl IS NULL)::text FROM pg_catalog.pg_class c WHERE c.oid = pg_catalog.to_regclass('public.storage_deletion_reservations')), 'missing')
  FROM role_flags rf
  UNION ALL
  SELECT
    'T03',
    'public.website_lifecycle_audit_logs',
    'table',
    'Prerequisite audit log table exists',
    (pg_catalog.to_regclass('public.website_lifecycle_audit_logs') IS NOT NULL),
    'exists=' || (pg_catalog.to_regclass('public.website_lifecycle_audit_logs') IS NOT NULL)::text
  UNION ALL
  SELECT
    h.item_id,
    h.sig,
    'helper_rpc',
    'Exists with trusted owner and strict proacl allowlist (owner + explicit service_role EXECUTE only; no grant options)',
    (
      pg_catalog.to_regprocedure(h.sig) IS NOT NULL
      AND NOT EXISTS (
        SELECT 1
        FROM pg_catalog.pg_proc p
        WHERE p.oid = pg_catalog.to_regprocedure(h.sig)
          AND (
      NOT (rf.has_anon IS TRUE AND rf.has_auth IS TRUE AND rf.has_svc IS TRUE)
      OR p.proacl IS NULL
      OR COALESCE(pg_catalog.pg_get_userbyid(p.proowner)::text, '') NOT IN ('postgres', 'supabase_admin')
      OR EXISTS (SELECT 1 FROM pg_catalog.aclexplode(p.proacl) a WHERE a.grantee = 0::oid)
      OR (CASE WHEN rf.has_anon THEN pg_catalog.has_function_privilege('anon'::name, p.oid, 'EXECUTE') ELSE true END)
      OR (CASE WHEN rf.has_auth THEN pg_catalog.has_function_privilege('authenticated'::name, p.oid, 'EXECUTE') ELSE true END)
      OR NOT (CASE WHEN rf.has_svc THEN pg_catalog.has_function_privilege('service_role'::name, p.oid, 'EXECUTE') ELSE false END)
      OR NOT EXISTS (
        SELECT 1
        FROM pg_catalog.aclexplode(p.proacl) a
        JOIN pg_catalog.pg_roles r ON r.oid = a.grantee
        WHERE r.rolname = 'service_role'
          AND a.privilege_type = 'EXECUTE'
      )
      OR EXISTS (
        SELECT 1
        FROM pg_catalog.aclexplode(p.proacl) a
        LEFT JOIN pg_catalog.pg_roles r ON r.oid = a.grantee
        WHERE a.grantee <> p.proowner
          AND r.rolname IS DISTINCT FROM 'service_role'
      )
      OR EXISTS (SELECT 1 FROM pg_catalog.aclexplode(p.proacl) a WHERE a.privilege_type <> 'EXECUTE')
      OR EXISTS (SELECT 1 FROM pg_catalog.aclexplode(p.proacl) a WHERE a.is_grantable IS TRUE)
      OR EXISTS (
        SELECT 1
        FROM pg_catalog.aclexplode(p.proacl) a
        WHERE a.grantor <> p.proowner
          AND COALESCE(pg_catalog.pg_get_userbyid(a.grantor)::text, '') NOT IN ('postgres', 'supabase_admin')
      )
    )
      )
    ),
    'exists=' || (pg_catalog.to_regprocedure(h.sig) IS NOT NULL)::text
      || ', owner=' || COALESCE((SELECT pg_catalog.pg_get_userbyid(p.proowner)::text FROM pg_catalog.pg_proc p WHERE p.oid = pg_catalog.to_regprocedure(h.sig)), 'missing')
      || ', proacl_null=' || COALESCE((SELECT (p.proacl IS NULL)::text FROM pg_catalog.pg_proc p WHERE p.oid = pg_catalog.to_regprocedure(h.sig)), 'missing')
  FROM (
    VALUES
      ('H01', 'public.protect_store_membership()'),
      ('H02', 'public.protect_payment_request_integrity()'),
      ('H03', 'public.protect_service_trial_invariants()'),
      ('H04', 'public.guard_reserved_storage_paths()'),
      ('H05', 'public.find_surviving_website_asset_references(text[], uuid, uuid[], uuid)'),
      ('H06', 'public.admin_verify_storage_paths_for_deletion(uuid, jsonb, uuid, uuid)'),
      ('H07', 'public.admin_record_website_storage_cleanup_result(uuid, uuid, text, integer, jsonb, text, jsonb, jsonb, uuid)'),
      ('H08', 'public.admin_get_pending_website_storage_cleanups(uuid, integer)'),
      ('H09', 'public.admin_get_website_storage_cleanup_job(uuid, uuid)')
  ) AS h(item_id, sig)
  CROSS JOIN role_flags rf
)
SELECT item_id, target_object, item_type, description, passed, notes
FROM (
  SELECT * FROM markers
  UNION ALL
  SELECT * FROM companion_objects
) AS all_items
ORDER BY item_id;

-- QUERY 4: Catalog scan for any installed functions/procedures deleting or truncating subscribed_websites
WITH routines AS (
  SELECT
    p.oid,
    n.nspname::text AS schema_name,
    p.proname::text AS function_name,
    CASE p.prokind WHEN 'f' THEN 'function' WHEN 'p' THEN 'procedure' ELSE p.prokind::text END AS routine_kind,
    l.lanname::text AS language_name,
    COALESCE(
      (
        SELECT pg_catalog.string_agg(pg_catalog.format_type(u.arg_type, NULL), ', ' ORDER BY u.ord)
        FROM pg_catalog.unnest(p.proargtypes) WITH ORDINALITY AS u(arg_type, ord)
      ),
      ''
    ) AS arg_types,
    p.prosecdef AS is_security_definer,
    pg_catalog.pg_get_userbyid(p.proowner)::text AS owner_role,
    EXISTS (
      SELECT 1
      FROM pg_catalog.unnest(COALESCE(p.proconfig, ARRAY[]::text[])) AS cfg
      WHERE cfg ~ '^search_path='
    ) AS has_search_path_config,
    (
      p.proacl IS NULL
      OR EXISTS (
        SELECT 1 FROM pg_catalog.aclexplode(p.proacl) a
        WHERE a.grantee = 0::oid AND a.privilege_type = 'EXECUTE'
      )
    ) AS exec_public,
    CASE
      WHEN EXISTS (SELECT 1 FROM pg_catalog.pg_roles r WHERE r.rolname = 'anon')
      THEN pg_catalog.has_function_privilege('anon', p.oid, 'EXECUTE')
      ELSE false
    END AS exec_anon,
    CASE
      WHEN EXISTS (SELECT 1 FROM pg_catalog.pg_roles r WHERE r.rolname = 'authenticated')
      THEN pg_catalog.has_function_privilege('authenticated', p.oid, 'EXECUTE')
      ELSE false
    END AS exec_authenticated,
    CASE
      WHEN EXISTS (SELECT 1 FROM pg_catalog.pg_roles r WHERE r.rolname = 'service_role')
      THEN pg_catalog.has_function_privilege('service_role', p.oid, 'EXECUTE')
      ELSE false
    END AS exec_service_role,
    pg_catalog.regexp_replace(COALESCE(p.prosrc, ''), E'(?:/\\*[^*]*\\*+(?:[^/*][^*]*\\*+)*/|--[^\\r\\n]*)', ' ', 'g') AS body_clean
  FROM pg_catalog.pg_proc p
  JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
  JOIN pg_catalog.pg_language l ON l.oid = p.prolang
  WHERE n.nspname NOT IN ('pg_catalog', 'information_schema', 'pg_toast')
    AND n.nspname NOT LIKE 'pg_temp_%'
    AND n.nspname NOT LIKE 'pg_toast_temp_%'
    AND p.prokind IN ('f', 'p')
    AND l.lanname NOT IN ('internal', 'c')
),
scored AS (
  SELECT
    r.*,
    (r.body_clean ~* '\mdelete\s+from\s+(?:only\s+)?(?:(?:"public"|public)\.)?(?:"subscribed_websites"|subscribed_websites\M)') AS has_direct_delete,
    (r.body_clean ~* '\mtruncate\s+(?:table\s+)?(?:only\s+)?(?:(?:"public"|public)\.)?(?:"subscribed_websites"|subscribed_websites\M)') AS has_direct_truncate,
    (r.body_clean ~* '\mexecute\M'
      AND r.body_clean ~* 'subscribed_websites'
      AND r.body_clean ~* '\m(delete|truncate)\M') AS has_dynamic_sql_match,
    (r.body_clean ~* '\madmin_permanently_delete_website\s*\(') AS calls_safe_workflow
  FROM routines r
)
SELECT
  schema_name,
  function_name,
  arg_types,
  routine_kind,
  language_name,
  is_security_definer,
  owner_role,
  has_search_path_config,
  exec_public,
  exec_anon,
  exec_authenticated,
  exec_service_role,
  has_direct_delete,
  has_direct_truncate,
  has_dynamic_sql_match,
  calls_safe_workflow,
  CASE
    WHEN schema_name = 'public' AND function_name = 'admin_permanently_delete_website' AND arg_types = 'uuid, uuid, text, text'
      THEN 'EXPECTED_SAFE_WORKFLOW'
    WHEN schema_name = 'public' AND function_name = 'admin_delete_subscribed_website'
      THEN 'LEGACY_FUNCTION_CHECKED_IN_SECTION_B'
    WHEN (has_direct_delete OR has_direct_truncate) AND NOT calls_safe_workflow
      THEN 'DIRECT_DELETE_BYPASS_FOUND'
    WHEN (has_direct_delete OR has_direct_truncate) AND calls_safe_workflow
      THEN 'DUAL_PATH_MANUAL_REVIEW'
    WHEN has_dynamic_sql_match
      THEN 'DYNAMIC_SQL_MANUAL_REVIEW'
    ELSE 'OTHER'
  END AS classification
FROM scored
WHERE has_direct_delete OR has_direct_truncate OR has_dynamic_sql_match
ORDER BY classification, schema_name, function_name, arg_types;

-- QUERY 5: Foreign keys on/referencing public.subscribed_websites and public.products, plus relevant triggers
SELECT
  'FK' AS object_type,
  sn.nspname || '.' || sc.relname AS source_table,
  con.conname::text AS object_name,
  COALESCE(
    (
      SELECT pg_catalog.string_agg(a.attname::text, ', ' ORDER BY u.ord)
      FROM pg_catalog.unnest(con.conkey) WITH ORDINALITY AS u(attnum, ord)
      JOIN pg_catalog.pg_attribute a ON a.attrelid = con.conrelid AND a.attnum = u.attnum
    ),
    ''
  ) AS source_columns,
  rn.nspname || '.' || rc.relname AS target_table,
  COALESCE(
    (
      SELECT pg_catalog.string_agg(a.attname::text, ', ' ORDER BY u.ord)
      FROM pg_catalog.unnest(con.confkey) WITH ORDINALITY AS u(attnum, ord)
      JOIN pg_catalog.pg_attribute a ON a.attrelid = con.confrelid AND a.attnum = u.attnum
    ),
    ''
  ) AS target_columns,
  CASE con.confdeltype
    WHEN 'a' THEN 'NO ACTION'
    WHEN 'r' THEN 'RESTRICT'
    WHEN 'c' THEN 'CASCADE'
    WHEN 'n' THEN 'SET NULL'
    WHEN 'd' THEN 'SET DEFAULT'
    ELSE con.confdeltype::text
  END AS delete_action,
  CASE con.confupdtype
    WHEN 'a' THEN 'NO ACTION'
    WHEN 'r' THEN 'RESTRICT'
    WHEN 'c' THEN 'CASCADE'
    WHEN 'n' THEN 'SET NULL'
    WHEN 'd' THEN 'SET DEFAULT'
    ELSE con.confupdtype::text
  END AS update_action,
  con.convalidated AS is_validated,
  con.condeferrable AS is_deferrable,
  pg_catalog.pg_get_constraintdef(con.oid)::text AS definition_summary
FROM pg_catalog.pg_constraint con
JOIN pg_catalog.pg_class sc ON sc.oid = con.conrelid
JOIN pg_catalog.pg_namespace sn ON sn.oid = sc.relnamespace
JOIN pg_catalog.pg_class rc ON rc.oid = con.confrelid
JOIN pg_catalog.pg_namespace rn ON rn.oid = rc.relnamespace
WHERE con.contype = 'f'
  AND (
    (sn.nspname = 'public' AND sc.relname = 'products')
    OR (rn.nspname = 'public' AND rc.relname = 'subscribed_websites')
    OR (sn.nspname = 'public' AND sc.relname = 'subscribed_websites')
    OR (rn.nspname = 'public' AND rc.relname = 'products')
  )
UNION ALL
SELECT
  'TRIGGER' AS object_type,
  tn.nspname || '.' || tc.relname AS source_table,
  t.tgname::text AS object_name,
  CASE t.tgenabled
    WHEN 'O' THEN 'enabled_origin'
    WHEN 'A' THEN 'enabled_always'
    WHEN 'R' THEN 'enabled_replica'
    WHEN 'D' THEN 'disabled'
    ELSE t.tgenabled::text
  END AS source_columns,
  pn.nspname || '.' || p.proname AS target_table,
  CASE WHEN p.prosecdef THEN 'SECURITY DEFINER' ELSE 'SECURITY INVOKER' END AS target_columns,
  'N/A' AS delete_action,
  'N/A' AS update_action,
  (t.tgenabled <> 'D') AS is_validated,
  t.tgdeferrable AS is_deferrable,
  pg_catalog.pg_get_triggerdef(t.oid)::text AS definition_summary
FROM pg_catalog.pg_trigger t
JOIN pg_catalog.pg_class tc ON tc.oid = t.tgrelid
JOIN pg_catalog.pg_namespace tn ON tn.oid = tc.relnamespace
JOIN pg_catalog.pg_proc p ON p.oid = t.tgfoid
JOIN pg_catalog.pg_namespace pn ON pn.oid = p.pronamespace
WHERE NOT t.tgisinternal
  AND tn.nspname = 'public'
  AND tc.relname IN ('products', 'subscribed_websites')
ORDER BY object_type, source_table, object_name;

-- QUERY 6: Products with website_id IS NULL grouped by store (safe UUIDs and counts only)
WITH sw_base AS (
  SELECT
    sw.id AS website_id,
    sw.store_id AS sw_store_id,
    sw.user_id AS sw_user_id,
    (
      COALESCE(sw.deployment_status, '') = 'live'
      AND COALESCE(pg_catalog.to_jsonb(sw) ->> 'payment_status', '') = 'paid'
      AND COALESCE(sw.status, '') = 'active'
      AND sw.current_period_end IS NOT NULL
      AND sw.current_period_end > pg_catalog.now()
    ) AS is_live_paid,
    CASE WHEN pg_catalog.jsonb_typeof(sw.config) = 'object' THEN sw.config ELSE '{}'::jsonb END AS cfg
  FROM public.subscribed_websites sw
),
site_refs AS (
  SELECT sb.website_id, sb.sw_store_id, sb.sw_user_id, sb.is_live_paid,
         pg_catalog.lower(COALESCE(NULLIF(pg_catalog.btrim(elem ->> 'productId'), ''), pg_catalog.btrim(elem ->> 'id'), '')) AS product_id_lower,
         'live_catalog'::text AS ref_kind
  FROM sw_base sb
  CROSS JOIN LATERAL pg_catalog.jsonb_array_elements(
    CASE WHEN pg_catalog.jsonb_typeof(sb.cfg -> 'servicesOrProducts') = 'array' THEN sb.cfg -> 'servicesOrProducts' ELSE '[]'::jsonb END
  ) AS elem
  WHERE pg_catalog.jsonb_typeof(elem) = 'object'
  UNION ALL
  SELECT sb.website_id, sb.sw_store_id, sb.sw_user_id, sb.is_live_paid,
         pg_catalog.lower(COALESCE(NULLIF(pg_catalog.btrim(elem ->> 'productId'), ''), pg_catalog.btrim(elem ->> 'id'), '')) AS product_id_lower,
         'live_catalog'::text AS ref_kind
  FROM sw_base sb
  CROSS JOIN LATERAL pg_catalog.jsonb_array_elements(
    CASE WHEN pg_catalog.jsonb_typeof(sb.cfg -> 'items') = 'array' THEN sb.cfg -> 'items' ELSE '[]'::jsonb END
  ) AS elem
  WHERE pg_catalog.jsonb_typeof(elem) = 'object'
  UNION ALL
  SELECT sb.website_id, sb.sw_store_id, sb.sw_user_id, sb.is_live_paid,
         pg_catalog.lower(COALESCE(NULLIF(pg_catalog.btrim(elem ->> 'productId'), ''), pg_catalog.btrim(elem ->> 'id'), '')) AS product_id_lower,
         'draft_catalog'::text AS ref_kind
  FROM sw_base sb
  CROSS JOIN LATERAL pg_catalog.jsonb_array_elements(
    CASE WHEN pg_catalog.jsonb_typeof(sb.cfg -> 'draft' -> 'servicesOrProducts') = 'array' THEN sb.cfg -> 'draft' -> 'servicesOrProducts' ELSE '[]'::jsonb END
  ) AS elem
  WHERE pg_catalog.jsonb_typeof(elem) = 'object'
  UNION ALL
  SELECT sb.website_id, sb.sw_store_id, sb.sw_user_id, sb.is_live_paid,
         pg_catalog.lower(COALESCE(NULLIF(pg_catalog.btrim(elem ->> 'productId'), ''), pg_catalog.btrim(elem ->> 'id'), '')) AS product_id_lower,
         'draft_catalog'::text AS ref_kind
  FROM sw_base sb
  CROSS JOIN LATERAL pg_catalog.jsonb_array_elements(
    CASE WHEN pg_catalog.jsonb_typeof(sb.cfg -> 'draft' -> 'items') = 'array' THEN sb.cfg -> 'draft' -> 'items' ELSE '[]'::jsonb END
  ) AS elem
  WHERE pg_catalog.jsonb_typeof(elem) = 'object'
  UNION ALL
  SELECT sb.website_id, sb.sw_store_id, sb.sw_user_id, sb.is_live_paid,
         pg_catalog.lower(pg_catalog.btrim(kv.key)) AS product_id_lower,
         CASE
           WHEN pg_catalog.jsonb_typeof(kv.value) = 'object'
                AND pg_catalog.lower(COALESCE(kv.value ->> 'isVisible', 'true')) = 'false'
           THEN 'meta_hidden'::text
           ELSE 'meta_visible'::text
         END AS ref_kind
  FROM sw_base sb
  CROSS JOIN LATERAL pg_catalog.jsonb_each(
    CASE WHEN pg_catalog.jsonb_typeof(sb.cfg -> 'productCatalogMeta') = 'object' THEN sb.cfg -> 'productCatalogMeta' ELSE '{}'::jsonb END
  ) AS kv(key, value)
  UNION ALL
  SELECT sb.website_id, sb.sw_store_id, sb.sw_user_id, sb.is_live_paid,
         pg_catalog.lower(pg_catalog.btrim(kv.key)) AS product_id_lower,
         CASE
           WHEN pg_catalog.jsonb_typeof(kv.value) = 'object'
                AND pg_catalog.lower(COALESCE(kv.value ->> 'isVisible', 'true')) = 'false'
           THEN 'meta_hidden'::text
           ELSE 'meta_visible'::text
         END AS ref_kind
  FROM sw_base sb
  CROSS JOIN LATERAL pg_catalog.jsonb_each(
    CASE WHEN pg_catalog.jsonb_typeof(sb.cfg -> 'draft' -> 'productCatalogMeta') = 'object' THEN sb.cfg -> 'draft' -> 'productCatalogMeta' ELSE '{}'::jsonb END
  ) AS kv(key, value)
),
clean_refs AS (
  SELECT * FROM site_refs WHERE product_id_lower <> ''
),
prod_enriched AS (
  SELECT
    p.id AS product_id,
    p.store_id,
    (s.id IS NOT NULL) AS store_exists,
    s.owner_id AS store_owner_id,
    p.website_id,
    COALESCE(NULLIF(pg_catalog.lower(pg_catalog.btrim(pg_catalog.to_jsonb(p) ->> 'status')), ''), 'null_or_empty') AS status_norm,
    CASE pg_catalog.lower(pg_catalog.btrim(COALESCE(pg_catalog.to_jsonb(p) ->> 'is_visible', '')))
      WHEN 'true' THEN 'true'
      WHEN 'false' THEN 'false'
      ELSE 'null_or_missing'
    END AS is_visible_state,
    EXISTS (
      SELECT 1
      FROM pg_catalog.regexp_split_to_table(COALESCE(pg_catalog.to_jsonb(p) ->> 'category', ''), '\s*,\s*') AS tok(val)
      WHERE pg_catalog.btrim(tok.val) <> ''
        AND pg_catalog.lower(pg_catalog.btrim(tok.val)) NOT IN ('uncategorized', 'general')
    ) AS has_non_generic_category_text,
    p.created_at
  FROM public.products p
  LEFT JOIN public.stores s ON s.id = p.store_id
),
null_classified AS (
  SELECT
    pe.product_id,
    pe.store_id,
    pe.status_norm,
    pe.is_visible_state,
    pe.has_non_generic_category_text,
    pe.created_at,
    COUNT(DISTINCT cr.website_id) FILTER (
      WHERE (cr.sw_store_id = pe.store_id OR (cr.sw_store_id IS NULL AND pe.store_owner_id IS NOT NULL AND cr.sw_user_id = pe.store_owner_id))
        AND cr.ref_kind = 'live_catalog'
    ) AS same_live_refs,
    COUNT(DISTINCT cr.website_id) FILTER (
      WHERE (cr.sw_store_id = pe.store_id OR (cr.sw_store_id IS NULL AND pe.store_owner_id IS NOT NULL AND cr.sw_user_id = pe.store_owner_id))
        AND cr.ref_kind IN ('draft_catalog', 'meta_visible', 'meta_hidden')
    ) AS same_draft_or_meta_refs,
    COUNT(DISTINCT cr.website_id) FILTER (
      WHERE cr.website_id IS NOT NULL AND NOT COALESCE((cr.sw_store_id = pe.store_id OR (cr.sw_store_id IS NULL AND pe.store_owner_id IS NOT NULL AND cr.sw_user_id = pe.store_owner_id)), false)
    ) AS cross_store_refs
  FROM prod_enriched pe
  LEFT JOIN clean_refs cr ON cr.product_id_lower = pg_catalog.lower(pe.product_id::text)
  WHERE pe.website_id IS NULL
  GROUP BY pe.product_id, pe.store_id, pe.store_owner_id, pe.status_norm, pe.is_visible_state, pe.has_non_generic_category_text, pe.created_at
),
store_site_counts AS (
  SELECT
    s.id AS store_id,
    COUNT(DISTINCT sb.website_id) AS surviving_websites_count,
    COUNT(DISTINCT sb.website_id) FILTER (WHERE sb.is_live_paid) AS live_websites_count
  FROM public.stores s
  LEFT JOIN sw_base sb
    ON sb.sw_store_id = s.id
    OR (sb.sw_store_id IS NULL AND s.owner_id IS NOT NULL AND sb.sw_user_id = s.owner_id)
  GROUP BY s.id
)
SELECT
  row_type,
  store_id_label,
  store_exists,
  surviving_websites_count,
  live_websites_count,
  total_products,
  bound_website_products,
  null_website_products,
  null_ref_live_catalog,
  null_ref_draft_or_meta_only,
  null_unreferenced,
  null_cross_store_ref,
  null_active_visible_unreferenced,
  null_with_non_generic_category_text,
  min_null_created_at,
  max_null_created_at
FROM (
  SELECT
    1 AS sg,
    'STORE'::text AS row_type,
    COALESCE(pe.store_id::text, 'NULL_STORE_ID') AS store_id_label,
    BOOL_OR(pe.store_exists) AS store_exists,
    COALESCE(MAX(ssc.surviving_websites_count), 0)::bigint AS surviving_websites_count,
    COALESCE(MAX(ssc.live_websites_count), 0)::bigint AS live_websites_count,
    COUNT(*)::bigint AS total_products,
    COUNT(*) FILTER (WHERE pe.website_id IS NOT NULL)::bigint AS bound_website_products,
    COUNT(*) FILTER (WHERE pe.website_id IS NULL)::bigint AS null_website_products,
    COUNT(*) FILTER (WHERE nc.cross_store_refs = 0 AND nc.same_live_refs > 0)::bigint AS null_ref_live_catalog,
    COUNT(*) FILTER (WHERE nc.cross_store_refs = 0 AND nc.same_live_refs = 0 AND nc.same_draft_or_meta_refs > 0)::bigint AS null_ref_draft_or_meta_only,
    COUNT(*) FILTER (WHERE nc.cross_store_refs = 0 AND nc.same_live_refs = 0 AND nc.same_draft_or_meta_refs = 0)::bigint AS null_unreferenced,
    COUNT(*) FILTER (WHERE nc.cross_store_refs > 0)::bigint AS null_cross_store_ref,
    COUNT(*) FILTER (
      WHERE nc.cross_store_refs = 0
        AND nc.same_live_refs = 0
        AND nc.same_draft_or_meta_refs = 0
        AND nc.status_norm = 'active'
        AND nc.is_visible_state = 'true'
    )::bigint AS null_active_visible_unreferenced,
    COUNT(*) FILTER (WHERE nc.has_non_generic_category_text)::bigint AS null_with_non_generic_category_text,
    MIN(nc.created_at) AS min_null_created_at,
    MAX(nc.created_at) AS max_null_created_at
  FROM prod_enriched pe
  LEFT JOIN null_classified nc ON nc.product_id = pe.product_id
  LEFT JOIN store_site_counts ssc ON ssc.store_id = pe.store_id
  GROUP BY pe.store_id
  HAVING COUNT(*) FILTER (WHERE pe.website_id IS NULL) > 0
  UNION ALL
  SELECT
    2 AS sg,
    'TOTAL_ALL_STORES'::text AS row_type,
    'ALL'::text AS store_id_label,
    NULL::boolean AS store_exists,
    (SELECT COUNT(*)::bigint FROM sw_base) AS surviving_websites_count,
    (SELECT COUNT(*) FILTER (WHERE is_live_paid)::bigint FROM sw_base) AS live_websites_count,
    COUNT(*)::bigint AS total_products,
    COUNT(*) FILTER (WHERE pe.website_id IS NOT NULL)::bigint AS bound_website_products,
    COUNT(*) FILTER (WHERE pe.website_id IS NULL)::bigint AS null_website_products,
    COUNT(*) FILTER (WHERE nc.cross_store_refs = 0 AND nc.same_live_refs > 0)::bigint AS null_ref_live_catalog,
    COUNT(*) FILTER (WHERE nc.cross_store_refs = 0 AND nc.same_live_refs = 0 AND nc.same_draft_or_meta_refs > 0)::bigint AS null_ref_draft_or_meta_only,
    COUNT(*) FILTER (WHERE nc.cross_store_refs = 0 AND nc.same_live_refs = 0 AND nc.same_draft_or_meta_refs = 0)::bigint AS null_unreferenced,
    COUNT(*) FILTER (WHERE nc.cross_store_refs > 0)::bigint AS null_cross_store_ref,
    COUNT(*) FILTER (
      WHERE nc.cross_store_refs = 0
        AND nc.same_live_refs = 0
        AND nc.same_draft_or_meta_refs = 0
        AND nc.status_norm = 'active'
        AND nc.is_visible_state = 'true'
    )::bigint AS null_active_visible_unreferenced,
    COUNT(*) FILTER (WHERE nc.has_non_generic_category_text)::bigint AS null_with_non_generic_category_text,
    MIN(nc.created_at) AS min_null_created_at,
    MAX(nc.created_at) AS max_null_created_at
  FROM prod_enriched pe
  LEFT JOIN null_classified nc ON nc.product_id = pe.product_id
) AS grouped
ORDER BY sg, null_website_products DESC, store_id_label;

-- QUERY 7: Product status and is_visible distribution (aggregate counts only, zero PII)
WITH sw_base AS (
  SELECT
    sw.id AS website_id,
    sw.store_id AS sw_store_id,
    sw.user_id AS sw_user_id,
    CASE WHEN pg_catalog.jsonb_typeof(sw.config) = 'object' THEN sw.config ELSE '{}'::jsonb END AS cfg
  FROM public.subscribed_websites sw
),
clean_refs AS (
  SELECT * FROM (
    SELECT sb.website_id, sb.sw_store_id, sb.sw_user_id,
           pg_catalog.lower(COALESCE(NULLIF(pg_catalog.btrim(elem ->> 'productId'), ''), pg_catalog.btrim(elem ->> 'id'), '')) AS product_id_lower,
           'live_catalog'::text AS ref_kind
    FROM sw_base sb
    CROSS JOIN LATERAL pg_catalog.jsonb_array_elements(
      CASE WHEN pg_catalog.jsonb_typeof(sb.cfg -> 'servicesOrProducts') = 'array' THEN sb.cfg -> 'servicesOrProducts' ELSE '[]'::jsonb END
    ) AS elem
    WHERE pg_catalog.jsonb_typeof(elem) = 'object'
    UNION ALL
    SELECT sb.website_id, sb.sw_store_id, sb.sw_user_id,
           pg_catalog.lower(COALESCE(NULLIF(pg_catalog.btrim(elem ->> 'productId'), ''), pg_catalog.btrim(elem ->> 'id'), '')) AS product_id_lower,
           'live_catalog'::text AS ref_kind
    FROM sw_base sb
    CROSS JOIN LATERAL pg_catalog.jsonb_array_elements(
      CASE WHEN pg_catalog.jsonb_typeof(sb.cfg -> 'items') = 'array' THEN sb.cfg -> 'items' ELSE '[]'::jsonb END
    ) AS elem
    WHERE pg_catalog.jsonb_typeof(elem) = 'object'
    UNION ALL
    SELECT sb.website_id, sb.sw_store_id, sb.sw_user_id,
           pg_catalog.lower(COALESCE(NULLIF(pg_catalog.btrim(elem ->> 'productId'), ''), pg_catalog.btrim(elem ->> 'id'), '')) AS product_id_lower,
           'draft_or_meta'::text AS ref_kind
    FROM sw_base sb
    CROSS JOIN LATERAL pg_catalog.jsonb_array_elements(
      CASE WHEN pg_catalog.jsonb_typeof(sb.cfg -> 'draft' -> 'servicesOrProducts') = 'array' THEN sb.cfg -> 'draft' -> 'servicesOrProducts' ELSE '[]'::jsonb END
    ) AS elem
    WHERE pg_catalog.jsonb_typeof(elem) = 'object'
    UNION ALL
    SELECT sb.website_id, sb.sw_store_id, sb.sw_user_id,
           pg_catalog.lower(COALESCE(NULLIF(pg_catalog.btrim(elem ->> 'productId'), ''), pg_catalog.btrim(elem ->> 'id'), '')) AS product_id_lower,
           'draft_or_meta'::text AS ref_kind
    FROM sw_base sb
    CROSS JOIN LATERAL pg_catalog.jsonb_array_elements(
      CASE WHEN pg_catalog.jsonb_typeof(sb.cfg -> 'draft' -> 'items') = 'array' THEN sb.cfg -> 'draft' -> 'items' ELSE '[]'::jsonb END
    ) AS elem
    WHERE pg_catalog.jsonb_typeof(elem) = 'object'
    UNION ALL
    SELECT sb.website_id, sb.sw_store_id, sb.sw_user_id,
           pg_catalog.lower(pg_catalog.btrim(kv.key)) AS product_id_lower,
           'draft_or_meta'::text AS ref_kind
    FROM sw_base sb
    CROSS JOIN LATERAL pg_catalog.jsonb_each(
      CASE WHEN pg_catalog.jsonb_typeof(sb.cfg -> 'productCatalogMeta') = 'object' THEN sb.cfg -> 'productCatalogMeta' ELSE '{}'::jsonb END
    ) AS kv(key, value)
    UNION ALL
    SELECT sb.website_id, sb.sw_store_id, sb.sw_user_id,
           pg_catalog.lower(pg_catalog.btrim(kv.key)) AS product_id_lower,
           'draft_or_meta'::text AS ref_kind
    FROM sw_base sb
    CROSS JOIN LATERAL pg_catalog.jsonb_each(
      CASE WHEN pg_catalog.jsonb_typeof(sb.cfg -> 'draft' -> 'productCatalogMeta') = 'object' THEN sb.cfg -> 'draft' -> 'productCatalogMeta' ELSE '{}'::jsonb END
    ) AS kv(key, value)
  ) AS raw_refs
  WHERE product_id_lower <> ''
),
prod_dims AS (
  SELECT
    p.id AS product_id,
    CASE WHEN p.website_id IS NULL THEN 'NULL_WEBSITE_ID' ELSE 'BOUND_WEBSITE_ID' END AS website_scope,
    COALESCE(NULLIF(pg_catalog.lower(pg_catalog.btrim(pg_catalog.to_jsonb(p) ->> 'status')), ''), 'null_or_empty') AS status_value,
    CASE pg_catalog.lower(pg_catalog.btrim(COALESCE(pg_catalog.to_jsonb(p) ->> 'is_visible', '')))
      WHEN 'true' THEN 'true'
      WHEN 'false' THEN 'false'
      ELSE 'null_or_missing'
    END AS is_visible_state,
    CASE
      WHEN p.website_id IS NOT NULL THEN 'BOUND_TO_WEBSITE'
      WHEN COUNT(DISTINCT cr.website_id) FILTER (
        WHERE cr.website_id IS NOT NULL AND NOT COALESCE((cr.sw_store_id = p.store_id OR (cr.sw_store_id IS NULL AND s.owner_id IS NOT NULL AND cr.sw_user_id = s.owner_id)), false)
      ) > 0 THEN 'CROSS_STORE_REFERENCE_ANOMALY'
      WHEN COUNT(DISTINCT cr.website_id) FILTER (
        WHERE (cr.sw_store_id = p.store_id OR (cr.sw_store_id IS NULL AND s.owner_id IS NOT NULL AND cr.sw_user_id = s.owner_id))
          AND cr.ref_kind = 'live_catalog'
      ) > 0 THEN 'REFERENCED_LIVE_CATALOG'
      WHEN COUNT(DISTINCT cr.website_id) FILTER (
        WHERE (cr.sw_store_id = p.store_id OR (cr.sw_store_id IS NULL AND s.owner_id IS NOT NULL AND cr.sw_user_id = s.owner_id))
          AND cr.ref_kind = 'draft_or_meta'
      ) > 0 THEN 'REFERENCED_DRAFT_OR_META_ONLY'
      ELSE 'UNREFERENCED_IN_SURVIVING_WEBSITES'
    END AS reference_classification
  FROM public.products p
  LEFT JOIN public.stores s ON s.id = p.store_id
  LEFT JOIN clean_refs cr ON p.website_id IS NULL AND cr.product_id_lower = pg_catalog.lower(p.id::text)
  GROUP BY p.id, p.store_id, p.website_id, s.owner_id
)
SELECT
  website_scope,
  reference_classification,
  status_value,
  is_visible_state,
  COUNT(*)::bigint AS product_count
FROM prod_dims
GROUP BY website_scope, reference_classification, status_value, is_visible_state
ORDER BY website_scope, reference_classification, status_value, is_visible_state;

-- QUERY 8: Safe-identifier review list for products with website_id IS NULL (UUIDs and flags only; zero PII)
WITH sw_base AS (
  SELECT
    sw.id AS website_id,
    sw.store_id AS sw_store_id,
    sw.user_id AS sw_user_id,
    (
      COALESCE(sw.deployment_status, '') = 'live'
      AND COALESCE(pg_catalog.to_jsonb(sw) ->> 'payment_status', '') = 'paid'
      AND COALESCE(sw.status, '') = 'active'
      AND sw.current_period_end IS NOT NULL
      AND sw.current_period_end > pg_catalog.now()
    ) AS is_live_paid,
    CASE WHEN pg_catalog.jsonb_typeof(sw.config) = 'object' THEN sw.config ELSE '{}'::jsonb END AS cfg
  FROM public.subscribed_websites sw
),
clean_refs AS (
  SELECT * FROM (
    SELECT sb.website_id, sb.sw_store_id, sb.sw_user_id, sb.is_live_paid,
           pg_catalog.lower(COALESCE(NULLIF(pg_catalog.btrim(elem ->> 'productId'), ''), pg_catalog.btrim(elem ->> 'id'), '')) AS product_id_lower,
           'live_catalog'::text AS ref_kind
    FROM sw_base sb
    CROSS JOIN LATERAL pg_catalog.jsonb_array_elements(
      CASE WHEN pg_catalog.jsonb_typeof(sb.cfg -> 'servicesOrProducts') = 'array' THEN sb.cfg -> 'servicesOrProducts' ELSE '[]'::jsonb END
    ) AS elem
    WHERE pg_catalog.jsonb_typeof(elem) = 'object'
    UNION ALL
    SELECT sb.website_id, sb.sw_store_id, sb.sw_user_id, sb.is_live_paid,
           pg_catalog.lower(COALESCE(NULLIF(pg_catalog.btrim(elem ->> 'productId'), ''), pg_catalog.btrim(elem ->> 'id'), '')) AS product_id_lower,
           'live_catalog'::text AS ref_kind
    FROM sw_base sb
    CROSS JOIN LATERAL pg_catalog.jsonb_array_elements(
      CASE WHEN pg_catalog.jsonb_typeof(sb.cfg -> 'items') = 'array' THEN sb.cfg -> 'items' ELSE '[]'::jsonb END
    ) AS elem
    WHERE pg_catalog.jsonb_typeof(elem) = 'object'
    UNION ALL
    SELECT sb.website_id, sb.sw_store_id, sb.sw_user_id, sb.is_live_paid,
           pg_catalog.lower(COALESCE(NULLIF(pg_catalog.btrim(elem ->> 'productId'), ''), pg_catalog.btrim(elem ->> 'id'), '')) AS product_id_lower,
           'draft_catalog'::text AS ref_kind
    FROM sw_base sb
    CROSS JOIN LATERAL pg_catalog.jsonb_array_elements(
      CASE WHEN pg_catalog.jsonb_typeof(sb.cfg -> 'draft' -> 'servicesOrProducts') = 'array' THEN sb.cfg -> 'draft' -> 'servicesOrProducts' ELSE '[]'::jsonb END
    ) AS elem
    WHERE pg_catalog.jsonb_typeof(elem) = 'object'
    UNION ALL
    SELECT sb.website_id, sb.sw_store_id, sb.sw_user_id, sb.is_live_paid,
           pg_catalog.lower(COALESCE(NULLIF(pg_catalog.btrim(elem ->> 'productId'), ''), pg_catalog.btrim(elem ->> 'id'), '')) AS product_id_lower,
           'draft_catalog'::text AS ref_kind
    FROM sw_base sb
    CROSS JOIN LATERAL pg_catalog.jsonb_array_elements(
      CASE WHEN pg_catalog.jsonb_typeof(sb.cfg -> 'draft' -> 'items') = 'array' THEN sb.cfg -> 'draft' -> 'items' ELSE '[]'::jsonb END
    ) AS elem
    WHERE pg_catalog.jsonb_typeof(elem) = 'object'
    UNION ALL
    SELECT sb.website_id, sb.sw_store_id, sb.sw_user_id, sb.is_live_paid,
           pg_catalog.lower(pg_catalog.btrim(kv.key)) AS product_id_lower,
           CASE
             WHEN pg_catalog.jsonb_typeof(kv.value) = 'object'
                  AND pg_catalog.lower(COALESCE(kv.value ->> 'isVisible', 'true')) = 'false'
             THEN 'meta_hidden'::text
             ELSE 'meta_visible'::text
           END AS ref_kind
    FROM sw_base sb
    CROSS JOIN LATERAL pg_catalog.jsonb_each(
      CASE WHEN pg_catalog.jsonb_typeof(sb.cfg -> 'productCatalogMeta') = 'object' THEN sb.cfg -> 'productCatalogMeta' ELSE '{}'::jsonb END
    ) AS kv(key, value)
    UNION ALL
    SELECT sb.website_id, sb.sw_store_id, sb.sw_user_id, sb.is_live_paid,
           pg_catalog.lower(pg_catalog.btrim(kv.key)) AS product_id_lower,
           CASE
             WHEN pg_catalog.jsonb_typeof(kv.value) = 'object'
                  AND pg_catalog.lower(COALESCE(kv.value ->> 'isVisible', 'true')) = 'false'
             THEN 'meta_hidden'::text
             ELSE 'meta_visible'::text
           END AS ref_kind
    FROM sw_base sb
    CROSS JOIN LATERAL pg_catalog.jsonb_each(
      CASE WHEN pg_catalog.jsonb_typeof(sb.cfg -> 'draft' -> 'productCatalogMeta') = 'object' THEN sb.cfg -> 'draft' -> 'productCatalogMeta' ELSE '{}'::jsonb END
    ) AS kv(key, value)
  ) AS raw_refs
  WHERE product_id_lower <> ''
),
store_site_counts AS (
  SELECT
    s.id AS store_id,
    COUNT(DISTINCT sb.website_id) AS surviving_websites_count
  FROM public.stores s
  LEFT JOIN sw_base sb
    ON sb.sw_store_id = s.id
    OR (sb.sw_store_id IS NULL AND s.owner_id IS NOT NULL AND sb.sw_user_id = s.owner_id)
  GROUP BY s.id
),
scored AS (
  SELECT
    p.id AS product_id,
    p.store_id,
    COALESCE(NULLIF(pg_catalog.lower(pg_catalog.btrim(pg_catalog.to_jsonb(p) ->> 'status')), ''), 'null_or_empty') AS status_value,
    CASE pg_catalog.lower(pg_catalog.btrim(COALESCE(pg_catalog.to_jsonb(p) ->> 'is_visible', '')))
      WHEN 'true' THEN 'true'
      WHEN 'false' THEN 'false'
      ELSE 'null_or_missing'
    END AS is_visible_state,
    EXISTS (
      SELECT 1
      FROM pg_catalog.regexp_split_to_table(COALESCE(pg_catalog.to_jsonb(p) ->> 'category', ''), '\s*,\s*') AS tok(val)
      WHERE pg_catalog.btrim(tok.val) <> ''
        AND pg_catalog.lower(pg_catalog.btrim(tok.val)) NOT IN ('uncategorized', 'general')
    ) AS has_non_generic_category_text,
    COALESCE(ssc.surviving_websites_count, 0)::bigint AS store_surviving_websites,
    COUNT(DISTINCT cr.website_id) FILTER (
      WHERE (cr.sw_store_id = p.store_id OR (cr.sw_store_id IS NULL AND s.owner_id IS NOT NULL AND cr.sw_user_id = s.owner_id))
        AND cr.ref_kind = 'live_catalog'
    )::bigint AS ref_same_store_live_catalog_sites,
    COUNT(DISTINCT cr.website_id) FILTER (
      WHERE (cr.sw_store_id = p.store_id OR (cr.sw_store_id IS NULL AND s.owner_id IS NOT NULL AND cr.sw_user_id = s.owner_id))
        AND cr.ref_kind = 'live_catalog'
        AND cr.is_live_paid
    )::bigint AS ref_same_store_live_paid_sites,
    COUNT(DISTINCT cr.website_id) FILTER (
      WHERE (cr.sw_store_id = p.store_id OR (cr.sw_store_id IS NULL AND s.owner_id IS NOT NULL AND cr.sw_user_id = s.owner_id))
        AND cr.ref_kind = 'draft_catalog'
    )::bigint AS ref_same_store_draft_catalog_sites,
    COUNT(DISTINCT cr.website_id) FILTER (
      WHERE (cr.sw_store_id = p.store_id OR (cr.sw_store_id IS NULL AND s.owner_id IS NOT NULL AND cr.sw_user_id = s.owner_id))
        AND cr.ref_kind = 'meta_visible'
    )::bigint AS ref_same_store_meta_visible_sites,
    COUNT(DISTINCT cr.website_id) FILTER (
      WHERE (cr.sw_store_id = p.store_id OR (cr.sw_store_id IS NULL AND s.owner_id IS NOT NULL AND cr.sw_user_id = s.owner_id))
        AND cr.ref_kind = 'meta_hidden'
    )::bigint AS ref_same_store_meta_hidden_sites,
    COUNT(DISTINCT cr.website_id) FILTER (
      WHERE cr.website_id IS NOT NULL AND NOT COALESCE((cr.sw_store_id = p.store_id OR (cr.sw_store_id IS NULL AND s.owner_id IS NOT NULL AND cr.sw_user_id = s.owner_id)), false)
    )::bigint AS ref_cross_store_sites,
    p.created_at
  FROM public.products p
  LEFT JOIN public.stores s ON s.id = p.store_id
  LEFT JOIN store_site_counts ssc ON ssc.store_id = p.store_id
  LEFT JOIN clean_refs cr ON cr.product_id_lower = pg_catalog.lower(p.id::text)
  WHERE p.website_id IS NULL
  GROUP BY p.id, p.store_id, s.owner_id, ssc.surviving_websites_count, p.created_at
)
SELECT
  product_id,
  store_id,
  status_value,
  is_visible_state,
  has_non_generic_category_text,
  store_surviving_websites,
  ref_same_store_live_catalog_sites,
  ref_same_store_live_paid_sites,
  ref_same_store_draft_catalog_sites,
  ref_same_store_meta_visible_sites,
  ref_same_store_meta_hidden_sites,
  ref_cross_store_sites,
  CASE
    WHEN ref_cross_store_sites > 0 THEN 'CROSS_STORE_REFERENCE_ANOMALY'
    WHEN ref_same_store_live_catalog_sites > 0 THEN 'REFERENCED_LIVE_CATALOG'
    WHEN (ref_same_store_draft_catalog_sites + ref_same_store_meta_visible_sites + ref_same_store_meta_hidden_sites) > 0
      THEN 'REFERENCED_DRAFT_OR_META_ONLY'
    ELSE 'UNREFERENCED_IN_SURVIVING_WEBSITES'
  END AS classification,
  CASE
    WHEN has_non_generic_category_text
      THEN '20261217 backfill will link to store-level (website_id=NULL) category if not yet applied'
    ELSE 'Skipped by 20261217 legacy text backfill (empty/generic category)'
  END AS backfill_impact_note,
  created_at
FROM scored
ORDER BY
  CASE
    WHEN ref_cross_store_sites > 0 THEN 1
    WHEN (ref_same_store_live_catalog_sites + ref_same_store_draft_catalog_sites + ref_same_store_meta_visible_sites + ref_same_store_meta_hidden_sites) = 0 THEN 2
    WHEN ref_same_store_live_catalog_sites = 0 THEN 3
    ELSE 4
  END,
  store_id,
  created_at DESC,
  product_id;

-- QUERY 9: Consolidated E03 website-deletion safety audit (32 checks + Z01 summary + Z99 verdict)
WITH role_flags AS (
  SELECT
    EXISTS (SELECT 1 FROM pg_catalog.pg_roles r WHERE r.rolname = 'anon') AS has_anon,
    EXISTS (SELECT 1 FROM pg_catalog.pg_roles r WHERE r.rolname = 'authenticated') AS has_auth,
    EXISTS (SELECT 1 FROM pg_catalog.pg_roles r WHERE r.rolname = 'service_role') AS has_svc
),
perm_exact AS (
  SELECT
    p.oid,
    p.prokind::text AS prokind,
    pg_catalog.format_type(p.prorettype, NULL)::text AS return_type,
    p.proretset AS returns_set,
    p.prosecdef AS is_secdef,
    l.lanname::text AS lang,
    pg_catalog.pg_get_userbyid(p.proowner)::text AS owner_role,
    (COALESCE(pg_catalog.pg_get_userbyid(p.proowner)::text, '') IN ('postgres', 'supabase_admin')) AS owner_is_trusted,
    EXISTS (
      SELECT 1
      FROM pg_catalog.unnest(COALESCE(p.proconfig, ARRAY[]::text[])) AS cfg
      WHERE cfg ~ '^search_path=\s*"?pg_catalog"?\s*,\s*"?public"?\s*,\s*"?pg_temp"?\s*$'
    ) AS sp_ok,
    (
      p.proacl IS NULL
      OR EXISTS (SELECT 1 FROM pg_catalog.aclexplode(p.proacl) a WHERE a.grantee = 0::oid AND a.privilege_type = 'EXECUTE')
    ) AS exec_pub,
    CASE WHEN rf.has_anon THEN pg_catalog.has_function_privilege('anon'::name, p.oid, 'EXECUTE') ELSE false END AS exec_anon,
    CASE WHEN rf.has_auth THEN pg_catalog.has_function_privilege('authenticated'::name, p.oid, 'EXECUTE') ELSE false END AS exec_auth,
    CASE WHEN rf.has_svc THEN pg_catalog.has_function_privilege('service_role'::name, p.oid, 'EXECUTE') ELSE false END AS exec_svc,
    CASE
      WHEN p.proacl IS NULL THEN false
      ELSE EXISTS (
        SELECT 1
        FROM pg_catalog.aclexplode(p.proacl) a
        JOIN pg_catalog.pg_roles r ON r.oid = a.grantee
        WHERE r.rolname = 'service_role'
          AND a.privilege_type = 'EXECUTE'
      )
    END AS svc_acl_exec,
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
    ) AS body_sha256,
    (p.proacl IS NULL) AS proacl_is_null,
    CASE
      WHEN p.proacl IS NULL THEN -1
      ELSE (
        SELECT COUNT(*)::integer
        FROM pg_catalog.aclexplode(p.proacl) a
        LEFT JOIN pg_catalog.pg_roles r ON r.oid = a.grantee
        WHERE a.grantee <> p.proowner
          AND r.rolname IS DISTINCT FROM 'service_role'
      )
    END AS unexpected_acl_cnt,
    CASE
      WHEN p.proacl IS NULL THEN 'NULL_PROACL'
      ELSE COALESCE(
        (
          SELECT pg_catalog.string_agg(
            CASE WHEN a.grantee = 0::oid THEN 'PUBLIC' ELSE COALESCE(r.rolname::text, 'oid:' || a.grantee::text) END
              || ':' || a.privilege_type
              || CASE WHEN a.is_grantable THEN '[GRANTABLE]' ELSE '' END,
            ', ' ORDER BY
              CASE WHEN a.grantee = 0::oid THEN 'PUBLIC' ELSE COALESCE(r.rolname::text, 'oid:' || a.grantee::text) END COLLATE "C",
              a.privilege_type COLLATE "C"
          )
          FROM pg_catalog.aclexplode(p.proacl) a
          LEFT JOIN pg_catalog.pg_roles r ON r.oid = a.grantee
          WHERE a.grantee <> p.proowner
            AND r.rolname IS DISTINCT FROM 'service_role'
        ),
        'none'
      )
    END AS unexpected_acl_list,
    CASE
      WHEN p.proacl IS NULL THEN -1
      ELSE (
        SELECT COUNT(*)::integer
        FROM pg_catalog.aclexplode(p.proacl) a
        WHERE a.privilege_type <> 'EXECUTE'
      )
    END AS non_exec_cnt,
    CASE
      WHEN p.proacl IS NULL THEN false
      ELSE EXISTS (SELECT 1 FROM pg_catalog.aclexplode(p.proacl) a WHERE a.is_grantable IS TRUE)
    END AS has_grant_option,
    CASE
      WHEN p.proacl IS NULL THEN true
      ELSE EXISTS (
        SELECT 1
        FROM pg_catalog.aclexplode(p.proacl) a
        WHERE a.grantor <> p.proowner
          AND COALESCE(pg_catalog.pg_get_userbyid(a.grantor)::text, '') NOT IN ('postgres', 'supabase_admin')
      )
    END AS has_unexpected_grantor,
    pg_catalog.regexp_replace(COALESCE(p.prosrc, ''), E'(?:/\\*[^*]*\\*+(?:[^/*][^*]*\\*+)*/|--[^\\r\\n]*)', ' ', 'g') AS body_clean,
    pg_catalog.lower(pg_catalog.regexp_replace(pg_catalog.regexp_replace(COALESCE(p.prosrc, ''), E'(?:/\\*[^*]*\\*+(?:[^/*][^*]*\\*+)*/|--[^\\r\\n]*)', ' ', 'g'), E'\\s+', ' ', 'g')) AS body_lower
  FROM pg_catalog.pg_proc p
  JOIN pg_catalog.pg_language l ON l.oid = p.prolang
  CROSS JOIN role_flags rf
  WHERE p.oid = pg_catalog.to_regprocedure('public.admin_permanently_delete_website(uuid, uuid, text, text)')
),
rec_exact AS (
  SELECT
    p.oid,
    p.prokind::text AS prokind,
    pg_catalog.format_type(p.prorettype, NULL)::text AS return_type,
    p.proretset AS returns_set,
    p.prosecdef AS is_secdef,
    l.lanname::text AS lang,
    pg_catalog.pg_get_userbyid(p.proowner)::text AS owner_role,
    (COALESCE(pg_catalog.pg_get_userbyid(p.proowner)::text, '') IN ('postgres', 'supabase_admin')) AS owner_is_trusted,
    EXISTS (
      SELECT 1
      FROM pg_catalog.unnest(COALESCE(p.proconfig, ARRAY[]::text[])) AS cfg
      WHERE cfg ~ '^search_path=\s*"?pg_catalog"?\s*,\s*"?public"?\s*,\s*"?pg_temp"?\s*$'
    ) AS sp_ok,
    (
      p.proacl IS NULL
      OR EXISTS (SELECT 1 FROM pg_catalog.aclexplode(p.proacl) a WHERE a.grantee = 0::oid AND a.privilege_type = 'EXECUTE')
    ) AS exec_pub,
    CASE WHEN rf.has_anon THEN pg_catalog.has_function_privilege('anon'::name, p.oid, 'EXECUTE') ELSE false END AS exec_anon,
    CASE WHEN rf.has_auth THEN pg_catalog.has_function_privilege('authenticated'::name, p.oid, 'EXECUTE') ELSE false END AS exec_auth,
    CASE WHEN rf.has_svc THEN pg_catalog.has_function_privilege('service_role'::name, p.oid, 'EXECUTE') ELSE false END AS exec_svc,
    CASE
      WHEN p.proacl IS NULL THEN false
      ELSE EXISTS (
        SELECT 1
        FROM pg_catalog.aclexplode(p.proacl) a
        JOIN pg_catalog.pg_roles r ON r.oid = a.grantee
        WHERE r.rolname = 'service_role'
          AND a.privilege_type = 'EXECUTE'
      )
    END AS svc_acl_exec,
    (p.proacl IS NULL) AS proacl_is_null,
    CASE
      WHEN p.proacl IS NULL THEN -1
      ELSE (
        SELECT COUNT(*)::integer
        FROM pg_catalog.aclexplode(p.proacl) a
        LEFT JOIN pg_catalog.pg_roles r ON r.oid = a.grantee
        WHERE a.grantee <> p.proowner
          AND r.rolname IS DISTINCT FROM 'service_role'
      )
    END AS unexpected_acl_cnt,
    CASE
      WHEN p.proacl IS NULL THEN -1
      ELSE (
        SELECT COUNT(*)::integer
        FROM pg_catalog.aclexplode(p.proacl) a
        WHERE a.privilege_type <> 'EXECUTE'
      )
    END AS non_exec_cnt,
    CASE
      WHEN p.proacl IS NULL THEN false
      ELSE EXISTS (SELECT 1 FROM pg_catalog.aclexplode(p.proacl) a WHERE a.is_grantable IS TRUE)
    END AS has_grant_option,
    CASE
      WHEN p.proacl IS NULL THEN true
      ELSE EXISTS (
        SELECT 1
        FROM pg_catalog.aclexplode(p.proacl) a
        WHERE a.grantor <> p.proowner
          AND COALESCE(pg_catalog.pg_get_userbyid(a.grantor)::text, '') NOT IN ('postgres', 'supabase_admin')
      )
    END AS has_unexpected_grantor,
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
    ) AS body_sha256,
    pg_catalog.lower(pg_catalog.regexp_replace(pg_catalog.regexp_replace(COALESCE(p.prosrc, ''), E'(?:/\\*[^*]*\\*+(?:[^/*][^*]*\\*+)*/|--[^\\r\\n]*)', ' ', 'g'), E'\\s+', ' ', 'g')) AS body_lower
  FROM pg_catalog.pg_proc p
  JOIN pg_catalog.pg_language l ON l.oid = p.prolang
  CROSS JOIN role_flags rf
  WHERE p.oid = pg_catalog.to_regprocedure('public.admin_record_website_storage_cleanup_result(uuid, uuid, text, integer, jsonb, text, jsonb, jsonb, uuid)')
),
perm_overloads AS (
  SELECT
    COUNT(*) FILTER (WHERE n.nspname = 'public')::bigint AS total_count,
    COUNT(*) FILTER (WHERE n.nspname <> 'public')::bigint AS other_schema_count
  FROM pg_catalog.pg_proc p
  JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname NOT IN ('pg_catalog', 'information_schema', 'pg_toast')
    AND n.nspname NOT LIKE 'pg_temp_%'
    AND n.nspname NOT LIKE 'pg_toast_temp_%'
    AND p.proname = 'admin_permanently_delete_website'
),
legacy_all AS (
  SELECT
    p.oid,
    COALESCE(
      (
        SELECT pg_catalog.string_agg(pg_catalog.format_type(u.arg_type, NULL), ', ' ORDER BY u.ord)
        FROM pg_catalog.unnest(p.proargtypes) WITH ORDINALITY AS u(arg_type, ord)
      ),
      ''
    ) AS arg_types,
    p.prosecdef AS is_secdef,
    pg_catalog.pg_get_userbyid(p.proowner)::text AS owner_role,
    (COALESCE(pg_catalog.pg_get_userbyid(p.proowner)::text, '') IN ('postgres', 'supabase_admin')) AS owner_is_trusted,
    EXISTS (
      SELECT 1
      FROM pg_catalog.unnest(COALESCE(p.proconfig, ARRAY[]::text[])) AS cfg
      WHERE cfg ~ '^search_path=\s*"?pg_catalog"?\s*,\s*"?public"?\s*,\s*"?pg_temp"?\s*$'
    ) AS sp_ok,
    (p.proacl IS NULL) AS proacl_is_null,
    (
      p.proacl IS NULL
      OR EXISTS (SELECT 1 FROM pg_catalog.aclexplode(p.proacl) a WHERE a.grantee = 0::oid AND a.privilege_type = 'EXECUTE')
    ) AS exec_pub,
    CASE WHEN rf.has_anon THEN pg_catalog.has_function_privilege('anon'::name, p.oid, 'EXECUTE') ELSE false END AS exec_anon,
    CASE WHEN rf.has_auth THEN pg_catalog.has_function_privilege('authenticated'::name, p.oid, 'EXECUTE') ELSE false END AS exec_auth,
    CASE WHEN rf.has_svc THEN pg_catalog.has_function_privilege('service_role'::name, p.oid, 'EXECUTE') ELSE false END AS exec_svc,
    CASE
      WHEN p.proacl IS NULL THEN false
      ELSE EXISTS (
        SELECT 1
        FROM pg_catalog.aclexplode(p.proacl) a
        JOIN pg_catalog.pg_roles r ON r.oid = a.grantee
        WHERE r.rolname = 'service_role'
          AND a.privilege_type = 'EXECUTE'
      )
    END AS svc_acl_exec,
    CASE
      WHEN p.proacl IS NULL THEN -1
      ELSE (
        SELECT COUNT(*)::integer
        FROM pg_catalog.aclexplode(p.proacl) a
        LEFT JOIN pg_catalog.pg_roles r ON r.oid = a.grantee
        WHERE a.grantee <> p.proowner
          AND r.rolname IS DISTINCT FROM 'service_role'
      )
    END AS unexpected_acl_cnt,
    CASE
      WHEN p.proacl IS NULL THEN 'NULL_PROACL'
      ELSE COALESCE(
        (
          SELECT pg_catalog.string_agg(
            CASE WHEN a.grantee = 0::oid THEN 'PUBLIC' ELSE COALESCE(r.rolname::text, 'oid:' || a.grantee::text) END
              || ':' || a.privilege_type
              || CASE WHEN a.is_grantable THEN '[GRANTABLE]' ELSE '' END,
            ', ' ORDER BY
              CASE WHEN a.grantee = 0::oid THEN 'PUBLIC' ELSE COALESCE(r.rolname::text, 'oid:' || a.grantee::text) END COLLATE "C",
              a.privilege_type COLLATE "C"
          )
          FROM pg_catalog.aclexplode(p.proacl) a
          LEFT JOIN pg_catalog.pg_roles r ON r.oid = a.grantee
          WHERE a.grantee <> p.proowner
            AND r.rolname IS DISTINCT FROM 'service_role'
        ),
        'none'
      )
    END AS unexpected_acl_list,
    CASE
      WHEN p.proacl IS NULL THEN -1
      ELSE (
        SELECT COUNT(*)::integer
        FROM pg_catalog.aclexplode(p.proacl) a
        WHERE a.privilege_type <> 'EXECUTE'
      )
    END AS non_exec_cnt,
    CASE
      WHEN p.proacl IS NULL THEN false
      ELSE EXISTS (SELECT 1 FROM pg_catalog.aclexplode(p.proacl) a WHERE a.is_grantable IS TRUE)
    END AS has_grant_option,
    CASE
      WHEN p.proacl IS NULL THEN true
      ELSE EXISTS (
        SELECT 1
        FROM pg_catalog.aclexplode(p.proacl) a
        WHERE a.grantor <> p.proowner
          AND COALESCE(pg_catalog.pg_get_userbyid(a.grantor)::text, '') NOT IN ('postgres', 'supabase_admin')
      )
    END AS has_unexpected_grantor,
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
    ) AS body_sha256,
    pg_catalog.regexp_replace(COALESCE(p.prosrc, ''), E'(?:/\\*[^*]*\\*+(?:[^/*][^*]*\\*+)*/|--[^\\r\\n]*)', ' ', 'g') AS body_clean
  FROM pg_catalog.pg_proc p
  JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
  CROSS JOIN role_flags rf
  WHERE n.nspname = 'public'
    AND p.proname = 'admin_delete_subscribed_website'
),
other_routines AS (
  SELECT
    n.nspname || '.' || p.proname || '(' || COALESCE(
      (
        SELECT pg_catalog.string_agg(pg_catalog.format_type(u.arg_type, NULL), ',' ORDER BY u.ord)
        FROM pg_catalog.unnest(p.proargtypes) WITH ORDINALITY AS u(arg_type, ord)
      ),
      ''
    ) || ')' AS sig_label,
    pg_catalog.regexp_replace(COALESCE(p.prosrc, ''), E'(?:/\\*[^*]*\\*+(?:[^/*][^*]*\\*+)*/|--[^\\r\\n]*)', ' ', 'g') AS body_clean
  FROM pg_catalog.pg_proc p
  JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
  JOIN pg_catalog.pg_language l ON l.oid = p.prolang
  WHERE n.nspname NOT IN ('pg_catalog', 'information_schema', 'pg_toast')
    AND n.nspname NOT LIKE 'pg_temp_%'
    AND n.nspname NOT LIKE 'pg_toast_temp_%'
    AND p.prokind IN ('f', 'p')
    AND l.lanname NOT IN ('internal', 'c')
    AND p.oid IS DISTINCT FROM pg_catalog.to_regprocedure('public.admin_permanently_delete_website(uuid, uuid, text, text)')
    AND NOT (n.nspname = 'public' AND p.proname = 'admin_delete_subscribed_website')
),
other_scan AS (
  SELECT
    sig_label,
    (body_clean ~* '\m(?:delete\s+from|truncate(?:\s+table)?)\s+(?:only\s+)?(?:(?:"public"|public)\.)?(?:"subscribed_websites"|subscribed_websites\M)') AS has_direct_del,
    (body_clean ~* '\mexecute\M'
      AND body_clean ~* 'subscribed_websites'
      AND body_clean ~* '\m(delete|truncate)\M') AS has_dyn_del,
    (body_clean ~* '\madmin_permanently_delete_website\s*\(') AS calls_safe
  FROM other_routines
),
prod_site_fks AS (
  SELECT
    con.conname::text AS conname,
    con.confdeltype::text AS confdeltype,
    con.convalidated AS convalidated,
    rn.nspname || '.' || rc.relname AS ref_table,
    COALESCE(
      (
        SELECT pg_catalog.array_agg(a.attname::text ORDER BY u.ord)
        FROM pg_catalog.unnest(con.confkey) WITH ORDINALITY AS u(attnum, ord)
        JOIN pg_catalog.pg_attribute a ON a.attrelid = con.confrelid AND a.attnum = u.attnum
      ),
      ARRAY[]::text[]
    ) AS ref_cols
  FROM pg_catalog.pg_constraint con
  JOIN pg_catalog.pg_class sc ON sc.oid = con.conrelid
  JOIN pg_catalog.pg_namespace sn ON sn.oid = sc.relnamespace
  JOIN pg_catalog.pg_class rc ON rc.oid = con.confrelid
  JOIN pg_catalog.pg_namespace rn ON rn.oid = rc.relnamespace
  WHERE con.contype = 'f'
    AND sn.nspname = 'public'
    AND sc.relname = 'products'
    AND (
      SELECT pg_catalog.array_agg(a.attname::text ORDER BY u.ord)
      FROM pg_catalog.unnest(con.conkey) WITH ORDINALITY AS u(attnum, ord)
      JOIN pg_catalog.pg_attribute a ON a.attrelid = con.conrelid AND a.attnum = u.attnum
    ) = ARRAY['website_id']::text[]
),
scope_trig AS (
  SELECT
    t.tgname::text AS tgname,
    (t.tgenabled <> 'D') AS is_enabled,
    (
      pg_catalog.regexp_replace(COALESCE(p.prosrc, ''), E'(?:/\\*[^*]*\\*+(?:[^/*][^*]*\\*+)*/|--[^\\r\\n]*)', ' ', 'g') ~* '\mif\s+new\.website_id\s+is\s+null\s+then\s+return\s+new\s*;'
    ) AS allows_null
  FROM pg_catalog.pg_trigger t
  JOIN pg_catalog.pg_class tc ON tc.oid = t.tgrelid
  JOIN pg_catalog.pg_namespace tn ON tn.oid = tc.relnamespace
  JOIN pg_catalog.pg_proc p ON p.oid = t.tgfoid
  WHERE NOT t.tgisinternal
    AND tn.nspname = 'public'
    AND tc.relname = 'products'
    AND t.tgname = 'trg_validate_product_website_scope'
),
helper_sigs(sig) AS (
  VALUES
    ('public.protect_store_membership()'),
    ('public.protect_payment_request_integrity()'),
    ('public.protect_service_trial_invariants()'),
    ('public.guard_reserved_storage_paths()'),
    ('public.find_surviving_website_asset_references(text[], uuid, uuid[], uuid)'),
    ('public.admin_verify_storage_paths_for_deletion(uuid, jsonb, uuid, uuid)'),
    ('public.admin_record_website_storage_cleanup_result(uuid, uuid, text, integer, jsonb, text, jsonb, jsonb, uuid)'),
    ('public.admin_get_pending_website_storage_cleanups(uuid, integer)'),
    ('public.admin_get_website_storage_cleanup_job(uuid, uuid)')
),
helper_stats AS (
  SELECT
    COUNT(*) FILTER (WHERE pg_catalog.to_regprocedure(hs.sig) IS NULL)::bigint AS missing_helpers,
    COUNT(*) FILTER (
      WHERE pg_catalog.to_regprocedure(hs.sig) IS NOT NULL
        AND EXISTS (
          SELECT 1
          FROM pg_catalog.pg_proc p
          CROSS JOIN role_flags rf
          WHERE p.oid = pg_catalog.to_regprocedure(hs.sig)
            AND (
      NOT (rf.has_anon IS TRUE AND rf.has_auth IS TRUE AND rf.has_svc IS TRUE)
      OR p.proacl IS NULL
      OR COALESCE(pg_catalog.pg_get_userbyid(p.proowner)::text, '') NOT IN ('postgres', 'supabase_admin')
      OR EXISTS (SELECT 1 FROM pg_catalog.aclexplode(p.proacl) a WHERE a.grantee = 0::oid)
      OR (CASE WHEN rf.has_anon THEN pg_catalog.has_function_privilege('anon'::name, p.oid, 'EXECUTE') ELSE true END)
      OR (CASE WHEN rf.has_auth THEN pg_catalog.has_function_privilege('authenticated'::name, p.oid, 'EXECUTE') ELSE true END)
      OR NOT (CASE WHEN rf.has_svc THEN pg_catalog.has_function_privilege('service_role'::name, p.oid, 'EXECUTE') ELSE false END)
      OR NOT EXISTS (
        SELECT 1
        FROM pg_catalog.aclexplode(p.proacl) a
        JOIN pg_catalog.pg_roles r ON r.oid = a.grantee
        WHERE r.rolname = 'service_role'
          AND a.privilege_type = 'EXECUTE'
      )
      OR EXISTS (
        SELECT 1
        FROM pg_catalog.aclexplode(p.proacl) a
        LEFT JOIN pg_catalog.pg_roles r ON r.oid = a.grantee
        WHERE a.grantee <> p.proowner
          AND r.rolname IS DISTINCT FROM 'service_role'
      )
      OR EXISTS (SELECT 1 FROM pg_catalog.aclexplode(p.proacl) a WHERE a.privilege_type <> 'EXECUTE')
      OR EXISTS (SELECT 1 FROM pg_catalog.aclexplode(p.proacl) a WHERE a.is_grantable IS TRUE)
      OR EXISTS (
        SELECT 1
        FROM pg_catalog.aclexplode(p.proacl) a
        WHERE a.grantor <> p.proowner
          AND COALESCE(pg_catalog.pg_get_userbyid(a.grantor)::text, '') NOT IN ('postgres', 'supabase_admin')
      )
    )
        )
    )::bigint AS exposed_helpers,
    COALESCE(
      pg_catalog.string_agg(hs.sig, ', ' ORDER BY hs.sig COLLATE "C") FILTER (
        WHERE pg_catalog.to_regprocedure(hs.sig) IS NOT NULL
          AND EXISTS (
            SELECT 1
            FROM pg_catalog.pg_proc p
            CROSS JOIN role_flags rf
            WHERE p.oid = pg_catalog.to_regprocedure(hs.sig)
              AND (
      NOT (rf.has_anon IS TRUE AND rf.has_auth IS TRUE AND rf.has_svc IS TRUE)
      OR p.proacl IS NULL
      OR COALESCE(pg_catalog.pg_get_userbyid(p.proowner)::text, '') NOT IN ('postgres', 'supabase_admin')
      OR EXISTS (SELECT 1 FROM pg_catalog.aclexplode(p.proacl) a WHERE a.grantee = 0::oid)
      OR (CASE WHEN rf.has_anon THEN pg_catalog.has_function_privilege('anon'::name, p.oid, 'EXECUTE') ELSE true END)
      OR (CASE WHEN rf.has_auth THEN pg_catalog.has_function_privilege('authenticated'::name, p.oid, 'EXECUTE') ELSE true END)
      OR NOT (CASE WHEN rf.has_svc THEN pg_catalog.has_function_privilege('service_role'::name, p.oid, 'EXECUTE') ELSE false END)
      OR NOT EXISTS (
        SELECT 1
        FROM pg_catalog.aclexplode(p.proacl) a
        JOIN pg_catalog.pg_roles r ON r.oid = a.grantee
        WHERE r.rolname = 'service_role'
          AND a.privilege_type = 'EXECUTE'
      )
      OR EXISTS (
        SELECT 1
        FROM pg_catalog.aclexplode(p.proacl) a
        LEFT JOIN pg_catalog.pg_roles r ON r.oid = a.grantee
        WHERE a.grantee <> p.proowner
          AND r.rolname IS DISTINCT FROM 'service_role'
      )
      OR EXISTS (SELECT 1 FROM pg_catalog.aclexplode(p.proacl) a WHERE a.privilege_type <> 'EXECUTE')
      OR EXISTS (SELECT 1 FROM pg_catalog.aclexplode(p.proacl) a WHERE a.is_grantable IS TRUE)
      OR EXISTS (
        SELECT 1
        FROM pg_catalog.aclexplode(p.proacl) a
        WHERE a.grantor <> p.proowner
          AND COALESCE(pg_catalog.pg_get_userbyid(a.grantor)::text, '') NOT IN ('postgres', 'supabase_admin')
      )
    )
          )
      ),
      'none'
    ) AS exposed_helper_list
  FROM helper_sigs hs
),
sdr_status_chk_base AS (
  SELECT
    con.oid AS conoid,
    con.conname::text AS conname,
    con.convalidated AS is_validated,
    pg_catalog.pg_get_constraintdef(con.oid)::text AS condef
  FROM pg_catalog.pg_constraint con
  JOIN pg_catalog.pg_class c ON c.oid = con.conrelid
  JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
  WHERE con.contype = 'c'::"char"
    AND n.nspname = 'public'
    AND c.relname = 'storage_deletion_reservations'
    AND con.conkey = (
      SELECT ARRAY[a.attnum]
      FROM pg_catalog.pg_attribute a
      WHERE a.attrelid = c.oid
        AND a.attname = 'status'
        AND NOT a.attisdropped
        AND a.attnum > 0
    )
),
sdr_status_chk_raw AS (
  SELECT
    b.conname,
    b.is_validated,
    b.condef,
    lits.status_literals
  FROM sdr_status_chk_base b
  LEFT JOIN (
    SELECT
      d.conoid,
      pg_catalog.array_agg(d.val ORDER BY d.val COLLATE "C") AS status_literals
    FROM (
      SELECT DISTINCT
        b2.conoid,
        rm[1] AS val
      FROM sdr_status_chk_base b2
      CROSS JOIN LATERAL pg_catalog.regexp_matches(b2.condef, '''([^'']+)''', 'g') AS rm
    ) AS d
    GROUP BY d.conoid
  ) AS lits ON lits.conoid = b.conoid
),
sdr_status_chk AS (
  SELECT
    COUNT(*)::integer AS sdr_chk_total_cnt,
    COUNT(*) FILTER (WHERE is_validated IS NOT TRUE)::integer AS sdr_chk_unvalidated_cnt,
    COUNT(*) FILTER (
      WHERE is_validated IS TRUE
        AND NOT (condef ~* '\mnot\M|<>|!=|\m(?:and|like|ilike|similar)\M')
        AND (
          condef ~* '^check\s*\(\s*\(?\s*"?status"?\s*=\s*any\s*\(\s*array\s*\[[^\]]+\]\s*\)\s*\)?\s*\)$'
          OR condef ~* '^check\s*\(\s*\(?\s*"?status"?\s+in\s*\([^)]+\)\s*\)?\s*\)$'
          OR condef ~* '^check\s*\(\s*\(?\s*\(?\s*"?status"?\s*=\s*''[^'']+''(?:::text)?\s*\)?(?:\s+or\s+\(?\s*"?status"?\s*=\s*''[^'']+''(?:::text)?\s*\)?)+\s*\)?\s*\)$'
        )
        AND status_literals = ARRAY['deleted', 'referenced_aborted', 'reserved']::text[]
    )::integer AS sdr_chk_exact_3state_cnt,
    COUNT(*) FILTER (
      WHERE is_validated IS TRUE
        AND NOT (
          NOT (condef ~* '\mnot\M|<>|!=|\m(?:and|like|ilike|similar)\M')
        AND (
          condef ~* '^check\s*\(\s*\(?\s*"?status"?\s*=\s*any\s*\(\s*array\s*\[[^\]]+\]\s*\)\s*\)?\s*\)$'
          OR condef ~* '^check\s*\(\s*\(?\s*"?status"?\s+in\s*\([^)]+\)\s*\)?\s*\)$'
          OR condef ~* '^check\s*\(\s*\(?\s*\(?\s*"?status"?\s*=\s*''[^'']+''(?:::text)?\s*\)?(?:\s+or\s+\(?\s*"?status"?\s*=\s*''[^'']+''(?:::text)?\s*\)?)+\s*\)?\s*\)$'
        )
        AND status_literals = ARRAY['deleted', 'referenced_aborted', 'reserved']::text[]
        )
    )::integer AS sdr_chk_other_valid_cnt,
    COALESCE(
      pg_catalog.string_agg(
        conname || '(valid=' || is_validated::text || ',vals=' || COALESCE(pg_catalog.array_to_string(status_literals, '/'), 'none') || ')',
        ', ' ORDER BY conname COLLATE "C"
      ),
      'none'
    ) AS sdr_chk_summary
  FROM sdr_status_chk_raw
),
guard_src AS (
  SELECT
    CASE
      WHEN pg_catalog.to_regprocedure('public.guard_reserved_storage_paths()') IS NULL THEN 'missing'
      WHEN EXISTS (
        SELECT 1
        FROM pg_catalog.pg_proc p
        WHERE p.oid = pg_catalog.to_regprocedure('public.guard_reserved_storage_paths()')
          AND pg_catalog.lower(pg_catalog.regexp_replace(pg_catalog.regexp_replace(COALESCE(p.prosrc, ''), E'(?:/\\*[^*]*\\*+(?:[^/*][^*]*\\*+)*/|--[^\\r\\n]*)', ' ', 'g'), E'\\s+', ' ', 'g')) ~ 'pg_advisory_xact_lock\s*\(\s*(?:pg_catalog\.)?hashtextextended\s*\(\s*''storage_path:'''
      ) THEN 'present:uses_storage_path_prefix(informational_only)'
      ELSE 'present:no_storage_path_prefix_detected(informational_only)'
    END AS guard_fn_key_info
),
sw_base AS (
  SELECT
    sw.id AS website_id,
    sw.store_id AS sw_store_id,
    sw.user_id AS sw_user_id,
    CASE WHEN pg_catalog.jsonb_typeof(sw.config) = 'object' THEN sw.config ELSE '{}'::jsonb END AS cfg
  FROM public.subscribed_websites sw
),
clean_refs AS (
  SELECT * FROM (
    SELECT sb.website_id, sb.sw_store_id, sb.sw_user_id,
           pg_catalog.lower(COALESCE(NULLIF(pg_catalog.btrim(elem ->> 'productId'), ''), pg_catalog.btrim(elem ->> 'id'), '')) AS product_id_lower,
           'live_catalog'::text AS ref_kind
    FROM sw_base sb
    CROSS JOIN LATERAL pg_catalog.jsonb_array_elements(
      CASE WHEN pg_catalog.jsonb_typeof(sb.cfg -> 'servicesOrProducts') = 'array' THEN sb.cfg -> 'servicesOrProducts' ELSE '[]'::jsonb END
    ) AS elem
    WHERE pg_catalog.jsonb_typeof(elem) = 'object'
    UNION ALL
    SELECT sb.website_id, sb.sw_store_id, sb.sw_user_id,
           pg_catalog.lower(COALESCE(NULLIF(pg_catalog.btrim(elem ->> 'productId'), ''), pg_catalog.btrim(elem ->> 'id'), '')) AS product_id_lower,
           'live_catalog'::text AS ref_kind
    FROM sw_base sb
    CROSS JOIN LATERAL pg_catalog.jsonb_array_elements(
      CASE WHEN pg_catalog.jsonb_typeof(sb.cfg -> 'items') = 'array' THEN sb.cfg -> 'items' ELSE '[]'::jsonb END
    ) AS elem
    WHERE pg_catalog.jsonb_typeof(elem) = 'object'
    UNION ALL
    SELECT sb.website_id, sb.sw_store_id, sb.sw_user_id,
           pg_catalog.lower(COALESCE(NULLIF(pg_catalog.btrim(elem ->> 'productId'), ''), pg_catalog.btrim(elem ->> 'id'), '')) AS product_id_lower,
           'draft_or_meta'::text AS ref_kind
    FROM sw_base sb
    CROSS JOIN LATERAL pg_catalog.jsonb_array_elements(
      CASE WHEN pg_catalog.jsonb_typeof(sb.cfg -> 'draft' -> 'servicesOrProducts') = 'array' THEN sb.cfg -> 'draft' -> 'servicesOrProducts' ELSE '[]'::jsonb END
    ) AS elem
    WHERE pg_catalog.jsonb_typeof(elem) = 'object'
    UNION ALL
    SELECT sb.website_id, sb.sw_store_id, sb.sw_user_id,
           pg_catalog.lower(COALESCE(NULLIF(pg_catalog.btrim(elem ->> 'productId'), ''), pg_catalog.btrim(elem ->> 'id'), '')) AS product_id_lower,
           'draft_or_meta'::text AS ref_kind
    FROM sw_base sb
    CROSS JOIN LATERAL pg_catalog.jsonb_array_elements(
      CASE WHEN pg_catalog.jsonb_typeof(sb.cfg -> 'draft' -> 'items') = 'array' THEN sb.cfg -> 'draft' -> 'items' ELSE '[]'::jsonb END
    ) AS elem
    WHERE pg_catalog.jsonb_typeof(elem) = 'object'
    UNION ALL
    SELECT sb.website_id, sb.sw_store_id, sb.sw_user_id,
           pg_catalog.lower(pg_catalog.btrim(kv.key)) AS product_id_lower,
           'draft_or_meta'::text AS ref_kind
    FROM sw_base sb
    CROSS JOIN LATERAL pg_catalog.jsonb_each(
      CASE WHEN pg_catalog.jsonb_typeof(sb.cfg -> 'productCatalogMeta') = 'object' THEN sb.cfg -> 'productCatalogMeta' ELSE '{}'::jsonb END
    ) AS kv(key, value)
    UNION ALL
    SELECT sb.website_id, sb.sw_store_id, sb.sw_user_id,
           pg_catalog.lower(pg_catalog.btrim(kv.key)) AS product_id_lower,
           'draft_or_meta'::text AS ref_kind
    FROM sw_base sb
    CROSS JOIN LATERAL pg_catalog.jsonb_each(
      CASE WHEN pg_catalog.jsonb_typeof(sb.cfg -> 'draft' -> 'productCatalogMeta') = 'object' THEN sb.cfg -> 'draft' -> 'productCatalogMeta' ELSE '{}'::jsonb END
    ) AS kv(key, value)
  ) AS raw_refs
  WHERE product_id_lower <> ''
),
store_has_site AS (
  SELECT
    s.id AS store_id,
    EXISTS (
      SELECT 1
      FROM sw_base sb
      WHERE sb.sw_store_id = s.id
         OR (sb.sw_store_id IS NULL AND s.owner_id IS NOT NULL AND sb.sw_user_id = s.owner_id)
    ) AS has_surviving_site
  FROM public.stores s
),
null_prods AS (
  SELECT
    p.id AS product_id,
    p.store_id,
    COALESCE(shs.has_surviving_site, false) AS store_has_surviving_site,
    COALESCE(NULLIF(pg_catalog.lower(pg_catalog.btrim(pg_catalog.to_jsonb(p) ->> 'status')), ''), 'null_or_empty') AS status_norm,
    CASE pg_catalog.lower(pg_catalog.btrim(COALESCE(pg_catalog.to_jsonb(p) ->> 'is_visible', '')))
      WHEN 'true' THEN 'true'
      WHEN 'false' THEN 'false'
      ELSE 'null_or_missing'
    END AS is_visible_state,
    EXISTS (
      SELECT 1
      FROM pg_catalog.regexp_split_to_table(COALESCE(pg_catalog.to_jsonb(p) ->> 'category', ''), '\s*,\s*') AS tok(val)
      WHERE pg_catalog.btrim(tok.val) <> ''
        AND pg_catalog.lower(pg_catalog.btrim(tok.val)) NOT IN ('uncategorized', 'general')
    ) AS has_non_generic_cat,
    COUNT(DISTINCT cr.website_id) FILTER (
      WHERE (cr.sw_store_id = p.store_id OR (cr.sw_store_id IS NULL AND s.owner_id IS NOT NULL AND cr.sw_user_id = s.owner_id))
        AND cr.ref_kind = 'live_catalog'
    ) AS same_live,
    COUNT(DISTINCT cr.website_id) FILTER (
      WHERE (cr.sw_store_id = p.store_id OR (cr.sw_store_id IS NULL AND s.owner_id IS NOT NULL AND cr.sw_user_id = s.owner_id))
        AND cr.ref_kind = 'draft_or_meta'
    ) AS same_dm,
    COUNT(DISTINCT cr.website_id) FILTER (
      WHERE cr.website_id IS NOT NULL AND NOT COALESCE((cr.sw_store_id = p.store_id OR (cr.sw_store_id IS NULL AND s.owner_id IS NOT NULL AND cr.sw_user_id = s.owner_id)), false)
    ) AS cross_refs
  FROM public.products p
  LEFT JOIN public.stores s ON s.id = p.store_id
  LEFT JOIN store_has_site shs ON shs.store_id = p.store_id
  LEFT JOIN clean_refs cr ON cr.product_id_lower = pg_catalog.lower(p.id::text)
  WHERE p.website_id IS NULL
  GROUP BY p.id, p.store_id, s.owner_id, shs.has_surviving_site
),
m AS (
  SELECT
    EXISTS (SELECT 1 FROM perm_exact) AS perm_exists,
    COALESCE((SELECT prokind FROM perm_exact LIMIT 1), 'missing') AS perm_prokind,
    COALESCE((SELECT lang FROM perm_exact LIMIT 1), 'missing') AS perm_lang,
    COALESCE((SELECT return_type FROM perm_exact LIMIT 1), 'missing') AS perm_ret,
    COALESCE((SELECT returns_set FROM perm_exact LIMIT 1), true) AS perm_retset,
    COALESCE((SELECT is_secdef FROM perm_exact LIMIT 1), false) AS perm_secdef,
    COALESCE((SELECT owner_role FROM perm_exact LIMIT 1), 'missing') AS perm_owner,
    COALESCE((SELECT owner_is_trusted FROM perm_exact LIMIT 1), false) AS perm_owner_trusted,
    COALESCE((SELECT sp_ok FROM perm_exact LIMIT 1), false) AS perm_sp_ok,
    COALESCE((SELECT exec_pub FROM perm_exact LIMIT 1), true) AS perm_exec_pub,
    COALESCE((SELECT exec_anon FROM perm_exact LIMIT 1), true) AS perm_exec_anon,
    COALESCE((SELECT exec_auth FROM perm_exact LIMIT 1), true) AS perm_exec_auth,
    COALESCE((SELECT exec_svc FROM perm_exact LIMIT 1), false) AS perm_exec_svc,
    COALESCE((SELECT svc_acl_exec FROM perm_exact LIMIT 1), false) AS perm_svc_acl_exec,
    rf.has_anon,
    rf.has_auth,
    rf.has_svc,
    COALESCE((SELECT proacl_is_null FROM perm_exact LIMIT 1), true) AS perm_proacl_null,
    COALESCE((SELECT unexpected_acl_cnt FROM perm_exact LIMIT 1), -1) AS perm_unexpected_acl_cnt,
    COALESCE((SELECT unexpected_acl_list FROM perm_exact LIMIT 1), 'missing') AS perm_unexpected_acl_list,
    COALESCE((SELECT non_exec_cnt FROM perm_exact LIMIT 1), -1) AS perm_non_exec_cnt,
    COALESCE((SELECT has_grant_option FROM perm_exact LIMIT 1), true) AS perm_has_grant_option,
    COALESCE((SELECT has_unexpected_grantor FROM perm_exact LIMIT 1), true) AS perm_has_unexpected_grantor,
    COALESCE((SELECT body_sha256 FROM perm_exact LIMIT 1), 'missing') AS perm_sha256,
    COALESCE((SELECT body_clean FROM perm_exact LIMIT 1), '') AS perm_clean,
    COALESCE((SELECT body_lower FROM perm_exact LIMIT 1), '') AS perm_lower,
    EXISTS (SELECT 1 FROM rec_exact) AS rec_exists,
    COALESCE((SELECT prokind FROM rec_exact LIMIT 1), 'missing') AS rec_prokind,
    COALESCE((SELECT lang FROM rec_exact LIMIT 1), 'missing') AS rec_lang,
    COALESCE((SELECT return_type FROM rec_exact LIMIT 1), 'missing') AS rec_ret,
    COALESCE((SELECT returns_set FROM rec_exact LIMIT 1), true) AS rec_retset,
    COALESCE((SELECT is_secdef FROM rec_exact LIMIT 1), true) AS rec_secdef,
    COALESCE((SELECT owner_role FROM rec_exact LIMIT 1), 'missing') AS rec_owner,
    COALESCE((SELECT owner_is_trusted FROM rec_exact LIMIT 1), false) AS rec_owner_trusted,
    COALESCE((SELECT sp_ok FROM rec_exact LIMIT 1), false) AS rec_sp_ok,
    COALESCE((SELECT proacl_is_null FROM rec_exact LIMIT 1), true) AS rec_proacl_null,
    COALESCE((SELECT exec_pub FROM rec_exact LIMIT 1), true) AS rec_exec_pub,
    COALESCE((SELECT exec_anon FROM rec_exact LIMIT 1), true) AS rec_exec_anon,
    COALESCE((SELECT exec_auth FROM rec_exact LIMIT 1), true) AS rec_exec_auth,
    COALESCE((SELECT exec_svc FROM rec_exact LIMIT 1), false) AS rec_exec_svc,
    COALESCE((SELECT svc_acl_exec FROM rec_exact LIMIT 1), false) AS rec_svc_acl_exec,
    COALESCE((SELECT unexpected_acl_cnt FROM rec_exact LIMIT 1), -1) AS rec_unexpected_acl_cnt,
    COALESCE((SELECT non_exec_cnt FROM rec_exact LIMIT 1), -1) AS rec_non_exec_cnt,
    COALESCE((SELECT has_grant_option FROM rec_exact LIMIT 1), true) AS rec_has_grant_option,
    COALESCE((SELECT has_unexpected_grantor FROM rec_exact LIMIT 1), true) AS rec_has_unexpected_grantor,
    COALESCE((SELECT body_sha256 FROM rec_exact LIMIT 1), 'missing') AS rec_sha256,
    COALESCE((SELECT body_lower FROM rec_exact LIMIT 1), '') AS rec_lower,
    (SELECT total_count FROM perm_overloads) AS perm_overload_cnt,
    (SELECT other_schema_count FROM perm_overloads) AS perm_other_schema_overload_cnt,

    (SELECT COUNT(*)::bigint FROM legacy_all) AS legacy_cnt,
    (
      SELECT COUNT(*)::bigint
      FROM pg_catalog.pg_proc p
      JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname NOT IN ('pg_catalog', 'information_schema', 'pg_toast', 'public')
        AND n.nspname NOT LIKE 'pg_temp_%'
        AND n.nspname NOT LIKE 'pg_toast_temp_%'
        AND p.proname = 'admin_delete_subscribed_website'
    ) AS legacy_other_schema_cnt,
    (SELECT COUNT(*)::bigint FROM legacy_all WHERE arg_types <> 'uuid') AS legacy_extra_overload_cnt,
    (SELECT COUNT(*)::bigint FROM legacy_all WHERE exec_pub OR exec_anon OR exec_auth) AS legacy_client_exec_cnt,
    (SELECT COUNT(*)::bigint FROM legacy_all WHERE exec_pub) AS legacy_pub_cnt,
    (SELECT COUNT(*)::bigint FROM legacy_all WHERE exec_anon) AS legacy_anon_cnt,
    (SELECT COUNT(*)::bigint FROM legacy_all WHERE exec_auth) AS legacy_auth_cnt,
    (SELECT COUNT(*)::bigint FROM legacy_all WHERE arg_types = 'uuid' AND exec_svc IS NOT TRUE) AS legacy_missing_svc_exec_cnt,
    (SELECT COUNT(*)::bigint FROM legacy_all WHERE arg_types = 'uuid' AND svc_acl_exec IS NOT TRUE) AS legacy_missing_svc_acl_cnt,
    (SELECT COUNT(*)::bigint FROM legacy_all WHERE owner_is_trusted IS NOT TRUE) AS legacy_untrusted_owner_cnt,
    (SELECT COUNT(*)::bigint FROM legacy_all WHERE proacl_is_null IS TRUE) AS legacy_proacl_null_cnt,
    (SELECT COUNT(*)::bigint FROM legacy_all WHERE unexpected_acl_cnt <> 0) AS legacy_unexpected_acl_cnt,
    COALESCE(
      (
        SELECT pg_catalog.string_agg(arg_types || '->[' || unexpected_acl_list || ']', '; ' ORDER BY arg_types COLLATE "C")
        FROM legacy_all
        WHERE unexpected_acl_cnt <> 0
      ),
      'none'
    ) AS legacy_unexpected_acl_list,
    (SELECT COUNT(*)::bigint FROM legacy_all WHERE non_exec_cnt <> 0) AS legacy_non_exec_cnt,
    (SELECT COUNT(*)::bigint FROM legacy_all WHERE has_grant_option IS TRUE) AS legacy_grant_opt_cnt,
    (SELECT COUNT(*)::bigint FROM legacy_all WHERE has_unexpected_grantor IS TRUE) AS legacy_bad_grantor_cnt,
    (
      SELECT COUNT(*)::bigint
      FROM legacy_all
      WHERE (body_clean ~* '\m(?:delete\s+from|truncate(?:\s+table)?)\s+(?:only\s+)?(?:(?:"public"|public)\.)?(?:"subscribed_websites"|subscribed_websites\M)')
         OR NOT (
           body_clean ~* '\mraise\s+exception\M'
           AND body_clean ~* '\mis\s+disabled\M'
           AND body_clean ~* '\madmin_permanently_delete_website\M'
         )
    ) AS legacy_active_or_not_stub_cnt,
    (SELECT COUNT(*)::bigint FROM legacy_all WHERE is_secdef IS TRUE) AS legacy_secdef_cnt,
    (SELECT COUNT(*)::bigint FROM legacy_all WHERE sp_ok IS NOT TRUE) AS legacy_bad_sp_cnt,
    COALESCE((SELECT body_sha256 FROM legacy_all WHERE arg_types = 'uuid' LIMIT 1), 'absent') AS legacy_sha256,

    (SELECT COUNT(*)::bigint FROM other_scan WHERE has_direct_del AND NOT calls_safe) AS other_bypass_cnt,
    COALESCE((SELECT pg_catalog.string_agg(sig_label, ', ' ORDER BY sig_label COLLATE "C") FROM other_scan WHERE has_direct_del AND NOT calls_safe), 'none') AS other_bypass_list,
    (SELECT COUNT(*)::bigint FROM other_scan WHERE has_dyn_del) AS other_dyn_cnt,
    COALESCE((SELECT pg_catalog.string_agg(sig_label, ', ' ORDER BY sig_label COLLATE "C") FROM other_scan WHERE has_dyn_del), 'none') AS other_dyn_list,
    (SELECT COUNT(*)::bigint FROM other_scan WHERE has_direct_del AND calls_safe) AS other_dual_cnt,
    COALESCE((SELECT pg_catalog.string_agg(sig_label, ', ' ORDER BY sig_label COLLATE "C") FROM other_scan WHERE has_direct_del AND calls_safe), 'none') AS other_dual_list,

    (pg_catalog.to_regclass('public.website_deletion_storage_cleanups') IS NOT NULL) AS has_cleanup_tbl,
    COALESCE((SELECT c.relrowsecurity FROM pg_catalog.pg_class c WHERE c.oid = pg_catalog.to_regclass('public.website_deletion_storage_cleanups')), false) AS cleanup_rls,
    COALESCE((SELECT (pg_catalog.pg_get_userbyid(c.relowner)::text IN ('postgres', 'supabase_admin')) FROM pg_catalog.pg_class c WHERE c.oid = pg_catalog.to_regclass('public.website_deletion_storage_cleanups')), false) AS cleanup_owner_trusted,
    EXISTS (
      SELECT 1
      FROM pg_catalog.pg_class c
      WHERE c.oid = pg_catalog.to_regclass('public.website_deletion_storage_cleanups')
        AND c.relrowsecurity IS TRUE
        AND COALESCE(pg_catalog.pg_get_userbyid(c.relowner)::text, '') IN ('postgres', 'supabase_admin')
        AND rf.has_anon IS TRUE
        AND rf.has_auth IS TRUE
        AND rf.has_svc IS TRUE
        AND c.relacl IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM pg_catalog.aclexplode(c.relacl) a WHERE a.grantee = 0::oid)
        AND NOT EXISTS (SELECT 1 FROM pg_catalog.aclexplode(c.relacl) a WHERE a.is_grantable IS TRUE)
        AND NOT EXISTS (
          SELECT 1
          FROM pg_catalog.aclexplode(c.relacl) a
          WHERE a.grantor <> c.relowner
            AND COALESCE(pg_catalog.pg_get_userbyid(a.grantor)::text, '') NOT IN ('postgres', 'supabase_admin')
        )
        AND NOT (CASE WHEN rf.has_anon THEN pg_catalog.has_table_privilege('anon'::name, c.oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER') ELSE true END)
        AND NOT (CASE WHEN rf.has_auth THEN pg_catalog.has_table_privilege('authenticated'::name, c.oid, 'INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER') ELSE true END)
        AND (CASE WHEN rf.has_svc THEN (
          pg_catalog.has_table_privilege('service_role'::name, c.oid, 'SELECT')
          AND pg_catalog.has_table_privilege('service_role'::name, c.oid, 'INSERT')
          AND pg_catalog.has_table_privilege('service_role'::name, c.oid, 'UPDATE')
          AND pg_catalog.has_table_privilege('service_role'::name, c.oid, 'DELETE')
        ) ELSE false END)
        AND (
          SELECT COUNT(DISTINCT a.privilege_type)
          FROM pg_catalog.aclexplode(c.relacl) a
          JOIN pg_catalog.pg_roles r ON r.oid = a.grantee
          WHERE r.rolname = 'service_role'
            AND a.privilege_type IN ('SELECT', 'INSERT', 'UPDATE', 'DELETE')
        ) = 4
        AND NOT EXISTS (
          SELECT 1
          FROM pg_catalog.aclexplode(c.relacl) a
          LEFT JOIN pg_catalog.pg_roles r ON r.oid = a.grantee
          WHERE a.grantee <> c.relowner AND (COALESCE(r.rolname::text, '') NOT IN ('service_role', 'authenticated') OR (r.rolname = 'authenticated' AND a.privilege_type <> 'SELECT'))
        )
    ) AS cleanup_strict_acl_ok,
    (pg_catalog.to_regclass('public.storage_deletion_reservations') IS NOT NULL) AS has_res_tbl,
    COALESCE((SELECT c.relrowsecurity FROM pg_catalog.pg_class c WHERE c.oid = pg_catalog.to_regclass('public.storage_deletion_reservations')), false) AS res_rls,
    COALESCE((SELECT (pg_catalog.pg_get_userbyid(c.relowner)::text IN ('postgres', 'supabase_admin')) FROM pg_catalog.pg_class c WHERE c.oid = pg_catalog.to_regclass('public.storage_deletion_reservations')), false) AS res_owner_trusted,
    EXISTS (
      SELECT 1
      FROM pg_catalog.pg_class c
      WHERE c.oid = pg_catalog.to_regclass('public.storage_deletion_reservations')
        AND c.relrowsecurity IS TRUE
        AND COALESCE(pg_catalog.pg_get_userbyid(c.relowner)::text, '') IN ('postgres', 'supabase_admin')
        AND rf.has_anon IS TRUE
        AND rf.has_auth IS TRUE
        AND rf.has_svc IS TRUE
        AND c.relacl IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM pg_catalog.aclexplode(c.relacl) a WHERE a.grantee = 0::oid)
        AND NOT EXISTS (SELECT 1 FROM pg_catalog.aclexplode(c.relacl) a WHERE a.is_grantable IS TRUE)
        AND NOT EXISTS (
          SELECT 1
          FROM pg_catalog.aclexplode(c.relacl) a
          WHERE a.grantor <> c.relowner
            AND COALESCE(pg_catalog.pg_get_userbyid(a.grantor)::text, '') NOT IN ('postgres', 'supabase_admin')
        )
        AND NOT (CASE WHEN rf.has_anon THEN pg_catalog.has_table_privilege('anon'::name, c.oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER') ELSE true END)
        AND NOT (CASE WHEN rf.has_auth THEN pg_catalog.has_table_privilege('authenticated'::name, c.oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER') ELSE true END)
        AND (CASE WHEN rf.has_svc THEN (
          pg_catalog.has_table_privilege('service_role'::name, c.oid, 'SELECT')
          AND pg_catalog.has_table_privilege('service_role'::name, c.oid, 'INSERT')
          AND pg_catalog.has_table_privilege('service_role'::name, c.oid, 'UPDATE')
          AND pg_catalog.has_table_privilege('service_role'::name, c.oid, 'DELETE')
        ) ELSE false END)
        AND (
          SELECT COUNT(DISTINCT a.privilege_type)
          FROM pg_catalog.aclexplode(c.relacl) a
          JOIN pg_catalog.pg_roles r ON r.oid = a.grantee
          WHERE r.rolname = 'service_role'
            AND a.privilege_type IN ('SELECT', 'INSERT', 'UPDATE', 'DELETE')
        ) = 4
        AND NOT EXISTS (
          SELECT 1
          FROM pg_catalog.aclexplode(c.relacl) a
          LEFT JOIN pg_catalog.pg_roles r ON r.oid = a.grantee
          WHERE a.grantee <> c.relowner AND r.rolname IS DISTINCT FROM 'service_role'
        )
    ) AS res_strict_acl_ok,
    (pg_catalog.to_regclass('public.website_lifecycle_audit_logs') IS NOT NULL) AS has_audit_tbl,
    (SELECT missing_helpers FROM helper_stats) AS missing_helpers,
    (SELECT exposed_helpers FROM helper_stats) AS exposed_helpers,
    (SELECT exposed_helper_list FROM helper_stats) AS exposed_helper_list,

    (SELECT sdr_chk_total_cnt FROM sdr_status_chk) AS sdr_chk_total_cnt,
    (SELECT sdr_chk_unvalidated_cnt FROM sdr_status_chk) AS sdr_chk_unvalidated_cnt,
    (SELECT sdr_chk_exact_3state_cnt FROM sdr_status_chk) AS sdr_chk_exact_3state_cnt,
    (SELECT sdr_chk_other_valid_cnt FROM sdr_status_chk) AS sdr_chk_other_valid_cnt,
    (SELECT sdr_chk_summary FROM sdr_status_chk) AS sdr_chk_summary,
    (SELECT guard_fn_key_info FROM guard_src) AS guard_fn_key_info,

    (SELECT COUNT(*)::bigint FROM prod_site_fks) AS fk_cnt,
    (SELECT COUNT(*)::bigint FROM prod_site_fks WHERE ref_table = 'public.subscribed_websites' AND ref_cols = ARRAY['id']::text[] AND convalidated IS TRUE) AS fk_valid_cnt,
    COALESCE((SELECT confdeltype FROM prod_site_fks WHERE ref_table = 'public.subscribed_websites' AND ref_cols = ARRAY['id']::text[] LIMIT 1), 'missing') AS fk_deltype,
    COALESCE((SELECT pg_catalog.string_agg(conname || '(' || confdeltype || ',valid=' || convalidated || ')', ', ' ORDER BY conname COLLATE "C") FROM prod_site_fks), 'none') AS fk_summary,
    EXISTS (SELECT 1 FROM scope_trig) AS trig_exists,
    COALESCE((SELECT is_enabled FROM scope_trig LIMIT 1), false) AS trig_enabled,
    COALESCE((SELECT allows_null FROM scope_trig LIMIT 1), false) AS trig_allows_null,
    (
      SELECT COUNT(*)::bigint
      FROM public.products p
      LEFT JOIN public.subscribed_websites sw ON sw.id = p.website_id
      WHERE p.website_id IS NOT NULL AND sw.id IS NULL
    ) AS dangling_site_fk_rows,

    (SELECT COUNT(*)::bigint FROM public.products) AS total_products,
    (SELECT COUNT(*)::bigint FROM null_prods) AS null_total,
    (SELECT COUNT(DISTINCT COALESCE(store_id::text, 'NULL_STORE_ID'))::bigint FROM null_prods) AS null_stores,
    (SELECT COUNT(*)::bigint FROM null_prods WHERE cross_refs > 0) AS null_cross_store,
    (SELECT COUNT(*)::bigint FROM null_prods WHERE cross_refs = 0 AND same_live > 0) AS null_ref_live,
    (SELECT COUNT(*)::bigint FROM null_prods WHERE cross_refs = 0 AND same_live = 0 AND same_dm > 0) AS null_ref_dm,
    (SELECT COUNT(*)::bigint FROM null_prods WHERE cross_refs = 0 AND same_live = 0 AND same_dm = 0) AS null_unref,
    (SELECT COUNT(*)::bigint FROM null_prods WHERE cross_refs = 0 AND same_live = 0 AND same_dm = 0 AND store_has_surviving_site AND status_norm = 'active' AND is_visible_state = 'true') AS null_unref_act_vis_with_site,
    (SELECT COUNT(*)::bigint FROM null_prods WHERE cross_refs = 0 AND same_live = 0 AND same_dm = 0 AND has_non_generic_cat) AS null_unref_non_generic_cat,
    (SELECT COUNT(*)::bigint FROM null_prods WHERE store_has_surviving_site AND status_norm = 'active' AND is_visible_state = 'true') AS null_act_vis_with_site,

    EXISTS (
      SELECT 1
      FROM pg_catalog.pg_attribute a
      JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
      JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relname = 'products' AND a.attname = 'is_visible' AND NOT a.attisdropped AND a.attnum > 0
    ) AS has_is_visible_col,
    (
      SELECT COUNT(*)::bigint
      FROM public.products p
      WHERE COALESCE(NULLIF(pg_catalog.lower(pg_catalog.btrim(pg_catalog.to_jsonb(p) ->> 'status')), ''), '') NOT IN ('active', 'draft', 'archived')
    ) AS unexpected_status_rows,
    (
      SELECT COUNT(*)::bigint
      FROM public.products p
      WHERE pg_catalog.lower(pg_catalog.btrim(COALESCE(pg_catalog.to_jsonb(p) ->> 'is_visible', ''))) NOT IN ('true', 'false')
    ) AS null_is_visible_rows
  FROM role_flags rf
),
eval AS (
  SELECT
    m.*,
    -- A07 / M10-M11: exact count and first-occurrence ordering before deleting subscribed_websites
    (SELECT COUNT(*)::integer FROM pg_catalog.regexp_matches(m.perm_lower, '\mdelete\s+from\s+(?:only\s+)?(?:(?:"public"|public)\.)?(?:"subscribed_websites"|subscribed_websites\M)', 'g') AS rm) AS del_sw_cnt,
    (SELECT COUNT(*)::integer FROM pg_catalog.regexp_matches(m.perm_lower, '\mtruncate\s+(?:table\s+)?(?:only\s+)?(?:(?:"public"|public)\.)?(?:"subscribed_websites"|subscribed_websites\M)', 'g') AS rm) AS trunc_sw_cnt,
    pg_catalog.strpos(m.perm_lower, 'update public.products set website_id = null where id = any(v_preserved_shared_product_ids)') AS pos_upd_shared,
    pg_catalog.strpos(m.perm_lower, 'delete from public.products where id = any(v_exclusive_product_ids)') AS pos_del_excl,
    pg_catalog.strpos(m.perm_lower, 'delete from public.subscribed_websites where id = p_website_id') AS pos_del_sw,

    -- A11 / M17: deterministic candidate path ordering, non-empty filter, and single assignment
    (m.perm_lower ~ '\mselect\s+coalesce\s*\(\s*(?:pg_catalog\.)?array_agg\s*\(\s*p_cand\s+order\s+by\s+(?:pg_catalog\.)?lower\s*\(\s*p_cand\s*\)(?:\s+asc)?\s*,\s*p_cand(?:\s+asc)?\s*\)\s*,\s*array\s*\[\s*\]\s*::\s*text\s*\[\s*\]\s*\)\s+into\s+(?:strict\s+)?v_all_candidate_paths\s+from\s*\(\s*select\s+distinct\s+p_cand\s+from\s+(?:pg_catalog\.)?unnest\s*\(\s*(?:pg_catalog\.)?array_cat\s*\(\s*coalesce\s*\(\s*v_candidate_prod_paths\s*,\s*array\s*\[\s*\]\s*::\s*text\s*\[\s*\]\s*\)\s*,\s*coalesce\s*\(\s*v_candidate_site_paths\s*,\s*array\s*\[\s*\]\s*::\s*text\s*\[\s*\]\s*\)\s*\)\s*\)\s+as\s+p_cand\s+where\s+nullif\s*\(\s*(?:pg_catalog\.)?btrim\s*\(\s*coalesce\s*\(\s*p_cand\s*,\s*''''\s*\)\s*\)\s*,\s*''''\s*\)\s+is\s+not\s+null\s*\)\s*(?:as\s+)?uniq_cands\s*;') AS has_cand_sort_exact,
    (m.perm_lower ~ '\mv_all_candidate_paths\s+(?:pg_catalog\.)?text\s*\[\s*\]\s*(?::=|=(?!=|>)|\mdefault\M)\s*array\s*\[\s*\]\s*::\s*text\s*\[\s*\]\s*;') AS has_cand_decl_empty,
    (SELECT COUNT(*)::integer FROM pg_catalog.regexp_matches(m.perm_lower, '\mv_all_candidate_paths\s+(?:pg_catalog\.)?(?:constant\s+)?text\s*\[\s*\]', 'g') AS rm) AS cand_decl_cnt,
    (SELECT COUNT(*)::integer FROM pg_catalog.regexp_matches(m.perm_lower, '(?:(?:;|(?:\m(?:begin|then|else|loop)\M))\s*v_all_candidate_paths\s*(?::=|=(?!=|>))|\mv_all_candidate_paths\s*:=|\minto\s+(?:strict\s+)?(?:[a-z_][a-z0-9_$.]*\s*,\s*)*v_all_candidate_paths\M|\m(?:for|foreach)\s+v_all_candidate_paths\s+in\M)', 'g') AS rm) AS cand_assign_cnt,
    (m.perm_lower ~ '\morder\s+by\s+(?:pg_catalog\.)?lower\s*\(\s*p_cand\s*\)') AS has_any_cand_lower_sort,

    -- A12 / M18: single ordered regex + strpos + exact occurrence counts (= 1)
    (SELECT COUNT(*)::integer FROM pg_catalog.regexp_matches(m.perm_lower, '''website_cleanup:''', 'g') AS rm) AS site_lock_occ_cnt,
    (SELECT COUNT(*)::integer FROM pg_catalog.regexp_matches(m.perm_lower, '''storage_path:''', 'g') AS rm) AS storage_lock_occ_cnt,
    (SELECT COUNT(*)::integer FROM pg_catalog.regexp_matches(m.perm_lower, '\mfind_surviving_website_asset_references\M', 'g') AS rm) AS find_refs_occ_cnt,
    pg_catalog.strpos(m.perm_lower, '''website_cleanup:''') AS pos_site_lock,
    pg_catalog.strpos(m.perm_lower, '''storage_path:''') AS pos_storage_lock,
    pg_catalog.strpos(m.perm_lower, 'public.find_surviving_website_asset_references') AS pos_find_refs,
    (m.perm_lower ~ '\mperform\s+(?:pg_catalog\.)?pg_advisory_xact_lock\s*\(\s*(?:pg_catalog\.)?hashtextextended\s*\(\s*''website_cleanup:''\s*\|\|\s*p_website_id\s*::\s*text\s*,\s*0\s*\)\s*\)\s*;.*\mfor\s+v_rel_lower\s+in\s+select\s+distinct\s+(?:pg_catalog\.)?lower\s*\(\s*p\s*\)\s+as\s+pl\s+from\s+(?:pg_catalog\.)?unnest\s*\(\s*v_all_candidate_paths\s*\)\s+as\s+p\s+order\s+by\s+pl(?:\s+asc)?\s+loop\s+perform\s+(?:pg_catalog\.)?pg_advisory_xact_lock\s*\(\s*(?:pg_catalog\.)?hashtextextended\s*\(\s*''storage_path:''\s*\|\|\s*v_rel_lower\s*,\s*0\s*\)\s*\)\s*;\s*end\s+loop\s*;.*\mpublic\.find_surviving_website_asset_references\s*\(\s*v_all_candidate_paths\s*,\s*p_website_id\s*,\s*v_all_deleted_product_ids\s*,\s*v_exclusive_store_id\s*\)') AS has_lock_order_single,
    (m.perm_lower ~ '\morder\s+by\M[^;]*\mloop\s+perform\M[^;]*pg_advisory_xact_lock[^;]*''storage_path:''') AS has_ordered_lock_loop_raw,

    -- A13 / M19: owner-scoped /general/ eligibility after surviving-reference exclusion (path/segment counts only)
    pg_catalog.strpos(m.perm_lower, 'if v_rel_lower = any(coalesce(v_referenced_paths_lower') AS pos_ref_branch,
    pg_catalog.strpos(m.perm_lower, '''/general/''') AS pos_general,
    (SELECT COUNT(*)::integer FROM pg_catalog.regexp_matches(m.perm_lower, '/general/', 'g') AS rm) AS general_path_cnt,
    (SELECT COUNT(*)::integer FROM pg_catalog.regexp_matches(m.perm_lower, '(?:/general(?:/|''|%|\s*\|\|)|''general/''|''general''\s*\|\|\s*''/'')', 'g') AS rm) AS general_seg_cnt,
    (m.perm_lower ~ '\mif\s+v_rel_lower\s*=\s*any\s*\(\s*coalesce\s*\(\s*v_referenced_paths_lower\s*,\s*array\s*\[\s*\]\s*::\s*text\s*\[\s*\]\s*\)\s*\)\s+then\s+v_preserved_reference_paths\s*:=\s*v_preserved_reference_paths\s*\|\|\s*(?:pg_catalog\.)?jsonb_build_array\s*\(\s*v_rel_storage_path\s*\)\s*;\s*elsif\s*\([^;]*\mv_site\.user_id\s+is\s+not\s+null\s+and\s+v_rel_lower\s+like\s*\(\s*(?:pg_catalog\.)?lower\s*\(\s*v_site\.user_id\s*::\s*text\s*\|\|\s*''/general/''\s*\)\s*\|\|\s*''%''\s*\)[^;]*\)\s+then\s+v_cleanup_object_paths\s*:=') AS has_general_elig_exact,
    (m.perm_lower ~ '\mv_site\.user_id\s+is\s+not\s+null\s+and\M[^;]*''/general/''') AS has_general_owner_guard_raw,

    -- A14 / M20: /general/ exclusion from recursive scope prefixes, exact guard, assignment forms, INSERT binding
    (m.perm_lower ~ '\mv_scope_prefixes\s+(?:pg_catalog\.)?jsonb\s*(?::=|=(?!=|>)|\mdefault\M)\s*''\[\]''::jsonb\s*;') AS has_scope_decl_empty,
    (SELECT COUNT(*)::integer FROM pg_catalog.regexp_matches(m.perm_lower, '\mv_scope_prefixes\s+(?:pg_catalog\.)?(?:constant\s+)?jsonb\M', 'g') AS rm) AS scope_decl_cnt,
    (SELECT COUNT(*)::integer FROM pg_catalog.regexp_matches(m.perm_lower, '(?:(?:;|(?:\m(?:begin|then|else|loop)\M))\s*v_scope_prefixes\s*(?::=|=(?!=|>))|\mv_scope_prefixes\s*:=|\minto\s+(?:strict\s+)?(?:[a-z_][a-z0-9_$.]*\s*,\s*)*v_scope_prefixes\M|\m(?:for|foreach)\s+v_scope_prefixes\s+in\M)', 'g') AS rm) AS scope_prefix_assign_cnt,
    (SELECT COUNT(*)::integer FROM pg_catalog.regexp_matches(m.perm_lower, '''cleanupscopeprefixes''', 'g') AS rm) AS scope_ret_obj_cnt,
    (SELECT COUNT(*)::integer FROM pg_catalog.regexp_matches(m.perm_lower, '\minsert\s+into\s+(?:(?:"public"|public)\.)?(?:"website_deletion_storage_cleanups"|website_deletion_storage_cleanups\M)', 'g') AS rm) AS insert_cleanups_cnt,
    (SELECT COUNT(*)::integer FROM pg_catalog.regexp_matches(m.perm_lower, '\mupdate\s+(?:only\s+)?(?:(?:"public"|public)\.)?(?:"website_deletion_storage_cleanups"|website_deletion_storage_cleanups\M)', 'g') AS rm) AS update_cleanups_cnt,
    (m.perm_lower ~ '\mif\s+v_exclusive_store_id\s+is\s+not\s+null\s+and\s+not\s+v_is_shared_store\s+and\s+not\s+v_store_preserved\s+then\s+v_scope_prefixes\s*:=\s*v_scope_prefixes\s*\|\|\s*(?:pg_catalog\.)?jsonb_build_array\s*\(\s*v_site\.user_id\s*::\s*text\s*\|\|\s*''/''\s*\|\|\s*v_exclusive_store_id\s*::\s*text\s*\)\s*;\s*end\s+if\s*;') AS has_exclusive_store_guard,
    (m.perm_lower ~ '\mv_scope_prefixes\s*:=\s*(?:pg_catalog\.)?jsonb_build_array\s*\(\s*v_site\.user_id\s*::\s*text\s*\|\|\s*''/''\s*\|\|\s*p_website_id\s*::\s*text\s*\)\s*;\s*\mif\s+v_exclusive_store_id\s+is\s+not\s+null\s+and\s+not\s+v_is_shared_store\s+and\s+not\s+v_store_preserved\s+then\s+v_scope_prefixes\s*:=\s*v_scope_prefixes\s*\|\|\s*(?:pg_catalog\.)?jsonb_build_array\s*\(\s*v_site\.user_id\s*::\s*text\s*\|\|\s*''/''\s*\|\|\s*v_exclusive_store_id\s*::\s*text\s*\)\s*;\s*end\s+if\s*;') AS has_expected_scope_block,
    (m.perm_lower ~ '''cleanupscopeprefixes''\s*,\s*v_scope_prefixes\s*(?:,|\))') AS has_expected_scope_ret_obj,
    (m.perm_lower ~ '\minsert\s+into\s+public\.website_deletion_storage_cleanups\s*\(\s*website_id\s*,\s*audit_log_id\s*,\s*admin_id\s*,\s*owner_user_id\s*,\s*deleted_store_id\s*,\s*preserved_store_id\s*,\s*is_shared_store\s*,\s*store_preserved\s*,\s*store_preservation_reasons\s*,\s*subdomain\s*,\s*business_name\s*,\s*cleanup_scope_prefixes\s*,\s*cleanup_object_paths\s*,\s*preserved_reference_paths\s*,\s*manual_review_paths\s*,\s*manual_review_required\s*,\s*deleted_product_ids\s*,\s*cleanup_status\s*\)\s*values\s*\(\s*(?:(?:[^,()'']|''(?:''''|[^''])*''|\((?:[^()'']|''(?:''''|[^''])*''|\((?:[^()'']|''(?:''''|[^''])*'')*\))*\))+\s*,\s*){11}v_scope_prefixes\s*,\s*(?:(?:[^,()'']|''(?:''''|[^''])*''|\((?:[^()'']|''(?:''''|[^''])*''|\((?:[^()'']|''(?:''''|[^''])*'')*\))*\))+\s*,\s*){5}(?:[^,()'']|''(?:''''|[^''])*''|\((?:[^()'']|''(?:''''|[^''])*''|\((?:[^()'']|''(?:''''|[^''])*'')*\))*\))+\s*\)\s*returning\s+id\s+into\s+v_cleanup_job_id\s*;') AS has_insert_scope_binding,
    (
      m.perm_lower ~ '\mv_scope_prefixes\s+(?:pg_catalog\.)?(?:constant\s+)?jsonb\M[^;]*general'
      OR m.perm_lower ~ '(?:(?:;|(?:\m(?:begin|then|else|loop)\M))\s*v_scope_prefixes\s*(?::=|=(?!=|>))|\mv_scope_prefixes\s*:=)[^;]*general'
      OR m.perm_lower ~ '\mselect\M[^;]*general[^;]*\minto\s+(?:strict\s+)?(?:[a-z_][a-z0-9_$.]*\s*,\s*)*v_scope_prefixes\M'
      OR EXISTS (SELECT 1 FROM pg_catalog.regexp_matches(m.perm_lower, '''cleanupscopeprefixes''\s*,\s*((?:[^,()'']|''(?:''''|[^''])*''|\((?:[^()'']|''(?:''''|[^''])*''|\((?:[^()'']|''(?:''''|[^''])*'')*\))*\))+)', 'g') AS rm WHERE rm[1] ~ 'general')
      OR EXISTS (SELECT 1 FROM pg_catalog.regexp_matches(m.perm_lower, '\m(?:pg_catalog\.)?(?:jsonb_build_array|to_jsonb)\s*\(((?:[^()'']|''(?:''''|[^''])*''|\((?:[^()'']|''(?:''''|[^''])*''|\((?:[^()'']|''(?:''''|[^''])*''|\((?:[^()'']|''(?:''''|[^''])*'')*\))*\))*\))*)\)', 'g') AS rm WHERE rm[1] ~ 'general')
      OR EXISTS (SELECT 1 FROM pg_catalog.regexp_matches(m.perm_lower, '\mcleanup_scope_prefixes\s*=\s*((?:[^,();'']|''(?:''''|[^''])*''|\((?:[^()'']|''(?:''''|[^''])*''|\((?:[^()'']|''(?:''''|[^''])*'')*\))*\))+)', 'g') AS rm WHERE rm[1] ~ 'general')
      OR EXISTS (SELECT 1 FROM pg_catalog.regexp_matches(m.perm_lower, '\minsert\s+into\s+(?:(?:"public"|public)\.)?(?:"website_deletion_storage_cleanups"|website_deletion_storage_cleanups\M)\s*\(\s*website_id\s*,\s*audit_log_id\s*,\s*admin_id\s*,\s*owner_user_id\s*,\s*deleted_store_id\s*,\s*preserved_store_id\s*,\s*is_shared_store\s*,\s*store_preserved\s*,\s*store_preservation_reasons\s*,\s*subdomain\s*,\s*business_name\s*,\s*cleanup_scope_prefixes\s*,\s*cleanup_object_paths\s*,\s*preserved_reference_paths\s*,\s*manual_review_paths\s*,\s*manual_review_required\s*,\s*deleted_product_ids\s*,\s*cleanup_status\s*\)\s*values\s*\(\s*(?:(?:[^,()'']|''(?:''''|[^''])*''|\((?:[^()'']|''(?:''''|[^''])*''|\((?:[^()'']|''(?:''''|[^''])*'')*\))*\))+\s*,\s*){11}((?:[^,()'']|''(?:''''|[^''])*''|\((?:[^()'']|''(?:''''|[^''])*''|\((?:[^()'']|''(?:''''|[^''])*'')*\))*\))+)\s*,\s*(?:(?:[^,()'']|''(?:''''|[^''])*''|\((?:[^()'']|''(?:''''|[^''])*''|\((?:[^()'']|''(?:''''|[^''])*'')*\))*\))+\s*,\s*){5}(?:[^,()'']|''(?:''''|[^''])*''|\((?:[^()'']|''(?:''''|[^''])*''|\((?:[^()'']|''(?:''''|[^''])*'')*\))*\))+\s*\)', 'g') AS rm WHERE rm[1] ~ 'general')
    ) AS general_in_scope_prefixes,

    -- A15 / M21: anchored cleanup gate, reservation upsert (all 9 DO UPDATE columns), reversed/paren OR guard
    (SELECT COUNT(*)::integer FROM pg_catalog.regexp_matches(m.perm_lower, '\minsert\s+into\s+(?:(?:"public"|public)\.)?(?:"storage_deletion_reservations"|storage_deletion_reservations\M)', 'g') AS rm) AS insert_res_cnt,
    (m.perm_lower ~ '\mv_initial_cleanup_status\s*:=\s*case\s+when\s+v_manual_review_required\s+and\s+(?:pg_catalog\.)?jsonb_array_length\s*\(\s*v_cleanup_object_paths\s*\)\s*=\s*0\s+then\s+''manual_review_required''\s+else\s+''pending''\s+end\s*;') AS has_init_cleanup_status,
    (SELECT COUNT(*)::integer FROM pg_catalog.regexp_matches(m.perm_lower, '(?:(?:;|(?:\m(?:begin|then|else|loop)\M))\s*v_initial_cleanup_status\s*(?::=|=(?!=|>))|\mv_initial_cleanup_status\s*:=|\minto\s+(?:strict\s+)?(?:[a-z_][a-z0-9_$.]*\s*,\s*)*v_initial_cleanup_status\M|\m(?:for|foreach)\s+v_initial_cleanup_status\s+in\M)', 'g') AS rm) AS init_status_assign_cnt,
    (m.perm_lower ~ '\mif\s+\(*\s*(?:v_site\.user_id\s+is\s+not\s+null\s*\)*\s+or\s+\(*\s*(?:v_manual_review_required|coalesce\s*\(\s*v_manual_review_required\s*,\s*false\s*\))|(?:v_manual_review_required|coalesce\s*\(\s*v_manual_review_required\s*,\s*false\s*\))\s*\)*\s+or\s+\(*\s*v_site\.user_id\s+is\s+not\s+null)\s*\)*\s+then\M') AS has_or_manual_gate,
    (m.perm_lower ~ '\minsert\s+into\s+public\.storage_deletion_reservations\s*\(\s*object_path\s*,\s*object_path_lower\s*,\s*website_id\s*,\s*owner_user_id\s*,\s*store_id\s*,\s*store_preserved\s*,\s*status\s*,\s*reserved_at\s*,\s*expires_at\s*,\s*updated_at\s*\)\s*select\s+cand\s*,\s*(?:pg_catalog\.)?lower\s*\(\s*cand\s*\)\s*,\s*p_website_id\s*,\s*v_site\.user_id\s*,\s*v_locked_store_id\s*,\s*\(?\s*v_exclusive_store_id\s+is\s+null\s*\)?\s*,\s*''reserved''\s*,\s*(?:pg_catalog\.)?now\s*\(\s*\)\s*,\s*(?:pg_catalog\.)?now\s*\(\s*\)\s*\+\s*interval\s*''15 minutes''\s*,\s*(?:pg_catalog\.)?now\s*\(\s*\)\s+from\s+(?:pg_catalog\.)?jsonb_array_elements_text\s*\(\s*v_cleanup_object_paths\s*\)\s+(?:as\s+)?cand\s+on\s+conflict\s*\(\s*object_path_lower\s*\)\s+do\s+update\s+set\s+object_path\s*=\s*excluded\.object_path\s*,\s*website_id\s*=\s*excluded\.website_id\s*,\s*owner_user_id\s*=\s*excluded\.owner_user_id\s*,\s*store_id\s*=\s*excluded\.store_id\s*,\s*store_preserved\s*=\s*excluded\.store_preserved\s*,\s*status\s*=\s*case\s+when\s+public\.storage_deletion_reservations\.status\s*=\s*''referenced_aborted''\s+then\s+''referenced_aborted''\s+else\s+''reserved''\s+end\s*,\s*reserved_at\s*=\s*(?:pg_catalog\.)?now\s*\(\s*\)\s*,\s*expires_at\s*=\s*(?:pg_catalog\.)?now\s*\(\s*\)\s*\+\s*interval\s*''15 minutes''\s*,\s*updated_at\s*=\s*(?:pg_catalog\.)?now\s*\(\s*\)\s*;') AS has_anchored_res_upsert,
    (m.perm_lower ~ '\mif\s+v_site\.user_id\s+is\s+not\s+null\s+then\s+\mv_scope_prefixes\s*:=\s*(?:pg_catalog\.)?jsonb_build_array\s*\(\s*v_site\.user_id\s*::\s*text\s*\|\|\s*''/''\s*\|\|\s*p_website_id\s*::\s*text\s*\)\s*;\s*\mif\s+v_exclusive_store_id\s+is\s+not\s+null\s+and\s+not\s+v_is_shared_store\s+and\s+not\s+v_store_preserved\s+then\s+v_scope_prefixes\s*:=\s*v_scope_prefixes\s*\|\|\s*(?:pg_catalog\.)?jsonb_build_array\s*\(\s*v_site\.user_id\s*::\s*text\s*\|\|\s*''/''\s*\|\|\s*v_exclusive_store_id\s*::\s*text\s*\)\s*;\s*end\s+if\s*;\s*\minsert\s+into\s+public\.website_deletion_storage_cleanups\s*\(\s*website_id\s*,\s*audit_log_id\s*,\s*admin_id\s*,\s*owner_user_id\s*,\s*deleted_store_id\s*,\s*preserved_store_id\s*,\s*is_shared_store\s*,\s*store_preserved\s*,\s*store_preservation_reasons\s*,\s*subdomain\s*,\s*business_name\s*,\s*cleanup_scope_prefixes\s*,\s*cleanup_object_paths\s*,\s*preserved_reference_paths\s*,\s*manual_review_paths\s*,\s*manual_review_required\s*,\s*deleted_product_ids\s*,\s*cleanup_status\s*\)\s*values\s*\(\s*(?:(?:[^,()'']|''(?:''''|[^''])*''|\((?:[^()'']|''(?:''''|[^''])*''|\((?:[^()'']|''(?:''''|[^''])*'')*\))*\))+\s*,\s*){11}v_scope_prefixes\s*,\s*(?:(?:[^,()'']|''(?:''''|[^''])*''|\((?:[^()'']|''(?:''''|[^''])*''|\((?:[^()'']|''(?:''''|[^''])*'')*\))*\))+\s*,\s*){5}v_initial_cleanup_status\s*\)\s*returning\s+id\s+into\s+v_cleanup_job_id\s*;\s*if\s+(?:pg_catalog\.)?jsonb_array_length\s*\(\s*v_cleanup_object_paths\s*\)\s*>\s*0\s+then\s+\minsert\s+into\s+public\.storage_deletion_reservations\s*\(\s*object_path\s*,\s*object_path_lower\s*,\s*website_id\s*,\s*owner_user_id\s*,\s*store_id\s*,\s*store_preserved\s*,\s*status\s*,\s*reserved_at\s*,\s*expires_at\s*,\s*updated_at\s*\)\s*select\s+cand\s*,\s*(?:pg_catalog\.)?lower\s*\(\s*cand\s*\)\s*,\s*p_website_id\s*,\s*v_site\.user_id\s*,\s*v_locked_store_id\s*,\s*\(?\s*v_exclusive_store_id\s+is\s+null\s*\)?\s*,\s*''reserved''\s*,\s*(?:pg_catalog\.)?now\s*\(\s*\)\s*,\s*(?:pg_catalog\.)?now\s*\(\s*\)\s*\+\s*interval\s*''15 minutes''\s*,\s*(?:pg_catalog\.)?now\s*\(\s*\)\s+from\s+(?:pg_catalog\.)?jsonb_array_elements_text\s*\(\s*v_cleanup_object_paths\s*\)\s+(?:as\s+)?cand\s+on\s+conflict\s*\(\s*object_path_lower\s*\)\s+do\s+update\s+set\s+object_path\s*=\s*excluded\.object_path\s*,\s*website_id\s*=\s*excluded\.website_id\s*,\s*owner_user_id\s*=\s*excluded\.owner_user_id\s*,\s*store_id\s*=\s*excluded\.store_id\s*,\s*store_preserved\s*=\s*excluded\.store_preserved\s*,\s*status\s*=\s*case\s+when\s+public\.storage_deletion_reservations\.status\s*=\s*''referenced_aborted''\s+then\s+''referenced_aborted''\s+else\s+''reserved''\s+end\s*,\s*reserved_at\s*=\s*(?:pg_catalog\.)?now\s*\(\s*\)\s*,\s*expires_at\s*=\s*(?:pg_catalog\.)?now\s*\(\s*\)\s*\+\s*interval\s*''15 minutes''\s*,\s*updated_at\s*=\s*(?:pg_catalog\.)?now\s*\(\s*\)\s*;\s*end\s+if\s*;\s*elsif\s+v_manual_review_required\s+or\s+pg_catalog\.jsonb_array_length\s*\(\s*v_cleanup_object_paths\s*\)\s*>\s*0\s+then') AS has_anchored_cleanup_gate,
    (m.perm_lower ~ '\mstatus\s+(?:in\s*\([^)]*(?:''manual_review''|''failed'')|=\s*any\s*\([^)]*(?:''manual_review''|''failed''))') AS has_6state_res_status,
    -- A16 / M22: Finding 2 ownerless fail-closed persistence + zero reservations
    (
      (m.perm_lower ~ '\melsif\s+v_manual_review_required\s+or\s+pg_catalog\.jsonb_array_length\s*\(\s*v_cleanup_object_paths\s*\)\s*>\s*0\s+then\s+if\s+pg_catalog\.jsonb_array_length\s*\(\s*v_cleanup_object_paths\s*\)\s*>\s*0\s+then\s+select\s+coalesce\s*\(\s*pg_catalog\.jsonb_agg\s*\(\s*mp\s+order\s+by\s+mp\s*\)\s*,\s*''\[\]''::jsonb\s*\)\s+into\s+v_manual_review_paths\s+from\s*\(\s*select\s+distinct\s+pg_catalog\.btrim\s*\(\s*x\s*\)\s+as\s+mp\M.*v_cleanup_object_paths\s*:=\s*''\[\]''::jsonb\s*;\s*end\s+if\s*;\s*v_scope_prefixes\s*:=\s*''\[\]''::jsonb\s*;\s*v_manual_review_required\s*:=\s*true\s*;\s*v_initial_cleanup_status\s*:=\s*''manual_review_required''\s*;\s*insert\s+into\s+public\.website_deletion_storage_cleanups\s*\(\s*website_id\s*,\s*audit_log_id\s*,\s*admin_id\s*,\s*owner_user_id\s*,\s*deleted_store_id\s*,\s*preserved_store_id\s*,\s*is_shared_store\s*,\s*store_preserved\s*,\s*store_preservation_reasons\s*,\s*subdomain\s*,\s*business_name\s*,\s*cleanup_scope_prefixes\s*,\s*cleanup_object_paths\s*,\s*preserved_reference_paths\s*,\s*manual_review_paths\s*,\s*manual_review_required\s*,\s*deleted_product_ids\s*,\s*cleanup_status\s*\)\s*values\s*\(\s*p_website_id\s*,\s*v_audit_id\s*,\s*p_admin_id\s*,\s*null\s*,\s*null\s*,\s*v_locked_store_id\s*,\s*v_is_shared_store\s*,\s*true\s*,\s*pg_catalog\.to_jsonb\s*\(\s*coalesce\s*\(\s*v_store_preserve_reasons\s*,\s*array\[\]::text\[\]\s*\)\s*\)\s*,\s*v_site_subdomain\s*,\s*v_site\.business_name\s*,\s*''\[\]''::jsonb\s*,\s*''\[\]''::jsonb\s*,\s*v_preserved_reference_paths\s*,\s*v_manual_review_paths\s*,\s*true\s*,\s*pg_catalog\.to_jsonb\s*\(\s*coalesce\s*\(\s*v_exclusive_product_ids\s*,\s*array\[\]::uuid\[\]\s*\)\s*\)\s*,\s*''manual_review_required''\s*\)\s*returning\s+id\s+into\s+v_cleanup_job_id\s*;\s*end\s+if\s*;')
      AND NOT EXISTS (
        SELECT 1
        FROM pg_catalog.regexp_matches(
          m.perm_lower,
          '\melsif\s+v_manual_review_required\s+or\s+pg_catalog\.jsonb_array_length\s*\(\s*v_cleanup_object_paths\s*\)\s*>\s*0\s+then(.*?)returning\s+id\s+into\s+v_cleanup_job_id\s*;\s*end\s+if\s*;',
          'g'
        ) AS obr
        WHERE obr[1] ~ 'storage_deletion_reservations'
      )
    ) AS has_ownerless_branch_exact,
    (
      SELECT COUNT(*)::bigint
      FROM public.storage_deletion_reservations r
      JOIN public.website_deletion_storage_cleanups wc ON wc.website_id = r.website_id
      WHERE wc.owner_user_id IS NULL
        AND r.status = 'reserved'
    ) AS ownerless_active_res_cnt,
    -- A17 / M23: Finding 2 record RPC guards
    (
      m.rec_exists IS TRUE
      AND pg_catalog.strpos(m.rec_lower, 'v_existing.owner_user_id is null or coalesce(v_existing.attempt_count, 0) = 0') > 0
      AND pg_catalog.strpos(m.rec_lower, 'select distinct pg_catalog.btrim(x) as mp') > 0
      AND pg_catalog.strpos(m.rec_lower, 'when v_existing.owner_user_id is null and v_next_manual_required then ''manual_review_required''') > 0
      AND pg_catalog.strpos(m.rec_lower, 'if v_added_deleted_count > 0 and v_existing.owner_user_id is not null then') > 0
    ) AS ok_rec_guards,

    -- M01-M09 / M12-M16 raw compatibility helper
    (m.perm_clean ~* 'delete\s+from\s+(public\.)?products\s+where\s+website_id\s*=') AS has_blind_prod_delete,
    CASE
      WHEN m.perm_exists IS NOT TRUE THEN 'MISSING'
      WHEN m.perm_sha256 = '622dc12707f4adc0c4e78f0ba7e80730b92719dd5dcba31b406757fdbca1a0d6' THEN 'EXACT_FINDING2_20261219'
      WHEN m.perm_sha256 = '2ca3ddf18137e2948aafdd52d999f003c45c8ad31af6422894db6bc4858b0220' THEN 'SUPERSEDED_RECONCILED_20261218'
      WHEN m.perm_sha256 = 'd130afb33c3b5133d6b7b7b97f04b2dc75c30849604017eb77d616d8e3516654' THEN 'OLD_STAGING_CSV_BASELINE'
      WHEN m.perm_sha256 = '1121ee7f74b865fa1ab66cf65daf12567c00ca72911b0f2789de2e9c3e309f16' THEN 'OUTDATED_20261123'
      WHEN m.perm_sha256 = '6548c3d0986e5d6aaa19d3e5842da7e8b42d11f44e582d1f5840cfd84e89cb4d' THEN 'OUTDATED_20261130'
      ELSE 'OTHER_UNEXPECTED'
    END AS perm_digest_label
  FROM m
),
eval2 AS (
  SELECT
    ev.*,
    (
      ev.perm_exists IS TRUE
      AND ev.perm_clean ~* 'servicesorproducts'
      AND ev.perm_clean ~* 'draft'
      AND ev.perm_clean ~* 'productcatalogmeta'
      AND ev.perm_clean ~* '\mv_preserved_shared_product_ids\M'
      AND ev.perm_clean ~* 'update\s+public\.products\s+set\s+website_id\s*=\s*null\s+where\s+id\s*=\s*any\s*\(\s*v_preserved_shared_product_ids\s*\)'
    ) AS ok_preserve_shared,
    (
      ev.perm_exists IS TRUE
      AND ev.perm_clean ~* '\mv_exclusive_product_ids\M'
      AND ev.perm_clean ~* 'delete\s+from\s+public\.products\s+where\s+id\s*=\s*any\s*\(\s*v_exclusive_product_ids\s*\)'
      AND ev.has_blind_prod_delete IS FALSE
    ) AS ok_delete_exclusive,
    (
      ev.perm_exists IS TRUE
      AND ev.perm_clean ~* 'v_active_role\s+in\s*\(\s*''authenticated''\s*,\s*''anon''\s*\)'
      AND ev.perm_clean ~* 'public\.is_verified_platform_admin\s*\(\s*p_admin_id\s*\)'
      AND ev.perm_clean ~* 'pg_advisory_xact_lock'
      AND ev.perm_clean ~* '\mfor\s+update\M'
      AND ev.perm_clean ~* 'v_clean_confirm\s+is\s+distinct\s+from\s+v_site_subdomain'
      AND ev.perm_clean ~* 'ambiguous_null_store_products'
      AND ev.perm_clean ~* 'delete\s+from\s+public\.stores\s+where\s+id\s*=\s*v_exclusive_store_id'
      AND ev.perm_clean ~* 'insert\s+into\s+public\.website_lifecycle_audit_logs'
      AND ev.perm_clean ~* 'insert\s+into\s+public\.website_deletion_storage_cleanups'
      AND ev.perm_clean ~* 'insert\s+into\s+public\.storage_deletion_reservations'
    ) AS ok_guards,
    (
      ev.perm_exists IS TRUE
      AND ev.del_sw_cnt = 1
      AND ev.trunc_sw_cnt = 0
      AND ev.pos_upd_shared > 0
      AND ev.pos_del_sw > ev.pos_upd_shared
    ) AS ok_order_shared,
    (
      ev.perm_exists IS TRUE
      AND ev.del_sw_cnt = 1
      AND ev.trunc_sw_cnt = 0
      AND ev.pos_del_excl > 0
      AND ev.pos_del_sw > ev.pos_del_excl
    ) AS ok_order_excl,
    (
      ev.perm_exists IS TRUE
      AND ev.has_cand_sort_exact IS TRUE
      AND ev.has_cand_decl_empty IS TRUE
      AND ev.cand_decl_cnt = 1
      AND ev.cand_assign_cnt = 1
    ) AS ok_cand_sort,
    (
      ev.perm_exists IS TRUE
      AND ev.site_lock_occ_cnt = 1
      AND ev.storage_lock_occ_cnt = 1
      AND ev.find_refs_occ_cnt = 1
      AND ev.pos_site_lock > 0
      AND ev.pos_storage_lock > ev.pos_site_lock
      AND ev.pos_find_refs > ev.pos_storage_lock
      AND ev.has_lock_order_single IS TRUE
    ) AS ok_storage_locks,
    (
      ev.site_lock_occ_cnt = 1
      AND ev.storage_lock_occ_cnt = 1
      AND ev.find_refs_occ_cnt = 1
      AND ev.pos_site_lock > 0
      AND ev.pos_storage_lock > ev.pos_site_lock
      AND ev.pos_find_refs > ev.pos_storage_lock
      AND ev.has_ordered_lock_loop_raw IS TRUE
    ) AS has_ordered_lock_variant,
    (
      ev.perm_exists IS TRUE
      AND ev.has_general_elig_exact IS TRUE
      AND ev.pos_ref_branch > 0
      AND ev.pos_general > ev.pos_ref_branch
      AND ev.general_path_cnt = 1
      AND ev.general_seg_cnt = 1
    ) AS ok_general_elig,
    (
      ev.pos_ref_branch > 0
      AND ev.pos_general > ev.pos_ref_branch
      AND ev.general_path_cnt = 1
      AND ev.general_seg_cnt = 1
      AND ev.has_general_owner_guard_raw IS TRUE
    ) AS has_general_variant_after_ref,
    (
      ev.perm_exists IS TRUE
      AND ev.general_in_scope_prefixes IS FALSE
      AND ev.has_scope_decl_empty IS TRUE
      AND ev.scope_decl_cnt = 1
      AND ev.scope_prefix_assign_cnt = 3
      AND ev.has_exclusive_store_guard IS TRUE
      AND ev.has_expected_scope_block IS TRUE
      AND ev.scope_ret_obj_cnt = 1
      AND ev.has_expected_scope_ret_obj IS TRUE
      AND ev.insert_cleanups_cnt = 2
      AND ev.update_cleanups_cnt = 0
      AND ev.has_insert_scope_binding IS TRUE
    ) AS ok_general_not_scoped,
    (
      ev.perm_exists IS TRUE
      AND ev.has_anchored_cleanup_gate IS TRUE
      AND ev.has_anchored_res_upsert IS TRUE
      AND ev.has_init_cleanup_status IS TRUE
      AND ev.init_status_assign_cnt = 2
      AND ev.insert_cleanups_cnt = 2
      AND ev.insert_res_cnt = 1
      AND ev.has_or_manual_gate IS FALSE
      AND ev.has_6state_res_status IS FALSE
    ) AS ok_csv_reservation_logic,
    (
      ev.perm_exists IS TRUE
      AND ev.has_ownerless_branch_exact IS TRUE
      AND ev.ownerless_active_res_cnt = 0
    ) AS ok_ownerless_persistence,
    (
      ev.rec_exists IS TRUE
      AND ev.has_anon IS TRUE
      AND ev.has_auth IS TRUE
      AND ev.has_svc IS TRUE
      AND ev.rec_owner_trusted IS TRUE
      AND ev.rec_proacl_null IS FALSE
      AND ev.rec_exec_pub IS FALSE
      AND ev.rec_exec_anon IS FALSE
      AND ev.rec_exec_auth IS FALSE
      AND ev.rec_exec_svc IS TRUE
      AND ev.rec_svc_acl_exec IS TRUE
      AND ev.rec_unexpected_acl_cnt = 0
      AND ev.rec_non_exec_cnt = 0
      AND ev.rec_has_grant_option IS FALSE
      AND ev.rec_has_unexpected_grantor IS FALSE
    ) AS ok_rec_acl,
    (
      ev.rec_exists IS TRUE
      AND ev.rec_prokind = 'f'
      AND ev.rec_lang = 'plpgsql'
      AND ev.rec_ret = 'jsonb'
      AND ev.rec_retset IS FALSE
      AND ev.rec_secdef IS FALSE
      AND ev.rec_sp_ok IS TRUE
      AND ev.ok_rec_guards IS TRUE
      AND ev.rec_sha256 = '2823d7c8574176bf4ca40ce17617965694d87b620652342130cd74c423fc98d9'
    ) AS ok_record_fn_hardened,
    (
      ev.sdr_chk_total_cnt = 1
      AND ev.sdr_chk_exact_3state_cnt = 1
      AND ev.sdr_chk_unvalidated_cnt = 0
      AND ev.sdr_chk_other_valid_cnt = 0
    ) AS ok_sdr_check,
    (
      ev.perm_exists IS TRUE
      AND ev.has_anon IS TRUE
      AND ev.has_auth IS TRUE
      AND ev.has_svc IS TRUE
      AND ev.perm_owner_trusted IS TRUE
      AND ev.perm_proacl_null IS FALSE
      AND ev.perm_exec_pub IS FALSE
      AND ev.perm_exec_anon IS FALSE
      AND ev.perm_exec_auth IS FALSE
      AND ev.perm_exec_svc IS TRUE
      AND ev.perm_svc_acl_exec IS TRUE
      AND ev.perm_unexpected_acl_cnt = 0
      AND ev.perm_non_exec_cnt = 0
      AND ev.perm_has_grant_option IS FALSE
      AND ev.perm_has_unexpected_grantor IS FALSE
    ) AS ok_perm_acl,
    (
      ev.has_anon IS TRUE
      AND ev.has_auth IS TRUE
      AND ev.has_svc IS TRUE
      AND (
        ev.legacy_cnt = 0
        OR (
          ev.legacy_proacl_null_cnt = 0
          AND ev.legacy_client_exec_cnt = 0
          AND ev.legacy_missing_svc_exec_cnt = 0
          AND ev.legacy_missing_svc_acl_cnt = 0
          AND ev.legacy_untrusted_owner_cnt = 0
          AND ev.legacy_unexpected_acl_cnt = 0
          AND ev.legacy_non_exec_cnt = 0
          AND ev.legacy_grant_opt_cnt = 0
          AND ev.legacy_bad_grantor_cnt = 0
        )
      )
    ) AS ok_legacy_acl,
    (
      ev.has_anon IS TRUE
      AND ev.has_auth IS TRUE
      AND ev.has_svc IS TRUE
      AND ev.has_cleanup_tbl IS TRUE
      AND ev.cleanup_rls IS TRUE
      AND ev.cleanup_owner_trusted IS TRUE
      AND ev.cleanup_strict_acl_ok IS TRUE
      AND ev.has_res_tbl IS TRUE
      AND ev.res_rls IS TRUE
      AND ev.res_owner_trusted IS TRUE
      AND ev.res_strict_acl_ok IS TRUE
      AND ev.has_audit_tbl IS TRUE
      AND ev.missing_helpers = 0
      AND ev.exposed_helpers = 0
    ) AS ok_companion_objects
  FROM eval ev
),
eval3 AS (
  SELECT
    e2.*,
    (e2.ok_order_shared IS TRUE AND e2.ok_order_excl IS TRUE) AS ok_order,
    (
      e2.ok_preserve_shared IS TRUE
      AND e2.ok_delete_exclusive IS TRUE
      AND e2.ok_order_shared IS TRUE
      AND e2.ok_order_excl IS TRUE
      AND e2.ok_guards IS TRUE
      AND e2.ok_cand_sort IS TRUE
      AND e2.ok_storage_locks IS TRUE
      AND e2.ok_general_elig IS TRUE
      AND e2.ok_general_not_scoped IS TRUE
      AND e2.ok_csv_reservation_logic IS TRUE
      AND e2.ok_ownerless_persistence IS TRUE
      AND e2.ok_record_fn_hardened IS TRUE
    ) AS all_behaviors_ok,
    (
      e2.perm_exists IS TRUE
      AND e2.perm_prokind = 'f'
      AND e2.perm_lang = 'plpgsql'
      AND e2.perm_ret = 'jsonb'
      AND e2.perm_retset IS FALSE
      AND e2.perm_sp_ok IS TRUE
      AND e2.ok_perm_acl IS TRUE
      AND e2.ok_rec_acl IS TRUE
      AND e2.ok_legacy_acl IS TRUE
      AND e2.legacy_active_or_not_stub_cnt = 0
      AND e2.legacy_bad_sp_cnt = 0
      AND e2.ok_companion_objects IS TRUE
      AND e2.sdr_chk_exact_3state_cnt >= 1
      AND e2.sdr_chk_unvalidated_cnt = 0
      AND e2.sdr_chk_other_valid_cnt = 0
      AND e2.other_bypass_cnt = 0
      AND e2.fk_valid_cnt >= 1
      AND e2.dangling_site_fk_rows = 0
      AND e2.null_cross_store = 0
    ) AS all_core_invariants_ok
  FROM eval2 e2
),
checks AS (
  -- Section A: admin_permanently_delete_website
  SELECT
    'A01'::text AS check_id,
    'SAFE_DELETE_RPC'::text AS section,
    'public.admin_permanently_delete_website(uuid, uuid, text, text) exists as plpgsql function returning jsonb'::text AS check_name,
    CASE
      WHEN e.perm_exists IS TRUE AND e.perm_prokind = 'f' AND e.perm_lang = 'plpgsql' AND e.perm_ret = 'jsonb' AND e.perm_retset IS FALSE
        THEN 'PASS'
      ELSE 'FAIL'
    END AS status,
    'exists=' || e.perm_exists || ', prokind=' || e.perm_prokind || ', lang=' || e.perm_lang || ', return_type=' || e.perm_ret || ', returns_set=' || e.perm_retset AS observed,
    'exists=true, prokind=f, lang=plpgsql, return_type=jsonb, returns_set=false'::text AS expected,
    'Exact signature, routine kind, and language required by api/admin-website-action.ts and 20261123.'::text AS details
  FROM eval3 e
  UNION ALL
  SELECT
    'A02', 'SAFE_DELETE_RPC', 'No unexpected overloads of admin_permanently_delete_website (public or other non-system schemas)',
    CASE
      WHEN e.perm_exists IS NOT TRUE THEN 'FAIL'
      WHEN e.perm_overload_cnt = 1 AND e.perm_other_schema_overload_cnt = 0 THEN 'PASS'
      ELSE 'MANUAL_REVIEW_REQUIRED'
    END,
    'public_overloads=' || e.perm_overload_cnt || ', other_schema_overloads=' || e.perm_other_schema_overload_cnt,
    'public_overloads=1, other_schema_overloads=0',
    'Excludes pg_catalog, information_schema, pg_toast, pg_temp_%, and pg_toast_temp_%. Extra overloads could expose an outdated signature.'
  FROM eval3 e
  UNION ALL
  SELECT
    'A03', 'SAFE_DELETE_RPC', 'Security mode (SECURITY DEFINER vs INVOKER) and pinned search_path match 20261123',
    CASE
      WHEN e.perm_exists IS NOT TRUE THEN 'FAIL'
      WHEN e.perm_sp_ok IS NOT TRUE THEN 'FAIL'
      WHEN e.perm_secdef IS TRUE AND (e.perm_exec_pub IS NOT FALSE OR e.perm_exec_anon IS NOT FALSE OR e.perm_exec_auth IS NOT FALSE) THEN 'FAIL'
      WHEN e.perm_secdef IS TRUE THEN 'MANUAL_REVIEW_REQUIRED'
      WHEN e.perm_secdef IS FALSE THEN 'PASS'
      ELSE 'FAIL'
    END,
    CASE
      WHEN e.perm_exists IS NOT TRUE THEN 'function_missing'
      ELSE 'security_definer=' || e.perm_secdef
        || ' (' || CASE WHEN e.perm_secdef IS TRUE THEN 'SECURITY DEFINER' ELSE 'SECURITY INVOKER' END || ')'
        || ', search_path_pinned=' || e.perm_sp_ok
    END,
    'security_definer=false (SECURITY INVOKER per 20261123), search_path_pinned=true',
    '20261123 defines admin_permanently_delete_website as SECURITY INVOKER (service_role only) with search_path = pg_catalog, public, pg_temp, NOT SECURITY DEFINER.'
  FROM eval3 e
  UNION ALL
  SELECT
    'A04', 'SAFE_DELETE_RPC', 'Trusted owner and EXECUTE restricted to owner and service_role only (strict ACL allowlist)',
    CASE
      WHEN e.perm_exists IS TRUE AND e.ok_perm_acl IS TRUE THEN 'PASS'
      ELSE 'FAIL'
    END,
    CASE
      WHEN e.perm_exists IS NOT TRUE THEN 'function_missing'
      ELSE 'owner=' || e.perm_owner || '(trusted=' || e.perm_owner_trusted || ')'
        || ', roles_present=' || (e.has_anon IS TRUE AND e.has_auth IS TRUE AND e.has_svc IS TRUE)::text
        || ', proacl_null=' || e.perm_proacl_null
        || ', public=' || e.perm_exec_pub
        || ', anon=' || e.perm_exec_anon
        || ', authenticated=' || e.perm_exec_auth
        || ', service_role=' || e.perm_exec_svc || '(acl=' || e.perm_svc_acl_exec || ')'
        || ', unexpected_acl=' || e.perm_unexpected_acl_cnt || ' [' || pg_catalog.left(e.perm_unexpected_acl_list, 120) || ']'
        || ', non_exec=' || e.perm_non_exec_cnt
        || ', grant_option=' || e.perm_has_grant_option
        || ', bad_grantor=' || e.perm_has_unexpected_grantor
    END,
    'owner in (postgres, supabase_admin), roles_present=true, proacl_null=false, public=false, anon=false, authenticated=false, service_role=true(acl=true), unexpected_acl=0, non_exec=0, grant_option=false, bad_grantor=false',
    'Verifies trusted owner allowlist, role existence (fail-closed), has_function_privilege, and pg_catalog.aclexplode(proacl) allowlist (owner + explicit service_role EXECUTE only).'
  FROM eval3 e
  UNION ALL
  SELECT
    'A05', 'SAFE_DELETE_RPC', 'Preserves sibling-referenced products via UPDATE website_id = NULL',
    CASE WHEN e.ok_preserve_shared IS TRUE THEN 'PASS' ELSE 'FAIL' END,
    'ok=' || e.ok_preserve_shared,
    'ok=true',
    'Checks sibling config scan and UPDATE public.products SET website_id = NULL WHERE id = ANY(v_preserved_shared_product_ids). See Query 3 M06-M07.'
  FROM eval3 e
  UNION ALL
  SELECT
    'A06', 'SAFE_DELETE_RPC', 'Deletes exclusive products without blind DELETE WHERE website_id = ...',
    CASE WHEN e.ok_delete_exclusive IS TRUE THEN 'PASS' ELSE 'FAIL' END,
    'ok=' || e.ok_delete_exclusive || ', blind_delete_detected=' || e.has_blind_prod_delete,
    'ok=true, blind_delete_detected=false',
    'Distinguishes 20261123 from superseded 20261122 draft. See Query 3 M08-M09.'
  FROM eval3 e
  UNION ALL
  SELECT
    'A07', 'SAFE_DELETE_RPC', 'Product preservation and exclusive deletion execute before single subscribed_websites DELETE',
    CASE WHEN e.ok_order IS TRUE THEN 'PASS' ELSE 'FAIL' END,
    'ok=' || e.ok_order
      || ', del_sw_cnt=' || e.del_sw_cnt
      || ', trunc_sw_cnt=' || e.trunc_sw_cnt
      || ', pos_upd_shared=' || e.pos_upd_shared
      || ', pos_del_excl=' || e.pos_del_excl
      || ', pos_del_sw=' || e.pos_del_sw,
    'ok=true, del_sw_cnt=1, trunc_sw_cnt=0, pos_del_sw > pos_upd_shared > 0, pos_del_sw > pos_del_excl > 0',
    'Verifies exact DELETE/TRUNCATE occurrence count and first-occurrence strpos ordering so an earlier DELETE cannot hide behind a later one. See Query 3 M10-M11.'
  FROM eval3 e
  UNION ALL
  SELECT
    'A08', 'SAFE_DELETE_RPC', 'Core 20261123 role, admin, locking, exclusivity, audit, and storage cleanup guards present',
    CASE WHEN e.ok_guards IS TRUE THEN 'PASS' ELSE 'FAIL' END,
    'ok=' || e.ok_guards,
    'ok=true',
    'Verifies markers M01-M05 and M12-M16 in Query 3.'
  FROM eval3 e
  UNION ALL
  SELECT
    'A09', 'SAFE_DELETE_RPC', 'Normalized body SHA-256 matches Finding 2 function AND all behavioral checks pass',
    CASE
      WHEN e.perm_exists IS NOT TRUE THEN 'FAIL'
      WHEN e.all_behaviors_ok IS NOT TRUE THEN 'FAIL'
      WHEN e.perm_sha256 = '622dc12707f4adc0c4e78f0ba7e80730b92719dd5dcba31b406757fdbca1a0d6' AND e.rec_sha256 = '2823d7c8574176bf4ca40ce17617965694d87b620652342130cd74c423fc98d9' THEN 'PASS'
      ELSE 'MANUAL_REVIEW_REQUIRED'
    END,
    CASE
      WHEN e.perm_exists IS NOT TRUE THEN 'function_missing'
      ELSE 'label=' || e.perm_digest_label || ', all_behaviors_ok=' || e.all_behaviors_ok || ', delete_sha256=' || e.perm_sha256 || ', record_sha256=' || e.rec_sha256
    END,
    'label=EXACT_FINDING2_20261219, all_behaviors_ok=true, delete_sha256=622dc12707f4adc0c4e78f0ba7e80730b92719dd5dcba31b406757fdbca1a0d6, record_sha256=2823d7c8574176bf4ca40ce17617965694d87b620652342130cd74c423fc98d9',
    'Never approves on hash alone: all core (A05-A08), reconciled (A11-A15), and Finding 2 (A16-A17) behavioral checks must pass first.'
  FROM eval3 e
  UNION ALL
  SELECT
    'A10', 'SAFE_DELETE_RPC', '20261123 companion tables, RLS, owners, and helper RPC strict ACL allowlists are properly configured',
    CASE WHEN e.ok_companion_objects IS TRUE THEN 'PASS' ELSE 'FAIL' END,
    'roles_present=' || (e.has_anon IS TRUE AND e.has_auth IS TRUE AND e.has_svc IS TRUE)::text
      || ', cleanup_tbl=' || e.has_cleanup_tbl || '(rls=' || e.cleanup_rls || ',owner_ok=' || e.cleanup_owner_trusted || ',acl_ok=' || e.cleanup_strict_acl_ok || ')'
      || ', res_tbl=' || e.has_res_tbl || '(rls=' || e.res_rls || ',owner_ok=' || e.res_owner_trusted || ',acl_ok=' || e.res_strict_acl_ok || ')'
      || ', audit_tbl=' || e.has_audit_tbl
      || ', missing_helpers=' || e.missing_helpers
      || ', exposed_helpers=' || e.exposed_helpers || ' [' || pg_catalog.left(e.exposed_helper_list, 140) || ']',
    'roles_present=true, T01/T02 exist with RLS/trusted owner/strict relacl allowlist, T03 exists, missing_helpers=0, exposed_helpers=0',
    'Checks aclexplode(relacl) on T01/T02 and aclexplode(proacl) on H01-H09 (explicit service_role privileges, trusted owner, no unexpected grantees or grant options, fail-closed on missing roles). See Query 3 T01-T03 and H01-H09.'
  FROM eval3 e
  UNION ALL
  SELECT
    'A11', 'SAFE_DELETE_RPC', 'Deterministic candidate storage path ordering, non-empty filter, and single assignment',
    CASE
      WHEN e.perm_exists IS NOT TRUE THEN 'FAIL'
      WHEN e.cand_assign_cnt <> 1 OR e.has_cand_decl_empty IS NOT TRUE OR e.cand_decl_cnt <> 1 THEN 'FAIL'
      WHEN e.ok_cand_sort IS TRUE THEN 'PASS'
      WHEN e.has_any_cand_lower_sort IS TRUE THEN 'MANUAL_REVIEW_REQUIRED'
      ELSE 'FAIL'
    END,
    'ok=' || e.ok_cand_sort
      || ', exact=' || e.has_cand_sort_exact
      || ', decl_empty=' || e.has_cand_decl_empty
      || ', decl_cnt=' || e.cand_decl_cnt
      || ', assign_cnt=' || e.cand_assign_cnt
      || ', lower_sort_variant=' || e.has_any_cand_lower_sort,
    'ok=true, exact=true, decl_empty=true, decl_cnt=1, assign_cnt=1',
    'Verifies v_all_candidate_paths has an empty-array DECLARE, exactly 1 assignment (:=, =, INTO), SELECT DISTINCT p_cand with NULLIF(btrim(...)) filter, and ORDER BY lower(p_cand), p_cand. See Query 3 M17.'
  FROM eval3 e
  UNION ALL
  SELECT
    'A12', 'SAFE_DELETE_RPC', 'Ordered storage_path: transaction advisory locks precede global surviving-reference checks',
    CASE
      WHEN e.perm_exists IS NOT TRUE THEN 'FAIL'
      WHEN e.ok_storage_locks IS TRUE THEN 'PASS'
      WHEN e.has_ordered_lock_variant IS TRUE THEN 'MANUAL_REVIEW_REQUIRED'
      ELSE 'FAIL'
    END,
    'ok=' || e.ok_storage_locks
      || ', counts=(site:' || e.site_lock_occ_cnt || ',storage:' || e.storage_lock_occ_cnt || ',find:' || e.find_refs_occ_cnt || ')'
      || ', pos=(site:' || e.pos_site_lock || ',storage:' || e.pos_storage_lock || ',find:' || e.pos_find_refs || ')'
      || ', single_regex=' || e.has_lock_order_single
      || ', ordered_variant=' || e.has_ordered_lock_variant
      || ', guard_fn=' || e.guard_fn_key_info,
    'ok=true, counts=(site:1,storage:1,find:1), 0 < site < storage < find, single_regex=true',
    'Verifies whitespace-tolerant single ordered regex, strpos order, and exact single occurrence of each key/call (prevents dummy earlier storage_path:). guard_fn field is informational only and does not assert cross-function parity. See Query 3 M18.'
  FROM eval3 e
  UNION ALL
  SELECT
    'A13', 'SAFE_DELETE_RPC', 'Owner-scoped /general/ eligibility only after surviving-reference exclusion',
    CASE
      WHEN e.perm_exists IS NOT TRUE THEN 'FAIL'
      WHEN e.ok_general_elig IS TRUE THEN 'PASS'
      WHEN e.has_general_variant_after_ref IS TRUE THEN 'MANUAL_REVIEW_REQUIRED'
      ELSE 'FAIL'
    END,
    'ok=' || e.ok_general_elig
      || ', ref_branch_pos=' || e.pos_ref_branch
      || ', general_pos=' || e.pos_general
      || ', general_path_cnt=' || e.general_path_cnt
      || ', general_seg_cnt=' || e.general_seg_cnt
      || ', variant_after_ref=' || e.has_general_variant_after_ref,
    'ok=true (0 < ref_branch_pos < general_pos, general_path_cnt=1, general_seg_cnt=1)',
    'Counts actual /general/ path and segment references (not unrelated words containing general) and verifies owner-gated ELSIF strictly after v_referenced_paths_lower preservation. See Query 3 M19.'
  FROM eval3 e
  UNION ALL
  SELECT
    'A14', 'SAFE_DELETE_RPC', '/general/ is NOT added to recursive scope prefixes (v_scope_prefixes)',
    CASE
      WHEN e.perm_exists IS NOT TRUE THEN 'FAIL'
      WHEN e.general_in_scope_prefixes IS TRUE THEN 'FAIL'
      WHEN e.insert_cleanups_cnt <> 2 OR e.update_cleanups_cnt <> 0 OR e.has_insert_scope_binding IS NOT TRUE OR e.has_exclusive_store_guard IS NOT TRUE THEN 'FAIL'
      WHEN e.ok_general_not_scoped IS TRUE THEN 'PASS'
      ELSE 'MANUAL_REVIEW_REQUIRED'
    END,
    'ok=' || e.ok_general_not_scoped
      || ', general_in_scope=' || e.general_in_scope_prefixes
      || ', decl_empty=' || e.has_scope_decl_empty || '(cnt=' || e.scope_decl_cnt || ')'
      || ', assign_cnt=' || e.scope_prefix_assign_cnt
      || ', excl_guard=' || e.has_exclusive_store_guard
      || ', block_ok=' || e.has_expected_scope_block
      || ', ret_obj_ok=' || e.has_expected_scope_ret_obj || '(cnt=' || e.scope_ret_obj_cnt || ')'
      || ', insert_cnt=' || e.insert_cleanups_cnt || '(bind=' || e.has_insert_scope_binding || ')'
      || ', update_cnt=' || e.update_cleanups_cnt,
    'ok=true, general_in_scope=false, decl_empty=true(cnt=1), assign_cnt=3, excl_guard=true, block_ok=true, ret_obj_ok=true(cnt=1), insert_cnt=2(bind=true), update_cnt=0',
    'Checks nested jsonb_build_array/to_jsonb, :=/=/INTO assignments, cleanupScopePrefixes return-object value, exclusive-store IF guard, and direct 12th-column cleanup INSERT binding (avoids false positives on unrelated columns). See Query 3 M20.'
  FROM eval3 e
  UNION ALL
  SELECT
    'A15', 'SAFE_DELETE_RPC', 'Anchored staging CSV cleanup-job gate, 3-state referenced_aborted upsert, and live CHECK constraint',
    CASE
      WHEN e.perm_exists IS NOT TRUE THEN 'FAIL'
      WHEN e.has_anchored_res_upsert IS NOT TRUE OR e.insert_res_cnt <> 1 OR e.insert_cleanups_cnt <> 2 OR e.has_6state_res_status IS TRUE THEN 'FAIL'
      WHEN e.sdr_chk_exact_3state_cnt = 0 OR e.sdr_chk_unvalidated_cnt > 0 OR e.sdr_chk_other_valid_cnt > 0 THEN 'FAIL'
      WHEN e.ok_csv_reservation_logic IS TRUE AND e.ok_sdr_check IS TRUE THEN 'PASS'
      ELSE 'MANUAL_REVIEW_REQUIRED'
    END,
    'fn_ok=' || e.ok_csv_reservation_logic
      || ', sdr_chk_ok=' || e.ok_sdr_check
      || ', gate=' || e.has_anchored_cleanup_gate
      || ', upsert=' || e.has_anchored_res_upsert
      || ', init_status=' || e.has_init_cleanup_status || '(cnt=' || e.init_status_assign_cnt || ')'
      || ', ins_cln=' || e.insert_cleanups_cnt || ', ins_res=' || e.insert_res_cnt
      || ', or_manual=' || e.has_or_manual_gate
      || ', 6state=' || e.has_6state_res_status
      || ', sdr_chk=(tot:' || e.sdr_chk_total_cnt || ',exact3:' || e.sdr_chk_exact_3state_cnt || ',unval:' || e.sdr_chk_unvalidated_cnt || ',other:' || e.sdr_chk_other_valid_cnt || ') [' || pg_catalog.left(e.sdr_chk_summary, 100) || ']',
    'fn_ok=true, sdr_chk_ok=true, gate=true, upsert=true, init_status=true(cnt=2), ins_cln=2, ins_res=1, or_manual=false, 6state=false, sdr_chk=(tot:1,exact3:1,unval:0,other:0)',
    'Anchors owned cleanup INSERT and the sole reservation INSERT/ON CONFLICT/DO UPDATE SET (all 9 columns, exact 2-branch referenced_aborted CASE) inside IF v_site.user_id IS NOT NULL ending at the ownerless ELSIF, rejects OR v_manual_review_required, and validates live pg_constraint CHECK. See Query 3 M21.'
  FROM eval3 e
  UNION ALL
  SELECT
    'A16', 'SAFE_DELETE_RPC', 'Ownerless ELSIF persists manual_review_required cleanup job with zero storage deletion reservations',
    CASE
      WHEN e.perm_exists IS NOT TRUE THEN 'FAIL'
      WHEN e.ok_ownerless_persistence IS TRUE THEN 'PASS'
      ELSE 'FAIL'
    END,
    'ok=' || e.ok_ownerless_persistence
      || ', ownerless_branch_exact=' || e.has_ownerless_branch_exact
      || ', ownerless_active_reserved_rows=' || e.ownerless_active_res_cnt,
    'ok=true, ownerless_branch_exact=true, ownerless_active_reserved_rows=0',
    'Verifies Finding 2 ELSIF sets owner_user_id=NULL, deleted_store_id=NULL, preserved_store_id=v_locked_store_id, store_preserved=true, cleanup_scope_prefixes=[], cleanup_object_paths=[], preserves/deduplicates manual_review_paths, contains zero storage_deletion_reservations references, and zero live reserved rows exist for ownerless jobs. See Query 3 M22.'
  FROM eval3 e
  UNION ALL
  SELECT
    'A17', 'SAFE_DELETE_RPC', 'admin_record_website_storage_cleanup_result matches Finding 2 digest, strict ACL, and preservation guards',
    CASE
      WHEN e.rec_exists IS TRUE AND e.ok_rec_acl IS TRUE AND e.ok_record_fn_hardened IS TRUE THEN 'PASS'
      ELSE 'FAIL'
    END,
    'exists=' || e.rec_exists
      || ', secdef=' || e.rec_secdef
      || ', sp_ok=' || e.rec_sp_ok
      || ', acl_ok=' || e.ok_rec_acl
      || ', guards_ok=' || e.ok_rec_guards
      || ', sha256=' || e.rec_sha256,
    'exists=true, secdef=false, sp_ok=true, acl_ok=true, guards_ok=true, sha256=2823d7c8574176bf4ca40ce17617965694d87b620652342130cd74c423fc98d9',
    'Verifies 9-arg record RPC is SECURITY INVOKER with pinned search_path, strict owner+service_role ACL, unions manual_review_paths on owner_user_id IS NULL OR attempt_count = 0, keeps ownerless manual-review jobs in manual_review_required, and never marks reservations deleted for ownerless jobs. See Query 3 M23.'
  FROM eval3 e

  -- Section B: Legacy admin_delete_subscribed_website
  UNION ALL
  SELECT
    'B01', 'LEGACY_RPC', 'Legacy admin_delete_subscribed_website has trusted owner and strict ACL allowlist (owner + service_role EXECUTE only)',
    CASE
      WHEN (e.has_anon IS TRUE AND e.has_auth IS TRUE AND e.has_svc IS TRUE) IS NOT TRUE THEN 'FAIL'
      WHEN e.legacy_cnt = 0 THEN 'PASS'
      WHEN e.ok_legacy_acl IS TRUE THEN 'PASS'
      ELSE 'FAIL'
    END,
    'roles_present=' || (e.has_anon IS TRUE AND e.has_auth IS TRUE AND e.has_svc IS TRUE)::text
      || ', overloads=' || e.legacy_cnt
      || ', proacl_null=' || e.legacy_proacl_null_cnt
      || ', public=' || e.legacy_pub_cnt
      || ', anon=' || e.legacy_anon_cnt
      || ', authenticated=' || e.legacy_auth_cnt
      || ', missing_svc=' || e.legacy_missing_svc_exec_cnt || '(acl=' || e.legacy_missing_svc_acl_cnt || ')'
      || ', untrusted_owner=' || e.legacy_untrusted_owner_cnt
      || ', unexpected_acl=' || e.legacy_unexpected_acl_cnt || ' [' || pg_catalog.left(e.legacy_unexpected_acl_list, 120) || ']'
      || ', non_exec=' || e.legacy_non_exec_cnt
      || ', grant_opt=' || e.legacy_grant_opt_cnt
      || ', bad_grantor=' || e.legacy_bad_grantor_cnt,
    'roles_present=true and (overloads=0 OR all violation counts=0 with explicit service_role EXECUTE on uuid overload)',
    'Checks all overloads of public.admin_delete_subscribed_website via has_function_privilege and pg_catalog.aclexplode(proacl), failing closed if required Supabase roles are missing.'
  FROM eval3 e
  UNION ALL
  SELECT
    'B02', 'LEGACY_RPC', 'Legacy admin_delete_subscribed_website is actually disabled (absent or fail-closed stub)',
    CASE
      WHEN e.legacy_cnt = 0 THEN 'PASS'
      WHEN e.legacy_active_or_not_stub_cnt = 0 THEN 'PASS'
      ELSE 'FAIL'
    END,
    CASE
      WHEN e.legacy_cnt = 0 THEN 'absent_or_dropped'
      ELSE 'overloads=' || e.legacy_cnt || ', active_or_non_stub=' || e.legacy_active_or_not_stub_cnt
    END,
    'absent_or_dropped OR active_or_non_stub=0',
    'Confirmed in pg_proc body: must either be dropped or raise a disabled exception referencing admin_permanently_delete_website with no active DELETE/TRUNCATE.'
  FROM eval3 e
  UNION ALL
  SELECT
    'B03', 'LEGACY_RPC', 'Legacy stub hardening matches 20261123 (SECURITY INVOKER, pinned search_path, exact digest, no stray overloads)',
    CASE
      WHEN e.legacy_cnt = 0 AND e.legacy_other_schema_cnt = 0 THEN 'PASS'
      WHEN e.legacy_active_or_not_stub_cnt > 0 OR e.legacy_bad_sp_cnt > 0 THEN 'FAIL'
      WHEN e.legacy_extra_overload_cnt > 0 OR e.legacy_other_schema_cnt > 0 OR e.legacy_secdef_cnt > 0 THEN 'MANUAL_REVIEW_REQUIRED'
      WHEN e.legacy_cnt = 1 AND e.legacy_sha256 = 'b1a63ee6461d15fcb4ee277afd3129ae3cf83eb48b10495d5c2f9ea06f9cbe99' THEN 'PASS'
      ELSE 'MANUAL_REVIEW_REQUIRED'
    END,
    CASE
      WHEN e.legacy_cnt = 0 AND e.legacy_other_schema_cnt = 0 THEN 'absent_or_dropped'
      ELSE 'overloads=' || e.legacy_cnt || ', other_schema_overloads=' || e.legacy_other_schema_cnt || ', secdef=' || e.legacy_secdef_cnt || ', bad_sp=' || e.legacy_bad_sp_cnt || ', sha256=' || pg_catalog.left(e.legacy_sha256, 16) || '...'
    END,
    'absent_or_dropped OR (overloads=1, other_schema_overloads=0, secdef=0, bad_sp=0, sha256=b1a63ee6461d15fc...)',
    'Legacy 20261026 function was SECURITY DEFINER; 20261123 stub is SECURITY INVOKER with pinned search_path.'
  FROM eval3 e

  -- Section C: Other installed functions/procedures deleting subscribed_websites
  UNION ALL
  SELECT
    'C01', 'BYPASS_SCAN', 'No other installed function/procedure directly deletes/truncates subscribed_websites without safe workflow',
    CASE WHEN e.other_bypass_cnt = 0 THEN 'PASS' ELSE 'FAIL' END,
    'count=' || e.other_bypass_cnt || ' [' || pg_catalog.left(e.other_bypass_list, 180) || ']',
    'count=0',
    'Scans non-system SQL/PLpgSQL routines in pg_proc (excludes compiled C/internal and external app code). See Query 4.'
  FROM eval3 e
  UNION ALL
  SELECT
    'C02', 'BYPASS_SCAN', 'No other installed function/procedure uses dynamic EXECUTE with subscribed_websites and DELETE/TRUNCATE',
    CASE WHEN e.other_dyn_cnt = 0 THEN 'PASS' ELSE 'MANUAL_REVIEW_REQUIRED' END,
    'count=' || e.other_dyn_cnt || ' [' || pg_catalog.left(e.other_dyn_list, 180) || ']',
    'count=0',
    'Dynamic SQL cannot be proven safe statically; manually review any flagged routine.'
  FROM eval3 e
  UNION ALL
  SELECT
    'C03', 'BYPASS_SCAN', 'No other installed function/procedure contains both direct DELETE/TRUNCATE and a call to safe workflow',
    CASE WHEN e.other_dual_cnt = 0 THEN 'PASS' ELSE 'MANUAL_REVIEW_REQUIRED' END,
    'count=' || e.other_dual_cnt || ' [' || pg_catalog.left(e.other_dual_list, 180) || ']',
    'count=0',
    'Dual-path routines require manual inspection to confirm no fallback bypass exists.'
  FROM eval3 e

  -- Section D: Foreign key and trigger configuration
  UNION ALL
  SELECT
    'D01', 'FK_AND_TRIGGERS', 'public.products.website_id FK is valid and its delete action is safely mitigated',
    CASE
      WHEN COALESCE(e.fk_valid_cnt, 0) = 0 THEN 'FAIL'
      WHEN e.fk_cnt <> 1 OR e.fk_valid_cnt <> 1 THEN 'MANUAL_REVIEW_REQUIRED'
      WHEN e.fk_deltype IN ('r', 'a') THEN 'PASS'
      WHEN e.fk_deltype = 'c' THEN 'MANUAL_REVIEW_REQUIRED'
      WHEN e.fk_deltype = 'n'
           AND e.ok_preserve_shared IS TRUE
           AND e.ok_delete_exclusive IS TRUE
           AND e.ok_order IS TRUE
           AND e.ok_legacy_acl IS TRUE
           AND e.legacy_active_or_not_stub_cnt = 0
           AND e.other_bypass_cnt = 0
           AND e.other_dyn_cnt = 0
           AND e.other_dual_cnt = 0
        THEN 'PASS'
      ELSE 'MANUAL_REVIEW_REQUIRED'
    END,
    'fk_count=' || e.fk_cnt || ', valid=' || e.fk_valid_cnt || ', delete_action='
      || CASE e.fk_deltype WHEN 'n' THEN 'SET NULL' WHEN 'c' THEN 'CASCADE' WHEN 'r' THEN 'RESTRICT' WHEN 'a' THEN 'NO ACTION' WHEN 'd' THEN 'SET DEFAULT' ELSE e.fk_deltype END
      || ', mitigated=' || (
        e.ok_preserve_shared IS TRUE AND e.ok_delete_exclusive IS TRUE AND e.ok_order IS TRUE
        AND e.ok_legacy_acl IS TRUE AND e.legacy_active_or_not_stub_cnt = 0
        AND e.other_bypass_cnt = 0 AND e.other_dyn_cnt = 0 AND e.other_dual_cnt = 0
      )::text
      || ' [' || e.fk_summary || ']',
    'valid=1 and (RESTRICT/NO ACTION OR mitigated SET NULL with zero bypass/dyn/dual routines); CASCADE requires manual review',
    'ON DELETE SET NULL is expected per 20261029 for shared/legacy products and passes only when safe deletion preservation/exclusivity logic is installed, legacy RPC is locked down, and C01-C03 are all 0. ON DELETE CASCADE would delete sibling-referenced products if invoked directly and is flagged MANUAL_REVIEW_REQUIRED. See Query 5.'
  FROM eval3 e
  UNION ALL
  SELECT
    'D02', 'FK_AND_TRIGGERS', 'trg_validate_product_website_scope is enabled and permits NEW.website_id IS NULL',
    CASE
      WHEN e.trig_exists IS TRUE AND e.trig_enabled IS TRUE AND e.trig_allows_null IS TRUE THEN 'PASS'
      ELSE 'MANUAL_REVIEW_REQUIRED'
    END,
    'exists=' || e.trig_exists || ', enabled=' || e.trig_enabled || ', allows_null=' || e.trig_allows_null,
    'exists=true, enabled=true, allows_null=true',
    'Ensures ON DELETE SET NULL or shared-product promotion (website_id = NULL) does not trigger unexpected errors.'
  FROM eval3 e
  UNION ALL
  SELECT
    'D03', 'FK_AND_TRIGGERS', 'No public.products rows reference a missing subscribed_websites.id',
    CASE WHEN e.dangling_site_fk_rows = 0 THEN 'PASS' ELSE 'FAIL' END,
    'dangling_rows=' || e.dangling_site_fk_rows,
    'dangling_rows=0',
    'Referential integrity sanity check on non-NULL products.website_id.'
  FROM eval3 e

  -- Section E: NULL website_id products and catalog references
  UNION ALL
  SELECT
    'E01', 'NULL_WEBSITE_PRODUCTS', 'No NULL-website product is referenced by a different store website config',
    CASE WHEN e.null_cross_store = 0 THEN 'PASS' ELSE 'FAIL' END,
    'cross_store_referenced_products=' || e.null_cross_store,
    'cross_store_referenced_products=0',
    'Cross-store references in surviving website configs indicate a confirmed isolation anomaly. See Query 8.'
  FROM eval3 e
  UNION ALL
  SELECT
    'E02', 'NULL_WEBSITE_PRODUCTS', 'Inventory of public.products rows with website_id IS NULL across stores',
    CASE WHEN e.null_total = 0 THEN 'PASS' ELSE 'MANUAL_REVIEW_REQUIRED' END,
    'null_products=' || e.null_total || ' (of ' || e.total_products || ' total), stores_affected=' || e.null_stores,
    'null_products=0 (or each row verified via Queries 6 and 8)',
    'Not automatically classified as orphans: may be legitimate store-level/shared products, unassigned products, or historical orphans.'
  FROM eval3 e
  UNION ALL
  SELECT
    'E03', 'NULL_WEBSITE_PRODUCTS', 'NULL-website products referenced by surviving same-store/owner website configs',
    CASE WHEN (e.null_ref_live + e.null_ref_dm) = 0 THEN 'PASS' ELSE 'MANUAL_REVIEW_REQUIRED' END,
    'live_catalog_ref=' || e.null_ref_live || ', draft_or_meta_only_ref=' || e.null_ref_dm,
    '0 (or confirmed intentional shared/draft products)',
    'Live-catalog refs are consistent with shared/preserved products; draft/meta-only refs may be unpublished drafts or residual metadata.'
  FROM eval3 e
  UNION ALL
  SELECT
    'E04', 'NULL_WEBSITE_PRODUCTS', 'NULL-website products with no identifiable surviving website reference',
    CASE WHEN e.null_unref = 0 THEN 'PASS' ELSE 'MANUAL_REVIEW_REQUIRED' END,
    'unreferenced=' || e.null_unref || ', active_visible_in_store_with_site=' || e.null_unref_act_vis_with_site || ', non_generic_category_text=' || e.null_unref_non_generic_cat,
    '0 (or reviewed and distinguished from historical orphans)',
    'May be legitimate unpublished/POS/store-level products OR historical orphans. Do not delete blindly; review safe IDs in Query 8.'
  FROM eval3 e

  -- Section F: status and is_visible distribution sanity
  UNION ALL
  SELECT
    'F01', 'STATUS_VISIBILITY', 'public.products.is_visible exists and status values match active/draft/archived',
    CASE WHEN e.has_is_visible_col IS TRUE AND e.unexpected_status_rows = 0 AND e.null_is_visible_rows = 0 THEN 'PASS' ELSE 'MANUAL_REVIEW_REQUIRED' END,
    'has_is_visible_col=' || e.has_is_visible_col || ', unexpected_status_rows=' || e.unexpected_status_rows || ', null_is_visible_rows=' || e.null_is_visible_rows,
    'has_is_visible_col=true, unexpected_status_rows=0, null_is_visible_rows=0',
    'See Query 7 for full status and is_visible distribution.'
  FROM eval3 e
  UNION ALL
  SELECT
    'F02', 'STATUS_VISIBILITY', 'Active and visible NULL-website products inside stores with surviving websites',
    CASE WHEN e.null_act_vis_with_site = 0 THEN 'PASS' ELSE 'MANUAL_REVIEW_REQUIRED' END,
    'active_visible_null_products_with_surviving_site=' || e.null_act_vis_with_site,
    '0 (or confirmed intentional store-level catalog items)',
    'In current frontend code, editing/re-syncing an active visible product with NULL website_id can fall back to a surviving store website unless a website is chosen explicitly.'
  FROM eval3 e
),
counts AS (
  SELECT
    COUNT(*)::bigint AS total_n,
    COUNT(DISTINCT check_id)::bigint AS distinct_id_n,
    COUNT(*) FILTER (WHERE check_id IS NULL)::bigint AS null_id_n,
    COUNT(*) FILTER (WHERE status = 'PASS')::bigint AS pass_n,
    COUNT(*) FILTER (WHERE status = 'FAIL')::bigint AS fail_n,
    COUNT(*) FILTER (WHERE status = 'MANUAL_REVIEW_REQUIRED')::bigint AS man_n,
    COUNT(*) FILTER (WHERE status IS NULL OR status NOT IN ('PASS', 'FAIL', 'MANUAL_REVIEW_REQUIRED'))::bigint AS bad_status_n,
    COALESCE(pg_catalog.string_agg(check_id, ', ' ORDER BY check_id COLLATE "C") FILTER (WHERE status = 'FAIL'), 'none') AS fail_ids,
    COALESCE(pg_catalog.string_agg(check_id, ', ' ORDER BY check_id COLLATE "C") FILTER (WHERE status = 'MANUAL_REVIEW_REQUIRED'), 'none') AS man_ids
  FROM checks
)
SELECT check_id, section, check_name, status, observed, expected, details
FROM (
  SELECT 1 AS sg, check_id, section, check_name, status, observed, expected, details FROM checks
  UNION ALL
  SELECT
    2 AS sg,
    'Z01'::text AS check_id,
    'SUMMARY'::text AS section,
    'Website deletion safety audit totals (umiheyukaddfaupsyooh)'::text AS check_name,
    'INFO'::text AS status,
    'total=' || total_n || ', distinct_ids=' || distinct_id_n || ', null_ids=' || null_id_n || ', bad_status=' || bad_status_n || ', PASS=' || pass_n || ', FAIL=' || fail_n || ', MANUAL_REVIEW_REQUIRED=' || man_n AS observed,
    'total=32, distinct_ids=32, null_ids=0, bad_status=0, PASS=32, FAIL=0, MANUAL_REVIEW_REQUIRED=0'::text AS expected,
    'FAIL_IDS=[' || fail_ids || ']; MANUAL_REVIEW_IDS=[' || man_ids || ']' AS details
  FROM counts
  UNION ALL
  SELECT
    3 AS sg,
    'Z99'::text AS check_id,
    'OVERALL_VERDICT'::text AS section,
    'Final website deletion safety audit verdict'::text AS check_name,
    CASE
      WHEN c.total_n IS DISTINCT FROM 32
        OR c.distinct_id_n IS DISTINCT FROM 32
        OR c.null_id_n IS DISTINCT FROM 0
        OR c.bad_status_n IS DISTINCT FROM 0
        OR (c.pass_n + c.fail_n + c.man_n) IS DISTINCT FROM 32
        THEN 'FAIL'
      WHEN COALESCE(c.fail_n, 1) > 0 THEN 'FAIL'
      WHEN e.all_behaviors_ok IS NOT TRUE OR e.all_core_invariants_ok IS NOT TRUE THEN 'FAIL'
      WHEN c.fail_n = 0 AND c.man_n > 0 THEN 'MANUAL_REVIEW_REQUIRED'
      WHEN c.fail_n = 0
        AND c.man_n = 0
        AND c.pass_n = 32
        AND e.all_behaviors_ok IS TRUE
        AND e.all_core_invariants_ok IS TRUE
        AND e.ok_sdr_check IS TRUE
        AND e.perm_sha256 = '622dc12707f4adc0c4e78f0ba7e80730b92719dd5dcba31b406757fdbca1a0d6'
        AND e.rec_sha256 = '2823d7c8574176bf4ca40ce17617965694d87b620652342130cd74c423fc98d9'
        THEN 'PASS'
      ELSE 'FAIL'
    END AS status,
    'FAIL=' || c.fail_n || ', MANUAL_REVIEW_REQUIRED=' || c.man_n || ', PASS=' || c.pass_n
      || ', total=' || c.total_n || ', distinct_ids=' || c.distinct_id_n
      || ', null_ids=' || c.null_id_n || ', bad_status=' || c.bad_status_n
      || ', all_behaviors_ok=' || COALESCE(e.all_behaviors_ok::text, 'null')
      || ', core_invariants_ok=' || COALESCE(e.all_core_invariants_ok::text, 'null')
      || ', sdr_chk_ok=' || COALESCE(e.ok_sdr_check::text, 'null')
      || ', ownerless_ok=' || COALESCE(e.ok_ownerless_persistence::text, 'null')
      || ', record_fn_ok=' || COALESCE(e.ok_record_fn_hardened::text, 'null')
      || ', digest_label=' || e.perm_digest_label AS observed,
    'PASS (PASS=32, FAIL=0, MANUAL_REVIEW_REQUIRED=0, total=32, distinct_ids=32, null_ids=0, bad_status=0, all_behaviors_ok=true, core_invariants_ok=true, sdr_chk_ok=true, ownerless_ok=true, record_fn_ok=true, EXACT_FINDING2_20261219)'::text AS expected,
    CASE
      WHEN c.total_n IS DISTINCT FROM 32
        OR c.distinct_id_n IS DISTINCT FROM 32
        OR c.null_id_n IS DISTINCT FROM 0
        OR c.bad_status_n IS DISTINCT FROM 0
        OR (c.pass_n + c.fail_n + c.man_n) IS DISTINCT FROM 32
        THEN 'BLOCKED (FAIL): Audit row integrity failure (total=' || c.total_n || ', distinct_ids=' || c.distinct_id_n || ', null_ids=' || c.null_id_n || ', bad_status=' || c.bad_status_n || ').'
      WHEN COALESCE(c.fail_n, 1) > 0
        THEN 'BLOCKED (FAIL): ' || c.fail_n || ' FAIL check(s) [' || c.fail_ids || ']'
          || CASE WHEN c.man_n > 0 THEN ' and ' || c.man_n || ' MANUAL_REVIEW_REQUIRED check(s) [' || c.man_ids || ']' ELSE '' END
          || '. Hash match alone never approves. Confirmed failures and any unresolved MANUAL_REVIEW_REQUIRED check block automatic approval.'
      WHEN e.all_behaviors_ok IS NOT TRUE OR e.all_core_invariants_ok IS NOT TRUE
        THEN 'BLOCKED (FAIL): Direct fail-closed cross-check failed (all_behaviors_ok=' || COALESCE(e.all_behaviors_ok::text, 'null')
          || ', perm_acl=' || COALESCE(e.ok_perm_acl::text, 'null')
          || ', rec_acl=' || COALESCE(e.ok_rec_acl::text, 'null')
          || ', ownerless_ok=' || COALESCE(e.ok_ownerless_persistence::text, 'null')
          || ', record_fn_ok=' || COALESCE(e.ok_record_fn_hardened::text, 'null')
          || ', legacy_acl=' || COALESCE(e.ok_legacy_acl::text, 'null')
          || ', companions=' || COALESCE(e.ok_companion_objects::text, 'null')
          || ', sdr_chk_exact3=' || e.sdr_chk_exact_3state_cnt
          || ', sdr_chk_unval=' || e.sdr_chk_unvalidated_cnt
          || ', bypass=' || e.other_bypass_cnt || ').'
      WHEN c.fail_n = 0 AND c.man_n > 0
        THEN 'BLOCKED (MANUAL_REVIEW_REQUIRED): ' || c.man_n || ' check(s) [' || c.man_ids || '] require manual review (FAIL=0). Any unresolved MANUAL_REVIEW_REQUIRED check blocks automatic approval until individually reviewed and resolved.'
      WHEN c.fail_n = 0
        AND c.man_n = 0
        AND c.pass_n = 32
        AND e.all_behaviors_ok IS TRUE
        AND e.all_core_invariants_ok IS TRUE
        AND e.ok_sdr_check IS TRUE
        AND e.perm_sha256 = '622dc12707f4adc0c4e78f0ba7e80730b92719dd5dcba31b406757fdbca1a0d6'
        AND e.rec_sha256 = '2823d7c8574176bf4ca40ce17617965694d87b620652342130cd74c423fc98d9'
        THEN 'APPROVED (PASS): All ' || c.total_n || ' distinct checks passed with exact Finding 2 SHA-256 digests and all behavioral, ownerless persistence, record RPC hardening, strict owner/ACL, legacy-RPC, live CHECK constraint, bypass-scan, FK, and data-integrity cross-checks verified.'
      ELSE 'BLOCKED (FAIL): Direct SHA-256 or sdr_chk cross-check failed despite PASS=32.'
    END AS details
  FROM counts c
  CROSS JOIN eval3 e
) AS report
ORDER BY sg, check_id;
