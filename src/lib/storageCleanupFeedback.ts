import type {
  AdminStorageCleanupRetryResult,
  AdminWebsiteDeleteResult,
  WebsiteStorageCleanupJob,
} from '../types';

export interface RawAdminWebsiteActionApiBody {
  ok?: boolean;
  success?: boolean;
  code?: string;
  idempotent?: boolean;
  message?: string;
  error?: string;
  auditLogId?: string;
  websiteId?: string;
  requestId?: string;
  autoPublished?: boolean;
  deploymentStatus?: string;
  currentPeriodEnd?: string;
  gracePeriodEnd?: string;
  deletedWebsiteId?: string;
  deletedStoreId?: string | null;
  preservedStoreId?: string | null;
  isSharedStore?: boolean;
  storePreserved?: boolean;
  storePreservationReasons?: string[];
  deletedProductIds?: string[];
  preservedSharedProductIds?: string[];
  deletedCounts?: AdminWebsiteDeleteResult['deletedCounts'];
  deletedStorageObjects?: number;
  storageCleanupStatus?: string;
  cleanupStatus?: string;
  manualReviewRequired?: boolean;
  manualReviewAssetPaths?: string[];
  preservedReferencedAssetPaths?: string[];
  failedStoragePaths?: string[];
  concurrentReferenceConflicts?: string[];
  storageCleanupSkipped?: boolean;
  storageCleanupWarning?: string;
  storageCleanupRecordingFailed?: boolean;
  storageCleanupRecordingErrorCode?: string;
  staleLeaseRejected?: boolean;
  rejectedReservationPaths?: string[];
  erasureReport?: import('./websiteErasure').WebsiteErasureReport;
  finalVerification?: import('./websiteErasure').FinalErasureVerificationGate;
  finalErasureOutcome?: 'COMPLETED' | 'MANUAL_REVIEW_REQUIRED';
  schemaAudit?: import('../types').ErasureSchemaAudit;
  storageBuckets?: import('./websiteErasure').WebsiteErasureReport['storageBuckets'];
  job?: unknown;
  auditOnlyRecord?: unknown;
  objects?: unknown[];
  blockingReferences?: unknown[];
  reverifiedPaths?: string[];
  stillBlocked?: unknown[];
  jobs?: unknown[];
  statusCode?: number;
  retryAfterSec?: number;
}

export type OneClickErasureOutcome = 'COMPLETED' | 'MANUAL_REVIEW_REQUIRED';

export interface WebsiteCleanupWorkflowFeedback {
  websiteId: string;
  tone: 'success' | 'warning' | 'error';
  finalOutcome?: OneClickErasureOutcome;
  title: string;
  detail: string;
  cleanupStatus?: string;
  canRetryStorageCleanup?: boolean;
  manualReviewAssetPaths?: string[];
  storageCleanupRecordingFailed?: boolean;
  storageCleanupRecordingErrorCode?: string;
}

export function resolveFinalErasureOutcome(params: {
  finalErasureOutcome?: OneClickErasureOutcome;
  storageCleanupStatus?: string;
  storageCleanupSkipped?: boolean;
  manualReviewRequired?: boolean;
  manualReviewAssetPaths?: string[];
  failedStoragePaths?: string[];
  concurrentReferenceConflicts?: string[];
  storageCleanupRecordingFailed?: boolean;
  storageCleanupRecordingErrorCode?: string;
  staleLeaseRejected?: boolean;
  rejectedReservationPaths?: string[];
  storageCleanupWarning?: string;
  erasureReport?: import('./websiteErasure').WebsiteErasureReport;
  finalVerification?: import('./websiteErasure').FinalErasureVerificationGate;
}): OneClickErasureOutcome {
  if (params.finalErasureOutcome === 'MANUAL_REVIEW_REQUIRED') {
    return 'MANUAL_REVIEW_REQUIRED';
  }
  const hasUnexpectedBucket =
    (params.erasureReport?.storageBuckets?.unexpectedBuckets?.length ?? 0) > 0 ||
    params.erasureReport?.storageBuckets?.discoveryOk === false;
  const hasStaleLease =
    params.staleLeaseRejected === true || (params.rejectedReservationPaths?.length ?? 0) > 0;
  const hasFailed = (params.failedStoragePaths?.length ?? 0) > 0;
  const hasManualPaths = (params.manualReviewAssetPaths?.length ?? 0) > 0;
  const hasConflicts = (params.concurrentReferenceConflicts?.length ?? 0) > 0;
  const hasWarning = Boolean(
    params.storageCleanupWarning && params.storageCleanupWarning.trim().length > 0
  );
  const recordingFailed =
    params.storageCleanupRecordingFailed === true || Boolean(params.storageCleanupRecordingErrorCode);
  const status = (params.storageCleanupStatus || '').trim().toLowerCase();
  const isCleanSkipped =
    status === 'skipped' &&
    params.storageCleanupSkipped === true &&
    !recordingFailed &&
    !hasStaleLease &&
    !hasFailed &&
    !hasManualPaths &&
    !hasConflicts &&
    !hasWarning &&
    !hasUnexpectedBucket &&
    params.manualReviewRequired !== true;

  if (
    recordingFailed ||
    hasStaleLease ||
    hasFailed ||
    hasManualPaths ||
    hasConflicts ||
    hasUnexpectedBucket ||
    params.manualReviewRequired === true ||
    status === 'manual_review_required' ||
    status === 'partial_failed' ||
    status === 'pending' ||
    (status === 'skipped' && !isCleanSkipped) ||
    params.finalVerification?.fullyErased === false
  ) {
    return 'MANUAL_REVIEW_REQUIRED';
  }
  if (params.finalErasureOutcome === 'COMPLETED' || !hasWarning) {
    return 'COMPLETED';
  }
  return 'MANUAL_REVIEW_REQUIRED';
}

export async function completeOneClickDeleteFollowUp(params: {
  websiteId: string;
  initial: AdminWebsiteDeleteResult;
  retryCleanup: (websiteId: string) => Promise<AdminStorageCleanupRetryResult & { statusCode?: number }>;
  maxPasses?: number;
  delayMs?: number;
}): Promise<AdminWebsiteDeleteResult> {
  let current: AdminWebsiteDeleteResult = { ...params.initial };
  if (!current.success) {
    return {
      ...current,
      finalErasureOutcome: 'MANUAL_REVIEW_REQUIRED',
    };
  }

  const maxPasses = Math.max(0, Math.min(3, params.maxPasses ?? 2));
  const baseDelayMs = Math.max(0, params.delayMs ?? 250);

  for (let pass = 1; pass <= maxPasses; pass++) {
    const status = (current.storageCleanupStatus || '').trim().toLowerCase();
    const isTransientRetryable =
      (status === 'partial_failed' || status === 'pending') &&
      current.storageCleanupRecordingFailed !== true &&
      current.staleLeaseRejected !== true &&
      current.manualReviewRequired !== true;

    if (!isTransientRetryable) {
      break;
    }

    if (baseDelayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, baseDelayMs * pass));
    }

    const prevDeleted = Number(current.deletedStorageObjects || 0);
    const prevFailedCount = current.failedStoragePaths?.length ?? 0;

    const retryRes = await params.retryCleanup(params.websiteId);
    if (!retryRes.success || retryRes.statusCode === 429 || retryRes.code === 'RATE_LIMITED') {
      break;
    }

    const addedDeleted = Number(retryRes.deletedStorageObjects || 0);
    const nextDeleted = prevDeleted + (Number.isFinite(addedDeleted) && addedDeleted > 0 ? addedDeleted : 0);
    const nextStatus = retryRes.cleanupStatus || current.storageCleanupStatus;
    const nextFailed = Array.isArray(retryRes.failedStoragePaths)
      ? retryRes.failedStoragePaths
      : current.failedStoragePaths;
    const nextManualPaths = Array.isArray(retryRes.manualReviewAssetPaths)
      ? retryRes.manualReviewAssetPaths
      : current.manualReviewAssetPaths;

    current = {
      ...current,
      deletedStorageObjects: nextDeleted,
      storageCleanupStatus: nextStatus,
      manualReviewRequired:
        retryRes.manualReviewRequired !== undefined
          ? retryRes.manualReviewRequired
          : current.manualReviewRequired,
      manualReviewAssetPaths: nextManualPaths,
      preservedReferencedAssetPaths:
        retryRes.preservedReferencedAssetPaths ?? current.preservedReferencedAssetPaths,
      failedStoragePaths: nextFailed,
      concurrentReferenceConflicts:
        retryRes.concurrentReferenceConflicts ?? current.concurrentReferenceConflicts,
      storageCleanupWarning:
        nextStatus === 'completed' && !retryRes.manualReviewRequired && !retryRes.storageCleanupWarning
          ? undefined
          : retryRes.storageCleanupWarning ?? current.storageCleanupWarning,
      storageCleanupRecordingFailed:
        retryRes.storageCleanupRecordingFailed ?? current.storageCleanupRecordingFailed,
      storageCleanupRecordingErrorCode:
        retryRes.storageCleanupRecordingErrorCode ?? current.storageCleanupRecordingErrorCode,
      staleLeaseRejected: retryRes.staleLeaseRejected ?? current.staleLeaseRejected,
      rejectedReservationPaths:
        retryRes.rejectedReservationPaths ?? current.rejectedReservationPaths,
      erasureReport: retryRes.erasureReport ?? current.erasureReport,
      finalVerification: retryRes.finalVerification ?? current.finalVerification,
      finalErasureOutcome: retryRes.finalErasureOutcome ?? current.finalErasureOutcome,
    };

    const nextFailedCount = nextFailed?.length ?? 0;
    const madeProgress =
      nextStatus !== status || addedDeleted > 0 || nextFailedCount < prevFailedCount;
    if (
      nextStatus === 'completed' ||
      nextStatus === 'manual_review_required' ||
      current.manualReviewRequired === true ||
      current.storageCleanupRecordingFailed === true ||
      !madeProgress
    ) {
      break;
    }
  }

  return {
    ...current,
    finalErasureOutcome: resolveFinalErasureOutcome(current),
  };
}

export function extractRecordingFailureFields(body?: {
  storageCleanupRecordingFailed?: unknown;
  storageCleanupRecordingErrorCode?: unknown;
}): {
  storageCleanupRecordingFailed?: boolean;
  storageCleanupRecordingErrorCode?: string;
} {
  const recordingFailed = body?.storageCleanupRecordingFailed === true ? true : undefined;
  const rawErrorCode =
    typeof body?.storageCleanupRecordingErrorCode === 'string' &&
    body.storageCleanupRecordingErrorCode.trim().length > 0
      ? body.storageCleanupRecordingErrorCode.trim()
      : undefined;

  return {
    ...(recordingFailed !== undefined ? { storageCleanupRecordingFailed: recordingFailed } : {}),
    ...(rawErrorCode !== undefined ? { storageCleanupRecordingErrorCode: rawErrorCode } : {}),
  };
}

export function mapAdminWebsiteActionApiBody(
  respOk: boolean,
  body: RawAdminWebsiteActionApiBody | null | undefined,
  statusCode?: number
) {
  const isOk = respOk && (body?.ok === true || body?.success === true);
  const recordingFields = extractRecordingFailureFields(body || undefined);
  const resolvedStatus =
    typeof statusCode === 'number'
      ? statusCode
      : typeof body?.statusCode === 'number'
      ? body.statusCode
      : undefined;
  const resolvedRetryAfter =
    typeof body?.retryAfterSec === 'number' && Number.isFinite(body.retryAfterSec)
      ? Math.max(1, Math.ceil(body.retryAfterSec))
      : undefined;

  return {
    handled: true as const,
    success: isOk,
    ...(resolvedStatus !== undefined ? { statusCode: resolvedStatus } : {}),
    ...(resolvedRetryAfter !== undefined ? { retryAfterSec: resolvedRetryAfter } : {}),
    code: body?.code,
    idempotent: body?.idempotent,
    message:
      body?.message ||
      body?.error ||
      (isOk ? 'Administrative action completed.' : 'Administrative action failed.'),
    auditLogId: body?.auditLogId,
    websiteId: body?.websiteId,
    requestId: body?.requestId,
    autoPublished: body?.autoPublished,
    deploymentStatus: body?.deploymentStatus,
    currentPeriodEnd: body?.currentPeriodEnd,
    gracePeriodEnd: body?.gracePeriodEnd,
    deletedWebsiteId: body?.deletedWebsiteId,
    deletedStoreId: body?.deletedStoreId ?? null,
    preservedStoreId: body?.preservedStoreId ?? null,
    isSharedStore: body?.isSharedStore,
    storePreserved: body?.storePreserved,
    storePreservationReasons: Array.isArray(body?.storePreservationReasons)
      ? body.storePreservationReasons
      : undefined,
    deletedProductIds: Array.isArray(body?.deletedProductIds) ? body.deletedProductIds : undefined,
    preservedSharedProductIds: Array.isArray(body?.preservedSharedProductIds)
      ? body.preservedSharedProductIds
      : undefined,
    deletedCounts: body?.deletedCounts,
    deletedStorageObjects: body?.deletedStorageObjects,
    storageCleanupStatus: body?.storageCleanupStatus || body?.cleanupStatus,
    cleanupStatus: body?.cleanupStatus || body?.storageCleanupStatus,
    manualReviewRequired: body?.manualReviewRequired,
    manualReviewAssetPaths: Array.isArray(body?.manualReviewAssetPaths)
      ? body.manualReviewAssetPaths
      : undefined,
    preservedReferencedAssetPaths: Array.isArray(body?.preservedReferencedAssetPaths)
      ? body.preservedReferencedAssetPaths
      : undefined,
    failedStoragePaths: Array.isArray(body?.failedStoragePaths)
      ? body.failedStoragePaths
      : undefined,
    concurrentReferenceConflicts: Array.isArray(body?.concurrentReferenceConflicts)
      ? body.concurrentReferenceConflicts
      : undefined,
    storageCleanupSkipped: body?.storageCleanupSkipped,
    storageCleanupWarning: body?.storageCleanupWarning,
    staleLeaseRejected: body?.staleLeaseRejected === true ? true : undefined,
    rejectedReservationPaths: Array.isArray(body?.rejectedReservationPaths)
      ? body.rejectedReservationPaths
      : undefined,
    erasureReport: body?.erasureReport,
    finalVerification: body?.finalVerification ?? body?.erasureReport?.finalVerification,
    finalErasureOutcome: body?.finalErasureOutcome,
    schemaAudit: body?.schemaAudit,
    storageBuckets: body?.storageBuckets,
    job: body?.job,
    auditOnlyRecord: body?.auditOnlyRecord,
    objects: Array.isArray(body?.objects) ? body.objects : undefined,
    blockingReferences: Array.isArray(body?.blockingReferences) ? body.blockingReferences : undefined,
    reverifiedPaths: Array.isArray(body?.reverifiedPaths) ? body.reverifiedPaths : undefined,
    stillBlocked: Array.isArray(body?.stillBlocked) ? body.stillBlocked : undefined,
    jobs: Array.isArray(body?.jobs) ? body.jobs : undefined,
    ...recordingFields,
  };
}

export function getRetryStorageCleanupToastVariant(
  res: Pick<
    AdminStorageCleanupRetryResult,
    | 'code'
    | 'cleanupStatus'
    | 'manualReviewRequired'
    | 'storageCleanupWarning'
    | 'storageCleanupRecordingFailed'
    | 'storageCleanupRecordingErrorCode'
    | 'staleLeaseRejected'
    | 'erasureReport'
  >
): 'warning' | 'success' {
  const hasUnexpectedBucket =
    (res.erasureReport?.storageBuckets?.unexpectedBuckets?.length ?? 0) > 0 ||
    res.erasureReport?.storageBuckets?.discoveryOk === false;
  if (
    res.storageCleanupRecordingFailed === true ||
    res.staleLeaseRejected === true ||
    res.code === 'STORAGE_CLEANUP_RECORDING_FAILED' ||
    Boolean(res.storageCleanupRecordingErrorCode) ||
    res.cleanupStatus === 'partial_failed' ||
    res.cleanupStatus === 'manual_review_required' ||
    res.cleanupStatus === 'skipped' ||
    res.manualReviewRequired === true ||
    hasUnexpectedBucket ||
    Boolean(res.storageCleanupWarning)
  ) {
    return 'warning';
  }
  return 'success';
}

export function getDeleteWebsiteToastVariant(
  res: Pick<
    AdminWebsiteDeleteResult,
    | 'storageCleanupStatus'
    | 'storageCleanupSkipped'
    | 'manualReviewRequired'
    | 'manualReviewAssetPaths'
    | 'storageCleanupWarning'
    | 'storageCleanupRecordingFailed'
    | 'storageCleanupRecordingErrorCode'
    | 'staleLeaseRejected'
    | 'erasureReport'
  >
): 'warning' | 'info' {
  const hasUnexpectedBucket =
    (res.erasureReport?.storageBuckets?.unexpectedBuckets?.length ?? 0) > 0 ||
    res.erasureReport?.storageBuckets?.discoveryOk === false;
  const isCleanNoCleanupSkipped =
    res.storageCleanupStatus === 'skipped' &&
    res.storageCleanupSkipped === true &&
    res.storageCleanupRecordingFailed !== true &&
    res.staleLeaseRejected !== true &&
    !res.storageCleanupRecordingErrorCode &&
    res.manualReviewRequired !== true &&
    (res.manualReviewAssetPaths?.length ?? 0) === 0 &&
    !hasUnexpectedBucket &&
    !res.storageCleanupWarning;

  if (isCleanNoCleanupSkipped) {
    return 'info';
  }

  if (
    res.storageCleanupRecordingFailed === true ||
    res.staleLeaseRejected === true ||
    Boolean(res.storageCleanupRecordingErrorCode) ||
    res.storageCleanupStatus === 'partial_failed' ||
    res.storageCleanupStatus === 'manual_review_required' ||
    res.storageCleanupStatus === 'skipped' ||
    res.manualReviewRequired === true ||
    hasUnexpectedBucket ||
    Boolean(res.storageCleanupWarning)
  ) {
    return 'warning';
  }
  return 'info';
}

export function buildWebsiteDeleteWorkflowFeedback(params: {
  websiteId: string;
  businessName: string;
  fullDomainUrl: string;
  res: AdminWebsiteDeleteResult;
}): WebsiteCleanupWorkflowFeedback {
  const { websiteId, businessName, fullDomainUrl, res } = params;
  const recordingFailed = res.storageCleanupRecordingFailed === true;
  const recordingErrorCode = res.storageCleanupRecordingErrorCode;
  const isMissingCleanupJob = recordingFailed && recordingErrorCode === 'CLEANUP_JOB_NOT_FOUND';

  const hasStaleLeaseRejection =
    res.staleLeaseRejected === true || (res.rejectedReservationPaths?.length ?? 0) > 0;
  const hasFailedPaths = (res.failedStoragePaths?.length ?? 0) > 0;
  const hasManualPaths = (res.manualReviewAssetPaths?.length ?? 0) > 0;
  const hasConcurrentConflicts = (res.concurrentReferenceConflicts?.length ?? 0) > 0;
  const hasWarning = Boolean(
    res.storageCleanupWarning && res.storageCleanupWarning.trim().length > 0
  );

  const isCleanNoCleanupSkipped =
    res.storageCleanupStatus === 'skipped' &&
    res.storageCleanupSkipped === true &&
    !recordingFailed &&
    !recordingErrorCode &&
    !hasStaleLeaseRejection &&
    !hasFailedPaths &&
    !hasConcurrentConflicts &&
    res.manualReviewRequired !== true &&
    !hasManualPaths &&
    !hasWarning;

  const needsStorageRetry =
    !isCleanNoCleanupSkipped &&
    (res.storageCleanupStatus === 'partial_failed' ||
      res.storageCleanupStatus === 'skipped' ||
      hasFailedPaths);
  const hasUnexpectedBucket =
    (res.erasureReport?.storageBuckets?.unexpectedBuckets?.length ?? 0) > 0 ||
    res.erasureReport?.storageBuckets?.discoveryOk === false;
  const needsManualReview =
    res.manualReviewRequired === true ||
    res.storageCleanupStatus === 'manual_review_required' ||
    hasStaleLeaseRejection ||
    hasManualPaths ||
    hasUnexpectedBucket;
  const hasUnresolvedWarning =
    needsStorageRetry || needsManualReview || hasWarning || hasConcurrentConflicts;

  const storeSummary = res.deletedStoreId
    ? 'Exclusive store and all associated store records were deleted.'
    : res.isSharedStore || res.storePreserved
    ? 'Shared merchant store and surviving sibling website data were preserved.'
    : 'Website record deleted.';
  const storageSummary =
    typeof res.deletedStorageObjects === 'number' && res.deletedStorageObjects > 0
      ? ` Removed ${res.deletedStorageObjects} exclusive storage file(s).`
      : '';
  const warningNote =
    res.storageCleanupWarning && !(res.message || '').includes(res.storageCleanupWarning)
      ? ` ${res.storageCleanupWarning}`
      : '';

  const finalOutcome = resolveFinalErasureOutcome({
    finalErasureOutcome: res.finalErasureOutcome,
    storageCleanupStatus: res.storageCleanupStatus,
    storageCleanupSkipped: res.storageCleanupSkipped,
    manualReviewRequired: res.manualReviewRequired,
    manualReviewAssetPaths: res.manualReviewAssetPaths,
    failedStoragePaths: res.failedStoragePaths,
    concurrentReferenceConflicts: res.concurrentReferenceConflicts,
    storageCleanupRecordingFailed: res.storageCleanupRecordingFailed,
    storageCleanupRecordingErrorCode: res.storageCleanupRecordingErrorCode,
    staleLeaseRejected: res.staleLeaseRejected,
    rejectedReservationPaths: res.rejectedReservationPaths,
    storageCleanupWarning: res.storageCleanupWarning,
    erasureReport: res.erasureReport,
    finalVerification: res.finalVerification,
  });

  if (recordingFailed) {
    const codeTag = recordingErrorCode ? ` (${recordingErrorCode})` : '';
    const detail = isMissingCleanupJob
      ? `Website database deletion committed, and Storage cleanup may already have run${storageSummary} Recording failed because no cleanup job record exists (CLEANUP_JOB_NOT_FOUND). Manual database and Storage inspection is required; retry is unavailable.${warningNote}`
      : `Website database deletion committed, and Storage cleanup may already have run${storageSummary} Recording the cleanup result failed${codeTag}. Retry recording or inspect the cleanup job manually.${warningNote}`;

    return {
      websiteId,
      tone: 'warning',
      finalOutcome: 'MANUAL_REVIEW_REQUIRED',
      title: isMissingCleanupJob
        ? `Cleanup Executed — Result Not Recorded (Manual Inspection Required) (${fullDomainUrl})`
        : `Cleanup Executed — Result Not Recorded (${fullDomainUrl})`,
      detail,
      cleanupStatus: res.storageCleanupStatus,
      canRetryStorageCleanup: !isMissingCleanupJob,
      manualReviewAssetPaths: res.manualReviewAssetPaths,
      storageCleanupRecordingFailed: true,
      storageCleanupRecordingErrorCode: recordingErrorCode,
    };
  }

  return {
    websiteId,
    tone: hasUnresolvedWarning ? 'warning' : 'success',
    finalOutcome,
    title: needsStorageRetry
      ? `Website Deleted — Storage Cleanup Needs Retry (${fullDomainUrl})`
      : needsManualReview
      ? `Website Deleted — Uncertain Storage Assets Held for Manual Review (${fullDomainUrl})`
      : hasUnresolvedWarning
      ? `Website Deleted — Storage Cleanup Warning (${fullDomainUrl})`
      : `Permanently Deleted: ${businessName} (${fullDomainUrl})`,
    detail: isCleanNoCleanupSkipped
      ? `${res.message || storeSummary} No storage cleanup paths were present; no cleanup job record was required.`
      : `${res.message || storeSummary}${storageSummary}${warningNote}`,
    cleanupStatus: res.storageCleanupStatus,
    canRetryStorageCleanup: needsStorageRetry || needsManualReview,
    manualReviewAssetPaths: res.manualReviewAssetPaths,
  };
}

export function buildStorageCleanupRetryWorkflowFeedback(params: {
  websiteId: string;
  label?: string;
  res: AdminStorageCleanupRetryResult;
}): WebsiteCleanupWorkflowFeedback {
  const { websiteId, label, res } = params;
  const suffix = label ? ` (${label})` : '';
  const recordingFailed =
    res.storageCleanupRecordingFailed === true || res.code === 'STORAGE_CLEANUP_RECORDING_FAILED';
  const recordingErrorCode = res.storageCleanupRecordingErrorCode;
  const isMissingCleanupJob = recordingFailed && recordingErrorCode === 'CLEANUP_JOB_NOT_FOUND';

  const hasStaleLeaseRejection =
    res.staleLeaseRejected === true || (res.rejectedReservationPaths?.length ?? 0) > 0;
  const hasFailedPaths = (res.failedStoragePaths?.length ?? 0) > 0;
  const hasManualPaths = (res.manualReviewAssetPaths?.length ?? 0) > 0;
  const hasConcurrentConflicts = (res.concurrentReferenceConflicts?.length ?? 0) > 0;
  const hasWarning = Boolean(
    res.storageCleanupWarning && res.storageCleanupWarning.trim().length > 0
  );

  const stillNeedsRetry =
    !res.success ||
    res.cleanupStatus === 'partial_failed' ||
    res.cleanupStatus === 'skipped' ||
    hasFailedPaths;
  const hasUnexpectedBucket =
    (res.erasureReport?.storageBuckets?.unexpectedBuckets?.length ?? 0) > 0 ||
    res.erasureReport?.storageBuckets?.discoveryOk === false;
  const needsManualReview =
    res.manualReviewRequired === true ||
    res.cleanupStatus === 'manual_review_required' ||
    hasStaleLeaseRejection ||
    hasManualPaths ||
    hasUnexpectedBucket;
  const hasUnresolvedWarning =
    stillNeedsRetry || needsManualReview || hasWarning || hasConcurrentConflicts;

  const detail =
    res.storageCleanupWarning && !(res.message || '').includes(res.storageCleanupWarning)
      ? `${res.message} (${res.storageCleanupWarning})`
      : res.message;

  const finalOutcome = !res.success
    ? 'MANUAL_REVIEW_REQUIRED'
    : resolveFinalErasureOutcome({
        finalErasureOutcome: res.finalErasureOutcome,
        storageCleanupStatus: res.cleanupStatus,
        manualReviewRequired: res.manualReviewRequired,
        manualReviewAssetPaths: res.manualReviewAssetPaths,
        failedStoragePaths: res.failedStoragePaths,
        concurrentReferenceConflicts: res.concurrentReferenceConflicts,
        storageCleanupRecordingFailed: res.storageCleanupRecordingFailed,
        storageCleanupRecordingErrorCode: res.storageCleanupRecordingErrorCode,
        staleLeaseRejected: res.staleLeaseRejected,
        rejectedReservationPaths: res.rejectedReservationPaths,
        storageCleanupWarning: res.storageCleanupWarning,
        erasureReport: res.erasureReport,
        finalVerification: res.finalVerification,
      });

  if (recordingFailed) {
    return {
      websiteId,
      tone: res.success ? 'warning' : 'error',
      finalOutcome: 'MANUAL_REVIEW_REQUIRED',
      title: isMissingCleanupJob
        ? `Cleanup Executed — Result Not Recorded (Manual Inspection Required)${suffix}`
        : `Cleanup Executed — Result Not Recorded${suffix}`,
      detail: isMissingCleanupJob
        ? `${detail} Manual database and Storage inspection is required; retry is disabled because no cleanup job record exists.`
        : detail,
      cleanupStatus: res.cleanupStatus,
      canRetryStorageCleanup: !isMissingCleanupJob,
      manualReviewAssetPaths: res.manualReviewAssetPaths,
      storageCleanupRecordingFailed: true,
      storageCleanupRecordingErrorCode: recordingErrorCode,
    };
  }

  return {
    websiteId,
    tone: !res.success ? 'error' : hasUnresolvedWarning ? 'warning' : 'success',
    finalOutcome,
    title: !res.success
      ? `Storage Cleanup Retry Failed${suffix}`
      : stillNeedsRetry
      ? `Storage Cleanup Partially Pending${suffix}`
      : needsManualReview
      ? `Manual Storage Review Required${suffix}`
      : hasUnresolvedWarning
      ? `Storage Cleanup Completed With Warnings${suffix}`
      : `Storage Cleanup Completed${suffix}`,
    detail,
    cleanupStatus: res.cleanupStatus,
    canRetryStorageCleanup: stillNeedsRetry || needsManualReview,
    manualReviewAssetPaths: res.manualReviewAssetPaths,
  };
}

export interface StorageCleanupJobAlertClassification {
  pendingCount: number;
  manualCount: number;
  abortedCount: number;
  postDeleteDanglingCount: number;
  hasPreDeleteAbort: boolean;
  hasPostDeleteDangling: boolean;
  hasUncertainOwnership: boolean;
  showRetryButton: boolean;
  retryButtonLabel: string;
  primaryBadgeLabel: string;
  primaryBadgeTone: 'rose' | 'amber' | 'neutral';
}

export function classifyStorageCleanupJobAlerts(
  job: Pick<
    WebsiteStorageCleanupJob,
    | 'cleanupStatus'
    | 'failedObjectPaths'
    | 'manualReviewPaths'
    | 'abortedReferencePaths'
    | 'postDeleteReferencedPaths'
    | 'hasPostDeleteDanglingReferences'
  >
): StorageCleanupJobAlertClassification {
  const pendingCount = Array.isArray(job.failedObjectPaths) ? job.failedObjectPaths.length : 0;
  const manualCount = Array.isArray(job.manualReviewPaths) ? job.manualReviewPaths.length : 0;
  const abortedCount = Array.isArray(job.abortedReferencePaths)
    ? job.abortedReferencePaths.length
    : 0;
  const postDeleteDanglingCount = Array.isArray(job.postDeleteReferencedPaths)
    ? job.postDeleteReferencedPaths.length
    : 0;
  const hasPreDeleteAbort = abortedCount > 0;
  const hasPostDeleteDangling =
    postDeleteDanglingCount > 0 || job.hasPostDeleteDanglingReferences === true;
  const hasUncertainOwnership = manualCount > 0;
  const showRetryButton = !(
    job.cleanupStatus === 'completed' &&
    pendingCount === 0 &&
    manualCount === 0
  );
  const retryButtonLabel =
    pendingCount === 0 && manualCount > 0 ? 'Re-verify Cleanup' : 'Retry Cleanup';

  if (hasPostDeleteDangling) {
    return {
      pendingCount,
      manualCount,
      abortedCount,
      postDeleteDanglingCount,
      hasPreDeleteAbort,
      hasPostDeleteDangling,
      hasUncertainOwnership,
      showRetryButton,
      retryButtonLabel,
      primaryBadgeLabel: 'Dangling Post-Delete Reference',
      primaryBadgeTone: 'rose',
    };
  }

  if (hasPreDeleteAbort) {
    return {
      pendingCount,
      manualCount,
      abortedCount,
      postDeleteDanglingCount,
      hasPreDeleteAbort,
      hasPostDeleteDangling,
      hasUncertainOwnership,
      showRetryButton,
      retryButtonLabel,
      primaryBadgeLabel: 'Deletion Aborted — Object Preserved',
      primaryBadgeTone: 'amber',
    };
  }

  return {
    pendingCount,
    manualCount,
    abortedCount,
    postDeleteDanglingCount,
    hasPreDeleteAbort,
    hasPostDeleteDangling,
    hasUncertainOwnership,
    showRetryButton,
    retryButtonLabel,
    primaryBadgeLabel: job.cleanupStatus.replace(/_/g, ' '),
    primaryBadgeTone: pendingCount > 0 || manualCount > 0 ? 'amber' : 'neutral',
  };
}

