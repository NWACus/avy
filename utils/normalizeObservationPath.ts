// Observation links come in a few formats, e.g. for https://nwac.us/:
//   observations/#/view/observations/<id>
//   observations/#/observation/<id>
//   observations/#/observations/<id>
// Rewrite the alternate formats to the first one, which the linking config handles.
export const normalizeObservationPath = (path: string): string => path.replace(/observations\/#\/observations?(?=[/?]|$)/, 'observations/#/view/observations');
