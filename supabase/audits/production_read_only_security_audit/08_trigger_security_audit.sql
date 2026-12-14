-- ============================================================================
-- GoAMAAS Production Read-Only Security Audit — File 08
-- Expected Target Production Supabase Ref: rqmgnewipgqgmvzpbrfn
-- Purpose: Protection Triggers Audit on Critical Tables.
--
-- Verifies exact trigger names, target tables, bound trigger functions, and
-- enabled status (tgenabled IN ('O', 'A')), including trg_protect_service_trial
-- and trg_protect_profile_role_insert.
--
-- SAFETY: Strictly single read-only WITH...SELECT statement. No mutations.
-- ============================================================================
WITH expected_triggers(schema_name, table_name, trigger_name, expected_fn_schema, expected_fn_name, presence_tier, purpose) AS (
    VALUES
        ('public','profiles',                    'trg_protect_profile_role',                    'public','protect_profile_role',                    'REQUIRED',                  'Blocks profile role update self-escalation.'),
        ('public','profiles',                    'trg_protect_profile_role_insert',             'public','protect_profile_role_insert',             'REQUIRED',                  'Blocks admin role spoofing on profile INSERT.'),
        ('public','store_members',               'trg_protect_store_membership',                'public','protect_store_membership',                'REQUIRED',                  'Blocks manager/staff escalation & invite hijacking.'),
        ('public','stores',                      'trg_protect_store_ownership',                 'public','protect_store_ownership',                 'REQUIRED',                  'Blocks unauthorized store owner_id transfers.'),
        ('public','products',                    'trg_protect_products_store_id',               'public','protect_tenant_store_id',                 'REQUIRED',                  'Blocks moving products across stores.'),
        ('public','products',                    'trg_validate_product_website_scope',          'public','validate_product_website_scope',          'REQUIRED',                  'Validates product website ownership & blocks unsafe URIs.'),
        ('public','orders',                      'trg_protect_orders_store_id',                 'public','protect_tenant_store_id',                 'REQUIRED',                  'Blocks moving orders across stores.'),
        ('public','customers',                   'trg_protect_customers_store_id',              'public','protect_tenant_store_id',                 'REQUIRED',                  'Blocks moving customers across stores.'),
        ('public','inventory_movements',         'trg_protect_inventory_movements_store_id',    'public','protect_tenant_store_id',                 'REQUIRED',                  'Blocks moving inventory movements across stores.'),
        ('public','support_tickets',             'trg_protect_support_tickets_user_id',         'public','protect_user_ownership',                  'REQUIRED',                  'Blocks unauthorized support_tickets user_id reassignment.'),
        ('public','subscribed_websites',         'trg_protect_subscribed_website_security',     'public','protect_subscribed_website_security',     'REQUIRED',                  'Protects subscription billing, ownership, status & deployment invariants.'),
        ('public','payment_requests',            'trg_protect_payment_request_integrity',       'public','protect_payment_request_integrity',       'REQUIRED',                  'Enforces capability token & payment_requests immutability.'),
        ('public','payment_requests',            'trg_block_payment_requests_truncate',         'public','block_payment_requests_truncate',         'REQUIRED',                  'Blocks TRUNCATE on payment_requests.'),
        ('public','payment_requests',            'trg_validate_payment_request_pricing_and_method','public','validate_payment_request_pricing_and_method','REQUIRED',               'Enforces server-side pricing catalog & enabled gateway.'),
        ('public','service_trials',              'trg_protect_service_trial',                   'public','protect_service_trial_invariants',        'REQUIRED',                  'Blocks website free trials & client trial extension tampering.'),
        ('public','website_lifecycle_audit_logs','trg_protect_website_lifecycle_audit_logs',    'public','protect_website_lifecycle_audit_logs',    'REQUIRED',                  'Enforces append-only lifecycle audit log immutability.'),
        ('public','website_lifecycle_audit_logs','trg_block_website_lifecycle_audit_logs_truncate','public','block_website_lifecycle_audit_logs_truncate','REQUIRED',              'Blocks TRUNCATE on website_lifecycle_audit_logs.'),
        ('public','business_module_records',     'trg_bmr_updated_at',                          'public','fn_goamaas_business_module_records_updated_at','OPTIONAL_IF_TABLE_DEPLOYED','Maintains updated_at when business_module_records is deployed.'),
        ('auth',  'users',                       'on_auth_user_created',                        'public','handle_new_user',                         'OPTIONAL_IF_TABLE_DEPLOYED','Provisions new user profile with hardcoded merchant role.')
),
target_tables AS (
    SELECT n.nspname AS schema_name, c.relname AS table_name, c.oid AS rel_oid
    FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE c.relkind IN ('r', 'p')
      AND n.nspname IN ('public', 'auth')
),
catalog_trgs AS (
    SELECT
        n.nspname AS schema_name,
        c.relname AS table_name,
        t.tgname AS trigger_name,
        t.tgenabled::text AS tgenabled,
        pn.nspname AS actual_fn_schema,
        p.proname AS actual_fn_name
    FROM pg_catalog.pg_trigger t
    JOIN pg_catalog.pg_class c ON c.oid = t.tgrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    JOIN pg_catalog.pg_proc p ON p.oid = t.tgfoid
    JOIN pg_catalog.pg_namespace pn ON pn.oid = p.pronamespace
    WHERE NOT t.tgisinternal
      AND n.nspname IN ('public', 'auth')
)
SELECT
    et.schema_name,
    et.table_name,
    et.trigger_name,
    et.presence_tier,
    (tt.rel_oid IS NOT NULL) AS target_table_exists,
    (ct.trigger_name IS NOT NULL) AS trigger_exists,
    ct.tgenabled,
    CASE WHEN ct.actual_fn_name IS NOT NULL THEN pg_catalog.format('%I.%I', ct.actual_fn_schema, ct.actual_fn_name) ELSE NULL END AS actual_trigger_function,
    pg_catalog.format('%I.%I', et.expected_fn_schema, et.expected_fn_name) AS expected_trigger_function,
    CASE
        WHEN tt.rel_oid IS NULL AND et.presence_tier = 'REQUIRED' THEN 'FAIL'
        WHEN tt.rel_oid IS NULL AND et.presence_tier = 'OPTIONAL_IF_TABLE_DEPLOYED' THEN 'INCOMPLETE'
        WHEN ct.trigger_name IS NULL THEN 'FAIL'
        WHEN ct.tgenabled NOT IN ('O', 'A') THEN 'FAIL'
        WHEN ct.actual_fn_schema IS DISTINCT FROM et.expected_fn_schema OR ct.actual_fn_name IS DISTINCT FROM et.expected_fn_name THEN 'FAIL'
        ELSE 'PASS'
    END AS audit_status,
    CASE
        WHEN tt.rel_oid IS NULL AND et.presence_tier = 'REQUIRED'
            THEN 'FAIL: Required target table missing for security trigger.'
        WHEN tt.rel_oid IS NULL AND et.presence_tier = 'OPTIONAL_IF_TABLE_DEPLOYED'
            THEN 'INCOMPLETE: Optional/external target table not present in catalog.'
        WHEN ct.trigger_name IS NULL
            THEN 'FAIL: Required security trigger is MISSING (' || et.purpose || ').'
        WHEN ct.tgenabled NOT IN ('O', 'A')
            THEN 'FAIL: Security trigger is DISABLED (tgenabled=' || ct.tgenabled || ').'
        WHEN ct.actual_fn_schema IS DISTINCT FROM et.expected_fn_schema OR ct.actual_fn_name IS DISTINCT FROM et.expected_fn_name
            THEN 'FAIL: Trigger calls unexpected function "' || COALESCE(pg_catalog.format('%I.%I', ct.actual_fn_schema, ct.actual_fn_name), '<NULL>') || '" instead of "' || pg_catalog.format('%I.%I', et.expected_fn_schema, et.expected_fn_name) || '".'
        ELSE 'PASS: Enabled and bound to expected guard function (' || et.purpose || ').'
    END AS interpretation
FROM expected_triggers et
LEFT JOIN target_tables tt
  ON tt.schema_name = et.schema_name
 AND tt.table_name = et.table_name
LEFT JOIN catalog_trgs ct
  ON ct.schema_name = et.schema_name
 AND ct.table_name = et.table_name
 AND ct.trigger_name = et.trigger_name
ORDER BY et.schema_name, et.table_name, et.trigger_name;
