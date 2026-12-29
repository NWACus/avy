import React, {useCallback} from 'react';

import {startCase} from 'lodash';

import {zodResolver} from '@hookform/resolvers/zod';
import {SelectModalProvider} from '@mobile-reality/react-native-select-pro';
import {useBackHandler} from '@react-native-community/hooks';
import {Ionicons} from '@react-native-vector-icons/ionicons/static';
import {useFocusEffect} from '@react-navigation/native';
import booleanPointInPolygon from '@turf/boolean-point-in-polygon';
import {Button} from 'components/content/Button';
import {HStack, VStack, View} from 'components/core';
import {CheckboxSelectField} from 'components/form/CheckboxSelectField';
import {DateField} from 'components/form/DateField';
import {SwitchField} from 'components/form/SwitchField';
import {BodyBlack, BodySemibold, BodySmBlack, Title3Semibold} from 'components/text';
import {compareDesc, endOfDay, isAfter, isBefore, parseISO} from 'date-fns';
import {useAnalytics} from 'hooks/useAnalytics';
import {useKeyboardBehavior} from 'hooks/useKeyboardBehavior';
import {LoggerContext, LoggerProps} from 'loggerContext';
import {FieldErrors, FormProvider, Resolver, useForm} from 'react-hook-form';
import {KeyboardAvoidingView, ScrollView, ScrollViewInstance, TouchableOpacity, ViewInstance, findNodeHandle} from 'react-native';
import {SafeAreaProvider, SafeAreaView} from 'react-native-safe-area-context';
import {colorLookup} from 'theme';
import {AvalancheCenterID, MapLayerFeature, ObservationFragment, ObservationZonesFeature, PartnerType} from 'types/nationalAvalancheCenter';
import {RequestedTime, requestedTimeToUTCDate} from 'utils/date';
import {z} from 'zod';

const avalancheInstabilitySchema = z.enum(['observed', 'triggered', 'caught']);
type avalancheInstability = z.infer<typeof avalancheInstabilitySchema>;

const observationSortSchema = z.enum(['startDate', 'createdAt']);
type ObservationSort = z.infer<typeof observationSortSchema>;

const observationFilterConfigSchema = z.object({
  zones: z.array(z.string()),
  otherRegions: z.array(z.string()).default([]),
  dates: z
    .object({
      from: z.date(),
      to: z.date(),
    })
    .or(
      z.object({
        from: z.null(),
        to: z.null(),
      }),
    )
    .nullable(),
  sortBy: observationSortSchema.default('startDate'),
  observerTypes: z.array(z.nativeEnum(PartnerType)),
  avalanches: z.array(avalancheInstabilitySchema),
  cracking: z.boolean(),
  collapsing: z.boolean(),
});

export type ObservationFilterConfig = z.infer<typeof observationFilterConfigSchema>;

type FilterFunction = (observation: ObservationFragment) => boolean;

export const createDefaultFilterConfig = (defaults: Partial<ObservationFilterConfig> | undefined): ObservationFilterConfig => {
  return {
    zones: [],
    otherRegions: [],
    observerTypes: [],
    avalanches: [],
    cracking: false,
    collapsing: false,
    dates: null,
    sortBy: 'startDate',
    ...defaults,
  };
};

export const compareObservations =
  (sortBy: ObservationSort) =>
  (first: ObservationFragment, second: ObservationFragment): number =>
    compareDesc(parseISO(first[sortBy]), parseISO(second[sortBy]));

export const dateLabelForFilterConfig = (dates: z.infer<typeof observationFilterConfigSchema.shape.dates>): string => {
  if (!dates) {
    return '';
  }
  if (!dates?.from || !dates?.to) {
    throw new Error('custom date range requires from and to dates');
  }
  return `${dates.from.toDateString()} - ${dates.to.toDateString()}`;
};

const matchesDates = (dates: z.infer<typeof observationFilterConfigSchema.shape.dates>): FilterFunction => {
  if (!dates || !dates?.from || !dates?.to) {
    return () => true;
  }
  const {from: startDate, to: endDate} = dates;
  return (observation: ObservationFragment) => isAfter(parseISO(observation.startDate), startDate) && isBefore(parseISO(observation.startDate), endDate);
};

const matchesInstability = ({cracking, collapsing}: {cracking: boolean; collapsing: boolean}, observation: ObservationFragment): boolean =>
  !!((cracking && observation.instability?.cracking) || (collapsing && observation.instability?.collapsing));

const matchesAvalanches = (avalanches: avalancheInstability[], observation: ObservationFragment): boolean => {
  return avalanches.some(avalanche => {
    switch (avalanche) {
      case 'observed':
        return observation.instability?.avalanches_observed ?? false;
      case 'triggered':
        return observation.instability?.avalanches_triggered ?? false;
      case 'caught':
        return observation.instability?.avalanches_caught ?? false;
    }
    const invalid: never = avalanche;
    // eslint-disable-next-line @typescript-eslint/restrict-template-expressions
    throw new Error(`Unknown instability: ${invalid}`);
  });
};

type FilterGroup = 'none' | 'location';

export interface FilterListItem {
  type: 'date' | 'sort' | 'zone' | 'observer' | 'instability' | 'avalanche' | 'otherRegions';
  group: FilterGroup;
  filter: FilterFunction;
  label: string;
  removeFilter?: (config: ObservationFilterConfig) => ObservationFilterConfig;
}

// Filters sharing a group are OR'd together; groups are AND'd against each other. A filter in the
// 'none' group stands alone, so it always AND's with everything else.
export const matchesFilters = (observation: ObservationFragment, filters: FilterListItem[]): boolean => {
  const groups = new Map<string, FilterFunction[]>();
  filters.forEach(({group, type, filter}) => {
    const key = group === 'none' ? type : group;
    const existing = groups.get(key);
    if (existing) {
      existing.push(filter);
    } else {
      groups.set(key, [filter]);
    }
  });
  return Array.from(groups.values()).every(groupFilters => groupFilters.some(filter => filter(observation)));
};

export const filtersForConfig = (
  mapLayerFeatures: MapLayerFeature[],
  config: ObservationFilterConfig,
  additionalFilters: Partial<ObservationFilterConfig> | undefined,
  alternateObservationZoneFeatures: ObservationZonesFeature[] | undefined,
): FilterListItem[] => {
  if (!config) {
    return [];
  }

  const filterFuncs: FilterListItem[] = [];
  if (config.dates && config.dates.from && config.dates.to) {
    filterFuncs.push({
      type: 'date',
      group: 'none',
      filter: matchesDates(config.dates),
      label: dateLabelForFilterConfig(config.dates),
      removeFilter: (config: ObservationFilterConfig) => ({...config, dates: null}),
    });
  }

  if (config.sortBy === 'createdAt') {
    filterFuncs.push({
      type: 'sort',
      group: 'none',
      filter: () => true,
      label: 'Sort By: Submission Date',
      removeFilter: (config: ObservationFilterConfig) => ({...config, sortBy: 'startDate'}),
    });
  }

  if (config.zones.length > 0) {
    filterFuncs.push({
      type: 'zone',
      group: 'location',
      filter: (observation: ObservationFragment) =>
        config.zones.includes(matchesZone(mapLayerFeatures, observation.locationPoint?.lat, observation.locationPoint?.lng, alternateObservationZoneFeatures)),
      removeFilter: additionalFilters?.zones ? undefined : (config: ObservationFilterConfig) => ({...config, zones: []}),
      label: config.zones.join(', '),
    });
  }

  if (config.otherRegions.length > 0) {
    filterFuncs.push({
      type: 'otherRegions',
      group: 'location',
      filter: (observation: ObservationFragment) =>
        config.otherRegions.includes(matchesZone(mapLayerFeatures, observation.locationPoint?.lat, observation.locationPoint?.lng, alternateObservationZoneFeatures)),
      removeFilter: additionalFilters?.otherRegions ? undefined : (config: ObservationFilterConfig) => ({...config, otherRegions: []}),
      label: config.otherRegions.join(', '),
    });
  }

  if (config.observerTypes.length > 0) {
    filterFuncs.push({
      type: 'observer',
      group: 'none',
      filter: (observation: ObservationFragment) => config.observerTypes.includes(observation.observerType),
      removeFilter: (config: ObservationFilterConfig) => ({...config, observerTypes: []}),
      label: config.observerTypes.map(startCase).join(', '),
    });
  }

  if (config.avalanches.length > 0) {
    filterFuncs.push({
      type: 'avalanche',
      group: 'none',
      filter: (observation: ObservationFragment) => matchesAvalanches(config.avalanches, observation),
      removeFilter: (config: ObservationFilterConfig) => ({...config, avalanches: []}),
      label: config.avalanches.map(startCase).join(', '),
    });
  }

  if (config.cracking || config.collapsing) {
    const labelStrings: string[] = [];
    if (config.cracking) {
      labelStrings.push('cracking');
    }
    if (config.collapsing) {
      labelStrings.push('collapsing');
    }

    filterFuncs.push({
      type: 'instability',
      group: 'none',
      filter: observation => matchesInstability(config, observation),
      label: labelStrings.map(startCase).join(', '),
      removeFilter: config => ({...config, cracking: false, collapsing: false}),
    });
  }

  return filterFuncs;
};

interface ObservationsFilterFormProps {
  center_id: AvalancheCenterID;
  requestedTime: RequestedTime;
  mapLayerFeatures: MapLayerFeature[];
  alternateObservationZoneFeatures: ObservationZonesFeature[] | undefined;
  initialFilterConfig: ObservationFilterConfig;
  currentFilterConfig: ObservationFilterConfig;
  setFilterConfig: React.Dispatch<React.SetStateAction<ObservationFilterConfig>>;
  setVisible: React.Dispatch<React.SetStateAction<boolean>>;
}

const formFieldSpacing = 16;

export const ObservationsFilterForm: React.FunctionComponent<ObservationsFilterFormProps> = ({
  center_id,
  requestedTime,
  mapLayerFeatures,
  alternateObservationZoneFeatures,
  initialFilterConfig,
  currentFilterConfig,
  setFilterConfig,
  setVisible,
}) => {
  const {logger} = React.useContext<LoggerProps>(LoggerContext);
  const formContext = useForm({
    defaultValues: initialFilterConfig,
    resolver: zodResolver(observationFilterConfigSchema) as Resolver<ObservationFilterConfig>,
    mode: 'onBlur',
    shouldFocusError: false,
    shouldUnregister: true,
  });
  React.useEffect(() => {
    formContext.reset(currentFilterConfig);
  }, [formContext, currentFilterConfig]);

  const onCloseHandler = React.useCallback(() => {
    formContext.reset(initialFilterConfig);
    setVisible(false);
  }, [initialFilterConfig, formContext, setVisible]);

  useBackHandler(() => {
    onCloseHandler();
    // Returning true marks the event as processed
    return true;
  });

  const analytics = useAnalytics();

  const recordAnalytics = useCallback(() => {
    analytics.screen('observations_filter', {center: center_id});
  }, [analytics, center_id]);

  useFocusEffect(recordAnalytics);

  const onResetHandler = useCallback(() => formContext.reset(initialFilterConfig), [formContext, initialFilterConfig]);

  const onSubmitHandler = useCallback(
    (data: ObservationFilterConfig) => {
      if (data.dates !== null) {
        if (data.dates.from && data.dates.to) {
          // When the user specifies a date range, make sure it runs until midnight of the last day
          data.dates = {
            from: data.dates.from,
            to: endOfDay(data.dates.to),
          };
        } else {
          data.dates = null;
        }
      }
      setFilterConfig(data);
    },
    [setFilterConfig],
  );

  const fieldRefs = React.useRef<{ref: ViewInstance; field: keyof ObservationFilterConfig}[]>([]);
  const scrollViewRef = React.useRef<ScrollViewInstance>(null);

  const onSubmitErrorHandler = useCallback(
    (errors: FieldErrors<ObservationFilterConfig>) => {
      logger.error({errors: errors, formValues: formContext.getValues()}, 'filters error');
      // scroll to the first field with an error
      fieldRefs.current.some(({ref, field}) => {
        if (errors[field] && scrollViewRef.current) {
          const handle = findNodeHandle(scrollViewRef.current);
          if (handle) {
            ref.measureLayout(
              handle,
              (_left, top) => {
                if (scrollViewRef.current) {
                  scrollViewRef.current.scrollTo({y: top});
                }
              },
              () => undefined,
            );
            return true;
          }
        }
        return false;
      });
    },
    [formContext, logger],
  );

  const onApplyHandler = useCallback(
    () =>
      void (async () => {
        // Force validation errors to show up on fields that haven't been visited yet
        await formContext.trigger();
        // Then try to submit the form
        await formContext.handleSubmit(onSubmitHandler, onSubmitErrorHandler)();
        // Finally, close the modal
        setVisible(false);
      })(),
    [formContext, onSubmitHandler, onSubmitErrorHandler, setVisible],
  );

  const minMaxDates = {
    max: requestedTimeToUTCDate(requestedTime),
  };
  const keyboardBehavior = useKeyboardBehavior();

  return (
    <FormProvider {...formContext}>
      <SelectModalProvider>
        <SafeAreaProvider>
          <SafeAreaView style={{flex: 1}} edges={['top', 'bottom']}>
            <KeyboardAvoidingView behavior={keyboardBehavior} style={{flex: 1, height: '100%'}}>
              <ScrollView style={{flex: 1, backgroundColor: 'white'}} ref={scrollViewRef}>
                <VStack space={12} pt={4}>
                  <HStack justifyContent={'space-between'} alignItems={'center'} px={16}>
                    <TouchableOpacity onPress={onCloseHandler}>
                      <Ionicons name="close-outline" size={28} color="black" />
                    </TouchableOpacity>
                    <Title3Semibold>Filters</Title3Semibold>
                    <TouchableOpacity onPress={onResetHandler}>
                      <BodyBlack color={colorLookup('blue2')}>Reset</BodyBlack>
                    </TouchableOpacity>
                  </HStack>
                  <VStack space={formFieldSpacing} pt={formFieldSpacing} backgroundColor={colorLookup('primary.background')}>
                    <SectionHeader title="Date" />
                    <VStack space={8} px={16} bg="white">
                      <View bg="white">
                        <BodySmBlack>From</BodySmBlack>
                      </View>
                      <View bg="white">
                        <DateField name="dates.from" maximumDate={minMaxDates.max} />
                      </View>
                      <View bg="white">
                        <BodySmBlack>To</BodySmBlack>
                      </View>
                      <View bg="white" pb={formFieldSpacing}>
                        <DateField name="dates.to" maximumDate={minMaxDates.max} />
                      </View>
                    </VStack>
                    <SectionHeader title="Sort By" />
                    <CheckboxSelectField
                      name="sortBy"
                      radio
                      items={[
                        {value: 'startDate', label: 'Observation Date'},
                        {value: 'createdAt', label: 'Submission Date'},
                      ]}
                      px={16}
                    />
                    {mapLayerFeatures && (
                      <>
                        <SectionHeader title="Zone" />
                        <CheckboxSelectField
                          name="zones"
                          items={
                            initialFilterConfig.zones.length > 0
                              ? initialFilterConfig.zones.map(z => ({label: z, value: z}))
                              : mapLayerFeatures.map(feature => ({label: feature.properties.name, value: feature.properties.name}))
                          }
                          disabled={initialFilterConfig.zones.length > 0}
                          px={16}
                        />
                      </>
                    )}
                    {alternateObservationZoneFeatures && alternateObservationZoneFeatures.length > 0 && (
                      <>
                        <SectionHeader title="Other Regions" />
                        <CheckboxSelectField
                          name="otherRegions"
                          items={
                            initialFilterConfig.otherRegions.length > 0
                              ? initialFilterConfig.otherRegions.map(z => ({label: z, value: z}))
                              : alternateObservationZoneFeatures.map(feature => ({label: feature.properties.name, value: feature.properties.name}))
                          }
                          disabled={initialFilterConfig.zones.length > 0 || initialFilterConfig.otherRegions.length > 0}
                          px={16}
                        />
                      </>
                    )}
                    <SectionHeader title="Observer Type" />
                    <CheckboxSelectField
                      name="observerTypes"
                      items={[
                        {value: PartnerType.Forecaster, label: 'Forecaster'},
                        {value: PartnerType.Intern, label: 'Intern'},
                        {value: PartnerType.Professional, label: 'Professional'},
                        {value: PartnerType.Observer, label: 'Observer'},
                        {value: PartnerType.Educator, label: 'Educator'},
                        {value: PartnerType.Volunteer, label: 'Volunteer'},
                        {value: PartnerType.Public, label: 'Public'},
                        {value: PartnerType.Other, label: 'Other'},
                      ]}
                      px={16}
                    />
                    <SectionHeader title="Avalanches" />
                    <CheckboxSelectField
                      name="avalanches"
                      items={[
                        {value: 'observed', label: 'Observed'},
                        {value: 'triggered', label: 'Triggered'},
                        {value: 'caught', label: 'Caught'},
                      ]}
                      px={16}
                    />
                    <SectionHeader title="Snowpack Cracking" />
                    <SwitchField
                      name="cracking"
                      items={[
                        {label: 'No', value: false},
                        {label: 'Yes', value: true},
                      ]}
                      pb={formFieldSpacing}
                      px={16}
                    />
                    <SectionHeader title="Snowpack Collapsing" />
                    <SwitchField
                      name="collapsing"
                      items={[
                        {label: 'No', value: false},
                        {label: 'Yes', value: true},
                      ]}
                      pb={formFieldSpacing}
                      px={16}
                    />
                  </VStack>
                </VStack>
              </ScrollView>
              <Button mx={16} mt={16} buttonStyle="primary" onPress={onApplyHandler}>
                <BodySemibold>Apply Filters</BodySemibold>
              </Button>
            </KeyboardAvoidingView>
          </SafeAreaView>
        </SafeAreaProvider>
      </SelectModalProvider>
    </FormProvider>
  );
};

const SectionHeader: React.FunctionComponent<{title: string}> = ({title}) => {
  return (
    <View px={16} pt={16}>
      <BodyBlack>{title}</BodyBlack>
    </View>
  );
};

export const matchesZone = (
  mapLayerFeatures: MapLayerFeature[],
  lat: number | null | undefined,
  long: number | null | undefined,
  observationZonesFeatures?: ObservationZonesFeature[],
): string => {
  if (!lat || !long) {
    return 'Unknown Zone';
  }
  const matchingFeatures = mapLayerFeatures
    .filter(feature => (feature.geometry.type === 'Polygon' || feature.geometry.type === 'MultiPolygon') && booleanPointInPolygon([long, lat], feature.geometry))
    .map(feature => feature.properties.name);

  if (matchingFeatures.length > 0) {
    return matchingFeatures[0];
  }

  const matchingObsFeatures = observationZonesFeatures
    ?.filter(feature => (feature.geometry.type === 'Polygon' || feature.geometry.type === 'MultiPolygon') && booleanPointInPolygon([long, lat], feature.geometry))
    .map(feature => feature.properties.name);

  if (matchingObsFeatures !== undefined && matchingObsFeatures.length > 0) {
    return matchingObsFeatures[0];
  }

  return 'Unknown Zone';
};
