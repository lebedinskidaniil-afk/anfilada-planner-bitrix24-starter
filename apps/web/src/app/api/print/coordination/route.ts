import { canViewAll, getSessionContextOrNull, mobileContext } from '../../../../lib/auth.js';
import { renderCoordinationPdf } from '../../../../lib/coordination-pdf.js';
import { coordinationPrintData } from '../../../../lib/coordination.js';
import { parseCoordinationDay } from '../../../../lib/coordination-calendar.js';
import { pdfAttachment } from '../../../../lib/print-pdf.js';

export const dynamic = 'force-dynamic';

export async function GET(req: Request): Promise<Response> {
  const params = new URL(req.url).searchParams;
  const mobile = params.get('mobile') === '1';
  const ownerId = mobile
    ? (await mobileContext(req))?.userId
    : (await getSessionContextOrNull())?.effectiveUserId;
  if (!ownerId) return new Response('Нужен вход через Битрикс24', { status: 401 });
  if (!(await canViewAll(ownerId))) return new Response('Нет доступа к координации', { status: 403 });

  const day = parseCoordinationDay(params.get('d'));
  if (params.has('d') && !day) return new Response('Неверная дата', { status: 400 });
  const snapshot = await coordinationPrintData(ownerId, day);
  return pdfAttachment(await renderCoordinationPdf(snapshot), `coordination-${snapshot.planKey}.pdf`);
}
