import * as Sentry from '@sentry/react-native';
import axios, {AxiosError} from 'axios';
import {add, format, sub} from 'date-fns';

import {ObservationTask} from 'components/observations/uploader/Task';
import {ObservationsDocument} from 'hooks/useObservations';
import {logger} from 'logger';
import {ObservationFragment, observationListResultSchema} from 'types/nationalAvalancheCenter';
import {apiDateString} from 'utils/date';

const LOOKUP_TIMEOUT_MS = 30_000;
const COORDINATE_TOLERANCE = 1e-6;

export class DedupeCheckError extends Error {
  constructor(readonly cause: unknown) {
    super('could not check for an existing observation');
    this.name = 'DedupeCheckError';
  }
}

const isTransientLookupFailure = (error: unknown): boolean => {
  if (!(error instanceof AxiosError)) {
    return false;
  }
  const status = error.response?.status;
  return status == null || status >= 500 || status === 408 || status === 425 || status === 429;
};

const mediaIds = (media: {id?: unknown}[]): Set<string> =>
  new Set(
    media
      .map(item => item.id)
      .filter((id): id is string | number => typeof id === 'string' || typeof id === 'number')
      .map(String),
  );

export const matchesObservation = (fragment: ObservationFragment, task: ObservationTask): boolean => {
  const {formData, extraData} = task.data;
  const uploadedMediaIds = mediaIds([...extraData.media, ...formData.avalanches.flatMap(avalanche => avalanche.media)] as {id?: unknown}[]);
  if (uploadedMediaIds.size > 0) {
    return [...mediaIds(fragment.media as {id?: unknown}[])].some(id => uploadedMediaIds.has(id));
  }
  const {lat, lng} = fragment.locationPoint;
  return (
    fragment.startDate.slice(0, 10) === format(formData.start_date, 'yyyy-MM-dd') &&
    fragment.locationName === formData.location_name &&
    fragment.observationSummary.trim() === formData.observation_summary.trim() &&
    lat != null &&
    lng != null &&
    Math.abs(lat - formData.location_point.lat) < COORDINATE_TOLERANCE &&
    Math.abs(lng - formData.location_point.lng) < COORDINATE_TOLERANCE
  );
};

export const findExistingObservation = async (task: ObservationTask): Promise<string | null> => {
  const {formData, extraData} = task.data;
  const url = `${new URL(extraData.url).origin}/obs/v1/public/graphql`;
  const variables = {
    center: extraData.center_id,
    startDate: apiDateString(sub(formData.start_date, {days: 1})),
    endDate: apiDateString(add(new Date(), {days: 1})),
  };

  let data: unknown;
  try {
    ({data} = await axios.post<unknown>(
      url,
      {query: ObservationsDocument, variables},
      {
        timeout: LOOKUP_TIMEOUT_MS,
        headers: {
          // Public API uses the Origin header to determine who's authorized to call it
          Origin: 'https://nwac.us',
        },
      },
    ));
  } catch (error) {
    if (isTransientLookupFailure(error)) {
      throw new DedupeCheckError(error);
    }
    logger.warn({error, taskId: task.id}, 'existing observation lookup failed, posting anyway');
    return null;
  }

  const parsed = observationListResultSchema.safeParse(data);
  if (!parsed.success) {
    logger.warn({error: parsed.error, taskId: task.id}, 'existing observation lookup response did not parse, posting anyway');
    Sentry.captureException(parsed.error, {tags: {zod_error: true, url}});
    return null;
  }
  if (parsed.data.errors) {
    logger.warn({errors: parsed.data.errors, taskId: task.id}, 'existing observation lookup returned errors, posting anyway');
    return null;
  }
  const match = (parsed.data.data?.getObservationList ?? []).find(fragment => matchesObservation(fragment, task));
  return match?.id ?? null;
};
