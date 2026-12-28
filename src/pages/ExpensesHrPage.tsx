import React, { useEffect, useState } from 'react';
import { Receipt, Users, CalendarCheck, Lock, Printer, Plus, Trash2, Upload, Edit3, X, FileSpreadsheet } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { formatDateTime, formatIQD } from '../lib/format';
import type { AuthUser, ReceiptData, Tenant } from '../types';
import { ReceiptModal } from '../components/ReceiptModal';

interface ExpensesHrPageProps {
  user: AuthUser;
  tenant: Tenant | null;
}

export const ExpensesHrPage: React.FC<ExpensesHrPageProps> = ({ user, tenant }) => {
  const [tab, setTab] = useState<'expenses' | 'employees' | 'attendance' | 'zreport'>('expenses');
  const [data, setData] = useState<any>({ employees: [], attendance: [], expenses: [], shifts: [] });
  const [expForm, setExpForm] = useState({
    title: '',
    category: 'نثرية',
    amount: 0,
    receipt_image: '',
    notes: '',
  });
  const [empForm, setEmpForm] = useState({
    name: '',
    phone: '',
    position: 'موظف مبيعات',
    base_salary: 650000,
  });
  const [attForm, setAttForm] = useState({
    employee_id: '',
    date: new Date().toISOString().slice(0, 10),
    status: 'present',
    notes: '',
  });
  const [actualCash, setActualCash] = useState<number>(0);
  const [openingCash, setOpeningCash] = useState<number>(250000);
  const [zReport, setZReport] = useState<any>(null);
  const [editShift, setEditShift] = useState<any>(null);
  const [voucher, setVoucher] = useState<ReceiptData | null>(null);
  const [payrollOpen, setPayrollOpen] = useState(false);
  const [msg, setMsg] = useState('');

  const load = () => {
    apiFetch('/api/hr').then((d) => {
      setData(d);
      const open = (d.shifts || []).find((s: any) => s.status === 'open');
      if (open) setActualCash(open.expected_cash);
    });
  };

  useEffect(() => {
    load();
  }, []);

  const handleImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => setExpForm((f) => ({ ...f, receipt_image: String(reader.result || '') }));
    reader.readAsDataURL(file);
  };

  const addExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiFetch('/api/hr/expenses', { method: 'POST', body: JSON.stringify(expForm) });
      setExpForm({ title: '', category: 'نثرية', amount: 0, receipt_image: '', notes: '' });
      setMsg('تم تسجيل المصروف وإصدار الوصل بنجاح');
      if (res.voucher) setVoucher(res.voucher);
      load();
    } catch (err: any) {
      setMsg(err.message);
    }
  };

  const paySalary = async (emp: any) => {
    try {
      const res = await apiFetch(`/api/hr/employees/${emp.id}/pay-salary`, {
        method: 'POST',
        body: JSON.stringify({ amount: emp.base_salary, notes: 'راتب شهري' }),
      });
      if (res.voucher) setVoucher(res.voucher);
      setMsg(`تم صرف راتب ${emp.name} وإصدار الوصل`);
      load();
    } catch (err: any) {
      setMsg(err.message);
    }
  };

  const reprintExpense = (ex: any) => {
    setVoucher({
      receipt_no: ex.voucher_no || `EXP-${ex.id}`,
      payment_type:
        ex.category === 'مشتريات'
          ? 'purchase_voucher'
          : ex.category === 'رواتب'
          ? 'salary_voucher'
          : 'expense_voucher',
      total_amount: Number(ex.amount),
      paid_amount: Number(ex.amount),
      remaining_amount: 0,
      cashier_name: ex.created_by || user.name,
      created_at: ex.created_at,
      customer: { name: ex.title, phone: ex.notes || ex.category },
      items: [
        {
          product_name: `${ex.category}: ${ex.title}`,
          qty: 1,
          unit_price: Number(ex.amount),
          line_total: Number(ex.amount),
        },
      ],
    });
  };

  const addEmployee = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/hr/employees', { method: 'POST', body: JSON.stringify(empForm) });
      setEmpForm({ name: '', phone: '', position: 'موظف مبيعات', base_salary: 650000 });
      load();
    } catch (err: any) {
      setMsg(err.message);
    }
  };

  const deleteEmployee = async (id: number) => {
    if (!confirm('حذف سجل الموظف؟')) return;
    await apiFetch(`/api/hr/employees/${id}`, { method: 'DELETE' });
    load();
  };

  const addAttendance = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiFetch('/api/hr/attendance', { method: 'POST', body: JSON.stringify(attForm) });
    setMsg('تم تسجيل الحضور');
    load();
  };

  const openShift = async (forceNew = false) => {
    try {
      await apiFetch('/api/hr/shifts/open', {
        method: 'POST',
        body: JSON.stringify({ opening_cash: openingCash, force_new: forceNew }),
      });
      setMsg('تم فتح وردية جديدة بنجاح');
      load();
    } catch (err: any) {
      setMsg(err.message);
    }
  };

  const saveShiftEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editShift) return;
    try {
      await apiFetch(`/api/hr/shifts/${editShift.id}`, {
        method: 'PUT',
        body: JSON.stringify(editShift),
      });
      setEditShift(null);
      setMsg('تم تعديل بيانات الوردية بنجاح');
      load();
    } catch (err: any) {
      setMsg(err.message);
    }
  };

  const closeShift = async () => {
    const res = await apiFetch('/api/hr/shifts/close', {
      method: 'POST',
      body: JSON.stringify({ actual_cash: actualCash }),
    });
    setZReport(res.z_report);
    load();
  };

  const openShiftObj = (data.shifts || []).find((s: any) => s.status === 'open');

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2 rounded-xl border border-gray-200 bg-white p-3 shadow-sm dark:border-gray-800 dark:bg-[#1F2937]">
        {[
          { id: 'expenses', label: 'المصروفات النثرية', icon: <Receipt className="h-4 w-4" /> },
          { id: 'employees', label: 'الموظفون والرواتب', icon: <Users className="h-4 w-4" /> },
          { id: 'attendance', label: 'الحضور والغياب', icon: <CalendarCheck className="h-4 w-4" /> },
          { id: 'zreport', label: 'إغلاق الوردية (Z-Report)', icon: <Lock className="h-4 w-4" /> },
        ].map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id as any)}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold ${
              tab === t.id
                ? 'bg-brand-600 text-white'
                : 'bg-gray-50 text-gray-600 hover:bg-gray-100 dark:bg-gray-800 dark:text-gray-300'
            }`}
          >
            {t.icon}
            {t.label}
          </button>
        ))}
      </div>

      {msg && (
        <div className="rounded-xl border border-brand-200 bg-brand-50 px-4 py-2 text-xs text-brand-800 dark:border-brand-900/40 dark:bg-brand-900/20 dark:text-brand-300">
          {msg}
        </div>
      )}

      {/* Expenses Tab */}
      {tab === 'expenses' && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
          <form
            onSubmit={addExpense}
            className="space-y-3 rounded-xl border border-gray-200 bg-white p-5 text-xs shadow-sm dark:border-gray-800 dark:bg-[#1F2937]"
          >
            <h3 className="text-sm font-bold">تسجيل مصروف جديد</h3>
            <div>
              <label className="mb-1 block font-medium">البيان / العنوان</label>
              <input
                required
                value={expForm.title}
                onChange={(e) => setExpForm({ ...expForm, title: e.target.value })}
                placeholder="مثال: فاتورة كهرباء / قرطاسية"
                className="w-full rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 dark:border-gray-700 dark:bg-gray-800"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="mb-1 block font-medium">التصنيف</label>
                <select
                  value={expForm.category}
                  onChange={(e) => setExpForm({ ...expForm, category: e.target.value })}
                  className="w-full rounded-lg border border-gray-200 bg-gray-50 px-2.5 py-2 dark:border-gray-700 dark:bg-gray-800"
                >
                  <option value="نثرية">نثرية (وصل مصروفات)</option>
                  <option value="مشتريات">مشتريات (وصل شراء)</option>
                  <option value="تشغيل">تشغيل</option>
                  <option value="إيجار">إيجار</option>
                  <option value="رواتب">رواتب</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block font-medium">المبلغ (د.ع)</label>
                <input
                  type="number"
                  required
                  min={1}
                  value={expForm.amount || ''}
                  onChange={(e) => setExpForm({ ...expForm, amount: Number(e.target.value) })}
                  className="tabular-nums w-full rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 dark:border-gray-700 dark:bg-gray-800"
                />
              </div>
            </div>
            <div>
              <label className="mb-1 block font-medium">إرفاق صورة الوصل (اختياري)</label>
              <label className="flex cursor-pointer items-center justify-center gap-2 rounded-lg border border-dashed border-gray-300 bg-gray-50 py-2.5 text-gray-500 hover:bg-gray-100 dark:border-gray-700 dark:bg-gray-800">
                <Upload className="h-4 w-4" />
                <span>{expForm.receipt_image ? 'تم إرفاق الصورة' : 'اختر صورة الوصل'}</span>
                <input type="file" accept="image/*" className="hidden" onChange={handleImageUpload} />
              </label>
            </div>
            <button
              type="submit"
              className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-brand-600 py-2.5 font-semibold text-white hover:bg-brand-700"
            >
              <Plus className="h-4 w-4" />
              حفظ المصروف
            </button>
          </form>

          <div className="overflow-x-auto rounded-xl border border-gray-200 bg-white shadow-sm dark:border-gray-800 dark:bg-[#1F2937] lg:col-span-2">
            <table className="w-full text-right text-xs">
              <thead className="border-b border-gray-200 bg-gray-50 text-gray-500 dark:border-gray-800 dark:bg-gray-800/60">
                <tr>
                  <th className="px-4 py-3">البيان</th>
                  <th className="px-4 py-3">التصنيف</th>
                  <th className="px-4 py-3">المبلغ</th>
                  <th className="px-4 py-3">المرفق</th>
                  <th className="px-4 py-3">التاريخ</th>
                  <th className="px-4 py-3 text-left">طباعة الوصل</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
                {(data.expenses || []).map((ex: any) => (
                  <tr key={ex.id}>
                    <td className="px-4 py-3 font-semibold">{ex.title}</td>
                    <td className="px-4 py-3 text-gray-500">{ex.category}</td>
                    <td className="tabular-nums px-4 py-3 font-bold text-red-600">
                      {formatIQD(ex.amount)}
                    </td>
                    <td className="px-4 py-3">
                      {ex.receipt_image ? (
                        <a
                          href={ex.receipt_image}
                          target="_blank"
                          rel="noreferrer"
                          className="text-brand-600 underline"
                        >
                          عرض الوصل
                        </a>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td className="tabular-nums px-4 py-3 text-gray-400">
                      {formatDateTime(ex.created_at)}
                    </td>
                    <td className="px-4 py-3 text-left">
                      <button
                        onClick={() => reprintExpense(ex)}
                        className="inline-flex items-center gap-1 rounded-lg bg-gray-100 px-2.5 py-1 text-[11px] font-semibold text-gray-700 hover:bg-brand-50 hover:text-brand-700 dark:bg-gray-800 dark:text-gray-200"
                      >
                        <Printer className="h-3.5 w-3.5" />
                        طباعة
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Employees Tab */}
      {tab === 'employees' && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
          {user.role === 'manager' && (
            <form
              onSubmit={addEmployee}
              className="space-y-3 rounded-xl border border-gray-200 bg-white p-5 text-xs shadow-sm dark:border-gray-800 dark:bg-[#1F2937]"
            >
              <h3 className="text-sm font-bold">إضافة موظف جديد</h3>
              <input
                required
                placeholder="الاسم الكامل"
                value={empForm.name}
                onChange={(e) => setEmpForm({ ...empForm, name: e.target.value })}
                className="w-full rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 dark:border-gray-700 dark:bg-gray-800"
              />
              <input
                placeholder="رقم الهاتف"
                value={empForm.phone}
                onChange={(e) => setEmpForm({ ...empForm, phone: e.target.value })}
                className="tabular-nums w-full rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 dark:border-gray-700 dark:bg-gray-800"
              />
              <input
                placeholder="المنصب الوظيفي"
                value={empForm.position}
                onChange={(e) => setEmpForm({ ...empForm, position: e.target.value })}
                className="w-full rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 dark:border-gray-700 dark:bg-gray-800"
              />
              <input
                type="number"
                placeholder="الراتب الشهري (د.ع)"
                value={empForm.base_salary}
                onChange={(e) => setEmpForm({ ...empForm, base_salary: Number(e.target.value) })}
                className="tabular-nums w-full rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 dark:border-gray-700 dark:bg-gray-800"
              />
              <button
                type="submit"
                className="w-full rounded-lg bg-brand-600 py-2.5 font-semibold text-white hover:bg-brand-700"
              >
                إضافة الموظف
              </button>
            </form>
          )}

          <div
            className={`overflow-x-auto rounded-xl border border-gray-200 bg-white shadow-sm dark:border-gray-800 dark:bg-[#1F2937] ${
              user.role === 'manager' ? 'lg:col-span-2' : 'lg:col-span-3'
            }`}
          >
            <div className="flex items-center justify-between border-b border-gray-100 px-4 py-3 dark:border-gray-800">
              <span className="text-xs font-bold">قائمة الموظفين والرواتب</span>
              <button
                onClick={() => setPayrollOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-brand-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-700"
              >
                <FileSpreadsheet className="h-3.5 w-3.5" />
                إنشاء وطباعة بودرة الرواتب
              </button>
            </div>
            <table className="w-full text-right text-xs">
              <thead className="border-b border-gray-200 bg-gray-50 text-gray-500 dark:border-gray-800 dark:bg-gray-800/60">
                <tr>
                  <th className="px-4 py-3">الاسم</th>
                  <th className="px-4 py-3">المنصب</th>
                  <th className="px-4 py-3">الهاتف</th>
                  <th className="px-4 py-3">الراتب</th>
                  <th className="px-4 py-3 text-left">إجراءات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
                {(data.employees || []).map((em: any) => (
                  <tr key={em.id}>
                    <td className="px-4 py-3 font-semibold">{em.name}</td>
                    <td className="px-4 py-3">{em.position}</td>
                    <td className="tabular-nums px-4 py-3">{em.phone}</td>
                    <td className="tabular-nums px-4 py-3 font-bold text-brand-700 dark:text-brand-400">
                      {formatIQD(em.base_salary)}
                    </td>
                    <td className="px-4 py-3 text-left">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          onClick={() => paySalary(em)}
                          className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700"
                        >
                          <Printer className="h-3 w-3" />
                          صرف وطباعة راتب
                        </button>
                        {user.role === 'manager' && (
                          <button
                            onClick={() => deleteEmployee(em.id)}
                            className="rounded p-1 text-gray-400 hover:text-red-600"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Attendance Tab */}
      {tab === 'attendance' && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
          <form
            onSubmit={addAttendance}
            className="space-y-3 rounded-xl border border-gray-200 bg-white p-5 text-xs shadow-sm dark:border-gray-800 dark:bg-[#1F2937]"
          >
            <h3 className="text-sm font-bold">تسجيل حضور / غياب يومي</h3>
            <select
              required
              value={attForm.employee_id}
              onChange={(e) => setAttForm({ ...attForm, employee_id: e.target.value })}
              className="w-full rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 dark:border-gray-700 dark:bg-gray-800"
            >
              <option value="">-- اختر الموظف --</option>
              {(data.employees || []).map((em: any) => (
                <option key={em.id} value={em.id}>
                  {em.name}
                </option>
              ))}
            </select>
            <input
              type="date"
              value={attForm.date}
              onChange={(e) => setAttForm({ ...attForm, date: e.target.value })}
              className="tabular-nums w-full rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 dark:border-gray-700 dark:bg-gray-800"
            />
            <select
              value={attForm.status}
              onChange={(e) => setAttForm({ ...attForm, status: e.target.value })}
              className="w-full rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 dark:border-gray-700 dark:bg-gray-800"
            >
              <option value="present">حاضر</option>
              <option value="late">تأخير</option>
              <option value="absent">غائب</option>
              <option value="leave">إجازة</option>
            </select>
            <button
              type="submit"
              className="w-full rounded-lg bg-brand-600 py-2.5 font-semibold text-white hover:bg-brand-700"
            >
              تسجيل الحالة
            </button>
          </form>

          <div className="overflow-x-auto rounded-xl border border-gray-200 bg-white shadow-sm dark:border-gray-800 dark:bg-[#1F2937] lg:col-span-2">
            <table className="w-full text-right text-xs">
              <thead className="border-b border-gray-200 bg-gray-50 text-gray-500 dark:border-gray-800 dark:bg-gray-800/60">
                <tr>
                  <th className="px-4 py-3">الموظف</th>
                  <th className="px-4 py-3">التاريخ</th>
                  <th className="px-4 py-3">الحالة</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
                {(data.attendance || []).map((a: any) => (
                  <tr key={a.id}>
                    <td className="px-4 py-3 font-semibold">{a.employee_name}</td>
                    <td className="tabular-nums px-4 py-3">{a.date}</td>
                    <td className="px-4 py-3">
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                          a.status === 'present'
                            ? 'bg-emerald-50 text-emerald-700'
                            : a.status === 'absent'
                            ? 'bg-red-50 text-red-700'
                            : 'bg-amber-50 text-amber-700'
                        }`}
                      >
                        {a.status === 'present'
                          ? 'حاضر'
                          : a.status === 'absent'
                          ? 'غائب'
                          : a.status === 'late'
                          ? 'تأخير'
                          : 'إجازة'}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Z-Report Tab */}
      {tab === 'zreport' && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <div className="rounded-xl border border-gray-200 bg-white p-5 text-xs shadow-sm dark:border-gray-800 dark:bg-[#1F2937]">
            {openShiftObj ? (
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-bold">الوردية المفتوحة الحالية</h3>
                  <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700">
                    مفتوحة
                  </span>
                </div>
                <div className="space-y-2 rounded-xl bg-gray-50 p-4 dark:bg-gray-800/60">
                  <div className="flex justify-between">
                    <span>رصيد الافتتاح:</span>
                    <strong className="tabular-nums">{formatIQD(openShiftObj.opening_cash)}</strong>
                  </div>
                  <div className="flex justify-between">
                    <span>مبيعات الكاشير النقدية:</span>
                    <strong className="tabular-nums text-emerald-600">
                      +{formatIQD(openShiftObj.cash_sales)}
                    </strong>
                  </div>
                  <div className="flex justify-between">
                    <span>تحصيلات الأقساط:</span>
                    <strong className="tabular-nums text-emerald-600">
                      +{formatIQD(openShiftObj.installment_collections)}
                    </strong>
                  </div>
                  <div className="flex justify-between">
                    <span>المصروفات المسحوبة:</span>
                    <strong className="tabular-nums text-red-600">
                      -{formatIQD(openShiftObj.expenses_total)}
                    </strong>
                  </div>
                  <div className="flex justify-between border-t border-gray-200 pt-2 text-sm font-bold dark:border-gray-700">
                    <span>النقد المتوقع في الصندوق:</span>
                    <span className="tabular-nums text-brand-700 dark:text-brand-400">
                      {formatIQD(openShiftObj.expected_cash)}
                    </span>
                  </div>
                </div>

                <div>
                  <label className="mb-1 block font-medium">الجرد الفعلي للنقد (د.ع)</label>
                  <input
                    type="number"
                    value={actualCash}
                    onChange={(e) => setActualCash(Number(e.target.value))}
                    className="tabular-nums w-full rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-sm font-bold dark:border-gray-700 dark:bg-gray-800"
                  />
                </div>
                <button
                  onClick={closeShift}
                  className="w-full rounded-xl bg-plum-600 py-3 text-sm font-bold text-white hover:bg-plum-700"
                >
                  إغلاق الوردية وإصدار تقرير Z-Report
                </button>
                {user.role === 'manager' && (
                  <div className="flex gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() => setEditShift(openShiftObj)}
                      className="flex-1 rounded-xl border border-gray-200 bg-gray-50 py-2.5 text-xs font-semibold text-gray-700 hover:bg-gray-100 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-200"
                    >
                      تعديل الوردية الحالية
                    </button>
                    <button
                      type="button"
                      onClick={() => openShift(true)}
                      className="flex-1 rounded-xl bg-brand-600 py-2.5 text-xs font-semibold text-white hover:bg-brand-700"
                    >
                      فتح وردية جديدة الآن
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-4">
                <h3 className="text-sm font-bold">فتح وردية صندوق جديدة</h3>
                <div>
                  <label className="mb-1 block font-medium">الرصيد الافتتاحي (د.ع)</label>
                  <input
                    type="number"
                    value={openingCash}
                    onChange={(e) => setOpeningCash(Number(e.target.value))}
                    className="tabular-nums w-full rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 dark:border-gray-700 dark:bg-gray-800"
                  />
                </div>
                <button
                  onClick={() => openShift(false)}
                  className="w-full rounded-xl bg-brand-600 py-3 text-sm font-bold text-white hover:bg-brand-700"
                >
                  فتح الوردية الآن
                </button>
              </div>
            )}
          </div>

          {zReport && (
            <div
              id="printable-zreport"
              className="rounded-xl border border-gray-200 bg-white p-5 text-xs shadow-sm dark:border-gray-800 dark:bg-[#1F2937]"
            >
              <div className="mb-4 flex items-center justify-between border-b border-dashed pb-3">
                <div>
                  <h3 className="text-sm font-bold">تقرير إغلاق الوردية (Z-Report)</h3>
                  <p className="text-gray-400">{tenant?.name}</p>
                </div>
                <button
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1 rounded-lg bg-brand-600 px-3 py-1.5 text-white"
                >
                  <Printer className="h-3.5 w-3.5" />
                  طباعة
                </button>
              </div>
              <div className="space-y-2">
                <div className="flex justify-between">
                  <span>المتوقع بالنظام:</span>
                  <strong className="tabular-nums">{formatIQD(zReport.expected_cash)}</strong>
                </div>
                <div className="flex justify-between">
                  <span>الجرد الفعلي:</span>
                  <strong className="tabular-nums">{formatIQD(zReport.actual_cash)}</strong>
                </div>
                <div className="flex justify-between border-t pt-2">
                  <span>الفرق (العجز / الزيادة):</span>
                  <strong
                    className={`tabular-nums ${
                      zReport.variance === 0 ? 'text-emerald-600' : 'text-red-600'
                    }`}
                  >
                    {formatIQD(zReport.variance)}
                  </strong>
                </div>
              </div>
            </div>
          )}

          {/* Shifts History Table with Manager Edit */}
          <div className="overflow-x-auto rounded-xl border border-gray-200 bg-white shadow-sm dark:border-gray-800 dark:bg-[#1F2937] lg:col-span-2">
            <div className="border-b border-gray-100 px-4 py-3 text-xs font-bold dark:border-gray-800">
              سجل الورديات
            </div>
            <table className="w-full text-right text-xs">
              <thead className="border-b border-gray-200 bg-gray-50 text-gray-500 dark:border-gray-800 dark:bg-gray-800/60">
                <tr>
                  <th className="px-4 py-3">الكاشير</th>
                  <th className="px-4 py-3">الافتتاح</th>
                  <th className="px-4 py-3">المبيعات النقدية</th>
                  <th className="px-4 py-3">المصروفات</th>
                  <th className="px-4 py-3">المتوقع</th>
                  <th className="px-4 py-3">الحالة</th>
                  {user.role === 'manager' && <th className="px-4 py-3 text-left">تعديل</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
                {(data.shifts || []).map((sh: any) => (
                  <tr key={sh.id}>
                    <td className="px-4 py-3 font-semibold">{sh.cashier_name}</td>
                    <td className="tabular-nums px-4 py-3">{formatIQD(sh.opening_cash)}</td>
                    <td className="tabular-nums px-4 py-3 text-emerald-600">{formatIQD(sh.cash_sales)}</td>
                    <td className="tabular-nums px-4 py-3 text-red-600">{formatIQD(sh.expenses_total)}</td>
                    <td className="tabular-nums px-4 py-3 font-bold">{formatIQD(sh.expected_cash)}</td>
                    <td className="px-4 py-3">
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                          sh.status === 'open'
                            ? 'bg-emerald-50 text-emerald-700'
                            : 'bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-300'
                        }`}
                      >
                        {sh.status === 'open' ? 'مفتوحة' : 'مغلقة'}
                      </span>
                    </td>
                    {user.role === 'manager' && (
                      <td className="px-4 py-3 text-left">
                        <button
                          onClick={() => setEditShift({ ...sh })}
                          className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-brand-600 hover:bg-brand-50 dark:hover:bg-gray-800"
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                          تعديل
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {editShift && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl border border-gray-200 bg-white p-5 shadow-xl dark:border-gray-700 dark:bg-[#1F2937]">
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-sm font-bold">تعديل الوردية #{editShift.id}</h3>
              <button onClick={() => setEditShift(null)}>
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={saveShiftEdit} className="space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block font-medium">رصيد الافتتاح</label>
                  <input
                    type="number"
                    value={editShift.opening_cash}
                    onChange={(e) => setEditShift({ ...editShift, opening_cash: Number(e.target.value) })}
                    className="tabular-nums w-full rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 dark:border-gray-700 dark:bg-gray-800"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium">المبيعات النقدية</label>
                  <input
                    type="number"
                    value={editShift.cash_sales}
                    onChange={(e) => setEditShift({ ...editShift, cash_sales: Number(e.target.value) })}
                    className="tabular-nums w-full rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 dark:border-gray-700 dark:bg-gray-800"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium">تحصيلات الأقساط</label>
                  <input
                    type="number"
                    value={editShift.installment_collections}
                    onChange={(e) =>
                      setEditShift({ ...editShift, installment_collections: Number(e.target.value) })
                    }
                    className="tabular-nums w-full rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 dark:border-gray-700 dark:bg-gray-800"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium">المصروفات</label>
                  <input
                    type="number"
                    value={editShift.expenses_total}
                    onChange={(e) =>
                      setEditShift({ ...editShift, expenses_total: Number(e.target.value) })
                    }
                    className="tabular-nums w-full rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 dark:border-gray-700 dark:bg-gray-800"
                  />
                </div>
              </div>
              <div>
                <label className="mb-1 block font-medium">حالة الوردية</label>
                <select
                  value={editShift.status}
                  onChange={(e) => setEditShift({ ...editShift, status: e.target.value })}
                  className="w-full rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 dark:border-gray-700 dark:bg-gray-800"
                >
                  <option value="open">مفتوحة</option>
                  <option value="closed">مغلقة</option>
                </select>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditShift(null)}
                  className="rounded-lg border border-gray-200 px-4 py-2 dark:border-gray-700"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  className="rounded-lg bg-brand-600 px-5 py-2 font-semibold text-white hover:bg-brand-700"
                >
                  حفظ التعديلات
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {/* Printable Payroll Sheet (بودرة رواتب) */}
      {payrollOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <div className="max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-2xl border border-gray-200 bg-white shadow-2xl dark:border-gray-700 dark:bg-gray-800">
            <div className="sticky top-0 z-10 flex items-center justify-between border-b border-gray-100 bg-gray-50 px-6 py-3.5 dark:border-gray-700 dark:bg-gray-900">
              <h3 className="text-sm font-bold">بودرة الرواتب الشهرية</h3>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-brand-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-brand-700"
                >
                  <Printer className="h-3.5 w-3.5" />
                  طباعة البودرة
                </button>
                <button
                  onClick={() => setPayrollOpen(false)}
                  className="rounded-xl p-1.5 text-gray-500 hover:bg-gray-200"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div id="printable-payroll" className="space-y-5 bg-white p-6 text-xs text-gray-900">
              <div className="flex items-center justify-between rounded-2xl bg-gradient-to-l from-[#0F766E] to-[#115E59] p-5 text-white">
                <div>
                  <h2 className="text-lg font-bold">{tenant?.name}</h2>
                  <p className="mt-0.5 text-teal-100">بودرة الرواتب الشهرية للموظفين</p>
                </div>
                <div className="tabular-nums text-left text-xs text-teal-100">
                  التاريخ: {new Date().toISOString().slice(0, 10)}
                </div>
              </div>

              <table className="w-full border border-gray-200 text-right">
                <thead className="bg-gray-100 text-gray-600">
                  <tr>
                    <th className="px-3 py-2">#</th>
                    <th className="px-3 py-2">اسم الموظف</th>
                    <th className="px-3 py-2">المنصب الوظيفي</th>
                    <th className="px-3 py-2">الراتب المستحق</th>
                    <th className="px-3 py-2">توقيع المستلم</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {(data.employees || []).map((em: any, idx: number) => (
                    <tr key={em.id}>
                      <td className="tabular-nums px-3 py-2.5">{idx + 1}</td>
                      <td className="px-3 py-2.5 font-semibold">{em.name}</td>
                      <td className="px-3 py-2.5">{em.position}</td>
                      <td className="tabular-nums px-3 py-2.5 font-bold">{formatIQD(em.base_salary)}</td>
                      <td className="px-3 py-2.5 text-gray-400">......................</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot className="bg-gray-50 font-bold">
                  <tr>
                    <td colSpan={3} className="px-3 py-2.5">الإجمالي الكلي للرواتب</td>
                    <td className="tabular-nums px-3 py-2.5 text-brand-700">
                      {formatIQD((data.employees || []).reduce((s: number, e: any) => s + Number(e.base_salary || 0), 0))}
                    </td>
                    <td />
                  </tr>
                </tfoot>
              </table>

              <div className="border-t border-dashed pt-3 text-center text-[11px] text-gray-500">
                تمت الطباعة عبر <span className="font-bold text-[#0F766E]">نظام محاسبي</span>
              </div>
            </div>
          </div>
        </div>
      )}

      <ReceiptModal receipt={voucher} tenant={tenant} onClose={() => setVoucher(null)} />
    </div>
  );
};
