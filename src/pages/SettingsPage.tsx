import React, { useEffect, useState } from 'react';
import { Save, UserPlus, Trash2, Shield, CheckSquare } from 'lucide-react';
import { apiFetch } from '../lib/api';
import type { Tenant } from '../types';

interface SettingsPageProps {
  tenant: Tenant | null;
  onTenantUpdated: (t: Tenant) => void;
}

const ALL_PERMISSIONS = [
  { key: 'pos_cash', label: 'بيع نقدي (الكاشير)' },
  { key: 'pos_installment', label: 'بيع بالأقساط' },
  { key: 'installment_collect', label: 'استلام وطباعة وصولات الأقساط' },
  { key: 'installment_create', label: 'تسجيل عملاء وأقساط جديدة' },
  { key: 'inventory_access', label: 'دخول وإدارة المخزن' },
  { key: 'expenses_access', label: 'إدخال وطباعة وصولات المصروفات والرواتب' },
  { key: 'reports_print', label: 'طباعة الكشوفات الدورية' },
  { key: 'reprint', label: 'إعادة طباعة الوصولات' },
];

export const SettingsPage: React.FC<SettingsPageProps> = ({ tenant, onTenantUpdated }) => {
  const [form, setForm] = useState({
    name: tenant?.name || '',
    phone: tenant?.phone || '',
    address: tenant?.address || '',
    logo_url: tenant?.logo_url || '',
    usd_rate: tenant?.usd_rate || 1500,
    show_usd: Boolean(tenant?.show_usd),
  });
  const [users, setUsers] = useState<any[]>([]);
  const [userForm, setUserForm] = useState({
    name: '',
    email: '',
    password: '',
    role: 'employee',
    permissions: ALL_PERMISSIONS.map((p) => p.key),
  });
  const [editingUser, setEditingUser] = useState<any | null>(null);
  const [msg, setMsg] = useState('');

  const loadUsers = () => {
    apiFetch('/api/store/users').then(setUsers).catch(() => {});
  };

  useEffect(() => {
    loadUsers();
  }, []);

  const saveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiFetch('/api/store/settings', {
      method: 'PUT',
      body: JSON.stringify(form),
    });
    const updated = await apiFetch<Tenant>('/api/store/settings');
    onTenantUpdated(updated);
    setMsg('تم حفظ إعدادات المتجر بنجاح');
  };

  const toggleNewPerm = (key: string) => {
    setUserForm((prev) => ({
      ...prev,
      permissions: prev.permissions.includes(key)
        ? prev.permissions.filter((p) => p !== key)
        : [...prev.permissions, key],
    }));
  };

  const addUser = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/store/users', {
        method: 'POST',
        body: JSON.stringify(userForm),
      });
      setUserForm({
        name: '',
        email: '',
        password: '',
        role: 'employee',
        permissions: ALL_PERMISSIONS.map((p) => p.key),
      });
      setMsg('تم إنشاء حساب الموظف مع صلاحياته بنجاح');
      loadUsers();
    } catch (err: any) {
      setMsg(err.message);
    }
  };

  const saveEditPermissions = async () => {
    if (!editingUser) return;
    await apiFetch(`/api/store/users/${editingUser.id}/permissions`, {
      method: 'PUT',
      body: JSON.stringify({ permissions: editingUser.permsList, role: editingUser.role }),
    });
    setEditingUser(null);
    setMsg('تم تحديث صلاحيات الموظف بنجاح');
    loadUsers();
  };

  const deleteUser = async (id: number) => {
    if (!confirm('حذف هذا الحساب نهائياً؟')) return;
    await apiFetch(`/api/store/users/${id}`, { method: 'DELETE' });
    loadUsers();
  };

  return (
    <div className="space-y-5">
      {msg && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-700 dark:border-emerald-900/50 dark:bg-emerald-900/20 dark:text-emerald-300">
          {msg}
        </div>
      )}

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        {/* Store Settings */}
        <form
          onSubmit={saveSettings}
          className="space-y-4 rounded-2xl border border-gray-200/80 bg-white p-5 text-xs shadow-sm dark:border-gray-800 dark:bg-[#111827]"
        >
          <h3 className="text-sm font-bold">إعدادات المتجر والعملة والوصولات</h3>
          <div>
            <label className="mb-1 block font-medium">اسم المتجر</label>
            <input
              required
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              className="w-full rounded-xl border border-gray-200 bg-gray-50 px-3 py-2 dark:border-gray-700 dark:bg-gray-800"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block font-medium">رقم الهاتف</label>
              <input
                value={form.phone}
                onChange={(e) => setForm({ ...form, phone: e.target.value })}
                className="tabular-nums w-full rounded-xl border border-gray-200 bg-gray-50 px-3 py-2 dark:border-gray-700 dark:bg-gray-800"
              />
            </div>
            <div>
              <label className="mb-1 block font-medium">سعر صرف الدولار (د.ع)</label>
              <input
                type="text"
                inputMode="numeric"
                value={form.usd_rate}
                onChange={(e) => setForm({ ...form, usd_rate: Number(e.target.value.replace(/[^0-9]/g, '') || 1500) })}
                className="tabular-nums w-full rounded-xl border border-gray-200 bg-gray-50 px-3 py-2 dark:border-gray-700 dark:bg-gray-800"
              />
            </div>
          </div>
          <div>
            <label className="mb-1 block font-medium">العنوان (يظهر في الوصل)</label>
            <input
              value={form.address}
              onChange={(e) => setForm({ ...form, address: e.target.value })}
              className="w-full rounded-xl border border-gray-200 bg-gray-50 px-3 py-2 dark:border-gray-700 dark:bg-gray-800"
            />
          </div>
          <div>
            <label className="mb-1 block font-medium">شعار المتجر (يظهر أعلى الوصل)</label>
            <div className="flex items-center gap-3">
              {form.logo_url && (
                <img
                  src={form.logo_url}
                  alt="شعار المتجر"
                  className="h-10 w-10 rounded-lg border border-gray-200 object-contain p-0.5"
                />
              )}
              <input
                type="file"
                accept="image/*"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  const reader = new FileReader();
                  reader.onload = () => setForm({ ...form, logo_url: String(reader.result || '') });
                  reader.readAsDataURL(file);
                }}
                className="w-full text-xs text-gray-500 file:ml-3 file:rounded-lg file:border-0 file:bg-brand-50 file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-brand-700 hover:file:bg-brand-100"
              />
            </div>
          </div>
          <label className="flex items-center gap-2 pt-1">
            <input
              type="checkbox"
              checked={form.show_usd}
              onChange={(e) => setForm({ ...form, show_usd: e.target.checked })}
              className="rounded text-brand-600"
            />
            <span>إظهار المعادل بالدولار الأمريكي ($) بجانب الدينار العراقي</span>
          </label>
          <button
            type="submit"
            className="inline-flex items-center gap-1.5 rounded-xl bg-brand-600 px-5 py-2.5 font-semibold text-white hover:bg-brand-700"
          >
            <Save className="h-4 w-4" />
            حفظ الإعدادات
          </button>
        </form>

        {/* Store Accounts & Granular Permissions */}
        <div className="space-y-4 rounded-2xl border border-gray-200/80 bg-white p-5 text-xs shadow-sm dark:border-gray-800 dark:bg-[#111827]">
          <h3 className="flex items-center gap-1.5 text-sm font-bold">
            <Shield className="h-4 w-4 text-brand-600" />
            حسابات الموظفين وتحديد الصلاحيات
          </h3>
          <form onSubmit={addUser} className="space-y-3">
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <input
                required
                placeholder="اسم الموظف"
                value={userForm.name}
                onChange={(e) => setUserForm({ ...userForm, name: e.target.value })}
                className="rounded-xl border border-gray-200 bg-gray-50 px-3 py-2 dark:border-gray-700 dark:bg-gray-800"
              />
              <input
                required
                type="email"
                dir="ltr"
                placeholder="email@store.iq"
                value={userForm.email}
                onChange={(e) => setUserForm({ ...userForm, email: e.target.value })}
                className="rounded-xl border border-gray-200 bg-gray-50 px-3 py-2 dark:border-gray-700 dark:bg-gray-800"
              />
              <input
                required
                type="password"
                dir="ltr"
                placeholder="كلمة المرور"
                value={userForm.password}
                onChange={(e) => setUserForm({ ...userForm, password: e.target.value })}
                className="rounded-xl border border-gray-200 bg-gray-50 px-3 py-2 dark:border-gray-700 dark:bg-gray-800"
              />
              <select
                value={userForm.role}
                onChange={(e) => setUserForm({ ...userForm, role: e.target.value })}
                className="rounded-xl border border-gray-200 bg-gray-50 px-3 py-2 dark:border-gray-700 dark:bg-gray-800"
              >
                <option value="employee">موظف (صلاحيات مخصصة)</option>
                <option value="manager">مدير (صلاحية كاملة)</option>
              </select>
            </div>

            {userForm.role === 'employee' && (
              <div className="rounded-xl border border-gray-100 bg-gray-50/70 p-3 dark:border-gray-800 dark:bg-gray-800/40">
                <div className="mb-2 font-semibold text-gray-700 dark:text-gray-300">
                  تحديد صلاحيات الموظف:
                </div>
                <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                  {ALL_PERMISSIONS.map((perm) => (
                    <label key={perm.key} className="flex cursor-pointer items-center gap-2">
                      <input
                        type="checkbox"
                        checked={userForm.permissions.includes(perm.key)}
                        onChange={() => toggleNewPerm(perm.key)}
                        className="rounded text-brand-600"
                      />
                      <span>{perm.label}</span>
                    </label>
                  ))}
                </div>
              </div>
            )}

            <button
              type="submit"
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-brand-600 py-2.5 font-semibold text-white hover:bg-brand-700"
            >
              <UserPlus className="h-4 w-4" />
              إنشاء حساب الموظف
            </button>
          </form>

          <div className="divide-y divide-gray-100 border-t border-gray-100 pt-2 dark:divide-gray-800 dark:border-gray-800">
            {users.map((u) => {
              const permsList: string[] = (() => {
                try {
                  return JSON.parse(u.permissions || '[]');
                } catch {
                  return [];
                }
              })();
              return (
                <div key={u.id} className="flex items-center justify-between py-2.5">
                  <div>
                    <div className="font-semibold">{u.name}</div>
                    <div className="text-[11px] text-gray-400">{u.email}</div>
                  </div>
                  <div className="flex items-center gap-2">
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                        u.role === 'manager'
                          ? 'bg-brand-50 text-brand-700'
                          : 'bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-300'
                      }`}
                    >
                      {u.role === 'manager' ? 'مدير' : `موظف (${permsList.length} صلاحيات)`}
                    </span>
                    {u.role === 'employee' && (
                      <button
                        onClick={() => setEditingUser({ ...u, permsList })}
                        className="inline-flex items-center gap-1 rounded-lg bg-gray-100 px-2 py-1 text-[11px] font-medium text-brand-700 hover:bg-brand-50 dark:bg-gray-800 dark:text-brand-300"
                      >
                        <CheckSquare className="h-3 w-3" />
                        الصلاحيات
                      </button>
                    )}
                    <button
                      onClick={() => deleteUser(u.id)}
                      className="rounded p-1 text-gray-400 hover:text-red-600"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Edit Employee Permissions Modal */}
      {editingUser && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl border border-gray-200 bg-white p-5 text-xs shadow-xl dark:border-gray-700 dark:bg-[#111827]">
            <h3 className="mb-3 text-sm font-bold">تعديل صلاحيات: {editingUser.name}</h3>
            <div className="space-y-2">
              {ALL_PERMISSIONS.map((perm) => (
                <label key={perm.key} className="flex cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={editingUser.permsList.includes(perm.key)}
                    onChange={() =>
                      setEditingUser((prev: any) => ({
                        ...prev,
                        permsList: prev.permsList.includes(perm.key)
                          ? prev.permsList.filter((k: string) => k !== perm.key)
                          : [...prev.permsList, perm.key],
                      }))
                    }
                    className="rounded text-brand-600"
                  />
                  <span>{perm.label}</span>
                </label>
              ))}
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <button
                onClick={() => setEditingUser(null)}
                className="rounded-xl border border-gray-200 px-4 py-2 dark:border-gray-700"
              >
                إلغاء
              </button>
              <button
                onClick={saveEditPermissions}
                className="rounded-xl bg-brand-600 px-5 py-2 font-semibold text-white hover:bg-brand-700"
              >
                حفظ الصلاحيات
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
