/**
 * Карточка Стратегического офиса: шапка со стадией и сроками, задачи
 * карточки (limited видит только свои), «+ задача в карточку» и чат —
 * таймлайн-комментарии CRM, как в Битриксе.
 */

import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { prisma } from '@planner/db';
import { STRATEGY_ENTITY_TYPE_ID, toInt } from '@planner/bitrix';

import {
  addStrategyCardComment,
  createTask,
  reopenTask,
  setStrategyCardStage,
} from '../../../../lib/actions.js';
import { CompleteTaskButton } from '../../../../components/CompleteTaskButton.js';
import { requireUserId } from '../../../../lib/auth.js';
import { bitrixWeb } from '../../../../lib/bitrix-web.js';
import { groupDuplicates } from '../../../../lib/dedup.js';
import { fmtDayShort } from '../../../../lib/msk.js';
import { myRoleClauses } from '../../../../lib/task-filters.js';
import {
  STRATEGY_STAGES,
  stageInfo,
  strategyAccess,
  strategyCardInfo,
  visibleCardIds,
} from '../../../../lib/strategy.js';
import { BackButton } from '../../../../components/BackButton.js';
import { PersonPicker } from '../../../../components/PersonPicker.js';
import { StrategyNav } from '../../../../components/StrategyNav.js';

export const dynamic = 'force-dynamic';

const thin = { border: 'var(--border-width-thin) solid var(--color-border)' } as const;
const hair = { border: 'var(--border-width-hair) solid var(--color-border)' } as const;

const STATUS_LABEL: Record<number, string> = {
  1: 'новая', 2: 'ждёт', 3: 'в работе', 4: 'на контроле', 5: 'готова', 6: 'отложена', 7: 'отклонена',
};

/** BB-код Битрикса → текст с переносами (для чата карточки). */
function bbToText(s: string): string {
  return s
    .replace(/\[\/?(B|I|U)\]/gi, '')
    .replace(/\[URL=[^\]]*\]/gi, '')
    .replace(/\[\/URL\]/gi, '')
    .trim();
}

export default async function StrategyCardPage({ params }: { params: Promise<{ id: string }> }) {
  const userId = await requireUserId();
  const access = strategyAccess(userId);
  if (!access) notFound();

  const { id: rawId } = await params;
  const cardId = Number(rawId);
  if (!Number.isInteger(cardId) || cardId <= 0) notFound();

  // limited: карточка видна, только если в ней есть задачи пользователя.
  if (access === 'limited') {
    const ids = await visibleCardIds(userId, access);
    if (!ids?.includes(cardId)) notFound();
  }

  const card = await prisma.strategyCard.findUnique({ where: { bitrixId: cardId } });
  if (!card || card.deletedAt) notFound();

  const taskWhere = {
    deletedAt: null,
    strategicId: cardId,
    ...(access === 'limited' ? { OR: myRoleClauses(userId) } : {}),
  };

  const [tasks, people, cardInfo] = await Promise.all([
    prisma.taskMirror.findMany({
      where: taskWhere,
      orderBy: [{ status: 'asc' }, { deadline: { sort: 'asc', nulls: 'last' } }],
      include: { responsible: { select: { name: true, lastName: true } } },
    }),
    prisma.bitrixUser.findMany({
      where: { isActive: true },
      orderBy: [{ lastName: 'asc' }],
      select: { bitrixId: true, name: true, lastName: true, workPosition: true },
    }),
    // Поля карточки из смарт-процесса: вид решения, отдел, описание и т.д.
    strategyCardInfo(cardId),
  ]);

  // Чат карточки — живьём из таймлайна CRM (страница для 6 человек).
  let comments: Array<{ id: number; created: string; authorId: number; text: string }> = [];
  let chatError: string | null = null;
  try {
    const raw = await bitrixWeb().crm.listTimelineComments(STRATEGY_ENTITY_TYPE_ID, cardId);
    comments = raw.map((c) => ({
      id: toInt(c.ID),
      created: String(c.CREATED ?? ''),
      authorId: toInt(c.AUTHOR_ID),
      text: bbToText(String(c.COMMENT ?? '')),
    }));
  } catch (err) {
    chatError = (err as Error).message;
  }

  const personName = new Map(people.map((p) => [p.bitrixId, `${p.name} ${p.lastName}`]));
  const pickerPeople = people.map((p) => ({
    id: p.bitrixId,
    label: `${p.lastName} ${p.name}`,
    ...(p.workPosition ? { hint: p.workPosition } : {}),
  }));
  const st = stageInfo(card.stageId);
  const now = new Date();
  const groups = groupDuplicates(tasks);

  return (
    <div className="max-w-6xl">
      <div className="mb-2">
        <BackButton fallback="/strategy" />
      </div>
      <StrategyNav active="card" />

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_24rem]">
      <div className="min-w-0">
      {/* Шапка */}
      <section className="brutal-box mb-4 flex flex-col gap-2 p-4" style={{ borderTop: `8px solid ${st.color}` }}>
        <div className="flex flex-wrap items-start gap-3">
          <h1 className="min-w-0 flex-1 text-lg leading-tight font-bold" style={{ fontFamily: 'var(--font-display)' }}>
            {card.title}
          </h1>
          {access === 'full' ? (
            <form
              action={async (fd: FormData) => {
                'use server';
                await setStrategyCardStage(cardId, String(fd.get('stage') ?? ''));
              }}
              className="flex items-center gap-1"
            >
              <select name="stage" defaultValue={card.stageId ?? ''} className="px-2 py-1 text-sm" style={thin}>
                {STRATEGY_STAGES.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
              </select>
              <button className="brutal-press px-2 py-1 text-sm font-bold" style={{ ...thin, background: 'var(--color-surface)' }}>
                ок
              </button>
            </form>
          ) : (
            <span className="brutal-caps shrink-0 px-1.5 py-0.5" style={{ ...thin, background: st.color }}>
              {st.label}
            </span>
          )}
        </div>
        <p className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
          {card.assignedById && (
            <span className="opacity-80">{personName.get(card.assignedById) ?? `#${card.assignedById}`}</span>
          )}
          {(card.beginDate || card.closeDate) && (
            <time className="tabular">
              {card.beginDate ? fmtDayShort(card.beginDate.toISOString().slice(0, 10)) : '…'} —{' '}
              {card.closeDate ? fmtDayShort(card.closeDate.toISOString().slice(0, 10)) : '…'}
            </time>
          )}
          <Link href={`/tasks/gantt?f=strategy&card=${cardId}`} className="brutal-caps underline opacity-70 hover:opacity-100">
            Гант карточки →
          </Link>
          <a
            href={`https://${process.env.BITRIX_PORTAL_DOMAIN ?? 'portal.example.com'}/crm/type/${STRATEGY_ENTITY_TYPE_ID}/details/${cardId}/`}
            target="_blank"
            className="brutal-caps underline opacity-70 hover:opacity-100"
          >
            открыть в Битриксе ↗
          </a>
        </p>

        {/* Поля карточки из Битрикса: вид решения, отдел, статус и т.д. */}
        {cardInfo.some((r) => !r.long) && (
          <p className="flex flex-wrap gap-1.5 text-xs">
            {cardInfo
              .filter((r) => !r.long)
              .map((r) => (
                <span key={r.label} className="px-1.5 py-0.5" style={{ ...hair, background: 'var(--color-surface-alt)' }}>
                  <span className="opacity-60">{r.label}: </span>
                  {r.href ? (
                    <Link href={r.href} className="font-semibold underline">
                      {r.value}
                    </Link>
                  ) : (
                    <span className="font-semibold">{r.value}</span>
                  )}
                </span>
              ))}
          </p>
        )}
        {cardInfo
          .filter((r) => r.long)
          .map((r) => (
            <div key={r.label}>
              <h3 className="brutal-caps mb-1 opacity-50">{r.label}</h3>
              <div className="p-2.5 text-sm whitespace-pre-wrap" style={{ ...hair, background: 'var(--color-surface-alt)' }}>
                {r.value}
              </div>
            </div>
          ))}
      </section>

      {/* Задачи карточки */}
      <section className="brutal-box mb-4 p-3">
        <h2 className="brutal-caps mb-2">
          задачи · {tasks.length}
          {access === 'limited' && ' (ваши)'}
        </h2>
        {groups.length === 0 && <p className="brutal-caps py-2 opacity-50">задач пока нет</p>}
        <ul className="flex flex-col">
          {groups.map((g) => {
            const myCopy = g.copies.find((c) => c.responsibleId === userId && c.status !== 5);
            const t = myCopy ?? g.main;
            const allDone = g.copies.every((c) => c.status === 5);
            const overdue = !allDone && t.deadline !== null && t.deadline < now;
            const responsibles = [
              ...new Set(
                g.copies
                  .filter((c) => c.responsible)
                  .map((c) => `${c.responsible!.name} ${c.responsible!.lastName}`),
              ),
            ];
            return (
              <li
                key={t.bitrixId}
                className="flex items-start gap-2 py-1.5"
                style={{ borderTop: 'var(--border-width-hair) solid var(--color-grid-line)' }}
              >
                {allDone ? (
                  <form
                    action={async () => {
                      'use server';
                      await reopenTask(t.bitrixId);
                    }}
                  >
                    <button
                      title="Вернуть в работу"
                      aria-label="Вернуть в работу"
                      className="brutal-press h-5 w-5 text-xs font-bold"
                      style={{ ...thin, background: 'var(--color-done)' }}
                    >
                      ↩
                    </button>
                  </form>
                ) : (
                  <CompleteTaskButton taskId={t.bitrixId} done={false} />
                )}
                <div className="min-w-0 flex-1">
                  <Link
                    href={`/tasks/${t.bitrixId}`}
                    className={`text-sm font-medium hover:underline ${allDone ? 'line-through opacity-50' : ''}`}
                  >
                    {t.title}
                  </Link>
                  {g.copies.length > 1 && (
                    <span className="brutal-caps ml-2 px-1" style={{ ...hair, background: 'var(--color-task)' }}>
                      ×{g.copies.length}
                    </span>
                  )}
                  <p className="text-xs opacity-60">{responsibles.join(', ') || '—'}</p>
                </div>
                <span className="shrink-0 text-xs opacity-70">{STATUS_LABEL[t.status] ?? t.status}</span>
                {t.deadline && (
                  <time
                    className="tabular shrink-0 text-xs font-bold"
                    style={overdue ? { color: 'var(--color-overdue)' } : undefined}
                  >
                    {fmtDayShort(t.deadline.toISOString().slice(0, 10))}
                  </time>
                )}
              </li>
            );
          })}
        </ul>

        {/* Новая задача в карточку (привязка через UF_CRM_TASK) */}
        <details className="mt-2">
          <summary className="brutal-caps cursor-pointer select-none opacity-70 hover:opacity-100">
            + задача в карточку
          </summary>
          <form
            action={async (fd: FormData) => {
              'use server';
              const title = String(fd.get('title') ?? '').trim();
              if (!title) return;
              const taskId = await createTask({
                title,
                responsibleId: Number(fd.get('responsible') || userId),
                deadlineDayKey: String(fd.get('deadline') ?? '') || null,
                strategicId: cardId,
                accompliceIds: fd
                  .getAll('accomplices')
                  .map(Number)
                  .filter((x) => Number.isInteger(x) && x > 0),
              });
              await prisma.taskMirror.updateMany({
                where: { bitrixId: taskId },
                data: { strategicId: cardId },
              });
              redirect(`/strategy/${cardId}`);
            }}
            className="mt-2 flex flex-wrap items-end gap-2"
          >
            <input
              name="title"
              required
              placeholder="Что сделать"
              className="min-w-56 flex-1 px-2 py-1.5 text-sm"
              style={{ ...thin, background: 'var(--color-surface-alt)' }}
            />
            <label className="flex flex-col gap-0.5 text-xs">
              ответственный
              <PersonPicker people={pickerPeople} name="responsible" defaultIds={[userId]} />
            </label>
            <label className="flex min-w-52 flex-col gap-0.5 text-xs">
              соисполнители
              <PersonPicker people={pickerPeople} name="accomplices" multi />
            </label>
            <label className="flex flex-col gap-0.5 text-xs">
              дедлайн
              <input type="date" name="deadline" className="px-2 py-1.5 text-sm" style={thin} />
            </label>
            <button
              className="brutal-press px-3 py-1.5 text-sm font-bold"
              style={{ ...thin, background: 'var(--color-done)', boxShadow: 'var(--shadow-sm)' }}
            >
              создать
            </button>
          </form>
        </details>
      </section>
      </div>

      {/* Чат карточки — справа, как в Битриксе */}
      <section className="brutal-box p-3 lg:sticky lg:top-4">
        <h2 className="brutal-caps mb-2">чат карточки · {comments.length}</h2>
        {chatError && (
          <p className="text-sm" style={{ color: 'var(--color-overdue)' }}>
            Чат не загрузился: {chatError}
          </p>
        )}
        <ul className="flex max-h-[65vh] flex-col gap-2 overflow-y-auto">
          {comments.map((c) => (
            <li key={c.id} className="p-2" style={{ ...hair, background: 'var(--color-surface-alt)' }}>
              <p className="mb-1 flex flex-wrap gap-2 text-xs opacity-60">
                <strong>{personName.get(c.authorId) ?? `#${c.authorId}`}</strong>
                <time className="tabular">{c.created.slice(0, 16).replace('T', ' ')}</time>
              </p>
              <p className="text-sm whitespace-pre-wrap">{c.text}</p>
            </li>
          ))}
        </ul>
        {comments.length === 0 && !chatError && (
          <p className="brutal-caps py-2 opacity-50">сообщений пока нет</p>
        )}

        <form
          action={async (fd: FormData) => {
            'use server';
            await addStrategyCardComment(cardId, String(fd.get('text') ?? ''));
          }}
          className="mt-3 flex gap-2"
        >
          <input
            name="text"
            required
            placeholder="Написать в чат карточки…"
            className="min-w-0 flex-1 px-2 py-1.5 text-sm"
            style={{ ...thin, background: 'var(--color-surface-alt)' }}
          />
          <button
            className="brutal-press px-3 py-1.5 text-sm font-bold"
            style={{ ...thin, background: 'var(--color-meeting)', boxShadow: 'var(--shadow-sm)' }}
          >
            отправить
          </button>
        </form>
        <p className="mt-1 text-xs opacity-50">Сообщение попадёт в таймлайн карточки в Битриксе.</p>
      </section>
      </div>
    </div>
  );
}
