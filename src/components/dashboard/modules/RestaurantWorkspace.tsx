import React, { useState } from 'react';
import {
  BusinessOperationalRecord,
  BusinessRecordKind,
  PublicBusinessWorkspaceConfig,
  RestaurantMenuItem,
  SubscribedWebsite,
} from '../../../types';
import {
  UtensilsCrossed,
  CalendarCheck,
  Flame,
  Plus,
  Trash2,
  Check,
  Clock,
  Save,
} from 'lucide-react';

export interface WorkspaceModuleProps {
  website: SubscribedWebsite;
  workspace: PublicBusinessWorkspaceConfig;
  section?: string;
  records: BusinessOperationalRecord[];
  onSaveWorkspace: (nextWorkspace: PublicBusinessWorkspaceConfig) => Promise<void>;
  onCreateRecord: (params: {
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
  }) => Promise<boolean>;
  onUpdateRecord: (params: {
    id: string;
    status?: string;
    paymentStatus?: 'pending' | 'partial' | 'paid' | 'not_required';
    scheduledAt?: string;
    amount?: number;
    payload?: Record<string, any>;
  }) => Promise<boolean>;
  onDeleteRecord: (id: string) => Promise<boolean>;
}

export const RestaurantWorkspace: React.FC<WorkspaceModuleProps> = ({
  workspace,
  section,
  records,
  onSaveWorkspace,
  onCreateRecord,
  onUpdateRecord,
  onDeleteRecord,
}) => {
  const initialTab = section === 'reservations' ? 'reservations' : 'kitchen';
  const [activeTab, setActiveTab] = useState<'kitchen' | 'reservations' | 'menu'>(initialTab);
  const [savingMenu, setSavingMenu] = useState(false);

  const [newDish, setNewDish] = useState({
    name: '',
    category: 'Main Course',
    price: 450,
    description: '',
    prepTimeMinutes: 15,
    dietaryTag: 'halal' as 'halal' | 'veg' | 'spicy' | 'gluten_free' | 'bestseller',
  });

  const [newRes, setNewRes] = useState({
    customerName: '',
    customerPhone: '',
    partySize: 4,
    scheduledAt: new Date(Date.now() + 3600000).toISOString().slice(0, 16),
    notes: '',
  });

  const menuItems = workspace.menuItems || [];
  const kitchenOrders = records.filter((r) => r.recordType === 'kitchen_order');
  const reservations = records.filter((r) => r.recordType === 'table_reservation');

  const handleAddDish = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newDish.name.trim()) return;
    setSavingMenu(true);
    try {
      const created: RestaurantMenuItem = {
        id: `dish-${Date.now()}`,
        name: newDish.name.trim(),
        category: newDish.category.trim() || 'Main Course',
        price: Number(newDish.price) || 0,
        description: newDish.description.trim(),
        prepTimeMinutes: Number(newDish.prepTimeMinutes) || 15,
        dietaryTags: [newDish.dietaryTag],
        available: true,
      };
      await onSaveWorkspace({
        ...workspace,
        menuItems: [...menuItems, created],
      });
      setNewDish({
        name: '',
        category: 'Main Course',
        price: 450,
        description: '',
        prepTimeMinutes: 15,
        dietaryTag: 'halal',
      });
    } finally {
      setSavingMenu(false);
    }
  };

  const handleToggleDishAvailability = async (id: string) => {
    const next = menuItems.map((m) => (m.id === id ? { ...m, available: !m.available } : m));
    await onSaveWorkspace({ ...workspace, menuItems: next });
  };

  const handleRemoveDish = async (id: string) => {
    const next = menuItems.filter((m) => m.id !== id);
    await onSaveWorkspace({ ...workspace, menuItems: next });
  };

  const handleCreateReservation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newRes.customerName.trim() || !newRes.customerPhone.trim()) return;
    const ok = await onCreateRecord({
      recordType: 'table_reservation',
      title: `Table for ${newRes.partySize} · ${newRes.customerName.trim()}`,
      status: 'confirmed',
      customerName: newRes.customerName.trim(),
      customerPhone: newRes.customerPhone.trim(),
      scheduledAt: newRes.scheduledAt,
      paymentStatus: 'not_required',
      payload: {
        partySize: Number(newRes.partySize) || 2,
        specialRequest: newRes.notes.trim(),
      },
    });
    if (ok) {
      setNewRes({
        customerName: '',
        customerPhone: '',
        partySize: 4,
        scheduledAt: new Date(Date.now() + 3600000).toISOString().slice(0, 16),
        notes: '',
      });
    }
  };

  return (
    <div className="space-y-6">
      {/* Sub-Navigation */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-4">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setActiveTab('kitchen')}
            className={`min-h-[38px] px-4 py-2 rounded-xl text-xs font-semibold inline-flex items-center gap-2 cursor-pointer whitespace-nowrap ${
              activeTab === 'kitchen'
                ? 'bg-blue-600 text-white'
                : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
            }`}
          >
            <Flame className="w-4 h-4" />
            <span>Kitchen Queue ({kitchenOrders.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('reservations')}
            className={`min-h-[38px] px-4 py-2 rounded-xl text-xs font-semibold inline-flex items-center gap-2 cursor-pointer whitespace-nowrap ${
              activeTab === 'reservations'
                ? 'bg-blue-600 text-white'
                : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
            }`}
          >
            <CalendarCheck className="w-4 h-4" />
            <span>Table Reservations ({reservations.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('menu')}
            className={`min-h-[38px] px-4 py-2 rounded-xl text-xs font-semibold inline-flex items-center gap-2 cursor-pointer whitespace-nowrap ${
              activeTab === 'menu'
                ? 'bg-blue-600 text-white'
                : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
            }`}
          >
            <UtensilsCrossed className="w-4 h-4" />
            <span>Menu Catalog ({menuItems.length})</span>
          </button>
        </div>

        <div className="text-xs text-slate-500 dark:text-slate-400">
          {workspace.categorySettings?.cuisineType || 'Restaurant Dining'} ·{' '}
          {workspace.categorySettings?.tableCount || '14 Tables'}
        </div>
      </div>

      {/* KITCHEN LIVE QUEUE */}
      {activeTab === 'kitchen' && (
        <div className="space-y-4">
          {kitchenOrders.length === 0 ? (
            <div className="p-10 rounded-2xl border border-dashed border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] text-center space-y-2">
              <Flame className="w-8 h-8 text-slate-300 dark:text-slate-600 mx-auto" />
              <p className="text-sm font-bold text-slate-900 dark:text-white">
                No Active Kitchen Tickets Yet
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                Orders placed from your live restaurant menu storefront appear here instantly for prep, ready, and dispatch tracking.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {kitchenOrders.map((ord) => {
                const itemsList: Array<{ name: string; quantity: number; lineTotal: number }> =
                  Array.isArray(ord.payload?.items) ? ord.payload.items : [];
                return (
                  <div
                    key={ord.id}
                    className="p-5 rounded-2xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 space-y-3 flex flex-col justify-between"
                  >
                    <div className="space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <span className="text-xs font-mono font-bold text-blue-600 dark:text-blue-400">
                            {ord.payload?.orderType === 'dine_in'
                              ? 'Dine-In'
                              : ord.payload?.orderType === 'pickup'
                                ? 'Pickup'
                                : 'Delivery'}
                          </span>
                          <h3 className="text-sm font-bold text-slate-950 dark:text-white">
                            {ord.customerName || 'Guest Order'}
                          </h3>
                          <p className="text-xs font-mono text-slate-500 dark:text-slate-400">
                            {ord.customerPhone}
                          </p>
                        </div>
                        <span className="text-sm font-mono font-bold tabular-nums text-slate-900 dark:text-white">
                          ৳{(ord.amount || 0).toLocaleString()}
                        </span>
                      </div>

                      <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-1 text-xs">
                        {itemsList.map((li, i) => (
                          <div key={i} className="flex items-center justify-between gap-2">
                            <span className="text-slate-700 dark:text-slate-300 truncate">
                              {li.quantity}× {li.name}
                            </span>
                            <span className="font-mono tabular-nums text-slate-500">
                              ৳{li.lineTotal.toLocaleString()}
                            </span>
                          </div>
                        ))}
                        {ord.payload?.deliveryAddress && (
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 pt-1">
                            Drop-off: {ord.payload.deliveryAddress}
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
                      <select
                        value={ord.status}
                        onChange={(e) =>
                          void onUpdateRecord({ id: ord.id, status: e.target.value })
                        }
                        className="min-h-[36px] px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-semibold"
                      >
                        <option value="received">Received</option>
                        <option value="preparing">Preparing</option>
                        <option value="ready">Ready</option>
                        <option value="dispatched">Dispatched / Served</option>
                        <option value="completed">Completed</option>
                        <option value="cancelled">Cancelled</option>
                      </select>

                      <button
                        type="button"
                        onClick={() =>
                          void onUpdateRecord({
                            id: ord.id,
                            paymentStatus: ord.paymentStatus === 'paid' ? 'pending' : 'paid',
                          })
                        }
                        className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer whitespace-nowrap ${
                          ord.paymentStatus === 'paid'
                            ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-900'
                            : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200'
                        }`}
                      >
                        {ord.paymentStatus === 'paid' ? 'Paid' : 'Mark Paid'}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TABLE RESERVATIONS */}
      {activeTab === 'reservations' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <form
            onSubmit={handleCreateReservation}
            className="lg:col-span-4 p-5 rounded-2xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 space-y-3 h-fit"
          >
            <h3 className="text-sm font-bold text-slate-950 dark:text-white">
              Add Walk-in / Phone Table Booking
            </h3>
            <input
              type="text"
              required
              value={newRes.customerName}
              onChange={(e) => setNewRes((s) => ({ ...s, customerName: e.target.value }))}
              placeholder="Guest name"
              className="w-full min-h-[40px] px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
            />
            <input
              type="tel"
              required
              value={newRes.customerPhone}
              onChange={(e) => setNewRes((s) => ({ ...s, customerPhone: e.target.value }))}
              placeholder="Phone number"
              className="w-full min-h-[40px] px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-mono"
            />
            <div className="grid grid-cols-2 gap-2">
              <input
                type="number"
                min={1}
                max={40}
                value={newRes.partySize}
                onChange={(e) => setNewRes((s) => ({ ...s, partySize: Number(e.target.value) || 2 }))}
                placeholder="Guests"
                className="w-full min-h-[40px] px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-mono"
              />
              <input
                type="datetime-local"
                value={newRes.scheduledAt}
                onChange={(e) => setNewRes((s) => ({ ...s, scheduledAt: e.target.value }))}
                className="w-full min-h-[40px] px-2 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
              />
            </div>
            <input
              type="text"
              value={newRes.notes}
              onChange={(e) => setNewRes((s) => ({ ...s, notes: e.target.value }))}
              placeholder="Table preference or seating notes"
              className="w-full min-h-[40px] px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
            />
            <button
              type="submit"
              className="w-full min-h-[42px] rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Confirm Table Booking</span>
            </button>
          </form>

          <div className="lg:col-span-8 space-y-3">
            {reservations.length === 0 ? (
              <div className="p-8 rounded-2xl border border-dashed border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] text-center text-xs text-slate-500">
                No table reservations scheduled yet.
              </div>
            ) : (
              reservations.map((res) => (
                <div
                  key={res.id}
                  className="p-4 rounded-2xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="space-y-1">
                    <h4 className="text-sm font-bold text-slate-950 dark:text-white">
                      {res.title}
                    </h4>
                    <p className="text-xs text-slate-500 dark:text-slate-400 font-mono">
                      {res.customerPhone} · {res.scheduledAt ? new Date(res.scheduledAt).toLocaleString() : 'Time flexible'}
                    </p>
                    {res.payload?.specialRequest && (
                      <p className="text-xs text-slate-600 dark:text-slate-300">
                        Note: {res.payload.specialRequest}
                      </p>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <select
                      value={res.status}
                      onChange={(e) => void onUpdateRecord({ id: res.id, status: e.target.value })}
                      className="min-h-[36px] px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-semibold"
                    >
                      <option value="pending">Pending</option>
                      <option value="confirmed">Confirmed</option>
                      <option value="seated">Seated</option>
                      <option value="completed">Completed</option>
                      <option value="cancelled">Cancelled</option>
                    </select>
                    <button
                      type="button"
                      onClick={() => void onDeleteRecord(res.id)}
                      className="p-2 text-slate-400 hover:text-rose-600 cursor-pointer"
                      aria-label="Delete reservation"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* MENU CATALOG CRUD */}
      {activeTab === 'menu' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <form
            onSubmit={handleAddDish}
            className="lg:col-span-4 p-5 rounded-2xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 space-y-3 h-fit"
          >
            <h3 className="text-sm font-bold text-slate-950 dark:text-white">
              Add Menu Dish
            </h3>
            <input
              type="text"
              required
              value={newDish.name}
              onChange={(e) => setNewDish((s) => ({ ...s, name: e.target.value }))}
              placeholder="Dish name"
              className="w-full min-h-[40px] px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
            />
            <div className="grid grid-cols-2 gap-2">
              <input
                type="text"
                value={newDish.category}
                onChange={(e) => setNewDish((s) => ({ ...s, category: e.target.value }))}
                placeholder="Category"
                className="w-full min-h-[40px] px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
              />
              <input
                type="number"
                min={0}
                value={newDish.price}
                onChange={(e) => setNewDish((s) => ({ ...s, price: Number(e.target.value) || 0 }))}
                placeholder="Price BDT"
                className="w-full min-h-[40px] px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-mono"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <select
                value={newDish.dietaryTag}
                onChange={(e) =>
                  setNewDish((s) => ({
                    ...s,
                    dietaryTag: e.target.value as 'halal' | 'veg' | 'spicy' | 'gluten_free' | 'bestseller',
                  }))
                }
                className="w-full min-h-[40px] px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
              >
                <option value="halal">Halal</option>
                <option value="veg">Vegetarian</option>
                <option value="spicy">Spicy</option>
                <option value="bestseller">Chef Signature</option>
                <option value="gluten_free">Gluten Free</option>
              </select>
              <input
                type="number"
                min={1}
                value={newDish.prepTimeMinutes}
                onChange={(e) =>
                  setNewDish((s) => ({ ...s, prepTimeMinutes: Number(e.target.value) || 15 }))
                }
                placeholder="Prep mins"
                className="w-full min-h-[40px] px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-mono"
              />
            </div>
            <textarea
              rows={2}
              value={newDish.description}
              onChange={(e) => setNewDish((s) => ({ ...s, description: e.target.value }))}
              placeholder="Ingredients, spice level, and portion details..."
              className="w-full px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
            />
            <button
              type="submit"
              disabled={savingMenu}
              className="w-full min-h-[42px] rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-60 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Save className="w-4 h-4" />
              <span>{savingMenu ? 'Saving...' : 'Save Dish to Menu'}</span>
            </button>
          </form>

          <div className="lg:col-span-8 space-y-3">
            {menuItems.map((dish) => (
              <div
                key={dish.id}
                className="p-4 rounded-2xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                    <span className="font-semibold text-blue-600 dark:text-blue-400">
                      {dish.category}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                      <Clock className="w-3 h-3" /> {dish.prepTimeMinutes || 15}m
                    </span>
                    {dish.dietaryTags?.length ? (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="uppercase">{dish.dietaryTags.join(', ')}</span>
                      </>
                    ) : null}
                  </div>
                  <h4 className="text-sm font-bold text-slate-950 dark:text-white truncate">
                    {dish.name}
                  </h4>
                  <p className="text-xs text-slate-600 dark:text-slate-400 line-clamp-1">
                    {dish.description}
                  </p>
                </div>

                <div className="flex items-center gap-3 shrink-0">
                  <span className="text-sm font-mono font-bold tabular-nums text-slate-900 dark:text-white">
                    ৳{dish.price.toLocaleString()}
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleToggleDishAvailability(dish.id)}
                    className={`min-h-[34px] px-3 py-1 rounded-lg text-xs font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap ${
                      dish.available
                        ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-500'
                    }`}
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>{dish.available ? 'Available' : 'Sold Out'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleRemoveDish(dish.id)}
                    className="p-2 text-slate-400 hover:text-rose-600 cursor-pointer"
                    aria-label="Remove dish"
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
