// Maps link paths to screens. Prefixes (the NWAC website, or the app's own scheme) are removed before matching.
export const LINKING_CONFIG = {
  screens: {
    MainStack: {
      path: 'observations/#/view/observations',
      initialRouteName: 'bottomTabs',
      screens: {
        bottomTabs: {
          screens: {
            Observations: '',
          },
        },
        observationModal: ':id',
        // avy://forecast/BTAC/2855 opens a zone's forecast, for any center
        // avy://forecast/BTAC/2855/observations opens that zone's observations
        forecast: {
          path: 'forecast/:center_id/:forecast_zone_id',
          exact: true,
          parse: {
            forecast_zone_id: Number,
          },
          screens: {
            avalanche: '',
            observations: 'observations',
          },
        },
      },
    },
  },
};
