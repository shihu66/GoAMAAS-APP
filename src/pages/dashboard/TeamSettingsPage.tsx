import React, { useState, useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import { useApp } from '../../context/AppContext';
import { TeamMember } from '../../types';
import {
  Users,
  Store as StoreIcon,
  Bell,
  Lock,
  Plus,
  Trash2,
  CheckCircle2,
  Upload,
  Save,
  Truck,
  CreditCard,
  AlertTriangle,
  Wallet,
  ArrowRight,
  Loader2,
} from 'lucide-react';
import { Modal } from '../../components/ui/Modal';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog';
import { EmptyState } from '../../components/ui/EmptyState';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { supabase, isSupabaseConfigured } from '../../lib/supabase';
import { sanitizeImageUrl, validateImageFileBinaryAndExtension } from '../../lib/security';

interface CourierIntegrationSettings {
  steadfast: {
    enabled: boolean;
    apiKey: string;
    secretKey: string;
    pickupPhone: string;
  };
  pathao: {
    enabled: boolean;
    clientId: string;
    clientSecret: string;
    storeId: string;
  };
  redx: {
    enabled: boolean;
    accessToken: string;
    pickupArea: string;
  };
}

const DEFAULT_COURIER_SETTINGS: CourierIntegrationSettings = {
  steadfast: { enabled: false, apiKey: '', secretKey: '', pickupPhone: '' },
  pathao: { enabled: false, clientId: '', clientSecret: '', storeId: '' },
  redx: { enabled: false, accessToken: '', pickupArea: '' },
};

export function evaluateIntegrationStatus(
  requiredValues: string[],
  enabled: boolean
): 'not_configured' | 'incomplete' | 'credentials_saved' {
  const trimmed = requiredValues.map((v) => (v || '').trim());
  const filledCount = trimmed.filter(Boolean).length;
  if (filledCount === 0) return 'not_configured';
  if (filledCount < trimmed.length) return 'incomplete';
  return enabled ? 'credentials_saved' : 'incomplete';
}

export const TeamSettingsPage: React.FC = () => {
  const {
    activeStore,
    updateActiveStore,
    teamMembers,
    addTeamMember,
    removeTeamMember,
    orderSoundEnabled,
    setOrderSoundEnabled,
    subscribedWebsites,
    uploadWebsiteAsset,
    updateSubscribedWebsite,
    user,
    showToast,
  } = useApp();

  const [activeTab, setActiveTab] = useState<
    'store' | 'couriers' | 'payments' | 'team' | 'security' | 'notifications'
  >('store');

  const storeKey = activeStore?.id || 'default';
  const primarySite = subscribedWebsites.find((w) => w.storeId === activeStore?.id) || subscribedWebsites[0];

  // Store form
  const [storeName, setStoreName] = useState(activeStore?.name || '');
  const [storeCategory, setStoreCategory] = useState(activeStore?.category || '');
  const [storePhone, setStorePhone] = useState(activeStore?.phone || '');
  const [storeAddress, setStoreAddress] = useState(activeStore?.address || '');
  const [storeCurrency, setStoreCurrency] = useState(activeStore?.currency || '৳');
  const [storeLogoUrl, setStoreLogoUrl] = useState('');
  const [isUploadingLogo, setIsUploadingLogo] = useState(false);
  const logoInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setStoreName(activeStore?.name || '');
    setStoreCategory(activeStore?.category || '');
    setStorePhone(activeStore?.phone || '');
    setStoreAddress(activeStore?.address || '');
    setStoreCurrency(activeStore?.currency || '৳');
    let storedLogo = '';
    try {
      storedLogo = localStorage.getItem(`goamaas_store_logo_${storeKey}`) || '';
    } catch {}
    setStoreLogoUrl(sanitizeImageUrl(primarySite?.logoUrl || activeStore?.logo || storedLogo) || '');
  }, [activeStore?.id, activeStore?.name, activeStore?.category, activeStore?.phone, activeStore?.address, activeStore?.currency, activeStore?.logo, primarySite?.logoUrl, storeKey]);

  const handleStoreLogoUpload = async (file: File | undefined) => {
    if (!file) return;
    const binaryCheck = await validateImageFileBinaryAndExtension(file);
    if (!binaryCheck.ok) {
      showToast(binaryCheck.error, 'error');
      return;
    }
    setIsUploadingLogo(true);
    try {
      const { publicUrl, error } = await uploadWebsiteAsset({
        file,
        folder: 'logos',
        websiteId: primarySite?.id,
      });
      if (error || !publicUrl) {
        showToast(error?.message || 'Failed to upload store logo.', 'error');
        return;
      }
      const safeUrl = sanitizeImageUrl(publicUrl);
      if (!safeUrl) {
        showToast('Blocked unsafe logo URL.', 'error');
        return;
      }
      setStoreLogoUrl(safeUrl);
      try {
        localStorage.setItem(`goamaas_store_logo_${storeKey}`, safeUrl);
      } catch {}
      updateActiveStore({ logo: safeUrl });
      if (primarySite?.id) {
        await updateSubscribedWebsite(primarySite.id, { logoUrl: safeUrl }, { silentToast: true });
      }
      showToast('Store logo uploaded and saved!', 'success');
    } finally {
      setIsUploadingLogo(false);
    }
  };

  // Invite modal
  const [isInviteModalOpen, setIsInviteModalOpen] = useState(false);
  const [inviteName, setInviteName] = useState('');
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<TeamMember['role']>('staff');

  // Delete modal
  const [memberToRemove, setMemberToRemove] = useState<TeamMember | null>(null);

  // Security password form
  const [currPassword, setCurrPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [isUpdatingPassword, setIsUpdatingPassword] = useState(false);

  // Notification toggles (persisted per store)
  const [notifyOrderSMS, setNotifyOrderSMS] = useState(true);
  const [notifyLowStock, setNotifyLowStock] = useState(true);
  const [notifyDailySummary, setNotifyDailySummary] = useState(true);
  const [notifyWhatsAppAlerts, setNotifyWhatsAppAlerts] = useState(true);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(`goamaas_store_notifications_${storeKey}`);
      if (raw) {
        const parsed = JSON.parse(raw);
        setNotifyOrderSMS(parsed.notifyOrderSMS ?? true);
        setNotifyLowStock(parsed.notifyLowStock ?? true);
        setNotifyDailySummary(parsed.notifyDailySummary ?? true);
        setNotifyWhatsAppAlerts(parsed.notifyWhatsAppAlerts ?? true);
      }
    } catch {
      // keep defaults
    }
  }, [storeKey]);

  const handleSaveNotificationPrefs = () => {
    try {
      localStorage.setItem(
        `goamaas_store_notifications_${storeKey}`,
        JSON.stringify({
          notifyOrderSMS,
          notifyLowStock,
          notifyDailySummary,
          notifyWhatsAppAlerts,
        })
      );
    } catch {}
    showToast('Workspace notification preferences saved.', 'success');
  };

  // Per-store Courier settings (only non-secret identifiers persisted in localStorage; API secrets stay in session memory only)
  const [courierSettings, setCourierSettings] = useState<CourierIntegrationSettings>(DEFAULT_COURIER_SETTINGS);

  useEffect(() => {
    try {
      const savedCouriers = localStorage.getItem(`goamaas_store_couriers_${storeKey}`);
      if (savedCouriers) {
        const parsed = JSON.parse(savedCouriers);
        setCourierSettings({
          steadfast: {
            enabled: false,
            apiKey: parsed?.steadfast?.apiKey || '',
            secretKey: '',
            pickupPhone: parsed?.steadfast?.pickupPhone || '',
          },
          pathao: {
            enabled: false,
            clientId: parsed?.pathao?.clientId || '',
            clientSecret: '',
            storeId: parsed?.pathao?.storeId || '',
          },
          redx: {
            enabled: false,
            accessToken: '',
            pickupArea: parsed?.redx?.pickupArea || '',
          },
        });
      } else {
        setCourierSettings(DEFAULT_COURIER_SETTINGS);
      }
    } catch {
      setCourierSettings(DEFAULT_COURIER_SETTINGS);
    }

    try {
      // Remove any legacy client-side gateway credential storage
      localStorage.removeItem(`goamaas_store_gateways_${storeKey}`);
    } catch {
      // Ignore storage access issues
    }
  }, [storeKey]);

  const handleSaveCourierSettings = (e: React.FormEvent) => {
    e.preventDefault();
    const normalized: CourierIntegrationSettings = {
      steadfast: {
        ...courierSettings.steadfast,
        enabled:
          courierSettings.steadfast.enabled &&
          Boolean(courierSettings.steadfast.apiKey.trim()) &&
          Boolean(courierSettings.steadfast.secretKey.trim()),
      },
      pathao: {
        ...courierSettings.pathao,
        enabled:
          courierSettings.pathao.enabled &&
          Boolean(courierSettings.pathao.clientId.trim()) &&
          Boolean(courierSettings.pathao.clientSecret.trim()) &&
          Boolean(courierSettings.pathao.storeId.trim()),
      },
      redx: {
        ...courierSettings.redx,
        enabled:
          courierSettings.redx.enabled &&
          Boolean(courierSettings.redx.accessToken.trim()) &&
          Boolean(courierSettings.redx.pickupArea.trim()),
      },
    };
    setCourierSettings(normalized);
    try {
      // Never persist secretKey, clientSecret, or accessToken into browser localStorage
      const safeNonSecretProfile = {
        steadfast: {
          pickupPhone: normalized.steadfast.pickupPhone,
          apiKey: normalized.steadfast.apiKey ? normalized.steadfast.apiKey.slice(0, 6) : '',
        },
        pathao: {
          clientId: normalized.pathao.clientId,
          storeId: normalized.pathao.storeId,
        },
        redx: {
          pickupArea: normalized.redx.pickupArea,
        },
      };
      localStorage.setItem(`goamaas_store_couriers_${storeKey}`, JSON.stringify(safeNonSecretProfile));
    } catch {
      // Ignore storage quota issues
    }
    showToast('Courier pickup metadata saved. API secrets remain in memory only and require server vault setup for auto-dispatch.', 'info');
  };

  const handleSaveStore = (e: React.FormEvent) => {
    e.preventDefault();
    updateActiveStore({
      name: storeName,
      category: storeCategory,
      phone: storePhone,
      address: storeAddress,
      currency: storeCurrency,
    });
  };

  const handleInviteSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    addTeamMember({
      name: inviteName,
      email: inviteEmail,
      role: inviteRole,
      status: 'invited',
    });
    setIsInviteModalOpen(false);
    setInviteName('');
    setInviteEmail('');
  };

  const handleSavePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currPassword.trim()) {
      showToast('Enter your current password to confirm this change.', 'error');
      return;
    }
    if (newPassword.length < 6) {
      showToast('Password must be at least 6 characters.', 'error');
      return;
    }
    if (newPassword !== confirmPassword) {
      showToast('Passwords do not match.', 'error');
      return;
    }
    if (!isSupabaseConfigured || !supabase) {
      showToast('Password updates require an active cloud authentication session.', 'warning');
      return;
    }
    setIsUpdatingPassword(true);
    try {
      const { error } = await supabase.auth.updateUser({ password: newPassword });
      if (error) {
        showToast(error.message, 'error');
        return;
      }
      showToast('Account password updated successfully', 'success');
      setCurrPassword('');
      setNewPassword('');
      setConfirmPassword('');
    } finally {
      setIsUpdatingPassword(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Title */}
      <div>
        <h1 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-white tracking-tight">
          Business Profile, Integrations &amp; Store Settings
        </h1>
        <p className="text-xs text-slate-500 mt-1">
          Configure store branding, courier APIs, customer payment gateways, staff roles, and security for {activeStore?.name || 'your store'}.
        </p>
      </div>

      {/* Navigation Tabs */}
      <div className="flex items-center gap-1 border-b border-slate-200 dark:border-slate-800 text-xs font-semibold overflow-x-auto pb-1">
        <button
          onClick={() => setActiveTab('store')}
          className={`px-4 py-2 rounded-t-lg transition-colors flex items-center gap-2 whitespace-nowrap shrink-0 ${
            activeTab === 'store'
              ? 'bg-white dark:bg-slate-900 text-blue-600 dark:text-blue-400 border-b-2 border-blue-600'
              : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          <StoreIcon className="w-3.5 h-3.5" />
          <span>Store &amp; Branding</span>
        </button>

        <button
          onClick={() => setActiveTab('couriers')}
          className={`px-4 py-2 rounded-t-lg transition-colors flex items-center gap-2 whitespace-nowrap shrink-0 ${
            activeTab === 'couriers'
              ? 'bg-white dark:bg-slate-900 text-blue-600 dark:text-blue-400 border-b-2 border-blue-600'
              : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          <Truck className="w-3.5 h-3.5" />
          <span>Courier Integrations</span>
        </button>

        <button
          onClick={() => setActiveTab('payments')}
          className={`px-4 py-2 rounded-t-lg transition-colors flex items-center gap-2 whitespace-nowrap shrink-0 ${
            activeTab === 'payments'
              ? 'bg-white dark:bg-slate-900 text-blue-600 dark:text-blue-400 border-b-2 border-blue-600'
              : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          <CreditCard className="w-3.5 h-3.5" />
          <span>Payment Gateways</span>
        </button>

        <button
          onClick={() => setActiveTab('team')}
          className={`px-4 py-2 rounded-t-lg transition-colors flex items-center gap-2 whitespace-nowrap shrink-0 ${
            activeTab === 'team'
              ? 'bg-white dark:bg-slate-900 text-blue-600 dark:text-blue-400 border-b-2 border-blue-600'
              : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          <Users className="w-3.5 h-3.5" />
          <span>Team &amp; Roles ({teamMembers.length})</span>
        </button>

        <button
          onClick={() => setActiveTab('notifications')}
          className={`px-4 py-2 rounded-t-lg transition-colors flex items-center gap-2 whitespace-nowrap shrink-0 ${
            activeTab === 'notifications'
              ? 'bg-white dark:bg-slate-900 text-blue-600 dark:text-blue-400 border-b-2 border-blue-600'
              : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          <Bell className="w-3.5 h-3.5" />
          <span>Notifications</span>
        </button>

        <button
          onClick={() => setActiveTab('security')}
          className={`px-4 py-2 rounded-t-lg transition-colors flex items-center gap-2 whitespace-nowrap shrink-0 ${
            activeTab === 'security'
              ? 'bg-white dark:bg-slate-900 text-blue-600 dark:text-blue-400 border-b-2 border-blue-600'
              : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          <Lock className="w-3.5 h-3.5" />
          <span>Security &amp; Passwords</span>
        </button>
      </div>

      {/* TAB 1: Store & Branding Form */}
      {activeTab === 'store' && (
        <div className="max-w-2xl bg-white dark:bg-[#111827] rounded-2xl border border-slate-200/90 dark:border-slate-800 p-6 shadow-xs">
          <form onSubmit={handleSaveStore} className="space-y-4 text-xs">
            {/* Branding Logo UI */}
            <div>
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-2">
                Store Logo &amp; Avatar
              </label>
              <div className="flex items-center gap-4">
                <div className="w-16 h-16 rounded-xl bg-blue-600 text-white flex items-center justify-center font-bold text-xl shadow-xs overflow-hidden border border-slate-200 dark:border-slate-700">
                  {storeLogoUrl ? (
                    <img
                      src={storeLogoUrl}
                      alt={`${storeName || 'Store'} logo`}
                      className="w-full h-full object-contain bg-white p-1"
                    />
                  ) : (
                    storeName.slice(0, 2).toUpperCase() || 'GA'
                  )}
                </div>
                <div>
                  <input
                    ref={logoInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/gif,image/avif"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      e.target.value = '';
                      void handleStoreLogoUpload(file);
                    }}
                  />
                  <button
                    type="button"
                    disabled={isUploadingLogo}
                    onClick={() => logoInputRef.current?.click()}
                    className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors flex items-center gap-1.5 disabled:opacity-60 cursor-pointer"
                  >
                    {isUploadingLogo ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Upload className="w-3.5 h-3.5" />
                    )}
                    <span>{isUploadingLogo ? 'Uploading...' : storeLogoUrl ? 'Replace Logo' : 'Upload New Logo'}</span>
                  </button>
                  <span className="text-[10px] text-slate-400 block mt-1">
                    Recommended 500x500 PNG/WebP (synced with your storefront header)
                  </span>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Official Store Name *
                </label>
                <input
                  type="text"
                  required
                  value={storeName}
                  onChange={(e) => setStoreName(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Commercial Category
                </label>
                <input
                  type="text"
                  value={storeCategory}
                  onChange={(e) => setStoreCategory(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Support Hotline / Phone
                </label>
                <input
                  type="text"
                  value={storePhone}
                  onChange={(e) => setStorePhone(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white font-mono"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Store Currency
                </label>
                <select
                  value={storeCurrency}
                  onChange={(e) => setStoreCurrency(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white"
                >
                  <option value="৳">৳ BDT (Bangladeshi Taka)</option>
                  <option value="$">$ USD (United States Dollar)</option>
                  <option value="€">€ EUR (Euro)</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Dispatch Warehouse / Physical Address
              </label>
              <textarea
                rows={3}
                value={storeAddress}
                onChange={(e) => setStoreAddress(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white"
              />
            </div>

            <div className="pt-2 flex justify-end">
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold transition-colors shadow-xs"
              >
                <Save className="w-3.5 h-3.5" />
                <span>Save Store Profile</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* TAB: Courier Integration Settings */}
      {activeTab === 'couriers' && (
        <form onSubmit={handleSaveCourierSettings} className="space-y-6 max-w-4xl text-xs">
          <div className="p-4 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900/60 text-amber-900 dark:text-amber-200 space-y-1">
            <div className="font-bold flex items-center gap-1.5">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
              <span>External Courier Fees &amp; Credential Requirement Disclosure</span>
            </div>
            <p className="leading-relaxed">
              Configuring courier settings in GoAMAAS is 100% free. Parcel delivery charges, Cash-on-Delivery (COD) collection percentages, and return shipping fees are billed directly by Steadfast, Pathao, or RedX under your merchant agreement. A courier integration remains inactive until all required API credentials are entered and verified with the provider.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
            {/* Steadfast Courier */}
            {(() => {
              const status = evaluateIntegrationStatus(
                [courierSettings.steadfast.apiKey, courierSettings.steadfast.secretKey],
                courierSettings.steadfast.enabled
              );
              return (
                <div className="p-5 rounded-2xl bg-white dark:bg-[#111827] border border-slate-200/90 dark:border-slate-800 space-y-4 flex flex-col justify-between">
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <h3 className="text-sm font-bold text-slate-900 dark:text-white">Steadfast Courier</h3>
                        <p className="text-[11px] text-slate-500 mt-0.5">
                          {status === 'credentials_saved'
                            ? 'Credentials Saved · Subject to Provider Verification'
                            : status === 'incomplete'
                            ? 'Incomplete Credentials — Not Connected'
                            : 'Not Configured'}
                        </p>
                      </div>
                      <input
                        type="checkbox"
                        checked={status === 'credentials_saved'}
                        onChange={(e) => {
                          const nextEnabled = e.target.checked;
                          if (
                            nextEnabled &&
                            (!courierSettings.steadfast.apiKey.trim() || !courierSettings.steadfast.secretKey.trim())
                          ) {
                            showToast('Enter both Steadfast API Key and Secret Key before enabling.', 'warning');
                            return;
                          }
                          setCourierSettings((prev) => ({
                            ...prev,
                            steadfast: { ...prev.steadfast, enabled: nextEnabled },
                          }));
                        }}
                        className="w-4 h-4 text-blue-600 rounded mt-1"
                      />
                    </div>

                    <div>
                      <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">API Key *</label>
                      <input
                        type="text"
                        value={courierSettings.steadfast.apiKey}
                        onChange={(e) =>
                          setCourierSettings((prev) => ({
                            ...prev,
                            steadfast: { ...prev.steadfast, apiKey: e.target.value },
                          }))
                        }
                        placeholder="Steadfast Merchant API Key"
                        className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white font-mono"
                      />
                    </div>

                    <div>
                      <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Secret Key *</label>
                      <input
                        type="password"
                        value={courierSettings.steadfast.secretKey}
                        onChange={(e) =>
                          setCourierSettings((prev) => ({
                            ...prev,
                            steadfast: { ...prev.steadfast, secretKey: e.target.value },
                          }))
                        }
                        placeholder="Steadfast Secret Key"
                        className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white font-mono"
                      />
                    </div>

                    <div>
                      <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Pickup Phone</label>
                      <input
                        type="text"
                        value={courierSettings.steadfast.pickupPhone}
                        onChange={(e) =>
                          setCourierSettings((prev) => ({
                            ...prev,
                            steadfast: { ...prev.steadfast, pickupPhone: e.target.value },
                          }))
                        }
                        placeholder="01XXXXXXXXX"
                        className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white font-mono"
                      />
                    </div>
                  </div>
                </div>
              );
            })()}

            {/* Pathao Courier */}
            {(() => {
              const status = evaluateIntegrationStatus(
                [
                  courierSettings.pathao.clientId,
                  courierSettings.pathao.clientSecret,
                  courierSettings.pathao.storeId,
                ],
                courierSettings.pathao.enabled
              );
              return (
                <div className="p-5 rounded-2xl bg-white dark:bg-[#111827] border border-slate-200/90 dark:border-slate-800 space-y-4 flex flex-col justify-between">
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <h3 className="text-sm font-bold text-slate-900 dark:text-white">Pathao Courier</h3>
                        <p className="text-[11px] text-slate-500 mt-0.5">
                          {status === 'credentials_saved'
                            ? 'Credentials Saved · Subject to Provider Verification'
                            : status === 'incomplete'
                            ? 'Incomplete Credentials — Not Connected'
                            : 'Not Configured'}
                        </p>
                      </div>
                      <input
                        type="checkbox"
                        checked={status === 'credentials_saved'}
                        onChange={(e) => {
                          const nextEnabled = e.target.checked;
                          if (
                            nextEnabled &&
                            (!courierSettings.pathao.clientId.trim() ||
                              !courierSettings.pathao.clientSecret.trim() ||
                              !courierSettings.pathao.storeId.trim())
                          ) {
                            showToast('Enter Pathao Client ID, Client Secret, and Store ID before enabling.', 'warning');
                            return;
                          }
                          setCourierSettings((prev) => ({
                            ...prev,
                            pathao: { ...prev.pathao, enabled: nextEnabled },
                          }));
                        }}
                        className="w-4 h-4 text-blue-600 rounded mt-1"
                      />
                    </div>

                    <div>
                      <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Client ID *</label>
                      <input
                        type="text"
                        value={courierSettings.pathao.clientId}
                        onChange={(e) =>
                          setCourierSettings((prev) => ({
                            ...prev,
                            pathao: { ...prev.pathao, clientId: e.target.value },
                          }))
                        }
                        placeholder="Pathao Hermes Client ID"
                        className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white font-mono"
                      />
                    </div>

                    <div>
                      <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Client Secret *</label>
                      <input
                        type="password"
                        value={courierSettings.pathao.clientSecret}
                        onChange={(e) =>
                          setCourierSettings((prev) => ({
                            ...prev,
                            pathao: { ...prev.pathao, clientSecret: e.target.value },
                          }))
                        }
                        placeholder="Pathao Client Secret"
                        className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white font-mono"
                      />
                    </div>

                    <div>
                      <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Pathao Store ID *</label>
                      <input
                        type="text"
                        value={courierSettings.pathao.storeId}
                        onChange={(e) =>
                          setCourierSettings((prev) => ({
                            ...prev,
                            pathao: { ...prev.pathao, storeId: e.target.value },
                          }))
                        }
                        placeholder="e.g. 104829"
                        className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white font-mono"
                      />
                    </div>
                  </div>
                </div>
              );
            })()}

            {/* RedX Logistics */}
            {(() => {
              const status = evaluateIntegrationStatus(
                [courierSettings.redx.accessToken, courierSettings.redx.pickupArea],
                courierSettings.redx.enabled
              );
              return (
                <div className="p-5 rounded-2xl bg-white dark:bg-[#111827] border border-slate-200/90 dark:border-slate-800 space-y-4 flex flex-col justify-between">
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <h3 className="text-sm font-bold text-slate-900 dark:text-white">RedX Logistics</h3>
                        <p className="text-[11px] text-slate-500 mt-0.5">
                          {status === 'credentials_saved'
                            ? 'Credentials Saved · Subject to Provider Verification'
                            : status === 'incomplete'
                            ? 'Incomplete Credentials — Not Connected'
                            : 'Not Configured'}
                        </p>
                      </div>
                      <input
                        type="checkbox"
                        checked={status === 'credentials_saved'}
                        onChange={(e) => {
                          const nextEnabled = e.target.checked;
                          if (
                            nextEnabled &&
                            (!courierSettings.redx.accessToken.trim() || !courierSettings.redx.pickupArea.trim())
                          ) {
                            showToast('Enter RedX API Access Token and Pickup Area before enabling.', 'warning');
                            return;
                          }
                          setCourierSettings((prev) => ({
                            ...prev,
                            redx: { ...prev.redx, enabled: nextEnabled },
                          }));
                        }}
                        className="w-4 h-4 text-blue-600 rounded mt-1"
                      />
                    </div>

                    <div>
                      <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">API Access Token *</label>
                      <input
                        type="password"
                        value={courierSettings.redx.accessToken}
                        onChange={(e) =>
                          setCourierSettings((prev) => ({
                            ...prev,
                            redx: { ...prev.redx, accessToken: e.target.value },
                          }))
                        }
                        placeholder="RedX Bearer Token"
                        className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white font-mono"
                      />
                    </div>

                    <div>
                      <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">Pickup Area *</label>
                      <input
                        type="text"
                        value={courierSettings.redx.pickupArea}
                        onChange={(e) =>
                          setCourierSettings((prev) => ({
                            ...prev,
                            redx: { ...prev.redx, pickupArea: e.target.value },
                          }))
                        }
                        placeholder="e.g. Dhanmondi, Dhaka"
                        className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white"
                      />
                    </div>
                  </div>
                </div>
              );
            })()}
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold transition-colors shadow-xs cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              <span>Save Courier Settings</span>
            </button>
          </div>
        </form>
      )}

      {/* TAB: Unified Merchant Payment & Delivery Settings Link */}
      {activeTab === 'payments' && (
        <div className="max-w-3xl bg-white dark:bg-[#111827] rounded-2xl border border-slate-200/90 dark:border-slate-800 p-6 shadow-xs space-y-5 text-xs">
          <div className="flex items-start gap-3.5">
            <div className="w-10 h-10 rounded-xl bg-blue-50 dark:bg-blue-950/60 border border-blue-200 dark:border-blue-900 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
              <Wallet className="w-5 h-5" />
            </div>
            <div className="space-y-1.5">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                Payment Methods &amp; Delivery Settings
              </h3>
              <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
                Store payment options (bKash, Nagad, Rocket, Bank Transfer, Cash on Delivery, SSLCommerz) and customer delivery fees now live in a dedicated Payment &amp; Delivery workspace synced securely to your storefront checkout.
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                Merchant API credentials are isolated strictly server-side and never saved in browser local storage or exposed in public website payloads.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              Configure manual wallet instructions, COD rules, delivery zones, and free-shipping thresholds.
            </span>
            <Link
              to="/dashboard/payment-delivery"
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold transition-colors shadow-xs"
            >
              <span>Open Payment &amp; Delivery Settings</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>
        </div>
      )}

      {/* TAB 2: Team Members & Roles */}
      {activeTab === 'team' && (
        <div className="space-y-4">
          <div className="flex justify-between items-center">
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Workspace Staff & Role Permissions
              </h3>
              <p className="text-xs text-slate-500">
                Manage who has access to inventory adjustments and order invoices.
              </p>
            </div>

            <button
              onClick={() => setIsInviteModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold shadow-xs"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Invite Staff Member</span>
            </button>
          </div>

          <div className="rounded-2xl bg-white dark:bg-[#111827] border border-slate-200/90 dark:border-slate-800 shadow-xs overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 text-slate-500 font-semibold">
                  <tr>
                    <th className="py-3 px-4">Member Name</th>
                    <th className="py-3 px-4">Email Address</th>
                    <th className="py-3 px-4">Role</th>
                    <th className="py-3 px-4">Joined Date</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {teamMembers.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="p-4">
                        <EmptyState
                          icon={Users}
                          title="No additional staff members yet"
                          description="Invite trusted team members to help manage products, orders, and inventory."
                          primaryAction={{
                            label: 'Invite Staff Member',
                            onClick: () => setIsInviteModalOpen(true),
                          }}
                        />
                      </td>
                    </tr>
                  ) : (
                    teamMembers.map((m) => (
                      <tr key={m.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors">
                        <td className="py-3.5 px-4 font-semibold text-slate-900 dark:text-white">
                          {m.name}
                        </td>
                        <td className="py-3.5 px-4 text-slate-500 font-mono">
                          {m.email}
                        </td>
                        <td className="py-3.5 px-4">
                          <StatusBadge
                            tone={m.role === 'owner' ? 'info' : m.role === 'admin' ? 'approved' : 'neutral'}
                            label={m.role.toUpperCase()}
                          />
                        </td>
                        <td className="py-3.5 px-4 text-slate-400 font-mono text-[11px]">
                          {m.joinedAt}
                        </td>
                        <td className="py-3.5 px-4 text-right">
                          {m.role !== 'owner' ? (
                            <button
                              onClick={() => setMemberToRemove(m)}
                              className="p-1.5 text-rose-500 hover:text-rose-700 cursor-pointer"
                              title="Remove Team Member"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          ) : (
                            <span className="text-[10px] text-slate-400 italic">Primary Owner</span>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: Notifications Toggles */}
      {activeTab === 'notifications' && (
        <div className="max-w-xl bg-white dark:bg-[#111827] rounded-2xl border border-slate-200/90 dark:border-slate-800 p-6 shadow-xs space-y-4 text-xs">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white mb-2">
            Notification Delivery Channels
          </h3>

          <div className="space-y-3">
            <label className="flex items-center justify-between p-3 rounded-lg border border-slate-100 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/40 cursor-pointer">
              <div>
                <strong className="block font-semibold text-slate-900 dark:text-white">
                  New Customer Order Sound Chime
                </strong>
                <span className="text-slate-500 text-[11px]">
                  Play a subtle confirmation chime in your browser when a new website order arrives
                </span>
              </div>
              <input
                type="checkbox"
                checked={orderSoundEnabled}
                onChange={(e) => setOrderSoundEnabled(e.target.checked)}
                className="w-4 h-4 text-blue-600 rounded"
              />
            </label>

            <label className="flex items-center justify-between p-3 rounded-lg border border-slate-100 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/40">
              <div>
                <strong className="block font-semibold text-slate-900 dark:text-white">Customer Order Dispatch SMS</strong>
                <span className="text-slate-500 text-[11px]">Send automatic tracking SMS when parcel is marked Shipped</span>
              </div>
              <input
                type="checkbox"
                checked={notifyOrderSMS}
                onChange={() => setNotifyOrderSMS(!notifyOrderSMS)}
                className="w-4 h-4 text-blue-600 rounded"
              />
            </label>

            <label className="flex items-center justify-between p-3 rounded-lg border border-slate-100 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/40">
              <div>
                <strong className="block font-semibold text-slate-900 dark:text-white">Low Stock Warning Push</strong>
                <span className="text-slate-500 text-[11px]">Alert merchant when inventory dips below low-stock threshold</span>
              </div>
              <input
                type="checkbox"
                checked={notifyLowStock}
                onChange={() => setNotifyLowStock(!notifyLowStock)}
                className="w-4 h-4 text-blue-600 rounded"
              />
            </label>

            <label className="flex items-center justify-between p-3 rounded-lg border border-slate-100 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/40">
              <div>
                <strong className="block font-semibold text-slate-900 dark:text-white">Daily Revenue & Order Digest</strong>
                <span className="text-slate-500 text-[11px]">Receive summary email at 9:00 PM with gross sales figures</span>
              </div>
              <input
                type="checkbox"
                checked={notifyDailySummary}
                onChange={() => setNotifyDailySummary(!notifyDailySummary)}
                className="w-4 h-4 text-blue-600 rounded"
              />
            </label>

            <label className="flex items-center justify-between p-3 rounded-lg border border-slate-100 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/40">
              <div>
                <strong className="block font-semibold text-slate-900 dark:text-white">WhatsApp Business Alert Webhooks</strong>
                <span className="text-slate-500 text-[11px]">Send live courier delay messages to customers</span>
              </div>
              <input
                type="checkbox"
                checked={notifyWhatsAppAlerts}
                onChange={() => setNotifyWhatsAppAlerts(!notifyWhatsAppAlerts)}
                className="w-4 h-4 text-blue-600 rounded"
              />
            </label>
          </div>

          <div className="pt-2 flex items-center justify-between gap-3">
            <span className="text-[11px] text-slate-500">
              Browser sound alert works immediately; SMS &amp; WhatsApp webhooks require external gateway setup.
            </span>
            <button
              type="button"
              onClick={handleSaveNotificationPrefs}
              className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold shrink-0 cursor-pointer"
            >
              Update Notification Rules
            </button>
          </div>
        </div>
      )}

      {/* TAB 4: Security & Passwords */}
      {activeTab === 'security' && (
        <div className="max-w-md bg-white dark:bg-[#111827] rounded-2xl border border-slate-200/90 dark:border-slate-800 p-6 shadow-xs">
          <form onSubmit={handleSavePassword} className="space-y-4 text-xs">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white mb-2">
              Update Security Password
            </h3>

            <div>
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Current Password *
              </label>
              <input
                type="password"
                required
                value={currPassword}
                onChange={(e) => setCurrPassword(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                New Password *
              </label>
              <input
                type="password"
                required
                minLength={6}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Confirm New Password *
              </label>
              <input
                type="password"
                required
                minLength={6}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white"
              />
            </div>

            <div className="pt-2 flex justify-end">
              <button
                type="submit"
                disabled={isUpdatingPassword}
                className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white font-semibold cursor-pointer"
              >
                {isUpdatingPassword ? 'Updating...' : 'Update Password'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Invite Member Modal */}
      <Modal
        isOpen={isInviteModalOpen}
        onClose={() => setIsInviteModalOpen(false)}
        title="Invite Team Member"
        description="Invited colleagues receive access to your GoAMAAS store operations."
        maxWidth="sm"
      >
        <form onSubmit={handleInviteSubmit} className="space-y-4 text-xs">
          <div>
            <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Member Name *
            </label>
            <input
              type="text"
              required
              value={inviteName}
              onChange={(e) => setInviteName(e.target.value)}
              placeholder="e.g. Mahfuz Rahman"
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white"
            />
          </div>

          <div>
            <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Work Email Address *
            </label>
            <input
              type="email"
              required
              value={inviteEmail}
              onChange={(e) => setInviteEmail(e.target.value)}
              placeholder="e.g. mahfuz@apexstyle.com"
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white"
            />
          </div>

          <div>
            <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Assigned Role
            </label>
            <select
              value={inviteRole}
              onChange={(e) => setInviteRole(e.target.value as any)}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white"
            >
              <option value="staff">Staff (Orders & Products only)</option>
              <option value="manager">Manager (Inventory & Reports)</option>
              <option value="admin">Admin (Full Store Access)</option>
            </select>
          </div>

          <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setIsInviteModalOpen(false)}
              className="px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-4 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold"
            >
              Send Invitation
            </button>
          </div>
        </form>
      </Modal>

      {/* Remove Member Confirmation */}
      <ConfirmDialog
        isOpen={!!memberToRemove}
        onClose={() => setMemberToRemove(null)}
        onConfirm={() => {
          if (memberToRemove) removeTeamMember(memberToRemove.id);
        }}
        title="Remove Staff Access?"
        message={`Are you sure you want to revoke access for ${memberToRemove?.name}? They will no longer be able to log in.`}
        confirmLabel="Remove Access"
        cancelLabel="Keep Member"
        isDestructive
      />
    </div>
  );
};
