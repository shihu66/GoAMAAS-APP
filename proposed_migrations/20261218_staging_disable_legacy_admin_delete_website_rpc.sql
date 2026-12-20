-- GoAMAAS Staging-Only Remediation: Disable Legacy public.admin_delete_subscribed_website(uuid)
--
-- TARGET ENVIRONMENT:
--   Supabase STAGING project ONLY: umiheyukaddfaupsyooh
--   DO NOT execute against production (rqmgnewipgqgmvzpbrfn).
--   Note: On Supabase, current_database() is 'postgres' on every project and cannot
--   distinguish staging from production. Confirm the project ref 'umiheyukaddfaupsyooh'
--   in the Supabase Dashboard URL/header before executing any statement below.
--
-- REFERENCE MIGRATION:
--   proposed_migrations/20261123_admin_permanent_website_deletion.sql
--     - Section 7b (lines 2168-2187): verbatim SECURITY INVOKER fail-closed stub and REVOKE/GRANT
--     - Section 9  (lines 2868-2966): owner alignment (scoped strictly to the legacy RPC),
--       privilege invariant assertions, and PostgREST schema reload notification
--
-- AUDIT FINDINGS ADDRESSED:
--   - B01 (FAIL): Revokes EXECUTE from PUBLIC, anon, and authenticated; grants EXECUTE to service_role;
--     enforces a strict pg_catalog.aclexplode(proacl) allowlist so ONLY the function owner and
--     service_role hold EXECUTE (no PUBLIC, no anon, no authenticated, no unexpected non-owner role,
--     no non-EXECUTE privileges, no WITH GRANT OPTION, no unexpected grantor, and non-NULL proacl).
--     If any unexpected pre-existing ACL entry is found, the script aborts and requires manual review
--     rather than silently leaving or revoking unknown grants.
--   - B02 (FAIL): Replaces active legacy body with the fail-closed 20261123 stub (does NOT DROP,
--     because supabase/audits/production_read_only_security_audit/05_function_security_and_acl.sql:48,
--     282-283, 10_required_security_objects.sql:75, and 11_final_security_audit_summary.sql:310, 530
--     mark public.admin_delete_subscribed_website(uuid) as REQUIRED).
--   - B03 (FAIL): Sets SECURITY INVOKER (prosecdef = false), pins search_path = pg_catalog, public, pg_temp,
--     and aligns body SHA-256 to b1a63ee6461d15fcb4ee277afd3129ae3cf83eb48b10495d5c2f9ea06f9cbe99.
--   - D01 (MANUAL_REVIEW_REQUIRED): Expected to resolve on re-audit once B01 and B02 pass, assuming
--     a single valid public.products.website_id FK remains (captured read-only in PRE11/POST12).
--   - A09 (MANUAL_REVIEW_REQUIRED): Intentionally NOT modified by this script; remains for separate review.
--
-- STRICT SCOPE:
--   - Modifies ONLY public.admin_delete_subscribed_website(uuid) and reloads PostgREST schema cache.
--   - Does NOT modify privileges on any other function.
--   - Does NOT create, replace, or alter public.admin_permanently_delete_website(uuid, uuid, text, text).
--   - Does NOT modify public.products, its website_id foreign key, triggers, or any table data.
--   - Contains NO secrets, credentials, emails, or PII.
--
-- EXECUTION INSTRUCTIONS (Supabase SQL Editor, running as default 'postgres' role):
--   Because the Supabase SQL Editor grid displays only the final SELECT when multiple
--   statements are executed together, run each labeled block separately in order:
--     1. Run BLOCK 1 (Read-Only Preflight). Confirm PRE12 = READY_TO_APPLY and save output.
--     2. Run BLOCK 2 (Transactional Remediation: BEGIN ... COMMIT). Any failed guard, unexpected
--        ACL entry, or post-change invariant automatically rolls back the entire transaction.
--     3. Run BLOCK 3 (Read-Only Postflight). Confirm POST99 = PASS.
--        MANUAL COMPARISON REQUIRED: Because Blocks 1 and 3 execute as separate stateless queries,
--        they cannot compare snapshots automatically. You must manually compare POST11 against the
--        saved PRE10 row and POST12 against the saved PRE11 row to confirm both are unchanged.
--     4. Re-run proposed_migrations/20261217_website_deletion_safety_staging_audit.sql (Query 9)
--        to confirm B01-B03 and D01 move to PASS.


-- ==============================================================================
-- BLOCK 1: READ-ONLY PREFLIGHT (Statement 1 of 12)
-- Pure pg_catalog inspection. Zero mutations, zero RPC invocation, zero PII.
-- ==============================================================================
WITH role_flags AS (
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
legacy_all AS (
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
    p.proargnames,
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
    AND p.proname = 'admin_delete_subscribed_website'
),
legacy_target AS (
  SELECT
    la.*,
    pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(la.norm_body, 'UTF8')), 'hex') AS body_sha256,
    pg_catalog.regexp_replace(
      pg_catalog.regexp_replace(la.norm_body, E'/\\*.*?\\*/', ' ', 'gs'),
      E'--[^\n]*',
      ' ',
      'g'
    ) AS body_clean,
    EXISTS (
      SELECT 1
      FROM pg_catalog.unnest(COALESCE(la.proconfig, ARRAY[]::text[])) AS cfg
      WHERE cfg ~ E'^search_path=\\s*"?pg_catalog"?\\s*,\\s*"?public"?\\s*,\\s*"?pg_temp"?\\s*$'
    ) AS sp_ok,
    (
      la.proacl IS NULL
      OR EXISTS (
        SELECT 1
        FROM pg_catalog.aclexplode(la.proacl) AS a
        WHERE a.grantee = 0::oid
          AND a.privilege_type = 'EXECUTE'
      )
    ) AS exec_public,
    CASE WHEN rf.has_anon THEN pg_catalog.has_function_privilege('anon'::name, la.oid, 'EXECUTE') ELSE false END AS exec_anon,
    CASE WHEN rf.has_auth THEN pg_catalog.has_function_privilege('authenticated'::name, la.oid, 'EXECUTE') ELSE false END AS exec_auth,
    CASE WHEN rf.has_svc THEN pg_catalog.has_function_privilege('service_role'::name, la.oid, 'EXECUTE') ELSE false END AS exec_svc,
    CASE
      WHEN la.proacl IS NULL THEN true
      ELSE EXISTS (
        SELECT 1
        FROM pg_catalog.aclexplode(la.proacl) AS a
        WHERE a.grantee = la.proowner
          AND a.privilege_type = 'EXECUTE'
      )
    END AS owner_acl_exec,
    CASE
      WHEN la.proacl IS NULL THEN false
      ELSE EXISTS (
        SELECT 1
        FROM pg_catalog.aclexplode(la.proacl) AS a
        JOIN pg_catalog.pg_roles r ON r.oid = a.grantee
        WHERE r.rolname = 'service_role'
          AND a.privilege_type = 'EXECUTE'
      )
    END AS svc_acl_exec,
    CASE
      WHEN la.proacl IS NULL THEN 0
      ELSE (
        SELECT COUNT(*)::integer
        FROM pg_catalog.aclexplode(la.proacl) AS a
        LEFT JOIN pg_catalog.pg_roles r ON r.oid = a.grantee
        WHERE a.grantee NOT IN (0::oid, la.proowner)
          AND (pm.pr_owner_oid IS NULL OR a.grantee <> pm.pr_owner_oid)
          AND COALESCE(r.rolname::text, '') NOT IN ('anon', 'authenticated', 'service_role')
      )
    END AS unexpected_pre_cnt,
    CASE
      WHEN la.proacl IS NULL THEN 'none'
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
          FROM pg_catalog.aclexplode(la.proacl) AS a
          LEFT JOIN pg_catalog.pg_roles r ON r.oid = a.grantee
          WHERE a.grantee NOT IN (0::oid, la.proowner)
            AND (pm.pr_owner_oid IS NULL OR a.grantee <> pm.pr_owner_oid)
            AND COALESCE(r.rolname::text, '') NOT IN ('anon', 'authenticated', 'service_role')
        ),
        'none'
      )
    END AS unexpected_pre_grantees,
    CASE
      WHEN la.proacl IS NULL THEN 0
      ELSE (
        SELECT COUNT(*)::integer
        FROM pg_catalog.aclexplode(la.proacl) AS a
        WHERE a.privilege_type <> 'EXECUTE'
      )
    END AS non_exec_priv_cnt,
    CASE
      WHEN la.proacl IS NULL THEN false
      ELSE EXISTS (SELECT 1 FROM pg_catalog.aclexplode(la.proacl) AS a WHERE a.is_grantable)
    END AS has_grant_option,
    CASE
      WHEN la.proacl IS NULL THEN false
      ELSE EXISTS (
        SELECT 1
        FROM pg_catalog.aclexplode(la.proacl) AS a
        WHERE a.grantor <> la.proowner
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
        FROM pg_catalog.aclexplode(COALESCE(la.proacl, pg_catalog.acldefault('f'::"char", la.proowner))) AS a
        LEFT JOIN pg_catalog.pg_roles r ON r.oid = a.grantee
      ),
      'none'
    ) AS acl_entries
  FROM legacy_all la
  CROSS JOIN role_flags rf
  CROSS JOIN pr_meta pm
  WHERE la.schema_name = 'public'
    AND la.arg_types = 'uuid'
),
safe_rpc AS (
  SELECT
    p.oid,
    p.prosecdef,
    pg_catalog.pg_get_userbyid(p.proowner)::text AS owner_role,
    EXISTS (
      SELECT 1
      FROM pg_catalog.unnest(COALESCE(p.proconfig, ARRAY[]::text[])) AS cfg
      WHERE cfg ~ E'^search_path=\\s*"?pg_catalog"?\\s*,\\s*"?public"?\\s*,\\s*"?pg_temp"?\\s*$'
    ) AS sp_ok,
    COALESCE(p.proacl::text, 'NULL (default)') AS raw_proacl,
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
    ) AS body_sha256
  FROM pg_catalog.pg_proc p
  WHERE p.oid = pg_catalog.to_regprocedure('public.admin_permanently_delete_website(uuid, uuid, text, text)')
),
prod_fk AS (
  SELECT
    COUNT(*)::integer AS fk_cnt,
    COUNT(*) FILTER (WHERE c.convalidated)::integer AS fk_valid_cnt,
    COALESCE(
      pg_catalog.string_agg(
        c.conname || '(deltype=' || c.confdeltype::text || ',valid=' || c.convalidated::text || ')',
        ', ' ORDER BY c.conname
      ),
      'none'
    ) AS fk_summary
  FROM pg_catalog.pg_constraint c
  JOIN pg_catalog.pg_attribute a
    ON a.attrelid = c.conrelid
   AND a.attnum = ANY(c.conkey)
   AND NOT a.attisdropped
  WHERE c.conrelid = pg_catalog.to_regclass('public.products')
    AND c.confrelid = pg_catalog.to_regclass('public.subscribed_websites')
    AND c.contype = 'f'::"char"
    AND a.attname = 'website_id'
    AND pg_catalog.array_length(c.conkey, 1) = 1
),
summary AS (
  SELECT
    (SELECT COUNT(*)::integer FROM legacy_all WHERE schema_name = 'public') AS pub_cnt,
    (SELECT COUNT(*)::integer FROM legacy_all WHERE schema_name = 'public' AND arg_types <> 'uuid') AS pub_extra_cnt,
    (SELECT COUNT(*)::integer FROM legacy_all WHERE schema_name <> 'public') AS other_schema_cnt,
    COALESCE(
      (
        SELECT pg_catalog.string_agg(schema_name || '.admin_delete_subscribed_website(' || arg_types || ')', ', ' ORDER BY schema_name, arg_types)
        FROM legacy_all
      ),
      'none'
    ) AS all_sigs,
    EXISTS (SELECT 1 FROM legacy_target) AS target_exists,
    EXISTS (SELECT 1 FROM safe_rpc) AS safe_exists,
    COALESCE(
      (
        SELECT (return_type = 'jsonb' AND NOT proretset AND (proargnames IS NULL OR proargnames = ARRAY['p_website_id']::text[]))
        FROM legacy_target
        LIMIT 1
      ),
      true
    ) AS signature_replaceable,
    COALESCE(
      (
        SELECT (
          unexpected_pre_cnt = 0
          AND non_exec_priv_cnt = 0
          AND NOT has_grant_option
          AND NOT has_unexpected_grantor
        )
        FROM legacy_target
        LIMIT 1
      ),
      true
    ) AS acl_pre_ok
),
report AS (
  SELECT
    1 AS sort_key,
    'PRE01'::text AS check_id,
    'INFO'::text AS status,
    'db=' || pg_catalog.current_database()::text
      || ', current_user=' || CURRENT_USER::text
      || ', session_user=' || SESSION_USER::text
      || ', pg=' || pg_catalog.current_setting('server_version')
      || ', std_strings=' || pg_catalog.current_setting('standard_conforming_strings')
      || ', payment_requests_owner=' || pm.pr_owner AS observed,
    'Confirm dashboard project ref is umiheyukaddfaupsyooh (staging); prefer running as postgres'::text AS expected,
    'current_database() cannot distinguish Supabase projects.'::text AS notes
  FROM pr_meta pm

  UNION ALL

  SELECT
    2,
    'PRE02',
    CASE WHEN s.pub_extra_cnt = 0 AND s.other_schema_cnt = 0 THEN 'OK' ELSE 'STOP' END,
    'public_overloads=' || s.pub_cnt::text
      || ', public_unexpected=' || s.pub_extra_cnt::text
      || ', non_public_overloads=' || s.other_schema_cnt::text
      || ', signatures=[' || s.all_sigs || ']',
    'public_unexpected=0, non_public_overloads=0',
    'Block 2 only replaces public.admin_delete_subscribed_website(uuid) and aborts if extra overloads exist.'
  FROM summary s

  UNION ALL

  SELECT
    3,
    'PRE03',
    CASE WHEN s.signature_replaceable THEN 'OK' ELSE 'STOP' END,
    COALESCE(
      (
        SELECT 'oid=' || lt.oid::bigint::text
          || ', returns=' || lt.return_type
          || ', retset=' || lt.proretset::text
          || ', argnames=[' || COALESCE(pg_catalog.array_to_string(lt.proargnames, ', '), 'unnamed') || ']'
          || ', lang=' || lt.language_name
          || ', vol=' || lt.provolatile::text
          || ', owner=' || lt.owner_role
        FROM legacy_target lt
        LIMIT 1
      ),
      'absent (CREATE OR REPLACE will install the required 20261123 stub)'
    ),
    'returns=jsonb, retset=false, argnames=[p_website_id], lang=plpgsql, vol=v, owner=' || pm.pr_owner,
    'Verifies in-place CREATE OR REPLACE compatibility without DROP.'
  FROM summary s
  CROSS JOIN pr_meta pm

  UNION ALL

  SELECT
    4,
    'PRE04',
    'INFO',
    COALESCE(
      (
        SELECT 'security_mode=' || CASE WHEN lt.prosecdef THEN 'SECURITY DEFINER' ELSE 'SECURITY INVOKER' END
          || ', search_path_pinned=' || lt.sp_ok::text
          || ', proconfig=[' || COALESCE(pg_catalog.array_to_string(lt.proconfig, '; '), 'none') || ']'
        FROM legacy_target lt
        LIMIT 1
      ),
      'absent'
    ),
    'Target after Block 2: SECURITY INVOKER, search_path_pinned=true (pg_catalog, public, pg_temp)',
    'Baseline for B03.'
  FROM summary s

  UNION ALL

  SELECT
    5,
    'PRE05',
    'INFO',
    COALESCE(
      (
        SELECT 'chars=' || pg_catalog.char_length(lt.norm_body)::text
          || ', sha256=' || lt.body_sha256
          || ', rev=' || CASE lt.body_sha256
              WHEN 'b1a63ee6461d15fcb4ee277afd3129ae3cf83eb48b10495d5c2f9ea06f9cbe99' THEN 'EXACT_20261123_STUB'
              WHEN 'ef65f0a82493237872ba2cc3343e4501a5f7810935b28ad2f427b846dab7f218' THEN 'EXACT_20261026_LEGACY'
              WHEN 'cdc0ac2459c6418a8d613c96244bb028f157f5514f6666ca39a7ee48df8e1e1b' THEN 'EXACT_20261017_LEGACY'
              ELSE 'OTHER_REVISION'
            END
        FROM legacy_target lt
        LIMIT 1
      ),
      'absent'
    ),
    'Target after Block 2: sha256=b1a63ee6461d15fcb4ee277afd3129ae3cf83eb48b10495d5c2f9ea06f9cbe99',
    'Normalized body digest (CRLF/CR->LF, trimmed). Zero raw source emitted.'
  FROM summary s

  UNION ALL

  SELECT
    6,
    'PRE06',
    'INFO',
    COALESCE(
      (
        SELECT 'has_raise_disabled=' || (
            lt.body_clean ~* E'\\mraise\\s+exception\\M'
            AND lt.body_clean LIKE '%Legacy non-atomic admin_delete_subscribed_website is disabled%'
            AND lt.body_clean ~* E'\\madmin_permanently_delete_website\\M'
          )::text
          || ', has_dml_or_exec=' || (
            lt.body_clean ~* E'\\m(delete\\s+from|truncate|update|insert\\s+into|execute)\\M'
          )::text
        FROM legacy_target lt
        LIMIT 1
      ),
      'absent'
    ),
    'Target after Block 2: has_raise_disabled=true, has_dml_or_exec=false',
    'Static read-only fail-closed check (does NOT invoke the legacy function).'
  FROM summary s

  UNION ALL

  SELECT
    7,
    'PRE07',
    'INFO',
    COALESCE(
      (
        SELECT 'proacl_is_null=' || (lt.proacl IS NULL)::text
          || ', public=' || lt.exec_public::text
          || ', anon=' || lt.exec_anon::text
          || ', authenticated=' || lt.exec_auth::text
        FROM legacy_target lt
        LIMIT 1
      ),
      'absent'
    ),
    'Target after Block 2: proacl_is_null=false, public=false, anon=false, authenticated=false',
    'Baseline for B01.'
  FROM summary s

  UNION ALL

  SELECT
    8,
    'PRE08',
    'INFO',
    COALESCE(
      (
        SELECT 'service_role_exec=' || lt.exec_svc::text
        FROM legacy_target lt
        LIMIT 1
      ),
      'absent'
    ),
    'Target after Block 2: service_role_exec=true',
    'Matches 20261123:2187 (GRANT EXECUTE TO service_role).'
  FROM summary s

  UNION ALL

  SELECT
    9,
    'PRE09',
    CASE WHEN s.acl_pre_ok THEN 'OK' ELSE 'STOP' END,
    COALESCE(
      (
        SELECT 'unexpected_pre_cnt=' || lt.unexpected_pre_cnt::text
          || ', unexpected_pre_grantees=[' || lt.unexpected_pre_grantees || ']'
          || ', non_exec_priv_cnt=' || lt.non_exec_priv_cnt::text
          || ', owner_acl_exec=' || lt.owner_acl_exec::text
          || ', svc_acl_exec=' || lt.svc_acl_exec::text
          || ', has_grant_option=' || lt.has_grant_option::text
          || ', has_unexpected_grantor=' || lt.has_unexpected_grantor::text
          || ', acl_entries=[' || lt.acl_entries || ']'
          || ', raw_proacl=' || COALESCE(lt.proacl::text, 'NULL (default)')
        FROM legacy_target lt
        LIMIT 1
      ),
      'absent (CREATE OR REPLACE will initialize default ACL before Section 7b REVOKE/GRANT)'
    ),
    'unexpected_pre_cnt=0, non_exec_priv_cnt=0, has_grant_option=false, has_unexpected_grantor=false (only PUBLIC/anon/authenticated/owner/service_role allowed pre-remediation)',
    'Inspects pg_catalog.aclexplode(proacl). Block 2 aborts for manual review if any unexpected ACL entry, grant option, or unexpected grantor exists.'
  FROM summary s

  UNION ALL

  SELECT
    10,
    'PRE10',
    CASE WHEN s.safe_exists THEN 'OK' ELSE 'STOP' END,
    COALESCE(
      (
        SELECT 'oid=' || sr.oid::bigint::text
          || ', mode=' || CASE WHEN sr.prosecdef THEN 'SECURITY DEFINER' ELSE 'SECURITY INVOKER' END
          || ', sp_ok=' || sr.sp_ok::text
          || ', owner=' || sr.owner_role
          || ', sha256=' || sr.body_sha256
          || ', proacl=' || sr.raw_proacl
        FROM safe_rpc sr
        LIMIT 1
      ),
      'MISSING'
    ),
    'Must exist and match POST11 byte-for-byte (manual comparison required)',
    'Safe deletion RPC baseline (admin_permanently_delete_website); NOT modified by Block 2. Save this row to compare manually against POST11 (cannot be compared automatically across separate blocks).'
  FROM summary s

  UNION ALL

  SELECT
    11,
    'PRE11',
    'INFO',
    'fk_count=' || pf.fk_cnt::text
      || ', valid=' || pf.fk_valid_cnt::text
      || ', details=[' || pf.fk_summary || ']',
    'Must match POST12 byte-for-byte (expected fk_count=1, valid=1, deltype=n; manual comparison required)',
    'public.products.website_id FK baseline; NOT modified by Block 2. Save this row to compare manually against POST12 (cannot be compared automatically across separate blocks).'
  FROM prod_fk pf

  UNION ALL

  SELECT
    12,
    'PRE12',
    CASE
      WHEN rf.has_anon AND rf.has_auth AND rf.has_svc
           AND pm.pr_oid IS NOT NULL
           AND pm.pr_owner NOT IN ('anon', 'authenticated', 'service_role')
           AND s.safe_exists
           AND s.pub_extra_cnt = 0
           AND s.other_schema_cnt = 0
           AND s.signature_replaceable
           AND s.acl_pre_ok
        THEN 'READY_TO_APPLY'
      ELSE 'STOP_REVIEW_REQUIRED'
    END,
    'roles_ok=' || (rf.has_anon AND rf.has_auth AND rf.has_svc)::text
      || ', pr_owner_ok=' || (pm.pr_oid IS NOT NULL AND pm.pr_owner NOT IN ('anon', 'authenticated', 'service_role'))::text
      || ', safe_rpc_exists=' || s.safe_exists::text
      || ', no_extra_overloads=' || (s.pub_extra_cnt = 0 AND s.other_schema_cnt = 0)::text
      || ', signature_replaceable=' || s.signature_replaceable::text
      || ', acl_pre_ok=' || s.acl_pre_ok::text,
    'READY_TO_APPLY',
    'Proceed to Block 2 only if READY_TO_APPLY and project ref umiheyukaddfaupsyooh is verified. Save PRE10 and PRE11 for manual comparison against POST11 and POST12.'
  FROM role_flags rf
  CROSS JOIN pr_meta pm
  CROSS JOIN summary s
)
SELECT check_id, status, observed, expected, notes
FROM report
ORDER BY sort_key, check_id;


-- ==============================================================================
-- BLOCK 2: TRANSACTIONAL REMEDIATION (Statements 2-11 of 12)
-- Run ONLY after verifying Block 1 shows PRE12 = READY_TO_APPLY on umiheyukaddfaupsyooh.
-- ==============================================================================
BEGIN;

-- Statement 3: Fail-closed pre-change guard (aborts and rolls back on any unexpected state or ACL entry)
DO $preflight_guard$
DECLARE
  v_pr_owner_oid OID;
  v_pr_owner NAME;
  v_extra_cnt INTEGER;
  v_other_schema_cnt INTEGER;
  v_oid OID;
  v_fn_owner_oid OID;
  v_ret TEXT;
  v_retset BOOLEAN;
  v_argnames TEXT[];
  v_proacl ACLITEM[];
  v_unexpected_pre TEXT;
  v_non_exec_pre TEXT;
  v_grantable_pre TEXT;
  v_bad_grantor_pre TEXT;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'anon')
     OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'authenticated')
     OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'service_role') THEN
    RAISE EXCEPTION 'Aborting remediation: expected Supabase role(s) (anon/authenticated/service_role) are missing.';
  END IF;

  IF pg_catalog.to_regprocedure('public.admin_permanently_delete_website(uuid, uuid, text, text)') IS NULL THEN
    RAISE EXCEPTION 'Aborting remediation: public.admin_permanently_delete_website(uuid, uuid, text, text) is missing.';
  END IF;

  IF pg_catalog.to_regclass('public.payment_requests') IS NULL THEN
    RAISE EXCEPTION 'Aborting remediation: public.payment_requests is missing (needed for Section 9 owner alignment).';
  END IF;

  SELECT c.relowner, r.rolname
  INTO v_pr_owner_oid, v_pr_owner
  FROM pg_catalog.pg_class c
  JOIN pg_catalog.pg_roles r ON r.oid = c.relowner
  WHERE c.oid = pg_catalog.to_regclass('public.payment_requests');

  IF v_pr_owner IS NULL OR v_pr_owner IN ('anon', 'authenticated', 'service_role') THEN
    RAISE EXCEPTION 'Aborting remediation: invalid public.payment_requests owner "%".', COALESCE(v_pr_owner::text, 'NULL');
  END IF;

  SELECT COUNT(*)::integer
  INTO v_other_schema_cnt
  FROM pg_catalog.pg_proc p
  JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname NOT IN ('pg_catalog', 'information_schema', 'public')
    AND p.proname = 'admin_delete_subscribed_website';

  IF v_other_schema_cnt > 0 THEN
    RAISE EXCEPTION 'Aborting remediation: found % overload(s) of admin_delete_subscribed_website outside schema public.', v_other_schema_cnt;
  END IF;

  SELECT COUNT(*)::integer
  INTO v_extra_cnt
  FROM pg_catalog.pg_proc p
  JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = 'admin_delete_subscribed_website'
    AND p.oid IS DISTINCT FROM pg_catalog.to_regprocedure('public.admin_delete_subscribed_website(uuid)');

  IF v_extra_cnt > 0 THEN
    RAISE EXCEPTION 'Aborting remediation: found % unexpected overload(s) of public.admin_delete_subscribed_website (expected only (uuid)).', v_extra_cnt;
  END IF;

  v_oid := pg_catalog.to_regprocedure('public.admin_delete_subscribed_website(uuid)');
  IF v_oid IS NOT NULL THEN
    SELECT pg_catalog.format_type(p.prorettype, NULL), p.proretset, p.proargnames, p.proowner, p.proacl
    INTO v_ret, v_retset, v_argnames, v_fn_owner_oid, v_proacl
    FROM pg_catalog.pg_proc p
    WHERE p.oid = v_oid;

    IF v_ret IS DISTINCT FROM 'jsonb' OR v_retset IS TRUE THEN
      RAISE EXCEPTION 'Aborting remediation: existing public.admin_delete_subscribed_website(uuid) returns % (retset=%), expected jsonb.', COALESCE(v_ret, 'NULL'), v_retset;
    END IF;

    IF v_argnames IS NOT NULL AND v_argnames IS DISTINCT FROM ARRAY['p_website_id']::text[] THEN
      RAISE EXCEPTION 'Aborting remediation: existing public.admin_delete_subscribed_website(uuid) has parameter names %, expected [p_website_id].', v_argnames;
    END IF;

    -- Inspect existing ACL entries; abort for manual review on any unexpected grantee,
    -- non-EXECUTE privilege, WITH GRANT OPTION, or unexpected grantor rather than
    -- silently revoking or leaving unknown grants behind.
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
        RAISE EXCEPTION 'Aborting remediation: unexpected existing ACL grantee(s) on public.admin_delete_subscribed_website(uuid) require manual review: [%]. Full proacl=%.', v_unexpected_pre, v_proacl::text;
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
        RAISE EXCEPTION 'Aborting remediation: unexpected non-EXECUTE ACL privilege(s) on public.admin_delete_subscribed_website(uuid) require manual review: [%]. Full proacl=%.', v_non_exec_pre, v_proacl::text;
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
        RAISE EXCEPTION 'Aborting remediation: existing WITH GRANT OPTION entry on public.admin_delete_subscribed_website(uuid) requires manual review for grantee(s): [%]. Full proacl=%.', v_grantable_pre, v_proacl::text;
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
        RAISE EXCEPTION 'Aborting remediation: unexpected non-owner ACL grantor on public.admin_delete_subscribed_website(uuid) requires manual review: [%]. Full proacl=%.', v_bad_grantor_pre, v_proacl::text;
      END IF;
    END IF;
  END IF;
END $preflight_guard$;

-- Statement 4: Verbatim Section 7b fail-closed stub (20261123 lines 2172-2183)
-- Does NOT DROP the function so REQUIRED security audit presence checks continue to pass.
CREATE OR REPLACE FUNCTION public.admin_delete_subscribed_website(
  p_website_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'Legacy non-atomic admin_delete_subscribed_website is disabled. Use /api/admin-website-action and public.admin_permanently_delete_website instead.';
END;
$$;

-- Statement 5: Section 9 owner alignment scoped strictly to public.admin_delete_subscribed_website(uuid)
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

  v_fn_oid := pg_catalog.to_regprocedure('public.admin_delete_subscribed_website(uuid)');
  IF v_fn_oid IS NULL THEN
    RAISE EXCEPTION 'Owner alignment failed: public.admin_delete_subscribed_website(uuid) not found.';
  END IF;

  SELECT p.proowner INTO v_fn_owner_oid
  FROM pg_catalog.pg_proc p
  WHERE p.oid = v_fn_oid;

  IF v_fn_owner_oid IS DISTINCT FROM v_pr_owner_oid THEN
    EXECUTE pg_catalog.format(
      'ALTER FUNCTION public.admin_delete_subscribed_website(uuid) OWNER TO %I',
      v_pr_owner
    );
  END IF;
END $owner_align$;

-- Statements 6-8: Verbatim Section 7b privilege hardening (20261123 lines 2185-2187)
REVOKE ALL ON FUNCTION public.admin_delete_subscribed_website(UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_delete_subscribed_website(UUID) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_delete_subscribed_website(UUID) TO service_role;

-- Statement 9: In-transaction invariant assertions (including strict ACL allowlist) and SHA-256-gated fail-closed probe
DO $post_assert$
DECLARE
  v_oid OID;
  v_pr_owner_oid OID;
  v_owner_oid OID;
  v_secdef BOOLEAN;
  v_vol "char";
  v_ret TEXT;
  v_retset BOOLEAN;
  v_proconfig TEXT[];
  v_proacl ACLITEM[];
  v_norm_body TEXT;
  v_sha256 TEXT;
  v_total_cnt INTEGER;
  v_unexpected_exec TEXT;
  v_non_exec_privs TEXT;
  v_probe_ok BOOLEAN := false;
  v_probe_err TEXT := '';
BEGIN
  SELECT c.relowner INTO v_pr_owner_oid
  FROM pg_catalog.pg_class c
  WHERE c.oid = pg_catalog.to_regclass('public.payment_requests');

  SELECT COUNT(*)::integer INTO v_total_cnt
  FROM pg_catalog.pg_proc p
  JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname NOT IN ('pg_catalog', 'information_schema')
    AND p.proname = 'admin_delete_subscribed_website';

  IF v_total_cnt <> 1 THEN
    RAISE EXCEPTION 'Invariant failed: expected 1 overload of admin_delete_subscribed_website, found %.', v_total_cnt;
  END IF;

  v_oid := pg_catalog.to_regprocedure('public.admin_delete_subscribed_website(uuid)');
  IF v_oid IS NULL THEN
    RAISE EXCEPTION 'Invariant failed: public.admin_delete_subscribed_website(uuid) missing after replace.';
  END IF;

  SELECT
    p.proowner,
    p.prosecdef,
    p.provolatile,
    pg_catalog.format_type(p.prorettype, NULL),
    p.proretset,
    p.proconfig,
    p.proacl,
    pg_catalog.btrim(
      pg_catalog.replace(pg_catalog.replace(COALESCE(p.prosrc, ''), E'\r\n', E'\n'), E'\r', E'\n'),
      E' \t\r\n'
    )
  INTO v_owner_oid, v_secdef, v_vol, v_ret, v_retset, v_proconfig, v_proacl, v_norm_body
  FROM pg_catalog.pg_proc p
  WHERE p.oid = v_oid;

  IF v_ret IS DISTINCT FROM 'jsonb' OR v_retset IS TRUE THEN
    RAISE EXCEPTION 'Invariant failed: unexpected return type % (retset=%).', COALESCE(v_ret, 'NULL'), v_retset;
  END IF;

  IF v_vol IS DISTINCT FROM 'v'::"char" THEN
    RAISE EXCEPTION 'Invariant failed: expected VOLATILE (v), found %.', v_vol::text;
  END IF;

  IF v_secdef IS NOT FALSE THEN
    RAISE EXCEPTION 'Invariant failed: public.admin_delete_subscribed_website(uuid) must be SECURITY INVOKER.';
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

  -- Strict pg_catalog.aclexplode(proacl) invariant:
  -- Only the function owner and service_role may hold EXECUTE; no PUBLIC, anon, authenticated,
  -- unexpected non-owner roles, dangling OIDs, non-EXECUTE privileges, GRANT OPTION, or stray grantors.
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
    RAISE EXCEPTION 'Invariant failed: unexpected grantee(s) retain ACL entry on public.admin_delete_subscribed_website(uuid): [%]. Only owner and service_role are allowed (proacl=%).', v_unexpected_exec, v_proacl::text;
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
    RAISE EXCEPTION 'Invariant failed: unexpected non-EXECUTE privilege(s) present in proacl: [%] (proacl=%).', v_non_exec_privs, v_proacl::text;
  END IF;

  IF EXISTS (SELECT 1 FROM pg_catalog.aclexplode(v_proacl) AS a WHERE a.is_grantable IS TRUE) THEN
    RAISE EXCEPTION 'Invariant failed: WITH GRANT OPTION detected in proacl (%).', v_proacl::text;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_catalog.aclexplode(v_proacl) AS a
    WHERE a.grantor <> v_owner_oid
      AND pg_catalog.pg_get_userbyid(a.grantor)::text <> 'postgres'
  ) THEN
    RAISE EXCEPTION 'Invariant failed: unexpected non-owner grantor detected in proacl (%).', v_proacl::text;
  END IF;

  v_sha256 := pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(v_norm_body, 'UTF8')), 'hex');
  IF v_sha256 IS DISTINCT FROM 'b1a63ee6461d15fcb4ee277afd3129ae3cf83eb48b10495d5c2f9ea06f9cbe99' THEN
    RAISE EXCEPTION 'Invariant failed: normalized body SHA-256 mismatch (got %).', v_sha256;
  END IF;

  -- Runtime fail-closed probe (gated on exact SHA-256 match above; runs inside subtransaction).
  BEGIN
    PERFORM public.admin_delete_subscribed_website('00000000-0000-0000-0000-000000000000'::uuid);
  EXCEPTION
    WHEN raise_exception THEN
      v_probe_err := COALESCE(SQLERRM, '');
      IF v_probe_err LIKE '%Legacy non-atomic admin_delete_subscribed_website is disabled%'
         AND v_probe_err LIKE '%admin_permanently_delete_website%' THEN
        v_probe_ok := true;
      END IF;
  END;

  IF NOT v_probe_ok THEN
    RAISE EXCEPTION 'Invariant failed: fail-closed runtime probe did not raise expected disabled exception (err=%).', v_probe_err;
  END IF;
END $post_assert$;

-- Statement 10: Refresh PostgREST schema cache (delivered atomically on COMMIT; 20261123 line 2966)
NOTIFY pgrst, 'reload schema';

COMMIT;


-- ==============================================================================
-- BLOCK 3: READ-ONLY POSTFLIGHT (Statement 12 of 12)
-- Pure pg_catalog inspection. Zero mutations, zero RPC invocation, zero PII.
-- ==============================================================================
WITH role_flags AS (
  SELECT
    EXISTS (SELECT 1 FROM pg_catalog.pg_roles r WHERE r.rolname = 'anon') AS has_anon,
    EXISTS (SELECT 1 FROM pg_catalog.pg_roles r WHERE r.rolname = 'authenticated') AS has_auth,
    EXISTS (SELECT 1 FROM pg_catalog.pg_roles r WHERE r.rolname = 'service_role') AS has_svc
),
pr_meta AS (
  SELECT
    COALESCE(
      (
        SELECT pg_catalog.pg_get_userbyid(c.relowner)::text
        FROM pg_catalog.pg_class c
        WHERE c.oid = pg_catalog.to_regclass('public.payment_requests')
      ),
      'missing'
    ) AS pr_owner
),
legacy_all AS (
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
    pg_catalog.format_type(p.prorettype, NULL)::text AS return_type,
    p.proretset,
    p.provolatile,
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
  WHERE n.nspname NOT IN ('pg_catalog', 'information_schema')
    AND p.proname = 'admin_delete_subscribed_website'
),
legacy_target AS (
  SELECT
    la.*,
    pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(la.norm_body, 'UTF8')), 'hex') AS body_sha256,
    pg_catalog.regexp_replace(
      pg_catalog.regexp_replace(la.norm_body, E'/\\*.*?\\*/', ' ', 'gs'),
      E'--[^\n]*',
      ' ',
      'g'
    ) AS body_clean,
    EXISTS (
      SELECT 1
      FROM pg_catalog.unnest(COALESCE(la.proconfig, ARRAY[]::text[])) AS cfg
      WHERE cfg ~ E'^search_path=\\s*"?pg_catalog"?\\s*,\\s*"?public"?\\s*,\\s*"?pg_temp"?\\s*$'
    ) AS sp_ok,
    (
      la.proacl IS NULL
      OR EXISTS (
        SELECT 1
        FROM pg_catalog.aclexplode(la.proacl) AS a
        WHERE a.grantee = 0::oid
          AND a.privilege_type = 'EXECUTE'
      )
    ) AS exec_public,
    CASE WHEN rf.has_anon THEN pg_catalog.has_function_privilege('anon'::name, la.oid, 'EXECUTE') ELSE false END AS exec_anon,
    CASE WHEN rf.has_auth THEN pg_catalog.has_function_privilege('authenticated'::name, la.oid, 'EXECUTE') ELSE false END AS exec_auth,
    CASE WHEN rf.has_svc THEN pg_catalog.has_function_privilege('service_role'::name, la.oid, 'EXECUTE') ELSE false END AS exec_svc,
    CASE
      WHEN la.proacl IS NULL THEN false
      ELSE EXISTS (
        SELECT 1
        FROM pg_catalog.aclexplode(la.proacl) AS a
        WHERE a.grantee = la.proowner
          AND a.privilege_type = 'EXECUTE'
      )
    END AS owner_acl_exec,
    CASE
      WHEN la.proacl IS NULL THEN false
      ELSE EXISTS (
        SELECT 1
        FROM pg_catalog.aclexplode(la.proacl) AS a
        JOIN pg_catalog.pg_roles r ON r.oid = a.grantee
        WHERE r.rolname = 'service_role'
          AND a.privilege_type = 'EXECUTE'
      )
    END AS svc_acl_exec,
    CASE
      WHEN la.proacl IS NULL THEN 1
      ELSE (
        SELECT COUNT(*)::integer
        FROM pg_catalog.aclexplode(la.proacl) AS a
        LEFT JOIN pg_catalog.pg_roles r ON r.oid = a.grantee
        WHERE a.grantee <> la.proowner
          AND r.rolname IS DISTINCT FROM 'service_role'
      )
    END AS unexpected_exec_cnt,
    CASE
      WHEN la.proacl IS NULL THEN 'PUBLIC (implicit default NULL proacl)'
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
          FROM pg_catalog.aclexplode(la.proacl) AS a
          LEFT JOIN pg_catalog.pg_roles r ON r.oid = a.grantee
          WHERE a.grantee <> la.proowner
            AND r.rolname IS DISTINCT FROM 'service_role'
        ),
        'none'
      )
    END AS unexpected_exec_grantees,
    CASE
      WHEN la.proacl IS NULL THEN 0
      ELSE (
        SELECT COUNT(*)::integer
        FROM pg_catalog.aclexplode(la.proacl) AS a
        WHERE a.privilege_type <> 'EXECUTE'
      )
    END AS non_exec_priv_cnt,
    CASE
      WHEN la.proacl IS NULL THEN false
      ELSE EXISTS (SELECT 1 FROM pg_catalog.aclexplode(la.proacl) AS a WHERE a.is_grantable IS TRUE)
    END AS has_grant_option,
    CASE
      WHEN la.proacl IS NULL THEN false
      ELSE EXISTS (
        SELECT 1
        FROM pg_catalog.aclexplode(la.proacl) AS a
        WHERE a.grantor <> la.proowner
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
        FROM pg_catalog.aclexplode(COALESCE(la.proacl, pg_catalog.acldefault('f'::"char", la.proowner))) AS a
        LEFT JOIN pg_catalog.pg_roles r ON r.oid = a.grantee
      ),
      'none'
    ) AS acl_entries
  FROM legacy_all la
  CROSS JOIN role_flags rf
  WHERE la.schema_name = 'public'
    AND la.arg_types = 'uuid'
),
safe_rpc AS (
  SELECT
    p.oid,
    p.prosecdef,
    pg_catalog.pg_get_userbyid(p.proowner)::text AS owner_role,
    EXISTS (
      SELECT 1
      FROM pg_catalog.unnest(COALESCE(p.proconfig, ARRAY[]::text[])) AS cfg
      WHERE cfg ~ E'^search_path=\\s*"?pg_catalog"?\\s*,\\s*"?public"?\\s*,\\s*"?pg_temp"?\\s*$'
    ) AS sp_ok,
    COALESCE(p.proacl::text, 'NULL (default)') AS raw_proacl,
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
    ) AS body_sha256
  FROM pg_catalog.pg_proc p
  WHERE p.oid = pg_catalog.to_regprocedure('public.admin_permanently_delete_website(uuid, uuid, text, text)')
),
prod_fk AS (
  SELECT
    COUNT(*)::integer AS fk_cnt,
    COUNT(*) FILTER (WHERE c.convalidated)::integer AS fk_valid_cnt,
    COALESCE(
      pg_catalog.string_agg(
        c.conname || '(deltype=' || c.confdeltype::text || ',valid=' || c.convalidated::text || ')',
        ', ' ORDER BY c.conname
      ),
      'none'
    ) AS fk_summary
  FROM pg_catalog.pg_constraint c
  JOIN pg_catalog.pg_attribute a
    ON a.attrelid = c.conrelid
   AND a.attnum = ANY(c.conkey)
   AND NOT a.attisdropped
  WHERE c.conrelid = pg_catalog.to_regclass('public.products')
    AND c.confrelid = pg_catalog.to_regclass('public.subscribed_websites')
    AND c.contype = 'f'::"char"
    AND a.attname = 'website_id'
    AND pg_catalog.array_length(c.conkey, 1) = 1
),
eval AS (
  SELECT
    (SELECT COUNT(*)::integer FROM legacy_all WHERE schema_name = 'public') AS pub_cnt,
    (SELECT COUNT(*)::integer FROM legacy_all WHERE schema_name <> 'public') AS other_cnt,
    EXISTS (SELECT 1 FROM legacy_target) AS exists_flag,
    COALESCE((SELECT return_type FROM legacy_target LIMIT 1), 'missing') AS return_type,
    COALESCE((SELECT proretset FROM legacy_target LIMIT 1), false) AS returns_set,
    COALESCE((SELECT provolatile::text FROM legacy_target LIMIT 1), 'missing') AS volatility,
    COALESCE((SELECT prosecdef FROM legacy_target LIMIT 1), true) AS is_secdef,
    COALESCE((SELECT sp_ok FROM legacy_target LIMIT 1), false) AS sp_ok,
    COALESCE((SELECT owner_role FROM legacy_target LIMIT 1), 'missing') AS owner_role,
    COALESCE((SELECT (proacl IS NULL) FROM legacy_target LIMIT 1), true) AS proacl_is_null,
    COALESCE((SELECT exec_public FROM legacy_target LIMIT 1), true) AS exec_public,
    COALESCE((SELECT exec_anon FROM legacy_target LIMIT 1), true) AS exec_anon,
    COALESCE((SELECT exec_auth FROM legacy_target LIMIT 1), true) AS exec_auth,
    COALESCE((SELECT exec_svc FROM legacy_target LIMIT 1), false) AS exec_svc,
    COALESCE((SELECT owner_acl_exec FROM legacy_target LIMIT 1), false) AS owner_acl_exec,
    COALESCE((SELECT svc_acl_exec FROM legacy_target LIMIT 1), false) AS svc_acl_exec,
    COALESCE((SELECT unexpected_exec_cnt FROM legacy_target LIMIT 1), 0) AS unexpected_exec_cnt,
    COALESCE((SELECT unexpected_exec_grantees FROM legacy_target LIMIT 1), 'missing') AS unexpected_exec_grantees,
    COALESCE((SELECT non_exec_priv_cnt FROM legacy_target LIMIT 1), 0) AS non_exec_priv_cnt,
    COALESCE((SELECT has_grant_option FROM legacy_target LIMIT 1), true) AS has_grant_option,
    COALESCE((SELECT has_unexpected_grantor FROM legacy_target LIMIT 1), true) AS has_unexpected_grantor,
    COALESCE((SELECT acl_entries FROM legacy_target LIMIT 1), 'missing') AS acl_entries,
    COALESCE((SELECT COALESCE(proacl::text, 'NULL (default)') FROM legacy_target LIMIT 1), 'missing') AS raw_proacl,
    COALESCE((SELECT COALESCE(pg_catalog.array_to_string(proconfig, '; '), 'none') FROM legacy_target LIMIT 1), 'missing') AS proconfig_text,
    COALESCE((SELECT body_sha256 FROM legacy_target LIMIT 1), 'missing') AS body_sha256,
    COALESCE(
      (
        SELECT (
          body_clean ~* E'\\mraise\\s+exception\\M'
          AND body_clean LIKE '%Legacy non-atomic admin_delete_subscribed_website is disabled%'
          AND body_clean ~* E'\\madmin_permanently_delete_website\\M'
        )
        FROM legacy_target
        LIMIT 1
      ),
      false
    ) AS has_raise_disabled,
    COALESCE(
      (
        SELECT (body_clean ~* E'\\m(delete\\s+from|truncate|update|insert\\s+into|execute)\\M')
        FROM legacy_target
        LIMIT 1
      ),
      true
    ) AS has_dml_or_exec
),
checks AS (
  SELECT
    1 AS sort_key,
    'POST01'::text AS check_id,
    CASE WHEN e.exists_flag AND e.pub_cnt = 1 AND e.return_type = 'jsonb' AND NOT e.returns_set THEN 'PASS' ELSE 'FAIL' END AS status,
    'exists=' || e.exists_flag::text || ', public_overloads=' || e.pub_cnt::text || ', returns=' || e.return_type || ', retset=' || e.returns_set::text AS observed,
    'exists=true, public_overloads=1, returns=jsonb, retset=false'::text AS expected,
    'Single required legacy signature preserved (not dropped).'::text AS notes
  FROM eval e

  UNION ALL

  SELECT
    2,
    'POST02',
    CASE WHEN e.other_cnt = 0 THEN 'PASS' ELSE 'FAIL' END,
    'non_public_overloads=' || e.other_cnt::text,
    'non_public_overloads=0',
    'No stray admin_delete_subscribed_website overload outside public.'
  FROM eval e

  UNION ALL

  SELECT
    3,
    'POST03',
    CASE WHEN e.exists_flag AND NOT e.is_secdef THEN 'PASS' ELSE 'FAIL' END,
    CASE WHEN e.exists_flag THEN (CASE WHEN e.is_secdef THEN 'SECURITY DEFINER' ELSE 'SECURITY INVOKER' END) ELSE 'missing' END,
    'SECURITY INVOKER (prosecdef=false)',
    'Matches 20261123:2177 and B03.'
  FROM eval e

  UNION ALL

  SELECT
    4,
    'POST04',
    CASE WHEN e.exists_flag AND e.sp_ok THEN 'PASS' ELSE 'FAIL' END,
    'sp_ok=' || e.sp_ok::text || ', proconfig=[' || e.proconfig_text || ']',
    'sp_ok=true (search_path=pg_catalog, public, pg_temp)',
    'Matches 20261123:2178 and B03.'
  FROM eval e

  UNION ALL

  SELECT
    5,
    'POST05',
    CASE
      WHEN e.exists_flag
           AND e.volatility = 'v'
           AND pm.pr_owner <> 'missing'
           AND e.owner_role = pm.pr_owner
           AND e.owner_role NOT IN ('anon', 'authenticated', 'service_role')
        THEN 'PASS'
      ELSE 'FAIL'
    END,
    'volatility=' || e.volatility
      || ', owner=' || e.owner_role
      || ', payment_requests_owner=' || pm.pr_owner
      || ', is_postgres=' || (e.owner_role = 'postgres')::text,
    'volatility=v (VOLATILE), owner=' || pm.pr_owner || ' (is_postgres=true expected on Supabase)',
    'Matches 20261123 Section 9 and production audit 05_function_security_and_acl.sql:48,233.'
  FROM eval e
  CROSS JOIN pr_meta pm

  UNION ALL

  SELECT
    6,
    'POST06',
    CASE WHEN e.exists_flag AND e.body_sha256 = 'b1a63ee6461d15fcb4ee277afd3129ae3cf83eb48b10495d5c2f9ea06f9cbe99' THEN 'PASS' ELSE 'FAIL' END,
    'sha256=' || e.body_sha256,
    'sha256=b1a63ee6461d15fcb4ee277afd3129ae3cf83eb48b10495d5c2f9ea06f9cbe99',
    'Exact normalized body digest of 20261123:2180-2182 (B02/B03).'
  FROM eval e

  UNION ALL

  SELECT
    7,
    'POST07',
    CASE WHEN e.exists_flag AND e.has_raise_disabled AND NOT e.has_dml_or_exec THEN 'PASS' ELSE 'FAIL' END,
    'has_raise_disabled=' || e.has_raise_disabled::text || ', has_dml_or_exec=' || e.has_dml_or_exec::text,
    'has_raise_disabled=true, has_dml_or_exec=false',
    'Static read-only fail-closed check (runtime probe also executed inside Block 2 before COMMIT).'
  FROM eval e

  UNION ALL

  SELECT
    8,
    'POST08',
    CASE WHEN e.exists_flag AND NOT e.proacl_is_null AND NOT e.exec_public AND NOT e.exec_anon AND NOT e.exec_auth THEN 'PASS' ELSE 'FAIL' END,
    'proacl_is_null=' || e.proacl_is_null::text
      || ', public=' || e.exec_public::text
      || ', anon=' || e.exec_anon::text
      || ', authenticated=' || e.exec_auth::text,
    'proacl_is_null=false, public=false, anon=false, authenticated=false',
    'Resolves B01 (PUBLIC/anon/authenticated EXECUTE revoked; 20261123:2185-2186).'
  FROM eval e

  UNION ALL

  SELECT
    9,
    'POST09',
    CASE WHEN e.exists_flag AND e.exec_svc AND e.svc_acl_exec THEN 'PASS' ELSE 'FAIL' END,
    'service_role_exec=' || e.exec_svc::text || ', service_role_explicit_acl=' || e.svc_acl_exec::text,
    'service_role_exec=true, service_role_explicit_acl=true',
    'Matches 20261123:2187 (explicit GRANT EXECUTE TO service_role).'
  FROM eval e

  UNION ALL

  SELECT
    10,
    'POST10',
    CASE
      WHEN e.exists_flag
           AND NOT e.proacl_is_null
           AND e.owner_acl_exec
           AND e.svc_acl_exec
           AND e.unexpected_exec_cnt = 0
           AND e.non_exec_priv_cnt = 0
           AND NOT e.has_grant_option
           AND NOT e.has_unexpected_grantor
        THEN 'PASS'
      ELSE 'FAIL'
    END,
    'proacl_is_null=' || e.proacl_is_null::text
      || ', owner_acl_exec=' || e.owner_acl_exec::text
      || ', svc_acl_exec=' || e.svc_acl_exec::text
      || ', unexpected_exec_cnt=' || e.unexpected_exec_cnt::text
      || ', unexpected_exec_grantees=[' || e.unexpected_exec_grantees || ']'
      || ', non_exec_priv_cnt=' || e.non_exec_priv_cnt::text
      || ', has_grant_option=' || e.has_grant_option::text
      || ', has_unexpected_grantor=' || e.has_unexpected_grantor::text
      || ', acl_entries=[' || e.acl_entries || ']'
      || ', raw_proacl=' || e.raw_proacl,
    'proacl_is_null=false, owner_acl_exec=true, svc_acl_exec=true, unexpected_exec_cnt=0, non_exec_priv_cnt=0, has_grant_option=false, has_unexpected_grantor=false',
    'Strict pg_catalog.aclexplode(proacl) allowlist: only function owner and service_role may hold EXECUTE; no unexpected grantee, grant option, or stray grantor.'
  FROM eval e

  UNION ALL

  SELECT
    11,
    'POST11',
    'INFO',
    COALESCE(
      (
        SELECT 'oid=' || sr.oid::bigint::text
          || ', mode=' || CASE WHEN sr.prosecdef THEN 'SECURITY DEFINER' ELSE 'SECURITY INVOKER' END
          || ', sp_ok=' || sr.sp_ok::text
          || ', owner=' || sr.owner_role
          || ', sha256=' || sr.body_sha256
          || ', proacl=' || sr.raw_proacl
        FROM safe_rpc sr
        LIMIT 1
      ),
      'MISSING'
    ),
    'Must match PRE10 byte-for-byte (manual comparison required)',
    'Safe deletion RPC snapshot (admin_permanently_delete_website). MANUAL COMPARISON REQUIRED against saved PRE10 row; separate SQL blocks cannot compare snapshots automatically.'

  UNION ALL

  SELECT
    12,
    'POST12',
    'INFO',
    'fk_count=' || pf.fk_cnt::text
      || ', valid=' || pf.fk_valid_cnt::text
      || ', details=[' || pf.fk_summary || ']',
    'Must match PRE11 byte-for-byte (manual comparison required)',
    'products.website_id FK snapshot. MANUAL COMPARISON REQUIRED against saved PRE11 row; separate SQL blocks cannot compare snapshots automatically.'
  FROM prod_fk pf
),
totals AS (
  SELECT
    COUNT(*) FILTER (WHERE status = 'PASS')::integer AS pass_n,
    COUNT(*) FILTER (WHERE status = 'FAIL')::integer AS fail_n,
    COALESCE(pg_catalog.string_agg(check_id, ', ' ORDER BY check_id) FILTER (WHERE status = 'FAIL'), 'none') AS fail_ids
  FROM checks
  WHERE status IN ('PASS', 'FAIL')
)
SELECT check_id, status, observed, expected, notes
FROM (
  SELECT sort_key, check_id, status, observed, expected, notes FROM checks
  UNION ALL
  SELECT
    99 AS sort_key,
    'POST99'::text AS check_id,
    CASE
      WHEN t.fail_n = 0
           AND t.pass_n = 10
           AND e.exists_flag
           AND NOT e.proacl_is_null
           AND e.owner_acl_exec
           AND e.svc_acl_exec
           AND e.unexpected_exec_cnt = 0
           AND e.non_exec_priv_cnt = 0
           AND NOT e.has_grant_option
           AND NOT e.has_unexpected_grantor
        THEN 'PASS'
      ELSE 'FAIL'
    END AS status,
    'PASS=' || t.pass_n::text
      || ', FAIL=' || t.fail_n::text
      || ', FAIL_IDS=[' || t.fail_ids || ']'
      || ', unexpected_exec_cnt=' || e.unexpected_exec_cnt::text
      || ', unexpected_exec_grantees=[' || e.unexpected_exec_grantees || ']' AS observed,
    'PASS=10, FAIL=0, unexpected_exec_cnt=0 (plus manual PRE10/POST11 and PRE11/POST12 comparison)'::text AS expected,
    CASE
      WHEN t.fail_n = 0
           AND t.pass_n = 10
           AND e.exists_flag
           AND NOT e.proacl_is_null
           AND e.owner_acl_exec
           AND e.svc_acl_exec
           AND e.unexpected_exec_cnt = 0
           AND e.non_exec_priv_cnt = 0
           AND NOT e.has_grant_option
           AND NOT e.has_unexpected_grantor
        THEN 'Legacy RPC hardening and strict owner/service_role ACL allowlist verified. MANUAL STEP REQUIRED: compare POST11 against PRE10 and POST12 against PRE11 (cannot be compared automatically), then re-run 20261217_website_deletion_safety_staging_audit.sql (Query 9) to confirm B01-B03 and D01 pass. Note: A09 is intentionally untouched.'
      ELSE 'BLOCKED: Postflight check(s) failed [' || t.fail_ids || '] or unexpected ACL/EXECUTE grantee detected [' || e.unexpected_exec_grantees || ']. Do not proceed until resolved.'
    END AS notes
  FROM totals t
  CROSS JOIN eval e
) AS final_report
ORDER BY sort_key, check_id;
