jest.mock('expo-task-manager', () => ({getTaskOptionsAsync: jest.fn()}));
jest.mock('expo-background-task', () => ({registerTaskAsync: jest.fn(() => Promise.resolve()), unregisterTaskAsync: jest.fn(() => Promise.resolve())}));

import * as BackgroundTask from 'expo-background-task';
import * as TaskManager from 'expo-task-manager';
import {AppState} from 'react-native';

import {registerBackgroundTask, runBackgroundTaskRegistration} from 'utils/backgroundTasks';

const getTaskOptionsAsync = TaskManager.getTaskOptionsAsync as jest.Mock;
const registerTaskAsync = BackgroundTask.registerTaskAsync as jest.Mock;
const unregisterTaskAsync = BackgroundTask.unregisterTaskAsync as jest.Mock;

const originalAppState: unknown = AppState.currentState;
const setAppState = (state: unknown) => Object.defineProperty(AppState, 'currentState', {value: state, configurable: true, writable: true});

describe('registerBackgroundTask', () => {
  afterEach(() => {
    jest.clearAllMocks();
    setAppState(originalAppState);
  });

  it('re-registers a task that was saved with a different interval', async () => {
    setAppState('active');
    getTaskOptionsAsync.mockResolvedValue({minimumInterval: 900});

    await registerBackgroundTask('cache', 15);

    expect(unregisterTaskAsync).toHaveBeenCalledWith('cache');
    expect(registerTaskAsync).toHaveBeenCalledWith('cache', {minimumInterval: 15});
    expect(unregisterTaskAsync.mock.invocationCallOrder[0]).toBeLessThan(registerTaskAsync.mock.invocationCallOrder[0]);
  });

  it('registers a task that is not registered yet', async () => {
    setAppState('active');
    getTaskOptionsAsync.mockResolvedValue(null);

    await registerBackgroundTask('cache', 15);

    expect(unregisterTaskAsync).not.toHaveBeenCalled();
    expect(registerTaskAsync).toHaveBeenCalledWith('cache', {minimumInterval: 15});
  });

  it('leaves a task with the right interval alone', async () => {
    setAppState('active');
    getTaskOptionsAsync.mockResolvedValue({minimumInterval: 15});

    await registerBackgroundTask('cache', 15);

    expect(unregisterTaskAsync).not.toHaveBeenCalled();
  });

  it('never unregisters during a background launch', async () => {
    setAppState('background');

    await registerBackgroundTask('cache', 15);

    expect(getTaskOptionsAsync).not.toHaveBeenCalled();
    expect(unregisterTaskAsync).not.toHaveBeenCalled();
    expect(registerTaskAsync).toHaveBeenCalledWith('cache', {minimumInterval: 15});
  });
});

describe('runBackgroundTaskRegistration', () => {
  it('runs operations one at a time and keeps going after a failure', async () => {
    const order: string[] = [];

    void runBackgroundTaskRegistration(() => Promise.reject(new Error('boom')));
    void runBackgroundTaskRegistration(async () => {
      await Promise.resolve();
      order.push('first');
    });
    await runBackgroundTaskRegistration(() => {
      order.push('second');
      return Promise.resolve();
    });

    expect(order).toEqual(['first', 'second']);
  });
});
