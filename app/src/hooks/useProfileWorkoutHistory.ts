import { getErrorMessage } from '@/services/serviceErrors';
import type { WorkoutFeedItem } from '@/services/workoutCardReadModel';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { getUserWorkouts, getUserWorkoutRecordCounts } from '@/services/workoutService';

const HISTORY_PAGE_SIZE = 20;
type PageMode = 'reset' | 'append';

function filterKey(userId: string, periodKey: string | null, search: string) {
  return JSON.stringify([userId, periodKey, search]);
}

export function useProfileWorkoutHistory(
  userId: string | null,
  periodKey: string | null,
  search: string,
  onReset: (workouts: WorkoutFeedItem[]) => void,
) {
  const [workouts, setWorkouts] = useState<WorkoutFeedItem[]>([]);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [isLoadingHistory, setIsLoadingHistory] = useState(true);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const nextPage = useRef<number | null>(null);
  const filterRef = useRef({ periodKey, search });
  const lastFilterKey = useRef<string | null>(null);
  const requestId = useRef(0);
  const recordEpoch = useRef(0);
  const pendingMode = useRef<PageMode | null>(null);

  useLayoutEffect(() => {
    filterRef.current = { periodKey, search };
  }, [periodKey, search]);

  const loadPage = useCallback(async (accountId: string, page: number, mode: PageMode) => {
    const filter = filterRef.current;
    const key = filterKey(accountId, filter.periodKey, filter.search);
    if (mode === 'append' && (pendingMode.current || lastFilterKey.current !== key)) {
      return;
    }
    pendingMode.current = mode;
    const request = ++requestId.current;

    if (mode === 'reset') {
      lastFilterKey.current = key;
      recordEpoch.current += 1;
      setIsLoadingHistory(true);
      setIsLoadingMore(false);
      setHistoryError(null);
    } else {
      setIsLoadingMore(true);
    }
    const epoch = recordEpoch.current;

    try {
      const data = await getUserWorkouts(accountId, page, HISTORY_PAGE_SIZE, filter, { deferRecords: true });
      if (request !== requestId.current) {
        return;
      }

      if (data.length) {
        const originals = new Map(data.map(item => [item.id, item]));
        void getUserWorkoutRecordCounts(data).then(counts => {
          if (epoch !== recordEpoch.current) {
            return;
          }
          setWorkouts(current => current.map(item => originals.get(item.id) === item
            ? { ...item, prCount: counts.get(item.id) ?? 0 }
            : item));
        }).catch((error: unknown) => {
          if (epoch === recordEpoch.current) {
            console.warn('[workout-records] Unable to enrich history', { message: getErrorMessage(error) });
          }
        });
      }

      nextPage.current = data.length === HISTORY_PAGE_SIZE ? page + 1 : null;
      if (mode === 'reset') {
        setWorkouts(data);
        onReset(data);
      } else if (data.length) {
        setWorkouts(current => [...new Map([...current, ...data].map(item => [item.id, item])).values()]);
      }
    } catch (error) {
      if (request === requestId.current) {
        setHistoryError(getErrorMessage(error));
        if (mode === 'reset') {
          nextPage.current = null;
        }
      }
    } finally {
      if (request === requestId.current) {
        pendingMode.current = null;
        if (mode === 'reset') {
          setIsLoadingHistory(false);
        } else {
          setIsLoadingMore(false);
        }
      }
    }
  }, [onReset]);

  const reloadHistory = useCallback((accountId: string) => loadPage(accountId, 0, 'reset'), [loadPage]);
  const loadNextHistoryPage = useCallback(async (accountId: string) => {
    if (nextPage.current !== null) {
      await loadPage(accountId, nextPage.current, 'append');
    }
  }, [loadPage]);
  const removeWorkout = useCallback((id: string) => {
    setWorkouts(current => current.filter(workout => workout.id !== id));
  }, []);
  const stopInitialLoad = useCallback(() => setIsLoadingHistory(false), []);

  useEffect(() => {
    if (userId && lastFilterKey.current !== filterKey(userId, periodKey, search)) {
      void reloadHistory(userId);
    }
  }, [userId, periodKey, search, reloadHistory]);

  useEffect(() => () => {
    requestId.current += 1;
    recordEpoch.current += 1;
    pendingMode.current = null;
    nextPage.current = null;
    lastFilterKey.current = null;
  }, []);

  return { workouts, historyError, isLoadingHistory, isLoadingMore, reloadHistory, loadNextHistoryPage, removeWorkout, stopInitialLoad };
}
