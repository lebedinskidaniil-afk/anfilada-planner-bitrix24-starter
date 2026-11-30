'use client';

/** Мобильный ИИ-секретарь: чат с историей (secretary_message). */

import { useCallback, useEffect, useRef, useState } from 'react';

import { SecretaryComposer } from '../SecretaryComposer.js';
import { Icons, Spinner, type Api } from './ui.js';

interface SecMsg { id: string; role: string; text: string; at: string }

export function MSecretary({ api }: { api: Api }) {
  const [messages, setMessages] = useState<SecMsg[] | null>(null);
  const [input, setInput] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const busy = useRef(false);
  const bottomRef = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    try {
      const r = await api('/api/m/secretary');
      if (!r.ok) throw new Error(`код ${r.status}`);
      const d = (await r.json()) as { messages: SecMsg[] };
      setMessages(d.messages);
      setErr(null);
    } catch (e) {
      setErr(`Не загрузилось: ${(e as Error).message}`);
    }
  }, [api]);
  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: 'end' });
  }, [messages?.length, sending]);

  const send = async (text: string) => {
    if (!text || busy.current) return false;
    busy.current = true;
    setSending(true);
    setErr(null);
    const id = `tmp-${Date.now()}`;
    setMessages((m) => [...(m ?? []), { id, role: 'user', text, at: new Date().toISOString() }]);
    try {
      const r = await api('/api/m/secretary', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ text }),
      });
      if (!r.ok) throw new Error();
      const { answer } = await r.json() as { answer: string };
      setInput('');
      setMessages((m) => [...(m ?? []), { id: id + '-answer', role: 'assistant', text: answer, at: new Date().toISOString() }]);
      return true;
    } catch {
      setMessages((m) => m?.filter((entry) => entry.id !== id) ?? null);
      setErr('Секретарь не ответил. Текст остался в поле.');
      return false;
    } finally {
      busy.current = false;
      setSending(false);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0 }}>
      <div style={{ padding: '12px 14px 9px 14px', background: 'var(--color-surface)', borderBottom: '2px solid var(--color-border)' }}>
        <h1 style={{ margin: 0, fontFamily: 'var(--font-display)', fontSize: 17, fontWeight: 700 }}>Секретарь</h1>
        <p style={{ margin: '2px 0 0 0', fontSize: 11, color: 'var(--color-ink-muted)' }}>
          «поставь встречу завтра в 10», «создай задачу на меня», «что у меня сегодня?»
        </p>
      </div>

      <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 10, padding: '12px 14px' }}>
        {err && <p style={{ margin: 0, fontSize: 12, color: 'var(--color-overdue)' }}>{err}</p>}
        {!messages && !err && <Spinner text="Загружаем диалог…" />}
        {messages?.map((m) => (
          <div key={m.id} style={{ alignSelf: m.role === 'user' ? 'flex-end' : 'flex-start', maxWidth: '88%', background: m.role === 'user' ? 'var(--color-task)' : 'var(--color-surface)', border: '1px solid var(--color-border)', boxShadow: '2px 2px 0 var(--color-border)', padding: '8px 10px' }}>
            <p style={{ margin: 0, fontSize: 13, lineHeight: 1.4, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{m.text}</p>
          </div>
        ))}
        {sending && (
          <div style={{ alignSelf: 'flex-start', border: '1px solid var(--color-border)', background: 'var(--color-surface)', padding: '8px 10px', fontSize: 13, color: 'var(--color-ink-muted)' }}>
            секретарь печатает…
          </div>
        )}
        {messages?.length === 0 && !sending && (
          <p style={{ margin: 0, fontSize: 12, color: 'var(--color-ink-muted)' }}>Напишите секретарю — он поставит события, задачи и ответит по вашему дню.</p>
        )}
        <div ref={bottomRef} />
      </div>

      <SecretaryComposer value={input} onChange={setInput} send={send}
        disabled={sending || (messages === null && !err)} mobile sendIcon={Icons.send()} />
    </div>
  );
}
