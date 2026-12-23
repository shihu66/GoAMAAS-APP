-- ==============================================================================
-- GoAMAAS General Preserved-Store Asset Provenance — PREFLIGHT (Read-Only)
-- File: proposed_migrations/20261226_general_preserved_store_asset_provenance_preflight.sql
--
-- Accepts ONLY exact post-20261224 OR exact post-20261225 baseline hashes;
-- fails to match on any other hash or missing column/constraint/trigger.
-- Guarantees: STRICTLY READ-ONLY SELECT; zero DDL, zero DML, zero side effects.
-- ==============================================================================

WITH expected_fns AS (
  SELECT *
  FROM (VALUES
    ('public.extract_text_website_asset_paths(text)', 'cf718815f956d4177765ba5572b7b26a7673484d28e8193b7066123e6ffbe4d7', 'cf718815f956d4177765ba5572b7b26a7673484d28e8193b7066123e6ffbe4d7'),
    ('public.extract_text_uncertain_storage_refs(text)', '49f7deffe3213abd503b44bc4386710b3c904b278b09953535e9336cf511e9a1', '49f7deffe3213abd503b44bc4386710b3c904b278b09953535e9336cf511e9a1'),
    ('public.find_surviving_website_asset_references(text[], uuid, uuid[], uuid)', '9b370f437f19a29f443354c63bc7ff6d7040a39f5c3cdf40380196ac2c9e6d0e', '9b370f437f19a29f443354c63bc7ff6d7040a39f5c3cdf40380196ac2c9e6d0e'),
    ('public.guard_reserved_storage_paths()', 'f90794932c694acc90051d95d0899de30f5b471f96b7832b4014885e1a9fb2da', 'f90794932c694acc90051d95d0899de30f5b471f96b7832b4014885e1a9fb2da'),
    ('public.admin_delete_subscribed_website(uuid)', 'b1a63ee6461d15fcb4ee277afd3129ae3cf83eb48b10495d5c2f9ea06f9cbe99', 'b1a63ee6461d15fcb4ee277afd3129ae3cf83eb48b10495d5c2f9ea06f9cbe99'),
    ('public.admin_verify_storage_paths_for_deletion(uuid, jsonb, uuid, uuid)', '90b54be3fcfd5ef044685cd483fd1be380983033340631b16e1aeb9e1cf41787', '90b54be3fcfd5ef044685cd483fd1be380983033340631b16e1aeb9e1cf41787'),
    ('public.admin_record_website_storage_cleanup_result(uuid, uuid, text, integer, jsonb, text, jsonb, jsonb, uuid)', 'b466f9b257600c675f184893af724d26e2323ab7c47a6ab6f419f49056850c89', 'b466f9b257600c675f184893af724d26e2323ab7c47a6ab6f419f49056850c89'),
    ('public.admin_recover_storage_deletion_reservation(uuid, uuid, jsonb, text, text)', '1576e2b933565da474ffa6a403e529a8b0c27d99e7152d4d45b97cd4fe49ba4b', '1576e2b933565da474ffa6a403e529a8b0c27d99e7152d4d45b97cd4fe49ba4b'),
    ('public.admin_get_pending_website_storage_cleanups(uuid, integer)', '49063fcef7297b57754607afec06951d80fd62123ba84a7158e05f8b281cbb0b', '49063fcef7297b57754607afec06951d80fd62123ba84a7158e05f8b281cbb0b'),
    ('public.admin_get_website_storage_cleanup_job(uuid, uuid)', 'cfee00eeb970fae04b4cf2fcb79b02730ad3c73bb1f754e9547d3fc8e2d0094e', 'cfee00eeb970fae04b4cf2fcb79b02730ad3c73bb1f754e9547d3fc8e2d0094e'),
    ('public.validate_storage_deletion_reservation_transition()', '0e8b8509358b20d9ba261a33e00093b3c5636b764759c32ca3bc5840769c7ca4', '0e8b8509358b20d9ba261a33e00093b3c5636b764759c32ca3bc5840769c7ca4'),
    ('public.admin_detect_uninventoried_erasure_tables()', '5ca85a679960b8b8f819f24056b3a62a47642081af6bb5b0e71e80663dc103d8', '5ca85a679960b8b8f819f24056b3a62a47642081af6bb5b0e71e80663dc103d8'),
    ('public.diagnose_storage_path_references(text[], uuid, uuid[], uuid)', 'f258ad8df0ed98ed13ab2c64cfe69c1ea8c600a6923b5e87ed568f9f939f2cf1', 'f258ad8df0ed98ed13ab2c64cfe69c1ea8c600a6923b5e87ed568f9f939f2cf1'),
    ('public.admin_list_website_erasure_jobs(uuid, text, integer)', '9cc3cf0739291c680a861efe7cf63329406235fa99f003ed0854c695247b43b9', '9cc3cf0739291c680a861efe7cf63329406235fa99f003ed0854c695247b43b9'),
    ('public.admin_permanently_delete_website(uuid, uuid, text, text)', '9a09ac850ff22e9b024a72f5d018c528384ccd8d778a396b060d1ca9b111b64e', 'af20003578ef76c1a76759930a4f834eca720d05de2c8ab07fd2f9134b1b5566'),
    ('public.admin_get_website_erasure_diagnostics(uuid, uuid)', '065e3e595ae72b4576cf064c3e4873470174336d4ffd647a3e334ca3bd9b34cf', 'f321c4900406ecc4dcf2836d0fddb8df6bb346d41426b99310be3b9bc9dc0174'),
    ('public.admin_reverify_website_erasure_paths(uuid, uuid, jsonb, text)', '3f15c98edefc71d01abfdb9960560e1c4bdc6850df0fc75c96cb5c6068e23b54', 'acf77eb2cfa479731bdeb4808442adf67860c049ed5ace0eb3fc74f37e1be921')
  ) AS e(sig, sha_20261224, sha_20261225)
),
actual_fns AS (
  SELECT
    e.sig,
    e.sha_20261224,
    e.sha_20261225,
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
    ) AS actual_sha,
    pg_catalog.has_function_privilege('anon', e.sig, 'EXECUTE') AS anon_exec,
    pg_catalog.has_function_privilege('authenticated', e.sig, 'EXECUTE') AS auth_exec,
    pg_catalog.has_function_privilege('service_role', e.sig, 'EXECUTE') AS svc_exec
  FROM expected_fns e
  LEFT JOIN pg_catalog.pg_proc p ON p.oid = pg_catalog.to_regprocedure(e.sig)
),
schema_guards AS (
  SELECT
    (SELECT COALESCE((
      SELECT ARRAY_AGG(DISTINCT lower(m[1]) ORDER BY lower(m[1]))
      FROM pg_catalog.pg_constraint con
      CROSS JOIN LATERAL pg_catalog.regexp_matches(
        pg_catalog.pg_get_constraintdef(con.oid),
        '''([a-z_]+)''::text',
        'g'
      ) AS m
      WHERE con.conrelid = pg_catalog.to_regclass('public.storage_deletion_reservations')
        AND con.contype = 'c'
        AND (con.conname ILIKE '%status%' OR pg_catalog.pg_get_constraintdef(con.oid) ILIKE '%status%')
    ), ARRAY[]::TEXT[]) = ARRAY['deleted', 'failed', 'manual_review', 'referenced_aborted', 'released', 'reserved']::TEXT[]) AS exact_6state_ok,
    EXISTS (
      SELECT 1
      FROM pg_catalog.pg_trigger t
      WHERE t.tgrelid = pg_catalog.to_regclass('public.storage_deletion_reservations')
        AND NOT t.tgisinternal
        AND t.tgenabled <> 'D'
    ) AS transition_trigger_ok,
    EXISTS (
      SELECT 1
      FROM information_schema.columns c
      WHERE c.table_schema = 'public'
        AND c.table_name = 'website_deletion_storage_cleanups'
        AND c.column_name = 'erasure_metadata'
    ) AS erasure_metadata_col_ok
)
SELECT
  a.sig AS fn_signature,
  a.actual_sha,
  CASE
    WHEN a.actual_sha = a.sha_20261225 THEN '20261225'
    WHEN a.actual_sha = a.sha_20261224 THEN '20261224'
    ELSE 'DRIFT_OR_MISSING'
  END AS baseline_version,
  (a.actual_sha IN (a.sha_20261224, a.sha_20261225)) AS hash_match,
  (NOT a.anon_exec AND NOT a.auth_exec AND a.svc_exec) AS acl_ok,
  s.exact_6state_ok,
  s.transition_trigger_ok,
  s.erasure_metadata_col_ok
FROM actual_fns a
CROSS JOIN schema_guards s
ORDER BY a.sig;
