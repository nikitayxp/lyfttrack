import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { PropsWithChildren } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { getLocales } from 'expo-localization';
import i18n from '@/i18n';
import type { AppLanguage } from '@/i18n/resources';
import { isSupportedLanguage, resolveSupportedLanguage } from '@/i18n/resources';

type StoredPreferences = {
  language?: AppLanguage;
  countWorkingSetsOnly?: boolean;
};

type PreferencesContextValue = {
  language: AppLanguage;
  countWorkingSetsOnly: boolean;
  isHydrated: boolean;
  setLanguage: (language: AppLanguage) => Promise<void>;
  setCountWorkingSetsOnly: (countWorkingSetsOnly: boolean) => Promise<void>;
};

/**
 * Off by default: turning it on would silently redraw the set count on every
 * workout someone already logged. Opting in is a choice; being surprised is not.
 */
const DEFAULT_COUNT_WORKING_SETS_ONLY = false;

const PREFERENCES_STORAGE_KEY = 'lyfttrack:preferences:v1';

const PreferencesContext = createContext<PreferencesContextValue | null>(null);

function getInitialLanguage(): AppLanguage {
  const locale = getLocales()[0];
  return resolveSupportedLanguage(locale?.languageCode ?? null);
}

type Preferences = Required<StoredPreferences>;

export function PreferencesProvider({ children }: PropsWithChildren) {
  const [preferences, setPreferences] = useState<Preferences>(() => ({
    language: getInitialLanguage(),
    countWorkingSetsOnly: DEFAULT_COUNT_WORKING_SETS_ONLY,
  }));
  const [isHydrated, setIsHydrated] = useState(false);
  const latest = useRef(preferences);
  const hydration = useRef<Promise<void> | null>(null);
  const writes = useRef(Promise.resolve());

  const hydrate = useCallback(() => {
    hydration.current ??= (async () => {
      try {
        const raw = await AsyncStorage.getItem(PREFERENCES_STORAGE_KEY);
        if (!raw) {
          return;
        }
        const stored = JSON.parse(raw) as StoredPreferences | null;
        const storedLanguage = stored?.language;
        const storedSetCount = stored?.countWorkingSetsOnly;
        latest.current = {
          language: isSupportedLanguage(storedLanguage) ? storedLanguage : latest.current.language,
          countWorkingSetsOnly: typeof storedSetCount === 'boolean' ? storedSetCount : latest.current.countWorkingSetsOnly,
        };
        if (isSupportedLanguage(storedLanguage)) {
          await i18n.changeLanguage(storedLanguage);
        }
      } catch (error) {
        console.warn('Unable to load preferences:', error);
      }
    })();
    return hydration.current;
  }, []);

  useEffect(() => {
    let active = true;
    void hydrate().then(() => {
      if (active) {
        setPreferences(latest.current);
        setIsHydrated(true);
      }
    });
    return () => { active = false; };
  }, [hydrate]);

  const updatePreferences = useCallback(async (patch: StoredPreferences) => {
    await hydrate();
    const next = { ...latest.current, ...patch };
    latest.current = next;
    setPreferences(next);

    const write = writes.current.then(async () => {
      try {
        if (patch.language !== undefined) {
          await i18n.changeLanguage(patch.language);
        }
      } finally {
        await AsyncStorage.setItem(PREFERENCES_STORAGE_KEY, JSON.stringify(next));
      }
    });
    writes.current = write.catch(() => {});
    await write;
  }, [hydrate]);

  const setLanguage = useCallback((language: AppLanguage) => updatePreferences({ language }), [updatePreferences]);
  const setCountWorkingSetsOnly = useCallback((countWorkingSetsOnly: boolean) =>
    updatePreferences({ countWorkingSetsOnly }), [updatePreferences]);
  const { language, countWorkingSetsOnly } = preferences;

  const contextValue = useMemo<PreferencesContextValue>(() => ({
    language,
    countWorkingSetsOnly,
    isHydrated,
    setLanguage,
    setCountWorkingSetsOnly,
  }), [countWorkingSetsOnly, isHydrated, language, setCountWorkingSetsOnly, setLanguage]);

  return <PreferencesContext.Provider value={contextValue}>{children}</PreferencesContext.Provider>;
}

export function usePreferences() {
  const context = useContext(PreferencesContext);

  if (!context) {
    throw new Error('usePreferences must be used inside a PreferencesProvider.');
  }

  return context;
}
