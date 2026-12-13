import type { ActiveExercise } from '@/hooks/useActiveWorkoutState';
import { INPUT_LIMITS } from '@/utils/inputValidation';

export function countSetsByExercise(exercises: ActiveExercise[]) {
  const counts = new Map<string, number>();
  for (const { exercise, sets } of exercises) {
    counts.set(exercise.id, (counts.get(exercise.id) ?? 0) + sets.length);
  }
  return counts;
}

export function reviewRepeatedExercises(exercises: ActiveExercise[]) {
  const seen = new Set<string>();
  const repeated = exercises.find(({ exercise }) => {
    if (seen.has(exercise.id)) {
      return true;
    }
    seen.add(exercise.id);
    return false;
  });
  if (!repeated) {
    return null;
  }

  const exercise = repeated.exercise;
  const matches = exercises.filter(block => block.exercise.id === exercise.id);
  const entries = new Set<string>();
  for (const block of matches) {
    const entry = block.notes?.trim();
    if (entry) {
      entries.add(entry);
    }
  }
  const notes = [...entries].join('\n');
  if (notes.length > 1000) {
    return { exercise, error: 'notes' as const };
  }
  const sets = matches.flatMap(block => block.sets);
  if (sets.length > INPUT_LIMITS.setNumberMax) {
    return { exercise, error: 'sets' as const };
  }

  const first = matches[0];
  const merged = {
    ...first,
    notes: notes || null,
    sets: sets.map((set, index) => ({ ...set, set_number: index + 1 })),
  };
  const blocks = exercises.flatMap(block => {
    if (block === first) {
      return [merged];
    }
    return block.exercise.id === exercise.id ? [] : [block];
  });
  return { exercise, blocks, error: null };
}
