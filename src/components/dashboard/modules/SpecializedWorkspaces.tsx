import React, { useState } from 'react';
import {
  BusinessOperationalRecord,
  BusinessRecordKind,
  DigitalProductItem,
  EventItem,
  GymMembershipPlanItem,
  LogisticsShipmentItem,
  NonProfitCampaignItem,
  PublicBusinessWorkspaceConfig,
} from '../../../types';
import { WorkspaceModuleProps } from './RestaurantWorkspace';
import {
  Calendar,
  Download,
  Truck,
  HeartHandshake,
  Dumbbell,
  Plus,
  Trash2,
  CheckCircle2,
  Clock,
  Package,
  ShieldCheck,
  Loader2,
  MapPin,
} from 'lucide-react';

export const SpecializedWorkspaces: React.FC<WorkspaceModuleProps & { niche: string }> = ({
  niche,
  workspace,
  records,
  onSaveWorkspace,
  onCreateRecord,
  onUpdateRecord,
  onDeleteRecord,
}) => {
  const [saving, setSaving] = useState(false);

  // States for different niches
  const [events, setEvents] = useState<EventItem[]>(workspace.events || []);
  const [digitalProducts, setDigitalProducts] = useState<DigitalProductItem[]>(workspace.digitalProducts || []);
  const [shipments, setShipments] = useState<LogisticsShipmentItem[]>(workspace.shipments || []);
  const [campaigns, setCampaigns] = useState<NonProfitCampaignItem[]>(workspace.campaigns || []);
  const [membershipPlans, setMembershipPlans] = useState<GymMembershipPlanItem[]>(workspace.membershipPlans || []);

  // Form states
  const [newEvent, setNewEvent] = useState({ title: '', category: 'Conference', eventDate: new Date().toISOString().slice(0, 10), location: 'Main Auditorium', ticketPrice: 50, capacity: 200, description: '' });
  const [newDigi, setNewDigi] = useState({ title: '', category: 'E-Book / PDF', price: 19, downloadUrl: '', fileSize: '14 MB' });
  const [newShip, setNewShip] = useState({ trackingNumber: 'TRK-' + Math.floor(100000 + Math.random() * 900000), recipientName: '', destination: '', serviceType: 'Express Air', courierName: 'Global Logistics' });
  const [newCamp, setNewCamp] = useState({ title: '', category: 'Community Relief', targetAmount: 10000, description: '' });
  const [newPlan, setNewPlan] = useState({ name: 'Annual VIP Pass', durationMonths: 12, price: 499, features: ['Unlimited Facility Access', 'Personal Training', 'Locker Included'] });

  const persistWorkspace = async (updates: Partial<PublicBusinessWorkspaceConfig>) => {
    setSaving(true);
    try {
      await onSaveWorkspace({
        ...workspace,
        ...updates,
      });
    } finally {
      setSaving(false);
    }
  };

  // --- EVENTS ---
  if (niche === 'events') {
    const handleAddEvent = async (e: React.FormEvent) => {
      e.preventDefault();
      if (!newEvent.title.trim()) return;
      const item: EventItem = {
        id: 'ev_' + Math.random().toString(36).substring(2, 9),
        title: newEvent.title,
        category: newEvent.category,
        eventDate: newEvent.eventDate,
        location: newEvent.location,
        ticketPrice: Number(newEvent.ticketPrice) || 0,
        capacity: Number(newEvent.capacity) || 100,
        registeredCount: 0,
        description: newEvent.description,
        available: true,
      };
      const updated = [...events, item];
      setEvents(updated);
      setNewEvent({ title: '', category: 'Conference', eventDate: new Date().toISOString().slice(0, 10), location: 'Main Auditorium', ticketPrice: 50, capacity: 200, description: '' });
      await persistWorkspace({ events: updated });
    };

    return (
      <div className="space-y-6">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-bold text-slate-950 dark:text-white flex items-center gap-2">
            <Calendar className="w-4 h-4 text-blue-600" />
            <span>Events &amp; Ticket Management</span>
          </h2>
          {saving && (
            <span className="inline-flex items-center gap-1.5 text-xs text-blue-600 dark:text-blue-400 font-medium">
              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" strokeWidth={1.75} />
              Saving…
            </span>
          )}
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 space-y-3">
            {events.length === 0 ? (
              <div className="ui-card p-8 rounded-2xl text-center">
                <Calendar className="w-8 h-8 text-slate-400 mx-auto mb-2.5" strokeWidth={1.5} aria-hidden="true" />
                <p className="text-xs text-slate-500 dark:text-slate-400">No events created yet. Add your first event on the right.</p>
              </div>
            ) : (
              events.map((ev) => (
                <div key={ev.id} className="ui-card ui-card-interactive p-4 rounded-2xl flex items-center justify-between gap-4">
                  <div className="min-w-0">
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-white truncate">{ev.title}</h3>
                    <p className="text-xs text-blue-600 dark:text-blue-400 font-medium mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <span>{ev.category}</span>
                      <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                      <span className="inline-flex items-center gap-1 tabular-nums">
                        <Calendar className="w-3 h-3 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                        {ev.eventDate}
                      </span>
                      <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                      <span className="inline-flex items-center gap-1">
                        <MapPin className="w-3 h-3 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                        {ev.location}
                      </span>
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 tabular-nums">Ticket: ৳{Number(ev.ticketPrice || 0).toLocaleString()} · Capacity: {ev.registeredCount}/{ev.capacity} registered</p>
                  </div>
                  <button
                    type="button"
                    aria-label={`Delete ${ev.title}`}
                    onClick={async () => {
                      const updated = events.filter((x) => x.id !== ev.id);
                      setEvents(updated);
                      await persistWorkspace({ events: updated });
                    }}
                    className="ui-press p-2 rounded-xl text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer shrink-0"
                  >
                    <Trash2 className="w-4 h-4" strokeWidth={1.75} />
                  </button>
                </div>
              ))
            )}
          </div>
          <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4 shadow-sm h-fit">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-950 dark:text-white">Create Event</h3>
            <form onSubmit={handleAddEvent} className="space-y-3">
              <input
                type="text"
                required
                placeholder="Global Tech Summit 2026"
                value={newEvent.title}
                onChange={(e) => setNewEvent({ ...newEvent, title: e.target.value })}
                className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white"
              />
              <input
                type="date"
                required
                value={newEvent.eventDate}
                onChange={(e) => setNewEvent({ ...newEvent, eventDate: e.target.value })}
                className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white"
              />
              <input
                type="text"
                placeholder="Location / Venue"
                value={newEvent.location}
                onChange={(e) => setNewEvent({ ...newEvent, location: e.target.value })}
                className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white"
              />
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="number"
                  min={0}
                  placeholder="Price (৳ BDT)"
                  value={newEvent.ticketPrice}
                  onChange={(e) => setNewEvent({ ...newEvent, ticketPrice: Math.max(0, Number(e.target.value) || 0) })}
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white"
                />
                <input
                  type="number"
                  min={1}
                  placeholder="Capacity"
                  value={newEvent.capacity}
                  onChange={(e) => setNewEvent({ ...newEvent, capacity: Math.max(1, Number(e.target.value) || 1) })}
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white"
                />
              </div>
              <button type="submit" className="w-full py-2.5 rounded-xl bg-blue-600 text-white text-xs font-semibold shadow-sm hover:bg-blue-500">
                Publish Event
              </button>
            </form>
          </div>
        </div>
      </div>
    );
  }

  // --- DIGITAL PRODUCTS ---
  if (niche === 'digital') {
    const handleAddDigi = async (e: React.FormEvent) => {
      e.preventDefault();
      if (!newDigi.title.trim()) return;
      const trimmedUrl = newDigi.downloadUrl.trim();
      if (!trimmedUrl || !/^https?:\/\//i.test(trimmedUrl)) return;
      const item: DigitalProductItem = {
        id: 'dig_' + Math.random().toString(36).substring(2, 9),
        title: newDigi.title.trim(),
        category: newDigi.category,
        price: Math.max(0, Number(newDigi.price) || 0),
        downloadUrl: trimmedUrl,
        fileSize: newDigi.fileSize,
        salesCount: 0,
        available: true,
      };
      const updated = [...digitalProducts, item];
      setDigitalProducts(updated);
      setNewDigi({ title: '', category: 'E-Book / PDF', price: 19, downloadUrl: '', fileSize: '14 MB' });
      await persistWorkspace({ digitalProducts: updated });
    };

    return (
      <div className="space-y-6">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-bold text-slate-950 dark:text-white flex items-center gap-2">
            <Download className="w-4 h-4 text-blue-600" />
            <span>Digital Products &amp; Secure Downloads</span>
          </h2>
          {saving && (
            <span className="inline-flex items-center gap-1.5 text-xs text-blue-600 dark:text-blue-400 font-medium">
              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" strokeWidth={1.75} />
              Saving…
            </span>
          )}
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 space-y-3">
            {digitalProducts.length === 0 ? (
              <div className="ui-card p-8 text-center">
                <Download className="w-8 h-8 text-slate-400 mx-auto mb-2.5" strokeWidth={1.5} />
                <p className="text-xs text-slate-500 dark:text-slate-400">No digital products added. Create your first downloadable asset on the right.</p>
              </div>
            ) : (
              digitalProducts.map((dig) => (
                <div key={dig.id} className="ui-card ui-card-interactive p-4 flex items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white">{dig.title}</h3>
                    <p className="text-xs text-blue-600 dark:text-blue-400 font-medium">{dig.category} • Size: {dig.fileSize || 'N/A'}</p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 tabular-nums">Price: ৳{Number(dig.price || 0).toLocaleString()} • Sales: {dig.salesCount}</p>
                  </div>
                  <button
                    type="button"
                    aria-label={`Delete ${dig.title}`}
                    onClick={async () => {
                      const updated = digitalProducts.filter((x) => x.id !== dig.id);
                      setDigitalProducts(updated);
                      await persistWorkspace({ digitalProducts: updated });
                    }}
                    className="p-2 rounded-xl text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:text-rose-400 dark:hover:bg-rose-950/30 transition-colors ui-press cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" strokeWidth={1.75} />
                  </button>
                </div>
              ))
            )}
          </div>
          <div className="ui-card p-5 space-y-4 h-fit">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-950 dark:text-white">Add Digital Asset</h3>
            <form onSubmit={handleAddDigi} className="space-y-3">
              <input
                type="text"
                required
                placeholder="UI Design System Kit v2"
                value={newDigi.title}
                onChange={(e) => setNewDigi({ ...newDigi, title: e.target.value })}
                className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white"
              />
              <input
                type="number"
                min={0}
                placeholder="Price (৳ BDT)"
                value={newDigi.price}
                onChange={(e) => setNewDigi({ ...newDigi, price: Math.max(0, Number(e.target.value) || 0) })}
                className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white"
              />
              <input
                type="url"
                required
                placeholder="https://cdn.yourstore.com/assets/guide.pdf"
                value={newDigi.downloadUrl}
                onChange={(e) => setNewDigi({ ...newDigi, downloadUrl: e.target.value })}
                className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white"
              />
              <button type="submit" className="w-full py-2.5 rounded-xl bg-blue-600 text-white text-xs font-semibold shadow-sm hover:bg-blue-500 transition-colors ui-press cursor-pointer">
                Save Digital Product
              </button>
            </form>
          </div>
        </div>
      </div>
    );
  }

  // --- LOGISTICS ---
  if (niche === 'logistics') {
    const handleAddShipment = async (e: React.FormEvent) => {
      e.preventDefault();
      const trimmedRecipient = newShip.recipientName.trim();
      const trimmedDestination = newShip.destination.trim();
      if (!trimmedRecipient || !trimmedDestination) return;
      const item: LogisticsShipmentItem = {
        id: 'shp_' + Math.random().toString(36).substring(2, 9),
        trackingNumber: newShip.trackingNumber,
        recipientName: trimmedRecipient,
        destination: trimmedDestination,
        serviceType: newShip.serviceType,
        status: 'dispatched',
        courierName: newShip.courierName,
        estimatedDelivery: new Date(Date.now() + 172800000).toISOString().slice(0, 10),
      };
      const updated = [...shipments, item];
      setShipments(updated);
      setNewShip({ trackingNumber: 'TRK-' + Math.floor(100000 + Math.random() * 900000), recipientName: '', destination: '', serviceType: 'Express Air', courierName: 'Global Logistics' });
      await persistWorkspace({ shipments: updated });
    };

    return (
      <div className="space-y-6">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-bold text-slate-950 dark:text-white flex items-center gap-2">
            <Truck className="w-4 h-4 text-blue-600" />
            <span>Shipment &amp; Logistics Tracking</span>
          </h2>
          {saving && (
            <span className="inline-flex items-center gap-1.5 text-xs text-blue-600 dark:text-blue-400 font-medium">
              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" strokeWidth={1.75} />
              Saving…
            </span>
          )}
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 space-y-3">
            {shipments.length === 0 ? (
              <div className="ui-card p-8 text-center">
                <Truck className="w-8 h-8 text-slate-400 mx-auto mb-2.5" strokeWidth={1.5} />
                <p className="text-xs text-slate-500 dark:text-slate-400">No shipments registered. Create a tracking entry on the right.</p>
              </div>
            ) : (
              shipments.map((shp) => (
                <div key={shp.id} className="ui-card ui-card-interactive p-4 flex items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white tabular-nums">{shp.trackingNumber} — {shp.recipientName}</h3>
                    <p className="text-xs text-blue-600 dark:text-blue-400 font-medium">Destination: {shp.destination} • Status: <span className="uppercase text-emerald-600 dark:text-emerald-400 font-bold">{shp.status}</span></p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 tabular-nums">Courier: {shp.courierName} • ETA: {shp.estimatedDelivery}</p>
                  </div>
                  <button
                    type="button"
                    aria-label={`Delete shipment ${shp.trackingNumber}`}
                    onClick={async () => {
                      const updated = shipments.filter((x) => x.id !== shp.id);
                      setShipments(updated);
                      await persistWorkspace({ shipments: updated });
                    }}
                    className="p-2 rounded-xl text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:text-rose-400 dark:hover:bg-rose-950/30 transition-colors ui-press cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" strokeWidth={1.75} />
                  </button>
                </div>
              ))
            )}
          </div>
          <div className="ui-card p-5 space-y-4 h-fit">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-950 dark:text-white">Create Shipment</h3>
            <form onSubmit={handleAddShipment} className="space-y-3">
              <input
                type="text"
                required
                placeholder="Recipient Name"
                value={newShip.recipientName}
                onChange={(e) => setNewShip({ ...newShip, recipientName: e.target.value })}
                className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white"
              />
              <input
                type="text"
                required
                placeholder="Destination Address / City"
                value={newShip.destination}
                onChange={(e) => setNewShip({ ...newShip, destination: e.target.value })}
                className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white"
              />
              <button type="submit" className="w-full py-2.5 rounded-xl bg-blue-600 text-white text-xs font-semibold shadow-sm hover:bg-blue-500 transition-colors ui-press cursor-pointer">
                Dispatch Shipment
              </button>
            </form>
          </div>
        </div>
      </div>
    );
  }

  // --- NON-PROFIT ---
  if (niche === 'non_profit') {
    const handleAddCamp = async (e: React.FormEvent) => {
      e.preventDefault();
      if (!newCamp.title.trim()) return;
      const item: NonProfitCampaignItem = {
        id: 'cmp_' + Math.random().toString(36).substring(2, 9),
        title: newCamp.title.trim(),
        category: newCamp.category,
        targetAmount: Number(newCamp.targetAmount) || 5000,
        raisedAmount: 0,
        donorCount: 0,
        description: newCamp.description,
        active: true,
      };
      const updated = [...campaigns, item];
      setCampaigns(updated);
      setNewCamp({ title: '', category: 'Community Relief', targetAmount: 10000, description: '' });
      await persistWorkspace({ campaigns: updated });
    };

    return (
      <div className="space-y-6">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-bold text-slate-950 dark:text-white flex items-center gap-2">
            <HeartHandshake className="w-4 h-4 text-blue-600" />
            <span>Non-Profit Campaigns &amp; Donations</span>
          </h2>
          {saving && (
            <span className="inline-flex items-center gap-1.5 text-xs text-blue-600 dark:text-blue-400 font-medium">
              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" strokeWidth={1.75} />
              Saving…
            </span>
          )}
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 space-y-3">
            {campaigns.length === 0 ? (
              <div className="ui-card p-8 text-center">
                <HeartHandshake className="w-8 h-8 text-slate-400 mx-auto mb-2.5" strokeWidth={1.5} />
                <p className="text-xs text-slate-500 dark:text-slate-400">No campaigns created. Start a fundraising cause on the right.</p>
              </div>
            ) : (
              campaigns.map((cmp) => (
                <div key={cmp.id} className="ui-card ui-card-interactive p-4 flex items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white">{cmp.title}</h3>
                    <p className="text-xs text-blue-600 dark:text-blue-400 font-medium">{cmp.category}</p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 tabular-nums">Raised: ৳{Number(cmp.raisedAmount || 0).toLocaleString()} / ৳{Number(cmp.targetAmount || 0).toLocaleString()} ({cmp.donorCount} donors)</p>
                  </div>
                  <button
                    type="button"
                    aria-label={`Delete ${cmp.title}`}
                    onClick={async () => {
                      const updated = campaigns.filter((x) => x.id !== cmp.id);
                      setCampaigns(updated);
                      await persistWorkspace({ campaigns: updated });
                    }}
                    className="p-2 rounded-xl text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:text-rose-400 dark:hover:bg-rose-950/30 transition-colors ui-press cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" strokeWidth={1.75} />
                  </button>
                </div>
              ))
            )}
          </div>
          <div className="ui-card p-5 space-y-4 h-fit">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-950 dark:text-white">Create Campaign</h3>
            <form onSubmit={handleAddCamp} className="space-y-3">
              <input
                type="text"
                required
                placeholder="Winter Relief Fund 2026"
                value={newCamp.title}
                onChange={(e) => setNewCamp({ ...newCamp, title: e.target.value })}
                className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white"
              />
              <input
                type="number"
                min={0}
                placeholder="Target Amount (৳ BDT)"
                value={newCamp.targetAmount}
                onChange={(e) => setNewCamp({ ...newCamp, targetAmount: Math.max(0, Number(e.target.value) || 0) })}
                className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white"
              />
              <button type="submit" className="w-full py-2.5 rounded-xl bg-blue-600 text-white text-xs font-semibold shadow-sm hover:bg-blue-500 transition-colors ui-press cursor-pointer">
                Launch Campaign
              </button>
            </form>
          </div>
        </div>
      </div>
    );
  }

  // --- FITNESS / GYM ---
  if (niche === 'gym' || niche === 'salon') {
    const handleAddPlan = async (e: React.FormEvent) => {
      e.preventDefault();
      if (!newPlan.name.trim()) return;
      const item: GymMembershipPlanItem = {
        id: 'pln_' + Math.random().toString(36).substring(2, 9),
        name: newPlan.name.trim(),
        durationMonths: Math.max(1, Number(newPlan.durationMonths) || 1),
        price: Math.max(0, Number(newPlan.price) || 0),
        features: newPlan.features,
      };
      const updated = [...membershipPlans, item];
      setMembershipPlans(updated);
      setNewPlan({ name: 'Annual VIP Pass', durationMonths: 12, price: 499, features: ['Unlimited Access'] });
      await persistWorkspace({ membershipPlans: updated });
    };

    return (
      <div className="space-y-6">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-bold text-slate-950 dark:text-white flex items-center gap-2">
            <Dumbbell className="w-4 h-4 text-blue-600" />
            <span>Membership Plans &amp; Facility Access</span>
          </h2>
          {saving && (
            <span className="inline-flex items-center gap-1.5 text-xs text-blue-600 dark:text-blue-400 font-medium">
              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" strokeWidth={1.75} />
              Saving…
            </span>
          )}
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 space-y-3">
            {membershipPlans.length === 0 ? (
              <div className="ui-card p-8 text-center">
                <Dumbbell className="w-8 h-8 text-slate-400 mx-auto mb-2.5" strokeWidth={1.5} />
                <p className="text-xs text-slate-500 dark:text-slate-400">No membership plans configured. Add your first plan on the right.</p>
              </div>
            ) : (
              membershipPlans.map((pln) => (
                <div key={pln.id} className="ui-card ui-card-interactive p-4 flex items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white">{pln.name}</h3>
                    <p className="text-xs text-blue-600 dark:text-blue-400 font-medium tabular-nums">Duration: {pln.durationMonths} Months • Price: ৳{Number(pln.price || 0).toLocaleString()}</p>
                  </div>
                  <button
                    type="button"
                    aria-label={`Delete ${pln.name}`}
                    onClick={async () => {
                      const updated = membershipPlans.filter((x) => x.id !== pln.id);
                      setMembershipPlans(updated);
                      await persistWorkspace({ membershipPlans: updated });
                    }}
                    className="p-2 rounded-xl text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:text-rose-400 dark:hover:bg-rose-950/30 transition-colors ui-press cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" strokeWidth={1.75} />
                  </button>
                </div>
              ))
            )}
          </div>
          <div className="ui-card p-5 space-y-4 h-fit">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-950 dark:text-white">Add Membership Plan</h3>
            <form onSubmit={handleAddPlan} className="space-y-3">
              <input
                type="text"
                required
                placeholder="Gold Membership"
                value={newPlan.name}
                onChange={(e) => setNewPlan({ ...newPlan, name: e.target.value })}
                className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white"
              />
              <input
                type="number"
                min={0}
                placeholder="Price (৳ BDT)"
                value={newPlan.price}
                onChange={(e) => setNewPlan({ ...newPlan, price: Math.max(0, Number(e.target.value) || 0) })}
                className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white"
              />
              <button type="submit" className="w-full py-2.5 rounded-xl bg-blue-600 text-white text-xs font-semibold shadow-sm hover:bg-blue-500 transition-colors ui-press cursor-pointer">
                Save Plan
              </button>
            </form>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="p-8 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-center space-y-3">
      <Package className="w-10 h-10 text-blue-600 mx-auto" />
      <h3 className="text-sm font-bold text-slate-900 dark:text-white">Specialized Industry Workspace</h3>
      <p className="text-xs text-slate-500">Configure your industry modules and product catalog in the website control center.</p>
    </div>
  );
};
