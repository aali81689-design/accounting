import { Router } from 'express';
import { queryAll, queryOne, withTransaction } from '../db.ts';
import { asyncHandler, requireAuth, requireTenant, type AuthedRequest } from '../auth.ts';

const router = Router();
router.use(requireAuth, requireTenant);

router.get(
  '/bootstrap',
  asyncHandler(async (req: AuthedRequest, res) => {
    const tid = req.user!.tenant_id!;
    const products = await queryAll('SELECT * FROM products WHERE tenant_id = $1 ORDER BY name ASC', [
      tid,
    ]);
    const customers = await queryAll(
      `SELECT c.*,
        COALESCE((SELECT SUM(remaining_amount) FROM installment_plans ip WHERE ip.customer_id = c.id AND ip.tenant_id = $1 AND ip.status != 'paid'), 0) as current_debt
       FROM customers c WHERE c.tenant_id = $2 ORDER BY c.name ASC`,
      [tid, tid]
    );
    const openShift = await queryOne(
      `SELECT * FROM shifts WHERE tenant_id = $1 AND status = 'open' ORDER BY id DESC LIMIT 1`,
      [tid]
    );
    const recentSales = await queryAll(
      `SELECT s.*, c.name as customer_name
       FROM sales s LEFT JOIN customers c ON c.id = s.customer_id
       WHERE s.tenant_id = $1 ORDER BY s.id DESC LIMIT 15`,
      [tid]
    );

    const activePlansRaw = await queryAll(
      `SELECT ip.*, c.name as customer_name, c.phone as customer_phone, s.receipt_no
       FROM installment_plans ip
       JOIN customers c ON c.id = ip.customer_id
       LEFT JOIN sales s ON s.id = ip.sale_id
       WHERE ip.tenant_id = $1 AND ip.status != 'paid' AND ip.remaining_amount > 0
       ORDER BY ip.id DESC`,
      [tid]
    );

    const activePlans = activePlansRaw.map((p: any) => ({
      ...p,
      monthly_amount: Math.round(
        (Number(p.total_amount) - Number(p.down_payment)) / Math.max(1, Number(p.installment_count))
      ),
    }));

    res.json({ products, customers, openShift, recentSales, activePlans });
  })
);

router.get(
  '/sales/:id/receipt',
  asyncHandler(async (req: AuthedRequest, res) => {
    const tid = req.user!.tenant_id!;
    const sale = await queryOne(
      `SELECT s.*, c.name as cust_name, c.phone as cust_phone
       FROM sales s LEFT JOIN customers c ON c.id = s.customer_id
       WHERE s.id = $1 AND s.tenant_id = $2`,
      [Number(req.params.id), tid]
    );

    if (!sale) return res.status(404).json({ error: 'الفاتورة غير موجودة' });
    const items = await queryAll(
      'SELECT product_name, qty, unit_price, line_total FROM sale_items WHERE sale_id = $1 AND tenant_id = $2',
      [sale.id, tid]
    );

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
  })
);

async function createSaleInternal(tid: number, user: { id: number; name: string }, body: any) {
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

  return withTransaction(async (client) => {
    if (client_offline_id) {
      const existingRes = await client.query(
        'SELECT * FROM sales WHERE tenant_id = $1 AND client_offline_id = $2',
        [tid, client_offline_id]
      );
      if (existingRes.rows[0]) {
        return { already_synced: true, sale: existingRes.rows[0] };
      }
    }

    if (!Array.isArray(items) || items.length === 0) {
      throw new Error('السلة فارغة، يرجى إضافة مواد للبيع');
    }

    const isInstallment = payment_type === 'installment';
    let subtotal = 0;
    const resolvedItems: any[] = [];
    for (const item of items) {
      const prodRes = await client.query(
        'SELECT * FROM products WHERE id = $1 AND tenant_id = $2',
        [Number(item.product_id), tid]
      );
      const prod = prodRes.rows[0];
      if (!prod) throw new Error(`المادة غير موجودة: ${item.product_name || item.product_id}`);
      const qty = Math.max(1, Math.floor(Number(item.qty || 1)));
      const defaultPrice = isInstallment
        ? Number(prod.installment_price || prod.sell_price)
        : Number(prod.sell_price);
      const unitPrice = Math.max(0, Number(item.unit_price ?? defaultPrice));
      const lineTotal = qty * unitPrice;
      subtotal += lineTotal;
      resolvedItems.push({ prod, qty, unitPrice, lineTotal });
    }

    const safeDiscount = Math.max(0, Number(discount || 0));
    const totalAmount = Math.max(0, subtotal - safeDiscount);
    const paid = isInstallment
      ? Math.min(totalAmount, Math.max(0, Number(paid_amount || 0)))
      : totalAmount;
    const remaining = Math.max(0, totalAmount - paid);

    if (isInstallment) {
      if (!customer_id) throw new Error('يرجى اختيار العميل للبيع بالأقساط');
      const custRes = await client.query(
        'SELECT * FROM customers WHERE id = $1 AND tenant_id = $2',
        [Number(customer_id), tid]
      );
      const cust = custRes.rows[0];
      if (!cust) throw new Error('العميل غير موجود');

      const debtRes = await client.query(
        `SELECT COALESCE(SUM(remaining_amount), 0) as debt FROM installment_plans
         WHERE tenant_id = $1 AND customer_id = $2 AND status != 'paid'`,
        [tid, cust.id]
      );
      const debt = Number(debtRes.rows[0]?.debt || 0);

      if (debt + remaining > cust.credit_limit) {
        throw new Error(
          `تجاوز السقف الائتماني للعميل (${Number(cust.credit_limit).toLocaleString()} د.ع)`
        );
      }
    }

    const receiptNo = `INV-${Date.now().toString().slice(-6)}`;
    const saleRes = await client.query(
      `INSERT INTO sales (tenant_id, client_offline_id, receipt_no, customer_id, cashier_id, cashier_name, payment_type, buyer_name, buyer_phone, warranty_period, total_amount, paid_amount, remaining_amount, discount, notes)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15) RETURNING id`,
      [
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
        safeDiscount,
        notes || '',
      ]
    );

    const saleId = Number(saleRes.rows[0].id);
    const nowIso = new Date().toISOString();

    for (const ri of resolvedItems) {
      await client.query(
        `INSERT INTO sale_items (tenant_id, sale_id, product_id, product_name, barcode, qty, unit_price, buy_price, line_total)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [
          tid,
          saleId,
          ri.prod.id,
          ri.prod.name,
          ri.prod.barcode,
          ri.qty,
          ri.unitPrice,
          ri.prod.buy_price,
          ri.lineTotal,
        ]
      );

      const newQty = Math.max(0, ri.prod.quantity - ri.qty);
      await client.query(
        'UPDATE products SET quantity = $1, last_sold_at = $2 WHERE id = $3 AND tenant_id = $4',
        [newQty, nowIso, ri.prod.id, tid]
      );

      if (newQty <= ri.prod.min_stock) {
        await client.query(
          `INSERT INTO notifications (tenant_id, title, message, type) VALUES ($1, $2, $3, 'warning')`,
          [
            tid,
            'تنبيه نفاد المخزون',
            `المادة "${ri.prod.name}" وصلت إلى ${newQty} ${ri.prod.unit}`,
          ]
        );
      }
    }

    if (isInstallment && remaining > 0) {
      const count = Math.max(1, Number(installment_count || 3));
      const interval = Math.max(1, Number(interval_days || 30));
      const planRes = await client.query(
        `INSERT INTO installment_plans (tenant_id, sale_id, customer_id, total_amount, down_payment, remaining_amount, installment_count, interval_days, status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'active') RETURNING id`,
        [tid, saleId, Number(customer_id), totalAmount, paid, remaining, count, interval]
      );

      const planId = Number(planRes.rows[0].id);
      const perInstallment = Math.floor(remaining / count);
      const remainder = remaining - perInstallment * count;

      for (let i = 1; i <= count; i++) {
        const due = new Date(Date.now() + i * interval * 86400000).toISOString().slice(0, 10);
        const amt = perInstallment + (i === count ? remainder : 0);
        await client.query(
          `INSERT INTO installment_schedules (tenant_id, plan_id, customer_id, due_date, amount, paid_amount, status)
           VALUES ($1, $2, $3, $4, $5, 0, 'pending')`,
          [tid, planId, Number(customer_id), due, amt]
        );
      }
    }

    if (paid > 0) {
      await client.query(
        `UPDATE shifts
         SET cash_sales = cash_sales + $1, expected_cash = expected_cash + $2
         WHERE tenant_id = $3 AND status = 'open'`,
        [paid, paid, tid]
      );
    }

    let customer = null;
    if (customer_id) {
      const cRes = await client.query(
        'SELECT id, name, phone FROM customers WHERE id = $1 AND tenant_id = $2',
        [Number(customer_id), tid]
      );
      customer = cRes.rows[0] || null;
    } else if (buyer_name) {
      customer = { name: String(buyer_name), phone: String(buyer_phone || '') };
    }

    return {
      sale: {
        id: saleId,
        receipt_no: receiptNo,
        payment_type: isInstallment ? 'installment' : 'cash',
        total_amount: totalAmount,
        paid_amount: paid,
        remaining_amount: remaining,
        discount: safeDiscount,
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
  });
}

router.post(
  '/sales',
  asyncHandler(async (req: AuthedRequest, res) => {
    try {
      const result = await createSaleInternal(req.user!.tenant_id!, req.user!, req.body);
      res.status(201).json(result);
    } catch (err: any) {
      res.status(400).json({ error: err.message || 'تعذر إتمام عملية البيع' });
    }
  })
);

router.post(
  '/sync',
  asyncHandler(async (req: AuthedRequest, res) => {
    const { queue } = req.body || {};
    if (!Array.isArray(queue)) {
      return res.status(400).json({ error: 'بيانات المزامنة غير صالحة' });
    }
    const synced: string[] = [];
    const errors: { client_offline_id: string; error: string }[] = [];

    for (const item of queue) {
      try {
        await createSaleInternal(req.user!.tenant_id!, req.user!, item);
        if (item.client_offline_id) synced.push(item.client_offline_id);
      } catch (err: any) {
        errors.push({
          client_offline_id: item.client_offline_id || 'unknown',
          error: err.message,
        });
      }
    }
    res.json({ synced, errors });
  })
);

export default router;
