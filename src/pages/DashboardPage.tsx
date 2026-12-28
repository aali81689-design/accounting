import React, { useEffect, useState } from 'react';
import {
  TrendingUp,
  CalendarClock,
  AlertTriangle,
  Wallet,
  ArrowUpLeft,
  Package,
  Printer,
  Coins,
  X,
  FileText,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import { formatDateTime, formatIQD, formatUSD } from '../lib/format';
import type { AppSection, ReceiptData, Tenant } from '../types';
import { ReceiptModal } from '../components/ReceiptModal';

interface DashboardPageProps {
  tenant: Tenant | null;
  onNavigate: (sec: AppSection) => void;
}

export const DashboardPage: React.FC<DashboardPageProps> = ({ tenant, onNavigate }) => {
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [statement, setStatement] = useState<any>(null);
  const [reprintReceipt, setReprintReceipt] = useState<ReceiptData | null>(null);

  useEffect(() => {
    apiFetch('/api/store/dashboard')
      .then(setData)
      .finally(() => setLoading(false));
  }, []);

  const openStatement = async (period: 'daily' | 'weekly' | 'monthly') => {
    const res = await apiFetch(`/api/store/statement?period=${period}`);
    setStatement(res);
  };

  const handleReprintSale = async (saleId: number) => {
    const res = await apiFetch(`/api/pos/sales/${saleId}/receipt`);
    setReprintReceipt(res.receipt);
  };

  if (loading) {
    return (
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[1, 2, 3, 4].map((i) => (
          <div
            key={i}
            className="h-32 animate-pulse rounded-2xl border border-gray-200 bg-white dark:border-gray-800 dark:bg-[#1E293B]"
          />
        ))}
      </div>
    );
  }

  const kpis = data?.kpis || {};
  const chart: { day: string; sales_total: number; profit_total: number }[] = data?.chart || [];
  const maxVal = Math.max(1, ...chart.map((c) => Math.max(c.sales_total, c.profit_total)));

  const cards = [
    {
      title: 'مبيعات اليوم',
      value: formatIQD(kpis.today_sales),
      sub: `${kpis.today_sales_count || 0} فاتورة مسجلة اليوم`,
      usd: tenant?.show_usd ? formatUSD(kpis.today_sales, tenant.usd_rate) : null,
      icon: <TrendingUp className="h-5 w-5 text-emerald-600 dark:text-emerald-400" />,
      badgeClass: 'bg-emerald-50 ring-1 ring-emerald-200/70 dark:bg-emerald-900/30 dark:ring-emerald-800',
      accent: 'border-t-emerald-500',
    },
    {
      title: 'أقساط مستحقة',
      value: formatIQD(kpis.due_installments),
      sub: `${kpis.due_count || 0} قسط قيد التحصيل`,
      usd: tenant?.show_usd ? formatUSD(kpis.due_installments, tenant.usd_rate) : null,
      icon: <CalendarClock className="h-5 w-5 text-amber-600 dark:text-amber-400" />,
      badgeClass: 'bg-amber-50 ring-1 ring-amber-200/70 dark:bg-amber-900/30 dark:ring-amber-800',
      accent: 'border-t-amber-500',
    },
    {
      title: 'متأخرات الأقساط',
      value: formatIQD(kpis.overdue_installments),
      sub: `${kpis.overdue_count || 0} قسط متأخر السداد`,
      usd: tenant?.show_usd ? formatUSD(kpis.overdue_installments, tenant.usd_rate) : null,
      icon: <AlertTriangle className="h-5 w-5 text-red-600 dark:text-red-400" />,
      badgeClass: 'bg-red-50 ring-1 ring-red-200/70 dark:bg-red-900/30 dark:ring-red-800',
      accent: 'border-t-red-500',
    },
    {
      title: 'نقدية الصندوق',
      value: formatIQD(kpis.drawer_cash),
      sub: 'رصيد الوردية المفتوحة الحالية',
      usd: tenant?.show_usd ? formatUSD(kpis.drawer_cash, tenant.usd_rate) : null,
      icon: <Wallet className="h-5 w-5 text-brand-600 dark:text-brand-400" />,
      badgeClass: 'bg-brand-50 ring-1 ring-brand-200/70 dark:bg-brand-900/30 dark:ring-brand-800',
      accent: 'border-t-brand-600',
    },
  ];

  const periodTitle =
    statement?.period === 'daily'
      ? 'الكشف المالي اليومي'
      : statement?.period === 'weekly'
      ? 'الكشف المالي الأسبوعي (7 أيام)'
      : 'الكشف المالي الشهري (30 يوماً)';

  return (
    <div className="space-y-6">
      {/* Top Action Bar for Printable Statements */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-gray-200/80 bg-white px-5 py-3.5 shadow-sm dark:border-gray-800 dark:bg-[#111827]">
        <div className="flex items-center gap-2 text-xs font-bold text-gray-700 dark:text-gray-200">
          <FileText className="h-4 w-4 text-brand-600" />
          <span>طباعة الكشوفات المالية الدورية:</span>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            onClick={() => openStatement('daily')}
            className="inline-flex items-center gap-1.5 rounded-xl border border-gray-200 bg-gray-50 px-3.5 py-2 text-xs font-semibold text-gray-700 transition hover:border-brand-500 hover:bg-brand-50 hover:text-brand-700 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-200"
          >
            <Printer className="h-3.5 w-3.5" />
            كشف يومي
          </button>
          <button
            onClick={() => openStatement('weekly')}
            className="inline-flex items-center gap-1.5 rounded-xl border border-gray-200 bg-gray-50 px-3.5 py-2 text-xs font-semibold text-gray-700 transition hover:border-brand-500 hover:bg-brand-50 hover:text-brand-700 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-200"
          >
            <Printer className="h-3.5 w-3.5" />
            كشف أسبوعي
          </button>
          <button
            onClick={() => openStatement('monthly')}
            className="inline-flex items-center gap-1.5 rounded-xl bg-brand-600 px-3.5 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-brand-700"
          >
            <Printer className="h-3.5 w-3.5" />
            كشف شهري
          </button>
        </div>
      </div>

      {/* 4 Primary KPI Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {cards.map((c, idx) => (
          <div
            key={idx}
            className={`rounded-2xl border border-t-4 border-gray-200/80 ${c.accent} bg-white p-5 shadow-sm transition hover:-translate-y-0.5 hover:shadow-md dark:border-gray-800 dark:bg-[#111827]`}
          >
            <div className="flex items-start justify-between">
              <div>
                <p className="text-xs font-semibold text-gray-500 dark:text-gray-400">{c.title}</p>
                <p className="tabular-nums mt-2 text-2xl font-bold tracking-tight text-gray-900 dark:text-white">
                  {c.value}
                </p>
                {c.usd && (
                  <p className="tabular-nums mt-0.5 text-xs font-medium text-gray-400">{c.usd}</p>
                )}
              </div>
              <div className={`rounded-xl p-2.5 ${c.badgeClass}`}>{c.icon}</div>
            </div>
            <div className="mt-3 border-t border-gray-100 pt-2.5 text-[11px] font-medium text-gray-500 dark:border-gray-800 dark:text-gray-400">
              {c.sub}
            </div>
          </div>
        ))}
      </div>

      {/* Comprehensive Revenue & Inventory Valuation Summary */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* Collections & Sales Totals */}
        <div className="rounded-2xl border border-gray-200/80 bg-white p-5 shadow-sm dark:border-gray-800 dark:bg-[#111827]">
          <div className="mb-4 flex items-center gap-2 text-sm font-bold text-gray-900 dark:text-white">
            <Coins className="h-4 w-4 text-brand-600" />
            <span>ملخص المقبوضات والمبيعات الكلي</span>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="rounded-xl bg-gray-50 p-3.5 dark:bg-gray-800/60">
              <div className="text-[11px] font-medium text-gray-500">مجموع المبيعات</div>
              <div className="tabular-nums mt-1.5 text-base font-bold text-gray-900 dark:text-white">
                {formatIQD(kpis.total_sales_all)}
              </div>
            </div>
            <div className="rounded-xl bg-amber-50/70 p-3.5 dark:bg-amber-900/20">
              <div className="text-[11px] font-medium text-amber-700 dark:text-amber-300">
                مجموع الأقساط المستلمة
              </div>
              <div className="tabular-nums mt-1.5 text-base font-bold text-amber-700 dark:text-amber-300">
                {formatIQD(kpis.total_installments_collected)}
              </div>
            </div>
            <div className="rounded-xl bg-emerald-50/80 p-3.5 dark:bg-emerald-900/20">
              <div className="text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                المجموع الكلي المستلم
              </div>
              <div className="tabular-nums mt-1.5 text-base font-bold text-emerald-700 dark:text-emerald-300">
                {formatIQD(kpis.total_received_all)}
              </div>
            </div>
          </div>
        </div>

        {/* Inventory Count & Valuation (Cash vs Installment) */}
        <div className="rounded-2xl border border-gray-200/80 bg-white p-5 shadow-sm dark:border-gray-800 dark:bg-[#111827]">
          <div className="mb-4 flex items-center justify-between">
            <div className="flex items-center gap-2 text-sm font-bold text-gray-900 dark:text-white">
              <Package className="h-4 w-4 text-brand-600" />
              <span>جرد وقيمة المواد بالمخزن</span>
            </div>
            <button
              onClick={() => onNavigate('inventory')}
              className="text-xs font-semibold text-brand-600 hover:underline"
            >
              إدارة وطباعة الجرد
            </button>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="rounded-xl bg-gray-50 p-3.5 dark:bg-gray-800/60">
              <div className="text-[11px] font-medium text-gray-500">المواد والكمية</div>
              <div className="tabular-nums mt-1.5 text-base font-bold text-gray-900 dark:text-white">
                {kpis.inventory_items_count || 0} مادة ({kpis.inventory_units_count || 0} قطعة)
              </div>
            </div>
            <div className="rounded-xl bg-brand-50/70 p-3.5 dark:bg-brand-900/20">
              <div className="text-[11px] font-medium text-brand-700 dark:text-brand-300">
                القيمة بسعر البيع النقدي
              </div>
              <div className="tabular-nums mt-1.5 text-base font-bold text-brand-700 dark:text-brand-300">
                {formatIQD(kpis.inventory_cash_value)}
              </div>
            </div>
            <div className="rounded-xl bg-purple-50/70 p-3.5 dark:bg-purple-900/20">
              <div className="text-[11px] font-medium text-purple-700 dark:text-purple-300">
                القيمة بسعر البيع بالأقساط
              </div>
              <div className="tabular-nums mt-1.5 text-base font-bold text-purple-700 dark:text-purple-300">
                {formatIQD(kpis.inventory_installment_value)}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Main Chart + Recent Invoices */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
        <div className="rounded-2xl border border-gray-200/80 bg-white p-6 shadow-sm dark:border-gray-800 dark:bg-[#111827] lg:col-span-2">
          <div className="mb-5 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-base font-bold text-gray-900 dark:text-white">
                حركة المبيعات والأرباح الحقيقية (آخر 7 أيام)
              </h3>
              <p className="text-xs text-gray-500 dark:text-gray-400">
                تحليل يومي لإجمالي المبيعات مقارنة بصافي الربح الفعلي
              </p>
            </div>
            <div className="flex items-center gap-4 rounded-xl bg-gray-50 px-3 py-1.5 text-xs dark:bg-gray-800">
              <span className="flex items-center gap-1.5 font-medium">
                <span className="h-2.5 w-2.5 rounded-sm bg-brand-600" />
                المبيعات
              </span>
              <span className="flex items-center gap-1.5 font-medium">
                <span className="h-2.5 w-2.5 rounded-sm bg-emerald-500" />
                الربح الحقيقي
              </span>
            </div>
          </div>

          {chart.length === 0 ? (
            <div className="flex h-60 items-center justify-center rounded-xl border border-dashed border-gray-200 text-sm text-gray-400 dark:border-gray-700">
              لا توجد مبيعات مسجلة في آخر 7 أيام
            </div>
          ) : (
            <div className="flex h-64 items-end justify-around gap-3 border-b border-gray-200 pt-6 dark:border-gray-700">
              {chart.map((item) => {
                const salesH = Math.max(10, Math.round((item.sales_total / maxVal) * 190));
                const profitH = Math.max(6, Math.round((item.profit_total / maxVal) * 190));
                return (
                  <div key={item.day} className="group flex flex-1 flex-col items-center gap-2">
                    <div className="flex items-end gap-1.5">
                      <div
                        style={{ height: `${salesH}px` }}
                        title={`المبيعات: ${formatIQD(item.sales_total)}`}
                        className="w-6 rounded-t-lg bg-gradient-to-t from-brand-700 to-brand-500 transition-all group-hover:opacity-90 sm:w-8"
                      />
                      <div
                        style={{ height: `${profitH}px` }}
                        title={`الربح: ${formatIQD(item.profit_total)}`}
                        className="w-6 rounded-t-lg bg-gradient-to-t from-emerald-600 to-emerald-400 transition-all group-hover:opacity-90 sm:w-8"
                      />
                    </div>
                    <span className="tabular-nums text-[11px] font-medium text-gray-500 dark:text-gray-400">
                      {item.day.slice(5)}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Recent Sales */}
        <div className="rounded-2xl border border-gray-200/80 bg-white p-6 shadow-sm dark:border-gray-800 dark:bg-[#111827]">
          <div className="mb-4 flex items-center justify-between">
            <h3 className="text-base font-bold text-gray-900 dark:text-white">أحدث الفواتير</h3>
            <button
              onClick={() => onNavigate('pos')}
              className="inline-flex items-center gap-1 rounded-lg bg-brand-50 px-2.5 py-1 text-xs font-semibold text-brand-700 hover:bg-brand-100 dark:bg-brand-900/30 dark:text-brand-300"
            >
              فتح الكاشير
              <ArrowUpLeft className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="divide-y divide-gray-100 dark:divide-gray-800">
            {(data?.recentSales || []).map((s: any) => (
              <div key={s.id} className="flex items-center justify-between py-3 text-xs">
                <div>
                  <div className="tabular-nums font-bold text-gray-900 dark:text-gray-100">
                    {s.receipt_no}
                  </div>
                  <div className="mt-0.5 text-[11px] text-gray-400">
                    {s.customer_name || 'عميل نقدي'} • {formatDateTime(s.created_at)}
                  </div>
                </div>
                <div className="flex items-center gap-2 text-left">
                  <div>
                    <div className="tabular-nums font-bold text-gray-900 dark:text-gray-100">
                      {formatIQD(s.total_amount)}
                    </div>
                    <span
                      className={`mt-0.5 inline-block rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                        s.payment_type === 'cash'
                          ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300'
                          : 'bg-amber-50 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300'
                      }`}
                    >
                      {s.payment_type === 'cash' ? 'نقدي' : 'أقساط'}
                    </span>
                  </div>
                  <button
                    onClick={() => handleReprintSale(s.id)}
                    title="إعادة طباعة الوصل"
                    className="rounded-lg p-1.5 text-gray-400 hover:bg-gray-100 hover:text-brand-600 dark:hover:bg-gray-800"
                  >
                    <Printer className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Printable Period Statement Modal */}
      {statement && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <div className="max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-2xl border border-gray-200 bg-white shadow-2xl dark:border-gray-700 dark:bg-gray-800">
            <div className="sticky top-0 z-10 flex items-center justify-between border-b border-gray-100 bg-gray-50 px-6 py-3.5 dark:border-gray-700 dark:bg-gray-900">
              <h3 className="text-sm font-bold">{periodTitle}</h3>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-brand-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-brand-700"
                >
                  <Printer className="h-3.5 w-3.5" />
                  طباعة الكشف
                </button>
                <button
                  onClick={() => setStatement(null)}
                  className="rounded-xl p-1.5 text-gray-500 hover:bg-gray-200"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div id="printable-statement" className="space-y-5 bg-white p-6 text-xs text-gray-900">
              <div className="flex items-center justify-between rounded-2xl bg-gradient-to-l from-[#0F766E] to-[#115E59] p-5 text-white">
                <div>
                  <h2 className="text-lg font-bold">{tenant?.name}</h2>
                  <p className="mt-0.5 text-teal-100">{periodTitle}</p>
                </div>
                <div className="tabular-nums text-left text-xs text-teal-100">
                  <div>من: {statement.start_date}</div>
                  <div>إلى: {statement.end_date}</div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div className="rounded-xl border border-gray-200 p-3">
                  <div className="text-gray-500">إجمالي المبيعات</div>
                  <div className="tabular-nums mt-1 text-sm font-bold">
                    {formatIQD(statement.summary.total_sales)}
                  </div>
                </div>
                <div className="rounded-xl border border-gray-200 p-3">
                  <div className="text-gray-500">تحصيلات الأقساط</div>
                  <div className="tabular-nums mt-1 text-sm font-bold text-amber-700">
                    {formatIQD(statement.summary.installments_collected)}
                  </div>
                </div>
                <div className="rounded-xl border border-gray-200 p-3">
                  <div className="text-gray-500">المصروفات</div>
                  <div className="tabular-nums mt-1 text-sm font-bold text-red-600">
                    {formatIQD(statement.summary.total_expenses)}
                  </div>
                </div>
                <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3">
                  <div className="text-emerald-700">صافي النقد المستلم</div>
                  <div className="tabular-nums mt-1 text-sm font-bold text-emerald-800">
                    {formatIQD(statement.summary.net_cash)}
                  </div>
                </div>
              </div>

              <div>
                <h4 className="mb-2 font-bold text-gray-800">حركة الفواتير ({statement.sales.length})</h4>
                <table className="w-full border border-gray-200 text-right">
                  <thead className="bg-gray-100 text-gray-600">
                    <tr>
                      <th className="px-3 py-2">رقم الفاتورة</th>
                      <th className="px-3 py-2">العميل</th>
                      <th className="px-3 py-2">النوع</th>
                      <th className="px-3 py-2">الإجمالي</th>
                      <th className="px-3 py-2">المستلم</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {statement.sales.map((s: any) => (
                      <tr key={s.id}>
                        <td className="tabular-nums px-3 py-2 font-medium">{s.receipt_no}</td>
                        <td className="px-3 py-2">{s.customer_name || 'عميل نقدي'}</td>
                        <td className="px-3 py-2">{s.payment_type === 'cash' ? 'نقدي' : 'أقساط'}</td>
                        <td className="tabular-nums px-3 py-2 font-bold">{formatIQD(s.total_amount)}</td>
                        <td className="tabular-nums px-3 py-2 text-emerald-700">{formatIQD(s.paid_amount)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {statement.instPayments.length > 0 && (
                <div>
                  <h4 className="mb-2 font-bold text-gray-800">
                    وصولات تسديد الأقساط ({statement.instPayments.length})
                  </h4>
                  <table className="w-full border border-gray-200 text-right">
                    <thead className="bg-gray-100 text-gray-600">
                      <tr>
                        <th className="px-3 py-2">رقم الوصل</th>
                        <th className="px-3 py-2">العميل</th>
                        <th className="px-3 py-2">المبلغ المستلم</th>
                        <th className="px-3 py-2">المتبقي بعد الدفع</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100">
                      {statement.instPayments.map((p: any) => (
                        <tr key={p.id}>
                          <td className="tabular-nums px-3 py-2 font-medium">{p.receipt_no}</td>
                          <td className="px-3 py-2">{p.customer_name}</td>
                          <td className="tabular-nums px-3 py-2 font-bold text-emerald-700">
                            {formatIQD(p.amount)}
                          </td>
                          <td className="tabular-nums px-3 py-2">{formatIQD(p.remaining_after)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              <div className="border-t border-dashed pt-3 text-center text-[11px] text-gray-500">
                تم إنشاء الكشف عبر <span className="font-bold text-[#0F766E]">نظام محاسبي</span>
              </div>
            </div>
          </div>
        </div>
      )}
      <ReceiptModal
        receipt={reprintReceipt}
        tenant={tenant}
        onClose={() => setReprintReceipt(null)}
      />
    </div>
  );
};
