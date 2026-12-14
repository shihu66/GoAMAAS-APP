-- ============================================================================
-- GoAMAAS Production Read-Only Security Audit — File 04
-- Expected Target Production Supabase Ref: rqmgnewipgqgmvzpbrfn
-- Purpose: Combined Table-Level (relacl) & Column-Level (attacl) Privileges Audit.
--
-- Expands NULL ACLs via acldefault(), checks PUBLIC, anon, WITH GRANT OPTION,
-- unexpected grantors, unexpected grantees, subscribed_websites column-restricted
-- INSERT/UPDATE grants, and outputs granular per-column attacl breakdown.
--
-- SAFETY: Strictly single read-only WITH...SELECT statement. No mutations.
-- ============================================================================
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
),
col_grants_detail AS (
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
),
unified_acl AS (
    SELECT
        1 AS scope_order,
        'TABLE_AND_COLUMN_SUMMARY'::text AS acl_scope,
        COALESCE(tps.schema_name, ra.schema_name) AS schema_name,
        COALESCE(tps.table_name, ra.table_name) AS table_name,
        NULL::text AS column_name,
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
        NULL::boolean AS col_auth_insert,
        NULL::boolean AS col_auth_update,
        ra.tbl_unexpected_grantees,
        COALESCE(ca.col_unexpected_grantees, ARRAY[]::text[]) AS col_unexpected_grantees,
        ra.table_acl_entries AS acl_entries,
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
                THEN 'INCOMPLETE: Unexpected column-level ACL detected on table without column-grant baseline; inspect COLUMN_GRANT_DETAIL rows.'
            ELSE 'PASS: Exact table-level and column-level ACLs verified.'
        END AS interpretation
    FROM table_policy_specs tps
    FULL OUTER JOIN rel_acl_eval ra
      ON ra.schema_name = tps.schema_name
     AND ra.table_name = tps.table_name
    LEFT JOIN col_acl_eval ca
      ON ca.rel_oid = ra.rel_oid

    UNION ALL

    SELECT
        2 AS scope_order,
        'COLUMN_GRANT_DETAIL'::text AS acl_scope,
        cg.schema_name,
        cg.table_name,
        cg.column_name,
        'COLUMN_ACL'::text AS presence_tier,
        true AS table_exists,
        false AS relacl_is_null,
        false AS tbl_has_public,
        cg.anon_or_public_grant AS col_has_public,
        cg.has_grant_option,
        cg.unexpected_grantor AS has_unexpected_grantor,
        NULL::text[] AS anon_privs,
        NULL::text[] AS auth_table_privs,
        NULL::text[] AS col_auth_insert_cols,
        NULL::text[] AS col_auth_update_cols,
        cg.auth_insert AS col_auth_insert,
        cg.auth_update AS col_auth_update,
        ARRAY[]::text[] AS tbl_unexpected_grantees,
        ARRAY[]::text[] AS col_unexpected_grantees,
        cg.column_privileges AS acl_entries,
        CASE
            WHEN cg.anon_or_public_grant OR cg.has_grant_option OR cg.unexpected_grantor THEN 'FAIL'
            WHEN cg.schema_name = 'public' AND cg.table_name = 'subscribed_websites'
                 AND cg.column_name NOT IN ('id','user_id','store_id','business_name','niche','subdomain','full_domain','template_id','template_name','status','plan_tier','monthly_fee','config')
                 AND (cg.auth_insert OR cg.auth_update) THEN 'FAIL'
            WHEN cg.schema_name = 'public' AND cg.table_name = 'subscribed_websites'
                 AND cg.column_name NOT IN ('business_name','niche','template_id','template_name','config')
                 AND cg.auth_update THEN 'FAIL'
            ELSE 'PASS'
        END AS audit_status,
        CASE
            WHEN cg.anon_or_public_grant THEN 'FAIL: Column privilege granted to PUBLIC or anon.'
            WHEN cg.has_grant_option THEN 'FAIL: Column privilege granted WITH GRANT OPTION.'
            WHEN cg.unexpected_grantor THEN 'FAIL: Column privilege granted by unexpected non-owner grantor.'
            WHEN cg.schema_name = 'public' AND cg.table_name = 'subscribed_websites'
                 AND cg.column_name NOT IN ('id','user_id','store_id','business_name','niche','subdomain','full_domain','template_id','template_name','status','plan_tier','monthly_fee','config')
                 AND (cg.auth_insert OR cg.auth_update)
                THEN 'FAIL: Protected billing/deployment/lifecycle column writable by authenticated.'
            WHEN cg.schema_name = 'public' AND cg.table_name = 'subscribed_websites'
                 AND cg.column_name NOT IN ('business_name','niche','template_id','template_name','config')
                 AND cg.auth_update
                THEN 'FAIL: Non-editor column holds authenticated UPDATE grant.'
            ELSE 'PASS: Column-level grant matches least-privilege whitelist.'
        END AS interpretation
    FROM col_grants_detail cg
)
SELECT
    acl_scope,
    schema_name,
    table_name,
    column_name,
    presence_tier,
    table_exists,
    relacl_is_null,
    tbl_has_public,
    col_has_public,
    has_grant_option,
    has_unexpected_grantor,
    anon_privs,
    auth_table_privs,
    col_auth_insert_cols,
    col_auth_update_cols,
    col_auth_insert,
    col_auth_update,
    tbl_unexpected_grantees,
    col_unexpected_grantees,
    acl_entries,
    audit_status,
    interpretation
FROM unified_acl
ORDER BY
    scope_order,
    CASE presence_tier
        WHEN 'REQUIRED' THEN 1
        WHEN 'OPTIONAL_IF_DEPLOYED' THEN 2
        WHEN 'ADDITIONAL_CATALOG_TABLE' THEN 3
        ELSE 4
    END,
    schema_name,
    table_name,
    column_name NULLS FIRST;
