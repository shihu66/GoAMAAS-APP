import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import type { IncomingMessage, ServerResponse } from 'node:http';

import handler, { collectJsonbAssetPaths } from '../api/admin-website-action.ts';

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

function authAndProfileResponse(u: string): Response | null {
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
    return new Response(JSON.stringify([{ id: OWNER_ID, avatar_url: null }]), { status: 200 });
  }
  return null;
}

describe('Generic Blog Asset Ownership & Erasure Resolution', () => {
  it('extracts direct cover URLs, multiple inline HTML/Markdown blog images, and non-canonical buckets from JSONB config without corrupting paths', () => {
    const coverPath = `${OWNER_ID}/${WEBSITE_ID}/blog/cover.png`;
    const inlineOne = `${OWNER_ID}/${WEBSITE_ID}/blog/inline-1.webp`;
    const inlineTwo = `${OWNER_ID}/${EXCLUSIVE_STORE_ID}/blog/inline-2.jpg`;
    const excerptRel = `${OWNER_ID}/${WEBSITE_ID}/blog/excerpt-thumb.png`;
    const otherBucket = `${SUPABASE_URL}/storage/v1/object/public/private-docs/internal.pdf`;

    const targets = new Set<string>();
    const uncertain = new Set<string>();

    collectJsonbAssetPaths(
      {
        blogConfig: {
          coverImageUrl: `${SUPABASE_URL}/storage/v1/object/public/website-assets/${coverPath}?v=2`,
        },
        blogPosts: [
          {
            title: 'Launch Story',
            content: `<p>Intro <img src="${SUPABASE_URL}/storage/v1/object/public/website-assets/${inlineOne}" alt="one" /></p>\n![two](${SUPABASE_URL}/storage/v1/object/sign/website-assets/${inlineTwo}?token=abc)\n<a href="${otherBucket}">PDF</a>`,
            excerpt: `Preview: website-assets/${excerptRel}.`,
          },
        ],
      },
      targets,
      uncertain
    );

    assert.equal(targets.has(coverPath), true);
    assert.equal(targets.has(inlineOne), true);
    assert.equal(targets.has(inlineTwo), true);
    assert.equal(targets.has(excerptRel), true);
    assert.equal(targets.size, 4);
    assert.equal(uncertain.has(otherBucket), true);
    assert.equal(
      Array.from(targets).some((p) => p.includes('"') || p.includes('<') || p.includes(' ')),
      false
    );
  });

  it('reconciles and deletes exclusive website-scoped and pre-creation exclusive-store blog assets through the 6-state tokenized workflow', async () => {
    setTestSupabaseEnv();
    const siteBlogCover = `${OWNER_ID}/${WEBSITE_ID}/blog/site-cover.png`;
    const siteInlineBlog = `${OWNER_ID}/${WEBSITE_ID}/blog/inline-diagram.png`;
    const storeBlogCover = `${OWNER_ID}/${EXCLUSIVE_STORE_ID}/blog/onboarding-cover.png`;

    const deletedPathsFromStorage: string[] = [];
    let verifyTokenCalls = 0;

    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const u = String(url);
      const authResp = authAndProfileResponse(u);
      if (authResp) return authResp;

      if (u.includes('/rest/v1/subscribed_websites')) {
        return new Response(
          JSON.stringify([
            {
              id: WEBSITE_ID,
              user_id: OWNER_ID,
              store_id: EXCLUSIVE_STORE_ID,
              business_name: 'Blog Store',
              subdomain: 'blogstore',
              full_domain: 'blogstore.amaas.xyz',
              status: 'active',
              deployment_status: 'published',
              payment_status: 'paid',
              config: {
                blogConfig: {
                  coverImageUrl: `${SUPABASE_URL}/storage/v1/object/public/website-assets/${storeBlogCover}`,
                },
                blogPosts: [
                  {
                    id: 'cfg-post-1',
                    coverImageUrl: `${SUPABASE_URL}/storage/v1/object/public/website-assets/${siteBlogCover}`,
                    content: `<p><img src="${SUPABASE_URL}/storage/v1/object/public/website-assets/${siteInlineBlog}" alt="diagram" /></p>`,
                  },
                ],
              },
            },
          ]),
          { status: 200 }
        );
      }
      if (u.includes('/rest/v1/website_blog_posts')) {
        if (u.includes(`website_id=eq.${WEBSITE_ID}`)) {
          return new Response(
            JSON.stringify([
              {
                id: 'bp-target',
                website_id: WEBSITE_ID,
                cover_image_url: `${SUPABASE_URL}/storage/v1/object/public/website-assets/${storeBlogCover}`,
                content: `<img src="${SUPABASE_URL}/storage/v1/object/public/website-assets/${siteInlineBlog}" />`,
                excerpt: '',
              },
            ]),
            { status: 200 }
          );
        }
        return new Response(JSON.stringify([]), { status: 200 });
      }
      if (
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
            deletedStoreId: EXCLUSIVE_STORE_ID,
            preservedStoreId: null,
            isSharedStore: false,
            storePreserved: false,
            storePreservationReasons: [],
            deletedProductIds: [],
            preservedSharedProductIds: [],
            deletedProductImageUrls: [],
            cleanupObjectPaths: [siteBlogCover, siteInlineBlog, storeBlogCover],
            preservedReferencedObjectPaths: [],
            manualReviewObjectPaths: [],
            manualReviewRequired: false,
            ownerUserId: OWNER_ID,
            storageCleanupJobId: JOB_ID,
            deletedCounts: { blogPosts: 1 },
            auditLogId: 'audit-blog-excl',
            schemaAudit: { uninventoriedTables: [], uninventoriedCount: 0 },
          }),
          { status: 200 }
        );
      }
      if (u.includes('/storage/v1/object/list/website-assets')) {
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
            safeToDeletePaths: candidates,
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
        const body = init?.body ? JSON.parse(String(init.body)) : {};
        const prefixes = (body.prefixes || []) as string[];
        deletedPathsFromStorage.push(...prefixes);
        return new Response(JSON.stringify(prefixes.map((name) => ({ name }))), { status: 200 });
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
        confirmSubdomain: 'blogstore',
        explicitConfirmed: true,
      },
      makeFakeJwt(ADMIN_ID, 'aal2')
    );

    await handler(req, res);
    const out = getResult();

    assert.equal(out.statusCode, 200);
    assert.equal(out.body.storageCleanupStatus, 'completed');
    assert.equal(out.body.manualReviewRequired, false);
    assert.deepEqual(out.body.manualReviewAssetPaths, []);
    assert.equal(out.body.deletedStorageObjects, 3);
    assert.equal(out.body.finalErasureOutcome, 'COMPLETED');
    assert.equal(verifyTokenCalls >= 2, true);
    assert.equal(deletedPathsFromStorage.includes(siteBlogCover), true);
    assert.equal(deletedPathsFromStorage.includes(siteInlineBlog), true);
    assert.equal(deletedPathsFromStorage.includes(storeBlogCover), true);
  });

  it('preserves shared blog assets referenced by surviving sibling sites and orphaned website_id=NULL blog rows', async () => {
    setTestSupabaseEnv();
    const sharedSiblingCover = `${OWNER_ID}/${WEBSITE_ID}/blog/shared-sibling.png`;
    const sharedOrphanInline = `${OWNER_ID}/${WEBSITE_ID}/blog/shared-orphan-inline.jpg`;
    const exclusiveCover = `${OWNER_ID}/${WEBSITE_ID}/blog/only-mine.png`;

    const deletedPathsFromStorage: string[] = [];
    let survivingBlogQuerySawNullFilter = false;

    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const u = String(url);
      const authResp = authAndProfileResponse(u);
      if (authResp) return authResp;

      if (u.includes('/rest/v1/subscribed_websites')) {
        const target = {
          id: WEBSITE_ID,
          user_id: OWNER_ID,
          store_id: PRESERVED_STORE_ID,
          business_name: 'Shared Blog A',
          subdomain: 'sharedbloga',
          full_domain: 'sharedbloga.amaas.xyz',
          status: 'active',
          deployment_status: 'published',
          payment_status: 'paid',
          config: {
            blogConfig: { coverImageUrl: `${SUPABASE_URL}/storage/v1/object/public/website-assets/${exclusiveCover}` },
            blogPosts: [
              {
                content: `<img src="${SUPABASE_URL}/storage/v1/object/public/website-assets/${sharedSiblingCover}" /> <img src="${SUPABASE_URL}/storage/v1/object/public/website-assets/${sharedOrphanInline}" />`,
              },
            ],
          },
        };
        const sibling = {
          id: SIBLING_SITE_ID,
          user_id: OWNER_ID,
          store_id: PRESERVED_STORE_ID,
          config: {},
        };
        return new Response(
          JSON.stringify(u.includes(`id=eq.${WEBSITE_ID}`) ? [target] : [target, sibling]),
          { status: 200 }
        );
      }
      if (u.includes('/rest/v1/website_blog_posts')) {
        if (u.includes(`website_id=eq.${WEBSITE_ID}`)) {
          return new Response(JSON.stringify([]), { status: 200 });
        }
        if (u.includes('website_id.is.null') || u.includes('website_id=is.null')) {
          survivingBlogQuerySawNullFilter = true;
          return new Response(
            JSON.stringify([
              {
                id: 'bp-sibling',
                website_id: SIBLING_SITE_ID,
                cover_image_url: `${SUPABASE_URL}/storage/v1/object/public/website-assets/${sharedSiblingCover}`,
                content: '',
                excerpt: '',
              },
              {
                id: 'bp-orphan',
                website_id: null,
                cover_image_url: null,
                content: `<p>Kept: <img src="${SUPABASE_URL}/storage/v1/object/public/website-assets/${sharedOrphanInline}" /></p>`,
                excerpt: '',
              },
            ]),
            { status: 200 }
          );
        }
        return new Response(JSON.stringify([]), { status: 200 });
      }
      if (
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
            cleanupObjectPaths: [exclusiveCover],
            preservedReferencedObjectPaths: [sharedSiblingCover, sharedOrphanInline],
            manualReviewObjectPaths: [],
            manualReviewRequired: false,
            ownerUserId: OWNER_ID,
            storageCleanupJobId: JOB_ID,
            deletedCounts: {},
            auditLogId: 'audit-blog-shared',
            schemaAudit: { uninventoriedTables: [], uninventoriedCount: 0 },
          }),
          { status: 200 }
        );
      }
      if (u.includes('/storage/v1/object/list/website-assets')) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      if (u.includes('/rest/v1/rpc/admin_verify_storage_paths_for_deletion')) {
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
            safeToDeletePaths: candidates.filter((p) => p === exclusiveCover),
            referencedPaths: candidates.filter((p) => p !== exclusiveCover),
            abortedPaths: [],
            manualReviewPaths: [],
            staleRejectedPaths: [],
            alreadyDeletedPaths: [],
          }),
          { status: 200 }
        );
      }
      if (u.includes('/storage/v1/object/website-assets') && init?.method === 'DELETE') {
        const body = init?.body ? JSON.parse(String(init.body)) : {};
        const prefixes = (body.prefixes || []) as string[];
        deletedPathsFromStorage.push(...prefixes);
        return new Response(JSON.stringify(prefixes.map((name) => ({ name }))), { status: 200 });
      }
      if (u.includes('/rest/v1/rpc/admin_record_website_storage_cleanup_result')) {
        const body = init?.body ? JSON.parse(String(init.body)) : {};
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
        confirmSubdomain: 'sharedbloga',
        explicitConfirmed: true,
      },
      makeFakeJwt(ADMIN_ID, 'aal2')
    );

    await handler(req, res);
    const out = getResult();

    assert.equal(out.statusCode, 200);
    assert.equal(survivingBlogQuerySawNullFilter, true);
    assert.equal(deletedPathsFromStorage.includes(exclusiveCover), true);
    assert.equal(deletedPathsFromStorage.includes(sharedSiblingCover), false);
    assert.equal(deletedPathsFromStorage.includes(sharedOrphanInline), false);
    assert.equal(out.body.preservedReferencedAssetPaths.includes(sharedSiblingCover), true);
    assert.equal(out.body.preservedReferencedAssetPaths.includes(sharedOrphanInline), true);
    assert.equal(out.body.finalErasureOutcome, 'COMPLETED');
  });

  it('fails closed on ambiguous preserved-store and cross-website blog assets and surfaces exact unresolved reasons', async () => {
    setTestSupabaseEnv();
    const preservedStoreBlogPath = `${OWNER_ID}/${PRESERVED_STORE_ID}/blog/precreated-cover.png`;
    const otherWebsiteBlogPath = `${OWNER_ID}/${SIBLING_SITE_ID}/blog/foreign-cover.png`;
    const deletedPathsFromStorage: string[] = [];

    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const u = String(url);
      const authResp = authAndProfileResponse(u);
      if (authResp) return authResp;

      if (u.includes('/rest/v1/subscribed_websites')) {
        return new Response(
          JSON.stringify([
            {
              id: WEBSITE_ID,
              user_id: OWNER_ID,
              store_id: PRESERVED_STORE_ID,
              business_name: 'Ambiguous Blog Site',
              subdomain: 'ambigblog',
              full_domain: 'ambigblog.amaas.xyz',
              status: 'active',
              deployment_status: 'published',
              payment_status: 'paid',
              config: {
                blogConfig: {
                  coverImageUrl: `${SUPABASE_URL}/storage/v1/object/public/website-assets/${preservedStoreBlogPath}`,
                },
                blogPosts: [
                  {
                    coverImageUrl: `${SUPABASE_URL}/storage/v1/object/public/website-assets/${otherWebsiteBlogPath}`,
                  },
                ],
              },
            },
          ]),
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
            isSharedStore: false,
            storePreserved: true,
            storePreservationReasons: ['merchant_dashboard_onboarded_store'],
            deletedProductIds: [],
            preservedSharedProductIds: [],
            deletedProductImageUrls: [],
            // Intentionally include preservedStoreBlogPath to verify API fail-closed guard
            cleanupObjectPaths: [preservedStoreBlogPath],
            preservedReferencedObjectPaths: [],
            manualReviewObjectPaths: [preservedStoreBlogPath, otherWebsiteBlogPath],
            manualReviewRequired: true,
            ownerUserId: OWNER_ID,
            storageCleanupJobId: JOB_ID,
            deletedCounts: {},
            auditLogId: 'audit-blog-ambig',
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
        deletedPathsFromStorage.push(...((body.prefixes || []) as string[]));
        return new Response('[]', { status: 200 });
      }
      if (u.includes('/rest/v1/rpc/admin_record_website_storage_cleanup_result')) {
        return new Response(
          JSON.stringify({
            success: true,
            cleanupStatus: 'manual_review_required',
            deletedObjectsCount: 0,
            manualReviewRequired: true,
            manualReviewPaths: [preservedStoreBlogPath, otherWebsiteBlogPath],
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
                objectPath: preservedStoreBlogPath,
                code: 'OWNERSHIP_NOT_PROVEN',
                reason:
                  'Object resides under a preserved store directory and cannot be proven exclusive automatically.',
              },
              {
                objectPath: otherWebsiteBlogPath,
                code: 'OWNERSHIP_NOT_PROVEN',
                reason:
                  'Object path prefix does not match deleted website ID or an exclusively deleted store.',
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
              isSharedStore: false,
              storePreserved: true,
              subdomain: 'ambigblog',
              cleanupStatus: 'manual_review_required',
              deletedObjectsCount: 0,
              deletedObjectPaths: [],
              failedObjectPaths: [],
              manualReviewPaths: [preservedStoreBlogPath, otherWebsiteBlogPath],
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
        confirmSubdomain: 'ambigblog',
        explicitConfirmed: true,
      },
      makeFakeJwt(ADMIN_ID, 'aal2')
    );

    await handler(req, res);
    const out = getResult();

    assert.equal(out.statusCode, 200);
    assert.deepEqual(deletedPathsFromStorage, []);
    assert.equal(out.body.manualReviewRequired, true);
    assert.equal(out.body.finalVerification.fullyErased, false);
    assert.equal(out.body.finalErasureOutcome, 'MANUAL_REVIEW_REQUIRED');
    assert.equal(out.body.manualReviewAssetPaths.includes(preservedStoreBlogPath), true);
    assert.equal(out.body.manualReviewAssetPaths.includes(otherWebsiteBlogPath), true);
    assert.equal(Array.isArray(out.body.manualReviewDiagnostics), true);
    assert.equal(out.body.manualReviewDiagnostics.length, 2);
    assert.equal(out.body.manualReviewDiagnostics[0].code, 'OWNERSHIP_NOT_PROVEN');
    assert.match(out.body.manualReviewDiagnostics[0].reason, /preserved store directory/i);
  });
});
