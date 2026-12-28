import { Router } from 'express';
import { db, hashPassword } from '../db.ts';
import { requireAuth, requireSuperAdmin, type AuthedRequest } from '../auth.ts';

const router = Router();
router.use(requireAuth, requireSuperAdmin);

router.get('/overview', (_req, res) => {
  const stores = db
    .prepare(
      `SELECT t.*, p.name as plan_name, p.price_usd,
        (SELECT COUNT(*) FROM users u WHERE u.tenant_id = t.id) as users_count,
        (SELECT COUNT(*) FROM products pr WHERE pr.tenant_id = t.id) as products_count,
        (SELECT COUNT(*) FROM sales s WHERE s.tenant_id = t.id) as sales_count
       FROM tenants t
       LEFT JOIN plans p ON p.id = t.plan_id
       ORDER BY t.id DESC`
    )
    .all() as any[];

  const plans = db.prepare('SELECT * FROM plans ORDER BY price_usd ASC').all();
  const auditLogs = db
    .prepare(
      `SELECT a.*, t.name as tenant_name
       FROM audit_logs a
       LEFT JOIN tenants t ON t.id = a.tenant_id
       ORDER BY a.id DESC LIMIT 60`
    )
    .all();

  const today = new Date().toISOString().slice(0, 10);
  const in7Days = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);

  const metrics = {
    active: stores.filter((s) => s.status === 'active').length,
    suspended: stores.filter((s) => s.status === 'suspended').length,
    expired: stores.filter((s) => s.status === 'expired').length,
    grace_readonly: stores.filter((s) => s.status === 'grace_readonly').length,
    expiring_soon: stores.filter(
      (s) => s.status === 'active' && s.subscription_end >= today && s.subscription_end <= in7Days
    ).length,
    monthly_revenue_usd: stores
      .filter((s) => s.status === 'active' || s.status === 'grace_readonly')
      .reduce((sum, s) => sum + Number(s.price_usd || 50), 0),
    error_alerts: stores.filter((s) => s.status === 'expired' || s.status === 'grace_readonly')
      .length,
  };

  res.json({ metrics, stores, plans, auditLogs });
});

router.post('/stores', (req: AuthedRequest, res) => {
  const { name, slug, phone, address, manager_name, manager_email, manager_password, plan_id } =
    req.body || {};

  if (!name || !slug || !manager_name || !manager_email || !manager_password) {
    return res.status(400).json({ error: 'يرجى إكمال جميع بيانات المتجر وحساب المدير' });
  }

  const cleanSlug = String(slug)
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, '-');

  const subEnd = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);

  try {
    const result = db
      .prepare(
        `INSERT INTO tenants (slug, name, phone, address, plan_id, status, subscription_end)
         VALUES (?, ?, ?, ?, ?, 'active', ?)`
      )
      .run(cleanSlug, name, phone || '', address || '', plan_id || 1, subEnd);

    const tenantId = result.lastInsertRowid as number;
    db.prepare(
      `INSERT INTO users (tenant_id, name, email, password_hash, role, permissions)
       VALUES (?, ?, ?, ?, 'manager', '["*"]')`
    ).run(
      tenantId,
      manager_name,
      String(manager_email).trim().toLowerCase(),
      hashPassword(String(manager_password))
    );

    db.prepare(
      'INSERT INTO audit_logs (tenant_id, actor_email, action, details) VALUES (?, ?, ?, ?)'
    ).run(tenantId, req.user!.email, 'إنشاء متجر جديد', `تم إنشاء ${name} (${cleanSlug})`);

    res.status(201).json({ id: tenantId, slug: cleanSlug });
  } catch (err: any) {
    res.status(400).json({ error: 'الرابط المخصص أو البريد الإلكتروني مستخدم مسبقاً' });
  }
});

router.patch('/stores/:id/status', (req: AuthedRequest, res) => {
  const storeId = Number(req.params.id);
  const { action, plan_id } = req.body || {};
  const store = db.prepare('SELECT * FROM tenants WHERE id = ?').get(storeId) as any;
  if (!store) return res.status(404).json({ error: 'المتجر غير موجود' });

  let newStatus = store.status;
  let newEnd = store.subscription_end;
  let newGrace = store.grace_end;
  let newPlanId = plan_id ? Number(plan_id) : store.plan_id;
  let logDetails = '';

  if (action === 'activate') {
    newStatus = 'active';
    newGrace = null;
    logDetails = `تفعيل المتجر ${store.name}`;
  } else if (action === 'suspend') {
    newStatus = 'suspended';
    logDetails = `إيقاف/تجميد المتجر ${store.name}`;
  } else if (action === 'grace') {
    newStatus = 'grace_readonly';
    newGrace = new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10);
    logDetails = `تفعيل فترة سماح قراءة فقط 3 أيام للمتجر ${store.name}`;
  } else if (action === 'renew') {
    const base =
      store.subscription_end > new Date().toISOString().slice(0, 10)
        ? new Date(store.subscription_end)
        : new Date();
    newEnd = new Date(base.getTime() + 30 * 86400000).toISOString().slice(0, 10);
    newStatus = 'active';
    newGrace = null;
    logDetails = `تجديد اشتراك ${store.name} لمدة 30 يوماً حتى ${newEnd}`;
  } else if (action === 'change_plan' && plan_id) {
    logDetails = `تغيير باقة ${store.name} إلى الباقة #${plan_id}`;
  }

  db.prepare(
    `UPDATE tenants SET status = ?, subscription_end = ?, grace_end = ?, plan_id = ? WHERE id = ?`
  ).run(newStatus, newEnd, newGrace, newPlanId, storeId);

  db.prepare(
    'INSERT INTO audit_logs (tenant_id, actor_email, action, details) VALUES (?, ?, ?, ?)'
  ).run(storeId, req.user!.email, 'تحديث اشتراك', logDetails);

  res.json({ ok: true, status: newStatus, subscription_end: newEnd });
});

router.post('/notifications/bulk-renewal', (req: AuthedRequest, res) => {
  const in7Days = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);
  const targets = db
    .prepare(
      `SELECT id, name, subscription_end FROM tenants
       WHERE subscription_end <= ? AND status IN ('active', 'grace_readonly')`
    )
    .all(in7Days) as any[];

  const insertNotif = db.prepare(
    `INSERT INTO notifications (tenant_id, title, message, type) VALUES (?, ?, ?, 'warning')`
  );
  for (const t of targets) {
    insertNotif.run(
      t.id,
      'تذكير بتجديد الاشتراك',
      `اشتراك متجر ${t.name} ينتهي بتاريخ ${t.subscription_end}. يرجى التجديد لتجنب التوقف.`
    );
  }

  db.prepare(
    'INSERT INTO audit_logs (tenant_id, actor_email, action, details) VALUES (NULL, ?, ?, ?)'
  ).run(req.user!.email, 'تنبيه تجديد جماعي', `تم إرسال تنبيه إلى ${targets.length} متجر`);

  res.json({ notified: targets.length });
});

router.get('/backup', (req: AuthedRequest, res) => {
  const backup = {
    exported_at: new Date().toISOString(),
    plans: db.prepare('SELECT * FROM plans').all(),
    tenants: db.prepare('SELECT * FROM tenants').all(),
    users: db.prepare('SELECT id, tenant_id, name, email, role, is_active, created_at FROM users').all(),
    audit_logs: db.prepare('SELECT * FROM audit_logs ORDER BY id DESC LIMIT 200').all(),
  };
  db.prepare(
    'INSERT INTO audit_logs (tenant_id, actor_email, action, details) VALUES (NULL, ?, ?, ?)'
  ).run(req.user!.email, 'نسخ احتياطي سريع', 'تم تنزيل نسخة احتياطية للنظام');

  res.json(backup);
});

export default router;
