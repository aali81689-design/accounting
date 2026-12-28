import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Trash2,
  Plus,
  Minus,
  Banknote,
  CalendarClock,
  RefreshCw,
  CheckCircle2,
  Barcode,
  Receipt,
  Printer,
  Search,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import {
  enqueueOfflineSale,
  getOfflineSalesQueue,
  loadOfflineCache,
  removeOfflineSales,
  saveOfflineCache,
} from '../lib/offline';
import { formatDateTime, formatIQD, formatUSD } from '../lib/format';
import type { AuthUser, Customer, Product, ReceiptData, Tenant } from '../types';
import { ReceiptModal } from '../components/ReceiptModal';

interface PosPageProps {
  user: AuthUser;
  tenant: Tenant | null;
  isOnline: boolean;
}

interface CartItem {
  product: Product;
  qty: number;
}

export const PosPage: React.FC<PosPageProps> = ({ user, tenant, isOnline }) => {
  const [products, setProducts] = useState<Product[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [activePlans, setActivePlans] = useState<any[]>([]);
  const [recentSales, setRecentSales] = useState<any[]>([]);
  const [search, setSearch] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('الكل');
  const [cart, setCart] = useState<CartItem[]>([]);
  const [paymentType, setPaymentType] = useState<'cash' | 'installment' | 'collect'>('cash');

  // Cash buyer & warranty
  const [buyerName, setBuyerName] = useState('');
  const [buyerPhone, setBuyerPhone] = useState('');
  const [warrantyPeriod, setWarrantyPeriod] = useState('');

  // Installment sale
  const [customerId, setCustomerId] = useState<number | ''>('');
  const [downPaymentStr, setDownPaymentStr] = useState('0');
  const [installmentCountStr, setInstallmentCountStr] = useState('3');
  const [intervalDaysStr, setIntervalDaysStr] = useState('30');
  const [discountStr, setDiscountStr] = useState('0');

  // Collect installment inside POS
  const [planSearch, setPlanSearch] = useState('');
  const [selectedPlan, setSelectedPlan] = useState<any>(null);
  const [collectAmountStr, setCollectAmountStr] = useState('');
  const [collectNotes, setCollectNotes] = useState('');

  const [pendingQueueCount, setPendingQueueCount] = useState(0);
  const [syncing, setSyncing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [receipt, setReceipt] = useState<ReceiptData | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const tenantId = user.tenant_id!;
  const hasPerm = (p: string) => user.role === 'manager' || user.permissions.includes('*') || user.permissions.includes(p);

  const loadBootstrap = async () => {
    if (isOnline) {
      try {
        const data = await apiFetch('/api/pos/bootstrap');
        setProducts(data.products || []);
        setCustomers(data.customers || []);
        setActivePlans(data.activePlans || []);
        setRecentSales(data.recentSales || []);
        await saveOfflineCache(tenantId, data.products || [], data.customers || []);
        return;
      } catch {
        // fallback to cache
      }
    }
    const cached = await loadOfflineCache(tenantId);
    if (cached) {
      setProducts(cached.products || []);
      setCustomers(cached.customers || []);
    }
  };

  const refreshQueueCount = async () => {
    const q = await getOfflineSalesQueue(tenantId);
    setPendingQueueCount(q.length);
  };

  const syncOfflineQueue = async () => {
    if (!isOnline) return;
    const queue = await getOfflineSalesQueue(tenantId);
    if (!queue.length) return;
    setSyncing(true);
    try {
      const res = await apiFetch('/api/pos/sync', {
        method: 'POST',
        body: JSON.stringify({ queue }),
      });
      if (res.synced?.length) {
        await removeOfflineSales(res.synced);
        setMessage({ type: 'ok', text: `تمت مزامنة ${res.synced.length} فاتورة محفوظة محلياً` });
        await loadBootstrap();
      }
      await refreshQueueCount();
    } catch {
      // keep in queue
    } finally {
      setSyncing(false);
    }
  };

  useEffect(() => {
    loadBootstrap();
    refreshQueueCount();
  }, [isOnline]);

  useEffect(() => {
    if (isOnline) syncOfflineQueue();
  }, [isOnline]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'F1') {
        e.preventDefault();
        searchInputRef.current?.focus();
      } else if (e.key === 'F2' && hasPerm('pos_cash')) {
        e.preventDefault();
        setPaymentType('cash');
      } else if (e.key === 'F4' && hasPerm('pos_installment')) {
        e.preventDefault();
        setPaymentType('installment');
      } else if (e.key === 'Escape') {
        setCart([]);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const categories = useMemo(() => {
    const cats = new Set(products.map((p) => p.category || 'عام'));
    return ['الكل', ...Array.from(cats)];
  }, [products]);

  const filteredProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products.filter((p) => {
      const matchCat = selectedCategory === 'الكل' || p.category === selectedCategory;
      const matchQ = !q || p.name.toLowerCase().includes(q) || p.barcode.toLowerCase().includes(q);
      return matchCat && matchQ;
    });
  }, [products, search, selectedCategory]);

  const matchingPlans = useMemo(() => {
    const q = planSearch.trim().toLowerCase();
    if (!q) return activePlans.slice(0, 6);
    return activePlans.filter(
      (p) =>
        p.customer_name.toLowerCase().includes(q) ||
        (p.customer_phone || '').includes(q) ||
        (p.receipt_no || '').toLowerCase().includes(q)
    );
  }, [activePlans, planSearch]);

  const addToCart = (product: Product) => {
    setCart((prev) => {
      const existing = prev.find((i) => i.product.id === product.id);
      if (existing) {
        return prev.map((i) => (i.product.id === product.id ? { ...i, qty: i.qty + 1 } : i));
      }
      return [...prev, { product, qty: 1 }];
    });
  };

  const handleBarcodeEnter = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return;
    const q = search.trim();
    const exact = products.find((p) => p.barcode === q);
    if (exact) {
      addToCart(exact);
      setSearch('');
    }
  };

  const updateQty = (productId: number, delta: number) => {
    setCart((prev) =>
      prev
        .map((i) => (i.product.id === productId ? { ...i, qty: i.qty + delta } : i))
        .filter((i) => i.qty > 0)
    );
  };

  const getUnitPrice = (p: Product) =>
    paymentType === 'installment' ? Number(p.installment_price || p.sell_price) : Number(p.sell_price);

  const discount = Number(discountStr || 0);
  const downPayment = Number(downPaymentStr || 0);
  const installmentCount = Math.max(1, Number(installmentCountStr || 1));
  const intervalDays = Math.max(1, Number(intervalDaysStr || 30));

  const subtotal = cart.reduce((s, i) => s + getUnitPrice(i.product) * i.qty, 0);
  const total = Math.max(0, subtotal - discount);

  const handleCheckout = async () => {
    if (!cart.length) return;
    setMessage(null);
    setSubmitting(true);

    const payload = {
      client_offline_id: `off_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      items: cart.map((i) => ({
        product_id: i.product.id,
        product_name: i.product.name,
        qty: i.qty,
        unit_price: getUnitPrice(i.product),
      })),
      customer_id: paymentType === 'installment' ? Number(customerId) || null : null,
      payment_type: paymentType === 'installment' ? 'installment' : 'cash',
      paid_amount: paymentType === 'cash' ? total : downPayment,
      discount,
      installment_count: installmentCount,
      interval_days: intervalDays,
      buyer_name: paymentType === 'cash' ? buyerName : '',
      buyer_phone: paymentType === 'cash' ? buyerPhone : '',
      warranty_period: paymentType === 'cash' ? warrantyPeriod : '',
    };

    try {
      if (isOnline) {
        const res = await apiFetch('/api/pos/sales', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        setReceipt(res.sale);
        setCart([]);
        setDiscountStr('0');
        setDownPaymentStr('0');
        setBuyerName('');
        setBuyerPhone('');
        setWarrantyPeriod('');
        await loadBootstrap();
      } else {
        await enqueueOfflineSale(tenantId, payload);
        await refreshQueueCount();
        const cust =
          paymentType === 'installment'
            ? customers.find((c) => c.id === Number(customerId)) || null
            : buyerName
            ? { name: buyerName, phone: buyerPhone }
            : null;
        setReceipt({
          receipt_no: `OFF-${Date.now().toString().slice(-5)}`,
          payment_type: payload.payment_type,
          total_amount: total,
          paid_amount: payload.paid_amount,
          remaining_amount: Math.max(0, total - payload.paid_amount),
          cashier_name: user.name,
          created_at: new Date().toISOString(),
          warranty_period: payload.warranty_period,
          customer: cust ? { name: cust.name, phone: cust.phone } : null,
          items: cart.map((i) => ({
            product_name: i.product.name,
            qty: i.qty,
            unit_price: getUnitPrice(i.product),
            line_total: i.qty * getUnitPrice(i.product),
          })),
        });
        setCart([]);
        setMessage({
          type: 'ok',
          text: 'تم حفظ الفاتورة محلياً (وضع عدم الاتصال) وستتم مزامنتها تلقائياً عند عودة الإنترنت',
        });
      }
    } catch (err: any) {
      setMessage({ type: 'err', text: err.message });
    } finally {
      setSubmitting(false);
    }
  };

  const handleCollectInPos = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPlan) return;
    setMessage(null);
    setSubmitting(true);
    try {
      const res = await apiFetch(`/api/installments/plans/${selectedPlan.id}/pay-receipt`, {
        method: 'POST',
        body: JSON.stringify({ amount: Number(collectAmountStr || 0), notes: collectNotes }),
      });
      setReceipt(res.receipt);
      setSelectedPlan(null);
      setCollectAmountStr('');
      setCollectNotes('');
      setMessage({ type: 'ok', text: 'تم تسجيل تسديد القسط وإصدار الوصل بنجاح' });
      await loadBootstrap();
    } catch (err: any) {
      setMessage({ type: 'err', text: err.message });
    } finally {
      setSubmitting(false);
    }
  };

  const reprintSale = async (saleId: number) => {
    try {
      const res = await apiFetch(`/api/pos/sales/${saleId}/receipt`);
      setReceipt(res.receipt);
    } catch (err: any) {
      setMessage({ type: 'err', text: err.message });
    }
  };

  return (
    <div className="space-y-5">
      {(pendingQueueCount > 0 || !isOnline) && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-800 dark:border-amber-900/50 dark:bg-amber-900/20 dark:text-amber-300">
          <span>
            {!isOnline
              ? 'أنت تعمل الآن في وضع عدم الاتصال (Offline-First) — جميع المبيعات تُحفظ محلياً بأمان.'
              : `يوجد ${pendingQueueCount} فاتورة بانتظار المزامنة السحابية.`}
          </span>
          {isOnline && pendingQueueCount > 0 && (
            <button
              onClick={syncOfflineQueue}
              disabled={syncing}
              className="inline-flex items-center gap-1.5 rounded-xl bg-amber-600 px-3 py-1 font-semibold text-white hover:bg-amber-700"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
              مزامنة الآن
            </button>
          )}
        </div>
      )}

      {message && (
        <div
          className={`rounded-xl border px-4 py-2.5 text-xs font-medium ${
            message.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900/50 dark:bg-emerald-900/20 dark:text-emerald-300'
              : 'border-red-200 bg-red-50 text-red-700 dark:border-red-900/50 dark:bg-red-900/20 dark:text-red-300'
          }`}
        >
          {message.text}
        </div>
      )}

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Products Grid */}
        <div className="space-y-3 lg:col-span-7">
          <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-gray-200/80 bg-white p-3.5 shadow-sm dark:border-gray-800 dark:bg-[#111827]">
            <div className="relative flex-1">
              <Barcode className="pointer-events-none absolute right-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
              <input
                ref={searchInputRef}
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onKeyDown={handleBarcodeEnter}
                placeholder="امسح الباركود أو ابحث عن مادة... (F1)"
                className="w-full rounded-xl border border-gray-200 bg-gray-50 py-2.5 pl-3 pr-10 text-sm outline-none focus:border-brand-600 focus:bg-white dark:border-gray-700 dark:bg-gray-800"
              />
            </div>
            <div className="flex gap-1.5 overflow-x-auto">
              {categories.map((cat) => (
                <button
                  key={cat}
                  onClick={() => setSelectedCategory(cat)}
                  className={`whitespace-nowrap rounded-xl px-3 py-2 text-xs font-semibold transition ${
                    selectedCategory === cat
                      ? 'bg-brand-600 text-white'
                      : 'border border-gray-200 bg-gray-50 text-gray-700 hover:bg-gray-100 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-300'
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {filteredProducts.map((p) => (
              <button
                key={p.id}
                onClick={() => {
                  if (paymentType === 'collect') setPaymentType('cash');
                  addToCart(p);
                }}
                className="flex flex-col justify-between rounded-2xl border border-gray-200/80 bg-white p-3.5 text-right shadow-sm transition hover:border-brand-500 active:scale-[0.98] dark:border-gray-800 dark:bg-[#111827]"
              >
                <div>
                  <div className="flex items-center justify-between text-[11px] text-gray-400">
                    <span className="tabular-nums">{p.barcode}</span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                        p.quantity <= p.min_stock
                          ? 'bg-amber-50 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300'
                          : 'bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-400'
                      }`}
                    >
                      المتوفر: {p.quantity}
                    </span>
                  </div>
                  <div className="mt-1.5 line-clamp-2 text-sm font-bold text-gray-900 dark:text-white">
                    {p.name}
                  </div>
                </div>
                <div className="mt-3 flex items-baseline justify-between border-t border-gray-100 pt-2 dark:border-gray-800">
                  <div>
                    <span className="tabular-nums text-sm font-bold text-brand-700 dark:text-brand-400">
                      {formatIQD(getUnitPrice(p))}
                    </span>
                    {p.installment_price && p.installment_price !== p.sell_price && (
                      <div className="tabular-nums text-[10px] text-gray-400">
                        أقساط: {formatIQD(p.installment_price)}
                      </div>
                    )}
                  </div>
                  {tenant?.show_usd ? (
                    <span className="tabular-nums text-[11px] text-gray-400">
                      {formatUSD(getUnitPrice(p), tenant.usd_rate)}
                    </span>
                  ) : null}
                </div>
              </button>
            ))}
          </div>
        </div>

        {/* Cart & Checkout / Installment Collection Panel */}
        <div className="flex flex-col rounded-2xl border border-gray-200/80 bg-white shadow-sm dark:border-gray-800 dark:bg-[#111827] lg:col-span-5">
          {/* Mode Selector: Cash | Installment | Collect Installment */}
          <div className="grid grid-cols-3 gap-1.5 border-b border-gray-100 p-3 dark:border-gray-800">
            <button
              onClick={() => setPaymentType('cash')}
              className={`flex items-center justify-center gap-1.5 rounded-xl py-2.5 text-xs font-bold transition ${
                paymentType === 'cash'
                  ? 'bg-brand-600 text-white shadow-sm'
                  : 'bg-gray-50 text-gray-600 hover:bg-gray-100 dark:bg-gray-800 dark:text-gray-300'
              }`}
            >
              <Banknote className="h-4 w-4" />
              نقدي (F2)
            </button>
            <button
              onClick={() => setPaymentType('installment')}
              className={`flex items-center justify-center gap-1.5 rounded-xl py-2.5 text-xs font-bold transition ${
                paymentType === 'installment'
                  ? 'bg-plum-600 text-white shadow-sm'
                  : 'bg-gray-50 text-gray-600 hover:bg-gray-100 dark:bg-gray-800 dark:text-gray-300'
              }`}
            >
              <CalendarClock className="h-4 w-4" />
              أقساط (F4)
            </button>
            <button
              onClick={() => setPaymentType('collect')}
              className={`flex items-center justify-center gap-1.5 rounded-xl py-2.5 text-xs font-bold transition ${
                paymentType === 'collect'
                  ? 'bg-emerald-600 text-white shadow-sm'
                  : 'bg-gray-50 text-gray-600 hover:bg-gray-100 dark:bg-gray-800 dark:text-gray-300'
              }`}
            >
              <Receipt className="h-4 w-4" />
              تسديد قسط
            </button>
          </div>

          {paymentType === 'collect' ? (
            /* Direct Customer Installment Payment inside POS */
            <div className="space-y-4 p-4 text-xs">
              <div className="relative">
                <Search className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
                <input
                  type="text"
                  value={planSearch}
                  onChange={(e) => setPlanSearch(e.target.value)}
                  placeholder="ابحث عن اسم العميل أو رقم هاتفه..."
                  className="w-full rounded-xl border border-gray-200 bg-gray-50 py-2.5 pl-3 pr-9 outline-none focus:border-brand-600 focus:bg-white dark:border-gray-700 dark:bg-gray-800"
                />
              </div>

              <div className="max-h-48 space-y-2 overflow-y-auto">
                {matchingPlans.length === 0 ? (
                  <p className="py-6 text-center text-gray-400">لا توجد خطط أقساط نشطة مطابقة</p>
                ) : (
                  matchingPlans.map((pl) => (
                    <button
                      key={pl.id}
                      type="button"
                      onClick={() => {
                        setSelectedPlan(pl);
                        setCollectAmountStr(String(Math.min(pl.remaining_amount, pl.monthly_amount)));
                      }}
                      className={`flex w-full items-center justify-between rounded-xl border p-3 text-right transition ${
                        selectedPlan?.id === pl.id
                          ? 'border-emerald-500 bg-emerald-50/70 dark:bg-emerald-900/20'
                          : 'border-gray-200 hover:bg-gray-50 dark:border-gray-700 dark:hover:bg-gray-800'
                      }`}
                    >
                      <div>
                        <div className="font-bold text-gray-900 dark:text-white">{pl.customer_name}</div>
                        <div className="tabular-nums text-[11px] text-gray-500">
                          {pl.customer_phone} • القسط الشهري: {formatIQD(pl.monthly_amount)}
                        </div>
                      </div>
                      <div className="text-left">
                        <div className="text-[10px] text-gray-400">المتبقي</div>
                        <div className="tabular-nums font-bold text-amber-600">
                          {formatIQD(pl.remaining_amount)}
                        </div>
                      </div>
                    </button>
                  ))
                )}
              </div>

              {selectedPlan && (
                <form onSubmit={handleCollectInPos} className="space-y-3 border-t border-gray-100 pt-3 dark:border-gray-800">
                  <div className="grid grid-cols-2 gap-2 rounded-xl bg-gray-50 p-3 dark:bg-gray-800/60">
                    <div>
                      <span className="text-gray-400">المتبقي الكلي عليه:</span>
                      <div className="tabular-nums font-bold text-amber-600">
                        {formatIQD(selectedPlan.remaining_amount)}
                      </div>
                    </div>
                    <div>
                      <span className="text-gray-400">القسط الشهري:</span>
                      <div className="tabular-nums font-bold text-brand-700 dark:text-brand-400">
                        {formatIQD(selectedPlan.monthly_amount)}
                      </div>
                    </div>
                  </div>

                  <div>
                    <label className="mb-1 block font-semibold">المبلغ المستلم الآن (د.ع)</label>
                    <input
                      type="text"
                      inputMode="numeric"
                      required
                      value={collectAmountStr}
                      onChange={(e) => setCollectAmountStr(e.target.value.replace(/[^0-9]/g, ''))}
                      className="tabular-nums w-full rounded-xl border border-gray-200 bg-gray-50 px-3 py-2.5 text-base font-bold outline-none focus:border-emerald-600 focus:bg-white dark:border-gray-700 dark:bg-gray-800"
                    />
                  </div>
                  <input
                    type="text"
                    value={collectNotes}
                    onChange={(e) => setCollectNotes(e.target.value)}
                    placeholder="ملاحظات الوصل (اختياري)"
                    className="w-full rounded-xl border border-gray-200 bg-gray-50 px-3 py-2 outline-none dark:border-gray-700 dark:bg-gray-800"
                  />
                  <button
                    type="submit"
                    disabled={submitting}
                    className="flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 py-3 text-sm font-bold text-white hover:bg-emerald-700"
                  >
                    <Receipt className="h-4 w-4" />
                    تسديد وطباعة الوصل
                  </button>
                </form>
              )}
            </div>
          ) : (
            /* Cash / Installment Cart */
            <>
              <div className="flex items-center justify-between border-b border-gray-100 px-4 py-2.5 dark:border-gray-800">
                <h3 className="text-xs font-bold text-gray-900 dark:text-white">
                  سلة المبيعات ({cart.reduce((s, i) => s + i.qty, 0)})
                </h3>
                <button
                  onClick={() => setCart([])}
                  className="inline-flex items-center gap-1 text-xs text-red-500 hover:text-red-600"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  تفريغ (Esc)
                </button>
              </div>

              <div className="max-h-56 flex-1 divide-y divide-gray-100 overflow-y-auto px-4 dark:divide-gray-800">
                {cart.length === 0 ? (
                  <div className="py-10 text-center text-xs text-gray-400">
                    اختر المواد من القائمة أو امسح الباركود لإضافتها
                  </div>
                ) : (
                  cart.map((item) => (
                    <div key={item.product.id} className="flex items-center justify-between gap-2 py-2.5">
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-xs font-bold text-gray-900 dark:text-white">
                          {item.product.name}
                        </div>
                        <div className="tabular-nums text-[11px] text-gray-400">
                          {formatIQD(getUnitPrice(item.product))} × {item.qty}
                        </div>
                      </div>
                      <div className="flex items-center gap-1">
                        <button
                          onClick={() => updateQty(item.product.id, -1)}
                          className="flex h-7 w-7 items-center justify-center rounded-lg border border-gray-200 bg-gray-50 dark:border-gray-700 dark:bg-gray-800"
                        >
                          <Minus className="h-3 w-3" />
                        </button>
                        <span className="tabular-nums w-6 text-center text-xs font-bold">{item.qty}</span>
                        <button
                          onClick={() => updateQty(item.product.id, 1)}
                          className="flex h-7 w-7 items-center justify-center rounded-lg border border-gray-200 bg-gray-50 dark:border-gray-700 dark:bg-gray-800"
                        >
                          <Plus className="h-3 w-3" />
                        </button>
                      </div>
                      <div className="tabular-nums w-20 text-left text-xs font-bold">
                        {formatIQD(getUnitPrice(item.product) * item.qty)}
                      </div>
                    </div>
                  ))
                )}
              </div>

              <div className="space-y-3 border-t border-gray-100 p-4 dark:border-gray-800">
                {paymentType === 'cash' ? (
                  <div className="grid grid-cols-1 gap-2 rounded-xl border border-gray-200 bg-gray-50/70 p-3 text-xs dark:border-gray-700 dark:bg-gray-800/50 sm:grid-cols-3">
                    <input
                      type="text"
                      value={buyerName}
                      onChange={(e) => setBuyerName(e.target.value)}
                      placeholder="اسم المشتري (اختياري)"
                      className="rounded-lg border border-gray-200 bg-white px-2.5 py-2 outline-none dark:border-gray-700 dark:bg-gray-800"
                    />
                    <input
                      type="text"
                      value={buyerPhone}
                      onChange={(e) => setBuyerPhone(e.target.value)}
                      placeholder="رقم الهاتف"
                      className="tabular-nums rounded-lg border border-gray-200 bg-white px-2.5 py-2 outline-none dark:border-gray-700 dark:bg-gray-800"
                    />
                    <input
                      type="text"
                      value={warrantyPeriod}
                      onChange={(e) => setWarrantyPeriod(e.target.value)}
                      placeholder="فترة الضمان (مثال: سنة)"
                      className="rounded-lg border border-gray-200 bg-white px-2.5 py-2 outline-none dark:border-gray-700 dark:bg-gray-800"
                    />
                  </div>
                ) : (
                  <div className="space-y-2.5 rounded-xl border border-gray-200 bg-gray-50 p-3 text-xs dark:border-gray-700 dark:bg-gray-800/60">
                    <div>
                      <label className="mb-1 block font-medium">العميل</label>
                      <select
                        value={customerId}
                        onChange={(e) => setCustomerId(e.target.value ? Number(e.target.value) : '')}
                        className="w-full rounded-lg border border-gray-200 bg-white px-2.5 py-2 outline-none dark:border-gray-700 dark:bg-gray-800"
                      >
                        <option value="">-- اختر العميل --</option>
                        {customers.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name} ({c.phone}) — سقف: {formatIQD(c.credit_limit)}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                      <div>
                        <label className="mb-1 block font-medium">المقدم (د.ع)</label>
                        <input
                          type="text"
                          inputMode="numeric"
                          value={downPaymentStr}
                          onChange={(e) => setDownPaymentStr(e.target.value.replace(/[^0-9]/g, ''))}
                          className="tabular-nums w-full rounded-lg border border-gray-200 bg-white px-2 py-1.5 dark:border-gray-700 dark:bg-gray-800"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block font-medium">عدد الأقساط</label>
                        <input
                          type="text"
                          inputMode="numeric"
                          value={installmentCountStr}
                          onChange={(e) =>
                            setInstallmentCountStr(e.target.value.replace(/[^0-9]/g, ''))
                          }
                          className="tabular-nums w-full rounded-lg border border-gray-200 bg-white px-2 py-1.5 dark:border-gray-700 dark:bg-gray-800"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block font-medium">كل (يوم)</label>
                        <input
                          type="text"
                          inputMode="numeric"
                          value={intervalDaysStr}
                          onChange={(e) => setIntervalDaysStr(e.target.value.replace(/[^0-9]/g, ''))}
                          className="tabular-nums w-full rounded-lg border border-gray-200 bg-white px-2 py-1.5 dark:border-gray-700 dark:bg-gray-800"
                        />
                      </div>
                    </div>
                  </div>
                )}

                <div className="flex items-center justify-between text-xs">
                  <span className="text-gray-500">الخصم (د.ع):</span>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={discountStr}
                    onChange={(e) => setDiscountStr(e.target.value.replace(/[^0-9]/g, ''))}
                    className="tabular-nums w-32 rounded-lg border border-gray-200 bg-gray-50 px-2.5 py-1.5 text-left dark:border-gray-700 dark:bg-gray-800"
                  />
                </div>

                <div className="flex items-center justify-between border-t border-gray-100 pt-2 dark:border-gray-800">
                  <span className="text-sm font-semibold">الإجمالي النهائي:</span>
                  <div className="text-left">
                    <div className="tabular-nums text-xl font-bold text-brand-700 dark:text-brand-400">
                      {formatIQD(total)}
                    </div>
                    {tenant?.show_usd ? (
                      <div className="tabular-nums text-xs text-gray-400">
                        {formatUSD(total, tenant.usd_rate)}
                      </div>
                    ) : null}
                  </div>
                </div>

                <button
                  onClick={handleCheckout}
                  disabled={!cart.length || submitting}
                  className="flex w-full items-center justify-center gap-2 rounded-xl bg-brand-600 py-3 text-sm font-bold text-white shadow-sm transition hover:bg-brand-700 disabled:opacity-50"
                >
                  <CheckCircle2 className="h-5 w-5" />
                  {submitting ? 'جاري التنفيذ...' : 'إتمام البيع وطباعة الوصل'}
                </button>
              </div>
            </>
          )}
        </div>
      </div>

      {/* Recent Invoices for Reprint */}
      {recentSales.length > 0 && (
        <div className="rounded-2xl border border-gray-200/80 bg-white p-4 shadow-sm dark:border-gray-800 dark:bg-[#111827]">
          <h3 className="mb-3 text-xs font-bold text-gray-700 dark:text-gray-200">
            أحدث الفواتير (متاح إعادة الطباعة لجميع الموظفين)
          </h3>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
            {recentSales.slice(0, 8).map((s) => (
              <div
                key={s.id}
                className="flex items-center justify-between rounded-xl border border-gray-100 bg-gray-50/80 p-2.5 text-xs dark:border-gray-800 dark:bg-gray-800/50"
              >
                <div>
                  <div className="tabular-nums font-bold">{s.receipt_no}</div>
                  <div className="text-[11px] text-gray-400">
                    {s.customer_name || s.buyer_name || 'نقدي'} • {formatIQD(s.total_amount)}
                  </div>
                  <div className="tabular-nums text-[10px] text-gray-400">
                    {formatDateTime(s.created_at)}
                  </div>
                </div>
                <button
                  onClick={() => reprintSale(s.id)}
                  className="inline-flex items-center gap-1 rounded-lg bg-white px-2.5 py-1.5 text-[11px] font-semibold text-brand-700 shadow-sm ring-1 ring-gray-200 hover:bg-brand-50 dark:bg-gray-700 dark:text-brand-300 dark:ring-gray-600"
                >
                  <Printer className="h-3.5 w-3.5" />
                  طباعة
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      <ReceiptModal receipt={receipt} tenant={tenant} onClose={() => setReceipt(null)} />
    </div>
  );
};
