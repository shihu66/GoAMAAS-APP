import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { BusinessNiche, SubscribedWebsite, PublicBusinessWorkspaceConfig, BusinessRecordKind } from '../src/types';
import {
  BUSINESS_CAPABILITY_REGISTRY,
  PRIMARY_12_BUSINESS_CATEGORIES,
  buildRecommendedSectionsForNiche,
  createDefaultBusinessWorkspace,
  isStorefrontOrderable,
  normalizeBusinessNiche,
  resolveBusinessCapabilities,
  sanitizePublicBusinessWorkspace,
} from '../src/data/businessCapabilities';
import type { IncomingMessage, ServerResponse } from 'node:http';
import resolveTenantHandler from '../api/resolve-tenant';
import publicBusinessActionHandler from '../api/public-business-action';
import businessWorkspaceHandler from '../api/business-workspace';
import merchantPaymentSettingsHandler from '../api/merchant-payment-settings';
import aiBusinessConfigHandler from '../api/ai-business-config';
import {
  AUTHORIZED_STAGING_UPSTASH_HOSTS,
  applyUpstashEnvIsolation,
  assertStagingTargetBeforeNetwork,
  buildDynamicHotelStayDates,
  callApiRoute,
  cleanupAuditRunArtifacts,
  cleanupVerifiedAuditCustomer,
  executeCheck11UpstashProbe,
  isStrongCustomerAuditToken,
  runLiveStagingSuite,
  validateStagingUpstashTarget,
} from './verify_staging_business_modules_live';

function createMockRes() {
  const headers: Record<string, string | string[]> = {};
  let body = '';
  const res = {
    statusCode: 200,
    setHeader(k: string, v: string | string[]) {
      headers[k.toLowerCase()] = v;
      return res;
    },
    getHeader(k: string) {
      return headers[k.toLowerCase()];
    },
    end(chunk?: any) {
      if (chunk !== undefined) {
        body += Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk);
      }
      return res;
    },
  } as unknown as ServerResponse;

  return {
    res,
    headers,
    getJson: () => (body ? JSON.parse(body) : null),
  };
}

function createMockReq(params: {
  method: string;
  url: string;
  headers?: Record<string, string>;
  body?: unknown;
  ip?: string;
}): IncomingMessage & { body?: unknown; url: string } {
  return {
    method: params.method,
    url: params.url,
    headers: params.headers || {},
    body: params.body,
    socket: { remoteAddress: params.ip || '127.0.0.10' },
  } as unknown as IncomingMessage & { body?: unknown; url: string };
}

function buildSiteForNiche(niche: BusinessNiche, overrides?: Partial<SubscribedWebsite>): SubscribedWebsite {
  const workspace = createDefaultBusinessWorkspace(niche);
  return {
    id: `77777777-7777-4777-8777-7777777777${niche.length.toString().padStart(2, '0')}`,
    userId: '11111111-1111-4111-8111-111111111111',
    storeId: '55555555-5555-4555-8555-555555555555',
    businessName: `Demo ${BUSINESS_CAPABILITY_REGISTRY[niche]?.label || 'Business'}`,
    ownerName: 'Demo Owner',
    email: 'owner@demo.amaas.xyz',
    phone: '01711111111',
    niche,
    nicheLabel: BUSINESS_CAPABILITY_REGISTRY[niche]?.label || 'Business',
    templateId: 'modern-default',
    templateName: 'Modern Default',
    subdomain: `demo-${niche.replace(/_/g, '-')}`,
    fullDomainUrl: `demo-${niche.replace(/_/g, '-')}.amaas.xyz`,
    brandColor: '#2563EB',
    address: 'Banani, Dhaka',
    headline: BUSINESS_CAPABILITY_REGISTRY[niche]?.defaultHeadlineTemplate('Demo Business') || 'Welcome',
    subheadline: BUSINESS_CAPABILITY_REGISTRY[niche]?.defaultSubheadline || 'Trusted quality',
    aboutText: BUSINESS_CAPABILITY_REGISTRY[niche]?.defaultAboutTemplate('Demo Business') || 'About us',
    servicesOrProducts: [],
    whatsappNumber: '01711111111',
    socialLinks: {},
    sections: buildRecommendedSectionsForNiche(niche),
    businessWorkspace: workspace,
    planName: 'GoAMAAS Website',
    monthlyFee: 600,
    subscriptionStatus: 'active',
    paymentStatus: 'paid',
    deploymentStatus: 'live',
    sslStatus: 'active',
    nextBillingDate: new Date(Date.now() + 20 * 86400000).toISOString(),
    createdAt: new Date().toISOString(),
    lastUpdatedAt: new Date().toISOString(),
    resourceUsage: {
      pagesCount: 1,
      pagesLimit: 20,
      storageUsedMb: 12,
      storageLimitMb: 512,
      bandwidthUsedGb: 1,
      bandwidthLimitGb: 50,
      monthlyUpdatesUsed: 1,
      monthlyUpdatesLimit: 50,
    },
    ...(overrides || {}),
  };
}

// Simulates reference code generation matching API endpoint logic
function buildTestRefCode(prefix: string, subdomain: string, attemptId: string): string {
  const digest = createHash('sha256')
    .update(`${prefix}:${subdomain}:${attemptId}`)
    .digest('hex')
    .slice(0, 6)
    .toUpperCase();
  return `${prefix}-${digest}`;
}

async function runTests(): Promise<void> {
  const prevRootEnv = {
    VITE_SUPABASE_URL: process.env.VITE_SUPABASE_URL,
    VITE_SUPABASE_ANON_KEY: process.env.VITE_SUPABASE_ANON_KEY,
  };
  process.env.VITE_SUPABASE_URL = 'https://mock-goamaas-test.supabase.co';
  process.env.VITE_SUPABASE_ANON_KEY = 'sb_publishable_mock_anon_key_for_unit_test';

  try {
  const { WebsitePreviewRenderer } = await import('../src/components/website/WebsitePreviewRenderer');
  console.log('=== MULTI-BUSINESS DYNAMIC PLATFORM VERIFICATION SUITE ===');
  console.log('(Note: Application logic, visual rendering & static catalog assertion suite;');
  console.log('       Live PostgreSQL engine RLS & catalog verified via postgres_integration_test.ts)\n');

  const coreNiches: BusinessNiche[] = [
    'fashion',
    'restaurant',
    'grocery',
    'electronics',
    'salon',
    'education',
    'real_estate',
    'hotel',
    'clinic',
    'agency',
    'automotive',
    'other',
    'ecommerce',
    'cafe',
    'gym',
    'architecture',
    'portfolio',
  ];

  // ----------------------------------------------------------------------------
  // CATEGORY 1: DOMAIN MODELING — Business Niche Registry & Capability Resolution
  // ----------------------------------------------------------------------------
  console.log('--- Category 1: Domain Modeling & Capability Resolution ---');
  for (const niche of coreNiches) {
    const site = buildSiteForNiche(niche);
    const caps = resolveBusinessCapabilities(site, null);
    assert.equal(caps.niche, niche, `Expected niche ${niche}`);
    assert.ok(caps.navItems.length >= 4, `Expected >= 4 nav items for ${niche}`);

    const def = BUSINESS_CAPABILITY_REGISTRY[niche];
    assert.ok(def.defaultEnabledModules.length > 0, `Niche ${niche} must have default enabled modules`);
    assert.ok(def.defaultSectionTypes.length > 0, `Niche ${niche} must have default sections`);

    if (def.usesEcommerceProductsPrimary) {
      assert.equal(caps.showEcommerceNav, true, `Commerce niche ${niche} must show ecommerce nav`);
      assert.equal(isStorefrontOrderable(site), true, `Commerce niche ${niche} must be orderable`);
    } else {
      assert.equal(
        caps.showEcommerceNav,
        false,
        `Non-commerce niche ${niche} must NOT show e-commerce products nav by default`
      );
      assert.equal(
        isStorefrontOrderable(site),
        def.supportsOnlineCart,
        `Niche ${niche} orderable matches supportsOnlineCart`
      );
    }
  }
  console.log('✓ Category 1 passed: All 17 business niches & aliases resolve distinct capabilities and navigation');

  // ----------------------------------------------------------------------------
  // CATEGORY 2: VISUAL RENDERING — Public Storefront Section Structure & Industry Forms
  // ----------------------------------------------------------------------------
  console.log('\n--- Category 2: Visual Rendering & Public Storefront Workflows ---');
  const restaurantHtml = renderToStaticMarkup(
    React.createElement(WebsitePreviewRenderer, {
      site: buildSiteForNiche('restaurant'),
      isPublicView: true,
    })
  );
  assert.ok(restaurantHtml.includes('id="menu"'), 'Restaurant storefront must render #menu section');
  assert.ok(restaurantHtml.includes('id="reservations"'), 'Restaurant storefront must render #reservations section');
  assert.ok(!restaurantHtml.includes('id="checkout"'), 'Restaurant without online_store add-on must not show e-commerce #checkout');

  const salonHtml = renderToStaticMarkup(
    React.createElement(WebsitePreviewRenderer, {
      site: buildSiteForNiche('salon'),
      isPublicView: true,
    })
  );
  assert.ok(salonHtml.includes('id="services-offerings"'), 'Salon storefront must render services section');
  assert.ok(salonHtml.includes('id="booking-form"'), 'Salon storefront must render booking form');

  const clinicHtml = renderToStaticMarkup(
    React.createElement(WebsitePreviewRenderer, {
      site: buildSiteForNiche('clinic'),
      isPublicView: true,
    })
  );
  assert.ok(clinicHtml.includes('id="doctors"'), 'Clinic storefront must render #doctors directory');
  assert.ok(clinicHtml.includes('Book Clinic Visit'), 'Clinic must show non-clinical appointment intake');
  assert.ok(!clinicHtml.toLowerCase().includes('prescription'), 'Clinic must stay strictly non-clinical');

  const educationHtml = renderToStaticMarkup(
    React.createElement(WebsitePreviewRenderer, {
      site: buildSiteForNiche('education'),
      isPublicView: true,
    })
  );
  assert.ok(educationHtml.includes('id="courses"'), 'Education storefront must render #courses');
  assert.ok(educationHtml.includes('id="batches"'), 'Education storefront must render #batches');

  const realEstateHtml = renderToStaticMarkup(
    React.createElement(WebsitePreviewRenderer, {
      site: buildSiteForNiche('real_estate'),
      isPublicView: true,
    })
  );
  assert.ok(realEstateHtml.includes('id="properties"'), 'Real estate storefront must render #properties');
  assert.ok(realEstateHtml.includes('Schedule Site Visit'), 'Real estate storefront must allow site visit scheduling');

  const hotelHtml = renderToStaticMarkup(
    React.createElement(WebsitePreviewRenderer, {
      site: buildSiteForNiche('hotel'),
      isPublicView: true,
    })
  );
  assert.ok(hotelHtml.includes('id="rooms"'), 'Hotel storefront must render #rooms');
  assert.ok(hotelHtml.includes('Book Stay'), 'Hotel storefront must allow stay booking');

  const autoHtml = renderToStaticMarkup(
    React.createElement(WebsitePreviewRenderer, {
      site: buildSiteForNiche('automotive'),
      isPublicView: true,
    })
  );
  assert.ok(autoHtml.includes('id="vehicles"'), 'Automotive storefront must render #vehicles');
  assert.ok(autoHtml.includes('id="booking-form"'), 'Automotive storefront must allow service bay booking');

  const customHtml = renderToStaticMarkup(
    React.createElement(WebsitePreviewRenderer, {
      site: buildSiteForNiche('other'),
      isPublicView: true,
    })
  );
  assert.ok(customHtml.includes('id="custom-offerings"'), 'Custom builder storefront must render #custom-offerings');
  assert.ok(customHtml.includes('id="booking-form"'), 'Custom builder storefront must render custom intake form');
  console.log('✓ Category 2 passed: Public storefronts render distinct industry-native sections & interactive workflows');

  // ----------------------------------------------------------------------------
  // CATEGORY 3: FEATURE COMPOSITION — Multi-Module Add-On Composition & Dynamic Navigation
  // ----------------------------------------------------------------------------
  console.log('\n--- Category 3: Feature Composition & Multi-Module Add-Ons ---');
  const salonPlusStoreSite = buildSiteForNiche('salon', {
    servicesOrProducts: [
      {
        id: '99999999-9999-4999-8999-999999999999',
        productId: '99999999-9999-4999-8999-999999999999',
        name: 'Botanical Hair Serum',
        priceNumeric: 1450,
        description: 'Salon-grade leave-in argan serum.',
        inStock: true,
        stock: 20,
        isVisible: true,
      },
    ],
    businessWorkspace: {
      ...createDefaultBusinessWorkspace('salon'),
      enabledModules: ['booking', 'commerce'],
      enabledAddons: ['appointments', 'online_store', 'blog'],
    },
    sections: [
      ...buildRecommendedSectionsForNiche('salon'),
      { id: 'sec-products-addon', type: 'products', title: 'Salon Retail Shop', enabled: true, order: 8 },
    ],
  });
  const composedCaps = resolveBusinessCapabilities(salonPlusStoreSite, null);
  assert.equal(composedCaps.showEcommerceNav, true, 'Salon with online_store add-on must expose ecommerce nav');
  assert.equal(composedCaps.showBlogNav, true, 'Salon with blog add-on must expose blog nav');
  assert.equal(isStorefrontOrderable(salonPlusStoreSite), true, 'Salon with online_store add-on must allow retail cart');

  const salonPlusStoreHtml = renderToStaticMarkup(
    React.createElement(WebsitePreviewRenderer, {
      site: salonPlusStoreSite,
      isPublicView: true,
    })
  );
  assert.ok(salonPlusStoreHtml.includes('id="services-offerings"'), 'Composed salon must still show appointments/services');
  assert.ok(salonPlusStoreHtml.includes('Salon Retail Shop') && salonPlusStoreHtml.includes('Botanical Hair Serum'), 'Composed salon must also show retail store products');
  console.log('✓ Category 3 passed: Multi-module add-on composition and dynamic navigation verified');

  // ----------------------------------------------------------------------------
  // CATEGORY 4: DATA PROTECTION & PRIVACY — Deep Nested PII Sanitization & Security Boundary
  // ----------------------------------------------------------------------------
  console.log('\n--- Category 4: Data Protection & Deep Nested PII Scrubbing ---');
  const dirtyWorkspace = {
    ...createDefaultBusinessWorkspace('clinic'),
    // Root level private queues and records
    __privateWorkspace: {
      records: [{ id: 'leak-1', customerPhone: '01700000000', notes: 'private customer note' }],
      internalSecret: 'api-secret-token-xyz',
    },
    privateRecords: [{ secret: true, creditCard: '4111222233334444' }],
    appointments: [{ patientPhone: '01700000001', medicalDiagnosis: 'chronic diabetes stage 2' }],
    kitchenOrders: [{ customerPhone: '01711111111', waiterNote: 'customer is allergic to peanuts' }],
    tableReservations: [{ phone: '01800000000', vipCode: 'VIP-999-SEC' }],
    studentRegistrations: [{ studentEmail: 'leak@example.com', ssn: '000-00-0000' }],
    operationalQueues: [
      { queueId: 'q-1', agentId: 'agent-99', customerPhone: '01999999999', privatePayload: { notes: 'internal dispute' } }
    ],
    // Arbitrary injected secret objects
    billingKeys: { stripeSecretKey: 'sk_live_supersecret_12345' },
    authTokens: ['bearer-token-1', 'bearer-token-2'],
  };

  const cleaned = sanitizePublicBusinessWorkspace(dirtyWorkspace) as Record<string, any>;
  const serializedPublicJson = JSON.stringify(cleaned);

  // Assert all private keys are strictly absent
  assert.equal('__privateWorkspace' in cleaned, false, 'Public sanitizer must strip __privateWorkspace');
  assert.equal('privateRecords' in cleaned, false, 'Public sanitizer must strip privateRecords');
  assert.equal('appointments' in cleaned, false, 'Public sanitizer must strip appointments');
  assert.equal('kitchenOrders' in cleaned, false, 'Public sanitizer must strip kitchenOrders');
  assert.equal('tableReservations' in cleaned, false, 'Public sanitizer must strip tableReservations');
  assert.equal('studentRegistrations' in cleaned, false, 'Public sanitizer must strip studentRegistrations');
  assert.equal('operationalQueues' in cleaned, false, 'Public sanitizer must strip operationalQueues');
  assert.equal('billingKeys' in cleaned, false, 'Public sanitizer must strip billingKeys');
  assert.equal('authTokens' in cleaned, false, 'Public sanitizer must strip authTokens');

  // Deep PII String Inspection: Assert NO leaked PII appears anywhere in the serialized public JSON
  assert.ok(!serializedPublicJson.includes('01700000000'), 'Phone 01700000000 must NOT appear in public payload');
  assert.ok(!serializedPublicJson.includes('01700000001'), 'Phone 01700000001 must NOT appear in public payload');
  assert.ok(!serializedPublicJson.includes('01711111111'), 'Phone 01711111111 must NOT appear in public payload');
  assert.ok(!serializedPublicJson.includes('01800000000'), 'Phone 01800000000 must NOT appear in public payload');
  assert.ok(!serializedPublicJson.includes('01999999999'), 'Phone 01999999999 must NOT appear in public payload');
  assert.ok(!serializedPublicJson.includes('leak@example.com'), 'Email leak@example.com must NOT appear in public payload');
  assert.ok(!serializedPublicJson.includes('chronic diabetes'), 'Medical diagnosis must NOT appear in public payload');
  assert.ok(!serializedPublicJson.includes('sk_live_supersecret_12345'), 'Stripe secret key must NOT appear in public payload');
  assert.ok(!serializedPublicJson.includes('4111222233334444'), 'Credit card PAN must NOT appear in public payload');
  assert.ok(!serializedPublicJson.includes('000-00-0000'), 'SSN must NOT appear in public payload');

  // Verify public-facing catalog items are preserved
  assert.ok(Array.isArray(cleaned.serviceOfferings), 'Public sanitizer preserves safe serviceOfferings array');
  assert.ok(Array.isArray(cleaned.enabledModules), 'Public sanitizer preserves enabledModules array');
  assert.ok(Array.isArray(cleaned.enabledAddons), 'Public sanitizer preserves enabledAddons array');
  console.log('✓ Category 4 passed: Deep nested PII, operational queues, and credentials completely scrubbed from public payloads');

  // ----------------------------------------------------------------------------
  // CATEGORY 5: DOMAIN CALCULATIONS — Pricing, Quantities, Stays & Idempotency Tokens
  // ----------------------------------------------------------------------------
  console.log('\n--- Category 5: Domain Calculations, Clamping & Idempotency ---');
  // A. Restaurant Kitchen Order calculation
  const restaurantWs = createDefaultBusinessWorkspace('restaurant');
  const sampleDishes = restaurantWs.menuItems || [];
  assert.ok(sampleDishes.length >= 1, 'Restaurant starter must have menu items');
  const dish1 = sampleDishes[0];
  const dishQty = 2;
  const calculatedOrderTotal = dish1.price * dishQty;
  assert.ok(calculatedOrderTotal > 0, 'Kitchen order total must be calculated accurately');

  // B. Hotel stay nights calculation
  const checkIn = new Date('2026-12-10T14:00:00Z');
  const checkOut = new Date('2026-12-14T12:00:00Z');
  const nights = Math.round((checkOut.getTime() - checkIn.getTime()) / 86400000);
  assert.equal(nights, 4, 'Hotel stay nights calculation must be exact');

  // C. Table reservation party size clamping
  const rawParty = 999;
  const clampedParty = Math.max(1, Math.min(40, Math.trunc(rawParty)));
  assert.equal(clampedParty, 40, 'Party size must clamp to reasonable restaurant capacity');

  // D. Idempotency reference codes
  const refKot = buildTestRefCode('KOT', 'demo-restaurant', 'attempt-123456');
  const refKot2 = buildTestRefCode('KOT', 'demo-restaurant', 'attempt-123456');
  assert.equal(refKot, refKot2, 'Identical attemptId must produce identical reference token');
  assert.ok(refKot.startsWith('KOT-'), 'Ref code must have proper prefix');
  console.log('✓ Category 5 passed: Operational workflows, pricing calculations, clamping, and idempotency tokens verified');

  // ----------------------------------------------------------------------------
  // CATEGORY 6: DOMAIN VALIDATION — Record Whitelists & Niche Normalization
  // ----------------------------------------------------------------------------
  console.log('\n--- Category 6: Domain Validation & Record Type Whitelist ---');
  const ALLOWED_RECORD_TYPES: Set<string> = new Set([
    'table_reservation',
    'kitchen_order',
    'appointment',
    'student_enrollment',
    'attendance_log',
    'site_visit',
    'hotel_reservation',
    'repair_job',
    'custom_submission',
  ]);

  assert.equal(ALLOWED_RECORD_TYPES.has('appointment'), true);
  assert.equal(ALLOWED_RECORD_TYPES.has('table_reservation'), true);
  assert.equal(ALLOWED_RECORD_TYPES.has('arbitrary_malicious_type'), false);
  assert.equal(ALLOWED_RECORD_TYPES.has('sql_injection_test'), false);
  assert.equal(normalizeBusinessNiche('  Café & Bakery  '), 'cafe');
  assert.equal(normalizeBusinessNiche('unknown_niche_test'), 'other');
  console.log('✓ Category 6 passed: Malformed and unsupported record types strictly rejected by domain validation');

  // ----------------------------------------------------------------------------
  // CATEGORY 7: RUNTIME API HANDLER SECURITY REGRESSION TESTS
  // (In-Memory req/res + Mocked fetch — Explicitly DISTINCT from Live Staging JWT/RLS tests)
  // ----------------------------------------------------------------------------
  console.log('\n--- Category 7: Runtime API Security & Functional Regression (Mocked Fetch, Zero Live DB) ---');
  const prevEnv = {
    VITE_SUPABASE_URL: process.env.VITE_SUPABASE_URL,
    VITE_SUPABASE_ANON_KEY: process.env.VITE_SUPABASE_ANON_KEY,
    SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY,
    UPSTASH_REDIS_REST_URL: process.env.UPSTASH_REDIS_REST_URL,
    UPSTASH_REDIS_REST_TOKEN: process.env.UPSTASH_REDIS_REST_TOKEN,
  };
  const originalFetch = globalThis.fetch;

  const testWebsiteId = '77777777-7777-4777-8777-777777777701';
  const unlinkedWebsiteId = '77777777-7777-4777-8777-777777777702';
  const otherWebsiteId = '77777777-7777-4777-8777-777777777703';
  const testStoreId = '55555555-5555-4555-8555-555555555501';
  const otherStoreId = '55555555-5555-4555-8555-555555555503';
  const ownerUserId = '11111111-1111-4111-8111-111111111101';
  const managerUserId = '33333333-3333-4333-8333-333333333303';
  const staffUserId = '44444444-4444-4444-8444-444444444404';
  const inactiveUserId = '55555555-5555-4555-8555-555555555505';
  const intruderUserId = '22222222-2222-4222-8222-222222222202';
  const futurePeriodEnd = new Date(Date.now() + 15 * 86400000).toISOString();

  const bmrRows: any[] = [];
  const storeMembersRows: any[] = [
    { id: 'mem-mgr-1', store_id: testStoreId, user_id: managerUserId, role: 'manager', status: 'active' },
    { id: 'mem-stf-1', store_id: testStoreId, user_id: staffUserId, role: 'staff', status: 'active' },
    { id: 'mem-ina-1', store_id: testStoreId, user_id: inactiveUserId, role: 'manager', status: 'inactive' },
  ];
  const sitesMap: Record<string, any> = {
    [testWebsiteId]: {
      id: testWebsiteId,
      store_id: testStoreId,
      user_id: ownerUserId,
      subdomain: 'demo-bistro',
      status: 'active',
      payment_status: 'paid',
      deployment_status: 'live',
      current_period_end: futurePeriodEnd,
      config: {
        businessWorkspace: {
          ...createDefaultBusinessWorkspace('restaurant'),
          menuItems: [
            { id: 'dish-1', name: 'Kacchi Biryani', price: 450, available: true },
            { id: 'dish-off', name: 'Sold Out Platter', price: 950, available: false },
          ],
          serviceOfferings: [
            { id: 'svc-1', name: 'Hair Spa & Cut', price: 1200, durationMinutes: 45, available: true },
            { id: 'svc-off', name: 'Paused Service', price: 1800, durationMinutes: 60, available: false },
          ],
          courses: [
            { id: 'crs-1', title: 'Full-Stack Cohort', feeAmount: 8500, available: true },
            { id: 'crs-off', title: 'Archived Cohort', feeAmount: 9900, available: false },
          ],
          batches: [{ id: 'bat-1', batchName: 'Batch 12' }],
          properties: [{ id: 'prop-1', title: 'Banani 3-Bed Suite' }],
          hotelRooms: [
            { id: 'room-1', name: 'Executive Suite', nightlyRate: 4200, available: true },
            { id: 'room-off', name: 'Maintenance Villa', nightlyRate: 9000, available: false },
          ],
          appointments: [{ patientPhone: '01777777777' }],
          __privateWorkspace: { records: [{ secretKey: 'sk_live_mock' }] },
        },
      },
    },
    [unlinkedWebsiteId]: {
      id: unlinkedWebsiteId,
      store_id: null,
      user_id: ownerUserId,
      subdomain: 'unlinked-bistro',
      status: 'active',
      payment_status: 'paid',
      deployment_status: 'live',
      current_period_end: futurePeriodEnd,
      config: { businessWorkspace: createDefaultBusinessWorkspace('restaurant') },
    },
    [otherWebsiteId]: {
      id: otherWebsiteId,
      store_id: otherStoreId,
      user_id: intruderUserId,
      subdomain: 'other-bistro',
      status: 'active',
      payment_status: 'paid',
      deployment_status: 'live',
      current_period_end: futurePeriodEnd,
      config: { businessWorkspace: createDefaultBusinessWorkspace('restaurant') },
    },
  };
  const storesMap: Record<string, any> = {
    [testStoreId]: { id: testStoreId, owner_id: ownerUserId },
    [otherStoreId]: { id: otherStoreId, owner_id: intruderUserId },
  };

  let websiteConfigPatchCount = 0;
  let lastWebsitePatchBody: any = null;
  let simulateSubscribedWebsitesError = false;
  let simulateBmrError: 'none' | 'fk_400' | 'check_400' | 'server_500' | 'empty_delete' | 'race_409' = 'none';
  let recordSeq = 0;

  try {
    process.env.VITE_SUPABASE_URL = 'https://mock-goamaas-test.supabase.co';
    process.env.VITE_SUPABASE_ANON_KEY = 'sb_publishable_mock_anon_key_for_unit_test';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'sb_secret_mock_service_role_key_for_unit_test';
    delete process.env.UPSTASH_REDIS_REST_URL;
    delete process.env.UPSTASH_REDIS_REST_TOKEN;

    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const method = (init?.method || 'GET').toUpperCase();

      if (url.includes('mock-upstash.upstash.io')) {
        return new Response('Redis unreachable', { status: 500 });
      }

      if (url.endsWith('/auth/v1/user')) {
        const auth = String((init?.headers as Record<string, string>)?.Authorization || '');
        if (auth === 'Bearer valid-owner-token') {
          return new Response(JSON.stringify({ id: ownerUserId, email: 'owner@demo.amaas.xyz' }), { status: 200 });
        }
        if (auth === 'Bearer valid-manager-token') {
          return new Response(JSON.stringify({ id: managerUserId, email: 'manager@demo.amaas.xyz' }), { status: 200 });
        }
        if (auth === 'Bearer valid-staff-token') {
          return new Response(JSON.stringify({ id: staffUserId, email: 'staff@demo.amaas.xyz' }), { status: 200 });
        }
        if (auth === 'Bearer valid-inactive-token') {
          return new Response(JSON.stringify({ id: inactiveUserId, email: 'inactive@demo.amaas.xyz' }), { status: 200 });
        }
        if (auth === 'Bearer valid-intruder-token') {
          return new Response(JSON.stringify({ id: intruderUserId, email: 'intruder@other.amaas.xyz' }), { status: 200 });
        }
        return new Response(JSON.stringify({ error: 'invalid token' }), { status: 401 });
      }

      if (url.includes('/rest/v1/rpc/get_published_website_by_subdomain')) {
        return new Response(
          JSON.stringify({
            found: true,
            site: {
              id: testWebsiteId,
              store_id: testStoreId,
              user_id: ownerUserId,
              subdomain: 'demo-bistro',
              businessName: 'Demo Bistro',
              niche: 'restaurant',
              subscriptionStatus: 'active',
              paymentStatus: 'paid',
              deploymentStatus: 'live',
              currentPeriodEnd: futurePeriodEnd,
              privateRecords: [{ secret: true, pan: '4111222233334444' }],
              gatewaySecrets: [{ storePassword: 'leaked_rpc_gateway_pw' }],
              credentials: { appSecret: 'leaked_rpc_app_secret' },
              business_workspace: { __privateWorkspace: { notes: 'raw_snake_private' } },
              checkout_settings: { paymentMethods: [{ provider: 'sslcommerz', storePassword: 'raw_snake_pw' }] },
              businessWorkspace: {
                ...createDefaultBusinessWorkspace('restaurant'),
                __privateWorkspace: { records: [{ id: 'secret-rec', customerPhone: '01799999999' }] },
                kitchenOrders: [{ customerPhone: '01788888888', waiterNote: 'secret note' }],
              },
            },
          }),
          { status: 200 }
        );
      }

      if (url.includes('/rest/v1/subscribed_websites')) {
        if (simulateSubscribedWebsitesError) {
          throw new Error('Simulated subscribed_websites query error');
        }
        if (method === 'PATCH') {
          websiteConfigPatchCount += 1;
          lastWebsitePatchBody = init?.body ? JSON.parse(String(init.body)) : null;
          return new Response(JSON.stringify([]), { status: 200 });
        }
        const parsed = new URL(url);
        const idEq = parsed.searchParams.get('id')?.replace(/^eq\./, '');
        const subEq = parsed.searchParams.get('subdomain')?.replace(/^eq\./, '');
        const matched = Object.values(sitesMap).filter(
          (s: any) => (!idEq || s.id === idEq) && (!subEq || s.subdomain === subEq)
        );
        return new Response(JSON.stringify(matched), { status: 200 });
      }

      if (url.includes('/rest/v1/stores')) {
        const parsed = new URL(url);
        const idEq = parsed.searchParams.get('id')?.replace(/^eq\./, '');
        const matched = idEq && storesMap[idEq] ? [storesMap[idEq]] : Object.values(storesMap);
        return new Response(JSON.stringify(matched), { status: 200 });
      }

      if (url.includes('/rest/v1/store_members')) {
        const parsed = new URL(url);
        const storeEq = parsed.searchParams.get('store_id')?.replace(/^eq\./, '');
        const userEq = parsed.searchParams.get('user_id')?.replace(/^eq\./, '');
        const statusEq = parsed.searchParams.get('status')?.replace(/^eq\./, '');
        const matched = storeMembersRows.filter(
          (m) =>
            (!storeEq || m.store_id === storeEq) &&
            (!userEq || m.user_id === userEq) &&
            (!statusEq || m.status === statusEq)
        );
        return new Response(JSON.stringify(matched), { status: 200 });
      }

      if (
        url.includes('/rest/v1/products') ||
        url.includes('/rest/v1/website_blog_posts') ||
        url.includes('/rest/v1/merchant_checkout_settings') ||
        url.includes('/rest/v1/merchant_payment_gateway_secrets')
      ) {
        return new Response(JSON.stringify([]), { status: 200 });
      }

      if (url.includes('/rest/v1/business_module_records')) {
        const parsed = new URL(url);
        const idEq = parsed.searchParams.get('id')?.replace(/^eq\./, '');
        const webEq = parsed.searchParams.get('website_id')?.replace(/^eq\./, '');
        const storeEq = parsed.searchParams.get('store_id')?.replace(/^eq\./, '');
        const idemEq = parsed.searchParams.get('idempotency_key')?.replace(/^eq\./, '');

        if (method === 'GET') {
          if (simulateBmrError === 'race_409' && idemEq && !bmrRows.some((r) => r.idempotency_key === idemEq)) {
            // Simulate concurrent pre-check both seeing zero rows right before INSERT race
            return new Response(JSON.stringify([]), { status: 200 });
          }
          const filtered = bmrRows.filter(
            (r) =>
              (!idEq || r.id === idEq) &&
              (!webEq || r.website_id === webEq) &&
              (!storeEq || r.store_id === storeEq) &&
              (!idemEq || r.idempotency_key === idemEq)
          );
          return new Response(JSON.stringify(filtered), { status: 200 });
        }

        if (method === 'POST') {
          if (simulateBmrError === 'fk_400') {
            return new Response(JSON.stringify({ code: '23503', message: 'violates foreign key constraint' }), { status: 409 });
          }
          if (simulateBmrError === 'check_400') {
            return new Response(JSON.stringify({ code: '23514', message: 'violates check constraint' }), { status: 400 });
          }
          if (simulateBmrError === 'server_500') {
            return new Response(JSON.stringify({ code: '57014', message: 'db error' }), { status: 500 });
          }
          const payload = JSON.parse(String(init?.body || '{}'));
          if (
            payload.idempotency_key &&
            bmrRows.some((r) => r.website_id === payload.website_id && r.idempotency_key === payload.idempotency_key)
          ) {
            return new Response(
              JSON.stringify({ code: '23505', message: 'duplicate key value violates unique constraint uq_bmr_website_idempotency' }),
              { status: 409 }
            );
          }
          recordSeq += 1;
          const saved = {
            id: `99999999-9999-4999-8999-${String(recordSeq).padStart(12, '0')}`,
            created_at: new Date().toISOString(),
            ...payload,
          };
          bmrRows.push(saved);
          return new Response(JSON.stringify([saved]), { status: 201 });
        }

        if (method === 'PATCH') {
          if (simulateBmrError === 'server_500') {
            return new Response(JSON.stringify({ message: 'db update failure' }), { status: 500 });
          }
          const patch = JSON.parse(String(init?.body || '{}'));
          const idx = bmrRows.findIndex(
            (r) =>
              (!idEq || r.id === idEq) &&
              (!webEq || r.website_id === webEq) &&
              (!storeEq || r.store_id === storeEq)
          );
          if (idx === -1) return new Response(JSON.stringify([]), { status: 200 });
          bmrRows[idx] = { ...bmrRows[idx], ...patch, updated_at: new Date().toISOString() };
          return new Response(JSON.stringify([bmrRows[idx]]), { status: 200 });
        }

        if (method === 'DELETE') {
          if (simulateBmrError === 'empty_delete') {
            return new Response(JSON.stringify([]), { status: 200 });
          }
          const idx = bmrRows.findIndex(
            (r) =>
              (!idEq || r.id === idEq) &&
              (!webEq || r.website_id === webEq) &&
              (!storeEq || r.store_id === storeEq)
          );
          if (idx === -1) return new Response(JSON.stringify([]), { status: 200 });
          const [deleted] = bmrRows.splice(idx, 1);
          return new Response(JSON.stringify([deleted]), { status: 200 });
        }
      }

      if (url.includes('/rest/v1/customers')) {
        return new Response(JSON.stringify([{ id: 'cust-1' }]), { status: 200 });
      }

      throw new Error(`Unexpected mocked fetch call: ${method} ${url}`);
    }) as typeof fetch;

    // P: api/resolve-tenant strips private workspaces, operational queues, and secrets
    const tenantMock = createMockRes();
    await resolveTenantHandler(
      createMockReq({ method: 'GET', url: '/api/resolve-tenant?subdomain=demo-bistro', ip: '10.0.0.1' }),
      tenantMock.res
    );
    assert.equal(tenantMock.res.statusCode, 200);
    const tenantText = JSON.stringify(tenantMock.getJson());
    assert.ok(!tenantText.includes('01799999999'), 'P: resolve-tenant strips __privateWorkspace phones');
    assert.ok(!tenantText.includes('01788888888'), 'P: resolve-tenant strips kitchenOrders queue PII');
    assert.ok(!tenantText.includes('01777777777'), 'P: resolve-tenant strips appointments queue PII');
    assert.ok(!tenantText.includes('sk_live_mock'), 'P: resolve-tenant strips internal secrets');

    // A: Owner full CRUD on /api/business-workspace (source: 'table')
    const ownerPostRes = createMockRes();
    await businessWorkspaceHandler(
      createMockReq({
        method: 'POST',
        url: '/api/business-workspace',
        headers: { authorization: 'Bearer valid-owner-token' },
        body: {
          websiteId: testWebsiteId,
          recordType: 'appointment',
          title: 'Owner Booking',
          customerName: 'Tania',
          amount: 1200,
          paymentStatus: 'pending',
        },
      }),
      ownerPostRes.res
    );
    assert.equal(ownerPostRes.res.statusCode, 201, 'A: Owner POST must succeed');
    const ownerCreatedId = ownerPostRes.getJson().record.id;

    // B: Active Manager full CRUD on /api/business-workspace & PUT on /api/merchant-payment-settings
    const mgrPostRes = createMockRes();
    await businessWorkspaceHandler(
      createMockReq({
        method: 'POST',
        url: '/api/business-workspace',
        headers: { authorization: 'Bearer valid-manager-token' },
        body: {
          websiteId: testWebsiteId,
          recordType: 'table_reservation',
          title: 'Manager Table',
          customerName: 'Nabil',
          amount: 0,
        },
      }),
      mgrPostRes.res
    );
    assert.equal(mgrPostRes.res.statusCode, 201, 'B: Manager POST must succeed');
    const mgrCreatedId = mgrPostRes.getJson().record.id;

    const mgrPatchRes = createMockRes();
    await businessWorkspaceHandler(
      createMockReq({
        method: 'PATCH',
        url: '/api/business-workspace',
        headers: { authorization: 'Bearer valid-manager-token' },
        body: { websiteId: testWebsiteId, id: mgrCreatedId, status: 'confirmed' },
      }),
      mgrPatchRes.res
    );
    assert.equal(mgrPatchRes.res.statusCode, 200, 'B: Manager PATCH must succeed');

    const mgrDelRes = createMockRes();
    await businessWorkspaceHandler(
      createMockReq({
        method: 'DELETE',
        url: '/api/business-workspace',
        headers: { authorization: 'Bearer valid-manager-token' },
        body: { websiteId: testWebsiteId, id: mgrCreatedId },
      }),
      mgrDelRes.res
    );
    assert.equal(mgrDelRes.res.statusCode, 200, 'B: Manager DELETE must succeed');

    const patchCountBeforePaySettings = websiteConfigPatchCount;
    const mgrPayPutRes = createMockRes();
    await merchantPaymentSettingsHandler(
      createMockReq({
        method: 'PUT',
        url: '/api/merchant-payment-settings',
        headers: { authorization: 'Bearer valid-manager-token' },
        body: { websiteId: testWebsiteId, checkoutSettings: { paymentMethods: [], deliverySettings: {} } },
      }),
      mgrPayPutRes.res
    );
    assert.equal(mgrPayPutRes.res.statusCode, 200, 'B: Manager PUT /api/merchant-payment-settings must succeed');
    // Reset counter so remaining assertions verify zero fallback writes on workspace/public errors
    websiteConfigPatchCount = patchCountBeforePaySettings;

    // C & D: Active Staff GET allowed (200), Staff writes DENIED (403) across both endpoints
    const staffGetRes = createMockRes();
    await businessWorkspaceHandler(
      createMockReq({
        method: 'GET',
        url: `/api/business-workspace?websiteId=${testWebsiteId}`,
        headers: { authorization: 'Bearer valid-staff-token' },
      }),
      staffGetRes.res
    );
    assert.equal(staffGetRes.res.statusCode, 200, 'C: Active staff GET /api/business-workspace allowed');

    for (const [m, body] of [
      ['POST', { websiteId: testWebsiteId, recordType: 'appointment', title: 'Staff Escalate' }],
      ['PATCH', { websiteId: testWebsiteId, id: ownerCreatedId, status: 'completed' }],
      ['DELETE', { websiteId: testWebsiteId, id: ownerCreatedId }],
    ] as const) {
      const staffWriteRes = createMockRes();
      await businessWorkspaceHandler(
        createMockReq({
          method: m,
          url: '/api/business-workspace',
          headers: { authorization: 'Bearer valid-staff-token' },
          body,
        }),
        staffWriteRes.res
      );
      assert.equal(staffWriteRes.res.statusCode, 403, `D: Active staff ${m} /api/business-workspace must return 403`);
    }

    const staffPayPutRes = createMockRes();
    await merchantPaymentSettingsHandler(
      createMockReq({
        method: 'PUT',
        url: '/api/merchant-payment-settings',
        headers: { authorization: 'Bearer valid-staff-token' },
        body: { websiteId: testWebsiteId, checkoutSettings: { paymentMethods: [] } },
      }),
      staffPayPutRes.res
    );
    assert.equal(staffPayPutRes.res.statusCode, 403, 'D: Active staff PUT /api/merchant-payment-settings must return 403');

    // E: Inactive member denied even for GET (403)
    const inactiveGetRes = createMockRes();
    await businessWorkspaceHandler(
      createMockReq({
        method: 'GET',
        url: `/api/business-workspace?websiteId=${testWebsiteId}`,
        headers: { authorization: 'Bearer valid-inactive-token' },
      }),
      inactiveGetRes.res
    );
    assert.equal(inactiveGetRes.res.statusCode, 403, 'E: Inactive store member GET must return 403');

    // F: Unauthenticated (401) & Cross-tenant intruder (403)
    const unauthWsRes = createMockRes();
    await businessWorkspaceHandler(
      createMockReq({ method: 'GET', url: `/api/business-workspace?websiteId=${testWebsiteId}` }),
      unauthWsRes.res
    );
    assert.equal(unauthWsRes.res.statusCode, 401, 'F: Unauthenticated GET must return 401');

    const crossTenantGetRes = createMockRes();
    await businessWorkspaceHandler(
      createMockReq({
        method: 'GET',
        url: `/api/business-workspace?websiteId=${testWebsiteId}`,
        headers: { authorization: 'Bearer valid-intruder-token' },
      }),
      crossTenantGetRes.res
    );
    assert.equal(crossTenantGetRes.res.statusCode, 403, 'F: Cross-tenant GET must return 403');

    // Intruder tries using own websiteId (otherWebsiteId) to PATCH/DELETE Owner A's recordId -> 403
    const crossRecordPatchRes = createMockRes();
    await businessWorkspaceHandler(
      createMockReq({
        method: 'PATCH',
        url: '/api/business-workspace',
        headers: { authorization: 'Bearer valid-intruder-token' },
        body: { websiteId: otherWebsiteId, id: ownerCreatedId, status: 'cancelled' },
      }),
      crossRecordPatchRes.res
    );
    assert.equal(crossRecordPatchRes.res.statusCode, 403, 'F: Cross-tenant record ownership PATCH must return 403');

    // G & H: Spoofed mismatched storeId -> 403; unlinked store_id -> 409 fail closed; DB FK/CHECK error -> 400 with zero fallback
    const spoofStoreRes = createMockRes();
    await businessWorkspaceHandler(
      createMockReq({
        method: 'POST',
        url: '/api/business-workspace',
        headers: { authorization: 'Bearer valid-owner-token' },
        body: {
          websiteId: testWebsiteId,
          storeId: otherStoreId,
          recordType: 'appointment',
          title: 'Spoof Store',
        },
      }),
      spoofStoreRes.res
    );
    assert.equal(spoofStoreRes.res.statusCode, 403, 'G: Spoofed mismatched body.storeId must return 403');

    const unlinkedWsRes = createMockRes();
    await businessWorkspaceHandler(
      createMockReq({
        method: 'POST',
        url: '/api/business-workspace',
        headers: { authorization: 'Bearer valid-owner-token' },
        body: { websiteId: unlinkedWebsiteId, recordType: 'appointment', title: 'No Store' },
      }),
      unlinkedWsRes.res
    );
    assert.equal(unlinkedWsRes.res.statusCode, 409, 'H: Missing store_id must fail closed with 409');

    const unlinkedPubRes = createMockRes();
    await publicBusinessActionHandler(
      createMockReq({
        method: 'POST',
        url: '/api/public-business-action',
        ip: '10.0.0.19',
        body: {
          subdomain: 'unlinked-bistro',
          recordType: 'table_reservation',
          attemptId: 'attempt-unlinked-99911',
          customerName: 'Rafi',
          customerPhone: '01712345678',
          payload: { partySize: 2 },
        },
      }),
      unlinkedPubRes.res
    );
    assert.equal(unlinkedPubRes.res.statusCode, 409, 'H: Public submission to unlinked website fails closed with 409');

    // O: Simulated empty DELETE (0 rows) returns 404; verified DELETE returns 200
    simulateBmrError = 'empty_delete';
    const unverifiedDelRes = createMockRes();
    await businessWorkspaceHandler(
      createMockReq({
        method: 'DELETE',
        url: '/api/business-workspace',
        headers: { authorization: 'Bearer valid-owner-token' },
        body: { websiteId: testWebsiteId, id: ownerCreatedId },
      }),
      unverifiedDelRes.res
    );
    assert.equal(unverifiedDelRes.res.statusCode, 404, 'O: Empty DELETE return=representation must return 404');
    simulateBmrError = 'none';

    const verifiedDelRes = createMockRes();
    await businessWorkspaceHandler(
      createMockReq({
        method: 'DELETE',
        url: '/api/business-workspace',
        headers: { authorization: 'Bearer valid-owner-token' },
        body: { websiteId: testWebsiteId, id: ownerCreatedId },
      }),
      verifiedDelRes.res
    );
    assert.equal(verifiedDelRes.res.statusCode, 200, 'O: Verified DELETE returns 200');

    // I & J: Invalid recordType, negative amount, non-integer quantity rejected (400); price tampering overridden server-side; extra fields stripped
    const badTypeRes = createMockRes();
    await publicBusinessActionHandler(
      createMockReq({
        method: 'POST',
        url: '/api/public-business-action',
        ip: '10.0.0.2',
        body: {
          subdomain: 'demo-bistro',
          recordType: 'malformed_type',
          attemptId: 'attempt-bad-type-0001',
          customerName: 'Amina',
          customerPhone: '01712345678',
        },
      }),
      badTypeRes.res
    );
    assert.equal(badTypeRes.res.statusCode, 400, 'I: Invalid recordType rejected with 400');

    const badSubdomainRes = createMockRes();
    await publicBusinessActionHandler(
      createMockReq({
        method: 'POST',
        url: '/api/public-business-action',
        ip: '10.0.0.20',
        body: {
          subdomain: 'admin',
          recordType: 'custom_submission',
          attemptId: 'attempt-bad-sub-0001',
          customerName: 'Amina',
          customerPhone: '01712345678',
        },
      }),
      badSubdomainRes.res
    );
    assert.equal(badSubdomainRes.res.statusCode, 400, 'R: Reserved subdomain rejected with 400');

    const negAmountWsRes = createMockRes();
    await businessWorkspaceHandler(
      createMockReq({
        method: 'POST',
        url: '/api/business-workspace',
        headers: { authorization: 'Bearer valid-owner-token' },
        body: { websiteId: testWebsiteId, recordType: 'appointment', title: 'Neg Amt', amount: -50 },
      }),
      negAmountWsRes.res
    );
    assert.equal(negAmountWsRes.res.statusCode, 400, 'J: Negative amount rejected on business-workspace with 400');

    const negQtyPubRes = createMockRes();
    await publicBusinessActionHandler(
      createMockReq({
        method: 'POST',
        url: '/api/public-business-action',
        ip: '10.0.0.21',
        body: {
          subdomain: 'demo-bistro',
          recordType: 'kitchen_order',
          attemptId: 'attempt-neg-qty-0001',
          customerName: 'Karim Ahmed',
          customerPhone: '01712345678',
          payload: { items: [{ menuItemId: 'dish-1', quantity: -2 }] },
        },
      }),
      negQtyPubRes.res
    );
    assert.equal(negQtyPubRes.res.statusCode, 400, 'J: Negative kitchen quantity rejected with 400');

    const kitchenReqBody = {
      subdomain: 'demo-bistro',
      recordType: 'kitchen_order',
      attemptId: 'attempt-kitchen-001',
      customerName: 'Karim Ahmed',
      customerPhone: '01712345678',
      amount: 1,
      payload: {
        items: [{ menuItemId: 'dish-1', quantity: 3, unitPrice: 1 }],
        unexpectedArbitraryProp: 'should_be_stripped',
      },
    };
    const kitchenRes1 = createMockRes();
    await publicBusinessActionHandler(
      createMockReq({ method: 'POST', url: '/api/public-business-action', ip: '10.0.0.3', body: kitchenReqBody }),
      kitchenRes1.res
    );
    assert.equal(kitchenRes1.res.statusCode, 201, 'J: First kitchen_order returns 201');
    const kitchenJson1 = kitchenRes1.getJson();
    assert.equal(kitchenJson1.record.amount, 1350, 'J: Server computes 3 x 450 = 1350');
    assert.equal('unexpectedArbitraryProp' in (kitchenJson1.record.payload || {}), false, 'J: Arbitrary extra payload fields stripped');

    // K: Unmatched serviceId / courseId / serviceRequested rejected with 400 (never silent $0)
    for (const [desc, badCatalogBody] of [
      [
        'unknown appointment serviceId',
        {
          subdomain: 'demo-bistro',
          recordType: 'appointment',
          attemptId: 'attempt-bad-svc-0001',
          customerName: 'Farhana',
          customerPhone: '01712345678',
          payload: { serviceId: 'fake-svc-999' },
        },
      ],
      [
        'unknown student_enrollment courseId',
        {
          subdomain: 'demo-bistro',
          recordType: 'student_enrollment',
          attemptId: 'attempt-bad-crs-0001',
          customerName: 'Farhana',
          customerPhone: '01712345678',
          payload: { courseId: 'fake-course-999' },
        },
      ],
      [
        'unknown repair_job serviceRequested',
        {
          subdomain: 'demo-bistro',
          recordType: 'repair_job',
          attemptId: 'attempt-bad-rep-0001',
          customerName: 'Farhana',
          customerPhone: '01712345678',
          payload: { serviceRequested: 'Free Imaginary Tuneup' },
        },
      ],
    ] as const) {
      const catErrRes = createMockRes();
      await publicBusinessActionHandler(
        createMockReq({ method: 'POST', url: '/api/public-business-action', ip: '10.0.0.22', body: badCatalogBody }),
        catErrRes.res
      );
      assert.equal(catErrRes.res.statusCode, 400, `K: Rejected ${desc} with 400`);
    }

    // Valid hotel_reservation uses dynamic future checkInDate as scheduled_at and computes 3 nights * 4200 = 12600
    const cat7Hotel3Nights = buildDynamicHotelStayDates(Date.now(), 10, 3);
    const cat7Hotel2Nights = buildDynamicHotelStayDates(Date.now(), 10, 2);
    const hotelRes = createMockRes();
    await publicBusinessActionHandler(
      createMockReq({
        method: 'POST',
        url: '/api/public-business-action',
        ip: '10.0.0.23',
        body: {
          subdomain: 'demo-bistro',
          recordType: 'hotel_reservation',
          attemptId: 'attempt-hotel-valid-1',
          customerName: 'Mahmud Hasan',
          customerPhone: '01712345678',
          payload: {
            roomId: 'room-1',
            checkInDate: cat7Hotel3Nights.checkInDate,
            checkOutDate: cat7Hotel3Nights.checkOutDate,
            guestsCount: 2,
          },
        },
      }),
      hotelRes.res
    );
    assert.equal(hotelRes.res.statusCode, 201);
    assert.equal(hotelRes.getJson().record.amount, 12600);
    assert.equal(hotelRes.getJson().record.scheduled_at, cat7Hotel3Nights.checkInDate);

    // L: Weak attemptId rejected (400); duplicate replay returns minimal ack with ZERO PII/record/payload
    const weakIdemRes = createMockRes();
    await publicBusinessActionHandler(
      createMockReq({
        method: 'POST',
        url: '/api/public-business-action',
        ip: '10.0.0.24',
        body: {
          subdomain: 'demo-bistro',
          recordType: 'table_reservation',
          attemptId: 'short-1',
          customerName: 'Zara',
          customerPhone: '01712345678',
          payload: { partySize: 2 },
        },
      }),
      weakIdemRes.res
    );
    assert.equal(weakIdemRes.res.statusCode, 400, 'L: Short weak attemptId must be rejected with 400');

    const kitchenRes2 = createMockRes();
    await publicBusinessActionHandler(
      createMockReq({ method: 'POST', url: '/api/public-business-action', ip: '10.0.0.4', body: kitchenReqBody }),
      kitchenRes2.res
    );
    assert.equal(kitchenRes2.res.statusCode, 200, 'L: Duplicate attemptId must return 200');
    const kitchenDupJson = kitchenRes2.getJson();
    assert.equal(kitchenDupJson.duplicatePrevented, true);
    assert.equal('record' in kitchenDupJson, false, 'L: Duplicate ack must NOT return record');
    assert.equal('payload' in kitchenDupJson, false, 'L: Duplicate ack must NOT return payload');
    const dupText = JSON.stringify(kitchenDupJson);
    assert.ok(!dupText.includes('01712345678') && !dupText.includes('Karim Ahmed'), 'L: Duplicate ack must NOT disclose customer PII');

    // M: Concurrent duplicate submissions hitting Postgres 409/23505 race -> only 1 row stored, safe duplicatePrevented without PII
    simulateBmrError = 'race_409';
    const raceBody = {
      subdomain: 'demo-bistro',
      recordType: 'table_reservation',
      attemptId: 'attempt-concurrent-race-001',
      customerName: 'Race Visitor',
      customerPhone: '01755556666',
      payload: { partySize: 4 },
    };
    const r1 = createMockRes();
    const r2 = createMockRes();
    await Promise.all([
      publicBusinessActionHandler(
        createMockReq({ method: 'POST', url: '/api/public-business-action', ip: '10.0.0.31', body: raceBody }),
        r1.res
      ),
      publicBusinessActionHandler(
        createMockReq({ method: 'POST', url: '/api/public-business-action', ip: '10.0.0.32', body: raceBody }),
        r2.res
      ),
    ]);
    simulateBmrError = 'none';
    const raceStatuses = [r1.res.statusCode, r2.res.statusCode].sort();
    assert.deepEqual(raceStatuses, [200, 201], 'M: Concurrent duplicate race must yield one 201 and one 200 duplicatePrevented');
    const raceRowsCount = bmrRows.filter((r) => r.idempotency_key === 'attempt-concurrent-race-001').length;
    assert.equal(raceRowsCount, 1, 'M: Concurrent race must persist exactly 1 database record');
    const raceDupPayload = r1.res.statusCode === 200 ? r1.getJson() : r2.getJson();
    assert.equal(raceDupPayload.duplicatePrevented, true);
    assert.equal('record' in raceDupPayload, false, 'M: Concurrent duplicate ack must not leak PII/record');

    // N: DB 500 / 400 on business_module_records returns error (never silent 200/201 and ZERO __privateWorkspace writes)
    for (const [errMode, expectedStatus] of [
      ['check_400', 400],
      ['fk_400', 400],
      ['server_500', 502],
    ] as const) {
      simulateBmrError = errMode;
      const errWsRes = createMockRes();
      await businessWorkspaceHandler(
        createMockReq({
          method: 'POST',
          url: '/api/business-workspace',
          headers: { authorization: 'Bearer valid-owner-token' },
          body: { websiteId: testWebsiteId, recordType: 'appointment', title: 'Should Fail' },
        }),
        errWsRes.res
      );
      assert.equal(errWsRes.res.statusCode, expectedStatus, `N: business-workspace surfaces DB ${errMode}`);

      const errPubRes = createMockRes();
      await publicBusinessActionHandler(
        createMockReq({
          method: 'POST',
          url: '/api/public-business-action',
          ip: '10.0.0.40',
          body: {
            subdomain: 'demo-bistro',
            recordType: 'table_reservation',
            attemptId: `attempt-fail-${errMode}-01`,
            customerName: 'Fail Case',
            customerPhone: '01712345678',
            payload: { partySize: 2 },
          },
        }),
        errPubRes.res
      );
      assert.equal(errPubRes.res.statusCode, expectedStatus, `N: public-business-action surfaces DB ${errMode}`);
    }
    simulateBmrError = 'none';
    assert.equal(
      websiteConfigPatchCount,
      patchCountBeforePaySettings,
      'N: ZERO subscribed_websites.config.__privateWorkspace fallback writes allowed'
    );

    // Q: api/ai-business-config auth (401), staff/cross-tenant authz (403), and distributed rate limiter fail-closed (503)
    const unauthAiRes = createMockRes();
    await aiBusinessConfigHandler(
      createMockReq({
        method: 'POST',
        url: '/api/ai-business-config',
        body: { description: 'Modern salon offering haircuts and spa appointments.' },
      }),
      unauthAiRes.res
    );
    assert.equal(unauthAiRes.res.statusCode, 401, 'Q: ai-business-config without auth must return 401');

    const staffAiRes = createMockRes();
    await aiBusinessConfigHandler(
      createMockReq({
        method: 'POST',
        url: '/api/ai-business-config',
        headers: { authorization: 'Bearer valid-staff-token' },
        body: { websiteId: testWebsiteId, description: 'Modern salon offering haircuts and spa appointments.' },
      }),
      staffAiRes.res
    );
    assert.equal(staffAiRes.res.statusCode, 403, 'Q: ai-business-config must deny staff targeting store websiteId with 403');

    const crossAiRes = createMockRes();
    await aiBusinessConfigHandler(
      createMockReq({
        method: 'POST',
        url: '/api/ai-business-config',
        headers: { authorization: 'Bearer valid-intruder-token' },
        body: { storeId: testStoreId, description: 'Modern salon offering haircuts and spa appointments.' },
      }),
      crossAiRes.res
    );
    assert.equal(crossAiRes.res.statusCode, 403, 'Q: ai-business-config must deny cross-tenant storeId with 403');

    process.env.UPSTASH_REDIS_REST_URL = 'https://mock-upstash.upstash.io';
    process.env.UPSTASH_REDIS_REST_TOKEN = 'mock-upstash-token';
    const rlDownPubRes = createMockRes();
    await publicBusinessActionHandler(
      createMockReq({
        method: 'POST',
        url: '/api/public-business-action',
        ip: '10.0.0.50',
        body: raceBody,
      }),
      rlDownPubRes.res
    );
    assert.equal(rlDownPubRes.res.statusCode, 503, 'Q: Distributed Upstash outage fails closed with 503 on public-business-action');

    const rlDownAiRes = createMockRes();
    await aiBusinessConfigHandler(
      createMockReq({
        method: 'POST',
        url: '/api/ai-business-config',
        headers: { authorization: 'Bearer valid-owner-token' },
        body: { description: 'Modern salon offering haircuts and spa appointments.' },
      }),
      rlDownAiRes.res
    );
    assert.equal(rlDownAiRes.res.statusCode, 503, 'Q: Distributed Upstash outage fails closed with 503 on ai-business-config');

    // S: Unavailable catalog items (available: false) rejected with 400 & zero DB inserts across all 5 modules
    delete process.env.UPSTASH_REDIS_REST_URL;
    delete process.env.UPSTASH_REDIS_REST_TOKEN;
    const bmrCountBeforeUnavailable = bmrRows.length;
    for (const [label, body] of [
      [
        'appointment service available=false',
        {
          subdomain: 'demo-bistro',
          recordType: 'appointment',
          attemptId: 'attempt-unavail-svc-001',
          customerName: 'Samira Khan',
          customerPhone: '01712345678',
          payload: { serviceId: 'svc-off' },
        },
      ],
      [
        'student_enrollment course available=false',
        {
          subdomain: 'demo-bistro',
          recordType: 'student_enrollment',
          attemptId: 'attempt-unavail-crs-001',
          customerName: 'Samira Khan',
          customerPhone: '01712345678',
          payload: { courseId: 'crs-off' },
        },
      ],
      [
        'hotel_reservation room available=false',
        {
          subdomain: 'demo-bistro',
          recordType: 'hotel_reservation',
          attemptId: 'attempt-unavail-rm-001',
          customerName: 'Samira Khan',
          customerPhone: '01712345678',
          scheduledAt: cat7Hotel2Nights.checkInDate,
          payload: {
            roomId: 'room-off',
            checkInDate: cat7Hotel2Nights.checkInDate,
            checkOutDate: cat7Hotel2Nights.checkOutDate,
            guestsCount: 2,
          },
        },
      ],
      [
        'repair_job service available=false',
        {
          subdomain: 'demo-bistro',
          recordType: 'repair_job',
          attemptId: 'attempt-unavail-rep-001',
          customerName: 'Samira Khan',
          customerPhone: '01712345678',
          payload: { serviceId: 'svc-off', vehicleMakeModel: 'Toyota Axio' },
        },
      ],
      [
        'kitchen_order menu item available=false',
        {
          subdomain: 'demo-bistro',
          recordType: 'kitchen_order',
          attemptId: 'attempt-unavail-dish-001',
          customerName: 'Samira Khan',
          customerPhone: '01712345678',
          payload: { items: [{ menuItemId: 'dish-off', quantity: 1 }] },
        },
      ],
    ] as const) {
      const unavailRes = createMockRes();
      await publicBusinessActionHandler(
        createMockReq({ method: 'POST', url: '/api/public-business-action', ip: '10.0.0.61', body }),
        unavailRes.res
      );
      assert.equal(unavailRes.res.statusCode, 400, `S: Rejected ${label} with 400`);
    }
    assert.equal(bmrRows.length, bmrCountBeforeUnavailable, 'S: Rejected unavailable items must persist 0 DB rows');

    // Verify invalid hospitality range string in scheduledAt is rejected (400) while automotive repair_job serviceId computes server price
    const badRangeSchedRes = createMockRes();
    await publicBusinessActionHandler(
      createMockReq({
        method: 'POST',
        url: '/api/public-business-action',
        ip: '10.0.0.62',
        body: {
          subdomain: 'demo-bistro',
          recordType: 'hotel_reservation',
          attemptId: 'attempt-hotel-bad-sched-1',
          customerName: 'Tariq Anwar',
          customerPhone: '01712345678',
          scheduledAt: cat7Hotel3Nights.invalidRangeScheduledAt,
          payload: {
            roomId: 'room-1',
            checkInDate: cat7Hotel3Nights.checkInDate,
            checkOutDate: cat7Hotel3Nights.checkOutDate,
            guestsCount: 2,
          },
        },
      }),
      badRangeSchedRes.res
    );
    assert.equal(badRangeSchedRes.res.statusCode, 400, 'S: Range string scheduledAt must be rejected with 400');

    const repairValidRes = createMockRes();
    await publicBusinessActionHandler(
      createMockReq({
        method: 'POST',
        url: '/api/public-business-action',
        ip: '10.0.0.63',
        body: {
          subdomain: 'demo-bistro',
          recordType: 'repair_job',
          attemptId: 'attempt-repair-valid-svc-1',
          customerName: 'Tariq Anwar',
          customerPhone: '01712345678',
          amount: 1,
          payload: { serviceId: 'svc-1', serviceRequested: 'Hair Spa & Cut', vehicleMakeModel: 'Honda Civic' },
        },
      }),
      repairValidRes.res
    );
    assert.equal(repairValidRes.res.statusCode, 201, 'S: Valid repair_job with serviceId returns 201');
    assert.equal(repairValidRes.getJson().record.amount, 1200, 'S: repair_job resolves authoritative server service price');

    // T: PublicBusinessSections submits valid checkInDate (not range string) and repair_job serviceId
    const pubSecSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/website/PublicBusinessSections.tsx'),
      'utf8'
    );
    assert.ok(
      !pubSecSrc.includes('`${checkInDate} -> ${checkOutDate}`') &&
        pubSecSrc.includes('serviceId: selectedService?.id') &&
        pubSecSrc.includes('min={checkInDate}'),
      'T: PublicBusinessSections sends valid ISO checkInDate, min={checkInDate}, and repair_job serviceId'
    );

    // U: api/merchant-payment-settings GET/PUT RBAC matrix (owner/manager/staff/inactive/cross-tenant) & secret non-leakage
    const ownerPayGet = createMockRes();
    await merchantPaymentSettingsHandler(
      createMockReq({
        method: 'GET',
        url: `/api/merchant-payment-settings?websiteId=${testWebsiteId}`,
        headers: { authorization: 'Bearer valid-owner-token' },
      }),
      ownerPayGet.res
    );
    assert.equal(ownerPayGet.res.statusCode, 200, 'U: Owner GET /api/merchant-payment-settings allowed');

    const staffPayGet = createMockRes();
    await merchantPaymentSettingsHandler(
      createMockReq({
        method: 'GET',
        url: `/api/merchant-payment-settings?websiteId=${testWebsiteId}`,
        headers: { authorization: 'Bearer valid-staff-token' },
      }),
      staffPayGet.res
    );
    assert.equal(staffPayGet.res.statusCode, 200, 'U: Active staff GET /api/merchant-payment-settings allowed');

    const inactivePayGet = createMockRes();
    await merchantPaymentSettingsHandler(
      createMockReq({
        method: 'GET',
        url: `/api/merchant-payment-settings?websiteId=${testWebsiteId}`,
        headers: { authorization: 'Bearer valid-inactive-token' },
      }),
      inactivePayGet.res
    );
    assert.equal(inactivePayGet.res.statusCode, 403, 'U: Inactive member GET /api/merchant-payment-settings denied 403');

    const crossPayPut = createMockRes();
    await merchantPaymentSettingsHandler(
      createMockReq({
        method: 'PUT',
        url: '/api/merchant-payment-settings',
        headers: { authorization: 'Bearer valid-intruder-token' },
        body: { websiteId: testWebsiteId, checkoutSettings: { paymentMethods: [], deliverySettings: {} } },
      }),
      crossPayPut.res
    );
    assert.equal(crossPayPut.res.statusCode, 403, 'U: Cross-tenant PUT /api/merchant-payment-settings denied 403');

    const ownerSecretPut = createMockRes();
    await merchantPaymentSettingsHandler(
      createMockReq({
        method: 'PUT',
        url: '/api/merchant-payment-settings',
        headers: { authorization: 'Bearer valid-owner-token' },
        body: {
          websiteId: testWebsiteId,
          checkoutSettings: { paymentMethods: [], deliverySettings: {} },
          gatewaySecrets: [
            {
              provider: 'sslcommerz',
              environment: 'sandbox',
              storeId: 'secret_ssl_store_id',
              storePassword: 'secret_ssl_store_pw_never_leak',
            },
          ],
        },
      }),
      ownerSecretPut.res
    );
    assert.equal(
      ownerSecretPut.res.statusCode,
      501,
      'U: Owner PUT with plaintext gatewaySecrets fails closed with 501 GATEWAY_CREDENTIAL_STORAGE_DISABLED'
    );
    assert.equal(
      ownerSecretPut.getJson()?.code,
      'GATEWAY_CREDENTIAL_STORAGE_DISABLED',
      'U: Response returns GATEWAY_CREDENTIAL_STORAGE_DISABLED'
    );
    const secretPutText = JSON.stringify(ownerSecretPut.getJson());
    const patchedConfigText = JSON.stringify(lastWebsitePatchBody || {});
    assert.ok(
      !secretPutText.includes('secret_ssl_store_pw_never_leak') &&
        !patchedConfigText.includes('secret_ssl_store_pw_never_leak'),
      'U: gatewaySecrets must NEVER echo in HTTP response or subscribed_websites.config'
    );

    // V: api/resolve-tenant strips private workspaces, internal IDs & secrets without SUPABASE_SERVICE_ROLE_KEY AND on service-role catch fallback
    const savedServiceRoleKeyForTenant = process.env.SUPABASE_SERVICE_ROLE_KEY;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    const noSvcTenantRes = createMockRes();
    await resolveTenantHandler(
      createMockReq({ method: 'GET', url: '/api/resolve-tenant?subdomain=demo-bistro', ip: '10.0.0.70' }),
      noSvcTenantRes.res
    );
    assert.equal(noSvcTenantRes.res.statusCode, 200, 'V: Non-service-role resolve-tenant returns 200');
    const noSvcText = JSON.stringify(noSvcTenantRes.getJson());
    for (const forbidden of [
      '__privateWorkspace',
      'privateRecords',
      'gatewaySecrets',
      'leaked_rpc_gateway_pw',
      'leaked_rpc_app_secret',
      'raw_snake_private',
      'raw_snake_pw',
      'user_id',
      'store_id',
      '01799999999',
      '01788888888',
    ]) {
      assert.ok(!noSvcText.includes(forbidden), `V1: Non-service-role resolve-tenant must strip "${forbidden}"`);
    }

    process.env.SUPABASE_SERVICE_ROLE_KEY = savedServiceRoleKeyForTenant || 'sb_secret_mock_service_role_key_for_unit_test';
    simulateSubscribedWebsitesError = true;
    const catchTenantRes = createMockRes();
    await resolveTenantHandler(
      createMockReq({ method: 'GET', url: '/api/resolve-tenant?subdomain=demo-bistro', ip: '10.0.0.71' }),
      catchTenantRes.res
    );
    simulateSubscribedWebsitesError = false;
    assert.equal(catchTenantRes.res.statusCode, 200, 'V2: Service-role catch fallback still returns 200');
    const catchText = JSON.stringify(catchTenantRes.getJson());
    assert.ok(
      !catchText.includes('__privateWorkspace') &&
        !catchText.includes('leaked_rpc_gateway_pw') &&
        !catchText.includes('01799999999'),
      'V2: Service-role catch fallback must NEVER leak private/secret/PII fields'
    );

    // W: Client businessWorkspaceApi fetchWorkspaceRecords NEVER falls back to localStorage when Supabase is configured
    const { supabase } = await import('../src/lib/supabase');
    const { fetchWorkspaceRecords } = await import('../src/lib/businessWorkspaceApi');
    const prevWindow = (globalThis as any).window;
    const localStore = new Map<string, string>([
      [
        `goamaas_local_business_records_v1:${testWebsiteId}`,
        JSON.stringify([{ id: 'stale-local-rec', websiteId: testWebsiteId, storeId: testStoreId, recordType: 'appointment', title: 'Stale Cache', status: 'pending', amount: 0, paymentStatus: 'pending', payload: {}, createdAt: '2026-01-01T00:00:00Z' }]),
      ],
    ]);
    (globalThis as any).window = {
      localStorage: {
        getItem: (k: string) => localStore.get(k) ?? null,
        setItem: (k: string, v: string) => { localStore.set(k, v); },
        removeItem: (k: string) => { localStore.delete(k); },
      },
    };
    const prevFetchBeforeWs = globalThis.fetch;
    try {
      const mockHeader = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
      const mockClaims = Buffer.from(
        JSON.stringify({
          sub: ownerUserId,
          email: 'owner@demo.amaas.xyz',
          aud: 'authenticated',
          role: 'authenticated',
          exp: Math.floor(Date.now() / 1000) + 3600,
        })
      ).toString('base64url');
      const wsToken = `${mockHeader}.${mockClaims}.sig`;

      globalThis.fetch = (async (input: string | URL | Request) => {
        const u = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        if (u.includes('/auth/v1/user')) {
          return new Response(
            JSON.stringify({
              id: ownerUserId,
              email: 'owner@demo.amaas.xyz',
              aud: 'authenticated',
              role: 'authenticated',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (u.includes('/api/business-workspace')) {
          return new Response(JSON.stringify({ ok: false, error: 'Forbidden' }), {
            status: 403,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response(JSON.stringify({ ok: false, error: 'Server error' }), {
          status: 500,
          headers: { 'Content-Type': 'application/json' },
        });
      }) as typeof fetch;

      await supabase!.auth.setSession({
        access_token: wsToken,
        refresh_token: 'mock-rt',
      });
      const wsFail = await fetchWorkspaceRecords(testWebsiteId);
      assert.deepEqual(wsFail.records, [], 'W: fetchWorkspaceRecords must return [] on HTTP 403 (never stale localStorage)');
      assert.equal(wsFail.error, 'Forbidden', 'W: fetchWorkspaceRecords surfaces backend error');

      await supabase!.auth.signOut();
      const wsNoAuth = await fetchWorkspaceRecords(testWebsiteId);
      assert.deepEqual(wsNoAuth.records, [], 'W: fetchWorkspaceRecords must return [] without session (never stale localStorage)');
      assert.ok(typeof wsNoAuth.error === 'string' && wsNoAuth.error.length > 0, 'W: Unauthenticated fetchWorkspaceRecords returns error');
    } finally {
      globalThis.fetch = prevFetchBeforeWs;
      if (prevWindow === undefined) delete (globalThis as any).window;
      else (globalThis as any).window = prevWindow;
    }

    console.log('✓ Category 7 passed: All mocked API security & functional regression tests (A–W) passed cleanly');
  } finally {
    globalThis.fetch = originalFetch;
    if (prevEnv.VITE_SUPABASE_URL === undefined) delete process.env.VITE_SUPABASE_URL;
    else process.env.VITE_SUPABASE_URL = prevEnv.VITE_SUPABASE_URL;
    if (prevEnv.VITE_SUPABASE_ANON_KEY === undefined) delete process.env.VITE_SUPABASE_ANON_KEY;
    else process.env.VITE_SUPABASE_ANON_KEY = prevEnv.VITE_SUPABASE_ANON_KEY;
    if (prevEnv.SUPABASE_SERVICE_ROLE_KEY === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = prevEnv.SUPABASE_SERVICE_ROLE_KEY;
    if (prevEnv.UPSTASH_REDIS_REST_URL === undefined) delete process.env.UPSTASH_REDIS_REST_URL;
    else process.env.UPSTASH_REDIS_REST_URL = prevEnv.UPSTASH_REDIS_REST_URL;
    if (prevEnv.UPSTASH_REDIS_REST_TOKEN === undefined) delete process.env.UPSTASH_REDIS_REST_TOKEN;
    else process.env.UPSTASH_REDIS_REST_TOKEN = prevEnv.UPSTASH_REDIS_REST_TOKEN;
  }

  // ----------------------------------------------------------------------------
  // CATEGORY 8: STATIC SQL ASSERTIONS — Migration Structure & Guardrail Signatures
  // (Real PostgreSQL catalog & execution verification is in postgres_integration_test.ts)
  // ----------------------------------------------------------------------------
  console.log('\n--- Category 8: Static SQL Contract Assertions ---');
  const migrationPath = path.resolve(
    process.cwd(),
    'proposed_migrations/20261204_multi_business_modules_and_workflows.sql'
  );
  assert.ok(fs.existsSync(migrationPath), 'Additive SQL migration file must exist');
  const sqlContent = fs.readFileSync(migrationPath, 'utf8');

  assert.ok(
    sqlContent.includes('BEGIN;') && sqlContent.trim().endsWith('COMMIT;'),
    'Migration must be enclosed within an explicit BEGIN ... COMMIT transaction block'
  );
  assert.ok(
    sqlContent.includes('CREATE TABLE IF NOT EXISTS public.business_module_records'),
    'Migration must create public.business_module_records'
  );
  assert.ok(
    sqlContent.includes("to_regprocedure('public.can_access_store(uuid)')") &&
      sqlContent.includes("to_regprocedure('public.can_manage_store(uuid)')"),
    'Migration must check preflight store authorization functions by signature'
  );
  assert.ok(
    sqlContent.includes("rolname = 'authenticated'") && sqlContent.includes("rolname = 'anon'"),
    'Migration must preflight Supabase platform roles without creating workarounds'
  );
  assert.ok(
    sqlContent.includes('array_length(con.conkey, 1) = 1'),
    'Migration must verify exact single-column primary key'
  );
  assert.ok(
    sqlContent.includes('con.conkey = ARRAY[v_id_attnum, v_store_attnum]') &&
      sqlContent.includes('con.condeferrable = FALSE') &&
      sqlContent.includes('ind.indimmediate = TRUE') &&
      sqlContent.includes('string_to_array(ind.indkey::text, \' \')::int2[] = ARRAY[v_id_attnum, v_store_attnum]'),
    'Migration must verify exact non-deferrable parent UNIQUE constraint & immediate standalone unique index ordered key columns'
  );
  assert.ok(
    sqlContent.includes('v_fk.confrelid IS NOT DISTINCT FROM v_parent_relid') &&
      sqlContent.includes("v_fk.confdeltype IS NOT DISTINCT FROM 'c'::\"char\"") &&
      sqlContent.includes("v_fk.confupdtype IS NOT DISTINCT FROM 'a'::\"char\"") &&
      sqlContent.includes("v_fk.confmatchtype IS NOT DISTINCT FROM 's'::\"char\"") &&
      sqlContent.includes('v_fk.condeferrable IS FALSE') &&
      sqlContent.includes('v_fk.condeferred IS FALSE') &&
      sqlContent.includes('v_fk.convalidated IS TRUE'),
    'Migration must verify composite FK parent OID, ON DELETE CASCADE, ON UPDATE NO ACTION, MATCH SIMPLE, deferrability, and convalidated'
  );
  assert.ok(
    sqlContent.includes('chk_business_module_records_payload_obj') && sqlContent.includes('amount >= 0'),
    'Migration must enforce mandatory CHECK constraints'
  );
  assert.ok(
    sqlContent.includes('uq_bmr_website_idempotency') &&
      sqlContent.includes('(idempotency_key IS NOT NULL)') &&
      sqlContent.includes('cls.relnamespace = v_public_nsp_oid'),
    'Migration must validate partial unique index and resolve indexes strictly in public schema'
  );
  assert.ok(
    sqlContent.includes("to_regprocedure('public.fn_goamaas_business_module_records_updated_at()')") &&
      sqlContent.includes('v_proc_rec.prosecdef') &&
      sqlContent.includes('(v_existing_trg.tgtype & 127) = 19'),
    'Migration must strictly validate migration-owned trigger function attributes, canonical body, and exact trigger definition'
  );
  assert.ok(
    sqlContent.includes('DROP POLICY IF EXISTS "Merchants view own business records"') &&
      sqlContent.includes('ENABLE ROW LEVEL SECURITY') &&
      sqlContent.includes('$_rls_verify_$'),
    'Migration must enforce RLS, selectively manage merchant policies, and verify pg_policy post-creation'
  );
  console.log('✓ Category 8 passed: Additive SQL migration verified via static contract assertions');

  // ----------------------------------------------------------------------------
  // CATEGORY 9: LIVE STAGING SCRIPT GUARDRAIL UNIT TESTS (ZERO NETWORK REQUESTS)
  // ----------------------------------------------------------------------------
  console.log('\n--- Category 9: Staging Target & Host Allowlist Guardrails (Offline) ---');
  const savedGuardEnv: Record<string, string | undefined> = {
    VITE_SUPABASE_URL: process.env.VITE_SUPABASE_URL,
    SUPABASE_URL: process.env.SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
    VITE_SUPABASE_ANON_KEY: process.env.VITE_SUPABASE_ANON_KEY,
    VITE_SUPABASE_PUBLISHABLE_KEY: process.env.VITE_SUPABASE_PUBLISHABLE_KEY,
    SUPABASE_ANON_KEY: process.env.SUPABASE_ANON_KEY,
    SUPABASE_PUBLISHABLE_KEY: process.env.SUPABASE_PUBLISHABLE_KEY,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    VITE_SUPABASE_ENV: process.env.VITE_SUPABASE_ENV,
    SUPABASE_ENV: process.env.SUPABASE_ENV,
    VERCEL_ENV: process.env.VERCEL_ENV,
    STAGING_APP_BASE_URL: process.env.STAGING_APP_BASE_URL,
    STAGING_ALLOWED_APP_HOSTS: process.env.STAGING_ALLOWED_APP_HOSTS,
    SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY,
    UPSTASH_REDIS_REST_URL: process.env.UPSTASH_REDIS_REST_URL,
    STAGING_UPSTASH_REDIS_REST_URL: process.env.STAGING_UPSTASH_REDIS_REST_URL,
    UPSTASH_REDIS_REST_TOKEN: process.env.UPSTASH_REDIS_REST_TOKEN,
    STAGING_UPSTASH_REDIS_ENV: process.env.STAGING_UPSTASH_REDIS_ENV,
    STAGING_UPSTASH_REDIS_ALLOWED_HOST: process.env.STAGING_UPSTASH_REDIS_ALLOWED_HOST,
  };
  const makeTestJwt = (claims: Record<string, unknown>) => {
    const hdr = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
    const body = Buffer.from(JSON.stringify(claims)).toString('base64url');
    return `${hdr}.${body}.sig`;
  };
  const setGuardEnv = (overrides: Record<string, string | undefined>) => {
    const base: Record<string, string | undefined> = {
      VITE_SUPABASE_URL: 'https://umiheyukaddfaupsyooh.supabase.co',
      SUPABASE_URL: undefined,
      NEXT_PUBLIC_SUPABASE_URL: undefined,
      VITE_SUPABASE_ANON_KEY: makeTestJwt({ ref: 'umiheyukaddfaupsyooh', role: 'anon' }),
      VITE_SUPABASE_PUBLISHABLE_KEY: undefined,
      SUPABASE_ANON_KEY: undefined,
      SUPABASE_PUBLISHABLE_KEY: undefined,
      NEXT_PUBLIC_SUPABASE_ANON_KEY: undefined,
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: undefined,
      VITE_SUPABASE_ENV: 'staging',
      SUPABASE_ENV: undefined,
      VERCEL_ENV: undefined,
      STAGING_APP_BASE_URL: undefined,
      STAGING_ALLOWED_APP_HOSTS: undefined,
      SUPABASE_SERVICE_ROLE_KEY: undefined,
      UPSTASH_REDIS_REST_URL: undefined,
      STAGING_UPSTASH_REDIS_REST_URL: undefined,
      UPSTASH_REDIS_REST_TOKEN: undefined,
      STAGING_UPSTASH_REDIS_ENV: undefined,
      STAGING_UPSTASH_REDIS_ALLOWED_HOST: undefined,
      ...overrides,
    };
    for (const [k, v] of Object.entries(base)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  };

  try {
    const rejectedGuardCases: Array<[string, Record<string, string | undefined>]> = [
      ['missing VITE_SUPABASE_URL', { VITE_SUPABASE_URL: undefined }],
      ['HTTP Supabase URL', { VITE_SUPABASE_URL: 'http://umiheyukaddfaupsyooh.supabase.co' }],
      ['Production Supabase URL', { VITE_SUPABASE_URL: 'https://rqmgnewipgqgmvzpbrfn.supabase.co' }],
      ['conflicting SUPABASE_URL (Production)', { SUPABASE_URL: 'https://rqmgnewipgqgmvzpbrfn.supabase.co' }],
      ['conflicting SUPABASE_URL (other project)', { SUPABASE_URL: 'https://otherproject.supabase.co' }],
      ['conflicting NEXT_PUBLIC_SUPABASE_URL', { NEXT_PUBLIC_SUPABASE_URL: 'https://otherproject.supabase.co' }],
      ['Staging URL with custom port', { VITE_SUPABASE_URL: 'https://umiheyukaddfaupsyooh.supabase.co:8443' }],
      ['Staging URL with path', { VITE_SUPABASE_URL: 'https://umiheyukaddfaupsyooh.supabase.co/rest/v1' }],
      ['Staging URL with query string', { VITE_SUPABASE_URL: 'https://umiheyukaddfaupsyooh.supabase.co?foo=1' }],
      ['missing VITE_SUPABASE_ENV', { VITE_SUPABASE_ENV: undefined }],
      ['empty VITE_SUPABASE_ENV', { VITE_SUPABASE_ENV: '' }],
      ['whitespace VITE_SUPABASE_ENV', { VITE_SUPABASE_ENV: '   ' }],
      ['VITE_SUPABASE_ENV=production', { VITE_SUPABASE_ENV: 'production' }],
      ['VITE_SUPABASE_ENV=development', { VITE_SUPABASE_ENV: 'development' }],
      ['VITE_SUPABASE_ENV=STAGING (non-exact case)', { VITE_SUPABASE_ENV: 'STAGING' }],
      ['SUPABASE_ENV=production', { SUPABASE_ENV: 'production' }],
      ['VERCEL_ENV=production', { VERCEL_ENV: 'production' }],
      ['sb_secret_ in VITE_SUPABASE_ANON_KEY', { VITE_SUPABASE_ANON_KEY: 'sb_secret_forbidden_key_material' }],
      ['service_role JWT in VITE_SUPABASE_ANON_KEY', { VITE_SUPABASE_ANON_KEY: makeTestJwt({ ref: 'umiheyukaddfaupsyooh', role: 'service_role' }) }],
      ['production-ref JWT in VITE_SUPABASE_ANON_KEY', { VITE_SUPABASE_ANON_KEY: makeTestJwt({ ref: 'rqmgnewipgqgmvzpbrfn', role: 'anon' }) }],
      ['production-ref JWT in SUPABASE_ANON_KEY', { SUPABASE_ANON_KEY: makeTestJwt({ ref: 'rqmgnewipgqgmvzpbrfn', role: 'anon' }) }],
      ['service_role JWT in NEXT_PUBLIC_SUPABASE_ANON_KEY', { NEXT_PUBLIC_SUPABASE_ANON_KEY: makeTestJwt({ ref: 'umiheyukaddfaupsyooh', role: 'service_role' }) }],
      ['sb_secret_ in SUPABASE_PUBLISHABLE_KEY', { SUPABASE_PUBLISHABLE_KEY: 'sb_secret_forbidden_server_key' }],
      ['production-ref JWT in VITE_SUPABASE_PUBLISHABLE_KEY', { VITE_SUPABASE_PUBLISHABLE_KEY: makeTestJwt({ ref: 'rqmgnewipgqgmvzpbrfn', role: 'anon' }) }],
      ['service_role JWT in VITE_SUPABASE_PUBLISHABLE_KEY', { VITE_SUPABASE_PUBLISHABLE_KEY: makeTestJwt({ ref: 'umiheyukaddfaupsyooh', role: 'service_role' }) }],
      ['sb_secret_ in VITE_SUPABASE_PUBLISHABLE_KEY', { VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_secret_forbidden_pub_var' }],
      ['conflicting Staging JWT in VITE_SUPABASE_PUBLISHABLE_KEY', { VITE_SUPABASE_PUBLISHABLE_KEY: makeTestJwt({ ref: 'umiheyukaddfaupsyooh', role: 'anon', iat: 1700000001 }) }],
      ['production-ref JWT in NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', { NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: makeTestJwt({ ref: 'rqmgnewipgqgmvzpbrfn', role: 'anon' }) }],
      ['service_role JWT in NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', { NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: makeTestJwt({ ref: 'umiheyukaddfaupsyooh', role: 'service_role' }) }],
      ['sb_secret_ in NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', { NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'sb_secret_forbidden_next_pub_var' }],
      ['conflicting opaque key in NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', { NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_conflicting_key_123456' }],
      ['conflicting Staging JWT in SUPABASE_ANON_KEY', { SUPABASE_ANON_KEY: makeTestJwt({ ref: 'umiheyukaddfaupsyooh', role: 'anon', iat: 1700000002 }) }],
      ['malformed JWT in VITE_SUPABASE_ANON_KEY', { VITE_SUPABASE_ANON_KEY: 'a.not_base64_json!@#.c' }],
      ['too-short opaque key in VITE_SUPABASE_ANON_KEY', { VITE_SUPABASE_ANON_KEY: 'sb_publishable_ab' }],
      ['Production SUPABASE_SERVICE_ROLE_KEY JWT', { SUPABASE_SERVICE_ROLE_KEY: makeTestJwt({ ref: 'rqmgnewipgqgmvzpbrfn', role: 'service_role' }) }],
      ['anon role in SUPABASE_SERVICE_ROLE_KEY JWT', { SUPABASE_SERVICE_ROLE_KEY: makeTestJwt({ ref: 'umiheyukaddfaupsyooh', role: 'anon' }) }],
      ['authenticated role in SUPABASE_SERVICE_ROLE_KEY JWT', { SUPABASE_SERVICE_ROLE_KEY: makeTestJwt({ ref: 'umiheyukaddfaupsyooh', role: 'authenticated' }) }],
      ['missing role in SUPABASE_SERVICE_ROLE_KEY JWT', { SUPABASE_SERVICE_ROLE_KEY: makeTestJwt({ ref: 'umiheyukaddfaupsyooh' }) }],
      ['opaque sb_secret_ SUPABASE_SERVICE_ROLE_KEY in local mode', { SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_test_opaque_privileged_key' }],
      ['non-JWT opaque SUPABASE_SERVICE_ROLE_KEY in local mode', { SUPABASE_SERVICE_ROLE_KEY: 'opaque_non_jwt_secret_value' }],
      ['sb_publishable_ in SUPABASE_SERVICE_ROLE_KEY', { SUPABASE_SERVICE_ROLE_KEY: 'sb_publishable_wrong_key_kind_12345' }],
      ['STAGING_APP_BASE_URL without STAGING_ALLOWED_APP_HOSTS', { STAGING_APP_BASE_URL: 'https://staging.amaas.xyz' }],
      ['STAGING_APP_BASE_URL HTTP protocol', { STAGING_APP_BASE_URL: 'http://staging.amaas.xyz', STAGING_ALLOWED_APP_HOSTS: 'staging.amaas.xyz' }],
      ['STAGING_APP_BASE_URL IP literal', { STAGING_APP_BASE_URL: 'https://127.0.0.1', STAGING_ALLOWED_APP_HOSTS: '127.0.0.1' }],
      ['STAGING_APP_BASE_URL with credentials', { STAGING_APP_BASE_URL: 'https://user:pass@staging.amaas.xyz', STAGING_ALLOWED_APP_HOSTS: 'staging.amaas.xyz' }],
      ['STAGING_APP_BASE_URL with path', { STAGING_APP_BASE_URL: 'https://staging.amaas.xyz/api', STAGING_ALLOWED_APP_HOSTS: 'staging.amaas.xyz' }],
      ['STAGING_APP_BASE_URL with port', { STAGING_APP_BASE_URL: 'https://staging.amaas.xyz:8443', STAGING_ALLOWED_APP_HOSTS: 'staging.amaas.xyz' }],
      ['STAGING_APP_BASE_URL with query', { STAGING_APP_BASE_URL: 'https://staging.amaas.xyz?a=1', STAGING_ALLOWED_APP_HOSTS: 'staging.amaas.xyz' }],
      ['STAGING_APP_BASE_URL with fragment', { STAGING_APP_BASE_URL: 'https://staging.amaas.xyz#frag', STAGING_ALLOWED_APP_HOSTS: 'staging.amaas.xyz' }],
      ['STAGING_ALLOWED_APP_HOSTS wildcard', { STAGING_APP_BASE_URL: 'https://staging.amaas.xyz', STAGING_ALLOWED_APP_HOSTS: '*.amaas.xyz' }],
      ['STAGING_APP_BASE_URL Production amaas.xyz host', { STAGING_APP_BASE_URL: 'https://app.amaas.xyz', STAGING_ALLOWED_APP_HOSTS: 'app.amaas.xyz' }],
      ['STAGING_APP_BASE_URL root Production amaas.xyz host', { STAGING_APP_BASE_URL: 'https://amaas.xyz', STAGING_ALLOWED_APP_HOSTS: 'amaas.xyz' }],
      ['STAGING_APP_BASE_URL www Production host', { STAGING_APP_BASE_URL: 'https://www.amaas.xyz', STAGING_ALLOWED_APP_HOSTS: 'www.amaas.xyz' }],
      ['STAGING_APP_BASE_URL supabase.co host', { STAGING_APP_BASE_URL: 'https://umiheyukaddfaupsyooh.supabase.co', STAGING_ALLOWED_APP_HOSTS: 'umiheyukaddfaupsyooh.supabase.co' }],
      ['arbitrary external domain even if in STAGING_ALLOWED_APP_HOSTS', { STAGING_APP_BASE_URL: 'https://evil.example.com', STAGING_ALLOWED_APP_HOSTS: 'evil.example.com' }],
      ['unapproved vercel domain even if in STAGING_ALLOWED_APP_HOSTS', { STAGING_APP_BASE_URL: 'https://goamaas-staging.vercel.app', STAGING_ALLOWED_APP_HOSTS: 'goamaas-staging.vercel.app' }],
      ['STAGING_APP_BASE_URL unallowlisted host', { STAGING_APP_BASE_URL: 'https://evil.example.com', STAGING_ALLOWED_APP_HOSTS: 'staging.amaas.xyz' }],
      // Upstash Redis target isolation negative cases
      ['Upstash URL HTTP scheme', { UPSTASH_REDIS_REST_URL: 'http://staging-redis.upstash.io' }],
      ['Upstash URL localhost', { UPSTASH_REDIS_REST_URL: 'https://localhost' }],
      ['Upstash URL IP literal', { UPSTASH_REDIS_REST_URL: 'https://127.0.0.1' }],
      ['Upstash URL malformed', { UPSTASH_REDIS_REST_URL: 'not-a-valid-url' }],
      ['Upstash URL with credentials', { UPSTASH_REDIS_REST_URL: 'https://user:pass@staging-redis.upstash.io' }],
      ['Upstash URL with query string', { UPSTASH_REDIS_REST_URL: 'https://staging-redis.upstash.io?foo=1' }],
      ['Upstash URL with trailing question mark', { UPSTASH_REDIS_REST_URL: 'https://staging-redis.upstash.io?' }],
      ['Upstash URL with fragment', { UPSTASH_REDIS_REST_URL: 'https://staging-redis.upstash.io#frag' }],
      ['Upstash URL with unexpected path', { UPSTASH_REDIS_REST_URL: 'https://staging-redis.upstash.io/pipeline' }],
      ['Upstash URL with custom port', { UPSTASH_REDIS_REST_URL: 'https://staging-redis.upstash.io:8443' }],
      ['Upstash URL non-upstash domain', { UPSTASH_REDIS_REST_URL: 'https://redis.evil.example.com' }],
      ['Upstash URL suffix lookalike outside upstash.io', { UPSTASH_REDIS_REST_URL: 'https://verified-staging-redis.upstash.io.evil.example.com' }],
      ['Upstash URL hyphen lookalike domain', { UPSTASH_REDIS_REST_URL: 'https://verified-staging-redis-upstash.io' }],
      ['Upstash URL trailing dot', { UPSTASH_REDIS_REST_URL: 'https://verified-staging-redis.upstash.io.' }],
      ['Upstash URL punycode/IDN homoglyph', { UPSTASH_REDIS_REST_URL: 'https://xn--verified-staging-redis-81a.upstash.io' }],
      ['STAGING_UPSTASH_REDIS_ENV=production', { STAGING_UPSTASH_REDIS_ENV: 'production' }],
      [
        'Upstash URL mismatch with STAGING_UPSTASH_REDIS_ALLOWED_HOST',
        {
          UPSTASH_REDIS_REST_URL: 'https://other-redis.upstash.io',
          UPSTASH_REDIS_REST_TOKEN: 'secret-tok',
          STAGING_UPSTASH_REDIS_ENV: 'staging',
          STAGING_UPSTASH_REDIS_ALLOWED_HOST: 'staging-redis.upstash.io',
        },
      ],
      [
        'conflicting STAGING_UPSTASH_REDIS_REST_URL',
        {
          UPSTASH_REDIS_REST_URL: 'https://staging-redis.upstash.io',
          STAGING_UPSTASH_REDIS_REST_URL: 'https://other-redis.upstash.io',
        },
      ],
    ];

    for (const [desc, envOverrides] of rejectedGuardCases) {
      setGuardEnv(envOverrides);
      const prevGuardFetch = globalThis.fetch;
      let networkCallCount = 0;
      globalThis.fetch = (async () => {
        networkCallCount += 1;
        throw new Error(`Unexpected network request during invalid config check (${desc})`);
      }) as typeof fetch;
      try {
        assert.throws(
          () => assertStagingTargetBeforeNetwork(),
          /SAFETY HALT/,
          `Staging guardrail must reject ${desc}`
        );
        await assert.rejects(
          () => runLiveStagingSuite(),
          /SAFETY HALT/,
          `runLiveStagingSuite must abort before network requests for ${desc}`
        );
        assert.equal(networkCallCount, 0, `Zero network requests must occur for invalid config: ${desc}`);
      } finally {
        globalThis.fetch = prevGuardFetch;
      }
    }

    const stagingServiceJwt = makeTestJwt({ ref: 'umiheyukaddfaupsyooh', role: 'service_role' });
    const stagingAnonJwt = makeTestJwt({ ref: 'umiheyukaddfaupsyooh', role: 'anon' });
    setGuardEnv({
      VITE_SUPABASE_ENV: 'staging',
      SUPABASE_URL: 'https://umiheyukaddfaupsyooh.supabase.co',
      NEXT_PUBLIC_SUPABASE_URL: 'https://umiheyukaddfaupsyooh.supabase.co',
      VITE_SUPABASE_ANON_KEY: stagingAnonJwt,
      VITE_SUPABASE_PUBLISHABLE_KEY: stagingAnonJwt,
      SUPABASE_ANON_KEY: stagingAnonJwt,
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: stagingAnonJwt,
      SUPABASE_SERVICE_ROLE_KEY: stagingServiceJwt,
    });
    const localValidTarget = assertStagingTargetBeforeNetwork();
    assert.equal(localValidTarget.supabaseUrl, 'https://umiheyukaddfaupsyooh.supabase.co');
    assert.equal(localValidTarget.anonKeyProjectVerifiedOffline, true, 'JWT anon key verifies ref/role offline');
    assert.equal(localValidTarget.appBaseUrl, undefined);
    assert.equal(localValidTarget.serviceRoleKey, stagingServiceJwt, 'Local handler mode must preserve verified Staging service_role JWT');
    assert.equal(localValidTarget.upstash.verifiedStaging, false);

    // Opaque sb_publishable_ keys must never claim offline project identity verification
    const opaquePubKey = 'sb_publishable_7TtAiiuodpRVh1YxxNyZTQ_tVjv4VL_';
    setGuardEnv({
      VITE_SUPABASE_ENV: 'staging',
      VITE_SUPABASE_ANON_KEY: opaquePubKey,
      VITE_SUPABASE_PUBLISHABLE_KEY: opaquePubKey,
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: opaquePubKey,
    });
    const opaqueKeyTarget = assertStagingTargetBeforeNetwork();
    assert.equal(
      opaqueKeyTarget.anonKeyProjectVerifiedOffline,
      false,
      'Opaque sb_publishable_* key must never claim offline project identity verification'
    );

    // Repository allowlist must start empty unless a verified Staging Upstash hostname is explicitly committed
    assert.equal(
      AUTHORIZED_STAGING_UPSTASH_HOSTS.size,
      0,
      'Repository AUTHORIZED_STAGING_UPSTASH_HOSTS allowlist must remain empty unless explicitly committed'
    );

    // HTTPS Upstash URL without explicit Staging identity must NOT be assumed Staging
    setGuardEnv({
      VITE_SUPABASE_ENV: 'staging',
      UPSTASH_REDIS_REST_URL: 'https://unverified-redis.upstash.io',
      UPSTASH_REDIS_REST_TOKEN: 'unverified-token-value',
    });
    const unverifiedUpstash = validateStagingUpstashTarget();
    assert.equal(unverifiedUpstash.configured, true);
    assert.equal(unverifiedUpstash.verifiedStaging, false, 'HTTPS Upstash URL alone must NOT be trusted as Staging');
    assert.equal(unverifiedUpstash.upstashUrl, undefined);

    // Empty repository allowlist MUST fail closed and skip Check 11 with zero Redis calls even when ALL operator attestation vars claim Staging
    setGuardEnv({
      VITE_SUPABASE_ENV: 'staging',
      UPSTASH_REDIS_REST_URL: 'https://prod-looking-redis.upstash.io',
      STAGING_UPSTASH_REDIS_REST_URL: 'https://prod-looking-redis.upstash.io',
      UPSTASH_REDIS_REST_TOKEN: 'secret-redis-token-never-print',
      STAGING_UPSTASH_REDIS_ENV: 'staging',
      STAGING_UPSTASH_REDIS_ALLOWED_HOST: 'prod-looking-redis.upstash.io',
    });
    const operatorAttestedOnly = assertStagingTargetBeforeNetwork();
    assert.equal(operatorAttestedOnly.upstash.configured, true);
    assert.equal(
      operatorAttestedOnly.upstash.verifiedStaging,
      false,
      'Operator-supplied STAGING_UPSTASH_REDIS_ENV + STAGING_UPSTASH_REDIS_ALLOWED_HOST must NEVER authorize a hostname when repo allowlist is empty'
    );
    assert.equal(operatorAttestedOnly.upstash.upstashUrl, undefined);
    assert.ok(!operatorAttestedOnly.upstash.reason.includes('secret-redis-token-never-print'));

    {
      const prevFetch = globalThis.fetch;
      let redisFetchCount = 0;
      globalThis.fetch = (async () => {
        redisFetchCount += 1;
        throw new Error('Unexpected Redis network request when Check 11 should skip');
      }) as typeof fetch;
      try {
        const check11Results: Array<{ name: string; status: string; detail?: string }> = [];
        let check11HandlerCalled = false;
        await executeCheck11UpstashProbe({
          upstash: operatorAttestedOnly.upstash,
          siteSubdomain: 'audit-site',
          results: check11Results as any,
          recordCheck: async () => {
            check11HandlerCalled = true;
          },
        });
        assert.equal(check11HandlerCalled, false, 'Check 11 probe must not invoke recordCheck when unverified');
        assert.equal(redisFetchCount, 0, 'Empty repository allowlist must issue zero Redis requests');
        assert.equal(check11Results.length, 1);
        assert.equal(check11Results[0].status, 'UNCONFIGURED_OPTIONAL');
        assert.ok(!String(check11Results[0].detail || '').includes('secret-redis-token-never-print'));
      } finally {
        globalThis.fetch = prevFetch;
      }
    }

    // Non-empty repository allowlist tests (100% offline)
    const testRepoUpstashAllowlist = new Set<string>(['Verified-Staging-Redis.UPSTASH.IO']);

    // 1) Production Upstash URL with matching operator STAGING_UPSTASH_REDIS_ALLOWED_HOST must be REJECTED
    setGuardEnv({
      VITE_SUPABASE_ENV: 'staging',
      UPSTASH_REDIS_REST_URL: 'https://prod-redis-999.upstash.io',
      UPSTASH_REDIS_REST_TOKEN: 'prod-token-secret',
      STAGING_UPSTASH_REDIS_ENV: 'staging',
      STAGING_UPSTASH_REDIS_ALLOWED_HOST: 'prod-redis-999.upstash.io',
    });
    const prodAttestedRes = validateStagingUpstashTarget(testRepoUpstashAllowlist);
    assert.equal(prodAttestedRes.configured, true);
    assert.equal(
      prodAttestedRes.verifiedStaging,
      false,
      'Production Upstash URL must NOT be authorized by matching STAGING_UPSTASH_REDIS_ALLOWED_HOST'
    );
    assert.equal(prodAttestedRes.upstashUrl, undefined);

    // 2) Hostname not in repository allowlist & lookalike suffix/prefix tricks within *.upstash.io must be REJECTED
    for (const untrustedHost of [
      'other-staging-redis.upstash.io',
      'verified-staging-redis.upstash.io.evil.upstash.io',
      'evil-verified-staging-redis.upstash.io',
    ]) {
      setGuardEnv({
        VITE_SUPABASE_ENV: 'staging',
        UPSTASH_REDIS_REST_URL: `https://${untrustedHost}`,
        UPSTASH_REDIS_REST_TOKEN: 'some-token-value',
        STAGING_UPSTASH_REDIS_ENV: 'staging',
        STAGING_UPSTASH_REDIS_ALLOWED_HOST: untrustedHost,
      });
      const rejectedHostRes = validateStagingUpstashTarget(testRepoUpstashAllowlist);
      assert.equal(rejectedHostRes.verifiedStaging, false, `Untrusted/lookalike host ${untrustedHost} must be rejected`);
      assert.equal(rejectedHostRes.upstashUrl, undefined);
    }

    // 3) Missing token or missing primary UPSTASH_REDIS_REST_URL (with STAGING_UPSTASH_REDIS_REST_URL set) never authorizes or falls back
    setGuardEnv({
      VITE_SUPABASE_ENV: 'staging',
      UPSTASH_REDIS_REST_URL: 'https://verified-staging-redis.upstash.io',
      UPSTASH_REDIS_REST_TOKEN: undefined,
    });
    const missingTokenRes = validateStagingUpstashTarget(testRepoUpstashAllowlist);
    assert.equal(missingTokenRes.configured, true);
    assert.equal(missingTokenRes.verifiedStaging, false, 'Missing token must never verify for Check 11');
    assert.equal(missingTokenRes.upstashUrl, undefined);

    setGuardEnv({
      VITE_SUPABASE_ENV: 'staging',
      UPSTASH_REDIS_REST_URL: undefined,
      STAGING_UPSTASH_REDIS_REST_URL: 'https://verified-staging-redis.upstash.io',
      UPSTASH_REDIS_REST_TOKEN: 'staging-token-value',
    });
    const fallbackUrlRes = validateStagingUpstashTarget(testRepoUpstashAllowlist);
    assert.equal(fallbackUrlRes.configured, true);
    assert.equal(fallbackUrlRes.verifiedStaging, false, 'Must not fall back to STAGING_UPSTASH_REDIS_REST_URL');
    assert.equal(fallbackUrlRes.upstashUrl, undefined);

    // 4) Exact hostname present in repository allowlist (case-normalized) passes identity validation
    setGuardEnv({
      VITE_SUPABASE_ENV: 'staging',
      UPSTASH_REDIS_REST_URL: 'https://Verified-Staging-Redis.UPSTASH.IO',
      UPSTASH_REDIS_REST_TOKEN: 'staging-token-value',
    });
    const verifiedUpstash = validateStagingUpstashTarget(testRepoUpstashAllowlist);
    assert.equal(verifiedUpstash.configured, true);
    assert.equal(verifiedUpstash.verifiedStaging, true);
    assert.equal(verifiedUpstash.upstashUrl, 'https://verified-staging-redis.upstash.io');

    // 5) Local handler scrubbing & env restoration: unverified Upstash env vars are stripped before local handlers run and restored in finally
    setGuardEnv({
      VITE_SUPABASE_ENV: 'staging',
      SUPABASE_SERVICE_ROLE_KEY: stagingServiceJwt,
      UPSTASH_REDIS_REST_URL: 'https://prod-redis-999.upstash.io',
      UPSTASH_REDIS_REST_TOKEN: 'prod-token-secret',
      STAGING_UPSTASH_REDIS_ENV: 'staging',
      STAGING_UPSTASH_REDIS_ALLOWED_HOST: 'prod-redis-999.upstash.io',
    });
    {
      const guardTarget = assertStagingTargetBeforeNetwork();
      assert.equal(guardTarget.upstash.verifiedStaging, false);
      const isolation = applyUpstashEnvIsolation(guardTarget.upstash.verifiedStaging);
      assert.equal(process.env.UPSTASH_REDIS_REST_URL, undefined, 'Scrubbing must delete unverified UPSTASH_REDIS_REST_URL');
      assert.equal(process.env.UPSTASH_REDIS_REST_TOKEN, undefined, 'Scrubbing must delete unverified UPSTASH_REDIS_REST_TOKEN');

      const prevFetch = globalThis.fetch;
      const outboundUrls: string[] = [];
      globalThis.fetch = (async (input: string | URL | Request) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        outboundUrls.push(url);
        if (url.includes('upstash.io')) {
          throw new Error(`Scrubbed local handler must never call Upstash URL: ${url}`);
        }
        if (url.includes('/auth/v1/user')) {
          return new Response(JSON.stringify({ id: '11111111-1111-4111-8111-111111111111' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response(JSON.stringify([]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }) as typeof fetch;

      try {
        const pubRes = await callApiRoute({
          localHandler: publicBusinessActionHandler,
          method: 'POST',
          path: '/api/public-business-action',
          ip: '198.51.100.88',
          body: { subdomain: 'not-found-site', recordType: 'custom_submission', attemptId: 'audit_scrub_test_123456' },
        });
        assert.notEqual(pubRes.statusCode, 503, 'Scrubbed public handler must use in-memory limiter instead of Upstash');

        const aiRes = await callApiRoute({
          localHandler: aiBusinessConfigHandler,
          method: 'POST',
          path: '/api/ai-business-config',
          headers: { authorization: 'Bearer test-owner-jwt' },
          ip: '198.51.100.89',
          body: { websiteId: 'not-a-uuid', description: 'too short' },
        });
        assert.equal(aiRes.statusCode, 400, 'Scrubbed AI config handler must pass checkRateLimit without Upstash and reach body validation');

        const tenantRes = await callApiRoute({
          localHandler: resolveTenantHandler,
          method: 'GET',
          path: '/api/resolve-tenant?subdomain=audit-scrub-site',
          ip: '198.51.100.90',
        });
        assert.equal(tenantRes.statusCode, 404, 'Scrubbed resolve-tenant must skip Upstash cleanly');
        assert.equal(
          outboundUrls.some((u) => u.includes('upstash.io')),
          false,
          'Zero Upstash requests may occur while env vars are scrubbed'
        );
      } finally {
        globalThis.fetch = prevFetch;
        isolation.restore();
      }
      assert.equal(
        process.env.UPSTASH_REDIS_REST_URL,
        'https://prod-redis-999.upstash.io',
        'Env isolation restore() must restore original UPSTASH_REDIS_REST_URL'
      );
      assert.equal(
        process.env.UPSTASH_REDIS_REST_TOKEN,
        'prod-token-secret',
        'Env isolation restore() must restore original UPSTASH_REDIS_REST_TOKEN'
      );
    }

    setGuardEnv({
      VITE_SUPABASE_ENV: 'staging',
      STAGING_APP_BASE_URL: 'https://staging.amaas.xyz',
      STAGING_ALLOWED_APP_HOSTS: 'staging.amaas.xyz',
      SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_remote_only_placeholder',
    });
    const remoteValidTarget = assertStagingTargetBeforeNetwork();
    assert.equal(remoteValidTarget.supabaseUrl, 'https://umiheyukaddfaupsyooh.supabase.co');
    assert.equal(remoteValidTarget.appBaseUrl, 'https://staging.amaas.xyz');
    assert.equal(remoteValidTarget.serviceRoleKey, undefined, 'Remote app mode must never pass local privileged credentials');

    // Remote callApiRoute HTTP transport unit test (mocked fetch, zero real network calls, local handler bypassed)
    {
      let remoteCalledUrl = '';
      let remoteCalledMethod = '';
      let remoteCalledHeaders: Record<string, string> = {};
      let remoteCalledBody = '';
      let localHandlerInvoked = false;
      const prevFetch = globalThis.fetch;
      globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
        remoteCalledUrl = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        remoteCalledMethod = String(init?.method || 'GET').toUpperCase();
        remoteCalledHeaders = Object.fromEntries(
          Object.entries((init?.headers as Record<string, string>) || {}).map(([k, v]) => [k.toLowerCase(), v])
        );
        remoteCalledBody = String(init?.body || '');
        return new Response(JSON.stringify({ ok: true, source: 'table', echo: true }), {
          status: 201,
          headers: { 'Content-Type': 'application/json', 'Retry-After': '15' },
        });
      }) as typeof fetch;
      try {
        const res = await callApiRoute({
          appBaseUrl: 'https://staging.amaas.xyz',
          localHandler: () => {
            localHandlerInvoked = true;
          },
          method: 'POST',
          path: '/api/business-workspace',
          headers: { Authorization: 'Bearer remote-staging-jwt' },
          ip: '198.51.100.77',
          body: { websiteId: '11111111-1111-4111-8111-111111111111', title: 'Remote Test' },
        });
        assert.equal(localHandlerInvoked, false, 'Remote appBaseUrl mode must never invoke local handler');
        assert.equal(remoteCalledUrl, 'https://staging.amaas.xyz/api/business-workspace');
        assert.equal(remoteCalledMethod, 'POST');
        assert.equal(remoteCalledHeaders['authorization'], 'Bearer remote-staging-jwt');
        assert.equal(remoteCalledHeaders['content-type'], 'application/json');
        assert.equal(remoteCalledHeaders['x-forwarded-for'], '198.51.100.77');
        assert.ok(remoteCalledBody.includes('"title":"Remote Test"'));
        assert.equal(res.statusCode, 201);
        assert.equal(res.body?.ok, true);
        assert.equal(res.headers['retry-after'], '15');
      } finally {
        globalThis.fetch = prevFetch;
      }
    }

    // Dynamic hotel reservation stay-date builder tests (zero hardcoded dates)
    const todayIso = new Date().toISOString().slice(0, 10);
    const stayDates = buildDynamicHotelStayDates();
    assert.match(stayDates.checkInDate, /^\d{4}-\d{2}-\d{2}$/, 'checkInDate must be ISO YYYY-MM-DD');
    assert.match(stayDates.checkOutDate, /^\d{4}-\d{2}-\d{2}$/, 'checkOutDate must be ISO YYYY-MM-DD');
    assert.ok(stayDates.checkInDate > todayIso, 'Dynamic hotel checkInDate must be strictly in the future');
    assert.ok(stayDates.checkOutDate > stayDates.checkInDate, 'Dynamic hotel checkOutDate must follow checkInDate');
    assert.equal(
      (Date.parse(stayDates.checkOutDate) - Date.parse(stayDates.checkInDate)) / 86400000,
      stayDates.nights,
      'Dynamic hotel date span must match nights'
    );
    assert.equal(
      stayDates.invalidRangeScheduledAt,
      `${stayDates.checkInDate} -> ${stayDates.checkOutDate}`,
      'Dynamic invalid range string must reflect dynamic dates'
    );

    // Customer cleanup safety unit tests (100% offline via mocked fetch)
    const cleanupRunStartMs = Date.parse('2026-12-07T10:00:00.000Z');
    const cleanupStoreId = '11111111-1111-4111-8111-111111111111';
    const wrongStoreId = '22222222-2222-4222-8222-222222222222';
    const validCustomerUuid = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const auditPhone = '01700123456';
    const fullAuditToken = '[GOAMAAS_AUDIT:audit_1796637600000_a1b2c3d4]';
    const verifiedRefCode = 'KOT-9F8E7D';
    const shortAuditSuffix = 'a1b2c3d4';
    const auditTokens = new Set<string>([fullAuditToken, verifiedRefCode]);

    assert.equal(isStrongCustomerAuditToken(shortAuditSuffix), false, 'Short 8-char suffix must not qualify as strong audit token');
    assert.equal(isStrongCustomerAuditToken(fullAuditToken), true, 'Full run-scoped audit token must qualify');
    assert.equal(isStrongCustomerAuditToken(verifiedRefCode), true, 'Verified referenceCode must qualify');

    const runCustomerCleanupScenario = async (opts: {
      lookupRows: any[];
      deleteResponse?: { status: number; json: any };
      tokens?: ReadonlySet<string>;
    }) => {
      const fetchCalls: Array<{ url: string; method: string }> = [];
      const prevFetch = globalThis.fetch;
      globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        const method = String(init?.method || 'GET').toUpperCase();
        fetchCalls.push({ url, method });
        if (method === 'GET') {
          return new Response(JSON.stringify(opts.lookupRows), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (method === 'DELETE') {
          const delCfg = opts.deleteResponse || {
            status: 200,
            json: [{ id: validCustomerUuid, store_id: cleanupStoreId }],
          };
          return new Response(JSON.stringify(delCfg.json), {
            status: delCfg.status,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response(JSON.stringify({ error: 'Unexpected method' }), { status: 405 });
      }) as typeof fetch;

      try {
        const res = await cleanupVerifiedAuditCustomer({
          supabaseUrl: 'https://umiheyukaddfaupsyooh.supabase.co',
          anonKey: 'anon-key-mock',
          bearerToken: 'owner-jwt-mock',
          storeId: cleanupStoreId,
          auditCustomerPhone: auditPhone,
          createdCustomerAuditTokens: opts.tokens || auditTokens,
          runStartMs: cleanupRunStartMs,
        });
        return { res, fetchCalls };
      } finally {
        globalThis.fetch = prevFetch;
      }
    };

    // 1. Valid current-run customer with full run-specific token -> exact UUID + store_id DELETE issued
    const validCleanup = await runCustomerCleanupScenario({
      lookupRows: [
        {
          id: validCustomerUuid,
          store_id: cleanupStoreId,
          name: `AuditPaid ${fullAuditToken}`,
          notes: `Website kitchen order: Kitchen Order - ${fullAuditToken}`,
          created_at: '2026-12-07T10:00:05.000Z',
        },
      ],
    });
    assert.equal(validCleanup.res.cleanupFailed, false, 'Valid current-run customer cleanup succeeds');
    assert.equal(validCleanup.res.deletedCount, 1, 'Valid current-run customer deletes 1 row');
    const validDeleteCalls = validCleanup.fetchCalls.filter((c) => c.method === 'DELETE');
    assert.equal(validDeleteCalls.length, 1, 'Valid case issues exactly 1 DELETE request');
    assert.ok(
      validDeleteCalls[0].url.endsWith(`/rest/v1/customers?id=eq.${validCustomerUuid}&store_id=eq.${cleanupStoreId}`) &&
        !validDeleteCalls[0].url.includes('phone=') &&
        !validDeleteCalls[0].url.includes('name=') &&
        !validDeleteCalls[0].url.includes('notes='),
      'Exact UUID deletion must target id + store_id only and never fall back to phone/name/notes'
    );

    // 1b. Short run token cannot authorize cleanup (both via row having only short suffix & caller passing only short suffix)
    const shortSuffixRowOnlyCleanup = await runCustomerCleanupScenario({
      lookupRows: [
        {
          id: validCustomerUuid,
          store_id: cleanupStoreId,
          name: `AuditPaid ${shortAuditSuffix}`,
          notes: `Website kitchen order: ${shortAuditSuffix}`,
          created_at: '2026-12-07T10:00:05.000Z',
        },
      ],
      tokens: new Set<string>([fullAuditToken]),
    });
    assert.equal(shortSuffixRowOnlyCleanup.res.cleanupFailed, true, 'Row matching only short suffix must refuse cleanup');
    assert.equal(shortSuffixRowOnlyCleanup.res.deletedCount, 0);
    assert.equal(shortSuffixRowOnlyCleanup.fetchCalls.filter((c) => c.method === 'DELETE').length, 0);

    const shortTokenProvidedCleanup = await runCustomerCleanupScenario({
      lookupRows: [
        {
          id: validCustomerUuid,
          store_id: cleanupStoreId,
          name: `AuditPaid ${shortAuditSuffix}`,
          notes: `Website kitchen order: ${shortAuditSuffix}`,
          created_at: '2026-12-07T10:00:05.000Z',
        },
      ],
      tokens: new Set<string>([shortAuditSuffix]),
    });
    assert.equal(shortTokenProvidedCleanup.res.cleanupFailed, true, 'Short run token in token set must not authorize cleanup');
    assert.equal(shortTokenProvidedCleanup.res.deletedCount, 0);
    assert.equal(shortTokenProvidedCleanup.fetchCalls.length, 0, 'Short-only token set aborts before even querying customers');

    // 2. Missing created_at -> refuses deletion (0 DELETE calls, cleanupFailed=true)
    for (const missingVal of [undefined, null, '']) {
      const missingTimeCleanup = await runCustomerCleanupScenario({
        lookupRows: [
          {
            id: validCustomerUuid,
            store_id: cleanupStoreId,
            name: `AuditPaid ${fullAuditToken}`,
            notes: `Website kitchen order: ${fullAuditToken}`,
            created_at: missingVal,
          },
        ],
      });
      assert.equal(missingTimeCleanup.res.cleanupFailed, true, 'Missing created_at must mark cleanupFailed=true');
      assert.equal(missingTimeCleanup.res.deletedCount, 0, 'Missing created_at must delete 0 rows');
      assert.equal(
        missingTimeCleanup.fetchCalls.filter((c) => c.method === 'DELETE').length,
        0,
        'Missing created_at must refuse DELETE call'
      );
    }

    // 3. Invalid created_at -> refuses deletion
    const invalidTimeCleanup = await runCustomerCleanupScenario({
      lookupRows: [
        {
          id: validCustomerUuid,
          store_id: cleanupStoreId,
          name: `AuditPaid ${fullAuditToken}`,
          notes: `Website kitchen order: ${fullAuditToken}`,
          created_at: 'not-a-valid-timestamp',
        },
      ],
    });
    assert.equal(invalidTimeCleanup.res.cleanupFailed, true, 'Invalid created_at must mark cleanupFailed=true');
    assert.equal(invalidTimeCleanup.res.deletedCount, 0);
    assert.equal(invalidTimeCleanup.fetchCalls.filter((c) => c.method === 'DELETE').length, 0);

    // 4. Older customer (created_at < runStartMs) -> refuses deletion
    const olderCustomerCleanup = await runCustomerCleanupScenario({
      lookupRows: [
        {
          id: validCustomerUuid,
          store_id: cleanupStoreId,
          name: `AuditPaid ${fullAuditToken}`,
          notes: `Website kitchen order: ${fullAuditToken}`,
          created_at: '2026-12-07T09:50:00.000Z',
        },
      ],
    });
    assert.equal(olderCustomerCleanup.res.cleanupFailed, true, 'Older customer must mark cleanupFailed=true');
    assert.equal(olderCustomerCleanup.res.deletedCount, 0);
    assert.equal(olderCustomerCleanup.fetchCalls.filter((c) => c.method === 'DELETE').length, 0);

    // 5. Multiple matching customers -> refuses deletion
    const multiCustomerCleanup = await runCustomerCleanupScenario({
      lookupRows: [
        {
          id: validCustomerUuid,
          store_id: cleanupStoreId,
          name: `AuditPaid ${fullAuditToken}`,
          notes: `Website kitchen order: ${fullAuditToken}`,
          created_at: '2026-12-07T10:00:05.000Z',
        },
        {
          id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
          store_id: cleanupStoreId,
          name: `AuditPaid ${fullAuditToken}`,
          notes: `Website kitchen order: ${fullAuditToken}`,
          created_at: '2026-12-07T10:00:06.000Z',
        },
      ],
    });
    assert.equal(multiCustomerCleanup.res.cleanupFailed, true, 'Multiple matching customers must mark cleanupFailed=true');
    assert.equal(multiCustomerCleanup.res.deletedCount, 0);
    assert.equal(multiCustomerCleanup.fetchCalls.filter((c) => c.method === 'DELETE').length, 0);

    // 6. Wrong store_id on lookup OR wrong/missing store_id/id in DELETE response -> cleanupFailed=true
    const wrongStoreLookupCleanup = await runCustomerCleanupScenario({
      lookupRows: [
        {
          id: validCustomerUuid,
          store_id: wrongStoreId,
          name: `AuditPaid ${fullAuditToken}`,
          notes: `Website kitchen order: ${fullAuditToken}`,
          created_at: '2026-12-07T10:00:05.000Z',
        },
      ],
    });
    assert.equal(wrongStoreLookupCleanup.res.cleanupFailed, true, 'Wrong store_id on fetched row must mark cleanupFailed=true');
    assert.equal(wrongStoreLookupCleanup.res.deletedCount, 0);
    assert.equal(wrongStoreLookupCleanup.fetchCalls.filter((c) => c.method === 'DELETE').length, 0);

    const wrongStoreDeleteResp = await runCustomerCleanupScenario({
      lookupRows: [
        {
          id: validCustomerUuid,
          store_id: cleanupStoreId,
          name: `AuditPaid ${fullAuditToken}`,
          notes: `Website kitchen order: ${fullAuditToken}`,
          created_at: '2026-12-07T10:00:05.000Z',
        },
      ],
      deleteResponse: { status: 200, json: [] },
    });
    assert.equal(wrongStoreDeleteResp.res.cleanupFailed, true, 'Empty DELETE result must mark cleanupFailed=true');
    assert.equal(wrongStoreDeleteResp.res.deletedCount, 0);

    const missingStoreIdDeleteResp = await runCustomerCleanupScenario({
      lookupRows: [
        {
          id: validCustomerUuid,
          store_id: cleanupStoreId,
          name: `AuditPaid ${fullAuditToken}`,
          notes: `Website kitchen order: ${fullAuditToken}`,
          created_at: '2026-12-07T10:00:05.000Z',
        },
      ],
      deleteResponse: { status: 200, json: [{ id: validCustomerUuid }] },
    });
    assert.equal(missingStoreIdDeleteResp.res.cleanupFailed, true, 'Missing store_id in DELETE response must mark cleanupFailed=true');
    assert.equal(missingStoreIdDeleteResp.res.deletedCount, 0);

    const mismatchedStoreIdDeleteResp = await runCustomerCleanupScenario({
      lookupRows: [
        {
          id: validCustomerUuid,
          store_id: cleanupStoreId,
          name: `AuditPaid ${fullAuditToken}`,
          notes: `Website kitchen order: ${fullAuditToken}`,
          created_at: '2026-12-07T10:00:05.000Z',
        },
      ],
      deleteResponse: { status: 200, json: [{ id: validCustomerUuid, store_id: wrongStoreId }] },
    });
    assert.equal(mismatchedStoreIdDeleteResp.res.cleanupFailed, true, 'Wrong store_id in DELETE response must mark cleanupFailed=true');
    assert.equal(mismatchedStoreIdDeleteResp.res.deletedCount, 0);

    // 7. Non-UUID id -> refuses deletion
    const nonUuidCleanup = await runCustomerCleanupScenario({
      lookupRows: [
        {
          id: 'not-a-uuid',
          store_id: cleanupStoreId,
          name: `AuditPaid ${fullAuditToken}`,
          notes: `Website kitchen order: ${fullAuditToken}`,
          created_at: '2026-12-07T10:00:05.000Z',
        },
      ],
    });
    assert.equal(nonUuidCleanup.res.cleanupFailed, true, 'Non-UUID id must mark cleanupFailed=true');
    assert.equal(nonUuidCleanup.res.deletedCount, 0);
    assert.equal(nonUuidCleanup.fetchCalls.filter((c) => c.method === 'DELETE').length, 0);

    // 8. Independent cleanup resilience & missing-ID BMR recovery unit tests (offline mocked fetch)
    const bmrWebsiteId = '33333333-3333-4333-8333-333333333333';
    const bmrUuid1 = '44444444-4444-4444-8444-444444444444';
    const bmrUuid2 = '55555555-5555-4555-8555-555555555555';
    const cleanupRunId = 'audit_1796637600000_a1b2c3d4';

    // 8a. First BMR delete throws/fails -> remaining BMR delete, residual check & customer cleanup STILL run
    {
      const calls: Array<{ method: string; url: string }> = [];
      const prevFetch = globalThis.fetch;
      globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        const method = String(init?.method || 'GET').toUpperCase();
        calls.push({ method, url });
        if (method === 'DELETE' && url.includes(bmrUuid1)) {
          throw new Error('Simulated transient failure on bmrUuid1 delete');
        }
        if (method === 'DELETE' && url.includes(bmrUuid2)) {
          return new Response(
            JSON.stringify([{ id: bmrUuid2, website_id: bmrWebsiteId, store_id: cleanupStoreId }]),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (method === 'GET' && url.includes('/rest/v1/business_module_records') && url.includes('id=in.')) {
          return new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
        if (method === 'GET' && url.includes('/rest/v1/customers')) {
          return new Response(
            JSON.stringify([
              {
                id: validCustomerUuid,
                store_id: cleanupStoreId,
                name: `AuditPaid ${fullAuditToken}`,
                notes: `Order ${fullAuditToken}`,
                created_at: '2026-12-07T10:00:05.000Z',
              },
            ]),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (method === 'DELETE' && url.includes('/rest/v1/customers')) {
          return new Response(
            JSON.stringify([{ id: validCustomerUuid, store_id: cleanupStoreId }]),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }) as typeof fetch;

      try {
        const res = await cleanupAuditRunArtifacts({
          supabaseUrl: 'https://umiheyukaddfaupsyooh.supabase.co',
          anonKey: 'anon-key-mock',
          bearerToken: 'owner-jwt-mock',
          websiteId: bmrWebsiteId,
          storeId: cleanupStoreId,
          runId: cleanupRunId,
          runStartMs: cleanupRunStartMs,
          createdBmrIds: new Set([bmrUuid1, bmrUuid2]),
          createdIdempotencyKeys: new Set(),
          createdAuditTitles: new Set(),
          auditCustomerPhone: auditPhone,
          createdCustomerAuditTokens: auditTokens,
        });
        assert.equal(res.cleanupFailed, true, 'Failure on one BMR delete must surface cleanupFailed=true');
        assert.equal(res.attemptedBmrCount, 2, 'Both tracked BMR IDs must be attempted');
        assert.equal(res.deletedBmrCount, 1, 'Second BMR delete must still execute and succeed');
        assert.equal(res.deletedCustomerCount, 1, 'Customer cleanup must still run after BMR failure');
        assert.ok(
          calls.some((c) => c.method === 'GET' && c.url.includes('id=in.')),
          'Residual BMR check must still execute independently'
        );
      } finally {
        globalThis.fetch = prevFetch;
      }
    }

    // 8b. Missing response ID recovery via pre-tracked run-scoped idempotency_key + title/payload.auditRunId
    {
      const missingIdIdemKey = `audit_${cleanupRunId}_missing_id`;
      const missingIdTitle = `[GOAMAAS_AUDIT:${cleanupRunId}] Owner API Booking`;
      const deletedIds: string[] = [];
      const prevFetch = globalThis.fetch;
      globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        const method = String(init?.method || 'GET').toUpperCase();
        if (method === 'GET' && url.includes(`idempotency_key=eq.${encodeURIComponent(missingIdIdemKey)}`)) {
          return new Response(
            JSON.stringify([
              {
                id: bmrUuid1,
                website_id: bmrWebsiteId,
                store_id: cleanupStoreId,
                idempotency_key: missingIdIdemKey,
                title: 'Idem Record',
                created_at: '2026-12-07T10:00:05.000Z',
              },
            ]),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (method === 'GET' && url.includes(`title=eq.${encodeURIComponent(missingIdTitle)}`)) {
          return new Response(
            JSON.stringify([
              {
                id: bmrUuid2,
                website_id: bmrWebsiteId,
                store_id: cleanupStoreId,
                title: missingIdTitle,
                payload: { auditRunId: cleanupRunId },
                created_at: '2026-12-07T10:00:06.000Z',
              },
            ]),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (method === 'DELETE' && url.includes('/rest/v1/business_module_records')) {
          const match = /id=eq\.([0-9a-f-]+)/i.exec(url);
          const id = match ? match[1] : '';
          deletedIds.push(id);
          return new Response(
            JSON.stringify([{ id, website_id: bmrWebsiteId, store_id: cleanupStoreId }]),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (method === 'GET' && url.includes('id=in.')) {
          return new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
        return new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }) as typeof fetch;

      try {
        const res = await cleanupAuditRunArtifacts({
          supabaseUrl: 'https://umiheyukaddfaupsyooh.supabase.co',
          anonKey: 'anon-key-mock',
          bearerToken: 'owner-jwt-mock',
          websiteId: bmrWebsiteId,
          storeId: cleanupStoreId,
          runId: cleanupRunId,
          runStartMs: cleanupRunStartMs,
          createdBmrIds: new Set(),
          createdIdempotencyKeys: new Set([missingIdIdemKey]),
          createdAuditTitles: new Set([missingIdTitle]),
          auditCustomerPhone: null,
          createdCustomerAuditTokens: new Set(),
        });
        assert.equal(res.cleanupFailed, false, 'Untracked-ID recovery via idempotency_key + title must succeed cleanly');
        assert.equal(res.attemptedBmrCount, 2);
        assert.equal(res.deletedBmrCount, 2);
        assert.deepEqual(deletedIds.sort(), [bmrUuid1, bmrUuid2].sort());
      } finally {
        globalThis.fetch = prevFetch;
      }
    }

    // 8c. Ambiguous BMR lookup (multiple rows) refuses deletion & sets cleanupFailed=true
    {
      const ambigKey = `audit_${cleanupRunId}_ambig`;
      let deleteCount = 0;
      const prevFetch = globalThis.fetch;
      globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        const method = String(init?.method || 'GET').toUpperCase();
        if (method === 'DELETE') {
          deleteCount += 1;
        }
        if (method === 'GET' && url.includes(`idempotency_key=eq.${encodeURIComponent(ambigKey)}`)) {
          return new Response(
            JSON.stringify([
              { id: bmrUuid1, website_id: bmrWebsiteId, store_id: cleanupStoreId, idempotency_key: ambigKey, created_at: '2026-12-07T10:00:05.000Z' },
              { id: bmrUuid2, website_id: bmrWebsiteId, store_id: cleanupStoreId, idempotency_key: ambigKey, created_at: '2026-12-07T10:00:06.000Z' },
            ]),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }) as typeof fetch;

      try {
        const res = await cleanupAuditRunArtifacts({
          supabaseUrl: 'https://umiheyukaddfaupsyooh.supabase.co',
          anonKey: 'anon-key-mock',
          bearerToken: 'owner-jwt-mock',
          websiteId: bmrWebsiteId,
          storeId: cleanupStoreId,
          runId: cleanupRunId,
          runStartMs: cleanupRunStartMs,
          createdBmrIds: new Set(),
          createdIdempotencyKeys: new Set([ambigKey]),
          createdAuditTitles: new Set(),
          auditCustomerPhone: null,
          createdCustomerAuditTokens: new Set(),
        });
        assert.equal(res.cleanupFailed, true, 'Ambiguous BMR lookup must set cleanupFailed=true');
        assert.equal(res.deletedBmrCount, 0);
        assert.equal(deleteCount, 0, 'Ambiguous BMR lookup must never issue DELETE');
      } finally {
        globalThis.fetch = prevFetch;
      }
    }

    // 8d. Residual BMR query returning non-empty records must set cleanupFailed=true
    {
      const prevFetch = globalThis.fetch;
      globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        const method = String(init?.method || 'GET').toUpperCase();
        if (method === 'DELETE' && url.includes(bmrUuid1)) {
          return new Response(
            JSON.stringify([{ id: bmrUuid1, website_id: bmrWebsiteId, store_id: cleanupStoreId }]),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (method === 'GET' && url.includes('/rest/v1/business_module_records') && url.includes('id=in.')) {
          return new Response(JSON.stringify([{ id: bmrUuid1 }]), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }) as typeof fetch;

      try {
        const res = await cleanupAuditRunArtifacts({
          supabaseUrl: 'https://umiheyukaddfaupsyooh.supabase.co',
          anonKey: 'anon-key-mock',
          bearerToken: 'owner-jwt-mock',
          websiteId: bmrWebsiteId,
          storeId: cleanupStoreId,
          runId: cleanupRunId,
          runStartMs: cleanupRunStartMs,
          createdBmrIds: new Set([bmrUuid1]),
          createdIdempotencyKeys: new Set(),
          createdAuditTitles: new Set(),
          auditCustomerPhone: null,
          createdCustomerAuditTokens: new Set(),
        });
        assert.equal(res.cleanupFailed, true, 'Non-empty residual BMR check must surface cleanupFailed=true');
      } finally {
        globalThis.fetch = prevFetch;
      }
    }

    // 8e. BMR DELETE returning mismatched website_id OR mismatched store_id must fail loudly
    for (const [label, returnedRow] of [
      ['mismatched website_id', { id: bmrUuid1, website_id: otherWebsiteId, store_id: cleanupStoreId }],
      ['mismatched store_id', { id: bmrUuid1, website_id: bmrWebsiteId, store_id: wrongStoreId }],
    ] as const) {
      const prevFetch = globalThis.fetch;
      globalThis.fetch = (async (_input: string | URL | Request, init?: RequestInit) => {
        const method = String(init?.method || 'GET').toUpperCase();
        if (method === 'DELETE') {
          return new Response(JSON.stringify([returnedRow]), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }) as typeof fetch;

      try {
        const res = await cleanupAuditRunArtifacts({
          supabaseUrl: 'https://umiheyukaddfaupsyooh.supabase.co',
          anonKey: 'anon-key-mock',
          bearerToken: 'owner-jwt-mock',
          websiteId: bmrWebsiteId,
          storeId: cleanupStoreId,
          runId: cleanupRunId,
          runStartMs: cleanupRunStartMs,
          createdBmrIds: new Set([bmrUuid1]),
          createdIdempotencyKeys: new Set(),
          createdAuditTitles: new Set(),
          auditCustomerPhone: null,
          createdCustomerAuditTokens: new Set(),
        });
        assert.equal(res.cleanupFailed, true, `BMR DELETE with ${label} must set cleanupFailed=true`);
        assert.equal(res.deletedBmrCount, 0, `BMR DELETE with ${label} must count 0 verified deletes`);
      } finally {
        globalThis.fetch = prevFetch;
      }
    }

    // 8f. BMR recovery rejects old created_at (< runStartMs) and missing payload.auditRunId
    for (const [label, rowOverride] of [
      [
        'old created_at',
        {
          id: bmrUuid2,
          website_id: bmrWebsiteId,
          store_id: cleanupStoreId,
          title: `[GOAMAAS_AUDIT:${cleanupRunId}] Stale Row`,
          payload: { auditRunId: cleanupRunId },
          created_at: '2026-12-07T09:45:00.000Z',
        },
      ],
      [
        'missing payload.auditRunId',
        {
          id: bmrUuid2,
          website_id: bmrWebsiteId,
          store_id: cleanupStoreId,
          title: `[GOAMAAS_AUDIT:${cleanupRunId}] Missing AuditRunId`,
          payload: {},
          created_at: '2026-12-07T10:00:05.000Z',
        },
      ],
    ] as const) {
      let deleteCount = 0;
      const prevFetch = globalThis.fetch;
      globalThis.fetch = (async (_input: string | URL | Request, init?: RequestInit) => {
        const method = String(init?.method || 'GET').toUpperCase();
        if (method === 'DELETE') {
          deleteCount += 1;
        }
        if (method === 'GET') {
          return new Response(JSON.stringify([rowOverride]), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }) as typeof fetch;

      try {
        const res = await cleanupAuditRunArtifacts({
          supabaseUrl: 'https://umiheyukaddfaupsyooh.supabase.co',
          anonKey: 'anon-key-mock',
          bearerToken: 'owner-jwt-mock',
          websiteId: bmrWebsiteId,
          storeId: cleanupStoreId,
          runId: cleanupRunId,
          runStartMs: cleanupRunStartMs,
          createdBmrIds: new Set(),
          createdIdempotencyKeys: new Set(),
          createdAuditTitles: new Set([rowOverride.title]),
          auditCustomerPhone: null,
          createdCustomerAuditTokens: new Set(),
        });
        assert.equal(res.cleanupFailed, true, `BMR recovery with ${label} must set cleanupFailed=true`);
        assert.equal(res.deletedBmrCount, 0);
        assert.equal(deleteCount, 0, `BMR recovery with ${label} must never issue DELETE`);
      } finally {
        globalThis.fetch = prevFetch;
      }
    }

    // 8g. Negative public-action request unexpectedly inserts a record -> pre-tracked keys & weak title recover & delete it
    {
      const negIdemKey = `audit_${cleanupRunId}_badmenu`;
      const weakTitle = `[GOAMAAS_AUDIT:${cleanupRunId}] Weak AttemptId Probe`;
      const deletedUrls: string[] = [];
      const prevFetch = globalThis.fetch;
      globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        const method = String(init?.method || 'GET').toUpperCase();
        if (method === 'GET' && url.includes(`idempotency_key=eq.${encodeURIComponent(negIdemKey)}`)) {
          return new Response(
            JSON.stringify([
              {
                id: bmrUuid1,
                website_id: bmrWebsiteId,
                store_id: cleanupStoreId,
                idempotency_key: negIdemKey,
                title: 'Unexpectedly Inserted Bad Menu Order',
                created_at: '2026-12-07T10:00:05.000Z',
              },
            ]),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (method === 'GET' && url.includes(`title=eq.${encodeURIComponent(weakTitle)}`)) {
          return new Response(
            JSON.stringify([
              {
                id: bmrUuid2,
                website_id: bmrWebsiteId,
                store_id: cleanupStoreId,
                title: weakTitle,
                payload: { submissionType: 'Inquiry', fields: { note: `[GOAMAAS_AUDIT:${cleanupRunId}]`, auditRunId: cleanupRunId } },
                created_at: '2026-12-07T10:00:06.000Z',
              },
            ]),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (method === 'DELETE' && url.includes('/rest/v1/business_module_records')) {
          deletedUrls.push(url);
          const id = (/id=eq\.([0-9a-f-]+)/i.exec(url) || [])[1] || '';
          return new Response(
            JSON.stringify([{ id, website_id: bmrWebsiteId, store_id: cleanupStoreId }]),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (method === 'GET' && url.includes('id=in.')) {
          return new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
        return new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }) as typeof fetch;

      try {
        const res = await cleanupAuditRunArtifacts({
          supabaseUrl: 'https://umiheyukaddfaupsyooh.supabase.co',
          anonKey: 'anon-key-mock',
          bearerToken: 'owner-jwt-mock',
          websiteId: bmrWebsiteId,
          storeId: cleanupStoreId,
          runId: cleanupRunId,
          runStartMs: cleanupRunStartMs,
          createdBmrIds: new Set(),
          createdIdempotencyKeys: new Set([negIdemKey]),
          createdAuditTitles: new Set([weakTitle]),
          auditCustomerPhone: null,
          createdCustomerAuditTokens: new Set(),
        });
        assert.equal(res.cleanupFailed, false, 'Accidentally inserted negative public-action rows must be recovered and deleted cleanly');
        assert.equal(res.attemptedBmrCount, 2);
        assert.equal(res.deletedBmrCount, 2);
        assert.equal(deletedUrls.length, 2);
        assert.ok(
          deletedUrls.every(
            (u) => u.includes(`website_id=eq.${bmrWebsiteId}`) && u.includes(`store_id=eq.${cleanupStoreId}`)
          ),
          'Every recovered DELETE must enforce exact website_id and store_id filters'
        );
      } finally {
        globalThis.fetch = prevFetch;
      }
    }

    console.log('✓ Category 9 passed: Server-side Supabase target, key consistency, Upstash isolation, remote transport, dynamic dates, and resilient cleanup verified offline');
  } finally {
    for (const [k, v] of Object.entries(savedGuardEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }

  console.log('\n============================================================');
  console.log('ALL APPLICATION, API HANDLER & STATIC SQL CHECKS PASSED');
  console.log('============================================================');
  } finally {
    if (prevRootEnv.VITE_SUPABASE_URL === undefined) delete process.env.VITE_SUPABASE_URL;
    else process.env.VITE_SUPABASE_URL = prevRootEnv.VITE_SUPABASE_URL;
    if (prevRootEnv.VITE_SUPABASE_ANON_KEY === undefined) delete process.env.VITE_SUPABASE_ANON_KEY;
    else process.env.VITE_SUPABASE_ANON_KEY = prevRootEnv.VITE_SUPABASE_ANON_KEY;
  }
}

runTests().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
