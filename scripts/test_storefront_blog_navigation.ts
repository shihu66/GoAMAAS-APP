import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { WebsitePreviewRenderer } from '../src/components/website/WebsitePreviewRenderer';
import {
  isCustomDomainHost,
  normalizeResolvedPublicSitePayload,
} from '../src/lib/supabase';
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

function extractFirstHeroSectionHtml(fullHtml: string): string {
  const mainIdx = fullHtml.indexOf('<main');
  const scope = mainIdx >= 0 ? fullHtml.slice(mainIdx) : fullHtml;
  const start = scope.indexOf('<section');
  const end = scope.indexOf('</section>', start);
  return start >= 0 && end >= start ? scope.slice(start, end + '</section>'.length) : '';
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
    for (const viewMode of ['desktop', 'mobile'] as const) {
      const html = renderToStaticMarkup(
        React.createElement(WebsitePreviewRenderer, {
          site: baseSite,
          viewMode,
          isPublicView: true,
          blogListingHref: variant.blogListingHref,
          storeHomeHref: variant.storeHomeHref,
          onNavigateBlog: () => {},
          onNavigateStoreHome: () => {},
        })
      );
      const heroHtml = extractFirstHeroSectionHtml(html);
      assert.ok(
        heroHtml.includes('data-testid="storefront-hero-blog-button"') &&
          heroHtml.includes('Explore Our Blog'),
        `Rendered hero <section> must contain "Explore Our Blog" button (${variant.label}, ${viewMode})`
      );
      assert.ok(
        html.includes('data-testid="storefront-desktop-blog-link"') &&
          html.includes(`href="${variant.blogListingHref}"`),
        `Desktop nav must include Blog link pointing to ${variant.blogListingHref} (${variant.label}, ${viewMode})`
      );
      assert.ok(
        html.includes('data-testid="storefront-mobile-header-blog-link"'),
        `Mobile header must include visible Blog link (${variant.label}, ${viewMode})`
      );
      const heroBtnIdx = heroHtml.indexOf('data-testid="storefront-hero-blog-button"');
      const heroBtnAttrWindow = heroHtml.slice(Math.max(0, heroBtnIdx - 140), heroBtnIdx + 200);
      assert.ok(
        heroBtnAttrWindow.includes(`href="${variant.blogListingHref}"`),
        `Hero Blog button href must match ${variant.blogListingHref} (${variant.label})`
      );
      assert.ok(
        html.includes('data-testid="storefront-footer-blog-link"'),
        `Footer must include Blog link (${variant.label}, ${viewMode})`
      );
    }
  }

  // Hero Explore Our Blog renders across split, cover, and centered hero layouts without removing existing CTAs
  const heroLayoutCases: Array<{
    name: string;
    heroLayout: 'split' | 'cover' | 'centered';
    heroImageUrl?: string;
    brandColor?: string;
  }> = [
    {
      name: 'split hero',
      heroLayout: 'split',
      heroImageUrl: 'https://images.example.com/hero.jpg',
    },
    {
      name: 'split hero with light brandColor contrast fallback',
      heroLayout: 'split',
      heroImageUrl: 'https://images.example.com/hero.jpg',
      brandColor: '#FFFFFF',
    },
    {
      name: 'cover hero',
      heroLayout: 'cover',
      heroImageUrl: 'https://images.example.com/hero.jpg',
    },
    {
      name: 'centered gradient hero',
      heroLayout: 'centered',
    },
  ];
  for (const layoutCase of heroLayoutCases) {
    const layoutHtml = renderToStaticMarkup(
      React.createElement(WebsitePreviewRenderer, {
        site: {
          ...baseSite,
          brandColor: layoutCase.brandColor || baseSite.brandColor,
          headline: 'Authentic Artisanal Craft',
          subheadline: 'Delivered nationwide across Bangladesh.',
          heroImageUrl: layoutCase.heroImageUrl,
          heroCtaText: 'Shop Now',
          secondaryCtaText: 'Learn More',
          themeSettings: {
            primaryColor: layoutCase.brandColor || '#0F766E',
            heroLayout: layoutCase.heroLayout,
          },
        },
        viewMode: 'desktop',
        isPublicView: true,
        blogListingHref: '/blog',
        storeHomeHref: '/',
      })
    );
    const heroHtml = extractFirstHeroSectionHtml(layoutHtml);
    assert.ok(
      heroHtml.includes('Authentic Artisanal Craft') &&
        heroHtml.includes('Delivered nationwide across Bangladesh.') &&
        heroHtml.includes('Shop Now') &&
        heroHtml.includes('Learn More') &&
        heroHtml.includes('data-testid="storefront-hero-blog-button"') &&
        heroHtml.includes('Explore Our Blog'),
      `${layoutCase.name} must preserve hero heading, description, existing CTAs, and render Explore Our Blog button`
    );
    if (layoutCase.brandColor === '#FFFFFF') {
      const btnIdx = heroHtml.indexOf('data-testid="storefront-hero-blog-button"');
      const openTagStart = heroHtml.lastIndexOf('<a', btnIdx);
      const closeTagEnd = heroHtml.indexOf('</a>', btnIdx);
      const btnTag = heroHtml.slice(openTagStart, closeTagEnd + 4);
      assert.ok(
        btnTag.includes('#0F172A') || btnTag.includes('rgb(15, 23, 42)') || btnTag.includes('rgb(15,23,42)'),
        `Light surface hero Blog button must fall back to dark readable text (#0F172A) when brandColor is light (#FFFFFF). Actual: ${btnTag}`
      );
    }
  }

  // 2. Blog nav & Hero CTA still appear even if homepage 'blog' section is explicitly disabled or custom sections omit sec-hero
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
      hiddenSecHtml.includes('data-testid="storefront-mobile-header-blog-link"') &&
      hiddenSecHtml.includes('data-testid="storefront-hero-blog-button"') &&
      extractFirstHeroSectionHtml(hiddenSecHtml).includes('Explore Our Blog'),
    'Header, mobile, and hero Blog CTAs must remain visible when blogConfig.enabled !== false and published posts exist, even if homepage blog block is disabled'
  );

  // 3. Stale untouched products_only blogConfig placeholder MUST unwrap when published posts exist
  const staleProductsOnlySite: Partial<SubscribedWebsite> = {
    ...baseSite,
    blogConfig: { enabled: false, title: 'Our Blog', description: '' },
    blogPosts: [publishedPost],
  };
  const staleProductsOnlyHtml = renderToStaticMarkup(
    React.createElement(WebsitePreviewRenderer, {
      site: staleProductsOnlySite,
      viewMode: 'desktop',
      isPublicView: true,
      blogListingHref: '/blog',
      storeHomeHref: '/',
    })
  );
  assert.ok(
    extractFirstHeroSectionHtml(staleProductsOnlyHtml).includes('Explore Our Blog') &&
      staleProductsOnlyHtml.includes('data-testid="storefront-hero-blog-button"'),
    'Untouched products_only blogConfig placeholder must unwrap when published posts exist'
  );

  // 4. Blog nav links & Hero CTA MUST stay hidden when Blog is explicitly disabled or zero published posts exist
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
      !disabledBlogHtml.includes('storefront-hero-blog-button') &&
      !disabledBlogHtml.includes('Explore Our Blog') &&
      !disabledBlogHtml.includes('storefront-footer-blog-link'),
    'All Blog navigation links and Hero CTA must stay hidden when blogConfig.enabled === false'
  );

  const explicitlyDisabledDefaultTitleHtml = renderToStaticMarkup(
    React.createElement(WebsitePreviewRenderer, {
      site: {
        ...baseSite,
        blogConfig: {
          enabled: false,
          explicitlyDisabled: true,
          title: 'Our Blog',
          description: '',
        },
      },
      viewMode: 'desktop',
      isPublicView: true,
      blogListingHref: '/blog',
      storeHomeHref: '/',
    })
  );
  assert.ok(
    !explicitlyDisabledDefaultTitleHtml.includes('storefront-hero-blog-button') &&
      !explicitlyDisabledDefaultTitleHtml.includes('Explore Our Blog'),
    'Explicitly disabled Blog with default title must keep Hero CTA hidden'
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
      !draftOnlyHtml.includes('storefront-hero-blog-button') &&
      !draftOnlyHtml.includes('Explore Our Blog') &&
      !draftOnlyHtml.includes('storefront-footer-blog-link'),
    'All Blog navigation links and Hero CTA must stay hidden when only draft posts exist'
  );

  const emptyPostsHtml = renderToStaticMarkup(
    React.createElement(WebsitePreviewRenderer, {
      site: {
        ...baseSite,
        blogPosts: [],
      },
      viewMode: 'desktop',
      isPublicView: true,
      blogListingHref: '/blog',
      storeHomeHref: '/',
    })
  );
  assert.ok(
    !emptyPostsHtml.includes('storefront-hero-blog-button') &&
      !emptyPostsHtml.includes('Explore Our Blog'),
    'Hero Blog CTA must stay hidden when zero posts exist'
  );

  // 5. Light & Dark theme support checks (dark themeSettings background + Tailwind dark: classes)
  const darkThemeHtml = renderToStaticMarkup(
    React.createElement(WebsitePreviewRenderer, {
      site: {
        ...baseSite,
        heroImageUrl: 'https://images.example.com/hero.jpg',
        themeSettings: {
          primaryColor: '#38BDF8',
          backgroundColor: '#0F172A',
          surfaceColor: '#1E293B',
          textColor: '#F8FAFC',
          heroLayout: 'split',
        },
      },
      viewMode: 'desktop',
      isPublicView: true,
      blogListingHref: '/blog',
      storeHomeHref: '/',
    })
  );
  assert.ok(
    darkThemeHtml.includes('dark:bg-slate-900/95') &&
      darkThemeHtml.includes('dark:hover:text-white') &&
      darkThemeHtml.includes('dark font-sans') &&
      darkThemeHtml.includes('storefront-hero-blog-button') &&
      darkThemeHtml.includes('bg-slate-900/85 hover:bg-slate-800 text-white'),
    'Dark storefront themes must apply dark mode class, high-contrast header/nav styling, and readable dark hero Blog CTA'
  );

  // Mobile drawer Blog link check in source + mobile preview mode check
  const rendererSrc = readText('src/components/website/WebsitePreviewRenderer.tsx');
  assert.ok(
    rendererSrc.includes('data-testid="storefront-mobile-menu-blog-link"') &&
      rendererSrc.includes('href={resolvedBlogHref}'),
    'Mobile drawer menu must include Blog link with resolved tenant href'
  );

  // 6. Custom domain host classification safety checks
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

  // 7. End-to-end /api/resolve-tenant -> normalizeResolvedPublicSitePayload -> WebsitePreviewRenderer test
  // Reproduces the exact live runtime bug: site created with Products Only has stale { enabled: false, title: 'Our Blog', description: '' }
  // while merchant has since published a post in website_blog_posts
  const origEnv = { ...process.env };
  const origFetch = globalThis.fetch;
  try {
    process.env.VITE_SUPABASE_URL = 'https://umiheyukaddfaupsyooh.supabase.co';
    process.env.VITE_SUPABASE_ANON_KEY = 'anon-key-test';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-test';

    let blogConfigMode: 'stale_products_only' | 'explicit_disabled' = 'stale_products_only';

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
        const storedBlogConfig =
          blogConfigMode === 'stale_products_only'
            ? { enabled: false, title: 'Our Blog', description: '' }
            : { enabled: false, explicitlyDisabled: true, title: 'Our Blog', description: '' };
        return new Response(
          JSON.stringify([
            {
              id: '22222222-2222-4222-8222-222222222222',
              subdomain: 'dhakakicks',
              business_name: 'Dhaka Kicks',
              status: 'active',
              payment_status: 'paid',
              deployment_status: 'live',
              current_period_end: '2099-01-01T00:00:00Z',
              config: {
                customDomain: 'dhakakicks.com',
                blogConfig: storedBlogConfig,
                socialLinks: {
                  __storefrontMeta: {
                    blogConfig: storedBlogConfig,
                  },
                },
              },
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

    // 7a. Stale products_only config + published DB post -> resolves enabled: true and renders hero button
    blogConfigMode = 'stale_products_only';
    const customDomainRes = await invokeHandler({
      method: 'GET',
      url: '/api/resolve-tenant',
      headers: { host: 'dhakakicks.com' },
    });
    assert.equal(customDomainRes.statusCode, 200);
    assert.equal(customDomainRes.body?.found, true);
    assert.equal(customDomainRes.body?.subdomain, 'dhakakicks');
    assert.equal(customDomainRes.body?.site?.blogPosts?.length, 1);
    assert.equal(customDomainRes.body?.site?.blogConfig?.enabled, true);

    const normalizedSite = normalizeResolvedPublicSitePayload(customDomainRes.body.site);
    assert.equal(normalizedSite.blogConfig?.enabled, true);
    const liveRenderedHtml = renderToStaticMarkup(
      React.createElement(WebsitePreviewRenderer, {
        site: normalizedSite as SubscribedWebsite,
        viewMode: 'desktop',
        isPublicView: true,
        blogListingHref: '/blog',
        storeHomeHref: '/',
      })
    );
    const liveHeroHtml = extractFirstHeroSectionHtml(liveRenderedHtml);
    assert.ok(
      liveHeroHtml.includes('data-testid="storefront-hero-blog-button"') &&
        liveHeroHtml.includes('Explore Our Blog'),
      'End-to-end resolved storefront hero HTML must contain Explore Our Blog when stale products_only site publishes posts'
    );

    // 7b. Explicitly disabled blog -> resolves enabled: false and keeps hero button hidden
    blogConfigMode = 'explicit_disabled';
    const disabledRes = await invokeHandler({
      method: 'GET',
      url: '/api/resolve-tenant?subdomain=dhakakicks',
    });
    assert.equal(disabledRes.statusCode, 200);
    assert.equal(disabledRes.body?.site?.blogConfig?.enabled, false);
    const normalizedDisabled = normalizeResolvedPublicSitePayload(disabledRes.body.site);
    const disabledRenderedHtml = renderToStaticMarkup(
      React.createElement(WebsitePreviewRenderer, {
        site: normalizedDisabled as SubscribedWebsite,
        viewMode: 'desktop',
        isPublicView: true,
        blogListingHref: '/blog',
        storeHomeHref: '/',
      })
    );
    assert.ok(
      !disabledRenderedHtml.includes('storefront-hero-blog-button') &&
        !disabledRenderedHtml.includes('Explore Our Blog'),
      'Explicitly disabled Blog via API must keep hero Explore Our Blog button hidden'
    );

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

  console.log('ALL STOREFRONT BLOG NAVIGATION & HERO CTA REGRESSION TESTS PASSED (8/8)');
}

runTests().catch((err) => {
  console.error('Storefront Blog navigation test failed:', err);
  process.exit(1);
});
