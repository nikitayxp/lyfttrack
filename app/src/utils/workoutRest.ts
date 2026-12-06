export const DEFAULT_REST_SECONDS = 90;

export function normalizeExerciseRestSeconds(value: number | null | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return DEFAULT_REST_SECONDS;
  }
  return Math.max(0, Math.min(900, Math.trunc(value)));
}
