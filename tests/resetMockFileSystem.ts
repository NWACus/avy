import path from 'path';

const mockFileSystemPath = path.join(path.dirname(require.resolve('expo-file-system/package.json')), 'mocks', 'FileSystem');

export const resetMockFileSystem = () => jest.requireActual<{__resetMockFileSystem: () => void}>(mockFileSystemPath).__resetMockFileSystem();
