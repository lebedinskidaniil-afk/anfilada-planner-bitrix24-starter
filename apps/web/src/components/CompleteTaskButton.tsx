'use client';

/**
 * Кнопка «Готово» с мгновенной обратной связью: строка зачёркивается и
 * гаснет СРАЗУ по клику (класс task-completing на ближайшем
 * [data-task-row]), сервер догоняет в фоне. Без этого завершённая задача
 * просто исчезала без объяснений — выглядело как сбой.
 *
 * Возврат — через фильтр «завершённые» (кнопка ↩ «вернуть в работу»).
 */

import { useTransition } from 'react';

import { completeTask } from '../lib/actions.js';

export function CompleteTaskButton({ taskId, done }: { taskId: number; done: boolean }) {
  const [pending, start] = useTransition();

  return (
    <button
      type="button"
      disabled={done || pending}
      aria-label={done ? 'Задача завершена' : 'Завершить задачу'}
      className="brutal-press complete-btn h-5 w-5 shrink-0 text-xs font-bold"
      style={{
        border: 'var(--border-width-thin) solid var(--color-border)',
        background: done || pending ? 'var(--color-done)' : 'var(--color-surface)',
      }}
      onClick={(e) => {
        e.currentTarget.closest('[data-task-row]')?.classList.add('task-completing');
        start(() => completeTask(taskId));
      }}
    >
      {done || pending ? '✓' : ''}
    </button>
  );
}
