import * as XLSX from 'xlsx';

export function exportPaidInstallmentsToExcel(plans: any[], storeName: string) {
  const paidPlans = plans.filter((p) => p.status === 'paid');
  const rows = paidPlans.map((p) => ({
    'رقم الفاتورة': p.receipt_no || `PLAN-${p.id}`,
    'اسم العميل': p.customer_name,
    'رقم الهاتف': p.customer_phone,
    'المبلغ الإجمالي (د.ع)': p.total_amount,
    'المقدم (د.ع)': p.down_payment,
    'عدد الأقساط': p.installment_count,
    'الحالة': 'مسدد بالكامل',
    'تاريخ الإنشاء': (p.created_at || '').slice(0, 10),
  }));

  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'الأقساط المنتهية');
  const dateStr = new Date().toISOString().slice(0, 10);
  XLSX.writeFile(wb, `أرشيف_الأقساط_${storeName}_${dateStr}.xlsx`);
  return paidPlans.length;
}
