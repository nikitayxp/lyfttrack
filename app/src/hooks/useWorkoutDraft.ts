import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AppState, Platform } from 'react-native';
import type { ActiveExercise } from '@/hooks/useActiveWorkoutState';
import type { DraftExercise, WorkoutDraft } from '@/services/offlineSyncService';
import { SCHEMA_VERSION, clearWorkoutDraft, loadWorkoutDraft, readDraftMirror, saveWorkoutDraftNow } from '@/services/offlineSyncService';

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
  const [initialMirror] = useState(() => readDraftMirror(userId));
  const revision = useRef(initialMirror);
  const [generation, setGeneration] = useState(0);
  const currentGeneration = useRef(0);
  const [draftConflict, setDraftConflict] = useState<'changed' | 'removed' | null>(null);

  useLayoutEffect(() => {
    restore.current = onRestore;
  }, [onRestore]);

  const cancelPendingWrite = useCallback(() => {
    if (pendingWrite.current) {
      clearTimeout(pendingWrite.current.timer);
      pendingWrite.current = null;
    }
  }, []);

  const isDraftCurrent = useCallback(() => {
    if (generation !== currentGeneration.current) {
      return false;
    }
    const current = readDraftMirror(userId);
    if (!draftConflict && (current === undefined || current === revision.current)) {
      return true;
    }
    cancelPendingWrite();
    setDraftConflict(current === null ? 'removed' : 'changed');
    return false;
  }, [cancelPendingWrite, draftConflict, generation, userId]);

  const flush = useCallback(function flushPending() {
    const pending = pendingWrite.current;
    if (!pending || !isDraftCurrent()) {
      return;
    }
    if (pending.state !== 'waiting') {
      pending.state = 'retry';
      return;
    }
    clearTimeout(pending.timer);
    pending.state = 'writing';
    const write = saveWorkoutDraftNow(pending.draft);
    revision.current = readDraftMirror(pending.draft.userId);
    void write.then(saved => {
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
  }, [isDraftCurrent]);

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
      window.addEventListener('storage', isDraftCurrent);
      window.addEventListener('pageshow', isDraftCurrent);
      window.addEventListener('beforeunload', flush);
      window.addEventListener('pagehide', flush);
      document.addEventListener('visibilitychange', onVisibilityChange);
    }
    return () => {
      subscription.remove();
      if (isWeb) {
        window.removeEventListener('storage', isDraftCurrent);
        window.removeEventListener('pageshow', isDraftCurrent);
        window.removeEventListener('beforeunload', flush);
        window.removeEventListener('pagehide', flush);
        document.removeEventListener('visibilitychange', onVisibilityChange);
      }
      flush();
    };
  }, [flush, isDraftCurrent]);

  useLayoutEffect(() => {
    if (!userId || !clock || draftConflict) {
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
  }, [cancelPendingWrite, clock, draftConflict, exercises, flush, templateId, userId, workoutName]);

  const openLatestDraft = useCallback(async (reset: () => void) => {
    if (!userId) {
      return;
    }
    const version = readDraftMirror(userId);
    if ((version === null) !== (draftConflict === 'removed')) {
      isDraftCurrent();
      return false;
    }
    if (version === undefined) {
      return false;
    }
    const draft = version === null ? null : await loadWorkoutDraft(userId);
    if (version !== null && !draft) {
      return false;
    }
    if (generation !== currentGeneration.current) {
      return false;
    }
    if (version !== readDraftMirror(userId)) {
      isDraftCurrent();
      return;
    }
    cancelPendingWrite();
    revision.current = version;
    currentGeneration.current += 1;
    setGeneration(currentGeneration.current);
    reset();
    if (draft?.exercises.length) {
      restoredExercises.current = draft.exercises.map(draftToActiveExercise);
      restore.current(draft, restoredExercises.current);
    }
    setRecovery(draft?.exercises.length ? 'restored' : 'ready');
    setDraftConflict(null);
    return true;
  }, [cancelPendingWrite, draftConflict, generation, isDraftCurrent, userId]);

  const clearDraft = useCallback(async () => {
    if (!userId || !isDraftCurrent()) {
      return;
    }
    recoveryCancelled.current = true;
    setRecovery(current => current === 'pending' ? 'ready' : current);
    if (clock) {
      completedDraftId.current = buildDraftId(userId, clock.sessionStartedAtMs);
    }
    cancelPendingWrite();
    const clearing = clearWorkoutDraft(userId);
    revision.current = readDraftMirror(userId);
    await clearing;
  }, [clock, cancelPendingWrite, isDraftCurrent, userId]);

  const resetDraftRecovery = useCallback(() => {
    setRecovery(current => current === 'restored' ? 'ready' : current);
  }, []);

  return {
    draftConflict, isDraftCurrent, openLatestDraft, clearDraft, resetDraftRecovery,
    isDraftRecoveryPending: recovery === 'pending',
    didRestoreDraft: recovery === 'restored',
  };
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
