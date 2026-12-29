import 'dotenv/config';
import express, { type Request, type Response, type NextFunction } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import path from 'node:path';
import fs from 'node:fs';
import { initDatabase } from './db.ts';
import authRoutes from './routes/auth.ts';
import adminRoutes from './routes/admin.ts';
import storeRoutes from './routes/store.ts';
import posRoutes from './routes/pos.ts';
import inventoryRoutes from './routes/inventory.ts';
import installmentsRoutes from './routes/installments.ts';
import hrRoutes from './routes/hr.ts';
import publicRoutes from './routes/public.ts';

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');

app.use(
  helmet({
    crossOriginResourcePolicy: { policy: 'cross-origin' },
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
        fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
        imgSrc: ["'self'", 'data:', 'blob:', 'https:'],
        connectSrc: ["'self'"],
      },
    },
  })
);

const allowedOrigins = [
  process.env.CORS_ORIGIN,
  process.env.PUBLIC_STOREFRONT_ORIGIN,
  process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : undefined,
  process.env.VERCEL_PROJECT_PRODUCTION_URL
    ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
    : undefined,
]
  .flatMap((v) => (v ? v.split(',') : []))
  .map((s) => s.trim())
  .filter(Boolean);

app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin) return callback(null, true);
      if (allowedOrigins.length === 0 && process.env.NODE_ENV !== 'production') {
        return callback(null, true);
      }
      if (allowedOrigins.includes(origin)) {
        return callback(null, true);
      }
      return callback(new Error('Not allowed by CORS'));
    },
    credentials: true,
  })
);

app.use(express.json({ limit: '5mb' }));

const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 300,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'تم إرسال طلبات كثيرة جداً، يرجى المحاولة بعد قليل' },
});
app.use('/api', apiLimiter);

app.use('/api/auth', authRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/store', storeRoutes);
app.use('/api/pos', posRoutes);
app.use('/api/inventory', inventoryRoutes);
app.use('/api/installments', installmentsRoutes);
app.use('/api/hr', hrRoutes);
app.use('/api/public', publicRoutes);

if (!process.env.VERCEL) {
  const distDir = path.resolve(process.cwd(), 'dist');
  if (fs.existsSync(distDir)) {
    app.use(express.static(distDir, { dotfiles: 'deny' }));
    app.get('*', (req, res) => {
      if (req.path.startsWith('/api/')) {
        return res.status(404).json({ error: 'المسار غير موجود' });
      }
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }
}

// Global error handler — never leak stack traces or internal details in production
app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
  if (process.env.NODE_ENV !== 'production') {
    console.error('[Server Error]', err);
  }
  const status = err?.status || 500;
  res.status(status).json({
    error: status === 403 ? 'غير مصرح' : 'حدث خطأ غير متوقع في الخادم',
  });
});

let dbInitPromise: Promise<void> | null = null;
export function ensureDbReady(): Promise<void> {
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
  ensureDbReady()
    .then(() => {
      app.listen(PORT, '0.0.0.0', () => {
        console.log(`نظام محاسبي API running on port ${PORT}`);
      });
    })
    .catch((err) => {
      console.error('[FATAL] Failed to initialize PostgreSQL database:', err);
      process.exit(1);
    });
}

export default app;
