/**
 * Проверка живости для healthcheck'а compose и краевого nginx.
 *
 * Проверяет и процесс, и связь с базой: «web поднялся, а Postgres нет» —
 * это не здоровое состояние, оркестратор должен его видеть.
 */

import { prisma } from '@planner/db';

export const dynamic = 'force-dynamic';

export async function GET(): Promise<Response> {
  try {
    await prisma.$queryRaw`SELECT 1`;
    return Response.json({ ok: true, db: true, ts: new Date().toISOString() });
  } catch {
    return Response.json(
      { ok: false, db: false, ts: new Date().toISOString() },
      { status: 503 },
    );
  }
}
