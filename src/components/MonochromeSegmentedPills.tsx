import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  I18nManager,
  LayoutChangeEvent,
  PixelRatio,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import Reanimated, {
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';
import { useAppTheme } from '../theme/useAppTheme';

const TRACK_PADDING = 3;
const SPRING_CONFIG = {
  damping: 20,
  stiffness: 260,
  mass: 0.8,
};

function getThumbGeometry(
  innerWidth: number,
  count: number,
  index: number,
): { x: number; width: number } {
  if (innerWidth <= 0 || count <= 0) {
    return { x: 0, width: 0 };
  }
  const scale = PixelRatio.get() || 1;
  const clampedIndex = Math.min(Math.max(0, index), count - 1);
  const visualIndex = I18nManager.isRTL ? count - 1 - clampedIndex : clampedIndex;
  const start = Math.round(((visualIndex * innerWidth) / count) * scale) / scale;
  const end = Math.round((((visualIndex + 1) * innerWidth) / count) * scale) / scale;
  return {
    x: start,
    width: Math.max(0, end - start),
  };
}

export interface PillOption<T extends string | number> {
  key: T;
  label: string;
  testID?: string;
}

interface PillItemProps<T extends string | number> {
  option: PillOption<T>;
  selected: boolean;
  showStaticPill: boolean;
  onSelect: (key: T) => void;
  fallbackPillStyle: object;
  activeTextStyle: object;
  inactiveTextStyle: object;
}

function PillItemInner<T extends string | number>({
  option,
  selected,
  showStaticPill,
  onSelect,
  fallbackPillStyle,
  activeTextStyle,
  inactiveTextStyle,
}: PillItemProps<T>) {
  const handlePress = useCallback(() => {
    onSelect(option.key);
  }, [onSelect, option.key]);

  const getButtonStyle = useCallback(
    ({ pressed }: { pressed: boolean }) => [
      styles.pillButton,
      selected && showStaticPill ? fallbackPillStyle : null,
      pressed ? styles.pillButtonPressed : null,
    ],
    [fallbackPillStyle, selected, showStaticPill],
  );

  return (
    <Pressable
      testID={option.testID}
      onPress={handlePress}
      accessibilityRole="radio"
      accessibilityState={{ selected }}
      accessibilityLabel={option.label}
      style={getButtonStyle}>
      <Text
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.8}
        style={[
          styles.pillLabel,
          selected ? activeTextStyle : inactiveTextStyle,
        ]}>
        {option.label}
      </Text>
    </Pressable>
  );
}

const PillItem = memo(PillItemInner) as typeof PillItemInner;

export interface MonochromeSegmentedPillsProps<T extends string | number> {
  options: Array<PillOption<T>>;
  selectedKey: T;
  onSelect: (key: T) => void;
  isDark?: boolean;
  accessibilityLabel?: string;
}

function MonochromeSegmentedPillsInner<T extends string | number>({
  options,
  selectedKey,
  onSelect,
  accessibilityLabel,
}: MonochromeSegmentedPillsProps<T>) {
  const theme = useAppTheme();
  const [hasMeasured, setHasMeasured] = useState(false);
  const innerWidthRef = useRef(0);
  const thumbXSV = useSharedValue(0);
  const thumbWidthSV = useSharedValue(0);
  const countRef = useRef(options.length);
  countRef.current = options.length;

  const selectedIndex = useMemo(() => {
    const idx = options.findIndex(opt => opt.key === selectedKey);
    return idx >= 0 ? idx : 0;
  }, [options, selectedKey]);
  const selectedIndexRef = useRef(selectedIndex);
  selectedIndexRef.current = selectedIndex;

  const handleInnerLayout = useCallback(
    (e: LayoutChangeEvent) => {
      const innerWidth = e.nativeEvent.layout.width;
      if (innerWidth <= 0 || innerWidthRef.current === innerWidth) return;
      innerWidthRef.current = innerWidth;
      const { x, width } = getThumbGeometry(
        innerWidth,
        countRef.current,
        selectedIndexRef.current,
      );
      thumbXSV.value = x;
      thumbWidthSV.value = width;
      setHasMeasured(prev => (prev ? prev : true));
    },
    [thumbWidthSV, thumbXSV],
  );

  useEffect(() => {
    if (!hasMeasured || innerWidthRef.current <= 0) return;
    const { x, width } = getThumbGeometry(
      innerWidthRef.current,
      options.length,
      selectedIndex,
    );
    thumbWidthSV.value = width;
    if (typeof withSpring === 'function') {
      thumbXSV.value = withSpring(x, SPRING_CONFIG);
    } else {
      thumbXSV.value = x;
    }
  }, [hasMeasured, options.length, selectedIndex, thumbWidthSV, thumbXSV]);

  const thumbAnimatedStyle = useAnimatedStyle(() => {
    return {
      width: thumbWidthSV.value,
      opacity: thumbWidthSV.value > 0 ? 1 : 0,
      transform: [{ translateX: thumbXSV.value }],
    };
  }, [thumbWidthSV, thumbXSV]);

  const colorTokens = useMemo(
    () => ({
      track: {
        backgroundColor: theme.colors.surfaceSubtle,
        borderColor: theme.colors.border,
      },
      activeThumb: {
        backgroundColor: theme.colors.solidBg,
        borderColor: theme.colors.solidBg,
      },
      activeText: {
        color: theme.colors.solidInk,
        fontWeight: theme.typography.weights.bold,
      },
      inactiveText: {
        color: theme.colors.secondaryText,
        fontWeight: theme.typography.weights.medium,
      },
    }),
    [
      theme.colors.border,
      theme.colors.secondaryText,
      theme.colors.solidBg,
      theme.colors.solidInk,
      theme.colors.surfaceSubtle,
      theme.typography.weights.bold,
      theme.typography.weights.medium,
    ],
  );

  return (
    <View
      accessibilityRole="radiogroup"
      accessibilityLabel={accessibilityLabel}
      style={[styles.track, colorTokens.track]}>
      <View onLayout={handleInnerLayout} style={styles.trackInner}>
        <Reanimated.View
          pointerEvents="none"
          style={[
            styles.slidingThumb,
            colorTokens.activeThumb,
            thumbAnimatedStyle,
          ]}
        />
        {options.map(option => (
          <PillItem
            key={String(option.key)}
            option={option}
            selected={option.key === selectedKey}
            showStaticPill={!hasMeasured}
            onSelect={onSelect}
            fallbackPillStyle={colorTokens.activeThumb}
            activeTextStyle={colorTokens.activeText}
            inactiveTextStyle={colorTokens.inactiveText}
          />
        ))}
      </View>
    </View>
  );
}

export const MonochromeSegmentedPills = memo(
  MonochromeSegmentedPillsInner,
) as typeof MonochromeSegmentedPillsInner;

export default MonochromeSegmentedPills;

const styles = StyleSheet.create({
  track: {
    borderRadius: 999,
    borderWidth: 1,
    padding: TRACK_PADDING,
    overflow: 'hidden',
  },
  trackInner: {
    flexDirection: 'row',
    position: 'relative',
  },
  slidingThumb: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    borderRadius: 999,
    borderWidth: 1,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.14,
    shadowRadius: 3,
    elevation: 2,
  },
  pillButton: {
    flex: 1,
    paddingVertical: 8,
    paddingHorizontal: 6,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 1,
  },
  pillButtonPressed: {
    transform: [{ scale: 0.965 }],
  },
  pillLabel: {
    fontSize: 12,
  },
});
