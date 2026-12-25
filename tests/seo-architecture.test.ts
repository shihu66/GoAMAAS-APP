import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import {
  APP_ORIGIN,
  COMPANY_INFO,
  CORE_MARKETING_SEO,
  OG_IMAGE_ALT_BY_LANG,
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
import { TRANSLATIONS } from '../src/data/translations.ts';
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

test('Phase 3 SEO: Bangladesh umbrella positioning, BN NFC normalization, localized schema & alt text, contextual internal links, and prerendered homepage HTML', () => {
  // 1. Homepage metadata reflects Bangladesh umbrella positioning while preserving length caps and uniqueness
  const homeEn = CORE_MARKETING_SEO['/'].en;
  const homeBn = CORE_MARKETING_SEO['/'].bn;
  assert.ok(homeEn.title.length >= 30 && homeEn.title.length <= 65);
  assert.ok(homeEn.description.length >= 90 && homeEn.description.length <= 165);
  assert.ok(homeBn.title.length >= 30 && homeBn.title.length <= 65);
  assert.ok(homeBn.description.length >= 90 && homeBn.description.length <= 165);
  assert.match(homeEn.title, /Bangladesh/);
  assert.match(homeEn.description, /Bangladesh/i);
  assert.match(homeEn.description, /ecommerce/i);
  assert.match(homeEn.description, /৳600/);
  assert.match(homeBn.title, /বাংলাদেশের/);
  assert.match(homeBn.description, /বাংলাদেশে/);
  assert.match(homeBn.description, /ই-কমার্স/);
  assert.match(homeBn.description, /৳৬০০/);

  // Ensure uniqueness across ALL EN and BN titles/descriptions
  const allTitlesBn = new Set<string>();
  const allDescsEn = new Set<string>();
  const allDescsBn = new Set<string>();
  for (const v of Object.values(CORE_MARKETING_SEO)) {
    assert.ok(!allTitlesBn.has(v.bn.title), `Duplicate BN title: ${v.bn.title}`);
    assert.ok(!allDescsEn.has(v.en.description), `Duplicate EN desc: ${v.en.description}`);
    assert.ok(!allDescsBn.has(v.bn.description), `Duplicate BN desc: ${v.bn.description}`);
    allTitlesBn.add(v.bn.title);
    allDescsEn.add(v.en.description);
    allDescsBn.add(v.bn.description);
  }
  for (const p of SAAS_LANDING_PAGES) {
    assert.ok(!allTitlesBn.has(p.bn.seoTitle), `Duplicate BN title: ${p.bn.seoTitle}`);
    assert.ok(!allDescsEn.has(p.en.seoDescription), `Duplicate EN desc: ${p.en.seoDescription}`);
    assert.ok(!allDescsBn.has(p.bn.seoDescription), `Duplicate BN desc: ${p.bn.seoDescription}`);
    allTitlesBn.add(p.bn.seoTitle);
    allDescsEn.add(p.en.seoDescription);
    allDescsBn.add(p.bn.seoDescription);
  }

  // Dedicated landing pages keep their distinct targeting intact
  const wbPage = SAAS_LANDING_PAGES.find((p) => p.slug === '/website-builder');
  const ecomPage = SAAS_LANDING_PAGES.find((p) => p.slug === '/ecommerce-website-builder');
  const bmpPage = SAAS_LANDING_PAGES.find((p) => p.slug === '/business-management-platform');
  assert.equal(wbPage?.en.seoTitle, 'Visual Website Builder for Small Business — GoAMAAS');
  assert.equal(ecomPage?.en.seoTitle, 'Ecommerce Website Builder with COD & bKash — GoAMAAS');
  assert.equal(bmpPage?.en.seoTitle, 'Free Business Management Dashboard (৳0) — GoAMAAS');

  // 2. Unicode NFC normalization on BN SEO strings and TRANSLATIONS.bn.home
  function assertAllNfc(value: unknown, label: string): void {
    if (typeof value === 'string') {
      assert.equal(value, value.normalize('NFC'), `Non-NFC string at ${label}`);
    } else if (Array.isArray(value)) {
      value.forEach((item, idx) => assertAllNfc(item, `${label}[${idx}]`));
    } else if (value && typeof value === 'object') {
      for (const [k, v] of Object.entries(value)) {
        assertAllNfc(v, `${label}.${k}`);
      }
    }
  }
  assertAllNfc(homeBn, 'CORE_MARKETING_SEO["/"].bn');
  assertAllNfc(OG_IMAGE_ALT_BY_LANG.bn, 'OG_IMAGE_ALT_BY_LANG.bn');
  assertAllNfc(TRANSLATIONS.bn.home, 'TRANSLATIONS.bn.home');

  // 3. Localized SoftwareApplication schema & areaServed
  const swEn = buildSoftwareApplicationSchema('en');
  const swBn = buildSoftwareApplicationSchema('bn');
  assert.deepEqual(swEn.areaServed, ['BD', 'Worldwide']);
  assert.deepEqual(swBn.areaServed, ['BD', 'Worldwide']);
  assert.equal(swEn.inLanguage, 'en');
  assert.equal(swBn.inLanguage, 'bn');
  assert.ok(Array.isArray(swEn.featureList) && swEn.featureList.length === 14);
  assert.ok(Array.isArray(swBn.featureList) && swBn.featureList.length === 14);
  assert.notEqual(swEn.description, swBn.description);
  assert.match(String(swBn.description), /[\u0980-\u09FF]/, 'BN SoftwareApplication description must be localized');
  assertAllNfc(swBn, 'SoftwareApplication(bn)');
  const bnGraph = buildPageJsonLdGraph([], 'bn')['@graph'] as Array<Record<string, unknown>>;
  const bnSwInGraph = bnGraph.find((n) => n['@type'] === 'SoftwareApplication');
  assert.equal(bnSwInGraph?.inLanguage, 'bn');

  // 4. Contextual internal links to all 5 SaaS landing pages in EN & BN home data + HomePage.tsx
  const requiredSolutionPaths = [
    '/website-builder',
    '/ecommerce-website-builder',
    '/business-management-platform',
    '/landing-page-builder',
    '/ai-automation',
  ];
  for (const lang of ['en', 'bn'] as const) {
    const paths = TRANSLATIONS[lang].home.featureShowcase.solutionLinks.map((x) => x.path);
    for (const req of requiredSolutionPaths) {
      assert.ok(paths.includes(req as any), `Missing ${req} in ${lang} home solutionLinks`);
    }
  }
  const homePageSrc = fs.readFileSync(path.resolve('src/pages/public/HomePage.tsx'), 'utf8');
  assert.match(homePageSrc, /buildPageJsonLdGraph\([\s\S]*,\s*lang\s*\)/);
  assert.match(homePageSrc, /h\.featureShowcase\.solutionLinks\.map/);
  assert.match(homePageSrc, /localizedPath\(item\.path,\s*lang\)/);

  // 5. LanguageContext localizes default og:image:alt / twitter:image:alt and #software JSON-LD
  const langCtxSrc = fs.readFileSync(path.resolve('src/context/LanguageContext.tsx'), 'utf8');
  assert.match(langCtxSrc, /OG_IMAGE_ALT_BY_LANG\[pathLang\]/);
  assert.match(langCtxSrc, /buildSoftwareApplicationSchema\('bn'\)/);

  // 6. Verify prerendered dist/ output when present
  const distEnHome = path.resolve('dist/index.html');
  const distBnHome = path.resolve('dist/bn/index.html');
  const dist404 = path.resolve('dist/404.html');
  if (fs.existsSync(distEnHome) && fs.existsSync(distBnHome) && fs.existsSync(dist404)) {
    const enHtml = fs.readFileSync(distEnHome, 'utf8');
    const bnHtml = fs.readFileSync(distBnHome, 'utf8');
    const notFoundHtml = fs.readFileSync(dist404, 'utf8');

    // Canonical & hreflang intact
    assert.match(enHtml, /<link rel="canonical" href="https:\/\/www\.amaas\.xyz\/" \/>/);
    assert.match(bnHtml, /<link rel="canonical" href="https:\/\/www\.amaas\.xyz\/bn\/" \/>/);
    assert.match(enHtml, /hreflang="bn" href="https:\/\/www\.amaas\.xyz\/bn\/"/);
    assert.match(bnHtml, /hreflang="en" href="https:\/\/www\.amaas\.xyz\/"/);

    // Localized og:image:alt & twitter:image:alt (HTML-escaped attributes)
    const escAttr = (s: string) => s.replace(/&/g, '&amp;');
    assert.ok(enHtml.includes(`property="og:image:alt" content="${escAttr(OG_IMAGE_ALT_BY_LANG.en)}"`));
    assert.ok(bnHtml.includes(`property="og:image:alt" content="${escAttr(OG_IMAGE_ALT_BY_LANG.bn)}"`));
    assert.ok(bnHtml.includes(`name="twitter:image:alt" content="${escAttr(OG_IMAGE_ALT_BY_LANG.bn)}"`));

    // Pre-hydration <main> contains key value propositions & all 5 contextual links
    const enMain = enHtml.match(/<main>([\s\S]*?)<\/main>/)?.[1] || '';
    const bnMain = bnHtml.match(/<main>([\s\S]*?)<\/main>/)?.[1] || '';
    assert.ok(enMain.includes(TRANSLATIONS.en.home.valueProp.title));
    assert.ok(enMain.includes(TRANSLATIONS.en.home.pricing.title));
    assert.ok(bnMain.includes(TRANSLATIONS.bn.home.valueProp.title));
    assert.ok(bnMain.includes(TRANSLATIONS.bn.home.pricing.title));
    for (const p of requiredSolutionPaths) {
      assert.ok(enMain.includes(`href="${p}"`), `EN prerendered <main> missing link ${p}`);
      assert.ok(bnMain.includes(`href="/bn${p}"`), `BN prerendered <main> missing link /bn${p}`);
    }

    // Localized JSON-LD in dist/bn/index.html
    const bnJsonLdMatch = bnHtml.match(
      /<script id="goamaas-jsonld" type="application\/ld\+json">([\s\S]*?)<\/script>/
    );
    assert.ok(bnJsonLdMatch, 'Missing JSON-LD in dist/bn/index.html');
    const bnJsonLd = JSON.parse(bnJsonLdMatch[1]);
    const bnSw = (bnJsonLd['@graph'] as Array<Record<string, unknown>>).find(
      (n) => n['@type'] === 'SoftwareApplication'
    );
    assert.equal(bnSw?.inLanguage, 'bn');
    assert.deepEqual(bnSw?.areaServed, ['BD', 'Worldwide']);

    // 404.html protections remain intact
    assert.match(notFoundHtml, /content="noindex, follow"/);
    assert.doesNotMatch(notFoundHtml, /rel="canonical"/);
    assert.doesNotMatch(notFoundHtml, /hreflang="/);
    assert.doesNotMatch(notFoundHtml, /property="og:url"/);
    assert.doesNotMatch(notFoundHtml, /id="goamaas-jsonld"/);
  }
});
