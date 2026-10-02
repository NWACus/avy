import * as Sentry from '@sentry/react-native';
import axios, {AxiosError, AxiosHeaders} from 'axios';

import {DedupeCheckError, findExistingObservation, matchesObservation} from 'components/observations/uploader/findExistingObservation';
import {ObservationTask} from 'components/observations/uploader/Task';
import {MediaType, MediaUsage, ObservationFragment, PartnerType} from 'types/nationalAvalancheCenter';

const observationTask = (media: ObservationTask['data']['extraData']['media'] = []): ObservationTask => ({
  id: 'b533667f-2a74-49d2-a114-b016fd89619c',
  type: 'observation',
  attemptCount: 1,
  status: 'pending',
  interrupted: true,
  data: {
    formData: {
      activity: ['skiing_snowboarding'],
      email: 'brian@nwac.us',
      instability: {avalanches_observed: false, avalanches_triggered: false, avalanches_caught: false, cracking: false, collapsing: false},
      avalanches: [],
      location_name: 'Source Lake',
      location_point: {lat: 47.4589, lng: -121.4544},
      name: 'Brian',
      status: 'published',
      observer_type: PartnerType.Public,
      observation_summary: 'Wind slab on north aspects.',
      photoUsage: MediaUsage.Credit,
      private: false,
      start_date: new Date('2023-10-17T14:38:32.620Z'),
    },
    extraData: {url: 'https://api.avalanche.org/obs/v1/public/observation/', center_id: 'NWAC', observer_type: 'public', media},
  },
});

const fragment = (overrides: Partial<ObservationFragment> = {}): ObservationFragment => ({
  id: 'server-observation-id',
  observerType: PartnerType.Public,
  name: 'Someone else',
  startDate: '2023-10-17',
  locationPoint: {lat: 47.4589, lng: -121.4544},
  locationName: 'Source Lake',
  instability: {avalanches_observed: false, avalanches_triggered: false, avalanches_caught: false, cracking: false, collapsing: false},
  observationSummary: 'Wind slab on north aspects. ',
  media: [],
  ...overrides,
});

const imageMedia = (id: string) => ({id, type: MediaType.Image as const, url: {original: 'o', large: 'l', medium: 'm', thumbnail: 't'}, caption: null});

const respondWith = (observations: ObservationFragment[]) => jest.spyOn(axios, 'post').mockResolvedValue({data: {data: {getObservationList: observations}}});

const axiosError = (status?: number) =>
  new AxiosError(
    'Boom!',
    status ? 'ERR_BAD_RESPONSE' : 'ERR_NETWORK',
    undefined,
    undefined,
    status ? {status, statusText: '', headers: {}, data: {}, config: {headers: new AxiosHeaders()}} : undefined,
  );

describe('matchesObservation', () => {
  it('matches on a shared media id', () => {
    const task = observationTask([imageMedia('media-1')]);
    expect(matchesObservation(fragment({locationName: 'Somewhere else', media: [imageMedia('media-1')]}), task)).toBe(true);
    expect(matchesObservation(fragment({media: [imageMedia('media-2')]}), task)).toBe(false);
  });

  it('matches on the observation details when there is no media, ignoring the name', () => {
    const task = observationTask();
    expect(matchesObservation(fragment(), task)).toBe(true);
    expect(matchesObservation(fragment({startDate: '2023-10-16'}), task)).toBe(false);
    expect(matchesObservation(fragment({observationSummary: 'Something else'}), task)).toBe(false);
    expect(matchesObservation(fragment({locationPoint: {lat: 47.5, lng: -121.4544}}), task)).toBe(false);
  });
});

describe('findExistingObservation', () => {
  afterEach(() => {
    jest.restoreAllMocks();
    (Sentry.captureException as jest.Mock).mockClear();
  });

  it('returns the id of a matching observation', async () => {
    const post = respondWith([fragment({locationName: 'Elsewhere'}), fragment({id: 'match'})]);

    await expect(findExistingObservation(observationTask())).resolves.toBe('match');
    expect(post).toHaveBeenCalledWith(
      'https://api.avalanche.org/obs/v1/public/graphql',
      expect.objectContaining({variables: expect.objectContaining({center: 'NWAC'}) as object}),
      expect.anything(),
    );
  });

  it('returns null when nothing matches', async () => {
    respondWith([fragment({locationName: 'Elsewhere'})]);

    await expect(findExistingObservation(observationTask())).resolves.toBeNull();
  });

  it('throws a DedupeCheckError for network failures and server errors', async () => {
    jest.spyOn(axios, 'post').mockRejectedValueOnce(axiosError()).mockRejectedValueOnce(axiosError(503));

    await expect(findExistingObservation(observationTask())).rejects.toBeInstanceOf(DedupeCheckError);
    await expect(findExistingObservation(observationTask())).rejects.toBeInstanceOf(DedupeCheckError);
  });

  it('returns null for client errors so the observation still posts', async () => {
    jest.spyOn(axios, 'post').mockRejectedValue(axiosError(400));

    await expect(findExistingObservation(observationTask())).resolves.toBeNull();
  });

  it('returns null and reports responses that do not parse', async () => {
    jest.spyOn(axios, 'post').mockResolvedValue({data: {data: {getObservationList: [{id: 1}]}}});

    await expect(findExistingObservation(observationTask())).resolves.toBeNull();
    expect(Sentry.captureException).toHaveBeenCalledTimes(1);
  });

  it('returns null for GraphQL errors', async () => {
    jest.spyOn(axios, 'post').mockResolvedValue({data: {data: null, errors: [{message: 'nope'}]}});

    await expect(findExistingObservation(observationTask())).resolves.toBeNull();
  });
});
