import { Router } from 'express';
import { db } from '../db.ts';
import { requireAuth, requireManager, requireTenant, type AuthedRequest } from '../auth.ts';

const router = Router();
router.use(requireAuth, requireTenant);

function getCurrentMonth(): string {
  return new Date().toISOString().slice(0, 7); // YYYY-MM
}

router.get('/', (req: AuthedRequest, res) => {
  const tid = req.user!.tenant_id!;
  const currentMonth = getCurrentMonth();

  const rawEmployees = db
    .prepare('SELECT * FROM employees WHERE tenant_id = ? ORDER BY id DESC')
    .all(tid) as any[];

  const employees = rawEmployees.map((emp) => {
    const absStats = db
      .prepare(
        `SELECT COUNT(*) as cnt, COALESCE(SUM(deduction_amount), 0) as total
         FROM attendance
         WHERE tenant_id = ? AND employee_id = ? AND status = 'absent' AND salary_payment_id IS NULL`
      )
      .get(tid, emp.id) as { cnt: number; total: number };

    const manualStats = db
      .prepare(
        `SELECT COALESCE(SUM(amount), 0) as total
         FROM employee_deductions
         WHERE tenant_id = ? AND employee_id = ? AND salary_payment_id IS NULL`
      )
      .get(tid, emp.id) as { total: number };

    const payment = db
      .prepare(
        `SELECT * FROM salary_payments
         WHERE tenant_id = ? AND employee_id = ? AND period_month = ?`
      )
      .get(tid, emp.id, currentMonth) as any;

    const baseSalary = Number(emp.base_salary || 0);
    const absenceDeductionTotal = Number(absStats.total || 0);
    const manualDeductionTotal = Number(manualStats.total || 0);
    const netSalary = Math.max(0, baseSalary - absenceDeductionTotal - manualDeductionTotal);

    return {
      ...emp,
      absence_deduction: Number(emp.absence_deduction || 0),
      unsettled_absences_count: absStats.cnt,
      unsettled_absence_deduction: absenceDeductionTotal,
      unsettled_manual_deductions: manualDeductionTotal,
      net_salary: payment ? Number(payment.net_salary) : netSalary,
      current_month: currentMonth,
      current_month_paid: Boolean(payment),
      current_month_payment: payment || null,
    };
  });

  const attendance = db
    .prepare(
      `SELECT a.*, e.name as employee_name
       FROM attendance a JOIN employees e ON e.id = a.employee_id
       WHERE a.tenant_id = ? ORDER BY a.id DESC LIMIT 60`
    )
    .all(tid);

  const deductions = db
    .prepare(
      `SELECT d.*, e.name as employee_name
       FROM employee_deductions d JOIN employees e ON e.id = d.employee_id
       WHERE d.tenant_id = ? ORDER BY d.id DESC LIMIT 60`
    )
    .all(tid);

  const salaryPayments = db
    .prepare(
      `SELECT sp.*, e.name as employee_name, e.position as employee_position
       FROM salary_payments sp JOIN employees e ON e.id = sp.employee_id
       WHERE sp.tenant_id = ? ORDER BY sp.id DESC LIMIT 60`
    )
    .all(tid);

  const expenses = db
    .prepare('SELECT * FROM expenses WHERE tenant_id = ? ORDER BY id DESC LIMIT 60')
    .all(tid);

  const shifts = db
    .prepare('SELECT * FROM shifts WHERE tenant_id = ? ORDER BY id DESC LIMIT 20')
    .all(tid);

  res.json({ employees, attendance, deductions, salaryPayments, expenses, shifts, currentMonth });
});

router.post('/expenses', (req: AuthedRequest, res) => {
  const tid = req.user!.tenant_id!;
  const { title, category, amount, receipt_image, notes } = req.body || {};
  if (!title || !amount) {
    return res.status(400).json({ error: 'يرجى إدخال عنوان المصروف والمبلغ' });
  }
  const amt = Number(amount);
  if (!Number.isFinite(amt) || amt <= 0) {
    return res.status(400).json({ error: 'يرجى إدخال مبلغ صحيح أكبر من صفر' });
  }
  const prefix = category === 'مشتريات' ? 'PUR' : category === 'رواتب' ? 'SAL' : 'EXP';
  const voucherNo = `${prefix}-${Date.now().toString().slice(-6)}`;
  const nowIso = new Date().toISOString();

  const info = db
    .prepare(
      `INSERT INTO expenses (tenant_id, voucher_no, title, category, amount, receipt_image, notes, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(tid, voucherNo, String(title).trim(), category || 'نثرية', amt, receipt_image || '', notes || '', req.user!.name, nowIso);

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

// One-time irreversible salary issuance & printing
router.post('/employees/:id/pay-salary', requireManager, (req: AuthedRequest, res) => {
  const tid = req.user!.tenant_id!;
  const empId = Number(req.params.id);
  const emp = db
    .prepare('SELECT * FROM employees WHERE id = ? AND tenant_id = ?')
    .get(empId, tid) as any;
  if (!emp) return res.status(404).json({ error: 'الموظف غير موجود' });

  const requestedMonth = String(req.body?.period_month || getCurrentMonth()).trim();
  if (!/^\d{4}-\d{2}$/.test(requestedMonth)) {
    return res.status(400).json({ error: 'صيغة الشهر غير صالحة' });
  }

  const existingPayment = db
    .prepare(
      `SELECT id FROM salary_payments
       WHERE tenant_id = ? AND employee_id = ? AND period_month = ?`
    )
    .get(tid, empId, requestedMonth);

  if (existingPayment) {
    return res.status(409).json({
      error: `تم إصدار وطباعة راتب الموظف لشهر (${requestedMonth}) مسبقاً. الطباعة متاحة لمرة واحدة فقط ولا يمكن التراجع عنها.`,
    });
  }

  const absStats = db
    .prepare(
      `SELECT COUNT(*) as cnt, COALESCE(SUM(deduction_amount), 0) as total
       FROM attendance
       WHERE tenant_id = ? AND employee_id = ? AND status = 'absent' AND salary_payment_id IS NULL`
    )
    .get(tid, empId) as { cnt: number; total: number };

  const manualStats = db
    .prepare(
      `SELECT COALESCE(SUM(amount), 0) as total
       FROM employee_deductions
       WHERE tenant_id = ? AND employee_id = ? AND salary_payment_id IS NULL`
    )
    .get(tid, empId) as { total: number };

  const baseSalary = Number(emp.base_salary || 0);
  const absenceDeductionTotal = Number(absStats.total || 0);
  const manualDeductionTotal = Number(manualStats.total || 0);
  const netSalary = Math.max(0, baseSalary - absenceDeductionTotal - manualDeductionTotal);
  const notes = String(req.body?.notes || `راتب شهر ${requestedMonth}`).trim();
  const voucherNo = `SAL-${Date.now().toString().slice(-6)}`;
  const nowIso = new Date().toISOString();

  db.exec('BEGIN');
  try {
    const spInfo = db
      .prepare(
        `INSERT INTO salary_payments
         (tenant_id, employee_id, period_month, base_salary, absence_days, absence_deduction_total, manual_deduction_total, net_salary, voucher_no, notes, print_count, is_locked, issued_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1, ?, ?)`
      )
      .run(
        tid,
        empId,
        requestedMonth,
        baseSalary,
        absStats.cnt,
        absenceDeductionTotal,
        manualDeductionTotal,
        netSalary,
        voucherNo,
        notes,
        req.user!.name,
        nowIso
      );

    const salaryPaymentId = spInfo.lastInsertRowid as number;

    db.prepare(
      `UPDATE attendance
       SET salary_payment_id = ?
       WHERE tenant_id = ? AND employee_id = ? AND status = 'absent' AND salary_payment_id IS NULL`
    ).run(salaryPaymentId, tid, empId);

    db.prepare(
      `UPDATE employee_deductions
       SET salary_payment_id = ?
       WHERE tenant_id = ? AND employee_id = ? AND salary_payment_id IS NULL`
    ).run(salaryPaymentId, tid, empId);

    db.prepare(
      `INSERT INTO expenses (tenant_id, voucher_no, title, category, amount, notes, is_locked, created_by, created_at)
       VALUES (?, ?, ?, 'رواتب', ?, ?, 1, ?, ?)`
    ).run(tid, voucherNo, `صرف راتب: ${emp.name} (${requestedMonth})`, netSalary, notes, req.user!.name, nowIso);

    if (netSalary > 0) {
      db.prepare(
        `UPDATE shifts
         SET expenses_total = expenses_total + ?, expected_cash = expected_cash - ?
         WHERE tenant_id = ? AND status = 'open'`
      ).run(netSalary, netSalary, tid);
    }

    db.exec('COMMIT');

    const items = [
      {
        product_name: `الراتب الأساسي (${emp.position}) — ${requestedMonth}`,
        qty: 1,
        unit_price: baseSalary,
        line_total: baseSalary,
      },
    ];
    if (absStats.cnt > 0 && absenceDeductionTotal > 0) {
      items.push({
        product_name: `خصم غياب (${absStats.cnt} يوم)`,
        qty: absStats.cnt,
        unit_price: -Math.round(absenceDeductionTotal / absStats.cnt),
        line_total: -absenceDeductionTotal,
      });
    }
    if (manualDeductionTotal > 0) {
      items.push({
        product_name: 'خصومات إضافية مسجلة من المدير',
        qty: 1,
        unit_price: -manualDeductionTotal,
        line_total: -manualDeductionTotal,
      });
    }

    res.status(201).json({
      voucher: {
        receipt_no: voucherNo,
        payment_type: 'salary_voucher',
        total_amount: netSalary,
        paid_amount: netSalary,
        remaining_amount: 0,
        cashier_name: req.user!.name,
        created_at: nowIso,
        customer: { name: emp.name, phone: emp.phone || emp.position },
        items,
      },
    });
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
});

router.post('/employees', requireManager, (req: AuthedRequest, res) => {
  const tid = req.user!.tenant_id!;
  const { name, phone, position, base_salary, absence_deduction } = req.body || {};
  if (!name) return res.status(400).json({ error: 'يرجى إدخال اسم الموظف' });

  const info = db
    .prepare(
      `INSERT INTO employees (tenant_id, name, phone, position, base_salary, absence_deduction)
       VALUES (?, ?, ?, ?, ?, ?)`
    )
    .run(
      tid,
      String(name).trim(),
      String(phone || '').trim(),
      String(position || 'موظف مبيعات').trim(),
      Math.max(0, Number(base_salary || 0)),
      Math.max(0, Number(absence_deduction || 0))
    );
  res.status(201).json({ id: info.lastInsertRowid });
});

router.put('/employees/:id', requireManager, (req: AuthedRequest, res) => {
  const tid = req.user!.tenant_id!;
  const empId = Number(req.params.id);
  const existing = db
    .prepare('SELECT * FROM employees WHERE id = ? AND tenant_id = ?')
    .get(empId, tid) as any;
  if (!existing) return res.status(404).json({ error: 'الموظف غير موجود' });

  const { name, phone, position, base_salary, absence_deduction } = req.body || {};
  db.prepare(
    `UPDATE employees
     SET name = ?, phone = ?, position = ?, base_salary = ?, absence_deduction = ?
     WHERE id = ? AND tenant_id = ?`
  ).run(
    String(name ?? existing.name).trim(),
    String(phone ?? existing.phone).trim(),
    String(position ?? existing.position).trim(),
    Math.max(0, Number(base_salary ?? existing.base_salary)),
    Math.max(0, Number(absence_deduction ?? existing.absence_deduction)),
    empId,
    tid
  );
  res.json({ ok: true });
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
  const { employee_id, date, status, notes, deduction_amount } = req.body || {};
  if (!employee_id || !date) {
    return res.status(400).json({ error: 'يرجى تحديد الموظف والتاريخ' });
  }

  const emp = db
    .prepare('SELECT * FROM employees WHERE id = ? AND tenant_id = ?')
    .get(Number(employee_id), tid) as any;
  if (!emp) {
    return res.status(404).json({ error: 'الموظف غير موجود' });
  }

  const safeStatus = ['present', 'late', 'absent', 'leave'].includes(status) ? status : 'present';
  let deduction = 0;
  if (safeStatus === 'absent') {
    if (
      req.user!.role === 'manager' &&
      deduction_amount !== undefined &&
      deduction_amount !== null &&
      deduction_amount !== ''
    ) {
      deduction = Math.max(0, Number(deduction_amount));
    } else {
      deduction = Math.max(0, Number(emp.absence_deduction || 0));
    }
  }

  const info = db
    .prepare(
      `INSERT INTO attendance (tenant_id, employee_id, date, status, deduction_amount, notes)
       VALUES (?, ?, ?, ?, ?, ?)`
    )
    .run(tid, emp.id, String(date), safeStatus, deduction, String(notes || '').trim());
  res.status(201).json({ id: info.lastInsertRowid, deduction_amount: deduction });
});

router.post('/deductions', requireManager, (req: AuthedRequest, res) => {
  const tid = req.user!.tenant_id!;
  const { employee_id, amount, reason, date } = req.body || {};
  if (!employee_id || !amount) {
    return res.status(400).json({ error: 'يرجى تحديد الموظف ومبلغ الخصم' });
  }

  const emp = db
    .prepare('SELECT id FROM employees WHERE id = ? AND tenant_id = ?')
    .get(Number(employee_id), tid);
  if (!emp) {
    return res.status(404).json({ error: 'الموظف غير موجود' });
  }

  const amt = Number(amount);
  if (!Number.isFinite(amt) || amt <= 0) {
    return res.status(400).json({ error: 'مبلغ الخصم يجب أن يكون أكبر من صفر' });
  }

  const info = db
    .prepare(
      `INSERT INTO employee_deductions (tenant_id, employee_id, amount, reason, date, created_by)
       VALUES (?, ?, ?, ?, ?, ?)`
    )
    .run(
      tid,
      Number(employee_id),
      amt,
      String(reason || 'خصم إداري').trim(),
      String(date || new Date().toISOString().slice(0, 10)),
      req.user!.name
    );
  res.status(201).json({ id: info.lastInsertRowid });
});

router.delete('/deductions/:id', requireManager, (req: AuthedRequest, res) => {
  const tid = req.user!.tenant_id!;
  const id = Number(req.params.id);
  const existing = db
    .prepare('SELECT id, salary_payment_id FROM employee_deductions WHERE id = ? AND tenant_id = ?')
    .get(id, tid) as { id: number; salary_payment_id: number | null } | undefined;

  if (!existing) return res.status(404).json({ error: 'الخصم غير موجود' });
  if (existing.salary_payment_id) {
    return res.status(400).json({ error: 'لا يمكن حذف خصم تم تصفية راتب الموظف عليه مسبقاً' });
  }

  db.prepare('DELETE FROM employee_deductions WHERE id = ? AND tenant_id = ?').run(id, tid);
  res.json({ ok: true });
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
  const opening = Math.max(0, Number(req.body?.opening_cash || 0));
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

  const closed = db.prepare('SELECT * FROM shifts WHERE id = ? AND tenant_id = ?').get(openShift.id, tid);
  res.json({ z_report: closed });
});

export default router;
