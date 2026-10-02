import type {CompletionMeta, ObservationUploader} from 'components/observations/uploader/ObservationsUploader';
import type {ObservationCompletion} from 'components/observations/uploader/Task';

type CompletionNotificationsModule = typeof import('components/observations/uploader/completionNotifications');
type NotificationsModule = {
  getPermissionsAsync: jest.Mock;
  requestPermissionsAsync: jest.Mock;
  setNotificationChannelAsync: jest.Mock;
  scheduleNotificationAsync: jest.Mock;
  setNotificationHandler: jest.Mock;
};
type ReactNativeModule = typeof import('react-native');
type CompletionSubscriber = (completion: ObservationCompletion, meta: CompletionMeta) => void;

const completion = (overrides: Partial<ObservationCompletion> = {}): ObservationCompletion => ({
  taskId: 'task-1',
  centerId: 'NWAC',
  outcome: 'success',
  serverObservationId: 'observation-1',
  droppedImageCount: 0,
  completedAt: '2026-01-01T00:00:00.000Z',
  locationName: 'Snoqualmie Pass',
  isViewable: true,
  ...overrides,
});

const granted = {status: 'granted', granted: true, canAskAgain: true, expires: 'never'};
const denied = {status: 'denied', granted: false, canAskAgain: false, expires: 'never'};
const undetermined = {status: 'undetermined', granted: false, canAskAgain: true, expires: 'never'};
const androidNotYetAsked = {status: 'denied', granted: false, canAskAgain: true, expires: 'never'};

describe('completion notifications', () => {
  let module: CompletionNotificationsModule;
  let notifications: NotificationsModule;
  let reactNative: ReactNativeModule;
  let showToast: jest.Mock;
  let subscriber: CompletionSubscriber;
  let onObservationCompleted: jest.Mock;
  let uploader: ObservationUploader;

  const setPlatform = (os: 'ios' | 'android') => Object.defineProperty(reactNative.Platform, 'OS', {value: os, configurable: true});
  const setAppState = (appState: string | null) => Object.defineProperty(reactNative.AppState, 'currentState', {value: appState, configurable: true, writable: true});

  const setUp = () => {
    onObservationCompleted = jest.fn((callback: CompletionSubscriber) => {
      subscriber = callback;
      return () => undefined;
    });
    uploader = {onObservationCompleted} as unknown as ObservationUploader;
    module.setUpCompletionNotifications(uploader);
  };

  const complete = async (value: ObservationCompletion, meta: CompletionMeta = {hadWaiter: false}) => {
    subscriber(value, meta);
    await module.whenCompletionNotificationsSettled();
  };

  beforeEach(() => {
    jest.isolateModules(() => {
      /* eslint-disable @typescript-eslint/no-require-imports */
      reactNative = require('react-native') as ReactNativeModule;
      notifications = require('expo-notifications') as NotificationsModule;
      showToast = (require('components/content/ToastRoot') as {default: {show: jest.Mock}}).default.show = jest.fn();
      module = require('components/observations/uploader/completionNotifications') as CompletionNotificationsModule;
      /* eslint-enable @typescript-eslint/no-require-imports */
    });
    jest.clearAllMocks();
    notifications.getPermissionsAsync.mockResolvedValue(granted);
    notifications.requestPermissionsAsync.mockResolvedValue(granted);
    setPlatform('ios');
    setAppState('background');
    setUp();
  });

  describe('when the app is in the background', () => {
    it('posts a notification that links to the posted observation', async () => {
      await complete(completion());

      expect(notifications.scheduleNotificationAsync).toHaveBeenCalledWith({
        identifier: 'task-1',
        content: {
          title: 'Observation posted',
          body: 'Your observation at Snoqualmie Pass has been posted. Tap to view it.',
          data: {kind: 'observation-upload', centerId: 'NWAC', observationId: 'observation-1'},
        },
        trigger: null,
      });
    });

    it('posts on the observation uploads channel on Android, creating it first', async () => {
      setPlatform('android');

      await complete(completion());

      expect(notifications.setNotificationChannelAsync).toHaveBeenCalledWith('observation-uploads', expect.objectContaining({name: 'Observation uploads'}));
      expect(notifications.setNotificationChannelAsync.mock.invocationCallOrder[0]).toBeLessThan(notifications.scheduleNotificationAsync.mock.invocationCallOrder[0]);
      expect(notifications.scheduleNotificationAsync).toHaveBeenCalledWith(expect.objectContaining({trigger: {channelId: 'observation-uploads'}}));
    });

    it('treats an unknown app state as the background', async () => {
      setAppState(null);

      await complete(completion());

      expect(notifications.scheduleNotificationAsync).toHaveBeenCalled();
    });

    it('notifies even when a form was waiting, since its toast is not visible', async () => {
      await complete(completion(), {hadWaiter: true});

      expect(notifications.scheduleNotificationAsync).toHaveBeenCalled();
      expect(showToast).not.toHaveBeenCalled();
    });

    it('skips the notification when permission is not granted', async () => {
      notifications.getPermissionsAsync.mockResolvedValue(denied);

      await complete(completion());

      expect(notifications.scheduleNotificationAsync).not.toHaveBeenCalled();
    });

    it('never lets a scheduling error reach the uploader', async () => {
      notifications.scheduleNotificationAsync.mockRejectedValue(new Error('boom'));

      expect(() => subscriber(completion(), {hadWaiter: false})).not.toThrow();
      await expect(module.whenCompletionNotificationsSettled()).resolves.toBeUndefined();
    });
  });

  describe('when the app is active', () => {
    beforeEach(() => setAppState('active'));

    it('does nothing when the form is showing the outcome', async () => {
      await complete(completion(), {hadWaiter: true});

      expect(notifications.scheduleNotificationAsync).not.toHaveBeenCalled();
      expect(showToast).not.toHaveBeenCalled();
    });

    it('shows a toast when no form is waiting', async () => {
      await complete(completion());

      expect(showToast).toHaveBeenCalledWith({type: 'success', text1: 'Your observation at Snoqualmie Pass has been posted.', position: 'bottom'});
      expect(notifications.scheduleNotificationAsync).not.toHaveBeenCalled();
    });

    it('shows an error toast for a failed upload', async () => {
      await complete(completion({outcome: 'error', serverObservationId: undefined}));

      expect(showToast).toHaveBeenCalledWith({type: 'error', text1: "Your observation at Snoqualmie Pass couldn't be uploaded.", position: 'bottom'});
    });
  });

  describe('completionMessage', () => {
    it('describes a posted observation', () => {
      expect(module.completionMessage(completion())).toEqual({
        title: 'Observation posted',
        body: 'Your observation at Snoqualmie Pass has been posted. Tap to view it.',
        toastText: 'Your observation at Snoqualmie Pass has been posted.',
        succeeded: true,
        observationId: 'observation-1',
      });
    });

    it('treats a deduped observation like a posted one', () => {
      expect(module.completionMessage(completion({outcome: 'deduped'}))).toMatchObject({title: 'Observation posted', observationId: 'observation-1'});
    });

    it('mentions a single dropped photo', () => {
      expect(module.completionMessage(completion({droppedImageCount: 1})).body).toBe(
        "Your observation at Snoqualmie Pass has been posted. Tap to view it. 1 photo couldn't be uploaded.",
      );
    });

    it('mentions several dropped photos', () => {
      expect(module.completionMessage(completion({droppedImageCount: 3})).body).toBe(
        "Your observation at Snoqualmie Pass has been posted. Tap to view it. 3 photos couldn't be uploaded.",
      );
    });

    it('does not link to an observation that is not publicly viewable', () => {
      const message = module.completionMessage(completion({isViewable: false}));

      expect(message.body).toBe('Your observation at Snoqualmie Pass has been submitted.');
      expect(message.observationId).toBeUndefined();
    });

    it('does not link to an observation without a server id', () => {
      const message = module.completionMessage(completion({serverObservationId: undefined}));

      expect(message.body).toBe('Your observation at Snoqualmie Pass has been submitted.');
      expect(message.observationId).toBeUndefined();
    });

    it('leaves out a blank location', () => {
      expect(module.completionMessage(completion({locationName: '  '})).body).toBe('Your observation has been posted. Tap to view it.');
    });

    it('describes a failed upload', () => {
      expect(module.completionMessage(completion({outcome: 'error', serverObservationId: undefined}))).toEqual({
        title: 'Observation not posted',
        body: "Your observation at Snoqualmie Pass couldn't be uploaded.",
        toastText: "Your observation at Snoqualmie Pass couldn't be uploaded.",
        succeeded: false,
      });
    });
  });

  describe('setUpCompletionNotifications', () => {
    it('subscribes to an uploader only once', () => {
      module.setUpCompletionNotifications(uploader);

      expect(onObservationCompleted).toHaveBeenCalledTimes(1);
    });

    it('only shows observation upload notifications in the foreground', async () => {
      const [{handleNotification}] = notifications.setNotificationHandler.mock.calls[0] as [{handleNotification: (notification: unknown) => Promise<{shouldShowBanner: boolean}>}];
      const notification = (data: object) => ({request: {content: {data}}});

      await expect(handleNotification(notification({kind: 'observation-upload'}))).resolves.toMatchObject({shouldShowBanner: true});
      await expect(handleNotification(notification({kind: 'something-else'}))).resolves.toMatchObject({shouldShowBanner: false});
    });
  });

  describe('requestNotificationPermission', () => {
    it('asks when the user has not decided yet', async () => {
      notifications.getPermissionsAsync.mockResolvedValue(undetermined);

      await module.requestNotificationPermission();

      expect(notifications.requestPermissionsAsync).toHaveBeenCalledWith({ios: {allowAlert: true, allowSound: true, allowBadge: false}});
    });

    it('asks on Android, which reports a permission it has not asked for yet as denied', async () => {
      setPlatform('android');
      notifications.getPermissionsAsync.mockResolvedValue(androidNotYetAsked);

      await module.requestNotificationPermission();

      expect(notifications.requestPermissionsAsync).toHaveBeenCalled();
    });

    it('does not ask again once the user has decided', async () => {
      notifications.getPermissionsAsync.mockResolvedValue(denied);

      await module.requestNotificationPermission();

      expect(notifications.requestPermissionsAsync).not.toHaveBeenCalled();
    });

    it('creates the Android channel before asking', async () => {
      setPlatform('android');
      notifications.getPermissionsAsync.mockResolvedValue(undetermined);

      await module.requestNotificationPermission();

      expect(notifications.setNotificationChannelAsync.mock.invocationCallOrder[0]).toBeLessThan(notifications.requestPermissionsAsync.mock.invocationCallOrder[0]);
    });
  });
});
