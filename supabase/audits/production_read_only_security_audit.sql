-- ============================================================================
-- GoAMAAS Production Read-Only Security Audit SQL
-- Expected Target Production Supabase Ref: rqmgnewipgqgmvzpbrfn
-- File: supabase/audits/production_read_only_security_audit.sql
--
-- SAFETY & EXECUTION GUARANTEES:
--   1. STRICTLY READ-ONLY SELECT / WITH...SELECT QUERIES ONLY.
--   2. Contains ZERO BEGIN/COMMIT, DO blocks, DDL, DML, GRANT, REVOKE,
--      SET commands, temp tables, or mutating RPC calls.
--   3. Queries ONLY PostgreSQL catalog & metadata views (pg_catalog.*).
--      Never reads user, customer, payment, or merchant secret row data.
--   4. Safe when optional feature tables/functions are not yet deployed:
--      reports INCOMPLETE instead of failing.
--   5. Project identity cannot be proved solely from PostgreSQL catalogs;
--      Query 1 and Query 11 keep project identity & live runtime verification
--      explicitly marked INCOMPLETE unless confirmed externally.
--
-- INTERPRETATION LEGEND:
--   PASS       = Catalog control matches exact hardened GoAMAAS baseline.
--   FAIL       = Missing required object, weak/over-permissive grant or policy,
--                duplicate/mixed/unknown policy, disabled/missing trigger,
--                unpinned/weak search_path, unexpected dependency, or drift.
--   INCOMPLETE = Optional/feature-gated object not deployed, unhardened exact
--                pre-migration baseline present, unclassified non-critical table,
--                or check requiring external identity/runtime confirmation.
-- ============================================================================


-- ----------------------------------------------------------------------------
-- QUERY 1: Audit Metadata, Executing Identity & Unverified Project Ref Notice
-- PostgreSQL catalogs do NOT expose the hosted Supabase project reference.
-- Never treat a hardcoded ref as verified identity.
-- ----------------------------------------------------------------------------
SELECT
    'rqmgnewipgqgmvzpbrfn'::text AS expected_supabase_ref,
    NULL::text AS verified_project_ref,
    false AS project_identity_verified,
    'INCOMPLETE'::text AS project_identity_status,
    current_database() AS connected_database,
    session_user AS session_user_role,
    current_user AS executing_db_role,
    pg_catalog.inet_server_addr()::text AS server_addr,
    pg_catalog.inet_server_port() AS server_port,
    pg_catalog.version() AS postgres_version,
    pg_catalog.now() AS audit_timestamp_utc,
    'STRICTLY_READ_ONLY_CATALOG_INSPECTION'::text AS audit_mode,
    'INCOMPLETE'::text AS runtime_verification_status,
    'INCOMPLETE: PostgreSQL catalogs cannot independently prove the connection targets Supabase project ref rqmgnewipgqgmvzpbrfn. Live JWT/API runtime verification is also NOT performed by this script.' AS interpretation;


-- ----------------------------------------------------------------------------
-- QUERY 2: Critical Tables Presence, RLS Enable/Force & Expected Policy Inventory
-- Covers website_blog_posts, subscribed_websites, profiles, storage.*,
-- business_module_records (if present), and all core GoAMAAS tables.
-- NEVER passes solely on policy_count > 0.
-- ----------------------------------------------------------------------------
WITH expected_tables(schema_name, table_name, presence_tier, require_rls, require_no_force, baseline_kind, expected_policy_count, expected_policy_names, expected_notes) AS (
    VALUES
        ('public',         'website_blog_posts',               'REQUIRED',             true, true,  'BLOG_DUAL_STATE',     7,
            ARRAY[
                'Author Select Blog Posts','Admin Select Blog Posts','Public Select Published Blog Posts',
                'Author Insert Blog Posts','Author Update Blog Posts','Author Delete Blog Posts','Service Role Full Access Blog Posts'
            ]::text[],
            'Must have RLS=true, FORCE=false, exact 7 hardened policies (or exact 11 pre-hardening baseline).'
        ),
        ('public',         'subscribed_websites',              'REQUIRED',             true, true,  'EXACT_SET',           5,
            ARRAY[
                'Subscribed websites select policy','Subscribed websites insert policy',
                'Subscribed websites update policy','Subscribed websites delete policy','Subscribed websites service role policy'
            ]::text[],
            'Must have RLS=true, FORCE=false, strict column grants, and exact 5 owner/admin/service policies.'
        ),
        ('public',         'profiles',                         'REQUIRED',             true, true,  'EXACT_SET',           4,
            ARRAY['Profiles select policy','Profiles insert policy','Profiles update policy','Profiles delete policy']::text[],
            'Must have RLS=true, FORCE=false, exact 4 non-recursive self/admin policies.'
        ),
        ('storage',        'objects',                          'REQUIRED',             true, false, 'EXACT_SET',           4,
            ARRAY[
                'Website assets public read','Website assets owner insert',
                'Website assets owner update','Website assets owner delete'
            ]::text[],
            'Supabase Storage objects must have RLS=true and exact 4 website-assets policies.'
        ),
        ('storage',        'buckets',                          'REQUIRED',             true, false, 'STORAGE_PLATFORM',    0,
            ARRAY[]::text[],
            'Supabase Storage buckets metadata must exist with RLS=true and zero client write exposure.'
        ),
        ('public',         'stores',                           'REQUIRED',             true, true,  'EXACT_SET',           5,
            ARRAY['Stores select policy','Stores insert policy','Stores update policy','Stores delete policy','Stores service role policy']::text[],
            'Must have RLS=true, FORCE=false, exact 5 policies, zero anon/PUBLIC access.'
        ),
        ('public',         'store_members',                    'REQUIRED',             true, true,  'EXACT_SET',           4,
            ARRAY['Store members select policy','Store members insert policy','Store members update policy','Store members delete policy']::text[],
            'Must have RLS=true, FORCE=false, exact 4 store-member policies.'
        ),
        ('public',         'products',                         'REQUIRED',             true, true,  'EXACT_SET',           5,
            ARRAY['Products select policy','Products insert policy','Products update policy','Products delete policy','Products service role policy']::text[],
            'Must have RLS=true, FORCE=false, exact 5 store-scoped policies.'
        ),
        ('public',         'orders',                           'REQUIRED',             true, true,  'EXACT_SET',           4,
            ARRAY['Orders select policy','Orders insert policy','Orders update policy','Orders delete policy']::text[],
            'Must have RLS=true, FORCE=false, exact 4 store-scoped policies.'
        ),
        ('public',         'customers',                        'REQUIRED',             true, true,  'EXACT_SET',           4,
            ARRAY['Customers select policy','Customers insert policy','Customers update policy','Customers delete policy']::text[],
            'Must have RLS=true, FORCE=false, exact 4 store-scoped policies.'
        ),
        ('public',         'inventory_movements',              'REQUIRED',             true, true,  'EXACT_SET',           4,
            ARRAY['Inventory movements select policy','Inventory movements insert policy','Inventory movements update policy','Inventory movements delete policy']::text[],
            'Must have RLS=true, FORCE=false, exact 4 store-scoped policies.'
        ),
        ('public',         'support_tickets',                  'REQUIRED',             true, true,  'EXACT_SET',           4,
            ARRAY['Support tickets select policy','Support tickets insert policy','Support tickets update policy','Support tickets delete policy']::text[],
            'Must have RLS=true, FORCE=false, exact 4 user/admin policies.'
        ),
        ('public',         'service_trials',                   'REQUIRED',             true, true,  'EXACT_SET',           5,
            ARRAY['Service trials select policy','Service trials insert policy','Service trials update policy','Service trials delete policy','Service trials service role policy']::text[],
            'Must have RLS=true, FORCE=false, exact 5 trial policies.'
        ),
        ('public',         'payment_requests',                 'REQUIRED',             true, true,  'EXACT_SET',           3,
            ARRAY['Payment requests select policy','Payment requests insert policy','Payment requests service role policy']::text[],
            'Must have RLS=true, FORCE=false, exact 3 policies (no client UPDATE/DELETE policies).'
        ),
        ('public',         'payment_gateway_configs',          'REQUIRED',             true, true,  'EXACT_SET',           2,
            ARRAY['Payment gateway configs select policy','Payment gateway configs service role policy']::text[],
            'Must have RLS=true, FORCE=false, exact 2 policies (authenticated read-only + service_role).'
        ),
        ('public',         'service_pricing_catalog',          'REQUIRED',             true, true,  'EXACT_SET',           2,
            ARRAY['Service pricing catalog select policy','Service pricing catalog service role policy']::text[],
            'Must have RLS=true, FORCE=false, exact 2 policies (active catalog read + service_role).'
        ),
        ('public',         'website_lifecycle_audit_logs',     'REQUIRED',             true, true,  'EXACT_SET',           2,
            ARRAY['Website lifecycle audit logs admin select policy','Website lifecycle audit logs service role policy']::text[],
            'Must have RLS=true, FORCE=false, exact 2 policies (verified admin read + service_role).'
        ),
        ('amaas_internal', 'payment_review_authorizations',    'REQUIRED',             true, true,  'ZERO_POLICIES',       0,
            ARRAY[]::text[],
            'Internal capability store must have RLS=true, FORCE=false, 0 policies, zero client access.'
        ),
        ('public',         'business_module_records',          'OPTIONAL_IF_DEPLOYED', true, true,  'EXACT_SET',           4,
            ARRAY['Merchants view own business records','Merchants insert own business records','Merchants update own business records','Merchants delete own business records']::text[],
            'If deployed, must have RLS=true, FORCE=false, exact 4 store/website-scoped policies.'
        ),
        ('public',         'merchant_checkout_settings',       'OPTIONAL_IF_DEPLOYED', true, true,  'EXACT_SET',           4,
            ARRAY['Merchant checkout settings owner select','Merchant checkout settings owner insert','Merchant checkout settings owner update','Merchant checkout settings owner delete']::text[],
            'If deployed, must have RLS=true, FORCE=false, exact 4 website author policies.'
        ),
        ('public',         'merchant_payment_gateway_secrets', 'OPTIONAL_IF_DEPLOYED', true, true,  'ZERO_POLICIES',       0,
            ARRAY[]::text[],
            'If deployed, must have RLS=true, FORCE=false, 0 policies, zero anon/authenticated grants.'
        ),
        ('public',         'website_deletion_storage_cleanups','OPTIONAL_IF_DEPLOYED', true, true,  'EXACT_SET',           2,
            ARRAY['Website deletion storage cleanups admin select','Website deletion storage cleanups service role policy']::text[],
            'If deployed, must have RLS=true, FORCE=false, exact 2 admin/service_role policies.'
        ),
        ('public',         'storage_deletion_reservations',    'OPTIONAL_IF_DEPLOYED', true, true,  'EXACT_SET',           1,
            ARRAY['Storage deletion reservations service role policy']::text[],
            'If deployed, must have RLS=true, FORCE=false, exact 1 service_role policy.'
        )
),
blog_baseline_names(policyname) AS (
    SELECT unnest(ARRAY[
        'Blog posts active sub delete policy','Blog posts active sub insert policy','Blog posts active sub update policy',
        'Blog posts owner delete policy','Blog posts owner insert policy','Blog posts owner read policy',
        'Blog posts owner select policy','Blog posts owner update policy','Blog posts public published read policy',
        'Blog posts public published select policy','Blog posts service role policy'
    ]::text[])
),
catalog_tables AS (
    SELECT
        n.nspname AS schema_name,
        c.relname AS table_name,
        c.oid AS rel_oid,
        pg_catalog.pg_get_userbyid(c.relowner) AS table_owner,
        c.relrowsecurity AS rls_enabled,
        c.relforcerowsecurity AS rls_forced
    FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE c.relkind IN ('r', 'p')
      AND n.nspname IN ('public', 'storage', 'amaas_internal')
),
pol_agg AS (
    SELECT
        p.schemaname,
        p.tablename,
        pg_catalog.count(*)::integer AS actual_policy_count,
        pg_catalog.count(DISTINCT p.policyname)::integer AS distinct_policy_count,
        COALESCE(pg_catalog.array_agg(p.policyname::text ORDER BY p.policyname COLLATE "C"), ARRAY[]::text[]) AS actual_policy_names,
        COALESCE((
            SELECT pg_catalog.array_agg(d.pname ORDER BY d.pname COLLATE "C")
            FROM (
                SELECT p2.policyname::text AS pname
                FROM pg_catalog.pg_policies p2
                WHERE p2.schemaname = p.schemaname
                  AND p2.tablename = p.tablename
                GROUP BY p2.policyname
                HAVING pg_catalog.count(*) > 1
            ) d
        ), ARRAY[]::text[]) AS duplicate_policies
    FROM pg_catalog.pg_policies p
    WHERE p.schemaname IN ('public', 'storage', 'amaas_internal')
    GROUP BY p.schemaname, p.tablename
),
combined AS (
    SELECT
        e.schema_name,
        e.table_name,
        e.presence_tier,
        e.require_rls,
        e.require_no_force,
        e.baseline_kind,
        e.expected_policy_count,
        e.expected_policy_names,
        e.expected_notes,
        (ct.rel_oid IS NOT NULL) AS table_exists,
        ct.table_owner,
        ct.rls_enabled,
        ct.rls_forced,
        COALESCE(pa.actual_policy_count, 0) AS policy_count,
        COALESCE(pa.distinct_policy_count, 0) AS distinct_policy_count,
        COALESCE(pa.actual_policy_names, ARRAY[]::text[]) AS actual_policy_names,
        COALESCE(pa.duplicate_policies, ARRAY[]::text[]) AS duplicate_policies
    FROM expected_tables e
    LEFT JOIN catalog_tables ct
      ON ct.schema_name = e.schema_name
     AND ct.table_name = e.table_name
    LEFT JOIN pol_agg pa
      ON pa.schemaname = e.schema_name
     AND pa.tablename = e.table_name

    UNION ALL

    SELECT
        ct.schema_name,
        ct.table_name,
        'ADDITIONAL_CATALOG_TABLE'::text AS presence_tier,
        true AS require_rls,
        false AS require_no_force,
        'UNBASELINED'::text AS baseline_kind,
        NULL::integer AS expected_policy_count,
        ARRAY[]::text[] AS expected_policy_names,
        'Additional table without GoAMAAS policy baseline; RLS must be enabled and reviewed manually.'::text AS expected_notes,
        true AS table_exists,
        ct.table_owner,
        ct.rls_enabled,
        ct.rls_forced,
        COALESCE(pa.actual_policy_count, 0) AS policy_count,
        COALESCE(pa.distinct_policy_count, 0) AS distinct_policy_count,
        COALESCE(pa.actual_policy_names, ARRAY[]::text[]) AS actual_policy_names,
        COALESCE(pa.duplicate_policies, ARRAY[]::text[]) AS duplicate_policies
    FROM catalog_tables ct
    LEFT JOIN pol_agg pa
      ON pa.schemaname = ct.schema_name
     AND pa.tablename = ct.table_name
    WHERE NOT EXISTS (
        SELECT 1
        FROM expected_tables e
        WHERE e.schema_name = ct.schema_name
          AND e.table_name = ct.table_name
    )
),
evaluated AS (
    SELECT
        c.*,
        CASE
            WHEN NOT c.table_exists THEN ARRAY[]::text[]
            WHEN c.baseline_kind IN ('EXACT_SET', 'ZERO_POLICIES') THEN COALESCE((
                SELECT pg_catalog.array_agg(exp_n ORDER BY exp_n COLLATE "C")
                FROM pg_catalog.unnest(c.expected_policy_names) exp_n
                WHERE NOT (exp_n = ANY(c.actual_policy_names))
            ), ARRAY[]::text[])
            WHEN c.baseline_kind = 'BLOG_DUAL_STATE' AND c.policy_count = 11 AND (
                SELECT pg_catalog.count(*)::integer FROM blog_baseline_names b WHERE b.policyname = ANY(c.actual_policy_names)
            ) = 11 THEN ARRAY[]::text[]
            WHEN c.baseline_kind = 'BLOG_DUAL_STATE' THEN COALESCE((
                SELECT pg_catalog.array_agg(exp_n ORDER BY exp_n COLLATE "C")
                FROM pg_catalog.unnest(c.expected_policy_names) exp_n
                WHERE NOT (exp_n = ANY(c.actual_policy_names))
            ), ARRAY[]::text[])
            ELSE ARRAY[]::text[]
        END AS missing_policies,
        CASE
            WHEN NOT c.table_exists THEN ARRAY[]::text[]
            WHEN c.baseline_kind IN ('EXACT_SET', 'ZERO_POLICIES') THEN COALESCE((
                SELECT pg_catalog.array_agg(act_n ORDER BY act_n COLLATE "C")
                FROM pg_catalog.unnest(c.actual_policy_names) act_n
                WHERE NOT (act_n = ANY(c.expected_policy_names))
            ), ARRAY[]::text[])
            WHEN c.baseline_kind = 'BLOG_DUAL_STATE' AND c.policy_count = 11 AND (
                SELECT pg_catalog.count(*)::integer FROM blog_baseline_names b WHERE b.policyname = ANY(c.actual_policy_names)
            ) = 11 THEN ARRAY[]::text[]
            WHEN c.baseline_kind = 'BLOG_DUAL_STATE' THEN COALESCE((
                SELECT pg_catalog.array_agg(act_n ORDER BY act_n COLLATE "C")
                FROM pg_catalog.pg_policies p2
                JOIN pg_catalog.unnest(ARRAY[p2.policyname::text]) act_n ON true
                WHERE p2.schemaname = c.schema_name
                  AND p2.tablename = c.table_name
                  AND NOT (act_n = ANY(c.expected_policy_names))
            ), ARRAY[]::text[])
            ELSE ARRAY[]::text[]
        END AS unexpected_policies,
        (
            c.table_exists
            AND c.baseline_kind = 'BLOG_DUAL_STATE'
            AND c.policy_count = 11
            AND c.distinct_policy_count = 11
            AND (SELECT pg_catalog.count(*)::integer FROM blog_baseline_names b WHERE b.policyname = ANY(c.actual_policy_names)) = 11
        ) AS is_exact_blog_baseline_names
    FROM combined c
)
SELECT
    schema_name,
    table_name,
    presence_tier,
    table_exists,
    table_owner,
    rls_enabled,
    rls_forced,
    policy_count,
    expected_policy_count,
    missing_policies,
    unexpected_policies,
    duplicate_policies,
    CASE
        WHEN NOT table_exists AND presence_tier = 'REQUIRED' THEN 'FAIL'
        WHEN NOT table_exists AND presence_tier = 'OPTIONAL_IF_DEPLOYED' THEN 'INCOMPLETE'
        WHEN require_rls AND rls_enabled IS NOT TRUE THEN 'FAIL'
        WHEN require_no_force AND rls_forced IS TRUE THEN 'FAIL'
        WHEN pg_catalog.cardinality(duplicate_policies) > 0 THEN 'FAIL'
        WHEN baseline_kind = 'ZERO_POLICIES' AND policy_count > 0 THEN 'FAIL'
        WHEN baseline_kind = 'EXACT_SET'
             AND (pg_catalog.cardinality(missing_policies) > 0 OR pg_catalog.cardinality(unexpected_policies) > 0 OR policy_count <> expected_policy_count)
            THEN 'FAIL'
        WHEN baseline_kind = 'BLOG_DUAL_STATE' AND is_exact_blog_baseline_names THEN 'INCOMPLETE'
        WHEN baseline_kind = 'BLOG_DUAL_STATE'
             AND (pg_catalog.cardinality(missing_policies) > 0 OR pg_catalog.cardinality(unexpected_policies) > 0 OR policy_count <> 7)
            THEN 'FAIL'
        WHEN baseline_kind = 'UNBASELINED' THEN 'INCOMPLETE'
        WHEN baseline_kind = 'STORAGE_PLATFORM' AND policy_count > 0 THEN 'INCOMPLETE'
        ELSE 'PASS'
    END AS audit_status,
    CASE
        WHEN NOT table_exists AND presence_tier = 'REQUIRED'
            THEN 'FAIL: Required table is missing from PostgreSQL catalog.'
        WHEN NOT table_exists AND presence_tier = 'OPTIONAL_IF_DEPLOYED'
            THEN 'INCOMPLETE: Optional feature table is not deployed.'
        WHEN require_rls AND rls_enabled IS NOT TRUE
            THEN 'FAIL: Row Level Security (relrowsecurity) is DISABLED.'
        WHEN require_no_force AND rls_forced IS TRUE
            THEN 'FAIL: FORCE ROW LEVEL SECURITY is unexpectedly enabled (risks breaking SECURITY DEFINER / service workflows).'
        WHEN pg_catalog.cardinality(duplicate_policies) > 0
            THEN 'FAIL: Duplicate policy names detected: ' || pg_catalog.array_to_string(duplicate_policies, ', ')
        WHEN baseline_kind = 'ZERO_POLICIES' AND policy_count > 0
            THEN 'FAIL: Server-only/internal table must have 0 RLS policies, found ' || policy_count || '.'
        WHEN baseline_kind = 'EXACT_SET'
             AND (pg_catalog.cardinality(missing_policies) > 0 OR pg_catalog.cardinality(unexpected_policies) > 0 OR policy_count <> expected_policy_count)
            THEN 'FAIL: Policy inventory mismatch (missing=[' || pg_catalog.array_to_string(missing_policies, ', ') || '], unexpected=[' || pg_catalog.array_to_string(unexpected_policies, ', ') || ']).'
        WHEN baseline_kind = 'BLOG_DUAL_STATE' AND is_exact_blog_baseline_names
            THEN 'INCOMPLETE (UNHARDENED BASELINE): Exact 11 pre-hardening Blog RLS policy names active; apply 20261213 hardening.'
        WHEN baseline_kind = 'BLOG_DUAL_STATE'
             AND (pg_catalog.cardinality(missing_policies) > 0 OR pg_catalog.cardinality(unexpected_policies) > 0 OR policy_count <> 7)
            THEN 'FAIL: Blog policy inventory is missing, mixed, or unexpected (missing=[' || pg_catalog.array_to_string(missing_policies, ', ') || '], unexpected=[' || pg_catalog.array_to_string(unexpected_policies, ', ') || ']).'
        WHEN baseline_kind = 'UNBASELINED'
            THEN 'INCOMPLETE: Additional table discovered without GoAMAAS policy baseline; RLS is enabled, inspect policies in Query 4.'
        WHEN baseline_kind = 'STORAGE_PLATFORM' AND policy_count > 0
            THEN 'INCOMPLETE: storage.buckets has platform-managed policies; inspect Query 4 before relying on them.'
        ELSE 'PASS: RLS state and exact expected policy inventory verified (verify expressions in Query 4). ' || expected_notes
    END AS interpretation
FROM evaluated
ORDER BY
    CASE presence_tier
        WHEN 'REQUIRED' THEN 1
        WHEN 'OPTIONAL_IF_DEPLOYED' THEN 2
        ELSE 3
    END,
    schema_name,
    table_name;


-- ----------------------------------------------------------------------------
-- QUERY 3A: Blog RLS Hardening State Summary (public.website_blog_posts)
-- Verifies exact 7 hardened policies OR exact 11 baseline policies including
-- permissive mode, command, exact role arrays, exact normalized USING and
-- WITH CHECK expressions, duplicate prevention, and unmodified
-- can_author_website_blog(uuid).
-- ----------------------------------------------------------------------------
WITH hardened_specs(policyname, expected_cmd, expected_roles, expected_qual, expected_with_check) AS (
    VALUES
        ('Author Select Blog Posts',           'SELECT', ARRAY['authenticated']::name[],        'can_author_website_blog(website_id)', NULL::text),
        ('Admin Select Blog Posts',            'SELECT', ARRAY['authenticated']::name[],        'is_admin()', NULL::text),
        ('Public Select Published Blog Posts', 'SELECT', ARRAY['anon','authenticated']::name[], '((status = ''published'') AND is_website_publicly_live(website_id))', NULL::text),
        ('Author Insert Blog Posts',           'INSERT', ARRAY['authenticated']::name[],        NULL::text, '(can_author_website_blog(website_id) AND is_website_subscription_active(website_id))'),
        ('Author Update Blog Posts',           'UPDATE', ARRAY['authenticated']::name[],        '(can_author_website_blog(website_id) AND is_website_subscription_active(website_id))', '(can_author_website_blog(website_id) AND is_website_subscription_active(website_id))'),
        ('Author Delete Blog Posts',           'DELETE', ARRAY['authenticated']::name[],        '(can_author_website_blog(website_id) AND is_website_subscription_active(website_id))', NULL::text),
        ('Service Role Full Access Blog Posts','ALL',    ARRAY['service_role']::name[],         'true', 'true')
),
baseline_specs(policyname, expected_cmd, expected_roles, expected_qual, expected_with_check) AS (
    VALUES
        ('Blog posts active sub delete policy',    'DELETE', ARRAY['authenticated']::name[],        '(can_author_website_blog(website_id) AND is_website_subscription_active(website_id))', NULL::text),
        ('Blog posts active sub insert policy',    'INSERT', ARRAY['authenticated']::name[],        NULL::text, '(can_author_website_blog(website_id) AND is_website_subscription_active(website_id))'),
        ('Blog posts active sub update policy',    'UPDATE', ARRAY['authenticated']::name[],        '(can_author_website_blog(website_id) AND is_website_subscription_active(website_id))', '(can_author_website_blog(website_id) AND is_website_subscription_active(website_id))'),
        ('Blog posts owner delete policy',         'DELETE', ARRAY['authenticated']::name[],        '(EXISTS (SELECT 1 FROM subscribed_websites sw WHERE ((sw.id = website_blog_posts.website_id) AND ((sw.user_id = auth.uid()) OR ((sw.store_id IS NOT NULL) AND can_manage_store(sw.store_id)) OR is_admin()))))', NULL::text),
        ('Blog posts owner insert policy',         'INSERT', ARRAY['authenticated']::name[],        NULL::text, '(((user_id = auth.uid()) OR is_admin()) AND (EXISTS (SELECT 1 FROM subscribed_websites sw WHERE ((sw.id = website_blog_posts.website_id) AND ((sw.user_id = auth.uid()) OR ((sw.store_id IS NOT NULL) AND can_manage_store(sw.store_id)) OR is_admin())))))'),
        ('Blog posts owner read policy',           'SELECT', ARRAY['authenticated']::name[],        '((user_id = auth.uid()) OR ((store_id IS NOT NULL) AND can_access_store(store_id)) OR (EXISTS (SELECT 1 FROM subscribed_websites sw WHERE ((sw.id = website_blog_posts.website_id) AND ((sw.user_id = auth.uid()) OR ((sw.store_id IS NOT NULL) AND can_access_store(sw.store_id)))))) OR is_admin())', NULL::text),
        ('Blog posts owner select policy',         'SELECT', ARRAY['authenticated']::name[],        'can_author_website_blog(website_id)', NULL::text),
        ('Blog posts owner update policy',         'UPDATE', ARRAY['authenticated']::name[],        '(EXISTS (SELECT 1 FROM subscribed_websites sw WHERE ((sw.id = website_blog_posts.website_id) AND ((sw.user_id = auth.uid()) OR ((sw.store_id IS NOT NULL) AND can_manage_store(sw.store_id)) OR is_admin()))))', '(EXISTS (SELECT 1 FROM subscribed_websites sw WHERE ((sw.id = website_blog_posts.website_id) AND ((sw.user_id = auth.uid()) OR ((sw.store_id IS NOT NULL) AND can_manage_store(sw.store_id)) OR is_admin()))))'),
        ('Blog posts public published read policy','SELECT', ARRAY['anon','authenticated']::name[], '((status = ''published'') AND is_website_publicly_live(website_id))', NULL::text),
        ('Blog posts public published select policy','SELECT',ARRAY['anon','authenticated']::name[],'((status = ''published'') AND is_website_subscription_active(website_id) AND (EXISTS (SELECT 1 FROM subscribed_websites sw WHERE ((sw.id = website_blog_posts.website_id) AND (sw.deployment_status = ''live'')))))', NULL::text),
        ('Blog posts service role policy',         'ALL',    ARRAY['service_role']::name[],         'true', 'true')
),
blog_rel AS (
    SELECT c.oid, c.relrowsecurity, c.relforcerowsecurity
    FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname = 'website_blog_posts' AND c.relkind IN ('r', 'p')
),
blog_pols AS (
    SELECT
        policyname::text AS policyname,
        permissive,
        cmd,
        roles,
        NULLIF(pg_catalog.btrim(pg_catalog.replace(pg_catalog.replace(pg_catalog.regexp_replace(pg_catalog.regexp_replace(pg_catalog.regexp_replace(pg_catalog.replace(COALESCE(qual, ''), E'\r', ''), '\s+', ' ', 'g'), '\mpublic\.', '', 'g'), '::text\M', '', 'g'), '( ', '('), ' )', ')')), '') AS norm_qual,
        NULLIF(pg_catalog.btrim(pg_catalog.replace(pg_catalog.replace(pg_catalog.regexp_replace(pg_catalog.regexp_replace(pg_catalog.regexp_replace(pg_catalog.replace(COALESCE(with_check, ''), E'\r', ''), '\s+', ' ', 'g'), '\mpublic\.', '', 'g'), '::text\M', '', 'g'), '( ', '('), ' )', ')')), '') AS norm_with_check
    FROM pg_catalog.pg_policies
    WHERE schemaname = 'public' AND tablename = 'website_blog_posts'
),
cab_check AS (
    SELECT
        p.oid,
        pg_catalog.pg_get_userbyid(p.proowner) = 'postgres'
        AND l.lanname = 'plpgsql'
        AND p.prosecdef IS TRUE
        AND p.provolatile::text = 's'
        AND 'search_path=pg_catalog, public, pg_temp' = ANY(COALESCE(p.proconfig, ARRAY[]::text[]))
        AND pg_catalog.btrim(pg_catalog.regexp_replace(pg_catalog.replace(COALESCE(p.prosrc, ''), E'\r', ''), '\s+', ' ', 'g'))
            = 'DECLARE v_uid UUID; v_site RECORD; BEGIN v_uid := auth.uid(); IF v_uid IS NULL OR p_website_id IS NULL THEN RETURN FALSE; END IF; SELECT id, user_id, store_id INTO v_site FROM public.subscribed_websites WHERE id = p_website_id LIMIT 1; IF NOT FOUND THEN RETURN FALSE; END IF; IF v_site.user_id IS NOT NULL AND v_site.user_id = v_uid THEN RETURN TRUE; END IF; IF v_site.store_id IS NOT NULL THEN IF EXISTS ( SELECT 1 FROM public.stores s WHERE s.id = v_site.store_id AND s.owner_id = v_uid ) THEN RETURN TRUE; END IF; IF EXISTS ( SELECT 1 FROM public.store_members sm WHERE sm.store_id = v_site.store_id AND sm.user_id = v_uid AND sm.status = ''active'' ) THEN RETURN TRUE; END IF; END IF; RETURN FALSE; END;'
        AND p.proacl IS NOT NULL
        AND (
            SELECT pg_catalog.array_agg(
                pg_catalog.format(
                    '%s:%s:%s%s',
                    CASE WHEN x.grantee = 0 THEN 'PUBLIC' ELSE COALESCE(r.rolname, x.grantee::text) END,
                    x.privilege_type,
                    pg_catalog.pg_get_userbyid(x.grantor),
                    CASE WHEN x.is_grantable THEN ':GRANTABLE' ELSE '' END
                )
                ORDER BY
                    CASE WHEN x.grantee = 0 THEN 'PUBLIC' ELSE COALESCE(r.rolname, x.grantee::text) END COLLATE "C",
                    x.privilege_type COLLATE "C"
            )
            FROM pg_catalog.aclexplode(COALESCE(p.proacl, pg_catalog.acldefault('f', p.proowner))) x
            LEFT JOIN pg_catalog.pg_roles r ON r.oid = x.grantee
        ) = ARRAY['anon:EXECUTE:postgres','authenticated:EXECUTE:postgres','postgres:EXECUTE:postgres','service_role:EXECUTE:postgres']::text[] AS cab_intact
    FROM pg_catalog.pg_proc p
    JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
    JOIN pg_catalog.pg_language l ON l.oid = p.prolang
    WHERE n.nspname = 'public'
      AND p.proname = 'can_author_website_blog'
      AND pg_catalog.oidvectortypes(p.proargtypes) = 'uuid'
),
stats AS (
    SELECT
        (SELECT oid IS NOT NULL AND relrowsecurity IS TRUE AND relforcerowsecurity IS FALSE FROM blog_rel) AS rls_flags_ok,
        COALESCE((SELECT cab_intact FROM cab_check LIMIT 1), false) AS cab_intact,
        (SELECT pg_catalog.count(*)::integer FROM blog_pols) AS total_policies,
        (SELECT pg_catalog.count(DISTINCT policyname)::integer FROM blog_pols) AS distinct_policies,
        (
            SELECT pg_catalog.count(*)::integer
            FROM hardened_specs hs
            JOIN blog_pols bp ON bp.policyname = hs.policyname
            WHERE bp.permissive = 'PERMISSIVE'
              AND bp.cmd IS NOT DISTINCT FROM hs.expected_cmd
              AND bp.roles IS NOT DISTINCT FROM hs.expected_roles
              AND bp.norm_qual IS NOT DISTINCT FROM hs.expected_qual
              AND bp.norm_with_check IS NOT DISTINCT FROM hs.expected_with_check
        ) AS hardened_exact_matches,
        (
            SELECT pg_catalog.count(*)::integer
            FROM baseline_specs bs
            JOIN blog_pols bp ON bp.policyname = bs.policyname
            WHERE bp.permissive = 'PERMISSIVE'
              AND bp.cmd IS NOT DISTINCT FROM bs.expected_cmd
              AND bp.roles IS NOT DISTINCT FROM bs.expected_roles
              AND bp.norm_qual IS NOT DISTINCT FROM bs.expected_qual
              AND bp.norm_with_check IS NOT DISTINCT FROM bs.expected_with_check
        ) AS baseline_exact_matches,
        (
            SELECT pg_catalog.count(*)::integer
            FROM blog_pols bp
            WHERE NOT EXISTS (SELECT 1 FROM hardened_specs hs WHERE hs.policyname = bp.policyname)
              AND NOT EXISTS (SELECT 1 FROM baseline_specs bs WHERE bs.policyname = bp.policyname)
        ) AS unknown_policies
)
SELECT
    'public.website_blog_posts'::text AS target_table,
    COALESCE(rls_flags_ok, false) AS rls_flags_ok,
    cab_intact AS can_author_website_blog_unmodified,
    total_policies,
    distinct_policies,
    hardened_exact_matches,
    baseline_exact_matches,
    unknown_policies,
    CASE
        WHEN COALESCE(rls_flags_ok, false) AND total_policies = 7 AND distinct_policies = 7 AND hardened_exact_matches = 7 AND baseline_exact_matches = 0 AND unknown_policies = 0
            THEN 'HARDENED (7 exact)'
        WHEN COALESCE(rls_flags_ok, false) AND total_policies = 11 AND distinct_policies = 11 AND baseline_exact_matches = 11 AND hardened_exact_matches = 0 AND unknown_policies = 0
            THEN 'BASELINE (11 exact)'
        ELSE 'INVALID / MIXED / DRIFT'
    END AS detected_blog_rls_state,
    CASE
        WHEN NOT COALESCE(rls_flags_ok, false) OR NOT cab_intact THEN 'FAIL'
        WHEN total_policies = 7 AND distinct_policies = 7 AND hardened_exact_matches = 7 AND baseline_exact_matches = 0 AND unknown_policies = 0
            THEN 'PASS'
        WHEN total_policies = 11 AND distinct_policies = 11 AND baseline_exact_matches = 11 AND hardened_exact_matches = 0 AND unknown_policies = 0
            THEN 'INCOMPLETE'
        ELSE 'FAIL'
    END AS audit_status,
    CASE
        WHEN NOT COALESCE(rls_flags_ok, false)
            THEN 'FAIL: website_blog_posts missing or relrowsecurity<>true / relforcerowsecurity<>false.'
        WHEN NOT cab_intact
            THEN 'FAIL: can_author_website_blog(uuid) is missing or modified from immutable Production baseline.'
        WHEN total_policies = 7 AND distinct_policies = 7 AND hardened_exact_matches = 7 AND baseline_exact_matches = 0 AND unknown_policies = 0
            THEN 'PASS: Exact 7-policy hardened Blog RLS baseline (names, commands, roles, permissive mode, USING, WITH CHECK) and unmodified can_author_website_blog(uuid) verified.'
        WHEN total_policies = 11 AND distinct_policies = 11 AND baseline_exact_matches = 11 AND hardened_exact_matches = 0 AND unknown_policies = 0
            THEN 'INCOMPLETE (UNHARDENED BASELINE): Exact 11-policy baseline matches pre-hardening definition; apply 20261213_blog_rls_subscription_hardening.sql.'
        ELSE 'FAIL: Mixed, duplicate, missing, unknown, or drifted Blog RLS policy configuration detected (check Query 3B).'
    END AS interpretation
FROM stats;


-- ----------------------------------------------------------------------------
-- QUERY 3B: Blog RLS Per-Policy Diagnostic Matrix (website_blog_posts)
-- Shows missing, duplicate, mismatched, or unexpected Blog policies row by row.
-- ----------------------------------------------------------------------------
WITH hardened_specs(policyname, expected_cmd, expected_roles, expected_qual, expected_with_check) AS (
    VALUES
        ('Author Select Blog Posts',           'SELECT', ARRAY['authenticated']::name[],        'can_author_website_blog(website_id)', NULL::text),
        ('Admin Select Blog Posts',            'SELECT', ARRAY['authenticated']::name[],        'is_admin()', NULL::text),
        ('Public Select Published Blog Posts', 'SELECT', ARRAY['anon','authenticated']::name[], '((status = ''published'') AND is_website_publicly_live(website_id))', NULL::text),
        ('Author Insert Blog Posts',           'INSERT', ARRAY['authenticated']::name[],        NULL::text, '(can_author_website_blog(website_id) AND is_website_subscription_active(website_id))'),
        ('Author Update Blog Posts',           'UPDATE', ARRAY['authenticated']::name[],        '(can_author_website_blog(website_id) AND is_website_subscription_active(website_id))', '(can_author_website_blog(website_id) AND is_website_subscription_active(website_id))'),
        ('Author Delete Blog Posts',           'DELETE', ARRAY['authenticated']::name[],        '(can_author_website_blog(website_id) AND is_website_subscription_active(website_id))', NULL::text),
        ('Service Role Full Access Blog Posts','ALL',    ARRAY['service_role']::name[],         'true', 'true')
),
baseline_specs(policyname, expected_cmd, expected_roles, expected_qual, expected_with_check) AS (
    VALUES
        ('Blog posts active sub delete policy',    'DELETE', ARRAY['authenticated']::name[],        '(can_author_website_blog(website_id) AND is_website_subscription_active(website_id))', NULL::text),
        ('Blog posts active sub insert policy',    'INSERT', ARRAY['authenticated']::name[],        NULL::text, '(can_author_website_blog(website_id) AND is_website_subscription_active(website_id))'),
        ('Blog posts active sub update policy',    'UPDATE', ARRAY['authenticated']::name[],        '(can_author_website_blog(website_id) AND is_website_subscription_active(website_id))', '(can_author_website_blog(website_id) AND is_website_subscription_active(website_id))'),
        ('Blog posts owner delete policy',         'DELETE', ARRAY['authenticated']::name[],        '(EXISTS (SELECT 1 FROM subscribed_websites sw WHERE ((sw.id = website_blog_posts.website_id) AND ((sw.user_id = auth.uid()) OR ((sw.store_id IS NOT NULL) AND can_manage_store(sw.store_id)) OR is_admin()))))', NULL::text),
        ('Blog posts owner insert policy',         'INSERT', ARRAY['authenticated']::name[],        NULL::text, '(((user_id = auth.uid()) OR is_admin()) AND (EXISTS (SELECT 1 FROM subscribed_websites sw WHERE ((sw.id = website_blog_posts.website_id) AND ((sw.user_id = auth.uid()) OR ((sw.store_id IS NOT NULL) AND can_manage_store(sw.store_id)) OR is_admin())))))'),
        ('Blog posts owner read policy',           'SELECT', ARRAY['authenticated']::name[],        '((user_id = auth.uid()) OR ((store_id IS NOT NULL) AND can_access_store(store_id)) OR (EXISTS (SELECT 1 FROM subscribed_websites sw WHERE ((sw.id = website_blog_posts.website_id) AND ((sw.user_id = auth.uid()) OR ((sw.store_id IS NOT NULL) AND can_access_store(sw.store_id)))))) OR is_admin())', NULL::text),
        ('Blog posts owner select policy',         'SELECT', ARRAY['authenticated']::name[],        'can_author_website_blog(website_id)', NULL::text),
        ('Blog posts owner update policy',         'UPDATE', ARRAY['authenticated']::name[],        '(EXISTS (SELECT 1 FROM subscribed_websites sw WHERE ((sw.id = website_blog_posts.website_id) AND ((sw.user_id = auth.uid()) OR ((sw.store_id IS NOT NULL) AND can_manage_store(sw.store_id)) OR is_admin()))))', '(EXISTS (SELECT 1 FROM subscribed_websites sw WHERE ((sw.id = website_blog_posts.website_id) AND ((sw.user_id = auth.uid()) OR ((sw.store_id IS NOT NULL) AND can_manage_store(sw.store_id)) OR is_admin()))))'),
        ('Blog posts public published read policy','SELECT', ARRAY['anon','authenticated']::name[], '((status = ''published'') AND is_website_publicly_live(website_id))', NULL::text),
        ('Blog posts public published select policy','SELECT',ARRAY['anon','authenticated']::name[],'((status = ''published'') AND is_website_subscription_active(website_id) AND (EXISTS (SELECT 1 FROM subscribed_websites sw WHERE ((sw.id = website_blog_posts.website_id) AND (sw.deployment_status = ''live'')))))', NULL::text),
        ('Blog posts service role policy',         'ALL',    ARRAY['service_role']::name[],         'true', 'true')
),
blog_pols AS (
    SELECT
        policyname::text AS policyname,
        permissive,
        cmd,
        roles,
        NULLIF(pg_catalog.btrim(pg_catalog.replace(pg_catalog.replace(pg_catalog.regexp_replace(pg_catalog.regexp_replace(pg_catalog.regexp_replace(pg_catalog.replace(COALESCE(qual, ''), E'\r', ''), '\s+', ' ', 'g'), '\mpublic\.', '', 'g'), '::text\M', '', 'g'), '( ', '('), ' )', ')')), '') AS norm_qual,
        NULLIF(pg_catalog.btrim(pg_catalog.replace(pg_catalog.replace(pg_catalog.regexp_replace(pg_catalog.regexp_replace(pg_catalog.regexp_replace(pg_catalog.replace(COALESCE(with_check, ''), E'\r', ''), '\s+', ' ', 'g'), '\mpublic\.', '', 'g'), '::text\M', '', 'g'), '( ', '('), ' )', ')')), '') AS norm_with_check,
        pg_catalog.count(*) OVER (PARTITION BY policyname) AS occurrences
    FROM pg_catalog.pg_policies
    WHERE schemaname = 'public' AND tablename = 'website_blog_posts'
),
mode_detect AS (
    SELECT
        CASE
            WHEN pg_catalog.count(*) = 11
                 AND pg_catalog.count(*) FILTER (WHERE policyname IN (SELECT policyname FROM baseline_specs)) = 11
                 AND pg_catalog.count(*) FILTER (WHERE policyname IN (SELECT policyname FROM hardened_specs)) = 0
                THEN 'BASELINE'
            ELSE 'HARDENED'
        END AS active_expectation_mode
    FROM blog_pols
),
expected_active AS (
    SELECT 'HARDENED'::text AS spec_mode, policyname, expected_cmd, expected_roles, expected_qual, expected_with_check
    FROM hardened_specs
    WHERE (SELECT active_expectation_mode FROM mode_detect) = 'HARDENED'
    UNION ALL
    SELECT 'BASELINE'::text AS spec_mode, policyname, expected_cmd, expected_roles, expected_qual, expected_with_check
    FROM baseline_specs
    WHERE (SELECT active_expectation_mode FROM mode_detect) = 'BASELINE'
)
SELECT
    COALESCE(ea.spec_mode, 'UNEXPECTED') AS expected_mode,
    COALESCE(bp.policyname, ea.policyname) AS policyname,
    bp.permissive,
    COALESCE(bp.cmd, ea.expected_cmd) AS cmd,
    bp.roles AS actual_roles,
    ea.expected_roles,
    bp.norm_qual AS actual_norm_qual,
    ea.expected_qual,
    bp.norm_with_check AS actual_norm_with_check,
    ea.expected_with_check,
    CASE
        WHEN ea.policyname IS NULL THEN 'FAIL'
        WHEN bp.policyname IS NULL THEN 'FAIL'
        WHEN bp.occurrences > 1 THEN 'FAIL'
        WHEN bp.permissive <> 'PERMISSIVE'
          OR bp.cmd IS DISTINCT FROM ea.expected_cmd
          OR bp.roles IS DISTINCT FROM ea.expected_roles
          OR bp.norm_qual IS DISTINCT FROM ea.expected_qual
          OR bp.norm_with_check IS DISTINCT FROM ea.expected_with_check THEN 'FAIL'
        WHEN ea.spec_mode = 'BASELINE' THEN 'INCOMPLETE'
        ELSE 'PASS'
    END AS audit_status,
    CASE
        WHEN ea.policyname IS NULL THEN 'FAIL: Unexpected policy present on website_blog_posts.'
        WHEN bp.policyname IS NULL THEN 'FAIL: Expected policy missing on website_blog_posts.'
        WHEN bp.occurrences > 1 THEN 'FAIL: Duplicate policy definitions detected.'
        WHEN bp.permissive <> 'PERMISSIVE' THEN 'FAIL: Policy mode must be PERMISSIVE.'
        WHEN bp.cmd IS DISTINCT FROM ea.expected_cmd THEN 'FAIL: Policy command mismatch.'
        WHEN bp.roles IS DISTINCT FROM ea.expected_roles THEN 'FAIL: Policy role list mismatch.'
        WHEN bp.norm_qual IS DISTINCT FROM ea.expected_qual THEN 'FAIL: Normalized USING expression differs from expected baseline.'
        WHEN bp.norm_with_check IS DISTINCT FROM ea.expected_with_check THEN 'FAIL: Normalized WITH CHECK expression differs from expected baseline.'
        WHEN ea.spec_mode = 'BASELINE' THEN 'INCOMPLETE: Pre-hardening baseline policy matches historical baseline (apply 20261213 hardening).'
        ELSE 'PASS: Exact hardened Blog policy attributes and expressions verified.'
    END AS interpretation
FROM expected_active ea
FULL OUTER JOIN blog_pols bp ON bp.policyname = ea.policyname
ORDER BY COALESCE(bp.policyname, ea.policyname) COLLATE "C";


-- ----------------------------------------------------------------------------
-- QUERY 4: Complete Policy Inventory & Exact Expression / Role Audit
-- Verifies exact expected policies (permissive, cmd, roles, normalized USING &
-- WITH CHECK) across all critical tables, explicitly distinguishes legitimate
-- public read policies from unsafe public/anon access, and marks any
-- unclassified policy on unbaselined tables as INCOMPLETE (never blind PASS).
-- ----------------------------------------------------------------------------
WITH expected_policy_specs(
    schema_name, table_name, policyname, policy_class,
    expected_permissive, expected_cmd, expected_roles, expected_qual, expected_with_check
) AS (
    VALUES
        -- website_blog_posts (HARDENED 7)
        ('public','website_blog_posts','Author Select Blog Posts','HARDENED','PERMISSIVE','SELECT',ARRAY['authenticated']::name[],'can_author_website_blog(website_id)',NULL::text),
        ('public','website_blog_posts','Admin Select Blog Posts','HARDENED','PERMISSIVE','SELECT',ARRAY['authenticated']::name[],'is_admin()',NULL::text),
        ('public','website_blog_posts','Public Select Published Blog Posts','LEGITIMATE_PUBLIC_READ','PERMISSIVE','SELECT',ARRAY['anon','authenticated']::name[],'((status = ''published'') AND is_website_publicly_live(website_id))',NULL::text),
        ('public','website_blog_posts','Author Insert Blog Posts','HARDENED','PERMISSIVE','INSERT',ARRAY['authenticated']::name[],NULL::text,'(can_author_website_blog(website_id) AND is_website_subscription_active(website_id))'),
        ('public','website_blog_posts','Author Update Blog Posts','HARDENED','PERMISSIVE','UPDATE',ARRAY['authenticated']::name[],'(can_author_website_blog(website_id) AND is_website_subscription_active(website_id))','(can_author_website_blog(website_id) AND is_website_subscription_active(website_id))'),
        ('public','website_blog_posts','Author Delete Blog Posts','HARDENED','PERMISSIVE','DELETE',ARRAY['authenticated']::name[],'(can_author_website_blog(website_id) AND is_website_subscription_active(website_id))',NULL::text),
        ('public','website_blog_posts','Service Role Full Access Blog Posts','SERVICE_ROLE','PERMISSIVE','ALL',ARRAY['service_role']::name[],'true','true'),
        -- website_blog_posts (BASELINE 11 - historical unhardened)
        ('public','website_blog_posts','Blog posts active sub delete policy','BLOG_BASELINE','PERMISSIVE','DELETE',ARRAY['authenticated']::name[],'(can_author_website_blog(website_id) AND is_website_subscription_active(website_id))',NULL::text),
        ('public','website_blog_posts','Blog posts active sub insert policy','BLOG_BASELINE','PERMISSIVE','INSERT',ARRAY['authenticated']::name[],NULL::text,'(can_author_website_blog(website_id) AND is_website_subscription_active(website_id))'),
        ('public','website_blog_posts','Blog posts active sub update policy','BLOG_BASELINE','PERMISSIVE','UPDATE',ARRAY['authenticated']::name[],'(can_author_website_blog(website_id) AND is_website_subscription_active(website_id))','(can_author_website_blog(website_id) AND is_website_subscription_active(website_id))'),
        ('public','website_blog_posts','Blog posts owner delete policy','BLOG_BASELINE','PERMISSIVE','DELETE',ARRAY['authenticated']::name[],'(EXISTS (SELECT 1 FROM subscribed_websites sw WHERE ((sw.id = website_blog_posts.website_id) AND ((sw.user_id = auth.uid()) OR ((sw.store_id IS NOT NULL) AND can_manage_store(sw.store_id)) OR is_admin()))))',NULL::text),
        ('public','website_blog_posts','Blog posts owner insert policy','BLOG_BASELINE','PERMISSIVE','INSERT',ARRAY['authenticated']::name[],NULL::text,'(((user_id = auth.uid()) OR is_admin()) AND (EXISTS (SELECT 1 FROM subscribed_websites sw WHERE ((sw.id = website_blog_posts.website_id) AND ((sw.user_id = auth.uid()) OR ((sw.store_id IS NOT NULL) AND can_manage_store(sw.store_id)) OR is_admin())))))'),
        ('public','website_blog_posts','Blog posts owner read policy','BLOG_BASELINE','PERMISSIVE','SELECT',ARRAY['authenticated']::name[],'((user_id = auth.uid()) OR ((store_id IS NOT NULL) AND can_access_store(store_id)) OR (EXISTS (SELECT 1 FROM subscribed_websites sw WHERE ((sw.id = website_blog_posts.website_id) AND ((sw.user_id = auth.uid()) OR ((sw.store_id IS NOT NULL) AND can_access_store(sw.store_id)))))) OR is_admin())',NULL::text),
        ('public','website_blog_posts','Blog posts owner select policy','BLOG_BASELINE','PERMISSIVE','SELECT',ARRAY['authenticated']::name[],'can_author_website_blog(website_id)',NULL::text),
        ('public','website_blog_posts','Blog posts owner update policy','BLOG_BASELINE','PERMISSIVE','UPDATE',ARRAY['authenticated']::name[],'(EXISTS (SELECT 1 FROM subscribed_websites sw WHERE ((sw.id = website_blog_posts.website_id) AND ((sw.user_id = auth.uid()) OR ((sw.store_id IS NOT NULL) AND can_manage_store(sw.store_id)) OR is_admin()))))','(EXISTS (SELECT 1 FROM subscribed_websites sw WHERE ((sw.id = website_blog_posts.website_id) AND ((sw.user_id = auth.uid()) OR ((sw.store_id IS NOT NULL) AND can_manage_store(sw.store_id)) OR is_admin()))))'),
        ('public','website_blog_posts','Blog posts public published read policy','BLOG_BASELINE_PUBLIC','PERMISSIVE','SELECT',ARRAY['anon','authenticated']::name[],'((status = ''published'') AND is_website_publicly_live(website_id))',NULL::text),
        ('public','website_blog_posts','Blog posts public published select policy','BLOG_BASELINE_PUBLIC','PERMISSIVE','SELECT',ARRAY['anon','authenticated']::name[],'((status = ''published'') AND is_website_subscription_active(website_id) AND (EXISTS (SELECT 1 FROM subscribed_websites sw WHERE ((sw.id = website_blog_posts.website_id) AND (sw.deployment_status = ''live'')))))',NULL::text),
        ('public','website_blog_posts','Blog posts service role policy','BLOG_BASELINE','PERMISSIVE','ALL',ARRAY['service_role']::name[],'true','true'),
        -- profiles
        ('public','profiles','Profiles select policy','TENANT_AUTHENTICATED','PERMISSIVE','SELECT',ARRAY['authenticated']::name[],'((auth.uid() = id) OR is_admin())',NULL::text),
        ('public','profiles','Profiles insert policy','TENANT_AUTHENTICATED','PERMISSIVE','INSERT',ARRAY['authenticated']::name[],NULL::text,'((auth.uid() = id) AND ((role = ''merchant'') OR is_admin()))'),
        ('public','profiles','Profiles update policy','TENANT_AUTHENTICATED','PERMISSIVE','UPDATE',ARRAY['authenticated']::name[],'((auth.uid() = id) OR is_admin())','((auth.uid() = id) OR is_admin())'),
        ('public','profiles','Profiles delete policy','TENANT_AUTHENTICATED','PERMISSIVE','DELETE',ARRAY['authenticated']::name[],'is_admin()',NULL::text),
        -- stores
        ('public','stores','Stores select policy','TENANT_AUTHENTICATED','PERMISSIVE','SELECT',ARRAY['authenticated']::name[],'((auth.uid() = owner_id) OR can_access_store(id))',NULL::text),
        ('public','stores','Stores insert policy','TENANT_AUTHENTICATED','PERMISSIVE','INSERT',ARRAY['authenticated']::name[],NULL::text,'(auth.uid() = owner_id)'),
        ('public','stores','Stores update policy','TENANT_AUTHENTICATED','PERMISSIVE','UPDATE',ARRAY['authenticated']::name[],'((auth.uid() = owner_id) OR is_verified_platform_admin(auth.uid()))','((auth.uid() = owner_id) OR is_verified_platform_admin(auth.uid()))'),
        ('public','stores','Stores delete policy','TENANT_AUTHENTICATED','PERMISSIVE','DELETE',ARRAY['authenticated']::name[],'is_verified_platform_admin(auth.uid())',NULL::text),
        ('public','stores','Stores service role policy','SERVICE_ROLE','PERMISSIVE','ALL',ARRAY['service_role']::name[],'true','true'),
        -- store_members
        ('public','store_members','Store members select policy','TENANT_AUTHENTICATED','PERMISSIVE','SELECT',ARRAY['authenticated']::name[],'(can_access_store(store_id) OR (user_id = auth.uid()) OR ((user_id IS NULL) AND (lower(email) = lower((SELECT profiles.email FROM profiles WHERE (profiles.id = auth.uid()))))))',NULL::text),
        ('public','store_members','Store members insert policy','TENANT_AUTHENTICATED','PERMISSIVE','INSERT',ARRAY['authenticated']::name[],NULL::text,'can_manage_store(store_id)'),
        ('public','store_members','Store members update policy','TENANT_AUTHENTICATED','PERMISSIVE','UPDATE',ARRAY['authenticated']::name[],'(can_manage_store(store_id) OR (user_id = auth.uid()) OR ((user_id IS NULL) AND (lower(email) = lower((SELECT profiles.email FROM profiles WHERE (profiles.id = auth.uid()))))))','(can_manage_store(store_id) OR (user_id = auth.uid()))'),
        ('public','store_members','Store members delete policy','TENANT_AUTHENTICATED','PERMISSIVE','DELETE',ARRAY['authenticated']::name[],'((EXISTS (SELECT 1 FROM stores s WHERE ((s.id = store_members.store_id) AND (s.owner_id = auth.uid())))) OR is_admin() OR (user_id = auth.uid()) OR (can_manage_store(store_id) AND (role = ''staff'')))',NULL::text),
        -- products
        ('public','products','Products select policy','TENANT_AUTHENTICATED','PERMISSIVE','SELECT',ARRAY['authenticated']::name[],'can_access_store(store_id)',NULL::text),
        ('public','products','Products insert policy','TENANT_AUTHENTICATED','PERMISSIVE','INSERT',ARRAY['authenticated']::name[],NULL::text,'can_manage_store(store_id)'),
        ('public','products','Products update policy','TENANT_AUTHENTICATED','PERMISSIVE','UPDATE',ARRAY['authenticated']::name[],'can_manage_store(store_id)','can_manage_store(store_id)'),
        ('public','products','Products delete policy','TENANT_AUTHENTICATED','PERMISSIVE','DELETE',ARRAY['authenticated']::name[],'can_manage_store(store_id)',NULL::text),
        ('public','products','Products service role policy','SERVICE_ROLE','PERMISSIVE','ALL',ARRAY['service_role']::name[],'true','true'),
        -- orders
        ('public','orders','Orders select policy','TENANT_AUTHENTICATED','PERMISSIVE','SELECT',ARRAY['authenticated']::name[],'can_access_store(store_id)',NULL::text),
        ('public','orders','Orders insert policy','TENANT_AUTHENTICATED','PERMISSIVE','INSERT',ARRAY['authenticated']::name[],NULL::text,'can_access_store(store_id)'),
        ('public','orders','Orders update policy','TENANT_AUTHENTICATED','PERMISSIVE','UPDATE',ARRAY['authenticated']::name[],'can_manage_store(store_id)','can_manage_store(store_id)'),
        ('public','orders','Orders delete policy','TENANT_AUTHENTICATED','PERMISSIVE','DELETE',ARRAY['authenticated']::name[],'can_manage_store(store_id)',NULL::text),
        -- customers
        ('public','customers','Customers select policy','TENANT_AUTHENTICATED','PERMISSIVE','SELECT',ARRAY['authenticated']::name[],'can_access_store(store_id)',NULL::text),
        ('public','customers','Customers insert policy','TENANT_AUTHENTICATED','PERMISSIVE','INSERT',ARRAY['authenticated']::name[],NULL::text,'can_manage_store(store_id)'),
        ('public','customers','Customers update policy','TENANT_AUTHENTICATED','PERMISSIVE','UPDATE',ARRAY['authenticated']::name[],'can_manage_store(store_id)','can_manage_store(store_id)'),
        ('public','customers','Customers delete policy','TENANT_AUTHENTICATED','PERMISSIVE','DELETE',ARRAY['authenticated']::name[],'can_manage_store(store_id)',NULL::text),
        -- inventory_movements
        ('public','inventory_movements','Inventory movements select policy','TENANT_AUTHENTICATED','PERMISSIVE','SELECT',ARRAY['authenticated']::name[],'can_access_store(store_id)',NULL::text),
        ('public','inventory_movements','Inventory movements insert policy','TENANT_AUTHENTICATED','PERMISSIVE','INSERT',ARRAY['authenticated']::name[],NULL::text,'can_manage_store(store_id)'),
        ('public','inventory_movements','Inventory movements update policy','TENANT_AUTHENTICATED','PERMISSIVE','UPDATE',ARRAY['authenticated']::name[],'can_manage_store(store_id)','can_manage_store(store_id)'),
        ('public','inventory_movements','Inventory movements delete policy','TENANT_AUTHENTICATED','PERMISSIVE','DELETE',ARRAY['authenticated']::name[],'(is_admin() OR (EXISTS (SELECT 1 FROM stores s WHERE ((s.id = inventory_movements.store_id) AND (s.owner_id = auth.uid())))))',NULL::text),
        -- support_tickets
        ('public','support_tickets','Support tickets select policy','TENANT_AUTHENTICATED','PERMISSIVE','SELECT',ARRAY['authenticated']::name[],'((auth.uid() = user_id) OR is_admin())',NULL::text),
        ('public','support_tickets','Support tickets insert policy','TENANT_AUTHENTICATED','PERMISSIVE','INSERT',ARRAY['authenticated']::name[],NULL::text,'(auth.uid() = user_id)'),
        ('public','support_tickets','Support tickets update policy','TENANT_AUTHENTICATED','PERMISSIVE','UPDATE',ARRAY['authenticated']::name[],'((auth.uid() = user_id) OR is_admin())','((auth.uid() = user_id) OR is_admin())'),
        ('public','support_tickets','Support tickets delete policy','TENANT_AUTHENTICATED','PERMISSIVE','DELETE',ARRAY['authenticated']::name[],'is_admin()',NULL::text),
        -- subscribed_websites
        ('public','subscribed_websites','Subscribed websites select policy','TENANT_AUTHENTICATED','PERMISSIVE','SELECT',ARRAY['authenticated']::name[],'((auth.uid() = user_id) OR is_admin() OR ((store_id IS NOT NULL) AND can_access_store(store_id)))',NULL::text),
        ('public','subscribed_websites','Subscribed websites insert policy','TENANT_AUTHENTICATED','PERMISSIVE','INSERT',ARRAY['authenticated']::name[],NULL::text,'(((auth.uid() = user_id) AND ((store_id IS NULL) OR can_manage_store(store_id)) AND (COALESCE(payment_status, ''pending'') = ANY (ARRAY[''pending'', ''pending_review''])) AND (COALESCE(deployment_status, ''deploying'') = ANY (ARRAY[''deploying'', ''ready'', ''provisioning'', ''draft'', ''failed'']))) OR is_admin())'),
        ('public','subscribed_websites','Subscribed websites update policy','TENANT_AUTHENTICATED','PERMISSIVE','UPDATE',ARRAY['authenticated']::name[],'((auth.uid() = user_id) OR is_admin() OR ((store_id IS NOT NULL) AND can_manage_store(store_id)))','((auth.uid() = user_id) OR is_admin() OR ((store_id IS NOT NULL) AND can_manage_store(store_id)))'),
        ('public','subscribed_websites','Subscribed websites delete policy','TENANT_AUTHENTICATED','PERMISSIVE','DELETE',ARRAY['authenticated']::name[],'is_admin()',NULL::text),
        ('public','subscribed_websites','Subscribed websites service role policy','SERVICE_ROLE','PERMISSIVE','ALL',ARRAY['service_role']::name[],'true','true'),
        -- payment_requests
        ('public','payment_requests','Payment requests select policy','TENANT_AUTHENTICATED','PERMISSIVE','SELECT',ARRAY['authenticated']::name[],'((auth.uid() = user_id) OR is_verified_platform_admin(auth.uid()))',NULL::text),
        ('public','payment_requests','Payment requests insert policy','TENANT_AUTHENTICATED','PERMISSIVE','INSERT',ARRAY['authenticated']::name[],NULL::text,'((auth.uid() = user_id) AND (status = ''pending'') AND (reviewed_by IS NULL) AND (reviewed_at IS NULL) AND (admin_notes IS NULL) AND can_submit_payment_request(user_id, store_id, service_type, service_id, status))'),
        ('public','payment_requests','Payment requests service role policy','SERVICE_ROLE','PERMISSIVE','ALL',ARRAY['service_role']::name[],'true','true'),
        -- payment_gateway_configs & service_pricing_catalog & website_lifecycle_audit_logs & service_trials
        ('public','payment_gateway_configs','Payment gateway configs select policy','AUTHENTICATED_CONFIG_READ','PERMISSIVE','SELECT',ARRAY['authenticated']::name[],'true',NULL::text),
        ('public','payment_gateway_configs','Payment gateway configs service role policy','SERVICE_ROLE','PERMISSIVE','ALL',ARRAY['service_role']::name[],'true','true'),
        ('public','service_pricing_catalog','Service pricing catalog select policy','AUTHENTICATED_CONFIG_READ','PERMISSIVE','SELECT',ARRAY['authenticated']::name[],'((is_active = true) OR is_verified_platform_admin(auth.uid()))',NULL::text),
        ('public','service_pricing_catalog','Service pricing catalog service role policy','SERVICE_ROLE','PERMISSIVE','ALL',ARRAY['service_role']::name[],'true','true'),
        ('public','website_lifecycle_audit_logs','Website lifecycle audit logs admin select policy','ADMIN_ONLY','PERMISSIVE','SELECT',ARRAY['authenticated']::name[],'is_verified_platform_admin(auth.uid())',NULL::text),
        ('public','website_lifecycle_audit_logs','Website lifecycle audit logs service role policy','SERVICE_ROLE','PERMISSIVE','ALL',ARRAY['service_role']::name[],'true','true'),
        ('public','service_trials','Service trials select policy','TENANT_AUTHENTICATED','PERMISSIVE','SELECT',ARRAY['authenticated']::name[],'((auth.uid() = user_id) OR is_admin())',NULL::text),
        ('public','service_trials','Service trials insert policy','TENANT_AUTHENTICATED','PERMISSIVE','INSERT',ARRAY['authenticated']::name[],NULL::text,'((auth.uid() = user_id) AND (service_category = ANY (ARRAY[''dashboard'', ''ai_automation'', ''landing_pages''])) AND ((store_id IS NULL) OR can_access_store(store_id)) AND (expires_at <= (now() + ''7 days 00:05:00''::interval)))'),
        ('public','service_trials','Service trials update policy','TENANT_AUTHENTICATED','PERMISSIVE','UPDATE',ARRAY['authenticated']::name[],'((auth.uid() = user_id) OR is_admin())','((auth.uid() = user_id) OR is_admin())'),
        ('public','service_trials','Service trials delete policy','TENANT_AUTHENTICATED','PERMISSIVE','DELETE',ARRAY['authenticated']::name[],'is_admin()',NULL::text),
        ('public','service_trials','Service trials service role policy','SERVICE_ROLE','PERMISSIVE','ALL',ARRAY['service_role']::name[],'true','true'),
        -- storage.objects
        ('storage','objects','Website assets public read','LEGITIMATE_PUBLIC_READ','PERMISSIVE','SELECT',ARRAY['public']::name[],'(bucket_id = ''website-assets'')',NULL::text),
        ('storage','objects','Website assets owner insert','STORAGE_OWNER_WRITE','PERMISSIVE','INSERT',ARRAY['authenticated']::name[],NULL::text,'((bucket_id = ''website-assets'') AND (auth.uid() IS NOT NULL) AND (COALESCE(name, '''') <> '''') AND ("left"(name, 1) <> ''/'') AND (POSITION((''..'') IN (name)) = 0) AND (POSITION((''\'') IN (name)) = 0) AND (split_part(name, ''/'', 1) = (auth.uid())) AND (NULLIF(btrim(split_part(name, ''/'', 2)), '''') IS NOT NULL))'),
        ('storage','objects','Website assets owner update','STORAGE_OWNER_WRITE','PERMISSIVE','UPDATE',ARRAY['authenticated']::name[],'((bucket_id = ''website-assets'') AND (auth.uid() IS NOT NULL) AND (split_part(ltrim(COALESCE(name, ''''), ''/''), ''/'', 1) = (auth.uid())))','((bucket_id = ''website-assets'') AND (auth.uid() IS NOT NULL) AND (COALESCE(name, '''') <> '''') AND ("left"(name, 1) <> ''/'') AND (POSITION((''..'') IN (name)) = 0) AND (POSITION((''\'') IN (name)) = 0) AND (split_part(name, ''/'', 1) = (auth.uid())) AND (NULLIF(btrim(split_part(name, ''/'', 2)), '''') IS NOT NULL))'),
        ('storage','objects','Website assets owner delete','STORAGE_OWNER_WRITE','PERMISSIVE','DELETE',ARRAY['authenticated']::name[],'((bucket_id = ''website-assets'') AND (auth.uid() IS NOT NULL) AND ((split_part(ltrim(COALESCE(name, ''''), ''/''), ''/'', 1) = (auth.uid())) OR is_verified_platform_admin(auth.uid())))',NULL::text),
        -- Optional tables when present
        ('public','business_module_records','Merchants view own business records','TENANT_AUTHENTICATED','PERMISSIVE','SELECT',ARRAY['authenticated']::name[],'(EXISTS (SELECT 1 FROM subscribed_websites sw WHERE ((sw.id = business_module_records.website_id) AND (sw.store_id = business_module_records.store_id) AND ((sw.user_id = auth.uid()) OR can_access_store(business_module_records.store_id)))))',NULL::text),
        ('public','business_module_records','Merchants insert own business records','TENANT_AUTHENTICATED','PERMISSIVE','INSERT',ARRAY['authenticated']::name[],NULL::text,'(EXISTS (SELECT 1 FROM subscribed_websites sw WHERE ((sw.id = business_module_records.website_id) AND (sw.store_id = business_module_records.store_id) AND ((sw.user_id = auth.uid()) OR can_manage_store(business_module_records.store_id)))))'),
        ('public','business_module_records','Merchants update own business records','TENANT_AUTHENTICATED','PERMISSIVE','UPDATE',ARRAY['authenticated']::name[],'(EXISTS (SELECT 1 FROM subscribed_websites sw WHERE ((sw.id = business_module_records.website_id) AND (sw.store_id = business_module_records.store_id) AND ((sw.user_id = auth.uid()) OR can_manage_store(business_module_records.store_id)))))','(EXISTS (SELECT 1 FROM subscribed_websites sw WHERE ((sw.id = business_module_records.website_id) AND (sw.store_id = business_module_records.store_id) AND ((sw.user_id = auth.uid()) OR can_manage_store(business_module_records.store_id)))))'),
        ('public','business_module_records','Merchants delete own business records','TENANT_AUTHENTICATED','PERMISSIVE','DELETE',ARRAY['authenticated']::name[],'(EXISTS (SELECT 1 FROM subscribed_websites sw WHERE ((sw.id = business_module_records.website_id) AND (sw.store_id = business_module_records.store_id) AND ((sw.user_id = auth.uid()) OR can_manage_store(business_module_records.store_id)))))',NULL::text),
        ('public','merchant_checkout_settings','Merchant checkout settings owner select','TENANT_AUTHENTICATED','PERMISSIVE','SELECT',ARRAY['authenticated']::name[],'can_author_website_blog(website_id)',NULL::text),
        ('public','merchant_checkout_settings','Merchant checkout settings owner insert','TENANT_AUTHENTICATED','PERMISSIVE','INSERT',ARRAY['authenticated']::name[],NULL::text,'can_author_website_blog(website_id)'),
        ('public','merchant_checkout_settings','Merchant checkout settings owner update','TENANT_AUTHENTICATED','PERMISSIVE','UPDATE',ARRAY['authenticated']::name[],'can_author_website_blog(website_id)','can_author_website_blog(website_id)'),
        ('public','merchant_checkout_settings','Merchant checkout settings owner delete','TENANT_AUTHENTICATED','PERMISSIVE','DELETE',ARRAY['authenticated']::name[],'can_author_website_blog(website_id)',NULL::text),
        ('public','website_deletion_storage_cleanups','Website deletion storage cleanups admin select','ADMIN_ONLY','PERMISSIVE','SELECT',ARRAY['authenticated']::name[],'is_verified_platform_admin(auth.uid())',NULL::text),
        ('public','website_deletion_storage_cleanups','Website deletion storage cleanups service role policy','SERVICE_ROLE','PERMISSIVE','ALL',ARRAY['service_role']::name[],'true','true'),
        ('public','storage_deletion_reservations','Storage deletion reservations service role policy','SERVICE_ROLE','PERMISSIVE','ALL',ARRAY['service_role']::name[],'true','true')
),
baselined_tables(schema_name, table_name) AS (
    SELECT DISTINCT schema_name, table_name FROM expected_policy_specs
    UNION
    VALUES ('public','merchant_payment_gateway_secrets'), ('amaas_internal','payment_review_authorizations')
),
actual_policies AS (
    SELECT
        p.schemaname AS schema_name,
        p.tablename AS table_name,
        p.policyname::text AS policyname,
        p.permissive,
        p.cmd,
        p.roles,
        p.qual,
        p.with_check,
        NULLIF(pg_catalog.btrim(pg_catalog.replace(pg_catalog.replace(pg_catalog.regexp_replace(pg_catalog.regexp_replace(pg_catalog.regexp_replace(pg_catalog.replace(COALESCE(p.qual, ''), E'\r', ''), '\s+', ' ', 'g'), '\mpublic\.', '', 'g'), '::text\M', '', 'g'), '( ', '('), ' )', ')')), '') AS norm_qual,
        NULLIF(pg_catalog.btrim(pg_catalog.replace(pg_catalog.replace(pg_catalog.regexp_replace(pg_catalog.regexp_replace(pg_catalog.regexp_replace(pg_catalog.replace(COALESCE(p.with_check, ''), E'\r', ''), '\s+', ' ', 'g'), '\mpublic\.', '', 'g'), '::text\M', '', 'g'), '( ', '('), ' )', ')')), '') AS norm_with_check,
        ('public'::name = ANY(p.roles)) AS assigns_public_role,
        ('anon'::name = ANY(p.roles)) AS assigns_anon_role,
        ('authenticated'::name = ANY(p.roles)) AS assigns_authenticated_role,
        ('service_role'::name = ANY(p.roles)) AS assigns_service_role,
        pg_catalog.count(*) OVER (PARTITION BY p.schemaname, p.tablename, p.policyname) AS name_occurrences
    FROM pg_catalog.pg_policies p
    WHERE p.schemaname IN ('public', 'storage', 'amaas_internal')
),
joined AS (
    SELECT
        ap.*,
        eps.policy_class,
        eps.expected_permissive,
        eps.expected_cmd,
        eps.expected_roles,
        eps.expected_qual,
        eps.expected_with_check,
        (bt.table_name IS NOT NULL) AS is_baselined_table,
        (
            eps.policyname IS NOT NULL
            AND ap.name_occurrences = 1
            AND ap.permissive = eps.expected_permissive
            AND ap.cmd IS NOT DISTINCT FROM eps.expected_cmd
            AND ap.roles IS NOT DISTINCT FROM eps.expected_roles
            AND ap.norm_qual IS NOT DISTINCT FROM eps.expected_qual
            AND ap.norm_with_check IS NOT DISTINCT FROM eps.expected_with_check
        ) AS exact_spec_match
    FROM actual_policies ap
    LEFT JOIN expected_policy_specs eps
      ON eps.schema_name = ap.schema_name
     AND eps.table_name = ap.table_name
     AND eps.policyname = ap.policyname
    LEFT JOIN baselined_tables bt
      ON bt.schema_name = ap.schema_name
     AND bt.table_name = ap.table_name
)
SELECT
    schema_name,
    table_name,
    policyname,
    COALESCE(policy_class, CASE WHEN is_baselined_table THEN 'UNEXPECTED_ON_BASELINED_TABLE' ELSE 'UNCLASSIFIED_UNBASELINED' END) AS policy_classification,
    permissive,
    cmd,
    roles,
    norm_qual,
    norm_with_check,
    CASE
        -- 1. Hard failures: client exposure on server-only/internal secrets tables
        WHEN (schema_name = 'amaas_internal' OR (schema_name = 'public' AND table_name = 'merchant_payment_gateway_secrets'))
             AND (assigns_public_role OR assigns_anon_role OR assigns_authenticated_role)
            THEN 'FAIL'
        -- 2. Hard failures: PUBLIC role outside exact Website assets public read
        WHEN assigns_public_role
             AND NOT (schema_name = 'storage' AND table_name = 'objects' AND policyname = 'Website assets public read' AND exact_spec_match)
            THEN 'FAIL'
        -- 3. Hard failures: anon writes anywhere
        WHEN assigns_anon_role AND cmd IN ('INSERT', 'UPDATE', 'DELETE', 'ALL')
            THEN 'FAIL'
        -- 4. Hard failures: anon SELECT outside exact legitimate public Blog read specs
        WHEN assigns_anon_role AND cmd = 'SELECT'
             AND NOT (
                 schema_name = 'public'
                 AND table_name = 'website_blog_posts'
                 AND policy_class IN ('LEGITIMATE_PUBLIC_READ', 'BLOG_BASELINE_PUBLIC')
                 AND exact_spec_match
             )
            THEN 'FAIL'
        -- 5. Hard failures: unconditional true on non-service_role policies outside exact payment_gateway_configs SELECT
        WHEN (assigns_public_role OR assigns_anon_role OR assigns_authenticated_role)
             AND (norm_qual = 'true' OR norm_with_check = 'true')
             AND NOT (schema_name = 'public' AND table_name = 'payment_gateway_configs' AND policyname = 'Payment gateway configs select policy' AND exact_spec_match)
            THEN 'FAIL'
        -- 6. Hard failures: unexpected, duplicate, or drifted policy on any baselined table
        WHEN is_baselined_table AND eps_missing_or_mismatch THEN 'FAIL'
        -- 7. Blog pre-hardening baseline policies matching exact spec
        WHEN policy_class IN ('BLOG_BASELINE', 'BLOG_BASELINE_PUBLIC') AND exact_spec_match
            THEN 'INCOMPLETE'
        -- 8. Exact hardened/canonical match
        WHEN exact_spec_match
            THEN 'PASS'
        -- 9. Uncertain/unclassified policy on an unbaselined table -> never PASS silently
        ELSE 'INCOMPLETE'
    END AS audit_status,
    CASE
        WHEN (schema_name = 'amaas_internal' OR (schema_name = 'public' AND table_name = 'merchant_payment_gateway_secrets'))
             AND (assigns_public_role OR assigns_anon_role OR assigns_authenticated_role)
            THEN 'FAIL: Sensitive secrets/internal table exposes RLS policy to non-service_role.'
        WHEN assigns_public_role
             AND NOT (schema_name = 'storage' AND table_name = 'objects' AND policyname = 'Website assets public read' AND exact_spec_match)
            THEN 'FAIL: Policy assigns PUBLIC role outside verified storage website-assets read policy.'
        WHEN assigns_anon_role AND cmd IN ('INSERT', 'UPDATE', 'DELETE', 'ALL')
            THEN 'FAIL: Policy grants anon write capability (' || cmd || ').'
        WHEN assigns_anon_role AND cmd = 'SELECT'
             AND NOT (schema_name = 'public' AND table_name = 'website_blog_posts' AND policy_class IN ('LEGITIMATE_PUBLIC_READ', 'BLOG_BASELINE_PUBLIC') AND exact_spec_match)
            THEN 'FAIL: Policy grants anon SELECT without verified published-content / live-website baseline expression.'
        WHEN (assigns_public_role OR assigns_anon_role OR assigns_authenticated_role)
             AND (norm_qual = 'true' OR norm_with_check = 'true')
             AND NOT (schema_name = 'public' AND table_name = 'payment_gateway_configs' AND policyname = 'Payment gateway configs select policy' AND exact_spec_match)
            THEN 'FAIL: Unconditional (true) expression on client-facing policy.'
        WHEN is_baselined_table AND eps_missing_or_mismatch
            THEN 'FAIL: Policy name, mode, roles, or normalized USING/WITH CHECK expression does not match GoAMAAS baseline.'
        WHEN policy_class IN ('BLOG_BASELINE', 'BLOG_BASELINE_PUBLIC') AND exact_spec_match
            THEN 'INCOMPLETE: Matches exact pre-hardening Blog RLS baseline (apply 20261213 hardening).'
        WHEN policy_class = 'LEGITIMATE_PUBLIC_READ' AND exact_spec_match
            THEN 'PASS: Verified legitimate public read policy (strictly scoped to published/live assets).'
        WHEN exact_spec_match
            THEN 'PASS: Policy attributes, role scope, and normalized expressions match GoAMAAS baseline.'
        ELSE 'INCOMPLETE: Policy exists on unbaselined table; manual security review required.'
    END AS interpretation
FROM (
    SELECT
        j.*,
        (
            j.policy_class IS NULL
            OR j.name_occurrences > 1
            OR NOT j.exact_spec_match
        ) AS eps_missing_or_mismatch
    FROM joined j
) s
ORDER BY schema_name, table_name, cmd, policyname;


-- ----------------------------------------------------------------------------
-- QUERY 5: Policy Role Assignments Summary by Table, Role & Command
-- Flags PUBLIC, unexpected anon, or unclassified role assignments.
-- ----------------------------------------------------------------------------
WITH exploded_pol_roles AS (
    SELECT
        p.schemaname AS schema_name,
        p.tablename AS table_name,
        p.cmd,
        p.permissive,
        pg_catalog.unnest(p.roles)::text AS role_name,
        p.policyname::text AS policyname
    FROM pg_catalog.pg_policies p
    WHERE p.schemaname IN ('public', 'storage', 'amaas_internal')
),
baselined_tables(schema_name, table_name) AS (
    VALUES
        ('public','website_blog_posts'),('public','subscribed_websites'),('public','profiles'),
        ('public','stores'),('public','store_members'),('public','products'),('public','orders'),
        ('public','customers'),('public','inventory_movements'),('public','support_tickets'),
        ('public','service_trials'),('public','payment_requests'),('public','payment_gateway_configs'),
        ('public','service_pricing_catalog'),('public','website_lifecycle_audit_logs'),
        ('public','business_module_records'),('public','merchant_checkout_settings'),
        ('public','merchant_payment_gateway_secrets'),('public','website_deletion_storage_cleanups'),
        ('public','storage_deletion_reservations'),('storage','objects'),('amaas_internal','payment_review_authorizations')
)
SELECT
    e.schema_name,
    e.table_name,
    e.role_name,
    e.cmd,
    e.permissive,
    pg_catalog.count(*)::integer AS policy_count,
    pg_catalog.string_agg(e.policyname, ', ' ORDER BY e.policyname COLLATE "C") AS policies,
    CASE
        WHEN (e.schema_name = 'amaas_internal' OR (e.schema_name = 'public' AND e.table_name IN ('merchant_payment_gateway_secrets', 'storage_deletion_reservations')))
             AND e.role_name <> 'service_role' THEN 'FAIL'
        WHEN e.role_name = 'public' AND NOT (e.schema_name = 'storage' AND e.table_name = 'objects' AND e.cmd = 'SELECT') THEN 'FAIL'
        WHEN e.role_name = 'anon' AND e.cmd <> 'SELECT' THEN 'FAIL'
        WHEN e.role_name = 'anon' AND e.cmd = 'SELECT' AND NOT (e.schema_name = 'public' AND e.table_name = 'website_blog_posts') THEN 'FAIL'
        WHEN bt.table_name IS NULL THEN 'INCOMPLETE'
        ELSE 'PASS'
    END AS audit_status,
    CASE
        WHEN (e.schema_name = 'amaas_internal' OR (e.schema_name = 'public' AND e.table_name IN ('merchant_payment_gateway_secrets', 'storage_deletion_reservations')))
             AND e.role_name <> 'service_role'
            THEN 'FAIL: Internal/server-only table assigns policy to client role (' || e.role_name || ').'
        WHEN e.role_name = 'public' AND NOT (e.schema_name = 'storage' AND e.table_name = 'objects' AND e.cmd = 'SELECT')
            THEN 'FAIL: Policy targets PUBLIC instead of explicit anon/authenticated/service_role.'
        WHEN e.role_name = 'anon' AND e.cmd <> 'SELECT'
            THEN 'FAIL: Anonymous role granted mutating command (' || e.cmd || ').'
        WHEN e.role_name = 'anon' AND e.cmd = 'SELECT' AND NOT (e.schema_name = 'public' AND e.table_name = 'website_blog_posts')
            THEN 'FAIL: Anonymous SELECT policy assigned outside website_blog_posts.'
        WHEN bt.table_name IS NULL
            THEN 'INCOMPLETE: Policy role summary for unbaselined table; verify expression manually.'
        ELSE 'PASS: Policy role and command scope matches least-privilege table design.'
    END AS interpretation
FROM exploded_pol_roles e
LEFT JOIN baselined_tables bt
  ON bt.schema_name = e.schema_name
 AND bt.table_name = e.table_name
GROUP BY e.schema_name, e.table_name, e.role_name, e.cmd, e.permissive, bt.table_name
ORDER BY e.schema_name, e.table_name, e.role_name, e.cmd;


-- ----------------------------------------------------------------------------
-- QUERY 6: Combined Table-Level (relacl) & Column-Level (attacl) Privileges Audit
-- Expands NULL ACLs via acldefault(), checks PUBLIC, anon, WITH GRANT OPTION,
-- unexpected grantors, unexpected grantees, and verifies subscribed_websites
-- column-restricted INSERT/UPDATE grants together with table relacl.
-- Never treats relacl IS NULL as unrestricted PASS.
-- ----------------------------------------------------------------------------
WITH table_policy_specs(
    schema_name, table_name, presence_tier, require_explicit_relacl,
    expected_anon_privs, expected_auth_table_privs, require_col_grants, allowed_extra_roles
) AS (
    VALUES
        ('public','website_blog_posts',               'REQUIRED',             true,  ARRAY['SELECT']::text[],                  ARRAY['DELETE','INSERT','SELECT','UPDATE']::text[], false, ARRAY[]::text[]),
        ('public','subscribed_websites',              'REQUIRED',             true,  ARRAY[]::text[],                          ARRAY['SELECT']::text[],                            true,  ARRAY[]::text[]),
        ('public','profiles',                         'REQUIRED',             true,  ARRAY[]::text[],                          ARRAY['DELETE','INSERT','SELECT','UPDATE']::text[], false, ARRAY[]::text[]),
        ('public','stores',                           'REQUIRED',             true,  ARRAY[]::text[],                          ARRAY['INSERT','SELECT','UPDATE']::text[],          false, ARRAY[]::text[]),
        ('public','store_members',                    'REQUIRED',             true,  ARRAY[]::text[],                          ARRAY['DELETE','INSERT','SELECT','UPDATE']::text[], false, ARRAY[]::text[]),
        ('public','products',                         'REQUIRED',             true,  ARRAY[]::text[],                          ARRAY['DELETE','INSERT','SELECT','UPDATE']::text[], false, ARRAY[]::text[]),
        ('public','orders',                           'REQUIRED',             true,  ARRAY[]::text[],                          ARRAY['DELETE','INSERT','SELECT','UPDATE']::text[], false, ARRAY[]::text[]),
        ('public','customers',                        'REQUIRED',             true,  ARRAY[]::text[],                          ARRAY['DELETE','INSERT','SELECT','UPDATE']::text[], false, ARRAY[]::text[]),
        ('public','inventory_movements',              'REQUIRED',             true,  ARRAY[]::text[],                          ARRAY['DELETE','INSERT','SELECT','UPDATE']::text[], false, ARRAY[]::text[]),
        ('public','support_tickets',                  'REQUIRED',             true,  ARRAY[]::text[],                          ARRAY['INSERT','SELECT','UPDATE']::text[],          false, ARRAY[]::text[]),
        ('public','service_trials',                   'REQUIRED',             true,  ARRAY[]::text[],                          ARRAY['INSERT','SELECT','UPDATE']::text[],          false, ARRAY[]::text[]),
        ('public','payment_requests',                 'REQUIRED',             true,  ARRAY[]::text[],                          ARRAY['INSERT','SELECT']::text[],                   false, ARRAY[]::text[]),
        ('public','payment_gateway_configs',          'REQUIRED',             true,  ARRAY[]::text[],                          ARRAY['SELECT']::text[],                            false, ARRAY[]::text[]),
        ('public','service_pricing_catalog',          'REQUIRED',             true,  ARRAY[]::text[],                          ARRAY['SELECT']::text[],                            false, ARRAY[]::text[]),
        ('public','website_lifecycle_audit_logs',     'REQUIRED',             true,  ARRAY[]::text[],                          ARRAY['SELECT']::text[],                            false, ARRAY[]::text[]),
        ('amaas_internal','payment_review_authorizations','REQUIRED',         false, ARRAY[]::text[],                          ARRAY[]::text[],                                    false, ARRAY[]::text[]),
        ('storage','objects',                         'REQUIRED',             false, NULL::text[],                             NULL::text[],                                       false, ARRAY['supabase_storage_admin','supabase_admin']::text[]),
        ('storage','buckets',                         'REQUIRED',             false, NULL::text[],                             NULL::text[],                                       false, ARRAY['supabase_storage_admin','supabase_admin']::text[]),
        ('public','business_module_records',          'OPTIONAL_IF_DEPLOYED', true,  ARRAY[]::text[],                          ARRAY['DELETE','INSERT','SELECT','UPDATE']::text[], false, ARRAY[]::text[]),
        ('public','merchant_checkout_settings',       'OPTIONAL_IF_DEPLOYED', true,  ARRAY[]::text[],                          ARRAY['DELETE','INSERT','SELECT','UPDATE']::text[], false, ARRAY[]::text[]),
        ('public','merchant_payment_gateway_secrets', 'OPTIONAL_IF_DEPLOYED', false, ARRAY[]::text[],                          ARRAY[]::text[],                                    false, ARRAY[]::text[]),
        ('public','website_deletion_storage_cleanups','OPTIONAL_IF_DEPLOYED', true,  ARRAY[]::text[],                          ARRAY['SELECT']::text[],                            false, ARRAY[]::text[]),
        ('public','storage_deletion_reservations',    'OPTIONAL_IF_DEPLOYED', false, ARRAY[]::text[],                          ARRAY[]::text[],                                    false, ARRAY[]::text[])
),
catalog_rels AS (
    SELECT
        n.nspname AS schema_name,
        c.relname AS table_name,
        c.oid AS rel_oid,
        c.relowner,
        pg_catalog.pg_get_userbyid(c.relowner) AS owner_name,
        c.relacl
    FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE c.relkind IN ('r', 'p')
      AND n.nspname IN ('public', 'storage', 'amaas_internal')
),
rel_acl_eval AS (
    SELECT
        cr.schema_name,
        cr.table_name,
        cr.rel_oid,
        cr.owner_name,
        (cr.relacl IS NULL) AS relacl_is_null,
        COALESCE(
            pg_catalog.array_agg(
                pg_catalog.format(
                    '%s:%s:%s%s',
                    CASE WHEN x.grantee = 0 THEN 'PUBLIC' ELSE COALESCE(r.rolname, x.grantee::text) END,
                    x.privilege_type,
                    pg_catalog.pg_get_userbyid(x.grantor),
                    CASE WHEN x.is_grantable THEN ' [GRANTABLE]' ELSE '' END
                )
                ORDER BY
                    CASE WHEN x.grantee = 0 THEN 'PUBLIC' ELSE COALESCE(r.rolname, x.grantee::text) END COLLATE "C",
                    x.privilege_type COLLATE "C"
            ),
            ARRAY[]::text[]
        ) AS table_acl_entries,
        COALESCE(pg_catalog.bool_or(x.grantee = 0), false) AS tbl_has_public,
        COALESCE(pg_catalog.bool_or(x.is_grantable AND x.grantee <> cr.relowner), false) AS tbl_has_grant_option,
        COALESCE(
            pg_catalog.bool_or(
                x.grantor <> cr.relowner
                AND NOT COALESCE((SELECT rolsuper FROM pg_catalog.pg_roles gr WHERE gr.oid = x.grantor), false)
                AND COALESCE(pg_catalog.pg_get_userbyid(x.grantor), '') NOT IN ('postgres', 'supabase_admin', 'supabase_storage_admin')
            ),
            false
        ) AS tbl_unexpected_grantor,
        COALESCE(
            pg_catalog.array_agg(DISTINCT x.privilege_type ORDER BY x.privilege_type)
            FILTER (WHERE r.rolname = 'anon'),
            ARRAY[]::text[]
        ) AS anon_privs,
        COALESCE(
            pg_catalog.array_agg(DISTINCT x.privilege_type ORDER BY x.privilege_type)
            FILTER (WHERE r.rolname = 'authenticated'),
            ARRAY[]::text[]
        ) AS auth_table_privs,
        COALESCE(
            pg_catalog.array_agg(DISTINCT x.privilege_type ORDER BY x.privilege_type)
            FILTER (WHERE r.rolname = 'service_role'),
            ARRAY[]::text[]
        ) AS service_role_privs,
        COALESCE(
            pg_catalog.array_agg(DISTINCT COALESCE(r.rolname, x.grantee::text) ORDER BY COALESCE(r.rolname, x.grantee::text))
            FILTER (
                WHERE x.grantee <> 0
                  AND x.grantee <> cr.relowner
                  AND COALESCE(r.rolname, '') NOT IN ('postgres','supabase_admin','supabase_storage_admin','anon','authenticated','service_role')
            ),
            ARRAY[]::text[]
        ) AS tbl_unexpected_grantees
    FROM catalog_rels cr
    LEFT JOIN LATERAL pg_catalog.aclexplode(
        COALESCE(cr.relacl, pg_catalog.acldefault('r', cr.relowner))
    ) x ON true
    LEFT JOIN pg_catalog.pg_roles r ON r.oid = x.grantee
    GROUP BY cr.schema_name, cr.table_name, cr.rel_oid, cr.relowner, cr.owner_name, (cr.relacl IS NULL)
),
col_acl_eval AS (
    SELECT
        a.attrelid AS rel_oid,
        pg_catalog.count(DISTINCT a.attname) FILTER (WHERE a.attacl IS NOT NULL)::integer AS cols_with_acl_count,
        COALESCE(pg_catalog.bool_or(x.grantee = 0), false) AS col_has_public,
        COALESCE(pg_catalog.bool_or(r.rolname = 'anon'), false) AS col_has_anon,
        COALESCE(pg_catalog.bool_or(x.is_grantable AND x.grantee <> c.relowner), false) AS col_has_grant_option,
        COALESCE(
            pg_catalog.bool_or(
                x.grantor <> c.relowner
                AND NOT COALESCE((SELECT rolsuper FROM pg_catalog.pg_roles gr WHERE gr.oid = x.grantor), false)
                AND COALESCE(pg_catalog.pg_get_userbyid(x.grantor), '') NOT IN ('postgres', 'supabase_admin', 'supabase_storage_admin')
            ),
            false
        ) AS col_unexpected_grantor,
        COALESCE(
            pg_catalog.array_agg(DISTINCT COALESCE(r.rolname, x.grantee::text) ORDER BY COALESCE(r.rolname, x.grantee::text))
            FILTER (
                WHERE x.grantee <> 0
                  AND x.grantee <> c.relowner
                  AND COALESCE(r.rolname, '') NOT IN ('postgres','supabase_admin','supabase_storage_admin','authenticated','service_role')
            ),
            ARRAY[]::text[]
        ) AS col_unexpected_grantees,
        COALESCE(
            pg_catalog.array_agg(DISTINCT (a.attname::text COLLATE "C") ORDER BY (a.attname::text COLLATE "C"))
            FILTER (WHERE r.rolname = 'authenticated' AND x.privilege_type = 'INSERT'),
            ARRAY[]::text[]
        ) AS col_auth_insert_cols,
        COALESCE(
            pg_catalog.array_agg(DISTINCT (a.attname::text COLLATE "C") ORDER BY (a.attname::text COLLATE "C"))
            FILTER (WHERE r.rolname = 'authenticated' AND x.privilege_type = 'UPDATE'),
            ARRAY[]::text[]
        ) AS col_auth_update_cols
    FROM pg_catalog.pg_attribute a
    JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    CROSS JOIN LATERAL pg_catalog.aclexplode(a.attacl) x
    LEFT JOIN pg_catalog.pg_roles r ON r.oid = x.grantee
    WHERE n.nspname IN ('public', 'storage', 'amaas_internal')
      AND c.relkind IN ('r', 'p')
      AND a.attnum > 0
      AND NOT a.attisdropped
      AND a.attacl IS NOT NULL
    GROUP BY a.attrelid
)
SELECT
    COALESCE(tps.schema_name, ra.schema_name) AS schema_name,
    COALESCE(tps.table_name, ra.table_name) AS table_name,
    COALESCE(tps.presence_tier, 'ADDITIONAL_CATALOG_TABLE') AS presence_tier,
    (ra.rel_oid IS NOT NULL) AS table_exists,
    ra.relacl_is_null,
    ra.tbl_has_public,
    COALESCE(ca.col_has_public, false) AS col_has_public,
    (ra.tbl_has_grant_option OR COALESCE(ca.col_has_grant_option, false)) AS has_grant_option,
    (ra.tbl_unexpected_grantor OR COALESCE(ca.col_unexpected_grantor, false)) AS has_unexpected_grantor,
    ra.anon_privs,
    ra.auth_table_privs,
    COALESCE(ca.col_auth_insert_cols, ARRAY[]::text[]) AS col_auth_insert_cols,
    COALESCE(ca.col_auth_update_cols, ARRAY[]::text[]) AS col_auth_update_cols,
    ra.tbl_unexpected_grantees,
    COALESCE(ca.col_unexpected_grantees, ARRAY[]::text[]) AS col_unexpected_grantees,
    ra.table_acl_entries,
    CASE
        WHEN ra.rel_oid IS NULL AND tps.presence_tier = 'REQUIRED' THEN 'FAIL'
        WHEN ra.rel_oid IS NULL AND tps.presence_tier = 'OPTIONAL_IF_DEPLOYED' THEN 'INCOMPLETE'
        WHEN ra.tbl_has_public OR COALESCE(ca.col_has_public, false) OR COALESCE(ca.col_has_anon, false) THEN 'FAIL'
        WHEN ra.tbl_has_grant_option OR COALESCE(ca.col_has_grant_option, false) THEN 'FAIL'
        WHEN ra.tbl_unexpected_grantor OR COALESCE(ca.col_unexpected_grantor, false) THEN 'FAIL'
        WHEN pg_catalog.cardinality(ra.tbl_unexpected_grantees) > 0 OR pg_catalog.cardinality(COALESCE(ca.col_unexpected_grantees, ARRAY[]::text[])) > 0 THEN 'FAIL'
        WHEN ra.schema_name = 'storage' AND ra.auth_table_privs && ARRAY['TRUNCATE','REFERENCES','TRIGGER']::text[] THEN 'FAIL'
        WHEN ra.schema_name = 'storage' AND ra.anon_privs && ARRAY['INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']::text[] THEN 'FAIL'
        WHEN tps.table_name IS NULL AND (pg_catalog.cardinality(ra.anon_privs) > 0 OR ra.relacl_is_null) THEN 'INCOMPLETE'
        WHEN tps.table_name IS NULL THEN 'INCOMPLETE'
        WHEN tps.require_explicit_relacl AND ra.relacl_is_null THEN 'FAIL'
        WHEN tps.expected_anon_privs IS NOT NULL AND ra.anon_privs IS DISTINCT FROM tps.expected_anon_privs THEN 'FAIL'
        WHEN tps.expected_auth_table_privs IS NOT NULL AND ra.auth_table_privs IS DISTINCT FROM tps.expected_auth_table_privs THEN 'FAIL'
        WHEN tps.schema_name = 'public' AND tps.table_name = 'subscribed_websites' AND (
            COALESCE(ca.cols_with_acl_count, 0) = 0
            OR NOT (COALESCE(ca.col_auth_insert_cols, ARRAY[]::text[]) @> ARRAY['id','user_id','subdomain','plan_tier','monthly_fee']::text[])
            OR COALESCE(ca.col_auth_insert_cols, ARRAY[]::text[]) && ARRAY['payment_status','deployment_status','current_period_end','grace_period_end','next_billing_date','custom_domain','activated_at','cancelled_at']::text[]
            OR COALESCE(ca.col_auth_update_cols, ARRAY[]::text[]) IS DISTINCT FROM ARRAY['business_name','config','niche','template_id','template_name']::text[]
        ) THEN 'FAIL'
        WHEN NOT tps.require_col_grants AND COALESCE(ca.cols_with_acl_count, 0) > 0 THEN 'INCOMPLETE'
        WHEN ra.schema_name = 'storage' THEN 'PASS'
        ELSE 'PASS'
    END AS audit_status,
    CASE
        WHEN ra.rel_oid IS NULL AND tps.presence_tier = 'REQUIRED'
            THEN 'FAIL: Required table missing from catalog.'
        WHEN ra.rel_oid IS NULL AND tps.presence_tier = 'OPTIONAL_IF_DEPLOYED'
            THEN 'INCOMPLETE: Optional table not deployed.'
        WHEN ra.tbl_has_public OR COALESCE(ca.col_has_public, false) OR COALESCE(ca.col_has_anon, false)
            THEN 'FAIL: Table or column privilege granted to PUBLIC or unexpected anon column access.'
        WHEN ra.tbl_has_grant_option OR COALESCE(ca.col_has_grant_option, false)
            THEN 'FAIL: Non-owner role holds WITH GRANT OPTION.'
        WHEN ra.tbl_unexpected_grantor OR COALESCE(ca.col_unexpected_grantor, false)
            THEN 'FAIL: Privilege granted by unexpected non-owner/non-superuser grantor.'
        WHEN pg_catalog.cardinality(ra.tbl_unexpected_grantees) > 0 OR pg_catalog.cardinality(COALESCE(ca.col_unexpected_grantees, ARRAY[]::text[])) > 0
            THEN 'FAIL: Unexpected grantee role(s) hold privileges.'
        WHEN ra.schema_name = 'storage' AND (ra.auth_table_privs && ARRAY['TRUNCATE','REFERENCES','TRIGGER']::text[] OR ra.anon_privs && ARRAY['INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']::text[])
            THEN 'FAIL: Storage table exposes unsafe DDL or anon write privileges.'
        WHEN tps.table_name IS NULL
            THEN 'INCOMPLETE: Unbaselined table ACL (' || CASE WHEN ra.relacl_is_null THEN 'default owner-only relacl=NULL' ELSE 'explicit relacl' END || '); manual review required.'
        WHEN tps.require_explicit_relacl AND ra.relacl_is_null
            THEN 'FAIL: relacl is NULL (default owner-only ACL instead of explicit least-privilege REVOKE/GRANT baseline).'
        WHEN tps.expected_anon_privs IS NOT NULL AND ra.anon_privs IS DISTINCT FROM tps.expected_anon_privs
            THEN 'FAIL: anon table privileges [' || pg_catalog.array_to_string(ra.anon_privs, ', ') || '] differ from expected [' || pg_catalog.array_to_string(tps.expected_anon_privs, ', ') || '].'
        WHEN tps.expected_auth_table_privs IS NOT NULL AND ra.auth_table_privs IS DISTINCT FROM tps.expected_auth_table_privs
            THEN 'FAIL: authenticated table privileges [' || pg_catalog.array_to_string(ra.auth_table_privs, ', ') || '] differ from expected [' || pg_catalog.array_to_string(tps.expected_auth_table_privs, ', ') || '].'
        WHEN tps.schema_name = 'public' AND tps.table_name = 'subscribed_websites' AND (
            COALESCE(ca.cols_with_acl_count, 0) = 0
            OR NOT (COALESCE(ca.col_auth_insert_cols, ARRAY[]::text[]) @> ARRAY['id','user_id','subdomain','plan_tier','monthly_fee']::text[])
            OR COALESCE(ca.col_auth_insert_cols, ARRAY[]::text[]) && ARRAY['payment_status','deployment_status','current_period_end','grace_period_end','next_billing_date','custom_domain','activated_at','cancelled_at']::text[]
            OR COALESCE(ca.col_auth_update_cols, ARRAY[]::text[]) IS DISTINCT FROM ARRAY['business_name','config','niche','template_id','template_name']::text[]
        )
            THEN 'FAIL: subscribed_websites column-level INSERT/UPDATE grants violate least-privilege whitelist.'
        WHEN NOT tps.require_col_grants AND COALESCE(ca.cols_with_acl_count, 0) > 0
            THEN 'INCOMPLETE: Unexpected column-level ACL detected on table without column-grant baseline; inspect Query 7.'
        ELSE 'PASS: Exact table-level and column-level ACLs verified.'
    END AS interpretation
FROM table_policy_specs tps
FULL OUTER JOIN rel_acl_eval ra
  ON ra.schema_name = tps.schema_name
 AND ra.table_name = tps.table_name
LEFT JOIN col_acl_eval ca
  ON ca.rel_oid = ra.rel_oid
ORDER BY 3, 1, 2;


-- ----------------------------------------------------------------------------
-- QUERY 7: Granular Column-Level Privileges Audit (attacl breakdown)
-- Displays every column with explicit attacl across public/storage/amaas_internal.
-- ----------------------------------------------------------------------------
WITH col_grants AS (
    SELECT
        n.nspname AS schema_name,
        c.relname AS table_name,
        a.attname::text AS column_name,
        pg_catalog.array_agg(
            pg_catalog.format(
                '%s:%s:%s%s',
                CASE WHEN x.grantee = 0 THEN 'PUBLIC' ELSE COALESCE(r.rolname, x.grantee::text) END,
                x.privilege_type,
                pg_catalog.pg_get_userbyid(x.grantor),
                CASE WHEN x.is_grantable THEN ' [GRANTABLE]' ELSE '' END
            )
            ORDER BY
                CASE WHEN x.grantee = 0 THEN 'PUBLIC' ELSE COALESCE(r.rolname, x.grantee::text) END COLLATE "C",
                x.privilege_type COLLATE "C"
        ) AS column_privileges,
        COALESCE(pg_catalog.bool_or(r.rolname = 'authenticated' AND x.privilege_type = 'INSERT'), false) AS auth_insert,
        COALESCE(pg_catalog.bool_or(r.rolname = 'authenticated' AND x.privilege_type = 'UPDATE'), false) AS auth_update,
        COALESCE(pg_catalog.bool_or(x.grantee = 0 OR r.rolname = 'anon'), false) AS anon_or_public_grant,
        COALESCE(pg_catalog.bool_or(x.is_grantable AND x.grantee <> c.relowner), false) AS has_grant_option,
        COALESCE(
            pg_catalog.bool_or(
                x.grantor <> c.relowner
                AND NOT COALESCE((SELECT rolsuper FROM pg_catalog.pg_roles gr WHERE gr.oid = x.grantor), false)
            ),
            false
        ) AS unexpected_grantor
    FROM pg_catalog.pg_attribute a
    JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    CROSS JOIN LATERAL pg_catalog.aclexplode(a.attacl) x
    LEFT JOIN pg_catalog.pg_roles r ON r.oid = x.grantee
    WHERE n.nspname IN ('public', 'storage', 'amaas_internal')
      AND c.relkind IN ('r', 'p')
      AND a.attnum > 0
      AND NOT a.attisdropped
      AND a.attacl IS NOT NULL
    GROUP BY n.nspname, c.relname, a.attname
)
SELECT
    schema_name,
    table_name,
    column_name,
    auth_insert,
    auth_update,
    column_privileges,
    CASE
        WHEN anon_or_public_grant OR has_grant_option OR unexpected_grantor THEN 'FAIL'
        WHEN schema_name = 'public' AND table_name = 'subscribed_websites'
             AND column_name NOT IN ('id','user_id','store_id','business_name','niche','subdomain','full_domain','template_id','template_name','status','plan_tier','monthly_fee','config')
             AND (auth_insert OR auth_update) THEN 'FAIL'
        WHEN schema_name = 'public' AND table_name = 'subscribed_websites'
             AND column_name NOT IN ('business_name','niche','template_id','template_name','config')
             AND auth_update THEN 'FAIL'
        ELSE 'PASS'
    END AS audit_status,
    CASE
        WHEN anon_or_public_grant THEN 'FAIL: Column privilege granted to PUBLIC or anon.'
        WHEN has_grant_option THEN 'FAIL: Column privilege granted WITH GRANT OPTION.'
        WHEN unexpected_grantor THEN 'FAIL: Column privilege granted by unexpected non-owner grantor.'
        WHEN schema_name = 'public' AND table_name = 'subscribed_websites'
             AND column_name NOT IN ('id','user_id','store_id','business_name','niche','subdomain','full_domain','template_id','template_name','status','plan_tier','monthly_fee','config')
             AND (auth_insert OR auth_update)
            THEN 'FAIL: Protected billing/deployment/lifecycle column writable by authenticated.'
        WHEN schema_name = 'public' AND table_name = 'subscribed_websites'
             AND column_name NOT IN ('business_name','niche','template_id','template_name','config')
             AND auth_update
            THEN 'FAIL: Non-editor column holds authenticated UPDATE grant.'
        ELSE 'PASS: Column-level grant matches least-privilege whitelist.'
    END AS interpretation
FROM col_grants
ORDER BY schema_name, table_name, column_name;


-- ----------------------------------------------------------------------------
-- QUERY 8: Security-Critical Functions Audit (Missing Functions, Metadata,
-- search_path, Ownership, Volatility, ACLs & Exact Helper Body Verification)
-- Uses LEFT JOIN from expected_functions so missing required functions FAIL.
-- Never accepts arbitrary search_path on hardened functions.
-- ----------------------------------------------------------------------------
WITH expected_functions(
    schema_name, fn_name, arg_types, presence_tier,
    expect_secdef, expected_vol, acl_tier, expected_note
) AS (
    VALUES
        ('public','is_admin',                                   '',                        'REQUIRED',             true,  'STABLE',   'AUTH_SERVICE',   'Admin check RPC/policy helper.'),
        ('public','is_verified_platform_admin',                 'uuid',                    'REQUIRED',             true,  'STABLE',   'AUTH_SERVICE',   'Strict DB-backed verified platform admin check.'),
        ('public','can_access_store',                           'uuid',                    'REQUIRED',             true,  'STABLE',   'AUTH_SERVICE',   'Store member/owner read helper.'),
        ('public','can_manage_store',                           'uuid',                    'REQUIRED',             true,  'STABLE',   'AUTH_SERVICE',   'Store owner/manager write helper.'),
        ('public','can_author_website_blog',                    'uuid',                    'REQUIRED',             true,  'STABLE',   'BLOG_HELPER_4',  'Immutable Production blog author helper.'),
        ('public','is_website_subscription_active',             'uuid',                    'REQUIRED',             true,  'STABLE',   'BLOG_HELPER_4',  'Subscription active check for blog writes.'),
        ('public','is_website_publicly_live',                   'uuid',                    'REQUIRED',             true,  'STABLE',   'BLOG_HELPER_4',  'Public live storefront/blog gate.'),
        ('public','handle_new_user',                            '',                        'REQUIRED',             true,  'VOLATILE', 'SERVICE_ONLY',   'Auth profile provisioning trigger.'),
        ('public','protect_profile_role',                       '',                        'REQUIRED',             true,  'VOLATILE', 'SERVICE_ONLY',   'Profile role update escalation guard.'),
        ('public','protect_profile_role_insert',                '',                        'REQUIRED',             true,  'VOLATILE', 'SERVICE_ONLY',   'Profile role insert spoofing guard.'),
        ('public','protect_store_membership',                   '',                        'REQUIRED',             true,  'VOLATILE', 'SERVICE_ONLY',   'Store member escalation & invite guard.'),
        ('public','protect_store_ownership',                    '',                        'REQUIRED',             true,  'VOLATILE', 'SERVICE_ONLY',   'Store owner_id transfer guard.'),
        ('public','protect_tenant_store_id',                    '',                        'REQUIRED',             true,  'VOLATILE', 'SERVICE_ONLY',   'Tenant store_id immutability guard.'),
        ('public','protect_user_ownership',                     '',                        'REQUIRED',             true,  'VOLATILE', 'SERVICE_ONLY',   'User ownership transfer guard.'),
        ('public','protect_subscribed_website_security',        '',                        'REQUIRED',             true,  'VOLATILE', 'SERVICE_ONLY',   'Website billing/deployment tamper guard.'),
        ('public','validate_product_website_scope',             '',                        'REQUIRED',             true,  'VOLATILE', 'SERVICE_ONLY',   'Product website scope & URI guard.'),
        ('public','protect_payment_request_integrity',          '',                        'REQUIRED',             false, 'VOLATILE', 'SERVICE_ONLY',   'Payment request immutability & capability guard.'),
        ('public','block_payment_requests_truncate',            '',                        'REQUIRED',             false, 'VOLATILE', 'SERVICE_ONLY',   'Blocks TRUNCATE on payment_requests.'),
        ('public','validate_payment_request_pricing_and_method','',                        'REQUIRED',             true,  'VOLATILE', 'SERVICE_ONLY',   'Server-side pricing & enabled gateway trigger.'),
        ('public','protect_service_trial_invariants',           '',                        'REQUIRED',             true,  'VOLATILE', 'SERVICE_ONLY',   'Trial abuse & extension guard.'),
        ('public','protect_website_lifecycle_audit_logs',       '',                        'REQUIRED',             true,  'VOLATILE', 'SERVICE_ONLY',   'Append-only lifecycle audit log guard.'),
        ('public','block_website_lifecycle_audit_logs_truncate','',                        'REQUIRED',             true,  'VOLATILE', 'SERVICE_ONLY',   'Blocks TRUNCATE on website_lifecycle_audit_logs.'),
        ('public','check_subdomain_availability',               'text',                    'REQUIRED',             true,  'VOLATILE', 'PUBLIC_RPC',     'Public subdomain availability check.'),
        ('public','get_published_website_by_subdomain',         'text',                    'REQUIRED',             true,  'STABLE',   'PUBLIC_RPC',     'Public website payload resolver.'),
        ('public','publish_client_website',                     'uuid',                    'REQUIRED',             true,  'VOLATILE', 'AUTH_SERVICE',   'Authenticated website publish RPC.'),
        ('public','unpublish_client_website',                   'uuid',                    'REQUIRED',             true,  'VOLATILE', 'AUTH_SERVICE',   'Authenticated website unpublish RPC.'),
        ('public','cancel_client_website_subscription',         'uuid',                    'REQUIRED',             true,  'VOLATILE', 'AUTH_SERVICE',   'Authenticated subscription cancellation RPC.'),
        ('public','activate_service_trial',                     'text, text, text, uuid',  'REQUIRED',             true,  'VOLATILE', 'AUTH_SERVICE',   'Authenticated 7-day non-website trial RPC.'),
        ('public','can_submit_payment_request',                 'uuid, uuid, text, text, text','REQUIRED',         true,  'STABLE',   'AUTH_SERVICE',   'Payment request eligibility check.'),
        ('public','admin_approve_payment_request',              'uuid, text',              'REQUIRED',             true,  'VOLATILE', 'AUTH_SERVICE',   'Verified admin payment approval RPC.'),
        ('public','admin_reject_payment_request',               'uuid, text',              'REQUIRED',             true,  'VOLATILE', 'AUTH_SERVICE',   'Verified admin payment rejection RPC.'),
        ('public','admin_delete_subscribed_website',            'uuid',                    'REQUIRED',             NULL,  'VOLATILE', 'AUTH_OR_DISABLED','Verified admin soft-delete RPC or disabled 20261123 fail-closed stub.'),
        ('public','admin_update_payment_gateway_config',        'text, boolean, text, text, text, text, text, text','REQUIRED',true,'VOLATILE','AUTH_SERVICE','Verified admin gateway config RPC.'),
        ('public','admin_update_website_lifecycle',             'uuid, text, text',        'REQUIRED',             true,  'VOLATILE', 'AUTH_SERVICE',   'Verified admin suspend/reactivate/renew RPC.'),
        ('public','is_authorized_admin_email',                  'text',                    'OPTIONAL_IF_DEPLOYED', true,  'IMMUTABLE','AUTH_SERVICE',   'Optional allowlisted admin email helper.'),
        ('public','is_verified_aal2_platform_admin',            'uuid',                    'OPTIONAL_IF_DEPLOYED', true,  'STABLE',   'AUTH_SERVICE',   'Optional AAL2 MFA admin helper.'),
        ('public','admin_permanently_delete_website',           'uuid, uuid, text, text',  'OPTIONAL_IF_DEPLOYED', false, 'VOLATILE', 'SERVICE_ONLY',   'Optional service_role permanent website deletion RPC.'),
        ('public','guard_reserved_storage_paths',               '',                        'OPTIONAL_IF_DEPLOYED', true,  'VOLATILE', 'SERVICE_ONLY',   'Optional storage deletion path reservation trigger guard.'),
        ('public','fn_goamaas_business_module_records_updated_at','',                      'OPTIONAL_IF_DEPLOYED', false, 'VOLATILE', 'INVOKER_TRIGGER','Optional updated_at trigger for business_module_records.')
),
catalog_procs AS (
    SELECT
        p.oid,
        n.nspname AS schema_name,
        p.proname AS fn_name,
        pg_catalog.oidvectortypes(p.proargtypes) AS arg_types,
        pg_catalog.format('%I.%I(%s)', n.nspname, p.proname, pg_catalog.oidvectortypes(p.proargtypes)) AS function_signature,
        pg_catalog.pg_get_userbyid(p.proowner) AS owner_name,
        l.lanname AS language_name,
        CASE p.provolatile
            WHEN 'i' THEN 'IMMUTABLE'
            WHEN 's' THEN 'STABLE'
            WHEN 'v' THEN 'VOLATILE'
            ELSE p.provolatile::text
        END AS volatility,
        p.prosecdef AS security_definer,
        p.proconfig AS function_config,
        EXISTS (
            SELECT 1
            FROM pg_catalog.unnest(COALESCE(p.proconfig, ARRAY[]::text[])) cfg
            WHERE cfg = 'search_path=pg_catalog, public, pg_temp'
        ) AS has_strict_search_path,
        p.proargnames,
        (p.proacl IS NULL) AS proacl_is_null,
        pg_catalog.btrim(pg_catalog.regexp_replace(pg_catalog.replace(COALESCE(p.prosrc, ''), E'\r', ''), '\s+', ' ', 'g')) AS norm_prosrc
    FROM pg_catalog.pg_proc p
    JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
    JOIN pg_catalog.pg_language l ON l.oid = p.prolang
    WHERE n.nspname IN ('public', 'amaas_internal')
      AND p.prokind IN ('f', 'p')
      AND NOT EXISTS (
          SELECT 1
          FROM pg_catalog.pg_depend extd
          WHERE extd.classid = 'pg_proc'::regclass
            AND extd.objid = p.oid
            AND extd.deptype = 'e'
      )
),
acl_eval AS (
    SELECT
        cp.*,
        COALESCE(
            pg_catalog.array_agg(
                pg_catalog.format(
                    '%s:%s:%s%s',
                    CASE WHEN x.grantee = 0 THEN 'PUBLIC' ELSE COALESCE(r.rolname, x.grantee::text) END,
                    x.privilege_type,
                    pg_catalog.pg_get_userbyid(x.grantor),
                    CASE WHEN x.is_grantable THEN ' [GRANTABLE]' ELSE '' END
                )
                ORDER BY
                    CASE WHEN x.grantee = 0 THEN 'PUBLIC' ELSE COALESCE(r.rolname, x.grantee::text) END COLLATE "C",
                    x.privilege_type COLLATE "C"
            ),
            ARRAY[]::text[]
        ) AS acl_grants,
        COALESCE(pg_catalog.bool_or(x.grantee = 0), false) AS has_public_exec,
        COALESCE(pg_catalog.bool_or(r.rolname = 'anon'), false) AS has_anon_exec,
        COALESCE(pg_catalog.bool_or(r.rolname = 'authenticated'), false) AS has_auth_exec,
        COALESCE(pg_catalog.bool_or(x.is_grantable), false) AS has_grant_option,
        COALESCE(
            pg_catalog.bool_or(
                x.grantor <> (SELECT p2.proowner FROM pg_catalog.pg_proc p2 WHERE p2.oid = cp.oid)
                AND COALESCE(pg_catalog.pg_get_userbyid(x.grantor), '') <> 'postgres'
            ),
            false
        ) AS has_unexpected_grantor
    FROM catalog_procs cp
    LEFT JOIN LATERAL pg_catalog.aclexplode(
        COALESCE((SELECT p2.proacl FROM pg_catalog.pg_proc p2 WHERE p2.oid = cp.oid), pg_catalog.acldefault('f', (SELECT p2.proowner FROM pg_catalog.pg_proc p2 WHERE p2.oid = cp.oid)))
    ) x ON true
    LEFT JOIN pg_catalog.pg_roles r ON r.oid = x.grantee
    GROUP BY
        cp.oid, cp.schema_name, cp.fn_name, cp.arg_types, cp.function_signature, cp.owner_name,
        cp.language_name, cp.volatility, cp.security_definer, cp.function_config,
        cp.has_strict_search_path, cp.proargnames, cp.proacl_is_null, cp.norm_prosrc
),
combined AS (
    SELECT
        ef.schema_name,
        ef.fn_name,
        ef.arg_types,
        COALESCE(ae.function_signature, pg_catalog.format('%I.%I(%s)', ef.schema_name, ef.fn_name, ef.arg_types)) AS function_signature,
        ef.presence_tier,
        (ae.oid IS NOT NULL) AS function_exists,
        ae.owner_name,
        ae.language_name,
        ae.volatility,
        ae.security_definer,
        ef.expect_secdef,
        ef.expected_vol,
        ef.acl_tier,
        ae.function_config,
        ae.has_strict_search_path,
        ae.proargnames,
        ae.proacl_is_null,
        ae.has_public_exec,
        ae.has_anon_exec,
        ae.has_auth_exec,
        ae.has_grant_option,
        ae.has_unexpected_grantor,
        ae.acl_grants,
        ae.norm_prosrc,
        ef.expected_note
    FROM expected_functions ef
    LEFT JOIN acl_eval ae
      ON ae.schema_name = ef.schema_name
     AND ae.fn_name = ef.fn_name
     AND ae.arg_types = ef.arg_types

    UNION ALL

    SELECT
        ae.schema_name,
        ae.fn_name,
        ae.arg_types,
        ae.function_signature,
        'ADDITIONAL_CATALOG_FUNCTION'::text AS presence_tier,
        true AS function_exists,
        ae.owner_name,
        ae.language_name,
        ae.volatility,
        ae.security_definer,
        NULL::boolean AS expect_secdef,
        NULL::text AS expected_vol,
        NULL::text AS acl_tier,
        ae.function_config,
        ae.has_strict_search_path,
        ae.proargnames,
        ae.proacl_is_null,
        ae.has_public_exec,
        ae.has_anon_exec,
        ae.has_auth_exec,
        ae.has_grant_option,
        ae.has_unexpected_grantor,
        ae.acl_grants,
        ae.norm_prosrc,
        'Additional non-extension function discovered; SECURITY DEFINER functions require strict review.'::text AS expected_note
    FROM acl_eval ae
    WHERE NOT EXISTS (
        SELECT 1
        FROM expected_functions ef
        WHERE ef.schema_name = ae.schema_name
          AND ef.fn_name = ae.fn_name
          AND ef.arg_types = ae.arg_types
    )
      AND (ae.security_definer IS TRUE OR ae.schema_name = 'amaas_internal')
),
blog_helper_flags AS (
    SELECT
        c.*,
        (c.fn_name = 'can_author_website_blog' AND c.norm_prosrc = 'DECLARE v_uid UUID; v_site RECORD; BEGIN v_uid := auth.uid(); IF v_uid IS NULL OR p_website_id IS NULL THEN RETURN FALSE; END IF; SELECT id, user_id, store_id INTO v_site FROM public.subscribed_websites WHERE id = p_website_id LIMIT 1; IF NOT FOUND THEN RETURN FALSE; END IF; IF v_site.user_id IS NOT NULL AND v_site.user_id = v_uid THEN RETURN TRUE; END IF; IF v_site.store_id IS NOT NULL THEN IF EXISTS ( SELECT 1 FROM public.stores s WHERE s.id = v_site.store_id AND s.owner_id = v_uid ) THEN RETURN TRUE; END IF; IF EXISTS ( SELECT 1 FROM public.store_members sm WHERE sm.store_id = v_site.store_id AND sm.user_id = v_uid AND sm.status = ''active'' ) THEN RETURN TRUE; END IF; END IF; RETURN FALSE; END;') AS cab_body_ok,
        (c.fn_name = 'is_website_subscription_active' AND c.language_name = 'sql' AND c.norm_prosrc = 'SELECT EXISTS ( SELECT 1 FROM public.subscribed_websites sw WHERE sw.id = p_website_id AND sw.payment_status = ''paid'' AND sw.status IN (''active'', ''grace_period'') AND sw.deployment_status IN (''deploying'', ''ready'', ''live'', ''maintenance'', ''provisioning'') AND sw.grace_period_end IS NOT NULL AND sw.grace_period_end > NOW() );') AS sub_hardened_ok,
        (c.fn_name = 'is_website_subscription_active' AND c.language_name = 'plpgsql' AND c.norm_prosrc = 'DECLARE v_site RECORD; BEGIN IF p_website_id IS NULL THEN RETURN FALSE; END IF; SELECT id, status, payment_status, deployment_status, current_period_end, next_billing_date INTO v_site FROM public.subscribed_websites WHERE id = p_website_id LIMIT 1; IF NOT FOUND THEN RETURN FALSE; END IF; IF COALESCE(v_site.status, '''') <> ''active'' THEN RETURN FALSE; END IF; IF COALESCE(v_site.payment_status, '''') <> ''paid'' THEN RETURN FALSE; END IF; IF COALESCE(v_site.deployment_status, '''') = ''suspended'' THEN RETURN FALSE; END IF; IF v_site.current_period_end IS NOT NULL AND v_site.current_period_end <= NOW() THEN RETURN FALSE; END IF; RETURN TRUE; END;') AS sub_baseline_ok,
        (c.fn_name = 'is_website_publicly_live' AND c.language_name = 'sql' AND c.norm_prosrc = 'SELECT EXISTS ( SELECT 1 FROM public.subscribed_websites sw WHERE sw.id = p_website_id AND sw.deployment_status = ''live'' AND public.is_website_subscription_active(p_website_id) );') AS live_hardened_ok,
        (c.fn_name = 'is_website_publicly_live' AND c.language_name = 'sql' AND c.norm_prosrc = 'SELECT EXISTS ( SELECT 1 FROM public.subscribed_websites sw WHERE sw.id = p_website_id AND sw.deployment_status = ''live'' AND sw.payment_status = ''paid'' AND sw.status IN (''active'', ''grace_period'') AND (sw.grace_period_end IS NULL OR sw.grace_period_end >= NOW()) );') AS live_baseline_ok
    FROM combined c
)
SELECT
    function_signature,
    presence_tier,
    function_exists,
    owner_name,
    language_name,
    volatility,
    security_definer,
    function_config,
    has_strict_search_path,
    proacl_is_null,
    has_public_exec,
    has_anon_exec,
    has_grant_option,
    acl_grants,
    CASE
        WHEN NOT function_exists AND presence_tier = 'REQUIRED' THEN 'FAIL'
        WHEN NOT function_exists AND presence_tier = 'OPTIONAL_IF_DEPLOYED' THEN 'INCOMPLETE'
        WHEN owner_name <> 'postgres' AND presence_tier <> 'ADDITIONAL_CATALOG_FUNCTION' THEN 'FAIL'
        WHEN security_definer IS TRUE AND has_strict_search_path IS NOT TRUE THEN 'FAIL'
        WHEN acl_tier <> 'INVOKER_TRIGGER' AND (has_public_exec IS TRUE OR proacl_is_null IS TRUE) THEN 'FAIL'
        WHEN acl_tier = 'INVOKER_TRIGGER' AND (has_anon_exec OR has_auth_exec) THEN 'FAIL'
        WHEN has_grant_option IS TRUE OR has_unexpected_grantor IS TRUE THEN 'FAIL'
        WHEN expect_secdef IS NOT NULL AND expect_secdef IS DISTINCT FROM security_definer THEN 'FAIL'
        WHEN expected_vol IS NOT NULL AND expected_vol IS DISTINCT FROM volatility THEN 'FAIL'
        WHEN acl_tier = 'SERVICE_ONLY' AND (has_anon_exec OR has_auth_exec) THEN 'FAIL'
        WHEN acl_tier = 'AUTH_SERVICE' AND has_anon_exec THEN 'FAIL'
        WHEN acl_tier = 'AUTH_OR_DISABLED' AND NOT (
            (security_definer IS TRUE AND has_strict_search_path IS TRUE AND NOT has_anon_exec)
            OR (security_definer IS FALSE AND has_strict_search_path IS TRUE AND NOT has_anon_exec AND NOT has_auth_exec AND norm_prosrc LIKE '%Legacy non-atomic admin_delete_subscribed_website is disabled%')
        ) THEN 'FAIL'
        WHEN acl_tier = 'BLOG_HELPER_4' AND acl_grants IS DISTINCT FROM ARRAY['anon:EXECUTE:postgres','authenticated:EXECUTE:postgres','postgres:EXECUTE:postgres','service_role:EXECUTE:postgres']::text[] THEN 'FAIL'
        WHEN fn_name = 'can_author_website_blog' AND (language_name <> 'plpgsql' OR NOT cab_body_ok) THEN 'FAIL'
        WHEN fn_name = 'is_website_subscription_active' AND NOT sub_hardened_ok AND NOT sub_baseline_ok THEN 'FAIL'
        WHEN fn_name = 'is_website_publicly_live' AND NOT live_hardened_ok AND NOT live_baseline_ok THEN 'FAIL'
        WHEN fn_name IN ('is_website_subscription_active', 'is_website_publicly_live') AND (proargnames IS DISTINCT FROM ARRAY['p_website_id']::text[]) THEN 'FAIL'
        WHEN acl_tier = 'INVOKER_TRIGGER' AND (has_public_exec IS TRUE OR proacl_is_null IS TRUE) THEN 'INCOMPLETE'
        WHEN (fn_name = 'is_website_subscription_active' AND sub_baseline_ok)
          OR (fn_name = 'is_website_publicly_live' AND live_baseline_ok) THEN 'INCOMPLETE'
        WHEN presence_tier = 'ADDITIONAL_CATALOG_FUNCTION' THEN 'INCOMPLETE'
        ELSE 'PASS'
    END AS audit_status,
    CASE
        WHEN NOT function_exists AND presence_tier = 'REQUIRED'
            THEN 'FAIL: Required security function is missing from catalog.'
        WHEN NOT function_exists AND presence_tier = 'OPTIONAL_IF_DEPLOYED'
            THEN 'INCOMPLETE: Optional security function is not deployed.'
        WHEN owner_name <> 'postgres' AND presence_tier <> 'ADDITIONAL_CATALOG_FUNCTION'
            THEN 'FAIL: Function owner is "' || owner_name || '" instead of postgres.'
        WHEN security_definer IS TRUE AND has_strict_search_path IS NOT TRUE
            THEN 'FAIL: SECURITY DEFINER function does not pin exact search_path=pg_catalog, public, pg_temp (found: ' || COALESCE(pg_catalog.array_to_string(function_config, '; '), '<NONE>') || ').'
        WHEN acl_tier <> 'INVOKER_TRIGGER' AND (has_public_exec IS TRUE OR proacl_is_null IS TRUE)
            THEN 'FAIL: Function grants EXECUTE to PUBLIC or relies on NULL default ACL.'
        WHEN acl_tier = 'INVOKER_TRIGGER' AND (has_anon_exec OR has_auth_exec)
            THEN 'FAIL: Trigger function grants EXECUTE to anon or authenticated.'
        WHEN has_grant_option IS TRUE OR has_unexpected_grantor IS TRUE
            THEN 'FAIL: Function ACL includes WITH GRANT OPTION or non-owner grantor.'
        WHEN expect_secdef IS NOT NULL AND expect_secdef IS DISTINCT FROM security_definer
            THEN 'FAIL: SECURITY DEFINER attribute differs from baseline.'
        WHEN expected_vol IS NOT NULL AND expected_vol IS DISTINCT FROM volatility
            THEN 'FAIL: Function volatility (' || volatility || ') differs from expected (' || expected_vol || ').'
        WHEN acl_tier = 'SERVICE_ONLY' AND (has_anon_exec OR has_auth_exec)
            THEN 'FAIL: Trigger/internal function grants EXECUTE to anon or authenticated.'
        WHEN acl_tier = 'AUTH_SERVICE' AND has_anon_exec
            THEN 'FAIL: Auth/admin function grants EXECUTE to anon.'
        WHEN acl_tier = 'AUTH_OR_DISABLED' AND NOT (
            (security_definer IS TRUE AND has_strict_search_path IS TRUE AND NOT has_anon_exec)
            OR (security_definer IS FALSE AND has_strict_search_path IS TRUE AND NOT has_anon_exec AND NOT has_auth_exec AND norm_prosrc LIKE '%Legacy non-atomic admin_delete_subscribed_website is disabled%')
        ) THEN 'FAIL: admin_delete_subscribed_website(uuid) is neither legacy verified-admin RPC nor disabled fail-closed service_role stub.'
        WHEN acl_tier = 'BLOG_HELPER_4' AND acl_grants IS DISTINCT FROM ARRAY['anon:EXECUTE:postgres','authenticated:EXECUTE:postgres','postgres:EXECUTE:postgres','service_role:EXECUTE:postgres']::text[]
            THEN 'FAIL: Blog/subscription helper ACL differs from exact Production 4-role baseline.'
        WHEN fn_name = 'can_author_website_blog' AND (language_name <> 'plpgsql' OR NOT cab_body_ok)
            THEN 'FAIL: can_author_website_blog(uuid) definition differs from immutable Production baseline.'
        WHEN fn_name = 'is_website_subscription_active' AND NOT sub_hardened_ok AND NOT sub_baseline_ok
            THEN 'FAIL: is_website_subscription_active(uuid) body/language differs from both hardened and verified baseline definitions.'
        WHEN fn_name = 'is_website_publicly_live' AND NOT live_hardened_ok AND NOT live_baseline_ok
            THEN 'FAIL: is_website_publicly_live(uuid) body/language differs from both hardened and verified baseline definitions.'
        WHEN fn_name IN ('is_website_subscription_active', 'is_website_publicly_live') AND (proargnames IS DISTINCT FROM ARRAY['p_website_id']::text[])
            THEN 'FAIL: Helper parameter name differs from expected p_website_id.'
        WHEN acl_tier = 'INVOKER_TRIGGER' AND (has_public_exec IS TRUE OR proacl_is_null IS TRUE)
            THEN 'INCOMPLETE: SECURITY INVOKER trigger function relies on PostgreSQL default NULL ACL (PUBLIC=EXECUTE); never treated as unrestricted PASS.'
        WHEN fn_name = 'is_website_subscription_active' AND sub_baseline_ok
            THEN 'INCOMPLETE (UNHARDENED BASELINE): Exact verified pre-hardening plpgsql baseline is still deployed.'
        WHEN fn_name = 'is_website_publicly_live' AND live_baseline_ok
            THEN 'INCOMPLETE (UNHARDENED BASELINE): Exact verified pre-hardening sql baseline is still deployed.'
        WHEN presence_tier = 'ADDITIONAL_CATALOG_FUNCTION'
            THEN 'INCOMPLETE: Unexpected SECURITY DEFINER or internal function; inspect definition and ACL manually.'
        ELSE 'PASS: ' || expected_note
    END AS interpretation
FROM blog_helper_flags
ORDER BY
    CASE presence_tier
        WHEN 'REQUIRED' THEN 1
        WHEN 'OPTIONAL_IF_DEPLOYED' THEN 2
        ELSE 3
    END,
    function_signature COLLATE "C";


-- ----------------------------------------------------------------------------
-- QUERY 9: Security Helper Dependency Audit (pg_depend)
-- Covers blog/subscription helpers AND core auth/admin/store helpers.
-- Unexpected dependents on blog helpers FAIL; unclassified dependents never PASS.
-- ----------------------------------------------------------------------------
WITH helper_procs AS (
    SELECT
        p.oid,
        n.nspname AS helper_schema,
        p.proname AS helper_name,
        pg_catalog.format('%I.%I(%s)', n.nspname, p.proname, pg_catalog.oidvectortypes(p.proargtypes)) AS helper_signature,
        CASE
            WHEN p.proname IN ('can_author_website_blog', 'is_website_subscription_active', 'is_website_publicly_live') THEN 'BLOG_HELPER'
            ELSE 'CORE_SECURITY_HELPER'
        END AS helper_group
    FROM pg_catalog.pg_proc p
    JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND (
          (p.proname IN ('can_author_website_blog', 'is_website_subscription_active', 'is_website_publicly_live', 'can_access_store', 'can_manage_store', 'is_verified_platform_admin') AND pg_catalog.oidvectortypes(p.proargtypes) = 'uuid')
          OR (p.proname = 'is_admin' AND pg_catalog.oidvectortypes(p.proargtypes) = '')
      )
),
raw_deps AS (
    SELECT
        hp.helper_signature,
        hp.helper_name,
        hp.helper_group,
        hp.oid AS helper_oid,
        d.classid::regclass::text AS dependent_catalog_class,
        d.deptype,
        COALESCE(id_obj.type, 'unknown') AS dependent_object_type,
        COALESCE(
            pol_ns.nspname,
            fn_ns.nspname,
            rw_ns.nspname,
            trig_ns.nspname,
            con_ns.nspname,
            attr_ns.nspname,
            id_obj.schema,
            '<unknown>'
        ) AS dependent_schema,
        COALESCE(
            CASE
                WHEN d.classid = 'pg_policy'::regclass AND pol.oid IS NOT NULL
                    THEN pg_catalog.format('%I on %I.%I', pol.polname, pol_ns.nspname, pol_cls.relname)
                WHEN d.classid = 'pg_proc'::regclass AND fn_dep.oid IS NOT NULL
                    THEN pg_catalog.format('%I.%I(%s)', fn_ns.nspname, fn_dep.proname, pg_catalog.oidvectortypes(fn_dep.proargtypes))
                WHEN d.classid = 'pg_rewrite'::regclass AND rw.oid IS NOT NULL
                    THEN pg_catalog.format('rule %I on %I.%I (relkind=%s)', rw.rulename, rw_ns.nspname, rw_cls.relname, rw_cls.relkind)
                WHEN d.classid = 'pg_trigger'::regclass AND trig.oid IS NOT NULL
                    THEN pg_catalog.format('trigger %I on %I.%I', trig.tgname, trig_ns.nspname, trig_cls.relname)
                ELSE NULLIF(id_obj.identity, '')
            END,
            pg_catalog.format('oid=%s', d.objid)
        ) AS dependent_identity,
        d.classid,
        d.objid,
        pol_cls.relname AS pol_table_name,
        pol_ns.nspname AS pol_schema_name,
        pol.polname::text AS pol_name,
        fn_ns.nspname AS fn_dep_schema,
        fn_dep.proname AS fn_dep_name,
        pg_catalog.oidvectortypes(fn_dep.proargtypes) AS fn_dep_args
    FROM helper_procs hp
    LEFT JOIN pg_catalog.pg_depend d
      ON d.refclassid = 'pg_proc'::regclass
     AND d.refobjid = hp.oid
     AND d.objid <> hp.oid
    LEFT JOIN pg_catalog.pg_identify_object(d.classid, d.objid, d.objsubid) id_obj ON true
    LEFT JOIN pg_catalog.pg_policy pol ON d.classid = 'pg_policy'::regclass AND pol.oid = d.objid
    LEFT JOIN pg_catalog.pg_class pol_cls ON pol_cls.oid = pol.polrelid
    LEFT JOIN pg_catalog.pg_namespace pol_ns ON pol_ns.oid = pol_cls.relnamespace
    LEFT JOIN pg_catalog.pg_proc fn_dep ON d.classid = 'pg_proc'::regclass AND fn_dep.oid = d.objid
    LEFT JOIN pg_catalog.pg_namespace fn_ns ON fn_ns.oid = fn_dep.pronamespace
    LEFT JOIN pg_catalog.pg_rewrite rw ON d.classid = 'pg_rewrite'::regclass AND rw.oid = d.objid
    LEFT JOIN pg_catalog.pg_class rw_cls ON rw_cls.oid = rw.ev_class
    LEFT JOIN pg_catalog.pg_namespace rw_ns ON rw_ns.oid = rw_cls.relnamespace
    LEFT JOIN pg_catalog.pg_trigger trig ON d.classid = 'pg_trigger'::regclass AND trig.oid = d.objid
    LEFT JOIN pg_catalog.pg_class trig_cls ON trig_cls.oid = trig.tgrelid
    LEFT JOIN pg_catalog.pg_namespace trig_ns ON trig_ns.oid = trig_cls.relnamespace
    LEFT JOIN pg_catalog.pg_constraint con ON d.classid = 'pg_constraint'::regclass AND con.oid = d.objid
    LEFT JOIN pg_catalog.pg_namespace con_ns ON con_ns.oid = con.connamespace
    LEFT JOIN pg_catalog.pg_attrdef ad ON d.classid = 'pg_attrdef'::regclass AND ad.oid = d.objid
    LEFT JOIN pg_catalog.pg_class attr_cls ON attr_cls.oid = ad.adrelid
    LEFT JOIN pg_catalog.pg_namespace attr_ns ON attr_ns.oid = attr_cls.relnamespace
),
known_core_tables(schema_name, table_name) AS (
    VALUES
        ('public','profiles'),('public','stores'),('public','store_members'),('public','products'),
        ('public','orders'),('public','customers'),('public','inventory_movements'),('public','support_tickets'),
        ('public','service_trials'),('public','subscribed_websites'),('public','payment_requests'),
        ('public','payment_gateway_configs'),('public','service_pricing_catalog'),('public','website_lifecycle_audit_logs'),
        ('public','website_blog_posts'),('public','business_module_records'),('public','merchant_checkout_settings'),
        ('public','website_deletion_storage_cleanups'),('storage','objects')
),
known_core_funcs(schema_name, fn_name) AS (
    VALUES
        ('public','protect_profile_role'),('public','protect_profile_role_insert'),('public','protect_store_membership'),
        ('public','protect_store_ownership'),('public','protect_user_ownership'),('public','protect_subscribed_website_security'),
        ('public','validate_product_website_scope'),('public','protect_payment_request_integrity'),
        ('public','protect_service_trial_invariants'),('public','publish_client_website'),('public','unpublish_client_website'),
        ('public','cancel_client_website_subscription'),('public','activate_service_trial'),('public','can_submit_payment_request'),
        ('public','admin_approve_payment_request'),('public','admin_reject_payment_request'),('public','admin_delete_subscribed_website'),
        ('public','admin_update_payment_gateway_config'),('public','admin_update_website_lifecycle'),
        ('public','admin_permanently_delete_website'),('public','is_verified_aal2_platform_admin'),
        ('public','can_access_store'),('public','can_manage_store'),('public','can_author_website_blog')
)
SELECT
    rd.helper_signature,
    rd.helper_group,
    rd.dependent_catalog_class,
    rd.deptype,
    rd.dependent_object_type,
    rd.dependent_schema,
    rd.dependent_identity,
    CASE
        WHEN rd.dependent_catalog_class IS NULL THEN 'FAIL'
        WHEN rd.helper_group = 'BLOG_HELPER' AND (
            (rd.helper_name = 'can_author_website_blog' AND rd.classid = 'pg_policy'::regclass AND rd.pol_schema_name = 'public' AND rd.pol_table_name IN ('website_blog_posts', 'merchant_checkout_settings'))
            OR (
                rd.helper_name = 'is_website_subscription_active'
                AND (
                    (rd.classid = 'pg_policy'::regclass AND rd.pol_schema_name = 'public' AND rd.pol_table_name = 'website_blog_posts' AND rd.pol_name IN (
                        'Author Insert Blog Posts','Author Update Blog Posts','Author Delete Blog Posts',
                        'Blog posts active sub delete policy','Blog posts active sub insert policy','Blog posts active sub update policy',
                        'Blog posts public published select policy'
                    ))
                    OR (rd.classid = 'pg_proc'::regclass AND rd.fn_dep_schema = 'public' AND rd.fn_dep_name = 'is_website_publicly_live' AND rd.fn_dep_args = 'uuid')
                )
            )
            OR (rd.helper_name = 'is_website_publicly_live' AND rd.classid = 'pg_policy'::regclass AND rd.pol_schema_name = 'public' AND rd.pol_table_name = 'website_blog_posts' AND rd.pol_name IN ('Public Select Published Blog Posts','Blog posts public published read policy'))
        ) THEN 'PASS'
        WHEN rd.helper_group = 'BLOG_HELPER' THEN 'FAIL'
        WHEN rd.helper_group = 'CORE_SECURITY_HELPER' AND (
            (rd.classid = 'pg_policy'::regclass AND EXISTS (SELECT 1 FROM known_core_tables kct WHERE kct.schema_name = rd.pol_schema_name AND kct.table_name = rd.pol_table_name))
            OR (rd.classid = 'pg_proc'::regclass AND EXISTS (SELECT 1 FROM known_core_funcs kcf WHERE kcf.schema_name = rd.fn_dep_schema AND kcf.fn_name = rd.fn_dep_name))
        ) THEN 'PASS'
        WHEN rd.dependent_schema NOT IN ('public', 'storage', 'amaas_internal') THEN 'FAIL'
        ELSE 'INCOMPLETE'
    END AS audit_status,
    CASE
        WHEN rd.dependent_catalog_class IS NULL
            THEN 'FAIL: Required security helper has zero recorded pg_depend dependents.'
        WHEN rd.helper_group = 'BLOG_HELPER' AND (
            (rd.helper_name = 'can_author_website_blog' AND rd.classid = 'pg_policy'::regclass AND rd.pol_schema_name = 'public' AND rd.pol_table_name IN ('website_blog_posts', 'merchant_checkout_settings'))
            OR (
                rd.helper_name = 'is_website_subscription_active'
                AND (
                    (rd.classid = 'pg_policy'::regclass AND rd.pol_schema_name = 'public' AND rd.pol_table_name = 'website_blog_posts' AND rd.pol_name IN (
                        'Author Insert Blog Posts','Author Update Blog Posts','Author Delete Blog Posts',
                        'Blog posts active sub delete policy','Blog posts active sub insert policy','Blog posts active sub update policy',
                        'Blog posts public published select policy'
                    ))
                    OR (rd.classid = 'pg_proc'::regclass AND rd.fn_dep_schema = 'public' AND rd.fn_dep_name = 'is_website_publicly_live' AND rd.fn_dep_args = 'uuid')
                )
            )
            OR (rd.helper_name = 'is_website_publicly_live' AND rd.classid = 'pg_policy'::regclass AND rd.pol_schema_name = 'public' AND rd.pol_table_name = 'website_blog_posts' AND rd.pol_name IN ('Public Select Published Blog Posts','Blog posts public published read policy'))
        ) THEN 'PASS: Expected dependent of blog/subscription helper.'
        WHEN rd.helper_group = 'BLOG_HELPER'
            THEN 'FAIL: Unexpected dependent detected on blog/subscription helper (' || rd.dependent_identity || ').'
        WHEN rd.helper_group = 'CORE_SECURITY_HELPER' AND (
            (rd.classid = 'pg_policy'::regclass AND EXISTS (SELECT 1 FROM known_core_tables kct WHERE kct.schema_name = rd.pol_schema_name AND kct.table_name = rd.pol_table_name))
            OR (rd.classid = 'pg_proc'::regclass AND EXISTS (SELECT 1 FROM known_core_funcs kcf WHERE kcf.schema_name = rd.fn_dep_schema AND kcf.fn_name = rd.fn_dep_name))
        ) THEN 'PASS: Expected GoAMAAS policy or helper dependent.'
        WHEN rd.dependent_schema NOT IN ('public', 'storage', 'amaas_internal')
            THEN 'FAIL: Cross-schema unexpected dependent detected (' || rd.dependent_schema || ': ' || rd.dependent_identity || ').'
        ELSE 'INCOMPLETE: Unclassified dependent on core security helper (' || rd.dependent_identity || '); review before trusting.'
    END AS interpretation
FROM raw_deps rd
ORDER BY rd.helper_group, rd.helper_signature, rd.dependent_catalog_class, rd.dependent_identity;


-- ----------------------------------------------------------------------------
-- QUERY 10: Protection Triggers Audit on Critical Tables
-- Verifies exact trigger names, target tables, trigger functions, and enabled
-- status (tgenabled IN ('O', 'A')). Includes trg_protect_service_trial and
-- trg_protect_profile_role_insert.
-- ----------------------------------------------------------------------------
WITH expected_triggers(schema_name, table_name, trigger_name, expected_fn_schema, expected_fn_name, presence_tier, purpose) AS (
    VALUES
        ('public','profiles',                    'trg_protect_profile_role',                    'public','protect_profile_role',                    'REQUIRED',                  'Blocks profile role update self-escalation.'),
        ('public','profiles',                    'trg_protect_profile_role_insert',             'public','protect_profile_role_insert',             'REQUIRED',                  'Blocks admin role spoofing on profile INSERT.'),
        ('public','store_members',               'trg_protect_store_membership',                'public','protect_store_membership',                'REQUIRED',                  'Blocks manager/staff escalation & invite hijacking.'),
        ('public','stores',                      'trg_protect_store_ownership',                 'public','protect_store_ownership',                 'REQUIRED',                  'Blocks unauthorized store owner_id transfers.'),
        ('public','products',                    'trg_protect_products_store_id',               'public','protect_tenant_store_id',                 'REQUIRED',                  'Blocks moving products across stores.'),
        ('public','products',                    'trg_validate_product_website_scope',          'public','validate_product_website_scope',          'REQUIRED',                  'Validates product website ownership & blocks unsafe URIs.'),
        ('public','orders',                      'trg_protect_orders_store_id',                 'public','protect_tenant_store_id',                 'REQUIRED',                  'Blocks moving orders across stores.'),
        ('public','customers',                   'trg_protect_customers_store_id',              'public','protect_tenant_store_id',                 'REQUIRED',                  'Blocks moving customers across stores.'),
        ('public','inventory_movements',         'trg_protect_inventory_movements_store_id',    'public','protect_tenant_store_id',                 'REQUIRED',                  'Blocks moving inventory movements across stores.'),
        ('public','support_tickets',             'trg_protect_support_tickets_user_id',         'public','protect_user_ownership',                  'REQUIRED',                  'Blocks unauthorized support_tickets user_id reassignment.'),
        ('public','subscribed_websites',         'trg_protect_subscribed_website_security',     'public','protect_subscribed_website_security',     'REQUIRED',                  'Protects subscription billing, ownership, status & deployment invariants.'),
        ('public','payment_requests',            'trg_protect_payment_request_integrity',       'public','protect_payment_request_integrity',       'REQUIRED',                  'Enforces capability token & payment_requests immutability.'),
        ('public','payment_requests',            'trg_block_payment_requests_truncate',         'public','block_payment_requests_truncate',         'REQUIRED',                  'Blocks TRUNCATE on payment_requests.'),
        ('public','payment_requests',            'trg_validate_payment_request_pricing_and_method','public','validate_payment_request_pricing_and_method','REQUIRED',               'Enforces server-side pricing catalog & enabled gateway.'),
        ('public','service_trials',              'trg_protect_service_trial',                   'public','protect_service_trial_invariants',        'REQUIRED',                  'Blocks website free trials & client trial extension tampering.'),
        ('public','website_lifecycle_audit_logs','trg_protect_website_lifecycle_audit_logs',    'public','protect_website_lifecycle_audit_logs',    'REQUIRED',                  'Enforces append-only lifecycle audit log immutability.'),
        ('public','website_lifecycle_audit_logs','trg_block_website_lifecycle_audit_logs_truncate','public','block_website_lifecycle_audit_logs_truncate','REQUIRED',              'Blocks TRUNCATE on website_lifecycle_audit_logs.'),
        ('public','business_module_records',     'trg_bmr_updated_at',                          'public','fn_goamaas_business_module_records_updated_at','OPTIONAL_IF_TABLE_DEPLOYED','Maintains updated_at when business_module_records is deployed.'),
        ('auth',  'users',                       'on_auth_user_created',                        'public','handle_new_user',                         'OPTIONAL_IF_TABLE_DEPLOYED','Provisions new user profile with hardcoded merchant role.')
),
target_tables AS (
    SELECT n.nspname AS schema_name, c.relname AS table_name, c.oid AS rel_oid
    FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE c.relkind IN ('r', 'p')
      AND n.nspname IN ('public', 'auth')
),
catalog_trgs AS (
    SELECT
        n.nspname AS schema_name,
        c.relname AS table_name,
        t.tgname AS trigger_name,
        t.tgenabled::text AS tgenabled,
        pn.nspname AS actual_fn_schema,
        p.proname AS actual_fn_name
    FROM pg_catalog.pg_trigger t
    JOIN pg_catalog.pg_class c ON c.oid = t.tgrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    JOIN pg_catalog.pg_proc p ON p.oid = t.tgfoid
    JOIN pg_catalog.pg_namespace pn ON pn.oid = p.pronamespace
    WHERE NOT t.tgisinternal
      AND n.nspname IN ('public', 'auth')
)
SELECT
    et.schema_name,
    et.table_name,
    et.trigger_name,
    et.presence_tier,
    (tt.rel_oid IS NOT NULL) AS target_table_exists,
    (ct.trigger_name IS NOT NULL) AS trigger_exists,
    ct.tgenabled,
    CASE WHEN ct.actual_fn_name IS NOT NULL THEN pg_catalog.format('%I.%I', ct.actual_fn_schema, ct.actual_fn_name) ELSE NULL END AS actual_trigger_function,
    pg_catalog.format('%I.%I', et.expected_fn_schema, et.expected_fn_name) AS expected_trigger_function,
    CASE
        WHEN tt.rel_oid IS NULL AND et.presence_tier = 'REQUIRED' THEN 'FAIL'
        WHEN tt.rel_oid IS NULL AND et.presence_tier = 'OPTIONAL_IF_TABLE_DEPLOYED' THEN 'INCOMPLETE'
        WHEN ct.trigger_name IS NULL THEN 'FAIL'
        WHEN ct.tgenabled NOT IN ('O', 'A') THEN 'FAIL'
        WHEN ct.actual_fn_schema IS DISTINCT FROM et.expected_fn_schema OR ct.actual_fn_name IS DISTINCT FROM et.expected_fn_name THEN 'FAIL'
        ELSE 'PASS'
    END AS audit_status,
    CASE
        WHEN tt.rel_oid IS NULL AND et.presence_tier = 'REQUIRED'
            THEN 'FAIL: Required target table missing for security trigger.'
        WHEN tt.rel_oid IS NULL AND et.presence_tier = 'OPTIONAL_IF_TABLE_DEPLOYED'
            THEN 'INCOMPLETE: Optional/external target table not present in catalog.'
        WHEN ct.trigger_name IS NULL
            THEN 'FAIL: Required security trigger is MISSING (' || et.purpose || ').'
        WHEN ct.tgenabled NOT IN ('O', 'A')
            THEN 'FAIL: Security trigger is DISABLED (tgenabled=' || ct.tgenabled || ').'
        WHEN ct.actual_fn_schema IS DISTINCT FROM et.expected_fn_schema OR ct.actual_fn_name IS DISTINCT FROM et.expected_fn_name
            THEN 'FAIL: Trigger calls unexpected function "' || COALESCE(pg_catalog.format('%I.%I', ct.actual_fn_schema, ct.actual_fn_name), '<NULL>') || '" instead of "' || pg_catalog.format('%I.%I', et.expected_fn_schema, et.expected_fn_name) || '".'
        ELSE 'PASS: Enabled and bound to expected guard function (' || et.purpose || ').'
    END AS interpretation
FROM expected_triggers et
LEFT JOIN target_tables tt
  ON tt.schema_name = et.schema_name
 AND tt.table_name = et.table_name
LEFT JOIN catalog_trgs ct
  ON ct.schema_name = et.schema_name
 AND ct.table_name = et.table_name
 AND ct.trigger_name = et.trigger_name
ORDER BY et.schema_name, et.table_name, et.trigger_name;


-- ----------------------------------------------------------------------------
-- QUERY 11: Comprehensive Audit Summary Rollup (Catalog + Identity + Runtime)
-- Aggregates ALL mandatory findings across Queries 2-10.
-- Keeps project_identity_status and runtime_verification_status INCOMPLETE.
-- Reports catalog_checks_status = 'PASS' ONLY when every mandatory catalog
-- assertion ran cleanly with 0 failures and 0 incomplete states.
-- ----------------------------------------------------------------------------
WITH
-- Domain 1: Tables, RLS Flags & Policy Inventory (mirrors Query 2)
exp_tbl(schema_name, table_name, presence_tier, require_no_force, baseline_kind, expected_policy_count, expected_policy_names) AS (
    VALUES
        ('public','website_blog_posts','REQUIRED',true,'BLOG_DUAL_STATE',7,ARRAY['Author Select Blog Posts','Admin Select Blog Posts','Public Select Published Blog Posts','Author Insert Blog Posts','Author Update Blog Posts','Author Delete Blog Posts','Service Role Full Access Blog Posts']::text[]),
        ('public','subscribed_websites','REQUIRED',true,'EXACT_SET',5,ARRAY['Subscribed websites select policy','Subscribed websites insert policy','Subscribed websites update policy','Subscribed websites delete policy','Subscribed websites service role policy']::text[]),
        ('public','profiles','REQUIRED',true,'EXACT_SET',4,ARRAY['Profiles select policy','Profiles insert policy','Profiles update policy','Profiles delete policy']::text[]),
        ('storage','objects','REQUIRED',false,'EXACT_SET',4,ARRAY['Website assets public read','Website assets owner insert','Website assets owner update','Website assets owner delete']::text[]),
        ('storage','buckets','REQUIRED',false,'STORAGE_PLATFORM',0,ARRAY[]::text[]),
        ('public','stores','REQUIRED',true,'EXACT_SET',5,ARRAY['Stores select policy','Stores insert policy','Stores update policy','Stores delete policy','Stores service role policy']::text[]),
        ('public','store_members','REQUIRED',true,'EXACT_SET',4,ARRAY['Store members select policy','Store members insert policy','Store members update policy','Store members delete policy']::text[]),
        ('public','products','REQUIRED',true,'EXACT_SET',5,ARRAY['Products select policy','Products insert policy','Products update policy','Products delete policy','Products service role policy']::text[]),
        ('public','orders','REQUIRED',true,'EXACT_SET',4,ARRAY['Orders select policy','Orders insert policy','Orders update policy','Orders delete policy']::text[]),
        ('public','customers','REQUIRED',true,'EXACT_SET',4,ARRAY['Customers select policy','Customers insert policy','Customers update policy','Customers delete policy']::text[]),
        ('public','inventory_movements','REQUIRED',true,'EXACT_SET',4,ARRAY['Inventory movements select policy','Inventory movements insert policy','Inventory movements update policy','Inventory movements delete policy']::text[]),
        ('public','support_tickets','REQUIRED',true,'EXACT_SET',4,ARRAY['Support tickets select policy','Support tickets insert policy','Support tickets update policy','Support tickets delete policy']::text[]),
        ('public','service_trials','REQUIRED',true,'EXACT_SET',5,ARRAY['Service trials select policy','Service trials insert policy','Service trials update policy','Service trials delete policy','Service trials service role policy']::text[]),
        ('public','payment_requests','REQUIRED',true,'EXACT_SET',3,ARRAY['Payment requests select policy','Payment requests insert policy','Payment requests service role policy']::text[]),
        ('public','payment_gateway_configs','REQUIRED',true,'EXACT_SET',2,ARRAY['Payment gateway configs select policy','Payment gateway configs service role policy']::text[]),
        ('public','service_pricing_catalog','REQUIRED',true,'EXACT_SET',2,ARRAY['Service pricing catalog select policy','Service pricing catalog service role policy']::text[]),
        ('public','website_lifecycle_audit_logs','REQUIRED',true,'EXACT_SET',2,ARRAY['Website lifecycle audit logs admin select policy','Website lifecycle audit logs service role policy']::text[]),
        ('amaas_internal','payment_review_authorizations','REQUIRED',true,'ZERO_POLICIES',0,ARRAY[]::text[]),
        ('public','business_module_records','OPTIONAL_IF_DEPLOYED',true,'EXACT_SET',4,ARRAY['Merchants view own business records','Merchants insert own business records','Merchants update own business records','Merchants delete own business records']::text[]),
        ('public','merchant_checkout_settings','OPTIONAL_IF_DEPLOYED',true,'EXACT_SET',4,ARRAY['Merchant checkout settings owner select','Merchant checkout settings owner insert','Merchant checkout settings owner update','Merchant checkout settings owner delete']::text[]),
        ('public','merchant_payment_gateway_secrets','OPTIONAL_IF_DEPLOYED',true,'ZERO_POLICIES',0,ARRAY[]::text[]),
        ('public','website_deletion_storage_cleanups','OPTIONAL_IF_DEPLOYED',true,'EXACT_SET',2,ARRAY['Website deletion storage cleanups admin select','Website deletion storage cleanups service role policy']::text[]),
        ('public','storage_deletion_reservations','OPTIONAL_IF_DEPLOYED',true,'EXACT_SET',1,ARRAY['Storage deletion reservations service role policy']::text[])
),
cat_tbl AS (
    SELECT n.nspname AS schema_name, c.relname AS table_name, c.oid AS rel_oid, c.relowner, c.relrowsecurity, c.relforcerowsecurity, c.relacl
    FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE c.relkind IN ('r', 'p') AND n.nspname IN ('public', 'storage', 'amaas_internal')
),
pol_rows AS (
    SELECT
        p.schemaname AS schema_name, p.tablename AS table_name, p.policyname::text AS policyname,
        p.permissive, p.cmd, p.roles,
        NULLIF(pg_catalog.btrim(pg_catalog.replace(pg_catalog.replace(pg_catalog.regexp_replace(pg_catalog.regexp_replace(pg_catalog.regexp_replace(pg_catalog.replace(COALESCE(p.qual, ''), E'\r', ''), '\s+', ' ', 'g'), '\mpublic\.', '', 'g'), '::text\M', '', 'g'), '( ', '('), ' )', ')')), '') AS norm_qual,
        NULLIF(pg_catalog.btrim(pg_catalog.replace(pg_catalog.replace(pg_catalog.regexp_replace(pg_catalog.regexp_replace(pg_catalog.regexp_replace(pg_catalog.replace(COALESCE(p.with_check, ''), E'\r', ''), '\s+', ' ', 'g'), '\mpublic\.', '', 'g'), '::text\M', '', 'g'), '( ', '('), ' )', ')')), '') AS norm_with_check,
        pg_catalog.count(*) OVER (PARTITION BY p.schemaname, p.tablename, p.policyname) AS name_occurrences
    FROM pg_catalog.pg_policies p
    WHERE p.schemaname IN ('public', 'storage', 'amaas_internal')
),
tbl_eval AS (
    SELECT
        COALESCE(et.schema_name, ct.schema_name) AS schema_name,
        COALESCE(et.table_name, ct.table_name) AS table_name,
        COALESCE(et.presence_tier, 'ADDITIONAL_CATALOG_TABLE') AS presence_tier,
        (ct.rel_oid IS NOT NULL) AS table_exists,
        ct.relrowsecurity,
        ct.relforcerowsecurity,
        et.require_no_force,
        COALESCE(et.baseline_kind, 'UNBASELINED') AS baseline_kind,
        et.expected_policy_count,
        et.expected_policy_names,
        (SELECT pg_catalog.count(*)::integer FROM pol_rows pr WHERE pr.schema_name = COALESCE(et.schema_name, ct.schema_name) AND pr.table_name = COALESCE(et.table_name, ct.table_name)) AS actual_pol_count,
        (SELECT pg_catalog.count(DISTINCT pr.policyname)::integer FROM pol_rows pr WHERE pr.schema_name = COALESCE(et.schema_name, ct.schema_name) AND pr.table_name = COALESCE(et.table_name, ct.table_name)) AS distinct_pol_count,
        COALESCE((SELECT pg_catalog.array_agg(pr.policyname) FROM pol_rows pr WHERE pr.schema_name = COALESCE(et.schema_name, ct.schema_name) AND pr.table_name = COALESCE(et.table_name, ct.table_name)), ARRAY[]::text[]) AS actual_names
    FROM exp_tbl et
    FULL OUTER JOIN cat_tbl ct ON ct.schema_name = et.schema_name AND ct.table_name = et.table_name
),
-- Domain 2: Exact Policy Specs (mirrors Query 3A + Query 4)
exp_pol_spec(schema_name, table_name, policyname, policy_class, expected_permissive, expected_cmd, expected_roles, expected_qual, expected_with_check) AS (
    VALUES
        ('public','website_blog_posts','Author Select Blog Posts','HARDENED','PERMISSIVE','SELECT',ARRAY['authenticated']::name[],'can_author_website_blog(website_id)',NULL::text),
        ('public','website_blog_posts','Admin Select Blog Posts','HARDENED','PERMISSIVE','SELECT',ARRAY['authenticated']::name[],'is_admin()',NULL::text),
        ('public','website_blog_posts','Public Select Published Blog Posts','LEGITIMATE_PUBLIC_READ','PERMISSIVE','SELECT',ARRAY['anon','authenticated']::name[],'((status = ''published'') AND is_website_publicly_live(website_id))',NULL::text),
        ('public','website_blog_posts','Author Insert Blog Posts','HARDENED','PERMISSIVE','INSERT',ARRAY['authenticated']::name[],NULL::text,'(can_author_website_blog(website_id) AND is_website_subscription_active(website_id))'),
        ('public','website_blog_posts','Author Update Blog Posts','HARDENED','PERMISSIVE','UPDATE',ARRAY['authenticated']::name[],'(can_author_website_blog(website_id) AND is_website_subscription_active(website_id))','(can_author_website_blog(website_id) AND is_website_subscription_active(website_id))'),
        ('public','website_blog_posts','Author Delete Blog Posts','HARDENED','PERMISSIVE','DELETE',ARRAY['authenticated']::name[],'(can_author_website_blog(website_id) AND is_website_subscription_active(website_id))',NULL::text),
        ('public','website_blog_posts','Service Role Full Access Blog Posts','SERVICE_ROLE','PERMISSIVE','ALL',ARRAY['service_role']::name[],'true','true'),
        ('public','website_blog_posts','Blog posts active sub delete policy','BLOG_BASELINE','PERMISSIVE','DELETE',ARRAY['authenticated']::name[],'(can_author_website_blog(website_id) AND is_website_subscription_active(website_id))',NULL::text),
        ('public','website_blog_posts','Blog posts active sub insert policy','BLOG_BASELINE','PERMISSIVE','INSERT',ARRAY['authenticated']::name[],NULL::text,'(can_author_website_blog(website_id) AND is_website_subscription_active(website_id))'),
        ('public','website_blog_posts','Blog posts active sub update policy','BLOG_BASELINE','PERMISSIVE','UPDATE',ARRAY['authenticated']::name[],'(can_author_website_blog(website_id) AND is_website_subscription_active(website_id))','(can_author_website_blog(website_id) AND is_website_subscription_active(website_id))'),
        ('public','website_blog_posts','Blog posts owner delete policy','BLOG_BASELINE','PERMISSIVE','DELETE',ARRAY['authenticated']::name[],'(EXISTS (SELECT 1 FROM subscribed_websites sw WHERE ((sw.id = website_blog_posts.website_id) AND ((sw.user_id = auth.uid()) OR ((sw.store_id IS NOT NULL) AND can_manage_store(sw.store_id)) OR is_admin()))))',NULL::text),
        ('public','website_blog_posts','Blog posts owner insert policy','BLOG_BASELINE','PERMISSIVE','INSERT',ARRAY['authenticated']::name[],NULL::text,'(((user_id = auth.uid()) OR is_admin()) AND (EXISTS (SELECT 1 FROM subscribed_websites sw WHERE ((sw.id = website_blog_posts.website_id) AND ((sw.user_id = auth.uid()) OR ((sw.store_id IS NOT NULL) AND can_manage_store(sw.store_id)) OR is_admin())))))'),
        ('public','website_blog_posts','Blog posts owner read policy','BLOG_BASELINE','PERMISSIVE','SELECT',ARRAY['authenticated']::name[],'((user_id = auth.uid()) OR ((store_id IS NOT NULL) AND can_access_store(store_id)) OR (EXISTS (SELECT 1 FROM subscribed_websites sw WHERE ((sw.id = website_blog_posts.website_id) AND ((sw.user_id = auth.uid()) OR ((sw.store_id IS NOT NULL) AND can_access_store(sw.store_id)))))) OR is_admin())',NULL::text),
        ('public','website_blog_posts','Blog posts owner select policy','BLOG_BASELINE','PERMISSIVE','SELECT',ARRAY['authenticated']::name[],'can_author_website_blog(website_id)',NULL::text),
        ('public','website_blog_posts','Blog posts owner update policy','BLOG_BASELINE','PERMISSIVE','UPDATE',ARRAY['authenticated']::name[],'(EXISTS (SELECT 1 FROM subscribed_websites sw WHERE ((sw.id = website_blog_posts.website_id) AND ((sw.user_id = auth.uid()) OR ((sw.store_id IS NOT NULL) AND can_manage_store(sw.store_id)) OR is_admin()))))','(EXISTS (SELECT 1 FROM subscribed_websites sw WHERE ((sw.id = website_blog_posts.website_id) AND ((sw.user_id = auth.uid()) OR ((sw.store_id IS NOT NULL) AND can_manage_store(sw.store_id)) OR is_admin()))))'),
        ('public','website_blog_posts','Blog posts public published read policy','BLOG_BASELINE_PUBLIC','PERMISSIVE','SELECT',ARRAY['anon','authenticated']::name[],'((status = ''published'') AND is_website_publicly_live(website_id))',NULL::text),
        ('public','website_blog_posts','Blog posts public published select policy','BLOG_BASELINE_PUBLIC','PERMISSIVE','SELECT',ARRAY['anon','authenticated']::name[],'((status = ''published'') AND is_website_subscription_active(website_id) AND (EXISTS (SELECT 1 FROM subscribed_websites sw WHERE ((sw.id = website_blog_posts.website_id) AND (sw.deployment_status = ''live'')))))',NULL::text),
        ('public','website_blog_posts','Blog posts service role policy','BLOG_BASELINE','PERMISSIVE','ALL',ARRAY['service_role']::name[],'true','true'),
        ('public','profiles','Profiles select policy','TENANT_AUTHENTICATED','PERMISSIVE','SELECT',ARRAY['authenticated']::name[],'((auth.uid() = id) OR is_admin())',NULL::text),
        ('public','profiles','Profiles insert policy','TENANT_AUTHENTICATED','PERMISSIVE','INSERT',ARRAY['authenticated']::name[],NULL::text,'((auth.uid() = id) AND ((role = ''merchant'') OR is_admin()))'),
        ('public','profiles','Profiles update policy','TENANT_AUTHENTICATED','PERMISSIVE','UPDATE',ARRAY['authenticated']::name[],'((auth.uid() = id) OR is_admin())','((auth.uid() = id) OR is_admin())'),
        ('public','profiles','Profiles delete policy','TENANT_AUTHENTICATED','PERMISSIVE','DELETE',ARRAY['authenticated']::name[],'is_admin()',NULL::text),
        ('public','stores','Stores select policy','TENANT_AUTHENTICATED','PERMISSIVE','SELECT',ARRAY['authenticated']::name[],'((auth.uid() = owner_id) OR can_access_store(id))',NULL::text),
        ('public','stores','Stores insert policy','TENANT_AUTHENTICATED','PERMISSIVE','INSERT',ARRAY['authenticated']::name[],NULL::text,'(auth.uid() = owner_id)'),
        ('public','stores','Stores update policy','TENANT_AUTHENTICATED','PERMISSIVE','UPDATE',ARRAY['authenticated']::name[],'((auth.uid() = owner_id) OR is_verified_platform_admin(auth.uid()))','((auth.uid() = owner_id) OR is_verified_platform_admin(auth.uid()))'),
        ('public','stores','Stores delete policy','TENANT_AUTHENTICATED','PERMISSIVE','DELETE',ARRAY['authenticated']::name[],'is_verified_platform_admin(auth.uid())',NULL::text),
        ('public','stores','Stores service role policy','SERVICE_ROLE','PERMISSIVE','ALL',ARRAY['service_role']::name[],'true','true'),
        ('public','store_members','Store members select policy','TENANT_AUTHENTICATED','PERMISSIVE','SELECT',ARRAY['authenticated']::name[],'(can_access_store(store_id) OR (user_id = auth.uid()) OR ((user_id IS NULL) AND (lower(email) = lower((SELECT profiles.email FROM profiles WHERE (profiles.id = auth.uid()))))))',NULL::text),
        ('public','store_members','Store members insert policy','TENANT_AUTHENTICATED','PERMISSIVE','INSERT',ARRAY['authenticated']::name[],NULL::text,'can_manage_store(store_id)'),
        ('public','store_members','Store members update policy','TENANT_AUTHENTICATED','PERMISSIVE','UPDATE',ARRAY['authenticated']::name[],'(can_manage_store(store_id) OR (user_id = auth.uid()) OR ((user_id IS NULL) AND (lower(email) = lower((SELECT profiles.email FROM profiles WHERE (profiles.id = auth.uid()))))))','(can_manage_store(store_id) OR (user_id = auth.uid()))'),
        ('public','store_members','Store members delete policy','TENANT_AUTHENTICATED','PERMISSIVE','DELETE',ARRAY['authenticated']::name[],'((EXISTS (SELECT 1 FROM stores s WHERE ((s.id = store_members.store_id) AND (s.owner_id = auth.uid())))) OR is_admin() OR (user_id = auth.uid()) OR (can_manage_store(store_id) AND (role = ''staff'')))',NULL::text),
        ('public','products','Products select policy','TENANT_AUTHENTICATED','PERMISSIVE','SELECT',ARRAY['authenticated']::name[],'can_access_store(store_id)',NULL::text),
        ('public','products','Products insert policy','TENANT_AUTHENTICATED','PERMISSIVE','INSERT',ARRAY['authenticated']::name[],NULL::text,'can_manage_store(store_id)'),
        ('public','products','Products update policy','TENANT_AUTHENTICATED','PERMISSIVE','UPDATE',ARRAY['authenticated']::name[],'can_manage_store(store_id)','can_manage_store(store_id)'),
        ('public','products','Products delete policy','TENANT_AUTHENTICATED','PERMISSIVE','DELETE',ARRAY['authenticated']::name[],'can_manage_store(store_id)',NULL::text),
        ('public','products','Products service role policy','SERVICE_ROLE','PERMISSIVE','ALL',ARRAY['service_role']::name[],'true','true'),
        ('public','orders','Orders select policy','TENANT_AUTHENTICATED','PERMISSIVE','SELECT',ARRAY['authenticated']::name[],'can_access_store(store_id)',NULL::text),
        ('public','orders','Orders insert policy','TENANT_AUTHENTICATED','PERMISSIVE','INSERT',ARRAY['authenticated']::name[],NULL::text,'can_access_store(store_id)'),
        ('public','orders','Orders update policy','TENANT_AUTHENTICATED','PERMISSIVE','UPDATE',ARRAY['authenticated']::name[],'can_manage_store(store_id)','can_manage_store(store_id)'),
        ('public','orders','Orders delete policy','TENANT_AUTHENTICATED','PERMISSIVE','DELETE',ARRAY['authenticated']::name[],'can_manage_store(store_id)',NULL::text),
        ('public','customers','Customers select policy','TENANT_AUTHENTICATED','PERMISSIVE','SELECT',ARRAY['authenticated']::name[],'can_access_store(store_id)',NULL::text),
        ('public','customers','Customers insert policy','TENANT_AUTHENTICATED','PERMISSIVE','INSERT',ARRAY['authenticated']::name[],NULL::text,'can_manage_store(store_id)'),
        ('public','customers','Customers update policy','TENANT_AUTHENTICATED','PERMISSIVE','UPDATE',ARRAY['authenticated']::name[],'can_manage_store(store_id)','can_manage_store(store_id)'),
        ('public','customers','Customers delete policy','TENANT_AUTHENTICATED','PERMISSIVE','DELETE',ARRAY['authenticated']::name[],'can_manage_store(store_id)',NULL::text),
        ('public','inventory_movements','Inventory movements select policy','TENANT_AUTHENTICATED','PERMISSIVE','SELECT',ARRAY['authenticated']::name[],'can_access_store(store_id)',NULL::text),
        ('public','inventory_movements','Inventory movements insert policy','TENANT_AUTHENTICATED','PERMISSIVE','INSERT',ARRAY['authenticated']::name[],NULL::text,'can_manage_store(store_id)'),
        ('public','inventory_movements','Inventory movements update policy','TENANT_AUTHENTICATED','PERMISSIVE','UPDATE',ARRAY['authenticated']::name[],'can_manage_store(store_id)','can_manage_store(store_id)'),
        ('public','inventory_movements','Inventory movements delete policy','TENANT_AUTHENTICATED','PERMISSIVE','DELETE',ARRAY['authenticated']::name[],'(is_admin() OR (EXISTS (SELECT 1 FROM stores s WHERE ((s.id = inventory_movements.store_id) AND (s.owner_id = auth.uid())))))',NULL::text),
        ('public','support_tickets','Support tickets select policy','TENANT_AUTHENTICATED','PERMISSIVE','SELECT',ARRAY['authenticated']::name[],'((auth.uid() = user_id) OR is_admin())',NULL::text),
        ('public','support_tickets','Support tickets insert policy','TENANT_AUTHENTICATED','PERMISSIVE','INSERT',ARRAY['authenticated']::name[],NULL::text,'(auth.uid() = user_id)'),
        ('public','support_tickets','Support tickets update policy','TENANT_AUTHENTICATED','PERMISSIVE','UPDATE',ARRAY['authenticated']::name[],'((auth.uid() = user_id) OR is_admin())','((auth.uid() = user_id) OR is_admin())'),
        ('public','support_tickets','Support tickets delete policy','TENANT_AUTHENTICATED','PERMISSIVE','DELETE',ARRAY['authenticated']::name[],'is_admin()',NULL::text),
        ('public','subscribed_websites','Subscribed websites select policy','TENANT_AUTHENTICATED','PERMISSIVE','SELECT',ARRAY['authenticated']::name[],'((auth.uid() = user_id) OR is_admin() OR ((store_id IS NOT NULL) AND can_access_store(store_id)))',NULL::text),
        ('public','subscribed_websites','Subscribed websites insert policy','TENANT_AUTHENTICATED','PERMISSIVE','INSERT',ARRAY['authenticated']::name[],NULL::text,'(((auth.uid() = user_id) AND ((store_id IS NULL) OR can_manage_store(store_id)) AND (COALESCE(payment_status, ''pending'') = ANY (ARRAY[''pending'', ''pending_review''])) AND (COALESCE(deployment_status, ''deploying'') = ANY (ARRAY[''deploying'', ''ready'', ''provisioning'', ''draft'', ''failed'']))) OR is_admin())'),
        ('public','subscribed_websites','Subscribed websites update policy','TENANT_AUTHENTICATED','PERMISSIVE','UPDATE',ARRAY['authenticated']::name[],'((auth.uid() = user_id) OR is_admin() OR ((store_id IS NOT NULL) AND can_manage_store(store_id)))','((auth.uid() = user_id) OR is_admin() OR ((store_id IS NOT NULL) AND can_manage_store(store_id)))'),
        ('public','subscribed_websites','Subscribed websites delete policy','TENANT_AUTHENTICATED','PERMISSIVE','DELETE',ARRAY['authenticated']::name[],'is_admin()',NULL::text),
        ('public','subscribed_websites','Subscribed websites service role policy','SERVICE_ROLE','PERMISSIVE','ALL',ARRAY['service_role']::name[],'true','true'),
        ('public','payment_requests','Payment requests select policy','TENANT_AUTHENTICATED','PERMISSIVE','SELECT',ARRAY['authenticated']::name[],'((auth.uid() = user_id) OR is_verified_platform_admin(auth.uid()))',NULL::text),
        ('public','payment_requests','Payment requests insert policy','TENANT_AUTHENTICATED','PERMISSIVE','INSERT',ARRAY['authenticated']::name[],NULL::text,'((auth.uid() = user_id) AND (status = ''pending'') AND (reviewed_by IS NULL) AND (reviewed_at IS NULL) AND (admin_notes IS NULL) AND can_submit_payment_request(user_id, store_id, service_type, service_id, status))'),
        ('public','payment_requests','Payment requests service role policy','SERVICE_ROLE','PERMISSIVE','ALL',ARRAY['service_role']::name[],'true','true'),
        ('public','payment_gateway_configs','Payment gateway configs select policy','AUTHENTICATED_CONFIG_READ','PERMISSIVE','SELECT',ARRAY['authenticated']::name[],'true',NULL::text),
        ('public','payment_gateway_configs','Payment gateway configs service role policy','SERVICE_ROLE','PERMISSIVE','ALL',ARRAY['service_role']::name[],'true','true'),
        ('public','service_pricing_catalog','Service pricing catalog select policy','AUTHENTICATED_CONFIG_READ','PERMISSIVE','SELECT',ARRAY['authenticated']::name[],'((is_active = true) OR is_verified_platform_admin(auth.uid()))',NULL::text),
        ('public','service_pricing_catalog','Service pricing catalog service role policy','SERVICE_ROLE','PERMISSIVE','ALL',ARRAY['service_role']::name[],'true','true'),
        ('public','website_lifecycle_audit_logs','Website lifecycle audit logs admin select policy','ADMIN_ONLY','PERMISSIVE','SELECT',ARRAY['authenticated']::name[],'is_verified_platform_admin(auth.uid())',NULL::text),
        ('public','website_lifecycle_audit_logs','Website lifecycle audit logs service role policy','SERVICE_ROLE','PERMISSIVE','ALL',ARRAY['service_role']::name[],'true','true'),
        ('public','service_trials','Service trials select policy','TENANT_AUTHENTICATED','PERMISSIVE','SELECT',ARRAY['authenticated']::name[],'((auth.uid() = user_id) OR is_admin())',NULL::text),
        ('public','service_trials','Service trials insert policy','TENANT_AUTHENTICATED','PERMISSIVE','INSERT',ARRAY['authenticated']::name[],NULL::text,'((auth.uid() = user_id) AND (service_category = ANY (ARRAY[''dashboard'', ''ai_automation'', ''landing_pages''])) AND ((store_id IS NULL) OR can_access_store(store_id)) AND (expires_at <= (now() + ''7 days 00:05:00''::interval)))'),
        ('public','service_trials','Service trials update policy','TENANT_AUTHENTICATED','PERMISSIVE','UPDATE',ARRAY['authenticated']::name[],'((auth.uid() = user_id) OR is_admin())','((auth.uid() = user_id) OR is_admin())'),
        ('public','service_trials','Service trials delete policy','TENANT_AUTHENTICATED','PERMISSIVE','DELETE',ARRAY['authenticated']::name[],'is_admin()',NULL::text),
        ('public','service_trials','Service trials service role policy','SERVICE_ROLE','PERMISSIVE','ALL',ARRAY['service_role']::name[],'true','true'),
        ('storage','objects','Website assets public read','LEGITIMATE_PUBLIC_READ','PERMISSIVE','SELECT',ARRAY['public']::name[],'(bucket_id = ''website-assets'')',NULL::text),
        ('storage','objects','Website assets owner insert','STORAGE_OWNER_WRITE','PERMISSIVE','INSERT',ARRAY['authenticated']::name[],NULL::text,'((bucket_id = ''website-assets'') AND (auth.uid() IS NOT NULL) AND (COALESCE(name, '''') <> '''') AND ("left"(name, 1) <> ''/'') AND (POSITION((''..'') IN (name)) = 0) AND (POSITION((''\'') IN (name)) = 0) AND (split_part(name, ''/'', 1) = (auth.uid())) AND (NULLIF(btrim(split_part(name, ''/'', 2)), '''') IS NOT NULL))'),
        ('storage','objects','Website assets owner update','STORAGE_OWNER_WRITE','PERMISSIVE','UPDATE',ARRAY['authenticated']::name[],'((bucket_id = ''website-assets'') AND (auth.uid() IS NOT NULL) AND (split_part(ltrim(COALESCE(name, ''''), ''/''), ''/'', 1) = (auth.uid())))','((bucket_id = ''website-assets'') AND (auth.uid() IS NOT NULL) AND (COALESCE(name, '''') <> '''') AND ("left"(name, 1) <> ''/'') AND (POSITION((''..'') IN (name)) = 0) AND (POSITION((''\'') IN (name)) = 0) AND (split_part(name, ''/'', 1) = (auth.uid())) AND (NULLIF(btrim(split_part(name, ''/'', 2)), '''') IS NOT NULL))'),
        ('storage','objects','Website assets owner delete','STORAGE_OWNER_WRITE','PERMISSIVE','DELETE',ARRAY['authenticated']::name[],'((bucket_id = ''website-assets'') AND (auth.uid() IS NOT NULL) AND ((split_part(ltrim(COALESCE(name, ''''), ''/''), ''/'', 1) = (auth.uid())) OR is_verified_platform_admin(auth.uid())))',NULL::text),
        ('public','business_module_records','Merchants view own business records','TENANT_AUTHENTICATED','PERMISSIVE','SELECT',ARRAY['authenticated']::name[],'(EXISTS (SELECT 1 FROM subscribed_websites sw WHERE ((sw.id = business_module_records.website_id) AND (sw.store_id = business_module_records.store_id) AND ((sw.user_id = auth.uid()) OR can_access_store(business_module_records.store_id)))))',NULL::text),
        ('public','business_module_records','Merchants insert own business records','TENANT_AUTHENTICATED','PERMISSIVE','INSERT',ARRAY['authenticated']::name[],NULL::text,'(EXISTS (SELECT 1 FROM subscribed_websites sw WHERE ((sw.id = business_module_records.website_id) AND (sw.store_id = business_module_records.store_id) AND ((sw.user_id = auth.uid()) OR can_manage_store(business_module_records.store_id)))))'),
        ('public','business_module_records','Merchants update own business records','TENANT_AUTHENTICATED','PERMISSIVE','UPDATE',ARRAY['authenticated']::name[],'(EXISTS (SELECT 1 FROM subscribed_websites sw WHERE ((sw.id = business_module_records.website_id) AND (sw.store_id = business_module_records.store_id) AND ((sw.user_id = auth.uid()) OR can_manage_store(business_module_records.store_id)))))','(EXISTS (SELECT 1 FROM subscribed_websites sw WHERE ((sw.id = business_module_records.website_id) AND (sw.store_id = business_module_records.store_id) AND ((sw.user_id = auth.uid()) OR can_manage_store(business_module_records.store_id)))))'),
        ('public','business_module_records','Merchants delete own business records','TENANT_AUTHENTICATED','PERMISSIVE','DELETE',ARRAY['authenticated']::name[],'(EXISTS (SELECT 1 FROM subscribed_websites sw WHERE ((sw.id = business_module_records.website_id) AND (sw.store_id = business_module_records.store_id) AND ((sw.user_id = auth.uid()) OR can_manage_store(business_module_records.store_id)))))',NULL::text),
        ('public','merchant_checkout_settings','Merchant checkout settings owner select','TENANT_AUTHENTICATED','PERMISSIVE','SELECT',ARRAY['authenticated']::name[],'can_author_website_blog(website_id)',NULL::text),
        ('public','merchant_checkout_settings','Merchant checkout settings owner insert','TENANT_AUTHENTICATED','PERMISSIVE','INSERT',ARRAY['authenticated']::name[],NULL::text,'can_author_website_blog(website_id)'),
        ('public','merchant_checkout_settings','Merchant checkout settings owner update','TENANT_AUTHENTICATED','PERMISSIVE','UPDATE',ARRAY['authenticated']::name[],'can_author_website_blog(website_id)','can_author_website_blog(website_id)'),
        ('public','merchant_checkout_settings','Merchant checkout settings owner delete','TENANT_AUTHENTICATED','PERMISSIVE','DELETE',ARRAY['authenticated']::name[],'can_author_website_blog(website_id)',NULL::text),
        ('public','website_deletion_storage_cleanups','Website deletion storage cleanups admin select','ADMIN_ONLY','PERMISSIVE','SELECT',ARRAY['authenticated']::name[],'is_verified_platform_admin(auth.uid())',NULL::text),
        ('public','website_deletion_storage_cleanups','Website deletion storage cleanups service role policy','SERVICE_ROLE','PERMISSIVE','ALL',ARRAY['service_role']::name[],'true','true'),
        ('public','storage_deletion_reservations','Storage deletion reservations service role policy','SERVICE_ROLE','PERMISSIVE','ALL',ARRAY['service_role']::name[],'true','true')
),
pol_eval AS (
    SELECT
        pr.schema_name, pr.table_name, pr.policyname,
        eps.policy_class,
        (et.table_name IS NOT NULL) AS is_baselined_table,
        (
            eps.policyname IS NOT NULL AND pr.name_occurrences = 1
            AND pr.permissive = eps.expected_permissive AND pr.cmd IS NOT DISTINCT FROM eps.expected_cmd
            AND pr.roles IS NOT DISTINCT FROM eps.expected_roles AND pr.norm_qual IS NOT DISTINCT FROM eps.expected_qual
            AND pr.norm_with_check IS NOT DISTINCT FROM eps.expected_with_check
        ) AS exact_match,
        ('public'::name = ANY(pr.roles)) AS has_pub,
        ('anon'::name = ANY(pr.roles)) AS has_anon,
        ('authenticated'::name = ANY(pr.roles)) AS has_auth,
        pr.cmd, pr.norm_qual, pr.norm_with_check
    FROM pol_rows pr
    LEFT JOIN exp_pol_spec eps ON eps.schema_name = pr.schema_name AND eps.table_name = pr.table_name AND eps.policyname = pr.policyname
    LEFT JOIN exp_tbl et ON et.schema_name = pr.schema_name AND et.table_name = pr.table_name
),
-- Domain 3: ACLs (mirrors Query 6 & Query 7)
acl_specs(schema_name, table_name, presence_tier, require_explicit_relacl, expected_anon_privs, expected_auth_table_privs, require_col_grants) AS (
    VALUES
        ('public','website_blog_posts','REQUIRED',true,ARRAY['SELECT']::text[],ARRAY['DELETE','INSERT','SELECT','UPDATE']::text[],false),
        ('public','subscribed_websites','REQUIRED',true,ARRAY[]::text[],ARRAY['SELECT']::text[],true),
        ('public','profiles','REQUIRED',true,ARRAY[]::text[],ARRAY['DELETE','INSERT','SELECT','UPDATE']::text[],false),
        ('public','stores','REQUIRED',true,ARRAY[]::text[],ARRAY['INSERT','SELECT','UPDATE']::text[],false),
        ('public','store_members','REQUIRED',true,ARRAY[]::text[],ARRAY['DELETE','INSERT','SELECT','UPDATE']::text[],false),
        ('public','products','REQUIRED',true,ARRAY[]::text[],ARRAY['DELETE','INSERT','SELECT','UPDATE']::text[],false),
        ('public','orders','REQUIRED',true,ARRAY[]::text[],ARRAY['DELETE','INSERT','SELECT','UPDATE']::text[],false),
        ('public','customers','REQUIRED',true,ARRAY[]::text[],ARRAY['DELETE','INSERT','SELECT','UPDATE']::text[],false),
        ('public','inventory_movements','REQUIRED',true,ARRAY[]::text[],ARRAY['DELETE','INSERT','SELECT','UPDATE']::text[],false),
        ('public','support_tickets','REQUIRED',true,ARRAY[]::text[],ARRAY['INSERT','SELECT','UPDATE']::text[],false),
        ('public','service_trials','REQUIRED',true,ARRAY[]::text[],ARRAY['INSERT','SELECT','UPDATE']::text[],false),
        ('public','payment_requests','REQUIRED',true,ARRAY[]::text[],ARRAY['INSERT','SELECT']::text[],false),
        ('public','payment_gateway_configs','REQUIRED',true,ARRAY[]::text[],ARRAY['SELECT']::text[],false),
        ('public','service_pricing_catalog','REQUIRED',true,ARRAY[]::text[],ARRAY['SELECT']::text[],false),
        ('public','website_lifecycle_audit_logs','REQUIRED',true,ARRAY[]::text[],ARRAY['SELECT']::text[],false),
        ('amaas_internal','payment_review_authorizations','REQUIRED',false,ARRAY[]::text[],ARRAY[]::text[],false),
        ('storage','objects','REQUIRED',false,NULL::text[],NULL::text[],false),
        ('storage','buckets','REQUIRED',false,NULL::text[],NULL::text[],false),
        ('public','business_module_records','OPTIONAL_IF_DEPLOYED',true,ARRAY[]::text[],ARRAY['DELETE','INSERT','SELECT','UPDATE']::text[],false),
        ('public','merchant_checkout_settings','OPTIONAL_IF_DEPLOYED',true,ARRAY[]::text[],ARRAY['DELETE','INSERT','SELECT','UPDATE']::text[],false),
        ('public','merchant_payment_gateway_secrets','OPTIONAL_IF_DEPLOYED',false,ARRAY[]::text[],ARRAY[]::text[],false),
        ('public','website_deletion_storage_cleanups','OPTIONAL_IF_DEPLOYED',true,ARRAY[]::text[],ARRAY['SELECT']::text[],false),
        ('public','storage_deletion_reservations','OPTIONAL_IF_DEPLOYED',false,ARRAY[]::text[],ARRAY[]::text[],false)
),
rel_acl_m AS (
    SELECT
        ct.schema_name, ct.table_name, ct.rel_oid, (ct.relacl IS NULL) AS relacl_is_null,
        COALESCE(pg_catalog.bool_or(x.grantee = 0), false) AS has_pub,
        COALESCE(pg_catalog.bool_or(x.is_grantable AND x.grantee <> ct.relowner), false) AS has_grant_opt,
        COALESCE(pg_catalog.bool_or(x.grantor <> ct.relowner AND NOT COALESCE((SELECT rolsuper FROM pg_catalog.pg_roles gr WHERE gr.oid = x.grantor), false) AND COALESCE(pg_catalog.pg_get_userbyid(x.grantor), '') NOT IN ('postgres','supabase_admin','supabase_storage_admin')), false) AS bad_grantor,
        COALESCE(pg_catalog.array_agg(DISTINCT x.privilege_type ORDER BY x.privilege_type) FILTER (WHERE r.rolname = 'anon'), ARRAY[]::text[]) AS anon_privs,
        COALESCE(pg_catalog.array_agg(DISTINCT x.privilege_type ORDER BY x.privilege_type) FILTER (WHERE r.rolname = 'authenticated'), ARRAY[]::text[]) AS auth_privs,
        COALESCE(pg_catalog.bool_or(x.grantee <> 0 AND x.grantee <> ct.relowner AND COALESCE(r.rolname, '') NOT IN ('postgres','supabase_admin','supabase_storage_admin','anon','authenticated','service_role')), false) AS bad_grantee
    FROM cat_tbl ct
    LEFT JOIN LATERAL pg_catalog.aclexplode(COALESCE(ct.relacl, pg_catalog.acldefault('r', ct.relowner))) x ON true
    LEFT JOIN pg_catalog.pg_roles r ON r.oid = x.grantee
    GROUP BY ct.schema_name, ct.table_name, ct.rel_oid, ct.relowner, (ct.relacl IS NULL)
),
col_acl_m AS (
    SELECT
        a.attrelid AS rel_oid,
        pg_catalog.count(DISTINCT a.attname)::integer AS col_acl_cnt,
        COALESCE(pg_catalog.bool_or(x.grantee = 0 OR r.rolname = 'anon'), false) AS col_bad_pub_anon,
        COALESCE(pg_catalog.bool_or(x.is_grantable AND x.grantee <> c.relowner), false) AS col_grant_opt,
        COALESCE(pg_catalog.bool_or(x.grantor <> c.relowner AND NOT COALESCE((SELECT rolsuper FROM pg_catalog.pg_roles gr WHERE gr.oid = x.grantor), false) AND COALESCE(pg_catalog.pg_get_userbyid(x.grantor), '') NOT IN ('postgres','supabase_admin','supabase_storage_admin')), false) AS col_bad_grantor,
        COALESCE(pg_catalog.bool_or(x.grantee <> 0 AND x.grantee <> c.relowner AND COALESCE(r.rolname, '') NOT IN ('postgres','supabase_admin','supabase_storage_admin','authenticated','service_role')), false) AS col_bad_grantee,
        COALESCE(pg_catalog.array_agg(DISTINCT (a.attname::text COLLATE "C") ORDER BY (a.attname::text COLLATE "C")) FILTER (WHERE r.rolname = 'authenticated' AND x.privilege_type = 'INSERT'), ARRAY[]::text[]) AS ins_cols,
        COALESCE(pg_catalog.array_agg(DISTINCT (a.attname::text COLLATE "C") ORDER BY (a.attname::text COLLATE "C")) FILTER (WHERE r.rolname = 'authenticated' AND x.privilege_type = 'UPDATE'), ARRAY[]::text[]) AS upd_cols
    FROM pg_catalog.pg_attribute a
    JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    CROSS JOIN LATERAL pg_catalog.aclexplode(a.attacl) x
    LEFT JOIN pg_catalog.pg_roles r ON r.oid = x.grantee
    WHERE n.nspname IN ('public','storage','amaas_internal') AND c.relkind IN ('r','p') AND a.attnum > 0 AND NOT a.attisdropped AND a.attacl IS NOT NULL
    GROUP BY a.attrelid
),
acl_combined AS (
    SELECT
        COALESCE(s.schema_name, r.schema_name) AS schema_name,
        COALESCE(s.table_name, r.table_name) AS table_name,
        s.table_name IS NULL AS unbaselined,
        s.presence_tier,
        r.rel_oid IS NOT NULL AS tbl_exists,
        (
            (r.rel_oid IS NULL AND s.presence_tier = 'REQUIRED')
            OR COALESCE(r.has_pub, false) OR COALESCE(r.has_grant_opt, false) OR COALESCE(r.bad_grantor, false) OR COALESCE(r.bad_grantee, false)
            OR COALESCE(cm.col_bad_pub_anon, false) OR COALESCE(cm.col_grant_opt, false) OR COALESCE(cm.col_bad_grantor, false) OR COALESCE(cm.col_bad_grantee, false)
            OR (r.schema_name = 'storage' AND (r.auth_privs && ARRAY['TRUNCATE','REFERENCES','TRIGGER']::text[] OR r.anon_privs && ARRAY['INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']::text[]))
            OR (r.rel_oid IS NOT NULL AND s.table_name IS NOT NULL AND (
                (s.require_explicit_relacl AND r.relacl_is_null)
                OR (s.expected_anon_privs IS NOT NULL AND r.anon_privs IS DISTINCT FROM s.expected_anon_privs)
                OR (s.expected_auth_table_privs IS NOT NULL AND r.auth_privs IS DISTINCT FROM s.expected_auth_table_privs)
                OR (s.schema_name = 'public' AND s.table_name = 'subscribed_websites' AND (
                    COALESCE(cm.col_acl_cnt, 0) = 0
                    OR NOT (COALESCE(cm.ins_cols, ARRAY[]::text[]) @> ARRAY['id','user_id','subdomain','plan_tier','monthly_fee']::text[])
                    OR COALESCE(cm.ins_cols, ARRAY[]::text[]) && ARRAY['payment_status','deployment_status','current_period_end','grace_period_end','next_billing_date','custom_domain','activated_at','cancelled_at']::text[]
                    OR COALESCE(cm.upd_cols, ARRAY[]::text[]) IS DISTINCT FROM ARRAY['business_name','config','niche','template_id','template_name']::text[]
                ))
            ))
        ) AS is_fail,
        (
            (r.rel_oid IS NULL AND s.presence_tier = 'OPTIONAL_IF_DEPLOYED')
            OR (r.rel_oid IS NOT NULL AND s.table_name IS NULL)
            OR (r.rel_oid IS NOT NULL AND s.table_name IS NOT NULL AND NOT s.require_col_grants AND COALESCE(cm.col_acl_cnt, 0) > 0)
        ) AS is_incomplete
    FROM acl_specs s
    FULL OUTER JOIN rel_acl_m r ON r.schema_name = s.schema_name AND r.table_name = s.table_name
    LEFT JOIN col_acl_m cm ON cm.rel_oid = r.rel_oid
),
-- Domain 4: Functions (mirrors Query 8)
exp_fn(schema_name, fn_name, arg_types, presence_tier, expect_secdef, expected_vol, acl_tier) AS (
    VALUES
        ('public','is_admin','','REQUIRED',true,'STABLE','AUTH_SERVICE'),
        ('public','is_verified_platform_admin','uuid','REQUIRED',true,'STABLE','AUTH_SERVICE'),
        ('public','can_access_store','uuid','REQUIRED',true,'STABLE','AUTH_SERVICE'),
        ('public','can_manage_store','uuid','REQUIRED',true,'STABLE','AUTH_SERVICE'),
        ('public','can_author_website_blog','uuid','REQUIRED',true,'STABLE','BLOG_HELPER_4'),
        ('public','is_website_subscription_active','uuid','REQUIRED',true,'STABLE','BLOG_HELPER_4'),
        ('public','is_website_publicly_live','uuid','REQUIRED',true,'STABLE','BLOG_HELPER_4'),
        ('public','handle_new_user','','REQUIRED',true,'VOLATILE','SERVICE_ONLY'),
        ('public','protect_profile_role','','REQUIRED',true,'VOLATILE','SERVICE_ONLY'),
        ('public','protect_profile_role_insert','','REQUIRED',true,'VOLATILE','SERVICE_ONLY'),
        ('public','protect_store_membership','','REQUIRED',true,'VOLATILE','SERVICE_ONLY'),
        ('public','protect_store_ownership','','REQUIRED',true,'VOLATILE','SERVICE_ONLY'),
        ('public','protect_tenant_store_id','','REQUIRED',true,'VOLATILE','SERVICE_ONLY'),
        ('public','protect_user_ownership','','REQUIRED',true,'VOLATILE','SERVICE_ONLY'),
        ('public','protect_subscribed_website_security','','REQUIRED',true,'VOLATILE','SERVICE_ONLY'),
        ('public','validate_product_website_scope','','REQUIRED',true,'VOLATILE','SERVICE_ONLY'),
        ('public','protect_payment_request_integrity','','REQUIRED',false,'VOLATILE','SERVICE_ONLY'),
        ('public','block_payment_requests_truncate','','REQUIRED',false,'VOLATILE','SERVICE_ONLY'),
        ('public','validate_payment_request_pricing_and_method','','REQUIRED',true,'VOLATILE','SERVICE_ONLY'),
        ('public','protect_service_trial_invariants','','REQUIRED',true,'VOLATILE','SERVICE_ONLY'),
        ('public','protect_website_lifecycle_audit_logs','','REQUIRED',true,'VOLATILE','SERVICE_ONLY'),
        ('public','block_website_lifecycle_audit_logs_truncate','','REQUIRED',true,'VOLATILE','SERVICE_ONLY'),
        ('public','check_subdomain_availability','text','REQUIRED',true,'VOLATILE','PUBLIC_RPC'),
        ('public','get_published_website_by_subdomain','text','REQUIRED',true,'STABLE','PUBLIC_RPC'),
        ('public','publish_client_website','uuid','REQUIRED',true,'VOLATILE','AUTH_SERVICE'),
        ('public','unpublish_client_website','uuid','REQUIRED',true,'VOLATILE','AUTH_SERVICE'),
        ('public','cancel_client_website_subscription','uuid','REQUIRED',true,'VOLATILE','AUTH_SERVICE'),
        ('public','activate_service_trial','text, text, text, uuid','REQUIRED',true,'VOLATILE','AUTH_SERVICE'),
        ('public','can_submit_payment_request','uuid, uuid, text, text, text','REQUIRED',true,'STABLE','AUTH_SERVICE'),
        ('public','admin_approve_payment_request','uuid, text','REQUIRED',true,'VOLATILE','AUTH_SERVICE'),
        ('public','admin_reject_payment_request','uuid, text','REQUIRED',true,'VOLATILE','AUTH_SERVICE'),
        ('public','admin_delete_subscribed_website','uuid','REQUIRED',NULL,'VOLATILE','AUTH_OR_DISABLED'),
        ('public','admin_update_payment_gateway_config','text, boolean, text, text, text, text, text, text','REQUIRED',true,'VOLATILE','AUTH_SERVICE'),
        ('public','admin_update_website_lifecycle','uuid, text, text','REQUIRED',true,'VOLATILE','AUTH_SERVICE'),
        ('public','is_authorized_admin_email','text','OPTIONAL_IF_DEPLOYED',true,'IMMUTABLE','AUTH_SERVICE'),
        ('public','is_verified_aal2_platform_admin','uuid','OPTIONAL_IF_DEPLOYED',true,'STABLE','AUTH_SERVICE'),
        ('public','admin_permanently_delete_website','uuid, uuid, text, text','OPTIONAL_IF_DEPLOYED',false,'VOLATILE','SERVICE_ONLY'),
        ('public','guard_reserved_storage_paths','','OPTIONAL_IF_DEPLOYED',true,'VOLATILE','SERVICE_ONLY'),
        ('public','fn_goamaas_business_module_records_updated_at','','OPTIONAL_IF_DEPLOYED',false,'VOLATILE','INVOKER_TRIGGER')
),
cat_fn AS (
    SELECT
        p.oid, n.nspname AS schema_name, p.proname AS fn_name, pg_catalog.oidvectortypes(p.proargtypes) AS arg_types,
        pg_catalog.pg_get_userbyid(p.proowner) AS owner_name, l.lanname AS lang_name,
        CASE p.provolatile WHEN 'i' THEN 'IMMUTABLE' WHEN 's' THEN 'STABLE' WHEN 'v' THEN 'VOLATILE' ELSE p.provolatile::text END AS volatility,
        p.prosecdef, p.proargnames, (p.proacl IS NULL) AS proacl_is_null,
        EXISTS (SELECT 1 FROM pg_catalog.unnest(COALESCE(p.proconfig, ARRAY[]::text[])) cfg WHERE cfg = 'search_path=pg_catalog, public, pg_temp') AS strict_sp,
        pg_catalog.btrim(pg_catalog.regexp_replace(pg_catalog.replace(COALESCE(p.prosrc, ''), E'\r', ''), '\s+', ' ', 'g')) AS norm_prosrc
    FROM pg_catalog.pg_proc p
    JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
    JOIN pg_catalog.pg_language l ON l.oid = p.prolang
    WHERE n.nspname IN ('public','amaas_internal') AND p.prokind IN ('f','p')
      AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_depend extd WHERE extd.classid = 'pg_proc'::regclass AND extd.objid = p.oid AND extd.deptype = 'e')
),
fn_acl_m AS (
    SELECT
        cf.*,
        COALESCE(pg_catalog.array_agg(pg_catalog.format('%s:%s:%s%s', CASE WHEN x.grantee = 0 THEN 'PUBLIC' ELSE COALESCE(r.rolname, x.grantee::text) END, x.privilege_type, pg_catalog.pg_get_userbyid(x.grantor), CASE WHEN x.is_grantable THEN ':GRANTABLE' ELSE '' END) ORDER BY CASE WHEN x.grantee = 0 THEN 'PUBLIC' ELSE COALESCE(r.rolname, x.grantee::text) END COLLATE "C", x.privilege_type COLLATE "C"), ARRAY[]::text[]) AS acl_grants,
        COALESCE(pg_catalog.bool_or(x.grantee = 0), false) AS has_pub,
        COALESCE(pg_catalog.bool_or(r.rolname = 'anon'), false) AS has_anon,
        COALESCE(pg_catalog.bool_or(r.rolname = 'authenticated'), false) AS has_auth,
        COALESCE(pg_catalog.bool_or(x.is_grantable), false) AS has_grant_opt,
        COALESCE(pg_catalog.bool_or(x.grantor <> (SELECT p2.proowner FROM pg_catalog.pg_proc p2 WHERE p2.oid = cf.oid) AND COALESCE(pg_catalog.pg_get_userbyid(x.grantor), '') <> 'postgres'), false) AS bad_grantor
    FROM cat_fn cf
    LEFT JOIN LATERAL pg_catalog.aclexplode(COALESCE((SELECT p2.proacl FROM pg_catalog.pg_proc p2 WHERE p2.oid = cf.oid), pg_catalog.acldefault('f', (SELECT p2.proowner FROM pg_catalog.pg_proc p2 WHERE p2.oid = cf.oid)))) x ON true
    LEFT JOIN pg_catalog.pg_roles r ON r.oid = x.grantee
    GROUP BY cf.oid, cf.schema_name, cf.fn_name, cf.arg_types, cf.owner_name, cf.lang_name, cf.volatility, cf.prosecdef, cf.proargnames, cf.proacl_is_null, cf.strict_sp, cf.norm_prosrc
),
fn_eval AS (
    SELECT
        COALESCE(ef.presence_tier, 'ADDITIONAL_CATALOG_FUNCTION') AS presence_tier,
        (fa.oid IS NOT NULL) AS fn_exists,
        fa.*,
        ef.expect_secdef,
        ef.expected_vol,
        ef.acl_tier,
        (fa.fn_name = 'can_author_website_blog' AND fa.lang_name = 'plpgsql' AND fa.norm_prosrc = 'DECLARE v_uid UUID; v_site RECORD; BEGIN v_uid := auth.uid(); IF v_uid IS NULL OR p_website_id IS NULL THEN RETURN FALSE; END IF; SELECT id, user_id, store_id INTO v_site FROM public.subscribed_websites WHERE id = p_website_id LIMIT 1; IF NOT FOUND THEN RETURN FALSE; END IF; IF v_site.user_id IS NOT NULL AND v_site.user_id = v_uid THEN RETURN TRUE; END IF; IF v_site.store_id IS NOT NULL THEN IF EXISTS ( SELECT 1 FROM public.stores s WHERE s.id = v_site.store_id AND s.owner_id = v_uid ) THEN RETURN TRUE; END IF; IF EXISTS ( SELECT 1 FROM public.store_members sm WHERE sm.store_id = v_site.store_id AND sm.user_id = v_uid AND sm.status = ''active'' ) THEN RETURN TRUE; END IF; END IF; RETURN FALSE; END;') AS cab_ok,
        (fa.fn_name = 'is_website_subscription_active' AND fa.lang_name = 'sql' AND fa.norm_prosrc = 'SELECT EXISTS ( SELECT 1 FROM public.subscribed_websites sw WHERE sw.id = p_website_id AND sw.payment_status = ''paid'' AND sw.status IN (''active'', ''grace_period'') AND sw.deployment_status IN (''deploying'', ''ready'', ''live'', ''maintenance'', ''provisioning'') AND sw.grace_period_end IS NOT NULL AND sw.grace_period_end > NOW() );') AS sub_hard_ok,
        (fa.fn_name = 'is_website_subscription_active' AND fa.lang_name = 'plpgsql' AND fa.norm_prosrc = 'DECLARE v_site RECORD; BEGIN IF p_website_id IS NULL THEN RETURN FALSE; END IF; SELECT id, status, payment_status, deployment_status, current_period_end, next_billing_date INTO v_site FROM public.subscribed_websites WHERE id = p_website_id LIMIT 1; IF NOT FOUND THEN RETURN FALSE; END IF; IF COALESCE(v_site.status, '''') <> ''active'' THEN RETURN FALSE; END IF; IF COALESCE(v_site.payment_status, '''') <> ''paid'' THEN RETURN FALSE; END IF; IF COALESCE(v_site.deployment_status, '''') = ''suspended'' THEN RETURN FALSE; END IF; IF v_site.current_period_end IS NOT NULL AND v_site.current_period_end <= NOW() THEN RETURN FALSE; END IF; RETURN TRUE; END;') AS sub_base_ok,
        (fa.fn_name = 'is_website_publicly_live' AND fa.lang_name = 'sql' AND fa.norm_prosrc = 'SELECT EXISTS ( SELECT 1 FROM public.subscribed_websites sw WHERE sw.id = p_website_id AND sw.deployment_status = ''live'' AND public.is_website_subscription_active(p_website_id) );') AS live_hard_ok,
        (fa.fn_name = 'is_website_publicly_live' AND fa.lang_name = 'sql' AND fa.norm_prosrc = 'SELECT EXISTS ( SELECT 1 FROM public.subscribed_websites sw WHERE sw.id = p_website_id AND sw.deployment_status = ''live'' AND sw.payment_status = ''paid'' AND sw.status IN (''active'', ''grace_period'') AND (sw.grace_period_end IS NULL OR sw.grace_period_end >= NOW()) );') AS live_base_ok
    FROM exp_fn ef
    FULL OUTER JOIN fn_acl_m fa ON fa.schema_name = ef.schema_name AND fa.fn_name = ef.fn_name AND fa.arg_types = ef.arg_types
    WHERE ef.fn_name IS NOT NULL OR fa.prosecdef IS TRUE OR fa.schema_name = 'amaas_internal'
),
-- Domain 5: Dependencies (mirrors Query 9)
dep_rows AS (
    SELECT
        hp.proname AS helper_name,
        CASE WHEN hp.proname IN ('can_author_website_blog','is_website_subscription_active','is_website_publicly_live') THEN 'BLOG_HELPER' ELSE 'CORE_SECURITY_HELPER' END AS helper_group,
        d.classid,
        d.objid,
        COALESCE(pol_ns.nspname, fn_ns.nspname, rw_ns.nspname, trig_ns.nspname, '<unknown>') AS dep_schema,
        pol_ns.nspname AS pol_schema, pol_cls.relname AS pol_tbl, pol.polname::text AS pol_name,
        fn_ns.nspname AS fn_dep_schema, fn_dep.proname AS fn_dep_name, pg_catalog.oidvectortypes(fn_dep.proargtypes) AS fn_dep_args
    FROM pg_catalog.pg_proc hp
    JOIN pg_catalog.pg_namespace hn ON hn.oid = hp.pronamespace
    LEFT JOIN pg_catalog.pg_depend d ON d.refclassid = 'pg_proc'::regclass AND d.refobjid = hp.oid AND d.objid <> hp.oid
    LEFT JOIN pg_catalog.pg_policy pol ON d.classid = 'pg_policy'::regclass AND pol.oid = d.objid
    LEFT JOIN pg_catalog.pg_class pol_cls ON pol_cls.oid = pol.polrelid
    LEFT JOIN pg_catalog.pg_namespace pol_ns ON pol_ns.oid = pol_cls.relnamespace
    LEFT JOIN pg_catalog.pg_proc fn_dep ON d.classid = 'pg_proc'::regclass AND fn_dep.oid = d.objid
    LEFT JOIN pg_catalog.pg_namespace fn_ns ON fn_ns.oid = fn_dep.pronamespace
    LEFT JOIN pg_catalog.pg_rewrite rw ON d.classid = 'pg_rewrite'::regclass AND rw.oid = d.objid
    LEFT JOIN pg_catalog.pg_class rw_cls ON rw_cls.oid = rw.ev_class
    LEFT JOIN pg_catalog.pg_namespace rw_ns ON rw_ns.oid = rw_cls.relnamespace
    LEFT JOIN pg_catalog.pg_trigger trig ON d.classid = 'pg_trigger'::regclass AND trig.oid = d.objid
    LEFT JOIN pg_catalog.pg_class trig_cls ON trig_cls.oid = trig.tgrelid
    LEFT JOIN pg_catalog.pg_namespace trig_ns ON trig_ns.oid = trig_cls.relnamespace
    WHERE hn.nspname = 'public'
      AND (
          (hp.proname IN ('can_author_website_blog','is_website_subscription_active','is_website_publicly_live','can_access_store','can_manage_store','is_verified_platform_admin') AND pg_catalog.oidvectortypes(hp.proargtypes) = 'uuid')
          OR (hp.proname = 'is_admin' AND pg_catalog.oidvectortypes(hp.proargtypes) = '')
      )
),
-- Domain 6: Triggers (mirrors Query 10)
exp_trg(schema_name, table_name, trigger_name, fn_schema, fn_name, presence_tier) AS (
    VALUES
        ('public','profiles','trg_protect_profile_role','public','protect_profile_role','REQUIRED'),
        ('public','profiles','trg_protect_profile_role_insert','public','protect_profile_role_insert','REQUIRED'),
        ('public','store_members','trg_protect_store_membership','public','protect_store_membership','REQUIRED'),
        ('public','stores','trg_protect_store_ownership','public','protect_store_ownership','REQUIRED'),
        ('public','products','trg_protect_products_store_id','public','protect_tenant_store_id','REQUIRED'),
        ('public','products','trg_validate_product_website_scope','public','validate_product_website_scope','REQUIRED'),
        ('public','orders','trg_protect_orders_store_id','public','protect_tenant_store_id','REQUIRED'),
        ('public','customers','trg_protect_customers_store_id','public','protect_tenant_store_id','REQUIRED'),
        ('public','inventory_movements','trg_protect_inventory_movements_store_id','public','protect_tenant_store_id','REQUIRED'),
        ('public','support_tickets','trg_protect_support_tickets_user_id','public','protect_user_ownership','REQUIRED'),
        ('public','subscribed_websites','trg_protect_subscribed_website_security','public','protect_subscribed_website_security','REQUIRED'),
        ('public','payment_requests','trg_protect_payment_request_integrity','public','protect_payment_request_integrity','REQUIRED'),
        ('public','payment_requests','trg_block_payment_requests_truncate','public','block_payment_requests_truncate','REQUIRED'),
        ('public','payment_requests','trg_validate_payment_request_pricing_and_method','public','validate_payment_request_pricing_and_method','REQUIRED'),
        ('public','service_trials','trg_protect_service_trial','public','protect_service_trial_invariants','REQUIRED'),
        ('public','website_lifecycle_audit_logs','trg_protect_website_lifecycle_audit_logs','public','protect_website_lifecycle_audit_logs','REQUIRED'),
        ('public','website_lifecycle_audit_logs','trg_block_website_lifecycle_audit_logs_truncate','public','block_website_lifecycle_audit_logs_truncate','REQUIRED'),
        ('public','business_module_records','trg_bmr_updated_at','public','fn_goamaas_business_module_records_updated_at','OPTIONAL_IF_TABLE_DEPLOYED'),
        ('auth','users','on_auth_user_created','public','handle_new_user','OPTIONAL_IF_TABLE_DEPLOYED')
),
trg_eval AS (
    SELECT
        et.presence_tier,
        (tt.oid IS NOT NULL) AS tbl_exists,
        (ct.tgname IS NOT NULL) AS trg_exists,
        ct.tgenabled::text AS tgenabled,
        ct.fn_schema AS act_fn_schema,
        ct.fn_name AS act_fn_name,
        et.fn_schema AS exp_fn_schema,
        et.fn_name AS exp_fn_name
    FROM exp_trg et
    LEFT JOIN (
        SELECT c.oid, n.nspname AS schema_name, c.relname AS table_name
        FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
        WHERE c.relkind IN ('r','p') AND n.nspname IN ('public','auth')
    ) tt ON tt.schema_name = et.schema_name AND tt.table_name = et.table_name
    LEFT JOIN (
        SELECT n.nspname AS schema_name, c.relname AS table_name, t.tgname, t.tgenabled, pn.nspname AS fn_schema, p.proname AS fn_name
        FROM pg_catalog.pg_trigger t
        JOIN pg_catalog.pg_class c ON c.oid = t.tgrelid
        JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
        JOIN pg_catalog.pg_proc p ON p.oid = t.tgfoid
        JOIN pg_catalog.pg_namespace pn ON pn.oid = p.pronamespace
        WHERE NOT t.tgisinternal AND n.nspname IN ('public','auth')
    ) ct ON ct.schema_name = et.schema_name AND ct.table_name = et.table_name AND ct.tgname = et.trigger_name
),
metrics AS (
    SELECT
        -- Tables & RLS inventory failures / incompletes
        (
            SELECT pg_catalog.count(*)::integer FROM tbl_eval te
            WHERE (NOT te.table_exists AND te.presence_tier = 'REQUIRED')
               OR (te.table_exists AND te.relrowsecurity IS NOT TRUE)
               OR (te.table_exists AND te.require_no_force IS TRUE AND te.relforcerowsecurity IS TRUE)
               OR (te.table_exists AND te.actual_pol_count <> te.distinct_pol_count)
               OR (te.table_exists AND te.baseline_kind = 'ZERO_POLICIES' AND te.actual_pol_count > 0)
               OR (te.table_exists AND te.baseline_kind = 'EXACT_SET' AND (
                    te.actual_pol_count <> te.expected_policy_count
                    OR EXISTS (SELECT 1 FROM pg_catalog.unnest(te.expected_policy_names) x WHERE NOT (x = ANY(te.actual_names)))
                    OR EXISTS (SELECT 1 FROM pg_catalog.unnest(te.actual_names) y WHERE NOT (y = ANY(te.expected_policy_names)))
               ))
        ) AS failed_tables_or_rls,
        (
            SELECT pg_catalog.count(*)::integer FROM tbl_eval te
            WHERE (NOT te.table_exists AND te.presence_tier = 'OPTIONAL_IF_DEPLOYED')
               OR (te.table_exists AND te.baseline_kind = 'UNBASELINED')
               OR (te.table_exists AND te.baseline_kind = 'STORAGE_PLATFORM' AND te.actual_pol_count > 0)
        ) AS incomplete_tables_or_unbaselined,
        -- Blog RLS state
        (
            SELECT CASE
                WHEN EXISTS (
                    SELECT 1 FROM fn_eval fe
                    WHERE fe.schema_name = 'public' AND fe.fn_name = 'can_author_website_blog' AND fe.arg_types = 'uuid'
                      AND fe.fn_exists AND fe.owner_name = 'postgres' AND fe.prosecdef IS TRUE AND fe.volatility = 'STABLE'
                      AND fe.strict_sp IS TRUE AND fe.cab_ok
                      AND fe.acl_grants = ARRAY['anon:EXECUTE:postgres','authenticated:EXECUTE:postgres','postgres:EXECUTE:postgres','service_role:EXECUTE:postgres']::text[]
                ) AND EXISTS (
                    SELECT 1 FROM tbl_eval te WHERE te.schema_name = 'public' AND te.table_name = 'website_blog_posts' AND te.table_exists AND te.relrowsecurity IS TRUE AND te.relforcerowsecurity IS FALSE
                ) AND (
                    SELECT pg_catalog.count(*)::integer FROM pol_eval pe
                    WHERE pe.schema_name = 'public' AND pe.table_name = 'website_blog_posts'
                      AND pe.policy_class IN ('HARDENED','LEGITIMATE_PUBLIC_READ','SERVICE_ROLE') AND pe.exact_match
                ) = 7 AND (
                    SELECT pg_catalog.count(*)::integer FROM pol_eval pe WHERE pe.schema_name = 'public' AND pe.table_name = 'website_blog_posts'
                ) = 7 THEN 'HARDENED_EXACT'
                WHEN EXISTS (
                    SELECT 1 FROM fn_eval fe
                    WHERE fe.schema_name = 'public' AND fe.fn_name = 'can_author_website_blog' AND fe.arg_types = 'uuid'
                      AND fe.fn_exists AND fe.owner_name = 'postgres' AND fe.prosecdef IS TRUE AND fe.volatility = 'STABLE'
                      AND fe.strict_sp IS TRUE AND fe.cab_ok
                      AND fe.acl_grants = ARRAY['anon:EXECUTE:postgres','authenticated:EXECUTE:postgres','postgres:EXECUTE:postgres','service_role:EXECUTE:postgres']::text[]
                ) AND EXISTS (
                    SELECT 1 FROM tbl_eval te WHERE te.schema_name = 'public' AND te.table_name = 'website_blog_posts' AND te.table_exists AND te.relrowsecurity IS TRUE AND te.relforcerowsecurity IS FALSE
                ) AND (
                    SELECT pg_catalog.count(*)::integer FROM pol_eval pe
                    WHERE pe.schema_name = 'public' AND pe.table_name = 'website_blog_posts'
                      AND pe.policy_class IN ('BLOG_BASELINE','BLOG_BASELINE_PUBLIC') AND pe.exact_match
                ) = 11 AND (
                    SELECT pg_catalog.count(*)::integer FROM pol_eval pe WHERE pe.schema_name = 'public' AND pe.table_name = 'website_blog_posts'
                ) = 11 THEN 'BASELINE_EXACT'
                ELSE 'INVALID_MIXED_OR_DRIFT'
            END
        ) AS blog_rls_state,
        -- Policy audit failures / incompletes (Query 4 parity)
        (
            SELECT pg_catalog.count(*)::integer FROM pol_eval pe
            WHERE ((pe.schema_name = 'amaas_internal' OR (pe.schema_name = 'public' AND pe.table_name = 'merchant_payment_gateway_secrets')) AND (pe.has_pub OR pe.has_anon OR pe.has_auth))
               OR (pe.has_pub AND NOT (pe.schema_name = 'storage' AND pe.table_name = 'objects' AND pe.policyname = 'Website assets public read' AND pe.exact_match))
               OR (pe.has_anon AND pe.cmd IN ('INSERT','UPDATE','DELETE','ALL'))
               OR (pe.has_anon AND pe.cmd = 'SELECT' AND NOT (pe.schema_name = 'public' AND pe.table_name = 'website_blog_posts' AND pe.policy_class IN ('LEGITIMATE_PUBLIC_READ','BLOG_BASELINE_PUBLIC') AND pe.exact_match))
               OR ((pe.has_pub OR pe.has_anon OR pe.has_auth) AND (pe.norm_qual = 'true' OR pe.norm_with_check = 'true') AND NOT (pe.schema_name = 'public' AND pe.table_name = 'payment_gateway_configs' AND pe.policyname = 'Payment gateway configs select policy' AND pe.exact_match))
               OR (pe.is_baselined_table AND NOT pe.exact_match)
        ) AS failed_policies,
        (
            SELECT pg_catalog.count(*)::integer FROM pol_eval pe
            WHERE (pe.policy_class IN ('BLOG_BASELINE','BLOG_BASELINE_PUBLIC') AND pe.exact_match)
               OR (NOT pe.is_baselined_table AND NOT pe.has_pub AND NOT pe.has_anon)
        ) AS incomplete_policies,
        -- ACL failures / incompletes (Query 6 & 7 parity)
        (SELECT pg_catalog.count(*)::integer FROM acl_combined ac WHERE ac.is_fail) AS failed_table_or_column_acls,
        (SELECT pg_catalog.count(*)::integer FROM acl_combined ac WHERE NOT ac.is_fail AND ac.is_incomplete) AS incomplete_acls,
        -- Functions failures / incompletes (Query 8 parity)
        (
            SELECT pg_catalog.count(*)::integer FROM fn_eval fe
            WHERE (NOT fe.fn_exists AND fe.presence_tier = 'REQUIRED')
               OR (fe.fn_exists AND (
                    (fe.owner_name <> 'postgres' AND fe.presence_tier <> 'ADDITIONAL_CATALOG_FUNCTION')
                    OR (fe.prosecdef IS TRUE AND fe.strict_sp IS NOT TRUE)
                    OR (fe.acl_tier <> 'INVOKER_TRIGGER' AND (fe.has_pub OR fe.proacl_is_null))
                    OR (fe.acl_tier = 'INVOKER_TRIGGER' AND (fe.has_anon OR fe.has_auth))
                    OR fe.has_grant_opt OR fe.bad_grantor
                    OR (fe.expect_secdef IS NOT NULL AND fe.expect_secdef IS DISTINCT FROM fe.prosecdef)
                    OR (fe.expected_vol IS NOT NULL AND fe.expected_vol IS DISTINCT FROM fe.volatility)
                    OR (fe.acl_tier = 'SERVICE_ONLY' AND (fe.has_anon OR fe.has_auth))
                    OR (fe.acl_tier = 'AUTH_SERVICE' AND fe.has_anon)
                    OR (fe.acl_tier = 'AUTH_OR_DISABLED' AND NOT (
                        (fe.prosecdef IS TRUE AND fe.strict_sp IS TRUE AND NOT fe.has_anon)
                        OR (fe.prosecdef IS FALSE AND fe.strict_sp IS TRUE AND NOT fe.has_anon AND NOT fe.has_auth AND fe.norm_prosrc LIKE '%Legacy non-atomic admin_delete_subscribed_website is disabled%')
                    ))
                    OR (fe.acl_tier = 'BLOG_HELPER_4' AND fe.acl_grants IS DISTINCT FROM ARRAY['anon:EXECUTE:postgres','authenticated:EXECUTE:postgres','postgres:EXECUTE:postgres','service_role:EXECUTE:postgres']::text[])
                    OR (fe.fn_name = 'can_author_website_blog' AND (fe.lang_name <> 'plpgsql' OR NOT fe.cab_ok))
                    OR (fe.fn_name = 'is_website_subscription_active' AND NOT fe.sub_hard_ok AND NOT fe.sub_base_ok)
                    OR (fe.fn_name = 'is_website_publicly_live' AND NOT fe.live_hard_ok AND NOT fe.live_base_ok)
                    OR (fe.fn_name IN ('is_website_subscription_active','is_website_publicly_live') AND fe.proargnames IS DISTINCT FROM ARRAY['p_website_id']::text[])
               ))
        ) AS failed_or_missing_functions,
        (
            SELECT pg_catalog.count(*)::integer FROM fn_eval fe
            WHERE (NOT fe.fn_exists AND fe.presence_tier = 'OPTIONAL_IF_DEPLOYED')
               OR (fe.fn_exists AND (
                    (fe.acl_tier = 'INVOKER_TRIGGER' AND (fe.has_pub OR fe.proacl_is_null))
                    OR (fe.fn_name = 'is_website_subscription_active' AND fe.sub_base_ok)
                    OR (fe.fn_name = 'is_website_publicly_live' AND fe.live_base_ok)
                    OR fe.presence_tier = 'ADDITIONAL_CATALOG_FUNCTION'
               ))
        ) AS incomplete_functions,
        -- Dependency failures / incompletes (Query 9 parity)
        (
            SELECT pg_catalog.count(*)::integer FROM dep_rows dr
            WHERE dr.classid IS NULL
               OR (dr.helper_group = 'BLOG_HELPER' AND NOT (
                    (dr.helper_name = 'can_author_website_blog' AND dr.classid = 'pg_policy'::regclass AND dr.pol_schema = 'public' AND dr.pol_tbl IN ('website_blog_posts','merchant_checkout_settings'))
                    OR (dr.helper_name = 'is_website_subscription_active' AND (
                        (dr.classid = 'pg_policy'::regclass AND dr.pol_schema = 'public' AND dr.pol_tbl = 'website_blog_posts' AND dr.pol_name IN ('Author Insert Blog Posts','Author Update Blog Posts','Author Delete Blog Posts','Blog posts active sub delete policy','Blog posts active sub insert policy','Blog posts active sub update policy','Blog posts public published select policy'))
                        OR (dr.classid = 'pg_proc'::regclass AND dr.fn_dep_schema = 'public' AND dr.fn_dep_name = 'is_website_publicly_live' AND dr.fn_dep_args = 'uuid')
                    ))
                    OR (dr.helper_name = 'is_website_publicly_live' AND dr.classid = 'pg_policy'::regclass AND dr.pol_schema = 'public' AND dr.pol_tbl = 'website_blog_posts' AND dr.pol_name IN ('Public Select Published Blog Posts','Blog posts public published read policy'))
               ))
               OR (dr.helper_group = 'CORE_SECURITY_HELPER' AND dr.dep_schema NOT IN ('public','storage','amaas_internal'))
        ) AS failed_dependencies,
        (
            SELECT pg_catalog.count(*)::integer FROM dep_rows dr
            WHERE dr.classid IS NOT NULL
              AND dr.helper_group = 'CORE_SECURITY_HELPER'
              AND dr.dep_schema IN ('public','storage','amaas_internal')
              AND NOT (
                  (dr.classid = 'pg_policy'::regclass AND dr.pol_schema || '.' || dr.pol_tbl IN (
                      'public.profiles','public.stores','public.store_members','public.products','public.orders',
                      'public.customers','public.inventory_movements','public.support_tickets','public.service_trials',
                      'public.subscribed_websites','public.payment_requests','public.service_pricing_catalog',
                      'public.website_lifecycle_audit_logs','public.website_blog_posts','public.business_module_records',
                      'public.merchant_checkout_settings','public.website_deletion_storage_cleanups','storage.objects'
                  ))
                  OR (dr.classid = 'pg_proc'::regclass AND dr.fn_dep_schema = 'public' AND dr.fn_dep_name IN (
                      'protect_profile_role','protect_profile_role_insert','protect_store_membership','protect_store_ownership',
                      'protect_user_ownership','protect_subscribed_website_security','validate_product_website_scope',
                      'protect_payment_request_integrity','protect_service_trial_invariants','publish_client_website',
                      'unpublish_client_website','cancel_client_website_subscription','activate_service_trial',
                      'can_submit_payment_request','admin_approve_payment_request','admin_reject_payment_request',
                      'admin_delete_subscribed_website','admin_update_payment_gateway_config','admin_update_website_lifecycle',
                      'admin_permanently_delete_website','is_verified_aal2_platform_admin','can_access_store','can_manage_store','can_author_website_blog'
                  ))
              )
        ) AS incomplete_dependencies,
        -- Triggers failures / incompletes (Query 10 parity)
        (
            SELECT pg_catalog.count(*)::integer FROM trg_eval te
            WHERE (NOT te.tbl_exists AND te.presence_tier = 'REQUIRED')
               OR (te.tbl_exists AND (
                    NOT te.trg_exists
                    OR te.tgenabled NOT IN ('O', 'A')
                    OR te.act_fn_schema IS DISTINCT FROM te.exp_fn_schema
                    OR te.act_fn_name IS DISTINCT FROM te.exp_fn_name
               ))
        ) AS failed_or_missing_triggers,
        (
            SELECT pg_catalog.count(*)::integer FROM trg_eval te
            WHERE NOT te.tbl_exists AND te.presence_tier = 'OPTIONAL_IF_TABLE_DEPLOYED'
        ) AS incomplete_triggers
)
SELECT
    failed_tables_or_rls,
    incomplete_tables_or_unbaselined,
    blog_rls_state,
    failed_policies,
    incomplete_policies,
    failed_table_or_column_acls,
    incomplete_acls,
    failed_or_missing_functions,
    incomplete_functions,
    failed_dependencies,
    incomplete_dependencies,
    failed_or_missing_triggers,
    incomplete_triggers,
    CASE
        WHEN failed_tables_or_rls > 0
          OR blog_rls_state = 'INVALID_MIXED_OR_DRIFT'
          OR failed_policies > 0
          OR failed_table_or_column_acls > 0
          OR failed_or_missing_functions > 0
          OR failed_dependencies > 0
          OR failed_or_missing_triggers > 0
            THEN 'FAIL'
        WHEN blog_rls_state = 'BASELINE_EXACT'
          OR incomplete_tables_or_unbaselined > 0
          OR incomplete_policies > 0
          OR incomplete_acls > 0
          OR incomplete_functions > 0
          OR incomplete_dependencies > 0
          OR incomplete_triggers > 0
            THEN 'INCOMPLETE'
        ELSE 'PASS'
    END AS catalog_checks_status,
    'INCOMPLETE'::text AS project_identity_status,
    'INCOMPLETE'::text AS runtime_verification_status,
    CASE
        WHEN failed_tables_or_rls > 0
          OR blog_rls_state = 'INVALID_MIXED_OR_DRIFT'
          OR failed_policies > 0
          OR failed_table_or_column_acls > 0
          OR failed_or_missing_functions > 0
          OR failed_dependencies > 0
          OR failed_or_missing_triggers > 0
            THEN 'FAIL'
        ELSE 'INCOMPLETE'
    END AS overall_audit_status,
    CASE
        WHEN failed_tables_or_rls > 0
          OR blog_rls_state = 'INVALID_MIXED_OR_DRIFT'
          OR failed_policies > 0
          OR failed_table_or_column_acls > 0
          OR failed_or_missing_functions > 0
          OR failed_dependencies > 0
          OR failed_or_missing_triggers > 0
            THEN 'FAIL: One or more mandatory catalog security checks failed (inspect Queries 2-10).'
        WHEN blog_rls_state = 'BASELINE_EXACT'
          OR incomplete_tables_or_unbaselined > 0
          OR incomplete_policies > 0
          OR incomplete_acls > 0
          OR incomplete_functions > 0
          OR incomplete_dependencies > 0
          OR incomplete_triggers > 0
            THEN 'INCOMPLETE: No catalog failures detected, but pre-hardening baseline, undeployed optional objects, or unverified identity/runtime checks keep audit INCOMPLETE.'
        ELSE 'CATALOG PASS / AUDIT INCOMPLETE: All mandatory PostgreSQL catalog checks passed (catalog_checks_status=PASS); confirm expected Supabase project ref rqmgnewipgqgmvzpbrfn and perform live JWT/API runtime tests separately.'
    END AS interpretation
FROM metrics;
