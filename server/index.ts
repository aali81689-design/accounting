import express from 'express';
import cors from 'cors';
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

initDatabase();

const app = express();
app.use(cors());
app.use(express.json({ limit: '12mb' }));

app.use('/api/auth', authRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/store', storeRoutes);
app.use('/api/pos', posRoutes);
app.use('/api/inventory', inventoryRoutes);
app.use('/api/installments', installmentsRoutes);
app.use('/api/hr', hrRoutes);

const distDir = path.resolve(process.cwd(), 'dist');
if (fs.existsSync(distDir)) {
  app.use(express.static(distDir));
  app.get('*', (_req, res) => {
    res.sendFile(path.join(distDir, 'index.html'));
  });
}

const PORT = Number(process.env.PORT || 3001);
app.listen(PORT, '0.0.0.0', () => {
  console.log(`نظام محاسبي API running on http://localhost:${PORT}`);
});
