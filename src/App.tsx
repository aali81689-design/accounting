import React, { useEffect, useState } from 'react';
import { apiFetch, getToken, setToken } from './lib/api';
import type { AppSection, AuthUser, Tenant } from './types';
import { Layout } from './components/Layout';
import { LoginPage } from './pages/LoginPage';
import { DashboardPage } from './pages/DashboardPage';
import { PosPage } from './pages/PosPage';
import { InventoryPage } from './pages/InventoryPage';
import { InstallmentsPage } from './pages/InstallmentsPage';
import { ExpensesHrPage } from './pages/ExpensesHrPage';
import { SettingsPage } from './pages/SettingsPage';
import { SuperAdminPage } from './pages/SuperAdminPage';

function getSlugFromPath(): string | null {
  const m = window.location.pathname.match(/^\/store\/([a-zA-Z0-9-_]+)/);
  return m ? m[1] : null;
}

export function App() {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [tenant, setTenant] = useState<Tenant | null>(null);
  const [loading, setLoading] = useState(true);
  const [section, setSection] = useState<AppSection>('dashboard');
  const [darkMode, setDarkMode] = useState(() => localStorage.getItem('muhasabi_dark') === '1');
  const [isOnline, setIsOnline] = useState(() => navigator.onLine);
  const initialSlug = getSlugFromPath();

  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
    localStorage.setItem('muhasabi_dark', darkMode ? '1' : '0');
  }, [darkMode]);

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  useEffect(() => {
    const token = getToken();
    if (!token) {
      setLoading(false);
      return;
    }
    apiFetch<{ user: AuthUser; tenant: Tenant | null }>('/api/auth/me')
      .then((res) => {
        setUser(res.user);
        setTenant(res.tenant);
        setSection(res.user.role === 'employee' ? 'pos' : 'dashboard');
      })
      .catch(() => {
        setToken(null);
      })
      .finally(() => setLoading(false));
  }, []);

  const handleLoginSuccess = (u: AuthUser, t: Tenant | null) => {
    setUser(u);
    setTenant(t);
    setSection(u.role === 'employee' ? 'pos' : 'dashboard');
    if (t?.slug && !window.location.pathname.startsWith(`/store/${t.slug}`)) {
      window.history.replaceState(null, '', `/store/${t.slug}`);
    }
  };

  const handleLogout = () => {
    setToken(null);
    setUser(null);
    setTenant(null);
  };

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F8F9FA] text-sm text-gray-500 dark:bg-[#111827]">
        جاري التحميل...
      </div>
    );
  }

  if (!user) {
    return <LoginPage initialSlug={initialSlug} onSuccess={handleLoginSuccess} />;
  }

  if (user.role === 'super_admin') {
    return <SuperAdminPage onLogout={handleLogout} />;
  }

  const canSeeDashboard =
    user.role === 'manager' ||
    user.permissions.includes('*') ||
    user.permissions.includes('reports_print') ||
    user.permissions.includes('reprint');

  const safeSection: AppSection =
    user.role === 'employee' && (section === 'settings' || (section === 'dashboard' && !canSeeDashboard))
      ? 'pos'
      : section;

  return (
    <Layout
      user={user}
      tenant={tenant}
      activeSection={safeSection}
      onNavigate={setSection}
      onLogout={handleLogout}
      darkMode={darkMode}
      onToggleDark={() => setDarkMode((d) => !d)}
      isOnline={isOnline}
    >
      {safeSection === 'dashboard' && (
        <DashboardPage tenant={tenant} onNavigate={setSection} />
      )}
      {safeSection === 'pos' && <PosPage user={user} tenant={tenant} isOnline={isOnline} />}
      {safeSection === 'inventory' && <InventoryPage user={user} />}
      {safeSection === 'installments' && <InstallmentsPage user={user} tenant={tenant} />}
      {safeSection === 'hr' && <ExpensesHrPage user={user} tenant={tenant} />}
      {safeSection === 'settings' && user.role === 'manager' && (
        <SettingsPage tenant={tenant} onTenantUpdated={setTenant} />
      )}
    </Layout>
  );
}

export default App;
