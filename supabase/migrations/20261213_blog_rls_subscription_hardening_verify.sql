-- ============================================================================
-- Read-Only Verification Script: 20261213_blog_rls_subscription_hardening_verify.sql
-- Project: GoAMAAS Production (Supabase Ref: rqmgnewipgqgmvzpbrfn)
-- Target Table: public.website_blog_posts
-- Subscription Table: public.subscribed_websites
-- Description: Strictly read-only PostgreSQL verification and diagnostic script.
--              Executes zero DDL, DML, GRANT, REVOKE, or temp table creation.
--              Uses standard single-block PL/pgSQL (no nested PROCEDURE, no
--              pg_authid, no tautological assertions) and outputs explicit
--              PASS / FAIL / NOT ASSERTED counts, FINAL STATUS, and read-only
--              catalog diagnostic queries.
-- ============================================================================

DO $$
DECLARE
    v_pass integer := 0;
    v_fail integer := 0;
    v_not_asserted integer := 0;

    v_blog_oid oid;
    v_sub_oid oid;
    v_rls_enabled boolean;
    v_force_rls boolean;
    v_relacl aclitem[];

    v_pol_count integer := 0;
    v_hardened_name_hits integer := 0;
    v_baseline_name_hits integer := 0;
    v_unexpected_pol_count integer := 0;
    v_detected_state text := 'INVALID';

    v_pol record;
    v_expected_cmd text;
    v_expected_roles name[];
    v_expected_q text;
    v_expected_wc text;
    v_pol_match boolean;
    v_all_policies_valid boolean := true;

    v_cab record;
    v_cab_acl text[];
    v_cab_body text;
    v_expected_cab_body text := 'DECLARE v_uid UUID; v_site RECORD; BEGIN v_uid := auth.uid(); IF v_uid IS NULL OR p_website_id IS NULL THEN RETURN FALSE; END IF; SELECT id, user_id, store_id INTO v_site FROM public.subscribed_websites WHERE id = p_website_id LIMIT 1; IF NOT FOUND THEN RETURN FALSE; END IF; IF v_site.user_id IS NOT NULL AND v_site.user_id = v_uid THEN RETURN TRUE; END IF; IF v_site.store_id IS NOT NULL THEN IF EXISTS ( SELECT 1 FROM public.stores s WHERE s.id = v_site.store_id AND s.owner_id = v_uid ) THEN RETURN TRUE; END IF; IF EXISTS ( SELECT 1 FROM public.store_members sm WHERE sm.store_id = v_site.store_id AND sm.user_id = v_uid AND sm.status = ''active'' ) THEN RETURN TRUE; END IF; END IF; RETURN FALSE; END;';

    v_fn record;
    v_fn_acl text[];
    v_fn_src text;
    v_fn_has_public_or_grantable boolean := false;
    v_cab_has_public_or_grantable boolean := false;
    v_expected_acl text[] := ARRAY[
        'anon:EXECUTE:postgres',
        'authenticated:EXECUTE:postgres',
        'postgres:EXECUTE:postgres',
        'service_role:EXECUTE:postgres'
    ]::text[];
    v_expected_sub_body text := 'SELECT EXISTS ( SELECT 1 FROM public.subscribed_websites sw WHERE sw.id = p_website_id AND sw.payment_status = ''paid'' AND sw.status IN (''active'', ''grace_period'') AND sw.deployment_status IN (''deploying'', ''ready'', ''live'', ''maintenance'', ''provisioning'') AND sw.grace_period_end IS NOT NULL AND sw.grace_period_end > NOW() );';
    v_expected_live_body text := 'SELECT EXISTS ( SELECT 1 FROM public.subscribed_websites sw WHERE sw.id = p_website_id AND sw.deployment_status = ''live'' AND public.is_website_subscription_active(p_website_id) );';
    -- Verified original Production baselines (historical broken plpgsql sub baseline + original sql live baseline)
    v_expected_baseline_sub_body text := 'DECLARE v_site RECORD; BEGIN IF p_website_id IS NULL THEN RETURN FALSE; END IF; SELECT id, status, payment_status, deployment_status, current_period_end, next_billing_date INTO v_site FROM public.subscribed_websites WHERE id = p_website_id LIMIT 1; IF NOT FOUND THEN RETURN FALSE; END IF; IF COALESCE(v_site.status, '''') <> ''active'' THEN RETURN FALSE; END IF; IF COALESCE(v_site.payment_status, '''') <> ''paid'' THEN RETURN FALSE; END IF; IF COALESCE(v_site.deployment_status, '''') = ''suspended'' THEN RETURN FALSE; END IF; IF v_site.current_period_end IS NOT NULL AND v_site.current_period_end <= NOW() THEN RETURN FALSE; END IF; RETURN TRUE; END;';
    v_expected_baseline_live_body text := 'SELECT EXISTS ( SELECT 1 FROM public.subscribed_websites sw WHERE sw.id = p_website_id AND sw.deployment_status = ''live'' AND sw.payment_status = ''paid'' AND sw.status IN (''active'', ''grace_period'') AND (sw.grace_period_end IS NULL OR sw.grace_period_end >= NOW()) );';
    v_sub_found boolean := false;
    v_live_found boolean := false;
    v_sub_oid_found oid;
    v_live_oid_found oid;

    v_missing_prereqs text[];
    v_public_privs_exist boolean := false;
    v_anon_privs text[];
    v_auth_privs text[];
    v_unexpected_grantees text[];

    v_missing_cols text[];
    v_type_mismatch boolean := false;
    v_chk_def text;
    v_unexpected_deps text[];
    v_dep_summary text;
BEGIN
    RAISE NOTICE '============================================================================';
    RAISE NOTICE 'GOAMAAS BLOG RLS HARDENING - READ-ONLY VERIFICATION REPORT';
    RAISE NOTICE 'Project: rqmgnewipgqgmvzpbrfn | Target: public.website_blog_posts';
    RAISE NOTICE '============================================================================';

    -- ------------------------------------------------------------------------
    -- Check 1: Target table existence, RLS enabled, and FORCE RLS disabled
    -- ------------------------------------------------------------------------
    SELECT c.oid, c.relrowsecurity, c.relforcerowsecurity, c.relacl
    INTO v_blog_oid, v_rls_enabled, v_force_rls, v_relacl
    FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname = 'website_blog_posts' AND c.relkind = 'r';

    IF v_blog_oid IS NOT NULL AND v_rls_enabled IS TRUE AND v_force_rls IS FALSE THEN
        v_pass := v_pass + 1;
        RAISE NOTICE '[PASS] 1. Table RLS State: relrowsecurity=true, relforcerowsecurity=false';
    ELSE
        v_fail := v_fail + 1;
        RAISE WARNING '[FAIL] 1. Table RLS State: oid=%, relrowsecurity=%, relforcerowsecurity=%',
            v_blog_oid, v_rls_enabled, v_force_rls;
    END IF;

    -- ------------------------------------------------------------------------
    -- Check 2: Policy set state detection (HARDENED 7 vs BASELINE 11)
    -- ------------------------------------------------------------------------
    SELECT
        count(*),
        count(*) FILTER (WHERE policyname IN (
            'Author Select Blog Posts',
            'Admin Select Blog Posts',
            'Public Select Published Blog Posts',
            'Author Insert Blog Posts',
            'Author Update Blog Posts',
            'Author Delete Blog Posts',
            'Service Role Full Access Blog Posts'
        )),
        count(*) FILTER (WHERE policyname IN (
            'Blog posts active sub delete policy',
            'Blog posts active sub insert policy',
            'Blog posts active sub update policy',
            'Blog posts owner delete policy',
            'Blog posts owner insert policy',
            'Blog posts owner read policy',
            'Blog posts owner select policy',
            'Blog posts owner update policy',
            'Blog posts public published read policy',
            'Blog posts public published select policy',
            'Blog posts service role policy'
        )),
        count(*) FILTER (WHERE policyname NOT IN (
            'Author Select Blog Posts',
            'Admin Select Blog Posts',
            'Public Select Published Blog Posts',
            'Author Insert Blog Posts',
            'Author Update Blog Posts',
            'Author Delete Blog Posts',
            'Service Role Full Access Blog Posts',
            'Blog posts active sub delete policy',
            'Blog posts active sub insert policy',
            'Blog posts active sub update policy',
            'Blog posts owner delete policy',
            'Blog posts owner insert policy',
            'Blog posts owner read policy',
            'Blog posts owner select policy',
            'Blog posts owner update policy',
            'Blog posts public published read policy',
            'Blog posts public published select policy',
            'Blog posts service role policy'
        ))
    INTO v_pol_count, v_hardened_name_hits, v_baseline_name_hits, v_unexpected_pol_count
    FROM pg_catalog.pg_policies
    WHERE schemaname = 'public' AND tablename = 'website_blog_posts';

    IF v_pol_count = 7 AND v_hardened_name_hits = 7 AND v_baseline_name_hits = 0 AND v_unexpected_pol_count = 0 THEN
        v_detected_state := 'HARDENED (7 policies)';
        v_pass := v_pass + 1;
        RAISE NOTICE '[PASS] 2. Policy Set Inventory: Detected exact HARDENED set (7 policies)';
    ELSIF v_pol_count = 11 AND v_baseline_name_hits = 11 AND v_hardened_name_hits = 0 AND v_unexpected_pol_count = 0 THEN
        v_detected_state := 'BASELINE (11 policies)';
        v_pass := v_pass + 1;
        RAISE NOTICE '[PASS] 2. Policy Set Inventory: Detected exact BASELINE set (11 policies)';
    ELSE
        v_detected_state := 'INVALID / MIXED';
        v_fail := v_fail + 1;
        RAISE WARNING '[FAIL] 2. Policy Set Inventory: total=%, hardened_hits=%, baseline_hits=%, unexpected=%',
            v_pol_count, v_hardened_name_hits, v_baseline_name_hits, v_unexpected_pol_count;
    END IF;

    -- ------------------------------------------------------------------------
    -- Check 3: Exact policy attributes & normalized USING / WITH CHECK checks
    -- ------------------------------------------------------------------------
    FOR v_pol IN
        SELECT
            policyname,
            permissive,
            cmd,
            roles,
            NULLIF(pg_catalog.btrim(pg_catalog.replace(pg_catalog.replace(pg_catalog.regexp_replace(pg_catalog.regexp_replace(pg_catalog.regexp_replace(pg_catalog.replace(COALESCE(qual, ''), E'\r', ''), '\s+', ' ', 'g'), '\mpublic\.', '', 'g'), '::text\M', '', 'g'), '( ', '('), ' )', ')')), '') AS norm_qual,
            NULLIF(pg_catalog.btrim(pg_catalog.replace(pg_catalog.replace(pg_catalog.regexp_replace(pg_catalog.regexp_replace(pg_catalog.regexp_replace(pg_catalog.replace(COALESCE(with_check, ''), E'\r', ''), '\s+', ' ', 'g'), '\mpublic\.', '', 'g'), '::text\M', '', 'g'), '( ', '('), ' )', ')')), '') AS norm_with_check
        FROM pg_catalog.pg_policies
        WHERE schemaname = 'public' AND tablename = 'website_blog_posts'
        ORDER BY policyname
    LOOP
        v_expected_cmd := NULL;
        v_expected_roles := NULL;
        v_expected_q := NULL;
        v_expected_wc := NULL;

        IF v_detected_state = 'HARDENED (7 policies)' THEN
            IF v_pol.policyname = 'Author Select Blog Posts' THEN
                v_expected_cmd := 'SELECT';
                v_expected_roles := ARRAY['authenticated']::name[];
                v_expected_q := 'can_author_website_blog(website_id)';
                v_expected_wc := NULL;
            ELSIF v_pol.policyname = 'Admin Select Blog Posts' THEN
                v_expected_cmd := 'SELECT';
                v_expected_roles := ARRAY['authenticated']::name[];
                v_expected_q := 'is_admin()';
                v_expected_wc := NULL;
            ELSIF v_pol.policyname = 'Public Select Published Blog Posts' THEN
                v_expected_cmd := 'SELECT';
                v_expected_roles := ARRAY['anon', 'authenticated']::name[];
                v_expected_q := '((status = ''published'') AND is_website_publicly_live(website_id))';
                v_expected_wc := NULL;
            ELSIF v_pol.policyname = 'Author Insert Blog Posts' THEN
                v_expected_cmd := 'INSERT';
                v_expected_roles := ARRAY['authenticated']::name[];
                v_expected_q := NULL;
                v_expected_wc := '(can_author_website_blog(website_id) AND is_website_subscription_active(website_id))';
            ELSIF v_pol.policyname = 'Author Update Blog Posts' THEN
                v_expected_cmd := 'UPDATE';
                v_expected_roles := ARRAY['authenticated']::name[];
                v_expected_q := '(can_author_website_blog(website_id) AND is_website_subscription_active(website_id))';
                v_expected_wc := '(can_author_website_blog(website_id) AND is_website_subscription_active(website_id))';
            ELSIF v_pol.policyname = 'Author Delete Blog Posts' THEN
                v_expected_cmd := 'DELETE';
                v_expected_roles := ARRAY['authenticated']::name[];
                v_expected_q := '(can_author_website_blog(website_id) AND is_website_subscription_active(website_id))';
                v_expected_wc := NULL;
            ELSIF v_pol.policyname = 'Service Role Full Access Blog Posts' THEN
                v_expected_cmd := 'ALL';
                v_expected_roles := ARRAY['service_role']::name[];
                v_expected_q := 'true';
                v_expected_wc := 'true';
            END IF;
        ELSIF v_detected_state = 'BASELINE (11 policies)' THEN
            IF v_pol.policyname = 'Blog posts active sub delete policy' THEN
                v_expected_cmd := 'DELETE';
                v_expected_roles := ARRAY['authenticated']::name[];
                v_expected_q := '(can_author_website_blog(website_id) AND is_website_subscription_active(website_id))';
                v_expected_wc := NULL;
            ELSIF v_pol.policyname = 'Blog posts active sub insert policy' THEN
                v_expected_cmd := 'INSERT';
                v_expected_roles := ARRAY['authenticated']::name[];
                v_expected_q := NULL;
                v_expected_wc := '(can_author_website_blog(website_id) AND is_website_subscription_active(website_id))';
            ELSIF v_pol.policyname = 'Blog posts active sub update policy' THEN
                v_expected_cmd := 'UPDATE';
                v_expected_roles := ARRAY['authenticated']::name[];
                v_expected_q := '(can_author_website_blog(website_id) AND is_website_subscription_active(website_id))';
                v_expected_wc := '(can_author_website_blog(website_id) AND is_website_subscription_active(website_id))';
            ELSIF v_pol.policyname = 'Blog posts owner delete policy' THEN
                v_expected_cmd := 'DELETE';
                v_expected_roles := ARRAY['authenticated']::name[];
                v_expected_q := '(EXISTS (SELECT 1 FROM subscribed_websites sw WHERE ((sw.id = website_blog_posts.website_id) AND ((sw.user_id = auth.uid()) OR ((sw.store_id IS NOT NULL) AND can_manage_store(sw.store_id)) OR is_admin()))))';
                v_expected_wc := NULL;
            ELSIF v_pol.policyname = 'Blog posts owner insert policy' THEN
                v_expected_cmd := 'INSERT';
                v_expected_roles := ARRAY['authenticated']::name[];
                v_expected_q := NULL;
                v_expected_wc := '(((user_id = auth.uid()) OR is_admin()) AND (EXISTS (SELECT 1 FROM subscribed_websites sw WHERE ((sw.id = website_blog_posts.website_id) AND ((sw.user_id = auth.uid()) OR ((sw.store_id IS NOT NULL) AND can_manage_store(sw.store_id)) OR is_admin())))))';
            ELSIF v_pol.policyname = 'Blog posts owner read policy' THEN
                v_expected_cmd := 'SELECT';
                v_expected_roles := ARRAY['authenticated']::name[];
                v_expected_q := '((user_id = auth.uid()) OR ((store_id IS NOT NULL) AND can_access_store(store_id)) OR (EXISTS (SELECT 1 FROM subscribed_websites sw WHERE ((sw.id = website_blog_posts.website_id) AND ((sw.user_id = auth.uid()) OR ((sw.store_id IS NOT NULL) AND can_access_store(sw.store_id)))))) OR is_admin())';
                v_expected_wc := NULL;
            ELSIF v_pol.policyname = 'Blog posts owner select policy' THEN
                v_expected_cmd := 'SELECT';
                v_expected_roles := ARRAY['authenticated']::name[];
                v_expected_q := 'can_author_website_blog(website_id)';
                v_expected_wc := NULL;
            ELSIF v_pol.policyname = 'Blog posts owner update policy' THEN
                v_expected_cmd := 'UPDATE';
                v_expected_roles := ARRAY['authenticated']::name[];
                v_expected_q := '(EXISTS (SELECT 1 FROM subscribed_websites sw WHERE ((sw.id = website_blog_posts.website_id) AND ((sw.user_id = auth.uid()) OR ((sw.store_id IS NOT NULL) AND can_manage_store(sw.store_id)) OR is_admin()))))';
                v_expected_wc := '(EXISTS (SELECT 1 FROM subscribed_websites sw WHERE ((sw.id = website_blog_posts.website_id) AND ((sw.user_id = auth.uid()) OR ((sw.store_id IS NOT NULL) AND can_manage_store(sw.store_id)) OR is_admin()))))';
            ELSIF v_pol.policyname = 'Blog posts public published read policy' THEN
                v_expected_cmd := 'SELECT';
                v_expected_roles := ARRAY['anon', 'authenticated']::name[];
                v_expected_q := '((status = ''published'') AND is_website_publicly_live(website_id))';
                v_expected_wc := NULL;
            ELSIF v_pol.policyname = 'Blog posts public published select policy' THEN
                v_expected_cmd := 'SELECT';
                v_expected_roles := ARRAY['anon', 'authenticated']::name[];
                v_expected_q := '((status = ''published'') AND is_website_subscription_active(website_id) AND (EXISTS (SELECT 1 FROM subscribed_websites sw WHERE ((sw.id = website_blog_posts.website_id) AND (sw.deployment_status = ''live'')))))';
                v_expected_wc := NULL;
            ELSIF v_pol.policyname = 'Blog posts service role policy' THEN
                v_expected_cmd := 'ALL';
                v_expected_roles := ARRAY['service_role']::name[];
                v_expected_q := 'true';
                v_expected_wc := 'true';
            END IF;
        END IF;

        v_pol_match := (
            v_expected_cmd IS NOT NULL
            AND v_pol.permissive = 'PERMISSIVE'
            AND v_pol.cmd IS NOT DISTINCT FROM v_expected_cmd
            AND v_pol.roles IS NOT DISTINCT FROM v_expected_roles
            AND v_pol.norm_qual IS NOT DISTINCT FROM v_expected_q
            AND v_pol.norm_with_check IS NOT DISTINCT FROM v_expected_wc
        );

        IF v_pol_match THEN
            v_pass := v_pass + 1;
            RAISE NOTICE '[PASS] 3. Policy Verified: "%" (% | roles=%)',
                v_pol.policyname, v_pol.cmd, v_pol.roles;
        ELSE
            v_all_policies_valid := false;
            v_fail := v_fail + 1;
            RAISE WARNING '[FAIL] 3. Policy Mismatch: "%" (permissive=%, cmd=%, roles=%, qual=%, with_check=%)',
                v_pol.policyname, v_pol.permissive, v_pol.cmd, v_pol.roles, v_pol.norm_qual, v_pol.norm_with_check;
        END IF;
    END LOOP;

    IF v_pol_count = 0 OR (v_detected_state = 'INVALID / MIXED' AND v_all_policies_valid) THEN
        v_fail := v_fail + 1;
        RAISE WARNING '[FAIL] 3. Policy Expression Verification: Invalid or empty policy set.';
    END IF;

    -- ------------------------------------------------------------------------
    -- Check 4: Immutable can_author_website_blog(uuid) full body, metadata, ACL
    -- ------------------------------------------------------------------------
    SELECT
        pg_catalog.format_type(p.prorettype, NULL) AS ret_type,
        pg_catalog.pg_get_userbyid(p.proowner) AS owner_name,
        l.lanname AS lang_name,
        p.prosecdef,
        p.provolatile,
        p.proconfig,
        p.proacl,
        p.prosrc
    INTO v_cab
    FROM pg_catalog.pg_proc p
    JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
    JOIN pg_catalog.pg_language l ON l.oid = p.prolang
    WHERE n.nspname = 'public'
      AND p.proname = 'can_author_website_blog'
      AND pg_catalog.oidvectortypes(p.proargtypes) = 'uuid';

    IF NOT FOUND THEN
        v_fail := v_fail + 1;
        RAISE WARNING '[FAIL] 4. can_author_website_blog(uuid): Function not found.';
    ELSE
        SELECT EXISTS (
            SELECT 1
            FROM pg_catalog.aclexplode(COALESCE(v_cab.proacl, pg_catalog.acldefault('f', (
                SELECT p2.proowner FROM pg_catalog.pg_proc p2 JOIN pg_catalog.pg_namespace n2 ON n2.oid = p2.pronamespace
                WHERE n2.nspname = 'public' AND p2.proname = 'can_author_website_blog' AND pg_catalog.oidvectortypes(p2.proargtypes) = 'uuid'
            )))) x
            WHERE x.grantee = 0 OR x.is_grantable IS TRUE
        ) INTO v_cab_has_public_or_grantable;

        SELECT array_agg(
            pg_catalog.format(
                '%s:%s:%s',
                CASE WHEN x.grantee = 0 THEN 'PUBLIC' ELSE COALESCE(r.rolname, x.grantee::text) END,
                x.privilege_type,
                pg_catalog.pg_get_userbyid(x.grantor)
            )
            ORDER BY
                CASE WHEN x.grantee = 0 THEN 'PUBLIC' ELSE COALESCE(r.rolname, x.grantee::text) END COLLATE "C",
                x.privilege_type COLLATE "C",
                pg_catalog.pg_get_userbyid(x.grantor) COLLATE "C"
        )
        INTO v_cab_acl
        FROM pg_catalog.aclexplode(COALESCE(v_cab.proacl, pg_catalog.acldefault('f', (
            SELECT proowner FROM pg_catalog.pg_proc WHERE oid = (
                SELECT p2.oid FROM pg_catalog.pg_proc p2 JOIN pg_catalog.pg_namespace n2 ON n2.oid = p2.pronamespace
                WHERE n2.nspname = 'public' AND p2.proname = 'can_author_website_blog' AND pg_catalog.oidvectortypes(p2.proargtypes) = 'uuid'
            )
        )))) x
        LEFT JOIN pg_catalog.pg_roles r ON r.oid = x.grantee;

        v_cab_body := pg_catalog.btrim(pg_catalog.regexp_replace(pg_catalog.replace(COALESCE(v_cab.prosrc, ''), E'\r', ''), '\s+', ' ', 'g'));

        IF v_cab.ret_type = 'boolean'
           AND v_cab.owner_name = 'postgres'
           AND v_cab.lang_name = 'plpgsql'
           AND v_cab.prosecdef IS TRUE
           AND v_cab.provolatile = 's'
           AND ('search_path=pg_catalog, public, pg_temp' = ANY(COALESCE(v_cab.proconfig, ARRAY[]::text[]))) THEN
            v_pass := v_pass + 1;
            RAISE NOTICE '[PASS] 4a. can_author_website_blog(uuid) Metadata: owner=postgres, plpgsql, SECURITY DEFINER, STABLE, search_path intact';
        ELSE
            v_fail := v_fail + 1;
            RAISE WARNING '[FAIL] 4a. can_author_website_blog(uuid) Metadata: ret=%, owner=%, lang=%, secdef=%, vol=%, config=%',
                v_cab.ret_type, v_cab.owner_name, v_cab.lang_name, v_cab.prosecdef, v_cab.provolatile, v_cab.proconfig;
        END IF;

        IF v_cab.proacl IS NOT NULL AND NOT v_cab_has_public_or_grantable AND v_cab_acl IS NOT DISTINCT FROM v_expected_acl THEN
            v_pass := v_pass + 1;
            RAISE NOTICE '[PASS] 4b. can_author_website_blog(uuid) ACL: exact match (%)', array_to_string(v_cab_acl, ', ');
        ELSE
            v_fail := v_fail + 1;
            RAISE WARNING '[FAIL] 4b. can_author_website_blog(uuid) ACL: proacl_null=%, public_or_grantable=%, found=%',
                (v_cab.proacl IS NULL), v_cab_has_public_or_grantable, COALESCE(array_to_string(v_cab_acl, ', '), '<NULL>');
        END IF;

        IF v_cab_body IS NOT DISTINCT FROM v_expected_cab_body THEN
            v_pass := v_pass + 1;
            RAISE NOTICE '[PASS] 4c. can_author_website_blog(uuid) Full Body: matches verified Production definition';
        ELSE
            v_fail := v_fail + 1;
            RAISE WARNING '[FAIL] 4c. can_author_website_blog(uuid) Full Body: differs from verified Production definition';
        END IF;
    END IF;

    -- ------------------------------------------------------------------------
    -- Check 5: Subscription & Public Live Helper Definitions, Metadata & ACLs
    -- ------------------------------------------------------------------------
    FOR v_fn IN
        SELECT
            p.oid,
            p.proname,
            pg_catalog.format_type(p.prorettype, NULL) AS ret_type,
            pg_catalog.pg_get_userbyid(p.proowner) AS owner_name,
            l.lanname AS lang_name,
            p.prosecdef,
            p.provolatile,
            p.proconfig,
            p.proargnames,
            p.proacl,
            p.proowner,
            p.prosrc
        FROM pg_catalog.pg_proc p
        JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
        JOIN pg_catalog.pg_language l ON l.oid = p.prolang
        WHERE n.nspname = 'public'
          AND p.proname IN ('is_website_subscription_active', 'is_website_publicly_live')
          AND pg_catalog.oidvectortypes(p.proargtypes) = 'uuid'
        ORDER BY p.proname
    LOOP
        SELECT EXISTS (
            SELECT 1
            FROM pg_catalog.aclexplode(COALESCE(v_fn.proacl, pg_catalog.acldefault('f', v_fn.proowner))) x
            WHERE x.grantee = 0 OR x.is_grantable IS TRUE
        ) INTO v_fn_has_public_or_grantable;

        SELECT array_agg(
            pg_catalog.format(
                '%s:%s:%s',
                CASE WHEN x.grantee = 0 THEN 'PUBLIC' ELSE COALESCE(r.rolname, x.grantee::text) END,
                x.privilege_type,
                pg_catalog.pg_get_userbyid(x.grantor)
            )
            ORDER BY
                CASE WHEN x.grantee = 0 THEN 'PUBLIC' ELSE COALESCE(r.rolname, x.grantee::text) END COLLATE "C",
                x.privilege_type COLLATE "C",
                pg_catalog.pg_get_userbyid(x.grantor) COLLATE "C"
        )
        INTO v_fn_acl
        FROM pg_catalog.aclexplode(COALESCE(v_fn.proacl, pg_catalog.acldefault('f', v_fn.proowner))) x
        LEFT JOIN pg_catalog.pg_roles r ON r.oid = x.grantee;

        v_fn_src := pg_catalog.btrim(pg_catalog.regexp_replace(pg_catalog.replace(COALESCE(NULLIF(pg_catalog.btrim(COALESCE(v_fn.prosrc, '')), ''), pg_catalog.pg_get_functiondef(v_fn.oid)), E'\r', ''), '\s+', ' ', 'g'));

        IF v_fn.proname = 'is_website_subscription_active' THEN
            v_sub_found := true;
            v_sub_oid_found := v_fn.oid;
            IF v_fn.ret_type = 'boolean'
               AND v_fn.owner_name = 'postgres'
               AND v_fn.prosecdef IS TRUE
               AND v_fn.provolatile = 's'
               AND ('search_path=pg_catalog, public, pg_temp' = ANY(COALESCE(v_fn.proconfig, ARRAY[]::text[])))
               AND v_fn.proargnames IS NOT DISTINCT FROM ARRAY['p_website_id']::text[]
               AND v_fn.proacl IS NOT NULL
               AND NOT v_fn_has_public_or_grantable
               AND v_fn_acl IS NOT DISTINCT FROM v_expected_acl THEN
                v_pass := v_pass + 1;
                RAISE NOTICE '[PASS] 5a. is_website_subscription_active(uuid) Metadata & ACL: valid';
            ELSE
                v_fail := v_fail + 1;
                RAISE WARNING '[FAIL] 5a. is_website_subscription_active(uuid) Metadata & ACL: owner=%, secdef=%, vol=%, argnames=%, proacl_null=%, public_or_grantable=%, acl=%',
                    v_fn.owner_name, v_fn.prosecdef, v_fn.provolatile, v_fn.proargnames, (v_fn.proacl IS NULL), v_fn_has_public_or_grantable, v_fn_acl;
            END IF;

            IF v_detected_state = 'HARDENED (7 policies)' THEN
                IF v_fn.lang_name = 'sql'
                   AND v_fn_src IS NOT DISTINCT FROM v_expected_sub_body
                   AND position('next_billing_date' IN v_fn_src) = 0
                   AND position('current_period_end' IN v_fn_src) = 0 THEN
                    v_pass := v_pass + 1;
                    RAISE NOTICE '[PASS] 5b. is_website_subscription_active(uuid) Definition: matches exact hardened rule';
                ELSE
                    v_fail := v_fail + 1;
                    RAISE WARNING '[FAIL] 5b. is_website_subscription_active(uuid) Definition: unexpected body or language (%) in HARDENED state', v_fn.lang_name;
                END IF;
            ELSIF v_detected_state = 'BASELINE (11 policies)' THEN
                IF v_fn.lang_name = 'plpgsql' AND v_fn_src IS NOT DISTINCT FROM v_expected_baseline_sub_body THEN
                    v_pass := v_pass + 1;
                    RAISE NOTICE '[PASS] 5b. is_website_subscription_active(uuid) Definition: matches verified pre-hardening Production baseline (historical broken plpgsql baseline referencing next_billing_date)';
                ELSE
                    v_fail := v_fail + 1;
                    RAISE WARNING '[FAIL] 5b. is_website_subscription_active(uuid) Definition: language (%) or body differs from verified Production baseline (%)',
                        v_fn.lang_name, v_fn_src;
                END IF;
            ELSE
                v_not_asserted := v_not_asserted + 1;
                RAISE NOTICE '[NOT ASSERTED] 5b. is_website_subscription_active(uuid): skipped because policy state is INVALID / MIXED';
            END IF;
        ELSE
            v_live_found := true;
            v_live_oid_found := v_fn.oid;
            IF v_fn.ret_type = 'boolean'
               AND v_fn.owner_name = 'postgres'
               AND v_fn.prosecdef IS TRUE
               AND v_fn.provolatile = 's'
               AND ('search_path=pg_catalog, public, pg_temp' = ANY(COALESCE(v_fn.proconfig, ARRAY[]::text[])))
               AND v_fn.proargnames IS NOT DISTINCT FROM ARRAY['p_website_id']::text[]
               AND v_fn.proacl IS NOT NULL
               AND NOT v_fn_has_public_or_grantable
               AND v_fn_acl IS NOT DISTINCT FROM v_expected_acl THEN
                v_pass := v_pass + 1;
                RAISE NOTICE '[PASS] 5c. is_website_publicly_live(uuid) Metadata & ACL: valid';
            ELSE
                v_fail := v_fail + 1;
                RAISE WARNING '[FAIL] 5c. is_website_publicly_live(uuid) Metadata & ACL: owner=%, secdef=%, vol=%, argnames=%, proacl_null=%, public_or_grantable=%, acl=%',
                    v_fn.owner_name, v_fn.prosecdef, v_fn.provolatile, v_fn.proargnames, (v_fn.proacl IS NULL), v_fn_has_public_or_grantable, v_fn_acl;
            END IF;

            IF v_detected_state = 'HARDENED (7 policies)' THEN
                IF v_fn.lang_name = 'sql' AND v_fn_src IS NOT DISTINCT FROM v_expected_live_body THEN
                    v_pass := v_pass + 1;
                    RAISE NOTICE '[PASS] 5d. is_website_publicly_live(uuid) Definition: matches exact hardened rule';
                ELSE
                    v_fail := v_fail + 1;
                    RAISE WARNING '[FAIL] 5d. is_website_publicly_live(uuid) Definition: unexpected body or language (%) in HARDENED state', v_fn.lang_name;
                END IF;
            ELSIF v_detected_state = 'BASELINE (11 policies)' THEN
                IF v_fn.lang_name = 'sql' AND v_fn_src IS NOT DISTINCT FROM v_expected_baseline_live_body THEN
                    v_pass := v_pass + 1;
                    RAISE NOTICE '[PASS] 5d. is_website_publicly_live(uuid) Definition: matches verified pre-hardening Production baseline';
                ELSE
                    v_fail := v_fail + 1;
                    RAISE WARNING '[FAIL] 5d. is_website_publicly_live(uuid) Definition: language (%) or body differs from verified Production baseline (%)',
                        v_fn.lang_name, v_fn_src;
                END IF;
            ELSE
                v_not_asserted := v_not_asserted + 1;
                RAISE NOTICE '[NOT ASSERTED] 5d. is_website_publicly_live(uuid): skipped because policy state is INVALID / MIXED';
            END IF;
        END IF;
    END LOOP;

    IF NOT v_sub_found OR NOT v_live_found THEN
        v_fail := v_fail + 1;
        RAISE WARNING '[FAIL] 5. Helper Presence: sub_found=%, live_found=%', v_sub_found, v_live_found;
    END IF;

    -- ------------------------------------------------------------------------
    -- Check 6: Prerequisite Security Functions
    -- ------------------------------------------------------------------------
    SELECT array_agg(req_sig ORDER BY req_sig)
    INTO v_missing_prereqs
    FROM unnest(ARRAY['public.is_admin()', 'public.can_manage_store(uuid)', 'public.can_access_store(uuid)']) AS req_sig
    WHERE pg_catalog.to_regprocedure(req_sig) IS NULL;

    IF v_missing_prereqs IS NULL THEN
        v_pass := v_pass + 1;
        RAISE NOTICE '[PASS] 6. Prerequisite Functions: is_admin(), can_manage_store(uuid), can_access_store(uuid) present';
    ELSE
        v_fail := v_fail + 1;
        RAISE WARNING '[FAIL] 6. Prerequisite Functions Missing: %', array_to_string(v_missing_prereqs, ', ');
    END IF;

    -- ------------------------------------------------------------------------
    -- Check 7: Table Grants & Unexpected Privileges on public.website_blog_posts
    -- ------------------------------------------------------------------------
    IF v_blog_oid IS NOT NULL THEN
        SELECT EXISTS (
            SELECT 1
            FROM pg_catalog.aclexplode(COALESCE(v_relacl, pg_catalog.acldefault('r', (SELECT relowner FROM pg_catalog.pg_class WHERE oid = v_blog_oid)))) x
            WHERE x.grantee = 0
        ) INTO v_public_privs_exist;

        SELECT array_agg(x.privilege_type ORDER BY x.privilege_type COLLATE "C")
        INTO v_anon_privs
        FROM pg_catalog.aclexplode(COALESCE(v_relacl, pg_catalog.acldefault('r', (SELECT relowner FROM pg_catalog.pg_class WHERE oid = v_blog_oid)))) x
        JOIN pg_catalog.pg_roles r ON r.oid = x.grantee
        WHERE r.rolname = 'anon';

        SELECT array_agg(x.privilege_type ORDER BY x.privilege_type COLLATE "C")
        INTO v_auth_privs
        FROM pg_catalog.aclexplode(COALESCE(v_relacl, pg_catalog.acldefault('r', (SELECT relowner FROM pg_catalog.pg_class WHERE oid = v_blog_oid)))) x
        JOIN pg_catalog.pg_roles r ON r.oid = x.grantee
        WHERE r.rolname = 'authenticated';

        SELECT array_agg(DISTINCT r.rolname ORDER BY r.rolname)
        INTO v_unexpected_grantees
        FROM pg_catalog.aclexplode(COALESCE(v_relacl, pg_catalog.acldefault('r', (SELECT relowner FROM pg_catalog.pg_class WHERE oid = v_blog_oid)))) x
        LEFT JOIN pg_catalog.pg_roles r ON r.oid = x.grantee
        WHERE x.grantee <> 0
          AND COALESCE(r.rolname, '') NOT IN ('postgres', 'anon', 'authenticated', 'service_role');

        IF NOT v_public_privs_exist
           AND v_anon_privs IS NOT DISTINCT FROM ARRAY['SELECT']::text[]
           AND pg_catalog.has_table_privilege('anon', 'public.website_blog_posts', 'SELECT')
           AND NOT pg_catalog.has_table_privilege('anon', 'public.website_blog_posts', 'INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
           AND v_auth_privs IS NOT DISTINCT FROM ARRAY['DELETE', 'INSERT', 'SELECT', 'UPDATE']::text[]
           AND pg_catalog.has_table_privilege('authenticated', 'public.website_blog_posts', 'SELECT, INSERT, UPDATE, DELETE')
           AND NOT pg_catalog.has_table_privilege('authenticated', 'public.website_blog_posts', 'TRUNCATE, REFERENCES, TRIGGER')
           AND pg_catalog.has_table_privilege('service_role', 'public.website_blog_posts', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
           AND pg_catalog.has_table_privilege('postgres', 'public.website_blog_posts', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
           AND v_unexpected_grantees IS NULL THEN
            v_pass := v_pass + 1;
            RAISE NOTICE '[PASS] 7. Table Grants Baseline: anon=SELECT only, authenticated=CRUD, service_role=ALL, PUBLIC=none, unexpected_roles=none';
        ELSE
            v_fail := v_fail + 1;
            RAISE WARNING '[FAIL] 7. Table Grants Baseline: public=%, anon=%, auth=%, unexpected=%',
                v_public_privs_exist, v_anon_privs, v_auth_privs, v_unexpected_grantees;
        END IF;
    ELSE
        v_not_asserted := v_not_asserted + 1;
        RAISE NOTICE '[NOT ASSERTED] 7. Table Grants Baseline: skipped because public.website_blog_posts is missing';
    END IF;

    -- ------------------------------------------------------------------------
    -- Check 8: subscribed_websites Required Columns, Types & Deployment CHECK
    -- ------------------------------------------------------------------------
    SELECT c.oid INTO v_sub_oid
    FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname = 'subscribed_websites' AND c.relkind = 'r';

    SELECT array_agg(req_col ORDER BY req_col)
    INTO v_missing_cols
    FROM unnest(ARRAY['id', 'user_id', 'store_id', 'payment_status', 'status', 'deployment_status', 'grace_period_end']) AS req_col
    WHERE NOT EXISTS (
        SELECT 1 FROM information_schema.columns col
        WHERE col.table_schema = 'public' AND col.table_name = 'subscribed_websites' AND col.column_name = req_col
    );

    SELECT EXISTS (
        SELECT 1 FROM information_schema.columns col
        WHERE col.table_schema = 'public' AND col.table_name = 'subscribed_websites'
          AND (
              (col.column_name IN ('id', 'user_id', 'store_id') AND col.data_type <> 'uuid')
              OR (col.column_name IN ('payment_status', 'status', 'deployment_status') AND col.data_type NOT IN ('text', 'character varying'))
              OR (col.column_name = 'grace_period_end' AND col.data_type NOT IN ('timestamp with time zone', 'timestamp without time zone'))
          )
    ) INTO v_type_mismatch;

    SELECT pg_catalog.pg_get_constraintdef(con.oid)
    INTO v_chk_def
    FROM pg_catalog.pg_constraint con
    WHERE con.conrelid = v_sub_oid
      AND con.contype = 'c'
      AND pg_catalog.pg_get_constraintdef(con.oid) LIKE '%deployment_status%'
    ORDER BY con.conname
    LIMIT 1;

    IF v_sub_oid IS NOT NULL
       AND v_missing_cols IS NULL
       AND NOT v_type_mismatch
       AND v_chk_def IS NOT NULL
       AND position('deploying' IN v_chk_def) > 0
       AND position('ready' IN v_chk_def) > 0
       AND position('failed' IN v_chk_def) > 0
       AND position('live' IN v_chk_def) > 0
       AND position('maintenance' IN v_chk_def) > 0
       AND position('suspended' IN v_chk_def) > 0
       AND position('provisioning' IN v_chk_def) > 0 THEN
        v_pass := v_pass + 1;
        RAISE NOTICE '[PASS] 8. subscribed_websites Schema & Deployment CHECK: all required columns, types, and 7 statuses verified';
    ELSE
        v_fail := v_fail + 1;
        RAISE WARNING '[FAIL] 8. subscribed_websites Schema & Deployment CHECK: sub_oid=%, missing=%, type_mismatch=%, chk=%',
            v_sub_oid, v_missing_cols, v_type_mismatch, v_chk_def;
    END IF;

    -- ------------------------------------------------------------------------
    -- Check 9: Strict Helper Dependency Allowlist Assertion (Separate from Inventory)
    -- ------------------------------------------------------------------------
    IF NOT v_sub_found OR NOT v_live_found THEN
        v_not_asserted := v_not_asserted + 1;
        RAISE NOTICE '[NOT ASSERTED] 9. Helper Dependency Allowlist: helper function(s) missing';
    ELSIF v_detected_state NOT IN ('HARDENED (7 policies)', 'BASELINE (11 policies)') THEN
        v_not_asserted := v_not_asserted + 1;
        RAISE NOTICE '[NOT ASSERTED] 9. Helper Dependency Allowlist: policy state is INVALID / MIXED';
    ELSE
        SELECT array_agg(DISTINCT
            pg_catalog.format(
                '%s->%s [class=%s, deptype=%s, schema=%s, identity=%s]',
                p_ref.proname,
                COALESCE(id_obj.type, 'unknown'),
                d.classid::regclass::text,
                d.deptype,
                COALESCE(
                    pol_ns.nspname,
                    fn_ns.nspname,
                    rw_ns.nspname,
                    trig_ns.nspname,
                    con_ns.nspname,
                    attr_ns.nspname,
                    id_obj.schema,
                    '<unknown>'
                ),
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
                )
            )
        )
        INTO v_unexpected_deps
        FROM pg_catalog.pg_depend d
        JOIN pg_catalog.pg_proc p_ref ON p_ref.oid = d.refobjid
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
        WHERE d.refclassid = 'pg_proc'::regclass
          AND d.refobjid IN (v_sub_oid_found, v_live_oid_found)
          AND NOT (
              (
                  p_ref.proname = 'is_website_subscription_active'
                  AND (
                      (
                          d.classid = 'pg_policy'::regclass
                          AND pol_ns.nspname = 'public'
                          AND pol_cls.relname = 'website_blog_posts'
                          AND pol_cls.relkind = 'r'
                          AND (
                              (v_detected_state = 'HARDENED (7 policies)' AND pol.polname IN (
                                  'Author Insert Blog Posts',
                                  'Author Update Blog Posts',
                                  'Author Delete Blog Posts'
                              ))
                              OR (v_detected_state = 'BASELINE (11 policies)' AND pol.polname IN (
                                  'Blog posts active sub delete policy',
                                  'Blog posts active sub insert policy',
                                  'Blog posts active sub update policy',
                                  'Blog posts public published select policy'
                              ))
                          )
                      )
                      OR (
                          v_detected_state = 'HARDENED (7 policies)'
                          AND d.classid = 'pg_proc'::regclass
                          AND d.objid <> p_ref.oid
                          AND fn_ns.nspname = 'public'
                          AND fn_dep.proname = 'is_website_publicly_live'
                          AND pg_catalog.oidvectortypes(fn_dep.proargtypes) = 'uuid'
                      )
                  )
              )
              OR (
                  p_ref.proname = 'is_website_publicly_live'
                  AND d.classid = 'pg_policy'::regclass
                  AND pol_ns.nspname = 'public'
                  AND pol_cls.relname = 'website_blog_posts'
                  AND pol_cls.relkind = 'r'
                  AND (
                      (v_detected_state = 'HARDENED (7 policies)' AND pol.polname IN ('Public Select Published Blog Posts'))
                      OR (v_detected_state = 'BASELINE (11 policies)' AND pol.polname IN ('Blog posts public published read policy'))
                  )
              )
          );

        IF v_unexpected_deps IS NULL THEN
            v_pass := v_pass + 1;
            RAISE NOTICE '[PASS] 9. Helper Dependency Allowlist: all pg_depend dependents match exact % allowlist', v_detected_state;
        ELSE
            v_fail := v_fail + 1;
            RAISE WARNING '[FAIL] 9. Helper Dependency Allowlist: unexpected or unclassified dependent(s): %',
                array_to_string(v_unexpected_deps, '; ');
        END IF;
    END IF;

    -- Separate read-only inventory notice (NEVER counted in TOTAL PASS / TOTAL FAIL / TOTAL NOT ASSERTED)
    SELECT string_agg(
        pg_catalog.format('%s -> %s [%s]', p.proname, COALESCE(NULLIF(id_obj.identity, ''), d.objid::text), d.deptype),
        '; ' ORDER BY p.proname, d.classid::regclass::text
    )
    INTO v_dep_summary
    FROM pg_catalog.pg_depend d
    JOIN pg_catalog.pg_proc p ON p.oid = d.refobjid
    JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
    LEFT JOIN pg_catalog.pg_identify_object(d.classid, d.objid, d.objsubid) id_obj ON true
    WHERE d.refclassid = 'pg_proc'::regclass
      AND n.nspname = 'public'
      AND p.proname IN ('can_author_website_blog', 'is_website_subscription_active', 'is_website_publicly_live');

    RAISE NOTICE '[INVENTORY ONLY - NOT AN ASSERTION] Catalog pg_depend Summary: %',
        COALESCE(v_dep_summary, 'none');

    RAISE NOTICE '============================================================================';
    RAISE NOTICE 'DETECTED STATE = %', v_detected_state;
    RAISE NOTICE 'TOTAL PASS = %', v_pass;
    RAISE NOTICE 'TOTAL FAIL = %', v_fail;
    RAISE NOTICE 'TOTAL NOT ASSERTED = %', v_not_asserted;
    RAISE NOTICE 'FINAL STATUS = %',
        CASE
            WHEN v_fail > 0 THEN 'FAIL'
            WHEN v_not_asserted > 0 THEN 'INCOMPLETE'
            ELSE 'PASS'
        END;
    RAISE NOTICE '============================================================================';
END $$;

-- ============================================================================
-- READ-ONLY DIAGNOSTIC QUERIES (Inspectable in SQL Editor / PGlite)
-- ============================================================================

-- 1. Active RLS Policies on public.website_blog_posts
SELECT
    policyname,
    permissive,
    roles::text[] AS roles,
    cmd,
    qual,
    with_check
FROM pg_catalog.pg_policies
WHERE schemaname = 'public' AND tablename = 'website_blog_posts'
ORDER BY policyname;

-- 2. Helper Functions Metadata, ACLs & Source Bodies
SELECT
    p.proname,
    pg_catalog.oidvectortypes(p.proargtypes) AS arg_types,
    pg_catalog.pg_get_userbyid(p.proowner) AS owner,
    l.lanname AS language,
    p.prosecdef AS security_definer,
    p.provolatile AS volatility,
    p.proconfig,
    p.proargnames,
    p.proacl::text[] AS proacl,
    pg_catalog.btrim(pg_catalog.regexp_replace(pg_catalog.replace(COALESCE(NULLIF(pg_catalog.btrim(COALESCE(p.prosrc, '')), ''), pg_catalog.pg_get_functiondef(p.oid)), E'\r', ''), '\s+', ' ', 'g')) AS normalized_prosrc
FROM pg_catalog.pg_proc p
JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
JOIN pg_catalog.pg_language l ON l.oid = p.prolang
WHERE n.nspname = 'public'
  AND p.proname IN ('can_author_website_blog', 'is_website_subscription_active', 'is_website_publicly_live')
ORDER BY p.proname;

-- 3. Table Grants on public.website_blog_posts
SELECT
    CASE WHEN x.grantee = 0 THEN 'PUBLIC' ELSE COALESCE(r.rolname, x.grantee::text) END AS grantee,
    array_agg(x.privilege_type ORDER BY x.privilege_type COLLATE "C") AS privileges
FROM pg_catalog.pg_class c
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
CROSS JOIN LATERAL pg_catalog.aclexplode(COALESCE(c.relacl, pg_catalog.acldefault('r', c.relowner))) x
LEFT JOIN pg_catalog.pg_roles r ON r.oid = x.grantee
WHERE n.nspname = 'public' AND c.relname = 'website_blog_posts'
GROUP BY 1
ORDER BY (CASE WHEN x.grantee = 0 THEN 'PUBLIC' ELSE COALESCE(r.rolname, x.grantee::text) END) COLLATE "C";

-- 4. Function Dependency Inventory (INVENTORY ONLY / NOT COUNTED AS ASSERTION)
SELECT
    p.proname AS referenced_function,
    cls_dep.relname AS dependent_class_kind,
    COALESCE(pol.polname, fn_dep.proname, rel_dep.relname, NULLIF(id_obj.identity, ''), d.objid::text) AS dependent_object,
    d.deptype
FROM pg_catalog.pg_depend d
JOIN pg_catalog.pg_proc p ON p.oid = d.refobjid
JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
LEFT JOIN pg_catalog.pg_identify_object(d.classid, d.objid, d.objsubid) id_obj ON true
LEFT JOIN pg_catalog.pg_class cls_dep ON cls_dep.oid = d.classid
LEFT JOIN pg_catalog.pg_policy pol ON d.classid = 'pg_policy'::regclass AND pol.oid = d.objid
LEFT JOIN pg_catalog.pg_proc fn_dep ON d.classid = 'pg_proc'::regclass AND fn_dep.oid = d.objid
LEFT JOIN pg_catalog.pg_class rel_dep ON d.classid = 'pg_class'::regclass AND rel_dep.oid = d.objid
WHERE d.refclassid = 'pg_proc'::regclass
  AND n.nspname = 'public'
  AND p.proname IN ('can_author_website_blog', 'is_website_subscription_active', 'is_website_publicly_live')
ORDER BY p.proname, dependent_class_kind, dependent_object;
