'use client';

/**
 * Мобильное окно задачи: инфо-шапка (статус-селект, срок, люди, описание)
 * + чат-мессенджер с вложениями. Картинки тянутся fetch'ем с Bearer и
 * показываются через objectURL — <img src> не умеет слать заголовки.
 */

import { useCallback, useEffect, useRef, useState } from 'react';

import { MPersonPicker, type MPerson } from './MPersonPicker.js';
import { Caps, Icons, Spinner, hair, line, type Api } from './ui.js';

interface Attachment { diskId: number; name: string; size: number; contentType: string }
interface Msg { key: string; authorId: number | null; authorName: string; at: string | null; text: string; attachments: Attachment[] }
interface TaskData {
  me: number;
  task: {
    id: number; title: string; description: string | null; status: number; statusLabel: string;
    done: boolean; deadline: string | null; deadlineTime: string | null; overdue: boolean;
    responsible: string | null; responsibleId: number | null; creator: string | null;
    accomplices: string[]; accompliceIds: number[];
  };
  chat: { liveError: string | null; messages: Msg[]; checklist: Array<{ title: string; done: boolean }> };
}

const STATUS_OPTIONS: Array<[number, string]> = [
  [2, 'ждёт выполнения'], [3, 'в работе'], [4, 'ждёт контроля'], [5, 'завершена'], [6, 'отложена'],
];

function todayStr(): string {
  return new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 10); // МСК
}
function tomorrowStr(): string {
  return new Date(Date.now() + 27 * 3600_000).toISOString().slice(0, 10);
}

function AttachmentView({ a, api }: { a: Attachment; api: Api }) {
  const [url, setUrl] = useState<string | null>(null);
  const isImage = a.contentType.startsWith('image/');

  useEffect(() => {
    let revoke: string | null = null;
    if (isImage) {
      void api(`/api/bitrix/file/${a.diskId}`).then(async (r) => {
        if (!r.ok) return;
        revoke = URL.createObjectURL(await r.blob());
        setUrl(revoke);
      });
    }
    return () => {
      if (revoke) URL.revokeObjectURL(revoke);
    };
  }, [a.diskId, isImage, api]);

  const download = async () => {
    const r = await api(`/api/bitrix/file/${a.diskId}`);
    if (!r.ok) return;
    const u = URL.createObjectURL(await r.blob());
    const el = document.createElement('a');
    el.href = u;
    el.download = a.name;
    el.click();
    setTimeout(() => URL.revokeObjectURL(u), 10_000);
  };

  if (isImage) {
    return url ? (
      <img src={url} alt={a.name} style={{ maxWidth: '100%', maxHeight: 190, border: '1px solid var(--color-border)', display: 'block' }} onClick={() => void download()} />
    ) : (
      <span style={{ fontSize: 11, color: 'var(--color-ink-muted)' }}>загружаем {a.name}…</span>
    );
  }
  return (
    <button type="button" onClick={() => void download()} style={{ display: 'flex', alignItems: 'center', gap: 5, ...hair, background: 'var(--color-surface-alt)', fontSize: 11, fontWeight: 600, padding: '4px 8px', fontFamily: 'inherit', textDecoration: 'underline' }}>
      {Icons.clip(13)} {a.name} <span style={{ opacity: 0.5 }}>({Math.max(1, Math.round(a.size / 1024))} КБ)</span>
    </button>
  );
}

export function MTask({ api, id, back }: { api: Api; id: number; back: () => void }) {
  const [data, setData] = useState<TaskData | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [fileCount, setFileCount] = useState(0);
  const [people, setPeople] = useState<MPerson[] | null>(null);
  const [resp, setResp] = useState<number[]>([]);
  const [acc, setAcc] = useState<number[]>([]);
  const [reminded, setReminded] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    void api('/api/m/people').then(async (r) => {
      if (r.ok) setPeople(((await r.json()) as { people: MPerson[] }).people);
    });
  }, [api]);

  const load = useCallback(async () => {
    try {
      const r = await api(`/api/m/task/${id}`);
      if (!r.ok) throw new Error(`код ${r.status}`);
      const d = (await r.json()) as TaskData;
      setData(d);
      setResp(d.task.responsibleId ? [d.task.responsibleId] : []);
      setAcc(d.task.accompliceIds);
      setErr(null);
    } catch (e) {
      setErr(`Не загрузилось: ${(e as Error).message}`);
    }
  }, [api, id]);
  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: 'end' });
  }, [data?.chat.messages.length]);

  const op = async (body: Record<string, unknown>) => {
    await api('/api/m/op', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    await load();
  };

  const send = async (form: HTMLFormElement) => {
    const fd = new FormData(form);
    const text = String(fd.get('text') ?? '').trim();
    const files = fileRef.current?.files;
    if (!text && (!files || files.length === 0)) return;
    setSending(true);
    try {
      const body = new FormData();
      body.set('text', text);
      if (files) for (const f of Array.from(files)) body.append('files', f);
      const r = await api(`/api/m/task/${id}/chat`, { method: 'POST', body });
      if (r.ok) {
        form.reset();
        setFileCount(0);
        await load();
      }
    } finally {
      setSending(false);
    }
  };

  if (err) return (
    <div style={{ padding: 20 }}>
      <button type="button" onClick={back} style={{ ...line, background: 'var(--color-surface)', padding: '6px 12px', fontWeight: 700, fontFamily: 'inherit', marginBottom: 10 }}>← назад</button>
      <p style={{ color: 'var(--color-overdue)', fontSize: 13 }}>{err}</p>
    </div>
  );
  if (!data) return <Spinner text="Открываем задачу…" />;
  const { task, chat } = data;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0 }}>
      {/* Шапка */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '12px 14px 9px 14px', background: 'var(--color-surface)', borderBottom: '2px solid var(--color-border)' }}>
        <button type="button" aria-label="Назад" onClick={back} style={{ ...line, width: 30, height: 30, background: 'var(--color-surface-alt)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
          {Icons.back()}
        </button>
        <span style={{ fontSize: 13, fontWeight: 700, flex: 1, minWidth: 0, lineHeight: 1.25 }}>{task.title}</span>
        <span style={{ fontSize: 10, color: 'var(--color-ink-muted)', flexShrink: 0 }}>№{task.id}</span>
      </div>

      {/* Инфо */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 7, padding: '9px 14px', background: 'var(--color-surface)', borderBottom: '1px solid var(--color-grid-line)' }}>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
          <select
            value={task.status}
            onChange={(e) => void op({ op: 'setStatus', taskId: task.id, status: Number(e.target.value) })}
            style={{ fontSize: 11, fontWeight: 700, border: '2px solid var(--color-border)', background: 'var(--color-meeting)', padding: '4px 6px', fontFamily: 'inherit' }}
          >
            {STATUS_OPTIONS.map(([v, l]) => (
              <option key={v} value={v}>{l}</option>
            ))}
            {!STATUS_OPTIONS.some(([v]) => v === task.status) && <option value={task.status}>{task.statusLabel}</option>}
          </select>
          {task.deadline && (
            <span style={{ fontSize: 11, fontWeight: 600, border: '1px solid var(--color-border)', background: 'var(--color-surface)', padding: '5px 8px', color: task.overdue ? 'var(--color-overdue)' : 'var(--color-ink)' }}>
              {new Date(task.deadline).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' })} {task.deadlineTime}
              {task.overdue && ' · просрочена'}
            </span>
          )}
          {task.responsible && (
            <span style={{ fontSize: 11, fontWeight: 600, border: '1px solid var(--color-border)', background: 'var(--color-surface)', padding: '5px 8px' }}>
              {task.responsible}
              {task.accomplices.length > 0 && ` +${task.accomplices.length}`}
            </span>
          )}
        </div>
        {task.description && (
          <details>
            <summary style={{ fontSize: 11, fontWeight: 700, color: 'var(--color-ink-muted)', cursor: 'pointer' }}>описание</summary>
            <p style={{ margin: '5px 0 0 0', fontSize: 12, lineHeight: 1.45, whiteSpace: 'pre-wrap', color: 'var(--color-ink)' }}>{task.description}</p>
          </details>
        )}
        <details>
          <summary style={{ fontSize: 11, fontWeight: 700, color: 'var(--color-ink-muted)', cursor: 'pointer' }}>изменить: срок · люди · план · напоминание</summary>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 9, marginTop: 8 }}>
            <Caps>дедлайн</Caps>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const fd = new FormData(e.currentTarget);
                const d = String(fd.get('d') ?? '');
                const t = String(fd.get('t') ?? '') || '18:00';
                void op({ op: 'setDeadline', taskId: task.id, deadline: d ? `${d}T${t}:00+03:00` : null });
              }}
              style={{ display: 'flex', gap: 6 }}
            >
              <input type="date" name="d" defaultValue={task.deadline ? task.deadline.slice(0, 10) : ''} style={{ ...hair, flex: 1, minWidth: 0, background: 'var(--color-surface-alt)', padding: '7px 8px', fontSize: 12, fontFamily: 'inherit' }} />
              <input type="time" name="t" defaultValue={task.deadlineTime ?? '18:00'} style={{ ...hair, width: 90, background: 'var(--color-surface-alt)', padding: '7px 8px', fontSize: 12, fontFamily: 'inherit' }} />
              <button type="submit" style={{ ...hair, background: 'var(--color-surface-alt)', fontWeight: 700, fontSize: 12, padding: '5px 10px', fontFamily: 'inherit' }}>ок</button>
            </form>

            <Caps>ответственный</Caps>
            {people ? (
              <MPersonPicker people={people} selected={resp} onChange={(ids) => {
                setResp(ids);
                if (ids[0]) void op({ op: 'setResponsible', taskId: task.id, responsibleId: ids[0] });
              }} />
            ) : (
              <Spinner text="Загружаем людей…" />
            )}

            <Caps>соисполнители</Caps>
            {people && (
              <>
                <MPersonPicker people={people} selected={acc} onChange={setAcc} multi />
                <button type="button" onClick={() => void op({ op: 'setAccomplices', taskId: task.id, ids: acc })} style={{ alignSelf: 'flex-start', ...hair, background: 'var(--color-surface-alt)', fontWeight: 700, fontSize: 12, padding: '6px 12px', fontFamily: 'inherit' }}>
                  сохранить соисполнителей
                </button>
              </>
            )}

            <Caps>в личный план</Caps>
            <div style={{ display: 'flex', gap: 6 }}>
              <button type="button" onClick={() => void op({ op: 'planTask', taskId: task.id, day: todayStr() })} style={{ ...hair, background: 'var(--color-task)', fontWeight: 700, fontSize: 12, padding: '7px 11px', fontFamily: 'inherit' }}>на сегодня</button>
              <button type="button" onClick={() => void op({ op: 'planTask', taskId: task.id, day: tomorrowStr() })} style={{ ...hair, background: 'var(--color-task)', fontWeight: 700, fontSize: 12, padding: '7px 11px', fontFamily: 'inherit' }}>на завтра</button>
            </div>

            <Caps>напомнить мне</Caps>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const fd = new FormData(e.currentTarget);
                void op({ op: 'remind', taskId: task.id, day: String(fd.get('d') ?? ''), time: String(fd.get('t') ?? '') });
                setReminded(true);
              }}
              style={{ display: 'flex', gap: 6, alignItems: 'center' }}
            >
              <input type="date" name="d" required defaultValue={todayStr()} style={{ ...hair, flex: 1, minWidth: 0, background: 'var(--color-surface-alt)', padding: '7px 8px', fontSize: 12, fontFamily: 'inherit' }} />
              <input type="time" name="t" required defaultValue="09:00" style={{ ...hair, width: 90, background: 'var(--color-surface-alt)', padding: '7px 8px', fontSize: 12, fontFamily: 'inherit' }} />
              <button type="submit" style={{ ...hair, background: 'var(--color-meeting)', fontWeight: 700, fontSize: 12, padding: '5px 10px', fontFamily: 'inherit' }}>{reminded ? '✓' : 'ок'}</button>
            </form>
          </div>
        </details>
        {chat.checklist.length > 0 && (
          <details>
            <summary style={{ fontSize: 11, fontWeight: 700, color: 'var(--color-ink-muted)', cursor: 'pointer' }}>чек-лист · {chat.checklist.filter((c) => c.done).length}/{chat.checklist.length}</summary>
            <ul style={{ margin: '5px 0 0 0', padding: 0, listStyle: 'none', display: 'flex', flexDirection: 'column', gap: 3 }}>
              {chat.checklist.map((c, i) => (
                <li key={i} style={{ fontSize: 12, ...(c.done ? { textDecoration: 'line-through', opacity: 0.5 } : {}) }}>
                  {c.done ? '✓' : '○'} {c.title}
                </li>
              ))}
            </ul>
          </details>
        )}
      </div>

      {/* Чат */}
      <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 10, padding: '12px 14px' }}>
        {chat.liveError && (
          <p style={{ margin: 0, fontSize: 11, color: 'var(--color-overdue)' }}>Портал недоступен — показаны сообщения планнера.</p>
        )}
        {chat.messages.map((m) => {
          const mine = m.authorId === data.me;
          return (
            <div key={m.key} style={{ alignSelf: mine ? 'flex-end' : 'flex-start', maxWidth: '86%', background: mine ? 'var(--color-task)' : 'var(--color-surface)', border: '1px solid var(--color-border)', boxShadow: '2px 2px 0 var(--color-border)', padding: '8px 10px' }}>
              <p style={{ margin: '0 0 3px 0', fontSize: 10, fontWeight: 700, color: 'var(--color-ink-muted)' }}>
                {mine ? 'Вы' : m.authorName}
                {m.at && ` · ${new Date(m.at).toLocaleString('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}`}
              </p>
              {m.text && <p style={{ margin: 0, fontSize: 13, lineHeight: 1.35, whiteSpace: 'pre-wrap' }}>{m.text}</p>}
              {m.attachments.length > 0 && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: m.text ? 6 : 0 }}>
                  {m.attachments.map((a) => (
                    <AttachmentView key={a.diskId} a={a} api={api} />
                  ))}
                </div>
              )}
            </div>
          );
        })}
        {chat.messages.length === 0 && (
          <p style={{ margin: 0, fontSize: 12, color: 'var(--color-ink-muted)' }}>Сообщений пока нет — начните обсуждение.</p>
        )}
        <div ref={bottomRef} />
      </div>

      {/* Отправка */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void send(e.currentTarget);
        }}
        style={{ flexShrink: 0, display: 'flex', alignItems: 'center', gap: 8, padding: '10px 14px', borderTop: '2px solid var(--color-border)', background: 'var(--color-surface)' }}
      >
        <input
          ref={fileRef}
          type="file"
          name="files"
          multiple
          accept="image/*,.pdf,.doc,.docx,.xls,.xlsx,.zip,.txt"
          style={{ display: 'none' }}
          onChange={(e) => setFileCount(e.target.files?.length ?? 0)}
        />
        <button type="button" aria-label="Прикрепить файл или фото" onClick={() => fileRef.current?.click()} style={{ ...line, width: 38, height: 38, background: fileCount > 0 ? 'var(--color-task)' : 'var(--color-surface-alt)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, position: 'relative' }}>
          {Icons.clip()}
          {fileCount > 0 && (
            <span style={{ position: 'absolute', top: -7, right: -7, fontSize: 9, fontWeight: 700, background: 'var(--color-meeting)', border: '1px solid var(--color-border)', padding: '0 4px' }}>{fileCount}</span>
          )}
        </button>
        <input name="text" placeholder="Сообщение…" autoComplete="off" style={{ flex: 1, minWidth: 0, height: 38, ...line, background: 'var(--color-surface-alt)', padding: '0 10px', fontSize: 13, fontFamily: 'inherit', outline: 'none' }} />
        <button type="submit" disabled={sending} aria-label="Отправить" style={{ ...line, width: 44, height: 38, background: 'var(--color-meeting)', boxShadow: '2px 2px 0 var(--color-border)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, opacity: sending ? 0.5 : 1 }}>
          {Icons.send()}
        </button>
      </form>
    </div>
  );
}
