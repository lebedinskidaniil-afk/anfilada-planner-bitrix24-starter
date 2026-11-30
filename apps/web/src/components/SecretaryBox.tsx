'use client';

/**
 * Быстрая команда секретарю на странице дня: одна строка — выполнить.
 * Полноценный диалог с памятью — на странице «Секретарь» (кнопка-чат).
 */

import Link from 'next/link';
import { useActionState } from 'react';

import { askSecretaryAction } from '../lib/actions.js';

export function SecretaryBox() {
  const [state, formAction, pending] = useActionState(askSecretaryAction, { answer: '' });

  return (
    <section className="brutal-box p-4">
      <div className="mb-2 flex items-center gap-3">
        <h2 className="brutal-caps">🤖 Секретарь</h2>
        <Link
          href="/secretary"
          className="brutal-press btn-brutal ml-auto px-3 py-1 text-sm"
          style={{ background: 'var(--color-ritual)' }}
        >
          Открыть чат →
        </Link>
      </div>
      <form action={formAction} className="flex gap-2">
        <input
          name="q"
          required
          placeholder="Быстрая команда: «запиши в план: …», «поставь встречу в 15:00»"
          className="input-brutal min-w-0 flex-1"
        />
        <button
          disabled={pending}
          className="brutal-press btn-brutal px-3"
          style={{ background: pending ? 'var(--color-surface-alt)' : 'var(--color-done)' }}
        >
          {pending ? '…' : '→'}
        </button>
      </form>
      {state.answer && (
        <p
          className="mt-2 text-sm whitespace-pre-wrap"
          style={{ borderLeft: '3px solid var(--color-ritual)', paddingLeft: '0.6rem' }}
        >
          {state.answer}
        </p>
      )}
    </section>
  );
}
