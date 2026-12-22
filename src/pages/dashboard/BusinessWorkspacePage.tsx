import React, { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useApp } from '../../context/AppContext';
import { resolveBusinessCapabilities } from '../../data/businessCapabilities';
import {
  BusinessOperationalRecord,
  BusinessRecordKind,
  PublicBusinessWorkspaceConfig,
} from '../../types';
import {
  createWorkspaceRecord,
  deleteWorkspaceRecord,
  fetchWorkspaceRecords,
  updateWorkspaceRecord,
} from '../../lib/businessWorkspaceApi';
import { RestaurantWorkspace } from '../../components/dashboard/modules/RestaurantWorkspace';
import { BookingWorkspace } from '../../components/dashboard/modules/BookingWorkspace';
import { HealthcareWorkspace } from '../../components/dashboard/modules/HealthcareWorkspace';
import { EducationWorkspace } from '../../components/dashboard/modules/EducationWorkspace';
import { RealEstateWorkspace } from '../../components/dashboard/modules/RealEstateWorkspace';
import { HospitalityWorkspace } from '../../components/dashboard/modules/HospitalityWorkspace';
import { SpecializedWorkspaces } from '../../components/dashboard/modules/SpecializedWorkspaces';
import { CustomBuilderWorkspace } from '../../components/dashboard/modules/CustomBuilderWorkspace';
import { Globe, Loader2, ArrowUpRight, AlertCircle } from 'lucide-react';

export const BusinessWorkspacePage: React.FC = () => {
  const { section } = useParams<{ section?: string }>();
  const { activeStore, subscribedWebsites, updateSubscribedWebsite, showToast } = useApp();

  const connectedWebsite = useMemo(() => {
    if (!subscribedWebsites || subscribedWebsites.length === 0) return null;
    if (activeStore) {
      const match = subscribedWebsites.find((w) => w.storeId === activeStore.id);
      if (match) return match;
    }
    return subscribedWebsites[0];
  }, [subscribedWebsites, activeStore]);

  const capabilities = useMemo(
    () => resolveBusinessCapabilities(connectedWebsite, activeStore),
    [connectedWebsite, activeStore]
  );

  const [records, setRecords] = useState<BusinessOperationalRecord[]>([]);
  const [loadingRecords, setLoadingRecords] = useState(false);
  const [recordsError, setRecordsError] = useState<string | null>(null);

  useEffect(() => {
    if (!connectedWebsite?.id) return;
    let cancelled = false;
    setLoadingRecords(true);
    setRecordsError(null);
    void fetchWorkspaceRecords(connectedWebsite.id).then((res) => {
      if (cancelled) return;
      setRecords(res.records || []);
      if (res.error) setRecordsError(res.error);
      setLoadingRecords(false);
    });
    return () => {
      cancelled = true;
    };
  }, [connectedWebsite?.id]);

  if (!connectedWebsite) {
    return (
      <div className="p-8 rounded-2xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 text-center space-y-4">
        <Globe className="w-10 h-10 text-blue-600 mx-auto" />
        <h1 className="text-lg font-bold text-slate-950 dark:text-white">
          Create a Business Website to Unlock Your Workspace
        </h1>
        <p className="text-xs text-slate-600 dark:text-slate-400 max-w-md mx-auto">
          Select your business category (Restaurant, Salon, Clinic, Education, Real Estate, Hotel, Garage, or Store) to configure tailored management tools.
        </p>
        <Link
          to="/create-website"
          className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold"
        >
          Build Business Website
        </Link>
      </div>
    );
  }

  const handleSaveWorkspace = async (nextWorkspace: PublicBusinessWorkspaceConfig) => {
    const res = await updateSubscribedWebsite(connectedWebsite.id, {
      businessWorkspace: nextWorkspace,
    });
    if (res.success) {
      showToast('Business workspace configuration saved.', 'success');
    } else {
      showToast(res.error?.message || 'Failed to save workspace changes.', 'error');
    }
  };

  const handleCreateRecord = async (params: {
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
  }): Promise<boolean> => {
    const res = await createWorkspaceRecord({
      ...params,
      websiteId: connectedWebsite.id,
      storeId: connectedWebsite.storeId,
    });
    if (res.record) {
      setRecords((prev) => [res.record!, ...prev]);
      showToast('Saved record.', 'success');
      return true;
    }
    showToast(res.error || 'Could not save record.', 'error');
    return false;
  };

  const handleUpdateRecord = async (params: {
    id: string;
    status?: string;
    paymentStatus?: 'pending' | 'partial' | 'paid' | 'not_required';
    scheduledAt?: string;
    amount?: number;
    payload?: Record<string, any>;
  }): Promise<boolean> => {
    const res = await updateWorkspaceRecord({
      ...params,
      websiteId: connectedWebsite.id,
    });
    if (res.record) {
      setRecords((prev) => prev.map((r) => (r.id === res.record!.id ? res.record! : r)));
      showToast('Record updated.', 'success');
      return true;
    }
    showToast(res.error || 'Failed to update record.', 'error');
    return false;
  };

  const handleDeleteRecord = async (id: string): Promise<boolean> => {
    const res = await deleteWorkspaceRecord(connectedWebsite.id, id);
    if (res.success) {
      setRecords((prev) => prev.filter((r) => r.id !== id));
      showToast('Record deleted.', 'success');
      return true;
    }
    showToast(res.error || 'Failed to delete record.', 'error');
    return false;
  };

  const moduleProps = {
    website: connectedWebsite,
    workspace: capabilities.workspace,
    section,
    records,
    onSaveWorkspace: handleSaveWorkspace,
    onCreateRecord: handleCreateRecord,
    onUpdateRecord: handleUpdateRecord,
    onDeleteRecord: handleDeleteRecord,
  };

  const renderWorkspaceModule = () => {
    if (section === 'builder') {
      return <CustomBuilderWorkspace {...moduleProps} />;
    }
    if (['events', 'digital', 'logistics', 'non_profit', 'gym', 'salon'].includes(capabilities.niche)) {
      return <SpecializedWorkspaces {...moduleProps} niche={capabilities.niche} />;
    }
    switch (capabilities.primaryModule) {
      case 'restaurant':
        return <RestaurantWorkspace {...moduleProps} />;
      case 'healthcare':
        return <HealthcareWorkspace {...moduleProps} />;
      case 'booking':
      case 'automotive':
      case 'services':
        return <BookingWorkspace {...moduleProps} niche={capabilities.niche} />;
      case 'education':
        return <EducationWorkspace {...moduleProps} />;
      case 'real_estate':
        return <RealEstateWorkspace {...moduleProps} />;
      case 'hospitality':
        return <HospitalityWorkspace {...moduleProps} />;
      case 'general':
      case 'commerce':
      default:
        return <CustomBuilderWorkspace {...moduleProps} />;
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <p className="text-xs font-semibold text-blue-600 dark:text-blue-400">
            {capabilities.definition.label} Workspace
          </p>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-950 dark:text-white tracking-tight mt-0.5">
            {connectedWebsite.businessName}
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-0.5">
            {capabilities.definition.overviewSubtitle}
          </p>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          <Link
            to="/dashboard/workspace/builder"
            className="min-h-[38px] px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap"
          >
            Manage Modules &amp; Add-ons
          </Link>
          <a
            href={`/s/${connectedWebsite.subdomain}`}
            target="_blank"
            rel="noopener noreferrer"
            className="min-h-[38px] px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <span>Open Storefront</span>
            <ArrowUpRight className="w-3.5 h-3.5" />
          </a>
        </div>
      </div>

      {recordsError && (
        <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/60 text-xs text-amber-800 dark:text-amber-200 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{recordsError}</span>
        </div>
      )}

      {loadingRecords && records.length === 0 ? (
        <div className="p-12 rounded-2xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 flex items-center justify-center gap-2 text-xs text-slate-500">
          <Loader2 className="w-4 h-4 animate-spin text-blue-600" />
          <span>Loading business workspace records...</span>
        </div>
      ) : (
        <div key={`${connectedWebsite.id}:${capabilities.niche}:${section || ''}`}>
          {renderWorkspaceModule()}
        </div>
      )}
    </div>
  );
};
