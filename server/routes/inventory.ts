import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import { db, uploadsDir } from '../db.ts';
import { requireAuth, requireManager, requireTenant, type AuthedRequest } from '../auth.ts';

const router = Router();
router.use(requireAuth, requireTenant);

const MAX_IMAGE_BYTES = 2 * 1024 * 1024; // 2 MB

function detectImageExtension(buf: Buffer): 'png' | 'jpg' | 'webp' | null {
  if (buf.length < 12) return null;
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return 'png';
  }
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'jpg';
  }
  // WEBP: RIFF....WEBP
  if (
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'webp';
  }
  return null;
}

function sanitizeImageUrl(url: unknown): string {
  const s = String(url || '').trim();
  if (!s) return '';
  if (s.startsWith('/uploads/products/')) return s;
  if (s.startsWith('https://')) return s;
  return '';
}

router.post('/upload-image', (req: AuthedRequest, res) => {
  const tid = req.user!.tenant_id!;
  const { image_base64 } = req.body || {};
  if (typeof image_base64 !== 'string' || !image_base64) {
    return res.status(400).json({ error: 'يرجى اختيار صورة صالحة' });
  }

  const match = image_base64.match(/^data:image\/(png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=]+)$/);
  if (!match) {
    return res.status(400).json({ error: 'صيغة الصورة غير مدعومة. المسموح: PNG, JPG, WEBP فقط' });
  }

  const buffer = Buffer.from(match[2], 'base64');
  if (buffer.length === 0 || buffer.length > MAX_IMAGE_BYTES) {
    return res.status(400).json({ error: 'حجم الصورة يجب أن يكون أقل من 2 ميجابايت' });
  }

  const ext = detectImageExtension(buffer);
  if (!ext) {
    return res.status(400).json({ error: 'ملف الصورة غير صالح أو تالف' });
  }

  const tenantDir = path.join(uploadsDir, 'products', String(tid));
  if (!fs.existsSync(tenantDir)) {
    fs.mkdirSync(tenantDir, { recursive: true });
  }

  const fileName = `${crypto.randomUUID()}.${ext}`;
  const filePath = path.join(tenantDir, fileName);
  fs.writeFileSync(filePath, buffer);

  res.status(201).json({ image_url: `/uploads/products/${tid}/${fileName}` });
});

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
    image_url,
    is_public,
  } = req.body || {};

  if (!barcode || !name) {
    return res.status(400).json({ error: 'يرجى إدخال الباركود واسم المادة' });
  }

  const cashPrice = Math.max(0, Number(sell_price || 0));
  const instPrice = Math.max(0, Number(installment_price || cashPrice));
  const safeImageUrl = sanitizeImageUrl(image_url);
  const publicFlag = is_public === false || is_public === 0 ? 0 : 1;

  try {
    const info = db
      .prepare(
        `INSERT INTO products (tenant_id, barcode, name, category, unit, buy_price, sell_price, installment_price, quantity, min_stock, reorder_qty, image_url, is_public)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        tid,
        String(barcode).trim(),
        String(name).trim(),
        String(category || 'عام').trim(),
        String(unit || 'قطعة').trim(),
        Math.max(0, Number(buy_price || 0)),
        cashPrice,
        instPrice,
        Math.max(0, Math.floor(Number(quantity || 0))),
        Math.max(0, Math.floor(Number(min_stock ?? 5))),
        Math.max(0, Math.floor(Number(reorder_qty ?? 15))),
        safeImageUrl,
        publicFlag
      );
    res.status(201).json({ id: info.lastInsertRowid, image_url: safeImageUrl });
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
    image_url,
    is_public,
  } = req.body || {};

  if (!barcode || !name) {
    return res.status(400).json({ error: 'يرجى إدخال الباركود واسم المادة' });
  }

  const cashPrice = Math.max(0, Number(sell_price || 0));
  const instPrice = Math.max(0, Number(installment_price || cashPrice));
  const safeImageUrl = sanitizeImageUrl(image_url);
  const publicFlag = is_public === false || is_public === 0 ? 0 : 1;

  db.prepare(
    `UPDATE products
     SET barcode = ?, name = ?, category = ?, unit = ?, buy_price = ?, sell_price = ?, installment_price = ?, quantity = ?, min_stock = ?, reorder_qty = ?, image_url = ?, is_public = ?
     WHERE id = ? AND tenant_id = ?`
  ).run(
    String(barcode).trim(),
    String(name).trim(),
    String(category || 'عام').trim(),
    String(unit || 'قطعة').trim(),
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
  );
  res.json({ ok: true, image_url: safeImageUrl });
});

router.delete('/:id', requireManager, (req: AuthedRequest, res) => {
  db.prepare('DELETE FROM products WHERE id = ? AND tenant_id = ?').run(
    Number(req.params.id),
    req.user!.tenant_id!
  );
  res.json({ ok: true });
});

export default router;
