import { getAuthenticatedUserOrThrow } from '@/services/authUserService';
import { getExercisesCatalog } from '@/services/exerciseCatalogService';
import type { ExerciseCatalogItem } from '@/services/exerciseCatalogService';
import { buildSetInsertRow } from '@/services/workoutSetPreparation';
import { supabase } from '@/services/supabase';
import type { Json } from '@/types/database';
import { loadAllRows } from '@/services/queryPages';
import { runPendingMutation } from '@/services/pendingMutationService';
import { invalidateExerciseCatalogCache, invalidateWorkoutDataCache } from '@/services/dataCache';
import { INPUT_LIMITS, normalizeWriteText, sanitizeText } from '@/utils/inputValidation';
import {
  collectExerciseTitles,
  parseHevyCsv,
  type HevyParseResult,
  type HevyParsedWorkout,
} from './hevyCsv';

import { collectWorkoutExercises, matchExerciseTitles, matchesStoredExercise, planExerciseResolution, previewExerciseIds } from './importExercises';
import type { ExerciseMatch, WorkoutExerciseBlock } from './importExercises';

export type ImportSource = 'hevy';

export type ImportPlan = {
  ownerUserId: string;
  source: ImportSource;
  parse: HevyParseResult;
  matches: ExerciseMatch[];
  unmatchedTitles: string[];
  duplicateStartTimes: string[];
  importableWorkouts: number;
  repairChanges: RepairChange[];
  repairSnapshots: Record<string, Json>;
};

export type RepairChange = {
  workoutId: string;
  workoutName: string;
  startTime: string;
  hevyTitle: string;
  fromName: string;
  toName: string;
  mode: 'remap' | 'rebuild';
};

export type ImportProgress = {
  done: number;
  total: number;
};

export type ImportSummary = {
  importedWorkouts: number;
  importedSets: number;
  skippedDuplicates: number;
  createdExercises: number;
  repairedWorkouts: number;
  failedWorkouts: { title: string; startTime: string; reason: string }[];
};

async function findExistingWorkouts(
  startTimes: string[], userId: string
): Promise<Map<string, { id: string; name: string }>> {
  const existing = new Map<string, { id: string; name: string }>();
  if (startTimes.length === 0) return existing;
  const sorted = [...startTimes].sort();
  const rows = await loadAllRows(() => supabase
    .from('workouts')
    .select('id, name, start_time')
    .eq('user_id', userId)
    .gte('start_time', sorted[0])
    .lte('start_time', sorted[sorted.length - 1]), 'Unable to load imported workouts');
  const wanted = new Set(startTimes);
  for (const row of rows) {
    if (typeof row.start_time !== 'string' || typeof row.id !== 'string') continue;
    const key = new Date(row.start_time).toISOString();
    if (wanted.has(key)) existing.set(key, { id: row.id, name: row.name ?? 'Untitled Workout' });
  }
  return existing;
}

type StoredWorkoutExercise = {
  id: string;
  workoutId: string;
  exerciseId: string;
  order: number;
  name: string;
};

async function loadStoredWorkoutExercises(workoutIds: string[]): Promise<Map<string, StoredWorkoutExercise[]>> {
  const byWorkout = new Map<string, StoredWorkoutExercise[]>();

  if (workoutIds.length === 0) {
    return byWorkout;
  }

  for (let start = 0; start < workoutIds.length; start += 100) {
    const chunk = workoutIds.slice(start, start + 100);
    const data = await loadAllRows(() => supabase
      .from('workout_exercises')
      .select('id, workout_id, exercise_id, order, exercises(name, name_en, name_pt)')
      .in('workout_id', chunk), 'Unable to load imported exercises');

    for (const row of data ?? []) {
      if (typeof row.id !== 'string' || typeof row.workout_id !== 'string' || typeof row.exercise_id !== 'string') {
        continue;
      }

      const exercise = row.exercises as { name?: string | null; name_en?: string | null; name_pt?: string | null } | null;
      const stored: StoredWorkoutExercise = {
        id: row.id,
        workoutId: row.workout_id,
        exerciseId: row.exercise_id,
        order: typeof row.order === 'number' ? row.order : 0,
        name: exercise?.name_pt || exercise?.name_en || exercise?.name || row.exercise_id,
      };

      const list = byWorkout.get(row.workout_id) ?? [];
      list.push(stored);
      byWorkout.set(row.workout_id, list);
    }
  }

  for (const list of byWorkout.values()) {
    list.sort((left, right) => left.order - right.order);
  }

  return byWorkout;
}

function desiredNameForTitle(title: string, matches: ExerciseMatch[]): string {
  const match = matches.find((item) => item.title === title);
  if (match?.matchedName) {
    return match.matchedName;
  }

  return title;
}

async function buildRepairChanges(
  parse: HevyParseResult,
  matches: ExerciseMatch[],
  duplicateStartTimes: string[],
  existing: Map<string, { id: string; name: string }>,
  snapshotExercises?: Map<string, StoredWorkoutExercise[]>
): Promise<RepairChange[]> {
  if (duplicateStartTimes.length === 0) {
    return [];
  }

  const storedByWorkout = snapshotExercises ?? await loadStoredWorkoutExercises([...existing.values()].map((row) => row.id));
  const idByTitle = previewExerciseIds(matches);

  const changes: RepairChange[] = [];
  const duplicates = new Set(duplicateStartTimes);

  for (const workout of parse.workouts) {
    if (!duplicates.has(workout.startTime)) {
      continue;
    }

    const storedWorkout = existing.get(workout.startTime);
    if (!storedWorkout) {
      continue;
    }

    const desired = collectWorkoutExercises(workout, idByTitle);
    const stored = storedByWorkout.get(storedWorkout.id) ?? [];
    const sameLength = desired.length === stored.length;
    const sameIds = sameLength && desired.every((block, index) => matchesStoredExercise(block.exerciseId, stored[index]));

    if (sameIds) {
      continue;
    }

    const mode: RepairChange['mode'] = sameLength ? 'remap' : 'rebuild';
    const titleByDesiredId = new Map<string, string>();

    for (const exercise of workout.exercises) {
      const desiredId = idByTitle.get(exercise.title);
      if (desiredId && !titleByDesiredId.has(desiredId)) {
        titleByDesiredId.set(desiredId, exercise.title);
      }
    }

    desired.forEach((block, index) => {
      const current = stored[index];
      if (matchesStoredExercise(block.exerciseId, current)) {
        return;
      }

      const hevyTitle = titleByDesiredId.get(block.exerciseId) ?? current?.name ?? block.exerciseId;

      changes.push({
        workoutId: storedWorkout.id,
        workoutName: storedWorkout.name,
        startTime: workout.startTime,
        hevyTitle,
        fromName: current?.name ?? stored.map((row) => row.name).join(', '),
        toName: desiredNameForTitle(hevyTitle, matches),
        mode,
      });
    });
  }

  return changes;
}

async function captureRepairSnapshots(workoutIds: string[]): Promise<Record<string, Json>> {
  const snapshots: Record<string, Json> = {};
  for (let start = 0; start < workoutIds.length; start += 100) {
    const chunk = workoutIds.slice(start, start + 100);
    const { data, error } = await supabase.rpc('import_workout_snapshots', { p_workout_ids: chunk });
    if (error || !data || typeof data !== 'object' || Array.isArray(data)) {
      throw new Error(`Unable to capture repair preview: ${error?.message ?? 'Invalid response'}`);
    }
    for (const id of chunk) {
      const snapshot = data[id];
      if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot) || !Array.isArray(snapshot.exercises)) {
        throw new Error('Imported workout changed or became unavailable. Build a new preview.');
      }
      snapshots[id] = snapshot;
    }
  }
  return snapshots;
}

function exercisesFromRepairSnapshots(
  snapshots: Record<string, Json>, catalog: ExerciseCatalogItem[]
): Map<string, StoredWorkoutExercise[]> {
  const byId = new Map(catalog.map((exercise) => [exercise.id, exercise]));
  const result = new Map<string, StoredWorkoutExercise[]>();
  for (const [workoutId, snapshot] of Object.entries(snapshots)) {
    if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot) || !Array.isArray(snapshot.exercises)) {
      throw new Error('Invalid repair preview snapshot.');
    }
    const rows = snapshot.exercises.map((row): StoredWorkoutExercise => {
      if (!row || typeof row !== 'object' || Array.isArray(row) || typeof row.id !== 'string'
        || typeof row.exercise_id !== 'string' || typeof row.order !== 'number') {
        throw new Error('Invalid exercise in repair preview snapshot.');
      }
      const exercise = byId.get(row.exercise_id);
      return { id: row.id, workoutId, exerciseId: row.exercise_id, order: row.order,
        name: exercise?.name_pt || exercise?.name_en || exercise?.name || row.exercise_id };
    });
    result.set(workoutId, rows.sort((left, right) => left.order - right.order));
  }
  return result;
}

export async function buildImportPlan(csvText: string): Promise<ImportPlan> {
  const user = await getAuthenticatedUserOrThrow();
  const parse = parseHevyCsv(csvText);
  const titles = collectExerciseTitles(parse);
  const catalog = await getExercisesCatalog({ includeUnlisted: true });
  const matches = matchExerciseTitles(titles, catalog);

  const existing = await findExistingWorkouts(parse.workouts.map((workout) => workout.startTime), user.id);
  const duplicateStartTimes = parse.workouts
    .map((workout) => workout.startTime)
    .filter((startTime) => existing.has(startTime));
  const candidates = await buildRepairChanges(parse, matches, duplicateStartTimes, existing);
  const repairIds = new Set(candidates.map((change) => change.workoutId));
  const repairSnapshots = await captureRepairSnapshots([...repairIds]);
  const repairExisting = new Map([...existing].filter(([, workout]) => repairIds.has(workout.id)));
  const repairStartTimes = duplicateStartTimes.filter((time) => repairExisting.has(time));
  const repairChanges = await buildRepairChanges(parse, matches, repairStartTimes, repairExisting,
    exercisesFromRepairSnapshots(repairSnapshots, catalog));

  return {
    source: 'hevy',
    ownerUserId: user.id,
    parse,
    matches,
    unmatchedTitles: matches.filter((match) => match.kind === 'none').map((match) => match.title),
    duplicateStartTimes,
    importableWorkouts: parse.workouts.length - duplicateStartTimes.length,
    repairChanges,
    repairSnapshots,
  };
}

async function resolveExerciseIds(
  plan: ImportPlan,
  userId: string
): Promise<{ idByTitle: Map<string, string>; created: number }> {
  const { idByTitle, toCreate } = planExerciseResolution(plan.matches);

  if (toCreate.length === 0) {
    return { idByTitle, created: 0 };
  }

  const { data, error } = await supabase.rpc('ensure_import_exercises', {
    p_expected_user_id: userId,
    p_exercises: toCreate.map(entry => entry.row),
  });
  if (!error) invalidateExerciseCatalogCache(userId);
  if (error || !data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error(`Unable to resolve imported exercises: ${error?.message ?? 'Invalid response'}`);
  }
  const ids = data.ids;
  if (!Array.isArray(ids) || ids.length !== toCreate.length || ids.some((id) => typeof id !== 'string')) {
    throw new Error('Invalid imported exercise identities.');
  }
  toCreate.forEach((entry, index) => idByTitle.set(entry.title, ids[index] as string));
  return { idByTitle, created: typeof data.created === 'number' ? data.created : 0 };
}

const IMPORT_BATCH_SIZE = 20;
const MAX_WRITE_ATTEMPTS = 3;

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Transient errors worth another go: network blips, gateway timeouts, rate
 * limits (429) and statement-timeout style Postgres codes. A schema/constraint
 * error is not transient and is rethrown immediately.
 */
function isTransientError(error: unknown): boolean {
  const message = (error instanceof Error ? error.message : String(error ?? '')).toLowerCase();
  const code = (error as { code?: string })?.code ?? '';

  if (/failed to fetch|network|timeout|temporar|too many|rate limit|429|502|503|504/.test(message)) {
    return true;
  }

  return ['57014', '08000', '08006', '53300', '53400'].includes(code);
}

async function withWriteRetry<T>(run: () => Promise<T>): Promise<T> {
  let lastError: unknown;

  for (let attempt = 0; attempt < MAX_WRITE_ATTEMPTS; attempt += 1) {
    try {
      return await run();
    } catch (error) {
      lastError = error;
      if (attempt < MAX_WRITE_ATTEMPTS - 1 && isTransientError(error)) {
        await delay(500 * 2 ** attempt);
        continue;
      }
      throw error;
    }
  }

  throw lastError;
}

function buildImportPayload(workout: HevyParsedWorkout, blocks: WorkoutExerciseBlock[]) {
  if (blocks.length === 0) throw new Error('Imported workout has no exercises.');
  const sets = blocks.flatMap((block) => block.sets.map((draft, index) => {
    const row = buildSetInsertRow('', { ...draft, setNumber: index + 1 });
    if (!row) throw new Error('Imported set is invalid.');
    return {
      exercise_id: row.exercise_id,
      set_number: row.set_number,
      weight: row.weight ?? null,
      reps: row.reps ?? null,
      rir: row.rir ?? null,
      set_type: row.set_type ?? 'normal',
      side: row.side ?? 'both',
    };
  }));
  return {
    workout: {
      name: sanitizeText(workout.title, { maxLength: INPUT_LIMITS.nameMax, allowEmpty: true }) ?? 'Untitled Workout',
      notes: normalizeWriteText(workout.description, INPUT_LIMITS.notesMax),
      start_time: workout.startTime,
      end_time: workout.endTime,
      session_started_at: workout.startTime,
      template_id: null,
    },
    exercises: blocks.map((block, index) => ({
      exercise_id: block.exerciseId,
      order: index + 1,
      rest_time: 90,
      notes: normalizeWriteText(block.notes, 1000),
    })),
    sets,
  };
}

async function writeWorkoutBatch(
  userId: string, batch: HevyParsedWorkout[], idByTitle: Map<string, string>
): Promise<{ workouts: number; sets: number; skipped: number }> {
  const payload = batch.map((workout) => buildImportPayload(workout, collectWorkoutExercises(workout, idByTitle)));
  return runPendingMutation(userId, 'import-batch', payload, ({ mutationId }) => withWriteRetry(async () => {
    const { data, error } = await supabase.rpc('import_workouts_atomic', {
      p_expected_user_id: userId,
      p_mutation_id: mutationId,
      p_batch: payload,
    });
    if (error) throw Object.assign(new Error(`Import failed: ${error.message}`), { code: error.code });
    invalidateWorkoutDataCache(userId);
    if (!data || typeof data !== 'object' || Array.isArray(data)
      || typeof data.workouts !== 'number' || typeof data.sets !== 'number' || typeof data.skipped !== 'number') {
      throw new Error('Invalid import response. Retry to confirm the saved batch.');
    }
    return { workouts: data.workouts, sets: data.sets, skipped: data.skipped };
  }));
}

async function applyRepair(
  plan: ImportPlan,
  idByTitle: Map<string, string>,
  options: { onProgress?: (progress: ImportProgress) => void } = {}
): Promise<{ repairedWorkouts: number; failedWorkouts: ImportSummary['failedWorkouts'] }> {
  const workoutIds = [...new Set(plan.repairChanges.map((change) => change.workoutId))];
  const csvByStartTime = new Map(plan.parse.workouts.map((workout) => [workout.startTime, workout]));
  const modeByWorkout = new Map(plan.repairChanges.map((change) => [change.workoutId, change.mode]));

  const failedWorkouts: ImportSummary['failedWorkouts'] = [];
  let repairedWorkouts = 0;

  for (let index = 0; index < workoutIds.length; index += 1) {
    const workoutId = workoutIds[index];
    const change = plan.repairChanges.find((item) => item.workoutId === workoutId);
    const csvWorkout = change ? csvByStartTime.get(change.startTime) : undefined;

    try {
      if (!csvWorkout) {
        throw new Error('Imported workout was not in the file.');
      }

      const payload = buildImportPayload(csvWorkout, collectWorkoutExercises(csvWorkout, idByTitle));
      const mode = modeByWorkout.get(workoutId) ?? 'rebuild';
      const snapshot = plan.repairSnapshots?.[workoutId];
      if (!snapshot) throw new Error('Original repair preview is missing. Build a new preview.');
      const userId = plan.ownerUserId;
      await runPendingMutation(userId, `repair:${workoutId}`, [payload, mode], ({ mutationId }) => withWriteRetry(async () => {
        const { error } = await supabase.rpc('repair_imported_workout_atomic', {
          p_expected_user_id: userId,
          p_mutation_id: mutationId,
          p_workout_id: workoutId,
          p_workout: payload.workout,
          p_exercises: payload.exercises,
          p_sets: payload.sets,
          p_mode: mode,
          p_expected_snapshot: snapshot as Json,
        });
        if (error) throw Object.assign(new Error(`Repair failed: ${error.message}`), { code: error.code });
        invalidateWorkoutDataCache(userId);
      }));

      repairedWorkouts += 1;
    } catch (error) {
      failedWorkouts.push({
        title: csvWorkout?.title ?? change?.workoutName ?? 'Workout',
        startTime: change?.startTime ?? '',
        reason: error instanceof Error ? error.message : 'Unknown error',
      });
    }

    options.onProgress?.({ done: index + 1, total: workoutIds.length });
  }

  return { repairedWorkouts, failedWorkouts };
}

export async function runRepair(
  plan: ImportPlan,
  options: { onProgress?: (progress: ImportProgress) => void } = {}
): Promise<{ repairedWorkouts: number; createdExercises: number; failedWorkouts: ImportSummary['failedWorkouts'] }> {
  const user = await getAuthenticatedUserOrThrow();
  if (plan.ownerUserId !== user.id) throw new Error('Account changed. Build a new import preview.');
  const { idByTitle, created } = await resolveExerciseIds(plan, user.id);
  const result = await applyRepair(plan, idByTitle, options);
  return { ...result, createdExercises: created };
}

export async function runImport(
  plan: ImportPlan,
  options: { onProgress?: (progress: ImportProgress) => void } = {}
): Promise<ImportSummary> {
  // Resolve the user once. The old path called supabase.auth.getUser() (a
  // network round-trip) inside every workout write, which tripped the auth rate
  // limit part-way through a large import and stranded the rest.
  const user = await getAuthenticatedUserOrThrow();

  if (plan.ownerUserId !== user.id) throw new Error('Account changed. Build a new import preview.');
  const { idByTitle, created } = await resolveExerciseIds(plan, user.id);

  const duplicates = new Set(plan.duplicateStartTimes);
  const pending = plan.parse.workouts.filter((workout) => !duplicates.has(workout.startTime));
  const repairWorkoutCount = new Set(plan.repairChanges.map((change) => change.workoutId)).size;
  const totalWork = pending.length + repairWorkoutCount;

  const summary: ImportSummary = {
    importedWorkouts: 0,
    importedSets: 0,
    skippedDuplicates: plan.duplicateStartTimes.length,
    createdExercises: created,
    repairedWorkouts: 0,
    failedWorkouts: [],
  };

  let done = 0;

  if (plan.repairChanges.length > 0) {
    const repair = await applyRepair(plan, idByTitle, {
      onProgress: (progress) => {
        options.onProgress?.({ done: progress.done, total: totalWork });
      },
    });
    summary.repairedWorkouts = repair.repairedWorkouts;
    summary.failedWorkouts.push(...repair.failedWorkouts);
    done = repairWorkoutCount;
  }

  for (let start = 0; start < pending.length; start += IMPORT_BATCH_SIZE) {
    const batch = pending.slice(start, start + IMPORT_BATCH_SIZE);

    try {
      const result = await writeWorkoutBatch(user.id, batch, idByTitle);
      summary.importedWorkouts += result.workouts;
      summary.importedSets += result.sets;
      summary.skippedDuplicates += result.skipped;
    } catch (error) {
      const reason = error instanceof Error ? error.message : 'Unknown error';
      for (const workout of batch) {
        summary.failedWorkouts.push({
          title: workout.title,
          startTime: workout.startTime,
          reason,
        });
      }
    }

    done += batch.length;
    options.onProgress?.({ done, total: totalWork });
  }

  return summary;
}
