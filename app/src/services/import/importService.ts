import { getAuthenticatedUserOrThrow } from '@/services/authUserService';
import { getExercisesCatalog } from '@/services/exerciseCatalogService';
import type { ExerciseCatalogItem } from '@/services/exerciseCatalogService';
import { buildSetInsertRow } from '@/services/workoutSetPreparation';
import { supabase } from '@/services/supabase';
import type { WorkoutSetDraft } from '@/services/workoutSession.types';
import type { Json } from '@/types/database';
import { loadAllRows } from '@/services/queryPages';
import { completePendingMutation, getPendingMutation } from '@/services/pendingMutationService';
import { invalidateExerciseCatalogCache, invalidateWorkoutDataCache } from '@/services/dataCache';
import { INPUT_LIMITS, normalizeWriteText, sanitizeText } from '@/utils/inputValidation';
import {
  EXERCISE_EQUIPMENT_FILTER_KEYWORDS,
  resolveExerciseMuscleKey,
  type ExerciseEquipmentKey,
} from '@/constants/exerciseCatalog';
import {
  collectExerciseTitles,
  parseHevyCsv,
  type HevyParseResult,
  type HevyParsedWorkout,
} from './hevyCsv';

export type ImportSource = 'hevy';

export type ExerciseMatchKind = 'exact' | 'alias' | 'none';

export type ExerciseMatch = {
  /** The name as it appears in the export. */
  title: string;
  exerciseId: string | null;
  /** The catalogue name we landed on, so the preview can show the pairing. */
  matchedName: string | null;
  kind: ExerciseMatchKind;
};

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

/**
 * Case, accents and punctuation all vary between an export and our catalogue
 * ("Máquina" vs "maquina", "Rosca Scott (Halter)" vs "Rosca Scott - Halter"),
 * so names are compared on letters and digits alone.
 */
function normalizeTitle(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Equipment / spelling bridges shared with the exercise search bar. */
function applyEquipmentSynonyms(normalized: string): string {
  return normalized
    .replace(/\bbarra\b/g, 'bar')
    .replace(/\btbar\b/g, 't bar')
    .replace(/\bhalteres?\b/g, 'dumbbell')
    .replace(/\bmaquina\b/g, 'machine')
    .replace(/\bpolia\b/g, 'cable');
}

/**
 * Movement words that mean the same lift in PT and EN.
 * Kept tight on purpose — loose aliases (e.g. bare "press") would cross wires.
 */
const MOVEMENT_TOKEN_CANONICAL: Record<string, string> = {
  remada: 'row',
  row: 'row',
  rows: 'row',
  puxada: 'pulldown',
  pulldown: 'pulldown',
  pulldowns: 'pulldown',
  supino: 'bench',
  bench: 'bench',
  agachamento: 'squat',
  squat: 'squat',
  squats: 'squat',
  rosca: 'curl',
  curl: 'curl',
  curls: 'curl',
  desenvolvimento: 'press',
  terra: 'deadlift',
  deadlift: 'deadlift',
  stiff: 'rdl',
  romeno: 'rdl',
};

const TITLE_STOP_WORDS = new Set([
  'a',
  'an',
  'and',
  'com',
  'da',
  'das',
  'de',
  'do',
  'dos',
  'e',
  'em',
  'in',
  'na',
  'nas',
  'no',
  'nos',
  'of',
  'on',
  'para',
  'the',
]);

/**
 * Sorted significant tokens after PT/EN equipment + movement synonyms.
 * "Remada na Barra T" and "T-Bar Row" both become "bar row t".
 */
export function titleTokenKey(value: string): string {
  const normalized = applyEquipmentSynonyms(normalizeTitle(value));
  const tokens = normalized
    .split(' ')
    .filter(Boolean)
    .map((token) => MOVEMENT_TOKEN_CANONICAL[token] ?? token)
    .filter((token) => token.length > 0 && !TITLE_STOP_WORDS.has(token));

  return [...new Set(tokens)].sort().join(' ');
}

function isShortenedTokenKey(aliasKey: string, canonicalKey: string): boolean {
  if (!aliasKey || !canonicalKey || aliasKey === canonicalKey) {
    return false;
  }

  const aliasTokens = aliasKey.split(' ');
  const canonicalTokens = canonicalKey.split(' ');

  if (aliasTokens.length >= canonicalTokens.length) {
    return false;
  }

  const canonicalSet = new Set(canonicalTokens);
  return aliasTokens.every((token) => canonicalSet.has(token));
}

function inferEquipmentKey(title: string): ExerciseEquipmentKey | null {
  const normalized = applyEquipmentSynonyms(normalizeTitle(title));

  // T-bar / landmine style titles mention "bar" and must not become "machine"
  // just because Hevy's export sometimes says "maquina" nearby in other rows.
  if (/\bt\b/.test(normalized) && /\bbar\b/.test(normalized)) {
    return 'barbell';
  }

  for (const [key, keywords] of Object.entries(EXERCISE_EQUIPMENT_FILTER_KEYWORDS)) {
    for (const keyword of keywords) {
      const needle = applyEquipmentSynonyms(normalizeTitle(keyword.replace(/_/g, ' ')));
      if (needle.length > 2 && normalized.includes(needle)) {
        return key as ExerciseEquipmentKey;
      }
    }
  }

  return null;
}

function catalogQuality(item: ExerciseCatalogItem): number {
  let score = item.is_custom ? 0 : 80;
  if (item.listed !== false) score += 50;
  if (item.name_en) score += 20;
  if (item.name_pt) score += 20;
  return score;
}

function preferCatalogItem(candidate: ExerciseCatalogItem, current: ExerciseCatalogItem | undefined): boolean {
  if (!current) return true;
  return catalogQuality(candidate) > catalogQuality(current);
}

function indexCatalog(catalog: ExerciseCatalogItem[]) {
  const exact = new Map<string, ExerciseCatalogItem>();
  const byAlias = new Map<string, ExerciseCatalogItem>();
  const byTokens = new Map<string, ExerciseCatalogItem>();

  for (const item of catalog) {
    for (const name of [item.name, item.name_en, item.name_pt]) {
      if (!name) continue;

      const exactKey = normalizeTitle(name);
      if (exactKey && preferCatalogItem(item, exact.get(exactKey))) {
        exact.set(exactKey, item);
      }

      const tokenKey = titleTokenKey(name);
      if (tokenKey && preferCatalogItem(item, byTokens.get(tokenKey))) {
        byTokens.set(tokenKey, item);
      }
    }

    const ownTokenKeys = [item.name, item.name_en, item.name_pt]
      .filter((name): name is string => Boolean(name))
      .map((name) => titleTokenKey(name))
      .filter(Boolean);

    for (const alias of item.aliases ?? []) {
      if (!alias) continue;
      const aliasTokenKey = titleTokenKey(alias);
      if (ownTokenKeys.some((key) => isShortenedTokenKey(aliasTokenKey, key))) {
        continue;
      }
      const aliasKey = normalizeTitle(alias);
      if (aliasKey && preferCatalogItem(item, byAlias.get(aliasKey))) {
        byAlias.set(aliasKey, item);
      }
      if (aliasTokenKey && preferCatalogItem(item, byTokens.get(aliasTokenKey))) {
        byTokens.set(aliasTokenKey, item);
      }
    }
  }

  return { exact, byAlias, byTokens };
}

function splitCollapsedHevyTitles(matches: ExerciseMatch[]): ExerciseMatch[] {
  const indicesByExerciseId = new Map<string, number[]>();

  matches.forEach((match, index) => {
    if (!match.exerciseId) {
      return;
    }

    const indices = indicesByExerciseId.get(match.exerciseId) ?? [];
    indices.push(index);
    indicesByExerciseId.set(match.exerciseId, indices);
  });

  const result = matches.map((match) => ({ ...match }));

  for (const indices of indicesByExerciseId.values()) {
    const tokenKeys = new Set(indices.map((index) => titleTokenKey(result[index].title)));
    if (tokenKeys.size <= 1) {
      continue;
    }

    let keepIndex = indices[0];
    let keepScore = -1;

    for (const index of indices) {
      const titleKey = titleTokenKey(result[index].title);
      const catalogKey = result[index].matchedName ? titleTokenKey(result[index].matchedName as string) : '';
      const score =
        (result[index].kind === 'exact' ? 100 : 0) +
        (titleKey === catalogKey ? 50 : 0) +
        titleKey.split(' ').length;

      if (score > keepScore) {
        keepScore = score;
        keepIndex = index;
      }
    }

    const keepTokenKey = titleTokenKey(result[keepIndex].title);

    for (const index of indices) {
      if (titleTokenKey(result[index].title) === keepTokenKey) {
        continue;
      }

      result[index] = {
        title: result[index].title,
        exerciseId: null,
        matchedName: null,
        kind: 'none',
      };
    }
  }

  return result;
}

/**
 * Match Hevy titles to the catalogue.
 *
 * 1. Exact letters/digits after normalisation ("Supino - Barra" = "Supino (Barra)").
 * 2. Catalogue aliases (listed winners keep unlisted Hevy names).
 * 3. Token alias: same significant words after PT/EN synonyms
 *    ("Remada na Barra T" = "T-Bar Row"). Still requires the *same* set of
 *    movement+equipment tokens, so "Supino Máquina" never lands on "Supino Barra".
 */
export function matchExerciseTitles(
  titles: string[],
  catalog: ExerciseCatalogItem[]
): ExerciseMatch[] {
  const { exact, byAlias, byTokens } = indexCatalog(catalog);

  const matches = titles.map((title) => {
    const exactHit = exact.get(normalizeTitle(title));
    if (exactHit) {
      return {
        title,
        exerciseId: exactHit.id,
        matchedName: exactHit.name,
        kind: 'exact' as const,
      };
    }

    const aliasHit = byAlias.get(normalizeTitle(title));
    if (aliasHit) {
      return {
        title,
        exerciseId: aliasHit.id,
        matchedName: aliasHit.name,
        kind: 'alias' as const,
      };
    }

    const tokenHit = byTokens.get(titleTokenKey(title));
    if (tokenHit) {
      return {
        title,
        exerciseId: tokenHit.id,
        matchedName: tokenHit.name,
        kind: 'alias' as const,
      };
    }

    return { title, exerciseId: null, matchedName: null, kind: 'none' as const };
  });

  return splitCollapsedHevyTitles(matches);
}

// ponytail: import matching checks (no test runner in app/)
if (typeof __DEV__ !== 'undefined' && __DEV__) {
  console.assert(
    titleTokenKey('Remada na Barra T') === titleTokenKey('T-Bar Row'),
    'Remada na Barra T ↔ T-Bar Row tokens'
  );
  console.assert(
    titleTokenKey('Remada na Barra T') === titleTokenKey('Remada T-Bar'),
    'Remada na Barra T ↔ Remada T-Bar tokens'
  );
  console.assert(
    titleTokenKey('Supino Maquina') !== titleTokenKey('Supino Barra'),
    'machine bench must not equal barbell bench'
  );
  console.assert(
    titleTokenKey('Puxada alta na polia (maquina)') !== titleTokenKey('Puxada alta (maquina)'),
    'polia machine pulldown must not equal machine pulldown'
  );

  const latPulldown = {
    id: 'lat-pulldown-machine',
    name: 'Lat Pulldown (Machine)',
    name_en: 'Lat Pulldown (Machine)',
    name_pt: 'Puxada Alta na Polia (Máquina)',
    aliases: ['Puxada Alta (Máquina)', 'Puxada Alta (Maquina)'],
    is_custom: false,
    listed: true,
  } as ExerciseCatalogItem;

  const pulldownMatches = matchExerciseTitles(
    ['Puxada alta na polia (maquina)', 'Puxada alta (maquina)'],
    [latPulldown]
  );
  console.assert(
    pulldownMatches[0]?.exerciseId === latPulldown.id && pulldownMatches[0]?.kind === 'exact',
    'full polia title still maps to lat pulldown'
  );
  console.assert(
    pulldownMatches[1]?.kind === 'none' && pulldownMatches[1]?.exerciseId === null,
    'short machine pulldown must not collapse onto the polia row'
  );

  const tBar = {
    id: 't-bar',
    name: 'T-Bar Row',
    name_en: 'T-Bar Row',
    name_pt: 'Remada na Barra T',
    aliases: ['Remada T-Bar'],
    is_custom: false,
    listed: true,
  } as ExerciseCatalogItem;
  const tBarMatches = matchExerciseTitles(['Remada na Barra T', 'T-Bar Row'], [tBar]);
  console.assert(
    tBarMatches.every((match) => match.exerciseId === tBar.id),
    'PT and EN t-bar titles stay the same exercise'
  );
}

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
  const idByTitle = new Map<string, string>();

  for (const match of matches) {
    idByTitle.set(match.title, match.exerciseId ?? `custom:${titleTokenKey(match.title)}`);
  }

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
    const sameIds =
      sameLength &&
      desired.every((block, index) => {
        const current = stored[index];
        if (!current) {
          return false;
        }

        if (block.exerciseId === current.exerciseId) {
          return true;
        }

        if (block.exerciseId.startsWith('custom:')) {
          return titleTokenKey(current.name) === block.exerciseId.slice('custom:'.length);
        }

        return false;
      });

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
      if (
        current &&
        (block.exerciseId === current.exerciseId ||
          (block.exerciseId.startsWith('custom:') &&
            titleTokenKey(current.name) === block.exerciseId.slice('custom:'.length)))
      ) {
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
  const idByTitle = new Map<string, string>();
  const toCreate: { title: string; input: { name: string; muscleGroup: string | null; equipment: ExerciseEquipmentKey | null } }[] = [];

  for (const match of plan.matches) {
    if (match.exerciseId) {
      idByTitle.set(match.title, match.exerciseId);
      continue;
    }

    // Nothing in the catalogue answers to this name, so the history keeps it as
    // the user's own exercise rather than being quietly dropped.
    const muscleKey = resolveExerciseMuscleKey({ name: match.title });
    const equipmentKey = inferEquipmentKey(match.title);

    toCreate.push({
      title: match.title,
      input: { name: match.title, muscleGroup: muscleKey ?? null, equipment: equipmentKey ?? null },
    });
  }

  if (toCreate.length === 0) {
    return { idByTitle, created: 0 };
  }

  const { data, error } = await supabase.rpc('ensure_import_exercises', {
    p_expected_user_id: userId,
    p_exercises: toCreate.map((entry) => ({
      name: sanitizeText(entry.input.name, { maxLength: INPUT_LIMITS.nameMax, allowEmpty: false }),
      muscle_group: entry.input.muscleGroup,
      equipment: entry.input.equipment,
    })),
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

type WorkoutExerciseBlock = {
  exerciseId: string;
  notes: string | null;
  sets: WorkoutSetDraft[];
};

/**
 * Group a parsed workout into the exercises it touches, in first-seen order,
 * merging repeat appearances of the same exercise under one block (mirrors the
 * single-workout path, where workout_exercises is unique per exercise).
 */
function collectWorkoutExercises(
  workout: HevyParsedWorkout,
  idByTitle: Map<string, string>
): WorkoutExerciseBlock[] {
  const blocks: WorkoutExerciseBlock[] = [];
  const blockByExerciseId = new Map<string, WorkoutExerciseBlock>();

  for (const exercise of workout.exercises) {
    const exerciseId = idByTitle.get(exercise.title);
    if (!exerciseId) throw new Error(`Exercise mapping missing: ${exercise.title}`);

    let block = blockByExerciseId.get(exerciseId);
    if (!block) {
      block = { exerciseId, notes: null, sets: [] };
      blockByExerciseId.set(exerciseId, block);
      blocks.push(block);
    }

    if (exercise.notes && !block.notes) {
      block.notes = exercise.notes;
    }

    for (const set of exercise.sets) {
      block.sets.push({
        exerciseId,
        setNumber: set.setNumber,
        weight: set.weightKg,
        reps: set.reps,
        setType: set.setType,
      });
    }
  }

  return blocks;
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
  const mutation = await getPendingMutation(userId, 'import-batch', payload);
  const result = await withWriteRetry(async () => {
    const { data, error } = await supabase.rpc('import_workouts_atomic', {
      p_expected_user_id: userId,
      p_mutation_id: mutation.mutationId,
      p_batch: payload,
    });
    if (error) throw Object.assign(new Error(`Import failed: ${error.message}`), { code: error.code });
    invalidateWorkoutDataCache(userId);
    if (!data || typeof data !== 'object' || Array.isArray(data)
      || typeof data.workouts !== 'number' || typeof data.sets !== 'number' || typeof data.skipped !== 'number') {
      throw new Error('Invalid import response. Retry to confirm the saved batch.');
    }
    return { workouts: data.workouts, sets: data.sets, skipped: data.skipped };
  });
  await completePendingMutation(mutation);
  return result;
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
      const mutation = await getPendingMutation(userId, `repair:${workoutId}`, [payload, mode]);
      await withWriteRetry(async () => {
        const { error } = await supabase.rpc('repair_imported_workout_atomic', {
          p_expected_user_id: userId,
          p_mutation_id: mutation.mutationId,
          p_workout_id: workoutId,
          p_workout: payload.workout,
          p_exercises: payload.exercises,
          p_sets: payload.sets,
          p_mode: mode,
          p_expected_snapshot: snapshot as Json,
        });
        if (error) throw Object.assign(new Error(`Repair failed: ${error.message}`), { code: error.code });
        invalidateWorkoutDataCache(userId);
      });
      await completePendingMutation(mutation);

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
