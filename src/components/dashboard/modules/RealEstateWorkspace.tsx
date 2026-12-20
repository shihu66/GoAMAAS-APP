import React, { useState } from 'react';
import { PropertyListingItem, RealEstateAgentItem } from '../../../types';
import { WorkspaceModuleProps } from './RestaurantWorkspace';
import { Building2, CalendarCheck, Users, Plus, Trash2, Save } from 'lucide-react';

export const RealEstateWorkspace: React.FC<WorkspaceModuleProps> = ({
  workspace,
  section,
  records,
  onSaveWorkspace,
  onCreateRecord,
  onUpdateRecord,
  onDeleteRecord,
}) => {
  const [activeTab, setActiveTab] = useState<'properties' | 'visits' | 'agents'>(
    section === 'visits' ? 'visits' : 'properties'
  );
  const [listingFilter, setListingFilter] = useState<'all' | 'sale' | 'rent'>('all');

  const properties = workspace.properties || [];
  const agents = workspace.agents || [];
  const siteVisits = records.filter((r) => r.recordType === 'site_visit');

  const [newProp, setNewProp] = useState({
    title: '',
    listingType: 'sale' as 'sale' | 'rent',
    propertyType: 'apartment' as PropertyListingItem['propertyType'],
    price: 15000000,
    priceLabel: '৳1.50 Cr',
    location: '',
    areaSqft: 1650,
    bedrooms: 3,
    bathrooms: 3,
    description: '',
  });

  const [newVisit, setNewVisit] = useState({
    visitorName: '',
    visitorPhone: '',
    propertyId: properties[0]?.id || '',
    preferredDate: new Date(Date.now() + 86400000).toISOString().slice(0, 16),
    notes: '',
  });

  const [newAgent, setNewAgent] = useState({
    name: '',
    title: 'Property Advisor',
    specialty: '',
    publicContactLabel: 'Site Visits Sat–Thu',
  });

  const filteredProperties = properties.filter((p) =>
    listingFilter === 'all' ? true : p.listingType === listingFilter
  );

  const handleAddProperty = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newProp.title.trim()) return;
    const item: PropertyListingItem = {
      id: `prop-${Date.now()}`,
      title: newProp.title.trim(),
      listingType: newProp.listingType,
      propertyType: newProp.propertyType,
      price: Number(newProp.price) || 0,
      priceLabel: newProp.priceLabel.trim() || `৳${Number(newProp.price).toLocaleString()}`,
      location: newProp.location.trim() || 'Dhaka',
      areaSqft: Number(newProp.areaSqft) || 1200,
      bedrooms: Number(newProp.bedrooms) || 0,
      bathrooms: Number(newProp.bathrooms) || 1,
      description: newProp.description.trim(),
      agentId: agents[0]?.id,
      agentName: agents[0]?.name,
      status: 'available',
    };
    await onSaveWorkspace({ ...workspace, properties: [...properties, item] });
    setNewProp((s) => ({ ...s, title: '', location: '', description: '' }));
  };

  const handleScheduleVisit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newVisit.visitorName.trim() || !newVisit.visitorPhone.trim()) return;
    const prop = properties.find((p) => p.id === newVisit.propertyId);
    const ok = await onCreateRecord({
      recordType: 'site_visit',
      title: `Visit: ${prop?.title || 'Property'} · ${newVisit.visitorName.trim()}`,
      status: 'scheduled',
      customerName: newVisit.visitorName.trim(),
      customerPhone: newVisit.visitorPhone.trim(),
      scheduledAt: newVisit.preferredDate,
      paymentStatus: 'not_required',
      payload: {
        propertyId: prop?.id,
        propertyTitle: prop?.title,
        location: prop?.location,
        notes: newVisit.notes.trim(),
      },
    });
    if (ok) {
      setNewVisit((s) => ({ ...s, visitorName: '', visitorPhone: '', notes: '' }));
    }
  };

  const handleAddAgent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newAgent.name.trim()) return;
    const agent: RealEstateAgentItem = {
      id: `agent-${Date.now()}`,
      name: newAgent.name.trim(),
      title: newAgent.title.trim() || 'Property Advisor',
      specialty: newAgent.specialty.trim(),
      publicContactLabel: newAgent.publicContactLabel.trim(),
      activeListingsCount: 0,
    };
    await onSaveWorkspace({ ...workspace, agents: [...agents, agent] });
    setNewAgent((s) => ({ ...s, name: '', specialty: '' }));
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-4">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setActiveTab('properties')}
            className={`min-h-[38px] px-4 py-2 rounded-xl text-xs font-semibold inline-flex items-center gap-2 cursor-pointer whitespace-nowrap ${
              activeTab === 'properties'
                ? 'bg-blue-600 text-white'
                : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
            }`}
          >
            <Building2 className="w-4 h-4" />
            <span>Properties ({properties.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('visits')}
            className={`min-h-[38px] px-4 py-2 rounded-xl text-xs font-semibold inline-flex items-center gap-2 cursor-pointer whitespace-nowrap ${
              activeTab === 'visits'
                ? 'bg-blue-600 text-white'
                : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
            }`}
          >
            <CalendarCheck className="w-4 h-4" />
            <span>Site Visits ({siteVisits.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('agents')}
            className={`min-h-[38px] px-4 py-2 rounded-xl text-xs font-semibold inline-flex items-center gap-2 cursor-pointer whitespace-nowrap ${
              activeTab === 'agents'
                ? 'bg-blue-600 text-white'
                : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
            }`}
          >
            <Users className="w-4 h-4" />
            <span>Agents ({agents.length})</span>
          </button>
        </div>

        {activeTab === 'properties' && (
          <div className="flex items-center gap-1.5 text-xs">
            {(['all', 'sale', 'rent'] as const).map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => setListingFilter(f)}
                className={`px-3 py-1.5 rounded-lg capitalize font-semibold cursor-pointer ${
                  listingFilter === f
                    ? 'bg-slate-900 dark:bg-blue-600 text-white'
                    : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
                }`}
              >
                {f}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* PROPERTIES LISTINGS CRUD */}
      {activeTab === 'properties' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <form
            onSubmit={handleAddProperty}
            className="lg:col-span-4 p-5 rounded-2xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 space-y-3 h-fit"
          >
            <h3 className="text-sm font-bold text-slate-950 dark:text-white">Add Property Listing</h3>
            <input
              type="text"
              required
              value={newProp.title}
              onChange={(e) => setNewProp((s) => ({ ...s, title: e.target.value }))}
              placeholder="Listing title"
              className="w-full min-h-[40px] px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
            />
            <div className="grid grid-cols-2 gap-2">
              <select
                value={newProp.listingType}
                onChange={(e) =>
                  setNewProp((s) => ({ ...s, listingType: e.target.value as 'sale' | 'rent' }))
                }
                className="min-h-[40px] px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
              >
                <option value="sale">For Sale</option>
                <option value="rent">For Rent</option>
              </select>
              <select
                value={newProp.propertyType}
                onChange={(e) =>
                  setNewProp((s) => ({
                    ...s,
                    propertyType: e.target.value as PropertyListingItem['propertyType'],
                  }))
                }
                className="min-h-[40px] px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
              >
                <option value="apartment">Apartment</option>
                <option value="commercial">Commercial</option>
                <option value="villa">Villa</option>
                <option value="duplex">Duplex</option>
                <option value="land">Land / Plot</option>
              </select>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <input
                type="text"
                value={newProp.priceLabel}
                onChange={(e) => setNewProp((s) => ({ ...s, priceLabel: e.target.value }))}
                placeholder="Display price (৳1.8 Cr)"
                className="min-h-[40px] px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
              />
              <input
                type="text"
                value={newProp.location}
                onChange={(e) => setNewProp((s) => ({ ...s, location: e.target.value }))}
                placeholder="Area / Neighborhood"
                className="min-h-[40px] px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
              />
            </div>
            <div className="grid grid-cols-3 gap-2">
              <input
                type="number"
                value={newProp.areaSqft}
                onChange={(e) => setNewProp((s) => ({ ...s, areaSqft: Number(e.target.value) || 0 }))}
                placeholder="Sq Ft"
                className="min-h-[38px] px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-mono"
              />
              <input
                type="number"
                value={newProp.bedrooms}
                onChange={(e) => setNewProp((s) => ({ ...s, bedrooms: Number(e.target.value) || 0 }))}
                placeholder="Beds"
                className="min-h-[38px] px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-mono"
              />
              <input
                type="number"
                value={newProp.bathrooms}
                onChange={(e) =>
                  setNewProp((s) => ({ ...s, bathrooms: Number(e.target.value) || 0 }))
                }
                placeholder="Baths"
                className="min-h-[38px] px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-mono"
              />
            </div>
            <button
              type="submit"
              className="w-full min-h-[42px] rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Save className="w-4 h-4" />
              <span>Publish Listing</span>
            </button>
          </form>

          <div className="lg:col-span-8 space-y-3">
            {filteredProperties.map((prop) => (
              <div
                key={prop.id}
                className="p-4 rounded-2xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="space-y-1">
                  <div className="text-[11px] font-semibold text-blue-600 dark:text-blue-400">
                    {prop.listingType === 'sale' ? 'For Sale' : 'For Rent'} · {prop.propertyType} ·{' '}
                    {prop.location}
                  </div>
                  <h4 className="text-sm font-bold text-slate-950 dark:text-white">{prop.title}</h4>
                  <p className="text-xs text-slate-500 font-mono tabular-nums">
                    {prop.areaSqft ? `${prop.areaSqft} sq ft · ` : ''}
                    {prop.bedrooms || 0} Bed · {prop.bathrooms || 0} Bath
                  </p>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <span className="text-sm font-mono font-bold tabular-nums text-slate-900 dark:text-white">
                    {prop.priceLabel}
                  </span>
                  <select
                    value={prop.status}
                    onChange={(e) =>
                      void onSaveWorkspace({
                        ...workspace,
                        properties: properties.map((x) =>
                          x.id === prop.id
                            ? { ...x, status: e.target.value as PropertyListingItem['status'] }
                            : x
                        ),
                      })
                    }
                    className="min-h-[34px] px-2 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-semibold"
                  >
                    <option value="available">Available</option>
                    <option value="reserved">Reserved</option>
                    <option value="sold">Sold</option>
                    <option value="rented">Rented</option>
                  </select>
                  <button
                    type="button"
                    onClick={() =>
                      void onSaveWorkspace({
                        ...workspace,
                        properties: properties.filter((x) => x.id !== prop.id),
                      })
                    }
                    className="p-1.5 text-slate-400 hover:text-rose-600 cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* SITE VISITS PIPELINE */}
      {activeTab === 'visits' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <form
            onSubmit={handleScheduleVisit}
            className="lg:col-span-4 p-5 rounded-2xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 space-y-3 h-fit"
          >
            <h3 className="text-sm font-bold text-slate-950 dark:text-white">Schedule Site Visit</h3>
            <input
              type="text"
              required
              value={newVisit.visitorName}
              onChange={(e) => setNewVisit((s) => ({ ...s, visitorName: e.target.value }))}
              placeholder="Client name"
              className="w-full min-h-[40px] px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
            />
            <input
              type="tel"
              required
              value={newVisit.visitorPhone}
              onChange={(e) => setNewVisit((s) => ({ ...s, visitorPhone: e.target.value }))}
              placeholder="Phone number"
              className="w-full min-h-[40px] px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-mono"
            />
            <select
              value={newVisit.propertyId}
              onChange={(e) => setNewVisit((s) => ({ ...s, propertyId: e.target.value }))}
              className="w-full min-h-[40px] px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
            >
              {properties.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title}
                </option>
              ))}
            </select>
            <input
              type="datetime-local"
              value={newVisit.preferredDate}
              onChange={(e) => setNewVisit((s) => ({ ...s, preferredDate: e.target.value }))}
              className="w-full min-h-[40px] px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
            />
            <button
              type="submit"
              className="w-full min-h-[42px] rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Book Site Visit</span>
            </button>
          </form>

          <div className="lg:col-span-8 space-y-3">
            {siteVisits.length === 0 ? (
              <div className="p-8 rounded-2xl border border-dashed border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] text-center text-xs text-slate-500">
                No site visits requested yet.
              </div>
            ) : (
              siteVisits.map((v) => (
                <div
                  key={v.id}
                  className="p-4 rounded-2xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="space-y-1">
                    <span className="text-[11px] font-semibold text-blue-600 dark:text-blue-400">
                      {v.payload?.propertyTitle || 'Property Inquiry'}
                    </span>
                    <h4 className="text-sm font-bold text-slate-950 dark:text-white">
                      {v.customerName}
                    </h4>
                    <p className="text-xs font-mono text-slate-500">
                      {v.customerPhone} · {v.scheduledAt ? new Date(v.scheduledAt).toLocaleString() : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <select
                      value={v.status}
                      onChange={(e) => void onUpdateRecord({ id: v.id, status: e.target.value })}
                      className="min-h-[34px] px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-semibold"
                    >
                      <option value="pending">New Inquiry</option>
                      <option value="scheduled">Visit Scheduled</option>
                      <option value="visited">Visited</option>
                      <option value="negotiating">Negotiating</option>
                      <option value="closed">Closed</option>
                    </select>
                    <button
                      type="button"
                      onClick={() => void onDeleteRecord(v.id)}
                      className="p-1.5 text-slate-400 hover:text-rose-600 cursor-pointer"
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

      {/* AGENTS ROSTER */}
      {activeTab === 'agents' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <form
            onSubmit={handleAddAgent}
            className="lg:col-span-4 p-5 rounded-2xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 space-y-3 h-fit"
          >
            <h3 className="text-sm font-bold text-slate-950 dark:text-white">Add Property Agent</h3>
            <input
              type="text"
              required
              value={newAgent.name}
              onChange={(e) => setNewAgent((s) => ({ ...s, name: e.target.value }))}
              placeholder="Agent full name"
              className="w-full min-h-[40px] px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
            />
            <input
              type="text"
              value={newAgent.title}
              onChange={(e) => setNewAgent((s) => ({ ...s, title: e.target.value }))}
              placeholder="Title"
              className="w-full min-h-[40px] px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
            />
            <input
              type="text"
              value={newAgent.specialty}
              onChange={(e) => setNewAgent((s) => ({ ...s, specialty: e.target.value }))}
              placeholder="Areas covered (e.g. Banani & Gulshan)"
              className="w-full min-h-[40px] px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
            />
            <button
              type="submit"
              className="w-full min-h-[42px] rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold cursor-pointer"
            >
              Add Agent
            </button>
          </form>

          <div className="lg:col-span-8 space-y-3">
            {agents.map((ag) => (
              <div
                key={ag.id}
                className="p-4 rounded-2xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3"
              >
                <div>
                  <h4 className="text-sm font-bold text-slate-950 dark:text-white">{ag.name}</h4>
                  <p className="text-xs text-slate-500">
                    {ag.title} · {ag.specialty || 'All Locations'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    void onSaveWorkspace({
                      ...workspace,
                      agents: agents.filter((x) => x.id !== ag.id),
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
      )}
    </div>
  );
};
