import SegmentedControl from '@expo/ui/community/segmented-control';
import {Host, SegmentedButton, SegmentedButtonColors, SingleChoiceSegmentedButtonRow, Text} from '@expo/ui/jetpack-compose';
import {ViewProps, VStack} from 'components/core';
import {FieldLabel, HelpText} from 'components/form/FieldLabel';
import React, {useCallback} from 'react';
import {useController} from 'react-hook-form';
import {Platform} from 'react-native';
import {colorLookup} from 'theme';

interface Item<T> {
  value: T;
  label: string;
}

interface SwitchFieldProps<T> extends ViewProps {
  name: string;
  label?: string;
  items: Item<T>[];
  disabled?: boolean;
  helpText?: HelpText;
}

const ANDROID_SEGMENT_COLORS: SegmentedButtonColors = {
  activeContainerColor: colorLookup('blue.100'),
  activeContentColor: colorLookup('text'),
  activeBorderColor: colorLookup('border.base'),
  inactiveContainerColor: 'transparent',
  inactiveContentColor: colorLookup('text'),
  inactiveBorderColor: colorLookup('border.base'),
  disabledActiveContainerColor: colorLookup('blue.100'),
  disabledActiveContentColor: colorLookup('disabled'),
  disabledActiveBorderColor: colorLookup('border.base'),
  disabledInactiveContainerColor: 'transparent',
  disabledInactiveContentColor: colorLookup('disabled'),
  disabledInactiveBorderColor: colorLookup('border.base'),
};

interface AndroidSegmentProps {
  label: string;
  selected: boolean;
  enabled: boolean;
  onSelect: (label: string) => void;
}

function AndroidSegment({label, selected, enabled, onSelect}: AndroidSegmentProps) {
  const onClick = useCallback(() => onSelect(label), [onSelect, label]);
  return (
    <SegmentedButton selected={selected} onClick={onClick} enabled={enabled} colors={ANDROID_SEGMENT_COLORS}>
      <SegmentedButton.Label>
        <Text>{label}</Text>
      </SegmentedButton.Label>
    </SegmentedButton>
  );
}

export function SwitchField<T>({name, label, items, disabled, helpText, ...props}: SwitchFieldProps<T>) {
  const {field} = useController({name});
  const onValueChange = useCallback(
    (label: string) => {
      const value = items.find(i => i.label === label)?.value;
      if (value !== undefined) {
        field.onChange(value);
      }
    },
    [items, field],
  );
  const selectedIndex = Math.max(
    items.findIndex(item => item.value === field.value),
    0,
  );

  return (
    <VStack width="100%" space={4} {...props}>
      {label && <FieldLabel label={label} helpText={helpText} />}
      {Platform.OS === 'android' ? (
        <Host matchContents={{vertical: true}} colorScheme="light">
          <SingleChoiceSegmentedButtonRow>
            {items.map((item, index) => (
              <AndroidSegment key={item.label} label={item.label} selected={index === selectedIndex} enabled={!disabled} onSelect={onValueChange} />
            ))}
          </SingleChoiceSegmentedButtonRow>
        </Host>
      ) : (
        <SegmentedControl
          tintColor="white"
          values={items.map(item => item.label)}
          selectedIndex={selectedIndex}
          onValueChange={onValueChange}
          appearance="light"
          enabled={!disabled}
        />
      )}
    </VStack>
  );
}
