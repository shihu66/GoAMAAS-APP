import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type {
  MerchantCheckoutSettings,
  SubscribedWebsite,
  WebsiteBlogPost,
  WebsiteBlogPostDraftInput,
} from '../src/types';
import {
  BLOG_SUBSCRIPTION_REQUIRED_MESSAGE,
  evaluateWebsiteBlogSubscriptionAccess,
} from '../src/lib/paymentWorkflow';

const OWNER_A_ID = '11111111-1111-4111-8111-111111111111';
const OWNER_B_ID = '22222222-2222-4222-8222-222222222222';
const STRANGER_ID = '33333333-3333-4333-8333-333333333333';
const ADMIN_ID = '44444444-4444-4444-8444-444444444444';
const STORE_A_ID = '55555555-5555-4555-8555-555555555555';
const STORE_B_ID = '66666666-6666-4666-8666-666666666666';
const WEBSITE_A_ID = '77777777-7777-4777-8777-777777777777';
const WEBSITE_B_ID = '88888888-8888-4888-8888-888888888888';
const PRODUCT_A_ID = '99999999-9999-4999-8999-999999999999';
const PRODUCT_B_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

function makeMockJwt(userId: string, email: string): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(
    JSON.stringify({
      sub: userId,
      email,
      aud: 'authenticated',
      role: 'authenticated',
      exp: Math.floor(Date.now() / 1000) + 3600,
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

async function runTests(): Promise<void> {
  console.log('=== BLOG SUBSCRIPTION & MERCHANT PAYMENT/DELIVERY TEST SUITE ===');

  process.env.VITE_SUPABASE_URL = 'https://mockproj.supabase.co';
  process.env.VITE_SUPABASE_ANON_KEY = 'anon-key-test';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-test';

  const {
    supabase,
    createWebsiteBlogPostInDb,
    updateWebsiteBlogPostInDb,
    deleteWebsiteBlogPostInDb,
    updateWebsiteBlogConfigInDb,
    fetchWebsiteBlogPostsFromDb,
    normalizeResolvedPublicSitePayload,
  } = await import('../src/lib/supabase');
  const { mapResolvedPublicWebsitePayload } = await import('../src/lib/storefrontSync');
  const { WebsitePreviewRenderer } = await import(
    '../src/components/website/WebsitePreviewRenderer'
  );
  const { default: merchantPaymentSettingsHandler } = await import(
    '../api/merchant-payment-settings'
  );
  const { default: resolveTenantHandler } = await import('../api/resolve-tenant');
  const { default: publicOrderHandler } = await import('../api/public-order');

  // ---------------------------------------------------------------------------
  // 1. Evaluate active subscription predicate states
  // ---------------------------------------------------------------------------
  const activeSite: Partial<SubscribedWebsite> = {
    id: WEBSITE_A_ID,
    storeId: STORE_A_ID,
    subdomain: 'storea',
    businessName: 'Store A',
    subscriptionStatus: 'active',
    paymentStatus: 'paid',
    deploymentStatus: 'live',
    currentPeriodEnd: '2099-01-01T00:00:00Z',
  };
  assert.equal(evaluateWebsiteBlogSubscriptionAccess(activeSite).allowed, true);

  const deniedStates: Array<{ label: string; site: Partial<SubscribedWebsite> | null }> = [
    { label: 'no website', site: null },
    { label: 'expired period', site: { ...activeSite, currentPeriodEnd: '2020-01-01T00:00:00Z' } },
    { label: 'grace_period', site: { ...activeSite, subscriptionStatus: 'grace_period' } },
    { label: 'past_due', site: { ...activeSite, subscriptionStatus: 'past_due' } },
    { label: 'unpaid', site: { ...activeSite, paymentStatus: 'unpaid' as any } },
    { label: 'pending_review', site: { ...activeSite, paymentStatus: 'pending_review' } },
    { label: 'failed payment', site: { ...activeSite, paymentStatus: 'failed' } },
    { label: 'draft subscription', site: { ...activeSite, subscriptionStatus: 'draft' } },
    { label: 'suspended subscription', site: { ...activeSite, subscriptionStatus: 'suspended' } },
    { label: 'suspended deployment', site: { ...activeSite, deploymentStatus: 'suspended' } },
    { label: 'cancelled subscription', site: { ...activeSite, subscriptionStatus: 'cancelled' } },
  ];

  for (const item of deniedStates) {
    const res = evaluateWebsiteBlogSubscriptionAccess(item.site);
    assert.equal(res.allowed, false, `Expected blog denial for state: ${item.label}`);
    assert.equal(res.message, BLOG_SUBSCRIPTION_REQUIRED_MESSAGE);
  }
  console.log('✓ Test 1 Passed: Website blog subscription predicate covers all active/inactive/expired states');

  // ---------------------------------------------------------------------------
  // 2. DB Helpers enforce subscription + strict merchant ownership + admin block + post preservation
  // ---------------------------------------------------------------------------
  const dbState: {
    authUser: { id: string; email: string } | null;
    websites: Record<string, any>;
    stores: Record<string, any>;
    posts: any[];
    storeMembers: Array<{ id: string; store_id: string; user_id: string; status: string }>;
    forceStoreLookupError: boolean;
    merchantCheckoutRows: Record<string, any>;
    secretRows: Record<string, any>;
    products: Record<string, any>;
    orders: any[];
  } = {
    authUser: { id: OWNER_A_ID, email: 'ownera@example.com' },
    websites: {
      [WEBSITE_A_ID]: {
        id: WEBSITE_A_ID,
        user_id: OWNER_A_ID,
        store_id: STORE_A_ID,
        subdomain: 'storea',
        business_name: 'Store A',
        status: 'active',
        payment_status: 'paid',
        deployment_status: 'live',
        current_period_end: '2099-01-01T00:00:00Z',
        config: {
          businessName: 'Store A',
          niche: 'fashion',
          servicesOrProducts: [
            {
              id: PRODUCT_A_ID,
              productId: PRODUCT_A_ID,
              name: 'Artisan Jacket',
              sku: 'AJ-01',
              price: '৳2,000',
              priceNumeric: 2000,
              discountPrice: 1500,
              stock: 20,
              inStock: true,
              isVisible: true,
            },
          ],
        },
      },
      [WEBSITE_B_ID]: {
        id: WEBSITE_B_ID,
        user_id: OWNER_B_ID,
        store_id: STORE_B_ID,
        subdomain: 'storeb',
        business_name: 'Store B',
        status: 'active',
        payment_status: 'paid',
        deployment_status: 'live',
        current_period_end: '2099-01-01T00:00:00Z',
        config: {
          businessName: 'Store B',
          niche: 'electronics',
          servicesOrProducts: [
            {
              id: PRODUCT_B_ID,
              productId: PRODUCT_B_ID,
              name: 'Wireless Earbuds',
              sku: 'WE-02',
              price: '৳1,000',
              priceNumeric: 1000,
              stock: 15,
              inStock: true,
              isVisible: true,
            },
          ],
        },
      },
    },
    stores: {
      [STORE_A_ID]: {
        id: STORE_A_ID,
        owner_id: OWNER_A_ID,
        name: 'Store A',
        slug: 'store-a',
        category: 'Fashion',
        currency: '৳',
        phone: '01700000111',
        address: 'Banani, Dhaka',
        created_at: '2026-01-01T00:00:00Z',
      },
      [STORE_B_ID]: {
        id: STORE_B_ID,
        owner_id: OWNER_B_ID,
        name: 'Store B',
        slug: 'store-b',
        category: 'Electronics',
        currency: '৳',
        phone: '01800000222',
        address: 'Agrabad, Chattogram',
        created_at: '2026-01-02T00:00:00Z',
      },
    },
    posts: [],
    storeMembers: [],
    forceStoreLookupError: false,
    merchantCheckoutRows: {},
    secretRows: {},
    products: {
      [PRODUCT_A_ID]: {
        id: PRODUCT_A_ID,
        store_id: STORE_A_ID,
        name: 'Artisan Jacket',
        sku: 'AJ-01',
        price: 2000,
        discount_price: 1500,
        stock: 20,
        status: 'active',
        category: 'Apparel',
      },
      [PRODUCT_B_ID]: {
        id: PRODUCT_B_ID,
        store_id: STORE_B_ID,
        name: 'Wireless Earbuds',
        sku: 'WE-02',
        price: 1000,
        discount_price: null,
        stock: 15,
        status: 'active',
        category: 'Audio',
      },
    },
    orders: [],
  };

  const origFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = String(input);
    const method = (init?.method || 'GET').toUpperCase();
    const headersMap: Record<string, string> = {};
    if (init?.headers) {
      if (init.headers instanceof Headers) {
        init.headers.forEach((v, k) => (headersMap[k.toLowerCase()] = v));
      } else if (Array.isArray(init.headers)) {
        for (const [k, v] of init.headers) headersMap[String(k).toLowerCase()] = String(v);
      } else {
        for (const [k, v] of Object.entries(init.headers)) headersMap[k.toLowerCase()] = String(v);
      }
    }

    if (url.includes('/auth/v1/user')) {
      const authHeader = headersMap['authorization'] || '';
      const bearer = authHeader.replace(/^Bearer\s+/i, '').trim();
      if (bearer && bearer.split('.').length === 3) {
        try {
          const payload = JSON.parse(Buffer.from(bearer.split('.')[1], 'base64url').toString('utf8'));
          if (payload?.sub) {
            return new Response(
              JSON.stringify({
                id: payload.sub,
                email: payload.email || 'user@example.com',
                aud: 'authenticated',
                role: 'authenticated',
                app_metadata: {},
                user_metadata: {},
              }),
              { status: 200, headers: { 'content-type': 'application/json' } }
            );
          }
        } catch {}
      }
      if (!dbState.authUser) {
        return new Response(JSON.stringify({ message: 'Auth missing' }), { status: 401 });
      }
      return new Response(
        JSON.stringify({
          id: dbState.authUser.id,
          email: dbState.authUser.email,
          aud: 'authenticated',
          role: 'authenticated',
          app_metadata: {},
          user_metadata: {},
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }

    if (url.includes('/rest/v1/subscribed_websites')) {
      if (method === 'PATCH') {
        const match = url.match(/id=eq\.([a-f0-9-]+)/i);
        const id = match ? match[1] : '';
        const body = init?.body ? JSON.parse(String(init.body)) : {};
        if (dbState.websites[id]) {
          dbState.websites[id] = { ...dbState.websites[id], ...body };
        }
        return new Response(JSON.stringify([dbState.websites[id]]), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }

      const idMatch = url.match(/id=eq\.([a-f0-9-]+)/i);
      const subMatch = url.match(/subdomain=eq\.([a-z0-9-]+)/i);
      let matched: any[] = Object.values(dbState.websites);
      if (idMatch) {
        matched = matched.filter((w) => w.id === idMatch[1]);
      } else if (subMatch) {
        matched = matched.filter((w) => w.subdomain === subMatch[1]);
      }
      if (url.includes('Accept=application%2Fvnd.pgrst.object') || headersMap['accept']?.includes('vnd.pgrst.object')) {
        return new Response(JSON.stringify(matched[0] || null), {
          status: matched[0] ? 200 : 406,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(JSON.stringify(matched), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }

    if (url.includes('/rest/v1/stores')) {
      if (dbState.forceStoreLookupError) {
        return new Response(
          JSON.stringify({ code: '57014', message: 'canceling statement due to statement timeout' }),
          { status: 500, headers: { 'content-type': 'application/json' } }
        );
      }

      const parsedUrl = new URL(url);
      const validStoreColumns = new Set([
        'id',
        'owner_id',
        'name',
        'slug',
        'category',
        'currency',
        'phone',
        'address',
        'created_at',
      ]);
      const selectParam = parsedUrl.searchParams.get('select');
      const requestedCols =
        selectParam && selectParam !== '*'
          ? selectParam.split(',').map((c) => c.trim()).filter(Boolean)
          : Array.from(validStoreColumns);
      for (const col of requestedCols) {
        if (!validStoreColumns.has(col)) {
          return new Response(
            JSON.stringify({
              code: '42703',
              details: null,
              hint: null,
              message: `column stores.${col} does not exist`,
            }),
            { status: 400, headers: { 'content-type': 'application/json' } }
          );
        }
      }

      const idEq = parsedUrl.searchParams.get('id')?.replace(/^eq\./, '');
      const ownerEq = parsedUrl.searchParams.get('owner_id')?.replace(/^eq\./, '');
      let matched = Object.values(dbState.stores);
      if (idEq) matched = matched.filter((s: any) => s.id === idEq);
      if (ownerEq) matched = matched.filter((s: any) => s.owner_id === ownerEq);
      const projected = matched.map((row: any) => {
        const out: Record<string, any> = {};
        for (const col of requestedCols) {
          if (col in row) out[col] = row[col];
        }
        return out;
      });
      return new Response(JSON.stringify(projected), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }

    if (url.includes('/rest/v1/store_members')) {
      const parsedUrl = new URL(url);
      const storeEq = parsedUrl.searchParams.get('store_id')?.replace(/^eq\./, '');
      const userEq = parsedUrl.searchParams.get('user_id')?.replace(/^eq\./, '');
      const statusEq = parsedUrl.searchParams.get('status')?.replace(/^eq\./, '');
      const matched = dbState.storeMembers.filter(
        (m) =>
          (!storeEq || m.store_id === storeEq) &&
          (!userEq || m.user_id === userEq) &&
          (!statusEq || m.status === statusEq)
      );
      return new Response(JSON.stringify(matched), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }

    if (url.includes('/rest/v1/website_blog_posts')) {
      if (method === 'POST') {
        const body = init?.body ? JSON.parse(String(init.body)) : {};
        const post = {
          id: `post-${dbState.posts.length + 1}`,
          ...body,
          created_at: '2026-12-01T10:00:00Z',
          updated_at: '2026-12-01T10:00:00Z',
        };
        dbState.posts.push(post);
        return new Response(JSON.stringify(post), {
          status: 201,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (method === 'PATCH') {
        const idMatch = url.match(/id=eq\.([a-z0-9-]+)/i);
        const body = init?.body ? JSON.parse(String(init.body)) : {};
        const post = dbState.posts.find((p) => p.id === idMatch?.[1]);
        if (post) Object.assign(post, body);
        return new Response(JSON.stringify(post || null), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (method === 'DELETE') {
        const idMatch = url.match(/id=eq\.([a-z0-9-]+)/i);
        dbState.posts = dbState.posts.filter((p) => p.id !== idMatch?.[1]);
        return new Response(JSON.stringify([]), { status: 200 });
      }
      const wMatch = url.match(/website_id=eq\.([a-f0-9-]+)/i);
      const statusPub = url.includes('status=eq.published');
      const filtered = dbState.posts.filter(
        (p) => (!wMatch || p.website_id === wMatch[1]) && (!statusPub || p.status === 'published')
      );
      return new Response(JSON.stringify(filtered), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }

    if (url.includes('/rest/v1/merchant_checkout_settings')) {
      if (method === 'POST') {
        const body = init?.body ? JSON.parse(String(init.body)) : {};
        dbState.merchantCheckoutRows[body.website_id] = body;
        return new Response(JSON.stringify([body]), { status: 201 });
      }
      const wMatch = url.match(/website_id=eq\.([a-f0-9-]+)/i);
      const row = wMatch ? dbState.merchantCheckoutRows[wMatch[1]] : null;
      return new Response(JSON.stringify(row ? [row] : []), { status: 200 });
    }

    if (url.includes('/rest/v1/merchant_payment_gateway_secrets')) {
      if (method === 'POST') {
        const body = init?.body ? JSON.parse(String(init.body)) : {};
        dbState.secretRows[`${body.website_id}:${body.provider}`] = body;
        return new Response(JSON.stringify([body]), { status: 201 });
      }
      const wMatch = url.match(/website_id=eq\.([a-f0-9-]+)/i);
      const rows = Object.values(dbState.secretRows).filter((r: any) => !wMatch || r.website_id === wMatch[1]);
      return new Response(JSON.stringify(rows), { status: 200 });
    }

    if (url.includes('/rest/v1/rpc/get_published_website_by_subdomain')) {
      const body = init?.body ? JSON.parse(String(init.body)) : {};
      const sub = String(body.p_subdomain || '').trim().toLowerCase();
      const siteRow = Object.values(dbState.websites).find(
        (w: any) => String(w.subdomain || '').toLowerCase() === sub
      );
      if (!siteRow) {
        return new Response(JSON.stringify({ found: false }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(
        JSON.stringify({
          found: true,
          site: {
            id: siteRow.id,
            storeId: siteRow.store_id,
            subdomain: siteRow.subdomain,
            businessName: siteRow.business_name,
            subscriptionStatus: siteRow.status,
            paymentStatus: siteRow.payment_status,
            deploymentStatus: siteRow.deployment_status,
            currentPeriodEnd: siteRow.current_period_end,
            ...(siteRow.config || {}),
          },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }

    if (url.includes('/rest/v1/products')) {
      if (method === 'PATCH') {
        const idMatch = url.match(/id=eq\.([a-f0-9-]+)/i);
        const body = init?.body ? JSON.parse(String(init.body)) : {};
        const prod = idMatch ? dbState.products[idMatch[1]] : null;
        if (prod) {
          Object.assign(prod, body);
          return new Response(JSON.stringify([prod]), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
        return new Response(JSON.stringify([]), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      const storeMatch = url.match(/store_id=eq\.([a-f0-9-]+)/i);
      const storeId = storeMatch ? storeMatch[1] : '';
      const rows = Object.values(dbState.products).filter((p: any) => p.store_id === storeId);
      return new Response(JSON.stringify(rows), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }

    if (url.includes('/rest/v1/rpc/create_public_website_order')) {
      const args = init?.body ? JSON.parse(String(init.body)) : {};
      const orderId = `ord-${dbState.orders.length + 1}`;
      const newOrder = {
        id: orderId,
        order_number: args.p_order_number || `ORD-${dbState.orders.length + 1}`,
        store_id: args.p_store_id,
        website_id: args.p_website_id,
        customer_name: args.p_customer_name,
        customer_phone: args.p_customer_phone,
        customer_email: args.p_customer_email,
        shipping_address: args.p_shipping_address,
        city: args.p_city,
        delivery_area: args.p_delivery_area,
        delivery_method: args.p_delivery_method,
        delivery_instructions: args.p_delivery_instructions,
        notes: args.p_notes,
        payment_method: args.p_payment_method,
        payment_status: 'pending',
        status: 'pending',
        subtotal: Number(args.p_subtotal) || 0,
        delivery_fee: Number(args.p_delivery_fee) || 0,
        total: Number(args.p_total) || 0,
        items: args.p_items || [],
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };
      dbState.orders.push(newOrder);
      return new Response(
        JSON.stringify({
          success: true,
          idempotent: false,
          order: newOrder,
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }

    if (url.includes('/rest/v1/orders')) {
      if (method === 'POST') {
        const body = init?.body ? JSON.parse(String(init.body)) : {};
        const orderId = `ord-${dbState.orders.length + 1}`;
        const savedOrder = {
          id: orderId,
          ...body,
          created_at: new Date().toISOString(),
        };
        dbState.orders.push(savedOrder);
        return new Response(JSON.stringify([savedOrder]), {
          status: 201,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (method === 'PATCH') {
        const idMatch = url.match(/id=eq\.([a-z0-9-]+)/i);
        const body = init?.body ? JSON.parse(String(init.body)) : {};
        const ord = dbState.orders.find((o) => o.id === idMatch?.[1]);
        if (ord) Object.assign(ord, body);
        return new Response(JSON.stringify(ord ? [ord] : []), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      const orderNumMatch = url.match(/order_number=eq\.([^&]+)/i);
      const storeMatch = url.match(/store_id=eq\.([a-f0-9-]+)/i);
      const filteredOrders = dbState.orders.filter(
        (o) =>
          (!storeMatch || o.store_id === storeMatch[1]) &&
          (!orderNumMatch || o.order_number === decodeURIComponent(orderNumMatch[1]))
      );
      return new Response(JSON.stringify(filteredOrders), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }

    return new Response(JSON.stringify([]), { status: 200 });
  }) as typeof fetch;

  try {
    await supabase!.auth.setSession({
      access_token: makeMockJwt(OWNER_A_ID, 'ownera@example.com'),
      refresh_token: 'rt',
    });

    const draftInput: WebsiteBlogPostDraftInput = {
      websiteId: WEBSITE_A_ID,
      title: 'Store A Editorial Post',
      slug: 'store-a-editorial-post',
      content: 'Written while Store A subscription is active.',
      status: 'published',
    };

    // Active site allows create + update + config update
    const created = await createWebsiteBlogPostInDb(draftInput);
    assert.ok(created.data?.id, 'Active website owner can create blog post');

    const cfgOk = await updateWebsiteBlogConfigInDb(WEBSITE_A_ID, {
      enabled: true,
      title: 'Store A Journal',
      description: 'Active blog',
    });
    assert.equal(cfgOk.error, null, 'Active website owner can update blog config');

    // Expire website -> writes denied with exact message, historical posts preserved read-only!
    dbState.websites[WEBSITE_A_ID].current_period_end = '2020-01-01T00:00:00Z';
    const createExpired = await createWebsiteBlogPostInDb(draftInput);
    assert.equal(createExpired.data, null);
    assert.equal(createExpired.error?.message, BLOG_SUBSCRIPTION_REQUIRED_MESSAGE);

    const updateExpired = await updateWebsiteBlogPostInDb(created.data!.id, {
      title: 'Edited while expired',
    });
    assert.equal(updateExpired.data, null);
    assert.equal(updateExpired.error?.message, BLOG_SUBSCRIPTION_REQUIRED_MESSAGE);

    const deleteExpired = await deleteWebsiteBlogPostInDb(created.data!.id);
    assert.equal(deleteExpired.error?.message, BLOG_SUBSCRIPTION_REQUIRED_MESSAGE);

    const cfgExpired = await updateWebsiteBlogConfigInDb(WEBSITE_A_ID, {
      enabled: false,
      explicitlyDisabled: true,
    });
    assert.equal(cfgExpired.error?.message, BLOG_SUBSCRIPTION_REQUIRED_MESSAGE);

    const preservedPosts = await fetchWebsiteBlogPostsFromDb(WEBSITE_A_ID);
    assert.equal(preservedPosts.data?.length, 1, 'Historical blog posts must NEVER be deleted on expiry');

    // Renew subscription -> write access restores cleanly
    dbState.websites[WEBSITE_A_ID].current_period_end = '2099-01-01T00:00:00Z';
    const updateRenewed = await updateWebsiteBlogPostInDb(created.data!.id, {
      title: 'Updated after renewal',
    });
    assert.ok(updateRenewed.data, 'Renewed subscription must restore blog editing');

    // Admin oversight account is strictly denied from authoring merchant blog posts!
    dbState.authUser = { id: ADMIN_ID, email: 'official.amaas.dev@gmail.com' };
    await supabase!.auth.setSession({
      access_token: makeMockJwt(ADMIN_ID, 'official.amaas.dev@gmail.com'),
      refresh_token: 'rt',
    });
    const adminCreate = await createWebsiteBlogPostInDb(draftInput);
    assert.equal(adminCreate.data, null);
    assert.ok(
      adminCreate.error?.message.includes('Unauthorized'),
      'Admin oversight user must be denied from writing merchant blog posts'
    );
    console.log('✓ Test 2 Passed: Subscription gates, expiry preservation, renewal recovery, & admin exclusion enforced');

    // -------------------------------------------------------------------------
    // 3. Storefront Blog UI gating (active vs expired)
    // -------------------------------------------------------------------------
    const samplePost: WebsiteBlogPost = {
      id: 'post-ui-1',
      websiteId: WEBSITE_A_ID,
      title: 'Care Guide',
      slug: 'care-guide',
      content: 'Details inside.',
      status: 'published',
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    };
    const expiredUiHtml = renderToStaticMarkup(
      React.createElement(WebsitePreviewRenderer, {
        site: {
          ...activeSite,
          currentPeriodEnd: '2020-01-01T00:00:00Z',
          blogConfig: { enabled: true, title: 'Journal', description: '' },
          blogPosts: [samplePost],
        },
        isPublicView: true,
        blogViewMode: 'listing',
        blogListingHref: '/blog',
        storeHomeHref: '/',
      })
    );
    assert.ok(
      !expiredUiHtml.includes('storefront-desktop-blog-link') &&
        !expiredUiHtml.includes('storefront-hero-blog-button') &&
        expiredUiHtml.includes('storefront-blog-unavailable') &&
        !expiredUiHtml.includes('Care Guide'),
      'Expired website storefront must hide Blog nav/CTA and block /blog listing content'
    );
    console.log('✓ Test 3 Passed: Storefront UI hides blog navigation and blocks /blog routes when subscription inactive');

    // -------------------------------------------------------------------------
    // 4. Merchant Payment & Delivery Settings API Ownership, Validation & Secret Isolation
    // -------------------------------------------------------------------------
    const ownerAJwt = makeMockJwt(OWNER_A_ID, 'ownera@example.com');
    const strangerJwt = makeMockJwt(STRANGER_ID, 'stranger@example.com');

    // Unauthenticated rejected
    const unauthSettings = await invokeApiHandler(merchantPaymentSettingsHandler, {
      method: 'GET',
      url: `/api/merchant-payment-settings?websiteId=${WEBSITE_A_ID}`,
    });
    assert.equal(unauthSettings.statusCode, 401);

    // Non-owner stranger rejected
    const strangerSave = await invokeApiHandler(merchantPaymentSettingsHandler, {
      method: 'PUT',
      url: '/api/merchant-payment-settings',
      headers: { authorization: `Bearer ${strangerJwt}` },
      body: { websiteId: WEBSITE_A_ID, checkoutSettings: { paymentMethods: [] } },
    });
    assert.equal(strangerSave.statusCode, 403);

    // Fail closed: plaintext gatewaySecrets submission must be rejected (501) and never written to DB!
    const rejectedSecretsSave = await invokeApiHandler(merchantPaymentSettingsHandler, {
      method: 'PUT',
      url: '/api/merchant-payment-settings',
      headers: { authorization: `Bearer ${ownerAJwt}` },
      body: {
        websiteId: WEBSITE_A_ID,
        checkoutSettings: {
          configured: true,
          paymentMethods: [
            {
              id: 'pm-bkash-manual',
              provider: 'bkash',
              mode: 'manual',
              label: 'bKash Personal',
              enabled: true,
              receivingNumber: '01700000111',
              walletType: 'personal',
              instructions: 'Send money and enter TrxID.',
              requiresTransactionId: true,
            },
          ],
          deliverySettings: { enabled: true },
        },
        gatewaySecrets: [
          {
            provider: 'sslcommerz',
            environment: 'sandbox',
            storeId: 'secret_store_id_abc',
            storePassword: 'super_secret_password_xyz',
          },
        ],
      },
    });
    assert.equal(rejectedSecretsSave.statusCode, 501);
    assert.equal(rejectedSecretsSave.body.code, 'GATEWAY_CREDENTIAL_STORAGE_DISABLED');
    assert.equal(
      dbState.secretRows[`${WEBSITE_A_ID}:sslcommerz`],
      undefined,
      'Fail-closed policy: plaintext gateway secrets must NEVER be persisted into merchant_payment_gateway_secrets'
    );

    // Fail closed: enabling an unverified API gateway method must be rejected (422)
    const rejectedApiEnableSave = await invokeApiHandler(merchantPaymentSettingsHandler, {
      method: 'PUT',
      url: '/api/merchant-payment-settings',
      headers: { authorization: `Bearer ${ownerAJwt}` },
      body: {
        websiteId: WEBSITE_A_ID,
        checkoutSettings: {
          configured: true,
          paymentMethods: [
            {
              id: 'pm-ssl-api',
              provider: 'sslcommerz',
              mode: 'api',
              label: 'SSLCommerz',
              enabled: true,
              apiConfigured: true,
            },
          ],
          deliverySettings: { enabled: true },
        },
      },
    });
    assert.equal(rejectedApiEnableSave.statusCode, 422);
    assert.equal(rejectedApiEnableSave.body.code, 'API_GATEWAY_CHECKOUT_DISABLED');

    // Owner A configures bKash Manual + disabled SSLCommerz card + custom Delivery Settings (inside ৳75, outside ৳150, pickup disabled, free over ৳2500)
    const storeACheckoutSettings: MerchantCheckoutSettings = {
      configured: true,
      paymentMethods: [
        {
          id: 'pm-bkash-manual',
          provider: 'bkash',
          mode: 'manual',
          label: 'bKash Personal',
          enabled: true,
          receivingNumber: '01700000111',
          walletType: 'personal',
          instructions: 'Send money and enter TrxID.',
          requiresTransactionId: true,
        },
        {
          id: 'pm-ssl-api',
          provider: 'sslcommerz',
          mode: 'api',
          label: 'SSLCommerz',
          enabled: false,
          apiConfigured: false,
          apiProviderVerified: true, // Spoof attempt from client must be stripped to false!
        },
        {
          id: 'pm-cod-disabled',
          provider: 'cod',
          mode: 'manual',
          label: 'Cash on Delivery (COD)',
          enabled: false,
        },
      ],
      deliverySettings: {
        enabled: true,
        insideCityLabel: 'Dhaka City Express',
        insideCityCharge: 75,
        outsideCityLabel: 'Nationwide Courier',
        outsideCityCharge: 150,
        storePickupEnabled: false,
        storePickupLabel: 'Store Pickup',
        freeDeliveryThreshold: 2500,
        extraZones: [
          {
            id: 'zone-savar',
            key: 'savar_hub',
            label: 'Savar / Gazipur Hub',
            fee: 95,
            enabled: true,
            matchCities: ['savar', 'gazipur'],
          },
        ],
        deliveryInstructions: 'Deliveries ship daily at 4 PM.',
      },
    };

    const ownerSaveRes = await invokeApiHandler(merchantPaymentSettingsHandler, {
      method: 'PUT',
      url: '/api/merchant-payment-settings',
      headers: { authorization: `Bearer ${ownerAJwt}` },
      body: {
        websiteId: WEBSITE_A_ID,
        checkoutSettings: storeACheckoutSettings,
      },
    });
    assert.equal(ownerSaveRes.statusCode, 200);
    assert.equal(ownerSaveRes.body.success, true);
    assert.equal(ownerSaveRes.body.apiIntegrationLive, false);
    assert.equal(ownerSaveRes.body.apiGatewaySavingEnabled, false);

    // Ensure ZERO secrets leaked into subscribed_websites.config, merchant_checkout_settings, API response, or resolve-tenant!
    const serializedConfig = JSON.stringify(dbState.websites[WEBSITE_A_ID].config || {});
    const serializedResponse = JSON.stringify(ownerSaveRes.body);
    assert.ok(
      !serializedConfig.includes('super_secret_password_xyz') &&
        !serializedConfig.includes('secret_store_id_abc') &&
        !serializedResponse.includes('super_secret_password_xyz') &&
        !serializedResponse.includes('secret_store_id_abc'),
      'Raw API secrets must NEVER appear in subscribed_websites.config or API responses'
    );

    const sslStoredMethod = dbState.websites[WEBSITE_A_ID].config.checkoutSettings.paymentMethods.find(
      (m: any) => m.provider === 'sslcommerz'
    );
    assert.equal(sslStoredMethod.enabled, false, 'Unverified API gateway method must remain disabled');
    assert.equal(sslStoredMethod.apiConfigured, false, 'Unverified API gateway method must remain unconfigured');
    assert.equal(sslStoredMethod.apiProviderVerified, false, 'Client-spoofed apiProviderVerified must be forced false');
    assert.equal(
      dbState.secretRows[`${WEBSITE_A_ID}:sslcommerz`],
      undefined,
      'Zero plaintext gateway secret records should exist'
    );

    // Verify Store B has 0 enabled payment methods -> resolve-tenant + full storefront mapper renders unavailable notice without fake COD!
    const resolveStoreBInit = await invokeApiHandler(resolveTenantHandler, {
      method: 'GET',
      url: '/api/resolve-tenant?subdomain=storeb',
    });
    assert.equal(resolveStoreBInit.statusCode, 200);
    const mappedStoreBInit = mapResolvedPublicWebsitePayload(
      normalizeResolvedPublicSitePayload(resolveStoreBInit.body.site)
    );
    const zeroMethodsHtml = renderToStaticMarkup(
      React.createElement(WebsitePreviewRenderer, {
        site: mappedStoreBInit,
        isPublicView: true,
      })
    );
    assert.ok(
      zeroMethodsHtml.includes('storefront-checkout-unavailable') &&
        !zeroMethodsHtml.includes('value="Cash on Delivery (COD)"') &&
        !zeroMethodsHtml.includes('01700000111'),
      'Storefront with zero enabled payment methods must display unavailable notice and isolate tenants'
    );

    // Verify resolve-tenant strips secrets and full client storefront mapper preserves checkoutSettings into WebsitePreviewRenderer!
    const resolveRes = await invokeApiHandler(resolveTenantHandler, {
      method: 'GET',
      url: '/api/resolve-tenant?subdomain=storea',
    });
    assert.equal(resolveRes.statusCode, 200);
    assert.ok(resolveRes.body.site?.checkoutSettings);
    assert.equal(resolveRes.body.site.checkoutSettings.paymentMethods.length, 3);
    assert.ok(!JSON.stringify(resolveRes.body).includes('super_secret_password_xyz'));

    const normalizedPublicPayload = normalizeResolvedPublicSitePayload(resolveRes.body.site);
    const mappedPublicSite = mapResolvedPublicWebsitePayload(normalizedPublicPayload);
    assert.ok(
      mappedPublicSite.checkoutSettings,
      'mapResolvedPublicWebsitePayload / resolvePublicWebsite must preserve checkoutSettings on live SubscribedWebsite'
    );
    assert.equal(mappedPublicSite.checkoutSettings!.paymentMethods.length, 3);
    assert.ok(!JSON.stringify(mappedPublicSite).includes('super_secret_password_xyz'));

    const liveStorefrontHtml = renderToStaticMarkup(
      React.createElement(WebsitePreviewRenderer, {
        site: mappedPublicSite,
        isPublicView: true,
      })
    );
    assert.ok(
      liveStorefrontHtml.includes('checkout-payment-method-select') &&
        liveStorefrontHtml.includes('bKash Personal') &&
        liveStorefrontHtml.includes('01700000111') &&
        liveStorefrontHtml.includes('checkout-payment-reference-input') &&
        !liveStorefrontHtml.includes('storefront-checkout-unavailable') &&
        !liveStorefrontHtml.includes('Cash on Delivery (COD)') &&
        !liveStorefrontHtml.includes('super_secret_password_xyz'),
      'Live public storefront must render enabled manual bKash payment method, receiving number & TrxID field, and hide disabled COD & secrets'
    );

    // Verify fresher config.checkoutSettings is NOT shadowed by an older/empty merchant_checkout_settings row
    dbState.merchantCheckoutRows[WEBSITE_A_ID] = {
      website_id: WEBSITE_A_ID,
      store_id: STORE_A_ID,
      payment_methods: [],
      delivery_settings: storeACheckoutSettings.deliverySettings,
      updated_at: '2020-01-01T00:00:00.000Z',
    };
    const resolveNewerConfigRes = await invokeApiHandler(resolveTenantHandler, {
      method: 'GET',
      url: '/api/resolve-tenant?subdomain=storea',
    });
    assert.equal(resolveNewerConfigRes.statusCode, 200);
    assert.equal(
      resolveNewerConfigRes.body.site?.checkoutSettings?.paymentMethods?.length,
      3,
      'Older/empty merchant_checkout_settings row must not shadow newer saved config.checkoutSettings'
    );

    // Restore valid merchant_checkout_settings row for downstream order tests
    dbState.merchantCheckoutRows[WEBSITE_A_ID] = {
      website_id: WEBSITE_A_ID,
      store_id: STORE_A_ID,
      payment_methods: ownerSaveRes.body.checkoutSettings.paymentMethods,
      delivery_settings: ownerSaveRes.body.checkoutSettings.deliverySettings,
      updated_at: ownerSaveRes.body.checkoutSettings.updatedAt,
    };

    console.log('✓ Test 4 Passed: Merchant payment-delivery API authorization, strict secret isolation, and end-to-end storefront hydration verified');

    // -------------------------------------------------------------------------
    // 5. Public Order Checkout Server Validation, Cross-Tenant Enforcement & Dynamic Pricing
    // -------------------------------------------------------------------------
    // 5a. Disabled COD on Store A is rejected!
    const disabledCodOrder = await invokeApiHandler(publicOrderHandler, {
      method: 'POST',
      url: '/api/public-order',
      body: {
        subdomain: 'storea',
        websiteId: WEBSITE_A_ID,
        customerName: 'Nadia Rahman',
        customerPhone: '01711112222',
        shippingAddress: 'House 10, Banani',
        city: 'Dhaka',
        deliveryMethod: 'Inside Dhaka',
        paymentMethod: 'Cash on Delivery (COD)',
        items: [{ productId: PRODUCT_A_ID, quantity: 1 }],
        checkoutAttemptId: 'chk-test-disabled-cod',
      },
    });
    assert.equal(disabledCodOrder.statusCode, 400);
    assert.equal(disabledCodOrder.body.code, 'PAYMENT_METHOD_NOT_ENABLED');

    // 5b. Unverified API gateway order is rejected (and cannot spoof paid)
    const spoofApiOrder = await invokeApiHandler(publicOrderHandler, {
      method: 'POST',
      url: '/api/public-order',
      body: {
        subdomain: 'storea',
        websiteId: WEBSITE_A_ID,
        customerName: 'Nadia Rahman',
        customerPhone: '01711112222',
        shippingAddress: 'House 10, Banani',
        city: 'Dhaka',
        deliveryMethod: 'Inside Dhaka',
        paymentMethod: 'SSLCommerz',
        paymentStatus: 'paid',
        paymentVerified: true,
        items: [{ productId: PRODUCT_A_ID, quantity: 1 }],
        checkoutAttemptId: 'chk-test-api-spoof',
      },
    });
    assert.equal(spoofApiOrder.statusCode, 422);
    assert.equal(spoofApiOrder.body.code, 'GATEWAY_VERIFICATION_UNAVAILABLE');

    // 5c. Store B has configured=true with empty paymentMethods -> COD fallback blocked!
    dbState.websites[WEBSITE_B_ID].config.checkoutSettings = {
      configured: true,
      paymentMethods: [],
      deliverySettings: storeACheckoutSettings.deliverySettings,
    };
    const storeBNoPayOrder = await invokeApiHandler(publicOrderHandler, {
      method: 'POST',
      url: '/api/public-order',
      body: {
        subdomain: 'storeb',
        websiteId: WEBSITE_B_ID,
        customerName: 'Tariq Hasan',
        customerPhone: '01811112222',
        shippingAddress: 'Agrabad',
        city: 'Chattogram',
        deliveryMethod: 'Outside Dhaka',
        paymentMethod: 'Cash on Delivery (COD)',
        items: [{ productId: PRODUCT_B_ID, quantity: 1 }],
        checkoutAttemptId: 'chk-test-storeb-none',
      },
    });
    assert.equal(storeBNoPayOrder.statusCode, 422);
    assert.equal(storeBNoPayOrder.body.code, 'PAYMENT_METHODS_NOT_CONFIGURED');

    // 5d. Store A manual bKash without TrxID rejected!
    const missingTrxRes = await invokeApiHandler(publicOrderHandler, {
      method: 'POST',
      url: '/api/public-order',
      body: {
        subdomain: 'storea',
        websiteId: WEBSITE_A_ID,
        customerName: 'Nadia Rahman',
        customerPhone: '01711112222',
        shippingAddress: 'Banani',
        city: 'Dhaka',
        deliveryMethod: 'Inside Dhaka',
        paymentMethod: 'bKash',
        paymentMethodId: 'pm-bkash-manual',
        items: [{ productId: PRODUCT_A_ID, quantity: 1 }],
        checkoutAttemptId: 'chk-test-missing-trx',
      },
    });
    assert.equal(missingTrxRes.statusCode, 400);
    assert.equal(missingTrxRes.body.code, 'INVALID_PAYMENT_REFERENCE');

    // 5e. Disabled Store Pickup on Store A rejected!
    const disabledPickupRes = await invokeApiHandler(publicOrderHandler, {
      method: 'POST',
      url: '/api/public-order',
      body: {
        subdomain: 'storea',
        websiteId: WEBSITE_A_ID,
        customerName: 'Nadia Rahman',
        customerPhone: '01711112222',
        shippingAddress: 'Banani',
        city: 'Dhaka',
        deliveryMethod: 'Store Pickup',
        paymentMethod: 'bKash',
        paymentMethodId: 'pm-bkash-manual',
        paymentReference: 'TRX99887766',
        items: [{ productId: PRODUCT_A_ID, quantity: 1 }],
        checkoutAttemptId: 'chk-test-disabled-pickup',
      },
    });
    assert.equal(disabledPickupRes.statusCode, 400);

    // 5f. Valid Store A order with client price/delivery/total tampering -> server calculates exact 1500 + 75 = 1575 and forces pending payment!
    const tamperedManualOrderRes = await invokeApiHandler(publicOrderHandler, {
      method: 'POST',
      url: '/api/public-order',
      body: {
        subdomain: 'storea',
        websiteId: WEBSITE_A_ID,
        customerName: 'Nadia Rahman',
        customerPhone: '01711112222',
        shippingAddress: 'House 10, Road 4, Banani',
        city: 'Dhaka',
        deliveryMethod: 'Inside Dhaka',
        paymentMethod: 'bKash',
        paymentMethodId: 'pm-bkash-manual',
        paymentReference: 'TRX99887766',
        paymentSenderNumber: '01799998888',
        paymentStatus: 'paid', // Attempted client payment bypass
        total: 1, // Attempted price tampering
        deliveryFee: 0, // Attempted delivery fee tampering
        discountTotal: 9999, // Attempted fake discount
        items: [{ productId: PRODUCT_A_ID, quantity: 1, price: 1 }],
        checkoutAttemptId: 'chk-test-valid-bkash-1',
      },
    });
    assert.equal(tamperedManualOrderRes.statusCode, 201);
    assert.equal(tamperedManualOrderRes.body.order.subtotal, 1500);
    assert.equal(tamperedManualOrderRes.body.order.deliveryFee, 75);
    assert.equal(tamperedManualOrderRes.body.order.total, 1575);
    assert.equal(tamperedManualOrderRes.body.order.paymentStatus, 'pending');
    assert.equal(tamperedManualOrderRes.body.order.paymentReference, 'TRX99887766');

    // 5g. Order subtotal 3000 (>= 2500 freeDeliveryThreshold) waives Savar zone ৳95 delivery fee -> 3000 + 0 = 3000!
    const freeThresholdOrderRes = await invokeApiHandler(publicOrderHandler, {
      method: 'POST',
      url: '/api/public-order',
      body: {
        subdomain: 'storea',
        websiteId: WEBSITE_A_ID,
        customerName: 'Arif Karim',
        customerPhone: '01722223333',
        shippingAddress: 'Savar Bazar',
        city: 'Savar',
        deliveryMethod: 'savar_hub',
        paymentMethod: 'bKash',
        paymentMethodId: 'pm-bkash-manual',
        paymentReference: 'TRX55443322',
        items: [{ productId: PRODUCT_A_ID, quantity: 2 }], // 2 * 1500 = 3000 >= 2500
        checkoutAttemptId: 'chk-test-free-threshold-2',
      },
    });
    assert.equal(freeThresholdOrderRes.statusCode, 201);
    assert.equal(freeThresholdOrderRes.body.order.subtotal, 3000);
    assert.equal(freeThresholdOrderRes.body.order.deliveryFee, 0);
    assert.equal(freeThresholdOrderRes.body.order.total, 3000);

    // 5h. COD explicitly enabled on Store B works properly with Outside City fee (150)
    dbState.websites[WEBSITE_B_ID].config.checkoutSettings.paymentMethods = [
      {
        id: 'pm-b-cod',
        provider: 'cod',
        mode: 'manual',
        label: 'Cash on Delivery (COD)',
        enabled: true,
      },
    ];
    const storeBCodOrder = await invokeApiHandler(publicOrderHandler, {
      method: 'POST',
      url: '/api/public-order',
      body: {
        subdomain: 'storeb',
        websiteId: WEBSITE_B_ID,
        customerName: 'Tariq Hasan',
        customerPhone: '01811112222',
        shippingAddress: 'Agrabad',
        city: 'Chattogram',
        deliveryMethod: 'Outside Dhaka',
        paymentMethod: 'Cash on Delivery (COD)',
        items: [{ productId: PRODUCT_B_ID, quantity: 1 }],
        checkoutAttemptId: 'chk-test-storeb-cod-3',
      },
    });
    assert.equal(storeBCodOrder.statusCode, 201);
    assert.equal(storeBCodOrder.body.order.subtotal, 1000);
    assert.equal(storeBCodOrder.body.order.deliveryFee, 150);
    assert.equal(storeBCodOrder.body.order.total, 1150);
    assert.equal(storeBCodOrder.body.order.paymentStatus, 'pending');

    // 5i. Website with missing/nonexistent store_id fails safely with 422 STORE_NOT_LINKED
    const origStoreAId = dbState.websites[WEBSITE_A_ID].store_id;
    const missingStoreUuid = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
    dbState.websites[WEBSITE_A_ID].store_id = missingStoreUuid;
    const missingStoreOrder = await invokeApiHandler(publicOrderHandler, {
      method: 'POST',
      url: '/api/public-order',
      body: {
        subdomain: 'storea',
        websiteId: WEBSITE_A_ID,
        customerName: 'Nadia Rahman',
        customerPhone: '01711112222',
        shippingAddress: 'Banani',
        city: 'Dhaka',
        deliveryMethod: 'Inside Dhaka',
        paymentMethod: 'bKash',
        paymentMethodId: 'pm-bkash-manual',
        paymentReference: 'TRX77665544',
        items: [{ productId: PRODUCT_A_ID, quantity: 1 }],
        checkoutAttemptId: 'chk-test-missing-store-id',
      },
    });
    assert.equal(missingStoreOrder.statusCode, 422);
    assert.equal(missingStoreOrder.body.code, 'STORE_NOT_LINKED');

    // 5j. Website linked to another merchant's store (without active store_members) is rejected with 403 STORE_OWNERSHIP_MISMATCH
    dbState.websites[WEBSITE_A_ID].store_id = STORE_B_ID;
    const crossMerchantOrder = await invokeApiHandler(publicOrderHandler, {
      method: 'POST',
      url: '/api/public-order',
      body: {
        subdomain: 'storea',
        websiteId: WEBSITE_A_ID,
        customerName: 'Nadia Rahman',
        customerPhone: '01711112222',
        shippingAddress: 'Banani',
        city: 'Dhaka',
        deliveryMethod: 'Inside Dhaka',
        paymentMethod: 'bKash',
        paymentMethodId: 'pm-bkash-manual',
        paymentReference: 'TRX77665544',
        items: [{ productId: PRODUCT_B_ID, quantity: 1 }],
        checkoutAttemptId: 'chk-test-cross-merchant-store',
      },
    });
    assert.equal(crossMerchantOrder.statusCode, 403);
    assert.equal(crossMerchantOrder.body.code, 'STORE_OWNERSHIP_MISMATCH');

    // 5k. Website with store_id=null resolves merchant's single owned store via owner_id fallback (valid schema columns)
    dbState.websites[WEBSITE_A_ID].store_id = null;
    const ownerFallbackOrder = await invokeApiHandler(publicOrderHandler, {
      method: 'POST',
      url: '/api/public-order',
      body: {
        subdomain: 'storea',
        websiteId: WEBSITE_A_ID,
        customerName: 'Nadia Rahman',
        customerPhone: '01711112222',
        shippingAddress: 'Banani',
        city: 'Dhaka',
        deliveryMethod: 'Inside Dhaka',
        paymentMethod: 'bKash',
        paymentMethodId: 'pm-bkash-manual',
        paymentReference: 'TRX33221100',
        items: [{ productId: PRODUCT_A_ID, quantity: 1 }],
        checkoutAttemptId: 'chk-test-owner-fallback-store',
      },
    });
    assert.equal(ownerFallbackOrder.statusCode, 201);
    assert.equal(ownerFallbackOrder.body.order.total, 1575);

    // 5l. DB lookup failure on stores returns safe generic 502 STORE_LOOKUP_FAILED without leaking DB internals
    dbState.websites[WEBSITE_A_ID].store_id = origStoreAId;
    dbState.forceStoreLookupError = true;
    const dbFailureOrder = await invokeApiHandler(publicOrderHandler, {
      method: 'POST',
      url: '/api/public-order',
      body: {
        subdomain: 'storea',
        websiteId: WEBSITE_A_ID,
        customerName: 'Nadia Rahman',
        customerPhone: '01711112222',
        shippingAddress: 'Banani',
        city: 'Dhaka',
        deliveryMethod: 'Inside Dhaka',
        paymentMethod: 'bKash',
        paymentMethodId: 'pm-bkash-manual',
        paymentReference: 'TRX11223344',
        items: [{ productId: PRODUCT_A_ID, quantity: 1 }],
        checkoutAttemptId: 'chk-test-store-db-failure',
      },
    });
    dbState.forceStoreLookupError = false;
    assert.equal(dbFailureOrder.statusCode, 502);
    assert.equal(dbFailureOrder.body.code, 'STORE_LOOKUP_FAILED');
    assert.equal(
      dbFailureOrder.body.error,
      'Unable to verify linked merchant store right now. Please try again.'
    );
    assert.ok(!JSON.stringify(dbFailureOrder.body).includes('57014'));
    assert.ok(!JSON.stringify(dbFailureOrder.body).includes('service-role-test'));

    console.log('✓ Test 5 Passed: Dynamic checkout payment allowlists, TrxID requirements, anti-tamper totals, & store verification verified');
  } finally {
    globalThis.fetch = origFetch;
  }

  console.log('ALL BLOG SUBSCRIPTION & MERCHANT PAYMENT/DELIVERY TESTS PASSED!');
}

runTests().catch((err) => {
  console.error('Regression test failed:', err);
  process.exit(1);
});
