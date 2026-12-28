import { Router } from 'express';
import { db } from '../db.ts';
import { requireAuth, requireManager, requireTenant, type AuthedRequest } from '../auth.ts';

const router = Router();
router.use(requireAuth, requireTenant);

router.get('/', (req: AuthedRequest, res) => {
  const tid = req.user!.tenant_id!;
  const today = new Date().toISOString().slice(0, 10);

  // Mark overdue schedules
  db.prepare(
    `UPDATE installment_schedules SET status = 'overdue'
     WHERE tenant_id = ? AND status = 'pending' AND due_date < ?`
  ).run(tid, today);

  const customers = db
    .prepare(
      `SELECT c.*,
        COALESCE((SELECT SUM(remaining_amount) FROM installment_plans ip WHERE ip.customer_id = c.id AND ip.tenant_id = ? AND ip.status != 'paid'), 0) as current_debt
       FROM customers c WHERE c.tenant_id = ? ORDER BY c.id DESC`
    )
    .all(tid, tid);

  const plans = db
    .prepare(
      `SELECT ip.*, c.name as customer_name, c.phone as customer_phone, s.receipt_no
       FROM installment_plans ip
       JOIN customers c ON c.id = ip.customer_id
       LEFT JOIN sales s ON s.id = ip.sale_id
       WHERE ip.tenant_id = ?
       ORDER BY ip.id DESC`
    )
    .all(tid);

  const schedules = db
    .prepare(
      `SELECT sc.*, c.name as customer_name, c.phone as customer_phone
       FROM installment_schedules sc
       JOIN customers c ON c.id = sc.customer_id
       WHERE sc.tenant_id = ?
       ORDER BY sc.due_date ASC`
    )
    .all(tid) as any[];

  // Debt Aging buckets (0-30, 31-60, 61-90, 90+)
  const nowMs = Date.now();
  const aging = {
    days_0_30: 0,
    days_31_60: 0,
    days_61_90: 0,
    days_90_plus: 0,
  };

  for (const sc of schedules) {
    if (sc.status === 'paid') continue;
    const rem = Math.max(0, Number(sc.amount) - Number(sc.paid_amount));
    const diffDays = Math.floor((nowMs - new Date(sc.due_date).getTime()) / 86400000);
    if (diffDays <= 30) aging.days_0_30 += rem;
    else if (diffDays <= 60) aging.days_31_60 += rem;
    else if (diffDays <= 90) aging.days_61_90 += rem;
    else aging.days_90_plus += rem;
  }

  const payments = db
    .prepare(
      `SELECT ipay.*, c.name as customer_name, c.phone as customer_phone
       FROM installment_payments ipay
       JOIN customers c ON c.id = ipay.customer_id
       WHERE ipay.tenant_id = ?
       ORDER BY ipay.id DESC LIMIT 60`
    )
    .all(tid);

  const summary = {
    total_amount: (plans as any[]).reduce((s, p) => s + Number(p.total_amount || 0), 0),
    collected_amount: (plans as any[]).reduce(
      (s, p) => s + (Number(p.total_amount || 0) - Number(p.remaining_amount || 0)),
      0
    ),
    remaining_amount: (plans as any[]).reduce((s, p) => s + Number(p.remaining_amount || 0), 0),
    overdue_amount: schedules
      .filter((sc) => sc.status === 'overdue')
      .reduce((s, sc) => s + Math.max(0, Number(sc.amount) - Number(sc.paid_amount)), 0),
    due_pending_amount: schedules
      .filter((sc) => sc.status === 'pending')
      .reduce((s, sc) => s + Math.max(0, Number(sc.amount) - Number(sc.paid_amount)), 0),
  };

  res.json({ customers, plans, schedules, payments, aging, summary });
});

router.post('/customers', (req: AuthedRequest, res) => {
  const tid = req.user!.tenant_id!;
  const {
    id,
    name,
    phone,
    address,
    id_number,
    doc_notes,
    guarantor_name,
    guarantor_phone,
    guarantor_id_number,
    guarantor_doc_notes,
    credit_limit,
  } = req.body || {};

  if (!name || !phone) {
    return res.status(400).json({ error: 'يرجى إدخال اسم العميل ورقم الهاتف' });
  }

  if (id) {
    db.prepare(
      `UPDATE customers
       SET name=?, phone=?, address=?, id_number=?, doc_notes=?, guarantor_name=?, guarantor_phone=?, guarantor_id_number=?, guarantor_doc_notes=?, credit_limit=?
       WHERE id=? AND tenant_id=?`
    ).run(
      name,
      phone,
      address || '',
      id_number || '',
      doc_notes || '',
      guarantor_name || '',
      guarantor_phone || '',
      guarantor_id_number || '',
      guarantor_doc_notes || '',
      Number(credit_limit || 2000000),
      Number(id),
      tid
    );
    return res.json({ id: Number(id) });
  }

  const info = db
    .prepare(
      `INSERT INTO customers (tenant_id, name, phone, address, id_number, doc_notes, guarantor_name, guarantor_phone, guarantor_id_number, guarantor_doc_notes, credit_limit)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      tid,
      name,
      phone,
      address || '',
      id_number || '',
      doc_notes || '',
      guarantor_name || '',
      guarantor_phone || '',
      guarantor_id_number || '',
      guarantor_doc_notes || '',
      Number(credit_limit || 2000000)
    );
  res.status(201).json({ id: info.lastInsertRowid });
});

router.post('/plans/:planId/pay-receipt', (req: AuthedRequest, res) => {
  const tid = req.user!.tenant_id!;
  const planId = Number(req.params.planId);
  const { amount, notes = '' } = req.body || {};

  const plan = db
    .prepare('SELECT * FROM installment_plans WHERE id = ? AND tenant_id = ?')
    .get(planId, tid) as any;

  if (!plan) return res.status(404).json({ error: 'خطة الأقساط غير موجودة' });
  if (plan.status === 'paid' || Number(plan.remaining_amount) <= 0) {
    return res.status(400).json({ error: 'هذه الخطة مسددة بالكامل مسبقاً' });
  }

  const payAmt = Math.min(Number(plan.remaining_amount), Math.max(1, Number(amount || 0)));
  if (!payAmt || payAmt <= 0) {
    return res.status(400).json({ error: 'يرجى إدخال مبلغ صحيح أكبر من صفر' });
  }

  const receiptNo = `REC-${Date.now().toString().slice(-6)}`;
  const nowIso = new Date().toISOString();

  // Allocate payment across unpaid schedules in chronological order
  const unpaidSchedules = db
    .prepare(
      `SELECT * FROM installment_schedules
       WHERE plan_id = ? AND tenant_id = ? AND status != 'paid'
       ORDER BY due_date ASC, id ASC`
    )
    .all(planId, tid) as any[];

  let remainingToAllocate = payAmt;
  for (const sc of unpaidSchedules) {
    if (remainingToAllocate <= 0) break;
    const scDue = Math.max(0, Number(sc.amount) - Number(sc.paid_amount));
    if (scDue <= 0) continue;
    const applied = Math.min(scDue, remainingToAllocate);
    const newScPaid = Number(sc.paid_amount) + applied;
    const newScStatus = newScPaid >= Number(sc.amount) ? 'paid' : sc.status;

    db.prepare(
      `UPDATE installment_schedules
       SET paid_amount = ?, status = ?, paid_at = ?, receipt_no = ?
       WHERE id = ? AND tenant_id = ?`
    ).run(
      newScPaid,
      newScStatus,
      newScStatus === 'paid' ? nowIso : sc.paid_at,
      receiptNo,
      sc.id,
      tid
    );
    remainingToAllocate -= applied;
  }

  const newPlanRemaining = Math.max(0, Number(plan.remaining_amount) - payAmt);
  const newPlanStatus = newPlanRemaining <= 0 ? 'paid' : 'active';
  db.prepare(
    'UPDATE installment_plans SET remaining_amount = ?, status = ? WHERE id = ? AND tenant_id = ?'
  ).run(newPlanRemaining, newPlanStatus, planId, tid);

  db.prepare(
    `INSERT INTO installment_payments (tenant_id, plan_id, customer_id, receipt_no, amount, remaining_after, cashier_name, notes, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    tid,
    planId,
    plan.customer_id,
    receiptNo,
    payAmt,
    newPlanRemaining,
    req.user!.name,
    String(notes || ''),
    nowIso
  );

  // Update open shift collections
  db.prepare(
    `UPDATE shifts
     SET installment_collections = installment_collections + ?, expected_cash = expected_cash + ?
     WHERE tenant_id = ? AND status = 'open'`
  ).run(payAmt, payAmt, tid);

  const customer = db
    .prepare('SELECT id, name, phone FROM customers WHERE id = ? AND tenant_id = ?')
    .get(plan.customer_id, tid);

  res.status(201).json({
    receipt: {
      receipt_no: receiptNo,
      payment_type: 'installment_payment',
      customer,
      total_amount: Number(plan.total_amount),
      paid_amount: payAmt,
      remaining_amount: newPlanRemaining,
      cashier_name: req.user!.name,
      created_at: nowIso,
      items: [
        {
          product_name: notes
            ? `دفعة تسديد أقساط (${notes})`
            : `دفعة تسديد أقساط — خطة #${plan.id}`,
          qty: 1,
          unit_price: payAmt,
          line_total: payAmt,
        },
      ],
    },
  });
});

router.post('/pay/:scheduleId', (req: AuthedRequest, res) => {
  const tid = req.user!.tenant_id!;
  const scheduleId = Number(req.params.scheduleId);
  const { amount } = req.body || {};

  const sched = db
    .prepare('SELECT * FROM installment_schedules WHERE id = ? AND tenant_id = ?')
    .get(scheduleId, tid) as any;

  if (!sched) return res.status(404).json({ error: 'القسط غير موجود' });
  if (sched.status === 'paid') return res.status(400).json({ error: 'هذا القسط مسدد بالكامل' });

  const due = Number(sched.amount) - Number(sched.paid_amount);
  const payAmt = Math.min(due, Math.max(1, Number(amount || due)));
  const newPaid = Number(sched.paid_amount) + payAmt;
  const newStatus = newPaid >= Number(sched.amount) ? 'paid' : sched.status;
  const receiptNo = `REC-${Date.now().toString().slice(-6)}`;
  const nowIso = new Date().toISOString();

  db.prepare(
    `UPDATE installment_schedules SET paid_amount = ?, status = ?, paid_at = ?, receipt_no = ? WHERE id = ? AND tenant_id = ?`
  ).run(newPaid, newStatus, nowIso, receiptNo, scheduleId, tid);

  const plan = db
    .prepare('SELECT * FROM installment_plans WHERE id = ? AND tenant_id = ?')
    .get(sched.plan_id, tid) as any;

  const newPlanRemaining = Math.max(0, Number(plan.remaining_amount) - payAmt);
  const planStatus = newPlanRemaining <= 0 ? 'paid' : 'active';
  db.prepare('UPDATE installment_plans SET remaining_amount = ?, status = ? WHERE id = ? AND tenant_id = ?').run(
    newPlanRemaining,
    planStatus,
    plan.id,
    tid
  );

  // Update open shift collections
  db.prepare(
    `UPDATE shifts
     SET installment_collections = installment_collections + ?, expected_cash = expected_cash + ?
     WHERE tenant_id = ? AND status = 'open'`
  ).run(payAmt, payAmt, tid);

  const customer = db
    .prepare('SELECT id, name, phone FROM customers WHERE id = ? AND tenant_id = ?')
    .get(sched.customer_id, tid);

  res.json({
    receipt: {
      receipt_no: receiptNo,
      payment_type: 'installment_payment',
      customer,
      total_amount: Number(sched.amount),
      paid_amount: payAmt,
      remaining_amount: newPlanRemaining,
      cashier_name: req.user!.name,
      created_at: nowIso,
      items: [
        {
          product_name: `تسديد قسط رقم #${sched.id} (استحقاق ${sched.due_date})`,
          qty: 1,
          unit_price: payAmt,
          line_total: payAmt,
        },
      ],
    },
  });
});

router.get('/payments/:id/receipt', (req: AuthedRequest, res) => {
  const tid = req.user!.tenant_id!;
  const pay = db
    .prepare(
      `SELECT ip.*, c.name as customer_name, c.phone as customer_phone, p.total_amount as plan_total
       FROM installment_payments ip
       JOIN customers c ON c.id = ip.customer_id
       JOIN installment_plans p ON p.id = ip.plan_id
       WHERE ip.id = ? AND ip.tenant_id = ?`
    )
    .get(Number(req.params.id), tid) as any;

  if (!pay) return res.status(404).json({ error: 'الوصل غير موجود' });

  res.json({
    receipt: {
      receipt_no: pay.receipt_no,
      payment_type: 'installment_payment',
      customer: { id: pay.customer_id, name: pay.customer_name, phone: pay.customer_phone },
      total_amount: Number(pay.plan_total),
      paid_amount: Number(pay.amount),
      remaining_amount: Number(pay.remaining_after),
      cashier_name: pay.cashier_name,
      created_at: pay.created_at,
      items: [
        {
          product_name: pay.notes
            ? `دفعة تسديد أقساط (${pay.notes})`
            : `دفعة تسديد أقساط — خطة #${pay.plan_id}`,
          qty: 1,
          unit_price: Number(pay.amount),
          line_total: Number(pay.amount),
        },
      ],
    },
  });
});

router.delete('/customers/:id', requireManager, (req: AuthedRequest, res) => {
  const tid = req.user!.tenant_id!;
  const custId = Number(req.params.id);
  const activeDebt = db
    .prepare(
      `SELECT COALESCE(SUM(remaining_amount), 0) as debt FROM installment_plans
       WHERE tenant_id = ? AND customer_id = ? AND status != 'paid'`
    )
    .get(tid, custId) as { debt: number };

  if (activeDebt.debt > 0) {
    return res.status(400).json({
      error: 'لا يمكن حذف المشترك لأن لديه أقساطاً غير مكتملة بعد',
    });
  }

  db.prepare('DELETE FROM customers WHERE id = ? AND tenant_id = ?').run(custId, tid);
  res.json({ ok: true });
});

router.delete('/cleanup-paid', requireManager, (req: AuthedRequest, res) => {
  const tid = req.user!.tenant_id!;
  const paidPlans = db
    .prepare(`SELECT id FROM installment_plans WHERE tenant_id = ? AND status = 'paid'`)
    .all(tid) as { id: number }[];

  for (const p of paidPlans) {
    db.prepare('DELETE FROM installment_schedules WHERE plan_id = ? AND tenant_id = ?').run(p.id, tid);
    db.prepare('DELETE FROM installment_plans WHERE id = ? AND tenant_id = ?').run(p.id, tid);
  }

  res.json({ deleted_plans: paidPlans.length });
});

export default router;
