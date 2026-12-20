# Rollback & Design Note — Finding 2 (`owner_user_id IS NULL` Cleanup Persistence)

- **Migration**: `proposed_migrations/20261219_fix_ownerless_cleanup_job_persistence.sql`
- **Preflight (read-only)**: `proposed_migrations/20261219_fix_ownerless_cleanup_job_persistence_preflight.sql`
- **Post-verify (read-only)**: `proposed_migrations/20261219_fix_ownerless_cleanup_job_persistence_post_verify.sql`
- **Target environment**: STAGING ONLY (`umiheyukaddfaupsyooh`). Do **not** execute against production (`rqmgnewipgqgmvzpbrfn`) without separate approval and audit.
- **Status**: Drafted only — **not executed**, **not applied to staging**, **not verified on a live database**.

## SHA-256 Digest Summary (Normalized `prosrc`, UTF-8, LF, trimmed)

| Function | Baseline SHA-256 | New SHA-256 |
|----------|------------------|-------------|
| `public.admin_permanently_delete_website(uuid, uuid, text, text)` | `2ca3ddf18137e2948aafdd52d999f003c45c8ad31af6422894db6bc4858b0220` (`20261218`) | `622dc12707f4adc0c4e78f0ba7e80730b92719dd5dcba31b406757fdbca1a0d6` |
| `public.admin_record_website_storage_cleanup_result(uuid, uuid, text, integer, jsonb, text, jsonb, jsonb, uuid)` | `5f13165e5f54d497584c7eb14b0fe596cf7c0ecca8680380efc773cd6feacb04` (`20261123`) | `2823d7c8574176bf4ca40ce17617965694d87b620652342130cd74c423fc98d9` |

## Design Summary

1. **Exact preservation of owned-website path**: The entire `IF v_site.user_id IS NOT NULL THEN ...` branch (including `/general/` eligibility, ordered `storage_path:` advisory locks, `v_scope_prefixes`, and the 3-state `referenced_aborted` reservation upsert) is copied byte-for-byte from `proposed_migrations/20261218_reconcile_admin_permanently_delete_website.sql`.
2. **Ownerless fail-closed persistence**: Added a separate `ELSIF v_manual_review_required OR pg_catalog.jsonb_array_length(v_cleanup_object_paths) > 0 THEN` branch that:
   - Merges any candidate path into `v_manual_review_paths` and clears `v_cleanup_object_paths` to `[]`.
   - Sets `v_scope_prefixes = []`, `owner_user_id = NULL`, `deleted_store_id = NULL`, `preserved_store_id = v_locked_store_id`, `store_preserved = true`, `manual_review_required = true`, `cleanup_status = 'manual_review_required'`.
   - Inserts **zero** rows into `public.storage_deletion_reservations`.
3. **Protection against erasing `manual_review_paths`**: `admin_record_website_storage_cleanup_result` unions existing and incoming `manual_review_paths` whenever `v_existing.owner_user_id IS NULL` OR `COALESCE(v_existing.attempt_count, 0) = 0`, refuses to transition ownerless manual-review jobs to `'completed'`/`'skipped'`, and skips setting `storage_deletion_reservations.status = 'deleted'` when `v_existing.owner_user_id IS NULL`.
4. **Minimal schema change (`DROP NOT NULL`)**: Staging currently defines `public.website_deletion_storage_cleanups.owner_user_id` as `UUID NOT NULL`. The migration validates column existence/type (`uuid`) and executes the safe, idempotent, metadata-only `ALTER TABLE public.website_deletion_storage_cleanups ALTER COLUMN owner_user_id DROP NOT NULL;` before either `CREATE OR REPLACE FUNCTION` statement, then asserts nullability in `$post_assert$`. No other column, constraint, RLS policy, trigger, or legacy RPC is changed; existing `SECURITY INVOKER` + pinned `search_path = pg_catalog, public, pg_temp` + strict `service_role`-only EXECUTE ACLs are preserved.

## Intentional Non-Changes & Known Trade-Offs

- **Ownerless website with zero storage paths**: Intentionally does **not** create an empty `'manual_review_required'` row in `website_deletion_storage_cleanups`. Consequently, the post-delete `recordStorageCleanupResultBestEffort()` call in `api/admin-website-action.ts` still receives `CLEANUP_JOB_NOT_FOUND` (surfaced cleanly as a Finding 3 warning) unless a future API change skips recording when `storageCleanupJobId === null` and `manualReviewRequired === false`.
- **Staging security audit**: `proposed_migrations/20261219_website_deletion_safety_staging_audit_final_v2.sql` expects baseline SHA-256 `2ca3ddf1...` and the exact `IF v_site.user_id IS NOT NULL THEN ... END IF;` anchor. It was **not** modified. After applying this migration on staging, create a new versioned read-only audit file targeting `622dc127...` and `2823d7c8...` rather than overwriting `20261219_v2`.
- **Finding 1 (reservation expiry/token fencing)** and **Finding 3 (cleanup recording failure handling)** are untouched.

## Safe Rollback Procedure (DO NOT EXECUTE AUTOMATICALLY)

Rollback restores **only** the two function definitions inside a single transaction while **keeping all persisted rows** in `public.website_deletion_storage_cleanups` intact (do **not** delete or truncate ownerless manual-review jobs — they are the sole durable record of unverified Storage paths).

1. Confirm staging target (`umiheyukaddfaupsyooh`) and verify no active deletion requests are running.
2. In a single transaction (`BEGIN; ... COMMIT;`):
   - Re-apply `CREATE OR REPLACE FUNCTION public.admin_permanently_delete_website(uuid, uuid, text, text)` from `proposed_migrations/20261218_reconcile_admin_permanently_delete_website.sql` (restores SHA-256 `2ca3ddf18137e2948aafdd52d999f003c45c8ad31af6422894db6bc4858b0220`).
   - Re-apply `CREATE OR REPLACE FUNCTION public.admin_record_website_storage_cleanup_result(...)` from `proposed_migrations/20261123_admin_permanent_website_deletion.sql` (restores SHA-256 `5f13165e5f54d497584c7eb14b0fe596cf7c0ecca8680380efc773cd6feacb04`).
   - Re-align ownership to the `public.payment_requests` owner and re-apply `REVOKE ALL FROM PUBLIC, anon, authenticated; GRANT EXECUTE TO service_role;` on both functions.
   - Run `NOTIFY pgrst, 'reload schema';`.
3. Re-run `proposed_migrations/20261219_fix_ownerless_cleanup_job_persistence_preflight.sql` (read-only) to confirm baseline SHA-256 hashes and strict ACLs are restored.
4. Keep any already-inserted `owner_user_id IS NULL` rows in `public.website_deletion_storage_cleanups` for operator review; do **not** re-apply `SET NOT NULL` on `owner_user_id` while any ownerless row remains. `api/admin-website-action.ts` retry handling safely returns `200 STORAGE_CLEANUP_MANUAL_REVIEW_REQUIRED` for them with zero deletions.
