'use client';

/**
 * Мобильный СО: БЕЗ горизонтального свайпа страницы — чипы стадий сверху,
 * под ними вертикальный список карточек выбранной стадии. Переключатель
 * Доска | Календарь (мобильный месячный паттерн).
 */

import { useCallback, useEffect, useState } from 'react';

import { Dot, MMonthGrid, type MonthMeta } from './MMonthGrid.js';
import { dayLabel } from './MToday.js';
import { Caps, Icons, Spinner, hair, line, type Api } from './ui.js';

interface BoardCard { id: number; title: string; closeDate: string | null; late: boolean; who: string | null; open: number; done: number; overdue: number }
interface BoardColumn { id: string; label: string; color: string; closed: boolean; cards: BoardCard[] }
interface CardTask { id: number; title: string; done: boolean; overdue: boolean; deadline: string | null; who: string }

function fmtD(iso: string): string {
  return new Date(`${iso}T12:00:00Z`).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' });
}

function CardRow({ c, color, onOpen }: { c: BoardCard; color: string; onOpen: () => void }) {
  return (
    <button type="button" onClick={onOpen} style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)', borderLeft: `6px solid ${color}`, boxShadow: '2px 2px 0 var(--color-border)', padding: '11px 12px', display: 'flex', flexDirection: 'column', gap: 6, fontFamily: 'inherit', textAlign: 'left', width: '100%' }}>
      <span style={{ fontSize: 13, fontWeight: 700, lineHeight: 1.3 }}>{c.title}</span>
      <span style={{ display: 'flex', gap: 10, fontSize: 11, color: 'var(--color-ink-muted)', flexWrap: 'wrap' }}>
        {c.closeDate && (
          <span style={{ display: 'flex', alignItems: 'center', gap: 4, ...(c.late ? { color: 'var(--color-overdue)', fontWeight: 700 } : {}) }}>
            {Icons.cal(11)} до {fmtD(c.closeDate)}
            {c.late && ' · просрочен'}
          </span>
        )}
        {c.who && <span>{c.who}</span>}
      </span>
      {(c.open > 0 || c.done > 0 || c.overdue > 0) && (
        <span style={{ display: 'flex', gap: 5, fontSize: 10 }}>
          <span style={{ ...hair, background: 'var(--color-surface-alt)', padding: '1px 5px' }}>задач {c.open + c.done}</span>
          {c.overdue > 0 && (
            <span style={{ ...hair, background: 'var(--color-overdue)', color: '#fff', fontWeight: 700, padding: '1px 5px' }}>просрочено {c.overdue}</span>
          )}
        </span>
      )}
    </button>
  );
}

interface StrategyCalDay {
  overdue: boolean;
  cards: Array<{ id: number; title: string; color: string; late: boolean; closeDate: string | null; who: string | null; open: number; done: number }>;
  tasks: Array<{ id: number; title: string; done: boolean; copies: number; time: string; overdue: boolean }>;
}
interface StrategyCalData extends MonthMeta {
  days: Record<string, StrategyCalDay>;
}

function StrategyCalendar({ api, openTask, openCard }: { api: Api; openTask: (id: number) => void; openCard: (c: BoardCard) => void }) {
  const [meta, setMeta] = useState<StrategyCalData | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(
    async (ym?: string) => {
      try {
        const r = await api(`/api/m/strategy-calendar${ym ? `?ym=${ym}` : ''}`);
        if (!r.ok) throw new Error(`код ${r.status}`);
        const d = (await r.json()) as StrategyCalData;
        setMeta(d);
        setErr(null);
        setSelected((cur) => (cur && cur.startsWith(d.ym) ? cur : null));
      } catch (e) {
        setErr(`Не загрузилось: ${(e as Error).message}`);
      }
    },
    [api],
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
              {d.cards.length > 0 && <Dot color={d.cards[0]!.color} />}
              {d.tasks.length > 0 && <Dot color={d.overdue ? 'var(--color-overdue)' : 'var(--color-task)'} />}
            </>
          );
        }}
      />
      <Caps>точки: срок карточки · задачи СО (красная — просрочка)</Caps>

      {selected && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, ...hair, background: 'var(--color-surface-alt)', padding: 12 }}>
          <Caps style={{ color: 'var(--color-ink)' }}>{dayLabel(selected)}</Caps>
          {!sel && <p style={{ margin: 0, fontSize: 12, color: 'var(--color-ink-muted)' }}>в этот день пусто</p>}
          {sel?.cards.map((c) => (
            <button key={`c${c.id}`} type="button" onClick={() => openCard({ ...c, overdue: 0 })} style={{ display: 'flex', alignItems: 'center', gap: 8, background: 'var(--color-surface)', border: '1px solid var(--color-border)', borderLeft: `6px solid ${c.color}`, padding: '9px 10px', fontFamily: 'inherit', textAlign: 'left' }}>
              <span style={{ fontSize: 13, fontWeight: 700, flex: 1, minWidth: 0 }}>◆ {c.title}</span>
              {c.late && <span style={{ fontSize: 10, fontWeight: 700, color: 'var(--color-overdue)' }}>срок!</span>}
            </button>
          ))}
          {sel?.tasks.map((t) => (
            <button key={`t${t.id}`} type="button" onClick={() => openTask(t.id)} style={{ display: 'flex', alignItems: 'center', gap: 8, background: 'var(--color-surface)', ...hair, borderLeft: `5px solid ${t.done ? 'var(--color-done)' : t.overdue ? 'var(--color-overdue)' : 'var(--color-task)'}`, padding: '9px 10px', fontFamily: 'inherit', textAlign: 'left', ...(t.done ? { opacity: 0.55 } : {}) }}>
              <span style={{ fontSize: 11, fontWeight: 700, flexShrink: 0 }}>{t.time}</span>
              <span style={{ fontSize: 13, fontWeight: 600, flex: 1, minWidth: 0, ...(t.done ? { textDecoration: 'line-through' } : {}) }}>{t.title}</span>
              {t.copies > 1 && <span style={{ fontSize: 10, fontWeight: 700, background: 'var(--color-task)', border: '1px solid var(--color-border)', padding: '1px 5px' }}>×{t.copies}</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function MStrategy({ api, openTask }: { api: Api; openTask: (id: number) => void }) {
  const [view, setView] = useState<'board' | 'calendar'>('board');
  const [columns, setColumns] = useState<BoardColumn[] | null>(null);
  const [stage, setStage] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [opened, setOpened] = useState<BoardCard | null>(null);
  const [cardTasks, setCardTasks] = useState<CardTask[] | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await api('/api/m/strategy');
      if (r.status === 403) {
        setErr('Стратегический офис доступен только его участникам.');
        return;
      }
      if (!r.ok) throw new Error(`код ${r.status}`);
      const d = (await r.json()) as { columns: BoardColumn[] };
      const cols = d.columns.filter((c) => !c.closed || c.cards.length > 0);
      setColumns(cols);
      setStage((cur) => cur ?? (cols.find((c) => !c.closed && c.cards.length > 0) ?? cols[0])?.id ?? null);
      setErr(null);
    } catch (e) {
      setErr(`Не загрузилось: ${(e as Error).message}`);
    }
  }, [api]);
  useEffect(() => {
    void load();
  }, [load]);

  const openCard = async (card: BoardCard) => {
    setOpened(card);
    setCardTasks(null);
    const r = await api(`/api/m/tasks?card=${card.id}`);
    if (r.ok) setCardTasks(((await r.json()) as { rows: CardTask[] }).rows);
    else setCardTasks([]);
  };

  if (err) return <p style={{ padding: 20, color: 'var(--color-overdue)', fontSize: 13 }}>{err}</p>;

  /* Открытая карточка — её задачи */
  if (opened) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10, padding: '14px 14px 80px 14px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <button type="button" aria-label="Назад" onClick={() => setOpened(null)} style={{ ...line, width: 30, height: 30, background: 'var(--color-surface)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
            {Icons.back()}
          </button>
          <h1 style={{ margin: 0, fontSize: 15, fontWeight: 700, lineHeight: 1.3, minWidth: 0 }}>{opened.title}</h1>
        </div>
        <p style={{ margin: 0, display: 'flex', gap: 10, fontSize: 12, color: 'var(--color-ink-muted)', flexWrap: 'wrap' }}>
          {opened.closeDate && (
            <span style={opened.late ? { color: 'var(--color-overdue)', fontWeight: 700 } : undefined}>
              до {fmtD(opened.closeDate)}
              {opened.late && ' · просрочен'}
            </span>
          )}
          {opened.who && <span>{opened.who}</span>}
        </p>
        <Caps>задачи карточки</Caps>
        {cardTasks === null && <Spinner text="Загружаем задачи…" />}
        {cardTasks?.map((t) => (
          <button key={t.id} type="button" onClick={() => openTask(t.id)} style={{ display: 'flex', alignItems: 'flex-start', gap: 9, background: 'var(--color-surface)', ...hair, borderLeft: `5px solid ${t.done ? 'var(--color-done)' : t.overdue ? 'var(--color-overdue)' : 'var(--color-task)'}`, padding: '9px 10px', fontFamily: 'inherit', textAlign: 'left', ...(t.done ? { opacity: 0.55 } : {}) }}>
            <span style={{ flex: 1, minWidth: 0 }}>
              <span style={{ display: 'block', fontSize: 13, fontWeight: 600, lineHeight: 1.3, ...(t.done ? { textDecoration: 'line-through' } : {}) }}>{t.title}</span>
              <span style={{ display: 'block', fontSize: 11, color: 'var(--color-ink-muted)', marginTop: 2 }}>{t.who}</span>
            </span>
          </button>
        ))}
        {cardTasks?.length === 0 && <p style={{ margin: 0, fontSize: 12, color: 'var(--color-ink-muted)' }}>задач пока нет</p>}
      </div>
    );
  }

  const current = columns?.find((c) => c.id === stage) ?? null;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10, padding: '14px 14px 80px 14px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <h1 style={{ margin: 0, fontFamily: 'var(--font-display)', fontSize: 16, fontWeight: 700, flex: 1, minWidth: 0 }}>Стратег. офис</h1>
        <div style={{ display: 'flex', border: '2px solid var(--color-border)' }}>
          {(['board', 'calendar'] as const).map((v) => (
            <button key={v} type="button" onClick={() => setView(v)} style={{ fontSize: 11, fontWeight: 700, padding: '5px 10px', border: 0, borderLeft: v === 'calendar' ? '2px solid var(--color-border)' : undefined, background: view === v ? 'var(--color-meeting)' : 'var(--color-surface)', fontFamily: 'inherit' }}>
              {v === 'board' ? 'Доска' : 'Календарь'}
            </button>
          ))}
        </div>
      </div>

      {view === 'calendar' ? (
        <StrategyCalendar api={api} openTask={openTask} openCard={(c) => void openCard(c)} />
      ) : !columns ? (
        <Spinner text="Загружаем доску…" />
      ) : (
        <>
          {/* Чипы стадий — прокручивается только эта лента */}
          <div style={{ display: 'flex', gap: 6, overflowX: 'auto', paddingBottom: 4, margin: '0 -14px', paddingLeft: 14, paddingRight: 14 }}>
            {columns.map((col) => {
              const active = stage === col.id;
              return (
                <button key={col.id} type="button" onClick={() => setStage(col.id)} style={{ flexShrink: 0, fontSize: 11, fontWeight: 700, letterSpacing: '0.04em', border: active ? '2px solid var(--color-border)' : '1px solid var(--color-border)', background: active ? col.color : 'var(--color-surface)', padding: active ? '6px 11px' : '7px 11px', fontFamily: 'inherit', ...(col.closed ? { opacity: 0.6 } : {}), ...(active ? { boxShadow: '2px 2px 0 var(--color-border)' } : {}) }}>
                  {col.label} · {col.cards.length}
                </button>
              );
            })}
          </div>

          {/* Карточки выбранной стадии — вертикально, на всю ширину */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
            {current?.cards.map((c) => (
              <CardRow key={c.id} c={c} color={current.color} onOpen={() => void openCard(c)} />
            ))}
            {current && current.cards.length === 0 && (
              <p style={{ margin: 0, padding: '14px 0', textAlign: 'center', fontSize: 10, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.08em', color: 'var(--color-ink-muted)', border: '1px dashed var(--color-grid-line-strong)' }}>
                в этой стадии пусто
              </p>
            )}
          </div>
        </>
      )}
    </div>
  );
}
