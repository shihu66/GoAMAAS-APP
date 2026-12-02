import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Wallet,
  Truck,
  Plus,
  Edit2,
  Trash2,
  Save,
  Loader2,
  AlertCircle,
  CheckCircle2,
  ShieldCheck,
  Building2,
  Banknote,
  Smartphone,
  CreditCard,
  Globe2,
  Lock,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import {
  MerchantCheckoutSettings,
  MerchantDeliverySettings,
  MerchantDeliveryZone,
  MerchantGatewaySecretInput,
  MerchantGatewaySecretStatus,
  MerchantPaymentMethodConfig,
  MerchantPaymentMode,
  MerchantPaymentProvider,
} from '../../types';
import {
  DEFAULT_MERCHANT_DELIVERY_SETTINGS,
  PAYMENT_PROVIDER_MAP,
  SUPPORTED_PAYMENT_PROVIDERS,
  resolveWebsiteCheckoutSettings,
  sanitizeCheckoutSettingsForPublic,
} from '../../lib/checkoutSettings';
import { Modal } from '../../components/ui/Modal';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog';
import { EmptyState } from '../../components/ui/EmptyState';

function getProviderIcon(provider: MerchantPaymentProvider) {
  switch (provider) {
    case 'cod':
      return Banknote;
    case 'bank_transfer':
      return Building2;
    case 'sslcommerz':
      return CreditCard;
    default:
      return Smartphone;
  }
}

export const PaymentDeliverySettingsPage: React.FC = () => {
  const {
    subscribedWebsites,
    activeStoreId,
    fetchWebsiteCheckoutSettings,
    saveWebsiteCheckoutSettings,
    showToast,
  } = useApp();

  const [selectedWebsiteId, setSelectedWebsiteId] = useState<string>('');
  const [settingsState, setSettingsState] = useState<MerchantCheckoutSettings>({
    configured: true,
    paymentMethods: [],
    deliverySettings: { ...DEFAULT_MERCHANT_DELIVERY_SETTINGS },
  });
  const [secretStatuses, setSecretStatuses] = useState<
    Record<string, MerchantGatewaySecretStatus>
  >({});
  const [pendingSecrets, setPendingSecrets] = useState<
    Record<string, MerchantGatewaySecretInput>
  >({});
  const [isLoadingSettings, setIsLoadingSettings] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);

  // Payment method add/edit modal state
  const [isMethodModalOpen, setIsMethodModalOpen] = useState(false);
  const [editingMethodId, setEditingMethodId] = useState<string | null>(null);
  const [draftProvider, setDraftProvider] = useState<MerchantPaymentProvider>('bkash');
  const [draftMode, setDraftMode] = useState<MerchantPaymentMode>('manual');
  const [draftLabel, setDraftLabel] = useState('bKash');
  const [draftEnabled, setDraftEnabled] = useState(true);
  const [draftWalletType, setDraftWalletType] = useState<'personal' | 'merchant' | 'agent'>(
    'personal'
  );
  const [draftReceivingNumber, setDraftReceivingNumber] = useState('');
  const [draftAccountName, setDraftAccountName] = useState('');
  const [draftBankName, setDraftBankName] = useState('');
  const [draftBranchName, setDraftBranchName] = useState('');
  const [draftRoutingNumber, setDraftRoutingNumber] = useState('');
  const [draftInstructions, setDraftInstructions] = useState('');
  const [draftRequiresTrxId, setDraftRequiresTrxId] = useState(true);

  // Temporary gateway secret inputs inside modal (sent straight to server on Save; cleared immediately)
  const [draftApiEnvironment, setDraftApiEnvironment] = useState<'sandbox' | 'live'>('sandbox');
  const [draftApiMerchantAccount, setDraftApiMerchantAccount] = useState('');
  const [draftApiAppKey, setDraftApiAppKey] = useState('');
  const [draftApiAppSecret, setDraftApiAppSecret] = useState('');
  const [draftApiUsername, setDraftApiUsername] = useState('');
  const [draftApiPassword, setDraftApiPassword] = useState('');
  const [draftApiStoreId, setDraftApiStoreId] = useState('');
  const [draftApiStorePassword, setDraftApiStorePassword] = useState('');

  const [methodToDelete, setMethodToDelete] = useState<MerchantPaymentMethodConfig | null>(null);

  // Extra custom delivery zone modal/inline draft
  const [isZoneModalOpen, setIsZoneModalOpen] = useState(false);
  const [editingZoneId, setEditingZoneId] = useState<string | null>(null);
  const [zoneLabel, setZoneLabel] = useState('');
  const [zoneFee, setZoneFee] = useState('100');
  const [zoneCities, setZoneCities] = useState('');
  const [zoneEnabled, setZoneEnabled] = useState(true);

  // Select merchant website matching activeStoreId or first website
  useEffect(() => {
    if (subscribedWebsites.length === 0) {
      setSelectedWebsiteId('');
      return;
    }
    const currentValid = subscribedWebsites.some((w) => w.id === selectedWebsiteId);
    if (currentValid) return;

    const matchingStoreSite = subscribedWebsites.find((w) => w.storeId === activeStoreId);
    setSelectedWebsiteId(matchingStoreSite?.id || subscribedWebsites[0].id);
  }, [subscribedWebsites, activeStoreId, selectedWebsiteId]);

  const activeWebsite = useMemo(
    () => subscribedWebsites.find((w) => w.id === selectedWebsiteId) || null,
    [subscribedWebsites, selectedWebsiteId]
  );

  // Load saved checkout settings and masked server secret status for selected website
  useEffect(() => {
    let cancelled = false;
    if (!activeWebsite) {
      setSettingsState({
        configured: false,
        paymentMethods: [],
        deliverySettings: { ...DEFAULT_MERCHANT_DELIVERY_SETTINGS },
      });
      setSecretStatuses({});
      setPendingSecrets({});
      return;
    }

    const fallback = resolveWebsiteCheckoutSettings(activeWebsite);
    setSettingsState({
      ...fallback,
      configured: true,
    });
    setPendingSecrets({});
    setHasUnsavedChanges(false);

    const hydrateFromServer = async () => {
      setIsLoadingSettings(true);
      try {
        const res = await fetchWebsiteCheckoutSettings(activeWebsite.id);
        if (cancelled) return;
        if (!res.error && res.checkoutSettings) {
          setSettingsState({
            ...res.checkoutSettings,
            configured: true,
          });
          setHasUnsavedChanges(false);
        }
        setSecretStatuses(res.apiSecretStatuses || {});
      } finally {
        if (!cancelled) setIsLoadingSettings(false);
      }
    };

    void hydrateFromServer();

    return () => {
      cancelled = true;
    };
  }, [activeWebsite?.id]);

  const activeProviderDescriptor = PAYMENT_PROVIDER_MAP.get(draftProvider);

  const openAddMethodModal = () => {
    const def = PAYMENT_PROVIDER_MAP.get('bkash')!;
    setEditingMethodId(null);
    setDraftProvider('bkash');
    setDraftMode(def.defaultMode);
    setDraftLabel(def.label);
    setDraftEnabled(true);
    setDraftWalletType('personal');
    setDraftReceivingNumber('');
    setDraftAccountName('');
    setDraftBankName('');
    setDraftBranchName('');
    setDraftRoutingNumber('');
    setDraftInstructions(
      'Send money to the bKash number shown below and enter your Transaction ID (TrxID).'
    );
    setDraftRequiresTrxId(true);
    setDraftApiEnvironment('sandbox');
    setDraftApiMerchantAccount('');
    setDraftApiAppKey('');
    setDraftApiAppSecret('');
    setDraftApiUsername('');
    setDraftApiPassword('');
    setDraftApiStoreId('');
    setDraftApiStorePassword('');
    setIsMethodModalOpen(true);
  };

  const openEditMethodModal = (method: MerchantPaymentMethodConfig) => {
    setEditingMethodId(method.id);
    setDraftProvider(method.provider);
    setDraftMode(method.mode);
    setDraftLabel(method.label);
    setDraftEnabled(method.enabled);
    setDraftWalletType(method.walletType || 'personal');
    setDraftReceivingNumber(method.receivingNumber || '');
    setDraftAccountName(method.accountName || '');
    setDraftBankName(method.bankName || '');
    setDraftBranchName(method.branchName || '');
    setDraftRoutingNumber(method.routingNumber || '');
    setDraftInstructions(method.instructions || '');
    setDraftRequiresTrxId(method.requiresTransactionId !== false);

    const existingPending = pendingSecrets[method.provider];
    setDraftApiEnvironment(
      existingPending?.environment || secretStatuses[method.provider]?.environment || 'sandbox'
    );
    setDraftApiMerchantAccount(
      existingPending?.merchantAccount || method.apiMerchantAccount || ''
    );
    setDraftApiAppKey(existingPending?.appKey || '');
    setDraftApiAppSecret(existingPending?.appSecret || '');
    setDraftApiUsername(existingPending?.username || '');
    setDraftApiPassword(existingPending?.password || '');
    setDraftApiStoreId(existingPending?.storeId || '');
    setDraftApiStorePassword(existingPending?.storePassword || '');
    setIsMethodModalOpen(true);
  };

  const handleSelectProvider = (nextProvider: MerchantPaymentProvider) => {
    const desc = PAYMENT_PROVIDER_MAP.get(nextProvider);
    setDraftProvider(nextProvider);
    if (!desc) return;
    setDraftMode(desc.defaultMode);
    setDraftLabel(desc.label);
    setDraftRequiresTrxId(nextProvider !== 'cod' && desc.defaultMode === 'manual');
    if (!editingMethodId) {
      if (nextProvider === 'cod') {
        setDraftInstructions('Pay cash to the delivery rider upon receiving your parcel.');
      } else if (nextProvider === 'bank_transfer') {
        setDraftInstructions(
          'Transfer the total amount to the bank account below and enter your bank transfer reference / slip number.'
        );
      } else if (desc.defaultMode === 'manual') {
        setDraftInstructions(
          `Send payment to our ${desc.label} account below and submit your Transaction ID (TrxID).`
        );
      } else {
        setDraftInstructions('');
      }
    }
  };

  const handleSaveMethodModal = (e: React.FormEvent) => {
    e.preventDefault();
    const desc = PAYMENT_PROVIDER_MAP.get(draftProvider);
    if (!desc) return;

    const cleanLabel = draftLabel.trim() || desc.label;
    const enforcedMode: MerchantPaymentMode = desc.supportedModes.includes(draftMode)
      ? draftMode
      : desc.defaultMode;

    if (enforcedMode === 'manual' && draftProvider !== 'cod') {
      if (draftProvider === 'bank_transfer') {
        if (!draftBankName.trim() || !draftReceivingNumber.trim()) {
          showToast('Please enter Bank Name and Bank Account Number.', 'warning');
          return;
        }
      } else if (!draftReceivingNumber.trim()) {
        showToast(`Please enter your receiving ${desc.label} account number.`, 'warning');
        return;
      }
    }

    const existingServerSecret = Boolean(secretStatuses[draftProvider]?.configured);
    const hasNewApiInputs = Boolean(
      draftApiAppKey.trim() ||
        draftApiAppSecret.trim() ||
        draftApiUsername.trim() ||
        draftApiPassword.trim() ||
        draftApiStoreId.trim() ||
        draftApiStorePassword.trim()
    );

    if (enforcedMode === 'api') {
      if (!existingServerSecret && !hasNewApiInputs) {
        showToast(
          `Enter ${desc.label} merchant API credentials or switch to Personal / Manual mode.`,
          'warning'
        );
        return;
      }

      if (
        (hasNewApiInputs || draftApiMerchantAccount.trim()) &&
        (draftProvider === 'bkash' ||
          draftProvider === 'nagad' ||
          draftProvider === 'rocket' ||
          draftProvider === 'sslcommerz')
      ) {
        const apiProvider = draftProvider;
        setPendingSecrets((prev) => ({
          ...prev,
          [apiProvider]: {
            provider: apiProvider,
            environment: draftApiEnvironment,
            merchantAccount: draftApiMerchantAccount.trim() || undefined,
            appKey: draftApiAppKey.trim() || undefined,
            appSecret: draftApiAppSecret.trim() || undefined,
            username: draftApiUsername.trim() || undefined,
            password: draftApiPassword.trim() || undefined,
            storeId: draftApiStoreId.trim() || undefined,
            storePassword: draftApiStorePassword.trim() || undefined,
          },
        }));
      }
    }

    const nextMethod: MerchantPaymentMethodConfig = {
      id: editingMethodId || `pm-${draftProvider}-${Date.now().toString(36)}`,
      provider: draftProvider,
      mode: enforcedMode,
      label: cleanLabel,
      enabled: draftEnabled,
      receivingNumber:
        enforcedMode === 'manual' && draftProvider !== 'cod'
          ? draftReceivingNumber.trim()
          : undefined,
      walletType:
        enforcedMode === 'manual' &&
        (draftProvider === 'bkash' || draftProvider === 'nagad' || draftProvider === 'rocket')
          ? draftWalletType
          : undefined,
      accountName: draftAccountName.trim() || undefined,
      bankName: draftProvider === 'bank_transfer' ? draftBankName.trim() || undefined : undefined,
      branchName:
        draftProvider === 'bank_transfer' ? draftBranchName.trim() || undefined : undefined,
      routingNumber:
        draftProvider === 'bank_transfer' ? draftRoutingNumber.trim() || undefined : undefined,
      instructions: draftInstructions.trim() || undefined,
      requiresTransactionId:
        draftProvider === 'cod' ? false : enforcedMode === 'manual' ? draftRequiresTrxId : false,
      ...(enforcedMode === 'api'
        ? {
            apiConfigured: existingServerSecret || hasNewApiInputs,
            apiProviderVerified: false,
            apiMerchantAccount: draftApiMerchantAccount.trim() || undefined,
            apiNotice: desc.apiIntegrationStatusNote,
          }
        : {}),
      sortOrder: editingMethodId
        ? settingsState.paymentMethods.find((m) => m.id === editingMethodId)?.sortOrder ?? 0
        : settingsState.paymentMethods.length,
    };

    setSettingsState((prev) => {
      const exists = prev.paymentMethods.some((m) => m.id === nextMethod.id);
      const nextList = exists
        ? prev.paymentMethods.map((m) => (m.id === nextMethod.id ? nextMethod : m))
        : [...prev.paymentMethods, nextMethod];
      return {
        ...prev,
        configured: true,
        paymentMethods: nextList,
      };
    });

    setHasUnsavedChanges(true);
    setIsMethodModalOpen(false);
  };

  const handleToggleMethodEnabled = (methodId: string) => {
    setSettingsState((prev) => ({
      ...prev,
      configured: true,
      paymentMethods: prev.paymentMethods.map((m) =>
        m.id === methodId ? { ...m, enabled: !m.enabled } : m
      ),
    }));
    setHasUnsavedChanges(true);
  };

  const handleConfirmDeleteMethod = () => {
    if (!methodToDelete) return;
    setSettingsState((prev) => ({
      ...prev,
      configured: true,
      paymentMethods: prev.paymentMethods.filter((m) => m.id !== methodToDelete.id),
    }));
    setHasUnsavedChanges(true);
    setMethodToDelete(null);
  };

  const updateDelivery = (patch: Partial<MerchantDeliverySettings>) => {
    setSettingsState((prev) => ({
      ...prev,
      configured: true,
      deliverySettings: {
        ...prev.deliverySettings,
        ...patch,
      },
    }));
    setHasUnsavedChanges(true);
  };

  const openAddZoneModal = () => {
    setEditingZoneId(null);
    setZoneLabel('');
    setZoneFee('100');
    setZoneCities('');
    setZoneEnabled(true);
    setIsZoneModalOpen(true);
  };

  const openEditZoneModal = (zone: MerchantDeliveryZone) => {
    setEditingZoneId(zone.id);
    setZoneLabel(zone.label);
    setZoneFee(String(zone.fee));
    setZoneCities((zone.matchCities || []).join(', '));
    setZoneEnabled(zone.enabled);
    setIsZoneModalOpen(true);
  };

  const handleSaveZoneModal = (e: React.FormEvent) => {
    e.preventDefault();
    const label = zoneLabel.trim();
    if (!label) {
      showToast('Enter a delivery zone name.', 'warning');
      return;
    }
    const fee = Math.max(0, Number(zoneFee) || 0);
    const key = label
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '');
    const matchCities = zoneCities
      .split(',')
      .map((c) => c.trim().toLowerCase())
      .filter(Boolean);

    const nextZone: MerchantDeliveryZone = {
      id: editingZoneId || `zone-${Date.now().toString(36)}`,
      key: key || `zone_${Date.now()}`,
      label,
      fee,
      enabled: zoneEnabled,
      ...(matchCities.length > 0 ? { matchCities } : {}),
    };

    const existingZones = settingsState.deliverySettings.extraZones || [];
    const exists = existingZones.some((z) => z.id === nextZone.id);
    updateDelivery({
      extraZones: exists
        ? existingZones.map((z) => (z.id === nextZone.id ? nextZone : z))
        : [...existingZones, nextZone],
    });
    setIsZoneModalOpen(false);
  };

  const handleRemoveZone = (zoneId: string) => {
    const existingZones = settingsState.deliverySettings.extraZones || [];
    updateDelivery({
      extraZones: existingZones.filter((z) => z.id !== zoneId),
    });
  };

  const handleSaveAllSettings = async () => {
    if (!activeWebsite) return;
    const sanitized = sanitizeCheckoutSettingsForPublic({
      ...settingsState,
      configured: true,
    });
    if (!sanitized) return;

    setIsSaving(true);
    try {
      const res = await saveWebsiteCheckoutSettings({
        websiteId: activeWebsite.id,
        checkoutSettings: sanitized,
        gatewaySecrets: pendingSecrets,
      });
      if (res.success && res.checkoutSettings) {
        setSettingsState(res.checkoutSettings);
        setSecretStatuses(res.apiSecretStatuses || {});
        setPendingSecrets({});
        setHasUnsavedChanges(false);
      }
    } finally {
      setIsSaving(false);
    }
  };

  const enabledMethodCount = settingsState.paymentMethods.filter((m) => m.enabled).length;

  return (
    <div className="space-y-6">
      {/* Header & Website Switcher */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-white tracking-tight">
            Payment &amp; Delivery Settings
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Configure storefront checkout payment methods, manual account instructions, delivery zone fees, and free-delivery thresholds.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {subscribedWebsites.length > 1 && (
            <select
              value={selectedWebsiteId}
              onChange={(e) => setSelectedWebsiteId(e.target.value)}
              className="min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-900 dark:text-white"
              aria-label="Select website"
            >
              {subscribedWebsites.map((site) => (
                <option key={site.id} value={site.id}>
                  {site.businessName} ({site.subdomain}.amaas.xyz)
                </option>
              ))}
            </select>
          )}

          {activeWebsite && (
            <button
              type="button"
              data-testid="save-payment-delivery-btn"
              onClick={() => void handleSaveAllSettings()}
              disabled={isSaving || isLoadingSettings}
              className="min-h-[38px] inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-xs font-semibold shadow-xs transition-colors cursor-pointer"
            >
              {isSaving ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Save className="w-3.5 h-3.5" />
              )}
              <span>{isSaving ? 'Saving...' : 'Save Settings'}</span>
            </button>
          )}
        </div>
      </div>

      {!activeWebsite ? (
        <div className="rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 p-6">
          <EmptyState
            icon={Globe2}
            title="No website connected to this store yet"
            description="Create your business website first to configure storefront checkout payment methods and delivery charges."
            primaryAction={{
              label: 'Manage My Website',
              onClick: () => {
                window.location.href = '/dashboard/subscribed-website';
              },
            }}
          />
        </div>
      ) : (
        <>
          {/* Summary Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
            <div className="p-4 rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 space-y-1">
              <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Active Storefront
              </span>
              <p className="text-sm font-bold text-slate-900 dark:text-white truncate">
                {activeWebsite.businessName}
              </p>
              <p className="font-mono text-[11px] text-slate-500 truncate">
                {activeWebsite.subdomain}.amaas.xyz
              </p>
            </div>

            <div className="p-4 rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 space-y-1">
              <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Enabled Payment Methods
              </span>
              <p className="text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                {enabledMethodCount}{' '}
                <span className="text-xs font-normal text-slate-500">
                  / {settingsState.paymentMethods.length} configured
                </span>
              </p>
              <p className="text-[11px] text-slate-500">
                {enabledMethodCount === 0
                  ? 'Checkout blocks orders until at least one method is enabled'
                  : 'Only enabled methods appear at customer checkout'}
              </p>
            </div>

            <div className="p-4 rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 space-y-1">
              <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Delivery Fee Matrix
              </span>
              <p className="text-sm font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                {settingsState.deliverySettings.enabled
                  ? `৳${settingsState.deliverySettings.insideCityCharge} / ৳${settingsState.deliverySettings.outsideCityCharge}`
                  : 'Free Delivery (৳0)'}
              </p>
              <p className="text-[11px] text-slate-500 truncate">
                {settingsState.deliverySettings.freeDeliveryThreshold
                  ? `Free shipping over ৳${settingsState.deliverySettings.freeDeliveryThreshold.toLocaleString()}`
                  : 'Standard zone fees applied'}
              </p>
            </div>
          </div>

          {hasUnsavedChanges && (
            <div
              data-testid="unsaved-payment-settings-banner"
              className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 flex flex-wrap items-center justify-between gap-3 text-xs"
            >
              <div className="flex items-center gap-2 text-amber-900 dark:text-amber-200">
                <AlertCircle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                <span>
                  You have unsaved payment or delivery changes. Click <strong>Save Settings</strong> to publish them to your live storefront checkout.
                </span>
              </div>
              <button
                type="button"
                onClick={() => void handleSaveAllSettings()}
                disabled={isSaving || isLoadingSettings}
                className="px-3.5 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 disabled:opacity-60 text-white font-semibold cursor-pointer"
              >
                {isSaving ? 'Saving...' : 'Save Settings Now'}
              </button>
            </div>
          )}

          {/* Honest Platform Disclosure */}
          <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 flex items-start gap-3 text-xs">
            <ShieldCheck className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />
            <div className="space-y-1 text-slate-600 dark:text-slate-300 leading-relaxed">
              <p className="font-semibold text-slate-900 dark:text-white">
                Manual Transfers Ready Immediately · Automated Gateway Verification Kept Separate
              </p>
              <p>
                Personal / Manual methods (bKash, Nagad, Rocket, Bank Transfer, and Cash on Delivery) work immediately on your live storefront; customers submit their Transaction ID for you to verify inside Orders. Automated provider APIs (bKash PGW, Nagad PGW, Rocket API, SSLCommerz) store credentials server-side only and are marked unverified until live provider webhooks are connected.
              </p>
            </div>
          </div>

          {/* SECTION 1: PAYMENT METHODS */}
          <section className="rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <Wallet className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                <div>
                  <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                    Store Payment Methods
                  </h2>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Customers only see enabled payment methods configured below. Zero hidden fallback options.
                  </p>
                </div>
              </div>

              <button
                type="button"
                data-testid="add-payment-method-btn"
                onClick={openAddMethodModal}
                className="min-h-[36px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-900 dark:bg-blue-600 hover:bg-slate-800 dark:hover:bg-blue-500 text-white text-xs font-semibold cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Payment Method</span>
              </button>
            </div>

            <div className="p-5">
              {isLoadingSettings ? (
                <div className="py-8 flex items-center justify-center gap-2 text-xs text-slate-500">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Loading merchant payment &amp; delivery settings...</span>
                </div>
              ) : settingsState.paymentMethods.length === 0 ? (
                <div className="p-6 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900/40 text-center space-y-3">
                  <AlertCircle className="w-7 h-7 text-amber-500 mx-auto" />
                  <div className="space-y-1 max-w-md mx-auto">
                    <p className="text-xs font-bold text-slate-900 dark:text-white">
                      No payment methods configured for this storefront
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Storefront checkout will stay unavailable until you add and enable at least one payment method (such as bKash, Nagad, Rocket, Bank Transfer, or Cash on Delivery).
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={openAddMethodModal}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add Your First Payment Method</span>
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                  {settingsState.paymentMethods.map((method) => {
                    const Icon = getProviderIcon(method.provider);
                    const serverSecretConfigured = Boolean(
                      secretStatuses[method.provider]?.configured ||
                        pendingSecrets[method.provider] ||
                        method.apiConfigured
                    );

                    return (
                      <div
                        key={method.id}
                        data-testid={`payment-method-card-${method.provider}`}
                        className={`p-4 rounded-xl border transition-colors flex flex-col justify-between gap-3 ${
                          method.enabled
                            ? 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900/70'
                            : 'border-slate-200/70 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/30 opacity-80'
                        }`}
                      >
                        <div className="space-y-2.5">
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex items-center gap-2.5 min-w-0">
                              <div className="w-8 h-8 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 flex items-center justify-center shrink-0">
                                <Icon className="w-4 h-4" />
                              </div>
                              <div className="min-w-0">
                                <p className="font-bold text-slate-900 dark:text-white truncate">
                                  {method.label}
                                </p>
                                <div className="flex flex-wrap items-center gap-1.5 mt-0.5">
                                  <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[10px] font-medium text-slate-600 dark:text-slate-300">
                                    {method.mode === 'api'
                                      ? 'Merchant API'
                                      : method.provider === 'cod'
                                      ? 'Cash on Delivery'
                                      : 'Personal / Manual'}
                                  </span>
                                  {method.mode === 'api' && (
                                    <span className="px-1.5 py-0.5 rounded bg-amber-50 dark:bg-amber-950/60 border border-amber-200 dark:border-amber-900 text-[10px] font-medium text-amber-800 dark:text-amber-300">
                                      Provider Webhook Pending
                                    </span>
                                  )}
                                </div>
                              </div>
                            </div>

                            <label className="inline-flex items-center gap-1.5 cursor-pointer shrink-0">
                              <input
                                type="checkbox"
                                checked={method.enabled}
                                onChange={() => handleToggleMethodEnabled(method.id)}
                                className="w-4 h-4 accent-blue-600 rounded cursor-pointer"
                              />
                              <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                                {method.enabled ? 'Enabled' : 'Disabled'}
                              </span>
                            </label>
                          </div>

                          {method.mode === 'manual' && method.provider !== 'cod' && (
                            <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-800 space-y-1">
                              {method.bankName && (
                                <p className="text-[11px] text-slate-700 dark:text-slate-300">
                                  Bank: <strong>{method.bankName}</strong>
                                  {method.branchName ? ` · ${method.branchName}` : ''}
                                </p>
                              )}
                              {method.receivingNumber && (
                                <p className="text-[11px] font-mono text-slate-900 dark:text-white">
                                  A/C: <strong>{method.receivingNumber}</strong>
                                  {method.walletType ? ` (${method.walletType})` : ''}
                                </p>
                              )}
                              {method.accountName && (
                                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                                  Account Title: {method.accountName}
                                </p>
                              )}
                            </div>
                          )}

                          {method.mode === 'api' && (
                            <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-800 space-y-1 text-[11px]">
                              <div className="flex items-center gap-1.5 text-slate-700 dark:text-slate-300">
                                <Lock className="w-3 h-3 text-slate-500 shrink-0" />
                                <span>
                                  {serverSecretConfigured
                                    ? 'API credentials saved securely on server (secrets masked)'
                                    : 'No server credentials stored yet'}
                                </span>
                              </div>
                              <p className="text-amber-700 dark:text-amber-300">
                                Live automated payment verification is not connected yet.
                              </p>
                            </div>
                          )}

                          {method.instructions && (
                            <p className="text-[11px] text-slate-500 dark:text-slate-400 line-clamp-2">
                              {method.instructions}
                            </p>
                          )}
                        </div>

                        <div className="flex items-center justify-between pt-2 border-t border-slate-100 dark:border-slate-800">
                          <span className="text-[11px] text-slate-400">
                            {method.provider === 'cod'
                              ? 'Verified on delivery'
                              : method.mode === 'manual'
                              ? 'Customer submits TrxID'
                              : 'Server API isolation'}
                          </span>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => openEditMethodModal(method)}
                              className="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Edit2 className="w-3 h-3" />
                              <span>Edit</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setMethodToDelete(method)}
                              className="p-1.5 rounded-md text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                              title="Remove payment method"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </section>

          {/* SECTION 2: DELIVERY SETTINGS */}
          <section className="rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 overflow-hidden text-xs">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <Truck className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                <div>
                  <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                    Delivery Charges &amp; Shipping Zones
                  </h2>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Controls checkout delivery options and server-side order total calculations.
                  </p>
                </div>
              </div>

              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={settingsState.deliverySettings.enabled}
                  onChange={(e) => updateDelivery({ enabled: e.target.checked })}
                  className="w-4 h-4 accent-blue-600 rounded cursor-pointer"
                />
                <span className="font-semibold text-slate-700 dark:text-slate-200">
                  Enable Delivery Fees
                </span>
              </label>
            </div>

            <div className="p-5 space-y-5">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Inside City Label
                  </label>
                  <input
                    type="text"
                    value={settingsState.deliverySettings.insideCityLabel}
                    onChange={(e) => updateDelivery({ insideCityLabel: e.target.value })}
                    placeholder="Inside Dhaka"
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Inside City Fee (৳)
                  </label>
                  <input
                    type="number"
                    min={0}
                    step="1"
                    disabled={!settingsState.deliverySettings.enabled}
                    value={settingsState.deliverySettings.insideCityCharge}
                    onChange={(e) =>
                      updateDelivery({
                        insideCityCharge: Math.max(0, Number(e.target.value) || 0),
                      })
                    }
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white font-mono tabular-nums disabled:opacity-50"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Outside City Label
                  </label>
                  <input
                    type="text"
                    value={settingsState.deliverySettings.outsideCityLabel}
                    onChange={(e) => updateDelivery({ outsideCityLabel: e.target.value })}
                    placeholder="Outside Dhaka"
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Outside City Fee (৳)
                  </label>
                  <input
                    type="number"
                    min={0}
                    step="1"
                    disabled={!settingsState.deliverySettings.enabled}
                    value={settingsState.deliverySettings.outsideCityCharge}
                    onChange={(e) =>
                      updateDelivery({
                        outsideCityCharge: Math.max(0, Number(e.target.value) || 0),
                      })
                    }
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white font-mono tabular-nums disabled:opacity-50"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 border-t border-slate-100 dark:border-slate-800">
                <div className="space-y-2">
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={settingsState.deliverySettings.storePickupEnabled}
                      onChange={(e) => updateDelivery({ storePickupEnabled: e.target.checked })}
                      className="w-4 h-4 accent-blue-600 rounded cursor-pointer"
                    />
                    <span className="font-semibold text-slate-700 dark:text-slate-300">
                      Allow Free Store Pickup (৳0)
                    </span>
                  </label>
                  <input
                    type="text"
                    disabled={!settingsState.deliverySettings.storePickupEnabled}
                    value={settingsState.deliverySettings.storePickupLabel}
                    onChange={(e) => updateDelivery({ storePickupLabel: e.target.value })}
                    placeholder="Store Pickup"
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white disabled:opacity-50"
                  />
                </div>

                <div className="space-y-2">
                  <label className="block font-semibold text-slate-700 dark:text-slate-300">
                    Free Delivery Minimum Order (৳ · Optional)
                  </label>
                  <input
                    type="number"
                    min={0}
                    step="1"
                    disabled={!settingsState.deliverySettings.enabled}
                    value={
                      settingsState.deliverySettings.freeDeliveryThreshold === null ||
                      settingsState.deliverySettings.freeDeliveryThreshold === undefined
                        ? ''
                        : settingsState.deliverySettings.freeDeliveryThreshold
                    }
                    onChange={(e) => {
                      const raw = e.target.value.trim();
                      const val = raw === '' ? null : Math.max(0, Number(raw) || 0);
                      updateDelivery({
                        freeDeliveryThreshold: val && val > 0 ? val : null,
                      });
                    }}
                    placeholder="Leave blank to disable threshold"
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white font-mono tabular-nums disabled:opacity-50"
                  />
                </div>
              </div>

              {/* Extra Custom Delivery Zones */}
              <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h3 className="font-bold text-slate-900 dark:text-white">
                      Additional Delivery Zones (Optional)
                    </h3>
                    <p className="text-[11px] text-slate-500">
                      Add specialized sub-city or express shipping rates.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={openAddZoneModal}
                    className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 font-semibold inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add Zone</span>
                  </button>
                </div>

                {(settingsState.deliverySettings.extraZones || []).length > 0 && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {(settingsState.deliverySettings.extraZones || []).map((zone) => (
                      <div
                        key={zone.id}
                        className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <p className="font-semibold text-slate-900 dark:text-white truncate">
                            {zone.label} ·{' '}
                            <span className="font-mono tabular-nums">৳{zone.fee}</span>
                          </p>
                          <p className="text-[11px] text-slate-500 truncate">
                            {zone.enabled ? 'Enabled' : 'Disabled'}
                            {zone.matchCities && zone.matchCities.length > 0
                              ? ` · Cities: ${zone.matchCities.join(', ')}`
                              : ''}
                          </p>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => openEditZoneModal(zone)}
                            className="p-1.5 text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                            title="Edit zone"
                          >
                            <Edit2 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleRemoveZone(zone.id)}
                            className="p-1.5 text-rose-500 hover:text-rose-700 cursor-pointer"
                            title="Remove zone"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Customer Delivery Policy / Notice (Shown on Checkout)
                </label>
                <textarea
                  rows={2}
                  value={settingsState.deliverySettings.deliveryInstructions || ''}
                  onChange={(e) => updateDelivery({ deliveryInstructions: e.target.value })}
                  placeholder="e.g. Same-day dispatch inside Dhaka for orders placed before 3:00 PM."
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white resize-none"
                />
              </div>

              <div className="flex items-center justify-between pt-3 border-t border-slate-100 dark:border-slate-800">
                <span className="text-[11px] text-slate-500 flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                  <span>Remember to click Save Settings to publish changes to your live checkout.</span>
                </span>
                <button
                  type="button"
                  onClick={() => void handleSaveAllSettings()}
                  disabled={isSaving}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white font-semibold cursor-pointer"
                >
                  {isSaving ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Save className="w-3.5 h-3.5" />
                  )}
                  <span>{isSaving ? 'Saving...' : 'Save Payment & Delivery Settings'}</span>
                </button>
              </div>
            </div>
          </section>
        </>
      )}

      {/* ADD / EDIT PAYMENT METHOD MODAL */}
      <Modal
        isOpen={isMethodModalOpen}
        onClose={() => setIsMethodModalOpen(false)}
        title={editingMethodId ? 'Edit Payment Method' : 'Add Payment Method'}
        description="Configure manual receiving accounts or isolated server-side API credentials."
        maxWidth="lg"
      >
        <form onSubmit={handleSaveMethodModal} className="space-y-4 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Payment Provider *
              </label>
              <select
                value={draftProvider}
                onChange={(e) => handleSelectProvider(e.target.value as MerchantPaymentProvider)}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white font-medium"
              >
                {SUPPORTED_PAYMENT_PROVIDERS.map((p) => (
                  <option key={p.provider} value={p.provider}>
                    {p.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Display Title *
              </label>
              <input
                type="text"
                required
                value={draftLabel}
                onChange={(e) => setDraftLabel(e.target.value)}
                placeholder="e.g. bKash Personal"
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white"
              />
            </div>
          </div>

          {activeProviderDescriptor && activeProviderDescriptor.supportedModes.length > 1 && (
            <div>
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                Integration Mode
              </label>
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => setDraftMode('manual')}
                  className={`p-3 rounded-lg border text-left transition-colors cursor-pointer ${
                    draftMode === 'manual'
                      ? 'border-blue-600 bg-blue-50/70 dark:bg-blue-950/40 text-slate-900 dark:text-white'
                      : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  <span className="font-bold block">Personal / Manual</span>
                  <span className="text-[11px] text-slate-500">
                    Show your number &amp; require customer TrxID
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setDraftMode('api')}
                  className={`p-3 rounded-lg border text-left transition-colors cursor-pointer ${
                    draftMode === 'api'
                      ? 'border-blue-600 bg-blue-50/70 dark:bg-blue-950/40 text-slate-900 dark:text-white'
                      : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  <span className="font-bold block">Merchant API (Server-side)</span>
                  <span className="text-[11px] text-slate-500">
                    Store credentials safely · Webhook verification pending
                  </span>
                </button>
              </div>
            </div>
          )}

          {/* Manual Wallet / Bank Fields */}
          {draftMode === 'manual' && draftProvider !== 'cod' && (
            <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-3">
              {draftProvider === 'bank_transfer' ? (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        Bank Name *
                      </label>
                      <input
                        type="text"
                        required
                        value={draftBankName}
                        onChange={(e) => setDraftBankName(e.target.value)}
                        placeholder="e.g. Dutch-Bangla Bank PLC"
                        className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        Account Number *
                      </label>
                      <input
                        type="text"
                        required
                        value={draftReceivingNumber}
                        onChange={(e) => setDraftReceivingNumber(e.target.value)}
                        placeholder="e.g. 1011200012345"
                        className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white font-mono"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        Account Name
                      </label>
                      <input
                        type="text"
                        value={draftAccountName}
                        onChange={(e) => setDraftAccountName(e.target.value)}
                        placeholder="Account holder title"
                        className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        Branch
                      </label>
                      <input
                        type="text"
                        value={draftBranchName}
                        onChange={(e) => setDraftBranchName(e.target.value)}
                        placeholder="e.g. Gulshan Branch"
                        className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        Routing Number
                      </label>
                      <input
                        type="text"
                        value={draftRoutingNumber}
                        onChange={(e) => setDraftRoutingNumber(e.target.value)}
                        placeholder="Optional"
                        className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white font-mono"
                      />
                    </div>
                  </div>
                </>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Account Type
                    </label>
                    <select
                      value={draftWalletType}
                      onChange={(e) =>
                        setDraftWalletType(e.target.value as 'personal' | 'merchant' | 'agent')
                      }
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
                    >
                      <option value="personal">Personal</option>
                      <option value="merchant">Merchant</option>
                      <option value="agent">Agent</option>
                    </select>
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Receiving Number *
                    </label>
                    <input
                      type="text"
                      required
                      value={draftReceivingNumber}
                      onChange={(e) => setDraftReceivingNumber(e.target.value)}
                      placeholder="01XXXXXXXXX"
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white font-mono"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Account Name (Optional)
                    </label>
                    <input
                      type="text"
                      value={draftAccountName}
                      onChange={(e) => setDraftAccountName(e.target.value)}
                      placeholder="Store / Owner Name"
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
                    />
                  </div>
                </div>
              )}

              <label className="inline-flex items-center gap-2 cursor-pointer pt-1">
                <input
                  type="checkbox"
                  checked={draftRequiresTrxId}
                  onChange={(e) => setDraftRequiresTrxId(e.target.checked)}
                  className="w-4 h-4 accent-blue-600 rounded"
                />
                <span className="font-medium text-slate-700 dark:text-slate-300">
                  Require customer Transaction ID / Reference during checkout
                </span>
              </label>
            </div>
          )}

          {/* Merchant API Credentials (Stored strictly on server) */}
          {draftMode === 'api' && (
            <div className="p-4 rounded-xl bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/60 space-y-3">
              <div className="flex items-start gap-2 text-amber-900 dark:text-amber-200">
                <Lock className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
                <p className="text-[11px] leading-relaxed">
                  {activeProviderDescriptor?.apiIntegrationStatusNote}
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Environment
                  </label>
                  <select
                    value={draftApiEnvironment}
                    onChange={(e) =>
                      setDraftApiEnvironment(e.target.value === 'live' ? 'live' : 'sandbox')
                    }
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
                  >
                    <option value="sandbox">Sandbox / Test</option>
                    <option value="live">Production / Live</option>
                  </select>
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Merchant Account / Wallet
                  </label>
                  <input
                    type="text"
                    value={draftApiMerchantAccount}
                    onChange={(e) => setDraftApiMerchantAccount(e.target.value)}
                    placeholder="01XXXXXXXXX or Merchant Code"
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white font-mono"
                  />
                </div>
              </div>

              {draftProvider === 'sslcommerz' ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      SSLCommerz Store ID
                    </label>
                    <input
                      type="text"
                      value={draftApiStoreId}
                      onChange={(e) => setDraftApiStoreId(e.target.value)}
                      placeholder={
                        secretStatuses[draftProvider]?.configured
                          ? 'Saved on server (leave blank to keep)'
                          : 'Enter Store ID'
                      }
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white font-mono"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      SSLCommerz Store Password
                    </label>
                    <input
                      type="password"
                      value={draftApiStorePassword}
                      onChange={(e) => setDraftApiStorePassword(e.target.value)}
                      placeholder={
                        secretStatuses[draftProvider]?.configured
                          ? 'Saved on server (leave blank to keep)'
                          : 'Enter Store Password'
                      }
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white font-mono"
                    />
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      App Key / Merchant ID
                    </label>
                    <input
                      type="text"
                      value={draftApiAppKey}
                      onChange={(e) => setDraftApiAppKey(e.target.value)}
                      placeholder={
                        secretStatuses[draftProvider]?.configured
                          ? 'Saved on server (leave blank to keep)'
                          : 'Enter App Key'
                      }
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white font-mono"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      App Secret
                    </label>
                    <input
                      type="password"
                      value={draftApiAppSecret}
                      onChange={(e) => setDraftApiAppSecret(e.target.value)}
                      placeholder={
                        secretStatuses[draftProvider]?.configured
                          ? 'Saved on server (leave blank to keep)'
                          : 'Enter App Secret'
                      }
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white font-mono"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      API Username (Optional)
                    </label>
                    <input
                      type="text"
                      value={draftApiUsername}
                      onChange={(e) => setDraftApiUsername(e.target.value)}
                      placeholder="Optional"
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white font-mono"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      API Password (Optional)
                    </label>
                    <input
                      type="password"
                      value={draftApiPassword}
                      onChange={(e) => setDraftApiPassword(e.target.value)}
                      placeholder="Optional"
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white font-mono"
                    />
                  </div>
                </div>
              )}
            </div>
          )}

          <div>
            <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Customer Payment Instructions (Shown on Checkout)
            </label>
            <textarea
              rows={2}
              value={draftInstructions}
              onChange={(e) => setDraftInstructions(e.target.value)}
              placeholder="Explain to customers how to pay using this method..."
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white resize-none"
            />
          </div>

          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={draftEnabled}
              onChange={(e) => setDraftEnabled(e.target.checked)}
              className="w-4 h-4 accent-blue-600 rounded"
            />
            <span className="font-semibold text-slate-700 dark:text-slate-300">
              Enable this payment method for customer checkout
            </span>
          </label>

          <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setIsMethodModalOpen(false)}
              className="px-3.5 py-2 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-semibold cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold cursor-pointer"
            >
              {editingMethodId ? 'Update Payment Method' : 'Add Payment Method'}
            </button>
          </div>
        </form>
      </Modal>

      {/* ADD / EDIT DELIVERY ZONE MODAL */}
      <Modal
        isOpen={isZoneModalOpen}
        onClose={() => setIsZoneModalOpen(false)}
        title={editingZoneId ? 'Edit Delivery Zone' : 'Add Custom Delivery Zone'}
        maxWidth="sm"
      >
        <form onSubmit={handleSaveZoneModal} className="space-y-3.5 text-xs">
          <div>
            <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Zone Name *
            </label>
            <input
              type="text"
              required
              value={zoneLabel}
              onChange={(e) => setZoneLabel(e.target.value)}
              placeholder="e.g. Sub-Dhaka (Gazipur & Savar)"
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white"
            />
          </div>

          <div>
            <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Delivery Charge (৳) *
            </label>
            <input
              type="number"
              min={0}
              required
              value={zoneFee}
              onChange={(e) => setZoneFee(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white font-mono tabular-nums"
            />
          </div>

          <div>
            <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Matching Cities / Districts (Comma-separated, Optional)
            </label>
            <input
              type="text"
              value={zoneCities}
              onChange={(e) => setZoneCities(e.target.value)}
              placeholder="e.g. Gazipur, Savar, Narayanganj"
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white"
            />
          </div>

          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={zoneEnabled}
              onChange={(e) => setZoneEnabled(e.target.checked)}
              className="w-4 h-4 accent-blue-600 rounded"
            />
            <span className="font-semibold text-slate-700 dark:text-slate-300">
              Enable zone at checkout
            </span>
          </label>

          <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setIsZoneModalOpen(false)}
              className="px-3.5 py-2 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-semibold cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold cursor-pointer"
            >
              Save Zone
            </button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        isOpen={Boolean(methodToDelete)}
        onClose={() => setMethodToDelete(null)}
        onConfirm={handleConfirmDeleteMethod}
        title="Remove Payment Method?"
        message={`Customers will no longer see "${methodToDelete?.label}" at checkout after you save your settings.`}
        confirmLabel="Remove"
        isDestructive
      />
    </div>
  );
};
