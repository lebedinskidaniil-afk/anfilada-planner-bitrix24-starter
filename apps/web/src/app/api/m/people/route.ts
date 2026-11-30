/** Мобильное API: активные сотрудники для пикеров людей. */

import { prisma } from '@planner/db';

import { mobileContext } from '../../../../lib/auth.js';

export const dynamic = 'force-dynamic';

export async function GET(req: Request): Promise<Response> {
  const ctx = await mobileContext(req);
  if (!ctx) return Response.json({ error: 'нет сессии' }, { status: 401 });

  const people = await prisma.bitrixUser.findMany({
    where: { isActive: true },
    orderBy: [{ lastName: 'asc' }],
    select: { bitrixId: true, name: true, lastName: true, workPosition: true },
  });
  return Response.json({
    me: ctx.userId,
    people: people.map((p) => ({
      id: p.bitrixId,
      label: `${p.lastName} ${p.name}`,
      hint: p.workPosition ?? null,
    })),
  });
}
