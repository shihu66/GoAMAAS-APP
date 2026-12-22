-- START: GoAMAAS Website Deletion Safety Staging Audit Header (Reconciled 20261218)
-- STRICTLY READ-ONLY STAGING AUDIT (E03 FOLLOW-UP — UPDATED FOR RECONCILED RPC)
-- File: proposed_migrations/20261218_website_deletion_safety_staging_audit_reconciled.sql
-- Supersedes (without modifying): proposed_migrations/20261217_website_deletion_safety_staging_audit.sql
-- Target Supabase Project: umiheyukaddfaupsyooh (STAGING ONLY)
--   Note: On Supabase, current_database() is 'postgres' on every project and cannot
--   distinguish staging from production. Confirm 'umiheyukaddfaupsyooh' in the Dashboard URL/header.
--
-- Purpose:
--   Follow-up diagnostic for finding E03 (MANUAL_REVIEW_REQUIRED) from
--   proposed_migrations/20261217_multi_category_products_staging_preflight_audit.sql:
--     public.products.website_id REFERENCES public.subscribed_websites(id) ON DELETE SET NULL
--   Updated to audit the reconciled public.admin_permanently_delete_website(uuid, uuid, text, text)
--   from proposed_migrations/20261218_reconcile_admin_permanently_delete_website.sql, verifying
--   explicit behavioral invariants (NOT SHA-256 hash alone) alongside all preserved deletion-safety,
--   ACL, legacy-RPC, bypass-scan, FK, and data-integrity checks.
--
-- Reference Migrations & Normalized prosrc SHA-256 Fingerprints:
--   - proposed_migrations/20261218_reconcile_admin_permanently_delete_website.sql (EXPECTED):
--       2ca3ddf18137e2948aafdd52d999f003c45c8ad31af6422894db6bc4858b0220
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
--   Query 2 and check A03 report prosecdef explicitly and flag any deviation
--   from the 20261123 specification.
--
-- Note on NULL website_id Classification:
--   Products with website_id IS NULL are NOT automatically classified as orphans.
--   They may be legitimate store-level/shared products, newly created unassigned
--   products, or historical orphans from earlier website deletions.
--
-- Privacy & Read-Only Guarantees:
--   - Pure SELECT / WITH ... SELECT statements only (9 statements total).
--   - Zero mutating statements: no INSERT, UPDATE, DELETE, TRUNCATE, MERGE, DDL,
--     DCL, TCL, DO blocks, SET/set_config, NOTIFY, COPY, CALL, VACUUM, ANALYZE,
--     LOCK, EXECUTE, or RPC invocations.
--   - Returns aggregate counts, boolean flags, catalog metadata, and safe UUID
--     identifiers only. Does NOT output product names, SKUs, descriptions,
--     category strings, subdomains, business names, customer data, emails,
--     raw website config JSON, or raw function source bodies.
--   - Catalog scan in Query 4 covers interpreted function/procedure source bodies
--     stored in pg_catalog.pg_proc (compiled C/internal functions and external
--     application code are outside SQL catalog visibility).
--   - Do NOT run against Production (rqmgnewipgqgmvzpbrfn).
--
-- Usage:
--   - Queries 1-8 return raw catalog, FK, marker, and safe aggregate inventories.
--   - Query 9 (FINAL statement) returns all 30 checks (A01-A15, B01-F02), summary row Z01,
--     and final verdict row Z99 (PASS, FAIL, or MANUAL_REVIEW_REQUIRED).
--     Hash match alone NEVER approves: A09 and Z99 require all core and reconciled behavioral
--     checks plus ACL, legacy-RPC, bypass-scan, FK, and data-integrity checks to pass.
--     Any FAIL or MANUAL_REVIEW_REQUIRED check blocks automatic approval.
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

-- QUERY 2: Target website-deletion RPC catalog inventory (all overloads in public)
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
    COALESCE(
      (
        SELECT pg_catalog.string_agg(cfg, '; ' ORDER BY cfg)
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
      WHEN p.proacl IS NULL THEN false
      ELSE EXISTS (SELECT 1 FROM pg_catalog.aclexplode(p.proacl) a WHERE a.is_grantable IS TRUE)
    END AS has_grant_option,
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
  WHERE n.nspname = 'public'
    AND p.proname IN ('admin_permanently_delete_website', 'admin_delete_subscribed_website')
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
  proconfig_settings,
  search_path_matches_20261123,
  uses_default_acl,
  exec_public,
  exec_anon,
  exec_authenticated,
  exec_service_role,
  unexpected_acl_grantee_cnt,
  has_grant_option,
  normalized_body_chars,
  normalized_body_sha256,
  CASE
    WHEN function_name = 'admin_permanently_delete_website' AND arg_types = 'uuid, uuid, text, text' THEN
      CASE normalized_body_sha256
        WHEN '2ca3ddf18137e2948aafdd52d999f003c45c8ad31af6422894db6bc4858b0220' THEN 'EXACT_RECONCILED_20261218'
        WHEN 'd130afb33c3b5133d6b7b7b97f04b2dc75c30849604017eb77d616d8e3516654' THEN 'OLD_STAGING_CSV_BASELINE'
        WHEN '1121ee7f74b865fa1ab66cf65daf12567c00ca72911b0f2789de2e9c3e309f16' THEN 'OUTDATED_20261123'
        WHEN '6548c3d0986e5d6aaa19d3e5842da7e8b42d11f44e582d1f5840cfd84e89cb4d' THEN 'OUTDATED_20261130'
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
    WHEN function_name = 'admin_permanently_delete_website' AND arg_types = 'uuid, uuid, text, text'
      THEN (normalized_body_sha256 = '2ca3ddf18137e2948aafdd52d999f003c45c8ad31af6422894db6bc4858b0220')
    WHEN function_name = 'admin_delete_subscribed_website' AND arg_types = 'uuid'
      THEN (normalized_body_sha256 = 'b1a63ee6461d15fcb4ee277afd3129ae3cf83eb48b10495d5c2f9ea06f9cbe99')
    ELSE false
  END AS matches_reconciled_exact_sha256,
  CASE
    WHEN function_name = 'admin_permanently_delete_website' AND arg_types = 'uuid, uuid, text, text'
      THEN (normalized_body_sha256 = '1121ee7f74b865fa1ab66cf65daf12567c00ca72911b0f2789de2e9c3e309f16')
    WHEN function_name = 'admin_delete_subscribed_website' AND arg_types = 'uuid'
      THEN (normalized_body_sha256 = 'b1a63ee6461d15fcb4ee277afd3129ae3cf83eb48b10495d5c2f9ea06f9cbe99')
    ELSE false
  END AS matches_20261123_exact_sha256
FROM target_fns
ORDER BY function_name, arg_types;

-- QUERY 3: Behavioral markers (20261123 + reconciled 20261218) and companion object status (no raw source output)
WITH perm_src AS (
  SELECT
    true AS exists_flag,
    pg_catalog.regexp_replace(
      pg_catalog.regexp_replace(COALESCE(p.prosrc, ''), '/\*.*?\*/', ' ', 'g'),
      E'--[^\r\n]*',
      ' ',
      'g'
    ) AS body_clean,
    pg_catalog.lower(
      pg_catalog.regexp_replace(
        pg_catalog.regexp_replace(
          pg_catalog.regexp_replace(COALESCE(p.prosrc, ''), E'/\\*.*?\\*/', ' ', 'gs'),
          E'--[^\r\n]*',
          ' ',
          'g'
        ),
        E'\\s+',
        ' ',
        'g'
      )
    ) AS body_lower
  FROM pg_catalog.pg_proc p
  WHERE p.oid = pg_catalog.to_regprocedure('public.admin_permanently_delete_website(uuid, uuid, text, text)')
),
perm_row AS (
  SELECT
    COALESCE((SELECT exists_flag FROM perm_src LIMIT 1), false) AS exists_flag,
    COALESCE((SELECT body_clean FROM perm_src LIMIT 1), '') AS body_clean,
    COALESCE((SELECT body_lower FROM perm_src LIMIT 1), '') AS body_lower
),
legacy_src AS (
  SELECT
    true AS exists_flag,
    pg_catalog.regexp_replace(
      pg_catalog.regexp_replace(COALESCE(p.prosrc, ''), '/\*.*?\*/', ' ', 'g'),
      E'--[^\r\n]*',
      ' ',
      'g'
    ) AS body_clean
  FROM pg_catalog.pg_proc p
  WHERE p.oid = pg_catalog.to_regprocedure('public.admin_delete_subscribed_website(uuid)')
),
legacy_row AS (
  SELECT
    COALESCE((SELECT exists_flag FROM legacy_src LIMIT 1), false) AS exists_flag,
    COALESCE((SELECT body_clean FROM legacy_src LIMIT 1), '') AS body_clean
),
markers AS (
  SELECT 'M01' AS item_id, 'admin_permanently_delete_website' AS target_object, 'marker' AS item_type,
         'Rejects authenticated and anon active roles' AS description,
         (pr.exists_flag AND pr.body_clean ~* 'v_active_role\s+in\s*\(\s*''authenticated''\s*,\s*''anon''\s*\)') AS passed,
         'Defense-in-depth role guard matching 20261123.' AS notes
  FROM perm_row pr
  UNION ALL
  SELECT 'M02', 'admin_permanently_delete_website', 'marker',
         'Calls public.is_verified_platform_admin(p_admin_id)',
         (pr.exists_flag AND pr.body_clean ~* 'public\.is_verified_platform_admin\s*\(\s*p_admin_id\s*\)'),
         'DB-level admin verification guard.'
  FROM perm_row pr
  UNION ALL
  SELECT 'M03', 'admin_permanently_delete_website', 'marker',
         'Acquires transactional advisory lock (pg_advisory_xact_lock)',
         (pr.exists_flag AND pr.body_clean ~* 'pg_advisory_xact_lock'),
         'Serializes concurrent deletion and cleanup operations.'
  FROM perm_row pr
  UNION ALL
  SELECT 'M04', 'admin_permanently_delete_website', 'marker',
         'Locks target rows with FOR UPDATE',
         (pr.exists_flag AND pr.body_clean ~* '\mfor\s+update\M'),
         'Prevents concurrent mutation during exclusivity checks.'
  FROM perm_row pr
  UNION ALL
  SELECT 'M05', 'admin_permanently_delete_website', 'marker',
         'Requires subdomain confirmation check',
         (pr.exists_flag AND pr.body_clean ~* 'v_clean_confirm\s+is\s+distinct\s+from\s+v_site_subdomain'),
         'Verifies caller-supplied subdomain against target website.'
  FROM perm_row pr
  UNION ALL
  SELECT 'M06', 'admin_permanently_delete_website', 'marker',
         'Scans surviving sibling config (servicesOrProducts, draft, productCatalogMeta)',
         (pr.exists_flag
           AND pr.body_clean ~* 'servicesorproducts'
           AND pr.body_clean ~* 'draft'
           AND pr.body_clean ~* 'productcatalogmeta'),
         'Detects products referenced by sibling websites.'
  FROM perm_row pr
  UNION ALL
  SELECT 'M07', 'admin_permanently_delete_website', 'marker',
         'Preserves sibling-referenced products via UPDATE website_id = NULL',
         (pr.exists_flag
           AND pr.body_clean ~* '\mv_preserved_shared_product_ids\M'
           AND pr.body_clean ~* 'update\s+public\.products\s+set\s+website_id\s*=\s*null\s+where\s+id\s*=\s*any\s*\(\s*v_preserved_shared_product_ids\s*\)'),
         'Absent in older 20261122 draft; required by 20261123.'
  FROM perm_row pr
  UNION ALL
  SELECT 'M08', 'admin_permanently_delete_website', 'marker',
         'Explicitly deletes exclusive products via v_exclusive_product_ids',
         (pr.exists_flag
           AND pr.body_clean ~* '\mv_exclusive_product_ids\M'
           AND pr.body_clean ~* 'delete\s+from\s+public\.products\s+where\s+id\s*=\s*any\s*\(\s*v_exclusive_product_ids\s*\)'),
         'Prevents ON DELETE SET NULL from orphaning exclusive products.'
  FROM perm_row pr
  UNION ALL
  SELECT 'M09', 'admin_permanently_delete_website', 'marker',
         'No blind DELETE FROM products WHERE website_id = ...',
         (pr.exists_flag AND NOT (pr.body_clean ~* 'delete\s+from\s+(public\.)?products\s+where\s+website_id\s*=')),
         'Old 20261122 draft blindly deleted all website_id products.'
  FROM perm_row pr
  UNION ALL
  SELECT 'M10', 'admin_permanently_delete_website', 'marker',
         'Updates shared products to NULL before deleting subscribed_websites',
         (pr.exists_flag
           AND pr.body_clean ~* 'update\s+public\.products\s+set\s+website_id\s*=\s*null\s+where\s+id\s*=\s*any\s*\(\s*v_preserved_shared_product_ids\s*\).*delete\s+from\s+public\.subscribed_websites\s+where\s+id\s*=\s*p_website_id'),
         'Ensures preservation runs prior to website deletion.'
  FROM perm_row pr
  UNION ALL
  SELECT 'M11', 'admin_permanently_delete_website', 'marker',
         'Deletes exclusive products before deleting subscribed_websites',
         (pr.exists_flag
           AND pr.body_clean ~* 'delete\s+from\s+public\.products\s+where\s+id\s*=\s*any\s*\(\s*v_exclusive_product_ids\s*\).*delete\s+from\s+public\.subscribed_websites\s+where\s+id\s*=\s*p_website_id'),
         'Ensures exclusive deletion runs prior to website deletion.'
  FROM perm_row pr
  UNION ALL
  SELECT 'M12', 'admin_permanently_delete_website', 'marker',
         'Aborts on AMBIGUOUS_NULL_STORE_PRODUCTS',
         (pr.exists_flag AND pr.body_clean ~* 'ambiguous_null_store_products'),
         'Protects against ambiguous NULL store_id ownership.'
  FROM perm_row pr
  UNION ALL
  SELECT 'M13', 'admin_permanently_delete_website', 'marker',
         'Deletes store only when v_exclusive_store_id IS NOT NULL',
         (pr.exists_flag AND pr.body_clean ~* 'delete\s+from\s+public\.stores\s+where\s+id\s*=\s*v_exclusive_store_id'),
         'Preserves shared stores.'
  FROM perm_row pr
  UNION ALL
  SELECT 'M14', 'admin_permanently_delete_website', 'marker',
         'Writes immutable audit record to website_lifecycle_audit_logs',
         (pr.exists_flag AND pr.body_clean ~* 'insert\s+into\s+public\.website_lifecycle_audit_logs'),
         'Retains deletion audit trail.'
  FROM perm_row pr
  UNION ALL
  SELECT 'M15', 'admin_permanently_delete_website', 'marker',
         'Queues cleanup job in website_deletion_storage_cleanups',
         (pr.exists_flag AND pr.body_clean ~* 'insert\s+into\s+public\.website_deletion_storage_cleanups'),
         'Tracks durable post-commit storage cleanup.'
  FROM perm_row pr
  UNION ALL
  SELECT 'M16', 'admin_permanently_delete_website', 'marker',
         'Reserves candidate paths in storage_deletion_reservations',
         (pr.exists_flag AND pr.body_clean ~* 'insert\s+into\s+public\.storage_deletion_reservations'),
         'Guards storage paths against concurrent re-reference.'
  FROM perm_row pr
  UNION ALL
  SELECT 'M17', 'admin_permanently_delete_website', 'marker',
         'Deterministic candidate path ordering (DISTINCT subquery + ORDER BY lower(p_cand), p_cand)',
         (pr.exists_flag
           AND pr.body_lower ~ 'pg_catalog\.array_agg\(p_cand order by pg_catalog\.lower\(p_cand\), p_cand\), array\[\]::text\[\]\) into v_all_candidate_paths from \( select distinct p_cand from pg_catalog\.unnest\('),
         'Reconciled 20261218 requirement (check A11): prevents non-deterministic ordering across runs.'
  FROM perm_row pr
  UNION ALL
  SELECT 'M18', 'admin_permanently_delete_website', 'marker',
         'Ordered storage_path: transaction advisory locks precede global surviving-reference scan',
         (pr.exists_flag
           AND pr.body_lower ~ 'for v_rel_lower in select distinct pg_catalog\.lower\(p\) as pl from pg_catalog\.unnest\(v_all_candidate_paths\) as p order by pl loop perform pg_catalog\.pg_advisory_xact_lock\( pg_catalog\.hashtextextended\(''storage_path:'' \|\| v_rel_lower, 0\) \); end loop'
           AND pg_catalog.strpos(pr.body_lower, '''website_cleanup:''') > 0
           AND pg_catalog.strpos(pr.body_lower, '''storage_path:''') > pg_catalog.strpos(pr.body_lower, '''website_cleanup:''')
           AND pg_catalog.strpos(pr.body_lower, 'public.find_surviving_website_asset_references') > pg_catalog.strpos(pr.body_lower, '''storage_path:''')),
         'Reconciled 20261218 requirement (check A12): matches guard_reserved_storage_paths lock key.'
  FROM perm_row pr
  UNION ALL
  SELECT 'M19', 'admin_permanently_delete_website', 'marker',
         'Owner-scoped /general/ cleanup eligibility only after surviving-reference exclusion',
         (pr.exists_flag
           AND pr.body_lower ~ 'if v_rel_lower = any\(coalesce\(v_referenced_paths_lower, array\[\]::text\[\]\)\) then v_preserved_reference_paths := v_preserved_reference_paths \|\| pg_catalog\.jsonb_build_array\(v_rel_storage_path\); elsif \([^;]*v_site\.user_id is not null and v_rel_lower like \(pg_catalog\.lower\(v_site\.user_id::text \|\| ''/general/''\) \|\| ''%''\)[^;]*\) then v_cleanup_object_paths :='
           AND pg_catalog.strpos(pr.body_lower, 'if v_rel_lower = any(coalesce(v_referenced_paths_lower') > 0
           AND pg_catalog.strpos(pr.body_lower, '''/general/''') > pg_catalog.strpos(pr.body_lower, 'if v_rel_lower = any(coalesce(v_referenced_paths_lower')
           AND ((pg_catalog.length(pr.body_lower) - pg_catalog.length(pg_catalog.replace(pr.body_lower, 'general', ''))) / 7) = 1),
         'Reconciled 20261218 requirement (check A13): single owner-gated /general/ branch after reference check.'
  FROM perm_row pr
  UNION ALL
  SELECT 'M20', 'admin_permanently_delete_website', 'marker',
         '/general/ is never added to recursive scope prefixes (v_scope_prefixes)',
         (pr.exists_flag
           AND NOT (pr.body_lower ~ 'v_scope_prefixes[^;]*general')
           AND NOT (pr.body_lower ~ 'cleanup_scope_prefixes[^;]*general')
           AND NOT (pr.body_lower ~ 'cleanupscopeprefixes[^,}]*general')
           AND NOT (pr.body_lower ~ 'jsonb_build_array\([^)]*general')
           AND pr.body_lower ~ 'v_scope_prefixes := jsonb_build_array\(v_site\.user_id::text \|\| ''/'' \|\| p_website_id::text\);'
           AND pr.body_lower ~ 'v_scope_prefixes := v_scope_prefixes \|\| jsonb_build_array\(v_site\.user_id::text \|\| ''/'' \|\| v_exclusive_store_id::text\);'
           AND pr.body_lower ~ '''cleanupscopeprefixes'', v_scope_prefixes'
           AND ((pg_catalog.length(pr.body_lower) - pg_catalog.length(pg_catalog.replace(pr.body_lower, 'v_scope_prefixes :=', ''))) / 19) = 2),
         'Reconciled 20261218 requirement (check A14): recursive folder sweeps stay limited to website/exclusive-store scopes.'
  FROM perm_row pr
  UNION ALL
  SELECT 'M21', 'admin_permanently_delete_website', 'marker',
         'Preserved staging CSV cleanup-job gate and 3-state referenced_aborted reservation upsert',
         (pr.exists_flag
           AND pr.body_lower ~ 'if v_site\.user_id is not null then v_scope_prefixes'
           AND NOT (pr.body_lower ~ 'if v_site\.user_id is not null or v_manual_review_required')
           AND pr.body_lower ~ 'if pg_catalog\.jsonb_array_length\(v_cleanup_object_paths\) > 0 then insert into public\.storage_deletion_reservations'
           AND pr.body_lower ~ 'on conflict \(object_path_lower\) do update'
           AND pr.body_lower ~ 'when public\.storage_deletion_reservations\.status = ''referenced_aborted'' then ''referenced_aborted'' else ''reserved'''
           AND NOT (pr.body_lower ~ 'status in \([^)]*''manual_review''')
           AND NOT (pr.body_lower ~ 'status in \([^)]*''failed''')),
         'Reconciled 20261218 requirement (check A15): distinguishes reconciled staging function from 20261123/20261130 variants.'
  FROM perm_row pr
  UNION ALL
  SELECT 'L01', 'admin_delete_subscribed_website', 'marker',
         'Absent OR raises disabled exception referencing safe workflow',
         (NOT lr.exists_flag
           OR (lr.body_clean ~* '\mraise\s+exception\M'
             AND lr.body_clean ~* '\mis\s+disabled\M'
             AND lr.body_clean ~* '\madmin_permanently_delete_website\M')),
         CASE WHEN lr.exists_flag THEN 'Function is installed; body inspected.' ELSE 'Function is absent/dropped.' END
  FROM legacy_row lr
  UNION ALL
  SELECT 'L02', 'admin_delete_subscribed_website', 'marker',
         'Absent OR contains no active DELETE/TRUNCATE on subscribed_websites',
         (NOT lr.exists_flag
           OR NOT (lr.body_clean ~* '\m(delete\s+from\s+|truncate\s+(table\s+)?)(only\s+)?("?public"?\.)?"?subscribed_websites"?')),
         CASE WHEN lr.exists_flag THEN 'Function is installed; comment-stripped body inspected.' ELSE 'Function is absent/dropped.' END
  FROM legacy_row lr
),
companion_objects AS (
  SELECT
    'T01' AS item_id,
    'public.website_deletion_storage_cleanups' AS target_object,
    'table' AS item_type,
    'Exists with RLS enabled and no anon access or authenticated writes' AS description,
    (
      pg_catalog.to_regclass('public.website_deletion_storage_cleanups') IS NOT NULL
      AND COALESCE((SELECT c.relrowsecurity FROM pg_catalog.pg_class c WHERE c.oid = pg_catalog.to_regclass('public.website_deletion_storage_cleanups')), false)
      AND NOT (
        CASE
          WHEN pg_catalog.to_regclass('public.website_deletion_storage_cleanups') IS NOT NULL
               AND EXISTS (SELECT 1 FROM pg_catalog.pg_roles r WHERE r.rolname = 'anon')
          THEN COALESCE(pg_catalog.has_table_privilege('anon'::name, pg_catalog.to_regclass('public.website_deletion_storage_cleanups')::oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE'), false)
          ELSE false
        END
      )
      AND NOT (
        CASE
          WHEN pg_catalog.to_regclass('public.website_deletion_storage_cleanups') IS NOT NULL
               AND EXISTS (SELECT 1 FROM pg_catalog.pg_roles r WHERE r.rolname = 'authenticated')
          THEN COALESCE(pg_catalog.has_table_privilege('authenticated'::name, pg_catalog.to_regclass('public.website_deletion_storage_cleanups')::oid, 'INSERT, UPDATE, DELETE, TRUNCATE'), false)
          ELSE false
        END
      )
    ) AS passed,
    'exists=' || (pg_catalog.to_regclass('public.website_deletion_storage_cleanups') IS NOT NULL)::text
      || ', rls=' || COALESCE((SELECT c.relrowsecurity::text FROM pg_catalog.pg_class c WHERE c.oid = pg_catalog.to_regclass('public.website_deletion_storage_cleanups')), 'missing') AS notes
  UNION ALL
  SELECT
    'T02',
    'public.storage_deletion_reservations',
    'table',
    'Exists with RLS enabled and no anon or authenticated privileges',
    (
      pg_catalog.to_regclass('public.storage_deletion_reservations') IS NOT NULL
      AND COALESCE((SELECT c.relrowsecurity FROM pg_catalog.pg_class c WHERE c.oid = pg_catalog.to_regclass('public.storage_deletion_reservations')), false)
      AND NOT (
        CASE
          WHEN pg_catalog.to_regclass('public.storage_deletion_reservations') IS NOT NULL
               AND EXISTS (SELECT 1 FROM pg_catalog.pg_roles r WHERE r.rolname = 'anon')
          THEN COALESCE(pg_catalog.has_table_privilege('anon'::name, pg_catalog.to_regclass('public.storage_deletion_reservations')::oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE'), false)
          ELSE false
        END
      )
      AND NOT (
        CASE
          WHEN pg_catalog.to_regclass('public.storage_deletion_reservations') IS NOT NULL
               AND EXISTS (SELECT 1 FROM pg_catalog.pg_roles r WHERE r.rolname = 'authenticated')
          THEN COALESCE(pg_catalog.has_table_privilege('authenticated'::name, pg_catalog.to_regclass('public.storage_deletion_reservations')::oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE'), false)
          ELSE false
        END
      )
    ),
    'exists=' || (pg_catalog.to_regclass('public.storage_deletion_reservations') IS NOT NULL)::text
      || ', rls=' || COALESCE((SELECT c.relrowsecurity::text FROM pg_catalog.pg_class c WHERE c.oid = pg_catalog.to_regclass('public.storage_deletion_reservations')), 'missing')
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
    'Exists with no PUBLIC, anon, or authenticated EXECUTE privilege',
    (
      pg_catalog.to_regprocedure(h.sig) IS NOT NULL
      AND NOT EXISTS (
        SELECT 1
        FROM pg_catalog.pg_proc p
        WHERE p.oid = pg_catalog.to_regprocedure(h.sig)
          AND (
            p.proacl IS NULL
            OR EXISTS (SELECT 1 FROM pg_catalog.aclexplode(p.proacl) a WHERE a.grantee = 0::oid AND a.privilege_type = 'EXECUTE')
            OR (CASE WHEN EXISTS (SELECT 1 FROM pg_catalog.pg_roles r WHERE r.rolname = 'anon') THEN pg_catalog.has_function_privilege('anon'::name, p.oid, 'EXECUTE') ELSE false END)
            OR (CASE WHEN EXISTS (SELECT 1 FROM pg_catalog.pg_roles r WHERE r.rolname = 'authenticated') THEN pg_catalog.has_function_privilege('authenticated'::name, p.oid, 'EXECUTE') ELSE false END)
          )
      )
    ),
    'exists=' || (pg_catalog.to_regprocedure(h.sig) IS NOT NULL)::text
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
    pg_catalog.regexp_replace(
      pg_catalog.regexp_replace(COALESCE(p.prosrc, ''), '/\*.*?\*/', ' ', 'g'),
      E'--[^\r\n]*',
      ' ',
      'g'
    ) AS body_clean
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
    (r.body_clean ~* '\mdelete\s+from\s+(only\s+)?("?public"?\.)?"?subscribed_websites"?') AS has_direct_delete,
    (r.body_clean ~* '\mtruncate\s+(table\s+)?(only\s+)?("?public"?\.)?"?subscribed_websites"?') AS has_direct_truncate,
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

-- QUERY 9: Consolidated E03 website-deletion safety audit (30 checks + Z01 summary + Z99 verdict)
WITH role_flags AS (
  SELECT
    EXISTS (SELECT 1 FROM pg_catalog.pg_roles r WHERE r.rolname = 'anon') AS has_anon,
    EXISTS (SELECT 1 FROM pg_catalog.pg_roles r WHERE r.rolname = 'authenticated') AS has_auth,
    EXISTS (SELECT 1 FROM pg_catalog.pg_roles r WHERE r.rolname = 'service_role') AS has_svc
),
perm_exact AS (
  SELECT
    p.oid,
    pg_catalog.format_type(p.prorettype, NULL)::text AS return_type,
    p.proretset AS returns_set,
    p.prosecdef AS is_secdef,
    l.lanname::text AS lang,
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
            CASE WHEN a.grantee = 0::oid THEN 'PUBLIC' ELSE COALESCE(r.rolname::text, 'oid:' || a.grantee::bigint::text) END
              || ':' || a.privilege_type
              || CASE WHEN a.is_grantable THEN '[GRANTABLE]' ELSE '' END,
            ', ' ORDER BY
              CASE WHEN a.grantee = 0::oid THEN 'PUBLIC' ELSE COALESCE(r.rolname::text, 'oid:' || a.grantee::bigint::text) END COLLATE "C"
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
    pg_catalog.regexp_replace(
      pg_catalog.regexp_replace(COALESCE(p.prosrc, ''), '/\*.*?\*/', ' ', 'g'),
      E'--[^\r\n]*',
      ' ',
      'g'
    ) AS body_clean,
    pg_catalog.lower(
      pg_catalog.regexp_replace(
        pg_catalog.regexp_replace(
          pg_catalog.regexp_replace(COALESCE(p.prosrc, ''), E'/\\*.*?\\*/', ' ', 'gs'),
          E'--[^\r\n]*',
          ' ',
          'g'
        ),
        E'\\s+',
        ' ',
        'g'
      )
    ) AS body_lower
  FROM pg_catalog.pg_proc p
  JOIN pg_catalog.pg_language l ON l.oid = p.prolang
  CROSS JOIN role_flags rf
  WHERE p.oid = pg_catalog.to_regprocedure('public.admin_permanently_delete_website(uuid, uuid, text, text)')
),
perm_overloads AS (
  SELECT
    COUNT(*) FILTER (WHERE n.nspname = 'public')::bigint AS total_count,
    COUNT(*) FILTER (WHERE n.nspname <> 'public')::bigint AS other_schema_count
  FROM pg_catalog.pg_proc p
  JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname NOT IN ('pg_catalog', 'information_schema')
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
    pg_catalog.regexp_replace(
      pg_catalog.regexp_replace(COALESCE(p.prosrc, ''), '/\*.*?\*/', ' ', 'g'),
      E'--[^\r\n]*',
      ' ',
      'g'
    ) AS body_clean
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
    pg_catalog.regexp_replace(
      pg_catalog.regexp_replace(COALESCE(p.prosrc, ''), '/\*.*?\*/', ' ', 'g'),
      E'--[^\r\n]*',
      ' ',
      'g'
    ) AS body_clean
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
    (body_clean ~* '\m(delete\s+from\s+|truncate\s+(table\s+)?)(only\s+)?("?public"?\.)?"?subscribed_websites"?') AS has_direct_del,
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
      pg_catalog.regexp_replace(
        pg_catalog.regexp_replace(COALESCE(p.prosrc, ''), '/\*.*?\*/', ' ', 'g'),
        E'--[^\r\n]*',
        ' ',
        'g'
      ) ~* '\mif\s+new\.website_id\s+is\s+null\s+then\s+return\s+new\s*;'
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
              p.proacl IS NULL
              OR EXISTS (SELECT 1 FROM pg_catalog.aclexplode(p.proacl) a WHERE a.grantee = 0::oid AND a.privilege_type = 'EXECUTE')
              OR (CASE WHEN rf.has_anon THEN pg_catalog.has_function_privilege('anon'::name, p.oid, 'EXECUTE') ELSE false END)
              OR (CASE WHEN rf.has_auth THEN pg_catalog.has_function_privilege('authenticated'::name, p.oid, 'EXECUTE') ELSE false END)
            )
        )
    )::bigint AS exposed_helpers
  FROM helper_sigs hs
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
    COALESCE((SELECT return_type FROM perm_exact LIMIT 1), 'missing') AS perm_ret,
    COALESCE((SELECT returns_set FROM perm_exact LIMIT 1), false) AS perm_retset,
    COALESCE((SELECT is_secdef FROM perm_exact LIMIT 1), false) AS perm_secdef,
    COALESCE((SELECT sp_ok FROM perm_exact LIMIT 1), false) AS perm_sp_ok,
    COALESCE((SELECT exec_pub FROM perm_exact LIMIT 1), false) AS perm_exec_pub,
    COALESCE((SELECT exec_anon FROM perm_exact LIMIT 1), false) AS perm_exec_anon,
    COALESCE((SELECT exec_auth FROM perm_exact LIMIT 1), false) AS perm_exec_auth,
    COALESCE((SELECT exec_svc FROM perm_exact LIMIT 1), false) AS perm_exec_svc,
    rf.has_anon,
    rf.has_auth,
    rf.has_svc,
    COALESCE((SELECT proacl_is_null FROM perm_exact LIMIT 1), true) AS perm_proacl_null,
    COALESCE((SELECT unexpected_acl_cnt FROM perm_exact LIMIT 1), -1) AS perm_unexpected_acl_cnt,
    COALESCE((SELECT unexpected_acl_list FROM perm_exact LIMIT 1), 'missing') AS perm_unexpected_acl_list,
    COALESCE((SELECT non_exec_cnt FROM perm_exact LIMIT 1), -1) AS perm_non_exec_cnt,
    COALESCE((SELECT has_grant_option FROM perm_exact LIMIT 1), false) AS perm_has_grant_option,
    COALESCE((SELECT body_sha256 FROM perm_exact LIMIT 1), 'missing') AS perm_sha256,
    COALESCE((SELECT body_clean FROM perm_exact LIMIT 1), '') AS perm_clean,
    COALESCE((SELECT body_lower FROM perm_exact LIMIT 1), '') AS perm_lower,
    (SELECT total_count FROM perm_overloads) AS perm_overload_cnt,
    (SELECT other_schema_count FROM perm_overloads) AS perm_other_schema_overload_cnt,

    (SELECT COUNT(*)::bigint FROM legacy_all) AS legacy_cnt,
    (SELECT COUNT(*)::bigint FROM legacy_all WHERE arg_types <> 'uuid') AS legacy_extra_overload_cnt,
    (SELECT COUNT(*)::bigint FROM legacy_all WHERE exec_pub OR exec_anon OR exec_auth) AS legacy_client_exec_cnt,
    (SELECT COUNT(*)::bigint FROM legacy_all WHERE exec_pub) AS legacy_pub_cnt,
    (SELECT COUNT(*)::bigint FROM legacy_all WHERE exec_anon) AS legacy_anon_cnt,
    (SELECT COUNT(*)::bigint FROM legacy_all WHERE exec_auth) AS legacy_auth_cnt,
    (
      SELECT COUNT(*)::bigint
      FROM legacy_all
      WHERE (body_clean ~* '\m(delete\s+from\s+|truncate\s+(table\s+)?)(only\s+)?("?public"?\.)?"?subscribed_websites"?')
         OR NOT (
           body_clean ~* '\mraise\s+exception\M'
           AND body_clean ~* '\mis\s+disabled\M'
           AND body_clean ~* '\madmin_permanently_delete_website\M'
         )
    ) AS legacy_active_or_not_stub_cnt,
    (SELECT COUNT(*)::bigint FROM legacy_all WHERE is_secdef) AS legacy_secdef_cnt,
    (SELECT COUNT(*)::bigint FROM legacy_all WHERE NOT sp_ok) AS legacy_bad_sp_cnt,
    COALESCE((SELECT body_sha256 FROM legacy_all WHERE arg_types = 'uuid' LIMIT 1), 'absent') AS legacy_sha256,

    (SELECT COUNT(*)::bigint FROM other_scan WHERE has_direct_del AND NOT calls_safe) AS other_bypass_cnt,
    COALESCE((SELECT pg_catalog.string_agg(sig_label, ', ' ORDER BY sig_label) FROM other_scan WHERE has_direct_del AND NOT calls_safe), 'none') AS other_bypass_list,
    (SELECT COUNT(*)::bigint FROM other_scan WHERE has_dyn_del) AS other_dyn_cnt,
    COALESCE((SELECT pg_catalog.string_agg(sig_label, ', ' ORDER BY sig_label) FROM other_scan WHERE has_dyn_del), 'none') AS other_dyn_list,
    (SELECT COUNT(*)::bigint FROM other_scan WHERE has_direct_del AND calls_safe) AS other_dual_cnt,
    COALESCE((SELECT pg_catalog.string_agg(sig_label, ', ' ORDER BY sig_label) FROM other_scan WHERE has_direct_del AND calls_safe), 'none') AS other_dual_list,

    (pg_catalog.to_regclass('public.website_deletion_storage_cleanups') IS NOT NULL) AS has_cleanup_tbl,
    COALESCE((SELECT c.relrowsecurity FROM pg_catalog.pg_class c WHERE c.oid = pg_catalog.to_regclass('public.website_deletion_storage_cleanups')), false) AS cleanup_rls,
    (
      CASE
        WHEN pg_catalog.to_regclass('public.website_deletion_storage_cleanups') IS NOT NULL
        THEN (
          (CASE WHEN rf.has_anon THEN COALESCE(pg_catalog.has_table_privilege('anon'::name, pg_catalog.to_regclass('public.website_deletion_storage_cleanups')::oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE'), false) ELSE false END)
          OR (CASE WHEN rf.has_auth THEN COALESCE(pg_catalog.has_table_privilege('authenticated'::name, pg_catalog.to_regclass('public.website_deletion_storage_cleanups')::oid, 'INSERT, UPDATE, DELETE, TRUNCATE'), false) ELSE false END)
        )
        ELSE false
      END
    ) AS cleanup_client_exposed,
    (pg_catalog.to_regclass('public.storage_deletion_reservations') IS NOT NULL) AS has_res_tbl,
    COALESCE((SELECT c.relrowsecurity FROM pg_catalog.pg_class c WHERE c.oid = pg_catalog.to_regclass('public.storage_deletion_reservations')), false) AS res_rls,
    (
      CASE
        WHEN pg_catalog.to_regclass('public.storage_deletion_reservations') IS NOT NULL
        THEN (
          (CASE WHEN rf.has_anon THEN COALESCE(pg_catalog.has_table_privilege('anon'::name, pg_catalog.to_regclass('public.storage_deletion_reservations')::oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE'), false) ELSE false END)
          OR (CASE WHEN rf.has_auth THEN COALESCE(pg_catalog.has_table_privilege('authenticated'::name, pg_catalog.to_regclass('public.storage_deletion_reservations')::oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE'), false) ELSE false END)
        )
        ELSE false
      END
    ) AS res_client_exposed,
    (pg_catalog.to_regclass('public.website_lifecycle_audit_logs') IS NOT NULL) AS has_audit_tbl,
    (SELECT missing_helpers FROM helper_stats) AS missing_helpers,
    (SELECT exposed_helpers FROM helper_stats) AS exposed_helpers,

    (SELECT COUNT(*)::bigint FROM prod_site_fks) AS fk_cnt,
    (SELECT COUNT(*)::bigint FROM prod_site_fks WHERE ref_table = 'public.subscribed_websites' AND ref_cols = ARRAY['id']::text[] AND convalidated) AS fk_valid_cnt,
    COALESCE((SELECT confdeltype FROM prod_site_fks WHERE ref_table = 'public.subscribed_websites' AND ref_cols = ARRAY['id']::text[] LIMIT 1), 'missing') AS fk_deltype,
    COALESCE((SELECT pg_catalog.string_agg(conname || '(' || confdeltype || ',valid=' || convalidated || ')', ', ' ORDER BY conname) FROM prod_site_fks), 'none') AS fk_summary,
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
    (
      m.perm_exists
      AND m.perm_clean ~* 'servicesorproducts'
      AND m.perm_clean ~* 'draft'
      AND m.perm_clean ~* 'productcatalogmeta'
      AND m.perm_clean ~* '\mv_preserved_shared_product_ids\M'
      AND m.perm_clean ~* 'update\s+public\.products\s+set\s+website_id\s*=\s*null\s+where\s+id\s*=\s*any\s*\(\s*v_preserved_shared_product_ids\s*\)'
    ) AS ok_preserve_shared,
    (
      m.perm_exists
      AND m.perm_clean ~* '\mv_exclusive_product_ids\M'
      AND m.perm_clean ~* 'delete\s+from\s+public\.products\s+where\s+id\s*=\s*any\s*\(\s*v_exclusive_product_ids\s*\)'
      AND NOT (m.perm_clean ~* 'delete\s+from\s+(public\.)?products\s+where\s+website_id\s*=')
    ) AS ok_delete_exclusive,
    (
      m.perm_exists
      AND m.perm_clean ~* 'update\s+public\.products\s+set\s+website_id\s*=\s*null\s+where\s+id\s*=\s*any\s*\(\s*v_preserved_shared_product_ids\s*\).*delete\s+from\s+public\.subscribed_websites\s+where\s+id\s*=\s*p_website_id'
      AND m.perm_clean ~* 'delete\s+from\s+public\.products\s+where\s+id\s*=\s*any\s*\(\s*v_exclusive_product_ids\s*\).*delete\s+from\s+public\.subscribed_websites\s+where\s+id\s*=\s*p_website_id'
    ) AS ok_order,
    (
      m.perm_exists
      AND m.perm_clean ~* 'v_active_role\s+in\s*\(\s*''authenticated''\s*,\s*''anon''\s*\)'
      AND m.perm_clean ~* 'public\.is_verified_platform_admin\s*\(\s*p_admin_id\s*\)'
      AND m.perm_clean ~* 'pg_advisory_xact_lock'
      AND m.perm_clean ~* '\mfor\s+update\M'
      AND m.perm_clean ~* 'v_clean_confirm\s+is\s+distinct\s+from\s+v_site_subdomain'
      AND m.perm_clean ~* 'ambiguous_null_store_products'
      AND m.perm_clean ~* 'delete\s+from\s+public\.stores\s+where\s+id\s*=\s*v_exclusive_store_id'
      AND m.perm_clean ~* 'insert\s+into\s+public\.website_lifecycle_audit_logs'
      AND m.perm_clean ~* 'insert\s+into\s+public\.website_deletion_storage_cleanups'
      AND m.perm_clean ~* 'insert\s+into\s+public\.storage_deletion_reservations'
    ) AS ok_guards,
    (m.perm_clean ~* 'delete\s+from\s+(public\.)?products\s+where\s+website_id\s*=') AS has_blind_prod_delete,

    -- Reconciled 20261218 explicit behavioral evaluations (never bypassable by hash alone)
    (
      m.perm_exists
      AND m.perm_lower ~ 'pg_catalog\.array_agg\(p_cand order by pg_catalog\.lower\(p_cand\), p_cand\), array\[\]::text\[\]\) into v_all_candidate_paths from \( select distinct p_cand from pg_catalog\.unnest\('
    ) AS ok_cand_sort,
    (m.perm_lower ~ 'order by pg_catalog\.lower\(p_cand\)') AS has_any_cand_lower_sort,

    pg_catalog.strpos(m.perm_lower, '''website_cleanup:''') AS pos_site_lock,
    pg_catalog.strpos(m.perm_lower, '''storage_path:''') AS pos_storage_lock,
    pg_catalog.strpos(m.perm_lower, 'public.find_surviving_website_asset_references') AS pos_find_refs,
    (
      m.perm_exists
      AND m.perm_lower ~ 'for v_rel_lower in select distinct pg_catalog\.lower\(p\) as pl from pg_catalog\.unnest\(v_all_candidate_paths\) as p order by pl loop perform pg_catalog\.pg_advisory_xact_lock\( pg_catalog\.hashtextextended\(''storage_path:'' \|\| v_rel_lower, 0\) \); end loop'
      AND pg_catalog.strpos(m.perm_lower, '''website_cleanup:''') > 0
      AND pg_catalog.strpos(m.perm_lower, '''storage_path:''') > pg_catalog.strpos(m.perm_lower, '''website_cleanup:''')
      AND pg_catalog.strpos(m.perm_lower, 'public.find_surviving_website_asset_references') > pg_catalog.strpos(m.perm_lower, '''storage_path:''')
    ) AS ok_storage_locks,
    (
      pg_catalog.strpos(m.perm_lower, '''storage_path:''') > 0
      AND pg_catalog.strpos(m.perm_lower, 'public.find_surviving_website_asset_references') > pg_catalog.strpos(m.perm_lower, '''storage_path:''')
      AND m.perm_lower ~ 'order by[^;]*loop perform[^;]*pg_advisory_xact_lock[^;]*''storage_path:'''
    ) AS has_ordered_lock_variant,

    pg_catalog.strpos(m.perm_lower, 'if v_rel_lower = any(coalesce(v_referenced_paths_lower') AS pos_ref_branch,
    pg_catalog.strpos(m.perm_lower, '''/general/''') AS pos_general,
    ((pg_catalog.length(m.perm_lower) - pg_catalog.length(pg_catalog.replace(m.perm_lower, 'general', ''))) / 7)::integer AS general_occ_cnt,
    (
      m.perm_exists
      AND m.perm_lower ~ 'if v_rel_lower = any\(coalesce\(v_referenced_paths_lower, array\[\]::text\[\]\)\) then v_preserved_reference_paths := v_preserved_reference_paths \|\| pg_catalog\.jsonb_build_array\(v_rel_storage_path\); elsif \([^;]*v_site\.user_id is not null and v_rel_lower like \(pg_catalog\.lower\(v_site\.user_id::text \|\| ''/general/''\) \|\| ''%''\)[^;]*\) then v_cleanup_object_paths :='
      AND pg_catalog.strpos(m.perm_lower, 'if v_rel_lower = any(coalesce(v_referenced_paths_lower') > 0
      AND pg_catalog.strpos(m.perm_lower, '''/general/''') > pg_catalog.strpos(m.perm_lower, 'if v_rel_lower = any(coalesce(v_referenced_paths_lower')
      AND ((pg_catalog.length(m.perm_lower) - pg_catalog.length(pg_catalog.replace(m.perm_lower, 'general', ''))) / 7) = 1
    ) AS ok_general_elig,
    (
      pg_catalog.strpos(m.perm_lower, 'if v_rel_lower = any(coalesce(v_referenced_paths_lower') > 0
      AND pg_catalog.strpos(m.perm_lower, '''/general/''') > pg_catalog.strpos(m.perm_lower, 'if v_rel_lower = any(coalesce(v_referenced_paths_lower')
      AND ((pg_catalog.length(m.perm_lower) - pg_catalog.length(pg_catalog.replace(m.perm_lower, 'general', ''))) / 7) = 1
      AND m.perm_lower ~ 'v_site\.user_id is not null and[^;]*''/general/'''
    ) AS has_general_variant_after_ref,

    (
      m.perm_lower ~ 'v_scope_prefixes[^;]*general'
      OR m.perm_lower ~ 'cleanup_scope_prefixes[^;]*general'
      OR m.perm_lower ~ 'cleanupscopeprefixes[^,}]*general'
      OR m.perm_lower ~ 'jsonb_build_array\([^)]*general'
    ) AS general_in_scope_prefixes,
    (
      m.perm_lower ~ 'v_scope_prefixes := jsonb_build_array\(v_site\.user_id::text \|\| ''/'' \|\| p_website_id::text\);'
      AND m.perm_lower ~ 'v_scope_prefixes := v_scope_prefixes \|\| jsonb_build_array\(v_site\.user_id::text \|\| ''/'' \|\| v_exclusive_store_id::text\);'
      AND m.perm_lower ~ '''cleanupscopeprefixes'', v_scope_prefixes'
    ) AS has_expected_scope_prefixes,
    ((pg_catalog.length(m.perm_lower) - pg_catalog.length(pg_catalog.replace(m.perm_lower, 'v_scope_prefixes :=', ''))) / 19)::integer AS scope_prefix_assign_cnt,
    (
      m.perm_exists
      AND NOT (
        m.perm_lower ~ 'v_scope_prefixes[^;]*general'
        OR m.perm_lower ~ 'cleanup_scope_prefixes[^;]*general'
        OR m.perm_lower ~ 'cleanupscopeprefixes[^,}]*general'
        OR m.perm_lower ~ 'jsonb_build_array\([^)]*general'
      )
      AND m.perm_lower ~ 'v_scope_prefixes := jsonb_build_array\(v_site\.user_id::text \|\| ''/'' \|\| p_website_id::text\);'
      AND m.perm_lower ~ 'v_scope_prefixes := v_scope_prefixes \|\| jsonb_build_array\(v_site\.user_id::text \|\| ''/'' \|\| v_exclusive_store_id::text\);'
      AND m.perm_lower ~ '''cleanupscopeprefixes'', v_scope_prefixes'
      AND ((pg_catalog.length(m.perm_lower) - pg_catalog.length(pg_catalog.replace(m.perm_lower, 'v_scope_prefixes :=', ''))) / 19) = 2
    ) AS ok_general_not_scoped,

    (m.perm_lower ~ 'if v_site\.user_id is not null then v_scope_prefixes') AS has_csv_job_gate,
    (m.perm_lower ~ 'if v_site\.user_id is not null or v_manual_review_required') AS has_or_manual_gate,
    (m.perm_lower ~ 'if pg_catalog\.jsonb_array_length\(v_cleanup_object_paths\) > 0 then insert into public\.storage_deletion_reservations') AS has_csv_res_gate,
    (m.perm_lower ~ 'on conflict \(object_path_lower\) do update' AND m.perm_lower ~ 'referenced_aborted') AS has_ref_aborted_upsert,
    (m.perm_lower ~ 'when public\.storage_deletion_reservations\.status = ''referenced_aborted'' then ''referenced_aborted'' else ''reserved''') AS has_3state_ref_aborted,
    (m.perm_lower ~ 'status in \([^)]*''manual_review''' OR m.perm_lower ~ 'status in \([^)]*''failed''') AS has_6state_res_status,
    (
      m.perm_exists
      AND m.perm_lower ~ 'if v_site\.user_id is not null then v_scope_prefixes'
      AND NOT (m.perm_lower ~ 'if v_site\.user_id is not null or v_manual_review_required')
      AND m.perm_lower ~ 'if pg_catalog\.jsonb_array_length\(v_cleanup_object_paths\) > 0 then insert into public\.storage_deletion_reservations'
      AND m.perm_lower ~ 'on conflict \(object_path_lower\) do update'
      AND m.perm_lower ~ 'when public\.storage_deletion_reservations\.status = ''referenced_aborted'' then ''referenced_aborted'' else ''reserved'''
      AND NOT (m.perm_lower ~ 'status in \([^)]*''manual_review''')
      AND NOT (m.perm_lower ~ 'status in \([^)]*''failed''')
    ) AS ok_csv_reservation_logic,

    CASE
      WHEN NOT m.perm_exists THEN 'MISSING'
      WHEN m.perm_sha256 = '2ca3ddf18137e2948aafdd52d999f003c45c8ad31af6422894db6bc4858b0220' THEN 'EXACT_RECONCILED_20261218'
      WHEN m.perm_sha256 = 'd130afb33c3b5133d6b7b7b97f04b2dc75c30849604017eb77d616d8e3516654' THEN 'OLD_STAGING_CSV_BASELINE'
      WHEN m.perm_sha256 = '1121ee7f74b865fa1ab66cf65daf12567c00ca72911b0f2789de2e9c3e309f16' THEN 'OUTDATED_20261123'
      WHEN m.perm_sha256 = '6548c3d0986e5d6aaa19d3e5842da7e8b42d11f44e582d1f5840cfd84e89cb4d' THEN 'OUTDATED_20261130'
      ELSE 'OTHER_UNEXPECTED'
    END AS perm_digest_label
  FROM m
),
eval2 AS (
  SELECT
    eval.*,
    (
      eval.ok_preserve_shared
      AND eval.ok_delete_exclusive
      AND eval.ok_order
      AND eval.ok_guards
      AND eval.ok_cand_sort
      AND eval.ok_storage_locks
      AND eval.ok_general_elig
      AND eval.ok_general_not_scoped
      AND eval.ok_csv_reservation_logic
    ) AS all_behaviors_ok
  FROM eval
),
checks AS (
  -- Section A: admin_permanently_delete_website
  SELECT
    'A01'::text AS check_id,
    'SAFE_DELETE_RPC'::text AS section,
    'public.admin_permanently_delete_website(uuid, uuid, text, text) exists returning jsonb'::text AS check_name,
    CASE WHEN e.perm_exists AND e.perm_ret = 'jsonb' AND NOT e.perm_retset THEN 'PASS' ELSE 'FAIL' END AS status,
    'exists=' || e.perm_exists || ', return_type=' || e.perm_ret || ', returns_set=' || e.perm_retset AS observed,
    'exists=true, return_type=jsonb, returns_set=false'::text AS expected,
    'Exact signature required by api/admin-website-action.ts and 20261123.'::text AS details
  FROM eval e
  UNION ALL
  SELECT
    'A02', 'SAFE_DELETE_RPC', 'No unexpected overloads of admin_permanently_delete_website (public or other schemas)',
    CASE
      WHEN NOT e.perm_exists THEN 'FAIL'
      WHEN e.perm_overload_cnt = 1 AND e.perm_other_schema_overload_cnt = 0 THEN 'PASS'
      ELSE 'MANUAL_REVIEW_REQUIRED'
    END,
    'public_overloads=' || e.perm_overload_cnt || ', other_schema_overloads=' || e.perm_other_schema_overload_cnt,
    'public_overloads=1, other_schema_overloads=0',
    'Extra or non-public overloads could expose an outdated deletion signature.'
  FROM eval e
  UNION ALL
  SELECT
    'A03', 'SAFE_DELETE_RPC', 'Security mode (SECURITY DEFINER vs INVOKER) and pinned search_path match 20261123',
    CASE
      WHEN NOT e.perm_exists THEN 'FAIL'
      WHEN NOT e.perm_sp_ok THEN 'FAIL'
      WHEN e.perm_secdef AND (e.perm_exec_pub OR e.perm_exec_anon OR e.perm_exec_auth) THEN 'FAIL'
      WHEN e.perm_secdef THEN 'MANUAL_REVIEW_REQUIRED'
      ELSE 'PASS'
    END,
    CASE
      WHEN NOT e.perm_exists THEN 'function_missing'
      ELSE 'security_definer=' || e.perm_secdef
        || ' (' || CASE WHEN e.perm_secdef THEN 'SECURITY DEFINER' ELSE 'SECURITY INVOKER' END || ')'
        || ', search_path_pinned=' || e.perm_sp_ok
    END,
    'security_definer=false (SECURITY INVOKER per 20261123), search_path_pinned=true',
    '20261123 defines admin_permanently_delete_website as SECURITY INVOKER (service_role only) with search_path = pg_catalog, public, pg_temp, NOT SECURITY DEFINER.'
  FROM eval e
  UNION ALL
  SELECT
    'A04', 'SAFE_DELETE_RPC', 'EXECUTE restricted to owner and service_role only (strict ACL allowlist)',
    CASE
      WHEN NOT e.perm_exists THEN 'FAIL'
      WHEN NOT (e.has_anon AND e.has_auth AND e.has_svc) THEN 'FAIL'
      WHEN e.perm_proacl_null OR e.perm_exec_pub OR e.perm_exec_anon OR e.perm_exec_auth OR NOT e.perm_exec_svc THEN 'FAIL'
      WHEN e.perm_unexpected_acl_cnt <> 0 OR e.perm_non_exec_cnt <> 0 OR e.perm_has_grant_option THEN 'FAIL'
      ELSE 'PASS'
    END,
    CASE
      WHEN NOT e.perm_exists THEN 'function_missing'
      ELSE 'proacl_null=' || e.perm_proacl_null
        || ', public=' || e.perm_exec_pub
        || ', anon=' || e.perm_exec_anon
        || ', authenticated=' || e.perm_exec_auth
        || ', service_role=' || e.perm_exec_svc
        || ', unexpected_acl=' || e.perm_unexpected_acl_cnt || ' [' || pg_catalog.left(e.perm_unexpected_acl_list, 120) || ']'
        || ', non_exec=' || e.perm_non_exec_cnt
        || ', grant_option=' || e.perm_has_grant_option
    END,
    'proacl_null=false, public=false, anon=false, authenticated=false, service_role=true, unexpected_acl=0, non_exec=0, grant_option=false',
    'Verifies both has_function_privilege and pg_catalog.aclexplode(proacl) allowlist (owner + service_role EXECUTE only).'
  FROM eval e
  UNION ALL
  SELECT
    'A05', 'SAFE_DELETE_RPC', 'Preserves sibling-referenced products via UPDATE website_id = NULL',
    CASE WHEN e.ok_preserve_shared THEN 'PASS' ELSE 'FAIL' END,
    'ok=' || e.ok_preserve_shared,
    'ok=true',
    'Checks sibling config scan and UPDATE public.products SET website_id = NULL WHERE id = ANY(v_preserved_shared_product_ids). See Query 3 M06-M07.'
  FROM eval e
  UNION ALL
  SELECT
    'A06', 'SAFE_DELETE_RPC', 'Deletes exclusive products without blind DELETE WHERE website_id = ...',
    CASE WHEN e.ok_delete_exclusive THEN 'PASS' ELSE 'FAIL' END,
    'ok=' || e.ok_delete_exclusive || ', blind_delete_detected=' || e.has_blind_prod_delete,
    'ok=true, blind_delete_detected=false',
    'Distinguishes 20261123 from superseded 20261122 draft. See Query 3 M08-M09.'
  FROM eval e
  UNION ALL
  SELECT
    'A07', 'SAFE_DELETE_RPC', 'Product preservation and exclusive deletion execute before deleting subscribed_websites',
    CASE WHEN e.ok_order THEN 'PASS' ELSE 'FAIL' END,
    'ok=' || e.ok_order,
    'ok=true',
    'Prevents ON DELETE SET NULL from clearing website_id before exclusive products are identified and removed. See Query 3 M10-M11.'
  FROM eval e
  UNION ALL
  SELECT
    'A08', 'SAFE_DELETE_RPC', 'Core 20261123 role, admin, locking, exclusivity, audit, and storage cleanup guards present',
    CASE WHEN e.ok_guards THEN 'PASS' ELSE 'FAIL' END,
    'ok=' || e.ok_guards,
    'ok=true',
    'Verifies markers M01-M05 and M12-M16 in Query 3.'
  FROM eval e
  UNION ALL
  SELECT
    'A09', 'SAFE_DELETE_RPC', 'Normalized body SHA-256 matches reconciled 20261218 function AND all behavioral checks pass',
    CASE
      WHEN NOT e.perm_exists THEN 'FAIL'
      WHEN NOT e.all_behaviors_ok THEN 'FAIL'
      WHEN e.perm_sha256 = '2ca3ddf18137e2948aafdd52d999f003c45c8ad31af6422894db6bc4858b0220' THEN 'PASS'
      ELSE 'MANUAL_REVIEW_REQUIRED'
    END,
    CASE
      WHEN NOT e.perm_exists THEN 'function_missing'
      ELSE 'label=' || e.perm_digest_label || ', all_behaviors_ok=' || e.all_behaviors_ok || ', sha256=' || e.perm_sha256
    END,
    'label=EXACT_RECONCILED_20261218, all_behaviors_ok=true, sha256=2ca3ddf18137e2948aafdd52d999f003c45c8ad31af6422894db6bc4858b0220',
    'Never approves on hash alone: all core (A05-A08) and reconciled (A11-A15) behavioral checks must pass first. A digest-only mismatch with all_behaviors_ok=true yields MANUAL_REVIEW_REQUIRED.'
  FROM eval2 e
  UNION ALL
  SELECT
    'A10', 'SAFE_DELETE_RPC', '20261123 companion tables, RLS, and helper RPC privileges are properly configured',
    CASE
      WHEN e.cleanup_client_exposed OR e.res_client_exposed OR e.exposed_helpers > 0 THEN 'FAIL'
      WHEN NOT e.has_cleanup_tbl OR NOT e.has_res_tbl OR NOT e.has_audit_tbl OR NOT e.cleanup_rls OR NOT e.res_rls OR e.missing_helpers > 0 THEN 'FAIL'
      ELSE 'PASS'
    END,
    'cleanup_tbl=' || e.has_cleanup_tbl || '(rls=' || e.cleanup_rls || ',exposed=' || e.cleanup_client_exposed || '), res_tbl=' || e.has_res_tbl || '(rls=' || e.res_rls || ',exposed=' || e.res_client_exposed || '), audit_tbl=' || e.has_audit_tbl || ', missing_helpers=' || e.missing_helpers || ', exposed_helpers=' || e.exposed_helpers,
    'all tables exist with RLS, exposed=false, missing_helpers=0, exposed_helpers=0',
    'See Query 3 T01-T03 and H01-H09 for per-object status.'
  FROM eval e
  UNION ALL
  SELECT
    'A11', 'SAFE_DELETE_RPC', 'Deterministic candidate storage path ordering (DISTINCT + ORDER BY lower(p_cand), p_cand)',
    CASE
      WHEN NOT e.perm_exists THEN 'FAIL'
      WHEN e.ok_cand_sort THEN 'PASS'
      WHEN e.has_any_cand_lower_sort THEN 'MANUAL_REVIEW_REQUIRED'
      ELSE 'FAIL'
    END,
    'ok=' || e.ok_cand_sort || ', has_lower_sort_variant=' || e.has_any_cand_lower_sort,
    'ok=true',
    'Verifies v_all_candidate_paths uses SELECT DISTINCT p_cand subquery ordered by pg_catalog.lower(p_cand), p_cand. See Query 3 M17.'
  FROM eval e
  UNION ALL
  SELECT
    'A12', 'SAFE_DELETE_RPC', 'Ordered storage_path: transaction advisory locks precede global surviving-reference checks',
    CASE
      WHEN NOT e.perm_exists THEN 'FAIL'
      WHEN e.ok_storage_locks THEN 'PASS'
      WHEN e.has_ordered_lock_variant THEN 'MANUAL_REVIEW_REQUIRED'
      ELSE 'FAIL'
    END,
    'ok=' || e.ok_storage_locks
      || ', site_lock_pos=' || e.pos_site_lock
      || ', storage_lock_pos=' || e.pos_storage_lock
      || ', find_refs_pos=' || e.pos_find_refs
      || ', ordered_variant=' || e.has_ordered_lock_variant,
    'ok=true (0 < site_lock_pos < storage_lock_pos < find_refs_pos)',
    'Verifies DISTINCT lowercase storage_path: advisory xact locks execute in ascending ORDER BY pl after website_cleanup: and before find_surviving_website_asset_references(). See Query 3 M18.'
  FROM eval e
  UNION ALL
  SELECT
    'A13', 'SAFE_DELETE_RPC', 'Owner-scoped /general/ eligibility only after surviving-reference exclusion',
    CASE
      WHEN NOT e.perm_exists THEN 'FAIL'
      WHEN e.ok_general_elig THEN 'PASS'
      WHEN e.has_general_variant_after_ref THEN 'MANUAL_REVIEW_REQUIRED'
      ELSE 'FAIL'
    END,
    'ok=' || e.ok_general_elig
      || ', ref_branch_pos=' || e.pos_ref_branch
      || ', general_pos=' || e.pos_general
      || ', general_occurrences=' || e.general_occ_cnt
      || ', variant_after_ref=' || e.has_general_variant_after_ref,
    'ok=true (0 < ref_branch_pos < general_pos, general_occurrences=1)',
    'Verifies v_site.user_id IS NOT NULL AND v_rel_lower LIKE (lower(v_site.user_id::TEXT || ''/general/'') || ''%'') runs strictly inside the ELSIF after v_referenced_paths_lower preservation. See Query 3 M19.'
  FROM eval e
  UNION ALL
  SELECT
    'A14', 'SAFE_DELETE_RPC', '/general/ is NOT added to recursive scope prefixes (v_scope_prefixes)',
    CASE
      WHEN NOT e.perm_exists THEN 'FAIL'
      WHEN e.general_in_scope_prefixes THEN 'FAIL'
      WHEN e.ok_general_not_scoped THEN 'PASS'
      ELSE 'MANUAL_REVIEW_REQUIRED'
    END,
    'ok=' || e.ok_general_not_scoped
      || ', general_in_scope_prefixes=' || e.general_in_scope_prefixes
      || ', expected_assignments=' || e.has_expected_scope_prefixes
      || ', assign_count=' || e.scope_prefix_assign_cnt,
    'ok=true, general_in_scope_prefixes=false, expected_assignments=true, assign_count=2',
    'Ensures recursive Storage sweeps remain restricted to <owner>/<website_id> and exclusive <owner>/<store_id>; /general/ assets are only deleted as explicit unreferenced object paths. See Query 3 M20.'
  FROM eval e
  UNION ALL
  SELECT
    'A15', 'SAFE_DELETE_RPC', 'Preserved staging CSV cleanup-job gate and 3-state referenced_aborted reservation upsert',
    CASE
      WHEN NOT e.perm_exists OR NOT e.has_ref_aborted_upsert THEN 'FAIL'
      WHEN e.ok_csv_reservation_logic THEN 'PASS'
      ELSE 'MANUAL_REVIEW_REQUIRED'
    END,
    'ok=' || e.ok_csv_reservation_logic
      || ', csv_job_gate=' || e.has_csv_job_gate
      || ', has_or_manual_gate=' || e.has_or_manual_gate
      || ', csv_res_gate=' || e.has_csv_res_gate
      || ', ref_aborted_upsert=' || e.has_ref_aborted_upsert
      || ', ref_aborted_3state=' || e.has_3state_ref_aborted
      || ', has_6state_status=' || e.has_6state_res_status,
    'ok=true, csv_job_gate=true, has_or_manual_gate=false, csv_res_gate=true, ref_aborted_upsert=true, ref_aborted_3state=true, has_6state_status=false',
    'Confirms exact staging CSV cleanup-job/reservation behavior was preserved (not replaced by 20261123 OR v_manual_review_required or 20261130 6-state CASE logic). See Query 3 M21.'
  FROM eval e

  -- Section B: Legacy admin_delete_subscribed_website
  UNION ALL
  SELECT
    'B01', 'LEGACY_RPC', 'Legacy admin_delete_subscribed_website is NOT executable by PUBLIC, anon, or authenticated',
    CASE WHEN e.legacy_client_exec_cnt = 0 THEN 'PASS' ELSE 'FAIL' END,
    'installed_overloads=' || e.legacy_cnt || ', public=' || e.legacy_pub_cnt || ', anon=' || e.legacy_anon_cnt || ', authenticated=' || e.legacy_auth_cnt,
    'public=0, anon=0, authenticated=0',
    'Checks all overloads of public.admin_delete_subscribed_website.'
  FROM eval e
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
  FROM eval e
  UNION ALL
  SELECT
    'B03', 'LEGACY_RPC', 'Legacy stub hardening matches 20261123 (SECURITY INVOKER, pinned search_path, exact digest)',
    CASE
      WHEN e.legacy_cnt = 0 THEN 'PASS'
      WHEN e.legacy_active_or_not_stub_cnt > 0 OR e.legacy_bad_sp_cnt > 0 THEN 'FAIL'
      WHEN e.legacy_extra_overload_cnt > 0 OR e.legacy_secdef_cnt > 0 THEN 'MANUAL_REVIEW_REQUIRED'
      WHEN e.legacy_sha256 = 'b1a63ee6461d15fcb4ee277afd3129ae3cf83eb48b10495d5c2f9ea06f9cbe99' THEN 'PASS'
      ELSE 'MANUAL_REVIEW_REQUIRED'
    END,
    CASE
      WHEN e.legacy_cnt = 0 THEN 'absent_or_dropped'
      ELSE 'overloads=' || e.legacy_cnt || ', secdef=' || e.legacy_secdef_cnt || ', bad_sp=' || e.legacy_bad_sp_cnt || ', sha256=' || pg_catalog.left(e.legacy_sha256, 16) || '...'
    END,
    'absent_or_dropped OR (overloads=1, secdef=0, bad_sp=0, sha256=b1a63ee6461d15fc...)',
    'Legacy 20261026 function was SECURITY DEFINER; 20261123 stub is SECURITY INVOKER with pinned search_path.'
  FROM eval e

  -- Section C: Other installed functions/procedures deleting subscribed_websites
  UNION ALL
  SELECT
    'C01', 'BYPASS_SCAN', 'No other installed function/procedure directly deletes/truncates subscribed_websites without safe workflow',
    CASE WHEN e.other_bypass_cnt = 0 THEN 'PASS' ELSE 'FAIL' END,
    'count=' || e.other_bypass_cnt || ' [' || pg_catalog.left(e.other_bypass_list, 180) || ']',
    'count=0',
    'Scans non-system SQL/PLpgSQL routines in pg_proc (excludes compiled C/internal and external app code). See Query 4.'
  FROM eval e
  UNION ALL
  SELECT
    'C02', 'BYPASS_SCAN', 'No other installed function/procedure uses dynamic EXECUTE with subscribed_websites and DELETE/TRUNCATE',
    CASE WHEN e.other_dyn_cnt = 0 THEN 'PASS' ELSE 'MANUAL_REVIEW_REQUIRED' END,
    'count=' || e.other_dyn_cnt || ' [' || pg_catalog.left(e.other_dyn_list, 180) || ']',
    'count=0',
    'Dynamic SQL cannot be proven safe statically; manually review any flagged routine.'
  FROM eval e
  UNION ALL
  SELECT
    'C03', 'BYPASS_SCAN', 'No other installed function/procedure contains both direct DELETE/TRUNCATE and a call to safe workflow',
    CASE WHEN e.other_dual_cnt = 0 THEN 'PASS' ELSE 'MANUAL_REVIEW_REQUIRED' END,
    'count=' || e.other_dual_cnt || ' [' || pg_catalog.left(e.other_dual_list, 180) || ']',
    'count=0',
    'Dual-path routines require manual inspection to confirm no fallback bypass exists.'
  FROM eval e

  -- Section D: Foreign key and trigger configuration
  UNION ALL
  SELECT
    'D01', 'FK_AND_TRIGGERS', 'public.products.website_id FK is valid and its delete action is safely mitigated',
    CASE
      WHEN e.fk_valid_cnt = 0 THEN 'FAIL'
      WHEN e.fk_cnt > 1 THEN 'MANUAL_REVIEW_REQUIRED'
      WHEN e.fk_deltype IN ('c', 'r', 'a') THEN 'PASS'
      WHEN e.fk_deltype = 'n'
           AND e.ok_preserve_shared AND e.ok_delete_exclusive AND e.ok_order
           AND e.legacy_client_exec_cnt = 0 AND e.legacy_active_or_not_stub_cnt = 0
           AND e.other_bypass_cnt = 0
        THEN 'PASS'
      WHEN e.fk_deltype = 'n' THEN 'MANUAL_REVIEW_REQUIRED'
      ELSE 'MANUAL_REVIEW_REQUIRED'
    END,
    'fk_count=' || e.fk_cnt || ', valid=' || e.fk_valid_cnt || ', delete_action='
      || CASE e.fk_deltype WHEN 'n' THEN 'SET NULL' WHEN 'c' THEN 'CASCADE' WHEN 'r' THEN 'RESTRICT' WHEN 'a' THEN 'NO ACTION' WHEN 'd' THEN 'SET DEFAULT' ELSE e.fk_deltype END
      || ', mitigated=' || (e.ok_preserve_shared AND e.ok_delete_exclusive AND e.ok_order AND e.legacy_client_exec_cnt = 0 AND e.legacy_active_or_not_stub_cnt = 0 AND e.other_bypass_cnt = 0)::text
      || ' [' || e.fk_summary || ']',
    'valid=1 and (CASCADE/RESTRICT/NO ACTION OR mitigated SET NULL)',
    'ON DELETE SET NULL is expected per 20261029 for shared/legacy products, and passes only when safe deletion preservation/exclusivity logic is installed and bypass paths are disabled. See Query 5.'
  FROM eval e
  UNION ALL
  SELECT
    'D02', 'FK_AND_TRIGGERS', 'trg_validate_product_website_scope is enabled and permits NEW.website_id IS NULL',
    CASE
      WHEN e.trig_exists AND e.trig_enabled AND e.trig_allows_null THEN 'PASS'
      ELSE 'MANUAL_REVIEW_REQUIRED'
    END,
    'exists=' || e.trig_exists || ', enabled=' || e.trig_enabled || ', allows_null=' || e.trig_allows_null,
    'exists=true, enabled=true, allows_null=true',
    'Ensures ON DELETE SET NULL or shared-product promotion (website_id = NULL) does not trigger unexpected errors.'
  FROM eval e
  UNION ALL
  SELECT
    'D03', 'FK_AND_TRIGGERS', 'No public.products rows reference a missing subscribed_websites.id',
    CASE WHEN e.dangling_site_fk_rows = 0 THEN 'PASS' ELSE 'FAIL' END,
    'dangling_rows=' || e.dangling_site_fk_rows,
    'dangling_rows=0',
    'Referential integrity sanity check on non-NULL products.website_id.'
  FROM eval e

  -- Section E: NULL website_id products and catalog references
  UNION ALL
  SELECT
    'E01', 'NULL_WEBSITE_PRODUCTS', 'No NULL-website product is referenced by a different store website config',
    CASE WHEN e.null_cross_store = 0 THEN 'PASS' ELSE 'FAIL' END,
    'cross_store_referenced_products=' || e.null_cross_store,
    'cross_store_referenced_products=0',
    'Cross-store references in surviving website configs indicate a confirmed isolation anomaly. See Query 8.'
  FROM eval e
  UNION ALL
  SELECT
    'E02', 'NULL_WEBSITE_PRODUCTS', 'Inventory of public.products rows with website_id IS NULL across stores',
    CASE WHEN e.null_total = 0 THEN 'PASS' ELSE 'MANUAL_REVIEW_REQUIRED' END,
    'null_products=' || e.null_total || ' (of ' || e.total_products || ' total), stores_affected=' || e.null_stores,
    'null_products=0 (or each row verified via Queries 6 and 8)',
    'Not automatically classified as orphans: may be legitimate store-level/shared products, unassigned products, or historical orphans.'
  FROM eval e
  UNION ALL
  SELECT
    'E03', 'NULL_WEBSITE_PRODUCTS', 'NULL-website products referenced by surviving same-store/owner website configs',
    CASE WHEN (e.null_ref_live + e.null_ref_dm) = 0 THEN 'PASS' ELSE 'MANUAL_REVIEW_REQUIRED' END,
    'live_catalog_ref=' || e.null_ref_live || ', draft_or_meta_only_ref=' || e.null_ref_dm,
    '0 (or confirmed intentional shared/draft products)',
    'Live-catalog refs are consistent with shared/preserved products; draft/meta-only refs may be unpublished drafts or residual metadata.'
  FROM eval e
  UNION ALL
  SELECT
    'E04', 'NULL_WEBSITE_PRODUCTS', 'NULL-website products with no identifiable surviving website reference',
    CASE WHEN e.null_unref = 0 THEN 'PASS' ELSE 'MANUAL_REVIEW_REQUIRED' END,
    'unreferenced=' || e.null_unref || ', active_visible_in_store_with_site=' || e.null_unref_act_vis_with_site || ', non_generic_category_text=' || e.null_unref_non_generic_cat,
    '0 (or reviewed and distinguished from historical orphans)',
    'May be legitimate unpublished/POS/store-level products OR historical orphans. Do not delete blindly; review safe IDs in Query 8.'
  FROM eval e

  -- Section F: status and is_visible distribution sanity
  UNION ALL
  SELECT
    'F01', 'STATUS_VISIBILITY', 'public.products.is_visible exists and status values match active/draft/archived',
    CASE WHEN e.has_is_visible_col AND e.unexpected_status_rows = 0 AND e.null_is_visible_rows = 0 THEN 'PASS' ELSE 'MANUAL_REVIEW_REQUIRED' END,
    'has_is_visible_col=' || e.has_is_visible_col || ', unexpected_status_rows=' || e.unexpected_status_rows || ', null_is_visible_rows=' || e.null_is_visible_rows,
    'has_is_visible_col=true, unexpected_status_rows=0, null_is_visible_rows=0',
    'See Query 7 for full status and is_visible distribution.'
  FROM eval e
  UNION ALL
  SELECT
    'F02', 'STATUS_VISIBILITY', 'Active and visible NULL-website products inside stores with surviving websites',
    CASE WHEN e.null_act_vis_with_site = 0 THEN 'PASS' ELSE 'MANUAL_REVIEW_REQUIRED' END,
    'active_visible_null_products_with_surviving_site=' || e.null_act_vis_with_site,
    '0 (or confirmed intentional store-level catalog items)',
    'In current frontend code, editing/re-syncing an active visible product with NULL website_id can fall back to a surviving store website unless a website is chosen explicitly.'
  FROM eval e
),
counts AS (
  SELECT
    COUNT(*)::bigint AS total_n,
    COUNT(*) FILTER (WHERE status = 'PASS')::bigint AS pass_n,
    COUNT(*) FILTER (WHERE status = 'FAIL')::bigint AS fail_n,
    COUNT(*) FILTER (WHERE status = 'MANUAL_REVIEW_REQUIRED')::bigint AS man_n,
    COALESCE(pg_catalog.string_agg(check_id, ', ' ORDER BY check_id) FILTER (WHERE status = 'FAIL'), 'none') AS fail_ids,
    COALESCE(pg_catalog.string_agg(check_id, ', ' ORDER BY check_id) FILTER (WHERE status = 'MANUAL_REVIEW_REQUIRED'), 'none') AS man_ids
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
    'total=' || total_n || ', PASS=' || pass_n || ', FAIL=' || fail_n || ', MANUAL_REVIEW_REQUIRED=' || man_n AS observed,
    'FAIL=0, MANUAL_REVIEW_REQUIRED=0'::text AS expected,
    'FAIL_IDS=[' || fail_ids || ']; MANUAL_REVIEW_IDS=[' || man_ids || ']' AS details
  FROM counts
  UNION ALL
  SELECT
    3 AS sg,
    'Z99'::text AS check_id,
    'OVERALL_VERDICT'::text AS section,
    'Final website deletion safety audit verdict'::text AS check_name,
    CASE
      WHEN c.fail_n > 0 THEN 'FAIL'
      WHEN NOT (
        e.perm_exists
        AND e.all_behaviors_ok
        AND e.has_anon AND e.has_auth AND e.has_svc
        AND NOT e.perm_proacl_null
        AND NOT e.perm_exec_pub
        AND NOT e.perm_exec_anon
        AND NOT e.perm_exec_auth
        AND e.perm_exec_svc
        AND e.perm_unexpected_acl_cnt = 0
        AND e.perm_non_exec_cnt = 0
        AND NOT e.perm_has_grant_option
      ) THEN 'FAIL'
      WHEN c.total_n <> 30 OR (c.pass_n + c.fail_n + c.man_n) <> c.total_n THEN 'FAIL'
      WHEN c.fail_n = 0 AND c.man_n > 0 THEN 'MANUAL_REVIEW_REQUIRED'
      WHEN c.fail_n = 0 AND c.man_n = 0 AND c.pass_n = 30 THEN 'PASS'
      ELSE 'FAIL'
    END AS status,
    'FAIL=' || c.fail_n || ', MANUAL_REVIEW_REQUIRED=' || c.man_n || ', PASS=' || c.pass_n || ', total=' || c.total_n
      || ', all_behaviors_ok=' || e.all_behaviors_ok
      || ', digest_label=' || e.perm_digest_label AS observed,
    'PASS (PASS=30, FAIL=0, MANUAL_REVIEW_REQUIRED=0, all_behaviors_ok=true, strict ACL ok)'::text AS expected,
    CASE
      WHEN c.fail_n > 0 THEN 'BLOCKED (FAIL): ' || c.fail_n || ' FAIL check(s) [' || c.fail_ids || ']'
        || CASE WHEN c.man_n > 0 THEN ' and ' || c.man_n || ' MANUAL_REVIEW_REQUIRED check(s) [' || c.man_ids || ']' ELSE '' END
        || '. Hash match alone never approves. Confirmed failures and any unresolved MANUAL_REVIEW_REQUIRED check block automatic approval.'
      WHEN NOT (
        e.perm_exists
        AND e.all_behaviors_ok
        AND e.has_anon AND e.has_auth AND e.has_svc
        AND NOT e.perm_proacl_null
        AND NOT e.perm_exec_pub
        AND NOT e.perm_exec_anon
        AND NOT e.perm_exec_auth
        AND e.perm_exec_svc
        AND e.perm_unexpected_acl_cnt = 0
        AND e.perm_non_exec_cnt = 0
        AND NOT e.perm_has_grant_option
      ) THEN 'BLOCKED (FAIL): Core behavioral or strict ACL invariant failed independently of digest match.'
      WHEN c.fail_n = 0 AND c.man_n > 0 THEN 'BLOCKED (MANUAL_REVIEW_REQUIRED): ' || c.man_n || ' check(s) [' || c.man_ids || '] require manual review (FAIL=0). Any unresolved MANUAL_REVIEW_REQUIRED check blocks automatic approval until individually reviewed and resolved.'
      WHEN c.fail_n = 0 AND c.man_n = 0 AND c.pass_n = 30 THEN 'APPROVED (PASS): All ' || c.total_n || ' checks passed (hash match alone never approves; all deletion-safety, reconciliation-behavior, ACL, legacy-RPC, bypass-scan, FK, and data-integrity checks passed with zero FAIL and zero MANUAL_REVIEW_REQUIRED findings).'
      ELSE 'BLOCKED (FAIL): Unexpected audit count state (expected 30 scored checks).'
    END AS details
  FROM counts c
  CROSS JOIN eval2 e
) AS report
ORDER BY sg, check_id;
