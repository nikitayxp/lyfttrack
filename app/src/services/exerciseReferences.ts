import { getSessionUserOrThrow } from '@/services/authUserService';
import { workoutReferenceCache } from '@/services/dataCache';
import { supabase } from '@/services/supabase';
import { normalizeSetType } from '@/services/workoutSession.types';
import type { WorkoutSetType } from '@/services/workoutSession.types';
import type { Json } from '@/types/database';
import { normalizeExerciseIdList, normalizeOptionalId } from '@/utils/inputValidation';
import type { PersonalBest } from '@/utils/personalRecords';

export type PreviousExercisePerformanceSet = {
  setNumber: number | null;
  weight: number | null;
  reps: number | null;
  rir: number | null;
  setType: WorkoutSetType;
};

export type ExerciseReferenceData = {
  previousByExerciseId: Record<string, PreviousExercisePerformanceSet[]>;
  restTimes: Record<string, number>;
  bests: Record<string, PersonalBest>;
};

function isObject(value: Json): value is { [key: string]: Json | undefined } {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function optionalNumber(value: Json | undefined): number | null {
  return typeof value === 'number' ? value : null;
}

function readPreviousSet(set: Json): PreviousExercisePerformanceSet {
  if (!isObject(set)) {
    throw new Error('Invalid previous exercise set.');
  }
  return {
    setNumber: optionalNumber(set.setNumber),
    weight: optionalNumber(set.weight),
    reps: optionalNumber(set.reps),
    rir: optionalNumber(set.rir),
    setType: normalizeSetType(typeof set.setType === 'string' ? set.setType : null),
  };
}

function readReferenceRow(row: Json) {
  if (!isObject(row) || typeof row.exercise_id !== 'string' || typeof row.best_weight !== 'number'
    || typeof row.best_e1rm !== 'number' || !Array.isArray(row.last_sets)) {
    throw new Error('Invalid exercise reference.');
  }
  return {
    exercise_id: row.exercise_id,
    best_weight: row.best_weight,
    best_e1rm: row.best_e1rm,
    rest_time: optionalNumber(row.rest_time),
    last_sets: row.last_sets.map(readPreviousSet),
  };
}

async function loadReferences(accountId: string, ids: string[], excludedWorkoutId: string | null) {
  if ((await getSessionUserOrThrow()).id !== accountId) {
    throw new Error('Account changed while loading exercise references.');
  }
  const { data, error } = await supabase.rpc('exercise_training_references', {
    p_exercise_ids: ids,
    p_excluded_workout_id: excludedWorkoutId ?? undefined,
  });
  if (error) {
    throw new Error(`Unable to load exercise references: ${error.message}`);
  }
  if (data !== null && !Array.isArray(data)) {
    throw new Error('Invalid exercise references.');
  }
  return new Map((data ?? []).map(readReferenceRow).map(row => [row.exercise_id, row]));
}

export async function getExerciseReferenceData(exerciseIds: string[], currentWorkoutId: string | null): Promise<ExerciseReferenceData> {
  const user = await getSessionUserOrThrow();
  const ids = normalizeExerciseIdList(exerciseIds).sort();
  const excludedWorkoutId = normalizeOptionalId(currentWorkoutId);
  const missingIds: string[] = [];
  let batch: ReturnType<typeof loadReferences> | undefined;
  const rows = await Promise.all(ids.map(id => workoutReferenceCache.get(
    user.id,
    JSON.stringify([excludedWorkoutId, id]),
    () => {
      missingIds.push(id);
      batch ??= Promise.resolve().then(() => loadReferences(user.id, missingIds, excludedWorkoutId));
      return batch.then(items => items.get(id));
    },
  )));

  const references: ExerciseReferenceData = { previousByExerciseId: {}, restTimes: {}, bests: {} };
  for (const row of rows) {
    if (!row) {
      continue;
    }
    const id = row.exercise_id;
    references.previousByExerciseId[id] = row.last_sets;
    references.bests[id] = { bestWeight: row.best_weight, bestE1rm: row.best_e1rm };
    if (row.rest_time !== null) {
      references.restTimes[id] = row.rest_time;
    }
  }
  return references;
}

export async function getPreviousExercisePerformance(exerciseId: string, currentWorkoutId: string | null): Promise<PreviousExercisePerformanceSet[]> {
  const id = normalizeOptionalId(exerciseId);
  if (!id) {
    throw new Error('Exercise id is required to load previous performance.');
  }
  return (await getExerciseReferenceData([id], currentWorkoutId)).previousByExerciseId[id] ?? [];
}
