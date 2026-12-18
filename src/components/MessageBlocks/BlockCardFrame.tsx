import React, { memo, useMemo } from 'react';
import { ScrollView, StyleProp, StyleSheet, View, ViewStyle } from 'react-native';
import { useAppTheme } from '../../theme/useAppTheme';
import BlockHeader, { type HeaderToggleOption } from './BlockHeader';

export interface BlockCardFrameProps {
  label: string;
  copied?: boolean;
  onCopy?: () => void;
  copyLabel?: string;
  showTrafficLights?: boolean;
  toggleOptions?: Array<HeaderToggleOption<string>>;
  selectedToggle?: string;
  onSelectToggle?: (key: string) => void;
  horizontalScroll?: boolean;
  contentContainerStyle?: StyleProp<ViewStyle>;
  containerStyle?: StyleProp<ViewStyle>;
  backgroundColor?: string;
  children: React.ReactNode;
}

/**
 * Shared container frame + header chrome + optional horizontal scroll wrapper for MessageBlocks.
 */
const BlockCardFrame = memo(
  ({
    label,
    copied = false,
    onCopy,
    copyLabel = 'Copy',
    showTrafficLights = false,
    toggleOptions,
    selectedToggle,
    onSelectToggle,
    horizontalScroll = true,
    contentContainerStyle,
    containerStyle,
    backgroundColor,
    children,
  }: BlockCardFrameProps) => {
    const theme = useAppTheme();

    const frameStyle = useMemo(
      () => [
        styles.container,
        {
          backgroundColor: backgroundColor ?? theme.colors.surfaceSolid,
          borderColor: theme.colors.divider,
        },
        containerStyle,
      ],
      [backgroundColor, containerStyle, theme.colors.divider, theme.colors.surfaceSolid],
    );

    return (
      <View style={frameStyle}>
        <BlockHeader
          label={label}
          surface={theme.isDark ? 'dark' : 'light'}
          copied={copied}
          onCopy={onCopy}
          copyLabel={copyLabel}
          showTrafficLights={showTrafficLights}
          toggleOptions={toggleOptions}
          selectedToggle={selectedToggle}
          onSelectToggle={onSelectToggle}
        />
        {horizontalScroll ? (
          <ScrollView
            horizontal
            nestedScrollEnabled
            showsHorizontalScrollIndicator={true}
            contentContainerStyle={contentContainerStyle}>
            {children}
          </ScrollView>
        ) : (
          children
        )}
      </View>
    );
  },
);

const styles = StyleSheet.create({
  container: {
    marginVertical: 8,
    borderRadius: 16,
    borderWidth: 1,
    overflow: 'hidden',
  },
});

export default BlockCardFrame;
