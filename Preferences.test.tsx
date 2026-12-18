import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Sentry from '@sentry/react-native';
import {renderHook} from '@testing-library/react-hooks';
import {waitFor} from '@testing-library/react-native';

import {PREFERENCES_KEY, PREFERENCES_USER_ID_MARKER_KEY} from 'data/asyncStorageKeys';
import {Preferences, PreferencesProvider, resetPreferencesForTests, usePreferences} from 'Preferences';

// Mock out AsyncStorage for tests
// eslint-disable-next-line @typescript-eslint/no-unsafe-return, @typescript-eslint/no-require-imports
jest.mock('@react-native-async-storage/async-storage', () => require('@react-native-async-storage/async-storage/jest/async-storage-mock'));
jest.mock('@sentry/react-native', () => ({captureException: jest.fn(), captureMessage: jest.fn()}));

describe('Preferences', () => {
  beforeEach(() => {
    // Suppress console.error while running the test - mocking out hooks produces noise around misuse of act()
    jest.spyOn(console, 'error').mockImplementation(() => jest.fn());
  });

  it('makes default preferences available immediately', () => {
    const {result} = renderHook(() => usePreferences());
    expect(result.current.preferences.center).toEqual('NWAC');
  });

  it('updates after preferences are loaded', async () => {
    await AsyncStorage.setItem(PREFERENCES_KEY, JSON.stringify({center: 'BAC', hasSeenCenterPicker: true}));
    const {result} = renderHook(() => usePreferences(), {wrapper: PreferencesProvider});
    expect(result.current.preferences.center).toEqual('NWAC');

    await waitFor(() => {
      expect(result.current.preferences.center).toEqual('BAC');
    });
  });

  it('never overwrites stored preferences before they have loaded', async () => {
    const storedPreferences = {center: 'BAC', hasSeenCenterPicker: true, hasSeenFRE: true, mixpanelUserId: '00000000-0000-0000-0000-000000000000'};
    await AsyncStorage.setItem(PREFERENCES_KEY, JSON.stringify(storedPreferences));
    jest.mocked(AsyncStorage.setItem).mockClear();

    renderHook(() => usePreferences(), {wrapper: PreferencesProvider});
    await waitFor(() => {
      expect(AsyncStorage.setItem).toHaveBeenCalledWith(PREFERENCES_KEY, expect.any(String));
    });

    const writtenPreferences = jest
      .mocked(AsyncStorage.setItem)
      .mock.calls.filter(([key]) => key === PREFERENCES_KEY)
      .map(([, value]) => JSON.parse(value) as Preferences);
    writtenPreferences.forEach(written => expect(written).toMatchObject(storedPreferences));
  });

  it('falls back to defaults if preferences cannot be parsed', async () => {
    // Trash the stored preferences
    await AsyncStorage.setItem(PREFERENCES_KEY, JSON.stringify({foo: 'bar'}));
    jest.mocked(AsyncStorage.setItem).mockClear();

    // Render the hook to load the preferences
    const {result} = renderHook(() => usePreferences(), {wrapper: PreferencesProvider});
    // We see NWAC as expected, since the preferences could not be parsed
    expect(result.current.preferences.center).toEqual('NWAC');
    // We also should see that the preferences have been reset in storage
    await waitFor(() => {
      expect(AsyncStorage.setItem).toHaveBeenCalledWith(PREFERENCES_KEY, expect.stringContaining('"center":"NWAC"'));
    });
  });

  it('keeps stored preferences intact if they cannot be read', async () => {
    const storedPreferences = JSON.stringify({center: 'BAC', hasSeenCenterPicker: true, mixpanelUserId: '00000000-0000-0000-0000-000000000000'});
    await AsyncStorage.setItem(PREFERENCES_KEY, storedPreferences);
    jest.mocked(AsyncStorage.getItem).mockRejectedValueOnce(new Error('Failed to read storage file.'));
    jest.mocked(AsyncStorage.setItem).mockClear();
    jest.mocked(AsyncStorage.removeItem).mockClear();

    const {result} = renderHook(() => usePreferences(), {wrapper: PreferencesProvider});
    await waitFor(() => {
      expect(result.current.preferencesLoaded).toBe(true);
    });
    expect(result.current.preferences.center).toEqual('NWAC');
    expect(result.current.preferences.mixpanelUserId).toMatch(/^[0-9a-f]{8}-([0-9a-f]{4}-){3}[0-9a-f]{12}$/);

    result.current.setPreferences({center: 'SNFAC'});
    await waitFor(() => {
      expect(result.current.preferences.center).toEqual('SNFAC');
    });

    expect(AsyncStorage.setItem).not.toHaveBeenCalled();
    expect(AsyncStorage.removeItem).not.toHaveBeenCalled();
    expect(await AsyncStorage.getItem(PREFERENCES_KEY)).toEqual(storedPreferences);
  });

  describe('reset detection', () => {
    beforeEach(() => {
      jest.mocked(Sentry.captureMessage).mockClear();
    });

    const userId = '00000000-0000-0000-0000-000000000000';

    it('marks the user id once preferences are loaded', async () => {
      await AsyncStorage.setItem(PREFERENCES_KEY, JSON.stringify({center: 'BAC', mixpanelUserId: userId}));
      renderHook(() => usePreferences(), {wrapper: PreferencesProvider});

      await waitFor(async () => {
        expect(await AsyncStorage.getItem(PREFERENCES_USER_ID_MARKER_KEY)).toEqual(userId);
      });
    });

    it('reports a reset caused by defaults being written before load', async () => {
      await AsyncStorage.setItem(PREFERENCES_USER_ID_MARKER_KEY, userId);
      await AsyncStorage.setItem(PREFERENCES_KEY, JSON.stringify({center: 'NWAC', hasSeenCenterPicker: false}));
      const {result} = renderHook(() => usePreferences(), {wrapper: PreferencesProvider});

      await waitFor(() => {
        expect(result.current.preferencesLoaded).toBe(true);
        expect(Sentry.captureMessage).toHaveBeenCalledWith(
          'Preferences reset detected',
          expect.objectContaining({tags: {preferences_reset_signature: 'defaults_written_before_load'}}),
        );
      });
    });

    it('reports a reset caused by the preferences key being missing', async () => {
      await AsyncStorage.setItem(PREFERENCES_USER_ID_MARKER_KEY, userId);
      await AsyncStorage.removeItem(PREFERENCES_KEY);
      const {result} = renderHook(() => usePreferences(), {wrapper: PreferencesProvider});

      await waitFor(() => {
        expect(result.current.preferencesLoaded).toBe(true);
        expect(Sentry.captureMessage).toHaveBeenCalledWith('Preferences reset detected', expect.objectContaining({tags: {preferences_reset_signature: 'key_missing'}}));
      });
    });

    it('does not report a reset when the stored user id matches the marker', async () => {
      await AsyncStorage.setItem(PREFERENCES_USER_ID_MARKER_KEY, userId);
      await AsyncStorage.setItem(PREFERENCES_KEY, JSON.stringify({center: 'BAC', mixpanelUserId: userId}));
      const {result} = renderHook(() => usePreferences(), {wrapper: PreferencesProvider});

      await waitFor(async () => {
        expect(result.current.preferencesLoaded).toBe(true);
        expect(await AsyncStorage.getItem(PREFERENCES_USER_ID_MARKER_KEY)).toEqual(userId);
      });
      expect(Sentry.captureMessage).not.toHaveBeenCalled();
    });

    it('does not report a reset on first launch', async () => {
      await AsyncStorage.removeItem(PREFERENCES_KEY);
      const {result} = renderHook(() => usePreferences(), {wrapper: PreferencesProvider});

      await waitFor(async () => {
        expect(result.current.preferencesLoaded).toBe(true);
        expect(await AsyncStorage.getItem(PREFERENCES_USER_ID_MARKER_KEY)).toEqual(result.current.preferences.mixpanelUserId);
      });
      expect(Sentry.captureMessage).not.toHaveBeenCalled();
    });
  });

  describe('mixpanelUserId', () => {
    it('is not set when first loading', () => {
      const {result} = renderHook(() => usePreferences());
      expect(result.current.preferences.mixpanelUserId).toBeUndefined();
    });

    it('updates to a default value after loading', async () => {
      await AsyncStorage.setItem(PREFERENCES_KEY, JSON.stringify({center: 'BAC', hasSeenCenterPicker: true}));
      const {result} = renderHook(() => usePreferences(), {wrapper: PreferencesProvider});
      expect(result.current.preferences.mixpanelUserId).toBeUndefined();

      await waitFor(() => {
        expect(result.current.preferences.mixpanelUserId).toMatch(/^[0-9a-f]{8}-([0-9a-f]{4}-){3}[0-9a-f]{12}$/);
      });
    });

    it('does not overwrite a previously saved id', async () => {
      await AsyncStorage.setItem(PREFERENCES_KEY, JSON.stringify({center: 'BAC', hasSeenCenterPicker: true, mixpanelUserId: '00000000-0000-0000-0000-000000000000'}));
      const {result} = renderHook(() => usePreferences(), {wrapper: PreferencesProvider});
      expect(result.current.preferences.mixpanelUserId).toBeUndefined();

      await waitFor(() => {
        expect(result.current.preferences.mixpanelUserId).toEqual('00000000-0000-0000-0000-000000000000');
      });
    });

    it('is preserved when clearPreferences is called', async () => {
      const userId = 'CE998943-7231-42C4-A22F-24845B2CF567';
      await AsyncStorage.setItem(PREFERENCES_KEY, JSON.stringify({center: 'BAC', hasSeenCenterPicker: true, mixpanelUserId: userId}));

      // Render the hook to load the preferences. First we'll see the default value, then the saved value
      const {result} = renderHook(() => usePreferences(), {wrapper: PreferencesProvider});
      expect(result.current.preferences.mixpanelUserId).toBeUndefined();

      await waitFor(() => {
        expect(result.current.preferences.center).toEqual('BAC');
        expect(result.current.preferences.mixpanelUserId).toEqual(userId);
      });

      // Now clear the preferences. This is not async - we clear them in memory immediately, and lazily persist the change.
      result.current.clearPreferences();

      // After clearing, the center is reset to the default, but the userId is preserved
      await waitFor(() => {
        expect(result.current.preferences.center).toEqual('NWAC');
        expect(result.current.preferences.mixpanelUserId).toEqual(userId);
      });
    });

    it('is lost when preferences are damaged', async () => {
      const userId = 'CE998943-7231-42C4-A22F-24845B2CF567';
      await AsyncStorage.setItem(PREFERENCES_KEY, JSON.stringify({mixpanelUserId: userId, center: 'this is not a valid center'}));

      // Render the hook to load the preferences. First we'll see the default value, then the saved value
      const {result} = renderHook(() => usePreferences(), {wrapper: PreferencesProvider});
      expect(result.current.preferences.mixpanelUserId).toBeUndefined();
      // The center is invalid, so preferences parsing will fail. The previous user id is lost, and we get a different UUID in its place.
      await waitFor(() => {
        expect(result.current.preferences.mixpanelUserId).toMatch(/^[0-9a-f]{8}-([0-9a-f]{4}-){3}[0-9a-f]{12}$/);
        expect(result.current.preferences.mixpanelUserId).not.toEqual(userId);
      });
    });

    it('does overwrite an invalid id', async () => {
      await AsyncStorage.setItem(PREFERENCES_KEY, JSON.stringify({center: 'BAC', hasSeenCenterPicker: true, mixpanelUserId: 'not a uuid'}));
      const {result} = renderHook(() => usePreferences(), {wrapper: PreferencesProvider});
      expect(result.current.preferences.mixpanelUserId).toBeUndefined();

      await waitFor(() => {
        expect(result.current.preferences.mixpanelUserId).toMatch(/^[0-9a-f]{8}-([0-9a-f]{4}-){3}[0-9a-f]{12}$/);
      });
    });
  });

  afterEach(async () => {
    await resetPreferencesForTests();
    jest.restoreAllMocks();
  });
});
