-- ============================================================================
-- GoAMAAS Production Read-Only Security Audit — File 10
-- Expected Target Production Supabase Ref: rqmgnewipgqgmvzpbrfn
-- Purpose: Complete Inventory of Required & Optional GoAMAAS Security Objects
--          (Schemas, Tables, Functions, and Security Triggers).
--
-- SAFETY: Strictly single read-only WITH...SELECT statement. No mutations.
-- ============================================================================
WITH expected_schemas(schema_name, presence_tier, purpose) AS (
    VALUES
        ('public',         'REQUIRED',             'Primary application schema.'),
        ('storage',        'REQUIRED',             'Supabase Storage schema (website-assets policies & tables).'),
        ('amaas_internal', 'REQUIRED',             'Private internal capability store schema (zero client access).'),
        ('auth',           'OPTIONAL_IF_DEPLOYED', 'Supabase Auth schema (present in hosted Supabase runtimes).')
),
expected_tables(schema_name, table_name, presence_tier, purpose) AS (
    VALUES
        ('public',         'website_blog_posts',               'REQUIRED',             'Website blog posts & public/author RLS target.'),
        ('public',         'subscribed_websites',              'REQUIRED',             'Website subscriptions, billing status & deployment state.'),
        ('public',         'profiles',                         'REQUIRED',             'User profile & platform role table.'),
        ('storage',        'objects',                          'REQUIRED',             'Supabase Storage objects table.'),
        ('storage',        'buckets',                          'REQUIRED',             'Supabase Storage buckets table.'),
        ('public',         'stores',                           'REQUIRED',             'Merchant store entities.'),
        ('public',         'store_members',                    'REQUIRED',             'Store member & role assignments.'),
        ('public',         'products',                         'REQUIRED',             'Store product catalog.'),
        ('public',         'orders',                           'REQUIRED',             'Customer orders.'),
        ('public',         'customers',                        'REQUIRED',             'Store customer records.'),
        ('public',         'inventory_movements',              'REQUIRED',             'Inventory adjustment records.'),
        ('public',         'support_tickets',                  'REQUIRED',             'Support tickets.'),
        ('public',         'service_trials',                   'REQUIRED',             '7-day non-website service trials.'),
        ('public',         'payment_requests',                 'REQUIRED',             'Manual payment verification requests.'),
        ('public',         'payment_gateway_configs',          'REQUIRED',             'Configured public payment gateway instructions.'),
        ('public',         'service_pricing_catalog',          'REQUIRED',             'Authoritative server-side service pricing catalog.'),
        ('public',         'website_lifecycle_audit_logs',     'REQUIRED',             'Append-only website lifecycle audit log.'),
        ('amaas_internal', 'payment_review_authorizations',    'REQUIRED',             'Private single-use payment review capability store.'),
        ('public',         'business_module_records',          'OPTIONAL_IF_DEPLOYED', 'Optional website-scoped business module records.'),
        ('public',         'merchant_checkout_settings',       'OPTIONAL_IF_DEPLOYED', 'Optional per-website checkout settings.'),
        ('public',         'merchant_payment_gateway_secrets', 'OPTIONAL_IF_DEPLOYED', 'Optional server-only merchant gateway secrets.'),
        ('public',         'website_deletion_storage_cleanups','OPTIONAL_IF_DEPLOYED', 'Optional website deletion storage cleanup queue.'),
        ('public',         'storage_deletion_reservations',    'OPTIONAL_IF_DEPLOYED', 'Optional reserved storage path queue.')
),
expected_functions(schema_name, fn_name, arg_types, presence_tier, purpose) AS (
    VALUES
        ('public','is_admin',                                   '',                        'REQUIRED',             'Admin check RPC/policy helper.'),
        ('public','is_verified_platform_admin',                 'uuid',                    'REQUIRED',             'Strict DB-backed verified platform admin check.'),
        ('public','can_access_store',                           'uuid',                    'REQUIRED',             'Store member/owner read helper.'),
        ('public','can_manage_store',                           'uuid',                    'REQUIRED',             'Store owner/manager write helper.'),
        ('public','can_author_website_blog',                    'uuid',                    'REQUIRED',             'Immutable Production blog author helper.'),
        ('public','is_website_subscription_active',             'uuid',                    'REQUIRED',             'Subscription active check for blog writes.'),
        ('public','is_website_publicly_live',                   'uuid',                    'REQUIRED',             'Public live storefront/blog gate.'),
        ('public','handle_new_user',                            '',                        'REQUIRED',             'Auth profile provisioning trigger.'),
        ('public','protect_profile_role',                       '',                        'REQUIRED',             'Profile role update escalation guard.'),
        ('public','protect_profile_role_insert',                '',                        'REQUIRED',             'Profile role insert spoofing guard.'),
        ('public','protect_store_membership',                   '',                        'REQUIRED',             'Store member escalation & invite guard.'),
        ('public','protect_store_ownership',                    '',                        'REQUIRED',             'Store owner_id transfer guard.'),
        ('public','protect_tenant_store_id',                    '',                        'REQUIRED',             'Tenant store_id immutability guard.'),
        ('public','protect_user_ownership',                     '',                        'REQUIRED',             'User ownership transfer guard.'),
        ('public','protect_subscribed_website_security',        '',                        'REQUIRED',             'Website billing/deployment tamper guard.'),
        ('public','validate_product_website_scope',             '',                        'REQUIRED',             'Product website scope & URI guard.'),
        ('public','protect_payment_request_integrity',          '',                        'REQUIRED',             'Payment request immutability & capability guard.'),
        ('public','block_payment_requests_truncate',            '',                        'REQUIRED',             'Blocks TRUNCATE on payment_requests.'),
        ('public','validate_payment_request_pricing_and_method','',                        'REQUIRED',             'Server-side pricing & enabled gateway trigger.'),
        ('public','protect_service_trial_invariants',           '',                        'REQUIRED',             'Trial abuse & extension guard.'),
        ('public','protect_website_lifecycle_audit_logs',       '',                        'REQUIRED',             'Append-only lifecycle audit log guard.'),
        ('public','block_website_lifecycle_audit_logs_truncate','',                        'REQUIRED',             'Blocks TRUNCATE on website_lifecycle_audit_logs.'),
        ('public','check_subdomain_availability',               'text',                    'REQUIRED',             'Public subdomain availability check.'),
        ('public','get_published_website_by_subdomain',         'text',                    'REQUIRED',             'Public website payload resolver.'),
        ('public','publish_client_website',                     'uuid',                    'REQUIRED',             'Authenticated website publish RPC.'),
        ('public','unpublish_client_website',                   'uuid',                    'REQUIRED',             'Authenticated website unpublish RPC.'),
        ('public','cancel_client_website_subscription',         'uuid',                    'REQUIRED',             'Authenticated subscription cancellation RPC.'),
        ('public','activate_service_trial',                     'text, text, text, uuid',  'REQUIRED',             'Authenticated 7-day non-website trial RPC.'),
        ('public','can_submit_payment_request',                 'uuid, uuid, text, text, text','REQUIRED',         'Payment request eligibility check.'),
        ('public','admin_approve_payment_request',              'uuid, text',              'REQUIRED',             'Verified admin payment approval RPC.'),
        ('public','admin_reject_payment_request',               'uuid, text',              'REQUIRED',             'Verified admin payment rejection RPC.'),
        ('public','admin_delete_subscribed_website',            'uuid',                    'REQUIRED',             'Verified admin soft-delete RPC or disabled 20261123 stub.'),
        ('public','admin_update_payment_gateway_config',        'text, boolean, text, text, text, text, text, text','REQUIRED','Verified admin gateway config RPC.'),
        ('public','admin_update_website_lifecycle',             'uuid, text, text',        'REQUIRED',             'Verified admin suspend/reactivate/renew RPC.'),
        ('public','is_authorized_admin_email',                  'text',                    'OPTIONAL_IF_DEPLOYED', 'Optional allowlisted admin email helper.'),
        ('public','is_verified_aal2_platform_admin',            'uuid',                    'OPTIONAL_IF_DEPLOYED', 'Optional AAL2 MFA admin helper.'),
        ('public','admin_permanently_delete_website',           'uuid, uuid, text, text',  'OPTIONAL_IF_DEPLOYED', 'Optional service_role permanent website deletion RPC.'),
        ('public','guard_reserved_storage_paths',               '',                        'OPTIONAL_IF_DEPLOYED', 'Optional storage deletion path reservation trigger guard.'),
        ('public','fn_goamaas_business_module_records_updated_at','',                      'OPTIONAL_IF_DEPLOYED', 'Optional updated_at trigger for business_module_records.')
),
expected_triggers(schema_name, table_name, trigger_name, presence_tier, purpose) AS (
    VALUES
        ('public','profiles',                    'trg_protect_profile_role',                    'REQUIRED',             'Blocks profile role update self-escalation.'),
        ('public','profiles',                    'trg_protect_profile_role_insert',             'REQUIRED',             'Blocks admin role spoofing on profile INSERT.'),
        ('public','store_members',               'trg_protect_store_membership',                'REQUIRED',             'Blocks manager/staff escalation & invite hijacking.'),
        ('public','stores',                      'trg_protect_store_ownership',                 'REQUIRED',             'Blocks unauthorized store owner_id transfers.'),
        ('public','products',                    'trg_protect_products_store_id',               'REQUIRED',             'Blocks moving products across stores.'),
        ('public','products',                    'trg_validate_product_website_scope',          'REQUIRED',             'Validates product website ownership & blocks unsafe URIs.'),
        ('public','orders',                      'trg_protect_orders_store_id',                 'REQUIRED',             'Blocks moving orders across stores.'),
        ('public','customers',                   'trg_protect_customers_store_id',              'REQUIRED',             'Blocks moving customers across stores.'),
        ('public','inventory_movements',         'trg_protect_inventory_movements_store_id',    'REQUIRED',             'Blocks moving inventory movements across stores.'),
        ('public','support_tickets',             'trg_protect_support_tickets_user_id',         'REQUIRED',             'Blocks unauthorized support_tickets user_id reassignment.'),
        ('public','subscribed_websites',         'trg_protect_subscribed_website_security',     'REQUIRED',             'Protects subscription billing, ownership, status & deployment invariants.'),
        ('public','payment_requests',            'trg_protect_payment_request_integrity',       'REQUIRED',             'Enforces capability token & payment_requests immutability.'),
        ('public','payment_requests',            'trg_block_payment_requests_truncate',         'REQUIRED',             'Blocks TRUNCATE on payment_requests.'),
        ('public','payment_requests',            'trg_validate_payment_request_pricing_and_method','REQUIRED',          'Enforces server-side pricing catalog & enabled gateway.'),
        ('public','service_trials',              'trg_protect_service_trial',                   'REQUIRED',             'Blocks website free trials & client trial extension tampering.'),
        ('public','website_lifecycle_audit_logs','trg_protect_website_lifecycle_audit_logs',    'REQUIRED',             'Enforces append-only lifecycle audit log immutability.'),
        ('public','website_lifecycle_audit_logs','trg_block_website_lifecycle_audit_logs_truncate','REQUIRED',         'Blocks TRUNCATE on website_lifecycle_audit_logs.'),
        ('public','business_module_records',     'trg_bmr_updated_at',                          'OPTIONAL_IF_DEPLOYED', 'Maintains updated_at when business_module_records is deployed.'),
        ('auth',  'users',                       'on_auth_user_created',                        'OPTIONAL_IF_DEPLOYED', 'Provisions new user profile with hardcoded merchant role.')
),
schema_rows AS (
    SELECT
        1 AS cat_order,
        'SCHEMA'::text AS object_category,
        es.schema_name,
        es.schema_name AS object_name,
        es.schema_name AS object_signature,
        es.presence_tier,
        (n.oid IS NOT NULL) AS exists_in_catalog,
        pg_catalog.pg_get_userbyid(n.nspowner) AS owner_name,
        CASE
            WHEN n.oid IS NULL THEN 'missing'
            ELSE 'present (owner=' || pg_catalog.pg_get_userbyid(n.nspowner) || ')'
        END AS security_summary,
        CASE
            WHEN n.oid IS NULL AND es.presence_tier = 'REQUIRED' THEN 'FAIL'
            WHEN n.oid IS NULL THEN 'INCOMPLETE'
            ELSE 'PASS'
        END AS audit_status,
        CASE
            WHEN n.oid IS NULL AND es.presence_tier = 'REQUIRED' THEN 'FAIL: Required schema missing (' || es.purpose || ').'
            WHEN n.oid IS NULL THEN 'INCOMPLETE: Optional/external schema not present (' || es.purpose || ').'
            ELSE 'PASS: Schema present (' || es.purpose || ').'
        END AS interpretation
    FROM expected_schemas es
    LEFT JOIN pg_catalog.pg_namespace n ON n.nspname = es.schema_name
),
table_rows AS (
    SELECT
        2 AS cat_order,
        'TABLE'::text AS object_category,
        et.schema_name,
        et.table_name AS object_name,
        pg_catalog.format('%I.%I', et.schema_name, et.table_name) AS object_signature,
        et.presence_tier,
        (c.oid IS NOT NULL) AS exists_in_catalog,
        pg_catalog.pg_get_userbyid(c.relowner) AS owner_name,
        CASE
            WHEN c.oid IS NULL THEN 'missing'
            ELSE pg_catalog.format('rls=%s, force=%s, explicit_relacl=%s', c.relrowsecurity, c.relforcerowsecurity, (c.relacl IS NOT NULL))
        END AS security_summary,
        CASE
            WHEN c.oid IS NULL AND et.presence_tier = 'REQUIRED' THEN 'FAIL'
            WHEN c.oid IS NULL THEN 'INCOMPLETE'
            WHEN c.relrowsecurity IS NOT TRUE THEN 'FAIL'
            WHEN et.schema_name <> 'storage' AND c.relforcerowsecurity IS TRUE THEN 'FAIL'
            ELSE 'PASS'
        END AS audit_status,
        CASE
            WHEN c.oid IS NULL AND et.presence_tier = 'REQUIRED' THEN 'FAIL: Required table missing (' || et.purpose || ').'
            WHEN c.oid IS NULL THEN 'INCOMPLETE: Optional table not deployed (' || et.purpose || ').'
            WHEN c.relrowsecurity IS NOT TRUE THEN 'FAIL: Table exists with RLS disabled.'
            WHEN et.schema_name <> 'storage' AND c.relforcerowsecurity IS TRUE THEN 'FAIL: Table has FORCE ROW LEVEL SECURITY enabled unexpectedly.'
            ELSE 'PASS: Table exists with expected RLS state (' || et.purpose || ').'
        END AS interpretation
    FROM expected_tables et
    LEFT JOIN pg_catalog.pg_namespace n ON n.nspname = et.schema_name
    LEFT JOIN pg_catalog.pg_class c ON c.relnamespace = n.oid AND c.relname = et.table_name AND c.relkind IN ('r','p')
),
function_rows AS (
    SELECT
        3 AS cat_order,
        'FUNCTION'::text AS object_category,
        ef.schema_name,
        ef.fn_name AS object_name,
        pg_catalog.format('%I.%I(%s)', ef.schema_name, ef.fn_name, ef.arg_types) AS object_signature,
        ef.presence_tier,
        (p.oid IS NOT NULL) AS exists_in_catalog,
        pg_catalog.pg_get_userbyid(p.proowner) AS owner_name,
        CASE
            WHEN p.oid IS NULL THEN 'missing'
            ELSE pg_catalog.format(
                'secdef=%s, strict_search_path=%s, explicit_acl=%s',
                p.prosecdef,
                EXISTS (SELECT 1 FROM pg_catalog.unnest(COALESCE(p.proconfig, ARRAY[]::text[])) cfg WHERE cfg = 'search_path=pg_catalog, public, pg_temp'),
                (p.proacl IS NOT NULL)
            )
        END AS security_summary,
        CASE
            WHEN p.oid IS NULL AND ef.presence_tier = 'REQUIRED' THEN 'FAIL'
            WHEN p.oid IS NULL THEN 'INCOMPLETE'
            WHEN pg_catalog.pg_get_userbyid(p.proowner) <> 'postgres' THEN 'FAIL'
            WHEN p.prosecdef IS TRUE AND NOT EXISTS (SELECT 1 FROM pg_catalog.unnest(COALESCE(p.proconfig, ARRAY[]::text[])) cfg WHERE cfg = 'search_path=pg_catalog, public, pg_temp') THEN 'FAIL'
            ELSE 'PASS'
        END AS audit_status,
        CASE
            WHEN p.oid IS NULL AND ef.presence_tier = 'REQUIRED' THEN 'FAIL: Required security function missing (' || ef.purpose || ').'
            WHEN p.oid IS NULL THEN 'INCOMPLETE: Optional security function not deployed (' || ef.purpose || ').'
            WHEN pg_catalog.pg_get_userbyid(p.proowner) <> 'postgres' THEN 'FAIL: Security function owner is not postgres.'
            WHEN p.prosecdef IS TRUE AND NOT EXISTS (SELECT 1 FROM pg_catalog.unnest(COALESCE(p.proconfig, ARRAY[]::text[])) cfg WHERE cfg = 'search_path=pg_catalog, public, pg_temp')
                THEN 'FAIL: SECURITY DEFINER function missing pinned search_path=pg_catalog, public, pg_temp.'
            ELSE 'PASS: Function exists with expected owner/search_path baseline (' || ef.purpose || ').'
        END AS interpretation
    FROM expected_functions ef
    LEFT JOIN pg_catalog.pg_namespace n ON n.nspname = ef.schema_name
    LEFT JOIN pg_catalog.pg_proc p
      ON p.pronamespace = n.oid
     AND p.proname = ef.fn_name
     AND pg_catalog.oidvectortypes(p.proargtypes) = ef.arg_types
     AND p.prokind IN ('f','p')
),
trigger_rows AS (
    SELECT
        4 AS cat_order,
        'TRIGGER'::text AS object_category,
        et.schema_name,
        et.trigger_name AS object_name,
        pg_catalog.format('%I on %I.%I', et.trigger_name, et.schema_name, et.table_name) AS object_signature,
        et.presence_tier,
        (t.oid IS NOT NULL) AS exists_in_catalog,
        pg_catalog.pg_get_userbyid(c.relowner) AS owner_name,
        CASE
            WHEN c.oid IS NULL THEN 'target table missing'
            WHEN t.oid IS NULL THEN 'trigger missing'
            ELSE pg_catalog.format('tgenabled=%s', t.tgenabled)
        END AS security_summary,
        CASE
            WHEN c.oid IS NULL AND et.presence_tier = 'REQUIRED' THEN 'FAIL'
            WHEN c.oid IS NULL THEN 'INCOMPLETE'
            WHEN t.oid IS NULL THEN 'FAIL'
            WHEN t.tgenabled NOT IN ('O','A') THEN 'FAIL'
            ELSE 'PASS'
        END AS audit_status,
        CASE
            WHEN c.oid IS NULL AND et.presence_tier = 'REQUIRED' THEN 'FAIL: Target table missing for required trigger (' || et.purpose || ').'
            WHEN c.oid IS NULL THEN 'INCOMPLETE: Target table not deployed for optional trigger (' || et.purpose || ').'
            WHEN t.oid IS NULL THEN 'FAIL: Required security trigger missing (' || et.purpose || ').'
            WHEN t.tgenabled NOT IN ('O','A') THEN 'FAIL: Security trigger disabled.'
            ELSE 'PASS: Security trigger present and enabled (' || et.purpose || ').'
        END AS interpretation
    FROM expected_triggers et
    LEFT JOIN pg_catalog.pg_namespace n ON n.nspname = et.schema_name
    LEFT JOIN pg_catalog.pg_class c ON c.relnamespace = n.oid AND c.relname = et.table_name AND c.relkind IN ('r','p')
    LEFT JOIN pg_catalog.pg_trigger t ON t.tgrelid = c.oid AND t.tgname = et.trigger_name AND NOT t.tgisinternal
),
all_objects AS (
    SELECT * FROM schema_rows
    UNION ALL
    SELECT * FROM table_rows
    UNION ALL
    SELECT * FROM function_rows
    UNION ALL
    SELECT * FROM trigger_rows
)
SELECT
    object_category,
    schema_name,
    object_name,
    object_signature,
    presence_tier,
    exists_in_catalog,
    owner_name,
    security_summary,
    audit_status,
    interpretation
FROM all_objects
ORDER BY
    cat_order,
    CASE presence_tier WHEN 'REQUIRED' THEN 1 ELSE 2 END,
    schema_name,
    object_signature COLLATE "C";
