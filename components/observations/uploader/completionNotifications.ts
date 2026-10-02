import * as Notifications from 'expo-notifications';
import {AppState, AppStateStatus, Platform} from 'react-native';

import Toast from 'components/content/ToastRoot';
import {CompletionMeta, ObservationUploader, getUploader} from 'components/observations/uploader/ObservationsUploader';
import {ObservationCompletion} from 'components/observations/uploader/Task';
import {logger} from 'logger';

export const OBSERVATION_UPLOAD_NOTIFICATION_KIND = 'observation-upload';
export const OBSERVATION_UPLOADS_CHANNEL_ID = 'observation-uploads';
const SETTLE_TIMEOUT_MS = 3_000;

const SHOW_NOTIFICATION: Notifications.NotificationBehavior = {shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false};
const HIDE_NOTIFICATION: Notifications.NotificationBehavior = {shouldShowBanner: false, shouldShowList: false, shouldPlaySound: false, shouldSetBadge: false};

export interface CompletionMessage {
  title: string;
  body: string;
  toastText: string;
  succeeded: boolean;
  observationId?: string;
}

let channelPromise: Promise<void> | null = null;
let permissionGranted: boolean | null = null;
const setUpUploaders = new WeakSet<ObservationUploader>();
const pendingPosts = new Set<Promise<void>>();

export const ensureNotificationChannel = (): Promise<void> => {
  if (Platform.OS !== 'android') {
    return Promise.resolve();
  }
  channelPromise ??= Notifications.setNotificationChannelAsync(OBSERVATION_UPLOADS_CHANNEL_ID, {
    name: 'Observation uploads',
    importance: Notifications.AndroidImportance.DEFAULT,
  })
    .then(() => undefined)
    .catch((error: unknown) => {
      channelPromise = null;
      throw error;
    });
  return channelPromise;
};

export const requestNotificationPermission = async (): Promise<void> => {
  try {
    await ensureNotificationChannel();
    let permissions = await Notifications.getPermissionsAsync();
    if (!permissions.granted && permissions.canAskAgain) {
      permissions = await Notifications.requestPermissionsAsync({ios: {allowAlert: true, allowSound: true, allowBadge: false}});
    }
    permissionGranted = permissions.granted;
  } catch (error) {
    logger.error({error}, 'error requesting notification permission');
  }
};

const isPermissionGranted = async (): Promise<boolean> => {
  if (permissionGranted === null) {
    permissionGranted = (await Notifications.getPermissionsAsync()).granted;
  }
  return permissionGranted;
};

const photosNote = (droppedImageCount: number): string => {
  if (droppedImageCount === 0) {
    return '';
  }
  return droppedImageCount === 1 ? " 1 photo couldn't be uploaded." : ` ${droppedImageCount} photos couldn't be uploaded.`;
};

export const completionMessage = (completion: ObservationCompletion): CompletionMessage => {
  const location = completion.locationName?.trim();
  const subject = location ? `Your observation at ${location}` : 'Your observation';
  if (completion.outcome === 'error') {
    const body = `${subject} couldn't be uploaded.`;
    return {title: 'Observation not posted', body, toastText: body, succeeded: false};
  }
  const photos = photosNote(completion.droppedImageCount);
  const observationId = completion.isViewable ? completion.serverObservationId : undefined;
  if (observationId) {
    return {
      title: 'Observation posted',
      body: `${subject} has been posted. Tap to view it.${photos}`,
      toastText: `${subject} has been posted.${photos}`,
      succeeded: true,
      observationId,
    };
  }
  const body = `${subject} has been submitted.${photos}`;
  return {title: 'Observation posted', body, toastText: body, succeeded: true};
};

const postCompletion = async (completion: ObservationCompletion, meta: CompletionMeta): Promise<void> => {
  const active = AppState.currentState === 'active';
  if (active && meta.hadWaiter) {
    return;
  }
  const message = completionMessage(completion);
  if (active) {
    Toast.show({type: message.succeeded ? 'success' : 'error', text1: message.toastText, position: 'bottom'});
    return;
  }
  if (!(await isPermissionGranted())) {
    logger.debug({taskId: completion.taskId}, 'notification permission not granted, skipping observation completion notification');
    return;
  }
  await ensureNotificationChannel();
  await Notifications.scheduleNotificationAsync({
    identifier: completion.taskId,
    content: {
      title: message.title,
      body: message.body,
      data: {kind: OBSERVATION_UPLOAD_NOTIFICATION_KIND, centerId: completion.centerId, ...(message.observationId ? {observationId: message.observationId} : {})},
    },
    trigger: Platform.OS === 'android' ? {channelId: OBSERVATION_UPLOADS_CHANNEL_ID} : null,
  });
};

const track = (post: Promise<void>) => {
  pendingPosts.add(post);
  void post.finally(() => pendingPosts.delete(post));
};

export const whenCompletionNotificationsSettled = async (timeoutMs: number = SETTLE_TIMEOUT_MS): Promise<void> => {
  if (pendingPosts.size === 0) {
    return;
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<void>(resolve => {
    timer = setTimeout(resolve, timeoutMs);
  });
  await Promise.race([Promise.all(pendingPosts), timeout]);
  clearTimeout(timer);
};

const isObservationUploadNotification = (notification: Notifications.Notification): boolean => notification.request.content.data?.kind === OBSERVATION_UPLOAD_NOTIFICATION_KIND;

export const setUpCompletionNotifications = (uploader: ObservationUploader = getUploader()) => {
  if (setUpUploaders.has(uploader)) {
    return;
  }
  setUpUploaders.add(uploader);
  Notifications.setNotificationHandler({
    handleNotification: notification => Promise.resolve(isObservationUploadNotification(notification) ? SHOW_NOTIFICATION : HIDE_NOTIFICATION),
  });
  AppState.addEventListener('change', (status: AppStateStatus) => {
    if (status === 'active') {
      permissionGranted = null;
    }
  });
  uploader.onObservationCompleted((completion, meta) => {
    track(postCompletion(completion, meta).catch((error: unknown) => logger.error({error, taskId: completion.taskId}, 'error posting observation completion notification')));
  });
};
