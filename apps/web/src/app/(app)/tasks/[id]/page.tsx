/**
 * Окно задачи «как в Битриксе»: слева — информация (статус-селект, сроки,
 * люди, описание, чек-лист, напоминания, заметки), справа — чат с
 * вложениями (фото/файлы уходят в Диск Битрикса).
 *
 * Чат гибридный: показ объединяет комментарии портала и нашу таблицу
 * comment — у свежесозданных задач коробка не отдаёт комментарии через
 * REST, пока нет форумного топика, локальная копия закрывает эту дыру.
 */

import type { ReactNode } from 'react';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { prisma } from '@planner/db';

import {
  cancelTaskReminder,
  planTaskForDay,
  remindAboutTask,
  reopenTask,
  saveNote,
  sendTaskComment,
  setTaskAccomplices,
  setTaskDeadline,
  setTaskResponsible,
  setTaskStatus,
} from '../../../../lib/actions.js';
import { taskChatData } from '../../../../lib/task-chat.js';
import { BackButton } from '../../../../components/BackButton.js';
import { CompleteTaskButton } from '../../../../components/CompleteTaskButton.js';
import { PersonPicker } from '../../../../components/PersonPicker.js';
import { requireRealUserId, requireUserId } from '../../../../lib/auth.js';
import { bitrixWeb } from '../../../../lib/bitrix-web.js';
import { fmtDayShort, fmtTime, shiftKey, todayKey } from '../../../../lib/msk.js';
import { opListTaskReminders } from '../../../../lib/planner-ops.js';

export const dynamic = 'force-dynamic';

const STATUS_LABEL: Record<number, string> = {
  1: 'новая', 2: 'ждёт выполнения', 3: 'в работе', 4: 'ждёт контроля', 5: 'завершена', 6: 'отложена', 7: 'отклонена',
};
/** Статусы, доступные в селекте (как в Битриксе). */
const STATUS_OPTIONS = [2, 3, 4, 5, 6];

const box = { border: 'var(--border-width-thin) solid var(--color-border)' } as const;
const hair = { border: 'var(--border-width-hair) solid var(--color-border)' } as const;

export default async function TaskPage({ params }: { params: Promise<{ id: string }> }) {
  const userId = await requireUserId();
  const realUserId = await requireRealUserId();
  const { id } = await params;
  const taskId = Number(id);
  if (!Number.isInteger(taskId)) notFound();

  const mirror = await prisma.taskMirror.findUnique({
    where: { bitrixId: taskId },
    include: { responsible: { select: { name: true, lastName: true } } },
  });
  if (!mirror) notFound();

  const [myReminders, notes, chat, people] = await Promise.all([
    opListTaskReminders(userId, taskId),
    prisma.note.findMany({
      where: { bitrixTaskId: taskId, archivedAt: null },
      orderBy: { updatedAt: 'desc' },
    }),
    // Слияние комментариев портала с локальной копией — общее ядро
    // с мобильным API (lib/task-chat.ts).
    taskChatData(taskId),
    prisma.bitrixUser.findMany({
      select: { bitrixId: true, name: true, lastName: true, workPosition: true, isActive: true },
    }),
  ]);
  const { messages, checklist, liveError } = chat;
  const personName = new Map(people.map((p) => [p.bitrixId, `${p.name} ${p.lastName}`]));
  const pickerPeople = people
    .filter((p) => p.isActive)
    .sort((a, b) => a.lastName.localeCompare(b.lastName, 'ru'))
    .map((p) => ({
      id: p.bitrixId,
      label: `${p.lastName} ${p.name}`,
      ...(p.workPosition ? { hint: p.workPosition } : {}),
    }));

  // Копии задачи у других («задача для нескольких сотрудников»).
  const dayStart = mirror.deadline ? new Date(mirror.deadline.toISOString().slice(0, 10)) : null;
  const siblings = await prisma.taskMirror.findMany({
    where: {
      deletedAt: null,
      bitrixId: { not: taskId },
      title: mirror.title,
      parentId: mirror.parentId,
      deadline: dayStart ? { gte: dayStart, lt: new Date(dayStart.getTime() + 86_400_000) } : null,
    },
    include: { responsible: { select: { name: true, lastName: true } } },
    orderBy: { bitrixId: 'asc' },
    take: 20,
  });

  const done = mirror.status === 5;
  const overdue = !done && mirror.deadline !== null && mirror.deadline < new Date();
  const today = todayKey();
  const deadlineDay = mirror.deadline ? mirror.deadline.toISOString().slice(0, 10) : '';

  const infoRow = (label: string, value: ReactNode) => (
    <div className="flex items-baseline gap-2 text-sm">
      <span className="brutal-caps w-32 shrink-0 opacity-50">{label}</span>
      <span className="min-w-0">{value}</span>
    </div>
  );

  return (
    <div className="max-w-6xl">
      <div className="mb-2 flex flex-wrap items-center gap-3">
        <BackButton fallback="/tasks" />
        <Link href="/tasks" className="brutal-caps opacity-60 hover:opacity-100">к задачам</Link>
        <span className="brutal-caps opacity-40">задача №{taskId}</span>
        <a
          href={`https://${process.env.BITRIX_PORTAL_DOMAIN ?? 'portal.example.com'}/company/personal/user/${mirror.responsibleId ?? 0}/tasks/task/view/${taskId}/`}
          target="_blank"
          className="brutal-caps ml-auto underline opacity-60 hover:opacity-100"
        >
          открыть в Битриксе ↗
        </a>
      </div>

      {/* Окно задачи */}
      <div className="brutal-box overflow-hidden">
        <div className="grid lg:grid-cols-[minmax(0,1fr)_26rem]">
          {/* ЛЕВАЯ ПАНЕЛЬ — информация */}
          <div className="flex min-w-0 flex-col gap-4 p-4" style={{ borderRight: 'var(--border-width-thin) solid var(--color-border)' }}>
            <div data-task-row className={`flex items-start gap-3 ${done ? 'task-done' : ''}`}>
              <span className="mt-1">
                <CompleteTaskButton taskId={taskId} done={done} />
              </span>
              <h1 className="task-title min-w-0 text-xl leading-tight font-bold" style={{ fontFamily: 'var(--font-display)' }}>
                {mirror.title}
              </h1>
            </div>

            {/* Статус и срок — редактируемые, как в Битриксе */}
            <div className="flex flex-col gap-2">
              {infoRow(
                'статус',
                <form
                  action={async (fd: FormData) => {
                    'use server';
                    await setTaskStatus(taskId, Number(fd.get('status')));
                  }}
                  className="flex items-center gap-1.5"
                >
                  <select name="status" defaultValue={String(mirror.status)} className="px-2 py-1 text-sm" style={box}>
                    {STATUS_OPTIONS.map((s) => (
                      <option key={s} value={s}>
                        {STATUS_LABEL[s]}
                      </option>
                    ))}
                    {!STATUS_OPTIONS.includes(mirror.status) && (
                      <option value={mirror.status}>{STATUS_LABEL[mirror.status] ?? mirror.status}</option>
                    )}
                  </select>
                  <button className="brutal-press px-2 py-1 text-xs font-bold" style={{ ...box, background: 'var(--color-surface)' }}>
                    ок
                  </button>
                </form>,
              )}
              {infoRow(
                'дедлайн',
                <form
                  action={async (fd: FormData) => {
                    'use server';
                    const d = String(fd.get('d') ?? '');
                    const t = String(fd.get('t') ?? '') || '18:00';
                    await setTaskDeadline(taskId, d ? `${d}T${t}:00+03:00` : null);
                  }}
                  className="flex flex-wrap items-center gap-1.5"
                >
                  <input type="date" name="d" defaultValue={deadlineDay} className="px-2 py-1 text-sm" style={box} />
                  <input
                    type="time"
                    name="t"
                    defaultValue={mirror.deadline ? fmtTime(mirror.deadline) : '18:00'}
                    className="px-2 py-1 text-sm"
                    style={box}
                  />
                  <button className="brutal-press px-2 py-1 text-xs font-bold" style={{ ...box, background: 'var(--color-surface)' }}>
                    ок
                  </button>
                  {overdue && (
                    <span className="text-xs font-bold" style={{ color: 'var(--color-overdue)' }}>
                      просрочена
                    </span>
                  )}
                </form>,
              )}
              {infoRow(
                'ответственный',
                <form
                  action={async (fd: FormData) => {
                    'use server';
                    await setTaskResponsible(taskId, Number(fd.get('responsible')));
                  }}
                  className="flex flex-wrap items-center gap-1.5"
                >
                  <PersonPicker
                    key={`r-${mirror.responsibleId ?? 0}`}
                    people={pickerPeople}
                    name="responsible"
                    defaultIds={mirror.responsibleId ? [mirror.responsibleId] : []}
                  />
                  <button className="brutal-press px-2 py-1 text-xs font-bold" style={{ ...box, background: 'var(--color-surface)' }}>
                    ок
                  </button>
                </form>,
              )}
              {infoRow(
                'соисполнители',
                <form
                  action={async (fd: FormData) => {
                    'use server';
                    await setTaskAccomplices(taskId, fd.getAll('accomplices').map(Number));
                  }}
                  className="flex flex-wrap items-center gap-1.5"
                >
                  <PersonPicker
                    key={`a-${mirror.accompliceIds.join(',')}`}
                    people={pickerPeople}
                    name="accomplices"
                    defaultIds={mirror.accompliceIds}
                    multi
                  />
                  <button className="brutal-press px-2 py-1 text-xs font-bold" style={{ ...box, background: 'var(--color-surface)' }}>
                    ок
                  </button>
                </form>,
              )}
              {mirror.createdById &&
                infoRow('постановщик', personName.get(mirror.createdById) ?? `#${mirror.createdById}`)}
              {mirror.auditorIds.length > 0 &&
                infoRow(
                  'наблюдатели',
                  mirror.auditorIds.map((a) => personName.get(a) ?? `#${a}`).join(', '),
                )}
            </div>

            {/* Копии задачи у других людей */}
            {siblings.length > 0 && (
              <div className="p-2.5" style={{ ...hair, background: 'var(--color-surface-alt)' }}>
                <p className="brutal-caps mb-1">поставлена нескольким · {siblings.length + 1}</p>
                <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
                  {siblings.map((s) => (
                    <li key={s.bitrixId}>
                      <Link href={`/tasks/${s.bitrixId}`} className="hover:underline">
                        {s.responsible ? `${s.responsible.name} ${s.responsible.lastName}` : `#${s.bitrixId}`}
                      </Link>
                      {s.status === 5 && <span style={{ color: 'var(--color-done)' }}> ✓</span>}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* План на день */}
            <div className="flex flex-wrap gap-2">
              {[{ k: today, label: 'в план на сегодня' }, { k: shiftKey(today, 1), label: 'на завтра' }].map(({ k, label }) => (
                <form key={k} action={async () => { 'use server'; await planTaskForDay(taskId, k); }}>
                  <button className="brutal-press px-2.5 py-1 text-sm font-semibold" style={{ ...box, background: 'var(--color-task)', boxShadow: 'var(--shadow-sm)' }}>
                    {label}
                  </button>
                </form>
              ))}
              {done && (
                <form action={async () => { 'use server'; await reopenTask(taskId); }}>
                  <button className="brutal-press px-2.5 py-1 text-sm font-semibold" style={{ ...box, background: 'var(--color-surface)', boxShadow: 'var(--shadow-sm)' }}>
                    ↩ вернуть в работу
                  </button>
                </form>
              )}
            </div>

            {mirror.description && (
              <section>
                <h2 className="brutal-caps mb-1 opacity-50">описание</h2>
                <div className="p-3 text-sm whitespace-pre-wrap" style={{ ...hair, background: 'var(--color-surface-alt)' }}>
                  {mirror.description}
                </div>
              </section>
            )}

            {checklist.length > 0 && (
              <section>
                <h2 className="brutal-caps mb-1 opacity-50">чек-лист</h2>
                <ul className="flex flex-col gap-1 text-sm">
                  {checklist.map((c) => (
                    <li key={c.ID ?? c.TITLE} className="flex items-center gap-2">
                      <span
                        className="inline-flex h-4 w-4 items-center justify-center text-[10px] font-bold"
                        style={{ ...box, background: c.IS_COMPLETE === 'Y' ? 'var(--color-done)' : 'var(--color-surface)' }}
                      >
                        {c.IS_COMPLETE === 'Y' ? '✓' : ''}
                      </span>
                      <span className={c.IS_COMPLETE === 'Y' ? 'line-through opacity-50' : ''}>{c.TITLE}</span>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {/* Личное напоминание */}
            <section>
              <h2 className="brutal-caps mb-1 opacity-50">⏰ напомнить мне</h2>
              {myReminders.length > 0 && (
                <ul className="mb-2 flex flex-col gap-1 text-sm">
                  {myReminders.map((r) => (
                    <li key={r.id} className="flex items-center gap-2">
                      <time className="tabular font-bold">
                        {fmtDayShort(r.fireAt.toISOString().slice(0, 10))} {fmtTime(r.fireAt)}
                      </time>
                      <span className="opacity-60">— придёт от бота</span>
                      <form className="ml-auto" action={async () => { 'use server'; await cancelTaskReminder(r.id, taskId); }}>
                        <button aria-label="Отменить напоминание" className="brutal-press px-1.5 text-xs font-bold" style={{ ...box, background: 'var(--color-surface)' }}>
                          ✕
                        </button>
                      </form>
                    </li>
                  ))}
                </ul>
              )}
              <form
                action={async (fd: FormData) => {
                  'use server';
                  await remindAboutTask(taskId, String(fd.get('d') ?? ''), String(fd.get('t') ?? ''));
                }}
                className="flex flex-wrap items-center gap-2"
              >
                <input type="date" name="d" required defaultValue={today} className="input-brutal" />
                <input type="time" name="t" required defaultValue="09:00" className="input-brutal" />
                <button className="brutal-press btn-brutal px-3 py-1 text-sm" style={{ background: 'var(--color-meeting)' }}>
                  напомнить
                </button>
              </form>
            </section>

            {/* Локальные заметки планнера */}
            <section>
              <h2 className="brutal-caps mb-1 opacity-50">заметки планнера · {notes.length}</h2>
              <ul className="mb-2 flex flex-col gap-2">
                {notes.map((n) => (
                  <li key={n.id} className="text-sm">
                    <Link href={`/notes/${n.id}`} className="font-semibold hover:underline">{n.title}</Link>
                    {n.bodyMarkdown && <p className="line-clamp-2 opacity-70">{n.bodyMarkdown}</p>}
                  </li>
                ))}
              </ul>
              <form
                action={async (fd: FormData) => {
                  'use server';
                  const text = String(fd.get('text') ?? '').trim();
                  if (!text) return;
                  await saveNote(null, text.slice(0, 60), text, taskId);
                }}
                className="flex gap-2"
              >
                <input
                  name="text"
                  required
                  placeholder="Быстрая заметка (видна только в планнере)"
                  className="min-w-0 flex-1 px-2 py-1.5 text-sm"
                  style={{ ...box, background: 'var(--color-surface-alt)' }}
                />
                <button className="brutal-press px-3 text-sm font-bold" style={{ ...box, background: 'var(--color-ritual)', boxShadow: 'var(--shadow-sm)' }}>
                  ок
                </button>
              </form>
            </section>
          </div>

          {/* ПРАВАЯ ПАНЕЛЬ — чат задачи */}
          <div className="flex min-w-0 flex-col" style={{ background: 'var(--color-surface-alt)' }}>
            <h2 className="brutal-caps px-4 pt-3 pb-2" style={{ borderBottom: 'var(--border-width-hair) solid var(--color-border)' }}>
              💬 чат задачи · {messages.length}
            </h2>
            {liveError && (
              <p className="px-4 pt-2 text-xs" style={{ color: 'var(--color-overdue)' }}>
                Портал недоступен: {liveError} — показаны сообщения планнера.
              </p>
            )}

            <ul className="flex max-h-[70vh] min-h-48 flex-1 flex-col gap-2.5 overflow-y-auto p-4 lg:max-h-none">
              {messages.map((m) => {
                const mine = m.authorId === realUserId;
                return (
                <li
                  key={m.key}
                  className={`max-w-[92%] p-2 text-sm ${mine ? 'self-end' : 'self-start'}`}
                  style={{
                    ...hair,
                    background: mine ? 'var(--color-task)' : 'var(--color-surface)',
                    boxShadow: 'var(--shadow-sm)',
                  }}
                >
                  <p className="mb-0.5 flex items-baseline gap-2 text-xs opacity-60">
                    <strong>{m.authorName}</strong>
                    {m.at && (
                      <time className="tabular">
                        {fmtDayShort(m.at.slice(0, 10))} {fmtTime(new Date(m.at))}
                      </time>
                    )}
                  </p>
                  {m.text && <p className="whitespace-pre-wrap">{m.text}</p>}
                  {m.attachments.length > 0 && (
                    <div className="mt-1.5 flex flex-wrap gap-2">
                      {m.attachments.map((a) =>
                        a.contentType.startsWith('image/') ? (
                          <a key={a.diskId} href={`/api/bitrix/file/${a.diskId}`} target="_blank">
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img
                              src={`/api/bitrix/file/${a.diskId}`}
                              alt={a.name}
                              className="max-h-44 w-auto"
                              style={hair}
                            />
                          </a>
                        ) : (
                          <a
                            key={a.diskId}
                            href={`/api/bitrix/file/${a.diskId}`}
                            target="_blank"
                            className="flex items-center gap-1 px-1.5 py-0.5 text-xs font-semibold underline"
                            style={{ ...hair, background: 'var(--color-surface-alt)' }}
                          >
                            📎 {a.name}
                            <span className="opacity-50">({Math.max(1, Math.round(a.size / 1024))} КБ)</span>
                          </a>
                        ),
                      )}
                    </div>
                  )}
                </li>
                );
              })}
              {messages.length === 0 && <li className="text-sm opacity-50">Сообщений пока нет — начните обсуждение.</li>}
            </ul>

            {/* Отправка: текст + файлы/фото */}
            <form
              action={sendTaskComment.bind(null, taskId)}
              className="flex flex-col gap-2 p-3"
              style={{ borderTop: 'var(--border-width-thin) solid var(--color-border)', background: 'var(--color-surface)' }}
            >
              <textarea
                name="text"
                rows={2}
                placeholder="Сообщение в чат задачи…"
                className="w-full resize-y px-2 py-1.5 text-sm"
                style={{ ...box, background: 'var(--color-surface-alt)' }}
              />
              <div className="flex items-center gap-2">
                <input
                  type="file"
                  name="files"
                  multiple
                  accept="image/*,.pdf,.doc,.docx,.xls,.xlsx,.zip,.txt"
                  className="min-w-0 flex-1 text-xs"
                />
                <button className="brutal-press shrink-0 px-4 py-1.5 text-sm font-bold" style={{ ...box, background: 'var(--color-meeting)', boxShadow: 'var(--shadow-sm)' }}>
                  отправить
                </button>
              </div>
              <p className="text-[10px] opacity-50">
                Сообщение уйдёт в комментарии задачи в Битриксе, файлы — в раздел «Файлы» её карточки.
              </p>
            </form>
          </div>
        </div>
      </div>
    </div>
  );
}
