import { useCallback, useEffect, useMemo, useState } from 'react';
import { onAuthAccountChange } from '@/services/authSessionStore';
import { getExercisesCatalog, getRecentExerciseIds } from '@/services/exerciseCatalogService';
import type { ExerciseCatalogItem, ExerciseLibraryEquipmentFilter, ExerciseLibraryMuscleFilter } from '@/services/exerciseCatalogService';
import { getErrorMessage } from '@/services/serviceErrors';
import { orderExercisesByIds } from '@/utils/exerciseSearch';

const EMPTY_EXERCISES: ExerciseCatalogItem[] = [];
const EMPTY_RECENT_IDS: string[] = [];

type PickerMuscle = ExerciseLibraryMuscleFilter | 'recent' | 'custom';
type LoadResult<Value> = { value: Value; error: null } | { value: null; error: string };

function usePickerResult<Value>(enabled: boolean, load: () => Promise<Value>, revision: number) {
  const request = useMemo(() => ({ enabled, load, revision }), [enabled, load, revision]);
  const [loaded, setLoaded] = useState<{ request: typeof request; result: LoadResult<Value> }>();

  useEffect(() => {
    if (!request.enabled) {
      return;
    }
    let current = true;
    const publish = (result: LoadResult<Value>) => {
      if (current) {
        setLoaded({ request, result });
      }
    };
    void request.load().then(
      value => publish({ value, error: null }),
      (error: unknown) => publish({ value: null, error: getErrorMessage(error) }),
    );
    return () => { current = false; };
  }, [request]);

  return loaded?.request === request ? loaded.result : undefined;
}

export function useActiveExercisePicker(
  visible: boolean,
  muscle: PickerMuscle,
  equipment: ExerciseLibraryEquipmentFilter,
) {
  const [revision, setRevision] = useState(0);
  const retry = useCallback(() => setRevision(value => value + 1), []);
  useEffect(() => onAuthAccountChange(retry), [retry]);

  const catalogMuscle = muscle === 'recent' || muscle === 'custom' ? 'all' : muscle;
  const loadCatalog = useCallback(() => getExercisesCatalog({ muscle: catalogMuscle, equipment }), [catalogMuscle, equipment]);
  const catalog = usePickerResult(visible, loadCatalog, revision);
  const recent = usePickerResult(visible, getRecentExerciseIds, revision);
  const recentIds = recent?.value ?? EMPTY_RECENT_IDS;
  const items = catalog?.value ?? EMPTY_EXERCISES;
  const exercises = useMemo(() => {
    if (muscle === 'recent') {
      return orderExercisesByIds(items, recentIds);
    }
    return muscle === 'custom' ? items.filter(exercise => exercise.is_custom) : items;
  }, [items, muscle, recentIds]);
  const error = catalog?.error ?? (muscle === 'recent' ? recent?.error ?? null : null);

  return {
    exercises,
    recentIds,
    loading: visible && !error && (catalog === undefined || (muscle === 'recent' && recent === undefined)),
    error,
    retry,
  };
}
