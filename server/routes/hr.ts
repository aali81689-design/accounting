import { Router } from 'express';
import { query, queryAll, queryOne, withTransaction } from '../db.ts';
import { asyncHandler, requireAuth, requireManager, requireTenant, type AuthedRequest } from '../auth.ts';

const router = Router();
router.use(requireAuth, requireTenant);

function getCurrentMonth(): string {
  return new Date().toISOString().slice(0, 7);
}

router.get(
  '/',
  asyncHandler(async (req: AuthedRequest, res) => {
    const tid = req.user!.tenant_id!;
    const currentMonth = getCurrentMonth();

    const rawEmployees = await queryAll(
      'SELECT * FROM employees WHERE tenant_id = $1 ORDER BY id DESC',
      [tid]
    );

    const employees = await Promise.all(
      rawEmployees.map(async (emp) => {
        const absStats = (await queryOne<{ cnt: number; total: number }>(
          `SELECT COUNT(*) as cnt, COALESCE(SUM(deduction_amount), 0) as total
           FROM attendance
           WHERE tenant_id = $1 AND employee_id = $2 AND status = 'absent' AND salary_payment_id IS NULL`,
          [tid, emp.id]
        )) || { cnt: 0, total: 0 };

        const manualStats = (await queryOne<{ total: number }>(
          `SELECT COALESCE(SUM(amount), 0) as total
           FROM employee_deductions
           WHERE tenant_id = $1 AND employee_id = $2 AND salary_payment_id IS NULL`,
          [tid, emp.id]
        )) || { total: 0 };

        const payment = await queryOne(
          `SELECT * FROM salary_payments
           WHERE tenant_id = $1 AND employee_id = $2 AND period_month = $3`,
          [tid, emp.id, currentMonth]
        );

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
      })
    );

    const attendance = await queryAll(
      `SELECT a.*, e.name as employee_name
       FROM attendance a JOIN employees e ON e.id = a.employee_id
       WHERE a.tenant_id = $1 ORDER BY a.id DESC LIMIT 60`,
      [tid]
    );

    const deductions = await queryAll(
      `SELECT d.*, e.name as employee_name
       FROM employee_deductions d JOIN employees e ON e.id = d.employee_id
       WHERE d.tenant_id = $1 ORDER BY d.id DESC LIMIT 60`,
      [tid]
    );

    const salaryPayments = await queryAll(
      `SELECT sp.*, e.name as employee_name, e.position as employee_position
       FROM salary_payments sp JOIN employees e ON e.id = sp.employee_id
       WHERE sp.tenant_id = $1 ORDER BY sp.id DESC LIMIT 60`,
      [tid]
    );

    const expenses = await queryAll(
      'SELECT * FROM expenses WHERE tenant_id = $1 ORDER BY id DESC LIMIT 60',
      [tid]
    );

    const shifts = await queryAll(
      'SELECT * FROM shifts WHERE tenant_id = $1 ORDER BY id DESC LIMIT 20',
      [tid]
    );

    res.json({ employees, attendance, deductions, salaryPayments, expenses, shifts, currentMonth });
  })
);

router.post(
  '/expenses',
  asyncHandler(async (req: AuthedRequest, res) => {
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

    const row = await queryOne<{ id: number }>(
      `INSERT INTO expenses (tenant_id, voucher_no, title, category, amount, receipt_image, notes, created_by, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
      [
        tid,
        voucherNo,
        String(title).trim(),
        category || 'نثرية',
        amt,
        receipt_image || '',
        notes || '',
        req.user!.name,
        nowIso,
      ]
    );

    await query(
      `UPDATE shifts
       SET expenses_total = expenses_total + $1, expected_cash = expected_cash - $2
       WHERE tenant_id = $3 AND status = 'open'`,
      [amt, amt, tid]
    );

    res.status(201).json({
      id: row!.id,
      voucher: {
        receipt_no: voucherNo,
        payment_type:
          category === 'مشتريات'
            ? 'purchase_voucher'
            : category === 'رواتب'
            ? 'salary_voucher'
            : 'expense_voucher',
        total_amount: amt,
        paid_amount: amt,
        remaining_amount: 0,
        cashier_name: req.user!.name,
        created_at: nowIso,
        customer: { name: title, phone: notes || category },
        items: [
          {
            product_name: `${category || 'مصروف'}: ${title}`,
            qty: 1,
            unit_price: amt,
            line_total: amt,
          },
        ],
      },
    });
  })
);

// One-time irreversible salary issuance & printing
router.post(
  '/employees/:id/pay-salary',
  requireManager,
  asyncHandler(async (req: AuthedRequest, res) => {
    const tid = req.user!.tenant_id!;
    const empId = Number(req.params.id);
    const emp = await queryOne('SELECT * FROM employees WHERE id = $1 AND tenant_id = $2', [
      empId,
      tid,
    ]);
    if (!emp) return res.status(404).json({ error: 'الموظف غير موجود' });

    const requestedMonth = String(req.body?.period_month || getCurrentMonth()).trim();
    if (!/^\d{4}-\d{2}$/.test(requestedMonth)) {
      return res.status(400).json({ error: 'صيغة الشهر غير صالحة' });
    }

    const existingPayment = await queryOne(
      `SELECT id FROM salary_payments
       WHERE tenant_id = $1 AND employee_id = $2 AND period_month = $3`,
      [tid, empId, requestedMonth]
    );

    if (existingPayment) {
      return res.status(409).json({
        error: `تم إصدار وطباعة راتب الموظف لشهر (${requestedMonth}) مسبقاً. الطباعة متاحة لمرة واحدة فقط ولا يمكن التراجع عنها.`,
      });
    }

    const absStats = (await queryOne<{ cnt: number; total: number }>(
      `SELECT COUNT(*) as cnt, COALESCE(SUM(deduction_amount), 0) as total
       FROM attendance
       WHERE tenant_id = $1 AND employee_id = $2 AND status = 'absent' AND salary_payment_id IS NULL`,
      [tid, empId]
    )) || { cnt: 0, total: 0 };

    const manualStats = (await queryOne<{ total: number }>(
      `SELECT COALESCE(SUM(amount), 0) as total
       FROM employee_deductions
       WHERE tenant_id = $1 AND employee_id = $2 AND salary_payment_id IS NULL`,
      [tid, empId]
    )) || { total: 0 };

    const baseSalary = Number(emp.base_salary || 0);
    const absenceDeductionTotal = Number(absStats.total || 0);
    const manualDeductionTotal = Number(manualStats.total || 0);
    const netSalary = Math.max(0, baseSalary - absenceDeductionTotal - manualDeductionTotal);
    const notes = String(req.body?.notes || `راتب شهر ${requestedMonth}`).trim();
    const voucherNo = `SAL-${Date.now().toString().slice(-6)}`;
    const nowIso = new Date().toISOString();

    await withTransaction(async (client) => {
      const spRes = await client.query(
        `INSERT INTO salary_payments
         (tenant_id, employee_id, period_month, base_salary, absence_days, absence_deduction_total, manual_deduction_total, net_salary, voucher_no, notes, print_count, is_locked, issued_by, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 1, 1, $11, $12) RETURNING id`,
        [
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
          nowIso,
        ]
      );

      const salaryPaymentId = Number(spRes.rows[0].id);

      await client.query(
        `UPDATE attendance
         SET salary_payment_id = $1
         WHERE tenant_id = $2 AND employee_id = $3 AND status = 'absent' AND salary_payment_id IS NULL`,
        [salaryPaymentId, tid, empId]
      );

      await client.query(
        `UPDATE employee_deductions
         SET salary_payment_id = $1
         WHERE tenant_id = $2 AND employee_id = $3 AND salary_payment_id IS NULL`,
        [salaryPaymentId, tid, empId]
      );

      await client.query(
        `INSERT INTO expenses (tenant_id, voucher_no, title, category, amount, notes, is_locked, created_by, created_at)
         VALUES ($1, $2, $3, 'رواتب', $4, $5, 1, $6, $7)`,
        [tid, voucherNo, `صرف راتب: ${emp.name} (${requestedMonth})`, netSalary, notes, req.user!.name, nowIso]
      );

      if (netSalary > 0) {
        await client.query(
          `UPDATE shifts
           SET expenses_total = expenses_total + $1, expected_cash = expected_cash - $2
           WHERE tenant_id = $3 AND status = 'open'`,
          [netSalary, netSalary, tid]
        );
      }
    });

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
  })
);

router.post(
  '/employees',
  requireManager,
  asyncHandler(async (req: AuthedRequest, res) => {
    const tid = req.user!.tenant_id!;
    const { name, phone, position, base_salary, absence_deduction } = req.body || {};
    if (!name) return res.status(400).json({ error: 'يرجى إدخال اسم الموظف' });

    const row = await queryOne<{ id: number }>(
      `INSERT INTO employees (tenant_id, name, phone, position, base_salary, absence_deduction)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
      [
        tid,
        String(name).trim(),
        String(phone || '').trim(),
        String(position || 'موظف مبيعات').trim(),
        Math.max(0, Number(base_salary || 0)),
        Math.max(0, Number(absence_deduction || 0)),
      ]
    );
    res.status(201).json({ id: row!.id });
  })
);

router.put(
  '/employees/:id',
  requireManager,
  asyncHandler(async (req: AuthedRequest, res) => {
    const tid = req.user!.tenant_id!;
    const empId = Number(req.params.id);
    const existing = await queryOne('SELECT * FROM employees WHERE id = $1 AND tenant_id = $2', [
      empId,
      tid,
    ]);
    if (!existing) return res.status(404).json({ error: 'الموظف غير موجود' });

    const { name, phone, position, base_salary, absence_deduction } = req.body || {};
    await query(
      `UPDATE employees
       SET name = $1, phone = $2, position = $3, base_salary = $4, absence_deduction = $5
       WHERE id = $6 AND tenant_id = $7`,
      [
        String(name ?? existing.name).trim(),
        String(phone ?? existing.phone).trim(),
        String(position ?? existing.position).trim(),
        Math.max(0, Number(base_salary ?? existing.base_salary)),
        Math.max(0, Number(absence_deduction ?? existing.absence_deduction)),
        empId,
        tid,
      ]
    );
    res.json({ ok: true });
  })
);

router.delete(
  '/employees/:id',
  requireManager,
  asyncHandler(async (req: AuthedRequest, res) => {
    await query('DELETE FROM employees WHERE id = $1 AND tenant_id = $2', [
      Number(req.params.id),
      req.user!.tenant_id!,
    ]);
    res.json({ ok: true });
  })
);

router.post(
  '/attendance',
  asyncHandler(async (req: AuthedRequest, res) => {
    const tid = req.user!.tenant_id!;
    const { employee_id, date, status, notes, deduction_amount } = req.body || {};
    if (!employee_id || !date) {
      return res.status(400).json({ error: 'يرجى تحديد الموظف والتاريخ' });
    }

    const emp = await queryOne('SELECT * FROM employees WHERE id = $1 AND tenant_id = $2', [
      Number(employee_id),
      tid,
    ]);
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

    const row = await queryOne<{ id: number }>(
      `INSERT INTO attendance (tenant_id, employee_id, date, status, deduction_amount, notes)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
      [tid, emp.id, String(date), safeStatus, deduction, String(notes || '').trim()]
    );
    res.status(201).json({ id: row!.id, deduction_amount: deduction });
  })
);

router.post(
  '/deductions',
  requireManager,
  asyncHandler(async (req: AuthedRequest, res) => {
    const tid = req.user!.tenant_id!;
    const { employee_id, amount, reason, date } = req.body || {};
    if (!employee_id || !amount) {
      return res.status(400).json({ error: 'يرجى تحديد الموظف ومبلغ الخصم' });
    }

    const emp = await queryOne('SELECT id FROM employees WHERE id = $1 AND tenant_id = $2', [
      Number(employee_id),
      tid,
    ]);
    if (!emp) {
      return res.status(404).json({ error: 'الموظف غير موجود' });
    }

    const amt = Number(amount);
    if (!Number.isFinite(amt) || amt <= 0) {
      return res.status(400).json({ error: 'مبلغ الخصم يجب أن يكون أكبر من صفر' });
    }

    const row = await queryOne<{ id: number }>(
      `INSERT INTO employee_deductions (tenant_id, employee_id, amount, reason, date, created_by)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
      [
        tid,
        Number(employee_id),
        amt,
        String(reason || 'خصم إداري').trim(),
        String(date || new Date().toISOString().slice(0, 10)),
        req.user!.name,
      ]
    );
    res.status(201).json({ id: row!.id });
  })
);

router.delete(
  '/deductions/:id',
  requireManager,
  asyncHandler(async (req: AuthedRequest, res) => {
    const tid = req.user!.tenant_id!;
    const id = Number(req.params.id);
    const existing = await queryOne<{ id: number; salary_payment_id: number | null }>(
      'SELECT id, salary_payment_id FROM employee_deductions WHERE id = $1 AND tenant_id = $2',
      [id, tid]
    );

    if (!existing) return res.status(404).json({ error: 'الخصم غير موجود' });
    if (existing.salary_payment_id) {
      return res.status(400).json({ error: 'لا يمكن حذف خصم تم تصفية راتب الموظف عليه مسبقاً' });
    }

    await query('DELETE FROM employee_deductions WHERE id = $1 AND tenant_id = $2', [id, tid]);
    res.json({ ok: true });
  })
);

router.post(
  '/shifts/open',
  asyncHandler(async (req: AuthedRequest, res) => {
    const tid = req.user!.tenant_id!;
    const existing = await queryOne<{ id: number }>(
      `SELECT id FROM shifts WHERE tenant_id = $1 AND status = 'open'`,
      [tid]
    );

    if (existing) {
      if (req.user!.role === 'manager' && req.body?.force_new) {
        await query(
          `UPDATE shifts SET status = 'closed', closed_at = NOW(), actual_cash = expected_cash, variance = 0
           WHERE id = $1 AND tenant_id = $2`,
          [existing.id, tid]
        );
      } else {
        return res.status(400).json({ error: 'توجد وردية مفتوحة حالياً، يرجى إغلاقها أولاً' });
      }
    }
    const opening = Math.max(0, Number(req.body?.opening_cash || 0));
    const row = await queryOne<{ id: number }>(
      `INSERT INTO shifts (tenant_id, cashier_id, cashier_name, opening_cash, expected_cash, status)
       VALUES ($1, $2, $3, $4, $5, 'open') RETURNING id`,
      [tid, req.user!.id, req.user!.name, opening, opening]
    );
    res.status(201).json({ id: row!.id });
  })
);

router.put(
  '/shifts/:id',
  requireManager,
  asyncHandler(async (req: AuthedRequest, res) => {
    const tid = req.user!.tenant_id!;
    const shiftId = Number(req.params.id);
    const existing = await queryOne('SELECT * FROM shifts WHERE id = $1 AND tenant_id = $2', [
      shiftId,
      tid,
    ]);

    if (!existing) return res.status(404).json({ error: 'الوردية غير موجودة' });

    const opening_cash = Number(req.body?.opening_cash ?? existing.opening_cash);
    const cash_sales = Number(req.body?.cash_sales ?? existing.cash_sales);
    const installment_collections = Number(
      req.body?.installment_collections ?? existing.installment_collections
    );
    const expenses_total = Number(req.body?.expenses_total ?? existing.expenses_total);
    const expected_cash = opening_cash + cash_sales + installment_collections - expenses_total;
    const status =
      req.body?.status === 'open' ? 'open' : req.body?.status === 'closed' ? 'closed' : existing.status;
    const actual_cash =
      req.body?.actual_cash !== undefined && req.body?.actual_cash !== null
        ? Number(req.body.actual_cash)
        : existing.actual_cash;
    const variance =
      actual_cash !== null && actual_cash !== undefined ? actual_cash - expected_cash : null;

    await query(
      `UPDATE shifts
       SET opening_cash = $1, cash_sales = $2, installment_collections = $3, expenses_total = $4,
           expected_cash = $5, actual_cash = $6, variance = $7, status = $8
       WHERE id = $9 AND tenant_id = $10`,
      [
        opening_cash,
        cash_sales,
        installment_collections,
        expenses_total,
        expected_cash,
        actual_cash,
        variance,
        status,
        shiftId,
        tid,
      ]
    );

    res.json({ ok: true });
  })
);

router.post(
  '/shifts/close',
  asyncHandler(async (req: AuthedRequest, res) => {
    const tid = req.user!.tenant_id!;
    const openShift = await queryOne(
      `SELECT * FROM shifts WHERE tenant_id = $1 AND status = 'open' ORDER BY id DESC LIMIT 1`,
      [tid]
    );

    if (!openShift) return res.status(404).json({ error: 'لا توجد وردية مفتوحة' });

    const actual = Number(req.body?.actual_cash ?? openShift.expected_cash);
    const variance = actual - Number(openShift.expected_cash);

    await query(
      `UPDATE shifts SET actual_cash = $1, variance = $2, closed_at = NOW(), status = 'closed'
       WHERE id = $3 AND tenant_id = $4`,
      [actual, variance, openShift.id, tid]
    );

    const closed = await queryOne('SELECT * FROM shifts WHERE id = $1 AND tenant_id = $2', [
      openShift.id,
      tid,
    ]);
    res.json({ z_report: closed });
  })
);

export default router;
