import type { IncomingMessage, ServerResponse } from 'node:http';
import app, { ensureDbReady } from '../server/index.ts';

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  await ensureDbReady();
  return app(req as any, res as any);
}
