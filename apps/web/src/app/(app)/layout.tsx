/**
 * Оболочка приложения.
 *
 * Десктоп (lg+): боковая панель слева. Мобильный и iframe поуже: липкая
 * верхняя полоса с горизонтальной прокруткой — те же пункты, большие зоны
 * нажатия (--touch-target).
 */

import Link from 'next/link';
import { redirect } from 'next/navigation';
import { prisma } from '@planner/db';

import { PlannerAppearance, ThemeSwitch } from '../../components/PlannerAppearance.js';
import { setActingAs } from '../../lib/actions.js';
import { canViewAll, delegationsFor, ledDepartmentIds, requireContext } from '../../lib/auth.js';
import { todayKey } from '../../lib/msk.js';
import { strategyAccess } from '../../lib/strategy.js';
import { DEFAULT_THEME, isPlannerTheme } from '../../lib/theme.js';

interface NavItem {
  href: string;
  label: string;
  /** Выделенный пункт: цветной фон и жирная рамка. */
  accent?: string;
}

/**
 * Два раздела по ТЗ: «Планнер» — собственные планы, события и заметки;
 * «Битрикс» — наглядная версия задач портала. «Стратег. офис» добавляется
 * только участникам (см. buildNav).
 */
const NAV_GROUPS: Array<{ title: string; items: NavItem[] }> = [
  {
    title: 'Планнер',
    items: [
      { href: '/day', label: 'День' },
      { href: '/overdue', label: 'Просрочено' },
      { href: '/secretary', label: 'Секретарь', accent: 'var(--color-ritual)' },
      { href: '/week', label: 'Неделя' },
      { href: '/week#weekly-coordination', label: 'План и отчёт недели' },
      { href: '/month', label: 'Месяц' },
      { href: '/agenda', label: 'Повестка' },
      { href: '/rules', label: 'Правила' },
      { href: '/notes', label: 'Блокнот' },
    ],
  },
  {
    title: 'Битрикс',
    items: [
      { href: '/tasks', label: 'Задачи' },
      { href: '/tasks/gantt', label: 'Гант' },
      { href: '/objects', label: 'Объекты' },
    ],
  },
];

function buildNav(effectiveUserId: number, coordinator: boolean): Array<{ title: string; items: NavItem[] }> {
  return NAV_GROUPS.map((g) => {
    let items = g.items;
    if (g.title === 'Планнер' && coordinator) {
      items = [
        ...items.slice(0, 1),
        { href: '/coordination', label: '🎯 Координация', accent: 'var(--color-meeting)' },
        ...items.slice(1),
      ];
    }
    if (g.title === 'Битрикс' && strategyAccess(effectiveUserId) !== null) {
      items = [...items, { href: '/strategy', label: '🧭 Стратег. офис', accent: 'var(--color-report)' }];
    }
    return items === g.items ? g : { ...g, items };
  });
}

const itemStyle = {
  border: 'var(--border-width-thin) solid var(--color-border)',
  background: 'var(--color-surface-alt)',
} as const;

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const ctx = await requireContext();
  const [delegations, supervisor, ledDepts, settings] = await Promise.all([
    delegationsFor(ctx.realUserId),
    canViewAll(ctx.realUserId),
    ledDepartmentIds(ctx.realUserId),
    prisma.userSettings.findUnique({ where: { bitrixUserId: ctx.realUserId }, select: { theme: true } }),
  ]);
  // Руководитель отдела — «выбиратель» ТОЛЬКО если в его отделах есть кого
  // выбирать: иначе /choose отправит обратно и получится вечный цикл

  const hasLedPeople =
    ledDepts.length > 0 &&
    (await prisma.bitrixUser.count({
      where: {
        isActive: true,
        bitrixId: { not: ctx.realUserId },
        departmentIds: { hasSome: ledDepts },
      },
    })) > 0;
  const hasChooser = delegations.length > 0 || supervisor || hasLedPeople;

  // При первом входе тем, кто может вести чужие планнеры (ассистент,
  // супервизор, руководитель отдела), — выбор, чей планнер открыть.
  if (hasChooser && !ctx.hasChosen) redirect('/choose');

  const actingAs = ctx.actingAsId
    ? await prisma.bitrixUser.findUnique({
        where: { bitrixId: ctx.actingAsId },
        select: { name: true, lastName: true },
      })
    : null;

  // Навигация зависит от эффективного пользователя: в режиме ассистента —

  // и Координацию).
  const effectiveId = ctx.actingAsId ?? ctx.realUserId;
  const coordinator =
    effectiveId === ctx.realUserId ? supervisor : await canViewAll(effectiveId);
  const navGroups = buildNav(effectiveId, coordinator);
  const nav = navGroups.flatMap((g) => g.items);
  const theme = isPlannerTheme(settings?.theme) ? settings.theme : DEFAULT_THEME;

  return (
    <PlannerAppearance className="flex min-h-dvh flex-col" initialTheme={theme}>
      {/* Плашка контекста: ассистент работает от имени руководителя */}
      {actingAs && (
        <div
          className="sticky top-0 z-40 flex items-center gap-3 px-4 py-2"
          style={{
            background: 'var(--color-meeting)',
            color: 'var(--color-on-accent)',
            borderBottom: 'var(--border-width) solid var(--color-border)',
          }}
        >
          <span className="brutal-caps">режим ассистента</span>
          <span className="text-sm font-bold">
            Вы ведёте планнер: {actingAs.name} {actingAs.lastName}
          </span>
          <form
            className="ml-auto"
            action={async () => {
              'use server';
              await setActingAs(null);
            }}
          >
            <button className="brutal-press px-2 py-0.5 text-sm font-semibold" style={{ border: 'var(--border-width-thin) solid var(--color-border)', background: 'var(--color-surface)' }}>
              → мой планнер
            </button>
          </form>
        </div>
      )}
      {/* Свой планнер, но есть доступ к чужим — быстрый переход */}
      {!actingAs && hasChooser && (
        <div
          className="flex flex-wrap items-center gap-2 px-4 py-1.5"
          style={{ background: 'var(--color-surface-alt)', borderBottom: 'var(--border-width-thin) solid var(--color-border)' }}
        >
          <span className="brutal-caps opacity-60">доступны планнеры:</span>
          {delegations.map((d) => (
            <form
              key={d.principalId}
              action={async () => {
                'use server';
                await setActingAs(d.principalId);
              }}
            >
              <button className="brutal-press px-2 py-0.5 text-sm font-semibold" style={{ border: 'var(--border-width-thin) solid var(--color-border)', background: 'var(--color-meeting)' }}>
                {d.principal.name} {d.principal.lastName}
              </button>
            </form>
          ))}
          {(supervisor || ledDepts.length > 0) && (
            <a href="/choose" className="brutal-press px-2 py-0.5 text-sm font-semibold" style={{ border: 'var(--border-width-thin) solid var(--color-border)', background: 'var(--color-ritual)' }}>
              выбрать сотрудника…
            </a>
          )}
        </div>
      )}

      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
      {/* --- Мобильная верхняя навигация --- */}
      <header
        className="sticky top-0 z-30 flex min-w-0 items-center gap-2 px-3 py-2 lg:hidden"
        style={{
          background: 'var(--color-surface)',
          borderBottom: 'var(--border-width) solid var(--color-border)',
        }}
      >
        <div className="flex min-w-0 flex-1 items-center gap-2 overflow-x-auto overscroll-x-contain">
        <Link href="/day" className="brutal-caps shrink-0 pr-1">
          Планнер
        </Link>
        {nav.map((item) => (
          <Link
            key={item.href}
            href={item.href}
            className="brutal-press flex shrink-0 items-center px-3 text-sm font-semibold"
            style={{
              ...itemStyle,
              minHeight: 'calc(var(--touch-target) - 8px)',
              ...(item.accent ? { background: item.accent, boxShadow: 'var(--shadow-sm)' } : {}),
            }}
          >
            {item.label}
          </Link>
        ))}
        </div>
        <ThemeSwitch compact />
      </header>

      {/* --- Десктопная боковая панель --- */}
      <aside
        className="sticky top-0 hidden h-dvh w-44 shrink-0 flex-col gap-1 p-3 lg:flex"
        style={{
          borderRight: 'var(--border-width) solid var(--color-border)',
          background: 'var(--color-surface)',
        }}
      >
        <Link href="/day" className="mb-3 block">
          <span className="text-xl font-bold" style={{ fontFamily: 'var(--font-display)' }}>
            Планнер
          </span>
        </Link>

        {navGroups.map((group) => (
          <div key={group.title} className="mb-2 flex flex-col gap-1">
            <span className="brutal-caps mt-2 opacity-50">{group.title}</span>
            {group.items.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                className="brutal-press block px-3 py-2 text-sm font-semibold"
                style={{
                  ...itemStyle,
                  ...(item.accent
                    ? { background: item.accent, boxShadow: 'var(--shadow-sm)', borderWidth: 'var(--border-width)' }
                    : {}),
                }}
              >
                {item.label}
              </Link>
            ))}
          </div>
        ))}

        <div className="mt-auto flex flex-col gap-2">
          <ThemeSwitch />
          {/* Скачивание идёт из iframe (cookie на месте) — файл падает сразу */}
          <a
            href={`/api/print/day/${todayKey()}`}
            className="brutal-caps block px-3 py-2 opacity-70 hover:opacity-100"
          >
            ⬇ PDF плана дня
          </a>
        </div>
      </aside>

      <main className="min-w-0 flex-1 p-3 lg:p-5">{children}</main>
      </div>
    </PlannerAppearance>
  );
}
