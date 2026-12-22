-- ==============================================================================
-- GoAMAAS Website Deletion Safety — STRICTLY READ-ONLY 6-STATE POST-VERIFY
-- File: proposed_migrations/20261222_6state_post_verify.sql
--
-- TARGET PROJECT (run after applying proposed_migrations/20261222_reconcile_prod_6state_website_deletion_safety.sql):
--   PRODUCTION: rqmgnewipgqgmvzpbrfn
--
-- IMPORTANT: On Supabase, current_database() is 'postgres' on every project and
-- CANNOT distinguish staging from production. Confirm the Dashboard project ref
-- BEFORE running.
--
-- STRICTLY READ-ONLY: executes SELECT / WITH statements only. Zero DDL/DML/RPC.
--
-- All 9 post-migration normalized prosrc SHA-256 hashes below are locked to
-- exact digests produced by applying the final reconciled 6-state migration
-- (SHA-256: 860b0abae3daef306214f5bd5073302ed556e95c565adc325f0c6cede5106c7f)
-- on top of the exact 9-function production baseline export.
-- ==============================================================================

-- PV0. Operator environment banner
SELECT
  'PV0_environment_banner' AS check_name,
  pg_catalog.current_database()::text AS db_name,
  CURRENT_USER::text AS current_role,
  pg_catalog.current_setting('server_version') AS pg_version,
  NOW() AS verified_at_utc,
  'Confirm project ref (staging: umiheyukaddfaupsyooh | prod: rqmgnewipgqgmvzpbrfn).' AS instruction;

-- PV1. 6-state schema, CHECK constraint, transition trigger, partial index, RLS, & owner_user_id
WITH sdr_check AS (
  SELECT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_constraint con
    WHERE con.conrelid = pg_catalog.to_regclass('public.storage_deletion_reservations')
      AND con.contype = 'c'
      AND con.convalidated
      AND (
        SELECT ARRAY_AGG(DISTINCT lower(m[1]) ORDER BY lower(m[1]))
        FROM pg_catalog.regexp_matches(pg_catalog.pg_get_constraintdef(con.oid), '''([a-z_]+)''::text', 'g') AS m
      ) = ARRAY['deleted', 'failed', 'manual_review', 'referenced_aborted', 'released', 'reserved']::text[]
  ) AS exact_6state_check_ok
)
SELECT
  'PV1_schema_invariants' AS check_name,
  (SELECT exact_6state_check_ok FROM sdr_check) AS exact_6state_check_ok,
  COALESCE((
    SELECT NOT a.attnotnull
    FROM pg_catalog.pg_attribute a
    WHERE a.attrelid = pg_catalog.to_regclass('public.website_deletion_storage_cleanups')
      AND a.attname = 'owner_user_id'
      AND NOT a.attisdropped
  ), false) AS wdsc_owner_nullable_ok,
  COALESCE((
    SELECT c.relrowsecurity
    FROM pg_catalog.pg_class c
    WHERE c.oid = pg_catalog.to_regclass('public.storage_deletion_reservations')
  ), false) AS sdr_rls_enabled_ok,
  COALESCE((
    SELECT c.relrowsecurity
    FROM pg_catalog.pg_class c
    WHERE c.oid = pg_catalog.to_regclass('public.website_deletion_storage_cleanups')
  ), false) AS wdsc_rls_enabled_ok,
  (
    SELECT COUNT(*) = 0
    FROM pg_catalog.pg_trigger tg
    WHERE tg.tgrelid = pg_catalog.to_regclass('public.website_deletion_storage_cleanups')
      AND NOT tg.tgisinternal
  ) AS zero_wdsc_user_triggers_ok,
  EXISTS (
    SELECT 1
    FROM pg_catalog.pg_trigger tg
    JOIN pg_catalog.pg_proc p ON p.oid = tg.tgfoid
    WHERE tg.tgrelid = pg_catalog.to_regclass('public.storage_deletion_reservations')
      AND NOT tg.tgisinternal
      AND tg.tgname = 'trg_validate_storage_deletion_reservation_transition'
      AND p.proname = 'validate_storage_deletion_reservation_transition'
      AND tg.tgenabled IN ('O', 'A')
  ) AS transition_trigger_active_ok,
  EXISTS (
    SELECT 1
    FROM pg_catalog.pg_index i
    JOIN pg_catalog.pg_class c ON c.oid = i.indexrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relname = 'idx_storage_deletion_reservations_watched_lower'
      AND i.indisvalid
      AND i.indisready
      AND COALESCE(pg_catalog.pg_get_expr(i.indpred, i.indrelid), '') ILIKE '%reserved%'
      AND COALESCE(pg_catalog.pg_get_expr(i.indpred, i.indrelid), '') ILIKE '%failed%'
      AND COALESCE(pg_catalog.pg_get_expr(i.indpred, i.indrelid), '') ILIKE '%manual_review%'
      AND COALESCE(pg_catalog.pg_get_expr(i.indpred, i.indrelid), '') ILIKE '%deleted%'
  ) AS watched_6state_partial_index_ok;

-- PV2. Client table privilege isolation
SELECT
  'PV2_table_privilege_isolation' AS check_name,
  NOT pg_catalog.has_table_privilege('anon', 'public.storage_deletion_reservations', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE') AS anon_sdr_blocked_ok,
  NOT pg_catalog.has_table_privilege('authenticated', 'public.storage_deletion_reservations', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE') AS auth_sdr_blocked_ok,
  NOT pg_catalog.has_table_privilege('anon', 'public.website_deletion_storage_cleanups', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE') AS anon_wdsc_blocked_ok,
  NOT pg_catalog.has_table_privilege('authenticated', 'public.website_deletion_storage_cleanups', 'INSERT, UPDATE, DELETE, TRUNCATE') AS auth_wdsc_write_blocked_ok;

-- PV3. Function contract, security, lock-order, and SHA-256 hash verification (all 9 functions)
WITH expected(sig, expect_secdef, expect_vol, required_sha256) AS (
  VALUES
    ('public.guard_reserved_storage_paths()', true, 'v', '67bfebf7d09026ff3f2e9e53725b708b0a99abc5ed3ae7ac37131e2771c77d46'),
    ('public.validate_storage_deletion_reservation_transition()', true, 'v', '64d073796bef0b55e9674758215f7e9de4890b4438fbc45aceb02661fca8e262'),
    ('public.admin_verify_storage_paths_for_deletion(uuid, jsonb, uuid, uuid)', false, 'v', '90b54be3fcfd5ef044685cd483fd1be380983033340631b16e1aeb9e1cf41787'),
    ('public.admin_record_website_storage_cleanup_result(uuid, uuid, text, integer, jsonb, text, jsonb, jsonb, uuid)', false, 'v', 'b466f9b257600c675f184893af724d26e2323ab7c47a6ab6f419f49056850c89'),
    ('public.admin_permanently_delete_website(uuid, uuid, text, text)', false, 'v', 'af140ff3c6cba19d3133592cee7b883138074b5f0cca6bc30d5eaaa751e48288'),
    ('public.admin_delete_subscribed_website(uuid)', false, 'v', 'b1a63ee6461d15fcb4ee277afd3129ae3cf83eb48b10495d5c2f9ea06f9cbe99'),
    ('public.admin_recover_storage_deletion_reservation(uuid, uuid, jsonb, text, text)', false, 'v', '1576e2b933565da474ffa6a403e529a8b0c27d99e7152d4d45b97cd4fe49ba4b'),
    ('public.admin_get_pending_website_storage_cleanups(uuid, integer)', false, 's', '49063fcef7297b57754607afec06951d80fd62123ba84a7158e05f8b281cbb0b'),
    ('public.admin_get_website_storage_cleanup_job(uuid, uuid)', false, 's', 'cfee00eeb970fae04b4cf2fcb79b02730ad3c73bb1f754e9547d3fc8e2d0094e')
),
pr_owner AS (
  SELECT c.relowner AS owner_oid
  FROM pg_catalog.pg_class c
  WHERE c.oid = pg_catalog.to_regclass('public.payment_requests')
),
checked AS (
  SELECT
    e.sig,
    e.expect_secdef,
    e.expect_vol,
    e.required_sha256,
    p.oid AS fn_oid,
    p.prosecdef,
    p.provolatile::text AS provolatile,
    (p.proowner = po.owner_oid) AS owner_ok,
    CASE
      WHEN p.oid IS NOT NULL THEN EXISTS (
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
    END AS actual_sha256,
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
    END AS strict_acl_ok,
    CASE
      WHEN p.oid IS NOT NULL THEN
        pg_catalog.strpos(pg_catalog.pg_get_functiondef(p.oid), 'ORDER BY lock_key, path_lower COLLATE "C", orig_path') = 0
      ELSE false
    END AS no_42703_order_by_bug,
    CASE WHEN p.oid IS NOT NULL THEN pg_catalog.pg_get_functiondef(p.oid) ELSE '' END AS fn_def
  FROM expected e
  LEFT JOIN pr_owner po ON true
  LEFT JOIN pg_catalog.pg_proc p ON p.oid = pg_catalog.to_regprocedure(e.sig)
)
SELECT
  'PV3_function_invariants' AS check_name,
  sig,
  (fn_oid IS NOT NULL) AS exists_ok,
  (prosecdef = expect_secdef) AS secdef_ok,
  (provolatile = expect_vol) AS volatility_ok,
  owner_ok,
  search_path_ok,
  strict_acl_ok,
  no_42703_order_by_bug,
  CASE
    WHEN required_sha256 LIKE '<REQUIRED_%' THEN 'HASH_PLACEHOLDER_UNSET'
    WHEN actual_sha256 = required_sha256 THEN 'HASH_MATCH'
    ELSE 'HASH_MISMATCH'
  END AS hash_status,
  actual_sha256,
  required_sha256,
  CASE
    WHEN sig = 'public.admin_verify_storage_paths_for_deletion(uuid, jsonb, uuid, uuid)' THEN
      (strpos(fn_def, 'serverNow') > 0 AND strpos(fn_def, 'leaseExpiresAt') > 0 AND strpos(fn_def, 'alreadyDeletedPaths') > 0)
    WHEN sig = 'public.admin_record_website_storage_cleanup_result(uuid, uuid, text, integer, jsonb, text, jsonb, jsonb, uuid)' THEN
      (strpos(fn_def, 'allow_deletion_confirmation') > 0 AND strpos(fn_def, 'rejectedReservationPaths') > 0 AND strpos(fn_def, 'staleLeaseRejected') > 0)
    WHEN sig = 'public.admin_get_pending_website_storage_cleanups(uuid, integer)' THEN
      (strpos(fn_def, 'abortedReferencePaths') > 0 AND strpos(fn_def, 'postDeleteReferencedPaths') > 0 AND strpos(fn_def, 'hasPostDeleteDanglingReferences') > 0)
    WHEN sig = 'public.admin_get_website_storage_cleanup_job(uuid, uuid)' THEN
      (strpos(fn_def, 'abortedReferencePaths') > 0 AND strpos(fn_def, 'postDeleteReferencedPaths') > 0 AND strpos(fn_def, 'hasPostDeleteDanglingReferences') > 0)
    WHEN sig = 'public.guard_reserved_storage_paths()' THEN
      (strpos(fn_def, 'manual_review') > 0 AND strpos(fn_def, 'failed') > 0 AND strpos(fn_def, 'deleted') > 0 AND strpos(pg_catalog.regexp_replace(fn_def, E'--[^\n]*', '', 'g'), 'website_deletion_storage_cleanups') = 0)
    ELSE true
  END AS api_and_safety_contract_ok
FROM checked
ORDER BY sig;

-- PV4. Check guard_reserved_storage_paths() trigger attachments
SELECT
  'PV4_guard_triggers' AS check_name,
  tn.nspname AS table_schema,
  c.relname AS table_name,
  tg.tgname AS trigger_name,
  tg.tgenabled::text AS trigger_enabled_mode,
  pg_catalog.pg_get_triggerdef(tg.oid) AS trigger_definition
FROM pg_catalog.pg_trigger tg
JOIN pg_catalog.pg_class c ON c.oid = tg.tgrelid
JOIN pg_catalog.pg_namespace tn ON tn.oid = c.relnamespace
JOIN pg_catalog.pg_proc p ON p.oid = tg.tgfoid
WHERE NOT tg.tgisinternal
  AND p.proname = 'guard_reserved_storage_paths'
ORDER BY tn.nspname, c.relname, tg.tgname;

-- PV5. Unexpected overload check
SELECT
  'PV5_unexpected_overloads' AS check_name,
  COUNT(*)::bigint AS unexpected_overload_count
FROM pg_catalog.pg_proc p
JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname NOT IN ('pg_catalog', 'information_schema')
  AND p.proname IN (
    'guard_reserved_storage_paths',
    'validate_storage_deletion_reservation_transition',
    'admin_verify_storage_paths_for_deletion',
    'admin_record_website_storage_cleanup_result',
    'admin_permanently_delete_website',
    'admin_delete_subscribed_website',
    'admin_recover_storage_deletion_reservation',
    'admin_get_pending_website_storage_cleanups',
    'admin_get_website_storage_cleanup_job'
  )
  AND NOT (
    n.nspname = 'public' AND (
      (p.proname = 'guard_reserved_storage_paths' AND pg_catalog.oidvectortypes(p.proargtypes) = '')
      OR (p.proname = 'validate_storage_deletion_reservation_transition' AND pg_catalog.oidvectortypes(p.proargtypes) = '')
      OR (p.proname = 'admin_verify_storage_paths_for_deletion' AND pg_catalog.oidvectortypes(p.proargtypes) = 'uuid, jsonb, uuid, uuid')
      OR (p.proname = 'admin_record_website_storage_cleanup_result' AND pg_catalog.oidvectortypes(p.proargtypes) = 'uuid, uuid, text, integer, jsonb, text, jsonb, jsonb, uuid')
      OR (p.proname = 'admin_permanently_delete_website' AND pg_catalog.oidvectortypes(p.proargtypes) = 'uuid, uuid, text, text')
      OR (p.proname = 'admin_delete_subscribed_website' AND pg_catalog.oidvectortypes(p.proargtypes) = 'uuid')
      OR (p.proname = 'admin_recover_storage_deletion_reservation' AND pg_catalog.oidvectortypes(p.proargtypes) = 'uuid, uuid, jsonb, text, text')
      OR (p.proname = 'admin_get_pending_website_storage_cleanups' AND pg_catalog.oidvectortypes(p.proargtypes) = 'uuid, integer')
      OR (p.proname = 'admin_get_website_storage_cleanup_job' AND pg_catalog.oidvectortypes(p.proargtypes) = 'uuid, uuid')
    )
  );

-- PV6. Overall post-verification verdict (all 9 functions + schema invariants + ACLs)
WITH expected(sig, expect_secdef, expect_vol, required_sha256) AS (
  VALUES
    ('public.guard_reserved_storage_paths()', true, 'v', '67bfebf7d09026ff3f2e9e53725b708b0a99abc5ed3ae7ac37131e2771c77d46'),
    ('public.validate_storage_deletion_reservation_transition()', true, 'v', '64d073796bef0b55e9674758215f7e9de4890b4438fbc45aceb02661fca8e262'),
    ('public.admin_verify_storage_paths_for_deletion(uuid, jsonb, uuid, uuid)', false, 'v', '90b54be3fcfd5ef044685cd483fd1be380983033340631b16e1aeb9e1cf41787'),
    ('public.admin_record_website_storage_cleanup_result(uuid, uuid, text, integer, jsonb, text, jsonb, jsonb, uuid)', false, 'v', 'b466f9b257600c675f184893af724d26e2323ab7c47a6ab6f419f49056850c89'),
    ('public.admin_permanently_delete_website(uuid, uuid, text, text)', false, 'v', 'af140ff3c6cba19d3133592cee7b883138074b5f0cca6bc30d5eaaa751e48288'),
    ('public.admin_delete_subscribed_website(uuid)', false, 'v', 'b1a63ee6461d15fcb4ee277afd3129ae3cf83eb48b10495d5c2f9ea06f9cbe99'),
    ('public.admin_recover_storage_deletion_reservation(uuid, uuid, jsonb, text, text)', false, 'v', '1576e2b933565da474ffa6a403e529a8b0c27d99e7152d4d45b97cd4fe49ba4b'),
    ('public.admin_get_pending_website_storage_cleanups(uuid, integer)', false, 's', '49063fcef7297b57754607afec06951d80fd62123ba84a7158e05f8b281cbb0b'),
    ('public.admin_get_website_storage_cleanup_job(uuid, uuid)', false, 's', 'cfee00eeb970fae04b4cf2fcb79b02730ad3c73bb1f754e9547d3fc8e2d0094e')
),
pr_owner AS (
  SELECT c.relowner AS owner_oid
  FROM pg_catalog.pg_class c
  WHERE c.oid = pg_catalog.to_regclass('public.payment_requests')
),
fn_checks AS (
  SELECT
    COUNT(*) FILTER (WHERE e.required_sha256 LIKE '<REQUIRED_%') AS unset_hash_count,
    BOOL_AND(
      p.oid IS NOT NULL
      AND p.prosecdef = e.expect_secdef
      AND p.provolatile::text = e.expect_vol
      AND p.proowner = po.owner_oid
      AND EXISTS (
        SELECT 1
        FROM pg_catalog.unnest(COALESCE(p.proconfig, ARRAY[]::text[])) AS cfg
        WHERE cfg ~ E'^search_path=\\s*"?pg_catalog"?\\s*,\\s*"?public"?\\s*,\\s*"?pg_temp"?\\s*$'
      )
      AND p.proacl IS NOT NULL
      AND NOT EXISTS (
        SELECT 1
        FROM pg_catalog.aclexplode(p.proacl) a
        LEFT JOIN pg_catalog.pg_roles r ON r.oid = a.grantee
        WHERE (a.grantee <> p.proowner AND r.rolname IS DISTINCT FROM 'service_role')
           OR a.privilege_type <> 'EXECUTE'
           OR a.is_grantable IS TRUE
      )
      AND pg_catalog.strpos(pg_catalog.pg_get_functiondef(p.oid), 'ORDER BY lock_key, path_lower COLLATE "C", orig_path') = 0
      AND (
        e.required_sha256 LIKE '<REQUIRED_%'
        OR pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.btrim(pg_catalog.regexp_replace(pg_catalog.replace(p.prosrc, E'\r\n', E'\n'), E'\r', E'\n', 'g'), E' \t\n'), 'UTF8')), 'hex') = e.required_sha256
      )
    ) AS all_fn_structural_checks_ok
  FROM expected e
  LEFT JOIN pr_owner po ON true
  LEFT JOIN pg_catalog.pg_proc p ON p.oid = pg_catalog.to_regprocedure(e.sig)
),
schema_checks AS (
  SELECT
    EXISTS (
      SELECT 1
      FROM pg_catalog.pg_constraint con
      WHERE con.conrelid = pg_catalog.to_regclass('public.storage_deletion_reservations')
        AND con.contype = 'c'
        AND con.convalidated
        AND (
          SELECT ARRAY_AGG(DISTINCT lower(m[1]) ORDER BY lower(m[1]))
          FROM pg_catalog.regexp_matches(pg_catalog.pg_get_constraintdef(con.oid), '''([a-z_]+)''::text', 'g') AS m
        ) = ARRAY['deleted', 'failed', 'manual_review', 'referenced_aborted', 'released', 'reserved']::text[]
    ) AS exact_6state_check_ok,
    EXISTS (
      SELECT 1
      FROM pg_catalog.pg_trigger tg
      WHERE tg.tgrelid = pg_catalog.to_regclass('public.storage_deletion_reservations')
        AND NOT tg.tgisinternal
        AND tg.tgname = 'trg_validate_storage_deletion_reservation_transition'
        AND tg.tgenabled IN ('O', 'A')
    ) AS transition_trigger_ok,
    EXISTS (
      SELECT 1
      FROM pg_catalog.pg_index i
      JOIN pg_catalog.pg_class c ON c.oid = i.indexrelid
      JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public'
        AND c.relname = 'idx_storage_deletion_reservations_watched_lower'
        AND i.indisvalid
        AND i.indisready
        AND COALESCE(pg_catalog.pg_get_expr(i.indpred, i.indrelid), '') ILIKE '%reserved%'
        AND COALESCE(pg_catalog.pg_get_expr(i.indpred, i.indrelid), '') ILIKE '%failed%'
        AND COALESCE(pg_catalog.pg_get_expr(i.indpred, i.indrelid), '') ILIKE '%manual_review%'
        AND COALESCE(pg_catalog.pg_get_expr(i.indpred, i.indrelid), '') ILIKE '%deleted%'
    ) AS watched_index_ok,
    NOT pg_catalog.has_table_privilege('anon', 'public.storage_deletion_reservations', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE')
      AND NOT pg_catalog.has_table_privilege('authenticated', 'public.storage_deletion_reservations', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE')
      AND NOT pg_catalog.has_table_privilege('anon', 'public.website_deletion_storage_cleanups', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE')
      AND NOT pg_catalog.has_table_privilege('authenticated', 'public.website_deletion_storage_cleanups', 'INSERT, UPDATE, DELETE, TRUNCATE') AS table_acl_ok
)
SELECT
  'PV6_overall_verdict' AS check_name,
  sc.exact_6state_check_ok,
  sc.transition_trigger_ok,
  sc.watched_index_ok,
  sc.table_acl_ok,
  fc.all_fn_structural_checks_ok,
  fc.unset_hash_count,
  CASE
    WHEN NOT (sc.exact_6state_check_ok AND sc.transition_trigger_ok AND sc.watched_index_ok AND sc.table_acl_ok AND fc.all_fn_structural_checks_ok)
      THEN 'FAIL'
    WHEN fc.unset_hash_count > 0
      THEN 'PENDING_BASELINE_HASH_LOCK'
    ELSE 'PASS'
  END AS verdict
FROM schema_checks sc
CROSS JOIN fn_checks fc;
