import React, { useState } from 'react';
import { HotelRoomItem } from '../../../types';
import { WorkspaceModuleProps } from './RestaurantWorkspace';
import { BedDouble, CalendarCheck, Plus, Trash2, Save } from 'lucide-react';

export const HospitalityWorkspace: React.FC<WorkspaceModuleProps> = ({
  workspace,
  section,
  records,
  onSaveWorkspace,
  onCreateRecord,
  onUpdateRecord,
  onDeleteRecord,
}) => {
  const [activeTab, setActiveTab] = useState<'bookings' | 'rooms'>(
    section === 'rooms' ? 'rooms' : 'bookings'
  );

  const rooms = workspace.hotelRooms || [];
  const bookings = records.filter((r) => r.recordType === 'hotel_reservation');

  const [newBooking, setNewBooking] = useState({
    guestName: '',
    guestPhone: '',
    roomId: rooms[0]?.id || '',
    checkInDate: new Date().toISOString().slice(0, 10),
    checkOutDate: new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10),
    guestsCount: 2,
  });

  const [newRoom, setNewRoom] = useState({
    name: '',
    roomType: 'Deluxe Room',
    nightlyRate: 5800,
    maxGuests: 2,
    bedConfig: '1 King Bed',
    totalUnits: 5,
    amenities: 'Breakfast Included, High-Speed Wi-Fi, AC',
  });

  const calcNights = (inDate: string, outDate: string): number => {
    const start = new Date(inDate).getTime();
    const end = new Date(outDate).getTime();
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return 1;
    return Math.max(1, Math.round((end - start) / 86400000));
  };

  const handleCreateReservation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newBooking.guestName.trim() || !newBooking.guestPhone.trim()) return;
    const room = rooms.find((r) => r.id === newBooking.roomId);
    const nights = calcNights(newBooking.checkInDate, newBooking.checkOutDate);
    const total = (room?.nightlyRate || 0) * nights;

    const ok = await onCreateRecord({
      recordType: 'hotel_reservation',
      title: `${room?.name || 'Suite'} (${nights} nights) · ${newBooking.guestName.trim()}`,
      status: 'confirmed',
      customerName: newBooking.guestName.trim(),
      customerPhone: newBooking.guestPhone.trim(),
      scheduledAt: newBooking.checkInDate,
      amount: total,
      paymentStatus: 'pending',
      payload: {
        roomId: room?.id,
        roomName: room?.name,
        checkInDate: newBooking.checkInDate,
        checkOutDate: newBooking.checkOutDate,
        nights,
        guestsCount: Number(newBooking.guestsCount) || 2,
      },
    });
    if (ok) {
      setNewBooking((s) => ({ ...s, guestName: '', guestPhone: '' }));
    }
  };

  const handleAddRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newRoom.name.trim()) return;
    const item: HotelRoomItem = {
      id: `room-${Date.now()}`,
      name: newRoom.name.trim(),
      roomType: newRoom.roomType.trim() || 'Standard',
      nightlyRate: Number(newRoom.nightlyRate) || 0,
      maxGuests: Number(newRoom.maxGuests) || 2,
      bedConfig: newRoom.bedConfig.trim(),
      totalUnits: Number(newRoom.totalUnits) || 4,
      amenities: newRoom.amenities
        .split(',')
        .map((a) => a.trim())
        .filter(Boolean),
      description: '',
      available: true,
    };
    await onSaveWorkspace({ ...workspace, hotelRooms: [...rooms, item] });
    setNewRoom((s) => ({ ...s, name: '' }));
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 dark:border-slate-800 pb-4">
        <button
          type="button"
          onClick={() => setActiveTab('bookings')}
          className={`min-h-[38px] px-4 py-2 rounded-xl text-xs font-semibold inline-flex items-center gap-2 cursor-pointer whitespace-nowrap ${
            activeTab === 'bookings'
              ? 'bg-blue-600 text-white'
              : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
          }`}
        >
          <CalendarCheck className="w-4 h-4" />
          <span>Room Reservations ({bookings.length})</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('rooms')}
          className={`min-h-[38px] px-4 py-2 rounded-xl text-xs font-semibold inline-flex items-center gap-2 cursor-pointer whitespace-nowrap ${
            activeTab === 'rooms'
              ? 'bg-blue-600 text-white'
              : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
          }`}
        >
          <BedDouble className="w-4 h-4" />
          <span>Rooms &amp; Rates ({rooms.length})</span>
        </button>
      </div>

      {/* RESERVATIONS */}
      {activeTab === 'bookings' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <form
            onSubmit={handleCreateReservation}
            className="lg:col-span-4 p-5 rounded-2xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 space-y-3 h-fit"
          >
            <h3 className="text-sm font-bold text-slate-950 dark:text-white">New Front-Desk Booking</h3>
            <input
              type="text"
              required
              value={newBooking.guestName}
              onChange={(e) => setNewBooking((s) => ({ ...s, guestName: e.target.value }))}
              placeholder="Guest full name"
              className="w-full min-h-[40px] px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
            />
            <input
              type="tel"
              required
              value={newBooking.guestPhone}
              onChange={(e) => setNewBooking((s) => ({ ...s, guestPhone: e.target.value }))}
              placeholder="Guest phone"
              className="w-full min-h-[40px] px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-mono"
            />
            <select
              value={newBooking.roomId}
              onChange={(e) => setNewBooking((s) => ({ ...s, roomId: e.target.value }))}
              className="w-full min-h-[40px] px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
            >
              {rooms.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name} (৳{r.nightlyRate.toLocaleString()}/night)
                </option>
              ))}
            </select>
            <div className="grid grid-cols-2 gap-2">
              <input
                type="date"
                value={newBooking.checkInDate}
                onChange={(e) => setNewBooking((s) => ({ ...s, checkInDate: e.target.value }))}
                className="min-h-[40px] px-2.5 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-mono"
              />
              <input
                type="date"
                value={newBooking.checkOutDate}
                onChange={(e) => setNewBooking((s) => ({ ...s, checkOutDate: e.target.value }))}
                className="min-h-[40px] px-2.5 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-mono"
              />
            </div>
            <button
              type="submit"
              className="w-full min-h-[42px] rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Confirm Room Booking</span>
            </button>
          </form>

          <div className="lg:col-span-8 space-y-3">
            {bookings.length === 0 ? (
              <div className="p-8 rounded-2xl border border-dashed border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] text-center text-xs text-slate-500">
                No room reservations yet. Guest bookings from your hotel storefront appear here.
              </div>
            ) : (
              bookings.map((bk) => (
                <div
                  key={bk.id}
                  className="p-4 rounded-2xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="space-y-1">
                    <span className="text-[11px] font-semibold text-blue-600 dark:text-blue-400">
                      {bk.payload?.roomName || 'Guest Stay'} · {bk.payload?.nights || 1} night(s)
                    </span>
                    <h4 className="text-sm font-bold text-slate-950 dark:text-white">
                      {bk.customerName || bk.title}
                    </h4>
                    <p className="text-xs font-mono text-slate-500">
                      {bk.payload?.checkInDate} → {bk.payload?.checkOutDate} · {bk.customerPhone}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <span className="text-xs font-mono font-bold tabular-nums">
                      ৳{(bk.amount || 0).toLocaleString()}
                    </span>
                    <select
                      value={bk.status}
                      onChange={(e) => void onUpdateRecord({ id: bk.id, status: e.target.value })}
                      className="min-h-[34px] px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-semibold"
                    >
                      <option value="pending">Pending</option>
                      <option value="confirmed">Confirmed</option>
                      <option value="checked_in">Checked In</option>
                      <option value="checked_out">Checked Out</option>
                      <option value="cancelled">Cancelled</option>
                    </select>
                    <button
                      type="button"
                      onClick={() =>
                        void onUpdateRecord({
                          id: bk.id,
                          paymentStatus: bk.paymentStatus === 'paid' ? 'pending' : 'paid',
                        })
                      }
                      className={`min-h-[34px] px-2.5 py-1 rounded-lg text-xs font-semibold cursor-pointer whitespace-nowrap ${
                        bk.paymentStatus === 'paid'
                          ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      {bk.paymentStatus === 'paid' ? 'Paid' : 'Mark Paid'}
                    </button>
                    <button
                      type="button"
                      onClick={() => void onDeleteRecord(bk.id)}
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

      {/* ROOMS INVENTORY */}
      {activeTab === 'rooms' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <form
            onSubmit={handleAddRoom}
            className="lg:col-span-4 p-5 rounded-2xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 space-y-3 h-fit"
          >
            <h3 className="text-sm font-bold text-slate-950 dark:text-white">Add Room Category</h3>
            <input
              type="text"
              required
              value={newRoom.name}
              onChange={(e) => setNewRoom((s) => ({ ...s, name: e.target.value }))}
              placeholder="Room category name"
              className="w-full min-h-[40px] px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
            />
            <div className="grid grid-cols-2 gap-2">
              <input
                type="number"
                min={0}
                value={newRoom.nightlyRate}
                onChange={(e) =>
                  setNewRoom((s) => ({ ...s, nightlyRate: Number(e.target.value) || 0 }))
                }
                placeholder="Nightly rate BDT"
                className="min-h-[40px] px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-mono"
              />
              <input
                type="number"
                min={1}
                value={newRoom.maxGuests}
                onChange={(e) =>
                  setNewRoom((s) => ({ ...s, maxGuests: Number(e.target.value) || 2 }))
                }
                placeholder="Max guests"
                className="min-h-[40px] px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-mono"
              />
            </div>
            <input
              type="text"
              value={newRoom.bedConfig}
              onChange={(e) => setNewRoom((s) => ({ ...s, bedConfig: e.target.value }))}
              placeholder="Bed configuration"
              className="w-full min-h-[40px] px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
            />
            <input
              type="text"
              value={newRoom.amenities}
              onChange={(e) => setNewRoom((s) => ({ ...s, amenities: e.target.value }))}
              placeholder="Amenities (comma-separated)"
              className="w-full min-h-[40px] px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
            />
            <button
              type="submit"
              className="w-full min-h-[42px] rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Save className="w-4 h-4" />
              <span>Save Room Type</span>
            </button>
          </form>

          <div className="lg:col-span-8 space-y-3">
            {rooms.map((rm) => (
              <div
                key={rm.id}
                className="p-4 rounded-2xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3"
              >
                <div className="space-y-1">
                  <h4 className="text-sm font-bold text-slate-950 dark:text-white">{rm.name}</h4>
                  <p className="text-xs text-slate-500">
                    {rm.bedConfig} · Up to {rm.maxGuests} guests · {rm.totalUnits} units
                  </p>
                  <p className="text-[11px] text-slate-400">{rm.amenities.join(' · ')}</p>
                </div>
                <div className="flex items-center gap-3 shrink-0">
                  <span className="text-sm font-mono font-bold tabular-nums">
                    ৳{rm.nightlyRate.toLocaleString()}/night
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      void onSaveWorkspace({
                        ...workspace,
                        hotelRooms: rooms.filter((x) => x.id !== rm.id),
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
    </div>
  );
};
