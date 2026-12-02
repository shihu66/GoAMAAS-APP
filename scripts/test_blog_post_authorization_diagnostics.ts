import assert from 'node:assert/strict';
import type { WebsiteBlogPostDraftInput } from '../src/types';

const AUTH_USER_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_USER_ID = '22222222-2222-4222-8222-222222222222';
const STORE_ID = '33333333-3333-4333-8333-333333333333';
const WEBSITE_ID = '44444444-4444-4444-8444-444444444444';

function makeMockJwt(userId: string): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(
    JSON.stringify({
      sub: userId,
      aud: 'authenticated',
      role: 'authenticated',
      exp: Math.floor(Date.now() / 1000) + 3600,
    })
  ).toString('base64url');
  const sig = Buffer.from('mock-signature-12345678').toString('base64url');
  return `${header}.${payload}.${sig}`;
}

interface DbState {
  currentAuthUser: { id: string; email: string } | null;
  websites: Record<
    string,
    {
      id: string;
      user_id?: string | null;
      store_id?: string | null;
      status?: string;
      payment_status?: string;
      deployment_status?: string;
    }
  >;
  stores: Record<string, { id: string; owner_id?: string | null }>;
  storeMembers: Array<{ store_id: string; user_id: string; status: string }>;
  createdPosts: Array<any>;
  failStoresQuery?: boolean;
}

function setupMockFetch(state: DbState) {
  return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = String(input);

    // Auth session check
    if (url.includes('/auth/v1/user')) {
      if (!state.currentAuthUser) {
        return new Response(JSON.stringify({ message: 'Auth session missing' }), {
          status: 401,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(
        JSON.stringify({
          id: state.currentAuthUser.id,
          email: state.currentAuthUser.email,
          aud: 'authenticated',
          role: 'authenticated',
          app_metadata: {},
          user_metadata: {},
          created_at: new Date().toISOString(),
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }

    if (url.includes('/auth/v1/token')) {
      if (!state.currentAuthUser) {
        return new Response(JSON.stringify({ message: 'Invalid refresh token' }), {
          status: 400,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(
        JSON.stringify({
          access_token: makeMockJwt(state.currentAuthUser.id),
          token_type: 'bearer',
          expires_in: 3600,
          refresh_token: 'mock-refresh-token',
          user: state.currentAuthUser,
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }

    // Subscribed websites query
    if (url.includes('/rest/v1/subscribed_websites')) {
      const match = url.match(/id=eq\.([a-f0-9-]+)/i);
      const id = match ? match[1] : '';
      const site = state.websites[id];
      if (!site) {
        return new Response(JSON.stringify([]), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(JSON.stringify([site]), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }

    // Stores query
    if (url.includes('/rest/v1/stores')) {
      if (state.failStoresQuery) {
        return new Response(JSON.stringify({ code: 'PGRST500', message: 'Simulated stores query error' }), {
          status: 500,
          headers: { 'content-type': 'application/json' },
        });
      }
      const match = url.match(/id=eq\.([a-f0-9-]+)/i);
      const id = match ? match[1] : '';
      const store = state.stores[id];
      if (!store) {
        return new Response(JSON.stringify([]), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(JSON.stringify([store]), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }

    // Store members query
    if (url.includes('/rest/v1/store_members')) {
      const matchStore = url.match(/store_id=eq\.([a-f0-9-]+)/i);
      const matchUser = url.match(/user_id=eq\.([a-f0-9-]+)/i);
      const storeId = matchStore ? matchStore[1] : '';
      const userId = matchUser ? matchUser[1] : '';
      const members = state.storeMembers.filter(
        (m) => m.store_id === storeId && m.user_id === userId && m.status === 'active'
      );
      return new Response(JSON.stringify(members), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }

    // Website blog posts insert
    if (url.includes('/rest/v1/website_blog_posts')) {
      const body = init?.body ? JSON.parse(String(init.body)) : {};
      const newPost = {
        id: 'post-new-1',
        ...body,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };
      state.createdPosts.push(newPost);
      return new Response(JSON.stringify(newPost), {
        status: 201,
        headers: { 'content-type': 'application/json' },
      });
    }

    return new Response(JSON.stringify([]), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };
}

async function runTests(): Promise<void> {
  console.log('=== BLOG POST AUTHORIZATION & DIAGNOSTICS REGRESSION SUITE ===');

  process.env.VITE_SUPABASE_URL = 'https://mockproject123.supabase.co';
  process.env.VITE_SUPABASE_ANON_KEY = 'mockanonkey123';
  const { supabase, createWebsiteBlogPostInDb } = await import('../src/lib/supabase');

  const origFetch = globalThis.fetch;
  const loggedDiagnostics: any[] = [];
  const origWarn = console.warn;
  console.warn = (...args: any[]) => {
    if (args[0] === '[GoAMAAS Blog Authorization Diagnostic]') {
      loggedDiagnostics.push(args[1]);
    }
    origWarn(...args);
  };

  try {
    const inputPayload: WebsiteBlogPostDraftInput = {
      websiteId: WEBSITE_ID,
      title: 'Exciting Launch Story',
      slug: 'exciting-launch-story',
      content: 'We are thrilled to announce our brand new collection.',
      status: 'published',
      category: 'Announcements',
    };

    // 1. Direct website owner succeeds
    {
      loggedDiagnostics.length = 0;
      const dbState: DbState = {
        currentAuthUser: { id: AUTH_USER_ID, email: 'owner@example.com' },
        websites: {
          [WEBSITE_ID]: {
            id: WEBSITE_ID,
            user_id: AUTH_USER_ID,
            store_id: null,
            status: 'active',
            payment_status: 'paid',
            deployment_status: 'live',
          },
        },
        stores: {},
        storeMembers: [],
        createdPosts: [],
      };
      globalThis.fetch = setupMockFetch(dbState) as typeof fetch;
      await supabase!.auth.setSession({
        access_token: makeMockJwt(AUTH_USER_ID),
        refresh_token: 'mock-refresh-token',
      });

      const res = await createWebsiteBlogPostInDb(inputPayload);
      assert.ok(res.data, 'Direct website owner should successfully create blog post');
      assert.equal(res.error, null);
      assert.equal(dbState.createdPosts.length, 1);
      assert.equal(dbState.createdPosts[0].user_id, AUTH_USER_ID, 'user_id must equal verified owner UUID');
      assert.equal(loggedDiagnostics.length, 0, 'No diagnostic rejection should be logged on success');
      console.log('✓ Test 1 Passed: Direct website owner successfully creates blog post');
    }

    // 2. Store owner succeeds even without separate store_members row
    {
      loggedDiagnostics.length = 0;
      const dbState: DbState = {
        currentAuthUser: { id: AUTH_USER_ID, email: 'storeowner@example.com' },
        websites: {
          [WEBSITE_ID]: {
            id: WEBSITE_ID,
            user_id: null,
            store_id: STORE_ID,
            status: 'active',
            payment_status: 'paid',
            deployment_status: 'live',
          },
        },
        stores: {
          [STORE_ID]: { id: STORE_ID, owner_id: AUTH_USER_ID },
        },
        storeMembers: [], // no store_members row
        createdPosts: [],
      };
      globalThis.fetch = setupMockFetch(dbState) as typeof fetch;
      await supabase!.auth.setSession({
        access_token: makeMockJwt(AUTH_USER_ID),
        refresh_token: 'mock-refresh-token',
      });

      const res = await createWebsiteBlogPostInDb(inputPayload);
      assert.ok(res.data, 'Store owner should successfully create blog post even with null website user_id and no store_members row');
      assert.equal(res.error, null);
      assert.equal(dbState.createdPosts.length, 1);
      assert.equal(dbState.createdPosts[0].user_id, AUTH_USER_ID, 'user_id must be populated with verified store owner UUID');
      assert.equal(loggedDiagnostics.length, 0, 'No diagnostic rejection should be logged on success');
      console.log('✓ Test 2 Passed: Store owner succeeds without store_members row');
    }

    // 3. Active store member succeeds
    {
      loggedDiagnostics.length = 0;
      const dbState: DbState = {
        currentAuthUser: { id: AUTH_USER_ID, email: 'staff@example.com' },
        websites: {
          [WEBSITE_ID]: {
            id: WEBSITE_ID,
            user_id: OTHER_USER_ID,
            store_id: STORE_ID,
            status: 'active',
            payment_status: 'paid',
            deployment_status: 'live',
          },
        },
        stores: {
          [STORE_ID]: { id: STORE_ID, owner_id: OTHER_USER_ID },
        },
        storeMembers: [
          { store_id: STORE_ID, user_id: AUTH_USER_ID, status: 'active' },
        ],
        createdPosts: [],
      };
      globalThis.fetch = setupMockFetch(dbState) as typeof fetch;
      await supabase!.auth.setSession({
        access_token: makeMockJwt(AUTH_USER_ID),
        refresh_token: 'mock-refresh-token',
      });

      const res = await createWebsiteBlogPostInDb(inputPayload);
      assert.ok(res.data, 'Active store member should successfully create blog post');
      assert.equal(res.error, null);
      assert.equal(dbState.createdPosts.length, 1);
      assert.ok(dbState.createdPosts[0].user_id, 'user_id must not be null');
      assert.equal(loggedDiagnostics.length, 0, 'No diagnostic rejection should be logged on success');
      console.log('✓ Test 3 Passed: Active store member successfully creates blog post');
    }

    // 4. Unrelated user with null website user_id and no store ownership/membership is rejected
    {
      loggedDiagnostics.length = 0;
      const dbState: DbState = {
        currentAuthUser: { id: AUTH_USER_ID, email: 'stranger@example.com' },
        websites: {
          [WEBSITE_ID]: {
            id: WEBSITE_ID,
            user_id: null,
            store_id: STORE_ID,
            status: 'active',
            payment_status: 'paid',
            deployment_status: 'live',
          },
        },
        stores: {
          [STORE_ID]: { id: STORE_ID, owner_id: OTHER_USER_ID },
        },
        storeMembers: [],
        createdPosts: [],
      };
      globalThis.fetch = setupMockFetch(dbState) as typeof fetch;
      await supabase!.auth.setSession({
        access_token: makeMockJwt(AUTH_USER_ID),
        refresh_token: 'mock-refresh-token',
      });

      const res = await createWebsiteBlogPostInDb(inputPayload);
      assert.equal(res.data, null);
      assert.ok(res.error, 'Unrelated user must be rejected');
      assert.ok(
        res.error.message.includes('Unauthorized: You do not have permission to create blog posts for this website'),
        `Error message must indicate unauthorized permission. Actual: ${res.error.message}`
      );
      assert.ok(
        res.error.message.includes('MEMBERSHIP_NOT_FOUND'),
        `Error message must include MEMBERSHIP_NOT_FOUND code. Actual: ${res.error.message}`
      );
      assert.equal(loggedDiagnostics.length, 1);
      assert.deepEqual(loggedDiagnostics[0], {
        reasonCode: 'MEMBERSHIP_NOT_FOUND',
        websiteFound: true,
        userIdMatch: false,
        storeIdPresent: true,
        storeOwnerMatch: false,
        membershipMatch: false,
        queryErrorCode: null,
      });
      console.log('✓ Test 4 Passed: Unrelated user with null website user_id is rejected with MEMBERSHIP_NOT_FOUND diagnostic');
    }

    // 5. Website with null store_id and mismatched user_id requires direct ownership
    {
      loggedDiagnostics.length = 0;
      const dbState: DbState = {
        currentAuthUser: { id: AUTH_USER_ID, email: 'stranger@example.com' },
        websites: {
          [WEBSITE_ID]: {
            id: WEBSITE_ID,
            user_id: OTHER_USER_ID,
            store_id: null,
            status: 'active',
            payment_status: 'paid',
            deployment_status: 'live',
          },
        },
        stores: {},
        storeMembers: [],
        createdPosts: [],
      };
      globalThis.fetch = setupMockFetch(dbState) as typeof fetch;
      await supabase!.auth.setSession({
        access_token: makeMockJwt(AUTH_USER_ID),
        refresh_token: 'mock-refresh-token',
      });

      const res = await createWebsiteBlogPostInDb(inputPayload);
      assert.equal(res.data, null);
      assert.ok(res.error?.message.includes('OWNER_MISMATCH'));
      assert.equal(loggedDiagnostics.length, 1);
      assert.equal(loggedDiagnostics[0].reasonCode, 'OWNER_MISMATCH');
      assert.equal(loggedDiagnostics[0].storeIdPresent, false);
      console.log('✓ Test 5 Passed: Website with null store_id rejects mismatched user with OWNER_MISMATCH');
    }

    // 6. Store not found condition produces STORE_NOT_FOUND diagnostic
    {
      loggedDiagnostics.length = 0;
      const dbState: DbState = {
        currentAuthUser: { id: AUTH_USER_ID, email: 'stranger@example.com' },
        websites: {
          [WEBSITE_ID]: {
            id: WEBSITE_ID,
            user_id: null,
            store_id: STORE_ID,
            status: 'active',
            payment_status: 'paid',
            deployment_status: 'live',
          },
        },
        stores: {}, // store does not exist
        storeMembers: [],
        createdPosts: [],
      };
      globalThis.fetch = setupMockFetch(dbState) as typeof fetch;
      await supabase!.auth.setSession({
        access_token: makeMockJwt(AUTH_USER_ID),
        refresh_token: 'mock-refresh-token',
      });

      const res = await createWebsiteBlogPostInDb(inputPayload);
      assert.equal(res.data, null);
      assert.ok(res.error?.message.includes('STORE_NOT_FOUND'));
      assert.equal(loggedDiagnostics.length, 1);
      assert.equal(loggedDiagnostics[0].reasonCode, 'STORE_NOT_FOUND');
      console.log('✓ Test 6 Passed: Missing store produces STORE_NOT_FOUND diagnostic');
    }

    // 7. Store query failure produces OWNERSHIP_QUERY_ERROR diagnostic
    {
      loggedDiagnostics.length = 0;
      const dbState: DbState = {
        currentAuthUser: { id: AUTH_USER_ID, email: 'stranger@example.com' },
        websites: {
          [WEBSITE_ID]: {
            id: WEBSITE_ID,
            user_id: null,
            store_id: STORE_ID,
            status: 'active',
            payment_status: 'paid',
            deployment_status: 'live',
          },
        },
        stores: {},
        storeMembers: [],
        createdPosts: [],
        failStoresQuery: true,
      };
      globalThis.fetch = setupMockFetch(dbState) as typeof fetch;
      await supabase!.auth.setSession({
        access_token: makeMockJwt(AUTH_USER_ID),
        refresh_token: 'mock-refresh-token',
      });

      const res = await createWebsiteBlogPostInDb(inputPayload);
      assert.equal(res.data, null);
      assert.ok(res.error?.message.includes('OWNERSHIP_QUERY_ERROR'));
      assert.equal(loggedDiagnostics.length, 1);
      assert.equal(loggedDiagnostics[0].reasonCode, 'OWNERSHIP_QUERY_ERROR');
      assert.equal(loggedDiagnostics[0].queryErrorCode, 'PGRST500');
      console.log('✓ Test 7 Passed: Query failure logs OWNERSHIP_QUERY_ERROR with query error code');
    }

    // 8. Website not found produces WEBSITE_NOT_FOUND diagnostic
    {
      loggedDiagnostics.length = 0;
      const dbState: DbState = {
        currentAuthUser: { id: AUTH_USER_ID, email: 'owner@example.com' },
        websites: {}, // website not found
        stores: {},
        storeMembers: [],
        createdPosts: [],
      };
      globalThis.fetch = setupMockFetch(dbState) as typeof fetch;
      await supabase!.auth.setSession({
        access_token: makeMockJwt(AUTH_USER_ID),
        refresh_token: 'mock-refresh-token',
      });

      const res = await createWebsiteBlogPostInDb(inputPayload);
      assert.equal(res.data, null);
      assert.ok(res.error?.message.includes('Website not found'));
      assert.equal(loggedDiagnostics.length, 1);
      assert.equal(loggedDiagnostics[0].reasonCode, 'WEBSITE_NOT_FOUND');
      assert.equal(loggedDiagnostics[0].websiteFound, false);
      console.log('✓ Test 8 Passed: Missing website row produces WEBSITE_NOT_FOUND diagnostic');
    }

    // 9. Unauthenticated session is rejected
    {
      const dbState: DbState = {
        currentAuthUser: null, // no session
        websites: {
          [WEBSITE_ID]: {
            id: WEBSITE_ID,
            user_id: AUTH_USER_ID,
            status: 'active',
            payment_status: 'paid',
            deployment_status: 'live',
          },
        },
        stores: {},
        storeMembers: [],
        createdPosts: [],
      };
      globalThis.fetch = setupMockFetch(dbState) as typeof fetch;
      await supabase!.auth.signOut();

      const res = await createWebsiteBlogPostInDb(inputPayload);
      assert.equal(res.data, null);
      assert.ok(res.error?.message.includes('Authentication required') || res.error?.message.includes('session has expired'));
      console.log('✓ Test 9 Passed: Unauthenticated caller is rejected');
    }
  } finally {
    globalThis.fetch = origFetch;
    console.warn = origWarn;
  }

  console.log('ALL 9 BLOG POST AUTHORIZATION & DIAGNOSTICS REGRESSION TESTS PASSED!');
}

runTests().catch((err) => {
  console.error('Blog post authorization test failed:', err);
  process.exit(1);
});
