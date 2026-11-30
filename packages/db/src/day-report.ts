import type { DayPlan, PrismaClient } from '../generated/client/index.js';

type ReportDb = Pick<PrismaClient, 'dayPlan' | 'dayPlanItem' | 'dayPlanMove' | 'comment'>;
type Plan = Pick<DayPlan, 'intention' | 'shutdownNote' | 'reportDraft' | 'reportSupplement' | 'reportSubmittedAt' | 'reportAutomatic' | 'mood'>;

export const DAY_REPORT_TEXT_LIMIT = 20000;
const dateFor = (key: string) => new Date(key + 'T00:00:00Z');
const keyOf = (date: Date) => date.toISOString().slice(0, 10);
const shift = (key: string, days: number) => keyOf(new Date(dateFor(key).getTime() + days * 86400000));
const short = (date: Date) => keyOf(date).slice(5).split('-').reverse().join('.');
const moscowDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Moscow' });
const fields = {
  intention: true, shutdownNote: true, reportDraft: true, reportSupplement: true,
  reportSubmittedAt: true, reportAutomatic: true, mood: true,
} as const;

export function validDayReportDate(key: string, now = new Date()): boolean {
  const date = dateFor(key);
  return /^\d{4}-\d{2}-\d{2}$/u.test(key) && Number.isFinite(date.getTime()) && keyOf(date) === key && key <= moscowDate.format(now);
}

export async function readDayReport(db: ReportDb, ownerId: number, key: string, existing?: Plan | null) {
  const date = dateFor(key);
  const [plan, items, moves] = await Promise.all([
    existing === undefined ? db.dayPlan.findUnique({ where: { ownerId_date: { ownerId, date } }, select: fields }) : existing,
    db.dayPlanItem.findMany({
      where: { ownerId, OR: [{ date }, { carriedFrom: date }] },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
      select: { id: true, text: true, minutes: true, date: true, carriedFrom: true, moveCount: true,
        isDone: true, cancelledAt: true, cancelReason: true },
    }),
    db.dayPlanMove.findMany({
      where: { ownerId, sourceDate: date }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { itemId: true, title: true, reason: true, destinationDate: true },
    }),
  ]);

  // Старые переносы до появления точных дат восстанавливаем с известной исходной даты.
  const moveIds = new Set(moves.map((move) => move.itemId));
  const legacy = items.filter((item) => item.moveCount > 0 && item.carriedFrom?.getTime() === date.getTime()
    && item.date.getTime() !== date.getTime() && !moveIds.has(item.id));
  const legacyComments = legacy.length ? await db.comment.findMany({
    where: { target: 'DAY_PLAN', targetId: { in: legacy.map((item) => item.id) }, deletedAt: null, body: { startsWith: '→ перенесён с ' } },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { targetId: true, body: true },
  }) : [];
  const transfers = [
    ...moves.map((move) => ({ itemId: move.itemId, title: move.title, destination: short(move.destinationDate), reason: move.reason })),
    ...legacy.map((item) => {
      const comment = legacyComments.find((entry) => entry.targetId === item.id)?.body;
      return {
        itemId: item.id, title: item.text, destination: item.moveCount === 1 ? short(item.date) : null,
        reason: comment?.match(/^→ перенесён с \d\d\.\d\d на \d\d\.\d\d: ([\s\S]+)/u)?.[1] ?? '',
      };
    }),
  ];

  const current = items.filter((item) => item.date.getTime() === date.getTime());
  const currentIds = new Set(current.map((item) => item.id));
  const latestOutgoing = new Map(transfers.filter((move) => !currentIds.has(move.itemId)).map((move) => [move.itemId, move]));
  const done = current.filter((item) => item.isDone && !item.cancelledAt);
  const open = current.filter((item) => !item.isDone && !item.cancelledAt);
  const cancelled = current.filter((item) => item.cancelledAt);
  const movedLines = [...latestOutgoing.values()].map((move) => move.title + ' — перенесено'
    + (move.destination ? ' на ' + move.destination : '') + (move.reason ? ': ' + move.reason : ''));
  const cancelLines = cancelled.map((item) => item.text + ' — отменено' + (item.cancelReason ? ': ' + item.cancelReason : ''));
  const format = (lines: string[]) => lines.map((line, index) => `${index + 1}. ${line.replace(/\s+/gu, ' ').trim()}`).join('\n');
  const planLines = new Map(current.map((item) => {
      const time = item.minutes === null ? '' : String(Math.floor(item.minutes / 60)).padStart(2, '0')
        + ':' + String(item.minutes % 60).padStart(2, '0') + ' ';
      return [item.id, time + item.text];
  }));
  for (const move of latestOutgoing.values()) planLines.set(move.itemId, move.title);
  const facts = [
    ...done.map((item) => item.text + ' — выполнено'), ...movedLines,
    ...cancelLines, ...open.map((item) => item.text + ' — без отметки, результат не указан'),
  ];
  const headline = plan?.intention?.trim();
  const fullPlan = [headline ? 'Главное — ' + headline : '', format([...planLines.values()])].filter(Boolean).join('\n');
  return {
    submittedAt: plan?.reportSubmittedAt?.toISOString() ?? null,
    published: plan?.reportSubmittedAt ? plan.shutdownNote : null,
    draft: plan?.reportDraft ?? (plan?.reportSubmittedAt ? null : plan?.shutdownNote ?? null),
    supplement: plan?.reportSupplement ?? null,
    automatic: plan?.reportAutomatic ?? false,
    mood: plan?.mood ?? null,
    intention: plan?.intention ?? null,
    planText: fullPlan ? `План на ${short(date)}\n${fullPlan}` : '',
    facts: format(facts),
    openCount: open.length,
    resolved: done.length + latestOutgoing.size + cancelled.length,
  };
}

export type DayReportView = Awaited<ReturnType<typeof readDayReport>>;

export function composeDayReport(facts: string, supplement: string) {
  const note = supplement.trim();
  return facts ? ['Итоги по отметкам плана', facts, note ? `Дополнение\n${note}` : ''].filter(Boolean).join('\n\n') : note;
}

export async function saveDayReportDraft(db: ReportDb, ownerId: number, key: string, note: string, mood: number | null) {
  const date = dateFor(key);
  await db.dayPlan.upsert({
    where: { ownerId_date: { ownerId, date } },
    create: { ownerId, date, reportDraft: note.trim(), mood },
    update: { reportDraft: note.trim(), ...(mood === null ? {} : { mood }) },
  });
}

export async function storeSubmittedDayReport(
  db: ReportDb, ownerId: number, key: string, text: string, mood: number | null,
  now = new Date(), reportSupplement: string | null = null,
) {
  const date = dateFor(key);
  const details = {
    status: 'REVIEWED' as const, shutdownNote: text, reportDraft: null, reportSupplement,
    reportAutomatic: false, reviewedAt: now,
  };
  const created = await db.dayPlan.createMany({
    data: [{ ownerId, date, ...details, mood, reportSubmittedAt: now }], skipDuplicates: true,
  });
  if (created.count) return;
  const data = { ...details, ...(mood === null ? {} : { mood }) };
  // Первая ручная сдача имеет собственное время, последующие правки его сохраняют.
  const first = await db.dayPlan.updateMany({
    where: { ownerId, date, OR: [{ reportSubmittedAt: null }, { reportAutomatic: true }] },
    data: { ...data, reportSubmittedAt: now },
  });
  if (!first.count) await db.dayPlan.update({ where: { ownerId_date: { ownerId, date } }, data });
}

/** Обновляет автоотчёт завершившегося дня, в том числе после поздней правки плана. */
export async function refreshAutomaticDayReport(db: ReportDb, ownerId: number, key: string, now = new Date()): Promise<number> {
  if (key >= moscowDate.format(now)) return 0;
  const date = dateFor(key);
  const where = { ownerId_date: { ownerId, date } };
  for (let attempt = 0; attempt < 2; attempt++) {
    const current = await db.dayPlan.findUnique({ where, select: fields });
    if (current?.reportSubmittedAt && !current.reportAutomatic) return 0;
    const report = await readDayReport(db, ownerId, key, current);
    if (!report.facts && !current?.reportAutomatic) return 0;
    const shutdownNote = 'Автоотчёт по отметкам плана\n' + (report.facts || 'На эту дату нет пунктов плана.');
    if (current?.reportAutomatic && current.shutdownNote === shutdownNote) return 0;
    const data = {
      shutdownNote, reportAutomatic: true, reportSupplement: null,
      reportSubmittedAt: current?.reportSubmittedAt ?? now, status: 'REVIEWED' as const, reviewedAt: now,
    };
    if (!current) {
      const created = await db.dayPlan.createMany({ data: [{ ownerId, date, ...data }], skipDuplicates: true });
      if (created.count) return created.count;
      continue;
    }
    const written = await db.dayPlan.updateMany({
      where: { ownerId, date, reportSubmittedAt: current.reportSubmittedAt,
        reportAutomatic: current.reportAutomatic, shutdownNote: current.shutdownNote, reportDraft: current.reportDraft },
      data: {
        ...data,
        ...(!current.reportSubmittedAt && current.reportDraft == null && current.shutdownNote
          ? { reportDraft: current.shutdownNote } : {}),
      },
    });
    if (written.count) return written.count;
  }
  return 0;
}

export async function runAutomaticDayReports(db: ReportDb, today: string, now: Date) {
  const last = shift(today, -1);
  const recent = shift(today, -3);
  const range = { gte: dateFor(recent), lte: dateFor(last) };
  const [outcomes, moves, reports] = await Promise.all([
    db.dayPlanItem.findMany({
      where: { owner: { isActive: true }, OR: [
        { date: range },
        { carriedFrom: range },
      ] },
      select: { ownerId: true, date: true, carriedFrom: true },
    }),
    db.dayPlanMove.findMany({ where: { sourceDate: range, owner: { isActive: true } }, select: { ownerId: true, sourceDate: true } }),
    db.dayPlan.findMany({
      where: { date: range, reportSubmittedAt: { not: null }, owner: { isActive: true } },
      select: { ownerId: true, date: true, reportAutomatic: true },
    }),
  ]);
  const targets = new Map<string, { ownerId: number; key: string }>();
  const existing = new Map(reports.map((report) => [report.ownerId + ':' + keyOf(report.date), report]));
  const add = (ownerId: number, date: Date | null) => {
    if (!date) return;
    const key = keyOf(date);
    if (key >= recent && key <= last) targets.set(ownerId + ':' + key, { ownerId, key });
  };
  for (const item of outcomes) {
    add(item.ownerId, item.date);
    add(item.ownerId, item.carriedFrom);
  }
  for (const move of moves) add(move.ownerId, move.sourceDate);
  for (const report of reports) if (report.reportAutomatic) add(report.ownerId, report.date);

  let saved = 0;
  for (const [id, { ownerId, key }] of targets) {
    if (existing.get(id)?.reportAutomatic === false) continue;
    saved += await refreshAutomaticDayReport(db, ownerId, key, now);
  }
  return saved;
}
