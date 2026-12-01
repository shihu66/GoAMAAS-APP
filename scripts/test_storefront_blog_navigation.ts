import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { WebsitePreviewRenderer } from '../src/components/website/WebsitePreviewRenderer';
import { isCustomDomainHost } from '../src/lib/supabase';
import handler from '../api/resolve-tenant';
import type { SubscribedWebsite, WebsiteBlogPost } from '../src/types';

function readText(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
}

const publishedPost: WebsiteBlogPost = {
  id: 'post-pub-1',
  websiteId: 'site-1',
  title: 'Autumn Collection Lookbook',
  slug: 'autumn-collection-lookbook',
  excerpt: 'Preview the newest seasonal arrivals.',
  content: 'Full editorial lookbook story for customers.',
  category: 'Lookbook',
  status: 'published',
  publishedAt: '2026-11-01T10:00:00Z',
  createdAt: '2026-11-01T10:00:00Z',
  updatedAt: '2026-11-01T10:00:00Z',
};

const draftPost: WebsiteBlogPost = {
  id: 'post-draft-1',
  websiteId: 'site-1',
  title: 'Unpublished Draft Article',
  slug: 'unpublished-draft-article',
  excerpt: 'Draft only.',
  content: 'Not ready yet.',
  category: 'Internal',
  status: 'draft',
  createdAt: '2026-11-02T10:00:00Z',
  updatedAt: '2026-11-02T10:00:00Z',
};

const baseSite: Partial<SubscribedWebsite> = {
  id: 'site-1',
  storeId: 'store-1',
  subdomain: 'dhakakicks',
  customDomain: 'dhakakicks.com',
  businessName: 'Dhaka Kicks',
  niche: 'fashion',
  brandColor: '#0F766E',
  subscriptionStatus: 'active',
  paymentStatus: 'paid',
  deploymentStatus: 'live',
  servicesOrProducts: [
    {
      id: '11111111-1111-4111-8111-111111111111',
      productId: '11111111-1111-4111-8111-111111111111',
      name: 'Canvas Sneaker',
      description: 'Daily sneaker',
      price: '৳1,850',
      priceNumeric: 1850,
      stock: 5,
      inStock: true,
      isVisible: true,
    },
  ],
  blogConfig: {
    enabled: true,
    title: 'Journal',
    description: 'Stories & updates',
  },
  blogPosts: [publishedPost],
};

function invokeHandler(opts: {
  method?: string;
  url?: string;
  headers?: Record<string, string>;
}): Promise<{ statusCode: number; headers: Record<string, string>; body: any }> {
  return new Promise((resolve, reject) => {
    const resHeaders: Record<string, string> = {};
    let rawBody = '';
    const req: any = {
      method: opts.method || 'GET',
      url: opts.url || '/api/resolve-tenant',
      headers: opts.headers || {},
    };
    const res: any = {
      statusCode: 200,
      setHeader(k: string, v: string) {
        resHeaders[k.toLowerCase()] = String(v);
      },
      end(chunk?: string) {
        if (chunk) rawBody += chunk;
        let parsed: any = rawBody;
        try {
          parsed = rawBody ? JSON.parse(rawBody) : null;
        } catch {}
        resolve({ statusCode: this.statusCode, headers: resHeaders, body: parsed });
      },
    };
    Promise.resolve(handler(req, res)).catch(reject);
  });
}

async function runTests(): Promise<void> {
  // 1. Desktop & Mobile header Blog links render with exact tenant href when enabled + published post exists
  const routeVariants = [
    { label: 'wildcard subdomain', blogListingHref: '/blog', storeHomeHref: '/' },
    { label: 'custom domain', blogListingHref: '/blog', storeHomeHref: '/' },
    { label: '/s/ route', blogListingHref: '/s/dhakakicks/blog', storeHomeHref: '/s/dhakakicks' },
    { label: '/sites/ route', blogListingHref: '/sites/dhakakicks/blog', storeHomeHref: '/sites/dhakakicks' },
    { label: '/site/ route', blogListingHref: '/site/dhakakicks/blog', storeHomeHref: '/site/dhakakicks' },
  ];

  for (const variant of routeVariants) {
    const html = renderToStaticMarkup(
      React.createElement(WebsitePreviewRenderer, {
        site: baseSite,
        viewMode: 'desktop',
        isPublicView: true,
        blogListingHref: variant.blogListingHref,
        storeHomeHref: variant.storeHomeHref,
        onNavigateBlog: () => {},
        onNavigateStoreHome: () => {},
      })
    );
    assert.ok(
      html.includes('data-testid="storefront-desktop-blog-link"') &&
        html.includes(`href="${variant.blogListingHref}"`),
      `Desktop nav must include Blog link pointing to ${variant.blogListingHref} (${variant.label})`
    );
    assert.ok(
      html.includes('data-testid="storefront-mobile-header-blog-link"'),
      `Mobile header must include visible Blog link (${variant.label})`
    );
    assert.ok(
      html.includes('data-testid="storefront-footer-blog-link"'),
      `Footer must include Blog link (${variant.label})`
    );
  }

  // 2. Blog nav still appears even if homepage 'blog' section is explicitly disabled in site.sections
  const hiddenHomeSectionSite: Partial<SubscribedWebsite> = {
    ...baseSite,
    sections: [
      { id: 'sec-hero', type: 'hero', title: 'Welcome', enabled: true, order: 0 },
      { id: 'sec-products', type: 'products', title: 'Shop', enabled: true, order: 1 },
      { id: 'sec-blog', type: 'blog', title: 'Journal', enabled: false, order: 2 },
    ],
  };
  const hiddenSecHtml = renderToStaticMarkup(
    React.createElement(WebsitePreviewRenderer, {
      site: hiddenHomeSectionSite,
      viewMode: 'desktop',
      isPublicView: true,
      blogListingHref: '/blog',
      storeHomeHref: '/',
    })
  );
  assert.ok(
    hiddenSecHtml.includes('data-testid="storefront-desktop-blog-link"') &&
      hiddenSecHtml.includes('data-testid="storefront-mobile-header-blog-link"'),
    'Header & mobile Blog nav links must remain visible when blogConfig.enabled !== false and published posts exist, even if homepage blog block is disabled'
  );

  // 3. Blog nav links MUST be hidden when blogConfig.enabled === false or zero published posts exist
  const disabledBlogHtml = renderToStaticMarkup(
    React.createElement(WebsitePreviewRenderer, {
      site: {
        ...baseSite,
        blogConfig: { enabled: false, title: 'Journal', description: '' },
      },
      viewMode: 'desktop',
      isPublicView: true,
      blogListingHref: '/blog',
      storeHomeHref: '/',
    })
  );
  assert.ok(
    !disabledBlogHtml.includes('storefront-desktop-blog-link') &&
      !disabledBlogHtml.includes('storefront-mobile-header-blog-link') &&
      !disabledBlogHtml.includes('storefront-footer-blog-link'),
    'All Blog navigation links must stay hidden when blogConfig.enabled === false'
  );

  const draftOnlyHtml = renderToStaticMarkup(
    React.createElement(WebsitePreviewRenderer, {
      site: {
        ...baseSite,
        blogPosts: [draftPost],
      },
      viewMode: 'desktop',
      isPublicView: true,
      blogListingHref: '/blog',
      storeHomeHref: '/',
    })
  );
  assert.ok(
    !draftOnlyHtml.includes('storefront-desktop-blog-link') &&
      !draftOnlyHtml.includes('storefront-mobile-header-blog-link') &&
      !draftOnlyHtml.includes('storefront-footer-blog-link'),
    'All Blog navigation links must stay hidden when only draft posts exist'
  );

  // 4. Light & Dark theme support checks (dark themeSettings background + Tailwind dark: classes)
  const darkThemeHtml = renderToStaticMarkup(
    React.createElement(WebsitePreviewRenderer, {
      site: {
        ...baseSite,
        themeSettings: {
          primaryColor: '#38BDF8',
          backgroundColor: '#0F172A',
          surfaceColor: '#1E293B',
          textColor: '#F8FAFC',
        },
      },
      viewMode: 'desktop',
      isPublicView: true,
      blogListingHref: '/blog',
      storeHomeHref: '/',
      blogViewMode: 'listing',
    })
  );
  assert.ok(
    darkThemeHtml.includes('dark:bg-slate-900/95') &&
      darkThemeHtml.includes('dark:hover:text-white') &&
      darkThemeHtml.includes('dark font-sans'),
    'Dark storefront themes must apply dark mode class and high-contrast dark: header/nav styling'
  );

  // Mobile drawer Blog link check in source + mobile preview mode check
  const rendererSrc = readText('src/components/website/WebsitePreviewRenderer.tsx');
  assert.ok(
    rendererSrc.includes('data-testid="storefront-mobile-menu-blog-link"') &&
      rendererSrc.includes('href={resolvedBlogHref}'),
    'Mobile drawer menu must include Blog link with resolved tenant href'
  );

  // 5. Custom domain host classification safety checks
  assert.equal(isCustomDomainHost('dhakakicks.com'), true);
  assert.equal(isCustomDomainHost('shop.dhakakicks.com'), true);
  assert.equal(isCustomDomainHost('amaas.xyz'), false);
  assert.equal(isCustomDomainHost('app.amaas.xyz'), false);
  assert.equal(isCustomDomainHost('dhakakicks.amaas.xyz'), false);
  assert.equal(isCustomDomainHost('localhost'), false);
  assert.equal(isCustomDomainHost('dhakakicks.localhost'), false);
  assert.equal(isCustomDomainHost('127.0.0.1'), false);
  assert.equal(isCustomDomainHost('goamaas-preview.vercel.app'), false);
  assert.equal(isCustomDomainHost('goamaas-abc.run.app'), false);

  // 6. /api/resolve-tenant custom domain lookup + security checks
  const origEnv = { ...process.env };
  const origFetch = globalThis.fetch;
  try {
    process.env.VITE_SUPABASE_URL = 'https://umiheyukaddfaupsyooh.supabase.co';
    process.env.VITE_SUPABASE_ANON_KEY = 'anon-key-test';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-test';

    globalThis.fetch = (async (input: any) => {
      const url = String(input);
      if (url.includes('/rest/v1/subscribed_websites') && url.includes('customDomain')) {
        return new Response(JSON.stringify([{ subdomain: 'dhakakicks' }]), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.includes('/rest/v1/rpc/get_published_website_by_subdomain')) {
        return new Response(
          JSON.stringify({
            found: true,
            site: {
              id: '22222222-2222-4222-8222-222222222222',
              subdomain: 'dhakakicks',
              businessName: 'Dhaka Kicks',
              subscriptionStatus: 'active',
              paymentStatus: 'paid',
              deploymentStatus: 'live',
              currentPeriodEnd: '2099-01-01T00:00:00Z',
              customDomain: 'dhakakicks.com',
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      if (url.includes('/rest/v1/subscribed_websites')) {
        return new Response(
          JSON.stringify([
            {
              id: '22222222-2222-4222-8222-222222222222',
              subdomain: 'dhakakicks',
              status: 'active',
              payment_status: 'paid',
              deployment_status: 'live',
              current_period_end: '2099-01-01T00:00:00Z',
              config: { customDomain: 'dhakakicks.com', blogConfig: { enabled: true, title: 'Journal', description: '' } },
            },
          ]),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      if (url.includes('/rest/v1/website_blog_posts')) {
        return new Response(
          JSON.stringify([
            {
              id: publishedPost.id,
              website_id: '22222222-2222-4222-8222-222222222222',
              title: publishedPost.title,
              slug: publishedPost.slug,
              excerpt: publishedPost.excerpt,
              content: publishedPost.content,
              category: publishedPost.category,
              status: 'published',
              published_at: publishedPost.publishedAt,
              created_at: publishedPost.createdAt,
              updated_at: publishedPost.updatedAt,
            },
          ]),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify([]), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof fetch;

    const customDomainRes = await invokeHandler({
      method: 'GET',
      url: '/api/resolve-tenant',
      headers: { host: 'dhakakicks.com' },
    });
    assert.equal(customDomainRes.statusCode, 200);
    assert.equal(customDomainRes.body?.found, true);
    assert.equal(customDomainRes.body?.subdomain, 'dhakakicks');
    assert.equal(customDomainRes.body?.site?.blogPosts?.length, 1);

    const multiLabelBlocked = await invokeHandler({
      method: 'GET',
      url: '/api/resolve-tenant',
      headers: { host: 'sub.dhakakicks.amaas.xyz' },
    });
    assert.equal(multiLabelBlocked.statusCode, 400);
  } finally {
    process.env = origEnv;
    globalThis.fetch = origFetch;
  }

  console.log('ALL STOREFRONT BLOG NAVIGATION & ROUTING TESTS PASSED (6/6)');
}

runTests().catch((err) => {
  console.error('Storefront Blog navigation test failed:', err);
  process.exit(1);
});
