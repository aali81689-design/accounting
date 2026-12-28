import type { Customer, Product } from '../types';

const DB_NAME = 'muhasabi_offline_db';
const DB_VERSION = 1;

function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('cache')) {
        db.createObjectStore('cache', { keyPath: 'key' });
      }
      if (!db.objectStoreNames.contains('sales_queue')) {
        db.createObjectStore('sales_queue', { keyPath: 'client_offline_id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveOfflineCache(
  tenantId: number,
  products: Product[],
  customers: Customer[]
) {
  try {
    const db = await openDB();
    const tx = db.transaction('cache', 'readwrite');
    tx.objectStore('cache').put({ key: `tenant_${tenantId}`, products, customers });
  } catch {
    // ignore storage quota errors
  }
}

export async function loadOfflineCache(
  tenantId: number
): Promise<{ products: Product[]; customers: Customer[] } | null> {
  try {
    const db = await openDB();
    return new Promise((resolve) => {
      const tx = db.transaction('cache', 'readonly');
      const req = tx.objectStore('cache').get(`tenant_${tenantId}`);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

export async function enqueueOfflineSale(tenantId: number, salePayload: any) {
  const db = await openDB();
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction('sales_queue', 'readwrite');
    tx.objectStore('sales_queue').put({ ...salePayload, tenant_id: tenantId });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function getOfflineSalesQueue(tenantId: number): Promise<any[]> {
  try {
    const db = await openDB();
    return new Promise((resolve) => {
      const tx = db.transaction('sales_queue', 'readonly');
      const req = tx.objectStore('sales_queue').getAll();
      req.onsuccess = () =>
        resolve((req.result || []).filter((item: any) => item.tenant_id === tenantId));
      req.onerror = () => resolve([]);
    });
  } catch {
    return [];
  }
}

export async function removeOfflineSales(ids: string[]) {
  if (!ids.length) return;
  const db = await openDB();
  const tx = db.transaction('sales_queue', 'readwrite');
  const store = tx.objectStore('sales_queue');
  for (const id of ids) store.delete(id);
}
