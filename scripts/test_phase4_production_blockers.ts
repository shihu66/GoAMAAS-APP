import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { MerchantCheckoutSettings } from '../src/types';
import {
  SUPPORTED_PAYMENT_PROVIDERS,
  sanitizeCheckoutSettingsForPublic,
} from '../src/lib/checkoutSettings';
import { mapResolvedPublicWebsitePayload } from '../src/lib/storefrontSync';

const OWNER_A_ID = '11111111-1111-4111-8111-111111111111';
const NON_ADMIN_ID = '22222222-2222-4222-8222-222222222222';
const ADMIN_ID = '44444444-4444-4444-8444-444444444444';
const STORE_A_ID = '55555555-5555-4555-8555-555555555555';
const WEBSITE_A_ID = '77777777-7777-4777-8777-777777777777';
const PAYMENT_REQ_ID = '88888888-8888-4888-8888-888888888888';
const PRODUCT_A_ID = '99999999-9999-4999-8999-999999999999';

function makeMockJwt(
  userId: string,
  email: string,
  extraClaims: Record<string, unknown> = {}
): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(
    JSON.stringify({
      sub: userId,
      email,
      aud: 'authenticated',
      role: 'authenticated',
      exp: Math.floor(Date.now() / 1000) + 3600,
      ...extraClaims,
    })
  ).toString('base64url');
  const sig = Buffer.from('mock-signature-key').toString('base64url');
  return `${header}.${payload}.${sig}`;
}

function invokeApiHandler(
  fn: (req: any, res: any) => Promise<void> | void,
  opts: {
    method?: string;
    url?: string;
    headers?: Record<string, string>;
    body?: any;
  }
): Promise<{ statusCode: number; headers: Record<string, string>; body: any }> {
  return new Promise((resolve, reject) => {
    const resHeaders: Record<string, string> = {};
    let rawBody = '';
    const req: any = {
      method: opts.method || 'GET',
      url: opts.url || '/',
      headers: opts.headers || {},
      body: opts.body,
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
    Promise.resolve(fn(req, res)).catch(reject);
  });
}

function listFilesRecursive(dirPath: string): string[] {
  const out: string[] = [];
  if (!fs.existsSync(dirPath)) return out;
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist') continue;
    const full = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      out.push(...listFilesRecursive(full));
    } else if (/\.(ts|tsx)$/i.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

async function runTests(): Promise<void> {
  console.log('=== PHASE 4 PRODUCTION BLOCKER REMEDIATION TEST SUITE ===');

  process.env.VITE_SUPABASE_URL = 'https://mockproj.supabase.co';
  process.env.VITE_SUPABASE_ANON_KEY = 'anon-key-test';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-test';

  const {
    supabase,
    mapDatabaseRowToSubscribedWebsite,
    updateClientWebsiteInDb,
    createWebsiteBlogPostInDb,
    adminApprovePaymentInDb,
    adminRejectPaymentInDb,
    adminUpdateWebsiteLifecycleInDb,
    adminUpdatePaymentGatewayConfigInDb,
  } = await import('../src/lib/supabase');
  const { default: resolveTenantHandler } = await import('../api/resolve-tenant');
  const { default: merchantPaymentSettingsHandler } = await import('../api/merchant-payment-settings');
  const { default: publicOrderHandler } = await import('../api/public-order');
  const { default: adminWebsiteActionHandler } = await import('../api/admin-website-action');

  // ---------------------------------------------------------------------------
  // 1. TASK 1: subscribed_websites.next_billing_date must never be queried or read
  // ---------------------------------------------------------------------------
  const runtimeFiles = [
    ...listFilesRecursive(path.resolve('src')),
    ...listFilesRecursive(path.resolve('api')),
  ];
  for (const filePath of runtimeFiles) {
    const content = fs.readFileSync(filePath, 'utf8');
    assert.equal(
      content.includes('next_billing_date'),
      false,
      `Runtime source file must not reference missing DB column next_billing_date: ${filePath}`
    );
  }

  const mappedSite = mapDatabaseRowToSubscribedWebsite({
    id: WEBSITE_A_ID,
    user_id: OWNER_A_ID,
    store_id: STORE_A_ID,
    subdomain: 'storea',
    business_name: 'Store A',
    status: 'active',
    payment_status: 'paid',
    deployment_status: 'live',
    current_period_end: '2027-01-15T10:00:00Z',
    config: {},
  });
  assert.equal(mappedSite.nextBillingDate, '2027-01-15');

  const resolvedPayloadSite = mapResolvedPublicWebsitePayload({
    id: WEBSITE_A_ID,
    subdomain: 'storea',
    businessName: 'Store A',
    subscriptionStatus: 'active',
    paymentStatus: 'paid',
    deploymentStatus: 'live',
    current_period_end: '2027-02-20T00:00:00Z',
  });
  assert.equal(resolvedPayloadSite.nextBillingDate, '2027-02-20');

  const realFetch = globalThis.fetch;
  try {
    let seenNextBillingQuery = false;
    const ownerJwt = makeMockJwt(OWNER_A_ID, 'ownera@example.com');
    const originalGetSession = supabase!.auth.getSession.bind(supabase!.auth);
    const originalGetUser = supabase!.auth.getUser.bind(supabase!.auth);
    (supabase!.auth as any).getSession = async () => ({
      data: {
        session: {
          access_token: ownerJwt,
          user: { id: OWNER_A_ID, email: 'ownera@example.com' },
        },
      },
      error: null,
    });
    (supabase!.auth as any).getUser = async () => ({
      data: { user: { id: OWNER_A_ID, email: 'ownera@example.com' } },
      error: null,
    });

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('next_billing_date')) {
        seenNextBillingQuery = true;
        return new Response(
          JSON.stringify({
            code: 'PGRST204',
            message: "Could not find the 'next_billing_date' column of 'subscribed_websites' in the schema cache",
          }),
          { status: 400, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/rest/v1/subscribed_websites') && (!init?.method || init.method === 'GET')) {
        return new Response(
          JSON.stringify({
            id: WEBSITE_A_ID,
            user_id: OWNER_A_ID,
            store_id: STORE_A_ID,
            business_name: 'Store A',
            status: 'active',
            payment_status: 'paid',
            deployment_status: 'live',
            current_period_end: '2099-01-01T00:00:00Z',
            config: { businessName: 'Store A' },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/rest/v1/subscribed_websites') && init?.method === 'PATCH') {
        return new Response(JSON.stringify({ id: WEBSITE_A_ID }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/rest/v1/website_blog_posts') && init?.method === 'POST') {
        return new Response(
          JSON.stringify({
            id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
            website_id: WEBSITE_A_ID,
            title: 'Live Launch Update',
            slug: 'live-launch-update',
            excerpt: 'Summary',
            content: 'Detailed content',
            status: 'published',
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          }),
          { status: 201, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify({}), { status: 404 });
    }) as typeof fetch;

    const updateRes = await updateClientWebsiteInDb(WEBSITE_A_ID, { headline: 'Updated Headline' });
    assert.equal(updateRes.success, true, `updateClientWebsiteInDb failed: ${updateRes.error?.message}`);
    const blogRes = await createWebsiteBlogPostInDb({
      websiteId: WEBSITE_A_ID,
      title: 'Live Launch Update',
      slug: 'live-launch-update',
      content: 'Detailed content',
      status: 'published',
    });
    assert.equal(blogRes.error, null, `createWebsiteBlogPostInDb failed: ${blogRes.error?.message}`);
    assert.equal(seenNextBillingQuery, false);

    (supabase!.auth as any).getSession = originalGetSession;
    (supabase!.auth as any).getUser = originalGetUser;
  } finally {
    globalThis.fetch = realFetch;
  }
  console.log('✓ Test 1 Passed: No runtime query or mapper references non-existent next_billing_date');

  // ---------------------------------------------------------------------------
  // 2. TASK 2: Resilient storefront blog fallback in /api/resolve-tenant.ts
  // ---------------------------------------------------------------------------
  try {
    const scenarios: Array<{
      label: string;
      serviceKey: string;
      rpcBlogPosts?: any[];
      blogHandler: () => Promise<Response>;
      expectedPostsCount: number;
      expectedWarning?: string;
    }> = [
      {
        label: 'service-role 404 PGRST205 falls back cleanly with HTTP 200',
        serviceKey: 'service-role-test',
        rpcBlogPosts: [{ id: 'fallback-1', title: 'Hidden Fallback', status: 'published' }],
        blogHandler: async () =>
          new Response(JSON.stringify({ code: 'PGRST205', message: 'table missing' }), { status: 404 }),
        expectedPostsCount: 0,
        expectedWarning: 'BLOG_POSTS_UNAVAILABLE',
      },
      {
        label: 'service-role 403 falls back cleanly with HTTP 200',
        serviceKey: 'service-role-test',
        blogHandler: async () => new Response(JSON.stringify({ message: 'permission denied' }), { status: 403 }),
        expectedPostsCount: 0,
        expectedWarning: 'BLOG_POSTS_UNAVAILABLE',
      },
      {
        label: 'service-role 500 falls back cleanly with HTTP 200',
        serviceKey: 'service-role-test',
        blogHandler: async () => new Response(JSON.stringify({ message: 'internal error' }), { status: 500 }),
        expectedPostsCount: 0,
        expectedWarning: 'BLOG_POSTS_UNAVAILABLE',
      },
      {
        label: 'service-role network error falls back cleanly with HTTP 200',
        serviceKey: 'service-role-test',
        blogHandler: async () => {
          throw new TypeError('fetch failed');
        },
        expectedPostsCount: 0,
        expectedWarning: 'BLOG_POSTS_UNAVAILABLE',
      },
      {
        label: 'anon fallback 500 filters out blog failure without 502',
        serviceKey: '',
        rpcBlogPosts: [{ id: 'p-1', title: 'Published', status: 'published' }, { id: 'p-2', title: 'Draft', status: 'draft' }],
        blogHandler: async () => new Response(JSON.stringify({ message: 'error' }), { status: 500 }),
        expectedPostsCount: 0,
        expectedWarning: 'BLOG_POSTS_UNAVAILABLE',
      },
      {
        label: 'service-role healthy blog query returns published posts without warning',
        serviceKey: 'service-role-test',
        blogHandler: async () =>
          new Response(
            JSON.stringify([
              {
                id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
                website_id: WEBSITE_A_ID,
                title: 'Storefront Post',
                slug: 'storefront-post',
                excerpt: 'Intro',
                content: 'Body',
                status: 'published',
              },
              {
                id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
                website_id: WEBSITE_A_ID,
                title: 'Draft Leak Guard',
                slug: 'draft-leak-guard',
                excerpt: 'Secret',
                content: 'Secret body',
                status: 'draft',
              },
            ]),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          ),
        expectedPostsCount: 1,
        expectedWarning: undefined,
      },
    ];

    for (const scenario of scenarios) {
      process.env.SUPABASE_SERVICE_ROLE_KEY = scenario.serviceKey;
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        if (url.includes('/rpc/get_published_website_by_subdomain')) {
          return new Response(
            JSON.stringify({
              found: true,
              site: {
                id: WEBSITE_A_ID,
                subdomain: 'storea',
                businessName: 'Store A',
                subscriptionStatus: 'active',
                paymentStatus: 'paid',
                deploymentStatus: 'live',
                currentPeriodEnd: '2099-01-01T00:00:00Z',
                blogPosts: scenario.rpcBlogPosts || [],
                checkoutSettings: {
                  configured: true,
                  paymentMethods: [
                    { id: 'pm-ssl', provider: 'sslcommerz', label: 'SSLCommerz', mode: 'api', enabled: true, apiConfigured: true },
                  ],
                },
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (url.includes('/rest/v1/subscribed_websites?')) {
          return new Response(
            JSON.stringify([
              {
                id: WEBSITE_A_ID,
                store_id: STORE_A_ID,
                user_id: OWNER_A_ID,
                status: 'active',
                payment_status: 'paid',
                deployment_status: 'live',
                current_period_end: '2099-01-01T00:00:00Z',
                config: {
                  blogPosts: scenario.rpcBlogPosts || [],
                },
              },
            ]),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (url.includes('/rest/v1/stores?')) {
          return new Response(JSON.stringify([{ id: STORE_A_ID, owner_id: OWNER_A_ID }]), { status: 200 });
        }
        if (url.includes('/rest/v1/products?')) {
          return new Response(JSON.stringify([]), { status: 200 });
        }
        if (url.includes('/rest/v1/merchant_checkout_settings?')) {
          return new Response(JSON.stringify([]), { status: 200 });
        }
        if (url.includes('/rest/v1/website_blog_posts?')) {
          return scenario.blogHandler();
        }
        return new Response(JSON.stringify([]), { status: 200 });
      }) as typeof fetch;

      const resp = await invokeApiHandler(resolveTenantHandler, {
        method: 'GET',
        url: '/api/resolve-tenant?subdomain=storea',
        headers: { host: 'app.amaas.xyz' },
      });

      assert.equal(resp.statusCode, 200, `${scenario.label}: expected 200, got ${resp.statusCode}`);
      assert.equal(resp.body?.found, true, `${scenario.label}: expected found=true`);
      assert.equal(
        resp.body?.site?.blogPosts?.length,
        scenario.expectedPostsCount,
        `${scenario.label}: unexpected blogPosts count`
      );
      assert.equal(
        resp.body?.warning,
        scenario.expectedWarning,
        `${scenario.label}: unexpected warning`
      );
      const sslCard = (resp.body?.site?.checkoutSettings?.paymentMethods || []).find(
        (m: any) => m.provider === 'sslcommerz'
      );
      if (sslCard) {
        assert.equal(sslCard.enabled, false);
        assert.equal(sslCard.apiConfigured, false);
        assert.equal(sslCard.apiProviderVerified, false);
        assert.equal(sslCard.apiIntegrationLive, false);
      }
    }
  } finally {
    globalThis.fetch = realFetch;
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-test';
  }
  console.log('✓ Test 2 Passed: Storefront blog queries degrade resiliently to HTTP 200 without leaking drafts');

  // ---------------------------------------------------------------------------
  // 3. TASK 3: Fail-closed gateway credential security & checkout settings sanitization
  // ---------------------------------------------------------------------------
  for (const desc of SUPPORTED_PAYMENT_PROVIDERS) {
    assert.equal(desc.supportsApiCredentials, false);
    assert.equal(desc.apiIntegrationLive, false);
  }
  const clientSanitized = sanitizeCheckoutSettingsForPublic({
    configured: true,
    paymentMethods: [
      {
        id: 'pm-ssl',
        provider: 'sslcommerz',
        label: 'SSLCommerz',
        mode: 'api',
        enabled: true,
        apiConfigured: true,
      },
      {
        id: 'pm-bkash-manual',
        provider: 'bkash',
        label: 'bKash',
        mode: 'manual',
        enabled: true,
        receivingNumber: '01711000111',
      },
    ],
    deliverySettings: {
      enabled: true,
      insideCityLabel: 'Inside Dhaka',
      insideCityCharge: 60,
      outsideCityLabel: 'Outside Dhaka',
      outsideCityCharge: 120,
      storePickupEnabled: true,
      storePickupLabel: 'Store Pickup',
      freeDeliveryThreshold: null,
    },
  } as MerchantCheckoutSettings);
  assert.ok(clientSanitized);
  assert.equal(clientSanitized.paymentMethods.find((m) => m.id === 'pm-ssl')?.enabled, false);
  assert.equal(clientSanitized.paymentMethods.find((m) => m.id === 'pm-ssl')?.apiConfigured, false);
  assert.equal(clientSanitized.paymentMethods.find((m) => m.id === 'pm-bkash-manual')?.enabled, true);

  const settingsPageSource = fs.readFileSync(
    path.resolve('src/pages/dashboard/PaymentDeliverySettingsPage.tsx'),
    'utf8'
  );
  assert.equal(settingsPageSource.includes('gatewaySecrets'), false);
  assert.equal(settingsPageSource.includes('apiGatewaySavingEnabled'), false);

  try {
    let hitGatewaySecretsTable = false;
    let patchedWebsiteConfig = false;
    const ownerJwt = makeMockJwt(OWNER_A_ID, 'ownera@example.com');
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('/auth/v1/user')) {
        return new Response(JSON.stringify({ id: OWNER_A_ID, email: 'ownera@example.com' }), { status: 200 });
      }
      if (url.includes('merchant_payment_gateway_secrets')) {
        hitGatewaySecretsTable = true;
        return new Response(JSON.stringify([]), { status: 500 });
      }
      if (url.includes('/rpc/get_published_website_by_subdomain')) {
        return new Response(
          JSON.stringify({
            found: true,
            site: {
              id: WEBSITE_A_ID,
              storeId: STORE_A_ID,
              subdomain: 'storea',
              businessName: 'Store A',
              subscriptionStatus: 'active',
              paymentStatus: 'paid',
              deploymentStatus: 'live',
              currentPeriodEnd: '2099-01-01T00:00:00Z',
              checkoutSettings: {
                configured: true,
                paymentMethods: [
                  { id: 'pm-ssl', provider: 'sslcommerz', label: 'SSLCommerz', mode: 'api', enabled: true, apiConfigured: true },
                ],
              },
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/rest/v1/subscribed_websites') && (!init?.method || init.method === 'GET')) {
        return new Response(
          JSON.stringify([
            {
              id: WEBSITE_A_ID,
              user_id: OWNER_A_ID,
              store_id: STORE_A_ID,
              status: 'active',
              payment_status: 'paid',
              deployment_status: 'live',
              current_period_end: '2099-01-01T00:00:00Z',
              config: {
                checkoutSettings: {
                  configured: true,
                  paymentMethods: [
                    { id: 'pm-ssl', provider: 'sslcommerz', label: 'SSLCommerz', mode: 'api', enabled: true, apiConfigured: true },
                  ],
                },
              },
            },
          ]),
          { status: 200 }
        );
      }
      if (url.includes('/rest/v1/merchant_checkout_settings') && (!init?.method || init.method === 'GET')) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      if (url.includes('/rest/v1/merchant_checkout_settings') && init?.method === 'POST') {
        return new Response(null, { status: 201 });
      }
      if (url.includes('/rest/v1/subscribed_websites') && init?.method === 'PATCH') {
        patchedWebsiteConfig = true;
        return new Response(null, { status: 204 });
      }
      if (url.includes('/rest/v1/products')) {
        return new Response(
          JSON.stringify([
            {
              id: PRODUCT_A_ID,
              store_id: STORE_A_ID,
              name: 'Artisan Jacket',
              price: 1500,
              stock: 10,
              status: 'active',
            },
          ]),
          { status: 200 }
        );
      }
      if (url.includes('/rest/v1/stores')) {
        return new Response(JSON.stringify([{ id: STORE_A_ID, owner_id: OWNER_A_ID, name: 'Store A' }]), { status: 200 });
      }
      return new Response(JSON.stringify([]), { status: 200 });
    }) as typeof fetch;

    const getRes = await invokeApiHandler(merchantPaymentSettingsHandler, {
      method: 'GET',
      url: `/api/merchant-payment-settings?websiteId=${WEBSITE_A_ID}`,
      headers: { authorization: `Bearer ${ownerJwt}` },
    });
    assert.equal(getRes.statusCode, 200);
    assert.equal(getRes.body?.apiIntegrationLive, false);
    assert.equal(getRes.body?.apiGatewaySavingEnabled, false);
    assert.deepEqual(getRes.body?.apiSecretStatuses, {});
    assert.equal(hitGatewaySecretsTable, false);

    const secretPutRes = await invokeApiHandler(merchantPaymentSettingsHandler, {
      method: 'PUT',
      url: '/api/merchant-payment-settings',
      headers: { authorization: `Bearer ${ownerJwt}`, 'content-type': 'application/json' },
      body: {
        websiteId: WEBSITE_A_ID,
        checkoutSettings: { paymentMethods: [], deliverySettings: {} },
        gatewaySecrets: {
          sslcommerz: { storeId: 'demo-store', storePassword: 'plaintext-password' },
        },
      },
    });
    assert.equal(secretPutRes.statusCode, 501);
    assert.equal(secretPutRes.body?.code, 'GATEWAY_CREDENTIAL_STORAGE_DISABLED');
    assert.equal(hitGatewaySecretsTable, false);
    assert.equal(patchedWebsiteConfig, false);

    const enableApiRes = await invokeApiHandler(merchantPaymentSettingsHandler, {
      method: 'PUT',
      url: '/api/merchant-payment-settings',
      headers: { authorization: `Bearer ${ownerJwt}`, 'content-type': 'application/json' },
      body: {
        websiteId: WEBSITE_A_ID,
        checkoutSettings: {
          paymentMethods: [{ id: 'pm-ssl-api', provider: 'sslcommerz', mode: 'api', enabled: true, apiConfigured: true }],
          deliverySettings: {},
        },
      },
    });
    assert.equal(enableApiRes.statusCode, 422);
    assert.equal(enableApiRes.body?.code, 'API_GATEWAY_CHECKOUT_DISABLED');

    const manualPutRes = await invokeApiHandler(merchantPaymentSettingsHandler, {
      method: 'PUT',
      url: '/api/merchant-payment-settings',
      headers: { authorization: `Bearer ${ownerJwt}`, 'content-type': 'application/json' },
      body: {
        websiteId: WEBSITE_A_ID,
        checkoutSettings: {
          paymentMethods: [
            {
              id: 'pm-bkash',
              provider: 'bkash',
              mode: 'manual',
              enabled: true,
              receivingNumber: '01711000111',
              walletType: 'personal',
            },
            { id: 'pm-cod', provider: 'cod', mode: 'manual', enabled: true },
          ],
          deliverySettings: { enabled: true, insideCityCharge: 60, outsideCityCharge: 120 },
        },
      },
    });
    assert.equal(manualPutRes.statusCode, 200);
    assert.equal(manualPutRes.body?.apiIntegrationLive, false);
    assert.equal(manualPutRes.body?.apiGatewaySavingEnabled, false);
    assert.equal(patchedWebsiteConfig, true);

    const orderSslRes = await invokeApiHandler(publicOrderHandler, {
      method: 'POST',
      url: '/api/public-order',
      headers: { 'content-type': 'application/json', host: 'app.amaas.xyz' },
      body: {
        subdomain: 'storea',
        websiteId: WEBSITE_A_ID,
        storeId: STORE_A_ID,
        customerName: 'Buyer One',
        customerPhone: '01711111111',
        shippingAddress: 'House 10, Banani, Dhaka',
        city: 'Dhaka',
        paymentMethod: 'SSLCommerz',
        deliveryAreaKey: 'inside_city',
        items: [{ productId: PRODUCT_A_ID, name: 'Artisan Jacket', quantity: 1, unitPrice: 1500 }],
        checkoutAttemptId: 'chk-test-ssl-blocker-1',
      },
    });
    assert.equal(orderSslRes.statusCode, 422);
    assert.equal(orderSslRes.body?.code, 'GATEWAY_VERIFICATION_UNAVAILABLE');
  } finally {
    globalThis.fetch = realFetch;
  }
  console.log('✓ Test 3 Passed: Merchant payment gateway secrets & API checkout fail closed');

  // ---------------------------------------------------------------------------
  // 4. TASK 4: Server-side AAL2 enforcement across ALL admin actions & client fail-closed
  // ---------------------------------------------------------------------------
  const supabaseSource = fs.readFileSync(path.resolve('src/lib/supabase.ts'), 'utf8');
  for (const rpcName of [
    "rpc('admin_approve_payment_request'",
    "rpc('admin_reject_payment_request'",
    "rpc('admin_update_website_lifecycle'",
    "rpc('admin_update_payment_gateway_config'",
  ]) {
    assert.equal(
      supabaseSource.includes(rpcName),
      false,
      `Client supabase.ts must not call privileged RPC directly: ${rpcName}`
    );
  }

  try {
    const aal1Jwt = makeMockJwt(ADMIN_ID, 'official.amaas.dev@gmail.com', { aal: 'aal1' });
    const aal2Jwt = makeMockJwt(ADMIN_ID, 'official.amaas.dev@gmail.com', { aal: 'aal2' });
    const nonAdminAal2Jwt = makeMockJwt(NON_ADMIN_ID, 'attacker@example.com', { aal: 'aal2' });
    let authFactors: Array<{ factor_type: string; status: string }> = [];
    const rpcAuthHeadersSeen: Record<string, string> = {};

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const authHdr = String(
        (init?.headers as Record<string, string> | undefined)?.Authorization ||
          (init?.headers as Record<string, string> | undefined)?.authorization ||
          ''
      );
      if (url.includes('/auth/v1/user')) {
        const isNonAdmin = authHdr.includes(nonAdminAal2Jwt);
        return new Response(
          JSON.stringify({
            id: isNonAdmin ? NON_ADMIN_ID : ADMIN_ID,
            email: isNonAdmin ? 'attacker@example.com' : 'official.amaas.dev@gmail.com',
            email_confirmed_at: '2026-01-01T00:00:00Z',
            factors: authFactors,
          }),
          { status: 200 }
        );
      }
      if (url.includes('/rest/v1/profiles')) {
        return new Response(
          JSON.stringify([{ id: ADMIN_ID, email: 'official.amaas.dev@gmail.com', role: 'admin' }]),
          { status: 200 }
        );
      }
      if (url.includes('/rest/v1/rpc/admin_approve_payment_request')) {
        rpcAuthHeadersSeen.approve = authHdr;
        return new Response(
          JSON.stringify({
            success: true,
            code: 'APPROVED',
            request_id: PAYMENT_REQ_ID,
            website_id: WEBSITE_A_ID,
            auto_published: true,
            deployment_status: 'live',
          }),
          { status: 200 }
        );
      }
      if (url.includes('/rest/v1/rpc/admin_reject_payment_request')) {
        rpcAuthHeadersSeen.reject = authHdr;
        return new Response(
          JSON.stringify({ success: true, code: 'REJECTED', requestId: PAYMENT_REQ_ID }),
          { status: 200 }
        );
      }
      if (url.includes('/rest/v1/rpc/admin_update_payment_gateway_config')) {
        rpcAuthHeadersSeen.gateway = authHdr;
        return new Response(JSON.stringify({ success: true, code: 'UPDATED', config: {} }), {
          status: 200,
        });
      }
      if (url.includes('/rest/v1/rpc/admin_update_website_lifecycle')) {
        rpcAuthHeadersSeen.lifecycle = authHdr;
        return new Response(JSON.stringify({ success: true, auditLogId: 'audit-1' }), { status: 200 });
      }
      return new Response(JSON.stringify({}), { status: 200 });
    }) as typeof fetch;

    const actionPayloads: Array<Record<string, any>> = [
      { action: 'suspend', websiteId: WEBSITE_A_ID, reason: 'Policy check' },
      { action: 'reactivate', websiteId: WEBSITE_A_ID, reason: 'Cleared check' },
      { action: 'renew', websiteId: WEBSITE_A_ID, reason: 'Manual extension' },
      { action: 'delete', websiteId: WEBSITE_A_ID, confirmSubdomain: 'storea', explicitConfirmed: true },
      { action: 'retry_storage_cleanup', websiteId: WEBSITE_A_ID },
      { action: 'approve_payment', requestId: PAYMENT_REQ_ID },
      { action: 'reject_payment', requestId: PAYMENT_REQ_ID, reason: 'Invalid TrxID' },
      { action: 'update_payment_gateway_config', gatewayId: 'bkash', updates: { isEnabled: true } },
    ];

    // 4a. Un-enrolled TOTP + AAL1 JWT must fail closed (403 MFA_REQUIRED) for ALL 8 actions
    authFactors = [];
    for (const payload of actionPayloads) {
      const resp = await invokeApiHandler(adminWebsiteActionHandler, {
        method: 'POST',
        url: '/api/admin-website-action',
        headers: {
          authorization: `Bearer ${aal1Jwt}`,
          'content-type': 'application/json',
          origin: 'https://app.amaas.xyz',
          'x-forwarded-for': `10.1.0.${actionPayloads.indexOf(payload) + 1}`,
        },
        body: payload,
      });
      assert.equal(resp.statusCode, 403, `Expected 403 for un-enrolled AAL1 on ${payload.action}`);
      assert.equal(resp.body?.code, 'MFA_REQUIRED', `Expected MFA_REQUIRED on ${payload.action}`);
    }

    // 4b. Enrolled verified TOTP + AAL1 JWT must still fail closed (403 MFA_REQUIRED)
    authFactors = [{ factor_type: 'totp', status: 'verified' }];
    for (const payload of [
      actionPayloads[0],
      actionPayloads[5],
      actionPayloads[6],
      actionPayloads[7],
    ]) {
      const resp = await invokeApiHandler(adminWebsiteActionHandler, {
        method: 'POST',
        url: '/api/admin-website-action',
        headers: {
          authorization: `Bearer ${aal1Jwt}`,
          'content-type': 'application/json',
          origin: 'https://app.amaas.xyz',
          'x-forwarded-for': '10.2.0.1',
        },
        body: payload,
      });
      assert.equal(resp.statusCode, 403);
      assert.equal(resp.body?.code, 'MFA_REQUIRED');
    }

    // 4c. Non-authorized email with AAL2 must fail closed (403 FORBIDDEN_ADMIN_REQUIRED)
    const wrongEmailRes = await invokeApiHandler(adminWebsiteActionHandler, {
      method: 'POST',
      url: '/api/admin-website-action',
      headers: {
        authorization: `Bearer ${nonAdminAal2Jwt}`,
        'content-type': 'application/json',
        origin: 'https://app.amaas.xyz',
        'x-forwarded-for': '10.3.0.1',
      },
      body: { action: 'approve_payment', requestId: PAYMENT_REQ_ID },
    });
    assert.equal(wrongEmailRes.statusCode, 403);
    assert.equal(wrongEmailRes.body?.code, 'FORBIDDEN_ADMIN_REQUIRED');

    // 4d. Verified TOTP + AAL2 JWT succeeds and forwards admin AAL2 Bearer token to RPCs
    for (const payload of [actionPayloads[5], actionPayloads[6], actionPayloads[7]]) {
      const resp = await invokeApiHandler(adminWebsiteActionHandler, {
        method: 'POST',
        url: '/api/admin-website-action',
        headers: {
          authorization: `Bearer ${aal2Jwt}`,
          'content-type': 'application/json',
          origin: 'https://app.amaas.xyz',
          'x-forwarded-for': '10.4.0.1',
        },
        body: payload,
      });
      assert.equal(resp.statusCode, 200, `Expected 200 for verified AAL2 ${payload.action}, got ${resp.statusCode}`);
      assert.equal(resp.body?.success, true);
    }
    assert.equal(rpcAuthHeadersSeen.approve, `Bearer ${aal2Jwt}`);
    assert.equal(rpcAuthHeadersSeen.reject, `Bearer ${aal2Jwt}`);
    assert.equal(rpcAuthHeadersSeen.gateway, `Bearer ${aal2Jwt}`);

    const origGetSession = supabase!.auth.getSession.bind(supabase!.auth);
    const origGetUser = supabase!.auth.getUser.bind(supabase!.auth);
    const origGetAal = supabase!.auth.mfa.getAuthenticatorAssuranceLevel.bind(supabase!.auth.mfa);
    const origListFactors = supabase!.auth.mfa.listFactors.bind(supabase!.auth.mfa);
    const origRpc = supabase!.rpc.bind(supabase);
    (supabase! as any).rpc = async (fnName: string, args: any) => {
      if (fnName === 'is_admin') {
        return { data: true, error: null };
      }
      return origRpc(fnName, args);
    };

    (supabase!.auth as any).getSession = async () => ({
      data: {
        session: {
          access_token: aal1Jwt,
          user: {
            id: ADMIN_ID,
            email: 'official.amaas.dev@gmail.com',
            email_confirmed_at: '2026-01-01T00:00:00Z',
          },
        },
      },
      error: null,
    });
    (supabase!.auth as any).getUser = async () => ({
      data: {
        user: {
          id: ADMIN_ID,
          email: 'official.amaas.dev@gmail.com',
          email_confirmed_at: '2026-01-01T00:00:00Z',
        },
      },
      error: null,
    });
    (supabase!.auth.mfa as any).getAuthenticatorAssuranceLevel = async () => ({
      data: { currentLevel: 'aal1', nextLevel: 'aal2' },
      error: null,
    });
    (supabase!.auth.mfa as any).listFactors = async () => ({
      data: { totp: [{ id: 'factor-1', factor_type: 'totp', status: 'verified' }], all: [] },
      error: null,
    });

    const aal1ClientApprove = await adminApprovePaymentInDb(PAYMENT_REQ_ID);
    assert.equal(aal1ClientApprove.success, false);
    assert.equal(aal1ClientApprove.code, 'MFA_REQUIRED');

    const aal1ClientReject = await adminRejectPaymentInDb(PAYMENT_REQ_ID, 'Invalid slip');
    assert.equal(aal1ClientReject.success, false);

    const aal1ClientLifecycle = await adminUpdateWebsiteLifecycleInDb(WEBSITE_A_ID, 'suspend', 'Audit');
    assert.equal(aal1ClientLifecycle.success, false);

    const aal1ClientGateway = await adminUpdatePaymentGatewayConfigInDb('bkash', { isEnabled: false });
    assert.equal(aal1ClientGateway.success, false);

    // Promote client mock to AAL2 and simulate /api/admin-website-action unavailable (404 HTML) -> must fail closed, never fallback to direct RPC
    (supabase!.auth as any).getSession = async () => ({
      data: {
        session: {
          access_token: aal2Jwt,
          user: {
            id: ADMIN_ID,
            email: 'official.amaas.dev@gmail.com',
            email_confirmed_at: '2026-01-01T00:00:00Z',
          },
        },
      },
      error: null,
    });
    (supabase!.auth.mfa as any).getAuthenticatorAssuranceLevel = async () => ({
      data: { currentLevel: 'aal2', nextLevel: 'aal2' },
      error: null,
    });

    let directRpcCalled = false;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('/rest/v1/rpc/admin_')) {
        directRpcCalled = true;
      }
      if (url.includes('/rest/v1/profiles')) {
        return new Response(
          JSON.stringify({ id: ADMIN_ID, email: 'official.amaas.dev@gmail.com', role: 'admin' }),
          { status: 200 }
        );
      }
      if (url.includes('/api/admin-website-action')) {
        return new Response('<html>404 Not Found</html>', {
          status: 404,
          headers: { 'Content-Type': 'text/html' },
        });
      }
      return new Response(JSON.stringify({}), { status: 200 });
    }) as typeof fetch;

    const unreachableApprove = await adminApprovePaymentInDb(PAYMENT_REQ_ID);
    assert.equal(unreachableApprove.success, false);
    assert.equal(directRpcCalled, false);

    (supabase!.auth as any).getSession = origGetSession;
    (supabase!.auth as any).getUser = origGetUser;
    (supabase!.auth.mfa as any).getAuthenticatorAssuranceLevel = origGetAal;
    (supabase!.auth.mfa as any).listFactors = origListFactors;
    (supabase! as any).rpc = origRpc;
  } finally {
    globalThis.fetch = realFetch;
  }
  console.log('✓ Test 4 Passed: Strict AAL2 MFA enforcement & fail-closed admin routing verified');

  console.log('\n🎉 ALL PHASE 4 PRODUCTION BLOCKER REMEDIATION TESTS PASSED!');
}

runTests().catch((err) => {
  console.error('❌ Test suite failed:', err);
  process.exit(1);
});
