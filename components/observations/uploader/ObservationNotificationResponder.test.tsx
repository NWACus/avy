const mockSetIsInNoCenterExperience = jest.fn();
const mockMapPersistence = {isInNoCenterExperience: false, mapPersistenceLoaded: true, setIsInNoCenterExperience: mockSetIsInNoCenterExperience};

jest.mock('MapPersistence', () => ({useMapPersistence: () => mockMapPersistence}));
jest.mock('Preferences', () => ({usePreferences: () => ({preferences: {center: 'NWAC'}})}));
jest.mock('components/observations/uploader/completionNotifications', () => ({OBSERVATION_UPLOAD_NOTIFICATION_KIND: 'observation-upload'}));

import {NavigationContainerRefWithCurrent} from '@react-navigation/native';
import {render} from '@testing-library/react-native';
import * as Notifications from 'expo-notifications';
import React from 'react';

import {ObservationNotificationResponder} from 'components/observations/uploader/ObservationNotificationResponder';

const useLastNotificationResponse = Notifications.useLastNotificationResponse as jest.Mock;
const clearLastNotificationResponse = Notifications.clearLastNotificationResponse as jest.Mock;

const response = (data: object, {identifier = 'task-1', actionIdentifier = Notifications.DEFAULT_ACTION_IDENTIFIER} = {}) => ({
  actionIdentifier,
  notification: {request: {identifier, content: {data}}},
});

const observationModalAction = {
  type: 'NAVIGATE',
  payload: {name: 'MainStack', params: {screen: 'observationModal', params: {id: 'observation-1'}}},
};

const observationsTabAction = {
  type: 'NAVIGATE',
  payload: {
    name: 'MainStack',
    params: {screen: 'bottomTabs', pop: true, params: {screen: 'Observations', params: {center_id: 'NWAC', requestedTime: 'latest'}}},
  },
};

describe('ObservationNotificationResponder', () => {
  const dispatch = jest.fn();
  const navigationRef = {dispatch} as unknown as NavigationContainerRefWithCurrent<ReactNavigation.RootParamList>;

  beforeEach(() => {
    jest.clearAllMocks();
    mockMapPersistence.isInNoCenterExperience = false;
    mockMapPersistence.mapPersistenceLoaded = true;
  });

  it('opens the posted observation', () => {
    useLastNotificationResponse.mockReturnValue(response({kind: 'observation-upload', centerId: 'NWAC', observationId: 'observation-1'}));

    render(<ObservationNotificationResponder navigationRef={navigationRef} navigationReady />);

    expect(dispatch).toHaveBeenCalledWith(expect.objectContaining(observationModalAction));
    expect(clearLastNotificationResponse).toHaveBeenCalled();
    expect(mockSetIsInNoCenterExperience).not.toHaveBeenCalled();
  });

  it('opens the observations tab for a notification without an observation', () => {
    mockMapPersistence.isInNoCenterExperience = true;
    useLastNotificationResponse.mockReturnValue(response({kind: 'observation-upload', centerId: 'NWAC'}));

    render(<ObservationNotificationResponder navigationRef={navigationRef} navigationReady />);

    expect(dispatch).toHaveBeenCalledWith(expect.objectContaining(observationsTabAction));
    expect(mockSetIsInNoCenterExperience).toHaveBeenCalledWith(false);
  });

  it('waits for navigation and map persistence to be ready', () => {
    mockMapPersistence.mapPersistenceLoaded = false;
    useLastNotificationResponse.mockReturnValue(response({kind: 'observation-upload', centerId: 'NWAC', observationId: 'observation-1'}));

    const {rerender} = render(<ObservationNotificationResponder navigationRef={navigationRef} navigationReady={false} />);
    rerender(<ObservationNotificationResponder navigationRef={navigationRef} navigationReady />);
    expect(dispatch).not.toHaveBeenCalled();

    mockMapPersistence.mapPersistenceLoaded = true;
    rerender(<ObservationNotificationResponder navigationRef={navigationRef} navigationReady />);
    expect(dispatch).toHaveBeenCalledTimes(1);
  });

  it('handles each notification only once', () => {
    useLastNotificationResponse.mockReturnValue(response({kind: 'observation-upload', centerId: 'NWAC', observationId: 'observation-1'}));

    const {rerender} = render(<ObservationNotificationResponder navigationRef={navigationRef} navigationReady />);
    useLastNotificationResponse.mockReturnValue(response({kind: 'observation-upload', centerId: 'NWAC', observationId: 'observation-1'}));
    rerender(<ObservationNotificationResponder navigationRef={navigationRef} navigationReady />);

    expect(dispatch).toHaveBeenCalledTimes(1);
  });

  it('ignores other notifications', () => {
    useLastNotificationResponse.mockReturnValue(response({kind: 'something-else'}));

    render(<ObservationNotificationResponder navigationRef={navigationRef} navigationReady />);

    expect(dispatch).not.toHaveBeenCalled();
    expect(clearLastNotificationResponse).not.toHaveBeenCalled();
  });

  it('ignores actions other than opening the notification', () => {
    useLastNotificationResponse.mockReturnValue(response({kind: 'observation-upload', centerId: 'NWAC', observationId: 'observation-1'}, {actionIdentifier: 'dismiss'}));

    render(<ObservationNotificationResponder navigationRef={navigationRef} navigationReady />);

    expect(dispatch).not.toHaveBeenCalled();
  });

  it('does nothing without a response', () => {
    useLastNotificationResponse.mockReturnValue(null);

    render(<ObservationNotificationResponder navigationRef={navigationRef} navigationReady />);

    expect(dispatch).not.toHaveBeenCalled();
  });
});
