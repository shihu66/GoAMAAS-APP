-- ============================================================================
-- GoAMAAS Production Read-Only Security Audit — File 05
-- Expected Target Production Supabase Ref: rqmgnewipgqgmvzpbrfn
-- Purpose: Security-Critical Functions Audit (Missing Functions, Ownership,
--          SECURITY DEFINER, search_path, Volatility, ACLs & Helper Bodies).
--
-- Uses LEFT JOIN from expected_functions so missing required functions FAIL,
-- plus flags unexpected SECURITY DEFINER or amaas_internal functions.
--
-- SAFETY: Strictly single read-only WITH...SELECT statement. No mutations.
-- ============================================================================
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
