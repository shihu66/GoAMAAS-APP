-- START: GoAMAAS Staging Preflight Audit Header
-- STRICTLY READ-ONLY STAGING PREFLIGHT AUDIT
-- File: proposed_migrations/20261217_multi_category_products_staging_preflight_audit.sql
-- Target Supabase Project: umiheyukaddfaupsyooh (STAGING ONLY)
--
-- Audited Against:
--   - proposed_migrations/20261217_multi_category_products_consolidated.sql
--   - proposed_migrations/20261217_multi_category_products_consolidated_rollback.sql
--   - proposed_migrations/20261217_multi_category_products_verification_and_tests.sql
--   - Superseded drafts: 20261215_product_categories_system.sql,
--                        20261216_multi_category_products_junction.sql
--
-- READ-ONLY GUARANTEE:
--   - Pure SELECT / WITH ... SELECT statements only (10 statements total).
--   - Zero mutating statements (no DML, DDL, DCL, TCL, DO, SET/set_config,
--     NOTIFY, COPY, CALL, VACUUM, ANALYZE, LOCK, or EXECUTE).
--   - Do NOT run against Production (rqmgnewipgqgmvzpbrfn).
--   - Target tables (product_categories, product_category_assignments,
--     product_category_migration_state) and optional/draft columns are queried
--     via pg_catalog / to_jsonb so a clean staging DB will not error.
--
-- USAGE:
--   - Queries 1-9 return raw catalog/definition inventories & baseline snapshots.
--   - Query 10 (FINAL statement) returns all 40 checks (PASS / FAIL /
--     MANUAL_REVIEW_REQUIRED), summary row Z01, and verdict row Z99
--     (SAFE_TO_RUN_STAGING_MIGRATION, MANUAL_REVIEW_REQUIRED, or
--     NOT_SAFE_TO_RUN_STAGING_MIGRATION) in one result set.
-- END: GoAMAAS Staging Preflight Audit Header

-- QUERY 1: Session context, version, and Supabase roles
SELECT
  pg_catalog.current_database()::text AS database_name,
  current_user::text AS current_user_role,
  session_user::text AS session_user_role,
  pg_catalog.current_setting('server_version') AS server_version,
  pg_catalog.now() AS audited_at_utc,
  (SELECT r.rolsuper FROM pg_catalog.pg_roles r WHERE r.rolname = current_user) AS is_superuser,
  (SELECT string_agg(
      r.rolname || '(super=' || r.rolsuper || ',bypassrls=' || r.rolbypassrls || ',login=' || r.rolcanlogin || ')',
      ', ' ORDER BY r.rolname)
     FROM pg_catalog.pg_roles r
    WHERE r.rolname IN ('postgres', 'anon', 'authenticated', 'service_role')) AS supabase_roles,
  (pg_catalog.to_regclass('supabase_migrations.schema_migrations') IS NOT NULL) AS has_schema_migrations_tbl;

-- QUERY 2: Relevant tables/views, relation kinds, RLS flags, and estimated rows
SELECT
  n.nspname::text AS schema_name,
  c.relname::text AS relation_name,
  CASE c.relkind
    WHEN 'r' THEN 'ordinary_table' WHEN 'p' THEN 'partitioned_table'
    WHEN 'v' THEN 'view' WHEN 'm' THEN 'materialized_view'
    WHEN 'f' THEN 'foreign_table' ELSE c.relkind::text
  END AS relation_kind,
  pg_catalog.pg_get_userbyid(c.relowner)::text AS owner_role,
  c.relrowsecurity AS rls_enabled,
  c.relforcerowsecurity AS force_rls,
  COALESCE(st.n_live_tup, c.reltuples::bigint) AS estimated_live_rows
FROM pg_catalog.pg_class c
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
LEFT JOIN pg_catalog.pg_stat_user_tables st ON st.relid = c.oid
WHERE (n.nspname = 'public' AND (
        c.relname IN ('stores', 'subscribed_websites', 'products',
                      'product_categories', 'product_category_assignments',
                      'product_category_migration_state')
        OR LOWER(c.relname) LIKE '%categor%'))
   OR (n.nspname = 'auth' AND c.relname = 'users')
ORDER BY n.nspname, c.relname;

-- QUERY 3: Column definitions on base and target tables
SELECT
  n.nspname::text AS schema_name,
  c.relname::text AS table_name,
  a.attnum AS ordinal_position,
  a.attname::text AS column_name,
  pg_catalog.format_type(a.atttypid, a.atttypmod) AS data_type,
  a.attnotnull AS is_not_null,
  pg_catalog.pg_get_expr(ad.adbin, ad.adrelid) AS default_expr
FROM pg_catalog.pg_class c
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
JOIN pg_catalog.pg_attribute a ON a.attrelid = c.oid
LEFT JOIN pg_catalog.pg_attrdef ad ON ad.adrelid = a.attrelid AND ad.adnum = a.attnum
WHERE a.attnum > 0 AND NOT a.attisdropped AND c.relkind IN ('r', 'p')
  AND ((n.nspname = 'public' AND c.relname IN (
          'stores', 'subscribed_websites', 'products',
          'product_categories', 'product_category_assignments', 'product_category_migration_state'))
       OR (n.nspname = 'auth' AND c.relname = 'users' AND a.attname IN ('id', 'email')))
ORDER BY n.nspname, c.relname, a.attnum;

-- QUERY 4: Foreign keys and explicit ON DELETE rule flags
SELECT
  srcn.nspname || '.' || src.relname AS source_table,
  (SELECT string_agg(a.attname::text, ', ' ORDER BY u.ord)
     FROM unnest(con.conkey) WITH ORDINALITY AS u(attnum, ord)
     JOIN pg_catalog.pg_attribute a ON a.attrelid = src.oid AND a.attnum = u.attnum) AS source_columns,
  refn.nspname || '.' || ref.relname AS referenced_table,
  (SELECT string_agg(a.attname::text, ', ' ORDER BY u.ord)
     FROM unnest(con.confkey) WITH ORDINALITY AS u(attnum, ord)
     JOIN pg_catalog.pg_attribute a ON a.attrelid = ref.oid AND a.attnum = u.attnum) AS referenced_columns,
  con.conname::text AS constraint_name,
  CASE con.confdeltype
    WHEN 'c' THEN 'ON DELETE CASCADE' WHEN 'n' THEN 'ON DELETE SET NULL'
    WHEN 'd' THEN 'ON DELETE SET DEFAULT' WHEN 'r' THEN 'ON DELETE RESTRICT'
    WHEN 'a' THEN 'ON DELETE NO ACTION' ELSE con.confdeltype::text
  END AS on_delete_rule,
  con.convalidated AS is_validated,
  CASE
    WHEN srcn.nspname = 'public' AND src.relname IN ('product_categories', 'product_category_assignments')
         AND con.confdeltype = 'n' THEN 'FLAG_SET_NULL_BLOCKER'
    WHEN srcn.nspname = 'public' AND src.relname IN ('product_categories', 'product_category_assignments')
         AND con.confdeltype <> 'c' THEN 'FLAG_NON_CASCADE_BLOCKER'
    WHEN srcn.nspname = 'public' AND src.relname = 'products'
         AND refn.nspname = 'public' AND ref.relname = 'product_categories' THEN 'FLAG_20261215_DRAFT_FK'
    WHEN con.confdeltype = 'n' THEN 'FLAG_SET_NULL_REVIEW'
    ELSE 'OK'
  END AS fk_audit_flag,
  pg_catalog.pg_get_constraintdef(con.oid) AS constraint_definition
FROM pg_catalog.pg_constraint con
JOIN pg_catalog.pg_class src ON src.oid = con.conrelid
JOIN pg_catalog.pg_namespace srcn ON srcn.oid = src.relnamespace
JOIN pg_catalog.pg_class ref ON ref.oid = con.confrelid
JOIN pg_catalog.pg_namespace refn ON refn.oid = ref.relnamespace
WHERE con.contype = 'f'
  AND ((srcn.nspname = 'public' AND src.relname IN (
          'products', 'product_categories', 'product_category_assignments', 'product_category_migration_state'))
       OR (refn.nspname = 'public' AND ref.relname IN (
          'product_categories', 'product_category_assignments', 'product_category_migration_state')))
ORDER BY source_table, source_columns, constraint_name;

-- QUERY 5: Constraints (PK/UNIQUE/CHECK) and indexes on products & target tables
SELECT 'CONSTRAINT' AS object_kind, c.relname::text AS table_name, con.conname::text AS object_name,
       CASE con.contype WHEN 'p' THEN 'PRIMARY KEY' WHEN 'u' THEN 'UNIQUE'
                        WHEN 'c' THEN 'CHECK' WHEN 'x' THEN 'EXCLUSION' ELSE con.contype::text END AS subtype,
       pg_catalog.pg_get_constraintdef(con.oid) AS definition
FROM pg_catalog.pg_constraint con
JOIN pg_catalog.pg_class c ON c.oid = con.conrelid
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND con.contype IN ('p', 'u', 'c', 'x')
  AND c.relname IN ('products', 'product_categories', 'product_category_assignments', 'product_category_migration_state')
UNION ALL
SELECT 'INDEX', t.relname::text, i.relname::text,
       CASE WHEN ix.indisunique THEN 'UNIQUE INDEX' ELSE 'INDEX' END,
       pg_catalog.pg_get_indexdef(i.oid)
FROM pg_catalog.pg_index ix
JOIN pg_catalog.pg_class t ON t.oid = ix.indrelid
JOIN pg_catalog.pg_class i ON i.oid = ix.indexrelid
JOIN pg_catalog.pg_namespace n ON n.oid = t.relnamespace
WHERE n.nspname = 'public'
  AND t.relname IN ('products', 'product_categories', 'product_category_assignments', 'product_category_migration_state')
ORDER BY table_name, object_kind, object_name;

-- QUERY 6: Non-internal triggers on relevant tables
SELECT
  n.nspname || '.' || c.relname AS table_name,
  t.tgname::text AS trigger_name,
  CASE t.tgenabled WHEN 'O' THEN 'ENABLED' WHEN 'D' THEN 'DISABLED'
                   WHEN 'R' THEN 'REPLICA' WHEN 'A' THEN 'ALWAYS' ELSE t.tgenabled::text END AS trigger_state,
  pn.nspname || '.' || p.proname || '(' || pg_catalog.oidvectortypes(p.proargtypes) || ')' AS trigger_function,
  pg_catalog.pg_get_triggerdef(t.oid) AS trigger_definition
FROM pg_catalog.pg_trigger t
JOIN pg_catalog.pg_class c ON c.oid = t.tgrelid
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
JOIN pg_catalog.pg_proc p ON p.oid = t.tgfoid
JOIN pg_catalog.pg_namespace pn ON pn.oid = p.pronamespace
WHERE NOT t.tgisinternal AND n.nspname = 'public'
  AND c.relname IN ('stores', 'subscribed_websites', 'products',
                    'product_categories', 'product_category_assignments', 'product_category_migration_state')
ORDER BY table_name, trigger_name;

-- QUERY 7: Relevant functions (required helpers, adjacent helpers, draft & target)
SELECT
  n.nspname::text AS schema_name,
  p.proname::text AS function_name,
  pg_catalog.pg_get_function_identity_arguments(p.oid) AS identity_args,
  pg_catalog.format_type(p.prorettype, NULL) AS return_type,
  pg_catalog.pg_get_userbyid(p.proowner)::text AS owner_role,
  p.prosecdef AS is_security_definer,
  p.provolatile::text AS volatility,
  p.proconfig AS function_config,
  (SELECT string_agg(COALESCE(r.rolname, 'PUBLIC') || ':' || x.privilege_type, ', '
                     ORDER BY COALESCE(r.rolname, 'PUBLIC'), x.privilege_type)
     FROM pg_catalog.aclexplode(COALESCE(p.proacl, pg_catalog.acldefault('f', p.proowner))) x
     LEFT JOIN pg_catalog.pg_roles r ON r.oid = x.grantee) AS function_acl,
  CASE WHEN p.prokind = 'f' AND n.nspname = 'public' THEN pg_catalog.pg_get_functiondef(p.oid) END AS function_definition
FROM pg_catalog.pg_proc p
JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
WHERE (n.nspname = 'public' AND (
        p.proname IN ('can_access_store', 'can_manage_store', 'is_admin',
                      'protect_tenant_store_id', 'validate_product_website_scope',
                      'is_website_publicly_live', 'is_website_subscription_active',
                      'validate_product_category_scope', 'validate_product_category_assignment',
                      'validate_product_category_assignment_scope',
                      'can_public_view_product_category', 'can_public_view_product_category_assignment')
        OR LOWER(p.proname) LIKE '%product_categor%'))
   OR (n.nspname = 'auth' AND p.proname = 'uid')
   OR (p.proname = 'gen_random_uuid' AND p.pronargs = 0 AND n.nspname IN ('pg_catalog', 'public', 'extensions'))
ORDER BY n.nspname, p.proname, identity_args;

-- QUERY 8: RLS policies and table privilege matrix
SELECT 'POLICY' AS entry_kind, pol.tablename::text AS table_name, pol.policyname::text AS name_or_grantee,
       pol.cmd::text || ' (' || pol.permissive::text || ') TO ' || array_to_string(pol.roles::text[], ', ') AS scope_or_privileges,
       pol.qual AS using_expr, pol.with_check AS with_check_expr
FROM pg_catalog.pg_policies pol
WHERE pol.schemaname = 'public'
  AND pol.tablename IN ('products', 'product_categories', 'product_category_assignments', 'product_category_migration_state')
UNION ALL
SELECT 'TABLE_ACL', c.relname::text, COALESCE(r.rolname, 'PUBLIC')::text,
       string_agg(x.privilege_type, ', ' ORDER BY x.privilege_type), NULL::text, NULL::text
FROM pg_catalog.pg_class c
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
CROSS JOIN LATERAL pg_catalog.aclexplode(COALESCE(c.relacl, pg_catalog.acldefault('r', c.relowner))) x
LEFT JOIN pg_catalog.pg_roles r ON r.oid = x.grantee
WHERE n.nspname = 'public'
  AND c.relname IN ('products', 'product_categories', 'product_category_assignments', 'product_category_migration_state')
GROUP BY c.relname, COALESCE(r.rolname, 'PUBLIC')
ORDER BY table_name, entry_kind, name_or_grantee;

-- QUERY 9: Read-only public.products baseline snapshot & legacy backfill preview
WITH raw_tok AS (
  SELECT p.id AS product_id, p.store_id, pg_catalog.btrim(tok.val) AS trimmed
  FROM public.products p
  CROSS JOIN LATERAL pg_catalog.regexp_split_to_table(COALESCE(p.category, ''), '\s*,\s*') AS tok(val)
),
elig AS (
  SELECT rt.product_id, rt.store_id,
         pg_catalog.left(rt.trimmed, 120) AS clean_name,
         pg_catalog.char_length(rt.trimmed) > 120 AS over_120,
         COALESCE(NULLIF(pg_catalog.regexp_replace(pg_catalog.left(
           pg_catalog.regexp_replace(pg_catalog.regexp_replace(
             LOWER(pg_catalog.left(rt.trimmed, 120)), '[^a-z0-9]+', '-', 'g'), '^-+|-+$', '', 'g'),
           80), '-+$', '', 'g'), ''), 'category') AS base_slug
  FROM raw_tok rt
  WHERE rt.store_id IS NOT NULL AND rt.trimmed <> ''
    AND LOWER(rt.trimmed) NOT IN ('uncategorized', 'general')
)
SELECT
  count(*) AS total_products,
  count(*) FILTER (WHERE p.website_id IS NULL) AS null_website_products,
  count(*) FILTER (WHERE p.website_id IS NOT NULL) AS website_bound_products,
  count(*) FILTER (WHERE p.store_id IS NULL) AS null_store_products,
  count(*) FILTER (WHERE p.status = 'active') AS active_products,
  count(*) FILTER (WHERE p.status = 'active'
    AND COALESCE((pg_catalog.to_jsonb(p) ->> 'is_visible')::boolean, TRUE) IS TRUE) AS active_visible_products,
  (SELECT count(*) FROM raw_tok WHERE trimmed = '') AS skipped_blank_tokens,
  (SELECT count(*) FROM raw_tok WHERE LOWER(trimmed) = 'uncategorized') AS skipped_uncategorized_tokens,
  (SELECT count(*) FROM raw_tok WHERE LOWER(trimmed) = 'general') AS skipped_general_tokens,
  (SELECT count(DISTINCT (product_id, LOWER(clean_name))) FROM elig) AS eligible_assignment_pairs,
  (SELECT count(DISTINCT (store_id, LOWER(clean_name))) FROM elig) AS eligible_distinct_categories,
  (SELECT count(*) FROM elig WHERE over_120) AS tokens_exceeding_120_chars,
  (SELECT count(*) FROM (SELECT 1 FROM elig GROUP BY store_id, base_slug HAVING count(DISTINCT LOWER(clean_name)) > 1) s)
    AS store_slug_collision_groups,
  (SELECT count(DISTINCT (store_id, LOWER(clean_name))) FROM elig
    WHERE base_slug = 'category' AND LOWER(clean_name) <> 'category') AS non_ascii_fallback_slugs,
  pg_catalog.md5(COALESCE((
    SELECT string_agg(a.attname || ':' || pg_catalog.format_type(a.atttypid, a.atttypmod), ',' ORDER BY a.attnum)
    FROM pg_catalog.pg_attribute a
    WHERE a.attrelid = pg_catalog.to_regclass('public.products') AND a.attnum > 0 AND NOT a.attisdropped), ''))
    AS products_cols_md5,
  pg_catalog.md5(COALESCE((
    SELECT string_agg(t.tgname, ',' ORDER BY t.tgname)
    FROM pg_catalog.pg_trigger t
    WHERE t.tgrelid = pg_catalog.to_regclass('public.products') AND NOT t.tgisinternal), ''))
    AS products_triggers_md5,
  pg_catalog.md5(COALESCE((
    SELECT string_agg(pol.policyname::text, ',' ORDER BY pol.policyname::text)
    FROM pg_catalog.pg_policies pol
    WHERE pol.schemaname = 'public' AND pol.tablename = 'products'), ''))
    AS products_policies_md5
FROM public.products p;

-- QUERY 10 (FINAL): Consolidated 40-check audit matrix + summary + verdict
WITH
rels AS (
  SELECT n.nspname::text AS s, c.relname::text AS r, c.oid, c.relkind::text AS kind,
         c.relrowsecurity AS rls, c.relforcerowsecurity AS force_rls
  FROM pg_catalog.pg_class c
  JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
  WHERE (n.nspname = 'public' AND (
          c.relname IN ('stores', 'subscribed_websites', 'products',
                        'product_categories', 'product_category_assignments', 'product_category_migration_state')
          OR LOWER(c.relname) LIKE '%categor%'))
     OR (n.nspname = 'auth' AND c.relname = 'users')
),
cols AS (
  SELECT n.nspname::text AS s, c.relname::text AS t, a.attname::text AS col,
         pg_catalog.format_type(a.atttypid, a.atttypmod) AS typ, a.attnotnull AS nn
  FROM pg_catalog.pg_class c
  JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
  JOIN pg_catalog.pg_attribute a ON a.attrelid = c.oid
  WHERE a.attnum > 0 AND NOT a.attisdropped
    AND ((n.nspname = 'public' AND c.relname IN (
            'stores', 'subscribed_websites', 'products',
            'product_categories', 'product_category_assignments', 'product_category_migration_state'))
         OR (n.nspname = 'auth' AND c.relname = 'users'))
),
fks AS (
  SELECT srcn.nspname::text AS ss, src.relname::text AS st, srca.attname::text AS sc,
         refn.nspname::text AS rs, ref.relname::text AS rt, refa.attname::text AS rc,
         con.conname::text AS cname, con.confdeltype::text AS dt, con.convalidated AS val,
         CASE con.confdeltype
           WHEN 'c' THEN 'ON DELETE CASCADE' WHEN 'n' THEN 'ON DELETE SET NULL'
           WHEN 'd' THEN 'ON DELETE SET DEFAULT' WHEN 'r' THEN 'ON DELETE RESTRICT'
           WHEN 'a' THEN 'ON DELETE NO ACTION' ELSE con.confdeltype::text
         END AS rule_lbl,
         pg_catalog.array_length(con.conkey, 1) AS sa, pg_catalog.array_length(con.confkey, 1) AS ra
  FROM pg_catalog.pg_constraint con
  JOIN pg_catalog.pg_class src ON src.oid = con.conrelid
  JOIN pg_catalog.pg_namespace srcn ON srcn.oid = src.relnamespace
  JOIN pg_catalog.pg_attribute srca ON srca.attrelid = src.oid AND srca.attnum = con.conkey[1]
  JOIN pg_catalog.pg_class ref ON ref.oid = con.confrelid
  JOIN pg_catalog.pg_namespace refn ON refn.oid = ref.relnamespace
  JOIN pg_catalog.pg_attribute refa ON refa.attrelid = ref.oid AND refa.attnum = con.confkey[1]
  WHERE con.contype = 'f'
    AND ((srcn.nspname = 'public' AND src.relname IN (
            'products', 'product_categories', 'product_category_assignments', 'product_category_migration_state'))
         OR (refn.nspname = 'public' AND ref.relname IN (
            'product_categories', 'product_category_assignments', 'product_category_migration_state')))
),
uniq_ix AS (
  SELECT t.relname::text AS tbl,
         (SELECT array_agg(a.attname::text ORDER BY k.pos)
            FROM pg_catalog.generate_series(0, ix.indnkeyatts - 1) AS k(pos)
            JOIN pg_catalog.pg_attribute a ON a.attrelid = ix.indrelid AND a.attnum = ix.indkey[k.pos]) AS keys
  FROM pg_catalog.pg_index ix
  JOIN pg_catalog.pg_class t ON t.oid = ix.indrelid
  JOIN pg_catalog.pg_namespace n ON n.oid = t.relnamespace
  WHERE n.nspname = 'public' AND ix.indisunique AND ix.indisvalid AND ix.indpred IS NULL
    AND t.relname IN ('stores', 'subscribed_websites', 'products', 'product_categories', 'product_category_assignments')
),
sf AS (
  SELECT
    EXISTS (SELECT 1 FROM rels WHERE s = 'public' AND r = 'product_categories') AS has_pc,
    (SELECT kind FROM rels WHERE s = 'public' AND r = 'product_categories') AS pc_kind,
    EXISTS (SELECT 1 FROM rels WHERE s = 'public' AND r = 'product_category_assignments') AS has_pca,
    (SELECT kind FROM rels WHERE s = 'public' AND r = 'product_category_assignments') AS pca_kind,
    EXISTS (SELECT 1 FROM rels WHERE s = 'public' AND r = 'product_category_migration_state') AS has_pcms,
    (SELECT kind FROM rels WHERE s = 'public' AND r = 'product_category_migration_state') AS pcms_kind
),
req_tcols(tbl, col, typ) AS (VALUES
  ('product_categories', 'id', 'uuid'), ('product_categories', 'store_id', 'uuid'),
  ('product_categories', 'website_id', 'uuid'), ('product_categories', 'name', 'text'),
  ('product_categories', 'slug', 'text'), ('product_categories', 'description', 'text'),
  ('product_categories', 'image_url', 'text'), ('product_categories', 'sort_order', 'integer'),
  ('product_categories', 'is_active', 'boolean'), ('product_categories', 'created_at', 'timestamp with time zone'),
  ('product_categories', 'updated_at', 'timestamp with time zone'),
  ('product_category_assignments', 'id', 'uuid'), ('product_category_assignments', 'store_id', 'uuid'),
  ('product_category_assignments', 'website_id', 'uuid'), ('product_category_assignments', 'product_id', 'uuid'),
  ('product_category_assignments', 'category_id', 'uuid'),
  ('product_category_assignments', 'created_at', 'timestamp with time zone'),
  ('product_category_migration_state', 'backfill_key', 'text'),
  ('product_category_migration_state', 'applied_at', 'timestamp with time zone'),
  ('product_category_migration_state', 'categories_created', 'integer'),
  ('product_category_migration_state', 'assignments_created', 'integer')
),
req_fks(st, sc, rt, rc) AS (VALUES
  ('product_categories', 'store_id', 'stores', 'id'),
  ('product_categories', 'website_id', 'subscribed_websites', 'id'),
  ('product_category_assignments', 'store_id', 'stores', 'id'),
  ('product_category_assignments', 'website_id', 'subscribed_websites', 'id'),
  ('product_category_assignments', 'product_id', 'products', 'id'),
  ('product_category_assignments', 'category_id', 'product_categories', 'id')
),
allowed_pols(tbl, pname) AS (VALUES
  ('product_categories', 'Product categories owner select'),
  ('product_categories', 'Product categories owner insert'),
  ('product_categories', 'Product categories owner update'),
  ('product_categories', 'Product categories owner delete'),
  ('product_categories', 'Product categories public live read'),
  ('product_categories', 'Product categories service role policy'),
  ('product_category_assignments', 'Public read access for product category assignments'),
  ('product_category_assignments', 'Authenticated merchants manage own product category assignments'),
  ('product_category_assignments', 'Product category assignments owner select'),
  ('product_category_assignments', 'Product category assignments owner insert'),
  ('product_category_assignments', 'Product category assignments owner update'),
  ('product_category_assignments', 'Product category assignments owner delete'),
  ('product_category_assignments', 'Product category assignments public live read'),
  ('product_category_assignments', 'Product category assignments service role policy'),
  ('product_category_migration_state', 'Product category migration state service role policy')
),
part_d_req(tbl, col) AS (VALUES
  ('stores', 'name'), ('stores', 'slug'), ('subscribed_websites', 'business_name'),
  ('subscribed_websites', 'niche'), ('subscribed_websites', 'subdomain'),
  ('subscribed_websites', 'full_domain'), ('subscribed_websites', 'template_id'),
  ('subscribed_websites', 'template_name'), ('subscribed_websites', 'grace_period_end'),
  ('products', 'sku'), ('products', 'price'), ('products', 'stock')
),
elig AS (
  SELECT p.id AS pid, p.store_id,
         pg_catalog.btrim(tok.val) AS raw_t,
         pg_catalog.left(pg_catalog.btrim(tok.val), 120) AS cname,
         COALESCE(NULLIF(pg_catalog.regexp_replace(pg_catalog.left(
           pg_catalog.regexp_replace(pg_catalog.regexp_replace(
             LOWER(pg_catalog.left(pg_catalog.btrim(tok.val), 120)), '[^a-z0-9]+', '-', 'g'), '^-+|-+$', '', 'g'),
           80), '-+$', '', 'g'), ''), 'category') AS bslug
  FROM public.products p
  CROSS JOIN LATERAL pg_catalog.regexp_split_to_table(COALESCE(p.category, ''), '\s*,\s*') AS tok(val)
  WHERE p.store_id IS NOT NULL AND pg_catalog.btrim(tok.val) <> ''
    AND LOWER(pg_catalog.btrim(tok.val)) NOT IN ('uncategorized', 'general')
),
collisions AS (
  SELECT store_id, bslug, string_agg(DISTINCT cname, ' | ' ORDER BY cname) AS names
  FROM elig GROUP BY store_id, bslug HAVING count(DISTINCT LOWER(cname)) > 1
),
metrics AS (
  SELECT
    (SELECT count(*) FROM pg_catalog.pg_namespace WHERE nspname IN ('public', 'auth')) AS n_schemas,
    (SELECT string_agg(nspname::text, ', ' ORDER BY nspname) FROM pg_catalog.pg_namespace WHERE nspname IN ('public', 'auth')) AS schemas_txt,
    (SELECT count(*) FROM pg_catalog.pg_roles WHERE rolname IN ('postgres', 'anon', 'authenticated', 'service_role')) AS n_roles,
    (SELECT string_agg(rolname::text, ', ' ORDER BY rolname) FROM pg_catalog.pg_roles WHERE rolname IN ('postgres', 'anon', 'authenticated', 'service_role')) AS roles_txt,
    (SELECT rolbypassrls FROM pg_catalog.pg_roles WHERE rolname = 'service_role') AS svc_bypassrls,
    COALESCE((SELECT rolsuper FROM pg_catalog.pg_roles WHERE rolname = current_user), false) AS cur_super,
    (SELECT string_agg(n.nspname || '.gen_random_uuid()', ', ' ORDER BY n.nspname)
       FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
      WHERE p.proname = 'gen_random_uuid' AND p.pronargs = 0 AND n.nspname IN ('pg_catalog', 'public', 'extensions')) AS uuid_fn,
    (SELECT string_agg(r || '(' || kind || ')', ', ' ORDER BY r)
       FROM rels WHERE s = 'public' AND r IN ('stores', 'subscribed_websites', 'products')) AS base_rels_txt,
    (SELECT count(*) FROM rels WHERE s = 'public' AND r IN ('stores', 'subscribed_websites', 'products') AND kind = 'r') AS n_base_r,
    (SELECT count(*) FROM (VALUES ('stores'), ('subscribed_websites'), ('products')) AS bt(tbl)
      WHERE EXISTS (SELECT 1 FROM uniq_ix u WHERE u.tbl = bt.tbl AND u.keys = ARRAY['id']::text[])) AS n_base_pk,
    (SELECT string_agg(req.tbl || '.' || req.col, ', ' ORDER BY req.tbl, req.col)
       FROM part_d_req req
      WHERE NOT EXISTS (SELECT 1 FROM cols c WHERE c.s = 'public' AND c.t = req.tbl AND c.col = req.col)) AS part_d_missing,
    (SELECT string_agg(sig, ', ' ORDER BY sig)
       FROM unnest(ARRAY['public.can_access_store(uuid)', 'public.can_manage_store(uuid)', 'public.is_admin()', 'auth.uid()']) AS sig
      WHERE pg_catalog.to_regprocedure(sig) IS NULL) AS fn_missing,
    (SELECT string_agg(p.proname || '(' || pg_catalog.pg_get_function_identity_arguments(p.oid) || ')', ', ' ORDER BY p.proname)
       FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public' AND p.proname IN (
        'validate_product_category_scope', 'validate_product_category_assignment_scope',
        'can_public_view_product_category', 'can_public_view_product_category_assignment')) AS existing_target_fns,
    (SELECT pg_catalog.pg_get_functiondef(pg_catalog.to_regprocedure('public.is_website_publicly_live(uuid)'))) AS pub_live_def,
    (SELECT string_agg(r || '(' || kind || ')', ', ' ORDER BY r)
       FROM rels WHERE s = 'public' AND LOWER(r) LIKE '%categor%'
         AND r NOT IN ('product_categories', 'product_category_assignments', 'product_category_migration_state')) AS other_cat_rels,
    NULLIF(concat_ws(', ',
      CASE WHEN EXISTS (SELECT 1 FROM cols WHERE s = 'public' AND t = 'products' AND col = 'category_id') THEN 'products.category_id' END,
      CASE WHEN pg_catalog.to_regclass('public.idx_products_store_category_id') IS NOT NULL THEN 'idx_products_store_category_id' END,
      CASE WHEN pg_catalog.to_regprocedure('public.validate_product_category_assignment()') IS NOT NULL THEN 'validate_product_category_assignment()' END,
      CASE WHEN EXISTS (SELECT 1 FROM pg_catalog.pg_trigger t JOIN pg_catalog.pg_class c ON c.oid = t.tgrelid
                        JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
                        WHERE n.nspname = 'public' AND c.relname = 'products' AND t.tgname = 'trg_validate_product_category_assignment')
           THEN 'trg_validate_product_category_assignment' END), '') AS d20261215,
    NULLIF(concat_ws(', ',
      CASE WHEN sf.has_pca AND NOT EXISTS (SELECT 1 FROM cols WHERE s = 'public' AND t = 'product_category_assignments' AND col = 'store_id')
           THEN 'pca_missing_store_id' END,
      CASE WHEN sf.has_pca AND EXISTS (SELECT 1 FROM cols WHERE s = 'public' AND t = 'product_category_assignments' AND col = 'website_id' AND nn)
           THEN 'pca_website_id_not_null' END,
      CASE WHEN EXISTS (SELECT 1 FROM pg_catalog.pg_constraint con JOIN pg_catalog.pg_class c ON c.oid = con.conrelid
                        JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
                        WHERE n.nspname = 'public' AND c.relname = 'product_category_assignments'
                          AND con.conname = 'unique_product_category_assignment')
           THEN 'unique_product_category_assignment' END,
      CASE WHEN pg_catalog.to_regclass('public.idx_product_category_assignments_website') IS NOT NULL THEN 'idx_product_category_assignments_website' END,
      CASE WHEN pg_catalog.to_regclass('public.idx_product_category_assignments_product') IS NOT NULL THEN 'idx_product_category_assignments_product' END,
      CASE WHEN pg_catalog.to_regclass('public.idx_product_category_assignments_category') IS NOT NULL THEN 'idx_product_category_assignments_category' END,
      (SELECT string_agg('policy:' || pol.policyname, ', ' ORDER BY pol.policyname)
         FROM pg_catalog.pg_policies pol
        WHERE pol.schemaname = 'public' AND pol.tablename = 'product_category_assignments'
          AND pol.policyname IN ('Public read access for product category assignments',
                                 'Authenticated merchants manage own product category assignments'))), '') AS d20261216,
    (SELECT string_agg(rtc.tbl || '.' || rtc.col || '(exp ' || rtc.typ || ', got ' || COALESCE(c.typ, 'missing') || ')', '; '
                       ORDER BY rtc.tbl, rtc.col)
       FROM req_tcols rtc
       LEFT JOIN cols c ON c.s = 'public' AND c.t = rtc.tbl AND c.col = rtc.col
      WHERE ((rtc.tbl = 'product_categories' AND sf.has_pc)
          OR (rtc.tbl = 'product_category_assignments' AND sf.has_pca)
          OR (rtc.tbl = 'product_category_migration_state' AND sf.has_pcms))
        AND (c.typ IS NULL OR c.typ <> rtc.typ)) AS target_col_gaps,
    (SELECT string_agg(pol.tablename || '.' || pol.policyname, '; ' ORDER BY pol.tablename, pol.policyname)
       FROM pg_catalog.pg_policies pol
      WHERE pol.schemaname = 'public'
        AND pol.tablename IN ('product_categories', 'product_category_assignments', 'product_category_migration_state')
        AND NOT EXISTS (SELECT 1 FROM allowed_pols ap WHERE ap.tbl = pol.tablename::text AND ap.pname = pol.policyname::text)) AS extra_pols,
    NULLIF(concat_ws('; ',
      (SELECT string_agg('FK:' || ss || '.' || st || '.' || sc || '->' || rt, ', ' ORDER BY st, sc)
         FROM fks WHERE rs = 'public'
           AND rt IN ('product_categories', 'product_category_assignments', 'product_category_migration_state')
           AND NOT (ss = 'public' AND st IN ('product_categories', 'product_category_assignments', 'product_category_migration_state'))),
      (SELECT string_agg(DISTINCT 'VIEW:' || vn.nspname || '.' || vc.relname, ', ' ORDER BY 'VIEW:' || vn.nspname || '.' || vc.relname)
         FROM pg_catalog.pg_depend d
         JOIN pg_catalog.pg_rewrite rw ON rw.oid = d.objid AND d.classid = 'pg_catalog.pg_rewrite'::regclass
         JOIN pg_catalog.pg_class vc ON vc.oid = rw.ev_class
         JOIN pg_catalog.pg_namespace vn ON vn.oid = vc.relnamespace
         JOIN rels tr ON tr.oid = d.refobjid AND tr.s = 'public'
           AND tr.r IN ('product_categories', 'product_category_assignments', 'product_category_migration_state')
        WHERE vc.oid <> tr.oid)), '') AS ext_deps,
    (SELECT string_agg(st || '.' || sc || '->' || rt || '(' || cname || ')', '; ' ORDER BY st, sc)
       FROM fks WHERE ss = 'public' AND st IN ('product_categories', 'product_category_assignments') AND dt = 'n') AS cat_set_null_fks,
    (SELECT string_agg(rf.st || '.' || rf.sc || '->' || rf.rt || '.' || rf.rc || '(got:' || COALESCE((
          SELECT string_agg(f.rule_lbl, ',') FROM fks f
           WHERE f.ss = 'public' AND f.st = rf.st AND f.sc = rf.sc
             AND f.rs = 'public' AND f.rt = rf.rt AND f.rc = rf.rc AND f.sa = 1 AND f.ra = 1), 'MISSING') || ')', '; '
        ORDER BY rf.st, rf.sc)
       FROM req_fks rf
      WHERE ((rf.st = 'product_categories' AND sf.has_pc) OR (rf.st = 'product_category_assignments' AND sf.has_pca))
        AND NOT EXISTS (SELECT 1 FROM fks f
          WHERE f.ss = 'public' AND f.st = rf.st AND f.sc = rf.sc
            AND f.rs = 'public' AND f.rt = rf.rt AND f.rc = rf.rc AND f.sa = 1 AND f.ra = 1 AND f.dt = 'c')) AS fk_gaps,
    (SELECT string_agg(st || '.' || cname, ', ' ORDER BY st, cname)
       FROM fks WHERE ss = 'public' AND st IN ('product_categories', 'product_category_assignments') AND NOT val) AS unval_fks,
    (SELECT count(*) FROM public.products p WHERE p.store_id IS NULL) AS p_null_store,
    (SELECT count(*) FROM public.products p LEFT JOIN public.stores s ON s.id = p.store_id
      WHERE p.store_id IS NOT NULL AND s.id IS NULL) AS p_orphan_store,
    (SELECT count(*) FROM public.products p
      LEFT JOIN public.stores s ON s.id = p.store_id
      LEFT JOIN public.subscribed_websites sw ON sw.id = p.website_id
      WHERE p.website_id IS NOT NULL
        AND (sw.id IS NULL
          OR (sw.store_id IS NOT NULL AND sw.store_id IS DISTINCT FROM p.store_id)
          OR (sw.store_id IS NULL AND (s.id IS NULL OR sw.user_id IS DISTINCT FROM s.owner_id)))) AS p_mismatch_site,
    (SELECT count(DISTINCT p.id) FROM public.products p
      JOIN public.subscribed_websites sw ON sw.id = p.website_id
      WHERE p.store_id IS NOT NULL AND sw.user_id IS NULL
        AND EXISTS (SELECT 1 FROM elig e WHERE e.pid = p.id)) AS p_unowned_site,
    (SELECT count(*) FROM elig WHERE pg_catalog.char_length(raw_t) > 120) AS n_over_120,
    (SELECT count(*) FROM collisions) AS n_collisions,
    (SELECT string_agg(bslug || ': ' || names, '; ' ORDER BY bslug) FROM collisions) AS collisions_txt,
    (SELECT count(DISTINCT (store_id, LOWER(cname))) FROM elig WHERE bslug = 'category' AND LOWER(cname) <> 'category') AS n_fallback_slug,
    (SELECT count(*) FROM public.subscribed_websites sw
      WHERE NULLIF(pg_catalog.to_jsonb(sw) ->> 'current_period_end', '')::timestamptz IS NULL) AS sw_null_end,
    (SELECT count(*) FROM public.subscribed_websites sw
      WHERE sw.deployment_status = 'live' AND sw.payment_status = 'paid'
        AND (sw.status IN ('grace_period', 'past_due')
          OR (sw.status = 'active'
              AND NULLIF(pg_catalog.to_jsonb(sw) ->> 'current_period_end', '')::timestamptz IS NOT NULL
              AND NULLIF(pg_catalog.to_jsonb(sw) ->> 'current_period_end', '')::timestamptz <= pg_catalog.now()))) AS sw_affected,
    (SELECT count(*) FROM public.subscribed_websites sw
      WHERE sw.deployment_status = 'live' AND sw.payment_status = 'paid'
        AND NULLIF(pg_catalog.to_jsonb(sw) ->> 'grace_period_end', '')::timestamptz > pg_catalog.now()
        AND (sw.status IN ('grace_period', 'past_due')
          OR NULLIF(pg_catalog.to_jsonb(sw) ->> 'current_period_end', '')::timestamptz <= pg_catalog.now())) AS sw_future_grace
  FROM sf
),
checks AS (
  -- A. Environment, schemas, roles & UUID generator
  SELECT 'A01'::text AS check_id, 'ENVIRONMENT'::text AS section,
         'Required schemas exist (public, auth)'::text AS check_name,
         CASE WHEN m.n_schemas = 2 THEN 'PASS' ELSE 'FAIL' END AS status,
         COALESCE(m.schemas_txt, 'none') AS observed, 'public, auth'::text AS expected,
         'Required by forward migration and auth.uid().'::text AS details FROM metrics m
  UNION ALL
  SELECT 'A02', 'ENVIRONMENT', 'Required roles exist (postgres, anon, authenticated, service_role)',
         CASE WHEN m.n_roles = 4 THEN 'PASS' ELSE 'FAIL' END,
         COALESCE(m.roles_txt, 'none'), 'anon, authenticated, postgres, service_role',
         'Required for RLS policies, grants, and postflight checks.' FROM metrics m
  UNION ALL
  SELECT 'A03', 'ENVIRONMENT', 'service_role has BYPASSRLS enabled',
         CASE WHEN m.svc_bypassrls IS NULL THEN 'FAIL' WHEN m.svc_bypassrls THEN 'PASS' ELSE 'MANUAL_REVIEW_REQUIRED' END,
         COALESCE(m.svc_bypassrls::text, 'missing'), 'true',
         'Standard Supabase service_role holds BYPASSRLS alongside explicit service_role policies.' FROM metrics m
  UNION ALL
  SELECT 'A04', 'ENVIRONMENT', 'gen_random_uuid() function is available',
         CASE WHEN m.uuid_fn IS NOT NULL THEN 'PASS' ELSE 'FAIL' END,
         COALESCE(m.uuid_fn, 'missing'), 'Available in pg_catalog, public, or extensions',
         'Used as PK default on product_categories and product_category_assignments.' FROM metrics m
  UNION ALL
  SELECT 'A05', 'ENVIRONMENT', 'Session runs as postgres or superuser',
         CASE WHEN current_user = 'postgres' OR m.cur_super THEN 'PASS' ELSE 'MANUAL_REVIEW_REQUIRED' END,
         'current_user=' || current_user || ', superuser=' || m.cur_super, 'postgres (or superuser)',
         'Needed for SECURITY DEFINER ownership, grants, and Part D SET LOCAL ROLE.' FROM metrics m

  -- B. Base tables & required columns
  UNION ALL
  SELECT 'B01', 'BASE_SCHEMA', 'Base tables exist as ordinary tables with unique id (stores, subscribed_websites, products)',
         CASE WHEN m.n_base_r = 3 AND m.n_base_pk = 3 THEN 'PASS' ELSE 'FAIL' END,
         COALESCE(m.base_rels_txt, 'none') || '; unique_id_count=' || m.n_base_pk,
         'products(r), stores(r), subscribed_websites(r); unique_id_count=3',
         'Required by preflight 0.1 and foreign key targets.' FROM metrics m
  UNION ALL
  SELECT 'B02', 'BASE_SCHEMA', 'public.stores has required columns & types (id uuid, owner_id uuid)',
         CASE WHEN EXISTS (SELECT 1 FROM cols WHERE s='public' AND t='stores' AND col='id' AND typ='uuid')
               AND EXISTS (SELECT 1 FROM cols WHERE s='public' AND t='stores' AND col='owner_id' AND typ='uuid')
              THEN 'PASS' ELSE 'FAIL' END,
         COALESCE((SELECT string_agg(col || ':' || typ, ', ' ORDER BY col) FROM cols WHERE s='public' AND t='stores' AND col IN ('id','owner_id')), 'missing'),
         'id:uuid, owner_id:uuid', 'Required by preflight 0.2 and tenant-ownership checks.'
  UNION ALL
  SELECT 'B03', 'BASE_SCHEMA', 'public.subscribed_websites has required columns & types',
         CASE
           WHEN (SELECT count(*) FROM (VALUES
                  ('id','u'),('user_id','u'),('store_id','u'),
                  ('payment_status','t'),('status','t'),('deployment_status','t'),('current_period_end','tz')) r(cn,k)
                 WHERE EXISTS (SELECT 1 FROM cols c WHERE c.s='public' AND c.t='subscribed_websites' AND c.col=r.cn
                   AND ((r.k='u' AND c.typ='uuid') OR (r.k='t' AND (c.typ='text' OR c.typ LIKE 'character varying%'))
                     OR (r.k='tz' AND c.typ='timestamp with time zone')))) = 7 THEN 'PASS'
           WHEN EXISTS (SELECT 1 FROM cols WHERE s='public' AND t='subscribed_websites' AND col='current_period_end' AND typ='timestamp without time zone')
                AND (SELECT count(*) FROM cols WHERE s='public' AND t='subscribed_websites'
                     AND col IN ('id','user_id','store_id','payment_status','status','deployment_status','current_period_end')) = 7
                THEN 'MANUAL_REVIEW_REQUIRED'
           ELSE 'FAIL'
         END,
         COALESCE((SELECT string_agg(col || ':' || typ, ', ' ORDER BY col) FROM cols WHERE s='public' AND t='subscribed_websites'
                   AND col IN ('id','user_id','store_id','payment_status','status','deployment_status','current_period_end')), 'missing'),
         'current_period_end:timestamptz, deployment_status:text, id:uuid, payment_status:text, status:text, store_id:uuid, user_id:uuid',
         'Required by preflight 0.2 and strict 30-day public-read predicates.'
  UNION ALL
  SELECT 'B04', 'BASE_SCHEMA', 'public.products has required columns & types',
         CASE WHEN (SELECT count(*) FROM (VALUES
                ('id','u'),('store_id','u'),('website_id','u'),('category','t'),('name','t'),('status','t')) r(cn,k)
               WHERE EXISTS (SELECT 1 FROM cols c WHERE c.s='public' AND c.t='products' AND c.col=r.cn
                 AND ((r.k='u' AND c.typ='uuid') OR (r.k='t' AND (c.typ='text' OR c.typ LIKE 'character varying%'))))) = 6
              THEN 'PASS' ELSE 'FAIL' END,
         COALESCE((SELECT string_agg(col || ':' || typ, ', ' ORDER BY col) FROM cols WHERE s='public' AND t='products'
                   AND col IN ('id','store_id','website_id','category','name','status')), 'missing'),
         'category:text, id:uuid, name:text, status:text, store_id:uuid, website_id:uuid',
         'Required by preflight 0.2, backfill, and foreign keys.'
  UNION ALL
  SELECT 'B05', 'BASE_SCHEMA', 'Optional public.products.is_visible column check',
         CASE WHEN EXISTS (SELECT 1 FROM cols WHERE s='public' AND t='products' AND col='is_visible' AND typ='boolean')
              THEN 'PASS' ELSE 'MANUAL_REVIEW_REQUIRED' END,
         COALESCE((SELECT typ FROM cols WHERE s='public' AND t='products' AND col='is_visible'), 'absent'),
         'boolean (optional; migration uses to_jsonb)',
         'If absent, public-read predicate defaults is_visible to TRUE and Part D expects 5 anon assignments instead of 4.'
  UNION ALL
  SELECT 'B06', 'BASE_SCHEMA', 'public.products.category legacy TEXT column retained',
         CASE WHEN EXISTS (SELECT 1 FROM cols WHERE s='public' AND t='products' AND col='category'
                           AND (typ='text' OR typ LIKE 'character varying%')) THEN 'PASS' ELSE 'FAIL' END,
         COALESCE((SELECT typ FROM cols WHERE s='public' AND t='products' AND col='category'), 'missing'),
         'text (retained untouched)', 'Read-only source for one-time legacy backfill; never altered by 20261217.'
  UNION ALL
  SELECT 'B07', 'BASE_SCHEMA', 'auth.users exists with id & email (Verification Part D)',
         CASE WHEN EXISTS (SELECT 1 FROM cols WHERE s='auth' AND t='users' AND col='id' AND typ='uuid')
               AND EXISTS (SELECT 1 FROM cols WHERE s='auth' AND t='users' AND col='email')
              THEN 'PASS' ELSE 'MANUAL_REVIEW_REQUIRED' END,
         COALESCE((SELECT string_agg(col || ':' || typ, ', ' ORDER BY col) FROM cols WHERE s='auth' AND t='users' AND col IN ('id','email')), 'missing'),
         'id:uuid, email:text/varchar', 'Not required by forward migration; required to execute Part D test suite.'
  UNION ALL
  SELECT 'B08', 'BASE_SCHEMA', 'Verification Part D extra fixture columns exist',
         CASE WHEN m.part_d_missing IS NULL THEN 'PASS' ELSE 'MANUAL_REVIEW_REQUIRED' END,
         'missing=' || COALESCE(m.part_d_missing, 'none'), 'missing=none',
         'Required only for Part D synthetic test fixtures (also verify NOT NULL columns without defaults in Query 3).' FROM metrics m

  -- C. Security helper functions & privileges
  UNION ALL
  SELECT 'C01', 'FUNCTIONS', 'Required security helper functions exist with exact signatures',
         CASE WHEN m.fn_missing IS NULL THEN 'PASS' ELSE 'FAIL' END,
         'missing=' || COALESCE(m.fn_missing, 'none'), 'missing=none',
         'Required by forward migration preflight 0.3.' FROM metrics m
  UNION ALL
  SELECT 'C02', 'FUNCTIONS', 'Required helper functions return expected types',
         CASE WHEN (SELECT pg_catalog.format_type(prorettype, NULL) FROM pg_catalog.pg_proc WHERE oid = pg_catalog.to_regprocedure('public.can_access_store(uuid)')) = 'boolean'
               AND (SELECT pg_catalog.format_type(prorettype, NULL) FROM pg_catalog.pg_proc WHERE oid = pg_catalog.to_regprocedure('public.can_manage_store(uuid)')) = 'boolean'
               AND (SELECT pg_catalog.format_type(prorettype, NULL) FROM pg_catalog.pg_proc WHERE oid = pg_catalog.to_regprocedure('public.is_admin()')) = 'boolean'
               AND (SELECT pg_catalog.format_type(prorettype, NULL) FROM pg_catalog.pg_proc WHERE oid = pg_catalog.to_regprocedure('auth.uid()')) = 'uuid'
              THEN 'PASS' ELSE 'FAIL' END,
         COALESCE((SELECT string_agg(sig || '->' || COALESCE(pg_catalog.format_type(p.prorettype, NULL), 'missing'), ', ' ORDER BY sig)
                   FROM unnest(ARRAY['public.can_access_store(uuid)','public.can_manage_store(uuid)','public.is_admin()','auth.uid()']) AS sig
                   LEFT JOIN pg_catalog.pg_proc p ON p.oid = pg_catalog.to_regprocedure(sig)), 'none'),
         'auth.uid()->uuid; can_access_store/can_manage_store/is_admin->boolean',
         'RLS policies and triggers rely on these exact return types.'
  UNION ALL
  SELECT 'C03', 'FUNCTIONS', 'authenticated can call can_access_store(uuid) & can_manage_store(uuid)',
         CASE WHEN COALESCE((
           SELECT bool_and(pg_catalog.has_function_privilege(r.oid, p.oid, 'EXECUTE'))
           FROM pg_catalog.pg_roles r
           JOIN pg_catalog.pg_proc p ON p.oid IN (
             pg_catalog.to_regprocedure('public.can_access_store(uuid)'),
             pg_catalog.to_regprocedure('public.can_manage_store(uuid)'))
           WHERE r.rolname = 'authenticated' HAVING count(*) = 2), false) THEN 'PASS' ELSE 'FAIL' END,
         COALESCE((SELECT string_agg(p.proname || '=' || pg_catalog.has_function_privilege(r.oid, p.oid, 'EXECUTE'), ', ' ORDER BY p.proname)
                   FROM pg_catalog.pg_roles r
                   JOIN pg_catalog.pg_proc p ON p.oid IN (
                     pg_catalog.to_regprocedure('public.can_access_store(uuid)'),
                     pg_catalog.to_regprocedure('public.can_manage_store(uuid)'))
                   WHERE r.rolname = 'authenticated'), 'missing_role_or_fn'),
         'can_access_store=true, can_manage_store=true',
         'Invoked as authenticated inside owner RLS policies on both category tables.'
  UNION ALL
  SELECT 'C04', 'FUNCTIONS', 'authenticated holds SELECT privilege on public.products',
         CASE WHEN COALESCE((
           SELECT pg_catalog.has_table_privilege(r.oid, c.oid, 'SELECT')
           FROM pg_catalog.pg_roles r JOIN pg_catalog.pg_class c ON c.oid = pg_catalog.to_regclass('public.products')
           WHERE r.rolname = 'authenticated'), false) THEN 'PASS' ELSE 'FAIL' END,
         COALESCE((SELECT pg_catalog.has_table_privilege(r.oid, c.oid, 'SELECT')::text
                   FROM pg_catalog.pg_roles r JOIN pg_catalog.pg_class c ON c.oid = pg_catalog.to_regclass('public.products')
                   WHERE r.rolname = 'authenticated'), 'missing'),
         'true', 'Assignment owner WITH CHECK policies run EXISTS (SELECT 1 FROM public.products ...) as authenticated.'
  UNION ALL
  SELECT 'C05', 'FUNCTIONS', 'Pre-existing target or overloaded category functions absent',
         CASE WHEN m.existing_target_fns IS NULL THEN 'PASS' ELSE 'MANUAL_REVIEW_REQUIRED' END,
         COALESCE(m.existing_target_fns, 'none'), 'none',
         '20261217 replaces the 4 exact signatures; check Query 7 for unexpected overloads.' FROM metrics m
  UNION ALL
  SELECT 'C06', 'FUNCTIONS', 'Adjacent is_website_publicly_live(uuid) grace-period check (untouched)',
         CASE WHEN m.pub_live_def IS NULL THEN 'PASS'
              WHEN m.pub_live_def ILIKE '%grace_period%' THEN 'MANUAL_REVIEW_REQUIRED' ELSE 'PASS' END,
         CASE WHEN m.pub_live_def IS NULL THEN 'not_present'
              WHEN m.pub_live_def ILIKE '%grace_period%' THEN 'references_grace_period' ELSE 'no_grace_period_ref' END,
         'Informational (not modified by 20261217)',
         'Used by 20261213 blog RLS; category predicates use strict current_period_end > NOW().' FROM metrics m

  -- D. Target tables, 20261215 / 20261216 draft detection & rollback safety
  UNION ALL
  SELECT 'D01', 'DRAFT_DETECT', 'Target tables clean state (all 3 absent, or all 3 present as ordinary tables)',
         CASE
           WHEN NOT sf.has_pc AND NOT sf.has_pca AND NOT sf.has_pcms THEN 'PASS'
           WHEN (sf.has_pc AND sf.pc_kind <> 'r') OR (sf.has_pca AND sf.pca_kind <> 'r')
             OR (sf.has_pcms AND sf.pcms_kind <> 'r') THEN 'FAIL'
           WHEN sf.has_pc AND sf.has_pca AND sf.has_pcms THEN 'MANUAL_REVIEW_REQUIRED'
           ELSE 'FAIL'
         END,
         'pc=' || COALESCE('exists(' || sf.pc_kind || ')', 'absent')
           || ', pca=' || COALESCE('exists(' || sf.pca_kind || ')', 'absent')
           || ', pcms=' || COALESCE('exists(' || sf.pcms_kind || ')', 'absent'),
         'All 3 absent (fresh) or all 3 present with valid 20261217 schema',
         'Partial presence (e.g., missing product_category_migration_state) signals a draft/Phase 2.1 state.' FROM sf
  UNION ALL
  SELECT 'D02', 'DRAFT_DETECT', 'No unexpected *categor* relations exist in public schema',
         CASE WHEN m.other_cat_rels IS NULL THEN 'PASS' ELSE 'MANUAL_REVIEW_REQUIRED' END,
         COALESCE(m.other_cat_rels, 'none'), 'none',
         'Inspect any other category tables/views in Query 2.' FROM metrics m
  UNION ALL
  SELECT 'D03', 'DRAFT_DETECT', 'No 20261215 draft artifacts (products.category_id, index, trigger/function)',
         CASE WHEN m.d20261215 IS NULL THEN 'PASS' ELSE 'FAIL' END,
         'found=' || COALESCE(m.d20261215, 'none'), 'found=none',
         '20261215 added products.category_id (ON DELETE SET NULL), which mutates products and blocks non-cascading rollback.' FROM metrics m
  UNION ALL
  SELECT 'D04', 'DRAFT_DETECT', 'No 20261216 draft artifacts (missing store_id, NOT NULL website_id, constraint/indexes/policies)',
         CASE WHEN m.d20261216 IS NULL THEN 'PASS' ELSE 'FAIL' END,
         'found=' || COALESCE(m.d20261216, 'none'), 'found=none',
         '20261216 omitted store_id and required website_id NOT NULL; back up and remove before running 20261217.' FROM metrics m
  UNION ALL
  SELECT 'D05', 'DRAFT_DETECT', 'Pre-existing target tables match all required columns & exact types',
         CASE WHEN NOT sf.has_pc AND NOT sf.has_pca AND NOT sf.has_pcms THEN 'PASS'
              WHEN m.target_col_gaps IS NOT NULL THEN 'FAIL' ELSE 'PASS' END,
         CASE WHEN NOT sf.has_pc AND NOT sf.has_pca AND NOT sf.has_pcms THEN 'n/a (fresh install)'
              ELSE 'mismatched=' || COALESCE(m.target_col_gaps, 'none') END,
         'mismatched=none', '20261217 does not alter pre-existing tables, so missing/mistyped columns cause failure.'
         FROM sf CROSS JOIN metrics m
  UNION ALL
  SELECT 'D06', 'DRAFT_DETECT', 'Pre-existing target tables have valid unique indexes for ON CONFLICT',
         CASE
           WHEN NOT sf.has_pc AND NOT sf.has_pca THEN 'PASS'
           WHEN (sf.has_pc AND NOT EXISTS (SELECT 1 FROM uniq_ix WHERE tbl='product_categories' AND keys=ARRAY['store_id','slug']::text[]))
             OR (sf.has_pca AND NOT EXISTS (SELECT 1 FROM uniq_ix WHERE tbl='product_category_assignments' AND keys=ARRAY['product_id','category_id']::text[]))
             THEN 'FAIL' ELSE 'PASS'
         END,
         CASE WHEN NOT sf.has_pc AND NOT sf.has_pca THEN 'n/a (fresh install)'
              ELSE 'pc(store_id,slug)=' || CASE WHEN NOT sf.has_pc THEN 'n/a'
                     WHEN EXISTS (SELECT 1 FROM uniq_ix WHERE tbl='product_categories' AND keys=ARRAY['store_id','slug']::text[]) THEN 'ok' ELSE 'missing' END
                || ', pca(product_id,category_id)=' || CASE WHEN NOT sf.has_pca THEN 'n/a'
                     WHEN EXISTS (SELECT 1 FROM uniq_ix WHERE tbl='product_category_assignments' AND keys=ARRAY['product_id','category_id']::text[]) THEN 'ok' ELSE 'missing' END
         END,
         'Valid non-partial unique indexes on (store_id, slug) and (product_id, category_id)',
         'Required by backfill ON CONFLICT clauses and application upserts.' FROM sf
  UNION ALL
  SELECT 'D07', 'DRAFT_DETECT', 'No unexpected extra RLS policies on pre-existing target tables',
         CASE WHEN m.extra_pols IS NULL THEN 'PASS' ELSE 'FAIL' END,
         'unexpected=' || COALESCE(m.extra_pols, 'none'), 'unexpected=none',
         'Postflight 7.2 enforces exact RLS policy counts: 6, 6, and 1.' FROM metrics m
  UNION ALL
  SELECT 'D08', 'DRAFT_DETECT', 'No external FKs or views depend on target tables (rollback safety)',
         CASE WHEN m.ext_deps IS NULL THEN 'PASS' ELSE 'FAIL' END,
         'external_deps=' || COALESCE(m.ext_deps, 'none'), 'external_deps=none',
         'Rollback uses non-cascading removal and fails closed if external FKs or views depend on target tables.' FROM metrics m

  -- E. Foreign key ON DELETE CASCADE & ON DELETE SET NULL checks
  UNION ALL
  SELECT 'E01', 'FOREIGN_KEYS', 'ZERO ON DELETE SET NULL FKs on pre-existing category tables',
         CASE WHEN NOT sf.has_pc AND NOT sf.has_pca THEN 'PASS'
              WHEN m.cat_set_null_fks IS NOT NULL THEN 'FAIL' ELSE 'PASS' END,
         CASE WHEN NOT sf.has_pc AND NOT sf.has_pca THEN 'n/a (fresh install)'
              ELSE 'set_null_fks=' || COALESCE(m.cat_set_null_fks, 'none') END,
         'set_null_fks=none', 'ON DELETE SET NULL on website_id weakens website isolation and fails postflight 7.2b.'
         FROM sf CROSS JOIN metrics m
  UNION ALL
  SELECT 'E02', 'FOREIGN_KEYS', 'All 6 required category FKs use ON DELETE CASCADE (confdeltype = c)',
         CASE WHEN NOT sf.has_pc AND NOT sf.has_pca THEN 'PASS'
              WHEN m.fk_gaps IS NOT NULL THEN 'FAIL' ELSE 'PASS' END,
         CASE WHEN NOT sf.has_pc AND NOT sf.has_pca THEN 'n/a (fresh install)'
              ELSE 'gaps=' || COALESCE(m.fk_gaps, 'none') END,
         'gaps=none', 'Verifies pc.(store_id, website_id) and pca.(store_id, website_id, product_id, category_id) are ON DELETE CASCADE.'
         FROM sf CROSS JOIN metrics m
  UNION ALL
  SELECT 'E03', 'FOREIGN_KEYS', 'public.products FKs check (no FK to product_categories; flag ON DELETE SET NULL)',
         CASE
           WHEN EXISTS (SELECT 1 FROM fks WHERE ss='public' AND st='products' AND rs='public' AND rt='product_categories') THEN 'FAIL'
           WHEN EXISTS (SELECT 1 FROM fks WHERE ss='public' AND st='products' AND dt='n') THEN 'MANUAL_REVIEW_REQUIRED'
           ELSE 'PASS'
         END,
         COALESCE((SELECT string_agg(sc || '->' || rt || '.' || rc || ':' || rule_lbl, '; ' ORDER BY sc, rt)
                   FROM fks WHERE ss='public' AND st='products'), 'none'),
         'No FK to product_categories; review any ON DELETE SET NULL on products.website_id',
         '20261217 never alters public.products FKs. See Query 4 for full definitions.'
  UNION ALL
  SELECT 'E04', 'FOREIGN_KEYS', 'Pre-existing category table FKs are validated (convalidated = true)',
         CASE WHEN m.unval_fks IS NULL THEN 'PASS' ELSE 'MANUAL_REVIEW_REQUIRED' END,
         COALESCE(m.unval_fks, 'all_validated_or_absent'), 'all_validated_or_absent',
         'Unvalidated FKs can hide historical orphan rows.' FROM metrics m

  -- F. public.products baseline & legacy backfill data quality
  UNION ALL
  SELECT 'F01', 'PRODUCTS_AUDIT', 'public.products has RLS enabled (relrowsecurity = true)',
         CASE WHEN (SELECT rls FROM rels WHERE s='public' AND r='products') IS TRUE THEN 'PASS' ELSE 'MANUAL_REVIEW_REQUIRED' END,
         COALESCE((SELECT 'rls=' || rls || ', force_rls=' || force_rls FROM rels WHERE s='public' AND r='products'), 'missing'),
         'rls=true', 'Baseline check; 20261217 does not modify public.products RLS.'
  UNION ALL
  SELECT 'F02', 'PRODUCTS_AUDIT', 'No public.products rows have NULL or orphaned store_id',
         CASE WHEN m.p_orphan_store > 0 THEN 'FAIL' WHEN m.p_null_store > 0 THEN 'MANUAL_REVIEW_REQUIRED' ELSE 'PASS' END,
         'null_store=' || m.p_null_store || ', orphan_store=' || m.p_orphan_store,
         'null_store=0, orphan_store=0', 'NULL store_id rows are skipped by backfill; orphan store_id violates stores FK.' FROM metrics m
  UNION ALL
  SELECT 'F03', 'PRODUCTS_AUDIT', 'No public.products rows reference missing or cross-store subscribed_websites.id',
         CASE WHEN m.p_mismatch_site = 0 THEN 'PASS' ELSE 'MANUAL_REVIEW_REQUIRED' END,
         'mismatched_website_rows=' || m.p_mismatch_site, 'mismatched_website_rows=0',
         'Backfill section 6.1 skips these rows with RAISE WARNING.' FROM metrics m
  UNION ALL
  SELECT 'F04', 'PRODUCTS_AUDIT', 'No backfill-eligible products reference unowned subscribed_websites (user_id IS NULL)',
         CASE WHEN m.p_unowned_site = 0 THEN 'PASS' ELSE 'FAIL' END,
         'unowned_website_product_rows=' || m.p_unowned_site, 'unowned_website_product_rows=0',
         'Assignment trigger rejects user_id IS NULL when is_admin() is false (as happens when running as postgres without a JWT).' FROM metrics m
  UNION ALL
  SELECT 'F05', 'PRODUCTS_AUDIT', 'No legacy category tokens exceed 120 characters',
         CASE WHEN m.n_over_120 = 0 THEN 'PASS' ELSE 'MANUAL_REVIEW_REQUIRED' END,
         'over_120_tokens=' || m.n_over_120, 'over_120_tokens=0',
         'Backfill truncates tokens to 120 chars to satisfy product_categories.name CHECK constraint.' FROM metrics m
  UNION ALL
  SELECT 'F06', 'PRODUCTS_AUDIT', 'No same-store legacy category names collide on normalized base slug',
         CASE WHEN m.n_collisions = 0 THEN 'PASS' ELSE 'MANUAL_REVIEW_REQUIRED' END,
         'collision_groups=' || m.n_collisions || COALESCE(' [' || m.collisions_txt || ']', ''),
         'collision_groups=0', 'Backfill resolves collisions deterministically with -2, -3 suffixes.' FROM metrics m
  UNION ALL
  SELECT 'F07', 'PRODUCTS_AUDIT', 'No non-ASCII-only legacy category tokens collapse to fallback slug "category"',
         CASE WHEN m.n_fallback_slug = 0 THEN 'PASS' ELSE 'MANUAL_REVIEW_REQUIRED' END,
         'fallback_slug_tokens=' || m.n_fallback_slug, 'fallback_slug_tokens=0',
         'Non-ASCII-only tokens normalize to category, category-2, etc. (display name preserved).' FROM metrics m

  -- G. Subscription visibility impact preview
  UNION ALL
  SELECT 'G01', 'SUBSCRIPTION', 'No subscribed_websites rows have NULL current_period_end',
         CASE WHEN m.sw_null_end = 0 THEN 'PASS' ELSE 'MANUAL_REVIEW_REQUIRED' END,
         'null_period_end_sites=' || m.sw_null_end, 'null_period_end_sites=0',
         'Rows with NULL current_period_end are hidden from anonymous category reads under 20261217.' FROM metrics m
  UNION ALL
  SELECT 'G02', 'SUBSCRIPTION', 'Preview grace-period / past-due / expired live sites hidden by strict 30-day cutoff',
         CASE WHEN m.sw_affected = 0 THEN 'PASS' ELSE 'MANUAL_REVIEW_REQUIRED' END,
         'affected_live_paid_sites=' || m.sw_affected || ' (with_future_grace=' || m.sw_future_grace || ')',
         'Informational (0 expected on active test storefronts)',
         'Matches api/resolve-tenant.ts strict 30-day active contract.' FROM metrics m
),
counts AS (
  SELECT
    count(*) AS total_n,
    count(*) FILTER (WHERE status = 'PASS') AS pass_n,
    count(*) FILTER (WHERE status = 'FAIL') AS fail_n,
    count(*) FILTER (WHERE status = 'MANUAL_REVIEW_REQUIRED') AS man_n,
    COALESCE(string_agg(check_id, ', ' ORDER BY check_id) FILTER (WHERE status = 'FAIL'), 'none') AS fail_ids,
    COALESCE(string_agg(check_id, ', ' ORDER BY check_id) FILTER (WHERE status = 'MANUAL_REVIEW_REQUIRED'), 'none') AS man_ids
  FROM checks
)
SELECT check_id, section, check_name, status, observed, expected, details
FROM (
  SELECT 1 AS sg, check_id, section, check_name, status, observed, expected, details FROM checks
  UNION ALL
  SELECT 2, 'Z01', 'SUMMARY', 'Preflight audit totals (umiheyukaddfaupsyooh)', 'INFO',
         'total=' || total_n || ', PASS=' || pass_n || ', FAIL=' || fail_n || ', MANUAL_REVIEW_REQUIRED=' || man_n,
         'FAIL=0, MANUAL_REVIEW_REQUIRED=0', 'FAIL_IDS=[' || fail_ids || ']; MANUAL_REVIEW_IDS=[' || man_ids || ']'
  FROM counts
  UNION ALL
  SELECT 3, 'Z99', 'OVERALL_VERDICT', 'Final staging migration readiness verdict',
         CASE
           WHEN fail_n > 0 THEN 'NOT_SAFE_TO_RUN_STAGING_MIGRATION'
           WHEN fail_n = 0 AND man_n > 0 THEN 'MANUAL_REVIEW_REQUIRED'
           WHEN fail_n = 0 AND man_n = 0 THEN 'SAFE_TO_RUN_STAGING_MIGRATION'
           ELSE 'NOT_SAFE_TO_RUN_STAGING_MIGRATION'
         END,
         'FAIL=' || fail_n || ', MANUAL_REVIEW_REQUIRED=' || man_n,
         'SAFE_TO_RUN_STAGING_MIGRATION',
         CASE
           WHEN fail_n > 0 THEN 'FAIL checks block migration: ' || fail_n || ' FAIL check(s) [' || fail_ids || ']'
             || CASE WHEN man_n > 0 THEN ' and ' || man_n || ' MANUAL_REVIEW_REQUIRED check(s) [' || man_ids || ']' ELSE '' END
             || '. MANUAL_REVIEW_REQUIRED checks also block automatic approval until individually reviewed and resolved. Only zero FAIL and zero MANUAL_REVIEW_REQUIRED checks authorize proceeding to the next staging migration step.'
           WHEN fail_n = 0 AND man_n > 0 THEN 'MANUAL_REVIEW_REQUIRED checks block automatic approval until individually reviewed and resolved: ' || man_n || ' check(s) [' || man_ids || '] (FAIL=0). FAIL checks block migration, and only zero FAIL and zero MANUAL_REVIEW_REQUIRED checks authorize proceeding to the next staging migration step.'
           WHEN fail_n = 0 AND man_n = 0 THEN 'All ' || total_n || ' checks passed with zero FAIL and zero MANUAL_REVIEW_REQUIRED checks, authorizing proceeding to the next staging migration step.'
           ELSE 'Unexpected audit count state; migration blocked until reviewed.'
         END
  FROM counts
) AS report
ORDER BY sg, check_id;
