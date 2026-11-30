/** Редактор заметки: markdown в textarea, сохранение серверным действием. */

import { notFound, redirect } from 'next/navigation';
import { prisma } from '@planner/db';

import { archiveNote, saveNote } from '../../../../lib/actions.js';
import { requireUserId } from '../../../../lib/auth.js';

export const dynamic = 'force-dynamic';

export default async function NoteEditor({ params }: { params: Promise<{ id: string }> }) {
  const ownerId = await requireUserId();
  const { id } = await params;
  const isNew = id === 'new';
  // findFirst с ownerId: чужая заметка по прямой ссылке — 404.
  const note = isNew ? null : await prisma.note.findFirst({ where: { id, ownerId } });
  if (!isNew && !note) notFound();

  return (
    <div className="max-w-3xl">
      <form
        action={async (fd: FormData) => {
          'use server';
          const savedId = await saveNote(
            isNew ? null : id,
            String(fd.get('title') ?? ''),
            String(fd.get('body') ?? ''),
          );
          redirect(`/notes/${savedId}`);
        }}
        className="flex flex-col gap-3"
      >
        <input
          name="title"
          defaultValue={note?.title ?? ''}
          placeholder="Название"
          className="px-3 py-2 text-lg font-bold"
          style={{ border: 'var(--border-width) solid var(--color-border)', background: 'var(--color-surface)', fontFamily: 'var(--font-display)' }}
        />
        <textarea
          name="body"
          rows={18}
          defaultValue={note?.bodyMarkdown ?? ''}
          placeholder="Текст заметки (markdown)"
          className="px-3 py-2 text-sm leading-relaxed"
          style={{ border: 'var(--border-width) solid var(--color-border)', background: 'var(--color-surface)', fontFamily: 'var(--font-mono)' }}
        />
        <div className="flex gap-2">
          <button className="brutal-press px-4 py-1.5 font-bold" style={{ border: 'var(--border-width-thin) solid var(--color-border)', background: 'var(--color-done)', boxShadow: 'var(--shadow-sm)' }}>
            сохранить
          </button>
        </div>
      </form>

      {!isNew && (
        <form
          className="mt-3"
          action={async () => {
            'use server';
            await archiveNote(id);
            redirect('/notes');
          }}
        >
          <button className="brutal-caps opacity-60 hover:opacity-100">в архив</button>
        </form>
      )}
    </div>
  );
}
