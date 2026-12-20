import {
  AIRecommendedBusinessConfig,
  BusinessOperationalRecord,
  BusinessRecordKind,
} from '../types';
import { ensureActiveSupabaseSession, isSupabaseConfigured, supabase } from './supabase';

const LOCAL_RECORDS_PREFIX = 'goamaas_local_business_records_v1:';

function readLocalRecords(websiteId: string): BusinessOperationalRecord[] {
  if (typeof window === 'undefined' || !window.localStorage) return [];
  try {
    const raw = window.localStorage.getItem(`${LOCAL_RECORDS_PREFIX}${websiteId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeLocalRecords(websiteId: string, records: BusinessOperationalRecord[]) {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(
      `${LOCAL_RECORDS_PREFIX}${websiteId}`,
      JSON.stringify(records.slice(0, 250))
    );
  } catch {
    // Ignore storage quota errors
  }
}

export async function fetchWorkspaceRecords(
  websiteId: string,
  recordType?: BusinessRecordKind
): Promise<{ records: BusinessOperationalRecord[]; error?: string }> {
  if (!websiteId) return { records: [] };
  if (!isSupabaseConfigured || !supabase) {
    const all = readLocalRecords(websiteId);
    return {
      records: recordType ? all.filter((r) => r.recordType === recordType) : all,
    };
  }

  try {
    const auth = await ensureActiveSupabaseSession();
    const token = auth.session?.access_token;
    if (!token) {
      return { records: [], error: 'Sign in required to load workspace records.' };
    }
    const qs = new URLSearchParams({ websiteId });
    if (recordType) qs.set('recordType', recordType);

    const resp = await fetch(`/api/business-workspace?${qs.toString()}`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || !data.ok) {
      return {
        records: [],
        error: data?.error || 'Could not fetch workspace records.',
      };
    }
    const list = Array.isArray(data.records) ? data.records : [];
    return { records: list };
  } catch (err: any) {
    return { records: [], error: err?.message || 'Network error fetching workspace records.' };
  }
}

export async function createWorkspaceRecord(params: {
  websiteId: string;
  storeId?: string;
  recordType: BusinessRecordKind;
  title: string;
  status?: string;
  customerName?: string;
  customerPhone?: string;
  customerEmail?: string;
  scheduledAt?: string;
  amount?: number;
  paymentStatus?: 'pending' | 'partial' | 'paid' | 'not_required';
  payload?: Record<string, any>;
}): Promise<{ record?: BusinessOperationalRecord; error?: string }> {
  if (!isSupabaseConfigured || !supabase) {
    const newRecord: BusinessOperationalRecord = {
      id:
        typeof crypto !== 'undefined' && crypto.randomUUID
          ? crypto.randomUUID()
          : `rec-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      websiteId: params.websiteId,
      storeId: params.storeId || '',
      recordType: params.recordType,
      status: params.status || 'pending',
      customerName: params.customerName,
      customerPhone: params.customerPhone,
      customerEmail: params.customerEmail,
      title: params.title,
      scheduledAt: params.scheduledAt,
      amount: params.amount || 0,
      paymentStatus: params.paymentStatus || 'pending',
      payload: params.payload || {},
      createdAt: new Date().toISOString(),
    };
    const existing = readLocalRecords(params.websiteId);
    writeLocalRecords(params.websiteId, [newRecord, ...existing]);
    return { record: newRecord };
  }

  try {
    const auth = await ensureActiveSupabaseSession();
    const token = auth.session?.access_token;
    if (!token) return { error: 'Please sign in to create records.' };

    const resp = await fetch('/api/business-workspace', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(params),
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || !data.ok || !data.record) {
      return { error: data?.error || 'Failed to save workspace record.' };
    }
    return { record: data.record };
  } catch (err: any) {
    return { error: err?.message || 'Network error creating record.' };
  }
}

export async function updateWorkspaceRecord(params: {
  websiteId: string;
  id: string;
  status?: string;
  paymentStatus?: 'pending' | 'partial' | 'paid' | 'not_required';
  scheduledAt?: string;
  amount?: number;
  payload?: Record<string, any>;
}): Promise<{ record?: BusinessOperationalRecord; error?: string }> {
  if (!isSupabaseConfigured || !supabase) {
    const existing = readLocalRecords(params.websiteId);
    let updated: BusinessOperationalRecord | undefined;
    const next = existing.map((rec) => {
      if (rec.id !== params.id) return rec;
      updated = {
        ...rec,
        ...(params.status ? { status: params.status } : {}),
        ...(params.paymentStatus ? { paymentStatus: params.paymentStatus } : {}),
        ...(params.scheduledAt !== undefined ? { scheduledAt: params.scheduledAt } : {}),
        ...(params.amount !== undefined ? { amount: params.amount } : {}),
        ...(params.payload ? { payload: { ...(rec.payload || {}), ...params.payload } } : {}),
        updatedAt: new Date().toISOString(),
      };
      return updated;
    });
    writeLocalRecords(params.websiteId, next);
    return updated ? { record: updated } : { error: 'Record not found.' };
  }

  try {
    const auth = await ensureActiveSupabaseSession();
    const token = auth.session?.access_token;
    if (!token) return { error: 'Please sign in to update records.' };

    const resp = await fetch('/api/business-workspace', {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(params),
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || !data.ok || !data.record) {
      return { error: data?.error || 'Failed to update workspace record.' };
    }
    return { record: data.record };
  } catch (err: any) {
    return { error: err?.message || 'Network error updating record.' };
  }
}

export async function deleteWorkspaceRecord(
  websiteId: string,
  id: string
): Promise<{ success: boolean; error?: string }> {
  if (!isSupabaseConfigured || !supabase) {
    const existing = readLocalRecords(websiteId);
    writeLocalRecords(
      websiteId,
      existing.filter((r) => r.id !== id)
    );
    return { success: true };
  }

  try {
    const auth = await ensureActiveSupabaseSession();
    const token = auth.session?.access_token;
    if (!token) return { success: false, error: 'Sign in required.' };

    const resp = await fetch('/api/business-workspace', {
      method: 'DELETE',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ websiteId, id }),
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || !data.ok) {
      return { success: false, error: data?.error || 'Failed to delete record.' };
    }
    return { success: true };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Network error deleting record.' };
  }
}

export async function submitPublicBusinessAction(params: {
  subdomain: string;
  websiteId?: string;
  recordType: BusinessRecordKind;
  customerName: string;
  customerPhone: string;
  customerEmail?: string;
  title?: string;
  scheduledAt?: string;
  payload: Record<string, any>;
  attemptId?: string;
}): Promise<{ ok: boolean; referenceCode?: string; record?: BusinessOperationalRecord; error?: string }> {
  const attemptId =
    params.attemptId ||
    (typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID()
      : `pub-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);

  if ((!isSupabaseConfigured || !supabase) && typeof window !== 'undefined' && params.websiteId) {
    const localRec: BusinessOperationalRecord = {
      id: attemptId,
      websiteId: params.websiteId,
      storeId: '',
      recordType: params.recordType,
      status: params.recordType === 'kitchen_order' ? 'received' : 'pending',
      customerName: params.customerName,
      customerPhone: params.customerPhone,
      customerEmail: params.customerEmail,
      title: params.title || `${params.recordType.replace(/_/g, ' ')} · ${params.customerName}`,
      scheduledAt: params.scheduledAt,
      amount: Number(params.payload?.totalAmount || params.payload?.estimatedCost || 0),
      paymentStatus: 'pending',
      payload: params.payload,
      createdAt: new Date().toISOString(),
    };
    const existing = readLocalRecords(params.websiteId);
    writeLocalRecords(params.websiteId, [localRec, ...existing]);
    return {
      ok: true,
      referenceCode: `LOC-${attemptId.slice(0, 6).toUpperCase()}`,
      record: localRec,
    };
  }

  try {
    const resp = await fetch('/api/public-business-action', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...params,
        attemptId,
      }),
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || !data.ok) {
      return { ok: false, error: data?.error || data?.message || 'Unable to submit request.' };
    }
    return {
      ok: true,
      referenceCode: data.referenceCode,
      record: data.record,
    };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Network error submitting request.' };
  }
}

export async function generateAIBusinessConfig(params: {
  description: string;
  businessName?: string;
  websiteId?: string;
  storeId?: string;
}): Promise<{ recommendation?: AIRecommendedBusinessConfig; error?: string; code?: string }> {
  try {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (isSupabaseConfigured && supabase) {
      const auth = await ensureActiveSupabaseSession();
      const token = auth.session?.access_token;
      if (!token) {
        return { error: 'Please sign in to generate AI business configuration.' };
      }
      headers.Authorization = `Bearer ${token}`;
    }

    const resp = await fetch('/api/ai-business-config', {
      method: 'POST',
      headers,
      body: JSON.stringify(params),
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || !data.ok || !data.recommendation) {
      return {
        code: data?.code,
        error: data?.error || 'Could not generate AI business configuration.',
      };
    }
    return { recommendation: data.recommendation as AIRecommendedBusinessConfig };
  } catch (err: any) {
    return { error: err?.message || 'Network error contacting AI configurator.' };
  }
}
