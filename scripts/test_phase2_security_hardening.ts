import assert from 'node:assert/strict';
import fs from 'node:fs';
import { EventEmitter } from 'node:events';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { PGlite } from '@electric-sql/pglite';
import resolveTenantHandler from '../api/resolve-tenant';
import verifyPricingHandler from '../api/verify-pricing';
import { CustomerOrderTracker } from '../src/components/website/CustomerOrderTracker';
import {
  sanitizeEmailHref,
  sanitizeImageUrl,
  sanitizePhoneHref,
  validateImageFileBinaryAndExtension,
} from '../src/lib/security';
import { compressImageFileToCompactDataUrl } from '../src/lib/supabase';
import type { Order } from '../src/types';

function createMockReq(opts: {
  method?: string;
  url?: string;
  headers?: Record<string, string | string[]>;
  body?: unknown;
}) {
  const req = new EventEmitter() as any;
  req.method = opts.method || 'GET';
  req.url = opts.url ?? '/';
  req.headers = Object.fromEntries(
    Object.entries(opts.headers || {}).map(([k, v]) => [k.toLowerCase(), v])
  );
  req.socket = { remoteAddress: '203.0.113.55' };
  if (opts.body !== undefined) req.body = opts.body;
  return req;
}

function createMockRes() {
  let statusCode = 200;
  const headers: Record<string, string> = {};
  let body = '';
  const res: any = {
    get statusCode() {
      return statusCode;
    },
    set statusCode(code: number) {
      statusCode = code;
    },
    setHeader(k: string, v: string) {
      headers[k.toLowerCase()] = String(v);
    },
    getHeader(k: string) {
      return headers[k.toLowerCase()];
    },
    end(chunk?: string) {
      if (chunk) body += chunk;
    },
  };
  return {
    res,
    get status() {
      return statusCode;
    },
    get headers() {
      return headers;
    },
    get text() {
      return body;
    },
    json() {
      return body ? JSON.parse(body) : null;
    },
  };
}

function resolveEffectiveVercelHeaders(vercelConfig: any, pathname: string): Record<string, string[]> {
  const effective: Record<string, string[]> = {};
  for (const rule of vercelConfig.headers || []) {
    const src = String(rule.source || '');
    const regexStr = '^' + src.replace(/\(\.\*\)/g, '.*') + '$';
    const re = new RegExp(regexStr);
    if (re.test(pathname)) {
      for (const h of rule.headers || []) {
        const key = String(h.key || '').toLowerCase();
        // Vercel replaces same-named header values from earlier matching rules
        effective[key] = [String(h.value || '')];
      }
    }
  }
  return effective;
}

async function testTask1SvgAndUploadSecurity() {
  console.log('\n[1/5] Testing SVG & Image Upload Security (Frontend + Canonical SQL + Migration Draft)...');

  // 1a. Reject SVG MIME + .svg extension
  const svgMime = new File(['<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"></svg>'], 'logo.svg', {
    type: 'image/svg+xml',
  });
  assert.equal((await validateImageFileBinaryAndExtension(svgMime)).ok, false, 'Should block .svg MIME');

  // 1b. Reject disguised SVG in .png
  const svgAsPng = new File(['<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"></svg>'], 'evil.png', {
    type: 'image/png',
  });
  assert.equal((await validateImageFileBinaryAndExtension(svgAsPng)).ok, false, 'Should block SVG inside .png');

  // 1c. Reject comment-padded SVG inside .jpg
  const commentSvg = new File(['<!-- innocent comment padding -->\n<svg onload=alert(1)></svg>'], 'evil.jpg', {
    type: 'image/jpeg',
  });
  assert.equal((await validateImageFileBinaryAndExtension(commentSvg)).ok, false, 'Should block comment-padded SVG');

  // 1d. Reject missing extension and HTML disguise
  const noExt = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])], 'payload', {
    type: 'image/png',
  });
  assert.equal((await validateImageFileBinaryAndExtension(noExt)).ok, false, 'Should reject missing extension');

  const htmlAsWebp = new File(['<!DOCTYPE html><script>alert(1)</script>'], 'x.webp', { type: 'image/webp' });
  assert.equal((await validateImageFileBinaryAndExtension(htmlAsWebp)).ok, false, 'Should block HTML inside .webp');

  // 1e. Allow valid PNG, JPEG, GIF, WebP magic bytes
  const validPng = new File(
    [new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00])],
    'logo.png',
    { type: 'image/png' }
  );
  assert.equal((await validateImageFileBinaryAndExtension(validPng)).ok, true, 'Should allow real PNG');

  const validJpg = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10])], 'photo.jpg', {
    type: 'image/jpeg',
  });
  assert.equal((await validateImageFileBinaryAndExtension(validJpg)).ok, true, 'Should allow real JPEG');

  const validWebp = new File(
    [new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50])],
    'hero.webp',
    { type: 'image/webp' }
  );
  assert.equal((await validateImageFileBinaryAndExtension(validWebp)).ok, true, 'Should allow real WebP');

  // 1f. compressImageFileToCompactDataUrl must reject SVG before returning data URI
  let compactRejected = false;
  try {
    await compressImageFileToCompactDataUrl(svgAsPng);
  } catch {
    compactRejected = true;
  }
  assert.equal(compactRejected, true, 'compressImageFileToCompactDataUrl must throw on SVG/spoofed file');

  // 1g. Verify GuidedWebsiteWizard.tsx & BlogPage.tsx accept filters and sanitization
  const wizardSrc = fs.readFileSync('src/components/onboarding/GuidedWebsiteWizard.tsx', 'utf8');
  assert.equal(wizardSrc.includes('accept="image/*"'), false, 'GuidedWebsiteWizard must not use accept="image/*"');
  assert.equal(wizardSrc.includes('sanitizeImageUrl'), true, 'GuidedWebsiteWizard must sanitize image URLs');
  const blogSrc = fs.readFileSync('src/pages/dashboard/BlogPage.tsx', 'utf8');
  assert.equal(blogSrc.includes('accept="image/*"'), false, 'BlogPage must not use accept="image/*"');
  assert.equal(blogSrc.includes('sanitizeImageUrl'), true, 'BlogPage must sanitize coverImageUrl');

  // 1h. Verify canonical schema.sql AND additive migration draft in PGlite
  const migrationPath = 'proposed_migrations/20261209_harden_product_image_url_svg_blocking.sql';
  assert.equal(fs.existsSync(migrationPath), true, 'Additive migration draft must exist');
  const migrationSql = fs.readFileSync(migrationPath, 'utf8');
  assert.match(migrationSql, /ROLLBACK GUIDANCE/i, 'Migration draft must include rollback guidance');

  const db = new PGlite();
  try {
    await db.exec(`
      CREATE SCHEMA IF NOT EXISTS auth;
      CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT NULL::uuid; $$;
      CREATE OR REPLACE FUNCTION public.is_admin() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false; $$;
      DO $$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN; END IF;
      END $$;
      CREATE TABLE public.stores (id uuid PRIMARY KEY, owner_id uuid NOT NULL);
      CREATE TABLE public.subscribed_websites (id uuid PRIMARY KEY, store_id uuid, user_id uuid);
      CREATE TABLE public.products (
        id uuid PRIMARY KEY,
        store_id uuid NOT NULL REFERENCES public.stores(id),
        website_id uuid REFERENCES public.subscribed_websites(id),
        image_url text
      );
      INSERT INTO public.stores VALUES ('10101010-1010-4010-8010-101010101010', '11111111-1111-4111-8111-111111111111');
      INSERT INTO public.subscribed_websites VALUES (
        '11112222-3333-4444-8555-666677778888',
        '10101010-1010-4010-8010-101010101010',
        '11111111-1111-4111-8111-111111111111'
      );
    `);
    await db.exec(migrationSql);

    const unsafeImageUrls = [
      'data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+PC9zdmc+',
      'DATA: image/svg+xml,<svg onload=alert(1)>',
      'data:text/html,<script>alert(1)</script>',
      'javascript:alert(1)',
      '  \tJaVaScRiPt:alert(1)',
      'vbscript:msgbox(1)',
      'file:///etc/passwd',
      'blob:https://evil.com/123',
      'https://cdn.example.com/vector.svg?v=2',
      '//evil.com/steal.png',
    ];
    for (let i = 0; i < unsafeImageUrls.length; i++) {
      let rejected = false;
      try {
        await db.query(
          `INSERT INTO public.products (id, store_id, website_id, image_url)
           VALUES ($1::uuid, '10101010-1010-4010-8010-101010101010', '11112222-3333-4444-8555-666677778888', $2)`,
          [`aaaaaaaa-0000-4000-8000-00000000000${i}`, unsafeImageUrls[i]]
        );
      } catch {
        rejected = true;
      }
      assert.equal(rejected, true, `Trigger should reject unsafe image_url: ${unsafeImageUrls[i]}`);
    }

    const safeImageUrls = [
      'https://cdn.example.com/photo.png?token=ok',
      '/assets/product.webp',
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==',
    ];
    for (let i = 0; i < safeImageUrls.length; i++) {
      await db.query(
        `INSERT INTO public.products (id, store_id, website_id, image_url)
         VALUES ($1::uuid, '10101010-1010-4010-8010-101010101010', '11112222-3333-4444-8555-666677778888', $2)`,
        [`bbbbbbbb-0000-4000-8000-00000000000${i}`, safeImageUrls[i]]
      );
    }
  } finally {
    await db.close();
  }
  console.log('PASS [1/5]: SVG/HTML upload blocking, URL sanitization, and SQL trigger validation verified.');
}

async function testTask2MalformedForwardedHost() {
  console.log('\n[2/5] Testing Malformed & Untrusted X-Forwarded-Host / Host Handling...');
  const origFetch = globalThis.fetch;
  process.env.VITE_SUPABASE_URL = 'https://mock-proj.supabase.co';
  process.env.VITE_SUPABASE_ANON_KEY = 'anon-key-mock-12345678901234567890';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'sb_secret_mock_service_role_key_12345';

  (globalThis as any).fetch = async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes('/auth/v1/user')) {
      return new Response(JSON.stringify({ id: '11111111-1111-4111-8111-111111111111', email: 'u@test.com' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (url.includes('/rest/v1/service_pricing_catalog')) {
      return new Response(
        JSON.stringify([
          {
            service_type: 'website_subscription',
            service_code: 'website_lite',
            plan_tier_label: 'Website Lite',
            price_bdt: 600,
            setup_fee_bdt: 0,
            is_active: true,
          },
        ]),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.includes('/rest/v1/rpc/get_published_website_by_subdomain')) {
      const body = JSON.parse(String(init?.body || '{}'));
      if (body.p_subdomain === 'dhakakicks') {
        return new Response(
          JSON.stringify({
            found: true,
            site: {
              id: '11112222-3333-4444-8555-666677778888',
              subdomain: 'dhakakicks',
              businessName: 'Dhaka Kicks',
              subscriptionStatus: 'active',
              paymentStatus: 'paid',
              deploymentStatus: 'live',
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify({ found: false }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (url.includes('/rest/v1/subscribed_websites') && url.includes('customDomain')) {
      return new Response(JSON.stringify([{ subdomain: 'dhakakicks' }]), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (url.includes('/rest/v1/subscribed_websites') || url.includes('/rest/v1/website_blog_posts')) {
      return new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return new Response(JSON.stringify({}), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };

  try {
    const malformedHosts: Array<{ label: string; header: string | string[] }> = [
      { label: 'spaces', header: 'bad host' },
      { label: 'comma-separated', header: 'dhakakicks.amaas.xyz, evil.com' },
      { label: 'empty', header: '' },
      { label: 'whitespace-only', header: '   ' },
      { label: 'oversized', header: `${'a'.repeat(250)}.amaas.xyz` },
      { label: 'userinfo-@', header: 'evil.com@dhakakicks.amaas.xyz' },
      { label: 'slash', header: 'dhakakicks.amaas.xyz/evil' },
      { label: 'bad-port', header: 'dhakakicks.amaas.xyz:99999' },
      { label: 'non-numeric-port', header: 'dhakakicks.amaas.xyz:abc' },
      { label: 'double-dot', header: 'dhakakicks..amaas.xyz' },
      { label: 'array-header', header: ['dhakakicks.amaas.xyz', 'evil.com'] },
    ];

    for (const tc of malformedHosts) {
      const rt = createMockRes();
      await resolveTenantHandler(
        createMockReq({
          method: 'GET',
          url: '/api/resolve-tenant?subdomain=dhakakicks',
          headers: { 'x-forwarded-host': tc.header },
        }),
        rt.res
      );
      assert.equal(rt.status, 400, `resolve-tenant expected 400 for ${tc.label}, got ${rt.status}: ${rt.text}`);

      const vp = createMockRes();
      await verifyPricingHandler(
        createMockReq({
          method: 'GET',
          url: '/api/verify-pricing?serviceType=website_subscription&serviceId=website_lite',
          headers: { authorization: 'Bearer tok', 'x-forwarded-host': tc.header },
        }),
        vp.res
      );
      assert.equal(vp.status, 400, `verify-pricing expected 400 for ${tc.label}, got ${vp.status}: ${vp.text}`);
    }

    // Untrusted non-platform forwarded host -> 403
    const rtUntrusted = createMockRes();
    await resolveTenantHandler(
      createMockReq({
        method: 'GET',
        url: '/api/resolve-tenant?subdomain=dhakakicks',
        headers: { 'x-forwarded-host': 'evil-proxy.example' },
      }),
      rtUntrusted.res
    );
    assert.equal(rtUntrusted.status, 403, `Expected 403 for untrusted forwarded host on resolve-tenant, got ${rtUntrusted.status}`);

    const vpUntrusted = createMockRes();
    await verifyPricingHandler(
      createMockReq({
        method: 'GET',
        url: '/api/verify-pricing?serviceType=website_subscription&serviceId=website_lite',
        headers: { authorization: 'Bearer tok', 'x-forwarded-host': 'evil-proxy.example' },
      }),
      vpUntrusted.res
    );
    assert.equal(vpUntrusted.status, 403, `Expected 403 for untrusted forwarded host on verify-pricing, got ${vpUntrusted.status}`);

    // Legitimate hosts remain functional
    for (const validHost of ['amaas.xyz', 'app.amaas.xyz', 'dhakakicks.amaas.xyz']) {
      const rtOk = createMockRes();
      await resolveTenantHandler(
        createMockReq({
          method: 'GET',
          url: validHost === 'dhakakicks.amaas.xyz' ? '/api/resolve-tenant' : '/api/resolve-tenant?subdomain=dhakakicks',
          headers: { host: validHost },
        }),
        rtOk.res
      );
      assert.equal(rtOk.status, 200, `Valid host ${validHost} failed with ${rtOk.status}: ${rtOk.text}`);

      const vpOk = createMockRes();
      await verifyPricingHandler(
        createMockReq({
          method: 'GET',
          url: '/api/verify-pricing',
          headers: { authorization: 'Bearer tok', host: validHost },
        }),
        vpOk.res
      );
      assert.equal(vpOk.status, 200, `verify-pricing valid host ${validHost} failed with ${vpOk.status}: ${vpOk.text}`);
    }

    // Valid custom domain on Host header works cleanly
    const customHostOk = createMockRes();
    await resolveTenantHandler(
      createMockReq({
        method: 'GET',
        url: '/api/resolve-tenant',
        headers: { host: 'shop.custombrand.example' },
      }),
      customHostOk.res
    );
    assert.equal(customHostOk.status, 200, `Custom domain Host lookup failed with ${customHostOk.status}`);

    // Valid custom domain behind Vercel proxy X-Forwarded-Host works cleanly
    const customProxyOk = createMockRes();
    await resolveTenantHandler(
      createMockReq({
        method: 'GET',
        url: '/api/resolve-tenant',
        headers: {
          host: 'cname.vercel-dns.com',
          'x-forwarded-host': 'shop.custombrand.example',
          'x-vercel-id': 'sin1::test-proxy',
        },
      }),
      customProxyOk.res
    );
    assert.equal(customProxyOk.status, 200, `Custom domain via Vercel proxy failed with ${customProxyOk.status}`);
  } finally {
    globalThis.fetch = origFetch;
  }

  console.log('PASS [2/5]: Malformed/untrusted forwarded hosts return controlled 400/403 while valid hosts work.');
}

async function testTask3ProductStockStoreIdPropagation() {
  console.log('\n[3/5] Testing Product Stock storeId Propagation & Cross-Store Rejection...');
  const appCtxSrc = fs.readFileSync('src/context/AppContext.tsx', 'utf8');
  assert.equal(
    /updateProductInDb\(id,\s*\{\s*stock:\s*newStock\s*\},\s*targetStoreId\)/.test(appCtxSrc),
    true,
    'adjustProductStock must pass targetStoreId to updateProductInDb'
  );
  assert.equal(
    /prod\.storeId\s*!==\s*activeStore\.id/.test(appCtxSrc),
    true,
    'adjustProductStock must guard against cross-store mismatch'
  );

  // Verify database RLS/trigger enforces cross-store product update rejection
  const supabaseLibSrc = fs.readFileSync('src/lib/supabase.ts', 'utf8');
  assert.equal(
    /if \(hasExplicitStoreId && !UUID_REGEX\.test\(storeId\.trim\(\)\)\)/.test(supabaseLibSrc),
    true,
    'updateProductInDb must fail closed on invalid storeId'
  );

  const db = new PGlite();
  try {
    const storeA = '10101010-1010-4010-8010-101010101010';
    const storeB = '20202020-2020-4020-8020-202020202020';
    const prodA = 'aaaa1111-1111-4111-8111-111111111111';
    const ownerA = '11111111-1111-4111-8111-111111111111';
    const ownerB = '22222222-2222-4222-8222-222222222222';
    await db.exec(`
      CREATE SCHEMA IF NOT EXISTS auth;
      CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
        SELECT NULLIF(pg_catalog.current_setting('request.jwt.claim.sub', true), '')::uuid;
      $$;
      CREATE TABLE public.stores (id uuid PRIMARY KEY, owner_id uuid NOT NULL);
      CREATE TABLE public.products (id uuid PRIMARY KEY, store_id uuid NOT NULL REFERENCES public.stores(id), stock int NOT NULL);
      ALTER TABLE public.products ENABLE ROW LEVEL SECURITY;
      CREATE POLICY prod_upd ON public.products FOR UPDATE
        USING (EXISTS (SELECT 1 FROM public.stores s WHERE s.id = store_id AND s.owner_id = auth.uid()));
      INSERT INTO public.stores VALUES ('${storeA}', '${ownerA}'), ('${storeB}', '${ownerB}');
      INSERT INTO public.products VALUES ('${prodA}', '${storeA}', 10);
      DO $$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
      END $$;
      GRANT SELECT ON public.stores TO authenticated;
      GRANT SELECT, UPDATE ON public.products TO authenticated;
      SET ROLE authenticated;
    `);
    // Owner A updating with wrong store_id filter = 0 rows affected
    await db.exec(`SET request.jwt.claim.sub = '${ownerA}'`);
    const wrongStoreUpdate = await db.query(
      `UPDATE public.products SET stock = 99 WHERE id = $1::uuid AND store_id = $2::uuid RETURNING id`,
      [prodA, storeB]
    );
    assert.equal(wrongStoreUpdate.rows.length, 0, 'Cross-store store_id filter must update 0 rows');

    // Owner B updating Store A product directly = 0 rows affected by RLS
    await db.exec(`SET request.jwt.claim.sub = '${ownerB}'`);
    const crossTenantUpdate = await db.query(
      `UPDATE public.products SET stock = 0 WHERE id = $1::uuid RETURNING id`,
      [prodA]
    );
    assert.equal(crossTenantUpdate.rows.length, 0, 'Merchant B must update 0 rows in Store A via RLS');
  } finally {
    await db.close();
  }
  console.log('PASS [3/5]: Stock storeId propagation and cross-store rejection verified.');
}

async function testTask4CustomerOrderTrackerUrlSafety() {
  console.log('\n[4/5] Testing CustomerOrderTracker URL & Contact Link Sanitization...');

  assert.equal(sanitizePhoneHref('javascript:alert(12345)'), '', 'Must block javascript: digits coercion in tel:');
  assert.equal(sanitizePhoneHref('data:text/html,12345'), '', 'Must block data: scheme in tel:');
  assert.equal(sanitizePhoneHref('+8801712345678'), 'tel:+8801712345678', 'Valid phone preserved');
  assert.equal(sanitizeEmailHref('mailto:javascript:alert(1)@evil.com'), '', 'Must block colon scheme inside email');
  assert.equal(sanitizeEmailHref('support@dhakakicks.com'), 'mailto:support@dhakakicks.com', 'Valid email preserved');

  const maliciousOrder: Order = {
    id: 'ord-1',
    orderNumber: 'ORD-1001',
    storeId: '10101010-1010-4010-8010-101010101010',
    customerName: 'Test Customer',
    customerEmail: 'test@example.com',
    customerPhone: '01712345678',
    shippingAddress: 'House 10, Road 2',
    city: 'Dhaka',
    items: [
      {
        productId: 'p1',
        sku: 'SKU-1',
        name: 'Bad SVG Item',
        price: 500,
        quantity: 1,
        imageUrl: 'data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+PC9zdmc+',
      },
      {
        productId: 'p2',
        sku: 'SKU-2',
        name: 'Bad JS Item',
        price: 600,
        quantity: 1,
        imageUrl: 'javascript:alert(1)',
      },
      {
        productId: 'p3',
        sku: 'SKU-3',
        name: 'Bad HTML Data Item',
        price: 700,
        quantity: 1,
        imageUrl: 'data:text/html,<script>alert(1)</script>',
      },
      {
        productId: 'p4',
        sku: 'SKU-4',
        name: 'Legit Photo Item',
        price: 800,
        quantity: 1,
        imageUrl: 'https://cdn.example.com/shoe.png',
      },
    ],
    subtotal: 2600,
    deliveryFee: 60,
    discount: 0,
    total: 2660,
    paymentMethod: 'Cash on Delivery (COD)',
    paymentStatus: 'pending',
    status: 'pending',
    createdAt: new Date().toISOString(),
  };

  const maliciousHtml = renderToStaticMarkup(
    React.createElement(CustomerOrderTracker, {
      order: maliciousOrder,
      subdomain: 'dhakakicks',
      site: {
        storeId: '10101010-1010-4010-8010-101010101010',
        subdomain: 'dhakakicks',
        businessName: 'Dhaka Kicks',
        phone: 'javascript:alert(12345)',
        email: 'javascript:alert(1)',
      },
    })
  );

  assert.equal(maliciousHtml.includes('javascript:'), false, 'Rendered HTML must not contain javascript: URI');
  assert.equal(maliciousHtml.includes('data:image/svg+xml'), false, 'Rendered HTML must not contain SVG data URI');
  assert.equal(maliciousHtml.includes('data:text/html'), false, 'Rendered HTML must not contain text/html data URI');
  assert.equal(maliciousHtml.includes('href="tel:'), false, 'Malicious phone must not render tel: link');
  assert.equal(maliciousHtml.includes('href="mailto:'), false, 'Malicious email must not render mailto: link');
  assert.equal(maliciousHtml.includes('src="https://cdn.example.com/shoe.png"'), true, 'Valid HTTPS item image must render');

  const safeHtml = renderToStaticMarkup(
    React.createElement(CustomerOrderTracker, {
      order: maliciousOrder,
      subdomain: 'dhakakicks',
      site: {
        storeId: '10101010-1010-4010-8010-101010101010',
        subdomain: 'dhakakicks',
        businessName: 'Dhaka Kicks',
        phone: '+8801712345678',
        email: 'support@dhakakicks.com',
      },
    })
  );
  assert.equal(safeHtml.includes('href="tel:+8801712345678"'), true, 'Valid phone must render tel: link');
  assert.equal(safeHtml.includes('href="mailto:support@dhakakicks.com"'), true, 'Valid email must render mailto: link');
  assert.equal(sanitizeImageUrl('data:image/png;base64,iVBORw0KGgo=').startsWith('data:image/png;base64,'), true);

  console.log('PASS [4/5]: CustomerOrderTracker strips unsafe URLs and preserves valid contact & image links.');
}

function testTask5AdminCspFrameProtection() {
  console.log('\n[5/5] Testing vercel.json Admin CSP Frame Protection...');
  const vercel = JSON.parse(fs.readFileSync('vercel.json', 'utf8'));

  for (const adminPath of ['/admin', '/admin/login', '/admin/payments/review']) {
    const hdrs = resolveEffectiveVercelHeaders(vercel, adminPath);
    const cspValues = hdrs['content-security-policy'] || [];
    assert.equal(cspValues.length, 1, `Expected single effective CSP header on ${adminPath}, got ${cspValues.length}`);
    assert.match(cspValues[0], /frame-ancestors 'none'/, `${adminPath} CSP must enforce frame-ancestors 'none'`);
    assert.match(cspValues[0], /accounts\.google\.com/, `${adminPath} CSP must preserve Google OAuth origins`);
    assert.match(cspValues[0], /\*\.supabase\.co/, `${adminPath} CSP must preserve Supabase origins`);
    assert.equal((hdrs['x-frame-options'] || [])[0], 'DENY', `${adminPath} must enforce X-Frame-Options: DENY`);
  }

  for (const publicPath of ['/', '/auth/callback', '/create-website']) {
    const hdrs = resolveEffectiveVercelHeaders(vercel, publicPath);
    const cspValues = hdrs['content-security-policy'] || [];
    assert.equal(cspValues.length, 1, `Expected single CSP header on ${publicPath}`);
    assert.match(cspValues[0], /frame-ancestors 'self'/, `${publicPath} must retain frame-ancestors 'self'`);
    assert.equal((hdrs['x-frame-options'] || [])[0], 'SAMEORIGIN', `${publicPath} must retain X-Frame-Options: SAMEORIGIN`);
  }

  console.log('PASS [5/5]: /admin and /admin/* enforce frame-ancestors \'none\' + X-Frame-Options: DENY without duplicate CSP.');
}

async function main() {
  console.log('=== PHASE 2 SECURITY HARDENING REGRESSION SUITE ===');
  await testTask1SvgAndUploadSecurity();
  await testTask2MalformedForwardedHost();
  await testTask3ProductStockStoreIdPropagation();
  await testTask4CustomerOrderTrackerUrlSafety();
  testTask5AdminCspFrameProtection();
  console.log('\nALL 5 PHASE 2 SECURITY REGRESSION SUITES PASSED.');
}

main().catch((err) => {
  console.error('Phase 2 regression suite FAILED:', err);
  process.exit(1);
});
