/**
 * Offline Regression Suite: Multi-Category Website Scope, Migration & Subscription Visibility
 *
 * Covers all 10 required scenarios using:
 *   1. Real PostgreSQL execution via @electric-sql/pglite against:
 *        - proposed_migrations/20261217_multi_category_products_consolidated.sql
 *        - proposed_migrations/20261217_multi_category_products_consolidated_rollback.sql
 *        - proposed_migrations/20261217_multi_category_products_verification_and_tests.sql
 *   2. Pure frontend category-scope helpers in src/lib/productCategories.ts
 *   3. Public storefront resolver API handler api/resolve-tenant.ts (mocked fetch, zero network)
 */

import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { PGlite } from '@electric-sql/pglite';

import resolveTenantHandler from '../api/resolve-tenant';
import {
  buildStorefrontCategorySummaries,
  countProductsPerCategory,
  detachDeletedCategoryFromProducts,
  doesProductBelongToCategory,
  getCategoryScopeLabel,
  isProductCompatibleWithCategory,
  partitionCategoriesByProductCompatibility,
  resolveAllProductCategoryMatches,
  sanitizeCategoriesForTenant,
} from '../src/lib/productCategories';
import type { ProductCategory } from '../src/types';

const FORWARD_SQL_PATH = path.resolve(
  'proposed_migrations/20261217_multi_category_products_consolidated.sql'
);
const ROLLBACK_SQL_PATH = path.resolve(
  'proposed_migrations/20261217_multi_category_products_consolidated_rollback.sql'
);
const VERIFY_SQL_PATH = path.resolve(
  'proposed_migrations/20261217_multi_category_products_verification_and_tests.sql'
);

const FORWARD_SQL = fs.readFileSync(FORWARD_SQL_PATH, 'utf8');
const ROLLBACK_SQL = fs.readFileSync(ROLLBACK_SQL_PATH, 'utf8');
const VERIFY_SQL = fs.readFileSync(VERIFY_SQL_PATH, 'utf8');

function extractPartDSql(fullVerifySql: string): string {
  const marker = '-- PART D:';
  const idx = fullVerifySql.indexOf(marker);
  assert.ok(idx !== -1, 'Expected PART D marker in verification SQL');
  return fullVerifySql.slice(idx);
}

function makeFakeJwt(payload: Record<string, unknown>): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${header}.${body}.offline_test_sig`;
}

async function invokeHandler(
  handler: (req: any, res: any) => Promise<any> | any,
  opts: { method?: string; url: string; headers?: Record<string, string> }
): Promise<{ statusCode: number; headers: Record<string, string>; body: any }> {
  const headers: Record<string, string> = {};
  let rawBody = '';
  const parsedUrl = new URL(opts.url, 'https://app.amaas.xyz');
  const query: Record<string, string> = {};
  parsedUrl.searchParams.forEach((v, k) => {
    query[k] = v;
  });

  const req: any = {
    method: opts.method || 'GET',
    url: opts.url,
    query,
    headers: {
      host: 'app.amaas.xyz',
      'x-forwarded-host': 'app.amaas.xyz',
      ...(opts.headers || {}),
    },
    socket: { remoteAddress: '127.0.0.1' },
  };

  const res: any = {
    statusCode: 200,
    setHeader(name: string, value: string | string[]) {
      headers[name.toLowerCase()] = Array.isArray(value) ? value.join(', ') : String(value);
    },
    getHeader(name: string) {
      return headers[name.toLowerCase()];
    },
    end(chunk?: string | Buffer) {
      if (chunk !== undefined) rawBody += String(chunk);
    },
  };

  await handler(req, res);
  let body: any = rawBody;
  try {
    body = rawBody ? JSON.parse(rawBody) : null;
  } catch {
    body = rawBody;
  }
  return { statusCode: res.statusCode, headers, body };
}

async function execCollectingNotices(
  db: PGlite,
  sql: string
): Promise<{ notices: string[]; queryRows: any[][] }> {
  const notices: string[] = [];
  const results = await db.exec(sql, {
    onNotice: (notice) => {
      if (notice?.message) notices.push(notice.message);
    },
  });
  return {
    notices,
    queryRows: (results || []).map((r: any) => r.rows || []),
  };
}

async function createBaselineDb(): Promise<PGlite> {
  const db = new PGlite();

  await db.exec(`
    DO $$
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'postgres') THEN
        CREATE ROLE postgres SUPERUSER LOGIN;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'anon') THEN
        CREATE ROLE anon NOLOGIN;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'authenticated') THEN
        CREATE ROLE authenticated NOLOGIN;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'service_role') THEN
        CREATE ROLE service_role NOLOGIN BYPASSRLS;
      END IF;
    END $$;

    SET ROLE postgres;

    CREATE SCHEMA IF NOT EXISTS auth;
    GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
    GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;

    CREATE TABLE auth.users (
      id uuid PRIMARY KEY,
      email text
    );

    CREATE OR REPLACE FUNCTION auth.uid()
    RETURNS uuid
    LANGUAGE sql
    STABLE
    AS $$
      SELECT NULLIF(
        COALESCE(
          NULLIF(current_setting('request.jwt.claim.sub', true), ''),
          (NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')
        ),
        ''
      )::uuid;
    $$;
    GRANT EXECUTE ON FUNCTION auth.uid() TO anon, authenticated, service_role;

    CREATE TABLE public.profiles (
      id uuid PRIMARY KEY,
      role text NOT NULL DEFAULT 'merchant'
    );

    CREATE TABLE public.stores (
      id uuid PRIMARY KEY,
      owner_id uuid NOT NULL,
      name text NOT NULL DEFAULT 'Store',
      slug text NOT NULL DEFAULT ''
    );

    CREATE TABLE public.store_members (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      store_id uuid NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
      user_id uuid,
      status text NOT NULL DEFAULT 'active'
    );

    CREATE TABLE public.subscribed_websites (
      id uuid PRIMARY KEY,
      user_id uuid,
      store_id uuid REFERENCES public.stores(id) ON DELETE SET NULL,
      business_name text NOT NULL DEFAULT 'Site',
      niche text NOT NULL DEFAULT 'ecommerce',
      subdomain text NOT NULL,
      full_domain text NOT NULL DEFAULT '',
      template_id text NOT NULL DEFAULT 'tpl-1',
      template_name text NOT NULL DEFAULT 'Modern',
      status text NOT NULL DEFAULT 'active',
      payment_status text NOT NULL DEFAULT 'paid',
      deployment_status text NOT NULL DEFAULT 'live',
      current_period_end timestamptz NOT NULL,
      grace_period_end timestamptz
    );

    CREATE TABLE public.products (
      id uuid PRIMARY KEY,
      store_id uuid NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
      website_id uuid REFERENCES public.subscribed_websites(id) ON DELETE CASCADE,
      name text NOT NULL,
      sku text DEFAULT '',
      category text,
      price numeric NOT NULL DEFAULT 0,
      stock integer NOT NULL DEFAULT 0,
      status text NOT NULL DEFAULT 'active',
      is_visible boolean NOT NULL DEFAULT true
    );

    -- Existing sentinel trigger & RLS policy on public.products to verify zero mutation
    CREATE OR REPLACE FUNCTION public.test_products_noop_trigger()
    RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      RETURN NEW;
    END;
    $$;

    CREATE TRIGGER trg_test_products_sentinel
      BEFORE UPDATE ON public.products
      FOR EACH ROW EXECUTE FUNCTION public.test_products_noop_trigger();

    ALTER TABLE public.products ENABLE ROW LEVEL SECURITY;

    CREATE OR REPLACE FUNCTION public.is_admin()
    RETURNS boolean
    LANGUAGE sql
    STABLE
    SECURITY DEFINER
    SET search_path = public, pg_temp
    AS $$
      SELECT EXISTS (
        SELECT 1 FROM public.profiles p
        WHERE p.id = auth.uid() AND p.role IN ('admin', 'super_admin')
      );
    $$;
    GRANT EXECUTE ON FUNCTION public.is_admin() TO anon, authenticated, service_role;

    CREATE OR REPLACE FUNCTION public.can_access_store(p_store_id uuid)
    RETURNS boolean
    LANGUAGE sql
    STABLE
    SECURITY DEFINER
    SET search_path = public, pg_temp
    AS $$
      SELECT EXISTS (
        SELECT 1 FROM public.stores s
        WHERE s.id = p_store_id AND s.owner_id = auth.uid()
      ) OR EXISTS (
        SELECT 1 FROM public.store_members sm
        WHERE sm.store_id = p_store_id AND sm.user_id = auth.uid() AND sm.status = 'active'
      ) OR public.is_admin();
    $$;
    GRANT EXECUTE ON FUNCTION public.can_access_store(uuid) TO anon, authenticated, service_role;

    CREATE OR REPLACE FUNCTION public.can_manage_store(p_store_id uuid)
    RETURNS boolean
    LANGUAGE sql
    STABLE
    SECURITY DEFINER
    SET search_path = public, pg_temp
    AS $$
      SELECT public.can_access_store(p_store_id);
    $$;
    GRANT EXECUTE ON FUNCTION public.can_manage_store(uuid) TO anon, authenticated, service_role;

    CREATE POLICY test_products_owner_select ON public.products
      FOR SELECT TO authenticated USING (public.can_access_store(store_id));
    GRANT SELECT, INSERT, UPDATE, DELETE ON public.products TO authenticated;
    GRANT ALL ON public.products TO service_role;
  `);

  return db;
}

const OWNER_A = '10000000-0000-4000-8000-000000000001';
const OWNER_B = '10000000-0000-4000-8000-000000000002';
const STORE_A = '20000000-0000-4000-8000-000000000001';
const STORE_B = '20000000-0000-4000-8000-000000000002';
const SITE_A1 = '30000000-0000-4000-8000-000000000001';
const SITE_A2 = '30000000-0000-4000-8000-000000000002';
const SITE_B1 = '30000000-0000-4000-8000-000000000003';
const PROD_LEGACY_NULL = '40000000-0000-4000-8000-000000000001';
const PROD_A1 = '40000000-0000-4000-8000-000000000002';
const PROD_A2 = '40000000-0000-4000-8000-000000000003';
const PROD_B1 = '40000000-0000-4000-8000-000000000004';
const CAT_STORE = '50000000-0000-4000-8000-000000000001';
const CAT_SITE_A1 = '50000000-0000-4000-8000-000000000002';
const CAT_SITE_A2 = '50000000-0000-4000-8000-000000000003';
const CAT_STORE_B = '50000000-0000-4000-8000-000000000004';

const nowIso = new Date().toISOString();

function makeCat(
  id: string,
  name: string,
  slug: string,
  storeId = STORE_A,
  websiteId?: string
): ProductCategory {
  return {
    id,
    storeId,
    ...(websiteId ? { websiteId } : {}),
    name,
    slug,
    description: '',
    sortOrder: 0,
    isActive: true,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}

let passed = 0;
let failed = 0;

async function check(name: string, fn: () => Promise<void> | void): Promise<void> {
  try {
    await fn();
    passed += 1;
    console.log(`PASS: ${name}`);
  } catch (err: any) {
    failed += 1;
    console.error(`FAIL: ${name}`);
    console.error(err?.stack || err);
  }
}

async function seedStoresAndSites(db: PGlite): Promise<void> {
  await db.exec(`
    INSERT INTO auth.users (id, email) VALUES
      ('${OWNER_A}', 'ownera@example.test'),
      ('${OWNER_B}', 'ownerb@example.test');
    INSERT INTO public.stores (id, owner_id, name, slug) VALUES
      ('${STORE_A}', '${OWNER_A}', 'Store A', 'store-a'),
      ('${STORE_B}', '${OWNER_B}', 'Store B', 'store-b');
    INSERT INTO public.subscribed_websites (
      id, user_id, store_id, business_name, subdomain, full_domain,
      status, payment_status, deployment_status, current_period_end, grace_period_end
    ) VALUES
      ('${SITE_A1}', '${OWNER_A}', '${STORE_A}', 'Alpha Shop', 'alpha', 'alpha.goamaas.test',
       'active', 'paid', 'live', NOW() + INTERVAL '30 days', NOW() + INTERVAL '35 days'),
      ('${SITE_A2}', '${OWNER_A}', '${STORE_A}', 'Beta Shop', 'beta', 'beta.goamaas.test',
       'active', 'paid', 'live', NOW() + INTERVAL '30 days', NOW() + INTERVAL '35 days'),
      ('${SITE_B1}', '${OWNER_B}', '${STORE_B}', 'Tenant B Shop', 'tenantb', 'tenantb.goamaas.test',
       'active', 'paid', 'live', NOW() + INTERVAL '30 days', NOW() + INTERVAL '35 days');
    INSERT INTO public.products (id, store_id, website_id, name, category, price, stock, status, is_visible) VALUES
      ('${PROD_LEGACY_NULL}', '${STORE_A}', NULL, 'Legacy Shared Tee', 'Electronics, Accessories', 500, 5, 'active', true),
      ('${PROD_A1}', '${STORE_A}', '${SITE_A1}', 'Alpha Phone', 'General', 12000, 3, 'active', true),
      ('${PROD_A2}', '${STORE_A}', '${SITE_A2}', 'Beta Watch', 'Uncategorized', 3500, 4, 'active', true),
      ('${PROD_B1}', '${STORE_B}', '${SITE_B1}', 'Tenant B Bag', 'Bags', 1500, 2, 'active', true);
  `);
}

async function main(): Promise<void> {
  // --------------------------------------------------------------------------
  // 1. Static / TS helper scenarios (1, 2, 3, 4, 5, 6, 7, 10)
  // --------------------------------------------------------------------------
  const catStore = makeCat(CAT_STORE, 'Shared Deals', 'shared-deals', STORE_A, undefined);
  const catA1 = makeCat(CAT_SITE_A1, 'Alpha Exclusives', 'alpha-exclusives', STORE_A, SITE_A1);
  const catA2 = makeCat(CAT_SITE_A2, 'Alpha Exclusives', 'alpha-exclusives-2', STORE_A, SITE_A2);
  const catB = makeCat(CAT_STORE_B, 'Shared Deals', 'shared-deals', STORE_B, undefined);
  const allCats = [catStore, catA1, catA2, catB];

  await check('TS [1/2/3/4/10]: isProductCompatibleWithCategory enforces store, website, and NULL legacy scopes', () => {
    // Store-level works for siteA1, siteA2, and NULL website in Store A
    assert.equal(isProductCompatibleWithCategory({ storeId: STORE_A, websiteId: SITE_A1 }, catStore), true);
    assert.equal(isProductCompatibleWithCategory({ storeId: STORE_A, websiteId: SITE_A2 }, catStore), true);
    assert.equal(isProductCompatibleWithCategory({ storeId: STORE_A, websiteId: null }, catStore), true);
    assert.equal(isProductCompatibleWithCategory({ storeId: STORE_A, websiteId: undefined }, catStore), true);

    // Website-specific matches exact website only
    assert.equal(isProductCompatibleWithCategory({ storeId: STORE_A, websiteId: SITE_A1 }, catA1), true);
    assert.equal(isProductCompatibleWithCategory({ storeId: STORE_A, websiteId: SITE_A2 }, catA1), false);
    assert.equal(isProductCompatibleWithCategory({ storeId: STORE_A, websiteId: null }, catA1), false);

    // Cross-tenant rejected
    assert.equal(isProductCompatibleWithCategory({ storeId: STORE_A, websiteId: SITE_A1 }, catB), false);
    assert.equal(isProductCompatibleWithCategory({ storeId: STORE_B, websiteId: SITE_B1 }, catStore), false);

    // Labels
    assert.equal(getCategoryScopeLabel(catStore, [{ id: SITE_A1, businessName: 'Alpha' }]), 'Store-level');
    assert.equal(getCategoryScopeLabel(catA1, [{ id: SITE_A1, businessName: 'Alpha' }]), 'Alpha');
  });

  await check('TS [4/6]: legacy text fallback respects enforceLegacyScope while preserving explicit categoryIds', () => {
    const legacyNullProd = {
      id: PROD_LEGACY_NULL,
      storeId: STORE_A,
      websiteId: null,
      category: 'Alpha Exclusives, Shared Deals',
    };
    const scopedMatches = resolveAllProductCategoryMatches(legacyNullProd, [catStore, catA1], {
      enforceLegacyScope: true,
    });
    assert.deepEqual(
      scopedMatches.map((c) => c.id),
      [CAT_STORE],
      'NULL-website legacy product must not match siteA1-only category by text when enforceLegacyScope=true'
    );

    // Explicit legacy/drifted assignment MUST remain visible (never silently hidden)
    const explicitDrifted = {
      id: PROD_A2,
      storeId: STORE_A,
      websiteId: SITE_A2,
      categoryIds: [CAT_STORE, CAT_SITE_A1],
    };
    const explicitMatches = resolveAllProductCategoryMatches(explicitDrifted, [catStore, catA1], {
      enforceLegacyScope: true,
    });
    assert.deepEqual(explicitMatches.map((c) => c.id), [CAT_STORE, CAT_SITE_A1]);
    assert.equal(doesProductBelongToCategory(explicitDrifted, catA1, { enforceLegacyScope: true }), true);

    // partitionCategoriesByProductCompatibility flags incompatible category for reassignment to SITE_A2
    const part = partitionCategoriesByProductCompatibility(
      [CAT_STORE, CAT_SITE_A1],
      [catStore, catA1, catA2],
      SITE_A2,
      STORE_A
    );
    assert.deepEqual(part.compatibleIds, [CAT_STORE]);
    assert.deepEqual(part.incompatibleIds, [CAT_SITE_A1]);
  });

  await check('TS [1]: storefront scoping & countProductsPerCategory across 2 websites', () => {
    const siteA1Cats = sanitizeCategoriesForTenant(allCats, { storeId: STORE_A, websiteId: SITE_A1 });
    assert.deepEqual(siteA1Cats.map((c) => c.id).sort(), [CAT_STORE, CAT_SITE_A1].sort());

    const siteA2Cats = sanitizeCategoriesForTenant(allCats, { storeId: STORE_A, websiteId: SITE_A2 });
    assert.deepEqual(siteA2Cats.map((c) => c.id).sort(), [CAT_STORE, CAT_SITE_A2].sort());

    const summariesA1 = buildStorefrontCategorySummaries({
      categories: allCats,
      storeId: STORE_A,
      websiteId: SITE_A1,
      products: [
        { id: PROD_A1, name: 'Phone', priceNumeric: 100, isVisible: true, categoryIds: [CAT_STORE, CAT_SITE_A1] } as any,
      ],
    });
    assert.equal(summariesA1.length, 2);
    assert.equal(summariesA1.every((s) => s.productCount === 1), true);

    const counts = countProductsPerCategory(
      [catStore, catA1, catA2],
      [
        { storeId: STORE_A, websiteId: SITE_A1, category: 'Alpha Exclusives' },
        { storeId: STORE_A, websiteId: SITE_A2, category: 'Alpha Exclusives' },
        { storeId: STORE_A, websiteId: null, category: 'Alpha Exclusives' },
      ],
      { enforceLegacyScope: true }
    );
    assert.equal(counts.get(CAT_SITE_A1), 1);
    assert.equal(counts.get(CAT_SITE_A2), 1);
    assert.equal(counts.get(CAT_STORE), 0);
  });

  await check('TS [7]: detachDeletedCategoryFromProducts respects store and website scope for legacy text', () => {
    const products = [
      { id: 'p-a1', storeId: STORE_A, websiteId: SITE_A1, category: 'Alpha Exclusives, Shared Deals' },
      { id: 'p-a2', storeId: STORE_A, websiteId: SITE_A2, category: 'Alpha Exclusives' },
      { id: 'p-null', storeId: STORE_A, websiteId: null, category: 'Alpha Exclusives' },
      { id: 'p-b1', storeId: STORE_B, websiteId: SITE_B1, category: 'Alpha Exclusives' },
    ];
    const { updatedProducts, affectedProductIds } = detachDeletedCategoryFromProducts(
      products,
      catA1,
      'Uncategorized',
      [catStore, catA2],
      { enforceLegacyScope: true }
    );
    assert.deepEqual(affectedProductIds, ['p-a1']);
    assert.equal(updatedProducts.find((p) => p.id === 'p-a1')?.category, 'Shared Deals');
    assert.equal(updatedProducts.find((p) => p.id === 'p-a2')?.category, 'Alpha Exclusives');
    assert.equal(updatedProducts.find((p) => p.id === 'p-null')?.category, 'Alpha Exclusives');
    assert.equal(updatedProducts.find((p) => p.id === 'p-b1')?.category, 'Alpha Exclusives');
  });

  // --------------------------------------------------------------------------
  // 2. Real PGlite: Forward migration, backfill idempotency (8), verification Part D (1-7, 9, 10), rollback (7)
  // --------------------------------------------------------------------------
  const db = await createBaselineDb();
  try {
    await seedStoresAndSites(db);

    const preProductsCols = (
      await db.query<{ col: string }>(
        `SELECT attname || ':' || format_type(atttypid, atttypmod) AS col
         FROM pg_catalog.pg_attribute
         WHERE attrelid = 'public.products'::regclass AND attnum > 0 AND NOT attisdropped
         ORDER BY attnum`
      )
    ).rows.map((r) => r.col);

    const preProductsRows = (
      await db.query(`SELECT id, store_id, website_id, name, category, status, is_visible FROM public.products ORDER BY id`)
    ).rows;

    await check('DB [1/4/7/8]: Forward migration executes cleanly, passes built-in postflight, verifies FKs & anon EXECUTE grants', async () => {
      await execCollectingNotices(db, FORWARD_SQL);

      // Marker row recorded
      const marker = await db.query<{ backfill_key: string; categories_created: number; assignments_created: number }>(
        `SELECT backfill_key, categories_created, assignments_created FROM public.product_category_migration_state`
      );
      assert.equal(marker.rows.length, 1);
      assert.equal(marker.rows[0].backfill_key, 'initial_products_category_text_backfill_v1');

      // Legacy NULL product backfilled to 2 store-level categories (Electronics, Accessories); General & Uncategorized skipped
      const storeACats = await db.query<{ name: string; website_id: string | null }>(
        `SELECT name, website_id FROM public.product_categories WHERE store_id = $1 ORDER BY name`,
        [STORE_A]
      );
      assert.deepEqual(
        storeACats.rows,
        [
          { name: 'Accessories', website_id: null },
          { name: 'Electronics', website_id: null },
        ]
      );

      // All 6 FKs must use ON DELETE CASCADE ('c')
      const fks = await db.query<{ relname: string; attname: string; confdeltype: string }>(
        `SELECT src.relname, srca.attname, con.confdeltype::text AS confdeltype
         FROM pg_catalog.pg_constraint con
         JOIN pg_catalog.pg_class src ON src.oid = con.conrelid
         JOIN pg_catalog.pg_namespace n ON n.oid = src.relnamespace
         JOIN pg_catalog.pg_attribute srca ON srca.attrelid = src.oid AND srca.attnum = con.conkey[1]
         WHERE con.contype = 'f' AND n.nspname = 'public'
           AND src.relname IN ('product_categories', 'product_category_assignments')
         ORDER BY src.relname, srca.attname`
      );
      assert.equal(fks.rows.length, 6, `Expected 6 FKs, found ${fks.rows.length}`);
      assert.ok(fks.rows.every((r) => r.confdeltype === 'c'), `All FKs must be CASCADE: ${JSON.stringify(fks.rows)}`);

      // Explicit anon EXECUTE grants on both public-read predicates
      const grants = await db.query<{ cat_ok: boolean; assign_ok: boolean; state_anon: boolean }>(
        `SELECT
          pg_catalog.has_function_privilege('anon', 'public.can_public_view_product_category(uuid,uuid,boolean)', 'EXECUTE') AS cat_ok,
          pg_catalog.has_function_privilege('anon', 'public.can_public_view_product_category_assignment(uuid,uuid,uuid,uuid)', 'EXECUTE') AS assign_ok,
          pg_catalog.has_table_privilege('anon', 'public.product_category_migration_state', 'SELECT') AS state_anon`
      );
      assert.equal(grants.rows[0].cat_ok, true);
      assert.equal(grants.rows[0].assign_ok, true);
      assert.equal(grants.rows[0].state_anon, false);
    });

    await check('DB [8]: Re-running forward migration does NOT restore intentionally removed backfill assignment', async () => {
      // Remove Accessories assignment while keeping legacy products.category text intact
      await db.query(
        `DELETE FROM public.product_category_assignments a
         USING public.product_categories c
         WHERE a.category_id = c.id AND a.product_id = $1 AND c.name = 'Accessories'`,
        [PROD_LEGACY_NULL]
      );

      const { notices } = await execCollectingNotices(db, FORWARD_SQL);
      assert.ok(
        notices.some((n) => n.toLowerCase().includes('already') || n.toLowerCase().includes('skip')),
        `Expected skip notice on repeat migration, got: ${JSON.stringify(notices)}`
      );

      const remaining = await db.query<{ name: string }>(
        `SELECT c.name
         FROM public.product_category_assignments a
         JOIN public.product_categories c ON c.id = a.category_id
         WHERE a.product_id = $1
         ORDER BY c.name`,
        [PROD_LEGACY_NULL]
      );
      assert.deepEqual(remaining.rows.map((r) => r.name), ['Electronics']);

      // Legacy products.category text must remain intact
      const prodText = await db.query<{ category: string }>(
        `SELECT category FROM public.products WHERE id = $1`,
        [PROD_LEGACY_NULL]
      );
      assert.equal(prodText.rows[0].category, 'Electronics, Accessories');
    });

    await check('DB [1-7/9/10]: Verification SQL Part D transactional suite passes end-to-end in PostgreSQL', async () => {
      const partDSql = extractPartDSql(VERIFY_SQL);
      try {
        const { notices } = await execCollectingNotices(db, partDSql);
        assert.ok(
          notices.some((n) => n.includes('PASSED')),
          `Expected Part D PASSED notice, got: ${JSON.stringify(notices)}`
        );
      } catch (err) {
        await db.exec('ROLLBACK;').catch(() => {});
        throw err;
      }
    });

    await check('DB [5/6/7]: Editing store-level category preserves NULL scope; category delete cascades assignments but keeps product', async () => {
      await db.query(
        `UPDATE public.product_categories
         SET name = 'Consumer Electronics', description = 'Updated desc'
         WHERE store_id = $1 AND name = 'Electronics'`,
        [STORE_A]
      );
      const edited = await db.query<{ name: string; website_id: string | null }>(
        `SELECT name, website_id FROM public.product_categories WHERE store_id = $1 AND name = 'Consumer Electronics'`,
        [STORE_A]
      );
      assert.equal(edited.rows.length, 1);
      assert.equal(edited.rows[0].website_id, null);

      // Deleting the category deletes its assignment but leaves the product intact
      await db.query(
        `DELETE FROM public.product_categories WHERE store_id = $1 AND name = 'Consumer Electronics'`,
        [STORE_A]
      );
      const assignCount = await db.query<{ cnt: string }>(
        `SELECT count(*)::text AS cnt FROM public.product_category_assignments WHERE product_id = $1`,
        [PROD_LEGACY_NULL]
      );
      assert.equal(assignCount.rows[0].cnt, '0');
      const prodExists = await db.query<{ cnt: string }>(
        `SELECT count(*)::text AS cnt FROM public.products WHERE id = $1`,
        [PROD_LEGACY_NULL]
      );
      assert.equal(prodExists.rows[0].cnt, '1');
    });

    await check('DB [7]: Rollback removes all 3 tables & 4 functions while leaving public.products untouched', async () => {
      await execCollectingNotices(db, ROLLBACK_SQL);

      const leftoverTables = await db.query<{ relname: string }>(
        `SELECT relname FROM pg_catalog.pg_class c
         JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = 'public'
           AND relname IN ('product_categories', 'product_category_assignments', 'product_category_migration_state')`
      );
      assert.equal(leftoverTables.rows.length, 0);

      const leftoverFuncs = await db.query<{ proname: string }>(
        `SELECT proname FROM pg_catalog.pg_proc p
         JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
         WHERE n.nspname = 'public'
           AND proname IN (
             'validate_product_category_scope',
             'validate_product_category_assignment_scope',
             'can_public_view_product_category',
             'can_public_view_product_category_assignment'
           )`
      );
      assert.equal(leftoverFuncs.rows.length, 0);

      const postProductsCols = (
        await db.query<{ col: string }>(
          `SELECT attname || ':' || format_type(atttypid, atttypmod) AS col
           FROM pg_catalog.pg_attribute
           WHERE attrelid = 'public.products'::regclass AND attnum > 0 AND NOT attisdropped
           ORDER BY attnum`
        )
      ).rows.map((r) => r.col);
      assert.deepEqual(postProductsCols, preProductsCols);

      const postProductsRows = (
        await db.query(`SELECT id, store_id, website_id, name, category, status, is_visible FROM public.products ORDER BY id`)
      ).rows;
      assert.deepEqual(postProductsRows, preProductsRows);
    });
  } finally {
    await db.close();
  }

  // --------------------------------------------------------------------------
  // 3. Fail-closed check: stale legacy draft table with ON DELETE SET NULL
  // --------------------------------------------------------------------------
  await check('DB [7]: Forward migration fails closed and rolls back if legacy product_categories uses ON DELETE SET NULL', async () => {
    const staleDb = await createBaselineDb();
    try {
      await staleDb.exec(`
        CREATE TABLE public.product_categories (
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
          store_id uuid NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
          website_id uuid REFERENCES public.subscribed_websites(id) ON DELETE SET NULL,
          name text NOT NULL,
          slug text NOT NULL,
          description text NOT NULL DEFAULT '',
          image_url text,
          sort_order integer NOT NULL DEFAULT 0,
          is_active boolean NOT NULL DEFAULT true,
          created_at timestamptz NOT NULL DEFAULT now(),
          updated_at timestamptz NOT NULL DEFAULT now(),
          UNIQUE (store_id, slug)
        );
      `);
      let failedClosed = false;
      let errMsg = '';
      try {
        await staleDb.exec(FORWARD_SQL);
      } catch (err: any) {
        failedClosed = true;
        errMsg = String(err?.message || err || '');
        await staleDb.exec('ROLLBACK;').catch(() => {});
      }
      assert.equal(failedClosed, true, 'Expected postflight to reject ON DELETE SET NULL FK and abort migration');
      assert.ok(
        errMsg.toLowerCase().includes('cascade') || errMsg.toLowerCase().includes('foreign key') || errMsg.toLowerCase().includes('postflight'),
        `Expected postflight FK CASCADE error, got: ${errMsg}`
      );
      // Ensure transaction rolled back: product_category_migration_state must NOT exist
      const checkState = await staleDb.query<{ tbl: string | null }>(
        `SELECT pg_catalog.to_regclass('public.product_category_migration_state')::text AS tbl`
      );
      assert.equal(checkState.rows[0].tbl, null);
    } finally {
      await staleDb.close();
    }
  });

  // --------------------------------------------------------------------------
  // 4. API: /api/resolve-tenant subscription visibility (9) & sibling category scoping (1/3)
  // --------------------------------------------------------------------------
  await check('API [1/3/9]: /api/resolve-tenant enforces strict 30-day active cutoff (blocks grace_period & expired) and filters sibling website categories', async () => {
    const origFetch = globalThis.fetch;
    const origUrl = process.env.VITE_SUPABASE_URL;
    const origAnon = process.env.VITE_SUPABASE_ANON_KEY;
    const origSupaUrl = process.env.SUPABASE_URL;
    const origSupaAnon = process.env.SUPABASE_ANON_KEY;
    const origSvc = process.env.SUPABASE_SERVICE_ROLE_KEY;

    const projectRef = 'rqmgnewipgqgmvzpbrfn';
    process.env.VITE_SUPABASE_URL = `https://${projectRef}.supabase.co`;
    process.env.VITE_SUPABASE_ANON_KEY = makeFakeJwt({ role: 'anon', ref: projectRef });
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_ANON_KEY;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;

    const futureIso = new Date(Date.now() + 25 * 24 * 60 * 60 * 1000).toISOString();
    const pastIso = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
    const futureGraceIso = new Date(Date.now() + 5 * 24 * 60 * 60 * 1000).toISOString();

    let nextRpcSite: Record<string, any> = {};

    globalThis.fetch = (async (inputUrl: string | URL) => {
      const urlStr = String(inputUrl);
      if (urlStr.includes('/rest/v1/rpc/get_published_website_by_subdomain')) {
        return new Response(JSON.stringify({ found: true, site: nextRpcSite }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (urlStr.includes('/rest/v1/website_blog_posts')) {
        return new Response(JSON.stringify([]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify([]), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as any;

    try {
      // Active + future currentPeriodEnd -> 200, sibling siteA2 category & inactive category stripped
      nextRpcSite = {
        id: SITE_A1,
        storeId: STORE_A,
        subdomain: 'alpha',
        businessName: 'Alpha Shop',
        subscriptionStatus: 'active',
        paymentStatus: 'paid',
        deploymentStatus: 'live',
        currentPeriodEnd: futureIso,
        productCategories: [
          { id: CAT_STORE, storeId: STORE_A, name: 'Shared', slug: 'shared', isActive: true },
          { id: CAT_SITE_A1, storeId: STORE_A, websiteId: SITE_A1, name: 'Alpha Only', slug: 'alpha-only', isActive: true },
          { id: CAT_SITE_A2, storeId: STORE_A, websiteId: SITE_A2, name: 'Beta Only', slug: 'beta-only', isActive: true },
          { id: 'cat-inactive', storeId: STORE_A, websiteId: SITE_A1, name: 'Hidden', slug: 'hidden', isActive: false },
        ],
        servicesOrProducts: [
          {
            id: PROD_A1,
            productId: PROD_A1,
            name: 'Alpha Phone',
            priceNumeric: 12000,
            isVisible: true,
            categoryIds: [CAT_STORE, CAT_SITE_A1, CAT_SITE_A2, 'cat-inactive'],
          },
        ],
      };
      const activeRes = await invokeHandler(resolveTenantHandler, {
        url: '/api/resolve-tenant?subdomain=alpha',
      });
      assert.equal(activeRes.statusCode, 200);
      assert.equal(activeRes.body.found, true);
      assert.deepEqual(
        activeRes.body.site.productCategories.map((c: any) => c.id).sort(),
        [CAT_STORE, CAT_SITE_A1].sort()
      );

      // grace_period with future gracePeriodEnd -> 404 expired
      nextRpcSite = {
        ...nextRpcSite,
        subdomain: 'alphagrace',
        subscriptionStatus: 'grace_period',
        currentPeriodEnd: pastIso,
        gracePeriodEnd: futureGraceIso,
      };
      const graceRes = await invokeHandler(resolveTenantHandler, {
        url: '/api/resolve-tenant?subdomain=alphagrace',
      });
      assert.equal(graceRes.statusCode, 404);
      assert.equal(graceRes.body.found, false);
      assert.equal(graceRes.body.expired, true);

      // active with expired currentPeriodEnd even if gracePeriodEnd is in the future -> 404 expired
      nextRpcSite = {
        ...nextRpcSite,
        subdomain: 'alphaexp',
        subscriptionStatus: 'active',
        currentPeriodEnd: pastIso,
        gracePeriodEnd: futureGraceIso,
      };
      const expRes = await invokeHandler(resolveTenantHandler, {
        url: '/api/resolve-tenant?subdomain=alphaexp',
      });
      assert.equal(expRes.statusCode, 404);
      assert.equal(expRes.body.found, false);
      assert.equal(expRes.body.expired, true);
    } finally {
      globalThis.fetch = origFetch;
      if (origUrl !== undefined) process.env.VITE_SUPABASE_URL = origUrl;
      else delete process.env.VITE_SUPABASE_URL;
      if (origAnon !== undefined) process.env.VITE_SUPABASE_ANON_KEY = origAnon;
      else delete process.env.VITE_SUPABASE_ANON_KEY;
      if (origSupaUrl !== undefined) process.env.SUPABASE_URL = origSupaUrl;
      if (origSupaAnon !== undefined) process.env.SUPABASE_ANON_KEY = origSupaAnon;
      if (origSvc !== undefined) process.env.SUPABASE_SERVICE_ROLE_KEY = origSvc;
    }
  });

  console.log(`\nSummary: ${passed} passed, ${failed} failed`);
  if (failed > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('Unhandled error in test_multi_category_scope_and_migration:', err);
  process.exit(1);
});
