import React, { useState } from 'react';
import {
  BusinessAddonId,
  CustomBusinessSectionBlock,
  CustomFieldDefinition,
} from '../../../types';
import { WorkspaceModuleProps } from './RestaurantWorkspace';
import { SlidersHorizontal, Inbox, Plus, Trash2, Save } from 'lucide-react';

const ADDON_DESCRIPTIONS: Array<{ id: BusinessAddonId; label: string; desc: string }> = [
  {
    id: 'blog',
    label: 'Blog & Editorial Articles',
    desc: 'Enable journal posts and news updates inside your dashboard and storefront.',
  },
  {
    id: 'online_store',
    label: 'Online Store & Cart',
    desc: 'Add an interactive product catalog and checkout alongside your primary modules.',
  },
  {
    id: 'appointments',
    label: 'Booking & Scheduling Form',
    desc: 'Allow visitors to pick slots or request appointments online.',
  },
  {
    id: 'custom_builder',
    label: 'Custom Sections & Intake Fields',
    desc: 'Define tailored showcase blocks and custom visitor submission fields.',
  },
];

export const CustomBuilderWorkspace: React.FC<WorkspaceModuleProps> = ({
  workspace,
  records,
  onSaveWorkspace,
  onUpdateRecord,
  onDeleteRecord,
}) => {
  const [newFieldLabel, setNewFieldLabel] = useState('');
  const [newFieldType, setNewFieldType] = useState<CustomFieldDefinition['type']>('text');
  const [newFieldRequired, setNewFieldRequired] = useState(false);

  const [newSecTitle, setNewSecTitle] = useState('');
  const [newSecSubtitle, setNewSecSubtitle] = useState('');

  const customFields = workspace.customFields || [];
  const customSections = workspace.customSections || [];
  const submissions = records.filter((r) => r.recordType === 'custom_submission');

  const toggleAddon = async (addonId: BusinessAddonId) => {
    const active = workspace.enabledAddons || [];
    const next = active.includes(addonId)
      ? active.filter((a) => a !== addonId)
      : [...active, addonId];
    await onSaveWorkspace({ ...workspace, enabledAddons: next });
  };

  const handleAddField = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFieldLabel.trim()) return;
    const key =
      newFieldLabel
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+(.)/g, (_, c) => c.toUpperCase())
        .replace(/[^a-zA-Z0-9]/g, '') || `field${Date.now()}`;
    const item: CustomFieldDefinition = {
      id: `cf-${Date.now()}`,
      key,
      label: newFieldLabel.trim(),
      type: newFieldType,
      required: newFieldRequired,
      appliesTo: 'booking_form',
    };
    await onSaveWorkspace({ ...workspace, customFields: [...customFields, item] });
    setNewFieldLabel('');
    setNewFieldRequired(false);
  };

  const handleAddSection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newSecTitle.trim()) return;
    const sec: CustomBusinessSectionBlock = {
      id: `csec-${Date.now()}`,
      title: newSecTitle.trim(),
      subtitle: newSecSubtitle.trim(),
      layout: 'grid',
      items: [
        {
          id: `csi-${Date.now()}`,
          title: 'Featured Highlight',
          subtitle: 'Custom Block',
          meta: 'Active',
          description: newSecSubtitle.trim() || 'Tailored highlight item.',
        },
      ],
    };
    await onSaveWorkspace({ ...workspace, customSections: [...customSections, sec] });
    setNewSecTitle('');
    setNewSecSubtitle('');
  };

  return (
    <div className="space-y-6">
      {/* Add-on Modules Switchboard */}
      <div className="p-5 sm:p-6 rounded-2xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 space-y-4">
        <div className="flex items-center gap-2">
          <SlidersHorizontal className="w-4 h-4 text-blue-600 dark:text-blue-400" />
          <h3 className="text-sm font-bold text-slate-950 dark:text-white">
            Active Business Add-on Modules
          </h3>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {ADDON_DESCRIPTIONS.map((opt) => {
            const enabled = (workspace.enabledAddons || []).includes(opt.id);
            return (
              <label
                key={opt.id}
                className={`p-3.5 rounded-xl border cursor-pointer transition-colors flex items-start gap-3 ${
                  enabled
                    ? 'border-blue-600 bg-blue-50/40 dark:bg-blue-950/20'
                    : 'border-slate-200 dark:border-slate-800 hover:border-slate-300'
                }`}
              >
                <input
                  type="checkbox"
                  checked={enabled}
                  onChange={() => void toggleAddon(opt.id)}
                  className="mt-0.5 rounded border-slate-300 text-blue-600"
                />
                <div>
                  <span className="text-xs font-bold text-slate-900 dark:text-white block">
                    {opt.label}
                  </span>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400 block mt-0.5">
                    {opt.desc}
                  </span>
                </div>
              </label>
            );
          })}
        </div>
      </div>

      {/* Custom Fields & Sections */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="p-5 rounded-2xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 space-y-4">
          <h3 className="text-sm font-bold text-slate-950 dark:text-white">
            Custom Customer Form Fields ({customFields.length})
          </h3>
          <form onSubmit={handleAddField} className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <input
              type="text"
              required
              value={newFieldLabel}
              onChange={(e) => setNewFieldLabel(e.target.value)}
              placeholder="Field label (e.g. Serial No.)"
              className="sm:col-span-2 min-h-[38px] px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
            />
            <select
              value={newFieldType}
              onChange={(e) => setNewFieldType(e.target.value as CustomFieldDefinition['type'])}
              className="min-h-[38px] px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
            >
              <option value="text">Text</option>
              <option value="textarea">Textarea</option>
              <option value="number">Number</option>
              <option value="date">Date</option>
            </select>
            <label className="sm:col-span-2 flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={newFieldRequired}
                onChange={(e) => setNewFieldRequired(e.target.checked)}
                className="rounded border-slate-300 text-blue-600"
              />
              <span>Required field</span>
            </label>
            <button
              type="submit"
              className="min-h-[38px] px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold inline-flex items-center justify-center gap-1 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add Field</span>
            </button>
          </form>

          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {customFields.map((cf) => (
              <div key={cf.id} className="py-2.5 flex items-center justify-between text-xs">
                <div>
                  <span className="font-bold text-slate-900 dark:text-white">{cf.label}</span>
                  <span className="ml-2 text-slate-500 font-mono">
                    {cf.type} {cf.required ? '· required' : ''}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    void onSaveWorkspace({
                      ...workspace,
                      customFields: customFields.filter((x) => x.id !== cf.id),
                    })
                  }
                  className="p-1.5 text-slate-400 hover:text-rose-600 cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ))}
          </div>
        </div>

        <div className="p-5 rounded-2xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 space-y-4">
          <h3 className="text-sm font-bold text-slate-950 dark:text-white">
            Custom Website Sections ({customSections.length})
          </h3>
          <form onSubmit={handleAddSection} className="space-y-2">
            <input
              type="text"
              required
              value={newSecTitle}
              onChange={(e) => setNewSecTitle(e.target.value)}
              placeholder="Section heading"
              className="w-full min-h-[38px] px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
            />
            <div className="flex gap-2">
              <input
                type="text"
                value={newSecSubtitle}
                onChange={(e) => setNewSecSubtitle(e.target.value)}
                placeholder="Subtitle or highlight copy"
                className="flex-1 min-h-[38px] px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
              />
              <button
                type="submit"
                className="min-h-[38px] px-3.5 py-1.5 rounded-lg bg-slate-900 dark:bg-blue-600 text-white text-xs font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
              >
                <Save className="w-3.5 h-3.5" />
                <span>Add Block</span>
              </button>
            </div>
          </form>

          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {customSections.map((cs) => (
              <div key={cs.id} className="py-2.5 flex items-center justify-between text-xs">
                <div>
                  <p className="font-bold text-slate-900 dark:text-white">{cs.title}</p>
                  <p className="text-slate-500">{cs.subtitle}</p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    void onSaveWorkspace({
                      ...workspace,
                      customSections: customSections.filter((x) => x.id !== cs.id),
                    })
                  }
                  className="p-1.5 text-slate-400 hover:text-rose-600 cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Customer Submissions Inbox */}
      <div className="p-5 sm:p-6 rounded-2xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 space-y-4">
        <div className="flex items-center gap-2">
          <Inbox className="w-4 h-4 text-blue-600 dark:text-blue-400" />
          <h3 className="text-sm font-bold text-slate-950 dark:text-white">
            Custom Workflow &amp; Warranty Submissions ({submissions.length})
          </h3>
        </div>

        {submissions.length === 0 ? (
          <p className="text-xs text-slate-500 py-4 text-center">
            No custom form submissions received yet.
          </p>
        ) : (
          <div className="space-y-2.5">
            {submissions.map((sub) => (
              <div
                key={sub.id}
                className="p-4 rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
              >
                <div className="space-y-1">
                  <h4 className="font-bold text-slate-900 dark:text-white">
                    {sub.customerName || sub.title}
                  </h4>
                  <p className="font-mono text-slate-500">{sub.customerPhone}</p>
                  <div className="text-slate-600 dark:text-slate-300 space-x-3">
                    {Object.entries(sub.payload || {}).map(([k, v]) => (
                      <span key={k}>
                        <strong>{k}:</strong> {String(v)}
                      </span>
                    ))}
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <select
                    value={sub.status}
                    onChange={(e) => void onUpdateRecord({ id: sub.id, status: e.target.value })}
                    className="min-h-[34px] px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-semibold"
                  >
                    <option value="pending">New</option>
                    <option value="in_review">In Review</option>
                    <option value="approved">Approved</option>
                    <option value="completed">Completed</option>
                  </select>
                  <button
                    type="button"
                    onClick={() => void onDeleteRecord(sub.id)}
                    className="p-1.5 text-slate-400 hover:text-rose-600 cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
