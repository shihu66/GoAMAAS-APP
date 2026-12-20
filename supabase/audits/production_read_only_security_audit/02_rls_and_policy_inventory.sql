-- ============================================================================
-- GoAMAAS Production Read-Only Security Audit — File 02
-- Expected Target Production Supabase Ref: rqmgnewipgqgmvzpbrfn
-- Purpose: Table RLS enable/force state, exact expected policy inventory,
--          per-policy USING/WITH CHECK expression & role audit, and role summary.
--
-- SAFETY: Strictly single read-only WITH...SELECT statement. No mutations.
-- NEVER passes solely on policy_count > 0. Unclassified/unbaselined policies
-- return INCOMPLETE rather than blind PASS.
-- ============================================================================
WITH expected_tables(schema_name, table_name, presence_tier, require_rls, require_no_force, baseline_kind, expected_policy_count, expected_policy_names, expected_notes) AS (
    VALUES
        ('public',         'website_blog_posts',               'REQUIRED',             true, true,  'BLOG_DUAL_STATE',     7,
            ARRAY[
                'Author Select Blog Posts','Admin Select Blog Posts','Public Select Published Blog Posts',
                'Author Insert Blog Posts','Author Update Blog Posts','Author Delete Blog Posts','Service Role Full Access Blog Posts'
            ]::text[],
            'Must have RLS=true, FORCE=false, exact 7 hardened policies (or exact 11 pre-hardening baseline).'
        ),
        ('public',         'subscribed_websites',              'REQUIRED',             true, true,  'EXACT_SET',           5,
            ARRAY[
                'Subscribed websites select policy','Subscribed websites insert policy',
                'Subscribed websites update policy','Subscribed websites delete policy','Subscribed websites service role policy'
            ]::text[],
            'Must have RLS=true, FORCE=false, strict column grants, and exact 5 owner/admin/service policies.'
        ),
        ('public',         'profiles',                         'REQUIRED',             true, true,  'EXACT_SET',           4,
            ARRAY['Profiles select policy','Profiles insert policy','Profiles update policy','Profiles delete policy']::text[],
            'Must have RLS=true, FORCE=false, exact 4 non-recursive self/admin policies.'
        ),
        ('storage',        'objects',                          'REQUIRED',             true, false, 'EXACT_SET',           4,
            ARRAY[
                'Website assets public read','Website assets owner insert',
                'Website assets owner update','Website assets owner delete'
            ]::text[],
            'Supabase Storage objects must have RLS=true and exact 4 website-assets policies.'
        ),
        ('storage',        'buckets',                          'REQUIRED',             true, false, 'STORAGE_PLATFORM',    0,
            ARRAY[]::text[],
            'Supabase Storage buckets metadata must exist with RLS=true and zero client write exposure.'
        ),
        ('public',         'stores',                           'REQUIRED',             true, true,  'EXACT_SET',           5,
            ARRAY['Stores select policy','Stores insert policy','Stores update policy','Stores delete policy','Stores service role policy']::text[],
            'Must have RLS=true, FORCE=false, exact 5 policies, zero anon/PUBLIC access.'
        ),
        ('public',         'store_members',                    'REQUIRED',             true, true,  'EXACT_SET',           4,
            ARRAY['Store members select policy','Store members insert policy','Store members update policy','Store members delete policy']::text[],
            'Must have RLS=true, FORCE=false, exact 4 store-member policies.'
        ),
        ('public',         'products',                         'REQUIRED',             true, true,  'EXACT_SET',           5,
            ARRAY['Products select policy','Products insert policy','Products update policy','Products delete policy','Products service role policy']::text[],
            'Must have RLS=true, FORCE=false, exact 5 store-scoped policies.'
        ),
        ('public',         'orders',                           'REQUIRED',             true, true,  'EXACT_SET',           4,
            ARRAY['Orders select policy','Orders insert policy','Orders update policy','Orders delete policy']::text[],
            'Must have RLS=true, FORCE=false, exact 4 store-scoped policies.'
        ),
        ('public',         'customers',                        'REQUIRED',             true, true,  'EXACT_SET',           4,
            ARRAY['Customers select policy','Customers insert policy','Customers update policy','Customers delete policy']::text[],
            'Must have RLS=true, FORCE=false, exact 4 store-scoped policies.'
        ),
        ('public',         'inventory_movements',              'REQUIRED',             true, true,  'EXACT_SET',           4,
            ARRAY['Inventory movements select policy','Inventory movements insert policy','Inventory movements update policy','Inventory movements delete policy']::text[],
            'Must have RLS=true, FORCE=false, exact 4 store-scoped policies.'
        ),
        ('public',         'support_tickets',                  'REQUIRED',             true, true,  'EXACT_SET',           4,
            ARRAY['Support tickets select policy','Support tickets insert policy','Support tickets update policy','Support tickets delete policy']::text[],
            'Must have RLS=true, FORCE=false, exact 4 user/admin policies.'
        ),
        ('public',         'service_trials',                   'REQUIRED',             true, true,  'EXACT_SET',           5,
            ARRAY['Service trials select policy','Service trials insert policy','Service trials update policy','Service trials delete policy','Service trials service role policy']::text[],
            'Must have RLS=true, FORCE=false, exact 5 trial policies.'
        ),
        ('public',         'payment_requests',                 'REQUIRED',             true, true,  'EXACT_SET',           3,
            ARRAY['Payment requests select policy','Payment requests insert policy','Payment requests service role policy']::text[],
            'Must have RLS=true, FORCE=false, exact 3 policies (no client UPDATE/DELETE policies).'
        ),
        ('public',         'payment_gateway_configs',          'REQUIRED',             true, true,  'EXACT_SET',           2,
            ARRAY['Payment gateway configs select policy','Payment gateway configs service role policy']::text[],
            'Must have RLS=true, FORCE=false, exact 2 policies (authenticated read-only + service_role).'
        ),
        ('public',         'service_pricing_catalog',          'REQUIRED',             true, true,  'EXACT_SET',           2,
            ARRAY['Service pricing catalog select policy','Service pricing catalog service role policy']::text[],
            'Must have RLS=true, FORCE=false, exact 2 policies (active catalog read + service_role).'
        ),
        ('public',         'website_lifecycle_audit_logs',     'REQUIRED',             true, true,  'EXACT_SET',           2,
            ARRAY['Website lifecycle audit logs admin select policy','Website lifecycle audit logs service role policy']::text[],
            'Must have RLS=true, FORCE=false, exact 2 policies (verified admin read + service_role).'
        ),
        ('amaas_internal', 'payment_review_authorizations',    'REQUIRED',             true, true,  'ZERO_POLICIES',       0,
            ARRAY[]::text[],
            'Internal capability store must have RLS=true, FORCE=false, 0 policies, zero client access.'
        ),
        ('public',         'business_module_records',          'OPTIONAL_IF_DEPLOYED', true, true,  'EXACT_SET',           4,
            ARRAY['Merchants view own business records','Merchants insert own business records','Merchants update own business records','Merchants delete own business records']::text[],
            'If deployed, must have RLS=true, FORCE=false, exact 4 store/website-scoped policies.'
        ),
        ('public',         'merchant_checkout_settings',       'OPTIONAL_IF_DEPLOYED', true, true,  'EXACT_SET',           4,
            ARRAY['Merchant checkout settings owner select','Merchant checkout settings owner insert','Merchant checkout settings owner update','Merchant checkout settings owner delete']::text[],
            'If deployed, must have RLS=true, FORCE=false, exact 4 website author policies.'
        ),
        ('public',         'merchant_payment_gateway_secrets', 'OPTIONAL_IF_DEPLOYED', true, true,  'ZERO_POLICIES',       0,
            ARRAY[]::text[],
            'If deployed, must have RLS=true, FORCE=false, 0 policies, zero anon/authenticated grants.'
        ),
        ('public',         'website_deletion_storage_cleanups','OPTIONAL_IF_DEPLOYED', true, true,  'EXACT_SET',           2,
            ARRAY['Website deletion storage cleanups admin select','Website deletion storage cleanups service role policy']::text[],
            'If deployed, must have RLS=true, FORCE=false, exact 2 admin/service_role policies.'
        ),
        ('public',         'storage_deletion_reservations',    'OPTIONAL_IF_DEPLOYED', true, true,  'EXACT_SET',           1,
            ARRAY['Storage deletion reservations service role policy']::text[],
            'If deployed, must have RLS=true, FORCE=false, exact 1 service_role policy.'
        )
),
blog_baseline_names(policyname) AS (
    SELECT unnest(ARRAY[
        'Blog posts active sub delete policy','Blog posts active sub insert policy','Blog posts active sub update policy',
        'Blog posts owner delete policy','Blog posts owner insert policy','Blog posts owner read policy',
        'Blog posts owner select policy','Blog posts owner update policy','Blog posts public published read policy',
        'Blog posts public published select policy','Blog posts service role policy'
    ]::text[])
),
expected_policy_specs(
    schema_name, table_name, policyname, policy_class,
    expected_permissive, expected_cmd, expected_roles, expected_qual, expected_with_check
) AS (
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
baselined_tables(schema_name, table_name) AS (
    SELECT DISTINCT schema_name, table_name FROM expected_policy_specs
    UNION
    VALUES ('public','merchant_payment_gateway_secrets'), ('amaas_internal','payment_review_authorizations')
),
catalog_tables AS (
    SELECT
        n.nspname AS schema_name,
        c.relname AS table_name,
        c.oid AS rel_oid,
        pg_catalog.pg_get_userbyid(c.relowner) AS table_owner,
        c.relrowsecurity AS rls_enabled,
        c.relforcerowsecurity AS rls_forced
    FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE c.relkind IN ('r', 'p')
      AND n.nspname IN ('public', 'storage', 'amaas_internal')
),
actual_policies AS (
    SELECT
        p.schemaname AS schema_name,
        p.tablename AS table_name,
        p.policyname::text AS policyname,
        p.permissive,
        p.cmd,
        p.roles,
        NULLIF(pg_catalog.btrim(pg_catalog.replace(pg_catalog.replace(pg_catalog.regexp_replace(pg_catalog.regexp_replace(pg_catalog.regexp_replace(pg_catalog.replace(COALESCE(p.qual, ''), E'\r', ''), '\s+', ' ', 'g'), '\mpublic\.', '', 'g'), '::text\M', '', 'g'), '( ', '('), ' )', ')')), '') AS norm_qual,
        NULLIF(pg_catalog.btrim(pg_catalog.replace(pg_catalog.replace(pg_catalog.regexp_replace(pg_catalog.regexp_replace(pg_catalog.regexp_replace(pg_catalog.replace(COALESCE(p.with_check, ''), E'\r', ''), '\s+', ' ', 'g'), '\mpublic\.', '', 'g'), '::text\M', '', 'g'), '( ', '('), ' )', ')')), '') AS norm_with_check,
        ('public'::name = ANY(p.roles)) AS assigns_public_role,
        ('anon'::name = ANY(p.roles)) AS assigns_anon_role,
        ('authenticated'::name = ANY(p.roles)) AS assigns_authenticated_role,
        ('service_role'::name = ANY(p.roles)) AS assigns_service_role,
        pg_catalog.count(*) OVER (PARTITION BY p.schemaname, p.tablename, p.policyname) AS name_occurrences
    FROM pg_catalog.pg_policies p
    WHERE p.schemaname IN ('public', 'storage', 'amaas_internal')
),
pol_agg AS (
    SELECT
        ap.schema_name,
        ap.table_name,
        pg_catalog.count(*)::integer AS actual_policy_count,
        pg_catalog.count(DISTINCT ap.policyname)::integer AS distinct_policy_count,
        COALESCE(pg_catalog.array_agg(ap.policyname ORDER BY ap.policyname COLLATE "C"), ARRAY[]::text[]) AS actual_policy_names,
        COALESCE((
            SELECT pg_catalog.array_agg(d.pname ORDER BY d.pname COLLATE "C")
            FROM (
                SELECT ap2.policyname AS pname
                FROM actual_policies ap2
                WHERE ap2.schema_name = ap.schema_name
                  AND ap2.table_name = ap.table_name
                GROUP BY ap2.policyname
                HAVING pg_catalog.count(*) > 1
            ) d
        ), ARRAY[]::text[]) AS duplicate_policies
    FROM actual_policies ap
    GROUP BY ap.schema_name, ap.table_name
),
combined_tables AS (
    SELECT
        e.schema_name,
        e.table_name,
        e.presence_tier,
        e.require_rls,
        e.require_no_force,
        e.baseline_kind,
        e.expected_policy_count,
        e.expected_policy_names,
        e.expected_notes,
        (ct.rel_oid IS NOT NULL) AS table_exists,
        ct.table_owner,
        ct.rls_enabled,
        ct.rls_forced,
        COALESCE(pa.actual_policy_count, 0) AS policy_count,
        COALESCE(pa.distinct_policy_count, 0) AS distinct_policy_count,
        COALESCE(pa.actual_policy_names, ARRAY[]::text[]) AS actual_policy_names,
        COALESCE(pa.duplicate_policies, ARRAY[]::text[]) AS duplicate_policies
    FROM expected_tables e
    LEFT JOIN catalog_tables ct
      ON ct.schema_name = e.schema_name
     AND ct.table_name = e.table_name
    LEFT JOIN pol_agg pa
      ON pa.schema_name = e.schema_name
     AND pa.table_name = e.table_name

    UNION ALL

    SELECT
        ct.schema_name,
        ct.table_name,
        'ADDITIONAL_CATALOG_TABLE'::text AS presence_tier,
        true AS require_rls,
        false AS require_no_force,
        'UNBASELINED'::text AS baseline_kind,
        NULL::integer AS expected_policy_count,
        ARRAY[]::text[] AS expected_policy_names,
        'Additional table without GoAMAAS policy baseline; RLS must be enabled and reviewed manually.'::text AS expected_notes,
        true AS table_exists,
        ct.table_owner,
        ct.rls_enabled,
        ct.rls_forced,
        COALESCE(pa.actual_policy_count, 0) AS policy_count,
        COALESCE(pa.distinct_policy_count, 0) AS distinct_policy_count,
        COALESCE(pa.actual_policy_names, ARRAY[]::text[]) AS actual_policy_names,
        COALESCE(pa.duplicate_policies, ARRAY[]::text[]) AS duplicate_policies
    FROM catalog_tables ct
    LEFT JOIN pol_agg pa
      ON pa.schema_name = ct.schema_name
     AND pa.table_name = ct.table_name
    WHERE NOT EXISTS (
        SELECT 1
        FROM expected_tables e
        WHERE e.schema_name = ct.schema_name
          AND e.table_name = ct.table_name
    )
),
evaluated_tables AS (
    SELECT
        c.*,
        CASE
            WHEN NOT c.table_exists THEN ARRAY[]::text[]
            WHEN c.baseline_kind IN ('EXACT_SET', 'ZERO_POLICIES') THEN COALESCE((
                SELECT pg_catalog.array_agg(exp_n ORDER BY exp_n COLLATE "C")
                FROM pg_catalog.unnest(c.expected_policy_names) exp_n
                WHERE NOT (exp_n = ANY(c.actual_policy_names))
            ), ARRAY[]::text[])
            WHEN c.baseline_kind = 'BLOG_DUAL_STATE' AND c.policy_count = 11 AND (
                SELECT pg_catalog.count(*)::integer FROM blog_baseline_names b WHERE b.policyname = ANY(c.actual_policy_names)
            ) = 11 THEN ARRAY[]::text[]
            WHEN c.baseline_kind = 'BLOG_DUAL_STATE' THEN COALESCE((
                SELECT pg_catalog.array_agg(exp_n ORDER BY exp_n COLLATE "C")
                FROM pg_catalog.unnest(c.expected_policy_names) exp_n
                WHERE NOT (exp_n = ANY(c.actual_policy_names))
            ), ARRAY[]::text[])
            ELSE ARRAY[]::text[]
        END AS missing_policies,
        CASE
            WHEN NOT c.table_exists THEN ARRAY[]::text[]
            WHEN c.baseline_kind IN ('EXACT_SET', 'ZERO_POLICIES') THEN COALESCE((
                SELECT pg_catalog.array_agg(act_n ORDER BY act_n COLLATE "C")
                FROM pg_catalog.unnest(c.actual_policy_names) act_n
                WHERE NOT (act_n = ANY(c.expected_policy_names))
            ), ARRAY[]::text[])
            WHEN c.baseline_kind = 'BLOG_DUAL_STATE' AND c.policy_count = 11 AND (
                SELECT pg_catalog.count(*)::integer FROM blog_baseline_names b WHERE b.policyname = ANY(c.actual_policy_names)
            ) = 11 THEN ARRAY[]::text[]
            WHEN c.baseline_kind = 'BLOG_DUAL_STATE' THEN COALESCE((
                SELECT pg_catalog.array_agg(act_n ORDER BY act_n COLLATE "C")
                FROM pg_catalog.unnest(c.actual_policy_names) act_n
                WHERE NOT (act_n = ANY(c.expected_policy_names))
            ), ARRAY[]::text[])
            ELSE ARRAY[]::text[]
        END AS unexpected_policies,
        (
            c.table_exists
            AND c.baseline_kind = 'BLOG_DUAL_STATE'
            AND c.policy_count = 11
            AND c.distinct_policy_count = 11
            AND (SELECT pg_catalog.count(*)::integer FROM blog_baseline_names b WHERE b.policyname = ANY(c.actual_policy_names)) = 11
        ) AS is_exact_blog_baseline_names
    FROM combined_tables c
),
joined_policies AS (
    SELECT
        ap.*,
        eps.policy_class,
        eps.expected_permissive,
        eps.expected_cmd,
        eps.expected_roles,
        eps.expected_qual,
        eps.expected_with_check,
        (bt.table_name IS NOT NULL) AS is_baselined_table,
        (
            eps.policyname IS NOT NULL
            AND ap.name_occurrences = 1
            AND ap.permissive = eps.expected_permissive
            AND ap.cmd IS NOT DISTINCT FROM eps.expected_cmd
            AND ap.roles IS NOT DISTINCT FROM eps.expected_roles
            AND ap.norm_qual IS NOT DISTINCT FROM eps.expected_qual
            AND ap.norm_with_check IS NOT DISTINCT FROM eps.expected_with_check
        ) AS exact_spec_match
    FROM actual_policies ap
    LEFT JOIN expected_policy_specs eps
      ON eps.schema_name = ap.schema_name
     AND eps.table_name = ap.table_name
     AND eps.policyname = ap.policyname
    LEFT JOIN baselined_tables bt
      ON bt.schema_name = ap.schema_name
     AND bt.table_name = ap.table_name
),
policy_expr_rows AS (
    SELECT
        j.*,
        (
            j.policy_class IS NULL
            OR j.name_occurrences > 1
            OR NOT j.exact_spec_match
        ) AS eps_missing_or_mismatch
    FROM joined_policies j
),
exploded_pol_roles AS (
    SELECT
        ap.schema_name,
        ap.table_name,
        ap.cmd,
        ap.permissive,
        pg_catalog.unnest(ap.roles)::text AS role_name,
        ap.policyname
    FROM actual_policies ap
),
unified_rows AS (
    SELECT
        1 AS record_order,
        'TABLE_RLS_SUMMARY'::text AS record_type,
        schema_name,
        table_name,
        presence_tier,
        table_exists,
        table_owner,
        rls_enabled,
        rls_forced,
        policy_count,
        expected_policy_count,
        missing_policies,
        unexpected_policies,
        duplicate_policies,
        NULL::text AS policyname,
        baseline_kind AS policy_classification,
        NULL::text AS permissive,
        NULL::text AS cmd,
        NULL::name[] AS roles,
        NULL::text AS role_name,
        NULL::text AS norm_qual,
        NULL::text AS norm_with_check,
        CASE
            WHEN NOT table_exists AND presence_tier = 'REQUIRED' THEN 'FAIL'
            WHEN NOT table_exists AND presence_tier = 'OPTIONAL_IF_DEPLOYED' THEN 'INCOMPLETE'
            WHEN require_rls AND rls_enabled IS NOT TRUE THEN 'FAIL'
            WHEN require_no_force AND rls_forced IS TRUE THEN 'FAIL'
            WHEN pg_catalog.cardinality(duplicate_policies) > 0 THEN 'FAIL'
            WHEN baseline_kind = 'ZERO_POLICIES' AND policy_count > 0 THEN 'FAIL'
            WHEN baseline_kind = 'EXACT_SET'
                 AND (pg_catalog.cardinality(missing_policies) > 0 OR pg_catalog.cardinality(unexpected_policies) > 0 OR policy_count <> expected_policy_count)
                THEN 'FAIL'
            WHEN baseline_kind = 'BLOG_DUAL_STATE' AND is_exact_blog_baseline_names THEN 'INCOMPLETE'
            WHEN baseline_kind = 'BLOG_DUAL_STATE'
                 AND (pg_catalog.cardinality(missing_policies) > 0 OR pg_catalog.cardinality(unexpected_policies) > 0 OR policy_count <> 7)
                THEN 'FAIL'
            WHEN baseline_kind = 'UNBASELINED' THEN 'INCOMPLETE'
            WHEN baseline_kind = 'STORAGE_PLATFORM' AND policy_count > 0 THEN 'INCOMPLETE'
            ELSE 'PASS'
        END AS audit_status,
        CASE
            WHEN NOT table_exists AND presence_tier = 'REQUIRED'
                THEN 'FAIL: Required table is missing from PostgreSQL catalog.'
            WHEN NOT table_exists AND presence_tier = 'OPTIONAL_IF_DEPLOYED'
                THEN 'INCOMPLETE: Optional feature table is not deployed.'
            WHEN require_rls AND rls_enabled IS NOT TRUE
                THEN 'FAIL: Row Level Security (relrowsecurity) is DISABLED.'
            WHEN require_no_force AND rls_forced IS TRUE
                THEN 'FAIL: FORCE ROW LEVEL SECURITY is unexpectedly enabled (risks breaking SECURITY DEFINER / service workflows).'
            WHEN pg_catalog.cardinality(duplicate_policies) > 0
                THEN 'FAIL: Duplicate policy names detected: ' || pg_catalog.array_to_string(duplicate_policies, ', ')
            WHEN baseline_kind = 'ZERO_POLICIES' AND policy_count > 0
                THEN 'FAIL: Server-only/internal table must have 0 RLS policies, found ' || policy_count || '.'
            WHEN baseline_kind = 'EXACT_SET'
                 AND (pg_catalog.cardinality(missing_policies) > 0 OR pg_catalog.cardinality(unexpected_policies) > 0 OR policy_count <> expected_policy_count)
                THEN 'FAIL: Policy inventory mismatch (missing=[' || pg_catalog.array_to_string(missing_policies, ', ') || '], unexpected=[' || pg_catalog.array_to_string(unexpected_policies, ', ') || ']).'
            WHEN baseline_kind = 'BLOG_DUAL_STATE' AND is_exact_blog_baseline_names
                THEN 'INCOMPLETE (UNHARDENED BASELINE): Exact 11 pre-hardening Blog RLS policy names active; apply 20261213 hardening.'
            WHEN baseline_kind = 'BLOG_DUAL_STATE'
                 AND (pg_catalog.cardinality(missing_policies) > 0 OR pg_catalog.cardinality(unexpected_policies) > 0 OR policy_count <> 7)
                THEN 'FAIL: Blog policy inventory is missing, mixed, or unexpected (missing=[' || pg_catalog.array_to_string(missing_policies, ', ') || '], unexpected=[' || pg_catalog.array_to_string(unexpected_policies, ', ') || ']).'
            WHEN baseline_kind = 'UNBASELINED'
                THEN 'INCOMPLETE: Additional table discovered without GoAMAAS policy baseline; RLS is enabled, inspect POLICY_EXPRESSION rows.'
            WHEN baseline_kind = 'STORAGE_PLATFORM' AND policy_count > 0
                THEN 'INCOMPLETE: storage.buckets has platform-managed policies; inspect POLICY_EXPRESSION rows before relying on them.'
            ELSE 'PASS: RLS state and exact expected policy inventory verified (see POLICY_EXPRESSION rows for exact USING/WITH CHECK audit). ' || expected_notes
        END AS interpretation
    FROM evaluated_tables

    UNION ALL

    SELECT
        2 AS record_order,
        'POLICY_EXPRESSION'::text AS record_type,
        p.schema_name,
        p.table_name,
        NULL::text AS presence_tier,
        true AS table_exists,
        NULL::name AS table_owner,
        NULL::boolean AS rls_enabled,
        NULL::boolean AS rls_forced,
        NULL::integer AS policy_count,
        NULL::integer AS expected_policy_count,
        NULL::text[] AS missing_policies,
        NULL::text[] AS unexpected_policies,
        NULL::text[] AS duplicate_policies,
        p.policyname,
        COALESCE(p.policy_class, CASE WHEN p.is_baselined_table THEN 'UNEXPECTED_ON_BASELINED_TABLE' ELSE 'UNCLASSIFIED_UNBASELINED' END) AS policy_classification,
        p.permissive,
        p.cmd,
        p.roles,
        NULL::text AS role_name,
        p.norm_qual,
        p.norm_with_check,
        CASE
            WHEN (p.schema_name = 'amaas_internal' OR (p.schema_name = 'public' AND p.table_name = 'merchant_payment_gateway_secrets'))
                 AND (p.assigns_public_role OR p.assigns_anon_role OR p.assigns_authenticated_role)
                THEN 'FAIL'
            WHEN p.assigns_public_role
                 AND NOT (p.schema_name = 'storage' AND p.table_name = 'objects' AND p.policyname = 'Website assets public read' AND p.exact_spec_match)
                THEN 'FAIL'
            WHEN p.assigns_anon_role AND p.cmd IN ('INSERT', 'UPDATE', 'DELETE', 'ALL')
                THEN 'FAIL'
            WHEN p.assigns_anon_role AND p.cmd = 'SELECT'
                 AND NOT (
                     p.schema_name = 'public'
                     AND p.table_name = 'website_blog_posts'
                     AND p.policy_class IN ('LEGITIMATE_PUBLIC_READ', 'BLOG_BASELINE_PUBLIC')
                     AND p.exact_spec_match
                 )
                THEN 'FAIL'
            WHEN (p.assigns_public_role OR p.assigns_anon_role OR p.assigns_authenticated_role)
                 AND (p.norm_qual = 'true' OR p.norm_with_check = 'true')
                 AND NOT (p.schema_name = 'public' AND p.table_name = 'payment_gateway_configs' AND p.policyname = 'Payment gateway configs select policy' AND p.exact_spec_match)
                THEN 'FAIL'
            WHEN p.is_baselined_table AND p.eps_missing_or_mismatch THEN 'FAIL'
            WHEN p.policy_class IN ('BLOG_BASELINE', 'BLOG_BASELINE_PUBLIC') AND p.exact_spec_match
                THEN 'INCOMPLETE'
            WHEN p.exact_spec_match
                THEN 'PASS'
            ELSE 'INCOMPLETE'
        END AS audit_status,
        CASE
            WHEN (p.schema_name = 'amaas_internal' OR (p.schema_name = 'public' AND p.table_name = 'merchant_payment_gateway_secrets'))
                 AND (p.assigns_public_role OR p.assigns_anon_role OR p.assigns_authenticated_role)
                THEN 'FAIL: Sensitive secrets/internal table exposes RLS policy to non-service_role.'
            WHEN p.assigns_public_role
                 AND NOT (p.schema_name = 'storage' AND p.table_name = 'objects' AND p.policyname = 'Website assets public read' AND p.exact_spec_match)
                THEN 'FAIL: Policy assigns PUBLIC role outside verified storage website-assets read policy.'
            WHEN p.assigns_anon_role AND p.cmd IN ('INSERT', 'UPDATE', 'DELETE', 'ALL')
                THEN 'FAIL: Policy grants anon write capability (' || p.cmd || ').'
            WHEN p.assigns_anon_role AND p.cmd = 'SELECT'
                 AND NOT (p.schema_name = 'public' AND p.table_name = 'website_blog_posts' AND p.policy_class IN ('LEGITIMATE_PUBLIC_READ', 'BLOG_BASELINE_PUBLIC') AND p.exact_spec_match)
                THEN 'FAIL: Policy grants anon SELECT without verified published-content / live-website baseline expression.'
            WHEN (p.assigns_public_role OR p.assigns_anon_role OR p.assigns_authenticated_role)
                 AND (p.norm_qual = 'true' OR p.norm_with_check = 'true')
                 AND NOT (p.schema_name = 'public' AND p.table_name = 'payment_gateway_configs' AND p.policyname = 'Payment gateway configs select policy' AND p.exact_spec_match)
                THEN 'FAIL: Unconditional (true) expression on client-facing policy.'
            WHEN p.is_baselined_table AND p.eps_missing_or_mismatch
                THEN 'FAIL: Policy name, mode, roles, or normalized USING/WITH CHECK expression does not match GoAMAAS baseline.'
            WHEN p.policy_class IN ('BLOG_BASELINE', 'BLOG_BASELINE_PUBLIC') AND p.exact_spec_match
                THEN 'INCOMPLETE: Matches exact pre-hardening Blog RLS baseline (apply 20261213 hardening).'
            WHEN p.policy_class = 'LEGITIMATE_PUBLIC_READ' AND p.exact_spec_match
                THEN 'PASS: Verified legitimate public read policy (strictly scoped to published/live assets).'
            WHEN p.exact_spec_match
                THEN 'PASS: Policy attributes, role scope, and normalized expressions match GoAMAAS baseline.'
            ELSE 'INCOMPLETE: Policy exists on unbaselined table; manual security review required.'
        END AS interpretation
    FROM policy_expr_rows p

    UNION ALL

    SELECT
        3 AS record_order,
        'POLICY_ROLE_SUMMARY'::text AS record_type,
        e.schema_name,
        e.table_name,
        NULL::text AS presence_tier,
        true AS table_exists,
        NULL::name AS table_owner,
        NULL::boolean AS rls_enabled,
        NULL::boolean AS rls_forced,
        pg_catalog.count(*)::integer AS policy_count,
        NULL::integer AS expected_policy_count,
        NULL::text[] AS missing_policies,
        NULL::text[] AS unexpected_policies,
        NULL::text[] AS duplicate_policies,
        pg_catalog.string_agg(e.policyname, ', ' ORDER BY e.policyname COLLATE "C") AS policyname,
        'ROLE_SUMMARY'::text AS policy_classification,
        e.permissive,
        e.cmd,
        ARRAY[e.role_name::name]::name[] AS roles,
        e.role_name,
        NULL::text AS norm_qual,
        NULL::text AS norm_with_check,
        CASE
            WHEN (e.schema_name = 'amaas_internal' OR (e.schema_name = 'public' AND e.table_name IN ('merchant_payment_gateway_secrets', 'storage_deletion_reservations')))
                 AND e.role_name <> 'service_role' THEN 'FAIL'
            WHEN e.role_name = 'public' AND NOT (e.schema_name = 'storage' AND e.table_name = 'objects' AND e.cmd = 'SELECT') THEN 'FAIL'
            WHEN e.role_name = 'anon' AND e.cmd <> 'SELECT' THEN 'FAIL'
            WHEN e.role_name = 'anon' AND e.cmd = 'SELECT' AND NOT (e.schema_name = 'public' AND e.table_name = 'website_blog_posts') THEN 'FAIL'
            WHEN bt.table_name IS NULL THEN 'INCOMPLETE'
            ELSE 'PASS'
        END AS audit_status,
        CASE
            WHEN (e.schema_name = 'amaas_internal' OR (e.schema_name = 'public' AND e.table_name IN ('merchant_payment_gateway_secrets', 'storage_deletion_reservations')))
                 AND e.role_name <> 'service_role'
                THEN 'FAIL: Internal/server-only table assigns policy to client role (' || e.role_name || ').'
            WHEN e.role_name = 'public' AND NOT (e.schema_name = 'storage' AND e.table_name = 'objects' AND e.cmd = 'SELECT')
                THEN 'FAIL: Policy targets PUBLIC instead of explicit anon/authenticated/service_role.'
            WHEN e.role_name = 'anon' AND e.cmd <> 'SELECT'
                THEN 'FAIL: Anonymous role granted mutating command (' || e.cmd || ').'
            WHEN e.role_name = 'anon' AND e.cmd = 'SELECT' AND NOT (e.schema_name = 'public' AND e.table_name = 'website_blog_posts')
                THEN 'FAIL: Anonymous SELECT policy assigned outside website_blog_posts.'
            WHEN bt.table_name IS NULL
                THEN 'INCOMPLETE: Policy role summary for unbaselined table; verify expression manually.'
            ELSE 'PASS: Policy role and command scope matches least-privilege table design.'
        END AS interpretation
    FROM exploded_pol_roles e
    LEFT JOIN baselined_tables bt
      ON bt.schema_name = e.schema_name
     AND bt.table_name = e.table_name
    GROUP BY e.schema_name, e.table_name, e.role_name, e.cmd, e.permissive, bt.table_name
)
SELECT
    record_type,
    schema_name,
    table_name,
    presence_tier,
    table_exists,
    table_owner,
    rls_enabled,
    rls_forced,
    policy_count,
    expected_policy_count,
    missing_policies,
    unexpected_policies,
    duplicate_policies,
    policyname,
    policy_classification,
    permissive,
    cmd,
    roles,
    role_name,
    norm_qual,
    norm_with_check,
    audit_status,
    interpretation
FROM unified_rows
ORDER BY
    record_order,
    CASE presence_tier
        WHEN 'REQUIRED' THEN 1
        WHEN 'OPTIONAL_IF_DEPLOYED' THEN 2
        ELSE 3
    END,
    schema_name,
    table_name,
    cmd NULLS FIRST,
    role_name NULLS FIRST,
    policyname NULLS FIRST;
