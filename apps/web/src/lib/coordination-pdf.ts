import type { coordinationPrintData } from './coordination.js';
import type { ReportState } from './coordination-calendar.js';
import { dateToKey, fmtDayShort, fmtDayTitle, fmtTime, type DayKey } from './msk.js';
import { createPlannerPdf } from './print-pdf.js';

type Snapshot = Awaited<ReturnType<typeof coordinationPrintData>>;
type Font = 'sans' | 'bold' | 'mono';
type Mark = 'open' | 'done' | 'cancelled';

interface Line {
  text: string;
  font: Font;
  size: number;
  indent: number;
  muted: boolean;
  mark?: Mark;
}

interface Card {
  name: string;
  dept: string;
  status?: string;
  lines: Line[];
}

const INK = '#191e1c';
const MUTED = '#4c5652';
const HAIR = '#bec7c2';
const PAGE_MARGINS = { top: 35, bottom: 40, left: 36, right: 36 };
const CARD_GAP = 8;
const REPORT_LABEL: Record<ReportState, string> = {
  ontime: 'Сдан вовремя',
  late: 'Сдан с опозданием',
  none: 'Не сдан',
  pending: 'Срок не наступил',
};

const lineHeight = ({ size }: Line) => size + 2.8;

function printable(value: string) {
  return value.replace(/✅/gu, '+').replace(/❌/gu, '×').replace(/⚠/gu, '!').replace(/\uFE0F/gu, '');
}

function wrap(doc: PDFKit.PDFDocument, text: string, width: number): string[] {
  const lines: string[] = [];
  for (const paragraph of printable(text).replace(/\r\n?/gu, '\n').split('\n')) {
    if (!paragraph.trim()) {
      if (lines.length && lines[lines.length - 1] !== '') lines.push('');
      continue;
    }
    let current = '';
    for (const word of paragraph.trim().split(/\s+/u)) {
      const combined = current ? current + ' ' + word : word;
      if (doc.widthOfString(combined) <= width) {
        current = combined;
        continue;
      }
      if (current) lines.push(current);
      if (doc.widthOfString(word) <= width) {
        current = word;
        continue;
      }
      current = '';
      for (const letter of word) {
        if (current && doc.widthOfString(current + letter) > width) {
          lines.push(current);
          current = '';
        }
        current += letter;
      }
    }
    if (current) lines.push(current);
  }
  if (lines[lines.length - 1] === '') lines.pop();
  return lines;
}

function clock(minutes: number): string {
  return String(Math.floor(minutes / 60)).padStart(2, '0') + ':' + String(minutes % 60).padStart(2, '0');
}

export async function renderCoordinationPdf(snapshot: Snapshot): Promise<Buffer> {
  const { doc, finish } = createPlannerPdf({
    autoFirstPage: false,
    margins: PAGE_MARGINS,
    info: { Title: 'Координация · ' + snapshot.planKey },
  });

  const participants = snapshot.rows.length;
  let sheet = 0;
  let pageWidth = 0;
  let pageHeight = 0;
  let top = 0;
  let bottom = 0;
  let y = 0;

  const startSheet = (title: string, key: DayKey | null, context: string) => {
    doc.addPage();
    sheet++;
    pageWidth = doc.page.width - PAGE_MARGINS.left - PAGE_MARGINS.right;
    pageHeight = doc.page.height;
    const left = PAGE_MARGINS.left;
    const right = left + pageWidth;
    const headerY = PAGE_MARGINS.top;
    doc.font('mono').fontSize(8.2).fillColor(MUTED)
      .text('КООРДИНАЦИЯ', left, headerY, { lineBreak: false });
    if (key) {
      const year = key.slice(0, 4) + ' · МСК';
      doc.text(year, right - doc.widthOfString(year), headerY, { lineBreak: false });
    }
    doc.font('bold').fontSize(24).fillColor(INK).text(title, left, headerY + 13, { lineBreak: false });
    doc.font('sans').fontSize(11.5).fillColor(INK)
      .text(key ? fmtDayTitle(key) : 'Предыдущий рабочий день не определён', left, headerY + 43, { lineBreak: false });
    doc.moveTo(left, headerY + 63).lineTo(right, headerY + 63).lineWidth(2).strokeColor(INK).stroke();
    doc.font('sans').fontSize(9.5).fillColor(MUTED).text(context, left, headerY + 72, { lineBreak: false });

    top = headerY + 94;
    bottom = pageHeight - 57;
    y = top;
    doc.moveTo(left, bottom + 7).lineTo(right, bottom + 7).lineWidth(0.55).strokeColor(HAIR).stroke();
    doc.font('mono').fontSize(8).fillColor(MUTED).text('ПЛАННЕР · УТРЕННЕЕ СОБРАНИЕ', left, bottom + 15, { lineBreak: false });
    const pageLabel = 'Лист ' + sheet;
    doc.text(pageLabel, right - doc.widthOfString(pageLabel), bottom + 15, { lineBreak: false });
  };

  const makeLines = (text: string, font: Font, size: number, width: number, muted = false, indent = 0, mark?: Mark): Line[] => {
    doc.font(font).fontSize(size);
    return wrap(doc, text, width - indent).map((part, i) => ({
      text: part,
      font,
      size,
      indent,
      muted,
      mark: i === 0 ? mark : undefined,
    }));
  };

  function renderSection(title: string, key: DayKey | null, context: string, buildCards: () => Card[]) {
    startSheet(title, key, context);
    const textWidth = pageWidth - 4;
    const cards = buildCards();
    const header = (card: Card, continued = false) => {
      const heading = card.dept && card.dept !== card.name ? card.dept + ' · ' + card.name : card.name;
      const suffix = continued ? ' · продолжение' : '';
      return [
        ...makeLines(heading + suffix, 'bold', 11, textWidth),
        ...(card.status ? makeLines(card.status, 'bold', 9, textWidth, true) : []),
      ];
    };

    function nextPage() {
      startSheet(title, key, context + ' · продолжение');
    }

    function drawLines(lines: Line[], x: number) {
      for (const line of lines) {
        if (line.mark) {
          const box = 7;
          const checkY = y + 2;
          doc.rect(x, checkY, box, box).lineWidth(0.75).strokeColor(MUTED).stroke();
          if (line.mark === 'done') {
            doc.moveTo(x + 1.5, checkY + 3.4).lineTo(x + 3.1, checkY + 5.1)
              .lineTo(x + 5.8, checkY + 1.8).lineWidth(0.9).strokeColor(INK).stroke();
          } else if (line.mark === 'cancelled') {
            doc.moveTo(x + 1, checkY + 5.8).lineTo(x + 6, checkY + 1.2).lineWidth(0.75).strokeColor(MUTED).stroke();
          }
        }
        doc.font(line.font).fontSize(line.size).fillColor(line.muted ? MUTED : INK)
          .text(line.text, x + line.indent, y, { lineBreak: false });
        y += lineHeight(line);
      }
    }

    const heightOf = (lines: Line[]) => lines.reduce((total, line) => total + lineHeight(line), 0);
    const groups = cards.map((card) => {
      const heading = header(card);
      return { card, heading, height: heightOf(heading) + 3 + heightOf(card.lines) + CARD_GAP };
    });

    if (!cards.length) {
      doc.font('sans').fontSize(11).fillColor(MUTED).text('Список наблюдения пуст.', PAGE_MARGINS.left, y, { lineBreak: false });
    }
    for (const group of groups) {
      const { card, heading, height } = group;
      if ((y > top && y + Math.min(height, heightOf(heading) + 20) > bottom)
          || (y > top && height <= bottom - top && y + height > bottom)) {
        nextPage();
      }
      const x = PAGE_MARGINS.left;
      drawLines(heading, x);
      y += 3;
      for (const line of card.lines) {
        if (y + lineHeight(line) > bottom) {
          nextPage();
          drawLines(header(card, true), x);
          y += 3;
        }
        drawLines([line], x);
      }
      y += 3;
      doc.moveTo(x, y).lineTo(x + textWidth, y).lineWidth(0.5).strokeColor(HAIR).stroke();
      y += CARD_GAP - 3;
    }
  }

  renderSection(
    'Отчёты команды',
    snapshot.reportKey,
    'Сдано: ' + snapshot.rows.filter((person) => person.report.submittedAt).length + ' из ' + participants,
    () => snapshot.rows.map((person) => {
      const report = person.report;
      const submitted = report.submittedAt;
      const status = snapshot.reportKey ? REPORT_LABEL[report.state] + (submitted
        ? ' · ' + fmtDayShort(dateToKey(submitted)) + ', ' + fmtTime(submitted)
        : '') : undefined;
      const body = report.text?.trim() || (submitted ? 'Текст отчёта не добавлен' : '');
      return { name: person.name, dept: person.dept, status, lines: makeLines(body, 'sans', 9.7, pageWidth - 4, !report.text) };
    }),
  );
  renderSection(
    'Планы команды',
    snapshot.planKey,
    'Сотрудников в сводке: ' + participants + '   ·   С планом: ' +
      snapshot.rows.filter((person) => person.items.some((item) => !item.cancelledAt) || person.intention?.trim()).length,
    () => snapshot.rows.map((person) => {
      const width = pageWidth - 4;
      const intention = person.intention?.trim();
      const lines = [
        ...(intention ? makeLines('Главное — ' + intention, 'bold', 9.7, width) : []),
        ...person.items.flatMap((item) => {
          const mark: Mark = item.cancelledAt ? 'cancelled' : item.isDone ? 'done' : 'open';
          const time = item.minutes === null ? '' : clock(item.minutes) + '  ';
          const reason = item.cancelledAt ? ' · Отменён' + (item.cancelReason ? ' — ' + item.cancelReason : '') : '';
          return makeLines(time + item.text + reason, 'sans', 9.7, width, mark !== 'open', 13, mark);
        }),
      ];
      return { name: person.name, dept: person.dept, lines: lines.length ? lines : makeLines('План не заполнен', 'sans', 9.7, width, true) };
    }),
  );

  return finish();
}
