import type { WorkoutSetType } from '@/services/workoutSession.types';

export function createWorkoutTotals() {
  return { totalVolume: 0, totalSets: 0, workingSets: 0 };
}

type WorkoutTotals = ReturnType<typeof createWorkoutTotals>;

export function addPersistedSetToTotals(
  totals: WorkoutTotals,
  { weight, reps, set_type }: { weight: number | null; reps: number | null; set_type: WorkoutSetType },
) {
  totals.totalSets += 1;
  if (set_type !== 'warmup') {
    totals.workingSets += 1;
  }

  const volumeWeight = weight ?? 0;
  const volumeReps = reps ?? 0;
  if (Number.isFinite(volumeWeight) && Number.isFinite(volumeReps)) {
    totals.totalVolume += Math.max(0, volumeWeight) * Math.max(0, volumeReps);
  }
}
