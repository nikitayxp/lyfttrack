import { Platform } from 'react-native';
import { getBottomNavigationInset } from '@/constants/tabBar';
import { useWorkoutContext } from '@/context/WorkoutContext';

export function useBottomNavigationInset(nativeTabInset?: number): number {
  const { hasActiveWorkout } = useWorkoutContext();
  return getBottomNavigationInset(Platform.OS === 'web', hasActiveWorkout, nativeTabInset);
}
