-- ============================================================================
-- GoAMAAS Production Read-Only Security Audit — File 11
-- Expected Target Production Supabase Ref: rqmgnewipgqgmvzpbrfn
-- Purpose: Comprehensive Security Audit Summary Rollup (Catalog + Identity + Runtime).
--
-- Aggregates ALL mandatory findings across tables/RLS, policies, ACLs,
-- functions, pg_depend dependencies, and triggers.
-- Keeps project_identity_status and runtime_verification_status INCOMPLETE.
-- Never reports overall_audit_status = 'PASS' from SQL catalog queries alone.
--
-- SAFETY: Strictly single read-only WITH...SELECT statement. No mutations.
-- ============================================================================
WITH
-- Domain 1: Tables, RLS Flags & Policy Inventory
exp_tbl(schema_name, table_name, presence_tier, require_no_force, baseline_kind, expected_policy_count, expected_policy_names) AS (
    VALUES
        ('public','website_blog_posts','REQUIRED',true,'BLOG_DUAL_STATE',7,ARRAY['Author Select Blog Posts','Admin Select Blog Posts','Public Select Published Blog Posts','Author Insert Blog Posts','Author Update Blog Posts','Author Delete Blog Posts','Service Role Full Access Blog Posts']::text[]),
        ('public','subscribed_websites','REQUIRED',true,'EXACT_SET',5,ARRAY['Subscribed websites select policy','Subscribed websites insert policy','Subscribed websites update policy','Subscribed websites delete policy','Subscribed websites service role policy']::text[]),
        ('public','profiles','REQUIRED',true,'EXACT_SET',4,ARRAY['Profiles select policy','Profiles insert policy','Profiles update policy','Profiles delete policy']::text[]),
        ('storage','objects','REQUIRED',false,'EXACT_SET',4,ARRAY['Website assets public read','Website assets owner insert','Website assets owner update','Website assets owner delete']::text[]),
        ('storage','buckets','REQUIRED',false,'STORAGE_PLATFORM',0,ARRAY[]::text[]),
        ('public','stores','REQUIRED',true,'EXACT_SET',5,ARRAY['Stores select policy','Stores insert policy','Stores update policy','Stores delete policy','Stores service role policy']::text[]),
        ('public','store_members','REQUIRED',true,'EXACT_SET',4,ARRAY['Store members select policy','Store members insert policy','Store members update policy','Store members delete policy']::text[]),
        ('public','products','REQUIRED',true,'EXACT_SET',5,ARRAY['Products select policy','Products insert policy','Products update policy','Products delete policy','Products service role policy']::text[]),
        ('public','orders','REQUIRED',true,'EXACT_SET',4,ARRAY['Orders select policy','Orders insert policy','Orders update policy','Orders delete policy']::text[]),
        ('public','customers','REQUIRED',true,'EXACT_SET',4,ARRAY['Customers select policy','Customers insert policy','Customers update policy','Customers delete policy']::text[]),
        ('public','inventory_movements','REQUIRED',true,'EXACT_SET',4,ARRAY['Inventory movements select policy','Inventory movements insert policy','Inventory movements update policy','Inventory movements delete policy']::text[]),
        ('public','support_tickets','REQUIRED',true,'EXACT_SET',4,ARRAY['Support tickets select policy','Support tickets insert policy','Support tickets update policy','Support tickets delete policy']::text[]),
        ('public','service_trials','REQUIRED',true,'EXACT_SET',5,ARRAY['Service trials select policy','Service trials insert policy','Service trials update policy','Service trials delete policy','Service trials service role policy']::text[]),
        ('public','payment_requests','REQUIRED',true,'EXACT_SET',3,ARRAY['Payment requests select policy','Payment requests insert policy','Payment requests service role policy']::text[]),
        ('public','payment_gateway_configs','REQUIRED',true,'EXACT_SET',2,ARRAY['Payment gateway configs select policy','Payment gateway configs service role policy']::text[]),
        ('public','service_pricing_catalog','REQUIRED',true,'EXACT_SET',2,ARRAY['Service pricing catalog select policy','Service pricing catalog service role policy']::text[]),
        ('public','website_lifecycle_audit_logs','REQUIRED',true,'EXACT_SET',2,ARRAY['Website lifecycle audit logs admin select policy','Website lifecycle audit logs service role policy']::text[]),
        ('amaas_internal','payment_review_authorizations','REQUIRED',true,'ZERO_POLICIES',0,ARRAY[]::text[]),
        ('public','business_module_records','OPTIONAL_IF_DEPLOYED',true,'EXACT_SET',4,ARRAY['Merchants view own business records','Merchants insert own business records','Merchants update own business records','Merchants delete own business records']::text[]),
        ('public','merchant_checkout_settings','OPTIONAL_IF_DEPLOYED',true,'EXACT_SET',4,ARRAY['Merchant checkout settings owner select','Merchant checkout settings owner insert','Merchant checkout settings owner update','Merchant checkout settings owner delete']::text[]),
        ('public','merchant_payment_gateway_secrets','OPTIONAL_IF_DEPLOYED',true,'ZERO_POLICIES',0,ARRAY[]::text[]),
        ('public','website_deletion_storage_cleanups','OPTIONAL_IF_DEPLOYED',true,'EXACT_SET',2,ARRAY['Website deletion storage cleanups admin select','Website deletion storage cleanups service role policy']::text[]),
        ('public','storage_deletion_reservations','OPTIONAL_IF_DEPLOYED',true,'EXACT_SET',1,ARRAY['Storage deletion reservations service role policy']::text[])
),
cat_tbl AS (
    SELECT n.nspname AS schema_name, c.relname AS table_name, c.oid AS rel_oid, c.relowner, c.relrowsecurity, c.relforcerowsecurity, c.relacl
    FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE c.relkind IN ('r', 'p') AND n.nspname IN ('public', 'storage', 'amaas_internal')
),
pol_rows AS (
    SELECT
        p.schemaname AS schema_name, p.tablename AS table_name, p.policyname::text AS policyname,
        p.permissive, p.cmd, p.roles,
        NULLIF(pg_catalog.btrim(pg_catalog.replace(pg_catalog.replace(pg_catalog.regexp_replace(pg_catalog.regexp_replace(pg_catalog.regexp_replace(pg_catalog.replace(COALESCE(p.qual, ''), E'\r', ''), '\s+', ' ', 'g'), '\mpublic\.', '', 'g'), '::text\M', '', 'g'), '( ', '('), ' )', ')')), '') AS norm_qual,
        NULLIF(pg_catalog.btrim(pg_catalog.replace(pg_catalog.replace(pg_catalog.regexp_replace(pg_catalog.regexp_replace(pg_catalog.regexp_replace(pg_catalog.replace(COALESCE(p.with_check, ''), E'\r', ''), '\s+', ' ', 'g'), '\mpublic\.', '', 'g'), '::text\M', '', 'g'), '( ', '('), ' )', ')')), '') AS norm_with_check,
        pg_catalog.count(*) OVER (PARTITION BY p.schemaname, p.tablename, p.policyname) AS name_occurrences
    FROM pg_catalog.pg_policies p
    WHERE p.schemaname IN ('public', 'storage', 'amaas_internal')
),
tbl_eval AS (
    SELECT
        COALESCE(et.schema_name, ct.schema_name) AS schema_name,
        COALESCE(et.table_name, ct.table_name) AS table_name,
        COALESCE(et.presence_tier, 'ADDITIONAL_CATALOG_TABLE') AS presence_tier,
        (ct.rel_oid IS NOT NULL) AS table_exists,
        ct.relrowsecurity,
        ct.relforcerowsecurity,
        et.require_no_force,
        COALESCE(et.baseline_kind, 'UNBASELINED') AS baseline_kind,
        et.expected_policy_count,
        et.expected_policy_names,
        (SELECT pg_catalog.count(*)::integer FROM pol_rows pr WHERE pr.schema_name = COALESCE(et.schema_name, ct.schema_name) AND pr.table_name = COALESCE(et.table_name, ct.table_name)) AS actual_pol_count,
        (SELECT pg_catalog.count(DISTINCT pr.policyname)::integer FROM pol_rows pr WHERE pr.schema_name = COALESCE(et.schema_name, ct.schema_name) AND pr.table_name = COALESCE(et.table_name, ct.table_name)) AS distinct_pol_count,
        COALESCE((SELECT pg_catalog.array_agg(pr.policyname) FROM pol_rows pr WHERE pr.schema_name = COALESCE(et.schema_name, ct.schema_name) AND pr.table_name = COALESCE(et.table_name, ct.table_name)), ARRAY[]::text[]) AS actual_names
    FROM exp_tbl et
    FULL OUTER JOIN cat_tbl ct ON ct.schema_name = et.schema_name AND ct.table_name = et.table_name
),
-- Domain 2: Exact Policy Specs
exp_pol_spec(schema_name, table_name, policyname, policy_class, expected_permissive, expected_cmd, expected_roles, expected_qual, expected_with_check) AS (
    VALUES
        ('public','website_blog_posts','Author Select Blog Posts','HARDENED','PERMISSIVE','SELECT',ARRAY['authenticated']::name[],'can_author_website_blog(website_id)',NULL::text),
        ('public','website_blog_posts','Admin Select Blog Posts','HARDENED','PERMISSIVE','SELECT',ARRAY['authenticated']::name[],'is_admin()',NULL::text),
        ('public','website_blog_posts','Public Select Published Blog Posts','LEGITIMATE_PUBLIC_READ','PERMISSIVE','SELECT',ARRAY['anon','authenticated']::name[],'((status = ''published'') AND is_website_publicly_live(website_id))',NULL::text),
        ('public','website_blog_posts','Author Insert Blog Posts','HARDENED','PERMISSIVE','INSERT',ARRAY['authenticated']::name[],NULL::text,'(can_author_website_blog(website_id) AND is_website_subscription_active(website_id))'),
        ('public','website_blog_posts','Author Update Blog Posts','HARDENED','PERMISSIVE','UPDATE',ARRAY['authenticated']::name[],'(can_author_website_blog(website_id) AND is_website_subscription_active(website_id))','(can_author_website_blog(website_id) AND is_website_subscription_active(website_id))'),
        ('public','website_blog_posts','Author Delete Blog Posts','HARDENED','PERMISSIVE','DELETE',ARRAY['authenticated']::name[],'(can_author_website_blog(website_id) AND is_website_subscription_active(website_id))',NULL::text),
        ('public','website_blog_posts','Service Role Full Access Blog Posts','SERVICE_ROLE','PERMISSIVE','ALL',ARRAY['service_role']::name[],'true','true'),
        ('public','website_blog_posts','Blog posts active sub delete policy','BLOG_BASELINE','PERMISSIVE','DELETE',ARRAY['authenticated']::name[],'(can_author_website_blog(website_id) AND is_website_subscription_active(website_id))',NULL::text),
        ('public','website_blog_posts','Blog posts active sub insert policy','BLOG_BASELINE','PERMISSIVE','INSERT',ARRAY['authenticated']::name[],NULL::text,'(can_author_website_blog(website_id) AND is_website_subscription_active(website_id))'),
        ('public','website_blog_posts','Blog posts active sub update policy','BLOG_BASELINE','PERMISSIVE','UPDATE',ARRAY['authenticated']::name[],'(can_author_website_blog(website_id) AND is_website_subscription_active(website_id))','(can_author_website_blog(website_id) AND is_website_subscription_active(website_id))'),
        ('public','website_blog_posts','Blog posts owner delete policy','BLOG_BASELINE','PERMISSIVE','DELETE',ARRAY['authenticated']::name[],'(EXISTS (SELECT 1 FROM subscribed_websites sw WHERE ((sw.id = website_blog_posts.website_id) AND ((sw.user_id = auth.uid()) OR ((sw.store_id IS NOT NULL) AND can_manage_store(sw.store_id)) OR is_admin()))))',NULL::text),
        ('public','website_blog_posts','Blog posts owner insert policy','BLOG_BASELINE','PERMISSIVE','INSERT',ARRAY['authenticated']::name[],NULL::text,'(((user_id = auth.uid()) OR is_admin()) AND (EXISTS (SELECT 1 FROM subscribed_websites sw WHERE ((sw.id = website_blog_posts.website_id) AND ((sw.user_id = auth.uid()) OR ((sw.store_id IS NOT NULL) AND can_manage_store(sw.store_id)) OR is_admin())))))'),
        ('public','website_blog_posts','Blog posts owner read policy','BLOG_BASELINE','PERMISSIVE','SELECT',ARRAY['authenticated']::name[],'((user_id = auth.uid()) OR ((store_id IS NOT NULL) AND can_access_store(store_id)) OR (EXISTS (SELECT 1 FROM subscribed_websites sw WHERE ((sw.id = website_blog_posts.website_id) AND ((sw.user_id = auth.uid()) OR ((sw.store_id IS NOT NULL) AND can_access_store(sw.store_id)))))) OR is_admin())',NULL::text),
        ('public','website_blog_posts','Blog posts owner select policy','BLOG_BASELINE','PERMISSIVE','SELECT',ARRAY['authenticated']::name[],'can_author_website_blog(website_id)',NULL::text),
        ('public','website_blog_posts','Blog posts owner update policy','BLOG_BASELINE','PERMISSIVE','UPDATE',ARRAY['authenticated']::name[],'(EXISTS (SELECT 1 FROM subscribed_websites sw WHERE ((sw.id = website_blog_posts.website_id) AND ((sw.user_id = auth.uid()) OR ((sw.store_id IS NOT NULL) AND can_manage_store(sw.store_id)) OR is_admin()))))','(EXISTS (SELECT 1 FROM subscribed_websites sw WHERE ((sw.id = website_blog_posts.website_id) AND ((sw.user_id = auth.uid()) OR ((sw.store_id IS NOT NULL) AND can_manage_store(sw.store_id)) OR is_admin()))))'),
        ('public','website_blog_posts','Blog posts public published read policy','BLOG_BASELINE_PUBLIC','PERMISSIVE','SELECT',ARRAY['anon','authenticated']::name[],'((status = ''published'') AND is_website_publicly_live(website_id))',NULL::text),
        ('public','website_blog_posts','Blog posts public published select policy','BLOG_BASELINE_PUBLIC','PERMISSIVE','SELECT',ARRAY['anon','authenticated']::name[],'((status = ''published'') AND is_website_subscription_active(website_id) AND (EXISTS (SELECT 1 FROM subscribed_websites sw WHERE ((sw.id = website_blog_posts.website_id) AND (sw.deployment_status = ''live'')))))',NULL::text),
        ('public','website_blog_posts','Blog posts service role policy','BLOG_BASELINE','PERMISSIVE','ALL',ARRAY['service_role']::name[],'true','true'),
        ('public','profiles','Profiles select policy','TENANT_AUTHENTICATED','PERMISSIVE','SELECT',ARRAY['authenticated']::name[],'((auth.uid() = id) OR is_admin())',NULL::text),
        ('public','profiles','Profiles insert policy','TENANT_AUTHENTICATED','PERMISSIVE','INSERT',ARRAY['authenticated']::name[],NULL::text,'((auth.uid() = id) AND ((role = ''merchant'') OR is_admin()))'),
        ('public','profiles','Profiles update policy','TENANT_AUTHENTICATED','PERMISSIVE','UPDATE',ARRAY['authenticated']::name[],'((auth.uid() = id) OR is_admin())','((auth.uid() = id) OR is_admin())'),
        ('public','profiles','Profiles delete policy','TENANT_AUTHENTICATED','PERMISSIVE','DELETE',ARRAY['authenticated']::name[],'is_admin()',NULL::text),
        ('public','stores','Stores select policy','TENANT_AUTHENTICATED','PERMISSIVE','SELECT',ARRAY['authenticated']::name[],'((auth.uid() = owner_id) OR can_access_store(id))',NULL::text),
        ('public','stores','Stores insert policy','TENANT_AUTHENTICATED','PERMISSIVE','INSERT',ARRAY['authenticated']::name[],NULL::text,'(auth.uid() = owner_id)'),
        ('public','stores','Stores update policy','TENANT_AUTHENTICATED','PERMISSIVE','UPDATE',ARRAY['authenticated']::name[],'((auth.uid() = owner_id) OR is_verified_platform_admin(auth.uid()))','((auth.uid() = owner_id) OR is_verified_platform_admin(auth.uid()))'),
        ('public','stores','Stores delete policy','TENANT_AUTHENTICATED','PERMISSIVE','DELETE',ARRAY['authenticated']::name[],'is_verified_platform_admin(auth.uid())',NULL::text),
        ('public','stores','Stores service role policy','SERVICE_ROLE','PERMISSIVE','ALL',ARRAY['service_role']::name[],'true','true'),
        ('public','store_members','Store members select policy','TENANT_AUTHENTICATED','PERMISSIVE','SELECT',ARRAY['authenticated']::name[],'(can_access_store(store_id) OR (user_id = auth.uid()) OR ((user_id IS NULL) AND (lower(email) = lower((SELECT profiles.email FROM profiles WHERE (profiles.id = auth.uid()))))))',NULL::text),
        ('public','store_members','Store members insert policy','TENANT_AUTHENTICATED','PERMISSIVE','INSERT',ARRAY['authenticated']::name[],NULL::text,'can_manage_store(store_id)'),
        ('public','store_members','Store members update policy','TENANT_AUTHENTICATED','PERMISSIVE','UPDATE',ARRAY['authenticated']::name[],'(can_manage_store(store_id) OR (user_id = auth.uid()) OR ((user_id IS NULL) AND (lower(email) = lower((SELECT profiles.email FROM profiles WHERE (profiles.id = auth.uid()))))))','(can_manage_store(store_id) OR (user_id = auth.uid()))'),
        ('public','store_members','Store members delete policy','TENANT_AUTHENTICATED','PERMISSIVE','DELETE',ARRAY['authenticated']::name[],'((EXISTS (SELECT 1 FROM stores s WHERE ((s.id = store_members.store_id) AND (s.owner_id = auth.uid())))) OR is_admin() OR (user_id = auth.uid()) OR (can_manage_store(store_id) AND (role = ''staff'')))',NULL::text),
        ('public','products','Products select policy','TENANT_AUTHENTICATED','PERMISSIVE','SELECT',ARRAY['authenticated']::name[],'can_access_store(store_id)',NULL::text),
        ('public','products','Products insert policy','TENANT_AUTHENTICATED','PERMISSIVE','INSERT',ARRAY['authenticated']::name[],NULL::text,'can_manage_store(store_id)'),
        ('public','products','Products update policy','TENANT_AUTHENTICATED','PERMISSIVE','UPDATE',ARRAY['authenticated']::name[],'can_manage_store(store_id)','can_manage_store(store_id)'),
        ('public','products','Products delete policy','TENANT_AUTHENTICATED','PERMISSIVE','DELETE',ARRAY['authenticated']::name[],'can_manage_store(store_id)',NULL::text),
        ('public','products','Products service role policy','SERVICE_ROLE','PERMISSIVE','ALL',ARRAY['service_role']::name[],'true','true'),
        ('public','orders','Orders select policy','TENANT_AUTHENTICATED','PERMISSIVE','SELECT',ARRAY['authenticated']::name[],'can_access_store(store_id)',NULL::text),
        ('public','orders','Orders insert policy','TENANT_AUTHENTICATED','PERMISSIVE','INSERT',ARRAY['authenticated']::name[],NULL::text,'can_access_store(store_id)'),
        ('public','orders','Orders update policy','TENANT_AUTHENTICATED','PERMISSIVE','UPDATE',ARRAY['authenticated']::name[],'can_manage_store(store_id)','can_manage_store(store_id)'),
        ('public','orders','Orders delete policy','TENANT_AUTHENTICATED','PERMISSIVE','DELETE',ARRAY['authenticated']::name[],'can_manage_store(store_id)',NULL::text),
        ('public','customers','Customers select policy','TENANT_AUTHENTICATED','PERMISSIVE','SELECT',ARRAY['authenticated']::name[],'can_access_store(store_id)',NULL::text),
        ('public','customers','Customers insert policy','TENANT_AUTHENTICATED','PERMISSIVE','INSERT',ARRAY['authenticated']::name[],NULL::text,'can_manage_store(store_id)'),
        ('public','customers','Customers update policy','TENANT_AUTHENTICATED','PERMISSIVE','UPDATE',ARRAY['authenticated']::name[],'can_manage_store(store_id)','can_manage_store(store_id)'),
        ('public','customers','Customers delete policy','TENANT_AUTHENTICATED','PERMISSIVE','DELETE',ARRAY['authenticated']::name[],'can_manage_store(store_id)',NULL::text),
        ('public','inventory_movements','Inventory movements select policy','TENANT_AUTHENTICATED','PERMISSIVE','SELECT',ARRAY['authenticated']::name[],'can_access_store(store_id)',NULL::text),
        ('public','inventory_movements','Inventory movements insert policy','TENANT_AUTHENTICATED','PERMISSIVE','INSERT',ARRAY['authenticated']::name[],NULL::text,'can_manage_store(store_id)'),
        ('public','inventory_movements','Inventory movements update policy','TENANT_AUTHENTICATED','PERMISSIVE','UPDATE',ARRAY['authenticated']::name[],'can_manage_store(store_id)','can_manage_store(store_id)'),
        ('public','inventory_movements','Inventory movements delete policy','TENANT_AUTHENTICATED','PERMISSIVE','DELETE',ARRAY['authenticated']::name[],'(is_admin() OR (EXISTS (SELECT 1 FROM stores s WHERE ((s.id = inventory_movements.store_id) AND (s.owner_id = auth.uid())))))',NULL::text),
        ('public','support_tickets','Support tickets select policy','TENANT_AUTHENTICATED','PERMISSIVE','SELECT',ARRAY['authenticated']::name[],'((auth.uid() = user_id) OR is_admin())',NULL::text),
        ('public','support_tickets','Support tickets insert policy','TENANT_AUTHENTICATED','PERMISSIVE','INSERT',ARRAY['authenticated']::name[],NULL::text,'(auth.uid() = user_id)'),
        ('public','support_tickets','Support tickets update policy','TENANT_AUTHENTICATED','PERMISSIVE','UPDATE',ARRAY['authenticated']::name[],'((auth.uid() = user_id) OR is_admin())','((auth.uid() = user_id) OR is_admin())'),
        ('public','support_tickets','Support tickets delete policy','TENANT_AUTHENTICATED','PERMISSIVE','DELETE',ARRAY['authenticated']::name[],'is_admin()',NULL::text),
        ('public','subscribed_websites','Subscribed websites select policy','TENANT_AUTHENTICATED','PERMISSIVE','SELECT',ARRAY['authenticated']::name[],'((auth.uid() = user_id) OR is_admin() OR ((store_id IS NOT NULL) AND can_access_store(store_id)))',NULL::text),
        ('public','subscribed_websites','Subscribed websites insert policy','TENANT_AUTHENTICATED','PERMISSIVE','INSERT',ARRAY['authenticated']::name[],NULL::text,'(((auth.uid() = user_id) AND ((store_id IS NULL) OR can_manage_store(store_id)) AND (COALESCE(payment_status, ''pending'') = ANY (ARRAY[''pending'', ''pending_review''])) AND (COALESCE(deployment_status, ''deploying'') = ANY (ARRAY[''deploying'', ''ready'', ''provisioning'', ''draft'', ''failed'']))) OR is_admin())'),
        ('public','subscribed_websites','Subscribed websites update policy','TENANT_AUTHENTICATED','PERMISSIVE','UPDATE',ARRAY['authenticated']::name[],'((auth.uid() = user_id) OR is_admin() OR ((store_id IS NOT NULL) AND can_manage_store(store_id)))','((auth.uid() = user_id) OR is_admin() OR ((store_id IS NOT NULL) AND can_manage_store(store_id)))'),
        ('public','subscribed_websites','Subscribed websites delete policy','TENANT_AUTHENTICATED','PERMISSIVE','DELETE',ARRAY['authenticated']::name[],'is_admin()',NULL::text),
        ('public','subscribed_websites','Subscribed websites service role policy','SERVICE_ROLE','PERMISSIVE','ALL',ARRAY['service_role']::name[],'true','true'),
        ('public','payment_requests','Payment requests select policy','TENANT_AUTHENTICATED','PERMISSIVE','SELECT',ARRAY['authenticated']::name[],'((auth.uid() = user_id) OR is_verified_platform_admin(auth.uid()))',NULL::text),
        ('public','payment_requests','Payment requests insert policy','TENANT_AUTHENTICATED','PERMISSIVE','INSERT',ARRAY['authenticated']::name[],NULL::text,'((auth.uid() = user_id) AND (status = ''pending'') AND (reviewed_by IS NULL) AND (reviewed_at IS NULL) AND (admin_notes IS NULL) AND can_submit_payment_request(user_id, store_id, service_type, service_id, status))'),
        ('public','payment_requests','Payment requests service role policy','SERVICE_ROLE','PERMISSIVE','ALL',ARRAY['service_role']::name[],'true','true'),
        ('public','payment_gateway_configs','Payment gateway configs select policy','AUTHENTICATED_CONFIG_READ','PERMISSIVE','SELECT',ARRAY['authenticated']::name[],'true',NULL::text),
        ('public','payment_gateway_configs','Payment gateway configs service role policy','SERVICE_ROLE','PERMISSIVE','ALL',ARRAY['service_role']::name[],'true','true'),
        ('public','service_pricing_catalog','Service pricing catalog select policy','AUTHENTICATED_CONFIG_READ','PERMISSIVE','SELECT',ARRAY['authenticated']::name[],'((is_active = true) OR is_verified_platform_admin(auth.uid()))',NULL::text),
        ('public','service_pricing_catalog','Service pricing catalog service role policy','SERVICE_ROLE','PERMISSIVE','ALL',ARRAY['service_role']::name[],'true','true'),
        ('public','website_lifecycle_audit_logs','Website lifecycle audit logs admin select policy','ADMIN_ONLY','PERMISSIVE','SELECT',ARRAY['authenticated']::name[],'is_verified_platform_admin(auth.uid())',NULL::text),
        ('public','website_lifecycle_audit_logs','Website lifecycle audit logs service role policy','SERVICE_ROLE','PERMISSIVE','ALL',ARRAY['service_role']::name[],'true','true'),
        ('public','service_trials','Service trials select policy','TENANT_AUTHENTICATED','PERMISSIVE','SELECT',ARRAY['authenticated']::name[],'((auth.uid() = user_id) OR is_admin())',NULL::text),
        ('public','service_trials','Service trials insert policy','TENANT_AUTHENTICATED','PERMISSIVE','INSERT',ARRAY['authenticated']::name[],NULL::text,'((auth.uid() = user_id) AND (service_category = ANY (ARRAY[''dashboard'', ''ai_automation'', ''landing_pages''])) AND ((store_id IS NULL) OR can_access_store(store_id)) AND (expires_at <= (now() + ''7 days 00:05:00''::interval)))'),
        ('public','service_trials','Service trials update policy','TENANT_AUTHENTICATED','PERMISSIVE','UPDATE',ARRAY['authenticated']::name[],'((auth.uid() = user_id) OR is_admin())','((auth.uid() = user_id) OR is_admin())'),
        ('public','service_trials','Service trials delete policy','TENANT_AUTHENTICATED','PERMISSIVE','DELETE',ARRAY['authenticated']::name[],'is_admin()',NULL::text),
        ('public','service_trials','Service trials service role policy','SERVICE_ROLE','PERMISSIVE','ALL',ARRAY['service_role']::name[],'true','true'),
        ('storage','objects','Website assets public read','LEGITIMATE_PUBLIC_READ','PERMISSIVE','SELECT',ARRAY['public']::name[],'(bucket_id = ''website-assets'')',NULL::text),
        ('storage','objects','Website assets owner insert','STORAGE_OWNER_WRITE','PERMISSIVE','INSERT',ARRAY['authenticated']::name[],NULL::text,'((bucket_id = ''website-assets'') AND (auth.uid() IS NOT NULL) AND (COALESCE(name, '''') <> '''') AND ("left"(name, 1) <> ''/'') AND (POSITION((''..'') IN (name)) = 0) AND (POSITION((''\'') IN (name)) = 0) AND (split_part(name, ''/'', 1) = (auth.uid())) AND (NULLIF(btrim(split_part(name, ''/'', 2)), '''') IS NOT NULL))'),
        ('storage','objects','Website assets owner update','STORAGE_OWNER_WRITE','PERMISSIVE','UPDATE',ARRAY['authenticated']::name[],'((bucket_id = ''website-assets'') AND (auth.uid() IS NOT NULL) AND (split_part(ltrim(COALESCE(name, ''''), ''/''), ''/'', 1) = (auth.uid())))','((bucket_id = ''website-assets'') AND (auth.uid() IS NOT NULL) AND (COALESCE(name, '''') <> '''') AND ("left"(name, 1) <> ''/'') AND (POSITION((''..'') IN (name)) = 0) AND (POSITION((''\'') IN (name)) = 0) AND (split_part(name, ''/'', 1) = (auth.uid())) AND (NULLIF(btrim(split_part(name, ''/'', 2)), '''') IS NOT NULL))'),
        ('storage','objects','Website assets owner delete','STORAGE_OWNER_WRITE','PERMISSIVE','DELETE',ARRAY['authenticated']::name[],'((bucket_id = ''website-assets'') AND (auth.uid() IS NOT NULL) AND ((split_part(ltrim(COALESCE(name, ''''), ''/''), ''/'', 1) = (auth.uid())) OR is_verified_platform_admin(auth.uid())))',NULL::text),
        ('public','business_module_records','Merchants view own business records','TENANT_AUTHENTICATED','PERMISSIVE','SELECT',ARRAY['authenticated']::name[],'(EXISTS (SELECT 1 FROM subscribed_websites sw WHERE ((sw.id = business_module_records.website_id) AND (sw.store_id = business_module_records.store_id) AND ((sw.user_id = auth.uid()) OR can_access_store(business_module_records.store_id)))))',NULL::text),
        ('public','business_module_records','Merchants insert own business records','TENANT_AUTHENTICATED','PERMISSIVE','INSERT',ARRAY['authenticated']::name[],NULL::text,'(EXISTS (SELECT 1 FROM subscribed_websites sw WHERE ((sw.id = business_module_records.website_id) AND (sw.store_id = business_module_records.store_id) AND ((sw.user_id = auth.uid()) OR can_manage_store(business_module_records.store_id)))))'),
        ('public','business_module_records','Merchants update own business records','TENANT_AUTHENTICATED','PERMISSIVE','UPDATE',ARRAY['authenticated']::name[],'(EXISTS (SELECT 1 FROM subscribed_websites sw WHERE ((sw.id = business_module_records.website_id) AND (sw.store_id = business_module_records.store_id) AND ((sw.user_id = auth.uid()) OR can_manage_store(business_module_records.store_id)))))','(EXISTS (SELECT 1 FROM subscribed_websites sw WHERE ((sw.id = business_module_records.website_id) AND (sw.store_id = business_module_records.store_id) AND ((sw.user_id = auth.uid()) OR can_manage_store(business_module_records.store_id)))))'),
        ('public','business_module_records','Merchants delete own business records','TENANT_AUTHENTICATED','PERMISSIVE','DELETE',ARRAY['authenticated']::name[],'(EXISTS (SELECT 1 FROM subscribed_websites sw WHERE ((sw.id = business_module_records.website_id) AND (sw.store_id = business_module_records.store_id) AND ((sw.user_id = auth.uid()) OR can_manage_store(business_module_records.store_id)))))',NULL::text),
        ('public','merchant_checkout_settings','Merchant checkout settings owner select','TENANT_AUTHENTICATED','PERMISSIVE','SELECT',ARRAY['authenticated']::name[],'can_author_website_blog(website_id)',NULL::text),
        ('public','merchant_checkout_settings','Merchant checkout settings owner insert','TENANT_AUTHENTICATED','PERMISSIVE','INSERT',ARRAY['authenticated']::name[],NULL::text,'can_author_website_blog(website_id)'),
        ('public','merchant_checkout_settings','Merchant checkout settings owner update','TENANT_AUTHENTICATED','PERMISSIVE','UPDATE',ARRAY['authenticated']::name[],'can_author_website_blog(website_id)','can_author_website_blog(website_id)'),
        ('public','merchant_checkout_settings','Merchant checkout settings owner delete','TENANT_AUTHENTICATED','PERMISSIVE','DELETE',ARRAY['authenticated']::name[],'can_author_website_blog(website_id)',NULL::text),
        ('public','website_deletion_storage_cleanups','Website deletion storage cleanups admin select','ADMIN_ONLY','PERMISSIVE','SELECT',ARRAY['authenticated']::name[],'is_verified_platform_admin(auth.uid())',NULL::text),
        ('public','website_deletion_storage_cleanups','Website deletion storage cleanups service role policy','SERVICE_ROLE','PERMISSIVE','ALL',ARRAY['service_role']::name[],'true','true'),
        ('public','storage_deletion_reservations','Storage deletion reservations service role policy','SERVICE_ROLE','PERMISSIVE','ALL',ARRAY['service_role']::name[],'true','true')
),
pol_eval AS (
    SELECT
        pr.schema_name, pr.table_name, pr.policyname,
        eps.policy_class,
        (et.table_name IS NOT NULL) AS is_baselined_table,
        (
            eps.policyname IS NOT NULL AND pr.name_occurrences = 1
            AND pr.permissive = eps.expected_permissive AND pr.cmd IS NOT DISTINCT FROM eps.expected_cmd
            AND pr.roles IS NOT DISTINCT FROM eps.expected_roles AND pr.norm_qual IS NOT DISTINCT FROM eps.expected_qual
            AND pr.norm_with_check IS NOT DISTINCT FROM eps.expected_with_check
        ) AS exact_match,
        ('public'::name = ANY(pr.roles)) AS has_pub,
        ('anon'::name = ANY(pr.roles)) AS has_anon,
        ('authenticated'::name = ANY(pr.roles)) AS has_auth,
        pr.cmd, pr.norm_qual, pr.norm_with_check
    FROM pol_rows pr
    LEFT JOIN exp_pol_spec eps ON eps.schema_name = pr.schema_name AND eps.table_name = pr.table_name AND eps.policyname = pr.policyname
    LEFT JOIN exp_tbl et ON et.schema_name = pr.schema_name AND et.table_name = pr.table_name
),
-- Domain 3: ACLs
acl_specs(schema_name, table_name, presence_tier, require_explicit_relacl, expected_anon_privs, expected_auth_table_privs, require_col_grants) AS (
    VALUES
        ('public','website_blog_posts','REQUIRED',true,ARRAY['SELECT']::text[],ARRAY['DELETE','INSERT','SELECT','UPDATE']::text[],false),
        ('public','subscribed_websites','REQUIRED',true,ARRAY[]::text[],ARRAY['SELECT']::text[],true),
        ('public','profiles','REQUIRED',true,ARRAY[]::text[],ARRAY['DELETE','INSERT','SELECT','UPDATE']::text[],false),
        ('public','stores','REQUIRED',true,ARRAY[]::text[],ARRAY['INSERT','SELECT','UPDATE']::text[],false),
        ('public','store_members','REQUIRED',true,ARRAY[]::text[],ARRAY['DELETE','INSERT','SELECT','UPDATE']::text[],false),
        ('public','products','REQUIRED',true,ARRAY[]::text[],ARRAY['DELETE','INSERT','SELECT','UPDATE']::text[],false),
        ('public','orders','REQUIRED',true,ARRAY[]::text[],ARRAY['DELETE','INSERT','SELECT','UPDATE']::text[],false),
        ('public','customers','REQUIRED',true,ARRAY[]::text[],ARRAY['DELETE','INSERT','SELECT','UPDATE']::text[],false),
        ('public','inventory_movements','REQUIRED',true,ARRAY[]::text[],ARRAY['DELETE','INSERT','SELECT','UPDATE']::text[],false),
        ('public','support_tickets','REQUIRED',true,ARRAY[]::text[],ARRAY['INSERT','SELECT','UPDATE']::text[],false),
        ('public','service_trials','REQUIRED',true,ARRAY[]::text[],ARRAY['INSERT','SELECT','UPDATE']::text[],false),
        ('public','payment_requests','REQUIRED',true,ARRAY[]::text[],ARRAY['INSERT','SELECT']::text[],false),
        ('public','payment_gateway_configs','REQUIRED',true,ARRAY[]::text[],ARRAY['SELECT']::text[],false),
        ('public','service_pricing_catalog','REQUIRED',true,ARRAY[]::text[],ARRAY['SELECT']::text[],false),
        ('public','website_lifecycle_audit_logs','REQUIRED',true,ARRAY[]::text[],ARRAY['SELECT']::text[],false),
        ('amaas_internal','payment_review_authorizations','REQUIRED',false,ARRAY[]::text[],ARRAY[]::text[],false),
        ('storage','objects','REQUIRED',false,NULL::text[],NULL::text[],false),
        ('storage','buckets','REQUIRED',false,NULL::text[],NULL::text[],false),
        ('public','business_module_records','OPTIONAL_IF_DEPLOYED',true,ARRAY[]::text[],ARRAY['DELETE','INSERT','SELECT','UPDATE']::text[],false),
        ('public','merchant_checkout_settings','OPTIONAL_IF_DEPLOYED',true,ARRAY[]::text[],ARRAY['DELETE','INSERT','SELECT','UPDATE']::text[],false),
        ('public','merchant_payment_gateway_secrets','OPTIONAL_IF_DEPLOYED',false,ARRAY[]::text[],ARRAY[]::text[],false),
        ('public','website_deletion_storage_cleanups','OPTIONAL_IF_DEPLOYED',true,ARRAY[]::text[],ARRAY['SELECT']::text[],false),
        ('public','storage_deletion_reservations','OPTIONAL_IF_DEPLOYED',false,ARRAY[]::text[],ARRAY[]::text[],false)
),
rel_acl_m AS (
    SELECT
        ct.schema_name, ct.table_name, ct.rel_oid, (ct.relacl IS NULL) AS relacl_is_null,
        COALESCE(pg_catalog.bool_or(x.grantee = 0), false) AS has_pub,
        COALESCE(pg_catalog.bool_or(x.is_grantable AND x.grantee <> ct.relowner), false) AS has_grant_opt,
        COALESCE(pg_catalog.bool_or(x.grantor <> ct.relowner AND NOT COALESCE((SELECT rolsuper FROM pg_catalog.pg_roles gr WHERE gr.oid = x.grantor), false) AND COALESCE(pg_catalog.pg_get_userbyid(x.grantor), '') NOT IN ('postgres','supabase_admin','supabase_storage_admin')), false) AS bad_grantor,
        COALESCE(pg_catalog.array_agg(DISTINCT x.privilege_type ORDER BY x.privilege_type) FILTER (WHERE r.rolname = 'anon'), ARRAY[]::text[]) AS anon_privs,
        COALESCE(pg_catalog.array_agg(DISTINCT x.privilege_type ORDER BY x.privilege_type) FILTER (WHERE r.rolname = 'authenticated'), ARRAY[]::text[]) AS auth_privs,
        COALESCE(pg_catalog.bool_or(x.grantee <> 0 AND x.grantee <> ct.relowner AND COALESCE(r.rolname, '') NOT IN ('postgres','supabase_admin','supabase_storage_admin','anon','authenticated','service_role')), false) AS bad_grantee
    FROM cat_tbl ct
    LEFT JOIN LATERAL pg_catalog.aclexplode(COALESCE(ct.relacl, pg_catalog.acldefault('r', ct.relowner))) x ON true
    LEFT JOIN pg_catalog.pg_roles r ON r.oid = x.grantee
    GROUP BY ct.schema_name, ct.table_name, ct.rel_oid, ct.relowner, (ct.relacl IS NULL)
),
col_acl_m AS (
    SELECT
        a.attrelid AS rel_oid,
        pg_catalog.count(DISTINCT a.attname)::integer AS col_acl_cnt,
        COALESCE(pg_catalog.bool_or(x.grantee = 0 OR r.rolname = 'anon'), false) AS col_bad_pub_anon,
        COALESCE(pg_catalog.bool_or(x.is_grantable AND x.grantee <> c.relowner), false) AS col_grant_opt,
        COALESCE(pg_catalog.bool_or(x.grantor <> c.relowner AND NOT COALESCE((SELECT rolsuper FROM pg_catalog.pg_roles gr WHERE gr.oid = x.grantor), false) AND COALESCE(pg_catalog.pg_get_userbyid(x.grantor), '') NOT IN ('postgres','supabase_admin','supabase_storage_admin')), false) AS col_bad_grantor,
        COALESCE(pg_catalog.bool_or(x.grantee <> 0 AND x.grantee <> c.relowner AND COALESCE(r.rolname, '') NOT IN ('postgres','supabase_admin','supabase_storage_admin','authenticated','service_role')), false) AS col_bad_grantee,
        COALESCE(pg_catalog.array_agg(DISTINCT (a.attname::text COLLATE "C") ORDER BY (a.attname::text COLLATE "C")) FILTER (WHERE r.rolname = 'authenticated' AND x.privilege_type = 'INSERT'), ARRAY[]::text[]) AS ins_cols,
        COALESCE(pg_catalog.array_agg(DISTINCT (a.attname::text COLLATE "C") ORDER BY (a.attname::text COLLATE "C")) FILTER (WHERE r.rolname = 'authenticated' AND x.privilege_type = 'UPDATE'), ARRAY[]::text[]) AS upd_cols
    FROM pg_catalog.pg_attribute a
    JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    CROSS JOIN LATERAL pg_catalog.aclexplode(a.attacl) x
    LEFT JOIN pg_catalog.pg_roles r ON r.oid = x.grantee
    WHERE n.nspname IN ('public','storage','amaas_internal') AND c.relkind IN ('r','p') AND a.attnum > 0 AND NOT a.attisdropped AND a.attacl IS NOT NULL
    GROUP BY a.attrelid
),
acl_combined AS (
    SELECT
        COALESCE(s.schema_name, r.schema_name) AS schema_name,
        COALESCE(s.table_name, r.table_name) AS table_name,
        s.table_name IS NULL AS unbaselined,
        s.presence_tier,
        r.rel_oid IS NOT NULL AS tbl_exists,
        (
            (r.rel_oid IS NULL AND s.presence_tier = 'REQUIRED')
            OR COALESCE(r.has_pub, false) OR COALESCE(r.has_grant_opt, false) OR COALESCE(r.bad_grantor, false) OR COALESCE(r.bad_grantee, false)
            OR COALESCE(cm.col_bad_pub_anon, false) OR COALESCE(cm.col_grant_opt, false) OR COALESCE(cm.col_bad_grantor, false) OR COALESCE(cm.col_bad_grantee, false)
            OR (r.schema_name = 'storage' AND (r.auth_privs && ARRAY['TRUNCATE','REFERENCES','TRIGGER']::text[] OR r.anon_privs && ARRAY['INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']::text[]))
            OR (r.rel_oid IS NOT NULL AND s.table_name IS NOT NULL AND (
                (s.require_explicit_relacl AND r.relacl_is_null)
                OR (s.expected_anon_privs IS NOT NULL AND r.anon_privs IS DISTINCT FROM s.expected_anon_privs)
                OR (s.expected_auth_table_privs IS NOT NULL AND r.auth_privs IS DISTINCT FROM s.expected_auth_table_privs)
                OR (s.schema_name = 'public' AND s.table_name = 'subscribed_websites' AND (
                    COALESCE(cm.col_acl_cnt, 0) = 0
                    OR NOT (COALESCE(cm.ins_cols, ARRAY[]::text[]) @> ARRAY['id','user_id','subdomain','plan_tier','monthly_fee']::text[])
                    OR COALESCE(cm.ins_cols, ARRAY[]::text[]) && ARRAY['payment_status','deployment_status','current_period_end','grace_period_end','next_billing_date','custom_domain','activated_at','cancelled_at']::text[]
                    OR COALESCE(cm.upd_cols, ARRAY[]::text[]) IS DISTINCT FROM ARRAY['business_name','config','niche','template_id','template_name']::text[]
                ))
            ))
        ) AS is_fail,
        (
            (r.rel_oid IS NULL AND s.presence_tier = 'OPTIONAL_IF_DEPLOYED')
            OR (r.rel_oid IS NOT NULL AND s.table_name IS NULL)
            OR (r.rel_oid IS NOT NULL AND s.table_name IS NOT NULL AND NOT s.require_col_grants AND COALESCE(cm.col_acl_cnt, 0) > 0)
        ) AS is_incomplete
    FROM acl_specs s
    FULL OUTER JOIN rel_acl_m r ON r.schema_name = s.schema_name AND r.table_name = s.table_name
    LEFT JOIN col_acl_m cm ON cm.rel_oid = r.rel_oid
),
-- Domain 4: Functions
exp_fn(schema_name, fn_name, arg_types, presence_tier, expect_secdef, expected_vol, acl_tier) AS (
    VALUES
        ('public','is_admin','','REQUIRED',true,'STABLE','AUTH_SERVICE'),
        ('public','is_verified_platform_admin','uuid','REQUIRED',true,'STABLE','AUTH_SERVICE'),
        ('public','can_access_store','uuid','REQUIRED',true,'STABLE','AUTH_SERVICE'),
        ('public','can_manage_store','uuid','REQUIRED',true,'STABLE','AUTH_SERVICE'),
        ('public','can_author_website_blog','uuid','REQUIRED',true,'STABLE','BLOG_HELPER_4'),
        ('public','is_website_subscription_active','uuid','REQUIRED',true,'STABLE','BLOG_HELPER_4'),
        ('public','is_website_publicly_live','uuid','REQUIRED',true,'STABLE','BLOG_HELPER_4'),
        ('public','handle_new_user','','REQUIRED',true,'VOLATILE','SERVICE_ONLY'),
        ('public','protect_profile_role','','REQUIRED',true,'VOLATILE','SERVICE_ONLY'),
        ('public','protect_profile_role_insert','','REQUIRED',true,'VOLATILE','SERVICE_ONLY'),
        ('public','protect_store_membership','','REQUIRED',true,'VOLATILE','SERVICE_ONLY'),
        ('public','protect_store_ownership','','REQUIRED',true,'VOLATILE','SERVICE_ONLY'),
        ('public','protect_tenant_store_id','','REQUIRED',true,'VOLATILE','SERVICE_ONLY'),
        ('public','protect_user_ownership','','REQUIRED',true,'VOLATILE','SERVICE_ONLY'),
        ('public','protect_subscribed_website_security','','REQUIRED',true,'VOLATILE','SERVICE_ONLY'),
        ('public','validate_product_website_scope','','REQUIRED',true,'VOLATILE','SERVICE_ONLY'),
        ('public','protect_payment_request_integrity','','REQUIRED',false,'VOLATILE','SERVICE_ONLY'),
        ('public','block_payment_requests_truncate','','REQUIRED',false,'VOLATILE','SERVICE_ONLY'),
        ('public','validate_payment_request_pricing_and_method','','REQUIRED',true,'VOLATILE','SERVICE_ONLY'),
        ('public','protect_service_trial_invariants','','REQUIRED',true,'VOLATILE','SERVICE_ONLY'),
        ('public','protect_website_lifecycle_audit_logs','','REQUIRED',true,'VOLATILE','SERVICE_ONLY'),
        ('public','block_website_lifecycle_audit_logs_truncate','','REQUIRED',true,'VOLATILE','SERVICE_ONLY'),
        ('public','check_subdomain_availability','text','REQUIRED',true,'VOLATILE','PUBLIC_RPC'),
        ('public','get_published_website_by_subdomain','text','REQUIRED',true,'STABLE','PUBLIC_RPC'),
        ('public','publish_client_website','uuid','REQUIRED',true,'VOLATILE','AUTH_SERVICE'),
        ('public','unpublish_client_website','uuid','REQUIRED',true,'VOLATILE','AUTH_SERVICE'),
        ('public','cancel_client_website_subscription','uuid','REQUIRED',true,'VOLATILE','AUTH_SERVICE'),
        ('public','activate_service_trial','text, text, text, uuid','REQUIRED',true,'VOLATILE','AUTH_SERVICE'),
        ('public','can_submit_payment_request','uuid, uuid, text, text, text','REQUIRED',true,'STABLE','AUTH_SERVICE'),
        ('public','admin_approve_payment_request','uuid, text','REQUIRED',true,'VOLATILE','AUTH_SERVICE'),
        ('public','admin_reject_payment_request','uuid, text','REQUIRED',true,'VOLATILE','AUTH_SERVICE'),
        ('public','admin_delete_subscribed_website','uuid','REQUIRED',NULL,'VOLATILE','AUTH_OR_DISABLED'),
        ('public','admin_update_payment_gateway_config','text, boolean, text, text, text, text, text, text','REQUIRED',true,'VOLATILE','AUTH_SERVICE'),
        ('public','admin_update_website_lifecycle','uuid, text, text','REQUIRED',true,'VOLATILE','AUTH_SERVICE'),
        ('public','is_authorized_admin_email','text','OPTIONAL_IF_DEPLOYED',true,'IMMUTABLE','AUTH_SERVICE'),
        ('public','is_verified_aal2_platform_admin','uuid','OPTIONAL_IF_DEPLOYED',true,'STABLE','AUTH_SERVICE'),
        ('public','admin_permanently_delete_website','uuid, uuid, text, text','OPTIONAL_IF_DEPLOYED',false,'VOLATILE','SERVICE_ONLY'),
        ('public','guard_reserved_storage_paths','','OPTIONAL_IF_DEPLOYED',true,'VOLATILE','SERVICE_ONLY'),
        ('public','fn_goamaas_business_module_records_updated_at','','OPTIONAL_IF_DEPLOYED',false,'VOLATILE','INVOKER_TRIGGER')
),
cat_fn AS (
    SELECT
        p.oid, n.nspname AS schema_name, p.proname AS fn_name, pg_catalog.oidvectortypes(p.proargtypes) AS arg_types,
        pg_catalog.pg_get_userbyid(p.proowner) AS owner_name, l.lanname AS lang_name,
        CASE p.provolatile WHEN 'i' THEN 'IMMUTABLE' WHEN 's' THEN 'STABLE' WHEN 'v' THEN 'VOLATILE' ELSE p.provolatile::text END AS volatility,
        p.prosecdef, p.proargnames, (p.proacl IS NULL) AS proacl_is_null,
        EXISTS (SELECT 1 FROM pg_catalog.unnest(COALESCE(p.proconfig, ARRAY[]::text[])) cfg WHERE cfg = 'search_path=pg_catalog, public, pg_temp') AS strict_sp,
        pg_catalog.btrim(pg_catalog.regexp_replace(pg_catalog.replace(COALESCE(p.prosrc, ''), E'\r', ''), '\s+', ' ', 'g')) AS norm_prosrc
    FROM pg_catalog.pg_proc p
    JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
    JOIN pg_catalog.pg_language l ON l.oid = p.prolang
    WHERE n.nspname IN ('public','amaas_internal') AND p.prokind IN ('f','p')
      AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_depend extd WHERE extd.classid = 'pg_proc'::regclass AND extd.objid = p.oid AND extd.deptype = 'e')
),
fn_acl_m AS (
    SELECT
        cf.*,
        COALESCE(pg_catalog.array_agg(pg_catalog.format('%s:%s:%s%s', CASE WHEN x.grantee = 0 THEN 'PUBLIC' ELSE COALESCE(r.rolname, x.grantee::text) END, x.privilege_type, pg_catalog.pg_get_userbyid(x.grantor), CASE WHEN x.is_grantable THEN ':GRANTABLE' ELSE '' END) ORDER BY CASE WHEN x.grantee = 0 THEN 'PUBLIC' ELSE COALESCE(r.rolname, x.grantee::text) END COLLATE "C", x.privilege_type COLLATE "C"), ARRAY[]::text[]) AS acl_grants,
        COALESCE(pg_catalog.bool_or(x.grantee = 0), false) AS has_pub,
        COALESCE(pg_catalog.bool_or(r.rolname = 'anon'), false) AS has_anon,
        COALESCE(pg_catalog.bool_or(r.rolname = 'authenticated'), false) AS has_auth,
        COALESCE(pg_catalog.bool_or(x.is_grantable), false) AS has_grant_opt,
        COALESCE(pg_catalog.bool_or(x.grantor <> (SELECT p2.proowner FROM pg_catalog.pg_proc p2 WHERE p2.oid = cf.oid) AND COALESCE(pg_catalog.pg_get_userbyid(x.grantor), '') <> 'postgres'), false) AS bad_grantor
    FROM cat_fn cf
    LEFT JOIN LATERAL pg_catalog.aclexplode(COALESCE((SELECT p2.proacl FROM pg_catalog.pg_proc p2 WHERE p2.oid = cf.oid), pg_catalog.acldefault('f', (SELECT p2.proowner FROM pg_catalog.pg_proc p2 WHERE p2.oid = cf.oid)))) x ON true
    LEFT JOIN pg_catalog.pg_roles r ON r.oid = x.grantee
    GROUP BY cf.oid, cf.schema_name, cf.fn_name, cf.arg_types, cf.owner_name, cf.lang_name, cf.volatility, cf.prosecdef, cf.proargnames, cf.proacl_is_null, cf.strict_sp, cf.norm_prosrc
),
fn_eval AS (
    SELECT
        COALESCE(ef.presence_tier, 'ADDITIONAL_CATALOG_FUNCTION') AS presence_tier,
        (fa.oid IS NOT NULL) AS fn_exists,
        fa.*,
        ef.expect_secdef,
        ef.expected_vol,
        ef.acl_tier,
        (fa.fn_name = 'can_author_website_blog' AND fa.lang_name = 'plpgsql' AND fa.norm_prosrc = 'DECLARE v_uid UUID; v_site RECORD; BEGIN v_uid := auth.uid(); IF v_uid IS NULL OR p_website_id IS NULL THEN RETURN FALSE; END IF; SELECT id, user_id, store_id INTO v_site FROM public.subscribed_websites WHERE id = p_website_id LIMIT 1; IF NOT FOUND THEN RETURN FALSE; END IF; IF v_site.user_id IS NOT NULL AND v_site.user_id = v_uid THEN RETURN TRUE; END IF; IF v_site.store_id IS NOT NULL THEN IF EXISTS ( SELECT 1 FROM public.stores s WHERE s.id = v_site.store_id AND s.owner_id = v_uid ) THEN RETURN TRUE; END IF; IF EXISTS ( SELECT 1 FROM public.store_members sm WHERE sm.store_id = v_site.store_id AND sm.user_id = v_uid AND sm.status = ''active'' ) THEN RETURN TRUE; END IF; END IF; RETURN FALSE; END;') AS cab_ok,
        (fa.fn_name = 'is_website_subscription_active' AND fa.lang_name = 'sql' AND fa.norm_prosrc = 'SELECT EXISTS ( SELECT 1 FROM public.subscribed_websites sw WHERE sw.id = p_website_id AND sw.payment_status = ''paid'' AND sw.status IN (''active'', ''grace_period'') AND sw.deployment_status IN (''deploying'', ''ready'', ''live'', ''maintenance'', ''provisioning'') AND sw.grace_period_end IS NOT NULL AND sw.grace_period_end > NOW() );') AS sub_hard_ok,
        (fa.fn_name = 'is_website_subscription_active' AND fa.lang_name = 'plpgsql' AND fa.norm_prosrc = 'DECLARE v_site RECORD; BEGIN IF p_website_id IS NULL THEN RETURN FALSE; END IF; SELECT id, status, payment_status, deployment_status, current_period_end, next_billing_date INTO v_site FROM public.subscribed_websites WHERE id = p_website_id LIMIT 1; IF NOT FOUND THEN RETURN FALSE; END IF; IF COALESCE(v_site.status, '''') <> ''active'' THEN RETURN FALSE; END IF; IF COALESCE(v_site.payment_status, '''') <> ''paid'' THEN RETURN FALSE; END IF; IF COALESCE(v_site.deployment_status, '''') = ''suspended'' THEN RETURN FALSE; END IF; IF v_site.current_period_end IS NOT NULL AND v_site.current_period_end <= NOW() THEN RETURN FALSE; END IF; RETURN TRUE; END;') AS sub_base_ok,
        (fa.fn_name = 'is_website_publicly_live' AND fa.lang_name = 'sql' AND fa.norm_prosrc = 'SELECT EXISTS ( SELECT 1 FROM public.subscribed_websites sw WHERE sw.id = p_website_id AND sw.deployment_status = ''live'' AND public.is_website_subscription_active(p_website_id) );') AS live_hard_ok,
        (fa.fn_name = 'is_website_publicly_live' AND fa.lang_name = 'sql' AND fa.norm_prosrc = 'SELECT EXISTS ( SELECT 1 FROM public.subscribed_websites sw WHERE sw.id = p_website_id AND sw.deployment_status = ''live'' AND sw.payment_status = ''paid'' AND sw.status IN (''active'', ''grace_period'') AND (sw.grace_period_end IS NULL OR sw.grace_period_end >= NOW()) );') AS live_base_ok
    FROM exp_fn ef
    FULL OUTER JOIN fn_acl_m fa ON fa.schema_name = ef.schema_name AND fa.fn_name = ef.fn_name AND fa.arg_types = ef.arg_types
    WHERE ef.fn_name IS NOT NULL OR fa.prosecdef IS TRUE OR fa.schema_name = 'amaas_internal'
),
-- Domain 5: Dependencies
dep_rows AS (
    SELECT
        hp.proname AS helper_name,
        CASE WHEN hp.proname IN ('can_author_website_blog','is_website_subscription_active','is_website_publicly_live') THEN 'BLOG_HELPER' ELSE 'CORE_SECURITY_HELPER' END AS helper_group,
        d.classid,
        d.objid,
        COALESCE(pol_ns.nspname, fn_ns.nspname, rw_ns.nspname, trig_ns.nspname, '<unknown>') AS dep_schema,
        pol_ns.nspname AS pol_schema, pol_cls.relname AS pol_tbl, pol.polname::text AS pol_name,
        fn_ns.nspname AS fn_dep_schema, fn_dep.proname AS fn_dep_name, pg_catalog.oidvectortypes(fn_dep.proargtypes) AS fn_dep_args
    FROM pg_catalog.pg_proc hp
    JOIN pg_catalog.pg_namespace hn ON hn.oid = hp.pronamespace
    LEFT JOIN pg_catalog.pg_depend d ON d.refclassid = 'pg_proc'::regclass AND d.refobjid = hp.oid AND d.objid <> hp.oid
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
    WHERE hn.nspname = 'public'
      AND (
          (hp.proname IN ('can_author_website_blog','is_website_subscription_active','is_website_publicly_live','can_access_store','can_manage_store','is_verified_platform_admin') AND pg_catalog.oidvectortypes(hp.proargtypes) = 'uuid')
          OR (hp.proname = 'is_admin' AND pg_catalog.oidvectortypes(hp.proargtypes) = '')
      )
),
-- Domain 6: Triggers
exp_trg(schema_name, table_name, trigger_name, fn_schema, fn_name, presence_tier) AS (
    VALUES
        ('public','profiles','trg_protect_profile_role','public','protect_profile_role','REQUIRED'),
        ('public','profiles','trg_protect_profile_role_insert','public','protect_profile_role_insert','REQUIRED'),
        ('public','store_members','trg_protect_store_membership','public','protect_store_membership','REQUIRED'),
        ('public','stores','trg_protect_store_ownership','public','protect_store_ownership','REQUIRED'),
        ('public','products','trg_protect_products_store_id','public','protect_tenant_store_id','REQUIRED'),
        ('public','products','trg_validate_product_website_scope','public','validate_product_website_scope','REQUIRED'),
        ('public','orders','trg_protect_orders_store_id','public','protect_tenant_store_id','REQUIRED'),
        ('public','customers','trg_protect_customers_store_id','public','protect_tenant_store_id','REQUIRED'),
        ('public','inventory_movements','trg_protect_inventory_movements_store_id','public','protect_tenant_store_id','REQUIRED'),
        ('public','support_tickets','trg_protect_support_tickets_user_id','public','protect_user_ownership','REQUIRED'),
        ('public','subscribed_websites','trg_protect_subscribed_website_security','public','protect_subscribed_website_security','REQUIRED'),
        ('public','payment_requests','trg_protect_payment_request_integrity','public','protect_payment_request_integrity','REQUIRED'),
        ('public','payment_requests','trg_block_payment_requests_truncate','public','block_payment_requests_truncate','REQUIRED'),
        ('public','payment_requests','trg_validate_payment_request_pricing_and_method','public','validate_payment_request_pricing_and_method','REQUIRED'),
        ('public','service_trials','trg_protect_service_trial','public','protect_service_trial_invariants','REQUIRED'),
        ('public','website_lifecycle_audit_logs','trg_protect_website_lifecycle_audit_logs','public','protect_website_lifecycle_audit_logs','REQUIRED'),
        ('public','website_lifecycle_audit_logs','trg_block_website_lifecycle_audit_logs_truncate','public','block_website_lifecycle_audit_logs_truncate','REQUIRED'),
        ('public','business_module_records','trg_bmr_updated_at','public','fn_goamaas_business_module_records_updated_at','OPTIONAL_IF_TABLE_DEPLOYED'),
        ('auth','users','on_auth_user_created','public','handle_new_user','OPTIONAL_IF_TABLE_DEPLOYED')
),
trg_eval AS (
    SELECT
        et.presence_tier,
        (tt.oid IS NOT NULL) AS tbl_exists,
        (ct.tgname IS NOT NULL) AS trg_exists,
        ct.tgenabled::text AS tgenabled,
        ct.fn_schema AS act_fn_schema,
        ct.fn_name AS act_fn_name,
        et.fn_schema AS exp_fn_schema,
        et.fn_name AS exp_fn_name
    FROM exp_trg et
    LEFT JOIN (
        SELECT c.oid, n.nspname AS schema_name, c.relname AS table_name
        FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
        WHERE c.relkind IN ('r','p') AND n.nspname IN ('public','auth')
    ) tt ON tt.schema_name = et.schema_name AND tt.table_name = et.table_name
    LEFT JOIN (
        SELECT n.nspname AS schema_name, c.relname AS table_name, t.tgname, t.tgenabled, pn.nspname AS fn_schema, p.proname AS fn_name
        FROM pg_catalog.pg_trigger t
        JOIN pg_catalog.pg_class c ON c.oid = t.tgrelid
        JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
        JOIN pg_catalog.pg_proc p ON p.oid = t.tgfoid
        JOIN pg_catalog.pg_namespace pn ON pn.oid = p.pronamespace
        WHERE NOT t.tgisinternal AND n.nspname IN ('public','auth')
    ) ct ON ct.schema_name = et.schema_name AND ct.table_name = et.table_name AND ct.tgname = et.trigger_name
),
metrics AS (
    SELECT
        (
            SELECT pg_catalog.count(*)::integer FROM tbl_eval te
            WHERE (NOT te.table_exists AND te.presence_tier = 'REQUIRED')
               OR (te.table_exists AND te.relrowsecurity IS NOT TRUE)
               OR (te.table_exists AND te.require_no_force IS TRUE AND te.relforcerowsecurity IS TRUE)
               OR (te.table_exists AND te.actual_pol_count <> te.distinct_pol_count)
               OR (te.table_exists AND te.baseline_kind = 'ZERO_POLICIES' AND te.actual_pol_count > 0)
               OR (te.table_exists AND te.baseline_kind = 'EXACT_SET' AND (
                    te.actual_pol_count <> te.expected_policy_count
                    OR EXISTS (SELECT 1 FROM pg_catalog.unnest(te.expected_policy_names) x WHERE NOT (x = ANY(te.actual_names)))
                    OR EXISTS (SELECT 1 FROM pg_catalog.unnest(te.actual_names) y WHERE NOT (y = ANY(te.expected_policy_names)))
               ))
        ) AS failed_tables_or_rls,
        (
            SELECT pg_catalog.count(*)::integer FROM tbl_eval te
            WHERE (NOT te.table_exists AND te.presence_tier = 'OPTIONAL_IF_DEPLOYED')
               OR (te.table_exists AND te.baseline_kind = 'UNBASELINED')
               OR (te.table_exists AND te.baseline_kind = 'STORAGE_PLATFORM' AND te.actual_pol_count > 0)
        ) AS incomplete_tables_or_unbaselined,
        (
            SELECT CASE
                WHEN EXISTS (
                    SELECT 1 FROM fn_eval fe
                    WHERE fe.schema_name = 'public' AND fe.fn_name = 'can_author_website_blog' AND fe.arg_types = 'uuid'
                      AND fe.fn_exists AND fe.owner_name = 'postgres' AND fe.prosecdef IS TRUE AND fe.volatility = 'STABLE'
                      AND fe.strict_sp IS TRUE AND fe.cab_ok
                      AND fe.acl_grants = ARRAY['anon:EXECUTE:postgres','authenticated:EXECUTE:postgres','postgres:EXECUTE:postgres','service_role:EXECUTE:postgres']::text[]
                ) AND EXISTS (
                    SELECT 1 FROM tbl_eval te WHERE te.schema_name = 'public' AND te.table_name = 'website_blog_posts' AND te.table_exists AND te.relrowsecurity IS TRUE AND te.relforcerowsecurity IS FALSE
                ) AND (
                    SELECT pg_catalog.count(*)::integer FROM pol_eval pe
                    WHERE pe.schema_name = 'public' AND pe.table_name = 'website_blog_posts'
                      AND pe.policy_class IN ('HARDENED','LEGITIMATE_PUBLIC_READ','SERVICE_ROLE') AND pe.exact_match
                ) = 7 AND (
                    SELECT pg_catalog.count(*)::integer FROM pol_eval pe WHERE pe.schema_name = 'public' AND pe.table_name = 'website_blog_posts'
                ) = 7 THEN 'HARDENED_EXACT'
                WHEN EXISTS (
                    SELECT 1 FROM fn_eval fe
                    WHERE fe.schema_name = 'public' AND fe.fn_name = 'can_author_website_blog' AND fe.arg_types = 'uuid'
                      AND fe.fn_exists AND fe.owner_name = 'postgres' AND fe.prosecdef IS TRUE AND fe.volatility = 'STABLE'
                      AND fe.strict_sp IS TRUE AND fe.cab_ok
                      AND fe.acl_grants = ARRAY['anon:EXECUTE:postgres','authenticated:EXECUTE:postgres','postgres:EXECUTE:postgres','service_role:EXECUTE:postgres']::text[]
                ) AND EXISTS (
                    SELECT 1 FROM tbl_eval te WHERE te.schema_name = 'public' AND te.table_name = 'website_blog_posts' AND te.table_exists AND te.relrowsecurity IS TRUE AND te.relforcerowsecurity IS FALSE
                ) AND (
                    SELECT pg_catalog.count(*)::integer FROM pol_eval pe
                    WHERE pe.schema_name = 'public' AND pe.table_name = 'website_blog_posts'
                      AND pe.policy_class IN ('BLOG_BASELINE','BLOG_BASELINE_PUBLIC') AND pe.exact_match
                ) = 11 AND (
                    SELECT pg_catalog.count(*)::integer FROM pol_eval pe WHERE pe.schema_name = 'public' AND pe.table_name = 'website_blog_posts'
                ) = 11 THEN 'BASELINE_EXACT'
                ELSE 'INVALID_MIXED_OR_DRIFT'
            END
        ) AS blog_rls_state,
        (
            SELECT pg_catalog.count(*)::integer FROM pol_eval pe
            WHERE ((pe.schema_name = 'amaas_internal' OR (pe.schema_name = 'public' AND pe.table_name = 'merchant_payment_gateway_secrets')) AND (pe.has_pub OR pe.has_anon OR pe.has_auth))
               OR (pe.has_pub AND NOT (pe.schema_name = 'storage' AND pe.table_name = 'objects' AND pe.policyname = 'Website assets public read' AND pe.exact_match))
               OR (pe.has_anon AND pe.cmd IN ('INSERT','UPDATE','DELETE','ALL'))
               OR (pe.has_anon AND pe.cmd = 'SELECT' AND NOT (pe.schema_name = 'public' AND pe.table_name = 'website_blog_posts' AND pe.policy_class IN ('LEGITIMATE_PUBLIC_READ','BLOG_BASELINE_PUBLIC') AND pe.exact_match))
               OR ((pe.has_pub OR pe.has_anon OR pe.has_auth) AND (pe.norm_qual = 'true' OR pe.norm_with_check = 'true') AND NOT (pe.schema_name = 'public' AND pe.table_name = 'payment_gateway_configs' AND pe.policyname = 'Payment gateway configs select policy' AND pe.exact_match))
               OR (pe.is_baselined_table AND NOT pe.exact_match)
        ) AS failed_policies,
        (
            SELECT pg_catalog.count(*)::integer FROM pol_eval pe
            WHERE (pe.policy_class IN ('BLOG_BASELINE','BLOG_BASELINE_PUBLIC') AND pe.exact_match)
               OR (NOT pe.is_baselined_table AND NOT pe.has_pub AND NOT pe.has_anon)
        ) AS incomplete_policies,
        (SELECT pg_catalog.count(*)::integer FROM acl_combined ac WHERE ac.is_fail) AS failed_table_or_column_acls,
        (SELECT pg_catalog.count(*)::integer FROM acl_combined ac WHERE NOT ac.is_fail AND ac.is_incomplete) AS incomplete_acls,
        (
            SELECT pg_catalog.count(*)::integer FROM fn_eval fe
            WHERE (NOT fe.fn_exists AND fe.presence_tier = 'REQUIRED')
               OR (fe.fn_exists AND (
                    (fe.owner_name <> 'postgres' AND fe.presence_tier <> 'ADDITIONAL_CATALOG_FUNCTION')
                    OR (fe.prosecdef IS TRUE AND fe.strict_sp IS NOT TRUE)
                    OR (fe.acl_tier <> 'INVOKER_TRIGGER' AND (fe.has_pub OR fe.proacl_is_null))
                    OR (fe.acl_tier = 'INVOKER_TRIGGER' AND (fe.has_anon OR fe.has_auth))
                    OR fe.has_grant_opt OR fe.bad_grantor
                    OR (fe.expect_secdef IS NOT NULL AND fe.expect_secdef IS DISTINCT FROM fe.prosecdef)
                    OR (fe.expected_vol IS NOT NULL AND fe.expected_vol IS DISTINCT FROM fe.volatility)
                    OR (fe.acl_tier = 'SERVICE_ONLY' AND (fe.has_anon OR fe.has_auth))
                    OR (fe.acl_tier = 'AUTH_SERVICE' AND fe.has_anon)
                    OR (fe.acl_tier = 'AUTH_OR_DISABLED' AND NOT (
                        (fe.prosecdef IS TRUE AND fe.strict_sp IS TRUE AND NOT fe.has_anon)
                        OR (fe.prosecdef IS FALSE AND fe.strict_sp IS TRUE AND NOT fe.has_anon AND NOT fe.has_auth AND fe.norm_prosrc LIKE '%Legacy non-atomic admin_delete_subscribed_website is disabled%')
                    ))
                    OR (fe.acl_tier = 'BLOG_HELPER_4' AND fe.acl_grants IS DISTINCT FROM ARRAY['anon:EXECUTE:postgres','authenticated:EXECUTE:postgres','postgres:EXECUTE:postgres','service_role:EXECUTE:postgres']::text[])
                    OR (fe.fn_name = 'can_author_website_blog' AND (fe.lang_name <> 'plpgsql' OR NOT fe.cab_ok))
                    OR (fe.fn_name = 'is_website_subscription_active' AND NOT fe.sub_hard_ok AND NOT fe.sub_base_ok)
                    OR (fe.fn_name = 'is_website_publicly_live' AND NOT fe.live_hard_ok AND NOT fe.live_base_ok)
                    OR (fe.fn_name IN ('is_website_subscription_active','is_website_publicly_live') AND fe.proargnames IS DISTINCT FROM ARRAY['p_website_id']::text[])
               ))
        ) AS failed_or_missing_functions,
        (
            SELECT pg_catalog.count(*)::integer FROM fn_eval fe
            WHERE (NOT fe.fn_exists AND fe.presence_tier = 'OPTIONAL_IF_DEPLOYED')
               OR (fe.fn_exists AND (
                    (fe.acl_tier = 'INVOKER_TRIGGER' AND (fe.has_pub OR fe.proacl_is_null))
                    OR (fe.fn_name = 'is_website_subscription_active' AND fe.sub_base_ok)
                    OR (fe.fn_name = 'is_website_publicly_live' AND fe.live_base_ok)
                    OR fe.presence_tier = 'ADDITIONAL_CATALOG_FUNCTION'
               ))
        ) AS incomplete_functions,
        (
            SELECT pg_catalog.count(*)::integer FROM dep_rows dr
            WHERE dr.classid IS NULL
               OR (dr.helper_group = 'BLOG_HELPER' AND NOT (
                    (dr.helper_name = 'can_author_website_blog' AND dr.classid = 'pg_policy'::regclass AND dr.pol_schema = 'public' AND dr.pol_tbl IN ('website_blog_posts','merchant_checkout_settings'))
                    OR (dr.helper_name = 'is_website_subscription_active' AND (
                        (dr.classid = 'pg_policy'::regclass AND dr.pol_schema = 'public' AND dr.pol_tbl = 'website_blog_posts' AND dr.pol_name IN ('Author Insert Blog Posts','Author Update Blog Posts','Author Delete Blog Posts','Blog posts active sub delete policy','Blog posts active sub insert policy','Blog posts active sub update policy','Blog posts public published select policy'))
                        OR (dr.classid = 'pg_proc'::regclass AND dr.fn_dep_schema = 'public' AND dr.fn_dep_name = 'is_website_publicly_live' AND dr.fn_dep_args = 'uuid')
                    ))
                    OR (dr.helper_name = 'is_website_publicly_live' AND dr.classid = 'pg_policy'::regclass AND dr.pol_schema = 'public' AND dr.pol_tbl = 'website_blog_posts' AND dr.pol_name IN ('Public Select Published Blog Posts','Blog posts public published read policy'))
               ))
               OR (dr.helper_group = 'CORE_SECURITY_HELPER' AND dr.dep_schema NOT IN ('public','storage','amaas_internal'))
        ) AS failed_dependencies,
        (
            SELECT pg_catalog.count(*)::integer FROM dep_rows dr
            WHERE dr.classid IS NOT NULL
              AND dr.helper_group = 'CORE_SECURITY_HELPER'
              AND dr.dep_schema IN ('public','storage','amaas_internal')
              AND NOT (
                  (dr.classid = 'pg_policy'::regclass AND dr.pol_schema || '.' || dr.pol_tbl IN (
                      'public.profiles','public.stores','public.store_members','public.products','public.orders',
                      'public.customers','public.inventory_movements','public.support_tickets','public.service_trials',
                      'public.subscribed_websites','public.payment_requests','public.service_pricing_catalog',
                      'public.website_lifecycle_audit_logs','public.website_blog_posts','public.business_module_records',
                      'public.merchant_checkout_settings','public.website_deletion_storage_cleanups','storage.objects'
                  ))
                  OR (dr.classid = 'pg_proc'::regclass AND dr.fn_dep_schema = 'public' AND dr.fn_dep_name IN (
                      'protect_profile_role','protect_profile_role_insert','protect_store_membership','protect_store_ownership',
                      'protect_user_ownership','protect_subscribed_website_security','validate_product_website_scope',
                      'protect_payment_request_integrity','protect_service_trial_invariants','publish_client_website',
                      'unpublish_client_website','cancel_client_website_subscription','activate_service_trial',
                      'can_submit_payment_request','admin_approve_payment_request','admin_reject_payment_request',
                      'admin_delete_subscribed_website','admin_update_payment_gateway_config','admin_update_website_lifecycle',
                      'admin_permanently_delete_website','is_verified_aal2_platform_admin','can_access_store','can_manage_store','can_author_website_blog'
                  ))
              )
        ) AS incomplete_dependencies,
        (
            SELECT pg_catalog.count(*)::integer FROM trg_eval te
            WHERE (NOT te.tbl_exists AND te.presence_tier = 'REQUIRED')
               OR (te.tbl_exists AND (
                    NOT te.trg_exists
                    OR te.tgenabled NOT IN ('O', 'A')
                    OR te.act_fn_schema IS DISTINCT FROM te.exp_fn_schema
                    OR te.act_fn_name IS DISTINCT FROM te.exp_fn_name
               ))
        ) AS failed_or_missing_triggers,
        (
            SELECT pg_catalog.count(*)::integer FROM trg_eval te
            WHERE NOT te.tbl_exists AND te.presence_tier = 'OPTIONAL_IF_TABLE_DEPLOYED'
        ) AS incomplete_triggers
)
SELECT
    failed_tables_or_rls,
    incomplete_tables_or_unbaselined,
    blog_rls_state,
    failed_policies,
    incomplete_policies,
    failed_table_or_column_acls,
    incomplete_acls,
    failed_or_missing_functions,
    incomplete_functions,
    failed_dependencies,
    incomplete_dependencies,
    failed_or_missing_triggers,
    incomplete_triggers,
    CASE
        WHEN failed_tables_or_rls > 0
          OR blog_rls_state = 'INVALID_MIXED_OR_DRIFT'
          OR failed_policies > 0
          OR failed_table_or_column_acls > 0
          OR failed_or_missing_functions > 0
          OR failed_dependencies > 0
          OR failed_or_missing_triggers > 0
            THEN 'FAIL'
        WHEN blog_rls_state = 'BASELINE_EXACT'
          OR incomplete_tables_or_unbaselined > 0
          OR incomplete_policies > 0
          OR incomplete_acls > 0
          OR incomplete_functions > 0
          OR incomplete_dependencies > 0
          OR incomplete_triggers > 0
            THEN 'INCOMPLETE'
        ELSE 'PASS'
    END AS catalog_checks_status,
    'INCOMPLETE'::text AS project_identity_status,
    'INCOMPLETE'::text AS runtime_verification_status,
    CASE
        WHEN failed_tables_or_rls > 0
          OR blog_rls_state = 'INVALID_MIXED_OR_DRIFT'
          OR failed_policies > 0
          OR failed_table_or_column_acls > 0
          OR failed_or_missing_functions > 0
          OR failed_dependencies > 0
          OR failed_or_missing_triggers > 0
            THEN 'FAIL'
        ELSE 'INCOMPLETE'
    END AS overall_audit_status,
    CASE
        WHEN failed_tables_or_rls > 0
          OR blog_rls_state = 'INVALID_MIXED_OR_DRIFT'
          OR failed_policies > 0
          OR failed_table_or_column_acls > 0
          OR failed_or_missing_functions > 0
          OR failed_dependencies > 0
          OR failed_or_missing_triggers > 0
            THEN 'FAIL: One or more mandatory catalog security checks failed (inspect files 02-10).'
        WHEN blog_rls_state = 'BASELINE_EXACT'
          OR incomplete_tables_or_unbaselined > 0
          OR incomplete_policies > 0
          OR incomplete_acls > 0
          OR incomplete_functions > 0
          OR incomplete_dependencies > 0
          OR incomplete_triggers > 0
            THEN 'INCOMPLETE: No catalog failures detected, but pre-hardening baseline, undeployed optional objects, or unverified identity/runtime checks keep audit INCOMPLETE.'
        ELSE 'CATALOG PASS / AUDIT INCOMPLETE: All mandatory PostgreSQL catalog checks passed (catalog_checks_status=PASS); confirm expected Supabase project ref rqmgnewipgqgmvzpbrfn and perform live JWT/API runtime tests separately.'
    END AS interpretation
FROM metrics;
