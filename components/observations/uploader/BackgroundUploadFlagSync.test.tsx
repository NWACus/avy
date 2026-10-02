const mockSetBackgroundUploadsEnabled = jest.fn((_enabled: boolean) => Promise.resolve());

jest.mock('FeatureFlags', () => ({useOneFeatureFlag: jest.fn()}));
jest.mock('components/observations/uploader/ObservationsUploader', () => ({
  getUploader: () => ({setBackgroundUploadsEnabled: mockSetBackgroundUploadsEnabled}),
}));

import {render} from '@testing-library/react-native';
import React from 'react';

import {useOneFeatureFlag} from 'FeatureFlags';
import {BackgroundUploadFlagSync} from 'components/observations/uploader/BackgroundUploadFlagSync';

const mockUseOneFeatureFlag = useOneFeatureFlag as jest.MockedFunction<typeof useOneFeatureFlag>;
const setBackgroundUploadsEnabled = mockSetBackgroundUploadsEnabled;

describe('BackgroundUploadFlagSync', () => {
  afterEach(() => {
    setBackgroundUploadsEnabled.mockClear();
  });

  it('disables background uploads when the flag is on', () => {
    mockUseOneFeatureFlag.mockReturnValue(true);
    render(<BackgroundUploadFlagSync />);
    expect(setBackgroundUploadsEnabled).toHaveBeenCalledWith(false);
  });

  it('enables background uploads when the flag is off', () => {
    mockUseOneFeatureFlag.mockReturnValue(false);
    render(<BackgroundUploadFlagSync />);
    expect(setBackgroundUploadsEnabled).toHaveBeenCalledWith(true);
  });

  it('keeps the saved setting while flags have not loaded', () => {
    mockUseOneFeatureFlag.mockReturnValue(undefined);
    render(<BackgroundUploadFlagSync />);
    expect(setBackgroundUploadsEnabled).not.toHaveBeenCalled();
  });
});
