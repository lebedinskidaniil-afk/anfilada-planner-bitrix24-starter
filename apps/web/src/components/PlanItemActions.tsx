import { cancelPlanItem, deletePlanItem, movePlanItem } from '../lib/actions.js';
import { shiftKey, todayKey } from '../lib/msk.js';

export function PlanItemActions({ id, day, canDelete = false }: { id: string; day: string; canDelete?: boolean }) {
  const today = todayKey();
  const moveTo = day < today ? today : shiftKey(day, 1);
  const trigger = 'brutal-press btn-brutal inline-block cursor-pointer list-none px-2.5 py-1 text-sm';
  const form = 'mt-2 flex flex-wrap items-center gap-2';

  return (
    <div className="flex min-w-0 flex-wrap items-start gap-2">
      <details name={`plan-actions-${id}`} className="min-w-0 open:basis-full">
        <summary className={trigger}>Перенести</summary>
        <form className={form} action={async (data) => {
          'use server';
          await movePlanItem(id, day, String(data.get('date') ?? ''), String(data.get('reason') ?? ''));
        }}>
          <input aria-label="Новая дата" name="date" type="date" required defaultValue={moveTo} className="input-brutal min-w-0" />
          <input aria-label="Причина переноса" name="reason" required placeholder="Причина переноса" className="input-brutal min-w-0 flex-1" />
          <button className="brutal-press btn-brutal px-2.5 py-1.5 text-sm" style={{ background: 'var(--color-meeting)' }}>Подтвердить перенос</button>
        </form>
      </details>
      {canDelete ? (
        <form action={async () => {
          'use server';
          await deletePlanItem(id, day);
        }}>
          <button aria-label="Удалить новый пункт" className="brutal-press btn-brutal px-2.5 py-1 text-sm">Удалить</button>
        </form>
      ) : (
        <details name={`plan-actions-${id}`} className="min-w-0 open:basis-full">
          <summary className={trigger}>Убрать из плана</summary>
          <form className={form} action={async (data) => {
            'use server';
            await cancelPlanItem(id, day, String(data.get('reason') ?? ''));
          }}>
            <input aria-label="Причина отмены" name="reason" required placeholder="Причина отмены" className="input-brutal min-w-0 flex-1" />
            <button className="brutal-press btn-brutal px-2.5 py-1.5 text-sm" style={{ background: 'var(--color-overdue)', color: '#fff' }}>Подтвердить отмену</button>
          </form>
        </details>
      )}
    </div>
  );
}
