import React, { useEffect, useState } from 'react';
import { Lock, Mail, ShieldCheck, Store, ArrowLeft, CheckCircle2 } from 'lucide-react';
import { apiFetch, setToken } from '../lib/api';
import type { AuthUser, Tenant } from '../types';

interface LoginPageProps {
  initialSlug?: string | null;
  onSuccess: (user: AuthUser, tenant: Tenant | null) => void;
}

export const LoginPage: React.FC<LoginPageProps> = ({ initialSlug, onSuccess }) => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [storeSlug, setStoreSlug] = useState(initialSlug || '');
  const [storeInfo, setStoreInfo] = useState<{ name: string; logo_url?: string } | null>(null);
  const [otpStep, setOtpStep] = useState(false);
  const [otpCode, setOtpCode] = useState('');
  const [otpHint, setOtpHint] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!initialSlug) return;
    apiFetch(`/api/auth/store-info/${encodeURIComponent(initialSlug)}`)
      .then((info) => setStoreInfo(info))
      .catch(() => setStoreInfo(null));
  }, [initialSlug]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await apiFetch('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({
          email,
          password,
          tenant_slug: storeSlug.trim() || undefined,
        }),
      });
      if (res.requires_otp) {
        setOtpStep(true);
        if (res.dev_otp_hint) setOtpHint(res.dev_otp_hint);
      } else {
        setToken(res.token);
        onSuccess(res.user, res.tenant || null);
      }
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await apiFetch('/api/auth/verify-otp', {
        method: 'POST',
        body: JSON.stringify({ email, code: otpCode }),
      });
      setToken(res.token);
      onSuccess(res.user, null);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-gradient-to-br from-slate-100 via-[#F8F9FA] to-teal-50/40 p-4 dark:from-[#0B1120] dark:via-[#111827] dark:to-[#0F2928]">
      <div className="grid w-full max-w-4xl overflow-hidden rounded-3xl border border-gray-200/80 bg-white shadow-xl shadow-slate-200/60 dark:border-gray-800 dark:bg-[#1F2937] dark:shadow-none md:grid-cols-12">
        {/* Right Form Panel */}
        <div className="p-8 sm:p-10 md:col-span-7">
          <div className="mb-8 flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-gradient-to-br from-brand-600 to-brand-800 text-white shadow-md shadow-brand-600/20">
              {otpStep ? <ShieldCheck className="h-5 w-5" /> : <Store className="h-5 w-5" />}
            </div>
            <div>
              <h1 className="text-xl font-bold tracking-tight text-gray-900 dark:text-white">
                نظام محاسبي
              </h1>
              <p className="text-xs text-gray-500 dark:text-gray-400">
                {otpStep
                  ? 'التحقق الثنائي لحماية بوابة الاشتراكات'
                  : storeInfo
                  ? `مساحة عمل ${storeInfo.name}`
                  : 'منصة الإدارة المالية ونقاط البيع السحابية'}
              </p>
            </div>
          </div>

          {error && (
            <div className="mb-5 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-700 dark:border-red-900/50 dark:bg-red-900/20 dark:text-red-300">
              {error}
            </div>
          )}

          {!otpStep ? (
            <form onSubmit={handleLogin} className="space-y-4">
              {!initialSlug && (
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-gray-700 dark:text-gray-300">
                    معرّف المتجر (اختياري)
                  </label>
                  <div className="relative">
                    <Store className="pointer-events-none absolute right-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
                    <input
                      type="text"
                      value={storeSlug}
                      onChange={(e) => setStoreSlug(e.target.value)}
                      placeholder="al-safi-mall"
                      dir="ltr"
                      className="w-full rounded-xl border border-gray-200 bg-gray-50/70 py-3 pl-3 pr-10 text-sm outline-none transition focus:border-brand-600 focus:bg-white focus:ring-4 focus:ring-brand-600/10 dark:border-gray-700 dark:bg-gray-800"
                    />
                  </div>
                </div>
              )}

              <div>
                <label className="mb-1.5 block text-xs font-semibold text-gray-700 dark:text-gray-300">
                  البريد الإلكتروني
                </label>
                <div className="relative">
                  <Mail className="pointer-events-none absolute right-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="name@store.iq"
                    dir="ltr"
                    className="w-full rounded-xl border border-gray-200 bg-gray-50/70 py-3 pl-3 pr-10 text-sm outline-none transition focus:border-brand-600 focus:bg-white focus:ring-4 focus:ring-brand-600/10 dark:border-gray-700 dark:bg-gray-800"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-semibold text-gray-700 dark:text-gray-300">
                  كلمة المرور
                </label>
                <div className="relative">
                  <Lock className="pointer-events-none absolute right-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
                  <input
                    type="password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    dir="ltr"
                    className="w-full rounded-xl border border-gray-200 bg-gray-50/70 py-3 pl-3 pr-10 text-sm outline-none transition focus:border-brand-600 focus:bg-white focus:ring-4 focus:ring-brand-600/10 dark:border-gray-700 dark:bg-gray-800"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="mt-2 flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-brand-600 to-brand-700 py-3 text-sm font-semibold text-white shadow-md shadow-brand-600/20 transition hover:from-brand-700 hover:to-brand-800 disabled:opacity-60"
              >
                <span>{loading ? 'جاري التحقق...' : 'دخول إلى النظام'}</span>
                <ArrowLeft className="h-4 w-4" />
              </button>
            </form>
          ) : (
            <form onSubmit={handleVerifyOtp} className="space-y-4">
              <div className="rounded-xl border border-brand-200 bg-brand-50 p-3.5 text-xs text-brand-800 dark:border-brand-900/40 dark:bg-brand-900/20 dark:text-brand-300">
                تم إرسال رمز التحقق المكون من 6 أرقام إلى بريدك المعتمد.
                {otpHint && (
                  <div className="mt-1.5 font-mono text-sm font-bold">
                    رمز التحقق: {otpHint}
                  </div>
                )}
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-semibold text-gray-700 dark:text-gray-300">
                  رمز التحقق (OTP)
                </label>
                <input
                  type="text"
                  required
                  maxLength={6}
                  value={otpCode}
                  onChange={(e) => setOtpCode(e.target.value)}
                  placeholder="000000"
                  dir="ltr"
                  className="tabular-nums w-full rounded-xl border border-gray-200 bg-gray-50 py-3 text-center text-xl font-bold tracking-[0.45em] outline-none focus:border-brand-600 focus:bg-white focus:ring-4 focus:ring-brand-600/10 dark:border-gray-700 dark:bg-gray-800"
                />
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full rounded-xl bg-brand-600 py-3 text-sm font-semibold text-white shadow-md shadow-brand-600/20 transition hover:bg-brand-700 disabled:opacity-60"
              >
                {loading ? 'جاري التحقق...' : 'تأكيد الدخول'}
              </button>

              <button
                type="button"
                onClick={() => {
                  setOtpStep(false);
                  setOtpCode('');
                  setError('');
                }}
                className="w-full text-center text-xs text-gray-500 hover:text-gray-700 dark:text-gray-400"
              >
                العودة لتسجيل الدخول
              </button>
            </form>
          )}
        </div>

        {/* Left Executive Showcase Panel */}
        <div className="hidden flex-col justify-between bg-gradient-to-br from-[#0F766E] via-[#115E59] to-[#042F2E] p-8 text-white md:col-span-5 md:flex">
          <div>
            <span className="inline-block rounded-full bg-white/15 px-3 py-1 text-[11px] font-medium backdrop-blur-sm">
              نظام سحابي متكامل للسوق العراقي
            </span>
            <h2 className="mt-4 text-2xl font-bold leading-snug">
              إدارة متجرك بدقة واحترافية عالية
            </h2>
            <p className="mt-2 text-xs leading-relaxed text-teal-100/85">
              بيئة عمل معزولة بالكامل لكل متجر، مصممة لتسريع الكاشير وضبط المخزون والأقساط في مكان واحد.
            </p>
          </div>

          <div className="space-y-3 text-xs text-teal-50">
            {[
              'نقطة بيع سريعة تعمل دون إنترنت مع مزامنة تلقائية',
              'تسعير مرن (شراء، بيع نقدي، بيع بالأقساط)',
              'متابعة الأقساط والكفلاء وتقارير أعمار الديون',
              'وصولات احترافية قابلة للطباعة وتقارير إغلاق الوردية',
            ].map((item, i) => (
              <div key={i} className="flex items-center gap-2.5">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-teal-300" />
                <span>{item}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
