import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { subscribeAuthSession } from '@/services/authSessionStore';
import { toggleLike } from '@/services/interactionService';

type LikeWorkout = {
  id: string;
  has_liked: boolean;
  likes_count: number;
};

type WorkoutLikeState = {
  hasLiked: boolean;
  likesCount: number;
  isPending: boolean;
};

type LikeStateByWorkout = Record<string, WorkoutLikeState>;

export function useWorkoutLikes(onError: (error: unknown) => void, profileId?: string | null) {
  const [optimisticLikeState, setOptimisticLikeState] = useState<LikeStateByWorkout>({});
  const current = useRef<LikeStateByWorkout>({});

  const publish = useCallback((next: LikeStateByWorkout) => {
    current.current = next;
    setOptimisticLikeState(next);
  }, []);

  useLayoutEffect(() => {
    publish(current.current);
    let accountId: string | null | undefined;
    const unsubscribe = subscribeAuthSession(({ session }) => {
      const nextAccountId = session?.user.id ?? null;
      if (accountId !== undefined && accountId !== nextAccountId) {
        publish({});
      }
      accountId = nextAccountId;
    });
    return () => {
      unsubscribe();
      current.current = {};
    };
  }, [profileId, publish]);

  const retainWorkoutLikes = useCallback((workouts: readonly { id: string }[]) => {
    const ids = new Set(workouts.map(workout => workout.id));
    const entries = Object.entries(current.current);
    const retained = entries.filter(([id, state]) => ids.has(id) || state.isPending);
    if (retained.length !== entries.length) {
      publish(Object.fromEntries(retained));
    }
  }, [publish]);

  const handleToggleLike = async (workout: LikeWorkout) => {
    const id = workout.id;
    const previous = current.current[id];
    if (previous?.isPending) {
      return;
    }
    const wasLiked = previous?.hasLiked ?? workout.has_liked;
    const previousCount = previous?.likesCount ?? workout.likes_count;
    const optimistic = {
      hasLiked: !wasLiked,
      likesCount: Math.max(0, previousCount + (wasLiked ? -1 : 1)),
      isPending: true,
    };
    publish({ ...current.current, [id]: optimistic });

    let replacement = previous;
    try {
      const { liked } = await toggleLike(id);
      replacement = {
        hasLiked: liked,
        likesCount: Math.max(0, previousCount + Number(liked) - Number(wasLiked)),
        isPending: false,
      };
    } catch (error) {
      if (current.current[id] === optimistic) {
        onError(error);
      }
    } finally {
      if (current.current[id] === optimistic) {
        const next = { ...current.current };
        if (replacement) {
          next[id] = replacement;
        } else {
          delete next[id];
        }
        publish(next);
      }
    }
  };

  return { optimisticLikeState, handleToggleLike, retainWorkoutLikes };
}
