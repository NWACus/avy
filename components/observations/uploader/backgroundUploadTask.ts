import * as BackgroundTask from 'expo-background-task';
import * as TaskManager from 'expo-task-manager';
import {Platform} from 'react-native';

import {ObservationUploader, getUploader} from 'components/observations/uploader/ObservationsUploader';
import {whenCompletionNotificationsSettled} from 'components/observations/uploader/completionNotifications';
import {logger} from 'logger';
import {runBackgroundTaskRegistration} from 'utils/backgroundTasks';

export const OBSERVATION_UPLOAD_TASK = 'observation-upload';
const MINIMUM_INTERVAL_MINUTES = 15;
const IOS_DRAIN_DEADLINE_MS = 25_000;

let taskRunning = false;

const syncRegistration = (uploader: ObservationUploader) => {
  const shouldBeRegistered = uploader.isBackgroundUploadsEnabled() && uploader.hasPendingWork();
  // Unregistering a task while it runs means iOS is never told that it finished
  if (taskRunning && !shouldBeRegistered) {
    return;
  }
  void runBackgroundTaskRegistration(async () => {
    const registered = await TaskManager.isTaskRegisteredAsync(OBSERVATION_UPLOAD_TASK);
    if (shouldBeRegistered && !registered) {
      logger.info('registering observation upload background task');
      await BackgroundTask.registerTaskAsync(OBSERVATION_UPLOAD_TASK, {minimumInterval: MINIMUM_INTERVAL_MINUTES});
    } else if (!shouldBeRegistered && registered) {
      logger.info('unregistering observation upload background task');
      await BackgroundTask.unregisterTaskAsync(OBSERVATION_UPLOAD_TASK);
    }
  });
};

export const runObservationUploadTask = async (uploader: ObservationUploader): Promise<BackgroundTask.BackgroundTaskResult> => {
  taskRunning = true;
  try {
    await uploader.initialize();
    logger.info({platform: Platform.OS}, 'running observation upload background task');
    if (Platform.OS === 'android') {
      await uploader.drainOnce();
    } else {
      await uploader.drainQueue({deadlineMs: IOS_DRAIN_DEADLINE_MS, untilHandedOff: true});
    }
    await whenCompletionNotificationsSettled();
    return BackgroundTask.BackgroundTaskResult.Success;
  } catch (error) {
    logger.error({error}, 'observation upload background task failed');
    return BackgroundTask.BackgroundTaskResult.Failed;
  } finally {
    taskRunning = false;
    syncRegistration(uploader);
  }
};

export const setUpObservationUploadTask = (uploader: ObservationUploader = getUploader()) => {
  TaskManager.defineTask(OBSERVATION_UPLOAD_TASK, () => runObservationUploadTask(uploader));
  uploader
    .initialize()
    .then(() => {
      syncRegistration(uploader);
      uploader.subscribeToStateUpdates(() => syncRegistration(uploader));
    })
    .catch((error: unknown) => logger.error({error}, 'failed to set up observation upload background task'));
};
