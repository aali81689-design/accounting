import { Router } from 'express';
import { db } from '../db.ts';

const router = Router();

// Public read-only list of active stores for the citizen storefront website
router.get('/stores', (_req, res) => {
  const stores = db
    .prepare(
      `SELECT slug, name, logo_url, phone, address
       FROM tenants
       WHERE status IN ('active', 'grace_readonly')
       ORDER BY id ASC`
    )
    .all();
  res.json(stores);
});

// Public read-only catalog for a specific store (never exposes buy_price or internal data)
router.get('/stores/:slug/products', (req, res) => {
  const slug = String(req.params.slug || '').trim().toLowerCase();
  const store = db
    .prepare(
      `SELECT id, slug, name, logo_url, phone, address, usd_rate, show_usd
       FROM tenants
       WHERE slug = ? AND status IN ('active', 'grace_readonly')`
    )
    .get(slug) as
    | {
        id: number;
        slug: string;
        name: string;
        logo_url: string;
        phone: string;
        address: string;
        usd_rate: number;
        show_usd: number;
      }
    | undefined;

  if (!store) {
    return res.status(404).json({ error: 'المتجر غير موجود أو غير متاح حالياً' });
  }

  const products = db
    .prepare(
      `SELECT id, name, category, unit, sell_price, installment_price, image_url,
              CASE WHEN quantity > 0 THEN 1 ELSE 0 END as in_stock
       FROM products
       WHERE tenant_id = ? AND is_public = 1
       ORDER BY id DESC`
    )
    .all(store.id);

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
});

export default router;
