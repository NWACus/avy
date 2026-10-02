import {format} from 'date-fns';

import {ObservationTask} from 'components/observations/uploader/Task';
import {payloadFileName, writeUploadFileAtomically} from 'components/observations/uploader/uploadFiles';
import {UploadRequestOptions, uploadJsonFile} from 'components/observations/uploader/uploadJsonFile';
import {logger} from 'logger';
import {Observation, ObservationSource} from 'types/nationalAvalancheCenter';

export async function uploadObservation(task: ObservationTask, options: UploadRequestOptions): Promise<Partial<Observation> | undefined> {
  const {formData, extraData} = task.data;
  const {url, ...params} = extraData;
  const avalancheFormData = formData.avalanches || [];
  const payload: Partial<Observation> = {
    ...formData,
    ...params,
    obs_source: ObservationSource.Avy,
    // Date has to be a plain-old YYYY-MM-DD string. This format is the same format used by
    // `apiDateString`, but that function also converts to UTC, which we don't want to do here (#584)
    start_date: format(formData.start_date, 'yyyy-MM-dd'),
    avalanches: avalancheFormData.map(avalanche => ({
      ...avalanche,
      // Similarly, avalanche date has to be a YYYY-MM-DD string
      date: format(avalanche.date, 'yyyy-MM-dd'),
      elevation: Number(avalanche.elevation),
      number: Number(avalanche.number),
    })),
  };
  try {
    const payloadFile = await writeUploadFileAtomically(payloadFileName(task.id), JSON.stringify(payload));
    const responseData = await uploadJsonFile(url, payloadFile, options);
    // You'd think we could feed data to Zod and get a strongly typed object back, but
    // the object that we get back from the post can't actually be parsed by our schema :(
    // TODO(skuznets): figure out what we get from POST and actually parse it ...
    return responseData && typeof responseData === 'object' ? responseData : undefined;
  } catch (error) {
    logger.error(
      {
        error,
        url,
        payload,
      },
      'error uploading observation',
    );
    throw error;
  }
}
