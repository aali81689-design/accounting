import crypto from 'node:crypto';
import pg, { type PoolClient, type QueryResult, type QueryResultRow } from 'pg';

// Parse PostgreSQL BIGINT (OID 20) as JS number for seamless ID/COUNT compatibility
pg.types.setTypeParser(20, (val: string) => Number(val));

const databaseUrl = process.env.DATABASE_URL?.trim();
if (!databaseUrl) {
  throw new Error(
    '[SECURITY FATAL] متغير البيئة DATABASE_URL غير مضبوط. يرجى إضافة رابط قاعدة بيانات Supabase PostgreSQL في Secrets.'
  );
}

const isLocalDb =
  databaseUrl.includes('localhost') ||
  databaseUrl.includes('127.0.0.1') ||
  databaseUrl.includes('sslmode=disable');

export const pool = new pg.Pool({
  connectionString: databaseUrl,
  ssl: isLocalDb ? false : { rejectUnauthorized: false },
  max: 10,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000,
});

export async function query<T extends QueryResultRow = any>(
  sql: string,
  params: any[] = []
): Promise<QueryResult<T>> {
  return pool.query<T>(sql, params);
}

export async function queryOne<T extends QueryResultRow = any>(
  sql: string,
  params: any[] = []
): Promise<T | undefined> {
  const res = await pool.query<T>(sql, params);
  return res.rows[0];
}

export async function queryAll<T extends QueryResultRow = any>(
  sql: string,
  params: any[] = []
): Promise<T[]> {
  const res = await pool.query<T>(sql, params);
  return res.rows;
}

export async function withTransaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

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

export async function initDatabase(): Promise<void> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS plans (
      id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      name TEXT NOT NULL,
      price_usd DOUBLE PRECISION NOT NULL DEFAULT 50,
      max_users INTEGER NOT NULL DEFAULT 25,
      max_products INTEGER NOT NULL DEFAULT 50000,
      description TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );

    CREATE TABLE IF NOT EXISTS tenants (
      id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      slug TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      logo_url TEXT NOT NULL DEFAULT '',
      phone TEXT NOT NULL DEFAULT '',
      address TEXT NOT NULL DEFAULT '',
      usd_rate DOUBLE PRECISION NOT NULL DEFAULT 1500,
      show_usd INTEGER NOT NULL DEFAULT 1,
      plan_id BIGINT REFERENCES plans(id) ON DELETE SET NULL,
      status TEXT NOT NULL DEFAULT 'active',
      subscription_end TEXT NOT NULL,
      grace_end TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );

    CREATE TABLE IF NOT EXISTS users (
      id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      tenant_id BIGINT REFERENCES tenants(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'employee',
      permissions TEXT NOT NULL DEFAULT '["pos","installments","inventory_write"]',
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );

    CREATE TABLE IF NOT EXISTS otp_codes (
      id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      email TEXT NOT NULL,
      code TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      used INTEGER NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      tenant_id BIGINT REFERENCES tenants(id) ON DELETE SET NULL,
      actor_email TEXT NOT NULL,
      action TEXT NOT NULL,
      details TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );

    CREATE TABLE IF NOT EXISTS product_images (
      id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      tenant_id BIGINT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      mime_type TEXT NOT NULL,
      data BYTEA NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );

    CREATE TABLE IF NOT EXISTS products (
      id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      tenant_id BIGINT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      barcode TEXT NOT NULL,
      name TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'عام',
      unit TEXT NOT NULL DEFAULT 'قطعة',
      buy_price DOUBLE PRECISION NOT NULL DEFAULT 0,
      sell_price DOUBLE PRECISION NOT NULL DEFAULT 0,
      installment_price DOUBLE PRECISION NOT NULL DEFAULT 0,
      quantity INTEGER NOT NULL DEFAULT 0,
      min_stock INTEGER NOT NULL DEFAULT 5,
      reorder_qty INTEGER NOT NULL DEFAULT 20,
      image_url TEXT NOT NULL DEFAULT '',
      is_public INTEGER NOT NULL DEFAULT 1,
      last_sold_at TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      UNIQUE(tenant_id, barcode)
    );

    CREATE TABLE IF NOT EXISTS customers (
      id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      tenant_id BIGINT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      phone TEXT NOT NULL,
      address TEXT NOT NULL DEFAULT '',
      id_number TEXT NOT NULL DEFAULT '',
      doc_notes TEXT NOT NULL DEFAULT '',
      guarantor_name TEXT NOT NULL DEFAULT '',
      guarantor_phone TEXT NOT NULL DEFAULT '',
      guarantor_id_number TEXT NOT NULL DEFAULT '',
      guarantor_doc_notes TEXT NOT NULL DEFAULT '',
      credit_limit DOUBLE PRECISION NOT NULL DEFAULT 2000000,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );

    CREATE TABLE IF NOT EXISTS sales (
      id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      tenant_id BIGINT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      client_offline_id TEXT,
      receipt_no TEXT NOT NULL,
      customer_id BIGINT REFERENCES customers(id) ON DELETE SET NULL,
      cashier_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
      cashier_name TEXT NOT NULL DEFAULT '',
      payment_type TEXT NOT NULL DEFAULT 'cash',
      buyer_name TEXT NOT NULL DEFAULT '',
      buyer_phone TEXT NOT NULL DEFAULT '',
      warranty_period TEXT NOT NULL DEFAULT '',
      total_amount DOUBLE PRECISION NOT NULL DEFAULT 0,
      paid_amount DOUBLE PRECISION NOT NULL DEFAULT 0,
      remaining_amount DOUBLE PRECISION NOT NULL DEFAULT 0,
      discount DOUBLE PRECISION NOT NULL DEFAULT 0,
      notes TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      UNIQUE(tenant_id, client_offline_id)
    );

    CREATE TABLE IF NOT EXISTS sale_items (
      id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      tenant_id BIGINT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      sale_id BIGINT NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
      product_id BIGINT REFERENCES products(id) ON DELETE SET NULL,
      product_name TEXT NOT NULL,
      barcode TEXT NOT NULL DEFAULT '',
      qty INTEGER NOT NULL DEFAULT 1,
      unit_price DOUBLE PRECISION NOT NULL DEFAULT 0,
      buy_price DOUBLE PRECISION NOT NULL DEFAULT 0,
      line_total DOUBLE PRECISION NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS installment_plans (
      id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      tenant_id BIGINT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      sale_id BIGINT REFERENCES sales(id) ON DELETE CASCADE,
      customer_id BIGINT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
      total_amount DOUBLE PRECISION NOT NULL,
      down_payment DOUBLE PRECISION NOT NULL DEFAULT 0,
      remaining_amount DOUBLE PRECISION NOT NULL,
      installment_count INTEGER NOT NULL DEFAULT 1,
      interval_days INTEGER NOT NULL DEFAULT 30,
      status TEXT NOT NULL DEFAULT 'active',
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );

    CREATE TABLE IF NOT EXISTS installment_schedules (
      id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      tenant_id BIGINT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      plan_id BIGINT NOT NULL REFERENCES installment_plans(id) ON DELETE CASCADE,
      customer_id BIGINT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
      due_date TEXT NOT NULL,
      amount DOUBLE PRECISION NOT NULL,
      paid_amount DOUBLE PRECISION NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'pending',
      paid_at TEXT,
      receipt_no TEXT
    );

    CREATE TABLE IF NOT EXISTS installment_payments (
      id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      tenant_id BIGINT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      plan_id BIGINT NOT NULL REFERENCES installment_plans(id) ON DELETE CASCADE,
      customer_id BIGINT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
      receipt_no TEXT NOT NULL,
      amount DOUBLE PRECISION NOT NULL,
      remaining_after DOUBLE PRECISION NOT NULL DEFAULT 0,
      cashier_name TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );

    CREATE TABLE IF NOT EXISTS employees (
      id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      tenant_id BIGINT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      user_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
      name TEXT NOT NULL,
      phone TEXT NOT NULL DEFAULT '',
      position TEXT NOT NULL DEFAULT 'موظف مبيعات',
      base_salary DOUBLE PRECISION NOT NULL DEFAULT 0,
      absence_deduction DOUBLE PRECISION NOT NULL DEFAULT 0,
      hire_date TEXT NOT NULL DEFAULT (CURRENT_DATE::text),
      status TEXT NOT NULL DEFAULT 'active'
    );

    CREATE TABLE IF NOT EXISTS attendance (
      id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      tenant_id BIGINT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      employee_id BIGINT NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
      date TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'present',
      deduction_amount DOUBLE PRECISION NOT NULL DEFAULT 0,
      salary_payment_id BIGINT,
      notes TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );

    CREATE TABLE IF NOT EXISTS employee_deductions (
      id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      tenant_id BIGINT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      employee_id BIGINT NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
      amount DOUBLE PRECISION NOT NULL,
      reason TEXT NOT NULL DEFAULT '',
      date TEXT NOT NULL DEFAULT (CURRENT_DATE::text),
      salary_payment_id BIGINT,
      created_by TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );

    CREATE TABLE IF NOT EXISTS salary_payments (
      id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      tenant_id BIGINT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      employee_id BIGINT NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
      period_month TEXT NOT NULL,
      base_salary DOUBLE PRECISION NOT NULL DEFAULT 0,
      absence_days INTEGER NOT NULL DEFAULT 0,
      absence_deduction_total DOUBLE PRECISION NOT NULL DEFAULT 0,
      manual_deduction_total DOUBLE PRECISION NOT NULL DEFAULT 0,
      net_salary DOUBLE PRECISION NOT NULL DEFAULT 0,
      voucher_no TEXT NOT NULL,
      notes TEXT NOT NULL DEFAULT '',
      print_count INTEGER NOT NULL DEFAULT 1,
      is_locked INTEGER NOT NULL DEFAULT 1,
      issued_by TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      UNIQUE(tenant_id, employee_id, period_month)
    );

    CREATE TABLE IF NOT EXISTS expenses (
      id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      tenant_id BIGINT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      voucher_no TEXT NOT NULL DEFAULT '',
      title TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'نثرية',
      amount DOUBLE PRECISION NOT NULL DEFAULT 0,
      receipt_image TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      is_locked INTEGER NOT NULL DEFAULT 0,
      created_by TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );

    CREATE TABLE IF NOT EXISTS shifts (
      id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      tenant_id BIGINT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      cashier_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
      cashier_name TEXT NOT NULL DEFAULT '',
      opened_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      closed_at TIMESTAMPTZ,
      opening_cash DOUBLE PRECISION NOT NULL DEFAULT 0,
      cash_sales DOUBLE PRECISION NOT NULL DEFAULT 0,
      installment_collections DOUBLE PRECISION NOT NULL DEFAULT 0,
      expenses_total DOUBLE PRECISION NOT NULL DEFAULT 0,
      expected_cash DOUBLE PRECISION NOT NULL DEFAULT 0,
      actual_cash DOUBLE PRECISION,
      variance DOUBLE PRECISION,
      status TEXT NOT NULL DEFAULT 'open'
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      tenant_id BIGINT REFERENCES tenants(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      type TEXT NOT NULL DEFAULT 'info',
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
  `);

  await seedInitialData();
}

async function seedInitialData(): Promise<void> {
  const adminEmail = process.env.SUPER_ADMIN_EMAIL?.trim().toLowerCase();
  const adminPassword = process.env.SUPER_ADMIN_PASSWORD?.trim();

  if (adminEmail && adminPassword) {
    const existingAdmin = await queryOne<{ id: number; password_hash: string }>(
      'SELECT id, password_hash FROM users WHERE LOWER(email) = $1',
      [adminEmail]
    );
    if (!existingAdmin) {
      await query(
        `INSERT INTO users (tenant_id, name, email, password_hash, role, permissions)
         VALUES (NULL, $1, $2, $3, 'super_admin', '["*"]')`,
        ['إدارة المنصة', adminEmail, hashPassword(adminPassword)]
      );
    } else if (!verifyPassword(adminPassword, existingAdmin.password_hash)) {
      await query(
        `UPDATE users SET password_hash = $1, role = 'super_admin', is_active = 1 WHERE id = $2`,
        [hashPassword(adminPassword), existingAdmin.id]
      );
    }
  }

  const planCount = await queryOne<{ cnt: number }>('SELECT COUNT(*) as cnt FROM plans');
  if (!planCount || planCount.cnt === 0) {
    await query(
      `INSERT INTO plans (name, price_usd, max_users, max_products, description) VALUES
       ('الباقة الاحترافية', 50, 25, 50000, 'باقة شهرية متكاملة للمتاجر والمولات بسعة كبيرة ومزامنة تلقائية'),
       ('باقة المؤسسات', 95, 100, 200000, 'باقة موسعة للفروع المتعددة والأرشفة السحابية المتقدمة')`
    );
  }
}
