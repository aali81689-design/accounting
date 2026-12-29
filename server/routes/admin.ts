import { Router } from 'express';
import { hashPassword, query, queryAll, queryOne, withTransaction } from '../db.ts';
import { asyncHandler, requireAuth, requireSuperAdmin, type AuthedRequest } from '../auth.ts';

const router = Router();
router.use(requireAuth, requireSuperAdmin);

router.get(
  '/overview',
  asyncHandler(async (_req, res) => {
    const stores = await queryAll(
      `SELECT t.*, p.name as plan_name, p.price_usd,
        (SELECT COUNT(*) FROM users u WHERE u.tenant_id = t.id) as users_count,
        (SELECT COUNT(*) FROM products pr WHERE pr.tenant_id = t.id) as products_count,
        (SELECT COUNT(*) FROM sales s WHERE s.tenant_id = t.id) as sales_count
       FROM tenants t
       LEFT JOIN plans p ON p.id = t.plan_id
       ORDER BY t.id DESC`
    );

    const plans = await queryAll('SELECT * FROM plans ORDER BY price_usd ASC');
    const auditLogs = await queryAll(
      `SELECT a.*, t.name as tenant_name
       FROM audit_logs a
       LEFT JOIN tenants t ON t.id = a.tenant_id
       ORDER BY a.id DESC LIMIT 60`
    );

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
  })
);

router.post(
  '/stores',
  asyncHandler(async (req: AuthedRequest, res) => {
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
      const tenantId = await withTransaction(async (client) => {
        const tRes = await client.query(
          `INSERT INTO tenants (slug, name, phone, address, plan_id, status, subscription_end)
           VALUES ($1, $2, $3, $4, $5, 'active', $6) RETURNING id`,
          [cleanSlug, String(name).trim(), phone || '', address || '', plan_id || 1, subEnd]
        );
        const tid = Number(tRes.rows[0].id);

        await client.query(
          `INSERT INTO users (tenant_id, name, email, password_hash, role, permissions)
           VALUES ($1, $2, $3, $4, 'manager', '["*"]')`,
          [
            tid,
            String(manager_name).trim(),
            String(manager_email).trim().toLowerCase(),
            hashPassword(String(manager_password)),
          ]
        );

        await client.query(
          'INSERT INTO audit_logs (tenant_id, actor_email, action, details) VALUES ($1, $2, $3, $4)',
          [tid, req.user!.email, 'إنشاء متجر جديد', `تم إنشاء ${name} (${cleanSlug})`]
        );

        return tid;
      });

      res.status(201).json({ id: tenantId, slug: cleanSlug });
    } catch {
      res.status(400).json({ error: 'الرابط المخصص أو البريد الإلكتروني مستخدم مسبقاً' });
    }
  })
);

router.patch(
  '/stores/:id/status',
  asyncHandler(async (req: AuthedRequest, res) => {
    const storeId = Number(req.params.id);
    const { action, plan_id } = req.body || {};
    const store = await queryOne('SELECT * FROM tenants WHERE id = $1', [storeId]);
    if (!store) return res.status(404).json({ error: 'المتجر غير موجود' });

    let newStatus = store.status;
    let newEnd = store.subscription_end;
    let newGrace = store.grace_end;
    const newPlanId = plan_id ? Number(plan_id) : store.plan_id;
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

    await query(
      `UPDATE tenants SET status = $1, subscription_end = $2, grace_end = $3, plan_id = $4 WHERE id = $5`,
      [newStatus, newEnd, newGrace, newPlanId, storeId]
    );

    await query(
      'INSERT INTO audit_logs (tenant_id, actor_email, action, details) VALUES ($1, $2, $3, $4)',
      [storeId, req.user!.email, 'تحديث اشتراك', logDetails]
    );

    res.json({ ok: true, status: newStatus, subscription_end: newEnd });
  })
);

router.post(
  '/notifications/bulk-renewal',
  asyncHandler(async (req: AuthedRequest, res) => {
    const in7Days = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);
    const targets = await queryAll(
      `SELECT id, name, subscription_end FROM tenants
       WHERE subscription_end <= $1 AND status IN ('active', 'grace_readonly')`,
      [in7Days]
    );

    for (const t of targets) {
      await query(
        `INSERT INTO notifications (tenant_id, title, message, type) VALUES ($1, $2, $3, 'warning')`,
        [
          t.id,
          'تذكير بتجديد الاشتراك',
          `اشتراك متجر ${t.name} ينتهي بتاريخ ${t.subscription_end}. يرجى التجديد لتجنب التوقف.`,
        ]
      );
    }

    await query(
      'INSERT INTO audit_logs (tenant_id, actor_email, action, details) VALUES (NULL, $1, $2, $3)',
      [req.user!.email, 'تنبيه تجديد جماعي', `تم إرسال تنبيه إلى ${targets.length} متجر`]
    );

    res.json({ notified: targets.length });
  })
);

router.get(
  '/backup',
  asyncHandler(async (req: AuthedRequest, res) => {
    const backup = {
      exported_at: new Date().toISOString(),
      plans: await queryAll('SELECT * FROM plans'),
      tenants: await queryAll('SELECT * FROM tenants'),
      users: await queryAll(
        'SELECT id, tenant_id, name, email, role, is_active, created_at FROM users'
      ),
      audit_logs: await queryAll('SELECT * FROM audit_logs ORDER BY id DESC LIMIT 200'),
    };
    await query(
      'INSERT INTO audit_logs (tenant_id, actor_email, action, details) VALUES (NULL, $1, $2, $3)',
      [req.user!.email, 'نسخ احتياطي سريع', 'تم تنزيل نسخة احتياطية للنظام']
    );

    res.json(backup);
  })
);

export default router;
