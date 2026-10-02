import * as Application from 'expo-application';
import * as Updates from 'expo-updates';

export const USER_AGENT = `avy/${Application.nativeApplicationVersion || '0.0.0'}.${Application.nativeBuildVersion || '0'}+${Updates.channel || 'development'}-${
  process.env.EXPO_PUBLIC_GIT_REVISION || 'git-revision'
}`;
