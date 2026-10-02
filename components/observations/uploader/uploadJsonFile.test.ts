import {File, Paths, UploadResult, UploadTask, UploadType} from 'expo-file-system';

import {UploadHttpError, nativeUploadErrorCode, uploadJsonFile} from 'components/observations/uploader/uploadJsonFile';
import {resetMockFileSystem} from 'tests/resetMockFileSystem';

const fakeUploadTask = (result: UploadResult) => ({uploadAsync: jest.fn().mockResolvedValue(result)} as unknown as UploadTask);

describe('uploadJsonFile', () => {
  let file: File;

  beforeEach(() => {
    resetMockFileSystem();
    file = new File(Paths.document, 'payload.json');
    file.writeSync('{"hello":"world"}');
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('posts the file as JSON with the API headers and requested session type', async () => {
    const createUploadTask = jest.spyOn(File.prototype, 'createUploadTask').mockReturnValue(fakeUploadTask({status: 200, body: '{"id":"abc"}', headers: {}}));
    const onUploadTaskCreated = jest.fn();

    await uploadJsonFile('https://api.avalanche.org/v2/public/media', file, {sessionType: 'background', onUploadTaskCreated});

    expect(createUploadTask).toHaveBeenCalledWith(
      'https://api.avalanche.org/v2/public/media',
      expect.objectContaining({
        httpMethod: 'POST',
        uploadType: UploadType.BINARY_CONTENT,
        sessionType: 'background',
        headers: expect.objectContaining({'Content-Type': 'application/json', Origin: 'https://nwac.us', 'User-Agent': expect.stringMatching(/^avy\//) as string}) as object,
      }),
    );
    expect(onUploadTaskCreated).toHaveBeenCalledTimes(1);
  });

  it('returns the parsed response body', async () => {
    jest.spyOn(File.prototype, 'createUploadTask').mockReturnValue(fakeUploadTask({status: 201, body: '{"id":"abc"}', headers: {}}));

    await expect(uploadJsonFile('https://example.com', file, {sessionType: 'background', onUploadTaskCreated: jest.fn()})).resolves.toEqual({id: 'abc'});
  });

  it('returns undefined for an empty or non-JSON response body', async () => {
    jest.spyOn(File.prototype, 'createUploadTask').mockReturnValueOnce(fakeUploadTask({status: 200, body: '', headers: {}}));
    await expect(uploadJsonFile('https://example.com', file, {sessionType: 'background', onUploadTaskCreated: jest.fn()})).resolves.toBeUndefined();

    jest.spyOn(File.prototype, 'createUploadTask').mockReturnValueOnce(fakeUploadTask({status: 200, body: 'ok', headers: {}}));
    await expect(uploadJsonFile('https://example.com', file, {sessionType: 'background', onUploadTaskCreated: jest.fn()})).resolves.toBeUndefined();
  });

  it('throws an UploadHttpError for non-2xx responses', async () => {
    jest.spyOn(File.prototype, 'createUploadTask').mockReturnValue(fakeUploadTask({status: 503, body: 'unavailable', headers: {}}));

    const upload = uploadJsonFile('https://example.com', file, {sessionType: 'background', onUploadTaskCreated: jest.fn()});

    await expect(upload).rejects.toBeInstanceOf(UploadHttpError);
    await expect(upload).rejects.toMatchObject({status: 503, body: 'unavailable'});
  });
});

describe('nativeUploadErrorCode', () => {
  it('reads the code from native errors', () => {
    expect(nativeUploadErrorCode(Object.assign(new Error('Unable to upload a file'), {code: 'ERR_UNABLE_TO_UPLOAD'}))).toBe('ERR_UNABLE_TO_UPLOAD');
  });

  it('returns undefined for other values', () => {
    expect(nativeUploadErrorCode(new Error('oops'))).toBeUndefined();
    expect(nativeUploadErrorCode('oops')).toBeUndefined();
  });
});
