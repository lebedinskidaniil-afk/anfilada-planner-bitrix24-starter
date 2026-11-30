'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { coordinationCycle, weeklyRange } from '../lib/coordination-week.js';
import { fmtDayShort, shiftKey, todayKey } from '../lib/msk.js';
import { DictationButton } from './DictationButton.js';

const reportPeriods = [
  { command: 'Отчёт за неделю', title: 'За неделю' },
  { command: 'Отчёт за вчера', title: 'За вчера' },
  { command: 'Отчёт за сегодня', title: 'За сегодня' },
] as const;

const planPeriods = [
  { command: 'План на неделю', title: 'На неделю' },
  { command: 'План на сегодня', title: 'На сегодня' },
  { command: 'План на завтра', title: 'На завтра' },
] as const;

type Kind = 'report' | 'plan' | 'move' | 'task';

export function SecretaryComposer({ value, onChange, send, disabled, mobile, sendIcon }: {
  value: string;
  onChange: (text: string) => void;
  send: (text: string) => Promise<boolean>;
  disabled: boolean;
  mobile?: boolean;
  sendIcon?: ReactNode;
}) {
  const [kind, setKind] = useState<Kind | null>(null);
  const [periodIndex, setPeriodIndex] = useState(0);
  const [ready, setReady] = useState(false);
  const [from, setFrom] = useState(todayKey);
  const [to, setTo] = useState(() => shiftKey(todayKey(), 1));
  const [reason, setReason] = useState('');
  useEffect(() => setReady(true), []);
  const unavailable = disabled || !ready;
  const periods = kind === 'report' ? reportPeriods : planPeriods;
  const selected = periods[periodIndex] ?? periods[0];
  const now = todayKey();
  const cycle = coordinationCycle(now);

  let dateLabel = '';
  if ((kind === 'report' || kind === 'plan') && periodIndex === 0) {
    dateLabel = kind === 'report' ? weeklyRange(cycle.reportStart, cycle.reportEnd) : weeklyRange(cycle.planStart, cycle.planEnd);
  } else if (kind === 'report') {
    dateLabel = fmtDayShort(periodIndex === 1 ? shiftKey(now, -1) : now);
  } else if (kind === 'plan') {
    dateLabel = fmtDayShort(periodIndex === 1 ? now : shiftKey(now, 1));
  }
  const action = kind === 'report' ? 'отчёт' : kind === 'plan' ? 'план' : 'сообщение';
  const moving = kind === 'move';
  const task = kind === 'task';
  const submitDisabled = unavailable || !value.trim() || (moving && (!from || !to || from === to || !reason.trim()));

  async function submit() {
    if (submitDisabled) return;
    const text = value.trim();
    const body = kind ? text.replace(/^(?:отч[её]т за (?:неделю|сегодня|вчера)|план на (?:неделю|сегодня|завтра))\s*:\s*/iu, '') : text;
    if (!body.trim()) return;
    const command = moving
      ? `Перенеси пункт «${body.trim().replace(/\s+/gu, ' ')}» с ${from} на ${to}: ${reason.trim()}`
      : task ? 'Создать задачу себе:\n' + text
      : kind ? selected.command + ':\n' + body : body;
    if (await send(command)) {
      setKind(null);
      setPeriodIndex(0);
      setReason('');
    }
  }

  return (
    <form className={mobile
      ? 'shrink-0 border-t border-grid-line bg-surface px-3 py-2'
      : 'shrink-0'}
      onSubmit={(event) => { event.preventDefault(); void submit(); }}
    >
      <div className="mb-2 flex flex-wrap items-center gap-2">
        {(['report', 'plan', 'move', 'task'] as const).map((option) => (
          <button key={option} type="button" disabled={unavailable} aria-pressed={kind === option}
            className="brutal-press btn-brutal min-h-9 px-2 py-1 text-sm font-semibold aria-pressed:bg-surface-alt aria-pressed:underline"
            onClick={() => {
              setKind(kind === option ? null : option);
              setPeriodIndex(0);
            }}
          >
            {option === 'report' ? 'Отправить отчёт' : option === 'plan' ? 'Отправить план'
              : option === 'move' ? 'Перенести пункт' : 'Задача себе'}
          </button>
        ))}
        {(kind === 'report' || kind === 'plan') && (
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <select aria-label="Период" value={periodIndex} disabled={unavailable} onChange={(event) => setPeriodIndex(Number(event.target.value))}
              className="input-brutal min-h-9 px-2 py-1 text-sm"
            >
              {periods.map((period, index) => <option key={period.command} value={index}>{period.title}</option>)}
            </select>
            <span className="text-ink-muted">{dateLabel}</span>
          </div>
        )}
      </div>
      {moving && (
        <div className="mb-2 grid grid-cols-2 gap-2 text-sm">
          <label className="min-w-0">Дата плана
            <input type="date" required value={from} disabled={unavailable} onChange={(event) => setFrom(event.target.value)}
              className="input-brutal block w-full px-2 py-1" />
          </label>
          <label className="min-w-0">Новая дата
            <input type="date" required value={to} disabled={unavailable} onChange={(event) => setTo(event.target.value)}
              className="input-brutal block w-full px-2 py-1" />
          </label>
          <label className="col-span-2">Причина переноса
            <input required maxLength={1000} value={reason} disabled={unavailable} onChange={(event) => setReason(event.target.value)}
              className="input-brutal block w-full px-2 py-1" />
          </label>
        </div>
      )}
      {task && <DictationButton disabled={unavailable} onText={(text) => onChange(text.slice(0, 240))} />}
      <div className="flex items-end gap-2">
        <textarea
          aria-label={moving ? 'Название пункта' : task ? 'Название задачи' : 'Сообщение Секретарю'}
          value={value}
          readOnly={unavailable}
          maxLength={task ? 240 : undefined}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={(event) => {
            if (!mobile && event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              void submit();
            }
          }}
          rows={mobile && !kind ? 1 : 2}
          placeholder={moving ? 'Точное название пункта из плана' : task ? 'Что нужно сделать'
            : kind ? 'Вставьте ' + action + ' или напишите его здесь…' : 'Сообщение Секретарю…'}
          className="input-brutal min-w-0 flex-1 resize-y text-base"
        />
        <button type="submit" disabled={submitDisabled} aria-label={moving ? 'Подтвердить перенос' : task ? 'Создать задачу себе'
          : kind ? 'Сдать ' + action : 'Отправить сообщение'}
          className="brutal-press btn-brutal flex min-h-10 shrink-0 items-center justify-center px-3 py-2 text-sm font-semibold"
          style={{ background: 'var(--color-ritual)' }}
        >
          {moving ? 'Перенести' : task ? 'Создать' : kind ? 'Сдать' : sendIcon ?? '→'}
        </button>
      </div>
    </form>
  );
}
