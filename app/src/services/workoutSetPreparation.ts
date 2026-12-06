import { normalizeSetType } from '@/services/workoutSession.types';
import type { WorkoutSetDraft, WorkoutSetProgressDraft } from '@/services/workoutSession.types';
import type { TablesInsert } from '@/types/database';
import { INPUT_LIMITS, toSafeInteger, toSafeNumber } from '@/utils/inputValidation';

export function normalizeWorkoutSetNumbers(draft: Pick<WorkoutSetDraft, 'setNumber' | 'weight' | 'reps' | 'rir'>) {
  return {
    setNumber: toSafeInteger(draft.setNumber, { min: 1, max: INPUT_LIMITS.setNumberMax }),
    weight: toSafeNumber(draft.weight, { min: 0, max: INPUT_LIMITS.weightMax, decimals: 2 }),
    reps: toSafeInteger(draft.reps, { min: 0, max: INPUT_LIMITS.repsMax }),
    rir: toSafeInteger(draft.rir, { min: 0, max: INPUT_LIMITS.rirMax }),
  };
}

export function buildSetInsertRow(
  workoutId: string,
  draft: WorkoutSetDraft,
  workoutExerciseId: string | null = null
): TablesInsert<'sets'> | null {
  const normalizedExerciseId = draft.exerciseId?.trim();
  const { setNumber, weight, reps, rir } = normalizeWorkoutSetNumbers(draft);
  if (!normalizedExerciseId || setNumber === null) {
    return null;
  }

  return {
    workout_id: workoutId,
    workout_exercise_id: workoutExerciseId,
    exercise_id: normalizedExerciseId,
    set_number: setNumber,
    weight,
    reps,
    rir,
    set_type: normalizeSetType(draft.setType),
    side: normalizeSetSide(draft.side),
  };
}

export function normalizeSetSide(value: unknown): 'both' | 'left' | 'right' {
  if (value === 'left' || value === 'right') {
    return value;
  }
  return 'both';
}

export function toCompletedSetDrafts(setDrafts: WorkoutSetProgressDraft[]): WorkoutSetDraft[] {
  const completedSets: WorkoutSetDraft[] = [];
  for (const draft of setDrafts) {
    if (draft.completed === true) {
      completedSets.push({
        exerciseId: draft.exerciseId,
        setNumber: draft.setNumber,
        weight: draft.weight,
        reps: draft.reps,
        rir: draft.rir,
        setType: draft.setType,
        side: draft.side,
      });
    }
  }
  return completedSets;
}

export function calculateSetVolume(setDrafts: readonly WorkoutSetDraft[]): number {
  let total = 0;
  for (const draft of setDrafts) {
    const { weight, reps } = normalizeWorkoutSetNumbers(draft);
    total += (weight ?? 0) * (reps ?? 0);
  }
  return Math.round(total);
}
