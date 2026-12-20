-- ============================================================================
-- Migration: 20261213_blog_rls_subscription_hardening.sql
-- Project: GoAMAAS Production (Supabase Ref: rqmgnewipgqgmvzpbrfn)
-- Target Table: public.website_blog_posts
-- Subscription Table: public.subscribed_websites
-- Description: Production-ready RLS hardening migration for website_blog_posts.
--              Verifies schema, deployment constraint, table grants, exact
--              11 original Production policies, exact can_author_website_blog(uuid)
--              metadata/ACL/body, and exact verified Production baselines for
--              is_website_subscription_active(uuid) (historical broken plpgsql
--              baseline referencing next_billing_date) and
--              is_website_publicly_live(uuid) (sql) before making any changes.
--              Refactors only those two helpers safely without touching
--              can_author_website_blog(uuid), replaces the 11 original policies
--              with the 7 hardened policies, and runs exact postflight assertions.
-- ============================================================================

BEGIN;

-- ============================================================================
-- 0. STRICT PREFLIGHT ASSERTS
-- ============================================================================

-- 0.1 Verify target tables, required columns/types, deployment constraint,
--     RLS / FORCE RLS state, and table grant baseline on public.website_blog_posts
DO $$
DECLARE
    v_blog_oid oid;
    v_sub_oid oid;
    v_rls_enabled boolean;
    v_force_rls boolean;
    v_relacl aclitem[];
    v_missing_cols text[];
    v_chk_def text;
    v_unexpected_grantees text[];
    v_anon_privs text[];
    v_auth_privs text[];
BEGIN
    SELECT c.oid, c.relrowsecurity, c.relforcerowsecurity, c.relacl
    INTO v_blog_oid, v_rls_enabled, v_force_rls, v_relacl
    FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname = 'website_blog_posts' AND c.relkind = 'r';

    IF v_blog_oid IS NULL THEN
        RAISE EXCEPTION 'Preflight Failure: Table public.website_blog_posts does not exist.';
    END IF;

    IF v_rls_enabled IS NOT TRUE THEN
        RAISE EXCEPTION 'Preflight Failure: RLS is not enabled on public.website_blog_posts.';
    END IF;

    IF v_force_rls IS NOT FALSE THEN
        RAISE EXCEPTION 'Preflight Failure: FORCE RLS is unexpectedly enabled on public.website_blog_posts.';
    END IF;

    -- Required columns on public.website_blog_posts
    SELECT array_agg(req_col ORDER BY req_col)
    INTO v_missing_cols
    FROM unnest(ARRAY['id', 'website_id', 'user_id', 'store_id', 'status']) AS req_col
    WHERE NOT EXISTS (
        SELECT 1
        FROM information_schema.columns col
        WHERE col.table_schema = 'public'
          AND col.table_name = 'website_blog_posts'
          AND col.column_name = req_col
    );

    IF v_missing_cols IS NOT NULL THEN
        RAISE EXCEPTION 'Preflight Failure: public.website_blog_posts missing required columns: %.',
            array_to_string(v_missing_cols, ', ');
    END IF;

    -- Verify public.subscribed_websites exists and has required columns & compatible types
    SELECT c.oid
    INTO v_sub_oid
    FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname = 'subscribed_websites' AND c.relkind = 'r';

    IF v_sub_oid IS NULL THEN
        RAISE EXCEPTION 'Preflight Failure: Table public.subscribed_websites does not exist.';
    END IF;

    SELECT array_agg(req_col ORDER BY req_col)
    INTO v_missing_cols
    FROM unnest(ARRAY['id', 'user_id', 'store_id', 'payment_status', 'status', 'deployment_status', 'grace_period_end']) AS req_col
    WHERE NOT EXISTS (
        SELECT 1
        FROM information_schema.columns col
        WHERE col.table_schema = 'public'
          AND col.table_name = 'subscribed_websites'
          AND col.column_name = req_col
    );

    IF v_missing_cols IS NOT NULL THEN
        RAISE EXCEPTION 'Preflight Failure: public.subscribed_websites missing required columns: %.',
            array_to_string(v_missing_cols, ', ');
    END IF;

    IF EXISTS (
        SELECT 1
        FROM information_schema.columns col
        WHERE col.table_schema = 'public'
          AND col.table_name = 'subscribed_websites'
          AND (
              (col.column_name IN ('id', 'user_id', 'store_id') AND col.data_type <> 'uuid')
              OR (col.column_name IN ('payment_status', 'status', 'deployment_status') AND col.data_type NOT IN ('text', 'character varying'))
              OR (col.column_name = 'grace_period_end' AND col.data_type NOT IN ('timestamp with time zone', 'timestamp without time zone'))
          )
    ) THEN
        RAISE EXCEPTION 'Preflight Failure: Column data type mismatch detected on public.subscribed_websites.';
    END IF;

    -- Verify deployment_status CHECK constraint contains the verified 7-value set
    SELECT pg_catalog.pg_get_constraintdef(con.oid)
    INTO v_chk_def
    FROM pg_catalog.pg_constraint con
    WHERE con.conrelid = v_sub_oid
      AND con.contype = 'c'
      AND pg_catalog.pg_get_constraintdef(con.oid) LIKE '%deployment_status%'
    ORDER BY con.conname
    LIMIT 1;

    IF v_chk_def IS NULL THEN
        RAISE EXCEPTION 'Preflight Failure: Deployment status CHECK constraint missing on public.subscribed_websites.';
    END IF;

    IF position('deploying' IN v_chk_def) = 0
       OR position('ready' IN v_chk_def) = 0
       OR position('failed' IN v_chk_def) = 0
       OR position('live' IN v_chk_def) = 0
       OR position('maintenance' IN v_chk_def) = 0
       OR position('suspended' IN v_chk_def) = 0
       OR position('provisioning' IN v_chk_def) = 0 THEN
        RAISE EXCEPTION 'Preflight Failure: Deployment status CHECK constraint (%) does not match expected statuses.', v_chk_def;
    END IF;

    -- Verify table privilege baseline on public.website_blog_posts
    IF EXISTS (
        SELECT 1
        FROM pg_catalog.aclexplode(COALESCE(v_relacl, pg_catalog.acldefault('r', (SELECT relowner FROM pg_catalog.pg_class WHERE oid = v_blog_oid)))) x
        WHERE x.grantee = 0
    ) THEN
        RAISE EXCEPTION 'Preflight Failure: PUBLIC holds unexpected table privileges on public.website_blog_posts.';
    END IF;

    SELECT array_agg(x.privilege_type ORDER BY x.privilege_type COLLATE "C")
    INTO v_anon_privs
    FROM pg_catalog.aclexplode(COALESCE(v_relacl, pg_catalog.acldefault('r', (SELECT relowner FROM pg_catalog.pg_class WHERE oid = v_blog_oid)))) x
    JOIN pg_catalog.pg_roles r ON r.oid = x.grantee
    WHERE r.rolname = 'anon';

    IF v_anon_privs IS DISTINCT FROM ARRAY['SELECT']::text[]
       OR NOT pg_catalog.has_table_privilege('anon', 'public.website_blog_posts', 'SELECT')
       OR pg_catalog.has_table_privilege('anon', 'public.website_blog_posts', 'INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER') THEN
        RAISE EXCEPTION 'Preflight Failure: anon privilege baseline invalid on public.website_blog_posts (found %).',
            COALESCE(array_to_string(v_anon_privs, ','), 'NONE');
    END IF;

    SELECT array_agg(x.privilege_type ORDER BY x.privilege_type COLLATE "C")
    INTO v_auth_privs
    FROM pg_catalog.aclexplode(COALESCE(v_relacl, pg_catalog.acldefault('r', (SELECT relowner FROM pg_catalog.pg_class WHERE oid = v_blog_oid)))) x
    JOIN pg_catalog.pg_roles r ON r.oid = x.grantee
    WHERE r.rolname = 'authenticated';

    IF v_auth_privs IS DISTINCT FROM ARRAY['DELETE', 'INSERT', 'SELECT', 'UPDATE']::text[]
       OR NOT pg_catalog.has_table_privilege('authenticated', 'public.website_blog_posts', 'SELECT, INSERT, UPDATE, DELETE')
       OR pg_catalog.has_table_privilege('authenticated', 'public.website_blog_posts', 'TRUNCATE, REFERENCES, TRIGGER') THEN
        RAISE EXCEPTION 'Preflight Failure: authenticated privilege baseline invalid on public.website_blog_posts (found %).',
            COALESCE(array_to_string(v_auth_privs, ','), 'NONE');
    END IF;

    IF NOT pg_catalog.has_table_privilege('service_role', 'public.website_blog_posts', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
       OR NOT pg_catalog.has_table_privilege('postgres', 'public.website_blog_posts', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER') THEN
        RAISE EXCEPTION 'Preflight Failure: service_role or postgres lacks expected table privileges on public.website_blog_posts.';
    END IF;

    SELECT array_agg(DISTINCT r.rolname ORDER BY r.rolname)
    INTO v_unexpected_grantees
    FROM pg_catalog.aclexplode(COALESCE(v_relacl, pg_catalog.acldefault('r', (SELECT relowner FROM pg_catalog.pg_class WHERE oid = v_blog_oid)))) x
    LEFT JOIN pg_catalog.pg_roles r ON r.oid = x.grantee
    WHERE x.grantee <> 0
      AND COALESCE(r.rolname, '') NOT IN ('postgres', 'anon', 'authenticated', 'service_role');

    IF v_unexpected_grantees IS NOT NULL THEN
        RAISE EXCEPTION 'Preflight Failure: Unexpected grantee roles on public.website_blog_posts: %.',
            array_to_string(v_unexpected_grantees, ', ');
    END IF;

    -- Snapshot table relacl in transaction-local GUC to verify zero grant drift in postflight
    PERFORM pg_catalog.set_config('goamaas.pre_blog_posts_relacl', COALESCE(v_relacl::text, '__NULL__'), true);
END $$;

-- 0.2 Verify exact attributes, roles, commands, permissive flags, and normalized expressions
--     of all 11 original baseline Production policies
DO $$
DECLARE
    v_pol record;
    v_count integer;
    v_seen_names text[] := ARRAY[]::text[];
    v_expected_q text;
    v_expected_wc text;
    v_expected_cmd text;
    v_expected_roles name[];
BEGIN
    SELECT count(*) INTO v_count
    FROM pg_catalog.pg_policies
    WHERE schemaname = 'public' AND tablename = 'website_blog_posts';

    IF v_count <> 11 THEN
        RAISE EXCEPTION 'Preflight Failure: Expected exactly 11 original policies on public.website_blog_posts, found %.', v_count;
    END IF;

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
    LOOP
        IF v_pol.permissive <> 'PERMISSIVE' THEN
            RAISE EXCEPTION 'Preflight Failure: Policy "%" has permissive = % (expected PERMISSIVE).',
                v_pol.policyname, v_pol.permissive;
        END IF;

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
        ELSE
            RAISE EXCEPTION 'Preflight Failure: Unexpected policy name found: "%".', v_pol.policyname;
        END IF;

        IF v_pol.cmd IS DISTINCT FROM v_expected_cmd THEN
            RAISE EXCEPTION 'Preflight Failure: Policy "%" cmd mismatch (found %, expected %).',
                v_pol.policyname, v_pol.cmd, v_expected_cmd;
        END IF;

        IF v_pol.roles IS DISTINCT FROM v_expected_roles THEN
            RAISE EXCEPTION 'Preflight Failure: Policy "%" roles mismatch (found %, expected %).',
                v_pol.policyname, v_pol.roles, v_expected_roles;
        END IF;

        IF v_pol.norm_qual IS DISTINCT FROM v_expected_q THEN
            RAISE EXCEPTION 'Preflight Failure: Policy "%" USING expression mismatch (Found: %, Expected: %).',
                v_pol.policyname, COALESCE(v_pol.norm_qual, '<NULL>'), COALESCE(v_expected_q, '<NULL>');
        END IF;

        IF v_pol.norm_with_check IS DISTINCT FROM v_expected_wc THEN
            RAISE EXCEPTION 'Preflight Failure: Policy "%" WITH CHECK expression mismatch (Found: %, Expected: %).',
                v_pol.policyname, COALESCE(v_pol.norm_with_check, '<NULL>'), COALESCE(v_expected_wc, '<NULL>');
        END IF;

        v_seen_names := array_append(v_seen_names, v_pol.policyname);
    END LOOP;

    IF array_length(v_seen_names, 1) IS DISTINCT FROM 11 THEN
        RAISE EXCEPTION 'Preflight Failure: Expected 11 distinct original policy names, matched %.',
            COALESCE(array_length(v_seen_names, 1), 0);
    END IF;
END $$;

-- 0.3 Verify public.can_author_website_blog(uuid) exact Production signature,
--     owner, language, SECURITY DEFINER, volatility, search_path, ACL, and full body
DO $$
DECLARE
    v_func record;
    v_acl_items text[];
    v_norm_body text;
    v_expected_body text := 'DECLARE v_uid UUID; v_site RECORD; BEGIN v_uid := auth.uid(); IF v_uid IS NULL OR p_website_id IS NULL THEN RETURN FALSE; END IF; SELECT id, user_id, store_id INTO v_site FROM public.subscribed_websites WHERE id = p_website_id LIMIT 1; IF NOT FOUND THEN RETURN FALSE; END IF; IF v_site.user_id IS NOT NULL AND v_site.user_id = v_uid THEN RETURN TRUE; END IF; IF v_site.store_id IS NOT NULL THEN IF EXISTS ( SELECT 1 FROM public.stores s WHERE s.id = v_site.store_id AND s.owner_id = v_uid ) THEN RETURN TRUE; END IF; IF EXISTS ( SELECT 1 FROM public.store_members sm WHERE sm.store_id = v_site.store_id AND sm.user_id = v_uid AND sm.status = ''active'' ) THEN RETURN TRUE; END IF; END IF; RETURN FALSE; END;';
BEGIN
    SELECT
        p.oid,
        pg_catalog.oidvectortypes(p.proargtypes) AS arg_types,
        pg_catalog.format_type(p.prorettype, NULL) AS ret_type,
        pg_catalog.pg_get_userbyid(p.proowner) AS owner_name,
        l.lanname AS lang_name,
        p.prosecdef,
        p.provolatile,
        p.proconfig,
        p.proacl,
        p.prosrc
    INTO v_func
    FROM pg_catalog.pg_proc p
    JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
    JOIN pg_catalog.pg_language l ON l.oid = p.prolang
    WHERE n.nspname = 'public'
      AND p.proname = 'can_author_website_blog'
      AND pg_catalog.oidvectortypes(p.proargtypes) = 'uuid';

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Preflight Failure: Function public.can_author_website_blog(uuid) not found.';
    END IF;

    IF v_func.ret_type IS DISTINCT FROM 'boolean' THEN
        RAISE EXCEPTION 'Preflight Failure: can_author_website_blog return type must be boolean (found %).', v_func.ret_type;
    END IF;

    IF v_func.owner_name IS DISTINCT FROM 'postgres' THEN
        RAISE EXCEPTION 'Preflight Failure: can_author_website_blog owner must be postgres (found %).', v_func.owner_name;
    END IF;

    IF v_func.lang_name IS DISTINCT FROM 'plpgsql' THEN
        RAISE EXCEPTION 'Preflight Failure: can_author_website_blog language must be plpgsql (found %).', v_func.lang_name;
    END IF;

    IF v_func.prosecdef IS NOT TRUE THEN
        RAISE EXCEPTION 'Preflight Failure: can_author_website_blog must have SECURITY DEFINER = true.';
    END IF;

    IF v_func.provolatile IS DISTINCT FROM 's' THEN
        RAISE EXCEPTION 'Preflight Failure: can_author_website_blog volatility must be STABLE (found %).', v_func.provolatile;
    END IF;

    IF NOT ('search_path=pg_catalog, public, pg_temp' = ANY(COALESCE(v_func.proconfig, ARRAY[]::text[]))) THEN
        RAISE EXCEPTION 'Preflight Failure: can_author_website_blog search_path must equal "pg_catalog, public, pg_temp" (found %).',
            COALESCE(array_to_string(v_func.proconfig, '; '), '<NULL>');
    END IF;

    IF v_func.proacl IS NULL THEN
        RAISE EXCEPTION 'Preflight Failure: can_author_website_blog proacl must not be NULL.';
    END IF;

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
    INTO v_acl_items
    FROM pg_catalog.aclexplode(v_func.proacl) x
    LEFT JOIN pg_catalog.pg_roles r ON r.oid = x.grantee;

    IF v_acl_items IS DISTINCT FROM ARRAY[
        'anon:EXECUTE:postgres',
        'authenticated:EXECUTE:postgres',
        'postgres:EXECUTE:postgres',
        'service_role:EXECUTE:postgres'
    ]::text[] THEN
        RAISE EXCEPTION 'Preflight Failure: can_author_website_blog ACL mismatch (found %).',
            COALESCE(array_to_string(v_acl_items, ', '), '<NULL>');
    END IF;

    v_norm_body := pg_catalog.btrim(pg_catalog.regexp_replace(pg_catalog.replace(COALESCE(v_func.prosrc, ''), E'\r', ''), '\s+', ' ', 'g'));
    IF v_norm_body IS DISTINCT FROM v_expected_body THEN
        RAISE EXCEPTION 'Preflight Failure: can_author_website_blog function body does not match verified Production baseline.';
    END IF;

    -- Snapshot exact prosrc, proacl, and proowner so postflight proves zero mutation
    PERFORM pg_catalog.set_config('goamaas.pre_can_author_body', v_norm_body, true);
    PERFORM pg_catalog.set_config('goamaas.pre_can_author_acl', v_func.proacl::text, true);
    PERFORM pg_catalog.set_config('goamaas.pre_can_author_owner', v_func.owner_name, true);
END $$;

-- 0.4 Inspect existing helpers (is_website_subscription_active & is_website_publicly_live),
--     verify prerequisite security functions, fail-closed ACLs, strict dependency allowlist,
--     and exact pre-migration prosrc baseline before any DDL/DML/policy mutation
DO $$
DECLARE
    v_fn record;
    v_found_count integer := 0;
    v_unexpected_deps text[];
    v_dep_inventory text;
    v_missing_prereqs text[];
    v_acl_items text[];
    v_has_public_or_grantable boolean := false;
    v_norm_src text;
    -- Verified Production baseline: is_website_subscription_active(uuid) (historical broken plpgsql baseline referencing next_billing_date)
    v_expected_baseline_sub_body text := 'DECLARE v_site RECORD; BEGIN IF p_website_id IS NULL THEN RETURN FALSE; END IF; SELECT id, status, payment_status, deployment_status, current_period_end, next_billing_date INTO v_site FROM public.subscribed_websites WHERE id = p_website_id LIMIT 1; IF NOT FOUND THEN RETURN FALSE; END IF; IF COALESCE(v_site.status, '''') <> ''active'' THEN RETURN FALSE; END IF; IF COALESCE(v_site.payment_status, '''') <> ''paid'' THEN RETURN FALSE; END IF; IF COALESCE(v_site.deployment_status, '''') = ''suspended'' THEN RETURN FALSE; END IF; IF v_site.current_period_end IS NOT NULL AND v_site.current_period_end <= NOW() THEN RETURN FALSE; END IF; RETURN TRUE; END;';
    -- Verified Production baseline: is_website_publicly_live(uuid) (sql)
    v_expected_baseline_live_body text := 'SELECT EXISTS ( SELECT 1 FROM public.subscribed_websites sw WHERE sw.id = p_website_id AND sw.deployment_status = ''live'' AND sw.payment_status = ''paid'' AND sw.status IN (''active'', ''grace_period'') AND (sw.grace_period_end IS NULL OR sw.grace_period_end >= NOW()) );';
    v_expected_src text;
    v_expected_acl text[] := ARRAY[
        'anon:EXECUTE:postgres',
        'authenticated:EXECUTE:postgres',
        'postgres:EXECUTE:postgres',
        'service_role:EXECUTE:postgres'
    ]::text[];
BEGIN
    SELECT array_agg(req_sig ORDER BY req_sig)
    INTO v_missing_prereqs
    FROM unnest(ARRAY[
        'public.is_admin()',
        'public.can_manage_store(uuid)',
        'public.can_access_store(uuid)'
    ]) AS req_sig
    WHERE pg_catalog.to_regprocedure(req_sig) IS NULL;

    IF v_missing_prereqs IS NOT NULL THEN
        RAISE EXCEPTION 'Preflight Failure: Missing prerequisite security function(s): %.',
            array_to_string(v_missing_prereqs, ', ');
    END IF;

    FOR v_fn IN
        SELECT
            p.oid,
            p.proname,
            pg_catalog.format_type(p.prorettype, NULL) AS ret_type,
            pg_catalog.pg_get_userbyid(p.proowner) AS owner_name,
            p.proowner,
            l.lanname AS lang_name,
            p.prosecdef,
            p.provolatile,
            p.proconfig,
            p.proargnames,
            p.proacl,
            p.prosrc
        FROM pg_catalog.pg_proc p
        JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
        JOIN pg_catalog.pg_language l ON l.oid = p.prolang
        WHERE n.nspname = 'public'
          AND p.proname IN ('is_website_subscription_active', 'is_website_publicly_live')
          AND pg_catalog.oidvectortypes(p.proargtypes) = 'uuid'
        ORDER BY p.proname
    LOOP
        v_found_count := v_found_count + 1;

        IF v_fn.ret_type IS DISTINCT FROM 'boolean' THEN
            RAISE EXCEPTION 'Preflight Failure: Function public.%(uuid) return type must be boolean (found %).',
                v_fn.proname, v_fn.ret_type;
        END IF;

        IF v_fn.owner_name IS DISTINCT FROM 'postgres' THEN
            RAISE EXCEPTION 'Preflight Failure: Function public.%(uuid) owner must be postgres (found %).',
                v_fn.proname, v_fn.owner_name;
        END IF;

        IF v_fn.proname = 'is_website_subscription_active' AND v_fn.lang_name IS DISTINCT FROM 'plpgsql' THEN
            RAISE EXCEPTION 'Preflight Failure: Function public.is_website_subscription_active(uuid) baseline language must be plpgsql (found %).',
                v_fn.lang_name;
        ELSIF v_fn.proname = 'is_website_publicly_live' AND v_fn.lang_name IS DISTINCT FROM 'sql' THEN
            RAISE EXCEPTION 'Preflight Failure: Function public.is_website_publicly_live(uuid) baseline language must be sql (found %).',
                v_fn.lang_name;
        END IF;

        IF v_fn.prosecdef IS NOT TRUE OR v_fn.provolatile IS DISTINCT FROM 's' THEN
            RAISE EXCEPTION 'Preflight Failure: Function public.%(uuid) must be SECURITY DEFINER STABLE.', v_fn.proname;
        END IF;

        IF NOT ('search_path=pg_catalog, public, pg_temp' = ANY(COALESCE(v_fn.proconfig, ARRAY[]::text[]))) THEN
            RAISE EXCEPTION 'Preflight Failure: Function public.%(uuid) search_path must equal "pg_catalog, public, pg_temp" (found %).',
                v_fn.proname, COALESCE(array_to_string(v_fn.proconfig, '; '), '<NULL>');
        END IF;

        IF v_fn.proargnames IS DISTINCT FROM ARRAY['p_website_id']::text[] THEN
            RAISE EXCEPTION 'Preflight Failure: Function public.%(uuid) parameter name mismatch (found %, expected p_website_id).',
                v_fn.proname, COALESCE(array_to_string(v_fn.proargnames, ','), '<NULL>');
        END IF;

        -- Fail-closed ACL verification: account for NULL proacl (PostgreSQL default PUBLIC=EXECUTE),
        -- verify exact effective privileges and grantors, and abort on any discrepancy (zero auto-repair).
        SELECT EXISTS (
            SELECT 1
            FROM pg_catalog.aclexplode(COALESCE(v_fn.proacl, pg_catalog.acldefault('f', v_fn.proowner))) x
            WHERE x.grantee = 0 OR x.is_grantable IS TRUE
        ) INTO v_has_public_or_grantable;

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
        INTO v_acl_items
        FROM pg_catalog.aclexplode(COALESCE(v_fn.proacl, pg_catalog.acldefault('f', v_fn.proowner))) x
        LEFT JOIN pg_catalog.pg_roles r ON r.oid = x.grantee;

        IF v_fn.proacl IS NULL THEN
            RAISE EXCEPTION 'Preflight Failure: Function public.%(uuid) has NULL proacl (effective default ACL: %).',
                v_fn.proname, COALESCE(array_to_string(v_acl_items, ', '), '<NONE>');
        END IF;

        IF v_has_public_or_grantable OR v_acl_items IS DISTINCT FROM v_expected_acl THEN
            RAISE EXCEPTION 'Preflight Failure: Function public.%(uuid) ACL mismatch (found %, grantable_or_public=%).',
                v_fn.proname, COALESCE(array_to_string(v_acl_items, ', '), '<NULL>'), v_has_public_or_grantable;
        END IF;

        -- Snapshot original pg_depend inventory before checking allowlist
        SELECT string_agg(
            pg_catalog.format('%s:%s[%s]', d.classid::regclass::text, COALESCE(NULLIF(id_obj.identity, ''), d.objid::text), d.deptype),
            '; ' ORDER BY d.classid::regclass::text, COALESCE(NULLIF(id_obj.identity, ''), d.objid::text)
        )
        INTO v_dep_inventory
        FROM pg_catalog.pg_depend d
        LEFT JOIN pg_catalog.pg_identify_object(d.classid, d.objid, d.objsubid) id_obj ON true
        WHERE d.refclassid = 'pg_proc'::regclass
          AND d.refobjid = v_fn.oid;

        -- Strict dependent-object allowlist (direction: objects in pg_depend depending ON v_fn.oid).
        -- Only explicitly expected policies on public.website_blog_posts and the verified
        -- helper dependency (public.is_website_publicly_live(uuid) -> public.is_website_subscription_active(uuid))
        -- are allowed. Any other function, view/rule, trigger, constraint, or unclassified object aborts.
        SELECT array_agg(DISTINCT
            pg_catalog.format(
                '%s [class=%s, deptype=%s, schema=%s, identity=%s]',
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
          AND d.refobjid = v_fn.oid
          AND NOT (
              (
                  v_fn.proname = 'is_website_subscription_active'
                  AND (
                      (
                          d.classid = 'pg_policy'::regclass
                          AND pol_ns.nspname = 'public'
                          AND pol_cls.relname = 'website_blog_posts'
                          AND pol_cls.relkind = 'r'
                          AND pol.polname IN (
                              'Blog posts active sub delete policy',
                              'Blog posts active sub insert policy',
                              'Blog posts active sub update policy',
                              'Blog posts public published select policy'
                          )
                      )
                      OR (
                          d.classid = 'pg_proc'::regclass
                          AND d.objid <> v_fn.oid
                          AND fn_ns.nspname = 'public'
                          AND fn_dep.proname = 'is_website_publicly_live'
                          AND pg_catalog.oidvectortypes(fn_dep.proargtypes) = 'uuid'
                      )
                  )
              )
              OR (
                  v_fn.proname = 'is_website_publicly_live'
                  AND d.classid = 'pg_policy'::regclass
                  AND pol_ns.nspname = 'public'
                  AND pol_cls.relname = 'website_blog_posts'
                  AND pol_cls.relkind = 'r'
                  AND pol.polname IN (
                      'Blog posts public published read policy'
                  )
              )
          );

        IF v_unexpected_deps IS NOT NULL THEN
            RAISE EXCEPTION 'Preflight Failure: Unexpected or unclassified dependent object(s) on public.%(uuid): %.',
                v_fn.proname, array_to_string(v_unexpected_deps, '; ');
        END IF;

        -- Snapshot original prosrc (or pg_get_functiondef for BEGIN ATOMIC), metadata, raw proacl, and pg_depend inventory before any mutation
        v_norm_src := pg_catalog.btrim(pg_catalog.regexp_replace(pg_catalog.replace(COALESCE(NULLIF(pg_catalog.btrim(COALESCE(v_fn.prosrc, '')), ''), pg_catalog.pg_get_functiondef(v_fn.oid)), E'\r', ''), '\s+', ' ', 'g'));
        IF v_fn.proname = 'is_website_subscription_active' THEN
            PERFORM pg_catalog.set_config('goamaas.pre_sub_active_acl', v_fn.proacl::text, true);
            PERFORM pg_catalog.set_config('goamaas.pre_sub_active_src', v_norm_src, true);
            PERFORM pg_catalog.set_config('goamaas.pre_sub_active_meta',
                pg_catalog.format('owner=%s|lang=%s|secdef=%s|vol=%s|config=%s', v_fn.owner_name, v_fn.lang_name, v_fn.prosecdef, v_fn.provolatile, array_to_string(v_fn.proconfig, ',')),
                true);
            PERFORM pg_catalog.set_config('goamaas.pre_sub_active_deps', COALESCE(v_dep_inventory, 'none'), true);
            v_expected_src := v_expected_baseline_sub_body;
        ELSE
            PERFORM pg_catalog.set_config('goamaas.pre_pub_live_acl', v_fn.proacl::text, true);
            PERFORM pg_catalog.set_config('goamaas.pre_pub_live_src', v_norm_src, true);
            PERFORM pg_catalog.set_config('goamaas.pre_pub_live_meta',
                pg_catalog.format('owner=%s|lang=%s|secdef=%s|vol=%s|config=%s', v_fn.owner_name, v_fn.lang_name, v_fn.prosecdef, v_fn.provolatile, array_to_string(v_fn.proconfig, ',')),
                true);
            PERFORM pg_catalog.set_config('goamaas.pre_pub_live_deps', COALESCE(v_dep_inventory, 'none'), true);
            v_expected_src := v_expected_baseline_live_body;
        END IF;

        -- Fail closed if verified Production prosrc baseline is missing or mismatched.
        IF v_expected_src IS NULL THEN
            RAISE EXCEPTION 'Preflight Failure: Verified pre-migration Production prosrc baseline for public.%(uuid) is missing (observed normalized prosrc: %).',
                v_fn.proname, v_norm_src;
        END IF;

        IF v_norm_src IS DISTINCT FROM v_expected_src THEN
            RAISE EXCEPTION 'Preflight Failure: Pre-migration prosrc body for public.%(uuid) does not match verified Production baseline (Observed: % | Expected: %).',
                v_fn.proname, v_norm_src, v_expected_src;
        END IF;
    END LOOP;

    IF v_found_count <> 2 THEN
        RAISE EXCEPTION 'Preflight Failure: Expected both public.is_website_subscription_active(uuid) and public.is_website_publicly_live(uuid), found %.',
            v_found_count;
    END IF;
END $$;

-- ============================================================================
-- 1. HELPER FUNCTIONS REFACTOR (is_website_subscription_active & is_website_publicly_live ONLY)
--    Absolute Rule: can_author_website_blog(uuid) is NEVER modified, altered,
--    dropped, revoked, or granted on.
--    ACL Policy: Preflight fails closed on any ACL mismatch; CREATE OR REPLACE
--    FUNCTION preserves verified owner and proacl without silent REVOKE/GRANT.
-- ============================================================================

-- 1.1 is_website_subscription_active(uuid)
-- Fails closed on NULL p_website_id, missing row, unpaid payment_status,
-- inactive subscription status (only 'active' and 'grace_period' permitted),
-- unapproved deployment_status (excludes 'suspended', 'failed', NULL, unknown),
-- NULL grace_period_end, and exact expiry boundary (grace_period_end <= NOW() returns FALSE).
-- Never references nonexistent next_billing_date or replaces grace_period_end with current_period_end.
CREATE OR REPLACE FUNCTION public.is_website_subscription_active(p_website_id uuid)
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = pg_catalog, public, pg_temp
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM public.subscribed_websites sw
        WHERE sw.id = p_website_id
          AND sw.payment_status = 'paid'
          AND sw.status IN ('active', 'grace_period')
          AND sw.deployment_status IN ('deploying', 'ready', 'live', 'maintenance', 'provisioning')
          AND sw.grace_period_end IS NOT NULL
          AND sw.grace_period_end > NOW()
    );
$$;

-- 1.2 is_website_publicly_live(uuid)
-- Requires deployment_status = 'live' AND active paid non-expired subscription.
CREATE OR REPLACE FUNCTION public.is_website_publicly_live(p_website_id uuid)
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = pg_catalog, public, pg_temp
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM public.subscribed_websites sw
        WHERE sw.id = p_website_id
          AND sw.deployment_status = 'live'
          AND public.is_website_subscription_active(p_website_id)
    );
$$;

-- (Helper ACLs are verified fail-closed in Section 0.4 and preserved unmodified by CREATE OR REPLACE)

-- ============================================================================
-- 2. POLICY REPLACEMENT (EXPLICIT DROPS & 7 HARDENED PERMISSIVE POLICIES)
-- ============================================================================

DROP POLICY IF EXISTS "Blog posts active sub delete policy" ON public.website_blog_posts;
DROP POLICY IF EXISTS "Blog posts active sub insert policy" ON public.website_blog_posts;
DROP POLICY IF EXISTS "Blog posts active sub update policy" ON public.website_blog_posts;
DROP POLICY IF EXISTS "Blog posts owner delete policy" ON public.website_blog_posts;
DROP POLICY IF EXISTS "Blog posts owner insert policy" ON public.website_blog_posts;
DROP POLICY IF EXISTS "Blog posts owner read policy" ON public.website_blog_posts;
DROP POLICY IF EXISTS "Blog posts owner select policy" ON public.website_blog_posts;
DROP POLICY IF EXISTS "Blog posts owner update policy" ON public.website_blog_posts;
DROP POLICY IF EXISTS "Blog posts public published read policy" ON public.website_blog_posts;
DROP POLICY IF EXISTS "Blog posts public published select policy" ON public.website_blog_posts;
DROP POLICY IF EXISTS "Blog posts service role policy" ON public.website_blog_posts;

CREATE POLICY "Author Select Blog Posts"
    ON public.website_blog_posts
    AS PERMISSIVE
    FOR SELECT
    TO authenticated
    USING (
        public.can_author_website_blog(website_id)
    );

CREATE POLICY "Admin Select Blog Posts"
    ON public.website_blog_posts
    AS PERMISSIVE
    FOR SELECT
    TO authenticated
    USING (
        public.is_admin()
    );

CREATE POLICY "Public Select Published Blog Posts"
    ON public.website_blog_posts
    AS PERMISSIVE
    FOR SELECT
    TO anon, authenticated
    USING (
        status = 'published'::text
        AND public.is_website_publicly_live(website_id)
    );

CREATE POLICY "Author Insert Blog Posts"
    ON public.website_blog_posts
    AS PERMISSIVE
    FOR INSERT
    TO authenticated
    WITH CHECK (
        public.can_author_website_blog(website_id)
        AND public.is_website_subscription_active(website_id)
    );

CREATE POLICY "Author Update Blog Posts"
    ON public.website_blog_posts
    AS PERMISSIVE
    FOR UPDATE
    TO authenticated
    USING (
        public.can_author_website_blog(website_id)
        AND public.is_website_subscription_active(website_id)
    )
    WITH CHECK (
        public.can_author_website_blog(website_id)
        AND public.is_website_subscription_active(website_id)
    );

CREATE POLICY "Author Delete Blog Posts"
    ON public.website_blog_posts
    AS PERMISSIVE
    FOR DELETE
    TO authenticated
    USING (
        public.can_author_website_blog(website_id)
        AND public.is_website_subscription_active(website_id)
    );

CREATE POLICY "Service Role Full Access Blog Posts"
    ON public.website_blog_posts
    AS PERMISSIVE
    FOR ALL
    TO service_role
    USING (true)
    WITH CHECK (true);

-- ============================================================================
-- 3. STRICT POSTFLIGHT ASSERTS
-- ============================================================================

-- 3.1 Verify exact 7 hardened policies (names, PERMISSIVE, cmd, exact roles,
--     and exact normalized qual & with_check expressions)
DO $$
DECLARE
    v_pol record;
    v_count integer;
    v_seen_names text[] := ARRAY[]::text[];
    v_expected_cmd text;
    v_expected_roles name[];
    v_expected_q text;
    v_expected_wc text;
BEGIN
    SELECT count(*) INTO v_count
    FROM pg_catalog.pg_policies
    WHERE schemaname = 'public' AND tablename = 'website_blog_posts';

    IF v_count <> 7 THEN
        RAISE EXCEPTION 'Postflight Failure: Expected exactly 7 hardened policies on public.website_blog_posts, found %.', v_count;
    END IF;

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
    LOOP
        IF v_pol.permissive <> 'PERMISSIVE' THEN
            RAISE EXCEPTION 'Postflight Failure: Hardened policy "%" is not PERMISSIVE (found %).',
                v_pol.policyname, v_pol.permissive;
        END IF;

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
        ELSE
            RAISE EXCEPTION 'Postflight Failure: Unexpected hardened policy name: "%".', v_pol.policyname;
        END IF;

        IF v_pol.cmd IS DISTINCT FROM v_expected_cmd THEN
            RAISE EXCEPTION 'Postflight Failure: Policy "%" cmd mismatch (found %, expected %).',
                v_pol.policyname, v_pol.cmd, v_expected_cmd;
        END IF;

        IF v_pol.roles IS DISTINCT FROM v_expected_roles THEN
            RAISE EXCEPTION 'Postflight Failure: Policy "%" roles mismatch (found %, expected %).',
                v_pol.policyname, v_pol.roles, v_expected_roles;
        END IF;

        IF v_pol.norm_qual IS DISTINCT FROM v_expected_q THEN
            RAISE EXCEPTION 'Postflight Failure: Policy "%" USING expression mismatch (Found: %, Expected: %).',
                v_pol.policyname, COALESCE(v_pol.norm_qual, '<NULL>'), COALESCE(v_expected_q, '<NULL>');
        END IF;

        IF v_pol.norm_with_check IS DISTINCT FROM v_expected_wc THEN
            RAISE EXCEPTION 'Postflight Failure: Policy "%" WITH CHECK expression mismatch (Found: %, Expected: %).',
                v_pol.policyname, COALESCE(v_pol.norm_with_check, '<NULL>'), COALESCE(v_expected_wc, '<NULL>');
        END IF;

        v_seen_names := array_append(v_seen_names, v_pol.policyname);
    END LOOP;

    IF array_length(v_seen_names, 1) IS DISTINCT FROM 7 THEN
        RAISE EXCEPTION 'Postflight Failure: Expected 7 distinct hardened policy names, matched %.',
            COALESCE(array_length(v_seen_names, 1), 0);
    END IF;
END $$;

-- 3.2 Verify refactored helpers, immutable can_author_website_blog, table grants,
--     RLS state, and deployment_status CHECK constraint
DO $$
DECLARE
    v_fn record;
    v_acl_items text[];
    v_norm_src text;
    v_rls_enabled boolean;
    v_force_rls boolean;
    v_relacl aclitem[];
    v_sub_oid oid;
    v_chk_def text;
    v_pre_sub_acl text := pg_catalog.current_setting('goamaas.pre_sub_active_acl', true);
    v_pre_live_acl text := pg_catalog.current_setting('goamaas.pre_pub_live_acl', true);
    v_pre_sub_src text := pg_catalog.current_setting('goamaas.pre_sub_active_src', true);
    v_pre_live_src text := pg_catalog.current_setting('goamaas.pre_pub_live_src', true);
    v_pre_relacl text := pg_catalog.current_setting('goamaas.pre_blog_posts_relacl', true);
    v_pre_cab_body text := pg_catalog.current_setting('goamaas.pre_can_author_body', true);
    v_pre_cab_acl text := pg_catalog.current_setting('goamaas.pre_can_author_acl', true);
    v_pre_cab_owner text := pg_catalog.current_setting('goamaas.pre_can_author_owner', true);
    v_has_public_or_grantable boolean := false;
    v_unexpected_deps text[];
    v_expected_acl text[] := ARRAY[
        'anon:EXECUTE:postgres',
        'authenticated:EXECUTE:postgres',
        'postgres:EXECUTE:postgres',
        'service_role:EXECUTE:postgres'
    ]::text[];
    v_expected_sub_body text := 'SELECT EXISTS ( SELECT 1 FROM public.subscribed_websites sw WHERE sw.id = p_website_id AND sw.payment_status = ''paid'' AND sw.status IN (''active'', ''grace_period'') AND sw.deployment_status IN (''deploying'', ''ready'', ''live'', ''maintenance'', ''provisioning'') AND sw.grace_period_end IS NOT NULL AND sw.grace_period_end > NOW() );';
    v_expected_live_body text := 'SELECT EXISTS ( SELECT 1 FROM public.subscribed_websites sw WHERE sw.id = p_website_id AND sw.deployment_status = ''live'' AND public.is_website_subscription_active(p_website_id) );';
BEGIN
    IF v_pre_sub_src IS NULL OR v_pre_live_src IS NULL THEN
        RAISE EXCEPTION 'Postflight Failure: Missing preflight helper prosrc snapshot GUCs.';
    END IF;

    -- Verify refactored helpers
    FOR v_fn IN
        SELECT
            p.oid,
            p.proname,
            pg_catalog.format_type(p.prorettype, NULL) AS ret_type,
            pg_catalog.pg_get_userbyid(p.proowner) AS owner_name,
            p.proowner,
            l.lanname AS lang_name,
            p.prosecdef,
            p.provolatile,
            p.proconfig,
            p.proargnames,
            p.proacl,
            p.prosrc
        FROM pg_catalog.pg_proc p
        JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
        JOIN pg_catalog.pg_language l ON l.oid = p.prolang
        WHERE n.nspname = 'public'
          AND p.proname IN ('is_website_subscription_active', 'is_website_publicly_live')
          AND pg_catalog.oidvectortypes(p.proargtypes) = 'uuid'
    LOOP
        IF v_fn.ret_type IS DISTINCT FROM 'boolean'
           OR v_fn.owner_name IS DISTINCT FROM 'postgres'
           OR v_fn.lang_name IS DISTINCT FROM 'sql'
           OR v_fn.prosecdef IS NOT TRUE
           OR v_fn.provolatile IS DISTINCT FROM 's'
           OR NOT ('search_path=pg_catalog, public, pg_temp' = ANY(COALESCE(v_fn.proconfig, ARRAY[]::text[])))
           OR v_fn.proargnames IS DISTINCT FROM ARRAY['p_website_id']::text[] THEN
            RAISE EXCEPTION 'Postflight Failure: Helper metadata mismatch for public.%(uuid).', v_fn.proname;
        END IF;

        SELECT EXISTS (
            SELECT 1
            FROM pg_catalog.aclexplode(COALESCE(v_fn.proacl, pg_catalog.acldefault('f', v_fn.proowner))) x
            WHERE x.grantee = 0 OR x.is_grantable IS TRUE
        ) INTO v_has_public_or_grantable;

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
        INTO v_acl_items
        FROM pg_catalog.aclexplode(COALESCE(v_fn.proacl, pg_catalog.acldefault('f', v_fn.proowner))) x
        LEFT JOIN pg_catalog.pg_roles r ON r.oid = x.grantee;

        IF v_fn.proacl IS NULL OR v_has_public_or_grantable OR v_acl_items IS DISTINCT FROM v_expected_acl THEN
            RAISE EXCEPTION 'Postflight Failure: Helper ACL mismatch for public.%(uuid) (found %).',
                v_fn.proname, COALESCE(array_to_string(v_acl_items, ', '), '<NULL>');
        END IF;

        IF v_fn.proname = 'is_website_subscription_active' AND v_fn.proacl::text IS DISTINCT FROM v_pre_sub_acl THEN
            RAISE EXCEPTION 'Postflight Failure: is_website_subscription_active(uuid) proacl drifted during migration.';
        ELSIF v_fn.proname = 'is_website_publicly_live' AND v_fn.proacl::text IS DISTINCT FROM v_pre_live_acl THEN
            RAISE EXCEPTION 'Postflight Failure: is_website_publicly_live(uuid) proacl drifted during migration.';
        END IF;

        SELECT array_agg(DISTINCT
            pg_catalog.format(
                '%s [class=%s, deptype=%s, schema=%s, identity=%s]',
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
          AND d.refobjid = v_fn.oid
          AND NOT (
              (
                  v_fn.proname = 'is_website_subscription_active'
                  AND (
                      (
                          d.classid = 'pg_policy'::regclass
                          AND pol_ns.nspname = 'public'
                          AND pol_cls.relname = 'website_blog_posts'
                          AND pol_cls.relkind = 'r'
                          AND pol.polname IN ('Author Insert Blog Posts', 'Author Update Blog Posts', 'Author Delete Blog Posts')
                      )
                      OR (
                          d.classid = 'pg_proc'::regclass
                          AND d.objid <> v_fn.oid
                          AND fn_ns.nspname = 'public'
                          AND fn_dep.proname = 'is_website_publicly_live'
                          AND pg_catalog.oidvectortypes(fn_dep.proargtypes) = 'uuid'
                      )
                  )
              )
              OR (
                  v_fn.proname = 'is_website_publicly_live'
                  AND d.classid = 'pg_policy'::regclass
                  AND pol_ns.nspname = 'public'
                  AND pol_cls.relname = 'website_blog_posts'
                  AND pol_cls.relkind = 'r'
                  AND pol.polname IN ('Public Select Published Blog Posts')
              )
          );

        IF v_unexpected_deps IS NOT NULL THEN
            RAISE EXCEPTION 'Postflight Failure: Unexpected dependent object(s) on public.%(uuid): %.',
                v_fn.proname, array_to_string(v_unexpected_deps, '; ');
        END IF;

        v_norm_src := pg_catalog.btrim(pg_catalog.regexp_replace(pg_catalog.replace(COALESCE(v_fn.prosrc, ''), E'\r', ''), '\s+', ' ', 'g'));
        IF v_fn.proname = 'is_website_subscription_active' THEN
            IF v_norm_src IS DISTINCT FROM v_expected_sub_body THEN
                RAISE EXCEPTION 'Postflight Failure: is_website_subscription_active(uuid) body mismatch.';
            END IF;
            IF position('next_billing_date' IN v_norm_src) > 0 OR position('current_period_end' IN v_norm_src) > 0 THEN
                RAISE EXCEPTION 'Postflight Failure: is_website_subscription_active(uuid) references forbidden billing column.';
            END IF;
        ELSIF v_norm_src IS DISTINCT FROM v_expected_live_body THEN
            RAISE EXCEPTION 'Postflight Failure: is_website_publicly_live(uuid) body mismatch.';
        END IF;
    END LOOP;

    -- Verify can_author_website_blog(uuid) is 100% unchanged from preflight snapshot
    SELECT
        pg_catalog.pg_get_userbyid(p.proowner) AS owner_name,
        l.lanname AS lang_name,
        p.prosecdef,
        p.provolatile,
        p.proconfig,
        p.proacl,
        pg_catalog.btrim(pg_catalog.regexp_replace(pg_catalog.replace(COALESCE(p.prosrc, ''), E'\r', ''), '\s+', ' ', 'g')) AS norm_body
    INTO v_fn
    FROM pg_catalog.pg_proc p
    JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
    JOIN pg_catalog.pg_language l ON l.oid = p.prolang
    WHERE n.nspname = 'public'
      AND p.proname = 'can_author_website_blog'
      AND pg_catalog.oidvectortypes(p.proargtypes) = 'uuid';

    IF NOT FOUND
       OR v_fn.owner_name IS DISTINCT FROM v_pre_cab_owner
       OR v_fn.lang_name IS DISTINCT FROM 'plpgsql'
       OR v_fn.prosecdef IS NOT TRUE
       OR v_fn.provolatile IS DISTINCT FROM 's'
       OR NOT ('search_path=pg_catalog, public, pg_temp' = ANY(COALESCE(v_fn.proconfig, ARRAY[]::text[])))
       OR v_fn.proacl::text IS DISTINCT FROM v_pre_cab_acl
       OR v_fn.norm_body IS DISTINCT FROM v_pre_cab_body THEN
        RAISE EXCEPTION 'Postflight Failure: Immutable function public.can_author_website_blog(uuid) changed unexpectedly.';
    END IF;

    -- Verify RLS state and exact table grant preservation
    SELECT c.relrowsecurity, c.relforcerowsecurity, c.relacl
    INTO v_rls_enabled, v_force_rls, v_relacl
    FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname = 'website_blog_posts' AND c.relkind = 'r';

    IF v_rls_enabled IS NOT TRUE OR v_force_rls IS NOT FALSE THEN
        RAISE EXCEPTION 'Postflight Failure: RLS/FORCE RLS invariant broken on public.website_blog_posts.';
    END IF;

    IF COALESCE(v_relacl::text, '__NULL__') IS DISTINCT FROM v_pre_relacl THEN
        RAISE EXCEPTION 'Postflight Failure: Table grants on public.website_blog_posts drifted during migration.';
    END IF;

    IF NOT pg_catalog.has_table_privilege('anon', 'public.website_blog_posts', 'SELECT')
       OR pg_catalog.has_table_privilege('anon', 'public.website_blog_posts', 'INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
       OR NOT pg_catalog.has_table_privilege('authenticated', 'public.website_blog_posts', 'SELECT, INSERT, UPDATE, DELETE')
       OR NOT pg_catalog.has_table_privilege('service_role', 'public.website_blog_posts', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER') THEN
        RAISE EXCEPTION 'Postflight Failure: Role privilege check failed on public.website_blog_posts.';
    END IF;

    -- Verify deployment_status CHECK constraint remains intact
    SELECT c.oid
    INTO v_sub_oid
    FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname = 'subscribed_websites' AND c.relkind = 'r';

    SELECT pg_catalog.pg_get_constraintdef(con.oid)
    INTO v_chk_def
    FROM pg_catalog.pg_constraint con
    WHERE con.conrelid = v_sub_oid
      AND con.contype = 'c'
      AND pg_catalog.pg_get_constraintdef(con.oid) LIKE '%deployment_status%'
    ORDER BY con.conname
    LIMIT 1;

    IF v_chk_def IS NULL THEN
        RAISE EXCEPTION 'Postflight Failure: Deployment status CHECK constraint missing on public.subscribed_websites.';
    END IF;
END $$;

COMMIT;
