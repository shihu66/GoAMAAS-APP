-- ============================================================================
-- GoAMAAS Production Read-Only Security Audit — File 09
-- Expected Target Production Supabase Ref: rqmgnewipgqgmvzpbrfn
-- Purpose: Cross-Layer Security Invariant & Dependency Consistency Audit.
--
-- Verifies lock-step consistency across schemas, tables, RLS/FORCE, policies,
-- helper function definitions, pg_depend links, ACLs, and security triggers
-- across 8 core defense-in-depth chains. Detects split-brain / partial states
-- (e.g. hardened policies calling baseline helpers or missing guard triggers).
--
-- SAFETY: Strictly single read-only WITH...SELECT statement. No mutations.
-- ============================================================================
WITH tbl_info AS (
    SELECT
        n.nspname AS schema_name,
        c.relname AS table_name,
        c.oid AS rel_oid,
        c.relrowsecurity AS rls_enabled,
        c.relforcerowsecurity AS rls_forced,
        c.relacl,
        c.relowner,
        COALESCE((
            SELECT pg_catalog.array_agg(DISTINCT x.privilege_type ORDER BY x.privilege_type)
            FROM pg_catalog.aclexplode(COALESCE(c.relacl, pg_catalog.acldefault('r', c.relowner))) x
            JOIN pg_catalog.pg_roles r ON r.oid = x.grantee
            WHERE r.rolname = 'anon'
        ), ARRAY[]::text[]) AS anon_privs,
        COALESCE((
            SELECT pg_catalog.array_agg(DISTINCT x.privilege_type ORDER BY x.privilege_type)
            FROM pg_catalog.aclexplode(COALESCE(c.relacl, pg_catalog.acldefault('r', c.relowner))) x
            JOIN pg_catalog.pg_roles r ON r.oid = x.grantee
            WHERE r.rolname = 'authenticated'
        ), ARRAY[]::text[]) AS auth_privs
    FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE c.relkind IN ('r', 'p')
      AND n.nspname IN ('public', 'storage', 'amaas_internal')
),
pol_info AS (
    SELECT
        p.schemaname AS schema_name,
        p.tablename AS table_name,
        p.policyname::text AS policyname,
        p.permissive,
        p.cmd,
        p.roles,
        NULLIF(pg_catalog.btrim(pg_catalog.replace(pg_catalog.replace(pg_catalog.regexp_replace(pg_catalog.regexp_replace(pg_catalog.regexp_replace(pg_catalog.replace(COALESCE(p.qual, ''), E'\r', ''), '\s+', ' ', 'g'), '\mpublic\.', '', 'g'), '::text\M', '', 'g'), '( ', '('), ' )', ')')), '') AS norm_qual,
        NULLIF(pg_catalog.btrim(pg_catalog.replace(pg_catalog.replace(pg_catalog.regexp_replace(pg_catalog.regexp_replace(pg_catalog.regexp_replace(pg_catalog.replace(COALESCE(p.with_check, ''), E'\r', ''), '\s+', ' ', 'g'), '\mpublic\.', '', 'g'), '::text\M', '', 'g'), '( ', '('), ' )', ')')), '') AS norm_with_check
    FROM pg_catalog.pg_policies p
    WHERE p.schemaname IN ('public', 'storage', 'amaas_internal')
),
fn_info AS (
    SELECT
        p.oid,
        n.nspname AS schema_name,
        p.proname AS fn_name,
        pg_catalog.oidvectortypes(p.proargtypes) AS arg_types,
        pg_catalog.pg_get_userbyid(p.proowner) AS owner_name,
        l.lanname AS language_name,
        p.prosecdef,
        p.provolatile::text AS provolatile,
        EXISTS (
            SELECT 1 FROM pg_catalog.unnest(COALESCE(p.proconfig, ARRAY[]::text[])) cfg
            WHERE cfg = 'search_path=pg_catalog, public, pg_temp'
        ) AS strict_sp,
        (p.proacl IS NOT NULL) AS has_explicit_acl,
        pg_catalog.btrim(pg_catalog.regexp_replace(pg_catalog.replace(COALESCE(p.prosrc, ''), E'\r', ''), '\s+', ' ', 'g')) AS norm_prosrc
    FROM pg_catalog.pg_proc p
    JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
    JOIN pg_catalog.pg_language l ON l.oid = p.prolang
    WHERE n.nspname = 'public' AND p.prokind = 'f'
),
trg_info AS (
    SELECT
        n.nspname AS schema_name,
        c.relname AS table_name,
        t.tgname AS trigger_name,
        t.tgenabled::text AS tgenabled,
        p.proname AS fn_name
    FROM pg_catalog.pg_trigger t
    JOIN pg_catalog.pg_class c ON c.oid = t.tgrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    JOIN pg_catalog.pg_proc p ON p.oid = t.tgfoid
    WHERE NOT t.tgisinternal
      AND n.nspname = 'public'
),
blog_metrics AS (
    SELECT
        EXISTS (
            SELECT 1 FROM tbl_info t
            WHERE t.schema_name = 'public' AND t.table_name = 'website_blog_posts'
              AND t.rls_enabled IS TRUE AND t.rls_forced IS FALSE
              AND t.relacl IS NOT NULL
              AND t.anon_privs = ARRAY['SELECT']::text[]
              AND t.auth_privs = ARRAY['DELETE','INSERT','SELECT','UPDATE']::text[]
        ) AS blog_tbl_ok,
        (SELECT pg_catalog.count(*)::integer FROM pol_info p WHERE p.schema_name = 'public' AND p.table_name = 'website_blog_posts') AS blog_pol_cnt,
        (
            SELECT pg_catalog.count(*)::integer
            FROM pol_info p
            WHERE p.schema_name = 'public' AND p.table_name = 'website_blog_posts'
              AND p.policyname IN (
                  'Author Select Blog Posts','Admin Select Blog Posts','Public Select Published Blog Posts',
                  'Author Insert Blog Posts','Author Update Blog Posts','Author Delete Blog Posts','Service Role Full Access Blog Posts'
              )
        ) AS blog_hardened_names,
        (
            SELECT pg_catalog.count(*)::integer
            FROM pol_info p
            WHERE p.schema_name = 'public' AND p.table_name = 'website_blog_posts'
              AND p.policyname IN (
                  'Blog posts active sub delete policy','Blog posts active sub insert policy','Blog posts active sub update policy',
                  'Blog posts owner delete policy','Blog posts owner insert policy','Blog posts owner read policy',
                  'Blog posts owner select policy','Blog posts owner update policy','Blog posts public published read policy',
                  'Blog posts public published select policy','Blog posts service role policy'
              )
        ) AS blog_baseline_names,
        EXISTS (
            SELECT 1 FROM fn_info f
            WHERE f.fn_name = 'can_author_website_blog' AND f.arg_types = 'uuid'
              AND f.owner_name = 'postgres' AND f.prosecdef IS TRUE AND f.strict_sp IS TRUE AND f.has_explicit_acl IS TRUE
              AND f.norm_prosrc = 'DECLARE v_uid UUID; v_site RECORD; BEGIN v_uid := auth.uid(); IF v_uid IS NULL OR p_website_id IS NULL THEN RETURN FALSE; END IF; SELECT id, user_id, store_id INTO v_site FROM public.subscribed_websites WHERE id = p_website_id LIMIT 1; IF NOT FOUND THEN RETURN FALSE; END IF; IF v_site.user_id IS NOT NULL AND v_site.user_id = v_uid THEN RETURN TRUE; END IF; IF v_site.store_id IS NOT NULL THEN IF EXISTS ( SELECT 1 FROM public.stores s WHERE s.id = v_site.store_id AND s.owner_id = v_uid ) THEN RETURN TRUE; END IF; IF EXISTS ( SELECT 1 FROM public.store_members sm WHERE sm.store_id = v_site.store_id AND sm.user_id = v_uid AND sm.status = ''active'' ) THEN RETURN TRUE; END IF; END IF; RETURN FALSE; END;'
        ) AS cab_ok,
        EXISTS (
            SELECT 1 FROM fn_info f
            WHERE f.fn_name = 'is_website_subscription_active' AND f.arg_types = 'uuid'
              AND f.owner_name = 'postgres' AND f.prosecdef IS TRUE AND f.strict_sp IS TRUE AND f.has_explicit_acl IS TRUE
              AND f.language_name = 'sql'
              AND f.norm_prosrc = 'SELECT EXISTS ( SELECT 1 FROM public.subscribed_websites sw WHERE sw.id = p_website_id AND sw.payment_status = ''paid'' AND sw.status IN (''active'', ''grace_period'') AND sw.deployment_status IN (''deploying'', ''ready'', ''live'', ''maintenance'', ''provisioning'') AND sw.grace_period_end IS NOT NULL AND sw.grace_period_end > NOW() );'
        ) AS sub_hard_ok,
        EXISTS (
            SELECT 1 FROM fn_info f
            WHERE f.fn_name = 'is_website_subscription_active' AND f.arg_types = 'uuid'
              AND f.owner_name = 'postgres' AND f.prosecdef IS TRUE AND f.strict_sp IS TRUE AND f.has_explicit_acl IS TRUE
              AND f.language_name = 'plpgsql'
              AND f.norm_prosrc = 'DECLARE v_site RECORD; BEGIN IF p_website_id IS NULL THEN RETURN FALSE; END IF; SELECT id, status, payment_status, deployment_status, current_period_end, next_billing_date INTO v_site FROM public.subscribed_websites WHERE id = p_website_id LIMIT 1; IF NOT FOUND THEN RETURN FALSE; END IF; IF COALESCE(v_site.status, '''') <> ''active'' THEN RETURN FALSE; END IF; IF COALESCE(v_site.payment_status, '''') <> ''paid'' THEN RETURN FALSE; END IF; IF COALESCE(v_site.deployment_status, '''') = ''suspended'' THEN RETURN FALSE; END IF; IF v_site.current_period_end IS NOT NULL AND v_site.current_period_end <= NOW() THEN RETURN FALSE; END IF; RETURN TRUE; END;'
        ) AS sub_base_ok,
        EXISTS (
            SELECT 1 FROM fn_info f
            WHERE f.fn_name = 'is_website_publicly_live' AND f.arg_types = 'uuid'
              AND f.owner_name = 'postgres' AND f.prosecdef IS TRUE AND f.strict_sp IS TRUE AND f.has_explicit_acl IS TRUE
              AND f.language_name = 'sql'
              AND f.norm_prosrc = 'SELECT EXISTS ( SELECT 1 FROM public.subscribed_websites sw WHERE sw.id = p_website_id AND sw.deployment_status = ''live'' AND public.is_website_subscription_active(p_website_id) );'
        ) AS live_hard_ok,
        EXISTS (
            SELECT 1 FROM fn_info f
            WHERE f.fn_name = 'is_website_publicly_live' AND f.arg_types = 'uuid'
              AND f.owner_name = 'postgres' AND f.prosecdef IS TRUE AND f.strict_sp IS TRUE AND f.has_explicit_acl IS TRUE
              AND f.language_name = 'sql'
              AND f.norm_prosrc = 'SELECT EXISTS ( SELECT 1 FROM public.subscribed_websites sw WHERE sw.id = p_website_id AND sw.deployment_status = ''live'' AND sw.payment_status = ''paid'' AND sw.status IN (''active'', ''grace_period'') AND (sw.grace_period_end IS NULL OR sw.grace_period_end >= NOW()) );'
        ) AS live_base_ok,
        (
            SELECT pg_catalog.count(DISTINCT (pol.polname || ':' || hp.fn_name))::integer = 8
            FROM pg_catalog.pg_depend d
            JOIN fn_info hp ON hp.oid = d.refobjid
            JOIN pg_catalog.pg_policy pol ON pol.oid = d.objid
            JOIN pg_catalog.pg_class pc ON pc.oid = pol.polrelid
            JOIN pg_catalog.pg_namespace pn ON pn.oid = pc.relnamespace
            WHERE d.classid = 'pg_policy'::regclass
              AND d.refclassid = 'pg_proc'::regclass
              AND pn.nspname = 'public'
              AND pc.relname = 'website_blog_posts'
              AND (
                  (pol.polname = 'Public Select Published Blog Posts' AND hp.fn_name = 'is_website_publicly_live')
                  OR (pol.polname = 'Author Select Blog Posts' AND hp.fn_name = 'can_author_website_blog')
                  OR (pol.polname IN ('Author Insert Blog Posts', 'Author Update Blog Posts', 'Author Delete Blog Posts')
                      AND hp.fn_name IN ('can_author_website_blog', 'is_website_subscription_active'))
              )
        ) AS blog_hardened_policy_deps_ok,
        NOT EXISTS (
            SELECT 1
            FROM pg_catalog.pg_depend d
            JOIN fn_info hp ON hp.oid = d.refobjid
            LEFT JOIN pg_catalog.pg_policy pol ON d.classid = 'pg_policy'::regclass AND pol.oid = d.objid
            LEFT JOIN pg_catalog.pg_class pc ON pc.oid = pol.polrelid
            LEFT JOIN pg_catalog.pg_namespace pn ON pn.oid = pc.relnamespace
            LEFT JOIN fn_info dfn ON d.classid = 'pg_proc'::regclass AND dfn.oid = d.objid
            WHERE d.refclassid = 'pg_proc'::regclass
              AND d.objid <> hp.oid
              AND hp.fn_name IN ('can_author_website_blog', 'is_website_subscription_active', 'is_website_publicly_live')
              AND hp.arg_types = 'uuid'
              AND NOT (
                  (hp.fn_name = 'can_author_website_blog' AND d.classid = 'pg_policy'::regclass AND pn.nspname = 'public' AND pc.relname IN ('website_blog_posts', 'merchant_checkout_settings'))
                  OR (hp.fn_name = 'is_website_subscription_active' AND (
                      (d.classid = 'pg_policy'::regclass AND pn.nspname = 'public' AND pc.relname = 'website_blog_posts' AND pol.polname IN (
                          'Author Insert Blog Posts','Author Update Blog Posts','Author Delete Blog Posts',
                          'Blog posts active sub delete policy','Blog posts active sub insert policy','Blog posts active sub update policy',
                          'Blog posts public published select policy'
                      ))
                      OR (d.classid = 'pg_proc'::regclass AND dfn.fn_name = 'is_website_publicly_live' AND dfn.arg_types = 'uuid')
                  ))
                  OR (hp.fn_name = 'is_website_publicly_live' AND d.classid = 'pg_policy'::regclass AND pn.nspname = 'public' AND pc.relname = 'website_blog_posts' AND pol.polname IN ('Public Select Published Blog Posts','Blog posts public published read policy'))
              )
        ) AS blog_no_unexpected_deps
),
sw_metrics AS (
    SELECT
        EXISTS (
            SELECT 1 FROM tbl_info t
            WHERE t.schema_name = 'public' AND t.table_name = 'subscribed_websites'
              AND t.rls_enabled IS TRUE AND t.rls_forced IS FALSE AND t.relacl IS NOT NULL
              AND t.anon_privs = ARRAY[]::text[] AND t.auth_privs = ARRAY['SELECT']::text[]
        ) AS sw_tbl_ok,
        (SELECT pg_catalog.count(*)::integer FROM pol_info p WHERE p.schema_name = 'public' AND p.table_name = 'subscribed_websites') = 5 AS sw_pol_cnt_ok,
        (
            SELECT pg_catalog.count(DISTINCT a.attname)::integer
            FROM pg_catalog.pg_attribute a
            JOIN tbl_info t ON t.rel_oid = a.attrelid AND t.schema_name = 'public' AND t.table_name = 'subscribed_websites'
            CROSS JOIN LATERAL pg_catalog.aclexplode(a.attacl) x
            JOIN pg_catalog.pg_roles r ON r.oid = x.grantee
            WHERE a.attacl IS NOT NULL AND NOT a.attisdropped AND r.rolname = 'authenticated' AND x.privilege_type = 'UPDATE'
        ) = 5 AS sw_col_upd_cnt_ok,
        EXISTS (
            SELECT 1 FROM trg_info tr
            WHERE tr.table_name = 'subscribed_websites' AND tr.trigger_name = 'trg_protect_subscribed_website_security'
              AND tr.fn_name = 'protect_subscribed_website_security' AND tr.tgenabled IN ('O','A')
        ) AS sw_trg_ok
),
pr_metrics AS (
    SELECT
        EXISTS (
            SELECT 1 FROM tbl_info t
            WHERE t.schema_name = 'public' AND t.table_name = 'payment_requests'
              AND t.rls_enabled IS TRUE AND t.rls_forced IS FALSE AND t.relacl IS NOT NULL
              AND t.anon_privs = ARRAY[]::text[] AND t.auth_privs = ARRAY['INSERT','SELECT']::text[]
        ) AS pr_tbl_ok,
        (
            SELECT pg_catalog.count(*)::integer = 3
               AND pg_catalog.count(*) FILTER (WHERE cmd IN ('UPDATE','DELETE') AND 'authenticated'::name = ANY(roles)) = 0
            FROM pol_info p WHERE p.schema_name = 'public' AND p.table_name = 'payment_requests'
        ) AS pr_pol_ok,
        EXISTS (
            SELECT 1 FROM tbl_info t
            WHERE t.schema_name = 'amaas_internal' AND t.table_name = 'payment_review_authorizations'
              AND t.rls_enabled IS TRUE AND t.rls_forced IS FALSE
              AND t.anon_privs = ARRAY[]::text[] AND t.auth_privs = ARRAY[]::text[]
        ) AND NOT EXISTS (
            SELECT 1 FROM pol_info p WHERE p.schema_name = 'amaas_internal' AND p.table_name = 'payment_review_authorizations'
        ) AS internal_auth_tbl_ok,
        (
            SELECT pg_catalog.count(*)::integer FROM trg_info tr
            WHERE tr.table_name = 'payment_requests' AND tr.tgenabled IN ('O','A')
              AND (
                  (tr.trigger_name = 'trg_protect_payment_request_integrity' AND tr.fn_name = 'protect_payment_request_integrity')
                  OR (tr.trigger_name = 'trg_block_payment_requests_truncate' AND tr.fn_name = 'block_payment_requests_truncate')
                  OR (tr.trigger_name = 'trg_validate_payment_request_pricing_and_method' AND tr.fn_name = 'validate_payment_request_pricing_and_method')
              )
        ) = 3 AS pr_trgs_ok
),
st_metrics AS (
    SELECT
        EXISTS (
            SELECT 1 FROM tbl_info t
            WHERE t.schema_name = 'public' AND t.table_name = 'service_trials'
              AND t.rls_enabled IS TRUE AND t.rls_forced IS FALSE AND t.relacl IS NOT NULL
              AND t.anon_privs = ARRAY[]::text[] AND t.auth_privs = ARRAY['INSERT','SELECT','UPDATE']::text[]
        ) AS st_tbl_ok,
        (SELECT pg_catalog.count(*)::integer FROM pol_info p WHERE p.schema_name = 'public' AND p.table_name = 'service_trials') = 5 AS st_pol_ok,
        EXISTS (
            SELECT 1 FROM trg_info tr
            WHERE tr.table_name = 'service_trials' AND tr.trigger_name = 'trg_protect_service_trial'
              AND tr.fn_name = 'protect_service_trial_invariants' AND tr.tgenabled IN ('O','A')
        ) AS st_trg_ok
),
prof_metrics AS (
    SELECT
        EXISTS (
            SELECT 1 FROM tbl_info t
            WHERE t.schema_name = 'public' AND t.table_name = 'profiles'
              AND t.rls_enabled IS TRUE AND t.rls_forced IS FALSE AND t.relacl IS NOT NULL
              AND t.anon_privs = ARRAY[]::text[] AND t.auth_privs = ARRAY['DELETE','INSERT','SELECT','UPDATE']::text[]
        ) AS prof_tbl_ok,
        (SELECT pg_catalog.count(*)::integer FROM pol_info p WHERE p.schema_name = 'public' AND p.table_name = 'profiles') = 4 AS prof_pol_ok,
        (
            SELECT pg_catalog.count(*)::integer FROM trg_info tr
            WHERE tr.table_name = 'profiles' AND tr.tgenabled IN ('O','A')
              AND (
                  (tr.trigger_name = 'trg_protect_profile_role' AND tr.fn_name = 'protect_profile_role')
                  OR (tr.trigger_name = 'trg_protect_profile_role_insert' AND tr.fn_name = 'protect_profile_role_insert')
              )
        ) = 2 AS prof_trgs_ok,
        EXISTS (
            SELECT 1 FROM fn_info f WHERE f.fn_name = 'handle_new_user' AND f.arg_types = '' AND f.owner_name = 'postgres' AND f.prosecdef IS TRUE AND f.strict_sp IS TRUE
        ) AS handle_new_user_ok
),
audit_log_metrics AS (
    SELECT
        EXISTS (
            SELECT 1 FROM tbl_info t
            WHERE t.schema_name = 'public' AND t.table_name = 'website_lifecycle_audit_logs'
              AND t.rls_enabled IS TRUE AND t.rls_forced IS FALSE AND t.relacl IS NOT NULL
              AND t.anon_privs = ARRAY[]::text[] AND t.auth_privs = ARRAY['SELECT']::text[]
        ) AS al_tbl_ok,
        (SELECT pg_catalog.count(*)::integer FROM pol_info p WHERE p.schema_name = 'public' AND p.table_name = 'website_lifecycle_audit_logs') = 2 AS al_pol_ok,
        (
            SELECT pg_catalog.count(*)::integer FROM trg_info tr
            WHERE tr.table_name = 'website_lifecycle_audit_logs' AND tr.tgenabled IN ('O','A')
              AND (
                  (tr.trigger_name = 'trg_protect_website_lifecycle_audit_logs' AND tr.fn_name = 'protect_website_lifecycle_audit_logs')
                  OR (tr.trigger_name = 'trg_block_website_lifecycle_audit_logs_truncate' AND tr.fn_name = 'block_website_lifecycle_audit_logs_truncate')
              )
        ) = 2 AS al_trgs_ok
),
tenant_metrics AS (
    SELECT
        (
            SELECT pg_catalog.count(*)::integer FROM tbl_info t
            WHERE t.schema_name = 'public'
              AND t.table_name IN ('stores','store_members','products','orders','customers','inventory_movements','support_tickets')
              AND t.rls_enabled IS TRUE AND t.rls_forced IS FALSE AND t.relacl IS NOT NULL AND t.anon_privs = ARRAY[]::text[]
        ) = 7 AS tenant_tbls_ok,
        EXISTS (SELECT 1 FROM fn_info f WHERE f.fn_name = 'can_access_store' AND f.arg_types = 'uuid' AND f.prosecdef IS TRUE AND f.strict_sp IS TRUE)
        AND EXISTS (SELECT 1 FROM fn_info f WHERE f.fn_name = 'can_manage_store' AND f.arg_types = 'uuid' AND f.prosecdef IS TRUE AND f.strict_sp IS TRUE) AS store_helpers_ok,
        (
            SELECT pg_catalog.count(*)::integer FROM trg_info tr
            WHERE tr.tgenabled IN ('O','A')
              AND (
                  (tr.table_name = 'stores' AND tr.trigger_name = 'trg_protect_store_ownership' AND tr.fn_name = 'protect_store_ownership')
                  OR (tr.table_name = 'store_members' AND tr.trigger_name = 'trg_protect_store_membership' AND tr.fn_name = 'protect_store_membership')
                  OR (tr.table_name = 'products' AND tr.trigger_name = 'trg_protect_products_store_id' AND tr.fn_name = 'protect_tenant_store_id')
                  OR (tr.table_name = 'products' AND tr.trigger_name = 'trg_validate_product_website_scope' AND tr.fn_name = 'validate_product_website_scope')
                  OR (tr.table_name = 'orders' AND tr.trigger_name = 'trg_protect_orders_store_id' AND tr.fn_name = 'protect_tenant_store_id')
                  OR (tr.table_name = 'customers' AND tr.trigger_name = 'trg_protect_customers_store_id' AND tr.fn_name = 'protect_tenant_store_id')
                  OR (tr.table_name = 'inventory_movements' AND tr.trigger_name = 'trg_protect_inventory_movements_store_id' AND tr.fn_name = 'protect_tenant_store_id')
                  OR (tr.table_name = 'support_tickets' AND tr.trigger_name = 'trg_protect_support_tickets_user_id' AND tr.fn_name = 'protect_user_ownership')
              )
        ) = 8 AS tenant_trgs_ok
),
optional_metrics AS (
    SELECT
        EXISTS (SELECT 1 FROM tbl_info WHERE schema_name = 'public' AND table_name = 'business_module_records') AS bmr_exists,
        EXISTS (
            SELECT 1 FROM tbl_info t
            JOIN trg_info tr ON tr.table_name = t.table_name AND tr.trigger_name = 'trg_bmr_updated_at' AND tr.fn_name = 'fn_goamaas_business_module_records_updated_at' AND tr.tgenabled IN ('O','A')
            WHERE t.schema_name = 'public' AND t.table_name = 'business_module_records' AND t.rls_enabled IS TRUE AND t.rls_forced IS FALSE
              AND (SELECT pg_catalog.count(*)::integer FROM pol_info p WHERE p.schema_name = 'public' AND p.table_name = 'business_module_records') = 4
        ) AS bmr_consistent,
        EXISTS (SELECT 1 FROM tbl_info WHERE schema_name = 'public' AND table_name = 'merchant_checkout_settings') AS mcs_exists,
        EXISTS (
            SELECT 1 FROM tbl_info t
            WHERE t.schema_name = 'public' AND t.table_name = 'merchant_checkout_settings'
              AND t.rls_enabled IS TRUE AND t.rls_forced IS FALSE
              AND (SELECT pg_catalog.count(*)::integer FROM pol_info p WHERE p.schema_name = 'public' AND p.table_name = 'merchant_checkout_settings') = 4
              AND (
                  SELECT pg_catalog.count(*)::integer
                  FROM pg_catalog.pg_depend d
                  JOIN fn_info ref ON ref.oid = d.refobjid AND ref.fn_name = 'can_author_website_blog' AND ref.arg_types = 'uuid'
                  JOIN pg_catalog.pg_policy pol ON d.classid = 'pg_policy'::regclass AND pol.oid = d.objid
                  WHERE pol.polrelid = t.rel_oid
              ) = 4
        ) AS mcs_consistent,
        EXISTS (SELECT 1 FROM tbl_info WHERE schema_name = 'public' AND table_name = 'merchant_payment_gateway_secrets') AS mpgs_exists,
        EXISTS (
            SELECT 1 FROM tbl_info t
            WHERE t.schema_name = 'public' AND t.table_name = 'merchant_payment_gateway_secrets'
              AND t.rls_enabled IS TRUE AND t.rls_forced IS FALSE
              AND t.anon_privs = ARRAY[]::text[] AND t.auth_privs = ARRAY[]::text[]
              AND NOT EXISTS (SELECT 1 FROM pol_info p WHERE p.schema_name = 'public' AND p.table_name = 'merchant_payment_gateway_secrets')
        ) AS mpgs_consistent,
        EXISTS (SELECT 1 FROM tbl_info WHERE schema_name = 'public' AND table_name = 'website_deletion_storage_cleanups') AS wdsc_exists,
        EXISTS (
            SELECT 1 FROM tbl_info t
            WHERE t.schema_name = 'public' AND t.table_name = 'website_deletion_storage_cleanups'
              AND t.rls_enabled IS TRUE AND t.rls_forced IS FALSE AND t.anon_privs = ARRAY[]::text[] AND t.auth_privs = ARRAY['SELECT']::text[]
              AND (SELECT pg_catalog.count(*)::integer FROM pol_info p WHERE p.schema_name = 'public' AND p.table_name = 'website_deletion_storage_cleanups') = 2
        ) AS wdsc_consistent,
        EXISTS (SELECT 1 FROM tbl_info WHERE schema_name = 'public' AND table_name = 'storage_deletion_reservations') AS sdr_exists,
        EXISTS (
            SELECT 1 FROM tbl_info t
            WHERE t.schema_name = 'public' AND t.table_name = 'storage_deletion_reservations'
              AND t.rls_enabled IS TRUE AND t.rls_forced IS FALSE AND t.anon_privs = ARRAY[]::text[] AND t.auth_privs = ARRAY[]::text[]
              AND (SELECT pg_catalog.count(*)::integer FROM pol_info p WHERE p.schema_name = 'public' AND p.table_name = 'storage_deletion_reservations') = 1
              AND EXISTS (SELECT 1 FROM fn_info f WHERE f.fn_name = 'guard_reserved_storage_paths' AND f.arg_types = '' AND f.prosecdef IS TRUE AND f.strict_sp IS TRUE)
        ) AS sdr_consistent
),
chains AS (
    SELECT
        1 AS chain_order,
        'blog_hardening_chain'::text AS chain_name,
        'website_blog_posts + 3 blog helpers + pg_depend chain'::text AS coupled_layers,
        CASE
            WHEN bm.blog_tbl_ok AND bm.cab_ok AND bm.blog_pol_cnt = 7 AND bm.blog_hardened_names = 7
                 AND bm.sub_hard_ok AND bm.live_hard_ok AND bm.blog_hardened_policy_deps_ok AND bm.blog_no_unexpected_deps
                THEN 'HARDENED_LOCKSTEP'
            WHEN bm.blog_tbl_ok AND bm.cab_ok AND bm.blog_pol_cnt = 11 AND bm.blog_baseline_names = 11
                 AND bm.sub_base_ok AND bm.live_base_ok AND bm.blog_no_unexpected_deps
                THEN 'BASELINE_LOCKSTEP'
            ELSE 'SPLIT_OR_DRIFT'
        END AS detected_state,
        CASE
            WHEN bm.blog_tbl_ok AND bm.cab_ok AND bm.blog_pol_cnt = 7 AND bm.blog_hardened_names = 7
                 AND bm.sub_hard_ok AND bm.live_hard_ok AND bm.blog_hardened_policy_deps_ok AND bm.blog_no_unexpected_deps
                THEN 'PASS'
            WHEN bm.blog_tbl_ok AND bm.cab_ok AND bm.blog_pol_cnt = 11 AND bm.blog_baseline_names = 11
                 AND bm.sub_base_ok AND bm.live_base_ok AND bm.blog_no_unexpected_deps
                THEN 'INCOMPLETE'
            ELSE 'FAIL'
        END AS audit_status,
        CASE
            WHEN bm.blog_tbl_ok AND bm.cab_ok AND bm.blog_pol_cnt = 7 AND bm.blog_hardened_names = 7
                 AND bm.sub_hard_ok AND bm.live_hard_ok AND bm.blog_hardened_policy_deps_ok AND bm.blog_no_unexpected_deps
                THEN 'PASS: Hardened 7 Blog policies, hardened sql helpers, immutable can_author_website_blog, and policy->helper pg_depend chain are all in lockstep.'
            WHEN bm.blog_tbl_ok AND bm.cab_ok AND bm.blog_pol_cnt = 11 AND bm.blog_baseline_names = 11
                 AND bm.sub_base_ok AND bm.live_base_ok AND bm.blog_no_unexpected_deps
                THEN 'INCOMPLETE: Pre-hardening 11-policy baseline and baseline helpers are self-consistent (apply 20261213 hardening).'
            ELSE 'FAIL: Blog RLS policies, helper definitions, ACLs, or pg_depend chain are out of sync / split-brain.'
        END AS interpretation
    FROM blog_metrics bm

    UNION ALL

    SELECT
        2 AS chain_order,
        'subscribed_websites_defense_in_depth'::text,
        'table RLS + 5 policies + column-restricted UPDATE/INSERT ACL + trg_protect_subscribed_website_security'::text,
        CASE WHEN sw.sw_tbl_ok AND sw.sw_pol_cnt_ok AND sw.sw_col_upd_cnt_ok AND sw.sw_trg_ok THEN 'CONSISTENT' ELSE 'BROKEN_INVARIANT' END,
        CASE WHEN sw.sw_tbl_ok AND sw.sw_pol_cnt_ok AND sw.sw_col_upd_cnt_ok AND sw.sw_trg_ok THEN 'PASS' ELSE 'FAIL' END,
        CASE WHEN sw.sw_tbl_ok AND sw.sw_pol_cnt_ok AND sw.sw_col_upd_cnt_ok AND sw.sw_trg_ok
            THEN 'PASS: subscribed_websites combines RLS, exact 5 policies, 5-column UPDATE whitelist, and BEFORE trigger billing/status lock.'
            ELSE 'FAIL: subscribed_websites defense-in-depth invariant is incomplete or mismatched.'
        END
    FROM sw_metrics sw

    UNION ALL

    SELECT
        3 AS chain_order,
        'payment_requests_defense_in_depth'::text,
        'payment_requests (RLS + 3 policies + ACL + 3 triggers) + amaas_internal.payment_review_authorizations'::text,
        CASE WHEN pr.pr_tbl_ok AND pr.pr_pol_ok AND pr.internal_auth_tbl_ok AND pr.pr_trgs_ok THEN 'CONSISTENT' ELSE 'BROKEN_INVARIANT' END,
        CASE WHEN pr.pr_tbl_ok AND pr.pr_pol_ok AND pr.internal_auth_tbl_ok AND pr.pr_trgs_ok THEN 'PASS' ELSE 'FAIL' END,
        CASE WHEN pr.pr_tbl_ok AND pr.pr_pol_ok AND pr.internal_auth_tbl_ok AND pr.pr_trgs_ok
            THEN 'PASS: payment_requests client write locks, internal capability store, and all 3 integrity/pricing/truncate triggers are aligned.'
            ELSE 'FAIL: payment_requests / payment_review_authorizations security invariant is broken.'
        END
    FROM pr_metrics pr

    UNION ALL

    SELECT
        4 AS chain_order,
        'service_trials_defense_in_depth'::text,
        'service_trials RLS + 5 policies + INSERT/SELECT/UPDATE grants + trg_protect_service_trial'::text,
        CASE WHEN st.st_tbl_ok AND st.st_pol_ok AND st.st_trg_ok THEN 'CONSISTENT' ELSE 'BROKEN_INVARIANT' END,
        CASE WHEN st.st_tbl_ok AND st.st_pol_ok AND st.st_trg_ok THEN 'PASS' ELSE 'FAIL' END,
        CASE WHEN st.st_tbl_ok AND st.st_pol_ok AND st.st_trg_ok
            THEN 'PASS: service_trials prevents unauthorized extension, website trials, and unprivileged deletes.'
            ELSE 'FAIL: service_trials defense-in-depth invariant is incomplete or mismatched.'
        END
    FROM st_metrics st

    UNION ALL

    SELECT
        5 AS chain_order,
        'profiles_role_escalation_chain'::text,
        'profiles RLS + 4 policies + INSERT/UPDATE role triggers + handle_new_user()'::text,
        CASE WHEN pm.prof_tbl_ok AND pm.prof_pol_ok AND pm.prof_trgs_ok AND pm.handle_new_user_ok THEN 'CONSISTENT' ELSE 'BROKEN_INVARIANT' END,
        CASE WHEN pm.prof_tbl_ok AND pm.prof_pol_ok AND pm.prof_trgs_ok AND pm.handle_new_user_ok THEN 'PASS' ELSE 'FAIL' END,
        CASE WHEN pm.prof_tbl_ok AND pm.prof_pol_ok AND pm.prof_trgs_ok AND pm.handle_new_user_ok
            THEN 'PASS: profiles self/admin RLS, both INSERT & UPDATE role-escalation triggers, and handle_new_user() are aligned.'
            ELSE 'FAIL: profiles role-escalation defense chain is missing or inconsistent.'
        END
    FROM prof_metrics pm

    UNION ALL

    SELECT
        6 AS chain_order,
        'audit_log_append_only_chain'::text,
        'website_lifecycle_audit_logs RLS + 2 policies + SELECT-only ACL + append-only & truncate triggers'::text,
        CASE WHEN al.al_tbl_ok AND al.al_pol_ok AND al.al_trgs_ok THEN 'CONSISTENT' ELSE 'BROKEN_INVARIANT' END,
        CASE WHEN al.al_tbl_ok AND al.al_pol_ok AND al.al_trgs_ok THEN 'PASS' ELSE 'FAIL' END,
        CASE WHEN al.al_tbl_ok AND al.al_pol_ok AND al.al_trgs_ok
            THEN 'PASS: website_lifecycle_audit_logs append-only immutability and admin-only read boundaries are intact.'
            ELSE 'FAIL: website_lifecycle_audit_logs append-only chain is broken or exposed.'
        END
    FROM audit_log_metrics al

    UNION ALL

    SELECT
        7 AS chain_order,
        'tenant_store_isolation_chain'::text,
        '7 tenant tables + store helpers + 8 tenant/ownership/URI triggers'::text,
        CASE WHEN tm.tenant_tbls_ok AND tm.store_helpers_ok AND tm.tenant_trgs_ok THEN 'CONSISTENT' ELSE 'BROKEN_INVARIANT' END,
        CASE WHEN tm.tenant_tbls_ok AND tm.store_helpers_ok AND tm.tenant_trgs_ok THEN 'PASS' ELSE 'FAIL' END,
        CASE WHEN tm.tenant_tbls_ok AND tm.store_helpers_ok AND tm.tenant_trgs_ok
            THEN 'PASS: All 7 tenant tables, store authorization helpers, and 8 cross-tenant immutability triggers are aligned.'
            ELSE 'FAIL: Multi-tenant store isolation chain is missing a table, helper, or immutability trigger.'
        END
    FROM tenant_metrics tm

    UNION ALL

    SELECT
        8 AS chain_order,
        'optional_storage_and_checkout_chain'::text,
        'Optional deployed modules (business_module_records, merchant_checkout_settings, payment_gateway_secrets, deletion cleanups)'::text,
        CASE
            WHEN (om.bmr_exists AND NOT om.bmr_consistent)
              OR (om.mcs_exists AND NOT om.mcs_consistent)
              OR (om.mpgs_exists AND NOT om.mpgs_consistent)
              OR (om.wdsc_exists AND NOT om.wdsc_consistent)
              OR (om.sdr_exists AND NOT om.sdr_consistent)
                THEN 'BROKEN_INVARIANT'
            WHEN om.bmr_exists AND om.mcs_exists AND om.mpgs_exists AND om.wdsc_exists AND om.sdr_exists
                THEN 'ALL_OPTIONAL_DEPLOYED_CONSISTENT'
            WHEN om.bmr_exists OR om.mcs_exists OR om.mpgs_exists OR om.wdsc_exists OR om.sdr_exists
                THEN 'PARTIAL_OPTIONAL_DEPLOYED'
            ELSE 'OPTIONAL_NOT_DEPLOYED'
        END,
        CASE
            WHEN (om.bmr_exists AND NOT om.bmr_consistent)
              OR (om.mcs_exists AND NOT om.mcs_consistent)
              OR (om.mpgs_exists AND NOT om.mpgs_consistent)
              OR (om.wdsc_exists AND NOT om.wdsc_consistent)
              OR (om.sdr_exists AND NOT om.sdr_consistent)
                THEN 'FAIL'
            WHEN om.bmr_exists AND om.mcs_exists AND om.mpgs_exists AND om.wdsc_exists AND om.sdr_exists
                THEN 'PASS'
            ELSE 'INCOMPLETE'
        END,
        CASE
            WHEN (om.bmr_exists AND NOT om.bmr_consistent)
              OR (om.mcs_exists AND NOT om.mcs_consistent)
              OR (om.mpgs_exists AND NOT om.mpgs_consistent)
              OR (om.wdsc_exists AND NOT om.wdsc_consistent)
              OR (om.sdr_exists AND NOT om.sdr_consistent)
                THEN 'FAIL: One or more deployed optional modules is missing its paired policy, trigger, ACL, or helper dependency.'
            WHEN om.bmr_exists AND om.mcs_exists AND om.mpgs_exists AND om.wdsc_exists AND om.sdr_exists
                THEN 'PASS: All 5 optional feature/deletion security modules are deployed and internally consistent.'
            ELSE 'INCOMPLETE: One or more optional modules are not yet deployed; all deployed optional modules are internally consistent.'
        END
    FROM optional_metrics om
)
SELECT
    chain_name,
    coupled_layers,
    detected_state,
    audit_status,
    interpretation
FROM chains
ORDER BY chain_order;
