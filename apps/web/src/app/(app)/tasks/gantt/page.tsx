/**
 * Гант по задачам — серверный рендер, без клиентского JS.
 *
 * Данные портала разрежены (плановые даты у четверти задач), поэтому бары
 * синтезируются каскадом (lib/gantt.ts), задачи без любых дат падают в
 * свёрнутый список «без сроков». Иерархия — по parentId, родитель без
 * собственных дат получает штрихованный пролёт по детям.
 *
 * Режим «чек-листы» (mode=c) подтягивает чек-листы первых 20 задач живьём
 * одним batch-вызовом getMany — как режим Ганта по чек-листам в Битриксе.
 */

import Link from 'next/link';
import { notFound } from 'next/navigation';
import { prisma } from '@planner/db';
import type { BitrixChecklistItem } from '@planner/bitrix';

import { requireUserId } from '../../../../lib/auth.js';
import { bitrixWeb } from '../../../../lib/bitrix-web.js';
import { groupDuplicates } from '../../../../lib/dedup.js';
import { strategyAccess } from '../../../../lib/strategy.js';
import {
  buildTree,
  dayIndex,
  ganttWindow,
  parentSpan,
  synthesizeBar,
  type GanttBar,
  type GanttWindow,
} from '../../../../lib/gantt.js';
import { fmtDayShort, keyParts, MONTHS_NOM, shiftKey, todayKey, weekdayShort } from '../../../../lib/msk.js';
import { buildTaskWhere, TASK_FILTERS, type TaskFilterId } from '../../../../lib/task-filters.js';

export const dynamic = 'force-dynamic';

const thin = { border: 'var(--border-width-thin) solid var(--color-border)' } as const;
const hair = { border: 'var(--border-width-hair) solid var(--color-border)' } as const;

const ROW_H = 34;
const BAR_H = 20;
const LABEL_W = 280;
const CHECKLIST_BATCH = 20;

interface Row {
  id: number;
  title: string;
  status: number;
  depth: 0 | 1;
  bar: GanttBar | null;
  parentHollow: boolean;
  overdue: boolean;
  progress: number | null;
  checklist?: BitrixChecklistItem[];
}

export default async function GanttPage({
  searchParams,
}: {
  searchParams: Promise<{ f?: string; q?: string; r?: string; obj?: string; card?: string; v?: string; role?: string; scale?: string; mode?: string }>;
}) {
  const userId = await requireUserId();
  const sp = await searchParams;
  const personId = sp.r ? Number(sp.r) : undefined;
  const objectId = sp.obj ? Number(sp.obj) : undefined;
  const cardId = sp.card ? Number(sp.card) : undefined;
  const isStrategy = sp.f === 'strategy' || Boolean(cardId);
  const filter: TaskFilterId = isStrategy
    ? 'strategy'
    : objectId
      ? 'object'
      : personId
        ? 'person'
        : TASK_FILTERS.some((f) => f.id === sp.f)
          ? (sp.f as TaskFilterId)
          : 'mine';

  // Гант СО — только участникам; limited видит лишь свои задачи.
  let participantOnly = false;
  if (isStrategy) {
    const access = strategyAccess(userId);
    if (!access) notFound();
    participantOnly = access === 'limited';
  }
  const q = (sp.q ?? '').trim();
  const scale = sp.scale === 'm' ? 'm' : 'w';
  const mode = sp.mode === 'c' ? 'c' : 't';
  const dayW = scale === 'w' ? 24 : 8;

  const [objectInfo, cardInfo] = await Promise.all([
    objectId ? prisma.productionObject.findUnique({ where: { bitrixId: objectId } }) : null,
    cardId ? prisma.strategyCard.findUnique({ where: { bitrixId: cardId } }) : null,
  ]);

  const myScope = sp.v !== 'all';
  const role = sp.role === 'wait' || sp.role === 'watch' ? sp.role : 'do';
  const where = await buildTaskWhere(filter, userId, {
    personId,
    objectId,
    strategicId: cardId,
    participantOnly,
    myOnly: myScope,
    role,
  });
  if (q) where.title = { contains: q, mode: 'insensitive' };

  const fetched = await prisma.taskMirror.findMany({
    where,
    orderBy: [{ deadline: { sort: 'asc', nulls: 'last' } }, { bitrixId: 'asc' }],
    take: 150,
    select: {
      bitrixId: true,
      title: true,
      status: true,
      parentId: true,
      startDatePlan: true,
      endDatePlan: true,
      deadline: true,
      createdDate: true,
      timeEstimateSec: true,
      timeSpentSec: true,
    },
  });

  // «Рассылки» (копии одной задачи на нескольких людей) — одной строкой ×N.
  const dupGroups = groupDuplicates(fetched);
  const dupCount = new Map(
    dupGroups.filter((g) => g.copies.length > 1).map((g) => [g.main.bitrixId, g.copies.length]),
  );
  const tasks = dupGroups.map((g) => g.main).slice(0, 120);

  const today = todayKey();
  const now = new Date();

  // Бары и дерево
  const barOf = new Map<number, GanttBar | null>();
  for (const t of tasks) barOf.set(t.bitrixId, synthesizeBar(t, today));

  const tree = buildTree(tasks);
  const rows: Row[] = [];
  const noDates: typeof tasks = [];

  const rowFrom = (t: (typeof tasks)[number], depth: 0 | 1, hollow = false, bar?: GanttBar | null): Row => ({
    id: t.bitrixId,
    title: t.title,
    status: t.status,
    depth,
    bar: bar === undefined ? (barOf.get(t.bitrixId) ?? null) : bar,
    parentHollow: hollow,
    overdue: t.status !== 5 && t.deadline !== null && t.deadline < now,
    progress:
      t.timeEstimateSec > 0 ? Math.min(100, Math.round((t.timeSpentSec / t.timeEstimateSec) * 100)) : null,
  });

  for (const node of tree) {
    const ownBar = barOf.get(node.task.bitrixId) ?? null;
    const childBars = node.children
      .map((c) => barOf.get(c.bitrixId))
      .filter((b): b is GanttBar => Boolean(b));
    const effectiveBar = ownBar ?? parentSpan(childBars);
    if (!effectiveBar && node.children.length === 0) {
      noDates.push(node.task);
      continue;
    }
    rows.push(rowFrom(node.task, 0, !ownBar && childBars.length > 0, effectiveBar));
    for (const c of node.children) {
      const cb = barOf.get(c.bitrixId) ?? null;
      if (cb) rows.push(rowFrom(c, 1));
      else noDates.push(c);
    }
  }

  const win = ganttWindow(
    rows.map((r) => r.bar).filter((b): b is GanttBar => Boolean(b)),
    today,
  );

  // Чек-листы: один batch на первые N строк
  let checklistError: string | null = null;
  if (mode === 'c' && rows.length > 0) {
    try {
      const ids = rows.slice(0, CHECKLIST_BATCH).map((r) => r.id);
      const full = await bitrixWeb().tasks.getMany(ids);
      const byId = new Map(full.map((t) => [Number(t.id), t.checklist ?? []]));
      for (const r of rows) {
        const cl = byId.get(r.id);
        if (cl && cl.length > 0) r.checklist = cl;
      }
    } catch (err) {
      checklistError = (err as Error).message;
    }
  }

  // Ось: месяцы и понедельники
  const months: Array<{ label: string; days: number }> = [];
  const mondays: Array<{ idx: number; key: string }> = [];
  for (let i = 0, k = win.from; i < win.days; i++, k = shiftKey(k, 1)) {
    const p = keyParts(k);
    const label = `${MONTHS_NOM[p.m - 1]} ${p.y}`;
    const last = months[months.length - 1];
    if (last && last.label === label) last.days++;
    else months.push({ label, days: 1 });
    if (i % 7 === 0) mondays.push({ idx: i, key: k });
  }

  const todayIdx = dayIndex(win, today);
  const chartW = win.days * dayW;

  const qs = (over: Record<string, string>) => {
    const p = new URLSearchParams();
    p.set('f', filter);
    if (q) p.set('q', q);
    if (personId) p.set('r', String(personId));
    if (objectId) p.set('obj', String(objectId));
    if (cardId) p.set('card', String(cardId));
    if (sp.v) p.set('v', sp.v);
    p.set('role', role);
    p.set('scale', scale);
    p.set('mode', mode);
    for (const [k, v] of Object.entries(over)) p.set(k, v);
    return `/tasks/gantt?${p.toString()}`;
  };

  const weekendBg =
    scale === 'w'
      ? `repeating-linear-gradient(to right, transparent 0 ${5 * dayW}px, var(--color-nonworking) ${5 * dayW}px ${7 * dayW}px)`
      : undefined;

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <h1 className="text-xl font-bold" style={{ fontFamily: 'var(--font-display)' }}>
          Гант{objectInfo ? `: ${objectInfo.title}` : cardInfo ? `: ${cardInfo.title}` : isStrategy ? ': Стратегический офис' : ''}
        </h1>
        {isStrategy && (
          <Link href={cardInfo ? `/strategy/${cardInfo.bitrixId}` : '/strategy'} className="brutal-caps opacity-60 hover:opacity-100">
            ← {cardInfo ? 'к карточке' : 'к стратегическому офису'}
          </Link>
        )}
        {objectInfo && (
          <>
            <Link href="/objects" className="brutal-caps opacity-60 hover:opacity-100">
              ← к объектам
            </Link>
            <span className="flex gap-1">
              <Link href={qs({ v: 'my' })} className="brutal-press px-2 py-0.5 text-sm font-semibold" style={{ ...thin, background: myScope ? 'var(--color-task)' : 'var(--color-surface)' }}>
                мои
              </Link>
              <Link href={qs({ v: 'all' })} className="brutal-press px-2 py-0.5 text-sm font-semibold" style={{ ...thin, background: !myScope ? 'var(--color-task)' : 'var(--color-surface)' }}>
                все
              </Link>
            </span>
          </>
        )}
        <Link href={`/tasks?f=${filter}${q ? `&q=${encodeURIComponent(q)}` : ''}`} className="brutal-press px-2.5 py-1 text-sm font-bold" style={{ ...thin, background: 'var(--color-surface)', boxShadow: 'var(--shadow-sm)' }}>
          список
        </Link>
        <span className="brutal-press px-2.5 py-1 text-sm font-bold" style={{ ...thin, background: 'var(--color-task)', boxShadow: 'var(--shadow-sm)' }}>
          Гант ✓
        </span>
        <Link href={`/tasks/calendar?f=${filter}&role=${role}${q ? `&q=${encodeURIComponent(q)}` : ''}`} className="brutal-press px-2.5 py-1 text-sm font-bold" style={{ ...thin, background: 'var(--color-surface)', boxShadow: 'var(--shadow-sm)' }}>
          календарь
        </Link>
        <span className="brutal-caps opacity-60">
          {rows.length} с датами · {noDates.length} без сроков
        </span>
        <div className="ml-auto flex gap-2">
          <Link href={qs({ scale: 'w' })} className="brutal-press px-2 py-1 text-sm font-semibold" style={{ ...thin, background: scale === 'w' ? 'var(--color-meeting)' : 'var(--color-surface)' }}>
            недели
          </Link>
          <Link href={qs({ scale: 'm' })} className="brutal-press px-2 py-1 text-sm font-semibold" style={{ ...thin, background: scale === 'm' ? 'var(--color-meeting)' : 'var(--color-surface)' }}>
            месяцы
          </Link>
          <Link href={qs({ mode: mode === 'c' ? 't' : 'c' })} className="brutal-press px-2 py-1 text-sm font-semibold" style={{ ...thin, background: mode === 'c' ? 'var(--color-ritual)' : 'var(--color-surface)' }}>
            чек-листы {mode === 'c' ? '✓' : ''}
          </Link>
        </div>
      </div>

      {/* Фильтры (при просмотре объекта/карточки СО не показываем — контекст зафиксирован) */}
      <div className="mb-3 flex flex-wrap gap-2">
        {!objectInfo && !isStrategy && TASK_FILTERS.map((f) => (
          <Link key={f.id} href={qs({ f: f.id })} className="brutal-press px-2.5 py-1 text-sm font-semibold" style={{ ...thin, background: filter === f.id ? 'var(--color-task)' : 'var(--color-surface)' }}>
            {f.label}
          </Link>
        ))}
      </div>

      {checklistError && (
        <p className="mb-2 text-sm" style={{ color: 'var(--color-overdue)' }}>
          Чек-листы не загрузились: {checklistError}
        </p>
      )}

      <div className="brutal-box scroll-x">
        <div style={{ width: LABEL_W + chartW, minWidth: '100%' }}>
          {/* Шапка: месяцы */}
          <div className="flex" style={{ background: 'var(--color-ink)', color: 'var(--color-bg)' }}>
            <div className="brutal-caps sticky left-0 z-20 shrink-0 px-2 py-1" style={{ width: LABEL_W, background: 'var(--color-ink)' }}>
              задача
            </div>
            <div className="relative" style={{ width: chartW, height: 24 }}>
              {(() => {
                let off = 0;
                return months.map((m) => {
                  const left = off;
                  off += m.days * dayW;
                  return (
                    <span key={`${m.label}-${left}`} className="brutal-caps absolute top-1 truncate" style={{ left: left + 4, maxWidth: m.days * dayW - 8 }}>
                      {m.label}
                    </span>
                  );
                });
              })()}
            </div>
          </div>

          {/* Шапка: понедельники */}
          <div className="flex" style={{ borderBottom: 'var(--border-width) solid var(--color-border)' }}>
            <div className="sticky left-0 z-20 shrink-0" style={{ width: LABEL_W, background: 'var(--color-surface)', borderRight: 'var(--border-width-thin) solid var(--color-border)' }} />
            <div className="relative" style={{ width: chartW, height: 22 }}>
              {mondays.map((m) => (
                <time key={m.key} className="tabular absolute top-0.5 text-xs opacity-70" style={{ left: m.idx * dayW + 2 }}>
                  {scale === 'w' ? fmtDayShort(m.key) : weekdayShort(m.key) === 'пн' ? m.key.slice(8) : ''}
                </time>
              ))}
            </div>
          </div>

          {/* Строки */}
          {rows.map((r) => {
            const bar = r.bar;
            const li = bar ? dayIndex(win, bar.start) : 0;
            const ri = bar ? dayIndex(win, bar.end) : 0;
            const overdueStartIdx = r.overdue && bar?.milestone ? dayIndex(win, bar.milestone) : null;
            return (
              <div key={r.id}>
                <div className="flex" style={{ borderTop: 'var(--border-width-hair) solid var(--color-grid-line)' }}>
                  <div
                    className="sticky left-0 z-10 flex shrink-0 items-center gap-1 px-2"
                    style={{ width: LABEL_W, height: ROW_H, background: 'var(--color-surface)', borderRight: 'var(--border-width-thin) solid var(--color-border)', paddingLeft: r.depth ? 24 : 8 }}
                  >
                    {r.depth > 0 && <span className="opacity-40">└</span>}
                    <Link href={`/tasks/${r.id}`} className="truncate text-sm font-medium hover:underline" title={r.title}>
                      {r.title}
                    </Link>
                    {dupCount.has(r.id) && (
                      <span className="brutal-caps shrink-0 px-1" style={{ ...hair, background: 'var(--color-task)' }} title="поставлена нескольким сотрудникам">
                        ×{dupCount.get(r.id)}
                      </span>
                    )}
                    {r.status === 5 && <span className="brutal-caps shrink-0" style={{ color: 'var(--color-done)' }}>✓</span>}
                  </div>

                  <div className="relative" style={{ width: chartW, height: ROW_H, background: weekendBg }}>
                    {/* линия «сегодня» */}
                    <span className="absolute top-0 bottom-0 z-10" style={{ left: todayIdx * dayW + dayW / 2, width: 2, background: 'var(--color-now-line)' }} />
                    {bar && (
                      <div
                        className="absolute"
                        style={{
                          top: (ROW_H - BAR_H) / 2,
                          height: BAR_H,
                          left: li * dayW,
                          width: Math.max((ri - li + 1) * dayW, dayW),
                          background: r.parentHollow
                            ? 'repeating-linear-gradient(45deg, transparent 0 4px, var(--color-grid-line) 4px 7px)'
                            : r.status === 5
                              ? 'var(--color-done)'
                              : 'var(--color-task)',
                          ...hair,
                          boxShadow: 'var(--shadow-sm)',
                          opacity: bar.synthesized && !r.parentHollow ? 0.85 : 1,
                        }}
                        title={`${bar.start} → ${bar.end}${bar.synthesized ? ' (от дедлайна)' : ''}`}
                      >
                        {r.progress !== null && !r.parentHollow && r.status !== 5 && (
                          <span className="absolute top-0 bottom-0 left-0" style={{ width: `${r.progress}%`, background: 'var(--color-done)', borderRight: 'var(--border-width-hair) solid var(--color-border)' }} />
                        )}
                      </div>
                    )}
                    {/* просрочка: от дедлайна до «сегодня» */}
                    {overdueStartIdx !== null && overdueStartIdx < todayIdx && (
                      <span
                        className="absolute"
                        style={{ top: ROW_H / 2 - 3, height: 6, left: overdueStartIdx * dayW + dayW / 2, width: (todayIdx - overdueStartIdx) * dayW, background: 'var(--color-overdue)', border: 'var(--border-width-hair) solid var(--color-border)' }}
                        title="просрочено"
                      />
                    )}
                    {/* веха-дедлайн */}
                    {bar?.milestone && (
                      <span
                        className="absolute z-10"
                        style={{ top: ROW_H / 2 - 5, left: dayIndex(win, bar.milestone) * dayW + dayW / 2 - 5, width: 10, height: 10, transform: 'rotate(45deg)', background: r.overdue ? 'var(--color-overdue)' : 'var(--color-report)', border: 'var(--border-width-hair) solid var(--color-border)' }}
                        title={`дедлайн ${bar.milestone}`}
                      />
                    )}
                  </div>
                </div>

                {/* Чек-лист */}
                {r.checklist?.map((c) => (
                  <div key={`${r.id}-${c.ID ?? c.TITLE}`} className="flex" style={{ borderTop: 'var(--border-width-hair) solid var(--color-grid-line)' }}>
                    <div className="sticky left-0 z-10 flex shrink-0 items-center gap-2 px-2" style={{ width: LABEL_W, height: 24, background: 'var(--color-surface-alt)', borderRight: 'var(--border-width-thin) solid var(--color-border)', paddingLeft: r.depth ? 40 : 28 }}>
                      <span className="inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center text-[9px] font-bold" style={{ ...hair, background: c.IS_COMPLETE === 'Y' ? 'var(--color-done)' : 'var(--color-surface)' }}>
                        {c.IS_COMPLETE === 'Y' ? '✓' : ''}
                      </span>
                      <span className={`truncate text-xs ${c.IS_COMPLETE === 'Y' ? 'line-through opacity-50' : ''}`} title={c.TITLE}>
                        {c.TITLE}
                      </span>
                    </div>
                    <div style={{ width: chartW, height: 24, background: 'var(--color-surface-alt)' }} />
                  </div>
                ))}
              </div>
            );
          })}

          {rows.length === 0 && (
            <p className="brutal-caps p-4 opacity-50">по фильтру нет задач с датами</p>
          )}
        </div>
      </div>

      {/* Легенда */}
      <div className="brutal-caps mt-3 flex flex-wrap items-center gap-4 opacity-80">
        <span className="flex items-center gap-1.5"><i style={{ width: 18, height: 10, background: 'var(--color-task)', ...hair, display: 'inline-block' }} /> задача</span>
        <span className="flex items-center gap-1.5"><i style={{ width: 18, height: 10, background: 'var(--color-done)', ...hair, display: 'inline-block' }} /> готово / прогресс</span>
        <span className="flex items-center gap-1.5"><i style={{ width: 18, height: 6, background: 'var(--color-overdue)', ...hair, display: 'inline-block' }} /> просрочка</span>
        <span className="flex items-center gap-1.5"><i style={{ width: 10, height: 10, transform: 'rotate(45deg)', background: 'var(--color-report)', ...hair, display: 'inline-block' }} /> дедлайн</span>
        <span className="flex items-center gap-1.5"><i style={{ width: 18, height: 10, background: 'repeating-linear-gradient(45deg, transparent 0 4px, var(--color-grid-line) 4px 7px)', ...hair, display: 'inline-block' }} /> сводный (по детям)</span>
      </div>

      {/* Без сроков */}
      {noDates.length > 0 && (
        <details className="brutal-box mt-4 p-3">
          <summary className="brutal-caps cursor-pointer select-none">без сроков · {noDates.length}</summary>
          <ul className="mt-2 flex flex-col gap-1">
            {noDates.map((t) => (
              <li key={t.bitrixId}>
                <Link href={`/tasks/${t.bitrixId}`} className="text-sm hover:underline">
                  {t.title}
                </Link>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
