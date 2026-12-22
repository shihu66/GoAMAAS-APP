# GoAMAAS Production Release Checklist — 6-State Website Deletion Safety

**Status:** **READY FOR CONTROLLED PRODUCTION EXECUTION** (repository & PGlite verification complete; awaiting manual production SQL execution & two-session PostgreSQL concurrency verification)

- **Production Supabase:** `rqmgnewipgqgmvzpbrfn`
- **Production App:** `app.amaas.xyz`
- **Production Architecture:** **CONFIRMED 6-STATE** (`reserved`, `failed`, `manual_review`, `referenced_aborted`, `deleted`, `released`)
- **Authoritative Baseline Source:** `public/assets/aistudio/Supabase_Snippet_Untitled_query__8__7c63b3ba.csv` (9/9 functions verified exact match)
- **Forward-Only Migration:** `proposed_migrations/20261222_reconcile_prod_6state_website_deletion_safety.sql`
  - **File SHA-256:** `860b0abae3daef306214f5bd5073302ed556e95c565adc325f0c6cede5106c7f`
- **Read-Only Preflight:** `proposed_migrations/20261222_6state_baseline_preflight.sql`
- **Read-Only Post-Verify (all 9 hashes locked):** `proposed_migrations/20261222_6state_post_verify.sql`
- **Staging Audits:** **SKIPPED** per release instruction.

---

## Remaining Manual Blockers (Do Not Claim Live Production Done Until Completed)

1. **Live Production SQL Execution (`rqmgnewipgqgmvzpbrfn`):** No connection or SQL execution has been performed from this workspace. An operator must run preflight → migration → post-verify in the production SQL Editor.
2. **Two-Session PostgreSQL Concurrency Verification:** PGlite verifies single-session SQL, hash locks, drift abort, ACLs, transition triggers, and fencing semantics, but cannot execute true concurrent two-session advisory-lock races. Run a controlled two-session lock/race check in a real multi-session PostgreSQL environment before high-volume deletions.
3. **Git Commit/Push & App Deploy:** `.git` is not present in this workspace; commit, push, and deploy `app.amaas.xyz` from your local `shihu66/GoAMAAS-APP` checkout after `PV6_overall_verdict = 'PASS'`.

---

## Exact Function Hash Matrix (Normalized `prosrc` SHA-256)

| Function Signature | Baseline SHA-256 (`query (8).csv`) | Post-Migration SHA-256 (Locked in `PV3`/`PV6`) | `SECURITY DEFINER` | Volatility |
|---|---|---|---|---|
| `public.admin_delete_subscribed_website(uuid)` | `b1a63ee6461d15fcb4ee277afd3129ae3cf83eb48b10495d5c2f9ea06f9cbe99` | `b1a63ee6461d15fcb4ee277afd3129ae3cf83eb48b10495d5c2f9ea06f9cbe99` *(unchanged)* | `false` | `v` |
| `public.admin_get_pending_website_storage_cleanups(uuid, integer)` | `0a1a2f22743abd7ada312a7cb258a03aa4f586c8f7c8c048605cb7d8155861bb` | `49063fcef7297b57754607afec06951d80fd62123ba84a7158e05f8b281cbb0b` | `false` | `s` *(upgraded)* |
| `public.admin_get_website_storage_cleanup_job(uuid, uuid)` | `73f92588692d9424bd85b57befe7db1cb6fc349e80ca69b6cbe0761e2b674f70` | `cfee00eeb970fae04b4cf2fcb79b02730ad3c73bb1f754e9547d3fc8e2d0094e` | `false` | `s` |
| `public.admin_permanently_delete_website(uuid, uuid, text, text)` | `5233ca2dfc66c0f540e8ea67ccd0c50aad240937bfa868965078dff608788035` | `af140ff3c6cba19d3133592cee7b883138074b5f0cca6bc30d5eaaa751e48288` | `false` | `v` |
| `public.admin_record_website_storage_cleanup_result(uuid, uuid, text, integer, jsonb, text, jsonb, jsonb, uuid)` | `a6c70238f52d39113a2b4a683f0ab2722dff9ffaa2369a4979d76bbaec9e0f14` | `b466f9b257600c675f184893af724d26e2323ab7c47a6ab6f419f49056850c89` | `false` | `v` |
| `public.admin_recover_storage_deletion_reservation(uuid, uuid, jsonb, text, text)` | `341d23b98850e5afd20ddcd5c916729e61acebb08b218637679476baf2bee82e` | `1576e2b933565da474ffa6a403e529a8b0c27d99e7152d4d45b97cd4fe49ba4b` | `false` | `v` |
| `public.admin_verify_storage_paths_for_deletion(uuid, jsonb, uuid, uuid)` | `98f0af73cf715821233158542492f00c24ba288a32c7ca3b75aa0884c2c8cfeb` | `90b54be3fcfd5ef044685cd483fd1be380983033340631b16e1aeb9e1cf41787` | `false` | `v` |
| `public.guard_reserved_storage_paths()` | `d76809f87663ce42d41d46419fd122c70dfb147c2ca15f3880c322b2d2a2b3fb` | `67bfebf7d09026ff3f2e9e53725b708b0a99abc5ed3ae7ac37131e2771c77d46` | `true` | `v` |
| `public.validate_storage_deletion_reservation_transition()` | `64d073796bef0b55e9674758215f7e9de4890b4438fbc45aceb02661fca8e262` | `64d073796bef0b55e9674758215f7e9de4890b4438fbc45aceb02661fca8e262` *(unchanged)* | `true` | `v` |

---

## Key Safety Improvements Included in This Release

- **Never downgrades 6-state to 3-state:** Preserves exact 6-state CHECK (`reserved`, `failed`, `manual_review`, `referenced_aborted`, `deleted`, `released`), active `trg_validate_storage_deletion_reservation_transition`, `validate_storage_deletion_reservation_transition()` (`SECURITY DEFINER`), `admin_recover_storage_deletion_reservation()`, nullable `owner_user_id`, RLS, and all 28 historical `'deleted'` rows.
- **Drift-aborting preflight inside `BEGIN; ... COMMIT;`:** Verifies all 9 exact production baseline SHA-256 hashes, 6-state CHECK, transition trigger, 0 user triggers on `website_deletion_storage_cleanups`, and 0 unexpected overloads before altering anything.
- **Missing partial index restored:** Creates `idx_storage_deletion_reservations_watched_lower` on `(object_path_lower) WHERE status IN ('reserved', 'failed', 'manual_review', 'deleted')` and adds additive `referenced_after_delete_at TIMESTAMPTZ`.
- **Canonical Tier 4 lock order (fixes PostgreSQL `42703`):** Orders advisory locks via subquery alias `AS t` across all write/guard/recovery functions.
- **Fixes PostgreSQL `55000` on ownerless/storeless websites:** Captures `v_locked_store_owner_id` inside `IF FOUND` after locking `public.stores`, preventing `record "v_locked_store" is not assigned yet` in `admin_permanently_delete_website()` when `store_id IS NULL`.
- **Finding 1 / 2 / 3 & API contract reconciliation:** Emits `serverNow`, `leaseExpiresAt`, `alreadyDeletedPaths`, `rejectedReservationPaths`, `staleLeaseRejected`, `abortedReferencePaths`, `postDeleteReferencedPaths`, and `hasPostDeleteDanglingReferences`; preserves `amaas.allow_deletion_confirmation`, Finding 2 ownerless quarantine branch & union guard, and live `<owner>/general/` cleanup policy.
- **Strict ACLs & PostgREST reload:** Aligns ownership of all 9 functions to `payment_requests` owner, pins `search_path = pg_catalog, public, pg_temp`, restricts `EXECUTE` strictly to `service_role`, reinforces table isolation, and emits `NOTIFY pgrst, 'reload schema';`.
- **Post-verify hardening:** Fixed `validate_storage_deletion_reservation_transition()` `expect_secdef` to `true`, added `admin_recover_storage_deletion_reservation()` to `PV3`/`PV5`/`PV6`, and stripped SQL line comments before checking `guard_reserved_storage_paths()` does not reference `website_deletion_storage_cleanups`.

---

## Exact Production-Only SQL Execution & Deploy Order (`rqmgnewipgqgmvzpbrfn`)

> **WARNING:** Do **NOT** run historical 3-state migrations (`20261218`–`20261221`) against production. Always verify project ref `rqmgnewipgqgmvzpbrfn` in the Supabase Dashboard URL (`current_database()` is always `postgres`).

1. **Pause admin website deletions** during the maintenance window.
2. **Run Read-Only Preflight:** Execute `proposed_migrations/20261222_6state_baseline_preflight.sql`.
   - Confirm `BP10_architecture_verdict` returns `EXACT_6_STATE`, `has_active_transition_trigger = true`, `has_recover_rpc = true`, and zero unexpected function hashes vs. the baseline table above.
   - Export/archive the full `BP4_full_function_definitions` result for rollback safety.
3. **Verify migration checksum locally** before pasting into SQL Editor:
   ```bash
   sha256sum proposed_migrations/20261222_reconcile_prod_6state_website_deletion_safety.sql
   # Expected: 860b0abae3daef306214f5bd5073302ed556e95c565adc325f0c6cede5106c7f
   ```
4. **Execute Forward-Only Migration:** Run `proposed_migrations/20261222_reconcile_prod_6state_website_deletion_safety.sql` in its entirety (wrapped in `BEGIN; ... COMMIT;`).
   - Any baseline drift aborts cleanly with `PREFLIGHT_ABORT` and rolls back automatically.
5. **Run Read-Only Post-Verify:** Execute `proposed_migrations/20261222_6state_post_verify.sql`.
   - Require `PV3_function_invariants`: **9/9 rows** with `hash_status = 'HASH_MATCH'`, `secdef_ok = true`, `volatility_ok = true`, `search_path_ok = true`, `strict_acl_ok = true`, `no_42703_order_by_bug = true`, `api_and_safety_contract_ok = true`.
   - Require `PV5_unexpected_overloads`: `unexpected_overload_count = 0`.
   - Require `PV6_overall_verdict`: **`verdict = 'PASS'`**, `unset_hash_count = 0`.
6. **Deploy Application Build to `app.amaas.xyz`** *only after* step 5 returns `PASS` (deploying app before the RPC returns `serverNow`/`leaseExpiresAt` causes deletions to safely fail closed).
7. **Smoke Checks:** Confirm Admin Dashboard loads, pending cleanup list loads, all 28 historical `'deleted'` rows remain intact, and zero `42703`, `55000`, or ACL errors appear in logs.

---

## Git Commit & Push Instructions (Run Locally in `shihu66/GoAMAAS-APP`)

```bash
git status
git diff --stat
git add api/admin-website-action.ts \
  tests/cleanup-recording-failure.test.ts \
  tests/finding1-reservation-fencing.test.ts \
  tests/6state-production-contract.test.ts \
  proposed_migrations/20261222_6state_baseline_preflight.sql \
  proposed_migrations/20261222_6state_post_verify.sql \
  proposed_migrations/20261222_reconcile_prod_6state_website_deletion_safety.sql \
  PRODUCTION_RELEASE_CHECKLIST_6STATE.md
git commit -m "fix(deletion-safety): complete 6-state production reconciliation, locked post-verify hashes, and PGlite tests"
git push origin <your-release-branch>
```
*(Do **not** merge/push to `main` or deploy until reviewed and approved. Keep pre-change `pg_get_functiondef()` exports available for atomic rollback alongside the previous app deployment; never drop `storage_deletion_reservations` / `website_deletion_storage_cleanups`, never revert `owner_user_id` to `NOT NULL`, and never rewrite historical `'deleted'`, `'manual_review'`, or `'referenced_aborted'` rows.)*
