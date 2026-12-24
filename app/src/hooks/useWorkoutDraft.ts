import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AppState, Platform } from 'react-native';
import type { ActiveExercise } from '@/hooks/useActiveWorkoutState';
import type { DraftExercise, WorkoutDraft } from '@/services/offlineSyncService';
import { SCHEMA_VERSION, clearWorkoutDraft, loadWorkoutDraft, saveWorkoutDraftNow } from '@/services/offlineSyncService';

import { serializeWorkoutClock } from '@/utils/workoutClock';
import type { WorkoutClock } from '@/utils/workoutClock';

const WRITE_DEBOUNCE_MS = 800;

type SessionSnapshot = {
  userId: string | null;
  clock: WorkoutClock | null;
  workoutName: string | null;
  templateId: string | null;
};

type WorkoutDraftOptions = SessionSnapshot & {
  exercises: ActiveExercise[];
  exercisesRef: { current: ActiveExercise[] };
  onRestore: (draft: WorkoutDraft, exercises: ActiveExercise[]) => void;
};

type DraftSnapshot = Omit<WorkoutDraft, 'savedAt'>;

type PendingWrite = {
  draft: DraftSnapshot;
  timer: ReturnType<typeof setTimeout>;
  state: 'waiting' | 'writing' | 'retry';
};

type RecoveryStatus = 'pending' | 'ready' | 'restored';

function buildDraftId(userId: string, sessionStartedAtMs: number) {
  return `${userId}:${new Date(sessionStartedAtMs).toISOString()}`;
}

export function useWorkoutDraft({
  userId, clock, workoutName, templateId, exercises, exercisesRef, onRestore,
}: WorkoutDraftOptions) {
  const [recovery, setRecovery] = useState<RecoveryStatus>(userId ? 'pending' : 'ready');
  const pendingWrite = useRef<PendingWrite | null>(null);
  const restoredExercises = useRef<ActiveExercise[] | null>(null);
  const completedDraftId = useRef<string | null>(null);
  const recoveryCancelled = useRef(false);
  const restore = useRef(onRestore);

  useLayoutEffect(() => {
    restore.current = onRestore;
  }, [onRestore]);

  const cancelPendingWrite = useCallback(() => {
    if (pendingWrite.current) {
      clearTimeout(pendingWrite.current.timer);
      pendingWrite.current = null;
    }
  }, []);

  const flush = useCallback(function flushPending() {
    const pending = pendingWrite.current;
    if (!pending) {
      return;
    }
    if (pending.state !== 'waiting') {
      pending.state = 'retry';
      return;
    }
    clearTimeout(pending.timer);
    pending.state = 'writing';
    void saveWorkoutDraftNow(pending.draft).then(saved => {
      if (pendingWrite.current !== pending) {
        return;
      }
      if (saved) {
        pendingWrite.current = null;
        return;
      }
      const retry = pending.state === 'retry';
      pending.state = 'waiting';
      if (retry) {
        flushPending();
      }
    });
  }, []);

  useEffect(() => {
    if (!userId) {
      return;
    }
    let mounted = true;
    void loadWorkoutDraft(userId).then(draft => {
      if (!mounted || recoveryCancelled.current) {
        return;
      }
      if (draft?.exercises.length && exercisesRef.current.length === 0) {
        restoredExercises.current = draft.exercises.map(draftToActiveExercise);
        restore.current(draft, restoredExercises.current);
        setRecovery('restored');
      } else {
        setRecovery('ready');
      }
    }).catch(() => {
      if (mounted && !recoveryCancelled.current) {
        setRecovery('ready');
      }
    });
    return () => {
      mounted = false;
    };
  }, [exercisesRef, userId]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'inactive' || state === 'background') {
        flush();
      }
    });

    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        flush();
      }
    };
    const isWeb = Platform.OS === 'web' && typeof window !== 'undefined';
    if (isWeb) {
      window.addEventListener('beforeunload', flush);
      window.addEventListener('pagehide', flush);
      document.addEventListener('visibilitychange', onVisibilityChange);
    }
    return () => {
      subscription.remove();
      if (isWeb) {
        window.removeEventListener('beforeunload', flush);
        window.removeEventListener('pagehide', flush);
        document.removeEventListener('visibilitychange', onVisibilityChange);
      }
      flush();
    };
  }, [flush]);

  useLayoutEffect(() => {
    if (!userId || !clock) {
      return;
    }
    const restored = restoredExercises.current;
    restoredExercises.current = null;
    const draftId = buildDraftId(userId, clock.sessionStartedAtMs);
    if (restored === exercises || completedDraftId.current === draftId) {
      return;
    }
    cancelPendingWrite();
    const draft = {
      schemaVersion: SCHEMA_VERSION,
      draftId,
      userId,
      workoutName: workoutName ?? undefined,
      ...serializeWorkoutClock(clock),
      templateId,
      exercises: exercises.map(exerciseToDraft),
    };
    pendingWrite.current = { draft, state: 'waiting', timer: setTimeout(flush, WRITE_DEBOUNCE_MS) };
  }, [cancelPendingWrite, clock, exercises, flush, templateId, userId, workoutName]);

  const clearDraft = useCallback(async () => {
    if (!userId) {
      return;
    }
    recoveryCancelled.current = true;
    setRecovery(current => current === 'pending' ? 'ready' : current);
    if (clock) {
      completedDraftId.current = buildDraftId(userId, clock.sessionStartedAtMs);
    }
    cancelPendingWrite();
    await clearWorkoutDraft(userId);
  }, [clock, cancelPendingWrite, userId]);

  const resetDraftRecovery = useCallback(() => {
    setRecovery(current => current === 'restored' ? 'ready' : current);
  }, []);

  return { isDraftRecoveryPending: recovery === 'pending', didRestoreDraft: recovery === 'restored', clearDraft, resetDraftRecovery };
}

function exerciseToDraft(exercise: ActiveExercise): DraftExercise {
  return {
    id: exercise.id,
    exerciseId: exercise.exercise.id,
    exerciseName: exercise.exercise.name,
    name_en: exercise.exercise.name_en,
    name_pt: exercise.exercise.name_pt,
    muscle_group: exercise.exercise.muscle_group ?? null,
    equipment: exercise.exercise.equipment ?? null,
    defaultRestSeconds: exercise.defaultRestSeconds,
    notes: exercise.notes ?? null,
    sets: exercise.sets.map((s) => ({
      id: s.id,
      set_number: s.set_number,
      set_type: s.set_type ?? 'normal',
      side: s.side ?? 'both',
      weight: s.weight,
      reps: s.reps,
      rir: s.rir,
      completed: s.completed,
      weightInput: s.weightInput,
      repsInput: s.repsInput,
      rirInput: s.rirInput,
    })),
  };
}

function draftToActiveExercise(draft: DraftExercise): ActiveExercise {
  const exercise: ActiveExercise['exercise'] = {
    id: draft.exerciseId,
    name: draft.exerciseName,
    name_en: draft.name_en ?? null,
    name_pt: draft.name_pt ?? null,
    muscle_group: draft.muscle_group,
    muscle_en: null,
    muscle_pt: null,
    equipment: draft.equipment,
    created_by: null,
    is_custom: false,
    description: null,
    image_url: null,
    aliases: [],
    listed: true,
  };

  return {
    id: draft.id,
    exercise,
    defaultRestSeconds: draft.defaultRestSeconds,
    notes: draft.notes ?? null,
    sets: draft.sets.map((s) => ({
      id: s.id,
      set_number: s.set_number,
      set_type: s.set_type === 'warmup' || s.set_type === 'drop' || s.set_type === 'failure' ? s.set_type : 'normal',
      side: s.side === 'left' || s.side === 'right' ? s.side : 'both',
      weight: s.weight,
      reps: s.reps,
      rir: s.rir,
      completed: s.completed,
      weightInput: s.weightInput,
      repsInput: s.repsInput,
      rirInput: s.rirInput,
    })),
  };
}
