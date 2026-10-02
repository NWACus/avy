jest.mock('expo-image-manipulator', () => ({
  SaveFormat: {JPEG: 'jpeg'},
  ImageManipulator: {
    manipulate: jest.fn(() => ({
      resize: jest.fn(),
      renderAsync: jest.fn(() => Promise.resolve({saveAsync: jest.fn(() => Promise.resolve({base64: 'BASE64DATA'}))})),
    })),
  },
}));

import * as Sentry from '@sentry/react-native';
import {File, Paths, UploadTask} from 'expo-file-system';

import {ImageTask} from 'components/observations/uploader/Task';
import {ensureUploadsDirectory, getUploadFile, payloadFileName} from 'components/observations/uploader/uploadFiles';
import {captureDateFromExif, prepareImagePayload, uploadImage} from 'components/observations/uploader/uploadImage';
import {MissingUploadFileError} from 'components/observations/uploader/uploadJsonFile';
import {resetMockFileSystem} from 'tests/resetMockFileSystem';
import {MediaUsage} from 'types/nationalAvalancheCenter';

const imageTask = (overrides: Partial<ImageTask> = {}): ImageTask => ({
  id: '2d58dbbc-03a4-40a8-bfa8-a61448ccb6c6',
  parentId: 'fbf53196-2af3-45fe-be3a-f2be5e6368e0',
  attemptCount: 0,
  type: 'image',
  status: 'pending',
  data: {
    apiPrefix: 'https://localhost:3000',
    image: {uri: new File(Paths.cache, 'IMG_0002.jpg').uri, width: 640, height: 480},
    name: 'Brian',
    title: 'Public Observation: Snoqualmie Pass',
    center_id: 'NWAC',
    photoUsage: MediaUsage.Credit,
  },
  ...overrides,
});

describe('prepareImagePayload', () => {
  beforeEach(() => {
    resetMockFileSystem();
  });

  it('writes the JSON payload for the copied image', async () => {
    ensureUploadsDirectory();
    getUploadFile('copy.jpg').writeSync('image bytes');

    const payload = await prepareImagePayload(imageTask({imageFile: 'copy.jpg', originalFileName: 'IMG_0002.jpg'}));

    expect(payload.uri).toBe(getUploadFile(payloadFileName(imageTask().id)).uri);
    expect(JSON.parse(payload.textSync())).toMatchObject({file: 'data:image/jpeg;base64,BASE64DATA', file_name: 'IMG_0002.jpg', center_id: 'NWAC', taken_by: 'Brian'});
    expect(getUploadFile(`${payloadFileName(imageTask().id)}.tmp`).exists).toBe(false);
  });

  it('falls back to the picked image when there is no copy', async () => {
    new File(Paths.cache, 'IMG_0002.jpg').writeSync('image bytes');

    const payload = await prepareImagePayload(imageTask());

    expect(JSON.parse(payload.textSync())).toMatchObject({file_name: 'IMG_0002.jpg'});
  });

  it('reuses a payload that was already prepared', async () => {
    ensureUploadsDirectory();
    getUploadFile(payloadFileName(imageTask().id)).writeSync('{"already":"prepared"}');

    const payload = await prepareImagePayload(imageTask({imageFile: 'missing.jpg'}));

    expect(payload.textSync()).toBe('{"already":"prepared"}');
  });

  it('throws a MissingUploadFileError when the image is gone', async () => {
    await expect(prepareImagePayload(imageTask({imageFile: 'missing.jpg'}))).rejects.toBeInstanceOf(MissingUploadFileError);
  });
});

describe('uploadImage', () => {
  const uploadOptions = {sessionType: 'background' as const, onUploadTaskCreated: jest.fn()};

  const respondWith = (body: unknown) =>
    jest.spyOn(File.prototype, 'createUploadTask').mockReturnValue({
      uploadAsync: jest.fn().mockResolvedValue({status: 201, body: JSON.stringify(body), headers: {}}),
    } as unknown as UploadTask);

  beforeEach(() => {
    resetMockFileSystem();
    new File(Paths.cache, 'IMG_0002.jpg').writeSync('image bytes');
  });

  afterEach(() => {
    jest.restoreAllMocks();
    (Sentry.captureException as jest.Mock).mockClear();
  });

  it('returns the parsed media item', async () => {
    const mediaItem = {
      id: 'de2218f6-63ba-11ee-9b3b-9fdd388ae1ef',
      type: 'image',
      url: {original: 'https://a/o.jpg', large: 'https://a/l.jpg', medium: 'https://a/m.jpg', thumbnail: 'https://a/t.jpg'},
      title: null,
      caption: null,
    };
    respondWith(mediaItem);

    await expect(uploadImage(imageTask(), 'v3', uploadOptions)).resolves.toEqual(mediaItem);
    expect(Sentry.captureException).not.toHaveBeenCalled();
  });

  it('reports a response that does not match the media schema and still returns it', async () => {
    const unexpected = {id: 'de2218f6-63ba-11ee-9b3b-9fdd388ae1ef', type: 'image'};
    respondWith(unexpected);

    await expect(uploadImage(imageTask(), 'v3', uploadOptions)).resolves.toEqual(unexpected);
    expect(Sentry.captureException).toHaveBeenCalledTimes(1);
  });

  it('uploads to the media endpoint for the given api version', async () => {
    const createUploadTask = respondWith({id: 'de2218f6-63ba-11ee-9b3b-9fdd388ae1ef', type: 'image'});

    await uploadImage(imageTask(), 'v2', uploadOptions);

    expect(createUploadTask).toHaveBeenCalledWith('https://localhost:3000/v2/public/media', expect.anything());
  });
});

describe('captureDateFromExif', () => {
  it('should return null if exif is undefined', () => {
    const result = captureDateFromExif(undefined);
    expect(result).toBeNull();
  });

  it('should return null if exif.DateTimeOriginal is undefined', () => {
    const exif = {
      Orientation: 1,
    };
    const result = captureDateFromExif(exif);
    expect(result).toBeNull();
  });

  test.each(['2023-12-14', '2023/12/14', '2023/12/14T20:15:05.250Z', '2023:12:14', '2023-12-14T20:15:05.250Z'])(
    `should return null if exif.DateTimeOriginal does not follow the expected format (input: %s)`,
    DateTimeOriginal => {
      const exif = {
        DateTimeOriginal,
      };
      const result = captureDateFromExif(exif);
      expect(result).toBeNull();
    },
  );

  it('should return the date string if exif.DateTimeOriginal is defined correctly', () => {
    const exif = {
      DateTimeOriginal: '2023:12:14 11:39:48',
    };
    const result = captureDateFromExif(exif);
    expect(result).toBe('2023-12-14');
  });
});
