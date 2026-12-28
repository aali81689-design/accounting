import React, { useEffect, useState } from 'react';
import {
  ShieldCheck,
  LogOut,
  Plus,
  Download,
  BellRing,
  CheckCircle2,
  PauseCircle,
  RefreshCw,
  Clock,
  Store,
  DollarSign,
  AlertCircle,
  X,
} from 'lucide-react';
import { apiFetch } from '../lib/api';

interface SuperAdminPageProps {
  onLogout: () => void;
}

export const SuperAdminPage: React.FC<SuperAdminPageProps> = ({ onLogout }) => {
  const [data, setData] = useState<any>(null);
  const [tab, setTab] = useState<'stores' | 'plans' | 'audit'>('stores');
  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState({
    name: '',
    slug: '',
    phone: '',
    address: '',
    manager_name: '',
    manager_email: '',
    manager_password: '',
    plan_id: 1,
  });
  const [msg, setMsg] = useState('');

  const load = () => {
    apiFetch('/api/admin/overview').then(setData).catch(() => {});
  };

  useEffect(() => {
    load();
  }, []);

  const updateStore = async (id: number, action: string, plan_id?: number) => {
    await apiFetch(`/api/admin/stores/${id}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ action, plan_id }),
    });
    setMsg('تم تحديث حالة الاشتراك بنجاح');
    load();
  };

  const createStore = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/admin/stores', {
        method: 'POST',
        body: JSON.stringify(form),
      });
      setModalOpen(false);
      setMsg('تم إنشاء المتجر وتفعيله بنجاح');
      load();
    } catch (err: any) {
      setMsg(err.message);
    }
  };

  const sendBulkRenewal = async () => {
    const res = await apiFetch('/api/admin/notifications/bulk-renewal', { method: 'POST' });
    setMsg(`تم إرسال تنبيهات تجديد جماعية إلى ${res.notified} متجر`);
  };

  const downloadBackup = async () => {
    const backup = await apiFetch('/api/admin/backup');
    const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `muhasabi_backup_${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const m = data?.metrics || {};

  return (
    <div className="min-h-screen bg-[#F8F9FA] text-gray-900 dark:bg-[#111827] dark:text-gray-100">
      <header className="sticky top-0 z-20 border-b border-gray-200 bg-white px-6 py-3 dark:border-gray-800 dark:bg-[#1F2937]">
        <div className="mx-auto flex max-w-[1440px] items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-brand-600 text-white">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-sm font-bold">بوابة إدارة الاشتراكات — نظام محاسبي</h1>
              <p className="text-[11px] text-gray-400">إدارة المتاجر المعزولة والباقات</p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={downloadBackup}
              className="inline-flex items-center gap-1.5 rounded-lg border border-gray-200 bg-white px-3 py-1.5 text-xs font-medium hover:bg-gray-50 dark:border-gray-700 dark:bg-gray-800"
            >
              <Download className="h-3.5 w-3.5" />
              نسخ احتياطي سريع
            </button>
            <button
              onClick={sendBulkRenewal}
              className="inline-flex items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-800 hover:bg-amber-100"
            >
              <BellRing className="h-3.5 w-3.5" />
              تنبيهات تجديد جماعية
            </button>
            <button
              onClick={onLogout}
              className="inline-flex items-center gap-1 rounded-lg p-2 text-xs text-red-600 hover:bg-red-50"
            >
              <LogOut className="h-4 w-4" />
              خروج
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1440px] space-y-5 p-5">
        {msg && (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-700">
            {msg}
          </div>
        )}

        {/* Metrics */}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {[
            { label: 'متاجر نشطة', val: m.active || 0, icon: <CheckCircle2 className="h-4 w-4 text-emerald-600" /> },
            { label: 'موقوفة / مجمدة', val: m.suspended || 0, icon: <PauseCircle className="h-4 w-4 text-red-600" /> },
            { label: 'منتهية', val: m.expired || 0, icon: <AlertCircle className="h-4 w-4 text-red-500" /> },
            { label: 'قريبة الانتهاء (7 أيام)', val: m.expiring_soon || 0, icon: <Clock className="h-4 w-4 text-amber-600" /> },
            { label: 'الإيرادات الشهرية', val: `$${m.monthly_revenue_usd || 0}`, icon: <DollarSign className="h-4 w-4 text-brand-600" /> },
            { label: 'تنبيهات النظام', val: m.error_alerts || 0, icon: <Store className="h-4 w-4 text-amber-600" /> },
          ].map((c, i) => (
            <div
              key={i}
              className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm dark:border-gray-800 dark:bg-[#1F2937]"
            >
              <div className="flex items-center justify-between text-xs text-gray-500">
                <span>{c.label}</span>
                {c.icon}
              </div>
              <div className="tabular-nums mt-2 text-xl font-bold">{c.val}</div>
            </div>
          ))}
        </div>

        {/* Navigation Tabs */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-gray-200 bg-white p-3 shadow-sm dark:border-gray-800 dark:bg-[#1F2937]">
          <div className="flex gap-1.5 text-xs">
            <button
              onClick={() => setTab('stores')}
              className={`rounded-lg px-3.5 py-2 font-semibold ${
                tab === 'stores' ? 'bg-brand-600 text-white' : 'bg-gray-50 text-gray-600 dark:bg-gray-800 dark:text-gray-300'
              }`}
            >
              المتاجر والاشتراكات
            </button>
            <button
              onClick={() => setTab('plans')}
              className={`rounded-lg px-3.5 py-2 font-semibold ${
                tab === 'plans' ? 'bg-brand-600 text-white' : 'bg-gray-50 text-gray-600 dark:bg-gray-800 dark:text-gray-300'
              }`}
            >
              الباقات
            </button>
            <button
              onClick={() => setTab('audit')}
              className={`rounded-lg px-3.5 py-2 font-semibold ${
                tab === 'audit' ? 'bg-brand-600 text-white' : 'bg-gray-50 text-gray-600 dark:bg-gray-800 dark:text-gray-300'
              }`}
            >
              سجل العمليات (Audit Log)
            </button>
          </div>

          <button
            onClick={() => setModalOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-brand-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-brand-700"
          >
            <Plus className="h-4 w-4" />
            إضافة متجر جديد
          </button>
        </div>

        {tab === 'stores' && (
          <div className="overflow-x-auto rounded-xl border border-gray-200 bg-white shadow-sm dark:border-gray-800 dark:bg-[#1F2937]">
            <table className="w-full text-right text-xs">
              <thead className="border-b border-gray-200 bg-gray-50 text-gray-500 dark:border-gray-800 dark:bg-gray-800/60">
                <tr>
                  <th className="px-4 py-3">المتجر والرابط</th>
                  <th className="px-4 py-3">الباقة</th>
                  <th className="px-4 py-3">الحالة</th>
                  <th className="px-4 py-3">انتهاء الاشتراك</th>
                  <th className="px-4 py-3">المستخدمون / المواد</th>
                  <th className="px-4 py-3 text-left">إدارة الاشتراك</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
                {(data?.stores || []).map((s: any) => (
                  <tr key={s.id}>
                    <td className="px-4 py-3">
                      <div className="font-bold">{s.name}</div>
                      <div className="font-mono text-[11px] text-brand-600">/store/{s.slug}</div>
                    </td>
                    <td className="px-4 py-3">
                      <select
                        value={s.plan_id}
                        onChange={(e) => updateStore(s.id, 'change_plan', Number(e.target.value))}
                        className="rounded border border-gray-200 bg-gray-50 px-2 py-1 text-xs dark:border-gray-700 dark:bg-gray-800"
                      >
                        {(data?.plans || []).map((p: any) => (
                          <option key={p.id} value={p.id}>
                            {p.name} (${p.price_usd})
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                          s.status === 'active'
                            ? 'bg-emerald-50 text-emerald-700'
                            : s.status === 'grace_readonly'
                            ? 'bg-amber-50 text-amber-700'
                            : 'bg-red-50 text-red-700'
                        }`}
                      >
                        {s.status === 'active'
                          ? 'نشط'
                          : s.status === 'grace_readonly'
                          ? 'سماح قراءة فقط (3 أيام)'
                          : s.status === 'suspended'
                          ? 'موقوف'
                          : 'منتهي'}
                      </span>
                    </td>
                    <td className="tabular-nums px-4 py-3">{s.subscription_end}</td>
                    <td className="tabular-nums px-4 py-3">
                      {s.users_count} مستخدم • {s.products_count} مادة
                    </td>
                    <td className="px-4 py-3 text-left">
                      <div className="inline-flex flex-wrap gap-1.5">
                        <button
                          onClick={() => updateStore(s.id, 'renew')}
                          className="inline-flex items-center gap-1 rounded bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700"
                        >
                          <RefreshCw className="h-3 w-3" />
                          تجديد 30 يوم
                        </button>
                        <button
                          onClick={() => updateStore(s.id, 'grace')}
                          className="rounded bg-amber-100 px-2.5 py-1 text-[11px] font-semibold text-amber-800 hover:bg-amber-200"
                        >
                          سماح 3 أيام
                        </button>
                        {s.status !== 'suspended' ? (
                          <button
                            onClick={() => updateStore(s.id, 'suspend')}
                            className="rounded bg-red-100 px-2.5 py-1 text-[11px] font-semibold text-red-700 hover:bg-red-200"
                          >
                            إيقاف
                          </button>
                        ) : (
                          <button
                            onClick={() => updateStore(s.id, 'activate')}
                            className="rounded bg-brand-600 px-2.5 py-1 text-[11px] font-semibold text-white"
                          >
                            تفعيل
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {tab === 'plans' && (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {(data?.plans || []).map((p: any) => (
              <div
                key={p.id}
                className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm dark:border-gray-800 dark:bg-[#1F2937]"
              >
                <div className="flex items-center justify-between">
                  <h4 className="text-base font-bold">{p.name}</h4>
                  <span className="tabular-nums text-lg font-bold text-brand-600">
                    ${p.price_usd} / شهرياً
                  </span>
                </div>
                <p className="mt-2 text-xs text-gray-500">{p.description}</p>
                <div className="tabular-nums mt-3 text-xs text-gray-600 dark:text-gray-300">
                  حتى {p.max_users} موظف • {p.max_products.toLocaleString()} مادة
                </div>
              </div>
            ))}
          </div>
        )}

        {tab === 'audit' && (
          <div className="overflow-x-auto rounded-xl border border-gray-200 bg-white shadow-sm dark:border-gray-800 dark:bg-[#1F2937]">
            <table className="w-full text-right text-xs">
              <thead className="border-b border-gray-200 bg-gray-50 text-gray-500 dark:border-gray-800 dark:bg-gray-800/60">
                <tr>
                  <th className="px-4 py-3">العملية</th>
                  <th className="px-4 py-3">التفاصيل</th>
                  <th className="px-4 py-3">المتجر</th>
                  <th className="px-4 py-3">المنفذ</th>
                  <th className="px-4 py-3">الوقت</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
                {(data?.auditLogs || []).map((a: any) => (
                  <tr key={a.id}>
                    <td className="px-4 py-2.5 font-semibold">{a.action}</td>
                    <td className="px-4 py-2.5">{a.details}</td>
                    <td className="px-4 py-2.5">{a.tenant_name || 'عام'}</td>
                    <td className="px-4 py-2.5 text-gray-500">{a.actor_email}</td>
                    <td className="tabular-nums px-4 py-2.5 text-gray-400">{a.created_at}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </main>

      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl border border-gray-200 bg-white p-5 shadow-xl dark:border-gray-700 dark:bg-[#1F2937]">
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-sm font-bold">إنشاء متجر جديد معزول</h3>
              <button onClick={() => setModalOpen(false)}>
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={createStore} className="space-y-3 text-xs">
              <input
                required
                placeholder="اسم المتجر (مثال: المنصور مول)"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                className="w-full rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 dark:border-gray-700 dark:bg-gray-800"
              />
              <input
                required
                dir="ltr"
                placeholder="al-mansour-mall"
                value={form.slug}
                onChange={(e) => setForm({ ...form, slug: e.target.value })}
                className="w-full rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 dark:border-gray-700 dark:bg-gray-800"
              />
              <input
                required
                placeholder="اسم مدير المتجر"
                value={form.manager_name}
                onChange={(e) => setForm({ ...form, manager_name: e.target.value })}
                className="w-full rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 dark:border-gray-700 dark:bg-gray-800"
              />
              <input
                required
                type="email"
                dir="ltr"
                placeholder="manager@store.iq"
                value={form.manager_email}
                onChange={(e) => setForm({ ...form, manager_email: e.target.value })}
                className="w-full rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 dark:border-gray-700 dark:bg-gray-800"
              />
              <input
                required
                type="password"
                dir="ltr"
                placeholder="كلمة مرور المدير"
                value={form.manager_password}
                onChange={(e) => setForm({ ...form, manager_password: e.target.value })}
                className="w-full rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 dark:border-gray-700 dark:bg-gray-800"
              />
              <button
                type="submit"
                className="w-full rounded-lg bg-brand-600 py-2.5 font-semibold text-white hover:bg-brand-700"
              >
                إنشاء وتفعيل المتجر
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
