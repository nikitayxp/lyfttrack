import { useCallback, useEffect, useRef, useState } from 'react';
import { searchUsers } from '@/services/socialService';
import type { SocialSearchResult } from '@/services/socialService';

type UserSearchOptions = {
  delay: number;
  loadDefault?: () => Promise<SocialSearchResult[]>;
  formatError: (error: unknown) => string;
};

function searchTerm(input: string) {
  const term = input.trim();
  return term.length >= 2 ? term : '';
}

export function useUserSearch({ delay, loadDefault, formatError }: UserSearchOptions) {
  const [{ query, revision }, setInput] = useState({ query: '', revision: 0 });
  const [results, setResults] = useState<SocialSearchResult[]>([]);
  const [isLoading, setIsLoading] = useState(Boolean(loadDefault));
  const [error, setError] = useState<string | null>(null);
  const term = searchTerm(query);
  const currentTerm = useRef('');
  const request = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mounted = useRef(false);

  const clearTimer = useCallback(() => {
    if (timer.current !== null) {
      clearTimeout(timer.current);
      timer.current = null;
    }
  }, []);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      request.current += 1;
    };
  }, []);

  const setQuery = useCallback((input: string) => {
    const next = searchTerm(input);
    setInput(previous => ({ query: input, revision: previous.revision + Number(searchTerm(previous.query) !== next) }));
    if (currentTerm.current === next) {
      return;
    }
    currentTerm.current = next;
    request.current += 1;
    clearTimer();
    setError(null);
    setIsLoading(false);
    if (!next && !loadDefault) {
      setResults([]);
    }
  }, [clearTimer, loadDefault]);

  const refresh = useCallback(async () => {
    clearTimer();
    if (!mounted.current) {
      return;
    }
    const value = currentTerm.current;
    const load = value ? () => searchUsers(value) : loadDefault;
    if (!load) {
      return;
    }
    const id = ++request.current;
    setIsLoading(true);
    setError(null);
    try {
      const rows = await load();
      if (request.current === id) {
        setResults(rows);
      }
    } catch (error_) {
      if (request.current === id) {
        setResults([]);
        setError(formatError(error_));
      }
    } finally {
      if (request.current === id) {
        setIsLoading(false);
      }
    }
  }, [clearTimer, formatError, loadDefault]);

  useEffect(() => {
    if (term) {
      timer.current = setTimeout(() => { void refresh(); }, delay);
      return clearTimer;
    }
    void refresh();
  }, [clearTimer, delay, refresh, revision, term]);

  return { query, setQuery, hasSearchQuery: Boolean(term), results, setResults, isLoading, error, refresh };
}
