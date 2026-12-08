import { getExerciseMuscleTranslationKey, normalizeEquipmentKey, resolveExerciseMuscleKey } from '@/constants/exerciseCatalog';
import type { AppLanguage } from '@/i18n/resources';
import type { ExerciseLibraryEquipmentFilter, ExerciseLibraryMuscleFilter } from '@/services/exerciseCatalogService';
import type { Tables } from '@/types/database';
import { getLocalizedExerciseMuscle, getLocalizedExerciseName } from '@/utils/exerciseLocalization';

type ExerciseSearchFields = {
  name?: string | null;
  name_en?: string | null;
  name_pt?: string | null;
  aliases?: string[] | null;
  muscle_group?: string | null;
  muscle_en?: string | null;
  muscle_pt?: string | null;
};

function normalizeSearchText(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** PT/EN nicknames → shared tokens (barra ↔ bar, tbar ↔ t bar). */
function applySearchSynonyms(normalized: string): string {
  return normalized.replace(/\bbarra\b/g, 'bar').replace(/\btbar\b/g, 't bar');
}

function tokenMatchesHaystack(token: string, haystack: string, words: string[]): boolean {
  // Single-letter tokens must be whole words / word prefixes ("t" must not hit "chest").
  if (token.length === 1) {
    return words.some((word) => word === token || word.startsWith(token));
  }

  return haystack.includes(token) || words.some((word) => word.startsWith(token));
}

export function matchesExerciseSearch(
  exercise: ExerciseSearchFields,
  query: string,
  displayName: string,
  displayMuscle: string
): boolean {
  const normalizedQuery = applySearchSynonyms(normalizeSearchText(query));
  if (!normalizedQuery) {
    return true;
  }

  const tokens = normalizedQuery.split(' ').filter(Boolean);
  const haystack = applySearchSynonyms(
    normalizeSearchText(
      [
        displayName,
        displayMuscle,
        exercise.name,
        exercise.name_en,
        exercise.name_pt,
        ...(exercise.aliases ?? []),
        exercise.muscle_group,
        exercise.muscle_en,
        exercise.muscle_pt,
      ]
        .filter(Boolean)
        .join(' ')
    )
  );
  const words = haystack.split(' ').filter(Boolean);

  return tokens.every((token) => tokenMatchesHaystack(token, haystack, words));
}

export function orderExercisesByIds<T extends { id: string }>(items: readonly T[], ids: readonly string[]): T[] {
  const byId = new Map(items.map((item) => [item.id, item]));
  return ids.flatMap((id) => {
    const match = byId.get(id);
    return match ? [match] : [];
  });
}

type CatalogExercise = Pick<Tables<'exercises'>,
  'id' | 'name' | 'name_en' | 'name_pt' | 'aliases' | 'muscle_group' | 'muscle_en' | 'muscle_pt' | 'equipment' | 'is_custom'
>;
type Translate = (key: string) => string;

function muscleFields(exercise: CatalogExercise) {
  return {
    muscleGroup: exercise.muscle_group,
    muscleEn: exercise.muscle_en,
    musclePt: exercise.muscle_pt,
    name: exercise.name,
    nameEn: exercise.name_en,
    namePt: exercise.name_pt,
  };
}

export function getCatalogMuscleLabel(exercise: CatalogExercise, language: AppLanguage, translate: Translate): string {
  const key = getExerciseMuscleTranslationKey(muscleFields(exercise));
  return key
    ? translate(key)
    : getLocalizedExerciseMuscle(exercise, language) ?? translate('exercise.general');
}

type CatalogProjection = {
  language: AppLanguage;
  translate: Translate;
  query?: string;
  muscle?: ExerciseLibraryMuscleFilter | 'recent' | 'custom';
  equipment?: ExerciseLibraryEquipmentFilter;
  recentIds?: readonly string[];
};

export function projectExerciseCatalog<Exercise extends CatalogExercise>(
  catalog: readonly Exercise[],
  { language, translate, query = '', muscle = 'all', equipment = 'all', recentIds = [] }: CatalogProjection
): { title: string; data: Exercise[] }[] {
  const singleGroupKey = muscle === 'recent' ? 'exercise.filterRecent'
    : muscle === 'custom' ? 'exercise.filterMyExercises' : null;
  const singleGroupTitle = singleGroupKey ? translate(singleGroupKey) : null;
  const groups = new Map<string, Exercise[]>(singleGroupTitle === null ? [] : [[singleGroupTitle, []]]);
  const ordered = muscle === 'recent' ? orderExercisesByIds(catalog, recentIds) : catalog;
  for (const exercise of ordered) {
    if (muscle === 'custom' && !exercise.is_custom) {
      continue;
    }
    if (muscle !== 'recent' && muscle !== 'custom' && muscle !== 'all' && resolveExerciseMuscleKey(muscleFields(exercise)) !== muscle) {
      continue;
    }
    if (equipment !== 'all' && normalizeEquipmentKey(exercise.equipment) !== equipment) {
      continue;
    }

    const label = getCatalogMuscleLabel(exercise, language, translate);
    if (!matchesExerciseSearch(exercise, query, getLocalizedExerciseName(exercise, language), label)) {
      continue;
    }

    const title = singleGroupTitle ?? label;
    const group = groups.get(title);
    if (group) {
      group.push(exercise);
    } else {
      groups.set(title, [exercise]);
    }
  }

  return [...groups].sort(([left], [right]) => left.localeCompare(right)).map(([title, data]) => ({ title, data }));
}

// ponytail: one runnable check; no test framework in app/
if (typeof __DEV__ !== 'undefined' && __DEV__) {
  const tBar = {
    name: 'T-Bar Row',
    name_en: 'T-Bar Row',
    name_pt: 'Remada T-Bar',
    muscle_group: 'Back',
    muscle_en: 'Back',
    muscle_pt: 'Costas',
  };
  const chest = {
    name: 'Chest Press',
    name_en: 'Chest Press',
    name_pt: 'Supino Maquina',
    muscle_group: 'Chest',
    muscle_en: 'Chest',
    muscle_pt: 'Peito',
  };

  console.assert(matchesExerciseSearch(tBar, 'barra t', 'Remada T-Bar', 'Costas'), 'barra t → T-Bar');
  console.assert(matchesExerciseSearch(tBar, 't bar', 'Remada T-Bar', 'Costas'), 't bar → T-Bar');
  console.assert(matchesExerciseSearch(tBar, 'tbar', 'Remada T-Bar', 'Costas'), 'tbar → T-Bar');
  console.assert(!matchesExerciseSearch(chest, 'barra t', 'Supino Maquina', 'Peito'), 'barra t ↛ chest');
}
