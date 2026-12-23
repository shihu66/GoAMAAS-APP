import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { PGlite } from '@electric-sql/pglite';

import handler from '../api/admin-website-action.ts';

const PROD_BASELINE_CSV_PATH = path.resolve(
  'tests/fixtures/aistudio/Supabase_Snippet_Untitled_query__8__7c63b3ba.csv'
);
const RECONCILE_20261222_PATH = path.resolve(
  'proposed_migrations/20261222_reconcile_prod_6state_website_deletion_safety.sql'
);
const ERASURE_20261223_MIGRATION_PATH = path.resolve(
  'proposed_migrations/20261223_website_data_erasure_engine.sql'
);
const ERASURE_20261224_MIGRATION_PATH = path.resolve(
  'proposed_migrations/20261224_website_erasure_management_system.sql'
);
const LEGACY_20261225_MIGRATION_PATH = path.resolve(
  'proposed_migrations/20261225_legacy_erasure_provenance.sql'
);
const LEGACY_20261225_POST_VERIFY_PATH = path.resolve(
  'proposed_migrations/20261225_legacy_erasure_provenance_post_verify.sql'
);
const GENERAL_20261226_PREFLIGHT_PATH = path.resolve(
  'proposed_migrations/20261226_general_preserved_store_asset_provenance_preflight.sql'
);
const GENERAL_20261226_MIGRATION_PATH = path.resolve(
  'proposed_migrations/20261226_general_preserved_store_asset_provenance.sql'
);
const GENERAL_20261226_POST_VERIFY_PATH = path.resolve(
  'proposed_migrations/20261226_general_preserved_store_asset_provenance_post_verify.sql'
);
const GENERAL_20261226_ROLLBACK_PATH = path.resolve(
  'proposed_migrations/20261226_general_preserved_store_asset_provenance_rollback.sql'
);

interface CsvBaselineRow {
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

const ADMIN_ID = '11111111-1111-4111-8111-111111111111';
const OWNER_A_ID = '22222222-2222-4222-8222-222222222222';
const OWNER_B_ID = '33333333-3333-4333-8333-333333333333';
const SUPABASE_URL = 'https://example-test-project.supabase.co';

const origEnv = { ...process.env };
const origFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = origFetch;
  process.env = { ...origEnv };
});

async function createDb(options?: { apply20261225?: boolean; apply20261226?: boolean }): Promise<PGlite> {
  const csvRows = parseCsvRows(fs.readFileSync(PROD_BASELINE_CSV_PATH, 'utf8'));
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
    CREATE TABLE public.website_blog_posts (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      website_id uuid,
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

    ALTER TABLE public.website_deletion_storage_cleanups ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.storage_deletion_reservations ENABLE ROW LEVEL SECURITY;
    REVOKE ALL ON public.storage_deletion_reservations FROM PUBLIC, anon, authenticated;
    REVOKE ALL ON public.website_deletion_storage_cleanups FROM PUBLIC, anon, authenticated;
    GRANT SELECT ON public.website_deletion_storage_cleanups TO authenticated;
    GRANT ALL ON public.storage_deletion_reservations, public.website_deletion_storage_cleanups TO service_role;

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

  await db.exec(fs.readFileSync(RECONCILE_20261222_PATH, 'utf8'));
  await db.exec(fs.readFileSync(ERASURE_20261223_MIGRATION_PATH, 'utf8'));
  await db.exec(fs.readFileSync(ERASURE_20261224_MIGRATION_PATH, 'utf8'));

  if (options?.apply20261225 ?? true) {
    await db.exec(fs.readFileSync(LEGACY_20261225_MIGRATION_PATH, 'utf8'));
  }
  if (options?.apply20261226 ?? true) {
    await db.exec(fs.readFileSync(GENERAL_20261226_MIGRATION_PATH, 'utf8'));
  }

  await db.query(
    `INSERT INTO public.profiles (id, role, email, full_name)
     VALUES ($1, 'admin', 'official.amaas.dev@gmail.com', 'Platform Admin'),
            ($2, 'merchant', 'owner-a@example.com', 'Owner A'),
            ($3, 'merchant', 'owner-b@example.com', 'Owner B')`,
    [ADMIN_ID, OWNER_A_ID, OWNER_B_ID]
  );

  return db;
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

describe('20261226 general preserved-store asset provenance (heroes, logos, products, shared, cross-owner)', () => {
  it('passes preflight on both 20261224 and 20261225 baselines, aborts on drift, passes post-verify, and rolls back to 20261225', async () => {
    // Path A: straight from 20261224
    const db24 = await createDb({ apply20261225: false, apply20261226: false });
    try {
      const pre24 = await db24.exec(fs.readFileSync(GENERAL_20261226_PREFLIGHT_PATH, 'utf8'));
      const preRows24 = pre24.find((r) => r.fields.some((f) => f.name === 'hash_match'));
      assert.ok(preRows24);
      assert.equal(preRows24.rows.length, 17);
      for (const row of preRows24.rows as Array<Record<string, unknown>>) {
        assert.equal(row.hash_match, true, `20261224 baseline mismatch for ${row.fn_signature}`);
        assert.equal(row.acl_ok, true);
        assert.equal(row.exact_6state_ok, true);
        assert.equal(row.transition_trigger_ok, true);
        assert.equal(row.erasure_metadata_col_ok, true);
      }

      await db24.exec(fs.readFileSync(GENERAL_20261226_MIGRATION_PATH, 'utf8'));
      const pv24 = await db24.exec(fs.readFileSync(GENERAL_20261226_POST_VERIFY_PATH, 'utf8'));
      const pvRows24 = pv24.find((r) => r.fields.some((f) => f.name === 'hash_match'));
      assert.ok(pvRows24);
      assert.equal(pvRows24.rows.length, 17);
      for (const row of pvRows24.rows as Array<Record<string, unknown>>) {
        assert.equal(row.hash_match, true, `Post-20261226 mismatch for ${row.fn_signature}`);
        assert.equal(row.acl_ok, true);
      }
    } finally {
      await db24.close();
    }

    // Path B: from 20261225 + drift guard + rollback back to 20261225
    const db25 = await createDb({ apply20261225: true, apply20261226: false });
    try {
      const pre25 = await db25.exec(fs.readFileSync(GENERAL_20261226_PREFLIGHT_PATH, 'utf8'));
      const preRows25 = pre25.find((r) => r.fields.some((f) => f.name === 'hash_match'));
      assert.ok(preRows25);
      assert.equal(preRows25.rows.length, 17);
      for (const row of preRows25.rows as Array<Record<string, unknown>>) {
        assert.equal(row.hash_match, true);
        assert.equal(row.acl_ok, true);
      }

      await db25.exec(fs.readFileSync(GENERAL_20261226_MIGRATION_PATH, 'utf8'));
      await db25.exec(fs.readFileSync(GENERAL_20261226_ROLLBACK_PATH, 'utf8'));
      const rbVerify = await db25.exec(fs.readFileSync(LEGACY_20261225_POST_VERIFY_PATH, 'utf8'));
      const rbRows = rbVerify.find((r) => r.fields.some((f) => f.name === 'hash_match'));
      assert.ok(rbRows);
      assert.equal(rbRows.rows.length, 17);
      for (const row of rbRows.rows as Array<Record<string, unknown>>) {
        assert.equal(row.hash_match, true, `Rollback to 20261225 mismatch for ${row.fn_signature}`);
        assert.equal(row.acl_ok, true);
      }
    } finally {
      await db25.close();
    }

    // Drift guard
    const driftDb = await createDb({ apply20261225: true, apply20261226: false });
    try {
      await driftDb.exec(`
        CREATE OR REPLACE FUNCTION public.admin_get_website_erasure_diagnostics(
          p_admin_id uuid,
          p_website_id uuid
        ) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER AS $$
        BEGIN RETURN '{}'::jsonb; END;
        $$;
      `);
      await assert.rejects(
        () => driftDb.exec(fs.readFileSync(GENERAL_20261226_MIGRATION_PATH, 'utf8')),
        /PREFLIGHT_ABORT/
      );
    } finally {
      await driftDb.close();
    }
  });

  it('proves exclusive same-owner preserved-store heroes, logos, products, banners, categories, sections, and blog while preserving shared, store-logo, and cross-owner assets', async () => {
    const db = await createDb();
    try {
      const storeId = '44444444-4444-4444-8444-444444444444';
      const deletedWebsiteId = '55555555-5555-4555-8555-555555555555';
      const siblingWebsiteId = '66666666-6666-4666-8666-666666666666';

      const exclHero = `${OWNER_B_ID}/${storeId}/heroes/1001-hero.jpg`;
      const exclLogo = `${OWNER_B_ID}/${storeId}/logos/1002-logo.jpg`;
      const exclConfigProduct = `${OWNER_B_ID}/${storeId}/products/1003-config-prod.jpg`;
      const exclBanner = `${OWNER_B_ID}/${storeId}/banners/1004-banner.jpg`;
      const exclSection = `${OWNER_B_ID}/${storeId}/sections/1005-section.jpg`;
      const exclCategory = `${OWNER_B_ID}/${storeId}/categories/1006-cat.jpg`;
      const exclBlog = `${OWNER_B_ID}/${storeId}/blog/1007-blog.jpg`;

      const sharedHero = `${OWNER_B_ID}/${storeId}/heroes/2001-shared-hero.jpg`;
      const sharedStoreLogo = `${OWNER_B_ID}/${storeId}/logos/2002-store-logo.jpg`;
      const sharedProduct = `${OWNER_B_ID}/${storeId}/products/2003-shared-prod.jpg`;
      const crossOwnerHero = `${OWNER_A_ID}/${storeId}/heroes/3001-cross-owner-hero.jpg`;
      const unprovenHero = `${OWNER_B_ID}/${storeId}/heroes/4001-unproven-legacy.jpg`;
      const unprovenLogo = `${OWNER_B_ID}/${storeId}/logos/4002-unproven-legacy.jpg`;
      const unprovenProduct = `${OWNER_B_ID}/${storeId}/products/4003-unproven-legacy.jpg`;
      const traversalHero = `${OWNER_B_ID}/${storeId}/heroes/../secret.jpg`;

      await db.query(
        `INSERT INTO public.stores (id, owner_id, name, logo_url) VALUES ($1, $2, 'Shared Store', $3)`,
        [storeId, OWNER_B_ID, sharedStoreLogo]
      );
      await db.query(
        `INSERT INTO public.subscribed_websites (id, user_id, store_id, business_name, subdomain, status, config)
         VALUES ($1, $2, $3, 'Deleted Site', 'deleted-site', 'active', $4::jsonb),
                ($5, $2, $3, 'Sibling Site', 'sibling-site', 'active', $6::jsonb)`,
        [
          deletedWebsiteId,
          OWNER_B_ID,
          storeId,
          JSON.stringify({
            heroImageUrl: exclHero,
            logoUrl: exclLogo,
            bannerImageUrl: exclBanner,
            sectionImage: exclSection,
            catalogPreview: [{ imageUrl: exclConfigProduct }],
            sharedHeroRef: sharedHero,
            storeLogoRef: sharedStoreLogo,
            sharedProductRef: sharedProduct,
            crossOwnerHeroRef: crossOwnerHero,
          }),
          siblingWebsiteId,
          JSON.stringify({
            heroImageUrl: sharedHero,
            featuredProduct: sharedProduct,
          }),
        ]
      );
      await db.query(
        `INSERT INTO public.product_categories (store_id, website_id, name, image_url)
         VALUES ($1, $2, 'Cat One', $3)`,
        [storeId, deletedWebsiteId, exclCategory]
      );
      await db.query(
        `INSERT INTO public.website_blog_posts (website_id, store_id, title, cover_image_url)
         VALUES ($1, $2, 'Post One', $3)`,
        [deletedWebsiteId, storeId, exclBlog]
      );

      const delRes = await db.query<{
        res: {
          cleanupObjectPaths: string[];
          deletedWebsiteProvenStoreAssetPaths: string[];
          preservedReferencedObjectPaths: string[];
          manualReviewObjectPaths: string[];
        };
      }>(
        `SELECT public.admin_permanently_delete_website($1, $2, 'deleted-site', 'General provenance test') AS res`,
        [deletedWebsiteId, ADMIN_ID]
      );
      const result = delRes.rows[0].res;

      const expectedProven = [
        exclHero,
        exclLogo,
        exclConfigProduct,
        exclBanner,
        exclSection,
        exclCategory,
        exclBlog,
      ];
      for (const p of expectedProven) {
        assert.ok(result.cleanupObjectPaths.includes(p), `Expected cleanupObjectPaths to include ${p}`);
        assert.ok(
          result.deletedWebsiteProvenStoreAssetPaths.includes(p),
          `Expected deletedWebsiteProvenStoreAssetPaths to include ${p}`
        );
      }

      for (const p of [sharedHero, sharedStoreLogo, sharedProduct]) {
        assert.ok(result.preservedReferencedObjectPaths.includes(p), `Expected preserved ref: ${p}`);
        assert.ok(!result.cleanupObjectPaths.includes(p), `Must not clean up shared asset: ${p}`);
        assert.ok(
          !result.deletedWebsiteProvenStoreAssetPaths.includes(p),
          `Must not mark shared asset as proven deletable: ${p}`
        );
      }

      assert.ok(result.manualReviewObjectPaths.includes(crossOwnerHero));
      assert.ok(!result.cleanupObjectPaths.includes(crossOwnerHero));

      // Inject unproven legacy heroes/, logos/, products/, and traversal path -> all MUST remain blocked!
      await db.query(
        `UPDATE public.website_deletion_storage_cleanups
         SET manual_review_paths = manual_review_paths || $2::jsonb
         WHERE website_id = $1`,
        [deletedWebsiteId, JSON.stringify([unprovenHero, unprovenLogo, unprovenProduct, traversalHero])]
      );

      const diagRes = await db.query<{ diag: { objects: Array<Record<string, unknown>> } }>(
        `SELECT public.admin_get_website_erasure_diagnostics($1, $2) AS diag`,
        [ADMIN_ID, deletedWebsiteId]
      );
      const diagByPath = new Map(diagRes.rows[0].diag.objects.map((o) => [String(o.objectPath), o]));

      assert.equal(diagByPath.get(exclHero)?.provenanceStatus, 'proven_preserved_store_asset');
      assert.equal(diagByPath.get(exclLogo)?.provenanceStatus, 'proven_preserved_store_asset');
      assert.equal(diagByPath.get(exclConfigProduct)?.provenanceStatus, 'proven_deleted_product');
      assert.equal(diagByPath.get(exclBlog)?.provenanceStatus, 'proven_preserved_store_blog');
      assert.equal(diagByPath.get(crossOwnerHero)?.provenanceStatus, 'cross_owner_mismatch');
      assert.equal(diagByPath.get(crossOwnerHero)?.ownerMismatch, true);
      assert.equal(diagByPath.get(unprovenHero)?.provenanceStatus, 'preserved_store_unproven');
      assert.equal(diagByPath.get(unprovenHero)?.eligibleForFreshVerification, false);
      assert.equal(diagByPath.get(unprovenLogo)?.provenanceStatus, 'preserved_store_unproven');
      assert.equal(diagByPath.get(unprovenProduct)?.provenanceStatus, 'preserved_store_unproven');
      assert.equal(diagByPath.get(traversalHero)?.eligibleForFreshVerification, false);

      const revRes = await db.query<{
        res: { reverifiedPaths: string[]; stillBlocked: Array<{ objectPath: string; code: string }> };
      }>(
        `SELECT public.admin_reverify_website_erasure_paths($1, $2, $3::jsonb, 'Verify blocked items') AS res`,
        [
          ADMIN_ID,
          deletedWebsiteId,
          JSON.stringify([crossOwnerHero, unprovenHero, unprovenLogo, unprovenProduct, traversalHero]),
        ]
      );
      assert.equal(revRes.rows[0].res.reverifiedPaths.length, 0);
      const blocked = new Map(revRes.rows[0].res.stillBlocked.map((b) => [b.objectPath, b.code]));
      assert.equal(blocked.get(crossOwnerHero), 'CROSS_OWNER_STORAGE_MISMATCH');
      assert.equal(blocked.get(unprovenHero), 'PRESERVED_STORE_UNPROVEN_PATH');
      assert.equal(blocked.get(unprovenLogo), 'PRESERVED_STORE_UNPROVEN_PATH');
      assert.equal(blocked.get(unprovenProduct), 'PRESERVED_STORE_UNPROVEN_PATH');
      assert.equal(blocked.get(traversalHero), 'PRESERVED_STORE_UNPROVEN_PATH');
    } finally {
      await db.close();
    }
  });

  it('API delete_website deletes proven preserved-store heroes/logos/products via 6-state flow and keeps unproven/cross-owner paths in manual review', async () => {
    process.env.VITE_SUPABASE_URL = SUPABASE_URL;
    process.env.VITE_SUPABASE_ANON_KEY = 'anon-key';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-key';

    const websiteId = '77777777-7777-4777-8777-777777777777';
    const storeId = '88888888-8888-4888-8888-888888888888';
    const token = '99999999-9999-4999-8999-999999999999';

    const provenHero = `${OWNER_B_ID}/${storeId}/heroes/proven-hero.jpg`;
    const provenLogo = `${OWNER_B_ID}/${storeId}/logos/proven-logo.jpg`;
    const provenProduct = `${OWNER_B_ID}/${storeId}/products/proven-prod.jpg`;
    const unprovenHero = `${OWNER_B_ID}/${storeId}/heroes/unproven-hero.jpg`;
    const crossOwnerLogo = `${OWNER_A_ID}/${storeId}/logos/cross-owner-logo.jpg`;

    const deletedFromStorage: string[] = [];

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
      if (u.includes('/rest/v1/subscribed_websites') && u.includes(`id=eq.${websiteId}`)) {
        return new Response(
          JSON.stringify([
            {
              id: websiteId,
              user_id: OWNER_B_ID,
              store_id: storeId,
              subdomain: 'testsite',
              full_domain: 'testsite.amaas.xyz',
              business_name: 'Test Site',
              config: {
                heroImageUrl: `${SUPABASE_URL}/storage/v1/object/public/website-assets/${provenHero}`,
                logoUrl: `${SUPABASE_URL}/storage/v1/object/public/website-assets/${provenLogo}`,
                productPreview: `${SUPABASE_URL}/storage/v1/object/public/website-assets/${provenProduct}`,
              },
            },
          ]),
          { status: 200 }
        );
      }
      if (u.includes('/rest/v1/rpc/admin_permanently_delete_website')) {
        return new Response(
          JSON.stringify({
            success: true,
            code: 'DELETED',
            deletedWebsiteId: websiteId,
            deletedStoreId: null,
            preservedStoreId: storeId,
            isSharedStore: true,
            storePreserved: true,
            storePreservationReasons: ['shared_with_other_website'],
            deletedProductIds: [],
            preservedSharedProductIds: [],
            deletedProductImageUrls: [],
            cleanupObjectPaths: [provenHero, provenLogo, provenProduct, unprovenHero, crossOwnerLogo],
            deletedWebsiteProvenStoreAssetPaths: [provenHero, provenLogo, provenProduct],
            deletedWebsiteProvenBlogPaths: [],
            preservedReferencedObjectPaths: [],
            manualReviewObjectPaths: [],
            manualReviewRequired: false,
            ownerUserId: OWNER_B_ID,
          }),
          { status: 200 }
        );
      }
      if (u.includes('/rest/v1/rpc/admin_verify_storage_paths_for_deletion')) {
        const body = JSON.parse(String(init?.body || '{}')) as { p_candidate_paths?: string[] };
        const nowIso = new Date().toISOString();
        return new Response(
          JSON.stringify({
            success: true,
            verificationToken: token,
            serverNow: nowIso,
            leaseExpiresAt: new Date(Date.now() + 300_000).toISOString(),
            safeToDeletePaths: body.p_candidate_paths ?? [],
            referencedPaths: [],
            abortedPaths: [],
            alreadyDeletedPaths: [],
            manualReviewPaths: [],
            staleRejectedPaths: [],
          }),
          { status: 200 }
        );
      }
      if (u.includes('/rest/v1/rpc/admin_record_website_storage_cleanup_result')) {
        return new Response(JSON.stringify({ success: true }), { status: 200 });
      }
      if (u.includes('/storage/v1/bucket')) {
        return new Response(JSON.stringify([{ id: 'website-assets', name: 'website-assets' }]), { status: 200 });
      }
      if (u.includes('/storage/v1/object/list/')) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      if (u.includes('/storage/v1/object/website-assets') && init?.method === 'DELETE') {
        const body = JSON.parse(String(init?.body || '{}')) as { prefixes?: string[] };
        for (const p of body.prefixes ?? []) deletedFromStorage.push(p);
        return new Response(
          JSON.stringify((body.prefixes ?? []).map((name) => ({ name }))),
          { status: 200 }
        );
      }
      if (u.includes('/rest/v1/')) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      return new Response(JSON.stringify({}), { status: 200 });
    }) as typeof fetch;

    const { req, res, getResult } = createMockReqRes(
      {
        action: 'delete',
        websiteId,
        explicitConfirmed: true,
        confirmSubdomain: 'testsite',
        reason: 'Regression test',
      },
      makeFakeJwt(ADMIN_ID, 'aal2')
    );

    await handler(req, res);
    const out = getResult();
    assert.equal(out.statusCode, 200, JSON.stringify(out.body));
    assert.ok(deletedFromStorage.includes(provenHero));
    assert.ok(deletedFromStorage.includes(provenLogo));
    assert.ok(deletedFromStorage.includes(provenProduct));
    assert.ok(!deletedFromStorage.includes(unprovenHero), 'Must never delete unproven preserved-store hero');
    assert.ok(!deletedFromStorage.includes(crossOwnerLogo), 'Must never delete cross-owner logo');
    assert.ok(Array.isArray(out.body.manualReviewAssetPaths));
    assert.ok((out.body.manualReviewAssetPaths as string[]).includes(unprovenHero));
    assert.ok((out.body.manualReviewAssetPaths as string[]).includes(crossOwnerLogo));
  });
});
