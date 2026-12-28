import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import { db } from './db.ts';

const TOKEN_SECRET = process.env.MUHASABI_SECRET || 'muhasabi-iq-cloud-secret-2026-secure-key';
export const SUPER_ADMIN_EMAIL = 'aali81689@gmail.com';

export interface AuthUser {
  id: number;
  tenant_id: number | null;
  tenant_slug?: string | null;
  name: string;
  email: string;
  role: 'super_admin' | 'manager' | 'employee';
  permissions: string[];
}

export interface AuthedRequest extends Request {
  user?: AuthUser;
  tenantStatus?: string;
}

export function signToken(payload: AuthUser): string {
  const data = Buffer.from(
    JSON.stringify({ ...payload, exp: Date.now() + 7 * 24 * 60 * 60 * 1000 })
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', TOKEN_SECRET).update(data).digest('base64url');
  return `${data}.${sig}`;
}

export function verifyToken(token: string): AuthUser | null {
  try {
    const [data, sig] = token.split('.');
    if (!data || !sig) return null;
    const expected = crypto.createHmac('sha256', TOKEN_SECRET).update(data).digest('base64url');
    if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
    const parsed = JSON.parse(Buffer.from(data, 'base64url').toString('utf8'));
    if (!parsed.exp || Date.now() > parsed.exp) return null;
    return parsed as AuthUser;
  } catch {
    return null;
  }
}

export function requireAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  const user = verifyToken(token);
  if (!user) {
    return res.status(401).json({ error: 'غير مصرح بالدخول، يرجى تسجيل الدخول مجدداً' });
  }
  req.user = user;
  next();
}

export function requireSuperAdmin(req: AuthedRequest, res: Response, next: NextFunction) {
  if (
    !req.user ||
    req.user.role !== 'super_admin' ||
    req.user.email.toLowerCase() !== SUPER_ADMIN_EMAIL.toLowerCase()
  ) {
    return res.status(403).json({ error: 'صلاحية حصرية لإدارة الاشتراكات فقط' });
  }
  next();
}

export function requireTenant(req: AuthedRequest, res: Response, next: NextFunction) {
  if (!req.user || !req.user.tenant_id) {
    return res.status(403).json({ error: 'الوصول مقتصر على مستخدمي المتجر' });
  }
  const tenant = db
    .prepare('SELECT id, status, subscription_end, grace_end FROM tenants WHERE id = ?')
    .get(req.user.tenant_id) as
    | { id: number; status: string; subscription_end: string; grace_end: string | null }
    | undefined;

  if (!tenant) {
    return res.status(404).json({ error: 'المتجر غير موجود' });
  }

  // Enforce subscription & 3-day read-only grace period
  const today = new Date().toISOString().slice(0, 10);
  let effectiveStatus = tenant.status;

  if (effectiveStatus === 'active' && tenant.subscription_end < today) {
    const subEnd = new Date(tenant.subscription_end);
    const graceEnd = new Date(subEnd.getTime() + 3 * 86400000).toISOString().slice(0, 10);
    if (today <= graceEnd) {
      effectiveStatus = 'grace_readonly';
      db.prepare('UPDATE tenants SET status = ?, grace_end = ? WHERE id = ?').run(
        'grace_readonly',
        graceEnd,
        tenant.id
      );
    } else {
      effectiveStatus = 'expired';
      db.prepare('UPDATE tenants SET status = ?, grace_end = ? WHERE id = ?').run(
        'expired',
        graceEnd,
        tenant.id
      );
    }
  }

  if (effectiveStatus === 'suspended' || effectiveStatus === 'expired') {
    return res.status(403).json({
      error:
        effectiveStatus === 'suspended'
          ? 'تم إيقاف اشتراك المتجر مؤقتاً. يرجى التواصل لتجديد الاشتراك.'
          : 'انتهى اشتراك المتجر وفترة السماح. يرجى تجديد الاشتراك للمتابعة.',
      subscription_status: effectiveStatus,
    });
  }

  if (effectiveStatus === 'grace_readonly' && req.method !== 'GET') {
    return res.status(403).json({
      error: 'المتجر في فترة سماح (قراءة فقط لمدة 3 أيام). يرجى تجديد الاشتراك لإجراء عمليات جديدة.',
      subscription_status: 'grace_readonly',
    });
  }

  req.tenantStatus = effectiveStatus;
  next();
}

export function requireManager(req: AuthedRequest, res: Response, next: NextFunction) {
  if (!req.user || req.user.role !== 'manager') {
    return res.status(403).json({ error: 'هذه العملية متاحة لمدير المتجر فقط' });
  }
  next();
}
