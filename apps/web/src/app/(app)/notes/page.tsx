/** Блокнот: список заметок + русский полнотекстовый поиск (GIN-индекс в базе). */

import Link from 'next/link';
import { prisma, Prisma } from '@planner/db';

import { requireUserId } from '../../../lib/auth.js';
import { fmtDayShort } from '../../../lib/msk.js';

export const dynamic = 'force-dynamic';

export default async function NotesPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string }>;
}) {
  const ownerId = await requireUserId();
  const { q } = await searchParams;
  const query = (q ?? '').trim();

  const notes = query
    ? await prisma.$queryRaw<Array<{ id: string; title: string; updatedAt: Date }>>(
        // ownerId в условии обязателен: поиск не должен читать чужие заметки.
        Prisma.sql`SELECT id, title, "updatedAt" FROM note
          WHERE "archivedAt" IS NULL
            AND "ownerId" = ${ownerId}
            AND to_tsvector('russian', coalesce(title,'') || ' ' || coalesce("bodyMarkdown",''))
                @@ plainto_tsquery('russian', ${query})
          ORDER BY "updatedAt" DESC LIMIT 50`,
      )
    : await prisma.note.findMany({
        where: { ownerId, archivedAt: null },
        orderBy: [{ isPinned: 'desc' }, { updatedAt: 'desc' }],
        select: { id: true, title: true, updatedAt: true },
        take: 50,
      });

  return (
    <div className="max-w-3xl">
      <div className="mb-4 flex items-center gap-3">
        <h1 className="text-xl font-bold" style={{ fontFamily: 'var(--font-display)' }}>
          Блокнот
        </h1>
        <Link
          href="/notes/new"
          className="brutal-press px-3 py-1 text-sm font-bold"
          style={{ border: 'var(--border-width-thin) solid var(--color-border)', background: 'var(--color-done)', boxShadow: 'var(--shadow-sm)' }}
        >
          + заметка
        </Link>
        <form className="ml-auto" action="/notes">
          <input
            name="q"
            defaultValue={query}
            placeholder="поиск по-русски"
            className="w-56 px-2 py-1 text-sm"
            style={{ border: 'var(--border-width-thin) solid var(--color-border)', background: 'var(--color-surface)' }}
          />
        </form>
      </div>

      {notes.length === 0 && (
        <p className="opacity-60">{query ? 'Ничего не нашлось.' : 'Пока пусто — создайте первую заметку.'}</p>
      )}
      <ul className="flex flex-col gap-2">
        {notes.map((n) => (
          <li key={n.id}>
            <Link href={`/notes/${n.id}`} className="brutal-box-flat flex items-baseline gap-3 px-3 py-2 hover:underline">
              <span className="min-w-0 flex-1 truncate font-semibold">{n.title}</span>
              <time className="tabular text-xs opacity-60">
                {fmtDayShort(n.updatedAt.toISOString().slice(0, 10))}
              </time>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
