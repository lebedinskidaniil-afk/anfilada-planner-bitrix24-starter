'use client';

/**
 * Чат с секретарём: полноценный диалог с памятью (последние реплики
 * уходят модели). Заменяет чат-бота мессенджера, пока у коробки нет
 * подписки на доставку событий. Отвечает по задачам и расписанию
 * пользователя и умеет действовать: план, события, переносы.
 */

import { useEffect, useRef, useState, useTransition } from 'react';

import { clearSecretaryChat, secretaryChat } from '../lib/actions.js';
import { SecretaryComposer } from './SecretaryComposer.js';

export interface Turn {
  role: 'user' | 'assistant';
  content: string;
}

const SUGGESTIONS = [
  'Что у меня сегодня?',
  'Какие задачи горят?',
  'Запиши в план: …',
  'Поставь встречу завтра в 15:00, напомни за час',
];

export function SecretaryChat({ initialTurns = [] }: { initialTurns?: Turn[] }) {
  const [turns, setTurns] = useState<Turn[]>(initialTurns);
  const [input, setInput] = useState('');
  const [pending, start] = useTransition();
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const busy = useRef(false);
  const listRef = useRef<HTMLDivElement>(null);

  // История пришла с сервера — открываем хвост диалога, не начало.
  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight });
  }, []);

  const send = async (text: string) => {
    const q = text.trim();
    if (!q || pending || busy.current) return false;
    busy.current = true;
    setSending(true);
    setError(null);
    setTurns((t) => [...t, { role: 'user', content: q }]);
    requestAnimationFrame(() => {
      listRef.current?.scrollTo({ top: listRef.current.scrollHeight });
    });
    try {
      // Память — на сервере: он сам читает последние реплики из базы.
      const answer = await secretaryChat(q);
      setInput('');
      setTurns((t) => [...t, { role: 'assistant', content: answer || '…' }]);
      requestAnimationFrame(() => {
        listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' });
      });
      return true;
    } catch {
      setTurns((t) => t.slice(0, -1));
      setError('Секретарь не ответил. Текст остался в поле.');
      return false;
    } finally {
      busy.current = false;
      setSending(false);
    }
  };

  const clearAll = () => {
    if (pending || busy.current) return;
    start(async () => {
      await clearSecretaryChat();
      setTurns([]);
    });
  };

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      {turns.length > 0 && (
        <div className="flex justify-end">
          <button
            type="button"
            onClick={clearAll}
            disabled={pending || sending}
            className="brutal-caps opacity-50 hover:opacity-100"
          >
            очистить диалог
          </button>
        </div>
      )}
      <div
        ref={listRef}
        className="brutal-box min-h-0 flex-1 overflow-y-auto p-4"
        style={{ background: 'var(--color-surface)' }}
      >
        {turns.length === 0 && (
          <div className="flex h-full flex-col items-start justify-center gap-3">
            <p className="text-sm opacity-60">
              Спросите о своих задачах и расписании или продиктуйте план — секретарь видит
              ваш планнер и умеет действовать.
            </p>
            <div className="flex flex-wrap gap-2">
              {SUGGESTIONS.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => (s.endsWith('…') ? setInput(s.replace('…', '')) : void send(s))}
                  className="brutal-press chip-brutal text-sm"
                  style={{ background: 'var(--color-surface-alt)' }}
                >
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}
        <div className="flex flex-col gap-3">
          {turns.map((t, i) => (
            <div
              key={i}
              className="max-w-[85%] whitespace-pre-wrap break-words px-3 py-2 text-sm"
              style={
                t.role === 'user'
                  ? {
                      alignSelf: 'flex-end',
                      background: 'var(--color-task)',
                      border: 'var(--border-width-thin) solid var(--color-border)',
                      boxShadow: 'var(--shadow-sm)',
                    }
                  : {
                      alignSelf: 'flex-start',
                      background: 'var(--color-surface-alt)',
                      border: 'var(--border-width-thin) solid var(--color-border)',
                    }
              }
            >
              {t.content}
            </div>
          ))}
          {sending && (
            <div
              className="brutal-caps self-start px-3 py-2"
              style={{ background: 'var(--color-surface-alt)', border: 'var(--border-width-thin) solid var(--color-border)' }}
            >
              думаю…
            </div>
          )}
        </div>
      </div>

      {error && <p role="alert" className="text-sm">{error}</p>}
      <SecretaryComposer value={input} onChange={setInput} send={send} disabled={pending || sending} />
    </div>
  );
}
