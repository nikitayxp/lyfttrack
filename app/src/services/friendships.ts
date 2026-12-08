import { supabase } from '@/services/supabase';
import type { Tables } from '@/types/database';
import { normalizeOptionalId } from '@/utils/inputValidation';

type FriendshipPair = Pick<Tables<'friends'>, 'user_low_id' | 'user_high_id'>;

function uuidSortKey(value: string) {
  return value.toLowerCase().replaceAll('-', '');
}

export function sortCanonicalPair(firstId: string, secondId: string): FriendshipPair {
  const first = normalizeOptionalId(firstId);
  const second = normalizeOptionalId(secondId);
  if (!first || !second) {
    throw new Error('Both user ids are required to build a friendship pair.');
  }
  const firstKey = uuidSortKey(first);
  const secondKey = uuidSortKey(second);
  if (firstKey === secondKey) {
    throw new Error('Cannot create friendship pair with identical users.');
  }
  return firstKey < secondKey
    ? { user_low_id: first, user_high_id: second }
    : { user_low_id: second, user_high_id: first };
}

export function getFriendId(userId: string, pair: FriendshipPair) {
  return pair.user_low_id === userId ? pair.user_high_id : pair.user_low_id;
}

function friendshipFilter(userId: string) {
  return `user_low_id.eq.${userId},user_high_id.eq.${userId}`;
}

export function readAcceptedFriendships(userId: string, candidateIds?: string[]) {
  const query = supabase.from('friends').select('user_low_id, user_high_id');
  if (candidateIds) {
    const ids = `(${candidateIds.join(',')})`;
    return query.or(`and(user_low_id.eq.${userId},user_high_id.in.${ids}),and(user_high_id.eq.${userId},user_low_id.in.${ids})`);
  }
  return query.or(friendshipFilter(userId));
}

export function readAcceptedFriendshipMetadata(userId: string) {
  return supabase.from('friends')
    .select('id, user_low_id, user_high_id, created_at')
    .or(friendshipFilter(userId))
    .order('created_at', { ascending: false });
}

export function readAcceptedFriendship(pair: FriendshipPair) {
  return supabase.from('friends').select('id')
    .eq('user_low_id', pair.user_low_id)
    .eq('user_high_id', pair.user_high_id);
}
