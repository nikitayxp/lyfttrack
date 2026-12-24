import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';

export const SCHEMA_VERSION = 2;
const DRAFT_KEY_PREFIX = 'lyfttrack:workout_draft:';
const SYNC_DRAFT_KEY_PREFIX = 'lyfttrack:workout_draft_sync:';

export type DraftSet = {
  id: string;
  set_number: number | null;
  set_type: string;
  weight: number | null;
  reps: number | null;
  rir: number | null;
  completed: boolean;
  weightInput: string;
  repsInput: string;
  rirInput: string;
  /** Unilateral side. Older drafts may omit this; default to 'both' on load. */
  side?: 'both' | 'left' | 'right';
};

export type DraftExercise = {
  id: string;
  exerciseId: string;
  exerciseName: string;
  /** Optional i18n fields — older drafts may omit these. */
  name_en?: string | null;
  name_pt?: string | null;
  muscle_group: string | null;
  equipment: string | null;
  defaultRestSeconds: number;
  sets: DraftSet[];
  /** Per-workout snapshot of the exercise notes. */
  notes?: string | null;
};

export type WorkoutDraft = {
  schemaVersion: number;
  draftId: string;
  userId: string;
  workoutName?: string;
  startTime: string;
  sessionStartTime?: string;
  pausedAt?: string;
  templateId: string | null;
  exercises: DraftExercise[];
  savedAt: string; // ISO string
};

function getWebStorage() {
  if (Platform.OS !== 'web' || typeof window === 'undefined') {
    return null;
  }

  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function readDraftMirror(userId: string | null) {
  try {
    return userId ? getWebStorage()?.getItem(SYNC_DRAFT_KEY_PREFIX + userId) : undefined;
  } catch (error) {
    console.warn('[offlineSyncService] Failed to load draft mirror:', error);
    return undefined;
  }
}

function isDraftExercise(exercise: DraftExercise) {
  return exercise !== null && typeof exercise === 'object' && typeof exercise.id === 'string'
    && typeof exercise.exerciseId === 'string' && typeof exercise.exerciseName === 'string'
    && Array.isArray(exercise.sets) && exercise.sets.every(set => set !== null && typeof set === 'object');
}

function parseDraft(raw: string | null, userId: string): WorkoutDraft | null {
  if (!raw) {
    return null;
  }

  try {
    const draft = JSON.parse(raw) as Partial<WorkoutDraft>;
    const optionalStrings = [draft.workoutName, draft.sessionStartTime, draft.pausedAt, draft.savedAt];
    if (draft.schemaVersion !== SCHEMA_VERSION || draft.userId !== userId
      || !draft.draftId || typeof draft.startTime !== 'string'
      || optionalStrings.some(value => value !== undefined && value !== null && typeof value !== 'string')
      || !Array.isArray(draft.exercises) || !draft.exercises.every(isDraftExercise)) {
      return null;
    }
    return draft as WorkoutDraft;
  } catch {
    return null;
  }
}

function savedAt(draft: WorkoutDraft | null) {
  if (!draft) {
    return -1;
  }
  const timestamp = typeof draft.savedAt === 'string' ? Date.parse(draft.savedAt) : 0;
  return Number.isFinite(timestamp) ? timestamp : 0;
}

const pendingWrites = new Map<string, Promise<boolean>>();

async function writeInOrder(userId: string, operation: () => Promise<void>) {
  const write = (pendingWrites.get(userId) ?? Promise.resolve()).then(operation).then(() => true).catch((error: unknown) => {
    console.warn('[offlineSyncService] Draft storage write failed:', error);
    return false;
  });
  pendingWrites.set(userId, write);
  const saved = await write;
  if (pendingWrites.get(userId) === write) {
    pendingWrites.delete(userId);
  }
  return saved;
}

export async function saveWorkoutDraftNow(draft: Omit<WorkoutDraft, 'savedAt'>): Promise<boolean> {
  const payload = JSON.stringify({ ...draft, savedAt: new Date().toISOString() });
  const { userId } = draft;
  let mirrored = false;
  try {
    const storage = getWebStorage();
    if (storage) {
      storage.setItem(SYNC_DRAFT_KEY_PREFIX + userId, payload);
      mirrored = true;
    }
  } catch (error) {
    console.warn('[offlineSyncService] Draft mirror save failed:', error);
  }
  const saved = await writeInOrder(userId, () => AsyncStorage.setItem(DRAFT_KEY_PREFIX + userId, payload));
  return saved || mirrored;
}

export async function loadWorkoutDraft(userId: string): Promise<WorkoutDraft | null> {
  await pendingWrites.get(userId);
  let asyncDraft: WorkoutDraft | null = null;
  try {
    asyncDraft = parseDraft(await AsyncStorage.getItem(DRAFT_KEY_PREFIX + userId), userId);
  } catch (error) {
    console.warn('[offlineSyncService] Failed to load draft:', error);
  }

  const mirror = parseDraft(readDraftMirror(userId) ?? null, userId);
  return mirror && savedAt(mirror) >= savedAt(asyncDraft) ? mirror : asyncDraft;
}

export async function clearWorkoutDraft(userId: string): Promise<void> {
  try {
    getWebStorage()?.removeItem(SYNC_DRAFT_KEY_PREFIX + userId);
  } catch (error) {
    console.warn('[offlineSyncService] Failed to clear draft mirror:', error);
  }
  await writeInOrder(userId, () => AsyncStorage.removeItem(DRAFT_KEY_PREFIX + userId));
}
