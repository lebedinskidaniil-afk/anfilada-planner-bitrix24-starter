/** «Повестка»: лента ближайших событий на 30 дней, сгруппированная по дням. */

import Link from 'next/link';

import { requireUserId } from '../../../lib/auth.js';
import { itemsForRange, kindColorVar, KIND_LABEL } from '../../../lib/events.js';
import { dateToKey, fmtDayTitle, fmtTime, keyToUtcStart, shiftKey, todayKey } from '../../../lib/msk.js';

export const dynamic = 'force-dynamic';

export default async function AgendaPage() {
  const ownerId = await requireUserId();
  const today = todayKey();
  const items = await itemsForRange(ownerId, keyToUtcStart(today), keyToUtcStart(shiftKey(today, 30)));

  const groups = new Map<string, typeof items>();
  for (const i of items) {
    const k = dateToKey(i.startAt);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k)!.push(i);
  }

  return (
    <div className="max-w-3xl">
      <h1 className="mb-4 text-xl font-bold" style={{ fontFamily: 'var(--font-display)' }}>
        Повестка · 30 дней
      </h1>
      {groups.size === 0 && <p className="opacity-60">Впереди пусто.</p>}
      <div className="flex flex-col gap-4">
        {[...groups.entries()].map(([k, dayItems]) => (
          <section key={k} className="brutal-box p-4">
            <Link href={`/day/${k}`} className="brutal-caps mb-2 block hover:underline">
              {fmtDayTitle(k)}
            </Link>
            <ul className="flex flex-col gap-1.5">
              {dayItems.map((i) => (
                <li key={i.id} className="flex items-baseline gap-3 text-sm">
                  <time className="tabular w-12 shrink-0 font-bold">
                    {i.isAllDay ? '—' : fmtTime(i.startAt)}
                  </time>
                  <span
                    className="brutal-caps shrink-0 px-1"
                    style={{ background: kindColorVar(i.kind), color: 'var(--color-on-accent)', border: 'var(--border-width-hair) solid var(--color-border)' }}
                  >
                    {KIND_LABEL[i.kind]}
                  </span>
                  <span className="min-w-0 truncate">{i.title}</span>
                  {i.location && <span className="shrink-0 text-xs opacity-60">{i.location}</span>}
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}
