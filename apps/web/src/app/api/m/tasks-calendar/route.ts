/** Мобильное API: календарь задач — дедлайны по дням месяца. */

import { prisma } from '@planner/db';

import { mobileContext } from '../../../../lib/auth.js';
import { groupDuplicates } from '../../../../lib/dedup.js';
import { keyToUtcEnd, keyToUtcStart, keyParts, monthMatrix, todayKey, fmtTime } from '../../../../lib/msk.js';
import { buildTaskWhere, type MyRole, type TaskFilterId } from '../../../../lib/task-filters.js';

export const dynamic = 'force-dynamic';

const YM_RE = /^\d{4}-\d{2}$/;
const FILTERS: Record<string, { f: TaskFilterId; role: MyRole }> = {
  mine: { f: 'mine', role: 'do' },
  wait: { f: 'mine', role: 'wait' },
  watch: { f: 'mine', role: 'watch' },
  all: { f: 'all', role: 'do' },
};

export async function GET(req: Request): Promise<Response> {
  const ctx = await mobileContext(req);
  if (!ctx) return Response.json({ error: 'нет сессии' }, { status: 401 });

  const url = new URL(req.url);
  const raw = url.searchParams.get('ym') ?? '';
  const today = todayKey();
  const ym = YM_RE.test(raw) ? raw : today.slice(0, 7);
  const [year, month] = ym.split('-').map(Number) as [number, number];
  const weeks = monthMatrix(year, month).filter((w) => w.some((k) => keyParts(k).m === month));
  const flat = weeks.flat();
  const from = keyToUtcStart(flat[0]!);
  const to = keyToUtcEnd(flat[flat.length - 1]!);
  const now = new Date();

  const pick = FILTERS[url.searchParams.get('f') ?? 'mine'] ?? FILTERS.mine!;
  const base = await buildTaskWhere(pick.f, ctx.userId, { role: pick.role });

  const [tasks, people] = await Promise.all([
    prisma.taskMirror.findMany({
      where: { AND: [base, { deadline: { gte: from, lt: to } }] },
      orderBy: [{ deadline: 'asc' }],
      take: 600,
      select: {
        bitrixId: true,
        title: true,
        status: true,
        deadline: true,
        parentId: true,
        responsibleId: true,
      },
    }),
    prisma.bitrixUser.findMany({ select: { bitrixId: true, name: true, lastName: true } }),
  ]);
  const personName = new Map(people.map((p) => [p.bitrixId, `${p.lastName} ${p.name}`]));

  const days: Record<
    string,
    { total: number; overdue: boolean; rows: Array<{ id: number; title: string; done: boolean; copies: number; time: string; overdue: boolean; who: string }> }
  > = {};
  for (const g of groupDuplicates(tasks)) {
    const own = g.copies.find((c) => c.responsibleId === ctx.userId && c.status !== 5);
    const t = own ?? g.main;
    if (!t.deadline) continue;
    const k = t.deadline.toISOString().slice(0, 10);
    const done = g.copies.every((c) => c.status === 5);
    const overdue = !done && t.deadline < now;
    const responsibles = [
      ...new Set(
        g.copies.map((c) =>
          c.responsibleId ? (personName.get(c.responsibleId) ?? `#${c.responsibleId}`) : '—',
        ),
      ),
    ];
    const d = (days[k] ??= { total: 0, overdue: false, rows: [] });
    d.total++;
    if (overdue) d.overdue = true;
    d.rows.push({
      id: t.bitrixId,
      title: t.title,
      done,
      copies: g.copies.length,
      time: fmtTime(t.deadline),
      overdue,
      who: responsibles.slice(0, 2).join(', ') + (responsibles.length > 2 ? ` +${responsibles.length - 2}` : ''),
    });
  }

  return Response.json({ ym, today, weeks, days });
}
