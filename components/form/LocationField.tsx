import {Ionicons} from '@react-native-vector-icons/ionicons/static';
import {Camera, CameraStop} from '@rnmapbox/maps';
import {IconButton} from 'components/content/IconButton';
import {QueryState, incompleteQueryState} from 'components/content/QueryState';
import {ErrorToast, WarningToast} from 'components/content/ToastViews';
import {Center, HStack, VStack, View} from 'components/core';
import {FieldLabel} from 'components/form/FieldLabel';
import {KeysMatching} from 'components/form/TextField';
import {AvalancheCenterRegion, defaultMapRegionForGeometries, defaultMapRegionForZones} from 'components/helpers/geographicCoordinates';
import {AnimatedMapMarker} from 'components/map/AnimatedMapMarker';
import {MapViewZone, ZoneMap} from 'components/map/ZoneMap';
import {LocationPoint, ObservationFormData} from 'components/observations/ObservationFormData';
import {Body, BodyXSm, Title3Black, bodySize} from 'components/text';
import * as Location from 'expo-location';
import {useAllMapLayers} from 'hooks/useAllMapLayers';
import {LocationButtonAnalyticsSource, useAnalytics} from 'hooks/useAnalytics';
import {logger} from 'logger';
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {useController} from 'react-hook-form';
import {Modal, TouchableOpacity, ViewInstance} from 'react-native';
import Animated, {SlideInDown, SlideOutDown} from 'react-native-reanimated';
import {SafeAreaProvider, SafeAreaView, useSafeAreaInsets} from 'react-native-safe-area-context';
import {colorLookup} from 'theme';
import {AvalancheCenterID, Position, mapFeaturesForCenter} from 'types/nationalAvalancheCenter';
import {fetchUserLocation} from 'utils/fetchUserLocation';

interface LocationFieldProps {
  name: KeysMatching<ObservationFormData, LocationPoint>;
  label: string;
  center: AvalancheCenterID;
  analyticsSource: LocationButtonAnalyticsSource;
  disabled?: boolean;
  required?: boolean;
}
const positionToLocationPoint = (position: Position) => ({lat: position[1], lng: position[0]});
const locationPointToPosition = (locationPoint: LocationPoint) => [locationPoint.lng, locationPoint.lat];

const LAST_KNOWN_LOCATION_MAX_AGE_MS = 60 * 1000;
const PIN_ACCURACY_THRESHOLD_METERS = 100;
const INITIAL_LOCATION_ZOOM_LEVEL = 6.5;
const FETCHED_LOCATION_ZOOM_LEVEL = 10;
const TOAST_VISIBILITY_TIME_MS = 6000;
const TOAST_FADE_DURATION_MS = 200;

export const LocationField = React.forwardRef<ViewInstance, LocationFieldProps>(({name, label, center, analyticsSource, disabled, required = false}, ref) => {
  const {
    field,
    fieldState: {error},
  } = useController<ObservationFormData>({name: name});
  const [modalVisible, setModalVisible] = useState(false);

  const toggleModal = useCallback(() => {
    setModalVisible(!modalVisible);
  }, [modalVisible, setModalVisible]);

  const toggleModalandClearLocation = useCallback(() => {
    field.onChange(undefined);
    setModalVisible(!modalVisible);
  }, [modalVisible, setModalVisible, field]);

  const value: LocationPoint | undefined = field.value as LocationPoint | undefined;

  const onLocationSelect = useCallback(
    (newLocation: LocationPoint) => {
      field.onChange(newLocation);
      setModalVisible(!modalVisible);
    },
    [field, setModalVisible, modalVisible],
  );

  return (
    <>
      <VStack width="100%" space={4} ref={ref}>
        <FieldLabel label={label} required={required} />
        <TouchableOpacity onPress={toggleModal} disabled={disabled}>
          <HStack
            borderWidth={2}
            borderColor={colorLookup('border.base')}
            borderRadius={4}
            justifyContent="space-between"
            alignItems="stretch"
            backgroundColor={error && colorLookup('error.outline')}>
            <View p={8}>
              <Body>{value ? `${value.lat.toFixed(5)}, ${value.lng.toFixed(5)}` : 'Tap to select a location on the map'}</Body>
            </View>
            <Center px={8} borderLeftWidth={2} borderColor={colorLookup('border.base')}>
              <Ionicons name="location" color={colorLookup('text')} size={bodySize} />
            </Center>
          </HStack>
        </TouchableOpacity>
        {/* TODO: animate the appearance/disappearance of the error string */}
        {error && <BodyXSm color={colorLookup('error.active')}>{error.message}</BodyXSm>}
      </VStack>
      {modalVisible && (
        <LocationMap
          center={center}
          analyticsSource={analyticsSource}
          modalVisible={modalVisible}
          initialLocation={value}
          onClose={toggleModalandClearLocation}
          onSelect={onLocationSelect}
        />
      )}
    </>
  );
});

interface LocationMapProps {
  center: AvalancheCenterID;
  analyticsSource: LocationButtonAnalyticsSource;
  modalVisible: boolean;
  initialLocation: LocationPoint | undefined;
  onClose: () => void;
  onSelect: (location: LocationPoint) => void;
}

interface LocationToast {
  type: 'error' | 'warning';
  message: string;
}

const LocationMap: React.FunctionComponent<LocationMapProps> = ({center, analyticsSource, modalVisible, initialLocation, onClose, onSelect}) => {
  const analytics = useAnalytics();
  const mapLayerResult = useAllMapLayers('latest');
  const mapLayer = mapLayerResult.data;
  const [initialRegion, setInitialRegion] = useState<AvalancheCenterRegion>(defaultMapRegionForZones([]));
  const [selectedLocation, setSelectedLocation] = useState<LocationPoint | undefined>(initialLocation);
  const [mapReady, setMapReady] = useState<boolean>(false);
  const [isFetchingLocation, setIsFetchingLocation] = useState<boolean>(false);
  const [toast, setToast] = useState<LocationToast | undefined>(undefined);
  const isLocationRequestActiveRef = useRef<boolean>(false);
  const mapCameraRef = useRef<Camera>(null);
  const insets = useSafeAreaInsets();
  const attributionPosition = useMemo(() => ({bottom: insets.bottom, right: 8}), [insets.bottom]);
  const logoPosition = useMemo(() => ({bottom: insets.bottom, left: 8}), [insets.bottom]);
  const initialCameraPadding = useMemo(() => ({paddingTop: 0, paddingLeft: 0, paddingRight: 0, paddingBottom: insets.bottom}), [insets.bottom]);

  const initialCameraStop: CameraStop | undefined = useMemo(
    () => (initialLocation ? {centerCoordinate: locationPointToPosition(initialLocation), zoomLevel: INITIAL_LOCATION_ZOOM_LEVEL, padding: initialCameraPadding} : undefined),
    [initialLocation, initialCameraPadding],
  );

  const mapFeatures = useMemo(() => mapFeaturesForCenter(mapLayer, center), [mapLayer, center]);

  const endLocationRequest = useCallback(() => {
    isLocationRequestActiveRef.current = false;
    setIsFetchingLocation(false);
  }, [setIsFetchingLocation]);

  useEffect(() => endLocationRequest, [endLocationRequest]);

  const hideToast = useCallback(() => setToast(undefined), [setToast]);

  useEffect(() => {
    if (!toast) {
      return;
    }
    const hideTimer = setTimeout(hideToast, TOAST_VISIBILITY_TIME_MS);
    return () => clearTimeout(hideTimer);
  }, [toast, hideToast]);

  const onMapPress = useCallback(
    (feature: GeoJSON.Feature) => {
      if (feature.geometry.type === 'Point') {
        endLocationRequest();
        hideToast();
        setSelectedLocation(positionToLocationPoint(feature.geometry.coordinates));
      }
    },
    [endLocationRequest, hideToast, setSelectedLocation],
  );

  const onUseMyLocation = useCallback(() => {
    async function selectUserLocation() {
      isLocationRequestActiveRef.current = true;
      setIsFetchingLocation(true);
      hideToast();

      try {
        const location = await fetchUserLocation({
          permissionDeniedMessage: 'Please enable location permissions in settings in order to use your location',
          lastKnownOptions: {maxAge: LAST_KNOWN_LOCATION_MAX_AGE_MS, requiredAccuracy: PIN_ACCURACY_THRESHOLD_METERS},
          accuracy: Location.LocationAccuracy.High,
        });
        if (!location || !isLocationRequestActiveRef.current) {
          return;
        }

        const isPrecise = location.accuracyInMeters !== null && location.accuracyInMeters <= PIN_ACCURACY_THRESHOLD_METERS;
        mapCameraRef.current?.setCamera({
          centerCoordinate: location.position,
          zoomLevel: FETCHED_LOCATION_ZOOM_LEVEL,
          heading: 0,
        });
        setSelectedLocation(positionToLocationPoint(location.position));
        if (!isPrecise) {
          setToast({type: 'warning', message: 'Unable to fetch your location accurately. Please adjust the pin location by tapping on the map'});
        }
      } catch (error) {
        logger.warn({error}, "Failed to fetch the user's location");
        if (isLocationRequestActiveRef.current) {
          setToast({type: 'error', message: 'Unable to fetch your location. Please select a location by tapping on the map'});
        }
      } finally {
        endLocationRequest();
      }
    }

    analytics.capture('location_button_tapped', {center: center, source: analyticsSource});
    void selectUserLocation();
  }, [analytics, analyticsSource, center, endLocationRequest, hideToast, setSelectedLocation, setToast]);

  useEffect(() => {
    if (!mapReady && (initialLocation || !mapLayerResult.isInitialLoading)) {
      setInitialRegion(defaultMapRegionForGeometries(mapFeatures.map(feature => feature.geometry)));
      setMapReady(true);
    }
  }, [initialLocation, mapFeatures, mapLayerResult.isInitialLoading, setInitialRegion, mapReady, setMapReady]);

  const zones: MapViewZone[] =
    mapFeatures.map(
      (feature): MapViewZone => ({
        zone_id: feature.id,
        name: feature.properties.name,
        center_id: center,
        feature: feature,
        hasWarning: feature.properties.warning?.product !== null,
        start_date: feature.properties.start_date,
        end_date: feature.properties.end_date,
        fillOpacity: feature.properties.fillOpacity,
      }),
    ) ?? [];

  const emptyHandler = useCallback(() => undefined, []);

  const onSelectPressed = useCallback(() => {
    if (selectedLocation != null) {
      onSelect(selectedLocation);
    }
  }, [selectedLocation, onSelect]);

  return (
    <Modal visible={modalVisible} onRequestClose={onClose} animationType="slide" statusBarTranslucent>
      <SafeAreaProvider>
        <SafeAreaView style={{width: '100%', height: '100%'}} edges={['top', 'left', 'right']}>
          <VStack width="100%" height="100%">
            <HStack justifyContent="space-between" alignItems="center" pb={8} px={20}>
              <HStack flex={1} justifyContent="flex-start">
                <IconButton
                  size={28}
                  color={colorLookup('text')}
                  name="close-outline"
                  accessibilityLabel="Close"
                  backgroundColor="white"
                  iconStyle={{marginTop: 1}}
                  onPress={onClose}
                />
              </HStack>
              <Title3Black>Pick a location</Title3Black>
              <HStack flex={1} justifyContent="flex-end" space={8}>
                <IconButton
                  size={24}
                  color={colorLookup(isFetchingLocation ? 'disabled' : 'text')}
                  name="locate-outline"
                  accessibilityLabel="Use my location"
                  backgroundColor="white"
                  disabled={isFetchingLocation}
                  iconStyle={{marginTop: 1}}
                  onPress={onUseMyLocation}
                />
                <IconButton
                  size={24}
                  color={colorLookup('text')}
                  name="checkmark"
                  accessibilityLabel="Use this location"
                  backgroundColor="white"
                  disabled={selectedLocation == null}
                  iconStyle={{marginTop: 1}}
                  onPress={onSelectPressed}
                />
              </HStack>
            </HStack>
            <Center width="100%" flex={1}>
              {incompleteQueryState(mapLayerResult) && <QueryState results={[mapLayerResult]} />}
              {mapReady && (
                <ZoneMap
                  cameraRef={mapCameraRef}
                  style={{flex: 1, alignSelf: 'stretch'}}
                  zones={zones}
                  initialCameraBounds={initialRegion.cameraBounds}
                  initialCameraStop={initialCameraStop}
                  initialCameraPadding={initialCameraPadding}
                  onPolygonPress={emptyHandler}
                  onMapPress={onMapPress}
                  renderFillColor={false}
                  attributionPosition={attributionPosition}
                  logoPosition={logoPosition}>
                  {selectedLocation && <AnimatedMapMarker id="obs-location-marker" coordinate={locationPointToPosition(selectedLocation)} />}
                </ZoneMap>
              )}
              {toast && (
                <Animated.View
                  pointerEvents="box-none"
                  entering={SlideInDown.duration(TOAST_FADE_DURATION_MS)}
                  exiting={SlideOutDown.duration(TOAST_FADE_DURATION_MS)}
                  style={{position: 'absolute', left: 0, right: 0, bottom: insets.bottom + 40, alignItems: 'center'}}>
                  {toast.type === 'error' ? <ErrorToast content={toast.message} onPress={hideToast} /> : <WarningToast content={toast.message} onPress={hideToast} />}
                </Animated.View>
              )}
            </Center>
          </VStack>
        </SafeAreaView>
      </SafeAreaProvider>
    </Modal>
  );
};

LocationField.displayName = 'LocationField';
