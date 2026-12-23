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
import { buildOrganizationSchema, buildPageJsonLdGraph } from '../src/seo/schemaBuilders.ts';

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
