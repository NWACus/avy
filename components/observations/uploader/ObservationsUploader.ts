import AsyncStorage from '@react-native-async-storage/async-storage';
import NetInfo, {NetInfoState} from '@react-native-community/netinfo';
import {AxiosError} from 'axios';
import {File, NetworkTaskSessionType, Paths, UploadTask} from 'expo-file-system';
import _ from 'lodash';
import {AppState, AppStateStatus, Platform} from 'react-native';
import uuid from 'react-native-uuid';

import {ImagePickerAssetSchema, ObservationFormData} from 'components/observations/ObservationFormData';
import {DedupeCheckError, findExistingObservation} from 'components/observations/uploader/findExistingObservation';
import {
  ImageTask,
  ImageTaskData,
  ObservationCompletion,
  ObservationTask,
  ObservationTaskData,
  TaskQueueEntry,
  TaskStatus,
  isImageTask,
  isObservationTask,
  observationCompletionsSchema,
  taskQueueSchema,
} from 'components/observations/uploader/Task';
import {
  deleteTaskFiles,
  ensureUploadsDirectory,
  fileExtensionFromUri,
  fileNameFromUri,
  getUploadFile,
  referencedTaskFiles,
  sweepUnreferencedUploadFiles,
} from 'components/observations/uploader/uploadFiles';
import {uploadImage} from 'components/observations/uploader/uploadImage';
import {UploadHttpError, UploadRequestOptions, nativeUploadErrorCode} from 'components/observations/uploader/uploadJsonFile';
import {uploadObservation} from 'components/observations/uploader/uploadObservation';
import {format} from 'date-fns';
import {logger} from 'logger';
import {filterLoggedData} from 'logging/filterLoggedData';
import {AvalancheCenterID, MediaItem, MediaType, MediaUsage, ObservationFragment, PartnerType} from 'types/nationalAvalancheCenter';
import {NACApiVersion} from 'utils/nationalAvalancheCenterApi';

type StateSubscriber = (state: UploaderState) => void;
export interface CompletionMeta {
  hadWaiter: boolean;
}
type CompletionSubscriber = (completion: ObservationCompletion, meta: CompletionMeta) => void;

interface InFlightEntry {
  generation: number;
  uploadTask?: UploadTask;
  sessionType?: NetworkTaskSessionType;
  createdWhileBackgrounded?: boolean;
  redispatch?: boolean;
}

const OFFLINE_CHECK_INTERVAL_MS = 10_000;
const HAND_OFF_CHECK_INTERVAL_MS = 500;
const MAX_PERSISTED_COMPLETIONS = 20;
const REDISPATCH_GRACE_PERIOD_MS = 60_000;
const MAX_DEDUPE_ATTEMPTS = 3;
const UNABLE_TO_UPLOAD = 'ERR_UNABLE_TO_UPLOAD';
const UPLOAD_CANCELLED = 'ERR_UPLOAD_CANCELLED';

const isRetryableStatus = (status: number) =>
  status >= 500 || // server error
  status === 408 || // request timeout, probably returned by LB
  status === 425 || // too early
  status === 429; // too many requests - rate limited
export interface ObservationFragmentWithStatus {
  status: UploadStatus;
  observation: ObservationFragment;
}

export const isRetryableError = (error: unknown): boolean => {
  // This may evolve over time as we learn more about what errors the NAC API can
  // return and what errors are transient vs permanent, but it's a reasonable starting point.
  if (error instanceof DedupeCheckError) {
    return true;
  }
  if (error instanceof UploadHttpError) {
    return isRetryableStatus(error.status);
  }
  const nativeCode = nativeUploadErrorCode(error);
  if (nativeCode === UNABLE_TO_UPLOAD || nativeCode === UPLOAD_CANCELLED) {
    return true;
  }
  if (error instanceof AxiosError) {
    if (error.code === 'ERR_NETWORK') {
      return true;
    } else if (error.response) {
      return isRetryableStatus(error.response.status);
    } else {
      // Network error or timeout. Implies that the server never responded
      return true;
    }
  }
  return false;
};

export const backoffTimeMs = (attemptCount: number): number => {
  return attemptCount === 0 ? 0 : Math.min(1000 * 2 ** attemptCount, 30000);
};

export interface UploaderState {
  networkStatus: 'online' | 'offline';
  observations: {
    id: string;
    status: TaskStatus;
    data: ObservationTaskData;
    attemptCount: number;
    images: {
      id: string;
      status: TaskStatus;
      attemptCount: number;
      data: ImageTaskData;
    }[];
  }[];
}

interface UploadStatus {
  networkStatus: 'online' | 'offline';
  observation: {
    status: TaskStatus;
    attemptCount: number;
  };
  images: {
    status: TaskStatus;
    attemptCount: number;
  }[];
}

// The ObservationUploader manages a persistent queue of upload tasks (images and observations) to be performed.
// It is responsible for:
// - persisting the queue to disk
// - running the queue
// - retrying failed tasks
// - notifying subscribers of task completion
//
// It delegates out to the uploadImage and uploadObservation functions to actually perform the uploads.
//
// TODO
// - build out a status API
export class ObservationUploader {
  private static TASK_QUEUE_KEY = 'OBSERVATION_UPLOAD_TASK_QUEUE';
  private static COMPLETIONS_KEY = 'OBSERVATION_UPLOAD_COMPLETIONS';
  private static BACKGROUND_UPLOADS_ENABLED_KEY = 'OBSERVATION_BACKGROUND_UPLOADS_ENABLED';
  private static IMAGE_API_VERSION_KEY = 'OBSERVATION_UPLOAD_IMAGE_API_VERSION';

  private pendingTaskQueueUpdate: null | NodeJS.Timeout = null;
  private pendingTaskQueueDueAt: number | null = null;
  private taskQueue: TaskQueueEntry[] = [];
  private completedTasks: TaskQueueEntry[] = [];
  private inFlightTasks = new Map<string, InFlightEntry>();
  private retryAt = new Map<string, number>();
  private idleWaiters: (() => void)[] = [];
  private generation = 0;
  private initPromise: Promise<void> | null = null;
  private flushPromise: Promise<void> = Promise.resolve();
  private ready = false;
  private offline = true;
  private offlineSince: number | null = null;
  private imageAPIVersion: NACApiVersion | undefined = undefined;
  private logger = logger.child({component: 'ObservationUploader'});
  private stateSubscribers: StateSubscriber[] = [];
  private completionSubscribers: CompletionSubscriber[] = [];
  private outcomes = new Map<string, ObservationCompletion>();
  private outcomeWaiters = new Map<string, ((completion: ObservationCompletion) => void)[]>();
  private completionsPromise: Promise<void> = Promise.resolve();
  private backgroundUploadsEnabled = true;
  private handOffWindowActive = false;
  private foregroundSessionFailures = new Set<string>();
  private redispatchTimer: null | NodeJS.Timeout = null;
  private shouldGateOnNetwork = () => Platform.OS === 'android' || !this.backgroundUploadsEnabled;

  initialize(): Promise<void> {
    this.initPromise ??= this.doInitialize();
    return this.initPromise;
  }

  private async doInitialize() {
    try {
      this.taskQueue = taskQueueSchema.parse(JSON.parse((await AsyncStorage.getItem(ObservationUploader.TASK_QUEUE_KEY)) || '[]'));
    } catch (error) {
      this.logger.warn({error}, `failed to parse task queue from disk, resetting to empty`);
      this.taskQueue = [];
    }
    this.backgroundUploadsEnabled = (await AsyncStorage.getItem(ObservationUploader.BACKGROUND_UPLOADS_ENABLED_KEY)) !== 'false';
    const storedImageAPIVersion = await AsyncStorage.getItem(ObservationUploader.IMAGE_API_VERSION_KEY);
    if (storedImageAPIVersion === 'v2' || storedImageAPIVersion === 'v3') {
      this.imageAPIVersion ??= storedImageAPIVersion;
    }
    const interruptedTasks = this.taskQueue.filter(task => task.status === 'working');
    interruptedTasks.forEach(task => {
      task.status = 'pending';
      task.interrupted = true;
    });
    this.taskQueue.forEach(task => this.scheduleRetry(task));
    const migratedImageCount = await this.migrateLegacyImageTasks();
    sweepUnreferencedUploadFiles(new Set(this.taskQueue.flatMap(task => referencedTaskFiles(task.id, isImageTask(task) ? task.imageFile : undefined))));
    this.ready = true;
    if (interruptedTasks.length > 0) {
      this.logger.info({taskIds: interruptedTasks.map(task => task.id)}, 'resetting tasks interrupted by app termination');
    }
    if (interruptedTasks.length > 0 || migratedImageCount > 0) {
      await this.flushChained();
    }
    this.handleNetInfoStateChange(await NetInfo.fetch());
    NetInfo.addEventListener((state: NetInfoState) => this.handleNetInfoStateChange(state));
    AppState.addEventListener('change', this.handleAppStateChange);
    this.scheduleTaskQueueProcessing();
  }

  // TODO: remove once background uploads have been released for a while. This only migrates
  // image tasks queued by app versions that didn't copy images into durable storage.
  private async migrateLegacyImageTasks(): Promise<number> {
    let migrated = 0;
    for (const task of this.taskQueue.filter(isImageTask).filter(task => !task.imageFile)) {
      if (await this.copyImageIntoUploads(task, this.resolveLegacyImageUri(task.data.image.uri))) {
        migrated++;
      }
    }
    return migrated;
  }

  // TODO: remove along with migrateLegacyImageTasks once background uploads have been released for a while.
  private resolveLegacyImageUri(uri: string): string {
    const cachesMarker = '/Library/Caches/';
    if (Platform.OS !== 'ios' || new File(uri).exists || !uri.includes(cachesMarker)) {
      return uri;
    }
    return new File(Paths.cache, uri.slice(uri.indexOf(cachesMarker) + cachesMarker.length)).uri;
  }

  private async copyImageIntoUploads(task: ImageTask, sourceUri: string): Promise<boolean> {
    try {
      ensureUploadsDirectory();
      const imageFile = `${task.id}${fileExtensionFromUri(sourceUri)}`;
      await new File(sourceUri).copy(getUploadFile(imageFile), {overwrite: true});
      task.imageFile = imageFile;
      task.originalFileName ??= fileNameFromUri(task.data.image.uri);
      return true;
    } catch (error) {
      this.logger.warn({error, taskId: task.id, sourceUri}, 'failed to copy observation image for upload');
      return false;
    }
  }

  private checkInitialized() {
    if (!this.ready) {
      this.logger.error('ObservationUploader not initialized');
      throw new Error('ObservationUploader not initialized');
    }
  }

  private handleNetInfoStateChange(state: NetInfoState) {
    this.offline = !(state.isConnected && !!state.isInternetReachable);
    this.logger.info({state}, 'NetInfo state updated', this.offline ? 'offline' : 'online');
    if (this.offline) {
      this.offlineSince ??= Date.now();
    } else {
      this.offlineSince = null;
      this.scheduleTaskQueueProcessing();
    }
  }

  setImageAPIVersion(imageAPIVersion: NACApiVersion) {
    this.logger.info({imageAPIVersion}, 'image API version updated');
    this.imageAPIVersion = imageAPIVersion;
    AsyncStorage.setItem(ObservationUploader.IMAGE_API_VERSION_KEY, imageAPIVersion).catch((error: unknown) => this.logger.error({error}, 'failed to persist image API version'));
    if (this.ready) {
      this.scheduleTaskQueueProcessing();
    }
  }

  private handleAppStateChange = (status: AppStateStatus) => {
    if (status === 'active') {
      this.scheduleTaskQueueProcessing({skipBackoff: true});
      this.scheduleRedispatchOfBackgroundedUploads();
    } else if (status === 'background' && this.redispatchTimer) {
      clearTimeout(this.redispatchTimer);
      this.redispatchTimer = null;
    }
  };

  private scheduleRedispatchOfBackgroundedUploads() {
    if (Platform.OS !== 'ios' || !this.backgroundUploadsEnabled || this.redispatchTimer) {
      return;
    }
    this.redispatchTimer = setTimeout(() => {
      this.redispatchTimer = null;
      void this.redispatchBackgroundedUploads();
    }, REDISPATCH_GRACE_PERIOD_MS);
  }

  private async redispatchBackgroundedUploads() {
    const stalled = [...this.inFlightTasks.entries()].filter(([, entry]) => entry.createdWhileBackgrounded && !entry.redispatch && entry.uploadTask?.state === 'active');
    if (stalled.length === 0) {
      return;
    }
    stalled.forEach(([taskId]) => {
      const task = this.taskQueue.find(candidate => candidate.id === taskId);
      if (task?.type === 'observation') {
        task.interrupted = true;
      }
    });
    await this.flushChained();
    stalled.forEach(([taskId, entry]) => {
      this.logger.info({taskId}, 're-dispatching upload that was created while the app was backgrounded');
      entry.redispatch = true;
      entry.uploadTask?.cancel();
    });
  }

  // TODO: remove the background uploads kill switch once background uploads are stable in production.
  // This includes backgroundUploadsEnabled, its storage key, and every check that reads it.
  async setBackgroundUploadsEnabled(enabled: boolean) {
    await this.initialize();
    if (enabled === this.backgroundUploadsEnabled) {
      return;
    }
    this.logger.info({enabled}, 'background observation uploads toggled');
    this.backgroundUploadsEnabled = enabled;
    await AsyncStorage.setItem(ObservationUploader.BACKGROUND_UPLOADS_ENABLED_KEY, String(enabled));
    await this.flushChained();
  }

  isBackgroundUploadsEnabled(): boolean {
    return this.backgroundUploadsEnabled;
  }

  hasPendingWork(): boolean {
    return this.taskQueue.some(task => task.status === 'pending' || task.status === 'working');
  }

  setHandOffWindowActive(active: boolean) {
    this.handOffWindowActive = active;
  }

  isHandedOff(): boolean {
    const entries = [...this.inFlightTasks.values()];
    return this.runnableCandidates().length === 0 && entries.length > 0 && entries.every(entry => entry.uploadTask != null && entry.sessionType === 'background');
  }

  private sessionTypeFor(task: TaskQueueEntry): NetworkTaskSessionType {
    if (!this.backgroundUploadsEnabled) {
      return 'foreground';
    }
    if (task.type === 'observation' && this.handOffWindowActive && AppState.currentState === 'background' && !this.foregroundSessionFailures.has(task.id)) {
      return 'foreground';
    }
    return 'background';
  }

  private uploadRequestOptions(task: TaskQueueEntry): UploadRequestOptions {
    const sessionType = this.sessionTypeFor(task);
    const entry = this.inFlightTasks.get(task.id);
    if (entry) {
      entry.sessionType = sessionType;
    }
    return {
      sessionType,
      onUploadTaskCreated: (uploadTask: UploadTask) => {
        const current = this.inFlightTasks.get(task.id);
        if (current) {
          current.uploadTask = uploadTask;
          current.createdWhileBackgrounded = AppState.currentState === 'background';
        }
      },
    };
  }

  private async flush() {
    this.checkInitialized();
    this.logger.debug({queue: this.taskQueue}, 'flushing new task queue to disk');
    const state = this.getState();
    this.stateSubscribers.forEach(subscriber => subscriber(state));
    await AsyncStorage.setItem(ObservationUploader.TASK_QUEUE_KEY, JSON.stringify(this.taskQueue));
  }

  private flushChained(): Promise<void> {
    this.flushPromise = this.flushPromise.then(() => this.flush()).catch((error: unknown) => this.logger.error({error}, 'error flushing task queue to disk'));
    return this.flushPromise;
  }

  private scheduleRetry(task: TaskQueueEntry) {
    const delay = backoffTimeMs(task.attemptCount);
    if (delay > 0) {
      this.retryAt.set(task.id, Date.now() + delay);
    } else {
      this.retryAt.delete(task.id);
    }
  }

  private isNetworkGated(): boolean {
    return this.shouldGateOnNetwork() && this.offline;
  }

  private runnableCandidates(): TaskQueueEntry[] {
    return this.taskQueue.filter(
      task => task.status === 'pending' && !this.inFlightTasks.has(task.id) && !(isObservationTask(task) && this.taskQueue.some(child => child.parentId === task.id)),
    );
  }

  private nextRunnable(): TaskQueueEntry[] {
    const now = Date.now();
    return this.runnableCandidates().filter(task => (this.retryAt.get(task.id) ?? 0) <= now);
  }

  private hasRunnableWork(): boolean {
    return this.inFlightTasks.size > 0 || this.runnableCandidates().length > 0;
  }

  private resolveIdleWaiters() {
    const waiters = this.idleWaiters;
    this.idleWaiters = [];
    waiters.forEach(resolve => resolve());
  }

  private scheduleTaskQueueProcessing({skipBackoff = false}: {skipBackoff?: boolean} = {}) {
    this.checkInitialized();
    if (!this.hasRunnableWork()) {
      this.resolveIdleWaiters();
      return;
    }
    // TODO: remove imageAPIVersion once NAC v3 ships without the nac-api-v3 feature flag.
    if (this.isNetworkGated() || !this.imageAPIVersion) {
      return;
    }
    const candidates = this.runnableCandidates();
    if (candidates.length === 0) {
      return;
    }
    if (skipBackoff) {
      candidates.forEach(task => this.retryAt.delete(task.id));
    }
    const now = Date.now();
    const dueAt = Math.max(now, Math.min(...candidates.map(task => this.retryAt.get(task.id) ?? now)));
    if (this.pendingTaskQueueUpdate && this.pendingTaskQueueDueAt != null && this.pendingTaskQueueDueAt <= dueAt) {
      return;
    }
    if (this.pendingTaskQueueUpdate) {
      clearTimeout(this.pendingTaskQueueUpdate);
    }
    this.pendingTaskQueueDueAt = dueAt;
    this.pendingTaskQueueUpdate = setTimeout(() => void this.processTaskQueue(), dueAt - now);
    this.logger.debug({delayMs: dueAt - now, candidateCount: candidates.length}, 'scheduled task queue processing');
  }

  private async enqueueTasks(entries: TaskQueueEntry[]) {
    this.checkInitialized();
    this.logger.debug({entries}, 'enqueueTasks');
    this.taskQueue.push(...entries);
    entries.forEach(entry => this.scheduleRetry(entry));
    await this.flushChained();
    this.scheduleTaskQueueProcessing();
  }

  async submitObservation({
    apiPrefix,
    center_id,
    observationFormData: submittedFormData,
  }: {
    apiPrefix: string;
    center_id: AvalancheCenterID;
    observationFormData: ObservationFormData;
  }) {
    this.checkInitialized();
    try {
      const observationFormData = _.cloneDeep(submittedFormData);
      const {photoUsage, name} = observationFormData;

      const tasks: TaskQueueEntry[] = [];

      const observationTaskId = uuid.v4();

      observationFormData.images?.forEach(({image, caption}) => {
        this.addImageTask(tasks, image, caption, apiPrefix, center_id, observationFormData.location_name, observationTaskId, photoUsage, name);
      });

      observationFormData.avalanches.forEach((avalanche, index) => {
        avalanche.images?.forEach(({image, caption}) => {
          this.addImageTask(tasks, image, caption, apiPrefix, center_id, avalanche.location, observationTaskId, photoUsage, name, index);
        });
      });

      // Remove images from the observation form data since they're handled in separate tasks
      observationFormData.avalanches.forEach((avalanche, _) => {
        delete avalanche.images;
      });

      const url = `${apiPrefix}/obs/v1/public/observation/`;
      tasks.push({
        id: observationTaskId,
        type: 'observation',
        parentId: undefined,
        attemptCount: 0,
        status: 'pending',
        data: {
          // We don't persist images with the observation task, since they're already
          // encoded in individual image upload tasks
          formData: _.omit(observationFormData, 'images'),
          extraData: {
            url,
            center_id,
            observer_type: 'public',
            media: [],
          },
        },
      });

      for (const task of tasks.filter(isImageTask)) {
        await this.copyImageIntoUploads(task, task.data.image.uri);
      }

      await this.enqueueTasks(tasks);

      return observationTaskId;
    } catch (error) {
      this.logger.error({error}, 'error submitting observation');
      throw error;
    }
  }

  private addImageTask = (
    tasks: TaskQueueEntry[],
    image: ImagePickerAssetSchema,
    caption: string | undefined,
    apiPrefix: string,
    center_id: AvalancheCenterID,
    locationName: string,
    observationTaskId: string,
    photoUsage: MediaUsage,
    name: string,
    avalancheIndex?: number,
  ) => {
    tasks.push({
      id: uuid.v4(),
      parentId: observationTaskId,
      avalancheId: avalancheIndex,
      attemptCount: 0,
      type: 'image',
      status: 'pending',
      data: {
        apiPrefix: apiPrefix,
        image: {
          uri: image.uri,
          width: image.width,
          height: image.height,
          exif: image.exif
            ? {
                Orientation: typeof image.exif.Orientation === 'string' || typeof image.exif.Orientation === 'number' ? image.exif.Orientation : undefined,
                DateTimeOriginal: typeof image.exif.DateTimeOriginal === 'string' ? image.exif.DateTimeOriginal : undefined,
              }
            : undefined,
        },
        caption,
        name: name ?? '',
        title: `Public Observation: ${locationName}`,
        center_id: center_id,
        photoUsage: photoUsage ?? MediaUsage.Credit,
      },
    });
  };

  private async processTaskQueue({skip}: {skip?: ReadonlySet<string>} = {}) {
    if (this.pendingTaskQueueUpdate) {
      clearTimeout(this.pendingTaskQueueUpdate);
    }
    this.pendingTaskQueueUpdate = null;
    this.pendingTaskQueueDueAt = null;
    this.logger.debug({queue: this.taskQueue}, 'processTaskQueue');

    const imageAPIVersion = this.imageAPIVersion;
    if (!imageAPIVersion) {
      return;
    }
    const generation = this.generation;
    const reserved = this.isNetworkGated() ? [] : this.nextRunnable().filter(task => !skip?.has(task.id));
    reserved.forEach(task => {
      task.status = 'working';
      task.attemptCount++;
      this.retryAt.delete(task.id);
      this.inFlightTasks.set(task.id, {generation});
    });

    if (reserved.length > 0) {
      await this.flushChained();
    }

    const runners = reserved
      .filter(task => {
        const stale = generation !== this.generation || !this.taskQueue.includes(task);
        if (stale) {
          this.inFlightTasks.delete(task.id);
        }
        return !stale;
      })
      .map(task => this.runTask(task, generation, imageAPIVersion));
    await Promise.allSettled(runners);

    this.logger.debug({taskCount: this.taskQueue.length}, 'processTaskQueue end');
    this.scheduleTaskQueueProcessing();
  }

  private async runTask(task: TaskQueueEntry, generation: number, imageAPIVersion: NACApiVersion) {
    let completion: ObservationCompletion | null = null;
    try {
      switch (task.type) {
        case 'image': {
          const mediaItem = await uploadImage(task, imageAPIVersion, this.uploadRequestOptions(task));
          if (generation === this.generation) {
            this.attachMediaToParent(task, mediaItem);
          }
          break;
        }
        case 'observation': {
          const existingObservationId = await this.findDuplicateOfInterruptedUpload(task);
          if (existingObservationId) {
            this.logger.info({taskId: task.id, existingObservationId}, 'observation was already posted before the app was interrupted, skipping upload');
            completion = this.completedObservation(task, 'deduped', existingObservationId);
            break;
          }
          const response = await uploadObservation(task, this.uploadRequestOptions(task));
          const serverObservationId = typeof response?.id === 'string' ? response.id : undefined;
          if (!serverObservationId) {
            this.logger.warn({taskId: task.id}, 'observation upload response did not include an id');
          }
          completion = this.completedObservation(task, 'success', serverObservationId);
          break;
        }
      }
      if (generation === this.generation) {
        this.logger.debug({task}, `processed task queue entry successfully`);
        this.removeTask(task.id);
        task.status = 'success';
        this.completedTasks.push(task);
      }
    } catch (error) {
      if (generation === this.generation) {
        if (nativeUploadErrorCode(error) === UPLOAD_CANCELLED && this.inFlightTasks.get(task.id)?.redispatch) {
          task.status = 'pending';
          task.attemptCount = Math.max(0, task.attemptCount - 1);
          this.retryAt.delete(task.id);
        } else if (isRetryableError(error)) {
          this.logger.warn({error: filterLoggedData(error), task}, `transient error processing task queue entry. it will be retried.`);
          task.status = 'pending';
          if (this.backgroundUploadsEnabled && this.inFlightTasks.get(task.id)?.sessionType === 'foreground') {
            this.foregroundSessionFailures.add(task.id);
          }
          if (this.shouldRetryImmediately(error)) {
            this.retryAt.delete(task.id);
          } else {
            this.scheduleRetry(task);
          }
        } else {
          this.logger.error({error: filterLoggedData(error), task}, `fatal error processing task queue entry. it will not be retried.`);
          this.removeTask(task.id);
          task.status = 'error';
          this.completedTasks.push(task);
          if (task.type === 'observation') {
            completion = this.completedObservation(task, 'error');
          } else {
            this.recordDroppedImage(task);
          }
        }
      }
    } finally {
      this.inFlightTasks.delete(task.id);
      if (task.status === 'working') {
        task.status = 'pending';
        this.scheduleRetry(task);
      }
      if (generation === this.generation) {
        await this.flushChained();
        if (completion) {
          this.recordCompletion(completion);
        }
      }
      this.scheduleTaskQueueProcessing();
    }
  }

  private async findDuplicateOfInterruptedUpload(task: ObservationTask): Promise<string | null> {
    if (!task.interrupted) {
      return null;
    }
    const {status, private: isPrivate} = task.data.formData;
    if (status !== 'published' || isPrivate) {
      this.logger.warn({taskId: task.id}, 'retrying an interrupted upload that cannot be checked for a duplicate');
      task.interrupted = false;
      return null;
    }
    if (this.offline) {
      throw new DedupeCheckError(new Error('offline'));
    }
    try {
      const existingObservationId = await findExistingObservation(task);
      task.interrupted = false;
      return existingObservationId;
    } catch (error) {
      task.dedupeAttempts = (task.dedupeAttempts ?? 0) + 1;
      if (task.dedupeAttempts < MAX_DEDUPE_ATTEMPTS) {
        throw error;
      }
      this.logger.warn({error, taskId: task.id}, 'giving up on checking for a duplicate observation, posting anyway');
      task.interrupted = false;
      return null;
    }
  }

  private shouldRetryImmediately(error: unknown): boolean {
    return Platform.OS === 'ios' && this.backgroundUploadsEnabled && AppState.currentState === 'background' && nativeUploadErrorCode(error) === UNABLE_TO_UPLOAD;
  }

  private completedObservation(task: ObservationTask, outcome: ObservationCompletion['outcome'], serverObservationId?: string): ObservationCompletion {
    return {
      taskId: task.id,
      centerId: task.data.extraData.center_id,
      outcome,
      serverObservationId,
      droppedImageCount: task.droppedImageCount ?? 0,
      completedAt: new Date().toISOString(),
      locationName: task.data.formData.location_name,
      isViewable: task.data.formData.status === 'published' && !task.data.formData.private,
    };
  }

  private recordDroppedImage(task: ImageTask) {
    const parentTask = this.taskQueue.find(candidate => candidate.id === task.parentId);
    if (parentTask?.type === 'observation') {
      parentTask.droppedImageCount = (parentTask.droppedImageCount ?? 0) + 1;
    }
  }

  private recordCompletion(completion: ObservationCompletion) {
    this.outcomes.set(completion.taskId, completion);
    const waiters = this.outcomeWaiters.get(completion.taskId) ?? [];
    this.outcomeWaiters.delete(completion.taskId);
    waiters.forEach(resolve => resolve(completion));
    const meta: CompletionMeta = {hadWaiter: waiters.length > 0};
    this.completionSubscribers.forEach(subscriber => {
      try {
        subscriber(completion, meta);
      } catch (error) {
        this.logger.error({error, taskId: completion.taskId}, 'observation completion subscriber failed');
      }
    });
    this.completionsPromise = this.completionsPromise
      .then(async () => {
        const recent = await this.getRecentCompletions();
        await AsyncStorage.setItem(ObservationUploader.COMPLETIONS_KEY, JSON.stringify([completion, ...recent].slice(0, MAX_PERSISTED_COMPLETIONS)));
      })
      .catch((error: unknown) => this.logger.error({error}, 'error persisting observation completion'));
  }

  onObservationCompleted(callback: CompletionSubscriber): () => void {
    this.completionSubscribers.push(callback);
    return () => {
      this.completionSubscribers = this.completionSubscribers.filter(subscriber => subscriber !== callback);
    };
  }

  awaitObservationOutcome(taskId: string): Promise<ObservationCompletion> {
    const known = this.outcomes.get(taskId);
    if (known) {
      return Promise.resolve(known);
    }
    return new Promise(resolve => {
      this.outcomeWaiters.set(taskId, [...(this.outcomeWaiters.get(taskId) ?? []), resolve]);
    });
  }

  async getRecentCompletions(): Promise<ObservationCompletion[]> {
    const parsed = observationCompletionsSchema.safeParse(JSON.parse((await AsyncStorage.getItem(ObservationUploader.COMPLETIONS_KEY)) || '[]'));
    if (!parsed.success) {
      this.logger.warn({error: parsed.error}, 'failed to parse recent observation completions');
      return [];
    }
    return parsed.data;
  }

  private attachMediaToParent(task: ImageTask, mediaItem: MediaItem) {
    const parentTask = this.taskQueue.find(candidate => candidate.id === task.parentId);
    if (!parentTask || parentTask.type !== 'observation') {
      this.logger.warn({task, parentTask, queue: this.taskQueue}, `Unexpected: image task has no parent observation task`);
    } else if (task.avalancheId != null && parentTask.data.formData.avalanches.length > task.avalancheId) {
      parentTask.data.formData.avalanches[task.avalancheId].media.push(mediaItem);
    } else {
      parentTask.data.extraData.media.push(mediaItem);
    }
  }

  private removeTask(taskId: string) {
    const index = this.taskQueue.findIndex(task => task.id === taskId);
    if (index >= 0) {
      const [removed] = this.taskQueue.splice(index, 1);
      deleteTaskFiles(removed.id, isImageTask(removed) ? removed.imageFile : undefined);
    }
    this.retryAt.delete(taskId);
    this.foregroundSessionFailures.delete(taskId);
  }

  private findTaskById(taskId: string) {
    return this.completedTasks.find(t => t.id === taskId) || this.taskQueue.find(t => t.id === taskId);
  }

  private findTasksByParentId(taskId: string) {
    return [...this.completedTasks.filter(t => t.parentId === taskId), ...this.taskQueue.filter(t => t.parentId === taskId)];
  }

  private setTaskStatus(taskId: string, status: TaskStatus, updateChildren = true) {
    const task = this.findTaskById(taskId);

    if (!task) {
      this.logger.warn({taskId, status}, 'Unable to update task status - task not found');
      return false;
    } else if (task.status === 'working') {
      this.logger.warn({taskId, status}, 'Unable to update task status - task is in progress');
      return false;
    } else if (task.status === 'error' || task.status === 'success') {
      this.logger.warn({taskId, status}, 'Unable to update task status - task has finished');
      return false;
    }

    task.status = status;

    if (updateChildren) {
      this.findTasksByParentId(taskId).map(t => this.setTaskStatus(t.id, status, updateChildren));
    }

    return true;
  }

  pauseUpload(observationId: string, pauseImages = true) {
    this.setTaskStatus(observationId, 'paused', pauseImages);
    void this.flushChained();
    this.scheduleTaskQueueProcessing();
  }

  resumeUpload(observationId: string, resumeImages = true) {
    this.setTaskStatus(observationId, 'pending', resumeImages);
    void this.flushChained();
    this.scheduleTaskQueueProcessing();
  }

  waitUntilIdle(): Promise<void> {
    if (!this.hasRunnableWork()) {
      return Promise.resolve();
    }
    return new Promise(resolve => this.idleWaiters.push(resolve));
  }

  async drainQueue({deadlineMs, maxOfflineMs, untilHandedOff = false}: {deadlineMs: number; maxOfflineMs?: number; untilHandedOff?: boolean}): Promise<'idle' | 'remaining'> {
    await this.initialize();
    this.scheduleTaskQueueProcessing({skipBackoff: true});
    return new Promise(resolve => {
      const finish = (result: 'idle' | 'remaining') => {
        clearTimeout(deadline);
        clearInterval(offlineCheck);
        clearInterval(handOffCheck);
        resolve(result);
      };
      const deadline = setTimeout(() => finish('remaining'), deadlineMs);
      const offlineCheck = setInterval(() => {
        if (maxOfflineMs != null && this.isNetworkGated() && this.offlineSince != null && Date.now() - this.offlineSince >= maxOfflineMs) {
          finish('remaining');
        }
      }, OFFLINE_CHECK_INTERVAL_MS);
      const handOffCheck = setInterval(() => {
        if (untilHandedOff && this.isHandedOff()) {
          finish('remaining');
        }
      }, HAND_OFF_CHECK_INTERVAL_MS);
      void this.waitUntilIdle().then(() => finish('idle'));
    });
  }

  async drainOnce(): Promise<void> {
    await this.initialize();
    const attempted = new Set<string>();
    while (!this.isNetworkGated()) {
      const pending = this.nextRunnable().filter(task => !attempted.has(task.id));
      if (pending.length === 0) {
        return;
      }
      const skip = new Set(attempted);
      pending.forEach(task => attempted.add(task.id));
      await this.processTaskQueue({skip});
    }
  }

  private getObservationFragment(observationTask: ObservationTask): ObservationFragment {
    const observation = observationTask.data.formData;
    return {
      id: observationTask.id,
      observerType: PartnerType.Public,
      name: observation.name,
      startDate: format(observation.start_date, 'yyyy-MM-dd'),
      locationPoint: observation.location_point,
      locationName: observation.location_name,
      instability: observation.instability,
      observationSummary: observation.observation_summary,
      media: this.taskQueue
        .filter(t => t.parentId === observationTask.id)
        .filter(isImageTask)
        .map(t => {
          const uri = t.imageFile ? getUploadFile(t.imageFile).uri : t.data.image.uri;
          return {
            type: MediaType.Image,
            caption: null,
            url: {
              original: uri,
              large: uri,
              medium: uri,
              thumbnail: uri,
            },
          };
        }),
    };
  }

  getUploadStatus(observationId: string): UploadStatus | null {
    const task = this.findTaskById(observationId);
    if (!task) {
      this.logger.warn(`getUploadStatus: No task found with id ${observationId}`);
      return null;
    }
    return {
      networkStatus: this.offline ? 'offline' : 'online',
      observation: {
        status: task.status,
        attemptCount: task.attemptCount,
      },
      images: this.findTasksByParentId(observationId).map(t => ({
        status: t.status,
        attemptCount: t.attemptCount,
      })),
    };
  }

  getPendingObservations(): ObservationFragmentWithStatus[] {
    return this.taskQueue
      .filter(isObservationTask)
      .map(observationTask => ({
        status: this.getUploadStatus(observationTask.id),
        observation: this.getObservationFragment(observationTask),
      }))
      .filter((result): result is ObservationFragmentWithStatus => result.status != null);
  }

  async resetTaskQueue() {
    this.logger.debug('resetTaskQueue');
    this.checkInitialized();
    this.generation++;
    this.inFlightTasks.forEach(entry => entry.uploadTask?.cancel());
    this.taskQueue.forEach(task => deleteTaskFiles(task.id, isImageTask(task) ? task.imageFile : undefined));
    this.taskQueue = [];
    this.retryAt.clear();
    this.inFlightTasks.clear();
    await this.flushChained();
    this.scheduleTaskQueueProcessing();
  }

  subscribeToStateUpdates(callback: StateSubscriber) {
    this.checkInitialized();
    this.stateSubscribers.push(callback);
  }

  unsubscribeFromStateUpdates(callback: StateSubscriber) {
    this.checkInitialized();
    this.stateSubscribers = this.stateSubscribers.filter(subscriber => subscriber !== callback);
  }

  getState(): UploaderState {
    // The `map` call is because tsc needs a little help to grok the type of the filter expression
    const observationTasks = this.taskQueue.filter(isObservationTask);
    const imageTasks = this.taskQueue.filter(isImageTask);

    const observations: UploaderState['observations'] = observationTasks.map(obsTask => ({
      ...obsTask,
      images: imageTasks.filter(imageTask => imageTask.parentId === obsTask.id),
    }));
    const stats: UploaderState = {
      networkStatus: this.offline ? 'offline' : 'online',
      observations,
    };
    return stats;
  }
}

const uploader: ObservationUploader = new ObservationUploader();
void uploader.initialize();
export const getUploader = () => {
  return uploader;
};
