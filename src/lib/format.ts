export function formatIQD(amount: number | undefined | null): string {
  const val = Math.round(Number(amount || 0));
  return `${val.toLocaleString('en-US')} د.ع`;
}

export function formatUSD(amountIQD: number | undefined | null, rate = 1500): string {
  const val = Number(amountIQD || 0) / (rate || 1500);
  return `$${val.toFixed(2)}`;
}

export function formatDateTime(iso: string | undefined | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('ar-IQ', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatDate(iso: string | undefined | null): string {
  if (!iso) return '—';
  return iso.slice(0, 10);
}
