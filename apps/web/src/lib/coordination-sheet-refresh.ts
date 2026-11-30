import { createHmac } from 'node:crypto';

const appsScriptEndpoint = /^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/;

export function coordinationSheetRefreshConfig() {
  const url = process.env.COORDINATION_MANUAL_SYNC_URL?.trim();
  const key = process.env.COORDINATION_SHEET_TOKEN?.trim();
  if (!url || !appsScriptEndpoint.test(url) || !key || !/^[a-f0-9]{64}$/.test(key)) return null;
  return { url, key };
}

export async function refreshCoordinationSheet({ url, key }: { url: string; key: string }) {
  const timestamp = Date.now();
  const signature = createHmac('sha256', key)
    .update(`planner-coordination-refresh:v1:${timestamp}`).digest('base64url');
  const signal = AbortSignal.timeout(35_000);
  const initial = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ timestamp, signature }),
    redirect: 'manual', signal, cache: 'no-store',
  });
  let response = initial;
  if (initial.status === 302 || initial.status === 303) {
    const target = new URL(initial.headers.get('location') ?? '', url);
    if (target.origin !== 'https://script.googleusercontent.com' || target.pathname !== '/macros/echo') {
      throw new Error('Unexpected Apps Script redirect');
    }
    response = await fetch(target, { signal, redirect: 'error', cache: 'no-store' });
  }
  if (!response.ok) throw new Error('Apps Script unavailable');
  const data = await response.json();
  if (data.status === 'busy') return null;
  if (data.status !== 'ok' || ![data.written, data.unchanged, data.conflicts].every(
    (count) => Number.isSafeInteger(count) && count >= 0,
  )) throw new Error('Invalid Apps Script response');
  return { written: data.written as number, unchanged: data.unchanged as number, conflicts: data.conflicts as number };
}
