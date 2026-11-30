

import Link from 'next/link';
import { notFound } from 'next/navigation';
import { prisma } from '@planner/db';
import type { ReactNode } from 'react';

import {
  coordCancelPlanItem,
  coordCommentPlanItem,
  coordIntakePlan,
  coordIntakeReport,
  coordMovePlanItem,
  moveCoordinationWatch,
  setCoordinationLabel,
  toggleCoordinationWatch,
} from '../../../lib/actions.js';
import { requireUserId } from '../../../lib/auth.js';
import {
  coordinationPersonDay,
  coordinationPersonSummary,
  coordinationTable,
  watchedPeople,
  type CoordPlanItem,
  type ReportState,
} from '../../../lib/coordination.js';
import { fmtAge, type HangingGroup } from '../../../lib/coordination-hanging.js';
import { dateToKey, fmtDayShort, fmtDayTitle, fmtTime, shiftKey, todayKey, weekdayShort, type DayKey } from '../../../lib/msk.js';
import { parseCoordinationDay } from '../../../lib/coordination-calendar.js';
import { overdueItemsFor } from '../../../lib/plan-overdue.js';
import { coordinationCycle, isCoordinationCycle, shiftCoordinationCycle, weeklyRange, WEEKLY_STATUS_LABEL } from '../../../lib/coordination-week.js';
import { coordinationWeeklyRows, type WeeklyCell } from '../../../lib/coordination-week-store.js';
import { coordinationSheetRefreshConfig } from '../../../lib/coordination-sheet-refresh.js';
import { AutoRefresh } from '../../../components/AutoRefresh.js';
import { CoordinationSummary } from '../../../components/CoordinationSummary.js';
import { CoordinationSheetRefresh } from '../../../components/CoordinationSheetRefresh.js';

export const dynamic = 'force-dynamic';

const thin = { border: 'var(--border-width-thin) solid var(--color-border)' } as const;
const hair = { border: 'var(--border-width-hair) solid var(--color-border)' } as const;

const DOT: Record<ReportState, { bg: string; label: string }> = {
  ontime: { bg: 'var(--color-done)', label: 'отчёт вовремя' },
  late: { bg: 'var(--color-meeting)', label: 'отчёт с опозданием' },
  none: { bg: 'var(--color-overdue)', label: 'отчёта НЕТ' },
  pending: { bg: 'var(--color-grid-line)', label: 'срок не вышел' },
};

function Dot({ s }: { s: ReportState }) {
  return (
    <span
      title={DOT[s].label}
      style={{ width: 11, height: 11, background: DOT[s].bg, border: '1px solid var(--color-border)', display: 'inline-block', flexShrink: 0 }}
    />
  );
}

function CardDisclosure({ label, preview, children }: {
  label: string;
  preview: ReactNode;
  children: ReactNode;
}) {
  return (
    <>
      <details className="group peer">
        <summary
          className="flex min-h-8 cursor-pointer list-none flex-wrap items-center gap-x-2 gap-y-0.5 py-0.5 text-sm font-bold focus-visible:outline-2 focus-visible:outline-offset-2 [&::-webkit-details-marker]:hidden"
          title="Нажмите, чтобы развернуть или свернуть"
        >
          <span className="underline underline-offset-2">{label}</span>
          <span className="font-normal text-ink-muted group-open:hidden">▾ Развернуть</span>
          <span className="hidden font-normal text-ink-muted group-open:inline">▴ Свернуть</span>
        </summary>
        <div className="mt-1">{children}</div>
      </details>
      <div className="peer-open:hidden">{preview}</div>
    </>
  );
}

function CardPlan({ items, label, href }: { items: CoordPlanItem[]; label: string; href: string }) {
  if (!items.length) {
    return (
      <>
        <Link href={href} className="mt-1 inline-block text-sm font-bold underline underline-offset-2">{label} →</Link>
        <p className="mt-1 text-sm text-ink-muted">Плана нет</p>
      </>
    );
  }
  const active = items.filter((item) => !item.cancelled);
  return (
    <CardDisclosure
      label={`${label} · ${items.length}`}
      preview={active.length ? (
        <ul className="mt-1 list-disc space-y-1 pl-4 text-base leading-snug">
          {active.slice(0, 3).map((item) => <li key={item.id} className="break-words"><span className="line-clamp-3">{item.text}</span></li>)}
        </ul>
      ) : <p className="mt-1 text-sm text-ink-muted">Все пункты отменены</p>}
    >
      <ul className="space-y-1.5 text-base leading-snug">
        {items.map((item) => (
          <li key={item.id} className="flex items-baseline gap-2">
            <span className="shrink-0 text-ink-muted" aria-label={item.cancelled ? 'Отменён' : item.done ? 'Выполнен' : 'Без результата'}>
              {item.cancelled ? '✕' : item.done ? '✓' : '○'}
            </span>
            <span className={`min-w-0 whitespace-pre-wrap break-words${item.cancelled ? ' text-ink-muted line-through' : ''}`}>{item.text}</span>
          </li>
        ))}
      </ul>
      <Link href={href} className="mt-2 inline-block text-sm font-semibold underline underline-offset-2">Открыть план дня →</Link>
    </CardDisclosure>
  );
}

function CardReport({ state, report, automatic, label, href }: { state: ReportState; report: string | null; automatic: boolean; label: string; href: string }) {
  const status = (
    <p className="mt-1 flex items-center gap-1.5 text-sm">
      <Dot s={state} />
      {automatic ? 'Сформирован автоматически' : state === 'ontime' ? 'Сдан вовремя' : state === 'late' ? 'Сдан с опозданием' : state === 'none' ? 'Не сдан' : 'Срок не наступил'}
    </p>
  );
  if (!report?.trim()) {
    return (
      <>
        <Link href={href} className="mt-1 inline-block text-sm font-bold underline underline-offset-2">{label} →</Link>
        {status}
        {(state === 'ontime' || state === 'late') && <p className="mt-1 text-sm text-ink-muted">Текст не приложен</p>}
      </>
    );
  }
  return (
    <CardDisclosure
      label={label}
      preview={(
        <>
          {status}
          <p className="mt-1 line-clamp-3 whitespace-pre-line break-words text-base leading-snug">{report}</p>
        </>
      )}
    >
      {status}
      <p className="mt-1 whitespace-pre-wrap break-words text-base leading-snug">{report}</p>
      <Link href={href} className="mt-2 inline-block text-sm font-semibold underline underline-offset-2">Открыть отчёт дня →</Link>
    </CardDisclosure>
  );
}

function CardWeekly({ label, cell }: { label: string; cell: WeeklyCell }) {
  const status = <p className="mt-1 flex items-center gap-1.5 text-sm"><Dot s={cell.state} />{cell.automatic ? 'Сформирован автоматически' : WEEKLY_STATUS_LABEL[cell.state]}</p>;
  return (
    <div className="min-w-0 border-t border-grid-line">
      {cell.text ? (
        <CardDisclosure
          label={label}
          preview={(
            <>
              {status}
              <p className="mt-1 line-clamp-2 whitespace-pre-line break-words text-base leading-snug">{cell.text}</p>
            </>
          )}
        >
          {status}
          <p className="mt-1 whitespace-pre-wrap break-words text-base leading-snug">{cell.text}</p>
        </CardDisclosure>
      ) : (
        <>
          <p className="mt-1 text-sm font-bold">{label}</p>
          {status}
        </>
      )}
    </div>
  );
}

export default async function CoordinationPage({
  searchParams,
}: {
  searchParams: Promise<{ u?: string; d?: string; back?: string; ai?: string; w?: string; view?: string }>;
}) {
  const coordId = await requireUserId();
  const me = await prisma.bitrixUser.findUnique({
    where: { bitrixId: coordId },
    select: { canViewAllPlanners: true },
  });
  if (!me?.canViewAllPlanners) notFound();

  const sp = await searchParams;
  const personId = sp.u ? Number(sp.u) : undefined;
  const requestedDay = parseCoordinationDay(sp.d);
  const backDay = parseCoordinationDay(sp.back);

  /* ============================ РАЗБОР ЧЕЛОВЕКА ============================ */
  if (personId && Number.isInteger(personId) && personId > 0) {
    const key = requestedDay ?? todayKey();
    const [day, summary] = await Promise.all([coordinationPersonDay(personId, key), coordinationPersonSummary(personId, key)]);
    const openItems = day.items.filter((i) => !i.done && !i.cancelled);

    let aiText: string | null = null;
    if (sp.ai === 'd' || sp.ai === 'w') {
      const { analyzePerson } = await import('../../../lib/coordination-ai.js');
      const keys: DayKey[] =
        sp.ai === 'd' ? [key] : Array.from({ length: 7 }, (_, i) => shiftKey(key, i - 6));
      aiText = await analyzePerson(personId, keys);
    }

    const href = (over: Record<string, string>) => {
      const p = new URLSearchParams({ u: String(personId), d: key, ...(backDay ? { back: backDay } : {}), ...over });
      return `/coordination?${p.toString()}`;
    };

    const sub = day.report.submittedAt ? new Date(day.report.submittedAt) : null;
    const due = new Date(day.report.dueAt);
    const fmtAt = (d: Date) => `${fmtDayShort(dateToKey(d))} ${fmtTime(d)}`;

    const chip = { ...hair, background: 'var(--color-surface-alt)', padding: '0 4px' } as const;
    const hangRow = (h: HangingGroup) => (
      <li key={`${h.firstKey}|${h.text.slice(0, 40)}`} className="py-1.5" style={{ borderTop: 'var(--border-width-hair) solid var(--color-grid-line)' }}>
        <Link href={href({ d: h.lastKey })} className="text-sm hover:underline">{h.text}</Link>
        <p className="mt-1 flex flex-wrap items-center gap-1.5 text-xs">
          <span className="brutal-caps font-bold" style={{ ...chip, color: h.ageDays >= 14 ? 'var(--color-overdue)' : undefined }}>
            ⏳ {fmtAge(h.ageDays)}
          </span>
          <span className="brutal-caps" style={chip}>×{h.count} в планах</span>
          <span className="opacity-50">с {fmtDayShort(h.firstKey)}</span>
          {h.stale && (
            <span className="brutal-caps font-bold" style={{ ...chip, color: 'var(--color-overdue)' }}>
              выпал {fmtDayShort(h.lastKey)}
            </span>
          )}
        </p>
      </li>
    );

    return (
      <div>
        <div className="mb-3 flex flex-wrap items-center gap-3">
          <Link href={`/coordination${backDay ? `?d=${backDay}` : ''}#person-${personId}`} className="brutal-caps opacity-60 hover:opacity-100">← координация</Link>
          <h1 className="text-xl font-bold" style={{ fontFamily: 'var(--font-display)' }}>{day.user}</h1>
          <span className="flex items-center gap-1">
            <Link href={href({ d: shiftKey(key, -1) })} className="brutal-press px-2 py-0.5 font-bold" style={thin}>←</Link>
            <span className="tabular px-1 font-bold">{fmtDayShort(key)}</span>
            <Link href={href({ d: shiftKey(key, 1) })} className="brutal-press px-2 py-0.5 font-bold" style={thin}>→</Link>
          </span>
          <span className="ml-auto flex flex-wrap gap-2">
            <Link href={`/overdue?u=${personId}`} className="brutal-press px-2.5 py-1 text-sm font-bold" style={thin}>Просрочено в плане →</Link>
            <Link href={href({ ai: 'd' })} className="brutal-press px-2.5 py-1 text-sm font-bold" style={{ ...thin, background: sp.ai === 'd' ? 'var(--color-ritual)' : 'var(--color-surface)' }}>
              🤖 анализ дня
            </Link>
            <Link href={href({ ai: 'w' })} className="brutal-press px-2.5 py-1 text-sm font-bold" style={{ ...thin, background: sp.ai === 'w' ? 'var(--color-ritual)' : 'var(--color-surface)' }}>
              анализ 7 дней
            </Link>
          </span>
        </div>

        <div id="coord-summary" className="brutal-box mb-4 scroll-mt-16 p-4">
          <CoordinationSummary value={summary} />
        </div>
        {aiText && (
          <section className="brutal-box mb-4 p-4" style={{ borderLeft: '6px solid var(--color-ritual)' }}>
            <h2 className="brutal-caps mb-2">анализ секретаря</h2>
            <p className="text-sm whitespace-pre-wrap">{aiText}</p>
          </section>
        )}

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          {/* ======== Левая колонка: день ======== */}
          <div className="flex flex-col gap-4 lg:col-span-2">
            {/* План — главный блок */}
            <section id="coord-plan" className="brutal-box scroll-mt-16 p-4">
              <div className="mb-1 flex flex-wrap items-baseline gap-2">
                <h2 className="brutal-caps">план на {fmtDayShort(key)}</h2>
                <span className="tabular text-sm font-bold">
                  {day.items.filter((i) => i.done).length}/{day.items.filter((i) => !i.cancelled).length}
                </span>
                {openItems.length > 0 && (
                  <span
                    className="brutal-caps text-xs"
                    style={{ color: 'var(--color-overdue)' }}
                    title="отчёт считается сданным, когда по каждому пункту есть решение: сделан, перенесён или отменён"
                  >
                    без решения: {openItems.length}
                  </span>
                )}
              </div>
              {day.items.length === 0 && <p className="text-sm opacity-50">плана на этот день нет</p>}
              <ul className="flex flex-col">
                {day.items.map((i) => (
                  <li key={i.id} className="flex flex-col gap-0.5 py-1.5" style={{ borderTop: 'var(--border-width-hair) solid var(--color-grid-line)' }}>
                    <div className="flex items-baseline gap-2">
                      <span className={`w-4 shrink-0 text-center text-sm font-bold ${i.done || i.cancelled ? '' : 'opacity-35'}`}>
                        {i.cancelled ? '✕' : i.done ? '✓' : '○'}
                      </span>
                      <span className={`min-w-0 flex-1 whitespace-pre-wrap break-words text-[16px] leading-relaxed ${i.done || i.cancelled ? 'opacity-55' : ''} ${i.cancelled ? 'line-through' : ''}`}>
                        {i.text}
                      </span>
                      {i.carriedFrom && (
                        <span className="brutal-caps shrink-0 px-1 text-[10px]" style={{ background: 'var(--color-meeting)', ...hair }} title={`перенесён с ${i.carriedFrom}`}>
                          ↷{i.moveCount > 1 ? i.moveCount : ''}
                        </span>
                      )}
                      {i.comments.length > 0 && <span className="shrink-0 text-xs opacity-60">💬{i.comments.length}</span>}
                      <details className="relative shrink-0">
                        <summary
                          className="brutal-press cursor-pointer list-none px-1.5 text-xs font-bold opacity-40 select-none hover:opacity-100"
                          style={hair}
                          title="замечание · перенос · отмена"
                        >
                          ⋯
                        </summary>
                        <div className="absolute right-0 z-20 mt-1 flex w-80 flex-col gap-2 p-2.5" style={{ ...thin, background: 'var(--color-surface)', boxShadow: 'var(--shadow)' }}>
                          <form
                            action={async (fd: FormData) => {
                              'use server';
                              await coordCommentPlanItem(i.id, String(fd.get('text') ?? ''));
                            }}
                          >
                            <p className="brutal-caps mb-1 opacity-50">замечание — сотрудник увидит у себя в плане</p>
                            <div className="flex gap-1">
                              <input name="text" required placeholder="текст замечания…" className="min-w-0 flex-1 px-1.5 py-0.5 text-xs" style={{ ...hair, background: 'var(--color-surface-alt)' }} />
                              <button className="brutal-press px-2 text-xs font-bold" style={{ ...hair, background: 'var(--color-surface)' }}>💬</button>
                            </div>
                          </form>
                          {!i.done && !i.cancelled && (
                            <>
                              <form
                                action={async (fd: FormData) => {
                                  'use server';
                                  await coordMovePlanItem(personId, i.id, String(fd.get('to') ?? ''), String(fd.get('reason') ?? ''));
                                }}
                              >
                                <p className="brutal-caps mb-1 opacity-50">перенести (причина обязательна)</p>
                                <div className="flex gap-1">
                                  <input type="date" name="to" required defaultValue={shiftKey(key, 1)} className="px-1 py-0.5 text-xs" style={hair} />
                                  <input name="reason" required placeholder="причина переноса" className="min-w-0 flex-1 px-1.5 py-0.5 text-xs" style={{ ...hair, background: 'var(--color-surface-alt)' }} />
                                  <button className="brutal-press px-2 text-xs font-bold" style={{ ...hair, background: 'var(--color-meeting)' }}>→</button>
                                </div>
                              </form>
                              <form
                                action={async (fd: FormData) => {
                                  'use server';
                                  await coordCancelPlanItem(personId, i.id, String(fd.get('reason') ?? ''));
                                }}
                              >
                                <p className="brutal-caps mb-1 opacity-50">отменить (причина обязательна)</p>
                                <div className="flex gap-1">
                                  <input name="reason" required placeholder="причина отмены" className="min-w-0 flex-1 px-1.5 py-0.5 text-xs" style={{ ...hair, background: 'var(--color-surface-alt)' }} />
                                  <button className="brutal-press px-2 text-xs font-bold" style={{ ...hair, background: 'var(--color-overdue)', color: '#fff' }}>✕</button>
                                </div>
                              </form>
                            </>
                          )}
                        </div>
                      </details>
                    </div>
                    {i.cancelled && i.cancelReason && <p className="ml-6 text-xs opacity-60">отменён: {i.cancelReason}</p>}
                    {i.comments.map((c, idx) => (
                      <p key={idx} className="ml-6 text-xs" style={{ color: 'var(--color-ink-muted)' }}>
                        💬 <strong>{c.author}</strong>: {c.body}
                      </p>
                    ))}
                  </li>
                ))}
              </ul>
            </section>

            {/* Отчёт выбранного дня */}
            <section id="coord-report" className="brutal-box scroll-mt-16 p-4">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="brutal-caps">отчёт за {fmtDayShort(key)}</h2>
                <Dot s={day.report.state} />
                <span className="text-sm">
                  {sub
                    ? `${day.report.automatic ? 'автоотчёт' : 'сдан'} ${fmtAt(sub)}${day.report.state === 'late' ? ' · с опозданием' : ''}`
                    : day.report.state === 'none'
                      ? `не сдан · срок был ${fmtAt(due)}`
                      : `ждём до ${fmtAt(due)}`}
                </span>
              </div>
              {(day.report.note || day.report.preview) && (
                <div className="mt-3">
                  <h3 className="brutal-caps opacity-60">{day.report.note ? 'Текст отчёта' : 'Предварительный отчёт по плану'}</h3>
                  <p className="mt-1 whitespace-pre-wrap break-words p-2.5 text-base leading-relaxed" style={{ ...hair, background: 'var(--color-surface-alt)' }}>{day.report.note || day.report.preview}</p>
                </div>
              )}
            </section>

            {/* Переходный режим — свёрнут, чтобы не загромождать разбор */}
            <details className="brutal-box p-4" style={{ background: 'var(--color-surface-alt)' }}>
              <summary className="brutal-caps cursor-pointer select-none">внести план / отчёт текстом — переходный режим</summary>
              <p className="mt-2 mb-3 text-xs opacity-70">
                Скопируйте присланный текст — секретарь разнесёт по пунктам. Понимает пометки из вашей таблицы:
                «выполнено» / «закрыто» / «+» → галочка; «частично» / «в работе» / «+-» → комментарий;
                «не выполнено» / «перенос» → останется на разбор.
              </p>
              <div className="grid gap-3" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 20rem), 1fr))' }}>
                <form
                  action={async (fd: FormData) => {
                    'use server';
                    await coordIntakePlan(personId, key, String(fd.get('text') ?? ''));
                  }}
                  className="flex flex-col gap-2"
                >
                  <textarea name="text" rows={8} required aria-label="План текстом" placeholder={'ПЛАН текстом:\n1. …\n2. …'}
                    className="min-h-48 min-w-0 w-full resize-y px-2 py-1.5 text-base leading-relaxed sm:min-h-64" style={{ ...thin, background: 'var(--color-surface)' }} />
                  <button className="brutal-press self-start px-3 py-1 text-sm font-bold" style={{ ...thin, background: 'var(--color-done)' }}>разнести план</button>
                </form>
                <form
                  action={async (fd: FormData) => {
                    'use server';
                    await coordIntakeReport(personId, key, String(fd.get('text') ?? ''));
                  }}
                  className="flex flex-col gap-2"
                >
                  <textarea name="text" rows={8} required aria-label="Отчёт текстом" placeholder={'ОТЧЁТ текстом:\n1. … выполнено\n2. … частично'}
                    className="min-h-48 min-w-0 w-full resize-y px-2 py-1.5 text-base leading-relaxed sm:min-h-64" style={{ ...thin, background: 'var(--color-surface)' }} />
                  <button className="brutal-press self-start px-3 py-1 text-sm font-bold" style={{ ...thin, background: 'var(--color-meeting)' }}>разнести отчёт</button>
                </form>
              </div>
            </details>
          </div>

          {/* ======== Правая колонка: контроль ======== */}
          <div className="flex flex-col gap-4">
            {/* Висяки — чтобы ничего не потерять и не верить на слово */}
            <section id="plan-debts" className="brutal-box scroll-mt-16 p-4" style={{ borderLeft: '6px solid var(--color-overdue)' }}>
              <h2 className="brutal-caps mb-1">📌 висит без решения</h2>
              <p className="mb-1 text-xs opacity-60">повторяется в планах и не закрыто · старые сверху</p>
              {day.hanging.length === 0 && <p className="text-sm opacity-50">чисто — ничего не тянется</p>}
              <ul className="flex flex-col">{day.hanging.slice(0, 10).map(hangRow)}</ul>
              {day.hanging.length > 10 && (
                <details className="mt-1">
                  <summary className="brutal-caps cursor-pointer opacity-50 select-none">ещё {day.hanging.length - 10}</summary>
                  <ul className="flex flex-col">{day.hanging.slice(10).map(hangRow)}</ul>
                </details>
              )}
            </section>

          </div>
        </div>
      </div>
    );
  }

  /* ============================ СВОДНАЯ ТАБЛИЦА ============================ */
  const [table, watched, allPeople] = await Promise.all([
    coordinationTable(coordId, requestedDay),
    watchedPeople(coordId),
    prisma.bitrixUser.findMany({
      where: { isActive: true },
      orderBy: [{ lastName: 'asc' }],
      select: { bitrixId: true, name: true, lastName: true, workPosition: true },
    }),
  ]);
  const watchedIds = new Set(watched.map((w) => w.userId));
  const today = table.planKey;
  const currentDay = todayKey();
  const ids = table.rows.map((row) => row.userId);
  const currentWeek = coordinationCycle(currentDay).planStart;
  const selectedWeek = isCoordinationCycle(sp.w) && sp.w <= currentWeek ? sp.w : currentWeek;
  const weeklyView = sp.view === 'week' || !!sp.w;
  const [overdueByPerson, weekly] = await Promise.all([
    overdueItemsFor(weeklyView ? [] : ids, currentDay),
    weeklyView ? coordinationWeeklyRows(ids, selectedWeek) : null,
  ]);
  const weeklyByPerson = new Map(weekly?.rows.map((row) => [row.ownerId, row]));
  const reportLabel = table.reportKey ? fmtDayShort(table.reportKey) : null;
  const noReport = table.rows.filter((r) => r.previousReportState === 'none');
  const orderedRows = table.rows
    .map((row) => ({ row, overdue: overdueByPerson.get(row.userId) ?? [] }))
    .sort((a, b) => weeklyView ? 0 : Number(b.row.hanging > 0 || b.overdue.length > 0) - Number(a.row.hanging > 0 || a.overdue.length > 0));
  const noPlan = table.rows.filter((r) => {
    const t = r.days[table.days.length - 1]!;
    return t.working && t.planTotal === 0;
  });

  return (
    <div>
      <AutoRefresh seconds={45} />
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <h1 className="text-xl font-bold" style={{ fontFamily: 'var(--font-display)' }}>
          🎯 Координация
        </h1>
        <span className="brutal-caps opacity-60">наблюдаю: {table.rows.length} · живое обновление</span>
        {coordinationSheetRefreshConfig() && <CoordinationSheetRefresh />}
        <a
          href={`/api/print/coordination?d=${today}`}
          className="brutal-press btn-brutal ml-auto whitespace-nowrap px-2.5 py-1 text-sm font-semibold"
          style={{ background: 'var(--color-surface)' }}
        >
          ↓ PDF к собранию
        </a>
        <details>
          <summary className="brutal-press brutal-caps cursor-pointer px-2.5 py-1 select-none" style={{ ...thin, background: 'var(--color-surface)' }}>
            ⚙ кого отслеживаю
          </summary>
          <div className="absolute right-6 z-30 mt-1 max-h-[34rem] w-[min(26rem,calc(100vw-2rem))] overflow-y-auto p-2" style={{ ...thin, background: 'var(--color-surface)', boxShadow: 'var(--shadow)' }}>
            {watched.length > 0 && (
              <p className="brutal-caps mb-1 px-1 opacity-50">отслеживаю · порядок строк · направление</p>
            )}
            {watched.map((w, i) => (
              <div key={w.userId} className="mb-1 flex items-center gap-1 px-1">
                <form
                  action={async () => {
                    'use server';
                    await moveCoordinationWatch(w.userId, -1);
                  }}
                >
                  <button disabled={i === 0} className="brutal-press px-1 text-xs font-bold disabled:opacity-20" style={hair} title="выше">↑</button>
                </form>
                <form
                  action={async () => {
                    'use server';
                    await moveCoordinationWatch(w.userId, 1);
                  }}
                >
                  <button disabled={i === watched.length - 1} className="brutal-press px-1 text-xs font-bold disabled:opacity-20" style={hair} title="ниже">↓</button>
                </form>
                <span className="min-w-0 flex-1 truncate text-sm" title={w.bitrixDept}>{w.name}</span>
                <form
                  action={async (fd: FormData) => {
                    'use server';
                    await setCoordinationLabel(w.userId, String(fd.get('label') ?? ''));
                  }}
                  className="flex shrink-0 gap-1"
                >
                  <input
                    name="label"
                    defaultValue={w.label ?? ''}
                    placeholder={w.bitrixDept || 'направление'}
                    className="w-32 px-1.5 py-0.5 text-xs"
                    style={{ ...hair, background: 'var(--color-surface-alt)' }}
                  />
                  <button className="brutal-press px-1.5 text-xs font-bold" style={hair} title="сохранить подпись">💾</button>
                </form>
                <form
                  action={async () => {
                    'use server';
                    await toggleCoordinationWatch(w.userId, false);
                  }}
                >
                  <button className="brutal-press px-1.5 text-xs font-bold" style={{ ...hair, color: 'var(--color-overdue)' }} title="убрать из списка">✕</button>
                </form>
              </div>
            ))}
            <p className="brutal-caps mt-2 mb-1 px-1 opacity-50">добавить</p>
            {allPeople
              .filter((p) => !watchedIds.has(p.bitrixId))
              .map((p) => (
                <form
                  key={p.bitrixId}
                  action={async () => {
                    'use server';
                    await toggleCoordinationWatch(p.bitrixId, true);
                  }}
                >
                  <button className="flex w-full items-center gap-2 px-1.5 py-1 text-left text-sm hover:underline">
                    <span style={{ width: 16, height: 16, flexShrink: 0, ...thin, background: 'var(--color-surface)' }} />
                    <span className="min-w-0 flex-1 truncate">{p.lastName} {p.name}</span>
                    {p.workPosition && <span className="truncate text-xs opacity-50">{p.workPosition}</span>}
                  </button>
                </form>
              ))}
          </div>
        </details>
      </div>

      <nav aria-label="Период координации" className="mb-3 flex flex-wrap items-center gap-2 text-sm">
        <Link href={requestedDay ? `/coordination?d=${today}` : '/coordination'} aria-current={!weeklyView ? 'page' : undefined} className="btn-brutal px-3 py-1.5 font-semibold aria-[current=page]:bg-surface-alt aria-[current=page]:underline aria-[current=page]:underline-offset-4">День</Link>
        <Link href={`/coordination?view=week${requestedDay ? `&d=${today}` : ''}`} aria-current={weeklyView ? 'page' : undefined} className="btn-brutal px-3 py-1.5 font-semibold aria-[current=page]:bg-surface-alt aria-[current=page]:underline aria-[current=page]:underline-offset-4">Неделя</Link>
        {!weeklyView && table.rows.length > 0 && (
          <Link href="/overdue?team=1" className="ml-auto py-1 font-semibold underline underline-offset-2">Просрочено по команде →</Link>
        )}
        {weekly && table.rows.length > 0 && (
          <div className="ml-auto flex flex-wrap items-center gap-2">
            <Link href={`/coordination?w=${shiftCoordinationCycle(selectedWeek, -1)}${requestedDay ? `&d=${today}` : ''}`} aria-label="Предыдущий недельный цикл" className="btn-brutal px-2 py-1">←</Link>
            <span>План на {weeklyRange(weekly.cycle.planStart, weekly.cycle.planEnd)}</span>
            {selectedWeek < currentWeek && (
              <Link href={`/coordination?w=${shiftCoordinationCycle(selectedWeek, 1)}${requestedDay ? `&d=${today}` : ''}`} aria-label="Следующий недельный цикл" className="btn-brutal px-2 py-1">→</Link>
            )}
          </div>
        )}
      </nav>
      {!weeklyView && (
        <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2 border-y border-grid-line py-2 text-sm">
          <div className="flex flex-wrap items-center gap-2" aria-label="Дни координации">
            {table.previousKey && <Link href={`/coordination?d=${table.previousKey}`} aria-label="Предыдущий рабочий день" className="btn-brutal px-3 py-1.5">←</Link>}
            <span className="font-semibold" aria-current="date">{fmtDayTitle(today)}</span>
            {table.nextKey && <Link href={`/coordination?d=${table.nextKey}`} aria-label="Следующий рабочий день" className="btn-brutal px-3 py-1.5">→</Link>}
            {requestedDay && <Link href="/coordination" className="text-sm underline underline-offset-2">К текущему дню</Link>}
          </div>
          <form action="/coordination" className="flex flex-wrap items-center gap-2">
            <input key={today} type="date" name="d" required defaultValue={today} aria-label="Дата координации" className="input-brutal min-w-0 px-2 py-1" />
            <button type="submit" className="btn-brutal px-2.5 py-1.5 font-semibold">Перейти</button>
          </form>
        </div>
      )}
      {!weeklyView && (noReport.length > 0 || noPlan.length > 0) && (
        <details className="mb-3 border border-grid-line px-3 py-2 text-sm">
          <summary className="cursor-pointer font-semibold">Без отчёта · {noReport.length}　Без плана · {noPlan.length}</summary>
          {noReport.length > 0 && <p className="mt-2">Без отчёта за {reportLabel} — {noReport.map((r) => r.name).join(', ')}</p>}
          {noPlan.length > 0 && <p className="mt-1">Без плана на {fmtDayShort(today)} — {noPlan.map((r) => r.name).join(', ')}</p>}
        </details>
      )}

      {table.rows.length === 0 && (
        <p className="brutal-caps opacity-50">список пуст — отметьте людей в «⚙ кого отслеживаю»</p>
      )}

      <div className="flex flex-col gap-2.5">
        {orderedRows.map(({ row: r, overdue }) => {
          const todayHref = `/coordination?u=${r.userId}&d=${today}&back=${today}`;
          const reportHref = table.reportKey ? `/coordination?u=${r.userId}&d=${table.reportKey}&back=${today}#coord-report` : null;
          const hasOpenItems = r.hanging > 0 || overdue.length > 0;
          const personWeek = weeklyByPerson.get(r.userId);
          return (
            <section
              key={r.userId}
              id={`person-${r.userId}`}
              className="brutal-box scroll-mt-16 px-3 py-2.5"
              style={weeklyView ? undefined : { borderLeft: `4px solid var(${hasOpenItems ? '--color-overdue' : '--color-done'})` }}
            >
              <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                <h2 className="min-w-0 text-sm font-bold" style={{ fontFamily: 'var(--font-display)' }}>
                  {r.dept || r.name}
                  {r.dept && <span className="ml-2 font-sans text-xs font-normal opacity-65">{r.name}</span>}
                </h2>
                {!weeklyView && <div className="flex flex-wrap items-center gap-1.5" aria-label="Отчёты за 7 дней">
                  <span className="brutal-caps mr-1 opacity-55">7 дней</span>
                  {r.days.map((c) =>
                    c.working || c.planTotal > 0 || c.reportAt ? (
                      <Link
                        key={c.key}
                        href={`/coordination?u=${r.userId}&d=${c.key}&back=${today}#coord-report`}
                        title={`${weekdayShort(c.key)} ${fmtDayShort(c.key)} — ${c.reportAutomatic ? 'автоотчёт' : DOT[c.report].label}`}
                        aria-label={`Отчёт за ${fmtDayShort(c.key)}: ${c.reportAutomatic ? 'сформирован автоматически' : DOT[c.report].label}`}
                        className="inline-flex p-0.5"
                      >
                        <Dot s={c.report} />
                      </Link>
                    ) : (
                      <span key={c.key} aria-hidden="true" className="w-[15px] text-center text-xs opacity-30">·</span>
                    ),
                  )}
                </div>}
              </div>

              {!weeklyView && <div className="mt-2 grid gap-3 min-[580px]:grid-cols-2">
                <div className="min-w-0 border-t border-grid-line">
                  {reportHref ? (
                    <CardReport state={r.previousReportState} report={r.reportText} automatic={r.previousReportAutomatic} label={`Отчёт за ${reportLabel}`} href={reportHref} />
                  ) : <p className="mt-1 text-sm text-ink-muted">Нет предыдущего рабочего дня</p>}
                </div>
                <div className="min-w-0 border-t border-grid-line">
                  <CardPlan items={r.planToday} label={`План на ${fmtDayShort(today)}`} href={`${todayHref}#coord-plan`} />
                </div>
                <div className="flex flex-wrap gap-x-4 gap-y-1 border-t border-grid-line pt-1 min-[580px]:col-span-2">
                  <Link href={`${todayHref}#coord-summary`} className="py-1 text-sm font-semibold underline underline-offset-2">
                    Сводка за 7 дней →
                  </Link>
                  <Link href={`${todayHref}#plan-debts`} className="py-1 text-sm font-semibold underline underline-offset-2" style={{ color: r.hanging ? 'var(--color-overdue)' : undefined }}>
                    Без решения · {r.hanging} →
                  </Link>
                  <Link href={`/overdue?u=${r.userId}`} className="py-1 text-sm font-semibold underline underline-offset-2" style={{ color: overdue.length ? 'var(--color-overdue)' : undefined }}>
                    Просрочено в плане · {overdue.length} →
                  </Link>
                </div>
              </div>}
              {weekly && personWeek && (
                <div className="mt-2 grid gap-3 min-[580px]:grid-cols-2">
                  <CardWeekly label={`Отчёт за неделю · ${weeklyRange(weekly.cycle.reportStart, weekly.cycle.reportEnd)}`} cell={personWeek.report} />
                  <CardWeekly label={`План на неделю · ${weeklyRange(weekly.cycle.planStart, weekly.cycle.planEnd)}`} cell={personWeek.plan} />
                  {personWeek.archiveReport && <details className="border-t border-grid-line pt-2 text-sm min-[580px]:col-span-2">
                    <summary className="cursor-pointer font-semibold">Архивный отчёт за 18–24 ноября</summary>
                    <p className="mt-1 whitespace-pre-wrap break-words">{personWeek.archiveReport}</p>
                  </details>}
                </div>
              )}
            </section>
          );
        })}
      </div>

      {!weeklyView && orderedRows.length > 0 && (
        <p className="brutal-caps mt-3 opacity-60">
          Точки за 7 дней: зелёная — вовремя · жёлтая — с опозданием · красная — не сдан · серая — срок не наступил.
        </p>
      )}
    </div>
  );
}
