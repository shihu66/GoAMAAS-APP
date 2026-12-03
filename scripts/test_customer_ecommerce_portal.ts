import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import customerPortalHandler, { resetCustomerPortalRateLimitsForTests } from '../api/customer-portal';
import publicOrderHandler from '../api/public-order';
import { CustomerOrderTracker } from '../src/components/website/CustomerOrderTracker';
import { CustomerPortalModal } from '../src/components/website/CustomerPortalModal';
import {
  appendStatusHistoryEntry,
  buildMerchantBrandingFromSite,
  buildOrderStatusHistory,
  fetchCustomerOrderDetailFromPortal,
  fetchCustomerOrdersFromPortal,
  getCustomerCartStorageKey,
  getGuestCartStorageKey,
  mergeGuestAndCustomerCart,
  reconcileConflictingCart,
  resetCustomerPortalClientCache,
  resolveOrderBranding,
  revalidateCartAgainstCatalog,
} from '../src/lib/customerPortal';
import type { Order, Store, SubscribedWebsite, WebsiteProductItem } from '../src/types';

function readText(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
}

function testBrandingSnapshotAndFallback(): void {
  const siteA: Partial<SubscribedWebsite> = {
    id: 'site-1',
    storeId: 'store-1',
    subdomain: 'dhakakicks',
    businessName: 'Dhaka Kicks Studio',
    logoUrl: 'https://cdn.example.com/dhakakicks.png',
    brandColor: '#0F766E',
    phone: '01711223344',
    email: 'hello@dhakakicks.com',
    address: 'House 12, Banani, Dhaka',
  };
  const storeA: Partial<Store> = {
    id: 'store-1',
    name: 'Fallback Store A',
    slug: 'dhakakicks',
    phone: '01700000000',
    address: 'Banani',
  };

  const built = buildMerchantBrandingFromSite(siteA, storeA);
  assert.equal(built.businessName, 'Dhaka Kicks Studio');
  assert.equal(built.brandColor, '#0F766E');
  assert.equal(built.websiteUrl, 'https://dhakakicks.amaas.xyz');
  assert.ok(!built.businessName.toLowerCase().includes('goamaas'));

  const historicalOrder: Order = {
    id: 'ord-1',
    storeId: 'store-1',
    orderNumber: 'ORD-260101-1234',
    customerName: 'Nadia Rahman',
    customerPhone: '01811223344',
    customerEmail: 'nadia@example.com',
    items: [
      {
        productId: 'prod-1',
        name: 'Canvas Sneaker',
        price: 1850,
        quantity: 1,
        sku: 'SNK-01',
        orderMeta: {
          merchantBrandingSnapshot: {
            businessName: 'Dhaka Kicks Legacy',
            brandColor: '#BE123C',
            phone: '01799887766',
            websiteUrl: 'https://dhakakicks.amaas.xyz',
          },
        },
      },
    ],
    total: 1910,
    deliveryFee: 60,
    discount: 0,
    status: 'confirmed',
    paymentStatus: 'pending',
    paymentMethod: 'Cash on Delivery (COD)',
    shippingAddress: 'Road 7, Dhanmondi',
    city: 'Dhaka',
    createdAt: '2026-06-01T10:00:00.000Z',
  };

  const resolved = resolveOrderBranding(historicalOrder, [siteA as SubscribedWebsite], [storeA as Store], siteA);
  assert.equal(resolved.businessName, 'Dhaka Kicks Legacy');
  assert.equal(resolved.brandColor, '#BE123C');
  assert.equal(resolved.phone, '01799887766');

  // Order for Store B (unloaded in stores/websites list) must NEVER fall back to Store A branding!
  const storeBOrder: Order = {
    ...historicalOrder,
    id: 'ord-b',
    storeId: 'store-999',
    websiteId: 'site-999',
    websiteSubdomain: 'rajshahi-crafts',
    items: [{ productId: 'prod-b', name: 'Silk Panjabi', price: 2200, quantity: 1, sku: 'SLK-1' }],
  };
  const isolatedB = resolveOrderBranding(storeBOrder, [siteA as SubscribedWebsite], [storeA as Store], siteA);
  assert.notEqual(isolatedB.businessName, 'Dhaka Kicks Studio');
  assert.notEqual(isolatedB.businessName, 'Fallback Store A');
  assert.equal(isolatedB.subdomain, 'rajshahi-crafts');

  console.log('PASS [1/6]: Merchant invoice branding, historical snapshot & cross-merchant isolation');
}

function testMultiTenantCartIsolationAndMerge(): void {
  const keyStoreA = getGuestCartStorageKey('store-aaa');
  const keyStoreB = getGuestCartStorageKey('store-bbb');
  assert.notEqual(keyStoreA, keyStoreB);

  const cust1StoreA = getCustomerCartStorageKey('store-aaa', 'cust-1');
  const cust2StoreA = getCustomerCartStorageKey('store-aaa', 'cust-2');
  const cust1StoreB = getCustomerCartStorageKey('store-bbb', 'cust-1');
  assert.notEqual(cust1StoreA, cust2StoreA);
  assert.notEqual(cust1StoreA, cust1StoreB);

  const catalog: WebsiteProductItem[] = [
    {
      id: 'p-1',
      productId: 'p-1',
      name: 'Cotton Punjabi',
      description: 'Premium cotton punjabi',
      price: '৳1200',
      priceNumeric: 1500,
      discountPrice: 1200,
      stock: 4,
      inStock: true,
      isVisible: true,
    },
    {
      id: 'p-2',
      productId: 'p-2',
      name: 'Leather Sandal',
      description: 'Handcrafted leather sandal',
      price: '৳950',
      priceNumeric: 950,
      stock: 0,
      inStock: false,
      isVisible: true,
    },
    {
      id: 'p-3',
      productId: 'p-3',
      name: 'Linen Shirt',
      description: 'Breathable summer linen shirt',
      price: '৳1400',
      priceNumeric: 1400,
      stock: 10,
      inStock: true,
      isVisible: true,
    },
  ];

  const guestItems = [
    { productId: 'p-1', name: 'Old Name', unitPrice: 9999, quantity: 3 },
    { productId: 'p-2', name: 'Leather Sandal', unitPrice: 950, quantity: 1 },
  ];
  const customerItems = [
    { productId: 'p-1', name: 'Cotton Punjabi', unitPrice: 1500, quantity: 2 },
    { productId: 'p-3', name: 'Linen Shirt', unitPrice: 1400, quantity: 1 },
  ];

  const merged = mergeGuestAndCustomerCart(guestItems, customerItems, catalog);
  assert.equal(merged.length, 2);
  const p1 = merged.find((m) => m.productId === 'p-1');
  const p3 = merged.find((m) => m.productId === 'p-3');
  assert.ok(p1 && p3);
  assert.equal(p1.quantity, 4);
  assert.equal(p1.unitPrice, 1200);
  assert.equal(p1.originalPrice, 1500);
  assert.equal(p3.quantity, 1);

  // 3-way delta conflict reconciliation preserves non-conflicting Device A + Device B edits
  const baseItems = [{ productId: 'p-1', name: 'Cotton Punjabi', unitPrice: 1200, quantity: 1 }];
  const deviceALocal = [
    { productId: 'p-1', name: 'Cotton Punjabi', unitPrice: 1200, quantity: 1 },
    { productId: 'p-3', name: 'Linen Shirt', unitPrice: 1400, quantity: 2 },
  ];
  const deviceBServer = [{ productId: 'p-1', name: 'Cotton Punjabi', unitPrice: 1200, quantity: 3 }];
  const reconciled = reconcileConflictingCart({
    baseItems,
    localItems: deviceALocal,
    serverItems: deviceBServer,
    liveCatalog: catalog,
  });
  assert.equal(reconciled.find((r) => r.productId === 'p-1')?.quantity, 3);
  assert.equal(reconciled.find((r) => r.productId === 'p-3')?.quantity, 2);

  const revalidated = revalidateCartAgainstCatalog(
    [{ productId: 'non-existent', name: 'Ghost', unitPrice: 10, quantity: 1 }],
    catalog
  );
  assert.equal(revalidated.length, 0);

  console.log('PASS [2/6]: Multi-tenant cart isolation, stock capping, OAuth merge & 3-way conflict reconciliation');
}

function testTruthfulOrderStatusHistory(): void {
  const baseOrder: Order = {
    id: 'ord-2',
    orderNumber: 'ORD-260102-0001',
    customerName: 'Rafi',
    customerPhone: '01711111111',
    customerEmail: '',
    items: [],
    total: 500,
    deliveryFee: 60,
    discount: 0,
    status: 'pending',
    paymentStatus: 'pending',
    paymentMethod: 'Cash on Delivery (COD)',
    shippingAddress: 'Mirpur 10',
    city: 'Dhaka',
    createdAt: '2026-06-02T08:00:00.000Z',
  };

  const initialHistory = buildOrderStatusHistory(baseOrder);
  assert.equal(initialHistory.length, 1);
  assert.equal(initialHistory[0].status, 'pending');
  assert.equal(initialHistory[0].at, '2026-06-02T08:00:00.000Z');

  const afterConfirm = appendStatusHistoryEntry(initialHistory, 'confirmed', baseOrder.createdAt);
  assert.equal(afterConfirm.length, 2);
  assert.equal(afterConfirm[1].status, 'confirmed');

  const deduped = appendStatusHistoryEntry(afterConfirm, 'confirmed', baseOrder.createdAt);
  assert.equal(deduped.length, 2);

  console.log('PASS [3/6]: Truthful chronological order status history without invented timestamps');
}

async function invokeEndpoint(
  handlerFn: (req: IncomingMessage, res: ServerResponse) => Promise<void>,
  method: string,
  url: string,
  headers: Record<string, string>,
  body?: unknown
): Promise<{ status: number; json: any }> {
  const req = new EventEmitter() as IncomingMessage & { body?: unknown; url?: string };
  req.method = method;
  req.url = url;
  req.headers = headers;
  req.body = body;

  let statusCode = 200;
  let rawOut = '';
  const res = {
    setHeader: () => res,
    get statusCode() {
      return statusCode;
    },
    set statusCode(v: number) {
      statusCode = v;
    },
    end: (chunk?: string | Buffer) => {
      if (chunk) rawOut += chunk.toString();
    },
  } as unknown as ServerResponse;

  await handlerFn(req, res);
  return { status: statusCode, json: rawOut ? JSON.parse(rawOut) : {} };
}

async function invokePortal(
  method: string,
  url: string,
  headers: Record<string, string>,
  body?: unknown
): Promise<{ status: number; json: any }> {
  return invokeEndpoint(customerPortalHandler, method, url, headers, body);
}

async function testLiveCustomerPortalApiSecurityAndCrossDeviceSync(): Promise<void> {
  const storeAId = '11111111-1111-4111-8111-111111111111';
  const storeBId = '22222222-2222-4222-8222-222222222222';
  const custAId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const custBId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const prodA1 = '33333333-3333-4333-8333-333333333331';
  const prodA2 = '33333333-3333-4333-8333-333333333332';
  const prodB1 = '44444444-4444-4444-8444-444444444441';
  const orderAId = '55555555-5555-4555-8555-555555555551';

  const prevEnv = {
    url: process.env.VITE_SUPABASE_URL,
    anon: process.env.VITE_SUPABASE_ANON_KEY,
    srk: process.env.SUPABASE_SERVICE_ROLE_KEY,
  };
  const origFetch = globalThis.fetch;

  process.env.VITE_SUPABASE_URL = 'https://mockproj.supabase.co';
  process.env.VITE_SUPABASE_ANON_KEY = 'anon-key-placeholder';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'sb_secret_mock_service_role_key';

  const userMetadataById: Record<string, Record<string, any>> = {
    [custAId]: { full_name: 'Customer A', customer_portal_profile: { phone: '01700000001' } },
    [custBId]: { full_name: 'Customer B' },
  };

  const mockOrders = [
    {
      id: orderAId,
      store_id: storeAId,
      order_number: 'ORD-260601-AAAAAA',
      customer_name: 'Customer A',
      customer_phone: '01700000001',
      customer_email: 'a@example.com',
      address: 'Banani, Dhaka',
      city: 'Dhaka',
      subtotal: 1000,
      delivery_charge: 60,
      total: 1060,
      status: 'confirmed',
      payment_status: 'pending',
      payment_method: 'Cash on Delivery (COD)',
      items: [
        {
          productId: prodA1,
          name: 'Store A Shirt',
          price: 1000,
          quantity: 1,
          orderMeta: { customerAuthUserId: custAId },
        },
      ],
      created_at: '2026-06-01T10:00:00.000Z',
    },
  ];

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const u = new URL(typeof input === 'string' ? input : input.toString());
    const authHdr = String((init?.headers as any)?.Authorization || '');
    const method = (init?.method || 'GET').toUpperCase();

    if (u.pathname === '/auth/v1/user') {
      if (authHdr === 'Bearer valid-jwt-token-customer-a-long') {
        return new Response(JSON.stringify({ id: custAId, email: 'a@example.com', user_metadata: userMetadataById[custAId] }), { status: 200 });
      }
      if (authHdr === 'Bearer valid-jwt-token-customer-b-long') {
        return new Response(JSON.stringify({ id: custBId, email: 'b@example.com', user_metadata: userMetadataById[custBId] }), { status: 200 });
      }
      return new Response(JSON.stringify({ error: 'invalid jwt' }), { status: 401 });
    }

    if (u.pathname.startsWith('/auth/v1/admin/users/')) {
      const uid = decodeURIComponent(u.pathname.split('/').pop() || '');
      if (method === 'PUT' && init?.body) {
        const parsed = JSON.parse(String(init.body));
        userMetadataById[uid] = parsed.user_metadata;
      }
      return new Response(JSON.stringify({ id: uid, email: uid === custAId ? 'a@example.com' : 'b@example.com', user_metadata: userMetadataById[uid] || {} }), { status: 200 });
    }

    if (u.pathname === '/rest/v1/subscribed_websites') {
      const subFilter = u.searchParams.get('subdomain') || '';
      const isB = subFilter.includes('shopb');
      const sitePayload = isB
        ? {
            id: '99999999-9999-4999-8999-999999999992',
            store_id: storeBId,
            subdomain: 'shopb',
            business_name: 'Shop B',
            status: 'active',
            payment_status: 'paid',
            deployment_status: 'live',
            config: {
              businessName: 'Shop B',
              servicesOrProducts: [{ id: prodB1, productId: prodB1, name: 'Shop B Hat', isVisible: true, stock: 5 }],
            },
          }
        : {
            id: '99999999-9999-4999-8999-999999999991',
            store_id: storeAId,
            subdomain: 'shopa',
            business_name: 'Shop A',
            status: 'active',
            payment_status: 'paid',
            deployment_status: 'live',
            config: {
              businessName: 'Shop A',
              servicesOrProducts: [
                { id: prodA1, productId: prodA1, name: 'Store A Shirt', isVisible: true, stock: 5 },
                { id: prodA2, productId: prodA2, name: 'Store A Cap', isVisible: true, stock: 8 },
              ],
            },
          };
      return new Response(JSON.stringify([sitePayload]), { status: 200 });
    }

    if (u.pathname === '/rest/v1/stores') {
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
      const selectParam = u.searchParams.get('select');
      const requestedCols =
        selectParam && selectParam !== '*'
          ? selectParam.split(',').map((c) => c.trim()).filter(Boolean)
          : Array.from(validStoreColumns);
      for (const col of requestedCols) {
        if (!validStoreColumns.has(col)) {
          return new Response(
            JSON.stringify({
              code: '42703',
              message: `column stores.${col} does not exist`,
            }),
            { status: 400, headers: { 'content-type': 'application/json' } }
          );
        }
      }
      const sid = (u.searchParams.get('id') || '').replace(/^eq\./, '');
      return new Response(JSON.stringify([{ id: sid, name: sid === storeBId ? 'Shop B' : 'Shop A' }]), { status: 200 });
    }

    if (u.pathname === '/rest/v1/products') {
      const sid = (u.searchParams.get('store_id') || '').replace(/^eq\./, '');
      const prods =
        sid === storeBId
          ? [{ id: prodB1, name: 'Shop B Hat', price: 500, stock: 5, status: 'active', is_visible: true }]
          : [
              { id: prodA1, name: 'Store A Shirt', price: 1000, stock: 5, status: 'active', is_visible: true },
              { id: prodA2, name: 'Store A Cap', price: 400, stock: 8, status: 'active', is_visible: true },
            ];
      return new Response(JSON.stringify(prods), { status: 200 });
    }

    if (u.pathname === '/rest/v1/orders') {
      const idParam = (u.searchParams.get('id') || '').replace(/^eq\./, '');
      if (idParam) {
        return new Response(JSON.stringify(mockOrders.filter((o) => o.id === idParam)), { status: 200 });
      }
      const metaFilter = u.searchParams.get('items->0->orderMeta->>customerAuthUserId')?.replace(/^eq\./, '');
      return new Response(
        JSON.stringify(
          mockOrders.filter((o) => !metaFilter || o.items[0]?.orderMeta?.customerAuthUserId === metaFilter)
        ),
        { status: 200 }
      );
    }

    return new Response(JSON.stringify([]), { status: 200 });
  }) as typeof fetch;

  try {
    // 1. Unauthenticated / invalid JWT rejected (401)
    const noAuth = await invokePortal('GET', '/api/customer-portal?action=orders&subdomain=shopa', {});
    assert.equal(noAuth.status, 401);

    // 2. Customer B attempting IDOR on Customer A's order -> 403 FORBIDDEN_ORDER_ACCESS
    const idorAttempt = await invokePortal(
      'GET',
      `/api/customer-portal?action=order&subdomain=shopa&orderId=${orderAId}`,
      { authorization: 'Bearer valid-jwt-token-customer-b-long' }
    );
    assert.equal(idorAttempt.status, 403);
    assert.equal(idorAttempt.json.code, 'FORBIDDEN_ORDER_ACCESS');

    // 3. Cross-Device Cart Sync + Store B Isolation + 409 Concurrent Overwrite Protection
    const hdrA = { authorization: 'Bearer valid-jwt-token-customer-a-long' };
    // Device A saves [prodA1: 1] starting at version 0
    const putDevA1 = await invokePortal('PUT', '/api/customer-portal?action=cart&subdomain=shopa', hdrA, {
      subdomain: 'shopa',
      expectedVersion: 0,
      items: [{ productId: prodA1, quantity: 1 }],
    });
    assert.equal(putDevA1.status, 200);
    assert.equal(putDevA1.json.version, 1);

    // Device B logs into Merchant A and sees restored cart; opening Merchant B shows empty cart
    const getDevBMerchantA = await invokePortal('GET', '/api/customer-portal?action=cart&subdomain=shopa', hdrA);
    assert.equal(getDevBMerchantA.status, 200);
    assert.equal(getDevBMerchantA.json.items.length, 1);
    assert.equal(getDevBMerchantA.json.items[0].productId, prodA1);

    const getDevBMerchantB = await invokePortal('GET', '/api/customer-portal?action=cart&subdomain=shopb', hdrA);
    assert.equal(getDevBMerchantB.status, 200);
    assert.equal(getDevBMerchantB.json.items.length, 0);

    // Device B updates prodA1 qty -> 3 (version 1 -> 2)
    const putDevB = await invokePortal('PUT', '/api/customer-portal?action=cart&subdomain=shopa', hdrA, {
      subdomain: 'shopa',
      expectedVersion: 1,
      items: [{ productId: prodA1, quantity: 3 }],
    });
    assert.equal(putDevB.status, 200);
    assert.equal(putDevB.json.version, 2);

    // Device A concurrently tries stale write with expectedVersion: 1 -> 409 CART_CONFLICT (no silent overwrite!)
    const staleDevA = await invokePortal('PUT', '/api/customer-portal?action=cart&subdomain=shopa', hdrA, {
      subdomain: 'shopa',
      expectedVersion: 1,
      items: [
        { productId: prodA1, quantity: 1 },
        { productId: prodA2, quantity: 2 },
      ],
    });
    assert.equal(staleDevA.status, 409);
    assert.equal(staleDevA.json.code, 'CART_CONFLICT');
    assert.equal(staleDevA.json.serverCart.version, 2);
    assert.equal(staleDevA.json.serverCart.items[0].quantity, 3);
  } finally {
    globalThis.fetch = origFetch;
    process.env.VITE_SUPABASE_URL = prevEnv.url;
    process.env.VITE_SUPABASE_ANON_KEY = prevEnv.anon;
    process.env.SUPABASE_SERVICE_ROLE_KEY = prevEnv.srk;
  }

  console.log('PASS [4/6]: Live handler JWT/IDOR security, cross-device cart sync, Shop B isolation & 409 conflict checks');
}

function testAuthRoleSeparationAndSecurityContracts(): void {
  const authCallback = readText('src/pages/auth/AuthCallbackPage.tsx');
  const protectedRoute = readText('src/components/auth/ProtectedRoute.tsx');
  const appContext = readText('src/context/AppContext.tsx');
  const appRoutes = readText('src/App.tsx');
  const customerApi = readText('api/customer-portal.ts');
  const publicOrderApi = readText('api/public-order.ts');
  const ordersPage = readText('src/pages/dashboard/OrdersPage.tsx');
  const invoiceComp = readText('src/components/website/MerchantOrderInvoice.tsx');

  assert.ok(authCallback.includes('isCustomerAuthFlow'));
  assert.ok(authCallback.includes('!isCustomerAuthFlow'));
  assert.ok(authCallback.includes('setCustomerPortalSessionActive'));
  assert.ok(authCallback.includes("{ scope: 'customer' }"));

  assert.ok(appRoutes.includes('<Route path="/auth/callback" element={<AuthCallbackPage />} />'));
  assert.ok(protectedRoute.includes('isCustomerSessionOnly'));

  assert.ok(appContext.includes("sessionScope === 'customer'"));
  assert.ok(appContext.includes('isCustomerPortalSessionActive'));
  assert.ok(appContext.includes('storefront-order-'));
  // Broadcast signal must not leak courier/tracking PII
  assert.ok(!appContext.includes('courierName: data.courierName'));

  assert.ok(customerApi.includes('/auth/v1/user'));
  assert.ok(customerApi.includes('ownerAuthUid !== verifiedUserId'));
  assert.ok(customerApi.includes('CART_CONFLICT'));
  assert.ok(!customerApi.includes("role: 'customer'"));
  assert.ok(publicOrderApi.includes('/auth/v1/user'));
  assert.ok(publicOrderApi.includes('verifiedCustomerAuthUserId'));
  assert.ok(publicOrderApi.includes('merchantBrandingSnapshot'));

  assert.ok(invoiceComp.includes('sanitizeCssHexColor'));
  assert.ok(ordersPage.includes('MerchantOrderInvoice'));
  assert.ok(!ordersPage.includes('GoAMAAS Order Invoice'));
  assert.ok(!ordersPage.includes('AMAAS COMMERCE'));

  console.log('PASS [5/6]: Customer/Merchant/Admin auth separation, zero-PII Realtime broadcast & security invariants');
}

function testNoServiceRoleInClient(): void {
  const srcFiles: string[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(ts|tsx|js|jsx)$/.test(entry.name)) srcFiles.push(full);
    }
  };
  walk(path.resolve(process.cwd(), 'src'));

  for (const file of srcFiles) {
    const content = fs.readFileSync(file, 'utf8');
    assert.ok(
      !content.includes('SUPABASE_SERVICE_ROLE_KEY'),
      `Forbidden SUPABASE_SERVICE_ROLE_KEY reference found in client source: ${file}`
    );
  }

  console.log('PASS [6/7]: Zero service_role key exposure across src/** client files');
}

async function testCustomerOrderTrackingAndStoreSchemaValidation(): Promise<void> {
  const merchantAId = '11111111-1111-4111-8111-1111111111a1';
  const merchantBId = '22222222-2222-4222-8222-2222222222b2';
  const storeAId = '33333333-3333-4333-8333-3333333333a1';
  const storeBId = '44444444-4444-4444-8444-4444444444b2';
  const websiteAId = '55555555-5555-4555-8555-5555555555a1';
  const websiteBId = '66666666-6666-4666-8666-6666666666b2';
  const missingStoreId = '77777777-7777-4777-8777-777777777799';
  const customerAId = '88888888-8888-4888-8888-8888888888c1';
  const prodAId = '99999999-9999-4999-8999-999999999901';
  const prodBId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa02';

  const prevEnv = {
    url: process.env.VITE_SUPABASE_URL,
    anon: process.env.VITE_SUPABASE_ANON_KEY,
    srk: process.env.SUPABASE_SERVICE_ROLE_KEY,
  };
  const origFetch = globalThis.fetch;

  process.env.VITE_SUPABASE_URL = 'https://mockproj.supabase.co';
  process.env.VITE_SUPABASE_ANON_KEY = 'anon-key-placeholder';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'sb_secret_mock_service_role_key';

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

  const dbSites: Record<string, any> = {
    trackshopa: {
      id: websiteAId,
      user_id: merchantAId,
      store_id: storeAId,
      business_name: 'Track Shop A',
      subdomain: 'trackshopa',
      status: 'active',
      payment_status: 'paid',
      deployment_status: 'live',
      current_period_end: '2099-01-01T00:00:00.000Z',
      config: {
        businessName: 'Track Shop A',
        logoUrl: 'https://cdn.example.com/trackshopa.png',
        servicesOrProducts: [
          {
            id: prodAId,
            productId: prodAId,
            name: 'Linen Panjabi',
            sku: 'LP-01',
            price: '৳1,800',
            priceNumeric: 1800,
            stock: 10,
            inStock: true,
            isVisible: true,
          },
        ],
      },
    },
    trackshopb: {
      id: websiteBId,
      user_id: merchantBId,
      store_id: storeBId,
      business_name: 'Track Shop B',
      subdomain: 'trackshopb',
      status: 'active',
      payment_status: 'paid',
      deployment_status: 'live',
      current_period_end: '2099-01-01T00:00:00.000Z',
      config: {
        businessName: 'Track Shop B',
        servicesOrProducts: [
          {
            id: prodBId,
            productId: prodBId,
            name: 'Leather Sandal',
            sku: 'LS-01',
            price: '৳1,200',
            priceNumeric: 1200,
            stock: 8,
            inStock: true,
            isVisible: true,
          },
        ],
      },
    },
  };

  const dbStores: Record<string, any> = {
    [storeAId]: {
      id: storeAId,
      owner_id: merchantAId,
      name: 'Track Shop A',
      slug: 'track-shop-a',
      category: 'Fashion',
      currency: '৳',
      phone: '01711000111',
      address: 'Banani, Dhaka',
      created_at: '2026-01-01T00:00:00.000Z',
    },
    [storeBId]: {
      id: storeBId,
      owner_id: merchantBId,
      name: 'Track Shop B',
      slug: 'track-shop-b',
      category: 'Footwear',
      currency: '৳',
      phone: '01811000222',
      address: 'Agrabad, Chattogram',
      created_at: '2026-01-02T00:00:00.000Z',
    },
  };

  const dbProducts: Record<string, any> = {
    [prodAId]: {
      id: prodAId,
      store_id: storeAId,
      name: 'Linen Panjabi',
      sku: 'LP-01',
      price: 1800,
      stock: 10,
      status: 'active',
      category: 'Fashion',
      is_visible: true,
    },
  };

  const dbOrders: any[] = [];
  let orderSeq = 1;

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const u = new URL(typeof input === 'string' ? input : input.toString());
    const authHdr = String((init?.headers as any)?.Authorization || '');
    const method = (init?.method || 'GET').toUpperCase();

    if (u.pathname === '/auth/v1/user') {
      if (authHdr === 'Bearer valid-jwt-token-track-customer-a') {
        return new Response(
          JSON.stringify({
            id: customerAId,
            email: 'customera@example.com',
            user_metadata: { full_name: 'Customer A' },
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({ error: 'unauthorized' }), { status: 401 });
    }

    if (u.pathname === '/rest/v1/rpc/get_published_website_by_subdomain') {
      const bodyObj = init?.body ? JSON.parse(String(init.body)) : {};
      const sub = String(bodyObj?.p_subdomain || '').trim().toLowerCase();
      const s = dbSites[sub];
      if (!s) {
        return new Response(JSON.stringify({ found: false }), { status: 200 });
      }
      return new Response(
        JSON.stringify({
          found: true,
          site: {
            id: s.id,
            storeId: s.store_id,
            businessName: s.business_name,
            subdomain: s.subdomain,
            subscriptionStatus: s.status,
            paymentStatus: s.payment_status,
            deploymentStatus: s.deployment_status,
            currentPeriodEnd: s.current_period_end,
            servicesOrProducts: s.config?.servicesOrProducts || [],
          },
        }),
        { status: 200 }
      );
    }

    if (u.pathname === '/rest/v1/subscribed_websites') {
      const subParam = (u.searchParams.get('subdomain') || '').replace(/^(eq|ilike)\./i, '').toLowerCase();
      const idParam = (u.searchParams.get('id') || '').replace(/^eq\./, '');
      const matched = Object.values(dbSites).filter(
        (s) => (!subParam || s.subdomain === subParam) && (!idParam || s.id === idParam)
      );
      return new Response(JSON.stringify(matched), { status: 200 });
    }

    if (u.pathname === '/rest/v1/stores') {
      const selectParam = u.searchParams.get('select');
      const requestedCols =
        selectParam && selectParam !== '*'
          ? selectParam.split(',').map((c) => c.trim()).filter(Boolean)
          : Array.from(validStoreColumns);
      for (const col of requestedCols) {
        if (!validStoreColumns.has(col)) {
          return new Response(
            JSON.stringify({
              code: '42703',
              message: `column stores.${col} does not exist`,
            }),
            { status: 400, headers: { 'content-type': 'application/json' } }
          );
        }
      }

      const idEq = u.searchParams.get('id')?.replace(/^eq\./, '');
      const ownerEq = u.searchParams.get('owner_id')?.replace(/^eq\./, '');
      const matched = Object.values(dbStores).filter(
        (s) => (!idEq || s.id === idEq) && (!ownerEq || s.owner_id === ownerEq)
      );
      const projected = matched.map((row) => {
        const out: Record<string, any> = {};
        for (const col of requestedCols) {
          if (col in row) out[col] = row[col];
        }
        return out;
      });
      return new Response(JSON.stringify(projected), { status: 200 });
    }

    if (u.pathname === '/rest/v1/store_members') {
      return new Response(JSON.stringify([]), { status: 200 });
    }

    if (u.pathname === '/rest/v1/products') {
      if (method === 'PATCH') {
        const idEq = u.searchParams.get('id')?.replace(/^eq\./, '') || '';
        const bodyObj = init?.body ? JSON.parse(String(init.body)) : {};
        if (dbProducts[idEq]) {
          Object.assign(dbProducts[idEq], bodyObj);
          return new Response(JSON.stringify([dbProducts[idEq]]), { status: 200 });
        }
        return new Response(JSON.stringify([]), { status: 200 });
      }
      const sid = u.searchParams.get('store_id')?.replace(/^eq\./, '');
      const matched = Object.values(dbProducts).filter((p) => !sid || p.store_id === sid);
      return new Response(JSON.stringify(matched), { status: 200 });
    }

    if (u.pathname === '/rest/v1/orders') {
      if (method === 'POST') {
        const payload = JSON.parse(String(init?.body || '{}'));
        const newRow = {
          id: `bbbbbbbb-bbbb-4bbb-8bbb-00000000000${orderSeq++}`,
          ...payload,
          created_at: '2026-12-03T02:30:00.000Z',
        };
        dbOrders.push(newRow);
        return new Response(JSON.stringify([newRow]), { status: 201 });
      }
      const sid = u.searchParams.get('store_id')?.replace(/^eq\./, '');
      const idParam = u.searchParams.get('id')?.replace(/^eq\./, '');
      const orderNumParam = u.searchParams.get('order_number')?.replace(/^eq\./, '');
      const metaUid = u.searchParams.get('items->0->orderMeta->>customerAuthUserId')?.replace(/^eq\./, '');
      const matched = dbOrders.filter(
        (o) =>
          (!sid || o.store_id === sid) &&
          (!idParam || o.id === idParam) &&
          (!orderNumParam || o.order_number === orderNumParam) &&
          (!metaUid || o.items?.[0]?.orderMeta?.customerAuthUserId === metaUid)
      );
      return new Response(JSON.stringify(matched), { status: 200 });
    }

    return new Response(JSON.stringify([]), { status: 200 });
  }) as typeof fetch;

  try {
    const custHdr = { authorization: 'Bearer valid-jwt-token-track-customer-a' };

    // 1. Customer places an order via /api/public-order
    const placeRes = await invokeEndpoint(
      publicOrderHandler,
      'POST',
      '/api/public-order',
      custHdr,
      {
        subdomain: 'trackshopa',
        websiteId: websiteAId,
        checkoutAttemptId: 'chk-track-e2e-1',
        customerName: 'Nadia Rahman',
        customerPhone: '01711000999',
        shippingAddress: 'House 10, Banani',
        city: 'Dhaka',
        deliveryMethod: 'Inside Dhaka',
        paymentMethod: 'Cash on Delivery (COD)',
        items: [{ productId: prodAId, quantity: 1 }],
      }
    );
    assert.equal(placeRes.status, 201, `Order placement failed: ${JSON.stringify(placeRes.json)}`);
    const placedOrderNumber = String(placeRes.json.order.orderNumber);
    const placedOrderId = String(placeRes.json.order.id);
    assert.equal(placeRes.json.order.status, 'pending');

    // 2. Customer opens their order list + tracking page on Track Shop A (valid linked store)
    const listRes = await invokePortal(
      'GET',
      '/api/customer-portal?action=orders&subdomain=trackshopa',
      custHdr
    );
    assert.equal(listRes.status, 200);
    assert.equal(listRes.json.orders.length, 1);
    assert.equal(listRes.json.orders[0].orderNumber, placedOrderNumber);
    assert.equal(listRes.json.orders[0].status, 'pending');

    const trackByNumber = await invokePortal(
      'GET',
      `/api/customer-portal?action=order&subdomain=trackshopa&orderId=${encodeURIComponent(placedOrderNumber)}`,
      custHdr
    );
    assert.equal(trackByNumber.status, 200);
    assert.equal(trackByNumber.json.order.id, placedOrderId);
    assert.equal(trackByNumber.json.order.status, 'pending');

    // 3. Merchant progresses order to shipped -> customer tracking reflects shipped + courier info cleanly
    dbOrders[0].status = 'shipped';
    dbOrders[0].courier_name = 'Steadfast Courier';
    dbOrders[0].tracking_code = 'SF-998877';
    dbOrders[0].items[0].orderMeta.statusHistory = [
      { status: 'pending', at: '2026-12-03T02:30:00.000Z' },
      { status: 'confirmed', at: '2026-12-03T02:35:00.000Z' },
      { status: 'shipped', at: '2026-12-03T02:40:00.000Z' },
    ];

    const trackUpdated = await invokePortal(
      'GET',
      `/api/customer-portal?action=order&subdomain=trackshopa&orderId=${encodeURIComponent(placedOrderId)}`,
      custHdr
    );
    assert.equal(trackUpdated.status, 200);
    assert.equal(trackUpdated.json.order.status, 'shipped');
    assert.equal(trackUpdated.json.order.courierName, 'Steadfast Courier');
    assert.equal(trackUpdated.json.order.trackingCode, 'SF-998877');

    const trackerHtml = renderToStaticMarkup(
      React.createElement(CustomerOrderTracker, {
        order: trackUpdated.json.order,
        subdomain: 'trackshopa',
        accessToken: 'valid-jwt-token-track-customer-a',
        site: {
          id: websiteAId,
          storeId: storeAId,
          subdomain: 'trackshopa',
          businessName: 'Track Shop A',
        },
        lang: 'en',
      })
    );
    assert.ok(trackerHtml.includes(placedOrderNumber));
    assert.ok(trackerHtml.includes('Steadfast Courier'));
    assert.ok(trackerHtml.includes('SF-998877'));
    assert.ok(!trackerHtml.includes('Unable to verify merchant store linkage'));

    // 4. Cross-merchant order tracking rejection: tracking Store A's order on Store B must fail with 404 ORDER_NOT_FOUND
    const crossMerchantTrack = await invokePortal(
      'GET',
      `/api/customer-portal?action=order&subdomain=trackshopb&orderId=${encodeURIComponent(placedOrderId)}`,
      custHdr
    );
    assert.equal(crossMerchantTrack.status, 404);
    assert.equal(crossMerchantTrack.json.code, 'ORDER_NOT_FOUND');

    // 5. Fallback when website store_id is null resolves single owned store cleanly using valid public.stores columns
    dbSites.trackshopa.store_id = null;
    const fallbackTrack = await invokePortal(
      'GET',
      `/api/customer-portal?action=order&subdomain=trackshopa&orderId=${encodeURIComponent(placedOrderNumber)}`,
      custHdr
    );
    assert.equal(fallbackTrack.status, 200);
    assert.equal(fallbackTrack.json.order.id, placedOrderId);

    // 6. Missing/nonexistent store_id linkage fails safely with 422 STORE_NOT_LINKED
    dbSites.trackshopa.store_id = missingStoreId;
    const missingLinkTrack = await invokePortal(
      'GET',
      '/api/customer-portal?action=orders&subdomain=trackshopa',
      custHdr
    );
    assert.equal(missingLinkTrack.status, 422);
    assert.equal(missingLinkTrack.json.code, 'STORE_NOT_LINKED');

    // 7. Website claiming another merchant's store_id without store_members is rejected with 403 STORE_OWNERSHIP_MISMATCH
    dbSites.trackshopa.store_id = storeBId;
    const crossStoreTrack = await invokePortal(
      'GET',
      '/api/customer-portal?action=orders&subdomain=trackshopa',
      custHdr
    );
    assert.equal(crossStoreTrack.status, 403);
    assert.equal(crossStoreTrack.json.code, 'STORE_OWNERSHIP_MISMATCH');
  } finally {
    globalThis.fetch = origFetch;
    process.env.VITE_SUPABASE_URL = prevEnv.url;
    process.env.VITE_SUPABASE_ANON_KEY = prevEnv.anon;
    process.env.SUPABASE_SERVICE_ROLE_KEY = prevEnv.srk;
  }

  console.log('PASS [7/8]: Order creation -> customer order tracking, strict stores schema validation, & cross-merchant isolation verified');
}

async function testPortalRateLimitPreventionDedupeAndAbuseShield(): Promise<void> {
  const portalSrc = readText('src/components/website/CustomerPortalModal.tsx');
  const trackerSrc = readText('src/components/website/CustomerOrderTracker.tsx');
  const rendererSrc = readText('src/components/website/WebsitePreviewRenderer.tsx');
  const portalApiSrc = readText('api/customer-portal.ts');

  // 1. Structural loop-elimination & stable callback contracts
  assert.ok(portalSrc.includes('onProfileSyncedRef.current = onProfileSynced'));
  assert.ok(portalSrc.includes('loadedPortalKeyRef'));
  assert.ok(portalSrc.includes('ordersFetchInFlightRef'));
  assert.ok(portalSrc.includes('ordersRetryCooldownSec'));
  assert.ok(!portalSrc.includes('[isOpen, accessToken, user, subdomain, initialOrderQuery, onProfileSynced]'));

  assert.ok(trackerSrc.includes('onOrderRefreshedRef.current = onOrderRefreshed'));
  assert.ok(trackerSrc.includes('refreshInFlightRef'));
  assert.ok(trackerSrc.includes('rateLimitUntilRef'));
  assert.ok(trackerSrc.includes('[accessToken, subdomain, order.id, lang]'));

  assert.ok(rendererSrc.includes('onProfileSynced={setCustomerProfile}'));
  assert.ok(rendererSrc.includes('initialProfile={customerProfile}'));
  assert.ok(rendererSrc.includes('onOrderRefreshed={setTrackingOrderModal}'));
  assert.ok(!rendererSrc.includes('onProfileSynced={(prof) => setCustomerProfile(prof)}'));
  assert.ok(!rendererSrc.includes('onOrderRefreshed={(updated) => setTrackingOrderModal(updated)}'));
  assert.ok(rendererSrc.includes('lastRemoteCartCheckRef'));

  // SSR render sanity on CustomerPortalModal (no throwing with initialProfile)
  const portalMarkup = renderToStaticMarkup(
    React.createElement(CustomerPortalModal, {
      isOpen: true,
      initialTab: 'orders',
      initialProfile: {
        authUserId: '88888888-8888-4888-8888-8888888888c1',
        email: 'a@example.com',
        fullName: 'Customer A',
        phone: '01711000000',
        savedAddresses: [],
      },
      site: {
        id: 'site-1',
        storeId: 'store-1',
        subdomain: 'shopa',
        businessName: 'Shop A',
      },
      subdomain: 'shopa',
      user: {
        id: '88888888-8888-4888-8888-8888888888c1',
        name: 'Customer A',
        email: 'a@example.com',
        role: 'merchant',
        storeId: 'store-1',
      },
      accessToken: 'valid-jwt-token-customer-a-long',
      lang: 'en',
      onClose: () => {},
      onGoogleSignIn: async () => {},
      onSignOut: async () => {},
      onOpenInvoice: () => {},
    })
  );
  assert.ok(portalMarkup.includes('My Orders'));

  // 2. Client GET deduplication, burst cache, forceRefresh & 429 cooldown
  resetCustomerPortalClientCache();
  const origFetch = globalThis.fetch;
  let networkCalls = 0;
  let nextMock429 = false;

  const sampleOrder: Order = {
    id: '55555555-5555-4555-8555-555555555551',
    orderNumber: 'ORD-260601-AAAAAA',
    customerName: 'Customer A',
    customerPhone: '01700000001',
    customerEmail: 'a@example.com',
    items: [],
    total: 1060,
    deliveryFee: 60,
    discount: 0,
    status: 'pending',
    paymentStatus: 'pending',
    paymentMethod: 'Cash on Delivery (COD)',
    shippingAddress: 'Banani',
    city: 'Dhaka',
    createdAt: '2026-12-03T00:00:00.000Z',
  };

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    networkCalls += 1;
    const u = new URL(typeof input === 'string' ? input : input.toString(), 'https://shopa.amaas.xyz');
    if (nextMock429) {
      return new Response(
        JSON.stringify({ ok: false, code: 'RATE_LIMITED', error: 'Too many portal requests. Please wait a moment.' }),
        {
          status: 429,
          headers: { 'content-type': 'application/json', 'retry-after': '4' },
        }
      );
    }
    if (u.searchParams.get('action') === 'orders') {
      await new Promise((r) => setTimeout(r, 15));
      return new Response(JSON.stringify({ ok: true, orders: [sampleOrder] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    if (u.searchParams.get('action') === 'order') {
      await new Promise((r) => setTimeout(r, 10));
      return new Response(JSON.stringify({ ok: true, order: sampleOrder }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    return new Response(JSON.stringify({ ok: false, error: 'unexpected' }), {
      status: 400,
      headers: { 'content-type': 'application/json' },
    });
  }) as typeof fetch;

  try {
    // 4 concurrent duplicate calls -> only 1 fetch!
    const concurrent = await Promise.all([
      fetchCustomerOrdersFromPortal('shopa', 'token-dedupe-1'),
      fetchCustomerOrdersFromPortal('shopa', 'token-dedupe-1'),
      fetchCustomerOrdersFromPortal('shopa', 'token-dedupe-1'),
      fetchCustomerOrdersFromPortal('shopa', 'token-dedupe-1'),
    ]);
    assert.equal(networkCalls, 1, 'Concurrent duplicate order fetches must coalesce into 1 network request');
    for (const r of concurrent) {
      assert.equal(r.orders.length, 1);
      assert.equal(r.error, null);
    }

    // Immediate re-render burst call reuses short-TTL cache -> still 1 fetch!
    const burst = await fetchCustomerOrdersFromPortal('shopa', 'token-dedupe-1');
    assert.equal(networkCalls, 1);
    assert.equal(burst.orders.length, 1);

    // Concurrent order detail calls coalesce into 1 fetch (total = 2)
    const detailPair = await Promise.all([
      fetchCustomerOrderDetailFromPortal('shopa', sampleOrder.id, 'token-dedupe-1'),
      fetchCustomerOrderDetailFromPortal('shopa', sampleOrder.id, 'token-dedupe-1'),
    ]);
    assert.equal(networkCalls, 2);
    assert.equal(detailPair[0].order?.id, sampleOrder.id);
    assert.equal(detailPair[1].order?.id, sampleOrder.id);

    // forceRefresh triggers fresh fetch & honors 429 cooldown without extra spam calls
    nextMock429 = true;
    const forced429 = await fetchCustomerOrdersFromPortal('shopa', 'token-dedupe-1', {
      forceRefresh: true,
    });
    assert.equal(networkCalls, 3);
    assert.equal(forced429.statusCode, 429);
    assert.equal(forced429.retryAfterSec, 4);

    // Subsequent call during cooldown fails locally without touching network
    const blockedByCooldown = await fetchCustomerOrdersFromPortal('shopa', 'token-dedupe-1');
    assert.equal(networkCalls, 3, 'Client cooldown must prevent sending additional requests during Retry-After');
    assert.equal(blockedByCooldown.statusCode, 429);
    assert.ok(blockedByCooldown.error?.message.includes('Please wait'));
  } finally {
    globalThis.fetch = origFetch;
    resetCustomerPortalClientCache();
  }

  // 3. Server rate-limit scoping + strict 429 + Retry-After + isolation preservation
  assert.ok(portalApiSrc.includes('rl:customer-portal:user:${verifiedUserId}:${actionLimit.bucket}'));
  resetCustomerPortalRateLimitsForTests();

  const prevEnv = {
    url: process.env.VITE_SUPABASE_URL,
    anon: process.env.VITE_SUPABASE_ANON_KEY,
    srk: process.env.SUPABASE_SERVICE_ROLE_KEY,
  };
  process.env.VITE_SUPABASE_URL = 'https://mockproj.supabase.co';
  process.env.VITE_SUPABASE_ANON_KEY = 'anon-key-placeholder';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'sb_secret_mock_service_role_key';

  const custAId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const custBId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const storeAId = '11111111-1111-4111-8111-111111111111';
  const orderAId = '55555555-5555-4555-8555-555555555551';

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const u = new URL(typeof input === 'string' ? input : input.toString());
    const authHdr = String((init?.headers as any)?.Authorization || '');
    if (u.pathname === '/auth/v1/user') {
      if (authHdr === 'Bearer valid-jwt-token-rl-cust-a') {
        return new Response(JSON.stringify({ id: custAId, email: 'a@example.com', user_metadata: {} }), { status: 200 });
      }
      if (authHdr === 'Bearer valid-jwt-token-rl-cust-b') {
        return new Response(JSON.stringify({ id: custBId, email: 'b@example.com', user_metadata: {} }), { status: 200 });
      }
      return new Response(JSON.stringify({ error: 'unauthorized' }), { status: 401 });
    }
    if (u.pathname === '/rest/v1/subscribed_websites') {
      return new Response(
        JSON.stringify([
          {
            id: '99999999-9999-4999-8999-999999999991',
            store_id: storeAId,
            subdomain: 'shopa',
            business_name: 'Shop A',
            status: 'active',
            payment_status: 'paid',
            deployment_status: 'live',
            config: { businessName: 'Shop A', servicesOrProducts: [] },
          },
        ]),
        { status: 200 }
      );
    }
    if (u.pathname === '/rest/v1/stores') {
      return new Response(JSON.stringify([{ id: storeAId, name: 'Shop A' }]), { status: 200 });
    }
    if (u.pathname === '/rest/v1/orders') {
      return new Response(
        JSON.stringify([
          {
            id: orderAId,
            store_id: storeAId,
            order_number: 'ORD-RL-1',
            customer_name: 'Customer A',
            customer_phone: '01700000001',
            customer_email: 'a@example.com',
            address: 'Banani',
            city: 'Dhaka',
            subtotal: 1000,
            delivery_charge: 60,
            total: 1060,
            status: 'pending',
            payment_status: 'pending',
            payment_method: 'Cash on Delivery (COD)',
            items: [{ productId: 'p1', name: 'Item', price: 1000, quantity: 1, orderMeta: { customerAuthUserId: custAId } }],
            created_at: '2026-12-03T00:00:00.000Z',
          },
        ]),
        { status: 200 }
      );
    }
    return new Response(JSON.stringify([]), { status: 200 });
  }) as typeof fetch;

  try {
    const sharedIpHeadersA = {
      'x-forwarded-for': '203.0.113.77',
      authorization: 'Bearer valid-jwt-token-rl-cust-a',
    };
    const sharedIpHeadersB = {
      'x-forwarded-for': '203.0.113.77',
      authorization: 'Bearer valid-jwt-token-rl-cust-b',
    };

    // Up to 30 orders requests succeed
    for (let i = 0; i < 30; i++) {
      const okRes = await invokePortal('GET', '/api/customer-portal?action=orders&subdomain=shopa', sharedIpHeadersA);
      assert.equal(okRes.status, 200, `Request ${i + 1} should pass within orders quota`);
    }

    // 31st orders request for Customer A hits 429 RATE_LIMITED
    const limitedRes = await invokePortal('GET', '/api/customer-portal?action=orders&subdomain=shopa', sharedIpHeadersA);
    assert.equal(limitedRes.status, 429);
    assert.equal(limitedRes.json.code, 'RATE_LIMITED');
    assert.equal(limitedRes.json.error, 'Too many portal requests. Please wait a moment.');

    // Action bucket isolation: Customer A can still view specific order detail cleanly
    const detailStillAllowed = await invokePortal(
      'GET',
      `/api/customer-portal?action=order&subdomain=shopa&orderId=${orderAId}`,
      sharedIpHeadersA
    );
    assert.equal(detailStillAllowed.status, 200);

    // Shared NAT IP isolation + Customer ownership isolation preserved:
    // Customer B on same IP is NOT blocked by Customer A, and still gets 403 IDOR on Customer A's order!
    const custBOrders = await invokePortal('GET', '/api/customer-portal?action=orders&subdomain=shopa', sharedIpHeadersB);
    assert.equal(custBOrders.status, 200);

    const custBIdor = await invokePortal(
      'GET',
      `/api/customer-portal?action=order&subdomain=shopa&orderId=${orderAId}`,
      sharedIpHeadersB
    );
    assert.equal(custBIdor.status, 403);
    assert.equal(custBIdor.json.code, 'FORBIDDEN_ORDER_ACCESS');
  } finally {
    resetCustomerPortalRateLimitsForTests();
    globalThis.fetch = origFetch;
    process.env.VITE_SUPABASE_URL = prevEnv.url;
    process.env.VITE_SUPABASE_ANON_KEY = prevEnv.anon;
    process.env.SUPABASE_SERVICE_ROLE_KEY = prevEnv.srk;
  }

  console.log('PASS [8/8]: Loop prevention, client GET dedupe/cooldown, per-customer/action rate limiting & IDOR/tenant isolation verified');
}

async function main() {
  testBrandingSnapshotAndFallback();
  testMultiTenantCartIsolationAndMerge();
  testTruthfulOrderStatusHistory();
  await testLiveCustomerPortalApiSecurityAndCrossDeviceSync();
  testAuthRoleSeparationAndSecurityContracts();
  testNoServiceRoleInClient();
  await testCustomerOrderTrackingAndStoreSchemaValidation();
  await testPortalRateLimitPreventionDedupeAndAbuseShield();
  console.log('\nALL CUSTOMER E-COMMERCE PORTAL SECURITY & INTEGRITY TESTS PASSED.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
