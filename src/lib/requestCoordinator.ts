export interface RetryBackoffOptions {
  maxRetries?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  jitterRatio?: number;
  bucket?: string;
  retryOn429?: boolean;
  max429RetryAfterSec?: number;
  signal?: AbortSignal;
  shouldRetry?: (err: unknown, attempt: number) => boolean;
  sleepFn?: (ms: number, signal?: AbortSignal) => Promise<void>;
  randomFn?: () => number;
}

export class HttpStatusError extends Error {
  statusCode: number;
  retryAfterSec?: number;
  code?: string;

  constructor(
    message: string,
    statusCode: number,
    options?: { retryAfterSec?: number; code?: string }
  ) {
    super(message);
    this.name = 'HttpStatusError';
    this.statusCode = statusCode;
    this.retryAfterSec = options?.retryAfterSec;
    this.code = options?.code;
  }
}

export class RateLimitCooldownError extends HttpStatusError {
  constructor(bucket: string, retryAfterSec: number, message?: string) {
    super(
      message ||
        `Too many requests (${bucket}). Please wait ${retryAfterSec}s before trying again.`,
      429,
      { retryAfterSec, code: 'RATE_LIMITED' }
    );
    this.name = 'RateLimitCooldownError';
  }
}

const MAX_BOUNDED_RETRIES = 4;
const inflightRequests = new Map<string, Promise<unknown>>();
const responseCache = new Map<string, { expiresAt: number; value: unknown }>();
const bucketCooldowns = new Map<string, number>();

export function coalesceInFlight<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const existing = inflightRequests.get(key);
  if (existing) {
    return existing as Promise<T>;
  }

  const runPromise = Promise.resolve()
    .then(() => fn())
    .finally(() => {
      if (inflightRequests.get(key) === runPromise) {
        inflightRequests.delete(key);
      }
    });

  inflightRequests.set(key, runPromise);
  return runPromise;
}

export function getInFlightCountForTests(): number {
  return inflightRequests.size;
}

export function getCachedValue<T>(key: string, nowMs = Date.now()): T | undefined {
  const entry = responseCache.get(key);
  if (!entry) return undefined;
  if (entry.expiresAt <= nowMs) {
    responseCache.delete(key);
    return undefined;
  }
  return entry.value as T;
}

export function setCachedValue<T>(
  key: string,
  value: T,
  ttlMs: number,
  nowMs = Date.now()
): void {
  if (!Number.isFinite(ttlMs) || ttlMs <= 0) return;
  if (responseCache.size >= 500) {
    for (const [k, v] of responseCache.entries()) {
      if (v.expiresAt <= nowMs) responseCache.delete(k);
    }
    if (responseCache.size >= 500) {
      const oldestKey = responseCache.keys().next().value;
      if (oldestKey) responseCache.delete(oldestKey);
    }
  }
  responseCache.set(key, { expiresAt: nowMs + ttlMs, value });
}

export function invalidateCacheKey(key: string): void {
  responseCache.delete(key);
}

export function invalidateCacheByPrefix(prefix: string): void {
  for (const key of responseCache.keys()) {
    if (key.startsWith(prefix)) {
      responseCache.delete(key);
    }
  }
}

export function clearAllCachedValues(): void {
  responseCache.clear();
}

export function parseRetryAfterSeconds(
  headerValue: string | number | null | undefined,
  fallbackSec = 5,
  maxCapSec = 120,
  nowMs = Date.now()
): number {
  if (typeof headerValue === 'number') {
    if (Number.isFinite(headerValue) && headerValue > 0) {
      return Math.min(maxCapSec, Math.max(1, Math.ceil(headerValue)));
    }
    return fallbackSec;
  }
  const raw = String(headerValue || '').trim();
  if (!raw) return fallbackSec;

  const numeric = Number(raw);
  if (Number.isFinite(numeric) && numeric > 0) {
    return Math.min(maxCapSec, Math.max(1, Math.ceil(numeric)));
  }

  const parsedDateMs = Date.parse(raw);
  if (Number.isFinite(parsedDateMs)) {
    const deltaSec = Math.ceil((parsedDateMs - nowMs) / 1000);
    if (deltaSec > 0) {
      return Math.min(maxCapSec, Math.max(1, deltaSec));
    }
  }

  return fallbackSec;
}

export function getCooldownRemainingSec(bucket: string, nowMs = Date.now()): number {
  const until = bucketCooldowns.get(bucket) || 0;
  if (until <= nowMs) {
    if (until > 0) bucketCooldowns.delete(bucket);
    return 0;
  }
  return Math.max(1, Math.ceil((until - nowMs) / 1000));
}

export function setCooldown(bucket: string, retryAfterSec: number, nowMs = Date.now()): number {
  const clampedSec = Math.min(120, Math.max(1, Math.ceil(Number(retryAfterSec) || 1)));
  const targetUntil = nowMs + clampedSec * 1000;
  const currentUntil = bucketCooldowns.get(bucket) || 0;
  if (targetUntil > currentUntil) {
    bucketCooldowns.set(bucket, targetUntil);
  }
  return clampedSec;
}

export function clearCooldown(bucket: string): void {
  bucketCooldowns.delete(bucket);
}

export function clearAllCooldowns(): void {
  bucketCooldowns.clear();
}

export function resetRequestCoordinatorForTests(): void {
  inflightRequests.clear();
  responseCache.clear();
  bucketCooldowns.clear();
}

export function isPermanentClientErrorStatus(status: number | undefined | null): boolean {
  if (typeof status !== 'number' || !Number.isFinite(status)) return false;
  return status >= 400 && status < 500 && status !== 408 && status !== 429;
}

export function isRetryableHttpStatus(status: number | undefined | null): boolean {
  if (typeof status !== 'number' || !Number.isFinite(status)) return false;
  return status === 408 || status === 429 || status === 502 || status === 503 || status === 504;
}

export function extractStatusCode(err: unknown): number | undefined {
  if (!err || typeof err !== 'object') return undefined;
  const raw =
    (err as { statusCode?: unknown; status?: unknown }).statusCode ??
    (err as { status?: unknown }).status;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

export function extractRetryAfterSec(err: unknown): number | undefined {
  if (!err || typeof err !== 'object') return undefined;
  const raw = (err as { retryAfterSec?: unknown }).retryAfterSec;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? Math.ceil(parsed) : undefined;
}

export function isLikelyTransientNetworkError(err: unknown): boolean {
  if (!err) return false;
  const status = extractStatusCode(err);
  if (status !== undefined) {
    return status === 408 || status === 502 || status === 503 || status === 504;
  }
  const msg =
    err instanceof Error
      ? err.message.toLowerCase()
      : typeof err === 'string'
      ? err.toLowerCase()
      : '';
  return (
    msg.includes('failed to fetch') ||
    msg.includes('networkerror') ||
    msg.includes('network request failed') ||
    msg.includes('load failed') ||
    msg.includes('timeout') ||
    msg.includes('econnreset')
  );
}

function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error('Aborted'));
      return;
    }
    const timer = setTimeout(() => {
      if (signal && onAbort) {
        signal.removeEventListener('abort', onAbort);
      }
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error('Aborted'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export function computeExponentialBackoffWithJitterMs(params: {
  attempt: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  jitterRatio?: number;
  randomFn?: () => number;
}): number {
  const attempt = Math.max(0, Math.trunc(params.attempt));
  const baseDelayMs = Math.max(50, params.baseDelayMs ?? 400);
  const maxDelayMs = Math.max(baseDelayMs, params.maxDelayMs ?? 8_000);
  const jitterRatio = Math.min(1, Math.max(0, params.jitterRatio ?? 0.35));
  const rand = Math.min(1, Math.max(0, (params.randomFn ?? Math.random)()));

  const exp = Math.min(maxDelayMs, baseDelayMs * Math.pow(2, attempt));
  const jitterOffset = (rand - 0.5) * 2 * (exp * (jitterRatio / 2));
  return Math.max(50, Math.min(maxDelayMs, Math.round(exp + jitterOffset)));
}

export async function retryWithBackoff<T>(
  fn: (attempt: number) => Promise<T>,
  options: RetryBackoffOptions = {}
): Promise<T> {
  const maxRetries = Math.min(MAX_BOUNDED_RETRIES, Math.max(0, Math.trunc(options.maxRetries ?? 2)));
  const bucket = options.bucket;
  const retryOn429 = options.retryOn429 === true;
  const max429RetryAfterSec = Math.max(1, options.max429RetryAfterSec ?? 2);
  const sleepFn = options.sleepFn ?? defaultSleep;

  if (bucket) {
    const activeCooldown = getCooldownRemainingSec(bucket);
    if (activeCooldown > 0) {
      throw new RateLimitCooldownError(bucket, activeCooldown);
    }
  }

  let attempt = 0;
  // Bounded retry loop: executes at most 1 + maxRetries attempts.
  while (true) {
    if (options.signal?.aborted) {
      throw new Error('Aborted');
    }

    try {
      const result = await fn(attempt);
      if (bucket) {
        clearCooldown(bucket);
      }
      return result;
    } catch (err) {
      const status = extractStatusCode(err);

      // Never retry permanent 4xx client errors (400, 401, 403, 404, 409, 413, 415, 422, etc.)
      if (isPermanentClientErrorStatus(status)) {
        throw err;
      }

      if (status === 429) {
        const retryAfterSec = extractRetryAfterSec(err) ?? 5;
        const canRetry429 =
          retryOn429 && attempt < maxRetries && retryAfterSec <= max429RetryAfterSec;
        if (!canRetry429) {
          if (bucket) {
            setCooldown(bucket, retryAfterSec);
          }
          throw err;
        }
        const waitMs =
          retryAfterSec * 1000 +
          Math.round(Math.min(1, Math.max(0, (options.randomFn ?? Math.random)())) * 300);
        attempt += 1;
        await sleepFn(waitMs, options.signal);
        continue;
      }

      const customRetry = options.shouldRetry
        ? options.shouldRetry(err, attempt)
        : isRetryableHttpStatus(status) || isLikelyTransientNetworkError(err);

      if (!customRetry || attempt >= maxRetries) {
        throw err;
      }

      const delayMs = computeExponentialBackoffWithJitterMs({
        attempt,
        baseDelayMs: options.baseDelayMs,
        maxDelayMs: options.maxDelayMs,
        jitterRatio: options.jitterRatio,
        randomFn: options.randomFn,
      });
      attempt += 1;
      await sleepFn(delayMs, options.signal);
    }
  }
}

export function formatRateLimitWaitMessage(retryAfterSec: number, contextLabel = 'requests'): string {
  const sec = Math.max(1, Math.ceil(retryAfterSec || 5));
  return `Too many ${contextLabel}. Please wait ${sec}s before retrying.`;
}

export interface DebouncedFocusVisibilityOptions {
  minIntervalMs?: number;
  nowFn?: () => number;
  isHiddenFn?: () => boolean;
  isOfflineFn?: () => boolean;
}

export function createDebouncedFocusVisibilityHandler(
  callback: () => void,
  options: DebouncedFocusVisibilityOptions = {}
): () => boolean {
  const minIntervalMs = Math.max(500, options.minIntervalMs ?? 4000);
  const nowFn = options.nowFn ?? Date.now;
  const isHiddenFn =
    options.isHiddenFn ??
    (() => typeof document !== 'undefined' && document.visibilityState === 'hidden');
  const isOfflineFn =
    options.isOfflineFn ??
    (() => typeof navigator !== 'undefined' && navigator.onLine === false);

  let lastFiredAt = 0;

  return () => {
    if (isHiddenFn() || isOfflineFn()) {
      return false;
    }
    const now = nowFn();
    if (now - lastFiredAt < minIntervalMs) {
      return false;
    }
    lastFiredAt = now;
    callback();
    return true;
  };
}
