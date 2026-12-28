import { Router } from 'express';
import { db } from '../db.ts';
import { requireAuth, requireManager, requireTenant, type AuthedRequest } from '../auth.ts';

const router = Router();
router.use(requireAuth, requireTenant);

router.get('/', (req: AuthedRequest, res) => {
  const tid = req.user!.tenant_id!;
  const rows = db
    .prepare('SELECT * FROM products WHERE tenant_id = ? ORDER BY id DESC')
    .all(tid) as any[];

  const stagnantCutoff = new Date(Date.now() - 30 * 86400000).toISOString();
  const enriched = rows.map((p) => {
    const is_low_stock = p.quantity <= p.min_stock;
    const is_stagnant = !p.last_sold_at || p.last_sold_at < stagnantCutoff;
    const suggested_reorder_qty = is_low_stock
      ? Math.max(p.reorder_qty || 10, p.min_stock * 3 - p.quantity)
      : 0;
    return {
      ...p,
      is_low_stock,
      is_stagnant,
      suggested_reorder_qty,
    };
  });

  res.json(enriched);
});

router.post('/', (req: AuthedRequest, res) => {
  const tid = req.user!.tenant_id!;
  const {
    barcode,
    name,
    category,
    unit,
    buy_price,
    sell_price,
    installment_price,
    quantity,
    min_stock,
    reorder_qty,
  } = req.body || {};

  if (!barcode || !name) {
    return res.status(400).json({ error: 'يرجى إدخال الباركود واسم المادة' });
  }

  const cashPrice = Number(sell_price || 0);
  const instPrice = Number(installment_price || cashPrice);

  try {
    const info = db
      .prepare(
        `INSERT INTO products (tenant_id, barcode, name, category, unit, buy_price, sell_price, installment_price, quantity, min_stock, reorder_qty)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        tid,
        String(barcode).trim(),
        String(name).trim(),
        category || 'عام',
        unit || 'قطعة',
        Number(buy_price || 0),
        cashPrice,
        instPrice,
        Number(quantity || 0),
        Number(min_stock || 5),
        Number(reorder_qty || 15)
      );
    res.status(201).json({ id: info.lastInsertRowid });
  } catch {
    res.status(400).json({ error: 'رمز الباركود مسجل مسبقاً في هذا المتجر' });
  }
});

router.put('/:id', (req: AuthedRequest, res) => {
  const tid = req.user!.tenant_id!;
  const id = Number(req.params.id);
  const {
    barcode,
    name,
    category,
    unit,
    buy_price,
    sell_price,
    installment_price,
    quantity,
    min_stock,
    reorder_qty,
  } = req.body || {};

  const cashPrice = Number(sell_price || 0);
  const instPrice = Number(installment_price || cashPrice);

  db.prepare(
    `UPDATE products
     SET barcode = ?, name = ?, category = ?, unit = ?, buy_price = ?, sell_price = ?, installment_price = ?, quantity = ?, min_stock = ?, reorder_qty = ?
     WHERE id = ? AND tenant_id = ?`
  ).run(
    String(barcode).trim(),
    String(name).trim(),
    category || 'عام',
    unit || 'قطعة',
    Number(buy_price || 0),
    cashPrice,
    instPrice,
    Number(quantity || 0),
    Number(min_stock || 5),
    Number(reorder_qty || 15),
    id,
    tid
  );
  res.json({ ok: true });
});

router.delete('/:id', requireManager, (req: AuthedRequest, res) => {
  db.prepare('DELETE FROM products WHERE id = ? AND tenant_id = ?').run(
    Number(req.params.id),
    req.user!.tenant_id!
  );
  res.json({ ok: true });
});

export default router;
