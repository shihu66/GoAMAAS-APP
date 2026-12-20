-- ==============================================================================
-- PHASE 2 PREFLIGHT, POSTFLIGHT, BACKFILL VERIFICATION & TENANT-ISOLATION SUITE
-- File: proposed_migrations/20261217_multi_category_products_verification_and_tests.sql
-- Target Migration:
--   proposed_migrations/20261217_multi_category_products_consolidated.sql
--
-- IMPORTANT:
--   - Do NOT execute against Production blindly.
--   - Parts A, B, and C are strictly READ-ONLY diagnostic queries.
--   - Part D runs synthetic negative tests inside BEGIN ... ROLLBACK so all
--     test fixtures are rolled back on Staging/local databases. Do NOT run
--     Part D against Production.
-- ==============================================================================


-- ==============================================================================
-- PART A: READ-ONLY PREFLIGHT QUERIES (RUN BEFORE APPLYING MIGRATION ON STAGING/PROD)
-- ==============================================================================

-- A.1 Verify baseline tables & absence/presence of category objects
SELECT
  pg_catalog.to_regclass('public.stores')                        AS stores_tbl,
  pg_catalog.to_regclass('public.subscribed_websites')           AS subscribed_websites_tbl,
  pg_catalog.to_regclass('public.products')                      AS products_tbl,
  pg_catalog.to_regclass('public.product_categories')              AS product_categories_tbl,
  pg_catalog.to_regclass('public.product_category_assignments')    AS product_category_assignments_tbl,
  pg_catalog.to_regclass('public.product_category_migration_state') AS product_category_migration_state_tbl,
  EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'products' AND column_name = 'category_id'
  ) AS products_has_category_id_col;

-- A.2 Inventory existing public.products triggers, policies, and legacy category values
SELECT tgname, tgenabled
FROM pg_catalog.pg_trigger
WHERE tgrelid = pg_catalog.to_regclass('public.products')
  AND NOT tgisinternal
ORDER BY tgname;

SELECT policyname, cmd, roles
FROM pg_catalog.pg_policies
WHERE schemaname = 'public' AND tablename = 'products'
ORDER BY policyname;

-- A.3 Inspect legacy public.products.category distribution & potential backfill tokens
SELECT
  p.store_id,
  p.website_id,
  p.category                                         AS raw_category,
  pg_catalog.btrim(tok.val)                          AS parsed_token,
  (
    pg_catalog.btrim(tok.val) <> ''
    AND LOWER(pg_catalog.btrim(tok.val)) NOT IN ('uncategorized', 'general')
  )                                                  AS eligible_for_backfill,
  LOWER(pg_catalog.regexp_replace(
    pg_catalog.regexp_replace(LOWER(pg_catalog.btrim(tok.val)), '[^a-z0-9]+', '-', 'g'),
    '^-+|-+$', '', 'g'
  ))                                                 AS preview_base_slug,
  COUNT(*)                                           AS product_count
FROM public.products p
CROSS JOIN LATERAL pg_catalog.regexp_split_to_table(COALESCE(p.category, ''), '\s*,\s*') AS tok(val)
GROUP BY p.store_id, p.website_id, p.category, pg_catalog.btrim(tok.val)
ORDER BY p.store_id, parsed_token;

-- A.4 Detect legacy category names within the same store that normalize to the same base slug
WITH parsed AS (
  SELECT DISTINCT
    p.store_id,
    pg_catalog.left(pg_catalog.btrim(tok.val), 120) AS clean_name,
    COALESCE(
      NULLIF(
        pg_catalog.regexp_replace(
          pg_catalog.left(
            pg_catalog.regexp_replace(
              pg_catalog.regexp_replace(LOWER(pg_catalog.btrim(tok.val)), '[^a-z0-9]+', '-', 'g'),
              '^-+|-+$', '', 'g'
            ),
            80
          ),
          '-+$', '', 'g'
        ),
        ''
      ),
      'category'
    ) AS base_slug
  FROM public.products p
  CROSS JOIN LATERAL pg_catalog.regexp_split_to_table(COALESCE(p.category, ''), '\s*,\s*') AS tok(val)
  WHERE pg_catalog.btrim(tok.val) <> ''
    AND LOWER(pg_catalog.btrim(tok.val)) NOT IN ('uncategorized', 'general')
)
SELECT store_id, base_slug, array_agg(clean_name ORDER BY clean_name) AS colliding_names
FROM parsed
GROUP BY store_id, base_slug
HAVING COUNT(DISTINCT LOWER(clean_name)) > 1;


-- ==============================================================================
-- PART B: READ-ONLY POSTFLIGHT SCHEMA, RLS, GRANT & ACL VERIFICATION QUERIES
-- ==============================================================================

-- B.1 Verify tables, RLS enabled, FORCE RLS disabled, and row counts
SELECT
  c.relname AS table_name,
  c.relrowsecurity AS rls_enabled,
  c.relforcerowsecurity AS force_rls
FROM pg_catalog.pg_class c
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relname IN ('products', 'product_categories', 'product_category_assignments', 'product_category_migration_state')
ORDER BY c.relname;

-- B.2 Verify exact RLS policies on new tables (and confirm public.products unchanged)
SELECT tablename, policyname, permissive, cmd, roles, qual, with_check
FROM pg_catalog.pg_policies
WHERE schemaname = 'public'
  AND tablename IN ('product_categories', 'product_category_assignments', 'product_category_migration_state', 'products')
ORDER BY tablename, policyname;

-- B.3 Verify indexes on new tables
SELECT
  t.relname AS table_name,
  i.relname AS index_name,
  pg_catalog.pg_get_indexdef(i.oid) AS index_def
FROM pg_catalog.pg_index ix
JOIN pg_catalog.pg_class t ON t.oid = ix.indrelid
JOIN pg_catalog.pg_class i ON i.oid = ix.indexrelid
JOIN pg_catalog.pg_namespace n ON n.oid = t.relnamespace
WHERE n.nspname = 'public'
  AND t.relname IN ('product_categories', 'product_category_assignments')
ORDER BY t.relname, i.relname;

-- B.3b Verify all foreign keys and ON DELETE CASCADE (confdeltype = 'c')
SELECT
  src.relname AS table_name,
  srca.attname AS column_name,
  ref.relname AS referenced_table,
  refa.attname AS referenced_column,
  con.conname AS constraint_name,
  CASE con.confdeltype
    WHEN 'c' THEN 'CASCADE'
    WHEN 'n' THEN 'SET NULL'
    WHEN 'd' THEN 'SET DEFAULT'
    WHEN 'r' THEN 'RESTRICT'
    WHEN 'a' THEN 'NO ACTION'
    ELSE con.confdeltype::text
  END AS delete_rule
FROM pg_catalog.pg_constraint con
JOIN pg_catalog.pg_class src ON src.oid = con.conrelid
JOIN pg_catalog.pg_namespace srcn ON srcn.oid = src.relnamespace
JOIN pg_catalog.pg_attribute srca ON srca.attrelid = src.oid AND srca.attnum = con.conkey[1]
JOIN pg_catalog.pg_class ref ON ref.oid = con.confrelid
JOIN pg_catalog.pg_attribute refa ON refa.attrelid = ref.oid AND refa.attnum = con.confkey[1]
WHERE con.contype = 'f'
  AND srcn.nspname = 'public'
  AND src.relname IN ('product_categories', 'product_category_assignments')
ORDER BY src.relname, srca.attname;

-- B.4 Verify table privilege matrix (PUBLIC must have 0 rows, anon SELECT only on category tables, none on state table)
SELECT
  c.relname AS table_name,
  COALESCE(r.rolname, 'PUBLIC') AS grantee,
  x.privilege_type,
  x.is_grantable
FROM pg_catalog.pg_class c
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
CROSS JOIN LATERAL pg_catalog.aclexplode(COALESCE(c.relacl, pg_catalog.acldefault('r', c.relowner))) x
LEFT JOIN pg_catalog.pg_roles r ON r.oid = x.grantee
WHERE n.nspname = 'public'
  AND c.relname IN ('product_categories', 'product_category_assignments', 'product_category_migration_state')
ORDER BY c.relname, grantee, x.privilege_type;

-- B.5 Verify SECURITY DEFINER functions, pinned search_path, and EXECUTE ACLs
SELECT
  p.proname,
  pg_catalog.oidvectortypes(p.proargtypes) AS arg_types,
  p.prosecdef AS is_security_definer,
  p.provolatile AS volatility,
  p.proconfig AS function_config,
  COALESCE(r.rolname, 'PUBLIC') AS grantee,
  x.privilege_type
FROM pg_catalog.pg_proc p
JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
CROSS JOIN LATERAL pg_catalog.aclexplode(COALESCE(p.proacl, pg_catalog.acldefault('f', p.proowner))) x
LEFT JOIN pg_catalog.pg_roles r ON r.oid = x.grantee
WHERE n.nspname = 'public'
  AND p.proname IN (
    'validate_product_category_scope',
    'validate_product_category_assignment_scope',
    'can_public_view_product_category',
    'can_public_view_product_category_assignment'
  )
ORDER BY p.proname, grantee;

-- B.6 Verify one-time legacy backfill marker recorded
SELECT backfill_key, applied_at, categories_created, assignments_created
FROM public.product_category_migration_state
ORDER BY applied_at;


-- ==============================================================================
-- PART C: READ-ONLY BACKFILL VERIFICATION & DATA INTEGRITY QUERIES
-- ==============================================================================

-- C.1 Compare legacy non-empty product tokens against junction table assignments
--     Excludes NULL, blank, 'Uncategorized', and 'General' (case-insensitive).
--     Expected: 0 rows returned (every eligible legacy token is backfilled)
WITH expected_tokens AS (
  SELECT DISTINCT
    p.id AS product_id,
    p.store_id,
    p.website_id AS product_website_id,
    pg_catalog.left(pg_catalog.btrim(tok.val), 120) AS expected_category_name
  FROM public.products p
  CROSS JOIN LATERAL pg_catalog.regexp_split_to_table(COALESCE(p.category, ''), '\s*,\s*') AS tok(val)
  WHERE pg_catalog.btrim(tok.val) <> ''
    AND LOWER(pg_catalog.btrim(tok.val)) NOT IN ('uncategorized', 'general')
)
SELECT e.*
FROM expected_tokens e
LEFT JOIN public.product_category_assignments pca
  ON pca.product_id = e.product_id
  AND pca.store_id = e.store_id
LEFT JOIN public.product_categories pc
  ON pc.id = pca.category_id
  AND LOWER(pg_catalog.btrim(pc.name)) = LOWER(e.expected_category_name)
  AND (pc.website_id IS NULL OR (e.product_website_id IS NOT NULL AND pc.website_id = e.product_website_id))
WHERE pc.id IS NULL;

-- C.2 Category counts & assigned product counts per store
SELECT
  pc.store_id,
  pc.id AS category_id,
  pc.name,
  pc.slug,
  pc.website_id,
  pc.is_active,
  COUNT(pca.product_id) AS assigned_products
FROM public.product_categories pc
LEFT JOIN public.product_category_assignments pca
  ON pca.category_id = pc.id
GROUP BY pc.store_id, pc.id, pc.name, pc.slug, pc.website_id, pc.is_active
ORDER BY pc.store_id, pc.sort_order, pc.name;

-- C.3 Verify zero cross-store or cross-website integrity violations
--     Expected: 0 rows
SELECT
  pca.id AS assignment_id,
  pca.store_id AS assignment_store_id,
  pca.website_id AS assignment_website_id,
  p.store_id AS product_store_id,
  p.website_id AS product_website_id,
  pc.store_id AS category_store_id,
  pc.website_id AS category_website_id
FROM public.product_category_assignments pca
JOIN public.products p ON p.id = pca.product_id
JOIN public.product_categories pc ON pc.id = pca.category_id
WHERE pca.store_id <> p.store_id
   OR pca.store_id <> pc.store_id
   OR (pc.website_id IS NOT NULL AND p.website_id IS NULL)
   OR (pc.website_id IS NOT NULL AND pc.website_id IS DISTINCT FROM p.website_id)
   OR (pca.website_id IS DISTINCT FROM p.website_id)
   OR (pc.website_id IS NOT NULL AND pca.website_id IS DISTINCT FROM pc.website_id);


-- ==============================================================================
-- PART D: STAGING-ONLY TRANSACTIONAL TENANT-ISOLATION NEGATIVE TEST SUITE
--         Run separately on Staging ONLY (never Production).
--         Runs inside BEGIN ... ROLLBACK (leaves zero test rows behind).
--         Requires postgres/superuser session so SET LOCAL ROLE can simulate
--         authenticated and anon callers accurately with RLS enforced.
-- ==============================================================================

BEGIN;

DO $_neg_tests_$
DECLARE
  v_owner_a          UUID := gen_random_uuid();
  v_owner_b          UUID := gen_random_uuid();
  v_store_a          UUID := gen_random_uuid();
  v_store_b          UUID := gen_random_uuid();
  v_site_a1          UUID := gen_random_uuid(); -- live, paid, active, valid grace
  v_site_a2          UUID := gen_random_uuid(); -- second live website in Store A
  v_site_a_expired    UUID := gen_random_uuid(); -- live, paid, active, expired period & grace
  v_site_a_grace      UUID := gen_random_uuid(); -- live, paid, grace_period, future grace_period_end (MUST BE HIDDEN)
  v_site_a_period_exp UUID := gen_random_uuid(); -- live, paid, active, expired current_period_end, future grace (MUST BE HIDDEN)
  v_site_a_unpaid     UUID := gen_random_uuid(); -- live, pending payment, active, valid period
  v_site_a_notlive    UUID := gen_random_uuid(); -- ready (not live), paid, active, valid period
  v_site_b_private    UUID := gen_random_uuid(); -- Store B deploying, pending, suspended, expired

  v_cat_a_store       UUID := gen_random_uuid(); -- Store A store-level (website_id NULL)
  v_cat_a_site1       UUID := gen_random_uuid(); -- Store A site A1
  v_cat_a_inactive    UUID := gen_random_uuid(); -- Store A inactive
  v_cat_a_expired     UUID := gen_random_uuid(); -- Store A expired site
  v_cat_a_grace       UUID := gen_random_uuid(); -- Store A grace_period site
  v_cat_a_period_exp  UUID := gen_random_uuid(); -- Store A period-expired site
  v_cat_a_unpaid      UUID := gen_random_uuid(); -- Store A unpaid site
  v_cat_a_notlive     UUID := gen_random_uuid(); -- Store A non-live site
  v_cat_b_private     UUID := gen_random_uuid(); -- Store B private/unpublished category
  v_cat_b_store       UUID := gen_random_uuid(); -- Store B store-level category (unexposed because B has no live site)

  v_prod_a_null_site  UUID := gen_random_uuid(); -- Store A active product with website_id NULL
  v_prod_a_site1      UUID := gen_random_uuid(); -- Store A active product on site A1
  v_prod_a_site2      UUID := gen_random_uuid(); -- Store A active product on site A2
  v_prod_a_hidden     UUID := gen_random_uuid(); -- Store A active product with is_visible = FALSE (when col exists)
  v_prod_a_draft      UUID := gen_random_uuid(); -- Store A draft product on site A1
  v_prod_a_expired    UUID := gen_random_uuid(); -- Store A active product on expired site
  v_prod_a_grace      UUID := gen_random_uuid(); -- Store A active product on grace_period site
  v_prod_a_period_exp UUID := gen_random_uuid(); -- Store A active product on period-expired site
  v_prod_a_unpaid     UUID := gen_random_uuid(); -- Store A active product on unpaid site
  v_prod_a_notlive    UUID := gen_random_uuid(); -- Store A active product on non-live site
  v_prod_b_private    UUID := gen_random_uuid(); -- Store B active product on private site

  v_assign_b_id      UUID := gen_random_uuid();
  v_assign_a_site1   UUID;
  v_has_is_visible   BOOLEAN := FALSE;
  v_expected_anon    INTEGER;
  v_count            INTEGER;
  v_caught           BOOLEAN;
BEGIN
  RAISE NOTICE 'Starting Phase 2.2 Tenant-Isolation & Website-Scope Test Suite (will ROLLBACK)...';

  SELECT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'products' AND column_name = 'is_visible'
  ) INTO v_has_is_visible;

  -- Seed isolated test users, stores, websites, categories, and products
  INSERT INTO auth.users (id, email)
  VALUES
    (v_owner_a, 'phase2_test_a_' || v_owner_a::text || '@example.test'),
    (v_owner_b, 'phase2_test_b_' || v_owner_b::text || '@example.test')
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.stores (id, owner_id, name, slug)
  VALUES
    (v_store_a, v_owner_a, 'Phase2 Test Store A', 'phase2-store-a-' || left(v_store_a::text, 8)),
    (v_store_b, v_owner_b, 'Phase2 Test Store B', 'phase2-store-b-' || left(v_store_b::text, 8));

  INSERT INTO public.subscribed_websites (
    id, user_id, store_id, business_name, niche, subdomain, full_domain,
    template_id, template_name, status, payment_status, deployment_status,
    current_period_end, grace_period_end
  )
  VALUES
    (
      v_site_a1, v_owner_a, v_store_a, 'Site A1', 'ecommerce',
      'p2a1-' || left(v_site_a1::text, 8), 'p2a1-' || left(v_site_a1::text, 8) || '.goamaas.test',
      'tpl-1', 'Modern', 'active', 'paid', 'live',
      NOW() + INTERVAL '30 days', NOW() + INTERVAL '35 days'
    ),
    (
      v_site_a2, v_owner_a, v_store_a, 'Site A2', 'ecommerce',
      'p2a2-' || left(v_site_a2::text, 8), 'p2a2-' || left(v_site_a2::text, 8) || '.goamaas.test',
      'tpl-1', 'Modern', 'active', 'paid', 'live',
      NOW() + INTERVAL '30 days', NOW() + INTERVAL '35 days'
    ),
    (
      v_site_a_expired, v_owner_a, v_store_a, 'Site A Expired', 'ecommerce',
      'p2ae-' || left(v_site_a_expired::text, 8), 'p2ae-' || left(v_site_a_expired::text, 8) || '.goamaas.test',
      'tpl-1', 'Modern', 'active', 'paid', 'live',
      NOW() - INTERVAL '6 days', NOW() - INTERVAL '1 day'
    ),
    (
      v_site_a_grace, v_owner_a, v_store_a, 'Site A Grace', 'ecommerce',
      'p2ag-' || left(v_site_a_grace::text, 8), 'p2ag-' || left(v_site_a_grace::text, 8) || '.goamaas.test',
      'tpl-1', 'Modern', 'grace_period', 'paid', 'live',
      NOW() - INTERVAL '1 day', NOW() + INTERVAL '4 days'
    ),
    (
      v_site_a_period_exp, v_owner_a, v_store_a, 'Site A PeriodExp', 'ecommerce',
      'p2ap-' || left(v_site_a_period_exp::text, 8), 'p2ap-' || left(v_site_a_period_exp::text, 8) || '.goamaas.test',
      'tpl-1', 'Modern', 'active', 'paid', 'live',
      NOW() - INTERVAL '1 hour', NOW() + INTERVAL '4 days'
    ),
    (
      v_site_a_unpaid, v_owner_a, v_store_a, 'Site A Unpaid', 'ecommerce',
      'p2au-' || left(v_site_a_unpaid::text, 8), 'p2au-' || left(v_site_a_unpaid::text, 8) || '.goamaas.test',
      'tpl-1', 'Modern', 'active', 'pending', 'live',
      NOW() + INTERVAL '30 days', NOW() + INTERVAL '35 days'
    ),
    (
      v_site_a_notlive, v_owner_a, v_store_a, 'Site A Ready', 'ecommerce',
      'p2ar-' || left(v_site_a_notlive::text, 8), 'p2ar-' || left(v_site_a_notlive::text, 8) || '.goamaas.test',
      'tpl-1', 'Modern', 'active', 'paid', 'ready',
      NOW() + INTERVAL '30 days', NOW() + INTERVAL '35 days'
    ),
    (
      v_site_b_private, v_owner_b, v_store_b, 'Site B1', 'ecommerce',
      'p2b1-' || left(v_site_b_private::text, 8), 'p2b1-' || left(v_site_b_private::text, 8) || '.goamaas.test',
      'tpl-1', 'Modern', 'suspended', 'pending', 'deploying',
      NOW() - INTERVAL '2 days', NOW() - INTERVAL '1 day'
    );

  INSERT INTO public.products (id, store_id, website_id, name, sku, category, price, stock, status)
  VALUES
    (v_prod_a_null_site, v_store_a, NULL,             'Store A Shared Prod',  'P2-A0', 'Electronics', 100, 10, 'active'),
    (v_prod_a_site1,     v_store_a, v_site_a1,        'Store A Site1 Prod',   'P2-A1', 'Electronics', 150, 10, 'active'),
    (v_prod_a_site2,     v_store_a, v_site_a2,        'Store A Site2 Prod',   'P2-A2', 'Electronics', 200, 10, 'active'),
    (v_prod_a_hidden,    v_store_a, v_site_a1,        'Store A Hidden Prod',  'P2-AH', 'Electronics', 210, 10, 'active'),
    (v_prod_a_draft,     v_store_a, v_site_a1,        'Store A Draft Prod',   'P2-AD', 'Electronics', 250, 10, 'draft'),
    (v_prod_a_expired,    v_store_a, v_site_a_expired,    'Store A Expired Prod',   'P2-AE', 'Electronics', 260, 10, 'active'),
    (v_prod_a_grace,      v_store_a, v_site_a_grace,      'Store A Grace Prod',     'P2-AG', 'Electronics', 262, 10, 'active'),
    (v_prod_a_period_exp, v_store_a, v_site_a_period_exp, 'Store A PeriodExp Prod', 'P2-AP', 'Electronics', 264, 10, 'active'),
    (v_prod_a_unpaid,    v_store_a, v_site_a_unpaid,  'Store A Unpaid Prod',  'P2-AU', 'Electronics', 270, 10, 'active'),
    (v_prod_a_notlive,   v_store_a, v_site_a_notlive, 'Store A Ready Prod',   'P2-AR', 'Electronics', 280, 10, 'active'),
    (v_prod_b_private,   v_store_b, v_site_b_private, 'Store B Private Prod', 'P2-B1', 'Fashion',     300, 10, 'active');

  IF v_has_is_visible THEN
    EXECUTE pg_catalog.format('UPDATE public.products SET is_visible = FALSE WHERE id = %L', v_prod_a_hidden);
  END IF;

  INSERT INTO public.product_categories (id, store_id, website_id, name, slug, is_active)
  VALUES
    (v_cat_a_store,    v_store_a, NULL,             'Store A Global Cat',   'store-a-global',   TRUE),
    (v_cat_a_site1,    v_store_a, v_site_a1,        'Store A Site1 Cat',    'store-a-site1',    TRUE),
    (v_cat_a_inactive, v_store_a, v_site_a1,        'Store A Hidden Cat',   'store-a-hidden',   FALSE),
    (v_cat_a_expired,    v_store_a, v_site_a_expired,    'Store A Expired Cat',   'store-a-expired',   TRUE),
    (v_cat_a_grace,      v_store_a, v_site_a_grace,      'Store A Grace Cat',     'store-a-grace',     TRUE),
    (v_cat_a_period_exp, v_store_a, v_site_a_period_exp, 'Store A PeriodExp Cat', 'store-a-periodexp', TRUE),
    (v_cat_a_unpaid,     v_store_a, v_site_a_unpaid,     'Store A Unpaid Cat',    'store-a-unpaid',    TRUE),
    (v_cat_a_notlive,    v_store_a, v_site_a_notlive,    'Store A Ready Cat',     'store-a-ready',     TRUE),
    (v_cat_b_private,    v_store_b, v_site_b_private,    'Store B Private Cat',   'store-b-private',   TRUE),
    (v_cat_b_store,      v_store_b, NULL,                'Store B Global Cat',    'store-b-global',    TRUE);

  INSERT INTO public.product_category_assignments (id, store_id, website_id, product_id, category_id)
  VALUES
    (gen_random_uuid(), v_store_a, NULL,                v_prod_a_null_site,  v_cat_a_store),
    (gen_random_uuid(), v_store_a, v_site_a1,           v_prod_a_site1,      v_cat_a_store),
    (gen_random_uuid(), v_store_a, v_site_a2,           v_prod_a_site2,      v_cat_a_store),
    (gen_random_uuid(), v_store_a, v_site_a1,           v_prod_a_site1,      v_cat_a_site1),
    (gen_random_uuid(), v_store_a, v_site_a1,           v_prod_a_site1,      v_cat_a_inactive),
    (gen_random_uuid(), v_store_a, v_site_a1,           v_prod_a_hidden,     v_cat_a_site1),
    (gen_random_uuid(), v_store_a, v_site_a1,           v_prod_a_draft,      v_cat_a_store),
    (gen_random_uuid(), v_store_a, v_site_a_expired,    v_prod_a_expired,    v_cat_a_expired),
    (gen_random_uuid(), v_store_a, v_site_a_grace,      v_prod_a_grace,      v_cat_a_grace),
    (gen_random_uuid(), v_store_a, v_site_a_period_exp, v_prod_a_period_exp, v_cat_a_period_exp),
    (gen_random_uuid(), v_store_a, v_site_a_unpaid,     v_prod_a_unpaid,     v_cat_a_unpaid),
    (gen_random_uuid(), v_store_a, v_site_a_notlive,    v_prod_a_notlive,    v_cat_a_notlive),
    (v_assign_b_id,     v_store_b, v_site_b_private,    v_prod_b_private,    v_cat_b_private);

  SELECT id INTO v_assign_a_site1
  FROM public.product_category_assignments
  WHERE product_id = v_prod_a_site1 AND category_id = v_cat_a_site1;

  -- --------------------------------------------------------------------------
  -- TEST 1: Positive Owner A SELECT (including inactive category & draft assignment) + CRUD
  -- --------------------------------------------------------------------------
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner_a, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', v_owner_a::text, true);
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  SET LOCAL ROLE authenticated;

  SELECT count(*) INTO v_count
  FROM public.product_categories
  WHERE id = v_cat_a_inactive;
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'FAIL TEST 1a: Owner A could not SELECT own inactive category.';
  END IF;

  SELECT count(*) INTO v_count
  FROM public.product_category_assignments
  WHERE product_id = v_prod_a_draft AND category_id = v_cat_a_store;
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'FAIL TEST 1b: Owner A could not SELECT own draft product assignment.';
  END IF;

  DELETE FROM public.product_category_assignments
  WHERE product_id = v_prod_a_site1 AND category_id = v_cat_a_site1;

  INSERT INTO public.product_category_assignments (id, store_id, website_id, product_id, category_id)
  VALUES (v_assign_a_site1, v_store_a, v_site_a1, v_prod_a_site1, v_cat_a_site1);

  -- --------------------------------------------------------------------------
  -- TEST 2: Cross-tenant SELECT denial (categories & assignments)
  -- --------------------------------------------------------------------------
  SELECT count(*) INTO v_count
  FROM public.product_categories
  WHERE store_id = v_store_b;
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'FAIL TEST 2a: Owner A read % Store B categories.', v_count;
  END IF;

  SELECT count(*) INTO v_count
  FROM public.product_category_assignments
  WHERE store_id = v_store_b;
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'FAIL TEST 2b: Owner A read % Store B assignments.', v_count;
  END IF;

  -- --------------------------------------------------------------------------
  -- TEST 3: Cross-tenant INSERT denial (categories & assignments)
  -- --------------------------------------------------------------------------
  v_caught := FALSE;
  BEGIN
    INSERT INTO public.product_categories (store_id, name, slug)
    VALUES (v_store_b, 'Hijacked Category', 'hijacked-cat');
  EXCEPTION WHEN OTHERS THEN
    v_caught := TRUE;
  END;
  IF NOT v_caught THEN
    RAISE EXCEPTION 'FAIL TEST 3a: Owner A created a category in Store B.';
  END IF;

  v_caught := FALSE;
  BEGIN
    INSERT INTO public.product_category_assignments (store_id, website_id, product_id, category_id)
    VALUES (v_store_a, NULL, v_prod_a_null_site, v_cat_b_store);
  EXCEPTION WHEN OTHERS THEN
    v_caught := TRUE;
  END;
  IF NOT v_caught THEN
    RAISE EXCEPTION 'FAIL TEST 3b: Cross-store assignment (Store A product + Store B category) succeeded.';
  END IF;

  v_caught := FALSE;
  BEGIN
    INSERT INTO public.product_category_assignments (store_id, website_id, product_id, category_id)
    VALUES (v_store_b, v_site_b_private, v_prod_b_private, v_cat_b_store);
  EXCEPTION WHEN OTHERS THEN
    v_caught := TRUE;
  END;
  IF NOT v_caught THEN
    RAISE EXCEPTION 'FAIL TEST 3c: Owner A inserted an assignment into Store B.';
  END IF;

  -- --------------------------------------------------------------------------
  -- TEST 4: Strict website scope validation
  -- --------------------------------------------------------------------------
  -- 4a: Cross-website mismatch within same store (Site A2 product + Site A1 category)
  v_caught := FALSE;
  BEGIN
    INSERT INTO public.product_category_assignments (store_id, website_id, product_id, category_id)
    VALUES (v_store_a, v_site_a2, v_prod_a_site2, v_cat_a_site1);
  EXCEPTION WHEN OTHERS THEN
    v_caught := TRUE;
  END;
  IF NOT v_caught THEN
    RAISE EXCEPTION 'FAIL TEST 4a: Cross-website assignment mismatch succeeded.';
  END IF;

  -- 4b: Website-specific category assigned to NULL-website product MUST fail
  v_caught := FALSE;
  BEGIN
    INSERT INTO public.product_category_assignments (store_id, website_id, product_id, category_id)
    VALUES (v_store_a, NULL, v_prod_a_null_site, v_cat_a_site1);
  EXCEPTION WHEN OTHERS THEN
    v_caught := TRUE;
  END;
  IF NOT v_caught THEN
    RAISE EXCEPTION 'FAIL TEST 4b: Website-specific category was allowed on a NULL-website product.';
  END IF;

  -- 4c: Inconsistent assignment.website_id (NULL for site1 product, or site1 for NULL product) MUST fail
  v_caught := FALSE;
  BEGIN
    INSERT INTO public.product_category_assignments (store_id, website_id, product_id, category_id)
    VALUES (v_store_a, NULL, v_prod_a_site2, v_cat_a_store);
  EXCEPTION WHEN OTHERS THEN
    v_caught := TRUE;
  END;
  IF NOT v_caught THEN
    RAISE EXCEPTION 'FAIL TEST 4c: Assignment with NULL website_id was allowed for a site-bound product.';
  END IF;

  v_caught := FALSE;
  BEGIN
    INSERT INTO public.product_category_assignments (store_id, website_id, product_id, category_id)
    VALUES (v_store_a, v_site_a1, v_prod_a_null_site, v_cat_a_store);
  EXCEPTION WHEN OTHERS THEN
    v_caught := TRUE;
  END;
  IF NOT v_caught THEN
    RAISE EXCEPTION 'FAIL TEST 4d: Assignment with site1 website_id was allowed for a NULL-website product.';
  END IF;

  -- 4e: Narrowing a store-level category with incompatible assigned products MUST fail
  v_caught := FALSE;
  BEGIN
    UPDATE public.product_categories SET website_id = v_site_a1 WHERE id = v_cat_a_store;
  EXCEPTION WHEN OTHERS THEN
    v_caught := TRUE;
  END;
  IF NOT v_caught THEN
    RAISE EXCEPTION 'FAIL TEST 4e: Narrowing store-level category to site1 while assigned to NULL/site2 products succeeded.';
  END IF;

  -- 4f: Widening a website-specific category to NULL (and narrowing back when all assigned match) succeeds
  UPDATE public.product_categories SET website_id = NULL WHERE id = v_cat_a_site1;
  UPDATE public.product_categories SET website_id = v_site_a1 WHERE id = v_cat_a_site1;

  -- --------------------------------------------------------------------------
  -- TEST 5: Cross-tenant UPDATE and DELETE denial on BOTH tables
  -- --------------------------------------------------------------------------
  UPDATE public.product_categories SET name = 'Tampered' WHERE id = v_cat_b_store;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'FAIL TEST 5a: Owner A updated Store B category.';
  END IF;

  DELETE FROM public.product_categories WHERE id = v_cat_b_store;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'FAIL TEST 5b: Owner A deleted Store B category.';
  END IF;

  UPDATE public.product_category_assignments SET website_id = v_site_a1 WHERE id = v_assign_b_id;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'FAIL TEST 5c: Owner A updated Store B assignment.';
  END IF;

  DELETE FROM public.product_category_assignments WHERE id = v_assign_b_id;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'FAIL TEST 5d: Owner A deleted Store B assignment.';
  END IF;

  -- --------------------------------------------------------------------------
  -- TEST 6: Trigger immutability on product_categories and product_category_assignments
  -- --------------------------------------------------------------------------
  v_caught := FALSE;
  BEGIN
    UPDATE public.product_categories SET store_id = v_store_b WHERE id = v_cat_a_store;
  EXCEPTION WHEN OTHERS THEN
    v_caught := TRUE;
  END;
  IF NOT v_caught THEN
    RAISE EXCEPTION 'FAIL TEST 6a: Mutating product_categories.store_id succeeded.';
  END IF;

  v_caught := FALSE;
  BEGIN
    UPDATE public.product_category_assignments SET store_id = v_store_b WHERE id = v_assign_a_site1;
  EXCEPTION WHEN OTHERS THEN
    v_caught := TRUE;
  END;
  IF NOT v_caught THEN
    RAISE EXCEPTION 'FAIL TEST 6b: Mutating product_category_assignments.store_id succeeded.';
  END IF;

  v_caught := FALSE;
  BEGIN
    UPDATE public.product_category_assignments SET product_id = v_prod_a_null_site WHERE id = v_assign_a_site1;
  EXCEPTION WHEN OTHERS THEN
    v_caught := TRUE;
  END;
  IF NOT v_caught THEN
    RAISE EXCEPTION 'FAIL TEST 6c: Mutating product_category_assignments.product_id succeeded.';
  END IF;

  v_caught := FALSE;
  BEGIN
    UPDATE public.product_category_assignments SET category_id = v_cat_a_store WHERE id = v_assign_a_site1;
  EXCEPTION WHEN OTHERS THEN
    v_caught := TRUE;
  END;
  IF NOT v_caught THEN
    RAISE EXCEPTION 'FAIL TEST 6d: Mutating product_category_assignments.category_id succeeded.';
  END IF;

  -- --------------------------------------------------------------------------
  -- TEST 7: Unsafe SVG / javascript: image_url blocked
  -- --------------------------------------------------------------------------
  v_caught := FALSE;
  BEGIN
    INSERT INTO public.product_categories (store_id, name, slug, image_url)
    VALUES (v_store_a, 'XSS Cat', 'xss-cat', 'data:image/svg+xml;base64,PHN2Zz4=');
  EXCEPTION WHEN OTHERS THEN
    v_caught := TRUE;
  END;
  IF NOT v_caught THEN
    RAISE EXCEPTION 'FAIL TEST 7: SVG data URI was allowed in product_categories.image_url.';
  END IF;

  -- --------------------------------------------------------------------------
  -- TEST 8: Anonymous storefront RLS visibility & write denials
  -- --------------------------------------------------------------------------
  SET LOCAL ROLE NONE;
  PERFORM set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
  PERFORM set_config('request.jwt.claim.sub', '', true);
  PERFORM set_config('request.jwt.claim.role', 'anon', true);
  SET LOCAL ROLE anon;

  -- 8a: anon sees ONLY live, paid, active, unexpired active categories (v_cat_a_store, v_cat_a_site1)
  SELECT count(*) INTO v_count
  FROM public.product_categories
  WHERE id IN (
    v_cat_a_store, v_cat_a_site1, v_cat_a_inactive,
    v_cat_a_expired, v_cat_a_grace, v_cat_a_period_exp,
    v_cat_a_unpaid, v_cat_a_notlive,
    v_cat_b_private, v_cat_b_store
  );
  IF v_count <> 2 THEN
    RAISE EXCEPTION 'FAIL TEST 8a: Expected anon to see exactly 2 live active categories, saw %.', v_count;
  END IF;

  -- 8b: anon sees ONLY active visible products in active live/paid/unexpired categories
  --     (null_site->store, site1->store, site2->store, site1->site1 = 4 when is_visible exists, else 5)
  v_expected_anon := CASE WHEN v_has_is_visible THEN 4 ELSE 5 END;
  SELECT count(*) INTO v_count
  FROM public.product_category_assignments
  WHERE store_id IN (v_store_a, v_store_b);
  IF v_count <> v_expected_anon THEN
    RAISE EXCEPTION 'FAIL TEST 8b: Expected anon to see exactly % active public assignments, saw %.', v_expected_anon, v_count;
  END IF;

  SELECT count(*) INTO v_count
  FROM public.product_category_assignments
  WHERE product_id IN (v_prod_a_grace, v_prod_a_period_exp);
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'FAIL TEST 8b-grace: anon saw % assignment(s) for grace_period or expired current_period_end site.', v_count;
  END IF;

  IF v_has_is_visible THEN
    SELECT count(*) INTO v_count
    FROM public.product_category_assignments
    WHERE product_id = v_prod_a_hidden;
    IF v_count <> 0 THEN
      RAISE EXCEPTION 'FAIL TEST 8b-hidden: anon saw hidden product assignment.';
    END IF;
  END IF;

  -- 8c: anon INSERT / UPDATE / DELETE denied on BOTH tables
  v_caught := FALSE;
  BEGIN
    INSERT INTO public.product_categories (store_id, name, slug)
    VALUES (v_store_a, 'Anon Cat', 'anon-cat');
  EXCEPTION WHEN OTHERS THEN
    v_caught := TRUE;
  END;
  IF NOT v_caught THEN
    RAISE EXCEPTION 'FAIL TEST 8c-1: anon INSERT on product_categories succeeded.';
  END IF;

  v_caught := FALSE;
  BEGIN
    UPDATE public.product_categories SET name = 'Anon Edit' WHERE id = v_cat_a_store;
  EXCEPTION WHEN OTHERS THEN
    v_caught := TRUE;
  END;
  IF NOT v_caught THEN
    RAISE EXCEPTION 'FAIL TEST 8c-2: anon UPDATE on product_categories succeeded.';
  END IF;

  v_caught := FALSE;
  BEGIN
    DELETE FROM public.product_categories WHERE id = v_cat_a_store;
  EXCEPTION WHEN OTHERS THEN
    v_caught := TRUE;
  END;
  IF NOT v_caught THEN
    RAISE EXCEPTION 'FAIL TEST 8c-3: anon DELETE on product_categories succeeded.';
  END IF;

  v_caught := FALSE;
  BEGIN
    INSERT INTO public.product_category_assignments (store_id, website_id, product_id, category_id)
    VALUES (v_store_a, v_site_a2, v_prod_a_site2, v_cat_a_store);
  EXCEPTION WHEN OTHERS THEN
    v_caught := TRUE;
  END;
  IF NOT v_caught THEN
    RAISE EXCEPTION 'FAIL TEST 8c-4: anon INSERT on product_category_assignments succeeded.';
  END IF;

  v_caught := FALSE;
  BEGIN
    UPDATE public.product_category_assignments SET website_id = v_site_a2 WHERE id = v_assign_a_site1;
  EXCEPTION WHEN OTHERS THEN
    v_caught := TRUE;
  END;
  IF NOT v_caught THEN
    RAISE EXCEPTION 'FAIL TEST 8c-5: anon UPDATE on product_category_assignments succeeded.';
  END IF;

  v_caught := FALSE;
  BEGIN
    DELETE FROM public.product_category_assignments WHERE id = v_assign_a_site1;
  EXCEPTION WHEN OTHERS THEN
    v_caught := TRUE;
  END;
  IF NOT v_caught THEN
    RAISE EXCEPTION 'FAIL TEST 8c-6: anon DELETE on product_category_assignments succeeded.';
  END IF;

  -- 8d: anon SELECT denied on internal migration state table
  v_caught := FALSE;
  BEGIN
    PERFORM count(*) FROM public.product_category_migration_state;
  EXCEPTION WHEN OTHERS THEN
    v_caught := TRUE;
  END;
  IF NOT v_caught THEN
    RAISE EXCEPTION 'FAIL TEST 8d: anon SELECT on product_category_migration_state succeeded.';
  END IF;

  -- --------------------------------------------------------------------------
  -- TEST 9: Website deletion cascade safety (ON DELETE CASCADE prevents widening)
  -- --------------------------------------------------------------------------
  SET LOCAL ROLE NONE;
  PERFORM set_config('request.jwt.claim.role', '', true);
  PERFORM set_config('request.jwt.claim.sub', '', true);
  PERFORM set_config('request.jwt.claims', '{}', true);

  DELETE FROM public.subscribed_websites WHERE id = v_site_a1;

  -- Site1-specific category must be deleted, never converted to website_id IS NULL
  SELECT count(*) INTO v_count
  FROM public.product_categories
  WHERE id = v_cat_a_site1;
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'FAIL TEST 9a: Site1-specific category survived website deletion.';
  END IF;

  -- Store-level category (website_id NULL) must remain intact
  SELECT count(*) INTO v_count
  FROM public.product_categories
  WHERE id = v_cat_a_store AND website_id IS NULL;
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'FAIL TEST 9b: Store-level category was unexpectedly altered on website deletion.';
  END IF;

  -- Site1 assignments must be deleted while NULL-website store assignment remains intact
  SELECT count(*) INTO v_count
  FROM public.product_category_assignments
  WHERE product_id = v_prod_a_site1;
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'FAIL TEST 9c: Site1 assignments survived website deletion.';
  END IF;

  SELECT count(*) INTO v_count
  FROM public.product_category_assignments
  WHERE product_id = v_prod_a_null_site AND category_id = v_cat_a_store;
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'FAIL TEST 9d: Store-level NULL-website assignment was unexpectedly deleted.';
  END IF;

  -- --------------------------------------------------------------------------
  -- TEST 10: Product website reassignment updates surviving store-level assignment
  -- --------------------------------------------------------------------------
  UPDATE public.products SET website_id = v_site_a2 WHERE id = v_prod_a_null_site;
  UPDATE public.product_category_assignments
  SET website_id = v_site_a2
  WHERE product_id = v_prod_a_null_site AND category_id = v_cat_a_store;

  SET LOCAL ROLE anon;
  SELECT count(*) INTO v_count
  FROM public.product_category_assignments
  WHERE product_id = v_prod_a_null_site AND category_id = v_cat_a_store AND website_id = v_site_a2;
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'FAIL TEST 10: Reassigned product store-level assignment not visible on site A2.';
  END IF;
  SET LOCAL ROLE NONE;

  RAISE NOTICE 'ALL PHASE 2.2 TENANT-ISOLATION & WEBSITE-SCOPE TESTS PASSED (ROLLING BACK).';
END $_neg_tests_$;

ROLLBACK;
