import React, {useEffect} from 'react';

import {useOneFeatureFlag} from 'FeatureFlags';
import {getUploader} from 'components/observations/uploader/ObservationsUploader';
import {logger} from 'logger';

// TODO: remove the background uploads kill switch once background uploads are stable in production,
// along with the disable-background-uploads PostHog flag and ObservationUploader.setBackgroundUploadsEnabled.
export const BackgroundUploadFlagSync: React.FC = () => {
  const disableBackgroundUploads = useOneFeatureFlag('disable-background-uploads');

  useEffect(() => {
    if (typeof disableBackgroundUploads !== 'boolean') {
      return;
    }
    getUploader()
      .setBackgroundUploadsEnabled(!disableBackgroundUploads)
      .catch((error: unknown) => logger.error({error}, 'failed to update background upload setting'));
  }, [disableBackgroundUploads]);

  return null;
};
