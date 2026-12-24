import type { Tables } from '@/types/database';

export type WorkoutSetType = Exclude<Tables<'sets'>['set_type'], null>;
export function normalizeSetType(value: string | null | undefined): WorkoutSetType {
  if (!value) {
    return 'normal';
  }

  const normalized = value.trim().toLowerCase();

  if (normalized === 'normal' || normalized === 'working') {
    return 'normal';
  }
  if (normalized === 'warmup') {
    return 'warmup';
  }
  if (normalized === 'dropset' || normalized === 'drop') {
    return 'drop';
  }
  if (normalized === 'failure') {
    return 'failure';
  }

  return 'normal';
}

export type WorkoutSetSide = Tables<'sets'>['side'];

export type WorkoutSetDraft = {
  exerciseId: string | null | undefined;
  setNumber: number | null | undefined;
  weight?: number | null;
  reps?: number | null;
  rir?: number | null;
  setType?: WorkoutSetType | string | null;
  side?: WorkoutSetSide | string | null;
};

export type WorkoutSetProgressDraft = WorkoutSetDraft & {
  completed?: boolean | null;
};

export type CreateWorkoutWithSetsInput = {
  expectedUserId: string | null;
  name: string;
  notes?: string | null;
  templateId?: string | null;
  exerciseRestSecondsByExerciseId?: Record<string, number | null | undefined>;
  /** Map of exercise.id → per-workout notes snapshot. */
  notesByExerciseId?: Record<string, string | null | undefined>;
  startTime: string;
  sessionStartTime?: string;
  endTime: string;
  setDrafts: WorkoutSetDraft[];
};

export type CreateWorkoutWithSetsResult = {
  startTime: string;
  endTime: string;
  workoutId: string;
  insertedSetCount: number;
};

export type FinishWorkoutInput = {
  expectedUserId: string | null;
  name: string;
  notes?: string | null;
  templateId?: string | null;
  exerciseRestSecondsByExerciseId?: Record<string, number | null | undefined>;
  notesByExerciseId?: Record<string, string | null | undefined>;
  startTime: string;
  sessionStartTime?: string;
  endTime?: string;
  setDrafts: WorkoutSetProgressDraft[];
};

export type FinishWorkoutResult = {
  prCheckFailed?: boolean;
  workoutId: string;
  insertedSetCount: number;
  completedSetCount: number;
  /** Completed sets excluding warm-ups, for the "working sets only" preference. */
  completedWorkingSetCount: number;
  totalVolume: number;
  durationSeconds: number;
  startTime: string;
  endTime: string;
  prCount: number;
  /** Exercises that set the records counted in prCount, so the summary can say which. */
  prExerciseIds: string[];
};

export type WorkoutSaveValidationCode = 'no-completed-sets' | 'no-valid-set-rows' | 'session-already-saved';

export class WorkoutSaveValidationError extends Error {
  readonly code: WorkoutSaveValidationCode;

  constructor(code: WorkoutSaveValidationCode, message: string) {
    super(message);
    this.name = 'WorkoutSaveValidationError';
    this.code = code;
  }
}

export function calculateDurationSeconds(startIso: string, endIso: string): number {
  const startMs = new Date(startIso).getTime();
  const endMs = new Date(endIso).getTime();

  if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) {
    return 0;
  }

  return Math.max(0, Math.floor((endMs - startMs) / 1000));
}
