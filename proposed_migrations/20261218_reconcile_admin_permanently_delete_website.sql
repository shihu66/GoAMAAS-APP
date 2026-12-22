-- GoAMAAS Forward-Only Reconciliation Migration: public.admin_permanently_delete_website(uuid, uuid, text, text)
--
-- TARGET ENVIRONMENT:
--   Supabase STAGING project ONLY: umiheyukaddfaupsyooh
--   DO NOT execute against production (rqmgnewipgqgmvzpbrfn).
--   Note: On Supabase, current_database() is 'postgres' on every project and cannot
--   distinguish staging from production. Confirm the project ref 'umiheyukaddfaupsyooh'
--   in the Supabase Dashboard URL/header before executing any statement below.
--
-- BASELINE & REFERENCE FINGERPRINTS (normalized prosrc: CRLF/CR->LF, btrim whitespace, UTF-8 SHA-256):
--   - Starting baseline (exact staging CSV export, 38,894 chars, 910 lines):
--       d130afb33c3b5133d6b7b7b97f04b2dc75c30849604017eb77d616d8e3516654
--   - Outdated 20261123 reference (proposed_migrations/20261123_admin_permanent_website_deletion.sql, 39,159 chars):
--       1121ee7f74b865fa1ab66cf65daf12567c00ca72911b0f2789de2e9c3e309f16
--   - Outdated 20261130 reference (supplied 20261130_fix_general_storage_cleanup.sql, 37,398 chars):
--       6548c3d0986e5d6aaa19d3e5842da7e8b42d11f44e582d1f5840cfd84e89cb4d
--   - Target reconciled function (39,711 chars, 930 lines):
--       2ca3ddf18137e2948aafdd52d999f003c45c8ad31af6422894db6bc4858b0220
--
-- EXACT CHANGES APPLIED ON TOP OF THE STAGING CSV BASELINE (2 functional changes + 1 comment update):
--   1. Deterministic candidate path ordering & ordered transaction-scoped advisory locks:
--      - Sorts deduplicated v_all_candidate_paths by (pg_catalog.lower(p_cand), p_cand) via a
--        SELECT DISTINCT subquery.
--      - Acquires pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('storage_path:' || v_rel_lower, 0))
--        for each DISTINCT pg_catalog.lower(p) in ascending ORDER BY pl immediately BEFORE calling
--        public.find_surviving_website_asset_references(...), matching the lock key used by
--        public.guard_reserved_storage_paths() and public.admin_verify_storage_paths_for_deletion().
--   2. Owner-scoped general storage path eligibility:
--      - Adds OR (v_site.user_id IS NOT NULL AND v_rel_lower LIKE (pg_catalog.lower(v_site.user_id::TEXT || '/general/') || '%'))
--        inside the cleanup eligibility ELSIF branch, strictly AFTER the global surviving-reference
--        check (v_referenced_paths_lower) has already excluded every referenced path across all tables.
--      - Does NOT add '<owner_user_id>/general' to v_scope_prefixes (recursive folder sweeps never scan general/).
--   3. ELSE comment accuracy update:
--      - Updates the manual-review fallback comment right below the ELSIF so it no longer lists
--        'general/ folder' as unconditionally excluded from automated cleanup.
--
-- PRESERVED VERBATIM FROM THE STAGING CSV BASELINE (NOT overwritten by 20261123 or 20261130):
--   - Cleanup-job persistence gate: IF v_site.user_id IS NOT NULL THEN (20261123/20261130's
--     'OR v_manual_review_required' branch is intentionally NOT imported here).
--   - Reservation insert gate: IF pg_catalog.jsonb_array_length(v_cleanup_object_paths) > 0 THEN.
--   - Reservation upsert: ON CONFLICT (object_path_lower) DO UPDATE preserving 'referenced_aborted'
--     (3-state model compatible with staging's storage_deletion_reservations CHECK constraint;
--     20261130's 6-state 'failed'/'manual_review' CASE logic is intentionally NOT imported here).
--   - All existing caller/role guards, primary admin checks, concurrency locks, subdomain confirmation,
--     ambiguous NULL-store product protection, sibling product preservation, exclusive product deletion,
--     global reference checks, audit logging, and return JSONB schema.
--   - SECURITY INVOKER, VOLATILE, LANGUAGE plpgsql, SET search_path = pg_catalog, public, pg_temp,
--     and exact signature (uuid, uuid, text, text) RETURNS jsonb.
--   - Strict EXECUTE ACL: owner and service_role only (PUBLIC, anon, and authenticated revoked).
--
-- STRICT SCOPE:
--   - Modifies ONLY public.admin_permanently_delete_website(uuid, uuid, text, text) and sends
--     NOTIFY pgrst, 'reload schema'.
--   - Does NOT modify public.admin_delete_subscribed_website(uuid), helper functions, triggers,
--     tables, constraints, public.products.website_id FK, or any table data.
--   - Does NOT create or modify privileges on any other function.
--   - NOTE: The verbatim primary platform administrator check from the installed staging function
--     is preserved inside the function body; preflight/postflight outputs do not print function source.
--
-- EXECUTION INSTRUCTIONS (Supabase SQL Editor, running as default 'postgres' role):
--   0. (Recommended) Capture and archive a fresh backup of the installed function before changing it:
--        SELECT pg_catalog.pg_get_functiondef(
--          'public.admin_permanently_delete_website(uuid, uuid, text, text)'::pg_catalog.regprocedure
--        );
--   1. Run BLOCK 1 (Read-Only Preflight). Confirm PRE99 = READY_TO_APPLY (or READY_IDEMPOTENT_RERUN)
--      and save the output (especially PRE12 and PRE13 snapshots).
--   2. Run BLOCK 2 (Transactional Reconciliation: BEGIN ... COMMIT). Any failed guard, body digest
--      mismatch, unexpected ACL entry, or post-change invariant automatically rolls back everything.
--   3. Run the separate strictly read-only verification script:
--        proposed_migrations/20261218_reconcile_admin_permanently_delete_website_verify.sql
--      Confirm V99 = PASS, and manually compare V16 against saved PRE12 and V17 against saved PRE13.
--   4. Note on 20261217 audit: check A09 in proposed_migrations/20261217_website_deletion_safety_staging_audit.sql
--      compares against the 20261123 digest (1121ee7f74b865fa1ab66cf65daf12567c00ca72911b0f2789de2e9c3e309f16), so A09 will
--      remain MANUAL_REVIEW_REQUIRED until that audit's expected digest is updated to 2ca3ddf18137e2948aafdd52d999f003c45c8ad31af6422894db6bc4858b0220.
--
-- ROLLBACK / RECOVERY STRATEGY (DO NOT restore 20261123 or 20261130):
--   - If rollback is ever required, DO NOT apply proposed_migrations/20261123_admin_permanent_website_deletion.sql
--     (1121ee7f74b865fa1ab66cf65daf12567c00ca72911b0f2789de2e9c3e309f16) or 20261130_fix_general_storage_cleanup.sql (6548c3d0986e5d6aaa19d3e5842da7e8b42d11f44e582d1f5840cfd84e89cb4d),
--     because both differ from the pre-reconciliation staging baseline.
--   - Instead, restore strictly from the exact pre-reconciliation staging CSV / Step 0 pg_get_functiondef()
--     backup whose normalized prosrc SHA-256 equals:
--       d130afb33c3b5133d6b7b7b97f04b2dc75c30849604017eb77d616d8e3516654
--   - Wrap the restore in a single transaction on staging (umiheyukaddfaupsyooh) ONLY:
--       BEGIN;
--         -- 1) Execute the exact CREATE OR REPLACE FUNCTION public.admin_permanently_delete_website(...)
--         --    captured from the pre-reconciliation staging CSV / pg_get_functiondef() backup.
--         -- 2) Re-apply exact privileges and owner alignment (if needed):
--         REVOKE ALL ON FUNCTION public.admin_permanently_delete_website(UUID, UUID, TEXT, TEXT) FROM PUBLIC;
--         REVOKE ALL ON FUNCTION public.admin_permanently_delete_website(UUID, UUID, TEXT, TEXT) FROM anon, authenticated;
--         GRANT EXECUTE ON FUNCTION public.admin_permanently_delete_website(UUID, UUID, TEXT, TEXT) TO service_role;
--         -- 3) Verify normalized prosrc SHA-256 equals d130afb33c3b5133d6b7b7b97f04b2dc75c30849604017eb77d616d8e3516654
--         --    and confirm SECURITY INVOKER, search_path = pg_catalog, public, pg_temp, and owner+service_role ACL.
--         NOTIFY pgrst, 'reload schema';
--       COMMIT;
--   - If any website deletion ran while the reconciled function was active, inspect
--     public.website_deletion_storage_cleanups and public.storage_deletion_reservations for any
--     pending/reserved '<owner_user_id>/general/' paths before retrying post-commit Storage cleanup.


-- ==============================================================================
-- BLOCK 1: READ-ONLY PREFLIGHT (Statement 1 of 11)
-- Pure pg_catalog inspection. Zero mutations, zero RPC invocation, zero source dump.
-- ==============================================================================
WITH constants AS (
  SELECT
    'd130afb33c3b5133d6b7b7b97f04b2dc75c30849604017eb77d616d8e3516654'::text AS sha_csv_baseline,
    '2ca3ddf18137e2948aafdd52d999f003c45c8ad31af6422894db6bc4858b0220'::text AS sha_reconciled,
    '1121ee7f74b865fa1ab66cf65daf12567c00ca72911b0f2789de2e9c3e309f16'::text AS sha_nov23,
    '6548c3d0986e5d6aaa19d3e5842da7e8b42d11f44e582d1f5840cfd84e89cb4d'::text AS sha_nov30
),
role_flags AS (
  SELECT
    EXISTS (SELECT 1 FROM pg_catalog.pg_roles r WHERE r.rolname = 'anon') AS has_anon,
    EXISTS (SELECT 1 FROM pg_catalog.pg_roles r WHERE r.rolname = 'authenticated') AS has_auth,
    EXISTS (SELECT 1 FROM pg_catalog.pg_roles r WHERE r.rolname = 'service_role') AS has_svc
),
pr_meta AS (
  SELECT
    pg_catalog.to_regclass('public.payment_requests') AS pr_oid,
    (
      SELECT c.relowner
      FROM pg_catalog.pg_class c
      WHERE c.oid = pg_catalog.to_regclass('public.payment_requests')
    ) AS pr_owner_oid,
    COALESCE(
      (
        SELECT pg_catalog.pg_get_userbyid(c.relowner)::text
        FROM pg_catalog.pg_class c
        WHERE c.oid = pg_catalog.to_regclass('public.payment_requests')
      ),
      'missing'
    ) AS pr_owner
),
fn_all AS (
  SELECT
    p.oid,
    n.nspname::text AS schema_name,
    COALESCE(
      (
        SELECT pg_catalog.string_agg(pg_catalog.format_type(u.arg_type, NULL), ', ' ORDER BY u.ord)
        FROM pg_catalog.unnest(p.proargtypes) WITH ORDINALITY AS u(arg_type, ord)
      ),
      ''
    ) AS arg_types,
    p.pronargs,
    p.pronargdefaults,
    pg_catalog.pg_get_expr(p.proargdefaults, 0::oid) AS arg_defaults_expr,
    p.proargnames,
    p.proargmodes,
    pg_catalog.format_type(p.prorettype, NULL)::text AS return_type,
    p.proretset,
    p.provolatile,
    l.lanname::text AS language_name,
    p.prosecdef,
    p.proowner,
    pg_catalog.pg_get_userbyid(p.proowner)::text AS owner_role,
    p.proconfig,
    p.proacl,
    pg_catalog.btrim(
      pg_catalog.replace(pg_catalog.replace(COALESCE(p.prosrc, ''), E'\r\n', E'\n'), E'\r', E'\n'),
      E' \t\r\n'
    ) AS norm_body
  FROM pg_catalog.pg_proc p
  JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
  JOIN pg_catalog.pg_language l ON l.oid = p.prolang
  WHERE n.nspname NOT IN ('pg_catalog', 'information_schema')
    AND p.proname = 'admin_permanently_delete_website'
),
fn_target AS (
  SELECT
    fa.*,
    pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(fa.norm_body, 'UTF8')), 'hex') AS body_sha256,
    pg_catalog.length(fa.norm_body) AS body_chars,
    EXISTS (
      SELECT 1
      FROM pg_catalog.unnest(COALESCE(fa.proconfig, ARRAY[]::text[])) AS cfg
      WHERE cfg ~ E'^search_path=\\s*"?pg_catalog"?\\s*,\\s*"?public"?\\s*,\\s*"?pg_temp"?\\s*$'
    ) AS sp_ok,
    (
      fa.proacl IS NULL
      OR EXISTS (
        SELECT 1
        FROM pg_catalog.aclexplode(fa.proacl) AS a
        WHERE a.grantee = 0::oid
          AND a.privilege_type = 'EXECUTE'
      )
    ) AS exec_public,
    CASE WHEN rf.has_anon THEN pg_catalog.has_function_privilege('anon'::name, fa.oid, 'EXECUTE') ELSE false END AS exec_anon,
    CASE WHEN rf.has_auth THEN pg_catalog.has_function_privilege('authenticated'::name, fa.oid, 'EXECUTE') ELSE false END AS exec_auth,
    CASE WHEN rf.has_svc THEN pg_catalog.has_function_privilege('service_role'::name, fa.oid, 'EXECUTE') ELSE false END AS exec_svc,
    CASE
      WHEN fa.proacl IS NULL THEN 0
      ELSE (
        SELECT COUNT(*)::integer
        FROM pg_catalog.aclexplode(fa.proacl) AS a
        LEFT JOIN pg_catalog.pg_roles r ON r.oid = a.grantee
        WHERE a.grantee NOT IN (0::oid, fa.proowner)
          AND (pm.pr_owner_oid IS NULL OR a.grantee <> pm.pr_owner_oid)
          AND COALESCE(r.rolname::text, '') NOT IN ('anon', 'authenticated', 'service_role')
      )
    END AS unexpected_pre_cnt,
    CASE
      WHEN fa.proacl IS NULL THEN 'none'
      ELSE COALESCE(
        (
          SELECT pg_catalog.string_agg(
            pg_catalog.format(
              '%s:%s:%s%s',
              COALESCE(r.rolname::text, 'oid:' || a.grantee::bigint::text),
              a.privilege_type,
              pg_catalog.pg_get_userbyid(a.grantor)::text,
              CASE WHEN a.is_grantable THEN ' [GRANTABLE]' ELSE '' END
            ),
            ', ' ORDER BY
              COALESCE(r.rolname::text, 'oid:' || a.grantee::bigint::text) COLLATE "C",
              a.privilege_type COLLATE "C"
          )
          FROM pg_catalog.aclexplode(fa.proacl) AS a
          LEFT JOIN pg_catalog.pg_roles r ON r.oid = a.grantee
          WHERE a.grantee NOT IN (0::oid, fa.proowner)
            AND (pm.pr_owner_oid IS NULL OR a.grantee <> pm.pr_owner_oid)
            AND COALESCE(r.rolname::text, '') NOT IN ('anon', 'authenticated', 'service_role')
        ),
        'none'
      )
    END AS unexpected_pre_grantees,
    CASE
      WHEN fa.proacl IS NULL THEN 0
      ELSE (
        SELECT COUNT(*)::integer
        FROM pg_catalog.aclexplode(fa.proacl) AS a
        WHERE a.privilege_type <> 'EXECUTE'
      )
    END AS non_exec_priv_cnt,
    CASE
      WHEN fa.proacl IS NULL THEN false
      ELSE EXISTS (SELECT 1 FROM pg_catalog.aclexplode(fa.proacl) AS a WHERE a.is_grantable)
    END AS has_grant_option,
    CASE
      WHEN fa.proacl IS NULL THEN false
      ELSE EXISTS (
        SELECT 1
        FROM pg_catalog.aclexplode(fa.proacl) AS a
        WHERE a.grantor <> fa.proowner
          AND pg_catalog.pg_get_userbyid(a.grantor)::text <> 'postgres'
      )
    END AS has_unexpected_grantor,
    COALESCE(
      (
        SELECT pg_catalog.string_agg(
          pg_catalog.format(
            '%s:%s:%s%s',
            CASE WHEN a.grantee = 0::oid THEN 'PUBLIC' ELSE COALESCE(r.rolname::text, 'oid:' || a.grantee::bigint::text) END,
            a.privilege_type,
            pg_catalog.pg_get_userbyid(a.grantor)::text,
            CASE WHEN a.is_grantable THEN ' [GRANTABLE]' ELSE '' END
          ),
          ', ' ORDER BY
            CASE WHEN a.grantee = 0::oid THEN 'PUBLIC' ELSE COALESCE(r.rolname::text, 'oid:' || a.grantee::bigint::text) END COLLATE "C",
            a.privilege_type COLLATE "C"
        )
        FROM pg_catalog.aclexplode(COALESCE(fa.proacl, pg_catalog.acldefault('f'::"char", fa.proowner))) AS a
        LEFT JOIN pg_catalog.pg_roles r ON r.oid = a.grantee
      ),
      'empty'
    ) AS acl_summary
  FROM fn_all fa
  CROSS JOIN role_flags rf
  CROSS JOIN pr_meta pm
  WHERE fa.schema_name = 'public'
    AND fa.arg_types = 'uuid, uuid, text, text'
),
req_helpers AS (
  SELECT sig, pg_catalog.to_regprocedure(sig) IS NOT NULL AS present
  FROM (
    VALUES
      ('public.is_verified_platform_admin(uuid)'),
      ('public.extract_website_asset_path(text)'),
      ('public.is_supabase_storage_url_or_path(text)'),
      ('public.jsonb_collect_website_asset_paths(jsonb)'),
      ('public.jsonb_collect_uncertain_storage_refs(jsonb)'),
      ('public.find_surviving_website_asset_references(text[], uuid, uuid[], uuid)'),
      ('public.guard_reserved_storage_paths()')
  ) AS h(sig)
),
req_tables AS (
  SELECT rel, pg_catalog.to_regclass(rel) IS NOT NULL AS present
  FROM (
    VALUES
      ('public.subscribed_websites'),
      ('public.stores'),
      ('public.products'),
      ('public.inventory_movements'),
      ('public.customers'),
      ('public.orders'),
      ('public.store_members'),
      ('public.profiles'),
      ('public.service_trials'),
      ('public.payment_requests'),
      ('public.website_lifecycle_audit_logs'),
      ('public.website_deletion_storage_cleanups'),
      ('public.storage_deletion_reservations')
  ) AS t(rel)
),
schema_info AS (
  SELECT
    COALESCE(
      (
        SELECT pg_catalog.string_agg(
          pg_catalog.format('%s: %s', c.conname, pg_catalog.pg_get_constraintdef(c.oid)),
          ' ; ' ORDER BY c.conname COLLATE "C"
        )
        FROM pg_catalog.pg_constraint c
        WHERE c.conrelid = pg_catalog.to_regclass('public.storage_deletion_reservations')
          AND c.contype = 'c'
          AND pg_catalog.pg_get_constraintdef(c.oid) ILIKE '%status%'
      ),
      'none_found'
    ) AS sdr_status_checks,
    COALESCE(
      (
        SELECT CASE WHEN a.attnotnull THEN 'NOT NULL' ELSE 'NULLABLE' END
        FROM pg_catalog.pg_attribute a
        WHERE a.attrelid = pg_catalog.to_regclass('public.website_deletion_storage_cleanups')
          AND a.attname = 'owner_user_id'
          AND NOT a.attisdropped
      ),
      'missing'
    ) AS wdsc_owner_nullability
),
legacy_snap AS (
  SELECT
    CASE
      WHEN p.oid IS NULL THEN 'missing'
      ELSE pg_catalog.format(
        'secdef=%s, sp_ok=%s, owner=%s, sha256=%s, proacl=%s',
        p.prosecdef,
        EXISTS (
          SELECT 1
          FROM pg_catalog.unnest(COALESCE(p.proconfig, ARRAY[]::text[])) AS cfg
          WHERE cfg ~ E'^search_path=\\s*"?pg_catalog"?\\s*,\\s*"?public"?\\s*,\\s*"?pg_temp"?\\s*$'
        ),
        pg_catalog.pg_get_userbyid(p.proowner)::text,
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
        ),
        COALESCE(p.proacl::text, 'NULL')
      )
    END AS snapshot
  FROM (SELECT 1) AS one
  LEFT JOIN pg_catalog.pg_proc p
    ON p.oid = pg_catalog.to_regprocedure('public.admin_delete_subscribed_website(uuid)')
),
fk_snap AS (
  SELECT
    COALESCE(
      (
        SELECT pg_catalog.string_agg(
          pg_catalog.format('%s (del=%s): %s', c.conname, c.confdeltype, pg_catalog.pg_get_constraintdef(c.oid)),
          ' ; ' ORDER BY c.conname COLLATE "C"
        )
        FROM pg_catalog.pg_constraint c
        JOIN pg_catalog.pg_attribute a
          ON a.attrelid = c.conrelid
         AND a.attnum = ANY(c.conkey)
        WHERE c.conrelid = pg_catalog.to_regclass('public.products')
          AND c.contype = 'f'
          AND a.attname = 'website_id'
      ),
      'none_found'
    ) AS snapshot
),
metrics AS (
  SELECT
    rf.has_anon,
    rf.has_auth,
    rf.has_svc,
    pm.pr_oid IS NOT NULL AS has_pr,
    pm.pr_owner,
    pm.pr_owner_oid,
    (SELECT COUNT(*)::integer FROM fn_all WHERE schema_name = 'public') AS pub_overloads,
    (SELECT COUNT(*)::integer FROM fn_all WHERE schema_name <> 'public') AS other_schema_overloads,
    EXISTS (SELECT 1 FROM fn_target) AS target_exists,
    (SELECT ft.arg_types FROM fn_target ft LIMIT 1) AS arg_types,
    (SELECT ft.pronargs FROM fn_target ft LIMIT 1) AS pronargs,
    (SELECT ft.pronargdefaults FROM fn_target ft LIMIT 1) AS pronargdefaults,
    (SELECT ft.arg_defaults_expr FROM fn_target ft LIMIT 1) AS arg_defaults_expr,
    (SELECT ft.proargnames FROM fn_target ft LIMIT 1) AS proargnames,
    (SELECT ft.proargmodes FROM fn_target ft LIMIT 1) AS proargmodes,
    (SELECT ft.return_type FROM fn_target ft LIMIT 1) AS return_type,
    (SELECT ft.proretset FROM fn_target ft LIMIT 1) AS proretset,
    (SELECT ft.provolatile FROM fn_target ft LIMIT 1) AS provolatile,
    (SELECT ft.language_name FROM fn_target ft LIMIT 1) AS language_name,
    (SELECT ft.prosecdef FROM fn_target ft LIMIT 1) AS prosecdef,
    (SELECT ft.sp_ok FROM fn_target ft LIMIT 1) AS sp_ok,
    (SELECT ft.owner_role FROM fn_target ft LIMIT 1) AS owner_role,
    (SELECT ft.body_sha256 FROM fn_target ft LIMIT 1) AS body_sha256,
    (SELECT ft.body_chars FROM fn_target ft LIMIT 1) AS body_chars,
    (SELECT ft.proacl IS NULL FROM fn_target ft LIMIT 1) AS proacl_is_null,
    (SELECT ft.exec_public FROM fn_target ft LIMIT 1) AS exec_public,
    (SELECT ft.exec_anon FROM fn_target ft LIMIT 1) AS exec_anon,
    (SELECT ft.exec_auth FROM fn_target ft LIMIT 1) AS exec_auth,
    (SELECT ft.exec_svc FROM fn_target ft LIMIT 1) AS exec_svc,
    COALESCE((SELECT ft.unexpected_pre_cnt FROM fn_target ft LIMIT 1), 0) AS unexpected_pre_cnt,
    COALESCE((SELECT ft.unexpected_pre_grantees FROM fn_target ft LIMIT 1), 'missing') AS unexpected_pre_grantees,
    COALESCE((SELECT ft.non_exec_priv_cnt FROM fn_target ft LIMIT 1), 0) AS non_exec_priv_cnt,
    COALESCE((SELECT ft.has_grant_option FROM fn_target ft LIMIT 1), false) AS has_grant_option,
    COALESCE((SELECT ft.has_unexpected_grantor FROM fn_target ft LIMIT 1), false) AS has_unexpected_grantor,
    COALESCE((SELECT ft.acl_summary FROM fn_target ft LIMIT 1), 'missing') AS acl_summary,
    (SELECT COUNT(*)::integer FROM req_helpers WHERE NOT present) AS missing_helpers_cnt,
    COALESCE((SELECT pg_catalog.string_agg(sig, ', ' ORDER BY sig COLLATE "C") FROM req_helpers WHERE NOT present), 'none') AS missing_helpers,
    (SELECT COUNT(*)::integer FROM req_tables WHERE NOT present) AS missing_tables_cnt,
    COALESCE((SELECT pg_catalog.string_agg(rel, ', ' ORDER BY rel COLLATE "C") FROM req_tables WHERE NOT present), 'none') AS missing_tables,
    CASE
      WHEN NOT EXISTS (SELECT 1 FROM fn_target) THEN 'MISSING'
      WHEN (SELECT ft.body_sha256 FROM fn_target ft LIMIT 1) = c.sha_csv_baseline THEN 'EXACT_STAGING_CSV_BASELINE'
      WHEN (SELECT ft.body_sha256 FROM fn_target ft LIMIT 1) = c.sha_reconciled THEN 'ALREADY_RECONCILED'
      WHEN (SELECT ft.body_sha256 FROM fn_target ft LIMIT 1) = c.sha_nov23 THEN 'EXACT_20261123'
      WHEN (SELECT ft.body_sha256 FROM fn_target ft LIMIT 1) = c.sha_nov30 THEN 'EXACT_20261130'
      ELSE 'OTHER_UNEXPECTED'
    END AS body_label,
    c.sha_csv_baseline,
    c.sha_reconciled
  FROM role_flags rf
  CROSS JOIN pr_meta pm
  CROSS JOIN constants c
),
scored AS (
  SELECT
    'PRE01'::text AS check_id,
    'ENVIRONMENT'::text AS category,
    'INFO'::text AS status,
    pg_catalog.format(
      'db=%s, current_user=%s, session_user=%s, pg=%s',
      pg_catalog.current_database(),
      current_user,
      session_user,
      pg_catalog.current_setting('server_version')
    ) AS observed,
    'Staging project ref umiheyukaddfaupsyooh (manual confirmation required)'::text AS expected,
    'current_database() is postgres on all Supabase projects; verify umiheyukaddfaupsyooh in the Dashboard URL/header before running Block 2.'::text AS notes
  FROM metrics m
  UNION ALL
  SELECT
    'PRE02',
    'ROLES',
    CASE WHEN m.has_anon AND m.has_auth AND m.has_svc THEN 'PASS' ELSE 'FAIL' END,
    pg_catalog.format('anon=%s, authenticated=%s, service_role=%s', m.has_anon, m.has_auth, m.has_svc),
    'All 3 Supabase roles present',
    'Required for REVOKE/GRANT statements and privilege checks.'
  FROM metrics m
  UNION ALL
  SELECT
    'PRE03',
    'OWNERSHIP',
    CASE WHEN m.has_pr AND m.pr_owner NOT IN ('missing', 'anon', 'authenticated', 'service_role') THEN 'PASS' ELSE 'FAIL' END,
    pg_catalog.format('payment_requests_exists=%s, owner=%s', m.has_pr, m.pr_owner),
    'Table exists with non-client/non-service owner (e.g., postgres)',
    'Used as the canonical owner reference matching Section 9 of 20261123.'
  FROM metrics m
  UNION ALL
  SELECT
    'PRE04',
    'OVERLOADS',
    CASE WHEN m.target_exists AND m.pub_overloads = 1 AND m.other_schema_overloads = 0 THEN 'PASS' ELSE 'FAIL' END,
    pg_catalog.format('target_exists=%s, public_overloads=%s, other_schema_overloads=%s', m.target_exists, m.pub_overloads, m.other_schema_overloads),
    'target_exists=true, public_overloads=1, other_schema_overloads=0',
    'Fails closed if target is missing or unexpected overloads exist.'
  FROM metrics m
  UNION ALL
  SELECT
    'PRE05',
    'SIGNATURE',
    CASE
      WHEN m.target_exists
       AND m.arg_types = 'uuid, uuid, text, text'
       AND m.pronargs = 4
       AND m.pronargdefaults = 1
       AND m.arg_defaults_expr = '''Permanent administrative deletion''::text'
       AND m.proargmodes IS NULL
       AND (m.proargnames IS NULL OR m.proargnames = ARRAY['p_website_id', 'p_admin_id', 'p_confirm_subdomain', 'p_reason']::text[])
       AND m.return_type = 'jsonb'
       AND m.proretset IS FALSE
       AND m.language_name = 'plpgsql'
       AND m.provolatile = 'v'::"char"
      THEN 'PASS'
      ELSE 'FAIL'
    END,
    CASE
      WHEN NOT m.target_exists THEN 'missing'
      ELSE pg_catalog.format(
        'args=(%s), names=%s, defaults=%s (%s), ret=%s, retset=%s, lang=%s, vol=%s',
        m.arg_types,
        COALESCE(m.proargnames::text, 'NULL'),
        m.pronargdefaults,
        COALESCE(m.arg_defaults_expr, 'NULL'),
        m.return_type,
        m.proretset,
        m.language_name,
        m.provolatile::text
      )
    END,
    '(p_website_id uuid, p_admin_id uuid, p_confirm_subdomain text, p_reason text DEFAULT ''Permanent administrative deletion''::text) -> jsonb, plpgsql, VOLATILE',
    'Ensures CREATE OR REPLACE preserves exact signature and parameter names.'
  FROM metrics m
  UNION ALL
  SELECT
    'PRE06',
    'SECURITY_MODE',
    CASE WHEN m.target_exists AND m.prosecdef IS FALSE AND m.sp_ok IS TRUE THEN 'PASS' ELSE 'FAIL' END,
    CASE
      WHEN NOT m.target_exists THEN 'missing'
      ELSE pg_catalog.format('security_definer=%s, search_path_pinned=%s, owner=%s', m.prosecdef, m.sp_ok, m.owner_role)
    END,
    'security_definer=false (SECURITY INVOKER), search_path_pinned=true (pg_catalog, public, pg_temp)',
    'Fails closed if function security mode or pinned search_path drifted unexpectedly.'
  FROM metrics m
  UNION ALL
  SELECT
    'PRE07',
    'BODY_DIGEST',
    CASE WHEN m.body_label IN ('EXACT_STAGING_CSV_BASELINE', 'ALREADY_RECONCILED') THEN 'PASS' ELSE 'FAIL' END,
    CASE
      WHEN NOT m.target_exists THEN 'missing'
      ELSE pg_catalog.format('label=%s, chars=%s, sha256=%s', m.body_label, m.body_chars, m.body_sha256)
    END,
    pg_catalog.format('EXACT_STAGING_CSV_BASELINE (%s) or ALREADY_RECONCILED (%s)', m.sha_csv_baseline, m.sha_reconciled),
    'Block 2 aborts unless installed body matches the exact staging CSV baseline (or is already reconciled for idempotent re-run).'
  FROM metrics m
  UNION ALL
  SELECT
    'PRE08',
    'HELPERS',
    CASE WHEN m.missing_helpers_cnt = 0 THEN 'PASS' ELSE 'FAIL' END,
    pg_catalog.format('missing_cnt=%s, missing=[%s]', m.missing_helpers_cnt, m.missing_helpers),
    'All 7 companion helper/trigger functions present with exact signatures',
    'Confirms asset extraction, global reference scanning, admin check, and reservation trigger exist.'
  FROM metrics m
  UNION ALL
  SELECT
    'PRE09',
    'TABLES',
    CASE WHEN m.missing_tables_cnt = 0 THEN 'PASS' ELSE 'FAIL' END,
    pg_catalog.format('missing_cnt=%s, missing=[%s]', m.missing_tables_cnt, m.missing_tables),
    'All 13 referenced tables present',
    'Confirms target schema tables exist before applying reconciliation.'
  FROM metrics m
  UNION ALL
  SELECT
    'PRE10',
    'SCHEMA_COMPAT',
    'INFO',
    pg_catalog.format('sdr_status_checks=[%s] | wdsc.owner_user_id=%s', si.sdr_status_checks, si.wdsc_owner_nullability),
    'Informational: verify 3-state reservation model matches preserved CSV upsert',
    'Expected 3-state CHECK (reserved, referenced_aborted, deleted). CSV upsert and user_id gate are preserved verbatim.'
  FROM schema_info si
  UNION ALL
  SELECT
    'PRE11',
    'ACL_PRECHECK',
    CASE
      WHEN m.target_exists
       AND m.unexpected_pre_cnt = 0
       AND m.non_exec_priv_cnt = 0
       AND m.has_grant_option IS FALSE
       AND m.has_unexpected_grantor IS FALSE
      THEN 'PASS'
      ELSE 'FAIL'
    END,
    CASE
      WHEN NOT m.target_exists THEN 'missing'
      ELSE pg_catalog.format(
        'proacl_null=%s, pub=%s, anon=%s, auth=%s, svc=%s, unexpected=%s [%s], non_exec=%s, grantable=%s, bad_grantor=%s | acl=[%s]',
        m.proacl_is_null,
        m.exec_public,
        m.exec_anon,
        m.exec_auth,
        m.exec_svc,
        m.unexpected_pre_cnt,
        m.unexpected_pre_grantees,
        m.non_exec_priv_cnt,
        m.has_grant_option,
        m.has_unexpected_grantor,
        m.acl_summary
      )
    END,
    'unexpected=0, non_exec=0, grantable=false, bad_grantor=false (PUBLIC/anon/authenticated, if present, are revoked in Block 2)',
    'Block 2 aborts on any unexpected grantee, dangling OID, non-EXECUTE privilege, GRANT OPTION, or unexpected grantor.'
  FROM metrics m
  UNION ALL
  SELECT
    'PRE12',
    'SNAPSHOT_LEGACY',
    'INFO',
    ls.snapshot,
    'Save and manually compare against V16 after running Block 2',
    'MANUAL COMPARISON REQUIRED: Block 2 must not alter public.admin_delete_subscribed_website(uuid).'
  FROM legacy_snap ls
  UNION ALL
  SELECT
    'PRE13',
    'SNAPSHOT_FK',
    'INFO',
    fs.snapshot,
    'Save and manually compare against V17 after running Block 2',
    'MANUAL COMPARISON REQUIRED: Block 2 must not alter public.products.website_id FK.'
  FROM fk_snap fs
)
SELECT check_id, category, status, observed, expected, notes
FROM scored
UNION ALL
SELECT
  'PRE99'::text AS check_id,
  'VERDICT'::text AS category,
  CASE
    WHEN (SELECT COUNT(*) FROM scored WHERE status = 'FAIL') = 0
     AND (SELECT m.body_label FROM metrics m) = 'ALREADY_RECONCILED'
    THEN 'READY_IDEMPOTENT_RERUN'
    WHEN (SELECT COUNT(*) FROM scored WHERE status = 'FAIL') = 0
    THEN 'READY_TO_APPLY'
    ELSE 'STOP_REVIEW_REQUIRED'
  END AS status,
  pg_catalog.format(
    'pass=%s, fail=%s, info=%s, body_label=%s',
    (SELECT COUNT(*) FROM scored WHERE status = 'PASS'),
    (SELECT COUNT(*) FROM scored WHERE status = 'FAIL'),
    (SELECT COUNT(*) FROM scored WHERE status = 'INFO'),
    (SELECT m.body_label FROM metrics m)
  ) AS observed,
  'fail=0'::text AS expected,
  CASE
    WHEN (SELECT COUNT(*) FROM scored WHERE status = 'FAIL') = 0
    THEN 'Safe to run Block 2 after confirming project ref umiheyukaddfaupsyooh and archiving a pre-change pg_get_functiondef() backup.'
    ELSE 'DO NOT run Block 2. Resolve every FAIL row above before proceeding.'
  END AS notes
ORDER BY check_id;


-- ==============================================================================
-- BLOCK 2: TRANSACTIONAL RECONCILIATION (Statements 2-11 of 11)
-- Run ONLY after Block 1 reports PRE99 = READY_TO_APPLY (or READY_IDEMPOTENT_RERUN)
-- on Supabase staging project umiheyukaddfaupsyooh.
-- Any failed guard or post-change invariant automatically rolls back the transaction.
-- ==============================================================================
BEGIN;

-- Statement 3: Fail-closed pre-change guard
DO $preflight_guard$
DECLARE
  c_sha_csv_baseline CONSTANT TEXT := 'd130afb33c3b5133d6b7b7b97f04b2dc75c30849604017eb77d616d8e3516654';
  c_sha_reconciled CONSTANT TEXT := '2ca3ddf18137e2948aafdd52d999f003c45c8ad31af6422894db6bc4858b0220';
  v_pr_owner_oid OID;
  v_pr_owner NAME;
  v_other_schema_cnt INTEGER;
  v_extra_cnt INTEGER;
  v_oid OID;
  v_fn_owner_oid OID;
  v_ret TEXT;
  v_retset BOOLEAN;
  v_vol "char";
  v_lang NAME;
  v_secdef BOOLEAN;
  v_pronargs SMALLINT;
  v_pronargdefaults SMALLINT;
  v_defaults_expr TEXT;
  v_argnames TEXT[];
  v_argmodes "char"[];
  v_proconfig TEXT[];
  v_proacl ACLITEM[];
  v_norm_body TEXT;
  v_body_sha256 TEXT;
  v_missing_helpers TEXT;
  v_missing_tables TEXT;
  v_unexpected_pre TEXT;
  v_non_exec_pre TEXT;
  v_grantable_pre TEXT;
  v_bad_grantor_pre TEXT;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'anon')
     OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'authenticated')
     OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'service_role') THEN
    RAISE EXCEPTION 'Aborting reconciliation: expected Supabase role(s) (anon/authenticated/service_role) are missing.';
  END IF;

  IF pg_catalog.to_regclass('public.payment_requests') IS NULL THEN
    RAISE EXCEPTION 'Aborting reconciliation: public.payment_requests is missing (needed for owner alignment).';
  END IF;

  SELECT c.relowner, r.rolname
  INTO v_pr_owner_oid, v_pr_owner
  FROM pg_catalog.pg_class c
  JOIN pg_catalog.pg_roles r ON r.oid = c.relowner
  WHERE c.oid = pg_catalog.to_regclass('public.payment_requests');

  IF v_pr_owner IS NULL OR v_pr_owner IN ('anon', 'authenticated', 'service_role') THEN
    RAISE EXCEPTION 'Aborting reconciliation: invalid public.payment_requests owner "%".', COALESCE(v_pr_owner::text, 'NULL');
  END IF;

  SELECT pg_catalog.string_agg(h.sig, ', ' ORDER BY h.sig COLLATE "C")
  INTO v_missing_helpers
  FROM (
    VALUES
      ('public.is_verified_platform_admin(uuid)'),
      ('public.extract_website_asset_path(text)'),
      ('public.is_supabase_storage_url_or_path(text)'),
      ('public.jsonb_collect_website_asset_paths(jsonb)'),
      ('public.jsonb_collect_uncertain_storage_refs(jsonb)'),
      ('public.find_surviving_website_asset_references(text[], uuid, uuid[], uuid)'),
      ('public.guard_reserved_storage_paths()')
  ) AS h(sig)
  WHERE pg_catalog.to_regprocedure(h.sig) IS NULL;

  IF v_missing_helpers IS NOT NULL THEN
    RAISE EXCEPTION 'Aborting reconciliation: missing required companion function(s): [%].', v_missing_helpers;
  END IF;

  SELECT pg_catalog.string_agg(t.rel, ', ' ORDER BY t.rel COLLATE "C")
  INTO v_missing_tables
  FROM (
    VALUES
      ('public.subscribed_websites'),
      ('public.stores'),
      ('public.products'),
      ('public.inventory_movements'),
      ('public.customers'),
      ('public.orders'),
      ('public.store_members'),
      ('public.profiles'),
      ('public.service_trials'),
      ('public.payment_requests'),
      ('public.website_lifecycle_audit_logs'),
      ('public.website_deletion_storage_cleanups'),
      ('public.storage_deletion_reservations')
  ) AS t(rel)
  WHERE pg_catalog.to_regclass(t.rel) IS NULL;

  IF v_missing_tables IS NOT NULL THEN
    RAISE EXCEPTION 'Aborting reconciliation: missing required table(s): [%].', v_missing_tables;
  END IF;

  SELECT COUNT(*)::integer
  INTO v_other_schema_cnt
  FROM pg_catalog.pg_proc p
  JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname NOT IN ('pg_catalog', 'information_schema', 'public')
    AND p.proname = 'admin_permanently_delete_website';

  IF v_other_schema_cnt > 0 THEN
    RAISE EXCEPTION 'Aborting reconciliation: found % overload(s) of admin_permanently_delete_website outside schema public.', v_other_schema_cnt;
  END IF;

  v_oid := pg_catalog.to_regprocedure('public.admin_permanently_delete_website(uuid, uuid, text, text)');
  IF v_oid IS NULL THEN
    RAISE EXCEPTION 'Aborting reconciliation: public.admin_permanently_delete_website(uuid, uuid, text, text) is missing.';
  END IF;

  SELECT COUNT(*)::integer
  INTO v_extra_cnt
  FROM pg_catalog.pg_proc p
  JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = 'admin_permanently_delete_website'
    AND p.oid <> v_oid;

  IF v_extra_cnt > 0 THEN
    RAISE EXCEPTION 'Aborting reconciliation: found % unexpected overload(s) of public.admin_permanently_delete_website.', v_extra_cnt;
  END IF;

  SELECT
    p.proowner,
    pg_catalog.format_type(p.prorettype, NULL),
    p.proretset,
    p.provolatile,
    l.lanname,
    p.prosecdef,
    p.pronargs,
    p.pronargdefaults,
    pg_catalog.pg_get_expr(p.proargdefaults, 0::oid),
    p.proargnames,
    p.proargmodes,
    p.proconfig,
    p.proacl,
    pg_catalog.btrim(
      pg_catalog.replace(pg_catalog.replace(COALESCE(p.prosrc, ''), E'\r\n', E'\n'), E'\r', E'\n'),
      E' \t\r\n'
    )
  INTO
    v_fn_owner_oid,
    v_ret,
    v_retset,
    v_vol,
    v_lang,
    v_secdef,
    v_pronargs,
    v_pronargdefaults,
    v_defaults_expr,
    v_argnames,
    v_argmodes,
    v_proconfig,
    v_proacl,
    v_norm_body
  FROM pg_catalog.pg_proc p
  JOIN pg_catalog.pg_language l ON l.oid = p.prolang
  WHERE p.oid = v_oid;

  IF v_ret IS DISTINCT FROM 'jsonb'
     OR v_retset IS TRUE
     OR v_vol IS DISTINCT FROM 'v'::"char"
     OR v_lang IS DISTINCT FROM 'plpgsql'::name
     OR v_pronargs IS DISTINCT FROM 4::smallint
     OR v_pronargdefaults IS DISTINCT FROM 1::smallint
     OR v_defaults_expr IS DISTINCT FROM '''Permanent administrative deletion''::text'
     OR v_argmodes IS NOT NULL THEN
    RAISE EXCEPTION 'Aborting reconciliation: existing signature/attributes do not match expected (ret=%, retset=%, vol=%, lang=%, nargs=%, ndefaults=%, default=%, argmodes=%).',
      COALESCE(v_ret, 'NULL'), v_retset, COALESCE(v_vol::text, 'NULL'), COALESCE(v_lang::text, 'NULL'),
      v_pronargs, v_pronargdefaults, COALESCE(v_defaults_expr, 'NULL'), COALESCE(v_argmodes::text, 'NULL');
  END IF;

  IF v_argnames IS NOT NULL
     AND v_argnames IS DISTINCT FROM ARRAY['p_website_id', 'p_admin_id', 'p_confirm_subdomain', 'p_reason']::text[] THEN
    RAISE EXCEPTION 'Aborting reconciliation: existing parameter names % do not match expected [p_website_id, p_admin_id, p_confirm_subdomain, p_reason].', v_argnames;
  END IF;

  IF v_secdef IS NOT FALSE THEN
    RAISE EXCEPTION 'Aborting reconciliation: existing public.admin_permanently_delete_website is SECURITY DEFINER (expected SECURITY INVOKER).';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_catalog.unnest(COALESCE(v_proconfig, ARRAY[]::text[])) AS cfg
    WHERE cfg ~ E'^search_path=\\s*"?pg_catalog"?\\s*,\\s*"?public"?\\s*,\\s*"?pg_temp"?\\s*$'
  ) THEN
    RAISE EXCEPTION 'Aborting reconciliation: existing search_path is not pinned to pg_catalog, public, pg_temp.';
  END IF;

  v_body_sha256 := pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(v_norm_body, 'UTF8')), 'hex');
  IF v_body_sha256 NOT IN (c_sha_csv_baseline, c_sha_reconciled) THEN
    RAISE EXCEPTION 'Aborting reconciliation: installed normalized body SHA-256 (%) matches neither the expected staging CSV baseline (%) nor the target reconciled digest (%).',
      v_body_sha256, c_sha_csv_baseline, c_sha_reconciled;
  END IF;

  IF v_proacl IS NOT NULL THEN
    SELECT pg_catalog.string_agg(
      pg_catalog.format(
        '%s:%s:%s%s',
        COALESCE(r.rolname::text, 'oid:' || a.grantee::bigint::text),
        a.privilege_type,
        pg_catalog.pg_get_userbyid(a.grantor)::text,
        CASE WHEN a.is_grantable THEN ' [GRANTABLE]' ELSE '' END
      ),
      ', ' ORDER BY
        COALESCE(r.rolname::text, 'oid:' || a.grantee::bigint::text) COLLATE "C",
        a.privilege_type COLLATE "C"
    )
    INTO v_unexpected_pre
    FROM pg_catalog.aclexplode(v_proacl) AS a
    LEFT JOIN pg_catalog.pg_roles r ON r.oid = a.grantee
    WHERE a.grantee NOT IN (0::oid, v_fn_owner_oid, v_pr_owner_oid)
      AND COALESCE(r.rolname::text, '') NOT IN ('anon', 'authenticated', 'service_role');

    IF v_unexpected_pre IS NOT NULL THEN
      RAISE EXCEPTION 'Aborting reconciliation: unexpected existing ACL grantee(s) require manual review: [%]. Full proacl=%.', v_unexpected_pre, v_proacl::text;
    END IF;

    SELECT pg_catalog.string_agg(
      pg_catalog.format(
        '%s:%s',
        CASE WHEN a.grantee = 0::oid THEN 'PUBLIC' ELSE COALESCE(r.rolname::text, 'oid:' || a.grantee::bigint::text) END,
        a.privilege_type
      ),
      ', ' ORDER BY a.privilege_type COLLATE "C"
    )
    INTO v_non_exec_pre
    FROM pg_catalog.aclexplode(v_proacl) AS a
    LEFT JOIN pg_catalog.pg_roles r ON r.oid = a.grantee
    WHERE a.privilege_type <> 'EXECUTE';

    IF v_non_exec_pre IS NOT NULL THEN
      RAISE EXCEPTION 'Aborting reconciliation: unexpected non-EXECUTE ACL privilege(s) require manual review: [%]. Full proacl=%.', v_non_exec_pre, v_proacl::text;
    END IF;

    SELECT pg_catalog.string_agg(
      CASE WHEN a.grantee = 0::oid THEN 'PUBLIC' ELSE COALESCE(r.rolname::text, 'oid:' || a.grantee::bigint::text) END,
      ', ' ORDER BY CASE WHEN a.grantee = 0::oid THEN 'PUBLIC' ELSE COALESCE(r.rolname::text, 'oid:' || a.grantee::bigint::text) END COLLATE "C"
    )
    INTO v_grantable_pre
    FROM pg_catalog.aclexplode(v_proacl) AS a
    LEFT JOIN pg_catalog.pg_roles r ON r.oid = a.grantee
    WHERE a.is_grantable IS TRUE;

    IF v_grantable_pre IS NOT NULL THEN
      RAISE EXCEPTION 'Aborting reconciliation: existing WITH GRANT OPTION entry requires manual review for grantee(s): [%]. Full proacl=%.', v_grantable_pre, v_proacl::text;
    END IF;

    SELECT pg_catalog.string_agg(
      pg_catalog.format(
        '%s granted by %s',
        CASE WHEN a.grantee = 0::oid THEN 'PUBLIC' ELSE COALESCE(r.rolname::text, 'oid:' || a.grantee::bigint::text) END,
        pg_catalog.pg_get_userbyid(a.grantor)::text
      ),
      ', ' ORDER BY a.grantor
    )
    INTO v_bad_grantor_pre
    FROM pg_catalog.aclexplode(v_proacl) AS a
    LEFT JOIN pg_catalog.pg_roles r ON r.oid = a.grantee
    WHERE a.grantor <> v_fn_owner_oid
      AND pg_catalog.pg_get_userbyid(a.grantor)::text <> 'postgres';

    IF v_bad_grantor_pre IS NOT NULL THEN
      RAISE EXCEPTION 'Aborting reconciliation: unexpected non-owner ACL grantor requires manual review: [%]. Full proacl=%.', v_bad_grantor_pre, v_proacl::text;
    END IF;
  END IF;
END $preflight_guard$;

-- Statement 4: Reconciled public.admin_permanently_delete_website(uuid, uuid, text, text)
-- Exact staging CSV baseline plus: (1) deterministic candidate sort & ordered 'storage_path:'
-- advisory locks before find_surviving_website_asset_references(), (2) '<owner_user_id>/general/'
-- cleanup eligibility after surviving-reference exclusion, and (3) ELSE comment accuracy update.
CREATE OR REPLACE FUNCTION public.admin_permanently_delete_website(
  p_website_id UUID,
  p_admin_id UUID,
  p_confirm_subdomain TEXT,
  p_reason TEXT DEFAULT 'Permanent administrative deletion'
)
RETURNS JSONB
LANGUAGE plpgsql
VOLATILE
SECURITY INVOKER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_active_role TEXT;
  v_is_service_or_owner BOOLEAN := false;
  v_site RECORD;
  v_locked_store RECORD;
  v_clean_confirm TEXT;
  v_clean_reason TEXT;
  v_site_subdomain TEXT;
  v_site_full_domain TEXT;
  v_locked_store_id UUID := NULL;
  v_is_shared_store BOOLEAN := false;
  v_store_preserved BOOLEAN := false;
  v_store_preserve_reasons TEXT[] := ARRAY[]::TEXT[];
  v_exclusive_store_id UUID := NULL;
  v_orphan_prod_count INTEGER := 0;
  v_orphan_store_count INTEGER := 0;
  v_has_ambiguous_orphans BOOLEAN := false;
  v_exclusive_product_ids UUID[] := ARRAY[]::UUID[];
  v_all_deleted_product_ids UUID[] := ARRAY[]::UUID[];
  v_preserved_shared_product_ids UUID[] := ARRAY[]::UUID[];
  v_deleted_product_image_urls JSONB := '[]'::jsonb;
  v_cleanup_object_paths JSONB := '[]'::jsonb;
  v_preserved_reference_paths JSONB := '[]'::jsonb;
  v_manual_review_paths JSONB := '[]'::jsonb;
  v_manual_review_required BOOLEAN := false;
  v_candidate_prod_paths TEXT[] := ARRAY[]::TEXT[];
  v_candidate_site_paths TEXT[] := ARRAY[]::TEXT[];
  v_all_candidate_paths TEXT[] := ARRAY[]::TEXT[];
  v_referenced_paths_lower TEXT[] := ARRAY[]::TEXT[];
  v_uncertain_raw TEXT;
  v_deleted_products INTEGER := 0;
  v_deleted_inventory INTEGER := 0;
  v_deleted_customers INTEGER := 0;
  v_deleted_orders INTEGER := 0;
  v_deleted_members INTEGER := 0;
  v_audit_id UUID;
  v_cleanup_job_id UUID;
  v_scope_prefixes JSONB := '[]'::jsonb;
  v_initial_cleanup_status TEXT := 'pending';
  v_prod RECORD;
  v_is_referenced_by_sibling BOOLEAN := false;
  v_has_website_footprint BOOLEAN := false;
  v_has_owner_onboarded_profile BOOLEAN := false;
  v_has_other_profile BOOLEAN := false;
  v_has_team_members BOOLEAN := false;
  v_has_non_website_products BOOLEAN := false;
  v_has_non_website_orders BOOLEAN := false;
  v_has_non_website_customers BOOLEAN := false;
  v_has_non_website_inventory BOOLEAN := false;
  v_has_non_website_trials BOOLEAN := false;
  v_has_non_website_payments BOOLEAN := false;
  v_rel_storage_path TEXT;
  v_rel_lower TEXT;
  v_site_prefix_lower TEXT;
  v_excl_store_prefix_lower TEXT;
  v_locked_store_prod_prefix_lower TEXT;
  v_owner_matches_store BOOLEAN := false;
BEGIN
  -- Defense-in-depth caller role verification (in addition to GRANT EXECUTE TO service_role only)
  v_active_role := COALESCE(NULLIF(pg_catalog.current_setting('role', true), ''), 'none');
  IF v_active_role IN ('authenticated', 'anon') THEN
    RAISE EXCEPTION 'Access denied: Permanent website deletion RPC cannot execute under client roles.';
  END IF;

  v_is_service_or_owner := (
    current_user = 'service_role'
    OR v_active_role = 'service_role'
    OR (
      auth.uid() IS NULL
      AND EXISTS (
        SELECT 1
        FROM pg_catalog.pg_roles r
        LEFT JOIN pg_catalog.pg_class c
          ON c.oid = 'public.subscribed_websites'::pg_catalog.regclass
         AND c.relowner = r.oid
        WHERE r.rolname = current_user
          AND (r.rolsuper = true OR c.oid IS NOT NULL)
      )
    )
  );

  IF NOT v_is_service_or_owner THEN
    RAISE EXCEPTION 'Access denied: Permanent website deletion RPC requires verified service_role execution.';
  END IF;

  IF p_website_id IS NULL THEN
    RAISE EXCEPTION 'Target website ID is required for permanent deletion';
  END IF;

  -- Strict DB-level verification of the primary platform administrator identity
  IF p_admin_id IS NULL
     OR NOT public.is_verified_platform_admin(p_admin_id)
     OR NOT EXISTS (
       SELECT 1
       FROM public.profiles pr
       WHERE pr.id = p_admin_id
         AND pr.role = 'admin'
         AND pg_catalog.lower(pg_catalog.btrim(COALESCE(pr.email, ''))) = 'official.amaas.dev@gmail.com'
     ) THEN
    RAISE EXCEPTION 'Only verified primary platform administrators can permanently delete websites';
  END IF;

  v_clean_confirm := pg_catalog.lower(pg_catalog.btrim(COALESCE(p_confirm_subdomain, '')));
  v_clean_reason := COALESCE(NULLIF(pg_catalog.btrim(COALESCE(p_reason, '')), ''), 'Permanent administrative deletion');

  -- Transactional lock & deadlock subtransaction guard
  BEGIN
    PERFORM pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended('website_cleanup:' || p_website_id::TEXT, 0)
    );

    SELECT *
    INTO v_site
    FROM public.subscribed_websites
    WHERE id = p_website_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RETURN jsonb_build_object(
        'success', false,
        'code', 'NOT_FOUND',
        'message', 'Subscribed website record not found.'
      );
    END IF;

    v_site_subdomain := pg_catalog.lower(pg_catalog.btrim(COALESCE(v_site.subdomain, '')));
    v_site_full_domain := pg_catalog.lower(
      pg_catalog.btrim(
        COALESCE(
          NULLIF(v_site.full_domain, ''),
          CASE WHEN v_site_subdomain <> '' THEN v_site_subdomain || '.amaas.xyz' ELSE '' END
        )
      )
    );

    IF v_site_subdomain = ''
       OR v_clean_confirm = ''
       OR (v_clean_confirm IS DISTINCT FROM v_site_subdomain AND v_clean_confirm IS DISTINCT FROM v_site_full_domain) THEN
      RETURN jsonb_build_object(
        'success', false,
        'code', 'SUBDOMAIN_CONFIRMATION_MISMATCH',
        'message', 'Subdomain confirmation does not match target website.'
      );
    END IF;

    IF v_site.store_id IS NOT NULL THEN
      -- Lock parent store BEFORE checking sibling websites or non-website usage
      -- so concurrent operations serialize cleanly.
      SELECT *
      INTO v_locked_store
      FROM public.stores
      WHERE id = v_site.store_id
      FOR UPDATE;

      IF FOUND THEN
        v_locked_store_id := v_locked_store.id;
      END IF;

      -- Inspect all products tied to this website inside the locked store FIRST
      -- (locking them consistently and distinguishing truly website-exclusive products
      -- from products showcased/referenced by surviving websites).
      IF v_locked_store_id IS NOT NULL THEN
        FOR v_prod IN
          SELECT p.id, p.image_url
          FROM public.products p
          WHERE p.store_id = v_locked_store_id
            AND p.website_id = p_website_id
          ORDER BY p.id
          FOR UPDATE
        LOOP
          SELECT EXISTS (
            SELECT 1
            FROM public.subscribed_websites sw2
            WHERE sw2.id <> p_website_id
              AND (
                sw2.store_id = v_locked_store_id
                OR (v_site.user_id IS NOT NULL AND sw2.user_id = v_site.user_id)
              )
              AND (
                EXISTS (
                  SELECT 1
                  FROM pg_catalog.jsonb_array_elements(
                    CASE
                      WHEN pg_catalog.jsonb_typeof(sw2.config->'servicesOrProducts') = 'array'
                      THEN sw2.config->'servicesOrProducts'
                      ELSE '[]'::jsonb
                    END
                  ) AS item
                  WHERE pg_catalog.lower(COALESCE(NULLIF(item->>'productId', ''), item->>'id', '')) = pg_catalog.lower(v_prod.id::TEXT)
                )
                OR EXISTS (
                  SELECT 1
                  FROM pg_catalog.jsonb_array_elements(
                    CASE
                      WHEN pg_catalog.jsonb_typeof(sw2.config->'items') = 'array'
                      THEN sw2.config->'items'
                      ELSE '[]'::jsonb
                    END
                  ) AS item2
                  WHERE pg_catalog.lower(COALESCE(NULLIF(item2->>'productId', ''), item2->>'id', '')) = pg_catalog.lower(v_prod.id::TEXT)
                )
                OR EXISTS (
                  SELECT 1
                  FROM pg_catalog.jsonb_array_elements(
                    CASE
                      WHEN pg_catalog.jsonb_typeof(sw2.config->'draft'->'servicesOrProducts') = 'array'
                      THEN sw2.config->'draft'->'servicesOrProducts'
                      ELSE '[]'::jsonb
                    END
                  ) AS ditem
                  WHERE pg_catalog.lower(COALESCE(NULLIF(ditem->>'productId', ''), ditem->>'id', '')) = pg_catalog.lower(v_prod.id::TEXT)
                )
                OR (
                  pg_catalog.jsonb_typeof(sw2.config->'productCatalogMeta') = 'object'
                  AND (sw2.config->'productCatalogMeta' ? v_prod.id::TEXT)
                  AND pg_catalog.lower(COALESCE(sw2.config->'productCatalogMeta'->(v_prod.id::TEXT)->>'isVisible', 'true')) <> 'false'
                )
                OR (
                  pg_catalog.jsonb_typeof(sw2.config->'draft'->'productCatalogMeta') = 'object'
                  AND (sw2.config->'draft'->'productCatalogMeta' ? v_prod.id::TEXT)
                  AND pg_catalog.lower(COALESCE(sw2.config->'draft'->'productCatalogMeta'->(v_prod.id::TEXT)->>'isVisible', 'true')) <> 'false'
                )
              )
          ) INTO v_is_referenced_by_sibling;

          IF COALESCE(v_is_referenced_by_sibling, false) THEN
            v_preserved_shared_product_ids := pg_catalog.array_append(v_preserved_shared_product_ids, v_prod.id);
          ELSE
            v_exclusive_product_ids := pg_catalog.array_append(v_exclusive_product_ids, v_prod.id);
          END IF;
        END LOOP;

        -- ------------------------------------------------------------------
        -- ISSUE 2: Comprehensive Store Exclusivity Verification across ALL
        -- schema references to stores(id):
        --   subscribed_websites, profiles, store_members, products, orders,
        --   customers, inventory_movements, service_trials, payment_requests.
        -- Only delete the store when ownership AND exclusive website
        -- association are conclusively established.
        -- ------------------------------------------------------------------
        IF v_site.user_id IS NULL OR v_locked_store.owner_id IS DISTINCT FROM v_site.user_id THEN
          v_store_preserve_reasons := pg_catalog.array_append(v_store_preserve_reasons, 'ownership_mismatch');
        END IF;

        SELECT EXISTS (
          SELECT 1
          FROM public.subscribed_websites sw
          WHERE sw.store_id = v_locked_store_id
            AND sw.id <> p_website_id
        ) INTO v_is_shared_store;

        IF v_is_shared_store THEN
          v_store_preserve_reasons := pg_catalog.array_append(v_store_preserve_reasons, 'sibling_websites');
        END IF;

        SELECT EXISTS (
          SELECT 1
          FROM public.profiles pr
          WHERE pr.store_id = v_locked_store_id
            AND (v_site.user_id IS NULL OR pr.id IS DISTINCT FROM v_site.user_id)
        ) INTO v_has_other_profile;

        IF v_has_other_profile THEN
          v_store_preserve_reasons := pg_catalog.array_append(v_store_preserve_reasons, 'other_user_profile_store_link');
        END IF;

        SELECT EXISTS (
          SELECT 1
          FROM public.profiles pr
          WHERE pr.id = v_site.user_id
            AND pr.store_id = v_locked_store_id
            AND COALESCE(pr.onboarding_completed, false) = true
        ) INTO v_has_owner_onboarded_profile;

        IF v_has_owner_onboarded_profile THEN
          v_store_preserve_reasons := pg_catalog.array_append(v_store_preserve_reasons, 'merchant_dashboard_onboarded_store');
        END IF;

        SELECT EXISTS (
          SELECT 1
          FROM public.store_members sm
          WHERE sm.store_id = v_locked_store_id
            AND (
              v_site.user_id IS NULL
              OR sm.user_id IS DISTINCT FROM v_site.user_id
              OR sm.role IS DISTINCT FROM 'owner'
              OR sm.status IS DISTINCT FROM 'active'
            )
        ) INTO v_has_team_members;

        IF v_has_team_members THEN
          v_store_preserve_reasons := pg_catalog.array_append(v_store_preserve_reasons, 'team_store_members');
        END IF;

        SELECT (
          COALESCE(pg_catalog.array_length(v_preserved_shared_product_ids, 1), 0) > 0
          OR EXISTS (
            SELECT 1
            FROM public.products p
            WHERE p.store_id = v_locked_store_id
              AND (p.website_id IS NULL OR p.website_id IS DISTINCT FROM p_website_id)
          )
        ) INTO v_has_non_website_products;

        IF v_has_non_website_products THEN
          v_store_preserve_reasons := pg_catalog.array_append(v_store_preserve_reasons, 'non_website_or_shared_products');
        END IF;

        SELECT EXISTS (
          SELECT 1
          FROM public.orders o
          WHERE o.store_id = v_locked_store_id
            AND NOT (
              pg_catalog.lower(pg_catalog.btrim(COALESCE(o.items->0->'orderMeta'->>'websiteId', ''))) = pg_catalog.lower(p_website_id::TEXT)
              OR (
                NULLIF(pg_catalog.btrim(COALESCE(o.items->0->'orderMeta'->>'websiteId', '')), '') IS NULL
                AND (
                  pg_catalog.lower(pg_catalog.btrim(COALESCE(o.items->0->'orderMeta'->>'websiteSubdomain', o.items->0->'orderMeta'->>'subdomain', ''))) = v_site_subdomain
                  OR (
                    v_site_subdomain <> ''
                    AND pg_catalog.lower(pg_catalog.btrim(COALESCE(o.source, ''))) IN (
                      'website (' || v_site_subdomain || '.amaas.xyz)',
                      'website (' || v_site_full_domain || ')'
                    )
                  )
                )
              )
            )
        ) INTO v_has_non_website_orders;

        IF v_has_non_website_orders THEN
          v_store_preserve_reasons := pg_catalog.array_append(v_store_preserve_reasons, 'non_website_orders');
        END IF;

        SELECT EXISTS (
          SELECT 1
          FROM public.customers c
          WHERE c.store_id = v_locked_store_id
            AND NOT EXISTS (
              SELECT 1
              FROM public.orders o
              WHERE o.store_id = v_locked_store_id
                AND (
                  pg_catalog.lower(pg_catalog.btrim(COALESCE(o.items->0->'orderMeta'->>'websiteId', ''))) = pg_catalog.lower(p_website_id::TEXT)
                  OR (
                    NULLIF(pg_catalog.btrim(COALESCE(o.items->0->'orderMeta'->>'websiteId', '')), '') IS NULL
                    AND (
                      pg_catalog.lower(pg_catalog.btrim(COALESCE(o.items->0->'orderMeta'->>'websiteSubdomain', o.items->0->'orderMeta'->>'subdomain', ''))) = v_site_subdomain
                      OR (
                        v_site_subdomain <> ''
                        AND pg_catalog.lower(pg_catalog.btrim(COALESCE(o.source, ''))) IN (
                          'website (' || v_site_subdomain || '.amaas.xyz)',
                          'website (' || v_site_full_domain || ')'
                        )
                      )
                    )
                  )
                )
                AND (
                  (NULLIF(pg_catalog.btrim(COALESCE(c.phone, '')), '') IS NOT NULL
                   AND pg_catalog.btrim(COALESCE(o.customer_phone, '')) = pg_catalog.btrim(COALESCE(c.phone, '')))
                  OR (NULLIF(pg_catalog.lower(pg_catalog.btrim(COALESCE(c.email, ''))), '') IS NOT NULL
                      AND pg_catalog.lower(pg_catalog.btrim(COALESCE(o.customer_email, ''))) = pg_catalog.lower(pg_catalog.btrim(COALESCE(c.email, ''))))
                )
            )
        ) INTO v_has_non_website_customers;

        IF v_has_non_website_customers THEN
          v_store_preserve_reasons := pg_catalog.array_append(v_store_preserve_reasons, 'non_website_customers');
        END IF;

        SELECT EXISTS (
          SELECT 1
          FROM public.inventory_movements im
          WHERE im.store_id = v_locked_store_id
            AND NOT (im.product_id = ANY(COALESCE(v_exclusive_product_ids, ARRAY[]::UUID[])))
        ) INTO v_has_non_website_inventory;

        IF v_has_non_website_inventory THEN
          v_store_preserve_reasons := pg_catalog.array_append(v_store_preserve_reasons, 'non_website_inventory_movements');
        END IF;

        SELECT EXISTS (
          SELECT 1
          FROM public.service_trials st
          WHERE st.store_id = v_locked_store_id
            AND st.service_category IN ('dashboard', 'ai_automation', 'landing_pages')
        ) INTO v_has_non_website_trials;

        IF v_has_non_website_trials THEN
          v_store_preserve_reasons := pg_catalog.array_append(v_store_preserve_reasons, 'non_website_service_workflows');
        END IF;

        SELECT EXISTS (
          SELECT 1
          FROM public.payment_requests pr
          WHERE pr.store_id = v_locked_store_id
            AND (
              pr.service_type NOT IN ('website_subscription', 'website_package')
              OR pg_catalog.lower(pg_catalog.btrim(COALESCE(pr.service_id, ''))) IS DISTINCT FROM pg_catalog.lower(p_website_id::TEXT)
            )
        ) INTO v_has_non_website_payments;

        IF v_has_non_website_payments THEN
          v_store_preserve_reasons := pg_catalog.array_append(v_store_preserve_reasons, 'non_website_or_other_payment_requests');
        END IF;

        -- If the store pre-existed long before this website, carries no exclusive website
        -- records yet, and is actively linked in the owner's profile, preserve it as their
        -- merchant dashboard store rather than deleting it on site removal.
        v_has_website_footprint := (
          COALESCE(pg_catalog.array_length(v_exclusive_product_ids, 1), 0) > 0
          OR EXISTS (
            SELECT 1
            FROM public.orders o
            WHERE o.store_id = v_locked_store_id
          )
          OR EXISTS (
            SELECT 1
            FROM public.payment_requests pr
            WHERE pr.store_id = v_locked_store_id
              AND pr.service_type IN ('website_subscription', 'website_package')
              AND pg_catalog.lower(pg_catalog.btrim(COALESCE(pr.service_id, ''))) = pg_catalog.lower(p_website_id::TEXT)
          )
        );

        IF NOT v_has_website_footprint
           AND v_locked_store.created_at IS NOT NULL
           AND v_site.created_at IS NOT NULL
           AND v_locked_store.created_at < (v_site.created_at - INTERVAL '5 minutes')
           AND EXISTS (
             SELECT 1
             FROM public.profiles pr
             WHERE pr.id = v_site.user_id
               AND pr.store_id = v_locked_store_id
           ) THEN
          v_store_preserve_reasons := pg_catalog.array_append(v_store_preserve_reasons, 'preexisting_profile_store_without_website_records');
        END IF;

        IF COALESCE(pg_catalog.array_length(v_store_preserve_reasons, 1), 0) = 0 THEN
          v_exclusive_store_id := v_locked_store_id;
          v_store_preserved := false;

          SELECT COUNT(*) INTO v_deleted_products FROM public.products WHERE store_id = v_exclusive_store_id;
          SELECT COUNT(*) INTO v_deleted_inventory FROM public.inventory_movements WHERE store_id = v_exclusive_store_id;
          SELECT COUNT(*) INTO v_deleted_customers FROM public.customers WHERE store_id = v_exclusive_store_id;
          SELECT COUNT(*) INTO v_deleted_orders FROM public.orders WHERE store_id = v_exclusive_store_id;
          SELECT COUNT(*) INTO v_deleted_members FROM public.store_members WHERE store_id = v_exclusive_store_id;
        ELSE
          v_exclusive_store_id := NULL;
          v_store_preserved := true;
        END IF;
      END IF;
    ELSE
      -- Handle subscribed_websites.store_id IS NULL safely:
      -- Never leave orphan products linked via website_id, and never guess a store by owner_id.
      SELECT COUNT(*), COUNT(DISTINCT p.store_id)
      INTO v_orphan_prod_count, v_orphan_store_count
      FROM public.products p
      WHERE p.website_id = p_website_id;

      IF v_orphan_prod_count > 0 THEN
        SELECT EXISTS (
          SELECT 1
          FROM public.products p
          LEFT JOIN public.stores s ON s.id = p.store_id
          WHERE p.website_id = p_website_id
            AND (
              v_site.user_id IS NULL
              OR s.id IS NULL
              OR s.owner_id IS DISTINCT FROM v_site.user_id
              OR EXISTS (
                SELECT 1
                FROM public.subscribed_websites sw2
                WHERE sw2.store_id = p.store_id
                  AND sw2.id <> p_website_id
              )
            )
        ) INTO v_has_ambiguous_orphans;

        IF v_has_ambiguous_orphans OR v_orphan_store_count > 1 THEN
          RETURN jsonb_build_object(
            'success', false,
            'code', 'AMBIGUOUS_NULL_STORE_PRODUCTS',
            'message', 'Permanent deletion aborted safely: website store_id is NULL and linked product store ownership is shared or ambiguous. No records were deleted.'
          );
        END IF;

        FOR v_prod IN
          SELECT p.id, p.image_url
          FROM public.products p
          WHERE p.website_id = p_website_id
          ORDER BY p.id
          FOR UPDATE
        LOOP
          SELECT EXISTS (
            SELECT 1
            FROM public.subscribed_websites sw2
            WHERE sw2.id <> p_website_id
              AND (
                sw2.store_id = (SELECT p2.store_id FROM public.products p2 WHERE p2.id = v_prod.id)
                OR (v_site.user_id IS NOT NULL AND sw2.user_id = v_site.user_id)
              )
              AND (
                EXISTS (
                  SELECT 1
                  FROM pg_catalog.jsonb_array_elements(
                    CASE
                      WHEN pg_catalog.jsonb_typeof(sw2.config->'servicesOrProducts') = 'array'
                      THEN sw2.config->'servicesOrProducts'
                      ELSE '[]'::jsonb
                    END
                  ) AS item
                  WHERE pg_catalog.lower(COALESCE(NULLIF(item->>'productId', ''), item->>'id', '')) = pg_catalog.lower(v_prod.id::TEXT)
                )
                OR EXISTS (
                  SELECT 1
                  FROM pg_catalog.jsonb_array_elements(
                    CASE
                      WHEN pg_catalog.jsonb_typeof(sw2.config->'items') = 'array'
                      THEN sw2.config->'items'
                      ELSE '[]'::jsonb
                    END
                  ) AS item2
                  WHERE pg_catalog.lower(COALESCE(NULLIF(item2->>'productId', ''), item2->>'id', '')) = pg_catalog.lower(v_prod.id::TEXT)
                )
                OR EXISTS (
                  SELECT 1
                  FROM pg_catalog.jsonb_array_elements(
                    CASE
                      WHEN pg_catalog.jsonb_typeof(sw2.config->'draft'->'servicesOrProducts') = 'array'
                      THEN sw2.config->'draft'->'servicesOrProducts'
                      ELSE '[]'::jsonb
                    END
                  ) AS ditem
                  WHERE pg_catalog.lower(COALESCE(NULLIF(ditem->>'productId', ''), ditem->>'id', '')) = pg_catalog.lower(v_prod.id::TEXT)
                )
                OR (
                  pg_catalog.jsonb_typeof(sw2.config->'productCatalogMeta') = 'object'
                  AND (sw2.config->'productCatalogMeta' ? v_prod.id::TEXT)
                  AND pg_catalog.lower(COALESCE(sw2.config->'productCatalogMeta'->(v_prod.id::TEXT)->>'isVisible', 'true')) <> 'false'
                )
                OR (
                  pg_catalog.jsonb_typeof(sw2.config->'draft'->'productCatalogMeta') = 'object'
                  AND (sw2.config->'draft'->'productCatalogMeta' ? v_prod.id::TEXT)
                  AND pg_catalog.lower(COALESCE(sw2.config->'draft'->'productCatalogMeta'->(v_prod.id::TEXT)->>'isVisible', 'true')) <> 'false'
                )
              )
          ) INTO v_is_referenced_by_sibling;

          IF COALESCE(v_is_referenced_by_sibling, false) THEN
            v_preserved_shared_product_ids := pg_catalog.array_append(v_preserved_shared_product_ids, v_prod.id);
          ELSE
            v_exclusive_product_ids := pg_catalog.array_append(v_exclusive_product_ids, v_prod.id);
          END IF;
        END LOOP;
      END IF;
    END IF;

    -- Collect ALL candidate Storage asset references from:
    --   (a) deleted products (either exclusive store cascade OR v_exclusive_product_ids)
    --   (b) target website's live config + draft (logos, heroes, banners, sections, section items, catalogMeta)
    -- Then cross-check EVERY candidate path globally across ALL surviving rows of:
    --   products, subscribed_websites (config/draft), orders (items/branding snapshots),
    --   stores (logo_url), profiles (avatar_url), and support_tickets (messages).
    -- Only paths with proven exclusive ownership AND zero surviving references may be scheduled
    -- for cleanup; referenced paths are preserved, and unverified/uncertain paths go to manual review.
    IF v_exclusive_store_id IS NOT NULL THEN
      SELECT COALESCE(pg_catalog.array_agg(p.id), ARRAY[]::UUID[])
      INTO v_all_deleted_product_ids
      FROM public.products p
      WHERE p.store_id = v_exclusive_store_id;
    ELSE
      v_all_deleted_product_ids := COALESCE(v_exclusive_product_ids, ARRAY[]::UUID[]);
    END IF;

    v_site_prefix_lower := CASE
      WHEN v_site.user_id IS NOT NULL THEN pg_catalog.lower(v_site.user_id::TEXT || '/' || p_website_id::TEXT || '/')
      ELSE NULL
    END;
    v_excl_store_prefix_lower := CASE
      WHEN v_site.user_id IS NOT NULL
           AND v_exclusive_store_id IS NOT NULL
           AND NOT v_is_shared_store
           AND NOT v_store_preserved
           AND v_locked_store.owner_id IS NOT DISTINCT FROM v_site.user_id
      THEN pg_catalog.lower(v_site.user_id::TEXT || '/' || v_exclusive_store_id::TEXT || '/')
      ELSE NULL
    END;
    v_owner_matches_store := (
      v_site.user_id IS NOT NULL
      AND v_locked_store_id IS NOT NULL
      AND v_locked_store.owner_id IS NOT DISTINCT FROM v_site.user_id
    );
    v_locked_store_prod_prefix_lower := CASE
      WHEN v_owner_matches_store THEN
        pg_catalog.lower(v_site.user_id::TEXT || '/' || v_locked_store_id::TEXT || '/products/')
      ELSE NULL
    END;

    IF COALESCE(pg_catalog.array_length(v_all_deleted_product_ids, 1), 0) > 0 THEN
      FOR v_prod IN
        SELECT DISTINCT p.store_id, p.image_url
        FROM public.products p
        WHERE p.id = ANY(v_all_deleted_product_ids)
          AND NULLIF(pg_catalog.btrim(COALESCE(p.image_url, '')), '') IS NOT NULL
      LOOP
        v_rel_storage_path := public.extract_website_asset_path(v_prod.image_url);
        IF v_rel_storage_path IS NOT NULL THEN
          IF NOT (v_rel_storage_path = ANY(v_candidate_prod_paths)) THEN
            v_candidate_prod_paths := pg_catalog.array_append(v_candidate_prod_paths, v_rel_storage_path);
          END IF;
        ELSIF public.is_supabase_storage_url_or_path(v_prod.image_url) THEN
          -- Non-website-assets or malformed Supabase Storage object URL -> preserve & mark for manual review
          IF NOT (v_manual_review_paths @> pg_catalog.jsonb_build_array(pg_catalog.btrim(v_prod.image_url))) THEN
            v_manual_review_paths := v_manual_review_paths || pg_catalog.jsonb_build_array(pg_catalog.btrim(v_prod.image_url));
          END IF;
        END IF;
      END LOOP;
    END IF;

    v_candidate_site_paths := public.jsonb_collect_website_asset_paths(v_site.config);
    FOR v_uncertain_raw IN
      SELECT u FROM pg_catalog.unnest(public.jsonb_collect_uncertain_storage_refs(v_site.config)) AS u
    LOOP
      IF NOT (v_manual_review_paths @> pg_catalog.jsonb_build_array(v_uncertain_raw)) THEN
        v_manual_review_paths := v_manual_review_paths || pg_catalog.jsonb_build_array(v_uncertain_raw);
      END IF;
    END LOOP;

    SELECT COALESCE(pg_catalog.array_agg(p_cand ORDER BY pg_catalog.lower(p_cand), p_cand), ARRAY[]::TEXT[])
    INTO v_all_candidate_paths
    FROM (
      SELECT DISTINCT p_cand
      FROM pg_catalog.unnest(
        pg_catalog.array_cat(COALESCE(v_candidate_prod_paths, ARRAY[]::TEXT[]), COALESCE(v_candidate_site_paths, ARRAY[]::TEXT[]))
      ) AS p_cand
      WHERE NULLIF(pg_catalog.btrim(COALESCE(p_cand, '')), '') IS NOT NULL
    ) uniq_cands;

    IF COALESCE(pg_catalog.array_length(v_all_candidate_paths, 1), 0) > 0 THEN
      -- Acquire deterministic, ordered transaction-scoped advisory locks per candidate
      -- storage path (matching guard_reserved_storage_paths and admin_verify_storage_paths_for_deletion)
      -- before global surviving-reference validation.
      FOR v_rel_lower IN
        SELECT DISTINCT pg_catalog.lower(p) AS pl
        FROM pg_catalog.unnest(v_all_candidate_paths) AS p
        ORDER BY pl
      LOOP
        PERFORM pg_catalog.pg_advisory_xact_lock(
          pg_catalog.hashtextextended('storage_path:' || v_rel_lower, 0)
        );
      END LOOP;

      SELECT COALESCE(pg_catalog.array_agg(DISTINCT pg_catalog.lower(rp)), ARRAY[]::TEXT[])
      INTO v_referenced_paths_lower
      FROM pg_catalog.unnest(
        public.find_surviving_website_asset_references(
          v_all_candidate_paths,
          p_website_id,
          v_all_deleted_product_ids,
          v_exclusive_store_id
        )
      ) AS rp;

      FOREACH v_rel_storage_path IN ARRAY v_all_candidate_paths LOOP
        v_rel_lower := pg_catalog.lower(v_rel_storage_path);
        IF v_rel_lower = ANY(COALESCE(v_referenced_paths_lower, ARRAY[]::TEXT[])) THEN
          v_preserved_reference_paths := v_preserved_reference_paths || pg_catalog.jsonb_build_array(v_rel_storage_path);
        ELSIF (
          (v_site_prefix_lower IS NOT NULL AND v_rel_lower LIKE (v_site_prefix_lower || '%'))
          OR (v_excl_store_prefix_lower IS NOT NULL AND v_rel_lower LIKE (v_excl_store_prefix_lower || '%'))
          OR (
            v_site.user_id IS NOT NULL
            AND v_rel_lower LIKE (pg_catalog.lower(v_site.user_id::TEXT || '/general/') || '%')
          )
          OR (
            v_locked_store_prod_prefix_lower IS NOT NULL
            AND v_rel_storage_path = ANY(v_candidate_prod_paths)
            AND v_rel_lower LIKE (v_locked_store_prod_prefix_lower || '%')
          )
        ) THEN
          v_cleanup_object_paths := v_cleanup_object_paths || pg_catalog.jsonb_build_array(v_rel_storage_path);
          -- Record safe unreferenced product image URLs (legacy API field)
          SELECT COALESCE(
            v_deleted_product_image_urls || COALESCE(
              (
                SELECT pg_catalog.jsonb_agg(DISTINCT p.image_url)
                FROM public.products p
                WHERE p.id = ANY(v_all_deleted_product_ids)
                  AND pg_catalog.lower(COALESCE(public.extract_website_asset_path(p.image_url), '')) = v_rel_lower
              ),
              '[]'::jsonb
            ),
            v_deleted_product_image_urls
          ) INTO v_deleted_product_image_urls;
        ELSE
          -- Exclusive ownership cannot be conclusively established (e.g., other merchant/site/store
          -- scope, non-general shared path, or ownership mismatch) -> preserve for manual review!
          IF NOT (v_manual_review_paths @> pg_catalog.jsonb_build_array(v_rel_storage_path)) THEN
            v_manual_review_paths := v_manual_review_paths || pg_catalog.jsonb_build_array(v_rel_storage_path);
          END IF;
        END IF;
      END LOOP;
    END IF;

    v_manual_review_required := (pg_catalog.jsonb_array_length(v_manual_review_paths) > 0);
    v_initial_cleanup_status := CASE
      WHEN v_manual_review_required AND pg_catalog.jsonb_array_length(v_cleanup_object_paths) = 0
      THEN 'manual_review_required'
      ELSE 'pending'
    END;

    -- ISSUE 1: When the store is preserved (shared store or preserved single-site store) OR store_id IS NULL:
    -- 1. Convert any p_website_id products actively referenced by surviving sibling websites into clean shared products (website_id = NULL).
    -- 2. Explicitly DELETE products exclusively associated with p_website_id (cascading their inventory_movements),
    --    preventing ON DELETE SET NULL from turning exclusive products into orphaned website_id = NULL rows.
    IF v_exclusive_store_id IS NULL THEN
      IF COALESCE(pg_catalog.array_length(v_preserved_shared_product_ids, 1), 0) > 0 THEN
        UPDATE public.products
        SET website_id = NULL
        WHERE id = ANY(v_preserved_shared_product_ids);
      END IF;

      IF COALESCE(pg_catalog.array_length(v_exclusive_product_ids, 1), 0) > 0 THEN
        SELECT COUNT(*)
        INTO v_deleted_inventory
        FROM public.inventory_movements im
        WHERE im.product_id = ANY(v_exclusive_product_ids);

        DELETE FROM public.products
        WHERE id = ANY(v_exclusive_product_ids);

        GET DIAGNOSTICS v_deleted_products = ROW_COUNT;
      END IF;
    END IF;

    -- Delete the website subscription row
    DELETE FROM public.subscribed_websites WHERE id = p_website_id;

    -- If store is conclusively exclusively owned and used only by this website,
    -- reassign affected profiles.store_id and delete the exclusive store
    -- (cascading products, inventory, customers, orders, store_members;
    -- setting payment_requests.store_id = NULL & service_trials.store_id = NULL to preserve history).
    IF v_exclusive_store_id IS NOT NULL THEN
      UPDATE public.profiles pr
      SET
        store_id = (
          SELECT s2.id
          FROM public.stores s2
          WHERE s2.owner_id = pr.id
            AND s2.id <> v_exclusive_store_id
          ORDER BY s2.created_at DESC, s2.id DESC
          LIMIT 1
        ),
        updated_at = NOW()
      WHERE pr.store_id = v_exclusive_store_id;

      DELETE FROM public.stores WHERE id = v_exclusive_store_id;
    END IF;

    -- Retain immutable permanent deletion audit log
    INSERT INTO public.website_lifecycle_audit_logs (
      website_id,
      admin_id,
      action,
      reason,
      verified_payment_request_id,
      previous_status,
      new_status,
      previous_deployment_status,
      new_deployment_status,
      payment_status_snapshot,
      previous_period_end,
      new_period_end
    ) VALUES (
      p_website_id,
      p_admin_id,
      'delete',
      v_clean_reason,
      NULL,
      v_site.status,
      'deleted',
      v_site.deployment_status,
      'deleted',
      v_site.payment_status,
      v_site.current_period_end,
      NULL
    )
    RETURNING id INTO v_audit_id;

    -- Persist durable storage cleanup scope so post-commit Storage cleanup can be
    -- retried safely even if the browser/API fails or times out after DB commit.
    IF v_site.user_id IS NOT NULL THEN
      v_scope_prefixes := jsonb_build_array(v_site.user_id::TEXT || '/' || p_website_id::TEXT);
      IF v_exclusive_store_id IS NOT NULL AND NOT v_is_shared_store AND NOT v_store_preserved THEN
        v_scope_prefixes := v_scope_prefixes || jsonb_build_array(v_site.user_id::TEXT || '/' || v_exclusive_store_id::TEXT);
      END IF;

      INSERT INTO public.website_deletion_storage_cleanups (
        website_id,
        audit_log_id,
        admin_id,
        owner_user_id,
        deleted_store_id,
        preserved_store_id,
        is_shared_store,
        store_preserved,
        store_preservation_reasons,
        subdomain,
        business_name,
        cleanup_scope_prefixes,
        cleanup_object_paths,
        preserved_reference_paths,
        manual_review_paths,
        manual_review_required,
        deleted_product_ids,
        cleanup_status
      ) VALUES (
        p_website_id,
        v_audit_id,
        p_admin_id,
        v_site.user_id,
        v_exclusive_store_id,
        CASE WHEN v_exclusive_store_id IS NULL THEN v_locked_store_id ELSE NULL END,
        v_is_shared_store,
        v_store_preserved,
        pg_catalog.to_jsonb(COALESCE(v_store_preserve_reasons, ARRAY[]::TEXT[])),
        v_site_subdomain,
        v_site.business_name,
        v_scope_prefixes,
        v_cleanup_object_paths,
        v_preserved_reference_paths,
        v_manual_review_paths,
        v_manual_review_required,
        pg_catalog.to_jsonb(COALESCE(v_exclusive_product_ids, ARRAY[]::UUID[])),
        v_initial_cleanup_status
      )
      RETURNING id INTO v_cleanup_job_id;

      -- Immediately reserve candidate Storage paths in the exact same atomic transaction
      -- as website deletion so any concurrent writer referencing a path afterwards triggers
      -- referenced_aborted BEFORE Storage DELETE executes.
      IF pg_catalog.jsonb_array_length(v_cleanup_object_paths) > 0 THEN
        INSERT INTO public.storage_deletion_reservations (
          object_path,
          object_path_lower,
          website_id,
          owner_user_id,
          store_id,
          store_preserved,
          status,
          reserved_at,
          expires_at,
          updated_at
        )
        SELECT
          cand,
          pg_catalog.lower(cand),
          p_website_id,
          v_site.user_id,
          v_locked_store_id,
          (v_exclusive_store_id IS NULL),
          'reserved',
          NOW(),
          NOW() + INTERVAL '15 minutes',
          NOW()
        FROM pg_catalog.jsonb_array_elements_text(v_cleanup_object_paths) AS cand
        ON CONFLICT (object_path_lower) DO UPDATE
        SET
          object_path = EXCLUDED.object_path,
          website_id = EXCLUDED.website_id,
          owner_user_id = EXCLUDED.owner_user_id,
          store_id = EXCLUDED.store_id,
          store_preserved = EXCLUDED.store_preserved,
          status = CASE
            WHEN public.storage_deletion_reservations.status = 'referenced_aborted'
              THEN 'referenced_aborted'
            ELSE 'reserved'
          END,
          reserved_at = NOW(),
          expires_at = NOW() + INTERVAL '15 minutes',
          updated_at = NOW();
      END IF;
    END IF;

    RETURN jsonb_build_object(
      'success', true,
      'code', 'DELETED',
      'message', CASE
        WHEN v_exclusive_store_id IS NOT NULL THEN
          'Website and all exclusively associated store business data were permanently deleted.'
        ELSE
          'Website and exclusively associated website products/assets were permanently deleted; shared or merchant dashboard store records were preserved.'
      END,
      'deletedWebsiteId', p_website_id,
      'deletedStoreId', v_exclusive_store_id,
      'preservedStoreId', CASE WHEN v_exclusive_store_id IS NULL THEN v_locked_store_id ELSE NULL END,
      'isSharedStore', v_is_shared_store,
      'storePreserved', v_store_preserved,
      'storePreservationReasons', pg_catalog.to_jsonb(COALESCE(v_store_preserve_reasons, ARRAY[]::TEXT[])),
      'deletedProductIds', pg_catalog.to_jsonb(COALESCE(v_exclusive_product_ids, ARRAY[]::UUID[])),
      'preservedSharedProductIds', pg_catalog.to_jsonb(COALESCE(v_preserved_shared_product_ids, ARRAY[]::UUID[])),
      'deletedProductImageUrls', v_deleted_product_image_urls,
      'cleanupObjectPaths', v_cleanup_object_paths,
      'preservedReferencedObjectPaths', v_preserved_reference_paths,
      'manualReviewObjectPaths', v_manual_review_paths,
      'manualReviewRequired', v_manual_review_required,
      'deletedSubdomain', v_site_subdomain,
      'ownerUserId', v_site.user_id,
      'storageCleanupJobId', v_cleanup_job_id,
      'cleanupScopePrefixes', v_scope_prefixes,
      'deletedCounts', jsonb_build_object(
        'products', v_deleted_products,
        'inventoryMovements', v_deleted_inventory,
        'customers', v_deleted_customers,
        'orders', v_deleted_orders,
        'storeMembers', v_deleted_members
      ),
      'auditLogId', v_audit_id
    );
  EXCEPTION
    WHEN deadlock_detected OR lock_not_available THEN
      RETURN jsonb_build_object(
        'success', false,
        'code', 'CONCURRENT_MODIFICATION_RETRY',
        'message', 'Website deletion conflicted with a concurrent database operation and was safely rolled back. Please retry.'
      );
  END;
END;
$$;

-- Statement 5: Owner alignment scoped strictly to public.admin_permanently_delete_website(uuid, uuid, text, text)
DO $owner_align$
DECLARE
  v_pr_owner_oid OID;
  v_pr_owner NAME;
  v_fn_oid OID;
  v_fn_owner_oid OID;
BEGIN
  SELECT c.relowner, r.rolname
  INTO v_pr_owner_oid, v_pr_owner
  FROM pg_catalog.pg_class c
  JOIN pg_catalog.pg_roles r ON r.oid = c.relowner
  WHERE c.oid = pg_catalog.to_regclass('public.payment_requests');

  v_fn_oid := pg_catalog.to_regprocedure('public.admin_permanently_delete_website(uuid, uuid, text, text)');
  IF v_fn_oid IS NULL THEN
    RAISE EXCEPTION 'Owner alignment failed: public.admin_permanently_delete_website(uuid, uuid, text, text) not found.';
  END IF;

  SELECT p.proowner INTO v_fn_owner_oid
  FROM pg_catalog.pg_proc p
  WHERE p.oid = v_fn_oid;

  IF v_fn_owner_oid IS DISTINCT FROM v_pr_owner_oid THEN
    EXECUTE pg_catalog.format(
      'ALTER FUNCTION public.admin_permanently_delete_website(uuid, uuid, text, text) OWNER TO %I',
      v_pr_owner
    );
  END IF;
END $owner_align$;

-- Statements 6-8: Privilege hardening (service_role-only EXECUTE)
REVOKE ALL ON FUNCTION public.admin_permanently_delete_website(UUID, UUID, TEXT, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_permanently_delete_website(UUID, UUID, TEXT, TEXT) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_permanently_delete_website(UUID, UUID, TEXT, TEXT) TO service_role;

-- Statement 9: In-transaction post-change invariant assertions (no RPC invocation)
DO $post_assert$
DECLARE
  c_sha_reconciled CONSTANT TEXT := '2ca3ddf18137e2948aafdd52d999f003c45c8ad31af6422894db6bc4858b0220';
  v_oid OID;
  v_pr_owner_oid OID;
  v_owner_oid OID;
  v_secdef BOOLEAN;
  v_vol "char";
  v_lang NAME;
  v_ret TEXT;
  v_retset BOOLEAN;
  v_pronargs SMALLINT;
  v_pronargdefaults SMALLINT;
  v_defaults_expr TEXT;
  v_argnames TEXT[];
  v_argmodes "char"[];
  v_proconfig TEXT[];
  v_proacl ACLITEM[];
  v_norm_body TEXT;
  v_body_ws TEXT;
  v_body_lower TEXT;
  v_sha256 TEXT;
  v_total_cnt INTEGER;
  v_unexpected_exec TEXT;
  v_non_exec_privs TEXT;
  v_pos_lock INTEGER;
  v_pos_find INTEGER;
  v_pos_ref_branch INTEGER;
  v_pos_general INTEGER;
BEGIN
  SELECT c.relowner INTO v_pr_owner_oid
  FROM pg_catalog.pg_class c
  WHERE c.oid = pg_catalog.to_regclass('public.payment_requests');

  SELECT COUNT(*)::integer INTO v_total_cnt
  FROM pg_catalog.pg_proc p
  JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname NOT IN ('pg_catalog', 'information_schema')
    AND p.proname = 'admin_permanently_delete_website';

  IF v_total_cnt <> 1 THEN
    RAISE EXCEPTION 'Invariant failed: expected 1 overload of admin_permanently_delete_website, found %.', v_total_cnt;
  END IF;

  v_oid := pg_catalog.to_regprocedure('public.admin_permanently_delete_website(uuid, uuid, text, text)');
  IF v_oid IS NULL THEN
    RAISE EXCEPTION 'Invariant failed: public.admin_permanently_delete_website(uuid, uuid, text, text) missing after replace.';
  END IF;

  SELECT
    p.proowner,
    p.prosecdef,
    p.provolatile,
    l.lanname,
    pg_catalog.format_type(p.prorettype, NULL),
    p.proretset,
    p.pronargs,
    p.pronargdefaults,
    pg_catalog.pg_get_expr(p.proargdefaults, 0::oid),
    p.proargnames,
    p.proargmodes,
    p.proconfig,
    p.proacl,
    pg_catalog.btrim(
      pg_catalog.replace(pg_catalog.replace(COALESCE(p.prosrc, ''), E'\r\n', E'\n'), E'\r', E'\n'),
      E' \t\r\n'
    )
  INTO
    v_owner_oid,
    v_secdef,
    v_vol,
    v_lang,
    v_ret,
    v_retset,
    v_pronargs,
    v_pronargdefaults,
    v_defaults_expr,
    v_argnames,
    v_argmodes,
    v_proconfig,
    v_proacl,
    v_norm_body
  FROM pg_catalog.pg_proc p
  JOIN pg_catalog.pg_language l ON l.oid = p.prolang
  WHERE p.oid = v_oid;

  IF v_ret IS DISTINCT FROM 'jsonb' OR v_retset IS TRUE THEN
    RAISE EXCEPTION 'Invariant failed: unexpected return type % (retset=%).', COALESCE(v_ret, 'NULL'), v_retset;
  END IF;

  IF v_vol IS DISTINCT FROM 'v'::"char" OR v_lang IS DISTINCT FROM 'plpgsql'::name THEN
    RAISE EXCEPTION 'Invariant failed: expected VOLATILE plpgsql, found vol=% lang=%.', v_vol::text, v_lang::text;
  END IF;

  IF v_pronargs IS DISTINCT FROM 4::smallint
     OR v_pronargdefaults IS DISTINCT FROM 1::smallint
     OR v_defaults_expr IS DISTINCT FROM '''Permanent administrative deletion''::text'
     OR v_argmodes IS NOT NULL
     OR v_argnames IS DISTINCT FROM ARRAY['p_website_id', 'p_admin_id', 'p_confirm_subdomain', 'p_reason']::text[] THEN
    RAISE EXCEPTION 'Invariant failed: parameter signature/defaults/names mismatch after replace.';
  END IF;

  IF v_secdef IS NOT FALSE THEN
    RAISE EXCEPTION 'Invariant failed: public.admin_permanently_delete_website must be SECURITY INVOKER.';
  END IF;

  IF v_owner_oid IS DISTINCT FROM v_pr_owner_oid THEN
    RAISE EXCEPTION 'Invariant failed: function owner does not match public.payment_requests owner.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_catalog.unnest(COALESCE(v_proconfig, ARRAY[]::text[])) AS cfg
    WHERE cfg ~ E'^search_path=\\s*"?pg_catalog"?\\s*,\\s*"?public"?\\s*,\\s*"?pg_temp"?\\s*$'
  ) THEN
    RAISE EXCEPTION 'Invariant failed: pinned search_path does not match pg_catalog, public, pg_temp.';
  END IF;

  IF v_proacl IS NULL THEN
    RAISE EXCEPTION 'Invariant failed: proacl is NULL (PostgreSQL default grants EXECUTE to PUBLIC).';
  END IF;

  -- Strict pg_catalog.aclexplode(proacl) allowlist: owner + service_role EXECUTE only.
  IF EXISTS (
    SELECT 1
    FROM pg_catalog.aclexplode(v_proacl) AS a
    WHERE a.grantee = 0::oid AND a.privilege_type = 'EXECUTE'
  ) THEN
    RAISE EXCEPTION 'Invariant failed: PUBLIC still holds EXECUTE privilege (proacl=%).', v_proacl::text;
  END IF;

  IF pg_catalog.has_function_privilege('anon'::name, v_oid, 'EXECUTE')
     OR pg_catalog.has_function_privilege('authenticated'::name, v_oid, 'EXECUTE') THEN
    RAISE EXCEPTION 'Invariant failed: anon or authenticated still holds EXECUTE privilege (proacl=%).', v_proacl::text;
  END IF;

  IF NOT pg_catalog.has_function_privilege('service_role'::name, v_oid, 'EXECUTE') THEN
    RAISE EXCEPTION 'Invariant failed: service_role does not hold EXECUTE privilege (proacl=%).', v_proacl::text;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_catalog.aclexplode(v_proacl) AS a
    JOIN pg_catalog.pg_roles r ON r.oid = a.grantee
    WHERE r.rolname = 'service_role'
      AND a.privilege_type = 'EXECUTE'
  ) THEN
    RAISE EXCEPTION 'Invariant failed: service_role lacks an explicit EXECUTE entry in proacl (%).', v_proacl::text;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_catalog.aclexplode(v_proacl) AS a
    WHERE a.grantee = v_owner_oid
      AND a.privilege_type = 'EXECUTE'
  ) THEN
    RAISE EXCEPTION 'Invariant failed: function owner lacks an explicit EXECUTE entry in proacl (%).', v_proacl::text;
  END IF;

  SELECT pg_catalog.string_agg(
    pg_catalog.format(
      '%s:%s:%s%s',
      CASE WHEN a.grantee = 0::oid THEN 'PUBLIC' ELSE COALESCE(r.rolname::text, 'oid:' || a.grantee::bigint::text) END,
      a.privilege_type,
      pg_catalog.pg_get_userbyid(a.grantor)::text,
      CASE WHEN a.is_grantable THEN ' [GRANTABLE]' ELSE '' END
    ),
    ', ' ORDER BY
      CASE WHEN a.grantee = 0::oid THEN 'PUBLIC' ELSE COALESCE(r.rolname::text, 'oid:' || a.grantee::bigint::text) END COLLATE "C",
      a.privilege_type COLLATE "C"
  )
  INTO v_unexpected_exec
  FROM pg_catalog.aclexplode(v_proacl) AS a
  LEFT JOIN pg_catalog.pg_roles r ON r.oid = a.grantee
  WHERE a.grantee <> v_owner_oid
    AND r.rolname IS DISTINCT FROM 'service_role';

  IF v_unexpected_exec IS NOT NULL THEN
    RAISE EXCEPTION 'Invariant failed: unexpected grantee(s) retain ACL entry: [%]. Only owner and service_role are allowed (proacl=%).', v_unexpected_exec, v_proacl::text;
  END IF;

  SELECT pg_catalog.string_agg(
    pg_catalog.format(
      '%s:%s',
      CASE WHEN a.grantee = 0::oid THEN 'PUBLIC' ELSE COALESCE(r.rolname::text, 'oid:' || a.grantee::bigint::text) END,
      a.privilege_type
    ),
    ', ' ORDER BY a.privilege_type COLLATE "C"
  )
  INTO v_non_exec_privs
  FROM pg_catalog.aclexplode(v_proacl) AS a
  LEFT JOIN pg_catalog.pg_roles r ON r.oid = a.grantee
  WHERE a.privilege_type <> 'EXECUTE';

  IF v_non_exec_privs IS NOT NULL THEN
    RAISE EXCEPTION 'Invariant failed: unexpected non-EXECUTE privilege(s): [%]. (proacl=%).', v_non_exec_privs, v_proacl::text;
  END IF;

  IF EXISTS (SELECT 1 FROM pg_catalog.aclexplode(v_proacl) AS a WHERE a.is_grantable IS TRUE) THEN
    RAISE EXCEPTION 'Invariant failed: WITH GRANT OPTION is present in proacl (%).', v_proacl::text;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_catalog.aclexplode(v_proacl) AS a
    WHERE a.grantor <> v_owner_oid
      AND pg_catalog.pg_get_userbyid(a.grantor)::text <> 'postgres'
  ) THEN
    RAISE EXCEPTION 'Invariant failed: unexpected non-owner grantor in proacl (%).', v_proacl::text;
  END IF;

  -- Exact normalized body digest & behavioral markers
  v_sha256 := pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(v_norm_body, 'UTF8')), 'hex');
  IF v_sha256 <> c_sha_reconciled THEN
    RAISE EXCEPTION 'Invariant failed: normalized body SHA-256 mismatch (got %, expected %).', v_sha256, c_sha_reconciled;
  END IF;

  v_body_ws := pg_catalog.regexp_replace(
    pg_catalog.regexp_replace(
      pg_catalog.regexp_replace(v_norm_body, E'/\\*.*?\\*/', ' ', 'gs'),
      E'--[^\n]*',
      ' ',
      'g'
    ),
    E'\\s+',
    ' ',
    'g'
  );
  v_body_lower := pg_catalog.lower(v_body_ws);

  v_pos_lock := pg_catalog.strpos(v_body_lower, '''storage_path:''');
  v_pos_find := pg_catalog.strpos(v_body_lower, 'public.find_surviving_website_asset_references');
  IF v_pos_lock = 0 OR v_pos_find = 0 OR v_pos_lock >= v_pos_find THEN
    RAISE EXCEPTION 'Invariant failed: storage_path advisory lock must precede find_surviving_website_asset_references.';
  END IF;

  v_pos_ref_branch := pg_catalog.strpos(v_body_lower, 'if v_rel_lower = any');
  v_pos_general := pg_catalog.strpos(v_body_lower, '''/general/''');
  IF v_pos_ref_branch = 0 OR v_pos_general = 0 OR v_pos_general <= v_pos_ref_branch THEN
    RAISE EXCEPTION 'Invariant failed: /general/ eligibility must follow v_referenced_paths_lower preservation check.';
  END IF;

  IF v_body_lower ~ 'v_scope_prefixes[^;]*general' THEN
    RAISE EXCEPTION 'Invariant failed: general/ prefix must never be added to v_scope_prefixes.';
  END IF;

  IF NOT (v_body_lower ~ 'v_site\.user_id is not null and v_rel_lower like \(pg_catalog\.lower\(v_site\.user_id::text \|\| ''/general/''\) \|\| ''%''\)') THEN
    RAISE EXCEPTION 'Invariant failed: /general/ eligibility guard missing or malformed.';
  END IF;

  IF NOT (v_body_lower ~ 'if v_site\.user_id is not null then v_scope_prefixes')
     OR (v_body_lower ~ 'or v_manual_review_required')
     OR NOT (v_body_lower ~ 'on conflict \(object_path_lower\) do update')
     OR NOT (v_body_lower ~ 'status = ''referenced_aborted'' then ''referenced_aborted'' else ''reserved''')
     OR (v_body_lower ~ 'status in \([^)]*''manual_review''') THEN
    RAISE EXCEPTION 'Invariant failed: preserved staging CSV cleanup-job or reservation upsert logic altered.';
  END IF;

  IF NOT (v_body_lower ~ 'public\.is_verified_platform_admin\(p_admin_id\)')
     OR NOT (v_body_lower ~ 'v_manual_review_paths')
     OR NOT (v_body_lower ~ 'current_user = ''service_role''') THEN
    RAISE EXCEPTION 'Invariant failed: core security/manual-review marker missing.';
  END IF;
END $post_assert$;

-- Statement 10: Refresh PostgREST schema cache
NOTIFY pgrst, 'reload schema';

-- Statement 11: Commit transaction
COMMIT;
