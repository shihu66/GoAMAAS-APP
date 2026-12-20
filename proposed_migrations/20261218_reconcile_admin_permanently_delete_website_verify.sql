-- GoAMAAS Read-Only Post-Reconciliation Verification:
--   public.admin_permanently_delete_website(uuid, uuid, text, text)
--
-- TARGET ENVIRONMENT:
--   Supabase STAGING project ONLY: umiheyukaddfaupsyooh
--   Note: On Supabase, current_database() is 'postgres' on every project.
--   Confirm the project ref 'umiheyukaddfaupsyooh' in the Dashboard URL/header.
--
-- PROPERTIES:
--   - Strictly read-only: single WITH ... SELECT statement querying pg_catalog ONLY.
--   - Zero mutations, zero DDL/DML, zero RPC invocation, zero raw function source dump.
--   - Missing-object safe (never throws if a role, table, or function is absent).
--   - Run after executing proposed_migrations/20261218_reconcile_admin_permanently_delete_website.sql.
--   - Confirm V99 = PASS, and manually compare V16 against saved PRE12 and V17 against saved PRE13.
--
-- REFERENCE NORMALIZED prosrc SHA-256 DIGESTS (CRLF/CR->LF, btrim whitespace, UTF-8):
--   - Expected reconciled: 2ca3ddf18137e2948aafdd52d999f003c45c8ad31af6422894db6bc4858b0220
--   - Old staging CSV:     d130afb33c3b5133d6b7b7b97f04b2dc75c30849604017eb77d616d8e3516654
--   - Outdated 20261123:   1121ee7f74b865fa1ab66cf65daf12567c00ca72911b0f2789de2e9c3e309f16
--   - Outdated 20261130:   6548c3d0986e5d6aaa19d3e5842da7e8b42d11f44e582d1f5840cfd84e89cb4d
WITH constants AS (
  SELECT
    '2ca3ddf18137e2948aafdd52d999f003c45c8ad31af6422894db6bc4858b0220'::text AS sha_reconciled,
    'd130afb33c3b5133d6b7b7b97f04b2dc75c30849604017eb77d616d8e3516654'::text AS sha_csv_baseline,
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
    pg_catalog.lower(
      pg_catalog.regexp_replace(
        pg_catalog.regexp_replace(
          pg_catalog.regexp_replace(fa.norm_body, E'/\\*.*?\\*/', ' ', 'gs'),
          E'--[^\n]*',
          ' ',
          'g'
        ),
        E'\\s+',
        ' ',
        'g'
      )
    ) AS body_lower,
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
    CASE WHEN rf.has_anon THEN pg_catalog.has_function_privilege('anon'::name, fa.oid, 'EXECUTE') ELSE true END AS exec_anon,
    CASE WHEN rf.has_auth THEN pg_catalog.has_function_privilege('authenticated'::name, fa.oid, 'EXECUTE') ELSE true END AS exec_auth,
    CASE WHEN rf.has_svc THEN pg_catalog.has_function_privilege('service_role'::name, fa.oid, 'EXECUTE') ELSE false END AS exec_svc,
    CASE
      WHEN fa.proacl IS NULL THEN false
      ELSE EXISTS (
        SELECT 1
        FROM pg_catalog.aclexplode(fa.proacl) AS a
        WHERE a.grantee = fa.proowner
          AND a.privilege_type = 'EXECUTE'
      )
    END AS owner_acl_exec,
    CASE
      WHEN fa.proacl IS NULL THEN false
      ELSE EXISTS (
        SELECT 1
        FROM pg_catalog.aclexplode(fa.proacl) AS a
        JOIN pg_catalog.pg_roles r ON r.oid = a.grantee
        WHERE r.rolname = 'service_role'
          AND a.privilege_type = 'EXECUTE'
      )
    END AS svc_acl_exec,
    CASE
      WHEN fa.proacl IS NULL THEN -1
      ELSE (
        SELECT COUNT(*)::integer
        FROM pg_catalog.aclexplode(fa.proacl) AS a
        LEFT JOIN pg_catalog.pg_roles r ON r.oid = a.grantee
        WHERE a.grantee <> fa.proowner
          AND r.rolname IS DISTINCT FROM 'service_role'
      )
    END AS unexpected_exec_cnt,
    CASE
      WHEN fa.proacl IS NULL THEN 'NULL_PROACL'
      ELSE COALESCE(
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
          FROM pg_catalog.aclexplode(fa.proacl) AS a
          LEFT JOIN pg_catalog.pg_roles r ON r.oid = a.grantee
          WHERE a.grantee <> fa.proowner
            AND r.rolname IS DISTINCT FROM 'service_role'
        ),
        'none'
      )
    END AS unexpected_exec_grantees,
    CASE
      WHEN fa.proacl IS NULL THEN -1
      ELSE (
        SELECT COUNT(*)::integer
        FROM pg_catalog.aclexplode(fa.proacl) AS a
        WHERE a.privilege_type <> 'EXECUTE'
      )
    END AS non_exec_priv_cnt,
    CASE
      WHEN fa.proacl IS NULL THEN true
      ELSE EXISTS (SELECT 1 FROM pg_catalog.aclexplode(fa.proacl) AS a WHERE a.is_grantable IS TRUE)
    END AS has_grant_option,
    CASE
      WHEN fa.proacl IS NULL THEN true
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
  WHERE fa.schema_name = 'public'
    AND fa.arg_types = 'uuid, uuid, text, text'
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
    c.sha_reconciled,
    c.sha_csv_baseline,
    c.sha_nov23,
    c.sha_nov30,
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
    (SELECT ft.proowner FROM fn_target ft LIMIT 1) AS owner_oid,
    COALESCE((SELECT ft.owner_role FROM fn_target ft LIMIT 1), 'missing') AS owner_role,
    COALESCE((SELECT ft.body_sha256 FROM fn_target ft LIMIT 1), 'missing') AS body_sha256,
    COALESCE((SELECT ft.body_chars FROM fn_target ft LIMIT 1), 0) AS body_chars,
    COALESCE((SELECT ft.body_lower FROM fn_target ft LIMIT 1), '') AS body_lower,
    COALESCE((SELECT ft.proacl IS NULL FROM fn_target ft LIMIT 1), true) AS proacl_is_null,
    COALESCE((SELECT ft.exec_public FROM fn_target ft LIMIT 1), true) AS exec_public,
    COALESCE((SELECT ft.exec_anon FROM fn_target ft LIMIT 1), true) AS exec_anon,
    COALESCE((SELECT ft.exec_auth FROM fn_target ft LIMIT 1), true) AS exec_auth,
    COALESCE((SELECT ft.exec_svc FROM fn_target ft LIMIT 1), false) AS exec_svc,
    COALESCE((SELECT ft.owner_acl_exec FROM fn_target ft LIMIT 1), false) AS owner_acl_exec,
    COALESCE((SELECT ft.svc_acl_exec FROM fn_target ft LIMIT 1), false) AS svc_acl_exec,
    COALESCE((SELECT ft.unexpected_exec_cnt FROM fn_target ft LIMIT 1), -1) AS unexpected_exec_cnt,
    COALESCE((SELECT ft.unexpected_exec_grantees FROM fn_target ft LIMIT 1), 'missing') AS unexpected_exec_grantees,
    COALESCE((SELECT ft.non_exec_priv_cnt FROM fn_target ft LIMIT 1), -1) AS non_exec_priv_cnt,
    COALESCE((SELECT ft.has_grant_option FROM fn_target ft LIMIT 1), true) AS has_grant_option,
    COALESCE((SELECT ft.has_unexpected_grantor FROM fn_target ft LIMIT 1), true) AS has_unexpected_grantor,
    COALESCE((SELECT ft.acl_summary FROM fn_target ft LIMIT 1), 'missing') AS acl_summary,
    CASE
      WHEN NOT EXISTS (SELECT 1 FROM fn_target) THEN 'MISSING'
      WHEN (SELECT ft.body_sha256 FROM fn_target ft LIMIT 1) = c.sha_reconciled THEN 'EXACT_RECONCILED'
      WHEN (SELECT ft.body_sha256 FROM fn_target ft LIMIT 1) = c.sha_csv_baseline THEN 'OLD_STAGING_CSV'
      WHEN (SELECT ft.body_sha256 FROM fn_target ft LIMIT 1) = c.sha_nov23 THEN 'OUTDATED_20261123'
      WHEN (SELECT ft.body_sha256 FROM fn_target ft LIMIT 1) = c.sha_nov30 THEN 'OUTDATED_20261130'
      ELSE 'OTHER'
    END AS body_label
  FROM constants c
  CROSS JOIN role_flags rf
  CROSS JOIN pr_meta pm
),
scored AS (
  SELECT
    'V01'::text AS check_id,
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
    'current_database() is postgres on all Supabase projects; verify umiheyukaddfaupsyooh in the Dashboard URL/header.'::text AS notes
  FROM metrics m
  UNION ALL
  SELECT
    'V02',
    'OVERLOADS_PUBLIC',
    CASE WHEN m.target_exists AND m.pub_overloads = 1 THEN 'PASS' ELSE 'FAIL' END,
    pg_catalog.format('target_exists=%s, public_overloads=%s', m.target_exists, m.pub_overloads),
    'target_exists=true, public_overloads=1',
    'Ensures a single public.admin_permanently_delete_website(uuid, uuid, text, text) overload.'
  FROM metrics m
  UNION ALL
  SELECT
    'V03',
    'OVERLOADS_OTHER',
    CASE WHEN m.other_schema_overloads = 0 THEN 'PASS' ELSE 'FAIL' END,
    pg_catalog.format('other_schema_overloads=%s', m.other_schema_overloads),
    'other_schema_overloads=0',
    'Ensures no shadow overload exists outside schema public.'
  FROM metrics m
  UNION ALL
  SELECT
    'V04',
    'SIGNATURE',
    CASE
      WHEN m.target_exists
       AND m.arg_types = 'uuid, uuid, text, text'
       AND m.pronargs = 4
       AND m.pronargdefaults = 1
       AND m.arg_defaults_expr = '''Permanent administrative deletion''::text'
       AND m.proargmodes IS NULL
       AND m.proargnames = ARRAY['p_website_id', 'p_admin_id', 'p_confirm_subdomain', 'p_reason']::text[]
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
    'Matches exact RPC contract expected by api/admin-website-action.ts.'
  FROM metrics m
  UNION ALL
  SELECT
    'V05',
    'SECURITY_MODE',
    CASE WHEN m.target_exists AND m.prosecdef IS FALSE THEN 'PASS' ELSE 'FAIL' END,
    CASE
      WHEN NOT m.target_exists THEN 'missing'
      ELSE pg_catalog.format('prosecdef=%s (%s)', m.prosecdef, CASE WHEN m.prosecdef THEN 'SECURITY DEFINER' ELSE 'SECURITY INVOKER' END)
    END,
    'prosecdef=false (SECURITY INVOKER)',
    'Preserves SECURITY INVOKER execution mode.'
  FROM metrics m
  UNION ALL
  SELECT
    'V06',
    'SEARCH_PATH',
    CASE WHEN m.target_exists AND m.sp_ok IS TRUE THEN 'PASS' ELSE 'FAIL' END,
    CASE WHEN NOT m.target_exists THEN 'missing' ELSE pg_catalog.format('search_path_pinned=%s', m.sp_ok) END,
    'search_path=pg_catalog, public, pg_temp',
    'Prevents search_path hijacking.'
  FROM metrics m
  UNION ALL
  SELECT
    'V07',
    'OWNER',
    CASE
      WHEN m.target_exists
       AND m.has_pr
       AND m.owner_oid IS NOT DISTINCT FROM m.pr_owner_oid
       AND m.owner_role NOT IN ('missing', 'anon', 'authenticated', 'service_role')
      THEN 'PASS'
      ELSE 'FAIL'
    END,
    pg_catalog.format('fn_owner=%s, payment_requests_owner=%s', m.owner_role, m.pr_owner),
    'fn_owner = payment_requests_owner (non-client, non-service role)',
    'Matches Section 9 canonical owner alignment.'
  FROM metrics m
  UNION ALL
  SELECT
    'V08',
    'ACL_NO_CLIENT',
    CASE
      WHEN m.target_exists
       AND m.has_anon
       AND m.has_auth
       AND m.proacl_is_null IS FALSE
       AND m.exec_public IS FALSE
       AND m.exec_anon IS FALSE
       AND m.exec_auth IS FALSE
      THEN 'PASS'
      ELSE 'FAIL'
    END,
    pg_catalog.format(
      'proacl_null=%s, has_anon=%s, has_auth=%s, pub=%s, anon=%s, auth=%s',
      m.proacl_is_null, m.has_anon, m.has_auth, m.exec_public, m.exec_anon, m.exec_auth
    ),
    'proacl_null=false, pub=false, anon=false, auth=false',
    'PUBLIC, anon, and authenticated must have zero EXECUTE access.'
  FROM metrics m
  UNION ALL
  SELECT
    'V09',
    'ACL_SERVICE_ROLE',
    CASE WHEN m.target_exists AND m.has_svc AND m.exec_svc IS TRUE AND m.svc_acl_exec IS TRUE THEN 'PASS' ELSE 'FAIL' END,
    pg_catalog.format('has_svc=%s, has_fn_priv=%s, explicit_acl_exec=%s', m.has_svc, m.exec_svc, m.svc_acl_exec),
    'has_svc=true, has_fn_priv=true, explicit_acl_exec=true',
    'service_role must retain explicit EXECUTE privilege.'
  FROM metrics m
  UNION ALL
  SELECT
    'V10',
    'ACL_ALLOWLIST',
    CASE
      WHEN m.target_exists
       AND m.proacl_is_null IS FALSE
       AND m.owner_acl_exec IS TRUE
       AND m.svc_acl_exec IS TRUE
       AND m.unexpected_exec_cnt = 0
       AND m.non_exec_priv_cnt = 0
       AND m.has_grant_option IS FALSE
       AND m.has_unexpected_grantor IS FALSE
      THEN 'PASS'
      ELSE 'FAIL'
    END,
    pg_catalog.format(
      'owner_exec=%s, svc_exec=%s, unexpected=%s [%s], non_exec=%s, grantable=%s, bad_grantor=%s | acl=[%s]',
      m.owner_acl_exec,
      m.svc_acl_exec,
      m.unexpected_exec_cnt,
      m.unexpected_exec_grantees,
      m.non_exec_priv_cnt,
      m.has_grant_option,
      m.has_unexpected_grantor,
      m.acl_summary
    ),
    'owner_exec=true, svc_exec=true, unexpected=0, non_exec=0, grantable=false, bad_grantor=false',
    'Strict pg_catalog.aclexplode(proacl) allowlist: only owner and service_role may hold EXECUTE.'
  FROM metrics m
  UNION ALL
  SELECT
    'V11',
    'BODY_DIGEST',
    CASE WHEN m.body_sha256 = m.sha_reconciled THEN 'PASS' ELSE 'FAIL' END,
    pg_catalog.format('label=%s, chars=%s, sha256=%s', m.body_label, m.body_chars, m.body_sha256),
    pg_catalog.format('EXACT_RECONCILED (%s)', m.sha_reconciled),
    'Normalized prosrc must match the exact reconciled staging definition (not old CSV, 20261123, or 20261130).'
  FROM metrics m
  UNION ALL
  SELECT
    'V12',
    'MARKER_LOCKS',
    CASE
      WHEN m.target_exists
       AND m.body_lower ~ 'array_agg\(p_cand order by pg_catalog\.lower\(p_cand\), p_cand\)'
       AND m.body_lower ~ 'for v_rel_lower in select distinct pg_catalog\.lower\(p\) as pl from pg_catalog\.unnest\(v_all_candidate_paths\) as p order by pl loop perform pg_catalog\.pg_advisory_xact_lock\( pg_catalog\.hashtextextended\(''storage_path:'' \|\| v_rel_lower, 0\) \); end loop'
       AND pg_catalog.strpos(m.body_lower, '''storage_path:''') > 0
       AND pg_catalog.strpos(m.body_lower, 'public.find_surviving_website_asset_references') > pg_catalog.strpos(m.body_lower, '''storage_path:''')
      THEN 'PASS'
      ELSE 'FAIL'
    END,
    pg_catalog.format(
      'sorted=%s, lock_loop=%s, lock_pos=%s, find_pos=%s',
      (m.body_lower ~ 'array_agg\(p_cand order by pg_catalog\.lower\(p_cand\), p_cand\)'),
      (m.body_lower ~ 'for v_rel_lower in select distinct pg_catalog\.lower\(p\) as pl from pg_catalog\.unnest\(v_all_candidate_paths\) as p order by pl loop perform pg_catalog\.pg_advisory_xact_lock\( pg_catalog\.hashtextextended\(''storage_path:'' \|\| v_rel_lower, 0\) \); end loop'),
      pg_catalog.strpos(m.body_lower, '''storage_path:'''),
      pg_catalog.strpos(m.body_lower, 'public.find_surviving_website_asset_references')
    ),
    'sorted=true, lock_loop=true, 0 < lock_pos < find_pos',
    'Deterministic candidate sort and ordered storage_path: transaction advisory locks precede global reference check.'
  FROM metrics m
  UNION ALL
  SELECT
    'V13',
    'MARKER_GENERAL',
    CASE
      WHEN m.target_exists
       AND m.body_lower ~ 'v_site\.user_id is not null and v_rel_lower like \(pg_catalog\.lower\(v_site\.user_id::text \|\| ''/general/''\) \|\| ''%''\)'
       AND pg_catalog.strpos(m.body_lower, 'if v_rel_lower = any') > 0
       AND pg_catalog.strpos(m.body_lower, '''/general/''') > pg_catalog.strpos(m.body_lower, 'if v_rel_lower = any')
       AND NOT (m.body_lower ~ 'v_scope_prefixes[^;]*general')
      THEN 'PASS'
      ELSE 'FAIL'
    END,
    pg_catalog.format(
      'general_clause=%s, ref_pos=%s, general_pos=%s, in_scope_prefixes=%s',
      (m.body_lower ~ 'v_site\.user_id is not null and v_rel_lower like \(pg_catalog\.lower\(v_site\.user_id::text \|\| ''/general/''\) \|\| ''%''\)'),
      pg_catalog.strpos(m.body_lower, 'if v_rel_lower = any'),
      pg_catalog.strpos(m.body_lower, '''/general/'''),
      (m.body_lower ~ 'v_scope_prefixes[^;]*general')
    ),
    'general_clause=true, general_pos > ref_pos > 0, in_scope_prefixes=false',
    'Owner-scoped /general/ paths are eligible only after surviving-reference exclusion and are never recursively swept.'
  FROM metrics m
  UNION ALL
  SELECT
    'V14',
    'MARKER_SECURITY',
    CASE
      WHEN m.target_exists
       AND m.body_lower ~ 'v_active_role in \(''authenticated'', ''anon''\)'
       AND m.body_lower ~ 'current_user = ''service_role'''
       AND m.body_lower ~ 'public\.is_verified_platform_admin\(p_admin_id\)'
       AND m.body_lower ~ '''website_cleanup:'''
       AND m.body_lower ~ 'for update'
       AND m.body_lower ~ 'subdomain_confirmation_mismatch'
       AND m.body_lower ~ 'ambiguous_null_store_products'
       AND m.body_lower ~ 'concurrent_modification_retry'
       AND m.body_lower ~ 'update public\.products set website_id = null where id = any\(v_preserved_shared_product_ids\)'
       AND m.body_lower ~ 'delete from public\.products where id = any\(v_exclusive_product_ids\)'
       AND NOT (m.body_lower ~ 'delete from (public\.)?products where website_id =')
       AND m.body_lower ~ 'public\.find_surviving_website_asset_references'
       AND m.body_lower ~ 'v_manual_review_paths'
      THEN 'PASS'
      ELSE 'FAIL'
    END,
    pg_catalog.format(
      'client_deny=%s, svc=%s, admin=%s, site_lock=%s, for_upd=%s, confirm=%s, ambig=%s, retry=%s, preserve_prod=%s, del_excl=%s, blind_del=%s, global_ref=%s, manual=%s',
      (m.body_lower ~ 'v_active_role in \(''authenticated'', ''anon''\)'),
      (m.body_lower ~ 'current_user = ''service_role'''),
      (m.body_lower ~ 'public\.is_verified_platform_admin\(p_admin_id\)'),
      (m.body_lower ~ '''website_cleanup:'''),
      (m.body_lower ~ 'for update'),
      (m.body_lower ~ 'subdomain_confirmation_mismatch'),
      (m.body_lower ~ 'ambiguous_null_store_products'),
      (m.body_lower ~ 'concurrent_modification_retry'),
      (m.body_lower ~ 'update public\.products set website_id = null where id = any\(v_preserved_shared_product_ids\)'),
      (m.body_lower ~ 'delete from public\.products where id = any\(v_exclusive_product_ids\)'),
      (m.body_lower ~ 'delete from (public\.)?products where website_id ='),
      (m.body_lower ~ 'public\.find_surviving_website_asset_references'),
      (m.body_lower ~ 'v_manual_review_paths')
    ),
    'All safety markers true; blind_del=false',
    'Confirms all caller, admin, concurrency, exclusivity, and global-reference protections remain intact.'
  FROM metrics m
  UNION ALL
  SELECT
    'V15',
    'MARKER_CSV_PRESERVED',
    CASE
      WHEN m.target_exists
       AND m.body_lower ~ 'if v_site\.user_id is not null then v_scope_prefixes'
       AND NOT (m.body_lower ~ 'if v_site\.user_id is not null or v_manual_review_required')
       AND m.body_lower ~ 'if pg_catalog\.jsonb_array_length\(v_cleanup_object_paths\) > 0 then insert into public\.storage_deletion_reservations'
       AND m.body_lower ~ 'on conflict \(object_path_lower\) do update'
       AND m.body_lower ~ 'when public\.storage_deletion_reservations\.status = ''referenced_aborted'' then ''referenced_aborted'' else ''reserved'''
       AND NOT (m.body_lower ~ 'status in \([^)]*''manual_review''')
       AND NOT (m.body_lower ~ 'status in \([^)]*''failed''')
      THEN 'PASS'
      ELSE 'FAIL'
    END,
    pg_catalog.format(
      'csv_job_gate=%s, has_or_manual=%s, csv_res_gate=%s, upsert=%s, ref_aborted_3state=%s, has_manual_state=%s, has_failed_state=%s',
      (m.body_lower ~ 'if v_site\.user_id is not null then v_scope_prefixes'),
      (m.body_lower ~ 'if v_site\.user_id is not null or v_manual_review_required'),
      (m.body_lower ~ 'if pg_catalog\.jsonb_array_length\(v_cleanup_object_paths\) > 0 then insert into public\.storage_deletion_reservations'),
      (m.body_lower ~ 'on conflict \(object_path_lower\) do update'),
      (m.body_lower ~ 'when public\.storage_deletion_reservations\.status = ''referenced_aborted'' then ''referenced_aborted'' else ''reserved'''),
      (m.body_lower ~ 'status in \([^)]*''manual_review'''),
      (m.body_lower ~ 'status in \([^)]*''failed''')
    ),
    'csv_job_gate=true, has_or_manual=false, csv_res_gate=true, upsert=true, ref_aborted_3state=true, has_manual_state=false, has_failed_state=false',
    'Confirms exact staging CSV cleanup-job gate and 3-state referenced_aborted reservation upsert were preserved verbatim.'
  FROM metrics m
  UNION ALL
  SELECT
    'V16',
    'SNAPSHOT_LEGACY',
    'INFO',
    ls.snapshot,
    'Must match saved PRE12 row identically',
    'MANUAL COMPARISON REQUIRED: Compare V16 against saved PRE12 to confirm public.admin_delete_subscribed_website(uuid) is unchanged.'
  FROM legacy_snap ls
  UNION ALL
  SELECT
    'V17',
    'SNAPSHOT_FK',
    'INFO',
    fs.snapshot,
    'Must match saved PRE13 row identically',
    'MANUAL COMPARISON REQUIRED: Compare V17 against saved PRE13 to confirm public.products.website_id FK is unchanged.'
  FROM fk_snap fs
)
SELECT check_id, category, status, observed, expected, notes
FROM scored
UNION ALL
SELECT
  'V99'::text AS check_id,
  'VERDICT'::text AS category,
  CASE
    WHEN (SELECT COUNT(*) FROM scored WHERE status = 'FAIL') = 0
     AND (SELECT COUNT(*) FROM scored WHERE status = 'PASS') = 14
     AND (SELECT m.unexpected_exec_cnt FROM metrics m) = 0
     AND (SELECT m.non_exec_priv_cnt FROM metrics m) = 0
     AND (SELECT m.body_sha256 = m.sha_reconciled FROM metrics m)
    THEN 'PASS'
    ELSE 'FAIL'
  END AS status,
  pg_catalog.format(
    'pass=%s, fail=%s, info=%s, body_label=%s, unexpected_acl=%s',
    (SELECT COUNT(*) FROM scored WHERE status = 'PASS'),
    (SELECT COUNT(*) FROM scored WHERE status = 'FAIL'),
    (SELECT COUNT(*) FROM scored WHERE status = 'INFO'),
    (SELECT m.body_label FROM metrics m),
    (SELECT m.unexpected_exec_cnt FROM metrics m)
  ) AS observed,
  'pass=14, fail=0, body_label=EXACT_RECONCILED, unexpected_acl=0'::text AS expected,
  'Also manually compare V16 vs saved PRE12 and V17 vs saved PRE13. Note: 20261217 audit check A09 compares against 20261123 (1121ee7f...) and remains MANUAL_REVIEW_REQUIRED until updated to 2ca3ddf1....'::text AS notes
ORDER BY check_id;
