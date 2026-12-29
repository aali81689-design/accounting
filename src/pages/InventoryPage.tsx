import React, { useEffect, useMemo, useState } from 'react';
import {
  Plus,
  Edit3,
  Trash2,
  List,
  Columns3,
  BarChart2,
  AlertTriangle,
  Clock,
  RefreshCcw,
  X,
  Printer,
  Upload,
  Image as ImageIcon,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import { formatIQD } from '../lib/format';
import type { AuthUser, Product } from '../types';

interface InventoryPageProps {
  user: AuthUser;
  onSubActions?: (actions: React.ReactNode, viewSwitcher: React.ReactNode) => void;
}

export const InventoryPage: React.FC<InventoryPageProps> = ({ user }) => {
  const [products, setProducts] = useState<Product[]>([]);
  const [view, setView] = useState<'list' | 'kanban' | 'chart'>('list');
  const [filter, setFilter] = useState<'all' | 'low' | 'stagnant'>('all');
  const [modalOpen, setModalOpen] = useState(false);
  const [printOpen, setPrintOpen] = useState(false);
  const [formTab, setFormTab] = useState<'basic' | 'pricing'>('basic');
  const [editing, setEditing] = useState<Product | null>(null);
  const [form, setForm] = useState({
    barcode: '',
    name: '',
    category: 'عام',
    unit: 'قطعة',
    buy_price: 0,
    sell_price: 0,
    installment_price: 0,
    quantity: 0,
    min_stock: 5,
    reorder_qty: 15,
    image_url: '',
    is_public: true,
  });
  const [uploadingImage, setUploadingImage] = useState(false);
  const [error, setError] = useState('');

  const load = () => {
    apiFetch<Product[]>('/api/inventory')
      .then(setProducts)
      .catch((e) => setError(e.message));
  };

  useEffect(() => {
    load();
  }, []);

  const openAdd = () => {
    setEditing(null);
    setForm({
      barcode: String(Date.now()).slice(-10),
      name: '',
      category: 'عام',
      unit: 'قطعة',
      buy_price: 0,
      sell_price: 0,
      installment_price: 0,
      quantity: 0,
      min_stock: 5,
      reorder_qty: 15,
      image_url: '',
      is_public: true,
    });
    setFormTab('basic');
    setModalOpen(true);
  };

  const openEdit = (p: Product) => {
    setEditing(p);
    setForm({
      barcode: p.barcode,
      name: p.name,
      category: p.category,
      unit: p.unit,
      buy_price: p.buy_price,
      sell_price: p.sell_price,
      installment_price: p.installment_price || p.sell_price,
      quantity: p.quantity,
      min_stock: p.min_stock,
      reorder_qty: p.reorder_qty,
      image_url: p.image_url || '',
      is_public: p.is_public !== 0,
    });
    setFormTab('basic');
    setModalOpen(true);
  };

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      setError('حجم الصورة يجب أن لا يتجاوز 2 ميجابايت');
      return;
    }
    setError('');
    setUploadingImage(true);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('تعذر قراءة ملف الصورة'));
        reader.readAsDataURL(file);
      });
      const res = await apiFetch<{ image_url: string }>('/api/inventory/upload-image', {
        method: 'POST',
        body: JSON.stringify({ image_base64: dataUrl }),
      });
      setForm((f) => ({ ...f, image_url: res.image_url }));
    } catch (err: any) {
      setError(err.message);
    } finally {
      setUploadingImage(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      if (editing) {
        await apiFetch(`/api/inventory/${editing.id}`, {
          method: 'PUT',
          body: JSON.stringify(form),
        });
      } else {
        await apiFetch('/api/inventory', {
          method: 'POST',
          body: JSON.stringify(form),
        });
      }
      setModalOpen(false);
      load();
    } catch (err: any) {
      setError(err.message);
    }
  };

  const handleDelete = async (id: number) => {
    if (!confirm('هل أنت متأكد من حذف هذه المادة؟')) return;
    try {
      await apiFetch(`/api/inventory/${id}`, { method: 'DELETE' });
      load();
    } catch (err: any) {
      setError(err.message);
    }
  };

  const filtered = useMemo(() => {
    if (filter === 'low') return products.filter((p) => p.is_low_stock);
    if (filter === 'stagnant') return products.filter((p) => p.is_stagnant);
    return products;
  }, [products, filter]);

  const totals = useMemo(() => {
    return filtered.reduce(
      (acc, p) => {
        acc.qty += p.quantity;
        acc.costValue += p.buy_price * p.quantity;
        acc.sellValue += p.sell_price * p.quantity;
        acc.instValue += (p.installment_price || p.sell_price) * p.quantity;
        return acc;
      },
      { qty: 0, costValue: 0, sellValue: 0, instValue: 0 }
    );
  }, [filtered]);

  return (
    <div className="space-y-4 pb-16">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-gray-200 bg-white p-3.5 shadow-sm dark:border-gray-800 dark:bg-[#1F2937]">
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={openAdd}
            className="inline-flex items-center gap-1.5 rounded-lg bg-brand-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-brand-700"
          >
            <Plus className="h-4 w-4" />
            إضافة مادة جديدة
          </button>

          <button
            onClick={() => setPrintOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-gray-200 bg-white px-3.5 py-2 text-xs font-semibold text-gray-700 hover:bg-gray-50 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-200"
          >
            <Printer className="h-4 w-4 text-brand-600" />
            طباعة جرد المواد
          </button>

          <div className="flex items-center gap-1 rounded-lg border border-gray-200 bg-gray-50 p-1 text-xs dark:border-gray-700 dark:bg-gray-800">
            <button
              onClick={() => setFilter('all')}
              className={`rounded-md px-2.5 py-1 font-medium ${
                filter === 'all' ? 'bg-white shadow-sm dark:bg-gray-700' : 'text-gray-500'
              }`}
            >
              الكل ({products.length})
            </button>
            <button
              onClick={() => setFilter('low')}
              className={`rounded-md px-2.5 py-1 font-medium ${
                filter === 'low' ? 'bg-white text-amber-600 shadow-sm dark:bg-gray-700' : 'text-gray-500'
              }`}
            >
              قريبة النفاد ({products.filter((p) => p.is_low_stock).length})
            </button>
            <button
              onClick={() => setFilter('stagnant')}
              className={`rounded-md px-2.5 py-1 font-medium ${
                filter === 'stagnant' ? 'bg-white text-red-600 shadow-sm dark:bg-gray-700' : 'text-gray-500'
              }`}
            >
              مواد راكدة ({products.filter((p) => p.is_stagnant).length})
            </button>
          </div>
        </div>

        {/* View Switcher: List / Kanban / Chart */}
        <div className="flex items-center gap-1 rounded-lg border border-gray-200 bg-gray-50 p-1 dark:border-gray-700 dark:bg-gray-800">
          <button
            onClick={() => setView('list')}
            className={`rounded-md p-1.5 ${view === 'list' ? 'bg-white shadow-sm dark:bg-gray-700' : 'text-gray-500'}`}
            title="عرض قائمة"
          >
            <List className="h-4 w-4" />
          </button>
          <button
            onClick={() => setView('kanban')}
            className={`rounded-md p-1.5 ${view === 'kanban' ? 'bg-white shadow-sm dark:bg-gray-700' : 'text-gray-500'}`}
            title="عرض كانبان"
          >
            <Columns3 className="h-4 w-4" />
          </button>
          <button
            onClick={() => setView('chart')}
            className={`rounded-md p-1.5 ${view === 'chart' ? 'bg-white shadow-sm dark:bg-gray-700' : 'text-gray-500'}`}
            title="عرض رسم بياني"
          >
            <BarChart2 className="h-4 w-4" />
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-xs text-red-700 dark:border-red-900/50 dark:bg-red-900/20 dark:text-red-300">
          {error}
        </div>
      )}

      {/* List View */}
      {view === 'list' && (
        <div className="overflow-x-auto rounded-xl border border-gray-200 bg-white shadow-sm dark:border-gray-800 dark:bg-[#1F2937]">
          <table className="w-full text-right text-xs">
            <thead className="border-b border-gray-200 bg-gray-50 text-gray-500 dark:border-gray-800 dark:bg-gray-800/60 dark:text-gray-400">
              <tr>
                <th className="px-4 py-3 font-medium">الباركود</th>
                <th className="px-4 py-3 font-medium">اسم المادة</th>
                <th className="px-4 py-3 font-medium">التصنيف</th>
                <th className="px-4 py-3 font-medium">سعر الشراء</th>
                <th className="px-4 py-3 font-medium">البيع النقدي</th>
                <th className="px-4 py-3 font-medium">البيع بالأقساط</th>
                <th className="px-4 py-3 font-medium">الكمية</th>
                <th className="px-4 py-3 font-medium">الحالة واقتراح الطلب</th>
                <th className="px-4 py-3 text-left font-medium">إجراءات</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
              {filtered.map((p) => (
                <tr key={p.id} className="hover:bg-gray-50/70 dark:hover:bg-gray-800/40">
                  <td className="tabular-nums px-4 py-3 font-mono text-gray-500">{p.barcode}</td>
                  <td className="px-4 py-3 font-semibold text-gray-900 dark:text-gray-100">
                    <div className="flex items-center gap-2.5">
                      {p.image_url ? (
                        <img
                          src={p.image_url}
                          alt={p.name}
                          className="h-9 w-9 shrink-0 rounded-lg border border-gray-200 object-cover dark:border-gray-700"
                        />
                      ) : (
                        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-dashed border-gray-200 bg-gray-50 text-gray-400 dark:border-gray-700 dark:bg-gray-800">
                          <ImageIcon className="h-4 w-4" />
                        </div>
                      )}
                      <span>{p.name}</span>
                    </div>
                  </td>
                  <td className="px-4 py-3 text-gray-500">{p.category}</td>
                  <td className="tabular-nums px-4 py-3">{formatIQD(p.buy_price)}</td>
                  <td className="tabular-nums px-4 py-3 font-semibold text-brand-700 dark:text-brand-400">
                    {formatIQD(p.sell_price)}
                  </td>
                  <td className="tabular-nums px-4 py-3 font-semibold text-plum-600 dark:text-purple-400">
                    {formatIQD(p.installment_price || p.sell_price)}
                  </td>
                  <td className="tabular-nums px-4 py-3 font-bold">
                    {p.quantity} {p.unit}
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap gap-1.5">
                      {p.is_low_stock ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-700 dark:bg-amber-900/30 dark:text-amber-300">
                          <AlertTriangle className="h-3 w-3" />
                          أوشكت على النفاد (اطلب {p.suggested_reorder_qty})
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300">
                          متوفر
                        </span>
                      )}
                      {p.is_stagnant && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-red-50 px-2 py-0.5 text-[11px] font-medium text-red-700 dark:bg-red-900/30 dark:text-red-300">
                          <Clock className="h-3 w-3" />
                          راكدة
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="px-4 py-3 text-left">
                    <div className="inline-flex items-center gap-1">
                      <button
                        onClick={() => openEdit(p)}
                        className="rounded-lg p-1.5 text-gray-500 hover:bg-gray-100 hover:text-brand-600 dark:hover:bg-gray-800"
                        title="تعديل"
                      >
                        <Edit3 className="h-4 w-4" />
                      </button>
                      {user.role === 'manager' && (
                        <button
                          onClick={() => handleDelete(p.id)}
                          className="rounded-lg p-1.5 text-gray-500 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-900/20"
                          title="حذف"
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
      )}

      {/* Kanban View */}
      {view === 'kanban' && (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          {[
            {
              title: 'متوفر بالمخزن',
              items: products.filter((p) => !p.is_low_stock && !p.is_stagnant),
              badge: 'bg-emerald-50 text-emerald-700',
            },
            {
              title: 'أوشك على النفاد (اقتراح إعادة طلب)',
              items: products.filter((p) => p.is_low_stock),
              badge: 'bg-amber-50 text-amber-700',
            },
            {
              title: 'مواد راكدة (+30 يوم)',
              items: products.filter((p) => p.is_stagnant),
              badge: 'bg-red-50 text-red-700',
            },
          ].map((col, idx) => (
            <div
              key={idx}
              className="rounded-xl border border-gray-200 bg-gray-50/70 p-3 dark:border-gray-800 dark:bg-gray-900/40"
            >
              <div className="mb-3 flex items-center justify-between">
                <h4 className="text-xs font-bold text-gray-700 dark:text-gray-200">{col.title}</h4>
                <span className={`tabular-nums rounded-full px-2 py-0.5 text-[11px] font-bold ${col.badge}`}>
                  {col.items.length}
                </span>
              </div>
              <div className="space-y-2.5">
                {col.items.map((p) => (
                  <div
                    key={p.id}
                    className="rounded-xl border border-gray-200 bg-white p-3 shadow-sm dark:border-gray-800 dark:bg-[#1F2937]"
                  >
                    <div className="flex items-start justify-between">
                      <span className="text-sm font-semibold">{p.name}</span>
                      <button onClick={() => openEdit(p)} className="text-gray-400 hover:text-brand-600">
                        <Edit3 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    <div className="tabular-nums mt-2 flex items-center justify-between text-xs text-gray-500">
                      <span>الكمية: {p.quantity}</span>
                      <span className="font-bold text-brand-600">{formatIQD(p.sell_price)}</span>
                    </div>
                    {p.is_low_stock && (
                      <div className="mt-2 flex items-center gap-1 text-[11px] font-medium text-amber-600">
                        <RefreshCcw className="h-3 w-3" />
                        اقتراح طلب: {p.suggested_reorder_qty} {p.unit}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Chart View */}
      {view === 'chart' && (
        <div className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm dark:border-gray-800 dark:bg-[#1F2937]">
          <h3 className="mb-4 text-sm font-bold">توزيع كميات المخزون حسب المادة</h3>
          <div className="space-y-3">
            {filtered.map((p) => {
              const maxQ = Math.max(1, ...filtered.map((x) => x.quantity));
              const pct = Math.min(100, Math.round((p.quantity / maxQ) * 100));
              return (
                <div key={p.id} className="space-y-1">
                  <div className="flex justify-between text-xs">
                    <span className="font-medium">{p.name}</span>
                    <span className="tabular-nums font-bold">
                      {p.quantity} {p.unit}
                    </span>
                  </div>
                  <div className="h-2.5 w-full overflow-hidden rounded-full bg-gray-100 dark:bg-gray-800">
                    <div
                      style={{ width: `${pct}%` }}
                      className={`h-full rounded-full ${
                        p.is_low_stock ? 'bg-amber-500' : 'bg-brand-600'
                      }`}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Sticky Bottom Summary Bar */}
      <div className="fixed bottom-0 left-0 right-0 z-20 border-t border-gray-200 bg-white/95 px-6 py-2.5 backdrop-blur dark:border-gray-800 dark:bg-[#1F2937]/95">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-4 text-xs">
          <div className="flex items-center gap-6">
            <span>
              عدد المواد: <strong className="tabular-nums">{filtered.length}</strong>
            </span>
            <span>
              إجمالي القطع: <strong className="tabular-nums">{totals.qty}</strong>
            </span>
          </div>
          <div className="flex items-center gap-6">
            <span>
              قيمة الشراء: <strong className="tabular-nums">{formatIQD(totals.costValue)}</strong>
            </span>
            <span className="text-brand-700 dark:text-brand-400">
              قيمة البيع المتوقعة:{' '}
              <strong className="tabular-nums">{formatIQD(totals.sellValue)}</strong>
            </span>
          </div>
        </div>
      </div>

      {/* Tabbed Add/Edit Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm">
          <div className="w-full max-w-lg rounded-2xl border border-gray-200 bg-white shadow-xl dark:border-gray-700 dark:bg-[#1F2937]">
            <div className="flex items-center justify-between border-b border-gray-100 px-5 py-3.5 dark:border-gray-800">
              <h3 className="text-sm font-bold">
                {editing ? 'تعديل بيانات المادة' : 'إضافة مادة جديدة'}
              </h3>
              <button onClick={() => setModalOpen(false)} className="text-gray-400 hover:text-gray-600">
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex border-b border-gray-100 px-5 text-xs dark:border-gray-800">
              <button
                type="button"
                onClick={() => setFormTab('basic')}
                className={`border-b-2 px-4 py-2.5 font-semibold ${
                  formTab === 'basic'
                    ? 'border-brand-600 text-brand-600'
                    : 'border-transparent text-gray-500'
                }`}
              >
                البيانات الأساسية
              </button>
              <button
                type="button"
                onClick={() => setFormTab('pricing')}
                className={`border-b-2 px-4 py-2.5 font-semibold ${
                  formTab === 'pricing'
                    ? 'border-brand-600 text-brand-600'
                    : 'border-transparent text-gray-500'
                }`}
              >
                الأسعار وحدود المخزون
              </button>
            </div>

            <form onSubmit={handleSave} className="space-y-4 p-5 text-xs">
              {formTab === 'basic' ? (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block font-medium">الباركود</label>
                    <input
                      required
                      value={form.barcode}
                      onChange={(e) => setForm({ ...form, barcode: e.target.value })}
                      className="tabular-nums w-full rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 dark:border-gray-700 dark:bg-gray-800"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block font-medium">اسم المادة</label>
                    <input
                      required
                      value={form.name}
                      onChange={(e) => setForm({ ...form, name: e.target.value })}
                      className="w-full rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 dark:border-gray-700 dark:bg-gray-800"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block font-medium">التصنيف</label>
                    <input
                      value={form.category}
                      onChange={(e) => setForm({ ...form, category: e.target.value })}
                      className="w-full rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 dark:border-gray-700 dark:bg-gray-800"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block font-medium">الوحدة</label>
                    <input
                      value={form.unit}
                      onChange={(e) => setForm({ ...form, unit: e.target.value })}
                      className="w-full rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 dark:border-gray-700 dark:bg-gray-800"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="mb-1 block font-medium">صورة المادة (للعرض في موقع المتجر)</label>
                    <div className="flex items-center gap-3">
                      {form.image_url ? (
                        <img
                          src={form.image_url}
                          alt="معاينة"
                          className="h-14 w-14 rounded-xl border border-gray-200 object-cover dark:border-gray-700"
                        />
                      ) : (
                        <div className="flex h-14 w-14 items-center justify-center rounded-xl border border-dashed border-gray-300 bg-gray-50 text-gray-400 dark:border-gray-700 dark:bg-gray-800">
                          <ImageIcon className="h-5 w-5" />
                        </div>
                      )}
                      <label className="flex flex-1 cursor-pointer items-center justify-center gap-2 rounded-lg border border-dashed border-gray-300 bg-gray-50 px-3 py-3 text-gray-600 hover:bg-gray-100 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-300">
                        <Upload className="h-4 w-4" />
                        <span>{uploadingImage ? 'جاري رفع الصورة...' : 'اختر صورة (PNG / JPG / WEBP)'}</span>
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/webp"
                          className="hidden"
                          disabled={uploadingImage}
                          onChange={handleImageUpload}
                        />
                      </label>
                      {form.image_url && (
                        <button
                          type="button"
                          onClick={() => setForm({ ...form, image_url: '' })}
                          className="rounded-lg border border-red-200 px-2.5 py-2 text-red-600 hover:bg-red-50"
                        >
                          حذف
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="sm:col-span-2">
                    <label className="inline-flex cursor-pointer items-center gap-2 font-medium text-gray-700 dark:text-gray-300">
                      <input
                        type="checkbox"
                        checked={form.is_public}
                        onChange={(e) => setForm({ ...form, is_public: e.target.checked })}
                        className="h-4 w-4 rounded border-gray-300 text-brand-600"
                      />
                      <span>نشر المادة في موقع العرض العام للمواطنين</span>
                    </label>
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="mb-1 block font-medium">سعر الشراء (د.ع)</label>
                    <input
                      type="number"
                      min={0}
                      value={form.buy_price}
                      onChange={(e) => setForm({ ...form, buy_price: Number(e.target.value) })}
                      className="tabular-nums w-full rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 dark:border-gray-700 dark:bg-gray-800"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block font-medium">سعر البيع النقدي (د.ع)</label>
                    <input
                      type="number"
                      min={0}
                      value={form.sell_price}
                      onChange={(e) => setForm({ ...form, sell_price: Number(e.target.value) })}
                      className="tabular-nums w-full rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 dark:border-gray-700 dark:bg-gray-800"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block font-medium">سعر البيع بالأقساط (د.ع)</label>
                    <input
                      type="number"
                      min={0}
                      value={form.installment_price}
                      onChange={(e) =>
                        setForm({ ...form, installment_price: Number(e.target.value) })
                      }
                      className="tabular-nums w-full rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 dark:border-gray-700 dark:bg-gray-800"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block font-medium">الكمية الحالية</label>
                    <input
                      type="number"
                      min={0}
                      value={form.quantity}
                      onChange={(e) => setForm({ ...form, quantity: Number(e.target.value) })}
                      className="tabular-nums w-full rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 dark:border-gray-700 dark:bg-gray-800"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block font-medium">حد التنبيه (الحد الأدنى)</label>
                    <input
                      type="number"
                      min={0}
                      value={form.min_stock}
                      onChange={(e) => setForm({ ...form, min_stock: Number(e.target.value) })}
                      className="tabular-nums w-full rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 dark:border-gray-700 dark:bg-gray-800"
                    />
                  </div>
                </div>
              )}

              <div className="flex justify-end gap-2 border-t border-gray-100 pt-3 dark:border-gray-800">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="rounded-lg border border-gray-200 px-4 py-2 font-medium hover:bg-gray-50 dark:border-gray-700"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  className="rounded-lg bg-brand-600 px-5 py-2 font-semibold text-white hover:bg-brand-700"
                >
                  حفظ المادة
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Printable Inventory Stocktake Modal */}
      {printOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <div className="max-h-[90vh] w-full max-w-4xl overflow-y-auto rounded-2xl border border-gray-200 bg-white shadow-2xl dark:border-gray-700 dark:bg-gray-800">
            <div className="sticky top-0 z-10 flex items-center justify-between border-b border-gray-100 bg-gray-50 px-6 py-3.5 dark:border-gray-700 dark:bg-gray-900">
              <h3 className="text-sm font-bold">معاينة طباعة جرد المواد</h3>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-brand-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-brand-700"
                >
                  <Printer className="h-3.5 w-3.5" />
                  طباعة الجرد
                </button>
                <button
                  onClick={() => setPrintOpen(false)}
                  className="rounded-xl p-1.5 text-gray-500 hover:bg-gray-200"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div id="printable-inventory" className="space-y-5 bg-white p-6 text-xs text-gray-900">
              <div className="flex items-center justify-between rounded-2xl bg-gradient-to-l from-[#0F766E] to-[#115E59] p-5 text-white">
                <div>
                  <h2 className="text-lg font-bold">تقرير جرد المخزن التفصيلي</h2>
                  <p className="mt-0.5 text-teal-100">إجمالي المواد: {filtered.length} مادة ({totals.qty} قطعة)</p>
                </div>
                <div className="tabular-nums text-left text-xs text-teal-100">
                  التاريخ: {new Date().toISOString().slice(0, 10)}
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div className="rounded-xl border border-gray-200 p-3">
                  <div className="text-gray-500">إجمالي قيمة الشراء</div>
                  <div className="tabular-nums mt-1 text-sm font-bold">{formatIQD(totals.costValue)}</div>
                </div>
                <div className="rounded-xl border border-brand-200 bg-brand-50/50 p-3">
                  <div className="text-brand-700">الإجمالي بسعر البيع النقدي</div>
                  <div className="tabular-nums mt-1 text-sm font-bold text-brand-800">{formatIQD(totals.sellValue)}</div>
                </div>
                <div className="rounded-xl border border-purple-200 bg-purple-50/50 p-3">
                  <div className="text-purple-700">الإجمالي بسعر البيع بالأقساط</div>
                  <div className="tabular-nums mt-1 text-sm font-bold text-purple-800">{formatIQD(totals.instValue)}</div>
                </div>
              </div>

              <table className="w-full border border-gray-200 text-right">
                <thead className="bg-gray-100 text-gray-600">
                  <tr>
                    <th className="px-3 py-2">الباركود</th>
                    <th className="px-3 py-2">اسم المادة</th>
                    <th className="px-3 py-2">الكمية</th>
                    <th className="px-3 py-2">سعر الشراء</th>
                    <th className="px-3 py-2">البيع النقدي</th>
                    <th className="px-3 py-2">البيع بالأقساط</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {filtered.map((p) => (
                    <tr key={p.id}>
                      <td className="tabular-nums px-3 py-2 font-mono">{p.barcode}</td>
                      <td className="px-3 py-2 font-semibold">{p.name}</td>
                      <td className="tabular-nums px-3 py-2 font-bold">{p.quantity} {p.unit}</td>
                      <td className="tabular-nums px-3 py-2">{formatIQD(p.buy_price)}</td>
                      <td className="tabular-nums px-3 py-2 text-brand-700">{formatIQD(p.sell_price)}</td>
                      <td className="tabular-nums px-3 py-2 text-purple-700">{formatIQD(p.installment_price || p.sell_price)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>

              <div className="border-t border-dashed pt-3 text-center text-[11px] text-gray-500">
                تمت الطباعة عبر <span className="font-bold text-[#0F766E]">نظام محاسبي</span>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
