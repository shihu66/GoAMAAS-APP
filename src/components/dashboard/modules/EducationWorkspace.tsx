import React, { useState } from 'react';
import { CourseBatchSchedule, CourseProgramItem } from '../../../types';
import { WorkspaceModuleProps } from './RestaurantWorkspace';
import { GraduationCap, Users, CheckSquare, Plus, Trash2, Save } from 'lucide-react';

export const EducationWorkspace: React.FC<WorkspaceModuleProps> = ({
  workspace,
  section,
  records,
  onSaveWorkspace,
  onCreateRecord,
  onUpdateRecord,
  onDeleteRecord,
}) => {
  const [activeTab, setActiveTab] = useState<'students' | 'courses' | 'attendance'>(
    section === 'courses' ? 'courses' : 'students'
  );

  const courses = workspace.courses || [];
  const batches = workspace.batches || [];
  const enrollments = records.filter((r) => r.recordType === 'student_enrollment');
  const attendanceLogs = records.filter((r) => r.recordType === 'attendance_log');

  const [newStudent, setNewStudent] = useState({
    studentName: '',
    studentPhone: '',
    studentEmail: '',
    courseId: courses[0]?.id || '',
    batchId: batches[0]?.id || '',
    paymentStatus: 'pending' as 'pending' | 'partial' | 'paid',
  });

  const [newCourse, setNewCourse] = useState({
    title: '',
    durationLabel: '8 Weeks',
    feeAmount: 7500,
    instructorName: '',
    mode: 'hybrid' as 'in_person' | 'online' | 'hybrid',
    syllabusSummary: '',
  });

  const [newBatch, setNewBatch] = useState({
    courseId: courses[0]?.id || '',
    batchName: '',
    scheduleLabel: 'Sun, Tue & Thu · 7:00 PM',
    seatsTotal: 25,
  });

  const [attSessionDate, setAttSessionDate] = useState(new Date().toISOString().slice(0, 10));
  const [attBatchId, setAttBatchId] = useState(batches[0]?.id || '');

  const handleEnrollStudent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newStudent.studentName.trim() || !newStudent.studentPhone.trim()) return;
    const course = courses.find((c) => c.id === newStudent.courseId);
    const batch = batches.find((b) => b.id === newStudent.batchId);
    const ok = await onCreateRecord({
      recordType: 'student_enrollment',
      title: `${newStudent.studentName.trim()} — ${course?.title || 'Course'}`,
      status: 'enrolled',
      customerName: newStudent.studentName.trim(),
      customerPhone: newStudent.studentPhone.trim(),
      customerEmail: newStudent.studentEmail.trim() || undefined,
      amount: course?.feeAmount || 0,
      paymentStatus: newStudent.paymentStatus,
      payload: {
        courseId: course?.id,
        courseTitle: course?.title,
        batchId: batch?.id,
        batchName: batch?.batchName,
        feeTotal: course?.feeAmount || 0,
      },
    });
    if (ok) {
      setNewStudent((s) => ({ ...s, studentName: '', studentPhone: '', studentEmail: '' }));
    }
  };

  const handleAddCourse = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCourse.title.trim()) return;
    const created: CourseProgramItem = {
      id: `course-${Date.now()}`,
      title: newCourse.title.trim(),
      category: 'Academic Cohort',
      durationLabel: newCourse.durationLabel.trim() || '8 Weeks',
      feeAmount: Number(newCourse.feeAmount) || 0,
      instructorName: newCourse.instructorName.trim() || 'Instructor',
      mode: newCourse.mode,
      syllabusSummary: newCourse.syllabusSummary.trim(),
      available: true,
    };
    await onSaveWorkspace({ ...workspace, courses: [...courses, created] });
    setNewCourse({
      title: '',
      durationLabel: '8 Weeks',
      feeAmount: 7500,
      instructorName: '',
      mode: 'hybrid',
      syllabusSummary: '',
    });
  };

  const handleAddBatch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newBatch.batchName.trim()) return;
    const course = courses.find((c) => c.id === newBatch.courseId) || courses[0];
    const created: CourseBatchSchedule = {
      id: `batch-${Date.now()}`,
      courseId: course?.id || 'course-1',
      courseTitle: course?.title || 'Course Cohort',
      batchName: newBatch.batchName.trim(),
      scheduleLabel: newBatch.scheduleLabel.trim(),
      startDate: new Date().toISOString().slice(0, 10),
      seatsTotal: Number(newBatch.seatsTotal) || 25,
      seatsEnrolled: 0,
      instructorName: course?.instructorName || '',
      status: 'open',
    };
    await onSaveWorkspace({ ...workspace, batches: [...batches, created] });
    setNewBatch((s) => ({ ...s, batchName: '' }));
  };

  const handleMarkAttendance = async (enrollment: typeof enrollments[number], state: 'present' | 'absent' | 'late') => {
    const batch = batches.find((b) => b.id === (attBatchId || enrollment.payload?.batchId));
    await onCreateRecord({
      recordType: 'attendance_log',
      title: `${attSessionDate} · ${enrollment.customerName || enrollment.title} (${state})`,
      status: state,
      customerName: enrollment.customerName,
      scheduledAt: attSessionDate,
      paymentStatus: 'not_required',
      payload: {
        batchId: batch?.id || enrollment.payload?.batchId || 'default',
        batchName: batch?.batchName || enrollment.payload?.batchName || 'Active Batch',
        sessionDate: attSessionDate,
        studentEnrollmentId: enrollment.id,
      },
    });
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 dark:border-slate-800 pb-4">
        <button
          type="button"
          onClick={() => setActiveTab('students')}
          className={`min-h-[38px] px-4 py-2 rounded-xl text-xs font-semibold inline-flex items-center gap-2 cursor-pointer whitespace-nowrap ${
            activeTab === 'students'
              ? 'bg-blue-600 text-white'
              : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
          }`}
        >
          <Users className="w-4 h-4" />
          <span>Students &amp; Fees ({enrollments.length})</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('courses')}
          className={`min-h-[38px] px-4 py-2 rounded-xl text-xs font-semibold inline-flex items-center gap-2 cursor-pointer whitespace-nowrap ${
            activeTab === 'courses'
              ? 'bg-blue-600 text-white'
              : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
          }`}
        >
          <GraduationCap className="w-4 h-4" />
          <span>Courses &amp; Batches ({courses.length} / {batches.length})</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('attendance')}
          className={`min-h-[38px] px-4 py-2 rounded-xl text-xs font-semibold inline-flex items-center gap-2 cursor-pointer whitespace-nowrap ${
            activeTab === 'attendance'
              ? 'bg-blue-600 text-white'
              : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
          }`}
        >
          <CheckSquare className="w-4 h-4" />
          <span>Batch Attendance ({attendanceLogs.length})</span>
        </button>
      </div>

      {/* STUDENTS & FEE TRACKING */}
      {activeTab === 'students' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <form
            onSubmit={handleEnrollStudent}
            className="lg:col-span-4 p-5 rounded-2xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 space-y-3 h-fit"
          >
            <h3 className="text-sm font-bold text-slate-950 dark:text-white">
              Register Student Enrollment
            </h3>
            <input
              type="text"
              required
              value={newStudent.studentName}
              onChange={(e) => setNewStudent((s) => ({ ...s, studentName: e.target.value }))}
              placeholder="Student full name"
              className="w-full min-h-[40px] px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
            />
            <input
              type="tel"
              required
              value={newStudent.studentPhone}
              onChange={(e) => setNewStudent((s) => ({ ...s, studentPhone: e.target.value }))}
              placeholder="Phone number"
              className="w-full min-h-[40px] px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-mono"
            />
            <select
              value={newStudent.courseId}
              onChange={(e) => setNewStudent((s) => ({ ...s, courseId: e.target.value }))}
              className="w-full min-h-[40px] px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
            >
              {courses.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.title} (৳{c.feeAmount.toLocaleString()})
                </option>
              ))}
            </select>
            {batches.length > 0 && (
              <select
                value={newStudent.batchId}
                onChange={(e) => setNewStudent((s) => ({ ...s, batchId: e.target.value }))}
                className="w-full min-h-[40px] px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
              >
                {batches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.batchName} · {b.scheduleLabel}
                  </option>
                ))}
              </select>
            )}
            <select
              value={newStudent.paymentStatus}
              onChange={(e) =>
                setNewStudent((s) => ({
                  ...s,
                  paymentStatus: e.target.value as 'pending' | 'partial' | 'paid',
                }))
              }
              className="w-full min-h-[40px] px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
            >
              <option value="pending">Fee Due</option>
              <option value="partial">Partial Payment</option>
              <option value="paid">Paid in Full</option>
            </select>
            <button
              type="submit"
              className="w-full min-h-[42px] rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Enroll Student</span>
            </button>
          </form>

          <div className="lg:col-span-8 space-y-3">
            {enrollments.length === 0 ? (
              <div className="p-8 rounded-2xl border border-dashed border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] text-center text-xs text-slate-500">
                No enrolled students yet. Student applications from your website appear here automatically.
              </div>
            ) : (
              enrollments.map((st) => (
                <div
                  key={st.id}
                  className="p-4 rounded-2xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="space-y-1">
                    <span className="text-[11px] font-semibold text-blue-600 dark:text-blue-400">
                      {st.payload?.courseTitle || 'Course Cohort'} · {st.payload?.batchName || 'Open Batch'}
                    </span>
                    <h4 className="text-sm font-bold text-slate-950 dark:text-white">
                      {st.customerName || st.title}
                    </h4>
                    <p className="text-xs font-mono text-slate-500 dark:text-slate-400">
                      {st.customerPhone} {st.customerEmail ? `· ${st.customerEmail}` : ''}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <span className="text-xs font-mono font-bold tabular-nums">
                      ৳{(st.amount || 0).toLocaleString()}
                    </span>
                    <select
                      value={st.paymentStatus}
                      onChange={(e) =>
                        void onUpdateRecord({
                          id: st.id,
                          paymentStatus: e.target.value as 'pending' | 'partial' | 'paid',
                        })
                      }
                      className="min-h-[34px] px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-semibold"
                    >
                      <option value="pending">Fee Due</option>
                      <option value="partial">Partial</option>
                      <option value="paid">Fee Paid</option>
                    </select>
                    <button
                      type="button"
                      onClick={() => void onDeleteRecord(st.id)}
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

      {/* COURSES & BATCHES */}
      {activeTab === 'courses' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="p-5 rounded-2xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 space-y-4">
            <h3 className="text-sm font-bold text-slate-950 dark:text-white">Courses &amp; Tuition</h3>
            <form onSubmit={handleAddCourse} className="space-y-2">
              <input
                type="text"
                required
                value={newCourse.title}
                onChange={(e) => setNewCourse((s) => ({ ...s, title: e.target.value }))}
                placeholder="Course title"
                className="w-full min-h-[38px] px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
              />
              <div className="grid grid-cols-3 gap-2">
                <input
                  type="text"
                  value={newCourse.durationLabel}
                  onChange={(e) => setNewCourse((s) => ({ ...s, durationLabel: e.target.value }))}
                  placeholder="10 Weeks"
                  className="min-h-[38px] px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
                />
                <input
                  type="number"
                  min={0}
                  value={newCourse.feeAmount}
                  onChange={(e) =>
                    setNewCourse((s) => ({ ...s, feeAmount: Number(e.target.value) || 0 }))
                  }
                  placeholder="Fee"
                  className="min-h-[38px] px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-mono"
                />
                <button
                  type="submit"
                  className="min-h-[38px] px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold inline-flex items-center justify-center gap-1 cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>Add</span>
                </button>
              </div>
            </form>

            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {courses.map((c) => (
                <div key={c.id} className="py-3 flex items-center justify-between gap-2 text-xs">
                  <div>
                    <p className="font-bold text-slate-900 dark:text-white">{c.title}</p>
                    <p className="text-slate-500 font-mono tabular-nums">
                      {c.durationLabel} · ৳{c.feeAmount.toLocaleString()} · {c.mode}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      void onSaveWorkspace({
                        ...workspace,
                        courses: courses.filter((x) => x.id !== c.id),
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
              Batches &amp; Seat Capacity
            </h3>
            <form onSubmit={handleAddBatch} className="space-y-2">
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  required
                  value={newBatch.batchName}
                  onChange={(e) => setNewBatch((s) => ({ ...s, batchName: e.target.value }))}
                  placeholder="Batch name (e.g. Batch 15)"
                  className="min-h-[38px] px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
                />
                <input
                  type="number"
                  min={1}
                  value={newBatch.seatsTotal}
                  onChange={(e) =>
                    setNewBatch((s) => ({ ...s, seatsTotal: Number(e.target.value) || 25 }))
                  }
                  placeholder="Total seats"
                  className="min-h-[38px] px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-mono"
                />
              </div>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={newBatch.scheduleLabel}
                  onChange={(e) => setNewBatch((s) => ({ ...s, scheduleLabel: e.target.value }))}
                  placeholder="Schedule timing"
                  className="flex-1 min-h-[38px] px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
                />
                <button
                  type="submit"
                  className="min-h-[38px] px-4 py-1.5 rounded-lg bg-slate-900 dark:bg-blue-600 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                >
                  Add Batch
                </button>
              </div>
            </form>

            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {batches.map((b) => (
                <div key={b.id} className="py-3 flex items-center justify-between gap-2 text-xs">
                  <div>
                    <p className="font-bold text-slate-900 dark:text-white">{b.batchName}</p>
                    <p className="text-slate-500">
                      {b.scheduleLabel} ·{' '}
                      <span className="font-mono tabular-nums">
                        {b.seatsEnrolled}/{b.seatsTotal} seats
                      </span>
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      void onSaveWorkspace({
                        ...workspace,
                        batches: batches.filter((x) => x.id !== b.id),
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

      {/* ATTENDANCE TRACKER */}
      {activeTab === 'attendance' && (
        <div className="p-5 rounded-2xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-slate-950 dark:text-white">
                Mark Session Attendance
              </h3>
              <p className="text-xs text-slate-500">
                Select session date and mark Present / Late / Absent for enrolled students.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <input
                type="date"
                value={attSessionDate}
                onChange={(e) => setAttSessionDate(e.target.value)}
                className="min-h-[38px] px-3 py-1.5 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-mono"
              />
              {batches.length > 0 && (
                <select
                  value={attBatchId}
                  onChange={(e) => setAttBatchId(e.target.value)}
                  className="min-h-[38px] px-3 py-1.5 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
                >
                  {batches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.batchName}
                    </option>
                  ))}
                </select>
              )}
            </div>
          </div>

          {enrollments.length === 0 ? (
            <p className="text-xs text-slate-500 py-4 text-center">
              Enroll students first to mark daily batch attendance.
            </p>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {enrollments.map((st) => {
                const todayLog = attendanceLogs.find(
                  (log) =>
                    log.payload?.studentEnrollmentId === st.id &&
                    log.payload?.sessionDate === attSessionDate
                );
                return (
                  <div
                    key={st.id}
                    className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                  >
                    <div>
                      <span className="font-bold text-slate-900 dark:text-white">
                        {st.customerName || st.title}
                      </span>
                      <span className="text-slate-500 ml-2">
                        {st.payload?.batchName || 'General Cohort'}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {(['present', 'late', 'absent'] as const).map((state) => (
                        <button
                          key={state}
                          type="button"
                          onClick={() => void handleMarkAttendance(st, state)}
                          className={`min-h-[32px] px-3 py-1 rounded-lg font-semibold capitalize cursor-pointer ${
                            todayLog?.status === state
                              ? state === 'present'
                                ? 'bg-emerald-600 text-white'
                                : state === 'late'
                                  ? 'bg-amber-600 text-white'
                                  : 'bg-rose-600 text-white'
                              : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                          }`}
                        >
                          {state}
                        </button>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
