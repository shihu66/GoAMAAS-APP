import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { PGlite } from '@electric-sql/pglite';

import {
  WEBSITE_ERASURE_ENGINE_VERSION,
  IMMUTABLE_BACKUP_POLICY,
  LEGALLY_RETAINED_RECORD_POLICIES,
  GLOBAL_ACCOUNT_RETENTION_POLICY,
  computeFinalErasureVerification,
  buildErasureComplianceBreakdown,
  getInventoryTablesForExtensionAudit,
} from '../src/lib/websiteErasure.ts';
import handler, {
  checkStorageObjectAbsent,
  removeStorageObjectsBatch,
  evaluateFinalErasureVerification,
  normalizeSchemaAuditPayload,
  normalizeErasureObjectDiagnostic,
  normalizeErasureJobSummary,
} from '../api/admin-website-action.ts';

const PROD_BASELINE_CSV_PATH = path.resolve(
  'tests/fixtures/aistudio/Supabase_Snippet_Untitled_query__8__7c63b3ba.csv'
);
const RECONCILE_20261222_PATH = path.resolve(
  'proposed_migrations/20261222_reconcile_prod_6state_website_deletion_safety.sql'
);
const ERASURE_20261223_MIGRATION_PATH = path.resolve(
  'proposed_migrations/20261223_website_data_erasure_engine.sql'
);
const ERASURE_20261224_PREFLIGHT_PATH = path.resolve(
  'proposed_migrations/20261224_website_erasure_management_system_preflight.sql'
);
const ERASURE_20261224_MIGRATION_PATH = path.resolve(
  'proposed_migrations/20261224_website_erasure_management_system.sql'
);
const ERASURE_20261224_POST_VERIFY_PATH = path.resolve(
  'proposed_migrations/20261224_website_erasure_management_system_post_verify.sql'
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

function normalizeProsrcSha(src: string): string {
  const norm = src.replace(/\r\n/g, '\n').replace(/\r/g, '\n').replace(/^[ \t\n]+|[ \t\n]+$/g, '');
  return crypto.createHash('sha256').update(norm, 'utf8').digest('hex');
}

const ADMIN_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const OWNER_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const OTHER_OWNER_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

async function createPost20261223Db(options?: { apply20261224?: boolean }): Promise<PGlite> {
  const csvRows = parseCsvRows(fs.readFileSync(PROD_BASELINE_CSV_PATH, 'utf8'));
  assert.equal(csvRows.length, 9);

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

  if (options?.apply20261224 ?? true) {
    await db.exec(fs.readFileSync(ERASURE_20261224_MIGRATION_PATH, 'utf8'));
  }

  await db.query(
    `INSERT INTO public.profiles (id, role, email, full_name)
     VALUES ($1, 'admin', 'official.amaas.dev@gmail.com', 'Platform Admin'),
            ($2, 'merchant', 'merchant1@example.com', 'Merchant One'),
            ($3, 'merchant', 'merchant2@example.com', 'Merchant Two')`,
    [ADMIN_ID, OWNER_ID, OTHER_OWNER_ID]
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

describe('Website Data Erasure Management System — Migration Preflight, Post-Verify & Drift Guard', () => {
  it('passes preflight cleanly on post-20261223 baseline and aborts cleanly on drifted functions', async () => {
    const cleanDb = await createPost20261223Db({ apply20261224: false });
    const preflightSql = fs.readFileSync(ERASURE_20261224_PREFLIGHT_PATH, 'utf8');
    const preRes = await cleanDb.query<{
      sig: string;
      hash_match: boolean;
      acl_ok: boolean;
      exact_6state_ok: boolean;
    }>(preflightSql);
    assert.equal(preRes.rows.length, 12);
    for (const row of preRes.rows) {
      assert.equal(row.hash_match, true, `Preflight hash_match false for ${row.sig}`);
      assert.equal(row.acl_ok, true, `Preflight acl_ok false for ${row.sig}`);
      assert.equal(row.exact_6state_ok, true);
    }

    // Now simulate drift on one of the 20261223 functions before running migration
    await cleanDb.exec(`
      CREATE OR REPLACE FUNCTION public.validate_storage_deletion_reservation_transition()
      RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
      BEGIN RETURN NEW; END;
      $$;
    `);
    await assert.rejects(
      () => cleanDb.exec(fs.readFileSync(ERASURE_20261224_MIGRATION_PATH, 'utf8')),
      /PREFLIGHT_ABORT/
    );
  });

  it('produces exact deterministic hashes, service_role-only ACLs, and clean post-verify verdict across all 17 functions', async () => {
    const db = await createPost20261223Db({ apply20261224: true });
    const sigs = [
      'public.extract_text_website_asset_paths(text)',
      'public.extract_text_uncertain_storage_refs(text)',
      'public.find_surviving_website_asset_references(text[], uuid, uuid[], uuid)',
      'public.guard_reserved_storage_paths()',
      'public.admin_permanently_delete_website(uuid, uuid, text, text)',
      'public.admin_delete_subscribed_website(uuid)',
      'public.admin_verify_storage_paths_for_deletion(uuid, jsonb, uuid, uuid)',
      'public.admin_record_website_storage_cleanup_result(uuid, uuid, text, integer, jsonb, text, jsonb, jsonb, uuid)',
      'public.admin_recover_storage_deletion_reservation(uuid, uuid, jsonb, text, text)',
      'public.admin_get_pending_website_storage_cleanups(uuid, integer)',
      'public.admin_get_website_storage_cleanup_job(uuid, uuid)',
      'public.validate_storage_deletion_reservation_transition()',
      'public.admin_detect_uninventoried_erasure_tables()',
      'public.diagnose_storage_path_references(text[], uuid, uuid[], uuid)',
      'public.admin_list_website_erasure_jobs(uuid, text, integer)',
      'public.admin_get_website_erasure_diagnostics(uuid, uuid)',
      'public.admin_reverify_website_erasure_paths(uuid, uuid, jsonb, text)',
    ];

    const res = await db.query<{
      sig: string;
      prosrc: string;
      anon_exec: boolean;
      auth_exec: boolean;
      svc_exec: boolean;
    }>(
      `SELECT
         s.sig,
         p.prosrc,
         has_function_privilege('anon', s.sig, 'EXECUTE') AS anon_exec,
         has_function_privilege('authenticated', s.sig, 'EXECUTE') AS auth_exec,
         has_function_privilege('service_role', s.sig, 'EXECUTE') AS svc_exec
       FROM unnest($1::text[]) AS s(sig)
       LEFT JOIN pg_proc p ON p.oid = to_regprocedure(s.sig)`,
      [sigs]
    );

    assert.equal(res.rows.length, 17);
    const computedHashes: Record<string, string> = {};
    for (const row of res.rows) {
      assert.ok(row.prosrc, `Missing function ${row.sig}`);
      assert.equal(row.anon_exec, false, `${row.sig} must revoke anon`);
      assert.equal(row.auth_exec, false, `${row.sig} must revoke authenticated`);
      assert.equal(row.svc_exec, true, `${row.sig} must grant service_role`);
      computedHashes[row.sig] = normalizeProsrcSha(row.prosrc);
    }

    assert.equal(fs.existsSync(ERASURE_20261224_POST_VERIFY_PATH), true);
    const postSql = fs.readFileSync(ERASURE_20261224_POST_VERIFY_PATH, 'utf8');
    assert.equal(postSql.includes('TBD'), false, 'Post-verify script must have zero TBD placeholders');
    assert.equal(postSql.includes('REPLACE_ME'), false, 'Post-verify script must have zero placeholders');
    const postRows = await db.query<{
      sig: string;
      hash_match: boolean;
      acl_ok: boolean;
      exact_6state_ok: boolean;
      transition_trigger_ok: boolean;
    }>(postSql);
    assert.equal(postRows.rows.length, 17);
    for (const r of postRows.rows) {
      assert.equal(r.hash_match, true, `Hash mismatch in post-verify for ${r.sig} (expected ${computedHashes[r.sig]})`);
      assert.equal(r.acl_ok, true, `ACL mismatch in post-verify for ${r.sig}`);
      assert.equal(r.exact_6state_ok, true);
      assert.equal(r.transition_trigger_ok, true);
    }
  });

  it('detects uninventoried tables automatically and never silently skips unknown data sources', async () => {
    const db = await createPost20261223Db({ apply20261224: true });

    const baselineRes = await db.query<{ uninv: Array<{ tableName: string }> }>(
      `SELECT public.admin_detect_uninventoried_erasure_tables() AS uninv`
    );
    assert.deepEqual(baselineRes.rows[0].uninv, []);

    // Simulate a future uninventoried feature table added without updating erasure engine
    await db.exec(`
      CREATE TABLE public.custom_addon_items (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        website_id uuid,
        cover_image_url text
      );
    `);

    const driftRes = await db.query<{ uninv: Array<{ tableName: string; columns: string[] }> }>(
      `SELECT public.admin_detect_uninventoried_erasure_tables() AS uninv`
    );
    assert.equal(driftRes.rows[0].uninv.length, 1);
    assert.equal(driftRes.rows[0].uninv[0].tableName, 'custom_addon_items');
    assert.deepEqual(driftRes.rows[0].uninv[0].columns, ['cover_image_url', 'website_id']);

    // Deletion must surface manualReviewRequired: true instead of silently claiming clean completion
    const storeId = '11111111-1111-4111-8111-111111111111';
    const siteId = '22222222-2222-4222-8222-222222222222';
    await db.query(
      `INSERT INTO public.stores (id, owner_id, name) VALUES ($1, $2, 'Drift Store')`,
      [storeId, OWNER_ID]
    );
    await db.query(
      `INSERT INTO public.subscribed_websites (id, user_id, store_id, business_name, subdomain)
       VALUES ($1, $2, $3, 'Drift Site', 'driftshop')`,
      [siteId, OWNER_ID, storeId]
    );

    const delRes = await db.query<{
      out: {
        success: boolean;
        manualReviewRequired: boolean;
        uninventoriedTables: Array<{ tableName: string }>;
      };
    }>(`SELECT public.admin_permanently_delete_website($1, $2, 'driftshop', 'Schema drift check') AS out`, [
      siteId,
      ADMIN_ID,
    ]);
    assert.equal(delRes.rows[0].out.success, true);
    assert.equal(delRes.rows[0].out.manualReviewRequired, true);
    assert.equal(delRes.rows[0].out.uninventoriedTables.length, 1);
    assert.equal(delRes.rows[0].out.uninventoriedTables[0].tableName, 'custom_addon_items');
  });
});

describe('Website Data Erasure Management System — Store Assets, Evidence Diagnostics & Safe Re-Verification', () => {
  it('discovers and deletes exclusive store logo_url and banner_url while preserving shared store assets', async () => {
    const db = await createPost20261223Db({ apply20261224: true });

    const exclStore = '31111111-1111-4111-8111-111111111111';
    const exclSite = '32222222-2222-4222-8222-222222222222';
    const exclLogo = `${OWNER_ID}/${exclStore}/logo.png`;
    const exclBanner = `${OWNER_ID}/${exclStore}/banner.jpg`;

    await db.query(
      `INSERT INTO public.stores (id, owner_id, name, logo_url, banner_url) VALUES ($1, $2, 'Exclusive', $3, $4)`,
      [
        exclStore,
        OWNER_ID,
        `https://rqmgnewipgqgmvzpbrfn.supabase.co/storage/v1/object/public/website-assets/${exclLogo}`,
        exclBanner,
      ]
    );
    await db.query(
      `INSERT INTO public.subscribed_websites (id, user_id, store_id, business_name, subdomain)
       VALUES ($1, $2, $3, 'Exclusive Shop', 'exclshop')`,
      [exclSite, OWNER_ID, exclStore]
    );

    const delExcl = await db.query<{
      out: { success: boolean; deletedStoreId: string | null; cleanupObjectPaths: string[] };
    }>(`SELECT public.admin_permanently_delete_website($1, $2, 'exclshop', 'Clean exclusive') AS out`, [
      exclSite,
      ADMIN_ID,
    ]);
    assert.equal(delExcl.rows[0].out.success, true);
    assert.equal(delExcl.rows[0].out.deletedStoreId, exclStore);
    assert.ok(delExcl.rows[0].out.cleanupObjectPaths.includes(exclLogo));
    assert.ok(delExcl.rows[0].out.cleanupObjectPaths.includes(exclBanner));

    // Now test shared store: store logo_url and banner_url MUST remain untouched & preserved
    const sharedStore = '41111111-1111-4111-8111-111111111111';
    const siteA = '42222222-2222-4222-8222-222222222222';
    const siteB = '43333333-3333-4333-8333-333333333333';
    const sharedBanner = `${OWNER_ID}/${sharedStore}/shared-banner.png`;

    await db.query(
      `INSERT INTO public.stores (id, owner_id, name, banner_url) VALUES ($1, $2, 'Shared', $3)`,
      [sharedStore, OWNER_ID, sharedBanner]
    );
    await db.query(
      `INSERT INTO public.subscribed_websites (id, user_id, store_id, business_name, subdomain)
       VALUES ($1, $2, $3, 'Site A', 'shareda'), ($4, $2, $3, 'Site B', 'sharedb')`,
      [siteA, OWNER_ID, sharedStore, siteB]
    );

    const delShared = await db.query<{
      out: { success: boolean; deletedStoreId: string | null; storePreserved: boolean; cleanupObjectPaths: string[] };
    }>(`SELECT public.admin_permanently_delete_website($1, $2, 'shareda', 'Delete one shared site') AS out`, [
      siteA,
      ADMIN_ID,
    ]);
    assert.equal(delShared.rows[0].out.success, true);
    assert.equal(delShared.rows[0].out.deletedStoreId, null);
    assert.equal(delShared.rows[0].out.storePreserved, true);
    assert.equal(delShared.rows[0].out.cleanupObjectPaths.includes(sharedBanner), false);
  });

  it('returns exact blocking DB references, enforces safe re-verification without bypasses, and shows audit-only records', async () => {
    const db = await createPost20261223Db({ apply20261224: true });

    // 1. Deleted site A with a manual-review object that is currently referenced by sibling Site B config
    const siteA = '51111111-1111-4111-8111-111111111111';
    const siteB = '52222222-2222-4222-8222-222222222222';
    const sharedImg = `${OWNER_ID}/${siteA}/hero.png`;
    const activeLeasePath = `${OWNER_ID}/${siteA}/inflight.png`;
    const auditOnlySite = '53333333-3333-4333-8333-333333333333';

    await db.query(
      `INSERT INTO public.subscribed_websites (id, user_id, business_name, subdomain, config)
       VALUES ($1, $2, 'Sibling Site B', 'siblingb', jsonb_build_object('hero', $3::text))`,
      [siteB, OWNER_ID, `website-assets/${sharedImg}`]
    );
    const auditRes = await db.query<{ id: string }>(
      `INSERT INTO public.website_lifecycle_audit_logs (website_id, admin_id, action, reason)
       VALUES ($1, $2, 'delete', 'Initial delete') RETURNING id`,
      [siteA, ADMIN_ID]
    );
    await db.query(
      `INSERT INTO public.website_lifecycle_audit_logs (website_id, admin_id, action, reason)
       VALUES ($1, $2, 'delete', 'Zero-path ownerless deletion')`,
      [auditOnlySite, ADMIN_ID]
    );
    await db.query(
      `INSERT INTO public.website_deletion_storage_cleanups (
         website_id, audit_log_id, admin_id, owner_user_id, subdomain, business_name,
         manual_review_paths, manual_review_required, cleanup_status
       ) VALUES ($1, $2, $3, $4, 'oldshop', 'Old Shop', $5::jsonb, true, 'manual_review_required')`,
      [siteA, auditRes.rows[0].id, ADMIN_ID, OWNER_ID, JSON.stringify([sharedImg, activeLeasePath])]
    );
    await db.query(
      `INSERT INTO public.storage_deletion_reservations (
         object_path, object_path_lower, website_id, owner_user_id, status, aborted_reason, expires_at, verification_token
       ) VALUES
       ($1, lower($1), $3, $4, 'manual_review', 'Referenced during delete', NOW() - INTERVAL '1 hour', NULL),
       ($2, lower($2), $3, $4, 'reserved', NULL, NOW() + INTERVAL '10 minutes', '99999999-9999-4999-8999-999999999999'::uuid)`,
      [sharedImg, activeLeasePath, siteA, OWNER_ID]
    );

    // Diagnostics must identify blocking Site B record + prevent clearing active unexpired lease
    const diag1 = await db.query<{
      out: {
        success: boolean;
        objects: Array<{
          objectPath: string;
          state: string;
          eligibleForFreshVerification: boolean;
          blockingReferences: Array<{ table: string; recordId: string; websiteId: string; subdomain: string }>;
        }>;
      };
    }>(`SELECT public.admin_get_website_erasure_diagnostics($1, $2) AS out`, [ADMIN_ID, siteA]);
    assert.equal(diag1.rows[0].out.success, true);
    const heroDiag = diag1.rows[0].out.objects.find((o) => o.objectPath === sharedImg);
    assert.ok(heroDiag);
    assert.equal(heroDiag.blockingReferences.length, 1);
    assert.equal(heroDiag.blockingReferences[0].table, 'subscribed_websites');
    assert.equal(heroDiag.blockingReferences[0].websiteId, siteB);
    assert.equal(heroDiag.blockingReferences[0].subdomain, 'siblingb');
    assert.equal(heroDiag.eligibleForFreshVerification, false);

    // Attempt to re-verify while Site B still references sharedImg and activeLeasePath is unexpired
    const rev1 = await db.query<{
      out: {
        success: boolean;
        code: string;
        reverifiedPaths: string[];
        stillBlocked: Array<{ objectPath: string; code: string }>;
      };
    }>(`SELECT public.admin_reverify_website_erasure_paths($1, $2, NULL, 'Check blocked') AS out`, [
      ADMIN_ID,
      siteA,
    ]);
    assert.equal(rev1.rows[0].out.success, true);
    assert.equal(rev1.rows[0].out.code, 'MANUAL_REVIEW_STILL_BLOCKED');
    assert.deepEqual(rev1.rows[0].out.reverifiedPaths, []);
    assert.equal(
      rev1.rows[0].out.stillBlocked.some((b) => b.objectPath === sharedImg && b.code === 'SURVIVING_DB_REFERENCE'),
      true
    );
    assert.equal(
      rev1.rows[0].out.stillBlocked.some(
        (b) => b.objectPath === activeLeasePath && b.code === 'ACTIVE_CLEANUP_LEASE_IN_PROGRESS'
      ),
      true
    );

    // Security check: 'released' transition and direct unverified manual_review -> deleted bypass MUST still fail!
    await assert.rejects(
      () =>
        db.query(`UPDATE public.storage_deletion_reservations SET status = 'released' WHERE object_path = $1`, [
          sharedImg,
        ]),
      /check_violation|released/
    );
    await assert.rejects(
      () =>
        db.query(`UPDATE public.storage_deletion_reservations SET status = 'deleted' WHERE object_path = $1`, [
          sharedImg,
        ]),
      /check_violation|manual_review|deleted/
    );

    // Remove surviving reference from Site B and wait/expire the active worker lease
    await db.query(`UPDATE public.subscribed_websites SET config = '{}'::jsonb WHERE id = $1`, [siteB]);
    await db.query(
      `UPDATE public.storage_deletion_reservations SET status = 'manual_review', expires_at = NOW() - INTERVAL '1 minute' WHERE object_path = $1`,
      [activeLeasePath]
    );

    // Now re-verify -> transitions safely to 'reserved' (token NULL) & status 'pending'
    const rev2 = await db.query<{
      out: { success: boolean; code: string; reverifiedPaths: string[]; cleanupStatus: string };
    }>(`SELECT public.admin_reverify_website_erasure_paths($1, $2, $3::jsonb, 'Refs removed') AS out`, [
      ADMIN_ID,
      siteA,
      JSON.stringify([sharedImg]),
    ]);
    assert.equal(rev2.rows[0].out.success, true);
    assert.equal(rev2.rows[0].out.code, 'REVERIFIED_FOR_CLEANUP');
    assert.deepEqual(rev2.rows[0].out.reverifiedPaths, [sharedImg]);
    assert.equal(rev2.rows[0].out.cleanupStatus, 'pending');

    // Audit-only deletion appears in list + diagnostics
    const listAll = await db.query<{
      out: { success: boolean; jobs: Array<{ websiteId: string; source: string; cleanupStatus: string }> };
    }>(`SELECT public.admin_list_website_erasure_jobs($1, 'all', 50) AS out`, [ADMIN_ID]);
    assert.equal(listAll.rows[0].out.success, true);
    const auditRow = listAll.rows[0].out.jobs.find((j) => j.websiteId === auditOnlySite);
    assert.ok(auditRow);
    assert.equal(auditRow.source, 'audit_log_only');
    assert.equal(auditRow.cleanupStatus, 'skipped');

    const manualFilter = await db.query<{
      out: { success: boolean; jobs: Array<{ websiteId: string }> };
    }>(`SELECT public.admin_list_website_erasure_jobs($1, 'manual_review', 50) AS out`, [ADMIN_ID]);
    assert.equal(manualFilter.rows[0].out.jobs.some((j) => j.websiteId === siteA), true);
    assert.equal(manualFilter.rows[0].out.jobs.some((j) => j.websiteId === auditOnlySite), false);
  });
});

describe('Website Data Erasure Management System — Already-Absent 404 Recovery, 5-Gate Verification & API Normalization', () => {
  it('treats omitted Storage DELETE paths with confirmed 404/400-not-found as deleted while keeping 200/500 fail-closed', async () => {
    const origFetch = globalThis.fetch;
    try {
      // Case 1: DELETE returns [], HEAD returns 404 -> confirmed deleted (already-absent object)
      globalThis.fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
        if (init?.method === 'DELETE') {
          return new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } });
        }
        if (init?.method === 'HEAD') {
          return new Response('', { status: 404 });
        }
        return new Response('', { status: 500 });
      }) as typeof fetch;

      const absentRes = await removeStorageObjectsBatch(
        'https://rqmgnewipgqgmvzpbrfn.supabase.co',
        { Authorization: 'Bearer srv', apikey: 'srv' },
        [`${OWNER_ID}/site/already-gone.png`],
        { initialLeaseDeadlineMs: Date.now() + 300_000 }
      );
      assert.equal(absentRes.deletedCount, 1);
      assert.deepEqual(absentRes.deletedPaths, [`${OWNER_ID}/site/already-gone.png`]);
      assert.deepEqual(absentRes.failedPaths, []);

      // Case 2: HEAD returns 400 with legacy {"statusCode":"404","error":"not_found"} body -> confirmed absent
      globalThis.fetch = (async () =>
        new Response(JSON.stringify({ statusCode: '404', error: 'not_found' }), { status: 400 })) as typeof fetch;
      const legacy400 = await checkStorageObjectAbsent(
        'https://rqmgnewipgqgmvzpbrfn.supabase.co',
        { Authorization: 'Bearer srv', apikey: 'srv' },
        `${OWNER_ID}/site/legacy-400.png`
      );
      assert.equal(legacy400.confirmedAbsent, true);

      // Case 3: HEAD returns 200 (object STILL exists in bucket despite empty DELETE []) -> fail-closed!
      globalThis.fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
        if (init?.method === 'DELETE') {
          return new Response('[]', { status: 200 });
        }
        return new Response('', { status: 200 });
      }) as typeof fetch;
      const stillPresentRes = await removeStorageObjectsBatch(
        'https://rqmgnewipgqgmvzpbrfn.supabase.co',
        { Authorization: 'Bearer srv', apikey: 'srv' },
        [`${OWNER_ID}/site/still-present.png`],
        { initialLeaseDeadlineMs: Date.now() + 300_000 }
      );
      assert.equal(stillPresentRes.deletedCount, 0);
      assert.deepEqual(stillPresentRes.failedPaths, [`${OWNER_ID}/site/still-present.png`]);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('requires all 5 final verification gates to pass and exposes normalized inventory helper', () => {
    assert.equal(WEBSITE_ERASURE_ENGINE_VERSION, '2026.12.24-erasure-v2');
    assert.ok(getInventoryTablesForExtensionAudit().includes('subscribed_websites'));

    const passGate = computeFinalErasureVerification({
      dbDeletionCommitted: true,
      storageCleanupStatus: 'completed',
      failedPathsCount: 0,
      manualReviewPathsCount: 0,
      unexpectedBucketsCount: 0,
      bucketDiscoveryOk: true,
      recordingFailed: false,
      staleLeaseRejected: false,
      uninventoriedTableCount: 0,
    });
    assert.equal(passGate.fullyErased, true);
    assert.deepEqual(passGate.missingGates, []);

    const blockedGate = evaluateFinalErasureVerification({
      dbDeletionCommitted: true,
      storageCleanupStatus: 'completed',
      failedPathsCount: 0,
      manualReviewPathsCount: 0,
      unexpectedBucketsCount: 1,
      bucketDiscoveryOk: true,
      recordingFailed: false,
      staleLeaseRejected: false,
      uninventoriedTableCount: 2,
    });
    assert.equal(blockedGate.fullyErased, false);
    assert.equal(blockedGate.gates.exclusiveDbRecordsDeleted, false);
    assert.equal(blockedGate.gates.zeroUnresolvedEligibleRefs, false);
  });

  it('normalizes schemaAudit, objects, and jobs end-to-end through /api/admin-website-action handler', async () => {
    const schemaAudit = normalizeSchemaAuditPayload({
      uninventoriedTables: [{ tableName: 'future_widget_uploads', columns: ['website_id', 'image_url'] }],
      hasUninventoriedTables: true,
    });
    assert.equal(schemaAudit.uninventoriedCount, 1);
    assert.equal(schemaAudit.uninventoriedTables[0].table, 'future_widget_uploads');

    const objDiag = normalizeErasureObjectDiagnostic({
      objectPath: 'o/w/a.png',
      bucket: 'website-assets',
      state: 'manual_review',
      ownershipProven: true,
      eligibleForFreshVerification: true,
      leaseExpiresAt: '2020-01-01T00:00:00.000Z',
    });
    assert.equal(objDiag.state, 'manual_review_blocked');
    assert.equal(objDiag.canRequestReverify, true);
    assert.equal(objDiag.leaseExpired, true);

    const summary = normalizeErasureJobSummary(
      {
        id: 'j1',
        websiteId: 'w1',
        cleanupStatus: 'completed',
        deletedObjectPaths: ['o/w/a.png'],
        auditOnlyRecord: false,
      },
      {
        schemaAudit: { uninventoriedTables: [], uninventoriedCount: 0 },
        bucketDiscovery: { scannedBuckets: ['website-assets'], unexpectedBuckets: [], discoveryOk: true },
      }
    );
    assert.equal(summary.fullyErasedVerified, true);
    assert.equal(summary.fileStats.deletedFiles, 1);

    // Full HTTP handler mock test for list_erasure_jobs + get_erasure_diagnostics
    const origEnv = { ...process.env };
    const origFetch = globalThis.fetch;
    process.env.VITE_SUPABASE_URL = 'https://rqmgnewipgqgmvzpbrfn.supabase.co';
    process.env.VITE_SUPABASE_ANON_KEY = 'anon-key';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-key';

    const targetSite = '61111111-1111-4111-8111-111111111111';
    try {
      globalThis.fetch = (async (url: string | URL | Request) => {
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
        if (u.includes('/rest/v1/profiles')) {
          return new Response(
            JSON.stringify([{ id: ADMIN_ID, email: 'official.amaas.dev@gmail.com', role: 'admin' }]),
            { status: 200 }
          );
        }
        if (u.includes('/storage/v1/bucket')) {
          return new Response(JSON.stringify([{ id: 'website-assets', name: 'website-assets' }]), { status: 200 });
        }
        if (u.includes('/rest/v1/rpc/admin_list_website_erasure_jobs')) {
          return new Response(
            JSON.stringify({
              success: true,
              jobs: [
                {
                  id: '71111111-1111-4111-8111-111111111111',
                  websiteId: targetSite,
                  ownerUserId: OWNER_ID,
                  subdomain: 'demo',
                  cleanupStatus: 'completed',
                  deletedObjectsCount: 1,
                  deletedObjectPaths: [`${OWNER_ID}/${targetSite}/a.png`],
                  failedObjectPaths: [],
                  manualReviewPaths: [],
                  manualReviewRequired: false,
                  auditOnlyRecord: false,
                },
              ],
              schemaAudit: { uninventoriedTables: [], hasUninventoriedTables: false },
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
                ownerUserId: OWNER_ID,
                subdomain: 'demo',
                cleanupStatus: 'completed',
                deletedObjectsCount: 1,
                deletedObjectPaths: [`${OWNER_ID}/${targetSite}/a.png`],
                failedObjectPaths: [],
                manualReviewPaths: [],
                manualReviewRequired: false,
              },
              objects: [
                {
                  objectPath: `${OWNER_ID}/${targetSite}/a.png`,
                  bucket: 'website-assets',
                  state: 'deleted',
                  ownershipProven: true,
                  eligibleForFreshVerification: false,
                  reason: 'Confirmed deleted.',
                  remediation: 'No action required.',
                  blockingReferences: [],
                },
              ],
              blockingReferences: [],
              schemaAudit: { uninventoriedTables: [], hasUninventoriedTables: false },
            }),
            { status: 200 }
          );
        }
        return new Response(JSON.stringify({ error: `Unexpected fetch: ${u}` }), { status: 500 });
      }) as typeof fetch;

      const listCall = createMockReqRes(
        { action: 'list_erasure_jobs', statusFilter: 'all', limit: 20 },
        makeFakeJwt(ADMIN_ID, 'aal2')
      );
      await handler(listCall.req, listCall.res);
      const listOut = listCall.getResult();
      assert.equal(listOut.statusCode, 200);
      assert.equal(listOut.body.success, true);
      assert.equal(listOut.body.jobs[0].fullyErasedVerified, true);
      assert.equal(listOut.body.schemaAudit.uninventoriedCount, 0);

      const diagCall = createMockReqRes(
        { action: 'get_erasure_diagnostics', websiteId: targetSite },
        makeFakeJwt(ADMIN_ID, 'aal2')
      );
      await handler(diagCall.req, diagCall.res);
      const diagOut = diagCall.getResult();
      assert.equal(diagOut.statusCode, 200);
      assert.equal(diagOut.body.success, true);
      assert.equal(diagOut.body.objects[0].state, 'deleted');
      assert.equal(diagOut.body.finalVerification.fullyErased, true);
      assert.equal(diagOut.body.erasureReport.retainedRecords.paymentRequests, true);
      assert.equal(diagOut.body.erasureReport.retainedRecords.serviceTrials, true);
      assert.equal(diagOut.body.erasureReport.retainedRecords.supportTickets, true);
      assert.equal(diagOut.body.erasureReport.retainedRecords.lifecycleAuditLogs, true);
      assert.equal(diagOut.body.erasureReport.retainedRecords.globalAuthUsersProtected, true);
      assert.equal(diagOut.body.erasureReport.backupPolicy.immutableBackupsImmediateErasure, false);
    } finally {
      globalThis.fetch = origFetch;
      process.env = origEnv;
    }
  });

  it('distinguishes deleted data, legally retained records, immutable PITR backups, and unresolved live objects in compliance reporting', () => {
    assert.deepEqual(
      LEGALLY_RETAINED_RECORD_POLICIES.map((p) => p.key),
      ['payment_requests', 'service_trials', 'support_tickets', 'website_lifecycle_audit_logs']
    );
    for (const p of LEGALLY_RETAINED_RECORD_POLICIES) {
      assert.equal(p.treatedAsOrdinaryWebsiteContent, false);
    }
    assert.equal(GLOBAL_ACCOUNT_RETENTION_POLICY.remainsIntactAfterWebsiteDeletion, true);
    assert.equal(GLOBAL_ACCOUNT_RETENTION_POLICY.autoDeleteOnWebsiteErasure, false);
    assert.equal(IMMUTABLE_BACKUP_POLICY.immutableBackupsImmediateErasure, false);
    assert.equal(IMMUTABLE_BACKUP_POLICY.pitrSelectivePurgeSupported, false);
    assert.equal(IMMUTABLE_BACKUP_POLICY.expiresWithConfiguredRetentionWindow, true);

    const unresolvedBreakdown = buildErasureComplianceBreakdown({
      job: {
        cleanupStatus: 'manual_review_required',
        deletedStoreId: null,
        isSharedStore: true,
        storePreserved: true,
        fullyErasedVerified: false,
        fileStats: {
          deletedFiles: 3,
          retainedFiles: 1,
          unresolvedFiles: 2,
          failedFiles: 1,
          manualReviewFiles: 1,
        },
        erasureMetadata: {
          deletedCounts: {
            products: 4,
            blogPosts: 2,
          },
          retainedCounts: {
            paymentRequests: 2,
            serviceTrials: 1,
            lifecycleAuditLogs: 1,
          },
        },
      },
      finalVerification: computeFinalErasureVerification({
        dbDeletionCommitted: true,
        storageCleanupStatus: 'manual_review_required',
        failedPathsCount: 1,
        manualReviewPathsCount: 1,
        unexpectedBucketsCount: 0,
        bucketDiscoveryOk: true,
        recordingFailed: false,
        staleLeaseRejected: false,
        uninventoriedTableCount: 0,
      }),
      storageBuckets: {
        scannedBuckets: ['website-assets'],
        unexpectedBuckets: [],
        discoveryOk: true,
      },
      uninventoriedTablesCount: 0,
    });

    assert.equal(unresolvedBreakdown.successfullyDeletedData.deletedStorageFiles, 3);
    assert.equal(unresolvedBreakdown.successfullyDeletedData.deletedDatabaseRowsCount, 6);
    assert.equal(unresolvedBreakdown.legallyRetainedRecords.treatedAsOrdinaryWebsiteContent, false);
    assert.equal(unresolvedBreakdown.legallyRetainedRecords.globalAuthUsersIntact, true);
    assert.equal(unresolvedBreakdown.legallyRetainedRecords.sharedStorePreserved, true);
    assert.equal(unresolvedBreakdown.legallyRetainedRecords.preservedSharedFilesCount, 1);
    assert.equal(
      unresolvedBreakdown.legallyRetainedRecords.categories.find((c) => c.key === 'payment_requests')?.recordedCount,
      2
    );
    assert.equal(unresolvedBreakdown.immutableBackupData.awaitingExpiration, true);
    assert.equal(unresolvedBreakdown.immutableBackupData.selectivePurgeSupported, false);
    assert.equal(unresolvedBreakdown.unresolvedStorageObjects.unresolvedFilesCount, 2);
    assert.equal(unresolvedBreakdown.unresolvedStorageObjects.requiresOwnershipVerification, true);
    assert.equal(unresolvedBreakdown.unresolvedStorageObjects.fullyErasedReported, false);

    const cleanBreakdown = buildErasureComplianceBreakdown({
      job: {
        cleanupStatus: 'completed',
        deletedStoreId: '11111111-1111-4111-8111-111111111111',
        isSharedStore: false,
        storePreserved: false,
        fullyErasedVerified: true,
        fileStats: {
          deletedFiles: 5,
          retainedFiles: 0,
          unresolvedFiles: 0,
          failedFiles: 0,
          manualReviewFiles: 0,
        },
        erasureMetadata: {
          deletedCounts: { products: 2, orders: 1 },
          retainedCounts: { paymentRequests: 1, serviceTrials: 0, lifecycleAuditLogs: 1 },
        },
      },
      finalVerification: computeFinalErasureVerification({
        dbDeletionCommitted: true,
        storageCleanupStatus: 'completed',
        failedPathsCount: 0,
        manualReviewPathsCount: 0,
        unexpectedBucketsCount: 0,
        bucketDiscoveryOk: true,
        recordingFailed: false,
        staleLeaseRejected: false,
        uninventoriedTableCount: 0,
      }),
      storageBuckets: {
        scannedBuckets: ['website-assets'],
        unexpectedBuckets: [],
        discoveryOk: true,
      },
      uninventoriedTablesCount: 0,
    });

    assert.equal(cleanBreakdown.unresolvedStorageObjects.requiresOwnershipVerification, false);
    assert.equal(cleanBreakdown.unresolvedStorageObjects.fullyErasedReported, true);
    assert.equal(cleanBreakdown.immutableBackupData.awaitingExpiration, true);
  });
});
