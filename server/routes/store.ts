import { Router } from 'express';
import { hashPassword, query, queryAll, queryOne } from '../db.ts';
import { asyncHandler, requireAuth, requireManager, requireTenant, type AuthedRequest } from '../auth.ts';

const router = Router();
router.use(requireAuth, requireTenant);

router.get(
  '/dashboard',
  asyncHandler(async (req: AuthedRequest, res) => {
    const tid = req.user!.tenant_id!;
    const today = new Date().toISOString().slice(0, 10);

    const todaySales = (await queryOne<{ total: number; count: number }>(
      `SELECT COALESCE(SUM(total_amount), 0) as total, COUNT(*) as count
       FROM sales WHERE tenant_id = $1 AND (created_at::date) = $2::date`,
      [tid, today]
    )) || { total: 0, count: 0 };

    const dueInstallments = (await queryOne<{ total: number; count: number }>(
      `SELECT COALESCE(SUM(amount - paid_amount), 0) as total, COUNT(*) as count
       FROM installment_schedules
       WHERE tenant_id = $1 AND status = 'pending'`,
      [tid]
    )) || { total: 0, count: 0 };

    const overdueInstallments = (await queryOne<{ total: number; count: number }>(
      `SELECT COALESCE(SUM(amount - paid_amount), 0) as total, COUNT(*) as count
       FROM installment_schedules
       WHERE tenant_id = $1 AND (status = 'overdue' OR (status = 'pending' AND due_date < $2))`,
      [tid, today]
    )) || { total: 0, count: 0 };

    const openShift = await queryOne<{ expected_cash: number }>(
      `SELECT expected_cash FROM shifts WHERE tenant_id = $1 AND status = 'open' ORDER BY id DESC LIMIT 1`,
      [tid]
    );

    const totalSalesAll = (await queryOne<{ total: number; paid_at_sale: number }>(
      `SELECT COALESCE(SUM(total_amount), 0) as total, COALESCE(SUM(paid_amount), 0) as paid_at_sale
       FROM sales WHERE tenant_id = $1`,
      [tid]
    )) || { total: 0, paid_at_sale: 0 };

    const totalInstCollected = (await queryOne<{ total: number }>(
      `SELECT COALESCE(SUM(amount), 0) as total FROM installment_payments WHERE tenant_id = $1`,
      [tid]
    )) || { total: 0 };

    const totalDownPayments = (await queryOne<{ total: number }>(
      `SELECT COALESCE(SUM(down_payment), 0) as total FROM installment_plans WHERE tenant_id = $1`,
      [tid]
    )) || { total: 0 };

    const invStats = (await queryOne<{
      items_count: number;
      units_count: number;
      cash_value: number;
      installment_value: number;
    }>(
      `SELECT COUNT(*) as items_count,
              COALESCE(SUM(quantity), 0) as units_count,
              COALESCE(SUM(quantity * sell_price), 0) as cash_value,
              COALESCE(SUM(quantity * CASE WHEN installment_price > 0 THEN installment_price ELSE sell_price END), 0) as installment_value
       FROM products WHERE tenant_id = $1`,
      [tid]
    )) || { items_count: 0, units_count: 0, cash_value: 0, installment_value: 0 };

    const chartRows = await queryAll(
      `SELECT (s.created_at::date)::text as day,
              COALESCE(SUM(s.total_amount), 0) as sales_total,
              COALESCE(SUM(si.line_total - (si.buy_price * si.qty)), 0) as profit_total
       FROM sales s
       LEFT JOIN sale_items si ON si.sale_id = s.id
       WHERE s.tenant_id = $1 AND (s.created_at::date) >= (CURRENT_DATE - INTERVAL '6 days')
       GROUP BY (s.created_at::date)
       ORDER BY day ASC`,
      [tid]
    );

    const notifications = await queryAll(
      `SELECT * FROM notifications WHERE tenant_id = $1 ORDER BY id DESC LIMIT 15`,
      [tid]
    );

    const recentSales = await queryAll(
      `SELECT s.*, c.name as customer_name
       FROM sales s
       LEFT JOIN customers c ON c.id = s.customer_id
       WHERE s.tenant_id = $1
       ORDER BY s.id DESC LIMIT 8`,
      [tid]
    );

    res.json({
      kpis: {
        today_sales: todaySales.total,
        today_sales_count: todaySales.count,
        due_installments: dueInstallments.total,
        due_count: dueInstallments.count,
        overdue_installments: overdueInstallments.total,
        overdue_count: overdueInstallments.count,
        drawer_cash: openShift ? openShift.expected_cash : 0,
        total_sales_all: totalSalesAll.total,
        total_installments_collected: totalInstCollected.total + totalDownPayments.total,
        total_received_all: totalSalesAll.paid_at_sale + totalInstCollected.total,
        inventory_items_count: invStats.items_count,
        inventory_units_count: invStats.units_count,
        inventory_cash_value: invStats.cash_value,
        inventory_installment_value: invStats.installment_value,
      },
      chart: chartRows,
      notifications,
      recentSales,
      subscription_status: req.tenantStatus,
    });
  })
);

router.get(
  '/statement',
  asyncHandler(async (req: AuthedRequest, res) => {
    const tid = req.user!.tenant_id!;
    const period = String(req.query.period || 'daily');
    const days = period === 'monthly' ? 30 : period === 'weekly' ? 7 : 1;
    const startDate =
      days === 1
        ? new Date().toISOString().slice(0, 10)
        : new Date(Date.now() - (days - 1) * 86400000).toISOString().slice(0, 10);

    const sales = await queryAll(
      `SELECT s.id, s.receipt_no, s.payment_type, s.total_amount, s.paid_amount, s.remaining_amount, s.cashier_name, s.created_at, c.name as customer_name
       FROM sales s LEFT JOIN customers c ON c.id = s.customer_id
       WHERE s.tenant_id = $1 AND (s.created_at::date) >= $2::date
       ORDER BY s.id DESC`,
      [tid, startDate]
    );

    const instPayments = await queryAll(
      `SELECT ip.id, ip.receipt_no, ip.amount, ip.remaining_after, ip.cashier_name, ip.created_at, c.name as customer_name
       FROM installment_payments ip LEFT JOIN customers c ON c.id = ip.customer_id
       WHERE ip.tenant_id = $1 AND (ip.created_at::date) >= $2::date
       ORDER BY ip.id DESC`,
      [tid, startDate]
    );

    const expenses = await queryAll(
      `SELECT id, title, category, amount, created_by, created_at
       FROM expenses WHERE tenant_id = $1 AND (created_at::date) >= $2::date
       ORDER BY id DESC`,
      [tid, startDate]
    );

    const totalSales = sales.reduce((s, r) => s + Number(r.total_amount || 0), 0);
    const cashReceivedFromSales = sales.reduce((s, r) => s + Number(r.paid_amount || 0), 0);
    const totalInstCollected = instPayments.reduce((s, r) => s + Number(r.amount || 0), 0);
    const totalExpenses = expenses.reduce((s, r) => s + Number(r.amount || 0), 0);

    res.json({
      period,
      start_date: startDate,
      end_date: new Date().toISOString().slice(0, 10),
      summary: {
        total_sales: totalSales,
        cash_received_sales: cashReceivedFromSales,
        installments_collected: totalInstCollected,
        total_received: cashReceivedFromSales + totalInstCollected,
        total_expenses: totalExpenses,
        net_cash: cashReceivedFromSales + totalInstCollected - totalExpenses,
      },
      sales,
      instPayments,
      expenses,
    });
  })
);

router.get(
  '/search',
  asyncHandler(async (req: AuthedRequest, res) => {
    const tid = req.user!.tenant_id!;
    const q = String(req.query.q || '').trim();
    if (!q) return res.json({ products: [], customers: [], sales: [] });

    const like = `%${q}%`;
    const products = await queryAll(
      `SELECT id, name, barcode, sell_price, quantity FROM products
       WHERE tenant_id = $1 AND (name ILIKE $2 OR barcode ILIKE $3) LIMIT 6`,
      [tid, like, like]
    );
    const customers = await queryAll(
      `SELECT id, name, phone, credit_limit FROM customers
       WHERE tenant_id = $1 AND (name ILIKE $2 OR phone ILIKE $3) LIMIT 6`,
      [tid, like, like]
    );
    const sales = await queryAll(
      `SELECT id, receipt_no, total_amount, payment_type, created_at FROM sales
       WHERE tenant_id = $1 AND receipt_no ILIKE $2 ORDER BY id DESC LIMIT 6`,
      [tid, like]
    );

    res.json({ products, customers, sales });
  })
);

router.post(
  '/notifications/read',
  asyncHandler(async (req: AuthedRequest, res) => {
    await query('UPDATE notifications SET is_read = 1 WHERE tenant_id = $1', [req.user!.tenant_id!]);
    res.json({ ok: true });
  })
);

router.get(
  '/settings',
  requireManager,
  asyncHandler(async (req: AuthedRequest, res) => {
    const tenant = await queryOne('SELECT * FROM tenants WHERE id = $1', [req.user!.tenant_id!]);
    res.json(tenant);
  })
);

router.put(
  '/settings',
  requireManager,
  asyncHandler(async (req: AuthedRequest, res) => {
    const { name, phone, address, logo_url, usd_rate, show_usd } = req.body || {};
    await query(
      `UPDATE tenants SET name = $1, phone = $2, address = $3, logo_url = $4, usd_rate = $5, show_usd = $6
       WHERE id = $7`,
      [
        name,
        phone || '',
        address || '',
        logo_url || '',
        Number(usd_rate) || 1500,
        show_usd ? 1 : 0,
        req.user!.tenant_id!,
      ]
    );
    res.json({ ok: true });
  })
);

router.get(
  '/users',
  requireManager,
  asyncHandler(async (req: AuthedRequest, res) => {
    const users = await queryAll(
      `SELECT id, name, email, role, permissions, is_active, created_at
       FROM users WHERE tenant_id = $1 ORDER BY id DESC`,
      [req.user!.tenant_id!]
    );
    res.json(users);
  })
);

router.post(
  '/users',
  requireManager,
  asyncHandler(async (req: AuthedRequest, res) => {
    const { name, email, password, role, permissions } = req.body || {};
    if (!name || !email || !password) {
      return res.status(400).json({ error: 'يرجى إدخال الاسم والبريد الإلكتروني وكلمة المرور' });
    }
    const safeRole = role === 'manager' ? 'manager' : 'employee';
    const perms = JSON.stringify(
      Array.isArray(permissions) ? permissions : ['pos', 'installments', 'inventory_write']
    );

    try {
      const row = await queryOne<{ id: number }>(
        `INSERT INTO users (tenant_id, name, email, password_hash, role, permissions)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
        [
          req.user!.tenant_id!,
          String(name).trim(),
          String(email).trim().toLowerCase(),
          hashPassword(String(password)),
          safeRole,
          perms,
        ]
      );
      res.status(201).json({ id: row!.id });
    } catch {
      res.status(400).json({ error: 'البريد الإلكتروني مسجل مسبقاً' });
    }
  })
);

router.delete(
  '/users/:id',
  requireManager,
  asyncHandler(async (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    if (id === req.user!.id) {
      return res.status(400).json({ error: 'لا يمكنك حذف حسابك الحالي' });
    }
    await query('DELETE FROM users WHERE id = $1 AND tenant_id = $2', [id, req.user!.tenant_id!]);
    res.json({ ok: true });
  })
);

router.put(
  '/users/:id/permissions',
  requireManager,
  asyncHandler(async (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    const { permissions, role, is_active } = req.body || {};
    const perms = JSON.stringify(Array.isArray(permissions) ? permissions : []);
    await query(
      `UPDATE users SET permissions = $1, role = COALESCE($2, role), is_active = COALESCE($3, is_active)
       WHERE id = $4 AND tenant_id = $5`,
      [
        perms,
        role || null,
        is_active !== undefined ? (is_active ? 1 : 0) : null,
        id,
        req.user!.tenant_id!,
      ]
    );
    res.json({ ok: true });
  })
);

export default router;
