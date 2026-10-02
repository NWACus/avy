import {AppState, AppStateStatus, Platform} from 'react-native';
import BackgroundService from 'react-native-background-actions';

import {ObservationUploader, getUploader} from 'components/observations/uploader/ObservationsUploader';
import {whenCompletionNotificationsSettled} from 'components/observations/uploader/completionNotifications';
import {logger} from 'logger';

type ServiceState = 'idle' | 'starting' | 'running';

const ANDROID_DRAIN_DEADLINE_MS = 60 * 60 * 1000;
const ANDROID_MAX_OFFLINE_MS = 10 * 60 * 1000;
const IOS_BACKGROUND_WINDOW_MS = 25_000;
const IOS_CHECK_INTERVAL_MS = 500;
const START_WATCHDOG_MS = 10_000;

const SERVICE_OPTIONS = {
  taskName: 'ObservationUpload',
  taskTitle: 'Uploading observation…',
  taskDesc: 'Your observation will be submitted when a connection is available',
  taskIcon: {name: 'ic_stat_upload', type: 'drawable'},
  foregroundServiceType: ['dataSync' as const],
};

let state: ServiceState = 'idle';
let generation = 0;
let activeDrain: Promise<void> | null = null;
let backgroundedAt: number | null = null;
let expired = false;
let expirationSubscribed = false;

const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

const drainAndroid = async (uploader: ObservationUploader) => {
  await uploader.drainQueue({deadlineMs: ANDROID_DRAIN_DEADLINE_MS, maxOfflineMs: ANDROID_MAX_OFFLINE_MS});
  await whenCompletionNotificationsSettled();
};

const drainIos = async (uploader: ObservationUploader) => {
  uploader.setHandOffWindowActive(true);
  try {
    while (!expired && uploader.hasPendingWork() && !uploader.isHandedOff()) {
      if (backgroundedAt != null && Date.now() - backgroundedAt >= IOS_BACKGROUND_WINDOW_MS) {
        return;
      }
      await sleep(IOS_CHECK_INTERVAL_MS);
    }
  } finally {
    uploader.setHandOffWindowActive(false);
  }
  await whenCompletionNotificationsSettled();
};

const shouldStart = (uploader: ObservationUploader): boolean => {
  if (state !== 'idle' || !uploader.isBackgroundUploadsEnabled() || !uploader.hasPendingWork()) {
    return false;
  }
  if (Platform.OS === 'android') {
    return AppState.currentState === 'active';
  }
  return !uploader.isHandedOff();
};

export const startUploadService = async (uploader: ObservationUploader): Promise<void> => {
  if (!shouldStart(uploader)) {
    return;
  }
  if (!expirationSubscribed) {
    expirationSubscribed = true;
    BackgroundService.on('expiration', () => {
      logger.info('observation upload background time expired');
      expired = true;
    });
  }

  const runGeneration = ++generation;
  state = 'starting';
  expired = false;
  try {
    // The task must never reject or call stop(): the library stops the service when the task resolves
    await BackgroundService.start(async () => {
      if (runGeneration === generation) {
        state = 'running';
      }
      try {
        activeDrain ??= (Platform.OS === 'android' ? drainAndroid(uploader) : drainIos(uploader)).finally(() => {
          activeDrain = null;
        });
        await activeDrain;
      } catch (error) {
        logger.error({error}, 'observation upload service drain failed');
      } finally {
        if (runGeneration === generation) {
          state = 'idle';
        }
      }
    }, SERVICE_OPTIONS);
    setTimeout(() => {
      if (runGeneration === generation && state === 'starting') {
        logger.warn('observation upload service did not start its task, resetting');
        state = 'idle';
      }
    }, START_WATCHDOG_MS);
  } catch (error) {
    logger.warn({error}, 'failed to start the observation upload service');
    if (runGeneration === generation) {
      state = 'idle';
    }
  }
};

export const setUpUploadService = (uploader: ObservationUploader = getUploader()) => {
  const maybeStart = () => {
    startUploadService(uploader).catch((error: unknown) => logger.error({error}, 'error starting the observation upload service'));
  };
  AppState.addEventListener('change', (status: AppStateStatus) => {
    if (status === 'background') {
      backgroundedAt = Date.now();
    } else if (status === 'active') {
      backgroundedAt = null;
    }
    if (Platform.OS === 'android' ? status === 'active' : status !== 'active') {
      maybeStart();
    }
  });
  uploader
    .initialize()
    .then(() => {
      uploader.subscribeToStateUpdates(maybeStart);
      maybeStart();
    })
    .catch((error: unknown) => logger.error({error}, 'failed to set up the observation upload service'));
};
