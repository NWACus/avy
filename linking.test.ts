import {getStateFromPath} from '@react-navigation/native';
import {LINKING_CONFIG} from 'linking';

describe('LINKING_CONFIG', () => {
  it('opens the observations list', () => {
    expect(getStateFromPath('observations/#/view/observations', LINKING_CONFIG)).toMatchObject({
      routes: [{name: 'MainStack', state: {routes: [{name: 'bottomTabs', state: {routes: [{name: 'Observations'}]}}]}}],
    });
  });

  it('opens an observation', () => {
    expect(getStateFromPath('observations/#/view/observations/fb5bb19a-2b89-4c9c-91d2-eb673c5ab877', LINKING_CONFIG)).toMatchObject({
      routes: [{name: 'MainStack', state: {routes: [{name: 'bottomTabs'}, {name: 'observationModal', params: {id: 'fb5bb19a-2b89-4c9c-91d2-eb673c5ab877'}}]}}],
    });
  });

  it('opens a zone forecast for any center', () => {
    expect(getStateFromPath('forecast/BTAC/2855', LINKING_CONFIG)).toMatchObject({
      routes: [
        {
          name: 'MainStack',
          state: {routes: [{name: 'bottomTabs'}, {name: 'forecast', params: {center_id: 'BTAC', forecast_zone_id: 2855}, state: {routes: [{name: 'avalanche'}]}}]},
        },
      ],
    });
  });

  it('opens the observations for a forecast zone', () => {
    expect(getStateFromPath('forecast/BTAC/2855/observations', LINKING_CONFIG)).toMatchObject({
      routes: [
        {
          name: 'MainStack',
          state: {routes: [{name: 'bottomTabs'}, {name: 'forecast', params: {center_id: 'BTAC', forecast_zone_id: 2855}, state: {routes: [{name: 'observations'}]}}]},
        },
      ],
    });
  });
});
