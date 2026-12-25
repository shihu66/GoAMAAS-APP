import React, { useState } from 'react';
import {
  BusinessOperationalRecord,
  BusinessRecordKind,
  ChamberLocationItem,
  DoctorProfileItem,
  PublicBusinessWorkspaceConfig,
  VisitingScheduleItem,
} from '../../../types';
import { WorkspaceModuleProps } from './RestaurantWorkspace';
import {
  Stethoscope,
  Building2,
  CalendarDays,
  Clock,
  Plus,
  Trash2,
  Check,
  X,
  Phone,
  MapPin,
  DollarSign,
  User,
  AlertCircle,
  Save,
  Loader2,
} from 'lucide-react';

export const HealthcareWorkspace: React.FC<WorkspaceModuleProps> = ({
  workspace,
  section,
  records,
  onSaveWorkspace,
  onCreateRecord,
  onUpdateRecord,
  onDeleteRecord,
}) => {
  const initialTab = section === 'chambers' ? 'chambers' : section === 'schedules' ? 'schedules' : section === 'appointments' ? 'appointments' : 'doctors';
  const [activeTab, setActiveTab] = useState<'doctors' | 'chambers' | 'schedules' | 'appointments'>(initialTab);

  const [doctors, setDoctors] = useState<DoctorProfileItem[]>(workspace.doctorProfiles || []);
  const [chambers, setChambers] = useState<ChamberLocationItem[]>(workspace.chamberLocations || []);
  const [schedules, setSchedules] = useState<VisitingScheduleItem[]>(workspace.visitingSchedules || []);

  const [saving, setSaving] = useState(false);

  // New Doctor Form
  const [newDoctor, setNewDoctor] = useState({
    name: '',
    qualification: 'MBBS, FCPS',
    specialization: 'General Physician',
    consultationFee: 800,
    bio: '',
    available: true,
  });

  // New Chamber Form
  const [newChamber, setNewChamber] = useState({
    name: '',
    address: '',
    phone: '',
    roomNumber: 'Room 204',
    mapLink: '',
  });

  // New Schedule Form
  const [newSchedule, setNewSchedule] = useState({
    doctorId: doctors[0]?.id || '',
    chamberId: chambers[0]?.id || '',
    daysOfWeek: ['Monday', 'Wednesday', 'Friday'],
    startTime: '10:00 AM',
    endTime: '02:00 PM',
    slotMinutes: 20,
    maxPatientsPerSlot: 1,
  });

  // New Appointment Booking Form (Merchant side entry)
  const [newAppointment, setNewAppointment] = useState({
    customerName: '',
    customerPhone: '',
    customerEmail: '',
    doctorId: doctors[0]?.id || '',
    chamberId: chambers[0]?.id || '',
    scheduledAt: new Date(Date.now() + 86400000).toISOString().slice(0, 16),
    notes: '',
  });

  const appointments = records.filter((r) => r.recordType === 'appointment');

  const persistWorkspaceChanges = async (
    nextDocs: DoctorProfileItem[],
    nextChambers: ChamberLocationItem[],
    nextSchedules: VisitingScheduleItem[]
  ) => {
    setSaving(true);
    await onSaveWorkspace({
      ...workspace,
      doctorProfiles: nextDocs,
      chamberLocations: nextChambers,
      visitingSchedules: nextSchedules,
    });
    setSaving(false);
  };

  const handleAddDoctor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newDoctor.name.trim()) return;
    const item: DoctorProfileItem = {
      id: 'doc_' + Math.random().toString(36).substring(2, 9),
      name: newDoctor.name,
      qualification: newDoctor.qualification,
      specialization: newDoctor.specialization,
      consultationFee: Number(newDoctor.consultationFee) || 500,
      bio: newDoctor.bio,
      available: newDoctor.available,
    };
    const updated = [...doctors, item];
    setDoctors(updated);
    setNewDoctor({ name: '', qualification: 'MBBS, FCPS', specialization: 'Specialist', consultationFee: 800, bio: '', available: true });
    await persistWorkspaceChanges(updated, chambers, schedules);
  };

  const handleDeleteDoctor = async (id: string) => {
    const updated = doctors.filter((d) => d.id !== id);
    setDoctors(updated);
    await persistWorkspaceChanges(updated, chambers, schedules);
  };

  const handleAddChamber = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newChamber.name.trim() || !newChamber.address.trim()) return;
    const item: ChamberLocationItem = {
      id: 'ch_' + Math.random().toString(36).substring(2, 9),
      name: newChamber.name,
      address: newChamber.address,
      phone: newChamber.phone,
      roomNumber: newChamber.roomNumber,
      mapLink: newChamber.mapLink,
    };
    const updated = [...chambers, item];
    setChambers(updated);
    setNewChamber({ name: '', address: '', phone: '', roomNumber: 'Room 101', mapLink: '' });
    await persistWorkspaceChanges(doctors, updated, schedules);
  };

  const handleDeleteChamber = async (id: string) => {
    const updated = chambers.filter((c) => c.id !== id);
    setChambers(updated);
    await persistWorkspaceChanges(doctors, updated, schedules);
  };

  const handleAddSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    const doc = doctors.find((d) => d.id === newSchedule.doctorId) || doctors[0];
    const ch = chambers.find((c) => c.id === newSchedule.chamberId) || chambers[0];
    if (!doc || !ch) return;
    const item: VisitingScheduleItem = {
      id: 'sch_' + Math.random().toString(36).substring(2, 9),
      doctorId: doc.id,
      chamberId: ch.id,
      daysOfWeek: newSchedule.daysOfWeek,
      startTime: newSchedule.startTime,
      endTime: newSchedule.endTime,
      slotMinutes: Number(newSchedule.slotMinutes) || 20,
      maxPatientsPerSlot: Number(newSchedule.maxPatientsPerSlot) || 1,
    };
    const updated = [...schedules, item];
    setSchedules(updated);
    await persistWorkspaceChanges(doctors, chambers, updated);
  };

  const handleDeleteSchedule = async (id: string) => {
    const updated = schedules.filter((s) => s.id !== id);
    setSchedules(updated);
    await persistWorkspaceChanges(doctors, chambers, updated);
  };

  const handleCreateAppointment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newAppointment.customerName.trim() || !newAppointment.customerPhone.trim()) return;
    const doc = doctors.find((d) => d.id === newAppointment.doctorId);
    const ch = chambers.find((c) => c.id === newAppointment.chamberId);

    await onCreateRecord({
      recordType: 'appointment',
      title: `Consultation with ${doc?.name || 'Doctor'} @ ${ch?.name || 'Chamber'}`,
      status: 'confirmed',
      customerName: newAppointment.customerName,
      customerPhone: newAppointment.customerPhone,
      customerEmail: newAppointment.customerEmail,
      scheduledAt: newAppointment.scheduledAt,
      amount: doc?.consultationFee || 500,
      paymentStatus: 'pending',
      payload: {
        doctorId: doc?.id,
        doctorName: doc?.name,
        chamberId: ch?.id,
        chamberName: ch?.name,
        notes: newAppointment.notes,
      },
    });
    setNewAppointment({
      customerName: '',
      customerPhone: '',
      customerEmail: '',
      doctorId: doctors[0]?.id || '',
      chamberId: chambers[0]?.id || '',
      scheduledAt: new Date(Date.now() + 86400000).toISOString().slice(0, 16),
      notes: '',
    });
  };

  return (
    <div className="space-y-6">
      {/* Module Navigation Tabs */}
      <div className="flex items-center gap-2 border-b border-slate-200 dark:border-slate-800 pb-3 overflow-x-auto">
        <button
          type="button"
          onClick={() => setActiveTab('doctors')}
          className={`px-4 py-2 rounded-xl text-xs font-semibold flex items-center gap-2 transition-all whitespace-nowrap cursor-pointer ${
            activeTab === 'doctors'
              ? 'bg-blue-600 text-white shadow-sm'
              : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200'
          }`}
        >
          <Stethoscope className="w-4 h-4" />
          <span>Doctors ({doctors.length})</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('chambers')}
          className={`px-4 py-2 rounded-xl text-xs font-semibold flex items-center gap-2 transition-all whitespace-nowrap cursor-pointer ${
            activeTab === 'chambers'
              ? 'bg-blue-600 text-white shadow-sm'
              : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200'
          }`}
        >
          <Building2 className="w-4 h-4" />
          <span>Chamber Locations ({chambers.length})</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('schedules')}
          className={`px-4 py-2 rounded-xl text-xs font-semibold flex items-center gap-2 transition-all whitespace-nowrap cursor-pointer ${
            activeTab === 'schedules'
              ? 'bg-blue-600 text-white shadow-sm'
              : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200'
          }`}
        >
          <Clock className="w-4 h-4" />
          <span>Visiting Schedules ({schedules.length})</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('appointments')}
          className={`px-4 py-2 rounded-xl text-xs font-semibold flex items-center gap-2 transition-all whitespace-nowrap cursor-pointer ${
            activeTab === 'appointments'
              ? 'bg-blue-600 text-white shadow-sm'
              : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200'
          }`}
        >
          <CalendarDays className="w-4 h-4" />
          <span>Patient Appointments ({appointments.length})</span>
        </button>
      </div>

      {/* DOCTORS TAB */}
      {activeTab === 'doctors' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">Active Medical Staff &amp; Doctors</h2>
              {saving && (
                <span className="inline-flex items-center gap-1.5 text-xs text-blue-600 dark:text-blue-400 font-medium">
                  <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" strokeWidth={1.75} />
                  Saving changes…
                </span>
              )}
            </div>
            {doctors.length === 0 ? (
              <div className="p-8 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-center space-y-3">
                <Stethoscope className="w-10 h-10 text-slate-400 mx-auto" />
                <p className="text-xs text-slate-600 dark:text-slate-400">No doctors added yet. Add your first consultant doctor on the right.</p>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {doctors.map((doc) => (
                  <div key={doc.id} className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-col justify-between space-y-3 shadow-sm">
                    <div className="space-y-1">
                      <div className="flex items-start justify-between">
                        <div>
                          <h3 className="text-sm font-bold text-slate-950 dark:text-white">{doc.name}</h3>
                          <p className="text-xs text-blue-600 dark:text-blue-400 font-medium">{doc.qualification} — {doc.specialization}</p>
                        </div>
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${doc.available ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300' : 'bg-rose-50 text-rose-700'}`}>
                          {doc.available ? 'Available' : 'Off Duty'}
                        </span>
                      </div>
                      {doc.bio && <p className="text-xs text-slate-600 dark:text-slate-400 line-clamp-2 mt-1">{doc.bio}</p>}
                    </div>
                    <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-xs">
                      <span className="font-bold text-slate-900 dark:text-white font-mono tabular-nums">
                        Fee: ৳{doc.consultationFee.toLocaleString()}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleDeleteDoctor(doc.id)}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors cursor-pointer"
                        title="Delete Doctor"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4 shadow-sm h-fit">
            <h3 className="text-xs font-bold text-slate-950 dark:text-white uppercase tracking-wider flex items-center gap-2">
              <Plus className="w-4 h-4 text-blue-600" />
              <span>Add Consultant Doctor</span>
            </h3>
            <form onSubmit={handleAddDoctor} className="space-y-3.5">
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">Doctor Full Name</label>
                <input
                  type="text"
                  required
                  placeholder="Dr. Robert Chen, MD"
                  value={newDoctor.name}
                  onChange={(e) => setNewDoctor({ ...newDoctor, name: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">Qualifications</label>
                <input
                  type="text"
                  required
                  placeholder="MBBS, MD (Cardiology)"
                  value={newDoctor.qualification}
                  onChange={(e) => setNewDoctor({ ...newDoctor, qualification: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">Specialization</label>
                <input
                  type="text"
                  required
                  placeholder="Cardiologist & Specialist"
                  value={newDoctor.specialization}
                  onChange={(e) => setNewDoctor({ ...newDoctor, specialization: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">Consultation Fee (৳)</label>
                <input
                  type="number"
                  min="0"
                  required
                  value={newDoctor.consultationFee}
                  onChange={(e) => setNewDoctor({ ...newDoctor, consultationFee: Number(e.target.value) })}
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">Short Bio &amp; Experience</label>
                <textarea
                  rows={2}
                  placeholder="Over 12 years of clinical practice in major hospitals."
                  value={newDoctor.bio}
                  onChange={(e) => setNewDoctor({ ...newDoctor, bio: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>
              <button
                type="submit"
                className="w-full py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold transition-colors shadow-sm"
              >
                Save Doctor Profile
              </button>
            </form>
          </div>
        </div>
      )}

      {/* CHAMBERS TAB */}
      {activeTab === 'chambers' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 space-y-4">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">Clinic &amp; Chamber Locations</h2>
            {chambers.length === 0 ? (
              <div className="p-8 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-center space-y-3">
                <Building2 className="w-10 h-10 text-slate-400 mx-auto" />
                <p className="text-xs text-slate-600 dark:text-slate-400">No chamber locations added. Configure your clinic address on the right.</p>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {chambers.map((ch) => (
                  <div key={ch.id} className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-col justify-between space-y-3 shadow-sm">
                    <div className="space-y-1">
                      <div className="flex items-start justify-between">
                        <h3 className="text-sm font-bold text-slate-950 dark:text-white">{ch.name}</h3>
                        {ch.roomNumber && <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-blue-50 text-blue-700 dark:bg-blue-950/40 dark:text-blue-300">{ch.roomNumber}</span>}
                      </div>
                      <p className="text-xs text-slate-600 dark:text-slate-400 flex items-center gap-1 mt-1">
                        <MapPin className="w-3.5 h-3.5 text-rose-500 shrink-0" />
                        <span>{ch.address}</span>
                      </p>
                      {ch.phone && (
                        <p className="text-xs text-slate-600 dark:text-slate-400 flex items-center gap-1">
                          <Phone className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                          <span>{ch.phone}</span>
                        </p>
                      )}
                    </div>
                    <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-end">
                      <button
                        type="button"
                        onClick={() => handleDeleteChamber(ch.id)}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors cursor-pointer"
                        title="Delete Chamber"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4 shadow-sm h-fit">
            <h3 className="text-xs font-bold text-slate-950 dark:text-white uppercase tracking-wider flex items-center gap-2">
              <Plus className="w-4 h-4 text-blue-600" />
              <span>Add Chamber Location</span>
            </h3>
            <form onSubmit={handleAddChamber} className="space-y-3.5">
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">Chamber / Hospital Name</label>
                <input
                  type="text"
                  required
                  placeholder="City General Hospital"
                  value={newChamber.name}
                  onChange={(e) => setNewChamber({ ...newChamber, name: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">Full Street Address</label>
                <textarea
                  rows={2}
                  required
                  placeholder="123 Healthcare Ave, Suite 4B"
                  value={newChamber.address}
                  onChange={(e) => setNewChamber({ ...newChamber, address: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">Room / Floor Number</label>
                <input
                  type="text"
                  placeholder="Room 302, 3rd Floor"
                  value={newChamber.roomNumber}
                  onChange={(e) => setNewChamber({ ...newChamber, roomNumber: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">Reception Phone</label>
                <input
                  type="text"
                  placeholder="+1 (555) 019-2834"
                  value={newChamber.phone}
                  onChange={(e) => setNewChamber({ ...newChamber, phone: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>
              <button
                type="submit"
                className="w-full py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold transition-colors shadow-sm"
              >
                Save Chamber Location
              </button>
            </form>
          </div>
        </div>
      )}

      {/* SCHEDULES TAB */}
      {activeTab === 'schedules' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 space-y-4">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">Visiting Schedules &amp; Consultation Hours</h2>
            {schedules.length === 0 ? (
              <div className="p-8 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-center space-y-3">
                <Clock className="w-10 h-10 text-slate-400 mx-auto" />
                <p className="text-xs text-slate-600 dark:text-slate-400">No visiting schedules configured. Add consultation hours on the right.</p>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {schedules.map((sch) => {
                  const doc = doctors.find((d) => d.id === sch.doctorId);
                  const ch = chambers.find((c) => c.id === sch.chamberId);
                  return (
                    <div key={sch.id} className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-col justify-between space-y-3 shadow-sm">
                      <div className="space-y-1.5">
                        <div className="flex items-start justify-between">
                          <h3 className="text-sm font-bold text-slate-950 dark:text-white">{doc?.name || 'Doctor'}</h3>
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300">{sch.slotMinutes} min / patient</span>
                        </div>
                        <p className="text-xs font-medium text-blue-600 dark:text-blue-400 flex items-center gap-1">
                          <Building2 className="w-3.5 h-3.5" />
                          <span>{ch?.name || 'Chamber'}</span>
                        </p>
                        <p className="text-xs text-slate-600 dark:text-slate-400 font-semibold mt-1">
                          {sch.daysOfWeek.join(', ')} • {sch.startTime} - {sch.endTime}
                        </p>
                      </div>
                      <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-end">
                        <button
                          type="button"
                          onClick={() => handleDeleteSchedule(sch.id)}
                          className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors cursor-pointer"
                          title="Delete Schedule"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4 shadow-sm h-fit">
            <h3 className="text-xs font-bold text-slate-950 dark:text-white uppercase tracking-wider flex items-center gap-2">
              <Plus className="w-4 h-4 text-blue-600" />
              <span>Add Visiting Schedule</span>
            </h3>
            {doctors.length === 0 || chambers.length === 0 ? (
              <p className="text-xs text-amber-600 dark:text-amber-400">Please add at least one doctor and one chamber location first.</p>
            ) : (
              <form onSubmit={handleAddSchedule} className="space-y-3.5">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">Select Doctor</label>
                  <select
                    value={newSchedule.doctorId}
                    onChange={(e) => setNewSchedule({ ...newSchedule, doctorId: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-600"
                  >
                    {doctors.map((d) => (
                      <option key={d.id} value={d.id}>{d.name} ({d.specialization})</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">Select Chamber Location</label>
                  <select
                    value={newSchedule.chamberId}
                    onChange={(e) => setNewSchedule({ ...newSchedule, chamberId: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-600"
                  >
                    {chambers.map((c) => (
                      <option key={c.id} value={c.id}>{c.name}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">Visiting Hours</label>
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="text"
                      placeholder="10:00 AM"
                      value={newSchedule.startTime}
                      onChange={(e) => setNewSchedule({ ...newSchedule, startTime: e.target.value })}
                      className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-600"
                    />
                    <input
                      type="text"
                      placeholder="02:00 PM"
                      value={newSchedule.endTime}
                      onChange={(e) => setNewSchedule({ ...newSchedule, endTime: e.target.value })}
                      className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-600"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">Slot Duration (Minutes)</label>
                  <input
                    type="number"
                    min="5"
                    step="5"
                    value={newSchedule.slotMinutes}
                    onChange={(e) => setNewSchedule({ ...newSchedule, slotMinutes: Number(e.target.value) })}
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>
                <button
                  type="submit"
                  className="w-full py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold transition-colors shadow-sm"
                >
                  Save Schedule Slot
                </button>
              </form>
            )}
          </div>
        </div>
      )}

      {/* APPOINTMENTS TAB */}
      {activeTab === 'appointments' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 space-y-4">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">Patient Appointment Bookings</h2>
            {appointments.length === 0 ? (
              <div className="p-8 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-center space-y-3">
                <CalendarDays className="w-10 h-10 text-slate-400 mx-auto" />
                <p className="text-xs text-slate-600 dark:text-slate-400">No appointments booked yet. Patients can book online via your public clinic website, or you can record one on the right.</p>
              </div>
            ) : (
              <div className="space-y-3">
                {appointments.map((app) => (
                  <div key={app.id} className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-sm">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <h3 className="text-sm font-bold text-slate-950 dark:text-white">{app.customerName}</h3>
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${app.status === 'confirmed' ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300' : app.status === 'cancelled' ? 'bg-rose-50 text-rose-700' : 'bg-amber-50 text-amber-700'}`}>
                          {app.status}
                        </span>
                      </div>
                      <p className="text-xs text-slate-600 dark:text-slate-400 font-medium">{app.title}</p>
                      <div className="flex items-center gap-3 text-xs text-slate-500">
                        <span className="flex items-center gap-1 font-semibold text-slate-700 dark:text-slate-300"><Phone className="w-3 h-3 text-emerald-500" />{app.customerName} ({app.customerPhone})</span>
                        {app.scheduledAt && (
                          <span className="inline-flex items-center gap-1.5 tabular-nums">
                            <CalendarDays className="w-3.5 h-3.5 text-slate-400 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                            <span>{new Date(app.scheduledAt).toLocaleString()}</span>
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <select
                        value={app.status}
                        onChange={(e) => onUpdateRecord({ id: app.id, status: e.target.value })}
                        className="px-2.5 py-1.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-200"
                      >
                        <option value="pending">Pending</option>
                        <option value="confirmed">Confirmed</option>
                        <option value="completed">Completed</option>
                        <option value="cancelled">Cancelled</option>
                      </select>
                      <button
                        type="button"
                        onClick={() => onDeleteRecord(app.id)}
                        className="p-2 rounded-xl text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors cursor-pointer"
                        title="Delete Appointment"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4 shadow-sm h-fit">
            <h3 className="text-xs font-bold text-slate-950 dark:text-white uppercase tracking-wider flex items-center gap-2">
              <Plus className="w-4 h-4 text-blue-600" />
              <span>Manual Appointment Entry</span>
            </h3>
            {doctors.length === 0 || chambers.length === 0 ? (
              <p className="text-xs text-amber-600 dark:text-amber-400">Add doctors and chambers before booking appointments.</p>
            ) : (
              <form onSubmit={handleCreateAppointment} className="space-y-3.5">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">Patient Full Name</label>
                  <input
                    type="text"
                    required
                    placeholder="Jane Doe"
                    value={newAppointment.customerName}
                    onChange={(e) => setNewAppointment({ ...newAppointment, customerName: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">Patient Phone</label>
                  <input
                    type="text"
                    required
                    placeholder="+1 (555) 019-8392"
                    value={newAppointment.customerPhone}
                    onChange={(e) => setNewAppointment({ ...newAppointment, customerPhone: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">Select Doctor</label>
                  <select
                    value={newAppointment.doctorId}
                    onChange={(e) => setNewAppointment({ ...newAppointment, doctorId: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-600"
                  >
                    {doctors.map((d) => (
                      <option key={d.id} value={d.id}>{d.name} ({d.specialization})</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">Select Chamber Location</label>
                  <select
                    value={newAppointment.chamberId}
                    onChange={(e) => setNewAppointment({ ...newAppointment, chamberId: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-600"
                  >
                    {chambers.map((c) => (
                      <option key={c.id} value={c.id}>{c.name}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">Appointment Date &amp; Time</label>
                  <input
                    type="datetime-local"
                    required
                    value={newAppointment.scheduledAt}
                    onChange={(e) => setNewAppointment({ ...newAppointment, scheduledAt: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>
                <button
                  type="submit"
                  className="w-full py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold transition-colors shadow-sm"
                >
                  Book Appointment
                </button>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
