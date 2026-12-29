import {focusManager, QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {act, cleanupAsync, fireEvent, fireEventAsync, render, screen} from '@testing-library/react-native';
import {WeatherStationDetail} from 'components/weather_data/WeatherStationDetail';
import {WeatherStationsDetail} from 'components/weather_data/WeatherStationsDetail';
import React from 'react';
import {RefreshControl} from 'react-native';
import {TimeseriesDataService} from 'types/generated/snowbound';
import {WeatherStationSource, WeatherStationTimeseries} from 'types/nationalAvalancheCenter';

jest.mock('@react-navigation/native', () => ({useFocusEffect: jest.fn(), useNavigation: () => ({setOptions: jest.fn()})}));
jest.mock('assets/illustrations/NoSearchResult.svg', () => jest.fn());
jest.mock('hooks/useAnalytics', () => ({useAnalytics: jest.fn()}));
jest.mock('hooks/useAvalancheCenterMetadata', () => ({useAvalancheCenterMetadata: () => ({data: {widget_config: {stations: {token: 'test'}}}})}));
jest.mock('components/content/InfoTooltip', () => ({InfoTooltip: jest.fn()}));

const readings = (temperature?: number): WeatherStationTimeseries => ({
  STATION: [
    {
      source: WeatherStationSource.NWAC,
      id: '1',
      stid: 'ALP',
      name: 'Alpental',
      latitude: 47,
      longitude: -121,
      elevation: 3000,
      timezone: 'America/Los_Angeles',
      station_note: [],
      observations: temperature === undefined ? [] : [{date_time: '2025-01-02T08:00:00Z', air_temp: temperature}],
    },
  ],
  UNITS: {air_temp: 'fahrenheit'},
  VARIABLES: [{variable: 'air_temp', long_name: 'Temperature'}],
});

describe('Weather station refresh', () => {
  beforeEach(() => {
    jest.useFakeTimers({now: new Date('2025-01-02T08:15:00Z')});
  });

  afterEach(async () => {
    await cleanupAsync();
    focusManager.setFocused(undefined);
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  const screens = [
    {
      name: 'single station',
      detail: <WeatherStationDetail center_id="NWAC" stationId="ALP" source="nwac" requestedTime="latest" />,
      empty: readings(),
      message: 'No results found',
    },
    {
      name: 'station group',
      detail: <WeatherStationsDetail center_id="NWAC" name="Alpental" zoneName="Snoqualmie" stations={{ALP: 'nwac'}} requestedTime="latest" />,
      empty: {...readings(), STATION: []},
      message: 'No data found.',
    },
  ];

  it.each(screens)('refreshes the $name when there are no readings', async ({detail, empty, message}) => {
    jest.spyOn(TimeseriesDataService, 'getStationDataTimeseriesWxV1StationDataTimeseriesGet').mockResolvedValueOnce(empty).mockResolvedValue(readings(31));
    render(<QueryClientProvider client={new QueryClient()}>{detail}</QueryClientProvider>);
    await screen.findByText(message);

    await fireEventAsync(screen.UNSAFE_getByType(RefreshControl), 'refresh');
    await screen.findByText('31');
  });

  it.each(screens)('updates the $name on resume and pull-to-refresh', async ({detail}) => {
    const fetchData = jest
      .spyOn(TimeseriesDataService, 'getStationDataTimeseriesWxV1StationDataTimeseriesGet')
      .mockResolvedValueOnce(readings(31))
      .mockResolvedValueOnce(readings(32))
      .mockResolvedValue(readings(33));
    render(<QueryClientProvider client={new QueryClient()}>{detail}</QueryClientProvider>);
    await screen.findByText('31');

    focusManager.setFocused(false);
    jest.setSystemTime(new Date('2025-01-03T10:35:00Z'));
    act(() => focusManager.setFocused(true));
    await screen.findByText('32');
    expect(fetchData).toHaveBeenLastCalledWith(expect.objectContaining({startDate: '202501021000', endDate: '202501031000'}));

    jest.setSystemTime(new Date('2025-01-03T12:10:00Z'));
    await fireEventAsync(screen.UNSAFE_getByType(RefreshControl), 'refresh');
    await screen.findByText('33');
    expect(fetchData).toHaveBeenLastCalledWith(expect.objectContaining({startDate: '202501021200', endDate: '202501031200'}));
  });

  it('keeps the selected historical date and seven-day range on refresh', async () => {
    const fetchData = jest.spyOn(TimeseriesDataService, 'getStationDataTimeseriesWxV1StationDataTimeseriesGet').mockResolvedValue(readings(31));
    render(
      <QueryClientProvider client={new QueryClient()}>
        <WeatherStationDetail center_id="NWAC" stationId="ALP" source="nwac" requestedTime="2025-01-01T17:45:00Z" />
      </QueryClientProvider>,
    );

    fireEvent.press(await screen.findByText('7 day'));
    await screen.findByText('31');
    fetchData.mockClear();
    jest.setSystemTime(new Date('2025-01-04T12:10:00Z'));
    await fireEventAsync(screen.UNSAFE_getByType(RefreshControl), 'refresh');
    expect(fetchData).toHaveBeenCalledWith(expect.objectContaining({startDate: '202412251700', endDate: '202501011700'}));
  });
});
