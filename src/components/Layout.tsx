import React, { useEffect, useState } from 'react';
import {
  Search,
  Bell,
  Moon,
  Sun,
  LogOut,
  ShoppingCart,
  Package,
  CalendarClock,
  Users,
  Settings,
  BarChart3,
  Wifi,
  WifiOff,
  Store,
  Menu,
  X,
} from 'lucide-react';
import type { AppSection, AuthUser, Tenant } from '../types';
import { apiFetch } from '../lib/api';
import { formatIQD } from '../lib/format';

interface LayoutProps {
  user: AuthUser;
  tenant: Tenant | null;
  activeSection: AppSection;
  onNavigate: (sec: AppSection) => void;
  onLogout: () => void;
  darkMode: boolean;
  onToggleDark: () => void;
  isOnline: boolean;
  children: React.ReactNode;
}

const SECTION_META: Record<AppSection, { label: string; icon: React.ReactNode }> = {
  dashboard: { label: 'لوحة المؤشرات', icon: <BarChart3 className="h-4 w-4" /> },
  pos: { label: 'نقطة البيع (الكاشير)', icon: <ShoppingCart className="h-4 w-4" /> },
  inventory: { label: 'إدارة المخازن', icon: <Package className="h-4 w-4" /> },
  installments: { label: 'الأقساط والديون', icon: <CalendarClock className="h-4 w-4" /> },
  hr: { label: 'المصروفات والورديات', icon: <Users className="h-4 w-4" /> },
  settings: { label: 'إعدادات المتجر', icon: <Settings className="h-4 w-4" /> },
};

export const Layout: React.FC<LayoutProps> = ({
  user,
  tenant,
  activeSection,
  onNavigate,
  onLogout,
  darkMode,
  onToggleDark,
  isOnline,
  children,
}) => {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [notifications, setNotifications] = useState<any[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<any | null>(null);

  const hasPerm = (p: string) =>
    user.role === 'manager' || user.permissions.includes('*') || user.permissions.includes(p);

  const availableSections: AppSection[] =
    user.role === 'manager'
      ? ['dashboard', 'pos', 'inventory', 'installments', 'hr', 'settings']
      : ([
          hasPerm('reports_print') || hasPerm('reprint') ? 'dashboard' : null,
          hasPerm('pos_cash') || hasPerm('pos_installment') || hasPerm('installment_collect')
            ? 'pos'
            : null,
          hasPerm('inventory_access') ? 'inventory' : null,
          hasPerm('installment_collect') || hasPerm('installment_create') ? 'installments' : null,
          hasPerm('expenses_access') ? 'hr' : null,
        ].filter(Boolean) as AppSection[]);

  useEffect(() => {
    if (!isOnline) return;
    apiFetch('/api/store/dashboard')
      .then((d) => setNotifications(d.notifications || []))
      .catch(() => {});
  }, [activeSection, isOnline]);

  useEffect(() => {
    const q = searchQuery.trim();
    if (!q || !isOnline) {
      setSearchResults(null);
      return;
    }
    const timer = setTimeout(() => {
      apiFetch(`/api/store/search?q=${encodeURIComponent(q)}`)
        .then(setSearchResults)
        .catch(() => setSearchResults(null));
    }, 250);
    return () => clearTimeout(timer);
  }, [searchQuery, isOnline]);

  const unreadCount = notifications.filter((n) => !n.is_read).length;

  const markRead = () => {
    setNotifOpen((prev) => !prev);
    if (unreadCount > 0 && isOnline) {
      apiFetch('/api/store/notifications/read', { method: 'POST' }).catch(() => {});
      setNotifications((prev) => prev.map((n) => ({ ...n, is_read: 1 })));
    }
  };

  return (
    <div className="flex min-h-screen bg-[#F1F4F8] text-gray-900 dark:bg-[#0B1120] dark:text-gray-100">
      {/* Mobile Sidebar Backdrop */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/50 backdrop-blur-sm lg:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* Luxury RTL Sidebar */}
      <aside
        className={`fixed inset-y-0 right-0 z-50 flex w-64 flex-col border-l border-gray-200/80 bg-white transition-transform duration-200 dark:border-gray-800 dark:bg-[#111827] lg:static lg:translate-x-0 ${
          sidebarOpen ? 'translate-x-0' : 'translate-x-full'
        }`}
      >
        {/* Store Brand Header */}
        <div className="flex h-16 items-center justify-between border-b border-gray-100 px-5 dark:border-gray-800">
          <div className="flex items-center gap-3">
            {tenant?.logo_url ? (
              <img
                src={tenant.logo_url}
                alt={tenant.name}
                className="h-9 w-9 rounded-xl border border-gray-200 object-contain p-0.5"
              />
            ) : (
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-[#0F766E] to-[#042F2E] text-white shadow-sm">
                <Store className="h-4 w-4" />
              </div>
            )}
            <div className="min-w-0">
              <div className="truncate text-sm font-bold text-gray-900 dark:text-white">
                {tenant?.name || 'نظام محاسبي'}
              </div>
              <div className="text-[10px] font-semibold tracking-wide text-brand-600 dark:text-brand-400">
                نظام محاسبي
              </div>
            </div>
          </div>
          <button
            onClick={() => setSidebarOpen(false)}
            className="rounded-lg p-1 text-gray-400 hover:bg-gray-100 lg:hidden"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Navigation Links */}
        <nav className="flex-1 space-y-1 p-3.5">
          <div className="mb-2 px-3 text-[10px] font-bold uppercase tracking-wider text-gray-400">
            القائمة الرئيسية
          </div>
          {availableSections.map((sec) => {
            const active = activeSection === sec;
            return (
              <button
                key={sec}
                onClick={() => {
                  onNavigate(sec);
                  setSidebarOpen(false);
                }}
                className={`group flex w-full items-center gap-3 rounded-xl px-3.5 py-2.5 text-xs font-semibold transition-all ${
                  active
                    ? 'bg-gradient-to-l from-brand-600 to-brand-700 text-white shadow-md shadow-brand-600/20'
                    : 'text-gray-600 hover:bg-gray-50 hover:text-gray-900 dark:text-gray-400 dark:hover:bg-gray-800/70 dark:hover:text-gray-100'
                }`}
              >
                <span
                  className={`flex h-7 w-7 items-center justify-center rounded-lg transition ${
                    active
                      ? 'bg-white/15 text-white'
                      : 'bg-gray-100 text-gray-500 group-hover:bg-white group-hover:text-brand-600 dark:bg-gray-800 dark:text-gray-400'
                  }`}
                >
                  {SECTION_META[sec].icon}
                </span>
                <span>{SECTION_META[sec].label}</span>
              </button>
            );
          })}
        </nav>

        {/* Bottom User Card */}
        <div className="border-t border-gray-100 p-3.5 dark:border-gray-800">
          <div className="flex items-center justify-between rounded-xl bg-gray-50 p-2.5 dark:bg-gray-800/60">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-brand-600 text-xs font-bold text-white">
                {user.name.slice(0, 1)}
              </div>
              <div className="min-w-0">
                <div className="truncate text-xs font-bold text-gray-900 dark:text-white">
                  {user.name}
                </div>
                <div className="text-[10px] text-gray-500">
                  {user.role === 'manager' ? 'مدير المتجر' : 'موظف مبيعات'}
                </div>
              </div>
            </div>
            <button
              onClick={onLogout}
              className="rounded-lg p-1.5 text-gray-400 transition hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-900/20"
              title="تسجيل الخروج"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* Main Workspace */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Utility Header */}
        <header className="sticky top-0 z-30 flex h-16 items-center justify-between gap-3 border-b border-gray-200/80 bg-white/90 px-4 backdrop-blur-md dark:border-gray-800 dark:bg-[#111827]/90 sm:px-6">
          <div className="flex items-center gap-3">
            <button
              onClick={() => setSidebarOpen(true)}
              className="rounded-xl border border-gray-200 p-2 text-gray-600 hover:bg-gray-50 lg:hidden dark:border-gray-700"
            >
              <Menu className="h-4 w-4" />
            </button>
            <div>
              <h2 className="text-sm font-bold text-gray-900 dark:text-white sm:text-base">
                {SECTION_META[activeSection].label}
              </h2>
              {tenant?.status === 'grace_readonly' && (
                <span className="text-[11px] font-semibold text-amber-600">
                  فترة سماح (قراءة فقط) — يرجى تجديد الاشتراك
                </span>
              )}
            </div>
          </div>

          {/* Smart Search */}
          <div className="relative hidden max-w-md flex-1 md:block">
            <div className="relative">
              <Search className="pointer-events-none absolute right-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="بحث ذكي: مادة، باركود، عميل، أو رقم فاتورة..."
                className="w-full rounded-xl border border-gray-200 bg-gray-50/90 py-2 pl-3 pr-10 text-xs outline-none transition focus:border-brand-600 focus:bg-white focus:ring-4 focus:ring-brand-600/10 dark:border-gray-700 dark:bg-gray-800/80"
              />
            </div>

            {searchResults && searchQuery.trim() && (
              <div className="absolute right-0 top-11 z-40 w-full rounded-2xl border border-gray-200 bg-white p-3 shadow-xl dark:border-gray-700 dark:bg-gray-800">
                {searchResults.products?.length > 0 && (
                  <div className="mb-2">
                    <div className="mb-1 text-[11px] font-semibold text-gray-400">المواد</div>
                    {searchResults.products.map((p: any) => (
                      <button
                        key={p.id}
                        onClick={() => {
                          onNavigate('inventory');
                          setSearchQuery('');
                        }}
                        className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-xs hover:bg-gray-50 dark:hover:bg-gray-700"
                      >
                        <span className="font-medium">{p.name}</span>
                        <span className="tabular-nums font-semibold text-brand-600">
                          {formatIQD(p.sell_price)}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
                {searchResults.customers?.length > 0 && (
                  <div className="mb-2">
                    <div className="mb-1 text-[11px] font-semibold text-gray-400">العملاء</div>
                    {searchResults.customers.map((c: any) => (
                      <button
                        key={c.id}
                        onClick={() => {
                          onNavigate('installments');
                          setSearchQuery('');
                        }}
                        className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-xs hover:bg-gray-50 dark:hover:bg-gray-700"
                      >
                        <span className="font-medium">{c.name}</span>
                        <span className="tabular-nums text-gray-500">{c.phone}</span>
                      </button>
                    ))}
                  </div>
                )}
                {searchResults.sales?.length > 0 && (
                  <div>
                    <div className="mb-1 text-[11px] font-semibold text-gray-400">الفواتير</div>
                    {searchResults.sales.map((s: any) => (
                      <div
                        key={s.id}
                        className="flex items-center justify-between rounded-lg px-2.5 py-1.5 text-xs"
                      >
                        <span className="tabular-nums">{s.receipt_no}</span>
                        <span className="tabular-nums font-semibold">
                          {formatIQD(s.total_amount)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
                {!searchResults.products?.length &&
                  !searchResults.customers?.length &&
                  !searchResults.sales?.length && (
                    <div className="py-3 text-center text-xs text-gray-400">
                      لا توجد نتائج مطابقة
                    </div>
                  )}
              </div>
            )}
          </div>

          <div className="flex items-center gap-2">
            <span
              className={`hidden items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold ring-1 ring-inset sm:inline-flex ${
                isOnline
                  ? 'bg-emerald-50 text-emerald-700 ring-emerald-200 dark:bg-emerald-900/30 dark:text-emerald-300 dark:ring-emerald-800'
                  : 'bg-amber-50 text-amber-700 ring-amber-200 dark:bg-amber-900/30 dark:text-amber-300 dark:ring-amber-800'
              }`}
            >
              {isOnline ? <Wifi className="h-3 w-3" /> : <WifiOff className="h-3 w-3" />}
              {isOnline ? 'متصل' : 'غير متصل'}
            </span>

            <div className="relative">
              <button
                onClick={markRead}
                className="relative flex h-9 w-9 items-center justify-center rounded-xl border border-gray-200/70 bg-gray-50/70 text-gray-600 transition hover:bg-gray-100 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-300"
                title="الإشعارات"
              >
                <Bell className="h-4 w-4" />
                {unreadCount > 0 && (
                  <span className="tabular-nums absolute -left-1 -top-1 flex h-4 w-4 items-center justify-center rounded-full bg-red-500 text-[10px] font-bold text-white">
                    {unreadCount}
                  </span>
                )}
              </button>

              {notifOpen && (
                <>
                  <div className="fixed inset-0 z-30" onClick={() => setNotifOpen(false)} />
                  <div className="absolute left-0 z-40 mt-2 w-80 rounded-2xl border border-gray-200 bg-white p-3.5 shadow-xl dark:border-gray-700 dark:bg-gray-800">
                    <div className="mb-2 text-xs font-bold text-gray-700 dark:text-gray-200">
                      التنبيهات
                    </div>
                    <div className="max-h-64 space-y-2 overflow-y-auto">
                      {notifications.length === 0 ? (
                        <p className="py-4 text-center text-xs text-gray-400">لا توجد تنبيهات</p>
                      ) : (
                        notifications.map((n) => (
                          <div
                            key={n.id}
                            className="rounded-xl border border-gray-100 bg-gray-50 p-2.5 text-xs dark:border-gray-700 dark:bg-gray-900/50"
                          >
                            <div className="font-semibold text-gray-800 dark:text-gray-100">
                              {n.title}
                            </div>
                            <div className="mt-0.5 text-gray-600 dark:text-gray-400">
                              {n.message}
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                </>
              )}
            </div>

            <button
              onClick={onToggleDark}
              className="flex h-9 w-9 items-center justify-center rounded-xl border border-gray-200/70 bg-gray-50/70 text-gray-600 transition hover:bg-gray-100 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-300"
              title="تبديل الوضع الليلي"
            >
              {darkMode ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
          </div>
        </header>

        <main className="mx-auto w-full max-w-[1440px] flex-1 p-4 sm:p-6">{children}</main>
      </div>
    </div>
  );
};
