import crypto from 'node:crypto';
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { db, verifyPassword } from '../db.ts';
import {
  requireAuth,
  signToken,
  SUPER_ADMIN_EMAIL,
  type AuthUser,
  type AuthedRequest,
} from '../auth.ts';

const router = Router();

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 12,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'تم تجاوز عدد محاولات تسجيل الدخول المسموح بها. يرجى المحاولة بعد 15 دقيقة.' },
});

router.get('/store-info/:slug', (req, res) => {
  const tenant = db
    .prepare('SELECT id, slug, name, logo_url, status FROM tenants WHERE slug = ?')
    .get(req.params.slug);
  if (!tenant) {
    return res.status(404).json({ error: 'المتجر غير موجود' });
  }
  res.json(tenant);
});

router.post('/login', authLimiter, (req, res) => {
  const { email, password, tenant_slug } = req.body || {};
  if (!email || !password) {
    return res.status(400).json({ error: 'يرجى إدخال البريد الإلكتروني وكلمة المرور' });
  }

  const normalizedEmail = String(email).trim().toLowerCase();
  const user = db
    .prepare('SELECT * FROM users WHERE lower(email) = ?')
    .get(normalizedEmail) as any;

  if (!user || !verifyPassword(String(password), user.password_hash)) {
    return res.status(401).json({ error: 'بيانات الدخول غير صحيحة' });
  }

  if (!user.is_active) {
    return res.status(403).json({ error: 'تم تعطيل هذا الحساب. يرجى مراجعة مدير المتجر.' });
  }

  // Super Admin requires 2FA OTP
  if (
    user.role === 'super_admin' &&
    normalizedEmail === SUPER_ADMIN_EMAIL.toLowerCase()
  ) {
    const code = String(crypto.randomInt(100000, 999999));
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();
    db.prepare('INSERT INTO otp_codes (email, code, expires_at) VALUES (?, ?, ?)').run(
      normalizedEmail,
      code,
      expiresAt
    );
    if (process.env.NODE_ENV !== 'production') {
      console.log(`[نظام محاسبي - رمز التحقق الثنائي OTP] للبريد ${normalizedEmail}: ${code}`);
    }
    return res.json({
      requires_otp: true,
      email: normalizedEmail,
      dev_otp_hint: process.env.NODE_ENV !== 'production' ? code : undefined,
      message: 'تم إرسال رمز التحقق الثنائي إلى بريدك الإلكتروني المعتمد',
    });
  }

  // Store user isolation check
  if (!user.tenant_id) {
    return res.status(403).json({ error: 'حساب غير مرتبط بمتجر' });
  }

  const tenant = db.prepare('SELECT * FROM tenants WHERE id = ?').get(user.tenant_id) as any;
  if (!tenant) {
    return res.status(404).json({ error: 'المتجر غير موجود' });
  }

  if (tenant_slug && tenant.slug !== tenant_slug) {
    return res.status(403).json({ error: 'هذا الحساب لا ينتمي إلى هذا المتجر' });
  }

  if (tenant.status === 'suspended' || tenant.status === 'expired') {
    return res.status(403).json({
      error:
        tenant.status === 'suspended'
          ? 'تم إيقاف اشتراك المتجر. يرجى التواصل لتجديد الاشتراك.'
          : 'انتهت صلاحية اشتراك المتجر.',
    });
  }

  const authUser: AuthUser = {
    id: user.id,
    tenant_id: user.tenant_id,
    tenant_slug: tenant.slug,
    name: user.name,
    email: user.email,
    role: user.role,
    permissions: JSON.parse(user.permissions || '[]'),
  };

  const token = signToken(authUser);
  res.json({ token, user: authUser, tenant });
});

router.post('/verify-otp', authLimiter, (req, res) => {
  const { email, code } = req.body || {};
  const normalizedEmail = String(email || '').trim().toLowerCase();
  if (normalizedEmail !== SUPER_ADMIN_EMAIL.toLowerCase()) {
    return res.status(403).json({ error: 'غير مصرح' });
  }

  const otp = db
    .prepare(
      `SELECT * FROM otp_codes
       WHERE email = ? AND code = ? AND used = 0
       ORDER BY id DESC LIMIT 1`
    )
    .get(normalizedEmail, String(code || '').trim()) as any;

  if (!otp || otp.expires_at < new Date().toISOString()) {
    return res.status(401).json({ error: 'رمز التحقق غير صحيح أو منتهي الصلاحية' });
  }

  const user = db
    .prepare('SELECT * FROM users WHERE lower(email) = ? AND is_active = 1')
    .get(normalizedEmail) as any;

  if (!user) {
    return res.status(401).json({ error: 'الحساب غير موجود أو معطل' });
  }

  db.prepare('UPDATE otp_codes SET used = 1 WHERE id = ?').run(otp.id);

  const authUser: AuthUser = {
    id: user.id,
    tenant_id: null,
    tenant_slug: null,
    name: user.name,
    email: user.email,
    role: 'super_admin',
    permissions: ['*'],
  };

  const token = signToken(authUser);
  db.prepare(
    'INSERT INTO audit_logs (tenant_id, actor_email, action, details) VALUES (NULL, ?, ?, ?)'
  ).run(normalizedEmail, 'تسجيل دخول إداري', 'تم التحقق الثنائي بنجاح');

  res.json({ token, user: authUser });
});

router.get('/me', requireAuth, (req: AuthedRequest, res) => {
  const user = req.user!;
  let tenant = null;
  if (user.tenant_id) {
    tenant = db.prepare('SELECT * FROM tenants WHERE id = ?').get(user.tenant_id);
  }
  res.json({ user, tenant });
});

export default router;
