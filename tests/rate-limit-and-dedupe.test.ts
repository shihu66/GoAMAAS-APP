import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import type { IncomingMessage, ServerResponse } from 'node:http';

import {
  HttpStatusError,
  RateLimitCooldownError,
  clearAllCachedValues,
  clearAllCooldowns,
  coalesceInFlight,
  computeExponentialBackoffWithJitterMs,
  createDebouncedFocusVisibilityHandler,
  getCachedValue,
  getCooldownRemainingSec,
  getInFlightCountForTests,
  invalidateCacheByPrefix,
  parseRetryAfterSeconds,
  resetRequestCoordinatorForTests,
  retryWithBackoff,
  setCachedValue,
} from '../src/lib/requestCoordinator.ts';
import { callServerAdminWebsiteActionApi } from '../src/lib/supabase.ts';
import {
  clearAdminSessionVerificationCache,
  verifyServerAdminSession,
} from '../src/lib/adminSecurity.ts';
import adminHandler, {
  resetAdminActionRateLimitsForTests,
  resolveAdminActionRateScope,
} from '../api/admin-website-action.ts';
import pricingHandler, {
  resetPricingRateLimitsForTests,
} from '../api/verify-pricing.ts';
import publicBusinessHandler, {
  resetPublicBusinessActionRateLimitsForTests,
} from '../api/public-business-action.ts';

function makeFakeJwt(sub: string, aal: 'aal1' | 'aal2' = 'aal2'): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({ sub, aal })).toString('base64url');
  return `${header}.${payload}.sig`;
}

function createMockReqRes(options: {
  method?: string;
  body?: Record<string, unknown>;
  headers?: Record<string, string>;
  remoteAddress?: string;
  url?: string;
}) {
  const req = new EventEmitter() as IncomingMessage & { body?: Record<string, unknown> };
  req.method = options.method || 'POST';
  req.url = options.url || '/';
  req.headers = {
    'content-type': 'application/json',
    ...(options.headers || {}),
  };
  if (options.body !== undefined) {
    req.body = options.body;
  }
  req.socket = {
    remoteAddress: options.remoteAddress || '198.51.100.10',
  } as IncomingMessage['socket'];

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

describe('Platform Rate Limiting, Request Deduplication & Retry Coordination', () => {
  beforeEach(() => {
    resetRequestCoordinatorForTests();
    clearAdminSessionVerificationCache();
    resetAdminActionRateLimitsForTests();
    resetPricingRateLimitsForTests();
    resetPublicBusinessActionRateLimitsForTests();
  });

  afterEach(() => {
    resetRequestCoordinatorForTests();
    clearAdminSessionVerificationCache();
    resetAdminActionRateLimitsForTests();
    resetPricingRateLimitsForTests();
    resetPublicBusinessActionRateLimitsForTests();
  });

  it('deduplicates concurrent identical in-flight calls and releases lock after resolve/reject', async () => {
    let executionsA = 0;
    let executionsB = 0;

    const p1 = coalesceInFlight('jobs:all', async () => {
      executionsA += 1;
      await new Promise((r) => setTimeout(r, 15));
      return 'ok-a';
    });
    const p2 = coalesceInFlight('jobs:all', async () => {
      executionsA += 1;
      return 'should-not-run';
    });
    const p3 = coalesceInFlight('jobs:failed', async () => {
      executionsB += 1;
      return 'ok-b';
    });

    const [r1, r2, r3] = await Promise.all([p1, p2, p3]);
    assert.equal(r1, 'ok-a');
    assert.equal(r2, 'ok-a');
    assert.equal(r3, 'ok-b');
    assert.equal(executionsA, 1);
    assert.equal(executionsB, 1);
    assert.equal(getInFlightCountForTests(), 0);

    await assert.rejects(
      () =>
        coalesceInFlight('jobs:err', async () => {
          throw new Error('boom');
        }),
      /boom/
    );
    assert.equal(getInFlightCountForTests(), 0);

    // Next call after rejection runs fresh
    const recovered = await coalesceInFlight('jobs:err', async () => 'recovered');
    assert.equal(recovered, 'recovered');
  });

  it('caches short-lived responses cleanly and supports TTL expiry + prefix invalidation', () => {
    clearAllCachedValues();
    setCachedValue('admin-action:list_erasure_jobs:all:100', { ok: 1 }, 5000, 1000);
    setCachedValue('admin-action:get_erasure_diagnostics:site-1', { ok: 2 }, 5000, 1000);
    setCachedValue('other:key', { ok: 3 }, 5000, 1000);

    assert.deepEqual(
      getCachedValue('admin-action:list_erasure_jobs:all:100', 5999),
      { ok: 1 }
    );
    assert.equal(getCachedValue('admin-action:list_erasure_jobs:all:100', 6000), undefined);

    invalidateCacheByPrefix('admin-action:');
    assert.equal(getCachedValue('admin-action:get_erasure_diagnostics:site-1', 1500), undefined);
    assert.deepEqual(getCachedValue('other:key', 1500), { ok: 3 });
  });

  it('parses Retry-After numeric seconds and HTTP-date headers with bounds', () => {
    assert.equal(parseRetryAfterSeconds('12', 5), 12);
    assert.equal(parseRetryAfterSeconds(999, 5, 120), 120);
    assert.equal(parseRetryAfterSeconds('', 7), 7);
    assert.equal(parseRetryAfterSeconds('invalid-date', 7), 7);

    const nowMs = Date.UTC(2026, 11, 23, 0, 0, 0);
    const futureDate = new Date(nowMs + 19_000).toUTCString();
    assert.equal(parseRetryAfterSeconds(futureDate, 5, 120, nowMs), 19);
  });

  it('never retries permanent 4xx errors and bounds transient retries with jittered backoff', async () => {
    for (const status of [400, 401, 403, 404, 409, 413, 422]) {
      let attempts = 0;
      await assert.rejects(
        () =>
          retryWithBackoff(
            async () => {
              attempts += 1;
              throw new HttpStatusError(`HTTP ${status}`, status);
            },
            { maxRetries: 3, sleepFn: async () => {} }
          ),
        HttpStatusError
      );
      assert.equal(attempts, 1, `status ${status} must not be retried`);
    }

    const delays: number[] = [];
    let transientAttempts = 0;
    const okResult = await retryWithBackoff(
      async () => {
        transientAttempts += 1;
        if (transientAttempts <= 2) {
          throw new HttpStatusError('Service Unavailable', 503);
        }
        return 'ok';
      },
      {
        maxRetries: 3,
        baseDelayMs: 200,
        maxDelayMs: 2000,
        jitterRatio: 0.3,
        randomFn: () => 0.75,
        sleepFn: async (ms) => {
          delays.push(ms);
        },
      }
    );
    assert.equal(okResult, 'ok');
    assert.equal(transientAttempts, 3);
    assert.equal(delays.length, 2);
    assert.ok(delays[1] >= delays[0], 'exponential backoff delay should grow with attempt');

    const jitterLow = computeExponentialBackoffWithJitterMs({
      attempt: 1,
      baseDelayMs: 500,
      jitterRatio: 0.4,
      randomFn: () => 0,
    });
    const jitterHigh = computeExponentialBackoffWithJitterMs({
      attempt: 1,
      baseDelayMs: 500,
      jitterRatio: 0.4,
      randomFn: () => 1,
    });
    assert.ok(jitterHigh > jitterLow);
  });

  it('prevents infinite 429 retry loops and enforces per-bucket client cooldowns', async () => {
    clearAllCooldowns();
    let attempts = 0;
    await assert.rejects(
      () =>
        retryWithBackoff(
          async () => {
            attempts += 1;
            throw new HttpStatusError('Too Many Requests', 429, { retryAfterSec: 15 });
          },
          {
            bucket: 'api:admin-action:read',
            maxRetries: 3,
            retryOn429: false,
            sleepFn: async () => {},
          }
        ),
      (err: unknown) => err instanceof HttpStatusError && err.statusCode === 429
    );
    assert.equal(attempts, 1);
    assert.ok(getCooldownRemainingSec('api:admin-action:read') > 0);
    assert.equal(getCooldownRemainingSec('api:admin-action:reverify'), 0);

    // Immediate next call in the cooled-down bucket fails fast without hitting network
    let secondAttempts = 0;
    await assert.rejects(
      () =>
        retryWithBackoff(
          async () => {
            secondAttempts += 1;
            return 'should-not-run';
          },
          { bucket: 'api:admin-action:read' }
        ),
      RateLimitCooldownError
    );
    assert.equal(secondAttempts, 0);
  });

  it('debounces focus + visibilitychange bursts and suppresses hidden/offline callbacks', () => {
    let now = 10_000;
    let hidden = false;
    let offline = false;
    let calls = 0;

    const handler = createDebouncedFocusVisibilityHandler(
      () => {
        calls += 1;
      },
      {
        minIntervalMs: 4000,
        nowFn: () => now,
        isHiddenFn: () => hidden,
        isOfflineFn: () => offline,
      }
    );

    // Simultaneous focus + visibilitychange within same tick -> 1 execution
    assert.equal(handler(), true);
    now += 50;
    assert.equal(handler(), false);
    assert.equal(calls, 1);

    // Hidden tab suppressed even after interval
    now += 5000;
    hidden = true;
    assert.equal(handler(), false);
    assert.equal(calls, 1);

    // Offline suppressed
    hidden = false;
    offline = true;
    assert.equal(handler(), false);
    assert.equal(calls, 1);

    // Visible + online after interval -> fires cleanly
    offline = false;
    assert.equal(handler(), true);
    assert.equal(calls, 2);
  });

  it('coalesces concurrent admin erasure reads, caches responses, isolates 429 cooldowns by scope, and invalidates on reverify', async () => {
    const origFetch = globalThis.fetch;
    let listFetchCount = 0;
    let diagFetchCount = 0;
    let reverifyFetchCount = 0;
    let return429ForReverify = false;

    globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
      const parsed = JSON.parse(String(init?.body || '{}')) as { action?: string };
      if (parsed.action === 'list_erasure_jobs') {
        listFetchCount += 1;
        await new Promise((r) => setTimeout(r, 15));
        return new Response(
          JSON.stringify({
            success: true,
            jobs: [{ id: 'j1', websiteId: 'site-1', cleanupStatus: 'manual_review_required' }],
            schemaAudit: { uninventoriedTables: [], uninventoriedCount: 0 },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      if (parsed.action === 'get_erasure_diagnostics') {
        diagFetchCount += 1;
        return new Response(
          JSON.stringify({
            success: true,
            websiteId: 'site-1',
            job: null,
            objects: [],
            blockingReferences: [],
            schemaAudit: { uninventoriedTables: [], uninventoriedCount: 0 },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      if (parsed.action === 'reverify_erasure_job') {
        reverifyFetchCount += 1;
        if (return429ForReverify) {
          return new Response(
            JSON.stringify({
              error: 'Rate limit exceeded',
              code: 'RATE_LIMITED',
              retryAfterSec: 12,
            }),
            {
              status: 429,
              headers: { 'content-type': 'application/json', 'retry-after': '12' },
            }
          );
        }
        return new Response(
          JSON.stringify({
            success: true,
            websiteId: 'site-1',
            reverifiedPaths: [],
            stillBlocked: [],
            message: 'Reverified cleanly.',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify({ error: 'unexpected' }), {
        status: 500,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof fetch;

    try {
      // Concurrent identical list_erasure_jobs coalesce into 1 fetch
      const [a, b, c] = await Promise.all([
        callServerAdminWebsiteActionApi(
          { action: 'list_erasure_jobs', statusFilter: 'all', limit: 100 },
          { accessTokenOverride: 'jwt-1' }
        ),
        callServerAdminWebsiteActionApi(
          { action: 'list_erasure_jobs', statusFilter: 'all', limit: 100 },
          { accessTokenOverride: 'jwt-1' }
        ),
        callServerAdminWebsiteActionApi(
          { action: 'list_erasure_jobs', statusFilter: 'all', limit: 100 },
          { accessTokenOverride: 'jwt-1' }
        ),
      ]);
      assert.equal(a.success, true);
      assert.equal(b.success, true);
      assert.equal(c.success, true);
      assert.equal(listFetchCount, 1);

      // Repeat call uses cache; forceRefresh bypasses cache
      await callServerAdminWebsiteActionApi(
        { action: 'list_erasure_jobs', statusFilter: 'all', limit: 100 },
        { accessTokenOverride: 'jwt-1' }
      );
      assert.equal(listFetchCount, 1);

      await callServerAdminWebsiteActionApi(
        { action: 'list_erasure_jobs', statusFilter: 'all', limit: 100 },
        { accessTokenOverride: 'jwt-1', forceRefresh: true }
      );
      assert.equal(listFetchCount, 2);

      // Diagnostics fetched on demand + cached briefly
      await callServerAdminWebsiteActionApi(
        { action: 'get_erasure_diagnostics', websiteId: 'site-1' },
        { accessTokenOverride: 'jwt-1' }
      );
      await callServerAdminWebsiteActionApi(
        { action: 'get_erasure_diagnostics', websiteId: 'site-1' },
        { accessTokenOverride: 'jwt-1' }
      );
      assert.equal(diagFetchCount, 1);

      // 429 on reverify sets reverify cooldown ONLY (never retried, does not block reads)
      return429ForReverify = true;
      const rev429 = await callServerAdminWebsiteActionApi(
        { action: 'reverify_erasure_job', websiteId: 'site-1' },
        { accessTokenOverride: 'jwt-1' }
      );
      assert.equal(rev429.success, false);
      assert.equal(rev429.statusCode, 429);
      assert.equal(rev429.retryAfterSec, 12);
      assert.equal(reverifyFetchCount, 1);

      // Immediate second reverify fails fast from cooldown without hitting fetch
      const revBlocked = await callServerAdminWebsiteActionApi(
        { action: 'reverify_erasure_job', websiteId: 'site-1' },
        { accessTokenOverride: 'jwt-1' }
      );
      assert.equal(revBlocked.statusCode, 429);
      assert.equal(reverifyFetchCount, 1);

      // Read bucket remains unaffected by reverify 429
      const readStillAllowed = await callServerAdminWebsiteActionApi(
        { action: 'list_erasure_jobs', statusFilter: 'all', limit: 100 },
        { accessTokenOverride: 'jwt-1', forceRefresh: true }
      );
      assert.equal(readStillAllowed.success, true);
      assert.equal(listFetchCount, 3);

      // Clearing cooldown and running reverify succeeds & invalidates read caches
      clearAllCooldowns();
      return429ForReverify = false;
      const revOk = await callServerAdminWebsiteActionApi(
        { action: 'reverify_erasure_job', websiteId: 'site-1' },
        { accessTokenOverride: 'jwt-1' }
      );
      assert.equal(revOk.success, true);

      await callServerAdminWebsiteActionApi(
        { action: 'list_erasure_jobs', statusFilter: 'all', limit: 100 },
        { accessTokenOverride: 'jwt-1' }
      );
      assert.equal(listFetchCount, 4, 'mutation must invalidate read cache');
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('preserves fail-closed verifyServerAdminSession & forceFresh revalidation before destructive actions', async () => {
    const unconfigured = await verifyServerAdminSession();
    assert.equal(unconfigured.status, 'unconfigured');

    const adminSecuritySource = fs.readFileSync(
      path.resolve('src/lib/adminSecurity.ts'),
      'utf8'
    );
    assert.match(
      adminSecuritySource,
      /verifyServerAdminSession\(undefined,\s*\{\s*forceFresh:\s*true\s*\}\)/
    );
  });

  it('scopes backend /api/admin-website-action rate limits by user + operation without cross-bucket collisions', async () => {
    assert.deepEqual(resolveAdminActionRateScope('list_erasure_jobs'), {
      bucket: 'read',
      maxReq: 90,
    });
    assert.deepEqual(resolveAdminActionRateScope('get_erasure_diagnostics'), {
      bucket: 'diagnostics',
      maxReq: 60,
    });
    assert.deepEqual(resolveAdminActionRateScope('reverify_erasure_job'), {
      bucket: 'reverify',
      maxReq: 25,
    });

    const origFetch = globalThis.fetch;
    const origEnv = { ...process.env };
    process.env.VITE_SUPABASE_URL = 'https://example.supabase.co';
    process.env.VITE_SUPABASE_ANON_KEY = 'anon-key';
    process.env.SUPABASE_URL = 'https://example.supabase.co';
    process.env.SUPABASE_ANON_KEY = 'anon-key';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-key';
    delete process.env.UPSTASH_REDIS_REST_URL;
    delete process.env.UPSTASH_REDIS_REST_TOKEN;

    const adminId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const targetSite = '11111111-1111-4111-8111-111111111111';

    globalThis.fetch = (async (url: unknown) => {
      const u = String(url);
      if (u.includes('/auth/v1/user')) {
        return new Response(
          JSON.stringify({
            id: adminId,
            email: 'official.amaas.dev@gmail.com',
            email_confirmed_at: '2026-01-01T00:00:00Z',
            factors: [{ factor_type: 'totp', status: 'verified' }],
          }),
          { status: 200 }
        );
      }
      if (u.includes('/rest/v1/profiles')) {
        return new Response(
          JSON.stringify([
            {
              id: adminId,
              email: 'official.amaas.dev@gmail.com',
              role: 'admin',
              full_name: 'Admin',
            },
          ]),
          { status: 200 }
        );
      }
      if (u.includes('/rest/v1/rpc/admin_list_website_erasure_jobs')) {
        return new Response(
          JSON.stringify({
            success: true,
            jobs: [],
            schemaAudit: { uninventoriedTables: [], hasUninventoriedTables: false },
          }),
          { status: 200 }
        );
      }
      if (u.includes('/storage/v1/bucket')) {
        return new Response(JSON.stringify([{ id: 'website-assets', name: 'website-assets' }]), {
          status: 200,
        });
      }
      if (u.includes('/rest/v1/rpc/admin_reverify_website_erasure_paths')) {
        return new Response(
          JSON.stringify({
            success: true,
            reverifiedPaths: [],
            stillBlocked: [],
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
              id: '71111111-1111-4111-8111-111111111111',
              websiteId: targetSite,
              cleanupStatus: 'completed',
              deletedObjectPaths: [],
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
      return new Response(JSON.stringify({ error: `Unexpected ${u}` }), { status: 500 });
    }) as typeof fetch;

    try {
      const jwt = makeFakeJwt(adminId, 'aal2');

      // Exhaust read bucket (90/60s); 91st list_erasure_jobs must return 429 + Retry-After
      for (let i = 0; i < 90; i++) {
        const call = createMockReqRes({
          body: { action: 'list_erasure_jobs', statusFilter: 'all', limit: 20 },
          headers: { authorization: `Bearer ${jwt}` },
        });
        await adminHandler(call.req, call.res);
        assert.equal(call.getResult().statusCode, 200);
      }

      const overRead = createMockReqRes({
        body: { action: 'list_erasure_jobs', statusFilter: 'all', limit: 20 },
        headers: { authorization: `Bearer ${jwt}` },
      });
      await adminHandler(overRead.req, overRead.res);
      const overReadOut = overRead.getResult();
      assert.equal(overReadOut.statusCode, 429);
      assert.ok(Number(overReadOut.headers['retry-after']) >= 1);
      assert.ok(Number(overReadOut.body.retryAfterSec) >= 1);

      // Reverify bucket for same admin remains unaffected (isolated by operation scope)
      const reverifyCall = createMockReqRes({
        body: { action: 'reverify_erasure_job', websiteId: targetSite, autoRetryCleanup: false },
        headers: { authorization: `Bearer ${jwt}` },
      });
      await adminHandler(reverifyCall.req, reverifyCall.res);
      assert.equal(reverifyCall.getResult().statusCode, 200);
    } finally {
      globalThis.fetch = origFetch;
      process.env = origEnv;
    }
  });

  it('scopes backend /api/verify-pricing and /api/public-business-action buckets cleanly and returns Retry-After', async () => {
    const origEnv = { ...process.env };
    const origFetch = globalThis.fetch;
    process.env.VITE_SUPABASE_URL = 'https://example.supabase.co';
    process.env.VITE_SUPABASE_ANON_KEY = 'anon-key';
    process.env.SUPABASE_URL = 'https://example.supabase.co';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-key';
    delete process.env.UPSTASH_REDIS_REST_URL;
    delete process.env.UPSTASH_REDIS_REST_TOKEN;

    globalThis.fetch = (async (url: unknown) => {
      const u = String(url);
      if (u.includes('/rest/v1/service_pricing_catalog')) {
        return new Response(
          JSON.stringify([
            {
              service_type: 'website_subscription',
              service_code: 'website_lite',
              service_name: 'Website Lite',
              price_bdt: 1500,
              is_active: true,
            },
          ]),
          { status: 200 }
        );
      }
      if (u.includes('/rest/v1/subscribed_websites')) {
        return new Response(
          JSON.stringify([{ id: 's1', subdomain: 'alpha', is_published: true }]),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify([]), { status: 200 });
    }) as typeof fetch;

    try {
      // /api/verify-pricing: GET catalog budget (45) does not consume POST verification budget (30)
      for (let i = 0; i < 45; i++) {
        const call = createMockReqRes({
          method: 'GET',
          remoteAddress: '198.51.100.77',
          headers: { authorization: 'Bearer test-jwt' },
        });
        await pricingHandler(call.req, call.res);
        assert.notEqual(call.getResult().statusCode, 429);
      }

      const overGet = createMockReqRes({
        method: 'GET',
        remoteAddress: '198.51.100.77',
        headers: { authorization: 'Bearer test-jwt' },
      });
      await pricingHandler(overGet.req, overGet.res);
      assert.equal(overGet.getResult().statusCode, 429);
      assert.ok(Number(overGet.getResult().headers['retry-after']) >= 1);

      const postPricing = createMockReqRes({
        method: 'POST',
        remoteAddress: '198.51.100.77',
        headers: { authorization: 'Bearer test-jwt' },
        body: { serviceType: 'website_subscription', serviceId: 'website_lite' },
      });
      await pricingHandler(postPricing.req, postPricing.res);
      assert.notEqual(postPricing.getResult().statusCode, 429);

      // /api/public-business-action: 20/60s per ip+subdomain+recordType
      for (let i = 0; i < 20; i++) {
          const call = createMockReqRes({
            method: 'POST',
            remoteAddress: '198.51.100.88',
            body: {
              subdomain: 'alpha',
              recordType: 'appointment',
              payload: {},
            },
          });
          await publicBusinessHandler(call.req, call.res);
          // Body fails field validation (400), while rate limit is consumed cleanly per bucket
          assert.notEqual(call.getResult().statusCode, 429);
        }

        const limitedAlpha = createMockReqRes({
          method: 'POST',
          remoteAddress: '198.51.100.88',
          body: {
            subdomain: 'alpha',
            recordType: 'appointment',
            payload: {},
          },
        });
        await publicBusinessHandler(limitedAlpha.req, limitedAlpha.res);
        assert.equal(limitedAlpha.getResult().statusCode, 429);
        assert.ok(Number(limitedAlpha.getResult().headers['retry-after']) >= 1);
        assert.ok(Number(limitedAlpha.getResult().body.retryAfterSec) >= 1);

        // Different tenant subdomain keeps independent rate limit budget
        const betaCall = createMockReqRes({
          method: 'POST',
          remoteAddress: '198.51.100.88',
          body: {
            subdomain: 'beta',
            recordType: 'appointment',
            payload: {},
          },
        });
        await publicBusinessHandler(betaCall.req, betaCall.res);
        assert.notEqual(betaCall.getResult().statusCode, 429);
    } finally {
      globalThis.fetch = origFetch;
      process.env = origEnv;
    }
  });
});
