import { Router } from 'express';
import { queryAll, queryOne } from '../db.ts';
import { asyncHandler } from '../auth.ts';

const router = Router();

// Serve persistent product images stored in PostgreSQL
router.get(
  '/images/:id',
  asyncHandler(async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).end();
    }
    const img = await queryOne<{ mime_type: string; data: Buffer }>(
      'SELECT mime_type, data FROM product_images WHERE id = $1',
      [id]
    );
    if (!img) {
      return res.status(404).end();
    }
    res.setHeader('Content-Type', img.mime_type);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.send(img.data);
  })
);

// Public read-only list of active stores for the citizen storefront website
router.get(
  '/stores',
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

// Public read-only catalog for a specific store (never exposes buy_price or internal data)
router.get(
  '/stores/:slug/products',
  asyncHandler(async (req, res) => {
    const slug = String(req.params.slug || '').trim().toLowerCase();
    const store = await queryOne<{
      id: number;
      slug: string;
      name: string;
      logo_url: string;
      phone: string;
      address: string;
      usd_rate: number;
      show_usd: number;
    }>(
      `SELECT id, slug, name, logo_url, phone, address, usd_rate, show_usd
       FROM tenants
       WHERE slug = $1 AND status IN ('active', 'grace_readonly')`,
      [slug]
    );

    if (!store) {
      return res.status(404).json({ error: 'المتجر غير موجود أو غير متاح حالياً' });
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
        show_usd: Boolean(store.show_usd),
      },
      products,
    });
  })
);

export default router;
