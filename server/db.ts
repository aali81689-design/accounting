import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const dataDir = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : path.resolve(process.cwd(), 'data');
if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir, { recursive: true });
}

export const uploadsDir = path.join(dataDir, 'uploads');
if (!fs.existsSync(uploadsDir)) {
  fs.mkdirSync(uploadsDir, { recursive: true });
}

export const db = new DatabaseSync(path.join(dataDir, 'muhasabi.db'));

db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [salt, key] = stored.split(':');
  if (!salt || !key) return false;
  const hashBuffer = crypto.scryptSync(password, salt, 64);
  const keyBuffer = Buffer.from(key, 'hex');
  if (hashBuffer.length !== keyBuffer.length) return false;
  return crypto.timingSafeEqual(hashBuffer, keyBuffer);
}

export function initDatabase() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS plans (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      price_usd REAL NOT NULL DEFAULT 50,
      max_users INTEGER NOT NULL DEFAULT 25,
      max_products INTEGER NOT NULL DEFAULT 50000,
      description TEXT DEFAULT '',
      created_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS tenants (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      slug TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      logo_url TEXT DEFAULT '',
      phone TEXT DEFAULT '',
      address TEXT DEFAULT '',
      usd_rate REAL NOT NULL DEFAULT 1500,
      show_usd INTEGER NOT NULL DEFAULT 1,
      plan_id INTEGER REFERENCES plans(id),
      status TEXT NOT NULL DEFAULT 'active',
      subscription_end TEXT NOT NULL,
      grace_end TEXT,
      created_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tenant_id INTEGER REFERENCES tenants(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'employee',
      permissions TEXT NOT NULL DEFAULT '["pos","installments","inventory_write"]',
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS otp_codes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT NOT NULL,
      code TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      used INTEGER NOT NULL DEFAULT 0,
      created_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tenant_id INTEGER,
      actor_email TEXT NOT NULL,
      action TEXT NOT NULL,
      details TEXT DEFAULT '',
      created_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS products (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      barcode TEXT NOT NULL,
      name TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'عام',
      unit TEXT NOT NULL DEFAULT 'قطعة',
      buy_price REAL NOT NULL DEFAULT 0,
      sell_price REAL NOT NULL DEFAULT 0,
      installment_price REAL NOT NULL DEFAULT 0,
      quantity INTEGER NOT NULL DEFAULT 0,
      min_stock INTEGER NOT NULL DEFAULT 5,
      reorder_qty INTEGER NOT NULL DEFAULT 20,
      image_url TEXT DEFAULT '',
      is_public INTEGER NOT NULL DEFAULT 1,
      last_sold_at TEXT,
      created_at TEXT DEFAULT (datetime('now')),
      UNIQUE(tenant_id, barcode)
    );

    CREATE TABLE IF NOT EXISTS customers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      phone TEXT NOT NULL,
      address TEXT DEFAULT '',
      id_number TEXT DEFAULT '',
      doc_notes TEXT DEFAULT '',
      guarantor_name TEXT DEFAULT '',
      guarantor_phone TEXT DEFAULT '',
      guarantor_id_number TEXT DEFAULT '',
      guarantor_doc_notes TEXT DEFAULT '',
      credit_limit REAL NOT NULL DEFAULT 2000000,
      created_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS sales (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      client_offline_id TEXT,
      receipt_no TEXT NOT NULL,
      customer_id INTEGER REFERENCES customers(id) ON DELETE SET NULL,
      cashier_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      cashier_name TEXT DEFAULT '',
      payment_type TEXT NOT NULL DEFAULT 'cash',
      buyer_name TEXT DEFAULT '',
      buyer_phone TEXT DEFAULT '',
      warranty_period TEXT DEFAULT '',
      total_amount REAL NOT NULL DEFAULT 0,
      paid_amount REAL NOT NULL DEFAULT 0,
      remaining_amount REAL NOT NULL DEFAULT 0,
      discount REAL NOT NULL DEFAULT 0,
      notes TEXT DEFAULT '',
      created_at TEXT DEFAULT (datetime('now')),
      UNIQUE(tenant_id, client_offline_id)
    );

    CREATE TABLE IF NOT EXISTS sale_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      sale_id INTEGER NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
      product_id INTEGER REFERENCES products(id) ON DELETE SET NULL,
      product_name TEXT NOT NULL,
      barcode TEXT DEFAULT '',
      qty INTEGER NOT NULL DEFAULT 1,
      unit_price REAL NOT NULL DEFAULT 0,
      buy_price REAL NOT NULL DEFAULT 0,
      line_total REAL NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS installment_plans (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      sale_id INTEGER REFERENCES sales(id) ON DELETE CASCADE,
      customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
      total_amount REAL NOT NULL,
      down_payment REAL NOT NULL DEFAULT 0,
      remaining_amount REAL NOT NULL,
      installment_count INTEGER NOT NULL DEFAULT 1,
      interval_days INTEGER NOT NULL DEFAULT 30,
      status TEXT NOT NULL DEFAULT 'active',
      created_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS installment_schedules (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      plan_id INTEGER NOT NULL REFERENCES installment_plans(id) ON DELETE CASCADE,
      customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
      due_date TEXT NOT NULL,
      amount REAL NOT NULL,
      paid_amount REAL NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'pending',
      paid_at TEXT,
      receipt_no TEXT
    );

    CREATE TABLE IF NOT EXISTS installment_payments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      plan_id INTEGER NOT NULL REFERENCES installment_plans(id) ON DELETE CASCADE,
      customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
      receipt_no TEXT NOT NULL,
      amount REAL NOT NULL,
      remaining_after REAL NOT NULL DEFAULT 0,
      cashier_name TEXT DEFAULT '',
      notes TEXT DEFAULT '',
      created_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS employees (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      name TEXT NOT NULL,
      phone TEXT DEFAULT '',
      position TEXT DEFAULT 'موظف مبيعات',
      base_salary REAL NOT NULL DEFAULT 0,
      absence_deduction REAL NOT NULL DEFAULT 0,
      hire_date TEXT DEFAULT (date('now')),
      status TEXT NOT NULL DEFAULT 'active'
    );

    CREATE TABLE IF NOT EXISTS attendance (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
      date TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'present',
      deduction_amount REAL NOT NULL DEFAULT 0,
      salary_payment_id INTEGER,
      notes TEXT DEFAULT '',
      created_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS employee_deductions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
      amount REAL NOT NULL,
      reason TEXT DEFAULT '',
      date TEXT NOT NULL DEFAULT (date('now')),
      salary_payment_id INTEGER,
      created_by TEXT DEFAULT '',
      created_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS salary_payments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
      period_month TEXT NOT NULL,
      base_salary REAL NOT NULL DEFAULT 0,
      absence_days INTEGER NOT NULL DEFAULT 0,
      absence_deduction_total REAL NOT NULL DEFAULT 0,
      manual_deduction_total REAL NOT NULL DEFAULT 0,
      net_salary REAL NOT NULL DEFAULT 0,
      voucher_no TEXT NOT NULL,
      notes TEXT DEFAULT '',
      print_count INTEGER NOT NULL DEFAULT 1,
      is_locked INTEGER NOT NULL DEFAULT 1,
      issued_by TEXT DEFAULT '',
      created_at TEXT DEFAULT (datetime('now')),
      UNIQUE(tenant_id, employee_id, period_month)
    );

    CREATE TABLE IF NOT EXISTS expenses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      voucher_no TEXT DEFAULT '',
      title TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'نثرية',
      amount REAL NOT NULL DEFAULT 0,
      receipt_image TEXT DEFAULT '',
      notes TEXT DEFAULT '',
      is_locked INTEGER NOT NULL DEFAULT 0,
      created_by TEXT DEFAULT '',
      created_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS shifts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      cashier_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      cashier_name TEXT DEFAULT '',
      opened_at TEXT DEFAULT (datetime('now')),
      closed_at TEXT,
      opening_cash REAL NOT NULL DEFAULT 0,
      cash_sales REAL NOT NULL DEFAULT 0,
      installment_collections REAL NOT NULL DEFAULT 0,
      expenses_total REAL NOT NULL DEFAULT 0,
      expected_cash REAL NOT NULL DEFAULT 0,
      actual_cash REAL,
      variance REAL,
      status TEXT NOT NULL DEFAULT 'open'
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tenant_id INTEGER,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      type TEXT NOT NULL DEFAULT 'info',
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT DEFAULT (datetime('now'))
    );
  `);

  // Safe schema migration for existing DBs
  const cols = db.prepare(`PRAGMA table_info(products)`).all() as { name: string }[];
  if (!cols.some((c) => c.name === 'installment_price')) {
    db.exec(`ALTER TABLE products ADD COLUMN installment_price REAL NOT NULL DEFAULT 0;`);
    db.exec(`UPDATE products SET installment_price = ROUND(sell_price * 1.12) WHERE installment_price = 0;`);
  }
  if (!cols.some((c) => c.name === 'image_url')) {
    db.exec(`ALTER TABLE products ADD COLUMN image_url TEXT DEFAULT '';`);
  }
  if (!cols.some((c) => c.name === 'is_public')) {
    db.exec(`ALTER TABLE products ADD COLUMN is_public INTEGER NOT NULL DEFAULT 1;`);
  }

  const saleCols = db.prepare(`PRAGMA table_info(sales)`).all() as { name: string }[];
  if (!saleCols.some((c) => c.name === 'buyer_name')) {
    db.exec(`ALTER TABLE sales ADD COLUMN buyer_name TEXT DEFAULT '';`);
    db.exec(`ALTER TABLE sales ADD COLUMN buyer_phone TEXT DEFAULT '';`);
    db.exec(`ALTER TABLE sales ADD COLUMN warranty_period TEXT DEFAULT '';`);
  }

  const expCols = db.prepare(`PRAGMA table_info(expenses)`).all() as { name: string }[];
  if (!expCols.some((c) => c.name === 'voucher_no')) {
    db.exec(`ALTER TABLE expenses ADD COLUMN voucher_no TEXT DEFAULT '';`);
  }
  if (!expCols.some((c) => c.name === 'is_locked')) {
    db.exec(`ALTER TABLE expenses ADD COLUMN is_locked INTEGER NOT NULL DEFAULT 0;`);
  }

  const empCols = db.prepare(`PRAGMA table_info(employees)`).all() as { name: string }[];
  if (!empCols.some((c) => c.name === 'absence_deduction')) {
    db.exec(`ALTER TABLE employees ADD COLUMN absence_deduction REAL NOT NULL DEFAULT 0;`);
  }

  const attCols = db.prepare(`PRAGMA table_info(attendance)`).all() as { name: string }[];
  if (!attCols.some((c) => c.name === 'deduction_amount')) {
    db.exec(`ALTER TABLE attendance ADD COLUMN deduction_amount REAL NOT NULL DEFAULT 0;`);
  }
  if (!attCols.some((c) => c.name === 'salary_payment_id')) {
    db.exec(`ALTER TABLE attendance ADD COLUMN salary_payment_id INTEGER;`);
  }

  seedInitialData();
}

function seedInitialData() {
  const adminEmail = process.env.SUPER_ADMIN_EMAIL?.trim().toLowerCase();
  const adminPassword = process.env.SUPER_ADMIN_PASSWORD?.trim();

  if (adminEmail) {
    const existingAdmin = db
      .prepare('SELECT id FROM users WHERE lower(email) = ?')
      .get(adminEmail);

    if (!existingAdmin && adminPassword) {
      db.prepare(
        `INSERT INTO users (tenant_id, name, email, password_hash, role, permissions)
         VALUES (NULL, ?, ?, ?, 'super_admin', '["*"]')`
      ).run('إدارة المنصة', adminEmail, hashPassword(adminPassword));
    }
  }

  const planCount = db.prepare('SELECT COUNT(*) as cnt FROM plans').get() as { cnt: number };
  if (planCount.cnt === 0) {
    db.prepare(
      `INSERT INTO plans (name, price_usd, max_users, max_products, description) VALUES
       ('الباقة الاحترافية', 50, 25, 50000, 'باقة شهرية متكاملة للمتاجر والمولات بسعة كبيرة ومزامنة تلقائية'),
       ('باقة المؤسسات', 95, 100, 200000, 'باقة موسعة للفروع المتعددة والأرشفة السحابية المتقدمة')`
    ).run();
  }

  if (process.env.SEED_DEMO_DATA !== 'true') return;

  const tenantCount = db.prepare('SELECT COUNT(*) as cnt FROM tenants').get() as { cnt: number };
  if (tenantCount.cnt > 0) return;

  const now = new Date();
  const in25Days = new Date(now.getTime() + 25 * 86400000).toISOString().slice(0, 10);
  const in5Days = new Date(now.getTime() + 5 * 86400000).toISOString().slice(0, 10);

  const insertTenant = db.prepare(
    `INSERT INTO tenants (slug, name, phone, address, usd_rate, show_usd, plan_id, status, subscription_end)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );

  const t1 = insertTenant.run(
    'al-safi-mall',
    'الصافي مول',
    '07701234567',
    'بغداد - المنصور - شارع 14 رمضان',
    1500,
    1,
    1,
    'active',
    in25Days
  ).lastInsertRowid as number;

  const t2 = insertTenant.run(
    'al-rabie-mall',
    'الربيعي مول',
    '07807654321',
    'بغداد - زيونة - شارع الربيعي',
    1500,
    1,
    1,
    'active',
    in5Days
  ).lastInsertRowid as number;

  // Users for الصافي مول
  const u1 = db
    .prepare(
      `INSERT INTO users (tenant_id, name, email, password_hash, role, permissions)
       VALUES (?, ?, ?, ?, 'manager', '["*"]')`
    )
    .run(t1, 'أحمد الصافي', 'manager@alsafi.iq', hashPassword('123456')).lastInsertRowid as number;

  const u2 = db
    .prepare(
      `INSERT INTO users (tenant_id, name, email, password_hash, role, permissions)
       VALUES (?, ?, ?, ?, 'employee', '["pos_cash","pos_installment","installment_collect","installment_create","inventory_access","expenses_access","reports_print","reprint"]')`
    )
    .run(t1, 'علي حسين', 'cashier@alsafi.iq', hashPassword('123456')).lastInsertRowid as number;

  // Users for الربيعي مول
  db.prepare(
    `INSERT INTO users (tenant_id, name, email, password_hash, role, permissions)
     VALUES (?, ?, ?, ?, 'manager', '["*"]')`
  ).run(t2, 'حيدر الربيعي', 'manager@alrabie.iq', hashPassword('123456'));

  // Products for الصافي مول
  const oldDate = new Date(now.getTime() - 45 * 86400000).toISOString();
  const recentDate = new Date(now.getTime() - 1 * 86400000).toISOString();
  const insertProduct = db.prepare(
    `INSERT INTO products (tenant_id, barcode, name, category, unit, buy_price, sell_price, installment_price, quantity, min_stock, reorder_qty, last_sold_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );

  const p1 = insertProduct.run(t1, '6281001001', 'تلفاز سامسونج 55 بوصة 4K', 'إلكترونيات', 'قطعة', 520000, 625000, 695000, 14, 4, 10, recentDate).lastInsertRowid as number;
  const p2 = insertProduct.run(t1, '6281001002', 'ثلاجة إل جي 18 قدم إنفرتر', 'أجهزة منزلية', 'قطعة', 680000, 790000, 875000, 3, 5, 8, recentDate).lastInsertRowid as number;
  const p3 = insertProduct.run(t1, '6281001003', 'سبلت جري 2 طن بارد حار', 'تكييف', 'قطعة', 590000, 695000, 775000, 8, 3, 6, recentDate).lastInsertRowid as number;
  const p4 = insertProduct.run(t1, '6281001004', 'غسالة بيكو أوتوماتيك 8 كغم', 'أجهزة منزلية', 'قطعة', 410000, 485000, 540000, 2, 4, 6, recentDate).lastInsertRowid as number;
  const p5 = insertProduct.run(t1, '6281001005', 'طباخ غاز 5 عيون إيطالي', 'مطبخ', 'قطعة', 290000, 355000, 395000, 11, 3, 5, oldDate).lastInsertRowid as number;
  const p6 = insertProduct.run(t1, '6281001006', 'موبايل آيفون 15 برو 256GB', 'موبايلات', 'قطعة', 1420000, 1580000, 1740000, 6, 2, 5, recentDate).lastInsertRowid as number;

  // Products for الربيعي مول (completely isolated)
  insertProduct.run(t2, '7701001001', 'عطر عود ملكي 100 مل', 'عطور', 'عبوة', 45000, 75000, 85000, 25, 5, 15, recentDate);
  insertProduct.run(t2, '7701001002', 'ساعة يد كلاسيك جلد', 'إكسسوارات', 'قطعة', 60000, 95000, 108000, 12, 4, 10, recentDate);

  // Customers for الصافي مول
  const c1 = db
    .prepare(
      `INSERT INTO customers (tenant_id, name, phone, address, id_number, doc_notes, guarantor_name, guarantor_phone, guarantor_id_number, guarantor_doc_notes, credit_limit)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      t1,
      'محمد جاسم الكعبي',
      '07712345678',
      'بغداد - الكرادة',
      '199012345678',
      'بطاقة وطنية + بطاقة سكن',
      'حسين جاسم الكعبي',
      '07719876543',
      '198765432109',
      'كفالة موظف + هوية دائرة',
      2500000
    ).lastInsertRowid as number;

  const c2 = db
    .prepare(
      `INSERT INTO customers (tenant_id, name, phone, address, id_number, doc_notes, guarantor_name, guarantor_phone, guarantor_id_number, guarantor_doc_notes, credit_limit)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      t1,
      'سجاد كريم الدليمي',
      '07811223344',
      'بغداد - اليرموك',
      '199255667788',
      'بطاقة وطنية',
      'كريم فاضل الدليمي',
      '07819988776',
      '196511223344',
      'تعهد خطي + بطاقة سكن',
      1500000
    ).lastInsertRowid as number;

  // Sample Cash Sale today
  const s1 = db
    .prepare(
      `INSERT INTO sales (tenant_id, receipt_no, customer_id, cashier_id, cashier_name, payment_type, total_amount, paid_amount, remaining_amount)
       VALUES (?, 'INV-1001', NULL, ?, 'علي حسين', 'cash', 625000, 625000, 0)`
    )
    .run(t1, u2).lastInsertRowid as number;
  db.prepare(
    `INSERT INTO sale_items (tenant_id, sale_id, product_id, product_name, barcode, qty, unit_price, buy_price, line_total)
     VALUES (?, ?, ?, 'تلفاز سامسونج 55 بوصة 4K', '6281001001', 1, 625000, 520000, 625000)`
  ).run(t1, s1, p1);

  // Sample Installment Sale
  const s2 = db
    .prepare(
      `INSERT INTO sales (tenant_id, receipt_no, customer_id, cashier_id, cashier_name, payment_type, total_amount, paid_amount, remaining_amount)
       VALUES (?, 'INV-1002', ?, ?, 'أحمد الصافي', 'installment', 790000, 190000, 600000)`
    )
    .run(t1, c1, u1).lastInsertRowid as number;
  db.prepare(
    `INSERT INTO sale_items (tenant_id, sale_id, product_id, product_name, barcode, qty, unit_price, buy_price, line_total)
     VALUES (?, ?, ?, 'ثلاجة إل جي 18 قدم إنفرتر', '6281001002', 1, 790000, 680000, 790000)`
  ).run(t1, s2, p2);

  const plan1 = db
    .prepare(
      `INSERT INTO installment_plans (tenant_id, sale_id, customer_id, total_amount, down_payment, remaining_amount, installment_count, interval_days, status)
       VALUES (?, ?, ?, 790000, 190000, 600000, 3, 30, 'active')`
    )
    .run(t1, s2, c1).lastInsertRowid as number;

  const pastDue = new Date(now.getTime() - 12 * 86400000).toISOString().slice(0, 10);
  const dueSoon = new Date(now.getTime() + 5 * 86400000).toISOString().slice(0, 10);
  const dueLater = new Date(now.getTime() + 35 * 86400000).toISOString().slice(0, 10);

  db.prepare(
    `INSERT INTO installment_schedules (tenant_id, plan_id, customer_id, due_date, amount, paid_amount, status)
     VALUES (?, ?, ?, ?, 200000, 0, 'overdue'),
            (?, ?, ?, ?, 200000, 0, 'pending'),
            (?, ?, ?, ?, 200000, 0, 'pending')`
  ).run(t1, plan1, c1, pastDue, t1, plan1, c1, dueSoon, t1, plan1, c1, dueLater);

  // Completed installment plan for Excel export demo
  const s3 = db
    .prepare(
      `INSERT INTO sales (tenant_id, receipt_no, customer_id, cashier_id, cashier_name, payment_type, total_amount, paid_amount, remaining_amount)
       VALUES (?, 'INV-0998', ?, ?, 'أحمد الصافي', 'installment', 485000, 485000, 0)`
    )
    .run(t1, c2, u1).lastInsertRowid as number;
  db.prepare(
    `INSERT INTO sale_items (tenant_id, sale_id, product_id, product_name, barcode, qty, unit_price, buy_price, line_total)
     VALUES (?, ?, ?, 'غسالة بيكو أوتوماتيك 8 كغم', '6281001004', 1, 485000, 410000, 485000)`
  ).run(t1, s3, p4);

  const plan2 = db
    .prepare(
      `INSERT INTO installment_plans (tenant_id, sale_id, customer_id, total_amount, down_payment, remaining_amount, installment_count, interval_days, status)
       VALUES (?, ?, ?, 485000, 185000, 0, 2, 30, 'paid')`
    )
    .run(t1, s3, c2).lastInsertRowid as number;
  db.prepare(
    `INSERT INTO installment_schedules (tenant_id, plan_id, customer_id, due_date, amount, paid_amount, status, paid_at, receipt_no)
     VALUES (?, ?, ?, ?, 150000, 150000, 'paid', datetime('now','-30 days'), 'REC-901'),
            (?, ?, ?, ?, 150000, 150000, 'paid', datetime('now','-2 days'), 'REC-945')`
  ).run(t1, plan2, c2, pastDue, t1, plan2, c2, dueSoon);

  // Employees & Expenses for الصافي مول
  db.prepare(
    `INSERT INTO employees (tenant_id, user_id, name, phone, position, base_salary)
     VALUES (?, ?, 'علي حسين', '07705554433', 'كاشير ومبيعات', 750000),
            (?, NULL, 'زهراء قاسم', '07716667788', 'مسؤولة مخزن', 650000)`
  ).run(t1, u2, t1);

  db.prepare(
    `INSERT INTO expenses (tenant_id, title, category, amount, notes, created_by)
     VALUES (?, 'مولدة الكهرباء - اشتراك أسبوعي', 'تشغيل', 65000, 'سحب 15 أمبير', 'أحمد الصافي'),
            (?, 'ضيافة وقرطاسية', 'نثرية', 25000, 'ورق رول كاشير', 'علي حسين')`
  ).run(t1, t1);

  db.prepare(
    `INSERT INTO shifts (tenant_id, cashier_id, cashier_name, opening_cash, cash_sales, installment_collections, expenses_total, expected_cash, status)
     VALUES (?, ?, 'علي حسين', 250000, 625000, 0, 25000, 850000, 'open')`
  ).run(t1, u2);

  db.prepare(
    `INSERT INTO notifications (tenant_id, title, message, type)
     VALUES (?, 'تنبيه نفاد المخزون', 'ثلاجة إل جي 18 قدم أوشكت على النفاد (الكمية: 3)', 'warning'),
            (?, 'قسط متأخر', 'يوجد قسط متأخر للعميل محمد جاسم الكعبي بمبلغ 200,000 د.ع', 'alert')`
  ).run(t1, t1);

  db.prepare(
    `INSERT INTO audit_logs (tenant_id, actor_email, action, details)
     VALUES (?, ?, 'تفعيل متجر', 'تفعيل اشتراك الصافي مول - الباقة الاحترافية'),
            (?, ?, 'تفعيل متجر', 'تفعيل اشتراك الربيعي مول - الباقة الاحترافية')`
  ).run(t1, adminEmail || 'system', t2, adminEmail || 'system');
}
