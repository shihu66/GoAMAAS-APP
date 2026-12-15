import React, { useMemo, useState } from 'react';
import {
  Calendar,
  Clock,
  CheckCircle2,
  MapPin,
  BedDouble,
  Users,
  UtensilsCrossed,
  GraduationCap,
  Building2,
  Briefcase,
  Wrench,
  Sparkles,
  Plus,
  Minus,
  Trash2,
  Loader2,
  AlertCircle,
  Stethoscope,
  SlidersHorizontal,
  ShoppingBag,
  Navigation,
} from 'lucide-react';
import {
  BusinessRecordKind,
  PublicBusinessWorkspaceConfig,
  WebsiteLocationSettings,
  WebsiteSectionConfig,
} from '../../types';
import { ResolvedBusinessCapabilities } from '../../data/businessCapabilities';
import { submitPublicBusinessAction } from '../../lib/businessWorkspaceApi';
import { sanitizeImageUrl } from '../../lib/security';
import { buildGoogleMapsDirectionsUrl } from '../../lib/googleMapsEmbed';

export interface PublicBusinessSectionRenderProps {
  section: WebsiteSectionConfig;
  capabilities: ResolvedBusinessCapabilities;
  workspace: PublicBusinessWorkspaceConfig;
  subdomain: string;
  websiteId?: string;
  businessName: string;
  brandColor: string;
  surfaceColor: string;
  textColor: string;
  buttonRadiusClass: string;
  animRevealClass: string;
  cardHoverClass: string;
  isPublicView: boolean;
  lang: 'en' | 'bn';
}

interface MenuBagItem {
  menuItemId: string;
  name: string;
  unitPrice: number;
  variantName?: string;
  quantity: number;
}

const DEFAULT_TODAY = () => new Date(Date.now() + 86400000).toISOString().slice(0, 10);
const DEFAULT_NEXT_DAY = () => new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10);

function createPublicAttemptId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

export interface UsePublicBusinessSectionsParams {
  capabilities: ResolvedBusinessCapabilities;
  workspace: PublicBusinessWorkspaceConfig;
  subdomain: string;
  websiteId?: string;
  businessName: string;
  siteAddress?: string;
  locationSettings?: WebsiteLocationSettings;
  brandColor: string;
  surfaceColor: string;
  textColor: string;
  buttonRadiusClass: string;
  animRevealClass: string;
  cardHoverClass: string;
  isPublicView: boolean;
  lang: 'en' | 'bn';
}

export function usePublicBusinessSections({
  capabilities,
  workspace,
  subdomain,
  websiteId,
  businessName,
  siteAddress,
  locationSettings,
  brandColor,
  surfaceColor,
  textColor,
  buttonRadiusClass,
  animRevealClass,
  cardHoverClass,
  isPublicView,
  lang,
}: UsePublicBusinessSectionsParams) {
  const { primaryModule, niche } = capabilities;

  // --- Restaurant Menu Bag & Kitchen Order State ---
  const menuItems = useMemo(
    () => (workspace.menuItems || []).filter((m) => m && m.name),
    [workspace.menuItems]
  );
  const menuCategories = useMemo(() => {
    const cats = Array.from(new Set(menuItems.map((m) => m.category || 'Menu').filter(Boolean)));
    return cats;
  }, [menuItems]);
  const [menuCategoryFilter, setMenuCategoryFilter] = useState<string>('all');
  const [selectedMenuVariant, setSelectedMenuVariant] = useState<Record<string, string>>({});
  const [menuBag, setMenuBag] = useState<MenuBagItem[]>([]);
  const [kitchenOrderMode, setKitchenOrderMode] = useState<'delivery' | 'pickup' | 'dine_in'>('delivery');
  const [kitchenAddress, setKitchenAddress] = useState('');
  const [kitchenNotes, setKitchenNotes] = useState('');

  // --- Table Reservation State ---
  const [resPartySize, setResPartySize] = useState<number>(2);
  const [resDate, setResDate] = useState<string>(DEFAULT_TODAY);
  const [resTime, setResTime] = useState<string>('19:30');
  const [resPreference, setResPreference] = useState<string>('Indoor Table');

  // --- Appointment / Salon / Clinic / Agency / Automotive Pre-selected Entity State ---
  const serviceOfferings = useMemo(
    () => (workspace.serviceOfferings || []).filter((s) => s && s.available !== false),
    [workspace.serviceOfferings]
  );
  const staffProfiles = useMemo(
    () => (workspace.staffProfiles || []).filter((s) => s && s.available !== false),
    [workspace.staffProfiles]
  );
  const [selectedServiceId, setSelectedServiceId] = useState<string>(() => serviceOfferings[0]?.id || '');
  const [selectedStaffName, setSelectedStaffName] = useState<string>(() => staffProfiles[0]?.name || '');
  const [apptDate, setApptDate] = useState<string>(DEFAULT_TODAY);
  const [apptTime, setApptTime] = useState<string>('11:00');
  const [vehicleMakeModel, setVehicleMakeModel] = useState('');
  const [vehiclePlate, setVehiclePlate] = useState('');

  // --- Education Enrollment State ---
  const courses = useMemo(
    () => (workspace.courses || []).filter((c) => c && c.available !== false),
    [workspace.courses]
  );
  const batches = useMemo(() => workspace.batches || [], [workspace.batches]);
  const [selectedCourseId, setSelectedCourseId] = useState<string>(() => courses[0]?.id || '');
  const [selectedBatchId, setSelectedBatchId] = useState<string>(() => batches[0]?.id || '');
  const [guardianPhone, setGuardianPhone] = useState('');

  // --- Real Estate Property Filter & Site Visit State ---
  const properties = useMemo(() => workspace.properties || [], [workspace.properties]);
  const agents = useMemo(() => workspace.agents || [], [workspace.agents]);
  const [propertyFilter, setPropertyFilter] = useState<'all' | 'sale' | 'rent'>('all');
  const [selectedPropertyId, setSelectedPropertyId] = useState<string>(() => properties[0]?.id || '');
  const [selectedAgentName, setSelectedAgentName] = useState<string>(() => agents[0]?.name || '');
  const [visitDate, setVisitDate] = useState<string>(DEFAULT_TODAY);
  const [visitTime, setVisitTime] = useState<string>('15:00');

  // --- Hospitality Room Reservation State ---
  const hotelRooms = useMemo(
    () => (workspace.hotelRooms || []).filter((r) => r && r.available !== false),
    [workspace.hotelRooms]
  );
  const [selectedRoomId, setSelectedRoomId] = useState<string>(() => hotelRooms[0]?.id || '');
  const [checkInDate, setCheckInDate] = useState<string>(DEFAULT_TODAY);
  const [checkOutDate, setCheckOutDate] = useState<string>(DEFAULT_NEXT_DAY);
  const [guestsCount, setGuestsCount] = useState<number>(2);

  // --- Custom Fields State ---
  const customFields = useMemo(() => workspace.customFields || [], [workspace.customFields]);
  const [customFieldValues, setCustomFieldValues] = useState<Record<string, string>>({});

  // --- Shared Customer Intake Fields ---
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [customerEmail, setCustomerEmail] = useState('');
  const [notes, setNotes] = useState('');

  // --- Submission State per Form Channel ---
  const [submittingKind, setSubmittingKind] = useState<string | null>(null);
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});
  const [confirmedSubmissions, setConfirmedSubmissions] = useState<
    Record<string, { referenceCode: string; summary: string; isPreview: boolean }>
  >({});

  const menuBagTotal = useMemo(
    () => menuBag.reduce((sum, item) => sum + item.unitPrice * item.quantity, 0),
    [menuBag]
  );

  const selectedRoom = useMemo(
    () => hotelRooms.find((r) => r.id === selectedRoomId) || hotelRooms[0] || null,
    [hotelRooms, selectedRoomId]
  );

  const hotelNights = useMemo(() => {
    const inMs = Date.parse(checkInDate);
    const outMs = Date.parse(checkOutDate);
    if (Number.isFinite(inMs) && Number.isFinite(outMs) && outMs > inMs) {
      return Math.max(1, Math.min(60, Math.round((outMs - inMs) / 86400000)));
    }
    return 1;
  }, [checkInDate, checkOutDate]);

  const scrollToElement = (id: string) => {
    if (typeof document !== 'undefined') {
      document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const handleAddDishToBag = (item: (typeof menuItems)[number]) => {
    if (item.available === false) return;
    const chosenVariantName =
      selectedMenuVariant[item.id] || item.variants?.[0]?.name || undefined;
    const matchedVariant = item.variants?.find((v) => v.name === chosenVariantName);
    const unitPrice = Math.max(0, Number(item.price || 0) + Number(matchedVariant?.priceDelta || 0));

    setMenuBag((prev) => {
      const idx = prev.findIndex(
        (b) => b.menuItemId === item.id && (b.variantName || '') === (chosenVariantName || '')
      );
      if (idx >= 0) {
        const copy = [...prev];
        copy[idx] = { ...copy[idx], quantity: copy[idx].quantity + 1 };
        return copy;
      }
      return [
        ...prev,
        {
          menuItemId: item.id,
          name: item.name,
          unitPrice,
          variantName: chosenVariantName,
          quantity: 1,
        },
      ];
    });
  };

  const handleUpdateBagQty = (menuItemId: string, variantName: string | undefined, delta: number) => {
    setMenuBag((prev) =>
      prev
        .map((it) => {
          if (it.menuItemId !== menuItemId || (it.variantName || '') !== (variantName || '')) {
            return it;
          }
          const next = it.quantity + delta;
          return next > 0 ? { ...it, quantity: next } : null;
        })
        .filter((x): x is MenuBagItem => Boolean(x))
    );
  };

  const runPublicAction = async (
    channelKey: string,
    recordType: BusinessRecordKind,
    title: string,
    scheduledAt: string | undefined,
    payload: Record<string, any>
  ) => {
    setFormErrors((prev) => {
      const copy = { ...prev };
      delete copy[channelKey];
      return copy;
    });

    const trimmedName = customerName.trim();
    const cleanedPhone = customerPhone.replace(/[\s()-]+/g, '').trim();
    if (trimmedName.length < 2) {
      setFormErrors((prev) => ({
        ...prev,
        [channelKey]: lang === 'bn' ? 'আপনার পূর্ণ নাম লিখুন।' : 'Please enter your full name.',
      }));
      return;
    }
    if (!/^(?:\+?8801[3-9]\d{8}|01[3-9]\d{8}|\+?[1-9]\d{7,14})$/.test(cleanedPhone)) {
      setFormErrors((prev) => ({
        ...prev,
        [channelKey]:
          lang === 'bn'
            ? 'সঠিক মোবাইল নম্বর দিন (যেমন 017XXXXXXXX)।'
            : 'Please enter a valid mobile number (e.g., 017XXXXXXXX).',
      }));
      return;
    }

    if (!isPublicView) {
      const previewPrefix =
        recordType === 'kitchen_order'
          ? 'KOT'
          : recordType === 'table_reservation'
            ? 'TBL'
            : recordType === 'appointment'
              ? 'APT'
              : recordType === 'student_enrollment'
                ? 'STU'
                : recordType === 'site_visit'
                  ? 'VIS'
                  : recordType === 'hotel_reservation'
                    ? 'HTL'
                    : recordType === 'repair_job'
                      ? 'JOB'
                      : 'SUB';
      setConfirmedSubmissions((prev) => ({
        ...prev,
        [channelKey]: {
          referenceCode: `${previewPrefix}-PREVIEW`,
          summary: title,
          isPreview: true,
        },
      }));
      return;
    }

    setSubmittingKind(channelKey);
    try {
      const result = await submitPublicBusinessAction({
        subdomain,
        websiteId,
        recordType,
        customerName: trimmedName,
        customerPhone: cleanedPhone,
        customerEmail: customerEmail.trim() || undefined,
        title,
        scheduledAt,
        payload,
        attemptId: createPublicAttemptId(channelKey),
      });
      if (!result.ok || !result.referenceCode) {
        setFormErrors((prev) => ({
          ...prev,
          [channelKey]: result.error || 'Unable to submit request right now. Please try again.',
        }));
        return;
      }
      setConfirmedSubmissions((prev) => ({
        ...prev,
        [channelKey]: {
          referenceCode: result.referenceCode!,
          summary: title,
          isPreview: false,
        },
      }));
      if (recordType === 'kitchen_order') {
        setMenuBag([]);
        setKitchenAddress('');
      }
      setNotes('');
    } finally {
      setSubmittingKind(null);
    }
  };

  const renderConfirmationBanner = (channelKey: string) => {
    const conf = confirmedSubmissions[channelKey];
    if (!conf) return null;
    return (
      <div className="p-5 rounded-2xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30 space-y-3 text-left">
        <div className="flex items-start gap-3">
          <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
          <div className="space-y-1 flex-1">
            <h4 className="text-sm font-bold text-slate-900 dark:text-white">
              {conf.isPreview
                ? 'Preview Submission Ready'
                : lang === 'bn'
                  ? 'আপনার অনুরোধটি সফলভাবে গৃহীত হয়েছে'
                  : 'Request Confirmed'}
            </h4>
            <p className="text-xs text-slate-600 dark:text-slate-300">
              {conf.summary} — Reference:{' '}
              <strong className="font-mono text-slate-900 dark:text-white">
                {conf.referenceCode}
              </strong>
            </p>
            {conf.isPreview && (
              <p className="text-[11px] text-amber-700 dark:text-amber-300">
                Live visitor submissions route directly into your GoAMAAS Workspace inbox once published.
              </p>
            )}
          </div>
        </div>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setConfirmedSubmissions((prev) => {
              const copy = { ...prev };
              delete copy[channelKey];
              return copy;
            });
          }}
          className={`px-3.5 py-1.5 ${buttonRadiusClass} border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-100 cursor-pointer`}
        >
          Submit Another Request
        </button>
      </div>
    );
  };

  const renderSectionContent = (section: WebsiteSectionConfig): React.ReactNode => {
    switch (section.type) {
      case 'menu': {
        const filteredMenu =
          menuCategoryFilter === 'all'
            ? menuItems
            : menuItems.filter((m) => (m.category || 'Menu') === menuCategoryFilter);

        return (
          <section
            id="menu"
            className={`py-14 px-4 sm:px-6 max-w-5xl mx-auto space-y-8 ${animRevealClass}`}
          >
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
              <div className="space-y-1.5">
                <span
                  className="text-xs font-bold uppercase tracking-wider inline-flex items-center gap-1.5"
                  style={{ color: brandColor }}
                >
                  <UtensilsCrossed className="w-3.5 h-3.5" />
                  <span>{lang === 'bn' ? 'মেনু ও অর্ডার' : 'Fresh Menu & Ordering'}</span>
                </span>
                <h3
                  className="text-2xl sm:text-3xl font-extrabold tracking-tight"
                  style={{ color: textColor }}
                >
                  {section.title || 'Our Menu'}
                </h3>
                {section.subtitle && (
                  <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
                    {section.subtitle}
                  </p>
                )}
              </div>

              {menuCategories.length > 1 && (
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setMenuCategoryFilter('all');
                    }}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                      menuCategoryFilter === 'all'
                        ? 'text-white'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                    }`}
                    style={menuCategoryFilter === 'all' ? { backgroundColor: brandColor } : undefined}
                  >
                    All ({menuItems.length})
                  </button>
                  {menuCategories.map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setMenuCategoryFilter(cat);
                      }}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                        menuCategoryFilter === cat
                          ? 'text-white'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                      }`}
                      style={
                        menuCategoryFilter === cat ? { backgroundColor: brandColor } : undefined
                      }
                    >
                      {cat}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {filteredMenu.length === 0 ? (
              <div className="p-8 rounded-2xl border border-dashed border-slate-200 dark:border-slate-700 text-center text-xs text-slate-500 dark:text-slate-400">
                Add dishes to your menu in the Restaurant Workspace to display them here.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {filteredMenu.map((item) => {
                  const chosenVariant =
                    selectedMenuVariant[item.id] || item.variants?.[0]?.name || '';
                  const vObj = item.variants?.find((v) => v.name === chosenVariant);
                  const displayPrice = Number(item.price || 0) + Number(vObj?.priceDelta || 0);
                  const safeImg = sanitizeImageUrl(item.imageUrl);

                  return (
                    <div
                      key={item.id}
                      className={`p-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col justify-between gap-3 ${cardHoverClass}`}
                    >
                      <div className="flex items-start gap-3.5">
                        {safeImg && (
                          <img
                            src={safeImg}
                            alt={item.name}
                            referrerPolicy="no-referrer"
                            className="w-20 h-20 rounded-xl object-cover border border-slate-100 dark:border-slate-800 shrink-0"
                          />
                        )}
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex items-start justify-between gap-2">
                            <h4 className="text-sm font-bold text-slate-900 dark:text-white leading-snug">
                              {item.name}
                            </h4>
                            <span
                              className="text-sm font-extrabold font-mono tabular-nums shrink-0"
                              style={{ color: brandColor }}
                            >
                              ৳{displayPrice.toLocaleString()}
                            </span>
                          </div>
                          {item.description && (
                            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                              {item.description}
                            </p>
                          )}
                          <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400 pt-0.5">
                            <span>{item.category}</span>
                            {typeof item.prepTimeMinutes === 'number' && (
                              <span className="font-mono">· {item.prepTimeMinutes}m prep</span>
                            )}
                            {item.dietaryTags && item.dietaryTags.length > 0 && (
                              <span className="uppercase tracking-wider font-semibold text-emerald-700 dark:text-emerald-400">
                                · {item.dietaryTags.join(', ')}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                        {item.variants && item.variants.length > 0 ? (
                          <select
                            aria-label={`${item.name} portion`}
                            value={chosenVariant}
                            onClick={(e) => e.stopPropagation()}
                            onChange={(e) =>
                              setSelectedMenuVariant((prev) => ({
                                ...prev,
                                [item.id]: e.target.value,
                              }))
                            }
                            className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs text-slate-700 dark:text-slate-200"
                          >
                            {item.variants.map((v) => (
                              <option key={v.id} value={v.name}>
                                {v.name}{' '}
                                {v.priceDelta > 0
                                  ? `(+৳${v.priceDelta})`
                                  : v.priceDelta < 0
                                    ? `(-৳${Math.abs(v.priceDelta)})`
                                    : ''}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <span className="text-[11px] font-medium text-slate-400">
                            {item.available === false ? 'Currently Unavailable' : 'Freshly Prepared'}
                          </span>
                        )}

                        <button
                          type="button"
                          disabled={item.available === false}
                          onClick={(e) => {
                            e.stopPropagation();
                            handleAddDishToBag(item);
                          }}
                          className={`px-3.5 py-1.5 ${buttonRadiusClass} text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-40 cursor-pointer`}
                          style={{ backgroundColor: brandColor }}
                        >
                          <Plus className="w-3.5 h-3.5" />
                          <span>{item.available === false ? 'Sold Out' : 'Add to Order'}</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Kitchen Order Tray & Quick Checkout */}
            <div
              id="kitchen-order-checkout"
              onClick={(e) => e.stopPropagation()}
              className="rounded-2xl border border-slate-200 dark:border-slate-800 p-5 sm:p-6 space-y-5"
              style={{ backgroundColor: surfaceColor }}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <ShoppingBag className="w-4 h-4" style={{ color: brandColor }} />
                  <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                    {lang === 'bn' ? 'আপনার ফুড অর্ডার' : 'Your Food Order'}
                  </h4>
                </div>
                <span className="text-xs font-mono tabular-nums font-bold text-slate-700 dark:text-slate-200">
                  {menuBag.reduce((s, i) => s + i.quantity, 0)} items · ৳
                  {menuBagTotal.toLocaleString()}
                </span>
              </div>

              {confirmedSubmissions.kitchen_order ? (
                renderConfirmationBanner('kitchen_order')
              ) : menuBag.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Select dishes from the menu above to start a food delivery, pickup, or dine-in order.
                </p>
              ) : (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void runPublicAction(
                      'kitchen_order',
                      'kitchen_order',
                      `Food Order (${kitchenOrderMode.replace('_', ' ')})`,
                      undefined,
                      {
                        items: menuBag.map((b) => ({
                          menuItemId: b.menuItemId,
                          quantity: b.quantity,
                          variantName: b.variantName,
                        })),
                        orderMode: kitchenOrderMode,
                        deliveryAddress:
                          kitchenOrderMode === 'delivery' ? kitchenAddress.trim() : undefined,
                        notes: kitchenNotes.trim() || undefined,
                      }
                    );
                  }}
                  className="grid grid-cols-1 lg:grid-cols-12 gap-5"
                >
                  <div className="lg:col-span-5 space-y-2">
                    {menuBag.map((line) => (
                      <div
                        key={`${line.menuItemId}-${line.variantName || 'std'}`}
                        className="p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-slate-900 dark:text-white truncate">
                            {line.name}
                            {line.variantName ? ` (${line.variantName})` : ''}
                          </div>
                          <div className="text-[11px] font-mono tabular-nums text-slate-500">
                            ৳{line.unitPrice.toLocaleString()} × {line.quantity}
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleUpdateBagQty(line.menuItemId, line.variantName, -1)}
                            className="w-6 h-6 rounded border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-600 dark:text-slate-300 cursor-pointer"
                          >
                            <Minus className="w-3 h-3" />
                          </button>
                          <span className="text-xs font-mono font-bold w-5 text-center tabular-nums">
                            {line.quantity}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleUpdateBagQty(line.menuItemId, line.variantName, 1)}
                            className="w-6 h-6 rounded border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-600 dark:text-slate-300 cursor-pointer"
                          >
                            <Plus className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              handleUpdateBagQty(line.menuItemId, line.variantName, -line.quantity)
                            }
                            className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                    <div className="pt-2 flex justify-between text-sm font-extrabold text-slate-900 dark:text-white">
                      <span>Estimated Total</span>
                      <span className="font-mono tabular-nums" style={{ color: brandColor }}>
                        ৳{menuBagTotal.toLocaleString()}
                      </span>
                    </div>
                  </div>

                  <div className="lg:col-span-7 space-y-3 text-xs">
                    <div className="grid grid-cols-3 gap-2">
                      {(
                        [
                          { id: 'delivery', label: 'Delivery' },
                          { id: 'pickup', label: 'Pickup' },
                          { id: 'dine_in', label: 'Dine-in' },
                        ] as const
                      ).map((mode) => (
                        <button
                          key={mode.id}
                          type="button"
                          onClick={() => setKitchenOrderMode(mode.id)}
                          className={`py-2 px-3 rounded-lg border text-xs font-semibold cursor-pointer ${
                            kitchenOrderMode === mode.id
                              ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300'
                              : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200'
                          }`}
                        >
                          {mode.label}
                        </button>
                      ))}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <input
                        type="text"
                        required
                        value={customerName}
                        onChange={(e) => setCustomerName(e.target.value)}
                        placeholder="Your full name *"
                        className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white text-xs"
                      />
                      <input
                        type="tel"
                        required
                        value={customerPhone}
                        onChange={(e) => setCustomerPhone(e.target.value)}
                        placeholder="Mobile (017XXXXXXXX) *"
                        className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white font-mono text-xs"
                      />
                    </div>

                    {kitchenOrderMode === 'delivery' && (
                      <input
                        type="text"
                        required
                        value={kitchenAddress}
                        onChange={(e) => setKitchenAddress(e.target.value)}
                        placeholder="Delivery address / House & Road *"
                        className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white text-xs"
                      />
                    )}

                    <input
                      type="text"
                      value={kitchenNotes}
                      onChange={(e) => setKitchenNotes(e.target.value)}
                      placeholder="Spice level, allergies, or table preference (optional)"
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white text-xs"
                    />

                    {formErrors.kitchen_order && (
                      <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 flex items-center gap-2 text-xs">
                        <AlertCircle className="w-4 h-4 shrink-0" />
                        <span>{formErrors.kitchen_order}</span>
                      </div>
                    )}

                    <button
                      type="submit"
                      disabled={submittingKind === 'kitchen_order'}
                      className={`w-full py-2.5 px-4 ${buttonRadiusClass} text-white text-xs font-bold inline-flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer`}
                      style={{ backgroundColor: brandColor }}
                    >
                      {submittingKind === 'kitchen_order' && (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      )}
                      <span>Place Kitchen Order · ৳{menuBagTotal.toLocaleString()}</span>
                    </button>
                  </div>
                </form>
              )}
            </div>
          </section>
        );
      }

      case 'reservations': {
        return (
          <section
            id="reservations"
            onClick={(e) => e.stopPropagation()}
            className={`py-14 px-4 sm:px-6 max-w-5xl mx-auto ${animRevealClass}`}
          >
            <div
              className="rounded-2xl border border-slate-200 dark:border-slate-800 p-6 sm:p-8 space-y-5"
              style={{ backgroundColor: surfaceColor }}
            >
              <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
                <div>
                  <span
                    className="text-xs font-bold uppercase tracking-wider inline-flex items-center gap-1.5"
                    style={{ color: brandColor }}
                  >
                    <Calendar className="w-3.5 h-3.5" />
                    <span>Table Reservations</span>
                  </span>
                  <h3
                    className="text-xl sm:text-2xl font-extrabold tracking-tight"
                    style={{ color: textColor }}
                  >
                    {section.title || 'Reserve a Table'}
                  </h3>
                  {section.subtitle && (
                    <p className="text-xs text-slate-500 dark:text-slate-400">{section.subtitle}</p>
                  )}
                </div>
                {workspace.categorySettings?.openingHours && (
                  <span className="text-xs text-slate-500 dark:text-slate-400 font-medium">
                    Hours: {workspace.categorySettings.openingHours}
                  </span>
                )}
              </div>

              {confirmedSubmissions.table_reservation ? (
                renderConfirmationBanner('table_reservation')
              ) : (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void runPublicAction(
                      'table_reservation',
                      'table_reservation',
                      `Table for ${resPartySize} · ${resDate} ${resTime}`,
                      `${resDate} ${resTime}`,
                      {
                        partySize: resPartySize,
                        reservationDate: resDate,
                        reservationTime: resTime,
                        tablePreference: resPreference,
                        notes: notes.trim() || undefined,
                      }
                    );
                  }}
                  className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs"
                >
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                      Guest Name *
                    </label>
                    <input
                      type="text"
                      required
                      value={customerName}
                      onChange={(e) => setCustomerName(e.target.value)}
                      placeholder="Full name"
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                      Mobile Number *
                    </label>
                    <input
                      type="tel"
                      required
                      value={customerPhone}
                      onChange={(e) => setCustomerPhone(e.target.value)}
                      placeholder="017XXXXXXXX"
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                      Guests
                    </label>
                    <select
                      value={resPartySize}
                      onChange={(e) => setResPartySize(Number(e.target.value))}
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
                    >
                      {[1, 2, 3, 4, 5, 6, 8, 10, 12, 16].map((n) => (
                        <option key={n} value={n}>
                          {n} {n === 1 ? 'Guest' : 'Guests'}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                      Date
                    </label>
                    <input
                      type="date"
                      required
                      value={resDate}
                      onChange={(e) => setResDate(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                      Time Slot
                    </label>
                    <input
                      type="time"
                      required
                      value={resTime}
                      onChange={(e) => setResTime(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                      Seating Preference
                    </label>
                    <select
                      value={resPreference}
                      onChange={(e) => setResPreference(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
                    >
                      <option value="Indoor Table">Indoor Table</option>
                      <option value="Window / Booth">Window / Booth</option>
                      <option value="Outdoor Patio">Outdoor Patio</option>
                      <option value="Private Family Corner">Private Family Corner</option>
                    </select>
                  </div>

                  {formErrors.table_reservation && (
                    <div className="sm:col-span-2 lg:col-span-3 p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 flex items-center gap-2">
                      <AlertCircle className="w-4 h-4 shrink-0" />
                      <span>{formErrors.table_reservation}</span>
                    </div>
                  )}

                  <div className="sm:col-span-2 lg:col-span-3 pt-1">
                    <button
                      type="submit"
                      disabled={submittingKind === 'table_reservation'}
                      className={`px-6 py-2.5 ${buttonRadiusClass} text-white text-xs font-bold inline-flex items-center gap-2 disabled:opacity-50 cursor-pointer`}
                      style={{ backgroundColor: brandColor }}
                    >
                      {submittingKind === 'table_reservation' && (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      )}
                      <span>Confirm Table Reservation</span>
                    </button>
                  </div>
                </form>
              )}
            </div>
          </section>
        );
      }

      case 'services': {
        return (
          <section
            id="services-offerings"
            className={`py-14 px-4 sm:px-6 max-w-5xl mx-auto space-y-6 ${animRevealClass}`}
          >
            <div className="space-y-1">
              <span
                className="text-xs font-bold uppercase tracking-wider inline-flex items-center gap-1.5"
                style={{ color: brandColor }}
              >
                <Briefcase className="w-3.5 h-3.5" />
                <span>
                  {niche === 'clinic'
                    ? 'Consultation Services'
                    : niche === 'automotive'
                      ? 'Workshop Packages'
                      : 'Services & Packages'}
                </span>
              </span>
              <h3
                className="text-2xl sm:text-3xl font-extrabold tracking-tight"
                style={{ color: textColor }}
              >
                {section.title || 'Services & Pricing'}
              </h3>
              {section.subtitle && (
                <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
                  {section.subtitle}
                </p>
              )}
            </div>

            {serviceOfferings.length === 0 ? (
              <div className="p-8 rounded-2xl border border-dashed border-slate-200 dark:border-slate-700 text-center text-xs text-slate-500">
                Add services in your Workspace to list durations and pricing here.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
                {serviceOfferings.map((srv) => (
                  <div
                    key={srv.id}
                    className={`p-5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col justify-between gap-4 ${cardHoverClass}`}
                  >
                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                        <span className="font-semibold uppercase tracking-wide">
                          {srv.category || 'Service'}
                        </span>
                        <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                          <Clock className="w-3 h-3" />
                          {srv.durationMinutes} min
                        </span>
                      </div>
                      <h4 className="text-base font-bold text-slate-900 dark:text-white leading-snug">
                        {srv.name}
                      </h4>
                      {srv.description && (
                        <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                          {srv.description}
                        </p>
                      )}
                    </div>

                    <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-3">
                      <span
                        className="text-base font-extrabold font-mono tabular-nums"
                        style={{ color: brandColor }}
                      >
                        ৳{Number(srv.price || 0).toLocaleString()}
                      </span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedServiceId(srv.id);
                          scrollToElement('booking-form');
                        }}
                        className={`px-3.5 py-2 ${buttonRadiusClass} text-white text-xs font-semibold cursor-pointer`}
                        style={{ backgroundColor: brandColor }}
                      >
                        {niche === 'automotive' ? 'Schedule Service' : 'Book Now'}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        );
      }

      case 'staff':
      case 'doctors': {
        const isDoctorSection = section.type === 'doctors' || niche === 'clinic';
        return (
          <section
            id={isDoctorSection ? 'doctors' : 'staff'}
            className={`py-14 px-4 sm:px-6 max-w-5xl mx-auto space-y-6 ${animRevealClass}`}
          >
            <div className="space-y-1">
              <span
                className="text-xs font-bold uppercase tracking-wider inline-flex items-center gap-1.5"
                style={{ color: brandColor }}
              >
                {isDoctorSection ? (
                  <Stethoscope className="w-3.5 h-3.5" />
                ) : (
                  <Users className="w-3.5 h-3.5" />
                )}
                <span>{isDoctorSection ? 'Chamber Directory' : 'Specialists'}</span>
              </span>
              <h3
                className="text-2xl sm:text-3xl font-extrabold tracking-tight"
                style={{ color: textColor }}
              >
                {section.title || (isDoctorSection ? 'Doctors & Consultation Hours' : 'Meet Our Team')}
              </h3>
              {section.subtitle && (
                <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
                  {section.subtitle}
                </p>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
              {staffProfiles.map((member) => {
                const avatar = sanitizeImageUrl(member.avatarUrl);
                return (
                  <div
                    key={member.id}
                    className={`p-5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col justify-between gap-4 ${cardHoverClass}`}
                  >
                    <div className="space-y-2.5">
                      <div className="flex items-center gap-3">
                        {avatar ? (
                          <img
                            src={avatar}
                            alt={member.name}
                            referrerPolicy="no-referrer"
                            className="w-12 h-12 rounded-xl object-cover border border-slate-200"
                          />
                        ) : (
                          <div
                            className="w-12 h-12 rounded-xl flex items-center justify-center text-white font-bold text-base shrink-0"
                            style={{ backgroundColor: brandColor }}
                          >
                            {member.name.charAt(0).toUpperCase()}
                          </div>
                        )}
                        <div className="min-w-0">
                          <h4 className="text-sm font-bold text-slate-900 dark:text-white truncate">
                            {member.name}
                          </h4>
                          <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                            {member.roleTitle}
                          </p>
                        </div>
                      </div>
                      {member.specialty && (
                        <p className="text-xs font-medium text-slate-700 dark:text-slate-200">
                          {member.specialty}
                        </p>
                      )}
                      {(member.workingHours || member.workingDays?.length) && (
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          {member.workingDays?.join(', ')}{' '}
                          {member.workingHours ? `· ${member.workingHours}` : ''}
                        </p>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setSelectedStaffName(member.name);
                        scrollToElement('booking-form');
                      }}
                      className="w-full py-2 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-100 cursor-pointer"
                    >
                      {isDoctorSection ? 'Request Visit with Doctor' : 'Book with Specialist'}
                    </button>
                  </div>
                );
              })}
            </div>

            {isDoctorSection &&
              (() => {
                const effectiveAddr = (locationSettings?.address || siteAddress || '').trim();
                const dirUrl = buildGoogleMapsDirectionsUrl({
                  address: effectiveAddr,
                  mapsShareUrl: locationSettings?.mapsShareUrl,
                  resolvedMapUrl: locationSettings?.resolvedMapUrl,
                  businessName,
                  placeName: locationSettings?.placeName,
                  latitude: locationSettings?.latitude,
                  longitude: locationSettings?.longitude,
                });
                if (!effectiveAddr && !dirUrl) return null;
                return (
                  <div className="p-4 sm:p-5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="flex items-start gap-2.5 text-xs text-slate-600 dark:text-slate-300">
                      <MapPin className="w-4 h-4 shrink-0 mt-0.5" style={{ color: brandColor }} />
                      <div>
                        <p className="font-bold text-slate-900 dark:text-white">
                          {locationSettings?.placeName || businessName}
                        </p>
                        {effectiveAddr && <p>{effectiveAddr}</p>}
                      </div>
                    </div>
                    {dirUrl && (
                      <a
                        href={dirUrl}
                        target="_blank"
                        rel="noreferrer"
                        className={`inline-flex items-center justify-center gap-1.5 px-3.5 py-2 ${buttonRadiusClass} border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 shrink-0`}
                      >
                        <Navigation className="w-3.5 h-3.5" style={{ color: brandColor }} />
                        <span>{lang === 'bn' ? 'দিকনির্দেশনা পান' : 'Get Directions'}</span>
                      </a>
                    )}
                  </div>
                );
              })()}
          </section>
        );
      }

      case 'courses': {
        return (
          <section
            id="courses"
            className={`py-14 px-4 sm:px-6 max-w-5xl mx-auto space-y-6 ${animRevealClass}`}
          >
            <div className="space-y-1">
              <span
                className="text-xs font-bold uppercase tracking-wider inline-flex items-center gap-1.5"
                style={{ color: brandColor }}
              >
                <GraduationCap className="w-3.5 h-3.5" />
                <span>Courses & Training</span>
              </span>
              <h3
                className="text-2xl sm:text-3xl font-extrabold tracking-tight"
                style={{ color: textColor }}
              >
                {section.title || 'Courses & Programs'}
              </h3>
              {section.subtitle && (
                <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
                  {section.subtitle}
                </p>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              {courses.map((course) => (
                <div
                  key={course.id}
                  className={`p-5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col justify-between gap-4 ${cardHoverClass}`}
                >
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                      <span className="font-semibold uppercase tracking-wide">
                        {course.category || 'Program'} · {course.mode.replace('_', ' ')}
                      </span>
                      <span className="font-mono">{course.durationLabel}</span>
                    </div>
                    <h4 className="text-base font-bold text-slate-900 dark:text-white">
                      {course.title}
                    </h4>
                    {course.syllabusSummary && (
                      <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                        {course.syllabusSummary}
                      </p>
                    )}
                    {course.instructorName && (
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Instructor: <strong className="text-slate-700 dark:text-slate-200">{course.instructorName}</strong>
                      </p>
                    )}
                  </div>

                  <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-3">
                    <span
                      className="text-base font-extrabold font-mono tabular-nums"
                      style={{ color: brandColor }}
                    >
                      ৳{Number(course.feeAmount || 0).toLocaleString()}
                    </span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setSelectedCourseId(course.id);
                        const matchBatch = batches.find((b) => b.courseId === course.id);
                        if (matchBatch) setSelectedBatchId(matchBatch.id);
                        scrollToElement('booking-form');
                      }}
                      className={`px-4 py-2 ${buttonRadiusClass} text-white text-xs font-semibold cursor-pointer`}
                      style={{ backgroundColor: brandColor }}
                    >
                      Enroll Now
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </section>
        );
      }

      case 'batches': {
        return (
          <section
            id="batches"
            className={`py-12 px-4 sm:px-6 max-w-5xl mx-auto space-y-5 ${animRevealClass}`}
          >
            <div className="space-y-1">
              <h3 className="text-xl sm:text-2xl font-extrabold tracking-tight" style={{ color: textColor }}>
                {section.title || 'Upcoming Batches'}
              </h3>
              {section.subtitle && (
                <p className="text-xs text-slate-500 dark:text-slate-400">{section.subtitle}</p>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {batches.map((batch) => {
                const remaining = Math.max(0, Number(batch.seatsTotal || 0) - Number(batch.seatsEnrolled || 0));
                return (
                  <div
                    key={batch.id}
                    className="p-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="space-y-1">
                      <div className="text-xs font-bold text-slate-900 dark:text-white">
                        {batch.batchName}
                      </div>
                      <div className="text-xs text-slate-600 dark:text-slate-300">
                        {batch.courseTitle}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {batch.scheduleLabel} · Starts {batch.startDate}
                      </div>
                    </div>

                    <div className="flex sm:flex-col items-center sm:items-end justify-between gap-2 shrink-0">
                      <span className="text-[11px] font-mono tabular-nums font-semibold text-emerald-700 dark:text-emerald-400">
                        {remaining} seats open
                      </span>
                      <button
                        type="button"
                        disabled={batch.status === 'full' || remaining === 0}
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedCourseId(batch.courseId);
                          setSelectedBatchId(batch.id);
                          scrollToElement('booking-form');
                        }}
                        className={`px-3.5 py-1.5 ${buttonRadiusClass} text-white text-xs font-semibold disabled:opacity-40 cursor-pointer`}
                        style={{ backgroundColor: brandColor }}
                      >
                        {batch.status === 'full' || remaining === 0 ? 'Batch Full' : 'Join Batch'}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        );
      }

      case 'properties': {
        const filteredProperties =
          propertyFilter === 'all'
            ? properties
            : properties.filter((p) => p.listingType === propertyFilter);

        return (
          <section
            id="properties"
            className={`py-14 px-4 sm:px-6 max-w-5xl mx-auto space-y-6 ${animRevealClass}`}
          >
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
              <div className="space-y-1">
                <span
                  className="text-xs font-bold uppercase tracking-wider inline-flex items-center gap-1.5"
                  style={{ color: brandColor }}
                >
                  <Building2 className="w-3.5 h-3.5" />
                  <span>Property Showcase</span>
                </span>
                <h3
                  className="text-2xl sm:text-3xl font-extrabold tracking-tight"
                  style={{ color: textColor }}
                >
                  {section.title || 'Featured Properties'}
                </h3>
              </div>

              <div className="flex items-center gap-1.5">
                {(['all', 'sale', 'rent'] as const).map((tab) => (
                  <button
                    key={tab}
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setPropertyFilter(tab);
                    }}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                      propertyFilter === tab
                        ? 'text-white'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                    }`}
                    style={propertyFilter === tab ? { backgroundColor: brandColor } : undefined}
                  >
                    {tab === 'all' ? 'All Listings' : tab === 'sale' ? 'For Sale' : 'For Rent'}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              {filteredProperties.map((prop) => {
                const safeImg = sanitizeImageUrl(prop.imageUrl);
                return (
                  <div
                    key={prop.id}
                    className={`rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden flex flex-col justify-between ${cardHoverClass}`}
                  >
                    <div>
                      {safeImg && (
                        <div className="h-44 w-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                          <img
                            src={safeImg}
                            alt={prop.title}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover"
                          />
                        </div>
                      )}
                      <div className="p-5 space-y-2">
                        <div className="flex items-center justify-between gap-2 text-[11px] uppercase tracking-wide text-slate-500 dark:text-slate-400">
                          <span>
                            {prop.propertyType} · For {prop.listingType}
                          </span>
                          <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                            {prop.status}
                          </span>
                        </div>
                        <h4 className="text-base font-bold text-slate-900 dark:text-white">
                          {prop.title}
                        </h4>
                        <div className="flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <MapPin className="w-3.5 h-3.5 shrink-0" />
                            <span className="truncate">{prop.location}</span>
                          </div>
                          {(() => {
                            const propDirUrl = buildGoogleMapsDirectionsUrl({
                              address: prop.location,
                              businessName: prop.title,
                            });
                            if (!propDirUrl) return null;
                            return (
                              <a
                                href={propDirUrl}
                                target="_blank"
                                rel="noreferrer"
                                onClick={(e) => e.stopPropagation()}
                                className="inline-flex items-center gap-1 text-[11px] font-semibold hover:underline shrink-0"
                                style={{ color: brandColor }}
                              >
                                <Navigation className="w-3 h-3" />
                                <span>{lang === 'bn' ? 'দিকনির্দেশনা' : 'Directions'}</span>
                              </a>
                            );
                          })()}
                        </div>
                        <div className="flex flex-wrap items-center gap-3 text-xs font-mono tabular-nums text-slate-700 dark:text-slate-300 pt-1">
                          {typeof prop.bedrooms === 'number' && prop.bedrooms > 0 && (
                            <span>{prop.bedrooms} Beds</span>
                          )}
                          {typeof prop.bathrooms === 'number' && prop.bathrooms > 0 && (
                            <span>{prop.bathrooms} Baths</span>
                          )}
                          {typeof prop.areaSqft === 'number' && prop.areaSqft > 0 && (
                            <span>{prop.areaSqft.toLocaleString()} sqft</span>
                          )}
                        </div>
                        {prop.description && (
                          <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed pt-1">
                            {prop.description}
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="px-5 py-3.5 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-3">
                      <span
                        className="text-base font-extrabold font-mono tabular-nums"
                        style={{ color: brandColor }}
                      >
                        {prop.priceLabel || `৳${Number(prop.price || 0).toLocaleString()}`}
                      </span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedPropertyId(prop.id);
                          if (prop.agentName) setSelectedAgentName(prop.agentName);
                          scrollToElement('booking-form');
                        }}
                        className={`px-3.5 py-2 ${buttonRadiusClass} text-white text-xs font-semibold cursor-pointer`}
                        style={{ backgroundColor: brandColor }}
                      >
                        Schedule Site Visit
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        );
      }

      case 'agents': {
        return (
          <section
            id="agents"
            className={`py-12 px-4 sm:px-6 max-w-5xl mx-auto space-y-5 ${animRevealClass}`}
          >
            <h3 className="text-xl sm:text-2xl font-extrabold tracking-tight" style={{ color: textColor }}>
              {section.title || 'Property Advisors'}
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {agents.map((agent) => (
                <div
                  key={agent.id}
                  className="p-5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3"
                >
                  <div className="flex items-center gap-3">
                    <div
                      className="w-11 h-11 rounded-xl flex items-center justify-center text-white font-bold text-sm shrink-0"
                      style={{ backgroundColor: brandColor }}
                    >
                      {agent.name.charAt(0).toUpperCase()}
                    </div>
                    <div>
                      <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                        {agent.name}
                      </h4>
                      <p className="text-xs text-slate-500 dark:text-slate-400">{agent.title}</p>
                    </div>
                  </div>
                  {agent.specialty && (
                    <p className="text-xs text-slate-600 dark:text-slate-300">{agent.specialty}</p>
                  )}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setSelectedAgentName(agent.name);
                      scrollToElement('booking-form');
                    }}
                    className="w-full py-2 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-100 cursor-pointer"
                  >
                    Book Guided Tour
                  </button>
                </div>
              ))}
            </div>
          </section>
        );
      }

      case 'rooms': {
        return (
          <section
            id="rooms"
            className={`py-14 px-4 sm:px-6 max-w-5xl mx-auto space-y-6 ${animRevealClass}`}
          >
            <div className="space-y-1">
              <span
                className="text-xs font-bold uppercase tracking-wider inline-flex items-center gap-1.5"
                style={{ color: brandColor }}
              >
                <BedDouble className="w-3.5 h-3.5" />
                <span>Rooms & Suites</span>
              </span>
              <h3
                className="text-2xl sm:text-3xl font-extrabold tracking-tight"
                style={{ color: textColor }}
              >
                {section.title || 'Accommodations & Rates'}
              </h3>
              {section.subtitle && (
                <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
                  {section.subtitle}
                </p>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              {hotelRooms.map((room) => {
                const safeImg = sanitizeImageUrl(room.imageUrl);
                return (
                  <div
                    key={room.id}
                    className={`rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden flex flex-col justify-between ${cardHoverClass}`}
                  >
                    <div>
                      {safeImg && (
                        <div className="h-44 w-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                          <img
                            src={safeImg}
                            alt={room.name}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover"
                          />
                        </div>
                      )}
                      <div className="p-5 space-y-2.5">
                        <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                          <span className="uppercase tracking-wide font-semibold">
                            {room.roomType}
                          </span>
                          <span className="font-mono tabular-nums">
                            Up to {room.maxGuests} Guests
                          </span>
                        </div>
                        <h4 className="text-base font-bold text-slate-900 dark:text-white">
                          {room.name}
                        </h4>
                        {room.bedConfig && (
                          <p className="text-xs font-medium text-slate-700 dark:text-slate-200">
                            {room.bedConfig}
                          </p>
                        )}
                        {room.description && (
                          <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                            {room.description}
                          </p>
                        )}
                        {room.amenities && room.amenities.length > 0 && (
                          <p className="text-[11px] text-slate-500 dark:text-slate-400">
                            Amenities: {room.amenities.join(' · ')}
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="px-5 py-3.5 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-3">
                      <div>
                        <span
                          className="text-base font-extrabold font-mono tabular-nums"
                          style={{ color: brandColor }}
                        >
                          ৳{Number(room.nightlyRate || 0).toLocaleString()}
                        </span>
                        <span className="text-[11px] text-slate-500 dark:text-slate-400">
                          {' '}
                          / night
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedRoomId(room.id);
                          scrollToElement('booking-form');
                        }}
                        className={`px-4 py-2 ${buttonRadiusClass} text-white text-xs font-semibold cursor-pointer`}
                        style={{ backgroundColor: brandColor }}
                      >
                        Book Stay
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            {(() => {
              const effectiveAddr = (locationSettings?.address || siteAddress || '').trim();
              const dirUrl = buildGoogleMapsDirectionsUrl({
                address: effectiveAddr,
                mapsShareUrl: locationSettings?.mapsShareUrl,
                resolvedMapUrl: locationSettings?.resolvedMapUrl,
                businessName,
                placeName: locationSettings?.placeName,
                latitude: locationSettings?.latitude,
                longitude: locationSettings?.longitude,
              });
              if (!effectiveAddr && !dirUrl) return null;
              return (
                <div className="p-4 sm:p-5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-start gap-2.5 text-xs text-slate-600 dark:text-slate-300">
                    <MapPin className="w-4 h-4 shrink-0 mt-0.5" style={{ color: brandColor }} />
                    <div>
                      <p className="font-bold text-slate-900 dark:text-white">
                        {locationSettings?.placeName || businessName}
                      </p>
                      {effectiveAddr && <p>{effectiveAddr}</p>}
                    </div>
                  </div>
                  {dirUrl && (
                    <a
                      href={dirUrl}
                      target="_blank"
                      rel="noreferrer"
                      className={`inline-flex items-center justify-center gap-1.5 px-3.5 py-2 ${buttonRadiusClass} border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 shrink-0`}
                    >
                      <Navigation className="w-3.5 h-3.5" style={{ color: brandColor }} />
                      <span>{lang === 'bn' ? 'দিকনির্দেশনা পান' : 'Get Directions'}</span>
                    </a>
                  )}
                </div>
              );
            })()}
          </section>
        );
      }

      case 'projects': {
        const projects = workspace.agencyProjects || [];
        return (
          <section
            id="projects"
            className={`py-14 px-4 sm:px-6 max-w-5xl mx-auto space-y-6 ${animRevealClass}`}
          >
            <div className="space-y-1">
              <span
                className="text-xs font-bold uppercase tracking-wider inline-flex items-center gap-1.5"
                style={{ color: brandColor }}
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>Portfolio & Work</span>
              </span>
              <h3
                className="text-2xl sm:text-3xl font-extrabold tracking-tight"
                style={{ color: textColor }}
              >
                {section.title || 'Selected Case Studies'}
              </h3>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              {projects.map((proj) => {
                const safeImg = sanitizeImageUrl(proj.imageUrl);
                return (
                  <div
                    key={proj.id}
                    className={`rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden p-5 space-y-3 ${cardHoverClass}`}
                  >
                    {safeImg && (
                      <div className="h-40 rounded-xl overflow-hidden bg-slate-100 dark:bg-slate-800">
                        <img
                          src={safeImg}
                          alt={proj.title}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                      </div>
                    )}
                    <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                      <span className="uppercase tracking-wide font-semibold">
                        {proj.clientCategory || 'Project'}
                      </span>
                      <span className="capitalize">{proj.status.replace('_', ' ')}</span>
                    </div>
                    <h4 className="text-base font-bold text-slate-900 dark:text-white">
                      {proj.title}
                    </h4>
                    {proj.summary && (
                      <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                        {proj.summary}
                      </p>
                    )}
                    {proj.deliverables && proj.deliverables.length > 0 && (
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        Deliverables: {proj.deliverables.join(' · ')}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        );
      }

      case 'vehicles': {
        const vehicleTypes = workspace.vehicleTypesSupported || [];
        return (
          <section
            id="vehicles"
            className={`py-12 px-4 sm:px-6 max-w-5xl mx-auto space-y-5 ${animRevealClass}`}
          >
            <div className="space-y-1">
              <span
                className="text-xs font-bold uppercase tracking-wider inline-flex items-center gap-1.5"
                style={{ color: brandColor }}
              >
                <Wrench className="w-3.5 h-3.5" />
                <span>Supported Vehicles</span>
              </span>
              <h3 className="text-xl sm:text-2xl font-extrabold tracking-tight" style={{ color: textColor }}>
                {section.title || 'Vehicles & Service Bays'}
              </h3>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-3">
              {vehicleTypes.map((vt) => (
                <button
                  key={vt}
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setVehicleMakeModel(vt);
                    scrollToElement('booking-form');
                  }}
                  className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-blue-500 text-left space-y-1 cursor-pointer transition-colors"
                >
                  <Wrench className="w-4 h-4" style={{ color: brandColor }} />
                  <div className="text-xs font-bold text-slate-900 dark:text-white">{vt}</div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Book bay →</div>
                </button>
              ))}
            </div>
          </section>
        );
      }

      case 'custom_section': {
        const blocks = workspace.customSections || [];
        return (
          <section
            id="custom-offerings"
            className={`py-14 px-4 sm:px-6 max-w-5xl mx-auto space-y-8 ${animRevealClass}`}
          >
            {blocks.length === 0 ? (
              <div className="space-y-4">
                <h3 className="text-2xl font-extrabold tracking-tight" style={{ color: textColor }}>
                  {section.title || 'Featured Capabilities & Offerings'}
                </h3>
                {section.subtitle && (
                  <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
                    {section.subtitle}
                  </p>
                )}
              </div>
            ) : (
              blocks.map((block) => (
                <div key={block.id} className="space-y-5">
                  <div className="space-y-1">
                    <span
                      className="text-xs font-bold uppercase tracking-wider inline-flex items-center gap-1.5"
                      style={{ color: brandColor }}
                    >
                      <SlidersHorizontal className="w-3.5 h-3.5" />
                      <span>Custom Module</span>
                    </span>
                    <h3
                      className="text-2xl font-extrabold tracking-tight"
                      style={{ color: textColor }}
                    >
                      {block.title}
                    </h3>
                    {block.subtitle && (
                      <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
                        {block.subtitle}
                      </p>
                    )}
                  </div>
                  <div
                    className={
                      block.layout === 'list'
                        ? 'space-y-3'
                        : 'grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4'
                    }
                  >
                    {block.items.map((item) => (
                      <div
                        key={item.id}
                        className={`p-5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-2 ${cardHoverClass}`}
                      >
                        <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                          <span>{item.subtitle || 'Offering'}</span>
                          {item.meta && (
                            <span
                              className="font-mono font-bold tabular-nums"
                              style={{ color: brandColor }}
                            >
                              {item.meta}
                            </span>
                          )}
                        </div>
                        <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                          {item.title}
                        </h4>
                        {item.description && (
                          <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                            {item.description}
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              ))
            )}
          </section>
        );
      }

      case 'booking_form': {
        const useCustomSubmission =
          primaryModule === 'general' ||
          (capabilities.enabledAddons.has('custom_builder') &&
            primaryModule !== 'booking' &&
            primaryModule !== 'healthcare' &&
            primaryModule !== 'education' &&
            primaryModule !== 'real_estate' &&
            primaryModule !== 'hospitality' &&
            primaryModule !== 'automotive' &&
            primaryModule !== 'restaurant');

        const selectedService =
          serviceOfferings.find((s) => s.id === selectedServiceId) || serviceOfferings[0] || null;
        const selectedCourse =
          courses.find((c) => c.id === selectedCourseId) || courses[0] || null;
        const selectedBatch =
          batches.find((b) => b.id === selectedBatchId) || batches[0] || null;
        const selectedProperty =
          properties.find((p) => p.id === selectedPropertyId) || properties[0] || null;

        const formTitle =
          section.title ||
          workspace.customBookingTitle ||
          (primaryModule === 'education'
            ? 'Enroll in a Course or Batch'
            : primaryModule === 'real_estate'
              ? 'Schedule a Property Site Visit'
              : primaryModule === 'hospitality'
                ? 'Reserve Your Stay'
                : primaryModule === 'automotive'
                  ? 'Book Vehicle Service Bay'
                  : niche === 'clinic'
                    ? 'Book Outpatient Chamber Visit'
                    : 'Book an Appointment');

        const submitButtonLabel =
          workspace.customBookingSubmitLabel || capabilities.definition.primaryCtaDefault || 'Submit';

        return (
          <section
            id="booking-form"
            onClick={(e) => e.stopPropagation()}
            className={`py-14 px-4 sm:px-6 max-w-4xl mx-auto ${animRevealClass}`}
          >
            <div
              className="rounded-2xl border border-slate-200 dark:border-slate-800 p-6 sm:p-8 space-y-5 shadow-xs"
              style={{ backgroundColor: surfaceColor }}
            >
              <div className="space-y-1">
                <span
                  className="text-xs font-bold uppercase tracking-wider inline-flex items-center gap-1.5"
                  style={{ color: brandColor }}
                >
                  <Calendar className="w-3.5 h-3.5" />
                  <span>{businessName} · Direct Scheduling</span>
                </span>
                <h3
                  className="text-xl sm:text-2xl font-extrabold tracking-tight"
                  style={{ color: textColor }}
                >
                  {formTitle}
                </h3>
                {section.subtitle && (
                  <p className="text-xs text-slate-500 dark:text-slate-400">{section.subtitle}</p>
                )}
              </div>

              {confirmedSubmissions.booking_form ? (
                renderConfirmationBanner('booking_form')
              ) : (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (primaryModule === 'education') {
                      void runPublicAction(
                        'booking_form',
                        'student_enrollment',
                        `${selectedCourse?.title || 'Course Enrollment'} · ${customerName.trim()}`,
                        undefined,
                        {
                          courseId: selectedCourse?.id,
                          courseTitle: selectedCourse?.title || 'Course Enrollment',
                          batchId: selectedBatch?.id,
                          batchName: selectedBatch?.batchName,
                          guardianPhone: guardianPhone.trim() || undefined,
                          notes: notes.trim() || undefined,
                        }
                      );
                    } else if (primaryModule === 'real_estate') {
                      void runPublicAction(
                        'booking_form',
                        'site_visit',
                        `Site Visit · ${selectedProperty?.title || 'Property Tour'}`,
                        `${visitDate} ${visitTime}`,
                        {
                          propertyId: selectedProperty?.id,
                          propertyTitle: selectedProperty?.title || 'Property Viewing',
                          agentName: selectedAgentName || selectedProperty?.agentName || undefined,
                          preferredDate: visitDate,
                          preferredTime: visitTime,
                          notes: notes.trim() || undefined,
                        }
                      );
                    } else if (primaryModule === 'hospitality') {
                      const roomRate = Number(selectedRoom?.nightlyRate || 0);
                      void runPublicAction(
                        'booking_form',
                        'hotel_reservation',
                        `${selectedRoom?.name || 'Suite'} (${hotelNights} nights)`,
                        checkInDate,
                        {
                          roomId: selectedRoom?.id,
                          roomName: selectedRoom?.name || 'Suite Stay',
                          checkInDate,
                          checkOutDate,
                          guestsCount,
                          estimatedAmount: roomRate * hotelNights,
                          specialRequests: notes.trim() || undefined,
                        }
                      );
                    } else if (primaryModule === 'automotive') {
                      void runPublicAction(
                        'booking_form',
                        'repair_job',
                        `${vehicleMakeModel.trim() || 'Vehicle Service'} · ${
                          selectedService?.name || 'Inspection'
                        }`,
                        apptDate,
                        {
                          vehicleMakeModel: vehicleMakeModel.trim() || 'Customer Vehicle',
                          plateNumber: vehiclePlate.trim() || undefined,
                          serviceId: selectedService?.id,
                          serviceRequested: selectedService?.name || 'Full Vehicle Inspection',
                          scheduledDate: apptDate,
                          notes: notes.trim() || undefined,
                        }
                      );
                    } else if (useCustomSubmission) {
                      void runPublicAction(
                        'booking_form',
                        'custom_submission',
                        `${formTitle} · ${customerName.trim()}`,
                        undefined,
                        {
                          submissionType: formTitle,
                          fields: {
                            ...customFieldValues,
                            ...(notes.trim() ? { notes: notes.trim() } : {}),
                          },
                        }
                      );
                    } else {
                      void runPublicAction(
                        'booking_form',
                        'appointment',
                        `${selectedService?.name || 'Appointment'} · ${customerName.trim()}`,
                        `${apptDate} ${apptTime}`,
                        {
                          serviceId: selectedService?.id,
                          serviceName: selectedService?.name || 'Consultation',
                          staffName: selectedStaffName || undefined,
                          appointmentDate: apptDate,
                          appointmentTime: apptTime,
                          notes: notes.trim() || undefined,
                        }
                      );
                    }
                  }}
                  className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 text-xs"
                >
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                      Full Name *
                    </label>
                    <input
                      type="text"
                      required
                      value={customerName}
                      onChange={(e) => setCustomerName(e.target.value)}
                      placeholder="Your full name"
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                      Mobile Number *
                    </label>
                    <input
                      type="tel"
                      required
                      value={customerPhone}
                      onChange={(e) => setCustomerPhone(e.target.value)}
                      placeholder="017XXXXXXXX"
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white font-mono"
                    />
                  </div>

                  {/* Education Fields */}
                  {primaryModule === 'education' && (
                    <>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                          Select Course
                        </label>
                        <select
                          value={selectedCourse?.id || ''}
                          onChange={(e) => setSelectedCourseId(e.target.value)}
                          className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
                        >
                          {courses.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.title} (৳{Number(c.feeAmount || 0).toLocaleString()})
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                          Preferred Batch
                        </label>
                        <select
                          value={selectedBatch?.id || ''}
                          onChange={(e) => setSelectedBatchId(e.target.value)}
                          className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
                        >
                          {batches.map((b) => (
                            <option key={b.id} value={b.id}>
                              {b.batchName} ({b.scheduleLabel})
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="sm:col-span-2">
                        <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                          Guardian / Alternate Phone (Optional)
                        </label>
                        <input
                          type="tel"
                          value={guardianPhone}
                          onChange={(e) => setGuardianPhone(e.target.value)}
                          placeholder="Optional parent or emergency contact number"
                          className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white font-mono"
                        />
                      </div>
                    </>
                  )}

                  {/* Real Estate Fields */}
                  {primaryModule === 'real_estate' && (
                    <>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                          Select Property
                        </label>
                        <select
                          value={selectedProperty?.id || ''}
                          onChange={(e) => setSelectedPropertyId(e.target.value)}
                          className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
                        >
                          {properties.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.title} · {p.location}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                          Advisor
                        </label>
                        <select
                          value={selectedAgentName}
                          onChange={(e) => setSelectedAgentName(e.target.value)}
                          className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
                        >
                          {agents.map((a) => (
                            <option key={a.id} value={a.name}>
                              {a.name} ({a.title})
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                          Preferred Date
                        </label>
                        <input
                          type="date"
                          required
                          value={visitDate}
                          onChange={(e) => setVisitDate(e.target.value)}
                          className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                          Preferred Time
                        </label>
                        <input
                          type="time"
                          required
                          value={visitTime}
                          onChange={(e) => setVisitTime(e.target.value)}
                          className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
                        />
                      </div>
                    </>
                  )}

                  {/* Hospitality Room Booking Fields */}
                  {primaryModule === 'hospitality' && (
                    <>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                          Room / Suite
                        </label>
                        <select
                          value={selectedRoom?.id || ''}
                          onChange={(e) => setSelectedRoomId(e.target.value)}
                          className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
                        >
                          {hotelRooms.map((r) => (
                            <option key={r.id} value={r.id}>
                              {r.name} (৳{Number(r.nightlyRate || 0).toLocaleString()}/night)
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                          Guests
                        </label>
                        <input
                          type="number"
                          min={1}
                          max={selectedRoom?.maxGuests || 10}
                          value={guestsCount}
                          onChange={(e) => setGuestsCount(Math.max(1, Number(e.target.value) || 1))}
                          className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white font-mono"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                          Check-In Date
                        </label>
                        <input
                          type="date"
                          required
                          value={checkInDate}
                          onChange={(e) => setCheckInDate(e.target.value)}
                          className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                          Check-Out Date
                        </label>
                        <input
                          type="date"
                          required
                          min={checkInDate}
                          value={checkOutDate}
                          onChange={(e) => setCheckOutDate(e.target.value)}
                          className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
                        />
                      </div>
                      {selectedRoom && (
                        <div className="sm:col-span-2 p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 flex items-center justify-between">
                          <span className="text-slate-600 dark:text-slate-300">
                            Stay Estimate ({hotelNights} {hotelNights === 1 ? 'night' : 'nights'})
                          </span>
                          <span
                            className="font-mono font-extrabold text-sm tabular-nums"
                            style={{ color: brandColor }}
                          >
                            ৳{(Number(selectedRoom.nightlyRate || 0) * hotelNights).toLocaleString()}
                          </span>
                        </div>
                      )}
                    </>
                  )}

                  {/* Automotive Repair Job Fields */}
                  {primaryModule === 'automotive' && (
                    <>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                          Vehicle Make & Model *
                        </label>
                        <input
                          type="text"
                          required
                          value={vehicleMakeModel}
                          onChange={(e) => setVehicleMakeModel(e.target.value)}
                          placeholder="e.g. Toyota Corolla Axio"
                          className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                          Registration Plate (Optional)
                        </label>
                        <input
                          type="text"
                          value={vehiclePlate}
                          onChange={(e) => setVehiclePlate(e.target.value)}
                          placeholder="e.g. Dhaka Metro Ga-XX-XXXX"
                          className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                          Service Package
                        </label>
                        <select
                          value={selectedService?.id || ''}
                          onChange={(e) => setSelectedServiceId(e.target.value)}
                          className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
                        >
                          {serviceOfferings.map((s) => (
                            <option key={s.id} value={s.id}>
                              {s.name} (৳{Number(s.price || 0).toLocaleString()})
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                          Drop-off Date
                        </label>
                        <input
                          type="date"
                          required
                          value={apptDate}
                          onChange={(e) => setApptDate(e.target.value)}
                          className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
                        />
                      </div>
                    </>
                  )}

                  {/* Salon / Clinic / Agency / Gym Appointment Fields */}
                  {(primaryModule === 'booking' ||
                    primaryModule === 'healthcare' ||
                    primaryModule === 'services') && (
                    <>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                          {niche === 'clinic' ? 'Visit / Consultation Type' : 'Service'}
                        </label>
                        <select
                          value={selectedService?.id || ''}
                          onChange={(e) => setSelectedServiceId(e.target.value)}
                          className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
                        >
                          {serviceOfferings.map((s) => (
                            <option key={s.id} value={s.id}>
                              {s.name} ({s.durationMinutes}m · ৳{Number(s.price || 0).toLocaleString()})
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                          {niche === 'clinic' ? 'Doctor / Specialist' : 'Preferred Specialist'}
                        </label>
                        <select
                          value={selectedStaffName}
                          onChange={(e) => setSelectedStaffName(e.target.value)}
                          className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
                        >
                          <option value="">First Available</option>
                          {staffProfiles.map((m) => (
                            <option key={m.id} value={m.name}>
                              {m.name} ({m.roleTitle})
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                          Preferred Date
                        </label>
                        <input
                          type="date"
                          required
                          value={apptDate}
                          onChange={(e) => setApptDate(e.target.value)}
                          className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                          Preferred Time
                        </label>
                        <input
                          type="time"
                          required
                          value={apptTime}
                          onChange={(e) => setApptTime(e.target.value)}
                          className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
                        />
                      </div>
                    </>
                  )}

                  {/* Custom Builder Dynamic Fields */}
                  {useCustomSubmission &&
                    customFields.map((field) => (
                      <div
                        key={field.id}
                        className={field.type === 'textarea' ? 'sm:col-span-2' : ''}
                      >
                        <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                          {field.label} {field.required ? '*' : ''}
                        </label>
                        {field.type === 'textarea' ? (
                          <textarea
                            rows={2}
                            required={field.required}
                            value={customFieldValues[field.key] || ''}
                            onChange={(e) =>
                              setCustomFieldValues((prev) => ({
                                ...prev,
                                [field.key]: e.target.value,
                              }))
                            }
                            placeholder={field.placeholder || ''}
                            className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
                          />
                        ) : field.type === 'select' && field.options?.length ? (
                          <select
                            required={field.required}
                            value={customFieldValues[field.key] || ''}
                            onChange={(e) =>
                              setCustomFieldValues((prev) => ({
                                ...prev,
                                [field.key]: e.target.value,
                              }))
                            }
                            className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
                          >
                            <option value="">Select...</option>
                            {field.options.map((opt) => (
                              <option key={opt} value={opt}>
                                {opt}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <input
                            type={
                              field.type === 'number'
                                ? 'number'
                                : field.type === 'date'
                                  ? 'date'
                                  : field.type === ('email' as any)
                                    ? 'email'
                                    : field.type === ('phone' as any)
                                      ? 'tel'
                                      : 'text'
                            }
                            required={field.required}
                            value={customFieldValues[field.key] || ''}
                            onChange={(e) =>
                              setCustomFieldValues((prev) => ({
                                ...prev,
                                [field.key]: e.target.value,
                              }))
                            }
                            placeholder={field.placeholder || ''}
                            className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
                          />
                        )}
                      </div>
                    ))}

                  <div className="sm:col-span-2">
                    <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                      Additional Notes (Optional)
                    </label>
                    <input
                      type="text"
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      placeholder={
                        niche === 'clinic'
                          ? 'Preferred chamber slot or reception note (non-medical)'
                          : 'Any specific request or timing details'
                      }
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
                    />
                  </div>

                  <div className="sm:col-span-2">
                    <input
                      type="email"
                      value={customerEmail}
                      onChange={(e) => setCustomerEmail(e.target.value)}
                      placeholder="Email address (optional, for confirmation updates)"
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
                    />
                  </div>

                  {formErrors.booking_form && (
                    <div className="sm:col-span-2 p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 flex items-center gap-2">
                      <AlertCircle className="w-4 h-4 shrink-0" />
                      <span>{formErrors.booking_form}</span>
                    </div>
                  )}

                  <div className="sm:col-span-2 pt-1">
                    <button
                      type="submit"
                      disabled={submittingKind === 'booking_form'}
                      className={`w-full sm:w-auto px-6 py-2.5 ${buttonRadiusClass} text-white text-xs font-bold inline-flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer`}
                      style={{ backgroundColor: brandColor }}
                    >
                      {submittingKind === 'booking_form' && (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      )}
                      <span>{submitButtonLabel}</span>
                    </button>
                  </div>
                </form>
              )}
            </div>
          </section>
        );
      }

      default:
        return null;
    }
  };

  return {
    renderBusinessSection: renderSectionContent,
    menuBagCount: menuBag.reduce((sum, item) => sum + item.quantity, 0),
    scrollToKitchenOrder: () => scrollToElement('kitchen-order-checkout'),
  };
}
