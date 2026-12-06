import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { subscribeAuthSession } from '@/services/authSessionStore';
import { addComment, getCurrentCommentAuthorProfile, getWorkoutComments } from '@/services/interactionService';
import type { CommentAuthorProfile, WorkoutCommentWithProfile } from '@/services/interactionService';
import { getErrorMessage } from '@/services/workoutService';

const PAGE_SIZE = 50;

type CommentsWorkout = { id: string; name: string; comments_count: number };

export function useWorkoutComments(onPublishError: (message: string) => void) {
  const [selectedWorkout, setSelectedWorkout] = useState<CommentsWorkout | null>(null);
  const [commentInputValue, setCommentInputValue] = useState('');
  const [sendingByWorkoutId, setSendingByWorkoutId] = useState<Record<string, boolean>>({});
  const selectedWorkoutRef = useRef<CommentsWorkout | null>(null);
  const scopeVersion = useRef(0);
  const requestId = useRef(0);
  const activeSends = useRef(new Set<string>());
  const author = useRef<CommentAuthorProfile | null>(null);
  const authorRequest = useRef<Promise<void> | null>(null);
  const [commentsByWorkoutId, setCommentsByWorkoutId] = useState<Record<string, WorkoutCommentWithProfile[]>>({});
  const [commentCountByWorkoutId, setCommentCountByWorkoutId] = useState<Record<string, number>>({});
  const [hasMoreCommentsByWorkoutId, setHasMoreCommentsByWorkoutId] = useState<Record<string, boolean>>({});
  const [isCommentsLoading, setIsCommentsLoading] = useState(false);
  const [isLoadingMoreComments, setIsLoadingMoreComments] = useState(false);
  const [commentsError, setCommentsError] = useState<string | null>(null);
  const offsets = useRef(new Map<string, number>());
  const requests = useRef(new Map<string, number>());
  const pending = useRef(new Set<string>());
  const latest = useRef(0);
  const currentComments = useRef(commentsByWorkoutId);
  useLayoutEffect(() => {
    currentComments.current = commentsByWorkoutId;
  }, [commentsByWorkoutId]);

  useEffect(() => () => {
    scopeVersion.current += 1;
    latest.current += 1;
    requests.current.clear();
  }, []);

  const loadCommentsForWorkout = useCallback(async (workoutId: string, append = false) => {
    if (append && pending.current.has(workoutId)) {
      return;
    }
    const request = ++requestId.current;
    requests.current.set(workoutId, request);
    pending.current.add(workoutId);
    const current = ++latest.current;
    const offset = append ? offsets.current.get(workoutId) ?? 0 : 0;
    const existingIds = new Set((currentComments.current[workoutId] ?? []).map(row => row.id));
    setCommentsError(null);
    setIsCommentsLoading(!append);
    setIsLoadingMoreComments(append);
    try {
      const page = await getWorkoutComments(workoutId, { limit: PAGE_SIZE, offset });
      if (requests.current.get(workoutId) !== request) {
        return;
      }
      offsets.current.set(workoutId, offset + page.length);
      const mergePage = (rows: WorkoutCommentWithProfile[] = []) => [...new Map(
        (append ? [...rows, ...page] : [...page, ...rows.filter(row => !existingIds.has(row.id))])
          .map(row => [row.id, row]),
      ).values()];
      setCommentsByWorkoutId(previous => ({
        ...previous,
        [workoutId]: mergePage(previous[workoutId]),
      }));
      setHasMoreCommentsByWorkoutId(previous => ({ ...previous, [workoutId]: page.length > 0 }));
      if (page.length === 0) {
        setCommentCountByWorkoutId(previous => ({
          ...previous,
          [workoutId]: Math.max(offset, mergePage(currentComments.current[workoutId]).length),
        }));
      }
    } catch (error) {
      if (current === latest.current) {
        setCommentsError(getErrorMessage(error));
      }
    } finally {
      if (requests.current.get(workoutId) === request) {
        pending.current.delete(workoutId);
      }
      if (current === latest.current) {
        setIsCommentsLoading(false);
        setIsLoadingMoreComments(false);
      }
    }
  }, []);

  const ensureAuthor = useCallback(() => {
    if (author.current || authorRequest.current) {
      return;
    }
    const scope = scopeVersion.current;
    authorRequest.current = getCurrentCommentAuthorProfile().then(profile => {
      if (scope === scopeVersion.current) {
        author.current = profile;
      }
    }).catch(() => undefined).finally(() => {
      if (scope === scopeVersion.current) {
        authorRequest.current = null;
      }
    });
  }, []);

  const closeCommentsModal = useCallback(() => {
    latest.current += 1;
    selectedWorkoutRef.current = null;
    setSelectedWorkout(null);
    setCommentInputValue('');
    setCommentsError(null);
    setIsCommentsLoading(false);
    setIsLoadingMoreComments(false);
  }, []);

  const openCommentsModal = useCallback((workout: CommentsWorkout) => {
    selectedWorkoutRef.current = workout;
    setSelectedWorkout(workout);
    setCommentInputValue('');
    ensureAuthor();
    void loadCommentsForWorkout(workout.id);
  }, [ensureAuthor, loadCommentsForWorkout]);

  const resetComments = useCallback(() => {
    scopeVersion.current += 1;
    requests.current.clear();
    pending.current.clear();
    offsets.current.clear();
    activeSends.current.clear();
    author.current = null;
    authorRequest.current = null;
    closeCommentsModal();
    setCommentsByWorkoutId({});
    setCommentCountByWorkoutId({});
    setHasMoreCommentsByWorkoutId({});
    setSendingByWorkoutId({});
  }, [closeCommentsModal]);

  useEffect(() => {
    let accountId: string | null | undefined;
    return subscribeAuthSession(({ session }) => {
      const currentAccountId = session?.user.id ?? null;
      if (accountId !== undefined && accountId !== currentAccountId) {
        resetComments();
      }
      accountId = currentAccountId;
    });
  }, [resetComments]);

  const retainWorkoutComments = useCallback((workouts: readonly { id: string }[]) => {
    const ids = new Set(workouts.map(workout => workout.id));
    const retain = <Value,>(current: Record<string, Value>) =>
      Object.fromEntries(Object.entries(current).filter(([id]) => ids.has(id)));
    setCommentsByWorkoutId(retain);
    setCommentCountByWorkoutId(retain);
    setHasMoreCommentsByWorkoutId(retain);
  }, []);

  const sendComment = async () => {
    const workout = selectedWorkoutRef.current;
    const content = commentInputValue.trim();
    if (!workout || !content || activeSends.current.has(workout.id)) {
      return;
    }

    const workoutId = workout.id;
    const scope = scopeVersion.current;
    const optimisticId = 'optimistic-' + ++requestId.current;
    const profile = author.current;
    activeSends.current.add(workoutId);
    setSendingByWorkoutId(current => ({ ...current, [workoutId]: true }));
    setCommentInputValue('');
    setCommentsByWorkoutId(current => ({
      ...current,
      [workoutId]: [...(current[workoutId] ?? []), {
        id: optimisticId, workout_id: workoutId, user_id: profile?.id ?? 'optimistic-author',
        content, created_at: new Date().toISOString(), profile,
      }],
    }));
    setCommentCountByWorkoutId(current => ({
      ...current, [workoutId]: (current[workoutId] ?? workout.comments_count) + 1,
    }));

    try {
      const saved = await addComment(workoutId, content);
      if (scope !== scopeVersion.current) {
        return;
      }
      const loaded = currentComments.current[workoutId] ?? [];
      const minimumCount = loaded.filter(comment => comment.id !== optimisticId && comment.id !== saved.id).length + 1;
      setCommentsByWorkoutId(current => {
        const comments = current[workoutId];
        if (!comments) {
          return current;
        }
        const pendingIndex = comments.findIndex(comment => comment.id === optimisticId);
        if (comments.some(comment => comment.id === saved.id)) {
          return { ...current, [workoutId]: comments.filter(comment => comment.id !== optimisticId) };
        }
        const next = comments.slice();
        next.splice(pendingIndex < 0 ? next.length : pendingIndex, pendingIndex < 0 ? 0 : 1, { ...saved, profile });
        return { ...current, [workoutId]: next };
      });
      setCommentCountByWorkoutId(current => current[workoutId] === undefined ? current : {
        ...current, [workoutId]: Math.max(current[workoutId], minimumCount),
      });
      ensureAuthor();
    } catch (error) {
      if (scope !== scopeVersion.current) {
        return;
      }
      setCommentsByWorkoutId(current => current[workoutId] ? {
        ...current, [workoutId]: current[workoutId].filter(comment => comment.id !== optimisticId),
      } : current);
      const minimumCount = (currentComments.current[workoutId] ?? []).filter(comment => comment.id !== optimisticId).length;
      setCommentCountByWorkoutId(current => current[workoutId] === undefined ? current : {
        ...current, [workoutId]: Math.max(minimumCount, current[workoutId] - 1),
      });
      if (selectedWorkoutRef.current?.id === workoutId) {
        setCommentInputValue(current => current || content);
        onPublishError(getErrorMessage(error));
      }
    } finally {
      if (scope === scopeVersion.current) {
        activeSends.current.delete(workoutId);
        setSendingByWorkoutId(current => ({ ...current, [workoutId]: false }));
      }
    }
  };

  return {
    commentCountByWorkoutId,
    comments: selectedWorkout ? commentsByWorkoutId[selectedWorkout.id] ?? [] : [],
    hasMoreComments: Boolean(selectedWorkout && hasMoreCommentsByWorkoutId[selectedWorkout.id]),
    isCommentsLoading, isLoadingMoreComments, commentsError,
    isSendingComment: Boolean(selectedWorkout && sendingByWorkoutId[selectedWorkout.id]),
    selectedWorkoutForComments: selectedWorkout,
    commentInputValue, setCommentInputValue, openCommentsModal, closeCommentsModal,
    sendComment, resetComments, retainWorkoutComments,
    retryComments: () => {
      if (selectedWorkout) {
        void loadCommentsForWorkout(selectedWorkout.id);
      }
    },
    loadMoreComments: () => {
      if (selectedWorkout) {
        void loadCommentsForWorkout(selectedWorkout.id, true);
      }
    },
  };
}
