import { getErrorMessage } from '@/services/serviceErrors';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { subscribeAuthSession } from '@/services/authSessionStore';
import { addComment, getCurrentCommentAuthorProfile, getWorkoutComments } from '@/services/interactionService';
import type { CommentAuthorProfile, WorkoutCommentWithProfile } from '@/services/interactionService';

const PAGE_SIZE = 50;

type CommentsWorkout = { id: string; name: string; comments_count: number };
type Comment = WorkoutCommentWithProfile;
type Thread = {
  confirmed: Comment[];
  offset: number;
  count?: number;
  hasMore: boolean;
  request?: { id: symbol; append: boolean };
  error?: string;
  pending?: Comment;
  baseline?: number;
  hidden?: boolean;
};
const EMPTY_THREAD: Thread = { confirmed: [], offset: 0, hasMore: false };

function commentInstant(value = '') {
  const millis = Date.parse(value);
  const fraction = /\.(\d+)(?:Z|[+-])/.exec(value)?.[1] ?? '';
  return Number.isFinite(millis) ? millis * 1000 + Number(fraction.padEnd(6, '0').slice(3, 6)) : 0;
}

function mergeConfirmed(existing: Comment[], incoming: Comment[]): Comment[] {
  return [...new Map([...existing, ...incoming].map(row => [row.id, row])).values()]
    .sort((left, right) => commentInstant(left.created_at) - commentInstant(right.created_at) || left.id.localeCompare(right.id));
}

export function useWorkoutComments(onPublishError: (message: string) => void) {
  const [selectedWorkout, setSelectedWorkout] = useState<CommentsWorkout | null>(null);
  const [commentInputValue, setCommentInputValue] = useState('');
  const selectedWorkoutRef = useRef<CommentsWorkout | null>(null);
  const scopeVersion = useRef(0);
  const optimisticSequence = useRef(0);
  const author = useRef<CommentAuthorProfile | null>(null);
  const authorRequest = useRef<Promise<void> | null>(null);
  const threads = useRef(new Map<string, Thread>());
  const [snapshot, setSnapshot] = useState<ReadonlyMap<string, Thread>>(() => new Map());

  const publish = useCallback((next: Map<string, Thread>) => {
    threads.current = next;
    setSnapshot(next);
  }, []);

  const setThread = useCallback((id: string, value: Thread) => {
    publish(new Map(threads.current).set(id, value));
  }, [publish]);

  useEffect(() => () => {
    scopeVersion.current += 1;
    threads.current = new Map();
  }, []);

  const loadCommentsForWorkout = useCallback(async (workoutId: string, append = false) => {
    const thread = threads.current.get(workoutId) ?? EMPTY_THREAD;
    if (append && thread.request) {
      return;
    }
    const request = { id: Symbol(), append };
    const offset = append ? thread.offset : 0;
    const existingIds = new Set(thread.confirmed.map(row => row.id));
    setThread(workoutId, { ...thread, request, error: undefined, hidden: undefined });
    try {
      const page = await getWorkoutComments(workoutId, { limit: PAGE_SIZE, offset });
      const current = threads.current.get(workoutId);
      if (current?.request?.id !== request.id) {
        return;
      }
      const retained = append ? current.confirmed : current.confirmed.filter(row => !existingIds.has(row.id));
      const confirmed = mergeConfirmed(retained, page);
      setThread(workoutId, {
        ...current,
        confirmed,
        offset: offset + page.length,
        hasMore: page.length > 0,
        count: page.length === 0 ? Math.max(offset, confirmed.length) : current.count,
        request: undefined,
      });
    } catch (error) {
      const current = threads.current.get(workoutId);
      if (current?.request?.id === request.id) {
        setThread(workoutId, { ...current, request: undefined, error: getErrorMessage(error) });
      }
    }
  }, [setThread]);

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
    selectedWorkoutRef.current = null;
    setSelectedWorkout(null);
    setCommentInputValue('');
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
    author.current = null;
    authorRequest.current = null;
    closeCommentsModal();
    publish(new Map());
  }, [closeCommentsModal, publish]);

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
    const retained = new Map<string, Thread>();
    for (const [id, thread] of threads.current) {
      if (ids.has(id)) {
        retained.set(id, thread);
      } else if (thread.pending) {
        retained.set(id, { ...EMPTY_THREAD, pending: thread.pending, hidden: true });
      }
    }
    publish(retained);
    if (selectedWorkoutRef.current && !ids.has(selectedWorkoutRef.current.id)) {
      closeCommentsModal();
    }
  }, [closeCommentsModal, publish]);

  const removeThread = (id: string) => {
    const next = new Map(threads.current);
    next.delete(id);
    publish(next);
  };

  const sendComment = async () => {
    const workout = selectedWorkoutRef.current;
    const content = commentInputValue.trim();
    if (!workout || !content) {
      return;
    }

    const workoutId = workout.id;
    const thread = threads.current.get(workoutId) ?? EMPTY_THREAD;
    if (thread.pending) {
      return;
    }
    const optimisticId = 'optimistic-' + ++optimisticSequence.current;
    const profile = author.current;
    setCommentInputValue('');
    setThread(workoutId, {
      ...thread,
      baseline: workout.comments_count,
      pending: {
        id: optimisticId, workout_id: workoutId, user_id: profile?.id ?? 'optimistic-author',
        content, created_at: new Date().toISOString(), profile,
      },
    });

    try {
      const saved = await addComment(workoutId, content);
      const current = threads.current.get(workoutId);
      if (current?.pending?.id !== optimisticId) {
        return;
      }
      if (current.hidden) {
        removeThread(workoutId);
        return;
      }
      const wasLoaded = current.confirmed.some(row => row.id === saved.id);
      const confirmed = wasLoaded ? current.confirmed : mergeConfirmed(current.confirmed, [{ ...saved, profile }]);
      const count = Math.max(confirmed.length, (current.count ?? workout.comments_count) + Number(!wasLoaded));
      setThread(workoutId, { ...current, confirmed, count, pending: undefined });
      ensureAuthor();
    } catch (error) {
      const current = threads.current.get(workoutId);
      if (current?.pending?.id !== optimisticId) {
        return;
      }
      if (current.hidden) {
        removeThread(workoutId);
        return;
      }
      setThread(workoutId, { ...current, pending: undefined });
      if (selectedWorkoutRef.current?.id === workoutId) {
        setCommentInputValue(value => value || content);
        onPublishError(getErrorMessage(error));
      }
    }
  };

  const thread = selectedWorkout ? snapshot.get(selectedWorkout.id) : undefined;
  const commentCountByWorkoutId = useMemo(() => Object.fromEntries([...snapshot].flatMap(([id, value]) => {
    const count = value.count ?? value.baseline;
    return count === undefined ? [] : [[id, Math.max(count, value.confirmed.length) + Number(Boolean(value.pending))]];
  })), [snapshot]);

  return {
    commentCountByWorkoutId,
    comments: thread?.pending ? [...thread.confirmed, thread.pending] : thread?.confirmed ?? [],
    hasMoreComments: thread?.hasMore ?? false,
    isCommentsLoading: Boolean(thread?.request && !thread.request.append),
    isLoadingMoreComments: thread?.request?.append ?? false,
    commentsError: thread?.error ?? null,
    isSendingComment: Boolean(thread?.pending),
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
