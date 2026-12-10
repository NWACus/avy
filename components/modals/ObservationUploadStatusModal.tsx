import {Ionicons, IoniconsIconName} from '@react-native-vector-icons/ionicons/static';
import React, {useMemo} from 'react';
import {TouchableOpacity} from 'react-native';

import {AlertModal} from 'components/content/AlertModal';
import {HStack, View} from 'components/core';
import {Body} from 'components/text';
import {colorLookup, ThemeColorValue} from 'theme';

export enum ObservationUploadStatus {
  Success = 'success',
  Queued = 'queued',
  Error = 'error',
}

interface ObservationUploadStatusContent {
  icon: IoniconsIconName;
  iconColor: ThemeColorValue;
  title: string;
  description: string;
}

const OBSERVATION_UPLOAD_STATUS_CONTENT: Record<ObservationUploadStatus, ObservationUploadStatusContent> = {
  [ObservationUploadStatus.Success]: {
    icon: 'checkmark-circle',
    iconColor: colorLookup('success.active'),
    title: 'Observation submitted!',
    description: 'Thank you! Your observation has been submitted. Return to the Observation List to view your submission.',
  },
  [ObservationUploadStatus.Queued]: {
    icon: 'alert-circle',
    iconColor: colorLookup('primary'),
    title: 'Observation queued!',
    description: 'You’re currently offline. Your observation will automatically be submitted when you are back online. Return to the Observation List to view your submission.',
  },
  [ObservationUploadStatus.Error]: {
    icon: 'close-circle',
    iconColor: colorLookup('error.color-primary'),
    title: 'Unable to Submit Observation.',
    description: 'Oops! It looks like your observation didn’t go through. Please try submitting it again.',
  },
};

const ICON_SIZE = 40;
const CLOSE_ICON_SIZE = 24;

interface ObservationUploadStatusModalProps {
  visible: boolean;
  status: ObservationUploadStatus;
  onClose: () => void;
}

export const ObservationUploadStatusModal: React.FC<ObservationUploadStatusModalProps> = ({visible, status, onClose}) => {
  const {icon, iconColor, title, description} = OBSERVATION_UPLOAD_STATUS_CONTENT[status];

  const header = useMemo(
    () => (
      <HStack justifyContent="space-between" alignItems="flex-start" pb={8}>
        <View width={CLOSE_ICON_SIZE} />
        <Ionicons name={icon} size={ICON_SIZE} color={iconColor} />
        <TouchableOpacity onPress={onClose} accessibilityRole="button" accessibilityLabel="Close">
          <Ionicons name="close-outline" size={CLOSE_ICON_SIZE} color={colorLookup('text')} />
        </TouchableOpacity>
      </HStack>
    ),
    [icon, iconColor, onClose],
  );

  return (
    <AlertModal isVisible={visible} onDismiss={onClose} title={title} titleAlign="center" header={header}>
      <Body textAlign="center">{description}</Body>
    </AlertModal>
  );
};
