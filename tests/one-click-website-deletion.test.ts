import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import type { IncomingMessage, ServerResponse } from 'node:http';

import handler from '../api/admin-website-action.ts';
import {
  buildWebsiteDeleteWorkflowFeedback,
  completeOneClickDeleteFollowUp,
  getDeleteWebsiteToastVariant,
  mapAdminWebsiteActionApiBody,
  resolveFinalErasureOutcome,
} from '../src/lib/storageCleanupFeedback.ts';

const ADMIN_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const OWNER_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const WEBSITE_ID = '11111111-1111-4111-8111-111111111111';
const EXCLUSIVE_STORE_ID = '22222222-2222-4222-8222-222222222222';
const PRESERVED_STORE_ID = '33333333-3333-4333-8333-333333333333';
const SIBLING_SITE_ID = '44444444-4444-4444-8444-444444444444';
const VERIFICATION_TOKEN = '55555555-5555-4555-8555-555555555555';
const JOB_ID = '66666666-6666-4666-8666-666666666666';
const SUPABASE_URL = 'https://rqmgnewipgqgmvzpbrfn.supabase.co';

const origEnv = { ...process.env };
const origFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = origFetch;
  process.env = { ...origEnv };
});

function setTestSupabaseEnv() {
  process.env.VITE_SUPABASE_URL = SUPABASE_URL;
  process.env.VITE_SUPABASE_ANON_KEY = 'anon-test-key';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-test-key';
}

function makeFakeJwt(sub: string, aal: 'aal1' | 'aal2' = 'aal2'): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({ sub, aal })).toString('base64url');
  return `${header}.${payload}.sig`;
}

function createMockReqRes(body: Record<string, unknown>, bearerToken: string) {
  const req = new EventEmitter() as IncomingMessage & { body?: Record<string, unknown> };
  req.method = 'POST';
  req.headers = {
    'content-type': 'application/json',
    authorization: `Bearer ${bearerToken}`,
  };
  req.body = body;
  req.socket = { remoteAddress: '127.0.0.1' } as IncomingMessage['socket'];

  let statusCode = 200;
  let responseText = '';
  const headers: Record<string, string | number | readonly string[]> = {};
  const res = {
    get statusCode() {
      return statusCode;
    },
    set statusCode(code: number) {
      statusCode = code;
    },
    setHeader(name: string, val: string | number | readonly string[]) {
      headers[name.toLowerCase()] = val;
    },
    getHeader(name: string) {
      return headers[name.toLowerCase()];
    },
    end(chunk?: string) {
      if (chunk) responseText += chunk;
    },
  } as unknown as ServerResponse;

  return {
    req,
    res,
    getResult: () => ({
      statusCode,
      headers,
      body: responseText ? JSON.parse(responseText) : null,
    }),
  };
}

describe('One-Click Permanent Website Deletion Workflow', () => {
  it('promotes exclusively owned store config/product paths and completes in a single click with COMPLETED status', async () => {
    setTestSupabaseEnv();

    const heroPath = `${OWNER_ID}/${WEBSITE_ID}/hero.png`;
    const blogPath = `${OWNER_ID}/${WEBSITE_ID}/blog/cover.jpg`;
    const modulePath = `${OWNER_ID}/${WEBSITE_ID}/modules/menu.webp`;
    const storeLogoPath = `${OWNER_ID}/${EXCLUSIVE_STORE_ID}/logo.png`;
    const prodPath = `${OWNER_ID}/${EXCLUSIVE_STORE_ID}/products/item-1.jpg`;
    const alreadyGonePath = `${OWNER_ID}/${WEBSITE_ID}/legacy-already-gone.png`;

    const siteConfig = {
      logoUrl: `https://rqmgnewipgqgmvzpbrfn.supabase.co/storage/v1/object/public/website-assets/${storeLogoPath}`,
      heroImage: `https://rqmgnewipgqgmvzpbrfn.supabase.co/storage/v1/object/public/website-assets/${heroPath}`,
      staleCopy: `https://rqmgnewipgqgmvzpbrfn.supabase.co/storage/v1/object/public/website-assets/${alreadyGonePath}`,
    };

    const deletedPathsFromStorage: string[] = [];
    let verifyTokenCalls = 0;

    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const u = String(url);
      if (u.includes('/auth/v1/user')) {
        return new Response(
          JSON.stringify({
            id: ADMIN_ID,
            email: 'official.amaas.dev@gmail.com',
            email_confirmed_at: '2026-01-01T00:00:00Z',
            factors: [{ factor_type: 'totp', status: 'verified' }],
          }),
          { status: 200 }
        );
      }
      if (u.includes('/rest/v1/profiles') && u.includes(`id=eq.${ADMIN_ID}`)) {
        return new Response(
          JSON.stringify([{ id: ADMIN_ID, email: 'official.amaas.dev@gmail.com', role: 'admin' }]),
          { status: 200 }
        );
      }
      if (u.includes('/rest/v1/profiles') && u.includes(`id=eq.${OWNER_ID}`)) {
        return new Response(JSON.stringify([{ id: OWNER_ID, avatar_url: null }]), { status: 200 });
      }
      if (u.includes('/rest/v1/subscribed_websites')) {
        const siteRow = {
          id: WEBSITE_ID,
          user_id: OWNER_ID,
          store_id: EXCLUSIVE_STORE_ID,
          business_name: 'OneClick Bakery',
          subdomain: 'oneclick',
          full_domain: 'oneclick.amaas.xyz',
          status: 'active',
          deployment_status: 'published',
          payment_status: 'paid',
          config: siteConfig,
        };
        return new Response(JSON.stringify([siteRow]), { status: 200 });
      }
      if (u.includes('/rest/v1/website_blog_posts')) {
        if (!u.includes(`website_id=eq.${WEBSITE_ID}`)) {
          return new Response(JSON.stringify([]), { status: 200 });
        }
        return new Response(
          JSON.stringify([
            {
              id: 'bp-1',
              website_id: WEBSITE_ID,
              cover_image_url: `https://rqmgnewipgqgmvzpbrfn.supabase.co/storage/v1/object/public/website-assets/${blogPath}`,
              content: '',
              excerpt: '',
            },
          ]),
          { status: 200 }
        );
      }
      if (u.includes('/rest/v1/product_categories')) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      if (u.includes('/rest/v1/business_module_records')) {
        return new Response(
          JSON.stringify([{ id: 'bm-1', payload: { image: modulePath } }]),
          { status: 200 }
        );
      }
      if (u.includes('/rest/v1/products')) {
        return new Response(
          JSON.stringify([
            {
              id: '77777777-7777-4777-8777-777777777777',
              website_id: WEBSITE_ID,
              image_url: prodPath,
            },
          ]),
          { status: 200 }
        );
      }
      if (u.includes('/rest/v1/orders') || u.includes('/rest/v1/stores')) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      if (u.includes('/rest/v1/rpc/admin_permanently_delete_website')) {
        return new Response(
          JSON.stringify({
            success: true,
            code: 'DELETED',
            deletedWebsiteId: WEBSITE_ID,
            deletedStoreId: EXCLUSIVE_STORE_ID,
            preservedStoreId: null,
            isSharedStore: false,
            storePreserved: false,
            storePreservationReasons: [],
            deletedProductIds: ['77777777-7777-4777-8777-777777777777'],
            preservedSharedProductIds: [],
            deletedProductImageUrls: [prodPath],
            cleanupObjectPaths: [heroPath, blogPath, modulePath, storeLogoPath, prodPath, alreadyGonePath],
            preservedReferencedObjectPaths: [],
            manualReviewObjectPaths: [],
            manualReviewRequired: false,
            ownerUserId: OWNER_ID,
            storageCleanupJobId: JOB_ID,
            deletedCounts: { products: 1, blogPosts: 1, businessModuleRecords: 1 },
            auditLogId: 'audit-1',
            schemaAudit: { uninventoriedTables: [], uninventoriedCount: 0 },
          }),
          { status: 200 }
        );
      }
      if (u.includes('/storage/v1/object/list/website-assets')) {
        const body = init?.body ? JSON.parse(String(init.body)) : {};
        const prefix = String(body.prefix || '');
        if (prefix === `${OWNER_ID}/${WEBSITE_ID}`) {
          return new Response(JSON.stringify([{ id: 'obj-1', name: 'hero.png' }]), { status: 200 });
        }
        if (prefix === `${OWNER_ID}/${EXCLUSIVE_STORE_ID}`) {
          return new Response(JSON.stringify([{ id: 'obj-2', name: 'logo.png' }]), { status: 200 });
        }
        return new Response(JSON.stringify([]), { status: 200 });
      }
      if (u.includes('/rest/v1/rpc/admin_verify_storage_paths_for_deletion')) {
        verifyTokenCalls += 1;
        const body = init?.body ? JSON.parse(String(init.body)) : {};
        const candidates = (body.p_candidate_paths || []) as string[];
        const now = new Date('2026-12-23T10:00:00.000Z');
        const expires = new Date(now.getTime() + 120_000);
        return new Response(
          JSON.stringify({
            success: true,
            verificationToken: VERIFICATION_TOKEN,
            serverNow: now.toISOString(),
            leaseExpiresAt: expires.toISOString(),
            safeToDeletePaths: candidates.filter((p) => p !== alreadyGonePath),
            referencedPaths: [],
            abortedPaths: [],
            manualReviewPaths: [],
            staleRejectedPaths: [],
            alreadyDeletedPaths: candidates.filter((p) => p === alreadyGonePath),
          }),
          { status: 200 }
        );
      }
      if (u.includes('/storage/v1/object/website-assets') && init?.method === 'DELETE') {
        const body = init?.body ? JSON.parse(String(init.body)) : {};
        const prefixes = (body.prefixes || []) as string[];
        deletedPathsFromStorage.push(...prefixes);
        return new Response(
          JSON.stringify(prefixes.map((name) => ({ name }))),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (u.includes('/rest/v1/rpc/admin_record_website_storage_cleanup_result')) {
        const body = init?.body ? JSON.parse(String(init.body)) : {};
        assert.equal(body.p_status, 'completed');
        assert.deepEqual(body.p_manual_review_paths, []);
        return new Response(
          JSON.stringify({
            success: true,
            cleanupStatus: 'completed',
            deletedObjectsCount: body.p_deleted_count,
            manualReviewRequired: false,
            manualReviewPaths: [],
            lateConcurrentReferencePaths: [],
          }),
          { status: 200 }
        );
      }
      if (u.includes('/storage/v1/bucket')) {
        return new Response(
          JSON.stringify([{ id: 'website-assets', name: 'website-assets' }]),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({ error: `Unexpected URL: ${u}` }), { status: 500 });
    }) as typeof fetch;

    const { req, res, getResult } = createMockReqRes(
      {
        action: 'delete',
        websiteId: WEBSITE_ID,
        confirmSubdomain: 'oneclick',
        explicitConfirmed: true,
      },
      makeFakeJwt(ADMIN_ID, 'aal2')
    );

    await handler(req, res);
    const out = getResult();

    assert.equal(out.statusCode, 200);
    assert.equal(out.body.success, true);
    assert.equal(out.body.storageCleanupStatus, 'completed');
    assert.equal(out.body.manualReviewRequired, false);
    assert.deepEqual(out.body.manualReviewAssetPaths, []);
    assert.equal(out.body.deletedStorageObjects, 5);
    assert.equal(out.body.finalVerification.fullyErased, true);
    assert.equal(out.body.finalErasureOutcome, 'COMPLETED');
    assert.equal(verifyTokenCalls >= 2, true);
    assert.equal(deletedPathsFromStorage.includes(storeLogoPath), true);
    assert.equal(deletedPathsFromStorage.includes(prodPath), true);
    assert.equal(deletedPathsFromStorage.includes(alreadyGonePath), false);

    const mapped = mapAdminWebsiteActionApiBody(true, out.body, 200);
    const feedback = buildWebsiteDeleteWorkflowFeedback({
      websiteId: WEBSITE_ID,
      businessName: 'OneClick Bakery',
      fullDomainUrl: 'oneclick.amaas.xyz',
      res: { ...mapped, success: true, message: mapped.message },
    });
    assert.equal(feedback.tone, 'success');
    assert.equal(feedback.finalOutcome, 'COMPLETED');
    assert.equal(getDeleteWebsiteToastVariant(mapped), 'info');
  });

  it('automatically retries transient Storage failure within the fenced lease during single-click delete', async () => {
    setTestSupabaseEnv();
    const assetA = `${OWNER_ID}/${WEBSITE_ID}/a.png`;
    let deleteCallCount = 0;

    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const u = String(url);
      if (u.includes('/auth/v1/user')) {
        return new Response(
          JSON.stringify({
            id: ADMIN_ID,
            email: 'official.amaas.dev@gmail.com',
            email_confirmed_at: '2026-01-01T00:00:00Z',
            factors: [{ factor_type: 'totp', status: 'verified' }],
          }),
          { status: 200 }
        );
      }
      if (u.includes('/rest/v1/profiles') && u.includes(`id=eq.${ADMIN_ID}`)) {
        return new Response(
          JSON.stringify([{ id: ADMIN_ID, email: 'official.amaas.dev@gmail.com', role: 'admin' }]),
          { status: 200 }
        );
      }
      if (u.includes('/rest/v1/profiles')) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      if (u.includes('/rest/v1/subscribed_websites')) {
        return new Response(
          JSON.stringify([
            {
              id: WEBSITE_ID,
              user_id: OWNER_ID,
              store_id: null,
              business_name: 'Retry Test',
              subdomain: 'retrytest',
              full_domain: 'retrytest.amaas.xyz',
              status: 'active',
              deployment_status: 'published',
              payment_status: 'paid',
              config: {
                hero: `https://rqmgnewipgqgmvzpbrfn.supabase.co/storage/v1/object/public/website-assets/${assetA}`,
              },
            },
          ]),
          { status: 200 }
        );
      }
      if (
        u.includes('/rest/v1/website_blog_posts') ||
        u.includes('/rest/v1/product_categories') ||
        u.includes('/rest/v1/business_module_records')
      ) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      if (u.includes('/rest/v1/rpc/admin_permanently_delete_website')) {
        return new Response(
          JSON.stringify({
            success: true,
            code: 'DELETED',
            deletedWebsiteId: WEBSITE_ID,
            deletedStoreId: null,
            preservedStoreId: null,
            isSharedStore: false,
            storePreserved: true,
            storePreservationReasons: [],
            deletedProductIds: [],
            preservedSharedProductIds: [],
            deletedProductImageUrls: [],
            cleanupObjectPaths: [assetA],
            preservedReferencedObjectPaths: [],
            manualReviewObjectPaths: [],
            manualReviewRequired: false,
            ownerUserId: OWNER_ID,
            storageCleanupJobId: JOB_ID,
            deletedCounts: {},
            auditLogId: 'audit-retry',
            schemaAudit: { uninventoriedTables: [], uninventoriedCount: 0 },
          }),
          { status: 200 }
        );
      }
      if (u.includes('/storage/v1/object/list/website-assets')) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      if (u.includes('/rest/v1/rpc/admin_verify_storage_paths_for_deletion')) {
        const now = new Date('2026-12-23T10:00:00.000Z');
        const expires = new Date(now.getTime() + 120_000);
        return new Response(
          JSON.stringify({
            success: true,
            verificationToken: VERIFICATION_TOKEN,
            serverNow: now.toISOString(),
            leaseExpiresAt: expires.toISOString(),
            safeToDeletePaths: [assetA],
            referencedPaths: [],
            abortedPaths: [],
            manualReviewPaths: [],
            staleRejectedPaths: [],
            alreadyDeletedPaths: [],
          }),
          { status: 200 }
        );
      }
      if (u.includes('/storage/v1/object/website-assets') && init?.method === 'DELETE') {
        deleteCallCount += 1;
        if (deleteCallCount === 1) {
          // Transient 429 on first DELETE attempt -> healed cleanly on automatic pass 2!
          return new Response(JSON.stringify({ error: 'Rate limit' }), { status: 429 });
        }
        return new Response(JSON.stringify([{ name: assetA }]), { status: 200 });
      }
      if (u.includes('/rest/v1/rpc/admin_record_website_storage_cleanup_result')) {
        const body = init?.body ? JSON.parse(String(init.body)) : {};
        assert.equal(body.p_status, 'completed');
        assert.equal(body.p_deleted_count, 1);
        return new Response(
          JSON.stringify({
            success: true,
            cleanupStatus: 'completed',
            deletedObjectsCount: 1,
            manualReviewRequired: false,
            manualReviewPaths: [],
            lateConcurrentReferencePaths: [],
          }),
          { status: 200 }
        );
      }
      if (u.includes('/storage/v1/bucket')) {
        return new Response(
          JSON.stringify([{ id: 'website-assets', name: 'website-assets' }]),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({ error: `Unexpected URL: ${u}` }), { status: 500 });
    }) as typeof fetch;

    const { req, res, getResult } = createMockReqRes(
      {
        action: 'delete',
        websiteId: WEBSITE_ID,
        confirmSubdomain: 'retrytest',
        explicitConfirmed: true,
      },
      makeFakeJwt(ADMIN_ID, 'aal2')
    );

    await handler(req, res);
    const out = getResult();

    assert.equal(out.statusCode, 200);
    assert.equal(deleteCallCount, 2);
    assert.equal(out.body.storageCleanupStatus, 'completed');
    assert.equal(out.body.deletedStorageObjects, 1);
    assert.equal(out.body.failedStoragePaths, undefined);
    assert.equal(out.body.finalVerification.fullyErased, true);
    assert.equal(out.body.finalErasureOutcome, 'COMPLETED');
  });

  it('auto-reconciles resolvable manual-review holds in one click via admin_reverify_website_erasure_paths', async () => {
    setTestSupabaseEnv();
    const resolvablePath = `${OWNER_ID}/${WEBSITE_ID}/stale-conflict.png`;
    let reverifyCalled = false;
    let recordCount = 0;

    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const u = String(url);
      if (u.includes('/auth/v1/user')) {
        return new Response(
          JSON.stringify({
            id: ADMIN_ID,
            email: 'official.amaas.dev@gmail.com',
            email_confirmed_at: '2026-01-01T00:00:00Z',
            factors: [{ factor_type: 'totp', status: 'verified' }],
          }),
          { status: 200 }
        );
      }
      if (u.includes('/rest/v1/profiles') && u.includes(`id=eq.${ADMIN_ID}`)) {
        return new Response(
          JSON.stringify([{ id: ADMIN_ID, email: 'official.amaas.dev@gmail.com', role: 'admin' }]),
          { status: 200 }
        );
      }
      if (u.includes('/rest/v1/profiles')) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      if (u.includes('/rest/v1/subscribed_websites')) {
        return new Response(
          JSON.stringify([
            {
              id: WEBSITE_ID,
              user_id: OWNER_ID,
              store_id: null,
              business_name: 'Reconcile Site',
              subdomain: 'reconcile',
              full_domain: 'reconcile.amaas.xyz',
              status: 'active',
              deployment_status: 'published',
              payment_status: 'paid',
              config: {},
            },
          ]),
          { status: 200 }
        );
      }
      if (
        u.includes('/rest/v1/website_blog_posts') ||
        u.includes('/rest/v1/product_categories') ||
        u.includes('/rest/v1/business_module_records')
      ) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      if (u.includes('/rest/v1/rpc/admin_permanently_delete_website')) {
        return new Response(
          JSON.stringify({
            success: true,
            code: 'DELETED',
            deletedWebsiteId: WEBSITE_ID,
            deletedStoreId: null,
            preservedStoreId: null,
            isSharedStore: false,
            storePreserved: true,
            storePreservationReasons: [],
            deletedProductIds: [],
            preservedSharedProductIds: [],
            deletedProductImageUrls: [],
            cleanupObjectPaths: [],
            preservedReferencedObjectPaths: [],
            manualReviewObjectPaths: [resolvablePath],
            manualReviewRequired: true,
            ownerUserId: OWNER_ID,
            storageCleanupJobId: JOB_ID,
            deletedCounts: {},
            auditLogId: 'audit-reverify',
            schemaAudit: { uninventoriedTables: [], uninventoriedCount: 0 },
          }),
          { status: 200 }
        );
      }
      if (u.includes('/storage/v1/object/list/website-assets')) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      if (u.includes('/storage/v1/bucket')) {
        return new Response(
          JSON.stringify([{ id: 'website-assets', name: 'website-assets' }]),
          { status: 200 }
        );
      }
      if (u.includes('/rest/v1/rpc/admin_record_website_storage_cleanup_result')) {
        recordCount += 1;
        if (recordCount === 1) {
          return new Response(
            JSON.stringify({
              success: true,
              cleanupStatus: 'manual_review_required',
              deletedObjectsCount: 0,
              manualReviewRequired: true,
              manualReviewPaths: [resolvablePath],
              lateConcurrentReferencePaths: [],
            }),
            { status: 200 }
          );
        }
        return new Response(
          JSON.stringify({
            success: true,
            cleanupStatus: 'completed',
            deletedObjectsCount: 1,
            manualReviewRequired: false,
            manualReviewPaths: [],
            lateConcurrentReferencePaths: [],
          }),
          { status: 200 }
        );
      }
      if (u.includes('/rest/v1/rpc/admin_reverify_website_erasure_paths')) {
        reverifyCalled = true;
        return new Response(
          JSON.stringify({
            success: true,
            code: 'REVERIFIED_FOR_CLEANUP',
            reverifiedPaths: [resolvablePath],
            stillBlocked: [],
            schemaAudit: { uninventoriedTables: [], uninventoriedCount: 0 },
          }),
          { status: 200 }
        );
      }
      if (u.includes('/rest/v1/rpc/admin_get_website_storage_cleanup_job')) {
        return new Response(
          JSON.stringify({
            success: true,
            job: {
              websiteId: WEBSITE_ID,
              subdomain: 'reconcile',
              ownerUserId: OWNER_ID,
              deletedStoreId: null,
              preservedStoreId: null,
              isSharedStore: false,
              storePreserved: true,
              cleanupStatus: 'pending',
              cleanupObjectPaths: [resolvablePath],
              preservedReferencePaths: [],
              manualReviewPaths: [],
              manualReviewRequired: false,
              deletedProductIds: [],
              deletedObjectPaths: [],
              failedObjectPaths: [resolvablePath],
            },
          }),
          { status: 200 }
        );
      }
      if (u.includes('/rest/v1/rpc/admin_verify_storage_paths_for_deletion')) {
        const now = new Date('2026-12-23T10:00:00.000Z');
        const expires = new Date(now.getTime() + 120_000);
        return new Response(
          JSON.stringify({
            success: true,
            verificationToken: VERIFICATION_TOKEN,
            serverNow: now.toISOString(),
            leaseExpiresAt: expires.toISOString(),
            safeToDeletePaths: [resolvablePath],
            referencedPaths: [],
            abortedPaths: [],
            manualReviewPaths: [],
            staleRejectedPaths: [],
            alreadyDeletedPaths: [],
          }),
          { status: 200 }
        );
      }
      if (u.includes('/storage/v1/object/website-assets') && init?.method === 'DELETE') {
        return new Response(JSON.stringify([{ name: resolvablePath }]), { status: 200 });
      }
      if (u.includes('/rest/v1/rpc/admin_get_website_erasure_diagnostics')) {
        return new Response(
          JSON.stringify({
            success: true,
            auditOnlyRecord: false,
            job: {
              id: JOB_ID,
              websiteId: WEBSITE_ID,
              ownerUserId: OWNER_ID,
              subdomain: 'reconcile',
              cleanupStatus: 'completed',
              deletedObjectsCount: 1,
              deletedObjectPaths: [resolvablePath],
              failedObjectPaths: [],
              manualReviewPaths: [],
              manualReviewRequired: false,
            },
            objects: [],
            blockingReferences: [],
            schemaAudit: { uninventoriedTables: [], uninventoriedCount: 0 },
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({ error: `Unexpected URL: ${u}` }), { status: 500 });
    }) as typeof fetch;

    const { req, res, getResult } = createMockReqRes(
      {
        action: 'delete',
        websiteId: WEBSITE_ID,
        confirmSubdomain: 'reconcile',
        explicitConfirmed: true,
      },
      makeFakeJwt(ADMIN_ID, 'aal2')
    );

    await handler(req, res);
    const out = getResult();

    assert.equal(out.statusCode, 200);
    assert.equal(reverifyCalled, true);
    assert.equal(out.body.storageCleanupStatus, 'completed');
    assert.equal(out.body.deletedStorageObjects, 1);
    assert.equal(out.body.manualReviewRequired, false);
    assert.deepEqual(out.body.manualReviewAssetPaths, []);
    assert.equal(out.body.finalVerification.fullyErased, true);
    assert.equal(out.body.finalErasureOutcome, 'COMPLETED');
  });

  it('strictly preserves shared assets, foreign paths, and unexpected buckets, returning MANUAL_REVIEW_REQUIRED', async () => {
    setTestSupabaseEnv();
    const sharedPath = `${OWNER_ID}/${PRESERVED_STORE_ID}/shared-logo.png`;
    const externalBucketUrl =
      'https://rqmgnewipgqgmvzpbrfn.supabase.co/storage/v1/object/public/private-docs/invoice.pdf';
    const deletedPaths: string[] = [];

    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const u = String(url);
      if (u.includes('/auth/v1/user')) {
        return new Response(
          JSON.stringify({
            id: ADMIN_ID,
            email: 'official.amaas.dev@gmail.com',
            email_confirmed_at: '2026-01-01T00:00:00Z',
            factors: [{ factor_type: 'totp', status: 'verified' }],
          }),
          { status: 200 }
        );
      }
      if (u.includes('/rest/v1/profiles') && u.includes(`id=eq.${ADMIN_ID}`)) {
        return new Response(
          JSON.stringify([{ id: ADMIN_ID, email: 'official.amaas.dev@gmail.com', role: 'admin' }]),
          { status: 200 }
        );
      }
      if (u.includes('/rest/v1/profiles')) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      if (u.includes('/rest/v1/subscribed_websites')) {
        const targetSite = {
          id: WEBSITE_ID,
          user_id: OWNER_ID,
          store_id: PRESERVED_STORE_ID,
          business_name: 'Shared Store Site',
          subdomain: 'sharedsite',
          full_domain: 'sharedsite.amaas.xyz',
          status: 'active',
          deployment_status: 'published',
          payment_status: 'paid',
          config: { hero: sharedPath, externalDoc: externalBucketUrl },
        };
        const siblingSite = {
          id: SIBLING_SITE_ID,
          user_id: OWNER_ID,
          store_id: PRESERVED_STORE_ID,
          config: { logo: sharedPath },
        };
        return new Response(
          JSON.stringify(u.includes(`id=eq.${WEBSITE_ID}`) ? [targetSite] : [targetSite, siblingSite]),
          { status: 200 }
        );
      }
      if (
        u.includes('/rest/v1/website_blog_posts') ||
        u.includes('/rest/v1/product_categories') ||
        u.includes('/rest/v1/business_module_records') ||
        u.includes('/rest/v1/products') ||
        u.includes('/rest/v1/orders') ||
        u.includes('/rest/v1/stores')
      ) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      if (u.includes('/rest/v1/rpc/admin_permanently_delete_website')) {
        return new Response(
          JSON.stringify({
            success: true,
            code: 'DELETED',
            deletedWebsiteId: WEBSITE_ID,
            deletedStoreId: null,
            preservedStoreId: PRESERVED_STORE_ID,
            isSharedStore: true,
            storePreserved: true,
            storePreservationReasons: ['sibling_websites'],
            deletedProductIds: [],
            preservedSharedProductIds: [],
            deletedProductImageUrls: [],
            cleanupObjectPaths: [],
            preservedReferencedObjectPaths: [sharedPath],
            manualReviewObjectPaths: [externalBucketUrl],
            manualReviewRequired: true,
            ownerUserId: OWNER_ID,
            storageCleanupJobId: JOB_ID,
            deletedCounts: {},
            auditLogId: 'audit-shared',
            schemaAudit: { uninventoriedTables: [], uninventoriedCount: 0 },
          }),
          { status: 200 }
        );
      }
      if (u.includes('/storage/v1/object/list/website-assets')) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      if (u.includes('/storage/v1/object/website-assets') && init?.method === 'DELETE') {
        const body = init?.body ? JSON.parse(String(init.body)) : {};
        deletedPaths.push(...((body.prefixes || []) as string[]));
        return new Response('[]', { status: 200 });
      }
      if (u.includes('/rest/v1/rpc/admin_record_website_storage_cleanup_result')) {
        return new Response(
          JSON.stringify({
            success: true,
            cleanupStatus: 'manual_review_required',
            deletedObjectsCount: 0,
            manualReviewRequired: true,
            manualReviewPaths: [externalBucketUrl],
            lateConcurrentReferencePaths: [],
          }),
          { status: 200 }
        );
      }
      if (u.includes('/rest/v1/rpc/admin_reverify_website_erasure_paths')) {
        return new Response(
          JSON.stringify({
            success: true,
            code: 'MANUAL_REVIEW_STILL_BLOCKED',
            reverifiedPaths: [],
            stillBlocked: [
              {
                objectPath: externalBucketUrl,
                code: 'OWNERSHIP_NOT_PROVEN',
                reason: 'Object resides outside canonical website-assets bucket.',
              },
            ],
            schemaAudit: { uninventoriedTables: [], uninventoriedCount: 0 },
          }),
          { status: 200 }
        );
      }
      if (u.includes('/rest/v1/rpc/admin_get_website_erasure_diagnostics')) {
        return new Response(
          JSON.stringify({
            success: true,
            auditOnlyRecord: false,
            job: {
              id: JOB_ID,
              websiteId: WEBSITE_ID,
              ownerUserId: OWNER_ID,
              preservedStoreId: PRESERVED_STORE_ID,
              isSharedStore: true,
              storePreserved: true,
              subdomain: 'sharedsite',
              cleanupStatus: 'manual_review_required',
              deletedObjectsCount: 0,
              deletedObjectPaths: [],
              failedObjectPaths: [],
              manualReviewPaths: [externalBucketUrl],
              manualReviewRequired: true,
            },
            objects: [],
            blockingReferences: [],
            schemaAudit: { uninventoriedTables: [], uninventoriedCount: 0 },
          }),
          { status: 200 }
        );
      }
      if (u.includes('/storage/v1/bucket')) {
        return new Response(
          JSON.stringify([
            { id: 'website-assets', name: 'website-assets' },
            { id: 'private-docs', name: 'private-docs' },
          ]),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({ error: `Unexpected URL: ${u}` }), { status: 500 });
    }) as typeof fetch;

    const { req, res, getResult } = createMockReqRes(
      {
        action: 'delete',
        websiteId: WEBSITE_ID,
        confirmSubdomain: 'sharedsite',
        explicitConfirmed: true,
      },
      makeFakeJwt(ADMIN_ID, 'aal2')
    );

    await handler(req, res);
    const out = getResult();

    assert.equal(out.statusCode, 200);
    assert.equal(deletedPaths.includes(sharedPath), false);
    assert.equal(deletedPaths.includes(externalBucketUrl), false);
    assert.equal(out.body.storePreserved, true);
    assert.equal(out.body.manualReviewRequired, true);
    assert.equal(out.body.finalVerification.fullyErased, false);
    assert.equal(out.body.finalErasureOutcome, 'MANUAL_REVIEW_REQUIRED');
    assert.equal(out.body.preservedReferencedAssetPaths.includes(sharedPath), true);
  });

  it('client one-click orchestrator drives bounded retry_storage_cleanup follow-up to COMPLETED and halts on 429 or MANUAL_REVIEW_REQUIRED', async () => {
    let calls = 0;
    const completed = await completeOneClickDeleteFollowUp({
      websiteId: WEBSITE_ID,
      delayMs: 0,
      initial: {
        success: true,
        message: 'Website deleted.',
        deletedStorageObjects: 4,
        storageCleanupStatus: 'partial_failed',
        failedStoragePaths: [`${OWNER_ID}/${WEBSITE_ID}/late.png`],
        manualReviewRequired: false,
      },
      retryCleanup: async () => {
        calls += 1;
        return {
          success: true,
          message: 'Completed.',
          cleanupStatus: 'completed',
          deletedStorageObjects: 1,
          failedStoragePaths: [],
          manualReviewRequired: false,
          manualReviewAssetPaths: [],
          finalErasureOutcome: 'COMPLETED',
        };
      },
    });
    assert.equal(calls, 1);
    assert.equal(completed.deletedStorageObjects, 5);
    assert.equal(completed.storageCleanupStatus, 'completed');
    assert.equal(completed.finalErasureOutcome, 'COMPLETED');

    // Stops immediately without retrying further if rate limited (HTTP 429)
    let rateLimitedCalls = 0;
    const stoppedOn429 = await completeOneClickDeleteFollowUp({
      websiteId: WEBSITE_ID,
      delayMs: 0,
      initial: {
        success: true,
        message: 'Website deleted.',
        deletedStorageObjects: 2,
        storageCleanupStatus: 'partial_failed',
        failedStoragePaths: [`${OWNER_ID}/${WEBSITE_ID}/pending.png`],
      },
      retryCleanup: async () => {
        rateLimitedCalls += 1;
        return {
          success: false,
          statusCode: 429,
          code: 'RATE_LIMITED',
          message: 'Too many requests',
        };
      },
    });
    assert.equal(rateLimitedCalls, 1);
    assert.equal(stoppedOn429.finalErasureOutcome, 'MANUAL_REVIEW_REQUIRED');

    // Stops immediately without extra calls if initial result already needs manual review
    let manualCalls = 0;
    const manualDone = await completeOneClickDeleteFollowUp({
      websiteId: WEBSITE_ID,
      delayMs: 0,
      initial: {
        success: true,
        message: 'Website deleted.',
        deletedStorageObjects: 1,
        storageCleanupStatus: 'manual_review_required',
        manualReviewRequired: true,
        manualReviewAssetPaths: [`${OWNER_ID}/other/shared.png`],
      },
      retryCleanup: async () => {
        manualCalls += 1;
        return { success: true, message: 'Should not run' };
      },
    });
    assert.equal(manualCalls, 0);
    assert.equal(manualDone.finalErasureOutcome, 'MANUAL_REVIEW_REQUIRED');
    assert.equal(
      resolveFinalErasureOutcome({ storageCleanupStatus: 'completed', manualReviewRequired: false }),
      'COMPLETED'
    );
    assert.equal(
      resolveFinalErasureOutcome({ storageCleanupStatus: 'manual_review_required' }),
      'MANUAL_REVIEW_REQUIRED'
    );
  });
});
