import { useCallback, useEffect, useRef, useState } from 'react';
import { Vibration } from 'react-native';
import * as Haptics from 'expo-haptics';
import type { Tables } from '@/types/database';
import {
  INPUT_LIMITS,
  sanitizeDecimalText,
  sanitizeIntegerText,
  toSafeInteger,
  toSafeNumber,
} from '@/utils/inputValidation';
import { countSetsByExercise } from '@/utils/repeatedExercises';
import { DEFAULT_REST_SECONDS, normalizeExerciseRestSeconds } from '@/utils/workoutRest';


export type ExerciseRow = Tables<'exercises'>;
export type SetRow = Tables<'sets'>;

export type SetTypeOption = Exclude<SetRow['set_type'], null>;
export type SetSideOption = SetRow['side'];
export type SetInputField = 'weightInput' | 'repsInput' | 'rirInput';

export type ActiveSet = Pick<SetRow, 'id' | 'set_number' | 'weight' | 'reps' | 'rir' | 'set_type'> & {
  completed: boolean;
  weightInput: string;
  repsInput: string;
  rirInput: string;
  side: SetSideOption;
};

export type ActiveExercise = {
  id: string;
  exercise: ExerciseRow;
  defaultRestSeconds: number;
  sets: ActiveSet[];
  /** Per-workout snapshot of the exercise description/notes. */
  notes: string | null;
};

export type ActiveExercisesUpdater = ActiveExercise[] | ((currentValue: ActiveExercise[]) => ActiveExercise[]);

function parseOptionalWeight(value: string): number | null {
  return toSafeNumber(value, { min: 0, max: INPUT_LIMITS.weightMax, decimals: 2 });
}

function trimWeightInput(weight: number): string {
  const normalized = toSafeNumber(weight, { min: 0, max: INPUT_LIMITS.weightMax, decimals: 2 });
  if (normalized === null) {
    return '';
  }
  return Number.isInteger(normalized) ? String(normalized) : String(normalized);
}

function parseOptionalReps(value: string): number | null {
  return toSafeInteger(value, { min: 0, max: INPUT_LIMITS.repsMax });
}

function parseOptionalRir(value: string): number | null {
  return toSafeInteger(value, { min: 0, max: INPUT_LIMITS.rirMax });
}

export function createSet(
  exerciseId: string,
  setNumber: number,
  initial?: {
    weightInput?: string;
    repsInput?: string;
    rirInput?: string;
    setType?: SetTypeOption;
    side?: SetSideOption;
  }
): ActiveSet {
  const weightInput = initial?.weightInput ?? '';
  const repsInput = initial?.repsInput ?? '';
  const rirInput = initial?.rirInput ?? '';
  return {
    id: `${exerciseId}-set-${setNumber}-${Math.random().toString(36).slice(2, 8)}`,
    set_number: setNumber,
    set_type: initial?.setType ?? 'normal',
    side: initial?.side ?? 'both',
    weight: parseOptionalWeight(weightInput),
    reps: parseOptionalReps(repsInput),
    rir: parseOptionalRir(rirInput),
    completed: false,
    weightInput,
    repsInput,
    rirInput,
  };
}

export function createExerciseBlock(exercise: ExerciseRow, defaultRestSeconds = DEFAULT_REST_SECONDS): ActiveExercise {
  return {
    id: `active-${exercise.id}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    exercise,
    defaultRestSeconds: normalizeExerciseRestSeconds(defaultRestSeconds),
    notes: exercise.description ?? null,
    sets: [
      createSet(exercise.id, 1, { setType: 'warmup' }),
      createSet(exercise.id, 2, { setType: 'normal' }),
    ],
  };
}

export type CopySetSeed = {
  setType?: SetTypeOption | null;
  weight?: number | null;
  reps?: number | null;
  rir?: number | null;
  side?: SetSideOption | null;
};

/**
 * Build an ActiveExercise from a list of past set seeds (e.g. when copying a
 * previous workout). Inputs (kg/reps/rir) are pre-filled but every set starts
 * uncompleted, so the user has to tick them off as they execute.
 */
export function createExerciseBlockFromSets(
  exercise: ExerciseRow,
  sets: CopySetSeed[],
  options: { defaultRestSeconds?: number; notes?: string | null } = {}
): ActiveExercise {
  const safeSets = sets.length > 0 ? sets : [{ setType: 'warmup' as SetTypeOption }, { setType: 'normal' as SetTypeOption }];

  return {
    id: `active-${exercise.id}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    exercise,
    defaultRestSeconds: normalizeExerciseRestSeconds(options.defaultRestSeconds ?? DEFAULT_REST_SECONDS),
    notes: options.notes ?? exercise.description ?? null,
    sets: safeSets.map((seed, index) => {
      const weightInput =
        seed.weight != null && Number.isFinite(seed.weight) && seed.weight > 0
          ? trimWeightInput(seed.weight)
          : '';
      const repsInput =
        seed.reps != null && Number.isFinite(seed.reps) && seed.reps > 0
          ? String(Math.trunc(seed.reps))
          : '';
      const rirInput =
        seed.rir != null && Number.isFinite(seed.rir) ? String(seed.rir) : '';

      return createSet(exercise.id, index + 1, {
        setType: (seed.setType as SetTypeOption | undefined) ?? 'normal',
        side: (seed.side as SetSideOption | undefined) ?? 'both',
        weightInput,
        repsInput,
        rirInput,
      });
    }),
  };
}

export function withHistoricalSetTypes(block: ActiveExercise, setTypes: (SetTypeOption | null | undefined)[]): ActiveExercise {
  if (setTypes.length === 0) {
    return block;
  }

  return {
    ...block,
    sets: setTypes.map((setType, index) => {
      const set = createSet(block.exercise.id, index + 1, { setType: setType ?? 'normal' });
      return { ...set, id: block.sets[index]?.id ?? set.id };
    }),
  };
}

export function useActiveWorkoutState({ onSetCompleted }: { onSetCompleted?: (restSeconds: number) => void } = {}) {
  const [activeExercises, setActiveExercises] = useState<ActiveExercise[]>([]);
  const activeExercisesRef = useRef<ActiveExercise[]>([]);

  const setActiveExercisesWithRef = useCallback((nextValue: ActiveExercisesUpdater) => {
    setActiveExercises((currentValue) => {
      const resolvedValue =
        typeof nextValue === 'function' ? nextValue(currentValue) : nextValue;
      activeExercisesRef.current = resolvedValue;
      return resolvedValue;
    });
  }, []);

  useEffect(() => {
    activeExercisesRef.current = activeExercises;
  }, [activeExercises]);

  // ── Helpers ───────────────────────────────────────────────────────────────

  const toggleSetCompleted = useCallback((
    exerciseId: string,
    setId: string,
    inputValues?: Partial<Pick<ActiveSet, 'weightInput' | 'repsInput' | 'rirInput'>>
  ) => {
    setActiveExercisesWithRef((currentValue) =>
      currentValue.map((exercise) => {
        if (exercise.id !== exerciseId) return exercise;

        return {
          ...exercise,
          sets: exercise.sets.map((setItem) => {
            if (setItem.id !== setId) return setItem;

            const weightInput = inputValues?.weightInput ?? setItem.weightInput;
            const repsInput = inputValues?.repsInput ?? setItem.repsInput;
            const rirInput = inputValues?.rirInput ?? setItem.rirInput;

            return {
              ...setItem,
              completed: !setItem.completed,
              weightInput,
              weight: parseOptionalWeight(weightInput),
              repsInput,
              reps: parseOptionalReps(repsInput),
              rirInput,
              rir: parseOptionalRir(rirInput),
            };
          }),
        };
      })
    );
  }, [setActiveExercisesWithRef]);

  const handleSetCompletionToggle = useCallback(
    (
      exerciseId: string,
      setId: string,
      inputValues?: Partial<Pick<ActiveSet, 'weightInput' | 'repsInput' | 'rirInput'>>
    ) => {
      const targetExercise = activeExercisesRef.current.find((exercise) => exercise.id === exerciseId);
      const targetSet = targetExercise?.sets.find((setItem) => setItem.id === setId);

      const willBeCompleted = targetSet ? !targetSet.completed : false;
      const restSecondsForExercise = normalizeExerciseRestSeconds(targetExercise?.defaultRestSeconds);

      toggleSetCompleted(exerciseId, setId, inputValues);

      if (willBeCompleted) {
        if (onSetCompleted) {
          onSetCompleted(restSecondsForExercise);
        }

        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {
          Vibration.vibrate(10);
        });
      }
    },
    [onSetCompleted, toggleSetCompleted]
  );

  const updateSetInput = useCallback((exerciseId: string, setId: string, field: SetInputField, value: string) => {
    const sanitizedValue = field === 'weightInput' ? sanitizeDecimalText(value) : sanitizeIntegerText(value);

    setActiveExercisesWithRef((currentValue) =>
      currentValue.map((exercise) => {
        if (exercise.id !== exerciseId) return exercise;

        return {
          ...exercise,
          sets: exercise.sets.map((setItem) => {
            if (setItem.id !== setId) return setItem;

            if (field === 'weightInput') {
              const normalizedWeight = parseOptionalWeight(sanitizedValue);
              return {
                ...setItem,
                weightInput: sanitizedValue,
                weight: normalizedWeight,
              };
            }

            if (field === 'repsInput') {
              const normalizedReps = parseOptionalReps(sanitizedValue);
              return {
                ...setItem,
                repsInput: sanitizedValue,
                reps: normalizedReps,
              };
            }

            const normalizedRir = parseOptionalRir(sanitizedValue);
            return {
              ...setItem,
              rirInput: sanitizedValue,
              rir: normalizedRir,
            };
          }),
        };
      })
    );
  }, [setActiveExercisesWithRef]);

  const updateSetSide = useCallback(
    (exerciseId: string, setId: string, side: SetSideOption) => {
      setActiveExercisesWithRef((currentValue) =>
        currentValue.map((exercise) => {
          if (exercise.id !== exerciseId) return exercise;

          return {
            ...exercise,
            sets: exercise.sets.map((setItem) =>
              setItem.id === setId ? { ...setItem, side } : setItem
            ),
          };
        })
      );
    },
    [setActiveExercisesWithRef]
  );

  const updateSetType = useCallback(
    (exerciseId: string, setId: string, setType: SetTypeOption) => {
      setActiveExercisesWithRef((currentValue) =>
        currentValue.map((exercise) => {
          if (exercise.id !== exerciseId) return exercise;

          return {
            ...exercise,
            sets: exercise.sets.map((setItem) =>
              setItem.id === setId ? { ...setItem, set_type: setType } : setItem
            ),
          };
        })
      );
    },
    [setActiveExercisesWithRef]
  );

  const updateExerciseNotes = useCallback(
    (exerciseId: string, notes: string | null) => {
      const raw = notes ?? '';
      const next = raw.length === 0 ? null : raw.slice(0, 1000);
      setActiveExercisesWithRef((currentValue) =>
        currentValue.map((exercise) =>
          exercise.id === exerciseId ? { ...exercise, notes: next } : exercise
        )
      );
    },
    [setActiveExercisesWithRef]
  );

  const addSet = useCallback((exerciseId: string) => {
    setActiveExercisesWithRef((currentValue) =>
      currentValue.map((exercise) => {
        if (exercise.id !== exerciseId) return exercise;

        const count = countSetsByExercise(currentValue).get(exercise.exercise.id) ?? 0;
        if (count >= INPUT_LIMITS.setNumberMax) {
          return exercise;
        }
        const nextSetNumber = (exercise.sets[exercise.sets.length - 1]?.set_number ?? exercise.sets.length) + 1;
        return {
          ...exercise,
          sets: [...exercise.sets, createSet(exercise.exercise.id, nextSetNumber)],
        };
      })
    );
  }, [setActiveExercisesWithRef]);

  const removeSet = useCallback((exerciseId: string, setId: string) => {
    setActiveExercisesWithRef((currentValue) =>
      currentValue.map((exercise) => {
        if (exercise.id !== exerciseId) return exercise;
        if (exercise.sets.length <= 1) return exercise;

        const nextSets = exercise.sets
          .filter((setItem) => setItem.id !== setId)
          .map((setItem, index) => ({
            ...setItem,
            set_number: index + 1,
          }));

        return {
          ...exercise,
          sets: nextSets,
        };
      })
    );
  }, [setActiveExercisesWithRef]);

  const addExercise = useCallback((exercise: ExerciseRow, historicalSets?: CopySetSeed[]) => {
    const block = historicalSets && historicalSets.length > 0
      ? createExerciseBlockFromSets(exercise, historicalSets)
      : createExerciseBlock(exercise);
    setActiveExercisesWithRef((currentValue) => [...currentValue, block]);
  }, [setActiveExercisesWithRef]);

  const clearExercises = useCallback(() => {
    setActiveExercisesWithRef([]);
  }, [setActiveExercisesWithRef]);

  return {
    activeExercises,
    activeExercisesRef,
    setActiveExercisesWithRef,
    handleSetCompletionToggle,
    updateSetInput,
    updateSetSide,
    updateSetType,
    updateExerciseNotes,
    addSet,
    removeSet,
    addExercise,
    clearExercises,
  };
}
