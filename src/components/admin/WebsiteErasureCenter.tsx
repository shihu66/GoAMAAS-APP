import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Database,
  Eye,
  FileWarning,
  HardDrive,
  Info,
  Loader2,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import type {
  ErasureBlockingReference,
  ErasureJobDiagnosticsResult,
  ErasureJobSummary,
  ErasureObjectDiagnostic,
  ErasureSchemaAudit,
} from '../../types';
import {
  DATABASE_TABLE_ERASURE_INVENTORY,
  ERASURE_COMPLIANCE_PRINCIPLE,
  GLOBAL_ACCOUNT_RETENTION_POLICY,
  IMMUTABLE_BACKUP_POLICY,
  LEGALLY_RETAINED_RECORD_POLICIES,
  buildErasureComplianceBreakdown,
  type WebsiteErasureReport,
} from '../../lib/websiteErasure';
import {
  formatRateLimitWaitMessage,
  getCooldownRemainingSec,
} from '../../lib/requestCoordinator';
import { Modal } from '../ui/Modal';
import { EmptyState } from '../ui/EmptyState';

const DIAG_LOCAL_CACHE_TTL_MS = 15_000;

type ErasureFilterTab = 'all' | 'manual_review' | 'failed' | 'in_progress' | 'completed';

const STATUS_TABS: ReadonlyArray<{ id: ErasureFilterTab; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'manual_review', label: 'Manual Review' },
  { id: 'failed', label: 'Failed' },
  { id: 'in_progress', label: 'In Progress' },
  { id: 'completed', label: 'Completed' },
];

function formatDateTimeShort(iso?: string | null): string {
  if (!iso) return '—';
  const parsed = Date.parse(iso);
  if (!Number.isFinite(parsed)) return String(iso);
  return new Date(parsed).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function getJobStatusMeta(job: ErasureJobSummary): {
  label: string;
  textClass: string;
  icon: 'ok' | 'warn' | 'err' | 'pending';
} {
  if (job.cleanupStatus === 'completed' && job.fullyErasedVerified) {
    return {
      label: 'Completed · Verified',
      textClass: 'text-emerald-700 dark:text-emerald-400',
      icon: 'ok',
    };
  }
  if (job.cleanupStatus === 'skipped' && job.source === 'audit_log_only') {
    return {
      label: 'Completed · No Storage',
      textClass: 'text-emerald-700 dark:text-emerald-400',
      icon: 'ok',
    };
  }
  if (job.cleanupStatus === 'manual_review_required' || job.manualReviewRequired) {
    return {
      label: 'Manual Review Required',
      textClass: 'text-amber-700 dark:text-amber-400',
      icon: 'warn',
    };
  }
  if (job.cleanupStatus === 'partial_failed') {
    return {
      label: 'Partial Failed',
      textClass: 'text-rose-700 dark:text-rose-400',
      icon: 'err',
    };
  }
  if (job.cleanupStatus === 'pending') {
    return {
      label: 'In Progress · Queued',
      textClass: 'text-blue-700 dark:text-blue-400',
      icon: 'pending',
    };
  }
  return {
    label: job.cleanupStatus.replace(/_/g, ' '),
    textClass: 'text-slate-600 dark:text-slate-300',
    icon: 'ok',
  };
}

function getObjectStateMeta(state: ErasureObjectDiagnostic['state']): {
  label: string;
  textClass: string;
} {
  switch (state) {
    case 'deleted':
      return { label: 'Deleted', textClass: 'text-emerald-700 dark:text-emerald-400' };
    case 'preserved_shared_reference':
      return { label: 'Retained (Shared Ref)', textClass: 'text-slate-600 dark:text-slate-300' };
    case 'failed_retryable':
      return { label: 'Failed (Retryable)', textClass: 'text-rose-700 dark:text-rose-400' };
    case 'queued_cleanup':
      return { label: 'Queued Cleanup', textClass: 'text-blue-700 dark:text-blue-400' };
    case 'manual_review_blocked':
    default:
      return { label: 'Manual Review Blocked', textClass: 'text-amber-700 dark:text-amber-400' };
  }
}

export const WebsiteErasureCenter: React.FC<{ isOnline: boolean }> = ({ isOnline }) => {
  const {
    fetchAllWebsiteErasureJobs,
    fetchWebsiteErasureDiagnostics,
    reverifyWebsiteErasureJob,
    retryWebsiteStorageCleanup,
  } = useApp();

  const [statusFilter, setStatusFilter] = useState<ErasureFilterTab>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [jobs, setJobs] = useState<ErasureJobSummary[]>([]);
  const [schemaAudit, setSchemaAudit] = useState<ErasureSchemaAudit>({
    uninventoriedTables: [],
    uninventoriedCount: 0,
  });
  const [storageBuckets, setStorageBuckets] =
    useState<WebsiteErasureReport['storageBuckets'] | null>(null);
  const [isLoadingJobs, setIsLoadingJobs] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Selected job inspector & resolution modal
  const [selectedWebsiteId, setSelectedWebsiteId] = useState<string | null>(null);
  const [diagnostics, setDiagnostics] = useState<ErasureJobDiagnosticsResult | null>(null);
  const [isLoadingDiag, setIsLoadingDiag] = useState(false);
  const [selectedObjectPaths, setSelectedObjectPaths] = useState<string[]>([]);
  const [reverifyReason, setReverifyReason] = useState('');
  const [isReverifying, setIsReverifying] = useState(false);
  const [isRetryingWebsiteId, setIsRetryingWebsiteId] = useState<string | null>(null);
  const [lastReverifyResult, setLastReverifyResult] = useState<{
    reverifiedPaths: string[];
    stillBlocked: Array<{
      objectPath: string;
      code: string;
      reason: string;
      references?: ErasureBlockingReference[];
    }>;
    message: string;
  } | null>(null);
  const [showInventoryDrawer, setShowInventoryDrawer] = useState(false);

  const actionsRef = useRef({
    fetchAllWebsiteErasureJobs,
    fetchWebsiteErasureDiagnostics,
    reverifyWebsiteErasureJob,
    retryWebsiteStorageCleanup,
  });
  useEffect(() => {
    actionsRef.current = {
      fetchAllWebsiteErasureJobs,
      fetchWebsiteErasureDiagnostics,
      reverifyWebsiteErasureJob,
      retryWebsiteStorageCleanup,
    };
  }, [
    fetchAllWebsiteErasureJobs,
    fetchWebsiteErasureDiagnostics,
    reverifyWebsiteErasureJob,
    retryWebsiteStorageCleanup,
  ]);

  const jobsSeqRef = useRef(0);
  const diagSeqRef = useRef(0);
  const reverifyInFlightRef = useRef(false);
  const retryInFlightRef = useRef<string | null>(null);
  const diagCacheRef = useRef<
    Map<string, { data: ErasureJobDiagnosticsResult; fetchedAt: number }>
  >(new Map());

  const [rateLimitCooldownSec, setRateLimitCooldownSec] = useState(0);
  const [rateLimitMessage, setRateLimitMessage] = useState<string | null>(null);

  useEffect(() => {
    if (rateLimitCooldownSec <= 0) return;
    const timer = window.setInterval(() => {
      setRateLimitCooldownSec((prev) => {
        if (prev <= 1) {
          setRateLimitMessage(null);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [rateLimitCooldownSec]);

  const recordRateLimitFeedback = useCallback(
    (retryAfterSec?: number, fallbackMsg?: string, bucket?: string) => {
      const cooldownFromStore = bucket ? getCooldownRemainingSec(bucket) : 0;
      const waitSec = Math.max(retryAfterSec || 0, cooldownFromStore, 5);
      setRateLimitCooldownSec(waitSec);
      setRateLimitMessage(fallbackMsg || formatRateLimitWaitMessage(waitSec));
    },
    []
  );

  const loadJobs = useCallback(
    async (
      filterToLoad: ErasureFilterTab = statusFilter,
      options?: { forceRefresh?: boolean }
    ) => {
      const seq = ++jobsSeqRef.current;
      setIsLoadingJobs(true);
      setLoadError(null);
      const res = await actionsRef.current.fetchAllWebsiteErasureJobs(filterToLoad, 150, {
        forceRefresh: options?.forceRefresh,
      });
      if (seq !== jobsSeqRef.current) return;
      if (res.error) {
        setLoadError(res.error);
        if (res.statusCode === 429 || getCooldownRemainingSec('api:admin-action:read') > 0) {
          recordRateLimitFeedback(res.retryAfterSec, res.error, 'api:admin-action:read');
        }
      } else {
        setJobs(res.jobs);
        setSchemaAudit(res.schemaAudit);
        if (res.storageBuckets) {
          setStorageBuckets(res.storageBuckets);
        }
      }
      setIsLoadingJobs(false);
    },
    [recordRateLimitFeedback, statusFilter]
  );

  useEffect(() => {
    if (!isOnline) return;
    void loadJobs(statusFilter);
  }, [statusFilter, isOnline, loadJobs]);

  const openJobDiagnostics = async (
    websiteId: string,
    options?: { forceRefresh?: boolean }
  ) => {
    setSelectedWebsiteId(websiteId);
    setSelectedObjectPaths([]);
    setReverifyReason('');
    setLastReverifyResult(null);

    if (!options?.forceRefresh) {
      const cached = diagCacheRef.current.get(websiteId);
      if (cached && Date.now() - cached.fetchedAt < DIAG_LOCAL_CACHE_TTL_MS) {
        setDiagnostics(cached.data);
        setIsLoadingDiag(false);
        return;
      }
    }

    const seq = ++diagSeqRef.current;
    setIsLoadingDiag(true);
    const res = await actionsRef.current.fetchWebsiteErasureDiagnostics(websiteId, {
      forceRefresh: options?.forceRefresh,
    });
    if (seq !== diagSeqRef.current) return;
    setDiagnostics(res);
    setIsLoadingDiag(false);

    if (res.success) {
      diagCacheRef.current.set(websiteId, { data: res, fetchedAt: Date.now() });
    } else if (
      res.statusCode === 429 ||
      getCooldownRemainingSec('api:admin-action:diagnostics') > 0
    ) {
      recordRateLimitFeedback(
        res.retryAfterSec,
        res.message,
        'api:admin-action:diagnostics'
      );
    }
  };

  const handleRetryCleanup = async (websiteId: string) => {
    if (!isOnline || retryInFlightRef.current || rateLimitCooldownSec > 0) return;
    retryInFlightRef.current = websiteId;
    setIsRetryingWebsiteId(websiteId);
    try {
      const res = await actionsRef.current.retryWebsiteStorageCleanup(websiteId);
      if (res.statusCode === 429 || getCooldownRemainingSec('api:admin-action:reverify') > 0) {
        recordRateLimitFeedback(res.retryAfterSec, res.message, 'api:admin-action:reverify');
        return;
      }
      diagCacheRef.current.delete(websiteId);
      await loadJobs(statusFilter, { forceRefresh: true });
      if (selectedWebsiteId === websiteId) {
        const seq = ++diagSeqRef.current;
        const refreshed = await actionsRef.current.fetchWebsiteErasureDiagnostics(websiteId, {
          forceRefresh: true,
        });
        if (seq === diagSeqRef.current) {
          setDiagnostics(refreshed);
          if (refreshed.success) {
            diagCacheRef.current.set(websiteId, { data: refreshed, fetchedAt: Date.now() });
          }
        }
      }
    } finally {
      retryInFlightRef.current = null;
      setIsRetryingWebsiteId(null);
    }
  };

  const handleRequestFreshVerification = async () => {
    if (!selectedWebsiteId || !isOnline || reverifyInFlightRef.current || rateLimitCooldownSec > 0) {
      return;
    }
    const targetWebsiteId = selectedWebsiteId;
    reverifyInFlightRef.current = true;
    setIsReverifying(true);
    try {
      const targetPaths = selectedObjectPaths.length > 0 ? selectedObjectPaths : undefined;
      const res = await actionsRef.current.reverifyWebsiteErasureJob(targetWebsiteId, {
        objectPaths: targetPaths,
        reason: reverifyReason.trim() || undefined,
        autoRetryCleanup: true,
      });
      setLastReverifyResult({
        reverifiedPaths: res.reverifiedPaths || [],
        stillBlocked: res.stillBlocked || [],
        message: res.message,
      });
      if (res.statusCode === 429 || getCooldownRemainingSec('api:admin-action:reverify') > 0) {
        recordRateLimitFeedback(res.retryAfterSec, res.message, 'api:admin-action:reverify');
        return;
      }
      setSelectedObjectPaths([]);
      diagCacheRef.current.delete(targetWebsiteId);
      const seq = ++diagSeqRef.current;
      const refreshedDiag = await actionsRef.current.fetchWebsiteErasureDiagnostics(
        targetWebsiteId,
        { forceRefresh: true }
      );
      if (seq === diagSeqRef.current) {
        setDiagnostics(refreshedDiag);
        if (refreshedDiag.success) {
          diagCacheRef.current.set(targetWebsiteId, {
            data: refreshedDiag,
            fetchedAt: Date.now(),
          });
        }
      }
      await loadJobs(statusFilter, { forceRefresh: true });
    } finally {
      reverifyInFlightRef.current = false;
      setIsReverifying(false);
    }
  };

  const filteredJobs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return jobs;
    return jobs.filter((job) => {
      return (
        job.websiteId.toLowerCase().includes(q) ||
        job.subdomain.toLowerCase().includes(q) ||
        String(job.businessName || '').toLowerCase().includes(q) ||
        job.ownerUserId.toLowerCase().includes(q) ||
        job.manualReviewPaths.some((p) => p.toLowerCase().includes(q)) ||
        job.failedObjectPaths.some((p) => p.toLowerCase().includes(q))
      );
    });
  }, [jobs, searchQuery]);

  const metrics = useMemo(() => {
    let total = jobs.length;
    let verified = 0;
    let manualReview = 0;
    let failedOrPending = 0;
    for (const j of jobs) {
      if (j.fullyErasedVerified || (j.cleanupStatus === 'skipped' && j.source === 'audit_log_only')) {
        verified += 1;
      }
      if (j.cleanupStatus === 'manual_review_required' || j.manualReviewRequired) {
        manualReview += 1;
      } else if (j.cleanupStatus === 'partial_failed' || j.cleanupStatus === 'pending') {
        failedOrPending += 1;
      }
    }
    return { total, verified, manualReview, failedOrPending };
  }, [jobs]);

  const unresolvedDiagnostics = useMemo(() => {
    if (!diagnostics?.objects) return [];
    return diagnostics.objects.filter((obj) => obj.canRequestReverify);
  }, [diagnostics]);

  const complianceBreakdown = useMemo(() => {
    if (!diagnostics || !diagnostics.success) return null;
    return buildErasureComplianceBreakdown({
      job: diagnostics.job,
      finalVerification: diagnostics.finalVerification,
      storageBuckets: diagnostics.storageBuckets ?? storageBuckets,
      uninventoriedTablesCount: diagnostics.schemaAudit?.uninventoriedCount ?? schemaAudit.uninventoriedCount,
    });
  }, [diagnostics, schemaAudit.uninventoriedCount, storageBuckets]);

  const toggleObjectPathSelection = (path: string) => {
    setSelectedObjectPaths((prev) =>
      prev.includes(path) ? prev.filter((p) => p !== path) : [...prev, path]
    );
  };

  const selectAllUnresolved = () => {
    const allPaths = unresolvedDiagnostics.map((o) => o.objectPath);
    setSelectedObjectPaths((prev) => (prev.length === allPaths.length ? [] : allPaths));
  };

  const hasUnexpectedBuckets =
    Boolean(storageBuckets && storageBuckets.unexpectedBuckets.length > 0) ||
    storageBuckets?.discoveryOk === false;
  const hasSchemaDrift = schemaAudit.uninventoriedCount > 0;

  return (
    <div className="space-y-6">
      {/* Top Header & Schema / Bucket Audit Strip */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-white tracking-tight">
            Website Erasure Center
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-1">
            Platform-wide permanent deletion registry, ownership verification diagnostics, and final verification gates.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setShowInventoryDrawer(true)}
            className="min-h-[40px] px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-semibold inline-flex items-center gap-2 cursor-pointer whitespace-nowrap shrink-0"
          >
            <Database className="w-3.5 h-3.5" />
            <span>Data Inventory ({DATABASE_TABLE_ERASURE_INVENTORY.length})</span>
          </button>

          <button
            type="button"
            disabled={!isOnline || isLoadingJobs || rateLimitCooldownSec > 0}
            onClick={() => {
              diagCacheRef.current.clear();
              void loadJobs(statusFilter, { forceRefresh: true });
            }}
            className="min-h-[40px] px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-2 cursor-pointer whitespace-nowrap shrink-0"
          >
            {isLoadingJobs ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <RefreshCw className="w-3.5 h-3.5" />
            )}
            <span>
              {rateLimitCooldownSec > 0 ? `Cooldown (${rateLimitCooldownSec}s)` : 'Refresh Jobs'}
            </span>
          </button>
        </div>
      </div>

      {/* Live Bucket Discovery & Schema Drift Guardrail Notice */}
      <div className="p-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col lg:flex-row lg:items-center justify-between gap-3 text-xs">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-slate-600 dark:text-slate-300">
          <span className="inline-flex items-center gap-1.5 font-medium text-slate-900 dark:text-white">
            <HardDrive className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
            Storage Buckets:
          </span>
          <span className="font-mono text-slate-700 dark:text-slate-200">
            {storageBuckets?.scannedBuckets?.join(', ') || 'website-assets'}
          </span>
          <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
            ·
          </span>
          {hasUnexpectedBuckets ? (
            <span className="font-semibold text-amber-700 dark:text-amber-400">
              {storageBuckets?.unexpectedBuckets?.length
                ? `Unexpected bucket(s) held closed: ${storageBuckets.unexpectedBuckets.join(', ')}`
                : 'Bucket discovery incomplete — fail-closed mode active'}
            </span>
          ) : (
            <span className="text-emerald-700 dark:text-emerald-400 font-medium">
              Dynamic bucket scan clean
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 text-slate-600 dark:text-slate-300">
          <span className="font-medium text-slate-900 dark:text-white">Schema Coverage:</span>
          {hasSchemaDrift ? (
            <span className="font-semibold text-amber-700 dark:text-amber-400 font-mono">
              {schemaAudit.uninventoriedCount} uninventoried table(s):{' '}
              {schemaAudit.uninventoriedTables.map((t) => t.table).join(', ')}
            </span>
          ) : (
            <span className="text-emerald-700 dark:text-emerald-400 font-medium">
              0 uninventoried tables
            </span>
          )}
        </div>
      </div>

      {/* 4 Summary Metrics Grid (Tabular Numerals) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="p-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <span className="text-xs text-slate-500 dark:text-slate-400 font-medium block">
            Deletion Jobs
          </span>
          <p className="mt-1.5 text-2xl font-bold text-slate-900 dark:text-white font-mono tabular-nums">
            {metrics.total}
          </p>
          <span className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 block">
            6-state reservation tracked
          </span>
        </div>

        <div className="p-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <span className="text-xs text-slate-500 dark:text-slate-400 font-medium block">
            Verified Fully Erased
          </span>
          <p className="mt-1.5 text-2xl font-bold text-emerald-700 dark:text-emerald-400 font-mono tabular-nums">
            {metrics.verified}
          </p>
          <span className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 block">
            All 5 completion gates met
          </span>
        </div>

        <div className="p-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <span className="text-xs text-slate-500 dark:text-slate-400 font-medium block">
            Manual Review Blocked
          </span>
          <p className="mt-1.5 text-2xl font-bold text-amber-700 dark:text-amber-400 font-mono tabular-nums">
            {metrics.manualReview}
          </p>
          <span className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 block">
            Objects safely preserved
          </span>
        </div>

        <div className="p-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <span className="text-xs text-slate-500 dark:text-slate-400 font-medium block">
            Pending / Partial Failed
          </span>
          <p className="mt-1.5 text-2xl font-bold text-rose-700 dark:text-rose-400 font-mono tabular-nums">
            {metrics.failedOrPending}
          </p>
          <span className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 block">
            Eligible for verified retry
          </span>
        </div>
      </div>

      {/* Filter Bar & Search */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div
          className="inline-flex flex-wrap items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
          role="tablist"
          aria-label="Filter erasure jobs"
        >
          {STATUS_TABS.map((tab) => {
            const active = statusFilter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setStatusFilter(tab.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm font-semibold'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        <div className="relative w-full md:w-80">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Filter by domain, website UUID, or path..."
            aria-label="Search erasure jobs"
            className="w-full min-h-[40px] pl-9 pr-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </div>
      </div>

      {/* Rate Limit Cooldown Notice */}
      {rateLimitCooldownSec > 0 && (
        <div
          role="status"
          className="p-4 rounded-2xl border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-xs text-amber-900 dark:text-amber-200 flex items-center justify-between gap-3"
        >
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>
              {rateLimitMessage || formatRateLimitWaitMessage(rateLimitCooldownSec)}
            </span>
          </div>
          <span className="font-mono font-bold tabular-nums shrink-0">
            {rateLimitCooldownSec}s
          </span>
        </div>
      )}

      {/* Load Error State */}
      {loadError && (
        <div
          role="alert"
          className="p-4 rounded-2xl border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 text-xs text-rose-800 dark:text-rose-200 flex items-center justify-between gap-3"
        >
          <div className="flex items-center gap-2">
            <XCircle className="w-4 h-4 shrink-0" />
            <span>{loadError}</span>
          </div>
          <button
            type="button"
            disabled={!isOnline || isLoadingJobs || rateLimitCooldownSec > 0}
            onClick={() => void loadJobs(statusFilter, { forceRefresh: true })}
            className="px-3 py-1.5 rounded-lg bg-rose-600 disabled:opacity-50 text-white font-semibold cursor-pointer whitespace-nowrap shrink-0"
          >
            {rateLimitCooldownSec > 0 ? `Retry in ${rateLimitCooldownSec}s` : 'Retry'}
          </button>
        </div>
      )}

      {/* Jobs Registry Table (Desktop) + Responsive Cards (Mobile) */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        {isLoadingJobs ? (
          <div className="p-4 space-y-3" aria-busy="true">
            {[0, 1, 2, 3].map((row) => (
              <div
                key={row}
                className="h-12 rounded-xl bg-slate-100 dark:bg-slate-800/70 animate-pulse"
              />
            ))}
          </div>
        ) : filteredJobs.length === 0 ? (
          <div className="p-6">
            <EmptyState
              icon={HardDrive}
              title="No matching erasure jobs"
              description={
                searchQuery.trim()
                  ? 'Clear or adjust your domain/UUID search query to inspect deletion jobs.'
                  : 'Deleted websites and their storage verification status appear here after deletion.'
              }
            />
          </div>
        ) : (
          <>
            {/* Desktop Table */}
            <div className="hidden lg:block overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                    <th className="py-3 px-4 font-semibold">Website / Domain</th>
                    <th className="py-3 px-4 font-semibold">Job State</th>
                    <th className="py-3 px-4 font-semibold text-right">Total</th>
                    <th className="py-3 px-4 font-semibold text-right">Deleted</th>
                    <th className="py-3 px-4 font-semibold text-right">Retained</th>
                    <th className="py-3 px-4 font-semibold text-right">Unresolved</th>
                    <th className="py-3 px-4 font-semibold">Last Updated</th>
                    <th className="py-3 px-4 font-semibold text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                  {filteredJobs.map((job) => {
                    const meta = getJobStatusMeta(job);
                    const isRetrying = isRetryingWebsiteId === job.websiteId;
                    const canRetryDirectly =
                      job.source !== 'audit_log_only' &&
                      (job.cleanupStatus === 'partial_failed' ||
                        job.cleanupStatus === 'pending' ||
                        job.failedObjectPaths.length > 0);
                    return (
                      <tr
                        key={job.id || job.websiteId}
                        className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
                      >
                        <td className="py-3 px-4 align-top">
                          <div className="font-semibold text-slate-900 dark:text-white">
                            {job.subdomain ? `${job.subdomain}.amaas.xyz` : job.websiteId}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1.5 mt-0.5">
                            <span>{job.businessName || 'Deleted Website'}</span>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono">{job.websiteId.slice(0, 8)}</span>
                            <span aria-hidden="true">·</span>
                            <span>
                              {job.storePreserved || job.isSharedStore
                                ? 'Shared/Preserved Store'
                                : job.deletedStoreId
                                ? 'Exclusive Store Erased'
                                : 'Site Record'}
                            </span>
                          </div>
                        </td>
                        <td className="py-3 px-4 align-top">
                          <span className={`inline-flex items-center gap-1.5 font-semibold ${meta.textClass}`}>
                            {meta.icon === 'ok' ? (
                              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                            ) : meta.icon === 'warn' ? (
                              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                            ) : meta.icon === 'err' ? (
                              <XCircle className="w-3.5 h-3.5 shrink-0" />
                            ) : (
                              <Loader2 className="w-3.5 h-3.5 shrink-0" />
                            )}
                            <span>{meta.label}</span>
                          </span>
                          {job.lastError && (
                            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 max-w-xs truncate">
                              {job.lastError}
                            </p>
                          )}
                        </td>
                        <td className="py-3 px-4 align-top text-right font-mono tabular-nums text-slate-900 dark:text-slate-100">
                          {job.fileStats.totalFiles}
                        </td>
                        <td className="py-3 px-4 align-top text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                          {job.fileStats.deletedFiles}
                        </td>
                        <td className="py-3 px-4 align-top text-right font-mono tabular-nums text-slate-600 dark:text-slate-300">
                          {job.fileStats.retainedFiles}
                        </td>
                        <td
                          className={`py-3 px-4 align-top text-right font-mono tabular-nums font-semibold ${
                            job.fileStats.unresolvedFiles > 0
                              ? 'text-amber-700 dark:text-amber-400'
                              : 'text-slate-400 dark:text-slate-500'
                          }`}
                        >
                          {job.fileStats.unresolvedFiles}
                        </td>
                        <td className="py-3 px-4 align-top font-mono tabular-nums text-[11px] text-slate-500 dark:text-slate-400 whitespace-nowrap">
                          {formatDateTimeShort(job.lastAttemptAt || job.createdAt)}
                        </td>
                        <td className="py-3 px-4 align-top text-right">
                          <div className="inline-flex items-center justify-end gap-2">
                            {canRetryDirectly && (
                              <button
                                type="button"
                                disabled={!isOnline || Boolean(isRetryingWebsiteId) || rateLimitCooldownSec > 0}
                                onClick={() => void handleRetryCleanup(job.websiteId)}
                                className="px-2.5 py-1.5 rounded-lg border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/40 disabled:opacity-50 text-amber-800 dark:text-amber-200 font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                              >
                                {isRetrying ? (
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                ) : (
                                  <RefreshCw className="w-3 h-3" />
                                )}
                                <span>
                                  {rateLimitCooldownSec > 0 ? `Wait ${rateLimitCooldownSec}s` : 'Retry'}
                                </span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => void openJobDiagnostics(job.websiteId)}
                              className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-900 dark:text-white font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              <span>
                                {job.manualReviewRequired || job.fileStats.unresolvedFiles > 0
                                  ? 'Inspect & Resolve'
                                  : 'Inspect Report'}
                              </span>
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Stacked List */}
            <div className="lg:hidden divide-y divide-slate-100 dark:divide-slate-800">
              {filteredJobs.map((job) => {
                const meta = getJobStatusMeta(job);
                return (
                  <div key={job.id || job.websiteId} className="p-4 space-y-2.5 text-xs">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-semibold text-slate-900 dark:text-white truncate">
                          {job.subdomain ? `${job.subdomain}.amaas.xyz` : job.websiteId}
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          {job.businessName || 'Deleted Website'} ·{' '}
                          <span className="font-mono">{job.websiteId.slice(0, 8)}</span>
                        </p>
                      </div>
                      <span className={`font-semibold whitespace-nowrap ${meta.textClass}`}>
                        {meta.label}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-600 dark:text-slate-300 font-mono tabular-nums">
                      <span>Total: {job.fileStats.totalFiles}</span>
                      <span>·</span>
                      <span className="text-emerald-700 dark:text-emerald-400">
                        Deleted: {job.fileStats.deletedFiles}
                      </span>
                      <span>·</span>
                      <span>Retained: {job.fileStats.retainedFiles}</span>
                      <span>·</span>
                      <span
                        className={
                          job.fileStats.unresolvedFiles > 0
                            ? 'text-amber-700 dark:text-amber-400 font-semibold'
                            : ''
                        }
                      >
                        Unresolved: {job.fileStats.unresolvedFiles}
                      </span>
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-1">
                      <span className="text-[11px] text-slate-400 font-mono tabular-nums">
                        {formatDateTimeShort(job.lastAttemptAt || job.createdAt)}
                      </span>
                      <button
                        type="button"
                        onClick={() => void openJobDiagnostics(job.websiteId)}
                        className="min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        <span>
                          {job.manualReviewRequired ? 'Inspect & Resolve' : 'Inspect Report'}
                        </span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}
      </div>

      {/* Retained Financial Records & Immutable Backups Policy */}
      <div className="p-5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs text-slate-600 dark:text-slate-300 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <p className="font-semibold text-sm text-slate-900 dark:text-white inline-flex items-center gap-2">
            <Info className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
            <span>Retained Financial Records &amp; Immutable Backups Policy</span>
          </p>
          <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
            Active live data is never marked fully erased while unresolved items remain
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-1">
          <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950/50 border border-slate-200/80 dark:border-slate-800 space-y-1.5">
            <h3 className="font-semibold text-slate-900 dark:text-white">
              1. Immutable Database Backups (PITR)
            </h3>
            <p className="leading-relaxed text-[11px] text-slate-600 dark:text-slate-300">
              {IMMUTABLE_BACKUP_POLICY.note}
            </p>
          </div>

          <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950/50 border border-slate-200/80 dark:border-slate-800 space-y-1.5">
            <h3 className="font-semibold text-slate-900 dark:text-white">
              2. Legally Retained Records
            </h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Preserved strictly for legal and compliance obligations—not treated as ordinary website-owned content:
            </p>
            <ul className="space-y-0.5 text-[11px] text-slate-700 dark:text-slate-200">
              {LEGALLY_RETAINED_RECORD_POLICIES.map((cat) => (
                <li key={cat.key}>
                  • {cat.label} (<span className="font-mono">{cat.table.replace('public.', '')}</span>)
                </li>
              ))}
            </ul>
          </div>

          <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950/50 border border-slate-200/80 dark:border-slate-800 space-y-1.5">
            <h3 className="font-semibold text-slate-900 dark:text-white">
              3. Global Accounts &amp; Compliance Principle
            </h3>
            <p className="leading-relaxed text-[11px] text-slate-600 dark:text-slate-300">
              {GLOBAL_ACCOUNT_RETENTION_POLICY.note}
            </p>
            <p className="leading-relaxed text-[11px] text-slate-500 dark:text-slate-400 pt-1">
              {ERASURE_COMPLIANCE_PRINCIPLE}
            </p>
          </div>
        </div>
      </div>

      {/* Per-Job Diagnostics & Manual Review Resolution Modal */}
      <Modal
        isOpen={Boolean(selectedWebsiteId)}
        onClose={() => {
          setSelectedWebsiteId(null);
          setDiagnostics(null);
        }}
        title={
          diagnostics?.job?.subdomain
            ? `Erasure Diagnostics — ${diagnostics.job.subdomain}.amaas.xyz`
            : 'Website Erasure Diagnostics'
        }
        maxWidth="4xl"
      >
        {isLoadingDiag ? (
          <div className="py-12 flex flex-col items-center justify-center gap-2 text-xs text-slate-500">
            <Loader2 className="w-5 h-5 animate-spin text-blue-600" />
            <span>Loading live database reference &amp; ownership proof diagnostics...</span>
          </div>
        ) : !diagnostics || !diagnostics.success ? (
          <div className="p-4 rounded-xl border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 text-xs text-rose-800 dark:text-rose-200">
            {diagnostics?.message || 'Unable to load diagnostics for this website ID.'}
          </div>
        ) : (
          <div className="space-y-5 text-xs">
            {/* Final Verification Gate Summary (Requirement #6) */}
            {diagnostics.finalVerification && (
              <div
                className={`p-4 rounded-xl border ${
                  diagnostics.finalVerification.fullyErased
                    ? 'border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/30'
                    : 'border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30'
                }`}
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    {diagnostics.finalVerification.fullyErased ? (
                      <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                    ) : (
                      <ShieldAlert className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                    )}
                    <span className="font-bold text-slate-900 dark:text-white">
                      {diagnostics.finalVerification.fullyErased
                        ? 'Final Verification Gate Passed — Website Confirmed Fully Erased'
                        : 'Final Verification Gate Blocked — Action or Review Required'}
                    </span>
                  </div>
                  <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                    {diagnostics.websiteId}
                  </span>
                </div>

                {!diagnostics.finalVerification.fullyErased &&
                  diagnostics.finalVerification.missingGates.length > 0 && (
                    <ul className="mt-2 space-y-1 text-amber-900 dark:text-amber-200 list-disc pl-5">
                      {diagnostics.finalVerification.missingGates.map((gap) => (
                        <li key={gap}>{gap}</li>
                      ))}
                    </ul>
                  )}

                <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 text-[11px]">
                  {[
                    {
                      label: 'Exclusive DB records erased',
                      ok: diagnostics.finalVerification.gates.exclusiveDbRecordsDeleted,
                    },
                    {
                      label: 'Exclusive Storage objects erased',
                      ok: diagnostics.finalVerification.gates.exclusiveStorageObjectsDeleted,
                    },
                    {
                      label: 'Zero unresolved eligible refs',
                      ok: diagnostics.finalVerification.gates.zeroUnresolvedEligibleRefs,
                    },
                    {
                      label: 'Retained records documented',
                      ok: diagnostics.finalVerification.gates.retainedRecordsDocumented,
                    },
                    {
                      label: 'Cleanup results durably recorded',
                      ok: diagnostics.finalVerification.gates.cleanupResultsRecorded,
                    },
                  ].map((gate) => (
                    <div
                      key={gate.label}
                      className="flex items-center gap-1.5 text-slate-700 dark:text-slate-200"
                    >
                      {gate.ok ? (
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                      ) : (
                        <XCircle className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                      )}
                      <span>{gate.label}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* 6-State Reservation Counts */}
            {diagnostics.job?.reservationCounts && (
              <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/50 flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[11px] tabular-nums text-slate-600 dark:text-slate-300">
                <span className="font-sans font-semibold text-slate-900 dark:text-white">
                  6-State Reservations:
                </span>
                <span>reserved={diagnostics.job.reservationCounts.reserved}</span>
                <span>deleted={diagnostics.job.reservationCounts.deleted}</span>
                <span>manual_review={diagnostics.job.reservationCounts.manual_review}</span>
                <span>failed={diagnostics.job.reservationCounts.failed}</span>
                <span>referenced_aborted={diagnostics.job.reservationCounts.referenced_aborted}</span>
                <span>released={diagnostics.job.reservationCounts.released}</span>
              </div>
            )}

            {/* 4-Category Erasure & Compliance Reporting Breakdown */}
            {complianceBreakdown && (
              <div className="space-y-2.5">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1">
                  <h3 className="font-bold text-slate-900 dark:text-white">
                    Erasure &amp; Compliance Classification
                  </h3>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    Distinguishes erased data, legal retention, PITR backups, and unresolved live holds
                  </span>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {/* 1. Successfully Deleted Data */}
                  <div className="p-3.5 rounded-xl border border-emerald-200 dark:border-emerald-900/70 bg-emerald-50/60 dark:bg-emerald-950/20 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-emerald-900 dark:text-emerald-200">
                        Successfully Deleted Data
                      </span>
                      <span className="font-mono text-[11px] tabular-nums font-semibold text-emerald-700 dark:text-emerald-400">
                        {complianceBreakdown.successfullyDeletedData.deletedStorageFiles} file(s) ·{' '}
                        {complianceBreakdown.successfullyDeletedData.deletedDatabaseRowsCount} DB row(s)
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-700 dark:text-slate-300 leading-relaxed">
                      {complianceBreakdown.successfullyDeletedData.summary}
                    </p>
                    {complianceBreakdown.successfullyDeletedData.deletedDatabaseTables.length > 0 && (
                      <div className="pt-1 flex flex-wrap gap-x-3 gap-y-1 font-mono text-[10px] text-slate-600 dark:text-slate-300">
                        {complianceBreakdown.successfullyDeletedData.deletedDatabaseTables.map((t) => (
                          <span key={t.key}>
                            {t.label}={t.count}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* 2. Legally Retained Records & Global Accounts */}
                  <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/40 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900 dark:text-white">
                        Legally Retained Records &amp; Global Accounts
                      </span>
                      <span className="text-[11px] font-medium text-slate-600 dark:text-slate-300">
                        Compliance-retained
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Excluded from ordinary website-owned content deletion:
                    </p>
                    <ul className="space-y-0.5 text-[11px] text-slate-700 dark:text-slate-200">
                      {complianceBreakdown.legallyRetainedRecords.categories.map((cat) => (
                        <li key={cat.key} className="flex items-center justify-between gap-2">
                          <span>
                            • {cat.label} (<span className="font-mono">{cat.key}</span>)
                          </span>
                          {cat.recordedCount !== undefined && (
                            <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                              {cat.recordedCount}
                            </span>
                          )}
                        </li>
                      ))}
                      <li>
                        • Global <span className="font-mono">auth.users</span> accounts remain intact
                      </li>
                      {complianceBreakdown.legallyRetainedRecords.sharedStorePreserved && (
                        <li>
                          • Shared merchant store &amp;{' '}
                          {complianceBreakdown.legallyRetainedRecords.preservedSharedFilesCount} surviving file(s) preserved
                        </li>
                      )}
                    </ul>
                  </div>

                  {/* 3. Immutable Backup Data Awaiting Expiration */}
                  <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/40 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900 dark:text-white">
                        Immutable Backup Data Awaiting Expiration
                      </span>
                      <span className="text-[11px] font-medium text-slate-600 dark:text-slate-300">
                        PITR / Retention Window
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
                      {complianceBreakdown.immutableBackupData.note}
                    </p>
                  </div>

                  {/* 4. Unresolved Storage Objects Requiring Ownership Verification */}
                  <div
                    className={`p-3.5 rounded-xl border space-y-1.5 ${
                      complianceBreakdown.unresolvedStorageObjects.requiresOwnershipVerification
                        ? 'border-amber-200 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/25'
                        : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/40'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900 dark:text-white">
                        Unresolved Storage Objects &amp; Live Holds
                      </span>
                      <span
                        className={`font-mono text-[11px] tabular-nums font-semibold ${
                          complianceBreakdown.unresolvedStorageObjects.requiresOwnershipVerification
                            ? 'text-amber-700 dark:text-amber-400'
                            : 'text-emerald-700 dark:text-emerald-400'
                        }`}
                      >
                        {complianceBreakdown.unresolvedStorageObjects.unresolvedFilesCount} unresolved
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-700 dark:text-slate-300 leading-relaxed">
                      {complianceBreakdown.unresolvedStorageObjects.summary}
                    </p>
                    <div className="flex flex-wrap gap-x-3 gap-y-0.5 font-mono text-[10px] text-slate-600 dark:text-slate-400">
                      <span>
                        manual_review={complianceBreakdown.unresolvedStorageObjects.manualReviewFilesCount}
                      </span>
                      <span>
                        failed={complianceBreakdown.unresolvedStorageObjects.failedFilesCount}
                      </span>
                      <span>
                        fully_erased_reported=
                        {complianceBreakdown.unresolvedStorageObjects.fullyErasedReported ? 'true' : 'false'}
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* Audit-Log-Only Website Notice */}
            {diagnostics.auditOnlyRecord && (
              <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/40 space-y-1 text-slate-700 dark:text-slate-300">
                <p className="font-semibold text-slate-900 dark:text-white">
                  Database Erasure Audit Record (No Storage Objects Queued)
                </p>
                <p>{diagnostics.auditOnlyRecord.noCleanupJobReason}</p>
                {diagnostics.auditOnlyRecord.reason && (
                  <p className="text-[11px] text-slate-500">
                    Reason: {diagnostics.auditOnlyRecord.reason}
                  </p>
                )}
              </div>
            )}

            {/* Live Re-Verification Outcome Banner */}
            {lastReverifyResult && (
              <div className="p-3.5 rounded-xl border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/40 space-y-1.5">
                <p className="font-semibold text-slate-900 dark:text-white">
                  Fresh Verification Result: {lastReverifyResult.message}
                </p>
                <p className="font-mono text-[11px] text-slate-700 dark:text-slate-200 tabular-nums">
                  Cleared &amp; processed: {lastReverifyResult.reverifiedPaths.length} · Still blocked:{' '}
                  {lastReverifyResult.stillBlocked.length}
                </p>
                {lastReverifyResult.stillBlocked.length > 0 && (
                  <ul className="space-y-1 text-[11px] text-amber-800 dark:text-amber-200">
                    {lastReverifyResult.stillBlocked.map((b) => (
                      <li key={b.objectPath} className="font-mono break-all">
                        {b.objectPath} — [{b.code}] {b.reason}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            {/* Manual Review Resolution Action Bar (ZERO force-delete bypass) */}
            {unresolvedDiagnostics.length > 0 && (
              <div className="p-4 rounded-xl border border-amber-200 dark:border-amber-800 bg-white dark:bg-slate-900 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <h3 className="font-bold text-slate-900 dark:text-white">
                      Resolve Blocked or Unresolved Objects ({unresolvedDiagnostics.length})
                    </h3>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                      Force-delete bypass is disabled. Remove conflicting DB references shown below, then request fresh verification to safely delete verified exclusive files.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={selectAllUnresolved}
                    className="text-[11px] font-semibold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer whitespace-nowrap self-start sm:self-center"
                  >
                    {selectedObjectPaths.length === unresolvedDiagnostics.length
                      ? 'Clear selection'
                      : 'Select all unresolved'}
                  </button>
                </div>

                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    value={reverifyReason}
                    onChange={(e) => setReverifyReason(e.target.value)}
                    placeholder="Optional audit note (e.g. Removed stale draft product reference)..."
                    className="flex-1 min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white placeholder:text-slate-400"
                  />
                  <button
                    type="button"
                    disabled={!isOnline || isReverifying || rateLimitCooldownSec > 0}
                    onClick={() => void handleRequestFreshVerification()}
                    className="min-h-[40px] px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    {isReverifying ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <RefreshCw className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {rateLimitCooldownSec > 0
                        ? `Rate Limited (${rateLimitCooldownSec}s)`
                        : selectedObjectPaths.length > 0
                        ? `Verify & Clean Selected (${selectedObjectPaths.length})`
                        : 'Request Fresh Verification & Retry Cleanup'}
                    </span>
                  </button>
                </div>
                {rateLimitCooldownSec > 0 && (
                  <p className="text-[11px] font-medium text-amber-800 dark:text-amber-300">
                    {rateLimitMessage || formatRateLimitWaitMessage(rateLimitCooldownSec)}
                  </p>
                )}
              </div>
            )}

            {/* Per-Object Evidence List */}
            <div className="space-y-2">
              <h3 className="font-bold text-slate-900 dark:text-white">
                Tracked Storage Objects &amp; Evidence ({diagnostics.objects.length})
              </h3>
              {diagnostics.objects.length === 0 ? (
                <p className="text-slate-500 dark:text-slate-400">
                  No Storage object paths are attached to this deletion record.
                </p>
              ) : (
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800">
                  {diagnostics.objects.map((obj) => {
                    const objMeta = getObjectStateMeta(obj.state);
                    const checked = selectedObjectPaths.includes(obj.objectPath);
                    return (
                      <div key={obj.objectPath} className="p-3 space-y-2">
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex items-start gap-2.5 min-w-0">
                            {obj.canRequestReverify && (
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleObjectPathSelection(obj.objectPath)}
                                aria-label={`Select ${obj.objectPath}`}
                                className="mt-1 rounded border-slate-300 dark:border-slate-700"
                              />
                            )}
                            <div className="min-w-0">
                              <p className="font-mono text-slate-900 dark:text-white break-all font-medium">
                                {obj.objectPath}
                              </p>
                              <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                                <span>Bucket: {obj.bucket}</span>
                                <span aria-hidden="true">·</span>
                                <span>
                                  Ownership:{' '}
                                  {obj.ownershipProven ? 'Proven exclusive' : 'Not proven / blocked'}
                                </span>
                                {obj.reservationStatus && (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <span className="font-mono">
                                      reservation={obj.reservationStatus}
                                    </span>
                                  </>
                                )}
                                {obj.ownerMismatch === true && (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <span className="text-red-700 dark:text-red-400 font-medium">
                                      Cross-owner mismatch
                                    </span>
                                  </>
                                )}
                                {obj.legacyUnreserved === true && (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <span className="text-amber-700 dark:text-amber-400 font-medium">
                                      Legacy unreserved — no reservation row
                                    </span>
                                  </>
                                )}
                                {obj.provenanceStatus && (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <span className="font-mono">
                                      provenance={obj.provenanceStatus}
                                    </span>
                                  </>
                                )}
                              </div>
                            </div>
                          </div>
                          <span className={`font-semibold whitespace-nowrap shrink-0 ${objMeta.textClass}`}>
                            {objMeta.label}
                          </span>
                        </div>

                        <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
                          <strong>Reason:</strong> {obj.reason}
                        </p>

                        {Array.isArray(obj.blockingReferences) && obj.blockingReferences.length > 0 && (
                          <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 space-y-1">
                            <p className="text-[11px] font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                              <FileWarning className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                              <span>Blocking Database References ({obj.blockingReferences.length})</span>
                            </p>
                            {obj.blockingReferences.map((ref, idx) => (
                              <div
                                key={`${ref.table}-${ref.recordId || idx}`}
                                className="text-[11px] font-mono text-slate-700 dark:text-slate-300 break-all"
                              >
                                {ref.table}.{ref.column || '*'} · record={ref.recordId || 'n/a'}
                                {ref.subdomain ? ` · site=${ref.subdomain}.amaas.xyz` : ''}
                                {ref.websiteId ? ` (${ref.websiteId})` : ''}
                                {ref.detail ? ` — ${ref.detail}` : ''}
                              </div>
                            ))}
                          </div>
                        )}

                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          <strong>Next step:</strong> {obj.remediation}
                        </p>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* 9-Step Workflow Report */}
            {diagnostics.erasureReport && (
              <div className="space-y-2">
                <h3 className="font-bold text-slate-900 dark:text-white">
                  9-Step Erasure Pipeline Execution Report
                </h3>
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800">
                  {diagnostics.erasureReport.workflowSteps.map((step) => (
                    <div
                      key={step.key}
                      className="p-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <span className="font-semibold text-slate-900 dark:text-white">
                          {step.step}. {step.label}
                        </span>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                          {step.detail}
                        </p>
                      </div>
                      <span className="font-mono text-[11px] font-semibold text-slate-600 dark:text-slate-300 whitespace-nowrap shrink-0">
                        {step.status}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </Modal>

      {/* Complete Data Inventory Modal */}
      <Modal
        isOpen={showInventoryDrawer}
        onClose={() => setShowInventoryDrawer(false)}
        title="Platform Website Data Erasure Inventory"
        maxWidth="4xl"
      >
        <div className="space-y-3 text-xs">
          <p className="text-slate-600 dark:text-slate-300">
            Every database table in GoAMAAS classified by erasure disposition, dependency order, and Storage path cross-check columns.
          </p>
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800 max-h-[60vh] overflow-y-auto">
            {DATABASE_TABLE_ERASURE_INVENTORY.map((spec) => (
              <div key={`${spec.schema}.${spec.table}`} className="p-3 space-y-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono font-semibold text-slate-900 dark:text-white">
                    {spec.schema}.{spec.table}
                  </span>
                  <span className="font-mono text-[11px] text-slate-600 dark:text-slate-300">
                    {spec.disposition}
                    {spec.deleteOrder !== null ? ` · step #${spec.deleteOrder}` : ''}
                  </span>
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">{spec.notes}</p>
                {spec.storageRefColumns.length > 0 && (
                  <p className="text-[11px] font-mono text-slate-600 dark:text-slate-300">
                    Storage ref columns: {spec.storageRefColumns.join(', ')}
                  </p>
                )}
              </div>
            ))}
          </div>
        </div>
      </Modal>
    </div>
  );
};
