/**
 * GoAMAAS Website Data Erasure Engine — Shared Inventory, Policy & Report Helpers
 *
 * Single source of truth for:
 *  - Complete database table classification (erase, shared/unlink, legal retention, global, system)
 *  - Supabase Storage bucket inventory
 *  - Cache, Service Worker, Redis/KV, and client localStorage inventory
 *  - Immutable backup retention disclosure (never promises immediate backup erasure)
 *  - 9-step dependency-aware erasure pipeline metadata
 *  - Honest erasure completion evaluation (never reports 'completed' on partial/manual/recording failures)
 *  - Client-side browser cache purge helper for website-scoped localStorage entries
 */

export const WEBSITE_ERASURE_ENGINE_VERSION = '2026.12.24-erasure-v2';

export type ErasureDisposition =
  | 'erase_exclusive'
  | 'erase_or_preserve_shared'
  | 'unlink_shared'
  | 'retain_legal_financial'
  | 'retain_security_audit'
  | 'global_untouched'
  | 'system_internal'
  | 'staging_only';

export interface TableErasureSpec {
  schema: 'public' | 'amaas_internal' | 'auth';
  table: string;
  disposition: ErasureDisposition;
  fkScope: string;
  deleteOrder: number | null;
  containsPersonalData: boolean;
  storageRefColumns: string[];
  notes: string;
}

export const DATABASE_TABLE_ERASURE_INVENTORY: readonly TableErasureSpec[] = [
  {
    schema: 'public',
    table: 'product_category_assignments',
    disposition: 'erase_or_preserve_shared',
    fkScope: 'website_id ON DELETE CASCADE; product_id ON DELETE CASCADE; category_id ON DELETE CASCADE; store_id ON DELETE CASCADE',
    deleteOrder: 1,
    containsPersonalData: false,
    storageRefColumns: [],
    notes: 'Website-scoped assignments and assignments tied to deleted products/exclusive stores are erased; surviving sibling assignments preserved.',
  },
  {
    schema: 'public',
    table: 'business_module_records',
    disposition: 'erase_exclusive',
    fkScope: 'composite (website_id, store_id) -> subscribed_websites(id, store_id) ON DELETE CASCADE',
    deleteOrder: 2,
    containsPersonalData: true,
    storageRefColumns: ['payload'],
    notes: 'Multi-business workflow records (reservations, appointments, enrollments, attendance, site visits, hotel stays, repair jobs, custom submissions) including customer_name, customer_phone, customer_email, and payload JSONB.',
  },
  {
    schema: 'public',
    table: 'website_blog_posts',
    disposition: 'erase_exclusive',
    fkScope: 'website_id (explicitly deleted by 20261223 erasure migration); store_id ON DELETE SET NULL',
    deleteOrder: 3,
    containsPersonalData: true,
    storageRefColumns: ['cover_image_url', 'content', 'excerpt'],
    notes: 'Blog posts, author_name, cover images, and embedded Storage URLs exclusively owned by the website.',
  },
  {
    schema: 'public',
    table: 'merchant_checkout_settings',
    disposition: 'erase_exclusive',
    fkScope: 'website_id ON DELETE CASCADE; store_id ON DELETE CASCADE',
    deleteOrder: 4,
    containsPersonalData: false,
    storageRefColumns: [],
    notes: 'Public-safe checkout payment methods and delivery zone rules.',
  },
  {
    schema: 'public',
    table: 'merchant_payment_gateway_secrets',
    disposition: 'erase_exclusive',
    fkScope: 'website_id ON DELETE CASCADE; store_id ON DELETE CASCADE',
    deleteOrder: 5,
    containsPersonalData: false,
    storageRefColumns: [],
    notes: 'Encrypted merchant payment gateway credentials (values never read or returned in erasure reports).',
  },
  {
    schema: 'public',
    table: 'product_categories',
    disposition: 'erase_or_preserve_shared',
    fkScope: 'website_id NULL ON DELETE CASCADE; store_id ON DELETE CASCADE',
    deleteOrder: 6,
    containsPersonalData: false,
    storageRefColumns: ['image_url'],
    notes: 'Website-scoped categories and exclusive-store categories are erased; shared store-wide categories (website_id IS NULL on preserved store) are preserved.',
  },
  {
    schema: 'public',
    table: 'inventory_movements',
    disposition: 'erase_or_preserve_shared',
    fkScope: 'product_id ON DELETE CASCADE; store_id ON DELETE CASCADE',
    deleteOrder: 7,
    containsPersonalData: false,
    storageRefColumns: [],
    notes: 'Erased for exclusively deleted products or exclusively deleted stores; preserved for shared/surviving products.',
  },
  {
    schema: 'public',
    table: 'products',
    disposition: 'erase_or_preserve_shared',
    fkScope: 'website_id ON DELETE SET NULL; store_id ON DELETE CASCADE',
    deleteOrder: 8,
    containsPersonalData: false,
    storageRefColumns: ['image_url'],
    notes: 'Sibling-referenced products are promoted to website_id = NULL and preserved; exclusively associated products are explicitly deleted (never left orphaned).',
  },
  {
    schema: 'public',
    table: 'subscribed_websites',
    disposition: 'erase_exclusive',
    fkScope: 'root website entity; user_id -> auth.users ON DELETE CASCADE; store_id -> stores ON DELETE SET NULL',
    deleteOrder: 9,
    containsPersonalData: true,
    storageRefColumns: ['config'],
    notes: 'Deletes website record, live config, draft config, branding, domain metadata, and resource_usage.',
  },
  {
    schema: 'public',
    table: 'orders',
    disposition: 'erase_or_preserve_shared',
    fkScope: 'store_id ON DELETE CASCADE; website_id ON DELETE SET NULL',
    deleteOrder: 10,
    containsPersonalData: true,
    storageRefColumns: ['items'],
    notes: 'Erased when the store is conclusively exclusive; retained on shared/preserved stores to preserve merchant financial/order history (customer PII remains scoped to surviving store).',
  },
  {
    schema: 'public',
    table: 'customers',
    disposition: 'erase_or_preserve_shared',
    fkScope: 'store_id ON DELETE CASCADE',
    deleteOrder: 10,
    containsPersonalData: true,
    storageRefColumns: [],
    notes: 'Erased when the store is conclusively exclusive; retained on shared/preserved stores when customers may belong to surviving websites or merchant operations.',
  },
  {
    schema: 'public',
    table: 'store_members',
    disposition: 'erase_or_preserve_shared',
    fkScope: 'store_id ON DELETE CASCADE; user_id ON DELETE CASCADE',
    deleteOrder: 10,
    containsPersonalData: true,
    storageRefColumns: [],
    notes: 'Erased when exclusive store is deleted; preserved on shared/team stores.',
  },
  {
    schema: 'public',
    table: 'stores',
    disposition: 'erase_or_preserve_shared',
    fkScope: 'owner_id -> auth.users ON DELETE CASCADE',
    deleteOrder: 11,
    containsPersonalData: true,
    storageRefColumns: ['logo_url', 'banner_url'],
    notes: 'Deleted ONLY when conclusively exclusive with zero sibling websites, team members, onboarded profile lock, or non-website records.',
  },
  {
    schema: 'public',
    table: 'profiles',
    disposition: 'unlink_shared',
    fkScope: 'id -> auth.users ON DELETE CASCADE; store_id soft link',
    deleteOrder: null,
    containsPersonalData: true,
    storageRefColumns: ['avatar_url'],
    notes: 'Global user account profile is never deleted; store_id is reassigned or set NULL when an exclusive store is deleted.',
  },
  {
    schema: 'public',
    table: 'payment_requests',
    disposition: 'retain_legal_financial',
    fkScope: 'user_id -> auth.users ON DELETE CASCADE; store_id ON DELETE SET NULL; service_id TEXT',
    deleteOrder: null,
    containsPersonalData: true,
    storageRefColumns: [],
    notes: 'Retained for financial/accounting/tax/dispute compliance. store_id is set NULL on exclusive store delete.',
  },
  {
    schema: 'public',
    table: 'service_trials',
    disposition: 'retain_legal_financial',
    fkScope: 'user_id -> auth.users ON DELETE CASCADE; store_id ON DELETE SET NULL',
    deleteOrder: null,
    containsPersonalData: false,
    storageRefColumns: [],
    notes: 'Retained to prevent trial abuse and preserve subscription lifecycle history; store_id set NULL on exclusive store delete.',
  },
  {
    schema: 'public',
    table: 'website_lifecycle_audit_logs',
    disposition: 'retain_security_audit',
    fkScope: 'no FK to subscribed_websites (immutable audit trail)',
    deleteOrder: null,
    containsPersonalData: false,
    storageRefColumns: [],
    notes: 'Immutable minimal lifecycle/deletion audit record (website_id, admin_id, action, reason, status snapshots, timestamps).',
  },
  {
    schema: 'public',
    table: 'website_deletion_storage_cleanups',
    disposition: 'retain_security_audit',
    fkScope: 'audit_log_id -> website_lifecycle_audit_logs ON DELETE RESTRICT',
    deleteOrder: null,
    containsPersonalData: false,
    storageRefColumns: [],
    notes: 'Durable erasure/cleanup job state, deleted/failed/manual-review paths, and operator alert outbox.',
  },
  {
    schema: 'public',
    table: 'storage_deletion_reservations',
    disposition: 'retain_security_audit',
    fkScope: '6-state CHECK: reserved, failed, manual_review, referenced_aborted, deleted, released',
    deleteOrder: null,
    containsPersonalData: false,
    storageRefColumns: [],
    notes: 'Concurrent-writer reservation guard and post-delete dangling-reference registry.',
  },
  {
    schema: 'public',
    table: 'support_tickets',
    disposition: 'retain_security_audit',
    fkScope: 'user_id -> auth.users ON DELETE CASCADE (no website_id column)',
    deleteOrder: null,
    containsPersonalData: true,
    storageRefColumns: ['messages'],
    notes: 'Account-scoped support history preserved for security/dispute evidence; messages JSONB is cross-checked & guarded for Storage paths.',
  },
  {
    schema: 'public',
    table: 'payment_gateway_configs',
    disposition: 'global_untouched',
    fkScope: 'platform-wide configuration',
    deleteOrder: null,
    containsPersonalData: false,
    storageRefColumns: [],
    notes: 'Global GoAMAAS payment account settings; never touched by website deletion.',
  },
  {
    schema: 'public',
    table: 'service_pricing_catalog',
    disposition: 'global_untouched',
    fkScope: 'platform-wide pricing catalog',
    deleteOrder: null,
    containsPersonalData: false,
    storageRefColumns: [],
    notes: 'Global GoAMAAS service pricing; never touched by website deletion.',
  },
  {
    schema: 'amaas_internal',
    table: 'payment_review_authorizations',
    disposition: 'retain_security_audit',
    fkScope: 'internal schema (service_role revoked)',
    deleteOrder: null,
    containsPersonalData: false,
    storageRefColumns: [],
    notes: 'Internal payment review authorization ledger; never touched by website deletion.',
  },
  {
    schema: 'public',
    table: 'product_category_migration_state',
    disposition: 'system_internal',
    fkScope: 'internal migration marker',
    deleteOrder: null,
    containsPersonalData: false,
    storageRefColumns: [],
    notes: 'One-time migration state marker; never touched.',
  },
  {
    schema: 'public',
    table: '_staging_fixture_provenance',
    disposition: 'staging_only',
    fkScope: 'staging fixture tracking only',
    deleteOrder: null,
    containsPersonalData: false,
    storageRefColumns: [],
    notes: 'Defined only in staging test fixture SQL; not part of production erasure.',
  },
  {
    schema: 'auth',
    table: 'users',
    disposition: 'global_untouched',
    fkScope: 'global Supabase Auth identity',
    deleteOrder: null,
    containsPersonalData: true,
    storageRefColumns: [],
    notes: 'Global user accounts are never deleted when a single website is permanently deleted.',
  },
] as const;

export const STORAGE_BUCKET_INVENTORY = [
  {
    bucketId: 'website-assets',
    isCanonical: true,
    pathConvention: '<owner_user_id>/<website_id>/* (exclusive site), <owner_user_id>/<exclusive_store_id>/* (exclusive store), <owner_user_id>/<store_id>/products/* (exclusive product), <owner_user_id>/general/* (legacy prod policy — cross-checked globally)',
    sourceOfTruth: [
      'supabase/schema.sql',
      'supabase/migrations/20261029_website_builder_storage_and_autopublish.sql',
      'src/lib/supabase.ts',
      'api/admin-website-action.ts',
    ],
  },
] as const;

export const CACHE_AND_INDEX_INVENTORY = {
  externalSearchIndexes: 'none' as const,
  serverDataCaches: 'none' as const,
  rateLimitKeys: 'ephemeral_ttl_only' as const,
  serviceWorkerCache: 'static_shell_only' as const,
  httpCachePolicy: 'private, no-cache, no-store, max-age=0, must-revalidate' as const,
  clientStoragePrefixes: [
    'goamaas_local_business_records_v1:',
    'goamaas_storefront_guest_cart_v1:',
    'goamaas_storefront_customer_cart_v1:',
  ] as const,
} as const;

export const IMMUTABLE_BACKUP_POLICY = {
  immutableBackupsImmediateErasure: false,
  pitrSelectivePurgeSupported: false,
  expiresWithConfiguredRetentionWindow: true,
  note: 'Database backups and Point-in-Time Recovery (PITR) snapshots are immutable and cannot be selectively purged immediately upon website deletion. Deleted records naturally expire as backups age out under the configured Supabase retention window.',
} as const;

export interface LegallyRetainedCategoryPolicy {
  key: 'payment_requests' | 'service_trials' | 'support_tickets' | 'website_lifecycle_audit_logs';
  label: string;
  table: string;
  treatedAsOrdinaryWebsiteContent: false;
  reason: string;
}

export const LEGALLY_RETAINED_RECORD_POLICIES: readonly LegallyRetainedCategoryPolicy[] = [
  {
    key: 'payment_requests',
    label: 'Financial payment requests',
    table: 'public.payment_requests',
    treatedAsOrdinaryWebsiteContent: false,
    reason: 'Retained for financial accounting, tax, billing, and dispute compliance.',
  },
  {
    key: 'service_trials',
    label: 'Service trial records',
    table: 'public.service_trials',
    treatedAsOrdinaryWebsiteContent: false,
    reason: 'Retained for subscription lifecycle integrity and trial-abuse prevention.',
  },
  {
    key: 'support_tickets',
    label: 'Support tickets',
    table: 'public.support_tickets',
    treatedAsOrdinaryWebsiteContent: false,
    reason: 'Retained for account support history, security, and dispute evidence.',
  },
  {
    key: 'website_lifecycle_audit_logs',
    label: 'Website lifecycle audit logs',
    table: 'public.website_lifecycle_audit_logs',
    treatedAsOrdinaryWebsiteContent: false,
    reason: 'Retained as an immutable compliance and administrative audit trail.',
  },
] as const;

export const GLOBAL_ACCOUNT_RETENTION_POLICY = {
  table: 'auth.users',
  remainsIntactAfterWebsiteDeletion: true,
  autoDeleteOnWebsiteErasure: false,
  note: 'Global auth.users accounts remain intact after website deletion. Deleting a website never automatically deletes a user’s global GoAMAAS account.',
} as const;

export const ERASURE_COMPLIANCE_PRINCIPLE =
  'Permanently erase all eligible website-owned data from active production systems while preserving legally required records, protecting global user accounts, and respecting immutable backup retention windows. A website is never reported as fully erased while eligible live data remains unresolved.';

export type ErasureStepKey =
  | 'inventory_website_data'
  | 'identify_shared_and_legal_retention'
  | 'reserve_and_verify_storage'
  | 'delete_exclusive_storage_objects'
  | 'delete_database_records'
  | 'purge_caches_and_indexes'
  | 'verify_deletions'
  | 'record_unresolved_for_review'
  | 'generate_final_erasure_report';

export type ErasureStepStatus =
  | 'completed'
  | 'completed_with_warnings'
  | 'retained'
  | 'partial_failed'
  | 'manual_review_required'
  | 'skipped'
  | 'not_applicable';

export interface ErasureStepResult {
  step: number;
  key: ErasureStepKey;
  label: string;
  status: ErasureStepStatus;
  detail: string;
}

export interface FinalErasureVerificationGate {
  fullyErased: boolean;
  missingGates: string[];
  gates: {
    exclusiveDbRecordsDeleted: boolean;
    exclusiveStorageObjectsDeleted: boolean;
    zeroUnresolvedEligibleRefs: boolean;
    retainedRecordsDocumented: boolean;
    cleanupResultsRecorded: boolean;
  };
}

export interface WebsiteErasureReport {
  engineVersion: string;
  websiteId: string;
  subdomain?: string;
  overallStatus:
    | 'completed'
    | 'completed_with_retention_notes'
    | 'partial_failed'
    | 'manual_review_required'
    | 'recording_failed';
  generatedAt: string;
  finalVerification?: FinalErasureVerificationGate;
  workflowSteps: ErasureStepResult[];
  storageBuckets: {
    scannedBuckets: string[];
    unexpectedBuckets: string[];
    discoveryOk: boolean;
    discoveryWarning?: string;
  };
  cacheAndIndexPurge: {
    externalSearchIndexes: 'none';
    serverDataCaches: 'none';
    rateLimitKeys: 'ephemeral_ttl_only';
    serviceWorkerCache: 'static_shell_only';
    clientLocalStoragePurgeKeys: string[];
  };
  retainedRecords: {
    paymentRequests: boolean;
    lifecycleAuditLogs: boolean;
    erasureCleanupJob: boolean;
    reservationAuditRegistry: boolean;
    serviceTrials: boolean;
    supportTickets: boolean;
    globalAuthUsersProtected: boolean;
    preservedStoreData: boolean;
  };
  backupPolicy: {
    immutableBackupsImmediateErasure: false;
    note: string;
  };
}

export function buildClientErasureCleanupTargets(
  websiteId: string,
  storeId?: string | null
): string[] {
  const cleanSiteId = (websiteId || '').trim();
  const cleanStoreId = (storeId || '').trim();
  const keys: string[] = [];
  if (cleanSiteId) {
    keys.push(`goamaas_local_business_records_v1:${cleanSiteId}`);
    keys.push(`goamaas_storefront_guest_cart_v1:${cleanSiteId}`);
    keys.push(`goamaas_storefront_customer_cart_v1:${cleanSiteId}:`);
  }
  if (cleanStoreId) {
    keys.push(`goamaas_storefront_guest_cart_v1:${cleanStoreId}`);
    keys.push(`goamaas_storefront_customer_cart_v1:${cleanStoreId}:`);
  }
  return Array.from(new Set(keys));
}

/**
 * Safely purges browser-local website-scoped cache keys after confirmed permanent deletion.
 * Only clears keys scoped to the deleted websiteId (and exclusively deleted storeId when provided).
 */
export function purgeLocalWebsiteCaches(
  websiteId: string,
  deletedStoreId?: string | null
): string[] {
  if (typeof window === 'undefined' || !window.localStorage) return [];
  const targets = buildClientErasureCleanupTargets(websiteId, deletedStoreId);
  const removed: string[] = [];
  try {
    const exactKeys = targets.filter((k) => !k.endsWith(':'));
    const prefixKeys = targets.filter((k) => k.endsWith(':'));
    for (const exact of exactKeys) {
      if (window.localStorage.getItem(exact) !== null) {
        window.localStorage.removeItem(exact);
        removed.push(exact);
      }
    }
    if (prefixKeys.length > 0) {
      const toRemove: string[] = [];
      for (let i = 0; i < window.localStorage.length; i += 1) {
        const key = window.localStorage.key(i);
        if (!key) continue;
        if (prefixKeys.some((prefix) => key.startsWith(prefix))) {
          toRemove.push(key);
        }
      }
      for (const key of toRemove) {
        window.localStorage.removeItem(key);
        removed.push(key);
      }
    }
  } catch {
    // Never block deletion UI on browser storage quota/privacy restrictions
  }
  return removed;
}

export function evaluateErasureCompletion(params: {
  storageCleanupStatus?: string;
  failedPathsCount: number;
  manualReviewPathsCount: number;
  unexpectedBucketsCount: number;
  bucketDiscoveryOk: boolean;
  recordingFailed: boolean;
  staleLeaseRejected: boolean;
  hasRetainedStoreOrLegalRecords: boolean;
}): WebsiteErasureReport['overallStatus'] {
  if (params.recordingFailed) return 'recording_failed';
  if (params.failedPathsCount > 0 || params.storageCleanupStatus === 'partial_failed') {
    return 'partial_failed';
  }
  if (
    params.staleLeaseRejected ||
    params.manualReviewPathsCount > 0 ||
    params.unexpectedBucketsCount > 0 ||
    !params.bucketDiscoveryOk ||
    params.storageCleanupStatus === 'manual_review_required'
  ) {
    return 'manual_review_required';
  }
  if (params.hasRetainedStoreOrLegalRecords) {
    return 'completed_with_retention_notes';
  }
  return 'completed';
}

export function computeFinalErasureVerification(params: {
  dbDeletionCommitted: boolean;
  storageCleanupStatus?: string;
  failedPathsCount: number;
  manualReviewPathsCount: number;
  unexpectedBucketsCount: number;
  bucketDiscoveryOk: boolean;
  recordingFailed: boolean;
  staleLeaseRejected: boolean;
  uninventoriedTableCount?: number;
  retainedRecordsDocumented?: boolean;
}): FinalErasureVerificationGate {
  const uninventoriedCount = Number(params.uninventoriedTableCount || 0);
  const exclusiveDbRecordsDeleted = params.dbDeletionCommitted && uninventoriedCount === 0;
  const exclusiveStorageObjectsDeleted =
    params.failedPathsCount === 0 &&
    params.storageCleanupStatus !== 'partial_failed' &&
    params.storageCleanupStatus !== 'pending';
  const zeroUnresolvedEligibleRefs =
    !params.staleLeaseRejected &&
    params.manualReviewPathsCount === 0 &&
    params.unexpectedBucketsCount === 0 &&
    params.bucketDiscoveryOk &&
    params.storageCleanupStatus !== 'manual_review_required';
  const retainedRecordsDocumented = params.retainedRecordsDocumented !== false;
  const cleanupResultsRecorded = !params.recordingFailed;

  const missingGates: string[] = [];
  if (!exclusiveDbRecordsDeleted) {
    missingGates.push(
      uninventoriedCount > 0
        ? `${uninventoriedCount} uninventoried schema table(s) detected`
        : 'Exclusive database deletion incomplete'
    );
  }
  if (!exclusiveStorageObjectsDeleted) {
    missingGates.push('One or more Storage objects remain pending or failed');
  }
  if (!zeroUnresolvedEligibleRefs) {
    missingGates.push('Unresolved Storage references, unexpected buckets, or manual-review items remain');
  }
  if (!retainedRecordsDocumented) {
    missingGates.push('Retained legal or operational records have not been documented');
  }
  if (!cleanupResultsRecorded) {
    missingGates.push('Cleanup completion result has not been recorded durably');
  }

  return {
    fullyErased:
      exclusiveDbRecordsDeleted &&
      exclusiveStorageObjectsDeleted &&
      zeroUnresolvedEligibleRefs &&
      retainedRecordsDocumented &&
      cleanupResultsRecorded,
    missingGates,
    gates: {
      exclusiveDbRecordsDeleted,
      exclusiveStorageObjectsDeleted,
      zeroUnresolvedEligibleRefs,
      retainedRecordsDocumented,
      cleanupResultsRecorded,
    },
  };
}

export function getInventoryTablesForExtensionAudit(): string[] {
  return DATABASE_TABLE_ERASURE_INVENTORY.filter((t) => t.schema === 'public').map((t) => t.table);
}

export interface ErasureComplianceBreakdown {
  successfullyDeletedData: {
    deletedStorageFiles: number;
    deletedDatabaseRowsCount: number;
    deletedDatabaseTables: Array<{ key: string; label: string; count: number }>;
    deletedStoreId: string | null;
    summary: string;
  };
  legallyRetainedRecords: {
    treatedAsOrdinaryWebsiteContent: false;
    categories: ReadonlyArray<LegallyRetainedCategoryPolicy & { recordedCount?: number }>;
    globalAuthUsersIntact: true;
    globalAuthUsersNote: string;
    sharedStorePreserved: boolean;
    preservedSharedFilesCount: number;
  };
  immutableBackupData: {
    awaitingExpiration: true;
    selectivePurgeSupported: false;
    note: string;
  };
  unresolvedStorageObjects: {
    unresolvedFilesCount: number;
    failedFilesCount: number;
    manualReviewFilesCount: number;
    unexpectedBuckets: string[];
    bucketDiscoveryFailed: boolean;
    uninventoriedTablesCount: number;
    requiresOwnershipVerification: boolean;
    fullyErasedReported: boolean;
    summary: string;
  };
  compliancePrinciple: string;
}

const DELETED_COUNT_LABELS: Record<string, string> = {
  products: 'Products',
  inventoryMovements: 'Inventory movements',
  customers: 'Customers',
  orders: 'Orders',
  storeMembers: 'Store members',
  blogPosts: 'Blog posts',
  businessModuleRecords: 'Business module records',
  productCategories: 'Product categories',
  productCategoryAssignments: 'Category assignments',
  merchantCheckoutSettings: 'Checkout settings',
  merchantPaymentGatewaySecrets: 'Gateway secrets',
};

export function buildErasureComplianceBreakdown(params: {
  job?: {
    cleanupStatus?: string;
    deletedStoreId?: string | null;
    isSharedStore?: boolean;
    storePreserved?: boolean;
    fileStats?: {
      deletedFiles?: number;
      retainedFiles?: number;
      unresolvedFiles?: number;
      failedFiles?: number;
      manualReviewFiles?: number;
    };
    erasureMetadata?: Record<string, unknown>;
    fullyErasedVerified?: boolean;
  } | null;
  finalVerification?: FinalErasureVerificationGate | null;
  storageBuckets?: WebsiteErasureReport['storageBuckets'] | null;
  uninventoriedTablesCount?: number;
}): ErasureComplianceBreakdown {
  const job = params.job || null;
  const meta =
    job?.erasureMetadata && typeof job.erasureMetadata === 'object' ? job.erasureMetadata : {};
  const rawDeleted =
    meta.deletedCounts && typeof meta.deletedCounts === 'object' && !Array.isArray(meta.deletedCounts)
      ? (meta.deletedCounts as Record<string, unknown>)
      : {};
  const rawRetained =
    meta.retainedCounts && typeof meta.retainedCounts === 'object' && !Array.isArray(meta.retainedCounts)
      ? (meta.retainedCounts as Record<string, unknown>)
      : {};

  const deletedDatabaseTables = Object.entries(rawDeleted)
    .map(([key, val]) => ({
      key,
      label: DELETED_COUNT_LABELS[key] || key,
      count: Number(val || 0),
    }))
    .filter((entry) => Number.isFinite(entry.count) && entry.count > 0);
  const deletedDatabaseRowsCount = deletedDatabaseTables.reduce((sum, entry) => sum + entry.count, 0);

  const deletedStorageFiles = Number(job?.fileStats?.deletedFiles ?? 0);
  const retainedFilesCount = Number(job?.fileStats?.retainedFiles ?? 0);
  const failedFilesCount = Number(job?.fileStats?.failedFiles ?? 0);
  const manualReviewFilesCount = Number(job?.fileStats?.manualReviewFiles ?? 0);
  const unresolvedFilesCount = Number(
    job?.fileStats?.unresolvedFiles ?? failedFilesCount + manualReviewFilesCount
  );

  const unexpectedBuckets = Array.isArray(params.storageBuckets?.unexpectedBuckets)
    ? params.storageBuckets.unexpectedBuckets
    : [];
  const bucketDiscoveryFailed = params.storageBuckets?.discoveryOk === false;
  const uninventoriedTablesCount = Number(params.uninventoriedTablesCount ?? 0);

  const hasLiveUnresolvedData =
    unresolvedFilesCount > 0 ||
    failedFilesCount > 0 ||
    manualReviewFilesCount > 0 ||
    unexpectedBuckets.length > 0 ||
    bucketDiscoveryFailed ||
    uninventoriedTablesCount > 0 ||
    job?.cleanupStatus === 'manual_review_required' ||
    job?.cleanupStatus === 'partial_failed' ||
    job?.cleanupStatus === 'pending';

  const fullyErasedReported =
    !hasLiveUnresolvedData &&
    Boolean(params.finalVerification?.fullyErased ?? job?.fullyErasedVerified);

  const categories = LEGALLY_RETAINED_RECORD_POLICIES.map((policy) => {
    const countMap: Record<LegallyRetainedCategoryPolicy['key'], unknown> = {
      payment_requests: rawRetained.paymentRequests,
      service_trials: rawRetained.serviceTrials,
      support_tickets: rawRetained.supportTickets,
      website_lifecycle_audit_logs: rawRetained.lifecycleAuditLogs,
    };
    const rawCount = countMap[policy.key];
    return {
      ...policy,
      ...(rawCount !== undefined && rawCount !== null && Number.isFinite(Number(rawCount))
        ? { recordedCount: Number(rawCount) }
        : {}),
    };
  });

  const sharedStorePreserved = Boolean(job?.storePreserved || job?.isSharedStore);

  return {
    successfullyDeletedData: {
      deletedStorageFiles,
      deletedDatabaseRowsCount,
      deletedDatabaseTables,
      deletedStoreId: job?.deletedStoreId ?? null,
      summary:
        deletedStorageFiles > 0 || deletedDatabaseRowsCount > 0 || job?.deletedStoreId
          ? `Site row deleted; ${deletedDatabaseRowsCount} dependent DB row(s) and ${deletedStorageFiles} exclusive Storage file(s) permanently erased${job?.deletedStoreId ? ' (exclusive store erased)' : ''}.`
          : 'Website record and exclusive DB module rows deleted from active production tables.',
    },
    legallyRetainedRecords: {
      treatedAsOrdinaryWebsiteContent: false,
      categories,
      globalAuthUsersIntact: true,
      globalAuthUsersNote: GLOBAL_ACCOUNT_RETENTION_POLICY.note,
      sharedStorePreserved,
      preservedSharedFilesCount: retainedFilesCount,
    },
    immutableBackupData: {
      awaitingExpiration: true,
      selectivePurgeSupported: false,
      note: IMMUTABLE_BACKUP_POLICY.note,
    },
    unresolvedStorageObjects: {
      unresolvedFilesCount,
      failedFilesCount,
      manualReviewFilesCount,
      unexpectedBuckets,
      bucketDiscoveryFailed,
      uninventoriedTablesCount,
      requiresOwnershipVerification: hasLiveUnresolvedData,
      fullyErasedReported,
      summary: hasLiveUnresolvedData
        ? `${unresolvedFilesCount} unresolved Storage object(s) or active hold(s) require ownership verification. Website cannot be reported as fully erased while eligible live data remains unresolved.`
        : 'Zero unresolved Storage objects or live ownership holds remain.',
    },
    compliancePrinciple: ERASURE_COMPLIANCE_PRINCIPLE,
  };
}

