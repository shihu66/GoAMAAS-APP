# Rollback Note — Finding 1 Storage Reservation Expiry & Token Fencing

Migration file: `proposed_migrations/20261220_fix_storage_reservation_expiry_and_token_fencing.sql`

> **Environment Rule**: Target **staging only** (`umiheyukaddfaupsyooh`). Production (`rqmgnewipgqgmvzpbrfn`) must remain untouched.

## Important Safety Warnings

1. **NEVER execute `ALTER TABLE public.website_deletion_storage_cleanups ALTER COLUMN owner_user_id SET NOT NULL`.** Doing so breaks Finding 2 ownerless cleanup-job persistence and will fail if any ownerless rows exist.
2. **Do not drop `public.storage_deletion_reservations` or delete `referenced_aborted` / `deleted` rows** during rollback — doing so erases deletion audit history and dangling-reference evidence.
3. Rolling back the 6 SQL functions restores the pre-Finding-1 expiry/token-fencing vulnerabilities (fast-path bypass, missing token ownership check, missing lease expiry check, silent overwrite of active tokens, lock-inversion cycles, and invisible post-delete dangling references). Prefer fixing forward unless an immediate regression blocks staging traffic.

## Baseline SHA-256 Digests (Pre-20261220 State)

| Function | Baseline SHA-256 |
| --- | --- |
| `public.guard_reserved_storage_paths()` | `7ea0a1e58b4bf51b73f63039d7034f0ede08be95421a7138075849c03dc8bfc9` |
| `public.admin_verify_storage_paths_for_deletion(uuid, jsonb, uuid, uuid)` | `d02e283a5dd4c9cd7fe48d6b4a3f5d3272dc3aa12fd9bccfc073d5094a459eea` |
| `public.admin_record_website_storage_cleanup_result(uuid, uuid, text, integer, jsonb, text, jsonb, jsonb, uuid)` | `2823d7c8574176bf4ca40ce17617965694d87b620652342130cd74c423fc98d9` |
| `public.admin_permanently_delete_website(uuid, uuid, text, text)` | `622dc12707f4adc0c4e78f0ba7e80730b92719dd5dcba31b406757fdbca1a0d6` |
| `public.admin_get_pending_website_storage_cleanups(uuid, integer)` | `0a1a2f22743abd7ada312a7cb258a03aa4f586c8f7c8c048605cb7d8155861bb` |
| `public.admin_get_website_storage_cleanup_job(uuid, uuid)` | `73f92588692d9424bd85b57befe7db1cb6fc349e80ca69b6cbe0761e2b674f70` |

## Safe Rollback Steps (If Required on Staging)

1. Revert application changes (`api/admin-website-action.ts`, `src/types/index.ts`, `src/lib/supabase.ts`, `src/lib/storageCleanupFeedback.ts`, `src/pages/admin/AdminDashboardPage.tsx`) together with the SQL rollback so API timeout/action contracts stay aligned.
2. Restore the 4 baseline functions from `proposed_migrations/20261123_admin_permanent_website_deletion.sql` (`guard_reserved_storage_paths`, `admin_verify_storage_paths_for_deletion`, `admin_get_pending_website_storage_cleanups`, `admin_get_website_storage_cleanup_job`) and the 2 baseline functions from `proposed_migrations/20261219_fix_ownerless_cleanup_job_persistence.sql` (`admin_permanently_delete_website`, `admin_record_website_storage_cleanup_result`).
3. Re-run `REVOKE ALL ... FROM PUBLIC, anon, authenticated; GRANT EXECUTE ... TO service_role;` and `ALTER FUNCTION ... OWNER TO <payment_requests_owner>;` on all 6 restored functions.
4. Optionally drop the additive index (safe to leave in place):
   ```sql
   DROP INDEX IF EXISTS public.idx_storage_deletion_reservations_watched_lower;
   ```
5. Run `NOTIFY pgrst, 'reload schema';`.
6. Re-run `proposed_migrations/20261219_website_deletion_safety_staging_audit_final_v3.sql` (read-only) to verify baseline parity.

## Known Rollback Limitations

- Any `deleted` reservation rows annotated with post-delete dangling-reference metadata (`referenced_by_table IS NOT NULL`, `aborted_reason LIKE 'Post-delete reference written to %'`) retain that metadata; the pre-20261220 read RPCs will stop surfacing it until Finding 1 is reapplied.
- Existing `admin_verify_storage_paths_for_deletion` calls with the 20261220 API code will fail closed if the DB rollback is applied without reverting the API code (because the old SQL RPC omits `serverNow`, `leaseExpiresAt`, `manualReviewPaths`, `staleRejectedPaths`, and `alreadyDeletedPaths`).
