import React, { useState } from 'react';
import {
  AgencyProjectItem,
  BusinessNiche,
  ServiceOfferingItem,
  StaffProfileItem,
} from '../../../types';
import { WorkspaceModuleProps } from './RestaurantWorkspace';
import {
  CalendarCheck,
  Briefcase,
  Users,
  Wrench,
  ShieldAlert,
  Plus,
  Trash2,
  Save,
} from 'lucide-react';

interface BookingWorkspaceProps extends WorkspaceModuleProps {
  niche: BusinessNiche;
}

export const BookingWorkspace: React.FC<BookingWorkspaceProps> = ({
  niche,
  workspace,
  section,
  records,
  onSaveWorkspace,
  onCreateRecord,
  onUpdateRecord,
  onDeleteRecord,
}) => {
  const isClinic = niche === 'clinic' || workspace.primaryModule === 'healthcare';
  const isAuto = niche === 'automotive' || workspace.primaryModule === 'automotive';
  const isAgency =
    niche === 'agency' ||
    niche === 'architecture' ||
    niche === 'portfolio' ||
    workspace.primaryModule === 'services';

  const defaultTab =
    section === 'services'
      ? 'services'
      : section === 'jobs' && isAuto
        ? 'jobs'
        : section === 'projects' && isAgency
          ? 'projects'
          : 'appointments';

  const [activeTab, setActiveTab] = useState<'appointments' | 'services' | 'jobs' | 'projects'>(
    defaultTab
  );

  const [newBooking, setNewBooking] = useState({
    customerName: '',
    customerPhone: '',
    serviceId: workspace.serviceOfferings?.[0]?.id || '',
    staffId: workspace.staffProfiles?.[0]?.id || '',
    scheduledAt: new Date(Date.now() + 86400000).toISOString().slice(0, 16),
    notes: '',
  });

  const [newJob, setNewJob] = useState({
    customerName: '',
    customerPhone: '',
    vehicleMakeModel: '',
    plateNumber: '',
    serviceRequested: workspace.serviceOfferings?.[0]?.name || 'Periodic Maintenance',
    estimatedCost: 4500,
    technicianName: workspace.staffProfiles?.[0]?.name || '',
  });

  const [newService, setNewService] = useState({
    name: '',
    category: 'Core',
    durationMinutes: 45,
    price: 1500,
    description: '',
  });

  const [newStaff, setNewStaff] = useState({
    name: '',
    roleTitle: isClinic ? 'Consultant Doctor' : isAuto ? 'Diagnostic Technician' : 'Specialist',
    specialty: '',
    workingHours: '10:00 AM – 8:00 PM',
  });

  const [newProject, setNewProject] = useState({
    title: '',
    clientCategory: '',
    summary: '',
    deliverables: '',
  });

  const services = workspace.serviceOfferings || [];
  const staff = workspace.staffProfiles || [];
  const projects = workspace.agencyProjects || [];
  const appointments = records.filter((r) => r.recordType === 'appointment');
  const repairJobs = records.filter((r) => r.recordType === 'repair_job');

  const handleCreateAppointment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newBooking.customerName.trim() || !newBooking.customerPhone.trim()) return;
    const matchedService = services.find((s) => s.id === newBooking.serviceId);
    const matchedStaff = staff.find((s) => s.id === newBooking.staffId);
    const ok = await onCreateRecord({
      recordType: 'appointment',
      title: `${matchedService?.name || 'Appointment'} · ${newBooking.customerName.trim()}`,
      status: 'confirmed',
      customerName: newBooking.customerName.trim(),
      customerPhone: newBooking.customerPhone.trim(),
      scheduledAt: newBooking.scheduledAt,
      amount: matchedService?.price || 0,
      paymentStatus: 'pending',
      payload: {
        serviceId: matchedService?.id,
        serviceName: matchedService?.name,
        staffId: matchedStaff?.id,
        staffName: matchedStaff?.name,
        notes: newBooking.notes.trim(),
      },
    });
    if (ok) {
      setNewBooking((s) => ({
        ...s,
        customerName: '',
        customerPhone: '',
        notes: '',
      }));
    }
  };

  const handleCreateRepairJob = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newJob.customerName.trim() || !newJob.vehicleMakeModel.trim()) return;
    const ok = await onCreateRecord({
      recordType: 'repair_job',
      title: `${newJob.vehicleMakeModel.trim()} · ${newJob.serviceRequested.trim()}`,
      status: 'checked_in',
      customerName: newJob.customerName.trim(),
      customerPhone: newJob.customerPhone.trim(),
      amount: Number(newJob.estimatedCost) || 0,
      paymentStatus: 'pending',
      payload: {
        vehicleMakeModel: newJob.vehicleMakeModel.trim(),
        plateNumber: newJob.plateNumber.trim(),
        serviceRequested: newJob.serviceRequested.trim(),
        technicianName: newJob.technicianName.trim(),
      },
    });
    if (ok) {
      setNewJob((s) => ({
        ...s,
        customerName: '',
        customerPhone: '',
        vehicleMakeModel: '',
        plateNumber: '',
      }));
    }
  };

  const handleAddService = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newService.name.trim()) return;
    const item: ServiceOfferingItem = {
      id: `srv-${Date.now()}`,
      name: newService.name.trim(),
      category: newService.category.trim() || 'Core',
      durationMinutes: Number(newService.durationMinutes) || 45,
      price: Number(newService.price) || 0,
      description: newService.description.trim(),
      available: true,
    };
    await onSaveWorkspace({ ...workspace, serviceOfferings: [...services, item] });
    setNewService({
      name: '',
      category: 'Core',
      durationMinutes: 45,
      price: 1500,
      description: '',
    });
  };

  const handleAddStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newStaff.name.trim()) return;
    const member: StaffProfileItem = {
      id: `staff-${Date.now()}`,
      name: newStaff.name.trim(),
      roleTitle: newStaff.roleTitle.trim(),
      specialty: newStaff.specialty.trim(),
      workingDays: ['Sat', 'Sun', 'Mon', 'Tue', 'Wed', 'Thu'],
      workingHours: newStaff.workingHours.trim() || '10:00 AM – 8:00 PM',
      available: true,
    };
    await onSaveWorkspace({ ...workspace, staffProfiles: [...staff, member] });
    setNewStaff((s) => ({ ...s, name: '', specialty: '' }));
  };

  const handleAddProject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newProject.title.trim()) return;
    const proj: AgencyProjectItem = {
      id: `proj-${Date.now()}`,
      title: newProject.title.trim(),
      clientCategory: newProject.clientCategory.trim() || 'Client Showcase',
      summary: newProject.summary.trim(),
      deliverables: newProject.deliverables
        .split(',')
        .map((x) => x.trim())
        .filter(Boolean),
      status: 'completed',
    };
    await onSaveWorkspace({ ...workspace, agencyProjects: [...projects, proj] });
    setNewProject({ title: '', clientCategory: '', summary: '', deliverables: '' });
  };

  return (
    <div className="space-y-6">
      {isClinic && (
        <div className="p-4 rounded-xl bg-amber-50/80 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/70 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2.5">
          <ShieldAlert className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
          <span>
            <strong>Non-Clinical Clinic Reception Mode:</strong> Manage doctor chamber schedules, patient appointment intake, and visit fee payment tracking only. Clinical diagnosis and prescription tools are disabled by policy.
          </span>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 dark:border-slate-800 pb-4">
        <button
          type="button"
          onClick={() => setActiveTab('appointments')}
          className={`min-h-[38px] px-4 py-2 rounded-xl text-xs font-semibold inline-flex items-center gap-2 cursor-pointer whitespace-nowrap ${
            activeTab === 'appointments'
              ? 'bg-blue-600 text-white'
              : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
          }`}
        >
          <CalendarCheck className="w-4 h-4" />
          <span>
            {isClinic
              ? `Visit Schedule (${appointments.length})`
              : isAuto
                ? `Bay Bookings (${appointments.length})`
                : isAgency
                  ? `Consultations (${appointments.length})`
                  : `Appointments (${appointments.length})`}
          </span>
        </button>

        {isAuto && (
          <button
            type="button"
            onClick={() => setActiveTab('jobs')}
            className={`min-h-[38px] px-4 py-2 rounded-xl text-xs font-semibold inline-flex items-center gap-2 cursor-pointer whitespace-nowrap ${
              activeTab === 'jobs'
                ? 'bg-blue-600 text-white'
                : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
            }`}
          >
            <Wrench className="w-4 h-4" />
            <span>Repair Jobs ({repairJobs.length})</span>
          </button>
        )}

        {isAgency && (
          <button
            type="button"
            onClick={() => setActiveTab('projects')}
            className={`min-h-[38px] px-4 py-2 rounded-xl text-xs font-semibold inline-flex items-center gap-2 cursor-pointer whitespace-nowrap ${
              activeTab === 'projects'
                ? 'bg-blue-600 text-white'
                : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
            }`}
          >
            <Briefcase className="w-4 h-4" />
            <span>Portfolio Projects ({projects.length})</span>
          </button>
        )}

        <button
          type="button"
          onClick={() => setActiveTab('services')}
          className={`min-h-[38px] px-4 py-2 rounded-xl text-xs font-semibold inline-flex items-center gap-2 cursor-pointer whitespace-nowrap ${
            activeTab === 'services'
              ? 'bg-blue-600 text-white'
              : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
          }`}
        >
          <Users className="w-4 h-4" />
          <span>
            {isClinic
              ? `Doctors & Visits (${services.length})`
              : `Services & Staff (${services.length} / ${staff.length})`}
          </span>
        </button>
      </div>

      {/* APPOINTMENTS / VISIT SCHEDULE */}
      {activeTab === 'appointments' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <form
            onSubmit={handleCreateAppointment}
            className="lg:col-span-4 p-5 rounded-2xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 space-y-3 h-fit"
          >
            <h3 className="text-sm font-bold text-slate-950 dark:text-white">
              {isClinic ? 'Book Reception Visit' : 'Create New Booking'}
            </h3>
            <input
              type="text"
              required
              value={newBooking.customerName}
              onChange={(e) => setNewBooking((s) => ({ ...s, customerName: e.target.value }))}
              placeholder={isClinic ? 'Patient full name' : 'Customer name'}
              className="w-full min-h-[40px] px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
            />
            <input
              type="tel"
              required
              value={newBooking.customerPhone}
              onChange={(e) => setNewBooking((s) => ({ ...s, customerPhone: e.target.value }))}
              placeholder="Phone number"
              className="w-full min-h-[40px] px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-mono"
            />
            <select
              value={newBooking.serviceId}
              onChange={(e) => setNewBooking((s) => ({ ...s, serviceId: e.target.value }))}
              className="w-full min-h-[40px] px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
            >
              {services.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} (৳{s.price.toLocaleString()})
                </option>
              ))}
            </select>
            {staff.length > 0 && (
              <select
                value={newBooking.staffId}
                onChange={(e) => setNewBooking((s) => ({ ...s, staffId: e.target.value }))}
                className="w-full min-h-[40px] px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
              >
                {staff.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name} · {m.roleTitle}
                  </option>
                ))}
              </select>
            )}
            <input
              type="datetime-local"
              value={newBooking.scheduledAt}
              onChange={(e) => setNewBooking((s) => ({ ...s, scheduledAt: e.target.value }))}
              className="w-full min-h-[40px] px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
            />
            <input
              type="text"
              value={newBooking.notes}
              onChange={(e) => setNewBooking((s) => ({ ...s, notes: e.target.value }))}
              placeholder={isClinic ? 'Scheduling note / visit type' : 'Notes'}
              className="w-full min-h-[40px] px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
            />
            <button
              type="submit"
              className="w-full min-h-[42px] rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Save Appointment</span>
            </button>
          </form>

          <div className="lg:col-span-8 space-y-3">
            {appointments.length === 0 ? (
              <div className="p-8 rounded-2xl border border-dashed border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] text-center text-xs text-slate-500">
                No appointments scheduled yet. Online bookings submitted on your storefront appear here.
              </div>
            ) : (
              appointments.map((apt) => (
                <div
                  key={apt.id}
                  className="p-4 rounded-2xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-2 text-[11px] text-blue-600 dark:text-blue-400 font-semibold">
                      <span>{apt.payload?.serviceName || 'Scheduled Session'}</span>
                      {apt.payload?.staffName && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-slate-600 dark:text-slate-300">
                            {apt.payload.staffName}
                          </span>
                        </>
                      )}
                    </div>
                    <h4 className="text-sm font-bold text-slate-950 dark:text-white truncate">
                      {apt.customerName || apt.title}
                    </h4>
                    <p className="text-xs font-mono text-slate-500 dark:text-slate-400">
                      {apt.customerPhone} ·{' '}
                      {apt.scheduledAt ? new Date(apt.scheduledAt).toLocaleString() : 'Slot TBD'}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <span className="text-xs font-mono font-bold tabular-nums text-slate-900 dark:text-white">
                      ৳{(apt.amount || 0).toLocaleString()}
                    </span>
                    <select
                      value={apt.status}
                      onChange={(e) => void onUpdateRecord({ id: apt.id, status: e.target.value })}
                      className="min-h-[34px] px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-semibold"
                    >
                      <option value="pending">Pending</option>
                      <option value="confirmed">Confirmed</option>
                      <option value="in_progress">In Session</option>
                      <option value="completed">Completed</option>
                      <option value="cancelled">Cancelled</option>
                    </select>
                    <button
                      type="button"
                      onClick={() =>
                        void onUpdateRecord({
                          id: apt.id,
                          paymentStatus: apt.paymentStatus === 'paid' ? 'pending' : 'paid',
                        })
                      }
                      className={`min-h-[34px] px-2.5 py-1 rounded-lg text-xs font-semibold cursor-pointer whitespace-nowrap ${
                        apt.paymentStatus === 'paid'
                          ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      {apt.paymentStatus === 'paid' ? 'Fee Paid' : 'Mark Paid'}
                    </button>
                    <button
                      type="button"
                      onClick={() => void onDeleteRecord(apt.id)}
                      className="p-1.5 text-slate-400 hover:text-rose-600 cursor-pointer"
                      aria-label="Delete appointment"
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

      {/* AUTOMOTIVE REPAIR JOBS BOARD */}
      {activeTab === 'jobs' && isAuto && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <form
            onSubmit={handleCreateRepairJob}
            className="lg:col-span-4 p-5 rounded-2xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 space-y-3 h-fit"
          >
            <h3 className="text-sm font-bold text-slate-950 dark:text-white">
              Check-In Vehicle Repair Job
            </h3>
            <input
              type="text"
              required
              value={newJob.customerName}
              onChange={(e) => setNewJob((s) => ({ ...s, customerName: e.target.value }))}
              placeholder="Vehicle owner name"
              className="w-full min-h-[40px] px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
            />
            <input
              type="tel"
              value={newJob.customerPhone}
              onChange={(e) => setNewJob((s) => ({ ...s, customerPhone: e.target.value }))}
              placeholder="Phone number"
              className="w-full min-h-[40px] px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-mono"
            />
            <div className="grid grid-cols-2 gap-2">
              <input
                type="text"
                required
                value={newJob.vehicleMakeModel}
                onChange={(e) => setNewJob((s) => ({ ...s, vehicleMakeModel: e.target.value }))}
                placeholder="Toyota Corolla 2019"
                className="w-full min-h-[40px] px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
              />
              <input
                type="text"
                value={newJob.plateNumber}
                onChange={(e) => setNewJob((s) => ({ ...s, plateNumber: e.target.value }))}
                placeholder="Plate (DHA-GA-1234)"
                className="w-full min-h-[40px] px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-mono"
              />
            </div>
            <input
              type="text"
              value={newJob.serviceRequested}
              onChange={(e) => setNewJob((s) => ({ ...s, serviceRequested: e.target.value }))}
              placeholder="Service / Repair work"
              className="w-full min-h-[40px] px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
            />
            <input
              type="number"
              min={0}
              value={newJob.estimatedCost}
              onChange={(e) =>
                setNewJob((s) => ({ ...s, estimatedCost: Number(e.target.value) || 0 }))
              }
              placeholder="Estimated cost BDT"
              className="w-full min-h-[40px] px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-mono"
            />
            <button
              type="submit"
              className="w-full min-h-[42px] rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Open Repair Job</span>
            </button>
          </form>

          <div className="lg:col-span-8 space-y-3">
            {repairJobs.length === 0 ? (
              <div className="p-8 rounded-2xl border border-dashed border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] text-center text-xs text-slate-500">
                No active garage repair jobs yet.
              </div>
            ) : (
              repairJobs.map((job) => (
                <div
                  key={job.id}
                  className="p-4 rounded-2xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="space-y-1">
                    <h4 className="text-sm font-bold text-slate-950 dark:text-white">
                      {job.payload?.vehicleMakeModel || job.title}
                    </h4>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {job.customerName} ({job.customerPhone}) · Plate:{' '}
                      <span className="font-mono">{job.payload?.plateNumber || 'N/A'}</span>
                    </p>
                    <p className="text-xs text-blue-600 dark:text-blue-400 font-medium">
                      {job.payload?.serviceRequested}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="text-xs font-mono font-bold tabular-nums">
                      ৳{(job.amount || 0).toLocaleString()}
                    </span>
                    <select
                      value={job.status}
                      onChange={(e) => void onUpdateRecord({ id: job.id, status: e.target.value })}
                      className="min-h-[34px] px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-semibold"
                    >
                      <option value="checked_in">Checked In</option>
                      <option value="diagnosing">Diagnosing</option>
                      <option value="in_repair">In Repair</option>
                      <option value="ready_for_pickup">Ready for Pickup</option>
                      <option value="delivered">Delivered</option>
                    </select>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* PORTFOLIO PROJECTS FOR AGENCIES / ARCHITECTURE */}
      {activeTab === 'projects' && isAgency && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <form
            onSubmit={handleAddProject}
            className="lg:col-span-4 p-5 rounded-2xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 space-y-3 h-fit"
          >
            <h3 className="text-sm font-bold text-slate-950 dark:text-white">
              Add Showcase Case Study
            </h3>
            <input
              type="text"
              required
              value={newProject.title}
              onChange={(e) => setNewProject((s) => ({ ...s, title: e.target.value }))}
              placeholder="Project title"
              className="w-full min-h-[40px] px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
            />
            <input
              type="text"
              value={newProject.clientCategory}
              onChange={(e) => setNewProject((s) => ({ ...s, clientCategory: e.target.value }))}
              placeholder="Category (Brand Identity / Residential)"
              className="w-full min-h-[40px] px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
            />
            <input
              type="text"
              value={newProject.deliverables}
              onChange={(e) => setNewProject((s) => ({ ...s, deliverables: e.target.value }))}
              placeholder="Deliverables (comma-separated)"
              className="w-full min-h-[40px] px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
            />
            <textarea
              rows={2}
              value={newProject.summary}
              onChange={(e) => setNewProject((s) => ({ ...s, summary: e.target.value }))}
              placeholder="Project overview and outcome"
              className="w-full px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
            />
            <button
              type="submit"
              className="w-full min-h-[42px] rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Save className="w-4 h-4" />
              <span>Save Project</span>
            </button>
          </form>

          <div className="lg:col-span-8 space-y-3">
            {projects.map((p) => (
              <div
                key={p.id}
                className="p-4 rounded-2xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 flex items-start justify-between gap-4"
              >
                <div className="space-y-1">
                  <span className="text-[11px] font-semibold text-blue-600 dark:text-blue-400">
                    {p.clientCategory}
                  </span>
                  <h4 className="text-sm font-bold text-slate-950 dark:text-white">{p.title}</h4>
                  <p className="text-xs text-slate-600 dark:text-slate-400">{p.summary}</p>
                  {p.deliverables && p.deliverables.length > 0 && (
                    <p className="text-[11px] text-slate-500">
                      Deliverables: {p.deliverables.join(' · ')}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() =>
                    void onSaveWorkspace({
                      ...workspace,
                      agencyProjects: projects.filter((pr) => pr.id !== p.id),
                    })
                  }
                  className="p-2 text-slate-400 hover:text-rose-600 cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* SERVICES & STAFF ROSTER */}
      {activeTab === 'services' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="p-5 rounded-2xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 space-y-4">
            <h3 className="text-sm font-bold text-slate-950 dark:text-white">
              {isClinic ? 'Consultation & Visit Types' : 'Service Packages'}
            </h3>
            <form onSubmit={handleAddService} className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <input
                type="text"
                required
                value={newService.name}
                onChange={(e) => setNewService((s) => ({ ...s, name: e.target.value }))}
                placeholder="Service title"
                className="sm:col-span-3 min-h-[38px] px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
              />
              <input
                type="number"
                min={5}
                value={newService.durationMinutes}
                onChange={(e) =>
                  setNewService((s) => ({ ...s, durationMinutes: Number(e.target.value) || 30 }))
                }
                placeholder="Mins"
                className="min-h-[38px] px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-mono"
              />
              <input
                type="number"
                min={0}
                value={newService.price}
                onChange={(e) =>
                  setNewService((s) => ({ ...s, price: Number(e.target.value) || 0 }))
                }
                placeholder="Fee BDT"
                className="min-h-[38px] px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-mono"
              />
              <button
                type="submit"
                className="min-h-[38px] px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
              >
                Add Service
              </button>
            </form>

            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {services.map((srv) => (
                <div key={srv.id} className="py-3 flex items-center justify-between gap-2 text-xs">
                  <div>
                    <p className="font-bold text-slate-900 dark:text-white">{srv.name}</p>
                    <p className="text-slate-500 font-mono tabular-nums">
                      {srv.durationMinutes} mins · ৳{srv.price.toLocaleString()}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      void onSaveWorkspace({
                        ...workspace,
                        serviceOfferings: services.filter((s) => s.id !== srv.id),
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
              {isClinic ? 'Doctor Profiles & Chamber Hours' : 'Team & Specialist Roster'}
            </h3>
            <form onSubmit={handleAddStaff} className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <input
                type="text"
                required
                value={newStaff.name}
                onChange={(e) => setNewStaff((s) => ({ ...s, name: e.target.value }))}
                placeholder="Full name"
                className="min-h-[38px] px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
              />
              <input
                type="text"
                value={newStaff.roleTitle}
                onChange={(e) => setNewStaff((s) => ({ ...s, roleTitle: e.target.value }))}
                placeholder="Role / Title"
                className="min-h-[38px] px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
              />
              <input
                type="text"
                value={newStaff.workingHours}
                onChange={(e) => setNewStaff((s) => ({ ...s, workingHours: e.target.value }))}
                placeholder="Hours (4 PM – 9 PM)"
                className="min-h-[38px] px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
              />
              <button
                type="submit"
                className="min-h-[38px] px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-blue-600 hover:opacity-90 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
              >
                Add Specialist
              </button>
            </form>

            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {staff.map((m) => (
                <div key={m.id} className="py-3 flex items-center justify-between gap-2 text-xs">
                  <div>
                    <p className="font-bold text-slate-900 dark:text-white">{m.name}</p>
                    <p className="text-slate-500">
                      {m.roleTitle} · {m.workingHours}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      void onSaveWorkspace({
                        ...workspace,
                        staffProfiles: staff.filter((x) => x.id !== m.id),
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
      )}
    </div>
  );
};
