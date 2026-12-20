-- ============================================================================
-- GoAMAAS Production Read-Only Security Audit — File 07
-- Expected Target Production Supabase Ref: rqmgnewipgqgmvzpbrfn
-- Purpose: Security Helper Dependency Audit (pg_depend).
--
-- Covers blog/subscription helpers (can_author_website_blog,
-- is_website_subscription_active, is_website_publicly_live) AND core
-- auth/admin/store helpers (can_access_store, can_manage_store,
-- is_verified_platform_admin, is_admin).
--
-- SAFETY: Strictly single read-only WITH...SELECT statement. No mutations.
-- ============================================================================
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
