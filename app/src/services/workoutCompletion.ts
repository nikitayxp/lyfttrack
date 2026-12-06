import { finishWorkout } from '@/services/sessionRepository';
import type { FinishWorkoutInput } from '@/services/workoutSession.types';

export async function completeWorkout(input: FinishWorkoutInput, clearDraft: () => Promise<void>) {
  const result = await finishWorkout(input);
  if (result.insertedSetCount > 0) {
    await clearDraft();
  }
  return result;
}
