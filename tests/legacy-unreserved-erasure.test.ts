import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';

import { normalizeErasureObjectDiagnostic } from '../api/admin-website-action.ts';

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
const ERASURE_20261224_POST_VERIFY_PATH = path.resolve(
  'proposed_migrations/20261224_website_erasure_management_system_post_verify.sql'
);
const LEGACY_20261225_PREFLIGHT_PATH = path.resolve(
  'proposed_migrations/20261225_legacy_erasure_provenance_preflight.sql'
);
const LEGACY_20261225_MIGRATION_PATH = path.resolve(
  'proposed_migrations/20261225_legacy_erasure_provenance.sql'
);
const LEGACY_20261225_POST_VERIFY_PATH = path.resolve(
  'proposed_migrations/20261225_legacy_erasure_provenance_post_verify.sql'
);
const LEGACY_20261225_ROLLBACK_PATH = path.resolve(
  'proposed_migrations/20261225_legacy_erasure_provenance_rollback.sql'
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

async function createBaselineDb(options?: { apply20261225?: boolean }): Promise<PGlite> {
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

  await db.query(
    `INSERT INTO public.profiles (id, role, email, full_name)
     VALUES ($1, 'admin', 'official.amaas.dev@gmail.com', 'Platform Admin'),
            ($2, 'merchant', 'owner-a@example.com', 'Owner A'),
            ($3, 'merchant', 'owner-b@example.com', 'Owner B')`,
    [ADMIN_ID, OWNER_A_ID, OWNER_B_ID]
  );

  return db;
}

describe('20261225 legacy unreserved erasure provenance migration', () => {
  it('passes preflight on 20261224, aborts on drift, passes post-verify after upgrade, and rolls back cleanly', async () => {
    const db = await createBaselineDb({ apply20261225: false });
    try {
      // Preflight is strictly read-only and matches all 17 exact 20261224 hashes
      const preflightResults = await db.exec(fs.readFileSync(LEGACY_20261225_PREFLIGHT_PATH, 'utf8'));
      const fnResult = preflightResults.find((r) =>
        r.fields.some((f) => f.name === 'hash_match')
      );
      assert.ok(fnResult, 'Preflight should return hash verification rows');
      assert.equal(fnResult.rows.length, 17);
      for (const row of fnResult.rows as Array<Record<string, unknown>>) {
        assert.equal(row.hash_match, true, `Baseline hash mismatch for ${row.fn_signature}`);
        assert.equal(row.acl_ok, true, `Baseline ACL mismatch for ${row.fn_signature}`);
        assert.equal(row.exact_6state_ok, true);
        assert.equal(row.transition_trigger_ok, true);
        assert.equal(row.erasure_metadata_col_ok, true);
      }

      // Drift guard test on a separate mutated DB
      const driftDb = await createBaselineDb({ apply20261225: false });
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
          () => driftDb.exec(fs.readFileSync(LEGACY_20261225_MIGRATION_PATH, 'utf8')),
          /PREFLIGHT_ABORT/
        );
      } finally {
        await driftDb.close();
      }

      // Apply 20261225 migration cleanly
      await db.exec(fs.readFileSync(LEGACY_20261225_MIGRATION_PATH, 'utf8'));

      // Post-verify all 17 hashes and ACLs
      const postVerifyResults = await db.exec(
        fs.readFileSync(LEGACY_20261225_POST_VERIFY_PATH, 'utf8')
      );
      const pvRows = postVerifyResults.find((r) =>
        r.fields.some((f) => f.name === 'hash_match')
      );
      assert.ok(pvRows, 'Post-verify should return hash verification rows');
      assert.equal(pvRows.rows.length, 17);
      for (const row of pvRows.rows as Array<Record<string, unknown>>) {
        assert.equal(row.hash_match, true, `Post-20261225 hash mismatch for ${row.fn_signature}`);
        assert.equal(row.acl_ok, true, `Post-20261225 ACL mismatch for ${row.fn_signature}`);
        assert.equal(row.exact_6state_ok, true);
        assert.equal(row.transition_trigger_ok, true);
      }

      // Rollback cleanly and re-verify against 20261224 post-verify SQL
      await db.exec(fs.readFileSync(LEGACY_20261225_ROLLBACK_PATH, 'utf8'));
      const rollbackVerifyResults = await db.exec(
        fs.readFileSync(ERASURE_20261224_POST_VERIFY_PATH, 'utf8')
      );
      const rbRows = rollbackVerifyResults.find((r) =>
        r.fields.some((f) => f.name === 'hash_match')
      );
      assert.ok(rbRows, '20261224 post-verify should return hash verification rows');
      assert.equal(rbRows.rows.length, 17);
      for (const row of rbRows.rows as Array<Record<string, unknown>>) {
        assert.equal(row.hash_match, true, `Rollback hash mismatch for ${row.fn_signature}`);
        assert.equal(row.acl_ok, true, `Rollback ACL mismatch for ${row.fn_signature}`);
        assert.equal(row.exact_6state_ok, true);
        assert.equal(row.transition_trigger_ok, true);
      }
    } finally {
      await db.close();
    }
  });

  it('blocks cross-owner legacy unreserved blog objects and unproven preserved-store / unknown-scope objects', async () => {
    const db = await createBaselineDb();
    try {
      const deletedWebsiteId = '44444444-4444-4444-8444-444444444444';
      const preservedStoreId = '55555555-5555-4555-8555-555555555555';
      const unknownScopeId = '66666666-6666-4666-8666-666666666666';

      const crossOwnerPath = `${OWNER_A_ID}/${unknownScopeId}/blog/1000-cross-owner.png`;
      const sameOwnerUnknownPath = `${OWNER_B_ID}/${unknownScopeId}/blog/1001-unknown-scope.png`;
      const sameOwnerPreservedUnprovenPath = `${OWNER_B_ID}/${preservedStoreId}/blog/1002-preserved-unproven.png`;

      await db.query(
        `INSERT INTO public.stores (id, owner_id, name) VALUES ($1, $2, 'Preserved Store B')`,
        [preservedStoreId, OWNER_B_ID]
      );
      const auditRes = await db.query<{ id: string }>(
        `INSERT INTO public.website_lifecycle_audit_logs (website_id, admin_id, action)
         VALUES ($1, $2, 'permanently_delete_website') RETURNING id`,
        [deletedWebsiteId, ADMIN_ID]
      );
      await db.query(
        `INSERT INTO public.website_deletion_storage_cleanups (
          website_id, audit_log_id, admin_id, owner_user_id, preserved_store_id,
          is_shared_store, store_preserved, subdomain, business_name,
          manual_review_paths, manual_review_required, cleanup_status
        ) VALUES ($1, $2, $3, $4, $5, true, true, 'legacy-site', 'Legacy Site', $6::jsonb, true, 'manual_review_required')`,
        [
          deletedWebsiteId,
          auditRes.rows[0].id,
          ADMIN_ID,
          OWNER_B_ID,
          preservedStoreId,
          JSON.stringify([crossOwnerPath, sameOwnerUnknownPath, sameOwnerPreservedUnprovenPath]),
        ]
      );

      // Run diagnostics
      const diagRes = await db.query<{ diag: { objects: Array<Record<string, unknown>> } }>(
        `SELECT public.admin_get_website_erasure_diagnostics($1, $2) AS diag`,
        [ADMIN_ID, deletedWebsiteId]
      );
      const items = diagRes.rows[0].diag.objects;
      const byPath = new Map(items.map((item) => [String(item.objectPath), item]));

      const crossDiag = byPath.get(crossOwnerPath);
      assert.ok(crossDiag);
      assert.equal(crossDiag.hasReservation, false);
      assert.equal(crossDiag.legacyUnreserved, true);
      assert.equal(crossDiag.ownerMismatch, true);
      assert.equal(crossDiag.pathOwnerId, OWNER_A_ID);
      assert.equal(crossDiag.pathScopeId, unknownScopeId);
      assert.equal(crossDiag.provenanceStatus, 'cross_owner_mismatch');
      assert.equal(crossDiag.eligibleForFreshVerification, false);

      const unknownDiag = byPath.get(sameOwnerUnknownPath);
      assert.ok(unknownDiag);
      assert.equal(unknownDiag.hasReservation, false);
      assert.equal(unknownDiag.legacyUnreserved, true);
      assert.equal(unknownDiag.ownerMismatch, false);
      assert.equal(unknownDiag.provenanceStatus, 'unproven_legacy_no_metadata');
      assert.equal(unknownDiag.eligibleForFreshVerification, false);

      const preservedDiag = byPath.get(sameOwnerPreservedUnprovenPath);
      assert.ok(preservedDiag);
      assert.equal(preservedDiag.hasReservation, false);
      assert.equal(preservedDiag.legacyUnreserved, true);
      assert.equal(preservedDiag.ownerMismatch, false);
      assert.equal(preservedDiag.provenanceStatus, 'preserved_store_unproven');
      assert.equal(preservedDiag.eligibleForFreshVerification, false);

      // Reverify must fail closed for all 3 and insert zero reservation rows
      const reverifyRes = await db.query<{
        res: {
          reverifiedPaths: string[];
          stillBlocked: Array<{ objectPath: string; code: string; hasReservation?: boolean; ownerMismatch?: boolean; pathOwnerId?: string | null }>;
        };
      }>(
        `SELECT public.admin_reverify_website_erasure_paths($1, $2, $3::jsonb, 'Check legacy paths') AS res`,
        [
          ADMIN_ID,
          deletedWebsiteId,
          JSON.stringify([crossOwnerPath, sameOwnerUnknownPath, sameOwnerPreservedUnprovenPath]),
        ]
      );
      assert.equal(reverifyRes.rows[0].res.reverifiedPaths.length, 0);
      const blockedByPath = new Map(
        reverifyRes.rows[0].res.stillBlocked.map((b) => [b.objectPath, b])
      );
      assert.equal(blockedByPath.get(crossOwnerPath)?.code, 'CROSS_OWNER_STORAGE_MISMATCH');
      assert.equal(blockedByPath.get(crossOwnerPath)?.hasReservation, false);
      assert.equal(blockedByPath.get(crossOwnerPath)?.ownerMismatch, true);
      assert.equal(blockedByPath.get(crossOwnerPath)?.pathOwnerId, OWNER_A_ID);

      assert.equal(blockedByPath.get(sameOwnerUnknownPath)?.code, 'LEGACY_UNRESERVED_NO_PROVENANCE');
      assert.equal(blockedByPath.get(sameOwnerPreservedUnprovenPath)?.code, 'PRESERVED_STORE_UNPROVEN_PATH');

      const reservationCount = await db.query<{ count: string }>(
        `SELECT count(*)::text AS count FROM public.storage_deletion_reservations`
      );
      assert.equal(Number(reservationCount.rows[0].count), 0);
    } finally {
      await db.close();
    }
  });

  it('tracks blog provenance during deletion, preserves shared/orphaned/cross-owner assets, and allows verified unreserved paths', async () => {
    const db = await createBaselineDb();
    try {
      const storeId = '77777777-7777-4777-8777-777777777777';
      const deletedWebsiteId = '88888888-8888-4888-8888-888888888888';
      const siblingWebsiteId = '99999999-9999-4999-8999-999999999999';

      const provenBlogPath = `${OWNER_B_ID}/${storeId}/blog/2001-proven-exclusive.png`;
      const sharedSiblingBlogPath = `${OWNER_B_ID}/${storeId}/blog/2002-shared-sibling.png`;
      const orphanRefBlogPath = `${OWNER_B_ID}/${storeId}/blog/2003-orphan-ref.png`;
      const crossOwnerBlogPath = `${OWNER_A_ID}/${storeId}/blog/2004-cross-owner.png`;
      const unprovenPreservedBlogPath = `${OWNER_B_ID}/${storeId}/blog/2005-unproven-injected.png`;

      await db.query(
        `INSERT INTO public.stores (id, owner_id, name) VALUES ($1, $2, 'Shared Merchant Store')`,
        [storeId, OWNER_B_ID]
      );
      await db.query(
        `INSERT INTO public.subscribed_websites (id, user_id, store_id, business_name, subdomain, status, config)
         VALUES ($1, $2, $3, 'Deleted Site', 'deleted-site', 'active', $4::jsonb),
                ($5, $2, $3, 'Sibling Site', 'sibling-site', 'active', '{}'::jsonb)`,
        [
          deletedWebsiteId,
          OWNER_B_ID,
          storeId,
          JSON.stringify({ heroImage: provenBlogPath }),
          siblingWebsiteId,
        ]
      );

      // Blog posts owned by deleted website
      await db.query(
        `INSERT INTO public.website_blog_posts (website_id, store_id, title, cover_image_url)
         VALUES ($1, $2, 'Exclusive', $3),
                ($1, $2, 'Shared', $4),
                ($1, $2, 'Orphaned', $5),
                ($1, $2, 'CrossOwner', $6),
                ($7, $2, 'SiblingCopy', $4),
                (NULL, $2, 'OrphanSurviving', $5)`,
        [
          deletedWebsiteId,
          storeId,
          provenBlogPath,
          sharedSiblingBlogPath,
          orphanRefBlogPath,
          crossOwnerBlogPath,
          siblingWebsiteId,
        ]
      );

      const delRes = await db.query<{ res: Record<string, unknown> }>(
        `SELECT public.admin_permanently_delete_website($1, $2, 'deleted-site', 'Test provenance erasure') AS res`,
        [deletedWebsiteId, ADMIN_ID]
      );
      assert.ok(delRes.rows[0].res);

      const cleanupRes = await db.query<{
        cleanup_object_paths: string[];
        preserved_reference_paths: string[];
        manual_review_paths: string[];
        erasure_metadata: {
          deletedWebsiteProvenBlogPaths?: string[];
          pathProvenance?: Record<string, { pathOwnerMatchesSiteOwner?: boolean }>;
        };
      }>(
        `SELECT cleanup_object_paths, preserved_reference_paths, manual_review_paths, erasure_metadata
         FROM public.website_deletion_storage_cleanups
         WHERE website_id = $1`,
        [deletedWebsiteId]
      );
      const cleanup = cleanupRes.rows[0];
      assert.ok(cleanup.cleanup_object_paths.includes(provenBlogPath));
      assert.ok(cleanup.erasure_metadata.deletedWebsiteProvenBlogPaths?.includes(provenBlogPath));

      assert.ok(cleanup.preserved_reference_paths.includes(sharedSiblingBlogPath));
      assert.ok(!cleanup.cleanup_object_paths.includes(sharedSiblingBlogPath));

      assert.ok(cleanup.preserved_reference_paths.includes(orphanRefBlogPath));
      assert.ok(!cleanup.cleanup_object_paths.includes(orphanRefBlogPath));

      assert.ok(cleanup.manual_review_paths.includes(crossOwnerBlogPath));
      assert.equal(
        cleanup.erasure_metadata.pathProvenance?.[crossOwnerBlogPath]?.pathOwnerMatchesSiteOwner,
        false
      );

      // Verify reservation row created ONLY for proven exclusive blog path
      const reservations = await db.query<{ object_path: string; status: string }>(
        `SELECT object_path, status FROM public.storage_deletion_reservations WHERE website_id = $1`,
        [deletedWebsiteId]
      );
      assert.deepEqual(
        reservations.rows.map((r) => [r.object_path, r.status]),
        [[provenBlogPath, 'reserved']]
      );

      // Inject an unproven preserved-store /blog/ path without provenance metadata -> must stay blocked
      await db.query(
        `UPDATE public.website_deletion_storage_cleanups
         SET manual_review_paths = manual_review_paths || jsonb_build_array($2::text)
         WHERE website_id = $1`,
        [deletedWebsiteId, unprovenPreservedBlogPath]
      );
      const reverifyUnproven = await db.query<{
        res: { reverifiedPaths: string[]; stillBlocked: Array<{ objectPath: string; code: string }> };
      }>(
        `SELECT public.admin_reverify_website_erasure_paths($1, $2, $3::jsonb, 'Check unproven') AS res`,
        [ADMIN_ID, deletedWebsiteId, JSON.stringify([unprovenPreservedBlogPath])]
      );
      assert.equal(reverifyUnproven.rows[0].res.reverifiedPaths.length, 0);
      assert.equal(reverifyUnproven.rows[0].res.stillBlocked[0]?.code, 'PRESERVED_STORE_UNPROVEN_PATH');
    } finally {
      await db.close();
    }
  });

  it('safely allows genuinely owned legacy unreserved <owner>/<website_id>/blog/ paths into the 6-state reserved lifecycle', async () => {
    const db = await createBaselineDb();
    try {
      const deletedWebsiteId = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
      const ownedPath = `${OWNER_B_ID}/${deletedWebsiteId}/blog/3001-genuinely-owned.png`;

      const auditRes = await db.query<{ id: string }>(
        `INSERT INTO public.website_lifecycle_audit_logs (website_id, admin_id, action)
         VALUES ($1, $2, 'permanently_delete_website') RETURNING id`,
        [deletedWebsiteId, ADMIN_ID]
      );
      await db.query(
        `INSERT INTO public.website_deletion_storage_cleanups (
          website_id, audit_log_id, admin_id, owner_user_id,
          is_shared_store, store_preserved, subdomain, business_name,
          manual_review_paths, manual_review_required, cleanup_status
        ) VALUES ($1, $2, $3, $4, false, false, 'owned-legacy', 'Owned Legacy', $5::jsonb, true, 'manual_review_required')`,
        [deletedWebsiteId, auditRes.rows[0].id, ADMIN_ID, OWNER_B_ID, JSON.stringify([ownedPath])]
      );

      const diagRes = await db.query<{ diag: { objects: Array<Record<string, unknown>> } }>(
        `SELECT public.admin_get_website_erasure_diagnostics($1, $2) AS diag`,
        [ADMIN_ID, deletedWebsiteId]
      );
      const item = diagRes.rows[0].diag.objects[0];
      assert.equal(item.hasReservation, false);
      assert.equal(item.legacyUnreserved, true);
      assert.equal(item.ownerMismatch, false);
      assert.equal(item.provenanceStatus, 'proven_website_asset');
      assert.equal(item.eligibleForFreshVerification, true);

      const reverifyRes = await db.query<{
        res: { reverifiedPaths: string[]; stillBlocked: Array<Record<string, unknown>> };
      }>(
        `SELECT public.admin_reverify_website_erasure_paths($1, $2, $3::jsonb, 'Recover owned legacy path') AS res`,
        [ADMIN_ID, deletedWebsiteId, JSON.stringify([ownedPath])]
      );
      assert.deepEqual(reverifyRes.rows[0].res.reverifiedPaths, [ownedPath]);
      assert.equal(reverifyRes.rows[0].res.stillBlocked.length, 0);

      const reservationRes = await db.query<{ status: string; verification_token: string | null }>(
        `SELECT status, verification_token FROM public.storage_deletion_reservations WHERE object_path = $1`,
        [ownedPath]
      );
      assert.equal(reservationRes.rows.length, 1);
      assert.equal(reservationRes.rows[0].status, 'reserved');
      assert.equal(reservationRes.rows[0].verification_token, null);
    } finally {
      await db.close();
    }
  });

  it('normalizes legacy provenance diagnostic fields cleanly in API helper', () => {
    const normalized = normalizeErasureObjectDiagnostic({
      objectPath: 'owner-a/scope-x/blog/sample.png',
      bucket: 'website-assets',
      state: 'manual_review_blocked',
      ownershipProven: false,
      eligibleForFreshVerification: false,
      hasReservation: false,
      legacyUnreserved: true,
      pathOwnerId: 'owner-a',
      pathScopeId: 'scope-x',
      ownerMismatch: true,
      provenanceStatus: 'cross_owner_mismatch',
      reason: 'Cross-owner mismatch',
      remediation: 'Keep quarantined',
      blockingReferences: [],
    });

    assert.equal(normalized.hasReservation, false);
    assert.equal(normalized.legacyUnreserved, true);
    assert.equal(normalized.pathOwnerId, 'owner-a');
    assert.equal(normalized.pathScopeId, 'scope-x');
    assert.equal(normalized.ownerMismatch, true);
    assert.equal(normalized.provenanceStatus, 'cross_owner_mismatch');
    assert.equal(normalized.canRequestReverify, false);
  });
});
