import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';

import {
  verifyStoragePathsGloballyViaRpc,
  buildDeleteRecordingOutcome,
  buildStorageCleanupRetryResponse,
} from '../api/admin-website-action.ts';
import {
  buildWebsiteDeleteWorkflowFeedback,
  classifyStorageCleanupJobAlerts,
} from '../src/lib/storageCleanupFeedback.ts';

const ARTIFACT_6STATE_PATH = path.resolve(
  '.aistudio/artifacts/brain/4d172778-f815-408b-aea6-95e5e019cdb7/20261123_admin_permanent_website_deletion.sql'
);
const PREFLIGHT_SQL_PATH = path.resolve('proposed_migrations/20261222_6state_baseline_preflight.sql');
const POST_VERIFY_SQL_PATH = path.resolve('proposed_migrations/20261222_6state_post_verify.sql');
const RECONCILE_MIGRATION_PATH = path.resolve(
  'proposed_migrations/20261222_reconcile_prod_6state_website_deletion_safety.sql'
);
const PROD_BASELINE_CSV_PATH = path.resolve(
  'tests/fixtures/aistudio/Supabase_Snippet_Untitled_query__8__7c63b3ba.csv'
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

async function createAuthoritativeProdBaselineDb(options?: {
  mutateFn?: string;
  dropTransitionTrigger?: boolean;
  use3StateCheck?: boolean;
}): Promise<{ db: PGlite; csvRows: CsvBaselineRow[] }> {
  const csvRows = parseCsvRows(fs.readFileSync(PROD_BASELINE_CSV_PATH, 'utf8'));
  assert.equal(csvRows.length, 9, 'Expected all 9 authoritative production baseline functions in CSV');

  const checkExpr = options?.use3StateCheck
    ? `CHECK (status IN ('reserved', 'referenced_aborted', 'deleted'))`
    : `CHECK (status IN ('reserved', 'failed', 'manual_review', 'referenced_aborted', 'deleted', 'released'))`;

  const db = new PGlite();
  await db.exec(`
    CREATE SCHEMA IF NOT EXISTS auth;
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
      store_id uuid,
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
      store_id uuid,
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
      store_id uuid,
      name text,
      image_url text,
      created_at timestamptz DEFAULT NOW(),
      updated_at timestamptz DEFAULT NOW()
    );
    CREATE TABLE public.orders (
      id uuid PRIMARY KEY,
      website_id uuid,
      store_id uuid,
      items jsonb DEFAULT '[]'::jsonb,
      source text,
      customer_phone text,
      customer_email text,
      created_at timestamptz DEFAULT NOW()
    );
    CREATE TABLE public.customers (
      id uuid PRIMARY KEY,
      website_id uuid,
      store_id uuid,
      avatar_url text,
      phone text,
      email text,
      created_at timestamptz DEFAULT NOW()
    );
    CREATE TABLE public.inventory_movements (
      id uuid PRIMARY KEY,
      product_id uuid,
      store_id uuid,
      website_id uuid
    );
    CREATE TABLE public.store_members (
      id uuid PRIMARY KEY,
      store_id uuid,
      user_id uuid,
      role text,
      status text DEFAULT 'active'
    );
    CREATE TABLE public.service_trials (
      id uuid PRIMARY KEY,
      user_id uuid,
      store_id uuid,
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
      status text NOT NULL DEFAULT 'reserved' ${checkExpr},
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
        WHEN p_raw LIKE 'http%://%/website-assets/%' THEN btrim(split_part(split_part(p_raw, '/website-assets/', 2), '?', 1))
        WHEN p_raw LIKE '%/%' AND p_raw NOT LIKE 'http%' THEN btrim(split_part(p_raw, '?', 1))
        ELSE NULL
      END;
    $$;
    CREATE OR REPLACE FUNCTION public.is_supabase_storage_url_or_path(p_raw text)
    RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public, pg_temp AS $$
      SELECT public.extract_website_asset_path(p_raw) IS NOT NULL;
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
      SELECT ARRAY[]::text[];
    $$;
    CREATE OR REPLACE FUNCTION public.find_surviving_website_asset_references(
      p_paths text[],
      p_exclude_website_id uuid DEFAULT NULL,
      p_exclude_product_ids uuid[] DEFAULT ARRAY[]::uuid[],
      p_exclude_store_id uuid DEFAULT NULL
    )
    RETURNS text[]
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
      SELECT COALESCE(array_agg(DISTINCT p.path), ARRAY[]::text[])
      FROM unnest(COALESCE(p_paths, ARRAY[]::text[])) AS p(path)
      WHERE EXISTS (
        SELECT 1 FROM public.products pr
        WHERE (p_exclude_website_id IS NULL OR pr.website_id IS DISTINCT FROM p_exclude_website_id)
          AND NOT (pr.id = ANY(COALESCE(p_exclude_product_ids, ARRAY[]::uuid[])))
          AND (p_exclude_store_id IS NULL OR pr.store_id IS DISTINCT FROM p_exclude_store_id)
          AND (lower(COALESCE(pr.image_url, '')) LIKE '%' || lower(p.path) || '%')
      )
      OR EXISTS (
        SELECT 1 FROM public.profiles pf
        WHERE lower(COALESCE(pf.avatar_url, '')) LIKE '%' || lower(p.path) || '%'
      );
    $$;
  `);

  for (const r of csvRows) {
    let def = r.function_definition;
    if (options?.mutateFn && r.function_name === options.mutateFn) {
      def = def.replace('SELECT', 'SELECT -- SIMULATED_DRIFT\n');
    }
    await db.exec(def);
  }

  if (!options?.dropTransitionTrigger) {
    await db.exec(`
      DROP TRIGGER IF EXISTS trg_validate_storage_deletion_reservation_transition ON public.storage_deletion_reservations;
      CREATE TRIGGER trg_validate_storage_deletion_reservation_transition
        BEFORE INSERT OR UPDATE ON public.storage_deletion_reservations
        FOR EACH ROW
        EXECUTE FUNCTION public.validate_storage_deletion_reservation_transition();
    `);
  }

  return { db, csvRows };
}

function extractBlock(source: string, startMarker: string, endMarker: string): string {
  const start = source.indexOf(startMarker);
  assert.ok(start !== -1, `Could not find start marker: ${startMarker}`);
  const end = source.indexOf(endMarker, start);
  assert.ok(end !== -1, `Could not find end marker: ${endMarker}`);
  return source.slice(start, end);
}

async function createMinimal6StateDb(): Promise<PGlite> {
  const artifact = fs.readFileSync(ARTIFACT_6STATE_PATH, 'utf8');
  const transitionFnSql = extractBlock(
    artifact,
    'CREATE OR REPLACE FUNCTION public.validate_storage_deletion_reservation_transition()',
    'REVOKE ALL ON FUNCTION public.validate_storage_deletion_reservation_transition()'
  );
  const transitionTriggerSql = extractBlock(
    artifact,
    'DROP TRIGGER IF EXISTS trg_validate_storage_deletion_reservation_transition',
    '-- ------------------------------------------------------------------------------\n-- 3. Harden protect_store_membership()'
  );
  const recoverFnSql = extractBlock(
    artifact,
    'CREATE OR REPLACE FUNCTION public.admin_recover_storage_deletion_reservation(',
    'REVOKE ALL ON FUNCTION public.admin_recover_storage_deletion_reservation('
  );

  const db = new PGlite();
  await db.exec(`
    CREATE SCHEMA IF NOT EXISTS auth;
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
      email text NOT NULL
    );

    CREATE OR REPLACE FUNCTION public.is_verified_platform_admin(p_uid uuid)
    RETURNS boolean LANGUAGE sql STABLE AS $$
      SELECT EXISTS (
        SELECT 1 FROM public.profiles
        WHERE id = p_uid AND role = 'admin'
          AND lower(btrim(email)) = 'official.amaas.dev@gmail.com'
      );
    $$;

    CREATE TABLE public.payment_requests (id uuid PRIMARY KEY);
    CREATE TABLE public.subscribed_websites (id uuid PRIMARY KEY);
    CREATE TABLE public.products (id uuid PRIMARY KEY, website_id uuid REFERENCES public.subscribed_websites(id));
    CREATE TABLE public.website_lifecycle_audit_logs (id uuid PRIMARY KEY);
    CREATE TABLE public.website_deletion_storage_cleanups (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      owner_user_id uuid,
      audit_log_id uuid REFERENCES public.website_lifecycle_audit_logs(id),
      cleanup_status text NOT NULL,
      manual_review_required boolean NOT NULL DEFAULT false,
      failed_object_paths jsonb NOT NULL DEFAULT '[]'::jsonb,
      manual_review_paths jsonb NOT NULL DEFAULT '[]'::jsonb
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

    ${transitionFnSql}
    ${transitionTriggerSql}
    ${recoverFnSql}
  `);

  return db;
}

describe('6-state reservation transition rules (PGlite)', () => {
  it('enforces terminal states, disables released, blocks expired-lease token rotation, and fences deleted transitions', async () => {
    const db = await createMinimal6StateDb();
    try {
      const siteId = '11111111-1111-4111-8111-111111111111';
      const tokA = '22222222-2222-4222-8222-222222222222';
      const tokB = '33333333-3333-4333-8333-333333333333';

      // Seed rows across 6-state lifecycle
      await db.exec(`
        INSERT INTO public.storage_deletion_reservations (object_path, object_path_lower, website_id, status, verification_token, expires_at) VALUES
          ('o/w/deleted.png', 'o/w/deleted.png', '${siteId}', 'deleted', '${tokA}', NOW() - INTERVAL '1 hour'),
          ('o/w/manual.png', 'o/w/manual.png', '${siteId}', 'manual_review', '${tokA}', NOW() - INTERVAL '1 hour'),
          ('o/w/aborted.png', 'o/w/aborted.png', '${siteId}', 'referenced_aborted', NULL, NOW() + INTERVAL '5 minutes'),
          ('o/w/failed.png', 'o/w/failed.png', '${siteId}', 'failed', '${tokA}', NOW() - INTERVAL '10 minutes'),
          ('o/w/expired.png', 'o/w/expired.png', '${siteId}', 'reserved', '${tokA}', NOW() - INTERVAL '1 minute'),
          ('o/w/active.png', 'o/w/active.png', '${siteId}', 'reserved', '${tokA}', NOW() + INTERVAL '5 minutes');
      `);

      // Terminal 'deleted' cannot leave 'deleted'
      await assert.rejects(
        () => db.exec(`UPDATE public.storage_deletion_reservations SET status = 'reserved' WHERE object_path_lower = 'o/w/deleted.png';`),
        /terminal status "deleted"/
      );

      // 'manual_review' cannot transition away
      await assert.rejects(
        () => db.exec(`UPDATE public.storage_deletion_reservations SET status = 'reserved' WHERE object_path_lower = 'o/w/manual.png';`),
        /"manual_review" reservations must remain blocked indefinitely/
      );

      // 'referenced_aborted' cannot transition away
      await assert.rejects(
        () => db.exec(`UPDATE public.storage_deletion_reservations SET status = 'deleted' WHERE object_path_lower = 'o/w/aborted.png';`),
        /cannot transition from "referenced_aborted"/
      );

      // Entering 'released' is disabled
      await assert.rejects(
        () => db.exec(`UPDATE public.storage_deletion_reservations SET status = 'released' WHERE object_path_lower = 'o/w/active.png';`),
        /releasing storage deletion reservation.*disabled/i
      );

      // Expired dispatched lease cannot rotate verification_token while staying 'reserved'
      await assert.rejects(
        () =>
          db.exec(
            `UPDATE public.storage_deletion_reservations SET verification_token = '${tokB}', expires_at = NOW() + INTERVAL '5 minutes' WHERE object_path_lower = 'o/w/expired.png';`
          ),
        /expired worker lease cannot rotate verification token/
      );

      // Expired dispatched lease CAN quarantine into 'manual_review'
      await db.exec(
        `UPDATE public.storage_deletion_reservations SET status = 'manual_review', aborted_reason = 'expired_lease' WHERE object_path_lower = 'o/w/expired.png';`
      );
      const qRow = await db.query<{ status: string }>(
        `SELECT status FROM public.storage_deletion_reservations WHERE object_path_lower = 'o/w/expired.png';`
      );
      assert.equal(qRow.rows[0].status, 'manual_review');

      // 'reserved' -> 'deleted' blocked without amaas.allow_deletion_confirmation
      await assert.rejects(
        () => db.exec(`UPDATE public.storage_deletion_reservations SET status = 'deleted' WHERE object_path_lower = 'o/w/active.png';`),
        /requires explicit admin recovery or confirmed Storage HTTP deletion/
      );

      // 'failed' -> 'deleted' blocked even with GUC set
      await assert.rejects(
        () =>
          db.exec(`
            BEGIN;
            SELECT set_config('amaas.allow_deletion_confirmation', 'true', true);
            UPDATE public.storage_deletion_reservations SET status = 'deleted' WHERE object_path_lower = 'o/w/failed.png';
            COMMIT;
          `),
        /must be in active "reserved" state/
      );
      await db.exec('ROLLBACK;');

      // Token mismatch prevents 'deleted' even with GUC set
      await assert.rejects(
        () =>
          db.exec(`
            BEGIN;
            SELECT set_config('amaas.allow_deletion_confirmation', 'true', true);
            UPDATE public.storage_deletion_reservations SET status = 'deleted', verification_token = '${tokB}' WHERE object_path_lower = 'o/w/active.png';
            COMMIT;
          `),
        /verification token mismatch/
      );
      await db.exec('ROLLBACK;');

      // Valid active lease + matching token + GUC succeeds
      await db.exec(`
        BEGIN;
        SELECT set_config('amaas.allow_deletion_confirmation', 'true', true);
        UPDATE public.storage_deletion_reservations SET status = 'deleted', verification_token = '${tokA}' WHERE object_path_lower = 'o/w/active.png';
        COMMIT;
      `);
      const okRow = await db.query<{ status: string }>(
        `SELECT status FROM public.storage_deletion_reservations WHERE object_path_lower = 'o/w/active.png';`
      );
      assert.equal(okRow.rows[0].status, 'deleted');
    } finally {
      await db.close();
    }
  });
});

describe('admin_recover_storage_deletion_reservation safeguards (PGlite)', () => {
  it('disables release/mark_deleted and ambiguous retry_delete while allowing undispatched reserved refresh', async () => {
    const db = await createMinimal6StateDb();
    try {
      const adminId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
      const nonAdminId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
      const siteId = '11111111-1111-4111-8111-111111111111';
      const tok = '22222222-2222-4222-8222-222222222222';

      await db.exec(`
        INSERT INTO public.profiles (id, role, email) VALUES
          ('${adminId}', 'admin', 'official.amaas.dev@gmail.com'),
          ('${nonAdminId}', 'merchant', 'other@example.com');
        INSERT INTO public.storage_deletion_reservations (object_path, object_path_lower, website_id, status, verification_token, expires_at) VALUES
          ('o/w/active_lease.png', 'o/w/active_lease.png', '${siteId}', 'reserved', '${tok}', NOW() + INTERVAL '5 minutes'),
          ('o/w/expired_token.png', 'o/w/expired_token.png', '${siteId}', 'reserved', '${tok}', NOW() - INTERVAL '5 minutes'),
          ('o/w/manual.png', 'o/w/manual.png', '${siteId}', 'manual_review', '${tok}', NOW() - INTERVAL '5 minutes'),
          ('o/w/failed.png', 'o/w/failed.png', '${siteId}', 'failed', NULL, NOW() - INTERVAL '5 minutes'),
          ('o/w/undispatched.png', 'o/w/undispatched.png', '${siteId}', 'reserved', NULL, NOW() - INTERVAL '5 minutes');
      `);

      // Non-admin rejected
      await assert.rejects(
        () =>
          db.query(
            `SELECT public.admin_recover_storage_deletion_reservation($1::uuid, $2::uuid, '["o/w/undispatched.png"]'::jsonb, 'retry_delete', 'test')`,
            [nonAdminId, siteId]
          ),
        /Only verified primary platform administrators/
      );

      // Missing reason rejected
      const noReason = await db.query<{ res: any }>(
        `SELECT public.admin_recover_storage_deletion_reservation($1::uuid, $2::uuid, '["o/w/undispatched.png"]'::jsonb, 'retry_delete', '   ') AS res`,
        [adminId, siteId]
      );
      assert.equal(noReason.rows[0].res.code, 'RECOVERY_REASON_REQUIRED');

      // Active lease blocks recovery
      const activeRes = await db.query<{ res: any }>(
        `SELECT public.admin_recover_storage_deletion_reservation($1::uuid, $2::uuid, '["o/w/active_lease.png"]'::jsonb, 'release', 'test') AS res`,
        [adminId, siteId]
      );
      assert.equal(activeRes.rows[0].res.code, 'ACTIVE_CLEANUP_LEASE_IN_PROGRESS');

      // release and mark_deleted disabled
      const relRes = await db.query<{ res: any }>(
        `SELECT public.admin_recover_storage_deletion_reservation($1::uuid, $2::uuid, '["o/w/expired_token.png"]'::jsonb, 'release', 'test') AS res`,
        [adminId, siteId]
      );
      assert.equal(relRes.rows[0].res.code, 'RECOVERY_RELEASE_DISABLED');

      const mdRes = await db.query<{ res: any }>(
        `SELECT public.admin_recover_storage_deletion_reservation($1::uuid, $2::uuid, '["o/w/expired_token.png"]'::jsonb, 'mark_deleted', 'test') AS res`,
        [adminId, siteId]
      );
      assert.equal(mdRes.rows[0].res.code, 'RECOVERY_MARK_DELETED_DISABLED');

      // retry_delete blocked for manual_review, failed, and token-issued expired lease
      for (const p of ['o/w/manual.png', 'o/w/failed.png', 'o/w/expired_token.png']) {
        const ambRes = await db.query<{ res: any }>(
          `SELECT public.admin_recover_storage_deletion_reservation($1::uuid, $2::uuid, $3::jsonb, 'retry_delete', 'test') AS res`,
          [adminId, siteId, JSON.stringify([p])]
        );
        assert.equal(ambRes.rows[0].res.code, 'RECOVERY_RETRY_DISABLED_FOR_AMBIGUOUS_RESERVATION', p);
      }

      // retry_delete allowed only for undispatched reserved row (verification_token IS NULL)
      const okRes = await db.query<{ res: any }>(
        `SELECT public.admin_recover_storage_deletion_reservation($1::uuid, $2::uuid, '["o/w/undispatched.png"]'::jsonb, 'retry_delete', 'safe refresh') AS res`,
        [adminId, siteId]
      );
      assert.equal(okRes.rows[0].res.success, true);
      assert.equal(okRes.rows[0].res.updatedCount, 1);
    } finally {
      await db.close();
    }
  });
});

describe('6-state preflight & post-verify SQL detect production baseline shape (PGlite)', () => {
  it('classifies EXACT_6_STATE with 28 deleted rows and missing watched index without claiming PASS', async () => {
    const db = await createMinimal6StateDb();
    try {
      const siteId = '11111111-1111-4111-8111-111111111111';
      await db.exec(`
        INSERT INTO public.storage_deletion_reservations (object_path, object_path_lower, website_id, status)
        SELECT 'o/w/obj-' || g || '.png', 'o/w/obj-' || g || '.png', '${siteId}'::uuid, 'deleted'
        FROM generate_series(1, 28) AS g;
      `);

      const preflightRes = await db.exec(fs.readFileSync(PREFLIGHT_SQL_PATH, 'utf8'));
      const bp8 = preflightRes.find((r) => r.rows.some((row: any) => row.check_name === 'BP8_sdr_status_counts'));
      assert.ok(bp8);
      assert.equal(Number((bp8.rows[0] as any).row_count), 28);
      assert.equal((bp8.rows[0] as any).status, 'deleted');

      const bp10 = preflightRes[preflightRes.length - 1].rows[0] as any;
      assert.equal(bp10.sdr_check_architecture, 'EXACT_6_STATE');
      assert.equal(bp10.has_transition_fn, true);
      assert.equal(bp10.has_active_transition_trigger, true);
      assert.equal(bp10.has_recover_rpc, true);
      assert.equal(bp10.has_6state_watched_index, false);
      assert.equal(bp10.routing_verdict, 'DETECTED_6STATE_REQUIRES_FORWARD_RECONCILIATION');

      const postVerifyRes = await db.exec(fs.readFileSync(POST_VERIFY_SQL_PATH, 'utf8'));
      const pv6 = postVerifyRes[postVerifyRes.length - 1].rows[0] as any;
      assert.equal(pv6.verdict, 'FAIL');
      assert.equal(pv6.exact_6state_check_ok, true);
      assert.equal(pv6.transition_trigger_ok, true);
      assert.equal(pv6.watched_index_ok, false);
      assert.equal(Number(pv6.unset_hash_count), 0);
    } finally {
      await db.close();
    }
  });
});

describe('Authoritative 6-state production reconciliation migration end-to-end (PGlite)', () => {
  it('contains zero placeholders/TODOs/42703 bugs and reloads PostgREST schema', () => {
    const migSql = fs.readFileSync(RECONCILE_MIGRATION_PATH, 'utf8');
    const postVerifySql = fs.readFileSync(POST_VERIFY_SQL_PATH, 'utf8');
    assert.doesNotMatch(migSql, /<REQUIRED_POST_MIGRATION_SHA256_[A-Z_]+>|TODO|FIXME|PLACEHOLDER/i);
    assert.doesNotMatch(postVerifySql, /<REQUIRED_POST_MIGRATION_SHA256_[A-Z_]+>|TODO|FIXME/i);
    assert.doesNotMatch(migSql, /ORDER BY lock_key, path_lower COLLATE "C", orig_path/i);
    assert.match(migSql, /NOTIFY pgrst, 'reload schema'/);
    assert.match(migSql, /referenced_after_delete_at/);
    assert.match(migSql, /idx_storage_deletion_reservations_watched_lower/);
  });

  it('aborts safely on function hash drift, 3-state CHECK constraint, or missing transition trigger', async () => {
    const migSql = fs.readFileSync(RECONCILE_MIGRATION_PATH, 'utf8');

    const drifted = await createAuthoritativeProdBaselineDb({
      mutateFn: 'admin_verify_storage_paths_for_deletion',
    });
    try {
      await assert.rejects(() => drifted.db.exec(migSql), /PREFLIGHT_ABORT.*baseline drift/i);
    } finally {
      await drifted.db.close();
    }

    const wrongCheck = await createAuthoritativeProdBaselineDb({ use3StateCheck: true });
    try {
      await assert.rejects(() => wrongCheck.db.exec(migSql), /PREFLIGHT_ABORT.*EXACT 6-state CHECK/i);
    } finally {
      await wrongCheck.db.close();
    }

    const missingTrigger = await createAuthoritativeProdBaselineDb({ dropTransitionTrigger: true });
    try {
      await assert.rejects(
        () => missingTrigger.db.exec(migSql),
        /PREFLIGHT_ABORT.*trg_validate_storage_deletion_reservation_transition/i
      );
    } finally {
      await missingTrigger.db.close();
    }
  });

  it('applies cleanly over exact 9-function CSV baseline, preserves 28 deleted rows, passes post-verify with all 9 HASH_MATCH, and enforces runtime invariants', async () => {
    const { db } = await createAuthoritativeProdBaselineDb();
    try {
      const migSql = fs.readFileSync(RECONCILE_MIGRATION_PATH, 'utf8');
      const preflightSql = fs.readFileSync(PREFLIGHT_SQL_PATH, 'utf8');
      const postVerifySql = fs.readFileSync(POST_VERIFY_SQL_PATH, 'utf8');

      // 1. Pre-migration preflight detects EXACT_6_STATE requiring reconciliation
      const preRes = await db.exec(preflightSql);
      const bp10 = preRes[preRes.length - 1].rows[0] as any;
      assert.equal(bp10.sdr_check_architecture, 'EXACT_6_STATE');
      assert.equal(bp10.has_6state_watched_index, false);
      assert.equal(bp10.routing_verdict, 'DETECTED_6STATE_REQUIRES_FORWARD_RECONCILIATION');

      // 2. Apply forward-only reconciliation migration
      await db.exec(migSql);

      // 3. Confirm all 28 historical 'deleted' rows are preserved untouched
      const sdrCounts = await db.query<{ status: string; cnt: number }>(
        `SELECT status, count(*)::int AS cnt FROM public.storage_deletion_reservations GROUP BY status`
      );
      assert.deepEqual(sdrCounts.rows, [{ status: 'deleted', cnt: 28 }]);

      // 4. Confirm post-verify returns PASS with 0 unset hashes and all 9 functions HASH_MATCH
      const pvRes = await db.exec(postVerifySql);
      const pv3 = pvRes.find((r) => r.rows.some((row: any) => row.check_name === 'PV3_function_invariants'));
      assert.ok(pv3, 'PV3_function_invariants result missing');
      assert.equal(pv3.rows.length, 9, 'Expected all 9 functions verified in PV3');
      for (const row of pv3.rows as any[]) {
        assert.equal(row.exists_ok, true, row.sig);
        assert.equal(row.secdef_ok, true, row.sig);
        assert.equal(row.volatility_ok, true, row.sig);
        assert.equal(row.search_path_ok, true, row.sig);
        assert.equal(row.strict_acl_ok, true, row.sig);
        assert.equal(row.no_42703_order_by_bug, true, row.sig);
        assert.equal(row.hash_status, 'HASH_MATCH', row.sig);
        assert.equal(row.api_and_safety_contract_ok, true, row.sig);
      }

      const pv6 = pvRes[pvRes.length - 1].rows[0] as any;
      assert.equal(pv6.exact_6state_check_ok, true);
      assert.equal(pv6.transition_trigger_ok, true);
      assert.equal(pv6.watched_index_ok, true);
      assert.equal(pv6.table_acl_ok, true);
      assert.equal(pv6.all_fn_structural_checks_ok, true);
      assert.equal(Number(pv6.unset_hash_count), 0);
      assert.equal(pv6.verdict, 'PASS');

      // 5. Attach guard triggers to exercise guard_reserved_storage_paths()
      await db.exec(`
        CREATE TRIGGER trg_guard_profiles BEFORE INSERT OR UPDATE ON public.profiles
          FOR EACH ROW EXECUTE FUNCTION public.guard_reserved_storage_paths();
        CREATE TRIGGER trg_guard_stores BEFORE INSERT OR UPDATE ON public.stores
          FOR EACH ROW EXECUTE FUNCTION public.guard_reserved_storage_paths();
        CREATE TRIGGER trg_guard_products BEFORE INSERT OR UPDATE ON public.products
          FOR EACH ROW EXECUTE FUNCTION public.guard_reserved_storage_paths();
      `);

      const adminId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
      const ownerId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
      const siteId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
      const ownerlessSiteId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
      const storeId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
      const badTok = '99999999-9999-4999-8999-999999999999';

      await db.exec(`
        INSERT INTO public.profiles (id, role, email, full_name, avatar_url) VALUES
          ('${adminId}', 'admin', 'official.amaas.dev@gmail.com', 'Admin', NULL),
          ('${ownerId}', 'merchant', 'merchant@example.com', 'Merchant', 'o/w/obj-1.png');
        INSERT INTO public.stores (id, owner_id, name, logo_url) VALUES
          ('${storeId}', '${ownerId}', 'Shop', 'o/w/obj-2.png');
      `);

      // Unchanged profiles/stores UPDATEs must short-circuit cleanly even on watched paths
      await db.exec(`UPDATE public.profiles SET full_name = 'Merchant Updated' WHERE id = '${ownerId}'`);
      await db.exec(`UPDATE public.stores SET name = 'Shop Updated' WHERE id = '${storeId}'`);

      // Changed write to a terminal 'deleted' path records referenced_after_delete_at without changing status
      await db.exec(`UPDATE public.profiles SET avatar_url = 'o/w/obj-3.png' WHERE id = '${ownerId}'`);
      const dangRow = await db.query<{ status: string; referenced_by_table: string; referenced_after_delete_at: string | null }>(
        `SELECT status, referenced_by_table, referenced_after_delete_at::text FROM public.storage_deletion_reservations WHERE object_path_lower = 'o/w/obj-3.png'`
      );
      assert.equal(dangRow.rows[0].status, 'deleted');
      assert.equal(dangRow.rows[0].referenced_by_table, 'profiles');
      assert.ok(dangRow.rows[0].referenced_after_delete_at);

      // Changed write to 'reserved', 'failed', or 'manual_review' is blocked unconditionally
      await db.exec(`
        INSERT INTO public.storage_deletion_reservations (object_path, object_path_lower, website_id, status, expires_at) VALUES
          ('${ownerId}/${siteId}/blk_res.png', '${ownerId}/${siteId}/blk_res.png', '${siteId}', 'reserved', NOW() - INTERVAL '1 hour'),
          ('${ownerId}/${siteId}/blk_fail.png', '${ownerId}/${siteId}/blk_fail.png', '${siteId}', 'failed', NOW() - INTERVAL '1 hour'),
          ('${ownerId}/${siteId}/blk_mr.png', '${ownerId}/${siteId}/blk_mr.png', '${siteId}', 'manual_review', NOW() - INTERVAL '1 hour');
      `);
      for (const blk of ['blk_res.png', 'blk_fail.png', 'blk_mr.png']) {
        await assert.rejects(
          () => db.exec(`UPDATE public.profiles SET avatar_url = '${ownerId}/${siteId}/${blk}' WHERE id = '${ownerId}'`),
          /STORAGE_PATH_RESERVED|reserved|manual_review|failed/i
        );
      }

      // 6. Test admin_permanently_delete_website (ownerless Finding 2 + normal website with <owner>/general/ policy)
      await db.exec(`
        INSERT INTO public.subscribed_websites (id, user_id, store_id, business_name, subdomain, full_domain, status, config) VALUES
          ('${siteId}', '${ownerId}', '${storeId}', 'Demo', 'demo-site', 'demo-site.amaas.xyz', 'active', '{"logo":"${ownerId}/general/logo.png","hero":"${ownerId}/${siteId}/hero.png"}'::jsonb),
          ('${ownerlessSiteId}', NULL, NULL, 'Orphan', 'orphan-site', 'orphan-site.amaas.xyz', 'active', '{"hero":"misc/orphan.png"}'::jsonb);
        INSERT INTO public.products (id, website_id, store_id, name, image_url) VALUES
          ('12121212-1212-4121-8121-121212121212', '${siteId}', '${storeId}', 'Widget', '${ownerId}/${siteId}/item.png');
        -- Pre-existing conflicted reservation routes to manual_review_paths before single job INSERT
        INSERT INTO public.storage_deletion_reservations (object_path, object_path_lower, website_id, status) VALUES
          ('${ownerId}/${siteId}/item.png', '${ownerId}/${siteId}/item.png', 'ffffffff-ffff-4fff-8fff-ffffffffffff', 'manual_review');
      `);

      const delOwnerless = await db.query<{ res: any }>(
        `SELECT public.admin_permanently_delete_website($1::uuid, $2::uuid, 'orphan-site', 'cleanup') AS res`,
        [ownerlessSiteId, adminId]
      );
      assert.equal(delOwnerless.rows[0].res.success, true);
      const orphanJob = await db.query<{ res: any }>(
        `SELECT public.admin_get_website_storage_cleanup_job($1::uuid, $2::uuid) AS res`,
        [adminId, ownerlessSiteId]
      );
      assert.equal(orphanJob.rows[0].res.job.cleanupStatus, 'manual_review_required');
      assert.equal(orphanJob.rows[0].res.job.ownerUserId, null);

      const delRes = await db.query<{ res: any }>(
        `SELECT public.admin_permanently_delete_website($1::uuid, $2::uuid, 'demo-site', 'cleanup') AS res`,
        [siteId, adminId]
      );
      assert.equal(delRes.rows[0].res.success, true);
      const jobBefore = await db.query<{ res: any }>(
        `SELECT public.admin_get_website_storage_cleanup_job($1::uuid, $2::uuid) AS res`,
        [adminId, siteId]
      );
      assert.equal(jobBefore.rows[0].res.success, true);
      assert.ok(jobBefore.rows[0].res.job.manualReviewPaths.includes(`${ownerId}/${siteId}/item.png`));
      assert.ok(jobBefore.rows[0].res.job.cleanupObjectPaths.includes(`${ownerId}/general/logo.png`));

      // 7. Test admin_verify_storage_paths_for_deletion fail-closed checks + lease contract
      const nullSiteVerify = await db.query<{ res: any }>(
        `SELECT public.admin_verify_storage_paths_for_deletion($1::uuid, $2::jsonb, NULL, NULL) AS res`,
        [adminId, JSON.stringify([`${ownerId}/${siteId}/hero.png`])]
      );
      assert.equal(nullSiteVerify.rows[0].res.success, false);

      const ownerlessVerify = await db.query<{ res: any }>(
        `SELECT public.admin_verify_storage_paths_for_deletion($1::uuid, $2::jsonb, $3::uuid, NULL) AS res`,
        [adminId, JSON.stringify(['misc/orphan.png']), ownerlessSiteId]
      );
      assert.equal(ownerlessVerify.rows[0].res.success, false);

      // Verify logo.png separately to test wrong-token quarantine (must NOT be confirmable afterward)
      const verifyLogo = await db.query<{ res: any }>(
        `SELECT public.admin_verify_storage_paths_for_deletion($1::uuid, $2::jsonb, $3::uuid, NULL) AS res`,
        [adminId, JSON.stringify([`${ownerId}/general/logo.png`]), siteId]
      );
      assert.equal(verifyLogo.rows[0].res.success, true);

      // Verify returns serverNow, leaseExpiresAt > serverNow, and separates alreadyDeletedPaths
      const verifyOk = await db.query<{ res: any }>(
        `SELECT public.admin_verify_storage_paths_for_deletion($1::uuid, $2::jsonb, $3::uuid, NULL) AS res`,
        [adminId, JSON.stringify([`${ownerId}/${siteId}/hero.png`, 'o/w/obj-1.png']), siteId]
      );
      assert.equal(verifyOk.rows[0].res.success, true);
      const tok = verifyOk.rows[0].res.verificationToken;
      assert.ok(tok);
      assert.ok(Date.parse(verifyOk.rows[0].res.leaseExpiresAt) > Date.parse(verifyOk.rows[0].res.serverNow));
      assert.ok(verifyOk.rows[0].res.alreadyDeletedPaths.includes('o/w/obj-1.png'));
      assert.ok(!verifyOk.rows[0].res.safeToDeletePaths.includes('o/w/obj-1.png'));
      assert.ok(verifyOk.rows[0].res.safeToDeletePaths.includes(`${ownerId}/${siteId}/hero.png`));

      // 8. Test admin_record_website_storage_cleanup_result fencing (reject bad/null token & bare count)
      const bareCount = await db.query<{ res: any }>(
        `SELECT public.admin_record_website_storage_cleanup_result($1::uuid, $2::uuid, 'completed', 1, '[]'::jsonb, NULL, NULL, '[]'::jsonb, $3::uuid) AS res`,
        [siteId, adminId, tok]
      );
      assert.equal(bareCount.rows[0].res.success, true);
      assert.equal(bareCount.rows[0].res.deletedObjectsCount, 0);

      // Valid matching token transitions hero.png to 'deleted' via amaas.allow_deletion_confirmation
      const goodTokRec = await db.query<{ res: any }>(
        `SELECT public.admin_record_website_storage_cleanup_result($1::uuid, $2::uuid, 'completed', 1, '[]'::jsonb, NULL, NULL, $3::jsonb, $4::uuid) AS res`,
        [siteId, adminId, JSON.stringify([`${ownerId}/${siteId}/hero.png`]), tok]
      );
      assert.equal(goodTokRec.rows[0].res.staleLeaseRejected, false);
      const heroRow = await db.query<{ status: string }>(
        `SELECT status FROM public.storage_deletion_reservations WHERE object_path_lower = $1`,
        [`${ownerId}/${siteId}/hero.png`.toLowerCase()]
      );
      assert.equal(heroRow.rows[0].status, 'deleted');

      // Wrong token on logo.png sets staleLeaseRejected = true and rejects confirmation
      const wrongTokRec = await db.query<{ res: any }>(
        `SELECT public.admin_record_website_storage_cleanup_result($1::uuid, $2::uuid, 'completed', 1, '[]'::jsonb, NULL, NULL, $3::jsonb, $4::uuid) AS res`,
        [siteId, adminId, JSON.stringify([`${ownerId}/general/logo.png`]), badTok]
      );
      assert.equal(wrongTokRec.rows[0].res.staleLeaseRejected, true);
      assert.equal(wrongTokRec.rows[0].res.cleanupStatus, 'manual_review_required');
      assert.ok(wrongTokRec.rows[0].res.rejectedReservationPaths.includes(`${ownerId}/general/logo.png`));

      // Subsequent attempt with original valid token after quarantine STILL stays blocked
      const postQuarantine = await db.query<{ res: any }>(
        `SELECT public.admin_record_website_storage_cleanup_result($1::uuid, $2::uuid, 'completed', 1, '[]'::jsonb, NULL, NULL, $3::jsonb, $4::uuid) AS res`,
        [siteId, adminId, JSON.stringify([`${ownerId}/general/logo.png`]), verifyLogo.rows[0].res.verificationToken]
      );
      assert.equal(postQuarantine.rows[0].res.staleLeaseRejected, true);
      const logoRow = await db.query<{ status: string }>(
        `SELECT status FROM public.storage_deletion_reservations WHERE object_path_lower = $1`,
        [`${ownerId}/general/logo.png`.toLowerCase()]
      );
      assert.notEqual(logoRow.rows[0].status, 'deleted');

      // 9. Trigger a real post-delete dangling ref via guard_reserved_storage_paths() on freshly deleted hero.png
      await db.exec(`
        UPDATE public.profiles SET avatar_url = '${ownerId}/${siteId}/hero.png' WHERE id = '${ownerId}';
        UPDATE public.website_deletion_storage_cleanups
        SET cleanup_status = 'completed', manual_review_required = false, manual_review_paths = '[]'::jsonb, failed_object_paths = '[]'::jsonb
        WHERE website_id = '${siteId}';
      `);
      const pendingList = await db.query<{ res: any }>(
        `SELECT public.admin_get_pending_website_storage_cleanups($1::uuid, 50) AS res`,
        [adminId]
      );
      const flaggedJob = pendingList.rows[0].res.jobs.find((j: any) => j.websiteId === siteId);
      assert.ok(flaggedJob, 'Completed job with post-delete dangling ref must surface in pending list');
      assert.equal(flaggedJob.hasPostDeleteDanglingReferences, true);
      assert.equal(flaggedJob.postDeleteReferencedPaths[0].objectPath, `${ownerId}/${siteId}/hero.png`);
      assert.equal(flaggedJob.postDeleteReferencedPaths[0].referencedByTable, 'profiles');

      // 10. Non-admin & anon/authenticated privilege isolation
      const nonAdminId = '77777777-7777-4777-8777-777777777777';
      await db.exec(`INSERT INTO public.profiles (id, role, email) VALUES ('${nonAdminId}', 'merchant', 'x@y.com')`);
      await assert.rejects(
        () => db.query(`SELECT public.admin_get_pending_website_storage_cleanups($1::uuid, 10)`, [nonAdminId]),
        /Only verified primary platform administrators/
      );
      const aclCheck = await db.query<{ anon_exec: boolean; auth_exec: boolean; sr_exec: boolean }>(`
        SELECT
          pg_catalog.has_function_privilege('anon', pg_catalog.to_regprocedure('public.admin_verify_storage_paths_for_deletion(uuid, jsonb, uuid, uuid)'), 'EXECUTE') AS anon_exec,
          pg_catalog.has_function_privilege('authenticated', pg_catalog.to_regprocedure('public.admin_verify_storage_paths_for_deletion(uuid, jsonb, uuid, uuid)'), 'EXECUTE') AS auth_exec,
          pg_catalog.has_function_privilege('service_role', pg_catalog.to_regprocedure('public.admin_verify_storage_paths_for_deletion(uuid, jsonb, uuid, uuid)'), 'EXECUTE') AS sr_exec
      `);
      assert.deepEqual(aclCheck.rows[0], { anon_exec: false, auth_exec: false, sr_exec: true });
    } finally {
      await db.close();
    }
  });
});

describe('API & UI 6-state contract compatibility', () => {
  it('excludes alreadyDeletedPaths, propagates staleLeaseRejected/rejectedReservationPaths, and flags dangling refs', async () => {
    const originalFetch = globalThis.fetch;
    try {
      const tok = '44444444-4444-4444-8444-444444444444';
      globalThis.fetch = (async () =>
        new Response(
          JSON.stringify({
            success: true,
            verificationToken: tok,
            serverNow: '2026-12-22T08:00:00.000Z',
            leaseExpiresAt: '2026-12-22T08:02:00.000Z',
            safeToDeletePaths: ['o/w/keep.png', 'o/w/already.png'],
            referencedPaths: [],
            abortedPaths: [],
            manualReviewPaths: [],
            staleRejectedPaths: [],
            alreadyDeletedPaths: ['o/w/already.png'],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )) as typeof fetch;

      const verifyRes = await verifyStoragePathsGloballyViaRpc(
        'https://mock.supabase.co',
        { apikey: 'k', Authorization: 'Bearer k' },
        {
          adminId: '55555555-5555-4555-8555-555555555555',
          candidatePaths: ['o/w/keep.png', 'o/w/already.png'],
          excludeWebsiteId: '66666666-6666-4666-8666-666666666666',
        }
      );
      assert.equal(verifyRes.verified, true);
      assert.deepEqual(verifyRes.safeToDeletePaths, ['o/w/keep.png']);
      assert.deepEqual(verifyRes.alreadyDeletedPaths, ['o/w/already.png']);
    } finally {
      globalThis.fetch = originalFetch;
    }

    const delOutcome = buildDeleteRecordingOutcome({
      cleanupRecordedStatus: 'completed',
      deletedCount: 1,
      manualReviewRequired: false,
      recordRes: {
        recorded: true,
        cleanupStatus: 'manual_review_required',
        deletedObjectsCount: 0,
        manualReviewRequired: true,
        manualReviewPaths: ['o/w/stale.png'],
        lateConcurrentReferencePaths: [],
        staleLeaseRejected: true,
        rejectedReservationPaths: ['o/w/stale.png'],
      },
    });
    assert.equal(delOutcome.storageCleanupStatus, 'manual_review_required');
    assert.equal(delOutcome.staleLeaseRejected, true);
    assert.deepEqual(delOutcome.rejectedReservationPaths, ['o/w/stale.png']);

    const feedback = buildWebsiteDeleteWorkflowFeedback({
      websiteId: '66666666-6666-4666-8666-666666666666',
      businessName: 'Site',
      fullDomainUrl: 'site.amaas.xyz',
      res: {
        success: true,
        message: 'Website deleted.',
        ...delOutcome,
      },
    });
    assert.equal(feedback.tone, 'warning');

    const retryResp = buildStorageCleanupRetryResponse({
      websiteId: '66666666-6666-4666-8666-666666666666',
      finalStatus: 'completed',
      recordRes: {
        recorded: true,
        cleanupStatus: 'manual_review_required',
        deletedObjectsCount: 0,
        manualReviewRequired: true,
        manualReviewPaths: ['o/w/stale.png'],
        lateConcurrentReferencePaths: [],
        staleLeaseRejected: true,
        rejectedReservationPaths: ['o/w/stale.png'],
      },
      deletedCount: 1,
      failedPaths: [],
      finalManualArr: [],
      finalManualRequired: false,
      finalPreservedArr: [],
      concurrentConflicts: [],
    });
    assert.equal(retryResp.staleLeaseRejected, true);
    assert.deepEqual(retryResp.rejectedReservationPaths, ['o/w/stale.png']);
    assert.notEqual(retryResp.code, 'STORAGE_CLEANUP_COMPLETED');

    const alert = classifyStorageCleanupJobAlerts({
      cleanupStatus: 'completed',
      failedObjectPaths: [],
      manualReviewPaths: [],
      abortedReferencePaths: ['o/w/aborted.png'],
      postDeleteReferencedPaths: [
        {
          objectPath: 'o/w/dangling.png',
          referencedByTable: 'products',
          reason: 'post_delete_reference',
          detectedAt: '2026-12-22T08:00:00.000Z',
        },
      ],
      hasPostDeleteDanglingReferences: true,
    });
    assert.equal(alert.hasPostDeleteDangling, true);
    assert.equal(alert.hasPreDeleteAbort, true);
    assert.equal(alert.primaryBadgeTone, 'rose');

    // DB-authoritative manual_review_required must NEVER be downgraded to completed
    const dbManualDeleteOutcome = buildDeleteRecordingOutcome({
      cleanupRecordedStatus: 'completed',
      deletedCount: 1,
      manualReviewRequired: false,
      recordRes: {
        recorded: true,
        cleanupStatus: 'manual_review_required',
        deletedObjectsCount: 1,
        manualReviewRequired: true,
        manualReviewPaths: ['owner/site/held.png'],
        lateConcurrentReferencePaths: [],
      },
    });
    assert.equal(dbManualDeleteOutcome.storageCleanupStatus, 'manual_review_required');
    assert.equal(dbManualDeleteOutcome.manualReviewRequired, true);
    assert.match(dbManualDeleteOutcome.storageCleanupWarning || '', /manual_review_required/);

    const dbManualDeleteFeedback = buildWebsiteDeleteWorkflowFeedback({
      websiteId: '66666666-6666-4666-8666-666666666666',
      businessName: 'Site',
      fullDomainUrl: 'site.amaas.xyz',
      res: {
        success: true,
        message: 'Website deleted.',
        manualReviewAssetPaths: ['owner/site/held.png'],
        ...dbManualDeleteOutcome,
      },
    });
    assert.equal(dbManualDeleteFeedback.tone, 'warning');

    const dbManualRetryResp = buildStorageCleanupRetryResponse({
      websiteId: '66666666-6666-4666-8666-666666666666',
      finalStatus: 'completed',
      recordRes: {
        recorded: true,
        cleanupStatus: 'completed',
        deletedObjectsCount: 0,
        manualReviewRequired: true,
        manualReviewPaths: ['owner/site/held.png'],
        lateConcurrentReferencePaths: [],
      },
      deletedCount: 0,
      failedPaths: [],
      finalManualArr: [],
      finalManualRequired: false,
      finalPreservedArr: [],
      concurrentConflicts: [],
    });
    assert.equal(dbManualRetryResp.cleanupStatus, 'manual_review_required');
    assert.equal(dbManualRetryResp.manualReviewRequired, true);
    assert.equal(dbManualRetryResp.code, 'STORAGE_CLEANUP_MANUAL_REVIEW_REQUIRED');
  });
});
