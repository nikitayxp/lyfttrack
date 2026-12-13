import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createExerciseBlock, createExerciseBlockFromSets } from '@/hooks/useActiveWorkoutState';
import type { ActiveExercise } from '@/hooks/useActiveWorkoutState';
import { adoptForeignCustomExercises, getCopiedExerciseNotes } from '@/services/exerciseAdoptionService';
import { getExercisesByIds } from '@/services/exerciseCatalogService';
import { getErrorMessage } from '@/services/serviceErrors';
import { getTemplateById } from '@/services/templateService';
import { getWorkoutDetails } from '@/services/workoutService';

type PreloadOptions = {
  activeExercisesRef: { readonly current: readonly ActiveExercise[] };
  copyFromWorkoutId?: string;
  templateId?: string;
  isDraftRecoveryPending?: boolean;
  didRestoreDraft?: boolean;
  enabled?: boolean;
  onLoaded: (exercises: ActiveExercise[], title: string) => void;
  onTemplateSelected: (templateId: string | null) => void;
};

async function loadTemplate(id: string) {
  const template = await getTemplateById(id);
  const exercises = template.exercises.map(entry => createExerciseBlock(entry.exercise, entry.rest_seconds));
  return { exercises, title: template.name };
}

async function loadCopy(id: string, isCurrent: () => boolean) {
  const details = await getWorkoutDetails(id);
  if (!isCurrent()) {
    return null;
  }

  const exerciseIds = [...new Set(details.exercises.map(entry => entry.exercise_id).filter(Boolean))];
  const rows = exerciseIds.length > 0 ? await getExercisesByIds(exerciseIds) : [];
  if (!isCurrent()) {
    return null;
  }

  const catalog = await adoptForeignCustomExercises(rows, exerciseIds);
  const exercises = details.exercises.flatMap(({ exercise_id: exerciseId, notes, rest_time: rest, sets }) => {
    const exercise = catalog.get(exerciseId);
    if (!exercise) {
      return [];
    }

    return [createExerciseBlockFromSets(exercise, sets.map(set => ({
      setType: set.set_type,
      weight: set.weight,
      reps: set.reps,
      rir: set.rir,
      side: set.side,
    })), {
      defaultRestSeconds: rest ?? undefined,
      notes: getCopiedExerciseNotes(exerciseId, exercise, notes),
    })];
  });
  return { exercises, title: details.name };
}

export function useWorkoutPreload({
  activeExercisesRef, copyFromWorkoutId, templateId, isDraftRecoveryPending, didRestoreDraft, enabled = true, onLoaded, onTemplateSelected,
}: PreloadOptions) {
  const kind = copyFromWorkoutId ? 'copy' : 'template';
  const id = (copyFromWorkoutId || templateId)?.trim();
  const [attempt, setAttempt] = useState(0);
  const source = useMemo(() => enabled && id && !isDraftRecoveryPending ? { kind, id, attempt, didRestoreDraft } : null,
    [kind, id, attempt, isDraftRecoveryPending, didRestoreDraft, enabled]);
  const [outcome, setOutcome] = useState<{ source: NonNullable<typeof source>; error: string | null; blocked?: boolean } | null>(null);
  const callbacks = useRef({ onLoaded, onTemplateSelected });

  useLayoutEffect(() => {
    callbacks.current = { onLoaded, onTemplateSelected };
  }, [onLoaded, onTemplateSelected]);

  useLayoutEffect(() => {
    if (!source) {
      return;
    }

    const { kind, id } = source;
    let current = true;
    const run = async () => {
      try {
        const canLoad = () => current && !source.didRestoreDraft && activeExercisesRef.current.length === 0;
        const result = canLoad()
          ? await (kind === 'template' ? loadTemplate(id) : loadCopy(id, canLoad))
          : null;
        if (!current) {
          return;
        }
        if (!result || !canLoad()) {
          setOutcome({ source, error: null, blocked: true });
          return;
        }
        callbacks.current.onTemplateSelected(kind === 'template' ? id : null);
        callbacks.current.onLoaded(result.exercises, result.title);
        setOutcome({ source, error: null });
      } catch (error) {
        if (current) {
          setOutcome({ source, error: getErrorMessage(error) });
        }
      }
    };
    void run();
    return () => { current = false; };
  }, [source, activeExercisesRef]);

  const settled = outcome?.source === source ? outcome : null;
  const error = settled?.error ?? null;
  const canRetry = kind === 'template' && error !== null;
  return {
    blocked: settled?.blocked === true,
    dismissNotice: () => {
      if (settled?.blocked) {
        setOutcome({ ...settled, blocked: false });
      }
    },
    isLoading: source !== null && !settled,
    error,
    canRetry,
    retry: () => {
      if (canRetry) {
        setAttempt(previous => previous + 1);
      }
    },
  };
}
