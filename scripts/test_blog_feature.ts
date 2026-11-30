import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import {
  embedPublicStorefrontMetaInConfig,
  extractPublicStorefrontMeta,
  normalizeWebsiteBlogConfig,
  slugifyBlogTitle,
} from '../src/lib/storefrontSync';
import type { WebsiteSectionConfig } from '../src/types';

async function runTests() {
  let passed = 0;
  const check = async (name: string, fn: () => Promise<void> | void) => {
    await fn();
    passed += 1;
    console.log(`PASS [${passed}]: ${name}`);
  };

  console.log('================================================================');
  console.log('GoAMAAS — Optional Blog Feature & Independent Storefront Modes');
  console.log('Automated Unit, Static Guard & PGlite RLS Verification Suite');
  console.log('================================================================');

  const root = process.cwd();

  // =========================================================================
  // PART 1: Storefront Metadata & Blog Helpers
  // =========================================================================
  await check('1.1 slugifyBlogTitle generates clean lowercase URL slugs', () => {
    assert.equal(slugifyBlogTitle('How We Craft Pure Silk!'), 'how-we-craft-pure-silk');
    assert.equal(slugifyBlogTitle('  2026 Eid Collection & Care  '), '2026-eid-collection-care');
    assert.ok(slugifyBlogTitle('---').startsWith('post-'));
  });

  await check('1.2 normalizeWebsiteBlogConfig sanitizes title, description, and cover URL', () => {
    assert.equal(normalizeWebsiteBlogConfig(null), undefined);

    const safe = normalizeWebsiteBlogConfig({
      enabled: true,
      title: '  Journal & Stories  ',
      description: ' Behind the craft ',
      coverImageUrl: 'https://cdn.example.com/blog/cover.jpg',
    });
    assert.deepEqual(safe, {
      enabled: true,
      title: 'Journal & Stories',
      description: 'Behind the craft',
      coverImageUrl: 'https://cdn.example.com/blog/cover.jpg',
    });

    const unsafe = normalizeWebsiteBlogConfig({
      enabled: true,
      title: 'Safe Title',
      description: '',
      coverImageUrl: 'javascript:alert(1)',
    });
    assert.equal(unsafe?.coverImageUrl, undefined);

    const unsafeSvg = normalizeWebsiteBlogConfig({
      enabled: true,
      title: 'Safe Title',
      description: '',
      coverImageUrl: 'data:image/svg+xml;base64,PHN2Zy8+',
    });
    assert.equal(unsafeSvg?.coverImageUrl, undefined);
  });

  await check('1.3 embedPublicStorefrontMetaInConfig & extractPublicStorefrontMeta round-trip blogConfig', () => {
    const sections: WebsiteSectionConfig[] = [
      { id: 'sec-hero', type: 'hero', title: 'Hero', enabled: true, order: 0 },
      { id: 'sec-blog', type: 'blog', title: 'Our Journal', enabled: true, order: 1 },
    ];
    const embedded = embedPublicStorefrontMetaInConfig({
      headline: 'Welcome',
      sections,
      blogConfig: {
        enabled: true,
        title: 'Craft Journal',
        description: 'Guides and behind-the-scenes stories.',
        coverImageUrl: 'https://cdn.example.com/blog/hero.webp',
      },
    });

    const extracted = extractPublicStorefrontMeta(embedded);
    assert.equal(extracted.sections?.length, 2);
    assert.equal(extracted.sections?.[1]?.type, 'blog');
    assert.deepEqual(extracted.blogConfig, {
      enabled: true,
      title: 'Craft Journal',
      description: 'Guides and behind-the-scenes stories.',
      coverImageUrl: 'https://cdn.example.com/blog/hero.webp',
    });
  });

  // =========================================================================
  // PART 2: Static Architecture & Security Guards
  // =========================================================================
  await check('2.1 UI & Builder components never use dangerouslySetInnerHTML for blog content', () => {
    const files = [
      'src/components/website/WebsitePreviewRenderer.tsx',
      'src/pages/dashboard/BlogPage.tsx',
      'src/pages/public/CreateWebsitePage.tsx',
      'src/components/onboarding/GuidedWebsiteWizard.tsx',
    ];
    for (const rel of files) {
      const src = fs.readFileSync(path.join(root, rel), 'utf8');
      assert.ok(
        !src.includes('dangerouslySetInnerHTML'),
        `${rel} must not use dangerouslySetInnerHTML`
      );
    }
  });

  await check('2.2 WebsitePreviewRenderer hides Blog nav & section when zero visible posts exist', () => {
    const rendererSrc = fs.readFileSync(
      path.join(root, 'src/components/website/WebsitePreviewRenderer.tsx'),
      'utf8'
    );
    assert.ok(
      rendererSrc.includes('const hasVisibleBlog = visibleBlogPosts.length > 0;'),
      'WebsitePreviewRenderer must gate Blog visibility on visibleBlogPosts.length > 0'
    );
    assert.ok(
      rendererSrc.includes("hasVisibleBlog ? <a href=\"#blog\"") ||
        rendererSrc.includes('hasVisibleBlog && ('),
      'WebsitePreviewRenderer must only show Blog nav link when hasVisibleBlog is true'
    );
    assert.ok(
      rendererSrc.includes("if (!hasVisibleBlog) return null;"),
      'renderBlogSectionContent must return null when no published blog posts exist'
    );
  });

  await check('2.3 CreateWebsitePage and GuidedWebsiteWizard preserve Products and allow Blog-only or Both', () => {
    const createPageSrc = fs.readFileSync(
      path.join(root, 'src/pages/public/CreateWebsitePage.tsx'),
      'utf8'
    );
    const wizardSrc = fs.readFileSync(
      path.join(root, 'src/components/onboarding/GuidedWebsiteWizard.tsx'),
      'utf8'
    );
    assert.ok(createPageSrc.includes('cw.step3.skipForBlogOnly'));
    assert.ok(createPageSrc.includes('cw.blogStep.skipBlogBtn'));
    assert.ok(createPageSrc.includes('initialBlogPosts: preparedInitialBlogPosts'));
    assert.ok(wizardSrc.includes('ob.skipBlogBtn'));
    assert.ok(wizardSrc.includes('isBlogOnlySelection'));
    assert.ok(wizardSrc.includes('initialBlogPosts: initialBlogPostsPayload'));
  });

  // =========================================================================
  // PART 3: PGlite Database Migration, RLS, Scope Trigger & Public RPC Tests
  // =========================================================================
  const db = new PGlite();
  await db.exec(`
    DO $$ BEGIN
      IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon; END IF;
      IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated; END IF;
      IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role BYPASSRLS; ELSE ALTER ROLE service_role BYPASSRLS; END IF;
    END $$;

    CREATE SCHEMA IF NOT EXISTS auth;
    GRANT USAGE ON SCHEMA auth TO authenticated, anon, service_role;
    GRANT ALL ON ALL TABLES IN SCHEMA auth TO authenticated, anon, service_role;
    GRANT ALL ON ALL ROUTINES IN SCHEMA auth TO authenticated, anon, service_role;

    CREATE TABLE IF NOT EXISTS auth.users (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      email TEXT,
      raw_user_meta_data JSONB DEFAULT '{}'::jsonb,
      created_at TIMESTAMPTZ DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS public._test_session (
      current_user_id UUID,
      current_email TEXT,
      session_role TEXT DEFAULT 'authenticated'
    );
    INSERT INTO public._test_session VALUES (NULL, NULL, 'authenticated');

    CREATE OR REPLACE FUNCTION auth.uid() RETURNS UUID AS $$
      SELECT current_user_id FROM public._test_session LIMIT 1;
    $$ LANGUAGE sql STABLE SECURITY DEFINER;

    CREATE OR REPLACE FUNCTION auth.email() RETURNS TEXT AS $$
      SELECT current_email FROM public._test_session LIMIT 1;
    $$ LANGUAGE sql STABLE SECURITY DEFINER;

    CREATE OR REPLACE FUNCTION auth.role() RETURNS TEXT AS $$
      SELECT session_role FROM public._test_session LIMIT 1;
    $$ LANGUAGE sql STABLE SECURITY DEFINER;

    CREATE OR REPLACE FUNCTION auth.jwt() RETURNS JSONB AS $$
      SELECT COALESCE(NULLIF(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb);
    $$ LANGUAGE sql STABLE SECURITY DEFINER;

    CREATE SCHEMA IF NOT EXISTS storage;
    GRANT USAGE ON SCHEMA storage TO authenticated, anon, service_role;

    CREATE TABLE IF NOT EXISTS storage.buckets (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      public BOOLEAN DEFAULT false,
      file_size_limit BIGINT,
      allowed_mime_types TEXT[],
      created_at TIMESTAMPTZ DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS storage.objects (
      id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
      bucket_id TEXT REFERENCES storage.buckets(id) ON DELETE CASCADE NOT NULL,
      name TEXT NOT NULL,
      owner UUID DEFAULT auth.uid(),
      metadata JSONB DEFAULT '{}'::jsonb,
      created_at TIMESTAMPTZ DEFAULT NOW(),
      UNIQUE (bucket_id, name)
    );
    ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;

    GRANT SELECT ON storage.buckets TO anon, authenticated, service_role;
    GRANT ALL ON storage.buckets TO service_role;
    GRANT SELECT, INSERT, UPDATE, DELETE ON storage.objects TO anon, authenticated, service_role;

    GRANT ALL ON ALL TABLES IN SCHEMA public TO authenticated, anon, service_role;
    GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO authenticated, anon, service_role;
    GRANT ALL ON ALL ROUTINES IN SCHEMA public TO authenticated, anon, service_role;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO authenticated, anon, service_role;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO authenticated, anon, service_role;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON ROUTINES TO authenticated, anon, service_role;
  `);

  const setDbSession = async (
    userId: string | null,
    email: string | null,
    role: 'anon' | 'authenticated' | 'service_role' | 'postgres'
  ) => {
    await db.exec('RESET ROLE;');
    await db.exec(`
      UPDATE public._test_session
      SET current_user_id = ${userId ? `'${userId}'::uuid` : 'NULL'},
          current_email = ${email ? `'${email}'` : 'NULL'},
          session_role = '${role}';
      SELECT set_config('request.jwt.claim.role', '${role}', false);
      SELECT set_config('request.jwt.claim.sub', ${userId ? `'${userId}'` : "''"}, false);
      SELECT set_config('request.jwt.claims', json_build_object('sub', ${userId ? `'${userId}'` : 'NULL'}, 'role', '${role}')::text, false);
    `);
    if (role === 'anon' || role === 'authenticated' || role === 'service_role') {
      await db.exec(`SET ROLE ${role};`);
    }
  };

  const baseSchemaSql = fs
    .readFileSync(path.join(root, 'supabase/schema.sql'), 'utf8')
    .replace('CREATE EXTENSION IF NOT EXISTS "uuid-ossp";', '');
  const migration20261029Sql = fs.readFileSync(
    path.join(root, 'supabase/migrations/20261029_website_builder_storage_and_autopublish.sql'),
    'utf8'
  );
  const migration20261123Sql = fs.readFileSync(
    path.join(root, 'proposed_migrations/20261123_admin_permanent_website_deletion.sql'),
    'utf8'
  );
  const migration20261202BlogSql = fs.readFileSync(
    path.join(root, 'proposed_migrations/20261202_website_blog_feature.sql'),
    'utf8'
  );

  await check('3.1 proposed_migrations/20261202_website_blog_feature.sql applies cleanly cleanly on top of schema + lifecycle migrations', async () => {
    await db.exec(baseSchemaSql);
    await db.exec(migration20261029Sql);
    await db.exec(migration20261123Sql);
    await db.exec(migration20261202BlogSql);
  });

  const MERCH_A = '11111111-1111-4111-8111-111111111111';
  const MERCH_B = '22222222-2222-4222-8222-222222222222';
  const SHOPPER = '33333333-3333-4333-8333-333333333333';

  await setDbSession(null, null, 'postgres');
  await db.exec(`
    INSERT INTO auth.users (id, email) VALUES
      ('${MERCH_A}', 'merchant.a@amaas.test'),
      ('${MERCH_B}', 'merchant.b@amaas.test'),
      ('${SHOPPER}', 'shopper@amaas.test');
    INSERT INTO public.profiles (id, email, full_name, role) VALUES
      ('${MERCH_A}', 'merchant.a@amaas.test', 'Merchant A', 'merchant'),
      ('${MERCH_B}', 'merchant.b@amaas.test', 'Merchant B', 'merchant'),
      ('${SHOPPER}', 'shopper@amaas.test', 'Shopper', 'merchant')
    ON CONFLICT (id) DO UPDATE SET role = EXCLUDED.role, email = EXCLUDED.email;
  `);

  const storeAId = (
    await db.query<{ id: string }>(
      `INSERT INTO public.stores (owner_id, name, slug, category, currency) VALUES ('${MERCH_A}', 'Journal Crafts', 'journal-crafts', 'Fashion', '৳') RETURNING id;`
    )
  ).rows[0].id;
  const storeBId = (
    await db.query<{ id: string }>(
      `INSERT INTO public.stores (owner_id, name, slug, category, currency) VALUES ('${MERCH_B}', 'Beta Goods', 'beta-goods', 'Electronics', '৳') RETURNING id;`
    )
  ).rows[0].id;

  await db.exec(`
    UPDATE public.profiles SET store_id = '${storeAId}' WHERE id = '${MERCH_A}';
    UPDATE public.profiles SET store_id = '${storeBId}' WHERE id = '${MERCH_B}';
  `);

  const liveSiteAId = (
    await db.query<{ id: string }>(
      `INSERT INTO public.subscribed_websites (
        user_id, store_id, business_name, niche, subdomain, full_domain,
        template_id, template_name, status, payment_status, deployment_status,
        current_period_end, grace_period_end, config
      ) VALUES (
        '${MERCH_A}', '${storeAId}', 'Journal Crafts', 'retail', 'journalcrafts', 'journalcrafts.amaas.xyz',
        'tpl-modern-business', 'Retail', 'active', 'paid', 'live',
        NOW() + INTERVAL '30 days', NOW() + INTERVAL '35 days',
        '${JSON.stringify({
          headline: 'Crafted With Care',
          blogConfig: {
            enabled: true,
            title: 'Studio Journal',
            description: 'Stories from our weaving studio.',
            coverImageUrl: 'https://proj.supabase.co/storage/v1/object/public/website-assets/u1/blog/cover.jpg',
          },
          servicesOrProducts: [],
        })}'::jsonb
      ) RETURNING id;`
    )
  ).rows[0].id;

  const draftSiteBId = (
    await db.query<{ id: string }>(
      `INSERT INTO public.subscribed_websites (
        user_id, store_id, business_name, niche, subdomain, full_domain,
        template_id, template_name, status, payment_status, deployment_status, config
      ) VALUES (
        '${MERCH_B}', '${storeBId}', 'Beta Secret', 'retail', 'betasecret', 'betasecret.amaas.xyz',
        'tpl-modern-business', 'Retail', 'draft', 'pending', 'provisioning',
        '{}'::jsonb
      ) RETURNING id;`
    )
  ).rows[0].id;

  let publishedPostId = '';
  let draftPostId = '';

  await check('3.2 Merchant A can insert published and draft blog posts with auto-slug & published_at handling', async () => {
    await setDbSession(MERCH_A, 'merchant.a@amaas.test', 'authenticated');

    const pubRes = await db.query<{ id: string; slug: string; published_at: string | null }>(
      `INSERT INTO public.website_blog_posts (
        website_id, user_id, title, slug, category, content, cover_image_url, status
      ) VALUES (
        '${liveSiteAId}', '${MERCH_A}', 'Pure Silk Sourcing Guide', '', 'Guides',
        'First paragraph of our sourcing story.',
        'https://proj.supabase.co/storage/v1/object/public/website-assets/${MERCH_A}/blog/silk-post.png',
        'published'
      ) RETURNING id, slug, published_at;`
    );
    publishedPostId = pubRes.rows[0].id;
    assert.equal(pubRes.rows[0].slug, 'pure-silk-sourcing-guide');
    assert.ok(pubRes.rows[0].published_at !== null, 'Published post must set published_at');

    const draftRes = await db.query<{ id: string; published_at: string | null }>(
      `INSERT INTO public.website_blog_posts (
        website_id, user_id, title, slug, category, content, status
      ) VALUES (
        '${liveSiteAId}', '${MERCH_A}', 'Unfinished Holiday Preview', 'holiday-preview', 'News',
        'Internal draft text', 'draft'
      ) RETURNING id, published_at;`
    );
    draftPostId = draftRes.rows[0].id;
    assert.equal(draftRes.rows[0].published_at, null, 'Draft post must clear published_at');
  });

  await check('3.3 Scope trigger blocks unsafe URI schemes and website_id/user_id tampering', async () => {
    await setDbSession(MERCH_A, 'merchant.a@amaas.test', 'authenticated');

    await assert.rejects(
      db.query(
        `INSERT INTO public.website_blog_posts (website_id, user_id, title, slug, cover_image_url)
         VALUES ('${liveSiteAId}', '${MERCH_A}', 'Bad Image', 'bad-image', 'javascript:alert(1)')`
      ),
      /Unsafe URI scheme/
    );

    await assert.rejects(
      db.query(
        `UPDATE public.website_blog_posts SET website_id = '${draftSiteBId}' WHERE id = '${publishedPostId}'`
      ),
      /Cannot transfer a blog post/
    );
  });

  await check('3.4 Multi-tenant RLS blocks Merchant B & shoppers from drafts and cross-tenant writes', async () => {
    // Merchant B cannot insert into Merchant A website
    await setDbSession(MERCH_B, 'merchant.b@amaas.test', 'authenticated');
    await assert.rejects(
      db.query(
        `INSERT INTO public.website_blog_posts (website_id, user_id, title, slug)
         VALUES ('${liveSiteAId}', '${MERCH_B}', 'Hijack Post', 'hijack-post')`
      )
    );

    // Merchant B cannot update/delete Merchant A post
    const upd = await db.query(
      `UPDATE public.website_blog_posts SET title = 'Hacked' WHERE id = '${publishedPostId}' RETURNING id`
    );
    assert.equal(upd.rows.length, 0);

    const del = await db.query(
      `DELETE FROM public.website_blog_posts WHERE id = '${publishedPostId}' RETURNING id`
    );
    assert.equal(del.rows.length, 0);

    // Shopper & anon only see published posts of live/paid websites (NOT draft post)
    await setDbSession(SHOPPER, 'shopper@amaas.test', 'authenticated');
    const shopperRows = await db.query<{ id: string; status: string }>(
      `SELECT id, status FROM public.website_blog_posts WHERE website_id = '${liveSiteAId}'`
    );
    assert.equal(shopperRows.rows.length, 1);
    assert.equal(shopperRows.rows[0].id, publishedPostId);

    // Unpaid/draft website post must stay invisible to anon even if marked published
    await setDbSession(MERCH_B, 'merchant.b@amaas.test', 'authenticated');
    await db.query(
      `INSERT INTO public.website_blog_posts (website_id, user_id, title, slug, status)
       VALUES ('${draftSiteBId}', '${MERCH_B}', 'Unpaid Site Post', 'unpaid-post', 'published')`
    );

    await setDbSession(null, null, 'anon');
    const anonRows = await db.query<{ id: string; website_id: string }>(
      `SELECT id, website_id FROM public.website_blog_posts`
    );
    assert.equal(anonRows.rows.length, 1);
    assert.equal(anonRows.rows[0].id, publishedPostId);
    assert.equal(anonRows.rows[0].website_id, liveSiteAId);
  });

  await check('3.5 get_published_website_by_subdomain projects blogConfig & only published blogPosts (Blog-only supported)', async () => {
    await setDbSession(null, null, 'anon');
    const rpcRes = await db.query<{ payload: any }>(
      `SELECT public.get_published_website_by_subdomain('journalcrafts') AS payload`
    );
    const payload = rpcRes.rows[0].payload;
    assert.equal(payload.found, true);
    assert.deepEqual(payload.site.servicesOrProducts, []);
    assert.equal(payload.site.blogConfig?.enabled, true);
    assert.equal(payload.site.blogConfig?.title, 'Studio Journal');
    assert.equal(Array.isArray(payload.site.blogPosts), true);
    assert.equal(payload.site.blogPosts.length, 1);
    assert.equal(payload.site.blogPosts[0].id, publishedPostId);
    assert.equal(payload.site.blogPosts[0].title, 'Pure Silk Sourcing Guide');
    assert.ok(
      !JSON.stringify(payload.site.blogPosts).includes(draftPostId),
      'Draft blog post must never leak into public storefront RPC'
    );

    // If website has zero published posts (e.g. only draft post), blogPosts returns []
    await setDbSession(MERCH_A, 'merchant.a@amaas.test', 'authenticated');
    await db.query(
      `UPDATE public.website_blog_posts SET status = 'draft' WHERE id = '${publishedPostId}'`
    );
    await setDbSession(null, null, 'anon');
    const emptyBlogRes = await db.query<{ payload: any }>(
      `SELECT public.get_published_website_by_subdomain('journalcrafts') AS payload`
    );
    assert.equal(emptyBlogRes.rows[0].payload.found, true);
    assert.deepEqual(emptyBlogRes.rows[0].payload.site.blogPosts, []);
  });

  await check('3.6 find_surviving_website_asset_references detects surviving blog post cover_image_url', async () => {
    await setDbSession(null, null, 'service_role');
    const candidatePath = `${MERCH_A}/blog/silk-post.png`;
    const kept = await db.query<{ refs: string[] }>(
      `SELECT public.find_surviving_website_asset_references(
         ARRAY['${candidatePath}', '${MERCH_A}/blog/unused.png'],
         '${draftSiteBId}'::uuid,
         ARRAY[]::uuid[],
         NULL
       ) AS refs`
    );
    assert.deepEqual(kept.rows[0].refs, [candidatePath]);
  });

  console.log(`\nALL BLOG FEATURE CHECKS PASSED (${passed}/${passed}).`);
}

runTests().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
