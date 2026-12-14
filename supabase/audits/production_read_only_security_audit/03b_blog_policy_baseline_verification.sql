-- ============================================================================
-- GoAMAAS Production Read-Only Security Audit — File 03b
-- Expected Target Production Supabase Ref: rqmgnewipgqgmvzpbrfn
-- Purpose: Blog RLS Per-Policy Diagnostic Matrix (public.website_blog_posts).
--
-- Shows missing, duplicate, mismatched, or unexpected policies row by row
-- against exact 7 hardened specs or exact 11 historical baseline specs.
--
-- SAFETY: Strictly single read-only WITH...SELECT statement. No mutations.
-- ============================================================================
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
