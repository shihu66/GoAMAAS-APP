import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import {
  APP_ORIGIN,
  COMPANY_INFO,
  CORE_MARKETING_SEO,
  OG_IMAGE_URL,
  SITE_ORIGIN,
  getCanonicalUrl,
  getHreflangLinks,
  getTenantCanonicalUrl,
  isAppHost,
  isPrivatePath,
  localizedPath,
  stripLanguagePrefix,
} from '../src/seo/seoConfig.ts';
import { SAAS_LANDING_PAGES } from '../src/seo/landingPagesData.ts';
import { LEGAL_PAGES } from '../src/seo/legalPagesData.ts';
import { GOAMAAS_BLOG_POSTS } from '../src/seo/blogPosts.ts';
import {
  buildOrganizationSchema,
  buildPageJsonLdGraph,
  buildSoftwareApplicationSchema,
} from '../src/seo/schemaBuilders.ts';

test('SEO config enforces www.amaas.xyz canonical and isolates app.amaas.xyz', () => {
  assert.equal(SITE_ORIGIN, 'https://www.amaas.xyz');
  assert.equal(APP_ORIGIN, 'https://app.amaas.xyz');
  assert.equal(OG_IMAGE_URL, 'https://www.amaas.xyz/og-banner.png');
  assert.equal(COMPANY_INFO.sameAs.length, 0, 'Unverified social URLs must not be fabricated in sameAs');

  assert.equal(getCanonicalUrl('/'), 'https://www.amaas.xyz/');
  assert.equal(getCanonicalUrl('/pricing/'), 'https://www.amaas.xyz/pricing');
  assert.equal(getCanonicalUrl('/bn'), 'https://www.amaas.xyz/bn/');
  assert.equal(getCanonicalUrl('/bn/pricing/'), 'https://www.amaas.xyz/bn/pricing');
  assert.equal(
    getCanonicalUrl('/dashboard', { hostname: 'app.amaas.xyz' }),
    'https://app.amaas.xyz/dashboard'
  );
  assert.equal(isAppHost('app.amaas.xyz'), true);
  assert.equal(isAppHost('www.amaas.xyz'), false);
});

test('Bilingual path helpers and reciprocal hreflang links match EN and /bn/', () => {
  assert.deepEqual(stripLanguagePrefix('/bn/'), { lang: 'bn', basePath: '/' });
  assert.deepEqual(stripLanguagePrefix('/bn/pricing'), { lang: 'bn', basePath: '/pricing' });
  assert.deepEqual(stripLanguagePrefix('/website-builder'), {
    lang: 'en',
    basePath: '/website-builder',
  });
  assert.equal(localizedPath('/', 'bn'), '/bn/');
  assert.equal(localizedPath('/pricing', 'bn'), '/bn/pricing');
  assert.equal(localizedPath('/bn/pricing', 'en'), '/pricing');

  const hreflang = getHreflangLinks('/pricing');
  assert.deepEqual(hreflang, [
    { hreflang: 'en', href: 'https://www.amaas.xyz/pricing' },
    { hreflang: 'bn', href: 'https://www.amaas.xyz/bn/pricing' },
    { hreflang: 'x-default', href: 'https://www.amaas.xyz/pricing' },
  ]);
});

test('Private routes and tenant canonical URLs are resolved accurately', () => {
  for (const p of [
    '/admin',
    '/admin/erasure',
    '/dashboard',
    '/dashboard/orders',
    '/onboarding',
    '/login',
    '/register',
    '/forgot-password',
    '/reset-password',
    '/auth/callback',
    '/api/resolve-tenant',
  ]) {
    assert.equal(isPrivatePath(p), true, `${p} must be classified as private/noindex`);
  }
  for (const p of ['/', '/bn/', '/pricing', '/website-builder', '/blog', '/privacy']) {
    assert.equal(isPrivatePath(p), false, `${p} must stay public/indexable`);
  }

  assert.equal(
    getTenantCanonicalUrl({ subdomain: 'myshop', subPath: '/blog/hello' }),
    'https://myshop.amaas.xyz/blog/hello'
  );
  assert.equal(
    getTenantCanonicalUrl({ subdomain: 'myshop', customDomain: 'https://shop.example.com/', subPath: '/' }),
    'https://shop.example.com/'
  );
});

test('Public assets contain no internal SQL/CSV/aistudio artifacts and include raster OG PNG', () => {
  assert.equal(fs.existsSync(path.resolve('public/assets/aistudio')), false);
  assert.equal(fs.existsSync(path.resolve('public/og-banner.png')), true);
  const robots = fs.readFileSync(path.resolve('public/robots.txt'), 'utf8');
  assert.match(robots, /Sitemap:\s*https:\/\/www\.amaas\.xyz\/sitemap\.xml/);
  assert.match(robots, /Disallow:\s*\/admin\b/);
  assert.match(robots, /Disallow:\s*\/api\//);
  assert.match(robots, /Disallow:\s*\/assets\/aistudio\//);
  // Ensure robots.txt does NOT block routes that rely on X-Robots-Tag: noindex or 301 redirects
  assert.doesNotMatch(robots, /^Disallow:\s*\/dashboard/m);
  assert.doesNotMatch(robots, /^Disallow:\s*\/onboarding/m);
  assert.doesNotMatch(robots, /^Disallow:\s*\/auth\//m);
  assert.doesNotMatch(robots, /^Disallow:\s*\/login/m);
  assert.doesNotMatch(robots, /^Disallow:\s*\/register/m);
  assert.doesNotMatch(robots, /^Disallow:\s*\/sites?\//m);

  function walk(dir: string) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        assert.notEqual(entry.name.toLowerCase(), 'aistudio');
        walk(full);
      } else {
        assert.doesNotMatch(entry.name, /\.(sql|csv|pem|key)$/i, `Forbidden public file: ${full}`);
      }
    }
  }
  walk(path.resolve('public'));
});

test('vercel.json enforces canonical redirects, app host isolation, and X-Robots-Tag noindex headers', () => {
  const cfg = JSON.parse(fs.readFileSync(path.resolve('vercel.json'), 'utf8'));
  const hasNonWwwRedirect = cfg.redirects?.some(
    (r: any) =>
      r.permanent === true &&
      r.destination === 'https://www.amaas.xyz/:path*' &&
      r.has?.some((h: any) => h.type === 'host' && h.value === 'amaas.xyz')
  );
  assert.equal(hasNonWwwRedirect, true, 'Missing 301 non-www -> www redirect');

  const appRedirect = cfg.redirects?.some((r: any) =>
    r.has?.some((h: any) => h.type === 'host' && h.value === 'app.amaas.xyz')
  );
  assert.equal(appRedirect, false, 'app.amaas.xyz must never redirect to marketing site');

  const requiredNoindexSources = [
    '/admin',
    '/admin/(.*)',
    '/dashboard',
    '/dashboard/(.*)',
    '/onboarding',
    '/login',
    '/register',
    '/forgot-password',
    '/reset-password',
    '/auth/(.*)',
    '/api/(.*)',
  ];
  for (const src of requiredNoindexSources) {
    const entry = cfg.headers?.find((h: any) => h.source === src);
    const robotsHdr = entry?.headers?.find((x: any) => x.key === 'X-Robots-Tag');
    assert.ok(robotsHdr?.value?.includes('noindex'), `Missing X-Robots-Tag noindex on ${src}`);
  }
});

test('All metadata titles, descriptions, landing pages, legal pages, and blog posts are unique and accurate', () => {
  assert.equal(SAAS_LANDING_PAGES.length, 6);
  assert.equal(
    SAAS_LANDING_PAGES.some((p) => p.slug.includes('seo-service')),
    false,
    'Must not include unsupported standalone SEO services SaaS page'
  );
  assert.equal(LEGAL_PAGES.length, 3);
  assert.ok(GOAMAAS_BLOG_POSTS.length >= 4);

  const titlesEn = new Set<string>();
  const allEntries: Array<{ title: string; desc: string; label: string }> = [];

  for (const [k, v] of Object.entries(CORE_MARKETING_SEO)) {
    allEntries.push({ title: v.en.title, desc: v.en.description, label: `EN ${k}` });
    allEntries.push({ title: v.bn.title, desc: v.bn.description, label: `BN ${k}` });
    titlesEn.add(v.en.title);
  }
  for (const p of SAAS_LANDING_PAGES) {
    allEntries.push({ title: p.en.seoTitle, desc: p.en.seoDescription, label: `EN ${p.slug}` });
    allEntries.push({ title: p.bn.seoTitle, desc: p.bn.seoDescription, label: `BN ${p.slug}` });
    assert.ok(!titlesEn.has(p.en.seoTitle), `Duplicate title: ${p.en.seoTitle}`);
    titlesEn.add(p.en.seoTitle);
  }
  for (const p of LEGAL_PAGES) {
    allEntries.push({ title: p.en.seoTitle, desc: p.en.seoDescription, label: `EN ${p.slug}` });
    assert.match(p.en.reviewNoticeTitle, /review|approval/i);
  }
  for (const b of GOAMAAS_BLOG_POSTS) {
    assert.equal(b.authorName, 'AMAAS Technologies Team');
    allEntries.push({ title: b.en.seoTitle, desc: b.en.seoDescription, label: `EN blog ${b.slug}` });
  }

  for (const item of allEntries) {
    assert.ok(item.title.length >= 30 && item.title.length <= 65, `${item.label} title len=${item.title.length}`);
    assert.ok(item.desc.length >= 90 && item.desc.length <= 165, `${item.label} desc len=${item.desc.length}`);
  }

  const org = buildOrganizationSchema();
  assert.equal(org.sameAs, undefined, 'Organization schema must omit empty/unverified sameAs');
  const graph = buildPageJsonLdGraph();
  assert.ok(Array.isArray(graph['@graph']) && (graph['@graph'] as unknown[]).length >= 3);
});

test('Phase 2 SEO: localized public links, AuthCallback noindex, admin PWA title parity, featureList, and soft-404 rewrite isolation', () => {
  // 1. Public marketing pages must not hardcode English-only internal public route strings
  const publicPages = [
    'src/pages/public/HomePage.tsx',
    'src/pages/public/FeaturesPage.tsx',
    'src/pages/public/SolutionsPage.tsx',
    'src/pages/public/AboutPage.tsx',
  ];
  const publicPaths = [
    '/create-website',
    '/features',
    '/solutions',
    '/pricing',
    '/about',
    '/contact',
    '/blog',
  ];
  for (const rel of publicPages) {
    const src = fs.readFileSync(path.resolve(rel), 'utf8');
    for (const p of publicPaths) {
      assert.equal(
        src.includes(`to="${p}"`),
        false,
        `${rel} still contains hardcoded English internal link to="${p}"`
      );
    }
    assert.ok(src.includes('localizedPath('), `${rel} must use localizedPath`);
  }

  // 2. AuthCallbackPage applies explicit noindex, nofollow, noarchive via usePageSeo
  const authCallbackSrc = fs.readFileSync(
    path.resolve('src/pages/auth/AuthCallbackPage.tsx'),
    'utf8'
  );
  assert.match(authCallbackSrc, /usePageSeo\([\s\S]*noindex,\s*nofollow,\s*noarchive[\s\S]*skipHreflang:\s*true/);

  // 3. useAdminPWA fallback title aligns with canonical homepage SEO title
  const adminPwaSrc = fs.readFileSync(path.resolve('src/hooks/useAdminPWA.ts'), 'utf8');
  assert.match(adminPwaSrc, /CORE_MARKETING_SEO\['\/'\]\.en\.title/);
  assert.equal(
    adminPwaSrc.includes('GoAMAAS — All-in-One Business Growth Platform'),
    false,
    'Outdated fallback document title must not remain in useAdminPWA.ts'
  );

  // 4. SoftwareApplication schema exposes accurate implemented featureList
  const sw = buildSoftwareApplicationSchema();
  assert.ok(Array.isArray(sw.featureList) && (sw.featureList as unknown[]).length >= 8);
  assert.equal(
    COMPANY_INFO.logoUrl,
    'https://www.amaas.xyz/favicon.svg',
    'Must not substitute admin-only shield PNG as the public Organization logo'
  );

  // 5. vercel.json prevents soft-404 catch-all on www.amaas.xyz, amaas.xyz, and app.amaas.xyz
  const cfg = JSON.parse(fs.readFileSync(path.resolve('vercel.json'), 'utf8'));
  const rewrites: Array<any> = cfg.rewrites || [];
  const unconditionalCatchAll = rewrites.find(
    (r) =>
      typeof r.source === 'string' &&
      r.source.startsWith('/((?!') &&
      !Array.isArray(r.missing)
  );
  assert.equal(
    unconditionalCatchAll,
    undefined,
    'vercel.json must not have an unconditional catch-all SPA rewrite causing soft-404s on www/app hosts'
  );

  const tenantFallback = rewrites.find(
    (r) =>
      typeof r.source === 'string' &&
      r.source.startsWith('/((?!') &&
      Array.isArray(r.missing)
  );
  assert.ok(tenantFallback, 'Missing host-isolated tenant/custom-domain fallback rewrite');
  for (const host of ['www.amaas.xyz', 'amaas.xyz', 'app.amaas.xyz']) {
    assert.ok(
      tenantFallback.missing.some((m: any) => m.type === 'host' && m.value === host),
      `Tenant fallback rewrite must exclude ${host}`
    );
  }

  // Verify trailing-slash auth X-Robots-Tag headers are present
  const headerEntries: Array<any> = cfg.headers || [];
  for (const authSlash of ['/login/', '/register/', '/forgot-password/', '/reset-password/']) {
    const hdr = headerEntries.find((h) => h.source === authSlash);
    const robotsHdr = hdr?.headers?.find((x: any) => x.key === 'X-Robots-Tag');
    assert.ok(
      robotsHdr?.value?.includes('noindex'),
      `Missing X-Robots-Tag noindex header on ${authSlash}`
    );
  }

  // Verify redundant /api/(.*) -> /api/$1 self-rewrite is removed while api/ remains excluded
  assert.equal(
    rewrites.some((r) => r.source === '/api/(.*)' && r.destination === '/api/$1'),
    false,
    'Redundant /api/(.*) -> /api/$1 self-rewrite should be removed'
  );
  assert.ok(
    tenantFallback.source.includes('api/'),
    'Negative-lookahead fallback must preserve api/ exclusion'
  );

  // Verify both /s/:subdomain rewrites exclude www.amaas.xyz while remaining active for other hosts
  for (const tenantPathRule of ['/s/:subdomain', '/s/:subdomain/(.*)']) {
    const rule = rewrites.find((r) => r.source === tenantPathRule);
    assert.ok(rule, `Missing explicit rewrite for ${tenantPathRule}`);
    assert.ok(
      Array.isArray(rule.missing) &&
        rule.missing.some((m: any) => m.type === 'host' && m.value === 'www.amaas.xyz'),
      `${tenantPathRule} rewrite must exclude www.amaas.xyz`
    );
    assert.equal(
      rule.missing.some((m: any) => m.type === 'host' && m.value === 'app.amaas.xyz'),
      false,
      `${tenantPathRule} rewrite must keep working on app.amaas.xyz`
    );
  }

  for (const requiredRewrite of [
    '/login',
    '/login/',
    '/register',
    '/register/',
    '/forgot-password',
    '/forgot-password/',
    '/reset-password',
    '/reset-password/',
    '/auth/(.*)',
    '/onboarding',
    '/onboarding/(.*)',
    '/dashboard',
    '/dashboard/(.*)',
    '/admin',
    '/admin/(.*)',
  ]) {
    assert.ok(
      rewrites.some((r) => r.source === requiredRewrite),
      `Missing explicit rewrite for ${requiredRewrite}`
    );
  }

  // Verify prerender script sets 404-specific OG/Twitter tags and strips og:url
  const prerenderSrc = fs.readFileSync(path.resolve('scripts/prerender-seo.ts'), 'utf8');
  assert.match(prerenderSrc, /og:title/);
  assert.match(prerenderSrc, /og:description/);
  assert.match(prerenderSrc, /twitter:title/);
  assert.match(prerenderSrc, /twitter:description/);
  assert.match(prerenderSrc, /<meta property="og:url"/);
});
