import { OwnReportForm } from '../../../../components/OwnReportForm.js';
/**
 * Вид «День» — главный экран планнера.
 *
 * Слева сетка часов с событиями, справа: намерение дня (утренний ритуал),
 * задачи дня с кнопкой «готово», напоминания дня, вечерний разбор.
 */

import Link from 'next/link';
import { prisma, readDayReport } from '@planner/db';

import {
  addPlanItem,
  createQuickEvent,
  moveOccurrence,
  saveDayIntention,
  skipOccurrence,
  togglePlanItem,
} from '../../../../lib/actions.js';
import { fmtAge } from '../../../../lib/coordination-hanging.js';
import { overdueItemsFor } from '../../../../lib/plan-overdue.js';
import { canDeleteNewPlanItem, opListPlanItems } from '../../../../lib/planner-ops.js';
import { CopyDayPlan } from '../../../../components/CopyDayPlan.js';
import { PlanItemActions } from '../../../../components/PlanItemActions.js';
import { CompleteTaskButton } from '../../../../components/CompleteTaskButton.js';
import { CoordinationWidget } from '../../../../components/CoordinationWidget.js';
import { SecretaryBox } from '../../../../components/SecretaryBox.js';
import { requireUserId } from '../../../../lib/auth.js';
import { itemsForDay, remindersForDay, stripBitrixMarkup, tasksForDay } from '../../../../lib/events.js';
import { fmtDayTitle, fmtTime, shiftKey, todayKey, type DayKey } from '../../../../lib/msk.js';
import { DateNav } from '../../../../components/DateNav.js';
import { HourGrid } from '../../../../components/HourGrid.js';

export const dynamic = 'force-dynamic';

const DAY_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;

export default async function DayPage({ params }: { params: Promise<{ date?: string[] }> }) {
  const ownerId = await requireUserId();
  const { date } = await params;
  const raw = date?.[0];
  const candidate = raw && DAY_KEY_RE.test(raw) ? new Date(raw + 'T00:00:00Z') : null;
  const key: DayKey = candidate && Number.isFinite(candidate.getTime()) && candidate.toISOString().slice(0, 10) === raw ? raw! : todayKey();
  const isToday = key === todayKey();

  const today = todayKey();
  const [items, tasks, reminders, planItems, dayPlan, isCoordinator, overdueTasks, overduePlan] = await Promise.all([
    itemsForDay(ownerId, key),
    tasksForDay(ownerId, key),
    remindersForDay(ownerId, key),
    opListPlanItems(ownerId, key),
    prisma.dayPlan.findUnique({
      where: { ownerId_date: { ownerId, date: new Date(`${key}T00:00:00.000Z`) } },
    }),
    prisma.bitrixUser
      .findUnique({ where: { bitrixId: ownerId }, select: { canViewAllPlanners: true } })
      .then((u) => Boolean(u?.canViewAllPlanners)),
    // Хвосты: просроченные битрикс-задачи и висяки плана — только на «сегодня».
    isToday
      ? prisma.taskMirror.findMany({
          where: {
            deletedAt: null,
            responsibleId: ownerId,
            status: { in: [1, 2, 3, 4, 6] },
            deadline: { lt: new Date() },
          },
          orderBy: { deadline: 'asc' },
          take: 20,
          select: { bitrixId: true, title: true, deadline: true },
        })
      : Promise.resolve([]),
    isToday ? overdueItemsFor([ownerId], today) : null,
  ]);
  const overduePlanCount = overduePlan?.get(ownerId)?.length ?? 0;

  // Комментарии к пунктам (причины переносов, заметки координатора).
  const planComments = planItems.length
    ? await prisma.comment.findMany({
        where: { target: 'DAY_PLAN', targetId: { in: planItems.map((p) => p.id) }, deletedAt: null },
        orderBy: { createdAt: 'asc' },
        include: { author: { select: { name: true, lastName: true } } },
      })
    : [];
  const commentsByItem = new Map<string, typeof planComments>();
  for (const c of planComments) {
    const list = commentsByItem.get(c.targetId) ?? [];
    list.push(c);
    commentsByItem.set(c.targetId, list);
  }

  const report = await readDayReport(prisma, ownerId, key, dayPlan);
  const allDay = items.filter((i) => i.isAllDay);

  return (
    <div>
      <DateNav
        base="/day"
        prevKey={shiftKey(key, -1)}
        nextKey={shiftKey(key, 1)}
        title={fmtDayTitle(key)}
        isToday={isToday}
      />
      <div className="-mt-2 mb-3 flex flex-wrap items-center gap-2">
        <a
          href={`/api/print/day/${key}`}
          className="brutal-press chip-brutal inline-block text-sm"
          style={{ background: 'var(--color-surface)' }}
        >
          ⬇ Скачать PDF этого дня
        </a>
        <a href="#day-report" className="brutal-press chip-brutal text-sm">Отчёт за день ↓</a>
        {overduePlanCount > 0 && (
          <Link href="/overdue" className="brutal-press chip-brutal inline-block text-sm font-semibold" style={{ color: 'var(--color-overdue)', background: 'var(--color-surface)' }}>
            Просрочено в плане · {overduePlanCount}
          </Link>
        )}
      </div>

      {isToday && overdueTasks.length > 0 && (
        <details className="brutal-box mb-4 px-3 py-2" style={{ borderLeft: '6px solid var(--color-overdue)' }}>
          <summary className="cursor-pointer text-sm font-semibold select-none">
            ⏰ Просроченные задачи Битрикса · {overdueTasks.length}
          </summary>
          <ul className="mt-2 flex flex-col gap-1">
            {overdueTasks.slice(0, 6).map((task) => {
              const deadlineDay = task.deadline!.toISOString().slice(0, 10);
              const late = Math.max(0, Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${deadlineDay}T00:00:00Z`)) / 86_400_000));
              return (
                <li key={task.bitrixId} className="text-sm">
                  <Link href={`/tasks/${task.bitrixId}`} className="hover:underline">{task.title}</Link>{' '}
                  <b className="text-xs" style={{ color: 'var(--color-overdue)' }}>
                    {late > 0 ? `${fmtAge(late)} просрочки` : 'срок вышел сегодня'}
                  </b>
                </li>
              );
            })}
            {overdueTasks.length > 6 && <li className="text-xs opacity-60">и ещё {overdueTasks.length - 6}…</li>}
          </ul>
        </details>
      )}

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_26rem]">
        {/* -------- Сетка часов (на телефоне — после плана) -------- */}
        <section className="brutal-box order-2 p-3 lg:order-1">
          {allDay.length > 0 && (
            <div className="mb-2 flex flex-wrap gap-2">
              {allDay.map((i) => (
                <span
                  key={i.id}
                  className="px-2 py-1 text-sm font-semibold"
                  style={{ background: 'var(--color-surface-alt)', border: 'var(--border-width-thin) solid var(--color-border)' }}
                >
                  весь день · {i.title}
                </span>
              ))}
            </div>
          )}
          {items.length === 0 && (
            <p className="brutal-caps px-2 py-1 opacity-50">событий нет — день свободен</p>
          )}
          <HourGrid items={items} showNow={isToday} dayKey={key} />
        </section>

        {/* -------- Правая колонка (на телефоне — первой) -------- */}
        <div className="order-1 flex flex-col gap-4 lg:order-2">
          {}
          {isCoordinator && isToday && <CoordinationWidget ownerId={ownerId} />}

          {/* План на день — ГЛАВНЫЙ блок колонки: простор и крупный текст */}
          <section className="brutal-box p-5">
            <div className="mb-3 flex items-baseline gap-3">
              <h2 className="text-lg font-bold" style={{ fontFamily: 'var(--font-display)' }}>
                План на день
              </h2>
              <span className="tabular brutal-caps ml-auto px-2 py-0.5" style={{ background: 'var(--color-surface-alt)', border: 'var(--border-width-hair) solid var(--color-border)' }}>
                {planItems.filter((p) => p.isDone).length} / {planItems.length}
              </span>
            </div>
            <div className="mb-3"><CopyDayPlan key={key} value={report.planText} /></div>
            {planItems.length === 0 && (
              <p className="mb-3 text-sm opacity-60">
                Запишите дела списком — без времени. Укажете время — пункт встанет в сетку часов.
              </p>
            )}
            <ul className="mb-4 flex flex-col gap-2.5">
              {planItems.map((p) => {
                const comments = commentsByItem.get(p.id) ?? [];
                return (
                <li key={p.id} id={`plan-item-${p.id}`} data-task-row className="flex scroll-mt-20 flex-col gap-1.5 border-b border-grid-line pb-2.5 last:border-b-0">
                  <div className="flex items-start gap-2.5">
                    <form
                      action={async () => {
                        'use server';
                        await togglePlanItem(p.id, key);
                      }}
                    >
                      <button
                        aria-label={p.isDone ? 'Снять отметку' : 'Выполнено'}
                        className="brutal-press complete-btn mt-0.5 h-6 w-6 shrink-0 text-sm font-bold"
                        style={{
                          border: 'var(--border-width-thin) solid var(--color-border)',
                          background: p.isDone ? 'var(--color-done)' : 'var(--color-surface)',
                        }}
                      >
                        {p.isDone ? '✓' : ''}
                      </button>
                    </form>
                    <span className={`task-title min-w-0 flex-1 whitespace-pre-wrap break-words text-[16px] leading-relaxed ${p.isDone ? 'line-through opacity-50' : ''}`}>
                      {p.text}
                      {p.carriedFrom && (
                        <span
                          className="brutal-caps ml-2 px-1"
                          style={{ background: 'var(--color-meeting)', border: 'var(--border-width-hair) solid var(--color-border)' }}
                          title={`перенесён с ${p.carriedFrom.toISOString().slice(0, 10).split('-').reverse().slice(0, 2).join('.')}${p.moveCount > 1 ? ` · переносов: ${p.moveCount}` : ''}`}
                        >
                          ↷{p.moveCount > 1 ? p.moveCount : ''}
                        </span>
                      )}
                    </span>

                  </div>

                  {comments.length > 0 && (
                    <ul className="ml-9 flex flex-col gap-0.5">
                      {comments.map((c) => (
                        <li key={c.id} className="text-xs" style={{ color: 'var(--color-ink-muted)' }}>
                          💬 <strong>{c.author ? `${c.author.name} ${c.author.lastName}` : ''}</strong>: {c.body}
                        </li>
                      ))}
                    </ul>
                  )}

                  {!p.isDone && (
                    <div className="ml-8">
                      <PlanItemActions id={p.id} day={key} canDelete={canDeleteNewPlanItem(p)} />
                    </div>
                  )}
                </li>
                );
              })}
            </ul>
            <form
              action={async (fd: FormData) => {
                'use server';
                const t = String(fd.get('time') ?? '').trim();
                const m = /^(\d{1,2}):(\d{2})$/.exec(t);
                await addPlanItem(
                  key,
                  String(fd.get('text') ?? ''),
                  m ? Number(m[1]) * 60 + Number(m[2]) : null,
                );
              }}
              className="flex flex-wrap gap-2"
            >
              <input
                name="text"
                required
                placeholder="Новый пункт плана"
                className="input-brutal min-w-0 flex-1 py-2 text-base"
              />
              <input type="time" name="time" title="Со временем — пункт встанет в сетку часов" className="input-brutal w-26" />
              <button className="brutal-press btn-brutal px-4 text-base" style={{ background: 'var(--color-done)' }}>
                +
              </button>
            </form>
          </section>

          {/* Намерение дня — компактно */}
          <section className="brutal-box p-4">
            <form
              action={async (fd: FormData) => {
                'use server';
                await saveDayIntention(key, String(fd.get('intention') ?? ''));
              }}
              className="flex items-center gap-2"
            >
              <span className="brutal-caps shrink-0">Главное:</span>
              <input
                name="intention"
                defaultValue={dayPlan?.intention ?? ''}
                placeholder="одна фраза, что сделает день удачным"
                className="input-brutal min-w-0 flex-1"
              />
              <button className="brutal-press btn-brutal px-3" style={{ background: 'var(--color-done)' }}>
                ок
              </button>
            </form>
          </section>

          {/* Секретарь: быстрая команда + переход в полноценный чат */}
          <SecretaryBox />

          {/* Новое событие */}
          <details className="brutal-box p-4">
            <summary className="brutal-caps cursor-pointer select-none">+ событие на этот день</summary>
            <form
              action={async (fd: FormData) => {
                'use server';
                const [h, m] = String(fd.get('time') ?? '10:00').split(':').map(Number);
                await createQuickEvent({
                  title: String(fd.get('title') ?? ''),
                  dayKey: key,
                  minutes: (h ?? 10) * 60 + (m ?? 0),
                  durationMin: Number(fd.get('duration') ?? 60),
                  kind: (String(fd.get('kind')) as 'MEETING' | 'REPORT' | 'RITUAL' | 'CHECK') || 'MEETING',
                  remindBeforeMin: Number(fd.get('remind')) || null,
                });
              }}
              className="mt-3 flex flex-col gap-2"
            >
              <input
                name="title"
                required
                placeholder="Название"
                className="px-2 py-1.5 text-sm"
                style={{ border: 'var(--border-width-thin) solid var(--color-border)', background: 'var(--color-surface-alt)' }}
              />
              <div className="flex flex-wrap gap-2">
                <input type="time" name="time" defaultValue="10:00" className="px-2 py-1 text-sm" style={{ border: 'var(--border-width-thin) solid var(--color-border)' }} />
                <select name="duration" defaultValue="60" className="px-2 py-1 text-sm" style={{ border: 'var(--border-width-thin) solid var(--color-border)' }}>
                  <option value="30">30 мин</option>
                  <option value="60">1 час</option>
                  <option value="90">1,5 часа</option>
                  <option value="120">2 часа</option>
                </select>
                <select name="kind" defaultValue="MEETING" className="px-2 py-1 text-sm" style={{ border: 'var(--border-width-thin) solid var(--color-border)' }}>
                  <option value="MEETING">встреча</option>
                  <option value="REPORT">отчёт</option>
                  <option value="RITUAL">ритуал</option>
                  <option value="CHECK">контроль</option>
                </select>
                <select name="remind" defaultValue="60" className="px-2 py-1 text-sm" style={{ border: 'var(--border-width-thin) solid var(--color-border)' }}>
                  <option value="0">без напоминания</option>
                  <option value="15">напомнить за 15 мин</option>
                  <option value="60">за час</option>
                  <option value="1440">за день</option>
                </select>
                <button className="brutal-press ml-auto px-3 py-1 text-sm font-bold" style={{ border: 'var(--border-width-thin) solid var(--color-border)', background: 'var(--color-done)', boxShadow: 'var(--shadow-sm)' }}>
                  создать
                </button>
              </div>
            </form>
          </details>

          {/* События дня: управление */}
          {items.filter((i) => i.occurrenceId).length > 0 && (
            <section className="brutal-box p-4">
              <h2 className="brutal-caps mb-2">Управление событиями</h2>
              <ul className="flex flex-col gap-2">
                {items
                  .filter((i) => i.occurrenceId)
                  .map((i) => (
                    <li key={i.id} className="flex flex-wrap items-center gap-2 text-sm">
                      <time className="tabular font-bold">{fmtTime(i.startAt)}</time>
                      <span className="min-w-0 flex-1 truncate">{i.title}</span>
                      <form
                        action={async (fd: FormData) => {
                          'use server';
                          const [h, m] = String(fd.get('to') ?? '').split(':').map(Number);
                          if (h === undefined || Number.isNaN(h)) return;
                          await moveOccurrence(i.occurrenceId!, key, h * 60 + (m ?? 0));
                        }}
                        className="flex items-center gap-1"
                      >
                        <input type="time" name="to" className="px-1 py-0.5 text-xs" style={{ border: 'var(--border-width-hair) solid var(--color-border)' }} />
                        <button className="brutal-press px-1.5 py-0.5 text-xs font-semibold" style={{ border: 'var(--border-width-hair) solid var(--color-border)', background: 'var(--color-surface)' }}>
                          перенести
                        </button>
                      </form>
                      <form
                        action={async () => {
                          'use server';
                          await skipOccurrence(i.occurrenceId!, key);
                        }}
                      >
                        <button
                          aria-label="Отменить событие"
                          className="brutal-press px-1.5 py-0.5 text-xs font-bold"
                          style={{ border: 'var(--border-width-hair) solid var(--color-border)', background: 'var(--color-overdue)', color: '#fff' }}
                        >
                          ✕
                        </button>
                      </form>
                    </li>
                  ))}
              </ul>
            </section>
          )}

          {/* Задачи дня */}
          <section className="brutal-box p-4">
            <h2 className="brutal-caps mb-2">Задачи дня · {tasks.length}</h2>
            {tasks.length === 0 && <p className="text-sm opacity-60">Ничего не запланировано.</p>}
            <ul className="flex flex-col gap-2">
              {tasks.map((t) => {
                const done = t.status === 5;
                const overdue = !done && t.deadline !== null && t.deadline < new Date();
                return (
                  <li key={t.bitrixId} data-task-row className={`flex items-start gap-2 ${done ? 'task-done' : ''}`}>
                    <span className="mt-0.5">
                      <CompleteTaskButton taskId={t.bitrixId} done={done} />
                    </span>
                    <div className="min-w-0">
                      <span className={`task-title text-sm ${done ? 'opacity-50' : ''}`}>
                        {t.title}
                      </span>
                      {t.deadline && (
                        <time
                          className="ml-2 text-xs font-bold"
                          style={{ color: overdue ? 'var(--color-overdue)' : 'inherit' }}
                        >
                          до {fmtTime(t.deadline)}
                        </time>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>

          {/* Напоминания дня */}
          <section className="brutal-box p-4">
            <h2 className="brutal-caps mb-2">Напоминания · {reminders.length}</h2>
            {reminders.length === 0 && <p className="text-sm opacity-60">На этот день не запланированы.</p>}
            <ul className="flex flex-col gap-1.5">
              {reminders.map((r) => (
                <li key={r.id} className="flex items-baseline gap-2 text-sm">
                  <time className="tabular shrink-0 font-bold">{fmtTime(r.fireAt)}</time>
                  <span className="min-w-0 truncate" title={stripBitrixMarkup(r.message)}>
                    {stripBitrixMarkup(r.message)}
                  </span>
                  <span
                    className="brutal-caps ml-auto shrink-0 px-1"
                    style={{
                      background:
                        r.status === 'SENT' || r.status === 'ACKED'
                          ? 'var(--color-done)'
                          : 'var(--color-surface-alt)',
                      border: 'var(--border-width-hair) solid var(--color-border)',
                    }}
                  >
                    {r.status === 'PENDING' ? 'ждёт' : r.status === 'SENT' ? 'ушло' : 'ок'}
                  </span>
                </li>
              ))}
            </ul>
          </section>

          <OwnReportForm key={`${ownerId}:${key}`} day={key} initial={report} writable={key <= today} />
        </div>
      </div>
    </div>
  );
}
