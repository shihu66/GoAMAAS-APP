# GoAMAAS Website Data Erasure Engine

**Engine Version:** `2026.12.23-erasure-v1`
**Target Production Supabase Ref:** `rqmgnewipgqgmvzpbrfn` (6-state reservation architecture; `PV6_overall_verdict = PASS`)
**Production App:** `app.amaas.xyz` | **Authorized Admin:** `official.amaas.dev@gmail.com` (MFA/AAL2 required)

---

## 1. Architecture & Safety Guarantees

The Website Data Erasure Engine upgrades GoAMAAS's permanent website deletion workflow into a dependency-ordered, fail-closed erasure pipeline while **strictly preserving** the deployed 6-state storage deletion contract:

- **Canonical RPC only:** Permanent deletion executes exclusively through `public.admin_permanently_delete_website(uuid, uuid, text, text)` under `service_role`. The legacy `public.admin_delete_subscribed_website(uuid)` stub remains disabled and is never called.
- **Preserved 6-state reservation lifecycle:** `reserved`, `failed`, `manual_review`, `referenced_aborted`, `deleted`, `released` (`trg_validate_storage_deletion_reservation_transition` active; `idx_storage_deletion_reservations_watched_lower` active; `released` disabled; `manual_review` remains blocked indefinitely).
- **Zero weakened controls:** AAL2/MFA admin verification, `official.amaas.dev@gmail.com` check, `service_role`-only RPC ACLs, canonical advisory lock ordering (`AS t`), lease deadlines, verification token fencing, and `amaas.allow_deletion_confirmation` gating remain untouched.
- **Honest completion reporting:** `evaluateErasureCompletion()` and `buildWebsiteErasureReport()` never report `completed` when recording fails, paths fail, manual review is required, leases are stale/rejected, or Storage bucket discovery encounters an error or unexpected bucket.
- **Single source of truth:** `src/lib/websiteErasure.ts` defines the canonical inventory, cache purge targets, backup retention disclosure, and 9-step erasure report contract shared with `api/admin-website-action.ts` and `src/lib/storageCleanupFeedback.ts`.

---

## 2. Nine-Step Erasure Workflow

1. **Inventory website data & references** — Discovers live Supabase Storage buckets (`GET /storage/v1/bucket`) and maps all website-scoped database modules and Storage paths (including inline URLs in blog `content`/`excerpt`, category images, and business module JSONB payloads).
2. **Identify shared resources & legal retention** — Distinguishes exclusive website/store records from sibling-shared store data, global user accounts, and legally/financially retained records.
3. **Reserve & verify Storage ownership** — Acquires canonical advisory locks, verifies global surviving references across all tables, checks lease/token fencing, and holds any uncertain or cross-bucket refs for manual review.
4. **Delete exclusively owned Storage objects** — Deletes only verified exclusive paths inside canonical `website-assets`. Unexpected buckets are **never** deleted automatically and trigger `manual_review_required`.
5. **Delete database records in dependency order** — Atomically executes inside `public.admin_permanently_delete_website` (see matrix below).
6. **Purge caches & search indexes** — Returns website-scoped browser `localStorage` purge targets executed by `AppContext.tsx` after confirmed deletion (`purgeLocalWebsiteCaches()`).
7. **Verify deletion recording & integrity** — Confirms `admin_record_website_storage_cleanup_result` succeeded and surfaces recording failures or stale leases loudly without masking them.
8. **Record unresolved items for manual review** — Persists failed/manual-review paths, unexpected-bucket warnings, and dangling post-delete references in `website_deletion_storage_cleanups` and `storage_deletion_reservations`. Never marks unresolved jobs as completed automatically.
9. **Generate final erasure report** — Returns structured `erasureReport` containing step statuses, bucket discovery status, cache/index purge keys, retention flags, and immutable backup disclosure.

---

## 3. Complete Database Erasure Inventory (26 Objects)

| Schema.Table | Disposition | Dependency Order | Personal Data | Storage Ref Columns | Policy Summary |
| --- | --- | :---: | :---: | --- | --- |
| `public.product_category_assignments` | Erase / Preserve Shared | 1 | No | — | Deletes assignments for deleted website, deleted products, or exclusive store; preserves surviving sibling assignments. |
| `public.business_module_records` | Erase Exclusive | 2 | Yes | `payload` (JSONB) | Deletes bookings, appointments, enrollments, attendance, hotel stays, repair jobs, and form submissions exclusively belonging to the website. |
| `public.website_blog_posts` | Erase Exclusive | 3 | Yes | `cover_image_url`, `content`, `excerpt` | **Gap fixed in `20261223`:** Explicitly deleted by `website_id` even if FK lacks `ON DELETE CASCADE` (`store_id` is `SET NULL`). |
| `public.merchant_checkout_settings` | Erase Exclusive | 4 | No | — | Deleted for target website or exclusive store. |
| `public.merchant_payment_gateway_secrets` | Erase Exclusive | 5 | No | — | Deleted for target website or exclusive store. **Counts only** — secret values are never read or returned. |
| `public.product_categories` | Erase / Preserve Shared | 6 | No | `image_url` | Deletes website-scoped and exclusive-store categories; preserves shared store-wide categories (`website_id IS NULL`) on preserved stores. |
| `public.inventory_movements` | Erase / Preserve Shared | 7 | No | — | Deleted with exclusive products or exclusive store; preserved for shared/surviving products. |
| `public.products` | Erase / Preserve Shared | 8 | No | `image_url` | Sibling-referenced products are promoted to `website_id = NULL` and preserved; exclusively owned products are deleted. |
| `public.subscribed_websites` | Erase Exclusive | 9 | Yes | `config` (JSONB) | Deletes root website row, live/draft configs, branding, domains, and `resource_usage`. |
| `public.orders` | Erase / Preserve Shared | 10 | Yes | `items` (JSONB) | Erased on exclusive store deletion; retained on shared/preserved stores for merchant financial/order history. |
| `public.customers` | Erase / Preserve Shared | 10 | Yes | — | Erased on exclusive store deletion; retained on shared/preserved stores when customers may belong to surviving workflows. |
| `public.store_members` | Erase / Preserve Shared | 10 | Yes | — | Erased on exclusive store deletion; preserved on shared/team stores. |
| `public.stores` | Erase / Preserve Shared | 11 | Yes | `logo_url`, `banner_url` | Deleted **only** when conclusively exclusive (no sibling websites, team members, onboarded profile lock, or non-website records including blog posts, categories, and business module records). |
| `public.profiles` | Unlink Shared | — | Yes | `avatar_url` | Global user profile is never deleted; `store_id` is reassigned to a surviving owned store or set `NULL`. |
| `public.payment_requests` | **Retain (Legal/Financial)** | — | Yes | — | Retained for accounting, tax, billing, and dispute compliance (`service_id TEXT`; `store_id` set `NULL` on exclusive store delete). |
| `public.service_trials` | **Retain (Legal/Financial)** | — | No | — | Retained for trial-abuse prevention and subscription lifecycle history (`store_id` set `NULL` on exclusive store delete). |
| `public.website_lifecycle_audit_logs` | **Retain (Security/Audit)** | — | No | — | Immutable minimal lifecycle audit record (no FK to `subscribed_websites`). |
| `public.website_deletion_storage_cleanups` | **Retain (Security/Audit)** | — | No | — | Durable erasure/cleanup job history, failed/manual-review paths, and operator alert outbox. |
| `public.storage_deletion_reservations` | **Retain (Security/Audit)** | — | No | — | 6-state concurrent-writer reservation guard and post-delete dangling-reference registry. |
| `public.support_tickets` | **Retain (Security/Audit)** | — | Yes | `messages` (JSONB) | Account-scoped support history retained for security/dispute evidence; `messages` JSONB is cross-checked for Storage references. |
| `amaas_internal.payment_review_authorizations` | **Retain (Security/Audit)** | — | No | — | Internal payment review authorization ledger (untouched; `service_role` revoked). |
| `public.payment_gateway_configs` | Global Untouched | — | No | — | Platform-wide payment account configuration. |
| `public.service_pricing_catalog` | Global Untouched | — | No | — | Platform-wide pricing catalog. |
| `auth.users` | Global Untouched | — | Yes | — | Global Supabase Auth user accounts are never deleted when a single website is erased. |
| `public.product_category_migration_state` | System Internal | — | No | — | One-time migration state marker. |
| `public._staging_fixture_provenance` | Staging Only | — | No | — | Staging fixture provenance table only. |

---

## 4. Storage, Caches, Indexes & Immutable Backup Policy

### Supabase Storage
- **Canonical bucket:** `website-assets` (sole bucket defined anywhere in the repository).
- **Path ownership rules:** `<owner_user_id>/<website_id>/*`, `<owner_user_id>/<exclusive_store_id>/*`, `<owner_user_id>/<store_id>/products/*`, and legacy `<owner_user_id>/general/*` (globally cross-checked for surviving references before deletion).
- **Non-canonical / unexpected buckets:** `discoverStorageBuckets()` queries `GET /storage/v1/bucket` during both `delete` and `retry_storage_cleanup`. Any extra bucket or discovery failure disables `skipZeroPathRecording`, forces `manual_review_required`, emits warning banners/toasts, and **never deletes** objects in unexpected buckets automatically.

### Caches, Search Indexes, Redis & Service Worker
- **External search indexes (Algolia/Typesense/Meilisearch/tsvector):** None exist in the repository.
- **Server data caches:** None exist. All API routes return `Cache-Control: private, no-cache, no-store, max-age=0, must-revalidate`.
- **Upstash Redis / in-memory Maps:** Ephemeral `rl:*` rate-limit TTL counters only (no persisted website content or customer records).
- **Service Worker (`public/admin-sw.js`):** Static offline shell and icon assets only.
- **Client `localStorage` purge prefixes (cleared on confirmed delete via `purgeLocalWebsiteCaches()`):**
  - `goamaas_local_business_records_v1:<websiteId>`
  - `goamaas_storefront_guest_cart_v1:<websiteId>`
  - `goamaas_storefront_customer_cart_v1:<websiteId>:`
  - (Plus `<deletedStoreId>` equivalents only when the store itself was exclusively deleted.)

### Immutable Backups & PITR
GoAMAAS **does not promise immediate selective erasure from immutable database backups or point-in-time recovery (PITR) snapshots**. Erased records remain removed from active production tables and Storage and naturally age out when backups expire under the configured Supabase retention window.

---

## 5. Offline Investigation: `abdullahalshihabsstore.amaas.xyz`

- **Confirmed repository finding:** A full-text search across the entire repository and all attached baseline exports (including `public/assets/aistudio/Supabase_Snippet_Untitled_query__8__7c63b3ba.csv`) found **zero matches** for `abdullahalshihabsstore`.
- **What is unknown without live DB access:** The exact `manual_review_required` row, `manual_review_paths`, `failed_object_paths`, `cleanup_status`, `owner_user_id`, and `storage_deletion_reservations` entries live exclusively inside production database `rqmgnewipgqgmvzpbrfn`. Per strict policy, no connection or SQL was executed against Supabase.
- **Safe next step — run this strictly read-only SQL query in `rqmgnewipgqgmvzpbrfn`:**

```sql
-- STRICTLY READ-ONLY inspection for abdullahalshihabsstore.amaas.xyz
SELECT
  c.website_id,
  c.subdomain,
  c.business_name,
  c.owner_user_id,
  c.deleted_store_id,
  c.preserved_store_id,
  c.store_preserved,
  c.store_preservation_reasons,
  c.cleanup_status,
  c.manual_review_required,
  c.cleanup_object_paths,
  c.preserved_reference_paths,
  c.manual_review_paths,
  c.failed_object_paths,
  c.deleted_object_paths,
  c.last_error,
  c.attempt_count,
  c.created_at,
  c.updated_at
FROM public.website_deletion_storage_cleanups c
WHERE lower(btrim(COALESCE(c.subdomain, ''))) = 'abdullahalshihabsstore'
   OR lower(btrim(COALESCE(c.business_name, ''))) LIKE '%abdullah%';

SELECT
  r.object_path,
  r.status,
  r.website_id,
  r.owner_user_id,
  r.store_id,
  r.store_preserved,
  r.referenced_by_table,
  r.aborted_reason,
  r.referenced_after_delete_at,
  r.reserved_at,
  r.expires_at,
  r.updated_at
FROM public.storage_deletion_reservations r
WHERE r.website_id IN (
  SELECT website_id
  FROM public.website_deletion_storage_cleanups
  WHERE lower(btrim(COALESCE(subdomain, ''))) = 'abdullahalshihabsstore'
)
ORDER BY r.status, r.object_path;
```

Do **not** mark this cleanup record as completed until each object listed in `manual_review_paths` is manually verified in Supabase Storage and across surviving database rows.

---

## 6. Proposed Migration Rollout Plan (`20261223_*`)

> **Status:** Written and verified locally in PGlite against the authoritative post-`20261222` baseline. **NOT yet executed on staging or production.** Already-executed `20261222_*` and historical migrations (`20261123`–`20261221`) were left untouched.

1. Run read-only preflight: `proposed_migrations/20261223_website_data_erasure_engine_preflight.sql`
   - Confirm `all_post_20261222_hashes_match = true`.
   - Record which optional module tables exist live (`optional_module_tables`).
2. Apply forward-only migration (staging first if desired, then production `rqmgnewipgqgmvzpbrfn`): `proposed_migrations/20261223_website_data_erasure_engine.sql`
   - Fails closed with `PREFLIGHT_ABORT` on any baseline hash drift or non-6-state CHECK constraint.
   - Enforces `service_role`-only EXECUTE ACLs and emits `NOTIFY pgrst, 'reload schema'`.
3. Run read-only post-verification: `proposed_migrations/20261223_website_data_erasure_engine_post_verify.sql`
   - Confirm **all 12 rows** return `hash_match = true` and `acl_ok = true`.

### Locked Post-`20261223` Function SHA-256 Hashes

| Function Signature | Normalized `prosrc` SHA-256 | Change |
| --- | --- | --- |
| `public.extract_text_website_asset_paths(text)` | `cf718815f956d4177765ba5572b7b26a7673484d28e8193b7066123e6ffbe4d7` | New |
| `public.extract_text_uncertain_storage_refs(text)` | `49f7deffe3213abd503b44bc4386710b3c904b278b09953535e9336cf511e9a1` | New |
| `public.find_surviving_website_asset_references(text[], uuid, uuid[], uuid)` | `9b370f437f19a29f443354c63bc7ff6d7040a39f5c3cdf40380196ac2c9e6d0e` | Updated (same 4-arg sig) |
| `public.guard_reserved_storage_paths()` | `f90794932c694acc90051d95d0899de30f5b471f96b7832b4014885e1a9fb2da` | Updated |
| `public.admin_permanently_delete_website(uuid, uuid, text, text)` | `36d0b4c759f81065f28647cd88fc8847ac6b4295df27b8c438a5799f0a0dd82b` | Updated |
| `public.admin_delete_subscribed_website(uuid)` | `b1a63ee6461d15fcb4ee277afd3129ae3cf83eb48b10495d5c2f9ea06f9cbe99` | Preserved |
| `public.admin_verify_storage_paths_for_deletion(uuid, jsonb, uuid, uuid)` | `90b54be3fcfd5ef044685cd483fd1be380983033340631b16e1aeb9e1cf41787` | Preserved |
| `public.admin_record_website_storage_cleanup_result(9-arg)` | `b466f9b257600c675f184893af724d26e2323ab7c47a6ab6f419f49056850c89` | Preserved |
| `public.admin_recover_storage_deletion_reservation(5-arg)` | `1576e2b933565da474ffa6a403e529a8b0c27d99e7152d4d45b97cd4fe49ba4b` | Preserved |
| `public.admin_get_pending_website_storage_cleanups(uuid, integer)` | `49063fcef7297b57754607afec06951d80fd62123ba84a7158e05f8b281cbb0b` | Preserved |
| `public.admin_get_website_storage_cleanup_job(uuid, uuid)` | `cfee00eeb970fae04b4cf2fcb79b02730ad3c73bb1f754e9547d3fc8e2d0094e` | Preserved |
| `public.validate_storage_deletion_reservation_transition()` | `64d073796bef0b55e9674758215f7e9de4890b4438fbc45aceb02661fca8e262` | Preserved |
