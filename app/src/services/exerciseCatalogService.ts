import { getAuthenticatedUserOrThrow, getSessionUserOrThrow } from '@/services/authUserService';
import { exerciseCatalogCache, invalidateExerciseCatalogCache } from '@/services/dataCache';
import {
  EXERCISE_EQUIPMENT_FILTER_KEYWORDS,
  EXERCISE_MUSCLE_FILTER_KEYWORDS,
  EXERCISE_MUSCLE_LABELS,
  normalizeEquipmentKey,
  normalizeMuscleKey,
  resolveExerciseMuscleKey,
  type ExerciseMuscleKey,
} from '@/constants/exerciseCatalog';
import { EXERCISE_PUBLIC_COLUMNS, exerciseWithEmptyPrivateFields } from '@/services/exerciseFields';
import { loadAllRows } from '@/services/queryPages';
import { supabase } from '@/services/supabase';
import type { Tables, TablesInsert } from '@/types/database';
import { INPUT_LIMITS, normalizeWriteText, sanitizeText } from '@/utils/inputValidation';
import { generateId } from '@/utils/uuid';

export type ExerciseCatalogItem = Tables<'exercises'>;
export type ExerciseLibraryMuscleFilter = 'all' | ExerciseMuscleKey;
export type ExerciseLibraryEquipmentFilter = 'all' | 'barbell' | 'dumbbell' | 'machine' | 'cable' | 'bodyweight' | 'kettlebell';
export type ExerciseCatalogFilters = {
  muscle?: ExerciseLibraryMuscleFilter;
  equipment?: ExerciseLibraryEquipmentFilter;
  includeUnlisted?: boolean;
};
export type CreateExerciseInput = {
  name: string;
  muscleGroup?: string | null;
  equipment?: string | null;
};

function normalizeRequiredName(value: string, label: string): string {
  const normalized = sanitizeText(value, { maxLength: INPUT_LIMITS.nameMax, allowEmpty: false });

  if (!normalized || normalized.length < 2) {
    throw new Error(`${label} must have at least 2 characters.`);
  }

  return normalized;
}

function normalizeFilterLookup(value: string | null | undefined): string {
  if (!value) {
    return '';
  }

  return value
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

function matchesKeywords(normalizedValue: string, keywords: readonly string[]): boolean {
  return keywords.some((keyword) => normalizedValue.includes(keyword));
}

const EXERCISE_NAME_CANONICAL_ALIASES: Record<string, string> = {
  bench_press: 'barbell_bench_press',
  incline_bench_press: 'incline_barbell_bench_press',
  decline_bench_press: 'decline_barbell_bench_press',
  supino_reto_com_barra: 'barbell_bench_press',
  supino_inclinado_com_barra: 'incline_barbell_bench_press',
  supino_declinado_com_barra: 'decline_barbell_bench_press',
  triceps_pulley: 'triceps_pushdown',
  rosca_direta: 'barbell_curl',
};

function canonicalizeExerciseNameToken(token: string): string {
  const directAlias = EXERCISE_NAME_CANONICAL_ALIASES[token];

  if (directAlias) {
    return directAlias;
  }

  const withoutLeadingEquipment = token.replace(/^(barbell|dumbbell|machine|cable|kettlebell)_/, '');
  const withoutTrailingEquipment = withoutLeadingEquipment
    .replace(/_com_(barra|halteres)$/g, '')
    .replace(/_na_(maquina|polia)$/g, '');

  return EXERCISE_NAME_CANONICAL_ALIASES[withoutTrailingEquipment] ?? withoutTrailingEquipment;
}

function getExerciseNameTokens(exercise: ExerciseCatalogItem): string[] {
  const tokens: string[] = [];

  for (const value of [exercise.name_en, exercise.name, exercise.name_pt]) {
    const normalized = normalizeFilterLookup(value);

    if (!normalized || tokens.includes(normalized)) {
      continue;
    }

    tokens.push(normalized);
  }

  return tokens;
}

function buildPreferredNameTokenMap(rows: ExerciseCatalogItem[]): Map<string, string> {
  const map = new Map<string, string>();

  for (const row of rows) {
    const englishToken = canonicalizeExerciseNameToken(
      normalizeFilterLookup(row.name_en) || normalizeFilterLookup(row.name)
    );

    if (!englishToken) {
      continue;
    }

    for (const token of getExerciseNameTokens(row)) {
      const existingPreferred = map.get(token);

      if (!existingPreferred || existingPreferred.length < englishToken.length) {
        map.set(token, englishToken);
      }
    }
  }

  return map;
}

function resolveCatalogMuscleKey(exercise: ExerciseCatalogItem): ExerciseMuscleKey | null {
  return resolveExerciseMuscleKey({
    muscleGroup: exercise.muscle_group,
    muscleEn: exercise.muscle_en,
    musclePt: exercise.muscle_pt,
    name: exercise.name,
    nameEn: exercise.name_en,
    namePt: exercise.name_pt,
  });
}

function getCatalogDedupeKey(exercise: ExerciseCatalogItem, preferredTokenMap: Map<string, string>): string {
  const tokens = getExerciseNameTokens(exercise).map(canonicalizeExerciseNameToken);

  let canonicalNameToken = '';

  for (const token of tokens) {
    const preferred = preferredTokenMap.get(token);

    if (preferred) {
      canonicalNameToken = preferred;
      break;
    }
  }

  if (!canonicalNameToken) {
    canonicalNameToken = tokens[0] ?? normalizeFilterLookup(exercise.id);
  }

  const fallbackMuscleKey = normalizeFilterLookup(exercise.muscle_group);
  const fallbackEquipmentKey = normalizeFilterLookup(exercise.equipment);
  const muscleKey = resolveCatalogMuscleKey(exercise) ?? (fallbackMuscleKey || 'general');
  const equipmentKey = normalizeEquipmentKey(exercise.equipment) ?? (fallbackEquipmentKey || 'unknown');

  return `${canonicalNameToken}::${muscleKey}::${equipmentKey}`;
}

function getCatalogQualityScore(exercise: ExerciseCatalogItem): number {
  let score = 0;

  if (!exercise.is_custom) {
    score += 80;
  }

  if (normalizeFilterLookup(exercise.name_en)) {
    score += 20;
  }

  if (normalizeFilterLookup(exercise.name_pt)) {
    score += 20;
  }

  if (normalizeFilterLookup(exercise.muscle_en)) {
    score += 8;
  }

  if (normalizeFilterLookup(exercise.muscle_pt)) {
    score += 8;
  }

  if (resolveCatalogMuscleKey(exercise)) {
    score += 6;
  }

  if (normalizeEquipmentKey(exercise.equipment)) {
    score += 4;
  }

  return score;
}

function isCatalogCandidatePreferred(candidate: ExerciseCatalogItem, current: ExerciseCatalogItem): boolean {
  const candidateScore = getCatalogQualityScore(candidate);
  const currentScore = getCatalogQualityScore(current);

  if (candidateScore !== currentScore) {
    return candidateScore > currentScore;
  }

  return candidate.id.localeCompare(current.id) < 0;
}

function dedupeBuiltinCatalogRows(rows: ExerciseCatalogItem[]): ExerciseCatalogItem[] {
  const preferredTokenMap = buildPreferredNameTokenMap(rows);
  const bestByKey = new Map<string, ExerciseCatalogItem>();

  for (const row of rows) {
    const dedupeKey = getCatalogDedupeKey(row, preferredTokenMap);
    const current = bestByKey.get(dedupeKey);

    if (!current || isCatalogCandidatePreferred(row, current)) {
      bestByKey.set(dedupeKey, row);
    }
  }

  return [...bestByKey.values()];
}

function matchesMuscleFilter(exercise: ExerciseCatalogItem, filter: ExerciseLibraryMuscleFilter): boolean {
  if (filter === 'all') {
    return true;
  }

  const inferredMuscleKey = resolveCatalogMuscleKey(exercise);

  if (inferredMuscleKey) {
    return inferredMuscleKey === filter;
  }

  const keywords = EXERCISE_MUSCLE_FILTER_KEYWORDS[filter];
  const candidates = [
    exercise.muscle_group,
    exercise.muscle_en,
    exercise.muscle_pt,
    exercise.name,
    exercise.name_en,
    exercise.name_pt,
  ];

  for (const candidate of candidates) {
    if (!candidate) {
      continue;
    }

    const normalizedCandidate = normalizeFilterLookup(candidate);

    if (normalizedCandidate && matchesKeywords(normalizedCandidate, keywords)) {
      return true;
    }
  }

  return false;
}

function matchesEquipmentFilter(exercise: ExerciseCatalogItem, filter: ExerciseLibraryEquipmentFilter): boolean {
  if (filter === 'all') {
    return true;
  }

  const candidate = exercise.equipment;

  if (normalizeEquipmentKey(candidate) === filter) {
    return true;
  }

  const normalizedCandidate = normalizeFilterLookup(candidate);

  if (!normalizedCandidate) {
    return false;
  }

  return matchesKeywords(normalizedCandidate, EXERCISE_EQUIPMENT_FILTER_KEYWORDS[filter]);
}

export async function getRecentExerciseIds(limit = 20): Promise<string[]> {
  const user = await getSessionUserOrThrow();

  const { data, error } = await supabase
    .from('workout_exercises')
    .select('exercise_id, workouts!inner(user_id, end_time, start_time)')
    .eq('workouts.user_id', user.id)
    .not('workouts.end_time', 'is', null)
    .order('workouts(start_time)', { ascending: false })
    .limit(200);

  if (error) throw new Error(`Unable to load recent exercises: ${error.message}`);

  const seen = new Set<string>();
  const result: string[] = [];

  for (const row of data ?? []) {
    const id = (row as any).exercise_id as string;
    if (!id || seen.has(id)) continue;
    seen.add(id);
    result.push(id);
    if (result.length >= limit) break;
  }

  return result;
}

export function orderExercisesByIds<T extends { id: string }>(items: T[], ids: string[]): T[] {
  const byId = new Map(items.map((item) => [item.id, item]));
  return ids.flatMap((id) => {
    const match = byId.get(id);
    return match ? [match] : [];
  });
}

export async function getExercisesCatalog(filters: ExerciseCatalogFilters = {}): Promise<ExerciseCatalogItem[]> {
  const muscleFilter = filters.muscle ?? 'all';
  const equipmentFilter = filters.equipment ?? 'all';

  const user = await getSessionUserOrThrow();
  const catalogKey = filters.includeUnlisted ? 'catalog:all' : 'catalog:visible';
  const builtInFilter = filters.includeUnlisted
    ? 'is_custom.eq.false'
    : 'and(is_custom.eq.false,listed.eq.true)';
  const ownedCustomFilter = `and(is_custom.eq.true,created_by.eq.${user.id})`;
  const rows = await exerciseCatalogCache.get(user.id, catalogKey, () => loadAllRows(count =>
    supabase.from('exercises_read')
      .select('id,name,name_en,name_pt,aliases,listed,muscle_group,muscle_en,muscle_pt,equipment,is_custom,image_url,description,created_by', { count })
      .or(`${builtInFilter},${ownedCustomFilter}`),
    'Unable to load exercises',
    { countFirstPage: !filters.includeUnlisted }
  ));

  const filteredRows = rows.filter(
    (exercise) => matchesMuscleFilter(exercise, muscleFilter) && matchesEquipmentFilter(exercise, equipmentFilter)
  );

  const customRows = filteredRows.filter(
    (exercise) => exercise.is_custom && exercise.created_by === user.id
  );
  const builtInRows = filteredRows.filter(
    (exercise) =>
      !exercise.is_custom && (filters.includeUnlisted || exercise.listed !== false)
  );
  const dedupedBuiltIns = filters.includeUnlisted
    ? builtInRows
    : dedupeBuiltinCatalogRows(builtInRows);

  return [...dedupedBuiltIns, ...customRows].sort((a, b) => a.name.localeCompare(b.name));
}

export async function getExercisesByIds(exerciseIds: string[]): Promise<ExerciseCatalogItem[]> {
  const normalizedIds = [...new Set(exerciseIds.map((value) => value?.trim()).filter((value): value is string => Boolean(value)))];

  if (normalizedIds.length === 0) {
    return [];
  }

  return loadAllRows(() => supabase.from('exercises_read')
    .select('id,name,name_en,name_pt,aliases,listed,muscle_group,muscle_en,muscle_pt,equipment,is_custom,image_url,description,created_by')
    .in('id', normalizedIds), 'Unable to load exercises');
}

export async function createExercise(input: CreateExerciseInput): Promise<ExerciseCatalogItem> {
  const user = await getAuthenticatedUserOrThrow();
  const normalizedName = normalizeRequiredName(input.name, 'Exercise name');
  const normalizedMuscleKey = normalizeMuscleKey(input.muscleGroup);
  const normalizedEquipmentKey = normalizeEquipmentKey(input.equipment);

  const muscleLabels = normalizedMuscleKey ? EXERCISE_MUSCLE_LABELS[normalizedMuscleKey] : null;

  const insertRow: TablesInsert<'exercises'> = {
    name: normalizedName,
    name_en: normalizedName,
    name_pt: normalizedName,
    created_by: user.id,
    is_custom: true,
    muscle_group: normalizedMuscleKey ?? normalizeWriteText(input.muscleGroup, INPUT_LIMITS.nameMax),
    muscle_en: muscleLabels?.en ?? null,
    muscle_pt: muscleLabels?.pt ?? null,
    equipment: normalizedEquipmentKey ?? normalizeWriteText(input.equipment, INPUT_LIMITS.nameMax),
  };

  const { data, error } = await supabase.from('exercises').insert(insertRow).select(EXERCISE_PUBLIC_COLUMNS).single();

  if (error || !data) {
    throw new Error(`Unable to create exercise: ${error?.message ?? 'Unknown error'}`);
  }

  invalidateExerciseCatalogCache(user.id);
  return exerciseWithEmptyPrivateFields(data);
}

export async function createCustomExercisesForImport(
  userId: string,
  inputs: CreateExerciseInput[]
): Promise<string[]> {
  if (inputs.length === 0) {
    return [];
  }

  const rows: TablesInsert<'exercises'>[] = inputs.map((input) => {
    const normalizedName = normalizeRequiredName(input.name, 'Exercise name');
    const normalizedMuscleKey = normalizeMuscleKey(input.muscleGroup);
    const normalizedEquipmentKey = normalizeEquipmentKey(input.equipment);
    const muscleLabels = normalizedMuscleKey ? EXERCISE_MUSCLE_LABELS[normalizedMuscleKey] : null;

    return {
      id: generateId(),
      name: normalizedName,
      name_en: normalizedName,
      name_pt: normalizedName,
      created_by: userId,
      is_custom: true,
      muscle_group: normalizedMuscleKey ?? normalizeWriteText(input.muscleGroup, INPUT_LIMITS.nameMax),
      muscle_en: muscleLabels?.en ?? null,
      muscle_pt: muscleLabels?.pt ?? null,
      equipment: normalizedEquipmentKey ?? normalizeWriteText(input.equipment, INPUT_LIMITS.nameMax),
    };
  });

  const { error } = await supabase.from('exercises').insert(rows);

  if (error) {
    throw new Error(`Unable to create exercises: ${error.message}`);
  }

  invalidateExerciseCatalogCache(userId);
  return rows.map((row) => row.id as string);
}
