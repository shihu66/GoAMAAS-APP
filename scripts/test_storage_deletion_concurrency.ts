import { PGlite } from '@electric-sql/pglite';
import * as fs from 'fs';
import * as assert from 'node:assert/strict';

async function runStorageConcurrencyTests() {
  console.log('=== GOAMAAS STORAGE DELETION CONCURRENCY & STATE MACHINE REMEDIATION TEST SUITE ===');
  let passed = 0;
  let total = 0;

  async function test(name: string, fn: (db: PGlite) => Promise<void>) {
    total++;
    const db = new PGlite();
    try {
      await fn(db);
      console.log(`[PASS] ${name}`);
      passed++;
    } catch (err: any) {
      console.error(`[FAIL] ${name}`);
      console.error(`       Error: ${err.message || err}`);
    } finally {
      await db.close();
    }
  }

  const baseSchema = fs.readFileSync('supabase/schema.sql', 'utf8').replace('CREATE EXTENSION IF NOT EXISTS "uuid-ossp";', '');
  const migration20261024 = fs.readFileSync('supabase/migrations/20261024_harden_payment_requests_ownership_and_uniqueness.sql', 'utf8');
  const migration20261026 = fs.readFileSync('supabase/migrations/20261026_stores_gateway_pricing_and_admin_hardening.sql', 'utf8');
  const migration20261029 = fs.readFileSync('supabase/migrations/20261029_website_builder_storage_and_autopublish.sql', 'utf8');
  const migration20261123 = fs.readFileSync('proposed_migrations/20261123_admin_permanent_website_deletion.sql', 'utf8');
  const migration20261130 = fs.readFileSync('proposed_migrations/20261130_fix_general_storage_cleanup.sql', 'utf8');
  const migration20261201 = fs.readFileSync('proposed_migrations/20261201_fix_storage_cleanup_retry_recording.sql', 'utf8');

  async function initSupabaseMockEnv(db: PGlite) {
    try { await db.exec(`CREATE ROLE anon;`); } catch {}
    try { await db.exec(`CREATE ROLE authenticated;`); } catch {}
    try { await db.exec(`CREATE ROLE service_role;`); } catch {}

    await db.exec(`
      CREATE SCHEMA IF NOT EXISTS auth;
      GRANT USAGE ON SCHEMA auth TO authenticated, anon, service_role;

      CREATE TABLE IF NOT EXISTS auth.users (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        email TEXT,
        raw_user_meta_data JSONB DEFAULT '{}'::jsonb,
        created_at TIMESTAMPTZ DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS public._test_session (
        current_user_id UUID,
        current_email TEXT,
        session_role TEXT DEFAULT 'service_role'
      );
      INSERT INTO public._test_session VALUES (NULL, NULL, 'service_role');

      CREATE OR REPLACE FUNCTION auth.uid() RETURNS UUID AS $$
        SELECT current_user_id FROM public._test_session LIMIT 1;
      $$ LANGUAGE sql STABLE SECURITY DEFINER;

      CREATE OR REPLACE FUNCTION auth.email() RETURNS TEXT AS $$
        SELECT current_email FROM public._test_session LIMIT 1;
      $$ LANGUAGE sql STABLE SECURITY DEFINER;

      CREATE OR REPLACE FUNCTION auth.role() RETURNS TEXT AS $$
        SELECT session_role FROM public._test_session LIMIT 1;
      $$ LANGUAGE sql STABLE SECURITY DEFINER;

      CREATE OR REPLACE FUNCTION auth.jwt() RETURNS JSONB AS $$
        SELECT COALESCE(NULLIF(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb);
      $$ LANGUAGE sql STABLE SECURITY DEFINER;
    `);
  }

  async function setupFullEnv(db: PGlite) {
    await initSupabaseMockEnv(db);
    await db.exec(baseSchema);
    await db.exec(migration20261024);
    await db.exec(migration20261026);
    await db.exec(migration20261029);
    await db.exec(migration20261123);
  }

  const adminId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const userId = '11111111-1111-4111-8111-111111111111';
  const storeId = '33333333-3333-4333-8333-333333333333';
  const siteId = '44444444-4444-4444-8444-444444444444';
  const siteId2 = '55555555-5555-4555-8555-555555555555';

  async function seedBaseMerchant(db: PGlite) {
    await db.exec(`
      INSERT INTO auth.users (id, email) VALUES
        ('${adminId}', 'official.amaas.dev@gmail.com'),
        ('${userId}', 'merchant@test.com')
      ON CONFLICT (id) DO NOTHING;
      UPDATE public.profiles SET role = 'admin' WHERE id = '${adminId}';
      INSERT INTO public.stores (id, owner_id, name, slug) VALUES
        ('${storeId}', '${userId}', 'Test Store', 'test-store')
      ON CONFLICT (id) DO NOTHING;
      INSERT INTO public.subscribed_websites (id, user_id, store_id, business_name, niche, subdomain, full_domain, payment_status, status) VALUES
        ('${siteId}', '${userId}', '${storeId}', 'Site One', 'ecommerce', 'site-one', 'site-one.amaas.xyz', 'paid', 'active'),
        ('${siteId2}', '${userId}', '${storeId}', 'Site Two', 'ecommerce', 'site-two', 'site-two.amaas.xyz', 'paid', 'active')
      ON CONFLICT (id) DO NOTHING;
    `);
  }

  await test('1. Reference first: Surviving reference prevents permanent deletion from queuing object for deletion', async (db) => {
    await setupFullEnv(db);
    await seedBaseMerchant(db);

    const sharedUrl = `https://amaas.xyz/storage/v1/object/public/website-assets/${userId}/${siteId}/shared-img.png`;
    await db.exec(`
      INSERT INTO public.products (id, store_id, website_id, name, sku, price, stock, image_url) VALUES
        ('66666666-6666-4666-8666-666666666666', '${storeId}', '${siteId}', 'Product Site 1', 'SKU-S1-1', 100, 10, '${sharedUrl}'),
        ('77777777-7777-4777-8777-777777777777', '${storeId}', '${siteId2}', 'Product Site 2', 'SKU-S2-1', 100, 10, '${sharedUrl}');
    `);

    const res = await db.query<{ val: { success: boolean } }>(`
      SELECT public.admin_permanently_delete_website('${siteId}'::uuid, '${adminId}'::uuid, 'site-one', 'Testing reference first') AS val;
    `);
    assert.equal(res.rows[0].val.success, true);

    const cleanupRow = (await db.query<{ preserved_reference_paths: any; cleanup_object_paths: any }>(`
      SELECT preserved_reference_paths, cleanup_object_paths
      FROM public.website_deletion_storage_cleanups
      WHERE website_id = '${siteId}';
    `)).rows[0];
    assert.ok(JSON.stringify(cleanupRow.preserved_reference_paths).includes('shared-img.png'));
    assert.ok(!JSON.stringify(cleanupRow.cleanup_object_paths).includes('shared-img.png'));
  });

  await test('2. Guard trigger coverage across all 6 tables (products, subscribed_websites, orders, profiles, stores.logo_url & banner_url, support_tickets)', async (db) => {
    await setupFullEnv(db);
    await seedBaseMerchant(db);
    await db.exec(`
      ALTER TABLE public.stores ADD COLUMN IF NOT EXISTS logo_url TEXT;
      ALTER TABLE public.stores ADD COLUMN IF NOT EXISTS banner_url TEXT;
    `);

    const reservedPath = `${userId}/${siteId}/locked-asset.png`;
    const reservedUrl = `https://amaas.xyz/storage/v1/object/public/website-assets/${reservedPath}`;
    await db.query(`
      INSERT INTO public.storage_deletion_reservations (
        object_path, object_path_lower, website_id, owner_user_id, status, expires_at
      ) VALUES (
        '${reservedPath}', LOWER('${reservedPath}'), '${siteId}', '${userId}', 'reserved', NOW() + INTERVAL '10 minutes'
      );
    `);

    const expectBlocked = async (label: string, sql: string) => {
      let blocked = false;
      try {
        await db.query(sql);
      } catch (err: any) {
        if ((err.message || '').includes('reserved for permanent deletion')) {
          blocked = true;
        } else {
          throw new Error(`${label} failed with unexpected error: ${err.message}`);
        }
      }
      assert.equal(blocked, true, `${label} should have been blocked by guard_reserved_storage_paths`);
    };

    await expectBlocked('products.image_url', `
      INSERT INTO public.products (store_id, website_id, name, sku, price, stock, image_url)
      VALUES ('${storeId}', '${siteId2}', 'Rival Product', 'SKU-1', 100, 1, '${reservedUrl}');
    `);
    await expectBlocked('subscribed_websites.config', `
      UPDATE public.subscribed_websites SET config = '{"heroImage": "${reservedUrl}"}'::jsonb WHERE id = '${siteId2}';
    `);
    await expectBlocked('orders.items', `
      INSERT INTO public.orders (store_id, order_number, customer_name, customer_phone, address, city, total, subtotal, items)
      VALUES ('${storeId}', 'ORD-1', 'Ali', '01700000000', 'Addr', 'Dhaka', 100, 100, '[{"imageUrl": "${reservedUrl}"}]'::jsonb);
    `);
    await expectBlocked('profiles.avatar_url', `
      UPDATE public.profiles SET avatar_url = '${reservedUrl}' WHERE id = '${userId}';
    `);
    await expectBlocked('stores.logo_url', `
      UPDATE public.stores SET logo_url = '${reservedUrl}' WHERE id = '${storeId}';
    `);
    await expectBlocked('stores.banner_url', `
      UPDATE public.stores SET banner_url = '${reservedUrl}' WHERE id = '${storeId}';
    `);
    await expectBlocked('support_tickets.messages', `
      INSERT INTO public.support_tickets (user_id, ticket_number, subject, category, messages)
      VALUES ('${userId}', 'TKT-1', 'Help', 'general', '[{"attachment": "${reservedUrl}"}]'::jsonb);
    `);

    // Unrelated merchant write (different non-reserved path) must NOT be blocked
    await db.query(`
      INSERT INTO public.products (store_id, website_id, name, sku, price, stock, image_url)
      VALUES ('${storeId}', '${siteId2}', 'Valid Product', 'SKU-OK', 100, 1, 'https://amaas.xyz/storage/v1/object/public/website-assets/${userId}/${siteId2}/other.png');
    `);
  });

  await test('3. No silent expiry: Expired timestamps do NOT allow writes while status is reserved, failed, or manual_review', async (db) => {
    await setupFullEnv(db);
    await seedBaseMerchant(db);

    for (const st of ['reserved', 'failed', 'manual_review']) {
      const pastPath = `${userId}/${siteId}/past-${st}.png`;
      await db.query(`
        INSERT INTO public.storage_deletion_reservations (
          object_path, object_path_lower, website_id, owner_user_id, status, expires_at
        ) VALUES (
          '${pastPath}', LOWER('${pastPath}'), '${siteId}', '${userId}', '${st}', NOW() - INTERVAL '2 hours'
        );
      `);

      let blocked = false;
      try {
        await db.query(`
          INSERT INTO public.products (store_id, website_id, name, sku, price, stock, image_url)
          VALUES ('${storeId}', '${siteId2}', 'Prod ${st}', 'SKU-${st}', 10, 1, 'https://amaas.xyz/storage/v1/object/public/website-assets/${pastPath}');
        `);
      } catch (err: any) {
        if ((err.message || '').includes('reserved for permanent deletion')) {
          blocked = true;
        }
      }
      assert.equal(blocked, true, `Status ${st} with past expires_at must still block writes`);
    }
  });

  await test('4. Deterministic multi-path sorting & lock key consistency in guard_reserved_storage_paths and verification RPC', async (db) => {
    await setupFullEnv(db);
    await seedBaseMerchant(db);

    const p1 = `${userId}/${siteId}/Z-Upper.png`;
    const p2 = `${userId}/${siteId}/a-lower.png`;
    await db.exec(`
      INSERT INTO public.website_deletion_storage_cleanups (
        website_id, admin_id, owner_user_id, deleted_store_id, is_shared_store,
        subdomain, business_name, cleanup_scope_prefixes, cleanup_object_paths, cleanup_status
      ) VALUES (
        '${siteId}', '${adminId}', '${userId}', '${storeId}', false,
        'site-one', 'Site One', '[]'::jsonb, '["${p1}", "${p2}"]'::jsonb, 'pending'
      );
    `);

    const verifyRes = await db.query<{ val: { success: boolean; safeToDeletePaths: string[] } }>(`
      SELECT public.admin_verify_storage_paths_for_deletion(
        '${adminId}'::uuid,
        '["${p1}", "${p2}"]'::jsonb,
        '${siteId}'::uuid,
        NULL
      ) AS val;
    `);
    assert.equal(verifyRes.rows[0].val.success, true);
    // Case-insensitive sorted order: a-lower.png comes BEFORE Z-Upper.png
    assert.deepEqual(verifyRes.rows[0].val.safeToDeletePaths, [p2, p1]);
  });

  await test('5. Stale worker fencing: Obsolete or expired verification token cannot verify or mark reservation deleted', async (db) => {
    await setupFullEnv(db);
    await seedBaseMerchant(db);

    const p1 = `${userId}/${siteId}/fenced.png`;
    const pExpired = `${userId}/${siteId}/expired-worker.png`;
    const currentToken = '11111111-2222-3333-4444-555555555555';
    const staleToken = '99999999-8888-7777-6666-555555555555';

    await db.exec(`
      INSERT INTO public.website_deletion_storage_cleanups (
        website_id, admin_id, owner_user_id, deleted_store_id, is_shared_store,
        subdomain, business_name, cleanup_scope_prefixes, cleanup_object_paths, cleanup_status
      ) VALUES (
        '${siteId}', '${adminId}', '${userId}', '${storeId}', false,
        'site-one', 'Site One', '[]'::jsonb, '["${p1}", "${pExpired}"]'::jsonb, 'pending'
      );

      INSERT INTO public.storage_deletion_reservations (
        object_path, object_path_lower, website_id, owner_user_id, verification_token, status, expires_at
      ) VALUES
        ('${p1}', LOWER('${p1}'), '${siteId}', '${userId}', '${currentToken}'::uuid, 'reserved', NOW() + INTERVAL '5 minutes'),
        ('${pExpired}', LOWER('${pExpired}'), '${siteId}', '${userId}', '${staleToken}'::uuid, 'reserved', NOW() - INTERVAL '1 minute');
    `);

    // A: Stale worker calling admin_verify_storage_paths_for_deletion with staleToken gets rejected for BOTH paths
    const preDelRes = await db.query<{ val: { safeToDeletePaths: string[]; staleRejectedPaths: string[] } }>(`
      SELECT public.admin_verify_storage_paths_for_deletion(
        '${adminId}'::uuid,
        '["${p1}", "${pExpired}"]'::jsonb,
        '${siteId}'::uuid,
        '${staleToken}'::uuid
      ) AS val;
    `);
    assert.deepEqual(preDelRes.rows[0].val.safeToDeletePaths, []);
    assert.equal(preDelRes.rows[0].val.staleRejectedPaths.length, 2);

    // B: New retry worker calling with NULL token CANNOT hijack active unexpired lease on p1,
    //    AND CANNOT rotate expired worker lease pExpired (must escalate pExpired to manual_review)
    const retryVerifyRes = await db.query<{
      val: {
        safeToDeletePaths: string[];
        staleRejectedPaths: string[];
        manualReviewPaths: string[];
        verificationToken: string;
      };
    }>(`
      SELECT public.admin_verify_storage_paths_for_deletion(
        '${adminId}'::uuid,
        '["${p1}", "${pExpired}"]'::jsonb,
        '${siteId}'::uuid,
        NULL
      ) AS val;
    `);
    assert.deepEqual(retryVerifyRes.rows[0].val.safeToDeletePaths, []);
    assert.ok(retryVerifyRes.rows[0].val.staleRejectedPaths.includes(p1));
    assert.ok(retryVerifyRes.rows[0].val.manualReviewPaths.includes(pExpired));

    const escalatedRow = (await db.query<{ status: string }>(`
      SELECT status FROM public.storage_deletion_reservations WHERE object_path_lower = LOWER('${pExpired}');
    `)).rows[0];
    assert.equal(escalatedRow.status, 'manual_review');

    // C: Stale worker calling admin_record_website_storage_cleanup_result with staleToken CANNOT mark p1 or pExpired deleted
    await db.query(`
      SELECT public.admin_record_website_storage_cleanup_result(
        '${siteId}'::uuid,
        '${adminId}'::uuid,
        'completed',
        1,
        '[]'::jsonb,
        NULL,
        NULL,
        '["${p1}", "${pExpired}"]'::jsonb,
        '${staleToken}'::uuid
      );
    `);

    const p1Row = (await db.query<{ status: string }>(`
      SELECT status FROM public.storage_deletion_reservations WHERE object_path_lower = LOWER('${p1}');
    `)).rows[0];
    assert.equal(p1Row.status, 'reserved');
    const pExpRow = (await db.query<{ status: string }>(`
      SELECT status FROM public.storage_deletion_reservations WHERE object_path_lower = LOWER('${pExpired}');
    `)).rows[0];
    assert.equal(pExpRow.status, 'manual_review');
  });

  await test('6. Retriable Storage DELETE failure (HTTP 429) moves reservation to failed (blocking writes), rejects release, and retry succeeds', async (db) => {
    await setupFullEnv(db);
    await seedBaseMerchant(db);

    const pFail = `${userId}/${siteId}/rate-limited.png`;
    const token1 = '11111111-1111-4111-8111-000000000001';
    await db.exec(`
      INSERT INTO public.website_deletion_storage_cleanups (
        website_id, admin_id, owner_user_id, deleted_store_id, is_shared_store,
        subdomain, business_name, cleanup_scope_prefixes, cleanup_object_paths, cleanup_status
      ) VALUES (
        '${siteId}', '${adminId}', '${userId}', '${storeId}', false,
        'site-one', 'Site One', '[]'::jsonb, '["${pFail}"]'::jsonb, 'pending'
      );

      INSERT INTO public.storage_deletion_reservations (
        object_path, object_path_lower, website_id, owner_user_id, verification_token, status, expires_at
      ) VALUES (
        '${pFail}', LOWER('${pFail}'), '${siteId}', '${userId}', '${token1}'::uuid, 'reserved', NOW() + INTERVAL '5 minutes'
      );
    `);

    // Simulate Storage DELETE HTTP 429 rate limit -> 0 deleted, 1 failed
    await db.query(`
      SELECT public.admin_record_website_storage_cleanup_result(
        '${siteId}'::uuid,
        '${adminId}'::uuid,
        'partial_failed',
        0,
        '["${pFail}"]'::jsonb,
        'HTTP 429 Too Many Requests',
        NULL,
        '[]'::jsonb,
        '${token1}'::uuid
      );
    `);

    const failedRow = (await db.query<{ status: string }>(`
      SELECT status FROM public.storage_deletion_reservations WHERE object_path_lower = LOWER('${pFail}');
    `)).rows[0];
    assert.equal(failedRow.status, 'failed');

    // Writes remain blocked while in failed state
    let writeBlocked = false;
    try {
      await db.query(`
        INSERT INTO public.products (store_id, website_id, name, sku, price, stock, image_url)
        VALUES ('${storeId}', '${siteId2}', 'P', 'S1', 10, 1, 'https://amaas.xyz/storage/v1/object/public/website-assets/${pFail}');
      `);
    } catch (err: any) {
      if ((err.message || '').includes('status: failed')) writeBlocked = true;
    }
    assert.equal(writeBlocked, true);

    // Retry re-verifies and allocates new token2
    const retryRes = await db.query<{ val: { safeToDeletePaths: string[]; verificationToken: string } }>(`
      SELECT public.admin_verify_storage_paths_for_deletion(
        '${adminId}'::uuid,
        '["${pFail}"]'::jsonb,
        '${siteId}'::uuid,
        NULL
      ) AS val;
    `);
    assert.deepEqual(retryRes.rows[0].val.safeToDeletePaths, [pFail]);
    const token2 = retryRes.rows[0].val.verificationToken;
    assert.notEqual(token2, token1);

    // Retry confirms deletion with token2 -> transitions to deleted
    await db.query(`
      SELECT public.admin_record_website_storage_cleanup_result(
        '${siteId}'::uuid,
        '${adminId}'::uuid,
        'completed',
        1,
        '[]'::jsonb,
        NULL,
        NULL,
        '["${pFail}"]'::jsonb,
        '${token2}'::uuid
      );
    `);
    const deletedRow = (await db.query<{ status: string }>(`
      SELECT status FROM public.storage_deletion_reservations WHERE object_path_lower = LOWER('${pFail}');
    `)).rows[0];
    assert.equal(deletedRow.status, 'deleted');
  });

  await test('7. SQL CHECK constraint, State-Transition Trigger & Recovery Restrictions (release/mark_deleted/ambiguous retry_delete rejected)', async (db) => {
    await setupFullEnv(db);
    await seedBaseMerchant(db);

    const validStatuses = ['reserved', 'failed', 'manual_review', 'referenced_aborted', 'deleted', 'released'];
    for (const st of validStatuses) {
      const p = `test/path/${st}.png`;
      await db.query(`
        INSERT INTO public.storage_deletion_reservations (
          object_path, object_path_lower, website_id, status
        ) VALUES ('${p}', LOWER('${p}'), '${siteId}', '${st}');
      `);
    }

    // Invalid status rejected by CHECK constraint
    await assert.rejects(
      db.query(`INSERT INTO public.storage_deletion_reservations (object_path, object_path_lower, website_id, status) VALUES ('x/y.png', 'x/y.png', '${siteId}', 'bogus');`),
      /violates check constraint/
    );

    // Invalid direct state transitions rejected by trigger
    await assert.rejects(
      db.query(`UPDATE public.storage_deletion_reservations SET status = 'reserved' WHERE object_path_lower = 'test/path/deleted.png';`),
      /Invalid reservation state transition/
    );
    await assert.rejects(
      db.query(`UPDATE public.storage_deletion_reservations SET status = 'released' WHERE object_path_lower = 'test/path/reserved.png';`),
      /disabled/
    );
    await assert.rejects(
      db.query(`UPDATE public.storage_deletion_reservations SET status = 'released' WHERE object_path_lower = 'test/path/manual_review.png';`),
      /manual_review/
    );
    await assert.rejects(
      db.query(`UPDATE public.storage_deletion_reservations SET status = 'deleted' WHERE object_path_lower = 'test/path/manual_review.png';`),
      /manual_review/
    );
    await assert.rejects(
      db.query(`UPDATE public.storage_deletion_reservations SET status = 'deleted' WHERE object_path_lower = 'test/path/reserved.png';`),
      /requires explicit admin recovery or confirmed Storage HTTP deletion/
    );

    // Active unexpired lease rejects recovery
    const activeLeasePath = `${userId}/${siteId}/active-lease.png`;
    await db.query(`
      INSERT INTO public.storage_deletion_reservations (
        object_path, object_path_lower, website_id, verification_token, status, expires_at
      ) VALUES (
        '${activeLeasePath}', LOWER('${activeLeasePath}'), '${siteId}', gen_random_uuid(), 'reserved', NOW() + INTERVAL '5 minutes'
      );
    `);
    const blockedRecovery = await db.query<{ val: { success: boolean; code: string } }>(`
      SELECT public.admin_recover_storage_deletion_reservation(
        '${adminId}'::uuid, '${siteId}'::uuid, '["${activeLeasePath}"]'::jsonb, 'release', 'Attempt premature release'
      ) AS val;
    `);
    assert.equal(blockedRecovery.rows[0].val.success, false);
    assert.equal(blockedRecovery.rows[0].val.code, 'ACTIVE_CLEANUP_LEASE_IN_PROGRESS');

    // Explicit Admin Recovery RPC rejects mark_deleted and retry_delete on manual_review (even with detailed non-empty reason)
    const revPath = 'test/path/manual_review.png';
    const markDelRes = await db.query<{ val: { success: boolean; code: string } }>(`
      SELECT public.admin_recover_storage_deletion_reservation(
        '${adminId}'::uuid, '${siteId}'::uuid, '["${revPath}"]'::jsonb, 'mark_deleted', 'Operator claims object was deleted'
      ) AS val;
    `);
    assert.equal(markDelRes.rows[0].val.success, false);
    assert.equal(markDelRes.rows[0].val.code, 'RECOVERY_MARK_DELETED_DISABLED');

    const retryManualRes = await db.query<{ val: { success: boolean; code: string } }>(`
      SELECT public.admin_recover_storage_deletion_reservation(
        '${adminId}'::uuid, '${siteId}'::uuid, '["${revPath}"]'::jsonb, 'retry_delete', 'Force clear manual review'
      ) AS val;
    `);
    assert.equal(retryManualRes.rows[0].val.success, false);
    assert.equal(retryManualRes.rows[0].val.code, 'RECOVERY_RETRY_DISABLED_FOR_AMBIGUOUS_RESERVATION');

    // Writes to manual_review path MUST remain blocked indefinitely
    await assert.rejects(
      db.query(`
        INSERT INTO public.products (store_id, website_id, name, sku, price, stock, image_url)
        VALUES ('${storeId}', '${siteId2}', 'Blocked Manual Prod', 'SKU-MAN', 50, 1, 'https://amaas.xyz/storage/v1/object/public/website-assets/${revPath}');
      `),
      /reserved for permanent deletion/
    );
  });

  await test('8. Regression: release is strictly REJECTED for expired reserved, HTTP-timeout failed, manual_review, and obsolete/expired worker tokens (even with non-empty reason)', async (db) => {
    await setupFullEnv(db);
    await seedBaseMerchant(db);

    const pExpiredReserved = `${userId}/${siteId}/exp-reserved.png`;
    const pTimeoutFailed = `${userId}/${siteId}/timeout-failed.png`;
    const pManualReview = `${userId}/${siteId}/manual-rev.png`;
    const pExpiredToken = `${userId}/${siteId}/expired-token.png`;
    const obsoleteToken = '22222222-3333-4444-8555-666666666666';

    await db.exec(`
      INSERT INTO public.website_deletion_storage_cleanups (
        website_id, admin_id, owner_user_id, deleted_store_id, is_shared_store,
        subdomain, business_name, cleanup_scope_prefixes, cleanup_object_paths, cleanup_status
      ) VALUES (
        '${siteId}', '${adminId}', '${userId}', '${storeId}', false,
        'site-one', 'Site One', '[]'::jsonb,
        '["${pExpiredReserved}", "${pTimeoutFailed}", "${pManualReview}", "${pExpiredToken}"]'::jsonb,
        'partial_failed'
      );

      INSERT INTO public.storage_deletion_reservations (
        object_path, object_path_lower, website_id, owner_user_id, verification_token, status, aborted_reason, expires_at
      ) VALUES
        ('${pExpiredReserved}', LOWER('${pExpiredReserved}'), '${siteId}', '${userId}', NULL, 'reserved', NULL, NOW() - INTERVAL '3 hours'),
        ('${pTimeoutFailed}', LOWER('${pTimeoutFailed}'), '${siteId}', '${userId}', '${obsoleteToken}'::uuid, 'failed', 'HTTP Gateway Timeout 504', NOW() - INTERVAL '2 hours'),
        ('${pManualReview}', LOWER('${pManualReview}'), '${siteId}', '${userId}', '${obsoleteToken}'::uuid, 'manual_review', 'Client AbortError during Storage DELETE', NOW() - INTERVAL '1 hour'),
        ('${pExpiredToken}', LOWER('${pExpiredToken}'), '${siteId}', '${userId}', '${obsoleteToken}'::uuid, 'reserved', NULL, NOW() - INTERVAL '30 minutes');
    `);

    const cases = [
      { label: 'expired reserved', path: pExpiredReserved, expectedStatus: 'reserved' },
      { label: 'failed after HTTP timeout', path: pTimeoutFailed, expectedStatus: 'failed' },
      { label: 'manual_review', path: pManualReview, expectedStatus: 'manual_review' },
      { label: 'expired worker token', path: pExpiredToken, expectedStatus: 'reserved' },
    ];

    for (const c of cases) {
      const relRes = await db.query<{ val: { success: boolean; code: string } }>(`
        SELECT public.admin_recover_storage_deletion_reservation(
          '${adminId}'::uuid,
          '${siteId}'::uuid,
          '["${c.path}"]'::jsonb,
          'release',
          'Operator confirmed lease expired and wants to release ${c.label}'
        ) AS val;
      `);
      assert.equal(relRes.rows[0].val.success, false, `release must be rejected for ${c.label}`);
      assert.equal(relRes.rows[0].val.code, 'RECOVERY_RELEASE_DISABLED', `unexpected code for ${c.label}`);

      const row = (await db.query<{ status: string }>(`
        SELECT status FROM public.storage_deletion_reservations WHERE object_path_lower = LOWER('${c.path}');
      `)).rows[0];
      assert.equal(row.status, c.expectedStatus, `${c.label} status must remain ${c.expectedStatus}`);

      // retry_delete must also reject reservations with obsolete/expired tokens, failed, or manual_review
      if (c.label !== 'expired reserved') {
        const retryRec = await db.query<{ val: { success: boolean; code: string } }>(`
          SELECT public.admin_recover_storage_deletion_reservation(
            '${adminId}'::uuid,
            '${siteId}'::uuid,
            '["${c.path}"]'::jsonb,
            'retry_delete',
            'Attempt retry override for ${c.label}'
          ) AS val;
        `);
        assert.equal(retryRec.rows[0].val.success, false, `retry_delete must be rejected for ${c.label}`);
        assert.equal(retryRec.rows[0].val.code, 'RECOVERY_RETRY_DISABLED_FOR_AMBIGUOUS_RESERVATION');
      }

      // New reference writes remain blocked indefinitely
      await assert.rejects(
        db.query(`
          INSERT INTO public.products (store_id, website_id, name, sku, price, stock, image_url)
          VALUES ('${storeId}', '${siteId2}', 'Blocked ${c.label}', 'SKU-${c.expectedStatus}', 25, 1, 'https://amaas.xyz/storage/v1/object/public/website-assets/${c.path}');
        `),
        /reserved for permanent deletion/
      );
    }

    // Calling verification RPC on HTTP-timeout failed + expired-token reserved rows escalates them to manual_review & never returns them in safeToDeletePaths
    const verifyAmb = await db.query<{
      val: { safeToDeletePaths: string[]; manualReviewPaths: string[]; staleRejectedPaths: string[] };
    }>(`
      SELECT public.admin_verify_storage_paths_for_deletion(
        '${adminId}'::uuid,
        '["${pTimeoutFailed}", "${pExpiredToken}"]'::jsonb,
        '${siteId}'::uuid,
        NULL
      ) AS val;
    `);
    assert.deepEqual(verifyAmb.rows[0].val.safeToDeletePaths, []);
    assert.ok(verifyAmb.rows[0].val.manualReviewPaths.includes(pTimeoutFailed));
    assert.ok(verifyAmb.rows[0].val.manualReviewPaths.includes(pExpiredToken));
    assert.ok(verifyAmb.rows[0].val.staleRejectedPaths.includes(pExpiredToken));

    // Also prove expired worker token cannot mark reservation deleted via cleanup recording RPC
    await db.query(`
      SELECT public.admin_record_website_storage_cleanup_result(
        '${siteId}'::uuid,
        '${adminId}'::uuid,
        'completed',
        1,
        '[]'::jsonb,
        NULL,
        NULL,
        '["${pExpiredToken}"]'::jsonb,
        '${obsoleteToken}'::uuid
      );
    `);
    const afterExpTokenRec = (await db.query<{ status: string }>(`
      SELECT status FROM public.storage_deletion_reservations WHERE object_path_lower = LOWER('${pExpiredToken}');
    `)).rows[0];
    assert.equal(afterExpTokenRec.status, 'manual_review');
  });

  // HTTP API-layer failure/timeout/5xx/network/ambiguous response tests using adminWebsiteActionHandler
  const runApiStorageFailureTests = async () => {
    const { default: adminWebsiteActionHandler } = await import('../api/admin-website-action');
    const { EventEmitter } = await import('node:events');
    const makeFakeJwt = (claims: Record<string, unknown>) => {
      const h = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
      const p = Buffer.from(JSON.stringify(claims)).toString('base64url');
      return `${h}.${p}.sig`;
    };
    const apiToken = makeFakeJwt({ sub: adminId, aal: 'aal2' });
    const heroPath = `${userId}/${siteId}/heroes/api-hero.png`;

    const invokeApi = async (mode: 'timeout' | 'http_504' | 'ambiguous_200' | 'record_fail') => {
      const prevFetch = globalThis.fetch;
      const prevEnv = {
        VITE_SUPABASE_URL: process.env.VITE_SUPABASE_URL,
        SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY,
        VITE_SUPABASE_ANON_KEY: process.env.VITE_SUPABASE_ANON_KEY,
        NODE_ENV: process.env.NODE_ENV,
      };
      process.env.VITE_SUPABASE_URL = 'https://example-project.supabase.co';
      process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key-not-real';
      process.env.VITE_SUPABASE_ANON_KEY = 'test-anon-key-not-real';
      process.env.NODE_ENV = 'production';

      let recordedCallBody: any = null;
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const bodyObj = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
        if (url.endsWith('/auth/v1/user')) {
          return new Response(
            JSON.stringify({
              id: adminId,
              email: 'official.amaas.dev@gmail.com',
              email_confirmed_at: '2026-01-01T00:00:00Z',
              factors: [{ factor_type: 'totp', status: 'verified' }],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (url.includes('/rest/v1/profiles')) {
          return new Response(
            JSON.stringify([{ id: adminId, email: 'official.amaas.dev@gmail.com', role: 'admin' }]),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (url.endsWith('/rest/v1/rpc/admin_get_website_storage_cleanup_job')) {
          return new Response(
            JSON.stringify({
              success: true,
              job: {
                id: 'job-api-1',
                websiteId: siteId,
                ownerUserId: userId,
                deletedStoreId: storeId,
                isSharedStore: false,
                storePreserved: false,
                cleanupStatus: 'partial_failed',
                cleanupObjectPaths: [heroPath],
                preservedReferencePaths: [],
                manualReviewPaths: [],
                manualReviewRequired: false,
                deletedObjectPaths: [],
                failedObjectPaths: [heroPath],
                deletedObjectsCount: 0,
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (url.includes('/storage/v1/object/list/website-assets')) {
          return new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
        if (url.endsWith('/rest/v1/rpc/admin_verify_storage_paths_for_deletion')) {
          return new Response(
            JSON.stringify({
              success: true,
              verificationToken: '77777777-7777-4777-8777-777777777777',
              safeToDeletePaths: bodyObj?.p_candidate_paths || [heroPath],
              referencedPaths: [],
              abortedPaths: [],
              manualReviewPaths: [],
              staleRejectedPaths: [],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (url.includes('/storage/v1/object/website-assets') && (init?.method || 'GET').toUpperCase() === 'DELETE') {
          if (mode === 'timeout') {
            const err = new Error('The operation was aborted due to timeout');
            err.name = 'AbortError';
            throw err;
          }
          if (mode === 'http_504') {
            return new Response(JSON.stringify({ error: 'Gateway Timeout' }), {
              status: 504,
              headers: { 'Content-Type': 'application/json' },
            });
          }
          if (mode === 'ambiguous_200') {
            return new Response(JSON.stringify({ message: 'Unexpected non-array object' }), {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            });
          }
          return new Response(JSON.stringify([{ name: heroPath }]), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (url.endsWith('/rest/v1/rpc/admin_record_website_storage_cleanup_result')) {
          recordedCallBody = bodyObj;
          if (mode === 'record_fail') {
            return new Response(JSON.stringify({ message: 'DB unreachable' }), {
              status: 500,
              headers: { 'Content-Type': 'application/json' },
            });
          }
          return new Response(
            JSON.stringify({ success: true, lateConcurrentReferencePaths: [], deletedObjectsCount: 0 }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }) as typeof fetch;

      try {
        const req = new EventEmitter() as any;
        req.method = 'POST';
        req.url = '/api/admin-website-action';
        req.headers = {
          'content-type': 'application/json',
          origin: 'https://app.amaas.xyz',
          authorization: `Bearer ${apiToken}`,
        };
        req.body = { action: 'retry_storage_cleanup', websiteId: siteId };
        req.socket = { remoteAddress: '203.0.113.99' };
        let rawBody = '';
        const headers: Record<string, string> = {};
        const res = {
          statusCode: 200,
          setHeader: (k: string, v: string) => { headers[k.toLowerCase()] = String(v); },
          getHeader: (k: string) => headers[k.toLowerCase()],
          end: (chunk?: string | Buffer) => { if (chunk) rawBody += chunk.toString(); },
        } as any;
        await adminWebsiteActionHandler(req, res);
        return {
          statusCode: res.statusCode,
          json: JSON.parse(rawBody),
          recordedCallBody,
        };
      } finally {
        globalThis.fetch = prevFetch;
        Object.assign(process.env, prevEnv);
      }
    };

    total++;
    try {
      const r1 = await invokeApi('timeout');
      assert.equal(r1.statusCode, 200);
      assert.equal(r1.json.cleanupStatus, 'manual_review_required');
      assert.equal(r1.json.manualReviewRequired, true);
      assert.equal(r1.json.deletedStorageObjects, 0);
      assert.deepEqual(r1.json.manualReviewAssetPaths, [heroPath]);
      assert.deepEqual(r1.recordedCallBody?.p_manual_review_paths, [heroPath]);
      assert.deepEqual(r1.recordedCallBody?.p_deleted_paths, []);
      console.log('[PASS] 9. API retry_storage_cleanup AbortError timeout quarantines paths in manual_review_required indefinitely');
      passed++;
    } catch (err: any) {
      console.error('[FAIL] 9. API timeout test:', err.message || err);
    }

    total++;
    try {
      const r5xx = await invokeApi('http_504');
      assert.equal(r5xx.statusCode, 200);
      assert.equal(r5xx.json.cleanupStatus, 'manual_review_required');
      assert.equal(r5xx.json.manualReviewRequired, true);
      assert.equal(r5xx.json.deletedStorageObjects, 0);
      assert.deepEqual(r5xx.json.manualReviewAssetPaths, [heroPath]);
      assert.deepEqual(r5xx.recordedCallBody?.p_manual_review_paths, [heroPath]);
      assert.deepEqual(r5xx.recordedCallBody?.p_deleted_paths, []);
      console.log('[PASS] 10. API retry_storage_cleanup HTTP 504 quarantines paths in manual_review_required without marking deleted');
      passed++;
    } catch (err: any) {
      console.error('[FAIL] 10. API HTTP 504 test:', err.message || err);
    }

    total++;
    try {
      const r2 = await invokeApi('ambiguous_200');
      assert.equal(r2.statusCode, 200);
      assert.equal(r2.json.cleanupStatus, 'manual_review_required');
      assert.equal(r2.json.manualReviewRequired, true);
      assert.equal(r2.json.deletedStorageObjects, 0);
      assert.deepEqual(r2.json.manualReviewAssetPaths, [heroPath]);
      assert.deepEqual(r2.recordedCallBody?.p_manual_review_paths, [heroPath]);
      assert.deepEqual(r2.recordedCallBody?.p_deleted_paths, []);
      console.log('[PASS] 11. API retry_storage_cleanup ambiguous non-array HTTP 200 quarantines in manual_review_required & refuses to mark deleted');
      passed++;
    } catch (err: any) {
      console.error('[FAIL] 11. API ambiguous 200 test:', err.message || err);
    }

    total++;
    try {
      const r3 = await invokeApi('record_fail');
      assert.equal(r3.statusCode, 200);
      assert.equal(r3.json.storageCleanupRecordingFailed, true);
      assert.ok(String(r3.json.storageCleanupWarning || '').includes('blocked indefinitely in manual review'));
      console.log('[PASS] 12. API retry_storage_cleanup surfaces storageCleanupRecordingFailed & fail-closed warning when recording RPC fails');
      passed++;
    } catch (err: any) {
      console.error('[FAIL] 12. API recording failure test:', err.message || err);
    }
  };

  await runApiStorageFailureTests();

  // Regression tests reproducing Production Job 1 (fortyninee.amaas.xyz) & Job 2 (fortynine.amaas.xyz)
  const runGeneralManualReviewRetryRegressionTests = async () => {
    const { default: adminWebsiteActionHandler } = await import('../api/admin-website-action');
    const { EventEmitter } = await import('node:events');
    const makeFakeJwt = (claims: Record<string, unknown>) => {
      const h = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
      const p = Buffer.from(JSON.stringify(claims)).toString('base64url');
      return `${h}.${p}.sig`;
    };
    const apiToken = makeFakeJwt({ sub: adminId, aal: 'aal2' });

    const invokeRetryAgainstDb = async (
      db: PGlite,
      targetWebsiteId: string,
      opts?: { extraStorageGeneralPaths?: string[] }
    ) => {
      const prevFetch = globalThis.fetch;
      const prevEnv = {
        VITE_SUPABASE_URL: process.env.VITE_SUPABASE_URL,
        SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY,
        VITE_SUPABASE_ANON_KEY: process.env.VITE_SUPABASE_ANON_KEY,
        NODE_ENV: process.env.NODE_ENV,
      };
      process.env.VITE_SUPABASE_URL = 'https://example-project.supabase.co';
      process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key-not-real';
      process.env.VITE_SUPABASE_ANON_KEY = 'test-anon-key-not-real';
      process.env.NODE_ENV = 'production';

      const deletedFromStorage: string[] = [];
      const listPrefixes: string[] = [];

      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const bodyObj = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
        if (url.endsWith('/auth/v1/user')) {
          return new Response(
            JSON.stringify({
              id: adminId,
              email: 'official.amaas.dev@gmail.com',
              email_confirmed_at: '2026-01-01T00:00:00Z',
              factors: [{ factor_type: 'totp', status: 'verified' }],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (url.includes('/rest/v1/profiles')) {
          const match = url.match(/id=eq\.([^&]+)/);
          const qId = match ? decodeURIComponent(match[1]) : adminId;
          const prRes = await db.query(
            `SELECT id, email, role, avatar_url FROM public.profiles WHERE id = $1::uuid`,
            [qId]
          );
          return new Response(JSON.stringify(prRes.rows), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (url.includes('/rest/v1/subscribed_websites')) {
          const userMatch = url.match(/user_id=eq\.([^&]+)/);
          const storeMatch = url.match(/store_id=eq\.([^&]+)/);
          if (userMatch) {
            const r = await db.query(
              `SELECT id, user_id, store_id, config FROM public.subscribed_websites WHERE user_id = $1::uuid`,
              [decodeURIComponent(userMatch[1])]
            );
            return new Response(JSON.stringify(r.rows), {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            });
          }
          if (storeMatch) {
            const r = await db.query(
              `SELECT id, user_id, store_id, config FROM public.subscribed_websites WHERE store_id = $1::uuid`,
              [decodeURIComponent(storeMatch[1])]
            );
            return new Response(JSON.stringify(r.rows), {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            });
          }
          return new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
        if (url.includes('/rest/v1/products')) {
          return new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
        if (url.includes('/rest/v1/orders')) {
          return new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
        if (url.includes('/rest/v1/stores')) {
          return new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
        if (url.endsWith('/rest/v1/rpc/admin_get_website_storage_cleanup_job')) {
          const r = await db.query<{ res: any }>(
            `SELECT public.admin_get_website_storage_cleanup_job($1::uuid, $2::uuid) AS res`,
            [bodyObj.p_admin_id, bodyObj.p_website_id]
          );
          return new Response(JSON.stringify(r.rows[0]?.res), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (url.includes('/storage/v1/object/list/website-assets')) {
          const prefix = String(bodyObj?.prefix || '');
          listPrefixes.push(prefix);
          const entries = (opts?.extraStorageGeneralPaths || [])
            .filter((p) => p.startsWith(`${prefix}/`))
            .map((p) => ({ id: `obj-${p}`, name: p.slice(prefix.length + 1) }));
          return new Response(JSON.stringify(entries), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (url.endsWith('/rest/v1/rpc/admin_verify_storage_paths_for_deletion')) {
          const r = await db.query<{ res: any }>(
            `SELECT public.admin_verify_storage_paths_for_deletion($1::uuid, $2::jsonb, $3::uuid, $4::uuid) AS res`,
            [
              bodyObj.p_admin_id,
              JSON.stringify(bodyObj.p_candidate_paths || []),
              bodyObj.p_exclude_website_id || null,
              bodyObj.p_verification_token || null,
            ]
          );
          return new Response(JSON.stringify(r.rows[0]?.res), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (url.includes('/storage/v1/object/website-assets') && (init?.method || 'GET').toUpperCase() === 'DELETE') {
          const prefixes: string[] = Array.isArray(bodyObj?.prefixes) ? bodyObj.prefixes : [];
          deletedFromStorage.push(...prefixes);
          return new Response(
            JSON.stringify(prefixes.map((p) => ({ name: p }))),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (url.endsWith('/rest/v1/rpc/admin_record_website_storage_cleanup_result')) {
          const r = await db.query<{ res: any }>(
            `SELECT public.admin_record_website_storage_cleanup_result($1::uuid, $2::uuid, $3::text, $4::integer, $5::jsonb, $6::text, $7::jsonb, $8::jsonb, $9::uuid) AS res`,
            [
              bodyObj.p_website_id,
              bodyObj.p_admin_id,
              bodyObj.p_status,
              bodyObj.p_deleted_count ?? 0,
              JSON.stringify(bodyObj.p_failed_paths || []),
              bodyObj.p_error ?? null,
              bodyObj.p_manual_review_paths === null ? null : JSON.stringify(bodyObj.p_manual_review_paths),
              JSON.stringify(bodyObj.p_deleted_paths || []),
              bodyObj.p_verification_token || null,
            ]
          );
          return new Response(JSON.stringify(r.rows[0]?.res), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }) as typeof fetch;

      try {
        const req = new EventEmitter() as any;
        req.method = 'POST';
        req.url = '/api/admin-website-action';
        req.headers = {
          'content-type': 'application/json',
          origin: 'https://app.amaas.xyz',
          authorization: `Bearer ${apiToken}`,
        };
        req.body = { action: 'retry_storage_cleanup', websiteId: targetWebsiteId };
        req.socket = { remoteAddress: '203.0.113.100' };
        let rawBody = '';
        const headers: Record<string, string> = {};
        const res = {
          statusCode: 200,
          setHeader: (k: string, v: string) => { headers[k.toLowerCase()] = String(v); },
          getHeader: (k: string) => headers[k.toLowerCase()],
          end: (chunk?: string | Buffer) => { if (chunk) rawBody += chunk.toString(); },
        } as any;
        await adminWebsiteActionHandler(req, res);
        return {
          statusCode: res.statusCode,
          json: JSON.parse(rawBody),
          deletedFromStorage,
          listPrefixes,
        };
      } finally {
        globalThis.fetch = prevFetch;
        Object.assign(process.env, prevEnv);
      }
    };

    await test('13. Reproduces Production 20261123/20261130 manual_review_required lock on fortyninee & fortynine, and proves 20261201 + API fix clears both in 1 retry', async (db) => {
      await setupFullEnv(db);
      await db.exec(migration20261130);

      const owner1 = '5984d0d5-fa62-42b9-bf32-8e2b954e2547';
      const site1 = '66666666-6666-4666-8666-666666666601';
      const job1Path = `${owner1}/general/logos/1793803079022-g5s58f-file_00000000dd68820bac02e95d065d31e.png`;

      const owner2 = '2445ac31-fd81-464f-878a-811eeb7ebc63';
      const site2 = '66666666-6666-4666-8666-666666666602';
      const job2Hero = `${owner2}/general/heroes/1793620856941-71mupk-1000069175.png`;
      const job2Logo = `${owner2}/general/logos/1793620769739-jjt50j-1000081946.png`;

      await db.exec(`
        INSERT INTO auth.users (id, email) VALUES
          ('${adminId}', 'official.amaas.dev@gmail.com'),
          ('${owner1}', 'owner1@test.com'),
          ('${owner2}', 'owner2@test.com')
        ON CONFLICT (id) DO NOTHING;
        UPDATE public.profiles SET role = 'admin' WHERE id = '${adminId}';

        INSERT INTO public.website_deletion_storage_cleanups (
          website_id, admin_id, owner_user_id, subdomain, business_name,
          cleanup_scope_prefixes, cleanup_object_paths, preserved_reference_paths,
          manual_review_paths, manual_review_required, cleanup_status, attempt_count
        ) VALUES
        (
          '${site1}', '${adminId}', '${owner1}', 'fortyninee', 'Forty Nine E',
          to_jsonb(ARRAY['${owner1}/${site1}']), '[]'::jsonb, '[]'::jsonb,
          to_jsonb(ARRAY['${job1Path}']), true, 'manual_review_required', 6
        ),
        (
          '${site2}', '${adminId}', '${owner2}', 'fortynine', 'Forty Nine',
          to_jsonb(ARRAY['${owner2}/${site2}']), '[]'::jsonb, '[]'::jsonb,
          to_jsonb(ARRAY['${job2Hero}', '${job2Logo}']), true, 'manual_review_required', 4
        );
      `);

      // A) Prove the pre-20261201 Production SQL bug on Job 1: even when API promotes & deletes job1Path,
      //    20261123's admin_record_website_storage_cleanup_result evaluates v_next_manual_paths while r.status is still 'reserved',
      //    forcing DB cleanup_status back to 'manual_review_required' and keeping job1Path in manual_review_paths!
      const preFixAttempt = await invokeRetryAgainstDb(db, site1);
      assert.equal(preFixAttempt.statusCode, 200);
      assert.deepEqual(preFixAttempt.deletedFromStorage, [job1Path]);
      const dbBefore20261201 = (await db.query<{ cleanup_status: string; manual_review_paths: string[] }>(`
        SELECT cleanup_status, manual_review_paths FROM public.website_deletion_storage_cleanups WHERE website_id = '${site1}';
      `)).rows[0];
      assert.equal(dbBefore20261201.cleanup_status, 'manual_review_required');
      assert.deepEqual(dbBefore20261201.manual_review_paths, [job1Path]);
      // And API now accurately reconciles response with DB status instead of misreporting completed
      assert.equal(preFixAttempt.json.cleanupStatus, 'manual_review_required');

      // B) Apply 20261201_fix_storage_cleanup_retry_recording.sql and retry Job 2 (fresh un-deleted manual_review_required job)
      await db.exec(migration20261201);

      const job2Attempt = await invokeRetryAgainstDb(db, site2);
      assert.equal(job2Attempt.statusCode, 200);
      assert.equal(job2Attempt.json.code, 'STORAGE_CLEANUP_COMPLETED');
      assert.equal(job2Attempt.json.cleanupStatus, 'completed');
      assert.equal(job2Attempt.json.manualReviewRequired, false);
      assert.deepEqual(job2Attempt.json.manualReviewAssetPaths, []);
      assert.deepEqual(job2Attempt.deletedFromStorage.sort(), [job2Hero, job2Logo].sort());
      // Must NOT blindly list owner/general
      assert.ok(!job2Attempt.listPrefixes.some((p) => p.endsWith('/general')));

      const job2Db = (await db.query<{
        cleanup_status: string;
        manual_review_required: boolean;
        manual_review_paths: string[];
        deleted_object_paths: string[];
        deleted_objects_count: number;
      }>(`
        SELECT cleanup_status, manual_review_required, manual_review_paths, deleted_object_paths, deleted_objects_count
        FROM public.website_deletion_storage_cleanups WHERE website_id = '${site2}';
      `)).rows[0];
      assert.equal(job2Db.cleanup_status, 'completed');
      assert.equal(job2Db.manual_review_required, false);
      assert.deepEqual(job2Db.manual_review_paths, []);
      assert.equal(job2Db.deleted_objects_count, 2);
      assert.deepEqual(job2Db.deleted_object_paths.sort(), [job2Hero, job2Logo].sort());

      const job2ResRows = (await db.query<{ status: string }>(
        `SELECT status FROM public.storage_deletion_reservations WHERE website_id = '${site2}';`
      )).rows;
      assert.equal(job2ResRows.length, 2);
      assert.ok(job2ResRows.every((r) => r.status === 'deleted'));

      // C) Retry Job 1 (which already deleted Storage object in step A) -> clears cleanly without duplicate Storage DELETE
      const job1Clear = await invokeRetryAgainstDb(db, site1);
      assert.equal(job1Clear.statusCode, 200);
      assert.equal(job1Clear.json.cleanupStatus, 'completed');
      assert.equal(job1Clear.json.manualReviewRequired, false);
      assert.deepEqual(job1Clear.deletedFromStorage, []);
    });

    await test('14. Security guard: retry_storage_cleanup protects sibling-referenced general/ paths, foreign paths, quarantined manual_review reservations, and unrelated owner/general uploads', async (db) => {
      await setupFullEnv(db);
      await db.exec(migration20261130);
      await db.exec(migration20261201);

      const ownerA = '2445ac31-fd81-464f-878a-811eeb7ebc63';
      const ownerB = '99999999-9999-4999-8999-999999999999';
      const delSiteId = '77777777-7777-4777-8777-777777777701';
      const survSiteId = '77777777-7777-4777-8777-777777777702';
      const survStoreId = '77777777-7777-4777-8777-777777777703';

      const exclusiveGeneralPath = `${ownerA}/general/heroes/exclusive.png`;
      const sharedSiblingGeneralPath = `${ownerA}/general/logos/shared-by-sibling.png`;
      const foreignOwnerGeneralPath = `${ownerB}/general/logos/foreign.png`;
      const quarantinedGeneralPath = `${ownerA}/general/heroes/timed-out-previously.png`;
      const unrelatedGeneralUpload = `${ownerA}/general/logos/unsaved-other-site.png`;

      await db.exec(`
        INSERT INTO auth.users (id, email) VALUES
          ('${adminId}', 'official.amaas.dev@gmail.com'),
          ('${ownerA}', 'ownerA@test.com'),
          ('${ownerB}', 'ownerB@test.com')
        ON CONFLICT (id) DO NOTHING;
        UPDATE public.profiles SET role = 'admin' WHERE id = '${adminId}';

        INSERT INTO public.stores (id, owner_id, name, slug)
        VALUES ('${survStoreId}', '${ownerA}', 'Surviving Store', 'surv-store');

        INSERT INTO public.subscribed_websites (id, user_id, store_id, business_name, niche, subdomain, full_domain, payment_status, status, config)
        VALUES (
          '${survSiteId}', '${ownerA}', '${survStoreId}', 'Surviving Site', 'ecommerce', 'surv-site', 'surv-site.amaas.xyz', 'paid', 'active',
          jsonb_build_object('logoUrl', 'https://example-project.supabase.co/storage/v1/object/public/website-assets/${sharedSiblingGeneralPath}')
        );

        INSERT INTO public.website_deletion_storage_cleanups (
          website_id, admin_id, owner_user_id, preserved_store_id, is_shared_store, store_preserved,
          subdomain, business_name, cleanup_scope_prefixes, cleanup_object_paths, preserved_reference_paths,
          manual_review_paths, manual_review_required, cleanup_status, attempt_count
        ) VALUES (
          '${delSiteId}', '${adminId}', '${ownerA}', '${survStoreId}', true, true,
          'deleted-site', 'Deleted Site', to_jsonb(ARRAY['${ownerA}/${delSiteId}']),
          '[]'::jsonb, '[]'::jsonb,
          to_jsonb(ARRAY['${exclusiveGeneralPath}', '${sharedSiblingGeneralPath}', '${foreignOwnerGeneralPath}', '${quarantinedGeneralPath}']),
          true, 'manual_review_required', 2
        );

        INSERT INTO public.storage_deletion_reservations (
          object_path, object_path_lower, website_id, owner_user_id, status, aborted_reason
        ) VALUES (
          '${quarantinedGeneralPath}', LOWER('${quarantinedGeneralPath}'), '${delSiteId}', '${ownerA}', 'manual_review', 'Prior HTTP 504 timeout'
        );
      `);

      const out = await invokeRetryAgainstDb(db, delSiteId, {
        extraStorageGeneralPaths: [unrelatedGeneralUpload],
      });

      assert.equal(out.statusCode, 200);
      // Only the truly exclusive owner general path was deleted
      assert.deepEqual(out.deletedFromStorage, [exclusiveGeneralPath]);
      assert.ok(!out.deletedFromStorage.includes(sharedSiblingGeneralPath));
      assert.ok(!out.deletedFromStorage.includes(foreignOwnerGeneralPath));
      assert.ok(!out.deletedFromStorage.includes(quarantinedGeneralPath));
      assert.ok(!out.deletedFromStorage.includes(unrelatedGeneralUpload));

      // Foreign path + quarantined manual_review reservation stay held in manual_review_required
      assert.equal(out.json.cleanupStatus, 'manual_review_required');
      assert.equal(out.json.manualReviewRequired, true);
      assert.deepEqual(out.json.manualReviewAssetPaths.sort(), [foreignOwnerGeneralPath, quarantinedGeneralPath].sort());
      // Shared sibling reference is recorded in preservedReferencedAssetPaths
      assert.ok(out.json.preservedReferencedAssetPaths.includes(sharedSiblingGeneralPath));
    });
  };

  await runGeneralManualReviewRetryRegressionTests();

  console.log(`\nTest Summary: ${passed} / ${total} passed.`);
  if (passed !== total) {
    process.exit(1);
  }
}

runStorageConcurrencyTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
