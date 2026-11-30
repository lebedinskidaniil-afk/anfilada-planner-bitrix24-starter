import { describe, expect, it } from 'vitest';

import { dedupeEventCopies, groupDuplicates } from './dedup.js';

/** Копии одной встречи в календарях участников (как отдаёт Битрикс). */
const copy = (bitrixId: number, parentId: number | null, ownerId: number | null) => ({
  bitrixId,
  parentId,
  ownerId,
});

describe('dedupeEventCopies', () => {
  it('схлопывает копии встречи по PARENT_ID в одну', () => {
    // Оригинал и четыре календарные копии синтетического события.
    const events = [
      copy(60001, 60001, 201),
      copy(60002, 60001, 202),
      copy(60003, 60001, 203),
      copy(60004, 60001, 204),
      copy(60005, 60001, 205),
    ];
    const out = dedupeEventCopies(events, 203);
    expect(out).toHaveLength(1);
    expect(out[0]!.bitrixId).toBe(60003); // копия из календаря самого зрителя
  });

  it('без своей копии показывает оригинал', () => {
    const events = [copy(60002, 60001, 202), copy(60001, 60001, 201)];
    const out = dedupeEventCopies(events, 203);
    expect(out).toHaveLength(1);
    expect(out[0]!.bitrixId).toBe(60001);
  });

  it('разные встречи не слипаются, одиночные события проходят как есть', () => {
    const events = [
      copy(60010, 60010, 201),
      copy(60011, 60010, 203),
      copy(60012, null, 203), // обычное событие без PARENT_ID
      copy(60001, 60001, 201),
    ];
    const out = dedupeEventCopies(events, 203).map((e) => e.bitrixId);
    expect(out.sort()).toEqual([60011, 60001, 60012].sort());
  });
});

const task = (
  bitrixId: number,
  title: string,
  deadline: string | null,
  opts: { parentId?: number | null; status?: number } = {},
) => ({
  bitrixId,
  title,
  deadline: deadline ? new Date(deadline) : null,
  parentId: opts.parentId ?? null,
  status: opts.status ?? 2,
});

describe('groupDuplicates', () => {
  it('«рассылка» одной задачи нескольким людям слипается в одну группу', () => {
    const tasks = [
      task(1, 'Согласование мероприятий', '2026-10-25T15:00:00Z'),
      task(2, 'Согласование мероприятий', '2026-10-25T15:00:00Z'),
      task(3, 'Согласование мероприятий', '2026-10-25T15:00:00Z'),
      task(4, 'Другая задача', '2026-10-25T15:00:00Z'),
    ];
    const groups = groupDuplicates(tasks);
    expect(groups).toHaveLength(2);
    expect(groups[0]!.copies).toHaveLength(3);
    expect(groups[1]!.copies).toHaveLength(1);
  });

  it('одинаковые названия у подзадач РАЗНЫХ родителей не слипаются', () => {
    const tasks = [
      task(1, 'Проверка макета', '2026-11-01T15:00:00Z', { parentId: 100 }),
      task(2, 'Проверка макета', '2026-11-01T15:00:00Z', { parentId: 200 }),
    ];
    expect(groupDuplicates(tasks)).toHaveLength(2);
  });

  it('разные дедлайны не слипаются, main — первая незавершённая копия', () => {
    const tasks = [
      task(1, 'Отчёт', '2026-10-25T15:00:00Z', { status: 5 }),
      task(2, 'Отчёт', '2026-10-25T16:00:00Z', { status: 2 }), // тот же день
      task(3, 'Отчёт', '2026-10-26T15:00:00Z'), // другой день
    ];
    const groups = groupDuplicates(tasks);
    expect(groups).toHaveLength(2);
    expect(groups[0]!.copies).toHaveLength(2);
    expect(groups[0]!.main.bitrixId).toBe(2);
  });
});
