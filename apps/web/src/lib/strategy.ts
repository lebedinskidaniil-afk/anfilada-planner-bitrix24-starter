

import { prisma } from '@planner/db';
import { STRATEGY_ENTITY_TYPE_ID, type CrmFieldMeta } from '@planner/bitrix';

import { bitrixWeb } from './bitrix-web.js';
import { myRoleClauses } from './task-filters.js';

function configuredIds(value: string | undefined): number[] {
  return (value ?? '').split(',').map(Number).filter((id) => Number.isSafeInteger(id) && id > 0);
}

export const STRATEGY_FULL = configuredIds(process.env.STRATEGY_FULL_USER_IDS);
export const STRATEGY_LIMITED = configuredIds(process.env.STRATEGY_LIMITED_USER_IDS);

export type StrategyAccess = 'full' | 'limited' | null;

export function strategyAccess(userId: number): StrategyAccess {
  if (!STRATEGY_ENTITY_TYPE_ID) return null;
  if ((STRATEGY_FULL as readonly number[]).includes(userId)) return 'full';
  if ((STRATEGY_LIMITED as readonly number[]).includes(userId)) return 'limited';
  return null;
}


type Stage = { id: string; label: string; color: string; closed?: boolean };

function configuredStages(): Stage[] {
  try {
    const values: unknown = JSON.parse(process.env.STRATEGY_STAGES_JSON ?? '[]');
    if (!Array.isArray(values)) return [];
    return values.flatMap((value) => {
      if (!value || typeof value.id !== 'string' || typeof value.label !== 'string') return [];
      return [{ id: value.id, label: value.label, color: 'var(--color-surface-alt)', closed: value.closed === true }];
    });
  } catch {
    return [];
  }
}

export const STRATEGY_STAGES = configuredStages();

export function stageInfo(stageId: string | null): { label: string; color: string; closed: boolean } {
  const s = STRATEGY_STAGES.find((x) => x.id === stageId);
  return s
    ? { label: s.label, color: s.color, closed: Boolean(s.closed) }
    : { label: stageId ?? '—', color: 'var(--color-surface-alt)', closed: false };
}

/* ------------------------------------------------------------------ */
/*  Поля карточки из смарт-процесса (описание, вид решения и т.д.)      */
/* ------------------------------------------------------------------ */

export interface CardInfoRow {
  label: string;
  value: string;
  /** Длинный текст — рендерить блоком с переносами, а не чипом. */
  long?: boolean;
  /** Ссылка (например, родительская стратегия). */
  href?: string;
}

/** Порядок показа известных полей; незнакомые — в конец. */
const FIELD_ORDER: Record<string, number> = {
  DecisionType: 1,
  ExecutiveArea: 2,
  ExecutionStatus: 3,
  ParentStrategy: 4,
  Description: 5,
  ContextNotes: 6,
};

function fieldWeight(key: string): number {
  for (const [suffix, w] of Object.entries(FIELD_ORDER)) {
    if (key.includes(suffix)) return w;
  }
  return 9;
}

// Метаданные полей меняются редко — кэш на процесс с TTL.
let fieldMetaCache: { at: number; fields: Record<string, CrmFieldMeta> } | null = null;
const FIELD_META_TTL_MS = 10 * 60_000;

async function strategyFieldMeta(): Promise<Record<string, CrmFieldMeta>> {
  if (fieldMetaCache && Date.now() - fieldMetaCache.at < FIELD_META_TTL_MS) {
    return fieldMetaCache.fields;
  }
  const fields = await bitrixWeb().crm.getFields(STRATEGY_ENTITY_TYPE_ID);
  fieldMetaCache = { at: Date.now(), fields };
  return fields;
}

/**
 * Заполненные поля карточки СО в человеческом виде: «Вид решения:
 * Инициатива», «Описание решения: …». Живой вызов (страница для шести
 * человек); портал недоступен — возвращаем пусто, страница не падает.
 */
export async function strategyCardInfo(cardId: number): Promise<CardInfoRow[]> {
  try {
    const [item, meta] = await Promise.all([
      bitrixWeb().crm.getItem(STRATEGY_ENTITY_TYPE_ID, cardId),
      strategyFieldMeta(),
    ]);
    if (!item) return [];

    const rows: Array<CardInfoRow & { w: number }> = [];
    for (const [key, raw] of Object.entries(item)) {
      if (!key.startsWith('ufCrm')) continue;
      if (raw === null || raw === undefined || raw === '' || raw === 0) continue;
      if (Array.isArray(raw) && raw.length === 0) continue;

      const m = meta[key];
      const label = m?.title ?? key;
      const w = fieldWeight(key);

      switch (m?.type) {
        case 'enumeration': {
          const ids = (Array.isArray(raw) ? raw : [raw]).map(String);
          const values = ids
            .map((id) => m.items?.find((i) => String(i.ID) === id)?.VALUE ?? id)
            .join(', ');
          rows.push({ label, value: values, w });
          break;
        }
        case 'crm': {
          // Привязка к другой карточке: значение числом или строкой с id.
          const s = String(Array.isArray(raw) ? raw[0] : raw);
          const pid = Number(/(\d+)\s*$/.exec(s)?.[1]);
          if (Number.isInteger(pid) && pid > 0) {
            const parent = await prisma.strategyCard.findUnique({
              where: { bitrixId: pid },
              select: { title: true },
            });
            rows.push({ label, value: parent?.title ?? `карточка №${pid}`, href: `/strategy/${pid}`, w });
          } else {
            rows.push({ label, value: s, w });
          }
          break;
        }
        case 'file':
          rows.push({ label, value: '📄 приложен файл — смотреть в карточке Битрикса', w });
          break;
        case 'boolean':
          rows.push({ label, value: raw === 'Y' || raw === true || raw === 1 ? 'да' : 'нет', w });
          break;
        default: {
          const text = String(raw).trim();
          if (!text) break;
          rows.push({ label, value: text, long: text.length > 90 || text.includes('\n'), w });
        }
      }
    }
    return rows.sort((a, b) => a.w - b.w).map(({ w: _w, ...r }) => r);
  } catch {
    return [];
  }
}

/**
 * Карточки, которые видит пользователь: full — все живые, limited — только
 * те, где есть задачи с его участием (любая роль).
 */
export async function visibleCardIds(userId: number, access: StrategyAccess): Promise<number[] | null> {
  if (access === 'full') return null; // null = «все»
  const tasks = await prisma.taskMirror.findMany({
    where: { deletedAt: null, strategicId: { not: null }, OR: myRoleClauses(userId) },
    select: { strategicId: true },
    distinct: ['strategicId'],
  });
  return tasks.map((t) => t.strategicId!).filter((x) => x !== null);
}
