import { Router } from 'express';
import { db, hashPassword } from '../db.ts';
import { requireAuth, requireManager, requireTenant, type AuthedRequest } from '../auth.ts';

const router = Router();
router.use(requireAuth, requireTenant);

router.get('/dashboard', (req: AuthedRequest, res) => {
  const tid = req.user!.tenant_id!;
  const today = new Date().toISOString().slice(0, 10);

  const todaySales = db
    .prepare(
      `SELECT COALESCE(SUM(total_amount), 0) as total, COUNT(*) as count
       FROM sales WHERE tenant_id = ? AND date(created_at) = ?`
    )
    .get(tid, today) as { total: number; count: number };

  const dueInstallments = db
    .prepare(
      `SELECT COALESCE(SUM(amount - paid_amount), 0) as total, COUNT(*) as count
       FROM installment_schedules
       WHERE tenant_id = ? AND status = 'pending'`
    )
    .get(tid) as { total: number; count: number };

  const overdueInstallments = db
    .prepare(
      `SELECT COALESCE(SUM(amount - paid_amount), 0) as total, COUNT(*) as count
       FROM installment_schedules
       WHERE tenant_id = ? AND (status = 'overdue' OR (status = 'pending' AND due_date < ?))`
    )
    .get(tid, today) as { total: number; count: number };

  const openShift = db
    .prepare(
      `SELECT expected_cash FROM shifts WHERE tenant_id = ? AND status = 'open' ORDER BY id DESC LIMIT 1`
    )
    .get(tid) as { expected_cash: number } | undefined;

  // Overall Totals & Inventory Valuation
  const totalSalesAll = db
    .prepare(
      `SELECT COALESCE(SUM(total_amount), 0) as total, COALESCE(SUM(paid_amount), 0) as paid_at_sale
       FROM sales WHERE tenant_id = ?`
    )
    .get(tid) as { total: number; paid_at_sale: number };

  const totalInstCollected = db
    .prepare(
      `SELECT COALESCE(SUM(amount), 0) as total FROM installment_payments WHERE tenant_id = ?`
    )
    .get(tid) as { total: number };

  const totalDownPayments = db
    .prepare(
      `SELECT COALESCE(SUM(down_payment), 0) as total FROM installment_plans WHERE tenant_id = ?`
    )
    .get(tid) as { total: number };

  const invStats = db
    .prepare(
      `SELECT COUNT(*) as items_count,
              COALESCE(SUM(quantity), 0) as units_count,
              COALESCE(SUM(quantity * sell_price), 0) as cash_value,
              COALESCE(SUM(quantity * CASE WHEN installment_price > 0 THEN installment_price ELSE sell_price END), 0) as installment_value
       FROM products WHERE tenant_id = ?`
    )
    .get(tid) as {
    items_count: number;
    units_count: number;
    cash_value: number;
    installment_value: number;
  };

  // Last 7 days chart
  const chartRows = db
    .prepare(
      `SELECT date(s.created_at) as day,
              COALESCE(SUM(s.total_amount), 0) as sales_total,
              COALESCE(SUM(si.line_total - (si.buy_price * si.qty)), 0) as profit_total
       FROM sales s
       LEFT JOIN sale_items si ON si.sale_id = s.id
       WHERE s.tenant_id = ? AND date(s.created_at) >= date('now', '-6 days')
       GROUP BY date(s.created_at)
       ORDER BY day ASC`
    )
    .all(tid) as any[];

  const notifications = db
    .prepare(
      `SELECT * FROM notifications WHERE tenant_id = ? ORDER BY id DESC LIMIT 15`
    )
    .all(tid);

  const recentSales = db
    .prepare(
      `SELECT s.*, c.name as customer_name
       FROM sales s
       LEFT JOIN customers c ON c.id = s.customer_id
       WHERE s.tenant_id = ?
       ORDER BY s.id DESC LIMIT 8`
    )
    .all(tid);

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
});

router.get('/statement', (req: AuthedRequest, res) => {
  const tid = req.user!.tenant_id!;
  const period = String(req.query.period || 'daily');
  const days = period === 'monthly' ? 30 : period === 'weekly' ? 7 : 1;
  const startDate =
    days === 1
      ? new Date().toISOString().slice(0, 10)
      : new Date(Date.now() - (days - 1) * 86400000).toISOString().slice(0, 10);

  const sales = db
    .prepare(
      `SELECT s.id, s.receipt_no, s.payment_type, s.total_amount, s.paid_amount, s.remaining_amount, s.cashier_name, s.created_at, c.name as customer_name
       FROM sales s LEFT JOIN customers c ON c.id = s.customer_id
       WHERE s.tenant_id = ? AND date(s.created_at) >= ?
       ORDER BY s.id DESC`
    )
    .all(tid, startDate) as any[];

  const instPayments = db
    .prepare(
      `SELECT ip.id, ip.receipt_no, ip.amount, ip.remaining_after, ip.cashier_name, ip.created_at, c.name as customer_name
       FROM installment_payments ip LEFT JOIN customers c ON c.id = ip.customer_id
       WHERE ip.tenant_id = ? AND date(ip.created_at) >= ?
       ORDER BY ip.id DESC`
    )
    .all(tid, startDate) as any[];

  const expenses = db
    .prepare(
      `SELECT id, title, category, amount, created_by, created_at
       FROM expenses WHERE tenant_id = ? AND date(created_at) >= ?
       ORDER BY id DESC`
    )
    .all(tid, startDate) as any[];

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
});

router.get('/search', (req: AuthedRequest, res) => {
  const tid = req.user!.tenant_id!;
  const q = String(req.query.q || '').trim();
  if (!q) return res.json({ products: [], customers: [], sales: [] });

  const like = `%${q}%`;
  const products = db
    .prepare(
      `SELECT id, name, barcode, sell_price, quantity FROM products
       WHERE tenant_id = ? AND (name LIKE ? OR barcode LIKE ?) LIMIT 6`
    )
    .all(tid, like, like);
  const customers = db
    .prepare(
      `SELECT id, name, phone, credit_limit FROM customers
       WHERE tenant_id = ? AND (name LIKE ? OR phone LIKE ?) LIMIT 6`
    )
    .all(tid, like, like);
  const sales = db
    .prepare(
      `SELECT id, receipt_no, total_amount, payment_type, created_at FROM sales
       WHERE tenant_id = ? AND receipt_no LIKE ? ORDER BY id DESC LIMIT 6`
    )
    .all(tid, like);

  res.json({ products, customers, sales });
});

router.post('/notifications/read', (req: AuthedRequest, res) => {
  db.prepare('UPDATE notifications SET is_read = 1 WHERE tenant_id = ?').run(
    req.user!.tenant_id!
  );
  res.json({ ok: true });
});

router.get('/settings', requireManager, (req: AuthedRequest, res) => {
  const tenant = db.prepare('SELECT * FROM tenants WHERE id = ?').get(req.user!.tenant_id!);
  res.json(tenant);
});

router.put('/settings', requireManager, (req: AuthedRequest, res) => {
  const { name, phone, address, logo_url, usd_rate, show_usd } = req.body || {};
  db.prepare(
    `UPDATE tenants SET name = ?, phone = ?, address = ?, logo_url = ?, usd_rate = ?, show_usd = ?
     WHERE id = ?`
  ).run(
    name,
    phone || '',
    address || '',
    logo_url || '',
    Number(usd_rate) || 1500,
    show_usd ? 1 : 0,
    req.user!.tenant_id!
  );
  res.json({ ok: true });
});

router.get('/users', requireManager, (req: AuthedRequest, res) => {
  const users = db
    .prepare(
      `SELECT id, name, email, role, permissions, is_active, created_at
       FROM users WHERE tenant_id = ? ORDER BY id DESC`
    )
    .all(req.user!.tenant_id!);
  res.json(users);
});

router.post('/users', requireManager, (req: AuthedRequest, res) => {
  const { name, email, password, role, permissions } = req.body || {};
  if (!name || !email || !password) {
    return res.status(400).json({ error: 'يرجى إدخال الاسم والبريد الإلكتروني وكلمة المرور' });
  }
  const safeRole = role === 'manager' ? 'manager' : 'employee';
  const perms = JSON.stringify(
    Array.isArray(permissions) ? permissions : ['pos', 'installments', 'inventory_write']
  );

  try {
    const info = db
      .prepare(
        `INSERT INTO users (tenant_id, name, email, password_hash, role, permissions)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(
        req.user!.tenant_id!,
        name,
        String(email).trim().toLowerCase(),
        hashPassword(String(password)),
        safeRole,
        perms
      );
    res.status(201).json({ id: info.lastInsertRowid });
  } catch {
    res.status(400).json({ error: 'البريد الإلكتروني مسجل مسبقاً' });
  }
});

router.delete('/users/:id', requireManager, (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  if (id === req.user!.id) {
    return res.status(400).json({ error: 'لا يمكنك حذف حسابك الحالي' });
  }
  db.prepare('DELETE FROM users WHERE id = ? AND tenant_id = ?').run(id, req.user!.tenant_id!);
  res.json({ ok: true });
});

router.put('/users/:id/permissions', requireManager, (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  const { permissions, role, is_active } = req.body || {};
  const perms = JSON.stringify(Array.isArray(permissions) ? permissions : []);
  db.prepare(
    `UPDATE users SET permissions = ?, role = COALESCE(?, role), is_active = COALESCE(?, is_active)
     WHERE id = ? AND tenant_id = ?`
  ).run(perms, role || null, is_active !== undefined ? (is_active ? 1 : 0) : null, id, req.user!.tenant_id!);
  res.json({ ok: true });
});

export default router;
