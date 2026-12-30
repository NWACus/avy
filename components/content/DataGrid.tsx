import React, {useCallback} from 'react';
import {FlatList, ListRenderItemInfo, useWindowDimensions} from 'react-native';
import Animated, {SharedValue, useAnimatedScrollHandler, useAnimatedStyle, useSharedValue} from 'react-native-reanimated';

import {View} from 'components/core';

const ROWS_PER_BATCH = 25;
const WINDOW_SIZE = 5;

const keyExtractor = (_row: unknown, rowIndex: number) => String(rowIndex);

const cumulativeOffsets = (sizes: number[]): number[] =>
  sizes.reduce(
    (offsets, size) => {
      offsets.push(offsets[offsets.length - 1] + size);
      return offsets;
    },
    [0],
  );

interface DataGridProps<ItemT, RowT, ColT> {
  data: ItemT[][];
  columnHeaderData: ColT[];
  rowHeaderData: RowT[];

  columnWidths: number[];
  rowHeights: number[];

  renderCell: (renderData: {item: ItemT; rowIndex: number; columnIndex: number}) => React.ReactNode;
  renderRowHeader: (renderData: {item: RowT; rowIndex: number}) => React.ReactNode;
  renderColumnHeader: (renderData: {item: ColT; columnIndex: number}) => React.ReactNode;
  renderCornerHeader: () => React.ReactNode;
}

interface DataGridRowProps<ItemT, RowT> extends Pick<DataGridProps<ItemT, RowT, never>, 'columnWidths' | 'renderCell' | 'renderRowHeader'> {
  row: ItemT[];
  rowHeader: RowT;
  rowIndex: number;
  height: number;
  scrollX: SharedValue<number>;
}

const DataGridRowComponent = <ItemT, RowT>({row, rowHeader, rowIndex, height, columnWidths, scrollX, renderCell, renderRowHeader}: DataGridRowProps<ItemT, RowT>) => {
  const headerWidth = columnWidths[0];
  const pinnedToLeft = useAnimatedStyle(() => ({transform: [{translateX: scrollX.value}]}));

  return (
    <View collapsable={false} style={{flexDirection: 'row', height: height, paddingLeft: headerWidth}}>
      {row.map((item, columnIndex) => (
        <View key={columnIndex} style={{width: columnWidths[columnIndex + 1], height: height}}>
          {renderCell({item, rowIndex, columnIndex})}
        </View>
      ))}
      <Animated.View style={[{position: 'absolute', top: 0, left: 0, width: headerWidth, height: height}, pinnedToLeft]}>
        {renderRowHeader({item: rowHeader, rowIndex})}
      </Animated.View>
    </View>
  );
};

const DataGridRow = React.memo(DataGridRowComponent) as typeof DataGridRowComponent;

export function DataGrid<ItemT, RowT, ColT>({
  data,
  columnWidths: unscaledColumnWidths,
  rowHeights: unscaledRowHeights,
  renderCell,
  rowHeaderData,
  renderRowHeader,
  columnHeaderData,
  renderColumnHeader,
  renderCornerHeader,
}: DataGridProps<ItemT, RowT, ColT>) {
  const fontScale = useWindowDimensions().fontScale;
  const columnWidths = unscaledColumnWidths.map(width => Math.round(width * fontScale));
  const rowHeights = unscaledRowHeights.map(height => Math.round(height * fontScale));

  const headerHeight = rowHeights[0];
  const headerWidth = columnWidths[0];
  const columnOffsets = cumulativeOffsets(columnWidths.slice(1));
  const rowOffsets = cumulativeOffsets(rowHeights.slice(1));
  const width = headerWidth + columnOffsets[columnOffsets.length - 1];

  const scrollX = useSharedValue(0);
  const onHorizontalScroll = useAnimatedScrollHandler(event => {
    scrollX.value = event.contentOffset.x;
  });
  const pinnedToLeft = useAnimatedStyle(() => ({transform: [{translateX: scrollX.value}]}));

  const renderRow = useCallback(
    ({item: row, index: rowIndex}: ListRenderItemInfo<ItemT[]>) => (
      <DataGridRow
        row={row}
        rowHeader={rowHeaderData[rowIndex]}
        rowIndex={rowIndex}
        height={rowHeights[rowIndex + 1]}
        columnWidths={columnWidths}
        scrollX={scrollX}
        renderCell={renderCell}
        renderRowHeader={renderRowHeader}
      />
    ),
    [rowHeaderData, rowHeights, columnWidths, scrollX, renderCell, renderRowHeader],
  );

  const getItemLayout = useCallback(
    (_rows: unknown, rowIndex: number) => ({length: rowHeights[rowIndex + 1], offset: rowOffsets[rowIndex], index: rowIndex}),
    [rowHeights, rowOffsets],
  );

  return (
    <Animated.ScrollView
      horizontal
      // Setting this to true causes the left side header to move into the content area when overscrolling,
      // no idea why. Would feel better to allow overscroll but I haven't found the problem yet.
      bounces={false}
      style={{width: '100%', height: '100%'}}
      snapToOffsets={columnOffsets}
      onScroll={onHorizontalScroll}
      scrollEventThrottle={1}>
      <View style={{width: width, height: '100%'}}>
        <View style={{flexDirection: 'row', height: headerHeight, paddingLeft: headerWidth}}>
          {columnHeaderData.map((item, columnIndex) => (
            <View key={columnIndex} style={{width: columnWidths[columnIndex + 1], height: headerHeight}}>
              {renderColumnHeader({item, columnIndex})}
            </View>
          ))}
          <Animated.View style={[{position: 'absolute', top: 0, left: 0, width: headerWidth, height: headerHeight}, pinnedToLeft]}>{renderCornerHeader()}</Animated.View>
        </View>
        <FlatList
          style={{flex: 1}}
          data={data}
          renderItem={renderRow}
          keyExtractor={keyExtractor}
          getItemLayout={getItemLayout}
          snapToOffsets={rowOffsets}
          initialNumToRender={ROWS_PER_BATCH}
          maxToRenderPerBatch={ROWS_PER_BATCH}
          windowSize={WINDOW_SIZE}
        />
      </View>
    </Animated.ScrollView>
  );
}
