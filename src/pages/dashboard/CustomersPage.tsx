import React, { useState, useMemo, useEffect } from 'react';
import { useApp } from '../../context/AppContext';
import { Customer } from '../../types';
import { phonesMatch } from '../../lib/storefrontSync';
import {
  Users,
  Search,
  Plus,
  Edit,
  Trash2,
  Eye,
  Mail,
  Phone,
  MapPin,
  Calendar,
  MessageSquare,
  Sparkles,
  ChevronLeft,
  ChevronRight,
  ShoppingBag,
  RefreshCw,
} from 'lucide-react';
import { Modal } from '../../components/ui/Modal';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog';
import { EmptyState } from '../../components/ui/EmptyState';
import { StatusBadge } from '../../components/ui/StatusBadge';

export const CustomersPage: React.FC = () => {
  const {
    customers,
    orders,
    activeStore,
    stores,
    refreshStoreCustomers,
    addCustomer,
    updateCustomer,
    deleteCustomer,
    addCustomerNote,
    showToast,
  } = useApp();

  const [search, setSearch] = useState('');
  const [selectedTag, setSelectedTag] = useState<string>('all');
  const [currentPage, setCurrentPage] = useState(1);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const itemsPerPage = 6;

  useEffect(() => {
    void refreshStoreCustomers({ silent: true });
  }, [activeStore?.id, refreshStoreCustomers]);

  const handleManualRefresh = async () => {
    setIsRefreshing(true);
    try {
      await refreshStoreCustomers();
      showToast('Customer directory synchronized.', 'info');
    } finally {
      setIsRefreshing(false);
    }
  };

  // Modals
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [isDetailModalOpen, setIsDetailModalOpen] = useState(false);
  const [isDeleteDialogOpen, setIsDeleteDialogOpen] = useState(false);
  const [activeCustomer, setActiveCustomer] = useState<Customer | null>(null);

  // Form
  const [formData, setFormData] = useState({
    name: '',
    email: '',
    phone: '',
    city: 'Dhaka',
    notes: '',
    status: 'active' as Customer['status'],
    tags: ['New Customer'],
  });

  const [noteInput, setNoteInput] = useState('');

  // Store-scoped customer list + search/segment filtering
  const storeScopedCustomers = useMemo(() => {
    if (!activeStore?.id || stores.length <= 1) return customers;
    return customers.filter((c) => !c.storeId || c.storeId === activeStore.id);
  }, [customers, activeStore?.id, stores.length]);

  const filteredCustomers = useMemo(() => {
    return storeScopedCustomers.filter((c) => {
      const matchesSearch =
        c.name.toLowerCase().includes(search.toLowerCase()) ||
        c.email.toLowerCase().includes(search.toLowerCase()) ||
        c.phone.includes(search) ||
        c.city.toLowerCase().includes(search.toLowerCase());
      const matchesTag =
        selectedTag === 'all' ||
        (selectedTag === 'vip' && c.status === 'vip') ||
        c.tags.includes(selectedTag);
      return matchesSearch && matchesTag;
    });
  }, [storeScopedCustomers, search, selectedTag]);

  const totalPages = Math.ceil(filteredCustomers.length / itemsPerPage) || 1;
  const paginatedCustomers = filteredCustomers.slice(
    (currentPage - 1) * itemsPerPage,
    currentPage * itemsPerPage
  );

  const liveActiveCustomer = useMemo(
    () =>
      activeCustomer
        ? storeScopedCustomers.find((c) => c.id === activeCustomer.id) || activeCustomer
        : null,
    [storeScopedCustomers, activeCustomer]
  );

  const handleOpenAdd = () => {
    setFormData({
      name: '',
      email: '',
      phone: '',
      city: 'Dhaka',
      notes: '',
      status: 'active',
      tags: ['New Customer'],
    });
    setIsAddModalOpen(true);
  };

  const handleOpenEdit = (c: Customer) => {
    setActiveCustomer(c);
    setFormData({
      name: c.name,
      email: c.email,
      phone: c.phone,
      city: c.city,
      notes: c.notes,
      status: c.status,
      tags: c.tags,
    });
    setIsEditModalOpen(true);
  };

  const validateCustomerForm = () => {
    const trimmedName = formData.name.trim();
    const trimmedPhone = formData.phone.trim();
    const phoneDigits = trimmedPhone.replace(/\D/g, '');
    if (trimmedName.length < 2) {
      showToast('Please enter a valid customer name (at least 2 characters).', 'error');
      return null;
    }
    if (phoneDigits.length < 10) {
      showToast('Please enter a valid phone number (at least 10 digits).', 'error');
      return null;
    }
    return {
      ...formData,
      name: trimmedName,
      phone: trimmedPhone,
      email: formData.email.trim(),
      city: formData.city.trim(),
      notes: formData.notes.trim(),
    };
  };

  const handleSaveAdd = (e: React.FormEvent) => {
    e.preventDefault();
    const normalized = validateCustomerForm();
    if (!normalized) return;
    addCustomer(normalized);
    setIsAddModalOpen(false);
  };

  const handleSaveEdit = (e: React.FormEvent) => {
    e.preventDefault();
    const normalized = validateCustomerForm();
    if (!normalized) return;
    if (liveActiveCustomer) {
      updateCustomer(liveActiveCustomer.id, normalized);
    }
    setIsEditModalOpen(false);
  };

  const handleAddNote = (e: React.FormEvent) => {
    e.preventDefault();
    if (liveActiveCustomer && noteInput.trim()) {
      addCustomerNote(liveActiveCustomer.id, noteInput.trim());
      setNoteInput('');
      setActiveCustomer({
        ...liveActiveCustomer,
        notes: noteInput.trim(),
      });
    }
  };

  return (
    <div className="space-y-6">
      {/* Title & Actions */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-white tracking-tight">
            Customer Directory & CRM
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            Track shopper lifetime spend, order history, and notes to drive repeat purchases.
          </p>
        </div>

        <div className="flex items-center gap-2 self-start sm:self-auto">
          <button
            type="button"
            onClick={() => void handleManualRefresh()}
            disabled={isRefreshing}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
          <button
            type="button"
            onClick={handleOpenAdd}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold shadow-xs transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add New Customer</span>
          </button>
        </div>
      </div>

      {/* Search and Filters */}
      <div className="p-4 rounded-2xl bg-white dark:bg-[#111827] border border-slate-200/90 dark:border-slate-800 shadow-xs flex flex-col md:flex-row items-center justify-between gap-3 text-xs">
        <div className="relative w-full md:w-80">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-3 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setCurrentPage(1);
            }}
            placeholder="Search by name, phone, email, or city..."
            className="w-full min-h-[38px] pl-9 pr-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-hidden focus:ring-1 focus:ring-blue-500"
          />
        </div>

        <div className="flex items-center gap-2 w-full md:w-auto">
          <span className="text-slate-500">Filter Segment:</span>
          <select
            value={selectedTag}
            onChange={(e) => {
              setSelectedTag(e.target.value);
              setCurrentPage(1);
            }}
            className="min-h-[36px] px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-hidden"
          >
            <option value="all">All Shoppers</option>
            <option value="vip">VIP High Spenders</option>
            <option value="Repeat Buyer">Repeat Buyers</option>
            <option value="Fashion">Fashion Shoppers</option>
            <option value="Prepaid">Prepaid Buyers</option>
          </select>
        </div>
      </div>

      {/* Customers Table */}
      {storeScopedCustomers.length === 0 ? (
        <EmptyState
          icon={Users}
          title="No customer records yet"
          description="Your customer directory fills automatically as shoppers place orders, or you can add a customer manually."
          primaryAction={{
            label: 'Add First Customer',
            onClick: handleOpenAdd,
            icon: Plus,
          }}
        />
      ) : paginatedCustomers.length === 0 ? (
        <EmptyState
          icon={Search}
          title="No matching customers"
          description={`No customers match "${search}" or your selected filter.`}
          primaryAction={{
            label: 'Reset Filters',
            onClick: () => {
              setSearch('');
              setSelectedTag('all');
            },
          }}
        />
      ) : (
        <div className="rounded-2xl bg-white dark:bg-[#111827] border border-slate-200/90 dark:border-slate-800 shadow-xs overflow-hidden">
          {/* Mobile Customer Cards */}
          <div className="md:hidden divide-y divide-slate-100 dark:divide-slate-800">
            {paginatedCustomers.map((c) => (
              <div key={`mob-${c.id}`} className="p-4 space-y-2.5 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-semibold text-sm text-slate-900 dark:text-white truncate">
                        {c.name}
                      </span>
                      <StatusBadge
                        tone={c.status === 'vip' ? 'info' : c.status === 'active' ? 'approved' : 'neutral'}
                        label={c.status.toUpperCase()}
                      />
                    </div>
                    <p className="font-mono text-blue-600 dark:text-blue-400 mt-0.5">{c.phone}</p>
                    <p className="text-[11px] text-slate-500">
                      {c.city || '—'}
                      {c.email ? ` · ${c.email}` : ''}
                    </p>
                  </div>
                  <div className="text-right shrink-0 font-mono tabular-nums">
                    <span className="font-bold text-sm text-slate-900 dark:text-white block">
                      ৳{c.totalSpent.toLocaleString()}
                    </span>
                    <span className="text-[11px] text-slate-500">{c.ordersCount} orders</span>
                  </div>
                </div>
                <div className="flex items-center justify-end gap-1.5 pt-2 border-t border-slate-100 dark:border-slate-800">
                  <button
                    type="button"
                    onClick={() => {
                      setActiveCustomer(c);
                      setIsDetailModalOpen(true);
                    }}
                    className="min-h-[36px] px-3 py-1 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
                  >
                    Profile & Orders
                  </button>
                  <button
                    type="button"
                    onClick={() => handleOpenEdit(c)}
                    className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 cursor-pointer"
                    title="Edit"
                  >
                    <Edit className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveCustomer(c);
                      setIsDeleteDialogOpen(true);
                    }}
                    className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg border border-rose-200 dark:border-rose-900/50 text-rose-500 cursor-pointer"
                    title="Delete"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>

          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 text-slate-500 font-semibold">
                <tr>
                  <th className="py-3 px-4">Customer Name</th>
                  <th className="py-3 px-4">Contact Information</th>
                  <th className="py-3 px-4">City</th>
                  <th className="py-3 px-4 text-right">Orders</th>
                  <th className="py-3 px-4 text-right">Total Spent (৳)</th>
                  <th className="py-3 px-4">Status & Tags</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {paginatedCustomers.map((c) => (
                  <tr key={c.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors">
                    <td className="py-3.5 px-4">
                      <span className="font-semibold text-slate-900 dark:text-white block">
                        {c.name}
                      </span>
                      <span className="text-[10px] text-slate-400">
                        Joined: {c.createdAt}
                      </span>
                    </td>
                    <td className="py-3.5 px-4 font-mono">
                      <span className="text-blue-600 dark:text-blue-400 block">{c.phone}</span>
                      <span className="text-slate-400 text-[10px]">{c.email}</span>
                    </td>
                    <td className="py-3.5 px-4 text-slate-700 dark:text-slate-300">
                      {c.city || '—'}
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono font-bold tabular-nums text-slate-900 dark:text-white">
                      {c.ordersCount}
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono font-bold tabular-nums text-slate-900 dark:text-white">
                      ৳{c.totalSpent.toLocaleString()}
                    </td>
                    <td className="py-3.5 px-4">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <StatusBadge
                          tone={c.status === 'vip' ? 'info' : c.status === 'active' ? 'approved' : 'neutral'}
                          label={c.status.toUpperCase()}
                        />
                        {c.tags.slice(0, 2).map((t, idx) => (
                          <span key={idx} className="text-[11px] text-slate-500 dark:text-slate-400">
                            · {t}
                          </span>
                        ))}
                      </div>
                    </td>
                    <td className="py-3.5 px-4 text-right">
                      <div className="flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setActiveCustomer(c);
                            setIsDetailModalOpen(true);
                          }}
                          className="p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
                          title="View Profile & Notes"
                        >
                          <Eye className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleOpenEdit(c)}
                          className="p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
                          title="Edit Customer"
                        >
                          <Edit className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setActiveCustomer(c);
                            setIsDeleteDialogOpen(true);
                          }}
                          className="p-1 text-rose-400 hover:text-rose-600 cursor-pointer"
                          title="Delete Customer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Pagination */}
      {totalPages > 1 && (
        <div className="flex items-center justify-between pt-2 text-xs text-slate-500">
          <div>
            Showing {(currentPage - 1) * itemsPerPage + 1} to{' '}
            {Math.min(currentPage * itemsPerPage, filteredCustomers.length)} of{' '}
            {filteredCustomers.length} profiles
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
              disabled={currentPage === 1}
              className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40 cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <span className="px-2 font-semibold text-slate-900 dark:text-white font-mono">
              {currentPage} / {totalPages}
            </span>
            <button
              type="button"
              onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
              disabled={currentPage === totalPages}
              className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40 cursor-pointer"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Add / Edit Customer Modal */}
      <Modal
        isOpen={isAddModalOpen || isEditModalOpen}
        onClose={() => {
          setIsAddModalOpen(false);
          setIsEditModalOpen(false);
        }}
        title={isAddModalOpen ? 'Add Customer' : `Edit Customer — ${liveActiveCustomer?.name || ''}`}
        maxWidth="md"
      >
        <form onSubmit={isAddModalOpen ? handleSaveAdd : handleSaveEdit} className="space-y-4 text-xs">
          <div>
            <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Full Name *
            </label>
            <input
              type="text"
              required
              placeholder="e.g. Rahim Uddin"
              value={formData.name}
              onChange={(e) => setFormData({ ...formData, name: e.target.value })}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Phone Number *
              </label>
              <input
                type="tel"
                required
                placeholder="e.g. +880 1711-000000"
                value={formData.phone}
                onChange={(e) => setFormData({ ...formData, phone: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white font-mono"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Email Address
              </label>
              <input
                type="email"
                value={formData.email}
                onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                City / Location
              </label>
              <input
                type="text"
                value={formData.city}
                onChange={(e) => setFormData({ ...formData, city: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Customer Status
              </label>
              <select
                value={formData.status}
                onChange={(e) => setFormData({ ...formData, status: e.target.value as any })}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white"
              >
                <option value="active">Active</option>
                <option value="vip">VIP</option>
                <option value="inactive">Inactive</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Internal Merchant Notes
            </label>
            <textarea
              rows={3}
              value={formData.notes}
              onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
              placeholder="e.g. Prefers evening delivery after 6 PM or cash on delivery."
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white"
            />
          </div>

          <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-100 dark:border-slate-800">
            <button
              type="button"
              onClick={() => {
                setIsAddModalOpen(false);
                setIsEditModalOpen(false);
              }}
              className="px-4 py-2 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-5 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold"
            >
              {isAddModalOpen ? 'Create Customer' : 'Save Changes'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Customer Detail Drawer / Modal */}
      {liveActiveCustomer && (
        <Modal
          isOpen={isDetailModalOpen}
          onClose={() => setIsDetailModalOpen(false)}
          title={`Profile — ${liveActiveCustomer.name}`}
          maxWidth="md"
        >
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-2 gap-3 p-3 rounded-lg bg-slate-50 dark:bg-slate-800">
              <div>
                <span className="text-slate-400 block text-[10px]">Total Lifetime Spend:</span>
                <span className="font-bold text-sm font-mono text-emerald-600">
                  ৳{liveActiveCustomer.totalSpent.toLocaleString()}
                </span>
              </div>
              <div>
                <span className="text-slate-400 block text-[10px]">Completed Orders:</span>
                <span className="font-bold text-sm font-mono text-slate-900 dark:text-white">
                  {liveActiveCustomer.ordersCount} orders
                </span>
              </div>
              <div>
                <span className="text-slate-400 block text-[10px]">Phone Number:</span>
                <span className="font-mono text-slate-900 dark:text-white">{liveActiveCustomer.phone}</span>
              </div>
              <div>
                <span className="text-slate-400 block text-[10px]">Last Order Date:</span>
                <span className="font-mono text-slate-900 dark:text-white">{liveActiveCustomer.lastOrderDate}</span>
              </div>
            </div>

            {(() => {
              const matchedOrders = orders.filter(
                (o) =>
                  (!liveActiveCustomer.storeId ||
                    !o.storeId ||
                    o.storeId === liveActiveCustomer.storeId) &&
                  (phonesMatch(o.customerPhone, liveActiveCustomer.phone) ||
                    (liveActiveCustomer.email &&
                      o.customerEmail &&
                      o.customerEmail.toLowerCase() === liveActiveCustomer.email.toLowerCase()))
              );
              return (
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="text-slate-400 font-semibold inline-flex items-center gap-1.5">
                      <ShoppingBag className="w-3.5 h-3.5 text-blue-600" />
                      <span>Order History ({matchedOrders.length})</span>
                    </span>
                  </div>
                  {matchedOrders.length === 0 ? (
                    <div className="p-3 rounded-lg border border-dashed border-slate-200 dark:border-slate-700 text-slate-500">
                      No matched orders loaded in this store session yet.
                    </div>
                  ) : (
                    <div className="max-h-44 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900">
                      {matchedOrders.slice(0, 10).map((ord) => (
                        <div
                          key={ord.id}
                          className="p-2.5 flex items-center justify-between gap-2"
                        >
                          <div className="min-w-0">
                            <span className="font-mono font-bold text-blue-600 dark:text-blue-400 block">
                              {ord.orderNumber}
                            </span>
                            <span className="text-[11px] text-slate-500 truncate block">
                              {ord.items[0]?.name || 'Order'}
                              {ord.items.length > 1 ? ` +${ord.items.length - 1} more` : ''} ·{' '}
                              {new Date(ord.createdAt).toLocaleDateString()}
                            </span>
                          </div>
                          <div className="text-right shrink-0">
                            <span className="font-mono font-bold text-slate-900 dark:text-white block">
                              ৳{ord.total.toLocaleString()}
                            </span>
                            <StatusBadge
                              tone={
                                ord.status === 'delivered'
                                  ? 'delivered'
                                  : ord.status === 'cancelled'
                                  ? 'cancelled'
                                  : ord.status === 'shipped'
                                  ? 'shipped'
                                  : 'pending'
                              }
                              label={ord.status}
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })()}

            <div>
              <span className="text-slate-400 block font-semibold mb-1">Customer Notes:</span>
              <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900">
                <p className="text-slate-700 dark:text-slate-300">
                  {liveActiveCustomer.notes || 'No merchant notes logged for this customer yet.'}
                </p>
              </div>
            </div>

            <form onSubmit={handleAddNote} className="space-y-2 pt-2">
              <label className="block font-semibold text-slate-700 dark:text-slate-300">
                Update / Append Note:
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={noteInput}
                  onChange={(e) => setNoteInput(e.target.value)}
                  placeholder="e.g. Customer requested evening delivery..."
                  className="flex-1 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white"
                />
                <button
                  type="submit"
                  className="px-3 py-1.5 rounded-lg bg-blue-600 text-white font-semibold hover:bg-blue-700 cursor-pointer"
                >
                  Save Note
                </button>
              </div>
            </form>

            <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex justify-end">
              <button
                type="button"
                onClick={() => setIsDetailModalOpen(false)}
                className="px-4 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </Modal>
      )}

      {/* Delete Confirmation */}
      <ConfirmDialog
        isOpen={isDeleteDialogOpen}
        onClose={() => setIsDeleteDialogOpen(false)}
        onConfirm={() => {
          if (liveActiveCustomer) deleteCustomer(liveActiveCustomer.id);
        }}
        title="Delete Customer Profile?"
        message={`Are you sure you want to remove "${liveActiveCustomer?.name}"? Historical orders will retain customer records.`}
        confirmLabel="Delete Customer"
        cancelLabel="Cancel"
        isDestructive
      />
    </div>
  );
};
