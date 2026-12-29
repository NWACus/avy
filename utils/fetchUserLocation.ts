import * as Location from 'expo-location';
import {logger} from 'logger';
import {Alert, Linking} from 'react-native';
import {Position} from 'types/nationalAvalancheCenter';

interface FetchUserLocationOptions {
  permissionDeniedMessage: string;
  lastKnownOptions: Location.LocationLastKnownOptions;
  accuracy: Location.LocationAccuracy;
}

interface UserLocation {
  position: Position;
  accuracyInMeters: number | null;
}

export const fetchUserLocation = async ({permissionDeniedMessage, lastKnownOptions, accuracy}: FetchUserLocationOptions): Promise<UserLocation | undefined> => {
  const {status: existingStatus, canAskAgain} = await Location.getForegroundPermissionsAsync();

  if (existingStatus !== Location.PermissionStatus.GRANTED) {
    const finalStatus = canAskAgain ? (await Location.requestForegroundPermissionsAsync()).status : existingStatus;

    if (finalStatus !== Location.PermissionStatus.GRANTED) {
      Alert.alert('Location Permissions Denied', permissionDeniedMessage, [
        {
          text: 'Cancel',
          style: 'cancel',
        },
        {
          text: 'Go to Settings',
          onPress: () => void Linking.openSettings(),
        },
      ]);
      return undefined;
    }
  }

  try {
    // getCurrentPositionAsync can sometimes take 5+ seconds to resolve while getLastKnownPositionAsync will fire immediately if the location matches the criteria
    const location = (await Location.getLastKnownPositionAsync(lastKnownOptions)) ?? (await Location.getCurrentPositionAsync({accuracy}));
    return {position: [location.coords.longitude, location.coords.latitude], accuracyInMeters: location.coords.accuracy};
  } catch (error) {
    logger.debug({error}, "Failed to fetch the user's location");
    return undefined;
  }
};
