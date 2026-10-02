import type {ObservationUploader} from 'components/observations/uploader/ObservationsUploader';

type MockBackgroundService = {start: jest.Mock; on: jest.Mock<unknown, [string, () => void]>};
type UploadServiceModule = typeof import('components/observations/uploader/uploadService');
type ReactNativeModule = typeof import('react-native');
type ServiceTask = () => Promise<void>;

const realSetImmediate = jest.requireActual<{setImmediate: (callback: () => void) => void}>('timers').setImmediate;
const flushPromises = () => new Promise<void>(resolve => realSetImmediate(resolve));

const fakeUploader = ({hasPendingWork = true, enabled = true, handedOff = false} = {}) => {
  const uploader = {
    initialize: jest.fn(() => Promise.resolve()),
    drainQueue: jest.fn(() => Promise.resolve('idle')),
    hasPendingWork: jest.fn(() => hasPendingWork),
    isBackgroundUploadsEnabled: jest.fn(() => enabled),
    isHandedOff: jest.fn(() => handedOff),
    setHandOffWindowActive: jest.fn(),
    subscribeToStateUpdates: jest.fn(),
  };
  return {uploader, typed: uploader as unknown as ObservationUploader};
};

describe('upload service', () => {
  let service: UploadServiceModule;
  let reactNative: ReactNativeModule;
  let start: MockBackgroundService['start'];
  let on: MockBackgroundService['on'];
  let capturedTask: ServiceTask | undefined;

  const setPlatform = (os: 'ios' | 'android') => Object.defineProperty(reactNative.Platform, 'OS', {value: os, configurable: true});
  const setAppState = (appState: string) => Object.defineProperty(reactNative.AppState, 'currentState', {value: appState, configurable: true, writable: true});

  beforeEach(() => {
    jest.useFakeTimers();
    jest.isolateModules(() => {
      /* eslint-disable @typescript-eslint/no-require-imports */
      reactNative = require('react-native') as ReactNativeModule;
      ({start, on} = (require('react-native-background-actions') as {default: MockBackgroundService}).default);
      service = require('components/observations/uploader/uploadService') as UploadServiceModule;
      /* eslint-enable @typescript-eslint/no-require-imports */
    });
    capturedTask = undefined;
    start.mockImplementation((task: ServiceTask) => {
      capturedTask = task;
      return Promise.resolve();
    });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  describe('on Android', () => {
    beforeEach(() => {
      setPlatform('android');
      setAppState('active');
    });

    it('starts a dataSync foreground service that drains the queue', async () => {
      const {uploader, typed} = fakeUploader();

      await service.startUploadService(typed);
      await capturedTask?.();

      expect(start).toHaveBeenCalledWith(
        expect.any(Function),
        expect.objectContaining({foregroundServiceType: ['dataSync'], taskIcon: {name: 'ic_stat_upload', type: 'drawable'}}),
      );
      expect(uploader.drainQueue).toHaveBeenCalledWith({deadlineMs: 60 * 60 * 1000, maxOfflineMs: 10 * 60 * 1000});
    });

    it('never starts from the background', async () => {
      setAppState('background');
      const {typed} = fakeUploader();

      await service.startUploadService(typed);

      expect(start).not.toHaveBeenCalled();
    });

    it('does not start without pending work or when background uploads are disabled', async () => {
      await service.startUploadService(fakeUploader({hasPendingWork: false}).typed);
      await service.startUploadService(fakeUploader({enabled: false}).typed);

      expect(start).not.toHaveBeenCalled();
    });

    it('does not start a second service while one is running', async () => {
      const {typed} = fakeUploader();

      await service.startUploadService(typed);
      await service.startUploadService(typed);

      expect(start).toHaveBeenCalledTimes(1);
    });

    it('resolves the service task even when the drain fails', async () => {
      const {uploader, typed} = fakeUploader();
      uploader.drainQueue.mockRejectedValue(new Error('boom'));

      await service.startUploadService(typed);

      await expect(capturedTask?.()).resolves.toBeUndefined();
    });

    it('can start again after the previous run finishes', async () => {
      const {typed} = fakeUploader();

      await service.startUploadService(typed);
      await capturedTask?.();
      await service.startUploadService(typed);

      expect(start).toHaveBeenCalledTimes(2);
    });

    it('recovers when the service never runs its task and shares one drain with a late task', async () => {
      const {uploader, typed} = fakeUploader();
      let finishDrain: () => void = () => undefined;
      uploader.drainQueue.mockReturnValue(
        new Promise(resolve => {
          finishDrain = () => resolve('idle');
        }),
      );

      await service.startUploadService(typed);
      const lateTask = capturedTask;
      jest.advanceTimersByTime(10_000);
      await service.startUploadService(typed);
      const secondTask = capturedTask;
      expect(start).toHaveBeenCalledTimes(2);

      const runs = [lateTask, secondTask].map(task => task?.() ?? Promise.resolve());
      finishDrain();
      await Promise.all(runs);

      expect(uploader.drainQueue).toHaveBeenCalledTimes(1);
    });
  });

  describe('on iOS', () => {
    beforeEach(() => {
      setPlatform('ios');
      setAppState('active');
    });

    it('holds the hand-off window open until every upload is handed to iOS', async () => {
      const {uploader, typed} = fakeUploader();

      await service.startUploadService(typed);
      const run = capturedTask?.();
      await flushPromises();
      expect(uploader.setHandOffWindowActive).toHaveBeenCalledWith(true);

      uploader.isHandedOff.mockReturnValue(true);
      jest.advanceTimersByTime(500);
      await run;

      expect(uploader.setHandOffWindowActive).toHaveBeenLastCalledWith(false);
    });

    it('does not start when everything is already handed off', async () => {
      await service.startUploadService(fakeUploader({handedOff: true}).typed);

      expect(start).not.toHaveBeenCalled();
    });

    it('stops 25 seconds after the app is backgrounded', async () => {
      const {typed} = fakeUploader();
      service.setUpUploadService(typed);
      await flushPromises();

      const {addEventListener} = reactNative.AppState as unknown as {addEventListener: jest.Mock<unknown, [string, (status: string) => void]>};
      const listener = addEventListener.mock.calls.at(-1)?.[1] ?? (() => undefined);
      setAppState('background');
      listener('background');
      await flushPromises();
      const run = capturedTask?.();
      await flushPromises();

      for (let elapsed = 0; elapsed <= 25_000; elapsed += 500) {
        jest.advanceTimersByTime(500);
        await flushPromises();
      }

      await expect(run).resolves.toBeUndefined();
    });

    it('stops when iOS reports that background time expired', async () => {
      const {typed} = fakeUploader();

      await service.startUploadService(typed);
      const run = capturedTask?.();
      await flushPromises();
      const onExpiration = on.mock.calls.find(([event]) => event === 'expiration')?.[1] ?? (() => undefined);
      onExpiration();
      jest.advanceTimersByTime(500);

      await expect(run).resolves.toBeUndefined();
    });
  });
});
