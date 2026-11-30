

import { prisma } from '@planner/db';

import { activateRule, createRule, deactivateRule } from '../../../lib/actions.js';
import { requireUserId } from '../../../lib/auth.js';
import { kindColorVar, KIND_LABEL } from '../../../lib/events.js';
import { fmtDayShort, fmtTime } from '../../../lib/msk.js';

export const dynamic = 'force-dynamic';

const WD = ['пн', 'вт', 'ср', 'чт', 'пт', 'сб', 'вс'];

export default async function RulesPage() {
  const ownerId = await requireUserId();
  // Только собственные правила: планнер персональный.
  const series = await prisma.series.findMany({
    where: { ownerId },
    orderBy: { sortOrder: 'asc' },
    include: {
      reminders: { orderBy: { sortOrder: 'asc' } },
      occurrences: {
        where: { startAt: { gte: new Date() }, status: 'PLANNED' },
        orderBy: { startAt: 'asc' },
        take: 3,
      },
    },
  });

  return (
    <div className="max-w-3xl">
      <h1 className="mb-1 text-xl font-bold" style={{ fontFamily: 'var(--font-display)' }}>
        Правила
      </h1>
      <p className="mb-4 text-sm opacity-70">
        Напоминания в тестовом режиме приходят разработчику, пока правила не подтверждены.
      </p>

      {/* Собственное правило: любой сотрудник заводит свой регулярный ритм */}
      <details className="brutal-box mb-4 p-3">
        <summary className="brutal-caps cursor-pointer select-none">+ своё правило</summary>
        <form
          action={async (fd: FormData) => {
            'use server';
            const [h, m] = String(fd.get('time') ?? '10:00').split(':').map(Number);
            const remind = Number(fd.get('remindBefore') ?? 0);
            await createRule({
              title: String(fd.get('title') ?? ''),
              kind: (String(fd.get('kind')) as 'MEETING' | 'REPORT' | 'RITUAL' | 'CHECK') || 'RITUAL',
              mode: String(fd.get('mode')) === 'monthly' ? 'monthly' : 'weekly',
              weekday: Number(fd.get('weekday') ?? 0),
              monthday: Number(fd.get('monthday') ?? 1),
              minutes: (h ?? 10) * 60 + (m ?? 0),
              durationMin: Number(fd.get('duration') ?? 30),
              remindMorningOf: fd.get('morning') === 'on',
              remindBeforeMin: remind > 0 ? remind : null,
            });
          }}
          className="mt-3 flex flex-col gap-2"
        >
          <input
            name="title"
            required
            placeholder="Например: планёрка с отделом"
            className="px-2 py-1.5 text-sm"
            style={{ border: 'var(--border-width-thin) solid var(--color-border)', background: 'var(--color-surface-alt)' }}
          />
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <select name="kind" defaultValue="MEETING" className="px-2 py-1" style={{ border: 'var(--border-width-thin) solid var(--color-border)' }}>
              <option value="MEETING">встреча</option>
              <option value="REPORT">отчёт</option>
              <option value="RITUAL">ритуал</option>
              <option value="CHECK">контроль</option>
            </select>
            <select name="mode" defaultValue="weekly" className="px-2 py-1" style={{ border: 'var(--border-width-thin) solid var(--color-border)' }}>
              <option value="weekly">каждую неделю</option>
              <option value="monthly">каждый месяц</option>
            </select>
            <select name="weekday" defaultValue="0" className="px-2 py-1" style={{ border: 'var(--border-width-thin) solid var(--color-border)' }}>
              {WD.map((w, i) => (
                <option key={w} value={i}>{w}</option>
              ))}
            </select>
            <label className="flex items-center gap-1">
              число
              <input type="number" name="monthday" min={1} max={28} defaultValue={1} className="w-14 px-2 py-1" style={{ border: 'var(--border-width-thin) solid var(--color-border)' }} />
            </label>
            <input type="time" name="time" defaultValue="10:00" className="px-2 py-1" style={{ border: 'var(--border-width-thin) solid var(--color-border)' }} />
            <select name="duration" defaultValue="30" className="px-2 py-1" style={{ border: 'var(--border-width-thin) solid var(--color-border)' }}>
              <option value="15">15 мин</option>
              <option value="30">30 мин</option>
              <option value="60">1 час</option>
            </select>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <label className="flex items-center gap-1.5">
              <input type="checkbox" name="morning" defaultChecked /> напомнить утром в день
            </label>
            <select name="remindBefore" defaultValue="0" className="px-2 py-1" style={{ border: 'var(--border-width-thin) solid var(--color-border)' }}>
              <option value="0">без доп. напоминания</option>
              <option value="15">и за 15 минут</option>
              <option value="60">и за час</option>
            </select>
            <button className="brutal-press ml-auto px-3 py-1 font-bold" style={{ border: 'var(--border-width-thin) solid var(--color-border)', background: 'var(--color-done)', boxShadow: 'var(--shadow-sm)' }}>
              создать правило
            </button>
          </div>
        </form>
      </details>

      {series.length === 0 && (
        <p className="brutal-caps opacity-50">
          правил пока нет — создайте первое кнопкой выше
        </p>
      )}

      <div className="flex flex-col gap-4">
        {series.map((s) => {
          const isMonthly = s.kind === 'REPORT';
          return (
            <section key={s.id} className="brutal-box p-4">
              <div className="mb-1 flex items-center gap-2">
                <span
                  className="brutal-caps px-1.5 py-0.5"
                  style={{ background: kindColorVar(s.kind), color: 'var(--color-on-accent)', border: 'var(--border-width-hair) solid var(--color-border)' }}
                >
                  {KIND_LABEL[s.kind]}
                </span>
                <h2 className="text-base font-bold">{s.title}</h2>
                <span
                  className="brutal-caps ml-auto px-1.5 py-0.5"
                  style={{
                    background: s.isActive ? 'var(--color-done)' : 'var(--color-surface-alt)',
                    border: 'var(--border-width-hair) solid var(--color-border)',
                  }}
                >
                  {s.isActive ? 'работает' : 'выключено'}
                </span>
              </div>

              {s.description && <p className="mb-2 text-sm opacity-70">{s.description}</p>}
              {!s.isActive && s.setupHint && (
                <p className="mb-2 text-sm font-semibold" style={{ color: 'var(--color-report)' }}>
                  {s.setupHint}
                </p>
              )}

              {/* Ступени напоминаний */}
              <ul className="mb-3 flex flex-wrap gap-1.5">
                {s.reminders.map((r) => (
                  <li
                    key={r.id}
                    className="brutal-caps px-1.5 py-0.5"
                    style={{ background: 'var(--color-surface-alt)', border: 'var(--border-width-hair) solid var(--color-border)' }}
                    title={r.template}
                  >
                    {describeStep(r.offsetMinutes, r.anchor, r.useWorkingDays)}
                  </li>
                ))}
              </ul>

              {s.isActive ? (
                <div className="flex items-end justify-between gap-4">
                  <div className="text-sm">
                    <span className="brutal-caps opacity-60">ближайшие: </span>
                    {s.occurrences.length === 0 && <span className="opacity-60">нет в горизонте</span>}
                    {s.occurrences.map((o, i) => (
                      <span key={o.id} className="tabular font-semibold">
                        {i > 0 && ' · '}
                        {fmtDayShort(o.startAt.toISOString().slice(0, 10))} {fmtTime(o.startAt)}
                      </span>
                    ))}
                  </div>
                  {/* Серию №1 не выключаем из интерфейса — её график подтверждён */}
                  {s.rrule && (
                    <form
                      action={async () => {
                        'use server';
                        await deactivateRule(s.id);
                      }}
                    >
                      <button className="brutal-press px-2 py-1 text-xs font-semibold" style={{ border: 'var(--border-width-thin) solid var(--color-border)', background: 'var(--color-surface)' }}>
                        выключить
                      </button>
                    </form>
                  )}
                </div>
              ) : (
                <form
                  action={async (fd: FormData) => {
                    'use server';
                    const [h, m] = String(fd.get('time') ?? '10:00').split(':').map(Number);
                    await activateRule({
                      seriesId: s.id,
                      mode: isMonthly ? 'monthly' : 'weekly',
                      weekday: Number(fd.get('weekday') ?? 0),
                      monthday: Number(fd.get('monthday') ?? 1),
                      minutes: (h ?? 10) * 60 + (m ?? 0),
                      durationMin: s.durationMin,
                    });
                  }}
                  className="flex flex-wrap items-center gap-2"
                >
                  {isMonthly ? (
                    <label className="flex items-center gap-1.5 text-sm">
                      число месяца
                      <input
                        type="number"
                        name="monthday"
                        min={1}
                        max={28}
                        defaultValue={25}
                        className="w-16 px-2 py-1"
                        style={{ border: 'var(--border-width-thin) solid var(--color-border)' }}
                      />
                    </label>
                  ) : (
                    <label className="flex items-center gap-1.5 text-sm">
                      день недели
                      <select name="weekday" defaultValue={s.rrule?.includes('BYDAY=WE') ? 2 : 0} className="px-2 py-1" style={{ border: 'var(--border-width-thin) solid var(--color-border)' }}>
                        {WD.map((w, i) => (
                          <option key={w} value={i}>{w}</option>
                        ))}
                      </select>
                    </label>
                  )}
                  <label className="flex items-center gap-1.5 text-sm">
                    время
                    <input type="time" name="time" defaultValue="10:00" className="px-2 py-1" style={{ border: 'var(--border-width-thin) solid var(--color-border)' }} />
                  </label>
                  <button className="brutal-press px-3 py-1 text-sm font-bold" style={{ border: 'var(--border-width-thin) solid var(--color-border)', background: 'var(--color-done)', boxShadow: 'var(--shadow-sm)' }}>
                    включить
                  </button>
                </form>
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
}

function describeStep(offsetMinutes: number, anchor: string, workDays: boolean): string {
  if (anchor === 'DAY_START') {
    const days = Math.round(-offsetMinutes / 1440);
    if (days === 0) return 'утром в день события';
    return `за ${days} ${days === 1 ? 'день' : days < 5 ? 'дня' : 'дней'}${workDays ? ' (раб.)' : ''}, утром`;
  }
  const h = Math.round(-offsetMinutes / 60);
  if (anchor === 'START') return h >= 1 ? `за ${h} ч до начала` : `за ${-offsetMinutes} мин`;
  return `${-offsetMinutes} мин (${anchor})`;
}
