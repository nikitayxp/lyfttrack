import type { ExerciseCatalogItem } from '@/services/exerciseCatalogService';
import type { WorkoutSetDraft } from '@/services/workoutSession.types';
import { INPUT_LIMITS, sanitizeText } from '@/utils/inputValidation';
import { EXERCISE_EQUIPMENT_FILTER_KEYWORDS, normalizeEquipmentKey, resolveExerciseMuscleKey } from '@/constants/exerciseCatalog';
import type { ExerciseEquipmentKey } from '@/constants/exerciseCatalog';
import type { HevyParsedWorkout } from './hevyCsv';

export type ExerciseMatchKind = 'exact' | 'alias' | 'none';

export type ExerciseMatch = {
  /** The name as it appears in the export. */
  title: string;
  exerciseId: string | null;
  /** The catalogue name we landed on, so the preview can show the pairing. */
  matchedName: string | null;
  kind: ExerciseMatchKind;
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
    .replaceAll(/[\u0300-\u036f]/g, '')
    .replaceAll(/[^a-z0-9]+/g, ' ')
    .replaceAll(/\s+/g, ' ')
    .trim();
}

/** Equipment / spelling bridges shared with the exercise search bar. */
function applyEquipmentSynonyms(normalized: string): string {
  return normalized
    .replaceAll(/\bbarra\b/g, 'bar')
    .replaceAll(/\btbar\b/g, 't bar')
    .replaceAll(/\bhalteres?\b/g, 'dumbbell')
    .replaceAll(/\bmaquina\b/g, 'machine')
    .replaceAll(/\bpolia\b/g, 'cable');
}

/**
 * Movement words that mean the same lift in PT and EN.
 * Kept tight on purpose — loose aliases (e.g. bare "press") would cross wires.
 */
const MOVEMENT_TOKEN_CANONICAL = new Map(Object.entries({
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
}));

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
    .map((token) => MOVEMENT_TOKEN_CANONICAL.get(token) ?? token)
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

  const entries = Object.entries(EXERCISE_EQUIPMENT_FILTER_KEYWORDS);
  for (const [key, keywords] of entries) {
    for (const keyword of keywords) {
      const needle = applyEquipmentSynonyms(normalizeTitle(keyword.replaceAll('_', ' ')));
      if (needle.length > 2 && normalized.includes(needle)) {
        return normalizeEquipmentKey(key);
      }
    }
  }

  return null;
}

function catalogQuality(item: ExerciseCatalogItem): number {
  let score = item.is_custom ? 0 : 80;
  if (item.listed !== false) {
    score += 50;
  }
  if (item.name_en) {
    score += 20;
  }
  if (item.name_pt) {
    score += 20;
  }
  return score;
}

function preferCatalogItem(candidate: ExerciseCatalogItem, current: ExerciseCatalogItem | undefined): boolean {
  if (!current) {
    return true;
  }
  return catalogQuality(candidate) > catalogQuality(current);
}

function indexCatalog(catalog: ExerciseCatalogItem[]) {
  const exact = new Map<string, ExerciseCatalogItem>();
  const byAlias = new Map<string, ExerciseCatalogItem>();
  const byTokens = new Map<string, ExerciseCatalogItem>();

  for (const item of catalog) {
    for (const name of [item.name, item.name_en, item.name_pt]) {
      if (!name) {
        continue;
      }

      const exactKey = normalizeTitle(name);
      if (exactKey && preferCatalogItem(item, exact.get(exactKey))) {
        exact.set(exactKey, item);
      }

      const tokenKey = titleTokenKey(name);
      if (tokenKey && preferCatalogItem(item, byTokens.get(tokenKey))) {
        byTokens.set(tokenKey, item);
      }
    }

    const ownTokenKeys = [item.name, item.name_en, item.name_pt].flatMap(name => {
      const key = name ? titleTokenKey(name) : '';
      return key ? [key] : [];
    });

    for (const alias of item.aliases ?? []) {
      if (!alias) {
        continue;
      }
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
      const catalogKey = result[index].matchedName ? titleTokenKey(result[index].matchedName) : '';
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

type StoredExercise = { exerciseId: string; name: string };

export function matchesStoredExercise(exerciseId: string, stored?: StoredExercise): boolean {
  if (!stored) {
    return false;
  }
  return exerciseId === stored.exerciseId
    || (exerciseId.startsWith('custom:') && titleTokenKey(stored.name) === exerciseId.slice('custom:'.length));
}

export function previewExerciseIds(matches: ExerciseMatch[]): Map<string, string> {
  return new Map(matches.map(match => [match.title, match.exerciseId ?? `custom:${titleTokenKey(match.title)}`]));
}

export function planExerciseResolution(matches: ExerciseMatch[]) {
  const idByTitle = new Map<string, string>();
  const toCreate = matches.flatMap(match => {
    if (match.exerciseId) {
      idByTitle.set(match.title, match.exerciseId);
      return [];
    }
    return [{ title: match.title, row: {
      name: sanitizeText(match.title, { maxLength: INPUT_LIMITS.nameMax, allowEmpty: false }),
      muscle_group: resolveExerciseMuscleKey({ name: match.title }) ?? null,
      equipment: inferEquipmentKey(match.title),
    } }];
  });
  return { idByTitle, toCreate };
}

export type WorkoutExerciseBlock = {
  exerciseId: string;
  notes: string | null;
  sets: WorkoutSetDraft[];
};

/**
 * Group a parsed workout into the exercises it touches, in first-seen order,
 * merging repeat appearances of the same exercise under one block (mirrors the
 * single-workout path, where workout_exercises is unique per exercise).
 */
export function collectWorkoutExercises(
  workout: HevyParsedWorkout,
  idByTitle: Map<string, string>
): WorkoutExerciseBlock[] {
  const blocks: WorkoutExerciseBlock[] = [];
  const blockByExerciseId = new Map<string, WorkoutExerciseBlock>();

  for (const exercise of workout.exercises) {
    const exerciseId = idByTitle.get(exercise.title);
    if (!exerciseId) {throw new Error(`Exercise mapping missing: ${exercise.title}`);}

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
