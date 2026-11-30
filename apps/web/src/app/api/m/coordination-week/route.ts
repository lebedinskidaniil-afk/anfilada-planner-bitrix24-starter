import { revalidatePath } from 'next/cache';
import { getSessionContextOrNull, mobileContext } from '../../../../lib/auth.js';
import { coordinationCycle, isCoordinationCycle } from '../../../../lib/coordination-week.js';
import { coordinationWeeklyRows, mutateCoordinationWeekly, saveCoordinationWeeklyEntry } from '../../../../lib/coordination-week-store.js';
import { todayKey } from '../../../../lib/msk.js';

export const dynamic = 'force-dynamic';

async function ownerId(req: Request) {
  const desktop = await getSessionContextOrNull();
  if (desktop) return desktop.effectiveUserId;
  return (await mobileContext(req))?.userId ?? null;
}

export async function GET(req: Request): Promise<Response> {
  const owner = await ownerId(req);
  if (!owner) return Response.json({ error: 'Откройте Планнер из Битрикс24.' }, { status: 401 });
  const cycle = new URL(req.url).searchParams.get('cycle');
  const current = coordinationCycle(todayKey()).planStart;
  if (cycle !== null && (!isCoordinationCycle(cycle) || cycle > current)) {
    return Response.json({ error: 'Выберите начавшийся недельный цикл.' }, { status: 400 });
  }
  return Response.json(await coordinationWeeklyRows([owner], cycle ?? current), { headers: { 'cache-control': 'no-store' } });
}

export async function POST(req: Request): Promise<Response> {
  const owner = await ownerId(req);
  if (!owner) return Response.json({ error: 'Откройте Планнер из Битрикс24.' }, { status: 401 });
  if (req.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() !== 'application/json') {
    return Response.json({ error: 'Ожидается текст из формы Планнера.' }, { status: 415 });
  }
  const body = await req.json().catch(() => null) as { cycle?: unknown; action?: unknown; kind?: unknown; text?: unknown } | null;
  if (!body || !isCoordinationCycle(body.cycle)) return Response.json({ error: 'Неверная дата недели.' }, { status: 400 });
  const result = body.action === undefined
    ? await saveCoordinationWeeklyEntry(owner, body.cycle, body.kind, body.text)
    : await mutateCoordinationWeekly(owner, body.cycle, body);
  if (result.error) return Response.json(result, { status: 400 });
  revalidatePath('/week', 'layout');
  revalidatePath('/coordination');
  return Response.json(await coordinationWeeklyRows([owner], body.cycle), { headers: { 'cache-control': 'no-store' } });
}
