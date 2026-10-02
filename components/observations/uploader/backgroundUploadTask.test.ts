jest.mock('expo-task-manager', () => ({defineTask: jest.fn(), isTaskRegisteredAsync: jest.fn()}));
jest.mock('expo-background-task', () => ({
  BackgroundTaskResult: {Success: 1, Failed: 2},
  registerTaskAsync: jest.fn(() => Promise.resolve()),
  unregisterTaskAsync: jest.fn(() => Promise.resolve()),
}));
jest.mock('components/observations/uploader/completionNotifications', () => ({whenCompletionNotificationsSettled: jest.fn(() => Promise.resolve())}));

import * as BackgroundTask from 'expo-background-task';
import * as TaskManager from 'expo-task-manager';
import {Platform} from 'react-native';

import {ObservationUploader} from 'components/observations/uploader/ObservationsUploader';
import {OBSERVATION_UPLOAD_TASK, runObservationUploadTask, setUpObservationUploadTask} from 'components/observations/uploader/backgroundUploadTask';
import {whenCompletionNotificationsSettled} from 'components/observations/uploader/completionNotifications';
import {runBackgroundTaskRegistration} from 'utils/backgroundTasks';

const defineTask = TaskManager.defineTask as jest.Mock;
const isTaskRegisteredAsync = TaskManager.isTaskRegisteredAsync as jest.Mock;
const registerTaskAsync = BackgroundTask.registerTaskAsync as jest.Mock;
const unregisterTaskAsync = BackgroundTask.unregisterTaskAsync as jest.Mock;
const notificationsSettled = whenCompletionNotificationsSettled as jest.Mock;

const fakeUploader = ({hasPendingWork = true, enabled = true} = {}) => {
  let stateSubscriber: (() => void) | undefined;
  const uploader = {
    initialize: jest.fn(() => Promise.resolve()),
    drainOnce: jest.fn(() => Promise.resolve()),
    drainQueue: jest.fn(() => Promise.resolve('idle')),
    hasPendingWork: jest.fn(() => hasPendingWork),
    isBackgroundUploadsEnabled: jest.fn(() => enabled),
    subscribeToStateUpdates: jest.fn((subscriber: () => void) => {
      stateSubscriber = subscriber;
    }),
  };
  return {uploader, typed: uploader as unknown as ObservationUploader, emitStateUpdate: () => stateSubscriber?.()};
};

const settleRegistrations = async () => {
  await new Promise(resolve => setImmediate(resolve));
  await runBackgroundTaskRegistration(() => Promise.resolve());
};

describe('observation upload background task', () => {
  afterEach(() => {
    jest.clearAllMocks();
    jest.restoreAllMocks();
  });

  it('defines the task and registers it when there is pending work', async () => {
    isTaskRegisteredAsync.mockResolvedValue(false);
    const {typed} = fakeUploader();

    setUpObservationUploadTask(typed);
    await settleRegistrations();

    expect(defineTask).toHaveBeenCalledWith(OBSERVATION_UPLOAD_TASK, expect.any(Function));
    expect(registerTaskAsync).toHaveBeenCalledWith(OBSERVATION_UPLOAD_TASK, {minimumInterval: 15});
  });

  it('unregisters the task once the queue is idle', async () => {
    isTaskRegisteredAsync.mockResolvedValue(true);
    const {uploader, typed, emitStateUpdate} = fakeUploader();

    setUpObservationUploadTask(typed);
    await settleRegistrations();
    uploader.hasPendingWork.mockReturnValue(false);
    emitStateUpdate();
    await settleRegistrations();

    expect(unregisterTaskAsync).toHaveBeenCalledWith(OBSERVATION_UPLOAD_TASK);
  });

  it('does not register the task when background uploads are disabled', async () => {
    isTaskRegisteredAsync.mockResolvedValue(false);
    const {typed} = fakeUploader({enabled: false});

    setUpObservationUploadTask(typed);
    await settleRegistrations();

    expect(registerTaskAsync).not.toHaveBeenCalled();
  });

  it('waits until the task finishes before unregistering it', async () => {
    isTaskRegisteredAsync.mockResolvedValue(true);
    let finishDrain: () => void = () => undefined;
    const {uploader, typed} = fakeUploader();
    uploader.drainQueue.mockReturnValue(
      new Promise(resolve => {
        finishDrain = () => resolve('idle');
      }),
    );
    uploader.subscribeToStateUpdates.mockImplementation(() => undefined);

    const run = runObservationUploadTask(typed);
    await settleRegistrations();
    uploader.hasPendingWork.mockReturnValue(false);
    setUpObservationUploadTask(typed);
    await settleRegistrations();
    expect(unregisterTaskAsync).not.toHaveBeenCalled();

    finishDrain();
    await run;
    await settleRegistrations();
    expect(unregisterTaskAsync).toHaveBeenCalledWith(OBSERVATION_UPLOAD_TASK);
  });

  it('drains until uploads are handed off to iOS', async () => {
    jest.replaceProperty(Platform, 'OS', 'ios');
    const {uploader, typed} = fakeUploader();

    await expect(runObservationUploadTask(typed)).resolves.toBe(BackgroundTask.BackgroundTaskResult.Success);

    expect(uploader.drainQueue).toHaveBeenCalledWith({deadlineMs: 25_000, untilHandedOff: true});
    expect(uploader.drainOnce).not.toHaveBeenCalled();
  });

  it('drains once without timers on Android', async () => {
    jest.replaceProperty(Platform, 'OS', 'android');
    const {uploader, typed} = fakeUploader();

    await expect(runObservationUploadTask(typed)).resolves.toBe(BackgroundTask.BackgroundTaskResult.Success);

    expect(uploader.drainOnce).toHaveBeenCalledTimes(1);
    expect(uploader.drainQueue).not.toHaveBeenCalled();
  });

  it('waits for completion notifications to be posted before finishing', async () => {
    jest.replaceProperty(Platform, 'OS', 'ios');
    let settle: () => void = () => undefined;
    notificationsSettled.mockReturnValueOnce(
      new Promise<void>(resolve => {
        settle = resolve;
      }),
    );
    const {typed} = fakeUploader();
    let finished = false;

    const run = runObservationUploadTask(typed).then(result => {
      finished = true;
      return result;
    });
    await settleRegistrations();
    expect(finished).toBe(false);

    settle();
    await expect(run).resolves.toBe(BackgroundTask.BackgroundTaskResult.Success);
  });

  it('reports a failed run', async () => {
    const {uploader, typed} = fakeUploader();
    uploader.drainQueue.mockRejectedValue(new Error('boom'));

    await expect(runObservationUploadTask(typed)).resolves.toBe(BackgroundTask.BackgroundTaskResult.Failed);
  });
});
