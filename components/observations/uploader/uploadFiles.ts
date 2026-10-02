import {Directory, File, Paths} from 'expo-file-system';

import {logger} from 'logger';

const UPLOADS_DIRECTORY_NAME = 'observation-uploads';

export const uploadsDirectory = () => new Directory(Paths.document, UPLOADS_DIRECTORY_NAME);

export const getUploadFile = (name: string) => new File(Paths.document, UPLOADS_DIRECTORY_NAME, name);

export const payloadFileName = (taskId: string) => `${taskId}.json`;

const temporaryFileName = (name: string) => `${name}.tmp`;

export const fileNameFromUri = (uri: string) => uri.split('/').slice(-1)[0];

export const fileExtensionFromUri = (uri: string) => {
  const name = fileNameFromUri(uri);
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot) : '.jpg';
};

export const ensureUploadsDirectory = () => uploadsDirectory().create({intermediates: true, idempotent: true});

export const writeUploadFileAtomically = async (name: string, contents: string): Promise<File> => {
  ensureUploadsDirectory();
  const temporary = getUploadFile(temporaryFileName(name));
  await temporary.write(contents);
  const destination = getUploadFile(name);
  await temporary.move(destination, {overwrite: true});
  return destination;
};

export const deleteUploadFile = (name: string | undefined) => {
  if (!name) {
    return;
  }
  try {
    const file = getUploadFile(name);
    if (file.exists) {
      file.delete();
    }
  } catch (error) {
    logger.warn({error, name}, 'failed to delete observation upload file');
  }
};

export const deleteTaskFiles = (taskId: string, imageFile?: string) => {
  deleteUploadFile(payloadFileName(taskId));
  deleteUploadFile(temporaryFileName(payloadFileName(taskId)));
  deleteUploadFile(imageFile);
};

export const referencedTaskFiles = (taskId: string, imageFile?: string): string[] => [
  payloadFileName(taskId),
  temporaryFileName(payloadFileName(taskId)),
  ...(imageFile ? [imageFile] : []),
];

export const sweepUnreferencedUploadFiles = (referenced: Set<string>) => {
  try {
    const directory = uploadsDirectory();
    if (!directory.exists) {
      return;
    }
    directory
      .list()
      .filter(entry => entry instanceof File && !referenced.has(entry.name))
      .forEach(entry => deleteUploadFile(entry.name));
  } catch (error) {
    logger.warn({error}, 'failed to sweep unreferenced observation upload files');
  }
};
