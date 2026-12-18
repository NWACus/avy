import {AllAvalancheCenterCapabilities, AvalancheCenter, AvalancheCenterID, avalancheCenterIDSchema, isNACCenter, userFacingCenterId} from 'types/nationalAvalancheCenter';

export interface AvalancheCenterListData {
  center: AvalancheCenter;
  description?: string;
  display_id: string;
}

export const nacAvalancheCenterDescriptions = (): {center: AvalancheCenterID; description: string}[] => {
  const centers: {center: AvalancheCenterID; description: string}[] = [
    {center: 'BTAC', description: 'Avalanche forecasts for Western Wyoming and Eastern Idaho.'},
    {center: 'BAC', description: 'Avalanche forecasts for the Bridgeport region in California.'},
    {center: 'CAAC', description: 'Avalanche forecasts for Coastal Alaska.'},
    {center: 'CBAC', description: 'Avalanche forecasts for Southwestern Colorado.'},
    {center: 'CNFAIC', description: 'Avalanche forecasts for the Chugach National Forest.'},
    {center: 'COAA', description: 'Avalanche forecasts for central Oregon.'},
    {center: 'ESAC', description: 'Avalanche forecasts for the Eastern Sierra region in California.'},
    {center: 'EWYAIX', description: 'Avalanche forecasts for Eastern Wyoming.'},
    {center: 'FAC', description: 'Avalanche forecasts for Northwestern Montana.'},
    {center: 'GNFAC', description: 'Avalanche forecasts for Southwest Montana.'},
    {center: 'HAC', description: 'Avalanche forecasts for the Haines region in Alaska.'},
    {center: 'HPAC', description: 'Avalanche forecasts for the Hatcher Pass region in Alaska.'},
    {center: 'IPAC', description: 'Avalanche forecasts for the Idaho panhandle.'},
    {center: 'KPAC', description: 'Avalanche forecasts for the Kachina region in Arizona.'},
    {center: 'MSAC', description: 'Avalanche forecasts for the Mount Shasta region in California.'},
    {center: 'MWAC', description: 'Avalanche forecasts for Mount Washington.'},
    {center: 'NWAC', description: 'Avalanche forecasts for Washington and Northern Oregon.'},
    {center: 'PAC', description: 'Avalanche forecasts for the Payette region in Idaho.'},
    {center: 'SNFAC', description: 'Avalanche forecasts for South Central Idaho.'},
    {center: 'SAC', description: 'Avalanche forecasts for the Lake Tahoe region in California.'},
    {center: 'TAC', description: 'Avalanche forecasts for the Taos Valley in New Mexico.'},
    {center: 'VAC', description: 'Avalanche forecasts for the Valdez region of Alaska.'},
    {center: 'WAC', description: 'Avalanche forecasts for Northeast Oregon.'},
    {center: 'WCMAC', description: 'Avalanche forecasts for West Central Montana.'},
  ];

  return centers;
};

// In order to display data for the center, we need to know about it so that we have a logo, etc.
export const filterToNACCenters = (ids: string[]): AvalancheCenterID[] => {
  const knownCenters: AvalancheCenterID[] = [];
  for (const center of ids) {
    const idResult = avalancheCenterIDSchema.safeParse(center);
    if (idResult.success && isNACCenter(idResult.data)) {
      knownCenters.push(idResult.data);
    }
  }
  return knownCenters;
};

export const avalancheCenterList = (metadata: AvalancheCenter[], capabilities: AllAvalancheCenterCapabilities): AvalancheCenterListData[] => {
  const nacCenters = nacAvalancheCenterDescriptions();
  return metadata
    .map(center => ({
      center: center,
      description: nacCenters.find(supported => supported.center === center.id)?.description,
      display_id: userFacingCenterId(center.id as AvalancheCenterID, capabilities),
    }))
    .sort((a, b) => {
      //Centers are sorted according to their order in nacAvalancheCenterDescriptions
      return (
        nacCenters.findIndex(centerDescription => centerDescription.center === a.center.id) - nacCenters.findIndex(centerDescription => centerDescription.center === b.center.id)
      );
    });
};
