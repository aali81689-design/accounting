import React from 'react';
import { Printer, X, MapPin, Phone, Store } from 'lucide-react';
import type { ReceiptData, Tenant } from '../types';
import { formatDateTime, formatIQD, formatUSD } from '../lib/format';

interface ReceiptModalProps {
  receipt: ReceiptData | null;
  tenant: Tenant | null;
  onClose: () => void;
}

export const ReceiptModal: React.FC<ReceiptModalProps> = ({ receipt, tenant, onClose }) => {
  if (!receipt) return null;

  const opLabel =
    receipt.payment_type === 'cash'
      ? 'فاتورة بيع نقدي'
      : receipt.payment_type === 'installment'
      ? 'فاتورة بيع بالأقساط'
      : receipt.payment_type === 'expense_voucher'
      ? 'وصل صرف / مصروفات'
      : receipt.payment_type === 'purchase_voucher'
      ? 'وصل شراء بضاعة'
      : receipt.payment_type === 'salary_voucher'
      ? 'وصل استلام راتب'
      : 'وصل تسديد دفعة قسط';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
      <div className="w-full max-w-md overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-2xl dark:border-gray-700 dark:bg-gray-800">
        {/* Modal Controls */}
        <div className="flex items-center justify-between border-b border-gray-100 bg-gray-50/80 px-5 py-3 dark:border-gray-700 dark:bg-gray-900/50">
          <h3 className="text-sm font-bold text-gray-900 dark:text-gray-100">
            معاينة الوصل التفصيلي
          </h3>
          <div className="flex items-center gap-2">
            <button
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-brand-600 px-3.5 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-brand-700"
            >
              <Printer className="h-3.5 w-3.5" />
              طباعة الوصل
            </button>
            <button
              onClick={onClose}
              className="rounded-xl p-1.5 text-gray-500 hover:bg-gray-200/70 dark:text-gray-400 dark:hover:bg-gray-700"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Printable Receipt Body */}
        <div id="printable-receipt" className="bg-white text-gray-900">
          {/* Colored Top Header Section: Logo + Store Name + Address + Phone */}
          <div className="bg-gradient-to-l from-[#0F766E] via-[#0D6B63] to-[#115E59] px-6 py-5 text-white">
            <div className="flex items-center justify-between gap-4">
              <div className="flex items-center gap-3.5">
                {tenant?.logo_url ? (
                  <img
                    src={tenant.logo_url}
                    alt={tenant.name}
                    className="h-14 w-14 rounded-2xl border-2 border-white/30 bg-white object-contain p-1 shadow-md"
                  />
                ) : (
                  <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl border-2 border-white/30 bg-white/15 text-white shadow-inner backdrop-blur-sm">
                    <Store className="h-7 w-7" />
                  </div>
                )}

                <div>
                  <h2 className="text-lg font-bold tracking-tight text-white">
                    {tenant?.name || 'اسم المتجر'}
                  </h2>
                  {tenant?.address && (
                    <div className="mt-1 flex items-center gap-1 text-[11px] text-teal-100">
                      <MapPin className="h-3 w-3 shrink-0" />
                      <span>{tenant.address}</span>
                    </div>
                  )}
                  {tenant?.phone && (
                    <div className="tabular-nums mt-0.5 flex items-center gap-1 text-[11px] text-teal-100">
                      <Phone className="h-3 w-3 shrink-0" />
                      <span dir="ltr">{tenant.phone}</span>
                    </div>
                  )}
                </div>
              </div>
            </div>

            <div className="mt-4 flex items-center justify-between rounded-xl bg-white/15 px-3.5 py-2 text-xs backdrop-blur-sm">
              <span className="font-semibold text-teal-50">{opLabel}</span>
              <span className="tabular-nums rounded-lg bg-white px-2.5 py-0.5 font-mono text-xs font-bold text-[#0F766E]">
                {receipt.receipt_no}
              </span>
            </div>
          </div>

          {/* Lower Details Section */}
          <div className="space-y-4 p-6 text-xs">
            {/* Metadata Grid */}
            <div className="grid grid-cols-2 gap-2.5 rounded-xl border border-gray-100 bg-gray-50/80 p-3">
              <div>
                <span className="text-[10px] text-gray-400">التاريخ والوقت</span>
                <div className="tabular-nums mt-0.5 font-semibold text-gray-800">
                  {formatDateTime(receipt.created_at)}
                </div>
              </div>
              <div>
                <span className="text-[10px] text-gray-400">الموظف / الكاشير</span>
                <div className="mt-0.5 font-semibold text-gray-800">{receipt.cashier_name}</div>
              </div>
              {receipt.warranty_period && (
                <div className="col-span-2 border-t border-gray-200/70 pt-2">
                  <span className="text-[10px] text-gray-400">فترة الضمان</span>
                  <div className="mt-0.5 font-bold text-brand-700">{receipt.warranty_period}</div>
                </div>
              )}
              {receipt.customer && (
                <div className="col-span-2 border-t border-gray-200/70 pt-2">
                  <span className="text-[10px] text-gray-400">بيانات العميل</span>
                  <div className="mt-0.5 flex items-center justify-between font-semibold text-gray-800">
                    <span>{receipt.customer.name}</span>
                    {receipt.customer.phone && (
                      <span className="tabular-nums text-gray-500">{receipt.customer.phone}</span>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Items Table */}
            <div className="overflow-hidden rounded-xl border border-gray-200">
              <table className="w-full text-right text-xs">
                <thead className="bg-gray-100 text-[11px] font-semibold text-gray-600">
                  <tr>
                    <th className="px-3 py-2">التفاصيل / المادة</th>
                    <th className="px-2 py-2 text-center">الكمية</th>
                    <th className="px-3 py-2 text-left">المبلغ</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {receipt.items.map((item, idx) => (
                    <tr key={idx} className={idx % 2 === 1 ? 'bg-gray-50/50' : 'bg-white'}>
                      <td className="px-3 py-2.5 font-medium text-gray-800">
                        {item.product_name}
                      </td>
                      <td className="tabular-nums px-2 py-2.5 text-center font-semibold text-gray-600">
                        {item.qty}
                      </td>
                      <td className="tabular-nums px-3 py-2.5 text-left font-bold text-gray-900">
                        {formatIQD(item.line_total)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Totals Summary Box */}
            <div className="space-y-2 rounded-xl border border-gray-200 bg-gray-50 p-3.5">
              <div className="flex items-center justify-between text-sm font-bold text-gray-900">
                <span>المبلغ الإجمالي:</span>
                <span className="tabular-nums">{formatIQD(receipt.total_amount)}</span>
              </div>
              {tenant?.show_usd ? (
                <div className="flex items-center justify-between text-[11px] text-gray-500">
                  <span>المعادل بالدولار الأمريكي:</span>
                  <span className="tabular-nums font-medium">
                    {formatUSD(receipt.total_amount, tenant.usd_rate)}
                  </span>
                </div>
              ) : null}
              <div className="flex items-center justify-between border-t border-gray-200 pt-2 text-emerald-700">
                <span className="font-semibold">المبلغ المدفوع:</span>
                <span className="tabular-nums font-bold">{formatIQD(receipt.paid_amount)}</span>
              </div>
              <div className="flex items-center justify-between text-amber-700">
                <span className="font-semibold">المبلغ المتبقي:</span>
                <span className="tabular-nums font-bold">{formatIQD(receipt.remaining_amount)}</span>
              </div>
            </div>

            {/* Footer */}
            <div className="border-t border-dashed border-gray-300 pt-3 text-center text-[11px] text-gray-500">
              شكراً لتعاملكم معنا • تمت الطباعة عبر{' '}
              <span className="font-bold text-[#0F766E]">نظام محاسبي</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
