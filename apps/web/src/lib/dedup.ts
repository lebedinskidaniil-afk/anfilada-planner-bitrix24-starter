/**
 * Схлопывание дублей — чистые функции без БД (покрыты тестами).
 *
 * Два разных явления с одним лекарством:
 *  - встречи календаря: Битрикс заводит копию события в календаре КАЖДОГО
 *    участника (свой ID, общий PARENT_ID) — человеку показываем одну;
 *  - задачи-«рассылки»: одна задача поставлена нескольким людям отдельными
 *    копиями (одинаковые название и дедлайн, разные ответственные) — в
 *    списке показываем одну строку со всеми ответственными.
 * Данные Битрикса не трогаем — группировка только в отображении.
 */

/** Из копий встречи выбрать одну: копию самого зрителя → оригинал → первую. */
export function dedupeEventCopies<
  T extends { bitrixId: number; parentId: number | null; ownerId: number | null },
>(events: T[], viewerId: number): T[] {
  const byParent = new Map<number, T>();
  const rank = (e: T, key: number) => (e.ownerId === viewerId ? 2 : e.bitrixId === key ? 1 : 0);
  for (const e of events) {
    const key = e.parentId ?? e.bitrixId;
    const cur = byParent.get(key);
    if (!cur || rank(e, key) > rank(cur, key)) byParent.set(key, e);
  }
  return [...byParent.values()];
}

export interface DuplicateGroup<T> {
  /** Представитель группы: первая незавершённая копия, иначе первая. */
  main: T;
  /** Все копии, включая main, в исходном порядке. */
  copies: T[];
}

type TaskLike = {
  bitrixId: number;
  title: string;
  deadline: Date | null;
  parentId: number | null;
  status: number;
};

/**
 * Сгруппировать задачи-дубли по (название + день дедлайна + родитель).
 * parentId в ключе, чтобы одноимённые подзадачи РАЗНЫХ родителей не
 * слипались; «рассылки» (parentId null) и подзадачи одного родителя —
 * слипаются, это и есть случай заказчика. Порядок входного списка
 * сохраняется (группа стоит там, где её первая копия).
 */
export function groupDuplicates<T extends TaskLike>(tasks: T[]): Array<DuplicateGroup<T>> {
  const byKey = new Map<string, T[]>();
  const order: string[] = [];
  for (const t of tasks) {
    const day = t.deadline ? t.deadline.toISOString().slice(0, 10) : '';
    const key = `${t.title.trim().toLowerCase()}|${day}|${t.parentId ?? 0}`;
    const bucket = byKey.get(key);
    if (bucket) bucket.push(t);
    else {
      byKey.set(key, [t]);
      order.push(key);
    }
  }
  return order.map((key) => {
    const copies = byKey.get(key)!;
    const main = copies.find((c) => c.status !== 5) ?? copies[0]!;
    return { main, copies };
  });
}
