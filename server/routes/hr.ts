import { Router } from 'express';
import { db } from '../db.ts';
import { requireAuth, requireManager, requireTenant, type AuthedRequest } from '../auth.ts';

const router = Router();
router.use(requireAuth, requireTenant);

router.get('/', (req: AuthedRequest, res) => {
  const tid = req.user!.tenant_id!;
  const employees = db
    .prepare('SELECT * FROM employees WHERE tenant_id = ? ORDER BY id DESC')
    .all(tid);
  const attendance = db
    .prepare(
      `SELECT a.*, e.name as employee_name
       FROM attendance a JOIN employees e ON e.id = a.employee_id
       WHERE a.tenant_id = ? ORDER BY a.id DESC LIMIT 60`
    )
    .all(tid);
  const expenses = db
    .prepare('SELECT * FROM expenses WHERE tenant_id = ? ORDER BY id DESC LIMIT 60')
    .all(tid);
  const shifts = db
    .prepare('SELECT * FROM shifts WHERE tenant_id = ? ORDER BY id DESC LIMIT 20')
    .all(tid);

  res.json({ employees, attendance, expenses, shifts });
});

router.post('/expenses', (req: AuthedRequest, res) => {
  const tid = req.user!.tenant_id!;
  const { title, category, amount, receipt_image, notes } = req.body || {};
  if (!title || !amount) {
    return res.status(400).json({ error: 'يرجى إدخال عنوان المصروف والمبلغ' });
  }
  const amt = Number(amount);
  const prefix = category === 'مشتريات' ? 'PUR' : category === 'رواتب' ? 'SAL' : 'EXP';
  const voucherNo = `${prefix}-${Date.now().toString().slice(-6)}`;
  const nowIso = new Date().toISOString();

  const info = db
    .prepare(
      `INSERT INTO expenses (tenant_id, voucher_no, title, category, amount, receipt_image, notes, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(tid, voucherNo, title, category || 'نثرية', amt, receipt_image || '', notes || '', req.user!.name, nowIso);

  db.prepare(
    `UPDATE shifts
     SET expenses_total = expenses_total + ?, expected_cash = expected_cash - ?
     WHERE tenant_id = ? AND status = 'open'`
  ).run(amt, amt, tid);

  res.status(201).json({
    id: info.lastInsertRowid,
    voucher: {
      receipt_no: voucherNo,
      payment_type: category === 'مشتريات' ? 'purchase_voucher' : category === 'رواتب' ? 'salary_voucher' : 'expense_voucher',
      total_amount: amt,
      paid_amount: amt,
      remaining_amount: 0,
      cashier_name: req.user!.name,
      created_at: nowIso,
      customer: { name: title, phone: notes || category },
      items: [{ product_name: `${category || 'مصروف'}: ${title}`, qty: 1, unit_price: amt, line_total: amt }],
    },
  });
});

router.post('/employees/:id/pay-salary', (req: AuthedRequest, res) => {
  const tid = req.user!.tenant_id!;
  const emp = db
    .prepare('SELECT * FROM employees WHERE id = ? AND tenant_id = ?')
    .get(Number(req.params.id), tid) as any;
  if (!emp) return res.status(404).json({ error: 'الموظف غير موجود' });

  const amt = Number(req.body?.amount ?? emp.base_salary);
  const notes = String(req.body?.notes || 'راتب شهري');
  const voucherNo = `SAL-${Date.now().toString().slice(-6)}`;
  const nowIso = new Date().toISOString();

  db.prepare(
    `INSERT INTO expenses (tenant_id, voucher_no, title, category, amount, notes, created_by, created_at)
     VALUES (?, ?, ?, 'رواتب', ?, ?, ?, ?)`
  ).run(tid, voucherNo, `صرف راتب: ${emp.name}`, amt, notes, req.user!.name, nowIso);

  db.prepare(
    `UPDATE shifts
     SET expenses_total = expenses_total + ?, expected_cash = expected_cash - ?
     WHERE tenant_id = ? AND status = 'open'`
  ).run(amt, amt, tid);

  res.status(201).json({
    voucher: {
      receipt_no: voucherNo,
      payment_type: 'salary_voucher',
      total_amount: amt,
      paid_amount: amt,
      remaining_amount: 0,
      cashier_name: req.user!.name,
      created_at: nowIso,
      customer: { name: emp.name, phone: emp.phone || emp.position },
      items: [{ product_name: `صرف راتب (${emp.position}) — ${notes}`, qty: 1, unit_price: amt, line_total: amt }],
    },
  });
});

router.post('/employees', requireManager, (req: AuthedRequest, res) => {
  const tid = req.user!.tenant_id!;
  const { name, phone, position, base_salary } = req.body || {};
  if (!name) return res.status(400).json({ error: 'يرجى إدخال اسم الموظف' });

  const info = db
    .prepare(
      `INSERT INTO employees (tenant_id, name, phone, position, base_salary)
       VALUES (?, ?, ?, ?, ?)`
    )
    .run(tid, name, phone || '', position || 'موظف مبيعات', Number(base_salary || 0));
  res.status(201).json({ id: info.lastInsertRowid });
});

router.delete('/employees/:id', requireManager, (req: AuthedRequest, res) => {
  db.prepare('DELETE FROM employees WHERE id = ? AND tenant_id = ?').run(
    Number(req.params.id),
    req.user!.tenant_id!
  );
  res.json({ ok: true });
});

router.post('/attendance', (req: AuthedRequest, res) => {
  const tid = req.user!.tenant_id!;
  const { employee_id, date, status, notes } = req.body || {};
  if (!employee_id || !date) {
    return res.status(400).json({ error: 'يرجى تحديد الموظف والتاريخ' });
  }
  const info = db
    .prepare(
      `INSERT INTO attendance (tenant_id, employee_id, date, status, notes)
       VALUES (?, ?, ?, ?, ?)`
    )
    .run(tid, Number(employee_id), date, status || 'present', notes || '');
  res.status(201).json({ id: info.lastInsertRowid });
});

router.post('/shifts/open', (req: AuthedRequest, res) => {
  const tid = req.user!.tenant_id!;
  const existing = db
    .prepare(`SELECT id FROM shifts WHERE tenant_id = ? AND status = 'open'`)
    .get(tid) as { id: number } | undefined;

  if (existing) {
    if (req.user!.role === 'manager' && req.body?.force_new) {
      db.prepare(
        `UPDATE shifts SET status = 'closed', closed_at = datetime('now'), actual_cash = expected_cash, variance = 0
         WHERE id = ? AND tenant_id = ?`
      ).run(existing.id, tid);
    } else {
      return res.status(400).json({ error: 'توجد وردية مفتوحة حالياً، يرجى إغلاقها أولاً' });
    }
  }
  const opening = Number(req.body?.opening_cash || 0);
  const info = db
    .prepare(
      `INSERT INTO shifts (tenant_id, cashier_id, cashier_name, opening_cash, expected_cash, status)
       VALUES (?, ?, ?, ?, ?, 'open')`
    )
    .run(tid, req.user!.id, req.user!.name, opening, opening);
  res.status(201).json({ id: info.lastInsertRowid });
});

router.put('/shifts/:id', requireManager, (req: AuthedRequest, res) => {
  const tid = req.user!.tenant_id!;
  const shiftId = Number(req.params.id);
  const existing = db
    .prepare('SELECT * FROM shifts WHERE id = ? AND tenant_id = ?')
    .get(shiftId, tid) as any;

  if (!existing) return res.status(404).json({ error: 'الوردية غير موجودة' });

  const opening_cash = Number(req.body?.opening_cash ?? existing.opening_cash);
  const cash_sales = Number(req.body?.cash_sales ?? existing.cash_sales);
  const installment_collections = Number(
    req.body?.installment_collections ?? existing.installment_collections
  );
  const expenses_total = Number(req.body?.expenses_total ?? existing.expenses_total);
  const expected_cash = opening_cash + cash_sales + installment_collections - expenses_total;
  const status = req.body?.status === 'open' ? 'open' : req.body?.status === 'closed' ? 'closed' : existing.status;
  const actual_cash =
    req.body?.actual_cash !== undefined && req.body?.actual_cash !== null
      ? Number(req.body.actual_cash)
      : existing.actual_cash;
  const variance = actual_cash !== null && actual_cash !== undefined ? actual_cash - expected_cash : null;

  db.prepare(
    `UPDATE shifts
     SET opening_cash = ?, cash_sales = ?, installment_collections = ?, expenses_total = ?,
         expected_cash = ?, actual_cash = ?, variance = ?, status = ?
     WHERE id = ? AND tenant_id = ?`
  ).run(
    opening_cash,
    cash_sales,
    installment_collections,
    expenses_total,
    expected_cash,
    actual_cash,
    variance,
    status,
    shiftId,
    tid
  );

  res.json({ ok: true });
});

router.post('/shifts/close', (req: AuthedRequest, res) => {
  const tid = req.user!.tenant_id!;
  const openShift = db
    .prepare(`SELECT * FROM shifts WHERE tenant_id = ? AND status = 'open' ORDER BY id DESC LIMIT 1`)
    .get(tid) as any;

  if (!openShift) return res.status(404).json({ error: 'لا توجد وردية مفتوحة' });

  const actual = Number(req.body?.actual_cash ?? openShift.expected_cash);
  const variance = actual - Number(openShift.expected_cash);

  db.prepare(
    `UPDATE shifts SET actual_cash = ?, variance = ?, closed_at = datetime('now'), status = 'closed'
     WHERE id = ? AND tenant_id = ?`
  ).run(actual, variance, openShift.id, tid);

  const closed = db.prepare('SELECT * FROM shifts WHERE id = ?').get(openShift.id);
  res.json({ z_report: closed });
});

export default router;
