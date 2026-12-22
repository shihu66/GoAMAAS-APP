import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';

import {
  recordStorageCleanupResultBestEffort,
  buildStorageCleanupRetryResponse,
  buildDeleteRecordingOutcome,
} from '../api/admin-website-action.ts';
import {
  mapAdminWebsiteActionApiBody,
  getRetryStorageCleanupToastVariant,
  getDeleteWebsiteToastVariant,
  buildWebsiteDeleteWorkflowFeedback,
  buildStorageCleanupRetryWorkflowFeedback,
} from '../src/lib/storageCleanupFeedback.ts';

const originalFetch = globalThis.fetch;
const SAMPLE_WEBSITE_ID = '11111111-1111-4111-8111-111111111111';
const SAMPLE_ADMIN_ID = '22222222-2222-4222-8222-222222222222';
const SUPABASE_URL = 'https://umiheyukaddfaupsyooh.supabase.co';
const SERVICE_HEADERS = {
  Authorization: 'Bearer test-service-key',
  apikey: 'test-service-key',
  'Content-Type': 'application/json',
};

const baseParams = {
  websiteId: SAMPLE_WEBSITE_ID,
  adminId: SAMPLE_ADMIN_ID,
  status: 'completed' as const,
  deletedCount: 3,
  deletedPaths: ['owner/site/a.png', 'owner/site/b.png', 'owner/site/c.png'],
  failedPaths: [],
  manualReviewPaths: [],
  error: null,
};

afterEach(() => {
  globalThis.fetch = originalFetch;
});

describe('recordStorageCleanupResultBestEffort', () => {
  it('a. treats HTTP 200 with { success: false } as recording failure and preserves code/message', async () => {
    globalThis.fetch = async () =>
      new Response(
        JSON.stringify({
          success: false,
          code: 'CLEANUP_JOB_NOT_FOUND',
          message: 'No deleted-website storage cleanup record exists for this website ID.',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );

    const result = await recordStorageCleanupResultBestEffort(
      SUPABASE_URL,
      SERVICE_HEADERS,
      baseParams
    );

    assert.equal(result.recorded, false);
    assert.equal(result.failureCode, 'CLEANUP_JOB_NOT_FOUND');
    assert.match(result.failureMessage || '', /No deleted-website storage cleanup record exists/i);
    assert.deepEqual(result.lateConcurrentReferencePaths, []);
  });

  it('a2. treats HTTP 200 without boolean success: true as recording failure', async () => {
    globalThis.fetch = async () =>
      new Response(JSON.stringify({ ok: true, cleanupStatus: 'completed' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });

    const result = await recordStorageCleanupResultBestEffort(
      SUPABASE_URL,
      SERVICE_HEADERS,
      baseParams
    );

    assert.equal(result.recorded, false);
    assert.equal(result.failureCode, 'RECORDING_RPC_REJECTED');
  });

  it('b. treats HTTP 200 with { success: true } as recorded and maps metadata', async () => {
    globalThis.fetch = async () =>
      new Response(
        JSON.stringify({
          success: true,
          idempotent: false,
          cleanupStatus: 'completed',
          deletedObjectsCount: 3,
          manualReviewRequired: false,
          manualReviewPaths: [],
          lateConcurrentReferencePaths: ['owner/site/late.png'],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );

    const result = await recordStorageCleanupResultBestEffort(
      SUPABASE_URL,
      SERVICE_HEADERS,
      baseParams
    );

    assert.equal(result.recorded, true);
    assert.equal(result.cleanupStatus, 'completed');
    assert.equal(result.deletedObjectsCount, 3);
    assert.equal(result.manualReviewRequired, false);
    assert.deepEqual(result.manualReviewPaths, []);
    assert.deepEqual(result.lateConcurrentReferencePaths, ['owner/site/late.png']);
    assert.equal(result.failureCode, undefined);
  });

  it('c. treats HTTP 500 as recording failure and preserves server error details', async () => {
    globalThis.fetch = async () =>
      new Response(
        JSON.stringify({ code: 'PGRST301', message: 'Database temporarily unavailable' }),
        { status: 500, headers: { 'Content-Type': 'application/json' } }
      );

    const result = await recordStorageCleanupResultBestEffort(
      SUPABASE_URL,
      SERVICE_HEADERS,
      baseParams
    );

    assert.equal(result.recorded, false);
    assert.equal(result.failureCode, 'PGRST301');
    assert.equal(result.failureMessage, 'Database temporarily unavailable');
  });

  it('c2. falls back to HTTP_500 when HTTP 500 body is non-JSON', async () => {
    globalThis.fetch = async () => new Response('Internal Server Error', { status: 500 });

    const result = await recordStorageCleanupResultBestEffort(
      SUPABASE_URL,
      SERVICE_HEADERS,
      baseParams
    );

    assert.equal(result.recorded, false);
    assert.equal(result.failureCode, 'HTTP_500');
  });

  it('d. handles malformed JSON, empty body, and non-object JSON safely', async () => {
    for (const raw of ['{invalid json', '', '   ', 'null', '[]', '"ok"']) {
      globalThis.fetch = async () =>
        new Response(raw, { status: 200, headers: { 'Content-Type': 'application/json' } });

      const result = await recordStorageCleanupResultBestEffort(
        SUPABASE_URL,
        SERVICE_HEADERS,
        baseParams
      );

      assert.equal(result.recorded, false);
      assert.equal(result.failureCode, 'MALFORMED_RECORDING_RESPONSE');
    }
  });

  it('e. handles network timeout (AbortError) and generic network errors safely', async () => {
    globalThis.fetch = async () => {
      const err = new Error('The operation was aborted.');
      err.name = 'AbortError';
      throw err;
    };

    const timeoutRes = await recordStorageCleanupResultBestEffort(
      SUPABASE_URL,
      SERVICE_HEADERS,
      baseParams
    );
    assert.equal(timeoutRes.recorded, false);
    assert.equal(timeoutRes.failureCode, 'RECORDING_RPC_TIMEOUT');

    globalThis.fetch = async () => {
      throw new Error('fetch failed: ECONNRESET');
    };
    const netRes = await recordStorageCleanupResultBestEffort(
      SUPABASE_URL,
      SERVICE_HEADERS,
      baseParams
    );
    assert.equal(netRes.recorded, false);
    assert.equal(netRes.failureCode, 'RECORDING_RPC_NETWORK_ERROR');
    assert.match(netRes.failureMessage || '', /ECONNRESET/);
  });
});

describe('f. end-to-end propagation: API -> client mapping -> AppContext -> AdminDashboardPage', () => {
  it('retry: completed Storage deletion + transient DB recording failure never returns STORAGE_CLEANUP_COMPLETED and keeps retry enabled', () => {
    const apiPayload = buildStorageCleanupRetryResponse({
      websiteId: SAMPLE_WEBSITE_ID,
      finalStatus: 'completed',
      recordRes: {
        recorded: false,
        failureCode: 'RECORDING_RPC_TIMEOUT',
        failureMessage: 'Request timed out',
        lateConcurrentReferencePaths: [],
      },
      deletedCount: 3,
      failedPaths: [],
      finalManualArr: [],
      finalManualRequired: false,
      finalPreservedArr: [],
      concurrentConflicts: [],
    });

    assert.equal(apiPayload.code, 'STORAGE_CLEANUP_RECORDING_FAILED');
    assert.notEqual(apiPayload.code, 'STORAGE_CLEANUP_COMPLETED');
    assert.equal(apiPayload.cleanupStatus, 'partial_failed');
    assert.equal(apiPayload.storageCleanupRecordingFailed, true);
    assert.equal(apiPayload.storageCleanupRecordingErrorCode, 'RECORDING_RPC_TIMEOUT');
    assert.match(apiPayload.storageCleanupWarning || '', /6-state reservation model/i);
    assert.match(apiPayload.storageCleanupWarning || '', /remain blocked until confirmed deleted or resolved by operator review/i);
    assert.doesNotMatch(apiPayload.storageCleanupWarning || '', /expire according to their TTL/i);
    assert.doesNotMatch(apiPayload.message, /expire according to their TTL/i);

    const mapped = mapAdminWebsiteActionApiBody(true, apiPayload);
    assert.equal(mapped.storageCleanupRecordingFailed, true);
    assert.equal(mapped.storageCleanupRecordingErrorCode, 'RECORDING_RPC_TIMEOUT');
    assert.equal(mapped.cleanupStatus, 'partial_failed');

    const toastVariant = getRetryStorageCleanupToastVariant(mapped);
    assert.equal(toastVariant, 'warning');

    const feedback = buildStorageCleanupRetryWorkflowFeedback({
      websiteId: SAMPLE_WEBSITE_ID,
      label: 'zz-test.amaas.xyz',
      res: {
        success: mapped.success,
        message: mapped.message,
        code: mapped.code,
        cleanupStatus: mapped.cleanupStatus,
        deletedStorageObjects: mapped.deletedStorageObjects,
        failedStoragePaths: mapped.failedStoragePaths,
        manualReviewRequired: mapped.manualReviewRequired,
        manualReviewAssetPaths: mapped.manualReviewAssetPaths,
        storageCleanupWarning: mapped.storageCleanupWarning,
        storageCleanupRecordingFailed: mapped.storageCleanupRecordingFailed,
        storageCleanupRecordingErrorCode: mapped.storageCleanupRecordingErrorCode,
      },
    });

    assert.equal(feedback.tone, 'warning');
    assert.match(feedback.title, /Cleanup Executed — Result Not Recorded/i);
    assert.equal(feedback.canRetryStorageCleanup, true);
    assert.equal(feedback.storageCleanupRecordingFailed, true);
    assert.equal(feedback.storageCleanupRecordingErrorCode, 'RECORDING_RPC_TIMEOUT');
  });

  it('retry: CLEANUP_JOB_NOT_FOUND produces manual-inspection warning and disables retry', () => {
    const apiPayload = buildStorageCleanupRetryResponse({
      websiteId: SAMPLE_WEBSITE_ID,
      finalStatus: 'completed',
      recordRes: {
        recorded: false,
        failureCode: 'CLEANUP_JOB_NOT_FOUND',
        failureMessage: 'No deleted-website storage cleanup record exists.',
        lateConcurrentReferencePaths: [],
      },
      deletedCount: 1,
      failedPaths: [],
      finalManualArr: [],
      finalManualRequired: false,
      finalPreservedArr: [],
      concurrentConflicts: [],
    });

    assert.equal(apiPayload.code, 'STORAGE_CLEANUP_RECORDING_FAILED');
    assert.equal(apiPayload.cleanupStatus, 'manual_review_required');
    assert.equal(apiPayload.manualReviewRequired, true);
    assert.equal(apiPayload.storageCleanupRecordingFailed, true);
    assert.equal(apiPayload.storageCleanupRecordingErrorCode, 'CLEANUP_JOB_NOT_FOUND');

    const mapped = mapAdminWebsiteActionApiBody(true, apiPayload);
    assert.equal(getRetryStorageCleanupToastVariant(mapped), 'warning');

    const feedback = buildStorageCleanupRetryWorkflowFeedback({
      websiteId: SAMPLE_WEBSITE_ID,
      res: {
        success: mapped.success,
        message: mapped.message,
        code: mapped.code,
        cleanupStatus: mapped.cleanupStatus,
        manualReviewRequired: mapped.manualReviewRequired,
        storageCleanupWarning: mapped.storageCleanupWarning,
        storageCleanupRecordingFailed: mapped.storageCleanupRecordingFailed,
        storageCleanupRecordingErrorCode: mapped.storageCleanupRecordingErrorCode,
      },
    });

    assert.equal(feedback.tone, 'warning');
    assert.match(feedback.title, /Manual Inspection Required/i);
    assert.equal(feedback.canRetryStorageCleanup, false);
    assert.match(feedback.detail, /CLEANUP_JOB_NOT_FOUND/);
  });

  it('delete: unrecorded cleanup preserves committed deletion while surfacing warning and disabling retry on CLEANUP_JOB_NOT_FOUND', () => {
    const outcome = buildDeleteRecordingOutcome({
      cleanupRecordedStatus: 'completed',
      deletedCount: 2,
      manualReviewRequired: false,
      recordRes: {
        recorded: false,
        failureCode: 'CLEANUP_JOB_NOT_FOUND',
        failureMessage: 'No job row',
        lateConcurrentReferencePaths: [],
      },
    });

    assert.equal(outcome.storageCleanupStatus, 'manual_review_required');
    assert.equal(outcome.manualReviewRequired, true);
    assert.equal(outcome.storageCleanupRecordingFailed, true);
    assert.equal(outcome.storageCleanupRecordingErrorCode, 'CLEANUP_JOB_NOT_FOUND');
    assert.match(outcome.storageCleanupWarning || '', /Database deletion committed/i);
    assert.match(outcome.storageCleanupWarning || '', /6-state reservation model/i);
    assert.match(outcome.storageCleanupWarning || '', /remain blocked until confirmed deleted or resolved by operator review/i);
    assert.doesNotMatch(outcome.storageCleanupWarning || '', /expire according to their TTL/i);

    const mapped = mapAdminWebsiteActionApiBody(true, {
      ok: true,
      success: true,
      code: 'DELETED',
      message: 'Website deleted.',
      deletedStorageObjects: 2,
      ...outcome,
    });

    assert.equal(mapped.success, true);
    assert.equal(mapped.code, 'DELETED');
    assert.equal(mapped.storageCleanupRecordingFailed, true);
    assert.equal(mapped.storageCleanupRecordingErrorCode, 'CLEANUP_JOB_NOT_FOUND');
    assert.equal(getDeleteWebsiteToastVariant(mapped), 'warning');

    const feedback = buildWebsiteDeleteWorkflowFeedback({
      websiteId: SAMPLE_WEBSITE_ID,
      businessName: 'Test Biz',
      fullDomainUrl: 'zz-test.amaas.xyz',
      res: {
        success: true,
        code: mapped.code,
        message: mapped.message,
        deletedStorageObjects: mapped.deletedStorageObjects,
        storageCleanupStatus: mapped.storageCleanupStatus,
        manualReviewRequired: mapped.manualReviewRequired,
        storageCleanupWarning: mapped.storageCleanupWarning,
        storageCleanupRecordingFailed: mapped.storageCleanupRecordingFailed,
        storageCleanupRecordingErrorCode: mapped.storageCleanupRecordingErrorCode,
      },
    });

    assert.equal(feedback.tone, 'warning');
    assert.match(feedback.title, /Cleanup Executed — Result Not Recorded/i);
    assert.match(feedback.title, /Manual Inspection Required/i);
    assert.equal(feedback.canRetryStorageCleanup, false);
    assert.match(feedback.detail, /database deletion committed/i);
  });

  it('delete + retry: normal recorded completion stays green/success with no recording failure flag', () => {
    const retryPayload = buildStorageCleanupRetryResponse({
      websiteId: SAMPLE_WEBSITE_ID,
      finalStatus: 'completed',
      recordRes: {
        recorded: true,
        cleanupStatus: 'completed',
        deletedObjectsCount: 2,
        manualReviewRequired: false,
        manualReviewPaths: [],
        lateConcurrentReferencePaths: [],
      },
      deletedCount: 2,
      failedPaths: [],
      finalManualArr: [],
      finalManualRequired: false,
      finalPreservedArr: [],
      concurrentConflicts: [],
    });

    assert.equal(retryPayload.code, 'STORAGE_CLEANUP_COMPLETED');
    assert.equal(retryPayload.cleanupStatus, 'completed');
    assert.equal('storageCleanupRecordingFailed' in retryPayload, false);

    const mapped = mapAdminWebsiteActionApiBody(true, retryPayload);
    assert.equal(getRetryStorageCleanupToastVariant(mapped), 'success');
    const feedback = buildStorageCleanupRetryWorkflowFeedback({
      websiteId: SAMPLE_WEBSITE_ID,
      res: {
        success: mapped.success,
        message: mapped.message,
        code: mapped.code,
        cleanupStatus: mapped.cleanupStatus,
      },
    });
    assert.equal(feedback.tone, 'success');
    assert.equal(feedback.canRetryStorageCleanup, false);
  });

  it('manual_review_required retry message accurately describes 6-state operator-resolved reservations and never claims TTL auto-expiry', () => {
    const retryPayload = buildStorageCleanupRetryResponse({
      websiteId: SAMPLE_WEBSITE_ID,
      finalStatus: 'manual_review_required',
      recordRes: {
        recorded: true,
        cleanupStatus: 'manual_review_required',
        deletedObjectsCount: 0,
        manualReviewRequired: true,
        manualReviewPaths: ['owner/general/ambiguous.png'],
        lateConcurrentReferencePaths: [],
      },
      deletedCount: 0,
      failedPaths: [],
      finalManualArr: ['owner/general/ambiguous.png'],
      finalManualRequired: true,
      finalPreservedArr: [],
      concurrentConflicts: [],
    });

    assert.equal(retryPayload.code, 'STORAGE_CLEANUP_MANUAL_REVIEW_REQUIRED');
    assert.equal(retryPayload.cleanupStatus, 'manual_review_required');
    assert.doesNotMatch(retryPayload.message, /expire according to their TTL/i);
    assert.match(retryPayload.message, /6-state reservation model/i);
    assert.match(retryPayload.message, /remain blocked until confirmed deleted or resolved by operator review/i);

    const mapped = mapAdminWebsiteActionApiBody(true, retryPayload);
    assert.equal(getRetryStorageCleanupToastVariant(mapped), 'warning');

    assert.equal(
      getRetryStorageCleanupToastVariant({
        code: 'STORAGE_CLEANUP_COMPLETED',
        cleanupStatus: 'completed',
        storageCleanupRecordingErrorCode: 'PGRST301',
      }),
      'warning'
    );
    assert.equal(
      getDeleteWebsiteToastVariant({
        storageCleanupStatus: 'completed',
        storageCleanupRecordingErrorCode: 'PGRST301',
      }),
      'warning'
    );
  });
});
