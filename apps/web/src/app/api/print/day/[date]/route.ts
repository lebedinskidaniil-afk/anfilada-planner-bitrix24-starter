/**
 * PDF «План на день» — генерируется на сервере и сразу скачивается.
 *
 * Зачем так: страница печати открывалась новой вкладкой ВНЕ iframe портала,
 * куда партиционированная cookie сессии не передаётся — пользователи
 * видели заглушку. Скачивание же идёт из самого iframe (cookie на месте),
 * и человек сразу получает готовый файл, без Ctrl+P.
 *
 * Рисуем pdfkit'ом в стиле дизайн-системы: чёрные рамки, жёсткая линия
 * под шапкой, клетки под ручку. Шрифты IBM Plex (кириллица) — в assets.
 */

import { prisma } from '@planner/db';

import { getSessionContextOrNull } from '../../../../../lib/auth.js';
import { itemsForDay, KIND_LABEL, tasksForDay } from '../../../../../lib/events.js';
import { fmtDayTitle, fmtTime } from '../../../../../lib/msk.js';
import { opListPlanItems } from '../../../../../lib/planner-ops.js';
import { createPlannerPdf, pdfAttachment } from '../../../../../lib/print-pdf.js';

export const dynamic = 'force-dynamic';

const DAY_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;

const INK = '#0a0a0a';
const MUTED = '#5c5a53';
const LINE = '#c9c4b4';
const ACCENT = '#ffd93d';

const mm = (m: number) =>
  `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

export async function GET(
  req: Request,
  { params }: { params: Promise<{ date: string }> },
): Promise<Response> {
  const ctx = await getSessionContextOrNull();
  if (!ctx) return new Response('нужен вход через Битрикс', { status: 401 });
  const ownerId = ctx.effectiveUserId;

  const { date } = await params;
  if (!DAY_KEY_RE.test(date)) return new Response('дата: YYYY-MM-DD', { status: 400 });

  const [items, tasks, planItems, dayPlan, owner] = await Promise.all([
    itemsForDay(ownerId, date),
    tasksForDay(ownerId, date),
    opListPlanItems(ownerId, date),
    prisma.dayPlan.findUnique({
      where: { ownerId_date: { ownerId, date: new Date(`${date}T00:00:00.000Z`) } },
    }),
    prisma.bitrixUser.findUnique({
      where: { bitrixId: ownerId },
      select: { name: true, lastName: true },
    }),
  ]);

  const { doc, finish } = createPlannerPdf({ margins: { top: 48, bottom: 48, left: 52, right: 52 } });

  const left = doc.page.margins.left;
  const right = doc.page.width - doc.page.margins.right;
  const width = right - left;

  /* ---------- Шапка ---------- */
  doc.font('mono').fontSize(8).fillColor(MUTED);
  doc.text('ПЛАН НА ДЕНЬ', left, doc.y, { continued: true });
  doc.text(owner ? `${owner.name.trim()} ${owner.lastName}`.toUpperCase() : '', { align: 'right' });
  doc.moveDown(0.4);
  doc.font('bold').fontSize(22).fillColor(INK).text(fmtDayTitle(date), left);
  doc.moveDown(0.3);
  doc.lineWidth(2.5).moveTo(left, doc.y).lineTo(right, doc.y).strokeColor(INK).stroke();
  doc.moveDown(0.8);

  const sectionTitle = (t: string) => {
    doc.moveDown(0.5);
    doc.font('mono').fontSize(8.5).fillColor(INK).text(t.toUpperCase(), left, doc.y, { characterSpacing: 1 });
    doc.moveDown(0.15);
    doc.lineWidth(0.7).moveTo(left, doc.y).lineTo(right, doc.y).strokeColor(LINE).stroke();
    doc.moveDown(0.45);
  };

  const checkbox = (x: number, y: number, size = 10) => {
    doc.lineWidth(1.6).rect(x, y, size, size).strokeColor(INK).stroke();
  };

  /* ---------- Главное на день ---------- */
  sectionTitle('Главное на день');
  if (dayPlan?.intention) {
    const h = doc.font('bold').fontSize(12).heightOfString(dayPlan.intention, { width: width - 16 });
    doc.rect(left, doc.y - 3, Math.min(width, doc.widthOfString(dayPlan.intention) + 16), h + 9)
      .fillColor(ACCENT).fill();
    doc.rect(left, doc.y - 3, Math.min(width, doc.widthOfString(dayPlan.intention) + 16), h + 9)
      .lineWidth(1.4).strokeColor(INK).stroke();
    doc.fillColor(INK).text(dayPlan.intention, left + 8, doc.y + 1, { width: width - 16 });
    doc.moveDown(0.5);
  } else {
    doc.lineWidth(0.8).moveTo(left, doc.y + 14).lineTo(right, doc.y + 14).strokeColor(LINE).stroke();
    doc.y += 22;
  }

  /* ---------- План списком ---------- */
  sectionTitle('План');
  const planRows = [...planItems.map((p) => ({ time: p.minutes !== null ? mm(p.minutes) : null, text: p.text, done: p.isDone }))];
  const emptyRows = Math.max(0, 8 - planRows.length);
  for (const row of planRows) {
    const y = doc.y;
    checkbox(left, y + 1);
    if (row.done) {
      doc.font('bold').fontSize(9).fillColor(INK).text('x', left + 2.6, y + 1.5, { lineBreak: false });
    }
    let x = left + 18;
    if (row.time) {
      doc.font('mono').fontSize(10).fillColor(INK).text(row.time, x, y, { lineBreak: false });
      x += 38;
    }
    doc.font('sans').fontSize(10.5).fillColor(row.done ? MUTED : INK)
      .text(row.text, x, y, { width: right - x, strike: row.done });
    doc.moveDown(0.45);
  }
  for (let i = 0; i < emptyRows; i++) {
    const y = doc.y;
    checkbox(left, y + 1);
    doc.lineWidth(0.8).moveTo(left + 18, y + 11).lineTo(right, y + 11).strokeColor(LINE).stroke();
    doc.y = y + 19;
  }

  /* ---------- События по времени ---------- */
  sectionTitle('События по времени');
  if (items.length === 0) {
    doc.font('sans').fontSize(10).fillColor(MUTED).text('Нет событий.', left);
    doc.moveDown(0.2);
  }
  for (const i of items) {
    const t = i.isAllDay ? 'весь день' : `${fmtTime(i.startAt)}–${fmtTime(i.endAt)}`;
    const titleW = width - 92 - 70;
    // Высоту строки диктует обёрнутое название: подпись типа рисуется
    // последней и оставляет курсор на высоте одной строки — без явного
    // doc.y длинное название наезжало на следующее событие.
    doc.font('bold').fontSize(10.5);
    const rowH = Math.max(doc.heightOfString(i.title, { width: titleW }), 13);
    if (doc.y + rowH > doc.page.height - doc.page.margins.bottom - 16) doc.addPage();
    const y = doc.y;
    doc.font('mono').fontSize(10).fillColor(INK).text(t, left, y, { lineBreak: false });
    doc.font('bold').fontSize(10.5).fillColor(INK)
      .text(i.title, left + 92, y, { width: titleW, lineBreak: true, continued: false });
    doc.font('mono').fontSize(7.5).fillColor(MUTED)
      .text(KIND_LABEL[i.kind].toUpperCase(), right - 66, y + 2, { width: 66, align: 'right' });
    doc.y = y + rowH;
    doc.moveDown(0.25);
    doc.lineWidth(0.6).moveTo(left, doc.y).lineTo(right, doc.y).strokeColor(LINE).stroke();
    doc.moveDown(0.35);
  }

  /* ---------- Задачи ---------- */
  sectionTitle('Задачи');
  if (tasks.length === 0) {
    doc.font('sans').fontSize(10).fillColor(MUTED).text('Нет задач на день.', left);
  }
  for (const t of tasks) {
    const y = doc.y;
    checkbox(left, y + 1);
    const deadline = t.deadline ? `  · до ${fmtTime(t.deadline)}` : '';
    doc.font('sans').fontSize(10.5).fillColor(INK)
      .text(t.title + deadline, left + 18, y, { width: width - 18 });
    doc.moveDown(0.45);
  }

  /* ---------- Заметки ---------- */
  sectionTitle('Заметки');
  for (let i = 0; i < 5; i++) {
    doc.lineWidth(0.8).moveTo(left, doc.y + 14).lineTo(right, doc.y + 14).strokeColor(LINE).stroke();
    doc.y += 22;
  }

  // Футер — только если остаёмся на этой же странице (иначе pdfkit
  // заводит пустой второй лист ради одной строки).
  if (doc.y < doc.page.height - 70) {
    doc.font('mono').fontSize(7).fillColor(MUTED)
      .text('ПЛАННЕР', left, doc.page.height - 56, { characterSpacing: 1, lineBreak: false });
  }

  return pdfAttachment(await finish(), `plan-${date}.pdf`);
}
