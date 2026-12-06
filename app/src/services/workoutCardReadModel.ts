import { normalizeSetType } from '@/services/workoutSession.types';
import type { WorkoutSetType } from '@/services/workoutSession.types';
import type { ExerciseCatalogItem } from '@/services/exerciseCatalogService';
import type { Tables } from '@/types/database';
import { dedupeExerciseNames } from '@/utils/exerciseLocalization';
import type { ExerciseNameSource } from '@/utils/exerciseLocalization';
import type { PersonalRecordSetSample } from '@/utils/personalRecords';

export type PublicProfile = Pick<Tables<'profiles'>, 'id' | 'username' | 'full_name' | 'avatar_url'>;

export type WorkoutFeedItem = Pick<
  Tables<'workouts'>,
  'id' | 'name' | 'notes' | 'start_time' | 'end_time' | 'user_id'
> & {
  profile: PublicProfile | null;
  totalVolume: number;
  totalSets: number;
  /** Sets excluding warm-ups, for the "count working sets only" preference. */
  workingSets: number;
  prCount: number | null;
  exerciseNames: ExerciseNameSource[];
  exerciseGroups: WorkoutFeedExerciseGroup[];
  likes_count: number;
  comments_count: number;
  has_liked: boolean;
  latest_comment?: { content: string; author: string } | null;
};

export type WorkoutFeedExerciseSet = Pick<Tables<'sets'>, 'id' | 'set_number' | 'weight' | 'reps' | 'rir'> & {
  set_type: WorkoutSetType;
};

export type WorkoutFeedExerciseGroup = {
  exercise_id: string | null;
  exercise_name: string;
  name_en: string | null;
  name_pt: string | null;
  sets: WorkoutFeedExerciseSet[];
};

export type RelationCountRow = {
  count: number | null;
};

export type RawWorkoutFeedRow = Tables<'workouts'> & {
  workout_likes?: RelationCountRow[] | null;
  workout_comments?: RelationCountRow[] | null;
};

export type RawWorkoutFeedSetRow = Pick<
  Tables<'sets'>,
  'id' | 'workout_id' | 'exercise_id' | 'set_number' | 'weight' | 'reps' | 'rir' | 'set_type'
> & {
  exercises?:
    | Pick<ExerciseCatalogItem, 'id' | 'name' | 'name_en' | 'name_pt'>
    | Pick<ExerciseCatalogItem, 'id' | 'name' | 'name_en' | 'name_pt'>[]
    | null;
};

function normalizeNumber(value: number | null | undefined): number | null {
  if (value === null || value === undefined) {
    return null;
  }

  return Number.isFinite(value) ? value : null;
}

function normalizeOptionalText(value: string | null | undefined): string | null {
  if (!value) {
    return null;
  }

  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function extractRelationCount(rows: RelationCountRow[] | null | undefined): number {
  if (!rows || rows.length === 0) {
    return 0;
  }

  const count = rows[0]?.count;

  if (typeof count !== 'number' || !Number.isFinite(count)) {
    return 0;
  }

  return count;
}

function sortWorkoutFeedExerciseSets(a: Pick<WorkoutFeedExerciseSet, 'id' | 'set_number'>, b: Pick<WorkoutFeedExerciseSet, 'id' | 'set_number'>): number {
  const aNumber = a.set_number ?? Number.MAX_SAFE_INTEGER;
  const bNumber = b.set_number ?? Number.MAX_SAFE_INTEGER;

  if (aNumber !== bNumber) {
    return aNumber - bNumber;
  }

  return a.id.localeCompare(b.id);
}

type WorkoutFeedAggregate = {
  totalVolume: number;
  totalSets: number;
  workingSets: number;
  exerciseNames: ExerciseNameSource[];
  exerciseGroups: WorkoutFeedExerciseGroup[];
};

function aggregateWorkoutFeedSets(rows: RawWorkoutFeedSetRow[]): Map<string, WorkoutFeedAggregate> {
  const aggregateByWorkout = new Map<string, WorkoutFeedAggregate>();
  const groupIndexByWorkout = new Map<string, Map<string, number>>();

  for (const row of rows) {
    const workoutId = normalizeOptionalText(row.workout_id);

    if (!workoutId) {
      continue;
    }

    const aggregate =
      aggregateByWorkout.get(workoutId) ?? {
        totalVolume: 0,
        totalSets: 0,
        workingSets: 0,
        exerciseNames: [],
        exerciseGroups: [],
      };

    const groupIndex = groupIndexByWorkout.get(workoutId) ?? new Map<string, number>();
    const exerciseData = Array.isArray(row.exercises) ? row.exercises[0] : row.exercises;
    const normalizedExerciseName = normalizeOptionalText(exerciseData?.name) ?? 'Exercicio';
    const exerciseNameSource: ExerciseNameSource = {
      name: normalizedExerciseName,
      name_en: normalizeOptionalText(exerciseData?.name_en),
      name_pt: normalizeOptionalText(exerciseData?.name_pt),
    };
    const normalizedExerciseId = normalizeOptionalText(row.exercise_id);
    const groupKey = `${normalizedExerciseId ?? 'unknown'}:${normalizedExerciseName.toLowerCase()}`;

    const weight = normalizeNumber(row.weight) ?? 0;
    const reps = normalizeNumber(row.reps) ?? 0;

    aggregate.totalSets += 1;

    if (normalizeSetType(row.set_type) !== 'warmup') {
      aggregate.workingSets += 1;
    }

    aggregate.totalVolume += Math.max(0, weight) * Math.max(0, reps);

    aggregate.exerciseNames.push(exerciseNameSource);

    let groupPosition = groupIndex.get(groupKey);

    if (groupPosition === undefined) {
      aggregate.exerciseGroups.push({
        exercise_id: normalizedExerciseId,
        exercise_name: normalizedExerciseName,
        name_en: exerciseNameSource.name_en,
        name_pt: exerciseNameSource.name_pt,
        sets: [],
      });

      groupPosition = aggregate.exerciseGroups.length - 1;
      groupIndex.set(groupKey, groupPosition);
    }

    aggregate.exerciseGroups[groupPosition].sets.push({
      id: row.id,
      set_number: row.set_number,
      weight: row.weight,
      reps: row.reps,
      rir: row.rir,
      set_type: normalizeSetType(row.set_type),
    });

    groupIndexByWorkout.set(workoutId, groupIndex);
    aggregateByWorkout.set(workoutId, aggregate);
  }

  for (const aggregate of aggregateByWorkout.values()) {
    aggregate.exerciseNames = dedupeExerciseNames(aggregate.exerciseNames);

    for (const group of aggregate.exerciseGroups) {
      group.sets.sort(sortWorkoutFeedExerciseSets);
    }
  }

  return aggregateByWorkout;
}

function samplesFromWorkoutCard(card: WorkoutFeedItem): PersonalRecordSetSample[] {
  const samples: PersonalRecordSetSample[] = [];

  for (const group of card.exerciseGroups) {
    const exerciseId = (group.exercise_id ?? '').trim();
    if (!exerciseId) {
      continue;
    }

    for (const setItem of group.sets) {
      samples.push({
        exerciseId,
        weight: setItem.weight,
        reps: setItem.reps,
      });
    }
  }

  return samples;
}

export function composeWorkoutCards(
  workouts: readonly RawWorkoutFeedRow[],
  sets: readonly RawWorkoutFeedSetRow[],
  profiles: ReadonlyMap<string, PublicProfile>,
  likedWorkoutIds: ReadonlySet<string>,
): WorkoutFeedItem[] {
  const orderedSets = [...sets].sort((a, b) =>
    (a.exercise_id ?? '').localeCompare(b.exercise_id ?? '') || sortWorkoutFeedExerciseSets(a, b)
  );
  const totals = aggregateWorkoutFeedSets(orderedSets);
  return workouts.map(workout => {
    const aggregate = totals.get(workout.id);
    return {
      id: workout.id,
      user_id: workout.user_id,
      name: workout.name,
      notes: workout.notes,
      start_time: workout.start_time,
      end_time: workout.end_time,
      profile: profiles.get(workout.user_id) ?? null,
      totalVolume: Math.round(aggregate?.totalVolume ?? 0),
      totalSets: aggregate?.totalSets ?? 0,
      workingSets: aggregate?.workingSets ?? 0,
      prCount: null,
      exerciseNames: aggregate?.exerciseNames ?? [],
      exerciseGroups: aggregate?.exerciseGroups ?? [],
      likes_count: extractRelationCount(workout.workout_likes),
      comments_count: extractRelationCount(workout.workout_comments),
      has_liked: likedWorkoutIds.has(workout.id),
    };
  });
}

export function collectWorkoutCardSamples(cards: readonly WorkoutFeedItem[]): Map<string, PersonalRecordSetSample[]> {
  return new Map(cards.map(card => [card.id, samplesFromWorkoutCard(card)]));
}
