

import { coordinationPersonDay } from './coordination.js';
import type { DayKey } from './msk.js';

function buildFacts(days: Awaited<ReturnType<typeof coordinationPersonDay>>[]): string {
  const lines: string[] = [];
  for (const d of days) {
    const open = d.items.filter((i) => !i.done && !i.cancelled);
    const done = d.items.filter((i) => i.done);
    lines.push(`\n=== ${d.key} · отчёт: ${d.report.state}${d.report.submittedAt ? ` (${d.report.submittedAt.slice(11, 16)})` : ''}`);
    lines.push(`выполнено ${done.length}/${d.items.filter((i) => !i.cancelled).length}`);
    for (const i of d.items) {
      const flags = [
        i.done ? 'готово' : i.cancelled ? `ОТМЕНЁН: ${i.cancelReason ?? ''}` : 'НЕ выполнен',
        i.carriedFrom ? `перенесён с ${i.carriedFrom} (${i.moveCount}×)` : '',
      ]
        .filter(Boolean)
        .join('; ');
      lines.push(`- ${i.text.slice(0, 120)} [${flags}]`);
      for (const c of i.comments.slice(-2)) lines.push(`  💬 ${c.author}: ${c.body.slice(0, 120)}`);
    }
    if (d.report.note) lines.push(`отчёт: ${d.report.note.slice(0, 600)}`);
  }
  return lines.join('\n').slice(0, 7000);
}

function deterministicSummary(days: Awaited<ReturnType<typeof coordinationPersonDay>>[]): string {
  let total = 0;
  let done = 0;
  let nomads = 0;
  let noReport = 0;
  for (const d of days) {
    const act = d.items.filter((i) => !i.cancelled);
    total += act.length;
    done += act.filter((i) => i.done).length;
    nomads += d.items.filter((i) => i.moveCount >= 2).length;
    if (d.report.state === 'none') noReport++;
  }
  return [
    `Выполнение за период: ${done}/${total}${total ? ` (${Math.round((done / total) * 100)}%)` : ''}.`,
    nomads ? `Пункты, переносимые 2+ раза: ${nomads} — требуют внимания.` : null,
    noReport ? `Дней без отчёта: ${noReport}.` : null,
  ]
    .filter(Boolean)
    .join(' ');
}

export async function analyzePerson(userId: number, keys: DayKey[]): Promise<string> {
  const days = [];
  for (const k of keys) days.push(await coordinationPersonDay(userId, k));
  const facts = buildFacts(days);
  const fallback = deterministicSummary(days);

  const key = process.env.OPENROUTER_API_KEY;
  if (!key) return fallback;
  try {
    const baseUrl = process.env.OPENROUTER_BASE_URL ?? 'https://openrouter.ai/api/v1';
    const model = process.env.OPENROUTER_MODEL ?? 'google/gemini-2.5-flash-lite';
    const res = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      signal: AbortSignal.timeout(30_000),
      headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        model,
        max_tokens: 800,
        temperature: 0.2,
        messages: [
          {
            role: 'system',
            content:
              'Ты — координатор исполнительного директора. По фактуре планов/отчётов сотрудника дай ПЛОТНУЮ сводку на русском, максимум 8 строк: 1) что сделано/не сделано и почему (из причин переносов/комментариев); 2) хронические переносы и зависшие пункты; 3) дисциплина отчётов; 4) одна конкретная рекомендация руководителю. Без воды, цифры — из фактуры, ничего не выдумывай.',
          },
          { role: 'user', content: `Сотрудник (фактура по дням):\n${facts}` },
        ],
      }),
    });
    if (!res.ok) return fallback;
    const data = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
    return data.choices?.[0]?.message?.content?.trim() || fallback;
  } catch {
    return fallback;
  }
}
