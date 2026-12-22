-- ==============================================================================
-- GoAMAAS Website Deletion Safety — STRICTLY READ-ONLY 6-STATE BASELINE PREFLIGHT
-- File: proposed_migrations/20261222_6state_baseline_preflight.sql
--
-- TARGET PROJECT (run separately on EACH environment, NEVER mix outputs):
--   - STAGING:    umiheyukaddfaupsyooh
--   - PRODUCTION: rqmgnewipgqgmvzpbrfn
--
-- IMPORTANT: On Supabase, current_database() is 'postgres' on every project and
-- CANNOT distinguish staging from production. Verify the Supabase Dashboard
-- project ref in the URL/header BEFORE running and record which project each
-- exported result belongs to.
--
-- STRICTLY READ-ONLY: executes SELECT / WITH statements only.
-- Zero DDL, zero DML, zero RPC calls, zero locks beyond standard catalog reads.
--
-- PURPOSE:
--   1. Fix the ILIKE CHECK-constraint blind spot from 20261220/20261221 scripts
--      by classifying storage_deletion_reservations CHECK constraints strictly
--      as EXACT_6_STATE, EXACT_3_STATE, or OTHER_UNEXPECTED.
--   2. Capture full pg_get_functiondef() and normalized prosrc SHA-256 for ALL
--      website-deletion functions, including 6-state-only objects
--      (validate_storage_deletion_reservation_transition and
--      admin_recover_storage_deletion_reservation).
--   3. Capture ALL triggers on storage_deletion_reservations,
--      website_deletion_storage_cleanups, and every trigger attached to
--      guard_reserved_storage_paths().
--   4. Verify exact predicate and validity of
--      idx_storage_deletion_reservations_watched_lower.
--   5. Emit a deterministic architecture classification & routing verdict.
--      Do NOT apply any forward-only migration until BOTH live staging and
--      production baselines from this script have been captured and reviewed.
-- ==============================================================================

-- BP0. Operator environment banner
SELECT
  'BP0_environment_banner' AS check_name,
  pg_catalog.current_database()::text AS db_name,
  CURRENT_USER::text AS current_role,
  pg_catalog.current_setting('server_version') AS pg_version,
  NOW() AS inspected_at_utc,
  'Record exact Supabase project ref (staging: umiheyukaddfaupsyooh | prod: rqmgnewipgqgmvzpbrfn). current_database() cannot distinguish projects.' AS instruction;

-- BP1. Exact classification of storage_deletion_reservations CHECK constraints
WITH sdr_checks AS (
  SELECT
    con.conname,
    pg_catalog.pg_get_constraintdef(con.oid) AS constraint_def,
    con.convalidated,
    COALESCE((
      SELECT ARRAY_AGG(DISTINCT lower(m[1]) ORDER BY lower(m[1]))
      FROM pg_catalog.regexp_matches(
        pg_catalog.pg_get_constraintdef(con.oid),
        '''([a-z_]+)''::text',
        'g'
      ) AS m
      WHERE con.conname ILIKE '%status%'
         OR pg_catalog.pg_get_constraintdef(con.oid) ILIKE '%status%'
    ), ARRAY[]::text[]) AS extracted_status_literals
  FROM pg_catalog.pg_constraint con
  WHERE con.conrelid = pg_catalog.to_regclass('public.storage_deletion_reservations')
    AND con.contype = 'c'
)
SELECT
  'BP1_sdr_check_constraints' AS check_name,
  conname,
  convalidated,
  extracted_status_literals,
  CASE
    WHEN extracted_status_literals = ARRAY['deleted', 'failed', 'manual_review', 'referenced_aborted', 'released', 'reserved']::text[]
      THEN 'EXACT_6_STATE'
    WHEN extracted_status_literals = ARRAY['deleted', 'referenced_aborted', 'reserved']::text[]
      THEN 'EXACT_3_STATE'
    WHEN array_length(extracted_status_literals, 1) IS NOT NULL
      THEN 'OTHER_UNEXPECTED_STATUS_CHECK'
    ELSE 'NON_STATUS_CHECK'
  END AS constraint_classification,
  constraint_def
FROM sdr_checks
ORDER BY conname;

-- BP2. Core schema prerequisites, nullability, RLS, and FKs
SELECT
  'BP2_schema_prerequisites' AS check_name,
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
    WHERE con.conrelid = pg_catalog.to_regclass('public.website_deletion_storage_cleanups')
      AND con.contype = 'f'
      AND con.confrelid = pg_catalog.to_regclass('public.website_lifecycle_audit_logs')
      AND con.convalidated
  ) AS has_valid_wdsc_audit_log_fk,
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
  ) AS valid_products_website_fk_count,
  (
    SELECT ARRAY_AGG(a.attname ORDER BY a.attnum)
    FROM pg_catalog.pg_attribute a
    WHERE a.attrelid = pg_catalog.to_regclass('public.storage_deletion_reservations')
      AND a.attnum > 0
      AND NOT a.attisdropped
  ) AS sdr_columns,
  (
    SELECT ARRAY_AGG(a.attname ORDER BY a.attnum)
    FROM pg_catalog.pg_attribute a
    WHERE a.attrelid = pg_catalog.to_regclass('public.website_deletion_storage_cleanups')
      AND a.attnum > 0
      AND NOT a.attisdropped
  ) AS wdsc_columns;

-- BP3. Full metadata & normalized prosrc SHA-256 for all 9 website-deletion functions (any overload)
WITH target_names(function_name) AS (
  VALUES
    ('guard_reserved_storage_paths'),
    ('validate_storage_deletion_reservation_transition'),
    ('admin_verify_storage_paths_for_deletion'),
    ('admin_record_website_storage_cleanup_result'),
    ('admin_permanently_delete_website'),
    ('admin_delete_subscribed_website'),
    ('admin_recover_storage_deletion_reservation'),
    ('admin_get_pending_website_storage_cleanups'),
    ('admin_get_website_storage_cleanup_job')
),
pr_owner AS (
  SELECT c.relowner AS owner_oid
  FROM pg_catalog.pg_class c
  WHERE c.oid = pg_catalog.to_regclass('public.payment_requests')
),
fn_rows AS (
  SELECT
    tn.function_name,
    n.nspname AS schema_name,
    p.oid AS fn_oid,
    pg_catalog.oidvectortypes(p.proargtypes) AS arg_types,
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
    END AS normalized_prosrc_sha256,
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
        pg_catalog.strpos(pg_catalog.pg_get_functiondef(p.oid), 'ORDER BY lock_key, path_lower COLLATE "C", orig_path') > 0
      ELSE false
    END AS has_buggy_42703_order_by,
    CASE
      WHEN p.oid IS NOT NULL THEN pg_catalog.strpos(pg_catalog.pg_get_functiondef(p.oid), 'serverNow') > 0
      ELSE false
    END AS mentions_server_now,
    CASE
      WHEN p.oid IS NOT NULL THEN pg_catalog.strpos(pg_catalog.pg_get_functiondef(p.oid), 'leaseExpiresAt') > 0
      ELSE false
    END AS mentions_lease_expires_at,
    CASE
      WHEN p.oid IS NOT NULL THEN pg_catalog.strpos(pg_catalog.pg_get_functiondef(p.oid), 'alreadyDeletedPaths') > 0
      ELSE false
    END AS mentions_already_deleted_paths,
    CASE
      WHEN p.oid IS NOT NULL THEN pg_catalog.strpos(pg_catalog.pg_get_functiondef(p.oid), 'rejectedReservationPaths') > 0
      ELSE false
    END AS mentions_rejected_reservation_paths,
    CASE
      WHEN p.oid IS NOT NULL THEN pg_catalog.strpos(pg_catalog.pg_get_functiondef(p.oid), 'staleLeaseRejected') > 0
      ELSE false
    END AS mentions_stale_lease_rejected,
    CASE
      WHEN p.oid IS NOT NULL THEN pg_catalog.strpos(pg_catalog.pg_get_functiondef(p.oid), 'allow_deletion_confirmation') > 0
      ELSE false
    END AS mentions_allow_deletion_confirmation,
    CASE
      WHEN p.oid IS NOT NULL THEN pg_catalog.strpos(pg_catalog.pg_get_functiondef(p.oid), 'postDeleteReferencedPaths') > 0
      ELSE false
    END AS mentions_post_delete_refs
  FROM target_names tn
  LEFT JOIN pr_owner po ON true
  LEFT JOIN pg_catalog.pg_proc p ON p.proname = tn.function_name
  LEFT JOIN pg_catalog.pg_namespace n
    ON n.oid = p.pronamespace
   AND n.nspname NOT IN ('pg_catalog', 'information_schema')
  WHERE p.oid IS NULL OR n.oid IS NOT NULL
)
SELECT
  'BP3_function_inventory' AS check_name,
  function_name,
  schema_name,
  arg_types,
  CASE
    WHEN fn_oid IS NULL THEN 'MISSING'
    WHEN schema_name <> 'public' THEN 'UNEXPECTED_SCHEMA'
    WHEN normalized_prosrc_sha256 = 'd76809f87663ce42d41d46419fd122c70dfb147c2ca15f3880c322b2d2a2b3fb' THEN 'MATCH_6STATE_ARTIFACT_20261123_GUARD'
    WHEN normalized_prosrc_sha256 = '98f0af73cf715821233158542492f00c24ba288a32c7ca3b75aa0884c2c8cfeb' THEN 'MATCH_6STATE_ARTIFACT_20261123_VERIFY'
    WHEN normalized_prosrc_sha256 = '5233ca2dfc66c0f540e8ea67ccd0c50aad240937bfa868965078dff608788035' THEN 'KNOWN_PROD_UNMATCHED_DELETE_5233ca2d'
    WHEN normalized_prosrc_sha256 = 'a6c70238f52d39113a2b4a683f0ab2722dff9ffaa2369a4979d76bbaec9e0f14' THEN 'KNOWN_PROD_UNMATCHED_RECORD_a6c70238'
    WHEN normalized_prosrc_sha256 = 'aa883bea1cd70f840e4281cf466918847e09a65791516368c07ded65e895ef28' THEN 'MATCH_3STATE_20261220_GUARD'
    WHEN normalized_prosrc_sha256 = '2b73a39971ca2f4d4bf92a2b7dd6865e4241ce2a947c80582d977fcd2e99cb8e' THEN 'MATCH_3STATE_20261221_VERIFY'
    WHEN normalized_prosrc_sha256 = '3670d90ce8696c1f4bc74200120b537728253b4d6e693501a42d28f7c12569a7' THEN 'MATCH_3STATE_20261220_BUGGY_42703_VERIFY'
    WHEN normalized_prosrc_sha256 = '39065888822750bf144b1fc2c88734530e1e9f2523199ef03855be75574e511e' THEN 'MATCH_3STATE_20261221_RECORD'
    WHEN normalized_prosrc_sha256 = 'c11a738f86164462ffce4c5e8477c42a24357fe15883c88542a9a7cfc3d0e54a' THEN 'MATCH_3STATE_20261220_BUGGY_42703_RECORD'
    WHEN normalized_prosrc_sha256 = 'd76c4bc0978a69b3158a74c6367c7c8d6260d5f25e7a7cbfcb6b2073f11983b3' THEN 'MATCH_3STATE_20261220_DELETE'
    WHEN normalized_prosrc_sha256 = 'b1a63ee6461d15fcb4ee277afd3129ae3cf83eb48b10495d5c2f9ea06f9cbe99' THEN 'EXACT_LEGACY_STUB_TARGET'
    WHEN normalized_prosrc_sha256 = '4a44fb88883c167ae853f258186719e7607e52fa2cabc00135673fc3eb46b6e0' THEN 'MATCH_3STATE_20261220_PENDING'
    WHEN normalized_prosrc_sha256 = '514e3f1406a7e9c8217a84a1c3b0203d9eea23199a9beaa9943750a91d6ecbdc' THEN 'MATCH_3STATE_20261220_JOB'
    ELSE 'UNCLASSIFIED_HASH_CAPTURE_FULL_DEF'
  END AS detected_revision,
  normalized_prosrc_sha256,
  prosecdef,
  provolatile,
  owner_role,
  owner_matches_payment_requests,
  search_path_ok,
  public_exec,
  anon_exec,
  authenticated_exec,
  service_role_exec,
  strict_acl_allowlist_ok,
  has_buggy_42703_order_by,
  mentions_server_now,
  mentions_lease_expires_at,
  mentions_already_deleted_paths,
  mentions_rejected_reservation_paths,
  mentions_stale_lease_rejected,
  mentions_allow_deletion_confirmation,
  mentions_post_delete_refs
FROM fn_rows
ORDER BY function_name, schema_name NULLS LAST, arg_types NULLS LAST;

-- BP4. Full pg_get_functiondef() export for diffing & live baseline capture
-- NOTE: Export this query result completely (CSV/JSON) without truncation.
SELECT
  'BP4_full_function_definitions' AS check_name,
  n.nspname AS schema_name,
  p.proname AS function_name,
  pg_catalog.oidvectortypes(p.proargtypes) AS arg_types,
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
  ) AS normalized_prosrc_sha256,
  pg_catalog.pg_get_functiondef(p.oid) AS function_definition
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
ORDER BY n.nspname, p.proname, arg_types;

-- BP5. All triggers on sdr, wdsc, and every trigger invoking guard_reserved_storage_paths
--      or validate_storage_deletion_reservation_transition
SELECT
  'BP5_triggers_inventory' AS check_name,
  tn.nspname AS table_schema,
  c.relname AS table_name,
  tg.tgname AS trigger_name,
  tg.tgenabled::text AS trigger_enabled_mode,
  pn.nspname || '.' || p.proname AS trigger_function,
  pg_catalog.pg_get_triggerdef(tg.oid) AS trigger_definition
FROM pg_catalog.pg_trigger tg
JOIN pg_catalog.pg_class c ON c.oid = tg.tgrelid
JOIN pg_catalog.pg_namespace tn ON tn.oid = c.relnamespace
JOIN pg_catalog.pg_proc p ON p.oid = tg.tgfoid
JOIN pg_catalog.pg_namespace pn ON pn.oid = p.pronamespace
WHERE NOT tg.tgisinternal
  AND (
    c.oid IN (
      pg_catalog.to_regclass('public.storage_deletion_reservations'),
      pg_catalog.to_regclass('public.website_deletion_storage_cleanups')
    )
    OR p.proname IN (
      'guard_reserved_storage_paths',
      'validate_storage_deletion_reservation_transition'
    )
  )
ORDER BY tn.nspname, c.relname, tg.tgname;

-- BP6. All indexes on storage_deletion_reservations & exact watched-index predicate check
SELECT
  'BP6_sdr_indexes' AS check_name,
  c.relname AS index_name,
  i.indisvalid,
  i.indisready,
  i.indisunique,
  pg_catalog.pg_get_expr(i.indpred, i.indrelid) AS predicate_expr,
  (
    c.relname = 'idx_storage_deletion_reservations_watched_lower'
    AND i.indisvalid
    AND i.indisready
    AND COALESCE(pg_catalog.pg_get_expr(i.indpred, i.indrelid), '') ILIKE '%reserved%'
    AND COALESCE(pg_catalog.pg_get_expr(i.indpred, i.indrelid), '') ILIKE '%failed%'
    AND COALESCE(pg_catalog.pg_get_expr(i.indpred, i.indrelid), '') ILIKE '%manual_review%'
    AND COALESCE(pg_catalog.pg_get_expr(i.indpred, i.indrelid), '') ILIKE '%deleted%'
  ) AS covers_all_4_watched_6state_statuses,
  pg_catalog.pg_get_indexdef(i.indexrelid) AS index_definition
FROM pg_catalog.pg_index i
JOIN pg_catalog.pg_class c ON c.oid = i.indexrelid
WHERE i.indrelid = pg_catalog.to_regclass('public.storage_deletion_reservations')
ORDER BY c.relname;

-- BP7. Client table privileges (must stay locked down)
SELECT
  'BP7_table_privileges' AS check_name,
  pg_catalog.has_table_privilege('anon', 'public.storage_deletion_reservations', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE') AS anon_sdr_any,
  pg_catalog.has_table_privilege('authenticated', 'public.storage_deletion_reservations', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE') AS auth_sdr_any,
  pg_catalog.has_table_privilege('anon', 'public.website_deletion_storage_cleanups', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE') AS anon_wdsc_any,
  pg_catalog.has_table_privilege('authenticated', 'public.website_deletion_storage_cleanups', 'INSERT, UPDATE, DELETE, TRUNCATE') AS auth_wdsc_write;

-- BP8. Reservation counts by status (aggregate counts only — no customer data)
SELECT
  'BP8_sdr_status_counts' AS check_name,
  status,
  COUNT(*)::bigint AS row_count,
  COUNT(*) FILTER (WHERE expires_at IS NOT NULL AND expires_at <= NOW())::bigint AS wall_clock_expired_count,
  COUNT(*) FILTER (WHERE verification_token IS NOT NULL)::bigint AS with_token_count,
  COUNT(*) FILTER (WHERE referenced_by_table IS NOT NULL)::bigint AS with_referenced_by_table_count,
  COUNT(*) FILTER (WHERE aborted_reason IS NOT NULL)::bigint AS with_aborted_reason_count
FROM public.storage_deletion_reservations
GROUP BY status
ORDER BY status;

-- BP9. Cleanup job counts by status (aggregate counts only — no customer data)
SELECT
  'BP9_wdsc_status_counts' AS check_name,
  cleanup_status,
  COUNT(*)::bigint AS row_count,
  COUNT(*) FILTER (WHERE owner_user_id IS NULL)::bigint AS ownerless_count,
  COUNT(*) FILTER (WHERE manual_review_required IS TRUE)::bigint AS manual_review_required_count,
  COUNT(*) FILTER (WHERE COALESCE(jsonb_array_length(failed_object_paths), 0) > 0)::bigint AS with_failed_paths_count,
  COUNT(*) FILTER (WHERE COALESCE(jsonb_array_length(manual_review_paths), 0) > 0)::bigint AS with_manual_paths_count
FROM public.website_deletion_storage_cleanups
GROUP BY cleanup_status
ORDER BY cleanup_status;

-- BP10. Deterministic architecture classification & baseline verdict
WITH sdr_class AS (
  SELECT
    CASE
      WHEN EXISTS (
        SELECT 1
        FROM pg_catalog.pg_constraint con
        WHERE con.conrelid = pg_catalog.to_regclass('public.storage_deletion_reservations')
          AND con.contype = 'c'
          AND (
            SELECT ARRAY_AGG(DISTINCT lower(m[1]) ORDER BY lower(m[1]))
            FROM pg_catalog.regexp_matches(pg_catalog.pg_get_constraintdef(con.oid), '''([a-z_]+)''::text', 'g') AS m
          ) = ARRAY['deleted', 'failed', 'manual_review', 'referenced_aborted', 'released', 'reserved']::text[]
      ) THEN 'EXACT_6_STATE'
      WHEN EXISTS (
        SELECT 1
        FROM pg_catalog.pg_constraint con
        WHERE con.conrelid = pg_catalog.to_regclass('public.storage_deletion_reservations')
          AND con.contype = 'c'
          AND (
            SELECT ARRAY_AGG(DISTINCT lower(m[1]) ORDER BY lower(m[1]))
            FROM pg_catalog.regexp_matches(pg_catalog.pg_get_constraintdef(con.oid), '''([a-z_]+)''::text', 'g') AS m
          ) = ARRAY['deleted', 'referenced_aborted', 'reserved']::text[]
      ) THEN 'EXACT_3_STATE'
      ELSE 'OTHER_OR_MISSING'
    END AS check_architecture
),
flags AS (
  SELECT
    (SELECT check_architecture FROM sdr_class) AS sdr_check_architecture,
    (pg_catalog.to_regprocedure('public.validate_storage_deletion_reservation_transition()') IS NOT NULL) AS has_transition_fn,
    EXISTS (
      SELECT 1
      FROM pg_catalog.pg_trigger tg
      WHERE tg.tgrelid = pg_catalog.to_regclass('public.storage_deletion_reservations')
        AND NOT tg.tgisinternal
        AND tg.tgname = 'trg_validate_storage_deletion_reservation_transition'
        AND tg.tgenabled IN ('O', 'A')
    ) AS has_active_transition_trigger,
    (
      SELECT COUNT(*)
      FROM pg_catalog.pg_proc p
      JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public' AND p.proname = 'admin_recover_storage_deletion_reservation'
    ) > 0 AS has_recover_rpc,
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
    ) AS has_6state_watched_index,
    EXISTS (
      SELECT 1
      FROM pg_catalog.pg_proc p
      WHERE p.oid = pg_catalog.to_regprocedure('public.admin_verify_storage_paths_for_deletion(uuid, jsonb, uuid, uuid)')
        AND pg_catalog.strpos(pg_catalog.pg_get_functiondef(p.oid), 'serverNow') > 0
        AND pg_catalog.strpos(pg_catalog.pg_get_functiondef(p.oid), 'leaseExpiresAt') > 0
        AND pg_catalog.strpos(pg_catalog.pg_get_functiondef(p.oid), 'alreadyDeletedPaths') > 0
    ) AS verify_has_api_lease_contract,
    EXISTS (
      SELECT 1
      FROM pg_catalog.pg_proc p
      WHERE p.oid = pg_catalog.to_regprocedure('public.admin_record_website_storage_cleanup_result(uuid, uuid, text, integer, jsonb, text, jsonb, jsonb, uuid)')
        AND pg_catalog.strpos(pg_catalog.pg_get_functiondef(p.oid), 'rejectedReservationPaths') > 0
        AND pg_catalog.strpos(pg_catalog.pg_get_functiondef(p.oid), 'staleLeaseRejected') > 0
    ) AS record_has_fencing_contract
)
SELECT
  'BP10_architecture_verdict' AS check_name,
  sdr_check_architecture,
  has_transition_fn,
  has_active_transition_trigger,
  has_recover_rpc,
  has_6state_watched_index,
  verify_has_api_lease_contract,
  record_has_fencing_contract,
  CASE
    WHEN sdr_check_architecture = 'EXACT_6_STATE'
     AND has_6state_watched_index
     AND verify_has_api_lease_contract
     AND record_has_fencing_contract
      THEN 'DETECTED_6STATE_API_CONTRACT_PRESENT_VERIFY_HASHES'
    WHEN sdr_check_architecture = 'EXACT_6_STATE'
      THEN 'DETECTED_6STATE_REQUIRES_FORWARD_RECONCILIATION'
    WHEN sdr_check_architecture = 'EXACT_3_STATE'
      THEN 'DETECTED_3STATE_ARCHITECTURE_DO_NOT_RUN_6STATE_MIGRATION_BLIND'
    ELSE 'BLOCKED_UNKNOWN_ARCHITECTURE_INSPECT_BP1_TO_BP9'
  END AS routing_verdict
FROM flags;
