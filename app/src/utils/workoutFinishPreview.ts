import type { ActiveExercise } from '@/hooks/useActiveWorkoutState';
import { calculateSetVolume, normalizeWorkoutSetNumbers, normalizeSetSide, toCompletedSetDrafts } from '@/services/workoutSetPreparation';
import type { WorkoutSetProgressDraft } from '@/services/workoutSession.types';
import { normalizeSetType } from '@/services/workoutSession.types';
import { dedupeExerciseNames } from '@/utils/exerciseLocalization';
import type { ExerciseNameSource } from '@/utils/exerciseLocalization';

export type SummaryExercise = ExerciseNameSource & { exerciseId: string };

function buildWorkoutSetDrafts(exercises: ActiveExercise[]): WorkoutSetProgressDraft[] {
  return exercises.flatMap((exercise) =>
    exercise.sets.map((setItem) => ({
      exerciseId: exercise.exercise.id,
      ...normalizeWorkoutSetNumbers({
        setNumber: setItem.set_number,
        weight: setItem.weight,
        reps: setItem.reps,
        rir: setItem.rir,
      }),
      completed: setItem.completed,
      setType: normalizeSetType(setItem.set_type),
      side: setItem.side ?? 'both',
    }))
  );
}

function getCompletedExerciseNames(exercises: ActiveExercise[]): SummaryExercise[] {
  const names: SummaryExercise[] = [];
  for (const { exercise, sets } of exercises) {
    if (!sets.some(set => set.completed)) {
      continue;
    }
    const name = exercise.name.trim();
    if (name.length > 0) {
      names.push({ exerciseId: exercise.id, name, name_en: exercise.name_en, name_pt: exercise.name_pt });
    }
  }
  return dedupeExerciseNames(names);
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

function findSetConflict(exercises: ActiveExercise[]) {
  const keys = new Map<string, Set<string>>();
  for (const { exercise, sets } of exercises) {
    const seen = keys.get(exercise.id) ?? new Set<string>();
    keys.set(exercise.id, seen);
    for (const set of sets) {
      if (!set.completed) {
        continue;
      }
      const { setNumber } = normalizeWorkoutSetNumbers({ setNumber: set.set_number });
      const key = `${setNumber}:${normalizeSetSide(set.side)}`;
      if (setNumber === null || setNumber !== set.set_number || seen.has(key)) {
        return exercise;
      }
      seen.add(key);
    }
  }
  return null;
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

  const completedSets = toCompletedSetDrafts(setDrafts);
  const setConflict = findSetConflict(snapshot);
  return {
    setConflict,
    canSave: completedSets.length > 0 && !setConflict,
    setDrafts,
    setCount: completedSets.length,
    totalVolume: calculateSetVolume(completedSets),
    exerciseNames: getCompletedExerciseNames(snapshot),
    notesByExerciseId: buildExerciseNotesMap(snapshot),
  };
}
