import {File, NetworkTaskSessionType, UploadTask, UploadType} from 'expo-file-system';

import {logger} from 'logger';
import {USER_AGENT} from 'network/userAgent';

export interface UploadRequestOptions {
  sessionType: NetworkTaskSessionType;
  onUploadTaskCreated: (uploadTask: UploadTask) => void;
}

export class UploadHttpError extends Error {
  constructor(readonly status: number, readonly body: string) {
    super(`upload failed with status ${status}`);
    this.name = 'UploadHttpError';
  }
}

export class MissingUploadFileError extends Error {
  constructor(readonly uri: string) {
    super(`upload source file is missing: ${uri}`);
    this.name = 'MissingUploadFileError';
  }
}

export const nativeUploadErrorCode = (error: unknown): string | undefined => (error instanceof Error && 'code' in error && typeof error.code === 'string' ? error.code : undefined);

export const uploadJsonFile = async (url: string, file: File, {sessionType, onUploadTaskCreated}: UploadRequestOptions): Promise<unknown> => {
  const uploadTask = file.createUploadTask(url, {
    httpMethod: 'POST',
    uploadType: UploadType.BINARY_CONTENT,
    sessionType,
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/plain, */*',
      // Public API uses the Origin header to determine who's authorized to call it
      Origin: 'https://nwac.us',
      'User-Agent': USER_AGENT,
    },
  });
  onUploadTaskCreated(uploadTask);
  const result = await uploadTask.uploadAsync();
  if (result.status < 200 || result.status >= 300) {
    throw new UploadHttpError(result.status, result.body);
  }
  if (!result.body) {
    return undefined;
  }
  try {
    return JSON.parse(result.body) as unknown;
  } catch (error) {
    logger.warn({error, url, status: result.status}, 'upload response body was not valid JSON');
    return undefined;
  }
};
