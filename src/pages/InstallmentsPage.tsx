import React, { useEffect, useState } from 'react';
import {
  UserPlus,
  FileSpreadsheet,
  CheckCircle2,
  X,
  ShieldAlert,
  Receipt,
  AlertTriangle,
  Wallet,
  CalendarClock,
  Printer,
  Trash2,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import { exportPaidInstallmentsToExcel } from '../lib/excel';
import { formatDate, formatDateTime, formatIQD } from '../lib/format';
import type { AuthUser, Customer, ReceiptData, Tenant } from '../types';
import { ReceiptModal } from '../components/ReceiptModal';

interface InstallmentsPageProps {
  user: AuthUser;
  tenant: Tenant | null;
}

export const InstallmentsPage: React.FC<InstallmentsPageProps> = ({ user, tenant }) => {
  const [tab, setTab] = useState<'plans' | 'schedules' | 'payments' | 'customers' | 'aging'>('plans');
  const [schedFilter, setSchedFilter] = useState<'all' | 'overdue' | 'pending' | 'paid'>('all');
  const [data, setData] = useState<any>({
    customers: [],
    plans: [],
    schedules: [],
    payments: [],
    aging: {},
    summary: {},
  });
  const [payModalPlan, setPayModalPlan] = useState<any>(null);
  const [payAmount, setPayAmount] = useState<number>(0);
  const [payNotes, setPayNotes] = useState<string>('');
  const [custModal, setCustModal] = useState(false);
  const [custFormTab, setCustFormTab] = useState<'customer' | 'guarantor'>('customer');
  const [custForm, setCustForm] = useState({
    id: 0,
    name: '',
    phone: '',
    address: '',
    id_number: '',
    doc_notes: '',
    guarantor_name: '',
    guarantor_phone: '',
    guarantor_id_number: '',
    guarantor_doc_notes: '',
    credit_limit: 2000000,
  });
  const [receipt, setReceipt] = useState<ReceiptData | null>(null);
  const [msg, setMsg] = useState('');

  const load = () => {
    apiFetch('/api/installments').then(setData).catch(() => {});
  };

  useEffect(() => {
    load();
  }, []);

  const openPayModal = (plan: any) => {
    setPayModalPlan(plan);
    const suggested = Math.min(
      Number(plan.remaining_amount),
      Math.round(Number(plan.total_amount - plan.down_payment) / Math.max(1, plan.installment_count))
    );
    setPayAmount(suggested > 0 ? suggested : Number(plan.remaining_amount));
    setPayNotes('');
  };

  const handleCreatePayReceipt = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payModalPlan) return;
    try {
      const res = await apiFetch(`/api/installments/plans/${payModalPlan.id}/pay-receipt`, {
        method: 'POST',
        body: JSON.stringify({ amount: payAmount, notes: payNotes }),
      });
      setPayModalPlan(null);
      setReceipt(res.receipt);
      setMsg('تم إصدار وصل التسديد وتحديث المبلغ المتبقي بنجاح');
      load();
    } catch (err: any) {
      setMsg(err.message);
    }
  };

  const handleSaveCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/installments/customers', {
        method: 'POST',
        body: JSON.stringify(custForm),
      });
      setCustModal(false);
      load();
    } catch (err: any) {
      setMsg(err.message);
    }
  };

  const handleReprintPayment = async (paymentId: number) => {
    try {
      const res = await apiFetch(`/api/installments/payments/${paymentId}/receipt`);
      setReceipt(res.receipt);
    } catch (err: any) {
      setMsg(err.message);
    }
  };

  const handleDeleteCustomer = async (custId: number, name: string) => {
    if (!confirm(`هل أنت متأكد من حذف المشترك "${name}"؟ (متاح فقط لمن أكمل أقساطه)`)) return;
    try {
      await apiFetch(`/api/installments/customers/${custId}`, { method: 'DELETE' });
      setMsg(`تم حذف المشترك ${name} بنجاح`);
      load();
    } catch (err: any) {
      setMsg(err.message);
    }
  };

  const handleExportAndCleanup = async () => {
    const count = exportPaidInstallmentsToExcel(data.plans || [], tenant?.name || 'المتجر');
    if (count === 0) {
      setMsg('لا توجد أقساط منتهية مسددة بالكامل للتصدير حالياً');
      return;
    }
    if (
      user.role === 'manager' &&
      confirm(
        `تم تصدير ${count} سجل أقساط منتهية إلى ملف Excel بنجاح. هل تريد حذفها الآن من قاعدة البيانات السحابية لتفريغ المساحة؟`
      )
    ) {
      const res = await apiFetch('/api/installments/cleanup-paid', { method: 'DELETE' });
      setMsg(`تمت أرشفة وتفريغ ${res.deleted_plans} خطة أقساط منتهية من السحابة`);
      load();
    }
  };

  const aging = data.aging || {};
  const summary = data.summary || {};

  const filteredSchedules = (data.schedules || []).filter((sc: any) =>
    schedFilter === 'all' ? true : sc.status === schedFilter
  );

  return (
    <div className="space-y-5">
      {/* Top Summary & Alert Strip: Due, Completed, Total, Overdue */}
      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-2xl border border-gray-200/80 bg-white p-4 shadow-sm dark:border-gray-800 dark:bg-[#111827]">
          <div className="flex items-center justify-between text-xs text-gray-500">
            <span>المبلغ الكلي للأقساط</span>
            <Wallet className="h-4 w-4 text-brand-600" />
          </div>
          <div className="tabular-nums mt-2 text-xl font-bold text-gray-900 dark:text-white">
            {formatIQD(summary.total_amount)}
          </div>
        </div>

        <div className="rounded-2xl border border-emerald-200/80 bg-emerald-50/50 p-4 shadow-sm dark:border-emerald-900/40 dark:bg-emerald-900/10">
          <div className="flex items-center justify-between text-xs text-emerald-700 dark:text-emerald-300">
            <span>المكتمل / المحصّل</span>
            <CheckCircle2 className="h-4 w-4" />
          </div>
          <div className="tabular-nums mt-2 text-xl font-bold text-emerald-700 dark:text-emerald-300">
            {formatIQD(summary.collected_amount)}
          </div>
        </div>

        <div className="rounded-2xl border border-amber-200/80 bg-amber-50/50 p-4 shadow-sm dark:border-amber-900/40 dark:bg-amber-900/10">
          <div className="flex items-center justify-between text-xs text-amber-700 dark:text-amber-300">
            <span>المستحق المتبقي</span>
            <CalendarClock className="h-4 w-4" />
          </div>
          <div className="tabular-nums mt-2 text-xl font-bold text-amber-700 dark:text-amber-300">
            {formatIQD(summary.remaining_amount)}
          </div>
        </div>

        <div className="rounded-2xl border border-red-200/80 bg-red-50/50 p-4 shadow-sm dark:border-red-900/40 dark:bg-red-900/10">
          <div className="flex items-center justify-between text-xs text-red-700 dark:text-red-300">
            <span>تنبيه المتأخرات الآن</span>
            <AlertTriangle className="h-4 w-4" />
          </div>
          <div className="tabular-nums mt-2 text-xl font-bold text-red-700 dark:text-red-300">
            {formatIQD(summary.overdue_amount)}
          </div>
        </div>
      </div>

      {/* Action & Tab Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-gray-200/80 bg-white p-3.5 shadow-sm dark:border-gray-800 dark:bg-[#111827]">
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          {[
            { id: 'plans', label: `خطط الأقساط (${data.plans?.length || 0})` },
            { id: 'schedules', label: 'تفاصيل الأقساط' },
            { id: 'payments', label: `وصولات التسديد (${data.payments?.length || 0})` },
            { id: 'customers', label: `العملاء والكفلاء (${data.customers?.length || 0})` },
            { id: 'aging', label: 'أعمار الديون' },
          ].map((t) => (
            <button
              key={t.id}
              onClick={() => setTab(t.id as any)}
              className={`rounded-xl px-3.5 py-2 font-semibold transition ${
                tab === t.id
                  ? 'bg-brand-600 text-white shadow-sm'
                  : 'bg-gray-50 text-gray-600 hover:bg-gray-100 dark:bg-gray-800 dark:text-gray-300'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => {
              setCustForm({
                id: 0,
                name: '',
                phone: '',
                address: '',
                id_number: '',
                doc_notes: '',
                guarantor_name: '',
                guarantor_phone: '',
                guarantor_id_number: '',
                guarantor_doc_notes: '',
                credit_limit: 2000000,
              });
              setCustFormTab('customer');
              setCustModal(true);
            }}
            className="inline-flex items-center gap-1.5 rounded-xl border border-gray-200 bg-white px-3 py-2 text-xs font-semibold text-gray-700 hover:bg-gray-50 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-200"
          >
            <UserPlus className="h-4 w-4 text-brand-600" />
            عميل وكفيل جديد
          </button>

          <button
            onClick={handleExportAndCleanup}
            className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
          >
            <FileSpreadsheet className="h-4 w-4" />
            تصدير المنتهية إلى Excel
          </button>
        </div>
      </div>

      {msg && (
        <div className="rounded-xl border border-brand-200 bg-brand-50 px-4 py-2.5 text-xs font-medium text-brand-800 dark:border-brand-900/40 dark:bg-brand-900/20 dark:text-brand-300">
          {msg}
        </div>
      )}

      {/* Tab 1: Plans with Flexible Receipt Payment */}
      {tab === 'plans' && (
        <div className="overflow-x-auto rounded-2xl border border-gray-200/80 bg-white shadow-sm dark:border-gray-800 dark:bg-[#111827]">
          <table className="w-full text-right text-xs">
            <thead className="border-b border-gray-200 bg-gray-50 text-gray-500 dark:border-gray-800 dark:bg-gray-800/60">
              <tr>
                <th className="px-4 py-3 font-semibold">الفاتورة</th>
                <th className="px-4 py-3 font-semibold">العميل</th>
                <th className="px-4 py-3 font-semibold">المبلغ الكلي</th>
                <th className="px-4 py-3 font-semibold">المدفوع</th>
                <th className="px-4 py-3 font-semibold">المتبقي</th>
                <th className="px-4 py-3 font-semibold">الحالة</th>
                <th className="px-4 py-3 text-left font-semibold">إنشاء وصل تسديد</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
              {(data.plans || []).map((p: any) => {
                const paidSoFar = Number(p.total_amount) - Number(p.remaining_amount);
                return (
                  <tr key={p.id} className="hover:bg-gray-50/70 dark:hover:bg-gray-800/40">
                    <td className="tabular-nums px-4 py-3 font-mono font-semibold text-gray-600 dark:text-gray-300">
                      {p.receipt_no || `PLAN-${p.id}`}
                    </td>
                    <td className="px-4 py-3">
                      <div className="font-bold text-gray-900 dark:text-white">{p.customer_name}</div>
                      <div className="tabular-nums text-[11px] text-gray-400">{p.customer_phone}</div>
                    </td>
                    <td className="tabular-nums px-4 py-3 font-semibold">{formatIQD(p.total_amount)}</td>
                    <td className="tabular-nums px-4 py-3 font-semibold text-emerald-600">
                      {formatIQD(paidSoFar)}
                    </td>
                    <td className="tabular-nums px-4 py-3 font-bold text-amber-600">
                      {formatIQD(p.remaining_amount)}
                    </td>
                    <td className="px-4 py-3">
                      {p.status === 'paid' ? (
                        <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300">
                          مكتمل / مسدد
                        </span>
                      ) : (
                        <span className="rounded-full bg-amber-50 px-2.5 py-0.5 text-[11px] font-semibold text-amber-700 dark:bg-amber-900/30 dark:text-amber-300">
                          قيد السداد
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-left">
                      {p.status !== 'paid' && Number(p.remaining_amount) > 0 ? (
                        <button
                          onClick={() => openPayModal(p)}
                          className="inline-flex items-center gap-1.5 rounded-xl bg-brand-600 px-3.5 py-1.5 text-[11px] font-semibold text-white shadow-sm hover:bg-brand-700"
                        >
                          <Receipt className="h-3.5 w-3.5" />
                          إنشاء وصل تسديد
                        </button>
                      ) : (
                        <span className="text-[11px] font-medium text-emerald-600">مسدد بالكامل</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Tab 2: Schedules Breakdown (Overdue / Pending / Paid) */}
      {tab === 'schedules' && (
        <div className="space-y-3">
          <div className="flex flex-wrap gap-1.5 text-xs">
            {[
              { id: 'all', label: 'الكل' },
              { id: 'overdue', label: 'المتأخر' },
              { id: 'pending', label: 'المستحق' },
              { id: 'paid', label: 'المسدد' },
            ].map((f) => (
              <button
                key={f.id}
                onClick={() => setSchedFilter(f.id as any)}
                className={`rounded-xl px-3 py-1.5 font-semibold ${
                  schedFilter === f.id
                    ? 'bg-gray-900 text-white dark:bg-white dark:text-gray-900'
                    : 'border border-gray-200 bg-white text-gray-600 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-300'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          <div className="overflow-x-auto rounded-2xl border border-gray-200/80 bg-white shadow-sm dark:border-gray-800 dark:bg-[#111827]">
            <table className="w-full text-right text-xs">
              <thead className="border-b border-gray-200 bg-gray-50 text-gray-500 dark:border-gray-800 dark:bg-gray-800/60">
                <tr>
                  <th className="px-4 py-3 font-semibold">العميل</th>
                  <th className="px-4 py-3 font-semibold">تاريخ الاستحقاق</th>
                  <th className="px-4 py-3 font-semibold">مبلغ القسط</th>
                  <th className="px-4 py-3 font-semibold">المدفوع</th>
                  <th className="px-4 py-3 font-semibold">الحالة</th>
                  <th className="px-4 py-3 text-left font-semibold">رقم الوصل</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
                {filteredSchedules.map((sc: any) => (
                  <tr key={sc.id}>
                    <td className="px-4 py-3">
                      <div className="font-semibold">{sc.customer_name}</div>
                      <div className="tabular-nums text-[11px] text-gray-400">{sc.customer_phone}</div>
                    </td>
                    <td className="tabular-nums px-4 py-3">{formatDate(sc.due_date)}</td>
                    <td className="tabular-nums px-4 py-3 font-bold">{formatIQD(sc.amount)}</td>
                    <td className="tabular-nums px-4 py-3 text-emerald-600">{formatIQD(sc.paid_amount)}</td>
                    <td className="px-4 py-3">
                      {sc.status === 'paid' && (
                        <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700">
                          مسدد
                        </span>
                      )}
                      {sc.status === 'pending' && (
                        <span className="rounded-full bg-amber-50 px-2.5 py-0.5 text-[11px] font-semibold text-amber-700">
                          مستحق
                        </span>
                      )}
                      {sc.status === 'overdue' && (
                        <span className="rounded-full bg-red-50 px-2.5 py-0.5 text-[11px] font-semibold text-red-700">
                          متأخر
                        </span>
                      )}
                    </td>
                    <td className="tabular-nums px-4 py-3 text-left text-gray-500">
                      {sc.receipt_no || '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Tab 3: Payment Receipts Log */}
      {tab === 'payments' && (
        <div className="overflow-x-auto rounded-2xl border border-gray-200/80 bg-white shadow-sm dark:border-gray-800 dark:bg-[#111827]">
          <table className="w-full text-right text-xs">
            <thead className="border-b border-gray-200 bg-gray-50 text-gray-500 dark:border-gray-800 dark:bg-gray-800/60">
              <tr>
                <th className="px-4 py-3">رقم الوصل</th>
                <th className="px-4 py-3">العميل</th>
                <th className="px-4 py-3">المبلغ المستلم</th>
                <th className="px-4 py-3">المتبقي بعد التسديد</th>
                <th className="px-4 py-3">الموظف</th>
                <th className="px-4 py-3">التاريخ</th>
                <th className="px-4 py-3 text-left">إعادة طباعة</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
              {(data.payments || []).map((pay: any) => (
                <tr key={pay.id}>
                  <td className="tabular-nums px-4 py-3 font-mono font-bold text-brand-700">
                    {pay.receipt_no}
                  </td>
                  <td className="px-4 py-3 font-semibold">{pay.customer_name}</td>
                  <td className="tabular-nums px-4 py-3 font-bold text-emerald-600">
                    {formatIQD(pay.amount)}
                  </td>
                  <td className="tabular-nums px-4 py-3 font-semibold text-amber-600">
                    {formatIQD(pay.remaining_after)}
                  </td>
                  <td className="px-4 py-3">{pay.cashier_name}</td>
                  <td className="tabular-nums px-4 py-3 text-gray-400">
                    {formatDateTime(pay.created_at)}
                  </td>
                  <td className="px-4 py-3 text-left">
                    <button
                      onClick={() => handleReprintPayment(pay.id)}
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
      )}

      {/* Tab 4: Customers & Guarantors */}
      {tab === 'customers' && (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {(data.customers || []).map((c: Customer) => (
            <div
              key={c.id}
              className="rounded-2xl border border-gray-200/80 bg-white p-5 shadow-sm dark:border-gray-800 dark:bg-[#111827]"
            >
              <div className="flex items-start justify-between">
                <div>
                  <h4 className="text-sm font-bold">{c.name}</h4>
                  <p className="tabular-nums text-xs text-gray-500">
                    {c.phone} • {c.address || 'بدون عنوان'}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => {
                      setCustForm(c as any);
                      setCustFormTab('customer');
                      setCustModal(true);
                    }}
                    className="text-xs font-semibold text-brand-600 hover:underline"
                  >
                    تعديل الملف
                  </button>
                  {user.role === 'manager' && Number(c.current_debt || 0) === 0 && (
                    <button
                      onClick={() => handleDeleteCustomer(c.id, c.name)}
                      className="rounded-lg p-1 text-red-500 hover:bg-red-50 dark:hover:bg-red-900/20"
                      title="حذف المشترك (مكتمل الأقساط)"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>

              <div className="mt-3 grid grid-cols-2 gap-2 rounded-xl bg-gray-50 p-3 text-xs dark:bg-gray-800/60">
                <div>
                  <span className="text-gray-400">السقف الائتماني:</span>
                  <div className="tabular-nums font-bold">{formatIQD(c.credit_limit)}</div>
                </div>
                <div>
                  <span className="text-gray-400">الذمة الحالية:</span>
                  <div className="tabular-nums font-bold text-amber-600">
                    {formatIQD(c.current_debt || 0)}
                  </div>
                </div>
              </div>

              <div className="mt-3 border-t border-gray-100 pt-2.5 text-xs dark:border-gray-800">
                <div className="font-semibold text-gray-700 dark:text-gray-300">
                  الكفيل: {c.guarantor_name || 'غير مسجل'}
                </div>
                <div className="text-[11px] text-gray-500">
                  هاتف الكفيل: {c.guarantor_phone || '—'} • المستمسكات: {c.guarantor_doc_notes || '—'}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Tab 5: Debt Aging Report */}
      {tab === 'aging' && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[
            { label: '0 - 30 يوماً', val: aging.days_0_30, color: 'text-emerald-600 bg-emerald-50' },
            { label: '31 - 60 يوماً', val: aging.days_31_60, color: 'text-amber-600 bg-amber-50' },
            { label: '61 - 90 يوماً', val: aging.days_61_90, color: 'text-orange-600 bg-orange-50' },
            { label: 'أكثر من 90 يوماً', val: aging.days_90_plus, color: 'text-red-600 bg-red-50' },
          ].map((b, i) => (
            <div
              key={i}
              className="rounded-2xl border border-gray-200/80 bg-white p-5 shadow-sm dark:border-gray-800 dark:bg-[#111827]"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-gray-500">{b.label}</span>
                <span className={`rounded-xl p-2 ${b.color}`}>
                  <ShieldAlert className="h-4 w-4" />
                </span>
              </div>
              <div className="tabular-nums mt-3 text-xl font-bold">{formatIQD(b.val)}</div>
            </div>
          ))}
        </div>
      )}

      {/* Create Payment Receipt Modal */}
      {payModalPlan && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl border border-gray-200 bg-white p-6 shadow-2xl dark:border-gray-700 dark:bg-[#111827]">
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-sm font-bold">إنشاء وصل تسديد قسط</h3>
              <button onClick={() => setPayModalPlan(null)} className="text-gray-400">
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mb-4 space-y-1.5 rounded-xl bg-gray-50 p-3.5 text-xs dark:bg-gray-800/60">
              <div className="flex justify-between">
                <span className="text-gray-500">العميل:</span>
                <span className="font-bold">{payModalPlan.customer_name}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-gray-500">المبلغ المتبقي الحالي:</span>
                <span className="tabular-nums font-bold text-amber-600">
                  {formatIQD(payModalPlan.remaining_amount)}
                </span>
              </div>
            </div>

            <form onSubmit={handleCreatePayReceipt} className="space-y-3.5 text-xs">
              <div>
                <label className="mb-1 block font-semibold">المبلغ المستلم من العميل (د.ع)</label>
                <input
                  type="number"
                  required
                  min={1}
                  max={payModalPlan.remaining_amount}
                  value={payAmount}
                  onChange={(e) => setPayAmount(Number(e.target.value))}
                  className="tabular-nums w-full rounded-xl border border-gray-200 bg-gray-50 px-3.5 py-2.5 text-base font-bold outline-none focus:border-brand-600 focus:bg-white dark:border-gray-700 dark:bg-gray-800"
                />
                <div className="mt-1.5 text-[11px] text-gray-500">
                  المتبقي بعد هذا التسديد:{' '}
                  <strong className="tabular-nums text-brand-700 dark:text-brand-400">
                    {formatIQD(Math.max(0, Number(payModalPlan.remaining_amount) - payAmount))}
                  </strong>
                </div>
              </div>

              <div>
                <label className="mb-1 block font-semibold">ملاحظات الوصل (اختياري)</label>
                <input
                  value={payNotes}
                  onChange={(e) => setPayNotes(e.target.value)}
                  placeholder="مثال: دفعة شهر كانون الأول"
                  className="w-full rounded-xl border border-gray-200 bg-gray-50 px-3.5 py-2.5 outline-none focus:border-brand-600 focus:bg-white dark:border-gray-700 dark:bg-gray-800"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setPayModalPlan(null)}
                  className="rounded-xl border border-gray-200 px-4 py-2 font-medium dark:border-gray-700"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 rounded-xl bg-brand-600 px-5 py-2 font-semibold text-white shadow-sm hover:bg-brand-700"
                >
                  <Receipt className="h-4 w-4" />
                  تسديد وإصدار الوصل
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Customer + Guarantor Modal */}
      {custModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm">
          <div className="w-full max-w-lg rounded-2xl border border-gray-200 bg-white shadow-xl dark:border-gray-700 dark:bg-[#111827]">
            <div className="flex items-center justify-between border-b border-gray-100 px-5 py-3.5 dark:border-gray-800">
              <h3 className="text-sm font-bold">ملف العميل والكفيل والسقف الائتماني</h3>
              <button onClick={() => setCustModal(false)} className="text-gray-400">
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex border-b border-gray-100 px-5 text-xs dark:border-gray-800">
              <button
                type="button"
                onClick={() => setCustFormTab('customer')}
                className={`border-b-2 px-4 py-2.5 font-semibold ${
                  custFormTab === 'customer'
                    ? 'border-brand-600 text-brand-600'
                    : 'border-transparent text-gray-500'
                }`}
              >
                بيانات العميل
              </button>
              <button
                type="button"
                onClick={() => setCustFormTab('guarantor')}
                className={`border-b-2 px-4 py-2.5 font-semibold ${
                  custFormTab === 'guarantor'
                    ? 'border-brand-600 text-brand-600'
                    : 'border-transparent text-gray-500'
                }`}
              >
                بيانات الكفيل والمستمسكات
              </button>
            </div>

            <form onSubmit={handleSaveCustomer} className="space-y-3 p-5 text-xs">
              {custFormTab === 'customer' ? (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block font-medium">اسم العميل</label>
                    <input
                      required
                      value={custForm.name}
                      onChange={(e) => setCustForm({ ...custForm, name: e.target.value })}
                      className="w-full rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 dark:border-gray-700 dark:bg-gray-800"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block font-medium">رقم الهاتف</label>
                    <input
                      required
                      value={custForm.phone}
                      onChange={(e) => setCustForm({ ...custForm, phone: e.target.value })}
                      className="tabular-nums w-full rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 dark:border-gray-700 dark:bg-gray-800"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block font-medium">العنوان</label>
                    <input
                      value={custForm.address}
                      onChange={(e) => setCustForm({ ...custForm, address: e.target.value })}
                      className="w-full rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 dark:border-gray-700 dark:bg-gray-800"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block font-medium">السقف الائتماني (د.ع)</label>
                    <input
                      type="number"
                      min={0}
                      value={custForm.credit_limit}
                      onChange={(e) =>
                        setCustForm({ ...custForm, credit_limit: Number(e.target.value) })
                      }
                      className="tabular-nums w-full rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 dark:border-gray-700 dark:bg-gray-800"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="mb-1 block font-medium">رقم الهوية / المستمسكات</label>
                    <input
                      value={custForm.doc_notes}
                      onChange={(e) => setCustForm({ ...custForm, doc_notes: e.target.value })}
                      placeholder="مثال: بطاقة وطنية + بطاقة سكن"
                      className="w-full rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 dark:border-gray-700 dark:bg-gray-800"
                    />
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block font-medium">اسم الكفيل</label>
                    <input
                      value={custForm.guarantor_name}
                      onChange={(e) => setCustForm({ ...custForm, guarantor_name: e.target.value })}
                      className="w-full rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 dark:border-gray-700 dark:bg-gray-800"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block font-medium">هاتف الكفيل</label>
                    <input
                      value={custForm.guarantor_phone}
                      onChange={(e) =>
                        setCustForm({ ...custForm, guarantor_phone: e.target.value })
                      }
                      className="tabular-nums w-full rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 dark:border-gray-700 dark:bg-gray-800"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block font-medium">رقم هوية الكفيل</label>
                    <input
                      value={custForm.guarantor_id_number}
                      onChange={(e) =>
                        setCustForm({ ...custForm, guarantor_id_number: e.target.value })
                      }
                      className="tabular-nums w-full rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 dark:border-gray-700 dark:bg-gray-800"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block font-medium">مستمسكات الكفيل</label>
                    <input
                      value={custForm.guarantor_doc_notes}
                      onChange={(e) =>
                        setCustForm({ ...custForm, guarantor_doc_notes: e.target.value })
                      }
                      placeholder="تأييد دائرة / كفالة"
                      className="w-full rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 dark:border-gray-700 dark:bg-gray-800"
                    />
                  </div>
                </div>
              )}

              <div className="flex justify-end gap-2 border-t border-gray-100 pt-3 dark:border-gray-800">
                <button
                  type="button"
                  onClick={() => setCustModal(false)}
                  className="rounded-lg border border-gray-200 px-4 py-2 font-medium dark:border-gray-700"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  className="rounded-lg bg-brand-600 px-5 py-2 font-semibold text-white hover:bg-brand-700"
                >
                  حفظ الملف
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ReceiptModal receipt={receipt} tenant={tenant} onClose={() => setReceipt(null)} />
    </div>
  );
};
