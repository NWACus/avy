jest.mock('components/observations/uploader/uploadImage');
jest.mock('components/observations/uploader/uploadObservation');
jest.mock('components/observations/uploader/findExistingObservation', () => ({
  ...jest.requireActual<object>('components/observations/uploader/findExistingObservation'),
  findExistingObservation: jest.fn(),
}));

import AsyncStorage from '@react-native-async-storage/async-storage';
import NetInfo from '@react-native-community/netinfo';
import {AxiosError, AxiosHeaders} from 'axios';
import {File, Paths, UploadTask} from 'expo-file-system';
import {AppState, Platform} from 'react-native';

import {ObservationFormData} from 'components/observations/ObservationFormData';
import {ObservationUploader, backoffTimeMs, isRetryableError} from 'components/observations/uploader/ObservationsUploader';
import {ImageTask, ObservationCompletion, ObservationTask, TaskQueueEntry} from 'components/observations/uploader/Task';
import {DedupeCheckError, findExistingObservation as findExistingObservationOriginal} from 'components/observations/uploader/findExistingObservation';
import {ensureUploadsDirectory, getUploadFile} from 'components/observations/uploader/uploadFiles';
import {uploadImage as uploadImageOriginal} from 'components/observations/uploader/uploadImage';
import {MissingUploadFileError, UploadHttpError} from 'components/observations/uploader/uploadJsonFile';
import {uploadObservation as uploadObservationOriginal} from 'components/observations/uploader/uploadObservation';
import {logger} from 'logger';
import {resetMockFileSystem} from 'tests/resetMockFileSystem';
import {AvalancheCenterID, MediaItem, MediaType, MediaUsage, Observation} from 'types/nationalAvalancheCenter';
import {NACApiVersion} from 'utils/nationalAvalancheCenterApi';

jest.mock('react-native/Libraries/LogBox/LogBox', () => ({
  __esModule: true,
  default: {
    ignoreLogs: jest.fn(),
    ignoreAllLogs: jest.fn(),
  },
}));

const uploadImage = uploadImageOriginal as jest.MockedFunction<typeof uploadImageOriginal>;
const uploadObservation = uploadObservationOriginal as jest.MockedFunction<typeof uploadObservationOriginal>;
const findExistingObservation = findExistingObservationOriginal as jest.MockedFunction<typeof findExistingObservationOriginal>;
const nativeError = (code: string) => Object.assign(new Error(code), {code});
const realSetImmediate = jest.requireActual<{setImmediate: (callback: () => void) => void}>('timers').setImmediate;
const flushPromises = () => new Promise<void>(resolve => realSetImmediate(resolve));
const MockNetInfo = NetInfo as typeof NetInfo & {mockGoOffline: () => undefined; mockGoOnline: () => undefined};

// Deferred wraps up a Promise and allows the promise to be resolved or rejected externally.
// This is different from a vanilla Promise, which only allows accessing its resolve/reject
// methods in the Promise constructor. We use this in tests to allow us to resolve/reject
// mocks and test various scenarios.
class Deferred<T> {
  public promise: Promise<T>;
  public resolve!: (value: T | PromiseLike<T>) => void;
  public reject!: (reason?: unknown) => void;
  constructor() {
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const self = this;
    this.promise = new Promise<T>(function (resolve, reject) {
      self.reject = reject;
      self.resolve = resolve;
    });
  }
}

const createAxiosError = (status: number): AxiosError =>
  new AxiosError(
    'Boom!',
    'ESOMETHING',
    {
      url: 'http://localhost:3000',
      headers: new AxiosHeaders({test: 'whatever'}),
    },
    {
      path: '/foo',
    },
    {
      status,
      config: {
        url: 'http://localhost:3000',
        headers: new AxiosHeaders({test: 'whatever'}),
      },
      headers: {},
      data: {},
      statusText: 'Boom!',
    },
  );

describe('isRetryableError', () => {
  it('should return true for network offline errors', () => {
    const error = new AxiosError(
      'Boom!',
      'ERR_NETWORK',
      {
        url: 'http://localhost:3000',
        headers: new AxiosHeaders({test: 'whatever'}),
      },
      {
        path: '/foo',
      },
      {
        status: 400,
        config: {
          url: 'http://localhost:3000',
          headers: new AxiosHeaders({test: 'whatever'}),
        },
        headers: {},
        data: {},
        statusText: 'Boom!',
      },
    );
    expect(isRetryableError(error)).toBe(true);
  });

  it('should return true for server errors', () => {
    const error = createAxiosError(500);
    expect(isRetryableError(error)).toBe(true);
  });

  it('should return true for request timeout errors', () => {
    const error = createAxiosError(408);
    expect(isRetryableError(error)).toBe(true);
  });

  it('should return true for too early errors', () => {
    const error = createAxiosError(425);
    expect(isRetryableError(error)).toBe(true);
  });

  it('should return true for rate limited errors', () => {
    const error = createAxiosError(429);
    expect(isRetryableError(error)).toBe(true);
  });

  it('should return false for non-retryable errors', () => {
    const error = createAxiosError(400);
    expect(isRetryableError(error)).toBe(false);
  });

  it('should return false for non-network errors', () => {
    const error = new Error('Some Error');
    expect(isRetryableError(error)).toBe(false);
  });

  it('should return false for random objects', () => {
    const error = 'howdy';
    expect(isRetryableError(error)).toBe(false);
  });

  it('should return true for request timeouts', () => {
    const error = new AxiosError('timeout of 60000ms exceeded', 'ECONNABORTED');
    expect(isRetryableError(error)).toBe(true);
  });

  it('should classify native upload HTTP errors by status', () => {
    expect(isRetryableError(new UploadHttpError(503, ''))).toBe(true);
    expect(isRetryableError(new UploadHttpError(429, ''))).toBe(true);
    expect(isRetryableError(new UploadHttpError(400, ''))).toBe(false);
  });

  it('should return true for native transport failures and cancellations', () => {
    expect(isRetryableError(nativeError('ERR_UNABLE_TO_UPLOAD'))).toBe(true);
    expect(isRetryableError(nativeError('ERR_UPLOAD_CANCELLED'))).toBe(true);
  });

  it('should return false when the file to upload is missing', () => {
    expect(isRetryableError(new MissingUploadFileError('file:///missing.jpg'))).toBe(false);
  });
});

describe('backoffTimeMs', () => {
  it('should return 0 for the first attempt', () => {
    expect(backoffTimeMs(0)).toBe(0);
  });
  it('should return 1000 for the second attempt', () => {
    expect(backoffTimeMs(1)).toBe(2000);
  });
  it('should return 4000 for the third attempt', () => {
    expect(backoffTimeMs(2)).toBe(4000);
  });
  it('should return 8000 for the fourth attempt', () => {
    expect(backoffTimeMs(3)).toBe(8000);
  });
  it('should return 16000 for the fourth attempt', () => {
    expect(backoffTimeMs(4)).toBe(16000);
  });
  it('should return 30000 for the fourth attempt and beyond', () => {
    expect(backoffTimeMs(5)).toBe(30000);
    expect(backoffTimeMs(10)).toBe(30000);
    expect(backoffTimeMs(100)).toBe(30000);
  });
});

describe('ObservationUploader', () => {
  let uploader: ObservationUploader | null = null;

  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(async () => {
    uploadImage.mockReset();
    uploadObservation.mockReset();
    findExistingObservation.mockReset();
    MockNetInfo.mockGoOnline();
    jest.useRealTimers();
    await uploader?.resetTaskQueue();
  });

  const createUploader = async (imageAPIVersion: NACApiVersion | null = 'v3') => {
    uploader = new ObservationUploader();
    if (imageAPIVersion) {
      uploader.setImageAPIVersion(imageAPIVersion);
    }
    const processTaskQueueInvocations: Deferred<void>[] = [];
    const processTaskQueue = uploader['processTaskQueue'];
    // the `as keyof typeof uploader` allows us to spy on the private method `processTaskQueue`
    const processTaskQueueSpy = jest.spyOn(uploader, 'processTaskQueue' as keyof typeof uploader).mockImplementation(async () => {
      logger.info('processTaskQueue called');
      const deferred = new Deferred<void>();
      processTaskQueueInvocations.push(deferred);
      try {
        await processTaskQueue.call(uploader);
        deferred.resolve();
      } catch (error) {
        logger.info('processTaskQueue caught error');
        deferred.reject(error);
      }
      logger.info('processTaskQueue finished');
    });
    await uploader.initialize();
    return {uploader, processTaskQueueSpy, processTaskQueueInvocations};
  };

  it('expects to be initialized before performing other operations', async () => {
    const uploader = new ObservationUploader();

    await expect(async () => await uploader.submitObservation(fakeObservation)).rejects.toThrow(/ObservationUploader not initialized/);
    await expect(async () => await uploader.resetTaskQueue()).rejects.toThrow(/ObservationUploader not initialized/);
    expect(() => uploader.subscribeToStateUpdates(() => undefined)).toThrow(/ObservationUploader not initialized/);
    expect(() => uploader.unsubscribeFromStateUpdates(() => undefined)).toThrow(/ObservationUploader not initialized/);
  });

  it('should start in an idle state', async () => {
    const {processTaskQueueSpy} = await createUploader();
    expect(processTaskQueueSpy).not.toHaveBeenCalled();
  });

  it('should clear the task queue on startup if the contents are invalid', async () => {
    await AsyncStorage.setItem(ObservationUploader['TASK_QUEUE_KEY'], '[{"foo": "bar"}]');
    const {uploader} = await createUploader();
    await uploader.initialize();
    expect(uploader['ready']).toBeTruthy();
    expect(uploader['taskQueue']).toHaveLength(0);
  });

  it('should try to call uploadImage with a timeout of 0 when enqueueing a task', async () => {
    const {uploader, processTaskQueueSpy, processTaskQueueInvocations} = await createUploader();
    uploadImage.mockReturnValue(Promise.resolve(successfulUploadImageResponse));

    await uploader.submitObservation(fakeObservation);

    expect(processTaskQueueSpy).toHaveBeenCalledTimes(0);
    jest.advanceTimersByTime(0);
    await processTaskQueueInvocations[0].promise;
    expect(processTaskQueueSpy).toHaveBeenCalledTimes(1);
    expect(uploadImage).toHaveBeenCalledTimes(1);
  });

  it('should not process the task queue until the api version is set', async () => {
    await AsyncStorage.removeItem(ObservationUploader['IMAGE_API_VERSION_KEY']);
    const {uploader, processTaskQueueSpy, processTaskQueueInvocations} = await createUploader(null);
    uploadImage.mockReturnValue(Promise.resolve(successfulUploadImageResponse));

    await uploader.submitObservation(fakeObservation);
    jest.advanceTimersByTime(0);
    expect(processTaskQueueSpy).toHaveBeenCalledTimes(0);

    uploader.setImageAPIVersion('v2');
    jest.advanceTimersByTime(0);
    await processTaskQueueInvocations[0].promise;
    expect(uploadImage).toHaveBeenCalledWith(expect.anything(), 'v2', expect.anything());
  });

  it('should use the last persisted api version when relaunched without one being set', async () => {
    const {uploader: firstLaunch} = await createUploader('v2');
    await flushPromises();
    await firstLaunch.resetTaskQueue();

    const {uploader, processTaskQueueInvocations} = await createUploader(null);
    uploadImage.mockReturnValue(Promise.resolve(successfulUploadImageResponse));

    await uploader.submitObservation(fakeObservation);
    jest.advanceTimersByTime(0);
    await processTaskQueueInvocations[0].promise;
    expect(uploadImage).toHaveBeenCalledWith(expect.anything(), 'v2', expect.anything());
  });

  it('should upload with the api version current at upload time rather than at submission', async () => {
    const {uploader, processTaskQueueInvocations} = await createUploader('v2');
    uploadImage.mockReturnValue(Promise.resolve(successfulUploadImageResponse));

    await uploader['enqueueTasks']([
      {
        ...imageUploadTask(),
        attemptCount: 1,
      },
    ]);
    uploader.setImageAPIVersion('v3');
    jest.advanceTimersByTime(2000);
    await processTaskQueueInvocations[0].promise;
    expect(uploadImage).toHaveBeenCalledWith(expect.anything(), 'v3', expect.anything());
  });

  it('should delay by the exponential backoff controlled by attemptCount', async () => {
    const {uploader, processTaskQueueInvocations} = await createUploader();
    uploadImage.mockReturnValue(Promise.resolve(successfulUploadImageResponse));

    // Accessing private `enqueueTasks` method so that we can manipulate the retry count
    await uploader['enqueueTasks']([
      {
        ...imageUploadTask(),
        attemptCount: 3,
      },
    ]);
    // We don't expect uploadImage to be called until 8000ms have passed
    jest.advanceTimersByTime(7999);
    expect(uploadImage).toHaveBeenCalledTimes(0);
    expect(processTaskQueueInvocations).toHaveLength(0);

    jest.advanceTimersByTime(1);
    expect(processTaskQueueInvocations).toHaveLength(1);
    await processTaskQueueInvocations[0].promise;
    expect(uploadImage).toHaveBeenCalledTimes(1);
  });

  it('should retry on retryable errors', async () => {
    const {uploader, processTaskQueueSpy, processTaskQueueInvocations} = await createUploader();
    uploadImage.mockRejectedValueOnce(createAxiosError(500)).mockResolvedValueOnce(successfulUploadImageResponse);

    await uploader.submitObservation(fakeObservation);

    // Advance the timer to run the first invocation of processTaskQueue
    jest.advanceTimersByTime(0);
    jest.runAllTicks();
    expect(processTaskQueueInvocations).toHaveLength(1);
    await processTaskQueueInvocations[0].promise;

    expect(processTaskQueueSpy).toHaveBeenCalledTimes(1);
    expect(uploadImage).toHaveBeenCalledTimes(1);

    // Since the first call failed, it'll retry after the backoff time
    jest.advanceTimersByTime(backoffTimeMs(1));
    expect(processTaskQueueInvocations).toHaveLength(2);
    await processTaskQueueInvocations[1].promise;

    // Since the second call succeeded, it won't retry again
    expect(processTaskQueueSpy).toHaveBeenCalledTimes(2);
    expect(uploadImage).toHaveBeenCalledTimes(2);
  });

  it('should give up on fatal errors', async () => {
    const {uploader, processTaskQueueSpy, processTaskQueueInvocations} = await createUploader();
    uploadImage.mockRejectedValueOnce(new Error('oops')).mockResolvedValueOnce(successfulUploadImageResponse);

    await uploader.submitObservation(fakeObservation);
    expect(uploader['taskQueue']).toHaveLength(2);

    // Advance the timer to run the first invocation of processTaskQueue
    jest.advanceTimersByTime(0);
    jest.runAllTicks();
    expect(processTaskQueueInvocations).toHaveLength(1);
    await processTaskQueueInvocations[0].promise;

    expect(processTaskQueueSpy).toHaveBeenCalledTimes(1);
    expect(uploadImage).toHaveBeenCalledTimes(1);

    // Since this is a fatal error, it won't retry
    expect(uploader['taskQueue']).toHaveLength(1);
  });

  describe('online/offline', () => {
    it('should be paused when offline', async () => {
      MockNetInfo.mockGoOffline();

      const {uploader, processTaskQueueInvocations} = await createUploader();
      uploader['shouldGateOnNetwork'] = () => true;
      uploadImage.mockResolvedValueOnce(successfulUploadImageResponse);

      await uploader.submitObservation(fakeObservation);

      // Advance the timer to run the first invocation of processTaskQueue
      jest.advanceTimersByTime(0);
      jest.runAllTicks();
      // But it won't actually run because we're offline
      expect(processTaskQueueInvocations).toHaveLength(0);
    });

    it('should resume when back online', async () => {
      MockNetInfo.mockGoOffline();

      const {uploader, processTaskQueueInvocations} = await createUploader();
      uploadImage.mockResolvedValueOnce(successfulUploadImageResponse);

      await uploader.submitObservation(fakeObservation);

      MockNetInfo.mockGoOnline();

      // Advance the timer to run the first invocation of processTaskQueue
      jest.advanceTimersByTime(0);
      jest.runAllTicks();
      // Now it will run because we're back online
      expect(processTaskQueueInvocations).toHaveLength(1);
      await processTaskQueueInvocations[0].promise;
      expect(uploadImage).toHaveBeenCalledTimes(1);
    });
  });

  describe('task control', () => {
    it('allows us to pause and resume an individual observation upload', async () => {
      const {uploader, processTaskQueueSpy, processTaskQueueInvocations} = await createUploader();
      uploadImage.mockReturnValue(Promise.resolve(successfulUploadImageResponse));

      const id = await uploader.submitObservation(fakeObservation);

      // Pause this upload
      uploader.pauseUpload(id);

      // The task queue will get checked, but nothing will run
      jest.advanceTimersByTime(0);
      await processTaskQueueInvocations[0].promise;
      expect(processTaskQueueSpy).toHaveBeenCalledTimes(1);
      expect(uploadImage).toHaveBeenCalledTimes(0);

      // Resume it
      uploader.resumeUpload(id);

      // The task queue will get checked again, and this time it will run
      jest.advanceTimersByTime(0);
      await processTaskQueueInvocations[1].promise;
      expect(processTaskQueueSpy).toHaveBeenCalledTimes(2);
      expect(uploadImage).toHaveBeenCalledTimes(1);
    });
  });

  describe('queue engine', () => {
    it('does not upload the observation until all of its images have settled', async () => {
      const {uploader} = await createUploader();
      const firstImage = new Deferred<MediaItem>();
      uploadImage.mockReturnValueOnce(firstImage.promise).mockResolvedValueOnce(successfulUploadImageResponse);
      uploadObservation.mockResolvedValue(successfulUploadObservationResponse);

      await uploader.submitObservation(twoImageObservation);
      jest.advanceTimersByTime(0);
      await flushPromises();
      expect(uploadImage).toHaveBeenCalledTimes(2);

      jest.advanceTimersByTime(0);
      await flushPromises();
      expect(uploadObservation).not.toHaveBeenCalled();

      firstImage.resolve(successfulUploadImageResponse);
      await flushPromises();
      jest.advanceTimersByTime(0);
      await flushPromises();
      expect(uploadObservation).toHaveBeenCalledTimes(1);
      expect(uploadObservation.mock.calls[0][0].data.extraData.media).toHaveLength(2);
    });

    it('does not dispatch a reserved task twice when the network flaps', async () => {
      const {uploader} = await createUploader();
      const image = new Deferred<MediaItem>();
      uploadImage.mockReturnValue(image.promise);

      await uploader.submitObservation(fakeObservation);
      jest.advanceTimersByTime(0);
      MockNetInfo.mockGoOffline();
      MockNetInfo.mockGoOnline();
      jest.advanceTimersByTime(0);
      await flushPromises();
      MockNetInfo.mockGoOffline();
      MockNetInfo.mockGoOnline();
      jest.advanceTimersByTime(0);
      await flushPromises();

      expect(uploadImage).toHaveBeenCalledTimes(1);
      expect(uploadObservation).not.toHaveBeenCalled();
      image.resolve(successfulUploadImageResponse);
      await flushPromises();
    });

    it('does not delay new tasks behind a task that is backing off', async () => {
      const {uploader} = await createUploader();
      uploadImage.mockResolvedValue(successfulUploadImageResponse);

      await uploader['enqueueTasks']([{...imageUploadTask(), attemptCount: 5}]);
      await uploader.submitObservation(fakeObservation);
      jest.advanceTimersByTime(0);
      await flushPromises();

      expect(uploadImage).toHaveBeenCalledTimes(1);
      expect(uploadImage.mock.calls[0][0].data.image.uri).toBe(fakeImage.uri);
    });

    it('persists the working status before starting an upload', async () => {
      const {uploader} = await createUploader();
      let persistedStatus: string | undefined;
      uploadImage.mockImplementation(async () => {
        const persisted = JSON.parse((await AsyncStorage.getItem(ObservationUploader['TASK_QUEUE_KEY'])) ?? '[]') as TaskQueueEntry[];
        persistedStatus = persisted.find(task => task.type === 'image')?.status;
        return successfulUploadImageResponse;
      });

      await uploader.submitObservation(fakeObservation);
      jest.advanceTimersByTime(0);
      await flushPromises();

      expect(persistedStatus).toBe('working');
    });

    it('marks tasks that were uploading when the app was killed as interrupted', async () => {
      await AsyncStorage.setItem(ObservationUploader['TASK_QUEUE_KEY'], JSON.stringify([{...imageUploadTask(), status: 'working', attemptCount: 1}]));

      const {uploader} = await createUploader();

      expect(uploader['taskQueue']).toHaveLength(1);
      expect(uploader['taskQueue'][0]).toMatchObject({status: 'pending', interrupted: true});
    });

    it('restores a persisted queue containing an avalanche', async () => {
      const {uploader} = await createUploader();
      await uploader.submitObservation(avalancheObservation);
      const persisted = await AsyncStorage.getItem(ObservationUploader['TASK_QUEUE_KEY']);

      const restored = new ObservationUploader();
      await AsyncStorage.setItem(ObservationUploader['TASK_QUEUE_KEY'], persisted ?? '[]');
      await restored.initialize();

      expect(restored['taskQueue']).toHaveLength(2);
      const observationTask = restored['taskQueue'].find(task => task.type === 'observation');
      expect(observationTask?.type === 'observation' && observationTask.data.formData.avalanches[0].date).toEqual(new Date('2023-10-16T19:00:00.000Z'));
      await restored.resetTaskQueue();
    });

    it('does not modify the submitted form data', async () => {
      const {uploader} = await createUploader();
      await uploader.submitObservation(avalancheObservation);

      expect(avalancheObservation.observationFormData.avalanches[0].images).toHaveLength(1);
    });

    it('does not start uploads that were reserved before a reset', async () => {
      const {uploader} = await createUploader();
      uploadImage.mockResolvedValue(successfulUploadImageResponse);

      await uploader.submitObservation(fakeObservation);
      jest.advanceTimersByTime(0);
      await uploader.resetTaskQueue();
      await flushPromises();

      expect(uploadImage).not.toHaveBeenCalled();
    });

    it('resolves waitUntilIdle immediately when the queue is empty', async () => {
      const {uploader} = await createUploader();
      await expect(uploader.waitUntilIdle()).resolves.toBeUndefined();
    });

    it('resolves waitUntilIdle when the remaining work is paused', async () => {
      const {uploader} = await createUploader();
      const id = await uploader.submitObservation(fakeObservation);

      const idle = uploader.waitUntilIdle();
      uploader.pauseUpload(id);

      await expect(idle).resolves.toBeUndefined();
    });

    it('resolves waitUntilIdle once every upload has finished', async () => {
      const {uploader} = await createUploader();
      uploadImage.mockResolvedValue(successfulUploadImageResponse);
      uploadObservation.mockResolvedValue(successfulUploadObservationResponse);
      await uploader.submitObservation(fakeObservation);

      let idle = false;
      void uploader.waitUntilIdle().then(() => (idle = true));
      jest.advanceTimersByTime(0);
      await flushPromises();
      expect(idle).toBe(false);

      jest.advanceTimersByTime(0);
      await flushPromises();
      expect(idle).toBe(true);
    });

    it('returns remaining from drainQueue when the deadline passes', async () => {
      const {uploader} = await createUploader();
      uploadImage.mockReturnValue(new Deferred<MediaItem>().promise);
      await uploader.submitObservation(fakeObservation);

      const result = uploader.drainQueue({deadlineMs: 1000});
      await flushPromises();
      jest.advanceTimersByTime(1000);

      await expect(result).resolves.toBe('remaining');
    });

    it('returns idle from drainQueue when the queue empties', async () => {
      const {uploader} = await createUploader();
      uploadImage.mockResolvedValue(successfulUploadImageResponse);
      uploadObservation.mockResolvedValue(successfulUploadObservationResponse);
      await uploader.submitObservation(fakeObservation);

      const result = uploader.drainQueue({deadlineMs: 60_000});
      await flushPromises();
      jest.advanceTimersByTime(0);
      await flushPromises();
      jest.advanceTimersByTime(0);
      await flushPromises();

      await expect(result).resolves.toBe('idle');
    });

    it('drains the whole queue without relying on timers', async () => {
      const raw = new ObservationUploader();
      uploader = raw;
      await raw.initialize();
      uploadImage.mockResolvedValue(successfulUploadImageResponse);
      uploadObservation.mockResolvedValue(successfulUploadObservationResponse);
      await raw.submitObservation(twoImageObservation);

      await raw.drainOnce();

      expect(uploadImage).toHaveBeenCalledTimes(2);
      expect(uploadObservation).toHaveBeenCalledTimes(1);
      expect(raw['taskQueue']).toHaveLength(0);
    });

    it('stops draining once only tasks that already failed in this run remain', async () => {
      const raw = new ObservationUploader();
      uploader = raw;
      await raw.initialize();
      uploadImage.mockRejectedValue(nativeError('ERR_UNABLE_TO_UPLOAD'));
      await raw.submitObservation(fakeObservation);

      await raw.drainOnce();

      expect(uploadImage).toHaveBeenCalledTimes(1);
      expect(uploadObservation).not.toHaveBeenCalled();
    });

    it('does not drain while the network gate is closed', async () => {
      MockNetInfo.mockGoOffline();
      const raw = new ObservationUploader();
      uploader = raw;
      await raw.initialize();
      raw['shouldGateOnNetwork'] = () => true;
      await raw.submitObservation(fakeObservation);

      await raw.drainOnce();

      expect(uploadImage).not.toHaveBeenCalled();
    });

    it('returns from drainQueue once uploads are handed off to background sessions', async () => {
      const {uploader} = await createUploader();
      uploadImage.mockImplementation((_task, _apiVersion, options) => {
        options.onUploadTaskCreated({state: 'active', cancel: jest.fn()} as unknown as UploadTask);
        return new Deferred<MediaItem>().promise;
      });
      await uploader.submitObservation(fakeObservation);

      const result = uploader.drainQueue({deadlineMs: 25_000, untilHandedOff: true});
      jest.advanceTimersByTime(0);
      await flushPromises();
      jest.advanceTimersByTime(500);

      await expect(result).resolves.toBe('remaining');
    });

    it('returns remaining from drainQueue after being offline for too long', async () => {
      MockNetInfo.mockGoOffline();
      const {uploader} = await createUploader();
      uploader['shouldGateOnNetwork'] = () => true;
      await uploader.submitObservation(fakeObservation);

      const result = uploader.drainQueue({deadlineMs: 60 * 60 * 1000, maxOfflineMs: 60_000});
      await flushPromises();
      jest.advanceTimersByTime(60_000);

      await expect(result).resolves.toBe('remaining');
    });
  });

  describe('completion events', () => {
    const runUntilSettled = async () => {
      for (let i = 0; i < 3; i++) {
        jest.advanceTimersByTime(0);
        await flushPromises();
      }
    };

    it('emits a success event with the server observation id', async () => {
      const {uploader} = await createUploader();
      uploadImage.mockResolvedValue(successfulUploadImageResponse);
      uploadObservation.mockResolvedValue(successfulUploadObservationResponse);
      const completions: ObservationCompletion[] = [];
      uploader.onObservationCompleted(completion => completions.push(completion));

      const id = await uploader.submitObservation(fakeObservation);
      await runUntilSettled();

      expect(completions).toEqual([
        expect.objectContaining({taskId: id, centerId: 'NWAC', outcome: 'success', serverObservationId: successfulUploadObservationResponse.id, droppedImageCount: 0}),
      ]);
    });

    it('includes the location name and whether the observation is publicly viewable', async () => {
      const {uploader} = await createUploader();
      uploadImage.mockResolvedValue(successfulUploadImageResponse);
      uploadObservation.mockResolvedValue(successfulUploadObservationResponse);
      const completions: ObservationCompletion[] = [];
      uploader.onObservationCompleted(completion => completions.push(completion));

      await uploader.submitObservation(fakeObservation);
      await uploader.submitObservation({...fakeObservation, observationFormData: {...fakeObservation.observationFormData, private: true}});
      await runUntilSettled();

      expect(completions).toEqual([
        expect.objectContaining({locationName: 'at my kitchen table', isViewable: true}),
        expect.objectContaining({locationName: 'at my kitchen table', isViewable: false}),
      ]);
    });

    it('tells subscribers whether a form was waiting for the outcome', async () => {
      const {uploader} = await createUploader();
      uploadImage.mockResolvedValue(successfulUploadImageResponse);
      uploadObservation.mockResolvedValue(successfulUploadObservationResponse);
      const listener = jest.fn();
      uploader.onObservationCompleted(listener);

      const awaitedId = await uploader.submitObservation(fakeObservation);
      void uploader.awaitObservationOutcome(awaitedId);
      const unawaitedId = await uploader.submitObservation(fakeObservation);
      await runUntilSettled();

      expect(listener).toHaveBeenCalledWith(expect.objectContaining({taskId: awaitedId}), {hadWaiter: true});
      expect(listener).toHaveBeenCalledWith(expect.objectContaining({taskId: unawaitedId}), {hadWaiter: false});
    });

    it('still persists the completion when a subscriber throws', async () => {
      await AsyncStorage.removeItem(ObservationUploader['COMPLETIONS_KEY']);
      const {uploader} = await createUploader();
      const listener = jest.fn();
      uploader.onObservationCompleted(() => {
        throw new Error('subscriber failed');
      });
      uploader.onObservationCompleted(listener);

      uploader['recordCompletion']({taskId: 'task-1', centerId: 'NWAC', outcome: 'success', droppedImageCount: 0, completedAt: new Date().toISOString()});
      await uploader['completionsPromise'];

      expect(listener).toHaveBeenCalled();
      await expect(uploader.getRecentCompletions()).resolves.toEqual([expect.objectContaining({taskId: 'task-1'})]);
    });

    it('leaves the server observation id undefined when the response has none', async () => {
      const {uploader} = await createUploader();
      uploadImage.mockResolvedValue(successfulUploadImageResponse);
      uploadObservation.mockResolvedValue({});

      const id = await uploader.submitObservation(fakeObservation);
      await runUntilSettled();

      const completion = await uploader.awaitObservationOutcome(id);
      expect(completion.outcome).toBe('success');
      expect(completion.serverObservationId).toBeUndefined();
    });

    it('reports an error outcome when the observation fails permanently', async () => {
      const {uploader} = await createUploader();
      uploadImage.mockResolvedValue(successfulUploadImageResponse);
      uploadObservation.mockRejectedValue(new Error('bad request'));

      const id = await uploader.submitObservation(fakeObservation);
      const outcome = uploader.awaitObservationOutcome(id);
      await runUntilSettled();

      await expect(outcome).resolves.toMatchObject({taskId: id, outcome: 'error'});
    });

    it('counts images that could not be uploaded', async () => {
      const {uploader} = await createUploader();
      uploadImage.mockRejectedValueOnce(new Error('bad image')).mockResolvedValueOnce(successfulUploadImageResponse);
      uploadObservation.mockResolvedValue(successfulUploadObservationResponse);

      const id = await uploader.submitObservation(twoImageObservation);
      await runUntilSettled();

      await expect(uploader.awaitObservationOutcome(id)).resolves.toMatchObject({outcome: 'success', droppedImageCount: 1});
      expect(uploadObservation.mock.calls[0][0].data.extraData.media).toHaveLength(1);
    });

    it('stops emitting events after unsubscribing', async () => {
      const {uploader} = await createUploader();
      uploadImage.mockResolvedValue(successfulUploadImageResponse);
      uploadObservation.mockResolvedValue(successfulUploadObservationResponse);
      const listener = jest.fn();
      const unsubscribe = uploader.onObservationCompleted(listener);

      unsubscribe();
      await uploader.submitObservation(fakeObservation);
      await runUntilSettled();

      expect(listener).not.toHaveBeenCalled();
    });

    it('does not emit an event for an upload that finishes after a reset', async () => {
      const {uploader} = await createUploader();
      const observationUpload = new Deferred<Observation>();
      uploadImage.mockResolvedValue(successfulUploadImageResponse);
      uploadObservation.mockReturnValue(observationUpload.promise);
      const listener = jest.fn();
      uploader.onObservationCompleted(listener);

      await uploader.submitObservation(fakeObservation);
      await runUntilSettled();
      expect(uploadObservation).toHaveBeenCalledTimes(1);
      await uploader.resetTaskQueue();
      observationUpload.resolve(successfulUploadObservationResponse);
      await flushPromises();

      expect(listener).not.toHaveBeenCalled();
    });

    it('persists the most recent completions, newest first', async () => {
      await AsyncStorage.removeItem(ObservationUploader['COMPLETIONS_KEY']);
      const {uploader} = await createUploader();

      for (let i = 0; i < 21; i++) {
        uploader['recordCompletion']({taskId: `task-${i}`, centerId: 'NWAC', outcome: 'success', droppedImageCount: 0, completedAt: new Date().toISOString()});
      }
      await uploader['completionsPromise'];

      const recent = await uploader.getRecentCompletions();
      expect(recent).toHaveLength(20);
      expect(recent[0].taskId).toBe('task-20');
      expect(recent[19].taskId).toBe('task-1');
    });
  });

  describe('durable files and native transport', () => {
    const originalAppState: unknown = AppState.currentState;
    const setAppState = (state: string) => Object.defineProperty(AppState, 'currentState', {value: state, configurable: true, writable: true});

    beforeEach(() => {
      resetMockFileSystem();
    });

    afterEach(async () => {
      jest.restoreAllMocks();
      Object.defineProperty(AppState, 'currentState', {value: originalAppState, configurable: true, writable: true});
      await AsyncStorage.removeItem(ObservationUploader['BACKGROUND_UPLOADS_ENABLED_KEY']);
    });

    const pickedImage = (name: string) => {
      const file = new File(Paths.cache, name);
      file.writeSync('image bytes');
      return file;
    };

    const observationWithImage = (uri: string): typeof fakeObservation => ({
      ...fakeObservation,
      observationFormData: {...fakeObservation.observationFormData, images: [{image: {...fakeImage, uri}}]},
    });

    const imageTaskIn = (uploader: ObservationUploader) => uploader['taskQueue'].find((task): task is ImageTask => task.type === 'image');

    it('copies picked images into durable storage at submit', async () => {
      const {uploader} = await createUploader();
      const picked = pickedImage('IMG_0001.jpg');

      await uploader.submitObservation(observationWithImage(picked.uri));

      const task = imageTaskIn(uploader);
      expect(task?.imageFile).toBe(`${task?.id}.jpg`);
      expect(task?.originalFileName).toBe('IMG_0001.jpg');
      expect(getUploadFile(task?.imageFile ?? '').exists).toBe(true);
    });

    it('still submits when an image cannot be copied', async () => {
      const {uploader} = await createUploader();

      await uploader.submitObservation(observationWithImage(new File(Paths.cache, 'missing.jpg').uri));

      expect(uploader['taskQueue']).toHaveLength(2);
      expect(imageTaskIn(uploader)?.imageFile).toBeUndefined();
    });

    it('deletes the copied image once it has uploaded', async () => {
      const {uploader} = await createUploader();
      uploadImage.mockResolvedValue(successfulUploadImageResponse);
      await uploader.submitObservation(observationWithImage(pickedImage('IMG_0001.jpg').uri));
      const imageFile = imageTaskIn(uploader)?.imageFile ?? '';

      jest.advanceTimersByTime(0);
      await flushPromises();

      expect(getUploadFile(imageFile).exists).toBe(false);
    });

    it('sweeps upload files that no queued task references', async () => {
      ensureUploadsDirectory();
      getUploadFile('orphan.json').writeSync('{}');
      getUploadFile(`${imageUploadTask().id}.json`).writeSync('{}');
      await AsyncStorage.setItem(ObservationUploader['TASK_QUEUE_KEY'], JSON.stringify([imageUploadTask()]));

      await createUploader();

      expect(getUploadFile('orphan.json').exists).toBe(false);
      expect(getUploadFile(`${imageUploadTask().id}.json`).exists).toBe(true);
    });

    it('copies images for tasks queued by an older version of the app', async () => {
      const picked = pickedImage('IMG_0003.jpg');
      const legacyTask = {...imageUploadTask(), data: {...imageUploadTask().data, image: {...imageUploadTask().data.image, uri: picked.uri}}};
      await AsyncStorage.setItem(ObservationUploader['TASK_QUEUE_KEY'], JSON.stringify([legacyTask]));

      const {uploader} = await createUploader();

      const task = imageTaskIn(uploader);
      expect(task?.imageFile).toBe(`${legacyTask.id}.jpg`);
      expect(task?.originalFileName).toBe('IMG_0003.jpg');
      expect(getUploadFile(task?.imageFile ?? '').exists).toBe(true);
    });

    it('hands uploads to background sessions without waiting for the network on iOS', async () => {
      MockNetInfo.mockGoOffline();
      const {uploader} = await createUploader();
      uploadImage.mockResolvedValue(successfulUploadImageResponse);

      await uploader.submitObservation(fakeObservation);
      jest.advanceTimersByTime(0);
      await flushPromises();

      expect(uploadImage).toHaveBeenCalledTimes(1);
      expect(uploadImage.mock.calls[0][2].sessionType).toBe('background');
    });

    it('waits for the network on Android', async () => {
      jest.replaceProperty(Platform, 'OS', 'android');
      MockNetInfo.mockGoOffline();
      const {uploader} = await createUploader();

      await uploader.submitObservation(fakeObservation);
      jest.advanceTimersByTime(0);
      await flushPromises();

      expect(uploadImage).not.toHaveBeenCalled();
    });

    it('falls back to foreground uploads that wait for the network when background uploads are disabled', async () => {
      const {uploader} = await createUploader();
      await uploader.setBackgroundUploadsEnabled(false);
      uploadImage.mockResolvedValue(successfulUploadImageResponse);

      MockNetInfo.mockGoOffline();
      await uploader.submitObservation(fakeObservation);
      jest.advanceTimersByTime(0);
      await flushPromises();
      expect(uploadImage).not.toHaveBeenCalled();

      MockNetInfo.mockGoOnline();
      jest.advanceTimersByTime(0);
      await flushPromises();
      expect(uploadImage.mock.calls[0][2].sessionType).toBe('foreground');
    });

    it('remembers that background uploads are disabled across launches', async () => {
      const {uploader} = await createUploader();
      await uploader.setBackgroundUploadsEnabled(false);

      const relaunched = new ObservationUploader();
      await relaunched.initialize();

      expect(relaunched['backgroundUploadsEnabled']).toBe(false);
      await relaunched.resetTaskQueue();
    });

    it('re-dispatches uploads that iOS deferred while the app was backgrounded', async () => {
      const {uploader} = await createUploader();
      const cancel = jest.fn();
      uploadImage
        .mockImplementationOnce((_task, _apiVersion, options) => {
          const upload = new Deferred<MediaItem>();
          cancel.mockImplementation(() => upload.reject(nativeError('ERR_UPLOAD_CANCELLED')));
          options.onUploadTaskCreated({state: 'active', cancel} as unknown as UploadTask);
          return upload.promise;
        })
        .mockResolvedValueOnce(successfulUploadImageResponse);
      setAppState('background');

      await uploader.submitObservation(fakeObservation);
      jest.advanceTimersByTime(0);
      await flushPromises();
      expect(uploadImage).toHaveBeenCalledTimes(1);

      setAppState('active');
      uploader['handleAppStateChange']('active');
      jest.advanceTimersByTime(60_000);
      await flushPromises();
      jest.advanceTimersByTime(0);
      await flushPromises();

      expect(cancel).toHaveBeenCalledTimes(1);
      expect(uploadImage).toHaveBeenCalledTimes(2);
      expect(imageTaskIn(uploader)).toBeUndefined();
    });

    it('posts the observation in-process during the hand-off window and falls back to a background session', async () => {
      const {uploader} = await createUploader();
      uploadImage.mockResolvedValue(successfulUploadImageResponse);
      uploadObservation.mockRejectedValueOnce(nativeError('ERR_UNABLE_TO_UPLOAD')).mockResolvedValueOnce(successfulUploadObservationResponse);
      setAppState('background');
      uploader.setHandOffWindowActive(true);

      await uploader.submitObservation(fakeObservation);
      for (let i = 0; i < 4; i++) {
        jest.advanceTimersByTime(0);
        await flushPromises();
      }

      expect(uploadImage.mock.calls[0][2].sessionType).toBe('background');
      expect(uploadObservation.mock.calls.map(([, options]) => options.sessionType)).toEqual(['foreground', 'background']);
    });

    it('does not re-dispatch uploads created while the app was in the foreground', async () => {
      const {uploader} = await createUploader();
      const cancel = jest.fn();
      uploadImage.mockImplementationOnce((_task, _apiVersion, options) => {
        options.onUploadTaskCreated({state: 'active', cancel} as unknown as UploadTask);
        return new Deferred<MediaItem>().promise;
      });
      setAppState('active');

      await uploader.submitObservation(fakeObservation);
      jest.advanceTimersByTime(0);
      await flushPromises();
      uploader['handleAppStateChange']('active');
      jest.advanceTimersByTime(60_000);
      await flushPromises();

      expect(cancel).not.toHaveBeenCalled();
    });
  });

  describe('dedupe of interrupted uploads', () => {
    const runUntilSettled = async () => {
      for (let i = 0; i < 3; i++) {
        jest.advanceTimersByTime(0);
        await flushPromises();
      }
    };

    const submitInterrupted = async (uploader: ObservationUploader, formOverrides: Partial<ObservationFormData> = {}) => {
      const id = await uploader.submitObservation({...fakeObservation, observationFormData: {...fakeObservation.observationFormData, images: [], ...formOverrides}});
      const task = uploader['taskQueue'].find((entry): entry is ObservationTask => entry.id === id);
      if (task) {
        task.interrupted = true;
      }
      return id;
    };

    it('skips the upload when the interrupted observation was already posted', async () => {
      const {uploader} = await createUploader();
      findExistingObservation.mockResolvedValue('existing-id');

      const id = await submitInterrupted(uploader);
      await runUntilSettled();

      expect(uploadObservation).not.toHaveBeenCalled();
      await expect(uploader.awaitObservationOutcome(id)).resolves.toMatchObject({outcome: 'deduped', serverObservationId: 'existing-id'});
    });

    it('posts the observation when no match is found', async () => {
      const {uploader} = await createUploader();
      findExistingObservation.mockResolvedValue(null);
      uploadObservation.mockResolvedValue(successfulUploadObservationResponse);

      const id = await submitInterrupted(uploader);
      await runUntilSettled();

      expect(uploadObservation).toHaveBeenCalledTimes(1);
      await expect(uploader.awaitObservationOutcome(id)).resolves.toMatchObject({outcome: 'success'});
    });

    it('does not check uploads that were not interrupted', async () => {
      const {uploader} = await createUploader();
      uploadObservation.mockResolvedValue(successfulUploadObservationResponse);

      await uploader.submitObservation({...fakeObservation, observationFormData: {...fakeObservation.observationFormData, images: []}});
      await runUntilSettled();

      expect(findExistingObservation).not.toHaveBeenCalled();
      expect(uploadObservation).toHaveBeenCalledTimes(1);
    });

    it('does not check private observations, which are not in the public list', async () => {
      const {uploader} = await createUploader();
      uploadObservation.mockResolvedValue(successfulUploadObservationResponse);

      await submitInterrupted(uploader, {private: true});
      await runUntilSettled();

      expect(findExistingObservation).not.toHaveBeenCalled();
      expect(uploadObservation).toHaveBeenCalledTimes(1);
    });

    it('retries a failed check and then posts anyway', async () => {
      const {uploader} = await createUploader();
      findExistingObservation.mockRejectedValue(new DedupeCheckError(new Error('network')));
      uploadObservation.mockResolvedValue(successfulUploadObservationResponse);

      await submitInterrupted(uploader);
      for (let attempt = 0; attempt < 4; attempt++) {
        await runUntilSettled();
        jest.advanceTimersByTime(30_000);
      }
      await runUntilSettled();

      expect(findExistingObservation).toHaveBeenCalledTimes(3);
      expect(uploadObservation).toHaveBeenCalledTimes(1);
    });

    it('waits for the network before checking', async () => {
      MockNetInfo.mockGoOffline();
      const {uploader} = await createUploader();

      const id = await submitInterrupted(uploader);
      await runUntilSettled();

      expect(findExistingObservation).not.toHaveBeenCalled();
      expect(uploadObservation).not.toHaveBeenCalled();
      expect(uploader['taskQueue'].find(task => task.id === id)).toMatchObject({interrupted: true});
    });
  });

  describe('upload status', () => {
    it('returns null for unknown task IDs', async () => {
      const {uploader} = await createUploader();
      expect(uploader.getUploadStatus('foo')).toBe(null);
    });

    it('reports status for tasks in progress', async () => {
      const {uploader} = await createUploader();

      const id = await uploader.submitObservation(fakeObservation);
      const status = uploader.getUploadStatus(id);
      expect(status).toEqual({
        networkStatus: 'online',
        observation: {
          status: 'pending',
          attemptCount: 0,
        },
        images: [
          {
            status: 'pending',
            attemptCount: 0,
          },
        ],
      });
    });

    it('reports status for paused uploads', async () => {
      const {uploader} = await createUploader();

      const id = await uploader.submitObservation(fakeObservation);
      uploader.pauseUpload(id);

      const status = uploader.getUploadStatus(id);
      expect(status).toEqual({
        networkStatus: 'online',
        observation: {
          status: 'paused',
          attemptCount: 0,
        },
        images: [
          {
            status: 'paused',
            attemptCount: 0,
          },
        ],
      });
    });

    it('reports status for in progress and completed uploads', async () => {
      const {uploader, processTaskQueueInvocations} = await createUploader();
      uploadImage.mockResolvedValueOnce(successfulUploadImageResponse);

      const id = await uploader.submitObservation(fakeObservation);
      jest.advanceTimersByTime(0);

      // processTaskQueue has started the image upload task, so we should see status 'working'
      expect(uploader.getUploadStatus(id)).toEqual({
        networkStatus: 'online',
        observation: {
          status: 'pending',
          attemptCount: 0,
        },
        images: [
          {
            status: 'working',
            attemptCount: 1,
          },
        ],
      });

      await processTaskQueueInvocations[0].promise;

      // when processTaskQueue is finished, we should see status 'success'
      expect(uploader.getUploadStatus(id)).toEqual({
        networkStatus: 'online',
        observation: {
          status: 'pending',
          attemptCount: 0,
        },
        images: [
          {
            status: 'success',
            attemptCount: 1,
          },
        ],
      });
    });

    it('reports status for permanently failed uploads', async () => {
      const {uploader, processTaskQueueInvocations} = await createUploader();
      uploadImage.mockRejectedValueOnce(new Error('oops'));

      const id = await uploader.submitObservation(fakeObservation);
      jest.advanceTimersByTime(0);
      await processTaskQueueInvocations[0].promise;

      const status = uploader.getUploadStatus(id);
      expect(status).toEqual({
        networkStatus: 'online',
        observation: {
          status: 'pending',
          attemptCount: 0,
        },
        images: [
          {
            status: 'error',
            attemptCount: 1,
          },
        ],
      });
    });
  });
});

const successfulUploadImageResponse: MediaItem = {
  id: 'de2218f6-63ba-11ee-9b3b-9fdd388ae1ef',
  url: {
    original: 'https://avalanche-org-media.s3.us-west-2.amazonaws.com/49DCBED7-2B97-4502-AB97-87D9C0C9FDA6_651f1796edad5.jpg',
    large: 'https://avalanche-org-media.s3.us-west-2.amazonaws.com/49DCBED7-2B97-4502-AB97-87D9C0C9FDA6_651f1796edad5-large.jpg',
    medium: 'https://avalanche-org-media.s3.us-west-2.amazonaws.com/49DCBED7-2B97-4502-AB97-87D9C0C9FDA6_651f1796edad5-medium.jpg',
    thumbnail: 'https://avalanche-org-media.s3.us-west-2.amazonaws.com/49DCBED7-2B97-4502-AB97-87D9C0C9FDA6_651f1796edad5-thumbnail.jpg',
  },
  type: MediaType.Image,
  title: null,
  caption: null,
};

const fakeObservation: {apiPrefix: string; center_id: AvalancheCenterID; observationFormData: ObservationFormData} = {
  apiPrefix: 'https://localhost:3000',
  center_id: 'NWAC',
  observationFormData: {
    activity: ['skiing_snowboarding'],
    email: 'brian@nwac.us',
    instability: {
      avalanches_observed: false,
      avalanches_triggered: false,
      avalanches_caught: false,
      cracking: false,
      collapsing: false,
    },
    location_name: 'at my kitchen table',
    location_point: {
      lat: 47.6062,
      lng: -122.3321,
    },
    status: 'published',
    name: 'Brian',
    phone: '(012) 345 - 6789',
    observer_type: 'public',
    observation_summary: 'This is a test observation.',
    photoUsage: MediaUsage.Credit,
    private: false,
    start_date: new Date('2023-10-17T14:38:32.620Z'),
    avalanches: [],
    images: [
      {
        image: {
          exif: {
            Orientation: 1,
          },
          type: 'image',
          uri: 'file:///Users/brians/Library/Developer/CoreSimulator/Devices/692B5769-C7E6-4D20-BB9C-35F41B41C4C5/data/Containers/Data/Application/AA88255A-3EBC-4341-8093-D88F025E02BC/Library/Caches/ExponentExperienceData/%2540nwac%252Favalanche-forecast/ImagePicker/00052D11-AFAF-4AC2-BC5D-140FB5CB2F63.jpg',
          duration: null,
          fileName: 'IMG_0002.jpg',
          width: 4288,
          base64: null,
          fileSize: 6246725,
          height: 2848,
          assetId: 'B84E8479-475C-4727-A4A4-B77AA9980897/L0/001',
        },
      },
    ],
  },
};

const [fakeImage] = (fakeObservation.observationFormData.images ?? []).map(({image}) => image);

const twoImageObservation: typeof fakeObservation = {
  ...fakeObservation,
  observationFormData: {
    ...fakeObservation.observationFormData,
    images: [{image: fakeImage}, {image: {...fakeImage, uri: 'file:///second.jpg'}}],
  },
};

const avalancheObservation: typeof fakeObservation = {
  ...fakeObservation,
  observationFormData: {
    ...fakeObservation.observationFormData,
    images: [],
    avalanches: [
      {
        status: 'published',
        private: false,
        date: new Date('2023-10-16T19:00:00.000Z'),
        location: 'Source Lake',
        location_point: {lat: 47.4589, lng: -121.4544},
        number: '1',
        trigger: '',
        d_size: '1',
        elevation: '4500',
        aspect: '',
        media: [],
        images: [{image: fakeImage}],
      },
    ],
  },
};

const successfulUploadObservationResponse = {id: 'b0e7c8a4-63ba-11ee-9b3b-9fdd388ae1ef'} as Observation;

const imageUploadTask = (): ImageTask => ({
  id: '2d58dbbc-03a4-40a8-bfa8-a61448ccb6c6',
  parentId: 'fbf53196-2af3-45fe-be3a-f2be5e6368e0',
  attemptCount: 0,
  type: 'image',
  status: 'pending',
  data: {
    apiPrefix: 'https://localhost:3000',
    image: {
      uri: 'file:///test.jpg',
      width: 640,
      height: 480,
      exif: {Orientation: 1},
    },
    name: `created ${new Date().toLocaleTimeString()}`,
    title: 'Public Observation: Snoqualmie Pass',
    center_id: 'NWAC',
    photoUsage: MediaUsage.Credit,
  },
});
