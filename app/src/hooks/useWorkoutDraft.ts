import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AppState, Platform } from 'react-native';
import type { ActiveExercise } from '@/hooks/useActiveWorkoutState';
import type { DraftExercise, WorkoutDraft } from '@/services/offlineSyncService';
import { SCHEMA_VERSION, clearWorkoutDraft, loadWorkoutDraft, saveWorkoutDraftNow } from '@/services/offlineSyncService';

const WRITE_DEBOUNCE_MS = 800;

type SessionSnapshot = {
  userId: string | null;
  startedAtMs: number | null;
  sessionStartedAtMs: number | null;
  workoutName: string | null;
  templateId: string | null;
};

type WorkoutDraftOptions = SessionSnapshot & {
  exercises: ActiveExercise[];
  exercisesRef: { current: ActiveExercise[] };
  onRestore: (draft: WorkoutDraft, exercises: ActiveExercise[]) => void;
};

type DraftSnapshot = Omit<WorkoutDraft, 'savedAt'>;

type RecoveryStatus = 'pending' | 'ready' | 'restored';

function buildDraftId(userId: string, sessionStartedAtMs: number) {
  return `${userId}:${new Date(sessionStartedAtMs).toISOString()}`;
}

export function useWorkoutDraft({
  userId, startedAtMs, sessionStartedAtMs, workoutName, templateId, exercises, exercisesRef, onRestore,
}: WorkoutDraftOptions) {
  const [recovery, setRecovery] = useState<RecoveryStatus>(userId ? 'pending' : 'ready');
  const pendingWrite = useRef<{ timer: ReturnType<typeof setTimeout>; draft: DraftSnapshot } | null>(null);
  const completedDraftId = useRef<string | null>(null);
  const recoveryCancelled = useRef(false);
  const restore = useRef(onRestore);

  const getDraft = useCallback((): DraftSnapshot | null => {
    if (!userId || startedAtMs === null) {
      return null;
    }
    const sessionStart = sessionStartedAtMs ?? startedAtMs;
    const draftId = buildDraftId(userId, sessionStart);
    if (completedDraftId.current === draftId) {
      return null;
    }
    return {
      schemaVersion: SCHEMA_VERSION,
      draftId,
      userId,
      workoutName: workoutName ?? undefined,
      startTime: new Date(startedAtMs).toISOString(),
      sessionStartTime: new Date(sessionStart).toISOString(),
      templateId,
      exercises: exercisesRef.current.map(exerciseToDraft),
    };
  }, [exercisesRef, sessionStartedAtMs, startedAtMs, templateId, userId, workoutName]);

  const latestDraft = useRef(getDraft);
  useLayoutEffect(() => {
    latestDraft.current = getDraft;
    restore.current = onRestore;
  }, [getDraft, onRestore]);

  const takePendingWrite = useCallback(() => {
    const pending = pendingWrite.current;
    if (pending) {
      clearTimeout(pending.timer);
      pendingWrite.current = null;
    }
    return pending?.draft;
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
        restore.current(draft, draft.exercises.map(draftToActiveExercise));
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
    const persistLatest = (requireExercises: boolean) => {
      const draft = latestDraft.current();
      if (draft && (!requireExercises || draft.exercises.length > 0)) {
        takePendingWrite();
        void saveWorkoutDraftNow(draft);
      }
    };
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'inactive' || state === 'background') {
        persistLatest(false);
      }
    });
    const flush = () => persistLatest(true);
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
      const pending = takePendingWrite();
      if (pending) {
        void saveWorkoutDraftNow(pending);
      }
    };
  }, [takePendingWrite]);

  useEffect(() => {
    const draft = getDraft();
    if (draft) {
      takePendingWrite();
      const timer = setTimeout(() => {
        pendingWrite.current = null;
        void saveWorkoutDraftNow(draft);
      }, WRITE_DEBOUNCE_MS);
      pendingWrite.current = { timer, draft };
    }
  }, [exercises, getDraft, takePendingWrite]);

  const clearDraft = useCallback(async () => {
    if (!userId) {
      return;
    }
    recoveryCancelled.current = true;
    setRecovery(current => current === 'pending' ? 'ready' : current);
    if (startedAtMs !== null) {
      completedDraftId.current = buildDraftId(userId, sessionStartedAtMs ?? startedAtMs);
    }
    takePendingWrite();
    await clearWorkoutDraft(userId);
  }, [sessionStartedAtMs, startedAtMs, takePendingWrite, userId]);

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
