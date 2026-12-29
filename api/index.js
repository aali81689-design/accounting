// server/index.ts
import "dotenv/config";
import express from "express";
import cors from "cors";
import helmet from "helmet";
import rateLimit2 from "express-rate-limit";
import path from "node:path";
import fs from "node:fs";

// server/db.ts
import crypto from "node:crypto";
import pg from "pg";
pg.types.setTypeParser(20, (val) => Number(val));
var databaseUrl = process.env.DATABASE_URL?.trim();
if (!databaseUrl) {
  throw new Error(
    "[SECURITY FATAL] \u0645\u062A\u063A\u064A\u0631 \u0627\u0644\u0628\u064A\u0626\u0629 DATABASE_URL \u063A\u064A\u0631 \u0645\u0636\u0628\u0648\u0637. \u064A\u0631\u062C\u0649 \u0625\u0636\u0627\u0641\u0629 \u0631\u0627\u0628\u0637 \u0642\u0627\u0639\u062F\u0629 \u0628\u064A\u0627\u0646\u0627\u062A Supabase PostgreSQL \u0641\u064A Secrets."
  );
}
var isLocalDb = databaseUrl.includes("localhost") || databaseUrl.includes("127.0.0.1") || databaseUrl.includes("sslmode=disable");
var pool = new pg.Pool({
  connectionString: databaseUrl,
  ssl: isLocalDb ? false : { rejectUnauthorized: false },
  max: 10,
  idleTimeoutMillis: 3e4,
  connectionTimeoutMillis: 1e4
});
async function query(sql, params = []) {
  return pool.query(sql, params);
}
async function queryOne(sql, params = []) {
  const res = await pool.query(sql, params);
  return res.rows[0];
}
async function queryAll(sql, params = []) {
  const res = await pool.query(sql, params);
  return res.rows;
}
async function withTransaction(fn) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}
function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${hash}`;
}
function verifyPassword(password, stored) {
  const [salt, key] = stored.split(":");
  if (!salt || !key) return false;
  const hashBuffer = crypto.scryptSync(password, salt, 64);
  const keyBuffer = Buffer.from(key, "hex");
  if (hashBuffer.length !== keyBuffer.length) return false;
  return crypto.timingSafeEqual(hashBuffer, keyBuffer);
}
async function initDatabase() {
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
      category TEXT NOT NULL DEFAULT '\u0639\u0627\u0645',
      unit TEXT NOT NULL DEFAULT '\u0642\u0637\u0639\u0629',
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
      position TEXT NOT NULL DEFAULT '\u0645\u0648\u0638\u0641 \u0645\u0628\u064A\u0639\u0627\u062A',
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
      category TEXT NOT NULL DEFAULT '\u0646\u062B\u0631\u064A\u0629',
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
async function seedInitialData() {
  const adminEmail = process.env.SUPER_ADMIN_EMAIL?.trim().toLowerCase();
  const adminPassword = process.env.SUPER_ADMIN_PASSWORD?.trim();
  if (adminEmail && adminPassword) {
    const existingAdmin = await queryOne(
      "SELECT id, password_hash FROM users WHERE LOWER(email) = $1",
      [adminEmail]
    );
    if (!existingAdmin) {
      await query(
        `INSERT INTO users (tenant_id, name, email, password_hash, role, permissions)
         VALUES (NULL, $1, $2, $3, 'super_admin', '["*"]')`,
        ["\u0625\u062F\u0627\u0631\u0629 \u0627\u0644\u0645\u0646\u0635\u0629", adminEmail, hashPassword(adminPassword)]
      );
    } else if (!verifyPassword(adminPassword, existingAdmin.password_hash)) {
      await query(
        `UPDATE users SET password_hash = $1, role = 'super_admin', is_active = 1 WHERE id = $2`,
        [hashPassword(adminPassword), existingAdmin.id]
      );
    }
  }
  const planCount = await queryOne("SELECT COUNT(*) as cnt FROM plans");
  if (!planCount || planCount.cnt === 0) {
    await query(
      `INSERT INTO plans (name, price_usd, max_users, max_products, description) VALUES
       ('\u0627\u0644\u0628\u0627\u0642\u0629 \u0627\u0644\u0627\u062D\u062A\u0631\u0627\u0641\u064A\u0629', 50, 25, 50000, '\u0628\u0627\u0642\u0629 \u0634\u0647\u0631\u064A\u0629 \u0645\u062A\u0643\u0627\u0645\u0644\u0629 \u0644\u0644\u0645\u062A\u0627\u062C\u0631 \u0648\u0627\u0644\u0645\u0648\u0644\u0627\u062A \u0628\u0633\u0639\u0629 \u0643\u0628\u064A\u0631\u0629 \u0648\u0645\u0632\u0627\u0645\u0646\u0629 \u062A\u0644\u0642\u0627\u0626\u064A\u0629'),
       ('\u0628\u0627\u0642\u0629 \u0627\u0644\u0645\u0624\u0633\u0633\u0627\u062A', 95, 100, 200000, '\u0628\u0627\u0642\u0629 \u0645\u0648\u0633\u0639\u0629 \u0644\u0644\u0641\u0631\u0648\u0639 \u0627\u0644\u0645\u062A\u0639\u062F\u062F\u0629 \u0648\u0627\u0644\u0623\u0631\u0634\u0641\u0629 \u0627\u0644\u0633\u062D\u0627\u0628\u064A\u0629 \u0627\u0644\u0645\u062A\u0642\u062F\u0645\u0629')`
    );
  }
}

// server/routes/auth.ts
import crypto3 from "node:crypto";
import { Router } from "express";
import rateLimit from "express-rate-limit";

// server/auth.ts
import crypto2 from "node:crypto";
var rawSecret = process.env.MUHASABI_SECRET?.trim();
if (!rawSecret || rawSecret.length < 32) {
  throw new Error(
    "[SECURITY FATAL] \u0645\u062A\u063A\u064A\u0631 \u0627\u0644\u0628\u064A\u0626\u0629 MUHASABI_SECRET \u063A\u064A\u0631 \u0645\u0636\u0628\u0648\u0637 \u0623\u0648 \u0642\u0635\u064A\u0631 \u062C\u062F\u0627\u064B (\u064A\u062C\u0628 \u0623\u0646 \u064A\u0643\u0648\u0646 32 \u062D\u0631\u0641\u0627\u064B \u0639\u0644\u0649 \u0627\u0644\u0623\u0642\u0644)."
  );
}
var TOKEN_SECRET = rawSecret;
var rawSuperAdminEmail = process.env.SUPER_ADMIN_EMAIL?.trim().toLowerCase();
if (!rawSuperAdminEmail) {
  throw new Error(
    "[SECURITY FATAL] \u0645\u062A\u063A\u064A\u0631 \u0627\u0644\u0628\u064A\u0626\u0629 SUPER_ADMIN_EMAIL \u063A\u064A\u0631 \u0645\u0636\u0628\u0648\u0637. \u064A\u0631\u062C\u0649 \u0625\u0636\u0627\u0641\u062A\u0647 \u0641\u064A \u0645\u0644\u0641 .env \u0623\u0648 \u0625\u0639\u062F\u0627\u062F\u0627\u062A \u0627\u0644\u0627\u0633\u062A\u0636\u0627\u0641\u0629."
  );
}
var SUPER_ADMIN_EMAIL = rawSuperAdminEmail;
function asyncHandler(fn) {
  return (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}
function signToken(payload) {
  const data = Buffer.from(
    JSON.stringify({ ...payload, exp: Date.now() + 7 * 24 * 60 * 60 * 1e3 })
  ).toString("base64url");
  const sig = crypto2.createHmac("sha256", TOKEN_SECRET).update(data).digest("base64url");
  return `${data}.${sig}`;
}
function verifyToken(token) {
  try {
    const parts = token.split(".");
    if (parts.length !== 2) return null;
    const [data, sig] = parts;
    if (!data || !sig) return null;
    const expected = crypto2.createHmac("sha256", TOKEN_SECRET).update(data).digest("base64url");
    const sigBuf = Buffer.from(sig);
    const expBuf = Buffer.from(expected);
    if (sigBuf.length !== expBuf.length || !crypto2.timingSafeEqual(sigBuf, expBuf)) {
      return null;
    }
    const parsed = JSON.parse(Buffer.from(data, "base64url").toString("utf8"));
    if (!parsed.exp || Date.now() > parsed.exp) return null;
    return parsed;
  } catch {
    return null;
  }
}
var requireAuth = asyncHandler(
  async (req, res, next) => {
    const header = req.headers.authorization || "";
    const token = header.startsWith("Bearer ") ? header.slice(7) : "";
    const user = verifyToken(token);
    if (!user) {
      return res.status(401).json({ error: "\u063A\u064A\u0631 \u0645\u0635\u0631\u062D \u0628\u0627\u0644\u062F\u062E\u0648\u0644\u060C \u064A\u0631\u062C\u0649 \u062A\u0633\u062C\u064A\u0644 \u0627\u0644\u062F\u062E\u0648\u0644 \u0645\u062C\u062F\u062F\u0627\u064B" });
    }
    const dbUser = await queryOne(
      "SELECT id, tenant_id, name, email, role, permissions, is_active FROM users WHERE id = $1",
      [user.id]
    );
    if (!dbUser || !dbUser.is_active) {
      return res.status(401).json({ error: "\u062A\u0645 \u062A\u0639\u0637\u064A\u0644 \u0627\u0644\u062D\u0633\u0627\u0628 \u0623\u0648 \u0627\u0646\u062A\u0647\u062A \u0627\u0644\u062C\u0644\u0633\u0629\u060C \u064A\u0631\u062C\u0649 \u062A\u0633\u062C\u064A\u0644 \u0627\u0644\u062F\u062E\u0648\u0644 \u0645\u062C\u062F\u062F\u0627\u064B" });
    }
    req.user = {
      id: dbUser.id,
      tenant_id: dbUser.tenant_id,
      tenant_slug: user.tenant_slug ?? null,
      name: dbUser.name,
      email: dbUser.email,
      role: dbUser.role,
      permissions: JSON.parse(dbUser.permissions || "[]")
    };
    next();
  }
);
function requireSuperAdmin(req, res, next) {
  if (!req.user || req.user.role !== "super_admin" || req.user.email.toLowerCase() !== SUPER_ADMIN_EMAIL.toLowerCase()) {
    return res.status(403).json({ error: "\u0635\u0644\u0627\u062D\u064A\u0629 \u062D\u0635\u0631\u064A\u0629 \u0644\u0625\u062F\u0627\u0631\u0629 \u0627\u0644\u0627\u0634\u062A\u0631\u0627\u0643\u0627\u062A \u0641\u0642\u0637" });
  }
  next();
}
var requireTenant = asyncHandler(
  async (req, res, next) => {
    if (!req.user || !req.user.tenant_id) {
      return res.status(403).json({ error: "\u0627\u0644\u0648\u0635\u0648\u0644 \u0645\u0642\u062A\u0635\u0631 \u0639\u0644\u0649 \u0645\u0633\u062A\u062E\u062F\u0645\u064A \u0627\u0644\u0645\u062A\u062C\u0631" });
    }
    const tenant = await queryOne("SELECT id, status, subscription_end, grace_end FROM tenants WHERE id = $1", [
      req.user.tenant_id
    ]);
    if (!tenant) {
      return res.status(404).json({ error: "\u0627\u0644\u0645\u062A\u062C\u0631 \u063A\u064A\u0631 \u0645\u0648\u062C\u0648\u062F" });
    }
    const today = (/* @__PURE__ */ new Date()).toISOString().slice(0, 10);
    let effectiveStatus = tenant.status;
    if (effectiveStatus === "active" && tenant.subscription_end < today) {
      const subEnd = new Date(tenant.subscription_end);
      const graceEnd = new Date(subEnd.getTime() + 3 * 864e5).toISOString().slice(0, 10);
      if (today <= graceEnd) {
        effectiveStatus = "grace_readonly";
        await query("UPDATE tenants SET status = $1, grace_end = $2 WHERE id = $3", [
          "grace_readonly",
          graceEnd,
          tenant.id
        ]);
      } else {
        effectiveStatus = "expired";
        await query("UPDATE tenants SET status = $1, grace_end = $2 WHERE id = $3", [
          "expired",
          graceEnd,
          tenant.id
        ]);
      }
    }
    if (effectiveStatus === "suspended" || effectiveStatus === "expired") {
      return res.status(403).json({
        error: effectiveStatus === "suspended" ? "\u062A\u0645 \u0625\u064A\u0642\u0627\u0641 \u0627\u0634\u062A\u0631\u0627\u0643 \u0627\u0644\u0645\u062A\u062C\u0631 \u0645\u0624\u0642\u062A\u0627\u064B. \u064A\u0631\u062C\u0649 \u0627\u0644\u062A\u0648\u0627\u0635\u0644 \u0644\u062A\u062C\u062F\u064A\u062F \u0627\u0644\u0627\u0634\u062A\u0631\u0627\u0643." : "\u0627\u0646\u062A\u0647\u0649 \u0627\u0634\u062A\u0631\u0627\u0643 \u0627\u0644\u0645\u062A\u062C\u0631 \u0648\u0641\u062A\u0631\u0629 \u0627\u0644\u0633\u0645\u0627\u062D. \u064A\u0631\u062C\u0649 \u062A\u062C\u062F\u064A\u062F \u0627\u0644\u0627\u0634\u062A\u0631\u0627\u0643 \u0644\u0644\u0645\u062A\u0627\u0628\u0639\u0629.",
        subscription_status: effectiveStatus
      });
    }
    if (effectiveStatus === "grace_readonly" && req.method !== "GET") {
      return res.status(403).json({
        error: "\u0627\u0644\u0645\u062A\u062C\u0631 \u0641\u064A \u0641\u062A\u0631\u0629 \u0633\u0645\u0627\u062D (\u0642\u0631\u0627\u0621\u0629 \u0641\u0642\u0637 \u0644\u0645\u062F\u0629 3 \u0623\u064A\u0627\u0645). \u064A\u0631\u062C\u0649 \u062A\u062C\u062F\u064A\u062F \u0627\u0644\u0627\u0634\u062A\u0631\u0627\u0643 \u0644\u0625\u062C\u0631\u0627\u0621 \u0639\u0645\u0644\u064A\u0627\u062A \u062C\u062F\u064A\u062F\u0629.",
        subscription_status: "grace_readonly"
      });
    }
    req.tenantStatus = effectiveStatus;
    next();
  }
);
function requireManager(req, res, next) {
  if (!req.user || req.user.role !== "manager") {
    return res.status(403).json({ error: "\u0647\u0630\u0647 \u0627\u0644\u0639\u0645\u0644\u064A\u0629 \u0645\u062A\u0627\u062D\u0629 \u0644\u0645\u062F\u064A\u0631 \u0627\u0644\u0645\u062A\u062C\u0631 \u0641\u0642\u0637" });
  }
  next();
}

// server/routes/auth.ts
var router = Router();
var authLimiter = rateLimit({
  windowMs: 15 * 60 * 1e3,
  max: 12,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "\u062A\u0645 \u062A\u062C\u0627\u0648\u0632 \u0639\u062F\u062F \u0645\u062D\u0627\u0648\u0644\u0627\u062A \u062A\u0633\u062C\u064A\u0644 \u0627\u0644\u062F\u062E\u0648\u0644 \u0627\u0644\u0645\u0633\u0645\u0648\u062D \u0628\u0647\u0627. \u064A\u0631\u062C\u0649 \u0627\u0644\u0645\u062D\u0627\u0648\u0644\u0629 \u0628\u0639\u062F 15 \u062F\u0642\u064A\u0642\u0629." }
});
router.get(
  "/store-info/:slug",
  asyncHandler(async (req, res) => {
    const tenant = await queryOne(
      "SELECT id, slug, name, logo_url, status FROM tenants WHERE slug = $1",
      [req.params.slug]
    );
    if (!tenant) {
      return res.status(404).json({ error: "\u0627\u0644\u0645\u062A\u062C\u0631 \u063A\u064A\u0631 \u0645\u0648\u062C\u0648\u062F" });
    }
    res.json(tenant);
  })
);
router.post(
  "/login",
  authLimiter,
  asyncHandler(async (req, res) => {
    const { email, password, tenant_slug } = req.body || {};
    if (!email || !password) {
      return res.status(400).json({ error: "\u064A\u0631\u062C\u0649 \u0625\u062F\u062E\u0627\u0644 \u0627\u0644\u0628\u0631\u064A\u062F \u0627\u0644\u0625\u0644\u0643\u062A\u0631\u0648\u0646\u064A \u0648\u0643\u0644\u0645\u0629 \u0627\u0644\u0645\u0631\u0648\u0631" });
    }
    const normalizedEmail = String(email).trim().toLowerCase();
    const user = await queryOne("SELECT * FROM users WHERE LOWER(email) = $1", [normalizedEmail]);
    if (!user || !verifyPassword(String(password), user.password_hash)) {
      return res.status(401).json({ error: "\u0628\u064A\u0627\u0646\u0627\u062A \u0627\u0644\u062F\u062E\u0648\u0644 \u063A\u064A\u0631 \u0635\u062D\u064A\u062D\u0629" });
    }
    if (!user.is_active) {
      return res.status(403).json({ error: "\u062A\u0645 \u062A\u0639\u0637\u064A\u0644 \u0647\u0630\u0627 \u0627\u0644\u062D\u0633\u0627\u0628. \u064A\u0631\u062C\u0649 \u0645\u0631\u0627\u062C\u0639\u0629 \u0645\u062F\u064A\u0631 \u0627\u0644\u0645\u062A\u062C\u0631." });
    }
    if (user.role === "super_admin" && normalizedEmail === SUPER_ADMIN_EMAIL.toLowerCase()) {
      const code = String(crypto3.randomInt(1e5, 999999));
      const expiresAt = new Date(Date.now() + 10 * 60 * 1e3).toISOString();
      await query("INSERT INTO otp_codes (email, code, expires_at) VALUES ($1, $2, $3)", [
        normalizedEmail,
        code,
        expiresAt
      ]);
      if (process.env.NODE_ENV !== "production") {
        console.log(`[\u0646\u0638\u0627\u0645 \u0645\u062D\u0627\u0633\u0628\u064A - \u0631\u0645\u0632 \u0627\u0644\u062A\u062D\u0642\u0642 \u0627\u0644\u062B\u0646\u0627\u0626\u064A OTP] \u0644\u0644\u0628\u0631\u064A\u062F ${normalizedEmail}: ${code}`);
      }
      return res.json({
        requires_otp: true,
        email: normalizedEmail,
        dev_otp_hint: process.env.NODE_ENV !== "production" ? code : void 0,
        message: "\u062A\u0645 \u0625\u0631\u0633\u0627\u0644 \u0631\u0645\u0632 \u0627\u0644\u062A\u062D\u0642\u0642 \u0627\u0644\u062B\u0646\u0627\u0626\u064A \u0625\u0644\u0649 \u0628\u0631\u064A\u062F\u0643 \u0627\u0644\u0625\u0644\u0643\u062A\u0631\u0648\u0646\u064A \u0627\u0644\u0645\u0639\u062A\u0645\u062F"
      });
    }
    if (!user.tenant_id) {
      return res.status(403).json({ error: "\u062D\u0633\u0627\u0628 \u063A\u064A\u0631 \u0645\u0631\u062A\u0628\u0637 \u0628\u0645\u062A\u062C\u0631" });
    }
    const tenant = await queryOne("SELECT * FROM tenants WHERE id = $1", [user.tenant_id]);
    if (!tenant) {
      return res.status(404).json({ error: "\u0627\u0644\u0645\u062A\u062C\u0631 \u063A\u064A\u0631 \u0645\u0648\u062C\u0648\u062F" });
    }
    if (tenant_slug && tenant.slug !== tenant_slug) {
      return res.status(403).json({ error: "\u0647\u0630\u0627 \u0627\u0644\u062D\u0633\u0627\u0628 \u0644\u0627 \u064A\u0646\u062A\u0645\u064A \u0625\u0644\u0649 \u0647\u0630\u0627 \u0627\u0644\u0645\u062A\u062C\u0631" });
    }
    if (tenant.status === "suspended" || tenant.status === "expired") {
      return res.status(403).json({
        error: tenant.status === "suspended" ? "\u062A\u0645 \u0625\u064A\u0642\u0627\u0641 \u0627\u0634\u062A\u0631\u0627\u0643 \u0627\u0644\u0645\u062A\u062C\u0631. \u064A\u0631\u062C\u0649 \u0627\u0644\u062A\u0648\u0627\u0635\u0644 \u0644\u062A\u062C\u062F\u064A\u062F \u0627\u0644\u0627\u0634\u062A\u0631\u0627\u0643." : "\u0627\u0646\u062A\u0647\u062A \u0635\u0644\u0627\u062D\u064A\u0629 \u0627\u0634\u062A\u0631\u0627\u0643 \u0627\u0644\u0645\u062A\u062C\u0631."
      });
    }
    const authUser = {
      id: user.id,
      tenant_id: user.tenant_id,
      tenant_slug: tenant.slug,
      name: user.name,
      email: user.email,
      role: user.role,
      permissions: JSON.parse(user.permissions || "[]")
    };
    const token = signToken(authUser);
    res.json({ token, user: authUser, tenant });
  })
);
router.post(
  "/verify-otp",
  authLimiter,
  asyncHandler(async (req, res) => {
    const { email, code } = req.body || {};
    const normalizedEmail = String(email || "").trim().toLowerCase();
    if (normalizedEmail !== SUPER_ADMIN_EMAIL.toLowerCase()) {
      return res.status(403).json({ error: "\u063A\u064A\u0631 \u0645\u0635\u0631\u062D" });
    }
    const otp = await queryOne(
      `SELECT * FROM otp_codes
       WHERE email = $1 AND code = $2 AND used = 0
       ORDER BY id DESC LIMIT 1`,
      [normalizedEmail, String(code || "").trim()]
    );
    if (!otp || otp.expires_at < (/* @__PURE__ */ new Date()).toISOString()) {
      return res.status(401).json({ error: "\u0631\u0645\u0632 \u0627\u0644\u062A\u062D\u0642\u0642 \u063A\u064A\u0631 \u0635\u062D\u064A\u062D \u0623\u0648 \u0645\u0646\u062A\u0647\u064A \u0627\u0644\u0635\u0644\u0627\u062D\u064A\u0629" });
    }
    const user = await queryOne("SELECT * FROM users WHERE LOWER(email) = $1 AND is_active = 1", [
      normalizedEmail
    ]);
    if (!user) {
      return res.status(401).json({ error: "\u0627\u0644\u062D\u0633\u0627\u0628 \u063A\u064A\u0631 \u0645\u0648\u062C\u0648\u062F \u0623\u0648 \u0645\u0639\u0637\u0644" });
    }
    await query("UPDATE otp_codes SET used = 1 WHERE id = $1", [otp.id]);
    const authUser = {
      id: user.id,
      tenant_id: null,
      tenant_slug: null,
      name: user.name,
      email: user.email,
      role: "super_admin",
      permissions: ["*"]
    };
    const token = signToken(authUser);
    await query(
      "INSERT INTO audit_logs (tenant_id, actor_email, action, details) VALUES (NULL, $1, $2, $3)",
      [normalizedEmail, "\u062A\u0633\u062C\u064A\u0644 \u062F\u062E\u0648\u0644 \u0625\u062F\u0627\u0631\u064A", "\u062A\u0645 \u0627\u0644\u062A\u062D\u0642\u0642 \u0627\u0644\u062B\u0646\u0627\u0626\u064A \u0628\u0646\u062C\u0627\u062D"]
    );
    res.json({ token, user: authUser });
  })
);
router.get(
  "/me",
  requireAuth,
  asyncHandler(async (req, res) => {
    const user = req.user;
    let tenant = null;
    if (user.tenant_id) {
      tenant = await queryOne("SELECT * FROM tenants WHERE id = $1", [user.tenant_id]);
    }
    res.json({ user, tenant });
  })
);
var auth_default = router;

// server/routes/admin.ts
import { Router as Router2 } from "express";
var router2 = Router2();
router2.use(requireAuth, requireSuperAdmin);
router2.get(
  "/overview",
  asyncHandler(async (_req, res) => {
    const stores = await queryAll(
      `SELECT t.*, p.name as plan_name, p.price_usd,
        (SELECT COUNT(*) FROM users u WHERE u.tenant_id = t.id) as users_count,
        (SELECT COUNT(*) FROM products pr WHERE pr.tenant_id = t.id) as products_count,
        (SELECT COUNT(*) FROM sales s WHERE s.tenant_id = t.id) as sales_count
       FROM tenants t
       LEFT JOIN plans p ON p.id = t.plan_id
       ORDER BY t.id DESC`
    );
    const plans = await queryAll("SELECT * FROM plans ORDER BY price_usd ASC");
    const auditLogs = await queryAll(
      `SELECT a.*, t.name as tenant_name
       FROM audit_logs a
       LEFT JOIN tenants t ON t.id = a.tenant_id
       ORDER BY a.id DESC LIMIT 60`
    );
    const today = (/* @__PURE__ */ new Date()).toISOString().slice(0, 10);
    const in7Days = new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 10);
    const metrics = {
      active: stores.filter((s) => s.status === "active").length,
      suspended: stores.filter((s) => s.status === "suspended").length,
      expired: stores.filter((s) => s.status === "expired").length,
      grace_readonly: stores.filter((s) => s.status === "grace_readonly").length,
      expiring_soon: stores.filter(
        (s) => s.status === "active" && s.subscription_end >= today && s.subscription_end <= in7Days
      ).length,
      monthly_revenue_usd: stores.filter((s) => s.status === "active" || s.status === "grace_readonly").reduce((sum, s) => sum + Number(s.price_usd || 50), 0),
      error_alerts: stores.filter((s) => s.status === "expired" || s.status === "grace_readonly").length
    };
    res.json({ metrics, stores, plans, auditLogs });
  })
);
router2.post(
  "/stores",
  asyncHandler(async (req, res) => {
    const { name, slug, phone, address, manager_name, manager_email, manager_password, plan_id } = req.body || {};
    if (!name || !slug || !manager_name || !manager_email || !manager_password) {
      return res.status(400).json({ error: "\u064A\u0631\u062C\u0649 \u0625\u0643\u0645\u0627\u0644 \u062C\u0645\u064A\u0639 \u0628\u064A\u0627\u0646\u0627\u062A \u0627\u0644\u0645\u062A\u062C\u0631 \u0648\u062D\u0633\u0627\u0628 \u0627\u0644\u0645\u062F\u064A\u0631" });
    }
    const cleanSlug = String(slug).trim().toLowerCase().replace(/[^a-z0-9-]/g, "-");
    const subEnd = new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10);
    try {
      const tenantId = await withTransaction(async (client) => {
        const tRes = await client.query(
          `INSERT INTO tenants (slug, name, phone, address, plan_id, status, subscription_end)
           VALUES ($1, $2, $3, $4, $5, 'active', $6) RETURNING id`,
          [cleanSlug, String(name).trim(), phone || "", address || "", plan_id || 1, subEnd]
        );
        const tid = Number(tRes.rows[0].id);
        await client.query(
          `INSERT INTO users (tenant_id, name, email, password_hash, role, permissions)
           VALUES ($1, $2, $3, $4, 'manager', '["*"]')`,
          [
            tid,
            String(manager_name).trim(),
            String(manager_email).trim().toLowerCase(),
            hashPassword(String(manager_password))
          ]
        );
        await client.query(
          "INSERT INTO audit_logs (tenant_id, actor_email, action, details) VALUES ($1, $2, $3, $4)",
          [tid, req.user.email, "\u0625\u0646\u0634\u0627\u0621 \u0645\u062A\u062C\u0631 \u062C\u062F\u064A\u062F", `\u062A\u0645 \u0625\u0646\u0634\u0627\u0621 ${name} (${cleanSlug})`]
        );
        return tid;
      });
      res.status(201).json({ id: tenantId, slug: cleanSlug });
    } catch {
      res.status(400).json({ error: "\u0627\u0644\u0631\u0627\u0628\u0637 \u0627\u0644\u0645\u062E\u0635\u0635 \u0623\u0648 \u0627\u0644\u0628\u0631\u064A\u062F \u0627\u0644\u0625\u0644\u0643\u062A\u0631\u0648\u0646\u064A \u0645\u0633\u062A\u062E\u062F\u0645 \u0645\u0633\u0628\u0642\u0627\u064B" });
    }
  })
);
router2.patch(
  "/stores/:id/status",
  asyncHandler(async (req, res) => {
    const storeId = Number(req.params.id);
    const { action, plan_id } = req.body || {};
    const store = await queryOne("SELECT * FROM tenants WHERE id = $1", [storeId]);
    if (!store) return res.status(404).json({ error: "\u0627\u0644\u0645\u062A\u062C\u0631 \u063A\u064A\u0631 \u0645\u0648\u062C\u0648\u062F" });
    let newStatus = store.status;
    let newEnd = store.subscription_end;
    let newGrace = store.grace_end;
    const newPlanId = plan_id ? Number(plan_id) : store.plan_id;
    let logDetails = "";
    if (action === "activate") {
      newStatus = "active";
      newGrace = null;
      logDetails = `\u062A\u0641\u0639\u064A\u0644 \u0627\u0644\u0645\u062A\u062C\u0631 ${store.name}`;
    } else if (action === "suspend") {
      newStatus = "suspended";
      logDetails = `\u0625\u064A\u0642\u0627\u0641/\u062A\u062C\u0645\u064A\u062F \u0627\u0644\u0645\u062A\u062C\u0631 ${store.name}`;
    } else if (action === "grace") {
      newStatus = "grace_readonly";
      newGrace = new Date(Date.now() + 3 * 864e5).toISOString().slice(0, 10);
      logDetails = `\u062A\u0641\u0639\u064A\u0644 \u0641\u062A\u0631\u0629 \u0633\u0645\u0627\u062D \u0642\u0631\u0627\u0621\u0629 \u0641\u0642\u0637 3 \u0623\u064A\u0627\u0645 \u0644\u0644\u0645\u062A\u062C\u0631 ${store.name}`;
    } else if (action === "renew") {
      const base = store.subscription_end > (/* @__PURE__ */ new Date()).toISOString().slice(0, 10) ? new Date(store.subscription_end) : /* @__PURE__ */ new Date();
      newEnd = new Date(base.getTime() + 30 * 864e5).toISOString().slice(0, 10);
      newStatus = "active";
      newGrace = null;
      logDetails = `\u062A\u062C\u062F\u064A\u062F \u0627\u0634\u062A\u0631\u0627\u0643 ${store.name} \u0644\u0645\u062F\u0629 30 \u064A\u0648\u0645\u0627\u064B \u062D\u062A\u0649 ${newEnd}`;
    } else if (action === "change_plan" && plan_id) {
      logDetails = `\u062A\u063A\u064A\u064A\u0631 \u0628\u0627\u0642\u0629 ${store.name} \u0625\u0644\u0649 \u0627\u0644\u0628\u0627\u0642\u0629 #${plan_id}`;
    }
    await query(
      `UPDATE tenants SET status = $1, subscription_end = $2, grace_end = $3, plan_id = $4 WHERE id = $5`,
      [newStatus, newEnd, newGrace, newPlanId, storeId]
    );
    await query(
      "INSERT INTO audit_logs (tenant_id, actor_email, action, details) VALUES ($1, $2, $3, $4)",
      [storeId, req.user.email, "\u062A\u062D\u062F\u064A\u062B \u0627\u0634\u062A\u0631\u0627\u0643", logDetails]
    );
    res.json({ ok: true, status: newStatus, subscription_end: newEnd });
  })
);
router2.post(
  "/notifications/bulk-renewal",
  asyncHandler(async (req, res) => {
    const in7Days = new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 10);
    const targets = await queryAll(
      `SELECT id, name, subscription_end FROM tenants
       WHERE subscription_end <= $1 AND status IN ('active', 'grace_readonly')`,
      [in7Days]
    );
    for (const t of targets) {
      await query(
        `INSERT INTO notifications (tenant_id, title, message, type) VALUES ($1, $2, $3, 'warning')`,
        [
          t.id,
          "\u062A\u0630\u0643\u064A\u0631 \u0628\u062A\u062C\u062F\u064A\u062F \u0627\u0644\u0627\u0634\u062A\u0631\u0627\u0643",
          `\u0627\u0634\u062A\u0631\u0627\u0643 \u0645\u062A\u062C\u0631 ${t.name} \u064A\u0646\u062A\u0647\u064A \u0628\u062A\u0627\u0631\u064A\u062E ${t.subscription_end}. \u064A\u0631\u062C\u0649 \u0627\u0644\u062A\u062C\u062F\u064A\u062F \u0644\u062A\u062C\u0646\u0628 \u0627\u0644\u062A\u0648\u0642\u0641.`
        ]
      );
    }
    await query(
      "INSERT INTO audit_logs (tenant_id, actor_email, action, details) VALUES (NULL, $1, $2, $3)",
      [req.user.email, "\u062A\u0646\u0628\u064A\u0647 \u062A\u062C\u062F\u064A\u062F \u062C\u0645\u0627\u0639\u064A", `\u062A\u0645 \u0625\u0631\u0633\u0627\u0644 \u062A\u0646\u0628\u064A\u0647 \u0625\u0644\u0649 ${targets.length} \u0645\u062A\u062C\u0631`]
    );
    res.json({ notified: targets.length });
  })
);
router2.get(
  "/backup",
  asyncHandler(async (req, res) => {
    const backup = {
      exported_at: (/* @__PURE__ */ new Date()).toISOString(),
      plans: await queryAll("SELECT * FROM plans"),
      tenants: await queryAll("SELECT * FROM tenants"),
      users: await queryAll(
        "SELECT id, tenant_id, name, email, role, is_active, created_at FROM users"
      ),
      audit_logs: await queryAll("SELECT * FROM audit_logs ORDER BY id DESC LIMIT 200")
    };
    await query(
      "INSERT INTO audit_logs (tenant_id, actor_email, action, details) VALUES (NULL, $1, $2, $3)",
      [req.user.email, "\u0646\u0633\u062E \u0627\u062D\u062A\u064A\u0627\u0637\u064A \u0633\u0631\u064A\u0639", "\u062A\u0645 \u062A\u0646\u0632\u064A\u0644 \u0646\u0633\u062E\u0629 \u0627\u062D\u062A\u064A\u0627\u0637\u064A\u0629 \u0644\u0644\u0646\u0638\u0627\u0645"]
    );
    res.json(backup);
  })
);
var admin_default = router2;

// server/routes/store.ts
import { Router as Router3 } from "express";
var router3 = Router3();
router3.use(requireAuth, requireTenant);
router3.get(
  "/dashboard",
  asyncHandler(async (req, res) => {
    const tid = req.user.tenant_id;
    const today = (/* @__PURE__ */ new Date()).toISOString().slice(0, 10);
    const todaySales = await queryOne(
      `SELECT COALESCE(SUM(total_amount), 0) as total, COUNT(*) as count
       FROM sales WHERE tenant_id = $1 AND (created_at::date) = $2::date`,
      [tid, today]
    ) || { total: 0, count: 0 };
    const dueInstallments = await queryOne(
      `SELECT COALESCE(SUM(amount - paid_amount), 0) as total, COUNT(*) as count
       FROM installment_schedules
       WHERE tenant_id = $1 AND status = 'pending'`,
      [tid]
    ) || { total: 0, count: 0 };
    const overdueInstallments = await queryOne(
      `SELECT COALESCE(SUM(amount - paid_amount), 0) as total, COUNT(*) as count
       FROM installment_schedules
       WHERE tenant_id = $1 AND (status = 'overdue' OR (status = 'pending' AND due_date < $2))`,
      [tid, today]
    ) || { total: 0, count: 0 };
    const openShift = await queryOne(
      `SELECT expected_cash FROM shifts WHERE tenant_id = $1 AND status = 'open' ORDER BY id DESC LIMIT 1`,
      [tid]
    );
    const totalSalesAll = await queryOne(
      `SELECT COALESCE(SUM(total_amount), 0) as total, COALESCE(SUM(paid_amount), 0) as paid_at_sale
       FROM sales WHERE tenant_id = $1`,
      [tid]
    ) || { total: 0, paid_at_sale: 0 };
    const totalInstCollected = await queryOne(
      `SELECT COALESCE(SUM(amount), 0) as total FROM installment_payments WHERE tenant_id = $1`,
      [tid]
    ) || { total: 0 };
    const totalDownPayments = await queryOne(
      `SELECT COALESCE(SUM(down_payment), 0) as total FROM installment_plans WHERE tenant_id = $1`,
      [tid]
    ) || { total: 0 };
    const invStats = await queryOne(
      `SELECT COUNT(*) as items_count,
              COALESCE(SUM(quantity), 0) as units_count,
              COALESCE(SUM(quantity * sell_price), 0) as cash_value,
              COALESCE(SUM(quantity * CASE WHEN installment_price > 0 THEN installment_price ELSE sell_price END), 0) as installment_value
       FROM products WHERE tenant_id = $1`,
      [tid]
    ) || { items_count: 0, units_count: 0, cash_value: 0, installment_value: 0 };
    const chartRows = await queryAll(
      `SELECT (s.created_at::date)::text as day,
              COALESCE(SUM(s.total_amount), 0) as sales_total,
              COALESCE(SUM(si.line_total - (si.buy_price * si.qty)), 0) as profit_total
       FROM sales s
       LEFT JOIN sale_items si ON si.sale_id = s.id
       WHERE s.tenant_id = $1 AND (s.created_at::date) >= (CURRENT_DATE - INTERVAL '6 days')
       GROUP BY (s.created_at::date)
       ORDER BY day ASC`,
      [tid]
    );
    const notifications = await queryAll(
      `SELECT * FROM notifications WHERE tenant_id = $1 ORDER BY id DESC LIMIT 15`,
      [tid]
    );
    const recentSales = await queryAll(
      `SELECT s.*, c.name as customer_name
       FROM sales s
       LEFT JOIN customers c ON c.id = s.customer_id
       WHERE s.tenant_id = $1
       ORDER BY s.id DESC LIMIT 8`,
      [tid]
    );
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
        inventory_installment_value: invStats.installment_value
      },
      chart: chartRows,
      notifications,
      recentSales,
      subscription_status: req.tenantStatus
    });
  })
);
router3.get(
  "/statement",
  asyncHandler(async (req, res) => {
    const tid = req.user.tenant_id;
    const period = String(req.query.period || "daily");
    const days = period === "monthly" ? 30 : period === "weekly" ? 7 : 1;
    const startDate = days === 1 ? (/* @__PURE__ */ new Date()).toISOString().slice(0, 10) : new Date(Date.now() - (days - 1) * 864e5).toISOString().slice(0, 10);
    const sales = await queryAll(
      `SELECT s.id, s.receipt_no, s.payment_type, s.total_amount, s.paid_amount, s.remaining_amount, s.cashier_name, s.created_at, c.name as customer_name
       FROM sales s LEFT JOIN customers c ON c.id = s.customer_id
       WHERE s.tenant_id = $1 AND (s.created_at::date) >= $2::date
       ORDER BY s.id DESC`,
      [tid, startDate]
    );
    const instPayments = await queryAll(
      `SELECT ip.id, ip.receipt_no, ip.amount, ip.remaining_after, ip.cashier_name, ip.created_at, c.name as customer_name
       FROM installment_payments ip LEFT JOIN customers c ON c.id = ip.customer_id
       WHERE ip.tenant_id = $1 AND (ip.created_at::date) >= $2::date
       ORDER BY ip.id DESC`,
      [tid, startDate]
    );
    const expenses = await queryAll(
      `SELECT id, title, category, amount, created_by, created_at
       FROM expenses WHERE tenant_id = $1 AND (created_at::date) >= $2::date
       ORDER BY id DESC`,
      [tid, startDate]
    );
    const totalSales = sales.reduce((s, r) => s + Number(r.total_amount || 0), 0);
    const cashReceivedFromSales = sales.reduce((s, r) => s + Number(r.paid_amount || 0), 0);
    const totalInstCollected = instPayments.reduce((s, r) => s + Number(r.amount || 0), 0);
    const totalExpenses = expenses.reduce((s, r) => s + Number(r.amount || 0), 0);
    res.json({
      period,
      start_date: startDate,
      end_date: (/* @__PURE__ */ new Date()).toISOString().slice(0, 10),
      summary: {
        total_sales: totalSales,
        cash_received_sales: cashReceivedFromSales,
        installments_collected: totalInstCollected,
        total_received: cashReceivedFromSales + totalInstCollected,
        total_expenses: totalExpenses,
        net_cash: cashReceivedFromSales + totalInstCollected - totalExpenses
      },
      sales,
      instPayments,
      expenses
    });
  })
);
router3.get(
  "/search",
  asyncHandler(async (req, res) => {
    const tid = req.user.tenant_id;
    const q = String(req.query.q || "").trim();
    if (!q) return res.json({ products: [], customers: [], sales: [] });
    const like = `%${q}%`;
    const products = await queryAll(
      `SELECT id, name, barcode, sell_price, quantity FROM products
       WHERE tenant_id = $1 AND (name ILIKE $2 OR barcode ILIKE $3) LIMIT 6`,
      [tid, like, like]
    );
    const customers = await queryAll(
      `SELECT id, name, phone, credit_limit FROM customers
       WHERE tenant_id = $1 AND (name ILIKE $2 OR phone ILIKE $3) LIMIT 6`,
      [tid, like, like]
    );
    const sales = await queryAll(
      `SELECT id, receipt_no, total_amount, payment_type, created_at FROM sales
       WHERE tenant_id = $1 AND receipt_no ILIKE $2 ORDER BY id DESC LIMIT 6`,
      [tid, like]
    );
    res.json({ products, customers, sales });
  })
);
router3.post(
  "/notifications/read",
  asyncHandler(async (req, res) => {
    await query("UPDATE notifications SET is_read = 1 WHERE tenant_id = $1", [req.user.tenant_id]);
    res.json({ ok: true });
  })
);
router3.get(
  "/settings",
  requireManager,
  asyncHandler(async (req, res) => {
    const tenant = await queryOne("SELECT * FROM tenants WHERE id = $1", [req.user.tenant_id]);
    res.json(tenant);
  })
);
router3.put(
  "/settings",
  requireManager,
  asyncHandler(async (req, res) => {
    const { name, phone, address, logo_url, usd_rate, show_usd } = req.body || {};
    await query(
      `UPDATE tenants SET name = $1, phone = $2, address = $3, logo_url = $4, usd_rate = $5, show_usd = $6
       WHERE id = $7`,
      [
        name,
        phone || "",
        address || "",
        logo_url || "",
        Number(usd_rate) || 1500,
        show_usd ? 1 : 0,
        req.user.tenant_id
      ]
    );
    res.json({ ok: true });
  })
);
router3.get(
  "/users",
  requireManager,
  asyncHandler(async (req, res) => {
    const users = await queryAll(
      `SELECT id, name, email, role, permissions, is_active, created_at
       FROM users WHERE tenant_id = $1 ORDER BY id DESC`,
      [req.user.tenant_id]
    );
    res.json(users);
  })
);
router3.post(
  "/users",
  requireManager,
  asyncHandler(async (req, res) => {
    const { name, email, password, role, permissions } = req.body || {};
    if (!name || !email || !password) {
      return res.status(400).json({ error: "\u064A\u0631\u062C\u0649 \u0625\u062F\u062E\u0627\u0644 \u0627\u0644\u0627\u0633\u0645 \u0648\u0627\u0644\u0628\u0631\u064A\u062F \u0627\u0644\u0625\u0644\u0643\u062A\u0631\u0648\u0646\u064A \u0648\u0643\u0644\u0645\u0629 \u0627\u0644\u0645\u0631\u0648\u0631" });
    }
    const safeRole = role === "manager" ? "manager" : "employee";
    const perms = JSON.stringify(
      Array.isArray(permissions) ? permissions : ["pos", "installments", "inventory_write"]
    );
    try {
      const row = await queryOne(
        `INSERT INTO users (tenant_id, name, email, password_hash, role, permissions)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
        [
          req.user.tenant_id,
          String(name).trim(),
          String(email).trim().toLowerCase(),
          hashPassword(String(password)),
          safeRole,
          perms
        ]
      );
      res.status(201).json({ id: row.id });
    } catch {
      res.status(400).json({ error: "\u0627\u0644\u0628\u0631\u064A\u062F \u0627\u0644\u0625\u0644\u0643\u062A\u0631\u0648\u0646\u064A \u0645\u0633\u062C\u0644 \u0645\u0633\u0628\u0642\u0627\u064B" });
    }
  })
);
router3.delete(
  "/users/:id",
  requireManager,
  asyncHandler(async (req, res) => {
    const id = Number(req.params.id);
    if (id === req.user.id) {
      return res.status(400).json({ error: "\u0644\u0627 \u064A\u0645\u0643\u0646\u0643 \u062D\u0630\u0641 \u062D\u0633\u0627\u0628\u0643 \u0627\u0644\u062D\u0627\u0644\u064A" });
    }
    await query("DELETE FROM users WHERE id = $1 AND tenant_id = $2", [id, req.user.tenant_id]);
    res.json({ ok: true });
  })
);
router3.put(
  "/users/:id/permissions",
  requireManager,
  asyncHandler(async (req, res) => {
    const id = Number(req.params.id);
    const { permissions, role, is_active } = req.body || {};
    const perms = JSON.stringify(Array.isArray(permissions) ? permissions : []);
    await query(
      `UPDATE users SET permissions = $1, role = COALESCE($2, role), is_active = COALESCE($3, is_active)
       WHERE id = $4 AND tenant_id = $5`,
      [
        perms,
        role || null,
        is_active !== void 0 ? is_active ? 1 : 0 : null,
        id,
        req.user.tenant_id
      ]
    );
    res.json({ ok: true });
  })
);
var store_default = router3;

// server/routes/pos.ts
import { Router as Router4 } from "express";
var router4 = Router4();
router4.use(requireAuth, requireTenant);
router4.get(
  "/bootstrap",
  asyncHandler(async (req, res) => {
    const tid = req.user.tenant_id;
    const products = await queryAll("SELECT * FROM products WHERE tenant_id = $1 ORDER BY name ASC", [
      tid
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
    const activePlans = activePlansRaw.map((p) => ({
      ...p,
      monthly_amount: Math.round(
        (Number(p.total_amount) - Number(p.down_payment)) / Math.max(1, Number(p.installment_count))
      )
    }));
    res.json({ products, customers, openShift, recentSales, activePlans });
  })
);
router4.get(
  "/sales/:id/receipt",
  asyncHandler(async (req, res) => {
    const tid = req.user.tenant_id;
    const sale = await queryOne(
      `SELECT s.*, c.name as cust_name, c.phone as cust_phone
       FROM sales s LEFT JOIN customers c ON c.id = s.customer_id
       WHERE s.id = $1 AND s.tenant_id = $2`,
      [Number(req.params.id), tid]
    );
    if (!sale) return res.status(404).json({ error: "\u0627\u0644\u0641\u0627\u062A\u0648\u0631\u0629 \u063A\u064A\u0631 \u0645\u0648\u062C\u0648\u062F\u0629" });
    const items = await queryAll(
      "SELECT product_name, qty, unit_price, line_total FROM sale_items WHERE sale_id = $1 AND tenant_id = $2",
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
        buyer_name: sale.buyer_name || sale.cust_name || "",
        buyer_phone: sale.buyer_phone || sale.cust_phone || "",
        warranty_period: sale.warranty_period || "",
        customer: sale.cust_name ? { name: sale.cust_name, phone: sale.cust_phone } : sale.buyer_name ? { name: sale.buyer_name, phone: sale.buyer_phone } : null,
        items
      }
    });
  })
);
async function createSaleInternal(tid, user, body) {
  const {
    client_offline_id,
    items,
    customer_id,
    payment_type,
    paid_amount,
    discount = 0,
    installment_count = 3,
    interval_days = 30,
    buyer_name = "",
    buyer_phone = "",
    warranty_period = "",
    notes = ""
  } = body || {};
  return withTransaction(async (client) => {
    if (client_offline_id) {
      const existingRes = await client.query(
        "SELECT * FROM sales WHERE tenant_id = $1 AND client_offline_id = $2",
        [tid, client_offline_id]
      );
      if (existingRes.rows[0]) {
        return { already_synced: true, sale: existingRes.rows[0] };
      }
    }
    if (!Array.isArray(items) || items.length === 0) {
      throw new Error("\u0627\u0644\u0633\u0644\u0629 \u0641\u0627\u0631\u063A\u0629\u060C \u064A\u0631\u062C\u0649 \u0625\u0636\u0627\u0641\u0629 \u0645\u0648\u0627\u062F \u0644\u0644\u0628\u064A\u0639");
    }
    const isInstallment = payment_type === "installment";
    let subtotal = 0;
    const resolvedItems = [];
    for (const item of items) {
      const prodRes = await client.query(
        "SELECT * FROM products WHERE id = $1 AND tenant_id = $2",
        [Number(item.product_id), tid]
      );
      const prod = prodRes.rows[0];
      if (!prod) throw new Error(`\u0627\u0644\u0645\u0627\u062F\u0629 \u063A\u064A\u0631 \u0645\u0648\u062C\u0648\u062F\u0629: ${item.product_name || item.product_id}`);
      const qty = Math.max(1, Math.floor(Number(item.qty || 1)));
      const defaultPrice = isInstallment ? Number(prod.installment_price || prod.sell_price) : Number(prod.sell_price);
      const unitPrice = Math.max(0, Number(item.unit_price ?? defaultPrice));
      const lineTotal = qty * unitPrice;
      subtotal += lineTotal;
      resolvedItems.push({ prod, qty, unitPrice, lineTotal });
    }
    const safeDiscount = Math.max(0, Number(discount || 0));
    const totalAmount = Math.max(0, subtotal - safeDiscount);
    const paid = isInstallment ? Math.min(totalAmount, Math.max(0, Number(paid_amount || 0))) : totalAmount;
    const remaining = Math.max(0, totalAmount - paid);
    if (isInstallment) {
      if (!customer_id) throw new Error("\u064A\u0631\u062C\u0649 \u0627\u062E\u062A\u064A\u0627\u0631 \u0627\u0644\u0639\u0645\u064A\u0644 \u0644\u0644\u0628\u064A\u0639 \u0628\u0627\u0644\u0623\u0642\u0633\u0627\u0637");
      const custRes = await client.query(
        "SELECT * FROM customers WHERE id = $1 AND tenant_id = $2",
        [Number(customer_id), tid]
      );
      const cust = custRes.rows[0];
      if (!cust) throw new Error("\u0627\u0644\u0639\u0645\u064A\u0644 \u063A\u064A\u0631 \u0645\u0648\u062C\u0648\u062F");
      const debtRes = await client.query(
        `SELECT COALESCE(SUM(remaining_amount), 0) as debt FROM installment_plans
         WHERE tenant_id = $1 AND customer_id = $2 AND status != 'paid'`,
        [tid, cust.id]
      );
      const debt = Number(debtRes.rows[0]?.debt || 0);
      if (debt + remaining > cust.credit_limit) {
        throw new Error(
          `\u062A\u062C\u0627\u0648\u0632 \u0627\u0644\u0633\u0642\u0641 \u0627\u0644\u0627\u0626\u062A\u0645\u0627\u0646\u064A \u0644\u0644\u0639\u0645\u064A\u0644 (${Number(cust.credit_limit).toLocaleString()} \u062F.\u0639)`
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
        isInstallment ? "installment" : "cash",
        String(buyer_name || ""),
        String(buyer_phone || ""),
        String(warranty_period || ""),
        totalAmount,
        paid,
        remaining,
        safeDiscount,
        notes || ""
      ]
    );
    const saleId = Number(saleRes.rows[0].id);
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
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
          ri.lineTotal
        ]
      );
      const newQty = Math.max(0, ri.prod.quantity - ri.qty);
      await client.query(
        "UPDATE products SET quantity = $1, last_sold_at = $2 WHERE id = $3 AND tenant_id = $4",
        [newQty, nowIso, ri.prod.id, tid]
      );
      if (newQty <= ri.prod.min_stock) {
        await client.query(
          `INSERT INTO notifications (tenant_id, title, message, type) VALUES ($1, $2, $3, 'warning')`,
          [
            tid,
            "\u062A\u0646\u0628\u064A\u0647 \u0646\u0641\u0627\u062F \u0627\u0644\u0645\u062E\u0632\u0648\u0646",
            `\u0627\u0644\u0645\u0627\u062F\u0629 "${ri.prod.name}" \u0648\u0635\u0644\u062A \u0625\u0644\u0649 ${newQty} ${ri.prod.unit}`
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
        const due = new Date(Date.now() + i * interval * 864e5).toISOString().slice(0, 10);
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
        "SELECT id, name, phone FROM customers WHERE id = $1 AND tenant_id = $2",
        [Number(customer_id), tid]
      );
      customer = cRes.rows[0] || null;
    } else if (buyer_name) {
      customer = { name: String(buyer_name), phone: String(buyer_phone || "") };
    }
    return {
      sale: {
        id: saleId,
        receipt_no: receiptNo,
        payment_type: isInstallment ? "installment" : "cash",
        total_amount: totalAmount,
        paid_amount: paid,
        remaining_amount: remaining,
        discount: safeDiscount,
        cashier_name: user.name,
        created_at: nowIso,
        warranty_period: String(warranty_period || ""),
        customer,
        items: resolvedItems.map((r) => ({
          product_name: r.prod.name,
          qty: r.qty,
          unit_price: r.unitPrice,
          line_total: r.lineTotal
        }))
      }
    };
  });
}
router4.post(
  "/sales",
  asyncHandler(async (req, res) => {
    try {
      const result = await createSaleInternal(req.user.tenant_id, req.user, req.body);
      res.status(201).json(result);
    } catch (err) {
      res.status(400).json({ error: err.message || "\u062A\u0639\u0630\u0631 \u0625\u062A\u0645\u0627\u0645 \u0639\u0645\u0644\u064A\u0629 \u0627\u0644\u0628\u064A\u0639" });
    }
  })
);
router4.post(
  "/sync",
  asyncHandler(async (req, res) => {
    const { queue } = req.body || {};
    if (!Array.isArray(queue)) {
      return res.status(400).json({ error: "\u0628\u064A\u0627\u0646\u0627\u062A \u0627\u0644\u0645\u0632\u0627\u0645\u0646\u0629 \u063A\u064A\u0631 \u0635\u0627\u0644\u062D\u0629" });
    }
    const synced = [];
    const errors = [];
    for (const item of queue) {
      try {
        await createSaleInternal(req.user.tenant_id, req.user, item);
        if (item.client_offline_id) synced.push(item.client_offline_id);
      } catch (err) {
        errors.push({
          client_offline_id: item.client_offline_id || "unknown",
          error: err.message
        });
      }
    }
    res.json({ synced, errors });
  })
);
var pos_default = router4;

// server/routes/inventory.ts
import { Router as Router5 } from "express";
var router5 = Router5();
router5.use(requireAuth, requireTenant);
var MAX_IMAGE_BYTES = 2 * 1024 * 1024;
function detectImageMime(buf) {
  if (buf.length < 12) return null;
  if (buf[0] === 137 && buf[1] === 80 && buf[2] === 78 && buf[3] === 71 && buf[4] === 13 && buf[5] === 10 && buf[6] === 26 && buf[7] === 10) {
    return "image/png";
  }
  if (buf[0] === 255 && buf[1] === 216 && buf[2] === 255) {
    return "image/jpeg";
  }
  if (buf.subarray(0, 4).toString("ascii") === "RIFF" && buf.subarray(8, 12).toString("ascii") === "WEBP") {
    return "image/webp";
  }
  return null;
}
function sanitizeImageUrl(url) {
  const s = String(url || "").trim();
  if (!s) return "";
  if (s.startsWith("/api/public/images/")) return s;
  if (s.startsWith("/uploads/products/")) return s;
  if (s.startsWith("https://")) return s;
  return "";
}
router5.post(
  "/upload-image",
  asyncHandler(async (req, res) => {
    const tid = req.user.tenant_id;
    const { image_base64 } = req.body || {};
    if (typeof image_base64 !== "string" || !image_base64) {
      return res.status(400).json({ error: "\u064A\u0631\u062C\u0649 \u0627\u062E\u062A\u064A\u0627\u0631 \u0635\u0648\u0631\u0629 \u0635\u0627\u0644\u062D\u0629" });
    }
    const match = image_base64.match(/^data:image\/(png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=]+)$/);
    if (!match) {
      return res.status(400).json({ error: "\u0635\u064A\u063A\u0629 \u0627\u0644\u0635\u0648\u0631\u0629 \u063A\u064A\u0631 \u0645\u062F\u0639\u0648\u0645\u0629. \u0627\u0644\u0645\u0633\u0645\u0648\u062D: PNG, JPG, WEBP \u0641\u0642\u0637" });
    }
    const buffer = Buffer.from(match[2], "base64");
    if (buffer.length === 0 || buffer.length > MAX_IMAGE_BYTES) {
      return res.status(400).json({ error: "\u062D\u062C\u0645 \u0627\u0644\u0635\u0648\u0631\u0629 \u064A\u062C\u0628 \u0623\u0646 \u064A\u0643\u0648\u0646 \u0623\u0642\u0644 \u0645\u0646 2 \u0645\u064A\u062C\u0627\u0628\u0627\u064A\u062A" });
    }
    const mimeType = detectImageMime(buffer);
    if (!mimeType) {
      return res.status(400).json({ error: "\u0645\u0644\u0641 \u0627\u0644\u0635\u0648\u0631\u0629 \u063A\u064A\u0631 \u0635\u0627\u0644\u062D \u0623\u0648 \u062A\u0627\u0644\u0641" });
    }
    const row = await queryOne(
      `INSERT INTO product_images (tenant_id, mime_type, data)
       VALUES ($1, $2, $3) RETURNING id`,
      [tid, mimeType, buffer]
    );
    res.status(201).json({ image_url: `/api/public/images/${row.id}` });
  })
);
router5.get(
  "/",
  asyncHandler(async (req, res) => {
    const tid = req.user.tenant_id;
    const rows = await queryAll("SELECT * FROM products WHERE tenant_id = $1 ORDER BY id DESC", [
      tid
    ]);
    const stagnantCutoff = new Date(Date.now() - 30 * 864e5).toISOString();
    const enriched = rows.map((p) => {
      const is_low_stock = p.quantity <= p.min_stock;
      const is_stagnant = !p.last_sold_at || p.last_sold_at < stagnantCutoff;
      const suggested_reorder_qty = is_low_stock ? Math.max(p.reorder_qty || 10, p.min_stock * 3 - p.quantity) : 0;
      return {
        ...p,
        is_low_stock,
        is_stagnant,
        suggested_reorder_qty
      };
    });
    res.json(enriched);
  })
);
router5.post(
  "/",
  asyncHandler(async (req, res) => {
    const tid = req.user.tenant_id;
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
      image_url,
      is_public
    } = req.body || {};
    if (!barcode || !name) {
      return res.status(400).json({ error: "\u064A\u0631\u062C\u0649 \u0625\u062F\u062E\u0627\u0644 \u0627\u0644\u0628\u0627\u0631\u0643\u0648\u062F \u0648\u0627\u0633\u0645 \u0627\u0644\u0645\u0627\u062F\u0629" });
    }
    const cashPrice = Math.max(0, Number(sell_price || 0));
    const instPrice = Math.max(0, Number(installment_price || cashPrice));
    const safeImageUrl = sanitizeImageUrl(image_url);
    const publicFlag = is_public === false || is_public === 0 ? 0 : 1;
    try {
      const row = await queryOne(
        `INSERT INTO products (tenant_id, barcode, name, category, unit, buy_price, sell_price, installment_price, quantity, min_stock, reorder_qty, image_url, is_public)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) RETURNING id`,
        [
          tid,
          String(barcode).trim(),
          String(name).trim(),
          String(category || "\u0639\u0627\u0645").trim(),
          String(unit || "\u0642\u0637\u0639\u0629").trim(),
          Math.max(0, Number(buy_price || 0)),
          cashPrice,
          instPrice,
          Math.max(0, Math.floor(Number(quantity || 0))),
          Math.max(0, Math.floor(Number(min_stock ?? 5))),
          Math.max(0, Math.floor(Number(reorder_qty ?? 15))),
          safeImageUrl,
          publicFlag
        ]
      );
      res.status(201).json({ id: row.id, image_url: safeImageUrl });
    } catch {
      res.status(400).json({ error: "\u0631\u0645\u0632 \u0627\u0644\u0628\u0627\u0631\u0643\u0648\u062F \u0645\u0633\u062C\u0644 \u0645\u0633\u0628\u0642\u0627\u064B \u0641\u064A \u0647\u0630\u0627 \u0627\u0644\u0645\u062A\u062C\u0631" });
    }
  })
);
router5.put(
  "/:id",
  asyncHandler(async (req, res) => {
    const tid = req.user.tenant_id;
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
      image_url,
      is_public
    } = req.body || {};
    if (!barcode || !name) {
      return res.status(400).json({ error: "\u064A\u0631\u062C\u0649 \u0625\u062F\u062E\u0627\u0644 \u0627\u0644\u0628\u0627\u0631\u0643\u0648\u062F \u0648\u0627\u0633\u0645 \u0627\u0644\u0645\u0627\u062F\u0629" });
    }
    const cashPrice = Math.max(0, Number(sell_price || 0));
    const instPrice = Math.max(0, Number(installment_price || cashPrice));
    const safeImageUrl = sanitizeImageUrl(image_url);
    const publicFlag = is_public === false || is_public === 0 ? 0 : 1;
    await query(
      `UPDATE products
       SET barcode = $1, name = $2, category = $3, unit = $4, buy_price = $5, sell_price = $6, installment_price = $7, quantity = $8, min_stock = $9, reorder_qty = $10, image_url = $11, is_public = $12
       WHERE id = $13 AND tenant_id = $14`,
      [
        String(barcode).trim(),
        String(name).trim(),
        String(category || "\u0639\u0627\u0645").trim(),
        String(unit || "\u0642\u0637\u0639\u0629").trim(),
        Math.max(0, Number(buy_price || 0)),
        cashPrice,
        instPrice,
        Math.max(0, Math.floor(Number(quantity || 0))),
        Math.max(0, Math.floor(Number(min_stock ?? 5))),
        Math.max(0, Math.floor(Number(reorder_qty ?? 15))),
        safeImageUrl,
        publicFlag,
        id,
        tid
      ]
    );
    res.json({ ok: true, image_url: safeImageUrl });
  })
);
router5.delete(
  "/:id",
  requireManager,
  asyncHandler(async (req, res) => {
    await query("DELETE FROM products WHERE id = $1 AND tenant_id = $2", [
      Number(req.params.id),
      req.user.tenant_id
    ]);
    res.json({ ok: true });
  })
);
var inventory_default = router5;

// server/routes/installments.ts
import { Router as Router6 } from "express";
var router6 = Router6();
router6.use(requireAuth, requireTenant);
router6.get(
  "/",
  asyncHandler(async (req, res) => {
    const tid = req.user.tenant_id;
    const today = (/* @__PURE__ */ new Date()).toISOString().slice(0, 10);
    await query(
      `UPDATE installment_schedules SET status = 'overdue'
       WHERE tenant_id = $1 AND status = 'pending' AND due_date < $2`,
      [tid, today]
    );
    const customers = await queryAll(
      `SELECT c.*,
        COALESCE((SELECT SUM(remaining_amount) FROM installment_plans ip WHERE ip.customer_id = c.id AND ip.tenant_id = $1 AND ip.status != 'paid'), 0) as current_debt
       FROM customers c WHERE c.tenant_id = $2 ORDER BY c.id DESC`,
      [tid, tid]
    );
    const plans = await queryAll(
      `SELECT ip.*, c.name as customer_name, c.phone as customer_phone, s.receipt_no
       FROM installment_plans ip
       JOIN customers c ON c.id = ip.customer_id
       LEFT JOIN sales s ON s.id = ip.sale_id
       WHERE ip.tenant_id = $1
       ORDER BY ip.id DESC`,
      [tid]
    );
    const schedules = await queryAll(
      `SELECT sc.*, c.name as customer_name, c.phone as customer_phone
       FROM installment_schedules sc
       JOIN customers c ON c.id = sc.customer_id
       WHERE sc.tenant_id = $1
       ORDER BY sc.due_date ASC`,
      [tid]
    );
    const nowMs = Date.now();
    const aging = {
      days_0_30: 0,
      days_31_60: 0,
      days_61_90: 0,
      days_90_plus: 0
    };
    for (const sc of schedules) {
      if (sc.status === "paid") continue;
      const rem = Math.max(0, Number(sc.amount) - Number(sc.paid_amount));
      const diffDays = Math.floor((nowMs - new Date(sc.due_date).getTime()) / 864e5);
      if (diffDays <= 30) aging.days_0_30 += rem;
      else if (diffDays <= 60) aging.days_31_60 += rem;
      else if (diffDays <= 90) aging.days_61_90 += rem;
      else aging.days_90_plus += rem;
    }
    const payments = await queryAll(
      `SELECT ipay.*, c.name as customer_name, c.phone as customer_phone
       FROM installment_payments ipay
       JOIN customers c ON c.id = ipay.customer_id
       WHERE ipay.tenant_id = $1
       ORDER BY ipay.id DESC LIMIT 60`,
      [tid]
    );
    const summary = {
      total_amount: plans.reduce((s, p) => s + Number(p.total_amount || 0), 0),
      collected_amount: plans.reduce(
        (s, p) => s + (Number(p.total_amount || 0) - Number(p.remaining_amount || 0)),
        0
      ),
      remaining_amount: plans.reduce((s, p) => s + Number(p.remaining_amount || 0), 0),
      overdue_amount: schedules.filter((sc) => sc.status === "overdue").reduce((s, sc) => s + Math.max(0, Number(sc.amount) - Number(sc.paid_amount)), 0),
      due_pending_amount: schedules.filter((sc) => sc.status === "pending").reduce((s, sc) => s + Math.max(0, Number(sc.amount) - Number(sc.paid_amount)), 0)
    };
    res.json({ customers, plans, schedules, payments, aging, summary });
  })
);
router6.post(
  "/customers",
  asyncHandler(async (req, res) => {
    const tid = req.user.tenant_id;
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
      credit_limit
    } = req.body || {};
    if (!name || !phone) {
      return res.status(400).json({ error: "\u064A\u0631\u062C\u0649 \u0625\u062F\u062E\u0627\u0644 \u0627\u0633\u0645 \u0627\u0644\u0639\u0645\u064A\u0644 \u0648\u0631\u0642\u0645 \u0627\u0644\u0647\u0627\u062A\u0641" });
    }
    if (id) {
      await query(
        `UPDATE customers
         SET name=$1, phone=$2, address=$3, id_number=$4, doc_notes=$5, guarantor_name=$6, guarantor_phone=$7, guarantor_id_number=$8, guarantor_doc_notes=$9, credit_limit=$10
         WHERE id=$11 AND tenant_id=$12`,
        [
          name,
          phone,
          address || "",
          id_number || "",
          doc_notes || "",
          guarantor_name || "",
          guarantor_phone || "",
          guarantor_id_number || "",
          guarantor_doc_notes || "",
          Number(credit_limit || 2e6),
          Number(id),
          tid
        ]
      );
      return res.json({ id: Number(id) });
    }
    const row = await queryOne(
      `INSERT INTO customers (tenant_id, name, phone, address, id_number, doc_notes, guarantor_name, guarantor_phone, guarantor_id_number, guarantor_doc_notes, credit_limit)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
      [
        tid,
        name,
        phone,
        address || "",
        id_number || "",
        doc_notes || "",
        guarantor_name || "",
        guarantor_phone || "",
        guarantor_id_number || "",
        guarantor_doc_notes || "",
        Number(credit_limit || 2e6)
      ]
    );
    res.status(201).json({ id: row.id });
  })
);
router6.post(
  "/plans/:planId/pay-receipt",
  asyncHandler(async (req, res) => {
    const tid = req.user.tenant_id;
    const planId = Number(req.params.planId);
    const { amount, notes = "" } = req.body || {};
    const plan = await queryOne(
      "SELECT * FROM installment_plans WHERE id = $1 AND tenant_id = $2",
      [planId, tid]
    );
    if (!plan) return res.status(404).json({ error: "\u062E\u0637\u0629 \u0627\u0644\u0623\u0642\u0633\u0627\u0637 \u063A\u064A\u0631 \u0645\u0648\u062C\u0648\u062F\u0629" });
    if (plan.status === "paid" || Number(plan.remaining_amount) <= 0) {
      return res.status(400).json({ error: "\u0647\u0630\u0647 \u0627\u0644\u062E\u0637\u0629 \u0645\u0633\u062F\u062F\u0629 \u0628\u0627\u0644\u0643\u0627\u0645\u0644 \u0645\u0633\u0628\u0642\u0627\u064B" });
    }
    const payAmt = Math.min(Number(plan.remaining_amount), Math.max(1, Number(amount || 0)));
    if (!payAmt || payAmt <= 0) {
      return res.status(400).json({ error: "\u064A\u0631\u062C\u0649 \u0625\u062F\u062E\u0627\u0644 \u0645\u0628\u0644\u063A \u0635\u062D\u064A\u062D \u0623\u0643\u0628\u0631 \u0645\u0646 \u0635\u0641\u0631" });
    }
    const receiptNo = `REC-${Date.now().toString().slice(-6)}`;
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    const result = await withTransaction(async (client) => {
      const schedRes = await client.query(
        `SELECT * FROM installment_schedules
         WHERE plan_id = $1 AND tenant_id = $2 AND status != 'paid'
         ORDER BY due_date ASC, id ASC`,
        [planId, tid]
      );
      let remainingToAllocate = payAmt;
      for (const sc of schedRes.rows) {
        if (remainingToAllocate <= 0) break;
        const scDue = Math.max(0, Number(sc.amount) - Number(sc.paid_amount));
        if (scDue <= 0) continue;
        const applied = Math.min(scDue, remainingToAllocate);
        const newScPaid = Number(sc.paid_amount) + applied;
        const newScStatus = newScPaid >= Number(sc.amount) ? "paid" : sc.status;
        await client.query(
          `UPDATE installment_schedules
           SET paid_amount = $1, status = $2, paid_at = $3, receipt_no = $4
           WHERE id = $5 AND tenant_id = $6`,
          [newScPaid, newScStatus, newScStatus === "paid" ? nowIso : sc.paid_at, receiptNo, sc.id, tid]
        );
        remainingToAllocate -= applied;
      }
      const newPlanRemaining = Math.max(0, Number(plan.remaining_amount) - payAmt);
      const newPlanStatus = newPlanRemaining <= 0 ? "paid" : "active";
      await client.query(
        "UPDATE installment_plans SET remaining_amount = $1, status = $2 WHERE id = $3 AND tenant_id = $4",
        [newPlanRemaining, newPlanStatus, planId, tid]
      );
      await client.query(
        `INSERT INTO installment_payments (tenant_id, plan_id, customer_id, receipt_no, amount, remaining_after, cashier_name, notes, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [tid, planId, plan.customer_id, receiptNo, payAmt, newPlanRemaining, req.user.name, String(notes || ""), nowIso]
      );
      await client.query(
        `UPDATE shifts
         SET installment_collections = installment_collections + $1, expected_cash = expected_cash + $2
         WHERE tenant_id = $3 AND status = 'open'`,
        [payAmt, payAmt, tid]
      );
      const custRes = await client.query(
        "SELECT id, name, phone FROM customers WHERE id = $1 AND tenant_id = $2",
        [plan.customer_id, tid]
      );
      return { newPlanRemaining, customer: custRes.rows[0] || null };
    });
    res.status(201).json({
      receipt: {
        receipt_no: receiptNo,
        payment_type: "installment_payment",
        customer: result.customer,
        total_amount: Number(plan.total_amount),
        paid_amount: payAmt,
        remaining_amount: result.newPlanRemaining,
        cashier_name: req.user.name,
        created_at: nowIso,
        items: [
          {
            product_name: notes ? `\u062F\u0641\u0639\u0629 \u062A\u0633\u062F\u064A\u062F \u0623\u0642\u0633\u0627\u0637 (${notes})` : `\u062F\u0641\u0639\u0629 \u062A\u0633\u062F\u064A\u062F \u0623\u0642\u0633\u0627\u0637 \u2014 \u062E\u0637\u0629 #${plan.id}`,
            qty: 1,
            unit_price: payAmt,
            line_total: payAmt
          }
        ]
      }
    });
  })
);
router6.post(
  "/pay/:scheduleId",
  asyncHandler(async (req, res) => {
    const tid = req.user.tenant_id;
    const scheduleId = Number(req.params.scheduleId);
    const { amount } = req.body || {};
    const sched = await queryOne(
      "SELECT * FROM installment_schedules WHERE id = $1 AND tenant_id = $2",
      [scheduleId, tid]
    );
    if (!sched) return res.status(404).json({ error: "\u0627\u0644\u0642\u0633\u0637 \u063A\u064A\u0631 \u0645\u0648\u062C\u0648\u062F" });
    if (sched.status === "paid") return res.status(400).json({ error: "\u0647\u0630\u0627 \u0627\u0644\u0642\u0633\u0637 \u0645\u0633\u062F\u062F \u0628\u0627\u0644\u0643\u0627\u0645\u0644" });
    const due = Number(sched.amount) - Number(sched.paid_amount);
    const payAmt = Math.min(due, Math.max(1, Number(amount || due)));
    const newPaid = Number(sched.paid_amount) + payAmt;
    const newStatus = newPaid >= Number(sched.amount) ? "paid" : sched.status;
    const receiptNo = `REC-${Date.now().toString().slice(-6)}`;
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    await query(
      `UPDATE installment_schedules SET paid_amount = $1, status = $2, paid_at = $3, receipt_no = $4 WHERE id = $5 AND tenant_id = $6`,
      [newPaid, newStatus, nowIso, receiptNo, scheduleId, tid]
    );
    const plan = await queryOne(
      "SELECT * FROM installment_plans WHERE id = $1 AND tenant_id = $2",
      [sched.plan_id, tid]
    );
    const newPlanRemaining = Math.max(0, Number(plan.remaining_amount) - payAmt);
    const planStatus = newPlanRemaining <= 0 ? "paid" : "active";
    await query(
      "UPDATE installment_plans SET remaining_amount = $1, status = $2 WHERE id = $3 AND tenant_id = $4",
      [newPlanRemaining, planStatus, plan.id, tid]
    );
    await query(
      `UPDATE shifts
       SET installment_collections = installment_collections + $1, expected_cash = expected_cash + $2
       WHERE tenant_id = $3 AND status = 'open'`,
      [payAmt, payAmt, tid]
    );
    const customer = await queryOne(
      "SELECT id, name, phone FROM customers WHERE id = $1 AND tenant_id = $2",
      [sched.customer_id, tid]
    );
    res.json({
      receipt: {
        receipt_no: receiptNo,
        payment_type: "installment_payment",
        customer,
        total_amount: Number(sched.amount),
        paid_amount: payAmt,
        remaining_amount: newPlanRemaining,
        cashier_name: req.user.name,
        created_at: nowIso,
        items: [
          {
            product_name: `\u062A\u0633\u062F\u064A\u062F \u0642\u0633\u0637 \u0631\u0642\u0645 #${sched.id} (\u0627\u0633\u062A\u062D\u0642\u0627\u0642 ${sched.due_date})`,
            qty: 1,
            unit_price: payAmt,
            line_total: payAmt
          }
        ]
      }
    });
  })
);
router6.get(
  "/payments/:id/receipt",
  asyncHandler(async (req, res) => {
    const tid = req.user.tenant_id;
    const pay = await queryOne(
      `SELECT ip.*, c.name as customer_name, c.phone as customer_phone, p.total_amount as plan_total
       FROM installment_payments ip
       JOIN customers c ON c.id = ip.customer_id
       JOIN installment_plans p ON p.id = ip.plan_id
       WHERE ip.id = $1 AND ip.tenant_id = $2`,
      [Number(req.params.id), tid]
    );
    if (!pay) return res.status(404).json({ error: "\u0627\u0644\u0648\u0635\u0644 \u063A\u064A\u0631 \u0645\u0648\u062C\u0648\u062F" });
    res.json({
      receipt: {
        receipt_no: pay.receipt_no,
        payment_type: "installment_payment",
        customer: { id: pay.customer_id, name: pay.customer_name, phone: pay.customer_phone },
        total_amount: Number(pay.plan_total),
        paid_amount: Number(pay.amount),
        remaining_amount: Number(pay.remaining_after),
        cashier_name: pay.cashier_name,
        created_at: pay.created_at,
        items: [
          {
            product_name: pay.notes ? `\u062F\u0641\u0639\u0629 \u062A\u0633\u062F\u064A\u062F \u0623\u0642\u0633\u0627\u0637 (${pay.notes})` : `\u062F\u0641\u0639\u0629 \u062A\u0633\u062F\u064A\u062F \u0623\u0642\u0633\u0627\u0637 \u2014 \u062E\u0637\u0629 #${pay.plan_id}`,
            qty: 1,
            unit_price: Number(pay.amount),
            line_total: Number(pay.amount)
          }
        ]
      }
    });
  })
);
router6.delete(
  "/customers/:id",
  requireManager,
  asyncHandler(async (req, res) => {
    const tid = req.user.tenant_id;
    const custId = Number(req.params.id);
    const activeDebt = await queryOne(
      `SELECT COALESCE(SUM(remaining_amount), 0) as debt FROM installment_plans
       WHERE tenant_id = $1 AND customer_id = $2 AND status != 'paid'`,
      [tid, custId]
    ) || { debt: 0 };
    if (activeDebt.debt > 0) {
      return res.status(400).json({
        error: "\u0644\u0627 \u064A\u0645\u0643\u0646 \u062D\u0630\u0641 \u0627\u0644\u0645\u0634\u062A\u0631\u0643 \u0644\u0623\u0646 \u0644\u062F\u064A\u0647 \u0623\u0642\u0633\u0627\u0637\u0627\u064B \u063A\u064A\u0631 \u0645\u0643\u062A\u0645\u0644\u0629 \u0628\u0639\u062F"
      });
    }
    await query("DELETE FROM customers WHERE id = $1 AND tenant_id = $2", [custId, tid]);
    res.json({ ok: true });
  })
);
router6.delete(
  "/cleanup-paid",
  requireManager,
  asyncHandler(async (req, res) => {
    const tid = req.user.tenant_id;
    const paidPlans = await queryAll(
      `SELECT id FROM installment_plans WHERE tenant_id = $1 AND status = 'paid'`,
      [tid]
    );
    for (const p of paidPlans) {
      await query("DELETE FROM installment_schedules WHERE plan_id = $1 AND tenant_id = $2", [
        p.id,
        tid
      ]);
      await query("DELETE FROM installment_plans WHERE id = $1 AND tenant_id = $2", [p.id, tid]);
    }
    res.json({ deleted_plans: paidPlans.length });
  })
);
var installments_default = router6;

// server/routes/hr.ts
import { Router as Router7 } from "express";
var router7 = Router7();
router7.use(requireAuth, requireTenant);
function getCurrentMonth() {
  return (/* @__PURE__ */ new Date()).toISOString().slice(0, 7);
}
router7.get(
  "/",
  asyncHandler(async (req, res) => {
    const tid = req.user.tenant_id;
    const currentMonth = getCurrentMonth();
    const rawEmployees = await queryAll(
      "SELECT * FROM employees WHERE tenant_id = $1 ORDER BY id DESC",
      [tid]
    );
    const employees = await Promise.all(
      rawEmployees.map(async (emp) => {
        const absStats = await queryOne(
          `SELECT COUNT(*) as cnt, COALESCE(SUM(deduction_amount), 0) as total
           FROM attendance
           WHERE tenant_id = $1 AND employee_id = $2 AND status = 'absent' AND salary_payment_id IS NULL`,
          [tid, emp.id]
        ) || { cnt: 0, total: 0 };
        const manualStats = await queryOne(
          `SELECT COALESCE(SUM(amount), 0) as total
           FROM employee_deductions
           WHERE tenant_id = $1 AND employee_id = $2 AND salary_payment_id IS NULL`,
          [tid, emp.id]
        ) || { total: 0 };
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
          current_month_payment: payment || null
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
      "SELECT * FROM expenses WHERE tenant_id = $1 ORDER BY id DESC LIMIT 60",
      [tid]
    );
    const shifts = await queryAll(
      "SELECT * FROM shifts WHERE tenant_id = $1 ORDER BY id DESC LIMIT 20",
      [tid]
    );
    res.json({ employees, attendance, deductions, salaryPayments, expenses, shifts, currentMonth });
  })
);
router7.post(
  "/expenses",
  asyncHandler(async (req, res) => {
    const tid = req.user.tenant_id;
    const { title, category, amount, receipt_image, notes } = req.body || {};
    if (!title || !amount) {
      return res.status(400).json({ error: "\u064A\u0631\u062C\u0649 \u0625\u062F\u062E\u0627\u0644 \u0639\u0646\u0648\u0627\u0646 \u0627\u0644\u0645\u0635\u0631\u0648\u0641 \u0648\u0627\u0644\u0645\u0628\u0644\u063A" });
    }
    const amt = Number(amount);
    if (!Number.isFinite(amt) || amt <= 0) {
      return res.status(400).json({ error: "\u064A\u0631\u062C\u0649 \u0625\u062F\u062E\u0627\u0644 \u0645\u0628\u0644\u063A \u0635\u062D\u064A\u062D \u0623\u0643\u0628\u0631 \u0645\u0646 \u0635\u0641\u0631" });
    }
    const prefix = category === "\u0645\u0634\u062A\u0631\u064A\u0627\u062A" ? "PUR" : category === "\u0631\u0648\u0627\u062A\u0628" ? "SAL" : "EXP";
    const voucherNo = `${prefix}-${Date.now().toString().slice(-6)}`;
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    const row = await queryOne(
      `INSERT INTO expenses (tenant_id, voucher_no, title, category, amount, receipt_image, notes, created_by, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
      [
        tid,
        voucherNo,
        String(title).trim(),
        category || "\u0646\u062B\u0631\u064A\u0629",
        amt,
        receipt_image || "",
        notes || "",
        req.user.name,
        nowIso
      ]
    );
    await query(
      `UPDATE shifts
       SET expenses_total = expenses_total + $1, expected_cash = expected_cash - $2
       WHERE tenant_id = $3 AND status = 'open'`,
      [amt, amt, tid]
    );
    res.status(201).json({
      id: row.id,
      voucher: {
        receipt_no: voucherNo,
        payment_type: category === "\u0645\u0634\u062A\u0631\u064A\u0627\u062A" ? "purchase_voucher" : category === "\u0631\u0648\u0627\u062A\u0628" ? "salary_voucher" : "expense_voucher",
        total_amount: amt,
        paid_amount: amt,
        remaining_amount: 0,
        cashier_name: req.user.name,
        created_at: nowIso,
        customer: { name: title, phone: notes || category },
        items: [
          {
            product_name: `${category || "\u0645\u0635\u0631\u0648\u0641"}: ${title}`,
            qty: 1,
            unit_price: amt,
            line_total: amt
          }
        ]
      }
    });
  })
);
router7.post(
  "/employees/:id/pay-salary",
  requireManager,
  asyncHandler(async (req, res) => {
    const tid = req.user.tenant_id;
    const empId = Number(req.params.id);
    const emp = await queryOne("SELECT * FROM employees WHERE id = $1 AND tenant_id = $2", [
      empId,
      tid
    ]);
    if (!emp) return res.status(404).json({ error: "\u0627\u0644\u0645\u0648\u0638\u0641 \u063A\u064A\u0631 \u0645\u0648\u062C\u0648\u062F" });
    const requestedMonth = String(req.body?.period_month || getCurrentMonth()).trim();
    if (!/^\d{4}-\d{2}$/.test(requestedMonth)) {
      return res.status(400).json({ error: "\u0635\u064A\u063A\u0629 \u0627\u0644\u0634\u0647\u0631 \u063A\u064A\u0631 \u0635\u0627\u0644\u062D\u0629" });
    }
    const existingPayment = await queryOne(
      `SELECT id FROM salary_payments
       WHERE tenant_id = $1 AND employee_id = $2 AND period_month = $3`,
      [tid, empId, requestedMonth]
    );
    if (existingPayment) {
      return res.status(409).json({
        error: `\u062A\u0645 \u0625\u0635\u062F\u0627\u0631 \u0648\u0637\u0628\u0627\u0639\u0629 \u0631\u0627\u062A\u0628 \u0627\u0644\u0645\u0648\u0638\u0641 \u0644\u0634\u0647\u0631 (${requestedMonth}) \u0645\u0633\u0628\u0642\u0627\u064B. \u0627\u0644\u0637\u0628\u0627\u0639\u0629 \u0645\u062A\u0627\u062D\u0629 \u0644\u0645\u0631\u0629 \u0648\u0627\u062D\u062F\u0629 \u0641\u0642\u0637 \u0648\u0644\u0627 \u064A\u0645\u0643\u0646 \u0627\u0644\u062A\u0631\u0627\u062C\u0639 \u0639\u0646\u0647\u0627.`
      });
    }
    const absStats = await queryOne(
      `SELECT COUNT(*) as cnt, COALESCE(SUM(deduction_amount), 0) as total
       FROM attendance
       WHERE tenant_id = $1 AND employee_id = $2 AND status = 'absent' AND salary_payment_id IS NULL`,
      [tid, empId]
    ) || { cnt: 0, total: 0 };
    const manualStats = await queryOne(
      `SELECT COALESCE(SUM(amount), 0) as total
       FROM employee_deductions
       WHERE tenant_id = $1 AND employee_id = $2 AND salary_payment_id IS NULL`,
      [tid, empId]
    ) || { total: 0 };
    const baseSalary = Number(emp.base_salary || 0);
    const absenceDeductionTotal = Number(absStats.total || 0);
    const manualDeductionTotal = Number(manualStats.total || 0);
    const netSalary = Math.max(0, baseSalary - absenceDeductionTotal - manualDeductionTotal);
    const notes = String(req.body?.notes || `\u0631\u0627\u062A\u0628 \u0634\u0647\u0631 ${requestedMonth}`).trim();
    const voucherNo = `SAL-${Date.now().toString().slice(-6)}`;
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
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
          req.user.name,
          nowIso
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
         VALUES ($1, $2, $3, '\u0631\u0648\u0627\u062A\u0628', $4, $5, 1, $6, $7)`,
        [tid, voucherNo, `\u0635\u0631\u0641 \u0631\u0627\u062A\u0628: ${emp.name} (${requestedMonth})`, netSalary, notes, req.user.name, nowIso]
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
        product_name: `\u0627\u0644\u0631\u0627\u062A\u0628 \u0627\u0644\u0623\u0633\u0627\u0633\u064A (${emp.position}) \u2014 ${requestedMonth}`,
        qty: 1,
        unit_price: baseSalary,
        line_total: baseSalary
      }
    ];
    if (absStats.cnt > 0 && absenceDeductionTotal > 0) {
      items.push({
        product_name: `\u062E\u0635\u0645 \u063A\u064A\u0627\u0628 (${absStats.cnt} \u064A\u0648\u0645)`,
        qty: absStats.cnt,
        unit_price: -Math.round(absenceDeductionTotal / absStats.cnt),
        line_total: -absenceDeductionTotal
      });
    }
    if (manualDeductionTotal > 0) {
      items.push({
        product_name: "\u062E\u0635\u0648\u0645\u0627\u062A \u0625\u0636\u0627\u0641\u064A\u0629 \u0645\u0633\u062C\u0644\u0629 \u0645\u0646 \u0627\u0644\u0645\u062F\u064A\u0631",
        qty: 1,
        unit_price: -manualDeductionTotal,
        line_total: -manualDeductionTotal
      });
    }
    res.status(201).json({
      voucher: {
        receipt_no: voucherNo,
        payment_type: "salary_voucher",
        total_amount: netSalary,
        paid_amount: netSalary,
        remaining_amount: 0,
        cashier_name: req.user.name,
        created_at: nowIso,
        customer: { name: emp.name, phone: emp.phone || emp.position },
        items
      }
    });
  })
);
router7.post(
  "/employees",
  requireManager,
  asyncHandler(async (req, res) => {
    const tid = req.user.tenant_id;
    const { name, phone, position, base_salary, absence_deduction } = req.body || {};
    if (!name) return res.status(400).json({ error: "\u064A\u0631\u062C\u0649 \u0625\u062F\u062E\u0627\u0644 \u0627\u0633\u0645 \u0627\u0644\u0645\u0648\u0638\u0641" });
    const row = await queryOne(
      `INSERT INTO employees (tenant_id, name, phone, position, base_salary, absence_deduction)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
      [
        tid,
        String(name).trim(),
        String(phone || "").trim(),
        String(position || "\u0645\u0648\u0638\u0641 \u0645\u0628\u064A\u0639\u0627\u062A").trim(),
        Math.max(0, Number(base_salary || 0)),
        Math.max(0, Number(absence_deduction || 0))
      ]
    );
    res.status(201).json({ id: row.id });
  })
);
router7.put(
  "/employees/:id",
  requireManager,
  asyncHandler(async (req, res) => {
    const tid = req.user.tenant_id;
    const empId = Number(req.params.id);
    const existing = await queryOne("SELECT * FROM employees WHERE id = $1 AND tenant_id = $2", [
      empId,
      tid
    ]);
    if (!existing) return res.status(404).json({ error: "\u0627\u0644\u0645\u0648\u0638\u0641 \u063A\u064A\u0631 \u0645\u0648\u062C\u0648\u062F" });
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
        tid
      ]
    );
    res.json({ ok: true });
  })
);
router7.delete(
  "/employees/:id",
  requireManager,
  asyncHandler(async (req, res) => {
    await query("DELETE FROM employees WHERE id = $1 AND tenant_id = $2", [
      Number(req.params.id),
      req.user.tenant_id
    ]);
    res.json({ ok: true });
  })
);
router7.post(
  "/attendance",
  asyncHandler(async (req, res) => {
    const tid = req.user.tenant_id;
    const { employee_id, date, status, notes, deduction_amount } = req.body || {};
    if (!employee_id || !date) {
      return res.status(400).json({ error: "\u064A\u0631\u062C\u0649 \u062A\u062D\u062F\u064A\u062F \u0627\u0644\u0645\u0648\u0638\u0641 \u0648\u0627\u0644\u062A\u0627\u0631\u064A\u062E" });
    }
    const emp = await queryOne("SELECT * FROM employees WHERE id = $1 AND tenant_id = $2", [
      Number(employee_id),
      tid
    ]);
    if (!emp) {
      return res.status(404).json({ error: "\u0627\u0644\u0645\u0648\u0638\u0641 \u063A\u064A\u0631 \u0645\u0648\u062C\u0648\u062F" });
    }
    const safeStatus = ["present", "late", "absent", "leave"].includes(status) ? status : "present";
    let deduction = 0;
    if (safeStatus === "absent") {
      if (req.user.role === "manager" && deduction_amount !== void 0 && deduction_amount !== null && deduction_amount !== "") {
        deduction = Math.max(0, Number(deduction_amount));
      } else {
        deduction = Math.max(0, Number(emp.absence_deduction || 0));
      }
    }
    const row = await queryOne(
      `INSERT INTO attendance (tenant_id, employee_id, date, status, deduction_amount, notes)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
      [tid, emp.id, String(date), safeStatus, deduction, String(notes || "").trim()]
    );
    res.status(201).json({ id: row.id, deduction_amount: deduction });
  })
);
router7.post(
  "/deductions",
  requireManager,
  asyncHandler(async (req, res) => {
    const tid = req.user.tenant_id;
    const { employee_id, amount, reason, date } = req.body || {};
    if (!employee_id || !amount) {
      return res.status(400).json({ error: "\u064A\u0631\u062C\u0649 \u062A\u062D\u062F\u064A\u062F \u0627\u0644\u0645\u0648\u0638\u0641 \u0648\u0645\u0628\u0644\u063A \u0627\u0644\u062E\u0635\u0645" });
    }
    const emp = await queryOne("SELECT id FROM employees WHERE id = $1 AND tenant_id = $2", [
      Number(employee_id),
      tid
    ]);
    if (!emp) {
      return res.status(404).json({ error: "\u0627\u0644\u0645\u0648\u0638\u0641 \u063A\u064A\u0631 \u0645\u0648\u062C\u0648\u062F" });
    }
    const amt = Number(amount);
    if (!Number.isFinite(amt) || amt <= 0) {
      return res.status(400).json({ error: "\u0645\u0628\u0644\u063A \u0627\u0644\u062E\u0635\u0645 \u064A\u062C\u0628 \u0623\u0646 \u064A\u0643\u0648\u0646 \u0623\u0643\u0628\u0631 \u0645\u0646 \u0635\u0641\u0631" });
    }
    const row = await queryOne(
      `INSERT INTO employee_deductions (tenant_id, employee_id, amount, reason, date, created_by)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
      [
        tid,
        Number(employee_id),
        amt,
        String(reason || "\u062E\u0635\u0645 \u0625\u062F\u0627\u0631\u064A").trim(),
        String(date || (/* @__PURE__ */ new Date()).toISOString().slice(0, 10)),
        req.user.name
      ]
    );
    res.status(201).json({ id: row.id });
  })
);
router7.delete(
  "/deductions/:id",
  requireManager,
  asyncHandler(async (req, res) => {
    const tid = req.user.tenant_id;
    const id = Number(req.params.id);
    const existing = await queryOne(
      "SELECT id, salary_payment_id FROM employee_deductions WHERE id = $1 AND tenant_id = $2",
      [id, tid]
    );
    if (!existing) return res.status(404).json({ error: "\u0627\u0644\u062E\u0635\u0645 \u063A\u064A\u0631 \u0645\u0648\u062C\u0648\u062F" });
    if (existing.salary_payment_id) {
      return res.status(400).json({ error: "\u0644\u0627 \u064A\u0645\u0643\u0646 \u062D\u0630\u0641 \u062E\u0635\u0645 \u062A\u0645 \u062A\u0635\u0641\u064A\u0629 \u0631\u0627\u062A\u0628 \u0627\u0644\u0645\u0648\u0638\u0641 \u0639\u0644\u064A\u0647 \u0645\u0633\u0628\u0642\u0627\u064B" });
    }
    await query("DELETE FROM employee_deductions WHERE id = $1 AND tenant_id = $2", [id, tid]);
    res.json({ ok: true });
  })
);
router7.post(
  "/shifts/open",
  asyncHandler(async (req, res) => {
    const tid = req.user.tenant_id;
    const existing = await queryOne(
      `SELECT id FROM shifts WHERE tenant_id = $1 AND status = 'open'`,
      [tid]
    );
    if (existing) {
      if (req.user.role === "manager" && req.body?.force_new) {
        await query(
          `UPDATE shifts SET status = 'closed', closed_at = NOW(), actual_cash = expected_cash, variance = 0
           WHERE id = $1 AND tenant_id = $2`,
          [existing.id, tid]
        );
      } else {
        return res.status(400).json({ error: "\u062A\u0648\u062C\u062F \u0648\u0631\u062F\u064A\u0629 \u0645\u0641\u062A\u0648\u062D\u0629 \u062D\u0627\u0644\u064A\u0627\u064B\u060C \u064A\u0631\u062C\u0649 \u0625\u063A\u0644\u0627\u0642\u0647\u0627 \u0623\u0648\u0644\u0627\u064B" });
      }
    }
    const opening = Math.max(0, Number(req.body?.opening_cash || 0));
    const row = await queryOne(
      `INSERT INTO shifts (tenant_id, cashier_id, cashier_name, opening_cash, expected_cash, status)
       VALUES ($1, $2, $3, $4, $5, 'open') RETURNING id`,
      [tid, req.user.id, req.user.name, opening, opening]
    );
    res.status(201).json({ id: row.id });
  })
);
router7.put(
  "/shifts/:id",
  requireManager,
  asyncHandler(async (req, res) => {
    const tid = req.user.tenant_id;
    const shiftId = Number(req.params.id);
    const existing = await queryOne("SELECT * FROM shifts WHERE id = $1 AND tenant_id = $2", [
      shiftId,
      tid
    ]);
    if (!existing) return res.status(404).json({ error: "\u0627\u0644\u0648\u0631\u062F\u064A\u0629 \u063A\u064A\u0631 \u0645\u0648\u062C\u0648\u062F\u0629" });
    const opening_cash = Number(req.body?.opening_cash ?? existing.opening_cash);
    const cash_sales = Number(req.body?.cash_sales ?? existing.cash_sales);
    const installment_collections = Number(
      req.body?.installment_collections ?? existing.installment_collections
    );
    const expenses_total = Number(req.body?.expenses_total ?? existing.expenses_total);
    const expected_cash = opening_cash + cash_sales + installment_collections - expenses_total;
    const status = req.body?.status === "open" ? "open" : req.body?.status === "closed" ? "closed" : existing.status;
    const actual_cash = req.body?.actual_cash !== void 0 && req.body?.actual_cash !== null ? Number(req.body.actual_cash) : existing.actual_cash;
    const variance = actual_cash !== null && actual_cash !== void 0 ? actual_cash - expected_cash : null;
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
        tid
      ]
    );
    res.json({ ok: true });
  })
);
router7.post(
  "/shifts/close",
  asyncHandler(async (req, res) => {
    const tid = req.user.tenant_id;
    const openShift = await queryOne(
      `SELECT * FROM shifts WHERE tenant_id = $1 AND status = 'open' ORDER BY id DESC LIMIT 1`,
      [tid]
    );
    if (!openShift) return res.status(404).json({ error: "\u0644\u0627 \u062A\u0648\u062C\u062F \u0648\u0631\u062F\u064A\u0629 \u0645\u0641\u062A\u0648\u062D\u0629" });
    const actual = Number(req.body?.actual_cash ?? openShift.expected_cash);
    const variance = actual - Number(openShift.expected_cash);
    await query(
      `UPDATE shifts SET actual_cash = $1, variance = $2, closed_at = NOW(), status = 'closed'
       WHERE id = $3 AND tenant_id = $4`,
      [actual, variance, openShift.id, tid]
    );
    const closed = await queryOne("SELECT * FROM shifts WHERE id = $1 AND tenant_id = $2", [
      openShift.id,
      tid
    ]);
    res.json({ z_report: closed });
  })
);
var hr_default = router7;

// server/routes/public.ts
import { Router as Router8 } from "express";
var router8 = Router8();
router8.get(
  "/images/:id",
  asyncHandler(async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).end();
    }
    const img = await queryOne(
      "SELECT mime_type, data FROM product_images WHERE id = $1",
      [id]
    );
    if (!img) {
      return res.status(404).end();
    }
    res.setHeader("Content-Type", img.mime_type);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "public, max-age=86400");
    res.send(img.data);
  })
);
router8.get(
  "/stores",
  asyncHandler(async (_req, res) => {
    const stores = await queryAll(
      `SELECT slug, name, logo_url, phone, address
       FROM tenants
       WHERE status IN ('active', 'grace_readonly')
       ORDER BY id ASC`
    );
    res.json(stores);
  })
);
router8.get(
  "/stores/:slug/products",
  asyncHandler(async (req, res) => {
    const slug = String(req.params.slug || "").trim().toLowerCase();
    const store = await queryOne(
      `SELECT id, slug, name, logo_url, phone, address, usd_rate, show_usd
       FROM tenants
       WHERE slug = $1 AND status IN ('active', 'grace_readonly')`,
      [slug]
    );
    if (!store) {
      return res.status(404).json({ error: "\u0627\u0644\u0645\u062A\u062C\u0631 \u063A\u064A\u0631 \u0645\u0648\u062C\u0648\u062F \u0623\u0648 \u063A\u064A\u0631 \u0645\u062A\u0627\u062D \u062D\u0627\u0644\u064A\u0627\u064B" });
    }
    const products = await queryAll(
      `SELECT id, name, category, unit, sell_price, installment_price, image_url,
              CASE WHEN quantity > 0 THEN 1 ELSE 0 END as in_stock
       FROM products
       WHERE tenant_id = $1 AND is_public = 1
       ORDER BY id DESC`,
      [store.id]
    );
    res.json({
      store: {
        slug: store.slug,
        name: store.name,
        logo_url: store.logo_url,
        phone: store.phone,
        address: store.address,
        usd_rate: store.usd_rate,
        show_usd: Boolean(store.show_usd)
      },
      products
    });
  })
);
var public_default = router8;

// server/index.ts
var app = express();
app.set("trust proxy", 1);
app.disable("x-powered-by");
app.use(
  helmet({
    crossOriginResourcePolicy: { policy: "cross-origin" },
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
        fontSrc: ["'self'", "https://fonts.gstatic.com", "data:"],
        imgSrc: ["'self'", "data:", "blob:", "https:"],
        connectSrc: ["'self'"]
      }
    }
  })
);
var allowedOrigins = [
  process.env.CORS_ORIGIN,
  process.env.PUBLIC_STOREFRONT_ORIGIN,
  process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : void 0,
  process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : void 0
].flatMap((v) => v ? v.split(",") : []).map((s) => s.trim()).filter(Boolean);
app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin) return callback(null, true);
      if (allowedOrigins.length === 0 && process.env.NODE_ENV !== "production") {
        return callback(null, true);
      }
      if (allowedOrigins.includes(origin)) {
        return callback(null, true);
      }
      return callback(new Error("Not allowed by CORS"));
    },
    credentials: true
  })
);
app.use(express.json({ limit: "5mb" }));
var apiLimiter = rateLimit2({
  windowMs: 15 * 60 * 1e3,
  max: 300,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "\u062A\u0645 \u0625\u0631\u0633\u0627\u0644 \u0637\u0644\u0628\u0627\u062A \u0643\u062B\u064A\u0631\u0629 \u062C\u062F\u0627\u064B\u060C \u064A\u0631\u062C\u0649 \u0627\u0644\u0645\u062D\u0627\u0648\u0644\u0629 \u0628\u0639\u062F \u0642\u0644\u064A\u0644" }
});
app.use("/api", apiLimiter);
app.use("/api/auth", auth_default);
app.use("/api/admin", admin_default);
app.use("/api/store", store_default);
app.use("/api/pos", pos_default);
app.use("/api/inventory", inventory_default);
app.use("/api/installments", installments_default);
app.use("/api/hr", hr_default);
app.use("/api/public", public_default);
if (!process.env.VERCEL) {
  const distDir = path.resolve(process.cwd(), "dist");
  if (fs.existsSync(distDir)) {
    app.use(express.static(distDir, { dotfiles: "deny" }));
    app.get("*", (req, res) => {
      if (req.path.startsWith("/api/")) {
        return res.status(404).json({ error: "\u0627\u0644\u0645\u0633\u0627\u0631 \u063A\u064A\u0631 \u0645\u0648\u062C\u0648\u062F" });
      }
      res.sendFile(path.join(distDir, "index.html"));
    });
  }
}
app.use((err, _req, res, _next) => {
  if (process.env.NODE_ENV !== "production") {
    console.error("[Server Error]", err);
  }
  const status = err?.status || 500;
  res.status(status).json({
    error: status === 403 ? "\u063A\u064A\u0631 \u0645\u0635\u0631\u062D" : "\u062D\u062F\u062B \u062E\u0637\u0623 \u063A\u064A\u0631 \u0645\u062A\u0648\u0642\u0639 \u0641\u064A \u0627\u0644\u062E\u0627\u062F\u0645"
  });
});
var dbInitPromise = null;
function ensureDbReady() {
  if (!dbInitPromise) {
    dbInitPromise = initDatabase().catch((err) => {
      dbInitPromise = null;
      throw err;
    });
  }
  return dbInitPromise;
}
if (!process.env.VERCEL) {
  const PORT = Number(process.env.PORT || 3001);
  ensureDbReady().then(() => {
    app.listen(PORT, "0.0.0.0", () => {
      console.log(`\u0646\u0638\u0627\u0645 \u0645\u062D\u0627\u0633\u0628\u064A API running on port ${PORT}`);
    });
  }).catch((err) => {
    console.error("[FATAL] Failed to initialize PostgreSQL database:", err);
    process.exit(1);
  });
}
var server_default = app;

// api/_handler.ts
async function handler(req, res) {
  await ensureDbReady();
  return server_default(req, res);
}
export {
  handler as default
};
