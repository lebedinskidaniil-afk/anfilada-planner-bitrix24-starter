export type PlannerTheme = 'brutal' | 'neutral' | 'minimal';

export const DEFAULT_THEME: PlannerTheme = 'brutal';

export function isPlannerTheme(value: unknown): value is PlannerTheme {
  return value === 'brutal' || value === 'neutral' || value === 'minimal';
}
