/** Чистый разбор текста планов/отчётов (без БД и LLM — покрыт тестами).
 * Конвенции статусов — из их Google-таблицы координации:
 * «выполнено», «сделано», «закрыто», «+» = готово;
 * «частично», «в работе», «выполняется», «+-» = частично;
 * «не выполнено», «не успел», «перенос» = не сделано. */

export interface MatchResult {
  id: string;
  status: 'done' | 'partial' | 'none';
  note?: string;
}

/** Текст → пункты: нумерация/маркеры срезаются, пустые строки — разделители. */
export function splitPlanText(text: string): string[] {
  return text
    .split('\n')
    .map((l) => l.replace(/^\s*(?:\d+[.,)]\s*|[-*•·]\s*)/, '').trim())
    .filter((l) => l.length > 2)
    .slice(0, 30);
}

function norm(s: string): string {
  return s.toLowerCase().replaceAll('ё', 'е').replace(/[^a-zа-я0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
}

/** Эвристика без LLM: строка отчёта → пункт по префиксному сходству. */
export function heuristicMatch(
  items: Array<{ id: string; text: string }>,
  reportLines: string[],
): MatchResult[] {
  const results: MatchResult[] = [];
  for (const line of reportLines) {
    const nl = norm(line);
    if (!nl) continue;
    let best: { id: string; score: number } | null = null;
    for (const it of items) {
      const ni = norm(it.text);
      const prefix = ni.slice(0, 25);
      let score = 0;
      if (prefix && nl.includes(prefix)) score = prefix.length;
      else {
        const words = ni.split(' ').filter((w) => w.length > 3);
        score = words.filter((w) => nl.includes(w)).length;
        if (score < 2) score = 0;
      }
      if (score > 0 && (!best || score > best.score)) best = { id: it.id, score };
    }
    if (!best) continue;
    // Порядок важен: «не выполнено» содержит «выполнено», «+-» содержит «+».
    const raw = line.trim();
    let status: MatchResult['status'] = 'done';
    if (/частич|в работе|выполняется/.test(nl) || /\+\s*-/.test(raw)) status = 'partial';
    else if (/не выполнен|не сделан|не успел|перенос/.test(nl)) status = 'none';
    results.push({ id: best.id, status, note: raw.slice(0, 300) });
  }
  return results;
}


function outcome(raw: string): Omit<MatchResult, 'id'> | null {
  const text = raw.trim();
  const normalized = norm(text);
  const move = /^(?:перенос(?: на следующий рабочий день)?|переношу(?: на следующий рабочий день)?)\s*[:—–]\s*(.+)$/iu.exec(text);
  if (move?.[1]?.trim()) return { status: 'none', note: move[1].trim() };
  if (/^(?:частич|в работе|выполняется)/u.test(normalized) || /^\+\s*-/u.test(text)) {
    return { status: 'partial', note: text.slice(0, 300) };
  }
  if (/^(?:не выполн|не сдел|не закрыл|не успел|не готов|перенос|перенош|без результата|отмен)/u.test(normalized)) {
    return { status: 'none' };
  }
  const affirmative = /^(?:выполнен[оаы]?|выполнил[аи]?|сделан[оаы]?|сделал[аи]?|закрыт[оаы]?|закрыл[аи]?|завершен[оаы]?|завершил[аи]?|готов[оаы]?)(?: |$)/u;
  const unfinished = /(?:^| )(?:не |частич|остал|в работе|требу|перенос|перенош|необходим|додела|отмен)/u;
  if (affirmative.test(normalized) || /^[+✓✅](?:\s|$)/u.test(text)) {
    return { status: unfinished.test(normalized) || /\d+\s*%/u.test(text) ? 'none' : 'done' };
  }
  return null;
}

/** Применяем изменения к плану по однозначному названию и явному результату. */
export function explicitReportMatches(items: Array<{ id: string; text: string }>, text: string): MatchResult[] {
  const matches = new Map<string, MatchResult>();
  const disputed = new Set<string>();
  const subjectOf = (value: string) => norm(value.replace(/^\s*\d{1,2}:\d{2}\s+/u, ''));
  const byTitle = new Map<string, string[]>();
  for (const item of items) {
    const title = subjectOf(item.text);
    const ids = byTitle.get(title) ?? [];
    ids.push(item.id);
    byTitle.set(title, ids);
  }

  for (const raw of text.split(/\r?\n/u)) {
    const line = raw.replace(/^\s*(?:\d+[.),]\s+|[-*•]\s+)/u, '').trim();
    const candidates = new Map<string, Omit<MatchResult, 'id'>>();
    const compare = (subject: string, status: string) => {
      const ids = byTitle.get(subjectOf(subject));
      if (ids?.length !== 1) return;
      const resolved = outcome(status);
      if (resolved) candidates.set(ids[0]!, resolved);
    };
    const start = /^\[?([+✓✅])\]?\s*(.+)$/u.exec(line);
    if (start) compare(start[2]!, start[1]!);
    const end = /^(.*?)\s*([+✓✅])$/u.exec(line);
    if (end) compare(end[1]!, end[2]!);
    for (const breakAt of line.matchAll(/\s+[—–-]\s+|:\s+|,\s+/gu)) {
      const title = line.slice(0, breakAt.index);
      const status = line.slice(breakAt.index + breakAt[0].length);
      compare(title, status);
      compare(status, title);
    }
    const plainSuffix = /^(.*?)\s+(выполнено|сделано|готово|закрыто|не выполнено|не сделано)\.?$/iu.exec(line);
    if (plainSuffix) compare(plainSuffix[1]!, plainSuffix[2]!);
    if (candidates.size !== 1) continue;
    const [id, status] = [...candidates][0]!;
    const prior = matches.get(id);
    if (prior && (prior.status !== status.status || prior.note !== status.note)) disputed.add(id);
    matches.set(id, { id, ...status });
  }
  return [...matches.values()].filter((match) => !disputed.has(match.id));
}
