import { Router } from 'express';
import { db } from '../db.ts';
import { requireAuth, requireTenant, type AuthedRequest } from '../auth.ts';

const router = Router();
router.use(requireAuth, requireTenant);

router.get('/bootstrap', (req: AuthedRequest, res) => {
  const tid = req.user!.tenant_id!;
  const products = db
    .prepare('SELECT * FROM products WHERE tenant_id = ? ORDER BY name ASC')
    .all(tid);
  const customers = db
    .prepare(
      `SELECT c.*,
        COALESCE((SELECT SUM(remaining_amount) FROM installment_plans ip WHERE ip.customer_id = c.id AND ip.tenant_id = ? AND ip.status != 'paid'), 0) as current_debt
       FROM customers c WHERE c.tenant_id = ? ORDER BY c.name ASC`
    )
    .all(tid, tid);
  const openShift = db
    .prepare(`SELECT * FROM shifts WHERE tenant_id = ? AND status = 'open' ORDER BY id DESC LIMIT 1`)
    .get(tid);
  const recentSales = db
    .prepare(
      `SELECT s.*, c.name as customer_name
       FROM sales s LEFT JOIN customers c ON c.id = s.customer_id
       WHERE s.tenant_id = ? ORDER BY s.id DESC LIMIT 15`
    )
    .all(tid);

  const activePlans = db
    .prepare(
      `SELECT ip.*, c.name as customer_name, c.phone as customer_phone, s.receipt_no
       FROM installment_plans ip
       JOIN customers c ON c.id = ip.customer_id
       LEFT JOIN sales s ON s.id = ip.sale_id
       WHERE ip.tenant_id = ? AND ip.status != 'paid' AND ip.remaining_amount > 0
       ORDER BY ip.id DESC`
    )
    .all(tid)
    .map((p: any) => ({
      ...p,
      monthly_amount: Math.round(
        (Number(p.total_amount) - Number(p.down_payment)) / Math.max(1, Number(p.installment_count))
      ),
    }));

  res.json({ products, customers, openShift, recentSales, activePlans });
});

router.get('/sales/:id/receipt', (req: AuthedRequest, res) => {
  const tid = req.user!.tenant_id!;
  const sale = db
    .prepare(
      `SELECT s.*, c.name as cust_name, c.phone as cust_phone
       FROM sales s LEFT JOIN customers c ON c.id = s.customer_id
       WHERE s.id = ? AND s.tenant_id = ?`
    )
    .get(Number(req.params.id), tid) as any;

  if (!sale) return res.status(404).json({ error: 'الفاتورة غير موجودة' });
  const items = db
    .prepare('SELECT product_name, qty, unit_price, line_total FROM sale_items WHERE sale_id = ? AND tenant_id = ?')
    .all(sale.id, tid);

  res.json({
    receipt: {
      receipt_no: sale.receipt_no,
      payment_type: sale.payment_type,
      total_amount: sale.total_amount,
      paid_amount: sale.paid_amount,
      remaining_amount: sale.remaining_amount,
      discount: sale.discount,
      cashier_name: sale.cashier_name,
      created_at: sale.created_at,
      buyer_name: sale.buyer_name || sale.cust_name || '',
      buyer_phone: sale.buyer_phone || sale.cust_phone || '',
      warranty_period: sale.warranty_period || '',
      customer: sale.cust_name
        ? { name: sale.cust_name, phone: sale.cust_phone }
        : sale.buyer_name
        ? { name: sale.buyer_name, phone: sale.buyer_phone }
        : null,
      items,
    },
  });
});

function createSaleInternal(tid: number, user: { id: number; name: string }, body: any) {
  const {
    client_offline_id,
    items,
    customer_id,
    payment_type,
    paid_amount,
    discount = 0,
    installment_count = 3,
    interval_days = 30,
    buyer_name = '',
    buyer_phone = '',
    warranty_period = '',
    notes = '',
  } = body || {};

  if (client_offline_id) {
    const existing = db
      .prepare('SELECT * FROM sales WHERE tenant_id = ? AND client_offline_id = ?')
      .get(tid, client_offline_id);
    if (existing) {
      return { already_synced: true, sale: existing };
    }
  }

  if (!Array.isArray(items) || items.length === 0) {
    throw new Error('السلة فارغة، يرجى إضافة مواد للبيع');
  }

  const isInstallment = payment_type === 'installment';
  let subtotal = 0;
  const resolvedItems: any[] = [];
  for (const item of items) {
    const prod = db
      .prepare('SELECT * FROM products WHERE id = ? AND tenant_id = ?')
      .get(Number(item.product_id), tid) as any;
    if (!prod) throw new Error(`المادة غير موجودة: ${item.product_name || item.product_id}`);
    const qty = Math.max(1, Number(item.qty || 1));
    const defaultPrice = isInstallment
      ? Number(prod.installment_price || prod.sell_price)
      : Number(prod.sell_price);
    const unitPrice = Number(item.unit_price ?? defaultPrice);
    const lineTotal = qty * unitPrice;
    subtotal += lineTotal;
    resolvedItems.push({ prod, qty, unitPrice, lineTotal });
  }

  const totalAmount = Math.max(0, subtotal - Number(discount || 0));
  const paid = isInstallment ? Math.min(totalAmount, Math.max(0, Number(paid_amount || 0))) : totalAmount;
  const remaining = Math.max(0, totalAmount - paid);

  if (isInstallment) {
    if (!customer_id) throw new Error('يرجى اختيار العميل للبيع بالأقساط');
    const cust = db
      .prepare('SELECT * FROM customers WHERE id = ? AND tenant_id = ?')
      .get(Number(customer_id), tid) as any;
    if (!cust) throw new Error('العميل غير موجود');

    const debtRow = db
      .prepare(
        `SELECT COALESCE(SUM(remaining_amount), 0) as debt FROM installment_plans
         WHERE tenant_id = ? AND customer_id = ? AND status != 'paid'`
      )
      .get(tid, cust.id) as { debt: number };

    if (debtRow.debt + remaining > cust.credit_limit) {
      throw new Error(
        `تجاوز السقف الائتماني للعميل (${cust.credit_limit.toLocaleString()} د.ع)`
      );
    }
  }

  const receiptNo = `INV-${Date.now().toString().slice(-6)}`;
  const saleInfo = db
    .prepare(
      `INSERT INTO sales (tenant_id, client_offline_id, receipt_no, customer_id, cashier_id, cashier_name, payment_type, buyer_name, buyer_phone, warranty_period, total_amount, paid_amount, remaining_amount, discount, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      tid,
      client_offline_id || null,
      receiptNo,
      customer_id ? Number(customer_id) : null,
      user.id,
      user.name,
      isInstallment ? 'installment' : 'cash',
      String(buyer_name || ''),
      String(buyer_phone || ''),
      String(warranty_period || ''),
      totalAmount,
      paid,
      remaining,
      Number(discount || 0),
      notes
    );

  const saleId = saleInfo.lastInsertRowid as number;
  const nowIso = new Date().toISOString();

  for (const ri of resolvedItems) {
    db.prepare(
      `INSERT INTO sale_items (tenant_id, sale_id, product_id, product_name, barcode, qty, unit_price, buy_price, line_total)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      tid,
      saleId,
      ri.prod.id,
      ri.prod.name,
      ri.prod.barcode,
      ri.qty,
      ri.unitPrice,
      ri.prod.buy_price,
      ri.lineTotal
    );

    const newQty = Math.max(0, ri.prod.quantity - ri.qty);
    db.prepare('UPDATE products SET quantity = ?, last_sold_at = ? WHERE id = ? AND tenant_id = ?').run(
      newQty,
      nowIso,
      ri.prod.id,
      tid
    );

    if (newQty <= ri.prod.min_stock) {
      db.prepare(
        `INSERT INTO notifications (tenant_id, title, message, type) VALUES (?, ?, ?, 'warning')`
      ).run(
        tid,
        'تنبيه نفاد المخزون',
        `المادة "${ri.prod.name}" وصلت إلى ${newQty} ${ri.prod.unit}`
      );
    }
  }

  if (isInstallment && remaining > 0) {
    const count = Math.max(1, Number(installment_count || 3));
    const interval = Math.max(1, Number(interval_days || 30));
    const planInfo = db
      .prepare(
        `INSERT INTO installment_plans (tenant_id, sale_id, customer_id, total_amount, down_payment, remaining_amount, installment_count, interval_days, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active')`
      )
      .run(tid, saleId, Number(customer_id), totalAmount, paid, remaining, count, interval);

    const planId = planInfo.lastInsertRowid as number;
    const perInstallment = Math.floor(remaining / count);
    let remainder = remaining - perInstallment * count;

    const insertSched = db.prepare(
      `INSERT INTO installment_schedules (tenant_id, plan_id, customer_id, due_date, amount, paid_amount, status)
       VALUES (?, ?, ?, ?, ?, 0, 'pending')`
    );

    for (let i = 1; i <= count; i++) {
      const due = new Date(Date.now() + i * interval * 86400000).toISOString().slice(0, 10);
      const amt = perInstallment + (i === count ? remainder : 0);
      insertSched.run(tid, planId, Number(customer_id), due, amt);
    }
  }

  // Update open shift cash
  if (paid > 0) {
    db.prepare(
      `UPDATE shifts
       SET cash_sales = cash_sales + ?, expected_cash = expected_cash + ?
       WHERE tenant_id = ? AND status = 'open'`
    ).run(paid, paid, tid);
  }

  const customer = customer_id
    ? db.prepare('SELECT id, name, phone FROM customers WHERE id = ? AND tenant_id = ?').get(Number(customer_id), tid)
    : buyer_name
    ? { name: String(buyer_name), phone: String(buyer_phone || '') }
    : null;

  return {
    sale: {
      id: saleId,
      receipt_no: receiptNo,
      payment_type: isInstallment ? 'installment' : 'cash',
      total_amount: totalAmount,
      paid_amount: paid,
      remaining_amount: remaining,
      discount: Number(discount || 0),
      cashier_name: user.name,
      created_at: nowIso,
      warranty_period: String(warranty_period || ''),
      customer,
      items: resolvedItems.map((r) => ({
        product_name: r.prod.name,
        qty: r.qty,
        unit_price: r.unitPrice,
        line_total: r.lineTotal,
      })),
    },
  };
}

router.post('/sales', (req: AuthedRequest, res) => {
  try {
    const result = createSaleInternal(req.user!.tenant_id!, req.user!, req.body);
    res.status(201).json(result);
  } catch (err: any) {
    res.status(400).json({ error: err.message || 'تعذر إتمام عملية البيع' });
  }
});

router.post('/sync', (req: AuthedRequest, res) => {
  const { queue } = req.body || {};
  if (!Array.isArray(queue)) {
    return res.status(400).json({ error: 'بيانات المزامنة غير صالحة' });
  }
  const synced: string[] = [];
  const errors: { client_offline_id: string; error: string }[] = [];

  for (const item of queue) {
    try {
      createSaleInternal(req.user!.tenant_id!, req.user!, item);
      if (item.client_offline_id) synced.push(item.client_offline_id);
    } catch (err: any) {
      errors.push({
        client_offline_id: item.client_offline_id || 'unknown',
        error: err.message,
      });
    }
  }
  res.json({ synced, errors });
});

export default router;
