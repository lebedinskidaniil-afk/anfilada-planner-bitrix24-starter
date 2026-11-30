'use client';

/** Мобильные «Задачи»: список | календарь дедлайнов, поиск, фильтры,
 * создание задачи с выбором людей (умный поиск) и привязкой к СО. */

import { useCallback, useEffect, useState } from 'react';

import { Dot, MMonthGrid, type MonthMeta } from './MMonthGrid.js';
import { MPersonPicker, type MPerson } from './MPersonPicker.js';
import { dayLabel } from './MToday.js';
import { Caps, CheckBtn, Icons, Spinner, hair, line, type Api } from './ui.js';

interface TaskRow { id: number; title: string; done: boolean; copies: number; deadline: string | null; overdue: boolean; who: string }
interface TasksData { rows: TaskRow[]; counters: { do: number; wait: number; watch: number; overdue: number } }

const FILTERS: Array<{ id: string; label: string }> = [
  { id: 'mine', label: 'мои' },
  { id: 'today', label: 'сегодня' },
  { id: 'overdue', label: 'просрочено' },
  { id: 'wait', label: 'поручил' },
  { id: 'watch', label: 'наблюдаю' },
  { id: 'all', label: 'все' },
];
const CAL_FILTERS = new Set(['mine', 'wait', 'watch', 'all']);

function fmtD(iso: string): string {
  return new Date(iso).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' });
}

function TaskLine({ t, onToggle, onOpen }: { t: { id: number; title: string; done: boolean; copies: number; overdue: boolean; who?: string; time?: string; deadline?: string | null }; onToggle: () => void; onOpen: () => void }) {
  return (
    <div style={{ display: 'flex', alignItems: 'flex-start', gap: 9, background: 'var(--color-surface)', ...hair, borderLeft: `5px solid ${t.done ? 'var(--color-done)' : t.overdue ? 'var(--color-overdue)' : 'var(--color-task)'}`, padding: '9px 10px', ...(t.done ? { opacity: 0.55 } : {}) }}>
      <span style={{ marginTop: 1 }}>
        <CheckBtn done={t.done} size={20} onClick={onToggle} />
      </span>
      <button type="button" onClick={onOpen} style={{ flex: 1, minWidth: 0, border: 0, background: 'transparent', textAlign: 'left', fontFamily: 'inherit', padding: 0 }}>
        <span style={{ display: 'block', fontSize: 13, fontWeight: 600, lineHeight: 1.3, ...(t.done ? { textDecoration: 'line-through' } : {}) }}>{t.title}</span>
        <span style={{ display: 'block', fontSize: 11, color: 'var(--color-ink-muted)', marginTop: 2 }}>
          {t.who}
          {t.deadline && (
            <>
              {t.who ? ' · ' : ''}
              <span style={t.overdue ? { color: 'var(--color-overdue)', fontWeight: 700 } : undefined}>{fmtD(t.deadline)}</span>
            </>
          )}
          {t.time && <span style={t.overdue ? { color: 'var(--color-overdue)', fontWeight: 700 } : undefined}> {t.time}</span>}
        </span>
      </button>
      {t.copies > 1 && (
        <span style={{ fontSize: 10, fontWeight: 700, background: 'var(--color-task)', border: '1px solid var(--color-border)', padding: '1px 5px', flexShrink: 0 }}>×{t.copies}</span>
      )}
    </div>
  );
}

/* ------------------------- Календарь дедлайнов ------------------------- */

interface TasksCalData extends MonthMeta {
  days: Record<string, { total: number; overdue: boolean; rows: Array<{ id: number; title: string; done: boolean; copies: number; time: string; overdue: boolean; who: string }> }>;
}

function TasksCalendar({ api, filter, openTask, toggle }: { api: Api; filter: string; openTask: (id: number) => void; toggle: (id: number, done: boolean) => Promise<void> }) {
  const [meta, setMeta] = useState<TasksCalData | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const f = CAL_FILTERS.has(filter) ? filter : 'mine';
  const load = useCallback(
    async (ym?: string) => {
      try {
        const r = await api(`/api/m/tasks-calendar?f=${f}${ym ? `&ym=${ym}` : ''}`);
        if (!r.ok) throw new Error(`код ${r.status}`);
        const d = (await r.json()) as TasksCalData;
        setMeta(d);
        setErr(null);
        setSelected((cur) => (cur && cur.startsWith(d.ym) ? cur : d.today.startsWith(d.ym) ? d.today : null));
      } catch (e) {
        setErr(`Не загрузилось: ${(e as Error).message}`);
      }
    },
    [api, f],
  );
  useEffect(() => {
    void load();
  }, [load]);

  if (err) return <p style={{ padding: 8, color: 'var(--color-overdue)', fontSize: 13 }}>{err}</p>;
  if (!meta) return <Spinner text="Загружаем календарь…" />;
  const sel = selected ? meta.days[selected] : null;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <MMonthGrid
        meta={meta}
        selected={selected}
        onSelect={setSelected}
        onYm={(ym) => void load(ym)}
        dots={(k) => {
          const d = meta.days[k];
          if (!d) return null;
          return (
            <>
              <Dot color={d.overdue ? 'var(--color-overdue)' : 'var(--color-task)'} />
              {d.total > 2 && <Dot color={d.overdue ? 'var(--color-overdue)' : 'var(--color-task)'} />}
            </>
          );
        }}
      />
      <Caps>точка — дедлайны задач в этот день (красная — есть просрочка)</Caps>
      {selected && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, ...hair, background: 'var(--color-surface-alt)', padding: 12 }}>
          <Caps style={{ color: 'var(--color-ink)' }}>
            {dayLabel(selected)} · задач: {sel?.total ?? 0}
          </Caps>
          {sel?.rows.map((t) => (
            <TaskLine key={t.id} t={t} onToggle={() => void toggle(t.id, t.done).then(() => load(meta.ym))} onOpen={() => openTask(t.id)} />
          ))}
          {!sel && <p style={{ margin: 0, fontSize: 12, color: 'var(--color-ink-muted)' }}>дедлайнов нет</p>}
        </div>
      )}
    </div>
  );
}

/* ------------------------- Создание задачи ------------------------- */

function CreateSheet({ api, onClose, onCreated }: { api: Api; onClose: () => void; onCreated: (id: number) => void }) {
  const [people, setPeople] = useState<MPerson[] | null>(null);
  const [me, setMe] = useState<number>(0);
  const [responsible, setResponsible] = useState<number[]>([]);
  const [accomplices, setAccomplices] = useState<number[]>([]);
  const [cards, setCards] = useState<Array<{ id: number; title: string }> | null>(null);
  const [cardId, setCardId] = useState<number>(0);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    void api('/api/m/people').then(async (r) => {
      if (!r.ok) return;
      const d = (await r.json()) as { me: number; people: MPerson[] };
      setPeople(d.people);
      setMe(d.me);
      setResponsible([d.me]);
    });
    void api('/api/m/strategy').then(async (r) => {
      if (!r.ok) return setCards([]);
      const d = (await r.json()) as { columns: Array<{ closed: boolean; cards: Array<{ id: number; title: string }> }> };
      setCards(d.columns.filter((c) => !c.closed).flatMap((c) => c.cards));
    });
  }, [api]);

  const submit = async (form: HTMLFormElement) => {
    const fd = new FormData(form);
    const title = String(fd.get('title') ?? '').trim();
    if (!title || busy) return;
    setBusy(true);
    setErr(null);
    try {
      const r = await api('/api/m/task-create', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          title,
          description: String(fd.get('descr') ?? '').trim() || undefined,
          responsibleId: responsible[0] ?? me,
          accompliceIds: accomplices,
          day: String(fd.get('day') ?? '') || undefined,
          time: String(fd.get('time') ?? '') || undefined,
          ...(cardId ? { strategicId: cardId } : {}),
        }),
      });
      if (!r.ok) {
        setErr(`Не создалось (код ${r.status})`);
        return;
      }
      const d = (await r.json()) as { taskId: number };
      onCreated(d.taskId);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{ position: 'fixed', inset: 0, zIndex: 40, background: 'rgba(10,10,10,0.45)', display: 'flex', alignItems: 'flex-end', justifyContent: 'center' }} onClick={onClose}>
      <form
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          void submit(e.currentTarget);
        }}
        style={{ width: '100%', maxWidth: 560, maxHeight: '88dvh', overflowY: 'auto', background: 'var(--color-bg)', borderTop: '3px solid var(--color-border)', padding: '14px 14px 18px 14px', display: 'flex', flexDirection: 'column', gap: 10 }}
      >
        <div style={{ display: 'flex', alignItems: 'center' }}>
          <Caps style={{ color: 'var(--color-ink)' }}>новая задача</Caps>
          <button type="button" onClick={onClose} aria-label="Закрыть" style={{ marginLeft: 'auto', ...hair, background: 'var(--color-surface)', fontWeight: 700, padding: '4px 10px', fontFamily: 'inherit' }}>✕</button>
        </div>
        <input name="title" required autoFocus placeholder="Что сделать" style={{ ...line, background: 'var(--color-surface)', padding: '10px 11px', fontSize: 14, fontFamily: 'inherit', outline: 'none' }} />
        <textarea name="descr" rows={2} placeholder="Описание (не обязательно)" style={{ ...hair, background: 'var(--color-surface)', padding: '9px 10px', fontSize: 13, fontFamily: 'inherit', outline: 'none', resize: 'vertical' }} />

        <Caps>ответственный</Caps>
        {people ? <MPersonPicker people={people} selected={responsible} onChange={setResponsible} /> : <Spinner text="Загружаем людей…" />}

        <Caps>соисполнители</Caps>
        {people && <MPersonPicker people={people} selected={accomplices} onChange={setAccomplices} multi />}

        <Caps>дедлайн</Caps>
        <div style={{ display: 'flex', gap: 8 }}>
          <input type="date" name="day" style={{ ...hair, flex: 1, minWidth: 0, background: 'var(--color-surface)', padding: '8px 9px', fontSize: 13, fontFamily: 'inherit' }} />
          <input type="time" name="time" defaultValue="18:00" style={{ ...hair, width: 100, background: 'var(--color-surface)', padding: '8px 9px', fontSize: 13, fontFamily: 'inherit' }} />
        </div>

        {cards && cards.length > 0 && (
          <>
            <Caps>карточка стратег. офиса (не обязательно)</Caps>
            <select value={cardId} onChange={(e) => setCardId(Number(e.target.value))} style={{ ...hair, background: 'var(--color-surface)', padding: '9px 8px', fontSize: 13, fontFamily: 'inherit' }}>
              <option value={0}>— без привязки —</option>
              {cards.map((c) => (
                <option key={c.id} value={c.id}>{c.title}</option>
              ))}
            </select>
          </>
        )}

        {err && <p style={{ margin: 0, fontSize: 12, color: 'var(--color-overdue)' }}>{err}</p>}
        <button type="submit" disabled={busy} style={{ ...line, background: 'var(--color-done)', fontWeight: 700, fontSize: 15, padding: '11px', fontFamily: 'inherit', boxShadow: '3px 3px 0 var(--color-border)', opacity: busy ? 0.5 : 1 }}>
          {busy ? 'создаём…' : 'Создать задачу'}
        </button>
      </form>
    </div>
  );
}

/* ------------------------------ Экран ------------------------------ */

export function MTasks({ api, openTask }: { api: Api; openTask: (id: number) => void }) {
  const [view, setView] = useState<'list' | 'cal'>('list');
  const [filter, setFilter] = useState('mine');
  const [q, setQ] = useState('');
  const [data, setData] = useState<TasksData | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);

  const load = useCallback(
    async (f: string, query: string) => {
      try {
        const p = new URLSearchParams({ f });
        if (query) p.set('q', query);
        const r = await api(`/api/m/tasks?${p.toString()}`);
        if (!r.ok) throw new Error(`код ${r.status}`);
        setData((await r.json()) as TasksData);
        setErr(null);
      } catch (e) {
        setErr(`Не загрузилось: ${(e as Error).message}`);
      }
    },
    [api],
  );
  useEffect(() => {
    void load(filter, q);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [load, filter]);

  const toggle = async (id: number, done: boolean) => {
    await api('/api/m/op', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ op: done ? 'reopenTask' : 'completeTask', taskId: id }),
    });
    await load(filter, q);
  };

  const count = (id: string): number | null => {
    if (!data) return null;
    if (id === 'mine') return data.counters.do;
    if (id === 'overdue') return data.counters.overdue;
    if (id === 'wait') return data.counters.wait;
    if (id === 'watch') return data.counters.watch;
    return null;
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10, padding: '14px 14px 90px 14px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <h1 style={{ margin: 0, fontFamily: 'var(--font-display)', fontSize: 18, fontWeight: 700, flex: 1 }}>Задачи</h1>
        <div style={{ display: 'flex', border: '2px solid var(--color-border)' }}>
          {(['list', 'cal'] as const).map((v) => (
            <button key={v} type="button" onClick={() => setView(v)} style={{ fontSize: 11, fontWeight: 700, padding: '5px 10px', border: 0, borderLeft: v === 'cal' ? '2px solid var(--color-border)' : undefined, background: view === v ? 'var(--color-task)' : 'var(--color-surface)', fontFamily: 'inherit' }}>
              {v === 'list' ? 'Список' : 'Календарь'}
            </button>
          ))}
        </div>
      </div>

      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        {FILTERS.filter((f) => view === 'list' || CAL_FILTERS.has(f.id)).map((f) => {
          const n = count(f.id);
          const active = filter === f.id;
          return (
            <button key={f.id} type="button" onClick={() => setFilter(f.id)} style={{ fontSize: 11, fontWeight: active ? 700 : 600, border: active ? '2px solid var(--color-border)' : '1px solid var(--color-border)', background: active ? 'var(--color-task)' : 'var(--color-surface)', padding: active ? '3px 9px' : '4px 9px', fontFamily: 'inherit', color: f.id === 'overdue' && !active ? 'var(--color-overdue)' : 'var(--color-ink)' }}>
              {f.label}
              {n !== null && ` · ${n}`}
            </button>
          );
        })}
      </div>

      {view === 'cal' ? (
        <TasksCalendar api={api} filter={filter} openTask={openTask} toggle={toggle} />
      ) : (
        <>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void load(filter, q);
            }}
            style={{ display: 'flex', alignItems: 'center', gap: 8, background: 'var(--color-surface)', border: '2px solid var(--color-border)', padding: '8px 10px' }}
          >
            <span style={{ color: 'var(--color-ink-muted)', display: 'flex' }}>{Icons.search()}</span>
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="поиск по задачам" style={{ flex: 1, minWidth: 0, border: 0, outline: 'none', background: 'transparent', fontSize: 13, fontFamily: 'inherit' }} />
          </form>

          {err && <p style={{ margin: 0, color: 'var(--color-overdue)', fontSize: 13 }}>{err}</p>}
          {!data && !err && <Spinner text="Загружаем задачи…" />}
          {data?.rows.map((t) => (
            <TaskLine key={t.id} t={t} onToggle={() => void toggle(t.id, t.done)} onOpen={() => openTask(t.id)} />
          ))}
          {data && data.rows.length === 0 && <Caps>пусто по этому фильтру</Caps>}
        </>
      )}

      {createOpen && (
        <CreateSheet
          api={api}
          onClose={() => setCreateOpen(false)}
          onCreated={(id) => {
            setCreateOpen(false);
            void load(filter, q);
            openTask(id);
          }}
        />
      )}
      <button type="button" aria-label="Новая задача" onClick={() => setCreateOpen(true)} style={{ position: 'fixed', right: 14, bottom: 80, zIndex: 25, width: 54, height: 54, background: 'var(--color-meeting)', border: '2px solid var(--color-border)', boxShadow: '4px 4px 0 var(--color-border)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        {Icons.plus()}
      </button>
    </div>
  );
}
