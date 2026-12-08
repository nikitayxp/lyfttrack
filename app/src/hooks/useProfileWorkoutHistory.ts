import { useCallback, useState } from 'react';
import type { HistoryPageAccepted } from '@/hooks/useWorkoutHistoryPages';
import { useWorkoutHistoryPages } from '@/hooks/useWorkoutHistoryPages';
import { getErrorMessage } from '@/services/serviceErrors';
import type { WorkoutFeedItem } from '@/services/workoutCardReadModel';
import type { WorkoutListFilter } from '@/services/workoutService';
import { getUserWorkouts, getUserWorkoutRecordCounts } from '@/services/workoutService';

function fetchProfilePage(userId: string, page: number, size: number, filter: WorkoutListFilter) {
  return getUserWorkouts(userId, page, size, filter, { deferRecords: true });
}

export function useProfileWorkoutHistory(
  userId: string | null,
  periodKey: string | null,
  search: string,
  onReset: (workouts: WorkoutFeedItem[]) => void,
) {
  const [waitingForAccount, setWaitingForAccount] = useState(true);
  const stopInitialLoad = useCallback(() => setWaitingForAccount(false), []);

  const onPage = useCallback<HistoryPageAccepted>((rows, firstPage, scope) => {
    if (firstPage) {
      onReset(rows);
    }
    if (rows.length === 0) {
      return;
    }
    const originals = new Map(rows.map(row => [row.id, row]));
    void getUserWorkoutRecordCounts(rows).then(counts => {
      scope.updateRows(current => current.map(row => originals.get(row.id) === row
        ? { ...row, prCount: counts.get(row.id) ?? 0 }
        : row));
    }).catch((error: unknown) => {
      if (scope.isCurrent()) {
        console.warn('[workout-records] Unable to enrich history', { message: getErrorMessage(error) });
      }
    });
  }, [onReset]);

  const history = useWorkoutHistoryPages(userId, { periodKey, search }, fetchProfilePage, {
    onPage,
    keepRowsWithinAccount: true,
  });

  return {
    workouts: history.workouts,
    historyError: history.historyError,
    isLoadingHistory: userId ? history.isLoadingFirstPage : waitingForAccount,
    isLoadingMore: history.isLoadingMore,
    reloadHistory: history.reload,
    loadNextHistoryPage: history.loadMore,
    removeWorkout: history.removeWorkout,
    stopInitialLoad,
  };
}
