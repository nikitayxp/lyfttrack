import { getErrorMessage } from '@/services/serviceErrors';
import { useWorkoutHistoryPages } from '@/hooks/useWorkoutHistoryPages';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { PublicProfileView } from '@/services/profileService';
import { getPublicProfileById } from '@/services/profileService';
import type { WorkoutListFilter, WorkoutMonthBucket } from '@/services/workoutService';
import { getUserWorkoutMonthBuckets, getUserWorkouts } from '@/services/workoutService';

export function useAthleteHistory(profileId: string | null, filter: WorkoutListFilter) {
  const periodKey = filter.periodKey ?? null;
  const search = filter.search ?? '';
  const key = JSON.stringify([profileId, periodKey, search]);
  const scopeRef = useRef({ profileId, key });
  const metadataRequest = useRef(0);
  const [profileState, setProfileState] = useState<{
    id: string | null;
    value: PublicProfileView | null;
    loading: boolean;
    error: string | null;
  }>({ id: null, value: null, loading: true, error: null });
  const [summary, setSummary] = useState<{
    id: string | null;
    months: WorkoutMonthBucket[] | null;
    error: string | null;
  }>({ id: null, months: null, error: null });
  const history = useWorkoutHistoryPages(profileId, { periodKey, search }, getUserWorkouts);
  const { reload, loadMore: loadNextPage } = history;
  const [refreshingKey, setRefreshingKey] = useState<string | null>(null);

  useLayoutEffect(() => {
    scopeRef.current = { profileId, key };
  }, [key, profileId]);

  const loadMetadata = useCallback(async () => {
    const request = ++metadataRequest.current;
    const current = () => metadataRequest.current === request && scopeRef.current.profileId === profileId;
    if (!profileId) {
      return;
    }
    await Promise.all([
      getPublicProfileById(profileId)
        .then((value) => {
          if (current()) {
            setProfileState({ id: profileId, value, loading: false, error: null });
          }
        })
        .catch((error: unknown) => {
          if (current()) {
            setProfileState({ id: profileId, value: null, loading: false, error: getErrorMessage(error) });
          }
        }),
      getUserWorkoutMonthBuckets(profileId)
        .then((months) => {
          if (current()) {
            setSummary({ id: profileId, months, error: null });
          }
        })
        .catch((error: unknown) => {
          if (current()) {
            setSummary({ id: profileId, months: null, error: getErrorMessage(error) });
          }
        }),
    ]);
  }, [profileId]);

  useEffect(() => {
    void loadMetadata();
    return () => {
      metadataRequest.current += 1;
    };
  }, [loadMetadata]);

  const refresh = useCallback(async () => {
    setRefreshingKey(key);
    await Promise.all([loadMetadata(), profileId ? reload(profileId) : undefined]);
    if (scopeRef.current.key === key) {
      setRefreshingKey(null);
    }
  }, [key, loadMetadata, profileId, reload]);

  const loadMore = useCallback(async () => {
    if (profileId) {
      await loadNextPage(profileId);
    }
  }, [loadNextPage, profileId]);

  const retryHistory = useCallback(async () => {
    if (!profileId) {
      return;
    }
    if (history.hasMore && history.historyError) {
      await loadNextPage(profileId);
    } else {
      await reload(profileId);
    }
  }, [history.hasMore, history.historyError, loadNextPage, profileId, reload]);

  return {
    profile: profileState.id === profileId ? profileState.value : null,
    isLoadingProfile: Boolean(profileId) && (profileState.id !== profileId || profileState.loading),
    error: profileState.id === profileId ? profileState.error : null,
    historyMonths: summary.id === profileId ? (summary.months ?? []) : [],
    hasSummary: summary.id === profileId && summary.months !== null,
    summaryError: summary.id === profileId ? summary.error : null,
    workouts: history.workouts,
    isLoadingHistory: history.isLoadingFirstPage || history.isLoadingMore,
    historyError: history.historyError,
    hasMore: history.hasMore,
    isRefreshing: refreshingKey === key,
    refresh,
    retryHistory,
    loadMore,
  };
}
