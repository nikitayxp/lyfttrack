import { getCompletedExerciseNames, normalizeSetTypeOption } from '@/hooks/useActiveWorkoutState';
import type { ActiveExercise } from '@/hooks/useActiveWorkoutState';
import { calculateWorkoutVolume } from '@/services/workoutService';
import type { WorkoutSetProgressDraft } from '@/services/workoutSession.types';
import { INPUT_LIMITS, toSafeInteger, toSafeNumber } from '@/utils/inputValidation';

function buildWorkoutSetDrafts(exercises: ActiveExercise[]): WorkoutSetProgressDraft[] {
  return exercises.flatMap((exercise) =>
    exercise.sets.map((setItem) => ({
      exerciseId: exercise.exercise.id,
      setNumber: toSafeInteger(setItem.set_number, {
        min: 1,
        max: INPUT_LIMITS.setNumberMax,
      }),
      weight: toSafeNumber(setItem.weight, {
        min: 0,
        max: INPUT_LIMITS.weightMax,
        decimals: 2,
      }),
      reps: toSafeInteger(setItem.reps, {
        min: 0,
        max: INPUT_LIMITS.repsMax,
      }),
      rir: toSafeInteger(setItem.rir, {
        min: 0,
        max: INPUT_LIMITS.rirMax,
      }),
      completed: setItem.completed,
      setType: normalizeSetTypeOption(setItem.set_type),
      side: setItem.side ?? 'both',
    }))
  );
}

function buildExerciseNotesMap(exercises: ActiveExercise[]) {
  const result: Record<string, string | null> = {};
  for (const exercise of exercises) {
    const id = exercise.exercise.id?.trim();
    if (!id) {
      continue;
    }
    const trimmed = (exercise.notes ?? '').trim();
    result[id] = trimmed.length > 0 ? trimmed : null;
  }
  return result;
}

export function prepareWorkoutFinish(exercises: ActiveExercise[]) {
  const snapshot = exercises.map((exercise) => ({
    ...exercise,
    sets: exercise.sets.map((setItem) => ({
      ...setItem,
      completed: setItem.completed || setItem.weightInput.trim() !== '' || setItem.repsInput.trim() !== '',
    })),
  }));
  const setDrafts = buildWorkoutSetDrafts(snapshot);

  return {
    setDrafts,
    setCount: setDrafts.filter((draft) => draft.completed === true).length,
    totalVolume: calculateWorkoutVolume(setDrafts),
    exerciseNames: getCompletedExerciseNames(snapshot),
    notesByExerciseId: buildExerciseNotesMap(snapshot),
  };
}
