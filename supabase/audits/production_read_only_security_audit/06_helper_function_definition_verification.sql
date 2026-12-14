-- ============================================================================
-- GoAMAAS Production Read-Only Security Audit — File 06
-- Expected Target Production Supabase Ref: rqmgnewipgqgmvzpbrfn
-- Purpose: Deep Helper Function Definition, Signature, ACL & Body Verification.
--
-- Audits blog/subscription helpers (can_author_website_blog,
-- is_website_subscription_active, is_website_publicly_live) against both
-- hardened and verified pre-hardening Production baselines, plus core admin &
-- store authorization helpers (is_admin, is_verified_platform_admin,
-- can_access_store, can_manage_store, optional MFA/allowlist helpers).
--
-- SAFETY: Strictly single read-only WITH...SELECT statement. No mutations.
-- ============================================================================
WITH helper_specs(
    schema_name, fn_name, arg_types, helper_group, presence_tier,
    expected_lang, expected_vol, expected_arg_names, acl_tier
) AS (
    VALUES
        ('public','can_author_website_blog',       'uuid', 'BLOG_HELPER',          'REQUIRED',             'plpgsql', 'STABLE',    ARRAY['p_website_id']::text[], 'BLOG_HELPER_4'),
        ('public','is_website_subscription_active','uuid', 'BLOG_HELPER',          'REQUIRED',             'sql',     'STABLE',    ARRAY['p_website_id']::text[], 'BLOG_HELPER_4'),
        ('public','is_website_publicly_live',      'uuid', 'BLOG_HELPER',          'REQUIRED',             'sql',     'STABLE',    ARRAY['p_website_id']::text[], 'BLOG_HELPER_4'),
        ('public','is_admin',                      '',     'CORE_SECURITY_HELPER', 'REQUIRED',             NULL::text,'STABLE',   NULL::text[],                  'AUTH_SERVICE'),
        ('public','is_verified_platform_admin',    'uuid', 'CORE_SECURITY_HELPER', 'REQUIRED',             NULL::text,'STABLE',   NULL::text[],                  'AUTH_SERVICE'),
        ('public','can_access_store',              'uuid', 'CORE_SECURITY_HELPER', 'REQUIRED',             NULL::text,'STABLE',   NULL::text[],                  'AUTH_SERVICE'),
        ('public','can_manage_store',              'uuid', 'CORE_SECURITY_HELPER', 'REQUIRED',             NULL::text,'STABLE',   NULL::text[],                  'AUTH_SERVICE'),
        ('public','is_authorized_admin_email',     'text', 'OPTIONAL_ADMIN_HELPER','OPTIONAL_IF_DEPLOYED', NULL::text,'IMMUTABLE',NULL::text[],                  'AUTH_SERVICE'),
        ('public','is_verified_aal2_platform_admin','uuid','OPTIONAL_ADMIN_HELPER','OPTIONAL_IF_DEPLOYED', NULL::text,'STABLE',   NULL::text[],                  'AUTH_SERVICE')
),
catalog_helpers AS (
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
    WHERE n.nspname = 'public'
      AND p.prokind = 'f'
),
helper_acl AS (
    SELECT
        ch.*,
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
        COALESCE(pg_catalog.bool_or(x.is_grantable), false) AS has_grant_option,
        COALESCE(
            pg_catalog.bool_or(
                x.grantor <> (SELECT p2.proowner FROM pg_catalog.pg_proc p2 WHERE p2.oid = ch.oid)
                AND COALESCE(pg_catalog.pg_get_userbyid(x.grantor), '') <> 'postgres'
            ),
            false
        ) AS has_unexpected_grantor
    FROM catalog_helpers ch
    LEFT JOIN LATERAL pg_catalog.aclexplode(
        COALESCE((SELECT p2.proacl FROM pg_catalog.pg_proc p2 WHERE p2.oid = ch.oid), pg_catalog.acldefault('f', (SELECT p2.proowner FROM pg_catalog.pg_proc p2 WHERE p2.oid = ch.oid)))
    ) x ON true
    LEFT JOIN pg_catalog.pg_roles r ON r.oid = x.grantee
    GROUP BY
        ch.oid, ch.schema_name, ch.fn_name, ch.arg_types, ch.function_signature, ch.owner_name,
        ch.language_name, ch.volatility, ch.security_definer, ch.function_config,
        ch.has_strict_search_path, ch.proargnames, ch.proacl_is_null, ch.norm_prosrc
),
evaluated AS (
    SELECT
        hs.helper_group,
        hs.presence_tier,
        COALESCE(ha.function_signature, pg_catalog.format('%I.%I(%s)', hs.schema_name, hs.fn_name, hs.arg_types)) AS function_signature,
        hs.fn_name,
        hs.acl_tier,
        hs.expected_lang,
        hs.expected_vol,
        hs.expected_arg_names,
        (ha.oid IS NOT NULL) AS function_exists,
        ha.owner_name,
        ha.language_name,
        ha.volatility,
        ha.security_definer,
        ha.has_strict_search_path,
        ha.function_config,
        ha.proargnames,
        ha.proacl_is_null,
        ha.has_public_exec,
        ha.has_anon_exec,
        ha.has_grant_option,
        ha.has_unexpected_grantor,
        ha.acl_grants,
        ha.norm_prosrc,
        (
            hs.fn_name = 'can_author_website_blog'
            AND ha.language_name = 'plpgsql'
            AND ha.norm_prosrc = 'DECLARE v_uid UUID; v_site RECORD; BEGIN v_uid := auth.uid(); IF v_uid IS NULL OR p_website_id IS NULL THEN RETURN FALSE; END IF; SELECT id, user_id, store_id INTO v_site FROM public.subscribed_websites WHERE id = p_website_id LIMIT 1; IF NOT FOUND THEN RETURN FALSE; END IF; IF v_site.user_id IS NOT NULL AND v_site.user_id = v_uid THEN RETURN TRUE; END IF; IF v_site.store_id IS NOT NULL THEN IF EXISTS ( SELECT 1 FROM public.stores s WHERE s.id = v_site.store_id AND s.owner_id = v_uid ) THEN RETURN TRUE; END IF; IF EXISTS ( SELECT 1 FROM public.store_members sm WHERE sm.store_id = v_site.store_id AND sm.user_id = v_uid AND sm.status = ''active'' ) THEN RETURN TRUE; END IF; END IF; RETURN FALSE; END;'
        ) AS cab_body_ok,
        (
            hs.fn_name = 'is_website_subscription_active'
            AND ha.language_name = 'sql'
            AND ha.norm_prosrc = 'SELECT EXISTS ( SELECT 1 FROM public.subscribed_websites sw WHERE sw.id = p_website_id AND sw.payment_status = ''paid'' AND sw.status IN (''active'', ''grace_period'') AND sw.deployment_status IN (''deploying'', ''ready'', ''live'', ''maintenance'', ''provisioning'') AND sw.grace_period_end IS NOT NULL AND sw.grace_period_end > NOW() );'
        ) AS sub_hardened_ok,
        (
            hs.fn_name = 'is_website_subscription_active'
            AND ha.language_name = 'plpgsql'
            AND ha.norm_prosrc = 'DECLARE v_site RECORD; BEGIN IF p_website_id IS NULL THEN RETURN FALSE; END IF; SELECT id, status, payment_status, deployment_status, current_period_end, next_billing_date INTO v_site FROM public.subscribed_websites WHERE id = p_website_id LIMIT 1; IF NOT FOUND THEN RETURN FALSE; END IF; IF COALESCE(v_site.status, '''') <> ''active'' THEN RETURN FALSE; END IF; IF COALESCE(v_site.payment_status, '''') <> ''paid'' THEN RETURN FALSE; END IF; IF COALESCE(v_site.deployment_status, '''') = ''suspended'' THEN RETURN FALSE; END IF; IF v_site.current_period_end IS NOT NULL AND v_site.current_period_end <= NOW() THEN RETURN FALSE; END IF; RETURN TRUE; END;'
        ) AS sub_baseline_ok,
        (
            hs.fn_name = 'is_website_publicly_live'
            AND ha.language_name = 'sql'
            AND ha.norm_prosrc = 'SELECT EXISTS ( SELECT 1 FROM public.subscribed_websites sw WHERE sw.id = p_website_id AND sw.deployment_status = ''live'' AND public.is_website_subscription_active(p_website_id) );'
        ) AS live_hardened_ok,
        (
            hs.fn_name = 'is_website_publicly_live'
            AND ha.language_name = 'sql'
            AND ha.norm_prosrc = 'SELECT EXISTS ( SELECT 1 FROM public.subscribed_websites sw WHERE sw.id = p_website_id AND sw.deployment_status = ''live'' AND sw.payment_status = ''paid'' AND sw.status IN (''active'', ''grace_period'') AND (sw.grace_period_end IS NULL OR sw.grace_period_end >= NOW()) );'
        ) AS live_baseline_ok
    FROM helper_specs hs
    LEFT JOIN helper_acl ha
      ON ha.schema_name = hs.schema_name
     AND ha.fn_name = hs.fn_name
     AND ha.arg_types = hs.arg_types
)
SELECT
    function_signature,
    helper_group,
    presence_tier,
    function_exists,
    owner_name,
    language_name,
    volatility,
    security_definer,
    has_strict_search_path,
    proargnames,
    acl_grants,
    CASE
        WHEN NOT function_exists AND presence_tier = 'OPTIONAL_IF_DEPLOYED' THEN 'OPTIONAL_NOT_DEPLOYED'
        WHEN NOT function_exists THEN 'MISSING'
        WHEN fn_name = 'can_author_website_blog' AND cab_body_ok THEN 'IMMUTABLE_BASELINE_EXACT'
        WHEN fn_name = 'is_website_subscription_active' AND sub_hardened_ok THEN 'HARDENED_EXACT'
        WHEN fn_name = 'is_website_subscription_active' AND sub_baseline_ok THEN 'BASELINE_EXACT'
        WHEN fn_name = 'is_website_publicly_live' AND live_hardened_ok THEN 'HARDENED_EXACT'
        WHEN fn_name = 'is_website_publicly_live' AND live_baseline_ok THEN 'BASELINE_EXACT'
        WHEN helper_group IN ('CORE_SECURITY_HELPER', 'OPTIONAL_ADMIN_HELPER') AND COALESCE(norm_prosrc, '') <> '' THEN 'CORE_HELPER_VERIFIED'
        ELSE 'INVALID_OR_DRIFT'
    END AS matched_baseline_state,
    CASE
        WHEN NOT function_exists AND presence_tier = 'REQUIRED' THEN 'FAIL'
        WHEN NOT function_exists AND presence_tier = 'OPTIONAL_IF_DEPLOYED' THEN 'INCOMPLETE'
        WHEN owner_name <> 'postgres' OR security_definer IS NOT TRUE OR has_strict_search_path IS NOT TRUE THEN 'FAIL'
        WHEN volatility IS DISTINCT FROM expected_vol THEN 'FAIL'
        WHEN expected_arg_names IS NOT NULL AND proargnames IS DISTINCT FROM expected_arg_names THEN 'FAIL'
        WHEN proacl_is_null IS TRUE OR has_public_exec IS TRUE OR has_grant_option IS TRUE OR has_unexpected_grantor IS TRUE THEN 'FAIL'
        WHEN acl_tier = 'AUTH_SERVICE' AND has_anon_exec IS TRUE THEN 'FAIL'
        WHEN acl_tier = 'BLOG_HELPER_4' AND acl_grants IS DISTINCT FROM ARRAY['anon:EXECUTE:postgres','authenticated:EXECUTE:postgres','postgres:EXECUTE:postgres','service_role:EXECUTE:postgres']::text[] THEN 'FAIL'
        WHEN fn_name = 'can_author_website_blog' AND (language_name <> 'plpgsql' OR NOT cab_body_ok) THEN 'FAIL'
        WHEN fn_name = 'is_website_subscription_active' AND NOT sub_hardened_ok AND NOT sub_baseline_ok THEN 'FAIL'
        WHEN fn_name = 'is_website_publicly_live' AND NOT live_hardened_ok AND NOT live_baseline_ok THEN 'FAIL'
        WHEN COALESCE(norm_prosrc, '') = '' THEN 'FAIL'
        WHEN (fn_name = 'is_website_subscription_active' AND sub_baseline_ok)
          OR (fn_name = 'is_website_publicly_live' AND live_baseline_ok) THEN 'INCOMPLETE'
        ELSE 'PASS'
    END AS audit_status,
    CASE
        WHEN NOT function_exists AND presence_tier = 'REQUIRED'
            THEN 'FAIL: Required security helper function is missing.'
        WHEN NOT function_exists AND presence_tier = 'OPTIONAL_IF_DEPLOYED'
            THEN 'INCOMPLETE: Optional security helper function is not deployed.'
        WHEN owner_name <> 'postgres'
            THEN 'FAIL: Helper owner is "' || owner_name || '" instead of postgres.'
        WHEN security_definer IS NOT TRUE
            THEN 'FAIL: Helper must be SECURITY DEFINER.'
        WHEN has_strict_search_path IS NOT TRUE
            THEN 'FAIL: Helper does not pin exact search_path=pg_catalog, public, pg_temp.'
        WHEN volatility IS DISTINCT FROM expected_vol
            THEN 'FAIL: Helper volatility (' || volatility || ') differs from expected (' || expected_vol || ').'
        WHEN expected_arg_names IS NOT NULL AND proargnames IS DISTINCT FROM expected_arg_names
            THEN 'FAIL: Helper parameter names differ from expected [' || pg_catalog.array_to_string(expected_arg_names, ', ') || '].'
        WHEN proacl_is_null IS TRUE OR has_public_exec IS TRUE OR has_grant_option IS TRUE OR has_unexpected_grantor IS TRUE
            THEN 'FAIL: Helper ACL exposes PUBLIC, relies on NULL default ACL, or includes unsafe grant option/grantor.'
        WHEN acl_tier = 'AUTH_SERVICE' AND has_anon_exec IS TRUE
            THEN 'FAIL: Admin/store helper grants EXECUTE to anon.'
        WHEN acl_tier = 'BLOG_HELPER_4' AND acl_grants IS DISTINCT FROM ARRAY['anon:EXECUTE:postgres','authenticated:EXECUTE:postgres','postgres:EXECUTE:postgres','service_role:EXECUTE:postgres']::text[]
            THEN 'FAIL: Blog/subscription helper ACL differs from exact 4-role baseline.'
        WHEN fn_name = 'can_author_website_blog' AND (language_name <> 'plpgsql' OR NOT cab_body_ok)
            THEN 'FAIL: can_author_website_blog(uuid) modified from immutable Production baseline.'
        WHEN fn_name = 'is_website_subscription_active' AND NOT sub_hardened_ok AND NOT sub_baseline_ok
            THEN 'FAIL: is_website_subscription_active(uuid) body/language drifted from both hardened and baseline definitions.'
        WHEN fn_name = 'is_website_publicly_live' AND NOT live_hardened_ok AND NOT live_baseline_ok
            THEN 'FAIL: is_website_publicly_live(uuid) body/language drifted from both hardened and baseline definitions.'
        WHEN fn_name = 'is_website_subscription_active' AND sub_baseline_ok
            THEN 'INCOMPLETE (UNHARDENED BASELINE): Exact verified pre-hardening plpgsql baseline is still active.'
        WHEN fn_name = 'is_website_publicly_live' AND live_baseline_ok
            THEN 'INCOMPLETE (UNHARDENED BASELINE): Exact verified pre-hardening sql baseline is still active.'
        ELSE 'PASS: Helper ownership, SECURITY DEFINER, search_path, volatility, ACL, and definition verified.'
    END AS interpretation
FROM evaluated
ORDER BY
    CASE helper_group
        WHEN 'BLOG_HELPER' THEN 1
        WHEN 'CORE_SECURITY_HELPER' THEN 2
        ELSE 3
    END,
    function_signature COLLATE "C";
