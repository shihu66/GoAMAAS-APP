import React, { useState, useMemo } from 'react';
import { Link } from 'react-router-dom';
import { useApp } from '../../context/AppContext';
import { useLanguage } from '../../context/LanguageContext';
import { Product } from '../../types';
import {
  Boxes,
  AlertTriangle,
  ArrowUpRight,
  ArrowDownRight,
  Search,
  Filter,
  Plus,
  SlidersHorizontal,
  History,
  CheckCircle2,
  Package,
} from 'lucide-react';
import { Modal } from '../../components/ui/Modal';
import { EmptyState } from '../../components/ui/EmptyState';
import { StatusBadge } from '../../components/ui/StatusBadge';

export const InventoryPage: React.FC = () => {
  const { products, inventoryLogs, adjustProductStock, activeStore, stores, showToast } = useApp();
  const { lang } = useLanguage();

  const [search, setSearch] = useState('');
  const [activeTab, setActiveTab] = useState<'inventory' | 'history'>('inventory');
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);
  const [isAdjustModalOpen, setIsAdjustModalOpen] = useState(false);
  const [adjustDelta, setAdjustDelta] = useState(10);
  const [adjustReason, setAdjustReason] = useState('Supplier restock consignment');

  const scopedProducts = useMemo(() => {
    if (!activeStore?.id || stores.length <= 1) return products;
    return products.filter((p) => !p.storeId || p.storeId === activeStore.id);
  }, [products, activeStore?.id, stores.length]);

  const scopedLogs = useMemo(() => {
    if (!activeStore?.id || stores.length <= 1) return inventoryLogs;
    return inventoryLogs.filter((l) => !l.storeId || l.storeId === activeStore.id);
  }, [inventoryLogs, activeStore?.id, stores.length]);

  // Computed metrics
  const totalUnits = scopedProducts.reduce((acc, p) => acc + p.stock, 0);
  const lowStockItems = scopedProducts.filter((p) => p.stock <= p.lowStockThreshold && p.stock > 0);
  const outOfStockItems = scopedProducts.filter((p) => p.stock === 0);
  const totalStockAssetValue = scopedProducts.reduce((acc, p) => acc + p.stock * p.costPrice, 0);

  // Search filtered products
  const filteredProducts = useMemo(() => {
    return scopedProducts.filter((p) => {
      return (
        p.name.toLowerCase().includes(search.toLowerCase()) ||
        p.sku.toLowerCase().includes(search.toLowerCase()) ||
        p.category.toLowerCase().includes(search.toLowerCase())
      );
    });
  }, [scopedProducts, search]);

  // Search filtered logs
  const filteredLogs = useMemo(() => {
    return scopedLogs.filter((log) => {
      return (
        log.productName.toLowerCase().includes(search.toLowerCase()) ||
        log.sku.toLowerCase().includes(search.toLowerCase()) ||
        log.reason.toLowerCase().includes(search.toLowerCase()) ||
        log.operator.toLowerCase().includes(search.toLowerCase())
      );
    });
  }, [scopedLogs, search]);

  const handleApplyAdjustment = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedProduct) return;
    if (!Number.isFinite(adjustDelta) || adjustDelta === 0) {
      showToast('Please enter a non-zero stock adjustment quantity.', 'error');
      return;
    }
    if (selectedProduct.stock + adjustDelta < 0) {
      showToast(
        `Cannot deduct ${Math.abs(adjustDelta)} units — only ${selectedProduct.stock} units are in stock.`,
        'error'
      );
      return;
    }
    if (!adjustReason.trim()) {
      showToast('Please provide a reason for this stock movement.', 'error');
      return;
    }
    adjustProductStock(selectedProduct.id, adjustDelta, adjustReason.trim());
    setIsAdjustModalOpen(false);
  };

  return (
    <div className="space-y-6">
      {/* Title & Context */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-white tracking-tight">
            {lang === 'bn' ? 'আপনার স্টক ও ওয়্যারহাউস' : 'Your Stock & Warehouse Ledger'}
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            {lang === 'bn'
              ? 'রিয়েল-টাইম স্টক ট্র্যাকিং, লো-স্টক সতর্কতা এবং প্রতিটি স্টক পরিবর্তনের হিসাব রাখুন।'
              : 'Real-time stock tracking, automatic reorder alerts, and movement audit logs.'}
          </p>
        </div>

        {/* Tab switch */}
        <div className="flex items-center p-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-xs font-medium self-start sm:self-auto">
          <button
            type="button"
            onClick={() => setActiveTab('inventory')}
            className={`px-3 py-1.5 rounded-md flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === 'inventory'
                ? 'bg-white dark:bg-slate-900 text-blue-600 dark:text-white shadow-xs font-semibold'
                : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <Boxes className="w-3.5 h-3.5" />
            <span>Current Stock</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('history')}
            className={`px-3 py-1.5 rounded-md flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === 'history'
                ? 'bg-white dark:bg-slate-900 text-blue-600 dark:text-white shadow-xs font-semibold'
                : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <History className="w-3.5 h-3.5" />
            <span>Movement Audit Log</span>
          </button>
        </div>
      </div>

      {/* KPI Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="p-5 rounded-2xl bg-white dark:bg-[#111827] border border-slate-200/90 dark:border-slate-800 shadow-xs">
          <span className="text-xs font-medium text-slate-500">Total Units in Stock</span>
          <p className="mt-2 text-2xl font-bold text-slate-900 dark:text-white font-mono tabular-nums">
            {totalUnits} units
          </p>
          <span className="text-[11px] text-slate-400 mt-1 block">
            Across {scopedProducts.length} distinct SKUs
          </span>
        </div>

        <div className="p-5 rounded-2xl bg-white dark:bg-[#111827] border border-slate-200/90 dark:border-slate-800 shadow-xs">
          <span className="text-xs font-medium text-amber-600 dark:text-amber-400">Low Stock Warnings</span>
          <p className="mt-2 text-2xl font-bold text-amber-600 font-mono tabular-nums">
            {lowStockItems.length} SKUs
          </p>
          <span className="text-[11px] text-slate-400 mt-1 block">
            Requires factory or supplier reorder
          </span>
        </div>

        <div className="p-5 rounded-2xl bg-white dark:bg-[#111827] border border-slate-200/90 dark:border-slate-800 shadow-xs">
          <span className="text-xs font-medium text-rose-600 dark:text-rose-400">Out of Stock</span>
          <p className="mt-2 text-2xl font-bold text-rose-600 font-mono tabular-nums">
            {outOfStockItems.length} SKUs
          </p>
          <span className="text-[11px] text-slate-400 mt-1 block">
            Hidden from active landing pages
          </span>
        </div>

        <div className="p-5 rounded-2xl bg-white dark:bg-[#111827] border border-slate-200/90 dark:border-slate-800 shadow-xs">
          <span className="text-xs font-medium text-slate-500">Total Asset Cost Value</span>
          <p className="mt-2 text-2xl font-bold text-slate-900 dark:text-white font-mono tabular-nums">
            ৳{totalStockAssetValue.toLocaleString()}
          </p>
          <span className="text-[11px] text-emerald-600 font-medium mt-1 block">
            Wholesale acquisition baseline
          </span>
        </div>
      </div>

      {/* Low-stock action banner if any */}
      {lowStockItems.length > 0 && (
        <div className="p-4 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900/60 text-xs text-amber-900 dark:text-amber-200 flex flex-col sm:flex-row items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
            <span>
              <strong>Immediate Restock Alert:</strong> {lowStockItems.map((i) => i.name).join(', ')} are below safety reserve thresholds.
            </span>
          </div>
          <button
            type="button"
            onClick={() => {
              setSelectedProduct(lowStockItems[0]);
              setAdjustDelta(25);
              setIsAdjustModalOpen(true);
            }}
            className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-semibold shrink-0 transition-colors cursor-pointer"
          >
            Restock First Item
          </button>
        </div>
      )}

      {/* Search Input */}
      <div className="p-4 rounded-2xl bg-white dark:bg-[#111827] border border-slate-200/90 dark:border-slate-800 shadow-xs">
        <div className="relative w-full max-w-sm">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-3 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={activeTab === 'inventory' ? 'Filter by product name or SKU...' : 'Filter audit log by operator or reason...'}
            className="w-full min-h-[38px] pl-9 pr-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-hidden focus:ring-1 focus:ring-blue-500"
          />
        </div>
      </div>

      {/* View 1: Current Stock Table */}
      {activeTab === 'inventory' ? (
        scopedProducts.length === 0 ? (
          <EmptyState
            icon={Boxes}
            title="No inventory items yet"
            description="Add products to your catalog to monitor stock reserves, set low-stock warnings, and record restocks."
          />
        ) : filteredProducts.length === 0 ? (
          <EmptyState
            icon={Search}
            title="No matching products found"
            description={`No products match "${search}". Try clearing your search filter.`}
            primaryAction={{
              label: 'Clear Search',
              onClick: () => setSearch(''),
            }}
          />
        ) : (
          <div className="rounded-2xl bg-white dark:bg-[#111827] border border-slate-200/90 dark:border-slate-800 shadow-xs overflow-hidden">
            {/* Mobile Stock Cards */}
            <div className="md:hidden divide-y divide-slate-100 dark:divide-slate-800">
              {filteredProducts.map((p) => {
                const isLow = p.stock <= p.lowStockThreshold && p.stock > 0;
                const isOut = p.stock === 0;
                return (
                  <div key={`mob-${p.id}`} className="p-4 space-y-2.5 text-xs">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h3 className="font-semibold text-sm text-slate-900 dark:text-white truncate">
                          {p.name}
                        </h3>
                        <p className="font-mono text-[11px] text-blue-600 dark:text-blue-400">
                          {p.sku} · <span className="font-sans text-slate-500">{p.category}</span>
                        </p>
                      </div>
                      <span
                        className={`font-mono font-bold text-sm tabular-nums shrink-0 ${
                          isOut ? 'text-rose-600' : isLow ? 'text-amber-600' : 'text-emerald-600'
                        }`}
                      >
                        {p.stock} units
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                      {isOut ? (
                        <StatusBadge tone="rejected" label="Out of Stock" />
                      ) : isLow ? (
                        <StatusBadge tone="pending" label={`Low Stock (<${p.lowStockThreshold})`} />
                      ) : (
                        <StatusBadge tone="approved" label="In Stock" />
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedProduct(p);
                          setAdjustDelta(10);
                          setIsAdjustModalOpen(true);
                        }}
                        className="min-h-[36px] px-3 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-blue-600 hover:text-white text-slate-700 dark:text-slate-200 font-semibold cursor-pointer"
                      >
                        Adjust Stock
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 text-slate-500 font-semibold">
                  <tr>
                    <th className="py-3 px-4">Product Name & Description</th>
                    <th className="py-3 px-4">SKU / Category</th>
                    <th className="py-3 px-4 text-right">Cost (৳)</th>
                    <th className="py-3 px-4 text-right">Retail (৳)</th>
                    <th className="py-3 px-4 text-right">Stock Level</th>
                    <th className="py-3 px-4">Health Status</th>
                    <th className="py-3 px-4 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filteredProducts.map((p) => {
                    const isLow = p.stock <= p.lowStockThreshold && p.stock > 0;
                    const isOut = p.stock === 0;

                    return (
                      <tr key={p.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors">
                        <td className="py-3.5 px-4">
                          <span className="font-semibold text-slate-900 dark:text-white block">
                            {p.name}
                          </span>
                          <span className="text-[10px] text-slate-400 line-clamp-1">{p.description}</span>
                        </td>
                        <td className="py-3.5 px-4 font-mono">
                          <span className="text-blue-600 dark:text-blue-400 block">{p.sku}</span>
                          <span className="text-slate-400 text-[10px]">{p.category}</span>
                        </td>
                        <td className="py-3.5 px-4 text-right font-mono tabular-nums text-slate-500">
                          ৳{p.costPrice.toLocaleString()}
                        </td>
                        <td className="py-3.5 px-4 text-right font-mono font-bold tabular-nums text-slate-900 dark:text-white">
                          ৳{p.price.toLocaleString()}
                        </td>
                        <td className="py-3.5 px-4 text-right font-mono font-bold tabular-nums">
                          <span className={isOut ? 'text-rose-600' : isLow ? 'text-amber-600' : 'text-emerald-600'}>
                            {p.stock} units
                          </span>
                        </td>
                        <td className="py-3.5 px-4">
                          {isOut ? (
                            <StatusBadge tone="rejected" label="Out of Stock" />
                          ) : isLow ? (
                            <StatusBadge tone="pending" label={`Low Stock (<${p.lowStockThreshold})`} />
                          ) : (
                            <StatusBadge tone="approved" label="In Stock" />
                          )}
                        </td>
                        <td className="py-3.5 px-4 text-right">
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedProduct(p);
                              setAdjustDelta(10);
                              setIsAdjustModalOpen(true);
                            }}
                            className="px-2.5 py-1 text-xs font-semibold rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-blue-600 hover:text-white dark:hover:bg-blue-600 text-slate-700 dark:text-slate-200 transition-colors cursor-pointer"
                          >
                            Adjust Stock
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )
      ) : (
        /* View 2: Movement Audit Log */
        scopedLogs.length === 0 ? (
          <EmptyState
            icon={History}
            title="No stock movements logged yet"
            description="Every restock, order deduction, or stock adjustment is recorded here with an audit trail."
          />
        ) : filteredLogs.length === 0 ? (
          <EmptyState
            icon={Search}
            title="No matching audit logs"
            description={`No inventory movements match "${search}".`}
            primaryAction={{
              label: 'Clear Search',
              onClick: () => setSearch(''),
            }}
          />
        ) : (
          <div className="rounded-2xl bg-white dark:bg-[#111827] border border-slate-200/90 dark:border-slate-800 shadow-xs overflow-hidden">
            {/* Mobile Movement Log Cards */}
            <div className="md:hidden divide-y divide-slate-100 dark:divide-slate-800">
              {filteredLogs.map((log) => (
                <div key={`mob-${log.id}`} className="p-4 space-y-2 text-xs">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <span className="font-semibold text-slate-900 dark:text-white block truncate">
                        {log.productName}
                      </span>
                      <span className="font-mono text-[10px] text-slate-400">
                        {log.date} · {log.sku}
                      </span>
                    </div>
                    <span
                      className={`font-mono font-bold tabular-nums shrink-0 ${
                        log.quantityDelta >= 0 ? 'text-emerald-600' : 'text-rose-600'
                      }`}
                    >
                      {log.quantityDelta >= 0 ? `+${log.quantityDelta}` : log.quantityDelta}
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-slate-500">
                    <span className="truncate max-w-[200px]">{log.reason}</span>
                    <span className="font-mono shrink-0">
                      {log.previousStock} → <strong className="text-slate-900 dark:text-white">{log.newStock}</strong>
                    </span>
                  </div>
                </div>
              ))}
            </div>

            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 text-slate-500 font-semibold">
                  <tr>
                    <th className="py-3 px-4">Timestamp</th>
                    <th className="py-3 px-4">Product & SKU</th>
                    <th className="py-3 px-4">Change Type</th>
                    <th className="py-3 px-4 text-right">Delta</th>
                    <th className="py-3 px-4 text-right">Previous -&gt; New</th>
                    <th className="py-3 px-4">Reason / Notes</th>
                    <th className="py-3 px-4">Operator</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filteredLogs.map((log) => (
                    <tr key={log.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors">
                      <td className="py-3.5 px-4 font-mono text-slate-400 text-[11px]">
                        {log.date}
                      </td>
                      <td className="py-3.5 px-4">
                        <span className="font-semibold text-slate-900 dark:text-white block">
                          {log.productName}
                        </span>
                        <span className="font-mono text-[10px] text-blue-600 dark:text-blue-400">
                          {log.sku}
                        </span>
                      </td>
                      <td className="py-3.5 px-4">
                        <span
                          className={`inline-block px-2 py-0.5 rounded text-[10px] font-semibold uppercase ${
                            log.type === 'restock'
                              ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-400'
                              : log.type === 'sale'
                              ? 'bg-blue-100 text-blue-800 dark:bg-blue-950/60 dark:text-blue-400'
                              : 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-400'
                          }`}
                        >
                          {log.type}
                        </span>
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono font-bold tabular-nums">
                        <span className={log.quantityDelta >= 0 ? 'text-emerald-600' : 'text-rose-600'}>
                          {log.quantityDelta >= 0 ? `+${log.quantityDelta}` : log.quantityDelta}
                        </span>
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono tabular-nums text-slate-500">
                        {log.previousStock} &rarr; <strong className="text-slate-900 dark:text-white">{log.newStock}</strong>
                      </td>
                      <td className="py-3.5 px-4 text-slate-600 dark:text-slate-300">
                        {log.reason}
                      </td>
                      <td className="py-3.5 px-4 font-mono text-[11px] text-slate-500">
                        {log.operator}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )
      )}

      {/* Stock Adjustment Modal */}
      {selectedProduct && (
        <Modal
          isOpen={isAdjustModalOpen}
          onClose={() => setIsAdjustModalOpen(false)}
          title={`Adjust Inventory — ${selectedProduct.name}`}
          maxWidth="sm"
        >
          <form onSubmit={handleApplyAdjustment} className="space-y-4 text-xs">
            <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800 flex justify-between items-center">
              <div>
                <span className="text-slate-400 block text-[10px]">Current Stock:</span>
                <span className="font-mono font-bold text-lg text-slate-900 dark:text-white">
                  {selectedProduct.stock} units
                </span>
              </div>
              <div className="text-right">
                <span className="text-slate-400 block text-[10px]">SKU:</span>
                <span className="font-mono text-blue-600">{selectedProduct.sku}</span>
              </div>
            </div>

            <div>
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Quantity Delta (Positive for restock, negative for deduction) *
              </label>
              <input
                type="number"
                required
                value={adjustDelta}
                onChange={(e) => setAdjustDelta(Number(e.target.value))}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white font-mono"
              />
              <p className="text-[11px] text-slate-400 mt-1">
                New Stock Balance:{' '}
                <strong className="font-mono text-blue-600">
                  {Math.max(0, selectedProduct.stock + adjustDelta)} units
                </strong>
              </p>
            </div>

            <div>
              <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Reason / Consignment Reference *
              </label>
              <input
                type="text"
                required
                value={adjustReason}
                onChange={(e) => setAdjustReason(e.target.value)}
                placeholder="e.g. Factory delivery consignment #8410"
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setIsAdjustModalOpen(false)}
                className="px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold"
              >
                Record Movement
              </button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
};
