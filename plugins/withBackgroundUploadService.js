const {AndroidConfig, withAndroidManifest, withDangerousMod} = require('expo/config-plugins');
const fs = require('fs');
const path = require('path');

const SERVICE_NAME = 'com.asterinet.react.bgactions.RNBackgroundActionsTask';
const ICON_SOURCE = './assets/notification-icons/ic_stat_upload.xml';
const ICON_NAME = 'ic_stat_upload.xml';
const LOCAL_NOTIFICATION_ICON_META_DATA = 'expo.modules.notifications.default_notification_icon';
const LOCAL_NOTIFICATION_ICON_RESOURCE = '@drawable/ic_stat_upload';

const withNotificationIcon = config =>
  withDangerousMod(config, [
    'android',
    async config => {
      const source = path.resolve(config.modRequest.projectRoot, ICON_SOURCE);
      if (!fs.existsSync(source)) {
        throw new Error(`withBackgroundUploadService: notification icon not found at ${source}`);
      }
      const destination = path.join(config.modRequest.platformProjectRoot, 'app/src/main/res/drawable');
      await fs.promises.mkdir(destination, {recursive: true});
      await fs.promises.copyFile(source, path.join(destination, ICON_NAME));
      return config;
    },
  ]);

const withDataSyncService = config =>
  withAndroidManifest(config, config => {
    const application = AndroidConfig.Manifest.getMainApplicationOrThrow(config.modResults);
    application.service = (application.service ?? []).filter(service => service.$['android:name'] !== SERVICE_NAME);
    application.service.push({
      $: {
        'android:name': SERVICE_NAME,
        'android:foregroundServiceType': 'dataSync',
        'android:exported': 'false',
      },
    });
    AndroidConfig.Manifest.addMetaDataItemToMainApplication(application, LOCAL_NOTIFICATION_ICON_META_DATA, LOCAL_NOTIFICATION_ICON_RESOURCE, 'resource');
    return config;
  });

module.exports = config => withDataSyncService(withNotificationIcon(config));
