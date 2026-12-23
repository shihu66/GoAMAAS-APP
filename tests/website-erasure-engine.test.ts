import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';

import {
  WEBSITE_ERASURE_ENGINE_VERSION,
  DATABASE_TABLE_ERASURE_INVENTORY,
  STORAGE_BUCKET_INVENTORY,
  CACHE_AND_INDEX_INVENTORY,
  IMMUTABLE_BACKUP_POLICY,
  buildClientErasureCleanupTargets,
  purgeLocalWebsiteCaches,
  evaluateErasureCompletion,
} from '../src/lib/websiteErasure.ts';
import {
  collectTextEmbeddedAssetPaths,
  discoverStorageBuckets,
  buildWebsiteErasureReport,
} from '../api/admin-website-action.ts';
import {
  getRetryStorageCleanupToastVariant,
  getDeleteWebsiteToastVariant,
  buildWebsiteDeleteWorkflowFeedback,
  buildStorageCleanupRetryWorkflowFeedback,
  mapAdminWebsiteActionApiBody,
} from '../src/lib/storageCleanupFeedback.ts';
import type { AdminWebsiteDeleteResult, AdminStorageCleanupRetryResult } from '../src/types/index.ts';

const PROD_BASELINE_CSV_PATH = path.resolve(
  'tests/fixtures/aistudio/Supabase_Snippet_Untitled_query__8__7c63b3ba.csv'
);
const RECONCILE_20261222_PATH = path.resolve(
  'proposed_migrations/20261222_reconcile_prod_6state_website_deletion_safety.sql'
);
const ERASURE_20261223_PREFLIGHT_PATH = path.resolve(
  'proposed_migrations/20261223_website_data_erasure_engine_preflight.sql'
);
const ERASURE_20261223_MIGRATION_PATH = path.resolve(
  'proposed_migrations/20261223_website_data_erasure_engine.sql'
);
const ERASURE_20261223_POST_VERIFY_PATH = path.resolve(
  'proposed_migrations/20261223_website_data_erasure_engine_post_verify.sql'
);

interface CsvBaselineRow {
  schema_name: string;
  function_name: string;
  arg_types: string;
  normalized_prosrc_sha256: string;
  function_definition: string;
}

function parseCsvRows(text: string): CsvBaselineRow[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (ch !== '\r') {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  const headers = (rows.shift() ?? []).map((h) => h.replace(/^\uFEFF/, '').trim());
  return rows
    .filter((r) => r.some((c) => c.length > 0))
    .map((r) => {
      const obj: Record<string, string> = {};
      headers.forEach((h, i) => {
        obj[h] = r[i] ?? '';
      });
      return obj as unknown as CsvBaselineRow;
    });
}

async function createPost20261222Db(options?: {
  includeOptionalModules?: boolean;
  tamperPost20261222Fn?: string;
}): Promise<PGlite> {
  const includeModules = options?.includeOptionalModules ?? true;
  const csvRows = parseCsvRows(fs.readFileSync(PROD_BASELINE_CSV_PATH, 'utf8'));
  assert.equal(csvRows.length, 9, 'Expected 9 authoritative production baseline functions');

  const db = new PGlite();
  await db.exec(`
    CREATE SCHEMA IF NOT EXISTS auth;
    CREATE SCHEMA IF NOT EXISTS amaas_internal;
    DO $$
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role; END IF;
    END $$;

    CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
      SELECT NULL::uuid;
    $$;

    CREATE TABLE public.profiles (
      id uuid PRIMARY KEY,
      role text NOT NULL,
      email text NOT NULL,
      full_name text,
      avatar_url text,
      store_id uuid,
      onboarding_completed boolean DEFAULT false,
      service_type text,
      service_id uuid,
      updated_at timestamptz DEFAULT NOW()
    );
    CREATE TABLE public.stores (
      id uuid PRIMARY KEY,
      owner_id uuid,
      name text,
      logo_url text,
      banner_url text,
      settings jsonb DEFAULT '{}'::jsonb,
      created_at timestamptz DEFAULT NOW(),
      updated_at timestamptz DEFAULT NOW()
    );
    CREATE TABLE public.payment_requests (
      id uuid PRIMARY KEY,
      user_id uuid,
      store_id uuid REFERENCES public.stores(id) ON DELETE SET NULL,
      website_id uuid,
      service_type text,
      service_id text,
      screenshot_url text,
      metadata jsonb DEFAULT '{}'::jsonb,
      status text DEFAULT 'pending'
    );
    CREATE TABLE public.subscribed_websites (
      id uuid PRIMARY KEY,
      user_id uuid,
      store_id uuid REFERENCES public.stores(id) ON DELETE SET NULL,
      business_name text,
      subdomain text,
      full_domain text,
      status text DEFAULT 'active',
      deployment_status text DEFAULT 'deployed',
      payment_status text DEFAULT 'paid',
      current_period_end timestamptz,
      config jsonb DEFAULT '{}'::jsonb,
      created_at timestamptz DEFAULT NOW(),
      updated_at timestamptz DEFAULT NOW()
    );
    CREATE TABLE public.products (
      id uuid PRIMARY KEY,
      website_id uuid REFERENCES public.subscribed_websites(id) ON DELETE SET NULL,
      store_id uuid REFERENCES public.stores(id) ON DELETE CASCADE,
      name text,
      image_url text,
      created_at timestamptz DEFAULT NOW(),
      updated_at timestamptz DEFAULT NOW()
    );
    CREATE TABLE public.orders (
      id uuid PRIMARY KEY,
      website_id uuid REFERENCES public.subscribed_websites(id) ON DELETE SET NULL,
      store_id uuid REFERENCES public.stores(id) ON DELETE CASCADE,
      items jsonb DEFAULT '[]'::jsonb,
      source text,
      customer_phone text,
      customer_email text,
      created_at timestamptz DEFAULT NOW()
    );
    CREATE TABLE public.customers (
      id uuid PRIMARY KEY,
      website_id uuid,
      store_id uuid REFERENCES public.stores(id) ON DELETE CASCADE,
      avatar_url text,
      phone text,
      email text,
      created_at timestamptz DEFAULT NOW()
    );
    CREATE TABLE public.inventory_movements (
      id uuid PRIMARY KEY,
      product_id uuid REFERENCES public.products(id) ON DELETE CASCADE,
      store_id uuid REFERENCES public.stores(id) ON DELETE CASCADE,
      website_id uuid
    );
    CREATE TABLE public.store_members (
      id uuid PRIMARY KEY,
      store_id uuid REFERENCES public.stores(id) ON DELETE CASCADE,
      user_id uuid,
      role text,
      status text DEFAULT 'active'
    );
    CREATE TABLE public.service_trials (
      id uuid PRIMARY KEY,
      user_id uuid,
      store_id uuid REFERENCES public.stores(id) ON DELETE SET NULL,
      website_id uuid,
      service_category text,
      status text
    );
    CREATE TABLE public.support_tickets (
      id uuid PRIMARY KEY,
      user_id uuid,
      website_id uuid,
      messages jsonb DEFAULT '[]'::jsonb
    );
    CREATE TABLE public.website_lifecycle_audit_logs (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      website_id uuid,
      admin_id uuid,
      action text NOT NULL,
      reason text,
      verified_payment_request_id uuid,
      previous_status text,
      new_status text,
      previous_deployment_status text,
      new_deployment_status text,
      payment_status_snapshot text,
      previous_period_end timestamptz,
      new_period_end timestamptz,
      created_at timestamptz NOT NULL DEFAULT NOW()
    );
    CREATE TABLE public.website_deletion_storage_cleanups (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      website_id uuid NOT NULL UNIQUE,
      audit_log_id uuid NOT NULL REFERENCES public.website_lifecycle_audit_logs(id),
      admin_id uuid,
      owner_user_id uuid,
      deleted_store_id uuid,
      preserved_store_id uuid,
      is_shared_store boolean NOT NULL DEFAULT false,
      store_preserved boolean NOT NULL DEFAULT true,
      store_preservation_reasons jsonb NOT NULL DEFAULT '[]'::jsonb,
      subdomain text,
      business_name text,
      cleanup_scope_prefixes jsonb NOT NULL DEFAULT '[]'::jsonb,
      cleanup_object_paths jsonb NOT NULL DEFAULT '[]'::jsonb,
      preserved_reference_paths jsonb NOT NULL DEFAULT '[]'::jsonb,
      manual_review_paths jsonb NOT NULL DEFAULT '[]'::jsonb,
      manual_review_required boolean NOT NULL DEFAULT false,
      deleted_product_ids jsonb NOT NULL DEFAULT '[]'::jsonb,
      deleted_object_paths jsonb NOT NULL DEFAULT '[]'::jsonb,
      failed_object_paths jsonb NOT NULL DEFAULT '[]'::jsonb,
      cleanup_status text NOT NULL DEFAULT 'pending',
      deleted_objects_count integer NOT NULL DEFAULT 0,
      attempt_count integer NOT NULL DEFAULT 0,
      last_error text,
      last_attempt_at timestamptz,
      completed_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT NOW(),
      updated_at timestamptz NOT NULL DEFAULT NOW()
    );
    CREATE TABLE public.storage_deletion_reservations (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      object_path text NOT NULL,
      object_path_lower text NOT NULL UNIQUE,
      website_id uuid NOT NULL,
      owner_user_id uuid,
      store_id uuid,
      store_preserved boolean NOT NULL DEFAULT true,
      verification_token uuid,
      status text NOT NULL DEFAULT 'reserved'
        CHECK (status IN ('reserved', 'failed', 'manual_review', 'referenced_aborted', 'deleted', 'released')),
      referenced_by_table text,
      aborted_reason text,
      reserved_at timestamptz NOT NULL DEFAULT NOW(),
      expires_at timestamptz NOT NULL DEFAULT (NOW() + INTERVAL '10 minutes'),
      updated_at timestamptz NOT NULL DEFAULT NOW()
    );

    ALTER TABLE public.website_deletion_storage_cleanups ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.storage_deletion_reservations ENABLE ROW LEVEL SECURITY;
    REVOKE ALL ON public.storage_deletion_reservations FROM PUBLIC, anon, authenticated;
    REVOKE ALL ON public.website_deletion_storage_cleanups FROM PUBLIC, anon, authenticated;
    GRANT SELECT ON public.website_deletion_storage_cleanups TO authenticated;
    GRANT ALL ON public.storage_deletion_reservations, public.website_deletion_storage_cleanups TO service_role;

    INSERT INTO public.storage_deletion_reservations (object_path, object_path_lower, website_id, status)
    SELECT 'o/w/obj-' || g || '.png', 'o/w/obj-' || g || '.png', '11111111-1111-4111-8111-111111111111'::uuid, 'deleted'
    FROM generate_series(1, 28) AS g;

    CREATE OR REPLACE FUNCTION public.is_verified_platform_admin(p_uid uuid)
    RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
      SELECT EXISTS (
        SELECT 1 FROM public.profiles
        WHERE id = p_uid AND role = 'admin'
          AND lower(btrim(email)) = 'official.amaas.dev@gmail.com'
      );
    $$;
    CREATE OR REPLACE FUNCTION public.extract_website_asset_path(p_raw text)
    RETURNS text LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public, pg_temp AS $$
      SELECT CASE
        WHEN p_raw IS NULL OR btrim(p_raw) = '' THEN NULL
        WHEN p_raw LIKE 'http%://%/storage/v1/object/%/website-assets/%' THEN btrim(split_part(split_part(p_raw, '/website-assets/', 2), '?', 1))
        WHEN p_raw LIKE 'http%://%/website-assets/%' THEN btrim(split_part(split_part(p_raw, '/website-assets/', 2), '?', 1))
        WHEN p_raw LIKE 'website-assets/%' THEN btrim(split_part(substring(p_raw from 16), '?', 1))
        WHEN p_raw LIKE '%/%' AND p_raw NOT LIKE 'http%' AND p_raw NOT LIKE '/storage/%' THEN btrim(split_part(p_raw, '?', 1))
        ELSE NULL
      END;
    $$;
    CREATE OR REPLACE FUNCTION public.is_supabase_storage_url_or_path(p_raw text)
    RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public, pg_temp AS $$
      SELECT CASE
        WHEN p_raw IS NULL OR btrim(p_raw) = '' THEN false
        WHEN p_raw ILIKE '%/storage/v1/object/%' THEN true
        ELSE public.extract_website_asset_path(p_raw) IS NOT NULL
      END;
    $$;
    CREATE OR REPLACE FUNCTION public.jsonb_collect_website_asset_paths(p_val jsonb)
    RETURNS text[] LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public, pg_temp AS $$
      WITH RECURSIVE walk(v) AS (
        SELECT p_val WHERE p_val IS NOT NULL
        UNION ALL
        SELECT CASE WHEN jsonb_typeof(w.v) = 'array' THEN elem ELSE kv.value END
        FROM walk w
        LEFT JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(w.v) = 'array' THEN w.v ELSE '[]'::jsonb END) AS elem ON true
        LEFT JOIN LATERAL jsonb_each(CASE WHEN jsonb_typeof(w.v) = 'object' THEN w.v ELSE '{}'::jsonb END) AS kv ON true
        WHERE jsonb_typeof(w.v) IN ('array', 'object')
          AND (elem IS NOT NULL OR kv.value IS NOT NULL)
      )
      SELECT COALESCE(array_agg(DISTINCT public.extract_website_asset_path(v #>> '{}')), ARRAY[]::text[])
      FROM walk
      WHERE jsonb_typeof(v) = 'string'
        AND public.extract_website_asset_path(v #>> '{}') IS NOT NULL;
    $$;
    CREATE OR REPLACE FUNCTION public.jsonb_collect_uncertain_storage_refs(p_val jsonb)
    RETURNS text[] LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public, pg_temp AS $$
      WITH RECURSIVE walk(v) AS (
        SELECT p_val WHERE p_val IS NOT NULL
        UNION ALL
        SELECT CASE WHEN jsonb_typeof(w.v) = 'array' THEN elem ELSE kv.value END
        FROM walk w
        LEFT JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(w.v) = 'array' THEN w.v ELSE '[]'::jsonb END) AS elem ON true
        LEFT JOIN LATERAL jsonb_each(CASE WHEN jsonb_typeof(w.v) = 'object' THEN w.v ELSE '{}'::jsonb END) AS kv ON true
        WHERE jsonb_typeof(w.v) IN ('array', 'object')
          AND (elem IS NOT NULL OR kv.value IS NOT NULL)
      )
      SELECT COALESCE(array_agg(DISTINCT btrim(v #>> '{}')), ARRAY[]::text[])
      FROM walk
      WHERE jsonb_typeof(v) = 'string'
        AND public.is_supabase_storage_url_or_path(v #>> '{}')
        AND public.extract_website_asset_path(v #>> '{}') IS NULL;
    $$;
    CREATE OR REPLACE FUNCTION public.find_surviving_website_asset_references(
      p_candidate_paths text[],
      p_exclude_website_id uuid DEFAULT NULL,
      p_exclude_product_ids uuid[] DEFAULT ARRAY[]::uuid[],
      p_exclude_store_id uuid DEFAULT NULL
    )
    RETURNS text[]
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
      SELECT ARRAY[]::text[];
    $$;
  `);

  for (const r of csvRows) {
    await db.exec(r.function_definition);
  }

  await db.exec(`
    DROP TRIGGER IF EXISTS trg_validate_storage_deletion_reservation_transition ON public.storage_deletion_reservations;
    CREATE TRIGGER trg_validate_storage_deletion_reservation_transition
      BEFORE INSERT OR UPDATE ON public.storage_deletion_reservations
      FOR EACH ROW
      EXECUTE FUNCTION public.validate_storage_deletion_reservation_transition();
  `);

  // Apply already-executed 20261222 reconciliation migration
  await db.exec(fs.readFileSync(RECONCILE_20261222_PATH, 'utf8'));

  if (includeModules) {
    // Intentionally create website_blog_posts WITHOUT ON DELETE CASCADE on website_id
    // to prove 20261223 explicitly erases blog posts even without a cascading FK.
    await db.exec(`
      CREATE TABLE public.website_blog_posts (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        website_id uuid NOT NULL,
        store_id uuid REFERENCES public.stores(id) ON DELETE SET NULL,
        title text,
        author_name text,
        cover_image_url text,
        excerpt text,
        content text,
        created_at timestamptz DEFAULT NOW()
      );
      CREATE TABLE public.product_categories (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        store_id uuid NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
        website_id uuid REFERENCES public.subscribed_websites(id) ON DELETE CASCADE,
        name text NOT NULL,
        image_url text,
        created_at timestamptz DEFAULT NOW()
      );
      CREATE TABLE public.product_category_assignments (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
        category_id uuid NOT NULL REFERENCES public.product_categories(id) ON DELETE CASCADE,
        store_id uuid NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
        website_id uuid REFERENCES public.subscribed_websites(id) ON DELETE CASCADE
      );
      CREATE TABLE public.business_module_records (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        website_id uuid NOT NULL,
        store_id uuid NOT NULL,
        module_type text NOT NULL,
        customer_name text,
        customer_phone text,
        customer_email text,
        payload jsonb DEFAULT '{}'::jsonb,
        created_at timestamptz DEFAULT NOW()
      );
      CREATE TABLE public.merchant_checkout_settings (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        website_id uuid NOT NULL REFERENCES public.subscribed_websites(id) ON DELETE CASCADE,
        store_id uuid NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
        settings jsonb DEFAULT '{}'::jsonb
      );
      CREATE TABLE public.merchant_payment_gateway_secrets (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        website_id uuid NOT NULL REFERENCES public.subscribed_websites(id) ON DELETE CASCADE,
        store_id uuid NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
        encrypted_secret text NOT NULL
      );
    `);
  }

  if (options?.tamperPost20261222Fn) {
    const fnName = options.tamperPost20261222Fn;
    await db.exec(`
      CREATE OR REPLACE FUNCTION public.${fnName}()
      RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
      BEGIN
        -- SIMULATED DRIFT
        RETURN NEW;
      END;
      $$;
    `);
  }

  return db;
}

describe('Website Data Erasure Engine — Shared Inventory & Client Helpers', () => {
  it('classifies all 26 GoAMAAS database objects, canonical bucket, caches, and immutable backup policy', () => {
    assert.equal(DATABASE_TABLE_ERASURE_INVENTORY.length, 26);

    const names = new Set(DATABASE_TABLE_ERASURE_INVENTORY.map((t) => `${t.schema}.${t.table}`));
    for (const required of [
      'public.subscribed_websites',
      'public.website_blog_posts',
      'public.business_module_records',
      'public.product_categories',
      'public.product_category_assignments',
      'public.merchant_checkout_settings',
      'public.merchant_payment_gateway_secrets',
      'public.products',
      'public.inventory_movements',
      'public.orders',
      'public.customers',
      'public.store_members',
      'public.stores',
      'public.profiles',
      'public.payment_requests',
      'public.service_trials',
      'public.website_lifecycle_audit_logs',
      'public.website_deletion_storage_cleanups',
      'public.storage_deletion_reservations',
      'public.support_tickets',
      'public.payment_gateway_configs',
      'public.service_pricing_catalog',
      'amaas_internal.payment_review_authorizations',
      'public.product_category_migration_state',
      'public._staging_fixture_provenance',
      'auth.users',
    ]) {
      assert.ok(names.has(required), `Missing table in inventory: ${required}`);
    }

    assert.equal(STORAGE_BUCKET_INVENTORY.length, 1);
    assert.equal(STORAGE_BUCKET_INVENTORY[0].bucketId, 'website-assets');
    assert.equal(STORAGE_BUCKET_INVENTORY[0].isCanonical, true);

    assert.equal(CACHE_AND_INDEX_INVENTORY.externalSearchIndexes, 'none');
    assert.equal(CACHE_AND_INDEX_INVENTORY.serverDataCaches, 'none');
    assert.equal(CACHE_AND_INDEX_INVENTORY.rateLimitKeys, 'ephemeral_ttl_only');
    assert.equal(CACHE_AND_INDEX_INVENTORY.serviceWorkerCache, 'static_shell_only');

    assert.equal(IMMUTABLE_BACKUP_POLICY.immutableBackupsImmediateErasure, false);
    assert.match(IMMUTABLE_BACKUP_POLICY.note, /immutable/i);
    assert.match(IMMUTABLE_BACKUP_POLICY.note, /retention/i);
  });

  it('builds scoped localStorage cleanup targets and purges only the deleted website keys', () => {
    const targets = buildClientErasureCleanupTargets('site-1', 'store-1');
    assert.deepEqual(targets, [
      'goamaas_local_business_records_v1:site-1',
      'goamaas_storefront_guest_cart_v1:site-1',
      'goamaas_storefront_customer_cart_v1:site-1:',
      'goamaas_storefront_guest_cart_v1:store-1',
      'goamaas_storefront_customer_cart_v1:store-1:',
    ]);

    const store = new Map<string, string>([
      ['goamaas_local_business_records_v1:site-1', '[]'],
      ['goamaas_storefront_guest_cart_v1:site-1', '{}'],
      ['goamaas_storefront_customer_cart_v1:site-1:custA', '{}'],
      ['goamaas_storefront_guest_cart_v1:store-1', '{}'],
      ['goamaas_storefront_customer_cart_v1:store-1:custB', '{}'],
      // Unrelated surviving site/store keys must NOT be removed
      ['goamaas_local_business_records_v1:site-2', '[]'],
      ['goamaas_storefront_customer_cart_v1:site-10:custC', '{}'],
      ['goamaas_storefront_guest_cart_v1:store-2', '{}'],
    ]);

    const prevWindow = (globalThis as any).window;
    (globalThis as any).window = {
      localStorage: {
        get length() {
          return store.size;
        },
        key(i: number) {
          return Array.from(store.keys())[i] ?? null;
        },
        getItem(k: string) {
          return store.has(k) ? store.get(k)! : null;
        },
        removeItem(k: string) {
          store.delete(k);
        },
      },
    };
    try {
      const removed = purgeLocalWebsiteCaches('site-1', 'store-1');
      assert.equal(removed.length, 5);
      assert.equal(store.size, 3);
      assert.ok(store.has('goamaas_local_business_records_v1:site-2'));
      assert.ok(store.has('goamaas_storefront_customer_cart_v1:site-10:custC'));
      assert.ok(store.has('goamaas_storefront_guest_cart_v1:store-2'));
    } finally {
      if (prevWindow === undefined) {
        delete (globalThis as any).window;
      } else {
        (globalThis as any).window = prevWindow;
      }
    }
  });

  it('never reports completed when recording, partial deletion, manual review, or bucket discovery fails', () => {
    const base = {
      storageCleanupStatus: 'completed',
      failedPathsCount: 0,
      manualReviewPathsCount: 0,
      unexpectedBucketsCount: 0,
      bucketDiscoveryOk: true,
      recordingFailed: false,
      staleLeaseRejected: false,
      hasRetainedStoreOrLegalRecords: false,
    };
    assert.equal(evaluateErasureCompletion(base), 'completed');
    assert.equal(
      evaluateErasureCompletion({ ...base, hasRetainedStoreOrLegalRecords: true }),
      'completed_with_retention_notes'
    );
    assert.equal(
      evaluateErasureCompletion({ ...base, recordingFailed: true }),
      'recording_failed'
    );
    assert.equal(
      evaluateErasureCompletion({ ...base, failedPathsCount: 1 }),
      'partial_failed'
    );
    assert.equal(
      evaluateErasureCompletion({ ...base, storageCleanupStatus: 'partial_failed' }),
      'partial_failed'
    );
    assert.equal(
      evaluateErasureCompletion({ ...base, manualReviewPathsCount: 1 }),
      'manual_review_required'
    );
    assert.equal(
      evaluateErasureCompletion({ ...base, unexpectedBucketsCount: 1 }),
      'manual_review_required'
    );
    assert.equal(
      evaluateErasureCompletion({ ...base, bucketDiscoveryOk: false }),
      'manual_review_required'
    );
    assert.equal(
      evaluateErasureCompletion({ ...base, staleLeaseRejected: true }),
      'manual_review_required'
    );
  });
});

describe('Website Data Erasure Engine — API Helpers & Feedback', () => {
  it('collects inline website-assets paths and routes non-canonical Storage URLs to uncertain set', () => {
    const targetSet = new Set<string>();
    const uncertainSet = new Set<string>();
    const text = `
      Check https://rqmgnewipgqgmvzpbrfn.supabase.co/storage/v1/object/public/website-assets/u1/w1/inline.png,
      direct website-assets/u1/w1/direct.jpg)
      and legacy https://rqmgnewipgqgmvzpbrfn.supabase.co/storage/v1/object/public/private-uploads/u1/doc.pdf.
    `;
    collectTextEmbeddedAssetPaths(text, targetSet, uncertainSet);
    assert.deepEqual(Array.from(targetSet).sort(), ['u1/w1/direct.jpg', 'u1/w1/inline.png']);
    assert.deepEqual(
      Array.from(uncertainSet),
      ['https://rqmgnewipgqgmvzpbrfn.supabase.co/storage/v1/object/public/private-uploads/u1/doc.pdf']
    );
  });

  it('discovers canonical buckets, flags unexpected buckets, and fails closed on HTTP/format errors', async () => {
    const origFetch = globalThis.fetch;
    try {
      // Canonical only
      globalThis.fetch = async () =>
        new Response(JSON.stringify([{ id: 'website-assets', name: 'website-assets' }]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      const ok = await discoverStorageBuckets('https://example.supabase.co', {});
      assert.equal(ok.discoveryOk, true);
      assert.deepEqual(ok.scannedBuckets, ['website-assets']);
      assert.deepEqual(ok.unexpectedBuckets, []);
      assert.equal(ok.discoveryWarning, undefined);

      // Unexpected extra bucket
      globalThis.fetch = async () =>
        new Response(
          JSON.stringify([
            { id: 'website-assets', name: 'website-assets' },
            { id: 'customer-invoices', name: 'customer-invoices' },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      const extra = await discoverStorageBuckets('https://example.supabase.co', {});
      assert.equal(extra.discoveryOk, true);
      assert.deepEqual(extra.unexpectedBuckets, ['customer-invoices']);
      assert.match(extra.discoveryWarning || '', /customer-invoices/);

      // HTTP failure
      globalThis.fetch = async () => new Response('boom', { status: 500 });
      const failed = await discoverStorageBuckets('https://example.supabase.co', {});
      assert.equal(failed.discoveryOk, false);
      assert.match(failed.discoveryWarning || '', /Unable to verify/i);

      // Malformed body
      globalThis.fetch = async () =>
        new Response(JSON.stringify({ not: 'an-array' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      const malformed = await discoverStorageBuckets('https://example.supabase.co', {});
      assert.equal(malformed.discoveryOk, false);
      assert.match(malformed.discoveryWarning || '', /unexpected format/i);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('builds 9-step erasure report and propagates bucket warnings to toast and workflow banners', () => {
    const report = buildWebsiteErasureReport({
      websiteId: 'site-abc',
      subdomain: 'demo',
      mode: 'delete',
      storageCleanupStatus: 'completed',
      deletedStorageObjects: 3,
      failedPathsCount: 0,
      manualReviewPathsCount: 0,
      preservedReferencedCount: 1,
      concurrentConflictsCount: 0,
      recordingFailed: false,
      staleLeaseRejected: false,
      storePreserved: true,
      isSharedStore: true,
      bucketDiscovery: {
        scannedBuckets: ['website-assets'],
        unexpectedBuckets: ['extra-bucket'],
        discoveryOk: true,
        discoveryWarning: 'Extra bucket extra-bucket detected.',
      },
      deletedStoreId: null,
    });

    assert.equal(report.engineVersion, WEBSITE_ERASURE_ENGINE_VERSION);
    assert.equal(report.workflowSteps.length, 9);
    assert.equal(report.overallStatus, 'manual_review_required');
    assert.equal(report.backupPolicy.immutableBackupsImmediateErasure, false);
    assert.deepEqual(report.storageBuckets.unexpectedBuckets, ['extra-bucket']);

    const mapped = mapAdminWebsiteActionApiBody(true, {
      ok: true,
      storageCleanupStatus: 'completed',
      erasureReport: report as any,
    });
    assert.equal(mapped.erasureReport?.overallStatus, 'manual_review_required');

    const delRes: AdminWebsiteDeleteResult = {
      success: true,
      message: 'Deleted',
      storageCleanupStatus: 'completed',
      storageCleanupSkipped: true,
      erasureReport: report as any,
    };
    assert.equal(getDeleteWebsiteToastVariant(delRes), 'warning');
    const delFeedback = buildWebsiteDeleteWorkflowFeedback({
      websiteId: 'site-abc',
      businessName: 'Demo',
      fullDomainUrl: 'demo.amaas.xyz',
      res: delRes,
    });
    assert.equal(delFeedback.tone, 'warning');
    assert.match(delFeedback.title, /Manual Review/i);

    const retryRes: AdminStorageCleanupRetryResult = {
      success: true,
      message: 'Done',
      cleanupStatus: 'completed',
      erasureReport: report as any,
    };
    assert.equal(getRetryStorageCleanupToastVariant(retryRes), 'warning');
    const retryFeedback = buildStorageCleanupRetryWorkflowFeedback({
      websiteId: 'site-abc',
      label: 'demo.amaas.xyz',
      res: retryRes,
    });
    assert.equal(retryFeedback.tone, 'warning');
    assert.match(retryFeedback.title, /Manual Storage Review Required/i);
  });
});

describe('Website Data Erasure Engine — 20261223 Proposed Migration (PGlite)', () => {
  it('aborts safely on post-20261222 baseline drift', async () => {
    const db = await createPost20261222Db({
      tamperPost20261222Fn: 'guard_reserved_storage_paths',
    });
    try {
      await assert.rejects(
        () => db.exec(fs.readFileSync(ERASURE_20261223_MIGRATION_PATH, 'utf8')),
        /PREFLIGHT_ABORT: Post-20261222 baseline drift/
      );
    } finally {
      await db.close();
    }
  });

  it('passes preflight, applies cleanly, locks 12-function ACLs/hashes, and executes complete multi-module erasure', async () => {
    const db = await createPost20261222Db({ includeOptionalModules: true });
    try {
      // 1. Read-only preflight passes over exact post-20261222 baseline
      const preRes = await db.query<{
        all_post_20261222_hashes_match: boolean;
        optional_module_tables: Record<string, boolean>;
      }>(fs.readFileSync(ERASURE_20261223_PREFLIGHT_PATH, 'utf8'));
      assert.equal(preRes.rows[0].all_post_20261222_hashes_match, true);
      assert.equal(preRes.rows[0].optional_module_tables.website_blog_posts, true);
      assert.equal(preRes.rows[0].optional_module_tables.business_module_records, true);

      // 2. Apply proposed 20261223 erasure migration
      await db.exec(fs.readFileSync(ERASURE_20261223_MIGRATION_PATH, 'utf8'));

      // 3. Inspect post-verify SQL rows (and emit exact hashes if placeholders exist)
      const pvRows = await db.query<{
        sig: string;
        expected_sha: string;
        actual_sha: string;
        hash_match: boolean;
        acl_ok: boolean;
      }>(fs.readFileSync(ERASURE_20261223_POST_VERIFY_PATH, 'utf8'));
      assert.equal(pvRows.rows.length, 12);
      for (const r of pvRows.rows) {
        assert.ok(r.actual_sha && r.actual_sha.length === 64, `Missing hash for ${r.sig}`);
        assert.equal(r.acl_ok, true, `ACL check failed for ${r.sig}`);
        assert.equal(r.hash_match, true, `Hash mismatch for ${r.sig}: actual=${r.actual_sha}`);
      }

      // 4. Verify 6-state constraint and 28 preserved rows
      const preserved = await db.query<{ status: string; cnt: number }>(
        `SELECT status, count(*)::int AS cnt FROM public.storage_deletion_reservations GROUP BY status`
      );
      assert.deepEqual(preserved.rows, [{ status: 'deleted', cnt: 28 }]);

      // 5. Seed exclusive site + shared store with sibling site + multi-module rows + legal retention
      const adminId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
      const ownerId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
      const exclStoreId = '11111111-1111-4111-8111-111111111110';
      const exclSiteId = '11111111-1111-4111-8111-111111111111';
      const exclProdId = '11111111-1111-4111-8111-111111111112';

      const sharedStoreId = '22222222-2222-4222-8222-222222222220';
      const delSharedSiteId = '22222222-2222-4222-8222-222222222221';
      const sibSiteId = '22222222-2222-4222-8222-222222222222';
      const sharedProdId = '22222222-2222-4222-8222-222222222223';
      const delOnlyProdId = '22222222-2222-4222-8222-222222222224';

      const exclCatId = '33333333-3333-4333-8333-333333333331';
      const sharedCatId = '33333333-3333-4333-8333-333333333332';

      await db.exec(`
        INSERT INTO public.profiles (id, role, email, full_name, store_id, onboarding_completed) VALUES
          ('${adminId}', 'admin', 'official.amaas.dev@gmail.com', 'Admin', NULL, false),
          ('${ownerId}', 'merchant', 'owner@example.com', 'Owner', '${exclStoreId}', false);

        INSERT INTO public.stores (id, owner_id, name, logo_url, banner_url) VALUES
          ('${exclStoreId}', '${ownerId}', 'Exclusive Shop', '${ownerId}/${exclStoreId}/logo.png', '${ownerId}/${exclStoreId}/banner.png'),
          ('${sharedStoreId}', '${ownerId}', 'Shared Shop', '${ownerId}/${sharedStoreId}/logo.png', '${ownerId}/${sharedStoreId}/shared-banner.png');

        INSERT INTO public.subscribed_websites (id, user_id, store_id, business_name, subdomain, full_domain, status, config) VALUES
          ('${exclSiteId}', '${ownerId}', '${exclStoreId}', 'Excl Site', 'excl-site', 'excl-site.amaas.xyz', 'active',
            '{"hero":"${ownerId}/${exclSiteId}/hero.png","shared":"${ownerId}/${exclSiteId}/kept-by-sib.png"}'::jsonb),
          ('${delSharedSiteId}', '${ownerId}', '${sharedStoreId}', 'Del Shared', 'del-shared', 'del-shared.amaas.xyz', 'active',
            '{"banner":"${ownerId}/${delSharedSiteId}/banner.png","keptBanner":"${ownerId}/${sharedStoreId}/shared-banner.png"}'::jsonb),
          ('${sibSiteId}', '${ownerId}', '${sharedStoreId}', 'Sibling Site', 'sib-site', 'sib-site.amaas.xyz', 'active',
            '{"servicesOrProducts":[{"productId":"${sharedProdId}"}],"refFromExcl":"${ownerId}/${exclSiteId}/kept-by-sib.png"}'::jsonb);

        INSERT INTO public.products (id, website_id, store_id, name, image_url) VALUES
          ('${exclProdId}', '${exclSiteId}', '${exclStoreId}', 'Excl Prod', '${ownerId}/${exclStoreId}/products/excl.png'),
          ('${sharedProdId}', '${delSharedSiteId}', '${sharedStoreId}', 'Shared Prod', '${ownerId}/${sharedStoreId}/products/shared.png'),
          ('${delOnlyProdId}', '${delSharedSiteId}', '${sharedStoreId}', 'Del Only Prod', '${ownerId}/${sharedStoreId}/products/only.png');

        INSERT INTO public.inventory_movements (id, product_id, store_id, website_id) VALUES
          ('44444444-4444-4444-8444-444444444441', '${exclProdId}', '${exclStoreId}', '${exclSiteId}'),
          ('44444444-4444-4444-8444-444444444442', '${sharedProdId}', '${sharedStoreId}', '${delSharedSiteId}'),
          ('44444444-4444-4444-8444-444444444443', '${delOnlyProdId}', '${sharedStoreId}', '${delSharedSiteId}');

        INSERT INTO public.orders (id, website_id, store_id, items, source, customer_phone, customer_email) VALUES
          ('55555555-5555-4555-8555-555555555551', '${exclSiteId}', '${exclStoreId}',
            '[{"orderMeta":{"websiteId":"${exclSiteId}"}}]'::jsonb, 'website (excl-site.amaas.xyz)', '+880100', 'c1@example.com'),
          ('55555555-5555-4555-8555-555555555552', '${sibSiteId}', '${sharedStoreId}',
            '[{"orderMeta":{"websiteId":"${sibSiteId}"}}]'::jsonb, 'website (sib-site.amaas.xyz)', '+880200', 'c2@example.com');

        INSERT INTO public.customers (id, store_id, phone, email) VALUES
          ('66666666-6666-4666-8666-666666666661', '${exclStoreId}', '+880100', 'c1@example.com'),
          ('66666666-6666-4666-8666-666666666662', '${sharedStoreId}', '+880200', 'c2@example.com');

        INSERT INTO public.product_categories (id, store_id, website_id, name, image_url) VALUES
          ('${exclCatId}', '${exclStoreId}', '${exclSiteId}', 'Excl Cat', '${ownerId}/${exclSiteId}/cat.png'),
          ('${sharedCatId}', '${sharedStoreId}', NULL, 'Shared Store Cat', '${ownerId}/${sharedStoreId}/shared-cat.png');

        INSERT INTO public.product_category_assignments (product_id, category_id, store_id, website_id) VALUES
          ('${exclProdId}', '${exclCatId}', '${exclStoreId}', '${exclSiteId}'),
          ('${sharedProdId}', '${sharedCatId}', '${sharedStoreId}', NULL),
          ('${delOnlyProdId}', '${sharedCatId}', '${sharedStoreId}', '${delSharedSiteId}');

        INSERT INTO public.website_blog_posts (website_id, store_id, title, author_name, cover_image_url, excerpt, content) VALUES
          ('${exclSiteId}', '${exclStoreId}', 'Excl Post', 'Author', '${ownerId}/${exclSiteId}/blog-cover.png',
            'See https://proj.supabase.co/storage/v1/object/public/website-assets/${ownerId}/${exclSiteId}/excerpt-img.png',
            'Body with https://proj.supabase.co/storage/v1/object/public/website-assets/${ownerId}/${exclSiteId}/inline-img.png and https://proj.supabase.co/storage/v1/object/public/other-bucket/doc.pdf'),
          ('${sibSiteId}', '${sharedStoreId}', 'Sib Post', 'Author', '${ownerId}/${sibSiteId}/sib-cover.png',
            'Kept', 'Shared ref https://proj.supabase.co/storage/v1/object/public/website-assets/${ownerId}/${exclSiteId}/kept-by-blog.png');

        INSERT INTO public.business_module_records (website_id, store_id, module_type, customer_name, payload) VALUES
          ('${exclSiteId}', '${exclStoreId}', 'booking', 'Guest A', '{"photo":"${ownerId}/${exclSiteId}/booking.png"}'::jsonb),
          ('${sibSiteId}', '${sharedStoreId}', 'booking', 'Guest B', '{"photo":"${ownerId}/${sibSiteId}/sib-booking.png","ref":"${ownerId}/${exclSiteId}/kept-by-mod.png"}'::jsonb);

        INSERT INTO public.merchant_checkout_settings (website_id, store_id, settings) VALUES
          ('${exclSiteId}', '${exclStoreId}', '{"cod":true}'::jsonb),
          ('${delSharedSiteId}', '${sharedStoreId}', '{"cod":false}'::jsonb);

        INSERT INTO public.merchant_payment_gateway_secrets (website_id, store_id, encrypted_secret) VALUES
          ('${exclSiteId}', '${exclStoreId}', 'ciphertext-never-returned'),
          ('${delSharedSiteId}', '${sharedStoreId}', 'ciphertext-2');

        INSERT INTO public.payment_requests (id, user_id, store_id, service_type, service_id, status) VALUES
          ('77777777-7777-4777-8777-777777777771', '${ownerId}', '${exclStoreId}', 'website_subscription', '${exclSiteId}', 'approved');

        INSERT INTO public.service_trials (id, user_id, store_id, service_category, status) VALUES
          ('88888888-8888-4888-8888-888888888881', '${ownerId}', '${exclStoreId}', 'website', 'converted');

        INSERT INTO public.support_tickets (id, user_id, website_id, messages) VALUES
          ('99999999-9999-4999-8999-999999999991', '${ownerId}', '${exclSiteId}', '[{"text":"help"}]'::jsonb);
      `);

      // Test guard_reserved_storage_paths() on all 3 newly attached tables
      await db.exec(`
        INSERT INTO public.storage_deletion_reservations (object_path, object_path_lower, website_id, status) VALUES
          ('${ownerId}/${exclSiteId}/blocked-mod.png', '${ownerId}/${exclSiteId}/blocked-mod.png', '${exclSiteId}', 'manual_review');
      `);
      await assert.rejects(
        () =>
          db.exec(`
            INSERT INTO public.website_blog_posts (website_id, store_id, title, cover_image_url)
            VALUES ('${sibSiteId}', '${sharedStoreId}', 'Bad', '${ownerId}/${exclSiteId}/blocked-mod.png')
          `),
        /currently reserved for permanent deletion/i
      );
      await assert.rejects(
        () =>
          db.exec(`
            INSERT INTO public.product_categories (store_id, website_id, name, image_url)
            VALUES ('${sharedStoreId}', '${sibSiteId}', 'Bad Cat', '${ownerId}/${exclSiteId}/blocked-mod.png')
          `),
        /currently reserved for permanent deletion/i
      );
      await assert.rejects(
        () =>
          db.exec(`
            INSERT INTO public.business_module_records (website_id, store_id, module_type, payload)
            VALUES ('${sibSiteId}', '${sharedStoreId}', 'booking', '{"img":"${ownerId}/${exclSiteId}/blocked-mod.png"}'::jsonb)
          `),
        /currently reserved for permanent deletion/i
      );

      // Post-delete dangling reference metadata recorded on existing terminal 'deleted' row
      await db.exec(`
        INSERT INTO public.business_module_records (website_id, store_id, module_type, payload)
        VALUES ('${sibSiteId}', '${sharedStoreId}', 'booking', '{"img":"o/w/obj-1.png"}'::jsonb)
      `);
      const dang = await db.query<{ status: string; referenced_by_table: string; referenced_after_delete_at: string | null }>(
        `SELECT status, referenced_by_table, referenced_after_delete_at::text FROM public.storage_deletion_reservations WHERE object_path_lower = 'o/w/obj-1.png'`
      );
      assert.equal(dang.rows[0].status, 'deleted');
      assert.equal(dang.rows[0].referenced_by_table, 'business_module_records');
      assert.ok(dang.rows[0].referenced_after_delete_at);

      // Check find_surviving_website_asset_references catches blog content, category, store banner, and module payload refs
      const survRes = await db.query<{ refs: string[] }>(
        `SELECT public.find_surviving_website_asset_references($1::text[], $2::uuid, ARRAY[]::uuid[], $3::uuid) AS refs`,
        [
          [
            `${ownerId}/${exclSiteId}/kept-by-sib.png`,
            `${ownerId}/${exclSiteId}/kept-by-blog.png`,
            `${ownerId}/${exclSiteId}/kept-by-mod.png`,
            `${ownerId}/${sharedStoreId}/shared-banner.png`,
            `${ownerId}/${sharedStoreId}/shared-cat.png`,
            `${ownerId}/${exclSiteId}/hero.png`,
          ],
          exclSiteId,
          exclStoreId,
        ]
      );
      assert.deepEqual(
        survRes.rows[0].refs.sort(),
        [
          `${ownerId}/${exclSiteId}/kept-by-blog.png`,
          `${ownerId}/${exclSiteId}/kept-by-mod.png`,
          `${ownerId}/${exclSiteId}/kept-by-sib.png`,
          `${ownerId}/${sharedStoreId}/shared-banner.png`,
          `${ownerId}/${sharedStoreId}/shared-cat.png`,
        ].sort()
      );

      // Delete EXCLUSIVE website + store
      const exclRes = await db.query<{ res: any }>(
        `SELECT public.admin_permanently_delete_website($1::uuid, $2::uuid, 'excl-site', 'GDPR erasure') AS res`,
        [exclSiteId, adminId]
      );
      const r1 = exclRes.rows[0].res;
      assert.equal(r1.success, true);
      assert.equal(r1.deletedStoreId, exclStoreId);
      assert.equal(r1.deletedCounts.products, 1);
      assert.equal(r1.deletedCounts.inventoryMovements, 1);
      assert.equal(r1.deletedCounts.customers, 1);
      assert.equal(r1.deletedCounts.orders, 1);
      assert.equal(r1.deletedCounts.blogPosts, 1);
      assert.equal(r1.deletedCounts.businessModuleRecords, 1);
      assert.equal(r1.deletedCounts.productCategories, 1);
      assert.equal(r1.deletedCounts.productCategoryAssignments, 1);
      assert.equal(r1.deletedCounts.merchantCheckoutSettings, 1);
      assert.equal(r1.deletedCounts.merchantPaymentGatewaySecrets, 1);
      assert.equal(r1.retainedCounts.paymentRequests, 1);
      assert.equal(r1.retainedCounts.serviceTrials, 1);
      assert.equal(r1.retainedCounts.lifecycleAuditLogs, 1);
      assert.equal(r1.retainedCounts.preservedStoreOrders, 0);

      // Secret ciphertext must NEVER appear in RPC JSON output
      assert.doesNotMatch(JSON.stringify(r1), /ciphertext-never-returned/);

      // Candidate Storage paths include blog cover, excerpt, inline, category, module booking, product, and hero
      for (const expectedPath of [
        `${ownerId}/${exclSiteId}/hero.png`,
        `${ownerId}/${exclSiteId}/cat.png`,
        `${ownerId}/${exclSiteId}/blog-cover.png`,
        `${ownerId}/${exclSiteId}/excerpt-img.png`,
        `${ownerId}/${exclSiteId}/inline-img.png`,
        `${ownerId}/${exclSiteId}/booking.png`,
        `${ownerId}/${exclStoreId}/products/excl.png`,
      ]) {
        assert.ok(r1.cleanupObjectPaths.includes(expectedPath), `Missing cleanup path: ${expectedPath}`);
      }
      // Shared sibling-referenced path must be preserved
      assert.ok(r1.preservedReferencedObjectPaths.includes(`${ownerId}/${exclSiteId}/kept-by-sib.png`));
      // Uncertain non-canonical bucket URL inside blog content must route to manual review
      assert.ok(
        r1.manualReviewObjectPaths.includes('https://proj.supabase.co/storage/v1/object/public/other-bucket/doc.pdf')
      );
      assert.equal(r1.manualReviewRequired, true);

      // Legal retention records preserved & profile unlinked (never deleted)
      const retainedPr = await db.query<{ store_id: string | null }>(
        `SELECT store_id FROM public.payment_requests WHERE id = '77777777-7777-4777-8777-777777777771'`
      );
      assert.equal(retainedPr.rows.length, 1);
      assert.equal(retainedPr.rows[0].store_id, null);

      const retainedTrial = await db.query<{ store_id: string | null }>(
        `SELECT store_id FROM public.service_trials WHERE id = '88888888-8888-4888-8888-888888888881'`
      );
      assert.equal(retainedTrial.rows.length, 1);
      assert.equal(retainedTrial.rows[0].store_id, null);

      const ownerProf = await db.query<{ id: string; store_id: string | null }>(
        `SELECT id, store_id FROM public.profiles WHERE id = $1`,
        [ownerId]
      );
      assert.equal(ownerProf.rows.length, 1);
      // Owner profile automatically reassigned to surviving sharedStoreId
      assert.equal(ownerProf.rows[0].store_id, sharedStoreId);

      // Exclusive blog posts & module records are completely erased
      const exclBlogCount = await db.query<{ cnt: number }>(
        `SELECT count(*)::int AS cnt FROM public.website_blog_posts WHERE website_id = $1`,
        [exclSiteId]
      );
      assert.equal(exclBlogCount.rows[0].cnt, 0);

      // Delete ONE website on a SHARED store — sibling data & store must remain intact
      const sharedRes = await db.query<{ res: any }>(
        `SELECT public.admin_permanently_delete_website($1::uuid, $2::uuid, 'del-shared', 'site retirement') AS res`,
        [delSharedSiteId, adminId]
      );
      const r2 = sharedRes.rows[0].res;
      assert.equal(r2.success, true);
      assert.equal(r2.deletedStoreId, null);
      assert.equal(r2.preservedStoreId, sharedStoreId);
      assert.equal(r2.isSharedStore, true);
      assert.equal(r2.storePreserved, true);
      assert.ok(r2.storePreservationReasons.includes('sibling_websites'));
      assert.ok(r2.preservedSharedProductIds.includes(sharedProdId));
      assert.ok(r2.deletedProductIds.includes(delOnlyProdId));
      assert.equal(r2.deletedCounts.products, 1);
      assert.equal(r2.deletedCounts.merchantCheckoutSettings, 1);
      assert.equal(r2.deletedCounts.merchantPaymentGatewaySecrets, 1);
      assert.equal(r2.retainedCounts.preservedStoreOrders, 1);
      assert.ok(r2.preservedReferencedObjectPaths.includes(`${ownerId}/${sharedStoreId}/shared-banner.png`));

      // Shared product promoted to website_id = NULL, sibling blog/category/module untouched
      const sharedProd = await db.query<{ website_id: string | null }>(
        `SELECT website_id FROM public.products WHERE id = $1`,
        [sharedProdId]
      );
      assert.equal(sharedProd.rows[0].website_id, null);

      const sibBlog = await db.query<{ cnt: number }>(
        `SELECT count(*)::int AS cnt FROM public.website_blog_posts WHERE website_id = $1`,
        [sibSiteId]
      );
      assert.equal(sibBlog.rows[0].cnt, 1);

      const sibCat = await db.query<{ cnt: number }>(
        `SELECT count(*)::int AS cnt FROM public.product_categories WHERE id = $1`,
        [sharedCatId]
      );
      assert.equal(sibCat.rows[0].cnt, 1);
    } finally {
      await db.close();
    }
  });
});
