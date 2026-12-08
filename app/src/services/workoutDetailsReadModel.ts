import type { ExerciseCatalogItem } from '@/services/exerciseCatalogService';
import { normalizeSetSide } from '@/services/workoutSetPreparation';
import { normalizeSetType } from '@/services/workoutSession.types';
import type { WorkoutSetType } from '@/services/workoutSession.types';
import type { Tables } from '@/types/database';

export type WorkoutDetailsSet = Pick<
  Tables<'sets'>,
  'id' | 'set_number' | 'weight' | 'reps' | 'rir' | 'workout_exercise_id' | 'exercise_id' | 'side'
> & {
  set_type: WorkoutSetType;
};

export type WorkoutDetailsExercise = {
  id: string | null;
  order: number;
  rest_time: number | null;
  exercise_id: string;
  exercise_name: string;
  name_en: string | null;
  name_pt: string | null;
  is_custom: boolean;
  created_by: string | null;
  image_url: string | null;
  muscle_group: string | null;
  equipment: string | null;
  notes: string | null;
  sets: WorkoutDetailsSet[];
};

export type ExerciseSummary = Pick<
  ExerciseCatalogItem,
  'id' | 'name' | 'name_en' | 'name_pt' | 'muscle_group' | 'equipment' | 'is_custom' | 'created_by' | 'image_url'
>;

export type RawWorkoutDetailsSetRow = Pick<
  Tables<'sets'>,
  'id' | 'set_number' | 'weight' | 'reps' | 'rir' | 'set_type' | 'workout_exercise_id' | 'exercise_id' | 'side'
>;

function mapWorkoutDetailsSet(raw: RawWorkoutDetailsSetRow): WorkoutDetailsSet {
  return {
    id: raw.id,
    set_number: raw.set_number,
    weight: raw.weight,
    reps: raw.reps,
    rir: raw.rir,
    set_type: normalizeSetType(raw.set_type),
    side: normalizeSetSide(raw.side),
    workout_exercise_id: raw.workout_exercise_id,
    exercise_id: raw.exercise_id,
  };
}

function sortWorkoutDetailsSets(a: WorkoutDetailsSet, b: WorkoutDetailsSet): number {
  const aNumber = a.set_number ?? Number.MAX_SAFE_INTEGER;
  const bNumber = b.set_number ?? Number.MAX_SAFE_INTEGER;

  if (aNumber !== bNumber) {
    return aNumber - bNumber;
  }

  return a.id.localeCompare(b.id);
}

type BlockIdentity = Pick<WorkoutDetailsExercise, 'id' | 'order' | 'rest_time' | 'exercise_id' | 'notes'>;

function projectBlock(block: BlockIdentity, sets: WorkoutDetailsSet[], exercise: ExerciseSummary | undefined): WorkoutDetailsExercise {
  return {
    id: block.id,
    order: block.order,
    rest_time: block.rest_time,
    exercise_id: block.exercise_id,
    notes: block.notes ?? null,
    exercise_name: exercise?.name ?? 'Unknown exercise',
    name_en: exercise?.name_en ?? null,
    name_pt: exercise?.name_pt ?? null,
    is_custom: exercise?.is_custom ?? false,
    created_by: exercise?.created_by ?? null,
    image_url: exercise?.image_url ?? null,
    muscle_group: exercise?.muscle_group ?? null,
    equipment: exercise?.equipment ?? null,
    sets,
  };
}

export function projectWorkoutDetailsExercises(
  relations: readonly (BlockIdentity & { id: string })[],
  setRows: readonly RawWorkoutDetailsSetRow[],
  exerciseInfoById: ReadonlyMap<string, ExerciseSummary>,
): WorkoutDetailsExercise[] {
  const setsByWorkoutExerciseId = new Map<string, WorkoutDetailsSet[]>();
  const legacySetsByExerciseId = new Map<string, WorkoutDetailsSet[]>();

  for (const rawSet of setRows) {
    const mappedSet = mapWorkoutDetailsSet(rawSet);

    const groupId = mappedSet.workout_exercise_id || mappedSet.exercise_id;
    if (!groupId) {
      continue;
    }
    const index = mappedSet.workout_exercise_id ? setsByWorkoutExerciseId : legacySetsByExerciseId;
    const sets = index.get(groupId) ?? [];
    sets.push(mappedSet);
    index.set(groupId, sets);
  }

  const detailsExercises: WorkoutDetailsExercise[] = [];
  const consumedLegacyExerciseIds = new Set<string>();
  const usedWorkoutExerciseIds = new Set<string>();

  for (const relation of relations) {
    usedWorkoutExerciseIds.add(relation.id);

    const relationSets = [...(setsByWorkoutExerciseId.get(relation.id) ?? [])];

    if (relationSets.length === 0 && !consumedLegacyExerciseIds.has(relation.exercise_id)) {
      const legacySets = legacySetsByExerciseId.get(relation.exercise_id);

      if (legacySets && legacySets.length > 0) {
        relationSets.push(...legacySets);
        consumedLegacyExerciseIds.add(relation.exercise_id);
      }
    }

    detailsExercises.push(projectBlock(relation, relationSets.sort(sortWorkoutDetailsSets), exerciseInfoById.get(relation.exercise_id)));
  }

  let nextOrder =
    detailsExercises.reduce((maxValue, currentValue) => Math.max(maxValue, currentValue.order), 0) + 1;

  for (const [workoutExerciseId, groupedSets] of setsByWorkoutExerciseId.entries()) {
    if (usedWorkoutExerciseIds.has(workoutExerciseId)) {
      continue;
    }

    groupedSets.sort(sortWorkoutDetailsSets);

    const exerciseId = groupedSets[0]?.exercise_id ?? null;

    if (!exerciseId) {
      continue;
    }

    consumedLegacyExerciseIds.add(exerciseId);
    detailsExercises.push(projectBlock(
      { id: workoutExerciseId, order: nextOrder, rest_time: null, exercise_id: exerciseId, notes: null },
      groupedSets,
      exerciseInfoById.get(exerciseId),
    ));

    nextOrder += 1;
  }

  for (const [exerciseId, groupedSets] of legacySetsByExerciseId.entries()) {
    if (consumedLegacyExerciseIds.has(exerciseId)) {
      continue;
    }

    detailsExercises.push(projectBlock(
      { id: null, order: nextOrder, rest_time: null, exercise_id: exerciseId, notes: null },
      groupedSets.sort(sortWorkoutDetailsSets),
      exerciseInfoById.get(exerciseId),
    ));

    nextOrder += 1;
  }

  return detailsExercises.sort((a, b) => {
    if (a.order !== b.order) {
      return a.order - b.order;
    }

    return a.exercise_name.localeCompare(b.exercise_name);
  });
}
