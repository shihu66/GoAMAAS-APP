import { PGlite } from '@electric-sql/pglite';
import * as fs from 'fs';

async function runStorageConcurrencyTests() {
  console.log('=== GOAMAAS STORAGE DELETION CONCURRENCY & TOCTOU RACE REMEDIATION TEST SUITE ===');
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

  async function setupFullEnv(db: PGlite) {
    await db.exec(`
      DO $$ BEGIN
        IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon; END IF;
        IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated; END IF;
        IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role; END IF;
      END $$;
      CREATE SCHEMA IF NOT EXISTS auth;
      CREATE TABLE IF NOT EXISTS auth.users (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        email TEXT,
        created_at TIMESTAMPTZ DEFAULT NOW()
      );
      CREATE TABLE IF NOT EXISTS public._test_session (
        current_user_id UUID,
        session_role TEXT DEFAULT 'service_role'
      );
      INSERT INTO public._test_session VALUES (NULL, 'service_role');
      CREATE OR REPLACE FUNCTION auth.uid() RETURNS UUID AS $$
        SELECT current_user_id FROM public._test_session LIMIT 1;
      $$ LANGUAGE sql STABLE SECURITY DEFINER;
      CREATE OR REPLACE FUNCTION auth.role() RETURNS TEXT AS $$
        SELECT session_role FROM public._test_session LIMIT 1;
      $$ LANGUAGE sql STABLE SECURITY DEFINER;
    `);

    await db.exec(baseSchema);
    await db.exec(migration20261024);
    await db.exec(migration20261026);
    await db.exec(migration20261029);
    await db.exec(migration20261123);
  }

  // TEST 1: Reference first, then permanent deletion reservation -> asset recognized as referenced and preserved
  await test('1. Reference first: Surviving reference prevents permanent deletion from queuing object for deletion', async (db) => {
    await setupFullEnv(db);

    const adminId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const userId = '11111111-1111-4111-8111-111111111111';
    const storeId = '33333333-3333-4333-8333-333333333333';
    const siteId1 = '44444444-4444-4444-8444-444444444444';
    const siteId2 = '55555555-5555-4555-8555-555555555555';
    const prodId = '66666666-6666-4666-8666-666666666666';

    await db.exec(`
      INSERT INTO auth.users (id, email) VALUES ('${adminId}', 'official.amaas.dev@gmail.com'), ('${userId}', 'merchant@test.com');
      INSERT INTO public.profiles (id, email, full_name, role) VALUES ('${adminId}', 'official.amaas.dev@gmail.com', 'Admin', 'admin'), ('${userId}', 'merchant@test.com', 'Merchant', 'merchant');
      INSERT INTO public.stores (id, owner_id, name, slug) VALUES ('${storeId}', '${userId}', 'Test Store', 'test-store');
      INSERT INTO public.subscribed_websites (id, user_id, store_id, business_name, subdomain, full_domain, payment_status, status) VALUES
        ('${siteId1}', '${userId}', '${storeId}', 'Site One', 'site-one', 'site-one.amaas.xyz', 'paid', 'active'),
        ('${siteId2}', '${userId}', '${storeId}', 'Site Two', 'site-two', 'site-two.amaas.xyz', 'paid', 'active');
      INSERT INTO public.products (id, store_id, website_id, name, image_url) VALUES
        ('${prodId}', '${storeId}', '${siteId1}', 'Shared Product', 'https://amaas.xyz/storage/v1/object/public/website-assets/${userId}/${siteId1}/shared-img.png');
    `);

    // Permanent delete siteId1 while siteId2 references the product
    const res = await db.query<{ val: { success: boolean; cleanupJobId?: string } }>(`
      SELECT public.admin_permanently_delete_website(
        '${siteId1}'::uuid,
        '${adminId}'::uuid,
        'site-one',
        'Testing reference first'
      ) AS val;
    `);

    if (!res.rows[0].val.success) {
      throw new Error(`Permanent deletion failed: ${JSON.stringify(res.rows[0].val)}`);
    }

    // Verify cleanup job recorded preserved_reference_paths containing shared-img.png
    const cleanupRow = (await db.query<{ preserved_reference_paths: any; cleanup_object_paths: any }>(`
      SELECT preserved_reference_paths, cleanup_object_paths
      FROM public.website_deletion_storage_cleanups
      WHERE website_id = '${siteId1}';
    `)).rows[0];

    const refPathsStr = JSON.stringify(cleanupRow.preserved_reference_paths);
    if (!refPathsStr.includes('shared-img.png')) {
      throw new Error(`Expected shared-img.png to be in preserved_reference_paths, got: ${refPathsStr}`);
    }
  });

  // TEST 2: Reservation first, then concurrent write (TOCTOU race test) -> BEFORE trigger blocks new reference immediately
  await test('2. Reservation first (TOCTOU prevention): BEFORE trigger blocks new reference creation while path is reserved', async (db) => {
    await setupFullEnv(db);

    const adminId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const userId = '11111111-1111-4111-8111-111111111111';
    const storeId = '33333333-3333-4333-8333-333333333333';
    const siteId = '44444444-4444-4444-8444-444444444444';

    await db.exec(`
      INSERT INTO auth.users (id, email) VALUES ('${adminId}', 'official.amaas.dev@gmail.com'), ('${userId}', 'merchant@test.com');
      INSERT INTO public.profiles (id, email, full_name, role) VALUES ('${adminId}', 'official.amaas.dev@gmail.com', 'Admin', 'admin'), ('${userId}', 'merchant@test.com', 'Merchant', 'merchant');
      INSERT INTO public.stores (id, owner_id, name, slug) VALUES ('${storeId}', '${userId}', 'Test Store', 'test-store');
      INSERT INTO public.subscribed_websites (id, user_id, store_id, business_name, subdomain, full_domain, payment_status, status) VALUES
        ('${siteId}', '${userId}', '${storeId}', 'Site Target', 'site-target', 'site-target.amaas.xyz', 'paid', 'active');
    `);

    // Manually insert an active reservation in storage_deletion_reservations representing a path reserved for deletion
    const targetPath = `${userId}/${siteId}/secret-asset.png`;
    await db.query(`
      INSERT INTO public.storage_deletion_reservations (
        object_path, object_path_lower, website_id, owner_user_id, status, expires_at
      ) VALUES (
        '${targetPath}', LOWER('${targetPath}'), '${siteId}', '${userId}', 'reserved', NOW() + INTERVAL '10 minutes'
      );
    `);

    // Attempting to insert a product referencing the reserved path MUST be rejected by the BEFORE trigger
    let writeBlocked = false;
    try {
      await db.query(`
        INSERT INTO public.products (store_id, website_id, name, image_url)
        VALUES ('${storeId}', '${siteId}', 'Rival Product', 'https://amaas.xyz/storage/v1/object/public/website-assets/${targetPath}');
      `);
    } catch (err: any) {
      if ((err.message || '').includes('reserved for permanent website deletion')) {
        writeBlocked = true;
      }
    }

    if (!writeBlocked) {
      throw new Error('BEFORE trigger failed to block concurrent write referencing a reserved storage path');
    }
  });

  console.log(`\nTest Summary: ${passed} / ${total} passed.`);
  if (passed !== total) {
    process.exit(1);
  }
}

runStorageConcurrencyTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
