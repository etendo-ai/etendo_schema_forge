import { useCallback, useState } from 'react';
import { safeGetJSON, safeSetJSON } from '@/lib/safeStorage.js';

const RECENT_SEARCHES_KEY = 'schema-forge:recent-searches';
const MAX_RECENT_SEARCHES = 5;

function readRecentSearches() {
  const value = safeGetJSON(RECENT_SEARCHES_KEY, []);
  return Array.isArray(value) ? value.filter((item) => item && typeof item.query === 'string') : [];
}

export function useRecentSearches() {
  const [recentSearches, setRecentSearches] = useState(readRecentSearches);
  const addRecentSearch = useCallback((query, targets) => {
    const normalizedQuery = query.trim();
    if (normalizedQuery.length < 3) return;
    setRecentSearches((current) => {
      const next = [
        { query: normalizedQuery, targets, timestamp: Date.now() },
        ...current.filter((item) => item.query.toLowerCase() !== normalizedQuery.toLowerCase()),
      ].slice(0, MAX_RECENT_SEARCHES);
      safeSetJSON(RECENT_SEARCHES_KEY, next);
      return next;
    });
  }, []);
  return { recentSearches, addRecentSearch };
}
