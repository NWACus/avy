import * as BackgroundTask from 'expo-background-task';
import * as TaskManager from 'expo-task-manager';
import {AppState} from 'react-native';

import {logger} from 'logger';

let registrationQueue: Promise<void> = Promise.resolve();

export const runBackgroundTaskRegistration = (operation: () => Promise<void>): Promise<void> => {
  registrationQueue = registrationQueue.then(operation).catch((error: unknown) => logger.error({error}, 'background task registration failed'));
  return registrationQueue;
};

export const registerBackgroundTask = (taskName: string, minimumIntervalMinutes: number): Promise<void> =>
  runBackgroundTaskRegistration(async () => {
    if (AppState.currentState === 'active') {
      const options = await TaskManager.getTaskOptionsAsync<{minimumInterval?: number} | null>(taskName);
      if (options && options.minimumInterval !== minimumIntervalMinutes) {
        logger.info({taskName, from: options.minimumInterval, to: minimumIntervalMinutes}, 're-registering background task with a new interval');
        await BackgroundTask.unregisterTaskAsync(taskName);
      }
    }
    await BackgroundTask.registerTaskAsync(taskName, {minimumInterval: minimumIntervalMinutes});
  });
