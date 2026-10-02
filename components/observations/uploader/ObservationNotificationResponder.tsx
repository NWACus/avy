import React, {useContext, useEffect, useRef} from 'react';

import {CommonActions, NavigationContainerRefWithCurrent} from '@react-navigation/native';
import * as Notifications from 'expo-notifications';
import {z} from 'zod';

import {ClientContext, ClientProps} from 'clientContext';
import {OBSERVATION_UPLOAD_NOTIFICATION_KIND} from 'components/observations/uploader/completionNotifications';
import {logger} from 'logger';
import {useMapPersistence} from 'MapPersistence';
import {usePreferences} from 'Preferences';
import {avalancheCenterIDSchema} from 'types/nationalAvalancheCenter';
import {formatRequestedTime} from 'utils/date';

const observationUploadNotificationDataSchema = z.object({
  kind: z.literal(OBSERVATION_UPLOAD_NOTIFICATION_KIND),
  centerId: avalancheCenterIDSchema,
  observationId: z.string().optional(),
});

interface ObservationNotificationResponderProps {
  navigationRef: NavigationContainerRefWithCurrent<ReactNavigation.RootParamList>;
  navigationReady: boolean;
}

export const ObservationNotificationResponder: React.FunctionComponent<ObservationNotificationResponderProps> = ({navigationRef, navigationReady}) => {
  const response = Notifications.useLastNotificationResponse();
  const {isInNoCenterExperience, setIsInNoCenterExperience, mapPersistenceLoaded} = useMapPersistence();
  const {preferences} = usePreferences();
  const {requestedTime} = useContext<ClientProps>(ClientContext);
  const handledIdentifiers = useRef(new Set<string>());

  useEffect(() => {
    if (!response || !navigationReady || !mapPersistenceLoaded || response.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER) {
      return;
    }
    const {identifier, content} = response.notification.request;
    if (handledIdentifiers.current.has(identifier)) {
      return;
    }
    const parsed = observationUploadNotificationDataSchema.safeParse(content.data);
    if (!parsed.success) {
      return;
    }
    handledIdentifiers.current.add(identifier);
    Notifications.clearLastNotificationResponse();
    const {observationId} = parsed.data;
    logger.info({observationId}, 'opening observation upload notification');
    if (observationId) {
      navigationRef.dispatch(CommonActions.navigate('MainStack', {screen: 'observationModal', params: {id: observationId}}));
      return;
    }
    if (isInNoCenterExperience) {
      setIsInNoCenterExperience(false);
    }
    navigationRef.dispatch(
      CommonActions.navigate('MainStack', {
        screen: 'bottomTabs',
        pop: true,
        params: {screen: 'Observations', params: {center_id: preferences.center, requestedTime: formatRequestedTime(requestedTime)}},
      }),
    );
  }, [response, navigationReady, mapPersistenceLoaded, navigationRef, isInNoCenterExperience, setIsInNoCenterExperience, preferences.center, requestedTime]);

  return null;
};
