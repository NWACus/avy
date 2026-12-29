import {defaultObservationFormData} from 'components/observations/ObservationFormData';
import {MediaUsage} from 'types/nationalAvalancheCenter';

describe('defaultObservationFormData', () => {
  it('defaults photo usage to anonymous', () => {
    expect(defaultObservationFormData().photoUsage).toBe(MediaUsage.Anonymous);
  });

  it('lets initial values override the default photo usage', () => {
    expect(defaultObservationFormData({photoUsage: MediaUsage.Credit}).photoUsage).toBe(MediaUsage.Credit);
  });
});
