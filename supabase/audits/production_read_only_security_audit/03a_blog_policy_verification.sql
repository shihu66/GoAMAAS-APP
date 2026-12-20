-- ============================================================================
-- GoAMAAS Production Read-Only Security Audit — File 03a
-- Expected Target Production Supabase Ref: rqmgnewipgqgmvzpbrfn
-- Purpose: Blog RLS Hardening State Summary on public.website_blog_posts.
--
-- Verifies exact 7 hardened policies OR exact 11 historical baseline policies
-- including permissive mode, command, exact role arrays, exact normalized USING
-- & WITH CHECK expressions, duplicate prevention, and immutable
-- public.can_author_website_blog(uuid).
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
        ELSE 'FAIL: Mixed, duplicate, missing, unknown, or drifted Blog RLS policy configuration detected (check 03b_blog_policy_baseline_verification.sql).'
    END AS interpretation
FROM stats;
