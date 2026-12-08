'use client';

import { createContext, createElement, useContext, useEffect, useSyncExternalStore } from 'react';
import type { ReactNode } from 'react';
import { useSearchParams } from 'next/navigation';
import type { SiteLanguage } from '@/lib/site-language';
import { DEFAULT_SITE_LANGUAGE, getDocumentLanguage, parseSiteLanguage, siteLanguageHref } from '@/lib/site-language';

const STORAGE_KEY = 'lyfttrack.site.language';
const listeners = new Set<() => void>();
let selectedLanguage: SiteLanguage | null = null;

function readPreference(): SiteLanguage {
  if (selectedLanguage) {
    return selectedLanguage;
  }
  try {
    return parseSiteLanguage(JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? 'null')) ?? DEFAULT_SITE_LANGUAGE;
  } catch {
    return DEFAULT_SITE_LANGUAGE;
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key === STORAGE_KEY || event.key === null) {
      selectedLanguage = null;
      listener();
    }
  };

  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', onStorage);
  };
}

function setLanguage(language: SiteLanguage) {
  selectedLanguage = language;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(language));
  } catch {}
  if (window.location) {
    const { pathname, search, hash } = window.location;
    const href = siteLanguageHref(pathname + search + hash, language);
    window.history.replaceState(null, '', href);
  }
  for (const listener of listeners) {
    listener();
  }
}

const SiteLanguageContext = createContext<readonly [SiteLanguage, typeof setLanguage] | null>(null);

export function SiteLanguageProvider({ children, initialLanguage }: {
  children: ReactNode;
  initialLanguage: SiteLanguage;
}) {
  const searchParams = useSearchParams();
  const preference = useSyncExternalStore(subscribe, readPreference, () => initialLanguage);
  const language = parseSiteLanguage(searchParams.get('lang')) ?? preference;

  useEffect(() => {
    document.documentElement.lang = getDocumentLanguage(language);
  }, [language]);

  return createElement(SiteLanguageContext.Provider, { value: [language, setLanguage] }, children);
}

export function useSiteLanguage() {
  const value = useContext(SiteLanguageContext);
  if (!value) {
    throw Error('SiteLanguageProvider is required');
  }
  return value;
}
