import * as Location from 'expo-location';
import {Alert} from 'react-native';
import {fetchUserLocation} from 'utils/fetchUserLocation';

jest.mock('expo-location', () => ({
  PermissionStatus: {GRANTED: 'granted', DENIED: 'denied', UNDETERMINED: 'undetermined'},
  LocationAccuracy: {Low: 2, High: 4},
  getForegroundPermissionsAsync: jest.fn(),
  requestForegroundPermissionsAsync: jest.fn(),
  getLastKnownPositionAsync: jest.fn(),
  getCurrentPositionAsync: jest.fn(),
}));

const mockLocation = Location as jest.Mocked<typeof Location>;

const permission = (status: Location.PermissionStatus, canAskAgain = true) => ({
  status,
  canAskAgain,
  granted: status === Location.PermissionStatus.GRANTED,
  expires: 'never' as const,
});

const locationAt = (longitude: number, latitude: number, accuracy: number | null = 5): Location.LocationObject => ({
  coords: {longitude, latitude, altitude: null, accuracy, altitudeAccuracy: null, heading: null, speed: null},
  timestamp: 0,
});

const options = {
  permissionDeniedMessage: 'Please enable location permissions',
  lastKnownOptions: {maxAge: 1000, requiredAccuracy: 50},
  accuracy: Location.LocationAccuracy.High,
};

describe('fetchUserLocation', () => {
  let alertSpy: jest.SpyInstance;

  beforeEach(() => {
    jest.resetAllMocks();
    alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    mockLocation.getForegroundPermissionsAsync.mockResolvedValue(permission(Location.PermissionStatus.GRANTED));
  });

  it('returns the last known position as [longitude, latitude] without requesting a new one', async () => {
    mockLocation.getLastKnownPositionAsync.mockResolvedValue(locationAt(-121.5, 47.4));

    await expect(fetchUserLocation(options)).resolves.toEqual({position: [-121.5, 47.4], accuracyInMeters: 5});
    expect(mockLocation.getLastKnownPositionAsync).toHaveBeenCalledWith(options.lastKnownOptions);
    expect(mockLocation.getCurrentPositionAsync).not.toHaveBeenCalled();
  });

  it('requests the current position with the given accuracy when there is no usable last known position', async () => {
    mockLocation.getLastKnownPositionAsync.mockResolvedValue(null);
    mockLocation.getCurrentPositionAsync.mockResolvedValue(locationAt(-121.6, 47.5, 3000));

    await expect(fetchUserLocation(options)).resolves.toEqual({position: [-121.6, 47.5], accuracyInMeters: 3000});
    expect(mockLocation.getCurrentPositionAsync).toHaveBeenCalledWith({accuracy: options.accuracy});
  });

  it('returns a null accuracy when the device does not report one', async () => {
    mockLocation.getLastKnownPositionAsync.mockResolvedValue(locationAt(-121.5, 47.4, null));

    await expect(fetchUserLocation(options)).resolves.toEqual({position: [-121.5, 47.4], accuracyInMeters: null});
  });

  it('continues when permission is granted after asking', async () => {
    mockLocation.getForegroundPermissionsAsync.mockResolvedValue(permission(Location.PermissionStatus.UNDETERMINED));
    mockLocation.requestForegroundPermissionsAsync.mockResolvedValue(permission(Location.PermissionStatus.GRANTED));
    mockLocation.getLastKnownPositionAsync.mockResolvedValue(locationAt(-121.5, 47.4));

    await expect(fetchUserLocation(options)).resolves.toEqual({position: [-121.5, 47.4], accuracyInMeters: 5});
    expect(alertSpy).not.toHaveBeenCalled();
  });

  it('alerts with the given message and returns undefined when permission cannot be requested again', async () => {
    mockLocation.getForegroundPermissionsAsync.mockResolvedValue(permission(Location.PermissionStatus.DENIED, false));

    await expect(fetchUserLocation(options)).resolves.toBeUndefined();
    expect(mockLocation.requestForegroundPermissionsAsync).not.toHaveBeenCalled();
    expect(alertSpy).toHaveBeenCalledWith('Location Permissions Denied', options.permissionDeniedMessage, expect.any(Array));
    expect(mockLocation.getLastKnownPositionAsync).not.toHaveBeenCalled();
  });

  it('rejects when the position cannot be determined', async () => {
    mockLocation.getLastKnownPositionAsync.mockResolvedValue(null);
    mockLocation.getCurrentPositionAsync.mockRejectedValue(new Error('location unavailable'));

    await expect(fetchUserLocation(options)).rejects.toThrow('location unavailable');
  });
});
