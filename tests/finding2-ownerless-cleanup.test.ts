import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import { shouldSkipZeroPathCleanupRecording } from '../api/admin-website-action.ts';
import {
  buildWebsiteDeleteWorkflowFeedback,
  getDeleteWebsiteToastVariant,
} from '../src/lib/storageCleanupFeedback.ts';

const ROOT = process.cwd();

const MIGRATION_PATH = path.join(
  ROOT,
  'proposed_migrations/20261219_fix_ownerless_cleanup_job_persistence.sql'
);
const PREFLIGHT_PATH = path.join(
  ROOT,
  'proposed_migrations/20261219_fix_ownerless_cleanup_job_persistence_preflight.sql'
);
const POST_VERIFY_PATH = path.join(
  ROOT,
  'proposed_migrations/20261219_fix_ownerless_cleanup_job_persistence_post_verify.sql'
);
const ROLLBACK_NOTE_PATH = path.join(
  ROOT,
  'proposed_migrations/20261219_fix_ownerless_cleanup_job_persistence_rollback_note.md'
);
const BASELINE_20261218_PATH = path.join(
  ROOT,
  'proposed_migrations/20261218_reconcile_admin_permanently_delete_website.sql'
);
const BASELINE_20261123_PATH = path.join(
  ROOT,
  'proposed_migrations/20261123_admin_permanent_website_deletion.sql'
);
const API_ACTION_PATH = path.join(ROOT, 'api/admin-website-action.ts');

const EXPECTED_DELETE_BASELINE_SHA =
  '2ca3ddf18137e2948aafdd52d999f003c45c8ad31af6422894db6bc4858b0220';
const EXPECTED_DELETE_NEW_SHA =
  '622dc12707f4adc0c4e78f0ba7e80730b92719dd5dcba31b406757fdbca1a0d6';
const EXPECTED_RECORD_BASELINE_SHA =
  '5f13165e5f54d497584c7eb14b0fe596cf7c0ecca8680380efc773cd6feacb04';
const EXPECTED_RECORD_NEW_SHA =
  '2823d7c8574176bf4ca40ce17617965694d87b620652342130cd74c423fc98d9';

const migrationSql = fs.readFileSync(MIGRATION_PATH, 'utf8');
const preflightSql = fs.readFileSync(PREFLIGHT_PATH, 'utf8');
const postVerifySql = fs.readFileSync(POST_VERIFY_PATH, 'utf8');
const rollbackNote = fs.readFileSync(ROLLBACK_NOTE_PATH, 'utf8');
const baseline20261218Sql = fs.readFileSync(BASELINE_20261218_PATH, 'utf8');
const baseline20261123Sql = fs.readFileSync(BASELINE_20261123_PATH, 'utf8');
const apiActionTs = fs.readFileSync(API_ACTION_PATH, 'utf8');

function normalizeProsrc(raw: string): string {
  return raw.replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
}

function sha256Hex(text: string): string {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

function collapseLower(raw: string): string {
  return normalizeProsrc(raw).replace(/\s+/g, ' ').toLowerCase();
}

function extractFunctionBlock(sql: string, signaturePrefix: string): {
  full: string;
  header: string;
  prosrc: string;
} {
  const startIdx = sql.indexOf(`CREATE OR REPLACE FUNCTION ${signaturePrefix}`);
  assert.notEqual(startIdx, -1, `Could not locate CREATE OR REPLACE FUNCTION ${signaturePrefix}`);

  const asMarker = sql.indexOf('AS $$', startIdx);
  assert.notEqual(asMarker, -1, `Could not locate AS $$ for ${signaturePrefix}`);

  const bodyStart = asMarker + 'AS $$'.length;
  const bodyEnd = sql.indexOf('$$;', bodyStart);
  assert.notEqual(bodyEnd, -1, `Could not locate closing $$; for ${signaturePrefix}`);

  return {
    full: sql.slice(startIdx, bodyEnd + '$$;'.length),
    header: sql.slice(startIdx, asMarker),
    prosrc: sql.slice(bodyStart, bodyEnd),
  };
}

function stripSqlComments(sql: string): string {
  // Remove block comments and single-line -- comments while preserving string literals
  let out = '';
  let i = 0;
  let inSingleQuote = false;
  while (i < sql.length) {
    const ch = sql[i];
    const next = sql[i + 1];
    if (inSingleQuote) {
      out += ch;
      if (ch === "'" && next === "'") {
        out += next;
        i += 2;
        continue;
      }
      if (ch === "'") {
        inSingleQuote = false;
      }
      i += 1;
      continue;
    }
    if (ch === "'") {
      inSingleQuote = true;
      out += ch;
      i += 1;
      continue;
    }
    if (ch === '-' && next === '-') {
      while (i < sql.length && sql[i] !== '\n') i += 1;
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < sql.length && !(sql[i] === '*' && sql[i + 1] === '/')) i += 1;
      i += 2;
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

function splitTopLevelStatements(sql: string): string[] {
  const cleaned = stripSqlComments(sql);
  const parts: string[] = [];
  let cur = '';
  let inSingleQuote = false;
  for (let i = 0; i < cleaned.length; i += 1) {
    const ch = cleaned[i];
    const next = cleaned[i + 1];
    if (inSingleQuote) {
      cur += ch;
      if (ch === "'" && next === "'") {
        cur += next;
        i += 1;
        continue;
      }
      if (ch === "'") inSingleQuote = false;
      continue;
    }
    if (ch === "'") {
      inSingleQuote = true;
      cur += ch;
      continue;
    }
    if (ch === ';') {
      const trimmed = cur.trim();
      if (trimmed) parts.push(trimmed);
      cur = '';
      continue;
    }
    cur += ch;
  }
  if (cur.trim()) parts.push(cur.trim());
  return parts;
}

const deleteBaseline = extractFunctionBlock(
  baseline20261218Sql,
  'public.admin_permanently_delete_website('
);
const deleteNew = extractFunctionBlock(
  migrationSql,
  'public.admin_permanently_delete_website('
);
const recordBaseline = extractFunctionBlock(
  baseline20261123Sql,
  'public.admin_record_website_storage_cleanup_result('
);
const recordNew = extractFunctionBlock(
  migrationSql,
  'public.admin_record_website_storage_cleanup_result('
);

describe('Finding 2 static verification — SHA-256 parity & byte-for-byte preservation', () => {
  it('matches exact baseline and new normalized prosrc SHA-256 hashes across all files', () => {
    const deleteBaselineSha = sha256Hex(normalizeProsrc(deleteBaseline.prosrc));
    const deleteNewSha = sha256Hex(normalizeProsrc(deleteNew.prosrc));
    const recordBaselineSha = sha256Hex(normalizeProsrc(recordBaseline.prosrc));
    const recordNewSha = sha256Hex(normalizeProsrc(recordNew.prosrc));

    assert.equal(deleteBaselineSha, EXPECTED_DELETE_BASELINE_SHA);
    assert.equal(deleteNewSha, EXPECTED_DELETE_NEW_SHA);
    assert.equal(recordBaselineSha, EXPECTED_RECORD_BASELINE_SHA);
    assert.equal(recordNewSha, EXPECTED_RECORD_NEW_SHA);

    // Preflight checks baseline hashes
    assert.ok(preflightSql.includes(EXPECTED_DELETE_BASELINE_SHA));
    assert.ok(preflightSql.includes(EXPECTED_RECORD_BASELINE_SHA));

    // Migration preflight + post_assert embed exact baseline & new hashes
    assert.ok(migrationSql.includes(EXPECTED_DELETE_BASELINE_SHA));
    assert.ok(migrationSql.includes(EXPECTED_RECORD_BASELINE_SHA));
    assert.ok(migrationSql.includes(EXPECTED_DELETE_NEW_SHA));
    assert.ok(migrationSql.includes(EXPECTED_RECORD_NEW_SHA));

    // Verify $preflight$ checks BOTH baseline function digests with identical UTF-8/LF/trim
    // normalization and raises before either CREATE OR REPLACE FUNCTION statement.
    const preflightStart = migrationSql.indexOf('DO $preflight$');
    const preflightEnd = migrationSql.indexOf('END $preflight$;', preflightStart);
    const firstCreateIdx = migrationSql.indexOf('CREATE OR REPLACE FUNCTION');
    assert.ok(preflightStart > 0 && preflightEnd > preflightStart);
    assert.ok(preflightEnd < firstCreateIdx, '$preflight$ must finish before CREATE OR REPLACE FUNCTION');
    const preflightBlock = migrationSql.slice(preflightStart, preflightEnd);
    const normExpr =
      "pg_catalog.btrim(\n    pg_catalog.replace(pg_catalog.replace(COALESCE(p.prosrc, ''), E'\\r\\n', E'\\n'), E'\\r', E'\\n'),\n    E' \\t\\r\\n'\n  )";
    const shaExpr =
      "v_sha256 := pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(v_norm_body, 'UTF8')), 'hex');";

    assert.ok(
      preflightBlock.includes(`c_expected_delete_sha CONSTANT TEXT := '${EXPECTED_DELETE_BASELINE_SHA}';`)
    );
    assert.ok(
      preflightBlock.includes(`c_expected_record_sha CONSTANT TEXT := '${EXPECTED_RECORD_BASELINE_SHA}';`)
    );
    assert.equal(preflightBlock.split(normExpr).length - 1, 2, '$preflight$ must normalize both function bodies identically');
    assert.equal(preflightBlock.split(shaExpr).length - 1, 2, '$preflight$ must hash both function bodies identically');
    assert.ok(preflightBlock.includes('WHERE p.oid = v_delete_oid;'));
    assert.ok(preflightBlock.includes('WHERE p.oid = v_record_oid;'));
    assert.ok(
      preflightBlock.includes(
        'IF v_sha256 <> c_expected_delete_sha THEN\n    RAISE EXCEPTION'
      )
    );
    assert.ok(
      preflightBlock.includes(
        'IF v_sha256 IS DISTINCT FROM c_expected_record_sha THEN\n    RAISE EXCEPTION'
      )
    );
    assert.ok(
      preflightBlock.includes("IF v_owner_col_type IS DISTINCT FROM 'uuid' THEN"),
      '$preflight$ must validate owner_user_id exists with type uuid'
    );
    assert.equal(
      preflightBlock.includes('must be NULLABLE'),
      false,
      '$preflight$ must NOT abort when staging currently has owner_user_id UUID NOT NULL'
    );

    // Verify safe schema change (DROP NOT NULL) runs strictly after $preflight$
    // and strictly before either CREATE OR REPLACE FUNCTION, and $post_assert$ verifies nullability.
    const beginIdx = migrationSql.indexOf('\nBEGIN;');
    const alterIdx = migrationSql.search(
      /ALTER TABLE public\.website_deletion_storage_cleanups\s+ALTER COLUMN owner_user_id DROP NOT NULL;/
    );
    const secondCreateIdx = migrationSql.indexOf(
      'CREATE OR REPLACE FUNCTION public.admin_record_website_storage_cleanup_result('
    );
    const ownerAlignIdx = migrationSql.indexOf('DO $owner_align$');
    const postAssertIdx = migrationSql.indexOf('DO $post_assert$');
    const postAssertEnd = migrationSql.indexOf('END $post_assert$;', postAssertIdx);
    const notifyIdx = migrationSql.indexOf("NOTIFY pgrst, 'reload schema';");
    const commitIdx = migrationSql.lastIndexOf('COMMIT;');

    assert.ok(beginIdx !== -1 && alterIdx !== -1 && secondCreateIdx !== -1);
    assert.ok(beginIdx < preflightStart, 'BEGIN must precede $preflight$');
    assert.ok(preflightEnd < alterIdx, '$preflight$ must precede DROP NOT NULL');
    assert.ok(alterIdx < firstCreateIdx, 'DROP NOT NULL must precede first CREATE OR REPLACE FUNCTION');
    assert.ok(firstCreateIdx < secondCreateIdx, 'admin_permanently_delete_website must precede record RPC');
    assert.ok(secondCreateIdx < ownerAlignIdx, 'second function must precede $owner_align$');
    assert.ok(ownerAlignIdx < postAssertIdx, '$owner_align$ must precede $post_assert$');
    assert.ok(postAssertEnd < notifyIdx && notifyIdx < commitIdx, '$post_assert$ < NOTIFY < COMMIT');

    const postAssertBlock = migrationSql.slice(postAssertIdx, postAssertEnd);
    assert.ok(
      postAssertBlock.includes(
        'public.website_deletion_storage_cleanups.owner_user_id must be nullable after DROP NOT NULL.'
      ),
      '$post_assert$ must verify owner_user_id is nullable after DROP NOT NULL'
    );

    // Post-verify checks new hashes + V5 nullability check
    assert.ok(postVerifySql.includes(EXPECTED_DELETE_NEW_SHA));
    assert.ok(postVerifySql.includes(EXPECTED_RECORD_NEW_SHA));
    assert.ok(postVerifySql.includes('-- V5: Verify public.website_deletion_storage_cleanups.owner_user_id is now UUID nullable'));

    // Rollback note documents all 4 hashes
    for (const h of [
      EXPECTED_DELETE_BASELINE_SHA,
      EXPECTED_DELETE_NEW_SHA,
      EXPECTED_RECORD_BASELINE_SHA,
      EXPECTED_RECORD_NEW_SHA,
    ]) {
      assert.ok(rollbackNote.includes(h), `Rollback note missing SHA-256 ${h}`);
    }
  });

  it('preserves the entire owner_user_id IS NOT NULL branch and surrounding body byte-for-byte vs 20261218', () => {
    const spliceAnchor =
      '      END IF;\n    END IF;\n\n    RETURN jsonb_build_object(\n      \'success\', true,\n      \'code\', \'DELETED\',';
    const newSpliceAnchor =
      '      END IF;\n    ELSIF v_manual_review_required OR pg_catalog.jsonb_array_length(v_cleanup_object_paths) > 0 THEN';
    const tailAnchor =
      '\n    END IF;\n\n    RETURN jsonb_build_object(\n      \'success\', true,\n      \'code\', \'DELETED\',';

    const oldNorm = normalizeProsrc(deleteBaseline.prosrc);
    const newNorm = normalizeProsrc(deleteNew.prosrc);

    const oldSpliceIdx = oldNorm.indexOf(spliceAnchor);
    const newSpliceIdx = newNorm.indexOf(newSpliceAnchor);
    assert.notEqual(oldSpliceIdx, -1, 'Baseline splice anchor not found');
    assert.notEqual(newSpliceIdx, -1, 'New ELSIF splice anchor not found');

    // Everything BEFORE the ELSIF (including the entire IF v_site.user_id IS NOT NULL branch) is byte-for-byte identical
    const oldPrefix = oldNorm.slice(0, oldSpliceIdx + '      END IF;'.length);
    const newPrefix = newNorm.slice(0, newSpliceIdx + '      END IF;'.length);
    assert.equal(
      newPrefix,
      oldPrefix,
      'Code before ownerless ELSIF must match 20261218 byte-for-byte'
    );

    // Everything AFTER the ELSIF END IF; is byte-for-byte identical
    const oldTailIdx = oldNorm.indexOf(tailAnchor, oldSpliceIdx);
    const newTailIdx = newNorm.indexOf(tailAnchor, newSpliceIdx);
    assert.notEqual(oldTailIdx, -1, 'Baseline tail anchor not found');
    assert.notEqual(newTailIdx, -1, 'New tail anchor not found');
    assert.equal(
      newNorm.slice(newTailIdx),
      oldNorm.slice(oldTailIdx),
      'Code after ownerless ELSIF must match 20261218 byte-for-byte'
    );

    // Sanity check key Scenario 5 owned-branch markers exist verbatim
    assert.ok(newPrefix.includes('IF v_site.user_id IS NOT NULL THEN'));
    assert.ok(newPrefix.includes("'storage_path:'"));
    assert.ok(newPrefix.includes("'/general/'"));
    assert.ok(newPrefix.includes("'referenced_aborted'"));
  });
});

describe('Finding 2 static verification — 6 required scenarios', () => {
  const newDeleteLower = collapseLower(deleteNew.prosrc);
  const newRecordLower = collapseLower(recordNew.prosrc);

  const elsifStart = deleteNew.prosrc.indexOf(
    'ELSIF v_manual_review_required OR pg_catalog.jsonb_array_length(v_cleanup_object_paths) > 0 THEN'
  );
  const elsifEnd = deleteNew.prosrc.indexOf(
    '\n    END IF;\n\n    RETURN jsonb_build_object(',
    elsifStart
  );
  const ownerlessBranch = deleteNew.prosrc.slice(elsifStart, elsifEnd);
  const ownerlessBranchLower = collapseLower(ownerlessBranch);

  it('Scenario 1: ownerless website with manual-review paths persists durable manual_review_required job with zero reservations', () => {
    assert.ok(elsifStart > 0 && elsifEnd > elsifStart);

    // Merges any candidate path into manual_review_paths and clears cleanup_object_paths
    assert.ok(
      ownerlessBranchLower.includes('select distinct pg_catalog.btrim(x) as mp'),
      'Ownerless branch must deduplicate merged manual review paths in a subquery'
    );
    assert.ok(ownerlessBranch.includes("v_cleanup_object_paths := '[]'::jsonb;"));
    assert.ok(ownerlessBranch.includes("v_scope_prefixes := '[]'::jsonb;"));
    assert.ok(ownerlessBranch.includes('v_manual_review_required := true;'));
    assert.ok(ownerlessBranch.includes("v_initial_cleanup_status := 'manual_review_required';"));

    // Exact INSERT column values for fail-closed ownerless row
    assert.match(ownerlessBranch, /INSERT INTO public\.website_deletion_storage_cleanups/);
    assert.ok(ownerlessBranch.includes('owner_user_id,'));
    assert.ok(ownerlessBranch.includes('deleted_store_id,'));
    assert.ok(ownerlessBranch.includes('preserved_store_id,'));
    assert.ok(ownerlessBranch.includes('store_preserved,'));
    assert.ok(ownerlessBranch.includes('cleanup_scope_prefixes,'));
    assert.ok(ownerlessBranch.includes('cleanup_object_paths,'));
    assert.ok(ownerlessBranch.includes('manual_review_paths,'));
    assert.ok(ownerlessBranch.includes('manual_review_required,'));
    assert.ok(ownerlessBranch.includes('cleanup_status'));
    assert.match(
      ownerlessBranch,
      /VALUES\s*\(\s*p_website_id,\s*v_audit_id,\s*p_admin_id,\s*NULL,\s*NULL,\s*v_locked_store_id,\s*v_is_shared_store,\s*true,[\s\S]*?'(\[\])'::jsonb,\s*'(\[\])'::jsonb,\s*v_preserved_reference_paths,\s*v_manual_review_paths,\s*true,[\s\S]*?'manual_review_required'\s*\)/
    );

    // Strictly ZERO writes to storage_deletion_reservations in ownerless branch
    assert.equal(
      /storage_deletion_reservations/i.test(stripSqlComments(ownerlessBranch)),
      false,
      'Ownerless branch must NEVER touch storage_deletion_reservations'
    );
  });

  it('Scenario 2: ownerless website with no storage paths skips empty job creation (documented trade-off)', () => {
    assert.ok(
      ownerlessBranchLower.startsWith(
        'elsif v_manual_review_required or pg_catalog.jsonb_array_length(v_cleanup_object_paths) > 0 then'
      )
    );
    assert.match(rollbackNote, /Ownerless website with zero storage paths/i);
    assert.match(rollbackNote, /CLEANUP_JOB_NOT_FOUND/);
  });

  it('Scenario 3: ownerless website with linked store preserves store via ownership_mismatch and routes image to manual review', () => {
    assert.ok(newDeleteLower.includes('ownership_mismatch'));
    assert.ok(newDeleteLower.includes('v_exclusive_store_id := null;'));
    assert.ok(newDeleteLower.includes('v_store_preserved := true;'));
    // In ownerless branch, store is forced preserved and deleted_store_id is NULL
    assert.ok(ownerlessBranch.includes('v_locked_store_id'));
    assert.ok(ownerlessBranch.includes("v_scope_prefixes := '[]'::jsonb;"));
  });

  it('Scenario 4: ownerless website with ambiguous store_id IS NULL linked products fails closed with AMBIGUOUS_NULL_STORE_PRODUCTS', () => {
    assert.ok(newDeleteLower.includes('ambiguous_null_store_products'));
    assert.ok(newDeleteLower.includes('v_site.user_id is null'));
  });

  it('Scenario 5: normal owned website path & admin_record_website_storage_cleanup_result guards stay intact', () => {
    // admin_permanently_delete_website owned branch preserves /general/, storage_path locks, and referenced_aborted
    assert.ok(newDeleteLower.includes('if v_site.user_id is not null then'));
    assert.ok(newDeleteLower.includes("'/general/'"));
    assert.ok(newDeleteLower.includes("'storage_path:'"));
    assert.ok(newDeleteLower.includes("'referenced_aborted'"));

    // admin_record_website_storage_cleanup_result preserves manual_review_paths on initial recording & ownerless jobs
    assert.ok(
      newRecordLower.includes(
        'if v_existing.owner_user_id is null or coalesce(v_existing.attempt_count, 0) = 0 then'
      )
    );
    assert.ok(
      newRecordLower.includes('select distinct pg_catalog.btrim(x) as mp'),
      'Record function must union and deduplicate manual_review_paths in a subquery'
    );
    assert.ok(
      newRecordLower.includes(
        "when v_existing.owner_user_id is null and v_next_manual_required then 'manual_review_required'"
      )
    );
    assert.ok(
      newRecordLower.includes(
        'if v_added_deleted_count > 0 and v_existing.owner_user_id is not null then'
      )
    );
  });

  it('Scenario 6: retry API returns STORAGE_CLEANUP_MANUAL_REVIEW_REQUIRED with zero deletions for ownerless manual-review jobs', () => {
    const guardStart = apiActionTs.indexOf('if (!jobOwnerId) {');
    assert.notEqual(guardStart, -1, 'Could not find !jobOwnerId guard in api/admin-website-action.ts');
    const guardBlock = apiActionTs.slice(guardStart, guardStart + 1600);

    // Must return 200 STORAGE_CLEANUP_MANUAL_REVIEW_REQUIRED when no pending objects and manual paths exist
    assert.ok(guardBlock.includes("if (!hasPendingObjects && existingManualPaths.length > 0)"));
    assert.ok(guardBlock.includes("sendJson(res, 200, {") || guardBlock.includes("statusCode: 200,"));
    assert.ok(guardBlock.includes("code: 'STORAGE_CLEANUP_MANUAL_REVIEW_REQUIRED'"));
    assert.ok(guardBlock.includes("cleanupStatus: 'manual_review_required'"));
    assert.ok(guardBlock.includes('deletedStorageObjects: 0'));
    assert.ok(guardBlock.includes('manualReviewRequired: true'));
    assert.ok(guardBlock.includes('manualReviewAssetPaths: existingManualPaths'));

    // Must fail closed with 409 AMBIGUOUS_CLEANUP_SCOPE otherwise
    assert.ok(guardBlock.includes('sendJson(res, 409, {') || guardBlock.includes('statusCode: 409,'));
    assert.ok(guardBlock.includes("code: 'AMBIGUOUS_CLEANUP_SCOPE'"));

    // Must NOT invoke any Storage DELETE inside the !jobOwnerId branch
    assert.equal(/\/storage\/v1\/object/i.test(guardBlock), false);
    assert.equal(/method:\s*['"]DELETE['"]/i.test(guardBlock), false);
  });
});

describe('Finding 2 static verification — SQL hygiene, ACLs, and read-only guarantees', () => {
  it('enforces SECURITY INVOKER, pinned search_path, owner alignment, and strict service_role ACLs', () => {
    assert.match(deleteNew.header, /VOLATILE/);
    for (const fn of [deleteNew, recordNew]) {
      assert.match(fn.header, /LANGUAGE plpgsql/);
      assert.equal(/\b(IMMUTABLE|STABLE)\b/i.test(fn.header), false);
      assert.match(fn.header, /SECURITY INVOKER/);
      assert.match(fn.header, /RETURNS JSONB/);
      assert.match(fn.header, /SET search_path = pg_catalog, public, pg_temp/);
      assert.equal(/SECURITY DEFINER/i.test(fn.header), false);
    }

    assert.match(migrationSql, /ALTER FUNCTION %s OWNER TO %I/);
    assert.match(
      migrationSql,
      /REVOKE ALL ON FUNCTION public\.admin_permanently_delete_website\(UUID, UUID, TEXT, TEXT\) FROM PUBLIC;/
    );
    assert.match(
      migrationSql,
      /REVOKE ALL ON FUNCTION public\.admin_permanently_delete_website\(UUID, UUID, TEXT, TEXT\) FROM anon, authenticated;/
    );
    assert.match(
      migrationSql,
      /GRANT EXECUTE ON FUNCTION public\.admin_permanently_delete_website\(UUID, UUID, TEXT, TEXT\) TO service_role;/
    );
    assert.match(
      migrationSql,
      /REVOKE ALL ON FUNCTION public\.admin_record_website_storage_cleanup_result\(UUID, UUID, TEXT, INTEGER, JSONB, TEXT, JSONB, JSONB, UUID\) FROM PUBLIC;/
    );
    assert.match(
      migrationSql,
      /REVOKE ALL ON FUNCTION public\.admin_record_website_storage_cleanup_result\(UUID, UUID, TEXT, INTEGER, JSONB, TEXT, JSONB, JSONB, UUID\) FROM anon, authenticated;/
    );
    assert.match(
      migrationSql,
      /GRANT EXECUTE ON FUNCTION public\.admin_record_website_storage_cleanup_result\(UUID, UUID, TEXT, INTEGER, JSONB, TEXT, JSONB, JSONB, UUID\) TO service_role;/
    );
    assert.match(migrationSql, /NOTIFY pgrst, 'reload schema';/);

    // Exactly one transaction wrapper
    const cleanedMigration = stripSqlComments(migrationSql);
    assert.equal((cleanedMigration.match(/^BEGIN;$/gm) || []).length, 1);
    assert.equal((cleanedMigration.match(/^COMMIT;$/gm) || []).length, 1);

    // Balanced dollar quotes for $$ blocks and named tags
    assert.equal((migrationSql.match(/\$preflight\$/g) || []).length, 2);
    assert.equal((migrationSql.match(/\$owner_align\$/g) || []).length, 2);
    assert.equal((migrationSql.match(/\$post_assert\$/g) || []).length, 2);
  });

  it('has zero PostgreSQL 42P10 aggregate DISTINCT + ORDER BY COLLATE hazards in all new SQL files', () => {
    for (const [name, sql] of [
      ['migration', migrationSql],
      ['preflight', preflightSql],
      ['post_verify', postVerifySql],
    ] as const) {
      const cleaned = stripSqlComments(sql);
      assert.equal(
        /\b(?:array_agg|string_agg|jsonb_agg)\s*\(\s*DISTINCT\b[^)]*ORDER\s+BY[^)]*COLLATE\b/i.test(
          cleaned
        ),
        false,
        `${name} contains a 42P10-unsafe DISTINCT ... ORDER BY ... COLLATE aggregate`
      );
    }
  });

  it('keeps preflight and post-verify SQL strictly read-only (SELECT/WITH only)', () => {
    const forbiddenKeyword =
      /\b(INSERT|UPDATE|DELETE|TRUNCATE|CREATE|ALTER|DROP|GRANT|REVOKE|COMMENT|DO|CALL|COPY|SET|RESET|NOTIFY|LISTEN|VACUUM|ANALYZE|REINDEX|CLUSTER|LOCK|BEGIN|COMMIT|ROLLBACK|admin_permanently_delete_website\s*\(|admin_record_website_storage_cleanup_result\s*\()\b/i;

    for (const [name, sql] of [
      ['preflight', preflightSql],
      ['post_verify', postVerifySql],
    ] as const) {
      const stmts = splitTopLevelStatements(sql);
      assert.ok(stmts.length >= 4, `${name} should contain multiple read-only statements`);

      for (let idx = 0; idx < stmts.length; idx += 1) {
        const stmt = stmts[idx];
        assert.match(
          stmt,
          /^(SELECT|WITH)\b/i,
          `${name} statement #${idx + 1} must start with SELECT or WITH`
        );
        // Strip single-quoted string literals before checking for forbidden DDL/DML keywords
        const withoutStrings = stmt.replace(/'(?:''|[^'])*'/g, "''");
        assert.equal(
          forbiddenKeyword.test(withoutStrings),
          false,
          `${name} statement #${idx + 1} contains forbidden non-read-only keyword`
        );
      }
    }
  });

  it('verifies post_verify V2 strpos literal markers genuinely match both new normalized function bodies', () => {
    const deleteBodyLower = collapseLower(deleteNew.prosrc);
    const recordBodyLower = collapseLower(recordNew.prosrc);

    const v2Start = postVerifySql.indexOf('-- V2:');
    const v3Start = postVerifySql.indexOf('-- V3:');
    assert.ok(v2Start !== -1 && v3Start > v2Start);
    const v2Block = postVerifySql.slice(v2Start, v3Start);

    const whenDelete = v2Block.slice(
      v2Block.indexOf("WHEN proname = 'admin_permanently_delete_website'"),
      v2Block.indexOf("WHEN proname = 'admin_record_website_storage_cleanup_result'")
    );
    const whenRecord = v2Block.slice(
      v2Block.indexOf("WHEN proname = 'admin_record_website_storage_cleanup_result'")
    );

    const extractMarkers = (chunk: string): string[] => {
      const re = /pg_catalog\.strpos\(body_lower,\s*'((?:''|[^'])*)'\)/g;
      const out: string[] = [];
      let m: RegExpExecArray | null;
      while ((m = re.exec(chunk)) !== null) {
        out.push(m[1].replace(/''/g, "'"));
      }
      return out;
    };

    const deleteMarkers = extractMarkers(whenDelete);
    const recordMarkers = extractMarkers(whenRecord);

    assert.ok(deleteMarkers.length >= 6);
    assert.ok(recordMarkers.length >= 3);

    for (const marker of deleteMarkers) {
      assert.ok(
        deleteBodyLower.includes(marker),
        `post_verify delete marker not found in new prosrc: ${marker}`
      );
    }
    for (const marker of recordMarkers) {
      assert.ok(
        recordBodyLower.includes(marker),
        `post_verify record marker not found in new prosrc: ${marker}`
      );
    }
  });

  it('never targets production Supabase project rqmgnewipgqgmvzpbrfn in SQL code', () => {
    for (const [name, sql] of [
      ['migration', migrationSql],
      ['preflight', preflightSql],
      ['post_verify', postVerifySql],
    ] as const) {
      assert.equal(
        stripSqlComments(sql).includes('rqmgnewipgqgmvzpbrfn'),
        false,
        `${name} references production project ref outside comments`
      );
    }
  });
});

describe('Finding 2 continuation — ownerless zero-path recording skip & UI feedback', () => {
  const cleanZeroPathParams = {
    storageCleanupJobId: null as unknown,
    rpcOwnerUserId: null as unknown,
    hasValidOwnerUid: false,
    hasValidWebsiteMatch: true,
    hasValidIsSharedFlag: true,
    hasValidDeletedStoreId: true,
    hasInconsistentSharedState: false,
    hasMismatchedDeletedStoreId: false,
    siblingLookupFailed: false,
    rpcManualReviewRequired: false,
    manualReviewRequired: false,
    rpcCleanupObjectPathsRaw: [] as unknown,
    rpcManualReviewPathsRaw: [] as unknown,
    manualReviewAssetPaths: [] as string[],
    preRpcWebsiteScopedPathCount: 0,
    preRpcWebsiteUncertainPathCount: 0,
    deletedCount: 0,
    failedPathCount: 0,
    abortedPathCount: 0,
    unverifiedPathCount: 0,
  };

  it('skips admin_record_website_storage_cleanup_result for legitimate ownerless zero-path delete', () => {
    assert.equal(shouldSkipZeroPathCleanupRecording(cleanZeroPathParams), true);
  });

  it('never skips recording when any safety, ownership, job-ID, path, or failure invariant is not clean', () => {
    const cases: Array<[string, Partial<typeof cleanZeroPathParams>]> = [
      ['non-null job id', { storageCleanupJobId: '33333333-3333-4333-8333-333333333333' }],
      ['undefined job id (legacy RPC)', { storageCleanupJobId: undefined }],
      ['owned website rpcOwnerUserId', { rpcOwnerUserId: '44444444-4444-4444-8444-444444444444' }],
      ['hasValidOwnerUid true', { hasValidOwnerUid: true }],
      ['invalid website match', { hasValidWebsiteMatch: false }],
      ['invalid isShared flag', { hasValidIsSharedFlag: false }],
      ['invalid deletedStoreId', { hasValidDeletedStoreId: false }],
      ['inconsistent shared state', { hasInconsistentSharedState: true }],
      ['mismatched deletedStoreId', { hasMismatchedDeletedStoreId: true }],
      ['sibling lookup failed', { siblingLookupFailed: true }],
      ['rpcManualReviewRequired true', { rpcManualReviewRequired: true }],
      ['manualReviewRequired true', { manualReviewRequired: true }],
      ['non-empty rpcCleanupObjectPaths', { rpcCleanupObjectPathsRaw: ['a/b.png'] }],
      ['non-array rpcCleanupObjectPaths', { rpcCleanupObjectPathsRaw: null }],
      ['non-empty rpcManualReviewPaths', { rpcManualReviewPathsRaw: ['a/b.png'] }],
      ['non-array rpcManualReviewPaths', { rpcManualReviewPathsRaw: undefined }],
      ['non-empty manualReviewAssetPaths', { manualReviewAssetPaths: ['a/b.png'] }],
      ['pre-RPC scoped paths exist', { preRpcWebsiteScopedPathCount: 1 }],
      ['pre-RPC uncertain paths exist', { preRpcWebsiteUncertainPathCount: 1 }],
      ['deletedCount > 0', { deletedCount: 1 }],
      ['failedPathCount > 0', { failedPathCount: 1 }],
      ['abortedPathCount > 0', { abortedPathCount: 1 }],
      ['unverifiedPathCount > 0', { unverifiedPathCount: 1 }],
    ];

    for (const [label, override] of cases) {
      assert.equal(
        shouldSkipZeroPathCleanupRecording({ ...cleanZeroPathParams, ...override }),
        false,
        `Expected shouldSkipZeroPathCleanupRecording=false for case: ${label}`
      );
    }
  });

  it('wires fail-closed rpcManualReviewRequired check before recordStorageCleanupResultBestEffort in API handler', () => {
    assert.ok(apiActionTs.includes('const skipZeroPathRecording = shouldSkipZeroPathCleanupRecording({'));
    assert.ok(apiActionTs.includes('rpcManualReviewRequired: rpcResult.manualReviewRequired !== false,'));
    assert.ok(apiActionTs.includes('if (skipZeroPathRecording) {'));
    assert.ok(apiActionTs.includes("storageCleanupStatus: 'skipped',"));
    assert.ok(apiActionTs.includes('manualReviewRequired: false,'));
  });

  it('surfaces clean success/info feedback without retry for zero-path ownerless delete while keeping real warnings intact', () => {
    const cleanResult = {
      success: true,
      code: 'DELETED',
      message: 'Website deleted.',
      deletedStorageObjects: 0,
      storageCleanupStatus: 'skipped',
      storageCleanupSkipped: true,
      manualReviewRequired: false,
      manualReviewAssetPaths: [],
    };
    assert.equal(getDeleteWebsiteToastVariant(cleanResult), 'info');
    const cleanFeedback = buildWebsiteDeleteWorkflowFeedback({
      websiteId: '11111111-1111-4111-8111-111111111111',
      businessName: 'Ownerless Site',
      fullDomainUrl: 'ownerless.amaas.xyz',
      res: cleanResult,
    });
    assert.equal(cleanFeedback.tone, 'success');
    assert.equal(cleanFeedback.canRetryStorageCleanup, false);
    assert.match(cleanFeedback.detail, /no cleanup job record was required/i);

    // Real skipped delete with warning still warns and offers retry
    const realSkipped = {
      ...cleanResult,
      storageCleanupWarning: 'Storage cleanup skipped because sibling lookup failed.',
    };
    assert.equal(getDeleteWebsiteToastVariant(realSkipped), 'warning');
    const realSkippedFeedback = buildWebsiteDeleteWorkflowFeedback({
      websiteId: '11111111-1111-4111-8111-111111111111',
      businessName: 'Warn Site',
      fullDomainUrl: 'warn.amaas.xyz',
      res: realSkipped,
    });
    assert.equal(realSkippedFeedback.tone, 'warning');
    assert.equal(realSkippedFeedback.canRetryStorageCleanup, true);
  });
});

describe('Finding 2 continuation — versioned read-only audit v3 integrity', () => {
  const V2_AUDIT_PATH = path.join(
    ROOT,
    'proposed_migrations/20261219_website_deletion_safety_staging_audit_final_v2.sql'
  );
  const V3_AUDIT_PATH = path.join(
    ROOT,
    'proposed_migrations/20261219_website_deletion_safety_staging_audit_final_v3.sql'
  );
  const v2Sql = fs.readFileSync(V2_AUDIT_PATH, 'utf8');
  const v3Sql = fs.readFileSync(V3_AUDIT_PATH, 'utf8');

  function pgToJsRegex(pgRe: string, flags = ''): RegExp {
    return new RegExp(
      pgRe.replace(/\\m/g, '\\b').replace(/\\M/g, '\\b').replace(/''/g, "'"),
      flags
    );
  }

  function cleanLower(raw: string): string {
    return raw
      .replace(/(?:\/\*[^*]*\*+(?:[^/*][^*]*\*+)*\/|--[^\r\n]*)/g, ' ')
      .replace(/\s+/g, ' ')
      .toLowerCase();
  }

  it('preserves v2 audit unchanged and creates strictly read-only 9-statement v3 audit', () => {
    assert.equal(
      sha256Hex(v2Sql),
      'f8dfd67fd12cb8e69ae4bd1e41c381ca16228bf9627a4c129e2896b5abac249a',
      'v2 audit file must remain unchanged'
    );

    const stmts = splitTopLevelStatements(v3Sql);
    assert.equal(stmts.length, 9, 'v3 audit must contain exactly 9 SQL statements');

    const forbiddenKeyword =
      /\b(INSERT|UPDATE|DELETE|TRUNCATE|CREATE|ALTER|DROP|GRANT|REVOKE|COMMENT|DO|CALL|COPY|SET|RESET|NOTIFY|LISTEN|VACUUM|ANALYZE|REINDEX|CLUSTER|LOCK|BEGIN|COMMIT|ROLLBACK|admin_permanently_delete_website\s*\(|admin_record_website_storage_cleanup_result\s*\()\b/i;

    for (let idx = 0; idx < stmts.length; idx += 1) {
      assert.match(stmts[idx], /^(SELECT|WITH)\b/i, `v3 statement #${idx + 1} must be SELECT/WITH`);
      const withoutStrings = stmts[idx].replace(/'(?:''|[^'])*'/g, "''");
      assert.equal(
        forbiddenKeyword.test(withoutStrings),
        false,
        `v3 statement #${idx + 1} must be strictly read-only`
      );
    }

    assert.equal(
      stripSqlComments(v3Sql).includes('rqmgnewipgqgmvzpbrfn'),
      false,
      'v3 audit must not reference production project ref outside comments'
    );
    assert.equal(/\\b/.test(v3Sql), false, 'v3 audit must not contain PostgreSQL backspace \\b regex escape');
    assert.equal(
      /\b(?:array_agg|string_agg|jsonb_agg)\s*\(\s*DISTINCT\b[^)]*ORDER\s+BY[^)]*COLLATE\b/i.test(
        stripSqlComments(v3Sql)
      ),
      false,
      'v3 audit must remain free of PostgreSQL 42P10 DISTINCT+ORDER BY COLLATE hazards'
    );
  });

  it('targets new Finding 2 digests, classifies old digests as superseded, and expects 32 distinct checks', () => {
    assert.ok(v3Sql.includes(EXPECTED_DELETE_NEW_SHA));
    assert.ok(v3Sql.includes(EXPECTED_RECORD_NEW_SHA));
    assert.ok(v3Sql.includes(`WHEN '${EXPECTED_DELETE_BASELINE_SHA}' THEN 'SUPERSEDED_RECONCILED_20261218'`));
    assert.ok(v3Sql.includes(`WHEN '${EXPECTED_RECORD_BASELINE_SHA}' THEN 'SUPERSEDED_20261123'`));
    assert.ok(v3Sql.includes('EXACT_FINDING2_20261219'));
    assert.ok(v3Sql.includes('total=32, distinct_ids=32, null_ids=0, bad_status=0, PASS=32'));
    assert.ok(v3Sql.includes(`AND e.perm_sha256 = '${EXPECTED_DELETE_NEW_SHA}'`));
    assert.ok(v3Sql.includes(`AND e.rec_sha256 = '${EXPECTED_RECORD_NEW_SHA}'`));
    assert.ok(v3Sql.includes('AND e2.ok_ownerless_persistence IS TRUE'));
    assert.ok(v3Sql.includes('AND e2.ok_record_fn_hardened IS TRUE'));
    assert.ok(v3Sql.includes('AND e2.ok_rec_acl IS TRUE'));

    const q9 = v3Sql.slice(v3Sql.indexOf('-- QUERY 9:'));
    for (const id of [
      'A01', 'A02', 'A03', 'A04', 'A05', 'A06', 'A07', 'A08', 'A09', 'A10',
      'A11', 'A12', 'A13', 'A14', 'A15', 'A16', 'A17',
      'B01', 'B02', 'B03',
      'C01', 'C02', 'C03',
      'D01', 'D02', 'D03',
      'E01', 'E02', 'E03', 'E04',
      'F01', 'F02',
      'Z01', 'Z99',
    ]) {
      assert.ok(q9.includes(`'${id}'`), `v3 Query 9 missing check ID ${id}`);
    }
  });

  it('matches actual Finding 2 migration function bodies on v3 ownerless, gate, scope, and record RPC checks', () => {
    const delLower = cleanLower(deleteNew.prosrc);
    const recLower = cleanLower(recordNew.prosrc);
    const q9 = v3Sql.slice(v3Sql.indexOf('-- QUERY 9:'));

    const gateMatch = q9.match(/\(m\.perm_lower ~ '((?:[^']|'')*)'\) AS has_anchored_cleanup_gate,/);
    assert.ok(gateMatch && pgToJsRegex(gateMatch[1]).test(delLower));

    const ownMatch = q9.match(/\(m\.perm_lower ~ '((?:[^']|'')*)'\)\s+AND NOT EXISTS/);
    assert.ok(ownMatch && pgToJsRegex(ownMatch[1]).test(delLower));

    const obrAnchor = q9.indexOf('AS obr');
    const obrSlice = q9.slice(obrAnchor - 400, obrAnchor + 10);
    const obrMatch = obrSlice.match(/m\.perm_lower,\s*'((?:[^']|'')*)',\s*'g'/);
    assert.ok(obrMatch);
    const obrHits = [...delLower.matchAll(pgToJsRegex(obrMatch[1], 'g'))];
    assert.equal(obrHits.length, 1);
    assert.equal(/storage_deletion_reservations/.test(obrHits[0][1]), false);

    assert.equal((delLower.match(/\binsert\s+into\s+public\.website_deletion_storage_cleanups\b/g) || []).length, 2);
    assert.equal((delLower.match(/\binsert\s+into\s+public\.storage_deletion_reservations\b/g) || []).length, 1);

    for (const lit of [
      'v_existing.owner_user_id is null or coalesce(v_existing.attempt_count, 0) = 0',
      'select distinct pg_catalog.btrim(x) as mp',
      "when v_existing.owner_user_id is null and v_next_manual_required then 'manual_review_required'",
      'if v_added_deleted_count > 0 and v_existing.owner_user_id is not null then',
    ]) {
      assert.ok(recLower.includes(lit), `Record RPC body missing v3 marker: ${lit}`);
    }
  });
});
