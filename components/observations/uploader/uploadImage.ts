import * as Sentry from '@sentry/react-native';

import {ImagePickerAssetSchema} from 'components/observations/ObservationFormData';
import {ImageTask} from 'components/observations/uploader/Task';
import {fileNameFromUri, getUploadFile, payloadFileName, writeUploadFileAtomically} from 'components/observations/uploader/uploadFiles';
import {MissingUploadFileError, UploadRequestOptions, uploadJsonFile} from 'components/observations/uploader/uploadJsonFile';
import {format, parse} from 'date-fns';
import {File} from 'expo-file-system';
import {ImageManipulator, SaveFormat} from 'expo-image-manipulator';

import {logger} from 'logger';
import {MediaItem, imageMediaSchema} from 'types/nationalAvalancheCenter';
import {NACApiVersion, nacUrl} from 'utils/nationalAvalancheCenterApi';

interface PickedImage {
  uri: string;
  width: number;
  height: number;
  exif?: ImagePickerAssetSchema['exif'];
}

let preparationQueue: Promise<unknown> = Promise.resolve();

const prepareOneAtATime = <T>(prepare: () => Promise<T>): Promise<T> => {
  const prepared = preparationQueue.then(prepare);
  preparationQueue = prepared.catch(() => undefined);
  return prepared;
};

const loadImageData = async ({uri, width, height}: PickedImage): Promise<string> => {
  const portrait = height > width;
  const maxDimension = portrait ? height : width;
  const clampedDimension = Math.min(maxDimension, 2048);

  // We are happy to always run the image through the image manipulation pipeline, even if
  // no resize is needed, because it will resave the image as a JPEG and apply
  // any necessary transforms to make it look correct. Images with non-standard orientations
  // are not handled correctly by the NAC image pipeline (you get things like flipped thumbnails).
  // More info on EXIF orientation: https://sirv.com/help/articles/rotate-photos-to-be-upright/
  //
  // The solution is pretty simple: allow the expo image manipulation library to save a copy, which
  // writes the image with a "normal" orientation and applies any necessary transforms to make it look correct.
  const context = ImageManipulator.manipulate(uri);
  if (clampedDimension !== maxDimension) {
    context.resize({
      width: portrait ? undefined : clampedDimension,
      height: portrait ? clampedDimension : undefined,
    });
  }
  const imageRef = await context.renderAsync();
  const result = await imageRef.saveAsync({format: SaveFormat.JPEG, base64: true, compress: 0.9});
  return result.base64 ?? '';
};

// Return a date string in the format that the NAC API expects, or null if the EXIF data is missing or malformed
export const captureDateFromExif = (exif?: PickedImage['exif']): string | null => {
  // DateTimeOriginal format is defined to be "YYYY:MM:DD HH:MM:SS"
  // reference: https://www.awaresystems.be/imaging/tiff/tifftags/privateifd/exif/datetimeoriginal.html
  try {
    if (exif?.DateTimeOriginal) {
      const {DateTimeOriginal} = exif;
      const date = parse(DateTimeOriginal, 'yyyy:MM:dd HH:mm:SS', new Date());
      return format(date, 'yyyy-MM-dd');
    }
  } catch (_e) {
    // fall through
  }
  return null;
};

export const prepareImagePayload = async (task: ImageTask): Promise<File> => {
  const existing = getUploadFile(payloadFileName(task.id));
  if (existing.exists) {
    return existing;
  }
  const {image, name, center_id, photoUsage, title, caption} = task.data;
  const source = task.imageFile ? getUploadFile(task.imageFile) : new File(image.uri);
  if (!source.exists) {
    throw new MissingUploadFileError(source.uri);
  }
  const imageDataBase64 = await loadImageData({...image, uri: source.uri});
  const payload = {
    file: `data:image/jpeg;base64,${imageDataBase64}`,
    type: 'image',
    file_name: task.originalFileName ?? fileNameFromUri(image.uri),
    center_id,
    forecast_zone_id: [],
    taken_by: name,
    access: photoUsage,
    source: 'public',
    title,
    date_taken: captureDateFromExif(image.exif),
    caption,
    // TODO would be nice to tag images that came from this app, but haven't figured that out yet
  };
  return writeUploadFileAtomically(payloadFileName(task.id), JSON.stringify(payload));
};

export const uploadImage = async (task: ImageTask, apiVersion: NACApiVersion, options: UploadRequestOptions): Promise<MediaItem> => {
  const payload = await prepareOneAtATime(() => prepareImagePayload(task));
  const url = nacUrl(task.data.apiPrefix, apiVersion, 'media');
  const response = await uploadJsonFile(url, payload, options);
  if (!response || typeof response !== 'object') {
    throw new Error('media upload response did not include a media item');
  }
  const parsed = imageMediaSchema.safeParse(response);
  if (!parsed.success) {
    logger.warn({error: parsed.error, url, taskId: task.id}, 'media upload response did not match the image media schema');
    Sentry.captureException(parsed.error, {tags: {zod_error: true, url}});
    return response as MediaItem;
  }
  return parsed.data;
};
