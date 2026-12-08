import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { getErrorMessage } from '@/services/serviceErrors';
import type { WorkoutFeedItem } from '@/services/workoutCardReadModel';
import type { WorkoutListFilter } from '@/services/workoutService';

const PAGE_SIZE = 20;
const EMPTY_WORKOUTS: WorkoutFeedItem[] = [];

type HistoryFilter = { periodKey: string | null; search: string };
type RowUpdate = (workouts: WorkoutFeedItem[]) => WorkoutFeedItem[];
export type HistoryPageAccepted = (
  workouts: WorkoutFeedItem[],
  firstPage: boolean,
  scope: { isCurrent: () => boolean; updateRows: (update: RowUpdate) => void },
) => void;
type PageLoader = (userId: string, page: number, size: number, filter: WorkoutListFilter) => Promise<WorkoutFeedItem[]>;
type PageMode = 'reset' | 'append';

type RequestScope = {
  key: string;
  busy: boolean;
  nextPage: number | null;
};

type History = {
  userId: string;
  key: string;
  rows: WorkoutFeedItem[];
  mode: PageMode | null;
  hasMore: boolean;
  error: string | null;
};

function historyKey(userId: string | null, { periodKey, search }: HistoryFilter) {
  return JSON.stringify([userId, periodKey, search]);
}

export function useWorkoutHistoryPages(
  userId: string | null,
  { periodKey, search }: HistoryFilter,
  fetchPage: PageLoader,
  { onPage, keepRowsWithinAccount = false }: {
    onPage?: HistoryPageAccepted;
    keepRowsWithinAccount?: boolean;
  } = {},
) {
  const key = historyKey(userId, { periodKey, search });
  const filterRef = useRef({ periodKey, search });
  const scopeRef = useRef<RequestScope | null>(null);
  const [history, setHistory] = useState<History | null>(null);

  useLayoutEffect(() => {
    filterRef.current = { periodKey, search };
    if (scopeRef.current?.key !== key) {
      scopeRef.current = null;
    }
  }, [key, periodKey, search]);

  useLayoutEffect(() => () => {
    scopeRef.current = null;
  }, []);

  const loadPage = useCallback(async (accountId: string, mode: PageMode) => {
    const filter = filterRef.current;
    const requestKey = historyKey(accountId, filter);
    let scope = scopeRef.current;
    let page = 0;
    if (mode === 'append') {
      if (!scope || scope.key !== requestKey || scope.busy || scope.nextPage === null) {
        return;
      }
      page = scope.nextPage;
      scope.busy = true;
    } else {
      scope = { key: requestKey, busy: true, nextPage: null };
      scopeRef.current = scope;
    }

    const isCurrent = () => scopeRef.current === scope;
    setHistory(previous => ({
      userId: accountId,
      key: requestKey,
      rows: previous && (previous.key === requestKey || (keepRowsWithinAccount && previous.userId === accountId))
        ? previous.rows
        : EMPTY_WORKOUTS,
      mode,
      hasMore: mode === 'append',
      error: null,
    }));

    try {
      const rows = await fetchPage(accountId, page, PAGE_SIZE, filter);
      if (!isCurrent()) {
        return;
      }
      const hasMore = rows.length === PAGE_SIZE;
      scope.nextPage = hasMore ? page + 1 : null;
      setHistory(previous => ({
        userId: accountId,
        key: requestKey,
        rows: mode === 'append' && previous
          ? [...new Map([...previous.rows, ...rows].map(row => [row.id, row])).values()]
          : rows,
        mode: null,
        hasMore,
        error: null,
      }));
      onPage?.(rows, mode === 'reset', {
        isCurrent,
        updateRows: update => {
          if (isCurrent()) {
            setHistory(previous => previous?.key === requestKey ? { ...previous, rows: update(previous.rows) } : previous);
          }
        },
      });
    } catch (error) {
      if (isCurrent()) {
        setHistory(previous => previous && { ...previous, mode: null, error: getErrorMessage(error) });
      }
    } finally {
      scope.busy = false;
    }
  }, [fetchPage, keepRowsWithinAccount, onPage]);

  const reload = useCallback((accountId: string) => loadPage(accountId, 'reset'), [loadPage]);
  const loadMore = useCallback((accountId: string) => loadPage(accountId, 'append'), [loadPage]);
  const removeWorkout = useCallback((id: string) => {
    setHistory(previous => previous && { ...previous, rows: previous.rows.filter(row => row.id !== id) });
  }, []);

  useEffect(() => {
    if (userId && scopeRef.current?.key !== key) {
      void reload(userId);
    }
  }, [key, reload, userId]);

  return {
    workouts: history && (history.key === key || (keepRowsWithinAccount && history.userId === userId)) ? history.rows : EMPTY_WORKOUTS,
    isLoadingFirstPage: Boolean(userId) && (history?.key !== key || history.mode === 'reset'),
    isLoadingMore: history?.key === key && history.mode === 'append',
    hasMore: history?.key === key && history.hasMore,
    historyError: history?.key === key ? history.error : null,
    reload,
    loadMore,
    removeWorkout,
  };
}
