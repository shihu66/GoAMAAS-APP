-- ==============================================================================
-- GoAMAAS Website Data Erasure Engine — STRICTLY READ-ONLY PREFLIGHT
-- File: proposed_migrations/20261223_website_data_erasure_engine_preflight.sql
--
-- Target: Production (rqmgnewipgqgmvzpbrfn)
-- Guarantees: SELECT-only; zero DDL, zero DML, zero side effects.
-- Run BEFORE applying proposed_migrations/20261223_website_data_erasure_engine.sql
-- ==============================================================================

WITH fn_hashes AS (
  SELECT
    e.sig,
    e.expected_sha,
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
    ) AS actual_sha
  FROM (VALUES
    ('public.admin_delete_subscribed_website(uuid)', 'b1a63ee6461d15fcb4ee277afd3129ae3cf83eb48b10495d5c2f9ea06f9cbe99'),
    ('public.admin_get_pending_website_storage_cleanups(uuid, integer)', '49063fcef7297b57754607afec06951d80fd62123ba84a7158e05f8b281cbb0b'),
    ('public.admin_get_website_storage_cleanup_job(uuid, uuid)', 'cfee00eeb970fae04b4cf2fcb79b02730ad3c73bb1f754e9547d3fc8e2d0094e'),
    ('public.admin_permanently_delete_website(uuid, uuid, text, text)', 'af140ff3c6cba19d3133592cee7b883138074b5f0cca6bc30d5eaaa751e48288'),
    ('public.admin_record_website_storage_cleanup_result(uuid, uuid, text, integer, jsonb, text, jsonb, jsonb, uuid)', 'b466f9b257600c675f184893af724d26e2323ab7c47a6ab6f419f49056850c89'),
    ('public.admin_recover_storage_deletion_reservation(uuid, uuid, jsonb, text, text)', '1576e2b933565da474ffa6a403e529a8b0c27d99e7152d4d45b97cd4fe49ba4b'),
    ('public.admin_verify_storage_paths_for_deletion(uuid, jsonb, uuid, uuid)', '90b54be3fcfd5ef044685cd483fd1be380983033340631b16e1aeb9e1cf41787'),
    ('public.guard_reserved_storage_paths()', '67bfebf7d09026ff3f2e9e53725b708b0a99abc5ed3ae7ac37131e2771c77d46'),
    ('public.validate_storage_deletion_reservation_transition()', '64d073796bef0b55e9674758215f7e9de4890b4438fbc45aceb02661fca8e262')
  ) AS e(sig, expected_sha)
  LEFT JOIN pg_catalog.pg_proc p ON p.oid = pg_catalog.to_regprocedure(e.sig)
),
table_presence AS (
  SELECT
    t.tbl,
    (pg_catalog.to_regclass('public.' || t.tbl) IS NOT NULL) AS exists_live
  FROM (VALUES
    ('website_blog_posts'),
    ('product_categories'),
    ('product_category_assignments'),
    ('business_module_records'),
    ('merchant_checkout_settings'),
    ('merchant_payment_gateway_secrets')
  ) AS t(tbl)
)
SELECT
  (SELECT bool_and(actual_sha = expected_sha) FROM fn_hashes) AS all_post_20261222_hashes_match,
  (SELECT jsonb_agg(jsonb_build_object('sig', sig, 'match', actual_sha = expected_sha, 'actual', actual_sha)) FROM fn_hashes) AS function_checks,
  (SELECT jsonb_object_agg(tbl, exists_live) FROM table_presence) AS optional_module_tables;
