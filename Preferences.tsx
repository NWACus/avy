// Create an object that uses AsyncStorage to persist user preferences
// and provide a hook to update them.

import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Sentry from '@sentry/react-native';
import {merge} from 'lodash';
import React, {createContext, ReactNode, useCallback, useContext, useEffect, useState} from 'react';
import uuid from 'react-native-uuid';
import {useAsyncEffect} from 'use-async-effect';
import {z} from 'zod';

import {PREFERENCES_KEY, PREFERENCES_USER_ID_MARKER_KEY} from 'data/asyncStorageKeys';
import {avalancheCenterIDSchema} from 'types/nationalAvalancheCenter';

const preferencesSchema = z.object({
  center: avalancheCenterIDSchema.default('NWAC'),
  hasSeenCenterPicker: z.boolean().default(false),
  hasSeenFRE: z.boolean().default(false),
  hasSeenCBACForecastFirstRun: z.boolean().default(false),
  developerMenuCollapsed: z.boolean().default(true),
  installReferrerReported: z.boolean().default(false),
  mixpanelUserId: z.string().uuid().optional(),
});

export type Preferences = z.infer<typeof preferencesSchema>;

const defaultPreferences = preferencesSchema.parse({});

interface PreferencesContextType {
  preferences: Preferences;
  preferencesLoaded: boolean;
  setPreferences: (preferences: Partial<Preferences>) => void;
  clearPreferences: () => void;
}

const PreferencesContext = createContext<PreferencesContextType>({
  preferences: defaultPreferences,
  preferencesLoaded: false,
  setPreferences: () => undefined,
  clearPreferences: () => undefined,
});

interface PreferencesProviderProps {
  children?: ReactNode;
}

interface StoredPreferencesLoadResult {
  storedPreferences: Partial<Preferences>;
  rawStoredPreferences: string | null;
  parseFailed: boolean;
}

const preferencesResetSignature = ({storedPreferences, rawStoredPreferences, parseFailed}: StoredPreferencesLoadResult): string => {
  if (parseFailed) {
    return 'parse_failed';
  }
  if (rawStoredPreferences === null) {
    return 'key_missing';
  }
  if (storedPreferences.mixpanelUserId === undefined) {
    return 'defaults_written_before_load';
  }
  return 'other';
};

const reportPreferencesResetIfUserIdChanged = async (loadResult: StoredPreferencesLoadResult) => {
  let markedUserId: string | null;
  try {
    markedUserId = await AsyncStorage.getItem(PREFERENCES_USER_ID_MARKER_KEY);
  } catch {
    return;
  }
  if (markedUserId === null || markedUserId === loadResult.storedPreferences.mixpanelUserId) {
    return;
  }
  Sentry.captureMessage('Preferences reset detected', {
    level: 'warning',
    tags: {preferences_reset_signature: preferencesResetSignature(loadResult)},
    extra: {storedPreferences: loadResult.storedPreferences},
  });
};

export const PreferencesProvider: React.FC<PreferencesProviderProps> = ({children}) => {
  const [preferences, setPreferences] = useState<Preferences>(defaultPreferences);
  const [preferencesLoaded, setPreferencesLoaded] = useState(false);
  const [preferencesReadFailed, setPreferencesReadFailed] = useState(false);

  useAsyncEffect(async () => {
    let rawStoredPreferences: string | null;
    try {
      rawStoredPreferences = await AsyncStorage.getItem(PREFERENCES_KEY);
    } catch (error) {
      Sentry.captureException(error);
      setPartialPreferences({mixpanelUserId: uuid.v4()});
      setPreferencesReadFailed(true);
      setPreferencesLoaded(true);
      return;
    }
    let storedPreferences: Partial<Preferences> = {};
    let parseFailed = false;
    try {
      storedPreferences = preferencesSchema.parse(JSON.parse(rawStoredPreferences ?? '{}'));
    } catch (error) {
      parseFailed = true;
      Sentry.captureException(error);
    }
    setPartialPreferences(
      merge(
        {},
        defaultPreferences,
        {
          // Generate a new UUID if one doesn't exist, but overwrite with stored prefs if that's set
          mixpanelUserId: uuid.v4(),
        },
        storedPreferences,
      ),
    );
    setPreferencesLoaded(true);
    void reportPreferencesResetIfUserIdChanged({storedPreferences, rawStoredPreferences, parseFailed});
  }, []);

  useEffect(() => {
    if (preferencesLoaded && !preferencesReadFailed) {
      void AsyncStorage.setItem(PREFERENCES_KEY, JSON.stringify(preferences));
    }
  }, [preferencesLoaded, preferencesReadFailed, preferences]);

  useEffect(() => {
    if (preferencesLoaded && !preferencesReadFailed && preferences.mixpanelUserId) {
      void AsyncStorage.setItem(PREFERENCES_USER_ID_MARKER_KEY, preferences.mixpanelUserId);
    }
  }, [preferencesLoaded, preferencesReadFailed, preferences.mixpanelUserId]);

  const setPartialPreferences = useCallback(
    (newPreferences: Partial<Preferences>) => {
      setPreferences(current => merge({}, current, newPreferences));
    },
    [setPreferences],
  );

  const clearPreferences = useCallback(() => {
    // Clear everything _except_ the mixpanelUserId. It might not be set yet, but if it is we don't want to lose it.
    setPreferences({...defaultPreferences, mixpanelUserId: preferences.mixpanelUserId});
  }, [setPreferences, preferences.mixpanelUserId]);

  return <PreferencesContext.Provider value={{preferences, preferencesLoaded, setPreferences: setPartialPreferences, clearPreferences}}>{children}</PreferencesContext.Provider>;
};

export const usePreferences = () => useContext(PreferencesContext);

export const resetPreferencesForTests = async () => {
  await AsyncStorage.setItem(PREFERENCES_KEY, JSON.stringify(defaultPreferences));
  await AsyncStorage.removeItem(PREFERENCES_USER_ID_MARKER_KEY);
};
