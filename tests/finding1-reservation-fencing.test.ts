import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import {
  STORAGE_DELETE_SAFETY_MARGIN_MS,
  STORAGE_DELETE_TIMEOUT_MS,
  STORAGE_LEASE_TTL_MS,
  STORAGE_LIST_TIMEOUT_MS,
  STORAGE_MIN_LEASE_FOR_DELETE_MS,
  STORAGE_RECORD_RPC_TIMEOUT_MS,
  STORAGE_VERIFY_RPC_TIMEOUT_MS,
  buildDeleteRecordingOutcome,
  buildStorageCleanupRetryResponse,
  computeEffectiveDeleteTimeoutMs,
  recordStorageCleanupResultBestEffort,
  removeStorageObjectsBatch,
  verifyStoragePathsGloballyViaRpc,
} from '../api/admin-website-action';
import {
  classifyStorageCleanupJobAlerts,
  getDeleteWebsiteToastVariant,
  getRetryStorageCleanupToastVariant,
  mapAdminWebsiteActionApiBody,
} from '../src/lib/storageCleanupFeedback';

const ROOT = process.cwd();
const readRepo = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

function normProsrc(s: string): string {
  return s.replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
}

function sha256(s: string): string {
  return crypto.createHash('sha256').update(normProsrc(s), 'utf8').digest('hex');
}

function extractFunctionBody(sqlText: string, signatureStart: string): string {
  const idx = sqlText.indexOf(signatureStart);
  assert.notEqual(idx, -1, `Function start not found: ${signatureStart}`);
  const asIdx = sqlText.indexOf('AS $$', idx);
  assert.notEqual(asIdx, -1, `AS $$ not found for: ${signatureStart}`);
  const bodyStart = asIdx + 'AS $$'.length;
  const bodyEnd = sqlText.indexOf('$$;', bodyStart);
  assert.notEqual(bodyEnd, -1, `$$; not found for: ${signatureStart}`);
  return sqlText.slice(bodyStart, bodyEnd);
}

const migrationSql = readRepo(
  'proposed_migrations/20261220_fix_storage_reservation_expiry_and_token_fencing.sql'
);
const preflightSql = readRepo(
  'proposed_migrations/20261220_fix_storage_reservation_expiry_and_token_fencing_preflight.sql'
);
const postVerifySql = readRepo(
  'proposed_migrations/20261220_fix_storage_reservation_expiry_and_token_fencing_post_verify.sql'
);
const auditV4Sql = readRepo(
  'proposed_migrations/20261220_website_deletion_safety_staging_audit_final_v4.sql'
);
const pgConcurrencySql = readRepo(
  'proposed_migrations/20261220_finding1_postgres_concurrency_tests.sql'
);
const apiSource = readRepo('api/admin-website-action.ts');
const supabaseClientSource = readRepo('src/lib/supabase.ts');
const adminUiSource = readRepo('src/pages/admin/AdminDashboardPage.tsx');

const BASELINE_DIGESTS = {
  guard: '7ea0a1e58b4bf51b73f63039d7034f0ede08be95421a7138075849c03dc8bfc9',
  verify: 'd02e283a5dd4c9cd7fe48d6b4a3f5d3272dc3aa12fd9bccfc073d5094a459eea',
  record: '2823d7c8574176bf4ca40ce17617965694d87b620652342130cd74c423fc98d9',
  delete: '622dc12707f4adc0c4e78f0ba7e80730b92719dd5dcba31b406757fdbca1a0d6',
  getPending: '0a1a2f22743abd7ada312a7cb258a03aa4f586c8f7c8c048605cb7d8155861bb',
  getJob: '73f92588692d9424bd85b57befe7db1cb6fc349e80ca69b6cbe0761e2b674f70',
};

const NEW_DIGESTS = {
  guard: 'aa883bea1cd70f840e4281cf466918847e09a65791516368c07ded65e895ef28',
  verify: '3670d90ce8696c1f4bc74200120b537728253b4d6e693501a42d28f7c12569a7',
  record: 'c11a738f86164462ffce4c5e8477c42a24357fe15883c88542a9a7cfc3d0e54a',
  delete: 'd76c4bc0978a69b3158a74c6367c7c8d6260d5f25e7a7cbfcb6b2073f11983b3',
  getPending: '4a44fb88883c167ae853f258186719e7607e52fa2cabc00135673fc3eb46b6e0',
  getJob: '514e3f1406a7e9c8217a84a1c3b0203d9eea23199a9beaa9943750a91d6ecbdc',
};

const guardBody = extractFunctionBody(
  migrationSql,
  'CREATE OR REPLACE FUNCTION public.guard_reserved_storage_paths()'
);
const verifyBody = extractFunctionBody(
  migrationSql,
  'CREATE OR REPLACE FUNCTION public.admin_verify_storage_paths_for_deletion('
);
const recordBody = extractFunctionBody(
  migrationSql,
  'CREATE OR REPLACE FUNCTION public.admin_record_website_storage_cleanup_result('
);
const deleteBody = extractFunctionBody(
  migrationSql,
  'CREATE OR REPLACE FUNCTION public.admin_permanently_delete_website('
);
const getPendingBody = extractFunctionBody(
  migrationSql,
  'CREATE OR REPLACE FUNCTION public.admin_get_pending_website_storage_cleanups('
);
const getJobBody = extractFunctionBody(
  migrationSql,
  'CREATE OR REPLACE FUNCTION public.admin_get_website_storage_cleanup_job('
);

test('1. Migration SHA-256 digests match preflight, post_verify, and audit v4', () => {
  assert.equal(sha256(guardBody), NEW_DIGESTS.guard);
  assert.equal(sha256(verifyBody), NEW_DIGESTS.verify);
  assert.equal(sha256(recordBody), NEW_DIGESTS.record);
  assert.equal(sha256(deleteBody), NEW_DIGESTS.delete);
  assert.equal(sha256(getPendingBody), NEW_DIGESTS.getPending);
  assert.equal(sha256(getJobBody), NEW_DIGESTS.getJob);

  for (const digest of Object.values(BASELINE_DIGESTS)) {
    assert.match(migrationSql, new RegExp(digest));
    assert.match(preflightSql, new RegExp(digest));
  }
  for (const digest of Object.values(NEW_DIGESTS)) {
    assert.match(migrationSql, new RegExp(digest));
    assert.match(postVerifySql, new RegExp(digest));
    assert.match(auditV4Sql, new RegExp(digest));
  }
});

test('2. Read-only preflight, post_verify, and audit v4 contain zero mutating SQL statements', () => {
  for (const [name, sql] of [
    ['preflight', preflightSql],
    ['post_verify', postVerifySql],
    ['audit_v4', auditV4Sql],
  ] as const) {
    const stripped = sql
      .replace(/--.*$/gm, '')
      .replace(/'(?:''|[^'])*'/g, "''");
    assert.doesNotMatch(
      stripped,
      /\b(INSERT\s+INTO|UPDATE\s+public\.|DELETE\s+FROM|ALTER\s+TABLE|ALTER\s+FUNCTION|CREATE\s+(OR\s+REPLACE\s+)?(FUNCTION|TABLE|INDEX|TRIGGER)|DROP\s+(TABLE|FUNCTION|INDEX|TRIGGER)|GRANT\s+|REVOKE\s+|TRUNCATE\s+)\b/i,
      `${name} must be strictly read-only`
    );
  }
});

test('3. guard_reserved_storage_paths() removes expiry fast-path, watches deleted, fixes v_res, short-circuits profiles/stores, and never writes wdsc', () => {
  assert.doesNotMatch(guardBody, /expires_at\s*>\s*NOW\(\)/i);
  assert.match(guardBody, /status IN \('reserved', 'deleted'\)/);
  assert.match(guardBody, /v_res RECORD;/);
  assert.match(
    guardBody,
    /SELECT r\.id, r\.status, r\.referenced_by_table, r\.aborted_reason\s+INTO v_res/
  );
  assert.match(guardBody, /TG_TABLE_NAME = 'profiles'[\s\S]*avatar_url[\s\S]*IS NOT DISTINCT FROM/);
  assert.match(guardBody, /TG_TABLE_NAME = 'stores'[\s\S]*logo_url[\s\S]*IS NOT DISTINCT FROM/);
  assert.match(guardBody, /ORDER BY t\.lock_key, t\.object_path_lower COLLATE "C"/);
  assert.doesNotMatch(guardBody, /UPDATE\s+public\.website_deletion_storage_cleanups/i);
  assert.match(
    guardBody,
    /ELSIF v_res\.status = 'deleted'[\s\S]*v_res\.referenced_by_table IS NULL[\s\S]*v_res\.aborted_reason IS NULL/
  );
  assert.match(guardBody, /Post-delete reference written to '/);
});

test('4. admin_verify_storage_paths_for_deletion enforces 2-min lease, fail-closed checks, token ownership, and full contract fields', () => {
  assert.match(verifyBody, /'MISSING_WEBSITE_ID'/);
  assert.match(verifyBody, /'CLEANUP_JOB_NOT_FOUND'/);
  assert.match(verifyBody, /'OWNERLESS_JOB_MANUAL_REVIEW'/);
  assert.match(verifyBody, /INTERVAL '2 minutes'/);
  assert.match(verifyBody, /ORDER BY lock_key, path_lower COLLATE "C"/);
  assert.match(
    verifyBody,
    /v_res\.verification_token IS NOT NULL AND v_res\.expires_at > v_server_now/
  );
  assert.match(verifyBody, /'serverNow'/);
  assert.match(verifyBody, /'leaseExpiresAt'/);
  assert.match(verifyBody, /'safeToDeletePaths'/);
  assert.match(verifyBody, /'referencedPaths'/);
  assert.match(verifyBody, /'abortedPaths'/);
  assert.match(verifyBody, /'manualReviewPaths'/);
  assert.match(verifyBody, /'staleRejectedPaths'/);
  assert.match(verifyBody, /'alreadyDeletedPaths'/);
  // Tier order check: Tier 1 website advisory -> Tier 3 wdsc FOR UPDATE -> Tier 4 path advisory -> Tier 5 sdr FOR UPDATE
  const t1 = verifyBody.indexOf("hashtextextended('website_cleanup:'");
  const t3 = verifyBody.indexOf('FROM public.website_deletion_storage_cleanups');
  const t4 = verifyBody.indexOf("hashtextextended('storage_path:'");
  const t5 = verifyBody.indexOf('FROM public.storage_deletion_reservations r');
  assert.ok(t1 > 0 && t1 < t3 && t3 < t4 && t4 < t5, 'verify must lock Tier 1 -> 3 -> 4 -> 5');
});

test('5. admin_record_website_storage_cleanup_result preserves Finding 2 guards and enforces strict token/expiry fencing', () => {
  assert.match(
    recordBody,
    /IF v_existing\.owner_user_id IS NULL OR COALESCE\(v_existing\.attempt_count, 0\) = 0 THEN/
  );
  assert.match(recordBody, /'MISSING_DELETED_PATHS_FOR_TOKEN_CHECK'/);
  assert.match(recordBody, /v_res\.website_id = p_website_id/);
  assert.match(recordBody, /v_res\.status = 'reserved'/);
  assert.match(recordBody, /p_verification_token IS NOT NULL/);
  assert.match(recordBody, /v_res\.verification_token IS NOT NULL/);
  assert.match(recordBody, /v_res\.verification_token = p_verification_token/);
  assert.match(recordBody, /v_res\.expires_at > NOW\(\)/);
  assert.match(recordBody, /'rejectedReservationPaths'/);
  assert.match(recordBody, /'staleLeaseRejected'/);
  assert.match(recordBody, /WHEN v_stale_lease_rejected THEN 'manual_review_required'/);
});

test('6. admin_permanently_delete_website preserves Finding 2 ownerless branch and protects active same-website tokens before wdsc INSERT', () => {
  assert.match(
    deleteBody,
    /ELSIF v_manual_review_required OR pg_catalog\.jsonb_array_length\(v_cleanup_object_paths\) > 0 THEN/
  );
  assert.match(deleteBody, /ORDER BY t\.lock_key, t\.path_lower COLLATE "C"/);
  const upsertIdx = deleteBody.indexOf('WITH upserted AS (');
  const wdscInsertIdx = deleteBody.indexOf('INSERT INTO public.website_deletion_storage_cleanups');
  assert.ok(upsertIdx > 0 && upsertIdx < wdscInsertIdx, 'guarded reservation upsert must precede wdsc INSERT');
  assert.match(
    deleteBody,
    /WHERE public\.storage_deletion_reservations\.status = 'reserved'\s+AND NOT \(\s+public\.storage_deletion_reservations\.verification_token IS NOT NULL\s+AND public\.storage_deletion_reservations\.expires_at > NOW\(\)\s+\)\s+AND \(\s+public\.storage_deletion_reservations\.website_id = EXCLUDED\.website_id\s+OR public\.storage_deletion_reservations\.expires_at <= NOW\(\)\s+\)/
  );
  assert.match(deleteBody, /verification_token = NULL/);
});

test('7. Admin read RPCs expose aborted and post-delete dangling references including completed jobs', () => {
  for (const [name, body] of [
    ['admin_get_pending_website_storage_cleanups', getPendingBody],
    ['admin_get_website_storage_cleanup_job', getJobBody],
  ] as const) {
    assert.match(body, /'preservedReferencePaths'/, name);
    assert.match(body, /'abortedReferencePaths'/, name);
    assert.match(body, /'postDeleteReferencedPaths'/, name);
    assert.match(body, /'hasPostDeleteDanglingReferences'/, name);
    assert.match(body, /Post-delete reference written to %/, name);
  }
  assert.match(getPendingBody, /wc\.cleanup_status = 'completed'\s+AND EXISTS/);
  assert.match(pgConcurrencySql, /NOT EXECUTED IN THIS REPOSITORY ENVIRONMENT/);
});

test('8. Migration enforces SECURITY DEFINER/INVOKER, pinned search_path, partial index, and service_role-only ACLs', () => {
  assert.match(migrationSql, /idx_storage_deletion_reservations_watched_lower/);
  assert.match(migrationSql, /WHERE status IN \('reserved', 'deleted'\)/);
  assert.match(
    migrationSql,
    /CREATE OR REPLACE FUNCTION public\.guard_reserved_storage_paths\(\)[\s\S]*?SECURITY DEFINER\s+SET search_path = pg_catalog, public, pg_temp/
  );
  for (const sig of [
    'public.admin_verify_storage_paths_for_deletion(',
    'public.admin_record_website_storage_cleanup_result(',
    'public.admin_permanently_delete_website(',
    'public.admin_get_pending_website_storage_cleanups(',
    'public.admin_get_website_storage_cleanup_job(',
  ]) {
    const start = migrationSql.indexOf(`CREATE OR REPLACE FUNCTION ${sig}`);
    const header = migrationSql.slice(start, migrationSql.indexOf('AS $$', start));
    assert.match(header, /SECURITY INVOKER/, sig);
    assert.match(header, /SET search_path = pg_catalog, public, pg_temp/, sig);
  }
  assert.equal((migrationSql.match(/FROM anon, authenticated;/g) || []).length, 6);
  assert.equal((migrationSql.match(/TO service_role;/g) || []).length, 6);
});

test('9. Single-session PGlite execution smoke test for guard_reserved_storage_paths() trigger semantics', async () => {
  const { PGlite } = await import('@electric-sql/pglite');
  const db = new PGlite();
  try {
    await db.exec(`
      CREATE SCHEMA IF NOT EXISTS public;
      CREATE TABLE public.storage_deletion_reservations (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        object_path TEXT NOT NULL,
        object_path_lower TEXT NOT NULL UNIQUE,
        website_id UUID NOT NULL,
        owner_user_id UUID,
        store_id UUID,
        store_preserved BOOLEAN NOT NULL DEFAULT true,
        verification_token UUID,
        status TEXT NOT NULL DEFAULT 'reserved'
          CHECK (status IN ('reserved', 'referenced_aborted', 'deleted')),
        referenced_by_table TEXT,
        aborted_reason TEXT,
        reserved_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '2 minutes'),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE TABLE public.products (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), image_url TEXT);
      CREATE TABLE public.profiles (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), store_id UUID, avatar_url TEXT);
      CREATE TABLE public.stores (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), name TEXT, logo_url TEXT);
      CREATE OR REPLACE FUNCTION public.extract_website_asset_path(p_raw TEXT)
      RETURNS TEXT LANGUAGE sql IMMUTABLE AS $$
        SELECT CASE WHEN p_raw LIKE '%/website-assets/%' THEN split_part(p_raw, '/website-assets/', 2) ELSE NULL END;
      $$;
      CREATE OR REPLACE FUNCTION public.jsonb_collect_website_asset_paths(p_val JSONB)
      RETURNS TEXT[] LANGUAGE sql IMMUTABLE AS $$ SELECT ARRAY[]::TEXT[]; $$;
      CREATE OR REPLACE FUNCTION public.guard_reserved_storage_paths()
      RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
      AS $$${guardBody}$$;
      CREATE TRIGGER trg_guard_products AFTER INSERT OR UPDATE OF image_url ON public.products
        FOR EACH ROW EXECUTE FUNCTION public.guard_reserved_storage_paths();
      CREATE TRIGGER trg_guard_profiles AFTER INSERT OR UPDATE ON public.profiles
        FOR EACH ROW EXECUTE FUNCTION public.guard_reserved_storage_paths();
      CREATE TRIGGER trg_guard_stores AFTER INSERT OR UPDATE ON public.stores
        FOR EACH ROW EXECUTE FUNCTION public.guard_reserved_storage_paths();
    `);

    const deletedPath = 'owner1/site1/products/deleted-only.png';
    const expiredPath = 'owner1/site1/products/expired.png';
    const activePath = 'owner1/site1/products/active.png';
    const avatarPath = 'owner1/site1/products/avatar.png';
    const siteId = '11111111-1111-4111-8111-111111111111';

    // Case A: ONLY a 'deleted' reservation exists (no 'reserved' rows at all)
    await db.exec(`
      INSERT INTO public.storage_deletion_reservations (object_path, object_path_lower, website_id, status, expires_at)
      VALUES ('${deletedPath}', '${deletedPath}', '${siteId}', 'deleted', NOW() - INTERVAL '1 hour');
      INSERT INTO public.products (image_url)
      VALUES ('https://example.supabase.co/storage/v1/object/public/website-assets/${deletedPath}');
    `);
    const afterDeletedWrite = await db.query<{
      status: string;
      referenced_by_table: string | null;
      aborted_reason: string | null;
    }>(
      `SELECT status, referenced_by_table, aborted_reason FROM public.storage_deletion_reservations WHERE object_path_lower = $1`,
      [deletedPath]
    );
    assert.equal(afterDeletedWrite.rows[0].status, 'deleted', 'deleted status must be preserved');
    assert.equal(afterDeletedWrite.rows[0].referenced_by_table, 'products');
    assert.match(afterDeletedWrite.rows[0].aborted_reason || '', /^Post-delete reference written to products/);

    // Case B: Idempotency — second reference on stores MUST NOT overwrite original metadata
    await db.exec(`
      INSERT INTO public.stores (name, logo_url)
      VALUES ('Second', 'https://example.supabase.co/storage/v1/object/public/website-assets/${deletedPath}');
    `);
    const afterSecondWrite = await db.query<{
      status: string;
      referenced_by_table: string | null;
      aborted_reason: string | null;
    }>(
      `SELECT status, referenced_by_table, aborted_reason FROM public.storage_deletion_reservations WHERE object_path_lower = $1`,
      [deletedPath]
    );
    assert.equal(afterSecondWrite.rows[0].status, 'deleted');
    assert.equal(afterSecondWrite.rows[0].referenced_by_table, 'products');

    // Case C: Expired 'reserved' row is NOT bypassed
    await db.exec(`
      INSERT INTO public.storage_deletion_reservations (object_path, object_path_lower, website_id, status, expires_at)
      VALUES ('${expiredPath}', '${expiredPath}', '${siteId}', 'reserved', NOW() - INTERVAL '5 minutes');
      INSERT INTO public.products (image_url)
      VALUES ('https://example.supabase.co/storage/v1/object/public/website-assets/${expiredPath}');
    `);
    const afterExpired = await db.query<{ status: string; referenced_by_table: string | null }>(
      `SELECT status, referenced_by_table FROM public.storage_deletion_reservations WHERE object_path_lower = $1`,
      [expiredPath]
    );
    assert.equal(afterExpired.rows[0].status, 'referenced_aborted');
    assert.equal(afterExpired.rows[0].referenced_by_table, 'products');

    // Case D: Active 'reserved' row transitions to referenced_aborted
    await db.exec(`
      INSERT INTO public.storage_deletion_reservations (object_path, object_path_lower, website_id, status, expires_at)
      VALUES ('${activePath}', '${activePath}', '${siteId}', 'reserved', NOW() + INTERVAL '2 minutes');
      INSERT INTO public.products (image_url)
      VALUES ('https://example.supabase.co/storage/v1/object/public/website-assets/${activePath}');
    `);
    const afterActive = await db.query<{ status: string; referenced_by_table: string | null }>(
      `SELECT status, referenced_by_table FROM public.storage_deletion_reservations WHERE object_path_lower = $1`,
      [activePath]
    );
    assert.equal(afterActive.rows[0].status, 'referenced_aborted');

    // Case E: Unchanged profiles.avatar_url UPDATE short-circuits without aborting reservation
    await db.exec(`
      INSERT INTO public.profiles (id, store_id, avatar_url)
      VALUES ('22222222-2222-4222-8222-222222222222', NULL, 'https://example.supabase.co/storage/v1/object/public/website-assets/${avatarPath}');
      INSERT INTO public.storage_deletion_reservations (object_path, object_path_lower, website_id, status, expires_at)
      VALUES ('${avatarPath}', '${avatarPath}', '${siteId}', 'reserved', NOW() + INTERVAL '2 minutes');
      UPDATE public.profiles SET store_id = '33333333-3333-4333-8333-333333333333' WHERE id = '22222222-2222-4222-8222-222222222222';
    `);
    const afterUnchangedProfile = await db.query<{ status: string }>(
      `SELECT status FROM public.storage_deletion_reservations WHERE object_path_lower = $1`,
      [avatarPath]
    );
    assert.equal(afterUnchangedProfile.rows[0].status, 'reserved');
  } finally {
    await db.close();
  }
});

test('10. Unified API timeout constants and computeEffectiveDeleteTimeoutMs contract', () => {
  assert.equal(STORAGE_LEASE_TTL_MS, 120_000);
  assert.equal(STORAGE_VERIFY_RPC_TIMEOUT_MS, 15_000);
  assert.equal(STORAGE_LIST_TIMEOUT_MS, 15_000);
  assert.equal(STORAGE_DELETE_TIMEOUT_MS, 20_000);
  assert.equal(STORAGE_DELETE_SAFETY_MARGIN_MS, 10_000);
  assert.equal(STORAGE_MIN_LEASE_FOR_DELETE_MS, 30_000);
  assert.equal(STORAGE_RECORD_RPC_TIMEOUT_MS, 12_000);

  const now = 1_700_000_000_000;
  assert.deepEqual(computeEffectiveDeleteTimeoutMs(now + 120_000, now), {
    allowed: true,
    timeoutMs: 20_000,
    remainingLeaseMs: 120_000,
  });
  assert.deepEqual(computeEffectiveDeleteTimeoutMs(now + 29_999, now), {
    allowed: false,
    timeoutMs: 0,
    remainingLeaseMs: 29_999,
  });
  assert.deepEqual(computeEffectiveDeleteTimeoutMs(now + 30_000, now), {
    allowed: true,
    timeoutMs: 20_000,
    remainingLeaseMs: 30_000,
  });
});

test('11. verifyStoragePathsGloballyViaRpc & removeStorageObjectsBatch enforce lease budget, alreadyDeletedPaths, empty 200 [], and AbortError handling', async () => {
  const originalFetch = globalThis.fetch;
  try {
    const serverNow = '2026-12-20T12:00:00.000Z';
    const leaseExpiresAt = '2026-12-20T12:02:00.000Z';
    const tok = '44444444-4444-4444-8444-444444444444';

    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          success: true,
          verificationToken: tok,
          serverNow,
          leaseExpiresAt,
          safeToDeletePaths: ['a/b/c.png'],
          referencedPaths: [],
          abortedPaths: [],
          manualReviewPaths: [],
          staleRejectedPaths: ['a/b/stale.png'],
          alreadyDeletedPaths: ['a/b/gone.png'],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )) as typeof fetch;

    const verifyRes = await verifyStoragePathsGloballyViaRpc(
      'https://mock.supabase.co',
      { apikey: 'k', Authorization: 'Bearer k' },
      {
        adminId: '55555555-5555-4555-8555-555555555555',
        candidatePaths: ['a/b/c.png', 'a/b/stale.png', 'a/b/gone.png'],
        excludeWebsiteId: '66666666-6666-4666-8666-666666666666',
      }
    );
    assert.equal(verifyRes.verified, true);
    assert.equal(verifyRes.verificationToken, tok);
    assert.deepEqual(verifyRes.safeToDeletePaths, ['a/b/c.png']);
    assert.deepEqual(verifyRes.staleRejectedPaths, ['a/b/stale.png']);
    assert.deepEqual(verifyRes.alreadyDeletedPaths, ['a/b/gone.png']);
    assert.ok(typeof verifyRes.localLeaseDeadlineMs === 'number');

    // Lease below 30s must NOT send DELETE HTTP request
    let deleteCalled = false;
    globalThis.fetch = (async () => {
      deleteCalled = true;
      return new Response('[]', { status: 200 });
    }) as typeof fetch;

    const blockedByLease = await removeStorageObjectsBatch(
      'https://mock.supabase.co',
      { apikey: 'k' },
      ['a/b/c.png'],
      { initialLeaseDeadlineMs: Date.now() + 10_000 }
    );
    assert.equal(deleteCalled, false);
    assert.deepEqual(blockedByLease.unverifiedPaths, ['a/b/c.png']);
    assert.equal(blockedByLease.deletedCount, 0);

    // Empty 200 [] from Storage must NEVER count as deleted
    globalThis.fetch = (async () =>
      new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } })) as typeof fetch;
    const empty200 = await removeStorageObjectsBatch(
      'https://mock.supabase.co',
      { apikey: 'k' },
      ['a/b/c.png'],
      { initialLeaseDeadlineMs: Date.now() + 120_000 }
    );
    assert.equal(empty200.deletedCount, 0);
    assert.deepEqual(empty200.failedPaths, ['a/b/c.png']);

    // AbortError / timeout must route to unverifiedPaths
    globalThis.fetch = (async () => {
      const err = new Error('The operation was aborted.');
      err.name = 'AbortError';
      throw err;
    }) as typeof fetch;
    const timedOut = await removeStorageObjectsBatch(
      'https://mock.supabase.co',
      { apikey: 'k' },
      ['a/b/c.png'],
      { initialLeaseDeadlineMs: Date.now() + 120_000 }
    );
    assert.equal(timedOut.deletedCount, 0);
    assert.deepEqual(timedOut.unverifiedPaths, ['a/b/c.png']);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('12. Stale lease rejection and protection-check recording failure never report silent completed', async () => {
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          success: true,
          cleanupStatus: 'manual_review_required',
          manualReviewRequired: true,
          manualReviewPaths: ['a/b/c.png'],
          lateConcurrentReferencePaths: [],
          rejectedReservationPaths: ['a/b/c.png'],
          staleLeaseRejected: true,
          deletedObjectsCount: 0,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )) as typeof fetch;

    const rec = await recordStorageCleanupResultBestEffort('https://mock.supabase.co', {}, {
      websiteId: '66666666-6666-4666-8666-666666666666',
      adminId: '55555555-5555-4555-8555-555555555555',
      status: 'completed',
      deletedCount: 1,
      deletedPaths: ['a/b/c.png'],
      failedPaths: [],
    });
    assert.equal(rec.recorded, true);
    assert.equal(rec.staleLeaseRejected, true);
    assert.deepEqual(rec.rejectedReservationPaths, ['a/b/c.png']);

    const retryResp = buildStorageCleanupRetryResponse({
      websiteId: '66666666-6666-4666-8666-666666666666',
      finalStatus: 'completed',
      recordRes: rec,
      deletedCount: 1,
      failedPaths: [],
      finalManualArr: [],
      finalManualRequired: false,
      finalPreservedArr: [],
      concurrentConflicts: [],
    });
    assert.equal(retryResp.cleanupStatus, 'manual_review_required');
    assert.equal(retryResp.staleLeaseRejected, true);
    assert.equal(retryResp.manualReviewRequired, true);

    const deleteOutcome = buildDeleteRecordingOutcome({
      cleanupRecordedStatus: 'completed',
      deletedCount: 1,
      manualReviewRequired: false,
      recordRes: rec,
    });
    assert.equal(deleteOutcome.storageCleanupStatus, 'manual_review_required');
    assert.equal(deleteOutcome.staleLeaseRejected, true);

    assert.equal(
      getRetryStorageCleanupToastVariant({ staleLeaseRejected: true, cleanupStatus: 'completed' }),
      'warning'
    );
    assert.equal(
      getDeleteWebsiteToastVariant({ staleLeaseRejected: true, storageCleanupStatus: 'completed' }),
      'warning'
    );

    const mapped = mapAdminWebsiteActionApiBody(true, {
      ok: true,
      success: true,
      staleLeaseRejected: true,
      rejectedReservationPaths: ['a/b/c.png'],
    });
    assert.equal(mapped.staleLeaseRejected, true);
    assert.deepEqual(mapped.rejectedReservationPaths, ['a/b/c.png']);

    // Protection-check abort surfaces recording failure
    assert.match(apiSource, /code:\s*'STORAGE_PROTECTION_CHECK_FAILED'[\s\S]*abortRecordRes\.recorded/);
    assert.match(apiSource, /if \(action === 'list_storage_cleanups'\)/);
    assert.match(supabaseClientSource, /action:\s*'list_storage_cleanups'/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('13. Admin UI alert classification distinguishes pre-delete abort, post-delete dangling, uncertain ownership, and hides retry on clean completed', () => {
  const preDelete = classifyStorageCleanupJobAlerts({
    cleanupStatus: 'completed',
    failedObjectPaths: [],
    manualReviewPaths: [],
    abortedReferencePaths: ['o/w/p.png'],
    postDeleteReferencedPaths: [],
    hasPostDeleteDanglingReferences: false,
  });
  assert.equal(preDelete.primaryBadgeTone, 'amber');
  assert.equal(preDelete.primaryBadgeLabel, 'Deletion Aborted — Object Preserved');
  assert.equal(preDelete.showRetryButton, false);

  const dangling = classifyStorageCleanupJobAlerts({
    cleanupStatus: 'completed',
    failedObjectPaths: [],
    manualReviewPaths: [],
    abortedReferencePaths: [],
    postDeleteReferencedPaths: [
      { objectPath: 'o/w/gone.png', referencedByTable: 'products', reason: 'Post-delete...' },
    ],
    hasPostDeleteDanglingReferences: true,
  });
  assert.equal(dangling.primaryBadgeTone, 'rose');
  assert.equal(dangling.primaryBadgeLabel, 'Dangling Post-Delete Reference');
  assert.equal(dangling.showRetryButton, false);

  const uncertain = classifyStorageCleanupJobAlerts({
    cleanupStatus: 'manual_review_required',
    failedObjectPaths: [],
    manualReviewPaths: ['o/other/x.png'],
    abortedReferencePaths: [],
    postDeleteReferencedPaths: [],
    hasPostDeleteDanglingReferences: false,
  });
  assert.equal(uncertain.hasUncertainOwnership, true);
  assert.equal(uncertain.showRetryButton, true);
  assert.equal(uncertain.retryButtonLabel, 'Re-verify Cleanup');

  assert.match(adminUiSource, /Deletion Aborted — Object Preserved/);
  assert.match(adminUiSource, /Dangling Post-Delete Reference/);
  assert.match(adminUiSource, /already permanently deleted/);
  assert.match(adminUiSource, /re-upload the asset or remove the URL/);
});

test('14. computeEffectiveDeleteTimeoutMs fails closed on null, undefined, NaN, Infinity, -Infinity, and invalid nowMs', () => {
  const now = 1_700_000_000_000;
  for (const invalidDeadline of [null, undefined, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    assert.deepEqual(computeEffectiveDeleteTimeoutMs(invalidDeadline, now), {
      allowed: false,
      timeoutMs: 0,
      remainingLeaseMs: null,
    });
  }
  for (const invalidNow of [
    Number.NaN,
    Number.POSITIVE_INFINITY,
    Number.NEGATIVE_INFINITY,
    null as unknown as number,
  ]) {
    assert.deepEqual(computeEffectiveDeleteTimeoutMs(now + 120_000, invalidNow), {
      allowed: false,
      timeoutMs: 0,
      remainingLeaseMs: null,
    });
  }
  // Valid boundary checks preserving 30s min lease, 10s safety margin, 20s max timeout
  assert.deepEqual(computeEffectiveDeleteTimeoutMs(now + 30_000, now), {
    allowed: true,
    timeoutMs: 20_000,
    remainingLeaseMs: 30_000,
  });
  assert.deepEqual(computeEffectiveDeleteTimeoutMs(now + 45_000, now), {
    allowed: true,
    timeoutMs: 20_000,
    remainingLeaseMs: 45_000,
  });
  assert.deepEqual(computeEffectiveDeleteTimeoutMs(now + 29_999, now), {
    allowed: false,
    timeoutMs: 0,
    remainingLeaseMs: 29_999,
  });
});

test('15. verifyStoragePathsGloballyViaRpc fails closed on missing, malformed, or non-increasing lease timestamps for non-empty safeToDeletePaths and never sends Storage DELETE', async () => {
  const originalFetch = globalThis.fetch;
  try {
    const tok = '44444444-4444-4444-8444-444444444444';
    const invalidCases: Array<{ label: string; serverNow?: unknown; leaseExpiresAt?: unknown }> = [
      { label: 'missing serverNow', leaseExpiresAt: '2026-12-20T12:02:00.000Z' },
      { label: 'missing leaseExpiresAt', serverNow: '2026-12-20T12:00:00.000Z' },
      { label: 'null timestamps', serverNow: null, leaseExpiresAt: null },
      {
        label: 'invalid serverNow string',
        serverNow: 'not-a-timestamp',
        leaseExpiresAt: '2026-12-20T12:02:00.000Z',
      },
      {
        label: 'invalid leaseExpiresAt string',
        serverNow: '2026-12-20T12:00:00.000Z',
        leaseExpiresAt: 'invalid-date',
      },
      {
        label: 'leaseExpiresAt equal to serverNow',
        serverNow: '2026-12-20T12:00:00.000Z',
        leaseExpiresAt: '2026-12-20T12:00:00.000Z',
      },
      {
        label: 'leaseExpiresAt earlier than serverNow',
        serverNow: '2026-12-20T12:02:00.000Z',
        leaseExpiresAt: '2026-12-20T12:00:00.000Z',
      },
    ];

    for (const tc of invalidCases) {
      globalThis.fetch = (async () =>
        new Response(
          JSON.stringify({
            success: true,
            verificationToken: tok,
            ...(tc.serverNow !== undefined ? { serverNow: tc.serverNow } : {}),
            ...(tc.leaseExpiresAt !== undefined ? { leaseExpiresAt: tc.leaseExpiresAt } : {}),
            safeToDeletePaths: ['a/b/c.png'],
            referencedPaths: [],
            abortedPaths: [],
            manualReviewPaths: [],
            staleRejectedPaths: [],
            alreadyDeletedPaths: [],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )) as typeof fetch;

      const verifyRes = await verifyStoragePathsGloballyViaRpc(
        'https://mock.supabase.co',
        { apikey: 'k', Authorization: 'Bearer k' },
        {
          adminId: '55555555-5555-4555-8555-555555555555',
          candidatePaths: ['a/b/c.png'],
          excludeWebsiteId: '66666666-6666-4666-8666-666666666666',
        }
      );
      assert.equal(verifyRes.verified, false, `Expected verified=false for: ${tc.label}`);
      assert.deepEqual(verifyRes.safeToDeletePaths, [], `Expected empty safeToDeletePaths for: ${tc.label}`);
      assert.equal(verifyRes.localLeaseDeadlineMs, null, `Expected null lease deadline for: ${tc.label}`);

      // Passing that result into removeStorageObjectsBatch via preDeleteVerify must send zero DELETE requests
      let deleteRequests = 0;
      globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
        if (init?.method === 'DELETE') deleteRequests += 1;
        return new Response('[]', { status: 200 });
      }) as typeof fetch;

      const batchRes = await removeStorageObjectsBatch(
        'https://mock.supabase.co',
        { apikey: 'k' },
        ['a/b/c.png'],
        { preDeleteVerify: async () => verifyRes }
      );
      assert.equal(deleteRequests, 0, `Storage DELETE must not fire for: ${tc.label}`);
      assert.equal(batchRes.deletedCount, 0);
      assert.deepEqual(batchRes.unverifiedPaths, ['a/b/c.png']);
    }

    // Direct removeStorageObjectsBatch calls with null/undefined/NaN/Infinity deadlines must send zero DELETE requests
    for (const badDeadline of [null, undefined, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      let deleteRequests = 0;
      globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
        if (init?.method === 'DELETE') deleteRequests += 1;
        return new Response('[]', { status: 200 });
      }) as typeof fetch;

      const batchRes = await removeStorageObjectsBatch(
        'https://mock.supabase.co',
        { apikey: 'k' },
        ['a/b/c.png'],
        { initialLeaseDeadlineMs: badDeadline }
      );
      assert.equal(deleteRequests, 0, `Storage DELETE must not fire for deadline=${String(badDeadline)}`);
      assert.equal(batchRes.deletedCount, 0);
      assert.deepEqual(batchRes.unverifiedPaths, ['a/b/c.png']);
      assert.match(batchRes.warning || '', /Missing or invalid cleanup lease deadline/i);
    }

    // Empty safeToDeletePaths may still succeed without a lease window
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          success: true,
          verificationToken: tok,
          serverNow: null,
          leaseExpiresAt: null,
          safeToDeletePaths: [],
          referencedPaths: ['a/b/ref.png'],
          abortedPaths: [],
          manualReviewPaths: [],
          staleRejectedPaths: [],
          alreadyDeletedPaths: [],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )) as typeof fetch;

    const emptySafeRes = await verifyStoragePathsGloballyViaRpc(
      'https://mock.supabase.co',
      { apikey: 'k', Authorization: 'Bearer k' },
      {
        adminId: '55555555-5555-4555-8555-555555555555',
        candidatePaths: ['a/b/ref.png'],
        excludeWebsiteId: '66666666-6666-4666-8666-666666666666',
      }
    );
    assert.equal(emptySafeRes.verified, true);
    assert.deepEqual(emptySafeRes.safeToDeletePaths, []);
    assert.deepEqual(emptySafeRes.referencedPaths, ['a/b/ref.png']);
    assert.equal(emptySafeRes.localLeaseDeadlineMs, null);

    // preDeleteVerify omitting localLeaseDeadlineMs must NOT reuse a valid initialLeaseDeadlineMs
    let staleFallbackDeletes = 0;
    globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
      if (init?.method === 'DELETE') staleFallbackDeletes += 1;
      return new Response('[]', { status: 200 });
    }) as typeof fetch;
    const noFallbackRes = await removeStorageObjectsBatch(
      'https://mock.supabase.co',
      { apikey: 'k' },
      ['a/b/c.png'],
      {
        initialLeaseDeadlineMs: Date.now() + 120_000,
        preDeleteVerify: async () => ({
          verified: true,
          safeToDeletePaths: ['a/b/c.png'],
          referencedPaths: [],
          abortedPaths: [],
        }),
      }
    );
    assert.equal(staleFallbackDeletes, 0);
    assert.deepEqual(noFallbackRes.unverifiedPaths, ['a/b/c.png']);

    // Valid lease from verifyStoragePathsGloballyViaRpc MUST still permit DELETE within budget
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          success: true,
          verificationToken: tok,
          serverNow: '2026-12-20T12:00:00.000Z',
          leaseExpiresAt: '2026-12-20T12:02:00.000Z',
          safeToDeletePaths: ['a/b/c.png'],
          referencedPaths: [],
          abortedPaths: [],
          manualReviewPaths: [],
          staleRejectedPaths: [],
          alreadyDeletedPaths: [],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )) as typeof fetch;
    const validVerify = await verifyStoragePathsGloballyViaRpc(
      'https://mock.supabase.co',
      { apikey: 'k', Authorization: 'Bearer k' },
      {
        adminId: '55555555-5555-4555-8555-555555555555',
        candidatePaths: ['a/b/c.png'],
        excludeWebsiteId: '66666666-6666-4666-8666-666666666666',
      }
    );
    assert.equal(validVerify.verified, true);
    assert.ok(typeof validVerify.localLeaseDeadlineMs === 'number' && Number.isFinite(validVerify.localLeaseDeadlineMs));

    let validDeletes = 0;
    globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
      if (init?.method === 'DELETE') validDeletes += 1;
      return new Response(JSON.stringify([{ name: 'a/b/c.png' }]), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;
    const validBatch = await removeStorageObjectsBatch(
      'https://mock.supabase.co',
      { apikey: 'k' },
      ['a/b/c.png'],
      { preDeleteVerify: async () => validVerify }
    );
    assert.equal(validDeletes, 1);
    assert.equal(validBatch.deletedCount, 1);
    assert.deepEqual(validBatch.deletedPaths, ['a/b/c.png']);
    assert.deepEqual(validBatch.unverifiedPaths, []);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('16. Manual PostgreSQL concurrency test SQL documents all 8 scenarios with Session A/B steps, assertions, synthetic UUIDs, staging target, and cleanup', () => {
  assert.match(pgConcurrencySql, /umiheyukaddfaupsyooh/);
  assert.match(pgConcurrencySql, /NOT EXECUTED IN THIS REPOSITORY ENVIRONMENT/);
  assert.match(pgConcurrencySql, /FINAL SYNTHETIC FIXTURE CLEANUP/);
  for (let i = 1; i <= 8; i += 1) {
    const start = pgConcurrencySql.indexOf(`SCENARIO ${i}:`);
    assert.ok(start > -1, `Missing SCENARIO ${i}`);
    const next = i < 8 ? pgConcurrencySql.indexOf(`SCENARIO ${i + 1}:`) : pgConcurrencySql.indexOf('FINAL SYNTHETIC FIXTURE CLEANUP');
    const section = pgConcurrencySql.slice(start, next);
    assert.match(section, /DO \$\$/, `Scenario ${i} missing DO $$ assertion`);
    assert.match(section, /BEGIN;/, `Scenario ${i} missing BEGIN`);
    assert.match(section, /ROLLBACK;|COMMIT;/, `Scenario ${i} missing ROLLBACK/COMMIT`);
    assert.match(section, /Cleanup/, `Scenario ${i} missing Cleanup`);
  }
  for (const s of [1, 2, 3, 6, 7, 8]) {
    const start = pgConcurrencySql.indexOf(`SCENARIO ${s}:`);
    const next = s < 8 ? pgConcurrencySql.indexOf(`SCENARIO ${s + 1}:`) : pgConcurrencySql.indexOf('FINAL SYNTHETIC FIXTURE CLEANUP');
    const section = pgConcurrencySql.slice(start, next);
    assert.match(section, /Session A/, `Scenario ${s} missing Session A`);
    assert.match(section, /Session B/, `Scenario ${s} missing Session B`);
  }
});

