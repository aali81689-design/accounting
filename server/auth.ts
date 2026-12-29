import crypto from 'node:crypto';
import type { Request, Response, NextFunction, RequestHandler } from 'express';
import { query, queryOne } from './db.ts';

const rawSecret = process.env.MUHASABI_SECRET?.trim();
if (!rawSecret || rawSecret.length < 32) {
  throw new Error(
    '[SECURITY FATAL] متغير البيئة MUHASABI_SECRET غير مضبوط أو قصير جداً (يجب أن يكون 32 حرفاً على الأقل).'
  );
}
const TOKEN_SECRET: string = rawSecret;

const rawSuperAdminEmail = process.env.SUPER_ADMIN_EMAIL?.trim().toLowerCase();
if (!rawSuperAdminEmail) {
  throw new Error(
    '[SECURITY FATAL] متغير البيئة SUPER_ADMIN_EMAIL غير مضبوط. يرجى إضافته في ملف .env أو إعدادات الاستضافة.'
  );
}
export const SUPER_ADMIN_EMAIL: string = rawSuperAdminEmail;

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

export function asyncHandler(
  fn: (req: AuthedRequest, res: Response, next: NextFunction) => Promise<any>
): RequestHandler {
  return (req, res, next) => {
    Promise.resolve(fn(req as AuthedRequest, res, next)).catch(next);
  };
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
    const parts = token.split('.');
    if (parts.length !== 2) return null;
    const [data, sig] = parts;
    if (!data || !sig) return null;
    const expected = crypto.createHmac('sha256', TOKEN_SECRET).update(data).digest('base64url');
    const sigBuf = Buffer.from(sig);
    const expBuf = Buffer.from(expected);
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      return null;
    }
    const parsed = JSON.parse(Buffer.from(data, 'base64url').toString('utf8'));
    if (!parsed.exp || Date.now() > parsed.exp) return null;
    return parsed as AuthUser;
  } catch {
    return null;
  }
}

export const requireAuth = asyncHandler(
  async (req: AuthedRequest, res: Response, next: NextFunction) => {
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : '';
    const user = verifyToken(token);
    if (!user) {
      return res.status(401).json({ error: 'غير مصرح بالدخول، يرجى تسجيل الدخول مجدداً' });
    }

    const dbUser = await queryOne<{
      id: number;
      tenant_id: number | null;
      name: string;
      email: string;
      role: 'super_admin' | 'manager' | 'employee';
      permissions: string;
      is_active: number;
    }>(
      'SELECT id, tenant_id, name, email, role, permissions, is_active FROM users WHERE id = $1',
      [user.id]
    );

    if (!dbUser || !dbUser.is_active) {
      return res.status(401).json({ error: 'تم تعطيل الحساب أو انتهت الجلسة، يرجى تسجيل الدخول مجدداً' });
    }

    req.user = {
      id: dbUser.id,
      tenant_id: dbUser.tenant_id,
      tenant_slug: user.tenant_slug ?? null,
      name: dbUser.name,
      email: dbUser.email,
      role: dbUser.role,
      permissions: JSON.parse(dbUser.permissions || '[]'),
    };
    next();
  }
);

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

export const requireTenant = asyncHandler(
  async (req: AuthedRequest, res: Response, next: NextFunction) => {
    if (!req.user || !req.user.tenant_id) {
      return res.status(403).json({ error: 'الوصول مقتصر على مستخدمي المتجر' });
    }
    const tenant = await queryOne<{
      id: number;
      status: string;
      subscription_end: string;
      grace_end: string | null;
    }>('SELECT id, status, subscription_end, grace_end FROM tenants WHERE id = $1', [
      req.user.tenant_id,
    ]);

    if (!tenant) {
      return res.status(404).json({ error: 'المتجر غير موجود' });
    }

    const today = new Date().toISOString().slice(0, 10);
    let effectiveStatus = tenant.status;

    if (effectiveStatus === 'active' && tenant.subscription_end < today) {
      const subEnd = new Date(tenant.subscription_end);
      const graceEnd = new Date(subEnd.getTime() + 3 * 86400000).toISOString().slice(0, 10);
      if (today <= graceEnd) {
        effectiveStatus = 'grace_readonly';
        await query('UPDATE tenants SET status = $1, grace_end = $2 WHERE id = $3', [
          'grace_readonly',
          graceEnd,
          tenant.id,
        ]);
      } else {
        effectiveStatus = 'expired';
        await query('UPDATE tenants SET status = $1, grace_end = $2 WHERE id = $3', [
          'expired',
          graceEnd,
          tenant.id,
        ]);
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
);

export function requireManager(req: AuthedRequest, res: Response, next: NextFunction) {
  if (!req.user || req.user.role !== 'manager') {
    return res.status(403).json({ error: 'هذه العملية متاحة لمدير المتجر فقط' });
  }
  next();
}
