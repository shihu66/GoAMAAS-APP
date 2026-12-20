import React from 'react';
import {
  BusinessAddonId,
  BusinessNiche,
  CourseBatchSchedule,
  CourseProgramItem,
  CustomFieldDefinition,
  HotelRoomItem,
  PropertyListingItem,
  PublicBusinessWorkspaceConfig,
  RestaurantMenuItem,
  ServiceOfferingItem,
  StaffProfileItem,
} from '../../types';
import {
  BUSINESS_CAPABILITY_REGISTRY,
  normalizeBusinessNiche,
} from '../../data/businessCapabilities';
import {
  Plus,
  Trash2,
  SlidersHorizontal,
  ShieldAlert,
  UtensilsCrossed,
  CalendarCheck,
  GraduationCap,
  Building2,
  BedDouble,
  Wrench,
  Briefcase,
  Package,
} from 'lucide-react';

interface DynamicCategorySetupStepProps {
  niche: BusinessNiche | string;
  workspace: PublicBusinessWorkspaceConfig;
  onChange: (next: PublicBusinessWorkspaceConfig) => void;
}

const ADDON_OPTIONS: Array<{ id: BusinessAddonId; label: string; desc: string }> = [
  {
    id: 'blog',
    label: 'Blog & Articles',
    desc: 'Publish guides, stories, announcements, or recipes on your storefront.',
  },
  {
    id: 'online_store',
    label: 'Online Store & Cart',
    desc: 'Sell retail products, merchandise, or add-on packages with cart checkout.',
  },
  {
    id: 'appointments',
    label: 'Booking & Scheduling Form',
    desc: 'Allow visitors to request timed appointments, tables, or visits online.',
  },
  {
    id: 'custom_builder',
    label: 'Custom Fields & Sections',
    desc: 'Add custom storefront showcase blocks and custom intake questions.',
  },
];

export const DynamicCategorySetupStep: React.FC<DynamicCategorySetupStepProps> = ({
  niche,
  workspace,
  onChange,
}) => {
  const normalizedNiche = normalizeBusinessNiche(niche);
  const capDef = BUSINESS_CAPABILITY_REGISTRY[normalizedNiche];
  const primaryModule = workspace.primaryModule || capDef.primaryModule;
  const activeAddons = workspace.enabledAddons || [];

  const toggleAddon = (addonId: BusinessAddonId) => {
    const exists = activeAddons.includes(addonId);
    const nextAddons = exists
      ? activeAddons.filter((a) => a !== addonId)
      : [...activeAddons, addonId];
    onChange({
      ...workspace,
      enabledAddons: nextAddons,
    });
  };

  const updateSetting = (key: string, val: string) => {
    onChange({
      ...workspace,
      categorySettings: {
        ...(workspace.categorySettings || {}),
        [key]: val,
      },
    });
  };

  // --- Restaurant helpers ---
  const addMenuItem = () => {
    const next: RestaurantMenuItem = {
      id: `dish-${Date.now()}`,
      name: '',
      category: 'Main Course',
      price: 450,
      description: '',
      dietaryTags: ['halal'],
      prepTimeMinutes: 15,
      available: true,
    };
    onChange({
      ...workspace,
      menuItems: [...(workspace.menuItems || []), next],
    });
  };

  const updateMenuItem = (id: string, patch: Partial<RestaurantMenuItem>) => {
    onChange({
      ...workspace,
      menuItems: (workspace.menuItems || []).map((item) =>
        item.id === id ? { ...item, ...patch } : item
      ),
    });
  };

  const removeMenuItem = (id: string) => {
    onChange({
      ...workspace,
      menuItems: (workspace.menuItems || []).filter((item) => item.id !== id),
    });
  };

  // --- Service & Staff helpers (Salon, Clinic, Automotive, Agency, Gym) ---
  const addServiceItem = () => {
    const next: ServiceOfferingItem = {
      id: `srv-${Date.now()}`,
      name: '',
      category: 'Core Service',
      durationMinutes: 45,
      price: 1500,
      description: '',
      available: true,
    };
    onChange({
      ...workspace,
      serviceOfferings: [...(workspace.serviceOfferings || []), next],
    });
  };

  const updateServiceItem = (id: string, patch: Partial<ServiceOfferingItem>) => {
    onChange({
      ...workspace,
      serviceOfferings: (workspace.serviceOfferings || []).map((s) =>
        s.id === id ? { ...s, ...patch } : s
      ),
    });
  };

  const removeServiceItem = (id: string) => {
    onChange({
      ...workspace,
      serviceOfferings: (workspace.serviceOfferings || []).filter((s) => s.id !== id),
    });
  };

  const addStaffMember = () => {
    const next: StaffProfileItem = {
      id: `staff-${Date.now()}`,
      name: '',
      roleTitle:
        normalizedNiche === 'clinic'
          ? 'Consultant Doctor'
          : normalizedNiche === 'automotive'
            ? 'Senior Technician'
            : 'Specialist',
      specialty: '',
      workingDays: ['Sat', 'Sun', 'Mon', 'Tue', 'Wed', 'Thu'],
      workingHours: '10:00 AM – 8:00 PM',
      available: true,
    };
    onChange({
      ...workspace,
      staffProfiles: [...(workspace.staffProfiles || []), next],
    });
  };

  const updateStaffMember = (id: string, patch: Partial<StaffProfileItem>) => {
    onChange({
      ...workspace,
      staffProfiles: (workspace.staffProfiles || []).map((m) =>
        m.id === id ? { ...m, ...patch } : m
      ),
    });
  };

  const removeStaffMember = (id: string) => {
    onChange({
      ...workspace,
      staffProfiles: (workspace.staffProfiles || []).filter((m) => m.id !== id),
    });
  };

  // --- Education helpers ---
  const addCourse = () => {
    const next: CourseProgramItem = {
      id: `course-${Date.now()}`,
      title: '',
      category: 'Cohort Program',
      durationLabel: '8 Weeks',
      feeAmount: 6500,
      syllabusSummary: '',
      instructorName: '',
      mode: 'hybrid',
      available: true,
    };
    onChange({
      ...workspace,
      courses: [...(workspace.courses || []), next],
    });
  };

  const updateCourse = (id: string, patch: Partial<CourseProgramItem>) => {
    onChange({
      ...workspace,
      courses: (workspace.courses || []).map((c) => (c.id === id ? { ...c, ...patch } : c)),
    });
  };

  const removeCourse = (id: string) => {
    onChange({
      ...workspace,
      courses: (workspace.courses || []).filter((c) => c.id !== id),
    });
  };

  const addBatch = () => {
    const firstCourse = workspace.courses?.[0];
    const next: CourseBatchSchedule = {
      id: `batch-${Date.now()}`,
      courseId: firstCourse?.id || 'course-1',
      courseTitle: firstCourse?.title || 'Main Course',
      batchName: `Batch ${(workspace.batches?.length || 0) + 1}`,
      scheduleLabel: 'Sun, Tue & Thu · 7:00 PM',
      startDate: new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10),
      seatsTotal: 25,
      seatsEnrolled: 0,
      instructorName: firstCourse?.instructorName || '',
      status: 'open',
    };
    onChange({
      ...workspace,
      batches: [...(workspace.batches || []), next],
    });
  };

  const updateBatch = (id: string, patch: Partial<CourseBatchSchedule>) => {
    onChange({
      ...workspace,
      batches: (workspace.batches || []).map((b) => (b.id === id ? { ...b, ...patch } : b)),
    });
  };

  const removeBatch = (id: string) => {
    onChange({
      ...workspace,
      batches: (workspace.batches || []).filter((b) => b.id !== id),
    });
  };

  // --- Real Estate helpers ---
  const addProperty = () => {
    const next: PropertyListingItem = {
      id: `prop-${Date.now()}`,
      title: '',
      listingType: 'sale',
      propertyType: 'apartment',
      price: 8500000,
      priceLabel: '৳85 Lakh',
      location: '',
      areaSqft: 1550,
      bedrooms: 3,
      bathrooms: 2,
      description: '',
      status: 'available',
    };
    onChange({
      ...workspace,
      properties: [...(workspace.properties || []), next],
    });
  };

  const updateProperty = (id: string, patch: Partial<PropertyListingItem>) => {
    onChange({
      ...workspace,
      properties: (workspace.properties || []).map((p) => (p.id === id ? { ...p, ...patch } : p)),
    });
  };

  const removeProperty = (id: string) => {
    onChange({
      ...workspace,
      properties: (workspace.properties || []).filter((p) => p.id !== id),
    });
  };

  // --- Hotel Room helpers ---
  const addRoom = () => {
    const next: HotelRoomItem = {
      id: `room-${Date.now()}`,
      name: '',
      roomType: 'Deluxe Room',
      nightlyRate: 5500,
      maxGuests: 2,
      bedConfig: '1 Queen Bed',
      amenities: ['Breakfast Included', 'Wi-Fi', 'AC'],
      description: '',
      totalUnits: 4,
      available: true,
    };
    onChange({
      ...workspace,
      hotelRooms: [...(workspace.hotelRooms || []), next],
    });
  };

  const updateRoom = (id: string, patch: Partial<HotelRoomItem>) => {
    onChange({
      ...workspace,
      hotelRooms: (workspace.hotelRooms || []).map((r) => (r.id === id ? { ...r, ...patch } : r)),
    });
  };

  const removeRoom = (id: string) => {
    onChange({
      ...workspace,
      hotelRooms: (workspace.hotelRooms || []).filter((r) => r.id !== id),
    });
  };

  // --- Custom Builder Fields ---
  const addCustomField = () => {
    const idx = (workspace.customFields?.length || 0) + 1;
    const next: CustomFieldDefinition = {
      id: `cf-${Date.now()}`,
      key: `customField${idx}`,
      label: `Field ${idx}`,
      type: 'text',
      required: false,
      appliesTo: 'booking_form',
      placeholder: '',
    };
    onChange({
      ...workspace,
      customFields: [...(workspace.customFields || []), next],
    });
  };

  const updateCustomField = (id: string, patch: Partial<CustomFieldDefinition>) => {
    onChange({
      ...workspace,
      customFields: (workspace.customFields || []).map((f) => {
        if (f.id !== id) return f;
        const merged = { ...f, ...patch };
        if (patch.label) {
          merged.key =
            patch.label
              .toLowerCase()
              .replace(/[^a-z0-9]+(.)/g, (_, c) => c.toUpperCase())
              .replace(/[^a-zA-Z0-9]/g, '') || f.key;
        }
        return merged;
      }),
    });
  };

  const removeCustomField = (id: string) => {
    onChange({
      ...workspace,
      customFields: (workspace.customFields || []).filter((f) => f.id !== id),
    });
  };

  return (
    <div className="space-y-6">
      {/* Composable Add-on Module Toggles */}
      <div className="p-5 rounded-2xl bg-slate-50/80 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 space-y-3">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-slate-950 dark:text-white flex items-center gap-2">
              <SlidersHorizontal className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              <span>Management Modules &amp; Add-ons</span>
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
              Your primary <strong className="text-slate-900 dark:text-white">{capDef.label}</strong> workflow is active. Add any optional module below.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {ADDON_OPTIONS.map((opt) => {
            const isChecked = activeAddons.includes(opt.id);
            return (
              <label
                key={opt.id}
                className={`p-3 rounded-xl border cursor-pointer transition-colors flex items-start gap-2.5 ${
                  isChecked
                    ? 'bg-white dark:bg-slate-900 border-blue-600 dark:border-blue-500'
                    : 'bg-white/60 dark:bg-slate-950/40 border-slate-200 dark:border-slate-800 hover:border-slate-300'
                }`}
              >
                <input
                  type="checkbox"
                  checked={isChecked}
                  onChange={() => toggleAddon(opt.id)}
                  className="mt-0.5 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                />
                <div className="min-w-0">
                  <span className="text-xs font-bold text-slate-900 dark:text-white block">
                    {opt.label}
                  </span>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug block mt-0.5">
                    {opt.desc}
                  </span>
                </div>
              </label>
            );
          })}
        </div>
      </div>

      {/* Healthcare Non-Clinical Boundary Disclosure */}
      {primaryModule === 'healthcare' && (
        <div className="p-4 rounded-xl bg-amber-50/80 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/70 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2.5">
          <ShieldAlert className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
          <div>
            <strong className="block font-bold">Reception &amp; Scheduling Workflow Only</strong>
            <span>
              GoAMAAS Clinic mode manages doctor rosters, chamber timings, appointment requests, and reception payments. It does not store clinical diagnoses or issue prescriptions.
            </span>
          </div>
        </div>
      )}

      {/* RESTAURANT & FOOD SETUP */}
      {primaryModule === 'restaurant' && (
        <div className="p-5 sm:p-6 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-5">
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-100 dark:border-slate-800">
            <div className="flex items-center gap-2.5">
              <UtensilsCrossed className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              <div>
                <h3 className="text-sm font-bold text-slate-950 dark:text-white">
                  Restaurant Profile &amp; Food Menu
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Customers can order from this menu or book dining tables on your website.
                </p>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Cuisine Style
              </label>
              <input
                type="text"
                value={workspace.categorySettings?.cuisineType || ''}
                onChange={(e) => updateSetting('cuisineType', e.target.value)}
                placeholder="e.g. Grill, Bengali, Asian Fusion"
                className="w-full min-h-[40px] px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Dining Hours
              </label>
              <input
                type="text"
                value={workspace.categorySettings?.openingHours || ''}
                onChange={(e) => updateSetting('openingHours', e.target.value)}
                placeholder="11:30 AM – 11:00 PM"
                className="w-full min-h-[40px] px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Seating / Table Capacity
              </label>
              <input
                type="text"
                value={workspace.categorySettings?.tableCount || ''}
                onChange={(e) => updateSetting('tableCount', e.target.value)}
                placeholder="e.g. 16 Tables"
                className="w-full min-h-[40px] px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
              />
            </div>
          </div>

          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-800 dark:text-slate-200">
                Starter Menu Dishes ({(workspace.menuItems || []).length})
              </span>
              <button
                type="button"
                onClick={addMenuItem}
                className="min-h-[34px] px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Dish</span>
              </button>
            </div>

            {(workspace.menuItems || []).map((dish) => (
              <div
                key={dish.id}
                className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950/50 border border-slate-200 dark:border-slate-800 space-y-2.5"
              >
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-center">
                  <input
                    type="text"
                    value={dish.name}
                    onChange={(e) => updateMenuItem(dish.id, { name: e.target.value })}
                    placeholder="Dish name (e.g. Smoked Chicken platter)"
                    className="sm:col-span-5 min-h-[38px] px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-semibold"
                  />
                  <input
                    type="text"
                    value={dish.category}
                    onChange={(e) => updateMenuItem(dish.id, { category: e.target.value })}
                    placeholder="Category (Mains / Drinks)"
                    className="sm:col-span-3 min-h-[38px] px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                  />
                  <input
                    type="number"
                    min={0}
                    value={dish.price}
                    onChange={(e) => updateMenuItem(dish.id, { price: Number(e.target.value) || 0 })}
                    placeholder="Price BDT"
                    className="sm:col-span-3 min-h-[38px] px-3 py-1.5 text-xs font-mono tabular-nums rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                  />
                  <div className="sm:col-span-1 flex justify-end">
                    <button
                      type="button"
                      onClick={() => removeMenuItem(dish.id)}
                      className="p-2 text-slate-400 hover:text-rose-600 cursor-pointer"
                      aria-label="Remove dish"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
                <input
                  type="text"
                  value={dish.description}
                  onChange={(e) => updateMenuItem(dish.id, { description: e.target.value })}
                  placeholder="Short description, portion size, spice notes..."
                  className="w-full min-h-[36px] px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900"
                />
              </div>
            ))}
          </div>
        </div>
      )}

      {/* BOOKING / HEALTHCARE / AUTOMOTIVE / SERVICES SETUP */}
      {(primaryModule === 'booking' ||
        primaryModule === 'healthcare' ||
        primaryModule === 'automotive' ||
        primaryModule === 'services') && (
        <div className="p-5 sm:p-6 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-5">
          <div className="flex items-center gap-2.5 pb-3 border-b border-slate-100 dark:border-slate-800">
            {primaryModule === 'automotive' ? (
              <Wrench className="w-4 h-4 text-blue-600 dark:text-blue-400" />
            ) : primaryModule === 'services' ? (
              <Briefcase className="w-4 h-4 text-blue-600 dark:text-blue-400" />
            ) : (
              <CalendarCheck className="w-4 h-4 text-blue-600 dark:text-blue-400" />
            )}
            <div>
              <h3 className="text-sm font-bold text-slate-950 dark:text-white">
                {primaryModule === 'healthcare' || normalizedNiche === 'clinic'
                  ? 'Consultations & Doctor Roster'
                  : primaryModule === 'automotive'
                    ? 'Garage Services, Technicians & Vehicles'
                    : primaryModule === 'services'
                      ? 'Service Packages & Specialist Team'
                      : 'Services, Pricing & Staff Schedule'}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Visitors can pick a service, preferred specialist, and time slot right on your website.
              </p>
            </div>
          </div>

          {primaryModule === 'automotive' && (
            <div>
              <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Supported Vehicle Types (comma-separated)
              </label>
              <input
                type="text"
                value={(workspace.vehicleTypesSupported || []).join(', ')}
                onChange={(e) =>
                  onChange({
                    ...workspace,
                    vehicleTypesSupported: e.target.value
                      .split(',')
                      .map((v) => v.trim())
                      .filter(Boolean),
                  })
                }
                placeholder="Sedan, SUV, Hybrid, Commercial Van, Motorcycle"
                className="w-full min-h-[40px] px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
              />
            </div>
          )}

          {/* Services List */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-800 dark:text-slate-200">
                Service Offerings ({(workspace.serviceOfferings || []).length})
              </span>
              <button
                type="button"
                onClick={addServiceItem}
                className="min-h-[34px] px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Service</span>
              </button>
            </div>

            {(workspace.serviceOfferings || []).map((srv) => (
              <div
                key={srv.id}
                className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950/50 border border-slate-200 dark:border-slate-800 space-y-2"
              >
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-center">
                  <input
                    type="text"
                    value={srv.name}
                    onChange={(e) => updateServiceItem(srv.id, { name: e.target.value })}
                    placeholder="Service name"
                    className="sm:col-span-5 min-h-[38px] px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-semibold"
                  />
                  <input
                    type="number"
                    min={5}
                    value={srv.durationMinutes}
                    onChange={(e) =>
                      updateServiceItem(srv.id, { durationMinutes: Number(e.target.value) || 30 })
                    }
                    placeholder="Mins"
                    className="sm:col-span-3 min-h-[38px] px-3 py-1.5 text-xs font-mono tabular-nums rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                  />
                  <input
                    type="number"
                    min={0}
                    value={srv.price}
                    onChange={(e) =>
                      updateServiceItem(srv.id, { price: Number(e.target.value) || 0 })
                    }
                    placeholder="Fee BDT"
                    className="sm:col-span-3 min-h-[38px] px-3 py-1.5 text-xs font-mono tabular-nums rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                  />
                  <div className="sm:col-span-1 flex justify-end">
                    <button
                      type="button"
                      onClick={() => removeServiceItem(srv.id)}
                      className="p-2 text-slate-400 hover:text-rose-600 cursor-pointer"
                      aria-label="Remove service"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
                <input
                  type="text"
                  value={srv.description}
                  onChange={(e) => updateServiceItem(srv.id, { description: e.target.value })}
                  placeholder="What is included in this service?"
                  className="w-full min-h-[36px] px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900"
                />
              </div>
            ))}
          </div>

          {/* Staff / Doctors / Technicians */}
          <div className="space-y-3 pt-3 border-t border-slate-100 dark:border-slate-800">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-800 dark:text-slate-200">
                {normalizedNiche === 'clinic'
                  ? 'Doctors & Chamber Hours'
                  : normalizedNiche === 'automotive'
                    ? 'Technicians & Advisors'
                    : 'Team & Staff Roster'}{' '}
                ({(workspace.staffProfiles || []).length})
              </span>
              <button
                type="button"
                onClick={addStaffMember}
                className="min-h-[34px] px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Member</span>
              </button>
            </div>

            {(workspace.staffProfiles || []).map((staff) => (
              <div
                key={staff.id}
                className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950/50 border border-slate-200 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-center"
              >
                <input
                  type="text"
                  value={staff.name}
                  onChange={(e) => updateStaffMember(staff.id, { name: e.target.value })}
                  placeholder="Name"
                  className="sm:col-span-4 min-h-[38px] px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-semibold"
                />
                <input
                  type="text"
                  value={staff.roleTitle}
                  onChange={(e) => updateStaffMember(staff.id, { roleTitle: e.target.value })}
                  placeholder="Role / Department"
                  className="sm:col-span-4 min-h-[38px] px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
                <input
                  type="text"
                  value={staff.workingHours}
                  onChange={(e) => updateStaffMember(staff.id, { workingHours: e.target.value })}
                  placeholder="Hours (e.g. 4 PM – 9 PM)"
                  className="sm:col-span-3 min-h-[38px] px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
                <div className="sm:col-span-1 flex justify-end">
                  <button
                    type="button"
                    onClick={() => removeStaffMember(staff.id)}
                    className="p-2 text-slate-400 hover:text-rose-600 cursor-pointer"
                    aria-label="Remove team member"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* EDUCATION & COACHING SETUP */}
      {primaryModule === 'education' && (
        <div className="p-5 sm:p-6 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-5">
          <div className="flex items-center gap-2.5 pb-3 border-b border-slate-100 dark:border-slate-800">
            <GraduationCap className="w-4 h-4 text-blue-600 dark:text-blue-400" />
            <div>
              <h3 className="text-sm font-bold text-slate-950 dark:text-white">
                Courses, Tuition Fees &amp; Batches
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Students can browse cohorts and register directly from your website.
              </p>
            </div>
          </div>

          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-800 dark:text-slate-200">
                Courses ({(workspace.courses || []).length})
              </span>
              <button
                type="button"
                onClick={addCourse}
                className="min-h-[34px] px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Course</span>
              </button>
            </div>

            {(workspace.courses || []).map((course) => (
              <div
                key={course.id}
                className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950/50 border border-slate-200 dark:border-slate-800 space-y-2.5"
              >
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-center">
                  <input
                    type="text"
                    value={course.title}
                    onChange={(e) => updateCourse(course.id, { title: e.target.value })}
                    placeholder="Course title"
                    className="sm:col-span-5 min-h-[38px] px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-semibold"
                  />
                  <input
                    type="text"
                    value={course.durationLabel}
                    onChange={(e) => updateCourse(course.id, { durationLabel: e.target.value })}
                    placeholder="Duration (e.g. 10 Weeks)"
                    className="sm:col-span-3 min-h-[38px] px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                  />
                  <input
                    type="number"
                    min={0}
                    value={course.feeAmount}
                    onChange={(e) =>
                      updateCourse(course.id, { feeAmount: Number(e.target.value) || 0 })
                    }
                    placeholder="Fee BDT"
                    className="sm:col-span-3 min-h-[38px] px-3 py-1.5 text-xs font-mono tabular-nums rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                  />
                  <div className="sm:col-span-1 flex justify-end">
                    <button
                      type="button"
                      onClick={() => removeCourse(course.id)}
                      className="p-2 text-slate-400 hover:text-rose-600 cursor-pointer"
                      aria-label="Remove course"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <input
                    type="text"
                    value={course.instructorName || ''}
                    onChange={(e) => updateCourse(course.id, { instructorName: e.target.value })}
                    placeholder="Instructor name"
                    className="min-h-[36px] px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900"
                  />
                  <select
                    value={course.mode}
                    onChange={(e) =>
                      updateCourse(course.id, {
                        mode: e.target.value as 'in_person' | 'online' | 'hybrid',
                      })
                    }
                    className="min-h-[36px] px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900"
                  >
                    <option value="hybrid">Hybrid Mode</option>
                    <option value="in_person">In-Person Classroom</option>
                    <option value="online">Live Online</option>
                  </select>
                  <input
                    type="text"
                    value={course.syllabusSummary}
                    onChange={(e) => updateCourse(course.id, { syllabusSummary: e.target.value })}
                    placeholder="Syllabus overview"
                    className="min-h-[36px] px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900"
                  />
                </div>
              </div>
            ))}
          </div>

          <div className="space-y-3 pt-3 border-t border-slate-100 dark:border-slate-800">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-800 dark:text-slate-200">
                Open Batches ({(workspace.batches || []).length})
              </span>
              <button
                type="button"
                onClick={addBatch}
                className="min-h-[34px] px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Batch</span>
              </button>
            </div>
            {(workspace.batches || []).map((batch) => (
              <div
                key={batch.id}
                className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950/50 border border-slate-200 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-center"
              >
                <input
                  type="text"
                  value={batch.batchName}
                  onChange={(e) => updateBatch(batch.id, { batchName: e.target.value })}
                  placeholder="Batch name"
                  className="sm:col-span-4 min-h-[38px] px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-semibold"
                />
                <input
                  type="text"
                  value={batch.scheduleLabel}
                  onChange={(e) => updateBatch(batch.id, { scheduleLabel: e.target.value })}
                  placeholder="Schedule (Sun/Tue 7 PM)"
                  className="sm:col-span-5 min-h-[38px] px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
                <input
                  type="number"
                  min={1}
                  value={batch.seatsTotal}
                  onChange={(e) =>
                    updateBatch(batch.id, { seatsTotal: Number(e.target.value) || 20 })
                  }
                  placeholder="Seats"
                  className="sm:col-span-2 min-h-[38px] px-3 py-1.5 text-xs font-mono tabular-nums rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
                <div className="sm:col-span-1 flex justify-end">
                  <button
                    type="button"
                    onClick={() => removeBatch(batch.id)}
                    className="p-2 text-slate-400 hover:text-rose-600 cursor-pointer"
                    aria-label="Remove batch"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* REAL ESTATE SETUP */}
      {primaryModule === 'real_estate' && (
        <div className="p-5 sm:p-6 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-5">
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-100 dark:border-slate-800">
            <div className="flex items-center gap-2.5">
              <Building2 className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              <div>
                <h3 className="text-sm font-bold text-slate-950 dark:text-white">
                  Featured Property Listings
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Buyers &amp; tenants can filter by Sale/Rent and request a site visit online.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={addProperty}
              className="min-h-[34px] px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add Listing</span>
            </button>
          </div>

          <div className="space-y-3">
            {(workspace.properties || []).map((prop) => (
              <div
                key={prop.id}
                className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950/50 border border-slate-200 dark:border-slate-800 space-y-2.5"
              >
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-center">
                  <input
                    type="text"
                    value={prop.title}
                    onChange={(e) => updateProperty(prop.id, { title: e.target.value })}
                    placeholder="Listing headline (e.g. 3BR Corner Apartment)"
                    className="sm:col-span-5 min-h-[38px] px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-semibold"
                  />
                  <select
                    value={prop.listingType}
                    onChange={(e) =>
                      updateProperty(prop.id, {
                        listingType: e.target.value as 'sale' | 'rent',
                      })
                    }
                    className="sm:col-span-3 min-h-[38px] px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                  >
                    <option value="sale">For Sale</option>
                    <option value="rent">For Rent</option>
                  </select>
                  <input
                    type="text"
                    value={prop.priceLabel}
                    onChange={(e) => updateProperty(prop.id, { priceLabel: e.target.value })}
                    placeholder="Price (e.g. ৳2.4 Cr)"
                    className="sm:col-span-3 min-h-[38px] px-3 py-1.5 text-xs font-mono tabular-nums rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                  />
                  <div className="sm:col-span-1 flex justify-end">
                    <button
                      type="button"
                      onClick={() => removeProperty(prop.id)}
                      className="p-2 text-slate-400 hover:text-rose-600 cursor-pointer"
                      aria-label="Remove property"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <input
                    type="text"
                    value={prop.location}
                    onChange={(e) => updateProperty(prop.id, { location: e.target.value })}
                    placeholder="Location (e.g. Banani, Dhaka)"
                    className="min-h-[36px] px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900"
                  />
                  <input
                    type="number"
                    min={0}
                    value={prop.areaSqft || 0}
                    onChange={(e) =>
                      updateProperty(prop.id, { areaSqft: Number(e.target.value) || 0 })
                    }
                    placeholder="Size Sq Ft"
                    className="min-h-[36px] px-3 py-1.5 text-xs font-mono tabular-nums rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900"
                  />
                  <input
                    type="number"
                    min={0}
                    value={prop.bedrooms || 0}
                    onChange={(e) =>
                      updateProperty(prop.id, { bedrooms: Number(e.target.value) || 0 })
                    }
                    placeholder="Bedrooms"
                    className="min-h-[36px] px-3 py-1.5 text-xs font-mono tabular-nums rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900"
                  />
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* HOSPITALITY / HOTEL ROOMS SETUP */}
      {primaryModule === 'hospitality' && (
        <div className="p-5 sm:p-6 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-5">
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-100 dark:border-slate-800">
            <div className="flex items-center gap-2.5">
              <BedDouble className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              <div>
                <h3 className="text-sm font-bold text-slate-950 dark:text-white">
                  Room Categories &amp; Nightly Rates
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Guests can pick check-in/out dates and reserve rooms online.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={addRoom}
              className="min-h-[34px] px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add Room Type</span>
            </button>
          </div>

          <div className="space-y-3">
            {(workspace.hotelRooms || []).map((room) => (
              <div
                key={room.id}
                className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950/50 border border-slate-200 dark:border-slate-800 space-y-2"
              >
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-center">
                  <input
                    type="text"
                    value={room.name}
                    onChange={(e) => updateRoom(room.id, { name: e.target.value })}
                    placeholder="Room category name"
                    className="sm:col-span-5 min-h-[38px] px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-semibold"
                  />
                  <input
                    type="number"
                    min={0}
                    value={room.nightlyRate}
                    onChange={(e) =>
                      updateRoom(room.id, { nightlyRate: Number(e.target.value) || 0 })
                    }
                    placeholder="Rate / Night BDT"
                    className="sm:col-span-3 min-h-[38px] px-3 py-1.5 text-xs font-mono tabular-nums rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                  />
                  <input
                    type="number"
                    min={1}
                    value={room.maxGuests}
                    onChange={(e) =>
                      updateRoom(room.id, { maxGuests: Number(e.target.value) || 2 })
                    }
                    placeholder="Max Guests"
                    className="sm:col-span-3 min-h-[38px] px-3 py-1.5 text-xs font-mono tabular-nums rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                  />
                  <div className="sm:col-span-1 flex justify-end">
                    <button
                      type="button"
                      onClick={() => removeRoom(room.id)}
                      className="p-2 text-slate-400 hover:text-rose-600 cursor-pointer"
                      aria-label="Remove room"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
                <input
                  type="text"
                  value={room.bedConfig}
                  onChange={(e) => updateRoom(room.id, { bedConfig: e.target.value })}
                  placeholder="Bed config & view (e.g. 1 King Bed · City Balcony)"
                  className="w-full min-h-[36px] px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900"
                />
              </div>
            ))}
          </div>
        </div>
      )}

      {/* COMMERCE SPECIALIZATION SETTINGS */}
      {primaryModule === 'commerce' && (
        <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
          <div className="flex items-center gap-2">
            <Package className="w-4 h-4 text-blue-600 dark:text-blue-400" />
            <h3 className="text-sm font-bold text-slate-950 dark:text-white">
              {normalizedNiche === 'fashion'
                ? 'Apparel Sizes & Exchange Policy'
                : normalizedNiche === 'grocery'
                  ? 'Delivery Zones & Freshness Settings'
                  : normalizedNiche === 'electronics'
                    ? 'Warranty Terms & Service Support'
                    : 'Storefront Shipping & Return Policies'}
            </h3>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            {normalizedNiche === 'fashion' && (
              <>
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Standard Sizes Carried
                  </label>
                  <input
                    type="text"
                    value={workspace.categorySettings?.sizeRange || ''}
                    onChange={(e) => updateSetting('sizeRange', e.target.value)}
                    placeholder="XS, S, M, L, XL, XXL"
                    className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Exchange &amp; Return Terms
                  </label>
                  <input
                    type="text"
                    value={workspace.categorySettings?.returnPolicySummary || ''}
                    onChange={(e) => updateSetting('returnPolicySummary', e.target.value)}
                    placeholder="7-Day Size Exchange Guaranteed"
                    className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                  />
                </div>
              </>
            )}

            {normalizedNiche === 'grocery' && (
              <>
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Delivery Zones &amp; Timing
                  </label>
                  <input
                    type="text"
                    value={workspace.categorySettings?.deliveryZones || ''}
                    onChange={(e) => updateSetting('deliveryZones', e.target.value)}
                    placeholder="Gulshan, Banani, Dhanmondi (Within 2 Hours)"
                    className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Minimum Order &amp; Expiry Guarantee
                  </label>
                  <input
                    type="text"
                    value={workspace.categorySettings?.freshnessPromise || ''}
                    onChange={(e) => updateSetting('freshnessPromise', e.target.value)}
                    placeholder="Same-day harvest · Verified expiry dates"
                    className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                  />
                </div>
              </>
            )}

            {normalizedNiche === 'electronics' && (
              <>
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Official Warranty Coverage
                  </label>
                  <input
                    type="text"
                    value={workspace.categorySettings?.warrantyPolicy || ''}
                    onChange={(e) => updateSetting('warrantyPolicy', e.target.value)}
                    placeholder="12-Month Official Replacement Warranty"
                    className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Repair &amp; Diagnostics Support
                  </label>
                  <input
                    type="text"
                    value={workspace.categorySettings?.repairSupport || ''}
                    onChange={(e) => updateSetting('repairSupport', e.target.value)}
                    placeholder="Authorized Walk-in & Courier Repair Desk"
                    className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                  />
                </div>
              </>
            )}

            {normalizedNiche === 'ecommerce' && (
              <>
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Delivery Timeline
                  </label>
                  <input
                    type="text"
                    value={workspace.categorySettings?.deliveryTimeline || ''}
                    onChange={(e) => updateSetting('deliveryTimeline', e.target.value)}
                    placeholder="24-48 Hours Inside City · 2-4 Days Nationwide"
                    className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Return Policy
                  </label>
                  <input
                    type="text"
                    value={workspace.categorySettings?.returnPolicySummary || ''}
                    onChange={(e) => updateSetting('returnPolicySummary', e.target.value)}
                    placeholder="7-Day Unopened / Defect Replacement"
                    className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                  />
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* CUSTOM BUSINESS BUILDER FIELDS (for General Business or when custom_builder add-on enabled) */}
      {(primaryModule === 'general' || activeAddons.includes('custom_builder')) && (
        <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
          <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-100 dark:border-slate-800">
            <div>
              <h3 className="text-sm font-bold text-slate-950 dark:text-white">
                Custom Customer Form Fields
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Define the custom inputs visitors fill out on your storefront booking or inquiry form.
              </p>
            </div>
            <button
              type="button"
              onClick={addCustomField}
              className="min-h-[34px] px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add Field</span>
            </button>
          </div>

          <div className="space-y-2.5">
            {(workspace.customFields || []).map((cf) => (
              <div
                key={cf.id}
                className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950/50 border border-slate-200 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-center"
              >
                <input
                  type="text"
                  value={cf.label}
                  onChange={(e) => updateCustomField(cf.id, { label: e.target.value })}
                  placeholder="Field label"
                  className="sm:col-span-5 min-h-[38px] px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-semibold"
                />
                <select
                  value={cf.type}
                  onChange={(e) =>
                    updateCustomField(cf.id, {
                      type: e.target.value as CustomFieldDefinition['type'],
                    })
                  }
                  className="sm:col-span-3 min-h-[38px] px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                >
                  <option value="text">Short Text</option>
                  <option value="textarea">Long Text</option>
                  <option value="number">Number</option>
                  <option value="date">Date</option>
                  <option value="select">Dropdown Options</option>
                </select>
                <label className="sm:col-span-3 flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(cf.required)}
                    onChange={(e) => updateCustomField(cf.id, { required: e.target.checked })}
                    className="rounded border-slate-300 text-blue-600"
                  />
                  <span>Required</span>
                </label>
                <div className="sm:col-span-1 flex justify-end">
                  <button
                    type="button"
                    onClick={() => removeCustomField(cf.id)}
                    className="p-2 text-slate-400 hover:text-rose-600 cursor-pointer"
                    aria-label="Remove custom field"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
