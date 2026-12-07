import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  LayoutChangeEvent,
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

const TRACK_PADDING = 3;
const SPRING_CONFIG = {
  damping: 20,
  stiffness: 260,
  mass: 0.8,
};

export interface PillOption<T extends string | number> {
  key: T;
  label: string;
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
      onPress={handlePress}
      accessibilityRole="radio"
      accessibilityState={{ selected }}
      accessibilityLabel={option.label}
      style={getButtonStyle}>
      <Text
        numberOfLines={1}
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
  isDark: boolean;
  accessibilityLabel?: string;
}

function MonochromeSegmentedPillsInner<T extends string | number>({
  options,
  selectedKey,
  onSelect,
  isDark,
  accessibilityLabel,
}: MonochromeSegmentedPillsProps<T>) {
  const [hasMeasured, setHasMeasured] = useState(false);
  const innerWidthSV = useSharedValue(0);
  const thumbXSV = useSharedValue(0);
  const countRef = useRef(options.length);
  countRef.current = Math.max(1, options.length);

  const selectedIndex = useMemo(() => {
    const idx = options.findIndex(opt => opt.key === selectedKey);
    return idx >= 0 ? idx : 0;
  }, [options, selectedKey]);
  const selectedIndexRef = useRef(selectedIndex);
  selectedIndexRef.current = selectedIndex;

  const handleLayout = useCallback(
    (e: LayoutChangeEvent) => {
      const innerWidth = Math.max(0, e.nativeEvent.layout.width - TRACK_PADDING * 2);
      if (innerWidth <= 0) return;
      const cellWidth = innerWidth / countRef.current;
      innerWidthSV.value = innerWidth;
      thumbXSV.value = selectedIndexRef.current * cellWidth;
      if (!hasMeasured) {
        setHasMeasured(true);
      }
    },
    [hasMeasured, innerWidthSV, thumbXSV],
  );

  useEffect(() => {
    if (!hasMeasured || innerWidthSV.value <= 0) return;
    const cellWidth = innerWidthSV.value / Math.max(1, options.length);
    thumbXSV.value = withSpring(selectedIndex * cellWidth, SPRING_CONFIG);
  }, [hasMeasured, innerWidthSV, options.length, selectedIndex, thumbXSV]);

  const thumbAnimatedStyle = useAnimatedStyle(() => {
    const cellWidth =
      innerWidthSV.value > 0
        ? innerWidthSV.value / Math.max(1, options.length)
        : 0;
    return {
      width: cellWidth,
      opacity: cellWidth > 0 ? 1 : 0,
      transform: [{ translateX: thumbXSV.value }],
    };
  }, [options.length]);

  const themeStyles = useMemo(
    () =>
      StyleSheet.create({
        track: {
          backgroundColor: isDark
            ? 'rgba(255, 255, 255, 0.045)'
            : 'rgba(0, 0, 0, 0.045)',
          borderColor: isDark
            ? 'rgba(255, 255, 255, 0.11)'
            : 'rgba(0, 0, 0, 0.09)',
        },
        activeThumb: {
          backgroundColor: isDark ? '#FFFFFF' : '#111111',
          borderColor: isDark ? '#FFFFFF' : '#111111',
        },
        activeText: {
          color: isDark ? '#090A0D' : '#FFFFFF',
          fontWeight: '700',
        },
        inactiveText: {
          color: isDark ? '#A1A1AA' : '#52525B',
          fontWeight: '500',
        },
      }),
    [isDark],
  );

  return (
    <View
      onLayout={handleLayout}
      accessibilityRole="radiogroup"
      accessibilityLabel={accessibilityLabel}
      style={[styles.track, themeStyles.track]}>
      <Reanimated.View
        pointerEvents="none"
        style={[
          styles.slidingThumb,
          themeStyles.activeThumb,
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
          fallbackPillStyle={themeStyles.activeThumb}
          activeTextStyle={themeStyles.activeText}
          inactiveTextStyle={themeStyles.inactiveText}
        />
      ))}
    </View>
  );
}

export const MonochromeSegmentedPills = memo(
  MonochromeSegmentedPillsInner,
) as typeof MonochromeSegmentedPillsInner;

export default MonochromeSegmentedPills;

const styles = StyleSheet.create({
  track: {
    flexDirection: 'row',
    position: 'relative',
    borderRadius: 999,
    borderWidth: 1,
    padding: TRACK_PADDING,
    overflow: 'hidden',
  },
  slidingThumb: {
    position: 'absolute',
    top: TRACK_PADDING,
    bottom: TRACK_PADDING,
    left: TRACK_PADDING,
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
